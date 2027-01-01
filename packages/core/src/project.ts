// SPDX-License-Identifier: AGPL-3.0-only
// Project factory, coordinate transforms, orthogonal wire routing wrappers, and JSON persistence.

import type {
  CircuitPage,
  ComponentInstance,
  Domain,
  DrawingFrame,
  FluidForgeProject,
  GrafcetSettings,
  PaperFormat,
  Point2D,
  PortSpec,
  Rect2D,
  SimulationSettings,
  WireConnection,
  WireEndpoint,
} from './types.ts';
import { getComponentSpec } from './catalog.ts';
import {
  computeWirePolylineWithResolver,
  findWireIntersectionsWithResolver,
  routeOrthogonalWire,
  type WireIntersection,
} from './router.ts';

/** Standard ISO 5457 / ISO 216 drawing paper dimensions in millimeters. */
export const PAPER_DIMENSIONS: Record<Exclude<PaperFormat, 'custom'>, Record<'landscape' | 'portrait', { widthMm: number; heightMm: number }>> = {
  A4: {
    landscape: { widthMm: 297, heightMm: 210 },
    portrait: { widthMm: 210, heightMm: 297 },
  },
  A3: {
    landscape: { widthMm: 420, heightMm: 297 },
    portrait: { widthMm: 297, heightMm: 420 },
  },
  A2: {
    landscape: { widthMm: 594, heightMm: 420 },
    portrait: { widthMm: 420, heightMm: 594 },
  },
  A1: {
    landscape: { widthMm: 841, heightMm: 594 },
    portrait: { widthMm: 594, heightMm: 841 },
  },
  A0: {
    landscape: { widthMm: 1189, heightMm: 841 },
    portrait: { widthMm: 841, heightMm: 1189 },
  },
};

const DOMAIN_CODE_MAP: Record<Domain, string> = {
  pneumatic: 'P',
  hydraulic: 'H',
  electric: 'E',
  digital: 'D',
  grafcet: 'G',
  plc: 'C',
  mechanical: 'M',
  annotation: 'A',
};

