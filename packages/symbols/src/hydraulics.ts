// SPDX-License-Identifier: AGPL-3.0-only
// ISO 1219-1 procedural vector symbol library for all hydraulic components.
// Uses solid filled triangles to distinguish hydraulic fluid from pneumatic symbols.

import type {
  ComponentInstance,
  ComponentRuntimeState,
  VectorPrimitive,
} from '../../core/src/types.ts';
import {
  LIGHT_THEME,
  getPressureColor,
  mixColors,
  type SchematicTheme,
} from './theme.ts';
import {
  clamp,
  directedArrow,
  drawCheckBall,
  drawSpring,
  drawTriangle,
  formatMeasurement,
  polarPoint,
  vArc,
  vCircle,
  vLine,
  vPoly,
  vRect,
  vText,
} from './geometry.ts';
import {
  buildDirectionalValvePrimitives,
  drawPressureGaugeDial,
  type SymbolBuildContext,
} from './pneumatics.ts';

function makeHydCtx(
  comp: ComponentInstance,
  state: ComponentRuntimeState | undefined,
  theme: SchematicTheme,
): SymbolBuildContext {
  return {
    w: comp.width,
    h: comp.height,
    comp,
    state,
    theme,
    stroke: theme.symbolStroke,
    sw: 1.35,
  };
}

// ============================================================================
// Supply & Conditioning
// ============================================================================

function buildPump(ctx: SymbolBuildContext, variable: boolean): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.52;
  const r = Math.min(w, h) * 0.28;
  const pBar = state?.pressureBar ?? 0;
  const outColor = getPressureColor(pBar, 'hydraulic', theme);

  // Delivery line connecting right port (w, h*0.41) & suction port (0, h*0.67) cleanly to pump circle
  const suctionY = h * 0.66;
  prims.push(
    vLine(cx, cy - r, cx, h * 0.06, { stroke: outColor, strokeWidth: sw * 1.35 }),
    vLine(cx, h * 0.06, w, h * 0.06, { stroke: outColor, strokeWidth: sw * 1.25 }),
    vLine(cx, h * 0.06, w, h * 0.41, { stroke: outColor, strokeWidth: sw * 1.25 }),
    // Suction port left edge (0, h*0.67) -> entry stub into circle
    vLine(0, suctionY, cx - r * 0.72, suctionY, { stroke: theme.hydDrain, strokeWidth: sw * 1.25 }),
    vLine(cx, cy + r, cx, suctionY, { stroke: theme.hydDrain, strokeWidth: sw * 1.2 }),
  );

  // Circle body
  prims.push(
    vCircle(cx, cy, r, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.3 }),
    // Shift shaft stub on right
    vLine(cx + r, cy, w * 0.92, cy, { stroke, strokeWidth: sw }),
  );

  // Solid filled hydraulic triangle pointing up (outward delivery triangle at top edge)
  prims.push(
    ...drawTriangle(cx, cy - r * 0.56, -Math.PI / 2, r * 0.78, stroke, true, stroke, sw * 1.1),
  );

  if (variable) {
    // Variable displacement swashplate diagonal arrow cutting across pump circle
    prims.push(
      ...directedArrow(
        cx - r * 1.15,
        cy + r * 1.05,
        cx + r * 1.15,
        cy - r * 1.05,
        theme.hydHighPressure,
        true,
        sw * 1.05,
        3.5,
      ),
    );
  }

  if (state?.pressureBar !== undefined) {
    prims.push({
      kind: 'text',
      x: cx,
      y: h * 0.92,
      text: `${state.pressureBar.toFixed(1)} bar`,
      fontSize: 3.8,
      align: 'center',
      baseline: 'top',
      color: outColor,
      bold: true,
      maxWidth: Math.max(28, w * 0.74),
      halo: true,
    });
  }
  return prims;
}

