// SPDX-License-Identifier: AGPL-3.0-only
// Backend-agnostic vector renderer for Canvas2D, standalone SVG, vector PDF/DXF pipelines.
// Single source of truth: page geometry is compiled into VectorPrimitive[] and rendered identically
// across all backends.

import type {
  CircuitPage,
  ComponentInstance,
  ComponentRuntimeState,
  DrawingAnnotation,
  DrawingFrame,
  Point2D,
  PortSpec,
  SimulationSnapshot,
  VectorPrimitive,
  WireConnection,
} from '../../core/src/types.ts';
import {
  LIGHT_THEME,
  getPressureColor,
  getVoltageColor,
  type SchematicTheme,
} from './theme.ts';
import { clamp, formatMeasurement, vCircle, vLine, vPoly, vRect, vText } from './geometry.ts';
import { buildPneumaticPrimitives } from './pneumatics.ts';
import { buildHydraulicPrimitives } from './hydraulics.ts';
import { buildElectricPrimitives } from './electrics.ts';
import { buildDigitalGrafcetPrimitives } from './digital_grafcet.ts';

export interface Canvas2DContextLike {
  fillStyle?: string | CanvasGradient | CanvasPattern;
  strokeStyle?: string | CanvasGradient | CanvasPattern;
  lineWidth?: number;
  lineCap?: CanvasLineCap;
  lineJoin?: CanvasLineJoin;
  font?: string;
  textAlign?: CanvasTextAlign;
  textBaseline?: CanvasTextBaseline;
  globalAlpha?: number;
  setLineDash?(segments: number[]): void;
  save?(): void;
  restore?(): void;
  translate?(x: number, y: number): void;
  scale?(sx: number, sy: number): void;
  beginPath?(): void;
  closePath?(): void;
  moveTo?(x: number, y: number): void;
  lineTo?(x: number, y: number): void;
  arc?(x: number, y: number, r: number, startAngle: number, endAngle: number, ccw?: boolean): void;
  roundRect?(x: number, y: number, w: number, h: number, radii?: number | number[]): void;
  rect?(x: number, y: number, w: number, h: number): void;
  fill?(): void;
  stroke?(): void;
  fillRect?(x: number, y: number, w: number, h: number): void;
  strokeRect?(x: number, y: number, w: number, h: number): void;
  fillText?(text: string, x: number, y: number): void;
  measureText?(text: string): { width: number };
}

export interface PrimitiveRenderOptions {
  theme?: SchematicTheme;
  /** Scale multiplier from mm to canvas pixels (e.g. 3.78 for 96 DPI). Defaults to 1. */
  scale?: number;
  /** Optional offset in target space. */
  offsetX?: number;
  offsetY?: number;
  /** Whether to paint paper background. */
  drawBackground?: boolean;
  background?: string;
}

export interface PageRenderOptions extends PrimitiveRenderOptions {
  snapshot?: SimulationSnapshot;
  selectedIds?: string[];
  hoveredId?: string;
  showGrid?: boolean;
  showPorts?: boolean;
  showLabels?: boolean;
  showValues?: boolean;
  showFaults?: boolean;
  showWireJumps?: boolean;
  showFlowArrows?: boolean;
  titleBlockNote?: string;
}

export interface SvgRenderOptions {
  width?: string | number;
  height?: string | number;
  includeXmlDeclaration?: boolean;
  background?: string;
}

function isPneumaticType(typeId: string): boolean {
  return typeId.startsWith('pneu.') || typeId === 'mech.distance_rule';
}

function isHydraulicType(typeId: string): boolean {
  return typeId.startsWith('hyd.');
}

function isElectricType(typeId: string): boolean {
  return typeId.startsWith('elec.');
}

function isDigitalType(typeId: string): boolean {
  return (
    typeId.startsWith('dig.') ||
    typeId.startsWith('grafcet.') ||
    typeId.startsWith('plc.')
  );
}

/**
 * Scale an embedded custom symbol's primitives from its source size into the target width/height.
 */
function adaptCustomSymbol(
  component: ComponentInstance,
): VectorPrimitive[] | null {
  const custom = component.customSymbol;
  if (!custom || custom.primitives.length === 0) {
    return null;
  }
  const sx = custom.width > 0 ? component.width / custom.width : 1;
  const sy = custom.height > 0 ? component.height / custom.height : 1;
  if (Math.abs(sx - 1) < 1e-6 && Math.abs(sy - 1) < 1e-6) {
    return custom.primitives.map((p) => ({ ...p }));
  }
  return custom.primitives.map((p): VectorPrimitive => {
    switch (p.kind) {
      case 'line':
        return { ...p, x1: p.x1 * sx, y1: p.y1 * sy, x2: p.x2 * sx, y2: p.y2 * sy };
      case 'polyline':
        return {
          ...p,
          points: p.points.map((pt) => ({ x: pt.x * sx, y: pt.y * sy })),
        };
      case 'rect':
        return { ...p, x: p.x * sx, y: p.y * sy, width: p.width * sx, height: p.height * sy };
      case 'circle':
        return { ...p, cx: p.cx * sx, cy: p.cy * sy, r: p.r * Math.min(sx, sy) };
      case 'arc':
        return { ...p, cx: p.cx * sx, cy: p.cy * sy, r: p.r * Math.min(sx, sy) };
      case 'text':
        return { ...p, x: p.x * sx, y: p.y * sy };
      default:
        return p;
    }
  });
}

/**
 * Build local-coordinate vector primitives for any component instance, themed and animated.
 */
export function buildComponentPrimitives(
  component: ComponentInstance,
  runtimeState?: ComponentRuntimeState,
  theme: SchematicTheme = LIGHT_THEME,
): VectorPrimitive[] {
  const custom = adaptCustomSymbol(component);
  if (custom) {
    return custom;
  }

  const typeId = component.typeId;
  if (isPneumaticType(typeId)) {
    return buildPneumaticPrimitives(component, runtimeState, theme);
  }
  if (isHydraulicType(typeId)) {
    return buildHydraulicPrimitives(component, runtimeState, theme);
  }
  if (isElectricType(typeId)) {
    return buildElectricPrimitives(component, runtimeState, theme);
  }
  if (isDigitalType(typeId)) {
    return buildDigitalGrafcetPrimitives(component, runtimeState, theme);
  }

  // Dispatch fallback by domain inferred from typeId
  if (typeId.startsWith('mech.')) {
    return buildPneumaticPrimitives(component, runtimeState, theme);
  }
  return [vRect(2, 2, Math.max(4, component.width - 4), Math.max(4, component.height - 4), { stroke: theme.symbolStroke })];
}

// ============================================================================
// Component Coordinate Transform (Mirror + Rotation + Placement)
// ============================================================================

function getRotationRad(rotation: number): number {
  return ((rotation % 360) * Math.PI) / 180;
}

/**
 * Transform a component-local point (0..w, 0..h) into page coordinates.
 */
export function transformComponentPoint(
  px: number,
  py: number,
  comp: ComponentInstance,
): Point2D {
  const w = comp.width;
  const h = comp.height;
  let lx = comp.mirrorX ? w - px : px;
  let ly = comp.mirrorY ? h - py : py;
  const cx = w / 2;
  const cy = h / 2;
  let dx = lx - cx;
  let dy = ly - cy;

  const rad = getRotationRad(comp.rotation);
  if (rad !== 0) {
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    dx = rx;
    dy = ry;
  }

  lx = comp.x + cx + dx;
  ly = comp.y + cy + dy;
  return { x: lx, y: ly };
}

