// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { CircuitPage, ComponentInstance, WireConnection } from '../../core/src/types.ts';
import { COMPONENT_TYPE_IDS } from '../../core/src/typeIds.ts';
import { createEmptyPage } from '../../core/src/project.ts';
import {
  createGrafcetEvalContext,
  evaluateGrafcetAssignment,
  evaluateGrafcetBoolean,
  validateGrafcetExpression,
} from '../src/grafcet/expression.ts';
import { GrafcetEngine } from '../src/grafcet/engine.ts';

function mkNode(id: string, typeId: string, params: Record<string, number | string | boolean>, x = 0, y = 0, width = 20, height = 20): ComponentInstance {
  return { id, typeId, designation: id, x, y, width, height, rotation: 0, layerId: 'layer-default', params };
}

function mkWire(id: string, fC: string, fP: string, tC: string, tP: string): WireConnection {
  return { id, domain: 'grafcet', from: { componentId: fC, portId: fP }, to: { componentId: tC, portId: tP }, waypoints: [] };
}

describe('IEC 60848 GRAFCET Expression Parser & Evaluator', () => {
  it('evaluates boolean precedence, NOT, hyphens, RE/FE edges, and IEC time qualifiers (0.5s/X8)', () => {
    assert.equal(validateGrafcetExpression('(SF2 + DZ) * Init_Pos * A1 * NOT BG7').valid, true);
    assert.equal(validateGrafcetExpression('0.5s/X8').valid, true);

    const ctx = createGrafcetEvalContext({
      variables: { DZ: false, Init_Pos: true, '-MB1': false },
      inputs: { SF2: true, A1: true, BG7: false },
      steps: { X8: true },
      stepTimes: { X8: 0 },
    });
    assert.equal(evaluateGrafcetBoolean('(SF2 + DZ) * Init_Pos * A1 * NOT BG7', ctx), true);

    // Rising edge RE(SF1)
    ctx.inputs!.SF1 = false;
    assert.equal(evaluateGrafcetBoolean('RE(SF1)', { ...ctx, scopeKey: 't1' }), false);
    ctx.inputs!.SF1 = true;
    assert.equal(evaluateGrafcetBoolean('RE(SF1)', { ...ctx, scopeKey: 't1' }), true);
    assert.equal(evaluateGrafcetBoolean('RE(SF1)', { ...ctx, scopeKey: 't1' }), false);

    // Time qualifier 0.2s/X8
    for (let i = 0; i < 4; i++) {
      assert.equal(evaluateGrafcetBoolean('0.2s/X8', { ...ctx, dtS: 0.04, scopeKey: 'tq1' }), false);
    }
    assert.equal(evaluateGrafcetBoolean('0.2s/X8', { ...ctx, dtS: 0.06, scopeKey: 'tq1' }), true);

    // Arithmetic stored assignment
    ctx.variables.C = 2;
    const assign = evaluateGrafcetAssignment('C := C + 3', ctx);
    assert.equal(assign.ok, true);
    assert.equal(assign.value, 5);
  });
});