function buildPowerPack(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const pBar = state?.pressureBar ?? 0;
  const outColor = getPressureColor(pBar, 'hydraulic', theme);

  // Combined hydraulic power unit frame: motor + pump + tank + filter + relief
  const tankX = w * 0.26;
  const tankY = h * 0.62;
  const tankW = w * 0.52;
  const tankH = h * 0.24;
  const pumpCx = w * 0.62;
  const pumpCy = h * 0.38;
  const pumpR = Math.min(w, h) * 0.16;

  prims.push(
    // Open tank U reservoir at bottom
    vLine(tankX, tankY, tankX, tankY + tankH, { stroke, strokeWidth: sw * 1.25 }),
    vLine(tankX, tankY + tankH, tankX + tankW, tankY + tankH, { stroke, strokeWidth: sw * 1.25 }),
    vLine(tankX + tankW, tankY + tankH, tankX + tankW, tankY, { stroke, strokeWidth: sw * 1.25 }),
    // Oil level dashed line
    vLine(tankX + 4, tankY + 3, tankX + tankW - 4, tankY + 3, {
      stroke: theme.hydHighPressure,
      strokeWidth: 0.9,
      dash: [3, 2],
    }),
    // Motor block on left
    vCircle(w * 0.24, pumpCy, pumpR * 0.85, { stroke, fill: theme.symbolFill, strokeWidth: sw }),
    vText(w * 0.24, pumpCy, 'M', { fontSize: 8, align: 'center', baseline: 'middle', color: stroke, bold: true }),
    // Shaft connecting motor to pump
    vLine(w * 0.24 + pumpR * 0.85, pumpCy, pumpCx - pumpR, pumpCy, { stroke, strokeWidth: sw * 1.2 }),
    // Pump circle (filled hydraulic triangle)
    vCircle(pumpCx, pumpCy, pumpR, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    ...drawTriangle(pumpCx, pumpCy - pumpR * 0.5, -Math.PI / 2, pumpR * 0.75, stroke, true, stroke, sw),
    // Suction from tank
    vLine(pumpCx, pumpCy + pumpR, pumpCx, tankY + 3, { stroke: theme.hydDrain, strokeWidth: sw }),
    // Pressure delivery out top-left
    vLine(pumpCx, pumpCy - pumpR, pumpCx, h * 0.08, { stroke: outColor, strokeWidth: sw * 1.35 }),
    // Relief valve stub
    vLine(pumpCx, h * 0.1, w * 0.86, h * 0.1, { stroke: outColor, strokeWidth: sw }),
  );
  return prims;
}

function buildTank(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const x0 = w * 0.16;
  const x1 = w * 0.84;
  const yTop = h * 0.36;
  const yBot = h * 0.78;

  // Open-top U reservoir
  const fillLevel = clamp((state?.pressureBar ?? 0) / 10, 0.2, 0.85);
  const fluidY = yBot - (yBot - yTop) * fillLevel;

  prims.push(
    vRect(x0 + 1.5, fluidY, x1 - x0 - 3, yBot - fluidY - 1.5, {
      fill: theme.hydraulicFillTint,
      stroke: 'none',
    }),
    vLine(x0, yTop, x0, yBot, { stroke, strokeWidth: sw * 1.35 }),
    vLine(x0, yBot, x1, yBot, { stroke, strokeWidth: sw * 1.35 }),
    vLine(x1, yBot, x1, yTop, { stroke, strokeWidth: sw * 1.35 }),
    // Return pipe entering from top + port 1 (w*0.35, 0) & suction port 2 (w*0.65, h)
    vLine(w * 0.35, 0, w * 0.35, yTop, { stroke: theme.hydDrain, strokeWidth: sw * 1.25 }),
    vLine(w * 0.65, yBot, w * 0.65, h, { stroke: theme.hydDrain, strokeWidth: sw * 1.25 }),
    // Drain filter strainer at pipe bottom
    vCircle(w * 0.35, yBot - 5, 2.8, { stroke, fill: theme.symbolFill, strokeWidth: sw * 0.85 }),
  );
  return prims;
}

function buildHydAccumulator(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.52;
  const capW = Math.min(w * 0.44, 22);
  const capH = Math.min(h * 0.56, 34);
  const pBar = state?.pressureBar ?? 0;
  const blobRatio = clamp(pBar / 25, 0.2, 0.78);
  const dividerY = cy - capH * 0.5 + capH * (1 - blobRatio);

  // Hydro-pneumatic bladder accumulator: capsule + gas N2 side + fluid side tint + bladder curve
  prims.push(
    vLine(cx, cy - capH / 2, cx, h * 0.04, { stroke: getPressureColor(pBar, 'hydraulic', theme), strokeWidth: sw * 1.3 }),
    vLine(cx, cy + capH / 2, cx, h, { stroke: getPressureColor(pBar, 'hydraulic', theme), strokeWidth: sw * 1.3 }),
    vCircle(cx, cy - capH * 0.32, 1.8, { stroke, fill: theme.symbolFill, strokeWidth: sw }),
    // Hydraulic fluid bottom fill
    vRect(cx - capW / 2 + 2, dividerY, capW - 4, cy + capH / 2 - dividerY - 2, {
      fill: mixColors(theme.symbolFill, theme.hydHighPressure, clamp(pBar / 30, 0.15, 0.45)),
      stroke: 'none',
    }),
    // Outer capsule
    vRect(cx - capW / 2, cy - capH / 2, capW, capH, {
      stroke,
      fill: 'none',
      strokeWidth: sw * 1.25,
      rx: capW * 0.5,
    }),
    // Internal movable bladder divider arc
    vPoly(
      [
        { x: cx - capW * 0.44, y: dividerY },
        { x: cx, y: dividerY - 5 },
        { x: cx + capW * 0.44, y: dividerY },
      ],
      false,
      { stroke: theme.hydHighPressure, strokeWidth: sw * 1.15 },
    ),
    // Gas label
    vText(cx, cy - capH * 0.22, 'N2', {
      fontSize: 5.5,
      align: 'center',
      color: theme.textMuted,
    }),
  );
  if (state?.pressureBar !== undefined) {
    prims.push({
      kind: 'text',
      x: cx,
      y: cy + capH / 2 + 3.5,
      text: `${state.pressureBar.toFixed(1)} bar`,
      fontSize: 3.6,
      align: 'center',
      color: theme.hydHighPressure,
      bold: true,
      maxWidth: Math.max(24, w * 0.72),
      halo: true,
    });
  }
  return prims;
}

function buildHydFilter(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  // Filter diamond centered on horizontal flow axis (0, h/2) <-> (w, h/2)
  const cx = w / 2;
  const cy = h * 0.5;
  const s = Math.min(w * 0.24, h * 0.34);

  prims.push(
    vLine(0, cy, cx - s, cy, { stroke, strokeWidth: sw * 1.2 }),
    vLine(cx + s, cy, w, cy, { stroke, strokeWidth: sw * 1.2 }),
    // Diamond with dashed diagonal filter element
    vPoly(
      [
        { x: cx, y: cy - s },
        { x: cx + s, y: cy },
        { x: cx, y: cy + s },
        { x: cx - s, y: cy },
      ],
      true,
      { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.25 },
    ),
    vLine(cx - s * 0.55, cy + s * 0.55, cx + s * 0.55, cy - s * 0.55, {
      stroke,
      strokeWidth: sw * 0.95,
      dash: [2.5, 1.8],
    }),
    // Bypass check valve arch on top
    vLine(cx, cy - s * 0.5, cx, cy - s * 1.15, { stroke, strokeWidth: sw * 0.85 }),
    vLine(cx, cy - s * 1.15, w * 0.85, cy - s * 1.15, { stroke, strokeWidth: sw * 0.85 }),
    vLine(w * 0.85, cy - s * 1.15, w * 0.85, cy - s * 0.4, { stroke, strokeWidth: sw * 0.85 }),
    vCircle(w * 0.85, cy - s * 0.55, 2.2, { stroke, fill: theme.symbolFill, strokeWidth: 0.9 }),
  );
  return prims;
}

function buildCooler(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.48;
  const s = Math.min(w, h) * 0.26;

  prims.push(
    vLine(cx, 0, cx, cy - s, { stroke, strokeWidth: sw * 1.2 }),
    vLine(cx, cy + s, cx, h, { stroke, strokeWidth: sw * 1.2 }),
    vRect(cx - s, cy - s, s * 2, s * 2, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.25 }),
    // Internal oil flow arrow
    ...directedArrow(cx, cy + s, cx, cy - s, theme.hydHighPressure, true, sw, 3),
    // External cooling air/water arrows
    ...directedArrow(cx - s - 8, cy + s * 0.3, cx - s + 2, cy + s * 0.3, theme.wireLowPressure, true, 1.1, 2.6),
    ...directedArrow(cx + s + 8, cy - s * 0.3, cx + s - 2, cy - s * 0.3, theme.wireLowPressure, true, 1.1, 2.6),
  );
  return prims;
}