function generateId(prefix: string): string {
  const uuid =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${uuid}`;
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function createDefaultDrawingFrame(overrides?: Partial<DrawingFrame>): DrawingFrame {
  const format: PaperFormat = overrides?.format ?? 'A3';
  const orientation: 'landscape' | 'portrait' = overrides?.orientation ?? 'landscape';
  const dims = format === 'custom' ? undefined : PAPER_DIMENSIONS[format][orientation];
  const widthMm = overrides?.widthMm ?? dims?.widthMm ?? 420;
  const heightMm = overrides?.heightMm ?? dims?.heightMm ?? 297;

  return {
    format,
    orientation,
    widthMm,
    heightMm,
    showBorder: overrides?.showBorder ?? true,
    showGridDividers: overrides?.showGridDividers ?? true,
    rows: overrides?.rows ?? 8,
    cols: overrides?.cols ?? 12,
    showTitleBlock: overrides?.showTitleBlock ?? true,
    titleBlock: {
      title: overrides?.titleBlock?.title ?? 'FluidForge Circuit Diagram',
      subtitle: overrides?.titleBlock?.subtitle ?? '',
      author: overrides?.titleBlock?.author ?? '',
      company: overrides?.titleBlock?.company ?? 'FluidForge',
      documentNumber: overrides?.titleBlock?.documentNumber ?? 'FF-001',
      revision: overrides?.titleBlock?.revision ?? 'A',
      date: overrides?.titleBlock?.date ?? todayIsoDate(),
      standard: overrides?.titleBlock?.standard ?? 'ISO 1219 / IEC 81346',
    },
  };
}

export function createDefaultSimulationSettings(overrides?: Partial<SimulationSettings>): SimulationSettings {
  return {
    timeStepS: overrides?.timeStepS ?? 0.002,
    slowMotionFactor: overrides?.slowMotionFactor ?? 1,
    ambientPressureBar: overrides?.ambientPressureBar ?? 1.01325,
    ambientTempC: overrides?.ambientTempC ?? 20,
    fluidType: overrides?.fluidType ?? 'air',
    fluidBulkModulusMPa: overrides?.fluidBulkModulusMPa ?? 1400,
    fluidViscosityCSt: overrides?.fluidViscosityCSt ?? 32,
    fluidDensityKgM3: overrides?.fluidDensityKgM3 ?? 875,
    gravityMS2: overrides?.gravityMS2 ?? 9.80665,
    enableFaults: overrides?.enableFaults ?? true,
  };
}

export function createDefaultGrafcetSettings(overrides?: Partial<GrafcetSettings>): GrafcetSettings {
  return {
    mode: overrides?.mode ?? 'control',
    pauseOnMonitorFailure: overrides?.pauseOnMonitorFailure ?? true,
  };
}

export function createEmptyPage(overrides?: { id?: string; name?: string; pageNumber?: number }): CircuitPage {
  return {
    id: overrides?.id ?? generateId('page'),
    name: overrides?.name ?? 'Page 1',
    pageNumber: overrides?.pageNumber ?? 1,
    drawingFrame: createDefaultDrawingFrame(),
    layers: [
      { id: 'layer-default', name: 'Default', visible: true, locked: false, color: '#1f2937' },
      { id: 'layer-fluid', name: 'Fluid Power', visible: true, locked: false, color: '#0369a1' },
      { id: 'layer-electric', name: 'Electrical', visible: true, locked: false, color: '#b45309' },
      { id: 'layer-annotation', name: 'Annotations', visible: true, locked: false, color: '#4b5563' },
    ],
    components: [],
    wires: [],
    annotations: [],
    plcPrograms: [],
    faults: [],
  };
}

/**
 * Ensures the drawing frame is large enough to contain all page components and annotations
 * with comfortable ISO border margins and title-block clearance. Picks the smallest standard
 * ISO paper format (A4..A0 landscape) that fits, or expands a custom frame when larger than A0.
 */
export function fitDrawingFrameToContent(page: CircuitPage, minFormat: PaperFormat = 'A3'): DrawingFrame {
  let maxX = 0;
  let maxY = 0;
  let hasContent = false;
  for (const c of page.components) {
    hasContent = true;
    maxX = Math.max(maxX, c.x + c.width);
    maxY = Math.max(maxY, c.y + c.height);
  }
  for (const a of page.annotations) {
    hasContent = true;
    maxX = Math.max(maxX, a.x + (a.width ?? 20));
    maxY = Math.max(maxY, a.y + (a.height ?? 12));
  }

  const borderPad = 22; // 6mm outer margin + 8mm ISO zone strip + breathing room
  const titleBlockH = 30;
  const titleBlockW = 154;
  const needsX = hasContent ? Math.ceil((maxX + borderPad) / 10) * 10 : 420;
  const needsY = hasContent ? Math.ceil((maxY + borderPad) / 10) * 10 : 297;

  // Reserve extra bottom clearance if content extends into the bottom-right title block area
  const contentReachesTitleBand = hasContent && maxX > needsX - titleBlockW - borderPad;
  const effectiveNeedsY = contentReachesTitleBand ? Math.max(needsY, maxY + titleBlockH + borderPad) : needsY;

  const order: Array<Exclude<PaperFormat, 'custom'>> = ['A4', 'A3', 'A2', 'A1', 'A0'];
  const startIdx = Math.max(0, order.indexOf(minFormat as Exclude<PaperFormat, 'custom'>));

  let chosenFormat: PaperFormat = 'custom';
  let chosenW = Math.max(420, needsX);
  let chosenH = Math.max(297, effectiveNeedsY);

  for (let i = startIdx; i < order.length; i++) {
    const fmt = order[i]!;
    const dims = PAPER_DIMENSIONS[fmt].landscape;
    if (dims.widthMm >= needsX && dims.heightMm >= effectiveNeedsY) {
      chosenFormat = fmt;
      chosenW = dims.widthMm;
      chosenH = dims.heightMm;
      break;
    }
  }

  return createDefaultDrawingFrame({
    ...page.drawingFrame,
    format: chosenFormat,
    orientation: 'landscape',
    widthMm: chosenW,
    heightMm: chosenH,
  });
}

export function createEmptyProject(overrides?: { name?: string; author?: string; description?: string }): FluidForgeProject {
  const now = new Date().toISOString();
  const firstPage = createEmptyPage({ name: 'Page 1', pageNumber: 1 });
  return {
    schemaVersion: '1.0.0',
    id: generateId('proj'),
    name: overrides?.name ?? 'Untitled FluidForge Project',
    description: overrides?.description ?? '',
    author: overrides?.author ?? '',
    createdAt: now,
    updatedAt: now,
    unitSystem: 'SI',
    simulationSettings: createDefaultSimulationSettings(),
    grafcetSettings: createDefaultGrafcetSettings(),
    pages: [firstPage],
    activePageId: firstPage.id,
  };
}

/**
 * Computes the next unused designation for a given prefix against existing components.
 * Example: prefix "-MM" with existing "-MM1", "-MM2" returns "-MM3".
 */
export function nextUnusedDesignation(
  rawPrefix: string,
  domain: Domain,
  existingComponents: readonly ComponentInstance[]
): string {
  const basePrefix = rawPrefix.startsWith('-') || /^[A-Z0-9]/.test(rawPrefix) ? rawPrefix : `-${rawPrefix}`;
  const fallbackPrefix = `-${DOMAIN_CODE_MAP[domain] ?? 'X'}${basePrefix}`;
  const prefix = basePrefix.startsWith('-') ? basePrefix : fallbackPrefix;

  let maxNum = 0;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${escaped}(\\d+)$`);
  const used = new Set<string>();

  for (const comp of existingComponents) {
    used.add(comp.designation);
    const m = pattern.exec(comp.designation);
    if (m && m[1]) {
      const num = Number.parseInt(m[1], 10);
      if (Number.isFinite(num) && num > maxNum) {
        maxNum = num;
      }
    }
  }

  let candidateNum = maxNum + 1;
  if (maxNum > 0) {
    // Prefer next sequential number above max; if already occupied (rare), keep incrementing.
    while (used.has(`${prefix}${candidateNum}`)) {
      candidateNum++;
    }
    return `${prefix}${candidateNum}`;
  }

  candidateNum = 1;
  while (used.has(`${prefix}${candidateNum}`)) {
    candidateNum++;
  }
  return `${prefix}${candidateNum}`;
}

