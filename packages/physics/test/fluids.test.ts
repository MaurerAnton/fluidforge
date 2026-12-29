// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ComponentInstance, FaultInjection, WireConnection } from '../../core/src/types.ts';
import { COMPONENT_TYPE_IDS } from '../../core/src/typeIds.ts';
import { buildValveBoxes, createDefaultSimulationSettings, createEmptyPage, defaultCylinder, defaultValve } from '../../core/src/index.ts';
import { iso6358FlowLMin, PneumaticSolver, type PneumaticInputs } from '../src/fluids/pneumatics.ts';
import { HydraulicSolver, type HydraulicInputs } from '../src/fluids/hydraulics.ts';

function pInputs(overrides?: Partial<PneumaticInputs>): PneumaticInputs {
  return {
    manualStates: new Map(),
    solenoidOutputs: new Map(),
    faultsByComponent: new Map(),
    settings: createDefaultSimulationSettings(),
    ...overrides,
  };
}

function hInputs(overrides?: Partial<HydraulicInputs>): HydraulicInputs {
  return {
    manualStates: new Map(),
    solenoidOutputs: new Map(),
    faultsByComponent: new Map(),
    settings: createDefaultSimulationSettings(),
    ...overrides,
  };
}

function mkComp(
  id: string,
  typeId: string,
  designation: string,
  extra: Partial<ComponentInstance> = {}
): ComponentInstance {
  return {
    id,
    typeId,
    designation,
    x: 0,
    y: 0,
    width: 20,
    height: 12,
    rotation: 0,
    layerId: 'layer-default',
    params: {},
    ...extra,
  };
}

function mkWire(id: string, domain: 'pneumatic' | 'hydraulic', fC: string, fP: string, tC: string, tP: string): WireConnection {
  return { id, domain, from: { componentId: fC, portId: fP }, to: { componentId: tC, portId: tP }, waypoints: [] };
}

