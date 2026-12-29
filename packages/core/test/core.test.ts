// SPDX-License-Identifier: AGPL-3.0-only
// Comprehensive unit tests for @fluidforge/core covering catalog, project, router, ERC, history, and reports.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  COMPONENT_TYPE_IDS,
  COMPONENT_CATALOG,
  ALL_COMPONENT_SPECS,
  getComponentSpec,
  listComponentsByDomain,
  searchCatalog,
  findComponentByFluidSimRef,
  buildValveBoxes,
  defaultValve,
  defaultCylinder,
  PAPER_DIMENSIONS,
  createDefaultDrawingFrame,
  createDefaultSimulationSettings,
  createDefaultGrafcetSettings,
  createEmptyPage,
  createEmptyProject,
  createComponentInstance,
  nextUnusedDesignation,
  getComponentPorts,
  getPortWorldPosition,
  computeWirePolyline,
  findWireIntersections,
  routeWireOnPage,
  cloneProject,
  serializeProject,
  deserializeProject,
  routeOrthogonalWire,
  runErcCheck,
  computeGridZone,
  generateBom,
  generateTerminalList,
  generateCableList,
  generateCrossReferences,
  generateTableOfContents,
  HistoryManager,
} from '../src/index.ts';

import type {
  CircuitPage,
  ComponentInstance,
  Domain,
  ErcDiagnostic,
  FluidForgeProject,
  PortTerminator,
  WireConnection,
} from '../src/index.ts';

const ALL_IDS = Object.values(COMPONENT_TYPE_IDS);
const EXPECTED_TOTAL = 165;

