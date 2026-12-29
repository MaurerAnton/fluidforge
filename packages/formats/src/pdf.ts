// SPDX-License-Identifier: AGPL-3.0-only
// Pure-TypeScript multi-page vector PDF 1.4 generator for FluidForge schematics.

import type { CircuitPage, FluidForgeProject, SimulationSnapshot, VectorPrimitive } from '../../core/src/types.ts';
import { buildPagePrimitives, LIGHT_THEME } from '../../symbols/src/index.ts';

const MM_TO_PT = 72 / 25.4;

function parseCssColorToRgb01(color: string | undefined, fallback: [number, number, number]): [number, number, number] {
  if (!color || color === 'none' || color === 'transparent') return fallback;
  const hex = color.trim();
  if (hex.startsWith('#')) {
    if (hex.length === 4) {
      const r = parseInt(hex[1]! + hex[1]!, 16) / 255;
      const g = parseInt(hex[2]! + hex[2]!, 16) / 255;
      const b = parseInt(hex[3]! + hex[3]!, 16) / 255;
      return [r, g, b];
    }
    if (hex.length >= 7) {
      const r = parseInt(hex.slice(1, 3), 16) / 255;
      const g = parseInt(hex.slice(3, 5), 16) / 255;
      const b = parseInt(hex.slice(5, 7), 16) / 255;
      return [r, g, b];
    }
  }
  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(hex);
  if (rgbMatch) {
    return [
      Math.min(1, Number(rgbMatch[1]) / 255),
      Math.min(1, Number(rgbMatch[2]) / 255),
      Math.min(1, Number(rgbMatch[3]) / 255),
    ];
  }
  return fallback;
}

function pdfNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Number(n.toFixed(3)).toString();
}

