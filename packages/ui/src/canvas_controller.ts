// SPDX-License-Identifier: AGPL-3.0-only
// Interactive HiDPI HTML5 Canvas2D schematic editor & live simulation interaction controller.

import type {
  CircuitPage,
  ComponentInstance,
  FluidForgeProject,
  Point2D,
  PortSpec,
  SimulationSnapshot,
  WireConnection,
} from '../../core/src/types.ts';
import {
  createComponentInstance,
  getComponentPorts,
  getComponentSpec,
  getPortWorldPosition,
  routeWireOnPage,
} from '../../core/src/index.ts';
import {
  DARK_THEME,
  LIGHT_THEME,
  renderPageToCanvas,
} from '../../symbols/src/index.ts';

export type EditorTool = 'select' | 'wire' | 'pan' | 'place';

export interface CanvasCallbacks {
  getProject: () => FluidForgeProject;
  getActivePage: () => CircuitPage;
  getSnapshot: () => SimulationSnapshot | null;
  isSimulating: () => boolean;
  isDarkTheme: () => boolean;
  getShowGrid: () => boolean;
  getSnapGridMm: () => number;
  getShowValues: () => boolean;
  onSelectComponent: (componentId: string | null) => void;
  onSelectWire?: (wireId: string | null) => void;
  onMutateProject: (label: string, mutator: (project: FluidForgeProject) => void) => void;
  onSimManualInput: (componentId: string, active: boolean, latched?: boolean) => void;
  onStatusText: (text: string) => void;
  onContextMenu?: (screen: Point2D, world: Point2D, comp: ComponentInstance | null) => void;
  onViewChanged?: () => void;
}

interface PendingWire {
  componentId: string;
  port: PortSpec;
  startWorld: Point2D;
}

export class SchematicCanvasController {
  private readonly canvas: HTMLCanvasElement;
  private readonly cb: CanvasCallbacks;

  private zoom = 3.2; // px per mm
  private offsetX = 24;
  private offsetY = 20;

  private tool: EditorTool = 'select';
  private placeTypeId: string | null = null;
  private selectedComponentId: string | null = null;
  private selectedComponentIds = new Set<string>();
  private selectedWireId: string | null = null;
  private hoveredPort: { componentId: string; portId: string; world: Point2D } | null = null;
  private pendingWire: PendingWire | null = null;
  private cursorWorld: Point2D = { x: 0, y: 0 };
  private cursorScreen: Point2D | null = null;

  private draggingPan = false;
  private panStartScreen: Point2D = { x: 0, y: 0 };
  private panStartOffset: Point2D = { x: 0, y: 0 };

