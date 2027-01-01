// SPDX-License-Identifier: AGPL-3.0-only
// Clean-room FluidSIM .circ / .fsprj (fluidtools2..fluidtools8) importer.

import type {
  CircuitPage,
  ComponentInstance,
  CylinderConfig,
  DrawingAnnotation,
  EmbeddedSymbol,
  FaultInjection,
  FluidForgeProject,
  Point2D,
  PortSpec,
  PortType,
  ValveConfig,
  VectorPrimitive,
  WireConnection,
} from '../../core/src/types.ts';
import { COMPONENT_TYPE_IDS } from '../../core/src/typeIds.ts';
import {
  buildValveBoxes,
  createDefaultDrawingFrame,
  createEmptyPage,
  createEmptyProject,
  defaultCylinder,
  defaultValve,
  findComponentByFluidSimRef,
  fitDrawingFrameToContent,
  getComponentSpec,
} from '../../core/src/index.ts';
import { decodeHexLittleEndianDoubles, decodeMaybeGzipUtf8 } from './gzip.ts';
import { findChild, findChildren, parseXml, type XmlNode } from './xml.ts';

export interface CircImportOptions {
  /** Scale factor from FluidSIM canvas coordinates to FluidForge mm (default auto-fits to drawing frame). */
  coordScale?: number;
  /** Keep custom embedded vector symbols for components with unknown object-ref. */
  preserveUnknownSymbols?: boolean;
}

export interface CircImportResult {
  project: FluidForgeProject;
  warnings: string[];
  stats: {
    pagesImported: number;
    componentsImported: number;
    mappedComponents: number;
    wiresImported: number;
    annotationsImported: number;
  };
}

interface ParsedSymbolDef {
  ident: string;
  width: number;
  height: number;
  primitives: VectorPrimitive[];
  connectors: Map<string, { id: string; type: PortType; x: number; y: number; designation: string }>;
}

