// SPDX-License-Identifier: AGPL-3.0-only
// Orthogonal Manhattan wire auto-router, polyline simplification, and line-jump intersection detection.

import type { CircuitPage, Point2D, Rect2D, WireConnection } from './types.ts';

export interface WireIntersection {
  x: number;
  y: number;
  wireIdA: string;
  wireIdB: string;
  segmentIndexA: number;
  segmentIndexB: number;
  /** Orientation of segment A at crossing ('horizontal' | 'vertical'). */
  orientationA: 'horizontal' | 'vertical';
}

function snap(v: number, gridMm: number): number {
  if (gridMm <= 0) return v;
  return Math.round(v / gridMm) * gridMm;
}

function segmentIntersectsRect(a: Point2D, b: Point2D, rect: Rect2D, margin: number): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  const rx1 = rect.x - margin;
  const ry1 = rect.y - margin;
  const rx2 = rect.x + rect.width + margin;
  const ry2 = rect.y + rect.height + margin;
  return maxX > rx1 && minX < rx2 && maxY > ry1 && minY < ry2;
}

function polylinePenalty(pts: Point2D[], obstacles: Rect2D[], margin: number): number {
  let len = 0;
  let hits = 0;
  let bends = Math.max(0, pts.length - 2);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    len += Math.hypot(b.x - a.x, b.y - a.y);
    for (const ob of obstacles) {
      if (segmentIntersectsRect(a, b, ob, margin)) {
        hits++;
      }
    }
  }
  return len + bends * 4 + hits * 1000;
}

/** Removes redundant duplicate and collinear intermediate points. */
export function simplifyPolyline(points: Point2D[], eps = 1e-3): Point2D[] {
  if (points.length <= 2) return points.map((p) => ({ x: p.x, y: p.y }));
  const dedup: Point2D[] = [];
  for (const pt of points) {
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > eps) {
      dedup.push({ x: pt.x, y: pt.y });
    }
  }
  if (dedup.length <= 2) return dedup;

  const out: Point2D[] = [dedup[0]!];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = out[out.length - 1]!;
    const b = dedup[i]!;
    const c = dedup[i + 1]!;
    const cross = Math.abs((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x));
    const collinear = cross < eps * (Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y) + 1);
    if (!collinear) {
      out.push(b);
    }
  }
  out.push(dedup[dedup.length - 1]!);
  return out;
}

/**
 * Computes clean orthogonal Manhattan intermediate waypoints between `fromPos` and `toPos`,
 * avoiding component bounding boxes with a configurable clearance margin.
 */
export function routeOrthogonalWire(
  fromPos: Point2D,
  toPos: Point2D,
  obstacles: Rect2D[] = [],
  gridMm = 2,
  clearanceMm = 2
): Point2D[] {
  const dx = Math.abs(fromPos.x - toPos.x);
  const dy = Math.abs(fromPos.y - toPos.y);

  // Straight line check if already aligned horizontally or vertically
  if (dx < 0.05 || dy < 0.05) {
    const direct = [fromPos, toPos];
    if (polylinePenalty(direct, obstacles, clearanceMm) < 500) {
      return [];
    }
  }

  const midX = snap((fromPos.x + toPos.x) / 2, gridMm);
  const midY = snap((fromPos.y + toPos.y) / 2, gridMm);

  const candidates: Point2D[][] = [
    // L-shapes
    [fromPos, { x: toPos.x, y: fromPos.y }, toPos],
    [fromPos, { x: fromPos.x, y: toPos.y }, toPos],
    // Z-shapes (mid-horizontal and mid-vertical)
    [fromPos, { x: midX, y: fromPos.y }, { x: midX, y: toPos.y }, toPos],
    [fromPos, { x: fromPos.x, y: midY }, { x: toPos.x, y: midY }, toPos],
  ];

  // Add obstacle-detour candidates around colliding component boxes
  for (const ob of obstacles) {
    const leftX = snap(ob.x - clearanceMm - gridMm, gridMm);
    const rightX = snap(ob.x + ob.width + clearanceMm + gridMm, gridMm);
    const topY = snap(ob.y - clearanceMm - gridMm, gridMm);
    const botY = snap(ob.y + ob.height + clearanceMm + gridMm, gridMm);
    candidates.push(
      [fromPos, { x: leftX, y: fromPos.y }, { x: leftX, y: toPos.y }, toPos],
      [fromPos, { x: rightX, y: fromPos.y }, { x: rightX, y: toPos.y }, toPos],
      [fromPos, { x: fromPos.x, y: topY }, { x: toPos.x, y: topY }, toPos],
      [fromPos, { x: fromPos.x, y: botY }, { x: toPos.x, y: botY }, toPos]
    );
  }

  let best = candidates[0]!;
  let bestScore = Infinity;
  for (const cand of candidates) {
    const simp = simplifyPolyline(cand);
    const score = polylinePenalty(simp, obstacles, clearanceMm);
    if (score < bestScore) {
      bestScore = score;
      best = simp;
    }
  }

  // Return only intermediate waypoints (excluding endpoints)
  return best.slice(1, -1);
}

