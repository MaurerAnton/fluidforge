// SPDX-License-Identifier: AGPL-3.0-only
// ISO 1219-1 procedural vector symbol library for all pneumatic, vacuum, and mechanical components.

import type {
  ComponentInstance,
  ComponentRuntimeState,
  CylinderConfig,
  CylinderActing,
  ValveActuationSide,
  ValveBoxPath,
  ValveBoxSpec,
  ValveConfig,
  ValveCenterType,
  Point2D,
  VectorPrimitive,
} from '../../core/src/types.ts';
import {
  LIGHT_THEME,
  getPressureColor,
  mixColors,
  type SchematicTheme,
} from './theme.ts';
import {
  arrowHead,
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

export interface SymbolBuildContext {
  w: number;
  h: number;
  comp: ComponentInstance;
  state?: ComponentRuntimeState;
  theme: SchematicTheme;
  stroke: string;
  sw: number;
}

// ============================================================================
// Helpers & Shared Primitives
// ============================================================================

function fmtVal(val: number | undefined, unit: string, decimals = 1): string | undefined {
  if (val === undefined || !Number.isFinite(val)) return undefined;
  return formatMeasurement(val, unit, decimals);
}

/** Compact numeric readout for tight symbol badges (avoids clipped units like "6.0 bar"). */
function fmtShort(val: number | undefined, unit: string, decimals = 1): string | undefined {
  if (val === undefined || !Number.isFinite(val)) return undefined;
  return `${val.toFixed(decimals)} ${unit}`.replace(/^-0\.0\s/, '0.0 ');
}

/**
 * Draw an exhaust triangle (hollow triangle with short base bar or pointing port).
 */
function drawExhaustPort(
  x: number,
  y: number,
  dirAngle: number,
  color: string,
  hydraulic: boolean,
  size = 4.2,
  sw = 1.2,
): VectorPrimitive[] {
  const prims: VectorPrimitive[] = [];
  prims.push(...drawTriangle(x, y, dirAngle, size, color, hydraulic, color, sw));
  // ISO 1219-1 exhaust crossbar at the outer tip
  const tipX = x + Math.cos(dirAngle) * (size * 0.72);
  const tipY = y + Math.sin(dirAngle) * (size * 0.72);
  const nx = -Math.sin(dirAngle);
  const ny = Math.cos(dirAngle);
  prims.push(
    vLine(
      tipX - nx * (size * 0.42),
      tipY - ny * (size * 0.42),
      tipX + nx * (size * 0.42),
      tipY + ny * (size * 0.42),
      { stroke: color, strokeWidth: sw },
    ),
  );
  return prims;
}

/**
 * Draw a triangular fluid supply symbol (hollow for pneumatics, solid for hydraulics).
 */
function drawSupplyTriangle(
  x: number,
  y: number,
  dirAngle: number,
  color: string,
  hydraulic: boolean,
  size = 7,
  sw = 1.4,
): VectorPrimitive[] {
  return drawTriangle(x, y, dirAngle, size, color, hydraulic, color, sw);
}

/**
 * Draw an ISO 1219-1 pressure gauge dial centered at (cx, cy) with live needle.
 */
export function drawPressureGaugeDial(
  cx: number,
  cy: number,
  r: number,
  pressureBar: number | undefined,
  maxBar: number,
  theme: SchematicTheme,
  sw = 1.3,
  bottomY?: number,
): VectorPrimitive[] {
  const prims: VectorPrimitive[] = [];
  prims.push(
    vCircle(cx, cy, r, {
      stroke: theme.symbolStroke,
      fill: theme.symbolFill,
      strokeWidth: sw,
    }),
  );
  // Dial tick marks from -135 deg to +135 deg (measured clockwise from bottom-left to bottom-right)
  const startDeg = 135;
  const endDeg = 405;
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const ang = ((startDeg + (endDeg - startDeg) * t) * Math.PI) / 180;
    const inner = i % 2 === 0 ? r * 0.72 : r * 0.82;
    const p1 = polarPoint(cx, cy, inner, ang);
    const p2 = polarPoint(cx, cy, r * 0.94, ang);
    prims.push(
      vLine(p1.x, p1.y, p2.x, p2.y, {
        stroke: theme.symbolStroke,
        strokeWidth: i % 2 === 0 ? sw * 0.85 : sw * 0.55,
      }),
    );
  }
  const p = Math.max(0, Math.min(maxBar, pressureBar ?? 0));
  const ratio = p / maxBar;
  const needleAng = ((startDeg + (endDeg - startDeg) * ratio) * Math.PI) / 180;
  const tip = polarPoint(cx, cy, r * 0.74, needleAng);
  const tail = polarPoint(cx, cy, r * 0.2, needleAng + Math.PI);
  const needleColor =
    pressureBar !== undefined && pressureBar > 0
      ? getPressureColor(pressureBar, 'pneumatic', theme)
      : theme.symbolStroke;
  prims.push(
    vLine(tail.x, tail.y, tip.x, tip.y, { stroke: needleColor, strokeWidth: sw * 1.35 }),
    vCircle(cx, cy, Math.max(1, r * 0.14), {
      stroke: needleColor,
      fill: needleColor,
      strokeWidth: 1,
    }),
  );
  // Manometer stem connecting bottom inlet port (cx, bottomY) directly to dial rim
  if (bottomY !== undefined && bottomY > cy + r + 0.5) {
    prims.push(
      vLine(cx, cy + r, cx, bottomY, { stroke: theme.wireWorking, strokeWidth: sw * 1.15 }),
      vCircle(cx, cy + r, 1.6, { stroke: theme.wireWorking, fill: theme.symbolFill, strokeWidth: 0.8 }),
    );
  }

  if (pressureBar !== undefined && Number.isFinite(pressureBar)) {
    const lbl = fmtShort(pressureBar, 'bar', 1);
    if (lbl) {
      prims.push({
        kind: 'text',
        x: cx,
        y: cy + r * 0.22,
        text: lbl,
        fontSize: 3.2,
        align: 'center',
        baseline: 'middle',
        color: theme.textPrimary,
        bold: true,
        maxWidth: Math.max(14, r * 1.85),
        halo: true,
      });
    }
  }
  return prims;
}

// ============================================================================
// Shared Directional Control Valve Engine (ISO 1219-1 Pneumatic & Hydraulic)
// ============================================================================

export function defaultValveConfigForType(
  typeId: string,
  hydraulic = false,
): ValveConfig {
  const suffix = typeId.split('_').slice(1).join('_');
  let ways: 2 | 3 | 4 | 5 = 4;
  let positions: 2 | 3 = 2;
  if (suffix.includes('2_2')) {
    ways = 2;
    positions = 2;
  } else if (suffix.includes('3_2')) {
    ways = 3;
    positions = 2;
  } else if (suffix.includes('4_2')) {
    ways = 4;
    positions = 2;
  } else if (suffix.includes('4_3')) {
    ways = 4;
    positions = 3;
  } else if (suffix.includes('5_2')) {
    ways = 5;
    positions = 2;
  } else if (suffix.includes('5_3')) {
    ways = 5;
    positions = 3;
  }

  const neutralSide: ValveActuationSide = {
    manual: 'pushbutton',
    mechanical: 'none',
    fluid: 'none',
    electric: hydraulic ? 'solenoid' : 'solenoid',
    springReturn: false,
  };
  const rightSide: ValveActuationSide = {
    manual: 'none',
    mechanical: 'none',
    fluid: 'none',
    electric: hydraulic ? 'none' : 'none',
    springReturn: true,
  };
  if (hydraulic) {
    neutralSide.electric = 'solenoid';
    neutralSide.springReturn = false;
    rightSide.electric = 'solenoid';
    rightSide.springReturn = false;
  }

  const boxFor = (center?: ValveCenterType): ValveBoxSpec => {
    if (ways === 2) {
      return { paths: [{ from: 'P', to: 'A', directed: true }], blocked: [] };
    }
    if (ways === 3) {
      return {
        paths: [{ from: 'P', to: 'A', directed: true }],
        blocked: ['R'],
      };
    }
    if (ways === 4) {
      if (center === 'exhaust') {
        return {
          paths: [
            { from: 'P', to: 'T', directed: true },
            { from: 'A', to: 'B', directed: false },
          ],
          blocked: [],
        };
      }
      return {
        paths: [
          { from: 'P', to: 'A', directed: true },
          { from: 'B', to: 'T', directed: true },
        ],
        blocked: [],
      };
    }
    // 5 ways
    if (center === 'exhaust') {
      return {
        paths: [
          { from: 'P', to: 'T', directed: true },
          { from: 'A', to: 'B', directed: false },
        ],
        blocked: [],
      };
    }
    if (center === 'tandem') {
      return { paths: [], blocked: ['P', 'A', 'B', 'R', 'S'] };
    }
    if (center === 'pressure') {
      return {
        paths: [
          { from: 'P', to: 'A', directed: true },
          { from: 'P', to: 'B', directed: true },
        ],
        blocked: ['R', 'S'],
      };
    }
    if (center === 'open') {
      return {
        paths: [
          { from: 'P', to: 'T', directed: true },
          { from: 'A', to: 'R', directed: true },
          { from: 'B', to: 'S', directed: true },
        ],
        blocked: [],
      };
    }
    return { paths: [], blocked: ['P', 'A', 'B', 'R', 'S'] };
  };

  const boxes: ValveBoxSpec[] = [];
  if (positions === 2) {
    boxes.push(boxFor());
    boxes.push({
      paths:
        ways === 4
          ? [
              { from: 'P', to: 'B', directed: true },
              { from: 'A', to: 'T', directed: true },
            ]
          : ways === 5
            ? [
                { from: 'P', to: 'B', directed: true },
                { from: 'A', to: 'R', directed: true },
                { from: 'S', to: 'A', directed: true },
              ]
            : ways === 3
              ? [
                  { from: 'P', to: 'R', directed: true },
                  { from: 'A', to: 'R', directed: true },
                ]
              : [{ from: 'A', to: 'P', directed: true }],
      blocked: ways === 3 ? ['A'] : [],
    });
  } else {
    boxes.push(boxFor());
    boxes.push(boxFor('closed'));
    boxes.push({
      paths:
        ways === 4
          ? [
              { from: 'P', to: 'B', directed: true },
              { from: 'A', to: 'T', directed: true },
            ]
          : [
              { from: 'P', to: 'B', directed: true },
              { from: 'A', to: 'S', directed: true },
            ],
      blocked: [],
    });
  }

  return {
    ways,
    positions,
    initialPosition: 0,
    centerType: positions === 3 ? 'closed' : undefined,
    boxes,
    leftActuation: neutralSide,
    rightActuation: rightSide,
    proportional: typeId.includes('prop'),
    nominalFlowLMin: hydraulic ? 30 : 500,
    onDelayS: 0,
    offDelayS: 0,
  };
}

/**
 * Draw one actuation side (left or right outside the valve boxes).
 */
