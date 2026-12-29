// SPDX-License-Identifier: AGPL-3.0-only
// Comprehensive test suite for @fluidforge/symbols covering all 135 component types,
// animation/state reactivity, Canvas2D rendering, and multi-domain standalone SVG output.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { COMPONENT_TYPE_IDS } from '../../core/src/typeIds.ts';
import type {
  CircuitPage,
  ComponentInstance,
  ComponentRuntimeState,
  Domain,
  PortType,
  SimulationSnapshot,
  VectorPrimitive,
} from '../../core/src/types.ts';
import {
  DARK_THEME,
  LIGHT_THEME,
  buildComponentPrimitives,
  drawPrimitivesToCanvas,
  getPressureColor,
  getVoltageColor,
  renderPageToCanvas,
  renderPageToSvg,
  renderPrimitivesToSvg,
  transformComponentPrimitives,
  type Canvas2DContextLike,
} from '../src/index.ts';

function domainForTypeId(typeId: string): Domain {
  if (typeId.startsWith('pneu.')) return 'pneumatic';
  if (typeId.startsWith('hyd.')) return 'hydraulic';
  if (typeId.startsWith('elec.')) return 'electric';
  if (typeId.startsWith('dig.')) return 'digital';
  if (typeId.startsWith('grafcet.')) return 'grafcet';
  if (typeId.startsWith('plc.')) return 'plc';
  return 'mechanical';
}

function portTypeForDomain(domain: Domain): PortType {
  if (domain === 'pneumatic') return 'pneumatic';
  if (domain === 'hydraulic') return 'hydraulic';
  if (domain === 'electric') return 'electric';
  if (domain === 'digital') return 'digital';
  if (domain === 'grafcet') return 'grafcet';
  if (domain === 'mechanical') return 'mechanical';
  return 'signal';
}

function makeComponent(typeId: string, overrides: Partial<ComponentInstance> = {}): ComponentInstance {
  const domain = domainForTypeId(typeId);
  const w = typeId.startsWith('grafcet.plc_') || typeId === 'grafcet.subgrafcet' ? 76 : 48;
  const h = typeId.startsWith('grafcet.plc_') || typeId === 'grafcet.subgrafcet' ? 56 : 36;
  return {
    id: `comp-${typeId}`,
    typeId,
    designation: '1A',
    description: typeId === 'grafcet.step' ? 'S0' : undefined,
    x: 30,
    y: 30,
    width: w,
    height: h,
    rotation: 0,
    layerId: 'layer-main',
    params: {},
    ...overrides,
  };
}

function assertFinitePrimitives(prims: VectorPrimitive[], context: string): void {
  assert.ok(prims.length > 0, `${context}: expected non-empty VectorPrimitive[]`);
  for (const p of prims) {
    const nums: number[] = [];
    if (p.kind === 'line') {
      nums.push(p.x1, p.y1, p.x2, p.y2);
    } else if (p.kind === 'polyline') {
      assert.ok(p.points.length >= 2, `${context}: polyline must have >= 2 points`);
      for (const pt of p.points) nums.push(pt.x, pt.y);
    } else if (p.kind === 'rect') {
      nums.push(p.x, p.y, p.width, p.height);
    } else if (p.kind === 'circle') {
      nums.push(p.cx, p.cy, p.r);
    } else if (p.kind === 'arc') {
      nums.push(p.cx, p.cy, p.r, p.startAngle, p.endAngle);
    } else if (p.kind === 'text') {
      nums.push(p.x, p.y);
      assert.equal(typeof p.text, 'string', `${context}: text primitive must have string text`);
    }
    for (const n of nums) {
      assert.ok(Number.isFinite(n), `${context}: non-finite coordinate ${n} in ${JSON.stringify(p)}`);
    }
  }
}

function primitivesSignature(prims: VectorPrimitive[]): string {
  return JSON.stringify(prims);
}

