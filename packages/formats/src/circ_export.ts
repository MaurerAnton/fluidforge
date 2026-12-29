// SPDX-License-Identifier: AGPL-3.0-only
// Clean-room FluidSIM .circ (fluidtools8 gzipped XML) exporter.

import type { CircuitPage, ComponentInstance, FluidForgeProject } from '../../core/src/types.ts';
import { getComponentPorts, getComponentSpec } from '../../core/src/index.ts';
import { buildComponentPrimitives, LIGHT_THEME } from '../../symbols/src/index.ts';
import { encodeGzipUtf8, encodeHexLittleEndianDoubles } from './gzip.ts';
import { serializeXml, type XmlNode } from './xml.ts';

function mapComponentToObjectRef(comp: ComponentInstance): string {
  const spec = getComponentSpec(comp.typeId);
  if (spec?.fluidSimObjectRefs && spec.fluidSimObjectRefs.length > 0) {
    return spec.fluidSimObjectRefs[0]!;
  }
  return `FluidForge.${comp.typeId}`;
}

function buildSymbolXml(comp: ComponentInstance, symId: string, scale: number): XmlNode {
  const prims = buildComponentPrimitives(comp, undefined, LIGHT_THEME);
  const w = comp.width * scale;
  const h = comp.height * scale;
  const ports = getComponentPorts(comp);

  const layerChildren: XmlNode[] = [];
  for (const p of prims) {
    if (p.kind === 'line') {
      layerChildren.push({
        tag: 'line',
        attrs: {},
        children: [],
        text: encodeHexLittleEndianDoubles([p.x1 * scale, p.x2 * scale, p.y1 * scale, p.y2 * scale]),
      });
    } else if (p.kind === 'rect') {
      layerChildren.push({
        tag: 'rect',
        attrs: {
          x1: String(p.x * scale),
          y1: String(p.y * scale),
          width: String(p.width * scale),
          height: String(p.height * scale),
        },
        children: [],
        text: '',
      });
    } else if (p.kind === 'circle') {
      layerChildren.push({
        tag: 'circle',
        attrs: {
          cx: String(p.cx * scale),
          cy: String(p.cy * scale),
          r: String(p.r * scale),
        },
        children: [],
        text: '',
      });
    } else if (p.kind === 'polyline' && p.points.length >= 2) {
      const coords: number[] = [];
      for (const pt of p.points) {
        coords.push(pt.x * scale, pt.y * scale);
      }
      layerChildren.push({
        tag: 'polyline',
        attrs: { count: String(p.points.length), closed: String(Boolean(p.closed)) },
        children: [],
        text: encodeHexLittleEndianDoubles(coords),
      });
    }
  }

  for (const pt of ports) {
    layerChildren.push({
      tag: 'connector',
      attrs: {
        type: pt.type,
        ident: pt.id,
        designation: pt.designation,
        cx: String(pt.x * scale),
        cy: String(pt.y * scale),
        r: '5',
      },
      children: [],
      text: '',
    });
  }

  return {
    tag: 'symbol',
    attrs: { ident: symId, width: String(w), height: String(h) },
    children: [
      {
        tag: 'symbol-layer',
        attrs: { ident: 'StaticLayer', 'ref-x': '0', 'ref-y': '0', 'scale-x': '1', 'scale-y': '1', visible: 'true' },
        children: layerChildren,
        text: '',
      },
    ],
    text: '',
  };
}

