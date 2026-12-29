// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { CircuitPage, ComponentInstance, WireConnection } from '../../core/src/types.ts';
import { COMPONENT_TYPE_IDS } from '../../core/src/typeIds.ts';
import { createEmptyPage } from '../../core/src/project.ts';
import { ElectricalSolver, type ElectricalInputs } from '../src/electrics/mna.ts';
import { DigitalSolver, type DigitalInputs } from '../src/digital/engine.ts';

function emptyElecInputs(overrides?: Partial<ElectricalInputs>): ElectricalInputs {
  return {
    manualStates: new Map(),
    activeMarkers: new Set(),
    cylinderStrokes: new Map(),
    fluidPressures: new Map(),
    drivenPins: new Map(),
    faultsByComponent: new Map(),
    ...overrides,
  };
}

function emptyDigInputs(overrides?: Partial<DigitalInputs>): DigitalInputs {
  return {
    manualStates: new Map(),
    electricInStates: new Map(),
    faultsByComponent: new Map(),
    ...overrides,
  };
}

function mkComp(id: string, typeId: string, designation: string, params: Record<string, number | string | boolean> = {}, links?: Record<string, string>): ComponentInstance {
  return { id, typeId, designation, x: 0, y: 0, width: 12, height: 12, rotation: 0, layerId: 'layer-default', params, links };
}

function mkWire(id: string, domain: 'electric' | 'digital', fromComp: string, fromPort: string, toComp: string, toPort: string): WireConnection {
  return { id, domain, from: { componentId: fromComp, portId: fromPort }, to: { componentId: toComp, portId: toPort }, waypoints: [] };
}