describe('Component registry coverage (all COMPONENT_TYPE_IDS)', () => {
  const allTypeIds = Object.values(COMPONENT_TYPE_IDS);

  it('covers every registered component typeId (165 total)', () => {
    assert.equal(allTypeIds.length, 165, 'Expected all 165 COMPONENT_TYPE_IDS entries');
  });

  it('generates genuine finite vector primitives for all 165 types in both LIGHT and DARK themes', () => {
    for (const typeId of allTypeIds) {
      const comp = makeComponent(typeId);
      const lightPrims = buildComponentPrimitives(comp, undefined, LIGHT_THEME);
      assertFinitePrimitives(lightPrims, `${typeId} (light)`);
      const darkPrims = buildComponentPrimitives(comp, undefined, DARK_THEME);
      assertFinitePrimitives(darkPrims, `${typeId} (dark)`);
    }
  });

  it('transforms primitives cleanly under rotation (90/180/270) and mirrorX/mirrorY', () => {
    const rotations: Array<0 | 90 | 180 | 270> = [0, 90, 180, 270];
    for (const rot of rotations) {
      const comp = makeComponent('pneu.cyl_double', { rotation: rot, mirrorX: rot === 90 });
      const base = buildComponentPrimitives(comp, undefined, LIGHT_THEME);
      const transformed = transformComponentPrimitives(base, comp);
      assertFinitePrimitives(transformed, `cyl_double rot=${rot}`);
    }
  });
});