/**
 * Transform a component's local VectorPrimitive[] into page coordinates.
 */
export function transformComponentPrimitives(
  primitives: VectorPrimitive[],
  comp: ComponentInstance,
): VectorPrimitive[] {
  const hasMirror = Boolean(comp.mirrorX || comp.mirrorY);
  const rotRad = getRotationRad(comp.rotation);
  const hasRot = rotRad !== 0;

  if (!hasMirror && !hasRot) {
    // Pure translation
    const ox = comp.x;
    const oy = comp.y;
    return primitives.map((p): VectorPrimitive => {
      switch (p.kind) {
        case 'line':
          return { ...p, x1: p.x1 + ox, y1: p.y1 + oy, x2: p.x2 + ox, y2: p.y2 + oy };
        case 'polyline':
          return {
            ...p,
            points: p.points.map((pt) => ({ x: pt.x + ox, y: pt.y + oy })),
          };
        case 'rect':
          return { ...p, x: p.x + ox, y: p.y + oy };
        case 'circle':
          return { ...p, cx: p.cx + ox, cy: p.cy + oy };
        case 'arc':
          return { ...p, cx: p.cx + ox, cy: p.cy + oy };
        case 'text':
          return { ...p, x: p.x + ox, y: p.y + oy };
        default:
          return p;
      }
    });
  }

  const pt = (x: number, y: number): Point2D => transformComponentPoint(x, y, comp);

  return primitives.map((p): VectorPrimitive => {
    switch (p.kind) {
      case 'line': {
        const a = pt(p.x1, p.y1);
        const b = pt(p.x2, p.y2);
        return { ...p, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
      }
      case 'polyline':
        return { ...p, points: p.points.map((q) => pt(q.x, q.y)) };
      case 'rect': {
        // Transform 4 corners into a closed polyline to preserve exact rotated/mirrored rect orientation
        const c1 = pt(p.x, p.y);
        const c2 = pt(p.x + p.width, p.y);
        const c3 = pt(p.x + p.width, p.y + p.height);
        const c4 = pt(p.x, p.y + p.height);
        return {
          kind: 'polyline',
          points: [c1, c2, c3, c4],
          closed: true,
          stroke: p.stroke,
          fill: p.fill,
          strokeWidth: p.strokeWidth,
          dash: p.dash,
        };
      }
      case 'circle': {
        const c = pt(p.cx, p.cy);
        return { ...p, cx: c.x, cy: c.y };
      }
      case 'arc': {
        const c = pt(p.cx, p.cy);
        let sa = p.startAngle;
        let ea = p.endAngle;
        if (comp.mirrorX) {
          sa = Math.PI - sa;
          ea = Math.PI - ea;
        }
        if (comp.mirrorY) {
          sa = -sa;
          ea = -ea;
        }
        if (hasRot) {
          sa += rotRad;
          ea += rotRad;
        }
        return { ...p, cx: c.x, cy: c.y, startAngle: sa, endAngle: ea };
      }
      case 'text': {
        const c = pt(p.x, p.y);
        return { ...p, x: c.x, y: c.y };
      }
      default:
        return p;
    }
  });
}

// ============================================================================
// Canvas2D Backend
// ============================================================================

function setCanvasDash(ctx: Canvas2DContextLike, dash?: number[]): void {
  if (typeof ctx.setLineDash === 'function') {
    ctx.setLineDash(dash ?? []);
  }
}

export function drawPrimitivesToCanvas(
  ctx: Canvas2DContextLike,
  primitives: VectorPrimitive[],
  options: PrimitiveRenderOptions = {},
): void {
  const theme = options.theme ?? LIGHT_THEME;
  const scale = options.scale ?? 1;
  const ox = options.offsetX ?? 0;
  const oy = options.offsetY ?? 0;

  const hasSave = typeof ctx.save === 'function';
  const hasRestore = typeof ctx.restore === 'function';
  const hasTranslate = typeof ctx.translate === 'function';
  const hasScale = typeof ctx.scale === 'function';

  if (hasSave) ctx.save?.();
  if (hasScale && scale !== 1) ctx.scale?.(scale, scale);
  if (hasTranslate && (ox !== 0 || oy !== 0)) ctx.translate?.(ox, oy);

  if (typeof ctx.lineCap !== 'undefined') ctx.lineCap = 'round';
  if (typeof ctx.lineJoin !== 'undefined') ctx.lineJoin = 'round';

  for (const p of primitives) {
    switch (p.kind) {
      case 'line': {
        ctx.strokeStyle = p.stroke ?? theme.symbolStroke;
        ctx.lineWidth = p.strokeWidth ?? 1.2;
        setCanvasDash(ctx, p.dash);
        ctx.beginPath?.();
        ctx.moveTo?.(p.x1, p.y1);
        ctx.lineTo?.(p.x2, p.y2);
        ctx.stroke?.();
        break;
      }
      case 'polyline': {
        if (p.points.length === 0) break;
        const hasFill = p.fill !== undefined && p.fill !== 'none';
        const hasStroke = p.stroke !== undefined || !hasFill;
        ctx.strokeStyle = p.stroke ?? theme.symbolStroke;
        ctx.lineWidth = p.strokeWidth ?? 1.2;
        setCanvasDash(ctx, p.dash);
        ctx.beginPath?.();
        const first = p.points[0]!;
        ctx.moveTo?.(first.x, first.y);
        for (let i = 1; i < p.points.length; i++) {
          const pt = p.points[i]!;
          ctx.lineTo?.(pt.x, pt.y);
        }
        if (p.closed) ctx.closePath?.();
        if (hasFill) {
          ctx.fillStyle = p.fill!;
          ctx.fill?.();
        }
        if (hasStroke) ctx.stroke?.();
        break;
      }
      case 'rect': {
        const fill = p.fill;
        const hasFill = fill !== undefined && fill !== 'none';
        const hasStroke = p.stroke !== undefined || !hasFill;
        ctx.strokeStyle = p.stroke ?? theme.symbolStroke;
        ctx.lineWidth = p.strokeWidth ?? 1.2;
        setCanvasDash(ctx, p.dash);
        if (p.rx && p.rx > 0 && typeof ctx.roundRect === 'function') {
          ctx.beginPath?.();
          ctx.roundRect(p.x, p.y, p.width, p.height, p.rx);
          if (hasFill) {
            ctx.fillStyle = fill!;
            ctx.fill?.();
          }
          if (hasStroke) ctx.stroke?.();
        } else {
          if (hasFill) {
            ctx.fillStyle = fill!;
            ctx.fillRect?.(p.x, p.y, p.width, p.height);
          }
          if (hasStroke) {
            ctx.strokeRect?.(p.x, p.y, p.width, p.height);
          }
        }
        break;
      }
      case 'circle': {
        const fill = p.fill;
        const hasFill = fill !== undefined && fill !== 'none';
        const hasStroke = p.stroke !== undefined || !hasFill;
        ctx.strokeStyle = p.stroke ?? theme.symbolStroke;
        ctx.lineWidth = p.strokeWidth ?? 1.2;
        setCanvasDash(ctx, p.dash);
        ctx.beginPath?.();
        ctx.arc?.(p.cx, p.cy, Math.max(0, p.r), 0, Math.PI * 2);
        if (hasFill) {
          ctx.fillStyle = fill!;
          ctx.fill?.();
        }
        if (hasStroke) ctx.stroke?.();
        break;
      }
      case 'arc': {
        const hasFill = p.fill !== undefined && p.fill !== 'none';
        ctx.strokeStyle = p.stroke ?? theme.symbolStroke;
        ctx.lineWidth = p.strokeWidth ?? 1.2;
        setCanvasDash(ctx, undefined);
        ctx.beginPath?.();
        if (hasFill) {
          ctx.moveTo?.(p.cx, p.cy);
        }
        ctx.arc?.(p.cx, p.cy, Math.max(0, p.r), p.startAngle, p.endAngle, false);
        if (hasFill) {
          ctx.closePath?.();
          ctx.fillStyle = p.fill!;
          ctx.fill?.();
        }
        if (p.stroke !== 'none') {
          ctx.stroke?.();
        }
        break;
      }
      case 'text': {
        const fontSize = p.fontSize ?? 7;
        const weight = p.bold ? '700' : '500';
        if (typeof ctx.font !== 'undefined') {
          ctx.font = `${weight} ${fontSize}px "Inter", "Segoe UI", system-ui, -apple-system, sans-serif`;
        }
        if (typeof ctx.textAlign !== 'undefined') {
          ctx.textAlign = p.align ?? 'left';
        }
        if (typeof ctx.textBaseline !== 'undefined') {
          ctx.textBaseline = p.baseline ?? 'alphabetic';
        }
        ctx.fillStyle = p.color ?? theme.textPrimary;
        setCanvasDash(ctx, undefined);
        ctx.fillText?.(p.text, p.x, p.y);
        break;
      }
      default:
        break;
    }
  }

  setCanvasDash(ctx, []);
  if (hasRestore) ctx.restore?.();
}

// ============================================================================
// SVG Backend
// ============================================================================

export function escapeXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function f(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n * 1000) / 1000;
  return String(rounded);
}

