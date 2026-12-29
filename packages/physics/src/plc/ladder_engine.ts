// SPDX-License-Identifier: AGPL-3.0-only
// IEC 61131-3 Ladder Diagram (LD) deterministic evaluator.

import type {
  LadderElement,
  LadderRung,
  PlcRuntimeState,
} from '../../../core/src/types.ts';

export type LadderValue = boolean | number;

export interface LadderElementRuntime {
  elementId: string;
  kind: LadderElement['kind'];
  /** Latched output state (coil / timer Q / counter Q). */
  q: boolean;
  /** Elapsed time in ms for TON/TOF/TP. */
  elapsedMs?: number;
  /** Current value for CTU/CTD. */
  cv?: number;
  /** Preset value for TON/TOF/TP (ms) or CTU/CTD (count). */
  preset?: number;
  /** Previous input state for edge detection. */
  prevIn: boolean;
}

interface EdgeState {
  prev: boolean;
}

interface TimerState {
  q: boolean;
  elapsedMs: number;
  prevIn: boolean;
  active: boolean;
}

interface CounterState {
  cv: number;
  q: boolean;
  prevIn: boolean;
}

/**
 * IEC 61131-3 Ladder Diagram evaluator.
 * Evaluates rungs composed of parallel OR branches of series AND input elements
 * feeding output coils, latches (SET/RESET), timers (TON/TOF/TP), and counters (CTU/CTD).
 */
export class LadderEngine {
  private rungs: LadderRung[] = [];
  private variables = new Map<string, LadderValue>();
  private canonicalKeys = new Map<string, string>(); // lower -> canonical
  private edgeStates = new Map<string, EdgeState>();
  private timerStates = new Map<string, TimerState>();
  private counterStates = new Map<string, CounterState>();
  private rungOutputs = new Map<string, boolean>();
  private errors: string[] = [];

  constructor(rungs: LadderRung[] = []) {
    if (rungs.length > 0) {
      this.loadRungs(rungs);
    }
  }

  /** Load ladder rungs and initialize persistent element states. */
  loadRungs(rungs: LadderRung[]): string[] {
    this.rungs = rungs;
    this.errors = [];
    this.edgeStates.clear();
    this.timerStates.clear();
    this.counterStates.clear();
    this.rungOutputs.clear();

    const seenIds = new Set<string>();
    for (const rung of rungs) {
      const allElements: LadderElement[] = [
        ...rung.branches.flat(),
        ...rung.outputs,
      ];
      for (const el of allElements) {
        if (el.id.length === 0) {
          this.errors.push(`Rung '${rung.id}': element missing id`);
          continue;
        }
        if (seenIds.has(el.id)) {
          this.errors.push(`Duplicate ladder element id '${el.id}'`);
          continue;
        }
        seenIds.add(el.id);

        switch (el.kind) {
          case 'P_TRIG':
          case 'N_TRIG':
            this.edgeStates.set(el.id, { prev: false });
            break;
          case 'TON':
          case 'TOF':
          case 'TP':
            this.timerStates.set(el.id, {
              q: false,
              elapsedMs: 0,
              prevIn: false,
              active: false,
            });
            break;
          case 'CTU':
          case 'CTD':
            this.counterStates.set(el.id, {
              cv:
                el.kind === 'CTD'
                  ? Math.trunc(el.presetCount ?? 1)
                  : 0,
              q: false,
              prevIn: false,
            });
            break;
          default:
            break;
        }
      }
    }

    return [...this.errors];
  }