describe('PneumaticSolver (ISO 6358 compressible & Venturi vacuum)', () => {
  it('computes ISO 6358 choked vs subsonic flow accurately', () => {
    const qNominal = iso6358FlowLMin(6 - 1.01325, 5 - 1.01325, 500);
    assert.ok(Math.abs(qNominal - 500) < 5, `Expected ~500 l/min at 6->5 bar abs, got ${qNominal}`);
    const qChoked1 = iso6358FlowLMin(6, 0, 500);
    const qChoked2 = iso6358FlowLMin(6, 1, 500);
    // Both p2/p1 <= 0.528 => choked flow invariant to downstream pressure!
    assert.ok(Math.abs(qChoked1 - qChoked2) < 1e-6, `Expected identical choked flow, got ${qChoked1} vs ${qChoked2}`);
    assert.ok(qChoked1 > qNominal);
  });

  it('extends and retracts double-acting cylinder with meter-out throttle-check speed reduction', () => {
    const runCylinder = (throttlePct: number): number => {
      const page = createEmptyPage({ name: 'PneuCyl' });
      const vCfg = defaultValve(5, 2, undefined, { nominalFlowLMin: 600, leftSolenoid: true, rightActuation: { springReturn: true } });
      vCfg.boxes = buildValveBoxes(5, 2);
      const cCfg = defaultCylinder('double', { boreMm: 25, rodMm: 10, strokeMm: 100, pistonMassKg: 1.0 });

      page.components.push(
        mkComp('sup', COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, 'S1', { params: { pressureBar: 6, maxFlowLMin: 1200 } }),
        mkComp('v52', COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, '-QM1', { valveConfig: vCfg }),
        mkComp('tc', COMPONENT_TYPE_IDS.PNEU_THROTTLE_CHECK, '-RZ1', { params: { openingPct: throttlePct, nominalFlowLMin: 400 } }),
        mkComp('cyl', COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, '-MM1', { cylinderConfig: cCfg })
      );
      page.wires.push(
        mkWire('w1', 'pneumatic', 'sup', '1', 'v52', '1'),
        mkWire('w2', 'pneumatic', 'v52', '4', 'cyl', 'A'),
        // Meter-out: port 2 -> tc.1 -> tc.2 -> cyl.B (exhaust from B->tc.2->tc.1 is throttled!)
        mkWire('w3', 'pneumatic', 'v52', '2', 'tc', '1'),
        mkWire('w4', 'pneumatic', 'tc', '2', 'cyl', 'B')
      );

      const solver = new PneumaticSolver(page);
      // Pre-pressurize rest state (chamber B filled to 6 bar via v52 box 0: 1->2 -> tc free flow -> cyl.B)
      for (let i = 0; i < 60; i++) {
        solver.step(0.004, pInputs());
      }
      let timeTo90Mm = 999;
      for (let i = 1; i <= 500; i++) {
        const res = solver.step(0.004, pInputs({ manualStates: new Map([['v52', true]]) }));
        const pos = res.components.cyl!.positionMm!;
        if (pos >= 90 && timeTo90Mm === 999) {
          timeTo90Mm = i * 0.004;
          break;
        }
      }
      return timeTo90Mm;
    };

    const tFast = runCylinder(100);
    const tSlow = runCylinder(5);
    assert.ok(tFast < 1.0, `Expected fast extension < 1.0s, got ${tFast}s`);
    assert.ok(tSlow > tFast * 1.5, `Expected throttled extension (${tSlow}s) strictly slower than unthrottled (${tFast}s)`);
  });

  it('verifies Shuttle (OR), Two-Pressure (AND), Two-Hand Start window, and Venturi vacuum', () => {
    // Shuttle OR + Two-Pressure AND
    const page = createEmptyPage({ name: 'Logic' });
    page.components.push(
      mkComp('s1', COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, 'S1', { params: { pressureBar: 6 } }),
      mkComp('vA', COMPONENT_TYPE_IDS.PNEU_VALVE_3_2, 'V1'),
      mkComp('vB', COMPONENT_TYPE_IDS.PNEU_VALVE_3_2, 'V2'),
      mkComp('orV', COMPONENT_TYPE_IDS.PNEU_SHUTTLE_OR, 'OR1'),
      mkComp('andV', COMPONENT_TYPE_IDS.PNEU_TWO_PRESSURE_AND, 'AND1'),
      mkComp('th', COMPONENT_TYPE_IDS.PNEU_TWO_HAND_START, 'TH1', { params: { simultaneityWindowS: 0.4 } }),
      mkComp('mOr', COMPONENT_TYPE_IDS.PNEU_MANOMETER, 'M1'),
      mkComp('mAnd', COMPONENT_TYPE_IDS.PNEU_MANOMETER, 'M2'),
      mkComp('mTh', COMPONENT_TYPE_IDS.PNEU_MANOMETER, 'M3'),
      mkComp('vac', COMPONENT_TYPE_IDS.PNEU_VACUUM_GENERATOR, 'VAC1', { params: { maxVacuumBar: 0.85 } }),
      mkComp('cup', COMPONENT_TYPE_IDS.PNEU_SUCTION_CUP, 'CUP1', { params: { diameterMm: 50 } }),
      mkComp('vsw', COMPONENT_TYPE_IDS.PNEU_VACUUM_SWITCH, 'VSW1', { params: { thresholdBar: 0.5 } })
    );
    page.wires.push(
      mkWire('w1', 'pneumatic', 's1', '1', 'vA', '1'),
      mkWire('w2', 'pneumatic', 's1', '1', 'vB', '1'),
      mkWire('w3', 'pneumatic', 'vA', '2', 'orV', '1'),
      mkWire('w4', 'pneumatic', 'vB', '2', 'orV', '1b'),
      mkWire('w5', 'pneumatic', 'orV', '2', 'mOr', '1'),
      mkWire('w6', 'pneumatic', 'vA', '2', 'andV', '1'),
      mkWire('w7', 'pneumatic', 'vB', '2', 'andV', '1b'),
      mkWire('w8', 'pneumatic', 'andV', '2', 'mAnd', '1'),
      mkWire('w9', 'pneumatic', 'vA', '2', 'th', '1'),
      mkWire('w10', 'pneumatic', 'vB', '2', 'th', '1b'),
      mkWire('w11', 'pneumatic', 'th', '2', 'mTh', '1'),
      mkWire('w12', 'pneumatic', 'vA', '2', 'vac', '1'),
      mkWire('w13', 'pneumatic', 'vac', '1v', 'cup', '1v'),
      mkWire('w14', 'pneumatic', 'vac', '1v', 'vsw', '1v')
    );

    const solver = new PneumaticSolver(page);

    // Only A pressed for 0.6s -> OR high, AND low, Two-Hand low (and window expired!), Vacuum builds!
    let res = solver.step(0.01, pInputs({ manualStates: new Map([['vA', true]]) }));
    for (let i = 0; i < 60; i++) {
      res = solver.step(0.01, pInputs({ manualStates: new Map([['vA', true]]) }));
    }
    assert.ok(res.components.mOr!.pressureBar! > 4.0, 'OR should be pressurized with only A');
    assert.ok(res.components.mAnd!.pressureBar! < 0.5, 'AND should be low with only A');
    assert.ok(res.components.vac!.vacuumBar! < -0.55, `Expected vacuum < -0.55 bar, got ${res.components.vac!.vacuumBar}`);
    assert.ok(res.components.cup!.forceN! > 80, `Expected suction cup force > 80 N, got ${res.components.cup!.forceN}`);
    assert.equal(res.components.vsw!.actuated, true);

    // Now press B after 0.6s delay -> AND goes high, but Two-Hand MUST reject (> 0.4s stagger!)
    for (let i = 0; i < 40; i++) {
      res = solver.step(0.01, pInputs({ manualStates: new Map([['vA', true], ['vB', true]]) }));
    }
    assert.ok(res.components.mAnd!.pressureBar! > 4.0, 'AND should be high with A & B');
    assert.ok(res.components.mTh!.pressureBar! < 0.5, 'Two-hand start MUST block staggered press > 0.4s');

    // Release both, then press A & B simultaneously -> Two-Hand passes!
    for (let i = 0; i < 30; i++) solver.step(0.01, pInputs());
    for (let i = 0; i < 40; i++) {
      res = solver.step(0.01, pInputs({ manualStates: new Map([['vA', true], ['vB', true]]) }));
    }
    assert.ok(res.components.mTh!.pressureBar! > 4.0, 'Two-hand start should output pressure on simultaneous press');
  });

  it('respects valve stuck_position fault injection', () => {
    const page = createEmptyPage({ name: 'Fault' });
    page.components.push(
      mkComp('s1', COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, 'S1', { params: { pressureBar: 6 } }),
      mkComp('v32', COMPONENT_TYPE_IDS.PNEU_VALVE_3_2, 'V1'),
      mkComp('m1', COMPONENT_TYPE_IDS.PNEU_MANOMETER, 'M1')
    );
    page.wires.push(
      mkWire('w1', 'pneumatic', 's1', '1', 'v32', '1'),
      mkWire('w2', 'pneumatic', 'v32', '2', 'm1', '1')
    );
    const fault: FaultInjection = {
      id: 'f1',
      componentId: 'v32',
      faultType: 'stuck_position',
      severity: 1,
      active: true,
      hidden: false,
      repaired: false,
      description: 'Stuck spool',
    };
    const solver = new PneumaticSolver(page);
    let res = solver.step(0.01, pInputs({ manualStates: new Map([['v32', true]]), faultsByComponent: new Map([['v32', [fault]]]) }));
    for (let i = 0; i < 30; i++) {
      res = solver.step(0.01, pInputs({ manualStates: new Map([['v32', true]]), faultsByComponent: new Map([['v32', [fault]]]) }));
    }
    assert.ok(res.components.m1!.pressureBar! < 0.2, 'Stuck valve should not switch when pressed');
  });
});