function escapePdfText(text: string): string {
  // Strip non-Latin1 safely or replace common engineering symbols with PDF-safe ASCII equivalents
  const ascii = text
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/Ω/g, 'Ohm')
    .replace(/µ/g, 'u')
    .replace(/°/g, ' deg')
    .replace(/↑/g, '^')
    .replace(/↓/g, 'v')
    .replace(/—/g, '-')
    .replace(/–/g, '-')
    .replace(/[^\x20-\x7e]/g, '?');
  return ascii.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildContentStream(primitives: VectorPrimitive[], pageHeightMm: number): string {
  const ops: string[] = [];
  const toX = (xMm: number): number => xMm * MM_TO_PT;
  const toY = (yMm: number): number => (pageHeightMm - yMm) * MM_TO_PT;

  ops.push('1 J 1 j'); // round line caps & joins

  for (const p of primitives) {
    switch (p.kind) {
      case 'line': {
        const [r, g, b] = parseCssColorToRgb01(p.stroke, [0.07, 0.09, 0.15]);
        ops.push(`${pdfNum(r)} ${pdfNum(g)} ${pdfNum(b)} RG`);
        ops.push(`${pdfNum((p.strokeWidth ?? 0.35) * MM_TO_PT)} w`);
        if (p.dash && p.dash.length > 0) {
          ops.push(`[${p.dash.map((d) => pdfNum(d * MM_TO_PT)).join(' ')}] 0 d`);
        } else {
          ops.push('[] 0 d');
        }
        ops.push(`${pdfNum(toX(p.x1))} ${pdfNum(toY(p.y1))} m ${pdfNum(toX(p.x2))} ${pdfNum(toY(p.y2))} l S`);
        break;
      }
      case 'polyline': {
        if (p.points.length < 2) break;
        const hasFill = Boolean(p.fill && p.fill !== 'none' && p.fill !== 'transparent');
        const hasStroke = p.stroke !== 'none' && p.stroke !== 'transparent';
        if (hasStroke) {
          const [r, g, b] = parseCssColorToRgb01(p.stroke, [0.07, 0.09, 0.15]);
          ops.push(`${pdfNum(r)} ${pdfNum(g)} ${pdfNum(b)} RG`);
          ops.push(`${pdfNum((p.strokeWidth ?? 0.35) * MM_TO_PT)} w`);
        }
        if (hasFill) {
          const [fr, fg, fb] = parseCssColorToRgb01(p.fill, [1, 1, 1]);
          ops.push(`${pdfNum(fr)} ${pdfNum(fg)} ${pdfNum(fb)} rg`);
        }
        if (p.dash && p.dash.length > 0) {
          ops.push(`[${p.dash.map((d) => pdfNum(d * MM_TO_PT)).join(' ')}] 0 d`);
        } else {
          ops.push('[] 0 d');
        }
        const first = p.points[0]!;
        let path = `${pdfNum(toX(first.x))} ${pdfNum(toY(first.y))} m`;
        for (let i = 1; i < p.points.length; i++) {
          const pt = p.points[i]!;
          path += ` ${pdfNum(toX(pt.x))} ${pdfNum(toY(pt.y))} l`;
        }
        if (p.closed) path += ' h';
        const paintOp = hasFill && hasStroke ? 'B' : hasFill ? 'f' : 'S';
        ops.push(`${path} ${paintOp}`);
        break;
      }
      case 'rect': {
        const hasFill = Boolean(p.fill && p.fill !== 'none' && p.fill !== 'transparent');
        const hasStroke = p.stroke !== 'none' && p.stroke !== 'transparent';
        if (hasStroke) {
          const [r, g, b] = parseCssColorToRgb01(p.stroke, [0.07, 0.09, 0.15]);
          ops.push(`${pdfNum(r)} ${pdfNum(g)} ${pdfNum(b)} RG`);
          ops.push(`${pdfNum((p.strokeWidth ?? 0.35) * MM_TO_PT)} w`);
        }
        if (hasFill) {
          const [fr, fg, fb] = parseCssColorToRgb01(p.fill, [1, 1, 1]);
          ops.push(`${pdfNum(fr)} ${pdfNum(fg)} ${pdfNum(fb)} rg`);
        }
        if (p.dash && p.dash.length > 0) {
          ops.push(`[${p.dash.map((d) => pdfNum(d * MM_TO_PT)).join(' ')}] 0 d`);
        } else {
          ops.push('[] 0 d');
        }
        const x = toX(p.x);
        const y = toY(p.y + p.height);
        const w = p.width * MM_TO_PT;
        const h = p.height * MM_TO_PT;
        const paintOp = hasFill && hasStroke ? 'B' : hasFill ? 'f' : 'S';
        ops.push(`${pdfNum(x)} ${pdfNum(y)} ${pdfNum(w)} ${pdfNum(h)} re ${paintOp}`);
        break;
      }
      case 'circle': {
        const hasFill = Boolean(p.fill && p.fill !== 'none' && p.fill !== 'transparent');
        const hasStroke = p.stroke !== 'none' && p.stroke !== 'transparent';
        if (hasStroke) {
          const [r, g, b] = parseCssColorToRgb01(p.stroke, [0.07, 0.09, 0.15]);
          ops.push(`${pdfNum(r)} ${pdfNum(g)} ${pdfNum(b)} RG`);
          ops.push(`${pdfNum((p.strokeWidth ?? 0.35) * MM_TO_PT)} w`);
        }
        if (hasFill) {
          const [fr, fg, fb] = parseCssColorToRgb01(p.fill, [1, 1, 1]);
          ops.push(`${pdfNum(fr)} ${pdfNum(fg)} ${pdfNum(fb)} rg`);
        }
        ops.push('[] 0 d');
        const cx = toX(p.cx);
        const cy = toY(p.cy);
        const r = p.r * MM_TO_PT;
        const k = r * 0.5522847498;
        const paintOp = hasFill && hasStroke ? 'B' : hasFill ? 'f' : 'S';
        ops.push(
          `${pdfNum(cx + r)} ${pdfNum(cy)} m ` +
            `${pdfNum(cx + r)} ${pdfNum(cy + k)} ${pdfNum(cx + k)} ${pdfNum(cy + r)} ${pdfNum(cx)} ${pdfNum(cy + r)} c ` +
            `${pdfNum(cx - k)} ${pdfNum(cy + r)} ${pdfNum(cx - r)} ${pdfNum(cy + k)} ${pdfNum(cx - r)} ${pdfNum(cy)} c ` +
            `${pdfNum(cx - r)} ${pdfNum(cy - k)} ${pdfNum(cx - k)} ${pdfNum(cy - r)} ${pdfNum(cx)} ${pdfNum(cy - r)} c ` +
            `${pdfNum(cx + k)} ${pdfNum(cy - r)} ${pdfNum(cx + r)} ${pdfNum(cy - k)} ${pdfNum(cx + r)} ${pdfNum(cy)} c ` +
            `${paintOp}`
        );
        break;
      }
      case 'arc': {
        const [r, g, b] = parseCssColorToRgb01(p.stroke, [0.07, 0.09, 0.15]);
        ops.push(`${pdfNum(r)} ${pdfNum(g)} ${pdfNum(b)} RG`);
        ops.push(`${pdfNum((p.strokeWidth ?? 0.35) * MM_TO_PT)} w [] 0 d`);
        const segs = 16;
        const delta = p.endAngle - p.startAngle;
        let path = '';
        for (let s = 0; s <= segs; s++) {
          const a = p.startAngle + (delta * s) / segs;
          const x = toX(p.cx + p.r * Math.cos(a));
          const y = toY(p.cy + p.r * Math.sin(a));
          path += (s === 0 ? `${pdfNum(x)} ${pdfNum(y)} m` : ` ${pdfNum(x)} ${pdfNum(y)} l`);
        }
        ops.push(`${path} S`);
        break;
      }
      case 'text': {
        const [r, g, b] = parseCssColorToRgb01(p.color, [0.07, 0.09, 0.15]);
        const fontSizePt = Math.max(3, (p.fontSize ?? 3) * MM_TO_PT);
        const fontKey = p.bold ? '/F2' : '/F1';
        const escaped = escapePdfText(p.text);
        const approxWidthPt = escaped.length * fontSizePt * 0.52;
        let tx = toX(p.x);
        if (p.align === 'center') tx -= approxWidthPt / 2;
        else if (p.align === 'right') tx -= approxWidthPt;
        let ty = toY(p.y);
        if (p.baseline === 'top') ty -= fontSizePt * 0.85;
        else if (p.baseline === 'middle') ty -= fontSizePt * 0.32;
        ops.push(`${pdfNum(r)} ${pdfNum(g)} ${pdfNum(b)} rg BT ${fontKey} ${pdfNum(fontSizePt)} Tf ${pdfNum(tx)} ${pdfNum(ty)} Td (${escaped}) Tj ET`);
        break;
      }
    }
  }
  return ops.join('\n') + '\n';
}