  /** Reset all runtime state, clearing variables, timers, counters, and edge detectors. */
  reset(keepVariables = false): void {
    if (!keepVariables) {
      this.variables.clear();
      this.canonicalKeys.clear();
    }
    this.edgeStates.clear();
    this.timerStates.clear();
    this.counterStates.clear();
    this.rungOutputs.clear();

    for (const rung of this.rungs) {
      for (const el of rung.branches.flat()) {
        if (el.kind === 'P_TRIG' || el.kind === 'N_TRIG') {
          this.edgeStates.set(el.id, { prev: false });
        }
      }
      for (const el of rung.outputs) {
        if (el.kind === 'TON' || el.kind === 'TOF' || el.kind === 'TP') {
          this.timerStates.set(el.id, {
            q: false,
            elapsedMs: 0,
            prevIn: false,
            active: false,
          });
        } else if (el.kind === 'CTU' || el.kind === 'CTD') {
          this.counterStates.set(el.id, {
            cv:
              el.kind === 'CTD'
                ? Math.trunc(el.presetCount ?? 1)
                : 0,
            q: false,
            prevIn: false,
          });
        }
      }
    }
  }

  /** Manually reset a specific counter element (CTU/CTD) back to its initial value. */
  resetCounter(elementId: string): void {
    const st = this.counterStates.get(elementId);
    if (!st) return;
    const el = this.findOutputElement(elementId);
    if (!el) return;
    if (el.kind === 'CTD') {
      st.cv = Math.trunc(el.presetCount ?? 1);
    } else {
      st.cv = 0;
    }
    st.q = false;
    st.prevIn = false;
    this.writeVariable(el.variable, false);
  }

  /** Set or override an input value in the PLC variable table. */
  setInput(name: string, value: LadderValue): void {
    this.writeVariable(name, value);
  }

  /**
   * Evaluate all ladder rungs for one deterministic PLC scan.
   * @param dtMs elapsed time in milliseconds since previous scan.
   * @param inputs optional input values applied before rung evaluation.
   */
  scan(dtMs = 10, inputs?: Record<string, LadderValue>): PlcRuntimeState {
    const safeDt = Number.isFinite(dtMs) && dtMs >= 0 ? dtMs : 0;

    if (inputs) {
      for (const [name, value] of Object.entries(inputs)) {
        this.writeVariable(name, value);
      }
    }

    // Evaluate rungs in document order; outputs written by earlier rungs
    // are immediately visible to subsequent rungs during the same scan.
    for (const rung of this.rungs) {
      const rungPower = this.evaluateRungInput(rung);
      this.rungOutputs.set(rung.id, rungPower);
      this.applyOutputs(rungPower, rung.outputs, safeDt);
    }

    const varsObj: Record<string, boolean | number> = {};
    for (const [k, v] of this.variables.entries()) {
      varsObj[k] = v;
    }

    return {
      variables: varsObj,
      scanTimeMs: dtMs,
      errors: [...this.errors],
    };
  }

  /** Read a variable value case-insensitively. */
  getVariable(name: string): LadderValue | undefined {
    const canonical = this.canonicalKeys.get(name.toLowerCase()) ?? name;
    return this.variables.get(canonical);
  }

  /** Snapshot of all current variables. */
  getVariables(): Record<string, boolean | number> {
    const out: Record<string, boolean | number> = {};
    for (const [k, v] of this.variables.entries()) {
      out[k] = v;
    }
    return out;
  }

  /** Whether the rung evaluated true (energized) on the last scan. */
  getRungPower(rungId: string): boolean {
    return this.rungOutputs.get(rungId) ?? false;
  }

  /** Inspect runtime state of a timer, counter, or edge element by id. */
  getElementRuntime(elementId: string): LadderElementRuntime | undefined {
    const edge = this.edgeStates.get(elementId);
    if (edge) {
      return {
        elementId,
        kind: this.findOutputOrInputElement(elementId)?.kind ?? 'P_TRIG',
        q: false,
        prevIn: edge.prev,
      };
    }
    const timer = this.timerStates.get(elementId);
    if (timer) {
      const el = this.findOutputElement(elementId);
      return {
        elementId,
        kind: el?.kind ?? 'TON',
        q: timer.q,
        elapsedMs: timer.elapsedMs,
        preset: el?.presetMs ?? 0,
        prevIn: timer.prevIn,
      };
    }
    const counter = this.counterStates.get(elementId);
    if (counter) {
      const el = this.findOutputElement(elementId);
      return {
        elementId,
        kind: el?.kind ?? 'CTU',
        q: counter.q,
        cv: counter.cv,
        preset: el?.presetCount ?? 0,
        prevIn: counter.prevIn,
      };
    }
    return undefined;
  }

