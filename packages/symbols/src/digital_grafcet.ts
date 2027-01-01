// SPDX-License-Identifier: AGPL-3.0-only
// IEC 60617-12 digital logic, IEC 60848 GRAFCET, and IEC 61131-3 PLC vector symbols.

import type {
  ComponentInstance,
  ComponentRuntimeState,
  VectorPrimitive,
} from '../../core/src/types.ts';
import { LIGHT_THEME, type SchematicTheme } from './theme.ts';
import {
  clamp,
  formatMeasurement,
  vArc,
  vCircle,
  vLine,
  vPoly,
  vRect,
  vText,
} from './geometry.ts';

function isDigitalActive(state?: ComponentRuntimeState): boolean {
  if (!state) return false;
  return (
    state.digitalOut === true ||
    state.energized === true ||
    state.activeStep === true ||
    state.actuated === true
  );
}

function makeNegationBubble(
  x: number,
  y: number,
  active: boolean,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive {
  return vCircle(x, y, 2.6, {
    stroke: active ? theme.digitalActive : theme.symbolStroke,
    fill: active ? theme.digitalActive : theme.symbolFill,
    strokeWidth: sw * 0.95,
  });
}

// ============================================================================
// IEC 60617-12 Digital Logic Blocks
// ============================================================================

function buildLogicGate(
  id: string,
  comp: ComponentInstance,
  state: ComponentRuntimeState | undefined,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const w = comp.width;
  const h = comp.height;
  const sw = 1.35;
  const cx = w / 2;
  const cy = h * 0.48;
  const active = isDigitalActive(state);
  const strokeCol = active ? theme.digitalActive : theme.symbolStroke;
  const fillCol = active ? theme.activeActionFill : theme.symbolFill;
  const prims: VectorPrimitive[] = [];

  // Special compact symbols
  if (id === 'dig.hi') {
    return [
      vRect(w * 0.16, h * 0.2, w * 0.68, h * 0.6, {
        stroke: theme.digitalActive,
        fill: theme.activeActionFill,
        strokeWidth: sw * 1.2,
      }),
      vText(w * 0.5, h * 0.5, '1', {
        fontSize: 11,
        align: 'center',
        baseline: 'middle',
        color: theme.digitalActive,
        bold: true,
      }),
      vLine(w * 0.84, h * 0.5, w, h * 0.5, { stroke: theme.digitalActive, strokeWidth: sw }),
    ];
  }

  if (id === 'dig.lo') {
    return [
      vRect(w * 0.16, h * 0.2, w * 0.68, h * 0.6, {
        stroke: theme.symbolStroke,
        fill: theme.symbolFill,
        strokeWidth: sw * 1.2,
      }),
      vText(w * 0.5, h * 0.5, '0', {
        fontSize: 11,
        align: 'center',
        baseline: 'middle',
        color: theme.textMuted,
        bold: true,
      }),
      vLine(w * 0.84, h * 0.5, w, h * 0.5, { stroke: theme.digitalInactive, strokeWidth: sw }),
    ];
  }

  if (id === 'dig.switch') {
    const closed = isDigitalActive(state);
    return [
      vLine(w * 0.5, 0, w * 0.5, h * 0.28, { stroke: theme.symbolStroke, strokeWidth: sw }),
      vLine(w * 0.5, h * 0.72, w * 0.5, h, { stroke: theme.symbolStroke, strokeWidth: sw }),
      vCircle(w * 0.5, h * 0.28, 2, { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: sw }),
      vCircle(w * 0.5, h * 0.72, 2, { stroke: theme.symbolStroke, fill: closed ? theme.digitalActive : theme.symbolFill, strokeWidth: sw }),
      vLine(w * 0.5, h * 0.28, closed ? w * 0.5 : w * 0.76, closed ? h * 0.72 : h * 0.52, {
        stroke: closed ? theme.digitalActive : theme.symbolStroke,
        strokeWidth: sw * 1.35,
      }),
      vText(w * 0.84, h * 0.5, closed ? '1' : '0', {
        fontSize: 7,
        align: 'center',
        baseline: 'middle',
        color: closed ? theme.digitalActive : theme.textMuted,
        bold: true,
      }),
    ];
  }

  // Standard AND-shaped vs OR-shaped vs rectangular rectangular IEC block
  if (id === 'dig.and' || id === 'dig.nand' || id === 'dig.and_edge') {
    const bx = w * 0.14;
    const by = h * 0.16;
    const bw = w * 0.66;
    const bh = h * 0.66;
    const r = bh / 2;
    // D-shaped AND outline
    const gatePts = [
      { x: bx, y: by },
      { x: bx + bw * 0.56, y: by },
      { x: bx + bw * 0.84, y: by + bh * 0.22 },
      { x: bx + bw, y: by + r },
      { x: bx + bw * 0.84, y: by + bh * 0.78 },
      { x: bx + bw * 0.56, y: by + bh },
      { x: bx, y: by + bh },
    ];
    prims.push(
      vPoly(gatePts, true, { stroke: strokeCol, fill: fillCol, strokeWidth: sw * 1.25 }),
      // Inputs left
      vLine(0, by + bh * 0.28, bx, by + bh * 0.28, { stroke: theme.digitalWire, strokeWidth: sw }),
      vLine(0, by + bh * 0.72, bx, by + bh * 0.72, { stroke: theme.digitalWire, strokeWidth: sw }),
      // Output right
      vLine(bx + bw, by + r, w, by + r, { stroke: strokeCol, strokeWidth: sw * 1.2 }),
    );
    if (id === 'dig.and') {
      prims.push(vText(bx + bw * 0.34, by + r, '&', { fontSize: 10, align: 'center', baseline: 'middle', color: strokeCol, bold: true }));
    } else if (id === 'dig.nand') {
      prims.push(
        vText(bx + bw * 0.34, by + r, '&', { fontSize: 10, align: 'center', baseline: 'middle', color: strokeCol, bold: true }),
        makeNegationBubble(bx + bw + 2.6, by + r, active, sw, theme),
      );
    } else {
      // Edge-triggered AND (&↑)
      prims.push(
        vText(bx + bw * 0.34, by + r, '&↑', {
          fontSize: 8.5,
          align: 'center',
          baseline: 'middle',
          color: strokeCol,
          bold: true,
        }),
      );
    }
    return prims;
  }

  if (id === 'dig.or' || id === 'dig.nor' || id === 'dig.xor' || id === 'dig.xnor') {
    const bx = w * 0.14;
    const by = h * 0.16;
    const bw = w * 0.68;
    const bh = h * 0.66;
    const isXor = id === 'dig.xor' || id === 'dig.xnor';
    const isNor = id === 'dig.nor' || id === 'dig.xnor';

    // OR shield outline
    const gatePts = [
      { x: bx, y: by },
      { x: bx + bw * 0.45, y: by + bh * 0.08 },
      { x: bx + bw * 0.86, y: by + bh * 0.28 },
      { x: bx + bw, y: by + bh * 0.5 },
      { x: bx + bw * 0.86, y: by + bh * 0.72 },
      { x: bx + bw * 0.45, y: by + bh * 0.92 },
      { x: bx, y: by + bh },
      { x: bx + bw * 0.24, y: by + bh * 0.5 },
    ];
    prims.push(
      vPoly(gatePts, true, { stroke: strokeCol, fill: fillCol, strokeWidth: sw * 1.25 }),
      vLine(0, by + bh * 0.28, bx + bw * 0.08, by + bh * 0.28, { stroke: theme.digitalWire, strokeWidth: sw }),
      vLine(0, by + bh * 0.72, bx + bw * 0.08, by + bh * 0.72, { stroke: theme.digitalWire, strokeWidth: sw }),
      vLine(bx + bw, by + bh * 0.5, w, by + bh * 0.5, { stroke: strokeCol, strokeWidth: sw * 1.2 }),
    );
    if (isXor) {
      // Curved input bar
      prims.push(
        vPoly(
          [
            { x: bx - 5, y: by },
            { x: bx - 1, y: by + bh * 0.5 },
            { x: bx - 5, y: by + bh },
          ],
          false,
          { stroke: strokeCol, strokeWidth: sw * 1.15 },
        ),
      );
    }
    prims.push(
      vText(bx + bw * 0.44, by + bh * 0.5, isXor ? '=1' : '≥1', {
        fontSize: 9,
        align: 'center',
        baseline: 'middle',
        color: strokeCol,
        bold: true,
      }),
    );
    if (isNor) {
      prims.push(makeNegationBubble(bx + bw + 2.6, by + bh * 0.5, active, sw, theme));
    }
    return prims;
  }

  // Rectangular IEC 60617-12 composite blocks: NOT, SR, D, JK, relays, timers, counters, clock, comparator, logobox
  const bx = w * 0.14;
  const by = h * 0.14;
  const bw = w * 0.72;
  const bh = h * 0.68;
  const labelMap: Record<string, string> = {
    'dig.not': '1',
    'dig.ff_sr': 'SR',
    'dig.ff_d': 'D',
    'dig.ff_jk': 'JK',
    'dig.impulse_relay': 'RS',
    'dig.wiping_relay': 'WIPE',
    'dig.ton': 'TON',
    'dig.tof': 'TOF',
    'dig.ton_retentive': 'TONR',
    'dig.counter_ud': 'CTR',
    'dig.clock_gen': 'CLK',
    'dig.async_pulse': 'ASYNC',
    'dig.time_switch': 'CLOCK',
    'dig.comparator': 'CMP',
    'dig.elec_in_bridge': 'IN',
    'dig.elec_out_bridge': 'OUT',
    'dig.logobox': 'LOGO!',
  };
  const label = labelMap[id] ?? 'LGC';

  prims.push(
    vRect(bx, by, bw, bh, { stroke: strokeCol, fill: fillCol, strokeWidth: sw * 1.25 }),
  );

  // Input / output pins depending on block
  if (id === 'dig.not') {
    prims.push(
      vLine(0, by + bh * 0.5, bx, by + bh * 0.5, { stroke: theme.digitalWire, strokeWidth: sw }),
      vLine(bx + bw, by + bh * 0.5, w, by + bh * 0.5, { stroke: strokeCol, strokeWidth: sw }),
      makeNegationBubble(bx + bw, by + bh * 0.5, active, sw, theme),
    );
  } else if (id === 'dig.ff_sr' || id === 'dig.impulse_relay' || id === 'dig.wiping_relay' || id === 'dig.ff_jk') {
    const yIn1 = by + bh * 0.26;
    const yIn2 = by + bh * 0.74;
    const yOut = by + bh * 0.5;
    prims.push(
      vLine(0, yIn1, bx, yIn1, { stroke: theme.digitalWire, strokeWidth: sw }),
      vLine(0, yIn2, bx, yIn2, { stroke: theme.digitalWire, strokeWidth: sw }),
      vLine(bx + bw, yOut, w, yOut, { stroke: strokeCol, strokeWidth: sw }),
      vText(bx + 3, yIn1 + 1, id === 'dig.ff_jk' ? 'J' : id === 'dig.wiping_relay' ? 'L' : 'S', {
        fontSize: 5.5,
        align: 'left',
        baseline: 'middle',
        color: theme.textSecondary,
        bold: true,
      }),
      vText(bx + 3, yIn2 - 1, id === 'dig.ff_jk' ? 'K' : id === 'dig.wiping_relay' ? 'IN' : 'R', {
        fontSize: 5.5,
        align: 'left',
        baseline: 'middle',
        color: theme.textSecondary,
        bold: true,
      }),
    );
  } else if (id === 'dig.ff_d') {
    prims.push(
      vLine(0, by + bh * 0.32, bx, by + bh * 0.32, { stroke: theme.digitalWire, strokeWidth: sw }),
      vLine(0, by + bh * 0.72, bx, by + bh * 0.72, { stroke: theme.digitalWire, strokeWidth: sw }),
      vLine(bx + bw, by + bh * 0.5, w, by + bh * 0.5, { stroke: strokeCol, strokeWidth: sw }),
      vText(bx + 3, by + bh * 0.32 + 1, 'D', { fontSize: 5.5, align: 'left', baseline: 'middle', color: theme.textSecondary, bold: true }),
      vText(bx + 3, by + bh * 0.72 - 1, 'C', { fontSize: 5.5, align: 'left', baseline: 'middle', color: theme.textSecondary, bold: true }),
      // Edge triangle clock marker
      vPoly(
        [
          { x: bx + 8, y: by + bh * 0.72 },
          { x: bx + 12, y: by + bh * 0.66 },
          { x: bx + 12, y: by + bh * 0.78 },
        ],
        false,
        { stroke: theme.digitalWire, strokeWidth: 1 },
      ),
    );
  } else {
    prims.push(
      vLine(0, by + bh * 0.3, bx, by + bh * 0.3, { stroke: theme.digitalWire, strokeWidth: sw }),
      vLine(0, by + bh * 0.7, bx, by + bh * 0.7, { stroke: theme.digitalWire, strokeWidth: sw }),
      vLine(bx + bw, by + bh * 0.5, w, by + bh * 0.5, { stroke: strokeCol, strokeWidth: sw }),
    );
  }

  // Special icons inside timer/clock/counter/comparator/logobox
  if (id === 'dig.timer' || id === 'dig.ton' || id === 'dig.tof' || id === 'dig.ton_retentive') {
    prims.push(
      // Clock dial icon top-right inside block
      vCircle(bx + bw - 8, by + 7, 4.2, { stroke: strokeCol, strokeWidth: 0.9 }),
      vLine(bx + bw - 8, by + 7, bx + bw - 8, by + 4.5, { stroke: strokeCol, strokeWidth: 0.85 }),
      vLine(bx + bw - 8, by + 7, bx + bw - 5.5, by + 7, { stroke: strokeCol, strokeWidth: 0.85 }),
    );
    // Pulse / delay characteristic
    if (id === 'dig.ton') {
      prims.push(
        vLine(bx + 4, by + bh - 5, bx + 15, by + bh - 5, { stroke: theme.textMuted, strokeWidth: 0.85 }),
        vLine(bx + 8, by + bh - 5, bx + 8, by + bh - 10, { stroke: theme.textMuted, strokeWidth: 0.85 }),
        vLine(bx + 18, by + bh - 5, bx + 18, by + bh - 10, { stroke: theme.textMuted, strokeWidth: 0.85 }),
      );
    } else if (id === 'dig.tof') {
      prims.push(
        vLine(bx + 4, by + bh - 5, bx + 8, by + bh - 5, { stroke: theme.textMuted, strokeWidth: 0.85 }),
        vLine(bx + 8, by + bh - 5, bx + 8, by + bh - 10, { stroke: theme.textMuted, strokeWidth: 0.85 }),
        vLine(bx + 18, by + bh - 5, bx + 18, by + bh - 10, { stroke: theme.textMuted, strokeWidth: 0.85 }),
      );
    }
    if (state?.timerElapsedS !== undefined) {
      prims.push(
        vText(cx, cy + bh * 0.08, formatMeasurement(state.timerElapsedS, 's', 1), {
          fontSize: 5.2,
          align: 'center',
          baseline: 'middle',
          color: theme.textPrimary,
        }),
      );
    }
  } else if (id === 'dig.counter_ud') {
    prims.push(
      vText(cx, cy, `CTR ${Math.round(state?.count ?? 0)}`, {
        fontSize: 6.5,
        align: 'center',
        baseline: 'middle',
        color: strokeCol,
        bold: true,
      }),
    );
  } else if (id === 'dig.clock_gen' || id === 'dig.async_pulse' || id === 'dig.time_switch') {
    // Square wave pulses
    prims.push(
      vPoly(
        [
          { x: bx + 4, y: cy + 4 },
          { x: bx + 4, y: cy - 5 },
          { x: bx + 11, y: cy - 5 },
          { x: bx + 11, y: cy + 4 },
          { x: bx + 18, y: cy + 4 },
          { x: bx + 18, y: cy - 5 },
          { x: bx + 24, y: cy - 5 },
          { x: bx + 24, y: cy + 4 },
        ],
        false,
        { stroke: strokeCol, strokeWidth: sw * 0.95 },
      ),
    );
  } else if (id === 'dig.logobox') {
    prims.push(
      vRect(bx + 3, by + bh - 12, bw - 6, 9, { stroke: theme.textMuted, fill: theme.symbolSubtleFill, strokeWidth: 0.8, rx: 1.5 }),
      vText(cx, by + bh - 7.5, '24V DC', {
        fontSize: 4.8,
        align: 'center',
        baseline: 'middle',
        color: theme.textSecondary,
        bold: true,
      }),
    );
  }

  // Non-timer primary badge text
  if (id !== 'dig.counter_ud' && id !== 'dig.clock_gen' && id !== 'dig.async_pulse' && id !== 'dig.time_switch') {
    prims.push(
      vText(cx, id === 'dig.logobox' ? by + bh * 0.36 : cy, label, {
        fontSize: id === 'dig.logobox' ? 7.5 : 8,
        align: 'center',
        baseline: 'middle',
        color: strokeCol,
        bold: true,
      }),
    );
  }

  // Live output LED dot top-right corner
  if (active) {
    prims.push(
      vCircle(bx + bw - 4.5, by + 4.5, 2.3, {
        fill: theme.digitalActive,
        stroke: theme.digitalActive,
      }),
    );
  }

  return prims;
}

/**
 * Real 7-segment LED display renderer for characters 0-9, A-F, -, and blank.
 */
function buildSevenSegment(
  comp: ComponentInstance,
  state: ComponentRuntimeState | undefined,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const w = comp.width;
  const h = comp.height;
  const sw = 1.3;
  const prims: VectorPrimitive[] = [];

  // Outer housing box
  const pad = 4;
  prims.push(
    vRect(pad, pad, w - pad * 2, h - pad * 2, {
      stroke: theme.symbolStroke,
      fill: theme.segBackground,
      strokeWidth: sw * 1.25,
      rx: 2,
    }),
  );

  // Determine value to display
  let rawVal = state?.displayValue;
  if (rawVal === undefined) {
    const pVal = comp.params['value'];
    if (typeof pVal === 'string') rawVal = pVal;
    else if (typeof pVal === 'number') rawVal = String(pVal);
    else rawVal = state?.digitalOut ? '1' : '8';
  }
  const ch = (rawVal.trim().toUpperCase()[0] ?? '0');

  // 7-segment bitmask: [a, b, c, d, e, f, g]
  const segMap: Record<string, [boolean, boolean, boolean, boolean, boolean, boolean, boolean]> = {
    '0': [true, true, true, true, true, true, false],
    '1': [false, true, true, false, false, false, false],
    '2': [true, true, false, true, true, false, true],
    '3': [true, true, true, true, false, false, true],
    '4': [false, true, true, false, false, true, true],
    '5': [true, false, true, true, false, true, true],
    '6': [true, false, true, true, true, true, true],
    '7': [true, true, true, false, false, false, false],
    '8': [true, true, true, true, true, true, true],
    '9': [true, true, true, true, false, true, true],
    'A': [true, true, true, false, true, true, true],
    'B': [false, false, true, true, true, true, true],
    'C': [true, false, false, true, true, true, false],
    'D': [false, true, true, true, true, false, true],
    'E': [true, false, false, true, true, true, true],
    'F': [true, false, false, false, true, true, true],
    '-': [false, false, false, false, false, false, true],
    ' ': [false, false, false, false, false, false, false],
  };
  const segs = segMap[ch] ?? segMap['8']!;

  // Segment rectangle coordinates inside inner display area
  const left = pad + 4;
  const right = w - pad - 4;
  const top = pad + 3;
  const midY = h / 2;
  const bot = h - pad - 3;
  const thickness = Math.max(2.0, Math.min((right - left) * 0.16, 2.6));
  const dx = thickness * 0.65;
  const dy = thickness * 0.65;

  const onCol = theme.segOnColor;
  const offCol = theme.segOffColor;

  const segBar = (x1: number, y1: number, x2: number, y2: number, lit: boolean): VectorPrimitive => {
    const horiz = Math.abs(y2 - y1) < 0.1;
    if (horiz) {
      return vRect(
        Math.min(x1, x2) + dx,
        y1 - thickness / 2,
        Math.max(thickness, Math.abs(x2 - x1) - dx * 2),
        thickness,
        { stroke: lit ? onCol : offCol, fill: lit ? onCol : offCol, strokeWidth: 0.6, rx: thickness * 0.25 },
      );
    }
    return vRect(
      x1 - thickness / 2,
      Math.min(y1, y2) + dy,
      thickness,
      Math.max(thickness, Math.abs(y2 - y1) - dy * 2),
      { stroke: lit ? onCol : offCol, fill: lit ? onCol : offCol, strokeWidth: 0.6, rx: thickness * 0.25 },
    );
  };

  // a (top), b (top-right), c (bot-right), d (bottom), e (bot-left), f (top-left), g (middle)
  prims.push(
    segBar(left, top, right, top, segs[0]!),
    segBar(right, top, right, midY, segs[1]!),
    segBar(right, midY, right, bot, segs[2]!),
    segBar(left, bot, right, bot, segs[3]!),
    segBar(left, midY, left, bot, segs[4]!),
    segBar(left, top, left, midY, segs[5]!),
    segBar(left, midY, right, midY, segs[6]!),
  );

  return prims;
}

function buildOutputLed(
  comp: ComponentInstance,
  state: ComponentRuntimeState | undefined,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const w = comp.width;
  const h = comp.height;
  const cx = w / 2;
  const cy = h * 0.48;
  const r = Math.min(w, h) * 0.27;
  const on = isDigitalActive(state);
  const col = on ? theme.digitalActive : theme.symbolStroke;

  const prims: VectorPrimitive[] = [
    vLine(0, cy, cx - r, cy, { stroke: theme.digitalWire, strokeWidth: 1.3 }),
    vCircle(cx, cy, r, {
      stroke: col,
      fill: on ? theme.lampOnFill : theme.symbolFill,
      strokeWidth: on ? 1.6 : 1.25,
    }),
    vPoly(
      [
        { x: cx - r * 0.64, y: cy - r * 0.64 },
        { x: cx + r * 0.64, y: cy + r * 0.64 },
      ],
      false,
      { stroke: col, strokeWidth: 1.1 },
    ),
    vPoly(
      [
        { x: cx + r * 0.64, y: cy - r * 0.64 },
        { x: cx - r * 0.64, y: cy + r * 0.64 },
      ],
      false,
      { stroke: col, strokeWidth: 1.1 },
    ),
  ];
  if (on) {
    prims.push(vCircle(cx, cy, r + 3, { stroke: theme.energizedGlow, strokeWidth: 1, dash: [2, 2] }));
  }
  return prims;
}

// ============================================================================
// IEC 60848 GRAFCET Symbols
// ============================================================================

function buildGrafcetStep(
  comp: ComponentInstance,
  state: ComponentRuntimeState | undefined,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const w = comp.width;
  const h = comp.height;
  const sw = 1.4;
  const cx = w / 2;
  const cy = h / 2;
  const active = state?.activeStep === true || state?.energized === true;
  const kindParam = comp.params['kind'] ?? comp.params['stepKind'] ?? 'standard';
  const kind = typeof kindParam === 'string' ? kindParam : 'standard';

  const side = Math.min(w, h) * 0.68;
  const x0 = cx - side / 2;
  const y0 = cy - side / 2;

  const prims: VectorPrimitive[] = [];

  // Vertical links top & bottom
  prims.push(
    vLine(cx, 0, cx, y0, { stroke: theme.grafcetStroke, strokeWidth: sw }),
    vLine(cx, y0 + side, cx, h, { stroke: theme.grafcetStroke, strokeWidth: sw }),
  );

  // Step square
  prims.push(
    vRect(x0, y0, side, side, {
      stroke: active ? theme.grafcetActive : theme.grafcetStroke,
      fill: active ? theme.activeActionFill : theme.symbolFill,
      strokeWidth: active ? sw * 1.55 : sw * 1.25,
    }),
  );

  // Special step variants: initial (double border), macro (double vertical bars), enclosing (corner bars)
  if (kind === 'initial' || comp.params['initial'] === true) {
    const inset = 2.6;
    prims.push(
      vRect(x0 + inset, y0 + inset, side - inset * 2, side - inset * 2, {
        stroke: active ? theme.grafcetActive : theme.grafcetStroke,
        fill: 'none',
        strokeWidth: sw * 1.2,
      }),
    );
  } else if (kind === 'macro') {
    const inset = 3.0;
    prims.push(
      vLine(x0 + inset, y0 + 1, x0 + inset, y0 + side - 1, { stroke: theme.grafcetStroke, strokeWidth: sw }),
      vLine(x0 + side - inset, y0 + 1, x0 + side - inset, y0 + side - 1, { stroke: theme.grafcetStroke, strokeWidth: sw }),
    );
  } else if (kind === 'enclosing') {
    const c = 7;
    prims.push(
      vLine(x0, y0 + c, x0, y0, { stroke: theme.grafcetStroke, strokeWidth: sw * 1.25 }),
      vLine(x0, y0, x0 + c, y0, { stroke: theme.grafcetStroke, strokeWidth: sw * 1.25 }),
      vLine(x0 + side - c, y0, x0 + side, y0, { stroke: theme.grafcetStroke, strokeWidth: sw * 1.25 }),
      vLine(x0 + side, y0, x0 + side, y0 + c, { stroke: theme.grafcetStroke, strokeWidth: sw * 1.25 }),
      vLine(x0, y0 + side - c, x0, y0 + side, { stroke: theme.grafcetStroke, strokeWidth: sw * 1.25 }),
      vLine(x0, y0 + side, x0 + c, y0 + side, { stroke: theme.grafcetStroke, strokeWidth: sw * 1.25 }),
      vLine(x0 + side - c, y0 + side, x0 + side, y0 + side, { stroke: theme.grafcetStroke, strokeWidth: sw * 1.25 }),
      vLine(x0 + side, y0 + side, x0 + side, y0 + side - c, { stroke: theme.grafcetStroke, strokeWidth: sw * 1.25 }),
    );
  }

  // Step name (from description or params)
  const rawStepLabel =
    comp.description && comp.description.trim().length > 0
      ? comp.description.trim()
      : typeof comp.params['stepName'] === 'string'
        ? comp.params['stepName']
        : comp.designation;
  // Keep label crisp & short (e.g. "S0" or "12") rather than repeating full "Step 12: Initial idle state"
  const stepLabel = rawStepLabel.length > 8 ? rawStepLabel.replace(/^Step\s*/i, '').slice(0, 6) : rawStepLabel;
  prims.push({
    kind: 'text',
    x: cx,
    y: cy,
    text: stepLabel,
    fontSize: Math.min(7.2, side * 0.32),
    align: 'center',
    baseline: 'middle',
    color: active ? theme.grafcetActive : theme.textPrimary,
    bold: true,
    maxWidth: side - 4,
  });

  // Active token dot (solid red/green dot) + live step timer badge
  if (active) {
    prims.push(
      vCircle(x0 + side - 3.5, y0 + 3.5, 2.8, {
        fill: theme.grafcetToken,
        stroke: theme.grafcetActive,
        strokeWidth: 1.2,
      }),
    );
    if (state?.stepTimeS !== undefined && Number.isFinite(state.stepTimeS)) {
      prims.push(
        vText(cx + side * 0.5 + 4, cy - 2, `${state.stepTimeS.toFixed(2)}s`, {
          fontSize: 5.8,
          align: 'left',
          baseline: 'middle',
          color: theme.grafcetActive,
          bold: true,
        }),
      );
    }
  }

  return prims;
}

function buildGrafcetTransition(
  comp: ComponentInstance,
  state: ComponentRuntimeState | undefined,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const w = comp.width;
  const h = comp.height;
  const sw = 1.45;
  const cx = w / 2;
  const cy = h / 2;
  const satisfied = state?.energized === true || state?.digitalOut === true;
  const barCol = satisfied ? theme.grafcetActive : theme.grafcetStroke;

  const barHalf = Math.min(w * 0.16, 10);
  const prims: VectorPrimitive[] = [
    // Vertical stem through transition bar
    vLine(cx, 0, cx, cy, { stroke: theme.grafcetStroke, strokeWidth: sw }),
    vLine(cx, cy, cx, h, { stroke: theme.grafcetStroke, strokeWidth: sw }),
    // Horizontal transition bar
    vLine(cx - barHalf, cy, cx + barHalf, cy, { stroke: barCol, strokeWidth: sw * 1.9 }),
  ];

  const transName =
    typeof comp.params['transitionName'] === 'string'
      ? comp.params['transitionName']
      : comp.designation;
  const condExpr =
    typeof comp.params['condition'] === 'string'
      ? comp.params['condition']
      : comp.description ?? '';

  // Transition name on left, boolean condition expression on right
  prims.push(
    vText(cx - barHalf - 2.5, cy, transName, {
      fontSize: 4.1,
      align: 'right',
      baseline: 'middle',
      color: theme.textSecondary,
      bold: true,
      maxWidth: 18,
    }),
  );
  if (condExpr.length > 0) {
    prims.push({
      kind: 'text',
      x: cx + barHalf + 2.5,
      y: cy,
      text: condExpr,
      fontSize: 4.2,
      align: 'left',
      baseline: 'middle',
      color: satisfied ? theme.grafcetActive : theme.textPrimary,
      maxWidth: Math.max(28, w - barHalf - 5),
    });
  }
  return prims;
}

function buildGrafcetAction(
  comp: ComponentInstance,
  state: ComponentRuntimeState | undefined,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const w = comp.width;
  const h = comp.height;
  const sw = 1.3;
  const active = state?.activeStep === true || state?.energized === true;

  const boxX = w * 0.18;
  const boxY = h * 0.16;
  const boxW = w * 0.76;
  const boxH = h * 0.68;

  const qualifier =
    typeof comp.params['qualifier'] === 'string' ? comp.params['qualifier'] : '';
  const actionCode = typeof comp.params['actionCode'] === 'string' ? comp.params['actionCode'].trim() : '';
  const actionVar = typeof comp.params['var'] === 'string' ? comp.params['var'].trim() : '';
  const actionText =
    typeof comp.params['action'] === 'string'
      ? comp.params['action']
      : actionCode || actionVar || comp.designation;

  const fullText = qualifier ? `${qualifier}: ${actionText}` : actionText;

  const prims: VectorPrimitive[] = [
    // Left attachment stem (connected to step on left)
    vLine(0, h / 2, boxX, h / 2, { stroke: theme.grafcetStroke, strokeWidth: sw }),
    vRect(boxX, boxY, boxW, boxH, {
      stroke: active ? theme.grafcetActive : theme.grafcetStroke,
      fill: active ? theme.activeActionFill : theme.symbolFill,
      strokeWidth: active ? sw * 1.45 : sw * 1.15,
    }),
    {
      kind: 'text',
      x: boxX + boxW / 2,
      y: h / 2,
      text: fullText,
      fontSize: Math.min(4.6, boxH * 0.34),
      align: 'center',
      baseline: 'middle',
      color: active ? theme.grafcetActive : theme.textPrimary,
      bold: active,
      maxWidth: Math.max(16, boxW - 4),
    },
  ];

  if (active) {
    prims.push(vCircle(boxX + boxW - 3, boxY + 3, 2, { fill: theme.grafcetActive, stroke: theme.grafcetActive }));
  }
  return prims;
}

function buildGrafcetSyncBar(
  comp: ComponentInstance,
  _state: ComponentRuntimeState | undefined,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const w = comp.width;
  const h = comp.height;
  const cx = w / 2;
  const cy = h / 2;
  const sw = 1.45;
  const half = w * 0.42;
  const gap = 2.2;

  // IEC 60848 double horizontal parallel bar (AND divergence / convergence)
  return [
    vLine(cx, 0, cx, cy - gap, { stroke: theme.grafcetStroke, strokeWidth: sw }),
    vLine(cx, cy + gap, cx, h, { stroke: theme.grafcetStroke, strokeWidth: sw }),
    vLine(cx - half, cy - gap, cx + half, cy - gap, { stroke: theme.grafcetStroke, strokeWidth: sw * 1.35 }),
    vLine(cx - half, cy + gap, cx + half, cy + gap, { stroke: theme.grafcetStroke, strokeWidth: sw * 1.35 }),
  ];
}

function buildSubgrafcet(
  comp: ComponentInstance,
  state: ComponentRuntimeState | undefined,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const w = comp.width;
  const h = comp.height;
  const sw = 1.25;
  const active = state?.activeStep === true || state?.energized === true;
  const title =
    typeof comp.params['title'] === 'string'
      ? comp.params['title']
      : comp.links?.['subGrafcet'] ?? comp.designation;

  const prims: VectorPrimitive[] = [
    // Dashed partial GRAFCET enclosure frame
    vRect(3, 3, w - 6, h - 6, {
      stroke: active ? theme.grafcetActive : theme.grafcetStroke,
      fill: active ? theme.activeActionFill : theme.symbolFill,
      strokeWidth: sw * 1.2,
      dash: [4, 2.5],
    }),
    // Title tab top-left in solid border
    vRect(3, 3, Math.min(w * 0.48, 32), 11, {
      stroke: theme.grafcetStroke,
      fill: theme.symbolSubtleFill,
      strokeWidth: 1.1,
    }),
    vText(6, 8.5, `SUB: ${title}`, {
      fontSize: 5.8,
      align: 'left',
      baseline: 'middle',
      color: theme.textPrimary,
      bold: true,
    }),
  ];

  // Mini internal step + transition schematic sketch inside enclosure
  const sx = w * 0.32;
  const sy = h * 0.48;
  prims.push(
    vLine(sx, 14, sx, sy - 7, { stroke: theme.grafcetStroke, strokeWidth: 1 }),
    vRect(sx - 7, sy - 7, 14, 14, {
      stroke: active ? theme.grafcetActive : theme.grafcetStroke,
      fill: active ? theme.activeActionFill : theme.symbolFill,
      strokeWidth: 1.1,
    }),
    vLine(sx, sy + 7, sx, h - 6, { stroke: theme.grafcetStroke, strokeWidth: 1 }),
    vLine(sx - 6, (sy + 7 + h - 6) * 0.5, sx + 6, (sy + 7 + h - 6) * 0.5, {
      stroke: theme.grafcetStroke,
      strokeWidth: 1.6,
    }),
    // Secondary branch
    vLine(sx, h - 12, w * 0.5, h - 12, { stroke: theme.grafcetStroke, strokeWidth: 1, dash: [2, 1.5] }),
    vRect(w * 0.5, sy - 6, w * 0.34, 12, {
      stroke: theme.grafcetStroke,
      fill: theme.symbolFill,
      strokeWidth: 1,
    }),
    vText(w * 0.67, sy, title.slice(0, 8), {
      fontSize: 5.2,
      align: 'center',
      baseline: 'middle',
      color: theme.textSecondary,
    }),
  );

  return prims;
}

function buildGrafcetPlcIoRack(
  comp: ComponentInstance,
  state: ComponentRuntimeState | undefined,
  theme: SchematicTheme,
  count: 8 | 16,
): VectorPrimitive[] {
  const w = comp.width;
  const h = comp.height;
  const sw = 1.25;
  const prims: VectorPrimitive[] = [];
  const pins = state?.pinStates ?? {};

  // Outer rack chassis
  prims.push(
    vRect(3, 3, w - 6, h - 6, {
      stroke: theme.symbolStroke,
      fill: theme.symbolSubtleFill,
      strokeWidth: sw * 1.3,
      rx: 2,
    }),
    // Header bar
    vRect(3, 3, w - 6, 11, {
      stroke: theme.symbolStroke,
      fill: theme.frameLabelFill,
      strokeWidth: 1,
    }),
    vText(w / 2, 8.5, count === 8 ? 'PLC 8I/8Q' : 'PLC 16I/16Q', {
      fontSize: 4.8,
      align: 'center',
      baseline: 'middle',
      color: theme.textPrimary,
      bold: true,
      maxWidth: Math.max(30, w - 8),
    }),
  );

  const padX = 8;
  const padTop = 17;
  const padBot = 5;
  const halfRows = count / 2;
  const innerW = w - padX * 2;
  const innerH = h - padTop - padBot;
  const rowH = innerH / halfRows;
  const colW = innerW / 2;
  const ledR = Math.min(2.6, Math.max(1.3, rowH * 0.24));

  // Left column: Inputs I0..I7 (or I15), Right column: Outputs Q0..Q7 (or Q15)
  for (let row = 0; row < halfRows; row++) {
    const cy = padTop + row * rowH + rowH * 0.5;

    // Left input row
    const iLabel = `I${row}`;
    const iActive = Boolean(pins[iLabel] ?? pins[`IN${row}`]);
    const iX = padX + 3;
    prims.push(
      vCircle(iX + ledR, cy, ledR, {
        stroke: iActive ? theme.digitalActive : theme.symbolStroke,
        fill: iActive ? theme.digitalActive : theme.symbolFill,
        strokeWidth: 0.9,
      }),
      vText(iX + ledR * 2 + 3, cy, iLabel, {
        fontSize: Math.min(6.2, Math.max(4.6, rowH * 0.54)),
        align: 'left',
        baseline: 'middle',
        color: iActive ? theme.digitalActive : theme.textSecondary,
        bold: iActive,
      }),
      // External left terminal pin stub
      vLine(0, cy, iX - ledR, cy, {
        stroke: iActive ? theme.digitalActive : theme.symbolStroke,
        strokeWidth: 0.95,
      }),
    );

    // Right output row
    const qLabel = `Q${row}`;
    const qActive = Boolean(pins[qLabel] ?? pins[`OUT${row}`]);
    const qRight = padX + innerW - 3;
    prims.push(
      vCircle(qRight - ledR, cy, ledR, {
        stroke: qActive ? theme.digitalActive : theme.symbolStroke,
        fill: qActive ? theme.digitalActive : theme.symbolFill,
        strokeWidth: 0.9,
      }),
      vText(qRight - ledR * 2 - 3, cy, qLabel, {
        fontSize: Math.min(6.2, Math.max(4.6, rowH * 0.54)),
        align: 'right',
        baseline: 'middle',
        color: qActive ? theme.digitalActive : theme.textSecondary,
        bold: qActive,
      }),
      // External right terminal pin stub
      vLine(qRight + ledR, cy, w, cy, {
        stroke: qActive ? theme.digitalActive : theme.symbolStroke,
        strokeWidth: 0.95,
      }),
    );
  }

  // Center divider line between I and Q banks
  const midX = padX + colW;
  prims.push(
    vLine(midX, padTop, midX, h - padBot, { stroke: theme.textMuted, strokeWidth: 0.75, dash: [2, 2] }),
  );
  // Tiny top/bottom PLC bus port stubs
  prims.push(
    vLine(w / 2, 0, w / 2, 3, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vLine(w / 2, h - 3, w / 2, h, { stroke: theme.symbolStroke, strokeWidth: sw }),
  );

  return prims;
}

// ============================================================================
// IEC 61131-3 PLC Modules
// ============================================================================

function buildPlcModule(
  comp: ComponentInstance,
  state: ComponentRuntimeState | undefined,
  theme: SchematicTheme,
  variant: 'ST' | 'LD' | 'IO',
): VectorPrimitive[] {
  const w = comp.width;
  const h = comp.height;
  const sw = 1.3;
  const active = state?.energized === true || state?.digitalOut === true;
  const strokeCol = active ? theme.elecSignal : theme.symbolStroke;

  const prims: VectorPrimitive[] = [
    vRect(3, 3, w - 6, h - 6, {
      stroke: strokeCol,
      fill: theme.symbolFill,
      strokeWidth: sw * 1.3,
      rx: 1.5,
    }),
    // IEC 61131-3 header badge
    vRect(3, 3, w - 6, 11, {
      stroke: strokeCol,
      fill: theme.frameLabelFill,
      strokeWidth: 1,
    }),
    vText(w / 2, 8.5, variant === 'ST' ? 'PLC ST' : variant === 'LD' ? 'PLC LD' : 'PLC I/O', {
      fontSize: 6.5,
      align: 'center',
      baseline: 'middle',
      color: theme.textPrimary,
      bold: true,
    }),
    // Left & right bus ports
    vLine(0, h * 0.32, 3, h * 0.32, { stroke: theme.elecSignal, strokeWidth: sw }),
    vLine(0, h * 0.72, 3, h * 0.72, { stroke: theme.elec24V, strokeWidth: sw }),
    vLine(w - 3, h * 0.32, w, h * 0.32, { stroke: theme.elecSignal, strokeWidth: sw }),
    vLine(w - 3, h * 0.72, w, h * 0.72, { stroke: theme.elec24V, strokeWidth: sw }),
  ];

  if (variant === 'ST') {
    prims.push(
      vText(w / 2, h * 0.48, 'ST', {
        fontSize: 10.5,
        align: 'center',
        baseline: 'middle',
        color: strokeCol,
        bold: true,
      }),
      vLine(7, h * 0.66, w - 7, h * 0.66, { stroke: theme.textMuted, strokeWidth: 0.75 }),
      vText(w / 2, h * 0.78, 'IEC 61131-3', {
        fontSize: 4.8,
        align: 'center',
        baseline: 'middle',
        color: theme.textMuted,
      }),
    );
  } else if (variant === 'LD') {
    // Mini ladder rung graphic inside block
    const lx = 9;
    const rx = w - 9;
    const y1 = h * 0.4;
    const y2 = h * 0.62;
    prims.push(
      vText(w * 0.44, h * 0.29, 'LD', { fontSize: 7, align: 'center', baseline: 'middle', color: strokeCol, bold: true }),
      vLine(lx, y1, lx, y2, { stroke: theme.symbolStroke, strokeWidth: 1.2 }),
      vLine(rx, y1, rx, y2, { stroke: theme.symbolStroke, strokeWidth: 1.2 }),
      vLine(lx, (y1 + y2) / 2, w * 0.4, (y1 + y2) / 2, { stroke: theme.symbolStroke, strokeWidth: 1 }),
      vLine(w * 0.4, (y1 + y2) / 2 - 3, w * 0.4, (y1 + y2) / 2 + 3, { stroke: theme.symbolStroke, strokeWidth: 1.1 }),
      vLine(w * 0.55, (y1 + y2) / 2 - 3, w * 0.55, (y1 + y2) / 2 + 3, { stroke: theme.symbolStroke, strokeWidth: 1.1 }),
      vLine(w * 0.55, (y1 + y2) / 2, rx, (y1 + y2) / 2, { stroke: theme.symbolStroke, strokeWidth: 1 }),
    );
  } else {
    // I/O bridge: bidirectional arrow between electrical & digital pins
    prims.push(
      vText(w / 2, h * 0.42, 'I/O', {
        fontSize: 8,
        align: 'center',
        baseline: 'middle',
        color: strokeCol,
        bold: true,
      }),
      vText(w / 2, h * 0.68, '24V ↔ LOGIC', {
        fontSize: 4.8,
        align: 'center',
        baseline: 'middle',
        color: theme.textSecondary,
      }),
    );
  }

  if (active) {
    prims.push(vCircle(w - 8, h - 8, 2.5, { fill: theme.digitalActive, stroke: theme.digitalActive }));
  }
  return prims;
}

// ============================================================================
// Unified Entry Point for Digital, GRAFCET & PLC Domains
// ============================================================================

export function buildDigitalGrafcetPrimitives(
  comp: ComponentInstance,
  state?: ComponentRuntimeState,
  theme: SchematicTheme = LIGHT_THEME,
): VectorPrimitive[] {
  const id = comp.typeId;

  if (id === 'dig.seven_seg') {
    return buildSevenSegment(comp, state, theme);
  }
  if (id === 'dig.output_led') {
    return buildOutputLed(comp, state, theme);
  }
  if (id.startsWith('dig.')) {
    return buildLogicGate(id, comp, state, theme);
  }
  if (id === 'grafcet.step') {
    return buildGrafcetStep(comp, state, theme);
  }
  if (id === 'grafcet.transition') {
    return buildGrafcetTransition(comp, state, theme);
  }
  if (id === 'grafcet.action') {
    return buildGrafcetAction(comp, state, theme);
  }
  if (id === 'grafcet.sync_bar') {
    return buildGrafcetSyncBar(comp, state, theme);
  }
  if (id === 'grafcet.subgrafcet') {
    return buildSubgrafcet(comp, state, theme);
  }
  if (id === 'grafcet.plc_8i8q') {
    return buildGrafcetPlcIoRack(comp, state, theme, 8);
  }
  if (id === 'grafcet.plc_16i16q') {
    return buildGrafcetPlcIoRack(comp, state, theme, 16);
  }
  if (id === 'plc.module_st') {
    return buildPlcModule(comp, state, theme, 'ST');
  }
  if (id === 'plc.module_ld') {
    return buildPlcModule(comp, state, theme, 'LD');
  }
  if (id === 'plc.io_bridge') {
    return buildPlcModule(comp, state, theme, 'IO');
  }

  // Fallback crisp block if an unexpected typeId is encountered
  return [vRect(4, 4, comp.width - 8, comp.height - 8, { stroke: theme.symbolStroke, fill: theme.symbolFill })];
}

// Re-export clamp helper reference to avoid unused import if tree-shaken
export const _unusedClampGuard = clamp;