function drawActuationSide(
  side: ValveActuationSide,
  edgeX: number,
  cy: number,
  dir: -1 | 1,
  boxH: number,
  ctx: SymbolBuildContext,
  hydraulic: boolean,
): VectorPrimitive[] {
  const prims: VectorPrimitive[] = [];
  const { stroke, sw, theme } = ctx;
  let cursor = edgeX;
  const outStep = 11;

  // Spring return
  if (side.springReturn) {
    const x1 = cursor;
    const x2 = cursor + dir * 12;
    prims.push(...drawSpring(x1, cy, x2, cy, 3, boxH * 0.2, stroke, sw));
    cursor = x2 + dir * 2;
  }

  // Manual actuation
  if (side.manual !== 'none') {
    const baseX = cursor + dir * 6;
    const endX = baseX + dir * 7;
    if (side.manual === 'pushbutton') {
      prims.push(
        vLine(cursor, cy, endX, cy, { stroke, strokeWidth: sw }),
        vArc(endX, cy, 5, -Math.PI / 2, Math.PI / 2, { stroke, strokeWidth: sw }),
      );
    } else if (side.manual === 'lever') {
      prims.push(
        vLine(cursor, cy, endX, cy, { stroke, strokeWidth: sw }),
        vLine(endX, cy, endX + dir * 3, cy - 9, { stroke, strokeWidth: sw * 1.2 }),
        vCircle(endX, cy, 1.8, { stroke, fill: theme.symbolFill, strokeWidth: sw }),
      );
    } else if (side.manual === 'pedal') {
      prims.push(
        vLine(cursor, cy, endX, cy, { stroke, strokeWidth: sw }),
        vPoly(
          [
            { x: endX - dir * 2, y: cy - 5 },
            { x: endX + dir * 5, y: cy + 3 },
            { x: endX + dir * 2, y: cy + 6 },
            { x: endX - dir * 5, y: cy },
          ],
          true,
          { stroke, fill: theme.symbolFill, strokeWidth: sw },
        ),
      );
    } else if (side.manual === 'mushroom') {
      prims.push(
        vLine(cursor, cy, endX, cy, { stroke, strokeWidth: sw }),
        vRect(
          dir > 0 ? endX : endX - 4,
          cy - 6,
          4,
          12,
          { stroke: theme.faultColor, fill: theme.faultColor, strokeWidth: sw },
        ),
      );
    } else {
      // Detent latch
      prims.push(
        vLine(cursor, cy, endX, cy, { stroke, strokeWidth: sw }),
        vPoly(
          [
            { x: endX, y: cy - 6 },
            { x: endX + dir * 3, y: cy },
            { x: endX, y: cy + 6 },
          ],
          false,
          { stroke, strokeWidth: sw },
        ),
      );
    }
    cursor = endX + dir * 3;
  }

  if (side.detent) {
    const dx = cursor + dir * 4;
    prims.push(
      vLine(dx, cy - 6, dx, cy + 6, { stroke, strokeWidth: sw }),
      vPoly(
        [
          { x: dx - filDir(dir, 3), y: cy - 3 },
          { x: dx, y: cy },
          { x: dx - filDir(dir, 3), y: cy + 3 },
        ],
        false,
        { stroke, strokeWidth: sw },
      ),
    );
    cursor = dx + dir * 3;
  }

  // Electric actuation (solenoid rectangle with diagonal bar)
  if (side.electric !== 'none') {
    const startX = cursor + dir * 3;
    const boxW = 14;
    const rectX = dir > 0 ? startX : startX - boxW;
    const rectY = cy - boxH * 0.35;
    const rectH = boxH * 0.7;
    const isProp = side.electric === 'proportional';
    prims.push(
      vLine(cursor, cy, dir > 0 ? rectX : rectX + boxW, cy, { stroke, strokeWidth: sw }),
      vRect(rectX, rectY, boxW, rectH, {
        stroke,
        fill: ctx.state?.energized ? theme.coilOnFill : theme.symbolFill,
        strokeWidth: sw,
      }),
      // IEC solenoid diagonal line
      vLine(rectX + 2, rectY + rectH - 2, rectX + boxW - 2, rectY + 2, {
        stroke,
        strokeWidth: sw * 0.9,
      }),
    );
    if (isProp) {
      // Proportional solenoid arrow through rectangle
      prims.push(
        ...directedArrow(
          rectX + boxW - 2,
          rectY + rectH + 2,
          rectX + 2,
          rectY - 3,
          theme.elec24V,
          true,
          1.1,
          3,
        ),
      );
    }
    cursor = dir > 0 ? rectX + boxW : rectX;
  }

  // Pilot / fluid actuation triangle
  if (side.fluid !== 'none') {
    const tx = cursor + dir * 8;
    prims.push(
      vLine(cursor, cy, tx - dir * 4, cy, { stroke, strokeWidth: sw }),
      ...drawTriangle(
        tx,
        cy,
        dir > 0 ? Math.PI : 0,
        7,
        stroke,
        hydraulic,
        hydraulic ? stroke : undefined,
        sw,
      ),
    );
  }

  // Mechanical roller/plunger
  if (side.mechanical !== 'none') {
    const mx = cursor + dir * outStep;
    prims.push(vLine(cursor, cy, mx, cy, { stroke, strokeWidth: sw }));
    if (side.mechanical === 'roller' || side.mechanical === 'idle_roller') {
      prims.push(vCircle(mx + dir * 4, cy, 3.5, { stroke, fill: theme.symbolFill, strokeWidth: sw }));
    } else {
      prims.push(vLine(mx, cy - 5, mx, cy + 5, { stroke, strokeWidth: sw }));
    }
  }

  return prims;
}

function filDir(dir: -1 | 1, k: number): number {
  return dir * k;
}

/**
 * Complete data-driven directional control valve renderer for pneumatics and hydraulics.
 */
export function buildDirectionalValvePrimitives(ctx: SymbolBuildContext, hydraulic: boolean): VectorPrimitive[] {
  const { w, h, comp, state, theme, stroke, sw } = ctx;
  const prims: VectorPrimitive[] = [];
  const cfg = comp.valveConfig ?? defaultValveConfigForType(comp.typeId, hydraulic);

  const positions = cfg.positions === 3 ? 3 : 2;
  const boxH = Math.min(h * 0.44, 26);
  const boxW = positions === 3 ? Math.min(w * 0.22, 22) : Math.min(w * 0.27, 26);
  const totalW = boxW * positions;
  const cx = w / 2;
  const cy = h * 0.5;
  const leftX = cx - totalW / 2;
  const topY = cy - boxH / 2;

  // Determine active box index from runtime state
  const spoolRaw = state?.spoolPosition ?? cfg.initialPosition ?? 0;
  let activeBox = 0;
  let continuousOffset = 0;
  if (positions === 3) {
    if (spoolRaw < -0.25 || spoolRaw > 2.25) {
      activeBox = 1;
      continuousOffset = clamp(spoolRaw, -1, 1);
    } else if (spoolRaw > 1.4) {
      activeBox = 2;
    } else if (spoolRaw < 0.6 && spoolRaw > -0.1) {
      activeBox = 0;
    } else {
      activeBox = Math.round(spoolRaw) as 0 | 1 | 2;
    }
  } else {
    if (spoolRaw < -0.1 || spoolRaw > 1.4) {
      activeBox = 1;
    } else {
      activeBox = spoolRaw >= 0.5 ? 1 : 0;
    }
  }

  // Draw switching boxes
  for (let i = 0; i < positions; i++) {
    const bx = leftX + i * boxW;
    const isActive = i === activeBox;
    prims.push(
      vRect(bx, topY, boxW, boxH, {
        stroke: isActive ? theme.activeBoxStroke : stroke,
        fill: isActive ? theme.activeBoxFill : theme.symbolFill,
        strokeWidth: isActive ? sw * 1.35 : sw,
      }),
    );

    const boxSpec = cfg.boxes[i];
    if (!boxSpec) continue;

    // Port coordinates inside box
    const portPos = (portId: string): Point2D => {
      const id = portId.toUpperCase();
      if (cfg.ways === 2) {
        if (id === 'P' || id === '1') return { x: bx + boxW * 0.5, y: topY };
        if (id === 'A' || id === '2') return { x: bx + boxW * 0.5, y: topY + boxH };
      }
      if (cfg.ways === 3) {
        if (id === 'A' || id === '2') return { x: bx + boxW * 0.5, y: topY };
        if (id === 'P' || id === '1') return { x: bx + boxW * 0.38, y: topY + boxH };
        if (id === 'R' || id === 'T' || id === '3' || id === '5')
          return { x: bx + boxW * 0.68, y: topY + boxH };
      }
      if (cfg.ways === 4) {
        if (id === 'A' || id === '4') return { x: bx + boxW * 0.28, y: topY };
        if (id === 'B' || id === '2') return { x: bx + boxW * 0.72, y: topY };
        if (id === 'P' || id === '1') return { x: bx + boxW * 0.28, y: topY + boxH };
        if (id === 'T' || id === 'R' || id === '3' || id === '5')
          return { x: bx + boxW * 0.72, y: topY + boxH };
      }
      // 5 ways
      if (id === 'A' || id === '4') return { x: bx + boxW * 0.24, y: topY };
      if (id === 'B' || id === '2') return { x: bx + boxW * 0.76, y: topY };
      if (id === 'P' || id === '1') return { x: bx + boxW * 0.5, y: topY + boxH };
      if (id === 'R' || id === '5') return { x: bx + boxW * 0.2, y: topY + boxH };
      if (id === 'S' || id === '3') return { x: bx + boxW * 0.8, y: topY + boxH };
      return { x: bx + boxW * 0.5, y: topY + boxH };
    };

    const arrowColor = hydraulic ? theme.hydHighPressure : stroke;

    const drawBoxPath = (path: ValveBoxPath): void => {
      const p1 = portPos(path.from);
      const p2 = portPos(path.to);
      const midY = topY + boxH * 0.48;
      // Route: from p1 inward to midY, horizontally/vertically, then to p2
      // Slight x inset so arrows stay inside box
      const p1In = { x: p1.x, y: p1.y < cy ? midY * 0.55 + p1.y * 0.45 : (midY + p1.y) * 0.5 };
      const p2In = { x: p2.x, y: p2.y < cy ? midY * 0.55 + p2.y * 0.45 : (midY + p2.y) * 0.5 };
      const pts: Point2D[] = [p1, p1In, { x: p2.x, y: p1In.y }, p2In, p2];

      // Avoid degenerate zero-length segments
      const cleanPts: Point2D[] = [pts[0]!];
      for (let k = 1; k < pts.length; k++) {
        const prev = cleanPts[cleanPts.length - 1]!;
        const cur = pts[k]!;
        if (Math.hypot(cur.x - prev.x, cur.y - prev.y) > 0.2) {
          cleanPts.push(cur);
        }
      }

      prims.push(vPoly(cleanPts, false, { stroke: arrowColor, strokeWidth: sw }));

      if (path.directed) {
        // Draw arrow along the last non-zero segment pointing toward p2
        const last = cleanPts[cleanPts.length - 1]!;
        const prev = cleanPts[Math.max(0, cleanPts.length - 2)]!;
        const ang = Math.atan2(last.y - prev.y, last.x - prev.x);
        prims.push(
          ...arrowHead(last.x, last.y, ang, 3.2, arrowColor, hydraulic, sw),
        );
      }

      if (path.throttled) {
        // Restriction arcs at midpoint
        const mx = (p1.x + p2.x) * 0.5;
        const my = p1In.y;
        prims.push(
          vArc(mx - 2, my, 3.5, -Math.PI / 2, Math.PI / 2, { stroke: arrowColor, strokeWidth: sw }),
          vArc(mx + 2, my, 3.5, Math.PI / 2, (3 * Math.PI) / 2, { stroke: arrowColor, strokeWidth: sw }),
        );
      }
    };

    for (const p of boxSpec.paths) {
      drawBoxPath(p);
    }

    // T-blocks for blocked ports
    for (const blk of boxSpec.blocked) {
      const bp = portPos(blk);
      const isTop = Math.abs(bp.y - topY) < 1;
      const blockInset = 4.5;
      const barY = isTop ? bp.y + blockInset : bp.y - blockInset;
      prims.push(
        vLine(bp.x, bp.y, bp.x, barY, { stroke: arrowColor, strokeWidth: sw }),
        vLine(bp.x - 3.2, barY, bp.x + 3.2, barY, { stroke: arrowColor, strokeWidth: sw * 1.15 }),
      );
    }

    // Exhaust triangles on 5-way bottom outer ports in active box
    if (cfg.ways === 5 && isActive) {
      const rPos = portPos('R');
      const sPos = portPos('S');
      prims.push(
        ...drawTriangle(rPos.x, topY + boxH + 3, -Math.PI / 2, 3.6, stroke, hydraulic, arrowColor, sw * 0.9),
        ...drawTriangle(sPos.x, topY + boxH + 3, -Math.PI / 2, 3.6, stroke, hydraulic, arrowColor, sw * 0.9),
      );
    }
  }

  // External port stubs connecting catalog port coordinates straight into outer switching boxes
  if (cfg.ways >= 3) {
    const primsStubColor = stroke;
    const leftBoxCx = leftX + boxW * 0.5;
    const rightBoxCx = leftX + (positions - 1) * boxW + boxW * 0.5;
    const portStubs: Array<{ px: number; py: number; bx: number; by: number }> = [];
    if (cfg.ways === 5) {
      portStubs.push(
        { px: 0, py: h * 0.24, bx: leftBoxCx, by: topY },
        { px: 0, py: h * 0.76, bx: leftBoxCx, by: topY + boxH },
        { px: 0, py: h * 0.5, bx: leftX, by: topY + boxH * 0.5 },
        { px: w, py: h * 0.24, bx: rightBoxCx, by: topY },
        { px: w, py: h * 0.76, bx: rightBoxCx, by: topY + boxH },
      );
    } else if (cfg.ways === 4) {
      portStubs.push(
        { px: 0, py: h * 0.28, bx: leftBoxCx, by: topY },
        { px: w, py: h * 0.28, bx: rightBoxCx, by: topY },
        { px: 0, py: h * 0.74, bx: leftBoxCx, by: topY + boxH },
        { px: w, py: h * 0.74, bx: rightBoxCx, by: topY + boxH },
      );
    } else if (cfg.ways === 3) {
      portStubs.push(
        { px: 0, py: h * 0.34, bx: leftX, by: topY + boxH * 0.5 },
        { px: w, py: h * 0.34, bx: leftX + totalW, by: topY + boxH * 0.5 },
        { px: w, py: h * 0.72, bx: rightBoxCx, by: topY + boxH },
      );
    }
    for (const st of portStubs) {
      if (Math.hypot(st.px - st.bx, st.py - st.by) > 2.5) {
        prims.push(vLine(st.px, st.py, st.bx, st.by, { stroke: primsStubColor, strokeWidth: sw * 0.95 }));
      }
    }
  }

  // Proportional parallel control lines and sliding spool cursor
  if (cfg.proportional) {
    const lineY1 = topY - boxH * 0.78;
    const lineY2 = topY + boxH * 1.62;
    prims.push(
      vLine(leftX - 8, lineY1, leftX + totalW + 8, lineY1, { stroke, strokeWidth: sw * 0.9 }),
      vLine(leftX - 8, lineY2, leftX + totalW + 8, lineY2, { stroke, strokeWidth: sw * 0.9 }),
    );
    // Continuous proportional spool indicator
    const sig = clamp(state?.spoolPosition ?? state?.controlSignal ?? 0, -1, 1);
    const indX = cx + sig * (totalW * 0.35);
    prims.push(
      vLine(indX, lineY1 - 3, indX, lineY2 + 3, {
        stroke: theme.activeBoxStroke,
        strokeWidth: sw * 1.5,
        dash: [2, 1.5],
      }),
    );
  }

  // Port designation labels positioned right next to actual left/right port stubs
  if (cfg.ways >= 3) {
    if (cfg.ways === 5) {
      prims.push(
        vText(2.5, h * 0.24 + 1.5, '4', { fontSize: 4.2, align: 'left', baseline: 'top', color: theme.textMuted, bold: true }),
        vText(2.5, h * 0.76 - 1.5, '2', { fontSize: 4.2, align: 'left', baseline: 'bottom', color: theme.textMuted, bold: true }),
        vText(2.5, h * 0.5, '1', { fontSize: 4.2, align: 'left', baseline: 'middle', color: theme.textMuted, bold: true }),
        vText(w - 2.5, h * 0.24 + 1.5, '5', { fontSize: 4.2, align: 'right', baseline: 'top', color: theme.textMuted, bold: true }),
        vText(w - 2.5, h * 0.76 - 1.5, '3', { fontSize: 4.2, align: 'right', baseline: 'bottom', color: theme.textMuted, bold: true }),
      );
    } else if (cfg.ways === 4) {
      prims.push(
        vText(2.5, h * 0.28 + 1.5, '4', { fontSize: 4.2, align: 'left', baseline: 'top', color: theme.textMuted, bold: true }),
        vText(w - 2.5, h * 0.28 + 1.5, '2', { fontSize: 4.2, align: 'right', baseline: 'top', color: theme.textMuted, bold: true }),
        vText(2.5, h * 0.74 - 1.5, '1', { fontSize: 4.2, align: 'left', baseline: 'bottom', color: theme.textMuted, bold: true }),
        vText(w - 2.5, h * 0.74 - 1.5, '3', { fontSize: 4.2, align: 'right', baseline: 'bottom', color: theme.textMuted, bold: true }),
      );
    } else if (cfg.ways === 3) {
      prims.push(
        vText(2.5, h * 0.34, '1', { fontSize: 4.2, align: 'left', baseline: 'middle', color: theme.textMuted, bold: true }),
        vText(w - 2.5, h * 0.34, '2', { fontSize: 4.2, align: 'right', baseline: 'middle', color: theme.textMuted, bold: true }),
        vText(w - 2.5, h * 0.72, '3', { fontSize: 4.2, align: 'right', baseline: 'middle', color: theme.textMuted, bold: true }),
      );
    }
  }

  // Left & Right actuation symbols
  prims.push(
    ...drawActuationSide(cfg.leftActuation, leftX, cy, -1, boxH, ctx, hydraulic),
    ...drawActuationSide(cfg.rightActuation, leftX + totalW, cy, 1, boxH, ctx, hydraulic),
  );

  // Live flow/state overlay badge
  if (state?.flowLMin !== undefined && Number.isFinite(state.flowLMin) && Math.abs(state.flowLMin) > 0.1) {
    prims.push({
      kind: 'text',
      x: cx,
      y: topY - 4.5,
      text: `${state.flowLMin.toFixed(0)} L/min`,
      fontSize: 3.8,
      align: 'center',
      baseline: 'bottom',
      color: theme.wireWorking,
      bold: true,
      maxWidth: Math.max(36, totalW),
      halo: true,
    });
  }

  return prims;
}

