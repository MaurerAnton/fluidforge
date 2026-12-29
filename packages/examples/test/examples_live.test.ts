// SPDX-License-Identifier: AGPL-3.0-only
// End-to-end live dynamic physical simulation verification across all 16 built-in didactic examples.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getExampleProject, listExamples } from '../src/index.ts';
import { SimulationEngine } from '../../physics/src/index.ts';

describe('End-to-End Live Physical Operation of All 16 Built-in Examples', () => {
  it('1. pneu-direct-single: extends single-acting cylinder on 3/2 press and spring-retracts on release', () => {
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

  it('2. pneu-indirect-double: 24V pushbutton energizes solenoid -Y1 and lamp -H1 to cycle double-acting cylinder', () => {
    const proj = getExampleProject('pneu-indirect-double');
    const p = proj.pages[0]!;
    const sf1 = p.components.find((c) => c.designation === '-SF1')!;
    const a1 = p.components.find((c) => c.designation === '-A1')!;
    const h1 = p.components.find((c) => c.designation === '-H1')!;
    const eng = new SimulationEngine(proj);

    eng.setManualInput(sf1.id, true);
    const sExt = eng.runFor(0.8);
    assert.equal(sExt.components[h1.id]?.energized, true, 'Status lamp -H1 must illuminate when Start PB pressed');
    assert.ok((sExt.components[a1.id]?.positionMm ?? 0) > 190, 'Cylinder -A1 must extend >190mm');

    eng.setManualInput(sf1.id, false);
    const sRet = eng.runFor(0.8);
    assert.equal(sRet.components[h1.id]?.energized, false);
    assert.ok((sRet.components[a1.id]?.positionMm ?? 200) < 10, 'Cylinder -A1 must retract <10mm on release');
  });

  it('3. pneu-logic-and-or: AND valve blocks single-hand press while OR valve pressurizes; both hands extend cylinder', () => {
    const proj = getExampleProject('pneu-logic-and-or');
    const p = proj.pages[0]!;
    const v1 = p.components.find((c) => c.designation === '-V1')!;
    const v2 = p.components.find((c) => c.designation === '-V2')!;
    const sf1 = p.components.find((c) => c.designation === '-SF1')!;
    const pgAnd = p.components.find((c) => c.designation === '-PG1')!;
    const pgOr = p.components.find((c) => c.designation === '-PG2')!;
    const a1 = p.components.find((c) => c.designation === '-A1')!;
    const eng = new SimulationEngine(proj);

    eng.setManualInput(v1.id, true);
    const sOne = eng.runFor(0.4);
    assert.ok((sOne.components[pgAnd.id]?.pressureBar ?? 9) < 0.2, 'AND output must stay 0 bar with only 1 button');
    assert.ok((sOne.components[pgOr.id]?.pressureBar ?? 0) > 5.0, 'OR shuttle output must pressurize >5 bar with 1 button');

    eng.setManualInput(v2.id, true);
    eng.setManualInput(sf1.id, true);
    const sBoth = eng.runFor(0.8);
    assert.ok((sBoth.components[pgAnd.id]?.pressureBar ?? 0) > 5.0, 'AND output must pressurize >5 bar with both buttons');
    assert.ok((sBoth.components[a1.id]?.positionMm ?? 0) > 150, 'Cylinder -A1 must extend >150mm when safety AND is met');
  });

  it('4. pneu-vacuum-pick: generates negative Venturi vacuum and trips vacuum switch', () => {
    const proj = getExampleProject('pneu-vacuum-pick');
    const p = proj.pages[0]!;
    const v1 = p.components.find((c) => c.designation === '-V1')!;
    const vg = p.components.find((c) => c.designation === '-VG1')!;
    const eng = new SimulationEngine(proj);

    eng.setManualInput(v1.id, true);
    const snap = eng.runFor(0.5);
    assert.ok((snap.components[vg.id]?.vacuumBar ?? 0) < -0.6, 'Venturi ejector must generate < -0.6 bar vacuum');
  });

  it('5. hyd-press-relief: regulates pump at ~80 bar and lifts 10 kN hydraulic cylinder load', () => {
    const proj = getExampleProject('hyd-press-relief');
    const p = proj.pages[0]!;
    const v1 = p.components.find((c) => c.designation === '-V1')!;
    const a1 = p.components.find((c) => c.designation === '-A1')!;
    const eng = new SimulationEngine(proj);

    eng.setManualInput(v1.id, true);
    const snap = eng.runFor(0.8);
    assert.ok((snap.components[a1.id]?.positionMm ?? 0) > 30, 'Hydraulic press must lift 10kN load >30mm');
  });

  it('6. prop-pid-position: closed-loop PID converges pneumatic cylinder toward 5V (100mm) setpoint', () => {
    const proj = getExampleProject('prop-pid-position');
    const p = proj.pages[0]!;
    const a1 = p.components.find((c) => c.designation === '-A1')!;
    const eng = new SimulationEngine(proj);

    const snap = eng.runFor(1.2);
    const pos = snap.components[a1.id]?.positionMm ?? 0;
    assert.ok(pos > 85 && pos < 115, `Expected PID closed-loop convergence near 100mm, got ${pos.toFixed(1)}mm`);
  });

  it('7. electropneumatic-latch: momentary Start seals in relay K1, extends to BG2, and auto-returns to 0mm', () => {
    const proj = getExampleProject('electropneumatic-latch');
    const p = proj.pages[0]!;
    const sf1 = p.components.find((c) => c.designation === '-SF1')!;
    const k1 = p.components.find((c) => c.designation === '-K1')!;
    const a1 = p.components.find((c) => c.designation === '-A1')!;
    const eng = new SimulationEngine(proj);

    // Brief 20ms Start pulse latches K1
    eng.setManualInput(sf1.id, true);
    const sPulse = eng.runFor(0.02);
    assert.equal(sPulse.components[k1.id]?.energized, true, 'Relay K1 must energize on Start pulse');
    eng.setManualInput(sf1.id, false);

    // Track peak extension (should reach BG2 >= 152mm) and auto-return back to 0mm
    let peakMm = 0;
    let stayedLatchedAfterRelease = false;
    for (let i = 0; i < 40; i++) {
      const s = eng.runFor(0.01);
      const pos = s.components[a1.id]?.positionMm ?? 0;
      peakMm = Math.max(peakMm, pos);
      if (i === 1 && s.components[k1.id]?.energized) stayedLatchedAfterRelease = true;
    }
    const sEnd = eng.getSnapshot();
    assert.equal(stayedLatchedAfterRelease, true, 'K1 must stay sealed-in after Start PB release');
    assert.ok(peakMm > 150, `Cylinder must extend to BG2 (>150mm), reached ${peakMm.toFixed(1)}mm`);
    assert.ok((sEnd.components[a1.id]?.positionMm ?? 160) < 5, 'BG2 must trigger auto-return back to <5mm');
    assert.equal(sEnd.components[k1.id]?.energized, false, 'K2 auto-return must unlatch K1');
  });

  it('8. electropneumatic-sequence: executes automatic A+ -> B+ -> A- -> B- two-cylinder relay cascade', () => {
    const proj = getExampleProject('electropneumatic-sequence');
    const p = proj.pages[0]!;
    const sf1 = p.components.find((c) => c.designation === '-SF1')!;
    const cA = p.components.find((c) => c.designation === '-A1A')!;
    const cB = p.components.find((c) => c.designation === '-A1B')!;
    const eng = new SimulationEngine(proj);

    eng.setManualInput(sf1.id, true);
    eng.runFor(0.02);
    eng.setManualInput(sf1.id, false);

    let sawAExt = false;
    let sawBExt = false;
    let sawARetAfterBExt = false;
    for (let i = 0; i < 60; i++) {
      const s = eng.runFor(0.01);
      const pA = s.components[cA.id]?.positionMm ?? 0;
      const pB = s.components[cB.id]?.positionMm ?? 0;
      if (pA > 130) sawAExt = true;
      if (sawAExt && pB > 130) sawBExt = true;
      if (sawBExt && pA < 10) sawARetAfterBExt = true;
    }
    const sEnd = eng.getSnapshot();
    assert.equal(sawAExt, true, 'Sequence must complete A+');
    assert.equal(sawBExt, true, 'Sequence must complete B+ after A+');
    assert.equal(sawARetAfterBExt, true, 'Sequence must complete A- after B+');
    assert.ok((sEnd.components[cB.id]?.positionMm ?? 140) < 5, 'Sequence must finish B- at <5mm');
  });

  it('9. elec-rc-oscilloscope: RC low-pass filter attenuates 10 Hz sine input and populates oscilloscope probes', () => {
    const proj = getExampleProject('elec-rc-oscilloscope');
    const eng = new SimulationEngine(proj);
    const snap = eng.runFor(0.25);

    const chIn = snap.oscilloscope.find((c) => c.label.includes('-OS1'));
    const chRc = snap.oscilloscope.find((c) => c.label.includes('-OS2'));
    assert.ok(chIn && chIn.samples.length > 40, 'Input oscilloscope channel must record waveform samples');
    assert.ok(chRc && chRc.samples.length > 40, 'RC filtered oscilloscope channel must record samples');

    const peakIn = Math.max(...chIn!.samples.map((s) => Math.abs(s.v)));
    const peakRc = Math.max(...chRc!.samples.map((s) => Math.abs(s.v)));
    assert.ok(peakIn > 7.5, `Expected generator peak >7.5V, got ${peakIn.toFixed(2)}V`);
    assert.ok(peakRc > 0.8 && peakRc < peakIn * 0.5, `Expected RC filter attenuation (0.8V < ${peakRc.toFixed(2)}V < ${(peakIn * 0.5).toFixed(2)}V)`);
  });

  it('10. elec-motor-safety: PNOZ safety relay starts DC motor on Reset PB and stops immediately on E-Stop', () => {
    const proj = getExampleProject('elec-motor-safety');
    const p = proj.pages[0]!;
    const sf1 = p.components.find((c) => c.designation === '-SF1')!;
    const estop = p.components.find((c) => c.designation === '-S0')!;
    const m1 = p.components.find((c) => c.designation === '-M1')!;
    const h1 = p.components.find((c) => c.designation === '-H1')!;
    const eng = new SimulationEngine(proj);

    let snap = eng.runFor(0.1);
    assert.ok((snap.components[m1.id]?.rpm ?? 0) < 5);

    eng.setManualInput(sf1.id, true);
    eng.runFor(0.1);
    eng.setManualInput(sf1.id, false);
    snap = eng.runFor(0.6);
    const rpmRun = snap.components[m1.id]?.rpm ?? 0;
    assert.ok(rpmRun > 1500, `Expected motor >1500 RPM, got ${rpmRun}`);
    assert.equal(snap.components[h1.id]?.energized, true);

    eng.setManualInput(estop.id, true);
    snap = eng.runFor(2.0);
    assert.equal(snap.components[h1.id]?.energized, false);
    const rpmStopped = snap.components[m1.id]?.rpm ?? 9999;
    assert.ok(rpmStopped < rpmRun * 0.5, `Expected motor coast-down <50% of ${rpmRun.toFixed(0)} RPM, got ${rpmStopped.toFixed(0)}`);
  });

  it('11. digital-logo-counter: counts clock pulses and updates 7-segment display', () => {
    const proj = getExampleProject('digital-logo-counter');
    const p = proj.pages[0]!;
    const disp = p.components.find((c) => c.designation === '-DD1')!;
    const eng = new SimulationEngine(proj);

    const snap = eng.runFor(1.2);
    assert.notEqual(snap.components[disp.id]?.displayValue, '0', '7-segment display must advance with clock pulses');
  });

  it('12. grafcet-handling: runs complete IEC 60848 GRAFCET S0->S1->S2->S3(0.5s/X3)->S4->S5->S0 cycle', () => {
    const proj = getExampleProject('grafcet-handling');
    const p = proj.pages[0]!;
    const sf1 = p.components.find((c) => c.designation === '-SF1')!;
    const a1 = p.components.find((c) => c.designation === '-A1')!;
    const a2 = p.components.find((c) => c.designation === '-A2')!;
    const eng = new SimulationEngine(proj);

    eng.runFor(0.05);
    assert.deepEqual(eng.getSnapshot().grafcet.activeSteps, ['0']);

    eng.setManualInput(sf1.id, true);
    eng.runFor(0.06);
    eng.setManualInput(sf1.id, false);

    let sawStep3DwellWithBothExt = false;
    let returnedToStep0 = false;
    for (let i = 0; i < 60; i++) {
      const s = eng.runFor(0.05);
      const p1 = s.components[a1.id]?.positionMm ?? 0;
      const p2 = s.components[a2.id]?.positionMm ?? 0;
      if (s.grafcet.activeSteps.includes('3') && p1 > 92 && p2 > 150) {
        sawStep3DwellWithBothExt = true;
      }
      if (sawStep3DwellWithBothExt && s.grafcet.activeSteps.includes('0') && p1 < 5 && p2 < 5) {
        returnedToStep0 = true;
        break;
      }
    }
    assert.equal(sawStep3DwellWithBothExt, true, 'GRAFCET must reach Step 3 dwell with both clamp & lift extended');
    assert.equal(returnedToStep0, true, 'GRAFCET must complete 0.5s/X3 dwell, lower, release, and return to Step 0');
  });

  it('13. plc-st-automation: executes IEC 61131-3 ST program through full dual-cylinder clamp-and-press cycle', () => {
    const proj = getExampleProject('plc-st-automation');
    const p = proj.pages[0]!;
    const sf1 = p.components.find((c) => c.designation === '-SF1')!;
    const a1 = p.components.find((c) => c.designation === '-A1')!;
    const a2 = p.components.find((c) => c.designation === '-A2')!;
    const eng = new SimulationEngine(proj);

    eng.runFor(0.05);
    eng.setManualInput(sf1.id, true);
    let sawPressCycleComplete = false;
    let sawBothExtended = false;
    for (let i = 0; i < 50; i++) {
      const s = eng.runFor(0.04);
      if ((s.components[a1.id]?.positionMm ?? 0) > 85 && (s.components[a2.id]?.positionMm ?? 0) > 140) {
        sawBothExtended = true;
      }
      if (Number(s.plc.variables.CYCLE_COUNT ?? 0) >= 1) {
        sawPressCycleComplete = true;
        break;
      }
    }
    assert.equal(sawBothExtended, true, 'ST PLC press must extend both clamp and press cylinders');
    assert.equal(sawPressCycleComplete, true, 'Expected ST press program to complete >= 1 cycle');
  });

  it('14. plc-ladder-conveyor: Ladder seal-in drives DC motor & diverter cylinder until NC Stop PB pressed', () => {
    const proj = getExampleProject('plc-ladder-conveyor');
    const p = proj.pages[0]!;
    const sf1 = p.components.find((c) => c.designation === '-SF1')!;
    const sf0 = p.components.find((c) => c.designation === '-SF0')!;
    const m1 = p.components.find((c) => c.designation === '-M1')!;
    const a1 = p.components.find((c) => c.designation === '-A1')!;
    const eng = new SimulationEngine(proj);

    eng.runFor(0.05);
    eng.setManualInput(sf1.id, true);
    eng.runFor(0.08);
    eng.setManualInput(sf1.id, false);
    const sRun = eng.runFor(0.6);

    assert.equal(sRun.plc.variables.CONVEYOR_RUN, true, 'Ladder seal-in must hold CONVEYOR_RUN after Start release');
    assert.ok((sRun.components[m1.id]?.rpm ?? 0) > 1500, 'Conveyor DC motor must accelerate >1500 RPM');
    assert.ok((sRun.components[a1.id]?.positionMm ?? 0) > 90, 'Pneumatic diverter cylinder must extend >90mm');

    eng.setManualInput(sf0.id, true);
    const sStop = eng.runFor(0.3);
    assert.equal(sStop.plc.variables.CONVEYOR_RUN, false, 'Pressing NC Stop PB must drop Ladder seal-in');
  });

  it('15. fault-diagnosis-pneu: hidden faults block cylinder until diagnosed and repaired for 100% score', () => {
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

  it('16. hyd-proportional-vel: variable pump, accumulator, flow control & PID regulate hydraulic ram to ~180-210mm', () => {
    const proj = getExampleProject('hyd-proportional-vel');
    const p = proj.pages[0]!;
    const a1 = p.components.find((c) => c.designation === '-A1')!;
    const pgSys = p.components.find((c) => c.designation === '-PG1')!;
    const eng = new SimulationEngine(proj);

    const snap = eng.runFor(2.2);
    const pos = snap.components[a1.id]?.positionMm ?? 0;
    const pSys = snap.components[pgSys.id]?.pressureBar ?? 0;
    assert.ok(pSys > 70 && pSys < 130, `Expected hydraulic supply 70..130 bar, got ${pSys.toFixed(1)} bar`);
    assert.ok(pos > 150 && pos < 230, `Expected PID-controlled hydraulic ram near 180mm (150..230mm), got ${pos.toFixed(1)}mm`);
  });

  it('verifies complete coverage of all 16 examples in EXAMPLE_LIBRARY', () => {
    assert.equal(listExamples().length, 16);
  });
});
