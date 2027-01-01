// SPDX-License-Identifier: AGPL-3.0-only
// Original didactic electro-pneumatic, electronics, digital logic, and GRAFCET examples for FluidForge.

import type {
  ComponentInstance,
  FluidForgeProject,
  WireConnection,
  WireLineStyle,
} from '../../core/src/types.ts';
import { COMPONENT_TYPE_IDS } from '../../core/src/typeIds.ts';
import {
  buildValveBoxes,
  createComponentInstance,
  createEmptyProject,
  defaultCylinder,
  defaultValve,
  fitDrawingFrameToContent,
  getComponentSpec,
} from '../../core/src/index.ts';
import type { ExampleEntry } from './pneumatics_hydraulics.ts';

const AUTHOR = 'FluidForge Didactic Examples (AGPL-3.0-only)';
const FIXED_DATE = '2026-01-15T10:00:00.000Z';

interface BuilderContext {
  project: FluidForgeProject;
  components: ComponentInstance[];
  wires: WireConnection[];
  wireSeq: number;
}

function createCircuitBuilder(
  id: string,
  title: string,
  description: string,
  pageName: string,
  options?: { fluidType?: 'air' | 'iso_vg32' | 'iso_vg46' | 'water_glycol'; enableFaults?: boolean }
): BuilderContext {
  const project = createEmptyProject({ name: title, author: AUTHOR, description });
  project.id = `example-${id}`;
  project.createdAt = FIXED_DATE;
  project.updatedAt = FIXED_DATE;
  if (options?.fluidType) project.simulationSettings.fluidType = options.fluidType;
  if (options?.enableFaults !== undefined) project.simulationSettings.enableFaults = options.enableFaults;
  const page = project.pages[0]!;
  page.name = pageName;
  page.drawingFrame.titleBlock.title = title;
  page.drawingFrame.titleBlock.subtitle = description;
  page.drawingFrame.titleBlock.documentNumber = `FF-EX-${id.toUpperCase()}`;
  page.drawingFrame.titleBlock.author = AUTHOR;
  page.drawingFrame.titleBlock.date = '2026-01-15';
  page.drawingFrame.titleBlock.standard = 'ISO 1219 / IEC 81346';

  return {
    project,
    components: page.components,
    wires: page.wires,
    wireSeq: 1,
  };
}

function addComponent(
  ctx: BuilderContext,
  id: string,
  typeId: string,
  designation: string,
  x: number,
  y: number,
  options?: {
    description?: string;
    params?: Record<string, number | string | boolean>;
    links?: Record<string, string>;
    layerId?: string;
    rotation?: 0 | 90 | 180 | 270;
    valveConfig?: ComponentInstance['valveConfig'];
    cylinderConfig?: ComponentInstance['cylinderConfig'];
  }
): ComponentInstance {
  const spec = getComponentSpec(typeId);
  const domain = spec?.domain ?? 'pneumatic';
  const layerId = options?.layerId ?? (
    domain === 'electric' || domain === 'digital' || domain === 'plc' || domain === 'grafcet'
      ? 'layer-electric'
      : 'layer-fluid'
  );
  const comp = createComponentInstance(typeId, {
    id,
    designation,
    description: options?.description,
    x,
    y,
    rotation: options?.rotation,
    layerId,
    params: options?.params,
    links: options?.links,
    existingComponents: ctx.components,
  });
  if (options?.valveConfig) comp.valveConfig = options.valveConfig;
  if (options?.cylinderConfig) comp.cylinderConfig = options.cylinderConfig;
  ctx.components.push(comp);
  return comp;
}

function addWire(
  ctx: BuilderContext,
  domain: WireConnection['domain'],
  from: [string, string],
  to: [string, string],
  options?: {
    label?: string;
    lineStyle?: WireLineStyle;
    wireColor?: string;
    lengthM?: number;
    innerDiameterMm?: number;
  }
): WireConnection {
  const id = `w-${ctx.project.id}-${ctx.wireSeq++}`;
  const wire: WireConnection = {
    id,
    domain,
    from: { componentId: from[0], portId: from[1] },
    to: { componentId: to[0], portId: to[1] },
    waypoints: [],
    lineStyle: options?.lineStyle ?? (domain === 'electric' ? 'electric' : domain === 'signal' ? 'signal' : 'working'),
    layerId: domain === 'electric' || domain === 'signal' || domain === 'digital' || domain === 'grafcet' ? 'layer-electric' : 'layer-fluid',
  };
  if (options?.label) wire.label = options.label;
  if (options?.wireColor) wire.wireColor = options.wireColor;
  if (options?.lengthM !== undefined) wire.lengthM = options.lengthM;
  if (options?.innerDiameterMm !== undefined) wire.innerDiameterMm = options.innerDiameterMm;
  ctx.wires.push(wire);
  return wire;
}

function bistableValve5_2(leftLabel = '-Y1', rightLabel = '-Y2', nominalFlowLMin = 900) {
  const cfg = defaultValve(5, 2, 'closed', {
    nominalFlowLMin,
    leftSolenoid: true,
    rightSolenoid: true,
  });
  cfg.boxes = buildValveBoxes(5, 2);
  cfg.leftActuation = {
    manual: 'none',
    mechanical: 'none',
    fluid: 'none',
    electric: 'solenoid',
    springReturn: false,
    solenoidLabel: leftLabel,
  };
  cfg.rightActuation = {
    manual: 'none',
    mechanical: 'none',
    fluid: 'none',
    electric: 'solenoid',
    springReturn: false,
    solenoidLabel: rightLabel,
  };
  return cfg;
}