// ============================================================================
// Cylinder Builders (ISO 1219-1)
// ============================================================================

function drawDistanceMarkersOnCylinder(
  xStart: number,
  xEnd: number,
  y: number,
  markers: Array<{ label: string; startMm: number; endMm: number }>,
  maxStroke: number,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const prims: VectorPrimitive[] = [];
  if (markers.length === 0 || maxStroke <= 0) return prims;
  const span = xEnd - xStart;
  prims.push(vLine(xStart, y, xEnd, y, { stroke: theme.textSecondary, strokeWidth: 0.9 }));
  for (const m of markers) {
    const tx = xStart + clamp(m.startMm / maxStroke, 0, 1) * span;
    prims.push(
      vLine(tx, y - 2.2, tx, y + 2.2, { stroke: theme.digitalActive, strokeWidth: 1.1 }),
      vText(tx, y - 3.5, m.label, {
        fontSize: 5.2,
        align: 'center',
        baseline: 'bottom',
        color: theme.textSecondary,
      }),
    );
  }
  return prims;
}

function buildCylinder(ctx: SymbolBuildContext, acting: CylinderActing): VectorPrimitive[] {
  const { w, h, comp, state, theme, stroke, sw } = ctx;
  const prims: VectorPrimitive[] = [];
  const cfg: CylinderConfig | undefined = comp.cylinderConfig;

  const strokeRatio = clamp(
    state?.strokeRatio ?? (cfg ? cfg.initialPosMm / Math.max(1, cfg.strokeMm) : 0.25),
    0,
    1,
  );
  const pA = state?.pressureABar;
  const pB = state?.pressureBBar;
  const totalStrokeMm = cfg?.strokeMm ?? 100;

  // Rodless cylinder has a distinct mechanical layout
  if (acting === 'rodless') {
    const barrelX = w * 0.1;
    const barrelW = w * 0.8;
    const barrelY = h * 0.36;
    const barrelH = h * 0.34;
    const pistonMin = barrelX + 8;
    const pistonMax = barrelX + barrelW - 24;
    const carriageX = pistonMin + strokeRatio * (pistonMax - pistonMin);

    // Chamber fills
    const fillA = pA !== undefined && pA > 0.15
      ? mixColors(theme.symbolFill, getPressureColor(pA, 'pneumatic', theme), clamp(pA / 7, 0.15, 0.45))
      : theme.symbolFill;
    const fillB = pB !== undefined && pB > 0.15
      ? mixColors(theme.symbolFill, getPressureColor(pB, 'pneumatic', theme), clamp(pB / 7, 0.15, 0.45))
      : theme.symbolFill;

    if (fillA !== theme.symbolFill) {
      prims.push(vRect(barrelX + 1, barrelY + 1, carriageX - barrelX - 1, barrelH - 2, { fill: fillA, stroke: 'none' }));
    }
    if (fillB !== theme.symbolFill) {
      prims.push(vRect(carriageX + 14, barrelY + 1, barrelX + barrelW - (carriageX + 14) - 1, barrelH - 2, { fill: fillB, stroke: 'none' }));
    }

    prims.push(
      vRect(barrelX, barrelY, barrelW, barrelH, { stroke, fill: theme.symbolFill, strokeWidth: sw }),
      // End caps
      vRect(barrelX - 4, barrelY - 2, 4, barrelH + 4, { stroke, fill: theme.symbolSubtleFill, strokeWidth: sw }),
      vRect(barrelX + barrelW, barrelY - 2, 4, barrelH + 4, { stroke, fill: theme.symbolSubtleFill, strokeWidth: sw }),
      // Moving piston + external carriage yoke
      vRect(carriageX, barrelY + 1.5, 12, barrelH - 3, { stroke, fill: theme.symbolSubtleFill, strokeWidth: sw * 1.1 }),
      vRect(carriageX + 2, barrelY + barrelH + 1, 8, 6, { stroke, fill: theme.metalFill, strokeWidth: sw }),
    );
    // Guide slot line
    prims.push(vLine(barrelX + 4, barrelY + barrelH * 0.5, barrelX + barrelW - 4, barrelY + barrelH * 0.5, {
      stroke: theme.textMuted,
      strokeWidth: 0.7,
      dash: [3, 2],
    }));

    if (cfg && cfg.markers.length > 0) {
      prims.push(...drawDistanceMarkersOnCylinder(pistonMin, pistonMax, barrelY + barrelH + 12, cfg.markers, totalStrokeMm, theme));
    }
    return prims;
  }

  // Horizontal cylinder: barrel + piston + rod
  const isTandem = acting === 'tandem';
  const isMulti = acting === 'multiposition';
  const isSingle = acting === 'single';

  const leftActMargin = 12;
  const rightRodMargin = isTandem ? 18 : 24;
  const barrelX = leftActMargin;
  const barrelW = Math.max(24, w - leftActMargin - rightRodMargin);
  const barrelY = h * 0.28;
  const barrelH = h * 0.38;
  const barrelCy = barrelY + barrelH * 0.5;

  const pistonW = isTandem || isMulti ? 8 : 7;
  const travel = Math.max(8, barrelW - pistonW - 14);

  const pA2 = state?.pressureABar;
  const pB2 = state?.pressureBBar;

  const makeTint = (p: number | undefined): string => {
    if (p === undefined || p <= 0.15) return theme.symbolFill;
    return mixColors(theme.symbolFill, getPressureColor(p, 'pneumatic', theme), clamp(p / 7, 0.15, 0.52));
  };

  if (isTandem || isMulti) {
    // Two chambers: Piston 1 and Piston 2
    const midBar = barrelX + barrelW * 0.48;
    const travelEach = Math.max(5, barrelW * 0.44 - pistonW - 6);
    const p1X = barrelX + 5 + strokeRatio * travelEach;
    const p2X = midBar + 5 + strokeRatio * travelEach;

    // Chamber fills
    const fillA1 = makeTint(pA2);
    const fillB1 = makeTint(pB2);
    if (fillA1 !== theme.symbolFill) {
      prims.push(vRect(barrelX + 1, barrelY + 1, p1X - barrelX - 1, barrelH - 2, { fill: fillA1, stroke: 'none' }));
    }
    if (fillB1 !== theme.symbolFill) {
      prims.push(vRect(p1X + pistonW, barrelY + 1, midBar - (p1X + pistonW), barrelH - 2, { fill: fillB1, stroke: 'none' }));
    }
    if (fillA1 !== theme.symbolFill) {
      prims.push(vRect(midBar + 1, barrelY + 1, p2X - midBar - 1, barrelH - 2, { fill: fillA1, stroke: 'none' }));
    }
    if (fillB1 !== theme.symbolFill) {
      prims.push(vRect(p2X + pistonW, barrelY + 1, barrelX + barrelW - (p2X + pistonW) - 1, barrelH - 2, { fill: fillB1, stroke: 'none' }));
    }

    prims.push(
      vRect(barrelX, barrelY, barrelW, barrelH, { stroke, fill: 'none', strokeWidth: sw }),
      // Center divider wall
      vLine(midBar, barrelY, midBar, barrelY + barrelH, { stroke, strokeWidth: sw * 1.15 }),
      // Piston 1 & Piston 2
      vRect(p1X, barrelY + 1.5, pistonW, barrelH - 3, { stroke, fill: theme.symbolSubtleFill, strokeWidth: sw }),
      vRect(p2X, barrelY + 1.5, pistonW, barrelH - 3, { stroke, fill: theme.symbolSubtleFill, strokeWidth: sw }),
      // Coupling rod between pistons
      vLine(p1X + pistonW, barrelCy, midBar, barrelCy, { stroke, strokeWidth: sw * 1.4 }),
      vLine(midBar, barrelCy, p2X, barrelCy, { stroke, strokeWidth: sw * 1.4 }),
      // Output rod
      vLine(p2X + pistonW, barrelCy, w - 4, barrelCy, { stroke, strokeWidth: sw * 1.8 }),
    );

    // Tandem has port connections between chambers; multiposition has external stops
    if (isTandem) {
      prims.push(
        vLine(midBar - 6, barrelY, midBar - 6, h * 0.08, { stroke: theme.wireWorking, strokeWidth: 1.1 }),
        vText(midBar - 6, h * 0.07, 'A2', { fontSize: 5.5, align: 'center', baseline: 'bottom', color: theme.textSecondary }),
      );
    } else {
      // Multi-position stop block markers
      const stopX = barrelX + pistonW + 14;
      prims.push(
        vRect(stopX, barrelY + barrelH + 2, 4, 5, { stroke, fill: theme.metalFill, strokeWidth: 1 }),
        vText(stopX + 2, barrelY + barrelH + 10, 'M', { fontSize: 5.2, align: 'center', color: theme.textMuted }),
      );
    }

    if (state?.positionMm !== undefined) {
      prims.push({
        kind: 'text',
        x: w / 2,
        y: h * 0.92,
        text: `${state.positionMm.toFixed(1)} / ${totalStrokeMm.toFixed(0)} mm`,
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

  // Standard double / single acting cylinder
  const pistonX = barrelX + 5 + strokeRatio * travel;
  const fillA = makeTint(pA2);
  const fillB = makeTint(pB2);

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

  // Barrel outline
  prims.push(vRect(barrelX, barrelY, barrelW, barrelH, { stroke, fill: 'none', strokeWidth: sw }));

  // External port stubs from catalog port coordinates (left edge) directly into barrel
  if (isSingle) {
    prims.push(vLine(0, barrelCy, barrelX, barrelCy, { stroke: theme.wireWorking, strokeWidth: sw * 1.15 }));
  } else {
    prims.push(
      vLine(0, h * 0.24, barrelX + 4, barrelY, { stroke: theme.wireWorking, strokeWidth: sw * 1.15 }),
      vLine(0, h * 0.78, barrelX + 4, barrelY + barrelH, { stroke: theme.wireWorking, strokeWidth: sw * 1.15 }),
    );
  }

  // Cushioning blocks at barrel ends if configured
  const hasCushion = (cfg?.cushioningLengthMm ?? 0) > 0;
  if (hasCushion) {
    const cw = Math.min(5, (barrelW * 0.08));
    prims.push(
      vLine(barrelX + cw, barrelY, barrelX + cw, barrelY + barrelH, { stroke: theme.symbolSecondaryStroke, strokeWidth: 0.85 }),
      vLine(barrelX + barrelW - cw, barrelY, barrelX + barrelW - cw, barrelY + barrelH, { stroke: theme.symbolSecondaryStroke, strokeWidth: 0.85 }),
    );
  }

  // Moving piston + magnetic ring + rod
  prims.push(
    vRect(pistonX, barrelY + 1.5, pistonW, barrelH - 3, {
      stroke,
      fill: theme.symbolSubtleFill,
      strokeWidth: sw,
    }),
    vLine(pistonX + pistonW, barrelCy, w - 2, barrelCy, { stroke, strokeWidth: sw * 1.85 }),
  );

  if (cfg?.magneticPiston) {
    prims.push(
      vRect(pistonX + pistonW * 0.28, barrelY + 4, pistonW * 0.44, barrelH - 8, {
        stroke: theme.elecSignal,
        fill: theme.elecSignal,
        strokeWidth: 0.8,
      }),
    );
  }

  if (cfg?.doubleRod && !isSingle) {
    prims.push(vLine(barrelX, barrelCy, pistonX, barrelCy, { stroke, strokeWidth: sw * 1.6 }));
  }

  if (isSingle) {
    // Return spring compressing inside chamber B (right side)
    const springCx1 = pistonX + pistonW + 1.5;
    const springCx2 = barrelX + barrelW - 2.5;
    if (springCx2 > springCx1 + 2) {
      prims.push(...drawSpring(springCx1, barrelCy, springCx2, barrelCy, 4, barrelH * 0.24, stroke, sw * 0.9));
    }
  }

  if (cfg && (cfg.magneticPiston || cfg.markers.length > 0) && !(cfg.markers.length === 2 && cfg.markers[0]?.label === 'Retracted' && cfg.markers[1]?.label === 'Extended')) {
    prims.push(
      ...drawDistanceMarkersOnCylinder(
        barrelX + 5,
        barrelX + 5 + travel,
        barrelY + barrelH + 7,
        cfg.markers,
        totalStrokeMm,
        theme,
      ),
    );
  }

  if (state?.positionMm !== undefined) {
    prims.push({
      kind: 'text',
      x: w / 2,
      y: h * 0.92,
      text: `${state.positionMm.toFixed(1)} mm`,
      fontSize: 4.1,
      align: 'center',
      color: theme.textPrimary,
      bold: true,
      maxWidth: Math.max(32, w * 0.78),
      halo: true,
    });
  }

  return prims;
}

// ============================================================================
// Body Builders for Individual Pneumatic Components
// ============================================================================

function buildAirSupply(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const cy = h * 0.5;
  const cx = w * 0.44;
  const r = Math.min(w, h) * 0.28;
  const prims: VectorPrimitive[] = [];
  // ISO 1219-1 compressed air supply: hollow triangle pointing outward with stem to port (w, h/2)
  prims.push(
    vLine(cx, cy, w - 4, cy, { stroke, strokeWidth: sw * 1.25 }),
    ...drawSupplyTriangle(cx, cy, 0, stroke, false, r, sw * 1.3),
    vCircle(w - 4, cy, 1.8, { stroke, fill: theme.symbolFill, strokeWidth: sw }),
  );
  return prims;
}

function buildFrlUnit(ctx: SymbolBuildContext, simplified: boolean): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cy = h * 0.5;

  if (simplified) {
    const cx = w * 0.5;
    const r = Math.min(w, h) * 0.34;
    prims.push(
      // Inlet/outlet stems to ports 1 (0, h/2) and 2 (w, h/2)
      vLine(0, cy, cx - r, cy, { stroke, strokeWidth: sw * 1.15 }),
      vLine(cx + r, cy, w, cy, { stroke, strokeWidth: sw * 1.15 }),
      vPoly(
        [
          { x: cx, y: cy - r },
          { x: cx + r, y: cy },
          { x: cx, y: cy + r },
          { x: cx - r, y: cy },
        ],
        true,
        { stroke, fill: theme.symbolFill, strokeWidth: sw },
      ),
      vLine(cx - r * 0.35, cy + r * 0.35, cx + r * 0.35, cy - r * 0.35, {
        stroke,
        strokeWidth: sw * 0.85,
        dash: [2.5, 1.8],
      }),
      ...directedArrow(cx - r * 0.5, cy, cx + r * 0.5, cy, stroke, true, sw, 2.8),
    );
  } else {
    // Horizontal 3-stage FRL: Inlet(0, cy) -> Filter -> Regulator -> Lubricator -> Outlet(w, cy) + Drain(w/2, h)
    const filterX = w * 0.22;
    const regX = w * 0.50;
    const lubX = w * 0.78;
    const r = Math.min(h * 0.22, 8.5);

    prims.push(
      // Horizontal main bus connecting port 1 (0, h/2) -> port 2 (w, h/2)
      vLine(0, cy, w, cy, { stroke, strokeWidth: sw * 1.15 }),
      // Drain drop line from filter bowl down to port 3 (w/2, h)
      vLine(filterX, cy + r + 7, filterX, h * 0.88, { stroke, strokeWidth: sw * 0.85 }),
      vLine(filterX, h * 0.88, w * 0.5, h * 0.88, { stroke, strokeWidth: sw * 0.85 }),
      vLine(w * 0.5, h * 0.88, w * 0.5, h, { stroke, strokeWidth: sw * 0.85 }),
    );

    // 1) Filter diamond + water bowl
    prims.push(
      vPoly(
        [
          { x: filterX, y: cy - r },
          { x: filterX + r, y: cy },
          { x: filterX, y: cy + r },
          { x: filterX - r, y: cy },
        ],
        true,
        { stroke, fill: theme.symbolFill, strokeWidth: sw },
      ),
      vLine(filterX - r * 0.45, cy + r * 0.45, filterX + r * 0.45, cy - r * 0.45, {
        stroke,
        strokeWidth: sw * 0.85,
        dash: [2, 1.5],
      }),
      vLine(filterX, cy + r, filterX, cy + r + 7, { stroke, strokeWidth: sw * 0.85 }),
      vCircle(filterX, cy + r + 8.5, 1.6, { stroke, fill: theme.wireLowPressure, strokeWidth: 0.8 }),
    );

    // 2) Regulator square + spring + adjustment arrow
    const regR = 7.5;
    prims.push(
      vRect(regX - regR, cy - regR, regR * 2, regR * 2, { stroke, fill: theme.symbolFill, strokeWidth: sw }),
      ...directedArrow(regX, cy - regR, regX, cy + regR, stroke, true, sw, 2.8),
      ...drawSpring(regX + regR, cy, regX + regR + 7, cy, 3, 2.8, stroke, sw * 0.85),
    );

    // 3) Lubricator (circle with oil droplet) + drain drop
    const lubR = 7.5;
    prims.push(
      vCircle(lubX, cy, lubR, { stroke, fill: theme.symbolFill, strokeWidth: sw }),
      vPoly(
        [
          { x: lubX, y: cy - 4.2 },
          { x: lubX + 2.4, y: cy + 0.8 },
          { x: lubX, y: cy + 3.8 },
          { x: lubX - 2.4, y: cy + 0.8 },
        ],
        true,
        { stroke: theme.warningColor, fill: theme.energizedFill, strokeWidth: 1 },
      ),
    );
  }
  return prims;
}

function buildStartupValve(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, stroke, sw, theme, state } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.5;
  const bw = Math.min(w * 0.34, 16);
  const bh = Math.min(h * 0.42, 22);

  // 3/2 soft-start valve box + delayed pressure ramp indicator + pilot knob
  prims.push(
    vRect(cx - bw, cy - bh / 2, bw * 2, bh, { stroke, fill: theme.symbolFill, strokeWidth: sw }),
    ...directedArrow(cx - bw * 0.35, cy + bh / 2, cx - bw * 0.35, cy - bh / 2, stroke, false, sw, 3),
    // Internal bypass restriction arc
    vArc(cx + bw * 0.35, cy, 3.5, -Math.PI / 2, Math.PI / 2, { stroke: theme.wireWorking, strokeWidth: sw }),
    vArc(cx + bw * 0.155, cy, 3.5, Math.PI / 2, (3 * Math.PI) / 2, { stroke: theme.wireWorking, strokeWidth: sw }),
    // Top manual knob / pilot
    vLine(cx, cy - bh / 2, cx, cy - bh / 2 - 8, { stroke, strokeWidth: sw }),
    vRect(cx - 5, cy - bh / 2 - 12, 10, 4, { stroke, fill: theme.symbolSubtleFill, strokeWidth: sw }),
    // Exhaust triangle bottom-right
    ...drawExhaustPort(cx + bw * 0.45, cy + bh / 2 + 4, -Math.PI / 2, stroke, false, 3.8, sw * 0.9),
    // Pressure ramp curve icon
    vPoly(
      [
        { x: w * 0.76, y: h * 0.68 },
        { x: w * 0.82, y: h * 0.34 },
        { x: w * 0.92, y: h * 0.34 },
      ],
      false,
      { stroke: theme.wireWorking, strokeWidth: sw * 0.9 },
    ),
  );
  if (state?.energized) {
    prims.push(vCircle(w * 0.84, h * 0.24, 2.5, { fill: theme.grafcetActive, stroke: theme.grafcetActive }));
  }
  return prims;
}

function buildSilencer(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.54;
  const s = Math.min(w, h) * 0.42;

  // ISO 1219-1 exhaust silencer: tapered cone / triangle with internal baffle bars
  prims.push(
    vLine(cx, h * 0.06, cx, cy - s * 0.45, { stroke, strokeWidth: sw * 1.2 }),
    vPoly(
      [
        { x: cx - s * 0.2, y: cy - s * 0.42 },
        { x: cx + s * 0.2, y: cy - s * 0.42 },
        { x: cx + s * 0.46, y: cy + s * 0.42 },
        { x: cx - s * 0.46, y: cy + s * 0.42 },
      ],
      true,
      { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 },
    ),
    vLine(cx - s * 0.28, cy - s * 0.12, cx + s * 0.28, cy - s * 0.12, { stroke, strokeWidth: sw * 0.85 }),
    vLine(cx - s * 0.34, cy + s * 0.14, cx + s * 0.34, cy + s * 0.14, { stroke, strokeWidth: sw * 0.85 }),
  );
  return prims;
}

function buildAccumulator(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, stroke, sw, theme, state } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.54;
  const capW = Math.min(w * 0.42, 20);
  const capH = Math.min(h * 0.48, 26);

  const p = state?.pressureBar ?? 0;
  const fill = p > 0.2
    ? mixColors(theme.symbolFill, theme.wireLowPressure, clamp(p / 8, 0.2, 0.65))
    : theme.symbolFill;

  prims.push(
    vLine(cx, h * 0.06, cx, cy - capH / 2, { stroke, strokeWidth: sw * 1.2 }),
    vRect(cx - capW / 2, cy - capH / 2, capW, capH, {
      stroke,
      fill,
      strokeWidth: sw * 1.15,
      rx: capW * 0.45,
    }),
    // Internal separator diaphragm line
    vLine(cx - capW * 0.36, cy, cx + capW * 0.36, cy, { stroke, strokeWidth: sw * 0.95 }),
    // Gas-side dashed top
    vLine(cx, cy - capH / 2 + 2, cx, cy - 2, { stroke: theme.textMuted, strokeWidth: 0.8, dash: [2, 2] }),
  );
  if (p > 0.2) {
    prims.push(
      vText(cx, cy + capH * 0.25, fmtVal(p, 'bar', 1) ?? '', {
        fontSize: 5.5,
        align: 'center',
        color: theme.wireWorking,
      }),
    );
  }
  return prims;
}

function buildManifold(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const barX = w * 0.14;
  const barY = h * 0.42;
  const barW = w * 0.72;
  const barH = h * 0.18;
  prims.push(
    vRect(barX, barY, barW, barH, { stroke, fill: theme.symbolSubtleFill, strokeWidth: sw }),
    // Inlet at bottom center
    vLine(w / 2, h * 0.94, w / 2, barY + barH, { stroke, strokeWidth: sw * 1.1 }),
    vCircle(w / 2, barY + barH, 1.6, { fill: stroke, stroke: stroke }),
  );
  // 4 distribution outlet ports along top
  for (let i = 0; i < 4; i++) {
    const px = barX + barW * (0.14 + i * 0.24);
    prims.push(
      vLine(px, barY, px, h * 0.1, { stroke, strokeWidth: sw }),
      vCircle(px, barY, 1.5, { fill: stroke, stroke: stroke }),
    );
  }
  return prims;
}

function buildTJunction(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, stroke, sw, state, theme } = ctx;
  const cx = w / 2;
  const cy = h * 0.5;
  const color = getPressureColor(state?.pressureBar, 'pneumatic', theme);
  return [
    vLine(cx, cy, w * 0.9, cy, { stroke: color, strokeWidth: sw * 1.5 }),
    vLine(cx, cy, cx, cy + h * 0.42, { stroke: color, strokeWidth: sw * 1.5 }),
    vLine(w * 0.1, cy, cx, cy, { stroke: color, strokeWidth: sw * 1.5 }),
    vCircle(cx, cy, 2.4, { fill: color, stroke: color, strokeWidth: 1 }),
  ];
}