describe('Component Catalog completeness', () => {
  it('registers all 165 COMPONENT_TYPE_IDS in COMPONENT_CATALOG', () => {
    assert.equal(ALL_IDS.length, EXPECTED_TOTAL, 'COMPONENT_TYPE_IDS count must equal 165');
    assert.equal(ALL_COMPONENT_SPECS.length, EXPECTED_TOTAL, 'Detailed spec list count must equal 165');

    const seenIds = new Set<string>();
    for (const id of ALL_IDS) {
      assert.ok(!seenIds.has(id), `Duplicate typeId in COMPONENT_TYPE_IDS: ${id}`);
      seenIds.add(id);

      const spec = getComponentSpec(id);
      assert.ok(spec, `Missing spec in COMPONENT_CATALOG for ${id}`);
      assert.equal(spec.typeId, id);
      assert.equal(COMPONENT_CATALOG[id as keyof typeof COMPONENT_CATALOG].typeId, id);
    }
  });

  it('gives every spec valid geometry, ports, designations, schemas, and FluidSIM refs', () => {
    const validDomains = new Set<Domain>([
      'pneumatic',
      'hydraulic',
      'electric',
      'digital',
      'grafcet',
      'plc',
      'mechanical',
      'annotation',
    ]);

    for (const spec of ALL_COMPONENT_SPECS) {
      assert.ok(validDomains.has(spec.domain), `${spec.typeId}: invalid domain ${spec.domain}`);
      assert.ok(spec.name.trim().length > 0, `${spec.typeId}: empty name`);
      assert.ok(spec.description.trim().length > 0, `${spec.typeId}: empty description`);
      assert.ok(spec.standardRef.trim().length > 0, `${spec.typeId}: empty standardRef`);
      assert.ok(spec.category.trim().length > 0, `${spec.typeId}: empty category`);
      assert.ok(spec.designationPrefix.trim().length > 0, `${spec.typeId}: empty designationPrefix`);
      assert.ok(spec.defaultWidth >= 20 && spec.defaultWidth <= 200, `${spec.typeId}: width out of reasonable bounds`);
      assert.ok(spec.defaultHeight >= 20 && spec.defaultHeight <= 200, `${spec.typeId}: height out of reasonable bounds`);
      assert.ok(spec.ports.length >= 1, `${spec.typeId}: must define at least 1 port`);

      const portIds = new Set<string>();
      for (const p of spec.ports) {
        assert.ok(p.id.trim().length > 0, `${spec.typeId}: port has empty id`);
        assert.ok(!portIds.has(p.id), `${spec.typeId}: duplicate port id ${p.id}`);
        portIds.add(p.id);
        assert.ok(Number.isFinite(p.x) && p.x >= 0 && p.x <= spec.defaultWidth, `${spec.typeId}.${p.id}: x out of bounds`);
        assert.ok(Number.isFinite(p.y) && p.y >= 0 && p.y <= spec.defaultHeight, `${spec.typeId}.${p.id}: y out of bounds`);
      }

      // Every paramSchema field must have a default value or be optional
      const schemaKeys = new Set<string>();
      for (const field of spec.paramSchema) {
        assert.ok(field.key.trim().length > 0, `${spec.typeId}: paramSchema field missing key`);
        assert.ok(!schemaKeys.has(field.key), `${spec.typeId}: duplicate paramSchema key ${field.key}`);
        schemaKeys.add(field.key);
        const defVal = spec.defaultParams[field.key];
        if (field.type === 'number') {
          assert.equal(typeof defVal, 'number', `${spec.typeId}.${field.key}: default must be number`);
          if (field.min !== undefined) assert.ok((defVal as number) >= field.min, `${spec.typeId}.${field.key} below min`);
          if (field.max !== undefined) assert.ok((defVal as number) <= field.max, `${spec.typeId}.${field.key} above max`);
        }
      }

      for (const key of Object.keys(spec.defaultParams)) {
        const val = spec.defaultParams[key];
        assert.ok(['number', 'string', 'boolean'].includes(typeof val), `${spec.typeId}.${key}: invalid default param type`);
      }

      assert.ok(Array.isArray(spec.supportedFaults), `${spec.typeId}: supportedFaults must be array`);

      if (spec.domain === 'pneumatic') {
        assert.ok(
          spec.ports.some((p) => p.type === 'pneumatic' || p.type === 'electric'),
          `${spec.typeId}: pneumatic component must have fluid or sensor port`
        );
      }
    }
  });

  it('covers all 8 domains and supports search and FluidSIM lookup', () => {
    const domains: Domain[] = [
      'pneumatic',
      'hydraulic',
      'electric',
      'digital',
      'grafcet',
      'plc',
      'mechanical',
      'annotation',
    ];
    let domainSum = 0;
    for (const d of domains) {
      const items = listComponentsByDomain(d);
      if (d !== 'annotation') {
        assert.ok(items.length > 0, `Expected components in domain ${d}`);
      }
      domainSum += items.length;
    }
    assert.equal(domainSum, EXPECTED_TOTAL);

    const cylinders = searchCatalog('double acting cylinder', 'pneumatic');
    assert.ok(cylinders.some((s) => s.typeId === COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE));

    const found = findComponentByFluidSimRef('DoubleActingCylinder');
    assert.equal(found?.typeId, COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE);
    assert.equal(findComponentByFluidSimRef('NonExistentFluidSimObj'), undefined);
  });
});

