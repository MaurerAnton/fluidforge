// SPDX-License-Identifier: AGPL-3.0-only
// Real compressible pneumatics & Venturi vacuum physics solver (ISO 6358 + Newtonian actuator dynamics).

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

export interface PneumaticInputs {
  manualStates: ReadonlyMap<string, boolean>;
  solenoidOutputs: ReadonlyMap<
    string,
    { energized: boolean; signal: number; voltageV: number; componentId: string; designation: string; targetLabel?: string; targetValveId?: string }
  >;
  faultsByComponent: ReadonlyMap<string, FaultInjection[]>;
  settings: SimulationSettings;
}

export interface PneumaticStepResult {
  components: Record<string, ComponentRuntimeState>;
  wires: Record<string, WireRuntimeState>;
  /** Active mechanical/magnetic marker labels currently triggered by cylinder positions. */
  activeMarkers: Set<string>;
  /** Cylinder ID -> normalized stroke ratio 0..1. */
  cylinderStrokes: Map<string, number>;
  /** Component ID / designation -> gauge pressure (bar) for electrical pressure switches. */
  fluidPressures: Map<string, number>;
}

interface CylinderState {
  posM: number;
  velMS: number;
  forceN: number;
}

interface ValveState {
  /** Discrete active box index (0, 1, or 2) or continuous spool ratio (-1..1). */
  spoolIndex: number;
  spoolContinuous: number;
  pendingTarget: number;
  switchTimerS: number;
}

interface TimerValveState {
  chargeBar: number;
  elapsedS: number;
}

interface TwoHandState {
  tLeftOn: number | null;
  tRightOn: number | null;
  valid: boolean;
}

interface CounterValveState {
  count: number;
  prevPulse: boolean;
}

interface RotaryState {
  angleDeg: number;
  omegaRadS: number;
  torqueNm: number;
}

const P_ATM_BAR = 1.01325;
const B_CRIT = 0.528;
const KAPPA_AIR = 1.2; // Polytropic exponent for practical pneumatic cylinders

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
 * ISO 6358 compressible pneumatic orifice standard volume flow rate (l/min ANR).
 * Positive flow goes from p1GaugeBar -> p2GaugeBar.
 * `qNN` is nominal flow (l/min ANR) at p1_abs = 6 bar, p2_abs = 5 bar (dP = 1 bar).
 */
export function iso6358FlowLMin(p1GaugeBar: number, p2GaugeBar: number, qNNLMin: number, tempK = 293.15): number {
  if (qNNLMin <= 0) return 0;
  const p1Abs = Math.max(0.05, p1GaugeBar + P_ATM_BAR);
  const p2Abs = Math.max(0.05, p2GaugeBar + P_ATM_BAR);
  if (Math.abs(p1Abs - p2Abs) < 1e-6) return 0;

  const sign = p1Abs >= p2Abs ? 1 : -1;
  const pHi = sign > 0 ? p1Abs : p2Abs;
  const pLo = sign > 0 ? p2Abs : p1Abs;

  // Compute sonic conductance C [l/(min·bar)] from nominal qNN at (6 bar -> 5 bar)
  const ratioNom = 5.0 / 6.0;
  const subNom = Math.sqrt(Math.max(1e-6, 1 - Math.pow((ratioNom - B_CRIT) / (1 - B_CRIT), 2)));
  const C = qNNLMin / (6.0 * subNom);

  const ratio = pLo / pHi;
  const tempFactor = Math.sqrt(293.15 / Math.max(200, tempK));

  let qAbs: number;
  if (ratio <= B_CRIT) {
    // Choked (sonic) regime
    qAbs = C * pHi * tempFactor;
  } else {
    // Subsonic elliptical regime with smooth linear regularization near ratio = 1
    const u = (ratio - B_CRIT) / (1 - B_CRIT);
    const radicand = Math.max(0, 1 - u * u);
    qAbs = C * pHi * tempFactor * Math.sqrt(radicand);
  }
  return sign * qAbs;
}

function isPneumaticComponent(typeId: string): boolean {
  return typeId.startsWith('pneu.') || typeId === COMPONENT_TYPE_IDS.MECH_DISTANCE_RULE;
}

function defaultCylinderCfg(comp: ComponentInstance): CylinderConfig {
  if (comp.cylinderConfig) return comp.cylinderConfig;
  const isSingle = comp.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_SINGLE;
  return {
    acting: isSingle ? 'single' : 'double',
    boreMm: numParam(comp, 'boreMm', 20),
    rodMm: numParam(comp, 'rodMm', 8),
    strokeMm: numParam(comp, 'strokeMm', 100),
    pistonMassKg: numParam(comp, 'pistonMassKg', 0.5),
    externalLoadN: numParam(comp, 'externalLoadN', 0),
    inclinationDeg: numParam(comp, 'inclinationDeg', 0),
    staticFrictionN: numParam(comp, 'staticFrictionN', 3),
    dynamicFrictionN: numParam(comp, 'dynamicFrictionN', 2),
    viscousDampingNsPerM: numParam(comp, 'viscousDampingNsPerM', 15),
    springStiffnessNPerM: isSingle ? numParam(comp, 'springStiffnessNPerM', 150) : 0,
    springPreloadN: isSingle ? numParam(comp, 'springPreloadN', 15) : 0,
    springReturnSide: isSingle ? 'retract' : 'none',
    cushioningLengthMm: 8,
    cushioningDamping: 60,
    initialPosMm: 0,
    markers: [],
  };
}

function defaultValveCfg(comp: ComponentInstance): ValveConfig {
  if (comp.valveConfig) return comp.valveConfig;
  const ways: 2 | 3 | 4 | 5 =
    comp.typeId === COMPONENT_TYPE_IDS.PNEU_VALVE_2_2
      ? 2
      : comp.typeId === COMPONENT_TYPE_IDS.PNEU_VALVE_3_2
        ? 3
        : comp.typeId === COMPONENT_TYPE_IDS.PNEU_VALVE_4_2 || comp.typeId === COMPONENT_TYPE_IDS.PNEU_VALVE_4_3
          ? 4
          : 5;
  const positions: 2 | 3 =
    comp.typeId === COMPONENT_TYPE_IDS.PNEU_VALVE_4_3 ||
    comp.typeId === COMPONENT_TYPE_IDS.PNEU_VALVE_5_3 ||
    comp.typeId === COMPONENT_TYPE_IDS.PNEU_VALVE_PROP_5_3
      ? 3
      : 2;
  const centerType = positions === 3 ? 'closed' : undefined;
  return {
    ways,
    positions,
    initialPosition: positions === 3 ? 1 : 0,
    centerType,
    boxes: buildValveBoxes(ways, positions, centerType),
    leftActuation: { manual: 'pushbutton', mechanical: 'none', fluid: 'direct', electric: 'solenoid', springReturn: positions === 3 },
    rightActuation: { manual: 'none', mechanical: 'none', fluid: positions === 3 ? 'direct' : 'none', electric: positions === 3 ? 'solenoid' : 'none', springReturn: true },
    proportional: comp.typeId === COMPONENT_TYPE_IDS.PNEU_VALVE_PROP_5_3,
    nominalFlowLMin: numParam(comp, 'nominalFlowLMin', numParam(comp, 'qNN', 600)),
    onDelayS: numParam(comp, 'onDelayS', 0.015),
    offDelayS: numParam(comp, 'offDelayS', 0.02),
  };
}

