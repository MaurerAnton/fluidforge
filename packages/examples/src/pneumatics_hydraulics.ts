// SPDX-License-Identifier: AGPL-3.0-only
// Original didactic pneumatic, hydraulic, and proportional fluid-power examples for FluidForge.

import type {
  ComponentInstance,
  Domain,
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

export type ExampleDifficulty = 'beginner' | 'intermediate' | 'advanced';

export interface ExampleEntry {
  id: string;
  title: string;
  domain: Domain;
  difficulty: ExampleDifficulty;
  description: string;
  tags: readonly string[];
  build: () => FluidForgeProject;
}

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
  options?: { fluidType?: 'air' | 'iso_vg32' | 'iso_vg46' | 'water_glycol' }
): BuilderContext {
  const project = createEmptyProject({ name: title, author: AUTHOR, description });
  project.id = `example-${id}`;
  project.createdAt = FIXED_DATE;
  project.updatedAt = FIXED_DATE;
  if (options?.fluidType) {
    project.simulationSettings.fluidType = options.fluidType;
  }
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
    domain === 'electric' || domain === 'digital' || domain === 'plc' ? 'layer-electric' : 'layer-fluid'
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
  if (options?.valveConfig) {
    comp.valveConfig = options.valveConfig;
  }
  if (options?.cylinderConfig) {
    comp.cylinderConfig = options.cylinderConfig;
  }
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
    layerId: domain === 'electric' || domain === 'signal' ? 'layer-electric' : 'layer-fluid',
  };
  if (options?.label) wire.label = options.label;
  if (options?.wireColor) wire.wireColor = options.wireColor;
  if (options?.lengthM !== undefined) wire.lengthM = options.lengthM;
  if (options?.innerDiameterMm !== undefined) wire.innerDiameterMm = options.innerDiameterMm;
  ctx.wires.push(wire);
  return wire;
}

/** Helper to build a manual pushbutton/lever spring-return pneumatic valve config. */
function manualSpringValve3_2(manual: 'pushbutton' | 'lever' = 'pushbutton') {
  const cfg = defaultValve(3, 2, 'closed', { nominalFlowLMin: 600 });
  cfg.boxes = buildValveBoxes(3, 2, 'closed', { normallyOpen: false });
  cfg.leftActuation = {
    manual,
    mechanical: 'none',
    fluid: 'none',
    electric: 'none',
    springReturn: false,
  };
  cfg.rightActuation = {
    manual: 'none',
    mechanical: 'none',
    fluid: 'none',
    electric: 'none',
    springReturn: true,
  };
  return cfg;
}

/** Helper to build a single-solenoid spring-return 5/2 pneumatic valve config. */
function solenoidSpringValve5_2(solenoidLabel = '-Y1', nominalFlowLMin = 900) {
  const cfg = defaultValve(5, 2, 'closed', {
    nominalFlowLMin,
    leftSolenoid: true,
    rightActuation: { springReturn: true },
  });
  cfg.boxes = buildValveBoxes(5, 2);
  cfg.leftActuation = {
    manual: 'none',
    mechanical: 'none',
    fluid: 'none',
    electric: 'solenoid',
    springReturn: false,
    solenoidLabel,
  };
  cfg.rightActuation = {
    manual: 'none',
    mechanical: 'none',
    fluid: 'none',
    electric: 'none',
    springReturn: true,
  };
  return cfg;
}

