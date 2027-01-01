// SPDX-License-Identifier: AGPL-3.0-only
// Canonical data model and shared types for FluidForge.

export type Domain =
  | 'pneumatic'
  | 'hydraulic'
  | 'electric'
  | 'digital'
  | 'grafcet'
  | 'plc'
  | 'mechanical'
  | 'annotation';

export type PortType =
  | 'pneumatic'
  | 'hydraulic'
  | 'electric'
  | 'digital'
  | 'grafcet'
  | 'mechanical'
  | 'signal';

export type PortDirection = 'in' | 'out' | 'bidir';

export type PortTerminator = 'none' | 'open' | 'plugged' | 'silencer' | 'exhaust';

export interface Point2D {
  x: number;
  y: number;
}

export interface Rect2D {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PortSpec {
  id: string;
  designation: string;
  type: PortType;
  /** Local coordinates relative to component top-left (in mm). */
  x: number;
  y: number;
  direction: PortDirection;
  defaultTerminator?: PortTerminator;
}

export type ParamType = 'number' | 'string' | 'boolean' | 'enum' | 'code';

export interface ParamSchemaField {
  key: string;
  label: string;
  type: ParamType;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ value: string | number; label: string }>;
  description?: string;
}

export type ManualActuation = 'none' | 'pushbutton' | 'lever' | 'pedal' | 'detent' | 'mushroom';
export type MechanicalActuation = 'none' | 'plunger' | 'roller' | 'idle_roller';
export type FluidActuation = 'none' | 'direct' | 'pilot';
export type ElectricActuation = 'none' | 'solenoid' | 'proportional';

export interface ValveActuationSide {
  manual: ManualActuation;
  mechanical: MechanicalActuation;
  fluid: FluidActuation;
  electric: ElectricActuation;
  springReturn: boolean;
  detent?: boolean;
  solenoidLabel?: string;
  pilotPortId?: string;
}

export type ValveCenterType = 'closed' | 'exhaust' | 'pressure' | 'tandem' | 'open' | 'float';

/** One internal port connection path inside a directional valve switching box. */
export interface ValveBoxPath {
  from: string;
  to: string;
  /** Optional arrow direction or check restriction. */
  directed?: boolean;
  throttled?: boolean;
}

export interface ValveBoxSpec {
  /** Connected port pairs when spool is in this position. */
  paths: ValveBoxPath[];
  /** Blocked/plugged ports in this switching position. */
  blocked: string[];
}

export interface ValveConfig {
  ways: 2 | 3 | 4 | 5;
  positions: 2 | 3;
  initialPosition: 0 | 1 | 2;
  centerType?: ValveCenterType;
  /** Explicit port routing per switching position (index 0 = left/rest, 1 = mid/active, 2 = right). */
  boxes: ValveBoxSpec[];
  leftActuation: ValveActuationSide;
  rightActuation: ValveActuationSide;
  proportional: boolean;
  /** Nominal pneumatic flow qNN (l/min at 6->5 bar abs) or hydraulic nominal flow (l/min at 10 bar dP). */
  nominalFlowLMin: number;
  onDelayS: number;
  offDelayS: number;
}

export type CylinderActing = 'single' | 'double' | 'rodless' | 'tandem' | 'multiposition';

export interface DistanceMarker {
  label: string;
  startMm: number;
  endMm: number;
}

export interface ForceProfilePoint {
  posMm: number;
  forceN: number;
}

export interface CylinderConfig {
  acting: CylinderActing;
  boreMm: number;
  rodMm: number;
  strokeMm: number;
  pistonMassKg: number;
  externalLoadN: number;
  inclinationDeg: number;
  staticFrictionN: number;
  dynamicFrictionN: number;
  viscousDampingNsPerM: number;
  springStiffnessNPerM: number;
  springPreloadN: number;
  springReturnSide: 'none' | 'retract' | 'extend';
  cushioningLengthMm: number;
  cushioningDamping: number;
  initialPosMm: number;
  doubleRod?: boolean;
  magneticPiston?: boolean;
  forceProfile?: ForceProfilePoint[];
  markers: DistanceMarker[];
}