  private marquee: { startWorld: Point2D; currentWorld: Point2D } | null = null;
  private draggingComp: {
    id: string;
    startWorld: Point2D;
    origins: Map<string, { x: number; y: number }>;
    moved: boolean;
  } | null = null;
  private activeMomentaryIds = new Set<string>();
  private latchedSimIds = new Set<string>();
  private resizeObserver: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement, callbacks: CanvasCallbacks) {
    this.canvas = canvas;
    this.cb = callbacks;
    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.render());
    this.resizeObserver.observe(canvas);
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
  }

  setTool(tool: EditorTool, placeTypeId: string | null = null): void {
    this.tool = tool;
    this.placeTypeId = placeTypeId;
    this.pendingWire = null;
    this.canvas.style.cursor = tool === 'pan' ? 'grab' : tool === 'wire' || tool === 'place' ? 'crosshair' : 'default';
    this.render();
  }

  getTool(): EditorTool {
    return this.tool;
  }

  setSelectedComponentId(id: string | null): void {
    this.selectedComponentId = id;
    this.selectedComponentIds.clear();
    if (id) {
      this.selectedComponentIds.add(id);
      this.selectedWireId = null;
    }
    this.render();
  }

  setSelectedComponentIds(ids: string[]): void {
    this.selectedComponentIds.clear();
    for (const id of ids) this.selectedComponentIds.add(id);
    this.selectedComponentId = ids.length > 0 ? ids[ids.length - 1]! : null;
    this.selectedWireId = null;
    this.render();
  }

  cancelTransientState(): void {
    this.pendingWire = null;
    this.marquee = null;
    this.draggingComp = null;
    this.setTool('select');
  }

  zoomToSelection(): void {
    if (this.selectedComponentIds.size === 0) return;
    const page = this.cb.getActivePage();
    const comps = page.components.filter((c) => this.selectedComponentIds.has(c.id));
    if (comps.length === 0) return;
    const minX = Math.min(...comps.map((c) => c.x));
    const minY = Math.min(...comps.map((c) => c.y));
    const maxX = Math.max(...comps.map((c) => c.x + c.width));
    const maxY = Math.max(...comps.map((c) => c.y + c.height));
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(240, rect.width);
    const h = Math.max(160, rect.height);
    const boxW = Math.max(40, maxX - minX + 24);
    const boxH = Math.max(30, maxY - minY + 24);
    this.zoom = Math.max(0.8, Math.min(14, Math.min(w / boxW, h / boxH)));
    const cxm = (minX + maxX) / 2;
    const cym = (minY + maxY) / 2;
    this.offsetX = w / 2 - cxm * this.zoom;
    this.offsetY = h / 2 - cym * this.zoom;
    this.cb.onViewChanged?.();
    this.render();
  }

  getSelectedComponentId(): string | null {
    return this.selectedComponentId;
  }

  getSelectedComponentIds(): string[] {
    return Array.from(this.selectedComponentIds);
  }

  getSelectedWireId(): string | null {
    return this.selectedWireId;
  }

  setSelectedWireId(id: string | null): void {
    this.selectedWireId = id;
    if (id) {
      this.selectedComponentId = null;
      this.selectedComponentIds.clear();
    }
    this.render();
  }

  alignSelected(mode: 'left' | 'top' | 'distribute-h'): void {
    const ids = Array.from(this.selectedComponentIds);
    if (ids.length < 2) {
      this.cb.onStatusText('Select 2+ components (Shift+Click or drag marquee) to align.');
      return;
    }
    const pageId = this.cb.getActivePage().id;
    this.cb.onMutateProject(`Align ${mode}`, (proj) => {
      const p = proj.pages.find((x) => x.id === pageId);
      if (!p) return;
      const comps = p.components.filter((c) => ids.includes(c.id));
      if (comps.length < 2) return;
      if (mode === 'left') {
        const minX = Math.min(...comps.map((c) => c.x));
        for (const c of comps) c.x = minX;
      } else if (mode === 'top') {
        const minY = Math.min(...comps.map((c) => c.y));
        for (const c of comps) c.y = minY;
      } else if (mode === 'distribute-h' && comps.length >= 3) {
        const sorted = [...comps].sort((a, b) => a.x - b.x);
        const firstX = sorted[0]!.x;
        const lastX = sorted[sorted.length - 1]!.x;
        const step = (lastX - firstX) / (sorted.length - 1);
        for (let i = 1; i < sorted.length - 1; i++) {
          sorted[i]!.x = this.snap(firstX + step * i);
        }
      }
      for (const w of p.wires) {
        if (ids.includes(w.from.componentId) || ids.includes(w.to.componentId)) {
          w.waypoints = routeWireOnPage(p, w.from, w.to);
        }
      }
    });
    this.cb.onStatusText(`Aligned ${ids.length} components (${mode}).`);
  }

  getZoomPct(): number {
    return Math.round((this.zoom / 3.2) * 100);
  }

  setZoom100(): void {
    const rect = this.canvas.getBoundingClientRect();
    const cx = Math.max(100, rect.width / 2);
    const cy = Math.max(100, rect.height / 2);
    const world = this.screenToWorld(cx, cy);
    this.zoom = 3.2;
    this.offsetX = cx - world.x * this.zoom;
    this.offsetY = cy - world.y * this.zoom;
    this.cb.onViewChanged?.();
    this.render();
  }

  zoomBy(factor: number, anchorScreen?: Point2D): void {
    const rect = this.canvas.getBoundingClientRect();
    const sx = anchorScreen ? anchorScreen.x : rect.width / 2;
    const sy = anchorScreen ? anchorScreen.y : rect.height / 2;
    const worldBefore = this.screenToWorld(sx, sy);
    this.zoom = Math.max(0.6, Math.min(20, this.zoom * factor));
    this.offsetX = sx - worldBefore.x * this.zoom;
    this.offsetY = sy - worldBefore.y * this.zoom;
    this.cb.onViewChanged?.();
    this.render();
  }

  zoomFit(): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(300, rect.width || 900);
    const h = Math.max(200, rect.height || 600);
    const page = this.cb.getActivePage();
    const pageW = Math.max(100, page.drawingFrame.widthMm);
    const pageH = Math.max(80, page.drawingFrame.heightMm);
    const pad = 20;
    this.zoom = Math.max(0.7, Math.min(8, Math.min((w - pad * 2) / pageW, (h - pad * 2) / pageH)));
    this.offsetX = (w - pageW * this.zoom) / 2;
    this.offsetY = (h - pageH * this.zoom) / 2;
    this.cb.onViewChanged?.();
    this.render();
  }

  /** Fits the active circuit's components/annotations comfortably into the viewport for maximum readability. */
  zoomContent(): void {
    const page = this.cb.getActivePage();
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(320, rect.width || 900);
    const h = Math.max(220, rect.height || 600);
    if (page.components.length === 0 && page.annotations.length === 0) {
      this.zoomFit();
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const c of page.components) {
      minX = Math.min(minX, c.x);
      minY = Math.min(minY, c.y);
      maxX = Math.max(maxX, c.x + c.width);
      maxY = Math.max(maxY, c.y + c.height);
    }
    for (const a of page.annotations) {
      minX = Math.min(minX, a.x);
      minY = Math.min(minY, a.y);
      maxX = Math.max(maxX, a.x + (a.width ?? 20));
      maxY = Math.max(maxY, a.y + (a.height ?? 12));
    }
    const padMm = 18;
    const contentW = Math.max(80, maxX - minX + padMm * 2);
    const contentH = Math.max(60, maxY - minY + padMm * 2);
    this.zoom = Math.max(1.5, Math.min(7.5, Math.min(w / contentW, h / contentH)));
    const pageW = page.drawingFrame.widthMm;
    const pageH = page.drawingFrame.heightMm;
    // Keep page centered if it fits; otherwise center on content bbox
    if (pageW * this.zoom <= w && pageH * this.zoom <= h) {
      this.offsetX = (w - pageW * this.zoom) / 2;
      this.offsetY = (h - pageH * this.zoom) / 2;
    } else {
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      this.offsetX = w / 2 - cx * this.zoom;
      this.offsetY = h / 2 - cy * this.zoom;
    }
    this.cb.onViewChanged?.();
    this.render();
  }

  clearSimulationHolds(): void {
    this.activeMomentaryIds.clear();
    this.latchedSimIds.clear();
  }

  screenToWorld(sx: number, sy: number): Point2D {
    return {
      x: (sx - this.offsetX) / this.zoom,
      y: (sy - this.offsetY) / this.zoom,
    };
  }

  private snap(v: number): number {
    const g = this.cb.getSnapGridMm();
    return g > 0 ? Math.round(v / g) * g : v;
  }

  private hitTestPort(world: Point2D): { componentId: string; port: PortSpec; world: Point2D } | null {
    const page = this.cb.getActivePage();
    const maxDistMm = Math.max(2.4, 13 / this.zoom);
    let best: { componentId: string; port: PortSpec; world: Point2D } | null = null;
    let bestDist = maxDistMm;
    for (const comp of page.components) {
      if (!this.isLayerVisible(page, comp.layerId)) continue;
      for (const pt of getComponentPorts(comp)) {
        const pw = getPortWorldPosition(comp, pt.id);
        if (!pw) continue;
        const d = Math.hypot(world.x - pw.x, world.y - pw.y);
        if (d < bestDist) {
          bestDist = d;
          best = { componentId: comp.id, port: pt, world: pw };
        }
      }
    }
    return best;
  }

  private isLayerLocked(page: CircuitPage, layerId: string | undefined): boolean {
    if (!layerId) return false;
    return page.layers.find((l) => l.id === layerId)?.locked ?? false;
  }

  private isLayerVisible(page: CircuitPage, layerId: string | undefined): boolean {
    if (!layerId || page.layers.length === 0) return true;
    const layer = page.layers.find((l) => l.id === layerId);
    return layer ? layer.visible : true;
  }

  private getWirePolyline(page: CircuitPage, wire: WireConnection): Point2D[] {
    const cFrom = page.components.find((c) => c.id === wire.from.componentId);
    const cTo = page.components.find((c) => c.id === wire.to.componentId);
    if (!cFrom || !cTo) return [];
    const pFrom = getPortWorldPosition(cFrom, wire.from.portId) ?? { x: cFrom.x + cFrom.width / 2, y: cFrom.y + cFrom.height / 2 };
    const pTo = getPortWorldPosition(cTo, wire.to.portId) ?? { x: cTo.x + cTo.width / 2, y: cTo.y + cTo.height / 2 };
    const pts: Point2D[] = [pFrom];
    if (wire.waypoints && wire.waypoints.length > 0) {
      pts.push(...wire.waypoints);
    } else if (Math.abs(pFrom.x - pTo.x) > 0.5 && Math.abs(pFrom.y - pTo.y) > 0.5) {
      const midX = Math.round(((pFrom.x + pTo.x) / 2) * 2) / 2;
      pts.push({ x: midX, y: pFrom.y }, { x: midX, y: pTo.y });
    }
    pts.push(pTo);
    return pts;
  }

  private distPointToSegment(pt: Point2D, a: Point2D, b: Point2D): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return Math.hypot(pt.x - a.x, pt.y - a.y);
    const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
    return Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy));
  }

  private hitTestWire(world: Point2D, maxDistMm?: number): WireConnection | null {
    const page = this.cb.getActivePage();
    const limit = maxDistMm ?? Math.max(1.8, 10 / this.zoom);
    let best: WireConnection | null = null;
    let bestD = limit;
    for (const w of page.wires) {
      if (!this.isLayerVisible(page, w.layerId)) continue;
      const pts = this.getWirePolyline(page, w);
      for (let i = 0; i < pts.length - 1; i++) {
        const d = this.distPointToSegment(world, pts[i]!, pts[i + 1]!);
        if (d < bestD) {
          bestD = d;
          best = w;
        }
      }
    }
    return best;
  }

  private hitTestComponent(world: Point2D): ComponentInstance | null {
    const page = this.cb.getActivePage();
    // Reverse order so topmost visible component wins
    const margin = Math.max(1.5, 4 / this.zoom);
    for (let i = page.components.length - 1; i >= 0; i--) {
      const c = page.components[i]!;
      if (!this.isLayerVisible(page, c.layerId)) continue;
      if (
        world.x >= c.x - margin &&
        world.x <= c.x + c.width + margin &&
        world.y >= c.y - margin &&
        world.y <= c.y + c.height + margin
      ) {
        return c;
      }
    }
    return null;
  }

  private bindEvents(): void {
    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const world = this.screenToWorld(sx, sy);
      const hit = !this.cb.isSimulating() ? this.hitTestComponent(world) : null;
      if (hit && !this.selectedComponentIds.has(hit.id)) {
        this.selectedComponentIds.clear();
        this.selectedComponentIds.add(hit.id);
        this.selectedComponentId = hit.id;
        this.cb.onSelectComponent(hit.id);
        this.render();
      }
      this.cb.onContextMenu?.({ x: e.clientX, y: e.clientY }, world, hit);
    });

    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      this.zoomBy(factor, { x: e.clientX - rect.left, y: e.clientY - rect.top });
    }, { passive: false });

    this.canvas.addEventListener('pointerdown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const world = this.screenToWorld(sx, sy);
      this.cursorWorld = world;

      // Middle mouse or Pan tool
      if (e.button === 1 || this.tool === 'pan') {
        this.draggingPan = true;
        this.panStartScreen = { x: sx, y: sy };
        this.panStartOffset = { x: this.offsetX, y: this.offsetY };
        this.canvas.style.cursor = 'grabbing';
        return;
      }

      if (e.button !== 0) return;

      // Live simulation interactive actuation!
      if (this.cb.isSimulating()) {
        const hit = this.hitTestComponent(world);
        if (hit) {
          this.selectedComponentId = hit.id;
          this.cb.onSelectComponent(hit.id);
          const spec = getComponentSpec(hit.typeId);
          if (spec?.interactive) {
            if (e.shiftKey || !spec.momentary) {
              // Toggle latch (also supports Shift+Click simultaneous multi-component actuation!)
              const next = !this.latchedSimIds.has(hit.id);
              if (next) this.latchedSimIds.add(hit.id);
              else this.latchedSimIds.delete(hit.id);
              this.cb.onSimManualInput(hit.id, next, true);
              this.cb.onStatusText(`${hit.designation}: ${next ? 'LATCHED ON' : 'RELEASED'}`);
            } else {
              this.activeMomentaryIds.add(hit.id);
              this.cb.onSimManualInput(hit.id, true, false);
              this.cb.onStatusText(`${hit.designation}: ACTUATED (hold)`);
            }
          }
          this.render();
        }
        return;
      }

      // Component placement mode
      if (this.tool === 'place' && this.placeTypeId) {
        const typeId = this.placeTypeId;
        const pageId = this.cb.getActivePage().id;
        const px = this.snap(world.x);
        const py = this.snap(world.y);
        let placedId: string | null = null;
        this.cb.onMutateProject(`Add ${typeId}`, (proj) => {
          const p = proj.pages.find((x) => x.id === pageId);
          if (!p) return;
          const inst = createComponentInstance(typeId, px, py, p.components);
          p.components.push(inst);
          placedId = inst.id;
        });
        if (placedId) {
          this.selectedComponentId = placedId;
          this.cb.onSelectComponent(placedId);
          this.cb.onStatusText(`Placed ${typeId} at (${px.toFixed(0)}, ${py.toFixed(0)}) mm`);
        }
        this.setTool('select');
        return;
      }

      // Wire tool or clicking directly on a port in select mode
      const portHit = this.hitTestPort(world);
      if (this.tool === 'wire' || (this.tool === 'select' && portHit && !this.pendingWire && e.altKey)) {
        if (!portHit) {
          this.pendingWire = null;
          this.render();
          return;
        }
        if (!this.pendingWire) {
          this.pendingWire = {
            componentId: portHit.componentId,
            port: portHit.port,
            startWorld: portHit.world,
          };
          this.cb.onStatusText(`Wiring from ${portHit.componentId}.${portHit.port.id} — click target port`);
          this.render();
        } else {
          if (this.pendingWire.componentId === portHit.componentId && this.pendingWire.port.id === portHit.port.id) {
            this.pendingWire = null;
            this.render();
            return;
          }
          const start = this.pendingWire;
          const pageId = this.cb.getActivePage().id;
          this.cb.onMutateProject('Connect wire', (proj) => {
            const p = proj.pages.find((x) => x.id === pageId);
            if (!p) return;
            const wire: WireConnection = {
              id: `w_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
              domain: start.port.type,
              from: { componentId: start.componentId, portId: start.port.id },
              to: { componentId: portHit.componentId, portId: portHit.port.id },
              waypoints: [],
            };
            wire.waypoints = routeWireOnPage(p, wire.from, wire.to);
            p.wires.push(wire);
          });
          this.cb.onStatusText(`Connected ${start.port.designation} → ${portHit.port.designation}`);
          this.pendingWire = null;
          this.render();
        }
        return;
      }

      // Select / Multi-select / Drag component / Select Wire / Marquee
      const page = this.cb.getActivePage();
      const compHit = this.hitTestComponent(world);
      if (compHit) {
        this.selectedWireId = null;
        this.cb.onSelectWire?.(null);
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          if (this.selectedComponentIds.has(compHit.id)) {
            this.selectedComponentIds.delete(compHit.id);
          } else {
            this.selectedComponentIds.add(compHit.id);
          }
          this.selectedComponentId = Array.from(this.selectedComponentIds).at(-1) ?? null;
        } else {
          if (!this.selectedComponentIds.has(compHit.id)) {
            this.selectedComponentIds.clear();
            this.selectedComponentIds.add(compHit.id);
          }
          this.selectedComponentId = compHit.id;
        }
        this.cb.onSelectComponent(this.selectedComponentId);
        if (!this.isLayerLocked(page, compHit.layerId)) {
          const origins = new Map<string, { x: number; y: number }>();
          for (const cid of this.selectedComponentIds) {
            const c = page.components.find((x) => x.id === cid);
            if (c && !this.isLayerLocked(page, c.layerId)) {
              origins.set(cid, { x: c.x, y: c.y });
            }
          }
          this.draggingComp = {
            id: compHit.id,
            startWorld: world,
            origins,
            moved: false,
          };
        }
      } else {
        const wireHit = this.hitTestWire(world);
        if (wireHit) {
          this.selectedComponentId = null;
          this.selectedComponentIds.clear();
          this.selectedWireId = wireHit.id;
          this.cb.onSelectComponent(null);
          this.cb.onSelectWire?.(wireHit.id);
          this.cb.onStatusText(`Selected wire "${wireHit.label || wireHit.id}" (${wireHit.domain}) — press Delete to remove.`);
        } else {
          this.selectedComponentId = null;
          this.selectedComponentIds.clear();
          this.selectedWireId = null;
          this.cb.onSelectComponent(null);
          this.cb.onSelectWire?.(null);
          this.marquee = { startWorld: world, currentWorld: world };
        }
      }
      this.render();
    });

    this.canvas.addEventListener('pointerleave', () => {
      this.cursorScreen = null;
      if (this.cb.isSimulating()) this.render();
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const world = this.screenToWorld(sx, sy);
      this.cursorWorld = world;
      this.cursorScreen = { x: sx, y: sy };

      if (this.draggingPan) {
        this.offsetX = this.panStartOffset.x + (sx - this.panStartScreen.x);
        this.offsetY = this.panStartOffset.y + (sy - this.panStartScreen.y);
        this.render();
        return;
      }

      if (this.marquee && !this.cb.isSimulating()) {
        this.marquee.currentWorld = world;
        this.render();
        return;
      }

      if (this.draggingComp && !this.cb.isSimulating()) {
        const dx = world.x - this.draggingComp.startWorld.x;
        const dy = world.y - this.draggingComp.startWorld.y;
        if (Math.hypot(dx, dy) > 0.5) {
          this.draggingComp.moved = true;
          const page = this.cb.getActivePage();
          const movedIds = new Set<string>(this.draggingComp.origins.keys());
          for (const [cid, orig] of this.draggingComp.origins) {
            const comp = page.components.find((c) => c.id === cid);
            if (comp) {
              comp.x = this.snap(orig.x + dx);
              comp.y = this.snap(orig.y + dy);
            }
          }
          for (const w of page.wires) {
            if (movedIds.has(w.from.componentId) || movedIds.has(w.to.componentId)) {
              w.waypoints = routeWireOnPage(page, w.from, w.to);
            }
          }
          this.render();
        }
        return;
      }

      const portHit = this.hitTestPort(world);
      const hoveredComp = !this.cb.isSimulating() && !this.pendingWire ? this.hitTestComponent(world) : null;
      this.hoveredPort = portHit && !hoveredComp ? { componentId: portHit.componentId, portId: portHit.port.id, world: portHit.world } : null;
      if (this.pendingWire || this.tool === 'wire' || this.tool === 'place' || this.cb.isSimulating()) {
        this.render();
      }
    });

    window.addEventListener('pointerup', () => {
      if (this.draggingPan) {
        this.draggingPan = false;
        this.canvas.style.cursor = this.tool === 'pan' ? 'grab' : 'default';
      }
      if (this.marquee) {
        const m = this.marquee;
        this.marquee = null;
        const x1 = Math.min(m.startWorld.x, m.currentWorld.x);
        const x2 = Math.max(m.startWorld.x, m.currentWorld.x);
        const y1 = Math.min(m.startWorld.y, m.currentWorld.y);
        const y2 = Math.max(m.startWorld.y, m.currentWorld.y);
        if (x2 - x1 > 2 && y2 - y1 > 2) {
          const page = this.cb.getActivePage();
          this.selectedComponentIds.clear();
          for (const c of page.components) {
            if (!this.isLayerVisible(page, c.layerId)) continue;
            const cx = c.x + c.width / 2;
            const cy = c.y + c.height / 2;
            if (cx >= x1 && cx <= x2 && cy >= y1 && cy <= y2) {
              this.selectedComponentIds.add(c.id);
            }
          }
          this.selectedComponentId = Array.from(this.selectedComponentIds).at(-1) ?? null;
          this.cb.onSelectComponent(this.selectedComponentId);
          if (this.selectedComponentIds.size > 0) {
            this.cb.onStatusText(`Selected ${this.selectedComponentIds.size} components.`);
          }
        }
        this.render();
      }
      if (this.draggingComp) {
        const drag = this.draggingComp;
        this.draggingComp = null;
        if (drag.moved) {
          const page = this.cb.getActivePage();
          const finalCoords = new Map<string, { x: number; y: number }>();
          for (const cid of drag.origins.keys()) {
            const comp = page.components.find((c) => c.id === cid);
            if (comp) finalCoords.set(cid, { x: comp.x, y: comp.y });
          }
          if (finalCoords.size > 0) {
            this.cb.onMutateProject(`Move ${finalCoords.size} component(s)`, (proj) => {
              const p = proj.pages.find((x) => x.id === page.id);
              if (!p) return;
              for (const [cid, pos] of finalCoords) {
                const c = p.components.find((x) => x.id === cid);
                if (c) {
                  c.x = pos.x;
                  c.y = pos.y;
                }
              }
              for (const w of p.wires) {
                if (finalCoords.has(w.from.componentId) || finalCoords.has(w.to.componentId)) {
                  w.waypoints = routeWireOnPage(p, w.from, w.to);
                }
              }
            });
          }
        }
      }
      if (this.activeMomentaryIds.size > 0) {
        for (const id of this.activeMomentaryIds) {
          if (!this.latchedSimIds.has(id)) {
            this.cb.onSimManualInput(id, false, false);
          }
        }
        this.activeMomentaryIds.clear();
        this.render();
      }
    });

    // HTML5 drag-and-drop from left component palette directly onto canvas
    this.canvas.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });

    this.canvas.addEventListener('drop', (e) => {
      e.preventDefault();
      if (this.cb.isSimulating()) return;
      const typeId = e.dataTransfer?.getData('text/fluidforge-typeid');
      if (!typeId) return;
      const rect = this.canvas.getBoundingClientRect();
      const world = this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      const px = this.snap(world.x);
      const py = this.snap(world.y);
      const pageId = this.cb.getActivePage().id;
      let placedId: string | null = null;
      this.cb.onMutateProject(`Drop ${typeId}`, (proj) => {
        const p = proj.pages.find((x) => x.id === pageId);
        if (!p) return;
        const inst = createComponentInstance(typeId, px, py, p.components);
        p.components.push(inst);
        placedId = inst.id;
      });
      if (placedId) {
        this.selectedComponentId = placedId;
        this.cb.onSelectComponent(placedId);
      }
      this.render();
    });
  }

  render(): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect.width || 800));
    const h = Math.max(200, Math.floor(rect.height || 600));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    if (this.canvas.width !== w * dpr || this.canvas.height !== h * dpr) {
      this.canvas.width = w * dpr;
      this.canvas.height = h * dpr;
    }

    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;

    const dark = this.cb.isDarkTheme();
    const theme = dark ? DARK_THEME : LIGHT_THEME;
    const page = this.cb.getActivePage();
    const snapshot = this.cb.getSnapshot() ?? undefined;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = dark ? '#0f172a' : '#e2e8f0';
    ctx.fillRect(0, 0, w, h);

    // Apply pan & zoom transform into page mm space
    ctx.translate(this.offsetX, this.offsetY);
    ctx.scale(this.zoom, this.zoom);

    // Drop shadow behind paper sheet
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
    ctx.fillRect(2, 2, page.drawingFrame.widthMm, page.drawingFrame.heightMm);
    ctx.restore();

    renderPageToCanvas(ctx, page, snapshot, {
      theme,
      showGrid: this.cb.getShowGrid(),
      showPorts: !this.cb.isSimulating(),
      showValues: this.cb.getShowValues() && Boolean(snapshot),
      selectedIds: this.selectedComponentIds.size > 0 ? Array.from(this.selectedComponentIds) : undefined,
      totalPages: this.cb.getProject().pages.length,
    });

    // Highlight selected wire and show its label cleanly
    if (this.selectedWireId && !this.cb.isSimulating()) {
      const sw = page.wires.find((x) => x.id === this.selectedWireId);
      if (sw) {
        const pts = this.getWirePolyline(page, sw);
        if (pts.length >= 2) {
          ctx.save();
          ctx.strokeStyle = '#2563eb';
          ctx.lineWidth = Math.max(0.5, 3.2 / this.zoom);
          ctx.globalAlpha = 0.35;
          ctx.beginPath();
          ctx.moveTo(pts[0]!.x, pts[0]!.y);
          for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
          ctx.stroke();
          ctx.restore();
          if (sw.label) {
            const mx = (pts[0]!.x + pts[pts.length - 1]!.x) / 2;
            const my = (pts[0]!.y + pts[pts.length - 1]!.y) / 2;
            ctx.save();
            ctx.font = `600 ${Math.max(3.8, 4.4)}px "Inter", "Liberation Sans", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = theme.paperBackground;
            ctx.strokeText(sw.label, mx, my - 2.2);
            ctx.fillStyle = '#2563eb';
            ctx.fillText(sw.label, mx, my - 2.2);
            ctx.restore();
          }
        }
      }
    }

    // Marquee selection box
    if (this.marquee && !this.cb.isSimulating()) {
      const x1 = Math.min(this.marquee.startWorld.x, this.marquee.currentWorld.x);
      const y1 = Math.min(this.marquee.startWorld.y, this.marquee.currentWorld.y);
      const mw = Math.abs(this.marquee.currentWorld.x - this.marquee.startWorld.x);
      const mh = Math.abs(this.marquee.currentWorld.y - this.marquee.startWorld.y);
      ctx.save();
      ctx.fillStyle = 'rgba(37, 99, 235, 0.12)';
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 0.5;
      ctx.setLineDash([1.5, 1.5]);
      ctx.fillRect(x1, y1, mw, mh);
      ctx.strokeRect(x1, y1, mw, mh);
      ctx.restore();
    }

    // Draw hovered port ring & live orthogonal rubber-band wire preview
    if (this.hoveredPort && !this.cb.isSimulating()) {
      ctx.save();
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = Math.max(0.4, 1.5 / this.zoom);
      ctx.beginPath();
      ctx.arc(this.hoveredPort.world.x, this.hoveredPort.world.y, Math.max(1.8, 6 / this.zoom), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (this.pendingWire) {
      ctx.save();
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = Math.max(0.4, 1.5 / this.zoom);
      ctx.setLineDash([2, 1.5]);
      ctx.beginPath();
      ctx.moveTo(this.pendingWire.startWorld.x, this.pendingWire.startWorld.y);
      ctx.lineTo(this.cursorWorld.x, this.pendingWire.startWorld.y);
      ctx.lineTo(this.cursorWorld.x, this.cursorWorld.y);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();

    // Screen-space Floating Port Hint or Virtual Measuring Probe HUD
    if (this.cursorScreen) {
      if (this.cb.isSimulating() && snapshot) {
        this.renderVirtualProbeHud(ctx, w, h, dpr, page, snapshot);
      } else if (this.hoveredPort) {
        const comp = page.components.find((c) => c.id === this.hoveredPort!.componentId);
        const port = comp ? getComponentPorts(comp).find((p) => p.id === this.hoveredPort!.portId) : undefined;
        if (comp && port) {
          this.renderMiniTooltip(ctx, w, h, dpr, `${comp.designation} · ${port.designation} (${port.type})`);
        }
      }
    }
  }

  private renderMiniTooltip(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    dpr: number,
    text: string
  ): void {
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.font = '600 11px "Inter", "Liberation Sans", system-ui, sans-serif';
    const padX = 7;
    const padY = 4;
    const tw = ctx.measureText(text).width + padX * 2;
    const th = 21;
    let bx = this.cursorScreen!.x + 12;
    let by = this.cursorScreen!.y - th - 8;
    if (bx + tw > viewW - 6) bx = Math.max(6, this.cursorScreen!.x - tw - 10);
    if (by < 6) by = this.cursorScreen!.y + 14;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect?.(bx, by, tw, th, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(text, bx + padX, by + 14);
    ctx.restore();
  }

  private renderVirtualProbeHud(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    dpr: number,
    page: CircuitPage,
    snapshot: SimulationSnapshot
  ): void {
    const lines: string[] = [];
    const compHit = this.hitTestComponent(this.cursorWorld);
    if (compHit) {
      const st = snapshot.components[compHit.id];
      lines.push(`${compHit.designation} (${compHit.typeId})`);
      if (st) {
        if (st.positionMm !== undefined) lines.push(`Stroke: ${st.positionMm.toFixed(1)} mm (${((st.velocityMS ?? 0) * 1000).toFixed(0)} mm/s)`);
        if (st.pressureBar !== undefined) lines.push(`Pressure: ${st.pressureBar.toFixed(2)} bar`);
        if (st.pressureABar !== undefined && st.pressureBBar !== undefined) {
          lines.push(`Chambers: A=${st.pressureABar.toFixed(2)} bar | B=${st.pressureBBar.toFixed(2)} bar`);
        }
        if (st.vacuumBar !== undefined) lines.push(`Vacuum: ${st.vacuumBar.toFixed(2)} bar`);
        if (st.flowLMin !== undefined && Math.abs(st.flowLMin) > 0.01) lines.push(`Flow: ${st.flowLMin.toFixed(1)} L/min`);
        if (st.voltageV !== undefined) lines.push(`Voltage: ${st.voltageV.toFixed(2)} V | Current: ${(st.currentA ?? 0).toFixed(3)} A`);
        if (st.rpm !== undefined) lines.push(`Speed: ${st.rpm.toFixed(0)} RPM`);
        if (st.activeStep) lines.push(`GRAFCET Active: ${(st.stepTimeS ?? 0).toFixed(2)} s`);
      }
    } else {
      const wireHit = this.hitTestWire(this.cursorWorld, 3.2);
      if (wireHit) {
        const ws = snapshot.wires[wireHit.id];
        lines.push(`Line ${wireHit.label || wireHit.id} (${wireHit.domain})`);
        if (ws) {
          if (ws.pressureBar !== undefined) lines.push(`P = ${ws.pressureBar.toFixed(2)} bar | Q = ${(ws.flowLMin ?? 0).toFixed(1)} L/min`);
          if (ws.voltageV !== undefined) lines.push(`U = ${ws.voltageV.toFixed(2)} V | I = ${(ws.currentA ?? 0).toFixed(3)} A`);
          if (ws.digitalHigh !== undefined) lines.push(`Logic: ${ws.digitalHigh ? 'HIGH (1)' : 'LOW (0)'}`);
        }
      }
    }
    if (lines.length <= 1) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    const padX = 8;
    const padY = 6;
    const lineH = 15;
    const boxW = Math.max(...lines.map((l) => ctx.measureText(l).width)) + padX * 2;
    const boxH = lines.length * lineH + padY * 2;
    let bx = this.cursorScreen!.x + 14;
    let by = this.cursorScreen!.y + 14;
    if (bx + boxW > viewW - 8) bx = Math.max(8, this.cursorScreen!.x - boxW - 10);
    if (by + boxH > viewH - 8) by = Math.max(8, this.cursorScreen!.y - boxH - 10);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1;
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeRect(bx, by, boxW, boxH);
    for (let i = 0; i < lines.length; i++) {
      ctx.fillStyle = i === 0 ? '#38bdf8' : '#f1f5f9';
      ctx.fillText(lines[i]!, bx + padX, by + padY + (i + 1) * lineH - 3);
    }
    ctx.restore();
  }

  getCursorWorld(): Point2D {
    return this.cursorWorld;
  }
}