function buildHydTJunction(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const cx = w / 2;
  const cy = h * 0.5;
  const color = getPressureColor(state?.pressureBar, 'hydraulic', theme);
  return [
    vLine(0, cy, w, cy, { stroke: color, strokeWidth: sw * 1.6 }),
    vLine(cx, cy, cx, h, { stroke: color, strokeWidth: sw * 1.6 }),
    vCircle(cx, cy, 2.5, { fill: color, stroke: color }),
  ];
}

// ============================================================================
// Actuators
// ============================================================================

function buildHydCylinder(ctx: SymbolBuildContext, single: boolean): VectorPrimitive[] {
  const { w, h, comp, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const maxStroke = comp.cylinderConfig?.strokeMm ?? 200;
  const ratio = clamp(state?.strokeRatio ?? 0.25, 0, 1);
  const pA = state?.pressureABar;
  const pB = state?.pressureBBar;

  const barrelX = w * 0.12;
  const barrelW = w * 0.62;
  const barrelY = h * 0.24;
  const barrelH = h * 0.42;
  const cy = barrelY + barrelH * 0.5;
  const pistonW = 8;
  const travel = Math.max(8, barrelW - pistonW - 14);
  const pistonX = barrelX + 5 + ratio * travel;

  const tint = (p: number | undefined): string => {
    if (p === undefined || p <= 0.2) return theme.symbolFill;
    return mixColors(theme.symbolFill, getPressureColor(p, 'hydraulic', theme), clamp(p / 35, 0.18, 0.55));
  };

  const fillA = tint(pA);
  const fillB = tint(pB);
  if (fillA !== theme.symbolFill) {
    prims.push(vRect(barrelX + 1, barrelY + 1, pistonX - barrelX - 1, barrelH - 2, { fill: fillA, stroke: 'none' }));
  }
  if (fillB !== theme.symbolFill) {
    prims.push(
      vRect(pistonX + pistonW, barrelY + 1, barrelX + barrelW - (pistonX + pistonW) - 1, barrelH - 2, {
        fill: fillB,
        stroke: 'none',
      }),
    );
  }

  prims.push(
    vRect(barrelX, barrelY, barrelW, barrelH, { stroke, fill: 'none', strokeWidth: sw * 1.3 }),
    // Heavy hydraulic barrel double-wall notch on flange? Keep crisp line.
    // Piston + rod
    vRect(pistonX, barrelY + 1.5, pistonW, barrelH - 3, { stroke, fill: theme.symbolSubtleFill, strokeWidth: sw }),
    vLine(pistonX + pistonW, cy, w - 2, cy, { stroke, strokeWidth: sw * 2.1 }),
    // Rod clevis head
    vRect(w - 7, cy - 5, 5, 10, { stroke, fill: theme.metalFill, strokeWidth: sw }),
  );

  if (single) {
    const sx1 = pistonX + pistonW + 1.5;
    const sx2 = barrelX + barrelW - 2.5;
    if (sx2 > sx1 + 2) {
      prims.push(...drawSpring(sx1, cy, sx2, cy, 4, barrelH * 0.22, stroke, sw * 0.95));
    }
    prims.push(
      vLine(0, cy, barrelX, cy, { stroke: theme.hydHighPressure, strokeWidth: sw * 1.15 }),
    );
  } else {
    prims.push(
      vLine(0, h * 0.25, barrelX + 4, barrelY, { stroke: theme.hydHighPressure, strokeWidth: sw * 1.15 }),
      vLine(0, h * 0.75, barrelX + 4, barrelY + barrelH, { stroke: theme.hydHighPressure, strokeWidth: sw * 1.15 }),
    );
  }

  if (state?.positionMm !== undefined) {
    prims.push({
      kind: 'text',
      x: w / 2,
      y: h * 0.92,
      text: `${state.positionMm.toFixed(1)} / ${maxStroke} mm`,
      fontSize: 4.0,
      align: 'center',
      color: theme.textPrimary,
      bold: true,
      maxWidth: Math.max(32, w * 0.78),
      halo: true,
    });
  }
  return prims;
}

function buildHydMotor(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.5;
  const r = Math.min(w, h) * 0.28;
  const running = Math.abs(state?.rpm ?? 0) > 1 || Math.abs(state?.flowLMin ?? 0) > 0.2 || (state?.energized ?? false);

  prims.push(
    vCircle(cx, cy, r, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.3 }),
    // Two solid filled hydraulic triangles pointing inward from top
    ...drawTriangle(cx - r * 0.16, cy - r * 0.42, Math.PI / 2, 5.4, stroke, true, stroke, sw),
    ...drawTriangle(cx + r * 0.16, cy - r * 0.42, Math.PI / 2, 5.4, stroke, true, stroke, sw),
    vLine(cx - r * 0.16, 0, cx - r * 0.16, cy - r * 0.72, { stroke: theme.hydHighPressure, strokeWidth: sw }),
    vLine(cx + r * 0.16, 0, cx + r * 0.16, cy - r * 0.72, { stroke: theme.hydHighPressure, strokeWidth: sw }),
    vLine(cx, cy + r, cx, h * 0.94, { stroke: theme.hydDrain, strokeWidth: sw }),
  );

  const ang = ((running ? (state?.angleDeg ?? 40) : 0) * Math.PI) / 180;
  const pEnd = polarPoint(cx, cy, r * 0.65, ang);
  prims.push(
    vLine(cx, cy, pEnd.x, pEnd.y, {
      stroke: running ? theme.hydHighPressure : stroke,
      strokeWidth: sw * 1.35,
    }),
  );
  return prims;
}