export type VectorPrimitive =
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; stroke?: string; strokeWidth?: number; dash?: number[] }
  | { kind: 'polyline'; points: Point2D[]; closed?: boolean; stroke?: string; fill?: string; strokeWidth?: number; dash?: number[] }
  | { kind: 'rect'; x: number; y: number; width: number; height: number; stroke?: string; fill?: string; strokeWidth?: number; dash?: number[]; rx?: number }
  | { kind: 'circle'; cx: number; cy: number; r: number; stroke?: string; fill?: string; strokeWidth?: number; dash?: number[] }
  | { kind: 'arc'; cx: number; cy: number; r: number; startAngle: number; endAngle: number; stroke?: string; fill?: string; strokeWidth?: number }
  | { kind: 'text'; x: number; y: number; text: string; fontSize?: number; align?: 'left' | 'center' | 'right'; baseline?: 'top' | 'middle' | 'bottom'; color?: string; bold?: boolean; maxWidth?: number; halo?: boolean };

export interface EmbeddedSymbol {
  width: number;
  height: number;
  primitives: VectorPrimitive[];
  ports?: PortSpec[];
}

export type FaultType =
  | 'open_circuit'
  | 'short_circuit'
  | 'coil_burnout'
  | 'blown_fuse'
  | 'wire_break'
  | 'stuck_open'
  | 'stuck_closed'
  | 'stuck_position'
  | 'clogged'
  | 'internal_leak'
  | 'external_leak'
  | 'sensor_stuck_high'
  | 'sensor_stuck_low'
  | 'pressure_drop';

export interface ComponentSpec {
  typeId: string;
  domain: Domain;
  category: string;
  name: string;
  description: string;
  standardRef: string;
  designationPrefix: string;
  defaultWidth: number;
  defaultHeight: number;
  ports: PortSpec[];
  defaultParams: Record<string, number | string | boolean>;
  paramSchema: ParamSchemaField[];
  defaultValveConfig?: ValveConfig;
  defaultCylinderConfig?: CylinderConfig;
  supportedFaults: FaultType[];
  /** Known clean-room FluidSIM object-ref names mapped to this component. */
  fluidSimObjectRefs?: string[];
  /** Whether the user can click this component during live simulation (e.g. switch, manual override). */
  interactive?: boolean;
  /** Whether clicking toggles latch vs momentary hold. */
  momentary?: boolean;
}

export interface ComponentInstance {
  id: string;
  typeId: string;
  designation: string;
  description?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  mirrorX?: boolean;
  mirrorY?: boolean;
  layerId: string;
  groupId?: string;
  params: Record<string, number | string | boolean>;
  portTerminators?: Record<string, PortTerminator>;
  valveConfig?: ValveConfig;
  cylinderConfig?: CylinderConfig;
  /** Logical cross-component links: targetValveId, targetLabel, coilDesignation, cylinderId, subGrafcet, etc. */
  links?: Record<string, string>;
  /** Optional custom embedded vector geometry (e.g. preserved from imported .circ files). */
  customSymbol?: EmbeddedSymbol;
  userAttributes?: Record<string, string>;
  excludeFromBom?: boolean;
}

export type WireLineStyle = 'working' | 'pilot' | 'drain' | 'electric' | 'signal' | 'digital' | 'grafcet';

export interface WireEndpoint {
  componentId: string;
  portId: string;
}

export interface WireConnection {
  id: string;
  domain: PortType;
  from: WireEndpoint;
  to: WireEndpoint;
  waypoints: Point2D[];
  lineStyle?: WireLineStyle;
  label?: string;
  cableId?: string;
  wireColor?: string;
  crossSectionMm2?: number;
  /** Physical hose/pipe length in meters (fluid resistance/volume). */
  lengthM?: number;
  /** Inner hose/pipe diameter in mm. */
  innerDiameterMm?: number;
  /** Electrical wire resistance in Ohm (optional override). */
  resistanceOhm?: number;
  layerId?: string;
}

export type AnnotationKind =
  | 'line'
  | 'polyline'
  | 'rect'
  | 'circle'
  | 'ellipse'
  | 'text'
  | 'linked_text'
  | 'dimension'
  | 'junction'
  | 'potential'
  | 'terminal'
  | 'state_diagram'
  | 'functional_diagram'
  | 'parts_list_box';

export interface DrawingAnnotation {
  id: string;
  kind: AnnotationKind;
  layerId: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  x2?: number;
  y2?: number;
  r?: number;
  rx?: number;
  ry?: number;
  points?: Point2D[];
  text?: string;
  fontSize?: number;
  stroke?: string;
  fill?: string;
  strokeWidth?: number;
  dash?: number[];
  /** For linked_text or state_diagram / terminal annotations. */
  linkedComponentId?: string;
  linkedAttribute?: string;
  terminalStrip?: string;
  terminalNumber?: string;
  /** Tracked component IDs for embedded state/functional diagrams. */
  trackedComponentIds?: string[];
}