export class PneumaticSolver {
  private readonly page: CircuitPage;
  private nodePressures = new Map<string, number>(); // nodeRoot -> gauge pressure bar
  private cylStates = new Map<string, CylinderState>();
  private valveStates = new Map<string, ValveState>();
  private timerStates = new Map<string, TimerValveState>();
  private twoHandStates = new Map<string, TwoHandState>();
  private counterStates = new Map<string, CounterValveState>();
  private rotaryStates = new Map<string, RotaryState>();
  private stepModuleLatches = new Map<string, boolean>();
  private startupElapsed = new Map<string, number>();
  private simTimeS = 0;

  constructor(page: CircuitPage) {
    this.page = page;
    this.reset();
  }

  reset(): void {
    this.nodePressures.clear();
    this.cylStates.clear();
    this.valveStates.clear();
    this.timerStates.clear();
    this.twoHandStates.clear();
    this.counterStates.clear();
    this.rotaryStates.clear();
    this.stepModuleLatches.clear();
    this.startupElapsed.clear();
    this.simTimeS = 0;

    for (const c of this.page.components) {
      if (
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE ||
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_SINGLE ||
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_RODLESS ||
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_TANDEM ||
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_MULTIPOS
      ) {
        const cfg = defaultCylinderCfg(c);
        this.cylStates.set(c.id, { posM: (cfg.initialPosMm ?? 0) / 1000, velMS: 0, forceN: 0 });
      }
      if (c.typeId.startsWith('pneu.valve_')) {
        const cfg = defaultValveCfg(c);
        this.valveStates.set(c.id, {
          spoolIndex: cfg.initialPosition,
          spoolContinuous: 0,
          pendingTarget: cfg.initialPosition,
          switchTimerS: 0,
        });
      }
    }
  }

  private getValveState(comp: ComponentInstance): ValveState {
    let st = this.valveStates.get(comp.id);
    if (!st) {
      const cfg = defaultValveCfg(comp);
      st = { spoolIndex: cfg.initialPosition, spoolContinuous: 0, pendingTarget: cfg.initialPosition, switchTimerS: 0 };
      this.valveStates.set(comp.id, st);
    }
    return st;
  }

  private getCylState(comp: ComponentInstance): CylinderState {
    let st = this.cylStates.get(comp.id);
    if (!st) {
      const cfg = defaultCylinderCfg(comp);
      st = { posM: (cfg.initialPosMm ?? 0) / 1000, velMS: 0, forceN: 0 };
      this.cylStates.set(comp.id, st);
    }
    return st;
  }

  private lookupSolenoid(
    valve: ComponentInstance,
    side: 'left' | 'right',
    cfg: ValveConfig,
    inputs: PneumaticInputs
  ): { energized: boolean; signal: number } {
    const act = side === 'left' ? cfg.leftActuation : cfg.rightActuation;
    if (act.electric === 'none') return { energized: false, signal: 0 };

    const candidates: string[] = [];
    if (act.solenoidLabel) candidates.push(act.solenoidLabel);
    if (side === 'left' && valve.links?.leftSolenoid) candidates.push(valve.links.leftSolenoid);
    if (side === 'right' && valve.links?.rightSolenoid) candidates.push(valve.links.rightSolenoid);
    if (side === 'left' && valve.links?.targetLabel) candidates.push(valve.links.targetLabel);
    if (side === 'left') candidates.push(valve.designation);

    for (const key of candidates) {
      const rec = inputs.solenoidOutputs.get(key) ?? inputs.solenoidOutputs.get(`${valve.id}:${key}`);
      if (rec) return { energized: rec.energized, signal: rec.signal };
    }

    // Fallback: scan solenoidOutputs whose targetValveId matches this valve
    const matching: Array<{ energized: boolean; signal: number; designation: string }> = [];
    for (const rec of inputs.solenoidOutputs.values()) {
      if (rec.targetValveId === valve.id || rec.targetLabel === valve.designation) {
        if (!matching.some((m) => m.designation === rec.designation)) {
          matching.push(rec);
        }
      }
    }
    if (matching.length === 1 && side === 'left') {
      return { energized: matching[0]!.energized, signal: matching[0]!.signal };
    }
    if (matching.length >= 2) {
      matching.sort((a, b) => a.designation.localeCompare(b.designation));
      const pick = side === 'left' ? matching[0]! : matching[1]!;
      return { energized: pick.energized, signal: pick.signal };
    }
    return { energized: false, signal: 0 };
  }