function buildFluidicMuscle(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, comp, state, theme, stroke, sw } = ctx;
  const prims: VectorPrimitive[] = [];
  const ratio = clamp(state?.strokeRatio ?? 0.25, 0, 1);
  const maxStroke = comp.cylinderConfig?.strokeMm ?? 100;

  const x1 = w * 0.2;
  const x2 = w * 0.78;
  const cy = h * 0.5;
  const fullLen = x2 - x1;
  const len = fullLen * (1 - 0.22 * ratio);
  const cx = w / 2;
  const curX1 = cx - len / 2;
  const curX2 = cx + len / 2;
  const bulge = h * (0.14 + 0.2 * (1 - ratio));

  // Braided muscle outline (top and bottom curved polylines)
  const topPts: Point2D[] = [];
  const botPts: Point2D[] = [];
  const segs = 12;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = curX1 + len * t;
    const env = Math.sin(t * Math.PI);
    const dy = bulge * env;
    topPts.push({ x, y: cy - dy });
    botPts.push({ x, y: cy + dy });
  }

  // End fittings + moving load rod
  prims.push(
    vRect(curX1 - 8, cy - 5, 8, 10, { stroke, fill: theme.metalFill, strokeWidth: sw }),
    vRect(curX2, cy - 5, 8, 10, { stroke, fill: theme.metalFill, strokeWidth: sw }),
    vLine(curX2 + 8, cy, w - 2, cy, { stroke, strokeWidth: sw * 1.8 }),
    vPoly(topPts, false, { stroke, fill: 'none', strokeWidth: sw * 1.15 }),
    vPoly(botPts, false, { stroke, fill: 'none', strokeWidth: sw * 1.15 }),
    // Membrane fill
    vPoly([...topPts, ...botPts.slice().reverse()], true, {
      stroke: 'none',
      fill: theme.pneumaticFillTint,
      strokeWidth: 0.5,
    }),
  );

  // Braided diamond fiber lines inside muscle
  for (let i = 1; i < 4; i++) {
    const t = i / 4;
    const xc = curX1 + len * t;
    const envTop = bulge * Math.sin(t * Math.PI);
    const xc2 = curX1 + len * Math.min(0.95, t + 0.18);
    const envBot = bulge * Math.sin(Math.min(0.95, t + 0.18) * Math.PI);
    prims.push(
      vLine(xc, cy - envTop, xc2, cy + envBot, { stroke: theme.wireWorking, strokeWidth: 0.75, dash: [2, 1.5] }),
      vLine(xc, cy + envTop, xc2, cy - envBot, { stroke: theme.wireWorking, strokeWidth: 0.75, dash: [2, 1.5] }),
    );
  }

  if (state?.positionMm !== undefined) {
    prims.push(
      vText(w / 2, h * 0.92, `${state.positionMm.toFixed(1)} / ${maxStroke} mm`, {
        fontSize: 5.8,
        align: 'center',
        color: theme.textPrimary,
      }),
    );
  }
  return prims;
}