function numAttr(node: XmlNode | undefined, key: string, fallback = 0): number {
  if (!node) return fallback;
  const raw = node.attrs[key];
  if (raw === undefined) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function mapFluidSimConnectorType(raw?: string): PortType {
  switch ((raw ?? '').toLowerCase()) {
    case 'pneumatic':
    case 'pneu':
      return 'pneumatic';
    case 'hydraulic':
    case 'hyd':
      return 'hydraulic';
    case 'electric':
    case 'et':
    case 'electronic':
      return 'electric';
    case 'digital':
    case 'logic':
      return 'digital';
    case 'grafcet':
      return 'grafcet';
    case 'mechanical':
    case 'mech':
      return 'mechanical';
    default:
      return 'signal';
  }
}

function parseSymbolGraphics(section: XmlNode | undefined): Map<string, ParsedSymbolDef> {
  const map = new Map<string, ParsedSymbolDef>();
  if (!section) return map;

  for (const sym of findChildren(section, 'symbol')) {
    const ident = sym.attrs.ident;
    if (!ident) continue;
    const width = Math.max(1, numAttr(sym, 'width', 24));
    const height = Math.max(1, numAttr(sym, 'height', 24));
    const primitives: VectorPrimitive[] = [];
    const connectors = new Map<string, { id: string; type: PortType; x: number; y: number; designation: string }>();

    for (const layer of findChildren(sym, 'symbol-layer')) {
      const layerId = layer.attrs.ident ?? 'default';
      if (layer.attrs.visible === 'false' || layer.attrs.visible === 'False') continue;
      const refX = numAttr(layer, 'ref-x', 0);
      const refY = numAttr(layer, 'ref-y', 0);
      const sx = numAttr(layer, 'scale-x', 1);
      const sy = numAttr(layer, 'scale-y', 1);
      const tx = (x: number): number => width / 2 + (x + refX) * sx;
      const ty = (y: number): number => height / 2 + (y + refY) * sy;

      for (const item of layer.children) {
        if (item.tag === 'line') {
          const text = item.text.trim();
          if (text.length >= 64) {
            const d = decodeHexLittleEndianDoubles(text);
            if (d.length >= 4) {
              // FluidSIM stores hex <line> as [x1, x2, y1, y2]
              primitives.push({
                kind: 'line',
                x1: tx(d[0]!),
                y1: ty(d[2]!),
                x2: tx(d[1]!),
                y2: ty(d[3]!),
                strokeWidth: 0.35,
              });
            }
          } else {
            primitives.push({
              kind: 'line',
              x1: tx(numAttr(item, 'x1', 0)),
              y1: ty(numAttr(item, 'y1', 0)),
              x2: tx(numAttr(item, 'x2', 0)),
              y2: ty(numAttr(item, 'y2', 0)),
              strokeWidth: 0.35,
            });
          }
        } else if (item.tag === 'polyline' || item.tag === 'polygon') {
          const d = decodeHexLittleEndianDoubles(item.text.trim());
          const pts: Point2D[] = [];
          const count = numAttr(item, 'count', Math.floor(d.length / 2));
          if (d.length >= count * 2 && count >= 2) {
            // FluidSIM stores polylines as x0..x_{n-1} followed by y0..y_{n-1} or interleaved
            // Check pair variance heuristic or interleaved default
            for (let k = 0; k < count; k++) {
              pts.push({ x: tx(d[k * 2]!), y: ty(d[k * 2 + 1]!) });
            }
          }
          if (pts.length >= 2) {
            primitives.push({
              kind: 'polyline',
              points: pts,
              closed: item.tag === 'polygon' || item.attrs.closed === 'true',
              strokeWidth: 0.35,
            });
          }
        } else if (item.tag === 'rect') {
          primitives.push({
            kind: 'rect',
            x: tx(numAttr(item, 'x1', numAttr(item, 'x', 0))),
            y: ty(numAttr(item, 'y1', numAttr(item, 'y', 0))),
            width: Math.abs(numAttr(item, 'width', 0) * sx),
            height: Math.abs(numAttr(item, 'height', 0) * sy),
            strokeWidth: 0.35,
          });
        } else if (item.tag === 'circle') {
          primitives.push({
            kind: 'circle',
            cx: tx(numAttr(item, 'cx', 0)),
            cy: ty(numAttr(item, 'cy', 0)),
            r: Math.abs(numAttr(item, 'r', 1) * Math.max(Math.abs(sx), Math.abs(sy))),
            strokeWidth: 0.35,
          });
        } else if (item.tag === 'arc') {
          primitives.push({
            kind: 'arc',
            cx: tx(numAttr(item, 'cx', 0)),
            cy: ty(numAttr(item, 'cy', 0)),
            r: Math.abs(numAttr(item, 'r', 1)),
            startAngle: (numAttr(item, 'start-angle', 0) * Math.PI) / 180,
            endAngle: (numAttr(item, 'end-angle', 180) * Math.PI) / 180,
            strokeWidth: 0.35,
          });
        } else if (item.tag === 'text') {
          const content = item.attrs.text ?? item.text.trim();
          if (content) {
            primitives.push({
              kind: 'text',
              x: tx(numAttr(item, 'x1', 0)),
              y: ty(numAttr(item, 'y1', 0)),
              text: content,
              fontSize: Math.max(2, numAttr(item, 'height', 8) * 0.35),
            });
          }
        } else if (item.tag === 'connector') {
          const cid = item.attrs.ident ?? String(connectors.size + 1);
          const conKey = `${layerId}.${cid}`;
          connectors.set(conKey, {
            id: cid,
            type: mapFluidSimConnectorType(item.attrs.type),
            x: tx(numAttr(item, 'cx', 0)),
            y: ty(numAttr(item, 'cy', 0)),
            designation: item.attrs.designation ?? cid,
          });
        }
      }
    }

    map.set(ident, { ident, width, height, primitives, connectors });
  }
  return map;
}

function resolveFluidSimObjectRef(objectRef: string, rawParams: Record<string, string>): string | null {
  const exact = findComponentByFluidSimRef(objectRef);
  if (exact) return exact.typeId;

  const ref = objectRef.toLowerCase();
  if (ref.includes('pneu.directionalvalve.fivepins')) {
    const posCount = Number(rawParams.posNoMax ?? rawParams.numPos ?? rawParams.positions ?? 2);
    return posCount >= 3 ? COMPONENT_TYPE_IDS.PNEU_VALVE_5_3 : COMPONENT_TYPE_IDS.PNEU_VALVE_5_2;
  }
  if (ref.includes('pneu.directionalvalve.fourpins')) {
    const posCount = Number(rawParams.posNoMax ?? rawParams.numPos ?? rawParams.positions ?? 2);
    return posCount >= 3 ? COMPONENT_TYPE_IDS.PNEU_VALVE_4_3 : COMPONENT_TYPE_IDS.PNEU_VALVE_4_2;
  }
  if (ref.includes('pneu.directionalvalve.threepins')) return COMPONENT_TYPE_IDS.PNEU_VALVE_3_2;
  if (ref.includes('pneu.directionalvalve.twopins')) return COMPONENT_TYPE_IDS.PNEU_VALVE_2_2;
  if (ref.includes('pneu.proportional.mpye')) return COMPONENT_TYPE_IDS.PNEU_VALVE_PROP_5_3;
  if (ref.includes('pneu.actuator.cyl')) return COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE;
  if (ref.includes('pneu.actuator.fluidicmuscle')) return COMPONENT_TYPE_IDS.PNEU_FLUIDIC_MUSCLE;
  if (ref.includes('pneu.actuator.semirotary')) return COMPONENT_TYPE_IDS.PNEU_SEMI_ROTARY;
  if (ref.includes('pneu.actuator.motor')) return COMPONENT_TYPE_IDS.PNEU_ROTARY_MOTOR;
  if (ref.includes('pneu.supply.airsupply')) return COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY;
  if (ref.includes('pneu.supply.airserviceunit')) return COMPONENT_TYPE_IDS.PNEU_FRL_UNIT;
  if (ref.includes('pneu.supply.silencer')) return COMPONENT_TYPE_IDS.PNEU_SILENCER;
  if (ref.includes('pneu.supply.accumulator')) return COMPONENT_TYPE_IDS.PNEU_ACCUMULATOR;
  if (ref.includes('pneu.supply.manifold')) return COMPONENT_TYPE_IDS.PNEU_MANIFOLD;
  if (ref.includes('pneu.supply.startupvalve')) return COMPONENT_TYPE_IDS.PNEU_STARTUP_VALVE;
  if (ref.includes('pneu.flowvalve.throttlecheck') || ref.includes('twothrottlecheck')) return COMPONENT_TYPE_IDS.PNEU_THROTTLE_CHECK;
  if (ref.includes('pneu.flowvalve.nozzle')) return COMPONENT_TYPE_IDS.PNEU_THROTTLE;
  if (ref.includes('pneu.shutoffvalve.shuttle')) return COMPONENT_TYPE_IDS.PNEU_SHUTTLE_OR;
  if (ref.includes('pneu.shutoffvalve.twopressure')) return COMPONENT_TYPE_IDS.PNEU_TWO_PRESSURE_AND;
  if (ref.includes('pneu.shutoffvalve.quickexhaust')) return COMPONENT_TYPE_IDS.PNEU_QUICK_EXHAUST;
  if (ref.includes('pneu.shutoffvalve.checkvalvepilottoopen')) return COMPONENT_TYPE_IDS.PNEU_PILOT_CHECK;
  if (ref.includes('pneu.shutoffvalve.checkvalve')) return COMPONENT_TYPE_IDS.PNEU_CHECK_VALVE;
  if (ref.includes('pneu.shutoffvalve.pneumaticcounter')) return COMPONENT_TYPE_IDS.PNEU_COUNTER;
  if (ref.includes('pneu.shutoffvalve.timer') || ref.includes('pneu.valvegroup.timer')) return COMPONENT_TYPE_IDS.PNEU_TIME_DELAY_NC;
  if (ref.includes('pneu.pressurevalve.pressurereducing')) return COMPONENT_TYPE_IDS.PNEU_PRESSURE_REGULATOR;
  if (ref.includes('pneu.pressurevalve.pressuresequence')) return COMPONENT_TYPE_IDS.PNEU_PRESSURE_SEQUENCE;
  if (ref.includes('pneu.valvegroup.controlblockfortwohand')) return COMPONENT_TYPE_IDS.PNEU_TWO_HAND_START;
  if (ref.includes('pneu.valvegroup.taa')) return COMPONENT_TYPE_IDS.PNEU_STEP_MODULE_TAA;
  if (ref.includes('pneu.valvegroup.tab')) return COMPONENT_TYPE_IDS.PNEU_STEP_MODULE_TAB;
  if (ref.includes('pneu.vacuum.vacuumgenerator') || ref.includes('pneu.vacuum.vacuumefficiencyvalve')) return COMPONENT_TYPE_IDS.PNEU_VACUUM_GENERATOR;
  if (ref.includes('pneu.vacuum.vacuumsuctioncup')) return COMPONENT_TYPE_IDS.PNEU_SUCTION_CUP;
  if (ref.includes('pneu.vacuum.vacuumswitch')) return COMPONENT_TYPE_IDS.PNEU_VACUUM_SWITCH;
  if (ref.includes('pneu.sensor.manometer')) return COMPONENT_TYPE_IDS.PNEU_MANOMETER;
  if (ref.includes('pneu.sensor.flowmeter')) return COMPONENT_TYPE_IDS.PNEU_FLOWMETER;
  if (ref.includes('pneu.sensor.flowsensor')) return COMPONENT_TYPE_IDS.PNEU_FLOW_SENSOR;
  if (ref.includes('pneu.sensor.pressuresensor') || ref.includes('pneu.proportional.pressuresensor')) return COMPONENT_TYPE_IDS.PNEU_PRESSURE_SENSOR;
  if (ref.includes('pneu.sensor.pressureswitch')) return COMPONENT_TYPE_IDS.ELEC_PRESSURE_SWITCH;
  if (ref.includes('pneu.interface.multipin')) return COMPONENT_TYPE_IDS.PNEU_T_JUNCTION;

  if (ref.includes('hyd.supply.simpleflowsource')) return COMPONENT_TYPE_IDS.HYD_PUMP_FIXED;
  if (ref.includes('hyd.supply.tank')) return COMPONENT_TYPE_IDS.HYD_TANK;
  if (ref.includes('hyd.actuator.cyl')) return COMPONENT_TYPE_IDS.HYD_CYL_DOUBLE;
  if (ref.includes('hyd.directionalvalve.fourpins')) return COMPONENT_TYPE_IDS.HYD_VALVE_4_3;
  if (ref.includes('hyd.directionalvalve.twopins')) return COMPONENT_TYPE_IDS.HYD_VALVE_2_2;
  if (ref.includes('hyd.flowvalve.throttlecheck')) return COMPONENT_TYPE_IDS.HYD_THROTTLE_CHECK;
  if (ref.includes('hyd.interface.multipin')) return COMPONENT_TYPE_IDS.HYD_T_JUNCTION;

  if (ref.includes('mech.fs3.distancerule')) return COMPONENT_TYPE_IDS.MECH_DISTANCE_RULE;

  if (ref.includes('et.source.pot24v')) return COMPONENT_TYPE_IDS.ELEC_POT_24V;
  if (ref.includes('et.source.pot0v')) return COMPONENT_TYPE_IDS.ELEC_POT_0V;
  if (ref.includes('et.source.waveformgenerator')) return COMPONENT_TYPE_IDS.ELEC_WAVEFORM_GEN;
  if (ref.includes('et.interface.multipin')) return COMPONENT_TYPE_IDS.ELEC_JUNCTION;
  if (ref.includes('et.plc.grafcetplc_16i16q')) return COMPONENT_TYPE_IDS.GRAFCET_PLC_16I16Q;
  if (ref.includes('et.plc.grafcetplc_8i8q') || ref.includes('et.plc.grafcetio')) return COMPONENT_TYPE_IDS.GRAFCET_PLC_8I8Q;
  if (ref.includes('et.relay.valvesolenoid')) return COMPONENT_TYPE_IDS.ELEC_SOLENOID;
  if (ref.includes('et.relay.valvecontsolenoid')) return COMPONENT_TYPE_IDS.ELEC_SOLENOID_PROP;
  if (ref.includes('et.relay.relaydelayon')) return COMPONENT_TYPE_IDS.ELEC_RELAY_TON;
  if (ref.includes('et.relay.relaydelayoff')) return COMPONENT_TYPE_IDS.ELEC_RELAY_TOF;
  if (ref.includes('et.relay.relaycounter')) return COMPONENT_TYPE_IDS.ELEC_RELAY_COUNTER;
  if (ref.includes('et.relay.relay')) return COMPONENT_TYPE_IDS.ELEC_RELAY;
  if (ref.includes('et.switch.mushroomhead')) return COMPONENT_TYPE_IDS.ELEC_ESTOP_MUSHROOM;
  if (ref.includes('et.switch.makeswitchmanualdetent')) return COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_DETENT;
  if (ref.includes('et.switch.breakswitchmanualdetent')) return COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_DETENT;
  if (ref.includes('et.switch.makeswitchmanual')) return COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB;
  if (ref.includes('et.switch.breakswitchmanual')) return COMPONENT_TYPE_IDS.ELEC_SWITCH_NC_PB;
  if (ref.includes('et.switch.makeswitch') || ref.includes('et.switch.makecontact')) return COMPONENT_TYPE_IDS.ELEC_CONTACT_NO;
  if (ref.includes('et.switch.breakswitch') || ref.includes('et.switch.breakcontact')) return COMPONENT_TYPE_IDS.ELEC_CONTACT_NC;
  if (ref.includes('et.switch.changeoverswitch')) return COMPONENT_TYPE_IDS.ELEC_CONTACT_CO;
  if (ref.includes('et.switch.proximityswitch_mag')) return COMPONENT_TYPE_IDS.ELEC_PROX_MAG;
  if (ref.includes('et.switch.proximityswitch_ind')) return COMPONENT_TYPE_IDS.ELEC_PROX_IND;
  if (ref.includes('et.switch.proximityswitch_cap')) return COMPONENT_TYPE_IDS.ELEC_PROX_CAP;
  if (ref.includes('et.switch.proximityswitch_opt')) return COMPONENT_TYPE_IDS.ELEC_PROX_OPT;
  if (ref.includes('et.switch.pressureswitch')) return COMPONENT_TYPE_IDS.ELEC_PRESSURE_SWITCH;
  if (ref.includes('et.switch.safetyrelay')) return COMPONENT_TYPE_IDS.ELEC_SAFETY_RELAY;
  if (ref.includes('et.switch.signalconverter')) return COMPONENT_TYPE_IDS.ELEC_SIGNAL_CONVERTER;
  if (ref.includes('et.actuator.dcmotor')) return COMPONENT_TYPE_IDS.ELEC_DC_MOTOR;
  if (ref.includes('et.sensor.blinkingindicator')) return COMPONENT_TYPE_IDS.ELEC_BLINKING_LAMP;
  if (ref.includes('et.sensor.universallamp') || ref.includes('et.sensor.indicatorlight')) return COMPONENT_TYPE_IDS.ELEC_LAMP;
  if (ref.includes('et.sensor.voltmeter')) return COMPONENT_TYPE_IDS.ELEC_VOLTMETER;
  if (ref.includes('et.sensor.amperemeter')) return COMPONENT_TYPE_IDS.ELEC_AMMETER;
  if (ref.includes('et.sensor.stopwatch')) return COMPONENT_TYPE_IDS.ELEC_STOPWATCH;
  if (ref.includes('et.sensor.positiontransmitter') || ref.includes('et.sensor.positionsensor')) return COMPONENT_TYPE_IDS.ELEC_POS_TRANSMITTER;
  if (ref.includes('et.sensor.pressuresensor')) return COMPONENT_TYPE_IDS.PNEU_PRESSURE_SENSOR;
  if (ref.includes('et.sensor.flowsensor')) return COMPONENT_TYPE_IDS.PNEU_FLOW_SENSOR;
  if (ref.includes('et.controller.controllerpid')) return COMPONENT_TYPE_IDS.ELEC_PID_CONTROLLER;
  if (ref.includes('et.controller.controllers') || ref.includes('et.controller.comparator')) return COMPONENT_TYPE_IDS.ELEC_COMPARATOR;
  if (ref.includes('et.io.ddein') || ref.includes('et.io.ddeout')) return COMPONENT_TYPE_IDS.PLC_IO_BRIDGE;

  if (ref.includes('digital.logo.andthreeinputswithramp')) return COMPONENT_TYPE_IDS.DIG_AND_EDGE;
  if (ref.includes('digital.logo.and')) return COMPONENT_TYPE_IDS.DIG_AND;
  if (ref.includes('digital.logo.nand')) return COMPONENT_TYPE_IDS.DIG_NAND;
  if (ref.includes('digital.logo.nor')) return COMPONENT_TYPE_IDS.DIG_NOR;
  if (ref.includes('digital.logo.or')) return COMPONENT_TYPE_IDS.DIG_OR;
  if (ref.includes('digital.logo.xor')) return COMPONENT_TYPE_IDS.DIG_XOR;
  if (ref.includes('digital.logo.bufferd')) return COMPONENT_TYPE_IDS.DIG_FF_D;
  if (ref.includes('digital.logo.not')) return COMPONENT_TYPE_IDS.DIG_NOT;
  if (ref.includes('digital.logo.hi')) return COMPONENT_TYPE_IDS.DIG_HI;
  if (ref.includes('digital.logo.lo')) return COMPONENT_TYPE_IDS.DIG_LO;
  if (ref.includes('digital.logo.switchondelay')) return COMPONENT_TYPE_IDS.DIG_TON;
  if (ref.includes('digital.logo.switchoffdelay')) return COMPONENT_TYPE_IDS.DIG_TOF;
  if (ref.includes('digital.logo.switchsaveondelay')) return COMPONENT_TYPE_IDS.DIG_TON_RETENTIVE;
  if (ref.includes('digital.logo.switch')) return COMPONENT_TYPE_IDS.DIG_SWITCH;
  if (ref.includes('digital.logo.forandbackcounter')) return COMPONENT_TYPE_IDS.DIG_COUNTER_UD;
  if (ref.includes('digital.logo.selfmaintainingrelay')) return COMPONENT_TYPE_IDS.DIG_FF_SR;
  if (ref.includes('digital.logo.impulserelay')) return COMPONENT_TYPE_IDS.DIG_IMPULSE_RELAY;
  if (ref.includes('digital.logo.wipingrelay')) return COMPONENT_TYPE_IDS.DIG_WIPING_RELAY;
  if (ref.includes('digital.logo.asynchronousimpulsegenerator')) return COMPONENT_TYPE_IDS.DIG_ASYNC_PULSE;
  if (ref.includes('digital.logo.impulsegenerator')) return COMPONENT_TYPE_IDS.DIG_CLOCK_GEN;
  if (ref.includes('digital.logo.timeswitch')) return COMPONENT_TYPE_IDS.DIG_TIME_SWITCH;
  if (ref.includes('digital.logo.outputq')) return COMPONENT_TYPE_IDS.DIG_OUTPUT_LED;
  if (ref.includes('digital.logo.logobox')) return COMPONENT_TYPE_IDS.DIG_LOGOBOX;
  if (ref.includes('digital.multipin')) return COMPONENT_TYPE_IDS.DIG_AND;

  if (ref.includes('grafcet.step')) return COMPONENT_TYPE_IDS.GRAFCET_STEP;
  if (ref.includes('grafcet.transition')) return COMPONENT_TYPE_IDS.GRAFCET_TRANSITION;
  if (ref.includes('grafcet.action')) return COMPONENT_TYPE_IDS.GRAFCET_ACTION;
  if (ref.includes('grafcet.syncrule')) return COMPONENT_TYPE_IDS.GRAFCET_SYNC_BAR;
  if (ref.includes('grafcet.subgrafcet')) return COMPONENT_TYPE_IDS.GRAFCET_SUBGRAFCET;
  if (ref.includes('grafcet.multipin')) return COMPONENT_TYPE_IDS.GRAFCET_SYNC_BAR;

  return null;
}

function mapPortId(typeId: string, fsConIdentRaw: string, specPorts: readonly PortSpec[]): string {
  const fsConIdent = fsConIdentRaw.includes('.') ? fsConIdentRaw.slice(fsConIdentRaw.lastIndexOf('.') + 1) : fsConIdentRaw;
  // Exact id match
  const exact = specPorts.find((p) => p.id === fsConIdent || p.designation === fsConIdent);
  if (exact) return exact.id;

  // Common FluidSIM letter-to-ISO port aliases (A,B,C,D,E -> 1,2,3,4,5 or A1,A2)
  const upper = fsConIdent.toUpperCase();
  if (typeId.startsWith('pneu.valve_') || typeId.startsWith('hyd.valve_')) {
    const cNum = /^C(\d+)$/.exec(upper);
    if (cNum && specPorts.some((p) => p.id === cNum[1])) return cNum[1]!;
    const letterMap: Record<string, string> = { A: '1', B: '2', C: '3', D: '4', E: '5', P: '1', T: '3', Y: '12', Z: '14' };
    const mapped = letterMap[upper];
    if (mapped && specPorts.some((p) => p.id === mapped)) return mapped;
  }
  if (typeId.startsWith('pneu.cyl_') || typeId.startsWith('hyd.cyl_')) {
    if (upper === 'A' || upper === '1') return specPorts[0]?.id ?? 'A';
    if (upper === 'B' || upper === '2') return specPorts[1]?.id ?? specPorts[0]?.id ?? 'B';
  }
  if (typeId.startsWith('elec.')) {
    if (upper === 'A' || upper === '1') return specPorts[0]?.id ?? fsConIdent;
    if (upper === 'B' || upper === '2') return specPorts[1]?.id ?? specPorts[0]?.id ?? fsConIdent;
    if (upper === 'C' || upper === '3') return specPorts[2]?.id ?? specPorts[0]?.id ?? fsConIdent;
  }
  if (typeId.startsWith('grafcet.')) {
    if (upper.includes('_A')) {
      return specPorts.find((p) => p.id.toLowerCase().includes('act'))?.id ?? 'ACT';
    }
    if (upper.includes('IN')) return specPorts.find((p) => p.id.toLowerCase().includes('in'))?.id ?? specPorts[0]?.id ?? fsConIdent;
    if (upper.includes('OUT')) return specPorts.find((p) => p.id.toLowerCase().includes('out'))?.id ?? specPorts[1]?.id ?? fsConIdent;
    if (upper.includes('S1') || upper.includes('S2') || upper.includes('S3') || upper.includes('S4')) {
      return specPorts.find((p) => p.id.toLowerCase().includes('link') || p.id.toLowerCase().includes('act'))?.id ?? specPorts[0]?.id ?? fsConIdent;
    }
  }
  // Fallback by index for single letter A..P
  if (/^[A-P]$/.test(upper)) {
    const idx = upper.charCodeAt(0) - 65;
    if (specPorts[idx]) return specPorts[idx]!.id;
  }
  return specPorts[0]?.id ?? fsConIdent;
}

function importSingleCircRoot(
  root: XmlNode,
  pageNumber: number,
  options: CircImportOptions,
  warnings: string[]
): { page: CircuitPage; mappedCount: number } {
  const propsSec = findChild(root, 'section', { type: 'properties' });
  const symSec = findChild(root, 'section', { type: 'symbol-graphics' });
  const objSec = findChild(root, 'section', { type: 'circuit-objects' });
  const faultSec = findChild(root, 'section', { type: 'failure-models' });

  const pageName = propsSec?.attrs.name || `Page ${pageNumber}`;
  const drawSizeNode = propsSec ? findChild(propsSec, 'drawing-size') : undefined;
  const page = createEmptyPage({ name: pageName, pageNumber });

  const rawWidth = numAttr(drawSizeNode, 'width', 297);
  const rawHeight = numAttr(drawSizeNode, 'height', 210);
  const unit = (drawSizeNode?.attrs.unit ?? 'mm').toLowerCase();
  const unitFactor = unit === 'cm' ? 10 : unit === 'in' ? 25.4 : 1;

  // FluidSIM internal coordinates are typically 2..6x larger than mm; auto-compute scale cleanly
  const symbols = parseSymbolGraphics(symSec);
  const rawComponents: Array<{ node: XmlNode; groupId?: string; isTerminal?: boolean }> = [];
  const collectComponents = (parent: XmlNode, groupId?: string): void => {
    for (const ch of parent.children) {
      if (ch.tag === 'component') {
        rawComponents.push({ node: ch, groupId });
      } else if (ch.tag === 'terminal') {
        rawComponents.push({ node: ch, groupId, isTerminal: true });
      } else if (ch.tag === 'group') {
        collectComponents(ch, ch.attrs.ident ?? `grp_${rawComponents.length}`);
      } else if (ch.tag === 'macro' && ch.attrs['is-table'] !== 'true') {
        collectComponents(ch, ch.attrs.ident ?? `mac_${rawComponents.length}`);
      }
    }
  };
  if (objSec) collectComponents(objSec);

  let maxRawX = 0;
  let maxRawY = 0;
  for (const { node } of rawComponents) {
    const sx = Math.max(0.1, Math.abs(numAttr(node, 'scale-x', 1)));
    const sy = Math.max(0.1, Math.abs(numAttr(node, 'scale-y', 1)));
    maxRawX = Math.max(maxRawX, numAttr(node, 'x1', 0) + numAttr(node, 'width', 0) * sx);
    maxRawY = Math.max(maxRawY, numAttr(node, 'y1', 0) + numAttr(node, 'height', 0) * sy);
  }

  const targetW = Math.max(297, rawWidth * unitFactor);
  const targetH = Math.max(210, rawHeight * unitFactor);
  const autoScale =
    options.coordScale ??
    (maxRawX > targetW * 1.15 || maxRawY > targetH * 1.15
      ? Math.min((targetW - 20) / Math.max(1, maxRawX), (targetH - 20) / Math.max(1, maxRawY))
      : 0.5);
  const scale = Math.max(0.05, Math.min(2, autoScale));

  page.drawingFrame = createDefaultDrawingFrame({
    format: targetW > 350 ? 'A3' : 'A4',
    orientation: targetW >= targetH ? 'landscape' : 'portrait',
    widthMm: Math.round(Math.max(targetW, maxRawX * scale + 24)),
    heightMm: Math.round(Math.max(targetH, maxRawY * scale + 24)),
    titleBlock: {
      ...page.drawingFrame.titleBlock,
      title: pageName,
    },
  });

  const idToComp = new Map<string, ComponentInstance>();
  let mappedCount = 0;

  for (const { node, groupId, isTerminal } of rawComponents) {
    const ident = node.attrs.ident ?? `comp_${page.components.length + 1}`;
    const objectRef = node.attrs['object-ref'] ?? '';
    const rawParams: Record<string, string> = {};
    for (const child of node.children) {
      if ((child.tag === 'const' || child.tag === 'parameter' || child.tag === 'state') && child.attrs.ident) {
        rawParams[child.attrs.ident] = child.attrs.value ?? '';
      }
    }

    const dki = findChild(node, 'dki-data');
    const designation =
      (dki ? findChild(dki, 'designation')?.attrs.value : undefined) ||
      rawParams.name ||
      ident;
    const description = (dki ? findChild(dki, 'description')?.attrs.value : undefined) || objectRef;

    const symRef = node.attrs['symbol-ref'];
    const parsedSym = symRef ? symbols.get(symRef) : undefined;
    // Detect FluidSIM T-junction / connector nodes that have no object-ref
    const isJunctionNode = !objectRef && parsedSym && parsedSym.connectors.size > 0;
    const isPneumaticJunction =
      isJunctionNode && Array.from(parsedSym.connectors.values()).some((c) => c.type === 'pneumatic');
    const isHydraulicJunction =
      isJunctionNode && Array.from(parsedSym.connectors.values()).some((c) => c.type === 'hydraulic');

    const resolvedType = isTerminal
      ? COMPONENT_TYPE_IDS.ELEC_JUNCTION
      : isPneumaticJunction
        ? COMPONENT_TYPE_IDS.PNEU_T_JUNCTION
        : isHydraulicJunction
          ? COMPONENT_TYPE_IDS.HYD_T_JUNCTION
          : isJunctionNode
            ? COMPONENT_TYPE_IDS.ELEC_JUNCTION
            : resolveFluidSimObjectRef(objectRef, rawParams);
    const typeId = resolvedType ?? COMPONENT_TYPE_IDS.ELEC_JUNCTION;
    if (resolvedType || !objectRef) {
      mappedCount++;
    } else if (objectRef) {
      warnings.push(`Unmapped FluidSIM object-ref "${objectRef}" on ${ident}; preserved embedded symbol geometry.`);
    }

    if (isTerminal) {
      const termData = findChild(node, 'terminal-data');
      const strip = (termData ? findChild(termData, 'terminal-strip')?.attrs.value : undefined) ?? 'X1';
      const termNo = (termData ? findChild(termData, 'description')?.attrs.value : undefined) ?? designation;
      page.annotations.push({
        id: `term_${ident}`,
        kind: 'terminal',
        layerId: 'layer-default',
        x: numAttr(node, 'x1', 0) * scale,
        y: numAttr(node, 'y1', 0) * scale,
        linkedComponentId: ident,
        terminalStrip: strip,
        terminalNumber: termNo,
      });
    }

    const spec = getComponentSpec(typeId);
    const baseX = numAttr(node, 'x1', 0);
    const baseY = numAttr(node, 'y1', 0);
    const baseW = numAttr(node, 'width', spec ? spec.defaultWidth / scale : 24);
    const baseH = numAttr(node, 'height', spec ? spec.defaultHeight / scale : 24);
    const sx = Math.max(0.1, Math.abs(numAttr(node, 'scale-x', 1)));
    const sy = Math.max(0.1, Math.abs(numAttr(node, 'scale-y', 1)));
    const rawW = baseW * sx;
    const rawH = baseH * sy;
    // FluidSIM scales components around their center (x1 + baseW/2, y1 + baseH/2)
    const actualRawX = baseX + (baseW - rawW) / 2;
    const actualRawY = baseY + (baseH - rawH) / 2;
    const x = actualRawX * scale;
    const y = actualRawY * scale;
    const width = Math.max(4, rawW * scale);
    const height = Math.max(4, rawH * scale);

    // Parse links from <connector><link-props ...><target value="..." comp-ref="..."/></link-props>
    const links: Record<string, string> = {};
    for (const conNode of findChildren(node, 'connector')) {
      const lp = findChild(conNode, 'link-props');
      if (lp) {
        const tgt = findChild(lp, 'target');
        const targetVal = lp.attrs.target || tgt?.attrs.value;
        const compRef = lp.attrs['comp-ref'] || tgt?.attrs['comp-ref'];
        if (targetVal) links.targetLabel = targetVal;
        if (compRef) links.targetComponentId = compRef;
      }
    }

    // Build typed params
    const params: Record<string, number | string | boolean> = { ...(spec?.defaultParams ?? {}) };
    for (const [k, v] of Object.entries(rawParams)) {
      if (v === 'True' || v === 'true') params[k] = true;
      else if (v === 'False' || v === 'false') params[k] = false;
      else if (v !== '' && !Number.isNaN(Number(v))) params[k] = Number(v);
      else params[k] = v;
    }

    // Semantic unit conversions (MPa -> bar, etc.)
    if (typeof params.pNom === 'number') params.pressureBar = params.pNom * 10;
    if (typeof params.p0_r === 'number') params.setPressureBar = params.p0_r * 10;
    if (typeof params.qNom === 'number') params.maxFlowLMin = params.qNom;
    if (typeof params.R === 'number') params.resistanceOhm = params.R;
    if (typeof params.vMin === 'number') params.vMin = params.vMin;
    if (typeof params.onDelayTime === 'number') params.onDelayS = params.onDelayTime / 1000;
    if (typeof params.offDelayTime === 'number') params.offDelayS = params.offDelayTime / 1000;

    // GRAFCET FluidSIM flags & step number normalization
    if (typeId === COMPONENT_TYPE_IDS.GRAFCET_STEP) {
      const flagsStr = String(params.flags ?? '').toLowerCase();
      if (/\binitial\b/.test(flagsStr)) params.isInitial = true;
      if (params.name !== undefined && !Number.isNaN(Number(params.name))) {
        params.stepNumber = Number(params.name);
      }
    }
    if (typeId === COMPONENT_TYPE_IDS.GRAFCET_ACTION && params.actionCode === '// action statement') {
      params.actionCode = '';
    }

    // Cylinder configuration mapping
    let cylinderConfig: CylinderConfig | undefined = spec?.defaultCylinderConfig ? structuredClone(spec.defaultCylinderConfig) : undefined;
    if (cylinderConfig) {
      if (typeof params.d_piston === 'number') cylinderConfig.boreMm = params.d_piston;
      if (typeof params.d_rod === 'number') cylinderConfig.rodMm = params.d_rod;
      if (typeof params.stroke === 'number') cylinderConfig.strokeMm = params.stroke;
      if (typeof params.m === 'number') cylinderConfig.pistonMassKg = params.m;
    }

    // Valve configuration mapping
    let valveConfig: ValveConfig | undefined = spec?.defaultValveConfig ? structuredClone(spec.defaultValveConfig) : undefined;
    if (valveConfig) {
      if (typeof params.qNN === 'number') valveConfig.nominalFlowLMin = params.qNN;
      if (typeof params.onDelay === 'number') valveConfig.onDelayS = params.onDelay;
      if (typeof params.offDelay === 'number') valveConfig.offDelayS = params.offDelay;
      if (typeId === COMPONENT_TYPE_IDS.PNEU_VALVE_5_3 || typeId === COMPONENT_TYPE_IDS.HYD_VALVE_4_3) {
        valveConfig = defaultValve(valveConfig.ways, 3, 'closed', {
          nominalFlowLMin: valveConfig.nominalFlowLMin,
          leftSolenoid: true,
          rightSolenoid: true,
        });
        valveConfig.boxes = buildValveBoxes(valveConfig.ways, 3, 'closed');
      }
      // Map FluidSIM left/right solenoid connector labels (Y1/Y2) and spring flags onto valveConfig
      if (params.springL === true) valveConfig.leftActuation.springReturn = true;
      if (params.springR === true) valveConfig.rightActuation.springReturn = true;
      for (const conNode of findChildren(node, 'connector')) {
        const cid = (conNode.attrs.ident ?? '').toUpperCase();
        const lp = findChild(conNode, 'link-props');
        const tgt = lp ? findChild(lp, 'target') : undefined;
        const target = (lp?.attrs.target || tgt?.attrs.value || '').trim();
        if (target && (cid === 'Y1' || cid === 'AEML' || conNode.attrs['con-ref']?.startsWith('AEML'))) {
          valveConfig.leftActuation.electric = 'solenoid';
          valveConfig.leftActuation.solenoidLabel = target;
        } else if (target && (cid === 'Y2' || cid === 'AEMR' || conNode.attrs['con-ref']?.startsWith('AEMR'))) {
          valveConfig.rightActuation.electric = 'solenoid';
          valveConfig.rightActuation.solenoidLabel = target;
        }
      }
    }

    // Preserve embedded symbol when unmapped or explicitly requested
    let customSymbol: EmbeddedSymbol | undefined;
    if (!resolvedType && parsedSym && options.preserveUnknownSymbols !== false) {
      const symPorts: PortSpec[] = Array.from(parsedSym.connectors.values()).map((c) => ({
        id: c.id,
        designation: c.designation,
        type: c.type,
        x: c.x * scale,
        y: c.y * scale,
        direction: 'bidir',
      }));
      customSymbol = {
        width: parsedSym.width,
        height: parsedSym.height,
        primitives: parsedSym.primitives,
        ports: symPorts.length > 0 ? symPorts : undefined,
      };
    }

    const comp: ComponentInstance = {
      id: ident,
      typeId,
      designation,
      description,
      x,
      y,
      width,
      height,
      rotation: 0,
      layerId: 'layer-default',
      groupId,
      params,
      cylinderConfig,
      valveConfig,
      links: Object.keys(links).length > 0 ? links : undefined,
      customSymbol,
      excludeFromBom: node.attrs['parts-list'] === 'false',
    };

    page.components.push(comp);
    idToComp.set(ident, comp);
  }

  // Link DistanceRule markers directly onto nearest cylinder above/below them
  for (const comp of page.components) {
    if (comp.typeId !== COMPONENT_TYPE_IDS.MECH_DISTANCE_RULE) continue;
    const markers: Array<{ label: string; startMm: number; endMm: number }> = [];
    for (let k = 1; k <= 6; k++) {
      const lbl = String(comp.params[`label${k}`] ?? '').trim();
      const s = Number(comp.params[`x${k}1`] ?? -1);
      const e = Number(comp.params[`x${k}2`] ?? -1);
      if (lbl && s >= 0 && e >= 0) {
        markers.push({ label: lbl, startMm: s, endMm: e });
      }
    }
    if (markers.length > 0) {
      let bestCyl: ComponentInstance | undefined;
      let bestDist = Infinity;
      for (const cand of page.components) {
        if (!cand.cylinderConfig) continue;
        const d = Math.hypot(cand.x - comp.x, cand.y - comp.y);
        if (d < bestDist) {
          bestDist = d;
          bestCyl = cand;
        }
      }
      if (bestCyl?.cylinderConfig) {
        bestCyl.cylinderConfig.markers.push(...markers);
        comp.links = { ...(comp.links ?? {}), cylinderId: bestCyl.id };
      }
    }
  }

  // Import <connect> wires (recursively across groups/macros too)
  if (objSec) {
    let wireIdx = 1;
    const rawConnects: XmlNode[] = [];
    const collectConnects = (parent: XmlNode): void => {
      for (const ch of parent.children) {
        if (ch.tag === 'connect') rawConnects.push(ch);
        else if (ch.tag === 'group' || ch.tag === 'macro') collectConnects(ch);
      }
    };
    collectConnects(objSec);

    const existingPairs = new Set<string>();
    const pairKey = (aId: string, aPort: string, bId: string, bPort: string): string => {
      const s1 = `${aId}:${aPort}`;
      const s2 = `${bId}:${bPort}`;
      return s1 < s2 ? `${s1}|${s2}` : `${s2}|${s1}`;
    };

    for (const con of rawConnects) {
      const c1 = con.attrs.con1 ?? '';
      const c2 = con.attrs.con2 ?? '';
      const dot1 = c1.indexOf('.');
      const dot2 = c2.indexOf('.');
      if (dot1 === -1 || dot2 === -1) continue;
      const comp1Id = c1.slice(0, dot1);
      const port1Raw = c1.slice(dot1 + 1);
      const comp2Id = c2.slice(0, dot2);
      const port2Raw = c2.slice(dot2 + 1);

      const comp1 = idToComp.get(comp1Id);
      const comp2 = idToComp.get(comp2Id);
      if (!comp1 || !comp2) continue;

      const spec1 = getComponentSpec(comp1.typeId);
      const spec2 = getComponentSpec(comp2.typeId);
      const ports1 = comp1.customSymbol?.ports ?? spec1?.ports ?? [];
      const ports2 = comp2.customSymbol?.ports ?? spec2?.ports ?? [];

      const port1Id = mapPortId(comp1.typeId, port1Raw, ports1);
      const port2Id = mapPortId(comp2.typeId, port2Raw, ports2);
      const p1Spec = ports1.find((p) => p.id === port1Id);
      const domain: PortType = p1Spec?.type ?? (comp1.typeId.startsWith('grafcet.') ? 'grafcet' : 'signal');

      existingPairs.add(pairKey(comp1Id, port1Id, comp2Id, port2Id));
      const wire: WireConnection = {
        id: con.attrs.ident || `w_imp_${wireIdx++}`,
        domain,
        from: { componentId: comp1Id, portId: port1Id },
        to: { componentId: comp2Id, portId: port2Id },
        waypoints: [],
        lineStyle:
          domain === 'pneumatic' || domain === 'hydraulic'
            ? 'working'
            : domain === 'electric'
              ? 'electric'
              : domain === 'grafcet'
                ? 'grafcet'
                : 'signal',
      };
      page.wires.push(wire);
    }

    // Synthesize implicit zero-length port-to-port abutment wires (FluidSIM connects directly touching connectors without <connect>)
    interface WorldPin {
      compId: string;
      portId: string;
      domain: PortType;
      wx: number;
      wy: number;
    }
    const worldPins: WorldPin[] = [];
    for (const { node } of rawComponents) {
      const compId = node.attrs.ident;
      if (!compId) continue;
      const comp = idToComp.get(compId);
      if (!comp) continue;
      const symRef = node.attrs['symbol-ref'];
      const parsedSym = symRef ? symbols.get(symRef) : undefined;
      if (!parsedSym || parsedSym.connectors.size === 0) continue;

      const baseX = numAttr(node, 'x1', 0);
      const baseY = numAttr(node, 'y1', 0);
      const baseW = numAttr(node, 'width', parsedSym.width);
      const baseH = numAttr(node, 'height', parsedSym.height);
      const sx = numAttr(node, 'scale-x', 1);
      const sy = numAttr(node, 'scale-y', 1);
      const rotDeg = ((numAttr(node, 'rotate', 0) % 360) + 360) % 360;
      const rad = (rotDeg * Math.PI) / 180;
      const cosR = Math.cos(rad);
      const sinR = Math.sin(rad);
      const cx = baseX + baseW / 2;
      const cy = baseY + baseH / 2;

      const spec = getComponentSpec(comp.typeId);
      const specPorts = comp.customSymbol?.ports ?? spec?.ports ?? [];

      const conNodes = findChildren(node, 'connector');
      const entries: Array<{ ident: string; conRef: string }> =
        conNodes.length > 0
          ? conNodes.map((cn) => ({ ident: cn.attrs.ident ?? '', conRef: cn.attrs['con-ref'] ?? '' }))
          : Array.from(parsedSym.connectors.keys()).map((k) => ({ ident: k, conRef: k }));

      for (const entry of entries) {
        const symCon = parsedSym.connectors.get(entry.conRef) ?? parsedSym.connectors.get(entry.ident);
        if (!symCon) continue;
        const lx = (symCon.x - parsedSym.width / 2) * sx;
        const ly = (symCon.y - parsedSym.height / 2) * sy;
        const wx = cx + lx * cosR - ly * sinR;
        const wy = cy + lx * sinR + ly * cosR;
        const mappedPort = mapPortId(comp.typeId, symCon.designation || entry.ident || symCon.id, specPorts);
        const pSpec = specPorts.find((p) => p.id === mappedPort);
        const domain: PortType = pSpec?.type ?? symCon.type;
        worldPins.push({ compId, portId: mappedPort, domain, wx, wy });
      }
    }

    const ABUT_TOL = 2.0;
    for (let i = 0; i < worldPins.length; i++) {
      const a = worldPins[i]!;
      for (let j = i + 1; j < worldPins.length; j++) {
        const b = worldPins[j]!;
        if (a.compId === b.compId) continue;
        if (a.domain !== b.domain) continue;
        if (Math.abs(a.wx - b.wx) > ABUT_TOL || Math.abs(a.wy - b.wy) > ABUT_TOL) continue;
        if (Math.hypot(a.wx - b.wx, a.wy - b.wy) > ABUT_TOL) continue;
        const pk = pairKey(a.compId, a.portId, b.compId, b.portId);
        if (existingPairs.has(pk)) continue;
        existingPairs.add(pk);
        page.wires.push({
          id: `w_abut_${wireIdx++}`,
          domain: a.domain,
          from: { componentId: a.compId, portId: a.portId },
          to: { componentId: b.compId, portId: b.portId },
          waypoints: [],
          lineStyle:
            a.domain === 'pneumatic' || a.domain === 'hydraulic'
              ? 'working'
              : a.domain === 'electric'
                ? 'electric'
                : a.domain === 'grafcet'
                  ? 'grafcet'
                  : 'signal',
        });
      }
    }

    // Import text-box, state-diag, and parts-list annotations
    let annIdx = 1;
    for (const tb of findChildren(objSec, 'text-box')) {
      const txt = tb.attrs.value ?? '';
      if (!txt.trim()) continue;
      const ann: DrawingAnnotation = {
        id: tb.attrs.ident || `ann_${annIdx++}`,
        kind: tb.attrs['is-link'] === 'true' ? 'linked_text' : 'text',
        layerId: 'layer-default',
        x: numAttr(tb, 'x1', 0) * scale,
        y: numAttr(tb, 'y1', 0) * scale,
        width: numAttr(tb, 'width', 12) * scale,
        height: numAttr(tb, 'height', 6) * scale,
        text: txt,
        fontSize: 3,
      };
      page.annotations.push(ann);
    }

    for (const sd of findChildren(objSec, 'state-diag')) {
      page.annotations.push({
        id: sd.attrs.ident || `sd_${annIdx++}`,
        kind: 'state_diagram',
        layerId: 'layer-default',
        x: numAttr(sd, 'x1', 10) * scale,
        y: numAttr(sd, 'y1', 10) * scale,
        width: Math.max(40, numAttr(sd, 'width', 120) * scale),
        height: Math.max(25, numAttr(sd, 'height', 70) * scale),
      });
    }
  }

  // Import failure models if present
  if (faultSec) {
    let fIdx = 1;
    for (const fm of faultSec.children) {
      const compId = fm.attrs['comp-ref'] ?? fm.attrs.component;
      if (!compId || !idToComp.has(compId)) continue;
      const fault: FaultInjection = {
        id: fm.attrs.ident || `fault_${fIdx++}`,
        componentId: compId,
        faultType: 'stuck_position',
        severity: 1,
        active: fm.attrs.active === 'true',
        hidden: fm.attrs.hidden === 'true',
        repaired: false,
        description: fm.attrs.description || 'Imported failure model',
      };
      page.faults.push(fault);
    }
  }

  // Ensure drawing frame fits all imported components cleanly
  page.drawingFrame = fitDrawingFrameToContent(page, page.drawingFrame.format === 'custom' ? 'A4' : page.drawingFrame.format);

  // Balance multi-page .fsprj projects via fitDrawingFrameToContent wherever components overflow
  return { page, mappedCount };
}

/** Imports a FluidSIM `.circ` or `.fsprj` file (raw or gzip-compressed bytes) into a live FluidForgeProject. */
export async function importCircOrFsprj(
  input: Uint8Array | string,
  fileName = 'imported.circ',
  options: CircImportOptions = {}
): Promise<CircImportResult> {
  const xmlText = typeof input === 'string' ? input : await decodeMaybeGzipUtf8(input);
  const root = parseXml(xmlText);
  const warnings: string[] = [];

  const projectName = fileName.replace(/\.(circ|fsprj|xml)$/i, '') || 'Imported FluidSIM Project';
  const project = createEmptyProject({ name: projectName });
  project.pages = [];

  let totalComponents = 0;
  let totalMapped = 0;
  let totalWires = 0;
  let totalAnnotations = 0;

  // Check if .fsprj container with <section type="circuits"><file ...>
  const circuitsSection = findChild(root, 'section', { type: 'circuits' });
  if (circuitsSection) {
    const fileNodes = findChildren(circuitsSection, 'file');
    let pageNum = 1;
    for (const fn of fileNodes) {
      const innerRoot = fn.children.find((c) => c.tag.startsWith('fluidtools')) ?? fn;
      const { page, mappedCount } = importSingleCircRoot(innerRoot, pageNum++, options, warnings);
      if (fn.attrs.name && page.name.startsWith('Page ')) {
        page.name = fn.attrs.name.replace(/^.*[/\\]/, '').replace(/\.circ$/i, '');
      }
      project.pages.push(page);
      totalComponents += page.components.length;
      totalMapped += mappedCount;
      totalWires += page.wires.length;
      totalAnnotations += page.annotations.length;
    }
  } else {
    const { page, mappedCount } = importSingleCircRoot(root, 1, options, warnings);
    project.pages.push(page);
    totalComponents += page.components.length;
    totalMapped += mappedCount;
    totalWires += page.wires.length;
    totalAnnotations += page.annotations.length;
  }

  if (project.pages.length === 0) {
    project.pages.push(createEmptyPage({ name: 'Page 1', pageNumber: 1 }));
  }
  project.activePageId = project.pages[0]!.id;

  return {
    project,
    warnings,
    stats: {
      pagesImported: project.pages.length,
      componentsImported: totalComponents,
      mappedComponents: totalMapped,
      wiresImported: totalWires,
      annotationsImported: totalAnnotations,
    },
  };
}