function primitiveToSvg(p: VectorPrimitive, theme: SchematicTheme): string {
  switch (p.kind) {
    case 'line': {
      const stroke = escapeXml(p.stroke ?? theme.symbolStroke);
      const sw = f(p.strokeWidth ?? 1.2);
      const dash = p.dash && p.dash.length > 0 ? ` stroke-dasharray="${p.dash.map(f).join(' ')}"` : '';
      return `<line x1="${f(p.x1)}" y1="${f(p.y1)}" x2="${f(p.x2)}" y2="${f(p.y2)}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"${dash}/>`;
    }
    case 'polyline': {
      if (p.points.length === 0) return '';
      const pts = p.points.map((pt) => `${f(pt.x)},${f(pt.y)}`).join(' ');
      const stroke = p.stroke === 'none' ? 'none' : escapeXml(p.stroke ?? theme.symbolStroke);
      const fill = p.fill && p.fill !== 'none' ? escapeXml(p.fill) : 'none';
      const sw = f(p.strokeWidth ?? 1.2);
      const dash = p.dash && p.dash.length > 0 ? ` stroke-dasharray="${p.dash.map(f).join(' ')}"` : '';
      const tag = p.closed ? 'polygon' : 'polyline';
      return `<${tag} points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`;
    }
    case 'rect': {
      const stroke = p.stroke === 'none' ? 'none' : escapeXml(p.stroke ?? theme.symbolStroke);
      const fill = p.fill && p.fill !== 'none' ? escapeXml(p.fill) : 'none';
      const sw = f(p.strokeWidth ?? 1.2);
      const dash = p.dash && p.dash.length > 0 ? ` stroke-dasharray="${p.dash.map(f).join(' ')}"` : '';
      const rx = p.rx && p.rx > 0 ? ` rx="${f(p.rx)}" ry="${f(p.rx)}"` : '';
      return `<rect x="${f(p.x)}" y="${f(p.y)}" width="${f(Math.max(0, p.width))}" height="${f(Math.max(0, p.height))}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${rx}${dash}/>`;
    }
    case 'circle': {
      const stroke = p.stroke === 'none' ? 'none' : escapeXml(p.stroke ?? theme.symbolStroke);
      const fill = p.fill && p.fill !== 'none' ? escapeXml(p.fill) : 'none';
      const sw = f(p.strokeWidth ?? 1.2);
      const dash = p.dash && p.dash.length > 0 ? ` stroke-dasharray="${p.dash.map(f).join(' ')}"` : '';
      return `<circle cx="${f(p.cx)}" cy="${f(p.cy)}" r="${f(Math.max(0, p.r))}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash}/>`;
    }
    case 'arc': {
      const sweep = Math.abs(p.endAngle - p.startAngle);
      const x1 = p.cx + Math.cos(p.startAngle) * p.r;
      const y1 = p.cy + Math.sin(p.startAngle) * p.r;
      const x2 = p.cx + Math.cos(p.endAngle) * p.r;
      const y2 = p.cy + Math.sin(p.endAngle) * p.r;
      const largeArc = sweep > Math.PI ? 1 : 0;
      const sweepFlag = p.endAngle >= p.startAngle ? 1 : 0;
      const stroke = p.stroke === 'none' ? 'none' : escapeXml(p.stroke ?? theme.symbolStroke);
      const fill = p.fill && p.fill !== 'none' ? escapeXml(p.fill) : 'none';
      const sw = f(p.strokeWidth ?? 1.2);
      const prefix = fill !== 'none' ? `M ${f(p.cx)} ${f(p.cy)} L ${f(x1)} ${f(y1)} ` : `M ${f(x1)} ${f(y1)} `;
      const suffix = fill !== 'none' ? ' Z' : '';
      const d = `${prefix}A ${f(p.r)} ${f(p.r)} 0 ${largeArc} ${sweepFlag} ${f(x2)} ${f(y2)}${suffix}`;
      return `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>`;
    }
    case 'text': {
      const fontSize = f(p.fontSize ?? 7);
      const anchor = p.align === 'center' ? 'middle' : p.align === 'right' ? 'end' : 'start';
      const baseline =
        p.baseline === 'middle'
          ? 'central'
          : p.baseline === 'top'
            ? 'hanging'
            : p.baseline === 'bottom'
              ? 'text-bottom'
              : 'auto';
      const fill = escapeXml(p.color ?? theme.textPrimary);
      const weight = p.bold ? ' font-weight="700"' : ' font-weight="500"';
      return `<text x="${f(p.x)}" y="${f(p.y)}" font-size="${fontSize}" text-anchor="${anchor}" dominant-baseline="${baseline}" fill="${fill}" font-family="Inter, Segoe UI, system-ui, sans-serif"${weight}>${escapeXml(p.text)}</text>`;
    }
    default:
      return '';
  }
}

export function renderPrimitivesToSvg(
  primitives: VectorPrimitive[],
  options: { width: number; height: number; theme?: SchematicTheme } & SvgRenderOptions,
): string {
  const theme = options.theme ?? LIGHT_THEME;
  const w = options.width;
  const h = options.height;
  const bg = options.background ?? theme.paperBackground;
  const xmlDecl = options.includeXmlDeclaration ? '<?xml version="1.0" encoding="UTF-8"?>\n' : '';
  const wAttr = options.width !== undefined ? String(w) : String(w);
  const hAttr = options.height !== undefined ? String(h) : String(h);

  const body = primitives
    .map((p) => primitiveToSvg(p, theme))
    .filter((s) => s.length > 0)
    .join('\n  ');

  return `${xmlDecl}<svg xmlns="http://www.w3.org/2000/svg" width="${wAttr}mm" height="${hAttr}mm" viewBox="0 0 ${f(w)} ${f(h)}">\n  <rect x="0" y="0" width="${f(w)}" height="${f(h)}" fill="${escapeXml(bg)}"/>\n  ${body}\n</svg>`;
}