function buildRotaryMotor(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, state, theme, stroke, sw } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.48;
  const r = Math.min(w, h) * 0.28;
  const running = Math.abs(state?.rpm ?? 0) > 1 || Math.abs(state?.flowLMin ?? 0) > 0.1 || (state?.energized ?? false);

  prims.push(
    vCircle(cx, cy, r, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    // Two inward hollow pneumatic triangles (ISO 1219-1)
    ...drawTriangle(cx - r * 0.15, cy - r * 0.42, Math.PI / 2, 5.2, stroke, false, undefined, sw),
    ...drawTriangle(cx + r * 0.15, cy - r * 0.42, Math.PI / 2, 5.2, stroke, false, undefined, sw),
    // Port stubs
    vLine(cx - r * 0.15, 0, cx - r * 0.15, cy - r * 0.72, { stroke, strokeWidth: sw }),
    vLine(cx + r * 0.15, 0, cx + r * 0.15, cy - r * 0.72, { stroke, strokeWidth: sw }),
    vLine(cx, cy + r, cx, h * 0.94, { stroke, strokeWidth: sw }),
  );

  // Rotating shaft indicator mark
  const angleDeg = running ? (state?.angleDeg ?? 35) : 0;
  const rad = (angleDeg * Math.PI) / 180;
  const pEnd = polarPoint(cx, cy, r * 0.65, rad);
  prims.push(
    vLine(cx, cy, pEnd.x, pEnd.y, {
      stroke: running ? theme.wireWorking : stroke,
      strokeWidth: sw * 1.35,
    }),
  );
  if (running) {
    prims.push(
      vArrowCurve(cx, cy, r * 0.85, rad - 0.4, rad + 0.9, theme.wireWorking, sw),
    );
  }
  return prims;
}

function vArrowCurve(
  cx: number,
  cy: number,
  r: number,
  startAng: number,
  endAng: number,
  color: string,
  sw: number,
): VectorPrimitive {
  const tip = polarPoint(cx, cy, r, endAng);
  const tanAng = endAng + Math.PI / 2;
  return {
    kind: 'polyline',
    points: [
      polarPoint(cx, cy, r, startAng),
      polarPoint(cx, cy, r, (startAng + endAng) * 0.5),
      tip,
      polarPoint(cx, cy, r * 0.86, endAng - 0.25),
    ],
    stroke: color,
    strokeWidth: sw,
  };
}

function buildSemiRotary(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, state, theme, stroke, sw } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.5;
  const r = Math.min(w, h) * 0.3;

  prims.push(
    vCircle(cx, cy, r, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    vCircle(cx, cy, r * 0.16, { stroke, fill: stroke, strokeWidth: 1 }),
    vLine(cx, cy, cx, cy + r, { stroke: theme.textMuted, strokeWidth: 0.85 }),
    vLine(cx - r * 0.22, 0, cx - r * 0.22, cy - Math.sqrt(Math.max(0, r * r - (r * 0.22) ** 2)), { stroke, strokeWidth: sw }),
    vLine(cx + r * 0.22, 0, cx + r * 0.22, cy - Math.sqrt(Math.max(0, r * r - (r * 0.22) ** 2)), { stroke, strokeWidth: sw }),
    vText(cx - r * 0.28, 7, 'A', { fontSize: 5.5, align: 'right', color: theme.textMuted }),
    vText(cx + r * 0.28, 7, 'B', { fontSize: 5.5, align: 'left', color: theme.textMuted }),
  );

  // Oscillating vane angle (-45..+45 deg around bottom)
  const rawRatio = state?.strokeRatio ?? 0.5;
  const rawDeg = state?.angleDeg ?? (rawRatio - 0.5) * 90;
  const clampedDeg = clamp(rawDeg, -45, 45);
  const vaneRad = ((90 + clampedDeg) * Math.PI) / 180;

  const v1 = polarPoint(cx, cy, r * 0.92, vaneRad - 0.18);
  const v2 = polarPoint(cx, cy, r * 0.92, vaneRad + 0.18);
  prims.push(
    vPoly([v1, { x: cx, y: cy }, v2], true, {
      stroke: theme.wireWorking,
      fill: theme.wireLowPressure,
      strokeWidth: sw,
    }),
    vLine(cx, cy, polarPoint(cx, cy, r * 1.25, vaneRad).x, polarPoint(cx, cy, r * 1.25, vaneRad).y, {
      stroke: stroke,
      strokeWidth: sw * 1.4,
    }),
  );
  return prims;
}