export interface CreateComponentInstanceOptions {
  id?: string;
  designation?: string;
  description?: string;
  x?: number;
  y?: number;
  rotation?: 0 | 90 | 180 | 270;
  mirrorX?: boolean;
  mirrorY?: boolean;
  layerId?: string;
  groupId?: string;
  page?: CircuitPage;
  existingComponents?: readonly ComponentInstance[];
  params?: Record<string, number | string | boolean>;
  links?: Record<string, string>;
}

export function createComponentInstance(typeId: string, options?: CreateComponentInstanceOptions): ComponentInstance;
export function createComponentInstance(
  typeId: string,
  x: number,
  y: number,
  existingComponents?: readonly ComponentInstance[],
  extra?: Omit<CreateComponentInstanceOptions, 'x' | 'y' | 'existingComponents'>
): ComponentInstance;
export function createComponentInstance(
  typeId: string,
  optionsOrX?: CreateComponentInstanceOptions | number,
  yArg?: number,
  existingArg?: readonly ComponentInstance[],
  extraArg?: Omit<CreateComponentInstanceOptions, 'x' | 'y' | 'existingComponents'>
): ComponentInstance {
  const spec = getComponentSpec(typeId);
  if (!spec) {
    throw new Error(`Unknown component typeId: "${typeId}"`);
  }

  const options: CreateComponentInstanceOptions =
    typeof optionsOrX === 'number'
      ? {
          ...extraArg,
          x: optionsOrX,
          y: yArg ?? 100,
          existingComponents: existingArg,
        }
      : (optionsOrX ?? {});

  const pool = options?.existingComponents ?? options?.page?.components ?? [];
  const designation = options?.designation ?? nextUnusedDesignation(spec.designationPrefix, spec.domain, pool);
  const layerId = options?.layerId ?? options?.page?.layers[0]?.id ?? 'layer-default';

  const portTerminators: Record<string, import('./types.ts').PortTerminator> = {};
  for (const p of spec.ports) {
    if (p.defaultTerminator) {
      portTerminators[p.id] = p.defaultTerminator;
    }
  }

  const instance: ComponentInstance = {
    id: options?.id ?? generateId('cmp'),
    typeId: spec.typeId,
    designation,
    description: options?.description || spec.description,
    x: options?.x ?? 100,
    y: options?.y ?? 100,
    width: spec.defaultWidth,
    height: spec.defaultHeight,
    rotation: options?.rotation ?? 0,
    layerId,
    params: { ...spec.defaultParams, ...(options?.params ?? {}) },
  };

  if (options?.mirrorX) instance.mirrorX = true;
  if (options?.mirrorY) instance.mirrorY = true;
  if (options?.groupId) instance.groupId = options.groupId;
  if (options?.links) instance.links = { ...options.links };
  if (Object.keys(portTerminators).length > 0) {
    instance.portTerminators = portTerminators;
  }
  if (spec.defaultValveConfig) {
    instance.valveConfig = structuredClone(spec.defaultValveConfig);
  }
  if (spec.defaultCylinderConfig) {
    instance.cylinderConfig = structuredClone(spec.defaultCylinderConfig);
  }

  return instance;
}

export function getComponentPorts(component: ComponentInstance): readonly PortSpec[] {
  if (component.customSymbol?.ports && component.customSymbol.ports.length > 0) {
    return component.customSymbol.ports;
  }
  const spec = getComponentSpec(component.typeId);
  return spec?.ports ?? [];
}

/**
 * Computes world coordinates of a port on a component, applying mirrorX/mirrorY
 * then 0/90/180/270 degree clockwise rotation around the component center.
 */
