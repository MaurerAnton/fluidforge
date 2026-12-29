// SPDX-License-Identifier: AGPL-3.0-only
// Comprehensive test suite for @fluidforge/examples verifying all 16 didactic engineering circuits.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  COMPONENT_TYPE_IDS,
  deserializeProject,
  getComponentPorts,
  getComponentSpec,
  runErcCheck,
  serializeProject,
} from '../../core/src/index.ts';
import type { FluidForgeProject } from '../../core/src/index.ts';
import { StructuredTextEngine } from '../../physics/src/plc/st_engine.ts';
import { LadderEngine } from '../../physics/src/plc/ladder_engine.ts';
import {
  EXAMPLE_LIBRARY,
  getExampleProject,
  listExamples,
  type ExampleMetadata,
} from '../src/index.ts';

const EXPECTED_EXAMPLE_IDS: readonly string[] = [
  'pneu-direct-single',
  'pneu-indirect-double',
  'pneu-logic-and-or',
  'pneu-vacuum-pick',
  'hyd-press-relief',
  'prop-pid-position',
  'electropneumatic-latch',
  'electropneumatic-sequence',
  'elec-rc-oscilloscope',
  'elec-motor-safety',
  'digital-logo-counter',
  'grafcet-handling',
  'plc-st-automation',
  'plc-ladder-conveyor',
  'fault-diagnosis-pneu',
  'hyd-proportional-vel',
];

function isPortCompatible(portType: string, wireDomain: string, compTypeId?: string): boolean {
  if (portType === wireDomain) return true;
  if (
    (compTypeId === COMPONENT_TYPE_IDS.GRAFCET_PLC_8I8Q || compTypeId === COMPONENT_TYPE_IDS.GRAFCET_PLC_16I16Q) &&
    portType === 'digital' &&
    wireDomain === 'electric'
  ) {
    return true;
  }
  if (wireDomain === 'signal') return portType === 'electric' || portType === 'digital';
  if (wireDomain === 'electric' || wireDomain === 'digital') return portType === 'signal';
  return false;
}