/** Helper to build a bistable double-solenoid 5/2 valve config. */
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
// 1. pneu-direct-single: Direct Control of Single-Acting Cylinder
// ============================================================================
function buildPneuDirectSingle(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'pneu-direct-single',
    'Direct Control of Single-Acting Cylinder',
    'Fundamental pneumatic circuit: compressed air supply feeds an FRL conditioning unit, a 3/2 manually actuated spring-return valve extends a single-acting cylinder, and manometers monitor supply and cylinder line pressures.',
    'Direct Single-Acting Control'
  );

  addComponent(ctx, 'cmp-sup', COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, '-P1', 40, 120, {
    params: { supplyPressureBar: 6, maxFlowLMin: 1200 },
    description: 'Compressed air supply at 6 bar gauge',
  });

  addComponent(ctx, 'cmp-frl', COMPONENT_TYPE_IDS.PNEU_FRL_UNIT, '-AR1', 140, 114, {
    params: { setPressureBar: 6, filtrationMicron: 5, pressureDropBar: 0.2 },
    description: 'Filter-Regulator-Lubricator air preparation unit',
  });

  addComponent(ctx, 'cmp-pg-sup', COMPONENT_TYPE_IDS.PNEU_MANOMETER, '-PG1', 150, 210, {
    params: { rangeMaxBar: 10 },
    description: 'Supply line pressure gauge (0-10 bar)',
  });

  addComponent(ctx, 'cmp-v1', COMPONENT_TYPE_IDS.PNEU_VALVE_3_2, '-V1', 280, 116, {
    description: '3/2 direct pushbutton spring-return control valve',
    valveConfig: manualSpringValve3_2('pushbutton'),
  });

  addComponent(ctx, 'cmp-pg-cyl', COMPONENT_TYPE_IDS.PNEU_MANOMETER, '-PG2', 310, 210, {
    params: { rangeMaxBar: 10 },
    description: 'Cylinder working line pressure gauge',
  });

  addComponent(ctx, 'cmp-cyl', COMPONENT_TYPE_IDS.PNEU_CYL_SINGLE, '-A1', 430, 118, {
    params: { boreMm: 32, strokeMm: 100, springReturn: true },
    cylinderConfig: defaultCylinder('single', {
      boreMm: 32,
      rodMm: 0,
      strokeMm: 100,
      pistonMassKg: 0.8,
      springReturnSide: 'retract',
    }),
    description: 'Single-acting spring-return pneumatic cylinder (32 mm bore, 100 mm stroke)',
  });

  addWire(ctx, 'pneumatic', ['cmp-sup', '1'], ['cmp-frl', '1'], { label: 'Supply 6 bar', lengthM: 0.4, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-pg-sup', '1'], { label: 'AirManifold', lengthM: 0.3, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-v1', '1'], { label: 'AirManifold', lengthM: 0.5, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-v1', '2'], ['cmp-cyl', '2'], { label: 'CylinderLine', lengthM: 0.5, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-v1', '2'], ['cmp-pg-cyl', '1'], { label: 'CylinderGauge', lengthM: 0.3, innerDiameterMm: 4 });

  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  return ctx.project;
}