  step(dt: number, inputs: PneumaticInputs): PneumaticStepResult {
    this.simTimeS += dt;
    const pneuComps = this.page.components.filter((c) => isPneumaticComponent(c.typeId));
    const pneuWires = this.page.wires.filter((w) => w.domain === 'pneumatic');

    if (pneuComps.length === 0) {
      return { components: {}, wires: {}, activeMarkers: new Set(), cylinderStrokes: new Map(), fluidPressures: new Map() };
    }

    // 1. Build nodal network via Union-Find across directly connected pneumatic wires
    const uf = new UnionFind();
    const portKey = (compId: string, portId: string): string => `${compId}::${portId}`;

    for (const c of pneuComps) {
      if (c.typeId === COMPONENT_TYPE_IDS.PNEU_T_JUNCTION || c.typeId === COMPONENT_TYPE_IDS.PNEU_MANIFOLD) {
        const ports: string[] = [];
        for (const w of pneuWires) {
          if (w.from.componentId === c.id) ports.push(w.from.portId);
          if (w.to.componentId === c.id) ports.push(w.to.portId);
        }
        for (let i = 1; i < ports.length; i++) {
          uf.union(portKey(c.id, ports[0]!), portKey(c.id, ports[i]!));
        }
      }
    }

    for (const w of pneuWires) {
      uf.union(portKey(w.from.componentId, w.from.portId), portKey(w.to.componentId, w.to.portId));
    }

    const nodeOf = (compId: string, portId: string): string => uf.find(portKey(compId, portId));

    // Compute per-node base volume (liters) from hoses + accumulators
    const baseNodeVolL = new Map<string, number>();
    const addVol = (root: string, volL: number): void => {
      baseNodeVolL.set(root, (baseNodeVolL.get(root) ?? 0.025) + volL);
    };

    for (const w of pneuWires) {
      const r = nodeOf(w.from.componentId, w.from.portId);
      const lenM = w.lengthM ?? 0.5;
      const dMm = w.innerDiameterMm ?? 4;
      const areaM2 = Math.PI * Math.pow((dMm / 1000) / 2, 2);
      addVol(r, areaM2 * lenM * 1000);
    }

    for (const c of pneuComps) {
      if (c.typeId === COMPONENT_TYPE_IDS.PNEU_ACCUMULATOR) {
        const volL = Math.max(0.05, numParam(c, 'volumeL', 1.0));
        addVol(nodeOf(c.id, '1'), volL);
      }
    }

    const connectedPorts = new Set<string>();
    for (const w of pneuWires) {
      connectedPorts.add(portKey(w.from.componentId, w.from.portId));
      connectedPorts.add(portKey(w.to.componentId, w.to.portId));
    }

    const pickPort = (compId: string, candidates: string[]): string => {
      for (const p of candidates) {
        if (connectedPorts.has(portKey(compId, p))) return p;
      }
      return candidates[0]!;
    };
    const hasAnyPort = (compId: string, candidates: string[]): boolean =>
      candidates.some((p) => connectedPorts.has(portKey(compId, p)));

    const getP = (root: string): number => this.nodePressures.get(root) ?? 0;

    // 2. Collect current cylinder markers BEFORE evaluating roller/mechanical valves
    const activeMarkers = new Set<string>();
    const cylStrokes = new Map<string, number>();
    for (const c of pneuComps) {
      if (
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE ||
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_SINGLE ||
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_RODLESS ||
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_TANDEM ||
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_MULTIPOS
      ) {
        const cfg = defaultCylinderCfg(c);
        const st = this.getCylState(c);
        const posMm = st.posM * 1000;
        cylStrokes.set(c.id, cfg.strokeMm > 0 ? posMm / cfg.strokeMm : 0);
        for (const mk of cfg.markers) {
          const tol = 1.5;
          if (posMm >= Math.min(mk.startMm, mk.endMm) - tol && posMm <= Math.max(mk.startMm, mk.endMm) + tol) {
            activeMarkers.add(mk.label);
          }
        }
      }
    }

    // Also inspect distance rules linked to cylinders
    for (const dr of pneuComps) {
      if (dr.typeId !== COMPONENT_TYPE_IDS.MECH_DISTANCE_RULE) continue;
      const cylId = dr.links?.cylinderId || dr.links?.targetComponentId;
      if (!cylId) continue;
      const cylComp = pneuComps.find((x) => x.id === cylId);
      if (!cylComp) continue;
      const st = this.getCylState(cylComp);
      const posMm = st.posM * 1000;
      for (let k = 1; k <= 6; k++) {
        const lbl = String(dr.params[`label${k}`] ?? '').trim();
        const x1 = numParam(dr, `x${k}1`, -1);
        const x2 = numParam(dr, `x${k}2`, -1);
        if (lbl && x1 >= 0 && x2 >= 0) {
          if (posMm >= Math.min(x1, x2) - 1.5 && posMm <= Math.max(x1, x2) + 1.5) {
            activeMarkers.add(lbl);
          }
        }
      }
    }

    // 3. Update directional valve spool states
    for (const c of pneuComps) {
      if (!c.typeId.startsWith('pneu.valve_')) continue;
      const cfg = defaultValveCfg(c);
      const vst = this.getValveState(c);
      const faults = inputs.faultsByComponent.get(c.id);
      if (hasFault(faults, 'stuck_position')) continue;

      const manual = inputs.manualStates.get(c.id) ?? false;
      const solL = this.lookupSolenoid(c, 'left', cfg, inputs);
      const solR = this.lookupSolenoid(c, 'right', cfg, inputs);

      // Pilot pneumatic pressure inputs (ports 14 / 12)
      const pPilotL = connectedPorts.has(portKey(c.id, '14')) ? getP(nodeOf(c.id, '14')) : connectedPorts.has(portKey(c.id, '12')) && cfg.ways <= 3 ? getP(nodeOf(c.id, '12')) : 0;
      const pPilotR = cfg.ways >= 4 && connectedPorts.has(portKey(c.id, '12')) ? getP(nodeOf(c.id, '12')) : 0;
      const pilotThreshold = 1.5;

      // Mechanical roller actuation via marker label
      const mechLabelL = c.links?.leftMarker || (cfg.leftActuation.mechanical !== 'none' ? c.designation : '');
      const mechL = Boolean(mechLabelL && activeMarkers.has(mechLabelL));

      if (cfg.proportional) {
        const targetSig = manual ? 0.5 : solL.signal !== 0 ? solL.signal : -solR.signal;
        const alpha = Math.min(1, dt / Math.max(0.005, cfg.onDelayS));
        vst.spoolContinuous += (Math.max(-1, Math.min(1, targetSig)) - vst.spoolContinuous) * alpha;
        vst.spoolIndex = vst.spoolContinuous > 0.05 ? 0 : vst.spoolContinuous < -0.05 ? 2 : 1;
        continue;
      }

      const leftActive =
        manual ||
        solL.energized ||
        mechL ||
        (cfg.leftActuation.fluid !== 'none' && pPilotL >= pilotThreshold);
      const rightActive =
        solR.energized ||
        (cfg.rightActuation.fluid !== 'none' && pPilotR >= pilotThreshold);

      let targetPos = vst.spoolIndex;
      if (cfg.positions === 3) {
        // 3-position valve: box 0 = left actuated, box 1 = center, box 2 = right actuated
        if (leftActive && !rightActive) targetPos = 0;
        else if (rightActive && !leftActive) targetPos = 2;
        else if (cfg.leftActuation.springReturn || cfg.rightActuation.springReturn) targetPos = cfg.initialPosition;
      } else {
        // 2-position valve: box 0 = rest (right spring active), box 1 = actuated (left actuator active)
        if (leftActive && !rightActive) {
          targetPos = 1;
        } else if (rightActive && !leftActive) {
          targetPos = 0;
        } else if (!leftActive && !rightActive) {
          if (cfg.rightActuation.springReturn) targetPos = 0;
          else if (cfg.leftActuation.springReturn) targetPos = 1;
          // else bistable detent: hold previous spoolIndex!
        }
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
      } else {
        vst.pendingTarget = targetPos;
        vst.switchTimerS = 0;
      }
    }

    // 4. Adaptive sub-stepping for compressible fluid pressure ODEs & cylinder mechanics
    const subSteps = 6;
    const h = dt / subSteps;
    const tempK = (inputs.settings.ambientTempC ?? 20) + 273.15;
    const gAcc = inputs.settings.gravityMS2 ?? 9.81;

    const compFlows = new Map<string, number>();

    for (let sub = 0; sub < subSteps; sub++) {
      const netFlowLMin = new Map<string, number>();
      const addFlow = (root: string, qLMin: number): void => {
        netFlowLMin.set(root, (netFlowLMin.get(root) ?? 0) + qLMin);
      };

      const transferOrifice = (rootA: string, rootB: string, qNN: number, compId?: string): number => {
        const pA = getP(rootA);
        const pB = getP(rootB);
        const q = iso6358FlowLMin(pA, pB, qNN, tempK);
        addFlow(rootA, -q);
        addFlow(rootB, q);
        if (compId) compFlows.set(compId, Math.max(compFlows.get(compId) ?? 0, Math.abs(q)));
        return q;
      };

      const ventToAtm = (root: string, qNN: number, compId?: string): number => {
        const p = getP(root);
        const q = iso6358FlowLMin(p, 0, qNN, tempK);
        addFlow(root, -q);
        if (compId) compFlows.set(compId, Math.max(compFlows.get(compId) ?? 0, Math.abs(q)));
        return q;
      };

      const nodeDvDtLS = new Map<string, number>();
      const addDvDt = (root: string, dvdtLS: number): void => {
        nodeDvDtLS.set(root, (nodeDvDtLS.get(root) ?? 0) + dvdtLS);
      };

      const dynamicVolL = new Map<string, number>();
      for (const [r, v] of baseNodeVolL) dynamicVolL.set(r, v);

      for (const c of pneuComps) {
        const faults = inputs.faultsByComponent.get(c.id);
        const clogFault = hasFault(faults, 'clogged');
        const clogScale = clogFault ? Math.max(0.01, 1 - clogFault.severity * 0.99) : 1.0;
        const pDropFault = hasFault(faults, 'pressure_drop');
        const leakFault = hasFault(faults, 'internal_leak') ?? hasFault(faults, 'external_leak');

        switch (c.typeId) {
          case COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY: {
            const pSet = numParam(c, 'pressureBar', 6.0) * (pDropFault ? Math.max(0.1, 1 - pDropFault.severity * 0.8) : 1);
            const qMax = numParam(c, 'maxFlowLMin', 1200) * clogScale;
            const root = nodeOf(c.id, '1');
            const q = iso6358FlowLMin(pSet, getP(root), qMax, tempK);
            addFlow(root, q);
            compFlows.set(c.id, Math.abs(q));
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_FRL_UNIT:
          case COMPONENT_TYPE_IDS.PNEU_FRL_SIMPLIFIED:
          case COMPONENT_TYPE_IDS.PNEU_PRESSURE_REGULATOR: {
            const pSet = numParam(c, 'setPressureBar', numParam(c, 'pressureBar', 6.0)) * (pDropFault ? 0.3 : 1);
            const qNom = numParam(c, 'nominalFlowLMin', 800) * clogScale;
            const rIn = nodeOf(c.id, '1');
            const rOut = nodeOf(c.id, '2');
            const pIn = getP(rIn);
            const pOut = getP(rOut);
            if (pOut < pSet && pIn > pOut) {
              const effTarget = Math.min(pIn, pSet);
              const q = iso6358FlowLMin(effTarget, pOut, qNom, tempK);
              addFlow(rIn, -q);
              addFlow(rOut, q);
              compFlows.set(c.id, Math.abs(q));
            } else if (pOut > pSet + 0.05) {
              // Relieving regulator vents excess downstream pressure
              const q = iso6358FlowLMin(pOut, pSet, qNom * 0.4, tempK);
              addFlow(rOut, -q);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_STARTUP_VALVE: {
            const rIn = nodeOf(c.id, '1');
            const rOut = nodeOf(c.id, '2');
            const rampS = Math.max(0.1, numParam(c, 'rampTimeS', 1.0));
            const el = (this.startupElapsed.get(c.id) ?? 0) + h;
            this.startupElapsed.set(c.id, el);
            const frac = Math.min(1, el / rampS);
            transferOrifice(rIn, rOut, numParam(c, 'nominalFlowLMin', 700) * frac * clogScale, c.id);
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_SILENCER: {
            ventToAtm(nodeOf(c.id, '1'), numParam(c, 'nominalFlowLMin', 1200) * clogScale, c.id);
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_THROTTLE: {
            const opening = Math.max(0.01, Math.min(1, numParam(c, 'openingPct', 50) / 100));
            const qNom = numParam(c, 'nominalFlowLMin', 400) * opening * clogScale;
            transferOrifice(nodeOf(c.id, '1'), nodeOf(c.id, '2'), qNom, c.id);
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_THROTTLE_CHECK: {
            const opening = Math.max(0.01, Math.min(1, numParam(c, 'openingPct', 35) / 100));
            const qFull = numParam(c, 'nominalFlowLMin', 500) * clogScale;
            const r1 = nodeOf(c.id, '1');
            const r2 = nodeOf(c.id, '2');
            const p1 = getP(r1);
            const p2 = getP(r2);
            // Free flow 1 -> 2 (check opens), throttled flow 2 -> 1 (meter-out control!)
            const effQ = p1 >= p2 ? qFull : qFull * opening;
            transferOrifice(r1, r2, effQ, c.id);
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_CHECK_VALVE: {
            const r1 = nodeOf(c.id, '1');
            const r2 = nodeOf(c.id, '2');
            const crack = numParam(c, 'crackingPressureBar', 0.1);
            if (getP(r1) > getP(r2) + crack) {
              transferOrifice(r1, r2, numParam(c, 'nominalFlowLMin', 600) * clogScale, c.id);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_PILOT_CHECK: {
            const r1 = nodeOf(c.id, '1');
            const r2 = nodeOf(c.id, '2');
            const pPilot = connectedPorts.has(portKey(c.id, '12')) ? getP(nodeOf(c.id, '12')) : 0;
            const pilotOpen = pPilot >= numParam(c, 'pilotPressureBar', 1.5);
            if (getP(r1) > getP(r2) + 0.1 || pilotOpen) {
              transferOrifice(r1, r2, numParam(c, 'nominalFlowLMin', 550) * clogScale, c.id);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_SHUTTLE_OR: {
            const r1a = nodeOf(c.id, pickPort(c.id, ['1', '1a']));
            const r1b = nodeOf(c.id, pickPort(c.id, ['12', '1b', '14']));
            const r2 = nodeOf(c.id, pickPort(c.id, ['2', 'A']));
            const pA = getP(r1a);
            const pB = getP(r1b);
            const qNom = numParam(c, 'nominalFlowLMin', 500) * clogScale;
            if (pA >= pB) {
              transferOrifice(r1a, r2, qNom, c.id);
            } else {
              transferOrifice(r1b, r2, qNom, c.id);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_TWO_PRESSURE_AND: {
            const r1a = nodeOf(c.id, pickPort(c.id, ['1', '1a']));
            const r1b = nodeOf(c.id, pickPort(c.id, ['12', '1b', '14']));
            const r2 = nodeOf(c.id, pickPort(c.id, ['2', 'A']));
            const pA = getP(r1a);
            const pB = getP(r1b);
            const qNom = numParam(c, 'nominalFlowLMin', 500) * clogScale;
            if (pA > 0.5 && pB > 0.5) {
              // Passes lower pressure inlet to outlet
              if (pA <= pB) transferOrifice(r1a, r2, qNom, c.id);
              else transferOrifice(r1b, r2, qNom, c.id);
            } else {
              // Bleed outlet to whichever inlet is unpressurized (standard AND valve exhaust behavior)
              if (pA < pB) transferOrifice(r2, r1a, qNom * 0.5, c.id);
              else transferOrifice(r2, r1b, qNom * 0.5, c.id);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_QUICK_EXHAUST: {
            const r1 = nodeOf(c.id, '1');
            const r2 = nodeOf(c.id, '2');
            const p1 = getP(r1);
            const p2 = getP(r2);
            const qNom = numParam(c, 'nominalFlowLMin', 1200) * clogScale;
            if (p1 >= p2 + 0.05) {
              transferOrifice(r1, r2, qNom * 0.7, c.id);
            } else if (p2 > p1 + 0.05) {
              // Rapid direct exhaust to atmosphere via port 3
              if (connectedPorts.has(portKey(c.id, '3'))) {
                transferOrifice(r2, nodeOf(c.id, '3'), qNom * 1.5, c.id);
              } else {
                ventToAtm(r2, qNom * 1.5, c.id);
              }
            }
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_PRESSURE_RELIEF: {
            const r1 = nodeOf(c.id, '1');
            const crack = numParam(c, 'crackingPressureBar', 8.0);
            if (getP(r1) > crack) {
              ventToAtm(r1, numParam(c, 'nominalFlowLMin', 800) * clogScale, c.id);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_PRESSURE_SEQUENCE: {
            const r1 = nodeOf(c.id, '1');
            const r2 = nodeOf(c.id, '2');
            const pPilot = connectedPorts.has(portKey(c.id, '12')) ? getP(nodeOf(c.id, '12')) : getP(r1);
            const setP = numParam(c, 'setPressureBar', 4.0);
            const qNom = numParam(c, 'nominalFlowLMin', 500) * clogScale;
            if (pPilot >= setP) {
              transferOrifice(r1, r2, qNom, c.id);
            } else {
              ventToAtm(r2, qNom * 0.5, c.id);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_TIME_DELAY_NC:
          case COMPONENT_TYPE_IDS.PNEU_TIME_DELAY_NO: {
            const r1 = nodeOf(c.id, '1');
            const r2 = nodeOf(c.id, '2');
            const pPilot = connectedPorts.has(portKey(c.id, '12')) ? getP(nodeOf(c.id, '12')) : 0;
            const delayS = Math.max(0.05, numParam(c, 'delayS', 2.0));
            let ts = this.timerStates.get(c.id);
            if (!ts) {
              ts = { chargeBar: 0, elapsedS: 0 };
              this.timerStates.set(c.id, ts);
            }
            if (pPilot >= 1.5) {
              ts.elapsedS = Math.min(delayS, ts.elapsedS + h);
            } else {
              ts.elapsedS = Math.max(0, ts.elapsedS - h * 5);
            }
            const switched = ts.elapsedS >= delayS;
            const open = c.typeId === COMPONENT_TYPE_IDS.PNEU_TIME_DELAY_NC ? switched : !switched;
            const qNom = numParam(c, 'nominalFlowLMin', 500) * clogScale;
            if (open) transferOrifice(r1, r2, qNom, c.id);
            else ventToAtm(r2, qNom, c.id);
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_COUNTER: {
            const r1 = nodeOf(c.id, '1');
            const r2 = nodeOf(c.id, '2');
            const pIn = connectedPorts.has(portKey(c.id, '12')) ? getP(nodeOf(c.id, '12')) : 0;
            const pRst = connectedPorts.has(portKey(c.id, '10')) ? getP(nodeOf(c.id, '10')) : 0;
            const preset = Math.max(1, Math.round(numParam(c, 'presetCount', 5)));
            let cs = this.counterStates.get(c.id);
            if (!cs) {
              cs = { count: 0, prevPulse: false };
              this.counterStates.set(c.id, cs);
            }
            if (pRst >= 1.5) cs.count = 0;
            const pulse = pIn >= 1.5;
            if (pulse && !cs.prevPulse) cs.count++;
            cs.prevPulse = pulse;
            const qNom = numParam(c, 'nominalFlowLMin', 400) * clogScale;
            if (cs.count >= preset) transferOrifice(r1, r2, qNom, c.id);
            else ventToAtm(r2, qNom, c.id);
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_TWO_HAND_START: {
            const rL = nodeOf(c.id, pickPort(c.id, ['1', '1a']));
            const rR = nodeOf(c.id, pickPort(c.id, ['12', '1b']));
            const rOut = nodeOf(c.id, pickPort(c.id, ['2', 'A']));
            const pL = getP(rL) >= 1.5;
            const pR = getP(rR) >= 1.5;
            const windowS = numParam(c, 'simultaneityWindowS', 0.5);
            let th = this.twoHandStates.get(c.id);
            if (!th) {
              th = { tLeftOn: null, tRightOn: null, valid: false };
              this.twoHandStates.set(c.id, th);
            }
            if (!pL && !pR) {
              th.tLeftOn = null;
              th.tRightOn = null;
              th.valid = false;
            } else {
              if (pL && th.tLeftOn === null) th.tLeftOn = this.simTimeS;
              if (pR && th.tRightOn === null) th.tRightOn = this.simTimeS;
              if (pL && pR && th.tLeftOn !== null && th.tRightOn !== null) {
                if (Math.abs(th.tLeftOn - th.tRightOn) <= windowS) {
                  th.valid = true;
                }
              } else {
                th.valid = false;
              }
            }
            const qNom = numParam(c, 'nominalFlowLMin', 450) * clogScale;
            if (th.valid && pL && pR) transferOrifice(rL, rOut, qNom, c.id);
            else ventToAtm(rOut, qNom, c.id);
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_STEP_MODULE_TAA:
          case COMPONENT_TYPE_IDS.PNEU_STEP_MODULE_TAB: {
            const rP = nodeOf(c.id, pickPort(c.id, ['1', 'P']));
            const rA = nodeOf(c.id, pickPort(c.id, ['2', 'A']));
            const pSet = hasAnyPort(c.id, ['12', 'Yn']) ? getP(nodeOf(c.id, pickPort(c.id, ['12', 'Yn']))) >= 1.5 : false;
            const pRst = hasAnyPort(c.id, ['3', 'Zn']) ? getP(nodeOf(c.id, pickPort(c.id, ['3', 'Zn']))) >= 1.5 : false;
            let active = this.stepModuleLatches.get(c.id) ?? (c.typeId === COMPONENT_TYPE_IDS.PNEU_STEP_MODULE_TAB);
            if (pRst) active = false;
            else if (pSet) active = true;
            this.stepModuleLatches.set(c.id, active);
            const qNom = numParam(c, 'nominalFlowLMin', 400) * clogScale;
            if (active) transferOrifice(rP, rA, qNom, c.id);
            else ventToAtm(rA, qNom, c.id);
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_VACUUM_GENERATOR: {
            const rIn = nodeOf(c.id, pickPort(c.id, ['1']));
            const rVac = nodeOf(c.id, pickPort(c.id, ['2', '1v', 'V']));
            const pIn = getP(rIn);
            const maxVac = -Math.abs(numParam(c, 'maxVacuumBar', 0.85));
            const qNom = numParam(c, 'nominalFlowLMin', 200) * clogScale;
            if (pIn >= 2.0) {
              // Venturi ejector draws air out of vacuum port toward target maxVac
              const targetVac = maxVac * Math.min(1, (pIn - 1.5) / 4.0);
              const pVac = getP(rVac);
              const qEvac = iso6358FlowLMin(pVac, targetVac, qNom, tempK);
              addFlow(rVac, -qEvac);
              // Air consumption through Venturi nozzle to exhaust
              ventToAtm(rIn, qNom * 0.25, c.id);
              compFlows.set(c.id, Math.abs(qEvac));
            } else {
              // Vent back to atmosphere when supply off
              const pVac = getP(rVac);
              const qRel = iso6358FlowLMin(0, pVac, qNom * 0.5, tempK);
              addFlow(rVac, qRel);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_VALVE_2_2:
          case COMPONENT_TYPE_IDS.PNEU_VALVE_3_2:
          case COMPONENT_TYPE_IDS.PNEU_VALVE_4_2:
          case COMPONENT_TYPE_IDS.PNEU_VALVE_4_3:
          case COMPONENT_TYPE_IDS.PNEU_VALVE_5_2:
          case COMPONENT_TYPE_IDS.PNEU_VALVE_5_3:
          case COMPONENT_TYPE_IDS.PNEU_VALVE_PROP_5_3: {
            const cfg = defaultValveCfg(c);
            const vst = this.getValveState(c);
            const qNom = cfg.nominalFlowLMin * clogScale;

            const resolveValvePortPressureAndTransfer = (pFrom: string, pTo: string, qScale: number): void => {
              const fromConnected = connectedPorts.has(portKey(c.id, pFrom));
              const toConnected = connectedPorts.has(portKey(c.id, pTo));
              const termFrom = c.portTerminators?.[pFrom];
              const termTo = c.portTerminators?.[pTo];
              const fromExhaust = !fromConnected && (pFrom === '3' || pFrom === '5' || termFrom === 'silencer' || termFrom === 'exhaust');
              const toExhaust = !toConnected && (pTo === '3' || pTo === '5' || termTo === 'silencer' || termTo === 'exhaust');
              if (termFrom === 'plugged' || termTo === 'plugged') return;

              if (fromConnected && toConnected) {
                transferOrifice(nodeOf(c.id, pFrom), nodeOf(c.id, pTo), qNom * qScale, c.id);
              } else if (fromConnected && toExhaust) {
                ventToAtm(nodeOf(c.id, pFrom), qNom * qScale, c.id);
              } else if (toConnected && fromExhaust) {
                ventToAtm(nodeOf(c.id, pTo), qNom * qScale, c.id);
              }
            };

            if (cfg.proportional) {
              const u = vst.spoolContinuous; // -1..1
              const mag = Math.abs(u);
              if (mag > 0.01) {
                const boxIdx = u > 0 ? 0 : 2;
                const box: ValveBoxSpec | undefined = cfg.boxes[boxIdx];
                if (box) {
                  for (const path of box.paths) {
                    resolveValvePortPressureAndTransfer(path.from, path.to, mag);
                  }
                }
              }
            } else {
              const box: ValveBoxSpec | undefined = cfg.boxes[vst.spoolIndex] ?? cfg.boxes[0];
              if (box) {
                for (const path of box.paths) {
                  resolveValvePortPressureAndTransfer(path.from, path.to, path.throttled ? 0.4 : 1.0);
                }
              }
            }

            if (leakFault) {
              // Internal cross-port leakage fault
              if (connectedPorts.has(portKey(c.id, '1')) && connectedPorts.has(portKey(c.id, '2'))) {
                transferOrifice(nodeOf(c.id, '1'), nodeOf(c.id, '2'), qNom * 0.25 * leakFault.severity, c.id);
              }
            }
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE:
          case COMPONENT_TYPE_IDS.PNEU_CYL_SINGLE:
          case COMPONENT_TYPE_IDS.PNEU_CYL_RODLESS:
          case COMPONENT_TYPE_IDS.PNEU_CYL_TANDEM:
          case COMPONENT_TYPE_IDS.PNEU_CYL_MULTIPOS: {
            const cfg = defaultCylinderCfg(c);
            const st = this.getCylState(c);
            const strokeM = Math.max(0.005, cfg.strokeMm / 1000);
            const rBore = (cfg.boreMm / 1000) / 2;
            const rRod = cfg.acting === 'rodless' ? 0 : (cfg.rodMm / 1000) / 2;
            const areaA = Math.PI * rBore * rBore * (cfg.acting === 'tandem' ? 2 : 1);
            const areaB = Math.max(areaA * 0.2, Math.PI * (rBore * rBore - rRod * rRod)) * (cfg.acting === 'tandem' ? 2 : 1);

            const rA = nodeOf(c.id, cfg.acting === 'single' ? pickPort(c.id, ['2', 'A', '4', '1']) : pickPort(c.id, ['4', 'A', '1']));
            const rB = cfg.acting === 'single' ? '' : nodeOf(c.id, pickPort(c.id, ['2', 'B']));
            const vDeadL = Math.max(0.008, areaA * strokeM * 0.1 * 1000);
            const volAL = vDeadL + areaA * st.posM * 1000;
            dynamicVolL.set(rA, (dynamicVolL.get(rA) ?? 0) + volAL);
            if (rB) {
              const volBL = vDeadL + areaB * (strokeM - st.posM) * 1000;
              dynamicVolL.set(rB, (dynamicVolL.get(rB) ?? 0) + volBL);
            }

            const pA = getP(rA);
            const pB = rB ? getP(rB) : 0;

            if (leakFault && rB) {
              transferOrifice(rA, rB, 150 * leakFault.severity, c.id);
            }

            // Pressure force (bar -> Pa = 1e5)
            const fPress = pA * 1e5 * areaA - pB * 1e5 * areaB;

            // Spring force
            let fSpring = 0;
            if (cfg.springReturnSide === 'retract') {
              fSpring = -(cfg.springPreloadN + cfg.springStiffnessNPerM * st.posM);
            } else if (cfg.springReturnSide === 'extend') {
              fSpring = cfg.springPreloadN + cfg.springStiffnessNPerM * (strokeM - st.posM);
            }

            // External load + gravity along inclination + optional force profile
            let fExt = -cfg.externalLoadN - cfg.pistonMassKg * gAcc * Math.sin((cfg.inclinationDeg * Math.PI) / 180);
            if (cfg.forceProfile && cfg.forceProfile.length > 0) {
              const posMm = st.posM * 1000;
              const sorted = cfg.forceProfile;
              let profForce = sorted[0]!.forceN;
              for (let k = 0; k < sorted.length - 1; k++) {
                const p0 = sorted[k]!;
                const p1 = sorted[k + 1]!;
                if (posMm >= p0.posMm && posMm <= p1.posMm) {
                  const t = (posMm - p0.posMm) / Math.max(1e-6, p1.posMm - p0.posMm);
                  profForce = p0.forceN + t * (p1.forceN - p0.forceN);
                  break;
                }
              }
              fExt -= profForce;
            }

            // End-position cushioning damping
            const cushM = (cfg.cushioningLengthMm ?? 0) / 1000;
            let extraDamp = 0;
            if (cushM > 0) {
              if (st.posM < cushM && st.velMS < 0) extraDamp = cfg.cushioningDamping ?? 50;
              if (st.posM > strokeM - cushM && st.velMS > 0) extraDamp = cfg.cushioningDamping ?? 50;
            }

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
              const fFric = Math.sign(st.velMS) * cfg.dynamicFrictionN + (cfg.viscousDampingNsPerM + extraDamp) * st.velMS;
              fNet = fDrive - fFric;
            }

            const mass = Math.max(0.05, cfg.pistonMassKg);
            const acc = fNet / mass;
            st.velMS += acc * h;
            st.posM += st.velMS * h;

            // Hard stops
            if (st.posM <= 0) {
              st.posM = 0;
              if (st.velMS < 0) st.velMS = 0;
            } else if (st.posM >= strokeM) {
              st.posM = strokeM;
              if (st.velMS > 0) st.velMS = 0;
            }
            st.forceN = fPress;

            // Volume rate of change dV/dt [L/s]
            addDvDt(rA, areaA * st.velMS * 1000);
            if (rB) addDvDt(rB, -areaB * st.velMS * 1000);
            break;
          }
          case COMPONENT_TYPE_IDS.PNEU_ROTARY_MOTOR:
          case COMPONENT_TYPE_IDS.PNEU_SEMI_ROTARY: {
            const rA = nodeOf(c.id, pickPort(c.id, ['4', '1', 'A']));
            const rB = nodeOf(c.id, pickPort(c.id, ['2', 'B']));
            const pA = getP(rA);
            const pB = getP(rB);
            let rs = this.rotaryStates.get(c.id);
            if (!rs) {
              rs = { angleDeg: 0, omegaRadS: 0, torqueNm: 0 };
              this.rotaryStates.set(c.id, rs);
            }
            const dispCc = numParam(c, 'displacementCc', 15);
            const torque = ((pA - pB) * 1e5 * (dispCc * 1e-6)) / (2 * Math.PI);
            const inertia = Math.max(1e-4, numParam(c, 'inertiaKgM2', 0.002));
            const damp = numParam(c, 'viscousDamping', 0.02);
            const load = numParam(c, 'loadTorqueNm', 0);
            const netT = torque - damp * rs.omegaRadS - Math.sign(rs.omegaRadS || torque) * load;
            rs.omegaRadS += (netT / inertia) * h;
            rs.angleDeg += (rs.omegaRadS * 180) / Math.PI * h;
            rs.torqueNm = torque;
            if (c.typeId === COMPONENT_TYPE_IDS.PNEU_SEMI_ROTARY) {
              const maxAng = numParam(c, 'maxAngleDeg', 180);
              if (rs.angleDeg <= 0) {
                rs.angleDeg = 0;
                if (rs.omegaRadS < 0) rs.omegaRadS = 0;
              } else if (rs.angleDeg >= maxAng) {
                rs.angleDeg = maxAng;
                if (rs.omegaRadS > 0) rs.omegaRadS = 0;
              }
            } else {
              rs.angleDeg = ((rs.angleDeg % 360) + 360) % 360;
              // Rotary air motor consumes air proportional to speed
              transferOrifice(rA, rB, Math.min(400, Math.abs(rs.omegaRadS) * dispCc * 0.1 + 10), c.id);
            }
            break;
          }
        }
      }

      // Integrate ideal-gas chamber pressure for every active node
      const allNodes = new Set<string>([...dynamicVolL.keys(), ...netFlowLMin.keys(), ...this.nodePressures.keys()]);
      for (const root of allNodes) {
        const volL = Math.max(0.015, dynamicVolL.get(root) ?? 0.025);
        const qNetLS = (netFlowLMin.get(root) ?? 0) / 60;
        const dvdtLS = nodeDvDtLS.get(root) ?? 0;
        const pGauge = getP(root);
        const pAbs = Math.max(0.05, pGauge + P_ATM_BAR);
        const dpdt = (KAPPA_AIR / volL) * (P_ATM_BAR * qNetLS - pAbs * dvdtLS);
        // Clamp per-substep jump gently for stiffness robustness
        const maxJump = 4.0;
        const nextGauge = Math.max(-0.95, Math.min(25, pGauge + Math.max(-maxJump, Math.min(maxJump, dpdt * h))));
        this.nodePressures.set(root, nextGauge);
      }
    }

    // 5. Build runtime snapshot outputs & updated markers
    const compResults: Record<string, ComponentRuntimeState> = {};
    const fluidPressures = new Map<string, number>();
    const updatedMarkers = new Set<string>();
    const updatedStrokes = new Map<string, number>();

    for (const c of pneuComps) {
      const faults = inputs.faultsByComponent.get(c.id);
      const faultActive = Boolean(faults && faults.length > 0);
      const flowLMin = compFlows.get(c.id) ?? 0;

      if (
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE ||
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_SINGLE ||
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_RODLESS ||
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_TANDEM ||
        c.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_MULTIPOS
      ) {
        const cfg = defaultCylinderCfg(c);
        const st = this.getCylState(c);
        const posMm = st.posM * 1000;
        const strokeRatio = cfg.strokeMm > 0 ? posMm / cfg.strokeMm : 0;
        const pA = getP(nodeOf(c.id, cfg.acting === 'single' ? pickPort(c.id, ['2', 'A', '4', '1']) : pickPort(c.id, ['4', 'A', '1'])));
        const pB = cfg.acting === 'single' ? 0 : getP(nodeOf(c.id, pickPort(c.id, ['2', 'B'])));
        updatedStrokes.set(c.id, strokeRatio);
        for (const mk of cfg.markers) {
          if (posMm >= Math.min(mk.startMm, mk.endMm) - 1.5 && posMm <= Math.max(mk.startMm, mk.endMm) + 1.5) {
            updatedMarkers.add(mk.label);
          }
        }
        compResults[c.id] = {
          componentId: c.id,
          positionMm: posMm,
          strokeRatio,
          velocityMS: st.velMS,
          forceN: st.forceN,
          pressureABar: pA,
          pressureBBar: pB,
          pressureBar: Math.max(pA, pB),
          faultActive,
        };
      } else if (c.typeId === COMPONENT_TYPE_IDS.MECH_DISTANCE_RULE) {
        const cylId = c.links?.cylinderId || c.links?.targetComponentId;
        const cylSt = cylId ? this.cylStates.get(cylId) : undefined;
        const posMm = (cylSt?.posM ?? 0) * 1000;
        for (let k = 1; k <= 6; k++) {
          const lbl = String(c.params[`label${k}`] ?? '').trim();
          const x1 = numParam(c, `x${k}1`, -1);
          const x2 = numParam(c, `x${k}2`, -1);
          if (lbl && x1 >= 0 && x2 >= 0 && posMm >= Math.min(x1, x2) - 1.5 && posMm <= Math.max(x1, x2) + 1.5) {
            updatedMarkers.add(lbl);
          }
        }
        compResults[c.id] = { componentId: c.id, positionMm: posMm, faultActive };
      } else if (c.typeId.startsWith('pneu.valve_')) {
        const cfg = defaultValveCfg(c);
        const vst = this.getValveState(c);
        const p1 = getP(nodeOf(c.id, '1'));
        compResults[c.id] = {
          componentId: c.id,
          spoolPosition: cfg.proportional ? vst.spoolContinuous : vst.spoolIndex,
          controlSignal: cfg.proportional ? vst.spoolContinuous : undefined,
          pressureBar: p1,
          flowLMin,
          actuated: vst.spoolIndex !== cfg.initialPosition,
          manualPressed: inputs.manualStates.get(c.id) ?? false,
          faultActive,
        };
      } else if (c.typeId === COMPONENT_TYPE_IDS.PNEU_VACUUM_GENERATOR) {
        const pVac = getP(nodeOf(c.id, pickPort(c.id, ['2', '1v', 'V'])));
        compResults[c.id] = {
          componentId: c.id,
          pressureBar: getP(nodeOf(c.id, '1')),
          vacuumBar: pVac,
          flowLMin,
          energized: pVac < -0.2,
          faultActive,
        };
      } else if (c.typeId === COMPONENT_TYPE_IDS.PNEU_SUCTION_CUP) {
        const pVac = getP(nodeOf(c.id, pickPort(c.id, ['2', '1v', 'V'])));
        const dMm = numParam(c, 'diameterMm', 40);
        const areaM2 = Math.PI * Math.pow((dMm / 1000) / 2, 2);
        const holdN = Math.max(0, -pVac * 1e5 * areaM2);
        compResults[c.id] = {
          componentId: c.id,
          vacuumBar: pVac,
          forceN: holdN,
          actuated: pVac <= -0.3,
          energized: pVac <= -0.3,
          faultActive,
        };
      } else if (c.typeId === COMPONENT_TYPE_IDS.PNEU_VACUUM_SWITCH) {
        const pVac = getP(nodeOf(c.id, pickPort(c.id, ['2', '1v', 'V'])));
        const thresh = -Math.abs(numParam(c, 'thresholdBar', 0.5));
        const tripped = pVac <= thresh;
        if (tripped) updatedMarkers.add(c.designation);
        compResults[c.id] = {
          componentId: c.id,
          vacuumBar: pVac,
          actuated: tripped,
          energized: tripped,
          faultActive,
        };
      } else if (c.typeId === COMPONENT_TYPE_IDS.PNEU_FLUIDIC_MUSCLE) {
        const p = Math.max(0, getP(nodeOf(c.id, pickPort(c.id, ['2', '1']))));
        const maxStroke = numParam(c, 'maxContractionMm', 40);
        const ratio = Math.min(1, p / 6.0);
        const posMm = maxStroke * ratio;
        compResults[c.id] = {
          componentId: c.id,
          pressureBar: p,
          positionMm: posMm,
          strokeRatio: ratio,
          forceN: p * 120 * (1 - 0.5 * ratio),
          faultActive,
        };
      } else if (c.typeId === COMPONENT_TYPE_IDS.PNEU_ROTARY_MOTOR || c.typeId === COMPONENT_TYPE_IDS.PNEU_SEMI_ROTARY) {
        const rs = this.rotaryStates.get(c.id) ?? { angleDeg: 0, omegaRadS: 0, torqueNm: 0 };
        compResults[c.id] = {
          componentId: c.id,
          angleDeg: rs.angleDeg,
          rpm: (rs.omegaRadS * 60) / (2 * Math.PI),
          torqueNm: rs.torqueNm,
          pressureABar: getP(nodeOf(c.id, 'A')),
          pressureBBar: getP(nodeOf(c.id, 'B')),
          faultActive,
        };
      } else {
        const p1 = getP(nodeOf(c.id, '1'));
        const p2 = connectedPorts.has(portKey(c.id, '2')) ? getP(nodeOf(c.id, '2')) : p1;
        const pMax = Math.max(p1, p2);
        fluidPressures.set(c.id, pMax);
        fluidPressures.set(c.designation, pMax);
        compResults[c.id] = {
          componentId: c.id,
          pressureBar: pMax,
          flowLMin,
          count: this.counterStates.get(c.id)?.count,
          timerElapsedS: this.timerStates.get(c.id)?.elapsedS,
          energized: pMax > 0.5,
          faultActive,
        };
      }
    }

    const wireResults: Record<string, WireRuntimeState> = {};
    for (const w of pneuWires) {
      const p = getP(nodeOf(w.from.componentId, w.from.portId));
      const flow = Math.max(compFlows.get(w.from.componentId) ?? 0, compFlows.get(w.to.componentId) ?? 0);
      wireResults[w.id] = {
        wireId: w.id,
        domain: 'pneumatic',
        pressureBar: p,
        flowLMin: flow,
        flowDirection: flow > 1 ? 1 : 0,
        energized: p > 0.5 || p < -0.2,
      };
    }

    return {
      components: compResults,
      wires: wireResults,
      activeMarkers: updatedMarkers,
      cylinderStrokes: updatedStrokes,
      fluidPressures,
    };
  }
}