describe('HydraulicSolver (bulk modulus, viscosity, relief & heavy load)', () => {
  it('clamps pump pressure via pressure relief valve and lifts 10 kN hydraulic cylinder load', () => {
    const page = createEmptyPage({ name: 'HydPress' });
    const vCfg = defaultValve(4, 3, 'closed', { nominalFlowLMin: 40, leftSolenoid: true, rightSolenoid: true });
    vCfg.boxes = buildValveBoxes(4, 3, 'closed');
    const cCfg = defaultCylinder('double', { boreMm: 63, rodMm: 36, strokeMm: 200, pistonMassKg: 10, externalLoadN: 10_000 });

    page.components.push(
      mkComp('pump', COMPONENT_TYPE_IDS.HYD_PUMP_FIXED, 'P1', { params: { flowLMin: 15, maxPressureBar: 200 } }),
      mkComp('tank', COMPONENT_TYPE_IDS.HYD_TANK, 'T1'),
      mkComp('relief', COMPONENT_TYPE_IDS.HYD_PRESSURE_RELIEF, 'PR1', { params: { setPressureBar: 80, nominalFlowLMin: 80 } }),
      mkComp('v43', COMPONENT_TYPE_IDS.HYD_VALVE_4_3, 'WV1', { valveConfig: vCfg }),
      mkComp('cyl', COMPONENT_TYPE_IDS.HYD_CYL_DOUBLE, 'C1', { cylinderConfig: cCfg })
    );
    page.wires.push(
      mkWire('w1', 'hydraulic', 'pump', 'P', 'relief', 'P'),
      mkWire('w2', 'hydraulic', 'relief', 'T', 'tank', 'T'),
      mkWire('w3', 'hydraulic', 'pump', 'P', 'v43', 'P'),
      mkWire('w4', 'hydraulic', 'v43', 'T', 'tank', 'T'),
      mkWire('w5', 'hydraulic', 'v43', 'A', 'cyl', 'A'),
      mkWire('w6', 'hydraulic', 'v43', 'B', 'cyl', 'B')
    );

    const solver = new HydraulicSolver(page);

    // Closed center: pump dead-heads against relief valve -> pressure stabilizes cleanly near 80 bar
    let res = solver.step(0.005, hInputs());
    for (let i = 0; i < 80; i++) {
      res = solver.step(0.005, hInputs());
    }
    const pClosed = res.components.pump!.pressureBar!;
    assert.ok(pClosed >= 75 && pClosed <= 92, `Expected relief valve clamping near 80 bar, got ${pClosed.toFixed(1)} bar`);

    // Actuate valve left (P->A, B->T): 80 bar on 63mm bore gives ~24.9 kN >> 10 kN load -> lifts smoothly!
    for (let i = 0; i < 120; i++) {
      res = solver.step(0.005, hInputs({ manualStates: new Map([['v43', true]]) }));
    }
    assert.ok(res.components.cyl!.positionMm! > 30, `Expected hydraulic cylinder to lift 10kN load > 30mm, got ${res.components.cyl!.positionMm}`);
    assert.ok(res.components.cyl!.forceN! > 10_000, `Expected hydraulic force > 10kN, got ${res.components.cyl!.forceN}`);
  });
});