function buildThrottle(ctx: SymbolBuildContext, checkBypass: boolean): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.5;

  if (!checkBypass) {
    // Main horizontal line interrupted by adjustable throttle arcs
    prims.push(
      vLine(0, cy, cx - 5, cy, { stroke, strokeWidth: sw * 1.2 }),
      vLine(cx + 5, cy, w, cy, { stroke, strokeWidth: sw * 1.2 }),
      vArc(cx - 2.5, cy, 6, -Math.PI / 2, Math.PI / 2, { stroke, strokeWidth: sw * 1.25 }),
      vArc(cx + 2.5, cy, 6, Math.PI / 2, (3 * Math.PI) / 2, { stroke, strokeWidth: sw * 1.25 }),
      // Adjustment diagonal arrow
      ...directedArrow(cx - 7, cy + 7, cx + 7, cy - 7, theme.wireWorking, true, sw, 3),
    );
  } else {
    // One-way flow control (throttle in parallel with check valve bypass)
    const yMain = h * 0.68;
    const yBypass = h * 0.3;
    prims.push(
      vLine(0, yMain, w, yMain, { stroke, strokeWidth: sw * 1.1 }),
      vLine(w * 0.14, yMain, w * 0.14, yBypass, { stroke, strokeWidth: sw }),
      vLine(w * 0.86, yMain, w * 0.86, yBypass, { stroke, strokeWidth: sw }),
      vLine(w * 0.14, yBypass, w * 0.48, yBypass, { stroke, strokeWidth: sw }),
      vLine(w * 0.52, yBypass, w * 0.86, yBypass, { stroke, strokeWidth: sw }),
      // Throttle arcs on main line
      vArc(cx - 2.2, yMain, 5.2, -Math.PI / 2, Math.PI / 2, { stroke, strokeWidth: sw }),
      vArc(cx + 2.2, yMain, 5.2, Math.PI / 2, (3 * Math.PI) / 2, { stroke, strokeWidth: sw }),
      ...directedArrow(cx - 6, yMain + 7, cx + 6, yMain - 6, theme.wireWorking, true, sw, 2.8),
      // Check valve on bypass (flow right to left or left to right = check blocks reverse)
      ...drawCheckBall(cx, yBypass, 7.5, 1, stroke, false, sw),
      vText(cx, h * 0.92, '1→2 metered', {
        fontSize: 5.2,
        align: 'center',
        color: theme.textMuted,
      }),
    );
  }
  return prims;
}

function buildCheckValve(ctx: SymbolBuildContext, pilot: boolean): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.48;
  const s = Math.min(w * 0.34, 12);

  prims.push(
    vLine(0, cy, cx - s * 0.65, cy, { stroke, strokeWidth: sw * 1.2 }),
    vLine(cx + s * 0.65, cy, w, cy, { stroke, strokeWidth: sw * 1.2 }),
    ...drawCheckBall(cx, cy, s, 1, stroke, false, sw * 1.2),
  );
  if (pilot) {
    const pBar = state?.pressureBar;
    const pilotColor = pBar !== undefined && pBar > 0.1 ? theme.wireWorking : stroke;
    prims.push(
      // Dashed pilot connection from bottom/side into check ball
      vLine(cx - s * 0.2, h * 0.94, cx - s * 0.2, cy + s * 0.65, {
        stroke: pilotColor,
        strokeWidth: sw,
        dash: [2.5, 2],
      }),
      ...directedArrow(cx - s * 0.2, cy + s * 1.1, cx - s * 0.2, cy + s * 0.35, pilotColor, true, sw * 0.9, 2.6),
    );
  }
  return prims;
}