/** Serializes a single CircuitPage to fluidtools8 XML string. */
export function exportPageToCircXml(page: CircuitPage, coordScale = 2): string {
  const symbolNodes: XmlNode[] = [];
  const objNodes: XmlNode[] = [];

  for (let i = 0; i < page.components.length; i++) {
    const comp = page.components[i]!;
    const symId = `sym${i + 1}`;
    symbolNodes.push(buildSymbolXml(comp, symId, coordScale));

    const compChildren: XmlNode[] = [];
    for (const [k, v] of Object.entries(comp.params)) {
      compChildren.push({
        tag: 'const',
        attrs: { ident: k, value: String(v) },
        children: [],
        text: '',
      });
    }
    if (comp.cylinderConfig) {
      compChildren.push(
        { tag: 'const', attrs: { ident: 'd_piston', value: String(comp.cylinderConfig.boreMm), unit: 'mm' }, children: [], text: '' },
        { tag: 'const', attrs: { ident: 'd_rod', value: String(comp.cylinderConfig.rodMm), unit: 'mm' }, children: [], text: '' },
        { tag: 'const', attrs: { ident: 'stroke', value: String(comp.cylinderConfig.strokeMm), unit: 'mm' }, children: [], text: '' }
      );
    }
    if (comp.valveConfig) {
      compChildren.push(
        { tag: 'const', attrs: { ident: 'qNN', value: String(comp.valveConfig.nominalFlowLMin), unit: 'l/min' }, children: [], text: '' },
        { tag: 'const', attrs: { ident: 'numPos', value: String(comp.valveConfig.positions) }, children: [], text: '' }
      );
    }

    compChildren.push({
      tag: 'dki-data',
      attrs: {},
      children: [
        { tag: 'designation', attrs: { value: comp.designation }, children: [], text: '' },
        { tag: 'description', attrs: { value: comp.description ?? '' }, children: [], text: '' },
      ],
      text: '',
    });

    const ports = getComponentPorts(comp);
    for (const pt of ports) {
      const conChildren: XmlNode[] = [];
      if (comp.links?.targetLabel || comp.links?.targetComponentId) {
        conChildren.push({
          tag: 'link-props',
          attrs: {
            ...(comp.links.targetLabel ? { target: comp.links.targetLabel } : {}),
            ...(comp.links.targetComponentId ? { 'comp-ref': comp.links.targetComponentId } : {}),
          },
          children: [],
          text: '',
        });
      }
      compChildren.push({
        tag: 'connector',
        attrs: { ident: pt.id, 'con-ref': `StaticLayer.${pt.id}` },
        children: conChildren,
        text: '',
      });
    }

    objNodes.push({
      tag: 'component',
      attrs: {
        ident: comp.id,
        x1: String(comp.x * coordScale),
        y1: String(comp.y * coordScale),
        width: String(comp.width * coordScale),
        height: String(comp.height * coordScale),
        'object-ref': mapComponentToObjectRef(comp),
        'symbol-ref': symId,
        'layer-ref': '1',
        ...(comp.excludeFromBom ? { 'parts-list': 'false' } : {}),
      },
      children: compChildren,
      text: '',
    });
  }

  for (const w of page.wires) {
    objNodes.push({
      tag: 'connect',
      attrs: {
        ident: w.id,
        con1: `${w.from.componentId}.${w.from.portId}`,
        con2: `${w.to.componentId}.${w.to.portId}`,
        points: w.waypoints.map((p) => `${p.x * coordScale},${p.y * coordScale}`).join(' '),
      },
      children: [],
      text: '',
    });
  }

  for (const ann of page.annotations) {
    if (ann.kind === 'text' || ann.kind === 'linked_text') {
      objNodes.push({
        tag: 'text-box',
        attrs: {
          ident: ann.id,
          x1: String(ann.x * coordScale),
          y1: String(ann.y * coordScale),
          width: String((ann.width ?? 16) * coordScale),
          height: String((ann.height ?? 6) * coordScale),
          'is-link': String(ann.kind === 'linked_text'),
          value: ann.text ?? '',
          'layer-ref': '1',
        },
        children: [],
        text: '',
      });
    }
  }

  const root: XmlNode = {
    tag: 'fluidtools8',
    attrs: { creator: 'FluidForge', version: '1.0.0', license: 'AGPL-3.0-only' },
    children: [
      {
        tag: 'section',
        attrs: { type: 'properties', name: page.name, 'page-number': String(page.pageNumber) },
        children: [
          {
            tag: 'drawing-size',
            attrs: {
              width: String(page.drawingFrame.widthMm),
              height: String(page.drawingFrame.heightMm),
              unit: 'mm',
              landscape: String(page.drawingFrame.orientation === 'landscape'),
            },
            children: [],
            text: '',
          },
        ],
        text: '',
      },
      { tag: 'section', attrs: { type: 'symbol-graphics' }, children: symbolNodes, text: '' },
      { tag: 'section', attrs: { type: 'failure-models' }, children: [], text: '' },
      { tag: 'section', attrs: { type: 'drawing-layers' }, children: [{ tag: 'layer', attrs: { ident: '1', name: 'Default', visible: 'true' }, children: [], text: '' }], text: '' },
      { tag: 'section', attrs: { type: 'circuit-objects' }, children: objNodes, text: '' },
    ],
    text: '',
  };

  return '<?xml version="1.0" encoding="utf-8"?>\n' + serializeXml(root) + '\n';
}

/** Exports a CircuitPage as a gzip-compressed `.circ` binary buffer. */
export async function exportPageToCircBytes(page: CircuitPage, coordScale = 2): Promise<Uint8Array> {
  return encodeGzipUtf8(exportPageToCircXml(page, coordScale));
}

/** Exports a multi-page FluidForgeProject as a gzip-compressed `.fsprj` binary buffer. */
export async function exportProjectToFsprjBytes(project: FluidForgeProject, coordScale = 2): Promise<Uint8Array> {
  const fileNodes: XmlNode[] = project.pages.map((p) => {
    const pageXml = exportPageToCircXml(p, coordScale);
    // Strip XML header when embedding inside .fsprj
    const body = pageXml.replace(/^<\?xml[^>]*\?>\s*/, '');
    return {
      tag: 'file',
      attrs: { name: `\\${p.name.replace(/[^\w.-]+/g, '_')}.circ` },
      children: [],
      text: '',
      // Inject raw child via parsed tree below
      _raw: body,
    } as XmlNode & { _raw: string };
  });

  const parts = [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<fluidtools8 creator="FluidForge" version="1.0.0" project="${project.name.replace(/"/g, '&quot;')}">`,
    '  <section type="circuits">',
  ];
  for (const fn of fileNodes as Array<XmlNode & { _raw: string }>) {
    parts.push(`    <file name="${fn.attrs.name}">`);
    parts.push(fn._raw);
    parts.push('    </file>');
  }
  parts.push('  </section>', '</fluidtools8>');
  return encodeGzipUtf8(parts.join('\n') + '\n');
}