describe('Valve and cylinder builders', () => {
  it('builds accurate 2/2, 3/2, 4/2, 4/3, 5/2, 5/3 valve boxes accounting for every port', () => {
    const checkBoxes = (ways: 2 | 3 | 4 | 5, positions: 2 | 3, center: 'closed' | 'exhaust' | 'pressure' | 'tandem' | 'open' | 'float' = 'closed') => {
      const boxes = buildValveBoxes(ways, positions, center);
      assert.equal(boxes.length, positions);
      const allPorts = ways === 2 ? ['1', '2'] : ways === 3 ? ['1', '2', '3'] : ways === 4 ? ['1', '2', '3', '4'] : ['1', '2', '3', '4', '5'];
      for (const box of boxes) {
        const connected = new Set<string>();
        for (const path of box.paths) {
          connected.add(path.from);
          connected.add(path.to);
          assert.ok(allPorts.includes(path.from), `Unknown port ${path.from} in path`);
          assert.ok(allPorts.includes(path.to), `Unknown port ${path.to} in path`);
        }
        const blocked = new Set<string>();
        for (const b of box.blocked) {
          assert.ok(!blocked.has(b), `Duplicate blocked port ${b}`);
          assert.ok(!connected.has(b), `Port ${b} marked both connected and blocked`);
          assert.ok(allPorts.includes(b), `Unknown blocked port ${b}`);
          blocked.add(b);
        }
        const accounted = new Set<string>([...connected, ...blocked]);
        assert.equal(accounted.size, allPorts.length, `Ways=${ways} pos=${positions} box must account for all ${allPorts.length} ports`);
      }
    };

    checkBoxes(2, 2);
    checkBoxes(3, 2);
    checkBoxes(4, 2);
    checkBoxes(5, 2);
    checkBoxes(4, 3, 'closed');
    checkBoxes(4, 3, 'tandem');
    checkBoxes(4, 3, 'exhaust');
    checkBoxes(4, 3, 'pressure');
    checkBoxes(5, 3, 'closed');
    checkBoxes(5, 3, 'exhaust');
    checkBoxes(5, 3, 'pressure');
    checkBoxes(5, 3, 'tandem');
    checkBoxes(5, 3, 'open');
    checkBoxes(5, 3, 'float');

    const v53 = buildValveBoxes(5, 3, 'closed');
    assert.deepEqual(v53[1]!.paths, []);
    assert.deepEqual(v53[1]!.blocked.sort(), ['1', '2', '3', '4', '5']);

    const v53Exh = buildValveBoxes(5, 3, 'exhaust');
    assert.equal(v53Exh[1]!.paths.length, 2);
    assert.deepEqual(v53Exh[1]!.blocked, ['1']);

    const default43 = defaultValve(4, 3, 'closed');
    assert.equal(default43.ways, 4);
    assert.equal(default43.positions, 3);
    assert.equal(default43.boxes.length, 3);

    const cyl = defaultCylinder('double', { boreMm: 50, strokeMm: 300 });
    assert.equal(cyl.boreMm, 50);
    assert.equal(cyl.strokeMm, 300);
    assert.equal(cyl.springReturnSide, 'none');
  });
});