export function getPortWorldPosition(component: ComponentInstance, portId: string): Point2D | null {
  const ports = getComponentPorts(component);
  const p = ports.find((item) => item.id === portId);
  if (!p) return null;

  const cx = component.x + component.width / 2;
  const cy = component.y + component.height / 2;

  let lx = p.x - component.width / 2;
  let ly = p.y - component.height / 2;

  if (component.mirrorX) {
    lx = -lx;
  }
  if (component.mirrorY) {
    ly = -ly;
  }

  let rx: number;
  let ry: number;
  switch (component.rotation) {
    case 90:
      rx = -ly;
      ry = lx;
      break;
    case 180:
      rx = -lx;
      ry = -ly;
      break;
    case 270:
      rx = ly;
      ry = -lx;
      break;
    case 0:
    default:
      rx = lx;
      ry = ly;
      break;
  }

  return {
    x: Math.round((cx + rx) * 1000) / 1000,
    y: Math.round((cy + ry) * 1000) / 1000,
  };
}

export function computeWirePolyline(page: CircuitPage, wire: WireConnection): Point2D[] {
  const compMap = new Map<string, ComponentInstance>();
  for (const c of page.components) {
    compMap.set(c.id, c);
  }
  return computeWirePolylineWithResolver(wire, (componentId, portId) => {
    const comp = compMap.get(componentId);
    if (!comp) return null;
    return getPortWorldPosition(comp, portId);
  });
}

export function findWireIntersections(page: CircuitPage): WireIntersection[] {
  const compMap = new Map<string, ComponentInstance>();
  for (const c of page.components) {
    compMap.set(c.id, c);
  }
  return findWireIntersectionsWithResolver(page, (componentId, portId) => {
    const comp = compMap.get(componentId);
    if (!comp) return null;
    return getPortWorldPosition(comp, portId);
  });
}

/** Convenience helper to auto-route a new orthogonal wire between two endpoints on a page. */
export function routeWireOnPage(
  page: CircuitPage,
  from: WireEndpoint,
  to: WireEndpoint,
  gridMm = 2,
  clearanceMm = 2
): Point2D[] {
  const compMap = new Map<string, ComponentInstance>();
  const obstacles: Rect2D[] = [];
  for (const c of page.components) {
    compMap.set(c.id, c);
    obstacles.push({ x: c.x, y: c.y, width: c.width, height: c.height });
  }
  const fromComp = compMap.get(from.componentId);
  const toComp = compMap.get(to.componentId);
  if (!fromComp || !toComp) return [];
  const start = getPortWorldPosition(fromComp, from.portId);
  const end = getPortWorldPosition(toComp, to.portId);
  if (!start || !end) return [];

  const filteredObstacles = obstacles.filter(
    (r) => !(r.x === fromComp.x && r.y === fromComp.y && r.width === fromComp.width) &&
      !(r.x === toComp.x && r.y === toComp.y && r.width === toComp.width)
  );
  return routeOrthogonalWire(start, end, filteredObstacles, gridMm, clearanceMm);
}

export function cloneProject(project: FluidForgeProject): FluidForgeProject {
  return structuredClone(project);
}

export function serializeProject(project: FluidForgeProject): string {
  return JSON.stringify(project, null, 2);
}

export function deserializeProject(json: string): FluidForgeProject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new Error(`Failed to parse FluidForge project JSON: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid FluidForge project JSON: root value must be an object.');
  }

  const obj = parsed as Partial<FluidForgeProject>;
  if (obj.schemaVersion !== '1.0.0') {
    throw new Error(`Unsupported FluidForge schemaVersion: ${String(obj.schemaVersion)}`);
  }
  if (!Array.isArray(obj.pages) || obj.pages.length === 0) {
    throw new Error('Invalid FluidForge project JSON: "pages" must be a non-empty array.');
  }
  for (const page of obj.pages) {
    if (!page || typeof page !== 'object' || !Array.isArray(page.components) || !Array.isArray(page.wires)) {
      throw new Error('Invalid FluidForge project JSON: malformed page entry.');
    }
  }

  const project: FluidForgeProject = {
    schemaVersion: '1.0.0',
    id: typeof obj.id === 'string' && obj.id ? obj.id : generateId('proj'),
    name: typeof obj.name === 'string' ? obj.name : 'Untitled FluidForge Project',
    description: typeof obj.description === 'string' ? obj.description : '',
    author: typeof obj.author === 'string' ? obj.author : '',
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString(),
    unitSystem: obj.unitSystem === 'imperial' ? 'imperial' : 'SI',
    simulationSettings: createDefaultSimulationSettings(obj.simulationSettings),
    grafcetSettings: createDefaultGrafcetSettings(obj.grafcetSettings),
    pages: obj.pages,
    activePageId:
      typeof obj.activePageId === 'string' && obj.pages.some((p) => p.id === obj.activePageId)
        ? obj.activePageId
        : obj.pages[0]!.id,
  };

  return project;
}
