// SPDX-License-Identifier: AGPL-3.0-only
// Real weakly-compressible hydraulics & proportional hydraulics physics solver (bulk modulus, viscosity, Newtonian dynamics).

import type {
  CircuitPage,
  ComponentInstance,
  ComponentRuntimeState,
  CylinderConfig,
  FaultInjection,
  SimulationSettings,
  ValveBoxSpec,
  ValveConfig,
  WireRuntimeState,
} from '../../../core/src/types.ts';
import { COMPONENT_TYPE_IDS } from '../../../core/src/typeIds.ts';
import { buildValveBoxes } from '../../../core/src/catalog.ts';

export interface HydraulicInputs {
  manualStates: ReadonlyMap<string, boolean>;
  solenoidOutputs: ReadonlyMap<
    string,
    { energized: boolean; signal: number; voltageV: number; componentId: string; designation: string; targetLabel?: string; targetValveId?: string }
  >;
  faultsByComponent: ReadonlyMap<string, FaultInjection[]>;
  settings: SimulationSettings;
}

export interface HydraulicStepResult {
  components: Record<string, ComponentRuntimeState>;
  wires: Record<string, WireRuntimeState>;
  activeMarkers: Set<string>;
  cylinderStrokes: Map<string, number>;
  fluidPressures: Map<string, number>;
}

interface HydCylState {
  posM: number;
  velMS: number;
  forceN: number;
}

interface HydValveState {
  spoolIndex: number;
  spoolContinuous: number;
  pendingTarget: number;
  switchTimerS: number;
}

interface HydMotorState {
  angleDeg: number;
  omegaRadS: number;
  torqueNm: number;
}