describe('Animated & state-reactive symbol transitions', () => {
  it('displaces animated pneumatic and hydraulic cylinder pistons between strokeRatio 0 and 1', () => {
    const cylTypes = [
      'pneu.cyl_double',
      'pneu.cyl_single',
      'pneu.cyl_rodless',
      'pneu.cyl_tandem',
      'pneu.cyl_multipos',
      'hyd.cyl_double',
      'hyd.cyl_single',
    ];
    for (const typeId of cylTypes) {
      const comp = makeComponent(typeId);
      const p0 = buildComponentPrimitives(comp, { componentId: comp.id, strokeRatio: 0, pressureABar: 6, pressureBBar: 0 }, LIGHT_THEME);
      const p1 = buildComponentPrimitives(comp, { componentId: comp.id, strokeRatio: 1, pressureABar: 0, pressureBBar: 6 }, LIGHT_THEME);
      assert.notEqual(primitivesSignature(p0), primitivesSignature(p1), `${typeId} should animate with strokeRatio`);
    }
  });

  it('animates fluidic muscle bulge/contraction with strokeRatio', () => {
    const comp = makeComponent('pneu.fluidic_muscle');
    const p0 = buildComponentPrimitives(comp, { componentId: comp.id, strokeRatio: 0 }, LIGHT_THEME);
    const p1 = buildComponentPrimitives(comp, { componentId: comp.id, strokeRatio: 1 }, LIGHT_THEME);
    assert.notEqual(primitivesSignature(p0), primitivesSignature(p1));
  });

  it('shifts directional valve active box and spool highlight according to spoolPosition', () => {
    const valveTypes = [
      'pneu.valve_2_2',
      'pneu.valve_3_2',
      'pneu.valve_4_2',
      'pneu.valve_4_3',
      'pneu.valve_5_2',
      'pneu.valve_5_3',
      'pneu.valve_prop_5_3',
      'hyd.valve_2_2',
      'hyd.valve_4_3',
    ];
    for (const typeId of valveTypes) {
      const comp = makeComponent(typeId, { width: 76, height: 44 });
      const p0 = buildComponentPrimitives(comp, { componentId: comp.id, spoolPosition: 0 }, LIGHT_THEME);
      const p1 = buildComponentPrimitives(comp, { componentId: comp.id, spoolPosition: 1 }, LIGHT_THEME);
      assert.notEqual(primitivesSignature(p0), primitivesSignature(p1), `${typeId} should react to spoolPosition`);
    }
  });

  it('pivots electrical switch contact blade between actuated=false and actuated=true', () => {
    const switchTypes = [
      'elec.switch_no_pb',
      'elec.switch_nc_pb',
      'elec.switch_no_detent',
      'elec.switch_co_pb',
      'elec.estop_mushroom',
      'elec.contact_no',
      'elec.contact_nc',
      'elec.limit_no',
      'elec.prox_mag',
    ];
    for (const typeId of switchTypes) {
      const comp = makeComponent(typeId);
      const open = buildComponentPrimitives(comp, { componentId: comp.id, actuated: false }, LIGHT_THEME);
      const closed = buildComponentPrimitives(comp, { componentId: comp.id, actuated: true }, LIGHT_THEME);
      assert.notEqual(primitivesSignature(open), primitivesSignature(closed), `${typeId} should react to actuated`);
    }
  });

  it('energizes lamp/LED/coil visuals and changes fuse appearance when blown', () => {
    const lamp = makeComponent('elec.lamp');
    const off = buildComponentPrimitives(lamp, { componentId: lamp.id, energized: false }, LIGHT_THEME);
    const on = buildComponentPrimitives(lamp, { componentId: lamp.id, energized: true }, LIGHT_THEME);
    assert.notEqual(primitivesSignature(off), primitivesSignature(on));

    const led = makeComponent('elec.led');
    const ledOff = buildComponentPrimitives(led, { componentId: led.id, energized: false }, LIGHT_THEME);
    const ledOn = buildComponentPrimitives(led, { componentId: led.id, energized: true }, LIGHT_THEME);
    assert.notEqual(primitivesSignature(ledOff), primitivesSignature(ledOn));

    const fuse = makeComponent('elec.fuse');
    const good = buildComponentPrimitives(fuse, { componentId: fuse.id, faultActive: false }, LIGHT_THEME);
    const blown = buildComponentPrimitives(fuse, { componentId: fuse.id, faultActive: true }, LIGHT_THEME);
    assert.notEqual(primitivesSignature(good), primitivesSignature(blown));
  });

  it('updates manometer needle and gauge readout with pressureBar', () => {
    const gauge = makeComponent('pneu.manometer');
    const low = buildComponentPrimitives(gauge, { componentId: gauge.id, pressureBar: 1.0 }, LIGHT_THEME);
    const high = buildComponentPrimitives(gauge, { componentId: gauge.id, pressureBar: 8.5 }, LIGHT_THEME);
    assert.notEqual(primitivesSignature(low), primitivesSignature(high));
  });

  it('marks active GRAFCET step with token dot and live stepTimeS badge', () => {
    const step = makeComponent('grafcet.step', { description: 'S12' });
    const idle = buildComponentPrimitives(step, { componentId: step.id, activeStep: false }, LIGHT_THEME);
    const active = buildComponentPrimitives(step, { componentId: step.id, activeStep: true, stepTimeS: 1.45 }, LIGHT_THEME);
    assert.notEqual(primitivesSignature(idle), primitivesSignature(active));
    const hasTimerText = active.some((p) => p.kind === 'text' && p.text.includes('1.45s'));
    assert.ok(hasTimerText, 'Active GRAFCET step should display live stepTimeS badge');
  });

  it("renders distinct 7-segment bars for '0' vs '8'", () => {
    const seg = makeComponent('dig.seven_seg', { width: 44, height: 54 });
    const zero = buildComponentPrimitives(seg, { componentId: seg.id, displayValue: '0' }, LIGHT_THEME);
    const eight = buildComponentPrimitives(seg, { componentId: seg.id, displayValue: '8' }, LIGHT_THEME);
    assert.notEqual(primitivesSignature(zero), primitivesSignature(eight));
    // 8 has 7 lit segments, 0 has 6 lit segments; verify count of on-color rects
    const countLit = (prims: VectorPrimitive[]): number =>
      prims.filter((p) => p.kind === 'rect' && p.fill === LIGHT_THEME.segOnColor).length;
    assert.equal(countLit(zero), 6);
    assert.equal(countLit(eight), 7);
  });

  it('renders PLC I/O rack pin states with live indicators', () => {
    const rack = makeComponent('grafcet.plc_16i16q', { width: 80, height: 64 });
    const idle = buildComponentPrimitives(rack, { componentId: rack.id, pinStates: {} }, LIGHT_THEME);
    const live = buildComponentPrimitives(
      rack,
      { componentId: rack.id, pinStates: { I0: true, I7: true, Q3: true, Q15: true } },
      LIGHT_THEME,
    );
    assert.notEqual(primitivesSignature(idle), primitivesSignature(live));
  });
});

