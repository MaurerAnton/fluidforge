// SPDX-License-Identifier: AGPL-3.0-only
// Canonical component typeId registry shared across core, symbols, physics, formats, examples, and UI.

export const COMPONENT_TYPE_IDS = {
  // === PNEUMATICS: Supply & Conditioning ===
  PNEU_AIR_SUPPLY: 'pneu.air_supply',
  PNEU_FRL_UNIT: 'pneu.frl_unit',
  PNEU_FRL_SIMPLIFIED: 'pneu.frl_simplified',
  PNEU_STARTUP_VALVE: 'pneu.startup_valve',
  PNEU_SILENCER: 'pneu.silencer',
  PNEU_ACCUMULATOR: 'pneu.accumulator',
  PNEU_MANIFOLD: 'pneu.manifold',
  PNEU_T_JUNCTION: 'pneu.t_junction',

  // === PNEUMATICS: Actuators ===
  PNEU_CYL_DOUBLE: 'pneu.cyl_double',
  PNEU_CYL_SINGLE: 'pneu.cyl_single',
  PNEU_CYL_RODLESS: 'pneu.cyl_rodless',
  PNEU_CYL_TANDEM: 'pneu.cyl_tandem',
  PNEU_CYL_MULTIPOS: 'pneu.cyl_multipos',
  PNEU_FLUIDIC_MUSCLE: 'pneu.fluidic_muscle',
  PNEU_ROTARY_MOTOR: 'pneu.rotary_motor',
  PNEU_SEMI_ROTARY: 'pneu.semi_rotary',

  // === PNEUMATICS: Directional Control Valves ===
  PNEU_VALVE_2_2: 'pneu.valve_2_2',
  PNEU_VALVE_3_2: 'pneu.valve_3_2',
  PNEU_VALVE_4_2: 'pneu.valve_4_2',
  PNEU_VALVE_4_3: 'pneu.valve_4_3',
  PNEU_VALVE_5_2: 'pneu.valve_5_2',
  PNEU_VALVE_5_3: 'pneu.valve_5_3',
  PNEU_VALVE_PROP_5_3: 'pneu.valve_prop_5_3',

  // === PNEUMATICS: Flow, Shut-off, Pressure & Logic Valves ===
  PNEU_THROTTLE: 'pneu.throttle',
  PNEU_THROTTLE_CHECK: 'pneu.throttle_check',
  PNEU_CHECK_VALVE: 'pneu.check_valve',
  PNEU_PILOT_CHECK: 'pneu.pilot_check',
  PNEU_SHUTTLE_OR: 'pneu.shuttle_or',
  PNEU_TWO_PRESSURE_AND: 'pneu.two_pressure_and',
  PNEU_QUICK_EXHAUST: 'pneu.quick_exhaust',
  PNEU_PRESSURE_REGULATOR: 'pneu.pressure_regulator',
  PNEU_PRESSURE_RELIEF: 'pneu.pressure_relief',
  PNEU_PRESSURE_SEQUENCE: 'pneu.pressure_sequence',
  PNEU_TIME_DELAY_NC: 'pneu.time_delay_nc',
  PNEU_TIME_DELAY_NO: 'pneu.time_delay_no',
  PNEU_COUNTER: 'pneu.counter',
  PNEU_TWO_HAND_START: 'pneu.two_hand_start',
  PNEU_STEP_MODULE_TAA: 'pneu.step_module_taa',
  PNEU_STEP_MODULE_TAB: 'pneu.step_module_tab',

  // === PNEUMATICS: Vacuum ===
  PNEU_VACUUM_GENERATOR: 'pneu.vacuum_generator',
  PNEU_SUCTION_CUP: 'pneu.suction_cup',
  PNEU_VACUUM_SWITCH: 'pneu.vacuum_switch',

  // === PNEUMATICS: Sensors & Gauges ===
  PNEU_MANOMETER: 'pneu.manometer',
  PNEU_FLOWMETER: 'pneu.flowmeter',
  PNEU_PRESSURE_SENSOR: 'pneu.pressure_sensor',
  PNEU_FLOW_SENSOR: 'pneu.flow_sensor',

  // === HYDRAULICS: Supply ===
  HYD_PUMP_FIXED: 'hyd.pump_fixed',
  HYD_PUMP_VARIABLE: 'hyd.pump_variable',
  HYD_POWER_PACK: 'hyd.power_pack',
  HYD_TANK: 'hyd.tank',
  HYD_ACCUMULATOR: 'hyd.accumulator',
  HYD_FILTER: 'hyd.filter',
  HYD_COOLER: 'hyd.cooler',
  HYD_T_JUNCTION: 'hyd.t_junction',

  // === HYDRAULICS: Actuators ===
  HYD_CYL_DOUBLE: 'hyd.cyl_double',
  HYD_CYL_SINGLE: 'hyd.cyl_single',
  HYD_MOTOR: 'hyd.motor',

  // === HYDRAULICS: Valves ===
  HYD_VALVE_2_2: 'hyd.valve_2_2',
  HYD_VALVE_3_2: 'hyd.valve_3_2',
  HYD_VALVE_4_2: 'hyd.valve_4_2',
  HYD_VALVE_4_3: 'hyd.valve_4_3',
  HYD_VALVE_PROP_4_3: 'hyd.valve_prop_4_3',
  HYD_PRESSURE_RELIEF: 'hyd.pressure_relief',
  HYD_PRESSURE_REDUCING: 'hyd.pressure_reducing',
  HYD_PRESSURE_SEQUENCE: 'hyd.pressure_sequence',
  HYD_COUNTERBALANCE: 'hyd.counterbalance',
  HYD_THROTTLE: 'hyd.throttle',
  HYD_THROTTLE_CHECK: 'hyd.throttle_check',
  HYD_FLOW_CONTROL_COMP: 'hyd.flow_control_comp',
  HYD_CHECK_VALVE: 'hyd.check_valve',
  HYD_PILOT_CHECK: 'hyd.pilot_check',

  // === HYDRAULICS: Sensors & Gauges ===
  HYD_MANOMETER: 'hyd.manometer',
  HYD_FLOWMETER: 'hyd.flowmeter',
  HYD_PRESSURE_SENSOR: 'hyd.pressure_sensor',

  // === MECHANICAL ===
  MECH_DISTANCE_RULE: 'mech.distance_rule',

  // === ELECTRICS: Sources ===
  ELEC_POT_24V: 'elec.pot_24v',
  ELEC_POT_0V: 'elec.pot_0v',
  ELEC_DC_SOURCE: 'elec.dc_source',
  ELEC_AC_SOURCE: 'elec.ac_source',
  ELEC_WAVEFORM_GEN: 'elec.waveform_gen',
  ELEC_JUNCTION: 'elec.junction',

  // === ELECTRICS: Passive & Semiconductors ===
  ELEC_RESISTOR: 'elec.resistor',
  ELEC_POTENTIOMETER: 'elec.potentiometer',
  ELEC_CAPACITOR: 'elec.capacitor',
  ELEC_INDUCTOR: 'elec.inductor',
  ELEC_DIODE: 'elec.diode',
  ELEC_ZENER_DIODE: 'elec.zener_diode',
  ELEC_LED: 'elec.led',
  ELEC_FUSE: 'elec.fuse',

  // === ELECTRICS: Switches & Sensors ===
  ELEC_SWITCH_NO_PB: 'elec.switch_no_pb',
  ELEC_SWITCH_NC_PB: 'elec.switch_nc_pb',
  ELEC_SWITCH_NO_DETENT: 'elec.switch_no_detent',
  ELEC_SWITCH_NC_DETENT: 'elec.switch_nc_detent',
  ELEC_SWITCH_CO_PB: 'elec.switch_co_pb',
  ELEC_ESTOP_MUSHROOM: 'elec.estop_mushroom',
  ELEC_CONTACT_NO: 'elec.contact_no',
  ELEC_CONTACT_NC: 'elec.contact_nc',
  ELEC_CONTACT_CO: 'elec.contact_co',
  ELEC_LIMIT_NO: 'elec.limit_no',
  ELEC_LIMIT_NC: 'elec.limit_nc',
  ELEC_PROX_MAG: 'elec.prox_mag',
  ELEC_PROX_IND: 'elec.prox_ind',
  ELEC_PROX_CAP: 'elec.prox_cap',
  ELEC_PROX_OPT: 'elec.prox_opt',
  ELEC_PRESSURE_SWITCH: 'elec.pressure_switch',
  ELEC_POS_TRANSMITTER: 'elec.pos_transmitter',

  // === ELECTRICS: Relays, Coils & Actuators ===
  ELEC_RELAY: 'elec.relay',
  ELEC_RELAY_TON: 'elec.relay_ton',
  ELEC_RELAY_TOF: 'elec.relay_tof',
  ELEC_RELAY_COUNTER: 'elec.relay_counter',
  ELEC_RELAY_LATCH: 'elec.relay_latch',
  ELEC_SAFETY_RELAY: 'elec.safety_relay',
  ELEC_SOLENOID: 'elec.solenoid',
  ELEC_SOLENOID_PROP: 'elec.solenoid_prop',
  ELEC_LAMP: 'elec.lamp',
  ELEC_BLINKING_LAMP: 'elec.blinking_lamp',
  ELEC_BUZZER: 'elec.buzzer',
  ELEC_DC_MOTOR: 'elec.dc_motor',
  ELEC_AC_MOTOR: 'elec.ac_motor',

  // === ELECTRICS: Control & Measuring Instruments ===
  ELEC_PID_CONTROLLER: 'elec.pid_controller',
  ELEC_COMPARATOR: 'elec.comparator',
  ELEC_SIGNAL_CONVERTER: 'elec.signal_converter',
  ELEC_VOLTMETER: 'elec.voltmeter',
  ELEC_AMMETER: 'elec.ammeter',
  ELEC_STOPWATCH: 'elec.stopwatch',
  ELEC_OSCILLOSCOPE_PROBE: 'elec.oscilloscope_probe',

  // === DIGITAL LOGIC (IEC 60617-12 & LOGO!) ===
  DIG_HI: 'dig.hi',
  DIG_LO: 'dig.lo',
  DIG_SWITCH: 'dig.switch',
  DIG_AND: 'dig.and',
  DIG_AND_EDGE: 'dig.and_edge',
  DIG_OR: 'dig.or',
  DIG_NOT: 'dig.not',
  DIG_NAND: 'dig.nand',
  DIG_NOR: 'dig.nor',
  DIG_XOR: 'dig.xor',
  DIG_XNOR: 'dig.xnor',
  DIG_FF_SR: 'dig.ff_sr',
  DIG_FF_D: 'dig.ff_d',
  DIG_FF_JK: 'dig.ff_jk',
  DIG_IMPULSE_RELAY: 'dig.impulse_relay',
  DIG_WIPING_RELAY: 'dig.wiping_relay',
  DIG_TON: 'dig.ton',
  DIG_TOF: 'dig.tof',
  DIG_TON_RETENTIVE: 'dig.ton_retentive',
  DIG_COUNTER_UD: 'dig.counter_ud',
  DIG_CLOCK_GEN: 'dig.clock_gen',
  DIG_ASYNC_PULSE: 'dig.async_pulse',
  DIG_TIME_SWITCH: 'dig.time_switch',
  DIG_COMPARATOR: 'dig.comparator',
  DIG_SEVEN_SEG: 'dig.seven_seg',
  DIG_OUTPUT_LED: 'dig.output_led',
  DIG_ELEC_IN_BRIDGE: 'dig.elec_in_bridge',
  DIG_ELEC_OUT_BRIDGE: 'dig.elec_out_bridge',
  DIG_LOGOBOX: 'dig.logobox',

  // === GRAFCET (IEC 60848) ===
  GRAFCET_STEP: 'grafcet.step',
  GRAFCET_TRANSITION: 'grafcet.transition',
  GRAFCET_ACTION: 'grafcet.action',
  GRAFCET_SYNC_BAR: 'grafcet.sync_bar',
  GRAFCET_SUBGRAFCET: 'grafcet.subgrafcet',
  GRAFCET_PLC_8I8Q: 'grafcet.plc_8i8q',
  GRAFCET_PLC_16I16Q: 'grafcet.plc_16i16q',

  // === PLC (IEC 61131-3) ===
  PLC_MODULE_ST: 'plc.module_st',
  PLC_MODULE_LD: 'plc.module_ld',
  PLC_IO_BRIDGE: 'plc.io_bridge',
} as const;

export type ComponentTypeId = (typeof COMPONENT_TYPE_IDS)[keyof typeof COMPONENT_TYPE_IDS];
