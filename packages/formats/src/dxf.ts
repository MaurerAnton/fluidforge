// SPDX-License-Identifier: AGPL-3.0-only
// Clean-room AutoCAD DXF (R12 / AC1009) schematic exporter and importer.

import type { CircuitPage, DrawingAnnotation, Point2D, SimulationSnapshot } from '../../core/src/types.ts';
import { buildPagePrimitives, LIGHT_THEME } from '../../symbols/src/index.ts';

function dxfNum(v: number): string {
  return Number.isFinite(v) ? Number(v.toFixed(4)).toString() : '0';
}

function dxfColorFromStroke(stroke?: string): number {
  if (!stroke) return 7; // white/black foreground
  const s = stroke.toLowerCase();
  if (s.includes('dc2626') || s.includes('b91c1c') || s.includes('ef4444')) return 1; // red
  if (s.includes('eab308') || s.includes('facc15')) return 2; // yellow
  if (s.includes('16a34a') || s.includes('22c55e')) return 3; // green
  if (s.includes('0052cc') || s.includes('1d4ed8') || s.includes('2563eb')) return 5; // blue
  if (s.includes('66a3ff') || s.includes('38bdf8')) return 4; // cyan
  if (s.includes('94a3b8') || s.includes('64748b')) return 8; // gray
  return 7;
}