export interface DrawingLayer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  color?: string;
}

export type PaperFormat = 'A4' | 'A3' | 'A2' | 'A1' | 'A0' | 'custom';

export interface TitleBlockData {
  title: string;
  subtitle?: string;
  author: string;
  company: string;
  documentNumber: string;
  revision: string;
  date: string;
  standard: string;
}

export interface DrawingFrame {
  format: PaperFormat;
  orientation: 'landscape' | 'portrait';
  widthMm: number;
  heightMm: number;
  showBorder: boolean;
  showGridDividers: boolean;
  rows: number;
  cols: number;
  showTitleBlock: boolean;
  titleBlock: TitleBlockData;
}

export interface FaultInjection {
  id: string;
  componentId: string;
  faultType: FaultType;
  /** 0..1 fault severity (e.g. clog fraction, leakage factor, stuck position ratio). */
  severity: number;
  active: boolean;
  /** When true, fault is concealed in Fault Diagnosis student mode until diagnosed/repaired. */
  hidden: boolean;
  repaired: boolean;
  description: string;
}

export interface LadderElement {
  id: string;
  kind: 'NO' | 'NC' | 'P_TRIG' | 'N_TRIG' | 'COIL' | 'SET_COIL' | 'RESET_COIL' | 'TON' | 'TOF' | 'TP' | 'CTU' | 'CTD' | 'CMP_GT' | 'CMP_LT' | 'CMP_EQ';
  variable: string;
  presetMs?: number;
  presetCount?: number;
  compareValue?: number;
  branch?: number;
}

export interface LadderRung {
  id: string;
  comment?: string;
  /** Series/parallel input conditions; outer array = OR branches, inner array = AND series. */
  branches: LadderElement[][];
  outputs: LadderElement[];
}

export interface PlcIoBinding {
  plcVar: string;
  direction: 'I' | 'Q' | 'AI' | 'AQ';
  /** Circuit label / designation or PLC port identifier (e.g. 'SF1', '-MB1', 'I0', 'Q0'). */
  label: string;
}

export interface PlcProgram {
  id: string;
  name: string;
  language: 'ST' | 'LD';
  enabled: boolean;
  sourceText?: string;
  ladderRungs?: LadderRung[];
  ioMapping: PlcIoBinding[];
}

export interface GrafcetSettings {
  mode: 'edit' | 'view' | 'control';
  pauseOnMonitorFailure: boolean;
}

export type FluidType = 'air' | 'iso_vg32' | 'iso_vg46' | 'water_glycol';

export interface SimulationSettings {
  /** Base simulation integration time step in seconds (default 0.002). */
  timeStepS: number;
  /** Slow-motion playback divisor (1 = real-time, 2 = 0.5x, 5 = 0.2x, 10 = 0.1x). */
  slowMotionFactor: number;
  ambientPressureBar: number;
  ambientTempC: number;
  fluidType: FluidType;
  fluidBulkModulusMPa: number;
  fluidViscosityCSt: number;
  fluidDensityKgM3: number;
  gravityMS2: number;
  enableFaults: boolean;
}

export interface CircuitPage {
  id: string;
  name: string;
  pageNumber: number;
  drawingFrame: DrawingFrame;
  layers: DrawingLayer[];
  components: ComponentInstance[];
  wires: WireConnection[];
  annotations: DrawingAnnotation[];
  plcPrograms: PlcProgram[];
  faults: FaultInjection[];
}

export interface FluidForgeProject {
  schemaVersion: '1.0.0';
  id: string;
  name: string;
  description: string;
  author: string;
  createdAt: string;
  updatedAt: string;
  unitSystem: 'SI' | 'imperial';
  simulationSettings: SimulationSettings;
  grafcetSettings: GrafcetSettings;
  pages: CircuitPage[];
  activePageId: string;
}