// ============================================================================
// Hydraulic Valves
// ============================================================================

function buildHydRelief(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.52;
  const s = Math.min(w, h) * 0.26;

  const pBar = state?.pressureBar ?? 0;
  const active = pBar > 15 || (state?.faultTripped ?? false);

  // ISO 1219-1 hydraulic pressure relief valve:
  // Normally closed square (offsets), main flow arrow up on right side, pilot arrow down on left,
  // spring pushing right side, tank return at bottom.
  prims.push(
    vRect(cx - s, cy - s, s * 2, s * 2, {
      stroke,
      fill: active ? theme.hydraulicFillTint : theme.symbolFill,
      strokeWidth: sw * 1.25,
    }),
    // Inlet left-bottom/left-center and auxiliary pilot pressure tap left
    vLine(0, cy, cx - s, cy, { stroke: theme.hydHighPressure, strokeWidth: sw * 1.2 }),
    vLine(cx - s, cy, cx - s, cy - s * 0.55, { stroke: theme.hydHighPressure, strokeWidth: sw }),
    vLine(cx - s, cy - s * 0.55, cx - s * 0.55, cy - s * 0.55, { stroke: theme.hydHighPressure, strokeWidth: sw }),
    // Outlet to T right-bottom
    vLine(cx + s * 0.55, cy + s * 0.55, w, cy + s * 0.55, { stroke: theme.hydDrain, strokeWidth: sw * 1.15 }),
    // Main valve flow arrow upward (solid hydraulic)
    ...directedArrow(cx + s * 0.3, cy + s * 0.55, cx + s * 0.3, cy - s * 0.55, stroke, true, sw, 3.2),
    // Pilot actuation arrow downward (solid hydraulic)
    ...directedArrow(cx - s * 0.3, cy - s * 0.55, cx - s * 0.3, cy + s * 0.55, theme.hydHighPressure, true, sw * 0.9, 2.8),
    // Spring + adjustable diagonal arrow on right
    ...drawSpring(cx + s, cy, cx + s + 7, cy, 3, 3.2, stroke, sw * 0.9),
    ...directedArrow(cx - s * 0.6, cy - s * 1.15, cx + s * 1.45, cy + s * 0.2, theme.hydHighPressure, true, sw * 0.85, 2.8),
  );
  return prims;
}

