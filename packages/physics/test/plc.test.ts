// SPDX-License-Identifier: AGPL-3.0-only
// Verification test suite for IEC 61131-3 Structured Text and Ladder Diagram engines.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { LadderRung } from '../../core/src/types.ts';
import {
  MAX_LOOP_ITERATIONS,
  StructuredTextEngine,
} from '../src/plc/st_engine.ts';
import { LadderEngine } from '../src/plc/ladder_engine.ts';

describe('StructuredTextEngine', () => {
  it('parses declarations, comments, and TIME initializers', () => {
    const src = `
      (* Header comment
         across multiple lines *)
      PROGRAM InitTest
      VAR
        FLAG : BOOL := TRUE; // line comment
        COUNT : INT := 42;
        BIG : DINT := 100000;
        GAIN : REAL := 2.5;
        DELAY_A : TIME := T#500ms;
        DELAY_B : TIME := T#1.5s;
        DELAY_C : TIME := TIME#2m5s;
      END_VAR
      VAR_INPUT
        IN_X : BOOL := FALSE;
      END_VAR
      VAR_OUTPUT
        OUT_Y : REAL := 0.0;
      END_VAR
      OUT_Y := GAIN + INT_TO_REAL(COUNT);
      END_PROGRAM
    `;

    const engine = new StructuredTextEngine(src);
    const res = engine.scan(10);
    assert.deepEqual(res.errors, []);
    assert.equal(engine.getVariable('FLAG'), true);
    assert.equal(engine.getVariable('COUNT'), 42);
    assert.equal(engine.getVariable('BIG'), 100000);
    assert.equal(engine.getVariable('DELAY_A'), 500);
    assert.equal(engine.getVariable('DELAY_B'), 1500);
    assert.equal(engine.getVariable('DELAY_C'), 125000);
    assert.equal(engine.getVariable('OUT_Y'), 44.5);
  });

  it('evaluates IF / ELSIF / ELSE branches correctly', () => {
    const src = `
      VAR
        X : INT := 0;
        MODE : INT := 0;
      END_VAR
      IF X > 10 THEN
        MODE := 3;
      ELSIF X > 5 THEN
        MODE := 2;
      ELSIF X > 0 THEN
        MODE := 1;
      ELSE
        MODE := 0;
      END_IF;
    `;
    const engine = new StructuredTextEngine(src);
    assert.equal(engine.scan(10, { X: 15 }).errors.length, 0);
    assert.equal(engine.getVariable('MODE'), 3);
    assert.equal(engine.scan(10, { X: 7 }).errors.length, 0);
    assert.equal(engine.getVariable('MODE'), 2);
    assert.equal(engine.scan(10, { X: 3 }).errors.length, 0);
    assert.equal(engine.getVariable('MODE'), 1);
    assert.equal(engine.scan(10, { X: 0 }).errors.length, 0);
    assert.equal(engine.getVariable('MODE'), 0);
  });

  it('evaluates CASE with single values, comma lists, ranges, and ELSE', () => {
    const src = `
      VAR
        SEL_VAL : INT := 0;
        BAND : INT := 0;
      END_VAR
      CASE SEL_VAL OF
        1, 2:
          BAND := 10;
        3..5:
          BAND := 20;
        -1:
          BAND := -10;
      ELSE
        BAND := 99;
      END_CASE;
    `;
    const engine = new StructuredTextEngine(src);
    engine.scan(10, { SEL_VAL: 2 });
    assert.equal(engine.getVariable('BAND'), 10);
    engine.scan(10, { SEL_VAL: 4 });
    assert.equal(engine.getVariable('BAND'), 20);
    engine.scan(10, { SEL_VAL: -1 });
    assert.equal(engine.getVariable('BAND'), -10);
    engine.scan(10, { SEL_VAL: 42 });
    assert.equal(engine.getVariable('BAND'), 99);
  });

  it('evaluates FOR (including BY, negative step, EXIT), WHILE, and REPEAT loops', () => {
    const src = `
      VAR
        I : INT := 0;
        SUM_FOR : INT := 0;
        SUM_WHILE : INT := 0;
        SUM_REPEAT : INT := 0;
        CNT_BY : INT := 0;
      END_VAR

      (* FOR loop sum 1..5 = 15 *)
      FOR I := 1 TO 5 DO
        SUM_FOR := SUM_FOR + I;
      END_FOR;

      (* FOR loop with EXIT at I = 3 -> 1+2+3 = 6 *)
      CNT_BY := 0;
      FOR I := 1 TO 10 BY 1 DO
        CNT_BY := CNT_BY + I;
        IF I = 3 THEN
          EXIT;
        END_IF;
      END_FOR;

      (* WHILE loop sum 1..4 = 10 *)
      I := 1;
      WHILE I <= 4 DO
        SUM_WHILE := SUM_WHILE + I;
        I := I + 1;
      END_WHILE;

      (* REPEAT loop sum 1..4 = 10 *)
      I := 1;
      REPEAT
        SUM_REPEAT := SUM_REPEAT + I;
        I := I + 1;
      UNTIL I > 4
      END_REPEAT;
    `;
    const engine = new StructuredTextEngine(src);
    const res = engine.scan(10);
    assert.deepEqual(res.errors, []);
    assert.equal(engine.getVariable('SUM_FOR'), 15);
    assert.equal(engine.getVariable('CNT_BY'), 6);
    assert.equal(engine.getVariable('SUM_WHILE'), 10);
    assert.equal(engine.getVariable('SUM_REPEAT'), 10);
  });

  it('evaluates all built-in functions', () => {
    const src = `
      VAR
        R_ABS : REAL := 0.0;
        R_MIN : REAL := 0.0;
        R_MAX : REAL := 0.0;
        R_LIMIT : REAL := 0.0;
        R_SEL_T : REAL := 0.0;
        R_SEL_F : REAL := 0.0;
        R_MUX : REAL := 0.0;
        R_SQRT : REAL := 0.0;
        R_SIN : REAL := 0.0;
        R_COS : REAL := 0.0;
        R_MOD : INT := 0;
        R_INT2R : REAL := 0.0;
        R_R2INT : INT := 0;
        B_NOT : BOOL := FALSE;
        B_AND_FN : BOOL := FALSE;
        B_OR_FN : BOOL := FALSE;
        B_XOR_FN : BOOL := FALSE;
        B_INFIX : BOOL := FALSE;
      END_VAR
      R_ABS := ABS(-7.5);
      R_MIN := MIN(3, 9, -2, 5);
      R_MAX := MAX(3, 9, -2, 5);
      R_LIMIT := LIMIT(0.0, 12.5, 10.0);
      R_SEL_T := SEL(TRUE, 10.0, 20.0);
      R_SEL_F := SEL(FALSE, 10.0, 20.0);
      R_MUX := MUX(1, 100, 200, 300);
      R_SQRT := SQRT(81.0);
      R_SIN := SIN(0.0);
      R_COS := COS(0.0);
      R_MOD := MOD(17, 5);
      R_INT2R := INT_TO_REAL(9);
      R_R2INT := REAL_TO_INT(4.6);
      B_NOT := NOT(FALSE);
      B_AND_FN := AND(TRUE, TRUE, FALSE);
      B_OR_FN := OR(FALSE, FALSE, TRUE);
      B_XOR_FN := XOR(TRUE, FALSE);
      B_INFIX := (5 > 3) AND NOT (1 = 2);
    `;
    const engine = new StructuredTextEngine(src);
    const res = engine.scan(10);
    assert.deepEqual(res.errors, []);
    assert.equal(engine.getVariable('R_ABS'), 7.5);
    assert.equal(engine.getVariable('R_MIN'), -2);
    assert.equal(engine.getVariable('R_MAX'), 9);
    assert.equal(engine.getVariable('R_LIMIT'), 10);
    assert.equal(engine.getVariable('R_SEL_T'), 20);
    assert.equal(engine.getVariable('R_SEL_F'), 10);
    assert.equal(engine.getVariable('R_MUX'), 200);
    assert.equal(engine.getVariable('R_SQRT'), 9);
    assert.equal(engine.getVariable('R_SIN'), 0);
    assert.equal(engine.getVariable('R_COS'), 1);
    assert.equal(engine.getVariable('R_MOD'), 2);
    assert.equal(engine.getVariable('R_INT2R'), 9);
    assert.equal(engine.getVariable('R_R2INT'), 5);
    assert.equal(engine.getVariable('B_NOT'), true);
    assert.equal(engine.getVariable('B_AND_FN'), false);
    assert.equal(engine.getVariable('B_OR_FN'), true);
    assert.equal(engine.getVariable('B_XOR_FN'), true);
    assert.equal(engine.getVariable('B_INFIX'), true);
  });

  it('implements TON on-delay timer accurately across scans', () => {
    const src = `
      VAR
        IN_BIT : BOOL := FALSE;
      END_VAR
      VAR
        T1 : TON;
      END_VAR
      T1(IN := IN_BIT, PT := T#500ms);
      Q_OUT := T1.Q;
      ET_OUT := T1.ET;
    `;
    const engine = new StructuredTextEngine(src);
    // Scan 1: rising edge at t=0
    engine.scan(100, { IN_BIT: true });
    assert.equal(engine.getVariable('Q_OUT'), false);
    assert.equal(engine.getVariable('ET_OUT'), 0);

    // Scan 2: +200ms -> ET = 200
    engine.scan(200, { IN_BIT: true });
    assert.equal(engine.getVariable('Q_OUT'), false);
    assert.equal(engine.getVariable('ET_OUT'), 200);

    // Scan 3: +200ms -> ET = 400
    engine.scan(200, { IN_BIT: true });
    assert.equal(engine.getVariable('Q_OUT'), false);
    assert.equal(engine.getVariable('ET_OUT'), 400);

    // Scan 4: +100ms -> reaches 500ms -> Q = true, ET = 500
    engine.scan(100, { IN_BIT: true });
    assert.equal(engine.getVariable('Q_OUT'), true);
    assert.equal(engine.getVariable('ET_OUT'), 500);

    // Scan 5: IN drops -> resets immediately
    engine.scan(100, { IN_BIT: false });
    assert.equal(engine.getVariable('Q_OUT'), false);
    assert.equal(engine.getVariable('ET_OUT'), 0);
  });

  it('implements TOF off-delay timer accurately across scans', () => {
    const src = `
      VAR
        IN_BIT : BOOL := FALSE;
      END_VAR
      VAR
        T2 : TOF;
      END_VAR
      T2(IN := IN_BIT, PT := T#300ms);
      Q_OUT := T2.Q;
      ET_OUT := T2.ET;
    `;
    const engine = new StructuredTextEngine(src);
    // IN true -> Q immediately true
    engine.scan(10, { IN_BIT: true });
    assert.equal(engine.getVariable('Q_OUT'), true);

    // IN falls at t=0 -> Q remains true, ET = 0
    engine.scan(100, { IN_BIT: false });
    assert.equal(engine.getVariable('Q_OUT'), true);
    assert.equal(engine.getVariable('ET_OUT'), 0);

    // +150ms -> still true, ET = 150
    engine.scan(150, { IN_BIT: false });
    assert.equal(engine.getVariable('Q_OUT'), true);
    assert.equal(engine.getVariable('ET_OUT'), 150);

    // +150ms -> 300ms elapsed -> Q drops false
    engine.scan(150, { IN_BIT: false });
    assert.equal(engine.getVariable('Q_OUT'), false);
    assert.equal(engine.getVariable('ET_OUT'), 0);
  });

  it('implements TP pulse timer accurately across scans', () => {
    const src = `
      VAR
        IN_BIT : BOOL := FALSE;
      END_VAR
      VAR
        T3 : TP;
      END_VAR
      T3(IN := IN_BIT, PT := T#400ms);
      Q_OUT := T3.Q;
    `;
    const engine = new StructuredTextEngine(src);
    engine.scan(10, { IN_BIT: true });
    assert.equal(engine.getVariable('Q_OUT'), true);

    // Drop IN early at +100ms -> stays true for remaining pulse
    engine.scan(100, { IN_BIT: false });
    assert.equal(engine.getVariable('Q_OUT'), true);

    // +200ms (total 300ms) -> still true
    engine.scan(200, { IN_BIT: false });
    assert.equal(engine.getVariable('Q_OUT'), true);

    // +150ms (total 450ms >= 400ms) -> drops false
    engine.scan(150, { IN_BIT: false });
    assert.equal(engine.getVariable('Q_OUT'), false);
  });

  it('implements CTU and CTD counters accurately', () => {
    const src = `
      VAR
        CU_IN : BOOL := FALSE;
        R_IN : BOOL := FALSE;
        CD_IN : BOOL := FALSE;
        LD_IN : BOOL := FALSE;
      END_VAR
      VAR
        C_UP : CTU;
        C_DN : CTD;
      END_VAR
      C_UP(CU := CU_IN, R := R_IN, PV := 3);
      C_DN(CD := CD_IN, LD := LD_IN, PV := 3);
      UP_Q := C_UP.Q;
      UP_CV := C_UP.CV;
      DN_Q := C_DN.Q;
      DN_CV := C_DN.CV;
    `;
    const engine = new StructuredTextEngine(src);

    // CTU: count 3 pulses
    for (let p = 1; p <= 3; p++) {
      engine.scan(10, { CU_IN: true });
      engine.scan(10, { CU_IN: false });
      assert.equal(engine.getVariable('UP_CV'), p);
    }
    assert.equal(engine.getVariable('UP_Q'), true);

    // CTU: reset
    engine.scan(10, { CU_IN: false, R_IN: true });
    assert.equal(engine.getVariable('UP_CV'), 0);
    assert.equal(engine.getVariable('UP_Q'), false);

    // CTD: load 3 via LD
    engine.scan(10, { CD_IN: false, LD_IN: true });
    assert.equal(engine.getVariable('DN_CV'), 3);
    assert.equal(engine.getVariable('DN_Q'), false);

    // CTD: 3 down pulses -> CV = 0, Q = true
    for (let p = 2; p >= 0; p--) {
      engine.scan(10, { LD_IN: false, CD_IN: true });
      engine.scan(10, { LD_IN: false, CD_IN: false });
      assert.equal(engine.getVariable('DN_CV'), p);
    }
    assert.equal(engine.getVariable('DN_Q'), true);
  });

  it('implements R_TRIG, F_TRIG, SR (set-dominant), and RS (reset-dominant)', () => {
    const src = `
      VAR
        CLK : BOOL := FALSE;
        S1 : BOOL := FALSE;
        R1 : BOOL := FALSE;
      END_VAR
      VAR
        RT : R_TRIG;
        FT : F_TRIG;
        FF_SR : SR;
        FF_RS : RS;
      END_VAR
      RT(CLK := CLK);
      FT(CLK := CLK);
      FF_SR(SET1 := S1, RESET := R1);
      FF_RS(SET := S1, RESET1 := R1);
      RT_Q := RT.Q;
      FT_Q := FT.Q;
      SR_Q := FF_SR.Q1;
      RS_Q := FF_RS.Q1;
    `;
    const engine = new StructuredTextEngine(src);

    // Rising edge: RT_Q true, FT_Q false
    engine.scan(10, { CLK: true });
    assert.equal(engine.getVariable('RT_Q'), true);
    assert.equal(engine.getVariable('FT_Q'), false);

    // Steady high: both false
    engine.scan(10, { CLK: true });
    assert.equal(engine.getVariable('RT_Q'), false);
    assert.equal(engine.getVariable('FT_Q'), false);

    // Falling edge: RT_Q false, FT_Q true
    engine.scan(10, { CLK: false });
    assert.equal(engine.getVariable('RT_Q'), false);
    assert.equal(engine.getVariable('FT_Q'), true);

    // SR is set-dominant: both S1 and R1 true -> Q1 = true
    engine.scan(10, { CLK: false, S1: true, R1: true });
    assert.equal(engine.getVariable('SR_Q'), true);
    // RS is reset-dominant: both S1 and R1 true -> Q1 = false
    assert.equal(engine.getVariable('RS_Q'), false);

    // SR holds when both false
    engine.scan(10, { CLK: false, S1: false, R1: false });
    assert.equal(engine.getVariable('SR_Q'), true);
    assert.equal(engine.getVariable('RS_Q'), false);

    // RS sets when only S1 true
    engine.scan(10, { CLK: false, S1: true, R1: false });
    assert.equal(engine.getVariable('RS_Q'), true);
    // SR resets when only R1 true
    engine.scan(10, { CLK: false, S1: false, R1: true });
    assert.equal(engine.getVariable('SR_Q'), false);
    assert.equal(engine.getVariable('RS_Q'), false);
  });

  it('runs complete A+ B+ A- B- double-acting pneumatic sequence in Structured Text', () => {
    const src = `
      PROGRAM SeqABAB
      VAR_INPUT
        START_BTN : BOOL := FALSE;
        STEP_BTN : BOOL := FALSE;
        STOP_BTN : BOOL := FALSE;
        A0 : BOOL := TRUE;
        A1 : BOOL := FALSE;
        B0 : BOOL := TRUE;
        B1 : BOOL := FALSE;
      END_VAR
      VAR_OUTPUT
        Y1_A_PLUS : BOOL := FALSE;
        Y2_B_PLUS : BOOL := FALSE;
        STEP_NUM : INT := 0;
      END_VAR
      VAR
        STEP_TRIG : R_TRIG;
        DWELL_TON : TON;
      END_VAR

      STEP_TRIG(CLK := STEP_BTN);
      DWELL_TON(IN := STEP_NUM > 0, PT := T#100ms);

      IF STOP_BTN THEN
        STEP_NUM := 0;
      ELSE
        CASE STEP_NUM OF
          0:
            IF START_BTN THEN
              STEP_NUM := 10;
            END_IF;
          10: (* A+ *)
            IF A1 THEN
              STEP_NUM := 20;
            END_IF;
          20: (* B+ *)
            IF B1 THEN
              STEP_NUM := 30;
            END_IF;
          30: (* A- *)
            IF A0 THEN
              STEP_NUM := 40;
            END_IF;
          40: (* B- *)
            IF B0 THEN
              STEP_NUM := 50;
            END_IF;
          50: (* Cycle complete: wait for restart *)
            IF STEP_TRIG.Q THEN
              STEP_NUM := 10;
            END_IF;
        ELSE
          STEP_NUM := 0;
        END_CASE;
      END_IF;

      Y1_A_PLUS := (STEP_NUM = 10) OR (STEP_NUM = 20);
      Y2_B_PLUS := (STEP_NUM = 20) OR (STEP_NUM = 30);
      END_PROGRAM
    `;

    const engine = new StructuredTextEngine(src);
    const inputs = {
      START_BTN: false,
      STEP_BTN: false,
      STOP_BTN: false,
      A0: true,
      A1: false,
      B0: true,
      B1: false,
    };

    // Idle
    engine.scan(10, inputs);
    assert.equal(engine.getVariable('STEP_NUM'), 0);
    assert.equal(engine.getVariable('Y1_A_PLUS'), false);
    assert.equal(engine.getVariable('Y2_B_PLUS'), false);

    // Start trigger -> Step 10 (A+)
    engine.scan(10, { ...inputs, START_BTN: true });
    assert.equal(engine.getVariable('STEP_NUM'), 10);
    assert.equal(engine.getVariable('Y1_A_PLUS'), true);
    assert.equal(engine.getVariable('Y2_B_PLUS'), false);

    // A at full extend (A1 = true) -> Step 20 (B+), A still extended
    engine.scan(10, { ...inputs, START_BTN: false, A0: false, A1: true });
    assert.equal(engine.getVariable('STEP_NUM'), 20);
    assert.equal(engine.getVariable('Y1_A_PLUS'), true);
    assert.equal(engine.getVariable('Y2_B_PLUS'), true);

    // B at full extend (B1 = true) -> Step 30 (A-), B still extended
    engine.scan(10, { ...inputs, A0: false, A1: true, B0: false, B1: true });
    assert.equal(engine.getVariable('STEP_NUM'), 30);
    assert.equal(engine.getVariable('Y1_A_PLUS'), false);
    assert.equal(engine.getVariable('Y2_B_PLUS'), true);

    // A retracted (A0 = true) -> Step 40 (B-)
    engine.scan(10, { ...inputs, A0: true, A1: false, B0: false, B1: true });
    assert.equal(engine.getVariable('STEP_NUM'), 40);
    assert.equal(engine.getVariable('Y1_A_PLUS'), false);
    assert.equal(engine.getVariable('Y2_B_PLUS'), false);

    // B retracted (B0 = true) -> Step 50 (cycle complete)
    engine.scan(10, { ...inputs, A0: true, A1: false, B0: true, B1: false });
    assert.equal(engine.getVariable('STEP_NUM'), 50);
    assert.equal(engine.getVariable('Y1_A_PLUS'), false);
    assert.equal(engine.getVariable('Y2_B_PLUS'), false);

    // Single-cycle button pulse -> re-enters Step 10
    engine.scan(10, { ...inputs, STEP_BTN: true });
    assert.equal(engine.getVariable('STEP_NUM'), 10);

    // Next scan with STEP_BTN still false: stays at 10 (does not re-trigger)
    engine.scan(10, { ...inputs, STEP_BTN: false });
    assert.equal(engine.getVariable('STEP_NUM'), 10);
  });

  it('reports syntax errors clearly without throwing', () => {
    const badSource = `
      VAR
        X : UNKNOWN_TYPE := 0;
        X : INT := 1;
      END_VAR
      (* unterminated comment
      IF TRUE THEN
        X := 5;
    `;
    const engine = new StructuredTextEngine(badSource);
    const res = engine.scan(10);
    assert.ok(res.errors.length >= 2, `Expected >= 2 errors, got ${JSON.stringify(res.errors)}`);
    assert.ok(res.errors.some((e) => e.includes('Unterminated block comment')));
    assert.ok(res.errors.some((e) => e.includes('Unknown type')));

    const dupAndMissingEndIf = `
      VAR
        X : INT := 1;
        X : INT := 2;
      END_VAR
      IF TRUE THEN
        X := 5;
    `;
    const engine2 = new StructuredTextEngine(dupAndMissingEndIf);
    const res2 = engine2.scan(10);
    assert.ok(res2.errors.some((e) => e.includes('Duplicate declaration')));
    assert.ok(res2.errors.some((e) => e.includes('END_IF')));
  });

  it('protects against infinite WHILE / FOR / REPEAT loops with 10,000 iteration guard', () => {
    const whileSrc = `
      VAR I : INT := 0; END_VAR
      WHILE TRUE DO
        I := I + 1;
      END_WHILE;
    `;
    const whileEngine = new StructuredTextEngine(whileSrc);
    const wRes = whileEngine.scan(10);
    assert.equal(wRes.errors.length, 1);
    assert.ok(wRes.errors[0]!.includes(String(MAX_LOOP_ITERATIONS)));
    assert.equal(whileEngine.getVariable('I'), MAX_LOOP_ITERATIONS);

    const forSrc = `
      VAR I : INT := 0; END_VAR
      FOR I := 1 TO 25000 DO
        ;
      END_FOR;
    `;
    const forEngine = new StructuredTextEngine(forSrc);
    const fRes = forEngine.scan(10);
    assert.equal(fRes.errors.length, 1);
    assert.ok(fRes.errors[0]!.includes(String(MAX_LOOP_ITERATIONS)));

    const repeatSrc = `
      VAR I : INT := 0; END_VAR
      REPEAT
        I := I + 1;
      UNTIL FALSE
      END_REPEAT;
    `;
    const repeatEngine = new StructuredTextEngine(repeatSrc);
    const rRes = repeatEngine.scan(10);
    assert.equal(rRes.errors.length, 1);
    assert.ok(rRes.errors[0]!.includes(String(MAX_LOOP_ITERATIONS)));
  });
});

