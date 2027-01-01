// SPDX-License-Identifier: AGPL-3.0-only
// IEC 60617 procedural vector symbol library for all electrical components.

import { getComponentPorts } from '@fluidforge/core';
import type {
  ComponentInstance,
  ComponentRuntimeState,
  Point2D,
  VectorPrimitive,
} from '../../core/src/types.ts';
import { LIGHT_THEME, type SchematicTheme } from './theme.ts';
import {
  arrowHead,
  clamp,
  directedArrow,
  formatMeasurement,
  vArc,
  vCircle,
  vLine,
  vPoly,
  vRect,
  vText,
} from './geometry.ts';

function isActuated(state?: ComponentRuntimeState): boolean {
  if (!state) return false;
  return (
    state.actuated === true ||
    state.manualPressed === true ||
    state.energized === true ||
    state.digitalOut === true
  );
}

// ============================================================================
// Sources & Potentials
// ============================================================================

function buildPot24V(stroke: string, sw: number, theme: SchematicTheme): VectorPrimitive[] {
  return [
    vCircle(13, 16, 7, { stroke: theme.elec24V, fill: theme.elec24V, strokeWidth: sw }),
    vText(13, 16, '+', {
      fontSize: 9,
      align: 'center',
      baseline: 'middle',
      color: theme.textOnAccent,
      bold: true,
    }),
    vLine(13, 23, 13, 34, { stroke: theme.elec24V, strokeWidth: sw * 1.3 }),
    vText(13, 10, '24V', { fontSize: 4.6, align: 'center', color: theme.elec24V, bold: true, maxWidth: 26 }),
  ];
}

function buildPot0V(stroke: string, sw: number, theme: SchematicTheme): VectorPrimitive[] {
  const prims: VectorPrimitive[] = [
    vLine(13, 14, 13, 34, { stroke: theme.elec0V, strokeWidth: sw * 1.3 }),
    // IEC protective earth / 0V ground bars
    vLine(6, 14, 20, 14, { stroke: theme.elec0V, strokeWidth: sw * 1.4 }),
    vLine(9, 18, 17, 18, { stroke: theme.elec0V, strokeWidth: sw * 1.3 }),
    vLine(11, 22, 15, 22, { stroke: theme.elec0V, strokeWidth: sw * 1.2 }),
    vText(13, 31, '0V', { fontSize: 4.8, align: 'center', baseline: 'bottom', color: theme.elec0V, bold: true, maxWidth: 26 }),
  ];
  return prims;
}

function buildDcSource(
  w: number,
  h: number,
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.5;
  const active = (state?.voltageV ?? 24) > 1 || (state?.energized ?? true);
  const col = active ? theme.elec24V : theme.symbolStroke;
  const prims: VectorPrimitive[] = [
    vLine(cx, 0, cx, cy - 10, { stroke: col, strokeWidth: sw }),
    // Long positive plate + short negative plate (IEC battery/DC source)
    vLine(cx - 10, cy - 8, cx + 10, cy - 8, { stroke: col, strokeWidth: sw * 1.5 }),
    vLine(cx - 6, cy - 2, cx + 6, cy - 2, { stroke: col, strokeWidth: sw * 2.4 }),
    vLine(cx - 10, cy + 5, cx + 10, cy + 5, { stroke: col, strokeWidth: sw * 1.5 }),
    vLine(cx - 6, cy + 11, cx + 6, cy + 11, { stroke: col, strokeWidth: sw * 2.4 }),
    vLine(cx, cy + 12, cx, h, { stroke: theme.elec0V, strokeWidth: sw }),
    vText(cx - 13, cy - 8, '+', { fontSize: 8, align: 'right', baseline: 'middle', color: theme.elec24V, bold: true }),
    vText(cx - 13, cy + 10, '−', { fontSize: 8, align: 'right', baseline: 'middle', color: theme.elec0V, bold: true }),
  ];
  if (state?.voltageV !== undefined) {
    prims.push(
      vText(cx + 12, cy, formatMeasurement(state.voltageV, 'V', 1), {
        fontSize: 6,
        align: 'left',
        baseline: 'middle',
        color: theme.textPrimary,
      }),
    );
  }
  return prims;
}

