// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildValveBoxes,
  COMPONENT_TYPE_IDS,
  createComponentInstance,
  createEmptyProject,
  defaultCylinder,
  defaultValve,
} from '../../core/src/index.ts';
import { SimulationEngine } from '../src/engine.ts';

describe('Multi-domain Co-Simulation Engine (Electrics <-> Pneumatics <-> PLC <-> Faults <-> External I/O)', () => {
  it('couples 24V pushbutton -> solenoid -> 5/2 valve -> double-acting cylinder -> magnetic reed switch -> indicator lamp + oscilloscope + displacement-step', () => {
    const project = createEmptyProject({ name: 'CoSim Bench' });
    const page = project.pages[0]!;

    const sup = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, 20, 120, page.components);
    const vCfg = defaultValve(5, 2, undefined, { nominalFlowLMin: 600, leftSolenoid: true, rightActuation: { springReturn: true } });
    vCfg.boxes = buildValveBoxes(5, 2);
    vCfg.leftActuation.solenoidLabel = '-MB1';
    const v52 = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, 50, 100, page.components, {
      designation: '-QM1',
    });
    v52.valveConfig = vCfg;
    const cCfg = defaultCylinder('double', {
      boreMm: 25,
      rodMm: 10,
      strokeMm: 100,
      pistonMassKg: 0.5,
      markers: [
        { label: 'BG1', startMm: 0, endMm: 0 },
        { label: 'BG2', startMm: 100, endMm: 100 },
      ],
    });
    const cyl = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, 50, 40, page.components, {
      designation: '-MM1',
    });
    cyl.cylinderConfig = cCfg;

    const p24 = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_POT_24V, 160, 20, page.components);
    const p0 = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_POT_0V, 160, 150, page.components);
    const pb = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB, 160, 50, page.components, { designation: 'SF1' });
    const sol = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_SOLENOID, 160, 100, page.components, {
      designation: '-MB1',
      links: { targetValveId: v52.id, targetLabel: '-MB1' },
    });
    const reed = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_LIMIT_NO, 200, 50, page.components, {
      designation: 'BG2',
      links: { targetLabel: 'BG2' },
    });
    const lamp = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_LAMP, 200, 100, page.components, { designation: 'PF1' });

    page.components.push(sup, v52, cyl, p24, p0, pb, sol, reed, lamp);
    page.wires.push(
      { id: 'wp1', domain: 'pneumatic', from: { componentId: sup.id, portId: '1' }, to: { componentId: v52.id, portId: '1' }, waypoints: [] },
      { id: 'wp2', domain: 'pneumatic', from: { componentId: v52.id, portId: '4' }, to: { componentId: cyl.id, portId: 'A' }, waypoints: [] },
      { id: 'wp3', domain: 'pneumatic', from: { componentId: v52.id, portId: '2' }, to: { componentId: cyl.id, portId: 'B' }, waypoints: [] },
      { id: 'we1', domain: 'electric', from: { componentId: p24.id, portId: '1' }, to: { componentId: pb.id, portId: '13' }, waypoints: [] },
      { id: 'we2', domain: 'electric', from: { componentId: pb.id, portId: '14' }, to: { componentId: sol.id, portId: 'A1' }, waypoints: [] },
      { id: 'we3', domain: 'electric', from: { componentId: sol.id, portId: 'A2' }, to: { componentId: p0.id, portId: '1' }, waypoints: [] },
      { id: 'we4', domain: 'electric', from: { componentId: p24.id, portId: '1' }, to: { componentId: reed.id, portId: '13' }, waypoints: [] },
      { id: 'we5', domain: 'electric', from: { componentId: reed.id, portId: '14' }, to: { componentId: lamp.id, portId: 'X1' }, waypoints: [] },
      { id: 'we6', domain: 'electric', from: { componentId: lamp.id, portId: 'X2' }, to: { componentId: p0.id, portId: '1' }, waypoints: [] }
    );

    const engine = new SimulationEngine(project);

    // Idle: cylinder retracted at 0mm, lamp OFF
    let snap = engine.runFor(0.1);
    assert.ok((snap.components[cyl.id]?.positionMm ?? 99) < 2);
    assert.equal(snap.components[lamp.id]?.energized, false);

    // Press electrical Start PB SF1 -> solenoid energizes -> 5/2 valve shifts -> cylinder extends to 100mm -> BG2 trips -> Lamp PF1 lights!
    engine.setManualInput(pb.id, true);
    const change = engine.stepUntilStateChange(1500);
    assert.equal(change.changed, true);

    snap = engine.runFor(0.8);
    assert.equal(snap.components[sol.id]?.energized, true);
    assert.ok((snap.components[cyl.id]?.positionMm ?? 0) > 95, `Expected cylinder extended > 95mm, got ${snap.components[cyl.id]?.positionMm}`);
    assert.equal(snap.components[lamp.id]?.energized, true, 'Expected end-position reed switch BG2 to light lamp PF1');
    assert.ok(snap.oscilloscope.length >= 2);
    assert.ok(snap.oscilloscope[0]!.samples.length > 20);
    assert.ok(snap.displacementSteps.length >= 2);

    // Verify External I/O Bridge JSON-RPC read & write
    const bridge = engine.getExternalBridge();
    const readResp = bridge.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'readVariables', params: { names: ['-MM1', 'PF1'] } });
    const vals = (readResp.result as { values: Record<string, number | boolean> }).values;
    assert.ok(Number(vals['-MM1']) > 95);
    assert.equal(vals.PF1, true);

    // Test Fault Injection & Student Diagnosis Repair workflow
    const fm = engine.getFaultManager();
    fm.addFault({
      id: 'f_coil',
      componentId: sol.id,
      faultType: 'coil_burnout',
      severity: 1,
      active: true,
      hidden: true,
      repaired: false,
      description: 'Burned solenoid coil',
    });
    fm.setDiagnosisMode(true);
    assert.equal(fm.listFaults(false).length, 0, 'Hidden fault should be concealed in student diagnosis mode');

    // With burned coil, solenoid loses power -> spring valve returns -> cylinder retracts!
    snap = engine.runFor(0.8);
    assert.equal(snap.components[sol.id]?.energized, false);
    assert.ok((snap.components[cyl.id]?.positionMm ?? 99) < 10, 'Cylinder should retract when solenoid coil burns out');

    // Student diagnoses and repairs the fault -> solenoid re-energizes and cylinder extends again!
    const attempt = fm.attemptRepair(sol.id, 'coil_burnout', snap.timeS);
    assert.equal(attempt.correct, true);
    assert.equal(fm.getSummary().scorePct, 100);
    snap = engine.runFor(0.8);
    assert.equal(snap.components[sol.id]?.energized, true);
    assert.ok((snap.components[cyl.id]?.positionMm ?? 0) > 95);
  });
});