export interface ComponentRuntimeState {
  componentId: string;
  /** Cylinder or linear actuator displacement in mm. */
  positionMm?: number;
  /** Normalized stroke 0..1. */
  strokeRatio?: number;
  /** Velocity in m/s. */
  velocityMS?: number;
  /** Net force in N. */
  forceN?: number;
  /** Chamber pressures in bar (gauge). */
  pressureABar?: number;
  pressureBBar?: number;
  /** Generic inlet/outlet pressure in bar (gauge). */
  pressureBar?: number;
  /** Vacuum pressure in bar (negative gauge, e.g. -0.85 bar). */
  vacuumBar?: number;
  /** Flow rate in l/min. */
  flowLMin?: number;
  /** Valve spool position (discrete 0|1|2 or continuous -1..1 for proportional). */
  spoolPosition?: number;
  /** Continuous proportional control signal (-1..1). */
  controlSignal?: number;
  /** Electrical measurements. */
  voltageV?: number;
  currentA?: number;
  powerW?: number;
  /** Boolean actuation / energized / active output state. */
  energized?: boolean;
  actuated?: boolean;
  manualPressed?: boolean;
  digitalOut?: boolean;
  /** Rotary actuator / motor angle (deg), speed (rpm), torque (Nm). */
  angleDeg?: number;
  rpm?: number;
  torqueNm?: number;
  /** Counter & timer state. */
  count?: number;
  timerElapsedS?: number;
  /** GRAFCET step active flag and activation duration. */
  activeStep?: boolean;
  stepTimeS?: number;
  /** Multi-pin PLC or digital I/O states. */
  pinStates?: Record<string, boolean | number>;
  /** Fault indicator when active fault affects component. */
  faultActive?: boolean;
  faultTripped?: boolean;
  /** 7-segment display value. */
  displayValue?: string;
}

export interface WireRuntimeState {
  wireId: string;
  domain: PortType;
  pressureBar?: number;
  flowLMin?: number;
  flowDirection: -1 | 0 | 1;
  voltageV?: number;
  currentA?: number;
  energized: boolean;
  digitalHigh?: boolean;
  shortCircuit?: boolean;
}

export interface GrafcetRuntimeState {
  activeSteps: string[];
  stepTimers: Record<string, number>;
  variables: Record<string, boolean | number>;
  forcingActive: Record<string, string>;
  monitoringViolations: Array<{ actionId: string; variable: string; message: string; timeS: number }>;
}

export interface PlcRuntimeState {
  variables: Record<string, boolean | number>;
  scanTimeMs: number;
  errors: string[];
}

export interface OscilloscopeSample {
  t: number;
  v: number;
}

export interface OscilloscopeChannel {
  id: string;
  componentId: string;
  property: string;
  label: string;
  unit: string;
  color: string;
  samples: OscilloscopeSample[];
}

export interface DisplacementStepPoint {
  stepIndex: number;
  timeS: number;
  values: Record<string, number>;
}

export interface SimWarning {
  severity: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  componentId?: string;
  wireId?: string;
  timeS: number;
}

export interface SimulationSnapshot {
  timeS: number;
  stepCount: number;
  running: boolean;
  paused: boolean;
  components: Record<string, ComponentRuntimeState>;
  wires: Record<string, WireRuntimeState>;
  grafcet: GrafcetRuntimeState;
  plc: PlcRuntimeState;
  oscilloscope: OscilloscopeChannel[];
  displacementSteps: DisplacementStepPoint[];
  warnings: SimWarning[];
}

export interface ErcDiagnostic {
  id: string;
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  pageId: string;
  componentId?: string;
  portId?: string;
  wireId?: string;
}

export interface BomEntry {
  position: number;
  designation: string;
  typeId: string;
  name: string;
  domain: Domain;
  category: string;
  standardRef: string;
  quantity: number;
  description: string;
  gridZone: string;
  pageNumber: number;
}

export interface TerminalEntry {
  strip: string;
  terminal: string;
  fromDesignation: string;
  fromPort: string;
  toDesignation: string;
  toPort: string;
  wireLabel: string;
  wireColor: string;
  crossSectionMm2: string;
  pageNumber: number;
}

export interface CableEntry {
  cableId: string;
  wireCount: number;
  from: string;
  to: string;
  cores: Array<{ label: string; color: string; crossSectionMm2: string }>;
}

export interface CrossReferenceEntry {
  masterId: string;
  masterDesignation: string;
  masterZone: string;
  slaveId: string;
  slaveDesignation: string;
  slaveType: string;
  contactKind: 'NO' | 'NC' | 'CO' | 'SOLENOID' | 'SENSOR' | 'LINK';
  slaveZone: string;
  pageNumber: number;
}