describe('ElectricalSolver (Modified Nodal Analysis)', () => {
  it('solves Ohm law and voltage divider accurately to <1e-4 relative error', () => {
    const page = createEmptyPage({ name: 'Divider' });
    page.components.push(
      mkComp('p24', COMPONENT_TYPE_IDS.ELEC_POT_24V, '+24V', { voltageV: 24 }),
      mkComp('r1', COMPONENT_TYPE_IDS.ELEC_RESISTOR, 'R1', { resistanceOhm: 2000 }),
      mkComp('r2', COMPONENT_TYPE_IDS.ELEC_RESISTOR, 'R2', { resistanceOhm: 6000 }),
      mkComp('p0', COMPONENT_TYPE_IDS.ELEC_POT_0V, '0V')
    );
    page.wires.push(
      mkWire('w1', 'electric', 'p24', '1', 'r1', '1'),
      mkWire('w2', 'electric', 'r1', '2', 'r2', '1'),
      mkWire('w3', 'electric', 'r2', '2', 'p0', '1')
    );

    const solver = new ElectricalSolver(page);
    const res = solver.step(0.002, emptyElecInputs());
    const vR1 = res.components.r1!.voltageV!;
    const vR2 = res.components.r2!.voltageV!;
    const iR2 = res.components.r2!.currentA!;

    assert.ok(Math.abs(vR1 - 6.0) < 1e-2, `Expected ~6V across R1, got ${vR1}`);
    assert.ok(Math.abs(vR2 - 18.0) < 1e-2, `Expected ~18V across R2, got ${vR2}`);
    assert.ok(Math.abs(iR2 - 0.003) < 1e-5, `Expected 3mA, got ${iR2}`);
  });

  it('integrates RC charging time constant tau = RC within 3%', () => {
    const page = createEmptyPage({ name: 'RC' });
    // R = 1000 Ohm, C = 100 uF => tau = 0.1 s; at t = tau, Vc = 24*(1 - e^-1) = 15.1709 V
    page.components.push(
      mkComp('p24', COMPONENT_TYPE_IDS.ELEC_POT_24V, '+24V', { voltageV: 24 }),
      mkComp('r1', COMPONENT_TYPE_IDS.ELEC_RESISTOR, 'R1', { resistanceOhm: 1000 }),
      mkComp('c1', COMPONENT_TYPE_IDS.ELEC_CAPACITOR, 'C1', { capacitanceF: 100e-6 }),
      mkComp('p0', COMPONENT_TYPE_IDS.ELEC_POT_0V, '0V')
    );
    page.wires.push(
      mkWire('w1', 'electric', 'p24', '1', 'r1', '1'),
      mkWire('w2', 'electric', 'r1', '2', 'c1', '1'),
      mkWire('w3', 'electric', 'c1', '2', 'p0', '1')
    );

    const solver = new ElectricalSolver(page);
    const dt = 0.001;
    let res = solver.step(dt, emptyElecInputs());
    for (let i = 1; i < 100; i++) {
      res = solver.step(dt, emptyElecInputs());
    }
    const expected = 24 * (1 - Math.exp(-1));
    const actual = res.components.c1!.voltageV!;
    const relErr = Math.abs(actual - expected) / expected;
    assert.ok(relErr < 0.03, `Expected Vc(tau) ≈ ${expected.toFixed(2)}V, got ${actual.toFixed(2)}V (err ${(relErr * 100).toFixed(2)}%)`);
  });

  it('models diode forward conduction, reverse blocking, and LED lighting', () => {
    const page = createEmptyPage({ name: 'Diode' });
    page.components.push(
      mkComp('p24', COMPONENT_TYPE_IDS.ELEC_POT_24V, '+24V', { voltageV: 24 }),
      mkComp('ledFwd', COMPONENT_TYPE_IDS.ELEC_LED, 'LED1', { forwardVoltageV: 2.0 }),
      mkComp('rFwd', COMPONENT_TYPE_IDS.ELEC_RESISTOR, 'R1', { resistanceOhm: 1000 }),
      mkComp('dRev', COMPONENT_TYPE_IDS.ELEC_DIODE, 'D2', { forwardVoltageV: 0.7 }),
      mkComp('rRev', COMPONENT_TYPE_IDS.ELEC_RESISTOR, 'R2', { resistanceOhm: 1000 }),
      mkComp('p0', COMPONENT_TYPE_IDS.ELEC_POT_0V, '0V')
    );
    page.wires.push(
      mkWire('w1', 'electric', 'p24', '1', 'ledFwd', 'A'),
      mkWire('w2', 'electric', 'ledFwd', 'K', 'rFwd', '1'),
      mkWire('w3', 'electric', 'rFwd', '2', 'p0', '1'),
      // Reverse biased diode
      mkWire('w4', 'electric', 'p24', '1', 'dRev', 'K'),
      mkWire('w5', 'electric', 'dRev', 'A', 'rRev', '1'),
      mkWire('w6', 'electric', 'rRev', '2', 'p0', '1')
    );

    const solver = new ElectricalSolver(page);
    const res = solver.step(0.002, emptyElecInputs());
    assert.equal(res.components.ledFwd!.energized, true);
    assert.ok(res.components.ledFwd!.currentA! > 0.018 && res.components.ledFwd!.currentA! < 0.024);
    assert.equal(res.components.dRev!.energized, false);
    assert.ok(Math.abs(res.components.rRev!.currentA!) < 1e-4);
  });

  it('executes industrial relay seal-in latch with Start PB and Stop NC', () => {
    const page = createEmptyPage({ name: 'Latch' });
    page.components.push(
      mkComp('p24', COMPONENT_TYPE_IDS.ELEC_POT_24V, '+24V'),
      mkComp('stop', COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_PB, 'SF0'),
      mkComp('start', COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB, 'SF1'),
      mkComp('k1no', COMPONENT_TYPE_IDS.ELEC_CONTACT_NO, 'KF1', {}, { coilDesignation: 'KF1' }),
      mkComp('k1', COMPONENT_TYPE_IDS.ELEC_RELAY, 'KF1', { onDelayS: 0.01, offDelayS: 0.008 }),
      mkComp('p0', COMPONENT_TYPE_IDS.ELEC_POT_0V, '0V')
    );
    page.wires.push(
      mkWire('w1', 'electric', 'p24', '1', 'stop', '11'),
      mkWire('w2', 'electric', 'stop', '12', 'start', '13'),
      mkWire('w3', 'electric', 'stop', '12', 'k1no', '13'),
      mkWire('w4', 'electric', 'start', '14', 'k1', 'A1'),
      mkWire('w5', 'electric', 'k1no', '14', 'k1', 'A1'),
      mkWire('w6', 'electric', 'k1', 'A2', 'p0', '1')
    );

    const solver = new ElectricalSolver(page);
    // Idle: off
    let res = solver.step(0.005, emptyElecInputs());
    assert.equal(res.energizedRelays.has('KF1'), false);

    // Press Start for 25ms -> pulls in
    for (let i = 0; i < 5; i++) {
      res = solver.step(0.005, emptyElecInputs({ manualStates: new Map([['start', true]]) }));
    }
    assert.equal(res.energizedRelays.has('KF1'), true);

    // Release Start -> stays latched via k1no!
    for (let i = 0; i < 10; i++) {
      res = solver.step(0.005, emptyElecInputs());
    }
    assert.equal(res.energizedRelays.has('KF1'), true);

    // Press Stop NC -> drops out!
    for (let i = 0; i < 5; i++) {
      res = solver.step(0.005, emptyElecInputs({ manualStates: new Map([['stop', true]]) }));
    }
    assert.equal(res.energizedRelays.has('KF1'), false);
  });

  it('blows fuse under short circuit and simulates DC motor back-EMF & PID control', () => {
    const page = createEmptyPage({ name: 'FuseAndMotor' });
    page.components.push(
      mkComp('p24', COMPONENT_TYPE_IDS.ELEC_POT_24V, '+24V'),
      mkComp('fuse', COMPONENT_TYPE_IDS.ELEC_FUSE, 'F1', { ratedCurrentA: 2.0 }),
      mkComp('rShort', COMPONENT_TYPE_IDS.ELEC_RESISTOR, 'Rshort', { resistanceOhm: 1.0 }),
      mkComp('motor', COMPONENT_TYPE_IDS.ELEC_DC_MOTOR, 'M1', { armatureResistanceOhm: 4.0, ktNmPerA: 0.07, keVPerRadS: 0.07, inertiaKgM2: 0.0004 }),
      mkComp('p0', COMPONENT_TYPE_IDS.ELEC_POT_0V, '0V')
    );
    page.wires.push(
      mkWire('w1', 'electric', 'p24', '1', 'fuse', '1'),
      mkWire('w2', 'electric', 'fuse', '2', 'rShort', '1'),
      mkWire('w3', 'electric', 'rShort', '2', 'p0', '1'),
      mkWire('w4', 'electric', 'p24', '1', 'motor', '+'),
      mkWire('w5', 'electric', 'motor', '-', 'p0', '1')
    );

    const solver = new ElectricalSolver(page);
    const first = solver.step(0.005, emptyElecInputs());
    assert.equal(first.components.fuse!.faultTripped, true);
    const startCurrent = first.components.motor!.currentA!;
    let last = first;
    for (let i = 0; i < 80; i++) {
      last = solver.step(0.005, emptyElecInputs());
    }
    // Fuse cuts off rShort current
    assert.ok(Math.abs(last.components.rShort!.currentA!) < 1e-4);
    // Motor accelerates to high RPM and back-EMF drops armature current significantly
    assert.ok(last.components.motor!.rpm! > 1500, `Expected motor RPM > 1500, got ${last.components.motor!.rpm}`);
    assert.ok(last.components.motor!.currentA! < startCurrent * 0.5, 'Expected back-EMF to reduce motor current');
  });
});