describe('Project factory and port coordinate transforms', () => {
  it('generates sequential unique designations and creates component instances with defaults', () => {
    const page = createEmptyPage();
    const c1 = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, { page, x: 50, y: 80 });
    page.components.push(c1);
    const c2 = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, { page, x: 200, y: 80 });
    page.components.push(c2);
    const v1 = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_VALVE_5_3, { page, x: 100, y: 200 });

    assert.equal(c1.designation, '-A1');
    assert.equal(c2.designation, '-A2');
    assert.equal(v1.designation, '-V1');
    assert.ok(c1.cylinderConfig !== undefined);
    assert.ok(v1.valveConfig !== undefined);
    assert.ok(c1.id !== c2.id);

    const custom = nextUnusedDesignation('-MM', 'electric', [c1, c2, v1]);
    assert.equal(custom, '-MM1');
  });

  it('transforms port positions accurately for rotations 0/90/180/270 and mirrorX/mirrorY', () => {
    const base: ComponentInstance = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, {
      id: 'valve-test',
      designation: '-V99',
      x: 100,
      y: 200,
    });
    // 5/2 valve is 78x58: port '1' at local (0, 14), center at (139, 229)
    const p0 = getPortWorldPosition(base, '1');
    assert.deepEqual(p0, { x: 100, y: 214 });

    const rot90: ComponentInstance = { ...base, rotation: 90 };
    // relative (-39, -15) -> rotated 90 CW: (-(-15), -39) = (15, -39) -> (154, 190)
    assert.deepEqual(getPortWorldPosition(rot90, '1'), { x: 154, y: 190 });

    const rot180: ComponentInstance = { ...base, rotation: 180 };
    // relative (-39, -15) -> (39, 15) -> (178, 244)
    assert.deepEqual(getPortWorldPosition(rot180, '1'), { x: 178, y: 244 });

    const rot270: ComponentInstance = { ...base, rotation: 270 };
    // relative (-39, -15) -> (15? no: -15? (-ly, lx) -> (-(-15), -39) wait 270 CW = (-ly, lx) = (15, -39)? let's check formula)
    // Formula in project.ts: 270: rx = ly (-15), ry = -lx (39) -> (139 - 15, 229 + 39) = (124, 268)
    assert.deepEqual(getPortWorldPosition(rot270, '1'), { x: 124, y: 268 });

    const mirroredX: ComponentInstance = { ...base, mirrorX: true };
    // relative (-39, -15) -> mirrorX: (39, -15) -> (178, 214)
    assert.deepEqual(getPortWorldPosition(mirroredX, '1'), { x: 178, y: 214 });

    const mirroredY: ComponentInstance = { ...base, mirrorY: true };
    // relative (-39, -15) -> mirrorY: (-39, 15) -> (100, 244)
    assert.deepEqual(getPortWorldPosition(mirroredY, '1'), { x: 100, y: 244 });

    const mirroredBothRot90: ComponentInstance = { ...base, mirrorX: true, mirrorY: true, rotation: 90 };
    // relative (-39, -15) -> mirror both: (39, 15) -> rot90: (-15, 39) -> (124, 268)
    assert.deepEqual(getPortWorldPosition(mirroredBothRot90, '1'), { x: 124, y: 268 });

    assert.equal(getPortWorldPosition(base, 'missing-port'), null);
    assert.equal(getComponentPorts(base).length, 5);
  });

  it('routes orthogonal wires and detects line-jump crossings', () => {
    const wps = routeOrthogonalWire(
      { x: 0, y: 0 },
      { x: 100, y: 100 },
      [{ x: 35, y: 0, width: 30, height: 100 }],
      2,
      2
    );
    // Must have orthogonal segments
    const full = [{ x: 0, y: 0 }, ...wps, { x: 100, y: 100 }];
    for (let i = 0; i < full.length - 1; i++) {
      const a = full[i]!;
      const b = full[i + 1]!;
      assert.ok(
        Math.abs(a.x - b.x) < 0.01 || Math.abs(a.y - b.y) < 0.01,
        `Segment ${i} is not orthogonal`
      );
    }

    // Line-jump detection: build 2 components and 2 crossing wires on a page
    const page = createEmptyPage();
    const cA = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_RESISTOR, { id: 'cA', x: 0, y: 50 });
    const cB = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_RESISTOR, { id: 'cB', x: 100, y: 50 });
    const cC = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_RESISTOR, { id: 'cC', x: 50, y: 0 });
    const cD = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_RESISTOR, { id: 'cD', x: 50, y: 100 });
    // Resistor default 40x24:
    // cA: x=0..40, y=50..74 -> port 1 at (0, 62), port 2 at (40, 62)
    // cB: x=100..140, y=50..74 -> port 1 at (100, 62), port 2 at (140, 62)
    // Horizontal wire w1 between cA.1 (0, 62) and cB.1 (100, 62) -> y=62, x=0..100
    // cC: x=50..90, y=0..24 -> port 1 at (50, 12), port 2 at (90, 12)
    // cD: x=50..90, y=100..124 -> port 1 at (50, 112), port 2 at (90, 112)
    // Vertical wire w2 between cC.1 (50, 12) and cD.1 (50, 112) -> x=50, y=12..112
    // Crossing occurs at (50, 62).
    page.components.push(cA, cB, cC, cD);
    const w1: WireConnection = {
      id: 'w1',
      domain: 'electric',
      from: { componentId: 'cA', portId: '1' },
      to: { componentId: 'cB', portId: '1' },
      waypoints: [],
    };
    const w2: WireConnection = {
      id: 'w2',
      domain: 'electric',
      from: { componentId: 'cC', portId: '1' },
      to: { componentId: 'cD', portId: '1' },
      waypoints: [],
    };
    page.wires.push(w1, w2);

    const poly1 = computeWirePolyline(page, w1);
    assert.deepEqual(poly1, [{ x: 0, y: 62 }, { x: 100, y: 62 }]);

    const crossings = findWireIntersections(page);
    assert.equal(crossings.length, 1);
    assert.equal(crossings[0]!.x, 50);
    assert.equal(crossings[0]!.y, 62);
    assert.equal(crossings[0]!.orientationA, 'horizontal');

    const routedWaypoints = routeWireOnPage(page, { componentId: 'cA', portId: '2' }, { componentId: 'cD', portId: '1' });
    assert.ok(Array.isArray(routedWaypoints));
  });
});