// ============================================================================
// 2. pneu-indirect-double: Indirect Electro-Pneumatic Double-Acting Cylinder
// ============================================================================
function buildPneuIndirectDouble(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'pneu-indirect-double',
    'Indirect Electro-Pneumatic Double-Acting Cylinder',
    'Industrial electro-pneumatic actuation circuit: 24 V DC relay/switch circuit energizes a solenoid piloting a 5/2-way valve, while dual throttle-check valves control extension and retraction speeds via meter-out throttling.',
    'Electro-Pneumatic Meter-Out'
  );

  addComponent(ctx, 'cmp-sup', COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, '-P1', 30, 120, {
    params: { supplyPressureBar: 6, maxFlowLMin: 1200 },
  });
  addComponent(ctx, 'cmp-frl', COMPONENT_TYPE_IDS.PNEU_FRL_UNIT, '-AR1', 120, 114, {
    params: { setPressureBar: 6 },
  });
  addComponent(ctx, 'cmp-v52', COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, '-V1', 250, 116, {
    description: '5/2 single-solenoid spring-return directional valve',
    valveConfig: solenoidSpringValve5_2('-Y1', 900),
  });
  addComponent(ctx, 'cmp-fcv-a', COMPONENT_TYPE_IDS.PNEU_THROTTLE_CHECK, '-FCV1', 380, 92, {
    params: { openingPercent: 45, nominalFlowLMin: 450, meterMode: 'out' },
    description: 'Meter-out speed control valve for extension',
  });
  addComponent(ctx, 'cmp-fcv-b', COMPONENT_TYPE_IDS.PNEU_THROTTLE_CHECK, '-FCV2', 380, 180, {
    params: { openingPercent: 45, nominalFlowLMin: 450, meterMode: 'out' },
    description: 'Meter-out speed control valve for retraction',
  });
  addComponent(ctx, 'cmp-cyl', COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, '-A1', 500, 118, {
    params: { boreMm: 40, rodMm: 14, strokeMm: 200, cushioning: true },
    cylinderConfig: defaultCylinder('double', {
      boreMm: 40,
      rodMm: 14,
      strokeMm: 200,
      pistonMassKg: 0.8,
    }),
    description: 'Double-acting pneumatic cylinder (40 mm bore, 200 mm stroke)',
  });

  // Electrical control circuit
  addComponent(ctx, 'cmp-24v', COMPONENT_TYPE_IDS.ELEC_POT_24V, '-X24', 60, 260, {
    params: { voltageV: 24, railLabel: 'L+24V' },
  });
  addComponent(ctx, 'cmp-0v', COMPONENT_TYPE_IDS.ELEC_POT_0V, '-X0', 720, 260, {
    params: { voltageV: 0, railLabel: '0V' },
  });
  addComponent(ctx, 'cmp-sb-stop', COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_PB, '-SF0', 180, 260, {
    description: 'Normally-closed Stop pushbutton',
  });
  addComponent(ctx, 'cmp-sb-start', COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB, '-SF1', 280, 260, {
    description: 'Normally-open Start pushbutton',
  });
  addComponent(ctx, 'cmp-y1', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y1', 400, 260, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-v52', targetLabel: '-V1' },
    description: '24 V DC solenoid coil actuating 5/2 valve -V1',
  });
  addComponent(ctx, 'cmp-hl', COMPONENT_TYPE_IDS.ELEC_LAMP, '-H1', 400, 330, {
    params: { nominalVoltageV: 24, powerW: 1.5, color: 'green' },
    description: 'Cycle active status indicator lamp',
  });

  // Pneumatic wires
  addWire(ctx, 'pneumatic', ['cmp-sup', '1'], ['cmp-frl', '1'], { label: 'Supply', lengthM: 0.4, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-v52', '1'], { label: 'AirIn', lengthM: 0.5, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-v52', '4'], ['cmp-fcv-a', '1'], { label: 'LineA', lengthM: 0.4, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-fcv-a', '2'], ['cmp-cyl', '4'], { label: 'ExtendLine', lengthM: 0.4, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-v52', '2'], ['cmp-fcv-b', '1'], { label: 'LineB', lengthM: 0.4, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-fcv-b', '2'], ['cmp-cyl', '2'], { label: 'RetractLine', lengthM: 0.4, innerDiameterMm: 4 });

  // Electrical wires
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-sb-stop', '1'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-sb-stop', '2'], ['cmp-sb-start', '1'], { label: 'CtrlBus', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-sb-start', '2'], ['cmp-y1', 'A1'], { label: 'SolDrive', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-y1', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-sb-start', '2'], ['cmp-hl', '1'], { label: 'IndDrive', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-hl', '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  return ctx.project;
}

// ============================================================================
// 3. pneu-logic-and-or: Two-Hand Safety & Shuttle Logic Circuit
// ============================================================================
function buildPneuLogicAndOr(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'pneu-logic-and-or',
    'Two-Hand Safety & Shuttle Logic Circuit',
    'Pure pneumatic logic station combining two 3/2 pushbutton valves with a Two-Pressure AND valve for two-hand safety interlocking and a Shuttle OR valve for auxiliary diagnostics driving a 5/2 pilot valve and double-acting cylinder.',
    'Pneumatic AND/OR Safety Logic'
  );

  addComponent(ctx, 'cmp-sup', COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, '-P1', 30, 110, {
    params: { supplyPressureBar: 6, maxFlowLMin: 1200 },
  });
  addComponent(ctx, 'cmp-frl', COMPONENT_TYPE_IDS.PNEU_FRL_UNIT, '-AR1', 120, 104, {
    params: { setPressureBar: 6 },
  });

  // Two 3/2 pushbutton valves
  addComponent(ctx, 'cmp-pb1', COMPONENT_TYPE_IDS.PNEU_VALVE_3_2, '-V1', 240, 70, {
    description: 'Left-hand 3/2 safety pushbutton valve',
    valveConfig: manualSpringValve3_2('pushbutton'),
  });
  addComponent(ctx, 'cmp-pb2', COMPONENT_TYPE_IDS.PNEU_VALVE_3_2, '-V2', 240, 190, {
    description: 'Right-hand 3/2 safety pushbutton valve',
    valveConfig: manualSpringValve3_2('pushbutton'),
  });

  // Two-pressure AND valve and Shuttle OR valve
  addComponent(ctx, 'cmp-and', COMPONENT_TYPE_IDS.PNEU_TWO_PRESSURE_AND, '-AV1', 360, 68, {
    params: { signalThresholdBar: 1.5, nominalFlowLMin: 500 },
    description: 'Two-pressure AND valve requiring simultaneous actuation of both pushbuttons',
  });
  addComponent(ctx, 'cmp-or', COMPONENT_TYPE_IDS.PNEU_SHUTTLE_OR, '-SV1', 360, 190, {
    params: { nominalFlowLMin: 600 },
    description: 'Shuttle OR valve indicating either pushbutton is depressed',
  });

  addComponent(ctx, 'cmp-pg-and', COMPONENT_TYPE_IDS.PNEU_MANOMETER, '-PG1', 440, 160, {
    params: { rangeMaxBar: 10 },
    description: 'AND safety pilot pressure gauge',
  });
  addComponent(ctx, 'cmp-pg-or', COMPONENT_TYPE_IDS.PNEU_MANOMETER, '-PG2', 445, 240, {
    params: { rangeMaxBar: 10 },
    description: 'OR branch pressure gauge',
  });

  // 5/2 pilot/solenoid valve fed by the AND safety output
  addComponent(ctx, 'cmp-v52', COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, '-V3', 520, 94, {
    description: '5/2 safety-gated pilot directional valve',
    valveConfig: solenoidSpringValve5_2('-Y1', 900),
  });

  addComponent(ctx, 'cmp-cyl', COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, '-A1', 640, 96, {
    params: { boreMm: 40, rodMm: 14, strokeMm: 160, cushioning: true },
    cylinderConfig: defaultCylinder('double', {
      boreMm: 40,
      rodMm: 14,
      strokeMm: 160,
      pistonMassKg: 0.6,
    }),
    description: 'Safety-guarded double-acting cylinder',
  });

  // Electrical pilot solenoid link
  addComponent(ctx, 'cmp-24v', COMPONENT_TYPE_IDS.ELEC_POT_24V, '-X24', 490, 240, { params: { voltageV: 24 } });
  addComponent(ctx, 'cmp-0v', COMPONENT_TYPE_IDS.ELEC_POT_0V, '-X0', 710, 240, { params: { voltageV: 0 } });
  addComponent(ctx, 'cmp-sb-start', COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB, '-SF1', 510, 280, {
    description: 'Electro-pneumatic cycle start pushbutton',
  });
  addComponent(ctx, 'cmp-y1', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y1', 610, 240, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-v52', targetLabel: '-V3' },
  });

  // Pneumatic wires
  addWire(ctx, 'pneumatic', ['cmp-sup', '1'], ['cmp-frl', '1'], { label: 'Supply', lengthM: 0.4, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-pb1', '1'], { label: 'AirSupply', lengthM: 0.4, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-pb2', '1'], { label: 'AirSupply', lengthM: 0.5, innerDiameterMm: 6 });

  // Pushbuttons to Two-Pressure AND
  addWire(ctx, 'pneumatic', ['cmp-pb1', '2'], ['cmp-and', '1'], { label: 'HandL', lengthM: 0.4, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-pb2', '2'], ['cmp-and', '12'], { label: 'HandR', lengthM: 0.4, innerDiameterMm: 4 });

  // Pushbuttons to Shuttle OR
  addWire(ctx, 'pneumatic', ['cmp-pb1', '2'], ['cmp-or', '1'], { label: 'HandL', lengthM: 0.5, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-pb2', '2'], ['cmp-or', '12'], { label: 'HandR', lengthM: 0.4, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-or', '2'], ['cmp-pg-or', '1'], { label: 'OrBranch', lengthM: 0.3, innerDiameterMm: 4 });

  // AND output feeds pilot-supply port 1 of 5/2 valve and manometer
  addWire(ctx, 'pneumatic', ['cmp-and', '2'], ['cmp-pg-and', '1'], { label: 'SafeEn', lengthM: 0.3, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-and', '2'], ['cmp-v52', '1'], { label: 'SafeSupply', lengthM: 0.5, innerDiameterMm: 4 });

  // 5/2 valve to double-acting cylinder
  addWire(ctx, 'pneumatic', ['cmp-v52', '4'], ['cmp-cyl', '4'], { label: 'CylA', lengthM: 0.4, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-v52', '2'], ['cmp-cyl', '2'], { label: 'CylB', lengthM: 0.4, innerDiameterMm: 4 });

  // Electric wires
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-sb-start', '1'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-sb-start', '2'], ['cmp-y1', 'A1'], { label: 'SolY1', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-y1', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  return ctx.project;
}

// ============================================================================
// 4. pneu-vacuum-pick: Vacuum Pick-and-Place Gripper
// ============================================================================
function buildPneuVacuumPick(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'pneu-vacuum-pick',
    'Vacuum Pick-and-Place Gripper',
    'Venturi vacuum handling gripper: a 3/2 supply valve feeds a Venturi vacuum generator connected to a suction cup, an electro-pneumatic vacuum switch detects part pickup threshold, and status indication is driven on 24 V DC.',
    'Vacuum Gripper Station'
  );

  addComponent(ctx, 'cmp-sup', COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, '-P1', 30, 110, {
    params: { supplyPressureBar: 6, maxFlowLMin: 1200 },
  });
  addComponent(ctx, 'cmp-frl', COMPONENT_TYPE_IDS.PNEU_FRL_UNIT, '-AR1', 120, 104, {
    params: { setPressureBar: 5.5 },
  });
  addComponent(ctx, 'cmp-pg-sup', COMPONENT_TYPE_IDS.PNEU_MANOMETER, '-PG1', 135, 195, {
    params: { rangeMaxBar: 10 },
    description: 'Supply pressure gauge',
  });
  addComponent(ctx, 'cmp-v32', COMPONENT_TYPE_IDS.PNEU_VALVE_3_2, '-V1', 245, 104, {
    description: '3/2 blow/vacuum solenoid valve',
    valveConfig: manualSpringValve3_2('pushbutton'),
  });
  addComponent(ctx, 'cmp-vac', COMPONENT_TYPE_IDS.PNEU_VACUUM_GENERATOR, '-VG1', 370, 106, {
    params: { maxVacuumBar: -0.85, supplyPressureBar: 5, evacuationFlowLMin: 180 },
    description: 'Venturi ejector vacuum generator',
  });
  addComponent(ctx, 'cmp-cup', COMPONENT_TYPE_IDS.PNEU_SUCTION_CUP, '-SC1', 510, 84, {
    params: { diameterMm: 40, holdingForceN: 95, cupVolumeL: 0.06 },
    description: '40 mm elastomer suction cup gripper',
  });
  addComponent(ctx, 'cmp-vsw', COMPONENT_TYPE_IDS.PNEU_VACUUM_SWITCH, '-BP1', 495, 178, {
    params: { thresholdBar: -0.55, hysteresisBar: 0.05 },
    description: 'Vacuum threshold switch (-0.55 bar) confirming workpiece grip',
  });
  addComponent(ctx, 'cmp-pg-vac', COMPONENT_TYPE_IDS.PNEU_MANOMETER, '-PG2', 380, 185, {
    params: { rangeMaxBar: 10 },
    description: 'Vacuum line pressure gauge',
  });

  addComponent(ctx, 'cmp-24v', COMPONENT_TYPE_IDS.ELEC_POT_24V, '-X24', 560, 250, { params: { voltageV: 24 } });
  addComponent(ctx, 'cmp-0v', COMPONENT_TYPE_IDS.ELEC_POT_0V, '-X0', 710, 250, { params: { voltageV: 0 } });
  addComponent(ctx, 'cmp-hl', COMPONENT_TYPE_IDS.ELEC_LAMP, '-H1', 620, 285, {
    params: { nominalVoltageV: 24, powerW: 1.5, color: 'green' },
    description: 'Vacuum OK / Part grasped indicator lamp',
  });

  // Pneumatic wires
  addWire(ctx, 'pneumatic', ['cmp-sup', '1'], ['cmp-frl', '1'], { label: 'Supply', lengthM: 0.4, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-pg-sup', '1'], { label: 'SupplyTap', lengthM: 0.3, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-v32', '1'], { label: 'EjectorFeed', lengthM: 0.4, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-v32', '2'], ['cmp-vac', '1'], { label: 'JetSupply', lengthM: 0.35, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-vac', '2'], ['cmp-cup', '2'], { label: 'VacLine', lengthM: 0.3, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-vac', '2'], ['cmp-vsw', '2'], { label: 'VacSense', lengthM: 0.25, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-vac', '2'], ['cmp-pg-vac', '1'], { label: 'VacGauge', lengthM: 0.25, innerDiameterMm: 4 });

  // Electrical monitoring wires
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-vsw', 'C'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-vsw', 'NO'], ['cmp-hl', '1'], { label: 'VacSignal', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-hl', '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  return ctx.project;
}

// ============================================================================
// 5. hyd-press-relief: Hydraulic Press with Pump, Relief & 4/3 Tandem Valve
// ============================================================================
function buildHydPressRelief(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'hyd-press-relief',
    'Hydraulic Press with Relief, Counterbalance & 4/3 Tandem Valve',
    'Heavy-duty hydraulic press lifting a 10 kN load: fixed-displacement pump supplies a 4/3 tandem-center directional valve protected by an 80 bar main pressure relief valve, with a counterbalance valve preventing gravity drop and twin manometers.',
    'Hydraulic Press Circuit',
    { fluidType: 'iso_vg46' }
  );

  addComponent(ctx, 'cmp-tank', COMPONENT_TYPE_IDS.HYD_TANK, '-T1', 40, 240, {
    params: { volumeL: 60, levelPercent: 80, oilTempC: 40 },
    description: 'Hydraulic reservoir tank (60 L)',
  });
  addComponent(ctx, 'cmp-pump', COMPONENT_TYPE_IDS.HYD_PUMP_FIXED, '-P1', 160, 180, {
    params: { displacementCm3Rev: 20, speedRpm: 1450, maxPressureBar: 160 },
    description: 'Fixed-displacement hydraulic gear pump',
  });
  addComponent(ctx, 'cmp-relief', COMPONENT_TYPE_IDS.HYD_PRESSURE_RELIEF, '-SRV1', 160, 70, {
    params: { setPressureBar: 80, maxFlowLMin: 80 },
    description: 'Main pressure relief valve set to 80 bar',
  });
  addComponent(ctx, 'cmp-pg-sys', COMPONENT_TYPE_IDS.HYD_MANOMETER, '-PG1', 295, 70, {
    params: { rangeMaxBar: 250 },
    description: 'Main system pressure gauge (0-250 bar)',
  });
  addComponent(ctx, 'cmp-v43', COMPONENT_TYPE_IDS.HYD_VALVE_4_3, '-V1', 290, 175, {
    params: { nominalFlowLMin: 60, centerType: 'tandem' },
    description: '4/3 tandem-center directional control valve (P-to-T unloaded in center)',
  });
  addComponent(ctx, 'cmp-cbv', COMPONENT_TYPE_IDS.HYD_COUNTERBALANCE, '-CBV1', 430, 110, {
    params: { crackingPressureBar: 85, pilotRatio: 3, nominalFlowLMin: 40 },
    description: 'Counterbalance valve holding press platen load',
  });
  addComponent(ctx, 'cmp-pg-rod', COMPONENT_TYPE_IDS.HYD_MANOMETER, '-PG2', 430, 220, {
    params: { rangeMaxBar: 250 },
    description: 'Press cylinder bore-side pressure gauge',
  });
  addComponent(ctx, 'cmp-cyl', COMPONENT_TYPE_IDS.HYD_CYL_DOUBLE, '-A1', 560, 130, {
    params: { boreMm: 63, rodMm: 36, strokeMm: 300, loadMassKg: 1020, cushioning: true },
    cylinderConfig: defaultCylinder('double', {
      boreMm: 63,
      rodMm: 36,
      strokeMm: 300,
      pistonMassKg: 1020,
      externalLoadN: 10_000,
      staticFrictionN: 120,
      dynamicFrictionN: 80,
      viscousDampingNsPerM: 2500,
    }),
    description: 'Double-acting hydraulic press cylinder lifting 10 kN load',
  });

  // Electrical pushbutton controls for solenoids
  addComponent(ctx, 'cmp-24v', COMPONENT_TYPE_IDS.ELEC_POT_24V, '-X24', 150, 320, { params: { voltageV: 24 } });
  addComponent(ctx, 'cmp-0v', COMPONENT_TYPE_IDS.ELEC_POT_0V, '-X0', 700, 320, { params: { voltageV: 0 } });
  addComponent(ctx, 'cmp-sb-ext', COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB, '-SF1', 240, 320, {
    description: 'Press advance (extend) pushbutton',
  });
  addComponent(ctx, 'cmp-sb-ret', COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB, '-SF2', 240, 375, {
    description: 'Press retract pushbutton',
  });
  addComponent(ctx, 'cmp-y1', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y1', 420, 320, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-v43', targetLabel: '-V1' },
    description: 'Extend solenoid coil (left spool)',
  });
  addComponent(ctx, 'cmp-y2', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y2', 420, 375, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-v43', targetLabel: '-V1' },
    description: 'Retract solenoid coil (right spool)',
  });

  // Hydraulic wires
  addWire(ctx, 'hydraulic', ['cmp-tank', '2'], ['cmp-pump', '2'], { label: 'Suction', lengthM: 0.5, innerDiameterMm: 12 });
  addWire(ctx, 'hydraulic', ['cmp-pump', '1'], ['cmp-relief', '1'], { label: 'P-HighPress', lengthM: 0.4, innerDiameterMm: 10 });
  addWire(ctx, 'hydraulic', ['cmp-relief', '2'], ['cmp-tank', '1'], { label: 'ReliefReturn', lengthM: 0.5, innerDiameterMm: 10 });
  addWire(ctx, 'hydraulic', ['cmp-pump', '1'], ['cmp-pg-sys', '1'], { label: 'P-HighPress', lengthM: 0.3, innerDiameterMm: 8 });
  addWire(ctx, 'hydraulic', ['cmp-pump', '1'], ['cmp-v43', '1'], { label: 'P-HighPress', lengthM: 0.4, innerDiameterMm: 10 });
  addWire(ctx, 'hydraulic', ['cmp-v43', '3'], ['cmp-tank', '1'], { label: 'T-Return', lengthM: 0.5, innerDiameterMm: 10 });
  addWire(ctx, 'hydraulic', ['cmp-v43', '2'], ['cmp-cbv', '2'], { label: 'A-Line', lengthM: 0.4, innerDiameterMm: 8 });
  addWire(ctx, 'hydraulic', ['cmp-v43', '2'], ['cmp-cbv', '12'], { label: 'CBV-Pilot', lengthM: 0.25, innerDiameterMm: 4 });
  addWire(ctx, 'hydraulic', ['cmp-cbv', '1'], ['cmp-cyl', '4'], { label: 'Bore-Line', lengthM: 0.4, innerDiameterMm: 8 });
  addWire(ctx, 'hydraulic', ['cmp-cbv', '1'], ['cmp-pg-rod', '1'], { label: 'Bore-Gauge', lengthM: 0.25, innerDiameterMm: 4 });
  addWire(ctx, 'hydraulic', ['cmp-v43', '4'], ['cmp-cyl', '2'], { label: 'Rod-Line', lengthM: 0.4, innerDiameterMm: 8 });

  // Electrical control wires
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-sb-ext', '1'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-sb-ext', '2'], ['cmp-y1', 'A1'], { label: 'SolExt', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-y1', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-sb-ret', '1'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-sb-ret', '2'], ['cmp-y2', 'A1'], { label: 'SolRet', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-y2', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  return ctx.project;
}

