// SPDX-License-Identifier: AGPL-3.0-only
// Full IEC 60617-12 and LOGO!-compatible digital logic simulation engine.

import type {
  CircuitPage,
  ComponentInstance,
  ComponentRuntimeState,
  FaultInjection,
  WireRuntimeState,
} from '../../../core/src/types.ts';
import { COMPONENT_TYPE_IDS } from '../../../core/src/typeIds.ts';

export interface DigitalInputs {
  manualStates: ReadonlyMap<string, boolean>;
  /** Electrical -> Digital bridge inputs (`${compId}.${portId}` -> boolean or voltage). */
  electricInStates: ReadonlyMap<string, { high: boolean; voltageV: number }>;
  faultsByComponent: ReadonlyMap<string, FaultInjection[]>;
}

export interface DigitalStepResult {
  components: Record<string, ComponentRuntimeState>;
  wires: Record<string, WireRuntimeState>;
  /** Digital -> Electrical bridge outputs (`${compId}.${portId}` -> boolean). */
  electricOutPins: Map<string, boolean>;
}

interface DigitalMem {
  q: boolean;
  qBar: boolean;
  prevClk: boolean;
  prevIn: boolean;
  prevTrig: boolean;
  prevReset: boolean;
  prevDir: boolean;
  timerS: number;
  count: number;
  pulseActive: boolean;
  cycleS: number;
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

function boolParam(comp: ComponentInstance, key: string, fallback = false): boolean {
  const v = comp.params[key];
  if (typeof v === 'boolean') return v;
  if (v === 'true' || v === 'True' || v === 1) return true;
  if (v === 'false' || v === 'False' || v === 0) return false;
  return fallback;
}

function isDigitalComponent(typeId: string): boolean {
  return typeId.startsWith('dig.');
}

export class DigitalSolver {
  private readonly page: CircuitPage;
  private mems = new Map<string, DigitalMem>();
  private portValues = new Map<string, boolean>();
  private simTimeS = 0;

  constructor(page: CircuitPage) {
    this.page = page;
    this.reset();
  }

  reset(): void {
    this.mems.clear();
    this.portValues.clear();
    this.simTimeS = 0;
  }

  private getMem(id: string): DigitalMem {
    let m = this.mems.get(id);
    if (!m) {
      m = {
        q: false,
        qBar: true,
        prevClk: false,
        prevIn: false,
        prevTrig: false,
        prevReset: false,
        prevDir: false,
        timerS: 0,
        count: 0,
        pulseActive: false,
        cycleS: 0,
      };
      this.mems.set(id, m);
    }
    return m;
  }

