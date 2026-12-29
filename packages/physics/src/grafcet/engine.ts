// SPDX-License-Identifier: AGPL-3.0-only
// Complete IEC/DIN EN 60848 GRAFCET runtime engine (GrafEdit, GrafView, GrafControl).

import type {
  CircuitPage,
  ComponentInstance,
  GrafcetRuntimeState,
  GrafcetSettings,
} from '../../../core/src/types.ts';
import { COMPONENT_TYPE_IDS } from '../../../core/src/typeIds.ts';
import {
  evaluateGrafcetAssignment,
  evaluateGrafcetBoolean,
  type GrafcetEvalContext,
  type GrafcetTimeState,
  type GrafcetValue,
} from './expression.ts';

export interface GrafcetStepOutput {
  outputs: Record<string, GrafcetValue>;
  runtimeState: GrafcetRuntimeState;
  /** Component ID -> live step status for schematic rendering. */
  stepStates: Record<string, { active: boolean; timeS: number }>;
  pauseRequested: boolean;
}

interface ParsedStep {
  componentId: string;
  name: string;
  stepType: 'normal' | 'initial' | 'enclosing' | 'macro';
  subGrafcet: string;
  enclosedSubGrafcet: string;
  x: number;
  y: number;
}

interface ParsedTransition {
  componentId: string;
  name: string;
  condition: string;
  subGrafcet: string;
  precedingStepIds: string[];
  succeedingStepIds: string[];
  transitionActionIds: string[];
}

interface ParsedAction {
  componentId: string;
  attachedStepId?: string;
  attachedTransitionId?: string;
  /**
   * 0/'continuous' | 1/'conditional' | 2/'stored_activation' | 3/'stored_deactivation' |
   * 4/'stored_event' | 5/'transition_action' | 6/'forcing'
   */
  actionType: 'continuous' | 'conditional' | 'stored_activation' | 'stored_deactivation' | 'stored_event' | 'transition_action' | 'forcing';
  qualifier: '' | 'N' | 'S' | 'R' | 'D' | 'L';
  qualifierTimeS: number;
  variable: string;
  condition: string;
  allocation: string;
  targetSubGrafcet: string;
  forcingSteps: string;
  monitoringCondition: string;
  toleranceTimeS: number;
  pauseOnFalse: boolean;
}

function strParam(comp: ComponentInstance, key: string, fallback = ''): string {
  const v = comp.params[key];
  return v === undefined || v === null ? fallback : String(v);
}

