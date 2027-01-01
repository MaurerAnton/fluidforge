// SPDX-License-Identifier: AGPL-3.0-only
// Original didactic PLC (IEC 61131-3 ST & LD), fault diagnosis, and proportional hydraulic examples for FluidForge.

import type {
  ComponentInstance,
  FaultInjection,
  FluidForgeProject,
  LadderRung,
  PlcIoBinding,
  PlcProgram,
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
  page.drawingFrame.titleBlock.standard = 'ISO 1219 / IEC 61131-3';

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
    layerId: domain === 'electric' || domain === 'signal' || domain === 'digital' ? 'layer-electric' : 'layer-fluid',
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

// ============================================================================
// 13. plc-st-automation: IEC 61131-3 Structured Text PLC Pneumatic Press
// ============================================================================
const PRESS_ST_SOURCE = `(* IEC 61131-3 Structured Text — Pneumatic Safety Press Controller *)
(* Safety interlock: E-stop closed & both start buttons engaged within step *)
(* Complete cycle: Clamp cylinder (-A1) extends -> Press cylinder (-A2) extends *)
(* -> 0.5 s forming dwell (TON) -> Press retracts -> Clamp retracts -> Cycle counter (CTU) *)

PROGRAM PneumaticPressST
VAR_INPUT
  E_STOP_OK : BOOL := FALSE;
  ENTRY_OK : BOOL := FALSE;
  START_PRESS : BOOL := FALSE;
  CLAMP_EXT : BOOL := FALSE;
  CLAMP_RET : BOOL := FALSE;
  PRESS_EXT : BOOL := FALSE;
  PRESS_RET : BOOL := FALSE;
END_VAR
VAR_OUTPUT
  CLAMP_EXTEND : BOOL := FALSE;
  CLAMP_RETRACT : BOOL := FALSE;
  PRESS_EXTEND : BOOL := FALSE;
  PRESS_RETRACT : BOOL := FALSE;
  RUN_LAMP : BOOL := FALSE;
  DONE_LAMP : BOOL := FALSE;
  CYCLE_COUNT : INT := 0;
  PRESS_STATE : INT := 0;
END_VAR
VAR
  DWELL_TON : TON;
  BATCH_CTU : CTU;
  SAFE_READY : BOOL := FALSE;
END_VAR

(* Safety interlock: both light curtain entry OK and emergency stop OK *)
SAFE_READY := E_STOP_OK AND ENTRY_OK;

(* Master reset on unsafe state *)
IF NOT SAFE_READY THEN
  PRESS_STATE := 0;
  CLAMP_EXTEND := FALSE;
  CLAMP_RETRACT := FALSE;
  PRESS_EXTEND := FALSE;
  PRESS_RETRACT := FALSE;
  RUN_LAMP := FALSE;
  DONE_LAMP := FALSE;
END_IF;

(* Primary press cycle state machine with TON forming dwell *)
IF SAFE_READY THEN
  CASE PRESS_STATE OF
    0: (* Idle — wait for start and both cylinders retracted *)
      CLAMP_EXTEND := FALSE;
      CLAMP_RETRACT := FALSE;
      PRESS_EXTEND := FALSE;
      PRESS_RETRACT := FALSE;
      RUN_LAMP := FALSE;
      IF START_PRESS AND CLAMP_RET AND PRESS_RET THEN
        PRESS_STATE := 1;
        CLAMP_EXTEND := TRUE;
        RUN_LAMP := TRUE;
      END_IF;

    1: (* Clamping workpiece *)
      CLAMP_EXTEND := TRUE;
      CLAMP_RETRACT := FALSE;
      PRESS_EXTEND := FALSE;
      PRESS_RETRACT := FALSE;
      RUN_LAMP := TRUE;
      IF CLAMP_EXT THEN
        PRESS_STATE := 2;
        PRESS_EXTEND := TRUE;
        CLAMP_EXTEND := FALSE;
      END_IF;

    2: (* Forming press dwell via IEC 61131-3 TON timer (500 ms) *)
      RUN_LAMP := TRUE;
      DWELL_TON(IN := TRUE, PT := T#500ms);
      IF DWELL_TON.Q THEN
        PRESS_STATE := 3;
        PRESS_EXTEND := FALSE;
        PRESS_RETRACT := TRUE;
        CLAMP_EXTEND := TRUE;
      END_IF;

    3: (* Press retracting *)
      RUN_LAMP := TRUE;
      DWELL_TON(IN := FALSE, PT := T#500ms);
      IF PRESS_RET THEN
        PRESS_STATE := 4;
        PRESS_RETRACT := FALSE;
        CLAMP_EXTEND := FALSE;
        CLAMP_RETRACT := TRUE;
      END_IF;

    4: (* Clamp retracting — cycle complete *)
      RUN_LAMP := TRUE;
      IF CLAMP_RET THEN
        PRESS_STATE := 5;
        CLAMP_RETRACT := FALSE;
        RUN_LAMP := FALSE;
        DONE_LAMP := TRUE;
      END_IF;

    5: (* Batch complete acknowledgement *)
      DONE_LAMP := TRUE;
      PRESS_STATE := 0;
  ELSE
    PRESS_STATE := 0;
    RUN_LAMP := FALSE;
  END_CASE;
END_IF;

(* Cycle counter CTU counts every completed press cycle (PV = 100) *)
BATCH_CTU(CU := DONE_LAMP, R := NOT SAFE_READY, PV := 100);
CYCLE_COUNT := BATCH_CTU.CV;
END_PROGRAM
`;

function buildPlcStAutomation(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'plc-st-automation',
    'IEC 61131-3 Structured Text PLC Controlled Pneumatic Press',
    'Integrated PLC pneumatic press station: two double-acting cylinders (clamp and press) with 5/2 bistable valves, end-position proximity sensors, safety E-stop/entry switches, and a complete Structured Text PLC program implementing safety interlock, TON forming dwell, and CTU cycle counter.',
    'PLC Structured Text Press'
  );

  // Pneumatic plant
  addComponent(ctx, 'cmp-sup', COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, '-P1', 30, 90, {
    params: { supplyPressureBar: 6, maxFlowLMin: 1200 },
  });
  addComponent(ctx, 'cmp-frl', COMPONENT_TYPE_IDS.PNEU_FRL_UNIT, '-AR1', 110, 84, {
    params: { setPressureBar: 6 },
  });

  // Clamp cylinder branch
  addComponent(ctx, 'cmp-vClamp', COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, '-V1', 215, 84, {
    description: '5/2 bistable valve for workholding clamp cylinder -A1',
    valveConfig: bistableValve5_2('-Y1', '-Y2', 900),
  });
  addComponent(ctx, 'cmp-cylClamp', COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, '-A1', 390, 76, {
    params: { boreMm: 32, rodMm: 12, strokeMm: 100, cushioning: true, magneticPiston: true },
    cylinderConfig: defaultCylinder('double', {
      boreMm: 32,
      rodMm: 12,
      strokeMm: 100,
      pistonMassKg: 0.6,
      magneticPiston: true,
      markers: [
        { label: 'CLAMP_RET_MK', startMm: 0, endMm: 6 },
        { label: 'CLAMP_EXT_MK', startMm: 94, endMm: 100 },
      ],
    }),
    description: 'Clamp cylinder -A1 (32 mm bore, 100 mm stroke)',
  });
  addComponent(ctx, 'cmp-drClamp', COMPONENT_TYPE_IDS.MECH_DISTANCE_RULE, '-DR1', 395, 138, {
    params: { maxDistanceMm: 100, unit: 'mm', label1: 'CLAMP_RET_MK', x11: 0, x12: 6, label2: 'CLAMP_EXT_MK', x21: 94, x22: 100 },
    links: { cylinderId: 'cmp-cylClamp' },
  });

  // Press cylinder branch
  addComponent(ctx, 'cmp-vPress', COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, '-V2', 215, 190, {
    description: '5/2 bistable valve for forming press cylinder -A2',
    valveConfig: bistableValve5_2('-Y3', '-Y4', 900),
  });
  addComponent(ctx, 'cmp-cylPress', COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, '-A2', 390, 182, {
    params: { boreMm: 40, rodMm: 14, strokeMm: 160, cushioning: true, magneticPiston: true },
    cylinderConfig: defaultCylinder('double', {
      boreMm: 40,
      rodMm: 14,
      strokeMm: 160,
      pistonMassKg: 0.8,
      magneticPiston: true,
      markers: [
        { label: 'PRESS_RET_MK', startMm: 0, endMm: 8 },
        { label: 'PRESS_EXT_MK', startMm: 152, endMm: 160 },
      ],
    }),
    description: 'Forming press cylinder -A2 (40 mm bore, 160 mm stroke)',
  });
  addComponent(ctx, 'cmp-drPress', COMPONENT_TYPE_IDS.MECH_DISTANCE_RULE, '-DR2', 395, 244, {
    params: { maxDistanceMm: 160, unit: 'mm', label1: 'PRESS_RET_MK', x11: 0, x12: 8, label2: 'PRESS_EXT_MK', x21: 152, x22: 160 },
    links: { cylinderId: 'cmp-cylPress' },
  });

  // Electrical control, sensors, solenoids, and PLC module
  addComponent(ctx, 'cmp-24v', COMPONENT_TYPE_IDS.ELEC_POT_24V, '-X24', 40, 345, { params: { voltageV: 24 } });
  addComponent(ctx, 'cmp-0v', COMPONENT_TYPE_IDS.ELEC_POT_0V, '-X0', 770, 345, { params: { voltageV: 0 } });

  addComponent(ctx, 'cmp-estop', COMPONENT_TYPE_IDS.ELEC_ESTOP_MUSHROOM, '-S0', 120, 340, {
    params: { latched: false },
    description: 'Emergency stop switch (E_STOP_OK)',
  });
  addComponent(ctx, 'cmp-entry', COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_DETENT, '-S1', 190, 340, {
    params: { latchedOn: true },
    description: 'Light curtain / guarded entry safety switch (ENTRY_OK)',
  });
  addComponent(ctx, 'cmp-hl-entry', COMPONENT_TYPE_IDS.ELEC_LAMP, '-H3', 190, 275, {
    params: { nominalVoltageV: 24, powerW: 1.5, color: 'green' },
    description: 'Light curtain / entry guard OK indicator lamp',
  });
  addComponent(ctx, 'cmp-sb-start', COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB, '-SF1', 260, 340, {
    description: 'Press cycle Start pushbutton',
  });

  addComponent(ctx, 'cmp-bgC0', COMPONENT_TYPE_IDS.ELEC_PROX_MAG, '-BGC0', 120, 410, {
    params: { sensingRangeMm: 6, outputType: 'PNP', markerLabel: 'CLAMP_RET_MK' },
    links: { cylinderId: 'cmp-cylClamp' },
  });
  addComponent(ctx, 'cmp-bgC1', COMPONENT_TYPE_IDS.ELEC_PROX_MAG, '-BGC1', 190, 410, {
    params: { sensingRangeMm: 6, outputType: 'PNP', markerLabel: 'CLAMP_EXT_MK' },
    links: { cylinderId: 'cmp-cylClamp' },
  });
  addComponent(ctx, 'cmp-bgP0', COMPONENT_TYPE_IDS.ELEC_PROX_MAG, '-BGP0', 260, 410, {
    params: { sensingRangeMm: 8, outputType: 'PNP', markerLabel: 'PRESS_RET_MK' },
    links: { cylinderId: 'cmp-cylPress' },
  });
  addComponent(ctx, 'cmp-bgP1', COMPONENT_TYPE_IDS.ELEC_PROX_MAG, '-BGP1', 330, 410, {
    params: { sensingRangeMm: 8, outputType: 'PNP', markerLabel: 'PRESS_EXT_MK' },
    links: { cylinderId: 'cmp-cylPress' },
  });

  // PLC Structured Text Module & I/O bridge
  addComponent(ctx, 'cmp-plc', COMPONENT_TYPE_IDS.PLC_MODULE_ST, '-PLC1', 560, 320, {
    params: { language: 'ST', scanPeriodMs: 10 },
    description: 'IEC 61131-3 Structured Text PLC processor',
  });
  addComponent(ctx, 'cmp-bridge-in', COMPONENT_TYPE_IDS.PLC_IO_BRIDGE, '-XB1', 450, 320, {
    params: { plcVariable: 'E_STOP_OK', direction: 'I' },
    description: 'Field I/O to ST variable bridge',
  });
  addComponent(ctx, 'cmp-bridge-out', COMPONENT_TYPE_IDS.PLC_IO_BRIDGE, '-XB2', 675, 310, {
    params: { plcVariable: 'CLAMP_EXTEND', direction: 'Q' },
    description: 'ST output bridge for Clamp Extend (-Y1)',
  });
  addComponent(ctx, 'cmp-bridge-y2', COMPONENT_TYPE_IDS.PLC_IO_BRIDGE, '-XB3', 440, 295, {
    params: { plcVariable: 'CLAMP_RETRACT', direction: 'Q' },
    description: 'ST output bridge for Clamp Retract (-Y2)',
  });
  addComponent(ctx, 'cmp-bridge-y3', COMPONENT_TYPE_IDS.PLC_IO_BRIDGE, '-XB4', 440, 355, {
    params: { plcVariable: 'PRESS_EXTEND', direction: 'Q' },
    description: 'ST output bridge for Press Extend (-Y3)',
  });
  addComponent(ctx, 'cmp-bridge-y4', COMPONENT_TYPE_IDS.PLC_IO_BRIDGE, '-XB5', 505, 355, {
    params: { plcVariable: 'PRESS_RETRACT', direction: 'Q' },
    description: 'ST output bridge for Press Retract (-Y4)',
  });
  addComponent(ctx, 'cmp-bridge-start', COMPONENT_TYPE_IDS.PLC_IO_BRIDGE, '-XB6', 505, 255, {
    params: { plcVariable: 'START_PRESS', direction: 'I' },
    description: 'ST input bridge for Start Press button (-SF1)',
  });

  // Output solenoids & lamps
  addComponent(ctx, 'cmp-y1', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y1', 310, 295, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-vClamp', targetLabel: '-Y1' },
  });
  addComponent(ctx, 'cmp-y2', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y2', 375, 295, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-vClamp', targetLabel: '-Y2' },
  });
  addComponent(ctx, 'cmp-y3', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y3', 310, 355, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-vPress', targetLabel: '-Y3' },
  });
  addComponent(ctx, 'cmp-y4', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y4', 375, 355, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-vPress', targetLabel: '-Y4' },
  });
  addComponent(ctx, 'cmp-hl-run', COMPONENT_TYPE_IDS.ELEC_LAMP, '-H1', 675, 385, {
    params: { nominalVoltageV: 24, powerW: 1.5, color: 'green' },
    description: 'Press cycle running lamp',
  });
  addComponent(ctx, 'cmp-hl-done', COMPONENT_TYPE_IDS.ELEC_LAMP, '-H2', 675, 435, {
    params: { nominalVoltageV: 24, powerW: 1.5, color: 'yellow' },
    description: 'Press cycle complete lamp',
  });

  // Pneumatic wires
  addWire(ctx, 'pneumatic', ['cmp-sup', '1'], ['cmp-frl', '1'], { label: 'Supply', lengthM: 0.4, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-vClamp', '1'], { label: 'AirBus', lengthM: 0.35, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-vPress', '1'], { label: 'AirBus', lengthM: 0.45, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-vClamp', '4'], ['cmp-cylClamp', '4'], { label: 'ClampA', lengthM: 0.35, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-vClamp', '2'], ['cmp-cylClamp', '2'], { label: 'ClampB', lengthM: 0.35, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-vPress', '4'], ['cmp-cylPress', '4'], { label: 'PressA', lengthM: 0.35, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-vPress', '2'], ['cmp-cylPress', '2'], { label: 'PressB', lengthM: 0.35, innerDiameterMm: 4 });

  // Electrical power & PLC signal wiring
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-estop', '11'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-estop', '12'], ['cmp-bridge-in', 'IO'], { label: 'EstopSafe', wireColor: '#dc2626' });
  addWire(ctx, 'signal', ['cmp-bridge-in', 'VAR'], ['cmp-plc', 'EN'], { label: 'E_STOP_OK', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-plc', 'OUT'], ['cmp-bridge-out', 'VAR'], { label: 'CLAMP_EXTEND', lineStyle: 'signal' });
  addWire(ctx, 'electric', ['cmp-bridge-out', 'IO'], ['cmp-y1', 'A1'], { label: 'Q_ClampExt', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-y1', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-bridge-out', 'IO'], ['cmp-hl-run', '1'], { label: 'Q_RunLamp', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-hl-run', '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-bridge-out', 'IO'], ['cmp-hl-done', '1'], { label: 'Q_DoneLamp', wireColor: '#f59e0b' });
  addWire(ctx, 'electric', ['cmp-hl-done', '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  // Sensors & buttons to PLC input bridges and PLC output bridges driving Y2..Y4
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-entry', '1'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-entry', '2'], ['cmp-hl-entry', '1'], { label: 'EntryOKBus', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-hl-entry', '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-entry', '2'], ['cmp-sb-start', '1'], { label: 'EntryPermit', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-sb-start', '2'], ['cmp-bridge-start', 'IO'], { label: 'StartSignal', wireColor: '#16a34a' });
  addWire(ctx, 'signal', ['cmp-bridge-start', 'VAR'], ['cmp-plc', 'EN'], { label: 'START_PRESS', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-plc', 'OUT'], ['cmp-bridge-y2', 'VAR'], { label: 'CLAMP_RETRACT', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-plc', 'OUT'], ['cmp-bridge-y3', 'VAR'], { label: 'PRESS_EXTEND', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-plc', 'OUT'], ['cmp-bridge-y4', 'VAR'], { label: 'PRESS_RETRACT', lineStyle: 'signal' });
  addWire(ctx, 'electric', ['cmp-bridge-y2', 'IO'], ['cmp-y2', 'A1'], { label: 'Q_ClampRet', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-y2', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-bridge-y3', 'IO'], ['cmp-y3', 'A1'], { label: 'Q_PressExt', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-y3', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-bridge-y4', 'IO'], ['cmp-y4', 'A1'], { label: 'Q_PressRet', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-y4', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  for (const bgId of ['cmp-bgC0', 'cmp-bgC1', 'cmp-bgP0', 'cmp-bgP1']) {
    addWire(ctx, 'electric', ['cmp-24v', 'L+'], [bgId, '1'], { label: 'L+24V', wireColor: '#dc2626' });
    addWire(ctx, 'electric', [bgId, '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  }
  addWire(ctx, 'electric', ['cmp-bgC0', '3'], ['cmp-0v', 'L-'], { label: 'SensorGND', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-bgC1', '3'], ['cmp-0v', 'L-'], { label: 'SensorGND', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-bgP0', '3'], ['cmp-0v', 'L-'], { label: 'SensorGND', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-bgP1', '3'], ['cmp-0v', 'L-'], { label: 'SensorGND', wireColor: '#2563eb' });

  // Attach complete ST PLC program
  const ioMapping: PlcIoBinding[] = [
    { plcVar: 'E_STOP_OK', direction: 'I', label: '-XB1' },
    { plcVar: 'ENTRY_OK', direction: 'I', label: '-S1' },
    { plcVar: 'START_PRESS', direction: 'I', label: '-SF1' },
    { plcVar: 'CLAMP_EXT', direction: 'I', label: 'CLAMP_EXT_MK' },
    { plcVar: 'CLAMP_RET', direction: 'I', label: 'CLAMP_RET_MK' },
    { plcVar: 'PRESS_EXT', direction: 'I', label: 'PRESS_EXT_MK' },
    { plcVar: 'PRESS_RET', direction: 'I', label: 'PRESS_RET_MK' },
    { plcVar: 'CLAMP_EXTEND', direction: 'Q', label: '-Y1' },
    { plcVar: 'CLAMP_RETRACT', direction: 'Q', label: '-Y2' },
    { plcVar: 'PRESS_EXTEND', direction: 'Q', label: '-Y3' },
    { plcVar: 'PRESS_RETRACT', direction: 'Q', label: '-Y4' },
    { plcVar: 'RUN_LAMP', direction: 'Q', label: '-H1' },
    { plcVar: 'DONE_LAMP', direction: 'Q', label: '-H2' },
  ];
  const stProgram: PlcProgram = {
    id: 'plc-press-st',
    name: 'PneumaticPressST',
    language: 'ST',
    enabled: true,
    sourceText: PRESS_ST_SOURCE,
    ioMapping,
  };
  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  ctx.project.pages[0]!.plcPrograms.push(stProgram);

  return ctx.project;
}

// ============================================================================
// 14. plc-ladder-conveyor: IEC 61131-3 Ladder Diagram Seal-In & Batch Timer
// ============================================================================
function buildPlcLadderConveyor(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'plc-ladder-conveyor',
    'IEC 61131-3 Ladder Diagram Seal-In & Batch Timer',
    'Conveyor handling line controlled by an IEC 61131-3 Ladder Diagram program: Start/Stop seal-in rung driving a 5/2 solenoid valve and conveyor DC motor, motorized batch timer TON, batch completion CTU counter, and status indicator lamps.',
    'PLC Ladder Conveyor Control'
  );

  // Pneumatic ejector/stopper on conveyor
  addComponent(ctx, 'cmp-sup', COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, '-P1', 30, 95, {
    params: { supplyPressureBar: 6, maxFlowLMin: 1200 },
  });
  addComponent(ctx, 'cmp-frl', COMPONENT_TYPE_IDS.PNEU_FRL_UNIT, '-AR1', 110, 88, {
    params: { setPressureBar: 6 },
  });
  addComponent(ctx, 'cmp-v52', COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, '-V1', 230, 90, {
    description: '5/2 single-solenoid spring-return conveyor diverter valve',
    valveConfig: solenoidSpringValve5_2('-Y1', 900),
  });
  addComponent(ctx, 'cmp-cyl', COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, '-A1', 400, 92, {
    params: { boreMm: 32, rodMm: 12, strokeMm: 100, cushioning: true },
    cylinderConfig: defaultCylinder('double', { boreMm: 32, rodMm: 12, strokeMm: 100, pistonMassKg: 0.5 }),
    description: 'Conveyor pusher/stopper double-acting cylinder',
  });

  // Electrical conveyor drive & PLC LD module
  addComponent(ctx, 'cmp-24v', COMPONENT_TYPE_IDS.ELEC_POT_24V, '-X24', 40, 240, { params: { voltageV: 24 } });
  addComponent(ctx, 'cmp-0v', COMPONENT_TYPE_IDS.ELEC_POT_0V, '-X0', 780, 240, { params: { voltageV: 0 } });
  addComponent(ctx, 'cmp-sb-stop', COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_PB, '-SF0', 120, 235, {
    description: 'Conveyor Stop pushbutton',
  });
  addComponent(ctx, 'cmp-sb-start', COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB, '-SF1', 190, 235, {
    description: 'Conveyor Start pushbutton',
  });
  addComponent(ctx, 'cmp-plc-ld', COMPONENT_TYPE_IDS.PLC_MODULE_LD, '-PLC1', 535, 225, {
    params: { language: 'LD', scanPeriodMs: 10 },
    description: 'IEC 61131-3 Ladder Diagram PLC processor',
  });
  addComponent(ctx, 'cmp-q-y1', COMPONENT_TYPE_IDS.PLC_IO_BRIDGE, '-XQ1', 310, 225, {
    params: { plcVariable: 'SOLENOID_Y1', direction: 'Q' },
  });
  addComponent(ctx, 'cmp-q-m1', COMPONENT_TYPE_IDS.PLC_IO_BRIDGE, '-XQ2', 420, 225, {
    params: { plcVariable: 'MOTOR_RUN', direction: 'Q' },
  });
  addComponent(ctx, 'cmp-q-h1', COMPONENT_TYPE_IDS.PLC_IO_BRIDGE, '-XQ3', 660, 225, {
    params: { plcVariable: 'RUN_LAMP', direction: 'Q' },
  });
  addComponent(ctx, 'cmp-q-h2', COMPONENT_TYPE_IDS.PLC_IO_BRIDGE, '-XQ4', 725, 225, {
    params: { plcVariable: 'BATCH_LAMP', direction: 'Q' },
  });
  addComponent(ctx, 'cmp-y1', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y1', 310, 295, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-v52', targetLabel: '-Y1' },
    description: 'Diverter valve solenoid coil',
  });
  addComponent(ctx, 'cmp-motor', COMPONENT_TYPE_IDS.ELEC_DC_MOTOR, '-M1', 420, 295, {
    params: { nominalVoltageV: 24, armatureResistanceOhm: 4.0, ktNmPerA: 0.07, keVPerRadS: 0.07, inertiaKgM2: 0.0005 },
    description: '24 V DC conveyor belt drive motor',
  });
  addComponent(ctx, 'cmp-hl-run', COMPONENT_TYPE_IDS.ELEC_LAMP, '-H1', 660, 295, {
    params: { nominalVoltageV: 24, powerW: 1.5, color: 'green' },
    description: 'Conveyor running indicator lamp',
  });
  addComponent(ctx, 'cmp-hl-batch', COMPONENT_TYPE_IDS.ELEC_LAMP, '-H2', 725, 295, {
    params: { nominalVoltageV: 24, powerW: 1.5, color: 'yellow' },
    description: 'Batch complete lamp',
  });

  // Pneumatic wires
  addWire(ctx, 'pneumatic', ['cmp-sup', '1'], ['cmp-frl', '1'], { label: 'Supply', lengthM: 0.4, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-v52', '1'], { label: 'AirIn', lengthM: 0.4, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-v52', '4'], ['cmp-cyl', '4'], { label: 'PushA', lengthM: 0.35, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-v52', '2'], ['cmp-cyl', '2'], { label: 'PushB', lengthM: 0.35, innerDiameterMm: 4 });

  // Electrical wires
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-sb-stop', '1'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-sb-stop', '2'], ['cmp-sb-start', '1'], { label: 'StopBus', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-sb-start', '2'], ['cmp-plc-ld', 'EN'], { label: 'StartCmd', wireColor: '#111827' });
  addWire(ctx, 'signal', ['cmp-plc-ld', 'OUT'], ['cmp-q-y1', 'VAR'], { label: 'PLC_Q_Y1', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-plc-ld', 'OUT'], ['cmp-q-m1', 'VAR'], { label: 'PLC_Q_M1', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-plc-ld', 'OUT'], ['cmp-q-h1', 'VAR'], { label: 'PLC_Q_Run', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-plc-ld', 'OUT'], ['cmp-q-h2', 'VAR'], { label: 'PLC_Q_Batch', lineStyle: 'signal' });
  addWire(ctx, 'electric', ['cmp-q-y1', 'IO'], ['cmp-y1', 'A1'], { label: 'Q_Y1', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-y1', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-q-m1', 'IO'], ['cmp-motor', '+'], { label: 'Q_M1', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-motor', '-'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-q-h1', 'IO'], ['cmp-hl-run', '1'], { label: 'Q_Run', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-hl-run', '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-q-h2', 'IO'], ['cmp-hl-batch', '1'], { label: 'Q_Batch', wireColor: '#f59e0b' });
  addWire(ctx, 'electric', ['cmp-hl-batch', '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  // Real IEC 61131-3 Ladder Rungs
  const ladderRungs: LadderRung[] = [
    {
      id: 'rung-1-seal-in',
      comment: 'Rung 1: Seal-in relay rung (START OR CONVEYOR_RUN) AND STOP_PB(NC fail-safe) -> CONVEYOR_RUN',
      branches: [
        [
          { id: 'r1-stop', kind: 'NO', variable: 'STOP_PB' },
          { id: 'r1-start', kind: 'NO', variable: 'START_PB' },
        ],
        [
          { id: 'r1-stop-2', kind: 'NO', variable: 'STOP_PB' },
          { id: 'r1-seal', kind: 'NO', variable: 'CONVEYOR_RUN' },
        ],
      ],
      outputs: [{ id: 'r1-coil', kind: 'COIL', variable: 'CONVEYOR_RUN' }],
    },
    {
      id: 'rung-2-diverter-valve',
      comment: 'Rung 2: Conveyor running drives pneumatic diverter solenoid valve Y1',
      branches: [[{ id: 'r2-run', kind: 'NO', variable: 'CONVEYOR_RUN' }]],
      outputs: [{ id: 'r2-coil-y1', kind: 'COIL', variable: 'SOLENOID_Y1' }],
    },
    {
      id: 'rung-3-dc-motor',
      comment: 'Rung 3: Conveyor running energizes DC drive motor M1',
      branches: [[{ id: 'r3-run', kind: 'NO', variable: 'CONVEYOR_RUN' }]],
      outputs: [
        { id: 'r3-coil-motor', kind: 'COIL', variable: 'MOTOR_RUN' },
        { id: 'r3-coil-lamp', kind: 'COIL', variable: 'RUN_LAMP' },
      ],
    },
    {
      id: 'rung-4-batch-ton',
      comment: 'Rung 4: On-delay timer TON (2000 ms) monitors continuous conveyor run before batch cut',
      branches: [[{ id: 'r4-run', kind: 'NO', variable: 'CONVEYOR_RUN' }]],
      outputs: [{ id: 'r4-ton', kind: 'TON', variable: 'BATCH_TIMEOUT', presetMs: 2000 }],
    },
    {
      id: 'rung-5-batch-counter',
      comment: 'Rung 5: CTU batch counter increments on timer pulse with preset 5 items and completion lamp',
      branches: [[{ id: 'r5-pulse', kind: 'NO', variable: 'BATCH_TIMEOUT' }]],
      outputs: [
        { id: 'r5-ctu', kind: 'CTU', variable: 'BATCH_COMPLETE', presetCount: 5 },
        { id: 'r5-lamp', kind: 'COIL', variable: 'BATCH_LAMP' },
      ],
    },
  ];

  const ioMapping: PlcIoBinding[] = [
    { plcVar: 'START_PB', direction: 'I', label: '-SF1' },
    { plcVar: 'STOP_PB', direction: 'I', label: '-SF0' },
    { plcVar: 'SOLENOID_Y1', direction: 'Q', label: '-Y1' },
    { plcVar: 'MOTOR_RUN', direction: 'Q', label: '-M1' },
    { plcVar: 'RUN_LAMP', direction: 'Q', label: '-H1' },
    { plcVar: 'BATCH_LAMP', direction: 'Q', label: '-H2' },
  ];

  const ldProgram: PlcProgram = {
    id: 'plc-conveyor-ld',
    name: 'ConveyorBatchLD',
    language: 'LD',
    enabled: true,
    ladderRungs,
    ioMapping,
  };
  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  ctx.project.pages[0]!.plcPrograms.push(ldProgram);

  return ctx.project;
}

// ============================================================================
// 15. fault-diagnosis-pneu: Troubleshooting Lab — Hidden Fault Diagnosis Circuit
// ============================================================================
function buildFaultDiagnosisPneu(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'fault-diagnosis-pneu',
    'Troubleshooting Lab — Hidden Fault Diagnosis Circuit',
    'Student fault-finding laboratory: a working electro-pneumatic cylinder circuit pre-configured with two realistic concealed faults — a burned-out solenoid coil (coil_burnout) on -Y1 and a clogged throttle-check valve (clogged) on -FCV1 — for systematic diagnostic training.',
    'Hidden Fault Diagnosis Lab',
    { enableFaults: true }
  );

  // Pneumatic circuit
  addComponent(ctx, 'cmp-sup', COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, '-P1', 30, 110, {
    params: { supplyPressureBar: 6, maxFlowLMin: 1200 },
  });
  addComponent(ctx, 'cmp-frl', COMPONENT_TYPE_IDS.PNEU_FRL_UNIT, '-AR1', 115, 104, {
    params: { setPressureBar: 6 },
  });
  addComponent(ctx, 'cmp-pg-sys', COMPONENT_TYPE_IDS.PNEU_MANOMETER, '-PG1', 130, 190, {
    params: { rangeMaxBar: 10 },
    description: 'Air supply line manometer (verify 6 bar upstream)',
  });
  addComponent(ctx, 'cmp-v52', COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, '-V1', 245, 106, {
    description: '5/2 solenoid spring-return directional valve',
    valveConfig: solenoidSpringValve5_2('-Y1', 900),
  });
  addComponent(ctx, 'cmp-fcv1', COMPONENT_TYPE_IDS.PNEU_THROTTLE_CHECK, '-FCV1', 375, 92, {
    params: { openingPercent: 50, nominalFlowLMin: 450, meterMode: 'out' },
    description: 'One-way flow control valve (suspect clogged orifice)',
  });
  addComponent(ctx, 'cmp-pg-a', COMPONENT_TYPE_IDS.PNEU_MANOMETER, '-PG2', 385, 165, {
    params: { rangeMaxBar: 10 },
    description: 'Cylinder chamber A pressure gauge',
  });
  addComponent(ctx, 'cmp-fcv2', COMPONENT_TYPE_IDS.PNEU_THROTTLE_CHECK, '-FCV2', 375, 205, {
    params: { openingPercent: 50, nominalFlowLMin: 450, meterMode: 'out' },
    description: 'Retraction flow control valve',
  });
  addComponent(ctx, 'cmp-cyl', COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, '-A1', 500, 112, {
    params: { boreMm: 40, rodMm: 14, strokeMm: 160, cushioning: true },
    cylinderConfig: defaultCylinder('double', { boreMm: 40, rodMm: 14, strokeMm: 160, pistonMassKg: 0.8 }),
    description: 'Diagnostic double-acting test cylinder',
  });

  // Electrical control circuit
  addComponent(ctx, 'cmp-24v', COMPONENT_TYPE_IDS.ELEC_POT_24V, '-X24', 60, 280, { params: { voltageV: 24 } });
  addComponent(ctx, 'cmp-0v', COMPONENT_TYPE_IDS.ELEC_POT_0V, '-X0', 720, 280, { params: { voltageV: 0 } });
  addComponent(ctx, 'cmp-sb-start', COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB, '-SF1', 190, 280, {
    description: 'Test cycle pushbutton',
  });
  addComponent(ctx, 'cmp-vm', COMPONENT_TYPE_IDS.ELEC_VOLTMETER, '-PV1', 310, 335, {
    params: { inputResistanceOhm: 1000000, rangeMaxV: 30 },
    description: 'Solenoid terminal voltage test meter',
  });
  addComponent(ctx, 'cmp-y1', COMPONENT_TYPE_IDS.ELEC_SOLENOID, '-Y1', 420, 275, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 120 },
    links: { targetValveId: 'cmp-v52', targetLabel: '-V1' },
    description: 'Solenoid coil (subject to hidden coil_burnout fault)',
  });
  addComponent(ctx, 'cmp-hl', COMPONENT_TYPE_IDS.ELEC_LAMP, '-H1', 560, 275, {
    params: { nominalVoltageV: 24, powerW: 1.5, color: 'green' },
    description: 'Test circuit energized lamp',
  });

  // Pneumatic wires
  addWire(ctx, 'pneumatic', ['cmp-sup', '1'], ['cmp-frl', '1'], { label: 'Supply', lengthM: 0.4, innerDiameterMm: 6 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-pg-sys', '1'], { label: 'SupplyTap', lengthM: 0.4, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-frl', '2'], ['cmp-v52', '1'], { label: 'AirIn', lengthM: 0.4, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-v52', '4'], ['cmp-fcv1', '1'], { label: 'LineA', lengthM: 0.35, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-fcv1', '2'], ['cmp-cyl', '4'], { label: 'ExtendLine', lengthM: 0.35, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-fcv1', '2'], ['cmp-pg-a', '1'], { label: 'ChamberATap', lengthM: 0.3, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-v52', '2'], ['cmp-fcv2', '1'], { label: 'LineB', lengthM: 0.35, innerDiameterMm: 4 });
  addWire(ctx, 'pneumatic', ['cmp-fcv2', '2'], ['cmp-cyl', '2'], { label: 'RetractLine', lengthM: 0.35, innerDiameterMm: 4 });

  // Electrical wires
  addWire(ctx, 'electric', ['cmp-24v', 'L+'], ['cmp-sb-start', '1'], { label: 'L+24V', wireColor: '#dc2626' });
  addWire(ctx, 'electric', ['cmp-sb-start', '2'], ['cmp-y1', 'A1'], { label: 'SolDrive', wireColor: '#111827' });
  addWire(ctx, 'electric', ['cmp-y1', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-sb-start', '2'], ['cmp-hl', '1'], { label: 'TestInd', wireColor: '#16a34a' });
  addWire(ctx, 'electric', ['cmp-hl', '2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-vm', '+'], ['cmp-y1', 'A1'], { label: 'Sense+', wireColor: '#7c3aed' });
  addWire(ctx, 'electric', ['cmp-vm', '-'], ['cmp-y1', 'A2'], { label: 'Sense-', wireColor: '#7c3aed' });

  // Two realistic hidden faults for student troubleshooting
  const faults: FaultInjection[] = [
    {
      id: 'fault-sol-burnout',
      componentId: 'cmp-y1',
      faultType: 'coil_burnout',
      severity: 1.0,
      active: true,
      hidden: true,
      repaired: false,
      description: 'Hidden fault: Solenoid coil -Y1 has an open/burned-out winding preventing valve -V1 switching.',
    },
    {
      id: 'fault-fcv-clogged',
      componentId: 'cmp-fcv1',
      faultType: 'clogged',
      severity: 0.92,
      active: true,
      hidden: true,
      repaired: false,
      description: 'Hidden fault: Throttle-check valve -FCV1 orifice is 92% clogged causing severe extension slowdown/stall.',
    },
  ];
  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  ctx.project.pages[0]!.faults.push(...faults);

  return ctx.project;
}

// ============================================================================
// 16. hyd-proportional-vel: Proportional Hydraulic Velocity Control
// ============================================================================
function buildHydProportionalVel(): FluidForgeProject {
  const ctx = createCircuitBuilder(
    'hyd-proportional-vel',
    'Proportional Hydraulic Velocity Control with Variable Pump & Accumulator',
    'High-response electro-hydraulic proportional velocity drive: a pressure-compensated variable-displacement pump with bladder accumulator supplies a 4/3 proportional directional valve via a pressure-compensated flow control valve, driving a double-acting hydraulic cylinder with PID velocity loop and pressure gauges.',
    'Proportional Hydraulic Drive',
    { fluidType: 'iso_vg32' }
  );

  // Hydraulic power unit: variable pump, tank, relief valve, accumulator, filter
  addComponent(ctx, 'cmp-tank', COMPONENT_TYPE_IDS.HYD_TANK, '-T1', 40, 240, {
    params: { volumeL: 80, levelPercent: 80, oilTempC: 42 },
  });
  addComponent(ctx, 'cmp-pump', COMPONENT_TYPE_IDS.HYD_PUMP_VARIABLE, '-P1', 155, 165, {
    params: { displacementCm3Rev: 45, speedRpm: 1450, controlMode: 'pressure_comp', compensatorPressureBar: 140, swashRatio: 1 },
    description: 'Pressure-compensated variable-displacement pump',
  });
  addComponent(ctx, 'cmp-relief', COMPONENT_TYPE_IDS.HYD_PRESSURE_RELIEF, '-SRV1', 150, 68, {
    params: { setPressureBar: 120, maxFlowLMin: 100 },
    description: 'System safety relief valve set at 120 bar',
  });
  addComponent(ctx, 'cmp-acc', COMPONENT_TYPE_IDS.HYD_ACCUMULATOR, '-AC1', 255, 62, {
    params: { volumeL: 10, prechargeBar: 80, maxPressureBar: 200 },
    description: 'Bladder accumulator for transient flow smoothing',
  });
  addComponent(ctx, 'cmp-pg-sys', COMPONENT_TYPE_IDS.HYD_MANOMETER, '-PG1', 160, 120, {
    params: { rangeMaxBar: 250 },
    description: 'Main supply pressure gauge',
  });
  addComponent(ctx, 'cmp-filter', COMPONENT_TYPE_IDS.HYD_FILTER, '-F1', 280, 215, {
    params: { ratingMicron: 10, bypassPressureBar: 3.5, pressureDropBar: 0.5 },
    description: 'Return line filter',
  });

  // Flow control & 4/3 proportional directional valve
  addComponent(ctx, 'cmp-fcc', COMPONENT_TYPE_IDS.HYD_FLOW_CONTROL_COMP, '-FCV1', 280, 115, {
    params: { targetFlowLMin: 18, nominalFlowLMin: 45 },
    description: 'Pressure-compensated 2-way flow control valve (constant velocity)',
  });
  addComponent(ctx, 'cmp-vprop', COMPONENT_TYPE_IDS.HYD_VALVE_PROP_4_3, '-V1', 395, 112, {
    params: { nominalFlowLMin: 65, bandwidthHz: 45 },
    description: '4/3 proportional hydraulic directional valve',
  });
  addComponent(ctx, 'cmp-cyl', COMPONENT_TYPE_IDS.HYD_CYL_DOUBLE, '-A1', 545, 114, {
    params: { boreMm: 63, rodMm: 36, strokeMm: 300, loadMassKg: 300, cushioning: true },
    cylinderConfig: defaultCylinder('double', {
      boreMm: 63,
      rodMm: 36,
      strokeMm: 300,
      pistonMassKg: 300,
      externalLoadN: 2500,
      staticFrictionN: 120,
      dynamicFrictionN: 80,
      viscousDampingNsPerM: 2500,
    }),
    description: 'Controlled hydraulic ram lifting 2.5 kN payload',
  });
  addComponent(ctx, 'cmp-pg-load', COMPONENT_TYPE_IDS.HYD_MANOMETER, '-PG2', 550, 210, {
    params: { rangeMaxBar: 250 },
    description: 'Cylinder bore pressure gauge',
  });

  // Closed-loop electrical & proportional solenoid control
  addComponent(ctx, 'cmp-0v', COMPONENT_TYPE_IDS.ELEC_POT_0V, '-X0', 760, 340, { params: { voltageV: 0 } });
  addComponent(ctx, 'cmp-sp', COMPONENT_TYPE_IDS.ELEC_DC_SOURCE, '-G1', 140, 345, {
    params: { voltageV: 6.0 },
    description: 'Position/velocity command setpoint source (6.0 V = 180 mm)',
  });
  addComponent(ctx, 'cmp-pid', COMPONENT_TYPE_IDS.ELEC_PID_CONTROLLER, '-TC1', 290, 345, {
    params: { setPoint: 80, kp: 2.0, ki: 0.6, kd: 0.03, outMin: -10, outMax: 10 },
    description: 'PID closed-loop hydraulic controller',
  });
  addComponent(ctx, 'cmp-pt', COMPONENT_TYPE_IDS.ELEC_POS_TRANSMITTER, '-PT1', 445, 265, {
    params: { strokeMm: 300, outputVoltageMaxV: 10 },
    links: { cylinderId: 'cmp-cyl' },
    description: 'Linear position transmitter for closed-loop feedback',
  });
  addComponent(ctx, 'cmp-sol', COMPONENT_TYPE_IDS.ELEC_SOLENOID_PROP, '-Y1', 445, 365, {
    params: { nominalVoltageV: 24, coilResistanceOhm: 48, maxCurrentA: 1.5 },
    links: { targetValveId: 'cmp-vprop', targetLabel: '-V1' },
    description: 'Proportional solenoid coil actuating -V1',
  });
  addComponent(ctx, 'cmp-os', COMPONENT_TYPE_IDS.ELEC_OSCILLOSCOPE_PROBE, '-OS1', 600, 345, {
    description: 'Oscilloscope channel: proportional spool drive command',
  });

  // Hydraulic wires
  addWire(ctx, 'hydraulic', ['cmp-tank', '2'], ['cmp-pump', '2'], { label: 'Suction', lengthM: 0.5, innerDiameterMm: 14 });
  addWire(ctx, 'hydraulic', ['cmp-pump', '3'], ['cmp-tank', '1'], { label: 'PumpDrain', lengthM: 0.4, innerDiameterMm: 8 });
  addWire(ctx, 'hydraulic', ['cmp-pump', '1'], ['cmp-relief', '1'], { label: 'P-Main', lengthM: 0.4, innerDiameterMm: 12 });
  addWire(ctx, 'hydraulic', ['cmp-relief', '2'], ['cmp-tank', '1'], { label: 'ReliefReturn', lengthM: 0.45, innerDiameterMm: 12 });
  addWire(ctx, 'hydraulic', ['cmp-pump', '1'], ['cmp-acc', '1'], { label: 'AccPort', lengthM: 0.35, innerDiameterMm: 10 });
  addWire(ctx, 'hydraulic', ['cmp-pump', '1'], ['cmp-pg-sys', '1'], { label: 'SysGauge', lengthM: 0.25, innerDiameterMm: 6 });
  addWire(ctx, 'hydraulic', ['cmp-pump', '1'], ['cmp-fcc', '1'], { label: 'P-Press', lengthM: 0.4, innerDiameterMm: 10 });
  addWire(ctx, 'hydraulic', ['cmp-fcc', '2'], ['cmp-vprop', '1'], { label: 'P-Regulated', lengthM: 0.35, innerDiameterMm: 10 });
  addWire(ctx, 'hydraulic', ['cmp-vprop', '3'], ['cmp-filter', '1'], { label: 'T-Return', lengthM: 0.4, innerDiameterMm: 10 });
  addWire(ctx, 'hydraulic', ['cmp-filter', '2'], ['cmp-tank', '1'], { label: 'FilteredReturn', lengthM: 0.35, innerDiameterMm: 10 });
  addWire(ctx, 'hydraulic', ['cmp-vprop', '4'], ['cmp-cyl', '4'], { label: 'LineA', lengthM: 0.4, innerDiameterMm: 10 });
  addWire(ctx, 'hydraulic', ['cmp-vprop', '4'], ['cmp-pg-load', '1'], { label: 'LoadGauge', lengthM: 0.3, innerDiameterMm: 6 });
  addWire(ctx, 'hydraulic', ['cmp-vprop', '2'], ['cmp-cyl', '2'], { label: 'LineB', lengthM: 0.4, innerDiameterMm: 10 });

  // Electrical & signal closed-loop wires
  addWire(ctx, 'signal', ['cmp-sp', '+'], ['cmp-pid', 'SP'], { label: 'VelSP', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-pt', 'OUT'], ['cmp-pid', 'PV'], { label: 'PosFB', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-pid', 'OUT'], ['cmp-sol', 'A1'], { label: 'SpoolCmd', lineStyle: 'signal' });
  addWire(ctx, 'signal', ['cmp-pid', 'OUT'], ['cmp-os', 'SIG'], { label: 'ProbeCmd', lineStyle: 'signal' });
  addWire(ctx, 'electric', ['cmp-sp', '-'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-pt', 'GND'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });
  addWire(ctx, 'electric', ['cmp-sol', 'A2'], ['cmp-0v', 'L-'], { label: '0V', wireColor: '#2563eb' });

  ctx.project.pages[0]!.drawingFrame = fitDrawingFrameToContent(ctx.project.pages[0]!);
  return ctx.project;
}

export const PLC_FAULTS_EXAMPLES: readonly ExampleEntry[] = [
  {
    id: 'plc-st-automation',
    title: 'IEC 61131-3 Structured Text PLC Controlled Pneumatic Press',
    domain: 'plc',
    difficulty: 'advanced',
    description: 'Dual-cylinder pneumatic press with 5/2 valves, proximity sensors, ST PLC module, safety interlock, TON dwell timer, and CTU cycle counter.',
    tags: ['plc', 'structured-text', 'pneumatics', 'TON', 'CTU'],
    build: buildPlcStAutomation,
  },
  {
    id: 'plc-ladder-conveyor',
    title: 'IEC 61131-3 Ladder Diagram Seal-In & Batch Timer',
    domain: 'plc',
    difficulty: 'intermediate',
    description: 'IEC 61131-3 Ladder Diagram program with seal-in rung, TON timer, CTU batch counter, solenoid diverter valve, DC motor, and indicator lamps.',
    tags: ['plc', 'ladder', 'conveyor', 'seal-in', 'TON'],
    build: buildPlcLadderConveyor,
  },
  {
    id: 'fault-diagnosis-pneu',
    title: 'Troubleshooting Lab — Hidden Fault Diagnosis Circuit',
    domain: 'pneumatic',
    difficulty: 'advanced',
    description: 'Electro-pneumatic training circuit pre-configured with two hidden faults: solenoid coil_burnout and throttle-check clogged.',
    tags: ['pneumatic', 'fault-diagnosis', 'troubleshooting', 'signal'],
    build: buildFaultDiagnosisPneu,
  },
  {
    id: 'hyd-proportional-vel',
    title: 'Proportional Hydraulic Velocity Control with Variable Pump & Accumulator',
    domain: 'hydraulic',
    difficulty: 'advanced',
    description: 'Variable-displacement pump, bladder accumulator, pressure-compensated flow control, 4/3 proportional valve, and PID velocity control.',
    tags: ['hydraulics', 'proportional', 'accumulator', 'variable-pump', 'PID'],
    build: buildHydProportionalVel,
  },
];