function buildHydPressureControl(
  ctx: SymbolBuildContext,
  kind: 'reducing' | 'sequence' | 'counterbalance',
): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.5;
  const s = Math.min(w, h) * 0.25;

  prims.push(
    vRect(cx - s, cy - s, s * 2, s * 2, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.25 }),
    vLine(0, cy + s * 0.5, w, cy + s * 0.5, { stroke: theme.hydHighPressure, strokeWidth: sw * 1.15 }),
    vLine(cx, cy + s * 0.5, cx, cy + s, { stroke: theme.hydHighPressure, strokeWidth: sw }),
    ...drawSpring(cx, cy - s, cx, h * 0.08, 3, s * 0.44, stroke, sw * 0.9),
    ...directedArrow(cx - s * 0.7, cy - s * 1.1, cx + s * 0.7, cy - s * 1.55, theme.hydHighPressure, true, sw * 0.85, 2.6),
  );

  if (kind === 'reducing') {
    // Normally open flow downward + pilot pressure on right
    prims.push(
      ...directedArrow(cx - s * 0.32, cy - s * 0.55, cx - s * 0.32, cy + s * 0.55, stroke, true, sw, 3),
      ...directedArrow(cx + s * 0.32, cy + s, cx + s * 0.32, cy - s, theme.hydHighPressure, true, sw * 0.9, 2.8),
      vLine(cx + s, cy, w * 0.92, cy, { stroke: theme.hydHighPressure, strokeWidth: sw, dash: [2.5, 1.5] }),
      vText(cx, cy, 'PR', { fontSize: 5.5, align: 'center', baseline: 'middle', color: theme.textMuted }),
    );
  } else if (kind === 'sequence') {
    prims.push(
      ...directedArrow(cx - s * 0.3, cy + s * 0.55, cx - s * 0.3, cy - s * 0.55, stroke, true, sw, 3),
      ...directedArrow(cx + s * 0.3, cy - s * 0.55, cx + s * 0.3, cy + s * 0.55, theme.hydHighPressure, true, sw * 0.9, 2.8),
      // External remote pilot dashed line
      vLine(cx - s, cy, w * 0.08, cy - s * 0.7, { stroke: theme.hydHighPressure, strokeWidth: sw, dash: [2.5, 1.5] }),
      vText(cx, cy, 'SQ', { fontSize: 5.5, align: 'center', baseline: 'middle', color: theme.textMuted }),
    );
  } else {
    // Counterbalance valve: check bypass + normally closed relief
    prims.push(
      ...directedArrow(cx - s * 0.3, cy + s * 0.55, cx - s * 0.3, cy - s * 0.55, stroke, true, sw, 3),
      ...directedArrow(cx + s * 0.3, cy - s * 0.55, cx + s * 0.3, cy + s * 0.55, theme.hydHighPressure, true, sw * 0.9, 2.8),
      ...drawCheckBall(0, cy - 6, 7, 1, stroke, true, sw * 0.85),
      vText(cx, cy, 'CB', { fontSize: 5.5, align: 'center', baseline: 'middle', color: theme.textMuted }),
    );
  }
  return prims;
}