// ============================================================================
// 7. electropneumatic-latch: Industrial Seal-In Latching Relay & Auto-Return
// ============================================================================
function buildElectropneumaticLatch(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'electropneumatic-latch',
    'Industrial Seal-In Latching Relay & Auto-Return',
    'Classic relay-latched electro-pneumatic cycle: pressing Start seals in relay K1 via its latching NO contact, driving a bistable 5/2 valve to extend cylinder -A1; magnetic reed switch BG2 at full extension triggers auto-return retraction and completion lamp.',
    'Seal-In Relay Latch Cycle'
  );

  // Pneumatic power path
  addComponent(ctx, 'cmp-sup', COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, '-P1', 30, 110, {
    params: { supplyPressureBar: 6, maxFlowLMin: 1200 },
  });
  addComponent(ctx, 'cmp-frl', COMPONENT_TYPE_IDS.PNEU_FRL_UNIT, '-AR1', 120, 104, {
    params: { setPressureBar: 6 },
  });
  addComponent(ctx, 'cmp-v52', COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, '-V1', 260, 106, {
    description: '5/2 bistable double-solenoid directional control valve',
    valveConfig: bistableValve5_2('-Y1', '-Y2', 900),
  });
  addComponent(ctx, 'cmp-cyl', COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, '-A1', 430, 108, {
    params: { boreMm: 40, rodMm: 14, strokeMm: 160, cushioning: true, magneticPiston: true },
    cylinderConfig: defaultCylinder('double', {
      boreMm: 40,
      rodMm: 14,
      strokeMm: 160,
      pistonMassKg: 0.8,
      magneticPiston: true,
      markers: [
        { label: 'BG1_ret', startMm: 0, endMm: 8 },
        { label: 'BG2_ext', startMm: 152, endMm: 160 },
      ],
    }),
    description: 'Magnetic-piston double-acting cylinder with end-position reed switches',
  });
  addComponent(ctx, 'cmp-dr', COMPONENT_TYPE_IDS.MECH_DISTANCE_RULE, '-DR1', 440, 190, {
    params: { maxDistanceMm: 160, unit: 'mm', label1: 'BG1_ret', x11: 0, x12: 8, label2: 'BG2_ext', x21: 152, x22: 160 },
    links: { cylinderId: 'cmp-cyl' },
    description: 'Travel measurement scale and proximity marker rule for -A1',
  });

  // Electrical latch control circuit
  addComponent(ctx, 'cmp-24v', COMPONENT_TYPE_IDS.ELEC_POT_24V, '-X24', 40, 285, { params: { voltageV: 24 } });
  addComponent(ctx, 'cmp-0v', COMPONENT_TYPE_IDS.ELEC_POT_0V, '-X0', 730, 285, { params: { voltageV: 0 } });
  addComponent(ctx, 'cmp-sb-stop', COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_PB, '-SF0', 110, 280, {
    description: 'Stop pushbutton (NC, breaks seal-in latch)',
  });
  addComponent(ctx, 'cmp-k2-nc', COMPONENT_TYPE_IDS.ELEC_CONTACT_NC, '-K2:11-12', 165, 280, {
    links: { masterId: 'cmp-k2', coilDesignation: '-K2', targetLabel: '-K2' },
    description: 'K2 auto-return break contact (resets seal-in latch at BG2)',
  });
  addComponent(ctx, 'cmp-sb-start', COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB, '-SF1', 230, 330, {
    description: 'Start pushbutton (NO)',
  });
  addComponent(ctx, 'cmp-k1-no', COMPONENT_TYPE_IDS.ELEC_CONTACT_NO, '-K1:13-14', 230, 230, {
    links: { masterId: 'cmp-k1', coilDesignation: '-K1', targetLabel: '-K1' },
    description: 'K1 latching seal-in NO contact (in parallel with Start PB)',
  });
  addComponent(ctx, 'cmp-k1', COMPONENT_TYPE_IDS.ELEC_RELAY, '-K1', 325, 275, {
    params: { coilResistanceOhm: 240, onDelayS: 0.004, offDelayS: 0.004 },
    description: 'Main latch control relay K1',
  });
  addComponent(ctx, 'cmp-k2', COMPONENT_TYPE_IDS.ELEC_RELAY, '-K2', 440, 335, {
    params: { coilResistanceOhm: 240, onDelayS: 0.004, offDelayS: 0.004 },
    description: 'Auto-return reset relay K2 energized by BG2',
  });
  addComponent(ctx, 'cmp-k1-ext', COMPONENT_TYPE_IDS.ELEC_CONTACT_NO, '-K1:23-24', 440, 230, {
    links: { masterId: 'cmp-k1', coilDesignation: '-K1', targetLabel: '-K1' },
    description: 'K1 auxiliary NO contact driving extend solenoid -Y1',
  });
  addComponent(ctx, 'cmp-y1', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y1', 560, 230, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-v52', targetLabel: '-Y1' },
  });
  addComponent(ctx, 'cmp-y2', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y2', 560, 295, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-v52', targetLabel: '-Y2' },
  });
  addComponent(ctx, 'cmp-hl-run', COMPONENT_TYPE_IDS.ELEC_LAMP, '-H1', 650, 230, {
    params: { nominalVoltageV: 24, powerW: 1.5, color: 'green' },
    description: 'Relay latched / cycle active lamp',
  });
  addComponent(ctx, 'cmp-hl-done', COMPONENT_TYPE_IDS.ELEC_LAMP, '-H2', 650, 295, {
    params: { nominalVoltageV: 24, powerW: 1.5, color: 'yellow' },
    description: 'Cylinder extended indicator lamp',
  });

  // Magnetic reed proximity switches BG1 & BG2
  addComponent(ctx, 'cmp-bg1', COMPONENT_TYPE_IDS.ELEC_PROX_MAG, '-BG1', 220, 195, {
    params: { sensingRangeMm: 8, outputType: 'PNP', markerLabel: 'BG1_ret' },
    links: { cylinderId: 'cmp-cyl' },
    description: 'Retracted end-position magnetic reed switch BG1',
  });
  addComponent(ctx, 'cmp-bg2', COMPONENT_TYPE_IDS.ELEC_PROX_MAG, '-BG2', 340, 195, {
    params: { sensingRangeMm: 8, outputType: 'PNP', markerLabel: 'BG2_ext' },
    links: { cylinderId: 'cmp-cyl' },
    description: 'Extended end-position magnetic reed switch BG2',
  });

  // Pneumatic wires
  addWire(ctx, 'pneumatic', ['cmp-sup', '1'], ['cmp-frl', '1'], { label: 'Supply', lengthM: 0.4, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-v52', '1'], { label: 'AirIn', lengthM: 0.4, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-v52', '4'], ['cmp-cyl', '4'], { label: 'LineA', lengthM: 0.4, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-v52', '2'], ['cmp-cyl', '2'], { label: 'LineB', lengthM: 0.4, innerDiameterMm: 4 });

  // Seal-in relay electrical wires: 24V -> SF0(NC) -> K2(NC) -> (SF1 || K1:13-14) -> K1(A1) -> 0V
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-sb-stop', '1'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-sb-stop', '2'], ['cmp-k2-nc', '21'], { label: 'StopOut', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-k2-nc', '22'], ['cmp-sb-start', '1'], { label: 'LatchBus', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-k2-nc', '22'], ['cmp-k1-no', '13'], { label: 'LatchBus', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-sb-start', '2'], ['cmp-k1', 'A1'], { label: 'CoilK1', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-k1-no', '14'], ['cmp-k1', 'A1'], { label: 'CoilK1', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-k1', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  // K1 auxiliary contact feeds extend solenoid Y1 and Run lamp H1
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-k1-ext', '13'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-k1-ext', '14'], ['cmp-y1', 'A1'], { label: 'ExtendCoilY1', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-y1', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-k1-ext', '14'], ['cmp-hl-run', '1'], { label: 'RunLamp', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-hl-run', '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  // BG2 triggers auto-return solenoid Y2, latch-reset relay K2, and extended lamp H2
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-bg2', '1'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-bg2', '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-bg2', '3'], ['cmp-y2', 'A1'], { label: 'AutoReturnY2', wireColor: '#f59e0b' });
  addWire(ctx, 'electric', ['cmp-y2', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-bg2', '3'], ['cmp-k2', 'A1'], { label: 'ResetK2', wireColor: '#f59e0b' });
  addWire(ctx, 'electric', ['cmp-k2', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-bg2', '3'], ['cmp-hl-done', '1'], { label: 'ExtLamp', wireColor: '#f59e0b' });
  addWire(ctx, 'electric', ['cmp-hl-done', '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  // BG1 home sensor powered and ready for monitoring
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-bg1', '1'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-bg1', '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-bg1', '3'], ['cmp-0v', 'L-'], { label: 'HomeSenseRef', wireColor: '#6366f1' });

  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  return ctx.project;
}

// ============================================================================
// 8. electropneumatic-sequence: Automatic A+ B+ A- B- Two-Cylinder Sequence
// ============================================================================
function buildElectropneumaticSequence(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'electropneumatic-sequence',
    'Automatic A+ B+ A- B- Two-Cylinder Sequence',
    'Automatic sequential control of two double-acting cylinders performing A+ -> B+ -> A- -> B- using magnetic distance rules, dual bistable 5/2 valves, and relay cascade logic with status lamps.',
    'Automatic A+ B+ A- B- Sequence'
  );

  // Pneumatic station
  addComponent(ctx, 'cmp-sup', COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, '-P1', 30, 100, {
    params: { supplyPressureBar: 6, maxFlowLMin: 1200 },
  });
  addComponent(ctx, 'cmp-frl', COMPONENT_TYPE_IDS.PNEU_FRL_UNIT, '-AR1', 115, 94, {
    params: { setPressureBar: 6 },
  });

  // Cylinder A branch
  addComponent(ctx, 'cmp-vA', COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, '-V1', 230, 96, {
    description: '5/2 bistable directional valve for Cylinder A',
    valveConfig: bistableValve5_2('-Y1A', '-Y2A', 900),
  });
  addComponent(ctx, 'cmp-cylA', COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, '-A1A', 410, 84, {
    params: { boreMm: 32, rodMm: 12, strokeMm: 140, cushioning: true, magneticPiston: true },
    cylinderConfig: defaultCylinder('double', {
      boreMm: 32,
      rodMm: 12,
      strokeMm: 140,
      pistonMassKg: 0.6,
      magneticPiston: true,
      markers: [
        { label: 'A0_ret', startMm: 0, endMm: 8 },
        { label: 'A1_ext', startMm: 132, endMm: 140 },
      ],
    }),
    description: 'First sequencing cylinder (A) with end-position markers',
  });
  addComponent(ctx, 'cmp-drA', COMPONENT_TYPE_IDS.MECH_DISTANCE_RULE, '-DR1', 420, 155, {
    params: { maxDistanceMm: 140, unit: 'mm', label1: 'A0_ret', x11: 0, x12: 8, label2: 'A1_ext', x21: 132, x22: 140 },
    links: { cylinderId: 'cmp-cylA' },
    description: 'Travel scale and end markers for Cylinder A',
  });

  // Cylinder B branch
  addComponent(ctx, 'cmp-vB', COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, '-V2', 230, 195, {
    description: '5/2 bistable directional valve for Cylinder B',
    valveConfig: bistableValve5_2('-Y1B', '-Y2B', 900),
  });
  addComponent(ctx, 'cmp-cylB', COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, '-A1B', 410, 183, {
    params: { boreMm: 32, rodMm: 12, strokeMm: 140, cushioning: true, magneticPiston: true },
    cylinderConfig: defaultCylinder('double', {
      boreMm: 32,
      rodMm: 12,
      strokeMm: 140,
      pistonMassKg: 0.6,
      magneticPiston: true,
      markers: [
        { label: 'B0_ret', startMm: 0, endMm: 8 },
        { label: 'B1_ext', startMm: 132, endMm: 140 },
      ],
    }),
    description: 'Second sequencing cylinder (B) with end-position markers',
  });
  addComponent(ctx, 'cmp-drB', COMPONENT_TYPE_IDS.MECH_DISTANCE_RULE, '-DR2', 420, 250, {
    params: { maxDistanceMm: 140, unit: 'mm', label1: 'B0_ret', x11: 0, x12: 8, label2: 'B1_ext', x21: 132, x22: 140 },
    links: { cylinderId: 'cmp-cylB' },
    description: 'Travel scale and end markers for Cylinder B',
  });

  // Electrical supply and relay cascade logic
  addComponent(ctx, 'cmp-24v', COMPONENT_TYPE_IDS.ELEC_POT_24V, '-X24', 40, 340, { params: { voltageV: 24 } });
  addComponent(ctx, 'cmp-0v', COMPONENT_TYPE_IDS.ELEC_POT_0V, '-X0', 780, 340, { params: { voltageV: 0 } });
  addComponent(ctx, 'cmp-sb-stop', COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_PB, '-SF0', 120, 340, {
    description: 'Sequence stop pushbutton (NC)',
  });
  addComponent(ctx, 'cmp-sb-start', COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB, '-SF1', 200, 385, {
    description: 'Sequence start pushbutton (NO)',
  });

  // Latching step relay cascade: K1 (Step A+), K2 (Step B+), K3 (Step A-), K4 (Step B-)
  addComponent(ctx, 'cmp-k1', COMPONENT_TYPE_IDS.ELEC_RELAY_LATCH, '-K1', 320, 335, { description: 'Cascade step relay Step 1 (A+)' });
  addComponent(ctx, 'cmp-k2', COMPONENT_TYPE_IDS.ELEC_RELAY_LATCH, '-K2', 430, 335, { description: 'Cascade step relay Step 2 (B+)' });
  addComponent(ctx, 'cmp-k3', COMPONENT_TYPE_IDS.ELEC_RELAY_LATCH, '-K3', 540, 335, { description: 'Cascade step relay Step 3 (A-)' });
  addComponent(ctx, 'cmp-k4', COMPONENT_TYPE_IDS.ELEC_RELAY_LATCH, '-K4', 650, 335, { description: 'Cascade step relay Step 4 (B-)' });

  // Solenoid coils (4 outputs)
  addComponent(ctx, 'cmp-y1a', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y1A', 300, 275, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-vA', targetLabel: '-Y1A' },
  });
  addComponent(ctx, 'cmp-y2a', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y2A', 390, 275, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-vA', targetLabel: '-Y2A' },
  });
  addComponent(ctx, 'cmp-y1b', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y1B', 480, 275, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-vB', targetLabel: '-Y1B' },
  });
  addComponent(ctx, 'cmp-y2b', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y2B', 570, 275, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-vB', targetLabel: '-Y2B' },
  });

  // Magnetic proximity switches for A0, A1, B0, B1
  addComponent(ctx, 'cmp-bgA0', COMPONENT_TYPE_IDS.ELEC_PROX_MAG, '-BGA0', 275, 225, {
    params: { sensingRangeMm: 8, outputType: 'PNP', markerLabel: 'A0_ret' },
    links: { cylinderId: 'cmp-cylA' },
  });
  addComponent(ctx, 'cmp-bgA1', COMPONENT_TYPE_IDS.ELEC_PROX_MAG, '-BGA1', 355, 225, {
    params: { sensingRangeMm: 8, outputType: 'PNP', markerLabel: 'A1_ext' },
    links: { cylinderId: 'cmp-cylA' },
  });
  addComponent(ctx, 'cmp-bgB0', COMPONENT_TYPE_IDS.ELEC_PROX_MAG, '-BGB0', 455, 225, {
    params: { sensingRangeMm: 8, outputType: 'PNP', markerLabel: 'B0_ret' },
    links: { cylinderId: 'cmp-cylB' },
  });
  addComponent(ctx, 'cmp-bgB1', COMPONENT_TYPE_IDS.ELEC_PROX_MAG, '-BGB1', 535, 225, {
    params: { sensingRangeMm: 8, outputType: 'PNP', markerLabel: 'B1_ext' },
    links: { cylinderId: 'cmp-cylB' },
  });

  // Cascade gating NO contacts (gate each end-position sensor with active previous step)
  addComponent(ctx, 'cmp-k1-no', COMPONENT_TYPE_IDS.ELEC_CONTACT_NO, '-K1:23-24', 315, 425, {
    links: { masterId: 'cmp-k1', coilDesignation: '-K1', targetLabel: '-K1' },
  });
  addComponent(ctx, 'cmp-k2-no', COMPONENT_TYPE_IDS.ELEC_CONTACT_NO, '-K2:23-24', 425, 425, {
    links: { masterId: 'cmp-k2', coilDesignation: '-K2', targetLabel: '-K2' },
  });
  addComponent(ctx, 'cmp-k3-no', COMPONENT_TYPE_IDS.ELEC_CONTACT_NO, '-K3:23-24', 535, 425, {
    links: { masterId: 'cmp-k3', coilDesignation: '-K3', targetLabel: '-K3' },
  });

  // Pneumatic wires
  addWire(ctx, 'pneumatic', ['cmp-sup', '1'], ['cmp-frl', '1'], { label: 'Supply', lengthM: 0.4, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-vA', '1'], { label: 'AirBus', lengthM: 0.35, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-vB', '1'], { label: 'AirBus', lengthM: 0.5, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-vA', '4'], ['cmp-cylA', '4'], { label: 'A1-Ext', lengthM: 0.35, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-vA', '2'], ['cmp-cylA', '2'], { label: 'A1-Ret', lengthM: 0.35, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-vB', '4'], ['cmp-cylB', '4'], { label: 'B1-Ext', lengthM: 0.35, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-vB', '2'], ['cmp-cylB', '2'], { label: 'B1-Ret', lengthM: 0.35, innerDiameterMm: 4 });

  // Electrical wires: supply rail -> Stop(NC) -> Start(NO) -> Step 1 Set (K1.S1)
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-sb-stop', '1'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-sb-stop', '2'], ['cmp-sb-start', '1'], { label: 'SeqPermit', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-sb-start', '2'], ['cmp-k1', 'S1'], { label: 'StartStep1', wireColor: '#111827' });

  // Relay power commons (A2 -> 0V) and contact inputs (11 <- 24V)
  for (const kId of ['cmp-k1', 'cmp-k2', 'cmp-k3', 'cmp-k4']) {
    addWire(ctx, 'electric', ['cmp-24v', 'L+'], [kId, '11'], { label: 'L+24V', wireColor: '#dc2626' });
    addWire(ctx, 'electric', [kId, 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  }

  // Step transition gating: (K1 && A1_ext) -> K2.S1, (K2 && B1_ext) -> K3.S1, (K3 && A0_ret) -> K4.S1
  addWire(ctx, 'electric', ['cmp-bgA1', '3'], ['cmp-k1-no', '13'], { label: 'A1_Sense', wireColor: '#6366f1' });
  addWire(ctx, 'electric', ['cmp-k1-no', '14'], ['cmp-k2', 'S1'], { label: 'SetStep2', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-bgB1', '3'], ['cmp-k2-no', '13'], { label: 'B1_Sense', wireColor: '#6366f1' });
  addWire(ctx, 'electric', ['cmp-k2-no', '14'], ['cmp-k3', 'S1'], { label: 'SetStep3', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-bgA0', '3'], ['cmp-k3-no', '13'], { label: 'A0_Sense', wireColor: '#6366f1' });
  addWire(ctx, 'electric', ['cmp-k3-no', '14'], ['cmp-k4', 'S1'], { label: 'SetStep4', wireColor: '#111827' });

  // Step resets: next step resets previous step; B0_ret resets Step 4
  addWire(ctx, 'electric', ['cmp-k2', '14'], ['cmp-k1', 'R1'], { label: 'ResetK1', wireColor: '#f59e0b' });
  addWire(ctx, 'electric', ['cmp-k3', '14'], ['cmp-k2', 'R1'], { label: 'ResetK2', wireColor: '#f59e0b' });
  addWire(ctx, 'electric', ['cmp-k4', '14'], ['cmp-k3', 'R1'], { label: 'ResetK3', wireColor: '#f59e0b' });
  addWire(ctx, 'electric', ['cmp-bgB0', '3'], ['cmp-k4', 'R1'], { label: 'ResetK4', wireColor: '#f59e0b' });

  // Solenoid drives from step relay outputs 14
  addWire(ctx, 'electric', ['cmp-k1', '14'], ['cmp-y1a', 'A1'], { label: 'A+_Coil', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-y1a', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-k2', '14'], ['cmp-y1b', 'A1'], { label: 'B+_Coil', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-y1b', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-k3', '14'], ['cmp-y2a', 'A1'], { label: 'A-_Coil', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-y2a', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-k4', '14'], ['cmp-y2b', 'A1'], { label: 'B-_Coil', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-y2b', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  // Sensor power supply
  for (const bgId of ['cmp-bgA0', 'cmp-bgA1', 'cmp-bgB0', 'cmp-bgB1']) {
    addWire(ctx, 'electric', ['cmp-24v', 'L+'], [bgId, '1'], { label: 'L+24V', wireColor: '#dc2626' });
    addWire(ctx, 'electric', [bgId, '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  }

  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  return ctx.project;
}

// ============================================================================
// 9. elec-rc-oscilloscope: Electronics RC Filter & Diode Rectifier Bench
// ============================================================================
function buildElecRcOscilloscope(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'elec-rc-oscilloscope',
    'Electronics RC Filter & Diode Rectifier Bench',
    'Analog electronics workbench: function waveform generator drives a series-resistor / shunt-capacitor RC low-pass filter and half-wave rectifier powering a forward-biased LED, metered by voltmeter, ammeter, and three oscilloscope probes.',
    'RC Filter & Rectifier Bench'
  );

  addComponent(ctx, 'cmp-fg', COMPONENT_TYPE_IDS.ELEC_WAVEFORM_GEN, '-G1', 60, 130, {
    params: { waveform: 'sine', amplitudeV: 10, frequencyHz: 10, offsetV: 0 },
    description: '10 Hz sine waveform generator (10 V peak)',
  });
  addComponent(ctx, 'cmp-r1', COMPONENT_TYPE_IDS.ELEC_RESISTOR, '-R1', 180, 130, {
    params: { resistanceOhm: 1000, maxPowerW: 0.25 },
    description: 'RC low-pass filter resistor (1 kOhm)',
  });
  addComponent(ctx, 'cmp-c1', COMPONENT_TYPE_IDS.ELEC_CAPACITOR, '-C1', 310, 195, {
    params: { capacitanceUF: 100, maxVoltageV: 50 },
    description: 'RC low-pass filter capacitor (100 uF)',
  });
  addComponent(ctx, 'cmp-d1', COMPONENT_TYPE_IDS.ELEC_DIODE, '-V1', 400, 130, {
    params: { forwardVoltageV: 0.7, reverseBreakdownV: 100 },
    description: 'Series rectifier diode (Si, Vf = 0.7 V)',
  });
  addComponent(ctx, 'cmp-a1', COMPONENT_TYPE_IDS.ELEC_AMMETER, '-PA1', 485, 130, {
    params: { shuntResistanceOhm: 0.01, rangeMaxA: 10 },
    description: 'Series DC/load current ammeter',
  });
  addComponent(ctx, 'cmp-rled', COMPONENT_TYPE_IDS.ELEC_RESISTOR, '-R2', 565, 130, {
    params: { resistanceOhm: 1000, maxPowerW: 0.25 },
    description: 'LED current-limiting resistor (1 kOhm)',
  });
  addComponent(ctx, 'cmp-led', COMPONENT_TYPE_IDS.ELEC_LED, '-H1', 665, 130, {
    params: { forwardVoltageV: 2.0, forwardCurrentMa: 15, color: 'red' },
    description: 'Forward-biased indicator LED',
  });
  addComponent(ctx, 'cmp-vm', COMPONENT_TYPE_IDS.ELEC_VOLTMETER, '-PV1', 320, 130, {
    params: { inputResistanceOhm: 1000000, rangeMaxV: 30 },
    description: 'Capacitor node voltage voltmeter',
  });

  addComponent(ctx, 'cmp-os-in', COMPONENT_TYPE_IDS.ELEC_OSCILLOSCOPE_PROBE, '-OS1', 130, 265, {
    description: 'Oscilloscope probe: generator input waveform',
  });
  addComponent(ctx, 'cmp-os-rc', COMPONENT_TYPE_IDS.ELEC_OSCILLOSCOPE_PROBE, '-OS2', 290, 265, {
    description: 'Oscilloscope probe: filtered capacitor voltage',
  });
  addComponent(ctx, 'cmp-os-out', COMPONENT_TYPE_IDS.ELEC_OSCILLOSCOPE_PROBE, '-OS3', 560, 265, {
    description: 'Oscilloscope probe: rectified LED branch',
  });

  // Main series chain
  addWire(ctx, 'electric', ['cmp-fg', 'OUT'], ['cmp-r1', '1'], { label: 'Vin', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-r1', '2'], ['cmp-c1', '1'], { label: 'Vc_Node', wireColor: '#f59e0b' });
  addWire(ctx, 'electric', ['cmp-r1', '2'], ['cmp-d1', '1'], { label: 'RectIn', wireColor: '#f59e0b' });
  addWire(ctx, 'electric', ['cmp-d1', '2'], ['cmp-a1', '+'], { label: 'RectOut', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-a1', '-'], ['cmp-rled', '1'], { label: 'LedFeed', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-rled', '2'], ['cmp-led', '1'], { label: 'LedAnode', wireColor: '#16a34a' });

  // Common ground return
  addWire(ctx, 'electric', ['cmp-fg', 'GND'], ['cmp-c1', '2'], { label: 'GND', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-c1', '2'], ['cmp-led', '2'], { label: 'GND', wireColor: '#2563eb' });

  // Metering & oscilloscope probes
  addWire(ctx, 'electric', ['cmp-vm', '+'], ['cmp-r1', '2'], { label: 'Vm+', wireColor: '#7c3aed' });
  addWire(ctx, 'electric', ['cmp-vm', '-'], ['cmp-c1', '2'], { label: 'GND', wireColor: '#2563eb' });
  addWire(ctx, 'signal', ['cmp-fg', 'OUT'], ['cmp-os-in', 'SIG'], { label: 'CH1_Vin', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-r1', '2'], ['cmp-os-rc', 'SIG'], { label: 'CH2_Vc', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-rled', '1'], ['cmp-os-out', 'SIG'], { label: 'CH3_Vled', lineStyle: 'signal' });

  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  return ctx.project;
}

// ============================================================================
// 10. elec-motor-safety: DC Motor Drive with PNOZ Safety Relay & E-Stop
// ============================================================================
function buildElecMotorSafety(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'elec-motor-safety',
    'DC Motor Drive with PNOZ Safety Relay & E-Stop',
    'Industrial machine safety circuit: 24 V DC supply routed through a latching mushroom E-Stop and dual-channel PNOZ safety relay gates power via fuse, ammeter, and Run pushbutton to a permanent-magnet DC motor with status indicator lamp.',
    'DC Motor E-Stop Safety Relay'
  );

  addComponent(ctx, 'cmp-24v', COMPONENT_TYPE_IDS.ELEC_POT_24V, '-X24', 40, 120, { params: { voltageV: 24 } });
  addComponent(ctx, 'cmp-0v', COMPONENT_TYPE_IDS.ELEC_POT_0V, '-X0', 780, 120, { params: { voltageV: 0 } });

  addComponent(ctx, 'cmp-estop', COMPONENT_TYPE_IDS.ELEC_ESTOP_MUSHROOM, '-S0', 140, 114, {
    params: { latched: false },
    description: 'Latching red mushroom emergency-stop button (NC safety contact)',
  });
  addComponent(ctx, 'cmp-pnoz', COMPONENT_TYPE_IDS.ELEC_SAFETY_RELAY, '-K1', 270, 110, {
    params: { dualChannel: true, resetMode: 'manual', coilResistanceOhm: 220 },
    description: 'PNOZ dual-channel safety relay module',
  });
  addComponent(ctx, 'cmp-sb-start', COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB, '-SF1', 270, 210, {
    description: 'Machine Run / Reset pushbutton',
  });
  addComponent(ctx, 'cmp-fuse', COMPONENT_TYPE_IDS.ELEC_FUSE, '-F1', 410, 114, {
    params: { ratedCurrentA: 8.0, internalResistanceOhm: 0.02 },
    description: 'Motor branch overcurrent fuse (8 A, handles 6 A starting inrush)',
  });
  addComponent(ctx, 'cmp-ammeter', COMPONENT_TYPE_IDS.ELEC_AMMETER, '-PA1', 505, 114, {
    params: { shuntResistanceOhm: 0.01, rangeMaxA: 10 },
    description: 'Armature current ammeter',
  });
  addComponent(ctx, 'cmp-motor', COMPONENT_TYPE_IDS.ELEC_DC_MOTOR, '-M1', 605, 110, {
    params: {
      nominalVoltageV: 24,
      armatureResistanceOhm: 4.0,
      ktNmPerA: 0.07,
      keVPerRadS: 0.07,
      inertiaKgM2: 0.0005,
    },
    description: '24 V permanent-magnet DC motor drive',
  });
  addComponent(ctx, 'cmp-lamp', COMPONENT_TYPE_IDS.ELEC_LAMP, '-H1', 495, 210, {
    params: { nominalVoltageV: 24, powerW: 1.5, color: 'green' },
    description: 'Motor energized / safe-to-run indicator lamp',
  });

  // Safety input chain: 24V -> E-Stop -> safety relay S11 (CH1), and E-Stop -> Start/Reset PB -> S21 (CH2/Reset)
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-estop', '11'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-estop', '12'], ['cmp-pnoz', 'S11'], { label: 'SafeCh1', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-estop', '12'], ['cmp-sb-start', '1'], { label: 'ResetFeed', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-sb-start', '2'], ['cmp-pnoz', 'S21'], { label: 'SafeCh2Reset', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-pnoz', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  // Safety output gating motor branch
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-pnoz', '13'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-pnoz', '23'], ['cmp-fuse', '1'], { label: 'SafeOut', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-fuse', '2'], ['cmp-ammeter', '+'], { label: 'MotorSupply+', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-ammeter', '-'], ['cmp-motor', '+'], { label: 'Armature+', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-ammeter', '-'], ['cmp-lamp', '1'], { label: 'RunIndicator', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-motor', '-'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-lamp', '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  return ctx.project;
}

// ============================================================================
// 11. digital-logo-counter: Digital Logic Batch Counter & Clock
// ============================================================================
function buildDigitalLogoCounter(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'digital-logo-counter',
    'Digital Logic Batch Counter & Clock',
    'IEC 60617-12 / LOGO! style digital logic bench: constant HI and clock generator feed an AND gate, SR flip-flop, up/down counter, TON dwell timer, 4-bit 7-segment display, and output indicator LED.',
    'Digital Batch Counter & Clock'
  );

  addComponent(ctx, 'cmp-hi', COMPONENT_TYPE_IDS.DIG_HI, '-DH1', 60, 110, {
    params: { value: true },
    description: 'Logic HIGH (1) enable constant',
  });
  addComponent(ctx, 'cmp-clk', COMPONENT_TYPE_IDS.DIG_CLOCK_GEN, '-DCLK1', 60, 185, {
    params: { frequencyHz: 1.0, dutyPercent: 50 },
    description: '1 Hz system clock pulse generator',
  });
  addComponent(ctx, 'cmp-and', COMPONENT_TYPE_IDS.DIG_AND, '-DG1', 175, 130, {
    params: { inputCount: 2 },
    description: '2-input AND gate gating clock with enable',
  });
  addComponent(ctx, 'cmp-sr', COMPONENT_TYPE_IDS.DIG_FF_SR, '-DFF1', 285, 125, {
    params: { initialQ: false },
    description: 'SR flip-flop batch latch',
  });
  addComponent(ctx, 'cmp-rst', COMPONENT_TYPE_IDS.DIG_LO, '-DL1', 285, 225, {
    params: { value: false },
    description: 'Reset input (logic LOW for continuous run)',
  });
  addComponent(ctx, 'cmp-cnt', COMPONENT_TYPE_IDS.DIG_COUNTER_UD, '-DC1', 410, 115, {
    params: { thresholdOn: 5, thresholdOff: 0 },
    description: 'Up/down batch counter (preset = 5)',
  });
  addComponent(ctx, 'cmp-ton', COMPONENT_TYPE_IDS.DIG_TON, '-DT1', 545, 115, {
    params: { delayS: 0.5 },
    description: 'On-delay batch dwell timer (0.5 s)',
  });
  addComponent(ctx, 'cmp-seg', COMPONENT_TYPE_IDS.DIG_SEVEN_SEG, '-DD1', 410, 215, {
    params: { initialDigits: 0 },
    description: '4-bit 7-segment batch count display',
  });
  addComponent(ctx, 'cmp-led', COMPONENT_TYPE_IDS.DIG_OUTPUT_LED, '-DLED1', 665, 120, {
    params: { color: 'green' },
    description: 'Batch complete indicator LED',
  });

  // Digital wires
  addWire(ctx, 'digital', ['cmp-hi', 'OUT'], ['cmp-and', 'IN1'], { label: 'Enable', lineStyle: 'digital' });
  addWire(ctx, 'digital', ['cmp-clk', 'OUT'], ['cmp-and', 'IN2'], { label: 'Clock1Hz', lineStyle: 'digital' });
  addWire(ctx, 'digital', ['cmp-and', 'OUT'], ['cmp-sr', 'CLK'], { label: 'GatedClk', lineStyle: 'digital' });
  addWire(ctx, 'digital', ['cmp-hi', 'OUT'], ['cmp-sr', 'S'], { label: 'Arm', lineStyle: 'digital' });
  addWire(ctx, 'digital', ['cmp-rst', 'OUT'], ['cmp-sr', 'R'], { label: 'NoReset', lineStyle: 'digital' });
  addWire(ctx, 'digital', ['cmp-and', 'OUT'], ['cmp-cnt', 'CU'], { label: 'CountPulse', lineStyle: 'digital' });
  addWire(ctx, 'digital', ['cmp-rst', 'OUT'], ['cmp-cnt', 'CD'], { label: 'CountUpMode', lineStyle: 'digital' });
  addWire(ctx, 'digital', ['cmp-rst', 'OUT'], ['cmp-cnt', 'RST'], { label: 'CntResetLow', lineStyle: 'digital' });
  addWire(ctx, 'digital', ['cmp-cnt', 'OUT'], ['cmp-ton', 'IN'], { label: 'BatchReached', lineStyle: 'digital' });
  addWire(ctx, 'digital', ['cmp-rst', 'OUT'], ['cmp-ton', 'RST'], { label: 'TonResetLow', lineStyle: 'digital' });
  addWire(ctx, 'digital', ['cmp-ton', 'OUT'], ['cmp-led', 'IN'], { label: 'BatchDone', lineStyle: 'digital' });
  // 7-segment BCD inputs driven by clock & counter threshold bits
  addWire(ctx, 'digital', ['cmp-clk', 'OUT'], ['cmp-seg', 'A'], { label: 'B0', lineStyle: 'digital' });
  addWire(ctx, 'digital', ['cmp-hi', 'OUT'], ['cmp-seg', 'B'], { label: 'B1', lineStyle: 'digital' });
  addWire(ctx, 'digital', ['cmp-cnt', 'OUT'], ['cmp-seg', 'C'], { label: 'B2', lineStyle: 'digital' });
  addWire(ctx, 'digital', ['cmp-and', 'OUT'], ['cmp-seg', 'D'], { label: 'B3', lineStyle: 'digital' });

  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  return ctx.project;
}

// ============================================================================
// 12. grafcet-handling: IEC 60848 GRAFCET Automated Clamping & Lifting Station
// ============================================================================
function buildGrafcetHandling(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'grafcet-handling',
    'IEC 60848 GRAFCET Automated Clamping & Lifting Station',
    'Sequential handling cell controlled by an IEC 60848 GRAFCET sequence and 8I/8Q PLC interface: initial Step 0 idle -> T1 Start -> Step 1 Clamp -> T2 X1 -> Step 2 Lift -> T3 X3 -> Step 3 Hold 0.5s/X3 -> Step 4 Lower -> T5 X2 -> Step 5 Release -> T6 X0 loop, with continuous, conditional, and time-qualified actions.',
    'GRAFCET Clamping & Lifting'
  );

  // Pneumatic plant: two double-acting cylinders (Clamp -A1, Lift -A2)
  addComponent(ctx, 'cmp-sup', COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, '-P1', 30, 90, {
    params: { supplyPressureBar: 6, maxFlowLMin: 1200 },
  });
  addComponent(ctx, 'cmp-frl', COMPONENT_TYPE_IDS.PNEU_FRL_UNIT, '-AR1', 110, 84, {
    params: { setPressureBar: 6 },
  });

  // Clamping cylinder
  addComponent(ctx, 'cmp-vClamp', COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, '-V1', 215, 84, {
    description: '5/2 bistable valve for clamping cylinder -A1',
    valveConfig: bistableValve5_2('-Y1', '-Y2', 900),
  });
  addComponent(ctx, 'cmp-cylClamp', COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, '-A1', 385, 74, {
    params: { boreMm: 32, rodMm: 12, strokeMm: 100, cushioning: true, magneticPiston: true },
    cylinderConfig: defaultCylinder('double', {
      boreMm: 32,
      rodMm: 12,
      strokeMm: 100,
      pistonMassKg: 0.6,
      magneticPiston: true,
      markers: [
        { label: 'X0_ClampRet', startMm: 0, endMm: 6 },
        { label: 'X1_ClampExt', startMm: 94, endMm: 100 },
      ],
    }),
    description: 'Clamping cylinder -A1 (100 mm stroke)',
  });
  addComponent(ctx, 'cmp-drClamp', COMPONENT_TYPE_IDS.MECH_DISTANCE_RULE, '-DR1', 390, 138, {
    params: { maxDistanceMm: 100, unit: 'mm', label1: 'X0_ClampRet', x11: 0, x12: 6, label2: 'X1_ClampExt', x21: 94, x22: 100 },
    links: { cylinderId: 'cmp-cylClamp' },
  });

  // Lifting cylinder
  addComponent(ctx, 'cmp-vLift', COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, '-V2', 215, 190, {
    description: '5/2 bistable valve for lifting cylinder -A2',
    valveConfig: bistableValve5_2('-Y3', '-Y4', 900),
  });
  addComponent(ctx, 'cmp-cylLift', COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, '-A2', 385, 180, {
    params: { boreMm: 40, rodMm: 14, strokeMm: 160, cushioning: true, magneticPiston: true },
    cylinderConfig: defaultCylinder('double', {
      boreMm: 40,
      rodMm: 14,
      strokeMm: 160,
      pistonMassKg: 0.8,
      magneticPiston: true,
      markers: [
        { label: 'X2_LiftRet', startMm: 0, endMm: 8 },
        { label: 'X3_LiftExt', startMm: 152, endMm: 160 },
      ],
    }),
    description: 'Lifting cylinder -A2 (160 mm stroke)',
  });
  addComponent(ctx, 'cmp-drLift', COMPONENT_TYPE_IDS.MECH_DISTANCE_RULE, '-DR2', 390, 244, {
    params: { maxDistanceMm: 160, unit: 'mm', label1: 'X2_LiftRet', x11: 0, x12: 8, label2: 'X3_LiftExt', x21: 152, x22: 160 },
    links: { cylinderId: 'cmp-cylLift' },
  });

  // Electrical sensors/actuators & PLC 8I8Q node
  addComponent(ctx, 'cmp-24v', COMPONENT_TYPE_IDS.ELEC_POT_24V, '-X24', 50, 315, { params: { voltageV: 24 } });
  addComponent(ctx, 'cmp-0v', COMPONENT_TYPE_IDS.ELEC_POT_0V, '-X0', 750, 315, { params: { voltageV: 0 } });
  addComponent(ctx, 'cmp-sb-start', COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB, '-SF1', 120, 310, {
    description: 'Station Start pushbutton',
  });
  addComponent(ctx, 'cmp-plc', COMPONENT_TYPE_IDS.GRAFCET_PLC_8I8Q, '-PL1', 515, 290, {
    params: {
      LabelIn0: 'START',
      LabelIn1: 'BG0',
      LabelIn2: 'BG1',
      LabelIn3: 'BG2',
      LabelIn4: 'BG3',
      LabelOut0: 'Y1',
      LabelOut1: 'Y2',
      LabelOut2: 'Y3',
      LabelOut3: 'Y4',
    },
    description: 'GRAFCET 8-input / 8-output PLC interface',
  });
  addComponent(ctx, 'cmp-bgX0', COMPONENT_TYPE_IDS.ELEC_PROX_MAG, '-BG0', 200, 310, {
    params: { sensingRangeMm: 6, outputType: 'PNP', markerLabel: 'X0_ClampRet' },
    links: { cylinderId: 'cmp-cylClamp' },
  });
  addComponent(ctx, 'cmp-bgX1', COMPONENT_TYPE_IDS.ELEC_PROX_MAG, '-BG1', 265, 310, {
    params: { sensingRangeMm: 6, outputType: 'PNP', markerLabel: 'X1_ClampExt' },
    links: { cylinderId: 'cmp-cylClamp' },
  });
  addComponent(ctx, 'cmp-bgX2', COMPONENT_TYPE_IDS.ELEC_PROX_MAG, '-BG2', 330, 310, {
    params: { sensingRangeMm: 8, outputType: 'PNP', markerLabel: 'X2_LiftRet' },
    links: { cylinderId: 'cmp-cylLift' },
  });
  addComponent(ctx, 'cmp-bgX3', COMPONENT_TYPE_IDS.ELEC_PROX_MAG, '-BG3', 395, 310, {
    params: { sensingRangeMm: 8, outputType: 'PNP', markerLabel: 'X3_LiftExt' },
    links: { cylinderId: 'cmp-cylLift' },
  });
  // Output solenoid coils driven by GRAFCET PLC Q0..Q3
  addComponent(ctx, 'cmp-y1', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y1', 475, 420, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-vClamp', targetLabel: '-Y1' },
  });
  addComponent(ctx, 'cmp-y2', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y2', 525, 420, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-vClamp', targetLabel: '-Y2' },
  });
  addComponent(ctx, 'cmp-y3', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y3', 575, 420, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-vLift', targetLabel: '-Y3' },
  });
  addComponent(ctx, 'cmp-y4', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y4', 625, 420, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-vLift', targetLabel: '-Y4' },
  });

  // GRAFCET sequence (Steps 0..5, Transitions T1..T6, Action blocks A1..A5)
  addComponent(ctx, 'cmp-s0', COMPONENT_TYPE_IDS.GRAFCET_STEP, 'S0', 670, 55, {
    params: { stepNumber: 0, isInitial: true },
    description: 'Step 0: Initial idle state',
  });
  addComponent(ctx, 'cmp-t1', COMPONENT_TYPE_IDS.GRAFCET_TRANSITION, 'T1', 660, 118, {
    params: { transitionNumber: 1, condition: 'START AND BG0 AND BG2' },
    description: 'T1: Start pressed and both cylinders retracted',
  });
  addComponent(ctx, 'cmp-s1', COMPONENT_TYPE_IDS.GRAFCET_STEP, 'S1', 670, 165, {
    params: { stepNumber: 1, isInitial: false },
    description: 'Step 1: Clamp workpiece',
  });
  addComponent(ctx, 'cmp-a1', COMPONENT_TYPE_IDS.GRAFCET_ACTION, 'A1', 755, 167, {
    params: { qualifier: 'N', actionCode: 'Y1 := TRUE; Y2 := FALSE;' },
    description: 'Continuous action: clamp cylinder extends (-Y1)',
  });
  addComponent(ctx, 'cmp-a1c', COMPONENT_TYPE_IDS.GRAFCET_ACTION, 'A1C', 850, 167, {
    params: { qualifier: 'N', actionCode: 'IF BG1 THEN ClampDone := TRUE; END_IF;' },
    description: 'Conditional action: confirm clamping reached',
  });
  addComponent(ctx, 'cmp-t2', COMPONENT_TYPE_IDS.GRAFCET_TRANSITION, 'T2', 660, 228, {
    params: { transitionNumber: 2, condition: 'BG1' },
    description: 'T2: Clamp extended sensor BG1 active',
  });
  addComponent(ctx, 'cmp-s2', COMPONENT_TYPE_IDS.GRAFCET_STEP, 'S2', 670, 275, {
    params: { stepNumber: 2, isInitial: false },
    description: 'Step 2: Lift workpiece',
  });
  addComponent(ctx, 'cmp-a2', COMPONENT_TYPE_IDS.GRAFCET_ACTION, 'A2', 755, 277, {
    params: { qualifier: 'N', actionCode: 'Y3 := TRUE; Y4 := FALSE;' },
    description: 'Continuous action: hold clamp and lift cylinder extends (-Y3)',
  });
  addComponent(ctx, 'cmp-t3', COMPONENT_TYPE_IDS.GRAFCET_TRANSITION, 'T3', 660, 338, {
    params: { transitionNumber: 3, condition: 'BG3' },
    description: 'T3: Lift extended sensor BG3 active',
  });
  addComponent(ctx, 'cmp-s3', COMPONENT_TYPE_IDS.GRAFCET_STEP, 'S3', 670, 385, {
    params: { stepNumber: 3, isInitial: false },
    description: 'Step 3: Timed dwell 0.5 s at raised position',
  });
  addComponent(ctx, 'cmp-a3', COMPONENT_TYPE_IDS.GRAFCET_ACTION, 'A3', 755, 387, {
    params: { qualifier: 'N', actionCode: 'HoldLamp := TRUE;' },
    description: 'Continuous hold indicator during 0.5 s raised dwell',
  });
  addComponent(ctx, 'cmp-t4', COMPONENT_TYPE_IDS.GRAFCET_TRANSITION, 'T4', 660, 448, {
    params: { transitionNumber: 4, condition: '0.5s/X3' },
    description: 'T4: Hold 0.5 s while Step 3 remains active',
  });
  addComponent(ctx, 'cmp-s4', COMPONENT_TYPE_IDS.GRAFCET_STEP, 'S4', 670, 495, {
    params: { stepNumber: 4, isInitial: false },
    description: 'Step 4: Lower lifting cylinder',
  });
  addComponent(ctx, 'cmp-a4', COMPONENT_TYPE_IDS.GRAFCET_ACTION, 'A4', 755, 497, {
    params: { qualifier: 'N', actionCode: 'Y3 := FALSE; Y4 := TRUE;' },
    description: 'Continuous action: lower load while keeping clamp engaged (-Y4)',
  });
  addComponent(ctx, 'cmp-t5', COMPONENT_TYPE_IDS.GRAFCET_TRANSITION, 'T5', 660, 558, {
    params: { transitionNumber: 5, condition: 'BG2' },
    description: 'T5: Lift cylinder fully retracted sensor BG2 active',
  });
  addComponent(ctx, 'cmp-s5', COMPONENT_TYPE_IDS.GRAFCET_STEP, 'S5', 670, 605, {
    params: { stepNumber: 5, isInitial: false },
    description: 'Step 5: Release clamping cylinder',
  });
  addComponent(ctx, 'cmp-a5', COMPONENT_TYPE_IDS.GRAFCET_ACTION, 'A5', 755, 607, {
    params: { qualifier: 'N', actionCode: 'Y1 := FALSE; Y2 := TRUE; CycleDone := TRUE;' },
    description: 'Continuous action: release clamp at cycle end (-Y2)',
  });
  addComponent(ctx, 'cmp-t6', COMPONENT_TYPE_IDS.GRAFCET_TRANSITION, 'T6', 660, 668, {
    params: { transitionNumber: 6, condition: 'BG0 AND BG2' },
    description: 'T6: Both actuators fully retracted -> cycle loops back to Step 0',
  });

  // Pneumatic wires
  addWire(ctx, 'pneumatic', ['cmp-sup', '1'], ['cmp-frl', '1'], { label: 'Supply', lengthM: 0.4, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-vClamp', '1'], { label: 'AirBus', lengthM: 0.35, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-vLift', '1'], { label: 'AirBus', lengthM: 0.45, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-vClamp', '4'], ['cmp-cylClamp', '4'], { label: 'ClampA', lengthM: 0.35, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-vClamp', '2'], ['cmp-cylClamp', '2'], { label: 'ClampB', lengthM: 0.35, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-vLift', '4'], ['cmp-cylLift', '4'], { label: 'LiftA', lengthM: 0.35, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-vLift', '2'], ['cmp-cylLift', '2'], { label: 'LiftB', lengthM: 0.35, innerDiameterMm: 4 });

  // GRAFCET graph wires (Steps, Transitions, Actions)
  addWire(ctx, 'grafcet', ['cmp-s0', 'OUT'], ['cmp-t1', 'IN'], { label: 'S0->T1', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-t1', 'OUT'], ['cmp-s1', 'IN'], { label: 'T1->S1', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-s1', 'OUT'], ['cmp-t2', 'IN'], { label: 'S1->T2', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-s1', 'OUT'], ['cmp-a1', 'LINK'], { label: 'S1-A1', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-s1', 'OUT'], ['cmp-a1c', 'LINK'], { label: 'S1-A1C', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-t2', 'OUT'], ['cmp-s2', 'IN'], { label: 'T2->S2', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-s2', 'OUT'], ['cmp-t3', 'IN'], { label: 'S2->T3', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-s2', 'OUT'], ['cmp-a2', 'LINK'], { label: 'S2-A2', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-t3', 'OUT'], ['cmp-s3', 'IN'], { label: 'T3->S3', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-s3', 'OUT'], ['cmp-t4', 'IN'], { label: 'S3->T4', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-s3', 'OUT'], ['cmp-a3', 'LINK'], { label: 'S3-A3', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-t4', 'OUT'], ['cmp-s4', 'IN'], { label: 'T4->S4', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-s4', 'OUT'], ['cmp-t5', 'IN'], { label: 'S4->T5', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-s4', 'OUT'], ['cmp-a4', 'LINK'], { label: 'S4-A4', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-t5', 'OUT'], ['cmp-s5', 'IN'], { label: 'T5->S5', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-s5', 'OUT'], ['cmp-t6', 'IN'], { label: 'S5->T6', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-s5', 'OUT'], ['cmp-a5', 'LINK'], { label: 'S5-A5', lineStyle: 'grafcet' });
  addWire(ctx, 'grafcet', ['cmp-t6', 'OUT'], ['cmp-s0', 'IN'], { label: 'T6->S0', lineStyle: 'grafcet' });

  // Electrical power & direct 24 V PLC 8I8Q inputs (I0..I4) and outputs (Q0..Q3 -> solenoids -Y1..-Y4)
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-plc', 'L+'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-plc', 'M'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-sb-start', '2'], ['cmp-plc', 'I0'], { label: 'START_I0', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-bgX0', '3'], ['cmp-plc', 'I1'], { label: 'BG0_I1', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-bgX1', '3'], ['cmp-plc', 'I2'], { label: 'BG1_I2', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-bgX2', '3'], ['cmp-plc', 'I3'], { label: 'BG2_I3', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-bgX3', '3'], ['cmp-plc', 'I4'], { label: 'BG3_I4', wireColor: '#111827' });

  for (const [qPort, yId] of [['Q0', 'cmp-y1'], ['Q1', 'cmp-y2'], ['Q2', 'cmp-y3'], ['Q3', 'cmp-y4']] as const) {
    addWire(ctx, 'electric', ['cmp-plc', qPort], [yId, 'A1'], { label: `${qPort}_Sol`, wireColor: '#16a34a' });
    addWire(ctx, 'electric', [yId, 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  }

  // Power sensors & Start button
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-sb-start', '1'], { label: 'L+24V', wireColor: '#dc2626' });
  for (const bgId of ['cmp-bgX0', 'cmp-bgX1', 'cmp-bgX2', 'cmp-bgX3']) {
    addWire(ctx, 'electric', ['cmp-24v', 'L+'], [bgId, '1'], { label: 'L+24V', wireColor: '#dc2626' });
    addWire(ctx, 'electric', [bgId, '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  }

  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  return ctx.project;
}

export const ELECTRICS_DIGITAL_PLC_EXAMPLES: readonly ExampleEntry[] = [
  {
    id: 'electropneumatic-latch',
    title: 'Industrial Seal-In Latching Relay & Auto-Return',
    domain: 'electric',
    difficulty: 'intermediate',
    description: 'Seal-in relay K1 with latching NO contact, magnetic reed switches BG1/BG2, 5/2 bistable valve, and status lamps.',
    tags: ['electric', 'pneumatics', 'relay-latch', 'reed-switch'],
    build: buildElectropneumaticLatch,
  },
  {
    id: 'electropneumatic-sequence',
    title: 'Automatic A+ B+ A- B- Two-Cylinder Sequence',
    domain: 'electric',
    difficulty: 'advanced',
    description: 'Two double-acting cylinders with distance rules, dual bistable 5/2 valves, and 4-stage relay cascade logic.',
    tags: ['electric', 'pneumatics', 'sequence', 'cascade'],
    build: buildElectropneumaticSequence,
  },
  {
    id: 'elec-rc-oscilloscope',
    title: 'Electronics RC Filter & Diode Rectifier Bench',
    domain: 'electric',
    difficulty: 'beginner',
    description: 'Waveform generator, RC low-pass filter, half-wave diode rectifier, LED, voltmeter, ammeter, and 3 oscilloscope probes.',
    tags: ['electric', 'electronics', 'RC-filter', 'oscilloscope'],
    build: buildElecRcOscilloscope,
  },
  {
    id: 'elec-motor-safety',
    title: 'DC Motor Drive with PNOZ Safety Relay & E-Stop',
    domain: 'electric',
    difficulty: 'intermediate',
    description: 'Latching mushroom E-Stop, dual-channel PNOZ safety relay, fuse, DC motor, ammeter, and run indicator lamp.',
    tags: ['electric', 'safety-relay', 'e-stop', 'dc-motor'],
    build: buildElecMotorSafety,
  },
  {
    id: 'digital-logo-counter',
    title: 'Digital Logic Batch Counter & Clock',
    domain: 'digital',
    difficulty: 'intermediate',
    description: 'HI, clock generator, AND, SR flip-flop, up/down counter, TON timer, 7-segment display, and output LED.',
    tags: ['digital', 'counter', 'timer', '7-segment'],
    build: buildDigitalLogoCounter,
  },
  {
    id: 'grafcet-handling',
    title: 'IEC 60848 GRAFCET Automated Clamping & Lifting Station',
    domain: 'grafcet',
    difficulty: 'advanced',
    description: 'Two-cylinder clamp and lift station controlled by Steps 0..5, timed 0.5s/X3 dwell, conditional & continuous actions, and 8I8Q PLC.',
    tags: ['grafcet', 'pneumatics', 'sequence', 'plc-8i8q'],
    build: buildGrafcetHandling,
  },
];