// ============================================================================
// Page-Level Primitive Compiler (Drawing Frame, Grid, Wires, Jumps, Components)
// ============================================================================

function getPortPosition(comp: ComponentInstance, port: PortSpec): Point2D {
  return transformComponentPoint(port.x, port.y, comp);
}

function resolveWirePoints(
  wire: WireConnection,
  compMap: Map<string, ComponentInstance>,
): Point2D[] {
  const fromComp = compMap.get(wire.from.componentId);
  const toComp = compMap.get(wire.to.componentId);
  const startPt: Point2D = { x: fromComp ? fromComp.x + fromComp.width : 0, y: fromComp ? fromComp.y + fromComp.height / 2 : 0 };
  const endPt: Point2D = { x: toComp ? toComp.x : 0, y: toComp ? toComp.y + toComp.height / 2 : 0 };

  if (fromComp) {
    const port = findPortOnComponent(fromComp, wire.from.portId);
    if (port) Object.assign(startPt, getPortPosition(fromComp, port));
  }
  if (toComp) {
    const port = findPortOnComponent(toComp, wire.to.portId);
    if (port) Object.assign(endPt, getPortPosition(toComp, port));
  }

  const pts: Point2D[] = [startPt];
  for (const wp of wire.waypoints) {
    pts.push({ x: wp.x, y: wp.y });
  }
  pts.push(endPt);
  return pts;
}

/**
 * Derive default port coordinates for a component when core `ComponentSpec.ports` is not attached
 * to `ComponentInstance`. Core stores ports in the registry; for the renderer, look up well-known
 * port positions if a port isn't explicitly found, else anchor at component edges.
 */
function findPortOnComponent(comp: ComponentInstance, portId: string): PortSpec | null {
  // Check attached ports (from ComponentSpec or customSymbol)
  const extra = (comp as ComponentInstance & { ports?: PortSpec[] }).ports;
  if (Array.isArray(extra)) {
    const found = extra.find((p) => p.id === portId);
    if (found) return found;
  }
  if (comp.customSymbol?.ports) {
    const foundCustom = comp.customSymbol.ports.find((p) => p.id === portId);
    if (foundCustom) return foundCustom;
  }
  const lower = portId.toLowerCase();
  const w = comp.width;
  const h = comp.height;
  if (lower === 'top' || lower === 'p' || lower === 'in' || lower === 'in1' || lower === '1') {
    return { id: portId, designation: portId, type: 'pneumatic', x: w * 0.5, y: 0, direction: 'in' };
  }
  if (lower === 'bottom' || lower === 't' || lower === 'out' || lower === 'out1' || lower === 'r') {
    return { id: portId, designation: portId, type: 'pneumatic', x: w * 0.5, y: h, direction: 'out' };
  }
  if (lower === 'left' || lower === 'a' || lower === 'in2' || lower === '2') {
    return { id: portId, designation: portId, type: 'pneumatic', x: 0, y: h * 0.5, direction: 'in' };
  }
  if (lower === 'right' || lower === 'b' || lower === 'out2' || lower === '3') {
    return { id: portId, designation: portId, type: 'pneumatic', x: w, y: h * 0.5, direction: 'out' };
  }
  return { id: portId, designation: portId, type: 'pneumatic', x: w * 0.5, y: h * 0.5, direction: 'bidir' };
}

/**
 * Check whether two axis-aligned segments cross strictly in their interiors.
 */
function segmentCrossPoint(
  a1: Point2D,
  a2: Point2D,
  b1: Point2D,
  b2: Point2D,
): Point2D | null {
  const aHoriz = Math.abs(a1.y - a2.y) < 0.5;
  const aVert = Math.abs(a1.x - a2.x) < 0.5;
  const bHoriz = Math.abs(b1.y - b2.y) < 0.5;
  const bVert = Math.abs(b1.x - b2.x) < 0.5;

  if (aHoriz && bVert) {
    const y = a1.y;
    const x = b1.x;
    const aMin = Math.min(a1.x, a2.x) + 1.5;
    const aMax = Math.max(a1.x, a2.x) - 1.5;
    const bMin = Math.min(b1.y, b2.y) + 1.5;
    const bMax = Math.max(b1.y, b2.y) - 1.5;
    if (x > aMin && x < aMax && y > bMin && y < bMax) {
      return { x, y };
    }
  } else if (aVert && bHoriz) {
    const x = a1.x;
    const y = b1.y;
    const aMin = Math.min(a1.y, a2.y) + 1.5;
    const aMax = Math.max(a1.y, a2.y) - 1.5;
    const bMin = Math.min(b1.x, b2.x) + 1.5;
    const bMax = Math.max(b1.x, b2.x) - 1.5;
    if (y > aMin && y < aMax && x > bMin && x < bMax) {
      return { x, y };
    }
  }
  return null;
}

/**
 * Build a wire segment with a semicircular line-jump arc at crossing point `jump`.
 */
function buildSegmentWithJump(
  p1: Point2D,
  p2: Point2D,
  jump: Point2D,
  color: string,
  sw: number,
  dash?: number[],
): VectorPrimitive[] {
  const jumpR = 3.6;
  if (Math.abs(p1.y - p2.y) < 0.5) {
    // Horizontal segment hopping upward (-y)
    const dir = p2.x >= p1.x ? 1 : -1;
    const jx1 = jump.x - dir * jumpR * 0.35;
    const jx2 = jump.x + dir * jumpR * 0.35;
    return [
      vLine(p1.x, p1.y, jx1, p1.y, { stroke: color, strokeWidth: sw, dash }),
      {
        kind: 'arc',
        cx: jump.x,
        cy: p1.y + 0.5,
        r: jumpR * 1.1,
        startAngle: Math.PI,
        endAngle: 0,
        stroke: color,
        strokeWidth: sw,
      },
      vLine(jx2, p1.y, p2.x, p2.y, { stroke: color, strokeWidth: sw, dash }),
    ];
  }
  // Vertical segment hopping right (+x)
  const dir = p2.y >= p1.y ? 1 : -1;
  const jy1 = jump.y - dir * jumpR * 0.35;
  const jy2 = jump.y + dir * jumpR * 0.35;
  return [
    vLine(p1.x, p1.y, p1.x, jy1, { stroke: color, strokeWidth: sw, dash }),
    {
      kind: 'arc',
      cx: p1.x - 0.5,
      cy: jump.y,
      r: jumpR * 1.1,
      startAngle: -Math.PI / 2,
      endAngle: Math.PI / 2,
      stroke: color,
      strokeWidth: sw,
    },
    vLine(p1.x, jy2, p2.x, p2.y, { stroke: color, strokeWidth: sw, dash }),
  ];
}

