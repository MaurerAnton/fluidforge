// SPDX-License-Identifier: AGPL-3.0-only
// Unified deterministic multi-domain co-simulation coordinator for FluidForge.

import type {
  CircuitPage,
  ComponentRuntimeState,
  DisplacementStepPoint,
  FluidForgeProject,
  GrafcetRuntimeState,
  OscilloscopeChannel,
  PlcRuntimeState,
  SimulationSnapshot,
  SimWarning,
  WireRuntimeState,
} from '../../core/src/types.ts';
import { COMPONENT_TYPE_IDS } from '../../core/src/typeIds.ts';
import { ElectricalSolver } from './electrics/mna.ts';
import { DigitalSolver } from './digital/engine.ts';
import { PneumaticSolver } from './fluids/pneumatics.ts';
import { HydraulicSolver } from './fluids/hydraulics.ts';
import { GrafcetEngine } from './grafcet/engine.ts';
import { StructuredTextEngine } from './plc/st_engine.ts';
import { LadderEngine } from './plc/ladder_engine.ts';
import { FaultManager } from './faults/manager.ts';
import { ExternalIoBridge } from './io/bridge.ts';

const CHANNEL_COLORS = [
  '#38bdf8',
  '#f43f5e',
  '#4ade80',
  '#facc15',
  '#c084fc',
  '#fb923c',
  '#2dd4bf',
  '#818cf8',
];

const MAX_OSC_SAMPLES = 2000;
const MAX_DISP_POINTS = 64;

export class SimulationEngine {
  private readonly project: FluidForgeProject;
  private readonly page: CircuitPage;

  private electrical: ElectricalSolver;
  private digital: DigitalSolver;
  private pneumatic: PneumaticSolver;
  private hydraulic: HydraulicSolver;
  private grafcet: GrafcetEngine;
  private stEngines = new Map<string, StructuredTextEngine>();
  private ldEngines = new Map<string, LadderEngine>();
  private faultManager: FaultManager;
  private ioBridge: ExternalIoBridge;

  private manualStates = new Map<string, boolean>();
  private timeS = 0;
  private stepCount = 0;
  private paused = false;

  // Inter-domain coupled feedback carried between ticks
  private lastActiveMarkers = new Set<string>();
  private lastCylinderStrokes = new Map<string, number>();
  private lastFluidPressures = new Map<string, number>();
  private lastElectricSensedPins = new Map<string, { high: boolean; voltageV: number }>();
  private lastElectricComponentStates: Record<string, ComponentRuntimeState> = {};
  private lastDrivenElectricPins = new Map<string, boolean | number>();
  private lastSolenoidOutputs = new Map<
    string,
    { energized: boolean; signal: number; voltageV: number; componentId: string; designation: string; targetLabel?: string; targetValveId?: string }
  >();

  // Instrumentation buffers
  private oscChannels = new Map<string, OscilloscopeChannel>();
  private displacementSteps: DisplacementStepPoint[] = [];
  private lastDispSignature = '';
  private lastSnapshot: SimulationSnapshot;

  constructor(project: FluidForgeProject, pageId?: string) {
    this.project = project;
    this.page = project.pages.find((p) => p.id === (pageId ?? project.activePageId)) ?? project.pages[0]!;
    this.faultManager = new FaultManager(this.page.faults);
    this.ioBridge = new ExternalIoBridge();

    this.electrical = new ElectricalSolver(this.page);
    this.digital = new DigitalSolver(this.page);
    this.pneumatic = new PneumaticSolver(this.page);
    this.hydraulic = new HydraulicSolver(this.page);
    this.grafcet = new GrafcetEngine(this.page, this.project.grafcetSettings);

    this.initPlcPrograms();
    this.initOscilloscopeChannels();
    this.lastSnapshot = this.buildEmptySnapshot();
  }

  private initPlcPrograms(): void {
    this.stEngines.clear();
    this.ldEngines.clear();
    for (const prog of this.page.plcPrograms) {
      if (!prog.enabled) continue;
      if (prog.language === 'ST' && prog.sourceText) {
        this.stEngines.set(prog.id, new StructuredTextEngine(prog.sourceText));
      } else if (prog.language === 'LD' && prog.ladderRungs) {
        this.ldEngines.set(prog.id, new LadderEngine(prog.ladderRungs));
      }
    }
  }

