// SPDX-License-Identifier: AGPL-3.0-only
// Real Modified Nodal Analysis (MNA) electrical, electronic, and control solver.

import type {
  CircuitPage,
  ComponentInstance,
  ComponentRuntimeState,
  FaultInjection,
  SimWarning,
  WireRuntimeState,
} from '../../../core/src/types.ts';
import { COMPONENT_TYPE_IDS } from '../../../core/src/typeIds.ts';

export interface ElectricalInputs {
  /** Component ID -> whether user/actuator manually presses/toggles it. */
  manualStates: ReadonlyMap<string, boolean>;
  /** Active mechanical/cylinder distance markers (e.g. 'BG1' -> true). */
  activeMarkers: ReadonlySet<string>;
  /** Component ID -> normalized stroke ratio 0..1 for position transmitters. */
  cylinderStrokes: ReadonlyMap<string, number>;
  /** Component ID or designation -> gauge pressure (bar) for pressure switches. */
  fluidPressures: ReadonlyMap<string, number>;
  /** External/PLC/GRAFCET/Digital driven output pins: `${compId}.${portId}` -> boolean (24V/0V) or voltage. */
  drivenPins: ReadonlyMap<string, boolean | number>;
  /** Active unrepaired faults by componentId. */
  faultsByComponent: ReadonlyMap<string, FaultInjection[]>;
}

export interface ElectricalStepResult {
  components: Record<string, ComponentRuntimeState>;
  wires: Record<string, WireRuntimeState>;
  /** Relay designations currently energized (for linked NO/NC/CO contacts). */
  energizedRelays: Set<string>;
  /** Solenoid activations: targetValveId or solenoid designation -> { energized, signal (-1..1), voltageV }. */
  solenoidOutputs: Map<string, { energized: boolean; signal: number; voltageV: number; componentId: string; designation: string; targetLabel?: string; targetValveId?: string }>;
  /** Sensed PLC/GRAFCET/Digital input pin voltages: `${compId}.${portId}` -> { high: boolean, voltageV: number }. */
  sensedPins: Map<string, { high: boolean; voltageV: number }>;
  warnings: SimWarning[];
}

interface RelayMemory {
  energized: boolean;
  timerS: number;
  count: number;
  prevCoilHigh: boolean;
  prevResetHigh: boolean;
  latched: boolean;
  safetyLatched: boolean;
}

interface MotorMemory {
  omegaRadS: number;
  angleDeg: number;
}

interface PidMemory {
  integral: number;
  prevError: number;
}

interface FuseMemory {
  blown: boolean;
}

interface DiodeState {
  conducting: boolean;
  reverseBreakdown: boolean;
}

const G_MIN = 1e-9;
const R_SWITCH_ON = 0.05;
const R_SWITCH_OFF = 1e8;
const R_SOURCE_INT = 0.01;
const SHORT_CIRCUIT_CURRENT_A = 20;

/** Dense Gaussian elimination with partial pivoting solving A * x = b. */
export function solveLinearSystem(A: Float64Array[], b: Float64Array): Float64Array {
  const n = b.length;
  if (n === 0) return new Float64Array(0);

  // Copy into working augmented matrix
  const M: Float64Array[] = new Array(n);
  const rhs = new Float64Array(b);
  for (let i = 0; i < n; i++) {
    M[i] = new Float64Array(A[i]!);
  }

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col]![col]!);
    for (let row = col + 1; row < n; row++) {
      const v = Math.abs(M[row]![col]!);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = row;
      }
    }

    if (maxVal < 1e-15) {
      // Tiny Tikhonov regularization for singular/disconnected nodes
      M[col]![col] = 1e-12;
    } else if (pivotRow !== col) {
      const tmpRow = M[col]!;
      M[col] = M[pivotRow]!;
      M[pivotRow] = tmpRow;
      const tmpB = rhs[col]!;
      rhs[col] = rhs[pivotRow]!;
      rhs[pivotRow] = tmpB;
    }

    const pivot = M[col]![col]!;
    for (let row = col + 1; row < n; row++) {
      const factor = M[row]![col]! / pivot;
      if (Math.abs(factor) < 1e-18) continue;
      const targetRow = M[row]!;
      const srcRow = M[col]!;
      targetRow[col] = 0;
      for (let k = col + 1; k < n; k++) {
        targetRow[k] = targetRow[k]! - factor * srcRow[k]!;
      }
      rhs[row] = rhs[row]! - factor * rhs[col]!;
    }
  }

  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let sum = rhs[i]!;
    const row = M[i]!;
    for (let k = i + 1; k < n; k++) {
      sum -= row[k]! * x[k]!;
    }
    const diag = row[i]!;
    x[i] = Math.abs(diag) > 1e-15 ? sum / diag : 0;
    if (!Number.isFinite(x[i]!)) x[i] = 0;
  }
  return x;
}

class UnionFind {
  private parent = new Map<string, string>();