function buildHydThrottle(ctx: SymbolBuildContext, mode: 'throttle' | 'throttle_check' | 'comp'): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.52;

  if (mode === 'throttle') {
    prims.push(
      vLine(0, cy, cx - 5, cy, { stroke, strokeWidth: sw * 1.25 }),
      vLine(cx + 5, cy, w, cy, { stroke, strokeWidth: sw * 1.25 }),
      vArc(cx - 2.5, cy, 6, -Math.PI / 2, Math.PI / 2, { stroke, strokeWidth: sw * 1.25 }),
      vArc(cx + 2.5, cy, 6, Math.PI / 2, (3 * Math.PI) / 2, { stroke, strokeWidth: sw * 1.25 }),
      ...directedArrow(cx - 7, cy + 7, cx + 7, cy - 7, theme.hydHighPressure, true, sw, 3),
    );
    return prims;
  }

  if (mode === 'throttle_check') {
    const yMain = h * 0.68;
    const yBypass = h * 0.3;
    prims.push(
      vLine(0, yMain, w, yMain, { stroke, strokeWidth: sw * 1.15 }),
      vLine(w * 0.14, yMain, w * 0.14, yBypass, { stroke, strokeWidth: sw }),
      vLine(w * 0.86, yMain, w * 0.86, yBypass, { stroke, strokeWidth: sw }),
      vLine(w * 0.14, yBypass, w * 0.48, yBypass, { stroke, strokeWidth: sw }),
      vLine(w * 0.52, yBypass, w * 0.86, yBypass, { stroke, strokeWidth: sw }),
      vArc(cx - 2.2, yMain, 5.2, -Math.PI / 2, Math.PI / 2, { stroke, strokeWidth: sw }),
      vArc(cx + 2.2, yMain, 5.2, Math.PI / 2, (3 * Math.PI) / 2, { stroke, strokeWidth: sw }),
      ...directedArrow(cx - 6, yMain + 7, cx + 6, yMain - 6, theme.hydHighPressure, true, sw, 2.8),
      ...drawCheckBall(cx, yBypass, 7.5, 1, stroke, true, sw),
    );
    return prims;
  }

  // Pressure-compensated flow control valve (2-way): throttle + internal regulator + bypass arc
  const boxW = Math.min(w * 0.44, 24);
  const boxH = Math.min(h * 0.54, 26);
  prims.push(
    vLine(0, cy, cx - boxW / 2, cy, { stroke, strokeWidth: sw * 1.2 }),
    vLine(cx + boxW / 2, cy, w, cy, { stroke, strokeWidth: sw * 1.2 }),
    vRect(cx - boxW / 2, cy - boxH / 2, boxW, boxH, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.25 }),
    // Throttle restriction
    vArc(cx - 2, cy, 4.5, -Math.PI / 2, Math.PI / 2, { stroke, strokeWidth: sw }),
    vArc(cx + 2, cy, 4.5, Math.PI / 2, (3 * Math.PI) / 2, { stroke, strokeWidth: sw }),
    // Pressure compensation dashed sensing lines to top/bottom
    vLine(cx - boxW * 0.25, cy, cx - boxW * 0.25, cy - boxH / 2 - 5, { stroke: theme.hydHighPressure, strokeWidth: sw * 0.85, dash: [2, 1.5] }),
    vLine(cx + boxW * 0.25, cy, cx + boxW * 0.25, cy + boxH / 2 + 5, { stroke: theme.hydHighPressure, strokeWidth: sw * 0.85, dash: [2, 1.5] }),
    ...directedArrow(cx - boxW / 2 - 5, cy + 8, cx + 2, cy - boxH / 2 + 2, theme.hydHighPressure, true, sw * 0.85, 2.5),
    vText(cx, cy - boxH * 0.24, '2FR', { fontSize: 5.2, align: 'center', color: theme.textMuted }),
  );
  return prims;
}

