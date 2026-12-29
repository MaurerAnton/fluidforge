// SPDX-License-Identifier: AGPL-3.0-only
// Engineering report generators: grid zones, Bill of Materials, terminals, cables, cross-references, and TOC.

import type {
  BomEntry,
  CableEntry,
  CircuitPage,
  ComponentInstance,
  CrossReferenceEntry,
  DrawingFrame,
  FluidForgeProject,
  TerminalEntry,
} from './types.ts';
import { COMPONENT_TYPE_IDS } from './typeIds.ts';
import { getComponentSpec } from './catalog.ts';
import { getComponentPorts } from './project.ts';

const DEFAULT_WIRE_COLOR = '#1f2937';

/**
 * Computes the ISO 5457 grid zone coordinate (e.g. "C4") for a component center on a drawing frame.
 */
export function computeGridZone(
  component: Pick<ComponentInstance, 'x' | 'y' | 'width' | 'height'>,
  frame: Pick<DrawingFrame, 'widthMm' | 'heightMm' | 'rows' | 'cols'>
): string {
  const rows = Math.max(1, Math.floor(frame.rows));
  const cols = Math.max(1, Math.floor(frame.cols));
  const cx = component.x + component.width / 2;
  const cy = component.y + component.height / 2;

  const clampedX = Math.max(0, Math.min(frame.widthMm - 0.001, cx));
  const clampedY = Math.max(0, Math.min(frame.heightMm - 0.001, cy));

  const colIndex = Math.max(0, Math.min(cols - 1, Math.floor((clampedX / frame.widthMm) * cols)));
  const rowIndex = Math.max(0, Math.min(rows - 1, Math.floor((clampedY / frame.heightMm) * rows)));

  const rowLabel = String.fromCharCode(65 + (rowIndex % 26));
  return `${rowLabel}${colIndex + 1}`;
}

/**
 * Generates the Bill of Materials (BOM) across all pages of the project,
 * excluding components with `excludeFromBom = true`.
 */
export function generateBom(project: FluidForgeProject): BomEntry[] {
  const entries: BomEntry[] = [];
  let position = 0;

  for (const page of project.pages) {
    for (const comp of page.components) {
      if (comp.excludeFromBom) continue;
      const spec = getComponentSpec(comp.typeId);
      position += 1;
      entries.push({
        position,
        designation: comp.designation,
        typeId: comp.typeId,
        name: spec?.name ?? comp.typeId,
        domain: spec?.domain ?? 'annotation',
        category: spec?.category ?? 'unknown',
        standardRef: spec?.standardRef ?? '',
        quantity: 1,
        description: comp.description ?? spec?.description ?? '',
        gridZone: computeGridZone(comp, page.drawingFrame),
        pageNumber: page.pageNumber,
      });
    }
  }

  return entries;
}

/**
 * Generates a wiring terminal list from electrical wires explicitly assigned to a terminal strip.
 */
export function generateTerminalList(project: FluidForgeProject): TerminalEntry[] {
  const entries: TerminalEntry[] = [];

  for (const page of project.pages) {
    const compMap = new Map<string, ComponentInstance>();
    for (const c of page.components) {
      compMap.set(c.id, c);
    }

    // Index terminal annotations by component/port or strip+number.
    const terminalMeta = new Map<string, { strip: string; number: string }>();
    for (const ann of page.annotations) {
      if (ann.kind === 'terminal' && ann.terminalStrip && ann.terminalNumber) {
        const key = ann.linkedComponentId ? `${ann.linkedComponentId}` : `${ann.terminalStrip}:${ann.terminalNumber}`;
        terminalMeta.set(key, { strip: ann.terminalStrip, number: ann.terminalNumber });
      }
    }

    for (const wire of page.wires) {
      if (!wire.cableId) continue;
      const fromComp = compMap.get(wire.from.componentId);
      const toComp = compMap.get(wire.to.componentId);
      if (!fromComp || !toComp) continue;

      const fromPort = getComponentPorts(fromComp).find((p) => p.id === wire.from.portId);
      const toPort = getComponentPorts(toComp).find((p) => p.id === wire.to.portId);

      let strip = 'X1';
      let terminal = '1';
      const meta = terminalMeta.get(wire.id) ?? terminalMeta.get(wire.to.componentId) ?? terminalMeta.get(wire.from.componentId);
      if (meta) {
        strip = meta.strip;
        terminal = meta.number;
      } else if (wire.label && wire.label.includes(':')) {
        const [s, t] = wire.label.split(':');
        if (s && t) {
          strip = s.trim();
          terminal = t.trim();
        }
      } else {
        const hash = Math.abs(wire.id.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7));
        terminal = String((hash % 90) + 1);
      }

      entries.push({
        strip,
        terminal,
        fromDesignation: fromComp.designation,
        fromPort: fromPort?.designation ?? wire.from.portId,
        toDesignation: toComp.designation,
        toPort: toPort?.designation ?? wire.to.portId,
        wireLabel: wire.label ?? `W-${wire.id}`,
        wireColor: wire.wireColor ?? DEFAULT_WIRE_COLOR,
        crossSectionMm2: `${(wire.crossSectionMm2 ?? 0.75).toFixed(2)} mm2`,
        pageNumber: page.pageNumber,
      });
    }
  }

  return entries;
}