// ============================================================================
// 6. prop-pid-position: Closed-Loop Proportional Pneumatic Position Control
// ============================================================================
function buildPropPidPosition(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'prop-pid-position',
    'Closed-Loop Proportional Pneumatic Position Control',
    'Analog closed-loop position control station: an adjustable DC setpoint feeds a PID controller that drives a proportional solenoid on a 5/3 proportional pneumatic spool valve, regulating cylinder stroke measured by a 0-10 V position transmitter with oscilloscope probes.',
    'Proportional PID Position Control'
  );

  addComponent(ctx, 'cmp-sup', COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, '-P1', 30, 110, {
    params: { supplyPressureBar: 6, maxFlowLMin: 1200 },
  });
  addComponent(ctx, 'cmp-frl', COMPONENT_TYPE_IDS.PNEU_FRL_UNIT, '-AR1', 120, 104, {
    params: { setPressureBar: 6 },
  });
  addComponent(ctx, 'cmp-vprop', COMPONENT_TYPE_IDS.PNEU_VALVE_PROP_5_3, '-V1', 245, 104, {
    params: { nominalFlowLMin: 750, bandwidthHz: 80 },
    description: '5/3 proportional directional spool valve (-1..+1 continuous control)',
  });
  addComponent(ctx, 'cmp-cyl', COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, '-A1', 400, 106, {
    params: { boreMm: 40, rodMm: 14, strokeMm: 200, cushioning: true, magneticPiston: true },
    cylinderConfig: defaultCylinder('double', {
      boreMm: 40,
      rodMm: 14,
      strokeMm: 200,
      pistonMassKg: 0.8,
    }),
    description: 'Position-controlled double-acting pneumatic cylinder (200 mm stroke)',
  });

  // Closed-loop signal chain
  addComponent(ctx, 'cmp-pt', COMPONENT_TYPE_IDS.ELEC_POS_TRANSMITTER, '-PT1', 400, 190, {
    params: { strokeMm: 200, outputVoltageMaxV: 10 },
    links: { cylinderId: 'cmp-cyl' },
    description: '0-10 V linear position transmitter coupled to cylinder -A1',
  });
  addComponent(ctx, 'cmp-sp', COMPONENT_TYPE_IDS.ELEC_DC_SOURCE, '-G1', 110, 260, {
    params: { voltageV: 5.0 },
    description: 'Analog setpoint source (5.0 V = 100 mm target stroke)',
  });
  addComponent(ctx, 'cmp-pid', COMPONENT_TYPE_IDS.ELEC_PID_CONTROLLER, '-TC1', 270, 260, {
    params: { setPoint: 100, kp: 2, ki: 0.5, kd: 0.05, outMin: 0, outMax: 10 },
    description: 'PID closed-loop position controller',
  });
  addComponent(ctx, 'cmp-yprop', COMPONENT_TYPE_IDS.ELEC_SOLENOID_PROP, '-Y1', 425, 265, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 48, maxCurrentA: 1.5 },
    links: { targetValveId: 'cmp-vprop', targetLabel: '-V1' },
    description: 'Proportional solenoid driving spool valve -V1',
  });
  addComponent(ctx, 'cmp-0v', COMPONENT_TYPE_IDS.ELEC_POT_0V, '-X0', 640, 265, { params: { voltageV: 0 } });

  // Oscilloscope probes & voltmeter
  addComponent(ctx, 'cmp-os-sp', COMPONENT_TYPE_IDS.ELEC_OSCILLOSCOPE_PROBE, '-OS1', 170, 345, {
    description: 'Oscilloscope channel: Setpoint SP (V)',
  });
  addComponent(ctx, 'cmp-os-pv', COMPONENT_TYPE_IDS.ELEC_OSCILLOSCOPE_PROBE, '-OS2', 330, 345, {
    description: 'Oscilloscope channel: Feedback PV (V)',
  });
  addComponent(ctx, 'cmp-os-out', COMPONENT_TYPE_IDS.ELEC_OSCILLOSCOPE_PROBE, '-OS3', 480, 345, {
    description: 'Oscilloscope channel: PID control output (V)',
  });
  addComponent(ctx, 'cmp-vm', COMPONENT_TYPE_IDS.ELEC_VOLTMETER, '-PV1', 550, 200, {
    params: { inputResistanceOhm: 1000000, rangeMaxV: 30 },
    description: 'Control output voltmeter',
  });

  // Pneumatic wires
  addWire(ctx, 'pneumatic', ['cmp-sup', '1'], ['cmp-frl', '1'], { label: 'Supply', lengthM: 0.4, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-vprop', '1'], { label: 'AirIn', lengthM: 0.4, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-vprop', '4'], ['cmp-cyl', '4'], { label: 'ChamberA', lengthM: 0.35, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-vprop', '2'], ['cmp-cyl', '2'], { label: 'ChamberB', lengthM: 0.35, innerDiameterMm: 6 });

  // Signal & electric feedback loop
  addWire(ctx, 'signal', ['cmp-sp', '+'], ['cmp-pid', 'SP'], { label: 'SP_0_10V', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-pt', 'OUT'], ['cmp-pid', 'PV'], { label: 'PV_0_10V', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-pid', 'OUT'], ['cmp-yprop', 'A1'], { label: 'CMD_0_10V', lineStyle: 'signal' });
  addWire(ctx, 'electric', ['cmp-sp', '-'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-pt', 'GND'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-yprop', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'signal', ['cmp-sp', '+'], ['cmp-os-sp', 'SIG'], { label: 'ProbeSP', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-pt', 'OUT'], ['cmp-os-pv', 'SIG'], { label: 'ProbePV', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-pid', 'OUT'], ['cmp-os-out', 'SIG'], { label: 'ProbeOut', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-pid', 'OUT'], ['cmp-vm', '+'], { label: 'VoltSense', lineStyle: 'signal' });
  addWire(ctx, 'electric', ['cmp-vm', '-'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  return ctx.project;
}

export const PNEUMATICS_HYDRAULICS_EXAMPLES: readonly ExampleEntry[] = [
  {
    id: 'pneu-direct-single',
    title: 'Direct Control of Single-Acting Cylinder',
    domain: 'pneumatic',
    difficulty: 'beginner',
    description: 'Air supply -> FRL -> 3/2 pushbutton spring-return valve -> single-acting cylinder with pressure gauges.',
    tags: ['pneumatics', '3/2-valve', 'single-acting-cylinder', 'FRL'],
    build: buildPneuDirectSingle,
  },
  {
    id: 'pneu-indirect-double',
    title: 'Indirect Electro-Pneumatic Double-Acting Cylinder',
    domain: 'pneumatic',
    difficulty: 'intermediate',
    description: '5/2 solenoid valve driving a double-acting cylinder with dual meter-out throttle-check valves and 24 V control circuit.',
    tags: ['pneumatics', 'electric', '5/2-valve', 'throttle-check', 'relay-control'],
    build: buildPneuIndirectDouble,
  },
  {
    id: 'pneu-logic-and-or',
    title: 'Two-Hand Safety & Shuttle Logic Circuit',
    domain: 'pneumatic',
    difficulty: 'intermediate',
    description: 'Dual 3/2 pushbuttons feeding Two-Pressure AND and Shuttle OR logic valves to gate a 5/2 pilot valve.',
    tags: ['pneumatics', 'AND-valve', 'OR-valve', 'two-hand-safety'],
    build: buildPneuLogicAndOr,
  },
  {
    id: 'pneu-vacuum-pick',
    title: 'Vacuum Pick-and-Place Gripper',
    domain: 'pneumatic',
    difficulty: 'intermediate',
    description: '3/2 valve, Venturi vacuum generator, suction cup, vacuum switch, and status lamp for part handling.',
    tags: ['pneumatics', 'vacuum', 'venturi', 'suction-cup'],
    build: buildPneuVacuumPick,
  },
  {
    id: 'hyd-press-relief',
    title: 'Hydraulic Press with Relief, Counterbalance & 4/3 Tandem Valve',
    domain: 'hydraulic',
    difficulty: 'advanced',
    description: 'Fixed hydraulic pump, 80 bar relief valve, 4/3 tandem-center directional valve, counterbalance valve lifting 10 kN.',
    tags: ['hydraulics', '4/3-valve', 'counterbalance', 'relief-valve'],
    build: buildHydPressRelief,
  },
  {
    id: 'prop-pid-position',
    title: 'Closed-Loop Proportional Pneumatic Position Control',
    domain: 'pneumatic',
    difficulty: 'advanced',
    description: '5/3 proportional spool valve with position transmitter, PID controller, DC setpoint, and oscilloscope probes.',
    tags: ['pneumatics', 'proportional', 'PID', 'closed-loop'],
    build: buildPropPidPosition,
  },
];