  private initOscilloscopeChannels(): void {
    this.oscChannels.clear();
    let colorIdx = 0;
    const addCh = (id: string, componentId: string, property: string, label: string, unit: string): void => {
      if (this.oscChannels.size >= 12) return;
      this.oscChannels.set(id, {
        id,
        componentId,
        property,
        label,
        unit,
        color: CHANNEL_COLORS[colorIdx++ % CHANNEL_COLORS.length]!,
        samples: [],
      });
    };

    for (const c of this.page.components) {
      if (c.cylinderConfig) {
        addCh(`${c.id}:pos`, c.id, 'positionMm', `${c.designation} Pos`, 'mm');
      } else if (
        c.typeId === COMPONENT_TYPE_IDS.ELEC_OSCILLOSCOPE_PROBE ||
        c.typeId === COMPONENT_TYPE_IDS.ELEC_VOLTMETER ||
        c.typeId === COMPONENT_TYPE_IDS.ELEC_CAPACITOR
      ) {
        addCh(`${c.id}:V`, c.id, 'voltageV', `${c.designation} V`, 'V');
      } else if (c.typeId === COMPONENT_TYPE_IDS.ELEC_AMMETER) {
        addCh(`${c.id}:I`, c.id, 'currentA', `${c.designation} I`, 'A');
      } else if (c.typeId === COMPONENT_TYPE_IDS.ELEC_DC_MOTOR || c.typeId === COMPONENT_TYPE_IDS.ELEC_AC_MOTOR) {
        addCh(`${c.id}:rpm`, c.id, 'rpm', `${c.designation} Speed`, 'rpm');
      } else if (c.typeId === COMPONENT_TYPE_IDS.PNEU_MANOMETER || c.typeId === COMPONENT_TYPE_IDS.HYD_MANOMETER) {
        addCh(`${c.id}:p`, c.id, 'pressureBar', `${c.designation} P`, 'bar');
      } else if (c.typeId === COMPONENT_TYPE_IDS.PNEU_VACUUM_GENERATOR) {
        addCh(`${c.id}:vac`, c.id, 'vacuumBar', `${c.designation} Vac`, 'bar');
      } else if (c.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY || c.typeId === COMPONENT_TYPE_IDS.ELEC_SOLENOID) {
        addCh(`${c.id}:on`, c.id, 'energized', `${c.designation}`, '0/1');
      }
    }
  }

  private buildEmptySnapshot(): SimulationSnapshot {
    return {
      timeS: 0,
      stepCount: 0,
      running: false,
      paused: false,
      components: {},
      wires: {},
      grafcet: { activeSteps: [], stepTimers: {}, variables: {}, forcingActive: {}, monitoringViolations: [] },
      plc: { variables: {}, scanTimeMs: 0, errors: [] },
      oscilloscope: Array.from(this.oscChannels.values()),
      displacementSteps: [],
      warnings: [],
    };
  }

  reset(): void {
    this.timeS = 0;
    this.stepCount = 0;
    this.paused = false;
    this.manualStates.clear();
    this.lastActiveMarkers.clear();
    this.lastCylinderStrokes.clear();
    this.lastFluidPressures.clear();
    this.lastElectricSensedPins.clear();
    this.lastDrivenElectricPins.clear();
    this.lastSolenoidOutputs.clear();
    this.displacementSteps = [];
    this.lastDispSignature = '';

    this.electrical.reset();
    this.digital.reset();
    this.pneumatic.reset();
    this.hydraulic.reset();
    this.grafcet.reset();
    this.initPlcPrograms();
    this.initOscilloscopeChannels();
    this.lastSnapshot = this.buildEmptySnapshot();
  }

  setManualInput(componentId: string, active: boolean): void {
    this.manualStates.set(componentId, active);
  }

  getManualInput(componentId: string): boolean {
    return this.manualStates.get(componentId) ?? false;
  }

  clearManualInputs(): void {
    this.manualStates.clear();
  }