function extractCablePrefix(cableId: string): string {
  const trimmed = cableId.trim();
  const idx = trimmed.lastIndexOf('-');
  if (idx > 0) {
    return trimmed.slice(0, idx);
  }
  return trimmed;
}

/**
 * Generates a grouped cable list from all electrical/signal wires with a `cableId`.
 */
export function generateCableList(project: FluidForgeProject): CableEntry[] {
  const groups = new Map<
    string,
    {
      froms: Set<string>;
      tos: Set<string>;
      wires: Array<{
        wireId: string;
        label: string;
        color: string;
        crossSectionMm2: number;
      }>;
    }
  >();

  for (const page of project.pages) {
    const compMap = new Map<string, ComponentInstance>();
    for (const c of page.components) compMap.set(c.id, c);

    for (const wire of page.wires) {
      if (!wire.cableId) continue;
      const group = groups.get(wire.cableId) ?? {
        froms: new Set<string>(),
        tos: new Set<string>(),
        wires: [],
      };

      const fromComp = compMap.get(wire.from.componentId);
      const toComp = compMap.get(wire.to.componentId);
      group.froms.add(fromComp?.designation ?? wire.from.componentId);
      group.tos.add(toComp?.designation ?? wire.to.componentId);
      group.wires.push({
        wireId: wire.id,
        label: wire.label ?? wire.id,
        color: wire.wireColor ?? DEFAULT_WIRE_COLOR,
        crossSectionMm2: wire.crossSectionMm2 ?? 0.75,
      });

      groups.set(wire.cableId, group);
    }
  }

  const result: CableEntry[] = [];
  for (const [cableId, group] of groups.entries()) {
    const prefix = extractCablePrefix(cableId);
    const cores = group.wires.map((w, idx) => ({
      label: w.label || `${prefix}.${idx + 1}`,
      color: w.color,
      crossSectionMm2: `${w.crossSectionMm2.toFixed(2)} mm2`,
    }));
    result.push({
      cableId,
      wireCount: cores.length,
      from: Array.from(group.froms).join(', '),
      to: Array.from(group.tos).join(', '),
      cores,
    });
  }

  result.sort((a, b) => a.cableId.localeCompare(b.cableId));
  return result;
}

/**
 * Generates cross-reference records linking master coils/relays/switches to slave contacts,
 * solenoid coils, and proximity sensors across the project.
 */