function buildHydCheck(ctx: SymbolBuildContext, pilot: boolean): VectorPrimitive[] {
  const { w, h, stroke, sw } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.48;
  const s = Math.min(w * 0.34, 12);

  prims.push(
    vLine(0, cy, cx - s * 0.65, cy, { stroke, strokeWidth: sw * 1.25 }),
    vLine(cx + s * 0.65, cy, w, cy, { stroke, strokeWidth: sw * 1.25 }),
    ...drawCheckBall(cx, cy, s, 1, stroke, true, sw * 1.2),
  );
  if (pilot) {
    prims.push(
      vLine(cx - s * 0.15, h * 0.94, cx - s * 0.15, cy + s * 0.65, {
        stroke: stroke,
        strokeWidth: sw,
        dash: [2.5, 1.8],
      }),
      ...directedArrow(cx - s * 0.15, cy + s * 1.1, cx - s * 0.15, cy + s * 0.32, stroke, true, sw * 0.9, 2.6),
    );
  }
  return prims;
}

export function buildHydraulicPrimitives(
  comp: ComponentInstance,
  state?: ComponentRuntimeState,
  theme: SchematicTheme = LIGHT_THEME,
): VectorPrimitive[] {
  const ctx = makeHydCtx(comp, state, theme);
  const { w, h } = ctx;

  switch (comp.typeId) {
    case 'hyd.pump_fixed':
      return buildPump(ctx, false);
    case 'hyd.pump_variable':
      return buildPump(ctx, true);
    case 'hyd.power_pack':
      return buildPowerPack(ctx);
    case 'hyd.tank':
      return buildTank(ctx);
    case 'hyd.accumulator':
      return buildHydAccumulator(ctx);
    case 'hyd.filter':
      return buildHydFilter(ctx);
    case 'hyd.cooler':
      return buildCooler(ctx);
    case 'hyd.t_junction':
      return buildHydTJunction(ctx);

    case 'hyd.cyl_double':
      return buildHydCylinder(ctx, false);
    case 'hyd.cyl_single':
      return buildHydCylinder(ctx, true);
    case 'hyd.motor':
      return buildHydMotor(ctx);

    case 'hyd.valve_2_2':
    case 'hyd.valve_3_2':
    case 'hyd.valve_4_2':
    case 'hyd.valve_4_3':
    case 'hyd.valve_prop_4_3':
      return buildDirectionalValvePrimitives(ctx, true);

    case 'hyd.pressure_relief':
      return buildHydRelief(ctx);
    case 'hyd.pressure_reducing':
      return buildHydPressureControl(ctx, 'reducing');
    case 'hyd.pressure_sequence':
      return buildHydPressureControl(ctx, 'sequence');
    case 'hyd.counterbalance':
      return buildHydPressureControl(ctx, 'counterbalance');
    case 'hyd.throttle':
      return buildHydThrottle(ctx, 'throttle');
    case 'hyd.throttle_check':
      return buildHydThrottle(ctx, 'throttle_check');
    case 'hyd.flow_control_comp':
      return buildHydThrottle(ctx, 'comp');
    case 'hyd.check_valve':
      return buildHydCheck(ctx, false);
    case 'hyd.pilot_check':
      return buildHydCheck(ctx, true);

    case 'hyd.manometer':
      return drawPressureGaugeDial(w / 2, h * 0.44, Math.min(w, h) * 0.34, state?.pressureBar, 400, theme, 1.3);
    case 'hyd.flowmeter': {
      const cx = w / 2;
      const cy = h * 0.5;
      const prims: VectorPrimitive[] = [
        vLine(0, cy, cx - 6, cy, { stroke: theme.symbolStroke, strokeWidth: 1.3 }),
        vLine(cx + 6, cy, w, cy, { stroke: theme.symbolStroke, strokeWidth: 1.3 }),
        vRect(cx - 6, cy - 8, 12, 16, { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: 1.3 }),
        ...drawTriangle(cx - 1, cy, 0, 7, theme.symbolStroke, true, theme.symbolStroke, 1.1),
      ];
      if (state?.flowLMin !== undefined) {
        prims.push(
          vText(cx, cy + 12, formatMeasurement(state.flowLMin, 'L/min', 1), {
            fontSize: 5.6,
            align: 'center',
            color: theme.textPrimary,
          }),
        );
      }
      return prims;
    }
    case 'hyd.pressure_sensor': {
      const cx = w * 0.44;
      const cy = h * 0.5;
      const r = 10;
      const p = state?.pressureBar ?? 0;
      const prims: VectorPrimitive[] = [
        vLine(0, cy, cx - r, cy, { stroke: getPressureColor(p, 'hydraulic', theme), strokeWidth: 1.35 }),
        vCircle(cx, cy, r, { stroke: theme.symbolStroke, fill: theme.symbolFill, strokeWidth: 1.3 }),
        ...drawTriangle(cx - 2, cy, 0, 7, theme.symbolStroke, true, theme.symbolStroke, 1.1),
        vLine(cx + r, cy, w * 0.92, cy, { stroke: theme.elecSignal, strokeWidth: 1.15, dash: [3, 1.8] }),
      ];
      if (state?.pressureBar !== undefined) {
        prims.push(
          vText(cx, cy + r + 4, formatMeasurement(state.pressureBar, 'bar', 1), {
            fontSize: 5.5,
            align: 'center',
            color: theme.textPrimary,
          }),
        );
      }
      return prims;
    }
    default:
      return [];
  }
}