function buildAcSource(
  w: number,
  h: number,
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.5;
  const r = 10;
  const col = isActuated(state) || (state?.voltageV ?? 0) > 1 ? theme.elec24V : theme.symbolStroke;
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const x = cx + t * 14;
    const y = cy - Math.sin(t * Math.PI * 2) * 4.5;
    pts.push({ x, y });
  }
  return [
    vLine(cx, 0, cx, cy - r, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vCircle(cx, cy, r, { stroke: col, fill: theme.symbolFill, strokeWidth: sw * 1.25 }),
    vPoly(pts, false, { stroke: col, strokeWidth: sw * 1.1 }),
    vLine(cx, cy + r, cx, h, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vText(cx - 14, cy, '~', { fontSize: 9, align: 'center', baseline: 'middle', color: col, bold: true }),
  ];
}

function buildWaveformGen(
  w: number,
  h: number,
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.5;
  const active = isActuated(state) || (state?.energized ?? false);
  const col = active ? theme.elecSignal : theme.symbolStroke;

  prims.push(
    // Horizontal output stem to port OUT (w, h/2)
    vLine(w * 0.84, cy, w, cy, { stroke: col, strokeWidth: sw * 1.15 }),
    vRect(4, 6, w - 8, h * 0.76, { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    // Sine wave icon inside
    vPoly(
      [
        { x: cx - 11, y: cy + 1.5 },
        { x: cx - 5.5, y: cy - 5 },
        { x: cx, y: cy + 4.5 },
        { x: cx + 5.5, y: cy - 4.5 },
        { x: cx + 11, y: cy + 2 },
      ],
      false,
      { stroke: col, strokeWidth: sw * 1.15 },
    ),
    vText(cx, 12, 'FUNC', { fontSize: 4.4, align: 'center', baseline: 'middle', color: theme.textMuted, bold: true }),
  );
  if (state?.voltageV !== undefined) {
    prims.push({
      kind: 'text',
      x: cx,
      y: h - 8.5,
      text: `${state.voltageV.toFixed(1)} V`,
      fontSize: 4.0,
      align: 'center',
      color: theme.textPrimary,
      bold: true,
      maxWidth: w - 10,
    });
  }
  return prims;
}

// ============================================================================
// Passive & Semiconductors (horizontal IEC 60617 orientation matching 1(0,h/2) — 2(w,h/2))
// ============================================================================

function buildResistor(w: number, h: number, sw: number, theme: SchematicTheme): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.5;
  const rw = Math.min(w * 0.54, 22);
  const rh = Math.min(h * 0.44, 11);
  return [
    vLine(0, cy, cx - rw / 2, cy, { stroke: theme.symbolStroke, strokeWidth: sw * 1.1 }),
    vRect(cx - rw / 2, cy - rh / 2, rw, rh, { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    vLine(cx + rw / 2, cy, w, cy, { stroke: theme.symbolStroke, strokeWidth: sw * 1.1 }),
  ];
}

function buildPotentiometer(w: number, h: number, sw: number, theme: SchematicTheme): VectorPrimitive[] {
  const cx = w * 0.36;
  const cy = h * 0.5;
  const rw = 10;
  const rh = 20;
  return [
    vLine(cx, 0, cx, cy - rh / 2, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vRect(cx - rw / 2, cy - rh / 2, rw, rh, { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    vLine(cx, cy + rh / 2, cx, h, { stroke: theme.symbolStroke, strokeWidth: sw }),
    // Wiper arrow entering from right port 2 (w, h/2)
    vLine(w, cy, cx + rw / 2 + 3, cy, { stroke: theme.symbolStroke, strokeWidth: sw }),
    ...arrowHead(cx + rw / 2, cy, Math.PI, 3.5, theme.symbolStroke, true, sw),
  ];
}

function buildCapacitor(w: number, h: number, sw: number, theme: SchematicTheme): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.5;
  const half = Math.min(9, h * 0.32);
  return [
    vLine(0, cy, cx - 3.5, cy, { stroke: theme.symbolStroke, strokeWidth: sw * 1.15 }),
    vLine(cx - 3.5, cy - half, cx - 3.5, cy + half, { stroke: theme.symbolStroke, strokeWidth: sw * 1.65 }),
    vLine(cx + 3.5, cy - half, cx + 3.5, cy + half, { stroke: theme.symbolStroke, strokeWidth: sw * 1.65 }),
    vLine(cx + 3.5, cy, w, cy, { stroke: theme.symbolStroke, strokeWidth: sw * 1.15 }),
  ];
}

function buildInductor(w: number, h: number, sw: number, theme: SchematicTheme): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.5;
  const prims: VectorPrimitive[] = [
    vLine(0, cy, cx - 14, cy, { stroke: theme.symbolStroke, strokeWidth: sw * 1.1 }),
    vLine(cx + 14, cy, w, cy, { stroke: theme.symbolStroke, strokeWidth: sw * 1.1 }),
  ];
  // Four semi-circular coil arcs (IEC horizontal inductor)
  for (let i = 0; i < 4; i++) {
    const xc = cx - 10.5 + i * 7;
    prims.push(vArc(xc, cy, 3.5, -Math.PI / 2, Math.PI / 2, { stroke: theme.symbolStroke, strokeWidth: sw * 1.25 }));
  }
  return prims;
}

function buildDiode(
  w: number,
  h: number,
  zener: boolean,
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.5;
  const on = isActuated(state) || Math.abs(state?.currentA ?? 0) > 0.01;
  const col = on ? theme.elec24V : theme.symbolStroke;
  const prims: VectorPrimitive[] = [
    vLine(0, cy, cx - 8, cy, { stroke: theme.symbolStroke, strokeWidth: sw * 1.1 }),
    // Anode triangle pointing right toward cathode bar (1 -> 2)
    vPoly(
      [
        { x: cx - 8, y: cy - 7 },
        { x: cx - 8, y: cy + 7 },
        { x: cx + 6, y: cy },
      ],
      true,
      { stroke: col, fill: on ? theme.energizedFill : theme.symbolFill, strokeWidth: sw * 1.25 },
    ),
    vLine(cx + 6, cy, w, cy, { stroke: theme.symbolStroke, strokeWidth: sw * 1.1 }),
  ];
  if (zener) {
    prims.push(
      vPoly(
        [
          { x: cx + 2, y: cy - 10 },
          { x: cx + 6, y: cy - 7 },
          { x: cx + 6, y: cy + 7 },
          { x: cx + 10, y: cy + 10 },
        ],
        false,
        { stroke: col, strokeWidth: sw * 1.35 },
      ),
    );
  } else {
    prims.push(vLine(cx + 6, cy - 7, cx + 6, cy + 7, { stroke: col, strokeWidth: sw * 1.45 }));
  }
  return prims;
}

function buildLed(w: number, h: number, state: ComponentRuntimeState | undefined, sw: number, theme: SchematicTheme): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.5;
  const on = isActuated(state) || Math.abs(state?.currentA ?? 0) > 0.001;
  const col = on ? theme.elec24V : theme.symbolStroke;
  const prims: VectorPrimitive[] = [
    vLine(0, cy, cx - 8, cy, { stroke: theme.symbolStroke, strokeWidth: sw * 1.1 }),
    vPoly(
      [
        { x: cx - 8, y: cy - 7 },
        { x: cx - 8, y: cy + 7 },
        { x: cx + 6, y: cy },
      ],
      true,
      { stroke: col, fill: on ? theme.lampOnFill : theme.symbolFill, strokeWidth: sw * 1.25 },
    ),
    vLine(cx + 6, cy - 7, cx + 6, cy + 7, { stroke: col, strokeWidth: sw * 1.45 }),
    vLine(cx + 6, cy, w, cy, { stroke: theme.symbolStroke, strokeWidth: sw * 1.1 }),
  ];
  // Outward light rays top-right
  const rayColor = on ? theme.energizedStroke : theme.symbolStroke;
  for (let i = 0; i < 2; i++) {
    const ox = cx + 2 + i * 4;
    const oy = cy - 7 - i * 1.5;
    prims.push(
      ...directedArrow(ox, oy, ox + 4.5, oy - 4.5, rayColor, true, on ? sw * 1.15 : sw * 0.85, 2.4),
    );
  }
  if (on) {
    prims.push(
      vCircle(cx, cy, 12, { stroke: theme.energizedGlow, fill: 'none', strokeWidth: 1.1, dash: [2, 2] }),
    );
  }
  return prims;
}

function buildFuse(w: number, h: number, state: ComponentRuntimeState | undefined, sw: number, theme: SchematicTheme): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.5;
  const blown = (state?.faultActive ?? false) || (state?.faultTripped ?? false);
  const prims: VectorPrimitive[] = [
    vLine(0, cy, cx - 12, cy, { stroke: theme.symbolStroke, strokeWidth: sw * 1.1 }),
    vRect(cx - 12, cy - 4.5, 24, 9, { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: sw * 1.15 }),
    vLine(cx + 12, cy, w, cy, { stroke: theme.symbolStroke, strokeWidth: sw * 1.1 }),
  ];
  if (blown) {
    prims.push(
      vLine(cx - 12, cy, cx - 2, cy, { stroke: theme.faultColor, strokeWidth: sw }),
      vLine(cx + 2, cy, cx + 12, cy, { stroke: theme.faultColor, strokeWidth: sw }),
      vLine(cx - 3, cy - 4, cx + 3, cy + 4, { stroke: theme.faultColor, strokeWidth: sw * 1.3 }),
      vLine(cx + 3, cy - 4, cx - 3, cy + 4, { stroke: theme.faultColor, strokeWidth: sw * 1.3 }),
    );
  } else {
    prims.push(vLine(cx - 12, cy, cx + 12, cy, { stroke: theme.symbolStroke, strokeWidth: sw }));
  }
  return prims;
}

// ============================================================================
// Switches, Contacts & Sensors (Horizontal IEC 60617 layout matching catalog ports)
// ============================================================================

function buildSwitchContact(
  w: number,
  h: number,
  kind: 'NO' | 'NC' | 'CO',
  actuated: boolean,
  manualStyle: 'pb' | 'detent' | 'mushroom' | 'contact' | 'limit' | 'none',
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cy = h * 0.52;
  const prims: VectorPrimitive[] = [];
  const closed = kind === 'NC' ? !actuated : actuated;
  const col = closed ? theme.elec24V : theme.symbolStroke;

  if (kind === 'CO') {
    // Horizontal changeover: common left (0, cy), NC top-right (w, h*0.32), NO bot-right (w, h*0.78)
    const leftX = 8;
    const topY = h * 0.3;
    const botY = h * 0.74;
    const rightX = w - 8;
    prims.push(
      vLine(0, cy, leftX, cy, { stroke: theme.symbolStroke, strokeWidth: sw * 1.15 }),
      vLine(rightX, topY, w, topY, { stroke: theme.symbolStroke, strokeWidth: sw * 1.0 }),
      vLine(rightX, botY, w, botY, { stroke: theme.symbolStroke, strokeWidth: sw * 1.0 }),
      vLine(leftX, cy, rightX - 1, actuated ? botY : topY, { stroke: actuated ? theme.elec24V : theme.symbolStroke, strokeWidth: sw * 1.35 }),
      vCircle(leftX, cy, 1.8, { stroke: theme.symbolStroke, fill: theme.elec24V, strokeWidth: sw }),
      vCircle(rightX, topY, 1.8, { stroke: theme.symbolStroke, fill: !actuated ? theme.elec24V : theme.symbolFill, strokeWidth: sw }),
      vCircle(rightX, botY, 1.8, { stroke: theme.symbolStroke, fill: actuated ? theme.elec24V : theme.symbolFill, strokeWidth: sw }),
    );
    void state;
    return prims;
  }

  // Horizontal NO / NC contact between port 1 (0, cy) and port 2 (w, cy)
  const leftX = 8;
  const rightX = w - 8;
  const closedTipY = cy;
  const openTipY = cy - Math.min(7.5, h * 0.26);
  const bladeTipY = closed ? closedTipY : openTipY;

  prims.push(
    vLine(0, cy, leftX, cy, { stroke: theme.symbolStroke, strokeWidth: sw * 1.15 }),
    vLine(rightX, cy, w, cy, { stroke: col, strokeWidth: sw * 1.15 }),
    // Horizontal blade pivoting at left terminal
    vLine(leftX, cy, rightX - 1, bladeTipY, { stroke: col, strokeWidth: sw * 1.45 }),
    vCircle(leftX, cy, 1.8, { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: sw }),
    vCircle(rightX, cy, 1.8, {
      stroke: col,
      fill: closed ? theme.elec24V : theme.symbolFill,
      strokeWidth: sw,
    }),
  );

  if (manualStyle === 'pb') {
    // Manual pushbutton T-rod above blade center with dashed actuator link
    const bx = (leftX + rightX) * 0.5;
    prims.push(
      vLine(bx, cy - 5, bx, cy - 13, { stroke: theme.symbolStroke, strokeWidth: sw * 0.85, dash: [2, 1.5] }),
      vLine(bx - 5, cy - 13, bx + 5, cy - 13, { stroke: theme.symbolStroke, strokeWidth: sw * 1.2 }),
    );
  } else if (manualStyle === 'detent') {
    // Detent button with notch on top
    const bx = (leftX + rightX) * 0.5;
    prims.push(
      vLine(bx, cy - 5, bx, cy - 13, { stroke: theme.symbolStroke, strokeWidth: sw * 0.85, dash: [2, 1.5] }),
      vPoly(
        [
          { x: bx - 6, y: cy - 13 },
          { x: bx - 3, y: cy - 16 },
          { x: bx + 3, y: cy - 16 },
          { x: bx + 6, y: cy - 13 },
          { x: bx + 6, y: cy - 11 },
          { x: bx - 6, y: cy - 11 },
        ],
        true,
        { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: sw * 1.05 },
      ),
    );
  } else if (manualStyle === 'mushroom') {
    // Red emergency stop mushroom cap above contact
    const bx = (leftX + rightX) * 0.5;
    prims.push(
      vLine(bx, cy - 5, bx, cy - 12, { stroke: theme.symbolStroke, strokeWidth: sw * 0.9, dash: [2, 1.5] }),
      vArc(bx, cy - 12, 6.5, Math.PI, 0, { stroke: theme.faultColor, fill: theme.faultColor, strokeWidth: sw * 1.2 }),
      vLine(bx - 6.5, cy - 12, bx + 6.5, cy - 12, { stroke: theme.faultColor, strokeWidth: sw * 1.1 }),
      vText(bx, 6.5, 'E-STOP', { fontSize: 3.8, align: 'center', baseline: 'top', color: theme.faultColor, bold: true }),
    );
  } else if (manualStyle === 'limit') {
    // Roller lever actuator on top
    const bx = (leftX + rightX) * 0.5;
    prims.push(
      vLine(bx, cy - 5, bx, cy - 12, { stroke: theme.symbolStroke, strokeWidth: sw * 0.85, dash: [2, 1.5] }),
      vCircle(bx, cy - 14, 3.2, { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: sw }),
    );
  }

  return prims;
}

function buildProxSensor(
  w: number,
  h: number,
  kind: 'mag' | 'ind' | 'cap' | 'opt',
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w * 0.46;
  const cy = h * 0.5;
  const active = isActuated(state);
  const col = active ? theme.digitalActive : theme.symbolStroke;
  const prims: VectorPrimitive[] = [
    vRect(cx - 10, cy - 10, 20, 20, { stroke: col, fill: active ? theme.activeActionFill : theme.symbolFill, strokeWidth: sw * 1.15 }),
    // Supply +24V (left top), 0V (left bottom), OUT (right middle)
    vLine(0, h * 0.32, cx - 10, h * 0.32, { stroke: theme.elec24V, strokeWidth: sw * 0.95 }),
    vLine(0, h * 0.68, cx - 10, h * 0.68, { stroke: theme.elec0V, strokeWidth: sw * 0.95 }),
    vLine(cx + 10, cy, w, cy, { stroke: col, strokeWidth: sw * 1.15 }),
  ];

  if (kind === 'mag') {
    prims.push(
      vPoly(
        [
          { x: cx, y: cy - 6.5 },
          { x: cx + 5.5, y: cy },
          { x: cx, y: cy + 6.5 },
          { x: cx - 5.5, y: cy },
        ],
        true,
        { stroke: col, fill: theme.symbolFill, strokeWidth: sw },
      ),
    );
  } else if (kind === 'ind') {
    prims.push(
      vArc(cx - 3, cy, 3.5, -Math.PI / 2, Math.PI / 2, { stroke: col, strokeWidth: sw }),
      vArc(cx, cy, 3.5, -Math.PI / 2, Math.PI / 2, { stroke: col, strokeWidth: sw }),
      vText(cx, cy, 'IND', { fontSize: 3.6, align: 'center', baseline: 'middle', color: col, bold: true }),
    );
  } else if (kind === 'cap') {
    prims.push(
      vLine(cx - 3.5, cy - 5.5, cx - 3.5, cy + 5.5, { stroke: col, strokeWidth: sw * 1.5 }),
      vLine(cx + 3.5, cy - 5.5, cx + 3.5, cy + 5.5, { stroke: col, strokeWidth: sw * 1.5 }),
      vLine(cx - 6.5, cy, cx - 3.5, cy, { stroke: col, strokeWidth: sw }),
      vLine(cx + 3.5, cy, cx + 6.5, cy, { stroke: col, strokeWidth: sw }),
    );
  } else {
    prims.push(
      vLine(cx - 3, cy - 5.5, cx + 7, cy, { stroke: col, strokeWidth: sw, dash: [2, 1.5] }),
      vLine(cx - 3, cy + 5.5, cx + 7, cy, { stroke: col, strokeWidth: sw, dash: [2, 1.5] }),
      vCircle(cx - 3, cy, 2.2, { fill: active ? theme.lampOnFill : theme.symbolFill, stroke: col, strokeWidth: sw }),
    );
  }
  return prims;
}

function buildPressureSwitch(
  w: number,
  h: number,
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.46;
  const active = isActuated(state) || (state?.pressureBar ?? 0) > 2;
  const col = active ? theme.digitalActive : theme.symbolStroke;
  return [
    vLine(cx, 0, cx, cy - 12, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vCircle(cx, cy, 12, { stroke: col, fill: active ? theme.activeActionFill : theme.symbolFill, strokeWidth: sw * 1.2 }),
    // Pressure inlet bottom + piston stem + switch contact
    vLine(cx, cy + 12, cx, h, { stroke: theme.wireWorking, strokeWidth: sw * 1.2 }),
    vLine(cx, cy + 12, cx, cy + 2, { stroke: theme.wireWorking, strokeWidth: sw }),
    vLine(cx - 6, cy - 4, cx + 6, cy - 4, { stroke: col, strokeWidth: sw }),
    vLine(cx, cy - 4, active ? cx + 6 : cx - 3, cy - 10, { stroke: col, strokeWidth: sw * 1.2 }),
    vText(cx, 4, 'PS', { fontSize: 5.5, align: 'center', baseline: 'top', color: theme.textMuted, bold: true }),
  ];
}

function buildPosTransmitter(
  w: number,
  h: number,
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.48;
  const prims: VectorPrimitive[] = [
    vRect(cx - 12, cy - 11, 24, 22, { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    // Potentiometer/encoder probe symbol inside
    vLine(cx - 7, cy, cx + 7, cy, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vPoly(
      [
        { x: cx - 4, y: cy + 6 },
        { x: cx, y: cy - 5 },
        { x: cx + 4, y: cy + 6 },
      ],
      true,
      { stroke: theme.elecSignal, fill: theme.symbolFill, strokeWidth: sw * 0.95 },
    ),
    vLine(cx, cy + 11, cx, h, { stroke: theme.elecSignal, strokeWidth: sw, dash: [2.5, 1.8] }),
  ];
  if (state?.positionMm !== undefined) {
    prims.push(
      vText(cx, cy, `${state.positionMm.toFixed(1)} mm`, {
        fontSize: 5.2,
        align: 'center',
        baseline: 'middle',
        color: theme.textPrimary,
      }),
    );
  }
  return prims;
}

// ============================================================================
// Relays, Coils & Actuators
// ============================================================================

function buildRelayCoil(
  w: number,
  h: number,
  mode: 'std' | 'ton' | 'tof' | 'counter' | 'latch' | 'safety',
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.5;
  const rw = Math.min(w * 0.52, 22);
  const rh = Math.min(h * 0.5, 26);
  const on = isActuated(state);
  const strokeCol = on ? theme.coilOnStroke : theme.symbolStroke;
  const fillCol = on ? theme.coilOnFill : theme.symbolFill;

  const prims: VectorPrimitive[] = [
    vLine(cx, 0, cx, cy - rh / 2, { stroke: strokeCol, strokeWidth: sw * 1.15 }),
    vRect(cx - rw / 2, cy - rh / 2, rw, rh, { stroke: strokeCol, fill: fillCol, strokeWidth: sw * 1.3 }),
    vLine(cx, cy + rh / 2, cx, h, { stroke: strokeCol, strokeWidth: sw * 1.15 }),
  ];

  if (mode === 'ton') {
    // IEC TON: X diagonal cross inside coil box
    prims.push(
      vLine(cx - rw / 2 + 2, cy - rh / 2 + 2, cx + rw / 2 - 2, cy + rh / 2 - 2, { stroke: strokeCol, strokeWidth: sw }),
      vLine(cx + rw / 2 - 2, cy - rh / 2 + 2, cx - rw / 2 + 2, cy + rh / 2 - 2, { stroke: strokeCol, strokeWidth: sw }),
    );
  } else if (mode === 'tof') {
    // IEC TOF: solid filled inner corner / hatched bottom-left
    prims.push(
      vPoly(
        [
          { x: cx - rw / 2 + 2, y: cy - rh / 2 + 2 },
          { x: cx - rw / 2 + 2, y: cy + rh / 2 - 2 },
          { x: cx + rw / 2 - 2, y: cy + rh / 2 - 2 },
        ],
        true,
        { stroke: 'none', fill: strokeCol },
      ),
    );
  } else if (mode === 'counter') {
    prims.push(
      vText(cx, cy, String(state?.count ?? 0), {
        fontSize: 8,
        align: 'center',
        baseline: 'middle',
        color: strokeCol,
        bold: true,
      }),
    );
  } else if (mode === 'latch') {
    prims.push(
      vLine(cx - rw / 2, cy, cx + rw / 2, cy, { stroke: strokeCol, strokeWidth: sw }),
      vText(cx, cy - 4, 'L', { fontSize: 7, align: 'center', baseline: 'middle', color: strokeCol, bold: true }),
    );
  } else if (mode === 'safety') {
    prims.push(
      vText(cx, cy, 'PNOZ', {
        fontSize: 6,
        align: 'center',
        baseline: 'middle',
        color: on ? theme.faultColor : strokeCol,
        bold: true,
      }),
    );
  } else {
    // Standard relay coil diagonal bar
    prims.push(
      vLine(cx - rw / 2 + 2, cy + rh / 2 - 2, cx + rw / 2 - 2, cy - rh / 2 + 2, {
        stroke: strokeCol,
        strokeWidth: sw,
      }),
    );
  }

  if (on) {
    prims.push(vCircle(cx, cy, Math.max(rw, rh) * 0.72, {
      stroke: theme.energizedGlow,
      fill: 'none',
      strokeWidth: 1,
      dash: [2, 2],
    }));
  }
  return prims;
}

function buildSolenoid(
  w: number,
  h: number,
  proportional: boolean,
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.5;
  const rw = Math.min(w * 0.54, 24);
  const rh = Math.min(h * 0.42, 22);
  const on = isActuated(state);
  const col = on ? theme.coilOnStroke : theme.symbolStroke;

  const prims: VectorPrimitive[] = [
    vLine(cx, 0, cx, cy - rh / 2, { stroke: col, strokeWidth: sw }),
    vRect(cx - rw / 2, cy - rh / 2, rw, rh, {
      stroke: col,
      fill: on ? theme.coilOnFill : theme.symbolFill,
      strokeWidth: sw * 1.3,
    }),
    // IEC solenoid diagonal slash
    vLine(cx - rw / 2 + 2, cy + rh / 2 - 2, cx + rw / 2 - 2, cy - rh / 2 + 2, {
      stroke: col,
      strokeWidth: sw * 1.05,
    }),
    vLine(cx, cy + rh / 2, cx, h, { stroke: col, strokeWidth: sw }),
  ];

  if (proportional) {
    prims.push(
      ...directedArrow(cx + rw / 2 + 3, cy + rh / 2 + 3, cx - rw / 2 - 3, cy - rh / 2 - 3, theme.elec24V, true, sw, 3.2),
    );
  }
  return prims;
}

function buildLamp(
  w: number,
  h: number,
  blinking: boolean,
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.48;
  const r = Math.min(w, h) * 0.28;
  const on = isActuated(state) || (state?.voltageV ?? 0) > 5;
  const col = on ? theme.lampOnStroke : theme.symbolStroke;

  const prims: VectorPrimitive[] = [
    vLine(cx, 0, cx, cy - r, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vLine(cx, cy + r, cx, h, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vCircle(cx, cy, r, {
      stroke: col,
      fill: on ? theme.lampOnFill : theme.symbolFill,
      strokeWidth: on ? sw * 1.55 : sw * 1.25,
    }),
    // IEC X cross inside circle
    vLine(cx - r * 0.71, cy - r * 0.71, cx + r * 0.71, cy + r * 0.71, {
      stroke: col,
      strokeWidth: sw * 1.1,
    }),
    vLine(cx + r * 0.71, cy - r * 0.71, cx - r * 0.71, cy + r * 0.71, {
      stroke: col,
      strokeWidth: sw * 1.1,
    }),
  ];

  if (on) {
    // Light emission rays around circle
    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI) / 3 + Math.PI / 6;
      const x1 = cx + Math.cos(ang) * (r + 3);
      const y1 = cy + Math.sin(ang) * (r + 3);
      const x2 = x1 + Math.cos(ang) * 4;
      const y2 = y1 + Math.sin(ang) * 4;
      prims.push(vLine(x1, y1, x2, y2, { stroke: theme.energizedStroke, strokeWidth: sw }));
    }
  }

  if (blinking) {
    prims.push(
      vText(cx + r + 2, cy - r, '↻', {
        fontSize: 8,
        align: 'left',
        color: on ? theme.energizedStroke : theme.textMuted,
        bold: true,
      }),
    );
  }
  return prims;
}

function buildBuzzer(
  w: number,
  h: number,
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.5;
  const on = isActuated(state);
  const col = on ? theme.coilOnStroke : theme.symbolStroke;
  const prims: VectorPrimitive[] = [
    vLine(cx, 0, cx, cy - 10, { stroke: col, strokeWidth: sw }),
    vPoly(
      [
        { x: cx - 8, y: cy - 10 },
        { x: cx + 8, y: cy - 10 },
        { x: cx + 14, y: cy + 10 },
        { x: cx - 14, y: cy + 10 },
      ],
      true,
      { stroke: col, fill: on ? theme.lampOnFill : theme.symbolFill, strokeWidth: sw * 1.25 },
    ),
    vLine(cx, cy + 10, cx, h, { stroke: col, strokeWidth: sw }),
  ];
  // Sound wave arcs on right
  const waveCol = on ? theme.energizedStroke : theme.symbolStroke;
  prims.push(
    vArc(cx + 15, cy, 7, -0.65, 0.65, { stroke: waveCol, strokeWidth: sw }),
    vArc(cx + 15, cy, 11, -0.65, 0.65, { stroke: waveCol, strokeWidth: sw * 0.9 }),
  );
  return prims;
}

function buildElectricMotor(
  w: number,
  h: number,
  ac: boolean,
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.48;
  const r = Math.min(w, h) * 0.29;
  const on = isActuated(state) || Math.abs(state?.rpm ?? 0) > 1;
  const col = on ? theme.elec24V : theme.symbolStroke;

  const prims: VectorPrimitive[] = [
    vLine(cx, 0, cx, cy - r, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vLine(cx, cy + r, cx, h, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vCircle(cx, cy, r, { stroke: col, fill: on ? theme.energizedFill : theme.symbolFill, strokeWidth: sw * 1.3 }),
    vText(cx, cy - (ac ? 2 : 0), ac ? 'M' : 'M', {
      fontSize: 10,
      align: 'center',
      baseline: 'middle',
      color: col,
      bold: true,
    }),
  ];

  if (ac) {
    prims.push(
      vText(cx, cy + 5.5, '3~', {
        fontSize: 6.5,
        align: 'center',
        baseline: 'middle',
        color: col,
        bold: true,
      }),
    );
  } else {
    // DC brushes on left/right sides
    prims.push(
      vRect(cx - r - 2.5, cy - 2.5, 3, 5, { fill: col, stroke: col }),
      vRect(cx + r - 0.5, cy - 2.5, 3, 5, { fill: col, stroke: col }),
    );
  }

  // Rotating shaft angle indicator
  const ang = (((state?.angleDeg ?? (on ? 35 : 0)) * Math.PI) / 180) - Math.PI / 2;
  const p1 = { x: cx + Math.cos(ang) * (r * 0.85), y: cy + Math.sin(ang) * (r * 0.85) };
  const p2 = { x: cx - Math.cos(ang) * (r * 0.85), y: cy - Math.sin(ang) * (r * 0.85) };
  prims.push(
    vLine(p1.x, p1.y, p2.x, p2.y, { stroke: col, strokeWidth: sw * 0.9 }),
  );
  return prims;
}

// ============================================================================
// Control & Measuring Instruments
// ============================================================================

function buildPidBlock(
  w: number,
  h: number,
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const active = isActuated(state) || Math.abs(state?.voltageV ?? 0) > 0.5;
  const col = active ? theme.elecSignal : theme.symbolStroke;
  const prims: VectorPrimitive[] = [
    vRect(4, 5, w - 8, h - 14, { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    // Inputs on left, output on right
    vLine(0, h * 0.28, 4, h * 0.28, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vLine(0, h * 0.36, 4, h * 0.36, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vLine(w - 4, h * 0.3, w, h * 0.3, { stroke: col, strokeWidth: sw }),
    vLine(w * 0.5, h - 9, w * 0.5, h - 1, { stroke: theme.elecSignal, strokeWidth: sw }),
    vText(w * 0.5, h * 0.38, 'PID', {
      fontSize: 9.5,
      align: 'center',
      baseline: 'middle',
      color: col,
      bold: true,
    }),
    vText(6, h * 0.24, 'SP', { fontSize: 5, align: 'left', color: theme.textMuted }),
    vText(6, h * 0.42, 'PV', { fontSize: 5, align: 'left', color: theme.textMuted }),
    vText(w - 6, h * 0.24, 'OUT', { fontSize: 5, align: 'right', color: theme.textMuted }),
  ];
  if (state?.controlSignal !== undefined) {
    prims.push({
      kind: 'text',
      x: w * 0.5,
      y: h * 0.68,
      text: `${(state.controlSignal * 10).toFixed(1)} V`,
      fontSize: 4.2,
      align: 'center',
      color: theme.textPrimary,
      bold: true,
      maxWidth: Math.max(26, w * 0.72),
    });
  }
  return prims;
}

function buildComparator(
  w: number,
  h: number,
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.46;
  const r = Math.min(w, h) * 0.28;
  const out = isActuated(state);
  const col = out ? theme.digitalActive : theme.symbolStroke;
  return [
    vCircle(cx, cy, r, { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    vLine(0, cy - 4, cx - r * 0.85, cy - 4, { stroke: theme.symbolStroke, strokeWidth: sw * 0.9 }),
    vLine(0, cy + 4, cx - r * 0.85, cy + 4, { stroke: theme.symbolStroke, strokeWidth: sw * 0.9 }),
    vLine(cx + r, cy, w, cy, { stroke: col, strokeWidth: sw * 1.25 }),
    vText(cx, cy, '>', { fontSize: 11, align: 'center', baseline: 'middle', color: col, bold: true }),
  ];
}

function buildSignalConverter(
  w: number,
  h: number,
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.48;
  const active = isActuated(state);
  return [
    vRect(5, 5, w - 10, h - 16, { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    vLine(0, cy, 5, cy, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vLine(w - 5, cy, w, cy, { stroke: active ? theme.elecSignal : theme.symbolStroke, strokeWidth: sw }),
    vLine(cx, h - 11, cx, h - 1, { stroke: theme.elecSignal, strokeWidth: sw }),
    vText(cx, cy, 'V/I', { fontSize: 8.5, align: 'center', baseline: 'middle', color: active ? theme.elec24V : theme.symbolStroke, bold: true }),
    vText(cx, cy + 6, '0-10V', { fontSize: 4.5, align: 'center', baseline: 'middle', color: theme.textMuted }),
  ];
}

function buildMeter(
  w: number,
  h: number,
  kind: 'V' | 'A' | 't',
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.45;
  const r = Math.min(w, h) * 0.28;
  const active = Math.abs(state?.voltageV ?? state?.currentA ?? state?.timerElapsedS ?? 0) > 0.001;
  const col = active ? theme.elec24V : theme.symbolStroke;

  const prims: VectorPrimitive[] = [
    vLine(cx, 0, cx, cy - r, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vLine(cx, cy + r, cx, h, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vCircle(cx, cy, r, { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: sw * 1.25 }),
    vText(cx, cy, kind, {
      fontSize: kind === 't' ? 10 : 11,
      align: 'center',
      baseline: 'middle',
      color: col,
      bold: true,
    }),
  ];

  let readout = '';
  if (kind === 'V' && state?.voltageV !== undefined) {
    readout = formatMeasurement(state.voltageV, 'V', 1);
  } else if (kind === 'A' && state?.currentA !== undefined) {
    readout = formatMeasurement(state.currentA, 'A', 2);
  } else if (kind === 't' && state?.timerElapsedS !== undefined) {
    readout = formatMeasurement(state.timerElapsedS, 's', 2);
  }
  if (readout) {
    prims.push({
      kind: 'text',
      x: cx,
      y: h * 0.86,
      text: readout,
      fontSize: 4.1,
      align: 'center',
      color: theme.textPrimary,
      bold: true,
      maxWidth: Math.max(24, w * 0.78),
      halo: true,
    });
  }
  return prims;
}

function buildOscilloscopeProbe(
  w: number,
  h: number,
  state: ComponentRuntimeState | undefined,
  sw: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const cx = w / 2;
  const cy = h * 0.46;
  const r = Math.min(w, h) * 0.26;
  const active = (state?.voltageV ?? 0) !== 0 || (state?.energized ?? false);
  const col = active ? theme.elecSignal : theme.symbolStroke;
  return [
    vLine(cx, 0, cx, cy - r, { stroke: theme.symbolStroke, strokeWidth: sw }),
    vCircle(cx, cy, r, { stroke: col, fill: theme.symbolFill, strokeWidth: sw * 1.25 }),
    // Mini waveform icon
    vPoly(
      [
        { x: cx - r * 0.65, y: cy + 2 },
        { x: cx - r * 0.32, y: cy - 5 },
        { x: cx, y: cy + 4 },
        { x: cx + r * 0.32, y: cy - 5 },
        { x: cx + r * 0.65, y: cy + 2 },
      ],
      false,
      { stroke: col, strokeWidth: sw * 1.1 },
    ),
    // Probe needle tip downward
    vLine(cx, cy + r, cx, h - 1, { stroke: col, strokeWidth: sw * 1.3 }),
  ];
}

function buildElectricCorePrimitives(
  comp: ComponentInstance,
  state?: ComponentRuntimeState,
  theme: SchematicTheme = LIGHT_THEME,
): VectorPrimitive[] {
  const w = comp.width;
  const h = comp.height;
  const sw = 1.35;
  const stroke = theme.symbolStroke;
  const actuated = isActuated(state);

  switch (comp.typeId) {
    // Sources
    case 'elec.pot_24v':
      return buildPot24V(stroke, sw, theme);
    case 'elec.pot_0v':
      return buildPot0V(stroke, sw, theme);
    case 'elec.dc_source':
      return buildDcSource(w, h, state, sw, theme);
    case 'elec.ac_source':
      return buildAcSource(w, h, state, sw, theme);
    case 'elec.waveform_gen':
      return buildWaveformGen(w, h, state, sw, theme);
    case 'elec.junction':
      return [
        vCircle(w / 2, h / 2, 4.5, { stroke: theme.elec24V, fill: theme.elec24V, strokeWidth: sw }),
      ];

    // Passive & semiconductors
    case 'elec.resistor':
      return buildResistor(w, h, sw, theme);
    case 'elec.potentiometer':
      return buildPotentiometer(w, h, sw, theme);
    case 'elec.capacitor':
      return buildCapacitor(w, h, sw, theme);
    case 'elec.inductor':
      return buildInductor(w, h, sw, theme);
    case 'elec.diode':
      return buildDiode(w, h, false, state, sw, theme);
    case 'elec.zener_diode':
      return buildDiode(w, h, true, state, sw, theme);
    case 'elec.led':
      return buildLed(w, h, state, sw, theme);
    case 'elec.fuse':
      return buildFuse(w, h, state, sw, theme);

    // Switches & Sensors
    case 'elec.switch_no_pb':
      return buildSwitchContact(w, h, 'NO', actuated, 'pb', state, sw, theme);
    case 'elec.switch_nc_pb':
      return buildSwitchContact(w, h, 'NC', actuated, 'pb', state, sw, theme);
    case 'elec.switch_no_detent':
      return buildSwitchContact(w, h, 'NO', actuated, 'detent', state, sw, theme);
    case 'elec.switch_nc_detent':
      return buildSwitchContact(w, h, 'NC', actuated, 'detent', state, sw, theme);
    case 'elec.switch_co_pb':
      return buildSwitchContact(w, h, 'CO', actuated, 'pb', state, sw, theme);
    case 'elec.estop_mushroom':
      return buildSwitchContact(w, h, 'NC', actuated, 'mushroom', state, sw, theme);
    case 'elec.contact_no':
      return buildSwitchContact(w, h, 'NO', actuated, 'none', state, sw, theme);
    case 'elec.contact_nc':
      return buildSwitchContact(w, h, 'NC', actuated, 'none', state, sw, theme);
    case 'elec.contact_co':
      return buildSwitchContact(w, h, 'CO', actuated, 'none', state, sw, theme);
    case 'elec.limit_no':
      return buildSwitchContact(w, h, 'NO', actuated, 'limit', state, sw, theme);
    case 'elec.limit_nc':
      return buildSwitchContact(w, h, 'NC', actuated, 'limit', state, sw, theme);
    case 'elec.prox_mag':
      return buildProxSensor(w, h, 'mag', state, sw, theme);
    case 'elec.prox_ind':
      return buildProxSensor(w, h, 'ind', state, sw, theme);
    case 'elec.prox_cap':
      return buildProxSensor(w, h, 'cap', state, sw, theme);
    case 'elec.prox_opt':
      return buildProxSensor(w, h, 'opt', state, sw, theme);
    case 'elec.pressure_switch':
      return buildPressureSwitch(w, h, state, sw, theme);
    case 'elec.pos_transmitter':
      return buildPosTransmitter(w, h, state, sw, theme);

    // Relays, Coils & Actuators
    case 'elec.relay':
      return buildRelayCoil(w, h, 'std', state, sw, theme);
    case 'elec.relay_ton':
      return buildRelayCoil(w, h, 'ton', state, sw, theme);
    case 'elec.relay_tof':
      return buildRelayCoil(w, h, 'tof', state, sw, theme);
    case 'elec.relay_counter':
      return buildRelayCoil(w, h, 'counter', state, sw, theme);
    case 'elec.relay_latch':
      return buildRelayCoil(w, h, 'latch', state, sw, theme);
    case 'elec.safety_relay':
      return buildRelayCoil(w, h, 'safety', state, sw, theme);
    case 'elec.solenoid':
      return buildSolenoid(w, h, false, state, sw, theme);
    case 'elec.solenoid_prop':
      return buildSolenoid(w, h, true, state, sw, theme);
    case 'elec.lamp':
      return buildLamp(w, h, false, state, sw, theme);
    case 'elec.blinking_lamp':
      return buildLamp(w, h, true, state, sw, theme);
    case 'elec.buzzer':
      return buildBuzzer(w, h, state, sw, theme);
    case 'elec.dc_motor':
      return buildElectricMotor(w, h, false, state, sw, theme);
    case 'elec.ac_motor':
      return buildElectricMotor(w, h, true, state, sw, theme);

    // Control & measuring instruments
    case 'elec.pid_controller':
      return buildPidBlock(w, h, state, sw, theme);
    case 'elec.comparator':
      return buildComparator(w, h, state, sw, theme);
    case 'elec.signal_converter':
      return buildSignalConverter(w, h, state, sw, theme);
    case 'elec.voltmeter':
      return buildMeter(w, h, 'V', state, sw, theme);
    case 'elec.ammeter':
      return buildMeter(w, h, 'A', state, sw, theme);
    case 'elec.stopwatch':
      return buildMeter(w, h, 't', state, sw, theme);
    case 'elec.oscilloscope_probe':
      return buildOscilloscopeProbe(w, h, state, sw, theme);

    default:
      return [];
  }
}

/**
 * Adds clean horizontal/vertical lead stubs from actual catalog port coordinates to the nearest
 * drawn symbol primitive so every wire visually terminates cleanly on the component body.
 */
function addBoundaryLeadStubs(
  comp: ComponentInstance,
  prims: VectorPrimitive[],
  theme: SchematicTheme,
): VectorPrimitive[] {
  if (prims.length === 0) return prims;
  const ports = getComponentPorts(comp);
  if (ports.length === 0) return prims;

  const segs: Array<[Point2D, Point2D]> = [];
  const pts: Point2D[] = [];
  for (const p of prims) {
    if (p.kind === 'line') {
      segs.push([{ x: p.x1, y: p.y1 }, { x: p.x2, y: p.y2 }]);
      pts.push({ x: p.x1, y: p.y1 }, { x: p.x2, y: p.y2 });
    } else if (p.kind === 'polyline') {
      for (const q of p.points) pts.push(q);
      for (let i = 0; i < p.points.length - 1; i++) segs.push([p.points[i]!, p.points[i + 1]!]);
      if (p.closed && p.points.length > 2) segs.push([p.points[p.points.length - 1]!, p.points[0]!]);
    } else if (p.kind === 'rect') {
      const c1 = { x: p.x, y: p.y };
      const c2 = { x: p.x + p.width, y: p.y };
      const c3 = { x: p.x + p.width, y: p.y + p.height };
      const c4 = { x: p.x, y: p.y + p.height };
      segs.push([c1, c2], [c2, c3], [c3, c4], [c4, c1]);
      pts.push(c1, c2, c3, c4);
    } else if (p.kind === 'circle') {
      pts.push({ x: p.cx, y: p.cy });
      segs.push([
        { x: p.cx - p.r, y: p.cy },
        { x: p.cx + p.r, y: p.cy },
      ]);
    }
  }
  if (pts.length === 0) return prims;

  const distToSeg = (pt: Point2D, a: Point2D, b: Point2D): number => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return Math.hypot(pt.x - a.x, pt.y - a.y);
    const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
    return Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy));
  };

  const extra: VectorPrimitive[] = [];
  for (const port of ports) {
    let minD = Infinity;
    for (const q of pts) {
      minD = Math.min(minD, Math.hypot(q.x - port.x, q.y - port.y));
    }
    for (const [a, b] of segs) {
      minD = Math.min(minD, distToSeg(port, a, b));
    }
    if (minD <= 3.2) continue;

    // Snap inward horizontally for left/right boundary ports, vertically for top/bottom boundary ports
    const onLeft = port.x <= 1;
    const onRight = port.x >= comp.width - 1;
    const onTop = port.y <= 1;
    const onBottom = port.y >= comp.height - 1;

    let bestDist = Infinity;
    let target: Point2D | null = null;
    const snapAxis = (horiz: boolean, fromSide: 'left' | 'right' | 'top' | 'bottom'): void => {
      for (const [a, b] of segs) {
        const d = distToSeg(port, a, b);
        // Check segment intersects the inward ray from port
        if (horiz) {
          const y = port.y;
          const minY = Math.min(a.y, b.y);
          const maxY = Math.max(a.y, b.y);
          if (y < minY - 1.5 || y > maxY + 1.5) continue;
          const t = Math.abs(b.y - a.y) < 1e-4 ? 0 : (y - a.y) / (b.y - a.y);
          const ix = a.x + t * (b.x - a.x);
          const valid =
            fromSide === 'left'
              ? ix >= port.x && ix <= comp.width * 0.85
              : ix <= port.x && ix >= comp.width * 0.15;
          const rayLen = Math.abs(ix - port.x);
          if (valid && rayLen < bestDist) {
            bestDist = rayLen;
            target = { x: ix, y };
          }
        } else {
          const x = port.x;
          const minX = Math.min(a.x, b.x);
          const maxX = Math.max(a.x, b.x);
          if (x < minX - 1.5 || x > maxX + 1.5) continue;
          const t = Math.abs(b.x - a.x) < 1e-4 ? 0 : (x - a.x) / (b.x - a.x);
          const iy = a.y + t * (b.y - a.y);
          const valid =
            fromSide === 'top'
              ? iy >= port.y && iy <= comp.height * 0.85
              : iy <= port.y && iy >= comp.height * 0.15;
          const rayLen = Math.abs(iy - port.y);
          if (valid && rayLen < bestDist) {
            bestDist = rayLen;
            target = { x, y: iy };
          }
        }
        if (d < minD) minD = d;
      }
    };

    if (onLeft) snapAxis(true, 'left');
    else if (onRight) snapAxis(true, 'right');
    else if (onTop) snapAxis(false, 'top');
    else if (onBottom) snapAxis(false, 'bottom');

    if (!target) {
      // Fallback: connect to nearest primitive point if reasonably close
      let nearest: Point2D | null = null;
      let nd = 28;
      for (const q of pts) {
        const d = Math.hypot(q.x - port.x, q.y - port.y);
        if (d < nd) {
          nd = d;
          nearest = q;
        }
      }
      target = nearest;
    }

    if (target && Math.hypot(target.x - port.x, target.y - port.y) > 1.5 && Math.hypot(target.x - port.x, target.y - port.y) < 32) {
      const pType = port.type;
      const stubColor =
        pType === 'electric' || pType === 'signal' || pType === 'digital' ? theme.elecWire : theme.symbolStroke;
      extra.push(
        vLine(port.x, port.y, target.x, target.y, {
          stroke: stubColor,
          strokeWidth: 1.15,
        }),
      );
    }
  }
  return extra.length > 0 ? [...extra, ...prims] : prims;
}

export function buildElectricPrimitives(
  comp: ComponentInstance,
  state?: ComponentRuntimeState,
  theme: SchematicTheme = LIGHT_THEME,
): VectorPrimitive[] {
  return addBoundaryLeadStubs(comp, buildElectricCorePrimitives(comp, state, theme), theme);
}

// Re-export helper used in tests
export function isElectricActuated(state?: ComponentRuntimeState): boolean {
  return clamp(isActuated(state) ? 1 : 0, 0, 1) > 0;
}