function buildDrawingFramePrimitives(
  frame: DrawingFrame,
  theme: SchematicTheme,
  snapshot?: SimulationSnapshot,
  titleNote?: string,
): VectorPrimitive[] {
  const prims: VectorPrimitive[] = [];
  const w = frame.widthMm;
  const h = frame.heightMm;

  if (!frame.showBorder) return prims;

  const margin = 8;
  const innerX = margin;
  const innerY = margin;
  const innerW = w - margin * 2;
  const innerH = h - margin * 2;
  const zoneStrip = 5.5;

  // Outer paper border + inner ISO 5457 drawing border
  prims.push(
    vRect(2, 2, w - 4, h - 4, { stroke: theme.frameOuterStroke, fill: 'none', strokeWidth: 0.8 }),
    vRect(innerX, innerY, innerW, innerH, { stroke: theme.frameStroke, fill: 'none', strokeWidth: 1.6 }),
  );

  // Row / Col grid dividers (ISO 5457 zone reference strips)
  if (frame.showGridDividers) {
    const rows = Math.max(1, frame.rows);
    const cols = Math.max(1, frame.cols);
    const gridX = innerX + zoneStrip;
    const gridY = innerY + zoneStrip;
    const gridW = innerW - zoneStrip * 2;
    const gridH = innerH - zoneStrip * 2;

    // Inner zone reference frame
    prims.push(
      vRect(gridX, gridY, gridW, gridH, { stroke: theme.frameStroke, fill: 'none', strokeWidth: 0.9 }),
    );

    // Column dividers & numeric labels (1..cols)
    for (let c = 0; c <= cols; c++) {
      const x = gridX + (gridW * c) / cols;
      if (c > 0 && c < cols) {
        prims.push(
          vLine(x, innerY, x, gridY, { stroke: theme.frameStroke, strokeWidth: 0.75 }),
          vLine(x, gridY + gridH, x, innerY + innerH, { stroke: theme.frameStroke, strokeWidth: 0.75 }),
        );
      }
      if (c < cols) {
        const cx = gridX + (gridW * (c + 0.5)) / cols;
        prims.push(
          vText(cx, innerY + zoneStrip * 0.48, String(c + 1), {
            fontSize: 4.4,
            align: 'center',
            baseline: 'middle',
            color: theme.textSecondary,
            bold: true,
          }),
          vText(cx, innerY + innerH - zoneStrip * 0.48, String(c + 1), {
            fontSize: 4.4,
            align: 'center',
            baseline: 'middle',
            color: theme.textSecondary,
            bold: true,
          }),
        );
      }
    }

    // Row dividers & alphabetic labels (A..)
    for (let r = 0; r <= rows; r++) {
      const y = gridY + (gridH * r) / rows;
      if (r > 0 && r < rows) {
        prims.push(
          vLine(innerX, y, gridX, y, { stroke: theme.frameStroke, strokeWidth: 0.75 }),
          vLine(gridX + gridW, y, innerX + innerW, y, { stroke: theme.frameStroke, strokeWidth: 0.75 }),
        );
      }
      if (r < rows) {
        const cy = gridY + (gridH * (r + 0.5)) / rows;
        const letter = String.fromCharCode(65 + (r % 26));
        prims.push(
          vText(innerX + zoneStrip * 0.5, cy, letter, {
            fontSize: 4.4,
            align: 'center',
            baseline: 'middle',
            color: theme.textSecondary,
            bold: true,
          }),
          vText(innerX + innerW - zoneStrip * 0.5, cy, letter, {
            fontSize: 4.4,
            align: 'center',
            baseline: 'middle',
            color: theme.textSecondary,
            bold: true,
          }),
        );
      }
    }
  }

  // Title Block (ISO 7200 style bottom-right)
  if (frame.showTitleBlock) {
    const tb = frame.titleBlock;
    const tbW = Math.min(160, innerW * 0.42);
    const tbH = 32;
    const tbX = innerX + innerW - tbW;
    const tbY = innerY + innerH - tbH;

    prims.push(
      vRect(tbX, tbY, tbW, tbH, {
        stroke: theme.frameStroke,
        fill: theme.frameFill,
        strokeWidth: 1.3,
      }),
      // Horizontal dividers
      vLine(tbX, tbY + 12, tbX + tbW, tbY + 12, { stroke: theme.frameStroke, strokeWidth: 0.85 }),
      vLine(tbX, tbY + 20, tbX + tbW, tbY + 20, { stroke: theme.frameStroke, strokeWidth: 0.85 }),
      vLine(tbX, tbY + 26, tbX + tbW, tbY + 26, { stroke: theme.frameStroke, strokeWidth: 0.75 }),
      // Vertical column dividers on metadata rows
      vLine(tbX + tbW * 0.56, tbY + 20, tbX + tbW * 0.56, tbY + tbH, { stroke: theme.frameStroke, strokeWidth: 0.75 }),
      vLine(tbX + tbW * 0.78, tbY + 20, tbX + tbW * 0.78, tbY + tbH, { stroke: theme.frameStroke, strokeWidth: 0.75 }),
      // Title text
      vText(tbX + 3, tbY + 2.5, tb.title || 'Untitled Circuit', {
        fontSize: 6.2,
        align: 'left',
        baseline: 'top',
        color: theme.textPrimary,
        bold: true,
      }),
      vText(tbX + 3, tbY + 9, tb.subtitle || tb.standard, {
        fontSize: 4.3,
        align: 'left',
        baseline: 'top',
        color: theme.textSecondary,
      }),
      // Author / Company
      vText(tbX + 3, tbY + 13.5, `${tb.author} • ${tb.company}`, {
        fontSize: 4.1,
        align: 'left',
        baseline: 'top',
        color: theme.textSecondary,
      }),
      vText(tbX + 3, tbY + 17.2, `Doc: ${tb.documentNumber}`, {
        fontSize: 4.0,
        align: 'left',
        baseline: 'top',
        color: theme.textMuted,
      }),
      // Date / Rev / Standard / Sheet
      vText(tbX + 3, tbY + 21.2, `Date: ${tb.date}`, {
        fontSize: 3.9,
        align: 'left',
        baseline: 'top',
        color: theme.textSecondary,
      }),
      vText(tbX + tbW * 0.58, tbY + 21.2, `Rev: ${tb.revision}`, {
        fontSize: 3.9,
        align: 'left',
        baseline: 'top',
        color: theme.textSecondary,
      }),
      vText(tbX + tbW * 0.8, tbY + 21.2, 'Sheet 1/1', {
        fontSize: 3.9,
        align: 'left',
        baseline: 'top',
        color: theme.textSecondary,
      }),
      vText(tbX + 3, tbY + 27.2, `Std: ${tb.standard}`, {
        fontSize: 3.7,
        align: 'left',
        baseline: 'top',
        color: theme.textMuted,
      }),
    );

    // Live simulation time / note in bottom strip
    const statusRight = snapshot
      ? `t = ${snapshot.timeS.toFixed(2)} s (${snapshot.running ? 'RUN' : 'STOP'})`
      : titleNote ?? 'Edit Mode';
    prims.push(
      vText(tbX + tbW - 3, tbY + 27.2, statusRight, {
        fontSize: 3.9,
        align: 'right',
        baseline: 'top',
        color: snapshot?.running ? theme.digitalActive : theme.textSecondary,
        bold: Boolean(snapshot?.running),
      }),
    );
  }

  return prims;
}