  // -------------------------------------------------------------------------
  // Internal Evaluation
  // -------------------------------------------------------------------------

  private evaluateRungInput(rung: LadderRung): boolean {
    if (rung.branches.length === 0) {
      return false;
    }
    let anyBranchTrue = false;
    for (const branch of rung.branches) {
      let branchTrue = branch.length > 0;
      for (const el of branch) {
        // Always evaluate every element in the branch so edge detectors update state.
        const cond = this.evaluateContact(el);
        if (!cond) {
          branchTrue = false;
        }
      }
      if (branchTrue) {
        anyBranchTrue = true;
      }
    }
    return anyBranchTrue;
  }

  private evaluateContact(el: LadderElement): boolean {
    switch (el.kind) {
      case 'NO':
        return this.readBool(el.variable);

      case 'NC':
        return !this.readBool(el.variable);

      case 'P_TRIG': {
        const curr = this.readBool(el.variable);
        const state = this.getOrCreateEdgeState(el.id);
        const rising = curr && !state.prev;
        state.prev = curr;
        return rising;
      }

      case 'N_TRIG': {
        const curr = this.readBool(el.variable);
        const state = this.getOrCreateEdgeState(el.id);
        const falling = !curr && state.prev;
        state.prev = curr;
        return falling;
      }

      case 'CMP_GT': {
        const val = this.readNumber(el.variable);
        return val > (el.compareValue ?? 0);
      }

      case 'CMP_LT': {
        const val = this.readNumber(el.variable);
        return val < (el.compareValue ?? 0);
      }

      case 'CMP_EQ': {
        const val = this.readNumber(el.variable);
        return val === (el.compareValue ?? 0);
      }

      default:
        return false;
    }
  }

  private applyOutputs(
    rungPower: boolean,
    outputs: LadderElement[],
    dtMs: number,
  ): void {
    for (const out of outputs) {
      switch (out.kind) {
        case 'COIL':
          this.writeVariable(out.variable, rungPower);
          break;

        case 'SET_COIL':
          if (rungPower) {
            this.writeVariable(out.variable, true);
          }
          break;

        case 'RESET_COIL':
          if (rungPower) {
            this.writeVariable(out.variable, false);
          }
          break;

        case 'TON':
          this.executeTon(out, rungPower, dtMs);
          break;

        case 'TOF':
          this.executeTof(out, rungPower, dtMs);
          break;

        case 'TP':
          this.executeTp(out, rungPower, dtMs);
          break;

        case 'CTU':
          this.executeCtu(out, rungPower);
          break;

        case 'CTD':
          this.executeCtd(out, rungPower);
          break;

        default:
          break;
      }
    }
  }

  private executeTon(el: LadderElement, input: boolean, dtMs: number): void {
    const st = this.getOrCreateTimerState(el.id);
    const ptMs = Math.max(0, el.presetMs ?? 0);

    if (!input) {
      st.q = false;
      st.elapsedMs = 0;
      st.prevIn = false;
      st.active = false;
    } else if (!st.prevIn) {
      st.active = true;
      st.elapsedMs = 0;
      st.prevIn = true;
      if (ptMs <= 0) {
        st.q = true;
        st.elapsedMs = 0;
      } else {
        st.q = false;
      }
    } else if (st.active) {
      st.elapsedMs += dtMs;
      if (st.elapsedMs >= ptMs) {
        st.elapsedMs = ptMs;
        st.q = true;
      } else {
        st.q = false;
      }
    }

    this.writeVariable(el.variable, st.q);
  }

