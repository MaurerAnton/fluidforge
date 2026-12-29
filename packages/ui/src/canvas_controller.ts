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
  onMutateProject: (label: string, mutator: (project: FluidForgeProject) => void) => void;
  onSimManualInput: (componentId: string, active: boolean, latched?: boolean) => void;
  onStatusText: (text: string) => void;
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
  private hoveredPort: { componentId: string; portId: string; world: Point2D } | null = null;
  private pendingWire: PendingWire | null = null;
  private cursorWorld: Point2D = { x: 0, y: 0 };

  private draggingPan = false;
  private panStartScreen: Point2D = { x: 0, y: 0 };
  private panStartOffset: Point2D = { x: 0, y: 0 };

  private draggingComp: { id: string; startWorld: Point2D; origX: number; origY: number; moved: boolean } | null = null;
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
    this.render();
  }

  getSelectedComponentId(): string | null {
    return this.selectedComponentId;
  }

  getZoomPct(): number {
    return Math.round((this.zoom / 3.2) * 100);
  }

  zoomBy(factor: number, anchorScreen?: Point2D): void {
    const rect = this.canvas.getBoundingClientRect();
    const sx = anchorScreen ? anchorScreen.x : rect.width / 2;
    const sy = anchorScreen ? anchorScreen.y : rect.height / 2;
    const worldBefore = this.screenToWorld(sx, sy);
    this.zoom = Math.max(0.6, Math.min(20, this.zoom * factor));
    this.offsetX = sx - worldBefore.x * this.zoom;
    this.offsetY = sy - worldBefore.y * this.zoom;
    this.render();
  }

  zoomFit(): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(300, rect.width);
    const h = Math.max(200, rect.height);
    const page = this.cb.getActivePage();
    const pageW = Math.max(100, page.drawingFrame.widthMm);
    const pageH = Math.max(80, page.drawingFrame.heightMm);
    const pad = 24;
    this.zoom = Math.max(0.6, Math.min((w - pad * 2) / pageW, (h - pad * 2) / pageH));
    this.offsetX = (w - pageW * this.zoom) / 2;
    this.offsetY = (h - pageH * this.zoom) / 2;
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

  private hitTestPort(world: Point2D, maxDistMm = 4.0): { componentId: string; port: PortSpec; world: Point2D } | null {
    const page = this.cb.getActivePage();
    let best: { componentId: string; port: PortSpec; world: Point2D } | null = null;
    let bestDist = maxDistMm;
    for (const comp of page.components) {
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

  private hitTestComponent(world: Point2D): ComponentInstance | null {
    const page = this.cb.getActivePage();
    // Reverse order so topmost component wins
    for (let i = page.components.length - 1; i >= 0; i--) {
      const c = page.components[i]!;
      const margin = 2;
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

      // Select / Drag component
      const compHit = this.hitTestComponent(world);
      if (compHit) {
        this.selectedComponentId = compHit.id;
        this.cb.onSelectComponent(compHit.id);
        this.draggingComp = {
          id: compHit.id,
          startWorld: world,
          origX: compHit.x,
          origY: compHit.y,
          moved: false,
        };
      } else {
        this.selectedComponentId = null;
        this.cb.onSelectComponent(null);
      }
      this.render();
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const world = this.screenToWorld(sx, sy);
      this.cursorWorld = world;

      if (this.draggingPan) {
        this.offsetX = this.panStartOffset.x + (sx - this.panStartScreen.x);
        this.offsetY = this.panStartOffset.y + (sy - this.panStartScreen.y);
        this.render();
        return;
      }

      if (this.draggingComp && !this.cb.isSimulating()) {
        const dx = world.x - this.draggingComp.startWorld.x;
        const dy = world.y - this.draggingComp.startWorld.y;
        if (Math.hypot(dx, dy) > 0.5) {
          this.draggingComp.moved = true;
          const page = this.cb.getActivePage();
          const comp = page.components.find((c) => c.id === this.draggingComp!.id);
          if (comp) {
            comp.x = this.snap(this.draggingComp.origX + dx);
            comp.y = this.snap(this.draggingComp.origY + dy);
            // Re-route attached wires smoothly
            for (const w of page.wires) {
              if (w.from.componentId === comp.id || w.to.componentId === comp.id) {
                w.waypoints = routeWireOnPage(page, w.from, w.to);
              }
            }
          }
          this.render();
        }
        return;
      }

      const portHit = this.hitTestPort(world);
      this.hoveredPort = portHit ? { componentId: portHit.componentId, portId: portHit.port.id, world: portHit.world } : null;
      if (this.pendingWire || this.tool === 'wire' || this.tool === 'place') {
        this.render();
      }
    });

    window.addEventListener('pointerup', () => {
      if (this.draggingPan) {
        this.draggingPan = false;
        this.canvas.style.cursor = this.tool === 'pan' ? 'grab' : 'default';
      }
      if (this.draggingComp) {
        const drag = this.draggingComp;
        this.draggingComp = null;
        if (drag.moved) {
          const page = this.cb.getActivePage();
          const comp = page.components.find((c) => c.id === drag.id);
          if (comp) {
            const nx = comp.x;
            const ny = comp.y;
            this.cb.onMutateProject(`Move ${comp.designation}`, (proj) => {
              const p = proj.pages.find((x) => x.id === page.id);
              const c = p?.components.find((x) => x.id === drag.id);
              if (p && c) {
                c.x = nx;
                c.y = ny;
                for (const w of p.wires) {
                  if (w.from.componentId === c.id || w.to.componentId === c.id) {
                    w.waypoints = routeWireOnPage(p, w.from, w.to);
                  }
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
      selectedIds: this.selectedComponentId ? [this.selectedComponentId] : undefined,
    });

    // Draw hovered port ring & live orthogonal rubber-band wire preview
    if (this.hoveredPort && !this.cb.isSimulating()) {
      ctx.save();
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.arc(this.hoveredPort.world.x, this.hoveredPort.world.y, 1.8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (this.pendingWire) {
      ctx.save();
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 0.5;
      ctx.setLineDash([1.5, 1.5]);
      ctx.beginPath();
      ctx.moveTo(this.pendingWire.startWorld.x, this.pendingWire.startWorld.y);
      ctx.lineTo(this.cursorWorld.x, this.pendingWire.startWorld.y);
      ctx.lineTo(this.cursorWorld.x, this.cursorWorld.y);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }
}