  getFaultManager(): FaultManager {
    return this.faultManager;
  }

  getExternalBridge(): ExternalIoBridge {
    return this.ioBridge;
  }

  getSnapshot(): SimulationSnapshot {
    return this.lastSnapshot;
  }

  step(dtOverride?: number): SimulationSnapshot {
    const dt = Math.max(0.0005, Math.min(0.05, dtOverride ?? this.project.simulationSettings.timeStepS ?? 0.002));
    this.timeS += dt;
    this.stepCount++;

    const faultsByComp = this.project.simulationSettings.enableFaults
      ? this.faultManager.getActiveFaultsByComponent()
      : new Map();
    const extInputs = this.ioBridge.getExternalInputs();

    // 1. Merge manual overrides & external I/O inputs
    const effectiveManual = new Map<string, boolean>(this.manualStates);
    for (const c of this.page.components) {
      const extVal = extInputs[c.designation] ?? extInputs[c.id];
      if (typeof extVal === 'boolean') {
        effectiveManual.set(c.id, extVal);
      }
    }

    // 2. Digital Logic Step
    const digRes = this.digital.step(dt, {
      manualStates: effectiveManual,
      electricInStates: this.lastElectricSensedPins,
      faultsByComponent: faultsByComp,
    });

    // 3. Gather logical inputs for GRAFCET & PLC (from sensed electrical PLC pins, markers, switches, electrical states, external I/O)
    const logicInputs: Record<string, boolean | number> = { ...extInputs };
    for (const mk of this.lastActiveMarkers) {
      logicInputs[mk] = true;
    }
    for (const [k, s] of this.lastElectricSensedPins) {
      logicInputs[k] = s.high;
    }
    for (const c of this.page.components) {
      const prevSt = this.lastElectricComponentStates[c.id];
      if (prevSt) {
        if (c.typeId.startsWith('elec.switch_') || c.typeId === COMPONENT_TYPE_IDS.ELEC_ESTOP_MUSHROOM) {
          // For NC E-stop / NC switches, energized reflects closed circuit continuity; for NO switches, actuated reflects press/latch
          logicInputs[c.designation] = c.typeId.includes('_nc_') || c.typeId === COMPONENT_TYPE_IDS.ELEC_ESTOP_MUSHROOM
            ? !prevSt.actuated
            : Boolean(prevSt.actuated);
        } else if (c.typeId === COMPONENT_TYPE_IDS.PLC_IO_BRIDGE) {
          const pin = this.lastElectricSensedPins.get(`${c.id}.IO`) ?? this.lastElectricSensedPins.get(`${c.id}.IN`);
          logicInputs[c.designation] = pin ? pin.high : Boolean(prevSt.energized);
        }
      }
      if (effectiveManual.has(c.id)) {
        const isNc = c.typeId.includes('_nc_') || c.typeId === COMPONENT_TYPE_IDS.ELEC_ESTOP_MUSHROOM;
        const pressed = effectiveManual.get(c.id)!;
        logicInputs[c.designation] = isNc ? !pressed : pressed;
      }
    }

    // 4. GRAFCET (IEC 60848) Step
    const gcRes = this.grafcet.step(dt, logicInputs);
    const grafcetState: GrafcetRuntimeState = gcRes.runtimeState;
    if (gcRes.pauseRequested) {
      this.paused = true;
    }

    // 5. IEC 61131-3 PLC Programs (Structured Text & Ladder Diagram)
    const tPlcStart = performance.now();
    const plcVars: Record<string, boolean | number> = {};
    const plcErrors: string[] = [];
    const nextDrivenPins = new Map<string, boolean | number>();

    // Forward Digital -> Electrical bridge outputs
    for (const [k, v] of digRes.electricOutPins) {
      nextDrivenPins.set(k, v);
    }

    // Forward GRAFCET-PLC outputs to electrical Q0..Q15 pins
    for (const c of this.page.components) {
      if (c.typeId === COMPONENT_TYPE_IDS.GRAFCET_PLC_8I8Q || c.typeId === COMPONENT_TYPE_IDS.GRAFCET_PLC_16I16Q) {
        const count = c.typeId === COMPONENT_TYPE_IDS.GRAFCET_PLC_16I16Q ? 16 : 8;
        for (let k = 0; k < count; k++) {
          const lbl = String(c.params[`LabelOut${k}`] ?? '').trim();
          const val = (lbl ? gcRes.outputs[lbl] : undefined) ?? gcRes.outputs[`Q${k}`];
          if (val !== undefined) {
            nextDrivenPins.set(`${c.id}.Q${k}`, Boolean(val));
          }
        }
      }
    }

    const plcMappedOutputs: Record<string, boolean | number> = {};
    for (const prog of this.page.plcPrograms) {
      if (!prog.enabled) continue;
      const mappedIn: Record<string, boolean | number> = {};
      for (const bind of prog.ioMapping) {
        if (bind.direction === 'I' || bind.direction === 'AI') {
          const val = logicInputs[bind.label] ?? logicInputs[bind.plcVar] ?? this.findPinValueByLabel(bind.label) ?? false;
          mappedIn[bind.plcVar] = val;
        }
      }

      let outVars: Record<string, boolean | number> = {};
      if (prog.language === 'ST') {
        const stEng = this.stEngines.get(prog.id);
        if (stEng) {
          const r = stEng.scan(dt * 1000, mappedIn);
          outVars = r.variables;
          if (r.errors.length > 0) plcErrors.push(...r.errors);
        }
      } else if (prog.language === 'LD') {
        const ldEng = this.ldEngines.get(prog.id);
        if (ldEng) {
          const r = ldEng.scan(dt * 1000, mappedIn);
          outVars = r.variables;
          if (r.errors.length > 0) plcErrors.push(...r.errors);
        }
      }

      Object.assign(plcVars, outVars);
      for (const bind of prog.ioMapping) {
        if (bind.direction === 'Q' || bind.direction === 'AQ') {
          const val = outVars[bind.plcVar];
          if (val !== undefined) {
            plcMappedOutputs[bind.label] = val;
            nextDrivenPins.set(bind.plcVar, val);
            this.drivePlcOutputByLabel(bind.label, val, nextDrivenPins);
          }
        }
      }
    }
    const plcState: PlcRuntimeState = {
      variables: plcVars,
      scanTimeMs: performance.now() - tPlcStart,
      errors: plcErrors,
    };

    // 6. Electrical MNA Step
    const elecRes = this.electrical.step(dt, {
      manualStates: effectiveManual,
      activeMarkers: this.lastActiveMarkers,
      cylinderStrokes: this.lastCylinderStrokes,
      fluidPressures: this.lastFluidPressures,
      drivenPins: nextDrivenPins,
      faultsByComponent: faultsByComp,
    });

    // Also allow direct GRAFCET/PLC solenoid variable names when mapped via ioMapping or GRAFCET action
    const mergedSolenoids = new Map(elecRes.solenoidOutputs);
    for (const [varName, val] of Object.entries({ ...gcRes.outputs, ...plcVars, ...plcMappedOutputs })) {
      if (typeof val === 'boolean' || typeof val === 'number') {
        const numVal = typeof val === 'number' ? val : val ? 1 : 0;
        const existing = mergedSolenoids.get(varName);
        if (!existing || (!existing.energized && numVal > 0.5)) {
          mergedSolenoids.set(varName, {
            energized: numVal > 0.5,
            signal: numVal,
            voltageV: numVal * 24,
            componentId: existing?.componentId ?? varName,
            designation: varName,
            targetLabel: existing?.targetLabel ?? varName,
            targetValveId: existing?.targetValveId,
          });
        }
      }
    }

    // 7. Compressible Pneumatics & Vacuum Step
    const pneuRes = this.pneumatic.step(dt, {
      manualStates: effectiveManual,
      solenoidOutputs: mergedSolenoids,
      faultsByComponent: faultsByComp,
      settings: this.project.simulationSettings,
    });

    // 8. Weakly-Compressible Hydraulics Step
    const hydRes = this.hydraulic.step(dt, {
      manualStates: effectiveManual,
      solenoidOutputs: mergedSolenoids,
      faultsByComponent: faultsByComp,
      settings: this.project.simulationSettings,
    });

    // 9. Update inter-domain feedback caches for next tick
    this.lastActiveMarkers = new Set([...pneuRes.activeMarkers, ...hydRes.activeMarkers]);
    this.lastCylinderStrokes = new Map([...pneuRes.cylinderStrokes, ...hydRes.cylinderStrokes]);
    this.lastFluidPressures = new Map([...pneuRes.fluidPressures, ...hydRes.fluidPressures]);
    this.lastElectricSensedPins = elecRes.sensedPins;
    this.lastElectricComponentStates = elecRes.components;
    this.lastDrivenElectricPins = nextDrivenPins;
    this.lastSolenoidOutputs = mergedSolenoids;

    // 10. Assemble unified component & wire snapshots
    const components: Record<string, ComponentRuntimeState> = {
      ...elecRes.components,
      ...digRes.components,
      ...pneuRes.components,
      ...hydRes.components,
    };

    // Merge GRAFCET step active visuals
    for (const [stepCompId, sState] of Object.entries(gcRes.stepStates)) {
      components[stepCompId] = {
        ...(components[stepCompId] ?? { componentId: stepCompId }),
        activeStep: sState.active,
        stepTimeS: sState.timeS,
        energized: sState.active,
      };
    }

    const wires: Record<string, WireRuntimeState> = {
      ...elecRes.wires,
      ...digRes.wires,
      ...pneuRes.wires,
      ...hydRes.wires,
    };

    const warnings: SimWarning[] = [...elecRes.warnings];
    for (const mv of grafcetState.monitoringViolations) {
      warnings.push({
        severity: 'warning',
        code: 'GRAFCET_MONITOR_VIOLATION',
        message: mv.message,
        componentId: mv.actionId,
        timeS: mv.timeS,
      });
    }

    // 11. Record Oscilloscope & Displacement-Step traces (every 2nd step or every >= 4ms for lean memory)
    if (this.stepCount === 1 || this.stepCount % 2 === 0) {
      this.recordOscilloscope(components);
    }
    this.recordDisplacementStep(components);

    // 12. Publish live variables to External I/O Bridge
    const pubVars: Record<string, boolean | number> = {
      ...grafcetState.variables,
      ...plcVars,
    };
    for (const c of this.page.components) {
      const st = components[c.id];
      if (!st) continue;
      if (st.positionMm !== undefined) pubVars[c.designation] = Number(st.positionMm.toFixed(2));
      else if (st.energized !== undefined) pubVars[c.designation] = st.energized;
    }
    this.ioBridge.publishOutputs(this.timeS, pubVars);

    this.lastSnapshot = {
      timeS: this.timeS,
      stepCount: this.stepCount,
      running: !this.paused,
      paused: this.paused,
      components,
      wires,
      grafcet: grafcetState,
      plc: plcState,
      oscilloscope: Array.from(this.oscChannels.values()),
      displacementSteps: this.displacementSteps,
      warnings,
    };
    return this.lastSnapshot;
  }