describe('LadderEngine', () => {
  it('evaluates seal-in latch with parallel OR branch and NC stop contact', () => {
    const rungs: LadderRung[] = [
      {
        id: 'rung-seal',
        comment: 'Standard motor/actuator seal-in latch',
        branches: [
          [{ id: 'start', kind: 'NO', variable: 'START' }],
          [
            { id: 'run-fb', kind: 'NO', variable: 'RUN' },
            { id: 'stop-nc', kind: 'NC', variable: 'STOP' },
          ],
        ],
        outputs: [{ id: 'run-coil', kind: 'COIL', variable: 'RUN' }],
      },
    ];

    const ld = new LadderEngine(rungs);

    // Press start -> RUN energizes
    ld.scan(10, { START: true, STOP: false });
    assert.equal(ld.getVariable('RUN'), true);

    // Release start -> seal-in branch holds RUN true
    ld.scan(10, { START: false, STOP: false });
    assert.equal(ld.getVariable('RUN'), true);

    // Press stop (NC opens) -> RUN drops
    ld.scan(10, { START: false, STOP: true });
    assert.equal(ld.getVariable('RUN'), false);

    // Release stop -> stays off (no seal-in)
    ld.scan(10, { START: false, STOP: false });
    assert.equal(ld.getVariable('RUN'), false);
  });

  it('evaluates TON on-delay timer with persistent state across scans', () => {
    const rungs: LadderRung[] = [
      {
        id: 'rung-ton',
        branches: [[{ id: 'in-no', kind: 'NO', variable: 'TRIG' }]],
        outputs: [{ id: 't1', kind: 'TON', variable: 'DELAY_OUT', presetMs: 300 }],
      },
    ];

    const ld = new LadderEngine(rungs);

    // Rising edge at t=0
    ld.scan(100, { TRIG: true });
    assert.equal(ld.getVariable('DELAY_OUT'), false);
    assert.equal(ld.getElementRuntime('t1')?.elapsedMs, 0);

    // +150ms -> 150ms
    ld.scan(150, { TRIG: true });
    assert.equal(ld.getVariable('DELAY_OUT'), false);
    assert.equal(ld.getElementRuntime('t1')?.elapsedMs, 150);

    // +150ms -> 300ms reached -> Q true
    ld.scan(150, { TRIG: true });
    assert.equal(ld.getVariable('DELAY_OUT'), true);
    assert.equal(ld.getElementRuntime('t1')?.elapsedMs, 300);

    // Drop TRIG -> resets
    ld.scan(50, { TRIG: false });
    assert.equal(ld.getVariable('DELAY_OUT'), false);
    assert.equal(ld.getElementRuntime('t1')?.elapsedMs, 0);
  });

  it('evaluates TOF and TP timers in Ladder Diagram', () => {
    const rungs: LadderRung[] = [
      {
        id: 'rung-tof',
        branches: [[{ id: 'in-tof', kind: 'NO', variable: 'IN_A' }]],
        outputs: [{ id: 'tof1', kind: 'TOF', variable: 'OUT_TOF', presetMs: 200 }],
      },
      {
        id: 'rung-tp',
        branches: [[{ id: 'in-tp', kind: 'NO', variable: 'IN_B' }]],
        outputs: [{ id: 'tp1', kind: 'TP', variable: 'OUT_TP', presetMs: 200 }],
      },
    ];

    const ld = new LadderEngine(rungs);
    ld.scan(10, { IN_A: true, IN_B: false });
    assert.equal(ld.getVariable('OUT_TOF'), true);
    assert.equal(ld.getVariable('OUT_TP'), false);

    // IN_A drops, IN_B pulses -> TOF holds, TP starts
    ld.scan(10, { IN_A: false, IN_B: true });
    assert.equal(ld.getVariable('OUT_TOF'), true);
    assert.equal(ld.getVariable('OUT_TP'), true);

    // +100ms with IN_B already false -> both still true
    ld.scan(100, { IN_A: false, IN_B: false });
    assert.equal(ld.getVariable('OUT_TOF'), true);
    assert.equal(ld.getVariable('OUT_TP'), true);

    // +100ms -> both reach 200ms -> both false
    ld.scan(100, { IN_A: false, IN_B: false });
    assert.equal(ld.getVariable('OUT_TOF'), false);
    assert.equal(ld.getVariable('OUT_TP'), false);
  });

  it('evaluates CTU batch counter and CTD counter across scans', () => {
    const rungs: LadderRung[] = [
      {
        id: 'rung-ctu',
        branches: [[{ id: 'b1', kind: 'NO', variable: 'PART_SENSOR' }]],
        outputs: [{ id: 'c_ctu', kind: 'CTU', variable: 'BATCH_FULL', presetCount: 3 }],
      },
      {
        id: 'rung-ctd',
        branches: [[{ id: 'b2', kind: 'NO', variable: 'REMOVE_PARTS' }]],
        outputs: [{ id: 'c_ctd', kind: 'CTD', variable: 'EMPTY_BIN', presetCount: 2 }],
      },
    ];

    const ld = new LadderEngine(rungs);

    // 3 rising edges on PART_SENSOR
    for (let i = 0; i < 3; i++) {
      ld.scan(10, { PART_SENSOR: true });
      ld.scan(10, { PART_SENSOR: false });
    }
    assert.equal(ld.getElementRuntime('c_ctu')?.cv, 3);
    assert.equal(ld.getVariable('BATCH_FULL'), true);

    // Reset CTU counter
    ld.resetCounter('c_ctu');
    assert.equal(ld.getElementRuntime('c_ctu')?.cv, 0);
    assert.equal(ld.getVariable('BATCH_FULL'), false);

    // 2 rising edges on REMOVE_PARTS -> CTD reaches 0 -> EMPTY_BIN true
    ld.scan(10, { REMOVE_PARTS: true });
    assert.equal(ld.getElementRuntime('c_ctd')?.cv, 1);
    assert.equal(ld.getVariable('EMPTY_BIN'), false);
    ld.scan(10, { REMOVE_PARTS: false });
    ld.scan(10, { REMOVE_PARTS: true });
    assert.equal(ld.getElementRuntime('c_ctd')?.cv, 0);
    assert.equal(ld.getVariable('EMPTY_BIN'), true);
  });

  it('evaluates SET_COIL and RESET_COIL with priority', () => {
    const rungs: LadderRung[] = [
      {
        id: 'rung-set',
        branches: [[{ id: 's1', kind: 'NO', variable: 'SET_BTN' }]],
        outputs: [{ id: 'set-l', kind: 'SET_COIL', variable: 'LATCH' }],
      },
      {
        id: 'rung-reset',
        branches: [[{ id: 'r1', kind: 'NO', variable: 'RESET_BTN' }]],
        outputs: [{ id: 'rst-l', kind: 'RESET_COIL', variable: 'LATCH' }],
      },
    ];

    const ld = new LadderEngine(rungs);

    ld.scan(10, { SET_BTN: true, RESET_BTN: false });
    assert.equal(ld.getVariable('LATCH'), true);

    // Button released -> remains latched
    ld.scan(10, { SET_BTN: false, RESET_BTN: false });
    assert.equal(ld.getVariable('LATCH'), true);

    // Reset pressed -> clears
    ld.scan(10, { SET_BTN: false, RESET_BTN: true });
    assert.equal(ld.getVariable('LATCH'), false);

    // Plus P_TRIG and N_TRIG contacts in rungs
    const edgeRungs: LadderRung[] = [
      {
        id: 'rung-p',
        branches: [[{ id: 'pt', kind: 'P_TRIG', variable: 'SIG' }]],
        outputs: [{ id: 'pcoil', kind: 'COIL', variable: 'PULSE_UP' }],
      },
      {
        id: 'rung-n',
        branches: [[{ id: 'nt', kind: 'N_TRIG', variable: 'SIG' }]],
        outputs: [{ id: 'ncoil', kind: 'COIL', variable: 'PULSE_DOWN' }],
      },
    ];
    const edgeLd = new LadderEngine(edgeRungs);
    edgeLd.scan(10, { SIG: true });
    assert.equal(edgeLd.getVariable('PULSE_UP'), true);
    assert.equal(edgeLd.getVariable('PULSE_DOWN'), false);
    edgeLd.scan(10, { SIG: true });
    assert.equal(edgeLd.getVariable('PULSE_UP'), false);
    edgeLd.scan(10, { SIG: false });
    assert.equal(edgeLd.getVariable('PULSE_UP'), false);
    assert.equal(edgeLd.getVariable('PULSE_DOWN'), true);
  });

  it('evaluates CMP_GT, CMP_LT, and CMP_EQ comparators within series/parallel rungs', () => {
    const rungs: LadderRung[] = [
      {
        id: 'rung-hi',
        branches: [
          [
            { id: 'en', kind: 'NO', variable: 'ENABLE' },
            { id: 'gt', kind: 'CMP_GT', variable: 'PRESSURE', compareValue: 5.5 },
          ],
        ],
        outputs: [{ id: 'hi-coil', kind: 'COIL', variable: 'ALARM_HIGH' }],
      },
      {
        id: 'rung-lo',
        branches: [
          [{ id: 'lt', kind: 'CMP_LT', variable: 'PRESSURE', compareValue: 2.0 }],
        ],
        outputs: [{ id: 'lo-coil', kind: 'COIL', variable: 'ALARM_LOW' }],
      },
      {
        id: 'rung-eq',
        branches: [
          [{ id: 'eq', kind: 'CMP_EQ', variable: 'MODE', compareValue: 2 }],
        ],
        outputs: [{ id: 'eq-coil', kind: 'COIL', variable: 'AUTO_MODE' }],
      },
    ];

    const ld = new LadderEngine(rungs);

    ld.scan(10, { ENABLE: true, PRESSURE: 6.2, MODE: 2 });
    assert.equal(ld.getVariable('ALARM_HIGH'), true);
    assert.equal(ld.getVariable('ALARM_LOW'), false);
    assert.equal(ld.getVariable('AUTO_MODE'), true);

    ld.scan(10, { ENABLE: false, PRESSURE: 6.2, MODE: 1 });
    assert.equal(ld.getVariable('ALARM_HIGH'), false);
    assert.equal(ld.getVariable('AUTO_MODE'), false);

    ld.scan(10, { ENABLE: true, PRESSURE: 1.5, MODE: 2 });
    assert.equal(ld.getVariable('ALARM_HIGH'), false);
    assert.equal(ld.getVariable('ALARM_LOW'), true);
    assert.equal(ld.getVariable('AUTO_MODE'), true);
  });
});