function computeWireColor(
  wire: WireConnection,
  wireState: SimulationSnapshot['wires'][string] | undefined,
  compMap: Map<string, ComponentInstance>,
  componentStates: SimulationSnapshot['components'] | undefined,
  theme: SchematicTheme,
): { color: string; sw: number; dash?: number[] } {
  let color = theme.elecWire;
  let sw = 1.6;
  let dash: number[] | undefined;

  if (wire.domain === 'pneumatic') {
    const p =
      wireState?.pressureBar ??
      componentStates?.[wire.from.componentId]?.pressureBar ??
      componentStates?.[wire.from.componentId]?.pressureABar;
    color = wireState?.energized || (p !== undefined && p > 0.15)
      ? getPressureColor(p ?? 6, 'pneumatic', theme)
      : theme.wireDrain;
    sw = 1.65;
    if (wire.lineStyle === 'pilot') {
      dash = [4, 2.2];
      if (!wireState?.energized) color = theme.wirePilot;
    } else if (wire.lineStyle === 'drain') {
      dash = [2.5, 2];
      color = theme.wireDrain;
    }
  } else if (wire.domain === 'hydraulic') {
    const p =
      wireState?.pressureBar ??
      componentStates?.[wire.from.componentId]?.pressureBar ??
      componentStates?.[wire.from.componentId]?.pressureABar;
    color = wireState?.energized || (p !== undefined && p > 0.2)
      ? getPressureColor(p ?? 120, 'hydraulic', theme)
      : theme.hydDrain;
    sw = 1.85;
    if (wire.lineStyle === 'pilot') {
      dash = [4, 2.2];
    } else if (wire.lineStyle === 'drain') {
      dash = [2.5, 2];
    }
  } else if (wire.domain === 'electric') {
    const v = wireState?.voltageV;
    const en = wireState?.energized ?? false;
    color = wire.wireColor ?? getVoltageColor(v, en, theme);
    if (v !== undefined && v >= 18) color = theme.elec24V;
    else if (v !== undefined && v <= 0.5 && en) color = theme.elec0V;
    else if (!en && !wireState) color = wire.wireColor ?? theme.elecWire;
    sw = 1.45;
    if (wire.lineStyle === 'signal') {
      dash = [3.5, 2];
      color = theme.elecSignal;
    }
  } else if (wire.domain === 'digital' || wire.domain === 'signal') {
    const high = wireState?.digitalHigh ?? wireState?.energized ?? false;
    color = high ? theme.digitalActive : theme.digitalWire;
    sw = 1.35;
    if (wire.domain === 'signal') dash = [4, 2];
  } else if (wire.domain === 'grafcet') {
    color = wireState?.energized ? theme.grafcetActive : theme.grafcetStroke;
    sw = 1.5;
  } else {
    color = wire.wireColor ?? theme.symbolStroke;
  }

  if (wireState?.shortCircuit) {
    color = theme.faultColor;
    sw = 2.8;
    dash = undefined;
  }

  return { color, sw, dash };
}

/**
 * Compile an entire CircuitPage into a flat list of page-space VectorPrimitives.
 */