describe('IEC 60848 GrafcetEngine (Partial GRAFCETs, Forcing, Sync, Blinker & Monitoring)', () => {
  it('executes sequential transitions, continuous/conditional/stored actions, and time-delayed transitions (0.2s/X2)', () => {
    const page: CircuitPage = createEmptyPage({ name: 'Seq' });
    page.components.push(
      mkNode('s0', COMPONENT_TYPE_IDS.GRAFCET_STEP, { name: '0', stepType: 'initial' }),
      mkNode('t1', COMPONENT_TYPE_IDS.GRAFCET_TRANSITION, { name: 'T1', condition: 'Start * Init_Pos' }),
      mkNode('s1', COMPONENT_TYPE_IDS.GRAFCET_STEP, { name: '1', stepType: 'normal' }),
      mkNode('t2', COMPONENT_TYPE_IDS.GRAFCET_TRANSITION, { name: 'T2', condition: 'BG2' }),
      mkNode('s2', COMPONENT_TYPE_IDS.GRAFCET_STEP, { name: '2', stepType: 'normal' }),
      mkNode('t3', COMPONENT_TYPE_IDS.GRAFCET_TRANSITION, { name: 'T3', condition: '0.2s/X2' }),
      mkNode('aInit', COMPONENT_TYPE_IDS.GRAFCET_ACTION, { actionType: 'conditional', var: 'Init_Pos', condition: 'BG1' }),
      mkNode('aMB1', COMPONENT_TYPE_IDS.GRAFCET_ACTION, { actionType: 'continuous', var: '-MB1' }),
      mkNode('aCnt', COMPONENT_TYPE_IDS.GRAFCET_ACTION, { actionType: 'stored_activation', allocation: 'Cycles := Cycles + 1' })
    );
    page.wires.push(
      mkWire('w1', 's0', 'out', 't1', 'in'),
      mkWire('w2', 't1', 'out', 's1', 'in'),
      mkWire('w3', 's1', 'out', 't2', 'in'),
      mkWire('w4', 't2', 'out', 's2', 'in'),
      mkWire('w5', 's2', 'out', 't3', 'in'),
      mkWire('w6', 't3', 'out', 's0', 'in'),
      mkWire('wa1', 's0', 'act', 'aInit', 'in'),
      mkWire('wa2', 's1', 'act', 'aMB1', 'in'),
      mkWire('wa3', 's2', 'act', 'aCnt', 'in')
    );

    const engine = new GrafcetEngine(page, { mode: 'control', pauseOnMonitorFailure: false });

    // Start without BG1 -> stays in step 0
    let res = engine.step(0.05, { Start: true, BG1: false, BG2: false });
    assert.deepEqual(res.runtimeState.activeSteps, ['0']);

    // BG1=true makes conditional Init_Pos=true -> T1 fires -> Step 1 active, -MB1=true
    res = engine.step(0.05, { Start: true, BG1: true, BG2: false });
    assert.deepEqual(res.runtimeState.activeSteps, ['1']);
    assert.equal(res.outputs['-MB1'], true);

    // BG2=true -> T2 fires -> Step 2 active, Cycles increments to 1
    res = engine.step(0.05, { Start: false, BG1: false, BG2: true });
    assert.deepEqual(res.runtimeState.activeSteps, ['2']);
    assert.equal(res.outputs.Cycles, 1);

    // Hold step 2 for 0.25s -> 0.2s/X2 fires -> back to Step 0
    for (let i = 0; i < 5; i++) {
      res = engine.step(0.05, { Start: false, BG1: false, BG2: false });
    }
    assert.deepEqual(res.runtimeState.activeSteps, ['0']);
  });

  it('enforces compulsory forcing commands G_Auto {INIT}, {*}, {} and AND synchronization bars', () => {
    const page: CircuitPage = createEmptyPage({ name: 'ForcingAndSync' });
    // Main GRAFCET (100 -> 101 freeze -> 102 empty) forcing partial GRAFCET '1_Auto' (steps 1 -> 2,3 parallel)
    page.components.push(
      mkNode('sub', COMPONENT_TYPE_IDS.GRAFCET_SUBGRAFCET, { name: '1_Auto' }, 100, 0, 120, 120),
      mkNode('s100', COMPONENT_TYPE_IDS.GRAFCET_STEP, { name: '100', stepType: 'initial', subGrafcet: 'Main' }, 10, 10),
      mkNode('t100', COMPONENT_TYPE_IDS.GRAFCET_TRANSITION, { name: 'T100', condition: 'Freeze', subGrafcet: 'Main' }, 10, 40),
      mkNode('s101', COMPONENT_TYPE_IDS.GRAFCET_STEP, { name: '101', stepType: 'normal', subGrafcet: 'Main' }, 10, 70),
      mkNode('t101', COMPONENT_TYPE_IDS.GRAFCET_TRANSITION, { name: 'T101', condition: 'Kill', subGrafcet: 'Main' }, 10, 100),
      mkNode('s102', COMPONENT_TYPE_IDS.GRAFCET_STEP, { name: '102', stepType: 'normal', subGrafcet: 'Main' }, 10, 130),
      mkNode('fFreeze', COMPONENT_TYPE_IDS.GRAFCET_ACTION, { actionType: 'forcing', 'sub-grafcet': '1_Auto', steps: '*' }, 40, 70),
      mkNode('fEmpty', COMPONENT_TYPE_IDS.GRAFCET_ACTION, { actionType: 'forcing', 'sub-grafcet': '1_Auto', steps: '' }, 40, 130),

      // Partial GRAFCET 1_Auto with AND divergence via sync_bar
      mkNode('s1', COMPONENT_TYPE_IDS.GRAFCET_STEP, { name: '1', stepType: 'initial' }, 120, 10),
      mkNode('tGo', COMPONENT_TYPE_IDS.GRAFCET_TRANSITION, { name: 'TGo', condition: 'Go' }, 120, 40),
      mkNode('sync', COMPONENT_TYPE_IDS.GRAFCET_SYNC_BAR, {}, 120, 65),
      mkNode('s2', COMPONENT_TYPE_IDS.GRAFCET_STEP, { name: '2', stepType: 'normal' }, 110, 90),
      mkNode('s3', COMPONENT_TYPE_IDS.GRAFCET_STEP, { name: '3', stepType: 'normal' }, 160, 90)
    );
    page.wires.push(
      mkWire('wm1', 's100', 'out', 't100', 'in'),
      mkWire('wm2', 't100', 'out', 's101', 'in'),
      mkWire('wm3', 's101', 'out', 't101', 'in'),
      mkWire('wm4', 't101', 'out', 's102', 'in'),
      mkWire('wm5', 's101', 'act', 'fFreeze', 'in'),
      mkWire('wm6', 's102', 'act', 'fEmpty', 'in'),

      mkWire('wa1', 's1', 'out', 'tGo', 'in'),
      mkWire('wa2', 'tGo', 'out', 'sync', 'in'),
      mkWire('wa3', 'sync', 'out1', 's2', 'in'),
      mkWire('wa4', 'sync', 'out2', 's3', 'in')
    );

    const engine = new GrafcetEngine(page, { mode: 'control', pauseOnMonitorFailure: false });

    // Step 101 forces 1_Auto {*} (freeze) -> Go=true MUST NOT advance step 1!
    let res = engine.step(0.05, { Freeze: true, Go: true, Kill: false });
    assert.ok(res.runtimeState.activeSteps.includes('101'));
    assert.ok(res.runtimeState.activeSteps.includes('1'));
    assert.equal(res.runtimeState.activeSteps.includes('2'), false, 'Frozen partial GRAFCET must not evolve');

    // Step 102 forces 1_Auto {} (empty) -> step 1 is deactivated!
    res = engine.step(0.05, { Freeze: false, Go: false, Kill: true });
    assert.ok(res.runtimeState.activeSteps.includes('102'));
    assert.equal(res.runtimeState.activeSteps.includes('1'), false, 'Empty forcing must deactivate all steps in 1_Auto');

    // Reset and test AND divergence when unforced: Go=true activates BOTH 2 and 3 simultaneously!
    engine.reset();
    res = engine.step(0.05, { Freeze: false, Go: true, Kill: false });
    assert.ok(res.runtimeState.activeSteps.includes('2'));
    assert.ok(res.runtimeState.activeSteps.includes('3'));
    assert.equal(res.runtimeState.activeSteps.includes('1'), false);
  });

  it('detects monitoring assertion failure and requests simulation pause', () => {
    const page: CircuitPage = createEmptyPage({ name: 'Monitor' });
    page.components.push(
      mkNode('s0', COMPONENT_TYPE_IDS.GRAFCET_STEP, { name: '0', stepType: 'initial' }),
      mkNode('aMon', COMPONENT_TYPE_IDS.GRAFCET_ACTION, {
        actionType: 'continuous',
        var: 'Pump',
        monitoringCondition: 'PressureOK',
        toleranceTime: 0.1,
        pause_on_false: true,
      })
    );
    page.wires.push(mkWire('w1', 's0', 'act', 'aMon', 'in'));

    const engine = new GrafcetEngine(page, { mode: 'view', pauseOnMonitorFailure: true });
    let res = engine.step(0.06, { PressureOK: false });
    assert.equal(res.pauseRequested, false);
    res = engine.step(0.06, { PressureOK: false });
    assert.equal(res.pauseRequested, true);
    assert.equal(res.runtimeState.monitoringViolations.length, 1);
    // In 'view' mode, GRAFCET must NOT drive outputs
    assert.equal(res.outputs.Pump, undefined);
  });
});