  step(dt: number, inputs: DigitalInputs): DigitalStepResult {
    this.simTimeS += dt;
    const digComps = this.page.components.filter((c) => isDigitalComponent(c.typeId));
    const digWires = this.page.wires.filter((w) => w.domain === 'digital' || w.domain === 'signal');

    if (digComps.length === 0) {
      return { components: {}, wires: {}, electricOutPins: new Map() };
    }

    // Build incoming connection lookup: `${toCompId}.${toPortId}` -> Array<`${fromCompId}.${fromPortId}`>
    const incoming = new Map<string, string[]>();
    const wireEndpointsByPort = new Map<string, string[]>();
    const addLink = (a: string, b: string): void => {
      const listA = wireEndpointsByPort.get(a) ?? [];
      listA.push(b);
      wireEndpointsByPort.set(a, listA);
      const listB = wireEndpointsByPort.get(b) ?? [];
      listB.push(a);
      wireEndpointsByPort.set(b, listB);
    };

    for (const w of digWires) {
      const fromKey = `${w.from.componentId}.${w.from.portId}`;
      const toKey = `${w.to.componentId}.${w.to.portId}`;
      addLink(fromKey, toKey);
      const arr = incoming.get(toKey) ?? [];
      arr.push(fromKey);
      incoming.set(toKey, arr);
    }

    const readInput = (compId: string, portNames: string[], defaultValue = false): boolean => {
      for (const p of portNames) {
        const key = `${compId}.${p}`;
        const peers = wireEndpointsByPort.get(key);
        if (peers && peers.length > 0) {
          for (const peer of peers) {
            if (this.portValues.get(peer) === true) return true;
          }
          return false;
        }
      }
      return defaultValue;
    };

    const hasConnectedInput = (compId: string, portName: string): boolean => {
      const peers = wireEndpointsByPort.get(`${compId}.${portName}`);
      return Boolean(peers && peers.length > 0);
    };

    // Combinational relaxation (up to 6 passes per step for multi-level gates, stateful blocks update once on final pass)
    const setOut = (compId: string, portNames: string[], val: boolean): void => {
      for (const p of portNames) {
        this.portValues.set(`${compId}.${p}`, val);
      }
    };

    const evalCombinational = (): void => {
      for (const comp of digComps) {
        const faults = inputs.faultsByComponent.get(comp.id);
        const stuckHi = faults?.some((f) => f.active && !f.repaired && f.faultType === 'sensor_stuck_high');
        const stuckLo = faults?.some((f) => f.active && !f.repaired && f.faultType === 'sensor_stuck_low');
        const applyFault = (v: boolean): boolean => (stuckHi ? true : stuckLo ? false : v);

        switch (comp.typeId) {
          case COMPONENT_TYPE_IDS.DIG_HI:
            setOut(comp.id, ['OUT', 'Q', 'out', '1'], applyFault(true));
            break;
          case COMPONENT_TYPE_IDS.DIG_LO:
            setOut(comp.id, ['OUT', 'Q', 'out', '1'], applyFault(false));
            break;
          case COMPONENT_TYPE_IDS.DIG_SWITCH: {
            const on = inputs.manualStates.get(comp.id) ?? boolParam(comp, 'state', false);
            setOut(comp.id, ['OUT', 'Q', 'out', '1'], applyFault(on));
            break;
          }
          case COMPONENT_TYPE_IDS.DIG_AND: {
            const ins = ['IN1', 'IN2', 'IN3', 'I1', 'I2', 'I3', 'A', 'B', 'C'];
            const connected = ins.filter((p) => hasConnectedInput(comp.id, p));
            const val = connected.length > 0 && connected.every((p) => readInput(comp.id, [p], false));
            setOut(comp.id, ['OUT', 'Q', 'out', 'Y'], applyFault(val));
            break;
          }
          case COMPONENT_TYPE_IDS.DIG_NAND: {
            const ins = ['IN1', 'IN2', 'IN3', 'I1', 'I2', 'I3', 'A', 'B', 'C'];
            const connected = ins.filter((p) => hasConnectedInput(comp.id, p));
            const allHi = connected.length > 0 && connected.every((p) => readInput(comp.id, [p], false));
            setOut(comp.id, ['OUT', 'Q', 'out', 'Y'], applyFault(!allHi));
            break;
          }
          case COMPONENT_TYPE_IDS.DIG_OR: {
            const ins = ['IN1', 'IN2', 'IN3', 'I1', 'I2', 'I3', 'A', 'B', 'C'];
            const val = ins.some((p) => hasConnectedInput(comp.id, p) && readInput(comp.id, [p], false));
            setOut(comp.id, ['OUT', 'Q', 'out', 'Y'], applyFault(val));
            break;
          }
          case COMPONENT_TYPE_IDS.DIG_NOR: {
            const ins = ['IN1', 'IN2', 'IN3', 'I1', 'I2', 'I3', 'A', 'B', 'C'];
            const anyHi = ins.some((p) => hasConnectedInput(comp.id, p) && readInput(comp.id, [p], false));
            setOut(comp.id, ['OUT', 'Q', 'out', 'Y'], applyFault(!anyHi));
            break;
          }
          case COMPONENT_TYPE_IDS.DIG_NOT: {
            const v = readInput(comp.id, ['IN1', 'IN', 'I1', 'I', 'A', 'in'], false);
            setOut(comp.id, ['OUT', 'Q', 'out', 'Y'], applyFault(!v));
            break;
          }
          case COMPONENT_TYPE_IDS.DIG_XOR: {
            const a = readInput(comp.id, ['IN1', 'I1', 'A'], false);
            const b = readInput(comp.id, ['IN2', 'I2', 'B'], false);
            setOut(comp.id, ['OUT', 'Q', 'out', 'Y'], applyFault(a !== b));
            break;
          }
          case COMPONENT_TYPE_IDS.DIG_XNOR: {
            const a = readInput(comp.id, ['IN1', 'I1', 'A'], false);
            const b = readInput(comp.id, ['IN2', 'I2', 'B'], false);
            setOut(comp.id, ['OUT', 'Q', 'out', 'Y'], applyFault(a === b));
            break;
          }
          case COMPONENT_TYPE_IDS.DIG_ELEC_IN_BRIDGE: {
            const eState =
              inputs.electricInStates.get(`${comp.id}.IN1`) ??
              inputs.electricInStates.get(`${comp.id}.I`) ??
              inputs.electricInStates.get(`${comp.id}.in`) ??
              inputs.electricInStates.get(`${comp.id}.1`);
            setOut(comp.id, ['OUT1', 'OUT', 'Q', 'out', 'D'], applyFault(Boolean(eState?.high)));
            break;
          }
          case COMPONENT_TYPE_IDS.DIG_COMPARATOR: {
            const vIn =
              inputs.electricInStates.get(`${comp.id}.I`)?.voltageV ??
              (readInput(comp.id, ['A', 'IN1', 'I1'], false) ? 24 : 0);
            const threshold = numParam(comp, 'threshold', 5);
            setOut(comp.id, ['OUT', 'Q', 'out'], applyFault(vIn >= threshold));
            break;
          }
        }
      }
    };

    for (let pass = 0; pass < 4; pass++) {
      evalCombinational();
    }

    // Evaluate stateful sequential blocks once per dt
    const compResults: Record<string, ComponentRuntimeState> = {};
    const electricOutPins = new Map<string, boolean>();

    for (const comp of digComps) {
      const m = this.getMem(comp.id);
      const faults = inputs.faultsByComponent.get(comp.id);
      const faultActive = Boolean(faults && faults.length > 0);
      const stuckHi = faults?.some((f) => f.active && !f.repaired && f.faultType === 'sensor_stuck_high');
      const stuckLo = faults?.some((f) => f.active && !f.repaired && f.faultType === 'sensor_stuck_low');
      const applyFault = (v: boolean): boolean => (stuckHi ? true : stuckLo ? false : v);

      let outVal = this.portValues.get(`${comp.id}.OUT`) ?? this.portValues.get(`${comp.id}.Q`) ?? this.portValues.get(`${comp.id}.out`) ?? false;
      const extra: Partial<ComponentRuntimeState> = {};

      switch (comp.typeId) {
        case COMPONENT_TYPE_IDS.DIG_AND_EDGE: {
          const ins = ['IN1', 'IN2', 'IN3', 'I1', 'I2', 'I3', 'A', 'B', 'C'];
          const connected = ins.filter((p) => hasConnectedInput(comp.id, p));
          const allHi = connected.length > 0 && connected.every((p) => readInput(comp.id, [p], false));
          const rising = allHi && !m.prevIn;
          m.prevIn = allHi;
          outVal = applyFault(rising);
          setOut(comp.id, ['OUT', 'Q', 'out', 'Y'], outVal);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_FF_SR: {
          const s = readInput(comp.id, ['S', 'I1', 'IN1'], false);
          const r = readInput(comp.id, ['R', 'I2', 'IN2'], false);
          const resetDom = boolParam(comp, 'resetDominant', true);
          if (resetDom) {
            if (r) m.q = false;
            else if (s) m.q = true;
          } else {
            if (s) m.q = true;
            else if (r) m.q = false;
          }
          m.qBar = !m.q;
          outVal = applyFault(m.q);
          setOut(comp.id, ['Q', 'OUT', 'out'], outVal);
          setOut(comp.id, ['QN', 'Qn', 'Qbar', '!Q'], !outVal);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_FF_D: {
          const d = readInput(comp.id, ['D', 'I1', 'IN1'], false);
          const clk = readInput(comp.id, ['CLK', 'C', 'I2'], false);
          const rst = readInput(comp.id, ['R', 'RST'], false);
          if (rst) m.q = false;
          else if (clk && !m.prevClk) m.q = d;
          m.prevClk = clk;
          m.qBar = !m.q;
          outVal = applyFault(m.q);
          setOut(comp.id, ['Q', 'OUT', 'out'], outVal);
          setOut(comp.id, ['QN', 'Qn', 'Qbar', '!Q'], !outVal);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_FF_JK: {
          const j = readInput(comp.id, ['J', 'I1'], false);
          const k = readInput(comp.id, ['K', 'I3'], false);
          const clk = readInput(comp.id, ['CLK', 'C', 'I2'], false);
          const rst = readInput(comp.id, ['R', 'RST'], false);
          if (rst) {
            m.q = false;
          } else if (clk && !m.prevClk) {
            if (j && k) m.q = !m.q;
            else if (j) m.q = true;
            else if (k) m.q = false;
          }
          m.prevClk = clk;
          m.qBar = !m.q;
          outVal = applyFault(m.q);
          setOut(comp.id, ['Q', 'OUT', 'out'], outVal);
          setOut(comp.id, ['QN', 'Qn', 'Qbar', '!Q'], !outVal);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_IMPULSE_RELAY: {
          const trig = readInput(comp.id, ['IN', 'Trg', 'T', 'I1'], false);
          const s = readInput(comp.id, ['S'], false);
          const r = readInput(comp.id, ['R', 'RST'], false);
          if (r) m.q = false;
          else if (s) m.q = true;
          else if (trig && !m.prevTrig) m.q = !m.q;
          m.prevTrig = trig;
          outVal = applyFault(m.q);
          setOut(comp.id, ['OUT', 'Q', 'out'], outVal);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_WIPING_RELAY: {
          const trig = readInput(comp.id, ['IN', 'Trg', 'I1'], false);
          const pulseS = Math.max(0.01, numParam(comp, 'pulseDurationS', 1.0));
          if (trig && !m.prevTrig) {
            m.pulseActive = true;
            m.timerS = 0;
          }
          m.prevTrig = trig;
          if (m.pulseActive) {
            m.timerS += dt;
            if (m.timerS >= pulseS) {
              m.pulseActive = false;
              m.timerS = pulseS;
            }
          }
          outVal = applyFault(m.pulseActive);
          extra.timerElapsedS = m.timerS;
          setOut(comp.id, ['OUT', 'Q', 'out'], outVal);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_TON: {
          const inp = readInput(comp.id, ['IN', 'Trg', 'I1'], false);
          const delayS = Math.max(0, numParam(comp, 'delayS', 1.0));
          if (inp) {
            m.timerS = Math.min(delayS, m.timerS + dt);
            m.q = m.timerS >= delayS;
          } else {
            m.timerS = 0;
            m.q = false;
          }
          outVal = applyFault(m.q);
          extra.timerElapsedS = m.timerS;
          setOut(comp.id, ['OUT', 'Q', 'out'], outVal);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_TOF: {
          const inp = readInput(comp.id, ['IN', 'Trg', 'I1'], false);
          const rst = readInput(comp.id, ['R', 'RST'], false);
          const delayS = Math.max(0, numParam(comp, 'delayS', 1.0));
          if (rst) {
            m.q = false;
            m.timerS = 0;
          } else if (inp) {
            m.q = true;
            m.timerS = 0;
          } else if (m.q) {
            m.timerS += dt;
            if (m.timerS >= delayS) {
              m.q = false;
              m.timerS = delayS;
            }
          }
          outVal = applyFault(m.q);
          extra.timerElapsedS = m.timerS;
          setOut(comp.id, ['OUT', 'Q', 'out'], outVal);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_TON_RETENTIVE: {
          const trig = readInput(comp.id, ['IN', 'Trg', 'I1'], false);
          const rst = readInput(comp.id, ['R', 'RST'], false);
          const delayS = Math.max(0, numParam(comp, 'delayS', 1.0));
          if (rst) {
            m.pulseActive = false;
            m.q = false;
            m.timerS = 0;
          } else {
            if (trig) m.pulseActive = true;
            if (m.pulseActive) {
              m.timerS = Math.min(delayS, m.timerS + dt);
              if (m.timerS >= delayS) m.q = true;
            }
          }
          outVal = applyFault(m.q);
          extra.timerElapsedS = m.timerS;
          setOut(comp.id, ['OUT', 'Q', 'out'], outVal);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_COUNTER_UD: {
          const cnt = readInput(comp.id, ['CU', 'Cnt', 'I1'], false);
          const dirDown = readInput(comp.id, ['CD', 'Dir', 'I2'], false);
          const rst = readInput(comp.id, ['RST', 'R'], false);
          const onThresh = Math.round(numParam(comp, 'onThreshold', numParam(comp, 'presetCount', 5)));
          const offThresh = Math.round(numParam(comp, 'offThreshold', 0));
          if (rst) {
            m.count = 0;
          } else if (cnt && !m.prevClk) {
            m.count += dirDown ? -1 : 1;
            if (m.count < 0) m.count = 0;
          }
          m.prevClk = cnt;
          if (onThresh >= offThresh) {
            m.q = m.count >= onThresh;
          } else {
            m.q = m.count >= onThresh && m.count < offThresh;
          }
          outVal = applyFault(m.q);
          extra.count = m.count;
          setOut(comp.id, ['OUT', 'Q', 'out'], outVal);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_CLOCK_GEN: {
          const enConnected = hasConnectedInput(comp.id, 'En') || hasConnectedInput(comp.id, 'IN') || hasConnectedInput(comp.id, 'I1');
          const enabled = enConnected ? readInput(comp.id, ['En', 'IN', 'I1'], true) : true;
          const freqHz = Math.max(0.05, numParam(comp, 'frequencyHz', 1.0));
          const period = 1 / freqHz;
          if (enabled) {
            m.cycleS = (m.cycleS + dt) % period;
            m.q = m.cycleS < period * 0.5;
          } else {
            m.cycleS = 0;
            m.q = false;
          }
          outVal = applyFault(m.q);
          setOut(comp.id, ['OUT', 'Q', 'out'], outVal);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_ASYNC_PULSE: {
          const enConnected = hasConnectedInput(comp.id, 'En') || hasConnectedInput(comp.id, 'IN') || hasConnectedInput(comp.id, 'I1');
          const enabled = enConnected ? readInput(comp.id, ['En', 'IN', 'I1'], true) : true;
          const inv = readInput(comp.id, ['Inv', 'I2'], false);
          const tHigh = Math.max(0.01, numParam(comp, 'highDurationS', 0.5));
          const tLow = Math.max(0.01, numParam(comp, 'lowDurationS', 0.5));
          const period = tHigh + tLow;
          if (enabled) {
            m.cycleS = (m.cycleS + dt) % period;
            const rawQ = m.cycleS < tHigh;
            m.q = inv ? !rawQ : rawQ;
          } else {
            m.cycleS = 0;
            m.q = false;
          }
          outVal = applyFault(m.q);
          setOut(comp.id, ['OUT', 'Q', 'out'], outVal);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_TIME_SWITCH: {
          const onTimeS = numParam(comp, 'onTimeS', 1.0);
          const offTimeS = numParam(comp, 'offTimeS', 5.0);
          m.q = this.simTimeS >= onTimeS && this.simTimeS < offTimeS;
          outVal = applyFault(m.q);
          setOut(comp.id, ['OUT', 'Q', 'out'], outVal);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_SEVEN_SEG: {
          const b0 = readInput(comp.id, ['D0', 'A', 'I1'], false) ? 1 : 0;
          const b1 = readInput(comp.id, ['D1', 'B', 'I2'], false) ? 2 : 0;
          const b2 = readInput(comp.id, ['D2', 'C', 'I3'], false) ? 4 : 0;
          const b3 = readInput(comp.id, ['D3', 'D', 'I4'], false) ? 8 : 0;
          const digit = b0 + b1 + b2 + b3;
          const hex = digit.toString(16).toUpperCase();
          extra.displayValue = hex;
          outVal = digit > 0;
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_OUTPUT_LED: {
          outVal = readInput(comp.id, ['IN', 'I', 'I1', 'in', '1'], false);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_ELEC_OUT_BRIDGE: {
          outVal = readInput(comp.id, ['IN1', 'IN', 'I', 'I1', 'D', 'in'], false);
          electricOutPins.set(`${comp.id}.OUT1`, outVal);
          electricOutPins.set(`${comp.id}.Q`, outVal);
          electricOutPins.set(`${comp.id}.out`, outVal);
          electricOutPins.set(`${comp.id}.1`, outVal);
          break;
        }
        case COMPONENT_TYPE_IDS.DIG_LOGOBOX: {
          const pinStates: Record<string, boolean> = {};
          for (let k = 1; k <= 8; k++) {
            const v = readInput(comp.id, [`I${k}`], false);
            pinStates[`I${k}`] = v;
            // Default pass-through / internal logic mirror for Q1..Q4
            if (k <= 4) {
              pinStates[`Q${k}`] = v;
              setOut(comp.id, [`Q${k}`], v);
            }
          }
          extra.pinStates = pinStates;
          outVal = Object.values(pinStates).some(Boolean);
          break;
        }
      }

      compResults[comp.id] = {
        componentId: comp.id,
        digitalOut: outVal,
        energized: outVal,
        actuated: inputs.manualStates.get(comp.id) ?? outVal,
        faultActive,
        ...extra,
      };
    }

    // Re-run combinational pass once so downstream gates reflect updated flip-flop/timer outputs immediately
    evalCombinational();
    for (const comp of digComps) {
      const st = compResults[comp.id];
      if (!st) continue;
      if (
        comp.typeId === COMPONENT_TYPE_IDS.DIG_AND ||
        comp.typeId === COMPONENT_TYPE_IDS.DIG_OR ||
        comp.typeId === COMPONENT_TYPE_IDS.DIG_NOT ||
        comp.typeId === COMPONENT_TYPE_IDS.DIG_NAND ||
        comp.typeId === COMPONENT_TYPE_IDS.DIG_NOR ||
        comp.typeId === COMPONENT_TYPE_IDS.DIG_XOR ||
        comp.typeId === COMPONENT_TYPE_IDS.DIG_XNOR
      ) {
        const val = this.portValues.get(`${comp.id}.Q`) ?? false;
        st.digitalOut = val;
        st.energized = val;
      } else if (comp.typeId === COMPONENT_TYPE_IDS.DIG_OUTPUT_LED) {
        const val = readInput(comp.id, ['I', 'I1', 'in', '1'], false);
        st.digitalOut = val;
        st.energized = val;
      }
    }

    const wireResults: Record<string, WireRuntimeState> = {};
    for (const w of digWires) {
      const high =
        this.portValues.get(`${w.from.componentId}.${w.from.portId}`) === true ||
        this.portValues.get(`${w.to.componentId}.${w.to.portId}`) === true;
      wireResults[w.id] = {
        wireId: w.id,
        domain: w.domain,
        digitalHigh: high,
        energized: high,
        flowDirection: high ? 1 : 0,
      };
    }

    return {
      components: compResults,
      wires: wireResults,
      electricOutPins,
    };
  }
}
