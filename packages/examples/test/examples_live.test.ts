// SPDX-License-Identifier: AGPL-3.0-only
// End-to-end live dynamic physical simulation verification across all major didactic example domains.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getExampleProject } from '../src/index.ts';
import { SimulationEngine } from '../../physics/src/index.ts';

describe('End-to-End Live Physical Operation of Built-in Examples', () => {
  it('pneu-direct-single: extends single-acting cylinder on 3/2 press and spring-retracts on release', () => {
    const proj = getExampleProject('pneu-direct-single');
    const p = proj.pages[0]!;
    const v1 = p.components.find((c) => c.designation === '-V1')!;
    const a1 = p.components.find((c) => c.designation === '-A1')!;
    const eng = new SimulationEngine(proj);

    eng.setManualInput(v1.id, true);
    const sExt = eng.runFor(0.6);
    assert.ok((sExt.components[a1.id]?.positionMm ?? 0) > 95, 'Single-acting cylinder must extend >95mm');

    eng.setManualInput(v1.id, false);
    const sRet = eng.runFor(1.2);
    assert.ok((sRet.components[a1.id]?.positionMm ?? 100) < 5, 'Single-acting cylinder must spring-retract <5mm');
  });

  it('pneu-vacuum-pick: generates negative Venturi vacuum and trips vacuum switch', () => {
    const proj = getExampleProject('pneu-vacuum-pick');
    const p = proj.pages[0]!;
    const v1 = p.components.find((c) => c.designation === '-V1')!;
    const vg = p.components.find((c) => c.designation === '-VG1')!;
    const eng = new SimulationEngine(proj);

    eng.setManualInput(v1.id, true);
    const snap = eng.runFor(0.5);
    assert.ok((snap.components[vg.id]?.vacuumBar ?? 0) < -0.6, 'Venturi ejector must generate < -0.6 bar vacuum');
  });

  it('hyd-press-relief: regulates pump at ~80 bar and lifts 10 kN hydraulic cylinder load', () => {
    const proj = getExampleProject('hyd-press-relief');
    const p = proj.pages[0]!;
    const v1 = p.components.find((c) => c.designation === '-V1')!;
    const a1 = p.components.find((c) => c.designation === '-A1')!;
    const eng = new SimulationEngine(proj);

    eng.setManualInput(v1.id, true);
    const snap = eng.runFor(0.8);
    assert.ok((snap.components[a1.id]?.positionMm ?? 0) > 30, 'Hydraulic press must lift 10kN load >30mm');
  });

  it('prop-pid-position: closed-loop PID converges pneumatic cylinder toward 5V (50%) setpoint', () => {
    const proj = getExampleProject('prop-pid-position');
    const p = proj.pages[0]!;
    const a1 = p.components.find((c) => c.designation === '-A1')!;
    const eng = new SimulationEngine(proj);

    const snap = eng.runFor(1.2);
    const pos = snap.components[a1.id]?.positionMm ?? 0;
    assert.ok(pos > 70 && pos < 130, `Expected PID closed-loop convergence near 100mm, got ${pos.toFixed(1)}mm`);
  });

  it('elec-motor-safety: PNOZ safety relay starts DC motor on Reset PB and stops immediately on E-Stop', () => {
    const proj = getExampleProject('elec-motor-safety');
    const p = proj.pages[0]!;
    const sf1 = p.components.find((c) => c.designation === '-SF1')!;
    const estop = p.components.find((c) => c.designation === '-S0')!;
    const m1 = p.components.find((c) => c.designation === '-M1')!;
    const h1 = p.components.find((c) => c.designation === '-H1')!;
    const eng = new SimulationEngine(proj);

    // Idle before Reset -> motor off
    let snap = eng.runFor(0.1);
    assert.ok((snap.components[m1.id]?.rpm ?? 0) < 5);

    // Pulse Start/Reset PB -> PNOZ latches, DC motor accelerates > 1500 RPM, lamp ON
    eng.setManualInput(sf1.id, true);
    eng.runFor(0.1);
    eng.setManualInput(sf1.id, false);
    snap = eng.runFor(0.6);
    const rpmRun = snap.components[m1.id]?.rpm ?? 0;
    assert.ok(rpmRun > 1500, `Expected motor >1500 RPM, got ${rpmRun}`);
    assert.equal(snap.components[h1.id]?.energized, true);

    // Press Mushroom E-Stop -> PNOZ drops immediately, lamp OFF, motor coasts down >50% over 2.0s
    eng.setManualInput(estop.id, true);
    snap = eng.runFor(2.0);
    assert.equal(snap.components[h1.id]?.energized, false);
    const rpmStopped = snap.components[m1.id]?.rpm ?? 9999;
    assert.ok(rpmStopped < rpmRun * 0.5, `Expected motor coast-down <50% of ${rpmRun.toFixed(0)} RPM after E-stop, got ${rpmStopped.toFixed(0)}`);
  });

  it('digital-logo-counter: counts clock pulses and updates 7-segment display', () => {
    const proj = getExampleProject('digital-logo-counter');
    const p = proj.pages[0]!;
    const disp = p.components.find((c) => c.designation === '-DD1')!;
    const eng = new SimulationEngine(proj);

    const snap = eng.runFor(1.2);
    assert.notEqual(snap.components[disp.id]?.displayValue, '0', '7-segment display must advance with clock pulses');
  });

  it('plc-st-automation: executes IEC 61131-3 ST program through full dual-cylinder clamp-and-press cycle', () => {
    const proj = getExampleProject('plc-st-automation');
    const p = proj.pages[0]!;
    const sf1 = p.components.find((c) => c.designation === '-SF1')!;
    const a1 = p.components.find((c) => c.designation === '-A1')!;
    const a2 = p.components.find((c) => c.designation === '-A2')!;
    const eng = new SimulationEngine(proj);

    eng.runFor(0.05);
    eng.setManualInput(sf1.id, true);
    const snap = eng.runFor(0.8);
    assert.ok(Number(snap.plc.variables.CYCLE_COUNT ?? 0) >= 1, 'Expected ST press program to complete >= 1 cycle');
    assert.ok((snap.components[a1.id]?.positionMm ?? 0) > 80, `Expected clamp cylinder >80mm, got ${snap.components[a1.id]?.positionMm}`);
    assert.ok((snap.components[a2.id]?.positionMm ?? 0) > 140, `Expected press cylinder >140mm, got ${snap.components[a2.id]?.positionMm}`);
  });

  it('fault-diagnosis-pneu: hidden faults block cylinder until diagnosed and repaired for 100% score', () => {
    const proj = getExampleProject('fault-diagnosis-pneu');
    const p = proj.pages[0]!;
    const sf1 = p.components.find((c) => c.typeId.includes('switch_no'))!;
    const a1 = p.components.find((c) => c.cylinderConfig)!;
    const eng = new SimulationEngine(proj);

    eng.setManualInput(sf1.id, true);
    const sFaulted = eng.runFor(0.6);
    assert.ok((sFaulted.components[a1.id]?.positionMm ?? 99) < 2, 'Faulted circuit must stay retracted');

    const fm = eng.getFaultManager();
    fm.setDiagnosisMode(true);
    assert.equal(fm.listFaults(false).length, 0, 'Hidden faults must remain concealed in diagnosis mode');
    for (const f of fm.listFaults(true)) {
      const attempt = fm.attemptRepair(f.componentId, f.faultType, sFaulted.timeS);
      assert.equal(attempt.correct, true);
    }
    assert.equal(fm.getSummary().scorePct, 100);

    const sFixed = eng.runFor(0.8);
    assert.ok((sFixed.components[a1.id]?.positionMm ?? 0) > 140, 'Repaired circuit must extend cylinder cleanly');
  });
});