export function buildPagePrimitives(
  page: CircuitPage,
  snapshot?: SimulationSnapshot,
  options: PageRenderOptions = {},
): { primitives: VectorPrimitive[]; width: number; height: number; theme: SchematicTheme } {
  const theme = options.theme ?? LIGHT_THEME;
  const width = page.drawingFrame.widthMm;
  const height = page.drawingFrame.heightMm;
  const primitives: VectorPrimitive[] = [];

  const showGrid = options.showGrid ?? false;
  const showPorts = options.showPorts ?? true;
  const showLabels = options.showLabels ?? true;
  const showValues = options.showValues ?? Boolean(snapshot);
  const showFaults = options.showFaults ?? true;
  const showWireJumps = options.showWireJumps ?? true;
  const showFlowArrows = options.showFlowArrows ?? true;

  // 1) Drawing frame & title block
  primitives.push(...buildDrawingFramePrimitives(page.drawingFrame, theme, snapshot, options.titleBlockNote));

  // 2) Optional background CAD grid (10mm minor, 50mm major)
  if (showGrid) {
    const step = 10;
    for (let x = step; x < width; x += step) {
      primitives.push(
        vLine(x, 0, x, height, {
          stroke: x % 50 === 0 ? theme.gridLineMajor : theme.gridLine,
          strokeWidth: x % 50 === 0 ? 0.45 : 0.25,
        }),
      );
    }
    for (let y = step; y < height; y += step) {
      primitives.push(
        vLine(0, y, width, y, {
          stroke: y % 50 === 0 ? theme.gridLineMajor : theme.gridLine,
          strokeWidth: y % 50 === 0 ? 0.45 : 0.25,
        }),
      );
    }
  }

  // Build visible layer / component maps
  const visibleLayers = new Set(page.layers.filter((l) => l.visible).map((l) => l.id));
  const compMap = new Map<string, ComponentInstance>();
  for (const c of page.components) {
    compMap.set(c.id, c);
  }

  // 3) Wires with line-jump detection at non-connected crossings
  const wirePolylines: Array<{
    wire: WireConnection;
    pts: Point2D[];
    color: string;
    sw: number;
    dash?: number[];
    wireState: SimulationSnapshot['wires'][string] | undefined;
  }> = [];

  for (const wire of page.wires) {
    if (visibleLayers.size > 0 && wire.layerId && !visibleLayers.has(wire.layerId)) {
      continue;
    }
    const pts = resolveWirePoints(wire, compMap);
    if (pts.length < 2) continue;
    const wireState = snapshot?.wires[wire.id];
    const { color, sw, dash } = computeWireColor(
      wire,
      wireState,
      compMap,
      snapshot?.components,
      theme,
    );
    wirePolylines.push({ wire, pts, color, sw, dash, wireState });
  }

  // Collect crossings for line-jump semicircular arcs
  const jumpMap = new Map<string, Point2D[]>();
  if (showWireJumps) {
    for (let i = 0; i < wirePolylines.length; i++) {
      const wa = wirePolylines[i]!;
      for (let j = i + 1; j < wirePolylines.length; j++) {
        const wb = wirePolylines[j]!;
        // Skip if wires share an endpoint component/port
        const sameEnd =
          (wa.wire.from.componentId === wb.wire.from.componentId && wa.wire.from.portId === wb.wire.from.portId) ||
          (wa.wire.from.componentId === wb.wire.to.componentId && wa.wire.from.portId === wb.wire.to.portId) ||
          (wa.wire.to.componentId === wb.wire.from.componentId && wa.wire.to.portId === wb.wire.from.portId) ||
          (wa.wire.to.componentId === wb.wire.to.componentId && wa.wire.to.portId === wb.wire.to.portId);
        if (sameEnd) continue;

        for (let sa = 0; sa < wa.pts.length - 1; sa++) {
          const a1 = wa.pts[sa]!;
          const a2 = wa.pts[sa + 1]!;
          for (let sb = 0; sb < wb.pts.length - 1; sb++) {
            const b1 = wb.pts[sb]!;
            const b2 = wb.pts[sb + 1]!;
            const cross = segmentCrossPoint(a1, a2, b1, b2);
            if (cross) {
              const keyA = `${i}:${sa}`;
              const listA = jumpMap.get(keyA) ?? [];
              listA.push(cross);
              jumpMap.set(keyA, listA);
            }
          }
        }
      }
    }
  }

  // Emit wire segments (with jumps) + animated flow arrows + short-circuit pulse warning
  for (let wi = 0; wi < wirePolylines.length; wi++) {
    const entry = wirePolylines[wi]!;
    const { wire, pts, color, sw, dash, wireState } = entry;

    // Short-circuit halo warning behind wire
    if (wireState?.shortCircuit) {
      for (let s = 0; s < pts.length - 1; s++) {
        primitives.push(
          vLine(pts[s]!.x, pts[s]!.y, pts[s + 1]!.x, pts[s + 1]!.y, {
            stroke: theme.faultColor,
            strokeWidth: sw + 5,
            dash: [2, 2],
          }),
        );
      }
    }

    for (let s = 0; s < pts.length - 1; s++) {
      const p1 = pts[s]!;
      const p2 = pts[s + 1]!;
      const jumps = jumpMap.get(`${wi}:${s}`);
      if (jumps && jumps.length > 0) {
        // Apply jump to first crossing on this segment (clean single hop per segment)
        primitives.push(...buildSegmentWithJump(p1, p2, jumps[0]!, color, sw, dash));
      } else {
        primitives.push(vLine(p1.x, p1.y, p2.x, p2.y, { stroke: color, strokeWidth: sw, dash }));
      }
    }

    // Animated flow-direction arrows along wire segments
    const flowDir = wireState?.flowDirection ?? 0;
    if (showFlowArrows && flowDir !== 0 && pts.length >= 2) {
      const pMidIdx = Math.floor((pts.length - 1) / 2);
      const a = pts[pMidIdx]!;
      const b = pts[pMidIdx + 1]!;
      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5;
      const ang = Math.atan2((b.y - a.y) * flowDir, (b.x - a.x) * flowDir);
      const tipX = mx + Math.cos(ang) * 3.5;
      const tipY = my + Math.sin(ang) * 3.5;
      const bx1 = tipX - Math.cos(ang - 0.5) * 5;
      const by1 = tipY - Math.sin(ang - 0.5) * 5;
      const bx2 = tipX - Math.cos(ang + 0.5) * 5;
      const by2 = tipY - Math.sin(ang + 0.5) * 5;
      primitives.push(
        vPoly(
          [
            { x: tipX, y: tipY },
            { x: bx1, y: by1 },
            { x: bx2, y: by2 },
          ],
          true,
          { stroke: color, fill: color, strokeWidth: 0.6 },
        ),
      );
    }

    // Short-circuit lightning badge at midpoint
    if (wireState?.shortCircuit && pts.length >= 2) {
      const a = pts[0]!;
      const b = pts[pts.length - 1]!;
      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5;
      primitives.push(
        vCircle(mx, my, 6, { stroke: theme.faultColor, fill: theme.faultFill, strokeWidth: 1.3 }),
        vPoly(
          [
            { x: mx + 1.5, y: my - 4 },
            { x: mx - 2, y: my },
            { x: mx + 1, y: my },
            { x: mx - 1.5, y: my + 4 },
          ],
          false,
          { stroke: theme.faultColor, strokeWidth: 1.3 },
        ),
      );
    }

    // Wire label if present
    if (wire.label && pts.length >= 2) {
      const mid = pts[Math.floor(pts.length / 2)]!;
      primitives.push(
        vText(mid.x + 2, mid.y - 3, wire.label, {
          fontSize: 5.2,
          align: 'left',
          baseline: 'bottom',
          color: theme.textSecondary,
        }),
      );
    }
  }

  // T-junction dots where wires connect to shared component ports or meet
  const portCounts = new Map<string, Point2D>();
  for (const wire of page.wires) {
    for (const ep of [wire.from, wire.to]) {
      const key = `${ep.componentId}:${ep.portId}`;
      const comp = compMap.get(ep.componentId);
      if (!comp) continue;
      const port = findPortOnComponent(comp, ep.portId);
      if (!port) continue;
      portCounts.set(key, getPortPosition(comp, port));
    }
  }
  // Also detect T-junction where an interior waypoint lies on another wire's segment
  for (const entry of wirePolylines) {
    for (let i = 1; i < entry.pts.length - 1; i++) {
      const wp = entry.pts[i]!;
      primitives.push(vCircle(wp.x, wp.y, 1.9, { fill: entry.color, stroke: entry.color, strokeWidth: 0.8 }));
    }
  }

  const selectedSet = new Set(options.selectedIds ?? []);
  const faultedCompIds = new Set<string>();
  if (showFaults) {
    for (const fault of page.faults) {
      if (fault.active && !fault.repaired) {
        faultedCompIds.add(fault.componentId);
      }
    }
  }

  // 4) Components
  for (const comp of page.components) {
    if (visibleLayers.size > 0 && comp.layerId && !visibleLayers.has(comp.layerId)) {
      continue;
    }

    const compState = snapshot?.components[comp.id];
    const localPrims = buildComponentPrimitives(comp, compState, theme);
    const pagePrims = transformComponentPrimitives(localPrims, comp);

    // Selection / hover bounding highlight
    if (selectedSet.has(comp.id)) {
      primitives.push(
        vRect(comp.x - 3, comp.y - 3, comp.width + 6, comp.height + 6, {
          stroke: theme.selectionColor,
          fill: theme.selectionFill,
          strokeWidth: 1.1,
          dash: [3, 2],
          rx: 2,
        }),
      );
    } else if (options.hoveredId === comp.id) {
      primitives.push(
        vRect(comp.x - 2, comp.y - 2, comp.width + 4, comp.height + 4, {
          stroke: theme.hoverColor,
          fill: 'none',
          strokeWidth: 0.9,
          dash: [2, 2],
          rx: 2,
        }),
      );
    }

    primitives.push(...pagePrims);

    // Port connection dots
    if (showPorts) {
      const extraPorts =
        (comp as ComponentInstance & { ports?: PortSpec[] }).ports ?? comp.customSymbol?.ports;
      if (Array.isArray(extraPorts)) {
        for (const port of extraPorts) {
          const pt = getPortPosition(comp, port);
          const portCol =
            port.type === 'hydraulic'
              ? theme.hydHighPressure
              : port.type === 'pneumatic'
                ? theme.wireWorking
                : port.type === 'electric'
                  ? theme.elec24V
                  : port.type === 'digital'
                    ? theme.digitalActive
                    : port.type === 'grafcet'
                      ? theme.grafcetStroke
                      : theme.textMuted;
          primitives.push(
            vCircle(pt.x, pt.y, 1.7, {
              stroke: portCol,
              fill: theme.symbolFill,
              strokeWidth: 1.0,
            }),
          );
        }
      }
    }

    // Designation label
    if (showLabels && comp.designation) {
      primitives.push(
        vText(comp.x + comp.width / 2, comp.y + comp.height + 3.5, comp.designation, {
          fontSize: 6.4,
          align: 'center',
          baseline: 'top',
          color: theme.textPrimary,
          bold: true,
        }),
      );
    }

    // Live value overlay
    if (showValues && compState) {
      const valLine = buildLiveValueOverlay(comp, compState);
      if (valLine) {
        primitives.push(
          vText(comp.x + comp.width / 2, comp.y - 2.5, valLine, {
            fontSize: 5.6,
            align: 'center',
            baseline: 'bottom',
            color: theme.wireWorking,
            bold: true,
          }),
        );
      }
    }

    // Fault warning badge
    if (showFaults && (faultedCompIds.has(comp.id) || compState?.faultActive || compState?.faultTripped)) {
      const bx = comp.x + comp.width + 1;
      const by = comp.y + 1;
      primitives.push(
        vCircle(bx, by, 4.8, {
          stroke: theme.faultColor,
          fill: theme.faultFill,
          strokeWidth: 1.2,
        }),
        vText(bx, by, '!', {
          fontSize: 7.2,
          align: 'center',
          baseline: 'middle',
          color: theme.faultColor,
          bold: true,
        }),
      );
    }
  }

  // 5) Annotations
  for (const ann of page.annotations) {
    if (visibleLayers.size > 0 && ann.layerId && !visibleLayers.has(ann.layerId)) {
      continue;
    }
    primitives.push(...buildAnnotationPrimitives(ann, compMap, theme));
  }

  return { primitives, width, height, theme };
}