function buildShuttleOr(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const cx = w / 2;
  const cy = h * 0.5;
  const r = Math.min(w, h) * 0.24;
  // ISO 1219-1 shuttle valve: circle with T-branch and solid trigger pebble
  return [
    vCircle(cx, cy, r, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    vLine(0, cy, cx - r, cy, { stroke, strokeWidth: sw * 1.15 }),
    vLine(cx + r, cy, w, cy, { stroke, strokeWidth: sw * 1.15 }),
    vLine(cx, cy + r, cx, h * 0.94, { stroke, strokeWidth: sw * 1.15 }),
    vCircle(cx, cy, r * 0.32, { fill: stroke, stroke, strokeWidth: 0.8 }),
    vLine(cx - r * 0.72, cy, cx + r * 0.72, cy, { stroke: theme.symbolSecondaryStroke, strokeWidth: 0.8 }),
  ];
}

function buildTwoPressureAnd(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const cx = w / 2;
  const cy = h * 0.5;
  const r = Math.min(w, h) * 0.24;
  // ISO 1219-1 two-pressure AND: circle with two opposing/internal seals & central T-spool
  return [
    vCircle(cx, cy, r, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    vLine(0, cy, cx - r, cy, { stroke, strokeWidth: sw * 1.15 }),
    vLine(cx + r, cy, w, cy, { stroke, strokeWidth: sw * 1.15 }),
    vLine(cx, cy + r, cx, h * 0.94, { stroke, strokeWidth: sw * 1.15 }),
    // Two internal seal balls + central bar
    vLine(cx - r * 0.18, cy - r * 0.45, cx - r * 0.18, cy + r * 0.45, { stroke, strokeWidth: sw }),
    vLine(cx + r * 0.18, cy - r * 0.45, cx + r * 0.18, cy + r * 0.45, { stroke, strokeWidth: sw }),
    vCircle(cx - r * 0.18, cy, r * 0.18, { fill: stroke, stroke }),
    vCircle(cx + r * 0.18, cy, r * 0.18, { fill: stroke, stroke }),
    vPoly(
      [
        { x: cx - r * 0.55, y: cy + r * 0.35 },
        { x: cx, y: cy - r * 0.3 },
        { x: cx + r * 0.55, y: cy + r * 0.35 },
      ],
      false,
      { stroke: theme.symbolSecondaryStroke, strokeWidth: 0.85 },
    ),
  ];
}

function buildQuickExhaust(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.52;
  const s = Math.min(w, h) * 0.28;

  prims.push(
    vRect(cx - s, cy - s, s * 2, s * 2, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    // Main flow path left-to-right/up
    ...directedArrow(cx - s, cy + s * 0.3, cx + s, cy + s * 0.3, stroke, false, sw, 3),
    vLine(cx, cy - s, cx, h * 0.06, { stroke, strokeWidth: sw * 1.1 }),
    vLine(0, cy + s * 0.3, cx - s, cy + s * 0.3, { stroke, strokeWidth: sw * 1.1 }),
    vLine(cx + s, cy + s * 0.3, w, cy + s * 0.3, { stroke, strokeWidth: sw * 1.1 }),
    // Rapid exhaust downward with hollow triangle
    ...directedArrow(cx - s * 0.35, cy, cx - s * 0.35, cy + s, stroke, false, sw, 2.8),
    ...drawExhaustPort(cx - s * 0.35, cy + s + 4, Math.PI / 2, stroke, false, 4.2, sw),
    vText(cx + s * 0.35, cy - s * 0.2, 'QE', {
      fontSize: 6,
      align: 'center',
      color: theme.textMuted,
      bold: true,
    }),
  );
  return prims;
}

function buildPressureRegulator(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.54;
  const s = Math.min(w, h) * 0.25;

  prims.push(
    vRect(cx - s, cy - s, s * 2, s * 2, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    ...directedArrow(cx, cy - s, cx, cy + s, stroke, false, sw, 3),
    vLine(0, cy, cx - s, cy, { stroke, strokeWidth: sw }),
    vLine(cx + s, cy, w, cy, { stroke, strokeWidth: sw }),
    // Spring on top with adjustable diagonal arrow
    vLine(cx, cy - s, cx, cy - s - 5, { stroke, strokeWidth: sw }),
    ...drawSpring(cx, cy - s - 5, cx, h * 0.1, 3, s * 0.45, stroke, sw),
    ...directedArrow(cx - s * 0.8, cy - s - 4, cx + s * 0.8, cy - s - 14, theme.wireWorking, true, sw * 0.9, 2.8),
    // Secondary pressure tap
    vLine(cx + s, cy, w * 0.94, cy, { stroke, strokeWidth: sw }),
  );
  if (state?.pressureBar !== undefined) {
    prims.push(
      vText(cx, cy + s + 5, fmtVal(state.pressureBar, 'bar', 1) ?? '', {
        fontSize: 5.6,
        align: 'center',
        color: theme.textPrimary,
      }),
    );
  }
  return prims;
}

function buildPressureRelief(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.52;
  const s = Math.min(w, h) * 0.25;

  prims.push(
    vRect(cx - s, cy - s, s * 2, s * 2, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    // Inlet arrow upward + relief arrow downward/out
    ...directedArrow(cx - s * 0.4, cy + s, cx - s * 0.4, cy - s, stroke, false, sw, 3),
    ...directedArrow(cx + s * 0.4, cy - s, cx + s * 0.4, cy + s, stroke, false, sw, 3),
    vLine(0, cy + s, cx - s, cy + s, { stroke, strokeWidth: sw }),
    vLine(cx + s, cy + s, w, cy + s, { stroke, strokeWidth: sw }),
    // Spring pushing from above
    ...drawSpring(cx, cy - s, cx, h * 0.1, 3, s * 0.45, stroke, sw),
    vLine(cx - s * 0.4, cy - s, cx, cy - s, { stroke, strokeWidth: sw * 0.9 }),
    vLine(cx, cy - s, cx + s * 0.4, cy - s, { stroke, strokeWidth: sw * 0.9 }),
    vText(cx, cy, 'P', { fontSize: 6, align: 'center', baseline: 'middle', color: theme.textMuted, bold: true }),
  );
  return prims;
}

function buildPressureSequence(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.5;
  const s = Math.min(w, h) * 0.24;

  // ISO 1219-1 sequence valve: pressure-controlled directional valve with remote pilot line
  prims.push(
    vRect(cx - s, cy - s, s * 2, s * 2, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    ...directedArrow(cx, cy + s, cx, cy - s, stroke, false, sw, 3),
    vLine(0, cy, cx - s, cy, { stroke, strokeWidth: sw }),
    vLine(cx + s, cy, w * 0.94, cy, { stroke, strokeWidth: sw * 0.9 }),
    // Remote pilot line bottom/right
    vLine(cx - s, cy, cx - s, h * 0.86, { stroke: theme.wireWorking, strokeWidth: sw, dash: [2, 1.5] }),
    // Spring return on right
    ...drawSpring(cx + s, cy, cx + s + 8, cy, 3, 3.2, stroke, sw * 0.85),
    vText(cx, cy + s + 5, 'SEQ', { fontSize: 5.2, align: 'center', color: theme.textMuted }),
  );
  return prims;
}

function buildTimeDelayValve(ctx: SymbolBuildContext, normallyClosed: boolean): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cy = h * 0.44;
  const boxX = w * 0.38;
  const boxW = Math.min(w * 0.42, 26);
  const boxH = Math.min(h * 0.36, 18);

  prims.push(
    // Inlet/outlet line
    vLine(0, cy, boxX, cy, { stroke, strokeWidth: sw }),
    vLine(boxX + boxW, cy, w, cy, { stroke, strokeWidth: sw }),
    // 2/2 valve box
    vRect(boxX, cy - boxH / 2, boxW, boxH, { stroke, fill: theme.symbolFill, strokeWidth: sw }),
  );

  if (normallyClosed) {
    prims.push(...directedArrow(boxX + boxW * 0.5, cy + boxH / 2, boxX + boxW * 0.5, cy - boxH / 2, stroke, false, sw, 2.8));
  } else {
    // NO blocked T-bar + pilot arrow
    prims.push(
      vLine(boxX + boxW * 0.3, cy - boxH / 2, boxX + boxW * 0.3, cy, { stroke, strokeWidth: sw }),
      vLine(boxX + boxW * 0.3 - 3, cy, boxX + boxW * 0.3 + 3, cy, { stroke, strokeWidth: sw }),
      vLine(boxX + boxW * 0.7, cy, boxX + boxW * 0.7, cy + boxH / 2, { stroke, strokeWidth: sw }),
    );
  }

  // Throttle + accumulator capsule below
  const xTh = w * 0.22;
  const yBot = h * 0.76;
  prims.push(
    vLine(xTh, cy, xTh, yBot, { stroke: theme.wireWorking, strokeWidth: sw * 0.9 }),
    vArc(xTh - 2, yBot, 4.2, -Math.PI / 2, Math.PI / 2, { stroke: theme.wireWorking, strokeWidth: sw }),
    vArc(xTh + 2, yBot, 4.2, Math.PI / 2, (3 * Math.PI) / 2, { stroke: theme.wireWorking, strokeWidth: sw }),
    vLine(xTh + 5, yBot, boxX + boxW * 0.5, yBot, { stroke: theme.wireWorking, strokeWidth: sw * 0.9 }),
    vLine(boxX + boxW * 0.5, yBot, boxX + boxW * 0.5, cy + boxH / 2, { stroke: theme.wireWorking, strokeWidth: sw * 0.9 }),
    // Accumulator capsule
    vRect(boxX + boxW * 0.5 - 7, yBot - 5, 14, 10, { stroke, fill: theme.pneumaticFillTint, strokeWidth: sw * 0.95, rx: 4 }),
    vText(w * 0.72, cy - 3, 't', { fontSize: 8.5, align: 'center', color: stroke, bold: true }),
  );
  return prims;
}

function buildCounter(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w * 0.42;
  const cy = h * 0.48;
  const r = Math.min(w, h) * 0.24;
  const countVal = state?.count ?? 0;

  prims.push(
    vCircle(cx, cy, r, { stroke, fill: theme.symbolFill, strokeWidth: sw }),
    vLine(0, cy, cx - r, cy, { stroke, strokeWidth: sw }),
    vLine(cx, cy - r, cx, h * 0.1, { stroke, strokeWidth: sw }),
    // Counter pulse triangle inside
    ...drawTriangle(cx, cy, 0, r * 0.55, stroke, false, undefined, sw),
    // Mechanical counter readout window on right
    vRect(w * 0.62, cy - 8, w * 0.32, 16, { stroke, fill: theme.segBackground, strokeWidth: sw }),
    vText(w * 0.78, cy, String(Math.round(countVal)).padStart(2, '0'), {
      fontSize: 8.5,
      align: 'center',
      baseline: 'middle',
      color: theme.segOnColor,
      bold: true,
    }),
  );
  return prims;
}

function buildTwoHandStart(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const boxX = w * 0.14;
  const boxY = h * 0.22;
  const boxW = w * 0.72;
  const boxH = h * 0.54;

  prims.push(
    vRect(boxX, boxY, boxW, boxH, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.15 }),
    // Two input stems from left & right
    vLine(0, h * 0.36, boxX, h * 0.36, { stroke, strokeWidth: sw }),
    vLine(w, h * 0.36, boxX + boxW, h * 0.36, { stroke, strokeWidth: sw }),
    // Output stem
    vLine(w * 0.5, boxY + boxH, w * 0.5, h * 0.94, { stroke, strokeWidth: sw }),
    // Internal AND symbol
    vText(w * 0.5, h * 0.49, '2H &', {
      fontSize: 7.5,
      align: 'center',
      baseline: 'middle',
      color: stroke,
      bold: true,
    }),
    // Two pushbutton indicators
    vCircle(boxX + 6, h * 0.36, 2, { fill: stroke, stroke }),
    vCircle(boxX + boxW - 6, h * 0.36, 2, { fill: stroke, stroke }),
  );
  return prims;
}

function buildStepModule(ctx: SymbolBuildContext, kind: 'TAA' | 'TAB'): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const boxX = w * 0.14;
  const boxY = h * 0.2;
  const boxW = w * 0.72;
  const boxH = h * 0.58;
  const active = state?.energized ?? state?.activeStep ?? false;

  prims.push(
    vRect(boxX, boxY, boxW, boxH, {
      stroke: active ? theme.grafcetActive : stroke,
      fill: active ? theme.activeActionFill : theme.symbolFill,
      strokeWidth: sw * 1.2,
    }),
    // Input/output control ports
    vLine(boxX + boxW * 0.28, 0, boxX + boxW * 0.28, boxY, { stroke, strokeWidth: sw }),
    vLine(boxX + boxW * 0.72, 0, boxX + boxW * 0.72, boxY, { stroke, strokeWidth: sw }),
    vLine(boxX + boxW * 0.28, boxY + boxH, boxX + boxW * 0.28, h, { stroke, strokeWidth: sw }),
    vLine(boxX + boxW * 0.72, boxY + boxH, boxX + boxW * 0.72, h, { stroke, strokeWidth: sw }),
    // Step memory diamond symbol
    vPoly(
      [
        { x: boxX + boxW * 0.5, y: boxY + 5 },
        { x: boxX + boxW * 0.78, y: boxY + boxH * 0.46 },
        { x: boxX + boxW * 0.5, y: boxY + boxH - 6 },
        { x: boxX + boxW * 0.22, y: boxY + boxH * 0.46 },
      ],
      true,
      { stroke: stroke, fill: active ? theme.energizedFill : 'none', strokeWidth: sw * 0.85 },
    ),
    vText(w * 0.5, h * 0.49, kind, {
      fontSize: 7.5,
      align: 'center',
      baseline: 'middle',
      color: stroke,
      bold: true,
    }),
  );
  if (active) {
    prims.push(vCircle(boxX + boxW - 4, boxY + 4, 2.3, { fill: theme.grafcetActive, stroke: theme.grafcetActive }));
  }
  return prims;
}

function buildVacuumGenerator(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cy = h * 0.5;
  const cx = w / 2;
  const s = Math.min(w, h) * 0.22;

  // Venturi nozzle: compressed air enters left, constriction center, exhaust right, vacuum T-port down
  prims.push(
    vPoly(
      [
        { x: w * 0.08, y: cy - s * 0.55 },
        { x: cx - s * 0.35, y: cy - s * 0.55 },
        { x: cx, y: cy - s * 0.16 },
        { x: cx + s * 0.65, y: cy - s * 0.68 },
        { x: w * 0.9, y: cy - s * 0.68 },
      ],
      false,
      { stroke, strokeWidth: sw * 1.15 },
    ),
    vPoly(
      [
        { x: w * 0.08, y: cy + s * 0.55 },
        { x: cx - s * 0.35, y: cy + s * 0.55 },
        { x: cx, y: cy + s * 0.16 },
        { x: cx + s * 0.65, y: cy + s * 0.68 },
        { x: w * 0.9, y: cy + s * 0.68 },
      ],
      false,
      { stroke, strokeWidth: sw * 1.15 },
    ),
    // Vacuum suction branch downward from throat
    vLine(cx, cy + s * 0.16, cx, h * 0.92, {
      stroke: state?.vacuumBar !== undefined && state.vacuumBar < -0.05 ? theme.vacuumColor : stroke,
      strokeWidth: sw * 1.25,
    }),
    ...drawExhaustPort(w * 0.92, cy, 0, stroke, false, 3.8, sw),
    ...directedArrow(w * 0.12, cy, cx - s * 0.25, cy, theme.wireWorking, false, sw * 0.9, 2.5),
  );
  if (state?.vacuumBar !== undefined && state.vacuumBar < -0.05) {
    prims.push(
      vText(cx, h * 0.96, fmtVal(state.vacuumBar, 'bar', 2) ?? '', {
        fontSize: 5.6,
        align: 'center',
        color: theme.vacuumColor,
        bold: true,
      }),
    );
  }
  return prims;
}

function buildSuctionCup(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const active = state?.vacuumBar !== undefined && state.vacuumBar < -0.05;
  const fill = active ? theme.vacuumFillTint : theme.symbolFill;

  // Stem + bellows cone suction cup pointing downward
  prims.push(
    vLine(cx, h * 0.06, cx, h * 0.42, {
      stroke: active ? theme.vacuumColor : stroke,
      strokeWidth: sw * 1.3,
    }),
    // Bellows ribs
    vPoly(
      [
        { x: cx - w * 0.12, y: h * 0.42 },
        { x: cx - w * 0.22, y: h * 0.54 },
        { x: cx - w * 0.16, y: h * 0.6 },
        { x: cx - w * 0.34, y: h * 0.72 },
        { x: cx - w * 0.42, y: h * 0.84 },
      ],
      false,
      { stroke, strokeWidth: sw * 1.15 },
    ),
    vPoly(
      [
        { x: cx + w * 0.12, y: h * 0.42 },
        { x: cx + w * 0.22, y: h * 0.54 },
        { x: cx + w * 0.16, y: h * 0.6 },
        { x: cx + w * 0.34, y: h * 0.72 },
        { x: cx + w * 0.42, y: h * 0.84 },
      ],
      false,
      { stroke, strokeWidth: sw * 1.15 },
    ),
    vPoly(
      [
        { x: cx - w * 0.12, y: h * 0.42 },
        { x: cx - w * 0.42, y: h * 0.84 },
        { x: cx + w * 0.42, y: h * 0.84 },
        { x: cx + w * 0.12, y: h * 0.42 },
      ],
      true,
      { stroke, fill, strokeWidth: sw },
    ),
  );
  return prims;
}

function buildVacuumSwitch(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w * 0.45;
  const cy = h * 0.5;
  const active = state?.energized ?? (state?.vacuumBar !== undefined && state.vacuumBar < -0.4);

  // Vacuum diaphragm capsule + electrical contact block
  prims.push(
    vLine(cx, h * 0.06, cx, cy + 10, { stroke: theme.vacuumColor, strokeWidth: sw * 1.15 }),
    vCircle(cx, cy, 11, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.15 }),
    // Diaphragm curve
    vPoly(
      [
        { x: cx - 7, y: cy + 4 },
        { x: cx, y: cy - 3 },
        { x: cx + 7, y: cy + 4 },
      ],
      false,
      { stroke: theme.vacuumColor, strokeWidth: sw * 1.1 },
    ),
    // Electrical contact on right
    vLine(cx + 11, cy, w * 0.88, cy, { stroke, strokeWidth: sw }),
    vLine(w * 0.88, cy, w * 0.88, h * 0.12, { stroke, strokeWidth: sw }),
    vCircle(w * 0.88, h * 0.12, 1.8, { stroke, fill: theme.symbolFill, strokeWidth: sw }),
    vText(w * 0.88, h * 0.34, active ? 'ON' : 'OFF', {
      fontSize: 5.2,
      align: 'center',
      color: active ? theme.digitalActive : theme.textMuted,
      bold: true,
    }),
  );
  return prims;
}

function buildFlowmeter(ctx: SymbolBuildContext, hydraulic: boolean): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w / 2;
  const cy = h * 0.52;
  const tubeW = Math.min(w * 0.42, 16);
  const tubeH = Math.min(h * 0.62, 30);
  const flow = state?.flowLMin ?? 0;
  const maxFlow = hydraulic ? 80 : 1000;
  const ratio = clamp(Math.abs(flow) / maxFlow, 0, 1);
  const floatY = cy + tubeH * 0.42 - ratio * tubeH * 0.75;

  prims.push(
    vLine(0, cy, cx - tubeW * 0.25, cy, { stroke, strokeWidth: sw }),
    vLine(cx + tubeW * 0.25, cy, w, cy, { stroke, strokeWidth: sw }),
    vLine(cx - tubeW / 2, cy - tubeH / 2, cx + tubeW / 2, cy + tubeH / 2, { stroke, strokeWidth: sw * 1.15 }),
    vLine(cx + tubeW / 2, cy - tubeH / 2, cx - tubeW / 2, cy + tubeH / 2, { stroke, strokeWidth: sw * 1.15 }),
    // Tube top/bottom caps
    vLine(cx - tubeW * 0.25, cy - tubeH / 2, cx + tubeW * 0.25, cy - tubeH / 2, { stroke, strokeWidth: sw * 1.15 }),
    vLine(cx - tubeW * 0.25, cy + tubeH / 2, cx + tubeW * 0.25, cy + tubeH / 2, { stroke, strokeWidth: sw * 1.15 }),
    // Float bobbin
    vLine(cx - tubeW * 0.24, floatY, cx + tubeW * 0.24, floatY, {
      stroke: hydraulic ? theme.hydHighPressure : theme.wireWorking,
      strokeWidth: sw * 2.2,
    }),
    vLine(cx - tubeW * 0.08, floatY - 2, cx - tubeW * 0.08, floatY + 2, { stroke, strokeWidth: sw }),
    vLine(cx + tubeW * 0.08, floatY - 2, cx + tubeW * 0.08, floatY + 2, { stroke, strokeWidth: sw }),
  );

  if (state?.flowLMin !== undefined) {
    prims.push(
      vText(cx, cy + tubeH / 2 + 4, fmtVal(state.flowLMin, 'L/min', 1) ?? '', {
        fontSize: 5.6,
        align: 'center',
        color: theme.textPrimary,
      }),
    );
  }
  return prims;
}

function buildPressureSensor(ctx: SymbolBuildContext, hydraulic: boolean): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w * 0.44;
  const cy = h * 0.5;
  const r = 10;

  const p = state?.pressureBar ?? 0;
  prims.push(
    vLine(0, cy, cx - r, cy, {
      stroke: hydraulic ? getPressureColor(p, 'hydraulic', theme) : getPressureColor(p, 'pneumatic', theme),
      strokeWidth: sw * 1.2,
    }),
    vCircle(cx, cy, r, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.2 }),
    // Sensor triangle inside circle along flow
    ...drawTriangle(cx - 2, cy, 0, 7, stroke, hydraulic, hydraulic ? stroke : undefined, sw),
    // Electrical/signal output line
    vLine(cx + r, cy, w * 0.92, cy, { stroke: theme.elecSignal, strokeWidth: sw, dash: [3, 1.8] }),
    vText(cx, cy + r + 4, fmtVal(p, 'bar', 1) ?? '', {
      fontSize: 5.5,
      align: 'center',
      color: theme.textPrimary,
    }),
  );
  return prims;
}