  find(key: string): string {
    let cur = this.parent.get(key);
    if (cur === undefined) {
      this.parent.set(key, key);
      return key;
    }
    while (cur !== this.parent.get(cur)) {
      cur = this.parent.get(cur)!;
    }
    let p = key;
    while (p !== cur) {
      const next = this.parent.get(p)!;
      this.parent.set(p, cur);
      p = next;
    }
    return cur;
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

function strParam(comp: ComponentInstance, key: string, fallback = ''): string {
  const v = comp.params[key];
  return v === undefined ? fallback : String(v);
}

function boolParam(comp: ComponentInstance, key: string, fallback = false): boolean {
  const v = comp.params[key];
  if (typeof v === 'boolean') return v;
  if (v === 'true' || v === 'True' || v === 1) return true;
  if (v === 'false' || v === 'False' || v === 0) return false;
  return fallback;
}

function hasFault(faults: FaultInjection[] | undefined, type: FaultInjection['faultType']): FaultInjection | undefined {
  return faults?.find((f) => f.active && !f.repaired && f.faultType === type);
}

function isElectricalComponent(typeId: string): boolean {
  return (
    typeId.startsWith('elec.') ||
    typeId === COMPONENT_TYPE_IDS.GRAFCET_PLC_8I8Q ||
    typeId === COMPONENT_TYPE_IDS.GRAFCET_PLC_16I16Q ||
    typeId === COMPONENT_TYPE_IDS.PLC_MODULE_ST ||
    typeId === COMPONENT_TYPE_IDS.PLC_MODULE_LD ||
    typeId === COMPONENT_TYPE_IDS.PLC_IO_BRIDGE ||
    typeId === COMPONENT_TYPE_IDS.DIG_ELEC_IN_BRIDGE ||
    typeId === COMPONENT_TYPE_IDS.DIG_ELEC_OUT_BRIDGE
  );
}

export class ElectricalSolver {
  private readonly page: CircuitPage;
  private capacitorVoltages = new Map<string, number>();
  private inductorCurrents = new Map<string, number>();
  private relayStates = new Map<string, RelayMemory>();
  private motorStates = new Map<string, MotorMemory>();
  private pidStates = new Map<string, PidMemory>();
  private fuseStates = new Map<string, FuseMemory>();
  private stopwatchTimes = new Map<string, number>();
  private diodeStates = new Map<string, DiodeState>();
  private lastEnergizedRelays = new Set<string>();
  private simTimeS = 0;

  constructor(page: CircuitPage) {
    this.page = page;
    this.reset();
  }

  reset(): void {
    this.capacitorVoltages.clear();
    this.inductorCurrents.clear();
    this.relayStates.clear();
    this.motorStates.clear();
    this.pidStates.clear();
    this.fuseStates.clear();
    this.stopwatchTimes.clear();
    this.diodeStates.clear();
    this.lastEnergizedRelays.clear();
    this.simTimeS = 0;
  }

  private getRelayMem(id: string): RelayMemory {
    let mem = this.relayStates.get(id);
    if (!mem) {
      mem = { energized: false, timerS: 0, count: 0, prevCoilHigh: false, prevResetHigh: false, latched: false, safetyLatched: false };
      this.relayStates.set(id, mem);
    }
    return mem;
  }

  private getMotorMem(id: string): MotorMemory {
    let mem = this.motorStates.get(id);
    if (!mem) {
      mem = { omegaRadS: 0, angleDeg: 0 };
      this.motorStates.set(id, mem);
    }
    return mem;
  }

  private getPidMem(id: string): PidMemory {
    let mem = this.pidStates.get(id);
    if (!mem) {
      mem = { integral: 0, prevError: 0 };
      this.pidStates.set(id, mem);
    }
    return mem;
  }

  private getFuseMem(id: string): FuseMemory {
    let mem = this.fuseStates.get(id);
    if (!mem) {
      mem = { blown: false };
      this.fuseStates.set(id, mem);
    }
    return mem;
  }

  private getDiodeState(id: string): DiodeState {
    let st = this.diodeStates.get(id);
    if (!st) {
      st = { conducting: false, reverseBreakdown: false };
      this.diodeStates.set(id, st);
    }
    return st;
  }

  private computeWaveformVoltage(comp: ComponentInstance, t: number): number {
    if (comp.typeId === COMPONENT_TYPE_IDS.ELEC_AC_SOURCE) {
      const amp = numParam(comp, 'amplitudeV', numParam(comp, 'voltageV', 24));
      const freq = numParam(comp, 'frequencyHz', 50);
      const phase = (numParam(comp, 'phaseDeg', 0) * Math.PI) / 180;
      return amp * Math.sin(2 * Math.PI * freq * t + phase);
    }
    const shape = strParam(comp, 'waveform', 'sine').toLowerCase();
    const amp = numParam(comp, 'amplitudeV', 10);
    const offset = numParam(comp, 'offsetV', 0);
    const freq = Math.max(0.01, numParam(comp, 'frequencyHz', 1));
    const duty = Math.max(0.01, Math.min(0.99, numParam(comp, 'dutyCycle', 0.5)));
    const phase = (t * freq) % 1;
    switch (shape) {
      case 'square':
      case 'pulse':
        return offset + (phase < duty ? amp : -amp);
      case 'triangle':
        return offset + amp * (phase < 0.5 ? 4 * phase - 1 : 3 - 4 * phase);
      case 'ramp':
      case 'sawtooth':
        return offset + amp * (2 * phase - 1);
      default:
        return offset + amp * Math.sin(2 * Math.PI * phase);
    }
  }

  private resolveComponentPorts(comp: ComponentInstance): string[] {
    if (comp.customSymbol?.ports && comp.customSymbol.ports.length > 0) {
      return comp.customSymbol.ports.map((p) => p.id);
    }
    // Collect any port IDs referenced in wires for this component AND merge with canonical defaults
    const found = new Set<string>();
    for (const w of this.page.wires) {
      if (w.from.componentId === comp.id) found.add(w.from.portId);
      if (w.to.componentId === comp.id) found.add(w.to.portId);
    }

    const withDefaults = (defaults: string[]): string[] => {
      for (const p of defaults) found.add(p);
      return Array.from(found);
    };

    switch (comp.typeId) {
      case COMPONENT_TYPE_IDS.ELEC_POT_24V:
        return withDefaults(['L+', '1']);
      case COMPONENT_TYPE_IDS.ELEC_POT_0V:
        return withDefaults(['L-', '1']);
      case COMPONENT_TYPE_IDS.ELEC_JUNCTION:
        return found.size > 0 ? Array.from(found) : ['1', '2', '3', '4'];
      case COMPONENT_TYPE_IDS.ELEC_DC_SOURCE:
        return withDefaults(['+', '-']);
      case COMPONENT_TYPE_IDS.ELEC_AC_SOURCE:
        return withDefaults(['L', 'N', '+', '-']);
      case COMPONENT_TYPE_IDS.ELEC_WAVEFORM_GEN:
        return withDefaults(['OUT', 'GND', '+', '-']);
      case COMPONENT_TYPE_IDS.ELEC_POTENTIOMETER:
        return withDefaults(['1', '2', '3']);
      case COMPONENT_TYPE_IDS.ELEC_SWITCH_CO_PB:
      case COMPONENT_TYPE_IDS.ELEC_CONTACT_CO:
        return withDefaults(['11', '12', '14']);
      case COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB:
      case COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_DETENT:
        return withDefaults(['1', '2', '13', '14']);
      case COMPONENT_TYPE_IDS.ELEC_CONTACT_NO:
      case COMPONENT_TYPE_IDS.ELEC_LIMIT_NO:
        return withDefaults(['13', '14']);
      case COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_PB:
      case COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_DETENT:
        return withDefaults(['1', '2', '11', '12']);
      case COMPONENT_TYPE_IDS.ELEC_ESTOP_MUSHROOM:
        return withDefaults(['11', '12']);
      case COMPONENT_TYPE_IDS.ELEC_CONTACT_NC:
      case COMPONENT_TYPE_IDS.ELEC_LIMIT_NC:
        return withDefaults(['21', '22', '11', '12']);
      case COMPONENT_TYPE_IDS.ELEC_RELAY:
        return withDefaults(['A1', 'A2', '11', '14']);
      case COMPONENT_TYPE_IDS.ELEC_RELAY_TON:
      case COMPONENT_TYPE_IDS.ELEC_RELAY_TOF:
        return withDefaults(['A1', 'A2', '15', '18']);
      case COMPONENT_TYPE_IDS.ELEC_RELAY_COUNTER:
        return withDefaults(['A1', 'R1', 'A2', '15', '18']);
      case COMPONENT_TYPE_IDS.ELEC_RELAY_LATCH:
        return withDefaults(['S1', 'R1', 'A2', '11', '14']);
      case COMPONENT_TYPE_IDS.ELEC_SAFETY_RELAY:
        return withDefaults(['S11', 'S21', 'A2', '13', '23']);
      case COMPONENT_TYPE_IDS.ELEC_SOLENOID:
      case COMPONENT_TYPE_IDS.ELEC_SOLENOID_PROP:
        return withDefaults(['A1', 'A2']);
      case COMPONENT_TYPE_IDS.ELEC_LAMP:
      case COMPONENT_TYPE_IDS.ELEC_BLINKING_LAMP:
      case COMPONENT_TYPE_IDS.ELEC_BUZZER:
        return withDefaults(['1', '2', 'X1', 'X2']);
      case COMPONENT_TYPE_IDS.ELEC_PID_CONTROLLER:
        return withDefaults(['SP', 'PV', 'OUT', 'sp', 'fb', 'out', '0V']);
      case COMPONENT_TYPE_IDS.ELEC_COMPARATOR:
        return withDefaults(['IN+', 'IN-', 'OUT', 'in+', 'in-', 'out', '0V']);
      case COMPONENT_TYPE_IDS.ELEC_SIGNAL_CONVERTER:
        return withDefaults(['IN', 'OUT', 'in', 'out', '0V']);
      case COMPONENT_TYPE_IDS.ELEC_POS_TRANSMITTER:
        return withDefaults(['IN', 'OUT', 'GND', '24V', '0V', 'out']);
      case COMPONENT_TYPE_IDS.ELEC_PROX_MAG:
      case COMPONENT_TYPE_IDS.ELEC_PROX_IND:
      case COMPONENT_TYPE_IDS.ELEC_PROX_CAP:
      case COMPONENT_TYPE_IDS.ELEC_PROX_OPT:
        return found.size > 0 ? Array.from(found) : ['1', '2', '3'];
      case COMPONENT_TYPE_IDS.ELEC_PRESSURE_SWITCH:
        return withDefaults(['1', '3', '4']);
      case COMPONENT_TYPE_IDS.ELEC_OSCILLOSCOPE_PROBE:
        return withDefaults(['SIG', '1']);
      case COMPONENT_TYPE_IDS.ELEC_DC_MOTOR:
        return withDefaults(['+', '-']);
      case COMPONENT_TYPE_IDS.ELEC_AC_MOTOR:
        return withDefaults(['L1', 'N', 'U1', 'V1']);
      default:
        return found.size > 0 ? Array.from(found) : ['1', '2'];
    }
  }

  private getPortPair(comp: ComponentInstance, preferredA: string[], preferredB: string[]): [string, string] {
    // Prefer actually wired ports first so imported .circ aliases (e.g. A/B) and catalog IDs both match cleanly
    const wired = new Set<string>();
    for (const w of this.page.wires) {
      if (w.from.componentId === comp.id) wired.add(w.from.portId);
      if (w.to.componentId === comp.id) wired.add(w.to.portId);
    }
    const ports = this.resolveComponentPorts(comp);
    const a =
      preferredA.find((p) => wired.has(p)) ??
      preferredA.find((p) => ports.includes(p)) ??
      Array.from(wired)[0] ??
      ports[0] ??
      '1';
    const b =
      preferredB.find((p) => wired.has(p) && p !== a) ??
      preferredB.find((p) => ports.includes(p) && p !== a) ??
      Array.from(wired).find((p) => p !== a) ??
      ports.find((p) => p !== a) ??
      '2';
    return [a, b];
  }

  private isSwitchClosed(comp: ComponentInstance, inputs: ElectricalInputs): { closed: boolean; actuated: boolean } {
    const faults = inputs.faultsByComponent.get(comp.id);
    if (hasFault(faults, 'stuck_open') || hasFault(faults, 'open_circuit')) {
      return { closed: false, actuated: false };
    }
    if (hasFault(faults, 'stuck_closed') || hasFault(faults, 'short_circuit')) {
      return { closed: true, actuated: true };
    }
    if (hasFault(faults, 'sensor_stuck_high')) return { closed: true, actuated: true };
    if (hasFault(faults, 'sensor_stuck_low')) return { closed: false, actuated: false };

    const manual = inputs.manualStates.get(comp.id) ?? boolParam(comp, 'actuated', boolParam(comp, 'latchedOn', false));

    switch (comp.typeId) {
      case COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB:
      case COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_DETENT:
        return { closed: manual, actuated: manual };
      case COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_PB:
      case COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_DETENT:
      case COMPONENT_TYPE_IDS.ELEC_ESTOP_MUSHROOM:
        return { closed: !manual, actuated: manual };
      case COMPONENT_TYPE_IDS.ELEC_CONTACT_NO: {
        const coil = comp.links?.coilDesignation || comp.links?.targetLabel || comp.designation;
        const active = this.lastEnergizedRelays.has(coil) || inputs.activeMarkers.has(coil) || manual;
        return { closed: active, actuated: active };
      }
      case COMPONENT_TYPE_IDS.ELEC_CONTACT_NC: {
        const coil = comp.links?.coilDesignation || comp.links?.targetLabel || comp.designation;
        const active = this.lastEnergizedRelays.has(coil) || inputs.activeMarkers.has(coil) || manual;
        return { closed: !active, actuated: active };
      }
      case COMPONENT_TYPE_IDS.ELEC_LIMIT_NO:
      case COMPONENT_TYPE_IDS.ELEC_PROX_MAG:
      case COMPONENT_TYPE_IDS.ELEC_PROX_IND:
      case COMPONENT_TYPE_IDS.ELEC_PROX_CAP:
      case COMPONENT_TYPE_IDS.ELEC_PROX_OPT: {
        const label = comp.links?.targetLabel || strParam(comp, 'markerLabel') || comp.designation;
        const ncMode = boolParam(comp, 'normallyClosed', false);
        const sensed = inputs.activeMarkers.has(label) || manual;
        return { closed: ncMode ? !sensed : sensed, actuated: sensed };
      }
      case COMPONENT_TYPE_IDS.ELEC_LIMIT_NC: {
        const label = comp.links?.targetLabel || strParam(comp, 'markerLabel') || comp.designation;
        const sensed = inputs.activeMarkers.has(label) || manual;
        return { closed: !sensed, actuated: sensed };
      }
      case COMPONENT_TYPE_IDS.ELEC_PRESSURE_SWITCH: {
        const threshold = numParam(comp, 'thresholdBar', 3.0);
        const target = comp.links?.targetLabel || comp.links?.targetComponentId || comp.id;
        const p = inputs.fluidPressures.get(target) ?? inputs.fluidPressures.get(comp.id) ?? 0;
        const tripped = p >= threshold || manual;
        const ncMode = boolParam(comp, 'normallyClosed', false);
        return { closed: ncMode ? !tripped : tripped, actuated: tripped };
      }
      default:
        return { closed: manual, actuated: manual };
    }
  }

  step(dt: number, inputs: ElectricalInputs): ElectricalStepResult {
    this.simTimeS += dt;
    const warnings: SimWarning[] = [];
    const elecComponents = this.page.components.filter((c) => isElectricalComponent(c.typeId));
    const elecWires = this.page.wires.filter((w) => w.domain === 'electric' || w.domain === 'signal');

    if (elecComponents.length === 0) {
      return {
        components: {},
        wires: {},
        energizedRelays: new Set(),
        solenoidOutputs: new Map(),
        sensedPins: new Map(),
        warnings,
      };
    }

    // 1. Build electrical net graph via Union-Find
    const uf = new UnionFind();
    const GROUND_KEY = '__GLOBAL_0V__';

    const portKey = (compId: string, portId: string): string => `${compId}::${portId}`;

    for (const c of elecComponents) {
      const ports = this.resolveComponentPorts(c);
      for (const p of ports) {
        uf.find(portKey(c.id, p));
      }
      // Unify all ports of an electrical junction / terminal
      if (c.typeId === COMPONENT_TYPE_IDS.ELEC_JUNCTION && ports.length > 1) {
        for (let i = 1; i < ports.length; i++) {
          uf.union(portKey(c.id, ports[0]!), portKey(c.id, ports[i]!));
        }
      }
      // Unify all 0V potential components and explicit 0V pins to global ground
      if (c.typeId === COMPONENT_TYPE_IDS.ELEC_POT_0V) {
        for (const p of ports) {
          uf.union(portKey(c.id, p), GROUND_KEY);
        }
      }
    }

    for (const w of elecWires) {
      const fromFaults = inputs.faultsByComponent.get(w.from.componentId);
      const toFaults = inputs.faultsByComponent.get(w.to.componentId);
      if (hasFault(fromFaults, 'wire_break') || hasFault(toFaults, 'wire_break')) continue;
      uf.union(portKey(w.from.componentId, w.from.portId), portKey(w.to.componentId, w.to.portId));
    }

    // Ensure at least one ground node exists (if user only used a floating DC source without Pot0V, ground its '-' pin)
    const groundRoot = uf.find(GROUND_KEY);
    let hasGroundConnection = false;
    for (const c of elecComponents) {
      if (c.typeId === COMPONENT_TYPE_IDS.ELEC_POT_0V) {
        hasGroundConnection = true;
        break;
      }
    }
    if (!hasGroundConnection) {
      const firstSource = elecComponents.find(
        (c) =>
          c.typeId === COMPONENT_TYPE_IDS.ELEC_DC_SOURCE ||
          c.typeId === COMPONENT_TYPE_IDS.ELEC_AC_SOURCE ||
          c.typeId === COMPONENT_TYPE_IDS.ELEC_WAVEFORM_GEN
      );
      if (firstSource) {
        const [, negPort] = this.getPortPair(firstSource, ['+', '1'], ['-', '2']);
        uf.union(portKey(firstSource.id, negPort), GROUND_KEY);
      }
    }
    const finalGroundRoot = uf.find(GROUND_KEY);

    // Assign compact node indices (0 = ground, 1..N = unknown nodal voltages)
    const rootToIdx = new Map<string, number>();
    rootToIdx.set(finalGroundRoot, 0);
    let nextNode = 1;
    const nodeOf = (compId: string, portId: string): number => {
      const r = uf.find(portKey(compId, portId));
      let idx = rootToIdx.get(r);
      if (idx === undefined) {
        idx = nextNode++;
        rootToIdx.set(r, idx);
      }
      return idx;
    };

    for (const c of elecComponents) {
      for (const p of this.resolveComponentPorts(c)) {
        nodeOf(c.id, p);
      }
      // Unify explicit GND / 0V / M / L- terminals on active/PLC components to global 0V if not wired elsewhere
      if (c.typeId === COMPONENT_TYPE_IDS.GRAFCET_PLC_8I8Q || c.typeId === COMPONENT_TYPE_IDS.GRAFCET_PLC_16I16Q) {
        uf.union(portKey(c.id, 'M'), GROUND_KEY);
      }
    }
    const numNodes = nextNode - 1;
    const safeV = (arr: Float64Array, nodeIdx: number): number => {
      const v = arr[nodeIdx];
      return v !== undefined && Number.isFinite(v) ? v : 0;
    };

    // 2. Solve nonlinear MNA iteratively (handles diodes, LEDs, Zener diodes, and dependent analog sources cleanly)
    const hasNonLinear = elecComponents.some(
      (c) =>
        c.typeId === COMPONENT_TYPE_IDS.ELEC_DIODE ||
        c.typeId === COMPONENT_TYPE_IDS.ELEC_ZENER_DIODE ||
        c.typeId === COMPONENT_TYPE_IDS.ELEC_LED
    );
    const hasDependentSources = elecComponents.some(
      (c) =>
        c.typeId === COMPONENT_TYPE_IDS.ELEC_PID_CONTROLLER ||
        c.typeId === COMPONENT_TYPE_IDS.ELEC_COMPARATOR ||
        c.typeId === COMPONENT_TYPE_IDS.ELEC_SIGNAL_CONVERTER
    );
    const maxIters = hasNonLinear ? 12 : hasDependentSources ? 4 : 1;
    let voltages = new Float64Array(numNodes + 1); // voltages[0] = 0V ground

    const branchCurrents = new Map<string, number>();
    const branchVoltages = new Map<string, number>();

    for (let iter = 0; iter < maxIters; iter++) {
      const G: Float64Array[] = new Array(numNodes);
      for (let i = 0; i < numNodes; i++) {
        G[i] = new Float64Array(numNodes);
        G[i]![i] = G_MIN;
      }
      const I = new Float64Array(numNodes);

      const stampConductance = (n1: number, n2: number, g: number): void => {
        if (!Number.isFinite(g) || g <= 0 || n1 > numNodes || n2 > numNodes) return;
        if (n1 > 0) G[n1 - 1]![n1 - 1] = G[n1 - 1]![n1 - 1]! + g;
        if (n2 > 0) G[n2 - 1]![n2 - 1] = G[n2 - 1]![n2 - 1]! + g;
        if (n1 > 0 && n2 > 0) {
          G[n1 - 1]![n2 - 1] = G[n1 - 1]![n2 - 1]! - g;
          G[n2 - 1]![n1 - 1] = G[n2 - 1]![n1 - 1]! - g;
        }
      };

      const stampCurrent = (nPlus: number, nMinus: number, currentA: number): void => {
        // Current flowing from nMinus into nPlus (standard Norton source)
        if (!Number.isFinite(currentA) || nPlus > numNodes || nMinus > numNodes) return;
        if (nPlus > 0) I[nPlus - 1] = I[nPlus - 1]! + currentA;
        if (nMinus > 0) I[nMinus - 1] = I[nMinus - 1]! - currentA;
      };

      const stampThevenin = (nPlus: number, nMinus: number, vSrc: number, rInt: number): void => {
        const g = 1 / Math.max(1e-4, rInt);
        stampConductance(nPlus, nMinus, g);
        stampCurrent(nPlus, nMinus, vSrc * g);
      };

      for (const comp of elecComponents) {
        const faults = inputs.faultsByComponent.get(comp.id);
        const openFault = Boolean(hasFault(faults, 'open_circuit') || hasFault(faults, 'coil_burnout'));
        const shortFault = Boolean(hasFault(faults, 'short_circuit'));

        switch (comp.typeId) {
          case COMPONENT_TYPE_IDS.ELEC_POT_24V: {
            const p = this.resolveComponentPorts(comp).find((x) => x === 'L+' || x === '1') ?? 'L+';
            const vNom = numParam(comp, 'voltageV', numParam(comp, 'pot', 24));
            stampThevenin(nodeOf(comp.id, p), 0, openFault ? 0 : vNom, openFault ? 1e8 : R_SOURCE_INT);
            break;
          }
          case COMPONENT_TYPE_IDS.ELEC_POT_0V:
          case COMPONENT_TYPE_IDS.ELEC_JUNCTION:
          case COMPONENT_TYPE_IDS.ELEC_OSCILLOSCOPE_PROBE:
            break;

          case COMPONENT_TYPE_IDS.ELEC_DC_SOURCE:
          case COMPONENT_TYPE_IDS.ELEC_AC_SOURCE:
          case COMPONENT_TYPE_IDS.ELEC_WAVEFORM_GEN: {
            const [pPlus, pMinus] = this.getPortPair(comp, ['+', 'L', 'OUT', '1', 'A'], ['-', 'N', 'GND', '2', 'B']);
            const vSrc =
              comp.typeId === COMPONENT_TYPE_IDS.ELEC_DC_SOURCE
                ? numParam(comp, 'voltageV', 24)
                : this.computeWaveformVoltage(comp, this.simTimeS);
            const rInt = Math.max(R_SOURCE_INT, numParam(comp, 'internalResistanceOhm', R_SOURCE_INT));
            stampThevenin(nodeOf(comp.id, pPlus), nodeOf(comp.id, pMinus), openFault ? 0 : vSrc, openFault ? 1e8 : rInt);
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_RESISTOR: {
            const [p1, p2] = this.getPortPair(comp, ['1', 'A'], ['2', 'B']);
            const r = openFault ? 1e9 : shortFault ? 0.01 : Math.max(0.01, numParam(comp, 'resistanceOhm', 1000));
            stampConductance(nodeOf(comp.id, p1), nodeOf(comp.id, p2), 1 / r);
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_POTENTIOMETER: {
            const ports = this.resolveComponentPorts(comp);
            const p1 = ports[0] ?? '1';
            const pw = ports[1] ?? '2';
            const p3 = ports[2] ?? '3';
            const rTot = Math.max(1, numParam(comp, 'resistanceOhm', 10000));
            const alpha = Math.max(0.001, Math.min(0.999, numParam(comp, 'wiperPosition', 0.5)));
            stampConductance(nodeOf(comp.id, p1), nodeOf(comp.id, pw), 1 / (rTot * alpha));
            stampConductance(nodeOf(comp.id, pw), nodeOf(comp.id, p3), 1 / (rTot * (1 - alpha)));
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_CAPACITOR: {
            const [p1, p2] = this.getPortPair(comp, ['1', '+', 'A'], ['2', '-', 'B']);
            const capF = Math.max(1e-12, numParam(comp, 'capacitanceF', numParam(comp, 'capacitanceUF', 100) * 1e-6));
            if (openFault) {
              stampConductance(nodeOf(comp.id, p1), nodeOf(comp.id, p2), 1e-9);
            } else if (shortFault) {
              stampConductance(nodeOf(comp.id, p1), nodeOf(comp.id, p2), 100);
            } else {
              const gc = capF / Math.max(1e-6, dt);
              const vPrev = this.capacitorVoltages.get(comp.id) ?? numParam(comp, 'initialVoltageV', 0);
              stampConductance(nodeOf(comp.id, p1), nodeOf(comp.id, p2), gc);
              stampCurrent(nodeOf(comp.id, p1), nodeOf(comp.id, p2), gc * vPrev);
            }
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_INDUCTOR: {
            const [p1, p2] = this.getPortPair(comp, ['1', 'A'], ['2', 'B']);
            const indH = Math.max(1e-9, numParam(comp, 'inductanceH', numParam(comp, 'inductanceMH', 10) * 1e-3));
            const rSeries = Math.max(0.05, numParam(comp, 'seriesResistanceOhm', 0.5));
            const gl = dt / (indH + rSeries * dt);
            const iPrev = this.inductorCurrents.get(comp.id) ?? 0;
            stampConductance(nodeOf(comp.id, p1), nodeOf(comp.id, p2), openFault ? 1e-9 : gl);
            if (!openFault) {
              // Companion current flows from n1 to n2 -> stampCurrent(n2, n1, iPrev)
              stampCurrent(nodeOf(comp.id, p2), nodeOf(comp.id, p1), iPrev * (indH / (indH + rSeries * dt)));
            }
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_DIODE:
          case COMPONENT_TYPE_IDS.ELEC_ZENER_DIODE:
          case COMPONENT_TYPE_IDS.ELEC_LED: {
            const [pA, pK] = this.getPortPair(comp, ['A', '1', '+'], ['K', '2', '-']);
            const nA = nodeOf(comp.id, pA);
            const nK = nodeOf(comp.id, pK);
            const dState = this.getDiodeState(comp.id);
            const vf =
              comp.typeId === COMPONENT_TYPE_IDS.ELEC_LED
                ? numParam(comp, 'forwardVoltageV', 2.0)
                : numParam(comp, 'forwardVoltageV', 0.7);
            const vz = comp.typeId === COMPONENT_TYPE_IDS.ELEC_ZENER_DIODE ? numParam(comp, 'zenerVoltageV', 5.1) : 1e6;
            const rOn = Math.max(0.5, numParam(comp, 'onResistanceOhm', comp.typeId === COMPONENT_TYPE_IDS.ELEC_LED ? 15 : 1.0));
            if (openFault) {
              stampConductance(nA, nK, 1e-9);
            } else if (shortFault) {
              stampConductance(nA, nK, 100);
            } else if (dState.conducting) {
              // Forward conducting: V_A - V_K = vf + I * rOn
              stampThevenin(nA, nK, vf, rOn);
            } else if (dState.reverseBreakdown) {
              // Zener breakdown: V_K - V_A = vz + I_rev * rOn
              stampThevenin(nK, nA, vz, rOn);
            } else {
              stampConductance(nA, nK, 1e-8);
            }
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_FUSE: {
            const [p1, p2] = this.getPortPair(comp, ['1', 'A'], ['2', 'B']);
            const fMem = this.getFuseMem(comp.id);
            const blown = fMem.blown || Boolean(hasFault(faults, 'blown_fuse')) || openFault;
            stampConductance(nodeOf(comp.id, p1), nodeOf(comp.id, p2), blown ? 1e-9 : 1 / 0.02);
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB:
          case COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_PB:
          case COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_DETENT:
          case COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_DETENT:
          case COMPONENT_TYPE_IDS.ELEC_ESTOP_MUSHROOM:
          case COMPONENT_TYPE_IDS.ELEC_CONTACT_NO:
          case COMPONENT_TYPE_IDS.ELEC_CONTACT_NC:
          case COMPONENT_TYPE_IDS.ELEC_LIMIT_NO:
          case COMPONENT_TYPE_IDS.ELEC_LIMIT_NC:
          case COMPONENT_TYPE_IDS.ELEC_PRESSURE_SWITCH: {
            const [p1, p2] = this.getPortPair(comp, ['13', '21', '11', '1', 'A'], ['14', '22', '12', '4', '2', 'B']);
            const { closed } = this.isSwitchClosed(comp, inputs);
            stampConductance(nodeOf(comp.id, p1), nodeOf(comp.id, p2), closed ? 1 / R_SWITCH_ON : 1 / R_SWITCH_OFF);
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_SWITCH_CO_PB:
          case COMPONENT_TYPE_IDS.ELEC_CONTACT_CO: {
            const ports = this.resolveComponentPorts(comp);
            const pCom = ports.includes('11') ? '11' : (ports[0] ?? '11');
            const pNc = ports.includes('12') ? '12' : (ports[1] ?? '12');
            const pNo = ports.includes('14') ? '14' : (ports[2] ?? '14');
            const manual = inputs.manualStates.get(comp.id) ?? boolParam(comp, 'actuated', boolParam(comp, 'latchedOn', false));
            const coil = comp.links?.coilDesignation || comp.links?.targetLabel || comp.designation;
            const active =
              comp.typeId === COMPONENT_TYPE_IDS.ELEC_CONTACT_CO
                ? this.lastEnergizedRelays.has(coil) || manual
                : manual;
            const nCom = nodeOf(comp.id, pCom);
            stampConductance(nCom, nodeOf(comp.id, pNo), active ? 1 / R_SWITCH_ON : 1 / R_SWITCH_OFF);
            stampConductance(nCom, nodeOf(comp.id, pNc), active ? 1 / R_SWITCH_OFF : 1 / R_SWITCH_ON);
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_PROX_MAG:
          case COMPONENT_TYPE_IDS.ELEC_PROX_IND:
          case COMPONENT_TYPE_IDS.ELEC_PROX_CAP:
          case COMPONENT_TYPE_IDS.ELEC_PROX_OPT: {
            const ports = this.resolveComponentPorts(comp);
            const { closed } = this.isSwitchClosed(comp, inputs);
            if (ports.length >= 3) {
              // 3-wire PNP proximity switch: catalog ('1'=+24V, '2'=0V, '3'=OUT) or IEC 4-pin ('1'=+24V, '3'=0V, '4'=OUT)
              const pPlus = ports.includes('1') ? '1' : (ports.includes('24V') ? '24V' : ports[0]!);
              const pOut = ports.includes('4')
                ? '4'
                : ports.includes('out')
                  ? 'out'
                  : ports.includes('OUT')
                    ? 'OUT'
                    : ports.includes('3')
                      ? '3'
                      : ports[ports.length - 1]!;
              const pGnd =
                pOut === '3'
                  ? (ports.includes('2') ? '2' : (ports.includes('0V') ? '0V' : ports[1]!))
                  : (ports.includes('3') ? '3' : (ports.includes('0V') ? '0V' : ports[1]!));
              stampConductance(nodeOf(comp.id, pPlus), nodeOf(comp.id, pGnd), 1 / 2400);
              stampConductance(nodeOf(comp.id, pPlus), nodeOf(comp.id, pOut), closed ? 1 / 2.0 : 1 / R_SWITCH_OFF);
              if (!closed) {
                stampConductance(nodeOf(comp.id, pOut), nodeOf(comp.id, pGnd), 1 / 1e5);
              }
            } else {
              const [p1, p2] = this.getPortPair(comp, ['1', '13', 'A'], ['2', '14', '4', 'B']);
              stampConductance(nodeOf(comp.id, p1), nodeOf(comp.id, p2), closed ? 1 / R_SWITCH_ON : 1 / R_SWITCH_OFF);
            }
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_POS_TRANSMITTER: {
            const ports = this.resolveComponentPorts(comp);
            const pOut = ports.includes('OUT') ? 'OUT' : ports.includes('out') ? 'out' : 'OUT';
            const pGnd = ports.includes('GND') ? 'GND' : ports.includes('0V') ? '0V' : 'GND';
            const nGnd = nodeOf(comp.id, pGnd);
            const targetCylId = comp.links?.cylinderId || comp.links?.targetComponentId || '';
            let stroke = inputs.cylinderStrokes.get(targetCylId);
            if (stroke === undefined && inputs.cylinderStrokes.size > 0) {
              // Fallback to first cylinder stroke if linked by designation or single-cylinder closed loop
              const targetLbl = comp.links?.targetLabel;
              const matchCyl = targetLbl ? this.page.components.find((x) => x.designation === targetLbl) : undefined;
              stroke = (matchCyl ? inputs.cylinderStrokes.get(matchCyl.id) : undefined) ?? Array.from(inputs.cylinderStrokes.values())[0] ?? 0;
            }
            const vMinOut = numParam(comp, 'minVoltageV', 0);
            const vMaxOut = numParam(comp, 'maxVoltageV', 10);
            const vOut = vMinOut + Math.max(0, Math.min(1, stroke ?? 0)) * (vMaxOut - vMinOut);
            stampThevenin(nodeOf(comp.id, pOut), nGnd > numNodes ? 0 : nGnd, openFault ? 0 : vOut, 10);
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_RELAY:
          case COMPONENT_TYPE_IDS.ELEC_RELAY_TON:
          case COMPONENT_TYPE_IDS.ELEC_RELAY_TOF:
          case COMPONENT_TYPE_IDS.ELEC_RELAY_COUNTER:
          case COMPONENT_TYPE_IDS.ELEC_RELAY_LATCH:
          case COMPONENT_TYPE_IDS.ELEC_SAFETY_RELAY:
          case COMPONENT_TYPE_IDS.ELEC_SOLENOID:
          case COMPONENT_TYPE_IDS.ELEC_SOLENOID_PROP: {
            const [pA1, pA2] =
              comp.typeId === COMPONENT_TYPE_IDS.ELEC_SAFETY_RELAY
                ? this.getPortPair(comp, ['S11', 'A1', '1'], ['A2', '2'])
                : comp.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY_LATCH
                  ? this.getPortPair(comp, ['S1', 'A1', '1'], ['A2', '2'])
                  : this.getPortPair(comp, ['A1', '1', 'A'], ['A2', '2', 'B']);
            const defaultR =
              comp.typeId === COMPONENT_TYPE_IDS.ELEC_SOLENOID || comp.typeId === COMPONENT_TYPE_IDS.ELEC_SOLENOID_PROP
                ? 120
                : 550;
            const rCoil = openFault ? 1e9 : shortFault ? 0.05 : Math.max(1, numParam(comp, 'resistanceOhm', defaultR));
            stampConductance(nodeOf(comp.id, pA1), nodeOf(comp.id, pA2), 1 / rCoil);
            if (comp.typeId === COMPONENT_TYPE_IDS.ELEC_SAFETY_RELAY) {
              stampConductance(nodeOf(comp.id, 'S21'), nodeOf(comp.id, pA2), 1 / rCoil);
              const mem = this.getRelayMem(comp.id);
              // Safety output contact between 13 and 23 closes when safety circuit is latched
              stampConductance(nodeOf(comp.id, '13'), nodeOf(comp.id, '23'), mem.safetyLatched ? 1 / R_SWITCH_ON : 1 / R_SWITCH_OFF);
            } else if (comp.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY || comp.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY_LATCH) {
              const mem = this.getRelayMem(comp.id);
              stampConductance(nodeOf(comp.id, '11'), nodeOf(comp.id, '14'), mem.energized ? 1 / R_SWITCH_ON : 1 / R_SWITCH_OFF);
            } else if (comp.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY_TON || comp.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY_TOF || comp.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY_COUNTER) {
              const mem = this.getRelayMem(comp.id);
              stampConductance(nodeOf(comp.id, '15'), nodeOf(comp.id, '18'), mem.energized ? 1 / R_SWITCH_ON : 1 / R_SWITCH_OFF);
            }
            if (comp.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY_COUNTER || comp.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY_LATCH) {
              const ports = this.resolveComponentPorts(comp);
              if (ports.includes('R1') && ports.includes('A2')) {
                stampConductance(nodeOf(comp.id, 'R1'), nodeOf(comp.id, ports.includes('R2') ? 'R2' : 'A2'), 1 / rCoil);
              }
            }
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_LAMP:
          case COMPONENT_TYPE_IDS.ELEC_BLINKING_LAMP:
          case COMPONENT_TYPE_IDS.ELEC_BUZZER: {
            const [p1, p2] = this.getPortPair(comp, ['1', 'X1', 'A'], ['2', 'X2', 'B']);
            const rLoad = openFault ? 1e9 : shortFault ? 0.05 : Math.max(1, numParam(comp, 'resistanceOhm', 240));
            stampConductance(nodeOf(comp.id, p1), nodeOf(comp.id, p2), 1 / rLoad);
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_DC_MOTOR: {
            const [p1, p2] = this.getPortPair(comp, ['+', '1', 'A1', 'A'], ['-', '2', 'A2', 'B']);
            const mMem = this.getMotorMem(comp.id);
            const rArm = openFault ? 1e9 : shortFault ? 0.05 : Math.max(0.2, numParam(comp, 'armatureResistanceOhm', 4.0));
            const ke = numParam(comp, 'keVPerRadS', 0.07);
            const backEmf = ke * mMem.omegaRadS;
            // Motor terminal behaves like back-EMF voltage source + armature resistance
            stampThevenin(nodeOf(comp.id, p1), nodeOf(comp.id, p2), openFault ? 0 : backEmf, rArm);
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_AC_MOTOR: {
            const [p1, p2] = this.getPortPair(comp, ['U1', '1', 'L1'], ['V1', '2', 'N']);
            const rStator = openFault ? 1e9 : Math.max(1, numParam(comp, 'impedanceOhm', 24));
            stampConductance(nodeOf(comp.id, p1), nodeOf(comp.id, p2), 1 / rStator);
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_PID_CONTROLLER: {
            const [pSp, pFb] = this.getPortPair(comp, ['SP', 'sp'], ['PV', 'fb']);
            const pOut = this.resolveComponentPorts(comp).includes('OUT') ? 'OUT' : 'out';
            const nGnd = 0;
            stampConductance(nodeOf(comp.id, pSp), nGnd, 1e-6);
            stampConductance(nodeOf(comp.id, pFb), nGnd, 1e-6);
            const pidMem = this.getPidMem(comp.id);
            const vSp = safeV(voltages, nodeOf(comp.id, pSp));
            const vFb = safeV(voltages, nodeOf(comp.id, pFb));
            const kp = numParam(comp, 'kp', 2.0);
            const ki = numParam(comp, 'ki', 1.0);
            const kd = numParam(comp, 'kd', 0.05);
            const outMin = numParam(comp, 'outMinV', -10);
            const outMax = numParam(comp, 'outMaxV', 10);
            const err = vSp - vFb;
            const deriv = dt > 1e-6 ? (err - pidMem.prevError) / dt : 0;
            const u = Math.max(outMin, Math.min(outMax, kp * err + ki * pidMem.integral + kd * deriv));
            stampThevenin(nodeOf(comp.id, pOut), nGnd, openFault ? 0 : u, 10);
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_COMPARATOR: {
            const [pInP, pInM] = this.getPortPair(comp, ['IN+', 'in+'], ['IN-', 'in-']);
            const pOut = this.resolveComponentPorts(comp).includes('OUT') ? 'OUT' : 'out';
            const nGnd = 0;
            stampConductance(nodeOf(comp.id, pInP), nGnd, 1e-6);
            stampConductance(nodeOf(comp.id, pInM), nGnd, 1e-6);
            const vDiff = safeV(voltages, nodeOf(comp.id, pInP)) - safeV(voltages, nodeOf(comp.id, pInM));
            const hyst = numParam(comp, 'hysteresisV', 0.1);
            const vHigh = numParam(comp, 'highVoltageV', 24);
            stampThevenin(nodeOf(comp.id, pOut), nGnd, vDiff >= hyst ? vHigh : 0, 10);
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_SIGNAL_CONVERTER: {
            const [pIn, pOut] = this.getPortPair(comp, ['IN', 'in'], ['OUT', 'out']);
            const nGnd = 0;
            stampConductance(nodeOf(comp.id, pIn), nGnd, 1e-6);
            const gain = numParam(comp, 'gain', 1);
            const offset = numParam(comp, 'offsetV', 0);
            const vIn = safeV(voltages, nodeOf(comp.id, pIn));
            stampThevenin(nodeOf(comp.id, pOut), nGnd, vIn * gain + offset, 10);
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_VOLTMETER:
          case COMPONENT_TYPE_IDS.ELEC_STOPWATCH: {
            const [p1, p2] = this.getPortPair(comp, ['+', '1', 'A'], ['-', '2', 'B']);
            stampConductance(nodeOf(comp.id, p1), nodeOf(comp.id, p2), 1e-7); // 10 MOhm
            break;
          }

          case COMPONENT_TYPE_IDS.ELEC_AMMETER: {
            const [p1, p2] = this.getPortPair(comp, ['+', '1', 'A'], ['-', '2', 'B']);
            stampConductance(nodeOf(comp.id, p1), nodeOf(comp.id, p2), 1 / 0.01); // 0.01 Ohm shunt
            break;
          }

          case COMPONENT_TYPE_IDS.PLC_IO_BRIDGE: {
            const dir = strParam(comp, 'direction', 'I').toUpperCase();
            const nIo = nodeOf(comp.id, 'IO');
            if (dir === 'Q' || dir === 'AQ' || dir === 'OUT') {
              const driven = inputs.drivenPins.get(`${comp.id}.IO`) ?? inputs.drivenPins.get(strParam(comp, 'plcVariable', ''));
              const vOut = typeof driven === 'number' ? driven : driven ? 24 : 0;
              stampThevenin(nIo, 0, vOut, 2.0);
            } else {
              stampConductance(nIo, 0, 1 / 10_000);
            }
            break;
          }
          case COMPONENT_TYPE_IDS.GRAFCET_PLC_8I8Q:
          case COMPONENT_TYPE_IDS.GRAFCET_PLC_16I16Q:
          case COMPONENT_TYPE_IDS.PLC_MODULE_ST:
          case COMPONENT_TYPE_IDS.PLC_MODULE_LD:
          case COMPONENT_TYPE_IDS.DIG_ELEC_IN_BRIDGE:
          case COMPONENT_TYPE_IDS.DIG_ELEC_OUT_BRIDGE: {
            const ports = this.resolveComponentPorts(comp);
            for (const p of ports) {
              const pUpper = p.toUpperCase();
              const nP = nodeOf(comp.id, p);
              if (pUpper.startsWith('I') || pUpper.startsWith('IN') || pUpper.startsWith('AI')) {
                // PLC input impedance 10 kOhm to 0V
                stampConductance(nP, 0, 1 / 10_000);
              } else if (pUpper.startsWith('Q') || pUpper.startsWith('OUT') || pUpper.startsWith('AQ')) {
                const key = `${comp.id}.${p}`;
                const driven = inputs.drivenPins.get(key);
                const vOut = typeof driven === 'number' ? driven : driven ? 24 : 0;
                stampThevenin(nP, 0, vOut, 2.0);
              }
            }
            break;
          }
        }
      }

      const sol = solveLinearSystem(G, I);
      const nextVoltages = new Float64Array(numNodes + 1);
      nextVoltages[0] = 0;
      for (let i = 0; i < numNodes; i++) {
        nextVoltages[i + 1] = sol[i]!;
      }

      let maxDelta = 0;
      for (let i = 1; i <= numNodes; i++) {
        maxDelta = Math.max(maxDelta, Math.abs(nextVoltages[i]! - voltages[i]!));
      }
      voltages = nextVoltages;

      // Update diode/LED/Zener piecewise states for Newton-Raphson convergence
      let diodeChanged = false;
      if (hasNonLinear) {
        for (const comp of elecComponents) {
          if (
            comp.typeId !== COMPONENT_TYPE_IDS.ELEC_DIODE &&
            comp.typeId !== COMPONENT_TYPE_IDS.ELEC_ZENER_DIODE &&
            comp.typeId !== COMPONENT_TYPE_IDS.ELEC_LED
          ) {
            continue;
          }
          const [pA, pK] = this.getPortPair(comp, ['A', '1', '+'], ['K', '2', '-']);
          const vDrop = voltages[nodeOf(comp.id, pA)]! - voltages[nodeOf(comp.id, pK)]!;
          const vf =
            comp.typeId === COMPONENT_TYPE_IDS.ELEC_LED
              ? numParam(comp, 'forwardVoltageV', 2.0)
              : numParam(comp, 'forwardVoltageV', 0.7);
          const vz = comp.typeId === COMPONENT_TYPE_IDS.ELEC_ZENER_DIODE ? numParam(comp, 'zenerVoltageV', 5.1) : 1e6;
          const dState = this.getDiodeState(comp.id);
          const nextCond = vDrop > vf - 1e-3;
          const nextRev = !nextCond && comp.typeId === COMPONENT_TYPE_IDS.ELEC_ZENER_DIODE && -vDrop > vz - 1e-3;
          if (dState.conducting !== nextCond || dState.reverseBreakdown !== nextRev) {
            dState.conducting = nextCond;
            dState.reverseBreakdown = nextRev;
            diodeChanged = true;
          }
        }
      }

      if (!diodeChanged && maxDelta < 1e-4) break;
    }

    // 3. Post-solve state updates (capacitors, inductors, relays, motors, PID, fuses, solenoids, PLC pins)
    const compResults: Record<string, ComponentRuntimeState> = {};
    const nextEnergizedRelays = new Set<string>();
    const solenoidOutputs = new Map<
      string,
      { energized: boolean; signal: number; voltageV: number; componentId: string; designation: string; targetLabel?: string; targetValveId?: string }
    >();
    const sensedPins = new Map<string, { high: boolean; voltageV: number }>();

    for (const comp of elecComponents) {
      const faults = inputs.faultsByComponent.get(comp.id);
      const faultActive = Boolean(faults && faults.length > 0);
      const openFault = Boolean(hasFault(faults, 'open_circuit') || hasFault(faults, 'coil_burnout'));
      const shortFault = Boolean(hasFault(faults, 'short_circuit'));

      let vDrop = 0;
      let currentA = 0;
      let energized = false;
      let actuated = false;
      const extra: Partial<ComponentRuntimeState> = {};

      switch (comp.typeId) {
        case COMPONENT_TYPE_IDS.ELEC_POT_24V: {
          const p = this.resolveComponentPorts(comp).find((x) => x === 'L+' || x === '1') ?? 'L+';
          const vNom = numParam(comp, 'voltageV', numParam(comp, 'pot', 24));
          const vNode = safeV(voltages, nodeOf(comp.id, p));
          vDrop = vNode;
          currentA = openFault ? 0 : (vNom - vNode) / R_SOURCE_INT;
          energized = !openFault && vNode > 1;
          if (Math.abs(currentA) > SHORT_CIRCUIT_CURRENT_A) {
            warnings.push({
              severity: 'error',
              code: 'ELEC_SHORT_CIRCUIT',
              message: `Short circuit detected on supply ${comp.designation} (${currentA.toFixed(1)} A).`,
              componentId: comp.id,
              timeS: this.simTimeS,
            });
          }
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_POT_0V: {
          vDrop = 0;
          currentA = 0;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_DC_SOURCE:
        case COMPONENT_TYPE_IDS.ELEC_AC_SOURCE:
        case COMPONENT_TYPE_IDS.ELEC_WAVEFORM_GEN: {
          const [pPlus, pMinus] = this.getPortPair(comp, ['+', 'L', 'OUT', '1', 'A'], ['-', 'N', 'GND', '2', 'B']);
          const vSrc =
            comp.typeId === COMPONENT_TYPE_IDS.ELEC_DC_SOURCE
              ? numParam(comp, 'voltageV', 24)
              : this.computeWaveformVoltage(comp, this.simTimeS);
          const rInt = Math.max(R_SOURCE_INT, numParam(comp, 'internalResistanceOhm', R_SOURCE_INT));
          vDrop = safeV(voltages, nodeOf(comp.id, pPlus)) - safeV(voltages, nodeOf(comp.id, pMinus));
          currentA = openFault ? 0 : (vSrc - vDrop) / rInt;
          energized = Math.abs(vDrop) > 0.5;
          if (Math.abs(currentA) > SHORT_CIRCUIT_CURRENT_A) {
            warnings.push({
              severity: 'error',
              code: 'ELEC_SHORT_CIRCUIT',
              message: `Overcurrent / short circuit on source ${comp.designation} (${currentA.toFixed(1)} A).`,
              componentId: comp.id,
              timeS: this.simTimeS,
            });
          }
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_RESISTOR: {
          const [p1, p2] = this.getPortPair(comp, ['1', 'A'], ['2', 'B']);
          const r = openFault ? 1e9 : shortFault ? 0.01 : Math.max(0.01, numParam(comp, 'resistanceOhm', 1000));
          vDrop = voltages[nodeOf(comp.id, p1)]! - voltages[nodeOf(comp.id, p2)]!;
          currentA = vDrop / r;
          energized = Math.abs(currentA) > 1e-4;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_POTENTIOMETER: {
          const ports = this.resolveComponentPorts(comp);
          const p1 = ports[0] ?? '1';
          const pw = ports[1] ?? '2';
          vDrop = voltages[nodeOf(comp.id, pw)]! - voltages[nodeOf(comp.id, p1)]!;
          energized = Math.abs(vDrop) > 0.1;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_CAPACITOR: {
          const [p1, p2] = this.getPortPair(comp, ['1', '+', 'A'], ['2', '-', 'B']);
          const capF = Math.max(1e-12, numParam(comp, 'capacitanceF', numParam(comp, 'capacitanceUF', 100) * 1e-6));
          const vPrev = this.capacitorVoltages.get(comp.id) ?? numParam(comp, 'initialVoltageV', 0);
          vDrop = voltages[nodeOf(comp.id, p1)]! - voltages[nodeOf(comp.id, p2)]!;
          currentA = openFault ? 0 : (capF * (vDrop - vPrev)) / Math.max(1e-6, dt);
          this.capacitorVoltages.set(comp.id, vDrop);
          energized = Math.abs(vDrop) > 0.1;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_INDUCTOR: {
          const [p1, p2] = this.getPortPair(comp, ['1', 'A'], ['2', 'B']);
          const indH = Math.max(1e-9, numParam(comp, 'inductanceH', numParam(comp, 'inductanceMH', 10) * 1e-3));
          const rSeries = Math.max(0.05, numParam(comp, 'seriesResistanceOhm', 0.5));
          const iPrev = this.inductorCurrents.get(comp.id) ?? 0;
          vDrop = voltages[nodeOf(comp.id, p1)]! - voltages[nodeOf(comp.id, p2)]!;
          currentA = openFault ? 0 : (iPrev * indH + dt * vDrop) / (indH + rSeries * dt);
          this.inductorCurrents.set(comp.id, currentA);
          energized = Math.abs(currentA) > 1e-4;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_DIODE:
        case COMPONENT_TYPE_IDS.ELEC_ZENER_DIODE:
        case COMPONENT_TYPE_IDS.ELEC_LED: {
          const [pA, pK] = this.getPortPair(comp, ['A', '1', '+'], ['K', '2', '-']);
          vDrop = voltages[nodeOf(comp.id, pA)]! - voltages[nodeOf(comp.id, pK)]!;
          const dState = this.getDiodeState(comp.id);
          const vf = comp.typeId === COMPONENT_TYPE_IDS.ELEC_LED ? numParam(comp, 'forwardVoltageV', 2.0) : numParam(comp, 'forwardVoltageV', 0.7);
          const vz = numParam(comp, 'zenerVoltageV', 5.1);
          const rOn = Math.max(0.5, numParam(comp, 'onResistanceOhm', comp.typeId === COMPONENT_TYPE_IDS.ELEC_LED ? 15 : 1.0));
          if (dState.conducting && !openFault) {
            currentA = Math.max(0, (vDrop - vf) / rOn);
          } else if (dState.reverseBreakdown && !openFault) {
            currentA = -Math.max(0, (-vDrop - vz) / rOn);
          }
          energized = currentA > 0.002;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_FUSE: {
          const [p1, p2] = this.getPortPair(comp, ['1', 'A'], ['2', 'B']);
          const fMem = this.getFuseMem(comp.id);
          const ratedA = Math.max(0.05, numParam(comp, 'ratedCurrentA', 2.0));
          vDrop = voltages[nodeOf(comp.id, p1)]! - voltages[nodeOf(comp.id, p2)]!;
          if (!fMem.blown && !hasFault(faults, 'blown_fuse') && !openFault) {
            currentA = vDrop / 0.02;
            if (Math.abs(currentA) > ratedA) {
              fMem.blown = true;
              warnings.push({
                severity: 'warning',
                code: 'ELEC_FUSE_BLOWN',
                message: `Fuse ${comp.designation} blew at ${Math.abs(currentA).toFixed(2)} A (rating ${ratedA} A).`,
                componentId: comp.id,
                timeS: this.simTimeS,
              });
            }
          }
          extra.faultTripped = fMem.blown || Boolean(hasFault(faults, 'blown_fuse'));
          energized = !extra.faultTripped && Math.abs(currentA) > 1e-4;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB:
        case COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_PB:
        case COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_DETENT:
        case COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_DETENT:
        case COMPONENT_TYPE_IDS.ELEC_ESTOP_MUSHROOM:
        case COMPONENT_TYPE_IDS.ELEC_CONTACT_NO:
        case COMPONENT_TYPE_IDS.ELEC_CONTACT_NC:
        case COMPONENT_TYPE_IDS.ELEC_LIMIT_NO:
        case COMPONENT_TYPE_IDS.ELEC_LIMIT_NC:
        case COMPONENT_TYPE_IDS.ELEC_PRESSURE_SWITCH: {
          const [p1, p2] = this.getPortPair(comp, ['13', '11', '1', 'A'], ['14', '12', '2', 'B']);
          const sw = this.isSwitchClosed(comp, inputs);
          vDrop = voltages[nodeOf(comp.id, p1)]! - voltages[nodeOf(comp.id, p2)]!;
          currentA = vDrop / (sw.closed ? R_SWITCH_ON : R_SWITCH_OFF);
          actuated = sw.actuated;
          energized = sw.closed && Math.abs(voltages[nodeOf(comp.id, p1)]!) > 1;
          extra.manualPressed = inputs.manualStates.get(comp.id) ?? false;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_SWITCH_CO_PB:
        case COMPONENT_TYPE_IDS.ELEC_CONTACT_CO: {
          const manual = inputs.manualStates.get(comp.id) ?? boolParam(comp, 'actuated', boolParam(comp, 'latchedOn', false));
          const coil = comp.links?.coilDesignation || comp.links?.targetLabel || comp.designation;
          actuated = comp.typeId === COMPONENT_TYPE_IDS.ELEC_CONTACT_CO ? this.lastEnergizedRelays.has(coil) || manual : manual;
          energized = actuated;
          extra.manualPressed = manual;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_PROX_MAG:
        case COMPONENT_TYPE_IDS.ELEC_PROX_IND:
        case COMPONENT_TYPE_IDS.ELEC_PROX_CAP:
        case COMPONENT_TYPE_IDS.ELEC_PROX_OPT: {
          const sw = this.isSwitchClosed(comp, inputs);
          actuated = sw.actuated;
          energized = sw.closed;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_POS_TRANSMITTER: {
          const ports = this.resolveComponentPorts(comp);
          const pOut = ports.includes('out') ? 'out' : (ports[ports.length - 1] ?? 'out');
          vDrop = voltages[nodeOf(comp.id, pOut)]!;
          energized = true;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_RELAY:
        case COMPONENT_TYPE_IDS.ELEC_RELAY_TON:
        case COMPONENT_TYPE_IDS.ELEC_RELAY_TOF:
        case COMPONENT_TYPE_IDS.ELEC_RELAY_COUNTER:
        case COMPONENT_TYPE_IDS.ELEC_RELAY_LATCH:
        case COMPONENT_TYPE_IDS.ELEC_SAFETY_RELAY: {
          const [pA1, pA2] =
            comp.typeId === COMPONENT_TYPE_IDS.ELEC_SAFETY_RELAY
              ? this.getPortPair(comp, ['S11', 'A1', '1'], ['A2', '2'])
              : comp.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY_LATCH
                ? this.getPortPair(comp, ['S1', 'A1', '1'], ['A2', '2'])
                : this.getPortPair(comp, ['A1', '1', 'A'], ['A2', '2', 'B']);
          const rCoil = openFault ? 1e9 : shortFault ? 0.05 : Math.max(1, numParam(comp, 'resistanceOhm', 550));
          vDrop = safeV(voltages, nodeOf(comp.id, pA1)) - safeV(voltages, nodeOf(comp.id, pA2));
          currentA = vDrop / rCoil;
          const vMin = numParam(comp, 'vMin', 18);
          let coilPowered = !openFault && Math.abs(vDrop) >= vMin;
          if (comp.typeId === COMPONENT_TYPE_IDS.ELEC_SAFETY_RELAY) {
            const vCh2 = safeV(voltages, nodeOf(comp.id, 'S21')) - safeV(voltages, nodeOf(comp.id, pA2));
            const ch1Ok = !openFault && Math.abs(vDrop) >= vMin;
            const ch2Ok = !openFault && Math.abs(vCh2) >= vMin;
            coilPowered = ch1Ok;
            const mem = this.getRelayMem(comp.id);
            const resetPressed = inputs.manualStates.get(comp.id) ?? false;
            const autoRst = strParam(comp, 'resetMode', 'auto').toLowerCase() !== 'manual' && boolParam(comp, 'autoReset', true);
            if (!ch1Ok) {
              mem.safetyLatched = false;
            } else if (ch2Ok || resetPressed || autoRst) {
              mem.safetyLatched = true;
            }
            mem.energized = mem.safetyLatched;
            energized = mem.energized;
            extra.timerElapsedS = mem.timerS;
            if (energized) {
              nextEnergizedRelays.add(comp.designation);
              nextEnergizedRelays.add(comp.id);
            }
            break;
          }
          const mem = this.getRelayMem(comp.id);

          if (comp.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY) {
            const onDelay = numParam(comp, 'onDelayS', 0.01);
            const offDelay = numParam(comp, 'offDelayS', 0.008);
            if (coilPowered && !mem.energized) {
              mem.timerS += dt;
              if (mem.timerS >= onDelay) {
                mem.energized = true;
                mem.timerS = 0;
              }
            } else if (!coilPowered && mem.energized) {
              mem.timerS += dt;
              if (mem.timerS >= offDelay) {
                mem.energized = false;
                mem.timerS = 0;
              }
            } else {
              mem.timerS = 0;
            }
          } else if (comp.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY_TON) {
            const delayS = numParam(comp, 'delayS', numParam(comp, 'onDelayS', 2.0));
            if (coilPowered) {
              mem.timerS = Math.min(delayS, mem.timerS + dt);
              mem.energized = mem.timerS >= delayS;
            } else {
              mem.timerS = 0;
              mem.energized = false;
            }
          } else if (comp.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY_TOF) {
            const delayS = numParam(comp, 'delayS', numParam(comp, 'offDelayS', 2.0));
            if (coilPowered) {
              mem.energized = true;
              mem.timerS = 0;
            } else if (mem.energized) {
              mem.timerS += dt;
              if (mem.timerS >= delayS) {
                mem.energized = false;
                mem.timerS = 0;
              }
            }
          } else if (comp.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY_COUNTER) {
            const preset = Math.max(1, Math.round(numParam(comp, 'presetCount', 5)));
            const ports = this.resolveComponentPorts(comp);
            let resetHigh = false;
            if (ports.includes('R1') && ports.includes('R2')) {
              resetHigh = Math.abs(voltages[nodeOf(comp.id, 'R1')]! - voltages[nodeOf(comp.id, 'R2')]!) >= vMin;
            }
            if (resetHigh && !mem.prevResetHigh) {
              mem.count = 0;
            }
            if (coilPowered && !mem.prevCoilHigh) {
              mem.count++;
            }
            mem.prevCoilHigh = coilPowered;
            mem.prevResetHigh = resetHigh;
            mem.energized = mem.count >= preset;
            extra.count = mem.count;
          } else if (comp.typeId === COMPONENT_TYPE_IDS.ELEC_RELAY_LATCH) {
            const ports = this.resolveComponentPorts(comp);
            let resetHigh = false;
            const rNeg = ports.includes('R2') ? 'R2' : ports.includes('A2') ? 'A2' : '';
            if (ports.includes('R1') && rNeg) {
              resetHigh = Math.abs(safeV(voltages, nodeOf(comp.id, 'R1')) - safeV(voltages, nodeOf(comp.id, rNeg))) >= vMin;
            }
            if (resetHigh) mem.latched = false;
            else if (coilPowered) mem.latched = true;
            mem.energized = mem.latched;
          } else if (comp.typeId === COMPONENT_TYPE_IDS.ELEC_SAFETY_RELAY) {
            const resetPressed = inputs.manualStates.get(comp.id) ?? false;
            const autoRst = strParam(comp, 'resetMode', 'auto').toLowerCase() !== 'manual' && boolParam(comp, 'autoReset', true);
            if (!coilPowered) {
              mem.safetyLatched = false;
            } else if (resetPressed || autoRst) {
              mem.safetyLatched = true;
            } else {
              // In manual reset mode, rising edge on S21 (Start/Reset channel) latches safety relay once S11 (E-stop) is closed!
              if (coilPowered && !mem.prevCoilHigh) mem.safetyLatched = true;
            }
            mem.prevCoilHigh = coilPowered;
            mem.energized = mem.safetyLatched;
          }

          energized = mem.energized;
          extra.timerElapsedS = mem.timerS;
          if (energized) {
            nextEnergizedRelays.add(comp.designation);
            nextEnergizedRelays.add(comp.id);
          }
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_SOLENOID:
        case COMPONENT_TYPE_IDS.ELEC_SOLENOID_PROP: {
          const [pA1, pA2] = this.getPortPair(comp, ['A1', '1', 'A'], ['A2', '2', 'B']);
          const rCoil = openFault ? 1e9 : shortFault ? 0.05 : Math.max(1, numParam(comp, 'resistanceOhm', 120));
          vDrop = voltages[nodeOf(comp.id, pA1)]! - voltages[nodeOf(comp.id, pA2)]!;
          currentA = vDrop / rCoil;
          const vMin = numParam(comp, 'vMin', 18);
          if (comp.typeId === COMPONENT_TYPE_IDS.ELEC_SOLENOID_PROP) {
            const vFull = Math.max(1, numParam(comp, 'fullScaleVoltageV', 10));
            const sig = openFault ? 0 : Math.max(-1, Math.min(1, vDrop / vFull));
            energized = Math.abs(sig) > 0.02;
            extra.controlSignal = sig;
            const rec = {
              energized,
              signal: sig,
              voltageV: vDrop,
              componentId: comp.id,
              designation: comp.designation,
              targetLabel: comp.links?.targetLabel,
              targetValveId: comp.links?.targetValveId || comp.links?.targetComponentId,
            };
            solenoidOutputs.set(comp.designation, rec);
            if (rec.targetValveId) solenoidOutputs.set(rec.targetValveId, rec);
            if (rec.targetLabel) solenoidOutputs.set(rec.targetLabel, rec);
          } else {
            energized = !openFault && Math.abs(vDrop) >= vMin;
            const rec = {
              energized,
              signal: energized ? 1 : 0,
              voltageV: vDrop,
              componentId: comp.id,
              designation: comp.designation,
              targetLabel: comp.links?.targetLabel,
              targetValveId: comp.links?.targetValveId || comp.links?.targetComponentId,
            };
            solenoidOutputs.set(comp.designation, rec);
            if (rec.targetValveId) solenoidOutputs.set(`${rec.targetValveId}:${comp.designation}`, rec);
            if (rec.targetLabel) solenoidOutputs.set(rec.targetLabel, rec);
          }
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_LAMP:
        case COMPONENT_TYPE_IDS.ELEC_BLINKING_LAMP:
        case COMPONENT_TYPE_IDS.ELEC_BUZZER: {
          const [p1, p2] = this.getPortPair(comp, ['1', 'X1', 'A'], ['2', 'X2', 'B']);
          const rLoad = openFault ? 1e9 : shortFault ? 0.05 : Math.max(1, numParam(comp, 'resistanceOhm', 240));
          vDrop = safeV(voltages, nodeOf(comp.id, p1)) - safeV(voltages, nodeOf(comp.id, p2));
          currentA = vDrop / rLoad;
          const powered = !openFault && Math.abs(vDrop) >= numParam(comp, 'vMin', 12);
          if (comp.typeId === COMPONENT_TYPE_IDS.ELEC_BLINKING_LAMP) {
            const freq = Math.max(0.2, numParam(comp, 'blinkFreqHz', 2));
            energized = powered && Math.floor(this.simTimeS * freq * 2) % 2 === 0;
          } else {
            energized = powered;
          }
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_DC_MOTOR: {
          const [p1, p2] = this.getPortPair(comp, ['+', '1', 'A1', 'A'], ['-', '2', 'A2', 'B']);
          const mMem = this.getMotorMem(comp.id);
          const rArm = openFault ? 1e9 : shortFault ? 0.05 : Math.max(0.2, numParam(comp, 'armatureResistanceOhm', 4.0));
          const kt = numParam(comp, 'ktNmPerA', 0.07);
          const ke = numParam(comp, 'keVPerRadS', numParam(comp, 'backEmfConst', 0.07));
          const inertia = Math.max(1e-5, numParam(comp, 'inertiaKgM2', 0.0005));
          const bFric = Math.max(1e-6, numParam(comp, 'viscousFriction', 0.0002));
          const loadTorque = numParam(comp, 'loadTorqueNm', 0);

          vDrop = safeV(voltages, nodeOf(comp.id, p1)) - safeV(voltages, nodeOf(comp.id, p2));
          const backEmf = ke * mMem.omegaRadS;
          currentA = openFault ? 0 : (vDrop - backEmf) / rArm;
          const elecTorque = kt * currentA;
          const netTorque = elecTorque - bFric * mMem.omegaRadS - Math.sign(mMem.omegaRadS || elecTorque) * loadTorque;
          mMem.omegaRadS += (netTorque / inertia) * dt;
          if (!Number.isFinite(mMem.omegaRadS)) mMem.omegaRadS = 0;
          if (Math.abs(vDrop) < 0.05 && Math.abs(mMem.omegaRadS) < 0.1) mMem.omegaRadS = 0;
          mMem.angleDeg = (mMem.angleDeg + (mMem.omegaRadS * 180) / Math.PI * dt) % 360;
          extra.rpm = (mMem.omegaRadS * 60) / (2 * Math.PI);
          extra.torqueNm = elecTorque;
          extra.angleDeg = mMem.angleDeg;
          energized = Math.abs(mMem.omegaRadS) > 0.5 || Math.abs(currentA) > 0.05;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_AC_MOTOR: {
          const [p1, p2] = this.getPortPair(comp, ['U1', '1', 'L1'], ['V1', '2', 'N']);
          const mMem = this.getMotorMem(comp.id);
          const rStator = openFault ? 1e9 : Math.max(1, numParam(comp, 'impedanceOhm', 24));
          vDrop = voltages[nodeOf(comp.id, p1)]! - voltages[nodeOf(comp.id, p2)]!;
          currentA = vDrop / rStator;
          const poles = Math.max(2, numParam(comp, 'poles', 4));
          const freq = numParam(comp, 'frequencyHz', 50);
          const syncRpm = (120 * freq) / poles;
          const targetRpm = !openFault && Math.abs(vDrop) > 10 ? syncRpm * 0.96 : 0;
          const targetOmega = (targetRpm * 2 * Math.PI) / 60;
          mMem.omegaRadS += (targetOmega - mMem.omegaRadS) * Math.min(1, dt * 6);
          mMem.angleDeg = (mMem.angleDeg + (mMem.omegaRadS * 180) / Math.PI * dt) % 360;
          extra.rpm = (mMem.omegaRadS * 60) / (2 * Math.PI);
          extra.angleDeg = mMem.angleDeg;
          energized = Math.abs(extra.rpm) > 5;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_PID_CONTROLLER: {
          const [pSp, pFb] = this.getPortPair(comp, ['SP', 'sp'], ['PV', 'fb']);
          const pOut = this.resolveComponentPorts(comp).includes('OUT') ? 'OUT' : 'out';
          const vSp = safeV(voltages, nodeOf(comp.id, pSp));
          const vFb = safeV(voltages, nodeOf(comp.id, pFb));
          const pidMem = this.getPidMem(comp.id);
          const err = vSp - vFb;
          const kp = numParam(comp, 'kp', 2.0);
          const ki = numParam(comp, 'ki', 1.0);
          const outMin = numParam(comp, 'outMinV', -10);
          const outMax = numParam(comp, 'outMaxV', 10);
          const nextInt = pidMem.integral + err * dt;
          const unsat = kp * err + ki * nextInt;
          if ((unsat < outMax && unsat > outMin) || (unsat >= outMax && err < 0) || (unsat <= outMin && err > 0)) {
            pidMem.integral = nextInt;
          }
          pidMem.prevError = err;
          vDrop = safeV(voltages, nodeOf(comp.id, pOut));
          extra.controlSignal = vDrop / Math.max(1, Math.max(Math.abs(outMax), Math.abs(outMin)));
          energized = Math.abs(vDrop) > 0.05;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_VOLTMETER: {
          const [p1, p2] = this.getPortPair(comp, ['+', '1', 'A'], ['-', '2', 'B']);
          vDrop = safeV(voltages, nodeOf(comp.id, p1)) - safeV(voltages, nodeOf(comp.id, p2));
          energized = Math.abs(vDrop) > 0.01;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_AMMETER: {
          const [p1, p2] = this.getPortPair(comp, ['+', '1', 'A'], ['-', '2', 'B']);
          vDrop = safeV(voltages, nodeOf(comp.id, p1)) - safeV(voltages, nodeOf(comp.id, p2));
          currentA = vDrop / 0.01;
          energized = Math.abs(currentA) > 1e-4;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_STOPWATCH: {
          const [p1, p2] = this.getPortPair(comp, ['START', '+', '1', 'A'], ['STOP', '-', '2', 'B']);
          vDrop = safeV(voltages, nodeOf(comp.id, p1)) - safeV(voltages, nodeOf(comp.id, p2));
          let elapsed = this.stopwatchTimes.get(comp.id) ?? 0;
          if (Math.abs(vDrop) >= 12) {
            elapsed += dt;
            this.stopwatchTimes.set(comp.id, elapsed);
            energized = true;
          }
          extra.timerElapsedS = elapsed;
          break;
        }
        case COMPONENT_TYPE_IDS.ELEC_OSCILLOSCOPE_PROBE: {
          const p = this.resolveComponentPorts(comp).find((x) => x === 'SIG' || x === '1') ?? 'SIG';
          vDrop = safeV(voltages, nodeOf(comp.id, p));
          energized = Math.abs(vDrop) > 0.05;
          break;
        }
        case COMPONENT_TYPE_IDS.GRAFCET_PLC_8I8Q:
        case COMPONENT_TYPE_IDS.GRAFCET_PLC_16I16Q:
        case COMPONENT_TYPE_IDS.PLC_MODULE_ST:
        case COMPONENT_TYPE_IDS.PLC_MODULE_LD:
        case COMPONENT_TYPE_IDS.PLC_IO_BRIDGE:
        case COMPONENT_TYPE_IDS.DIG_ELEC_IN_BRIDGE:
        case COMPONENT_TYPE_IDS.DIG_ELEC_OUT_BRIDGE: {
          const ports = this.resolveComponentPorts(comp);
          const pinStates: Record<string, boolean | number> = {};
          for (const p of ports) {
            const vP = voltages[nodeOf(comp.id, p)]!;
            const high = vP >= 12;
            pinStates[p] = high;
            const pUpper = p.toUpperCase();
            if (pUpper.startsWith('I') || pUpper.startsWith('IN') || pUpper.startsWith('AI')) {
              sensedPins.set(`${comp.id}.${p}`, { high, voltageV: vP });
              // Also map configured LabelIn* param directly
              const idxMatch = /\d+$/.exec(p);
              if (idxMatch) {
                const lbl = strParam(comp, `LabelIn${idxMatch[0]}`);
                if (lbl) sensedPins.set(lbl, { high, voltageV: vP });
              }
            }
          }
          extra.pinStates = pinStates;
          energized = true;
          break;
        }
      }

      branchCurrents.set(comp.id, currentA);
      branchVoltages.set(comp.id, vDrop);

      compResults[comp.id] = {
        componentId: comp.id,
        voltageV: vDrop,
        currentA,
        powerW: Math.abs(vDrop * currentA),
        energized,
        actuated,
        faultActive,
        ...extra,
      };
    }

    this.lastEnergizedRelays = nextEnergizedRelays;

    // 4. Populate WireRuntimeState for all electrical/signal wires
    const wireResults: Record<string, WireRuntimeState> = {};
    for (const w of elecWires) {
      const nFrom = nodeOf(w.from.componentId, w.from.portId);
      const vW = voltages[nFrom]!;
      const fromI = branchCurrents.get(w.from.componentId) ?? 0;
      const toI = branchCurrents.get(w.to.componentId) ?? 0;
      const estCurrent = Math.abs(fromI) > Math.abs(toI) ? fromI : toI;
      const isShort = Math.abs(estCurrent) > SHORT_CIRCUIT_CURRENT_A;
      wireResults[w.id] = {
        wireId: w.id,
        domain: w.domain,
        voltageV: vW,
        currentA: estCurrent,
        flowDirection: Math.abs(estCurrent) < 1e-4 ? 0 : estCurrent > 0 ? 1 : -1,
        energized: Math.abs(vW) > 1.0,
        shortCircuit: isShort,
      };
    }

    return {
      components: compResults,
      wires: wireResults,
      energizedRelays: nextEnergizedRelays,
      solenoidOutputs,
      sensedPins,
      warnings,
    };
  }
}