describe('Theme helpers & custom embedded symbol handling', () => {
  it('computes pressure and voltage colors properly', () => {
    assert.equal(getPressureColor(6.0, 'pneumatic', LIGHT_THEME), LIGHT_THEME.wireWorking);
    assert.equal(getPressureColor(1.0, 'pneumatic', LIGHT_THEME), LIGHT_THEME.wireLowPressure);
    assert.equal(getPressureColor(-0.7, 'pneumatic', LIGHT_THEME), LIGHT_THEME.vacuumColor);
    assert.equal(getPressureColor(120, 'hydraulic', LIGHT_THEME), LIGHT_THEME.hydHighPressure);
    assert.equal(getPressureColor(8, 'hydraulic', LIGHT_THEME), LIGHT_THEME.hydPilotLow);
    assert.equal(getVoltageColor(24, true, LIGHT_THEME), LIGHT_THEME.elec24V);
    assert.equal(getVoltageColor(0, true, LIGHT_THEME), LIGHT_THEME.elec0V);
  });

  it('renders scaled customSymbol primitives cleanly', () => {
    const comp = makeComponent('pneu.cyl_double', {
      width: 48,
      height: 36,
      customSymbol: {
        width: 24,
        height: 18,
        primitives: [
          { kind: 'rect', x: 2, y: 2, width: 20, height: 14, stroke: '#111827' },
          { kind: 'circle', cx: 12, cy: 9, r: 4, fill: '#0052cc' },
        ],
      },
    });
    const prims = buildComponentPrimitives(comp, undefined, LIGHT_THEME);
    assert.equal(prims.length, 2);
    const rect = prims[0]!;
    assert.equal(rect.kind, 'rect');
    if (rect.kind === 'rect') {
      assert.equal(rect.x, 4);
      assert.equal(rect.width, 40);
    }
  });
});