/** Helper to compute world polyline for a wire given a port position resolver. */
export function computeWirePolylineWithResolver(
  wire: WireConnection,
  resolvePort: (componentId: string, portId: string) => Point2D | null
): Point2D[] {
  const start = resolvePort(wire.from.componentId, wire.from.portId);
  const end = resolvePort(wire.to.componentId, wire.to.portId);
  if (!start || !end) return [];
  return simplifyPolyline([start, ...wire.waypoints, end]);
}

function orthogonalCrossing(
  a1: Point2D,
  a2: Point2D,
  b1: Point2D,
  b2: Point2D,
  eps = 0.25
): { x: number; y: number; orientationA: 'horizontal' | 'vertical' } | null {
  const aHoriz = Math.abs(a1.y - a2.y) < eps && Math.abs(a1.x - a2.x) > eps * 2;
  const aVert = Math.abs(a1.x - a2.x) < eps && Math.abs(a1.y - a2.y) > eps * 2;
  const bHoriz = Math.abs(b1.y - b2.y) < eps && Math.abs(b1.x - b2.x) > eps * 2;
  const bVert = Math.abs(b1.x - b2.x) < eps && Math.abs(b1.y - b2.y) > eps * 2;

  if (aHoriz && bVert) {
    const x = b1.x;
    const y = a1.y;
    const minAx = Math.min(a1.x, a2.x) + eps;
    const maxAx = Math.max(a1.x, a2.x) - eps;
    const minBy = Math.min(b1.y, b2.y) + eps;
    const maxBy = Math.max(b1.y, b2.y) - eps;
    if (x > minAx && x < maxAx && y > minBy && y < maxBy) {
      return { x, y, orientationA: 'horizontal' };
    }
  } else if (aVert && bHoriz) {
    const x = a1.x;
    const y = b1.y;
    const minAy = Math.min(a1.y, a2.y) + eps;
    const maxAy = Math.max(a1.y, a2.y) - eps;
    const minBx = Math.min(b1.x, b2.x) + eps;
    const maxBx = Math.max(b1.x, b2.x) - eps;
    if (x > minBx && x < maxBx && y > minAy && y < maxAy) {
      return { x, y, orientationA: 'vertical' };
    }
  }
  return null;
}

/** Finds non-connected orthogonal wire crossings on a page for rendering ISO/IEC semicircular line jumps. */
export function findWireIntersectionsWithResolver(
  page: CircuitPage,
  resolvePort: (componentId: string, portId: string) => Point2D | null
): WireIntersection[] {
  const polylines = page.wires.map((w) => ({
    wire: w,
    pts: computeWirePolylineWithResolver(w, resolvePort),
  }));

  const crossings: WireIntersection[] = [];
  for (let i = 0; i < polylines.length; i++) {
    const wa = polylines[i]!;
    for (let j = i + 1; j < polylines.length; j++) {
      const wb = polylines[j]!;
      // Skip wires that share a common endpoint port (same net)
      const sharesEndpoint =
        (wa.wire.from.componentId === wb.wire.from.componentId && wa.wire.from.portId === wb.wire.from.portId) ||
        (wa.wire.from.componentId === wb.wire.to.componentId && wa.wire.from.portId === wb.wire.to.portId) ||
        (wa.wire.to.componentId === wb.wire.from.componentId && wa.wire.to.portId === wb.wire.from.portId) ||
        (wa.wire.to.componentId === wb.wire.to.componentId && wa.wire.to.portId === wb.wire.to.portId);
      if (sharesEndpoint) continue;

      for (let sa = 0; sa < wa.pts.length - 1; sa++) {
        for (let sb = 0; sb < wb.pts.length - 1; sb++) {
          const hit = orthogonalCrossing(wa.pts[sa]!, wa.pts[sa + 1]!, wb.pts[sb]!, wb.pts[sb + 1]!);
          if (hit) {
            crossings.push({
              x: hit.x,
              y: hit.y,
              wireIdA: wa.wire.id,
              wireIdB: wb.wire.id,
              segmentIndexA: sa,
              segmentIndexB: sb,
              orientationA: hit.orientationA,
            });
          }
        }
      }
    }
  }
  return crossings;
}
