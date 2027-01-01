// SPDX-License-Identifier: AGPL-3.0-only
// Low-level vector primitive construction helpers shared across all symbol builders.

import type { Point2D, VectorPrimitive } from '../../core/src/types.ts';

export interface StrokeStyle {
  stroke?: string;
  fill?: string;
  strokeWidth?: number;
  dash?: number[];
}

export interface TextStyle {
  fontSize?: number;
  align?: 'left' | 'center' | 'right';
  baseline?: 'top' | 'middle' | 'bottom';
  color?: string;
  bold?: boolean;
  maxWidth?: number;
  halo?: boolean;
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}

export function vLine(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  style: StrokeStyle = {},
): VectorPrimitive {
  const prim: Extract<VectorPrimitive, { kind: 'line' }> = {
    kind: 'line',
    x1,
    y1,
    x2,
    y2,
  };
  if (style.stroke !== undefined) prim.stroke = style.stroke;
  if (style.strokeWidth !== undefined) prim.strokeWidth = style.strokeWidth;
  if (style.dash !== undefined) prim.dash = style.dash;
  return prim;
}

export function vPoly(
  points: Point2D[],
  closed: boolean,
  style: StrokeStyle = {},
): VectorPrimitive {
  const prim: Extract<VectorPrimitive, { kind: 'polyline' }> = {
    kind: 'polyline',
    points,
  };
  if (closed) prim.closed = true;
  if (style.stroke !== undefined) prim.stroke = style.stroke;
  if (style.fill !== undefined) prim.fill = style.fill;
  if (style.strokeWidth !== undefined) prim.strokeWidth = style.strokeWidth;
  if (style.dash !== undefined) prim.dash = style.dash;
  return prim;
}

export function vRect(
  x: number,
  y: number,
  width: number,
  height: number,
  style: StrokeStyle & { rx?: number } = {},
): VectorPrimitive {
  const prim: Extract<VectorPrimitive, { kind: 'rect' }> = {
    kind: 'rect',
    x,
    y,
    width,
    height,
  };
  if (style.stroke !== undefined) prim.stroke = style.stroke;
  if (style.fill !== undefined) prim.fill = style.fill;
  if (style.strokeWidth !== undefined) prim.strokeWidth = style.strokeWidth;
  if (style.dash !== undefined) prim.dash = style.dash;
  if (style.rx !== undefined) prim.rx = style.rx;
  return prim;
}

export function vCircle(
  cx: number,
  cy: number,
  r: number,
  style: StrokeStyle = {},
): VectorPrimitive {
  const prim: Extract<VectorPrimitive, { kind: 'circle' }> = {
    kind: 'circle',
    cx,
    cy,
    r,
  };
  if (style.stroke !== undefined) prim.stroke = style.stroke;
  if (style.fill !== undefined) prim.fill = style.fill;
  if (style.strokeWidth !== undefined) prim.strokeWidth = style.strokeWidth;
  if (style.dash !== undefined) prim.dash = style.dash;
  return prim;
}

export function vArc(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
  style: StrokeStyle = {},
): VectorPrimitive {
  const prim: Extract<VectorPrimitive, { kind: 'arc' }> = {
    kind: 'arc',
    cx,
    cy,
    r,
    startAngle,
    endAngle,
  };
  if (style.stroke !== undefined) prim.stroke = style.stroke;
  if (style.fill !== undefined) prim.fill = style.fill;
  if (style.strokeWidth !== undefined) prim.strokeWidth = style.strokeWidth;
  return prim;
}

export function vText(
  x: number,
  y: number,
  text: string,
  style: TextStyle = {},
): VectorPrimitive {
  const prim: Extract<VectorPrimitive, { kind: 'text' }> = {
    kind: 'text',
    x,
    y,
    text,
  };
  if (style.fontSize !== undefined) prim.fontSize = style.fontSize;
  if (style.align !== undefined) prim.align = style.align;
  if (style.baseline !== undefined) prim.baseline = style.baseline;
  if (style.color !== undefined) prim.color = style.color;
  if (style.bold !== undefined) prim.bold = style.bold;
  if (style.maxWidth !== undefined) prim.maxWidth = style.maxWidth;
  if (style.halo !== undefined) prim.halo = style.halo;
  return prim;
}

/**
 * Draw an arrowhead from base toward (tipX, tipY) along direction (angleRad).
 * If `filled` is true, draws a solid triangle; if false, draws an IEC hollow V-head.
 */
export function arrowHead(
  tipX: number,
  tipY: number,
  angleRad: number,
  size: number,
  color: string,
  filled = false,
  strokeWidth = 1.2,
): VectorPrimitive[] {
  const spread = 0.52;
  const x1 = tipX - Math.cos(angleRad - spread) * size;
  const y1 = tipY - Math.sin(angleRad - spread) * size;
  const x2 = tipX - Math.cos(angleRad + spread) * size;
  const y2 = tipY - Math.sin(angleRad + spread) * size;
  if (filled) {
    return [
      vPoly(
        [
          { x: tipX, y: tipY },
          { x: x1, y: y1 },
          { x: x2, y: y2 },
        ],
        true,
        { stroke: color, fill: color, strokeWidth: Math.max(0.8, strokeWidth * 0.75) },
      ),
    ];
  }
  return [
    vPoly(
      [
        { x: x1, y: y1 },
        { x: tipX, y: tipY },
        { x: x2, y: y2 },
      ],
      false,
      { stroke: color, strokeWidth },
    ),
  ];
}