describe('Standalone SVG & Canvas2D page rendering', () => {
  function makeMultiDomainPage(): CircuitPage {
    return {
      id: 'page-1',
      name: 'Multi-Domain Demo',
      pageNumber: 1,
      drawingFrame: {
        format: 'A4',
        orientation: 'landscape',
        widthMm: 297,
        heightMm: 210,
        showBorder: true,
        showGridDividers: true,
        rows: 4,
        cols: 6,
        showTitleBlock: true,
        titleBlock: {
          title: 'Electro-Pneumatic Pallet Press',
          subtitle: 'GRAFCET + PLC + Hydraulics Demo',
          author: 'FluidForge',
          company: 'FOSS Engineering',
          documentNumber: 'FF-DRW-001',
          revision: 'A',
          date: '2026-12-29',
          standard: 'ISO 1219-1 / IEC 60617 / IEC 60848',
        },
      },
      layers: [{ id: 'layer-main', name: 'Main', visible: true, locked: false }],
      components: [
        makeComponent('pneu.air_supply', { id: 'c1', designation: '-P1', x: 30, y: 40, width: 36, height: 36 }),
        makeComponent('pneu.valve_5_3', { id: 'c2', designation: '1V1', x: 90, y: 40, width: 78, height: 46 }),
        makeComponent('pneu.cyl_double', { id: 'c3', designation: '1A1', x: 195, y: 42, width: 66, height: 38 }),
        makeComponent('elec.switch_no_pb', { id: 'c4', designation: 'S1', x: 34, y: 120, width: 30, height: 42 }),
        makeComponent('elec.lamp', { id: 'c5', designation: 'H1', x: 86, y: 122, width: 30, height: 38 }),
        makeComponent('grafcet.step', { id: 'c6', designation: 'S0', description: 'S0', x: 150, y: 118, width: 36, height: 36 }),
        makeComponent('dig.seven_seg', { id: 'c7', designation: 'D1', x: 215, y: 112, width: 36, height: 46 }),
      ],
      wires: [
        {
          id: 'w1',
          domain: 'pneumatic',
          from: { componentId: 'c1', portId: 'out' },
          to: { componentId: 'c2', portId: 'p' },
          waypoints: [{ x: 66, y: 88 }],
          lineStyle: 'working',
        },
        {
          id: 'w2',
          domain: 'pneumatic',
          from: { componentId: 'c2', portId: 'a' },
          to: { componentId: 'c3', portId: 'a' },
          waypoints: [{ x: 182, y: 60 }],
          lineStyle: 'working',
        },
        {
          id: 'w3',
          domain: 'electric',
          from: { componentId: 'c4', portId: 'out' },
          to: { componentId: 'c5', portId: 'in' },
          waypoints: [{ x: 86, y: 145 }],
          lineStyle: 'electric',
        },
        {
          // Crossing wire to verify line-jump rendering
          id: 'w4',
          domain: 'electric',
          from: { componentId: 'c4', portId: 'out' },
          to: { componentId: 'c6', portId: 'top' },
          waypoints: [{ x: 50, y: 95 }, { x: 168, y: 95 }, { x: 168, y: 118 }],
          lineStyle: 'signal',
        },
      ],
      annotations: [
        {
          id: 'ann-1',
          kind: 'text',
          layerId: 'layer-main',
          x: 120,
          y: 180,
          text: 'FluidForge Schematic Sheet',
          fontSize: 8,
        },
      ],
      plcPrograms: [],
      faults: [
        {
          id: 'f-1',
          componentId: 'c5',
          faultType: 'coil_burnout',
          severity: 1,
          active: true,
          hidden: false,
          repaired: false,
          description: 'Lamp coil open',
        },
      ],
    };
  }

  function makeSnapshot(): SimulationSnapshot {
    const compStates: Record<string, ComponentRuntimeState> = {
      c1: { componentId: 'c1', pressureBar: 6.0 },
      c2: { componentId: 'c2', spoolPosition: 1, flowLMin: 420 },
      c3: { componentId: 'c3', strokeRatio: 0.72, positionMm: 72, pressureABar: 5.8, pressureBBar: 0.2 },
      c4: { componentId: 'c4', actuated: true, voltageV: 24 },
      c5: { componentId: 'c5', energized: true, voltageV: 24, faultActive: true },
      c6: { componentId: 'c6', activeStep: true, stepTimeS: 2.35 },
      c7: { componentId: 'c7', displayValue: '8' },
    };
    return {
      timeS: 2.35,
      stepCount: 1175,
      running: true,
      paused: false,
      components: compStates,
      wires: {
        w1: { wireId: 'w1', domain: 'pneumatic', pressureBar: 6.0, flowLMin: 420, flowDirection: 1, energized: true },
        w2: { wireId: 'w2', domain: 'pneumatic', pressureBar: 5.8, flowLMin: 420, flowDirection: 1, energized: true },
        w3: { wireId: 'w3', domain: 'electric', voltageV: 24, currentA: 0.25, flowDirection: 1, energized: true, shortCircuit: true },
        w4: { wireId: 'w4', domain: 'electric', voltageV: 24, currentA: 0.05, flowDirection: 1, energized: true },
      },
      grafcet: { activeSteps: ['c6'], stepTimers: { c6: 2.35 }, variables: {}, forcingActive: {}, monitoringViolations: [] },
      plc: { variables: {}, scanTimeMs: 0.4, errors: [] },
      oscilloscope: [],
      displacementSteps: [],
      warnings: [],
    };
  }

  it('renderPageToSvg produces valid standalone SVG containing frame, wires, symbols, and labels', () => {
    const page = makeMultiDomainPage();
    const snapshot = makeSnapshot();
    const svg = renderPageToSvg(page, snapshot, { theme: LIGHT_THEME, showGrid: true });

    assert.ok(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg '), 'SVG must start with XML + <svg>');
    assert.ok(svg.includes('</svg>'), 'SVG must close with </svg>');
    assert.ok(svg.includes('viewBox="0 0 297 210"'), 'SVG must match A4 landscape mm viewBox');
    assert.ok(svg.includes('Electro-Pneumatic Pallet Press'), 'SVG must contain title block title');
    assert.ok(svg.includes('1V1'), 'SVG must contain component designation label');
    assert.ok(svg.includes('2.35s'), 'SVG must contain live GRAFCET step timer badge');
    assert.ok(svg.includes('FluidForge Schematic Sheet'), 'SVG must contain annotations');

    // Balanced tag sanity check for major elements
    const openSvg = (svg.match(/<svg\b/g) ?? []).length;
    const closeSvg = (svg.match(/<\/svg>/g) ?? []).length;
    assert.equal(openSvg, 1);
    assert.equal(closeSvg, 1);
    assert.ok(
      !svg.includes('NaN') && !svg.includes('Infinity') && !svg.includes('undefined'),
      'SVG must not contain NaN, Infinity, or undefined coordinates',
    );
  });

  it('renderPrimitivesToSvg works standalone with DARK_THEME', () => {
    const comp = makeComponent('grafcet.step');
    const prims = buildComponentPrimitives(comp, { componentId: comp.id, activeStep: true }, DARK_THEME);
    const svg = renderPrimitivesToSvg(prims, {
      width: 48,
      height: 36,
      theme: DARK_THEME,
    });
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
    assert.ok(svg.includes(DARK_THEME.paperBackground));
    assert.ok(svg.includes('</svg>'));
  });

  it('drawPrimitivesToCanvas and renderPageToCanvas invoke Canvas2D APIs cleanly', () => {
    const calls: string[] = [];
    const mockCtx: Canvas2DContextLike = {
      save: () => calls.push('save'),
      restore: () => calls.push('restore'),
      translate: () => calls.push('translate'),
      scale: () => calls.push('scale'),
      setLineDash: () => calls.push('setLineDash'),
      beginPath: () => calls.push('beginPath'),
      closePath: () => calls.push('closePath'),
      moveTo: () => calls.push('moveTo'),
      lineTo: () => calls.push('lineTo'),
      arc: () => calls.push('arc'),
      roundRect: () => calls.push('roundRect'),
      rect: () => calls.push('rect'),
      fill: () => calls.push('fill'),
      stroke: () => calls.push('stroke'),
      fillRect: () => calls.push('fillRect'),
      strokeRect: () => calls.push('strokeRect'),
      fillText: () => calls.push('fillText'),
    };

    const page = makeMultiDomainPage();
    const snapshot = makeSnapshot();
    renderPageToCanvas(mockCtx, page, snapshot, {
      theme: LIGHT_THEME,
      scale: 3.78,
      selectedIds: ['c2'],
      hoveredId: 'c3',
    });

    assert.ok(calls.includes('save') && calls.includes('restore'));
    assert.ok(calls.includes('stroke'));
    assert.ok(calls.includes('fillText'));
    assert.ok(calls.length > 50, 'Canvas2D rendering should emit substantial drawing calls');
  });
});