/** Exports a CircuitPage as a clean AutoCAD DXF R12 ASCII file (coordinates in mm, Y-up CAD convention). */
export function exportPageToDxf(page: CircuitPage, snapshot?: SimulationSnapshot): string {
  const h = page.drawingFrame.heightMm || 210;
  const toY = (y: number): number => h - y;
  const { primitives } = buildPagePrimitives(page, snapshot, {
    theme: LIGHT_THEME,
    showGrid: false,
    showPorts: false,
    showValues: Boolean(snapshot),
  });

  const lines: string[] = [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1009',
    '9', '$INSUNITS', '70', '4', // millimeters
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'TABLES',
    '0', 'TABLE',
    '2', 'LAYER',
    '70', '2',
    '0', 'LAYER', '2', '0', '70', '0', '62', '7', '6', 'CONTINUOUS',
    '0', 'LAYER', '2', 'SCHEMATIC', '70', '0', '62', '7', '6', 'CONTINUOUS',
    '0', 'ENDTAB',
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'ENTITIES',
  ];

  const emitLine = (x1: number, y1: number, x2: number, y2: number, color: number): void => {
    lines.push(
      '0', 'LINE',
      '8', 'SCHEMATIC',
      '62', String(color),
      '10', dxfNum(x1), '20', dxfNum(toY(y1)), '30', '0',
      '11', dxfNum(x2), '21', dxfNum(toY(y2)), '31', '0'
    );
  };

  for (const p of primitives) {
    const color = dxfColorFromStroke('stroke' in p ? p.stroke : p.kind === 'text' ? p.color : undefined);
    switch (p.kind) {
      case 'line':
        emitLine(p.x1, p.y1, p.x2, p.y2, color);
        break;
      case 'rect':
        emitLine(p.x, p.y, p.x + p.width, p.y, color);
        emitLine(p.x + p.width, p.y, p.x + p.width, p.y + p.height, color);
        emitLine(p.x + p.width, p.y + p.height, p.x, p.y + p.height, color);
        emitLine(p.x, p.y + p.height, p.x, p.y, color);
        break;
      case 'polyline':
        for (let i = 0; i < p.points.length - 1; i++) {
          const a = p.points[i]!;
          const b = p.points[i + 1]!;
          emitLine(a.x, a.y, b.x, b.y, color);
        }
        if (p.closed && p.points.length >= 3) {
          const last = p.points[p.points.length - 1]!;
          const first = p.points[0]!;
          emitLine(last.x, last.y, first.x, first.y, color);
        }
        break;
      case 'circle':
        lines.push(
          '0', 'CIRCLE',
          '8', 'SCHEMATIC',
          '62', String(color),
          '10', dxfNum(p.cx), '20', dxfNum(toY(p.cy)), '30', '0',
          '40', dxfNum(p.r)
        );
        break;
      case 'arc': {
        // Flip Y angle convention into CCW CAD degrees
        const deg1 = ((-p.endAngle * 180) / Math.PI + 360) % 360;
        const deg2 = ((-p.startAngle * 180) / Math.PI + 360) % 360;
        lines.push(
          '0', 'ARC',
          '8', 'SCHEMATIC',
          '62', String(color),
          '10', dxfNum(p.cx), '20', dxfNum(toY(p.cy)), '30', '0',
          '40', dxfNum(p.r),
          '50', dxfNum(deg1),
          '51', dxfNum(deg2)
        );
        break;
      }
      case 'text':
        lines.push(
          '0', 'TEXT',
          '8', 'SCHEMATIC',
          '62', String(color),
          '10', dxfNum(p.x), '20', dxfNum(toY(p.y)), '30', '0',
          '40', dxfNum(p.fontSize ?? 3),
          '1', p.text.replace(/[\r\n]+/g, ' ')
        );
        break;
    }
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n') + '\n';
}

/** Imports DXF LINE, LWPOLYLINE, POLYLINE, CIRCLE, ARC, and TEXT entities as CAD DrawingAnnotations. */
export function importDxfAnnotations(dxfText: string, pageHeightMm = 210, layerId = 'layer-dxf'): DrawingAnnotation[] {
  const rawLines = dxfText.replace(/\r\n/g, '\n').split('\n');
  const pairs: Array<{ code: number; value: string }> = [];
  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = parseInt((rawLines[i] ?? '').trim(), 10);
    if (!Number.isNaN(code)) {
      pairs.push({ code, value: (rawLines[i + 1] ?? '').trim() });
    }
  }

  const annotations: DrawingAnnotation[] = [];
  let inEntities = false;
  let idx = 0;
  let idCounter = 1;
  const fromY = (y: number): number => pageHeightMm - y;

  while (idx < pairs.length) {
    const pair = pairs[idx]!;
    if (pair.code === 0 && pair.value === 'SECTION') {
      const next = pairs[idx + 1];
      if (next?.code === 2 && next.value === 'ENTITIES') {
        inEntities = true;
        idx += 2;
        continue;
      }
    }
    if (pair.code === 0 && pair.value === 'ENDSEC') {
      inEntities = false;
      idx++;
      continue;
    }
    if (!inEntities || pair.code !== 0) {
      idx++;
      continue;
    }

    const entityType = pair.value;
    idx++;
    const props: Array<{ code: number; value: string }> = [];
    while (idx < pairs.length && pairs[idx]!.code !== 0) {
      props.push(pairs[idx]!);
      idx++;
    }

    const getNum = (code: number, def = 0): number => {
      const p = props.find((item) => item.code === code);
      const n = p ? parseFloat(p.value) : NaN;
      return Number.isFinite(n) ? n : def;
    };
    const getStr = (code: number, def = ''): string => props.find((item) => item.code === code)?.value ?? def;

    if (entityType === 'LINE') {
      annotations.push({
        id: `dxf_${idCounter++}`,
        kind: 'line',
        layerId,
        x: getNum(10),
        y: fromY(getNum(20)),
        x2: getNum(11),
        y2: fromY(getNum(21)),
        stroke: '#111827',
        strokeWidth: 0.35,
      });
    } else if (entityType === 'CIRCLE') {
      annotations.push({
        id: `dxf_${idCounter++}`,
        kind: 'circle',
        layerId,
        x: getNum(10),
        y: fromY(getNum(20)),
        r: getNum(40, 1),
        stroke: '#111827',
        strokeWidth: 0.35,
      });
    } else if (entityType === 'TEXT' || entityType === 'MTEXT') {
      annotations.push({
        id: `dxf_${idCounter++}`,
        kind: 'text',
        layerId,
        x: getNum(10),
        y: fromY(getNum(20)),
        text: getStr(1),
        fontSize: Math.max(2, getNum(40, 3)),
        stroke: '#111827',
      });
    } else if (entityType === 'LWPOLYLINE') {
      const pts: Point2D[] = [];
      for (let p = 0; p < props.length; p++) {
        if (props[p]!.code === 10) {
          const x = parseFloat(props[p]!.value);
          const nextY = props[p + 1]?.code === 20 ? parseFloat(props[p + 1]!.value) : 0;
          if (Number.isFinite(x) && Number.isFinite(nextY)) {
            pts.push({ x, y: fromY(nextY) });
          }
        }
      }
      if (pts.length >= 2) {
        annotations.push({
          id: `dxf_${idCounter++}`,
          kind: 'polyline',
          layerId,
          x: pts[0]!.x,
          y: pts[0]!.y,
          points: pts,
          stroke: '#111827',
          strokeWidth: 0.35,
        });
      }
    }
  }

  return annotations;
}