/**
 * Draw an arrow from (x1, y1) to (x2, y2) with arrowhead at (x2, y2).
 */
export function directedArrow(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  filled = false,
  strokeWidth = 1.2,
  headSize = 3.2,
): VectorPrimitive[] {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  return [
    vLine(x1, y1, x2, y2, { stroke: color, strokeWidth }),
    ...arrowHead(x2, y2, angle, headSize, color, filled, strokeWidth),
  ];
}

/**
 * Draw a zig-zag spring from (x1, y1) to (x2, y2) with given coil count and amplitude.
 */
export function drawSpring(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  coils: number,
  amplitude: number,
  color: string,
  strokeWidth = 1.25,
): VectorPrimitive[] {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 0.5) {
    return [];
  }
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const lead = Math.min(len * 0.15, 2.5);
  const bodyLen = Math.max(0.1, len - lead * 2);
  const n = Math.max(3, Math.round(coils) * 2);
  const step = bodyLen / n;

  const pts: Point2D[] = [
    { x: x1, y: y1 },
    { x: x1 + ux * lead, y: y1 + uy * lead },
  ];
  for (let i = 1; i <= n; i++) {
    const dist = lead + step * i;
    const sign = i % 2 === 1 ? 1 : -1;
    const amp = i === n ? 0 : amplitude * sign;
    pts.push({
      x: x1 + ux * dist + nx * amp,
      y: y1 + uy * dist + ny * amp,
    });
  }
  pts.push({ x: x2, y: y2 });
  return [vPoly(pts, false, { stroke: color, strokeWidth })];
}

/**
 * Draw a directional triangle centered at (cx, cy) pointing at angleRad.
 * Used for pneumatic (hollow) and hydraulic (filled) supply/exhaust/pilot triangles.
 */
export function drawTriangle(
  cx: number,
  cy: number,
  angleRad: number,
  size: number,
  color: string,
  filled: boolean,
  fillColor?: string,
  strokeWidth = 1.25,
): VectorPrimitive[] {
  const h = size * 1.05;
  const halfBase = size * 0.55;
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const nx = -sin;
  const ny = cos;

  const tip: Point2D = {
    x: cx + cos * (h * 0.62),
    y: cy + sin * (h * 0.62),
  };
  const b1: Point2D = {
    x: cx - cos * (h * 0.38) + nx * halfBase,
    y: cy - sin * (h * 0.38) + ny * halfBase,
  };
  const b2: Point2D = {
    x: cx - cos * (h * 0.38) - nx * halfBase,
    y: cy - sin * (h * 0.38) - ny * halfBase,
  };
  return [
    vPoly([tip, b1, b2], true, {
      stroke: color,
      fill: filled ? (fillColor ?? color) : 'none',
      strokeWidth,
    }),
  ];
}

/**
 * Draw an ISO 1219-1 check valve (ball + V-seat) allowing flow from left to right.
 * `flowDir` = 1 (left -> right), -1 (right -> left).
 */
export function drawCheckBall(
  cx: number,
  cy: number,
  size: number,
  flowDir: 1 | -1,
  color: string,
  hydraulic: boolean,
  strokeWidth = 1.25,
): VectorPrimitive[] {
  // V-seat opens to the right if flowDir === 1, so the ball blocks reverse flow to the left.
  const seatDepth = size * 0.28;
  const ballR = size * 0.26;
  const halfH = size * 0.38;
  const dir = flowDir;
  const seatX = cx - dir * (size * 0.05);
  const ballCx = cx + dir * (size * 0.15);

  // V-seat pointing left (opening right) for flowDir=1
  const vPts: Point2D[] = [
    { x: seatX - dir * seatDepth, y: cy - halfH },
    { x: seatX + dir * seatDepth, y: cy },
    { x: seatX - dir * seatDepth, y: cy + halfH },
  ];

  const prims: VectorPrimitive[] = [
    vPoly(vPts, false, { stroke: color, strokeWidth }),
    vCircle(ballCx, cy, ballR, {
      stroke: color,
      fill: hydraulic ? color : 'none',
      strokeWidth,
    }),
  ];
  if (!hydraulic) {
    // Small center dot inside pneumatic check ball (ISO 1219-1 pneumatic ball convention)
    prims.push(vCircle(ballCx, cy, Math.max(0.45, ballR * 0.25), { fill: color, stroke: color, strokeWidth: 0.6 }));
  }
  return prims;
}

/**
 * Format a floating-point measurement cleanly with fixed decimals and unit.
 */
export function formatMeasurement(value: number | undefined, unit: string, decimals = 1): string {
  if (value === undefined || !Number.isFinite(value)) {
    return '';
  }
  return `${value.toFixed(decimals)} ${unit}`;
}

/**
 * Generate evenly spaced points along a circle (used for dial ticks and gears).
 */
export function polarPoint(cx: number, cy: number, r: number, angleRad: number): Point2D {
  return {
    x: cx + Math.cos(angleRad) * r,
    y: cy + Math.sin(angleRad) * r,
  };
}