/** Exports one or more schematic pages into a standalone binary PDF 1.4 document. */
export function exportProjectToPdf(project: FluidForgeProject, snapshot?: SimulationSnapshot): Uint8Array {
  return exportPagesToPdf(project.pages, snapshot, project.name);
}

export function exportPagesToPdf(pages: CircuitPage[], snapshot?: SimulationSnapshot, title = 'FluidForge Schematic'): Uint8Array {
  const objects: string[] = [];
  const addObj = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  // Reserve obj 1 (Catalog), obj 2 (Pages), obj 3 (Helvetica), obj 4 (Helvetica-Bold)
  addObj(''); // 1 placeholder
  addObj(''); // 2 placeholder
  addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); // 3
  addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'); // 4

  const pageIds: number[] = [];
  for (const page of pages) {
    const wMm = page.drawingFrame.widthMm || 297;
    const hMm = page.drawingFrame.heightMm || 210;
    const wPt = wMm * MM_TO_PT;
    const hPt = hMm * MM_TO_PT;
    const { primitives } = buildPagePrimitives(page, snapshot, {
      theme: LIGHT_THEME,
      showGrid: false,
      showPorts: false,
      showValues: Boolean(snapshot),
    });
    const stream = buildContentStream(primitives, hMm);
    const streamBytes = new TextEncoder().encode(stream);
    const contentId = addObj(`<< /Length ${streamBytes.byteLength} >>\nstream\n${stream}endstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pdfNum(wPt)} ${pdfNum(hPt)}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  const infoId = addObj(`<< /Title (${escapePdfText(title)}) /Creator (FluidForge AGPL-3.0-only) /Producer (FluidForge Vector PDF Engine) >>`);
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  // Assemble PDF with exact byte-offset xref table
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const pushStr = (s: string): number => {
    const b = encoder.encode(s);
    chunks.push(b);
    return b.byteLength;
  };

  let offset = pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(offset);
    offset += pushStr(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`);
  }

  const xrefOffset = offset;
  pushStr(`xref\n0 ${objects.length + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i <= objects.length; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const totalLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const ch of chunks) {
    out.set(ch, pos);
    pos += ch.byteLength;
  }
  return out;
}