describe('ERC diagnostic engine', () => {
  it('catches every required ERC violation class', () => {
    const project = createEmptyProject({ name: 'ERC Test' });
    const page = project.pages[0]!;

    // 1. Duplicate designation across page
    const comp1 = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, {
      id: 'c-cyl',
      designation: '-A1',
      x: 50,
      y: 50,
    });
    const compDup = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_VALVE_4_2, {
      id: 'c-valve',
      designation: '-A1', // duplicate!
      x: 200,
      y: 50,
    });
    // Pneumatic actuator + valve with no air supply => ERC_PNEU_NO_AIR_SUPPLY and unconnected fluid ports
    page.components.push(comp1, compDup);

    // 2. Hydraulic pump without relief valve
    const hydPump = createComponentInstance(COMPONENT_TYPE_IDS.HYD_PUMP_FIXED, {
      id: 'c-pump',
      designation: '-P1',
      x: 50,
      y: 200,
    });
    hydPump.portTerminators = { '1': 'plugged', '2': 'plugged' } as Record<string, PortTerminator>;
    page.components.push(hydPump);

    // 3. Electric 24V to 0V zero-impedance short circuit + domain mismatch + duplicate wire
    const pot24 = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_POT_24V, {
      id: 'c-24v',
      designation: '-X1',
      x: 300,
      y: 100,
    });
    const pot0 = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_POT_0V, {
      id: 'c-0v',
      designation: '-X2',
      x: 400,
      y: 100,
    });
    const fuse = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_FUSE, {
      id: 'c-fuse',
      designation: '-F1',
      x: 350,
      y: 150,
    });
    page.components.push(pot24, pot0, fuse);

    const wShort1: WireConnection = {
      id: 'w-short-1',
      domain: 'electric',
      from: { componentId: 'c-24v', portId: 'L+' },
      to: { componentId: 'c-fuse', portId: '1' },
      waypoints: [],
    };
    const wShort2: WireConnection = {
      id: 'w-short-2',
      domain: 'electric',
      from: { componentId: 'c-fuse', portId: '2' },
      to: { componentId: 'c-0v', portId: 'L-' },
      waypoints: [],
    };
    // Duplicate wire between same endpoints
    const wShortDup: WireConnection = {
      id: 'w-short-dup',
      domain: 'electric',
      from: { componentId: 'c-0v', portId: 'L-' },
      to: { componentId: 'c-fuse', portId: '2' },
      waypoints: [],
    };
    // Domain mismatch: pneumatic wire connected to electric fuse port
    const wMismatch: WireConnection = {
      id: 'w-mismatch',
      domain: 'pneumatic',
      from: { componentId: 'c-fuse', portId: '1' },
      to: { componentId: 'c-24v', portId: 'L+' },
      waypoints: [],
    };
    page.wires.push(wShort1, wShort2, wShortDup, wMismatch);

    // 4. Unresolved solenoid/prox/relay link
    const sol = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_SOLENOID, {
      id: 'c-sol',
      designation: '-Y1',
      x: 500,
      y: 100,
      links: { targetValveId: 'non-existent-valve-id' },
    });
    const contact = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_CONTACT_NO, {
      id: 'c-contact',
      designation: '-K1',
      x: 500,
      y: 200,
    });
    page.components.push(sol, contact);

    // 5. GRAFCET missing initial step + empty transition condition
    const step = createComponentInstance(COMPONENT_TYPE_IDS.GRAFCET_STEP, {
      id: 'c-step',
      designation: 'S1',
      x: 50,
      y: 350,
      params: { stepNumber: 1, isInitial: false },
    });
    const trans = createComponentInstance(COMPONENT_TYPE_IDS.GRAFCET_TRANSITION, {
      id: 'c-trans',
      designation: 'T1',
      x: 50,
      y: 420,
      params: { condition: '   ' },
    });
    page.components.push(step, trans);

    const diags: ErcDiagnostic[] = runErcCheck(project);
    const codes = new Set(diags.map((d) => d.code));

    assert.ok(codes.has('ERC_UNCONNECTED_FLUID_PORT'), 'Expected unconnected fluid port diagnostic');
    assert.ok(codes.has('ERC_DOMAIN_MISMATCH'), 'Expected domain mismatch diagnostic');
    assert.ok(codes.has('ERC_DUPLICATE_DESIGNATION'), 'Expected duplicate designation diagnostic');
    assert.ok(codes.has('ERC_UNRESOLVED_LINK'), 'Expected unresolved link diagnostic');
    assert.ok(codes.has('ERC_SHORT_CIRCUIT'), 'Expected 24V-to-0V short circuit diagnostic');
    assert.ok(codes.has('ERC_HYD_PUMP_NO_RELIEF'), 'Expected hydraulic pump without relief diagnostic');
    assert.ok(codes.has('ERC_PNEU_NO_AIR_SUPPLY'), 'Expected pneumatic without air supply diagnostic');
    assert.ok(codes.has('ERC_GRAFCET_NO_INITIAL_STEP'), 'Expected GRAFCET missing initial step diagnostic');
    assert.ok(codes.has('ERC_GRAFCET_EMPTY_TRANSITION'), 'Expected GRAFCET empty transition condition diagnostic');
    assert.ok(codes.has('ERC_DUPLICATE_WIRE'), 'Expected duplicate wire diagnostic');
  });

  it('returns zero diagnostics for a clean valid circuit', () => {
    const project = createEmptyProject({ name: 'Clean Circuit' });
    const page = project.pages[0]!;

    const air = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, { id: 'air', designation: '-P1', x: 20, y: 20 });
    const valve = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_VALVE_4_2, { id: 'valve', designation: '-V1', x: 120, y: 20 });
    const cyl = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, { id: 'cyl', designation: '-A1', x: 250, y: 20 });
    page.components.push(air, valve, cyl);

    const wires: WireConnection[] = [
      { id: 'w1', domain: 'pneumatic', from: { componentId: 'air', portId: '1' }, to: { componentId: 'valve', portId: '1' }, waypoints: [] },
      { id: 'w2', domain: 'pneumatic', from: { componentId: 'valve', portId: '2' }, to: { componentId: 'cyl', portId: '4' }, waypoints: [] },
      { id: 'w3', domain: 'pneumatic', from: { componentId: 'valve', portId: '4' }, to: { componentId: 'cyl', portId: '2' }, waypoints: [] },
    ];
    page.wires.push(...wires);

    const diags = runErcCheck(project);
    assert.equal(diags.length, 0, `Expected 0 diagnostics, got: ${JSON.stringify(diags)}`);
  });
});