  private findPinValueByLabel(label: string): boolean | number | undefined {
    const direct = this.lastElectricSensedPins.get(label);
    if (direct) return direct.high;
    for (const [k, s] of this.lastElectricSensedPins) {
      if (k.endsWith(`.${label}`)) return s.high;
    }
    return undefined;
  }

  private drivePlcOutputByLabel(label: string, value: boolean | number, driven: Map<string, boolean | number>): void {
    for (const c of this.page.components) {
      if (
        c.typeId === COMPONENT_TYPE_IDS.PLC_MODULE_ST ||
        c.typeId === COMPONENT_TYPE_IDS.PLC_MODULE_LD ||
        c.typeId === COMPONENT_TYPE_IDS.PLC_IO_BRIDGE ||
        c.typeId === COMPONENT_TYPE_IDS.GRAFCET_PLC_8I8Q ||
        c.typeId === COMPONENT_TYPE_IDS.GRAFCET_PLC_16I16Q
      ) {
        driven.set(`${c.id}.${label}`, value);
      }
    }
  }

  private recordOscilloscope(components: Record<string, ComponentRuntimeState>): void {
    for (const ch of this.oscChannels.values()) {
      const st = components[ch.componentId];
      if (!st) continue;
      let val: number | undefined;
      if (ch.property === 'positionMm') val = st.positionMm;
      else if (ch.property === 'voltageV') val = st.voltageV;
      else if (ch.property === 'currentA') val = st.currentA;
      else if (ch.property === 'rpm') val = st.rpm;
      else if (ch.property === 'pressureBar') val = st.pressureBar;
      else if (ch.property === 'vacuumBar') val = st.vacuumBar;
      else if (ch.property === 'energized') val = st.energized ? 1 : 0;

      if (val !== undefined && Number.isFinite(val)) {
        ch.samples.push({ t: this.timeS, v: val });
        if (ch.samples.length > MAX_OSC_SAMPLES) {
          ch.samples.shift();
        }
      }
    }
  }