function buildFlowSensor(ctx: SymbolBuildContext, hydraulic: boolean): VectorPrimitive[] {
  const { w, h, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const cx = w * 0.44;
  const cy = h * 0.5;

  prims.push(
    vLine(0, cy, cx - 10, cy, { stroke, strokeWidth: sw * 1.15 }),
    vLine(cx + 10, cy, w * 0.78, cy, { stroke, strokeWidth: sw * 1.15 }),
    vRect(cx - 10, cy - 8, 20, 16, { stroke, fill: theme.symbolFill, strokeWidth: sw * 1.15 }),
    // Impeller blades
    vLine(cx, cy - 6, cx, cy + 6, { stroke, strokeWidth: sw }),
    vLine(cx - 2, cy - 2, cx + 5, cy - 6, { stroke, strokeWidth: sw }),
    vLine(cx - 2, cy + 2, cx + 5, cy + 6, { stroke, strokeWidth: sw }),
    // Signal tap out
    vLine(cx, cy + 8, cx, h * 0.88, { stroke: theme.elecSignal, strokeWidth: sw, dash: [2.5, 1.8] }),
  );
  if (state?.flowLMin !== undefined) {
    prims.push(
      vText(cx, cy + 12, fmtVal(state.flowLMin, 'L/min', 1) ?? '', {
        fontSize: 5.4,
        align: 'center',
        color: theme.textPrimary,
      }),
    );
  }
  return prims;
}

export function buildPneumaticPrimitives(
  comp: ComponentInstance,
  state?: ComponentRuntimeState,
  theme: SchematicTheme = LIGHT_THEME,
): VectorPrimitive[] {
  const w = comp.width;
  const h = comp.height;
  const ctx: SymbolBuildContext = {
    w,
    h,
    comp,
    state,
    theme,
    stroke: theme.symbolStroke,
    sw: 1.35,
  };

  switch (comp.typeId) {
    // Supply & conditioning
    case 'pneu.air_supply':
      return buildAirSupply(ctx);
    case 'pneu.frl_unit':
      return buildFrlUnit(ctx, false);
    case 'pneu.frl_simplified':
      return buildFrlUnit(ctx, true);
    case 'pneu.startup_valve':
      return buildStartupValve(ctx);
    case 'pneu.silencer':
      return buildSilencer(ctx);
    case 'pneu.accumulator':
      return buildAccumulator(ctx);
    case 'pneu.manifold':
      return buildManifold(ctx);
    case 'pneu.t_junction':
      return buildTJunction(ctx);

    // Actuators
    case 'pneu.cyl_double':
      return buildCylinder(ctx, 'double');
    case 'pneu.cyl_single':
      return buildCylinder(ctx, 'single');
    case 'pneu.cyl_rodless':
      return buildCylinder(ctx, 'rodless');
    case 'pneu.cyl_tandem':
      return buildCylinder(ctx, 'tandem');
    case 'pneu.cyl_multipos':
      return buildCylinder(ctx, 'multiposition');
    case 'pneu.fluidic_muscle':
      return buildFluidicMuscle(ctx);
    case 'pneu.rotary_motor':
      return buildRotaryMotor(ctx);
    case 'pneu.semi_rotary':
      return buildSemiRotary(ctx);

    // Directional control valves
    case 'pneu.valve_2_2':
    case 'pneu.valve_3_2':
    case 'pneu.valve_4_2':
    case 'pneu.valve_4_3':
    case 'pneu.valve_5_2':
    case 'pneu.valve_5_3':
    case 'pneu.valve_prop_5_3':
      return buildDirectionalValvePrimitives(ctx, false);

    // Flow, shut-off, pressure & logic
    case 'pneu.throttle':
      return buildThrottle(ctx, false);
    case 'pneu.throttle_check':
      return buildThrottle(ctx, true);
    case 'pneu.check_valve':
      return buildCheckValve(ctx, false);
    case 'pneu.pilot_check':
      return buildCheckValve(ctx, true);
    case 'pneu.shuttle_or':
      return buildShuttleOr(ctx);
    case 'pneu.two_pressure_and':
      return buildTwoPressureAnd(ctx);
    case 'pneu.quick_exhaust':
      return buildQuickExhaust(ctx);
    case 'pneu.pressure_regulator':
      return buildPressureRegulator(ctx);
    case 'pneu.pressure_relief':
      return buildPressureRelief(ctx);
    case 'pneu.pressure_sequence':
      return buildPressureSequence(ctx);
    case 'pneu.time_delay_nc':
      return buildTimeDelayValve(ctx, true);
    case 'pneu.time_delay_no':
      return buildTimeDelayValve(ctx, false);
    case 'pneu.counter':
      return buildCounter(ctx);
    case 'pneu.two_hand_start':
      return buildTwoHandStart(ctx);
    case 'pneu.step_module_taa':
      return buildStepModule(ctx, 'TAA');
    case 'pneu.step_module_tab':
      return buildStepModule(ctx, 'TAB');

    // Vacuum
    case 'pneu.vacuum_generator':
      return buildVacuumGenerator(ctx);
    case 'pneu.suction_cup':
      return buildSuctionCup(ctx);
    case 'pneu.vacuum_switch':
      return buildVacuumSwitch(ctx);

    // Sensors & gauges
    case 'pneu.manometer':
      return drawPressureGaugeDial(w / 2, h * 0.42, Math.min(w, h) * 0.34, state?.pressureBar, 10, theme, 1.3, h);
    case 'pneu.flowmeter':
      return buildFlowmeter(ctx, false);
    case 'pneu.pressure_sensor':
      return buildPressureSensor(ctx, false);
    case 'pneu.flow_sensor':
      return buildFlowSensor(ctx, false);

    // Mechanical distance rule
    case 'mech.distance_rule':
      return buildDistanceRule(ctx);

    default:
      return [];
  }
}

export function buildDistanceRule(ctx: SymbolBuildContext): VectorPrimitive[] {
  const { w, h, comp, state, stroke, sw, theme } = ctx;
  const prims: VectorPrimitive[] = [];
  const x0 = w * 0.04;
  const x1 = w * 0.96;
  const yTop = h * 0.28;
  const yBot = h * 0.68;
  const span = x1 - x0;

  prims.push(vRect(x0, yTop, span, yBot - yTop, { stroke, fill: theme.symbolSubtleFill, strokeWidth: sw }));

  // Generate graduated scale ticks
  const majorCount = 10;
  for (let i = 0; i <= majorCount * 2; i++) {
    const t = i / (majorCount * 2);
    const tx = x0 + span * t;
    const isMajor = i % 2 === 0;
    const isMid = i % 4 === 0;
    const tickH = isMid ? (yBot - yTop) * 0.62 : isMajor ? (yBot - yTop) * 0.44 : (yBot - yTop) * 0.26;
    prims.push(vLine(tx, yBot, tx, yBot - tickH, { stroke, strokeWidth: isMajor ? sw * 0.9 : sw * 0.55 }));
    if (isMid) {
      prims.push(
        vText(tx, yBot + 2.5, String(Math.round(t * majorCount)), {
          fontSize: 5.8,
          align: 'center',
          baseline: 'top',
          color: theme.textSecondary,
        }),
      );
    }
  }

  // Live stroke travel indicator if positionMm is present
  const pos = state?.positionMm;
  const strokeMm = comp.cylinderConfig?.strokeMm;
  if (pos !== undefined && strokeMm !== undefined && strokeMm > 0) {
    const ratio = clamp(pos / strokeMm, 0, 1);
    const px = x0 + span * ratio;
    prims.push(
      vLine(px, yTop - 3, px, yBot + 2, { stroke: theme.elec24V, strokeWidth: sw * 1.5 }),
      ...arrowHead(px, yTop + 1, -Math.PI / 2, 3.5, theme.elec24V, true, 1),
      vText(px, yTop - 5, `${pos.toFixed(1)} mm`, {
        fontSize: 5.8,
        align: 'center',
        baseline: 'bottom',
        color: theme.elec24V,
        bold: true,
      }),
    );
  } else {
    prims.push(
      vText(w * 0.5, yTop - 4, 'DISTANCE RULE (mm)', {
        fontSize: 5.5,
        align: 'center',
        baseline: 'bottom',
        color: theme.textMuted,
      }),
    );
  }

  return prims;
}

/**
 * Exported helper so renderer/types know which symbols expect label/value badges.
 */
export function getPneumaticCylinderActing(typeId: string): CylinderActing | null {
  switch (typeId) {
    case 'pneu.cyl_double':
      return 'double';
    case 'pneu.cyl_single':
      return 'single';
    case 'pneu.cyl_rodless':
      return 'rodless';
    case 'pneu.cyl_tandem':
      return 'tandem';
    case 'pneu.cyl_multipos':
      return 'multiposition';
    default:
      return null;
  }
}