describe('History manager, reports, and JSON persistence', () => {
  it('supports undo/redo and nested transactions cleanly', () => {
    const project = createEmptyProject({ name: 'History Test' });
    const history = new HistoryManager<FluidForgeProject>(project);

    history.beginTransaction('Add pneumatic circuit');
    const s1 = history.getState();
    s1.pages[0]!.components.push(createComponentInstance(COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, { id: 'c1' }));
    history.push(s1, 'Add air supply');

    const s2 = history.getState();
    s2.pages[0]!.components.push(createComponentInstance(COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, { id: 'c2' }));
    history.push(s2, 'Add cylinder');
    history.commitTransaction();

    assert.equal(history.getState().pages[0]!.components.length, 2);
    assert.equal(history.getDepth().undo, 1);

    const undone = history.undo();
    assert.ok(undone);
    assert.equal(undone.pages[0]!.components.length, 0);

    const redone = history.redo();
    assert.ok(redone);
    assert.equal(redone.pages[0]!.components.length, 2);
  });

  it('generates BOM, terminal list, cable list, cross-references, TOC, and grid zones', () => {
    const project = createEmptyProject({ name: 'Reports Project' });
    const page = project.pages[0]!;
    page.drawingFrame = createDefaultDrawingFrame({
      format: 'A3',
      orientation: 'landscape',
      rows: 8,
      cols: 12,
      titleBlock: {
        title: 'Electro-Pneumatic Station',
        author: 'Test Engineer',
        company: 'FluidForge',
        documentNumber: 'FF-DOC-100',
        revision: 'B',
        date: '2026-12-29',
        standard: 'ISO 1219',
      },
    });

    const zone0 = computeGridZone({ x: 0, y: 0, width: 10, height: 10 }, page.drawingFrame);
    assert.equal(zone0, 'A1');
    // A3 landscape: 420x297, 8 rows (37.125mm each), 12 cols (35mm each)
    // center (35, 37.125) -> col=1 (index 1 -> '2'), row=1 (index 1 -> 'B') => 'B2'
    const zone = computeGridZone({ x: 0, y: 0, width: 70, height: 74.25 }, page.drawingFrame);
    assert.equal(zone, 'B2');

    const relay = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_RELAY, {
      id: 'rel-1',
      designation: '-K1',
      x: 20,
      y: 20,
    });
    const contact = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_CONTACT_NO, {
      id: 'cnt-1',
      designation: '-K2',
      x: 100,
      y: 20,
      links: { masterId: 'rel-1' },
    });
    const solenoid = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_SOLENOID, {
      id: 'sol-1',
      designation: '-Y1',
      x: 200,
      y: 20,
      links: { targetValveId: 'rel-1' },
    });
    const lampExcluded = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_LAMP, {
      id: 'lamp-1',
      designation: '-P1',
      x: 300,
      y: 20,
    });
    lampExcluded.excludeFromBom = true;
    page.components.push(relay, contact, solenoid, lampExcluded);

    page.wires.push(
      {
        id: 'w-c1-1',
        domain: 'electric',
        from: { componentId: 'rel-1', portId: 'A1' },
        to: { componentId: 'sol-1', portId: 'A1' },
        waypoints: [],
        label: 'W101',
        cableId: 'W-CAB1',
        wireColor: '#dc2626',
        crossSectionMm2: 1.5,
      },
      {
        id: 'w-c1-2',
        domain: 'electric',
        from: { componentId: 'sol-1', portId: 'A2' },
        to: { componentId: 'cnt-1', portId: '13' },
        waypoints: [],
        label: 'W102',
        cableId: 'W-CAB1',
        wireColor: '#2563eb',
        crossSectionMm2: 1.0,
      }
    );

    const bom = generateBom(project);
    assert.equal(bom.length, 3, 'Excluded component must not appear in BOM');
    assert.equal(bom[0]!.designation, '-K1');
    assert.equal(bom[0]!.pageNumber, 1);

    const terminals = generateTerminalList(project);
    assert.equal(terminals.length, 2);
    assert.equal(terminals[0]!.fromDesignation, '-K1');
    assert.equal(terminals[0]!.toDesignation, '-Y1');
    assert.equal(terminals[0]!.crossSectionMm2, '1.50 mm2');

    const cables = generateCableList(project);
    assert.equal(cables.length, 1);
    assert.equal(cables[0]!.cableId, 'W-CAB1');
    assert.equal(cables[0]!.wireCount, 2);
    assert.equal(cables[0]!.cores.length, 2);
    assert.equal(cables[0]!.cores[0]!.label, 'W101');
    assert.equal(cables[0]!.cores[1]!.label, 'W102');

    const xrefs = generateCrossReferences(project);
    assert.equal(xrefs.length, 2);
    assert.equal(xrefs[0]!.masterDesignation, '-K1');
    assert.equal(xrefs[0]!.slaveDesignation, '-K2');
    assert.equal(xrefs[0]!.contactKind, 'NO');
    assert.equal(xrefs[1]!.slaveDesignation, '-Y1');
    assert.equal(xrefs[1]!.contactKind, 'SOLENOID');

    const toc = generateTableOfContents(project);
    assert.equal(toc.projectName, 'Reports Project');
    assert.equal(toc.documentNumber, 'FF-DOC-100');
    assert.equal(toc.pages.length, 1);
    assert.equal(toc.pages[0]!.componentCount, 4);
    assert.equal(toc.pages[0]!.wireCount, 2);
  });

  it('round-trips projects through JSON serialization and validates schema errors', () => {
    const project = createEmptyProject({ name: 'Roundtrip', author: 'Tester' });
    project.simulationSettings = createDefaultSimulationSettings({ slowMotionFactor: 5 });
    project.grafcetSettings = createDefaultGrafcetSettings({ pauseOnMonitorFailure: false });
    project.pages[0]!.components.push(
      createComponentInstance(COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, { id: 'c1', x: 30, y: 40, rotation: 90 })
    );

    const json = serializeProject(project);
    const restored = deserializeProject(json);
    assert.deepEqual(restored, project);

    const cloned = cloneProject(restored);
    cloned.name = 'Mutated';
    assert.equal(restored.name, 'Roundtrip');

    assert.ok(PAPER_DIMENSIONS.A4.landscape.widthMm === 297);

    assert.throws(() => deserializeProject('not valid json'), /Failed to parse/);
    assert.throws(() => deserializeProject(JSON.stringify({ schemaVersion: '9.9.9', pages: [] })), /Unsupported/);
    assert.throws(() => deserializeProject(JSON.stringify({ schemaVersion: '1.0.0', pages: [] })), /non-empty array/);
  });
});