  private recordDisplacementStep(components: Record<string, ComponentRuntimeState>): void {
    const cyls = this.page.components.filter((c) => Boolean(c.cylinderConfig));
    if (cyls.length === 0) return;

    const values: Record<string, number> = {};
    const sigParts: string[] = [];
    for (const c of cyls) {
      const ratio = components[c.id]?.strokeRatio ?? 0;
      values[c.id] = ratio;
      // Quantize into 0 (retracted), 0.5 (moving/mid), 1 (extended) for clean step transitions
      const q = ratio < 0.04 ? '0' : ratio > 0.96 ? '1' : 'M';
      sigParts.push(`${c.id}:${q}`);
    }
    const sig = sigParts.join('|');
    if (sig !== this.lastDispSignature) {
      this.lastDispSignature = sig;
      this.displacementSteps.push({
        stepIndex: this.displacementSteps.length + 1,
        timeS: this.timeS,
        values,
      });
      if (this.displacementSteps.length > MAX_DISP_POINTS) {
        this.displacementSteps.shift();
      }
    }
  }

  /** Computes a compact discrete state fingerprint to implement "Simulate until next state change". */
  private computeDiscreteFingerprint(snap: SimulationSnapshot): string {
    const parts: string[] = [`GC:${snap.grafcet.activeSteps.join(',')}`];
    for (const c of this.page.components) {
      const st = snap.components[c.id];
      if (!st) continue;
      if (st.strokeRatio !== undefined) {
        const end = st.strokeRatio <= 0.01 ? '0' : st.strokeRatio >= 0.99 ? '1' : 'M';
        parts.push(`${c.id}:s${end}`);
      }
      if (st.spoolPosition !== undefined) {
        parts.push(`${c.id}:v${Math.round(st.spoolPosition * 10)}`);
      }
      if (st.energized !== undefined && c.typeId.startsWith('elec.')) {
        parts.push(`${c.id}:e${st.energized ? 1 : 0}`);
      }
      if (st.digitalOut !== undefined) {
        parts.push(`${c.id}:d${st.digitalOut ? 1 : 0}`);
      }
    }
    return parts.join(';');
  }

  stepUntilStateChange(maxSteps = 2000): { snapshot: SimulationSnapshot; stepsExecuted: number; changed: boolean } {
    const startSnap = this.stepCount === 0 ? this.step() : this.lastSnapshot;
    const initialFp = this.computeDiscreteFingerprint(startSnap);
    for (let i = 1; i <= maxSteps; i++) {
      const nextSnap = this.step();
      if (this.computeDiscreteFingerprint(nextSnap) !== initialFp || nextSnap.warnings.length > startSnap.warnings.length) {
        return { snapshot: nextSnap, stepsExecuted: i, changed: true };
      }
    }
    return { snapshot: this.lastSnapshot, stepsExecuted: maxSteps, changed: false };
  }

  runFor(durationS: number, dtOverride?: number): SimulationSnapshot {
    const dt = dtOverride ?? this.project.simulationSettings.timeStepS ?? 0.002;
    const steps = Math.max(1, Math.ceil(durationS / dt));
    let snap = this.lastSnapshot;
    for (let i = 0; i < steps; i++) {
      snap = this.step(dt);
      if (snap.paused) break;
    }
    return snap;
  }
}