  private executeTof(el: LadderElement, input: boolean, dtMs: number): void {
    const st = this.getOrCreateTimerState(el.id);
    const ptMs = Math.max(0, el.presetMs ?? 0);

    if (input) {
      st.q = true;
      st.elapsedMs = 0;
      st.prevIn = true;
      st.active = false;
    } else if (st.prevIn) {
      st.prevIn = false;
      st.elapsedMs = 0;
      if (ptMs <= 0) {
        st.q = false;
        st.active = false;
      } else {
        st.q = true;
        st.active = true;
      }
    } else if (st.active) {
      st.elapsedMs += dtMs;
      if (st.elapsedMs >= ptMs) {
        st.q = false;
        st.elapsedMs = 0;
        st.active = false;
      } else {
        st.q = true;
      }
    } else {
      st.q = false;
      st.elapsedMs = 0;
    }

    this.writeVariable(el.variable, st.q);
  }

  private executeTp(el: LadderElement, input: boolean, dtMs: number): void {
    const st = this.getOrCreateTimerState(el.id);
    const ptMs = Math.max(0, el.presetMs ?? 0);

    if (!st.active) {
      if (input && !st.prevIn) {
        if (ptMs <= 0) {
          st.q = false;
          st.elapsedMs = 0;
          st.active = false;
        } else {
          st.active = true;
          st.elapsedMs = 0;
          st.q = true;
        }
      } else {
        st.q = false;
        st.elapsedMs = 0;
      }
      st.prevIn = input;
    } else {
      st.elapsedMs += dtMs;
      if (st.elapsedMs >= ptMs) {
        st.q = false;
        st.elapsedMs = 0;
        st.active = false;
      } else {
        st.q = true;
      }
      st.prevIn = input;
    }

    this.writeVariable(el.variable, st.q);
  }

  private executeCtu(el: LadderElement, input: boolean): void {
    const st = this.getOrCreateCounterState(el.id, 0);
    const pv = Math.trunc(el.presetCount ?? 1);

    if (input && !st.prevIn) {
      st.cv += 1;
    }
    st.prevIn = input;
    st.q = st.cv >= pv;
    this.writeVariable(el.variable, st.q);
  }

  private executeCtd(el: LadderElement, input: boolean): void {
    const pv = Math.trunc(el.presetCount ?? 1);
    const st = this.getOrCreateCounterState(el.id, pv);

    if (input && !st.prevIn) {
      st.cv -= 1;
    }
    st.prevIn = input;
    st.q = st.cv <= 0;
    this.writeVariable(el.variable, st.q);
  }

  private getOrCreateEdgeState(id: string): EdgeState {
    let st = this.edgeStates.get(id);
    if (!st) {
      st = { prev: false };
      this.edgeStates.set(id, st);
    }
    return st;
  }

  private getOrCreateTimerState(id: string): TimerState {
    let st = this.timerStates.get(id);
    if (!st) {
      st = { q: false, elapsedMs: 0, prevIn: false, active: false };
      this.timerStates.set(id, st);
    }
    return st;
  }

  private getOrCreateCounterState(id: string, initialCv: number): CounterState {
    let st = this.counterStates.get(id);
    if (!st) {
      st = { cv: initialCv, q: false, prevIn: false };
      this.counterStates.set(id, st);
    }
    return st;
  }

  private readValue(name: string): LadderValue | undefined {
    const canonical = this.canonicalKeys.get(name.toLowerCase()) ?? name;
    return this.variables.get(canonical);
  }

  private readBool(name: string): boolean {
    const v = this.readValue(name);
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
    return false;
  }

  private readNumber(name: string): number {
    const v = this.readValue(name);
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return 0;
  }

  private writeVariable(name: string, value: LadderValue): void {
    const key = name.toLowerCase();
    let canonical = this.canonicalKeys.get(key);
    if (canonical === undefined) {
      canonical = name;
      this.canonicalKeys.set(key, canonical);
    }
    this.variables.set(canonical, value);
  }

  private findOutputElement(elementId: string): LadderElement | undefined {
    for (const rung of this.rungs) {
      for (const out of rung.outputs) {
        if (out.id === elementId) return out;
      }
    }
    return undefined;
  }

  private findOutputOrInputElement(
    elementId: string,
  ): LadderElement | undefined {
    for (const rung of this.rungs) {
      for (const branch of rung.branches) {
        for (const el of branch) {
          if (el.id === elementId) return el;
        }
      }
    }
    return this.findOutputElement(elementId);
  }
}