export function generateCrossReferences(project: FluidForgeProject): CrossReferenceEntry[] {
  const entries: CrossReferenceEntry[] = [];

  const compById = new Map<
    string,
    { comp: ComponentInstance; page: CircuitPage }
  >();
  const compsByDesignation = new Map<
    string,
    Array<{ comp: ComponentInstance; page: CircuitPage }>
  >();

  for (const page of project.pages) {
    for (const comp of page.components) {
      compById.set(comp.id, { comp, page });
      const list = compsByDesignation.get(comp.designation) ?? [];
      list.push({ comp, page });
      compsByDesignation.set(comp.designation, list);
    }
  }

  const contactKindForType = (typeId: string): CrossReferenceEntry['contactKind'] => {
    switch (typeId) {
      case COMPONENT_TYPE_IDS.ELEC_CONTACT_NO:
        return 'NO';
      case COMPONENT_TYPE_IDS.ELEC_CONTACT_NC:
        return 'NC';
      case COMPONENT_TYPE_IDS.ELEC_CONTACT_CO:
        return 'CO';
      case COMPONENT_TYPE_IDS.ELEC_SOLENOID:
      case COMPONENT_TYPE_IDS.ELEC_SOLENOID_PROP:
        return 'SOLENOID';
      case COMPONENT_TYPE_IDS.ELEC_PROX_MAG:
        return 'SENSOR';
      default:
        return 'LINK';
    }
  };

  for (const page of project.pages) {
    for (const slave of page.components) {
      const links = slave.links;
      if (!links) continue;

      const targetValveId = links.targetValveId;
      const masterId = links.masterId ?? links.targetComponentId;
      const targetLabel = links.targetLabel ?? links.cylinderId;
      const subGrafcet = links.subGrafcet;

      const slaveKind = contactKindForType(slave.typeId);
      const slaveZone = computeGridZone(slave, page.drawingFrame);

      const emitPair = (
        master: ComponentInstance,
        masterPage: CircuitPage,
        kind: CrossReferenceEntry['contactKind']
      ): void => {
        entries.push({
          masterId: master.id,
          masterDesignation: master.designation,
          masterZone: computeGridZone(master, masterPage.drawingFrame),
          slaveId: slave.id,
          slaveDesignation: slave.designation,
          slaveType: slave.typeId,
          contactKind: kind,
          slaveZone,
          pageNumber: page.pageNumber,
        });
      };

      if (targetValveId && compById.has(targetValveId)) {
        const found = compById.get(targetValveId)!;
        const kind = slave.typeId === COMPONENT_TYPE_IDS.ELEC_SOLENOID || slave.typeId === COMPONENT_TYPE_IDS.ELEC_SOLENOID_PROP
          ? 'SOLENOID'
          : slaveKind;
        emitPair(found.comp, found.page, kind);
      } else if (masterId && compById.has(masterId)) {
        const found = compById.get(masterId)!;
        emitPair(found.comp, found.page, slaveKind);
      } else if (targetLabel && compsByDesignation.has(targetLabel)) {
        const targets = compsByDesignation.get(targetLabel)!;
        const kind = slave.typeId === COMPONENT_TYPE_IDS.ELEC_PROX_MAG ? 'SENSOR' : slaveKind;
        for (const t of targets) {
          if (t.comp.id === slave.id) continue;
          emitPair(t.comp, t.page, kind);
        }
      } else if (subGrafcet && compsByDesignation.has(subGrafcet)) {
        for (const target of compsByDesignation.get(subGrafcet)!) {
          emitPair(target.comp, target.page, 'LINK');
        }
      }
    }
  }

  return entries;
}

export interface TocPageEntry {
  pageId: string;
  pageNumber: number;
  name: string;
  title: string;
  documentNumber: string;
  componentCount: number;
  wireCount: number;
  annotationCount: number;
}

export interface ReportTableOfContents {
  projectName: string;
  documentNumber: string;
  pages: TocPageEntry[];
}

/**
 * Generates a document table of contents summarizing every page in the project.
 */
export function generateTableOfContents(project: FluidForgeProject): ReportTableOfContents {
  const sortedPages = [...project.pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const firstDocNumber = sortedPages[0]?.drawingFrame.titleBlock.documentNumber ?? 'FF-001';

  return {
    projectName: project.name,
    documentNumber: firstDocNumber,
    pages: sortedPages.map((page) => ({
      pageId: page.id,
      pageNumber: page.pageNumber,
      name: page.name,
      title: page.drawingFrame.titleBlock.title,
      documentNumber: page.drawingFrame.titleBlock.documentNumber,
      componentCount: page.components.length,
      wireCount: page.wires.length,
      annotationCount: page.annotations.length,
    })),
  };
}