describe('Didactic Examples Library (16 circuits)', () => {
  it('exports exactly 16 unique original examples via EXAMPLE_LIBRARY and listExamples()', () => {
    const listed: readonly ExampleMetadata[] = listExamples();
    assert.equal(EXAMPLE_LIBRARY.length, 16, 'Expected exactly 16 examples in EXAMPLE_LIBRARY');
    assert.equal(listed.length, 16, 'Expected listExamples() to return 16 entries');

    const ids = listed.map((e) => e.id);
    assert.deepEqual(ids, EXPECTED_EXAMPLE_IDS, 'Example IDs must match expected library order and names');
    assert.equal(new Set(ids).size, 16, 'Example IDs must be unique');

    for (const meta of listed) {
      assert.ok(meta.title.trim().length > 0, `${meta.id}: empty title`);
      assert.ok(meta.description.trim().length > 0, `${meta.id}: empty description`);
      assert.ok(meta.tags.length > 0, `${meta.id}: tags should not be empty`);
      assert.ok(
        meta.difficulty === 'beginner' || meta.difficulty === 'intermediate' || meta.difficulty === 'advanced',
        `${meta.id}: invalid difficulty "${meta.difficulty}"`
      );
    }
  });

  it('throws a clear error for unknown example IDs', () => {
    assert.throws(() => getExampleProject('non-existent-example'), /Unknown FluidForge example/);
  });

  it('all src/*.ts files start with SPDX-License-Identifier: AGPL-3.0-only', () => {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const srcDir = path.resolve(currentDir, '../src');
    const files = fs.readdirSync(srcDir).filter((f) => f.endsWith('.ts'));
    assert.ok(files.length >= 4, `Expected at least 4 modular source files, found ${files.length}`);
    for (const f of files) {
      const content = fs.readFileSync(path.join(srcDir, f), 'utf8');
      assert.ok(
        content.startsWith('// SPDX-License-Identifier: AGPL-3.0-only'),
        `${f}: must begin with SPDX-License-Identifier: AGPL-3.0-only`
      );
    }
  });

  it('verifies project validity, valid port IDs, compatible wire domains, zero ERC errors, and JSON round-trip for all 16 examples', () => {
    for (const meta of listExamples()) {
      const project: FluidForgeProject = getExampleProject(meta.id);
      assert.equal(project.schemaVersion, '1.0.0', `${meta.id}: schemaVersion must be 1.0.0`);
      assert.ok(project.pages.length >= 1, `${meta.id}: must have at least one page`);
      assert.ok(
        project.pages.some((p) => p.id === project.activePageId),
        `${meta.id}: activePageId must point to an existing page`
      );
      assert.equal(project.name, meta.title, `${meta.id}: project name should match metadata title`);

      for (const page of project.pages) {
        assert.ok(page.components.length >= 4, `${meta.id}: page "${page.name}" should contain components`);
        assert.ok(page.wires.length >= 3, `${meta.id}: page "${page.name}" should contain wires`);

        const compMap = new Map<string, (typeof page.components)[number]>();
        const designations = new Set<string>();

        for (const comp of page.components) {
          assert.ok(!compMap.has(comp.id), `${meta.id}: duplicate component id "${comp.id}"`);
          compMap.set(comp.id, comp);

          const spec = getComponentSpec(comp.typeId);
          assert.ok(spec, `${meta.id}: unknown typeId "${comp.typeId}" on "${comp.designation}"`);
          assert.ok(comp.designation.trim().length > 0, `${meta.id}: component "${comp.id}" has empty designation`);
          assert.ok(
            !designations.has(comp.designation),
            `${meta.id}: duplicate designation "${comp.designation}"`
          );
          designations.add(comp.designation);
          assert.ok(Number.isFinite(comp.x) && Number.isFinite(comp.y), `${meta.id}: non-finite position on "${comp.id}"`);
          assert.ok(comp.width > 0 && comp.height > 0, `${meta.id}: non-positive size on "${comp.id}"`);
        }

        const wirePairs = new Set<string>();
        for (const wire of page.wires) {
          const fromComp = compMap.get(wire.from.componentId);
          const toComp = compMap.get(wire.to.componentId);
          assert.ok(fromComp, `${meta.id}: wire "${wire.id}" missing from-component "${wire.from.componentId}"`);
          assert.ok(toComp, `${meta.id}: wire "${wire.id}" missing to-component "${wire.to.componentId}"`);

          const fromPort = getComponentPorts(fromComp).find((p) => p.id === wire.from.portId);
          const toPort = getComponentPorts(toComp).find((p) => p.id === wire.to.portId);
          assert.ok(
            fromPort,
            `${meta.id}: wire "${wire.id}" references invalid port "${wire.from.portId}" on ${fromComp.designation} (${fromComp.typeId})`
          );
          assert.ok(
            toPort,
            `${meta.id}: wire "${wire.id}" references invalid port "${wire.to.portId}" on ${toComp.designation} (${toComp.typeId})`
          );

          assert.ok(
            isPortCompatible(fromPort!.type, wire.domain, fromComp.typeId),
            `${meta.id}: wire "${wire.id}" domain "${wire.domain}" incompatible with from-port "${fromPort!.type}"`
          );
          assert.ok(
            isPortCompatible(toPort!.type, wire.domain, toComp.typeId),
            `${meta.id}: wire "${wire.id}" domain "${wire.domain}" incompatible with to-port "${toPort!.type}"`
          );

          const a = `${wire.from.componentId}::${wire.from.portId}`;
          const b = `${wire.to.componentId}::${wire.to.portId}`;
          const key = a <= b ? `${wire.domain}|${a}|${b}` : `${wire.domain}|${b}|${a}`;
          assert.ok(!wirePairs.has(key), `${meta.id}: duplicate wire between ${a} and ${b}`);
          wirePairs.add(key);
        }
      }

      // ERC check: zero errors and zero warnings
      const diagnostics = runErcCheck(project);
      const errors = diagnostics.filter((d) => d.severity === 'error');
      const warnings = diagnostics.filter((d) => d.severity === 'warning');
      assert.deepEqual(
        errors,
        [],
        `${meta.id}: ERC errors detected: ${JSON.stringify(errors)}`
      );
      assert.deepEqual(
        warnings,
        [],
        `${meta.id}: ERC warnings detected: ${JSON.stringify(warnings)}`
      );

      // Serialization round-trip (canonical JSON equivalence + ERC preserved on restored project)
      const json = serializeProject(project);
      const restored = deserializeProject(json);
      assert.equal(serializeProject(restored), json, `${meta.id}: failed serializeProject/deserializeProject JSON round-trip`);
      assert.equal(restored.id, project.id, `${meta.id}: project id changed after round-trip`);
      assert.equal(restored.pages[0]!.components.length, project.pages[0]!.components.length);
      assert.equal(restored.pages[0]!.wires.length, project.pages[0]!.wires.length);
      assert.equal(restored.pages[0]!.plcPrograms.length, project.pages[0]!.plcPrograms.length);
      assert.equal(restored.pages[0]!.faults.length, project.pages[0]!.faults.length);
      assert.deepEqual(runErcCheck(restored), diagnostics, `${meta.id}: ERC changed after round-trip`);
    }
  });

  it('verifies domain-specific features of key didactic examples', () => {
    // 1. Hydraulic press: 80 bar relief + 10 kN load + counterbalance + 4/3 tandem valve
    const hydPress = getExampleProject('hyd-press-relief');
    const pressComps = hydPress.pages[0]!.components;
    const relief = pressComps.find((c) => c.typeId === COMPONENT_TYPE_IDS.HYD_PRESSURE_RELIEF);
    assert.ok(relief, 'hyd-press-relief must include pressure relief valve');
    assert.equal(relief!.params.setPressureBar, 80);
    const hydCyl = pressComps.find((c) => c.typeId === COMPONENT_TYPE_IDS.HYD_CYL_DOUBLE);
    assert.ok(hydCyl?.cylinderConfig, 'hyd-press-relief must include double-acting hydraulic cylinder');
    assert.equal(hydCyl!.cylinderConfig!.externalLoadN, 10_000);
    assert.ok(
      pressComps.some((c) => c.typeId === COMPONENT_TYPE_IDS.HYD_COUNTERBALANCE),
      'hyd-press-relief must include counterbalance valve'
    );
    assert.ok(
      pressComps.some((c) => c.typeId === COMPONENT_TYPE_IDS.HYD_VALVE_4_3 && c.params.centerType === 'tandem'),
      'hyd-press-relief must include 4/3 tandem-center valve'
    );

    // 2. Proportional PID pneumatic position control
    const propPid = getExampleProject('prop-pid-position');
    const pidComps = propPid.pages[0]!.components;
    assert.ok(pidComps.some((c) => c.typeId === COMPONENT_TYPE_IDS.PNEU_VALVE_PROP_5_3));
    assert.ok(pidComps.some((c) => c.typeId === COMPONENT_TYPE_IDS.ELEC_PID_CONTROLLER));
    assert.ok(pidComps.some((c) => c.typeId === COMPONENT_TYPE_IDS.ELEC_POS_TRANSMITTER));
    assert.ok(pidComps.some((c) => c.typeId === COMPONENT_TYPE_IDS.ELEC_SOLENOID_PROP));
    assert.ok(pidComps.some((c) => c.typeId === COMPONENT_TYPE_IDS.ELEC_OSCILLOSCOPE_PROBE));

    // 3. GRAFCET clamping & lifting station
    const grafcetProj = getExampleProject('grafcet-handling');
    const gcComps = grafcetProj.pages[0]!.components;
    const steps = gcComps.filter((c) => c.typeId === COMPONENT_TYPE_IDS.GRAFCET_STEP);
    const transitions = gcComps.filter((c) => c.typeId === COMPONENT_TYPE_IDS.GRAFCET_TRANSITION);
    const actions = gcComps.filter((c) => c.typeId === COMPONENT_TYPE_IDS.GRAFCET_ACTION);
    assert.equal(steps.length, 6, 'grafcet-handling should have Steps 0..5');
    assert.ok(steps.some((s) => s.params.isInitial === true), 'grafcet-handling must mark initial step');
    assert.equal(transitions.length, 6, 'grafcet-handling should have Transitions T1..T6');
    assert.ok(
      transitions.some((t) => typeof t.params.condition === 'string' && t.params.condition.includes('0.5s/X3')),
      'grafcet-handling must include timed 0.5s/X3 transition'
    );
    assert.ok(actions.length >= 5, 'grafcet-handling should include continuous and conditional actions');
    assert.ok(gcComps.some((c) => c.typeId === COMPONENT_TYPE_IDS.GRAFCET_PLC_8I8Q));

    // 4. Hidden fault diagnosis circuit
    const faultProj = getExampleProject('fault-diagnosis-pneu');
    const faults = faultProj.pages[0]!.faults;
    assert.equal(faults.length, 2, 'fault-diagnosis-pneu must have 2 pre-configured hidden faults');
    assert.ok(faults.every((f) => f.active && f.hidden && !f.repaired), 'All pre-configured faults must be active and hidden');
    assert.ok(faults.some((f) => f.faultType === 'coil_burnout'), 'Must include coil_burnout hidden fault');
    assert.ok(faults.some((f) => f.faultType === 'clogged'), 'Must include clogged hidden fault');
  });

  it('compiles and runs IEC 61131-3 Structured Text PLC press program through a complete cycle', () => {
    const proj = getExampleProject('plc-st-automation');
    const stProg = proj.pages[0]!.plcPrograms.find((p) => p.language === 'ST' && p.enabled);
    assert.ok(stProg?.sourceText, 'plc-st-automation must define an enabled ST PlcProgram');
    assert.ok(stProg!.ioMapping.length >= 10, 'ST program should bind input and output I/O variables');

    const eng = new StructuredTextEngine(stProg!.sourceText);
    assert.deepEqual(eng.scan(10, { E_STOP_OK: true, ENTRY_OK: true, CLAMP_RET: true, PRESS_RET: true }).errors, []);

    // Trigger start -> enters Step 1 (clamping)
    eng.scan(10, {
      E_STOP_OK: true,
      ENTRY_OK: true,
      START_PRESS: true,
      CLAMP_RET: true,
      PRESS_RET: true,
    });
    assert.equal(eng.getVariable('PRESS_STATE'), 1);
    assert.equal(eng.getVariable('CLAMP_EXTEND'), true);

    // Clamp reaches extended -> Step 2 (press extends, starts TON dwell)
    eng.scan(10, {
      E_STOP_OK: true,
      ENTRY_OK: true,
      START_PRESS: false,
      CLAMP_EXT: true,
      PRESS_RET: true,
    });
    assert.equal(eng.getVariable('PRESS_STATE'), 2);
    assert.equal(eng.getVariable('PRESS_EXTEND'), true);

    // Hold dwell for 500ms (60 scans x 10ms) -> transitions to Step 3 (press retracts)
    for (let i = 0; i < 60; i++) {
      eng.scan(10, {
        E_STOP_OK: true,
        ENTRY_OK: true,
        CLAMP_EXT: true,
        PRESS_EXT: true,
        PRESS_RET: false,
      });
    }
    assert.equal(eng.getVariable('PRESS_STATE'), 3);
    assert.equal(eng.getVariable('PRESS_RETRACT'), true);

    // Press retracts -> Step 4 (clamp retracts)
    eng.scan(10, {
      E_STOP_OK: true,
      ENTRY_OK: true,
      CLAMP_EXT: true,
      PRESS_RET: true,
    });
    assert.equal(eng.getVariable('PRESS_STATE'), 4);
    assert.equal(eng.getVariable('CLAMP_RETRACT'), true);

    // Clamp retracts -> Step 5 (cycle done, CTU counter increments on next scan)
    eng.scan(10, {
      E_STOP_OK: true,
      ENTRY_OK: true,
      CLAMP_RET: true,
      PRESS_RET: true,
    });
    assert.equal(eng.getVariable('PRESS_STATE'), 5);
    assert.equal(eng.getVariable('DONE_LAMP'), true);
    eng.scan(10, {
      E_STOP_OK: true,
      ENTRY_OK: true,
      CLAMP_RET: true,
      PRESS_RET: true,
    });
    assert.equal(eng.getVariable('CYCLE_COUNT'), 1);
    assert.equal(eng.getVariable('PRESS_STATE'), 0);

    // Safety interlock opens E-stop -> resets state machine
    eng.scan(10, { E_STOP_OK: false, ENTRY_OK: true });
    assert.equal(eng.getVariable('PRESS_STATE'), 0);
    assert.equal(eng.getVariable('RUN_LAMP'), false);
  });

  it('loads and runs IEC 61131-3 Ladder Diagram conveyor seal-in & batch timer program', () => {
    const proj = getExampleProject('plc-ladder-conveyor');
    const ldProg = proj.pages[0]!.plcPrograms.find((p) => p.language === 'LD' && p.enabled);
    assert.ok(ldProg?.ladderRungs && ldProg.ladderRungs.length >= 5, 'plc-ladder-conveyor must define LD rungs');

    const eng = new LadderEngine(ldProg!.ladderRungs);
    // STOP_PB is wired to a fail-safe NC Stop pushbutton (true when closed/healthy, false when pressed)
    let res = eng.scan(10, { START_PB: false, STOP_PB: true });
    assert.deepEqual(res.errors, []);
    assert.equal(eng.getVariable('CONVEYOR_RUN'), false);

    // Press Start -> latches CONVEYOR_RUN, solenoid, motor, run lamp
    res = eng.scan(10, { START_PB: true, STOP_PB: true });
    assert.deepEqual(res.errors, []);
    assert.equal(eng.getVariable('CONVEYOR_RUN'), true);
    assert.equal(eng.getVariable('SOLENOID_Y1'), true);
    assert.equal(eng.getVariable('MOTOR_RUN'), true);
    assert.equal(eng.getVariable('RUN_LAMP'), true);

    // Release Start -> seal-in contact keeps CONVEYOR_RUN latched
    res = eng.scan(10, { START_PB: false, STOP_PB: true });
    assert.deepEqual(res.errors, []);
    assert.equal(eng.getVariable('CONVEYOR_RUN'), true);

    // Press Stop (NC opens -> STOP_PB = false) -> drops latch immediately
    res = eng.scan(10, { START_PB: false, STOP_PB: false });
    assert.deepEqual(res.errors, []);
    assert.equal(eng.getVariable('CONVEYOR_RUN'), false);
    assert.equal(eng.getVariable('MOTOR_RUN'), false);
  });
});