function numParam(comp: ComponentInstance, key: string, fallback = 0): number {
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

function normalizeActionType(raw: string | number | boolean | undefined): ParsedAction['actionType'] {
  if (raw === 0 || raw === '0' || raw === 'continuous') return 'continuous';
  if (raw === 1 || raw === '1' || raw === 'conditional') return 'conditional';
  if (raw === 2 || raw === '2' || raw === 'stored_activation' || raw === 'activation') return 'stored_activation';
  if (raw === 3 || raw === '3' || raw === 'stored_deactivation' || raw === 'deactivation') return 'stored_deactivation';
  if (raw === 4 || raw === '4' || raw === 'stored_event' || raw === 'event') return 'stored_event';
  if (raw === 5 || raw === '5' || raw === 'transition_action' || raw === 'transition') return 'transition_action';
  if (raw === 6 || raw === '6' || raw === 'forcing' || raw === 'compulsory') return 'forcing';
  return 'continuous';
}

function isInputPort(portId: string): boolean {
  const p = portId.toLowerCase();
  return p.includes('in') || p === 'top' || p === '1' || p === 'gc_s_in' || p === 'gc_t_in';
}

function isOutputPort(portId: string): boolean {
  const p = portId.toLowerCase();
  return p.includes('out') || p === 'bottom' || p === '2' || p === 'gc_s_out' || p === 'gc_t_out';
}

function isActionPort(portId: string): boolean {
  const p = portId.toLowerCase();
  return p.includes('act') || p.includes('_a') || p === 'link' || p === 'right' || p === 'left' || p === '3' || p.includes('s2') || p.includes('s3');
}

function normalizeSubName(name: string): string {
  return name.trim().replace(/^G(?=\d)/i, '');
}

function formatAllocationExpr(variable: string, allocation: string): string {
  const cleanAlloc = allocation.trim();
  if (!cleanAlloc || cleanAlloc.startsWith('//')) return '';
  if (cleanAlloc.includes(':=')) return cleanAlloc;
  if (variable) return `${variable} := ${cleanAlloc}`;
  return cleanAlloc;
}

export class GrafcetEngine {
  private readonly page: CircuitPage;
  private readonly settings: GrafcetSettings;

  private steps = new Map<string, ParsedStep>();
  private stepsByName = new Map<string, ParsedStep>();
  private transitions: ParsedTransition[] = [];
  private actions: ParsedAction[] = [];

  private activeSteps = new Set<string>(); // keyed by componentId
  private stepTimers = new Map<string, number>(); // keyed by componentId
  private storedVars: Record<string, GrafcetValue> = {};
  private latchedQualifierOutputs = new Set<string>();
  private edgeState = new Map<string, boolean>();
  private timeState = new Map<string, GrafcetTimeState>();
  private eventPrevStates = new Map<string, boolean>();
  private monitorFailTimers = new Map<string, number>();
  private monitoringViolations: Array<{ actionId: string; variable: string; message: string; timeS: number }> = [];
  private simTimeS = 0;

  constructor(page: CircuitPage, settings: GrafcetSettings = { mode: 'control', pauseOnMonitorFailure: false }) {
    this.page = page;
    this.settings = settings;
    this.compileTopology();
    this.reset();
  }

  private compileTopology(): void {
    this.steps.clear();
    this.stepsByName.clear();
    this.transitions = [];
    this.actions = [];

    const compById = new Map<string, ComponentInstance>();
    for (const c of this.page.components) {
      compById.set(c.id, c);
    }

    // Collect partial GRAFCET enclosures (bounding boxes) to infer step subGrafcet membership
    const subBoxes = this.page.components
      .filter((c) => c.typeId === COMPONENT_TYPE_IDS.GRAFCET_SUBGRAFCET)
      .map((c) => ({
        name: normalizeSubName(strParam(c, 'name', strParam(c, 'subName', c.designation))),
        x1: c.x,
        y1: c.y,
        x2: c.x + c.width,
        y2: c.y + c.height,
      }));

    const inferSubGrafcet = (comp: ComponentInstance): string => {
      const explicit = normalizeSubName(strParam(comp, 'subGrafcet', strParam(comp, 'partialGrafcet', '')));
      if (explicit) return explicit;
      const cx = comp.x + comp.width / 2;
      const cy = comp.y + comp.height / 2;
      for (const box of subBoxes) {
        if (cx >= box.x1 && cx <= box.x2 && cy >= box.y1 && cy <= box.y2) {
          return box.name;
        }
      }
      return '';
    };

    // 1. Parse steps
    for (const c of this.page.components) {
      if (c.typeId !== COMPONENT_TYPE_IDS.GRAFCET_STEP) continue;
      const flagsStr = strParam(c, 'flags', '').toLowerCase();
      const isInitFlag = boolParam(c, 'isInitial', boolParam(c, 'initial', false)) || /\binitial\b/.test(flagsStr);
      const rawType = strParam(c, 'stepType', isInitFlag ? 'initial' : /\benclosing\b/.test(flagsStr) ? 'enclosing' : /\bmacro\b/.test(flagsStr) ? 'macro' : 'normal').toLowerCase();
      const stepType: ParsedStep['stepType'] =
        rawType === 'initial' || rawType === 'init' || rawType === '1' || isInitFlag
          ? 'initial'
          : rawType === 'enclosing'
            ? 'enclosing'
            : rawType === 'macro'
              ? 'macro'
              : 'normal';
      const stepNum = c.params.stepNumber !== undefined ? String(c.params.stepNumber) : '';
      const rawName = strParam(c, 'name', strParam(c, 'stepName', '')).trim();
      const name = rawName || stepNum || c.designation || c.id;
      const step: ParsedStep = {
        componentId: c.id,
        name,
        stepType,
        subGrafcet: inferSubGrafcet(c),
        enclosedSubGrafcet: normalizeSubName(strParam(c, 'enclosedSubGrafcet', '')),
        x: c.x,
        y: c.y,
      };
      this.steps.set(c.id, step);
      this.stepsByName.set(name, step);
      if (step.subGrafcet) {
        this.stepsByName.set(`${step.subGrafcet}.${name}`, step);
        this.stepsByName.set(`G${step.subGrafcet}.${name}`, step);
      }
      if (c.designation && !this.stepsByName.has(c.designation)) {
        this.stepsByName.set(c.designation, step);
      }
    }

    // Build wire adjacency graph for GRAFCET connections (including sync_bar pass-through!)
    const adj = new Map<string, Array<{ targetId: string; fromPort: string; toPort: string }>>();
    const addEdge = (a: string, pA: string, b: string, pB: string): void => {
      const list = adj.get(a) ?? [];
      list.push({ targetId: b, fromPort: pA, toPort: pB });
      adj.set(a, list);
    };

    for (const w of this.page.wires) {
      const cA = compById.get(w.from.componentId);
      const cB = compById.get(w.to.componentId);
      if (!cA || !cB) continue;
      if (!cA.typeId.startsWith('grafcet.') && !cB.typeId.startsWith('grafcet.')) continue;
      addEdge(cA.id, w.from.portId, cB.id, w.to.portId);
      addEdge(cB.id, w.to.portId, cA.id, w.from.portId);
    }

    // Helper: BFS from a transition input/output side through sync_bar nodes to find all connected steps
    const traceConnectedSteps = (startId: string, side: 'pre' | 'post'): string[] => {
      const found = new Set<string>();
      const visited = new Set<string>([startId]);
      const queue: Array<{ id: string; enteredViaSync: boolean }> = [];

      for (const edge of adj.get(startId) ?? []) {
        const matchSide = side === 'pre' ? isInputPort(edge.fromPort) : isOutputPort(edge.fromPort);
        if (!matchSide) continue;
        const peer = compById.get(edge.targetId);
        if (!peer) continue;
        if (peer.typeId === COMPONENT_TYPE_IDS.GRAFCET_STEP) {
          // Ensure proper direction: pre-step connects from its output or any non-action port; post-step connects to its input
          if (!isActionPort(edge.toPort)) {
            found.add(peer.id);
          }
        } else if (peer.typeId === COMPONENT_TYPE_IDS.GRAFCET_SYNC_BAR) {
          if (!visited.has(peer.id)) {
            visited.add(peer.id);
            queue.push({ id: peer.id, enteredViaSync: true });
          }
        }
      }

      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const edge of adj.get(cur.id) ?? []) {
          if (visited.has(edge.targetId)) continue;
          const peer = compById.get(edge.targetId);
          if (!peer) continue;
          if (peer.typeId === COMPONENT_TYPE_IDS.GRAFCET_STEP) {
            // For pre side, we want steps feeding INTO the sync bar (step.out -> sync.in)
            // For post side, we want steps fed BY the sync bar (sync.out -> step.in)
            const validDir = side === 'pre' ? isOutputPort(edge.toPort) : isInputPort(edge.toPort);
            if (validDir || !isActionPort(edge.toPort)) {
              found.add(peer.id);
            }
          } else if (peer.typeId === COMPONENT_TYPE_IDS.GRAFCET_SYNC_BAR) {
            visited.add(peer.id);
            queue.push({ id: peer.id, enteredViaSync: true });
          }
        }
      }
      return Array.from(found);
    };

    // 2. Parse actions & find which step (or transition) owns each action (chained actions supported!)
    const actionOwnerMap = new Map<string, { stepId?: string; transitionId?: string }>();
    const actionComps = this.page.components.filter((c) => c.typeId === COMPONENT_TYPE_IDS.GRAFCET_ACTION);

    for (const act of actionComps) {
      // BFS across chained actions via action ports until hitting a Step or Transition
      const visited = new Set<string>([act.id]);
      const q: string[] = [act.id];
      let ownerStepId: string | undefined = act.links?.stepId;
      let ownerTransId: string | undefined = act.links?.transitionId;

      while (q.length > 0 && !ownerStepId && !ownerTransId) {
        const curId = q.shift()!;
        for (const edge of adj.get(curId) ?? []) {
          if (visited.has(edge.targetId)) continue;
          const peer = compById.get(edge.targetId);
          if (!peer) continue;
          if (peer.typeId === COMPONENT_TYPE_IDS.GRAFCET_STEP) {
            ownerStepId = peer.id;
            break;
          }
          if (peer.typeId === COMPONENT_TYPE_IDS.GRAFCET_TRANSITION) {
            ownerTransId = peer.id;
            break;
          }
          if (peer.typeId === COMPONENT_TYPE_IDS.GRAFCET_ACTION) {
            visited.add(peer.id);
            q.push(peer.id);
          }
        }
      }
      actionOwnerMap.set(act.id, { stepId: ownerStepId, transitionId: ownerTransId });

      const rawQual = strParam(act, 'qualifier', '').trim().toUpperCase();
      const qualifier: ParsedAction['qualifier'] =
        rawQual === 'N' || rawQual === 'S' || rawQual === 'R' || rawQual === 'D' || rawQual === 'L' ? rawQual : '';

      const actionType = ownerTransId && act.params.actionType === undefined
        ? 'transition_action'
        : normalizeActionType(act.params.actionType);

      const rawActionCode = strParam(act, 'actionCode', '').trim();
      const rawAlloc = strParam(act, 'allocation', '').trim();
      const effectiveAlloc = rawAlloc || (rawActionCode && !rawActionCode.startsWith('//') ? rawActionCode : '');
      const varName = strParam(act, 'var', strParam(act, 'variable', '')).trim();

      this.actions.push({
        componentId: act.id,
        attachedStepId: ownerStepId,
        attachedTransitionId: ownerTransId,
        actionType,
        qualifier,
        qualifierTimeS: numParam(act, 'qualifierTimeS', numParam(act, 'delayS', 0)),
        variable: varName,
        condition: strParam(act, 'condition', '').trim(),
        allocation: effectiveAlloc,
        targetSubGrafcet: normalizeSubName(strParam(act, 'sub-grafcet', strParam(act, 'subGrafcet', ''))),
        forcingSteps: strParam(act, 'steps', strParam(act, 'forcingSteps', '')).trim(),
        monitoringCondition: strParam(act, 'monitoringCondition', '').trim(),
        toleranceTimeS: numParam(act, 'toleranceTime', numParam(act, 'toleranceTimeS', 0)),
        pauseOnFalse: boolParam(act, 'pause_on_false', boolParam(act, 'pauseOnFalse', false)),
      });
    }

    // 3. Parse transitions
    for (const c of this.page.components) {
      if (c.typeId !== COMPONENT_TYPE_IDS.GRAFCET_TRANSITION) continue;
      const pre = traceConnectedSteps(c.id, 'pre');
      const post = traceConnectedSteps(c.id, 'post');
      const transActs = this.actions.filter((a) => a.attachedTransitionId === c.id).map((a) => a.componentId);
      this.transitions.push({
        componentId: c.id,
        name: strParam(c, 'name', c.designation),
        condition: strParam(c, 'condition', '1').trim() || '1',
        subGrafcet: inferSubGrafcet(c),
        precedingStepIds: pre,
        succeedingStepIds: post,
        transitionActionIds: transActs,
      });
    }
  }

  reset(): void {
    this.activeSteps.clear();
    this.stepTimers.clear();
    this.storedVars = {};
    this.latchedQualifierOutputs.clear();
    this.edgeState.clear();
    this.timeState.clear();
    this.eventPrevStates.clear();
    this.monitorFailTimers.clear();
    this.monitoringViolations = [];
    this.simTimeS = 0;

    // Activate all initial steps
    for (const step of this.steps.values()) {
      if (step.stepType === 'initial') {
        this.activateStep(step.componentId);
      }
    }
  }

  private activateStep(stepId: string): void {
    if (!this.activeSteps.has(stepId)) {
      this.activeSteps.add(stepId);
      this.stepTimers.set(stepId, 0);
      const step = this.steps.get(stepId);
      if (step?.stepType === 'enclosing' && step.enclosedSubGrafcet) {
        // Activate initial steps of enclosed sub-GRAFCET
        for (const child of this.steps.values()) {
          if (child.subGrafcet === step.enclosedSubGrafcet && child.stepType === 'initial') {
            this.activateStep(child.componentId);
          }
        }
      }
    }
  }

  private deactivateStep(stepId: string): void {
    if (this.activeSteps.has(stepId)) {
      this.activeSteps.delete(stepId);
      const step = this.steps.get(stepId);
      if (step?.stepType === 'enclosing' && step.enclosedSubGrafcet) {
        // Deactivate all steps inside enclosed sub-GRAFCET
        for (const child of this.steps.values()) {
          if (child.subGrafcet === step.enclosedSubGrafcet) {
            this.deactivateStep(child.componentId);
          }
        }
      }
    }
  }

  private resolveStepByKey(stepKey: string): ParsedStep | undefined {
    const trimmed = stepKey.trim();
    if (trimmed.includes('.')) {
      const dot = trimmed.lastIndexOf('.');
      const subPart = normalizeSubName(trimmed.slice(0, dot));
      const numPart = trimmed.slice(dot + 1).replace(/^[xX]_?/, '');
      const qualified = this.stepsByName.get(`${subPart}.${numPart}`);
      if (qualified) return qualified;
      const byNum = this.stepsByName.get(numPart);
      if (byNum) return byNum;
    }
    const clean = trimmed.replace(/^[xX]_?/, '');
    return this.stepsByName.get(clean) ?? this.stepsByName.get(trimmed) ?? this.steps.get(trimmed);
  }

  private isStepActiveByKey(stepKey: string): boolean | undefined {
    const found = this.resolveStepByKey(stepKey);
    return found ? this.activeSteps.has(found.componentId) : undefined;
  }

  private getStepTimeByKey(stepKey: string): number | undefined {
    const found = this.resolveStepByKey(stepKey);
    if (!found) return undefined;
    return this.activeSteps.has(found.componentId) ? (this.stepTimers.get(found.componentId) ?? 0) : 0;
  }

  private buildEvalContext(
    dt: number,
    externalInputs: Record<string, GrafcetValue>,
    derivedVars: Record<string, GrafcetValue>,
    scopeKey: string,
    edgePrev: Map<string, boolean>
  ): GrafcetEvalContext {
    return {
      stepActive: (k) => this.isStepActiveByKey(k),
      stepTimeS: (k) => this.getStepTimeByKey(k),
      variables: derivedVars,
      inputs: externalInputs,
      dtS: dt,
      nowS: this.simTimeS,
      scopeKey,
      edgeState: this.edgeState,
      edgePrev,
      timeState: this.timeState,
    };
  }

  private computeForcingOrders(): Map<string, { spec: string; sourceSubGrafcet: string }> {
    const forced = new Map<string, { spec: string; sourceSubGrafcet: string }>();
    for (const act of this.actions) {
      if (act.actionType !== 'forcing' || !act.attachedStepId || !act.targetSubGrafcet) continue;
      if (!this.activeSteps.has(act.attachedStepId)) continue;
      const srcStep = this.steps.get(act.attachedStepId);
      forced.set(act.targetSubGrafcet, {
        spec: act.forcingSteps.trim(),
        sourceSubGrafcet: srcStep?.subGrafcet ?? '',
      });
    }
    return forced;
  }

  private applyForcingOrders(forced: Map<string, { spec: string }>): Set<string> {
    const newlyActivated = new Set<string>();
    for (const [subName, order] of forced) {
      const raw = order.spec.replace(/^\{|\}$/g, '').trim();
      const targetSteps = Array.from(this.steps.values()).filter((s) => s.subGrafcet === subName);
      if (raw === '*') {
        // Freeze current situation of target partial GRAFCET (no changes allowed)
        continue;
      }
      if (raw === '') {
        // Empty situation: deactivate all steps in target partial GRAFCET
        for (const s of targetSteps) this.deactivateStep(s.componentId);
      } else if (raw.toUpperCase() === 'INIT') {
        // Force initial situation
        for (const s of targetSteps) {
          if (s.stepType === 'initial') {
            if (!this.activeSteps.has(s.componentId)) newlyActivated.add(s.componentId);
            this.activateStep(s.componentId);
          } else {
            this.deactivateStep(s.componentId);
          }
        }
      } else {
        // Explicit list of step names e.g. "1, 2" or "10"
        const wanted = new Set(raw.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean));
        for (const s of targetSteps) {
          if (wanted.has(s.name) || wanted.has(s.componentId)) {
            if (!this.activeSteps.has(s.componentId)) newlyActivated.add(s.componentId);
            this.activateStep(s.componentId);
          } else {
            this.deactivateStep(s.componentId);
          }
        }
      }
    }
    return newlyActivated;
  }

  private computeCombinedOutputs(
    dt: number,
    externalInputs: Record<string, GrafcetValue>,
    edgePrev: Map<string, boolean>
  ): Record<string, GrafcetValue> {
    const combined: Record<string, GrafcetValue> = { ...this.storedVars };

    // Latched IEC 'S' qualifier variables remain true until 'R'
    for (const v of this.latchedQualifierOutputs) {
      combined[v] = true;
    }

    // Two small passes so conditional actions referencing continuous/conditional helper vars (e.g. Init_Pos) resolve cleanly
    for (let pass = 0; pass < 2; pass++) {
      for (const act of this.actions) {
        if (!act.attachedStepId || !this.activeSteps.has(act.attachedStepId)) continue;
        const stepT = this.stepTimers.get(act.attachedStepId) ?? 0;

        // Execute multi-statement continuous actionCode (e.g. "ClampExt := TRUE; LiftExt := FALSE;" or "IF X1 THEN Done := TRUE; END_IF;")
        if (!act.variable && act.allocation && (act.actionType === 'continuous' || act.actionType === 'conditional')) {
          let codeText = act.allocation.trim();
          const ifMatch = /^if\s+(.+?)\s+then\s+([\s\S]+?)\s+end_if\s*;?$/i.exec(codeText);
          if (ifMatch) {
            const condCtx = this.buildEvalContext(0, externalInputs, combined, `codecond:${act.componentId}`, edgePrev);
            if (!evaluateGrafcetBoolean(ifMatch[1]!, condCtx)) continue;
            codeText = ifMatch[2]!;
          }
          const stmts = codeText.split(';').map((s) => s.trim()).filter(Boolean);
          for (const stmt of stmts) {
            if (!stmt.includes(':=')) continue;
            const ctx = this.buildEvalContext(0, externalInputs, combined, `code:${act.componentId}`, edgePrev);
            const res = evaluateGrafcetAssignment(stmt, ctx);
            if (res.ok && res.target !== undefined && res.value !== undefined) {
              combined[res.target] = res.value;
            }
          }
          continue;
        }
        if (!act.variable) continue;

        if (act.actionType === 'continuous') {
          let active = true;
          if (act.qualifier === 'D') active = stepT >= act.qualifierTimeS;
          else if (act.qualifier === 'L') active = stepT < act.qualifierTimeS;
          else if (act.qualifier === 'S') {
            this.latchedQualifierOutputs.add(act.variable);
            active = true;
          } else if (act.qualifier === 'R') {
            this.latchedQualifierOutputs.delete(act.variable);
            combined[act.variable] = false;
            continue;
          }
          if (active) combined[act.variable] = true;
        } else if (act.actionType === 'conditional') {
          const ctx = this.buildEvalContext(pass === 0 ? dt : 0, externalInputs, combined, `act:${act.componentId}`, edgePrev);
          const condOk = act.condition ? evaluateGrafcetBoolean(act.condition, ctx) : true;
          if (condOk) combined[act.variable] = true;
        }
      }
    }
    return combined;
  }

  private executeStoredActionsForSteps(
    stepIds: Iterable<string>,
    kind: 'stored_activation' | 'stored_deactivation',
    externalInputs: Record<string, GrafcetValue>,
    derivedVars: Record<string, GrafcetValue>,
    edgePrev: Map<string, boolean>
  ): void {
    const idSet = new Set(stepIds);
    for (const act of this.actions) {
      if (act.actionType !== kind || !act.attachedStepId || !idSet.has(act.attachedStepId)) continue;
      const expr = formatAllocationExpr(act.variable, act.allocation);
      if (!expr) continue;
      const ctx = this.buildEvalContext(0, externalInputs, this.storedVars, `alloc:${act.componentId}`, edgePrev);
      // Allow RHS to read derived vars too
      const mergedVars: Record<string, GrafcetValue> = { ...derivedVars, ...this.storedVars };
      ctx.variables = mergedVars;
      const res = evaluateGrafcetAssignment(expr, ctx);
      if (res.ok && res.target !== undefined && res.value !== undefined) {
        this.storedVars[res.target] = res.value;
        derivedVars[res.target] = res.value;
      }
    }
  }

  step(dt: number, externalInputs: Record<string, GrafcetValue> = {}): GrafcetStepOutput {
    this.simTimeS += dt;
    let pauseRequested = false;

    if (this.steps.size === 0 || this.settings.mode === 'edit') {
      return this.buildOutput({}, false);
    }

    // Snapshot edges BEFORE this scan so RE/FE fire cleanly across micro-steps
    const edgePrev = new Map<string, boolean>(this.edgeState);

    // 1. Advance active step timers
    for (const sid of this.activeSteps) {
      this.stepTimers.set(sid, (this.stepTimers.get(sid) ?? 0) + dt);
    }

    // 2. Apply active forcing orders before transition evaluation
    let forcedMap = this.computeForcingOrders();
    const forceActivated = this.applyForcingOrders(forcedMap);
    let currentVars = this.computeCombinedOutputs(dt, externalInputs, edgePrev);
    if (forceActivated.size > 0) {
      this.executeStoredActionsForSteps(forceActivated, 'stored_activation', externalInputs, currentVars, edgePrev);
    }

    // 3. Fire transitions iteratively until stable situation (transient step evolution, max 16 micro-steps)
    const MAX_MICRO_STEPS = 16;
    for (let micro = 0; micro < MAX_MICRO_STEPS; micro++) {
      forcedMap = this.computeForcingOrders();
      currentVars = this.computeCombinedOutputs(micro === 0 ? 0 : 0, externalInputs, edgePrev);

      const fireable: ParsedTransition[] = [];
      for (const tr of this.transitions) {
        // Forced partial GRAFCETs cannot evolve via normal transitions!
        if (tr.subGrafcet && forcedMap.has(tr.subGrafcet)) continue;
        if (tr.precedingStepIds.length === 0) continue;
        // All preceding steps must be active (AND synchronization)
        if (!tr.precedingStepIds.every((sid) => this.activeSteps.has(sid))) continue;
        // Check if any preceding step belongs to a forced sub-GRAFCET
        const preForced = tr.precedingStepIds.some((sid) => {
          const s = this.steps.get(sid);
          return Boolean(s?.subGrafcet && forcedMap.has(s.subGrafcet));
        });
        if (preForced) continue;

        const ctx = this.buildEvalContext(micro === 0 ? dt : 0, externalInputs, currentVars, `tr:${tr.componentId}`, edgePrev);
        if (evaluateGrafcetBoolean(tr.condition, ctx)) {
          fireable.push(tr);
        }
      }

      if (fireable.length === 0) break;

      // IEC 60848 hierarchical forcing priority:
      // If any fireable transition activates a step with a forcing command targeting subGrafcet G,
      // suppress simultaneous evolution of transitions belonging to G on this micro-step!
      const newlyForcedSubs = new Set<string>();
      for (const tr of fireable) {
        for (const sid of tr.succeedingStepIds) {
          for (const act of this.actions) {
            if (act.actionType === 'forcing' && act.attachedStepId === sid && act.targetSubGrafcet) {
              newlyForcedSubs.add(act.targetSubGrafcet);
            }
          }
        }
      }
      const effectiveFireable =
        newlyForcedSubs.size === 0
          ? fireable
          : fireable.filter((tr) => {
              if (tr.subGrafcet && newlyForcedSubs.has(tr.subGrafcet)) return false;
              const preInForced = tr.precedingStepIds.some((sid) => {
                const s = this.steps.get(sid);
                return Boolean(s?.subGrafcet && newlyForcedSubs.has(s.subGrafcet));
              });
              return !preInForced;
            });

      if (effectiveFireable.length === 0) break;

      // Simultaneous clearing per IEC 60848:
      // Compute toDeactivate and toActivate sets; if a step is both deactivated and activated, it stays active!
      const toDeactivate = new Set<string>();
      const toActivate = new Set<string>();

      for (const tr of effectiveFireable) {
        for (const sid of tr.precedingStepIds) toDeactivate.add(sid);
        for (const sid of tr.succeedingStepIds) toActivate.add(sid);

        // Execute transition-attached actions
        for (const actId of tr.transitionActionIds) {
          const act = this.actions.find((a) => a.componentId === actId);
          const expr = act ? formatAllocationExpr(act.variable, act.allocation) : '';
          if (act && expr) {
            const merged: Record<string, GrafcetValue> = { ...currentVars, ...this.storedVars };
            const ctx = this.buildEvalContext(0, externalInputs, merged, `tract:${act.componentId}`, edgePrev);
            const res = evaluateGrafcetAssignment(expr, ctx);
            if (res.ok && res.target !== undefined && res.value !== undefined) {
              this.storedVars[res.target] = res.value;
            }
          }
        }
      }

      const actuallyDeactivated: string[] = [];
      const actuallyActivated: string[] = [];

      for (const sid of toDeactivate) {
        if (!toActivate.has(sid) && this.activeSteps.has(sid)) {
          actuallyDeactivated.push(sid);
        }
      }
      for (const sid of toActivate) {
        if (!this.activeSteps.has(sid)) {
          actuallyActivated.push(sid);
        }
      }

      if (actuallyDeactivated.length > 0) {
        this.executeStoredActionsForSteps(actuallyDeactivated, 'stored_deactivation', externalInputs, currentVars, edgePrev);
        for (const sid of actuallyDeactivated) this.deactivateStep(sid);
      }

      for (const sid of actuallyActivated) {
        this.activateStep(sid);
      }

      // Apply forcing commands triggered by newly activated steps
      forcedMap = this.computeForcingOrders();
      const postForceAct = this.applyForcingOrders(forcedMap);
      for (const sid of postForceAct) actuallyActivated.push(sid);

      if (actuallyActivated.length > 0) {
        const updatedVars = this.computeCombinedOutputs(0, externalInputs, edgePrev);
        this.executeStoredActionsForSteps(actuallyActivated, 'stored_activation', externalInputs, updatedVars, edgePrev);
      }

      if (actuallyDeactivated.length === 0 && actuallyActivated.length === 0) break;
    }

    // 4. Evaluate stored-on-event actions for currently active steps
    const finalOutputs = this.computeCombinedOutputs(0, externalInputs, edgePrev);
    for (const act of this.actions) {
      if (act.actionType !== 'stored_event' || !act.attachedStepId || !this.activeSteps.has(act.attachedStepId)) continue;
      const ctx = this.buildEvalContext(0, externalInputs, finalOutputs, `ev:${act.componentId}`, edgePrev);
      const curCond = act.condition ? evaluateGrafcetBoolean(act.condition, ctx) : false;
      const prevCond = this.eventPrevStates.get(act.componentId) ?? false;
      this.eventPrevStates.set(act.componentId, curCond);
      if (curCond && !prevCond) {
        const expr = formatAllocationExpr(act.variable, act.allocation);
        if (expr) {
          const merged: Record<string, GrafcetValue> = { ...finalOutputs, ...this.storedVars };
          const res = evaluateGrafcetAssignment(expr, this.buildEvalContext(0, externalInputs, merged, `evalloc:${act.componentId}`, edgePrev));
          if (res.ok && res.target !== undefined && res.value !== undefined) {
            this.storedVars[res.target] = res.value;
            finalOutputs[res.target] = res.value;
          }
        }
      }
    }

    // 5. Evaluate monitoring assertions (GrafView & GrafControl)
    for (const act of this.actions) {
      if (!act.monitoringCondition || !act.attachedStepId) continue;
      if (!this.activeSteps.has(act.attachedStepId)) {
        this.monitorFailTimers.delete(act.componentId);
        continue;
      }
      const ctx = this.buildEvalContext(0, externalInputs, finalOutputs, `mon:${act.componentId}`, edgePrev);
      const ok = evaluateGrafcetBoolean(act.monitoringCondition, ctx);
      if (ok) {
        this.monitorFailTimers.delete(act.componentId);
      } else {
        const failT = (this.monitorFailTimers.get(act.componentId) ?? 0) + dt;
        this.monitorFailTimers.set(act.componentId, failT);
        if (failT >= act.toleranceTimeS) {
          const alreadyLogged = this.monitoringViolations.some((v) => v.actionId === act.componentId && this.simTimeS - v.timeS < 0.5);
          if (!alreadyLogged) {
            this.monitoringViolations.push({
              actionId: act.componentId,
              variable: act.variable || act.monitoringCondition,
              message: `Monitoring condition "${act.monitoringCondition}" failed after ${failT.toFixed(2)}s`,
              timeS: this.simTimeS,
            });
          }
          if (act.pauseOnFalse || this.settings.pauseOnMonitorFailure) {
            pauseRequested = true;
          }
        }
      }
    }

    // In 'view' (Observation) mode, GRAFCET observes & monitors without driving external outputs!
    const drivenOutputs = this.settings.mode === 'control' ? finalOutputs : {};
    return this.buildOutput(drivenOutputs, pauseRequested, finalOutputs);
  }

  private buildOutput(
    drivenOutputs: Record<string, GrafcetValue>,
    pauseRequested: boolean,
    displayVars?: Record<string, GrafcetValue>
  ): GrafcetStepOutput {
    const activeNames: string[] = [];
    const stepTimersByName: Record<string, number> = {};
    const stepStates: Record<string, { active: boolean; timeS: number }> = {};

    for (const [id, step] of this.steps) {
      const isAct = this.activeSteps.has(id);
      const t = isAct ? (this.stepTimers.get(id) ?? 0) : 0;
      stepStates[id] = { active: isAct, timeS: t };
      if (isAct) {
        activeNames.push(step.name);
        stepTimersByName[step.name] = t;
      }
    }

    const forcingActive: Record<string, string> = {};
    for (const [sub, ord] of this.computeForcingOrders()) {
      forcingActive[sub] = ord.spec || '{}';
    }

    return {
      outputs: drivenOutputs,
      stepStates,
      pauseRequested,
      runtimeState: {
        activeSteps: activeNames,
        stepTimers: stepTimersByName,
        variables: displayVars ?? drivenOutputs,
        forcingActive,
        monitoringViolations: [...this.monitoringViolations],
      },
    };
  }
}