class UnionFind {
  private parent = new Map<string, string>();
  find(k: string): string {
    let c = this.parent.get(k);
    if (c === undefined) {
      this.parent.set(k, k);
      return k;
    }
    while (c !== this.parent.get(c)) c = this.parent.get(c)!;
    let p = k;
    while (p !== c) {
      const n = this.parent.get(p)!;
      this.parent.set(p, c);
      p = n;
    }
    return c;
  }
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

function numParam(comp: ComponentInstance, key: string, fallback: number): number {
  const v = comp.params[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function hasFault(faults: FaultInjection[] | undefined, type: FaultInjection['faultType']): FaultInjection | undefined {
  return faults?.find((f) => f.active && !f.repaired && f.faultType === type);
}

/**
 * Smooth laminar-to-turbulent hydraulic orifice flow equation (l/min).
 * Uses nominal flow qNomLMin at reference dP = 10 bar and transitions smoothly
 * into laminar Poiseuille regime below dP_trans (~0.25 bar) controlled by kinematic viscosity.
 */
export function hydraulicOrificeFlowLMin(
  p1Bar: number,
  p2Bar: number,
  qNomLMin: number,
  viscosityCSt = 46,
  densityKgM3 = 870
): number {
  if (qNomLMin <= 0) return 0;
  const dp = p1Bar - p2Bar;
  if (Math.abs(dp) < 1e-7) return 0;

  // Hydraulic conductance factor normalized to dP_ref = 10 bar and rho_ref = 870 kg/m3
  const rhoScale = Math.sqrt(870 / Math.max(500, densityKgM3));
  const kv = (qNomLMin / Math.sqrt(10)) * rhoScale;

  // Smooth laminar-turbulent transition deltaP increases with oil viscosity
  const dpTrans = Math.max(0.15, (viscosityCSt / 46) * 0.35);
  const absDp = Math.abs(dp);
  const qAbs = kv * (absDp / Math.pow(absDp * absDp + dpTrans * dpTrans, 0.25));
  return Math.sign(dp) * qAbs;
}

function isHydraulicComponent(typeId: string): boolean {
  return typeId.startsWith('hyd.');
}

function defaultHydCylCfg(comp: ComponentInstance): CylinderConfig {
  if (comp.cylinderConfig) return comp.cylinderConfig;
  const isSingle = comp.typeId === COMPONENT_TYPE_IDS.HYD_CYL_SINGLE;
  return {
    acting: isSingle ? 'single' : 'double',
    boreMm: numParam(comp, 'boreMm', 50),
    rodMm: numParam(comp, 'rodMm', 28),
    strokeMm: numParam(comp, 'strokeMm', 200),
    pistonMassKg: numParam(comp, 'pistonMassKg', 5.0),
    externalLoadN: numParam(comp, 'externalLoadN', 0),
    inclinationDeg: numParam(comp, 'inclinationDeg', 0),
    staticFrictionN: numParam(comp, 'staticFrictionN', 40),
    dynamicFrictionN: numParam(comp, 'dynamicFrictionN', 25),
    viscousDampingNsPerM: numParam(comp, 'viscousDampingNsPerM', 200),
    springStiffnessNPerM: isSingle ? numParam(comp, 'springStiffnessNPerM', 500) : 0,
    springPreloadN: isSingle ? numParam(comp, 'springPreloadN', 50) : 0,
    springReturnSide: isSingle ? 'retract' : 'none',
    cushioningLengthMm: 10,
    cushioningDamping: 400,
    initialPosMm: 0,
    markers: [],
  };
}

function defaultHydValveCfg(comp: ComponentInstance): ValveConfig {
  if (comp.valveConfig) return comp.valveConfig;
  const ways: 2 | 3 | 4 =
    comp.typeId === COMPONENT_TYPE_IDS.HYD_VALVE_2_2
      ? 2
      : comp.typeId === COMPONENT_TYPE_IDS.HYD_VALVE_3_2
        ? 3
        : 4;
  const positions: 2 | 3 =
    comp.typeId === COMPONENT_TYPE_IDS.HYD_VALVE_4_3 || comp.typeId === COMPONENT_TYPE_IDS.HYD_VALVE_PROP_4_3 ? 3 : 2;
  const centerType = positions === 3 ? 'closed' : undefined;
  return {
    ways,
    positions,
    initialPosition: positions === 3 ? 1 : 0,
    centerType,
    boxes: buildValveBoxes(ways, positions, centerType),
    leftActuation: { manual: 'lever', mechanical: 'none', fluid: 'none', electric: 'solenoid', springReturn: positions === 3 },
    rightActuation: { manual: 'none', mechanical: 'none', fluid: 'none', electric: positions === 3 ? 'solenoid' : 'none', springReturn: true },
    proportional: comp.typeId === COMPONENT_TYPE_IDS.HYD_VALVE_PROP_4_3,
    nominalFlowLMin: numParam(comp, 'nominalFlowLMin', 40),
    onDelayS: numParam(comp, 'onDelayS', 0.02),
    offDelayS: numParam(comp, 'offDelayS', 0.025),
  };
}

/** Normalizes hydraulic port aliases (1=P, 2=A, 3=T, 4=B per catalog convention). */
function resolveHydPortAlias(comp: ComponentInstance, boxPort: string, connectedPorts: Set<string>): string {
  const key = (p: string): string => `${comp.id}::${p}`;
  if (connectedPorts.has(key(boxPort))) return boxPort;
  const aliasMap: Record<string, string[]> = {
    '1': ['P', '1'],
    '2': ['A', '2'],
    '3': ['T', '3'],
    '4': ['B', '4'],
    P: ['1', 'P'],
    T: ['3', 'T'],
    A: ['2', 'A'],
    B: ['4', 'B'],
  };
  for (const cand of aliasMap[boxPort] ?? [boxPort]) {
    if (connectedPorts.has(key(cand))) return cand;
  }
  return boxPort;
}

export class HydraulicSolver {
  private readonly page: CircuitPage;
  private nodePressures = new Map<string, number>();
  private cylStates = new Map<string, HydCylState>();
  private valveStates = new Map<string, HydValveState>();
  private motorStates = new Map<string, HydMotorState>();

  constructor(page: CircuitPage) {
    this.page = page;
    this.reset();
  }

  reset(): void {
    this.nodePressures.clear();
    this.cylStates.clear();
    this.valveStates.clear();
    this.motorStates.clear();
    for (const c of this.page.components) {
      if (c.typeId === COMPONENT_TYPE_IDS.HYD_CYL_DOUBLE || c.typeId === COMPONENT_TYPE_IDS.HYD_CYL_SINGLE) {
        const cfg = defaultHydCylCfg(c);
        this.cylStates.set(c.id, { posM: (cfg.initialPosMm ?? 0) / 1000, velMS: 0, forceN: 0 });
      }
      if (c.typeId.startsWith('hyd.valve_')) {
        const cfg = defaultHydValveCfg(c);
        this.valveStates.set(c.id, { spoolIndex: cfg.initialPosition, spoolContinuous: 0, pendingTarget: cfg.initialPosition, switchTimerS: 0 });
      }
    }
  }

  private getCylState(comp: ComponentInstance): HydCylState {
    let st = this.cylStates.get(comp.id);
    if (!st) {
      const cfg = defaultHydCylCfg(comp);
      st = { posM: (cfg.initialPosMm ?? 0) / 1000, velMS: 0, forceN: 0 };
      this.cylStates.set(comp.id, st);
    }
    return st;
  }

  private getValveState(comp: ComponentInstance): HydValveState {
    let st = this.valveStates.get(comp.id);
    if (!st) {
      const cfg = defaultHydValveCfg(comp);
      st = { spoolIndex: cfg.initialPosition, spoolContinuous: 0, pendingTarget: cfg.initialPosition, switchTimerS: 0 };
      this.valveStates.set(comp.id, st);
    }
    return st;
  }

  private lookupSolenoid(
    valve: ComponentInstance,
    side: 'left' | 'right',
    cfg: ValveConfig,
    inputs: HydraulicInputs
  ): { energized: boolean; signal: number } {
    const act = side === 'left' ? cfg.leftActuation : cfg.rightActuation;
    if (act.electric === 'none') return { energized: false, signal: 0 };
    const candidates: string[] = [];
    if (act.solenoidLabel) candidates.push(act.solenoidLabel);
    if (side === 'left' && valve.links?.leftSolenoid) candidates.push(valve.links.leftSolenoid);
    if (side === 'right' && valve.links?.rightSolenoid) candidates.push(valve.links.rightSolenoid);
    if (side === 'left') candidates.push(valve.designation);
    for (const k of candidates) {
      const rec = inputs.solenoidOutputs.get(k) ?? inputs.solenoidOutputs.get(`${valve.id}:${k}`);
      if (rec) return { energized: rec.energized, signal: rec.signal };
    }
    const matching: Array<{ energized: boolean; signal: number; designation: string }> = [];
    for (const rec of inputs.solenoidOutputs.values()) {
      if (rec.targetValveId === valve.id || rec.targetLabel === valve.designation) {
        if (!matching.some((m) => m.designation === rec.designation)) matching.push(rec);
      }
    }
    if (matching.length === 1 && side === 'left') return { energized: matching[0]!.energized, signal: matching[0]!.signal };
    if (matching.length >= 2) {
      matching.sort((a, b) => a.designation.localeCompare(b.designation));
      const pick = side === 'left' ? matching[0]! : matching[1]!;
      return { energized: pick.energized, signal: pick.signal };
    }
    return { energized: false, signal: 0 };
  }

  step(dt: number, inputs: HydraulicInputs): HydraulicStepResult {
    const hydComps = this.page.components.filter((c) => isHydraulicComponent(c.typeId));
    const hydWires = this.page.wires.filter((w) => w.domain === 'hydraulic');

    if (hydComps.length === 0) {
      return { components: {}, wires: {}, activeMarkers: new Set(), cylinderStrokes: new Map(), fluidPressures: new Map() };
    }

    const uf = new UnionFind();
    const portKey = (compId: string, portId: string): string => `${compId}::${portId}`;

    for (const c of hydComps) {
      if (c.typeId === COMPONENT_TYPE_IDS.HYD_T_JUNCTION) {
        const ports: string[] = [];
        for (const w of hydWires) {
          if (w.from.componentId === c.id) ports.push(w.from.portId);
          if (w.to.componentId === c.id) ports.push(w.to.portId);
        }
        for (let i = 1; i < ports.length; i++) {
          uf.union(portKey(c.id, ports[0]!), portKey(c.id, ports[i]!));
        }
      }
    }

    const connectedPorts = new Set<string>();
    for (const w of hydWires) {
      connectedPorts.add(portKey(w.from.componentId, w.from.portId));
      connectedPorts.add(portKey(w.to.componentId, w.to.portId));
      uf.union(portKey(w.from.componentId, w.from.portId), portKey(w.to.componentId, w.to.portId));
    }

    const nodeOf = (compId: string, portId: string): string => uf.find(portKey(compId, portId));
    const pickPort = (compId: string, candidates: string[]): string => {
      for (const p of candidates) {
        if (connectedPorts.has(portKey(compId, p))) return p;
      }
      return candidates[0]!;
    };
    const getP = (root: string): number => this.nodePressures.get(root) ?? 0;

    // Identify tank nodes (clamped to 0 bar gauge return reservoir)
    const tankRoots = new Set<string>();
    for (const c of hydComps) {
      if (c.typeId === COMPONENT_TYPE_IDS.HYD_TANK) {
        for (const tp of ['T', '1', '2']) {
          if (connectedPorts.has(portKey(c.id, tp))) tankRoots.add(nodeOf(c.id, tp));
        }
      } else if (c.typeId === COMPONENT_TYPE_IDS.HYD_POWER_PACK) {
        for (const tp of ['T', '2']) {
          if (connectedPorts.has(portKey(c.id, tp))) tankRoots.add(nodeOf(c.id, tp));
        }
      }
    }

    // Update valve spool states
    for (const c of hydComps) {
      if (!c.typeId.startsWith('hyd.valve_')) continue;
      const cfg = defaultHydValveCfg(c);
      const vst = this.getValveState(c);
      const faults = inputs.faultsByComponent.get(c.id);
      if (hasFault(faults, 'stuck_position')) continue;

      const manual = inputs.manualStates.get(c.id) ?? false;
      const solL = this.lookupSolenoid(c, 'left', cfg, inputs);
      const solR = this.lookupSolenoid(c, 'right', cfg, inputs);

      if (cfg.proportional) {
        const sigParam = typeof c.params.commandSignal === 'number' ? c.params.commandSignal : 0;
        const target = manual ? 0.5 : solL.signal !== 0 ? solL.signal : solR.signal !== 0 ? -solR.signal : sigParam;
        const alpha = Math.min(1, dt / Math.max(0.005, cfg.onDelayS));
        vst.spoolContinuous += (Math.max(-1, Math.min(1, target)) - vst.spoolContinuous) * alpha;
        vst.spoolIndex = vst.spoolContinuous > 0.04 ? 0 : vst.spoolContinuous < -0.04 ? 2 : 1;
        continue;
      }

      const leftActive = manual || solL.energized;
      const rightActive = solR.energized;
      let targetPos = vst.spoolIndex;
      if (cfg.positions === 3) {
        if (leftActive && !rightActive) targetPos = 0;
        else if (rightActive && !leftActive) targetPos = 2;
        else if (cfg.leftActuation.springReturn || cfg.rightActuation.springReturn) targetPos = cfg.initialPosition;
      } else {
        if (leftActive && !rightActive) targetPos = 1;
        else if (rightActive && !leftActive) targetPos = 0;
        else if (cfg.rightActuation.springReturn) targetPos = 0;
      }

      if (targetPos !== vst.spoolIndex) {
        if (targetPos !== vst.pendingTarget) {
          vst.pendingTarget = targetPos;
          vst.switchTimerS = 0;
        }
        vst.switchTimerS += dt;
        const delay = targetPos !== cfg.initialPosition ? cfg.onDelayS : cfg.offDelayS;
        if (vst.switchTimerS >= Math.max(0, delay)) {
          vst.spoolIndex = targetPos;
          vst.switchTimerS = 0;
        }
      }
    }

    // Effective hydraulic fluid parameters
    // Use soft numerical compliance beta_eff (~120 MPa) for explicit stability with 8 sub-steps while preserving realistic stiffness!
    const betaBar = Math.min(1500, Math.max(400, (inputs.settings.fluidBulkModulusMPa ?? 1400) * 10 * 0.1));
    const viscCSt = inputs.settings.fluidViscosityCSt ?? 46;
    const rho = inputs.settings.fluidDensityKgM3 ?? 870;
    const gAcc = inputs.settings.gravityMS2 ?? 9.81;

    const subSteps = 8;
    const h = dt / subSteps;
    const compFlows = new Map<string, number>();

    for (let sub = 0; sub < subSteps; sub++) {
      const netFlowLMin = new Map<string, number>();
      const addFlow = (root: string, qLMin: number): void => {
        if (tankRoots.has(root)) return;
        netFlowLMin.set(root, (netFlowLMin.get(root) ?? 0) + qLMin);
      };

      const transferOrifice = (rootA: string, rootB: string, qNom: number, compId?: string): number => {
        const pA = tankRoots.has(rootA) ? 0 : getP(rootA);
        const pB = tankRoots.has(rootB) ? 0 : getP(rootB);
        const q = hydraulicOrificeFlowLMin(pA, pB, qNom, viscCSt, rho);
        addFlow(rootA, -q);
        addFlow(rootB, q);
        if (compId) compFlows.set(compId, Math.max(compFlows.get(compId) ?? 0, Math.abs(q)));
        return q;
      };

      const nodeDvDtLS = new Map<string, number>();
      const addDvDt = (root: string, dvdtLS: number): void => {
        nodeDvDtLS.set(root, (nodeDvDtLS.get(root) ?? 0) + dvdtLS);
      };

      const nodeVolL = new Map<string, number>();
      const addVol = (root: string, volL: number): void => {
        nodeVolL.set(root, (nodeVolL.get(root) ?? 0.25) + volL);
      };

      for (const w of hydWires) {
        addVol(nodeOf(w.from.componentId, w.from.portId), 0.05);
      }

      for (const c of hydComps) {
        const faults = inputs.faultsByComponent.get(c.id);
        const clogFault = hasFault(faults, 'clogged');
        const clogScale = clogFault ? Math.max(0.01, 1 - clogFault.severity * 0.99) : 1.0;
        const leakFault = hasFault(faults, 'internal_leak') ?? hasFault(faults, 'external_leak');

        switch (c.typeId) {
          case COMPONENT_TYPE_IDS.HYD_PUMP_FIXED: {
            const pOutPort = pickPort(c.id, ['1', 'P']);
            const rOut = nodeOf(c.id, pOutPort);
            const flowLMin = numParam(c, 'flowLMin', 12) * clogScale;
            const maxP = numParam(c, 'maxPressureBar', 250);
            const pCur = getP(rOut);
            // Internal pump volumetric slip prevents unphysical infinite pressure if dead-headed without relief
            const slipLMin = flowLMin * Math.max(0, (pCur - maxP * 0.95) / Math.max(10, maxP * 0.1));
            const qNet = Math.max(0, flowLMin - slipLMin);
            addFlow(rOut, qNet);
            compFlows.set(c.id, qNet);
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_PUMP_VARIABLE: {
            const pOutPort = pickPort(c.id, ['1', 'P']);
            const rOut = nodeOf(c.id, pOutPort);
            const dispCm3 = numParam(c, 'displacementCm3Rev', 0);
            const rpm = numParam(c, 'speedRpm', 1450);
            const calcFlow = dispCm3 > 0 ? (dispCm3 * rpm) / 1000 : 20;
            const qMax = numParam(c, 'maxFlowLMin', numParam(c, 'flowLMin', calcFlow)) * clogScale;
            const pComp = numParam(c, 'compensatorPressureBar', 100);
            const pCur = getP(rOut);
            // Pressure-compensated swashplate smoothly reduces displacement as p approaches pComp
            const swash = Math.max(0, Math.min(1, (pComp - pCur) / Math.max(5, pComp * 0.1)));
            const q = qMax * swash;
            addFlow(rOut, q);
            compFlows.set(c.id, q);
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_POWER_PACK: {
            const rP = nodeOf(c.id, pickPort(c.id, ['1', 'P']));
            const qPump = numParam(c, 'flowLMin', 12) * clogScale;
            const pRelief = numParam(c, 'reliefPressureBar', 80);
            const pCur = getP(rP);
            addFlow(rP, qPump);
            if (pCur > pRelief) {
              const qDump = ((pCur - pRelief) / 3) * (qPump * 2.5);
              addFlow(rP, -qDump);
            }
            compFlows.set(c.id, qPump);
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_ACCUMULATOR: {
            const r = nodeOf(c.id, '1');
            const v0L = Math.max(0.2, numParam(c, 'volumeL', 2.0));
            const p0Bar = Math.max(1, numParam(c, 'prechargePressureBar', numParam(c, 'prechargeBar', 30)));
            const pRaw = getP(r);
            // Below gas precharge pressure the bladder rests against the poppet (no gas compression compliance yet)
            if (pRaw < p0Bar) {
              addVol(r, 0.05);
            } else {
              // Polytropic gas law compliance: C_gas = V0 * P0 / (gamma * P^2), equiv. oil vol = beta * C_gas
              const effCompVolL = Math.min(v0L * 8, (betaBar * v0L * p0Bar) / (1.4 * pRaw * pRaw));
              addVol(r, Math.max(0.05, effCompVolL));
            }
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_FILTER:
          case COMPONENT_TYPE_IDS.HYD_COOLER: {
            transferOrifice(nodeOf(c.id, '1'), nodeOf(c.id, '2'), numParam(c, 'nominalFlowLMin', 60) * clogScale, c.id);
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_PRESSURE_RELIEF: {
            const pIn = connectedPorts.has(portKey(c.id, 'P')) ? 'P' : '1';
            const pTank = connectedPorts.has(portKey(c.id, 'T')) ? 'T' : '2';
            const rIn = nodeOf(c.id, pIn);
            const rTank = nodeOf(c.id, pTank);
            const pSet = numParam(c, 'setPressureBar', numParam(c, 'crackingPressureBar', 80));
            const pCur = getP(rIn);
            if (pCur > pSet) {
              const openFrac = Math.min(1, (pCur - pSet) / Math.max(2, pSet * 0.05));
              const qMax = numParam(c, 'nominalFlowLMin', 80) * clogScale;
              if (connectedPorts.has(portKey(c.id, pTank))) {
                transferOrifice(rIn, rTank, qMax * openFrac, c.id);
              } else {
                const q = hydraulicOrificeFlowLMin(pCur, 0, qMax * openFrac, viscCSt, rho);
                addFlow(rIn, -q);
                compFlows.set(c.id, Math.abs(q));
              }
            }
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_PRESSURE_REDUCING: {
            const rIn = nodeOf(c.id, '1');
            const rOut = nodeOf(c.id, '2');
            const pSet = numParam(c, 'setPressureBar', 40);
            const pOut = getP(rOut);
            if (pOut < pSet) {
              const frac = Math.min(1, (pSet - pOut) / 4);
              transferOrifice(rIn, rOut, numParam(c, 'nominalFlowLMin', 40) * frac * clogScale, c.id);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_PRESSURE_SEQUENCE: {
            const rIn = nodeOf(c.id, '1');
            const rOut = nodeOf(c.id, '2');
            const pPilot = connectedPorts.has(portKey(c.id, '12')) ? getP(nodeOf(c.id, '12')) : getP(rIn);
            const pSet = numParam(c, 'setPressureBar', 50);
            if (pPilot >= pSet) {
              transferOrifice(rIn, rOut, numParam(c, 'nominalFlowLMin', 40) * clogScale, c.id);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_COUNTERBALANCE: {
            const r1 = nodeOf(c.id, '1');
            const r2 = nodeOf(c.id, '2');
            const pPilot = connectedPorts.has(portKey(c.id, '12')) ? getP(nodeOf(c.id, '12')) : 0;
            const pSet = numParam(c, 'setPressureBar', 60);
            const pilotRatio = numParam(c, 'pilotRatio', 3.0);
            const p1 = getP(r1);
            const p2 = getP(r2);
            const qNom = numParam(c, 'nominalFlowLMin', 40) * clogScale;
            // Free flow 2->1 (lifting load via check bypass), controlled lowering 1->2 when p1 + pilotRatio*pPilot >= pSet
            if (p2 > p1 + 0.5) {
              transferOrifice(r2, r1, qNom, c.id);
            } else if (p1 + pilotRatio * pPilot >= pSet) {
              const frac = Math.min(1, (p1 + pilotRatio * pPilot - pSet) / 10);
              transferOrifice(r1, r2, qNom * Math.max(0.15, frac), c.id);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_THROTTLE: {
            const open = Math.max(0.01, Math.min(1, numParam(c, 'openingPct', 50) / 100));
            transferOrifice(nodeOf(c.id, '1'), nodeOf(c.id, '2'), numParam(c, 'nominalFlowLMin', 35) * open * clogScale, c.id);
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_THROTTLE_CHECK: {
            const open = Math.max(0.01, Math.min(1, numParam(c, 'openingPct', 35) / 100));
            const r1 = nodeOf(c.id, '1');
            const r2 = nodeOf(c.id, '2');
            const qNom = numParam(c, 'nominalFlowLMin', 40) * clogScale;
            const eff = getP(r1) >= getP(r2) ? qNom : qNom * open;
            transferOrifice(r1, r2, eff, c.id);
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_FLOW_CONTROL_COMP: {
            // Pressure-compensated 2-way flow control maintains constant targetFlowLMin independent of load dP!
            const r1 = nodeOf(c.id, '1');
            const r2 = nodeOf(c.id, '2');
            const dp = getP(r1) - getP(r2);
            const targetQ = numParam(c, 'targetFlowLMin', 6.0) * clogScale;
            if (dp > 0.5) {
              const q = targetQ * Math.min(1, dp / 4.0);
              addFlow(r1, -q);
              addFlow(r2, q);
              compFlows.set(c.id, q);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_CHECK_VALVE: {
            const r1 = nodeOf(c.id, '1');
            const r2 = nodeOf(c.id, '2');
            if (getP(r1) > getP(r2) + numParam(c, 'crackingPressureBar', 0.5)) {
              transferOrifice(r1, r2, numParam(c, 'nominalFlowLMin', 50) * clogScale, c.id);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_PILOT_CHECK: {
            const r1 = nodeOf(c.id, '1');
            const r2 = nodeOf(c.id, '2');
            const pPilot = connectedPorts.has(portKey(c.id, '12')) ? getP(nodeOf(c.id, '12')) : 0;
            if (getP(r1) > getP(r2) + 0.5 || pPilot >= numParam(c, 'pilotPressureBar', 5)) {
              transferOrifice(r1, r2, numParam(c, 'nominalFlowLMin', 45) * clogScale, c.id);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_VALVE_2_2:
          case COMPONENT_TYPE_IDS.HYD_VALVE_3_2:
          case COMPONENT_TYPE_IDS.HYD_VALVE_4_2:
          case COMPONENT_TYPE_IDS.HYD_VALVE_4_3:
          case COMPONENT_TYPE_IDS.HYD_VALVE_PROP_4_3: {
            const cfg = defaultHydValveCfg(c);
            const vst = this.getValveState(c);
            const qNom = cfg.nominalFlowLMin * clogScale;

            const applyBox = (box: ValveBoxSpec | undefined, scale: number): void => {
              if (!box) return;
              for (const path of box.paths) {
                const pFrom = resolveHydPortAlias(c, path.from, connectedPorts);
                const pTo = resolveHydPortAlias(c, path.to, connectedPorts);
                if (connectedPorts.has(portKey(c.id, pFrom)) && connectedPorts.has(portKey(c.id, pTo))) {
                  transferOrifice(nodeOf(c.id, pFrom), nodeOf(c.id, pTo), qNom * scale, c.id);
                }
              }
            };

            if (cfg.proportional) {
              const u = vst.spoolContinuous;
              const mag = Math.abs(u);
              if (mag > 0.01) {
                applyBox(cfg.boxes[u > 0 ? 2 : 0], mag);
              }
            } else {
              applyBox(cfg.boxes[vst.spoolIndex] ?? cfg.boxes[0], 1.0);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_CYL_DOUBLE:
          case COMPONENT_TYPE_IDS.HYD_CYL_SINGLE: {
            const cfg = defaultHydCylCfg(c);
            const st = this.getCylState(c);
            const strokeM = Math.max(0.01, cfg.strokeMm / 1000);
            const rBore = (cfg.boreMm / 1000) / 2;
            const rRod = (cfg.rodMm / 1000) / 2;
            const areaA = Math.PI * rBore * rBore;
            const areaB = Math.max(areaA * 0.25, Math.PI * (rBore * rBore - rRod * rRod));

            const rA = nodeOf(c.id, cfg.acting === 'single' ? pickPort(c.id, ['2', 'A', '4']) : pickPort(c.id, ['4', 'A']));
            const rB = cfg.acting === 'single' ? '' : nodeOf(c.id, pickPort(c.id, ['2', 'B']));
            addVol(rA, 0.08 + areaA * st.posM * 1000);
            if (rB) addVol(rB, 0.08 + areaB * (strokeM - st.posM) * 1000);

            const pA = getP(rA);
            const pB = rB ? getP(rB) : 0;

            if (leakFault && rB) {
              transferOrifice(rA, rB, 8 * leakFault.severity, c.id);
            }

            const fPress = pA * 1e5 * areaA - pB * 1e5 * areaB;
            const fSpring =
              cfg.springReturnSide === 'retract' ? -(cfg.springPreloadN + cfg.springStiffnessNPerM * st.posM) : 0;
            const fExt = -cfg.externalLoadN - cfg.pistonMassKg * gAcc * Math.sin((cfg.inclinationDeg * Math.PI) / 180);

            const fDrive = fPress + fSpring + fExt;
            let fNet = fDrive;
            if (Math.abs(st.velMS) < 1e-4) {
              if (Math.abs(fDrive) <= cfg.staticFrictionN) {
                fNet = 0;
                st.velMS = 0;
              } else {
                fNet = fDrive - Math.sign(fDrive) * cfg.staticFrictionN;
              }
            } else {
              fNet = fDrive - Math.sign(st.velMS) * cfg.dynamicFrictionN - cfg.viscousDampingNsPerM * st.velMS;
            }

            const mass = Math.max(1.0, cfg.pistonMassKg);
            st.velMS += (fNet / mass) * h;
            st.posM += st.velMS * h;
            if (st.posM <= 0) {
              st.posM = 0;
              if (st.velMS < 0) st.velMS = 0;
            } else if (st.posM >= strokeM) {
              st.posM = strokeM;
              if (st.velMS > 0) st.velMS = 0;
            }
            st.forceN = fPress;

            addDvDt(rA, areaA * st.velMS * 1000);
            if (rB) addDvDt(rB, -areaB * st.velMS * 1000);
            break;
          }
          case COMPONENT_TYPE_IDS.HYD_MOTOR: {
            const rA = nodeOf(c.id, pickPort(c.id, ['1', 'A']));
            const rB = nodeOf(c.id, pickPort(c.id, ['2', 'B']));
            const pA = getP(rA);
            const pB = getP(rB);
            let ms = this.motorStates.get(c.id);
            if (!ms) {
              ms = { angleDeg: 0, omegaRadS: 0, torqueNm: 0 };
              this.motorStates.set(c.id, ms);
            }
            const dispCc = numParam(c, 'displacementCc', 25);
            const torque = ((pA - pB) * 1e5 * (dispCc * 1e-6)) / (2 * Math.PI);
            const inertia = Math.max(1e-3, numParam(c, 'inertiaKgM2', 0.01));
            const damp = numParam(c, 'viscousDamping', 0.05);
            const load = numParam(c, 'loadTorqueNm', 0);
            const netT = torque - damp * ms.omegaRadS - Math.sign(ms.omegaRadS || torque) * load;
            ms.omegaRadS += (netT / inertia) * h;
            ms.angleDeg = ((ms.angleDeg + (ms.omegaRadS * 180) / Math.PI * h) % 360 + 360) % 360;
            ms.torqueNm = torque;
            // Motor flow Q = Vg * omega / (2*pi) [m3/s -> l/min]
            const qMotorLMin = ((dispCc * 1e-6 * ms.omegaRadS) / (2 * Math.PI)) * 60_000;
            addFlow(rA, -qMotorLMin);
            addFlow(rB, qMotorLMin);
            compFlows.set(c.id, Math.abs(qMotorLMin));
            break;
          }
        }
      }

      const allNodes = new Set<string>([...nodeVolL.keys(), ...netFlowLMin.keys(), ...this.nodePressures.keys()]);
      for (const root of allNodes) {
        if (tankRoots.has(root)) {
          this.nodePressures.set(root, 0);
          continue;
        }
        const volL = Math.max(0.1, nodeVolL.get(root) ?? 0.25);
        const qNetLS = (netFlowLMin.get(root) ?? 0) / 60;
        const dvdtLS = nodeDvDtLS.get(root) ?? 0;
        const dpdt = (betaBar / volL) * (qNetLS - dvdtLS);
        const maxJump = 25;
        const nextP = Math.max(0, Math.min(350, getP(root) + Math.max(-maxJump, Math.min(maxJump, dpdt * h))));
        this.nodePressures.set(root, nextP);
      }
    }

    const compResults: Record<string, ComponentRuntimeState> = {};
    const activeMarkers = new Set<string>();
    const cylStrokes = new Map<string, number>();
    const fluidPressures = new Map<string, number>();

    for (const c of hydComps) {
      const faults = inputs.faultsByComponent.get(c.id);
      const faultActive = Boolean(faults && faults.length > 0);
      const flowLMin = compFlows.get(c.id) ?? 0;

      if (c.typeId === COMPONENT_TYPE_IDS.HYD_CYL_DOUBLE || c.typeId === COMPONENT_TYPE_IDS.HYD_CYL_SINGLE) {
        const cfg = defaultHydCylCfg(c);
        const st = this.getCylState(c);
        const posMm = st.posM * 1000;
        const ratio = cfg.strokeMm > 0 ? posMm / cfg.strokeMm : 0;
        const pA = getP(nodeOf(c.id, cfg.acting === 'single' ? pickPort(c.id, ['2', 'A', '4']) : pickPort(c.id, ['4', 'A'])));
        const pB = cfg.acting === 'single' ? 0 : getP(nodeOf(c.id, pickPort(c.id, ['2', 'B'])));
        cylStrokes.set(c.id, ratio);
        for (const mk of cfg.markers) {
          if (posMm >= Math.min(mk.startMm, mk.endMm) - 1.5 && posMm <= Math.max(mk.startMm, mk.endMm) + 1.5) {
            activeMarkers.add(mk.label);
          }
        }
        compResults[c.id] = {
          componentId: c.id,
          positionMm: posMm,
          strokeRatio: ratio,
          velocityMS: st.velMS,
          forceN: st.forceN,
          pressureABar: pA,
          pressureBBar: pB,
          pressureBar: Math.max(pA, pB),
          faultActive,
        };
      } else if (c.typeId.startsWith('hyd.valve_')) {
        const cfg = defaultHydValveCfg(c);
        const vst = this.getValveState(c);
        const pPort = resolveHydPortAlias(c, '1', connectedPorts);
        compResults[c.id] = {
          componentId: c.id,
          spoolPosition: cfg.proportional ? vst.spoolContinuous : vst.spoolIndex,
          controlSignal: cfg.proportional ? vst.spoolContinuous : undefined,
          pressureBar: getP(nodeOf(c.id, pPort)),
          flowLMin,
          actuated: vst.spoolIndex !== cfg.initialPosition,
          manualPressed: inputs.manualStates.get(c.id) ?? false,
          faultActive,
        };
      } else if (c.typeId === COMPONENT_TYPE_IDS.HYD_MOTOR) {
        const ms = this.motorStates.get(c.id) ?? { angleDeg: 0, omegaRadS: 0, torqueNm: 0 };
        compResults[c.id] = {
          componentId: c.id,
          angleDeg: ms.angleDeg,
          rpm: (ms.omegaRadS * 60) / (2 * Math.PI),
          torqueNm: ms.torqueNm,
          flowLMin,
          pressureABar: getP(nodeOf(c.id, 'A')),
          pressureBBar: getP(nodeOf(c.id, 'B')),
          faultActive,
        };
      } else {
        const pPort = connectedPorts.has(portKey(c.id, 'P')) ? 'P' : '1';
        const p = getP(nodeOf(c.id, pPort));
        fluidPressures.set(c.id, p);
        fluidPressures.set(c.designation, p);
        compResults[c.id] = {
          componentId: c.id,
          pressureBar: p,
          flowLMin,
          energized: p > 2 || flowLMin > 0.2,
          faultActive,
        };
      }
    }

    const wireResults: Record<string, WireRuntimeState> = {};
    for (const w of hydWires) {
      const p = getP(nodeOf(w.from.componentId, w.from.portId));
      const flow = Math.max(compFlows.get(w.from.componentId) ?? 0, compFlows.get(w.to.componentId) ?? 0);
      wireResults[w.id] = {
        wireId: w.id,
        domain: 'hydraulic',
        pressureBar: p,
        flowLMin: flow,
        flowDirection: flow > 0.05 ? 1 : 0,
        energized: p > 2.0,
      };
    }

    return {
      components: compResults,
      wires: wireResults,
      activeMarkers,
      cylinderStrokes: cylStrokes,
      fluidPressures,
    };
  }
}