function buildLiveValueOverlay(
  comp: ComponentInstance,
  state: ComponentRuntimeState,
): string | null {
  if (comp.typeId === 'pneu.manometer' || comp.typeId === 'hyd.manometer') {
    return null; // Already shown on dial
  }
  if (state.voltageV !== undefined && Number.isFinite(state.voltageV)) {
    return formatMeasurement(state.voltageV, 'V', 1);
  }
  if (state.pressureBar !== undefined && Number.isFinite(state.pressureBar)) {
    return formatMeasurement(state.pressureBar, 'bar', 1);
  }
  if (state.positionMm !== undefined && Number.isFinite(state.positionMm)) {
    return formatMeasurement(state.positionMm, 'mm', 1);
  }
  if (state.count !== undefined && Number.isFinite(state.count)) {
    return `n=${Math.round(state.count)}`;
  }
  if (state.rpm !== undefined && Number.isFinite(state.rpm) && Math.abs(state.rpm) > 0.1) {
    return `${Math.round(state.rpm)} rpm`;
  }
  return null;
}

function buildAnnotationPrimitives(
  ann: DrawingAnnotation,
  compMap: Map<string, ComponentInstance>,
  theme: SchematicTheme,
): VectorPrimitive[] {
  const prims: VectorPrimitive[] = [];
  const stroke = ann.stroke ?? theme.symbolStroke;
  const fill = ann.fill ?? 'none';
  const sw = ann.strokeWidth ?? 1.2;

  switch (ann.kind) {
    case 'line':
      prims.push(
        vLine(ann.x, ann.y, ann.x2 ?? ann.x, ann.y2 ?? ann.y, { stroke, strokeWidth: sw, dash: ann.dash }),
      );
      break;
    case 'polyline':
    case 'state_diagram':
    case 'functional_diagram':
      if (ann.points && ann.points.length >= 2) {
        prims.push(vPoly(ann.points, false, { stroke, strokeWidth: sw, dash: ann.dash }));
      }
      if (ann.text) {
        prims.push(
          vText(ann.x, ann.y, ann.text, { fontSize: ann.fontSize ?? 6.5, color: theme.textPrimary, bold: true }),
        );
      }
      break;
    case 'rect':
    case 'parts_list_box':
      prims.push(
        vRect(ann.x, ann.y, ann.width ?? 40, ann.height ?? 24, {
          stroke,
          fill,
          strokeWidth: sw,
          dash: ann.dash,
        }),
      );
      if (ann.text) {
        prims.push(
          vText(ann.x + 3, ann.y + 4, ann.text, {
            fontSize: ann.fontSize ?? 6.5,
            align: 'left',
            baseline: 'top',
            color: theme.textPrimary,
            bold: ann.kind === 'parts_list_box',
          }),
        );
      }
      break;
    case 'circle':
      prims.push(
        vCircle(ann.x, ann.y, ann.r ?? Math.min(ann.width ?? 16, ann.height ?? 16) / 2, {
          stroke,
          fill,
          strokeWidth: sw,
          dash: ann.dash,
        }),
      );
      if (ann.text) {
        prims.push(
          vText(ann.x, ann.y, ann.text, {
            fontSize: ann.fontSize ?? 6.5,
            align: 'center',
            baseline: 'middle',
            color: theme.textPrimary,
          }),
        );
      }
      break;
    case 'ellipse': {
      // Approximate ellipse with 24-point closed polyline
      const rx = ann.rx ?? (ann.width ?? 30) / 2;
      const ry = ann.ry ?? (ann.height ?? 18) / 2;
      const pts: Point2D[] = [];
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        pts.push({ x: ann.x + Math.cos(a) * rx, y: ann.y + Math.sin(a) * ry });
      }
      prims.push(vPoly(pts, true, { stroke, fill, strokeWidth: sw, dash: ann.dash }));
      break;
    }
    case 'text':
    case 'linked_text':
    case 'potential':
    case 'terminal': {
      let txt = ann.text ?? '';
      if (ann.linkedComponentId && ann.linkedAttribute) {
        const linked = compMap.get(ann.linkedComponentId);
        if (linked) {
          if (ann.linkedAttribute === 'designation') txt = linked.designation;
          else if (ann.linkedAttribute === 'description') txt = linked.description ?? '';
          else {
            const v = linked.params[ann.linkedAttribute];
            txt = v !== undefined ? String(v) : txt;
          }
        }
      }
      if (ann.terminalStrip && ann.terminalNumber) {
        txt = `${ann.terminalStrip}:${ann.terminalNumber}`;
      }
      prims.push(
        vText(ann.x, ann.y, txt, {
          fontSize: ann.fontSize ?? 7,
          align: 'center',
          baseline: 'middle',
          color: stroke !== theme.symbolStroke ? stroke : theme.textPrimary,
          bold: ann.kind === 'potential' || ann.kind === 'terminal',
        }),
      );
      break;
    }
    case 'dimension': {
      const x2 = ann.x2 ?? ann.x + (ann.width ?? 30);
      const y2 = ann.y2 ?? ann.y;
      prims.push(
        vLine(ann.x, ann.y, x2, y2, { stroke, strokeWidth: sw * 0.85 }),
        vLine(ann.x, ann.y - 4, ann.x, ann.y + 4, { stroke, strokeWidth: sw * 0.85 }),
        vLine(x2, y2 - 4, x2, y2 + 4, { stroke, strokeWidth: sw * 0.85 }),
        vText((ann.x + x2) / 2, (ann.y + y2) / 2 - 2, ann.text ?? `${Math.hypot(x2 - ann.x, y2 - ann.y).toFixed(0)} mm`, {
          fontSize: ann.fontSize ?? 5.8,
          align: 'center',
          baseline: 'bottom',
          color: theme.textSecondary,
        }),
      );
      break;
    }
    case 'junction':
      prims.push(vCircle(ann.x, ann.y, ann.r ?? 2.2, { stroke, fill: ann.fill ?? stroke, strokeWidth: sw }));
      break;
    default:
      break;
  }
  return prims;
}

// ============================================================================
// High-Level Page Renderers (Canvas2D & Standalone SVG)
// ============================================================================

export function renderPageToCanvas(
  ctx: Canvas2DContextLike,
  page: CircuitPage,
  snapshot?: SimulationSnapshot,
  options: PageRenderOptions = {},
): void {
  const { primitives, width, height, theme } = buildPagePrimitives(page, snapshot, options);
  const bg = options.background ?? theme.paperBackground;

  if (options.drawBackground !== false) {
    ctx.fillStyle = bg;
    ctx.fillRect?.(0, 0, width * (options.scale ?? 1), height * (options.scale ?? 1));
  }

  drawPrimitivesToCanvas(ctx, primitives, {
    ...options,
    theme,
  });
}

export function renderPageToSvg(
  page: CircuitPage,
  snapshot?: SimulationSnapshot,
  options: PageRenderOptions = {},
): string {
  const { primitives, width, height, theme } = buildPagePrimitives(page, snapshot, options);
  return renderPrimitivesToSvg(primitives, {
    width,
    height,
    theme,
    background: options.background ?? theme.paperBackground,
    includeXmlDeclaration: true,
  });
}

// Re-export clamp guard to keep utility exports clean
export const _rendererClampRef = clamp;