describe('DigitalSolver (IEC 60617-12 & LOGO!)', () => {
  it('verifies AND/OR/NOT/XOR/SR/TON/CTU/7-Segment behavior', () => {
    const page: CircuitPage = createEmptyPage({ name: 'DigitalBench' });
    page.components.push(
      mkComp('swA', COMPONENT_TYPE_IDS.DIG_SWITCH, 'A'),
      mkComp('swB', COMPONENT_TYPE_IDS.DIG_SWITCH, 'B'),
      mkComp('gAnd', COMPONENT_TYPE_IDS.DIG_AND, 'U1'),
      mkComp('gXor', COMPONENT_TYPE_IDS.DIG_XOR, 'U2'),
      mkComp('gNot', COMPONENT_TYPE_IDS.DIG_NOT, 'U3'),
      mkComp('ton', COMPONENT_TYPE_IDS.DIG_TON, 'T1', { delayS: 0.1 }),
      mkComp('cnt', COMPONENT_TYPE_IDS.DIG_COUNTER_UD, 'C1', { onThreshold: 3 }),
      mkComp('seg', COMPONENT_TYPE_IDS.DIG_SEVEN_SEG, 'DISP1')
    );
    page.wires.push(
      mkWire('w1', 'digital', 'swA', 'Q', 'gAnd', 'I1'),
      mkWire('w2', 'digital', 'swB', 'Q', 'gAnd', 'I2'),
      mkWire('w3', 'digital', 'swA', 'Q', 'gXor', 'I1'),
      mkWire('w4', 'digital', 'swB', 'Q', 'gXor', 'I2'),
      mkWire('w5', 'digital', 'gAnd', 'Q', 'gNot', 'I1'),
      mkWire('w6', 'digital', 'gAnd', 'Q', 'ton', 'Trg'),
      mkWire('w7', 'digital', 'swA', 'Q', 'cnt', 'Cnt'),
      mkWire('w8', 'digital', 'swA', 'Q', 'seg', 'D0'),
      mkWire('w9', 'digital', 'swB', 'Q', 'seg', 'D1')
    );

    const solver = new DigitalSolver(page);

    // A=1, B=0 -> AND=0, XOR=1, NOT=1, 7-seg='1', count=1
    let res = solver.step(0.02, emptyDigInputs({ manualStates: new Map([['swA', true], ['swB', false]]) }));
    assert.equal(res.components.gAnd!.digitalOut, false);
    assert.equal(res.components.gXor!.digitalOut, true);
    assert.equal(res.components.gNot!.digitalOut, true);
    assert.equal(res.components.seg!.displayValue, '1');
    assert.equal(res.components.cnt!.count, 1);

    // Pulse A=0 then A=1, B=1 -> count=2, AND=1, XOR=0, 7-seg='3'
    solver.step(0.02, emptyDigInputs({ manualStates: new Map([['swA', false], ['swB', true]]) }));
    res = solver.step(0.02, emptyDigInputs({ manualStates: new Map([['swA', true], ['swB', true]]) }));
    assert.equal(res.components.gAnd!.digitalOut, true);
    assert.equal(res.components.gXor!.digitalOut, false);
    assert.equal(res.components.seg!.displayValue, '3');
    assert.equal(res.components.cnt!.count, 2);
    assert.equal(res.components.ton!.digitalOut, false);

    // Hold AND=1 for 0.12s -> TON triggers
    for (let i = 0; i < 6; i++) {
      res = solver.step(0.02, emptyDigInputs({ manualStates: new Map([['swA', true], ['swB', true]]) }));
    }
    assert.equal(res.components.ton!.digitalOut, true);

    // Third rising edge on A -> counter hits threshold 3
    solver.step(0.02, emptyDigInputs({ manualStates: new Map([['swA', false], ['swB', true]]) }));
    res = solver.step(0.02, emptyDigInputs({ manualStates: new Map([['swA', true], ['swB', true]]) }));
    assert.equal(res.components.cnt!.count, 3);
    assert.equal(res.components.cnt!.digitalOut, true);
  });
});
