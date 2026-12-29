// SPDX-License-Identifier: AGPL-3.0-only
// FluidForge Studio — Full Interactive Multi-Domain CAD & Real-Time Engineering Simulator Application.

import type {
  CircuitPage,
  ComponentSpec,
  Domain,
  FluidForgeProject,
  SimulationSnapshot,
} from '../../core/src/types.ts';
import {
  COMPONENT_CATALOG,
  createComponentInstance,
  createEmptyPage,
  createEmptyProject,
  deserializeProject,
  HistoryManager,
  searchCatalog,
  serializeProject,
} from '../../core/src/index.ts';
import {
  buildComponentPrimitives,
  LIGHT_THEME,
  renderPrimitivesToSvg,
} from '../../symbols/src/index.ts';
import { SimulationEngine } from '../../physics/src/index.ts';
import {
  exportPageToCircBytes,
  exportPageToDxf,
  exportPageToSvg,
  exportProjectToFsprjBytes,
  exportProjectToPdf,
  importCircOrFsprj,
  importDxfAnnotations,
} from '../../formats/src/index.ts';
import { getExampleProject, listExamples } from '../../examples/src/index.ts';
import { SchematicCanvasController, type EditorTool } from './canvas_controller.ts';
import { renderInspectorPanel } from './inspector.ts';
import { WorkbenchDockController, type DockTabId } from './dock_panels.ts';

interface DesktopApi {
  isDesktop?: boolean;
  openFile: () => Promise<{ name: string; bytes: number[] } | null>;
  saveFile: (defaultName: string, bytes: number[]) => Promise<boolean>;
  onMenuAction: (cb: (action: string) => void) => () => void;
}

declare global {
  interface Window {
    fluidforgeDesktop?: DesktopApi;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string>,
  children?: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
  }
  if (children) {
    for (const ch of children) {
      node.append(typeof ch === 'string' ? document.createTextNode(ch) : ch);
    }
  }
  return node;
}

class FluidForgeApp {
  private root: HTMLElement;
  private project: FluidForgeProject;
  private history: HistoryManager<FluidForgeProject>;
  private engine: SimulationEngine;
  private snapshot: SimulationSnapshot | null = null;

  private simRunning = false;
  private simPaused = false;
  private rafId: number | null = null;
  private lastFrameMs = 0;

  private darkTheme = false;
  private showGrid = true;
  private snapGridMm = 2;
  private showValues = true;
  private dockCollapsed = false;
  private activeDomainFilter: Domain | 'all' = 'all';
  private paletteQuery = '';
  private selectedComponentId: string | null = null;
  private selectedWireId: string | null = null;

  private canvasController!: SchematicCanvasController;
  private dockController!: WorkbenchDockController;

  // Dynamic DOM references
  private pageTabsEl!: HTMLElement;
  private paletteListEl!: HTMLElement;
  private inspectorBodyEl!: HTMLElement;
  private dockEl!: HTMLElement;
  private dockBodyEl!: HTMLElement;
  private simTimeEl!: HTMLElement;
  private simPillEl!: HTMLElement;
  private statusLeftEl!: HTMLElement;
  private statusRightEl!: HTMLElement;
  private zoomLabelEl!: HTMLElement;
  private toolBtns = new Map<EditorTool, HTMLButtonElement>();
  private dockTabBtns = new Map<DockTabId, HTMLButtonElement>();

  constructor(root: HTMLElement) {
    this.root = root;
    const examples = listExamples();
    this.project = examples.length > 0 ? getExampleProject(examples[0]!.id) : createEmptyProject({ name: 'Untitled Circuit' });
    this.history = new HistoryManager(this.project);
    this.engine = new SimulationEngine(this.project, this.project.activePageId);

    this.buildLayout();
    this.refreshAllUi();
    this.canvasController.zoomFit();
    this.bindKeyboardShortcuts();
    this.bindDesktopMenu();
  }

  private getActivePage(): CircuitPage {
    return this.project.pages.find((p) => p.id === this.project.activePageId) ?? this.project.pages[0]!;
  }

  private rebuildEngine(): void {
    this.stopSimulation(false);
    this.engine = new SimulationEngine(this.project, this.project.activePageId);
    this.snapshot = null;
  }

  private mutateProject(label: string, mutator: (proj: FluidForgeProject) => void): void {
    if (this.simRunning) {
      this.stopSimulation(false);
    }
    mutator(this.project);
    this.project.updatedAt = new Date().toISOString();
    this.history.push(this.project, label);
    this.engine = new SimulationEngine(this.project, this.project.activePageId);
    this.snapshot = null;
    this.refreshAllUi();
  }

  private loadNewProject(nextProject: FluidForgeProject, statusMsg: string): void {
    this.stopSimulation(false);
    this.project = nextProject;
    this.selectedComponentId = null;
    this.history.clear(this.project);
    this.engine = new SimulationEngine(this.project, this.project.activePageId);
    this.snapshot = null;
    this.canvasController.setSelectedComponentId(null);
    this.refreshAllUi();
    this.canvasController.zoomFit();
    this.setStatus(statusMsg);
  }

  private setStatus(text: string): void {
    if (this.statusLeftEl) this.statusLeftEl.textContent = text;
  }

  private buildLayout(): void {
    this.root.innerHTML = '';
    const shell = el('div', { class: 'ff-shell' });

    // === 1. TOP RIBBON TOOLBAR ===
    const topbar = el('header', { class: 'ff-topbar' });
    topbar.append(
      el('div', { class: 'ff-brand' }, ['FluidForge', el('span', { class: 'ff-brand-badge' }, ['FOSS AGPL-3.0'])])
    );

    // File group
    const fileGrp = el('div', { class: 'ff-toolbar-group' });
    fileGrp.append(
      this.makeButton('New', () => this.loadNewProject(createEmptyProject({ name: 'New Project' }), 'Created new blank project'), 'btn-new'),
      this.makeButton('Examples', () => this.openExamplesModal(), 'btn-examples', 'primary'),
      this.makeButton('Import', () => this.triggerFileImport(), 'btn-import'),
      this.makeButton('Save .ffprj', () => this.downloadText(`${this.safeFileName()}.ffprj`, serializeProject(this.project), 'application/json'), 'btn-save')
    );

    // Export dropdown button
    const expSel = el('select', { class: 'ff-select', 'data-testid': 'select-export', title: 'Export schematic or project' }, [
      el('option', { value: '' }, ['Export...']),
      el('option', { value: 'svg' }, ['Export SVG']),
      el('option', { value: 'pdf' }, ['Export Vector PDF']),
      el('option', { value: 'dxf' }, ['Export AutoCAD DXF']),
      el('option', { value: 'circ' }, ['Export FluidSIM .circ']),
      el('option', { value: 'fsprj' }, ['Export FluidSIM .fsprj']),
    ]);
    expSel.addEventListener('change', async () => {
      const val = expSel.value;
      expSel.value = '';
      await this.handleExport(val);
    });
    fileGrp.append(expSel);
    topbar.append(fileGrp);

    // Edit & CAD tool group
    const toolGrp = el('div', { class: 'ff-toolbar-group' });
    const undoBtn = this.makeButton('Undo', () => this.doUndo(), 'btn-undo');
    const redoBtn = this.makeButton('Redo', () => this.doRedo(), 'btn-redo');
    const selBtn = this.makeButton('Select', () => this.setTool('select'), 'btn-tool-select', 'active');
    const wireBtn = this.makeButton('Wire', () => this.setTool('wire'), 'btn-tool-wire');
    const panBtn = this.makeButton('Pan', () => this.setTool('pan'), 'btn-tool-pan');
    const rotBtn = this.makeButton('Rotate 90°', () => this.rotateSelected(), 'btn-rotate');
    const mirBtn = this.makeButton('Mirror H', () => this.mirrorSelected(), 'btn-mirror');
    const alignLBtn = this.makeButton('Align L', () => this.canvasController.alignSelected('left'), 'btn-align-left');
    const alignTBtn = this.makeButton('Align T', () => this.canvasController.alignSelected('top'), 'btn-align-top');
    const annotSel = el('select', { class: 'ff-select', 'data-testid': 'select-annotate', title: 'Add graphical annotation' }, [
      el('option', { value: '' }, ['+ Annot...']),
      el('option', { value: 'text' }, ['Text Note']),
      el('option', { value: 'rect' }, ['Rectangle Box']),
      el('option', { value: 'circle' }, ['Circle Marker']),
      el('option', { value: 'dimension' }, ['Dimension Callout']),
    ]);
    annotSel.addEventListener('change', () => {
      const kind = annotSel.value;
      annotSel.value = '';
      if (kind) this.addAnnotation(kind as 'text' | 'rect' | 'circle' | 'dimension');
    });
    this.toolBtns.set('select', selBtn);
    this.toolBtns.set('wire', wireBtn);
    this.toolBtns.set('pan', panBtn);
    toolGrp.append(undoBtn, redoBtn, selBtn, wireBtn, panBtn, rotBtn, mirBtn, alignLBtn, alignTBtn, annotSel);
    topbar.append(toolGrp);

    // Simulation transport group
    const simGrp = el('div', { class: 'ff-toolbar-group' });
    simGrp.append(
      this.makeButton('▶ Play', () => this.startSimulation(), 'btn-sim-play', 'success'),
      this.makeButton('⏸ Pause', () => this.pauseSimulation(), 'btn-sim-pause'),
      this.makeButton('■ Stop', () => this.stopSimulation(true), 'btn-sim-stop', 'danger'),
      this.makeButton('⏭ Step', () => this.singleStep(), 'btn-sim-step'),
      this.makeButton('⏩ Next State', () => this.stepUntilStateChange(), 'btn-sim-next-state')
    );
    topbar.append(simGrp);

    // View & Theme group
    const viewGrp = el('div', { class: 'ff-toolbar-group' });
    viewGrp.append(
      this.makeButton('Fit', () => { this.canvasController.zoomFit(); this.updateZoomHud(); }, 'btn-zoom-fit'),
      this.makeButton('Grid', () => { this.showGrid = !this.showGrid; this.canvasController.render(); }, 'btn-grid'),
      this.makeButton('Values', () => { this.showValues = !this.showValues; this.canvasController.render(); }, 'btn-values'),
      this.makeButton('Layers', () => this.openLayersModal(), 'btn-layers'),
      this.makeButton('Theme', () => this.toggleTheme(), 'btn-theme')
    );
    topbar.append(viewGrp);
    shell.append(topbar);

    // === 2. SECONDARY PAGE & TELEMETRY SUBBAR ===
    const subbar = el('div', { class: 'ff-subbar' });
    this.pageTabsEl = el('div', { class: 'ff-page-tabs' });
    const simStatus = el('div', { class: 'ff-sim-status' });
    this.simPillEl = el('span', { class: 'ff-status-pill', 'data-testid': 'sim-state-pill' }, ['EDIT']);
    this.simTimeEl = el('span', { 'data-testid': 'sim-time' }, ['t = 0.000 s']);
    simStatus.append(this.simPillEl, this.simTimeEl);
    subbar.append(this.pageTabsEl, simStatus);
    shell.append(subbar);

    // === 3. MAIN 3-COLUMN WORKBENCH ===
    const workbench = el('div', { class: 'ff-workbench' });

    // 3a. Left Component Library Palette
    const sidebar = el('aside', { class: 'ff-sidebar' });
    sidebar.append(el('div', { class: 'ff-panel-header' }, ['Component Library (165)']));
    const searchBox = el('div', { class: 'ff-palette-search' });
    const searchInp = el('input', {
      class: 'ff-input',
      type: 'search',
      placeholder: 'Search valves, cylinders, relays, PLC...',
      'data-testid': 'palette-search',
    });
    searchInp.addEventListener('input', () => {
      this.paletteQuery = searchInp.value;
      this.renderPalette();
    });

    const pills = el('div', { class: 'ff-domain-pills' });
    const domains: Array<{ id: Domain | 'all'; label: string }> = [
      { id: 'all', label: 'All' },
      { id: 'pneumatic', label: 'Pneu' },
      { id: 'hydraulic', label: 'Hyd' },
      { id: 'electric', label: 'Elec' },
      { id: 'digital', label: 'Dig' },
      { id: 'grafcet', label: 'GRAFCET' },
      { id: 'plc', label: 'PLC' },
    ];
    for (const d of domains) {
      const pBtn = el('button', { class: `ff-pill ${d.id === 'all' ? 'active' : ''}` }, [d.label]);
      pBtn.addEventListener('click', () => {
        this.activeDomainFilter = d.id;
        for (const ch of Array.from(pills.children)) ch.classList.remove('active');
        pBtn.classList.add('active');
        this.renderPalette();
      });
      pills.append(pBtn);
    }
    searchBox.append(searchInp, pills);
    this.paletteListEl = el('div', { class: 'ff-palette-list' });
    sidebar.append(searchBox, this.paletteListEl);

    // 3b. Center Schematic Canvas + Bottom Dock
    const center = el('main', { class: 'ff-center' });
    const canvasWrap = el('div', { class: 'ff-canvas-wrap' });
    const canvas = el('canvas', { class: 'ff-canvas' });
    const hud = el('div', { class: 'ff-canvas-hud' });
    const zoomOutBtn = this.makeButton('−', () => { this.canvasController.zoomBy(1 / 1.2); this.updateZoomHud(); });
    this.zoomLabelEl = el('span', {}, ['100%']);
    const zoomInBtn = this.makeButton('+', () => { this.canvasController.zoomBy(1.2); this.updateZoomHud(); });
    hud.append(zoomOutBtn, this.zoomLabelEl, zoomInBtn);
    canvasWrap.append(canvas, hud);

    this.dockEl = el('section', { class: 'ff-dock' });
    const dockHeader = el('div', { class: 'ff-dock-tabs' });
    const tabList = el('div', { class: 'ff-dock-tab-list' });
    const dockTabs: Array<{ id: DockTabId; label: string }> = [
      { id: 'oscilloscope', label: 'Oscilloscope' },
      { id: 'state', label: 'State Diagram' },
      { id: 'displacement', label: 'Displacement-Step' },
      { id: 'grafcet', label: 'GRAFCET' },
      { id: 'plc', label: 'PLC (ST/LD)' },
      { id: 'faults', label: 'Faults & Diagnosis' },
      { id: 'erc', label: 'ERC Check' },
      { id: 'bom', label: 'BOM & Reports' },
    ];
    for (const dt of dockTabs) {
      const tb = el('button', {
        class: `ff-dock-tab ${dt.id === 'oscilloscope' ? 'active' : ''}`,
        'data-testid': `tab-${dt.id}`,
      }, [dt.label]);
      tb.addEventListener('click', () => this.selectDockTab(dt.id));
      this.dockTabBtns.set(dt.id, tb);
      tabList.append(tb);
    }
    const collapseBtn = this.makeButton('▾', () => {
      this.dockCollapsed = !this.dockCollapsed;
      this.dockEl.classList.toggle('collapsed', this.dockCollapsed);
      collapseBtn.textContent = this.dockCollapsed ? '▴' : '▾';
      setTimeout(() => this.canvasController.render(), 40);
    });
    dockHeader.append(tabList, collapseBtn);
    this.dockBodyEl = el('div', { class: 'ff-dock-body' });
    this.dockEl.append(dockHeader, this.dockBodyEl);

    center.append(canvasWrap, this.dockEl);

    // 3c. Right Properties & Configurator Inspector
    const inspector = el('aside', { class: 'ff-inspector' });
    inspector.append(el('div', { class: 'ff-panel-header' }, ['Properties & Configurator']));
    this.inspectorBodyEl = el('div', { class: 'ff-inspector-body' });
    inspector.append(this.inspectorBodyEl);

    workbench.append(sidebar, center, inspector);
    shell.append(workbench);

    // === 4. FOOTER STATUS BAR ===
    const statusbar = el('footer', { class: 'ff-statusbar' });
    this.statusLeftEl = el('span', {}, ['Ready — Select an example or drag components onto the schematic.']);
    this.statusRightEl = el('span', {}, ['FluidForge v1.0.0 • GNU AGPL-3.0-only']);
    statusbar.append(this.statusLeftEl, this.statusRightEl);
    shell.append(statusbar);

    this.root.append(shell);

    // Initialize controllers
    this.dockController = new WorkbenchDockController(this.dockBodyEl);
    this.canvasController = new SchematicCanvasController(canvas, {
      getProject: () => this.project,
      getActivePage: () => this.getActivePage(),
      getSnapshot: () => this.snapshot,
      isSimulating: () => this.simRunning || this.simPaused,
      isDarkTheme: () => this.darkTheme,
      getShowGrid: () => this.showGrid,
      getSnapGridMm: () => this.snapGridMm,
      getShowValues: () => this.showValues,
      onSelectComponent: (id) => {
        this.selectedComponentId = id;
        if (id) this.selectedWireId = null;
        this.refreshInspector();
      },
      onSelectWire: (wireId) => {
        this.selectedWireId = wireId;
      },
      onMutateProject: (label, fn) => this.mutateProject(label, fn),
      onSimManualInput: (compId, active) => {
        this.engine.setManualInput(compId, active);
        if (this.simPaused) {
          this.snapshot = this.engine.step();
          this.refreshLiveSimulationViews();
        }
      },
      onStatusText: (msg) => this.setStatus(msg),
    });
  }

  private makeButton(label: string, onClick: () => void, testId?: string, variant?: string): HTMLButtonElement {
    const attrs: Record<string, string> = { class: `ff-btn${variant ? ` ${variant}` : ''}`, type: 'button' };
    if (testId) attrs['data-testid'] = testId;
    const b = el('button', attrs, [label]);
    b.addEventListener('click', onClick);
    return b;
  }

  private setTool(tool: EditorTool, placeTypeId: string | null = null): void {
    this.canvasController.setTool(tool, placeTypeId);
    for (const [t, b] of this.toolBtns) {
      b.classList.toggle('active', t === tool);
    }
  }

  private selectDockTab(tab: DockTabId): void {
    this.dockController.setActiveTab(tab);
    if (this.dockCollapsed) {
      this.dockCollapsed = false;
      this.dockEl.classList.remove('collapsed');
    }
    for (const [id, b] of this.dockTabBtns) {
      b.classList.toggle('active', id === tab);
    }
    this.refreshDock();
  }

  private refreshAllUi(): void {
    this.renderPageTabs();
    this.renderPalette();
    this.refreshInspector();
    this.refreshDock();
    this.updateSimStatusUi();
    this.updateZoomHud();
    this.canvasController.render();
  }

  private renderPageTabs(): void {
    this.pageTabsEl.innerHTML = '';
    for (const p of this.project.pages) {
      const btn = el('button', { class: `ff-page-tab ${p.id === this.project.activePageId ? 'active' : ''}` }, [
        `${p.pageNumber}. ${p.name}`,
      ]);
      btn.addEventListener('click', () => {
        this.project.activePageId = p.id;
        this.selectedComponentId = null;
        this.rebuildEngine();
        this.canvasController.setSelectedComponentId(null);
        this.refreshAllUi();
        this.canvasController.zoomFit();
      });
      this.pageTabsEl.append(btn);
    }
    const addBtn = el('button', { class: 'ff-page-tab', title: 'Add schematic page' }, ['+ Page']);
    addBtn.addEventListener('click', () => {
      this.mutateProject('Add Page', (proj) => {
        const nextNum = proj.pages.length + 1;
        const page = createEmptyPage({ name: `Sheet ${nextNum}`, pageNumber: nextNum });
        proj.pages.push(page);
        proj.activePageId = page.id;
      });
      this.canvasController.zoomFit();
    });
    this.pageTabsEl.append(addBtn);
  }

  private renderPalette(): void {
    this.paletteListEl.innerHTML = '';
    const domain = this.activeDomainFilter === 'all' ? undefined : this.activeDomainFilter;
    const specs: ComponentSpec[] = this.paletteQuery.trim()
      ? searchCatalog(this.paletteQuery, domain)
      : Object.values(COMPONENT_CATALOG).filter((s) => !domain || s.domain === domain);

    const grouped = new Map<string, ComponentSpec[]>();
    for (const s of specs) {
      const key = `${s.domain.toUpperCase()} — ${s.category}`;
      const list = grouped.get(key) ?? [];
      list.push(s);
      grouped.set(key, list);
    }

    for (const [cat, items] of grouped) {
      this.paletteListEl.append(el('div', { class: 'ff-category-title' }, [cat]));
      for (const spec of items) {
        const card = el('div', { class: 'ff-comp-card', draggable: 'true', title: spec.description });

        // Crisp mini SVG symbol preview
        const preview = el('div', { class: 'ff-comp-preview' });
        const dummy = createComponentInstance(spec.typeId, 0, 0, []);
        const prims = buildComponentPrimitives(dummy, undefined, LIGHT_THEME);
        const svgStr = renderPrimitivesToSvg(prims, { width: dummy.width, height: dummy.height, background: 'transparent' });
        preview.innerHTML = svgStr.replace('<svg ', '<svg style="width:100%;height:100%;" ');

        const meta = el('div', { class: 'ff-comp-meta' }, [
          el('div', { class: 'ff-comp-name' }, [spec.name]),
          el('div', { class: 'ff-comp-std' }, [spec.standardRef]),
        ]);
        card.append(preview, meta);

        card.addEventListener('dragstart', (e) => {
          e.dataTransfer?.setData('text/fluidforge-typeid', spec.typeId);
        });
        card.addEventListener('click', () => {
          this.setTool('place', spec.typeId);
          this.setStatus(`Click on schematic to place ${spec.name} (Esc to cancel)`);
        });
        this.paletteListEl.append(card);
      }
    }
  }

  private refreshInspector(): void {
    const page = this.getActivePage();
    const comp = this.selectedComponentId
      ? (page.components.find((c) => c.id === this.selectedComponentId) ?? null)
      : null;
    const rt = comp ? this.snapshot?.components[comp.id] : undefined;
    renderInspectorPanel(this.inspectorBodyEl, this.project, page, comp, rt, {
      onMutateProject: (label, fn) => this.mutateProject(label, fn),
      onDeleteComponent: (id) => this.deleteComponent(id),
    });
  }

  private refreshDock(): void {
    this.dockController.renderFull(
      this.project,
      this.getActivePage(),
      this.snapshot,
      this.engine.getFaultManager(),
      this.darkTheme,
      {
        onSelectComponent: (id) => {
          this.selectedComponentId = id;
          this.canvasController.setSelectedComponentId(id);
          this.refreshInspector();
        },
        onMutateProject: (label, fn) => this.mutateProject(label, fn),
        onDownloadText: (name, content, mime) => this.downloadText(name, content, mime),
        onFaultChanged: () => {
          this.refreshDock();
          this.canvasController.render();
        },
        onStatusText: (msg) => this.setStatus(msg),
      }
    );
  }

  private updateSimStatusUi(): void {
    const t = this.snapshot?.timeS ?? 0;
    this.simTimeEl.textContent = `t = ${t.toFixed(3)} s`;
    this.simPillEl.className = 'ff-status-pill';
    if (this.simRunning) {
      this.simPillEl.textContent = 'SIMULATING';
      this.simPillEl.classList.add('running');
    } else if (this.simPaused) {
      this.simPillEl.textContent = 'PAUSED';
      this.simPillEl.classList.add('paused');
    } else {
      this.simPillEl.textContent = 'EDIT';
    }
    const page = this.getActivePage();
    this.statusRightEl.textContent = `${page.components.length} components • ${page.wires.length} wires • AGPL-3.0-only`;
  }

  private updateZoomHud(): void {
    this.zoomLabelEl.textContent = `${this.canvasController.getZoomPct()}%`;
  }

  private startSimulation(): void {
    if (this.simRunning) return;
    if (!this.simPaused) {
      this.engine = new SimulationEngine(this.project, this.project.activePageId);
      this.canvasController.clearSimulationHolds();
    }
    this.simRunning = true;
    this.simPaused = false;
    this.lastFrameMs = performance.now();
    this.updateSimStatusUi();
    this.setStatus('Simulation running — click pushbuttons, switches, or manual valve overrides directly on the canvas (Shift+Click to latch).');

    const loop = (now: number): void => {
      if (!this.simRunning) return;
      const elapsedS = Math.min(0.05, Math.max(0.002, (now - this.lastFrameMs) / 1000));
      this.lastFrameMs = now;
      const slow = Math.max(1, this.project.simulationSettings.slowMotionFactor || 1);
      const dt = Math.max(0.001, this.project.simulationSettings.timeStepS || 0.002);
      const subCount = Math.max(1, Math.min(12, Math.round((elapsedS / slow) / dt)));
      for (let i = 0; i < subCount; i++) {
        this.snapshot = this.engine.step(dt);
        if (this.snapshot.paused) {
          this.pauseSimulation();
          this.setStatus('Simulation paused by GRAFCET monitoring assertion.');
          return;
        }
      }
      this.refreshLiveSimulationViews();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  private pauseSimulation(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.simRunning = false;
    this.simPaused = true;
    this.updateSimStatusUi();
    this.refreshDock();
    this.refreshInspector();
  }

  private stopSimulation(resetView: boolean): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.simRunning = false;
    this.simPaused = false;
    this.canvasController?.clearSimulationHolds();
    this.engine?.reset();
    this.snapshot = null;
    if (resetView) {
      this.updateSimStatusUi();
      this.refreshInspector();
      this.refreshDock();
      this.canvasController.render();
      this.setStatus('Simulation stopped and reset.');
    }
  }

  private singleStep(): void {
    if (this.simRunning) this.pauseSimulation();
    if (!this.simPaused) {
      this.engine = new SimulationEngine(this.project, this.project.activePageId);
      this.simPaused = true;
    }
    this.snapshot = this.engine.step();
    this.refreshLiveSimulationViews();
    this.refreshDock();
    this.setStatus(`Single step executed (t = ${this.snapshot.timeS.toFixed(3)} s).`);
  }

  private stepUntilStateChange(): void {
    if (this.simRunning) this.pauseSimulation();
    if (!this.simPaused) {
      this.engine = new SimulationEngine(this.project, this.project.activePageId);
      this.simPaused = true;
    }
    const res = this.engine.stepUntilStateChange(1500);
    this.snapshot = res.snapshot;
    this.refreshLiveSimulationViews();
    this.refreshDock();
    this.setStatus(
      res.changed
        ? `State change detected after ${res.stepsExecuted} steps (t = ${this.snapshot.timeS.toFixed(3)} s).`
        : `Advanced ${res.stepsExecuted} steps (t = ${this.snapshot.timeS.toFixed(3)} s, steady state).`
    );
  }

  private refreshLiveSimulationViews(): void {
    this.updateSimStatusUi();
    this.canvasController.render();
    this.dockController.refreshLivePlots(this.getActivePage(), this.snapshot, this.darkTheme);
    if (this.selectedComponentId) {
      this.refreshInspector();
    }
  }

  private deleteSelection(): void {
    const pageId = this.getActivePage().id;
    const compIds = this.canvasController.getSelectedComponentIds();
    if (compIds.length > 0) {
      const idSet = new Set(compIds);
      this.mutateProject(`Delete ${compIds.length} component(s)`, (proj) => {
        const p = proj.pages.find((x) => x.id === pageId);
        if (!p) return;
        p.components = p.components.filter((c) => !idSet.has(c.id));
        p.wires = p.wires.filter((w) => !idSet.has(w.from.componentId) && !idSet.has(w.to.componentId));
      });
      this.selectedComponentId = null;
      this.canvasController.setSelectedComponentId(null);
      return;
    }
    if (this.selectedWireId) {
      const wid = this.selectedWireId;
      this.mutateProject('Delete wire', (proj) => {
        const p = proj.pages.find((x) => x.id === pageId);
        if (!p) return;
        p.wires = p.wires.filter((w) => w.id !== wid);
      });
      this.selectedWireId = null;
      this.canvasController.setSelectedWireId(null);
      this.setStatus('Deleted selected wire.');
    }
  }

  private deleteComponent(compId: string): void {
    const pageId = this.getActivePage().id;
    this.mutateProject('Delete component', (proj) => {
      const p = proj.pages.find((x) => x.id === pageId);
      if (!p) return;
      p.components = p.components.filter((c) => c.id !== compId);
      p.wires = p.wires.filter((w) => w.from.componentId !== compId && w.to.componentId !== compId);
    });
    this.selectedComponentId = null;
    this.canvasController.setSelectedComponentId(null);
  }

  private rotateSelected(): void {
    if (!this.selectedComponentId) return;
    const id = this.selectedComponentId;
    const pageId = this.getActivePage().id;
    this.mutateProject('Rotate component', (proj) => {
      const c = proj.pages.find((p) => p.id === pageId)?.components.find((x) => x.id === id);
      if (c) c.rotation = ((c.rotation + 90) % 360) as 0 | 90 | 180 | 270;
    });
  }

  private mirrorSelected(): void {
    if (!this.selectedComponentId) return;
    const id = this.selectedComponentId;
    const pageId = this.getActivePage().id;
    this.mutateProject('Mirror component', (proj) => {
      const c = proj.pages.find((p) => p.id === pageId)?.components.find((x) => x.id === id);
      if (c) c.mirrorX = !c.mirrorX;
    });
  }

  private addAnnotation(kind: 'text' | 'rect' | 'circle' | 'dimension'): void {
    const pageId = this.getActivePage().id;
    const offset = this.getActivePage().annotations.length * 8;
    if (kind === 'text') {
      const label = window.prompt('Enter schematic annotation text:', 'Note');
      if (!label || !label.trim()) return;
      this.mutateProject('Add text annotation', (proj) => {
        const p = proj.pages.find((x) => x.id === pageId);
        if (!p) return;
        p.annotations.push({
          id: `txt_${Date.now()}`,
          kind: 'text',
          layerId: 'layer-annotation',
          x: 22,
          y: 18 + offset,
          text: label.trim(),
          fontSize: 4,
        });
      });
    } else if (kind === 'rect') {
      this.mutateProject('Add rectangle annotation', (proj) => {
        const p = proj.pages.find((x) => x.id === pageId);
        if (!p) return;
        p.annotations.push({
          id: `rect_${Date.now()}`,
          kind: 'rect',
          layerId: 'layer-annotation',
          x: 24 + offset,
          y: 22,
          width: 45,
          height: 25,
          stroke: '#475569',
          strokeWidth: 0.5,
        });
      });
    } else if (kind === 'circle') {
      this.mutateProject('Add circle annotation', (proj) => {
        const p = proj.pages.find((x) => x.id === pageId);
        if (!p) return;
        p.annotations.push({
          id: `circ_${Date.now()}`,
          kind: 'circle',
          layerId: 'layer-annotation',
          x: 40 + offset,
          y: 35,
          r: 10,
          stroke: '#2563eb',
          strokeWidth: 0.5,
        });
      });
    } else if (kind === 'dimension') {
      this.mutateProject('Add dimension callout', (proj) => {
        const p = proj.pages.find((x) => x.id === pageId);
        if (!p) return;
        p.annotations.push({
          id: `dim_${Date.now()}`,
          kind: 'dimension',
          layerId: 'layer-annotation',
          x: 25,
          y: 28 + offset,
          x2: 85,
          y2: 28 + offset,
          text: '60 mm',
          fontSize: 3.2,
          stroke: '#334155',
        });
      });
    }
    this.setStatus(`Added ${kind} annotation.`);
  }

  private openLayersModal(): void {
    const page = this.getActivePage();
    const backdrop = el('div', { class: 'ff-modal-backdrop' });
    const modal = el('div', { class: 'ff-modal', style: 'max-width:440px;', 'data-testid': 'modal-layers' });
    const closeBtn = this.makeButton('Close', () => backdrop.remove());
    modal.append(el('div', { class: 'ff-modal-header' }, ['Drawing Layers (Visibility & Lock)', closeBtn]));

    const body = el('div', { class: 'ff-modal-body' });
    const table = el('table', { class: 'ff-table' });
    table.append(el('thead', {}, [el('tr', {}, [el('th', {}, ['Layer']), el('th', {}, ['Visible']), el('th', {}, ['Locked'])])]));
    const tbody = el('tbody');
    for (const layer of page.layers) {
      const visChk = el('input', { type: 'checkbox', 'data-testid': `layer-vis-${layer.id}` });
      visChk.checked = layer.visible;
      visChk.addEventListener('change', () => {
        this.mutateProject(`Toggle layer ${layer.name} visibility`, (proj) => {
          const l = proj.pages.find((x) => x.id === page.id)?.layers.find((x) => x.id === layer.id);
          if (l) l.visible = visChk.checked;
        });
      });
      const lockChk = el('input', { type: 'checkbox', 'data-testid': `layer-lock-${layer.id}` });
      lockChk.checked = layer.locked;
      lockChk.addEventListener('change', () => {
        this.mutateProject(`Toggle layer ${layer.name} lock`, (proj) => {
          const l = proj.pages.find((x) => x.id === page.id)?.layers.find((x) => x.id === layer.id);
          if (l) l.locked = lockChk.checked;
        });
      });
      tbody.append(el('tr', {}, [el('td', {}, [layer.name]), el('td', {}, [visChk]), el('td', {}, [lockChk])]));
    }
    table.append(tbody);
    body.append(table);
    modal.append(body);
    backdrop.append(modal);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.remove();
    });
    document.body.append(backdrop);
  }

  private doUndo(): void {
    const prev = this.history.undo();
    if (!prev) return;
    this.project = prev;
    this.rebuildEngine();
    this.refreshAllUi();
    this.setStatus('Undo applied.');
  }

  private doRedo(): void {
    const next = this.history.redo();
    if (!next) return;
    this.project = next;
    this.rebuildEngine();
    this.refreshAllUi();
    this.setStatus('Redo applied.');
  }

  private toggleTheme(): void {
    this.darkTheme = !this.darkTheme;
    document.body.setAttribute('data-theme', this.darkTheme ? 'dark' : 'light');
    this.canvasController.render();
    this.refreshDock();
  }

  private safeFileName(): string {
    return (this.project.name || 'fluidforge').replace(/[^\w.-]+/g, '_');
  }

  private downloadText(fileName: string, content: string, mime: string): void {
    this.downloadBytes(fileName, new TextEncoder().encode(content), mime);
  }

  private downloadBytes(fileName: string, bytes: Uint8Array, mime: string): void {
    if (window.fluidforgeDesktop?.saveFile) {
      void window.fluidforgeDesktop.saveFile(fileName, Array.from(bytes));
      return;
    }
    const blob = new Blob([new Uint8Array(bytes)], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private async handleExport(kind: string): Promise<void> {
    if (!kind) return;
    const page = this.getActivePage();
    const base = this.safeFileName();
    if (kind === 'svg') {
      this.downloadText(`${base}.svg`, exportPageToSvg(page, this.snapshot ?? undefined), 'image/svg+xml');
    } else if (kind === 'pdf') {
      this.downloadBytes(`${base}.pdf`, exportProjectToPdf(this.project, this.snapshot ?? undefined), 'application/pdf');
    } else if (kind === 'dxf') {
      this.downloadText(`${base}.dxf`, exportPageToDxf(page, this.snapshot ?? undefined), 'application/dxf');
    } else if (kind === 'circ') {
      const bytes = await exportPageToCircBytes(page);
      this.downloadBytes(`${base}.circ`, bytes, 'application/gzip');
    } else if (kind === 'fsprj') {
      const bytes = await exportProjectToFsprjBytes(this.project);
      this.downloadBytes(`${base}.fsprj`, bytes, 'application/gzip');
    }
    this.setStatus(`Exported ${base}.${kind}`);
  }

  private async triggerFileImport(): Promise<void> {
    if (window.fluidforgeDesktop?.openFile) {
      const picked = await window.fluidforgeDesktop.openFile();
      if (picked) {
        await this.importFileBytes(picked.name, new Uint8Array(picked.bytes));
      }
      return;
    }
    const inp = el('input', { type: 'file', accept: '.ffprj,.json,.circ,.fsprj,.dxf,.xml' });
    inp.addEventListener('change', async () => {
      const file = inp.files?.[0];
      if (!file) return;
      const buf = new Uint8Array(await file.arrayBuffer());
      await this.importFileBytes(file.name, buf);
    });
    inp.click();
  }

  private async importFileBytes(fileName: string, bytes: Uint8Array): Promise<void> {
    const lower = fileName.toLowerCase();
    try {
      if (lower.endsWith('.circ') || lower.endsWith('.fsprj') || lower.endsWith('.xml')) {
        const res = await importCircOrFsprj(bytes, fileName);
        this.loadNewProject(
          res.project,
          `Imported ${fileName}: ${res.stats.componentsImported} components, ${res.stats.wiresImported} wires (${res.warnings.length} warnings).`
        );
      } else if (lower.endsWith('.dxf')) {
        const txt = new TextDecoder('utf-8').decode(bytes);
        const page = this.getActivePage();
        const anns = importDxfAnnotations(txt, page.drawingFrame.heightMm);
        this.mutateProject(`Import DXF ${fileName}`, (proj) => {
          const p = proj.pages.find((x) => x.id === page.id);
          if (p) p.annotations.push(...anns);
        });
        this.setStatus(`Imported ${anns.length} DXF vector entities from ${fileName}.`);
      } else {
        const txt = new TextDecoder('utf-8').decode(bytes);
        const proj = deserializeProject(txt);
        this.loadNewProject(proj, `Opened FluidForge project ${fileName}.`);
      }
    } catch (err) {
      this.setStatus(`Import error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private openExamplesModal(): void {
    const backdrop = el('div', { class: 'ff-modal-backdrop' });
    const modal = el('div', { class: 'ff-modal' });
    const closeBtn = this.makeButton('Close', () => backdrop.remove());
    modal.append(
      el('div', { class: 'ff-modal-header' }, ['Didactic Example Circuit Library (AGPL-3.0-only)', closeBtn])
    );

    const body = el('div', { class: 'ff-modal-body' });
    const grid = el('div', { class: 'ff-example-grid' });
    for (const ex of listExamples()) {
      const card = el('div', { class: 'ff-example-card' }, [
        el('div', { style: 'display:flex;justify-content:space-between;align-items:center;' }, [
          el('strong', {}, [ex.title]),
          el('span', { class: 'ff-brand-badge' }, [ex.domain.toUpperCase()]),
        ]),
        el('div', { style: 'font-size:12px;color:var(--text-secondary);' }, [ex.description]),
        el('div', { style: 'font-size:10px;color:var(--text-muted);' }, [`Difficulty: ${ex.difficulty}`]),
      ]);
      card.addEventListener('click', () => {
        const proj = getExampleProject(ex.id);
        this.loadNewProject(proj, `Loaded example: ${ex.title}`);
        backdrop.remove();
      });
      grid.append(card);
    }
    body.append(grid);
    modal.append(body);
    backdrop.append(modal);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.remove();
    });
    document.body.append(backdrop);
  }

  private bindKeyboardShortcuts(): void {
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        this.doUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        this.doRedo();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (!this.simRunning) {
          e.preventDefault();
          this.deleteSelection();
        }
      } else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) {
        this.rotateSelected();
      } else if (e.key === 'Escape') {
        this.setTool('select');
      } else if (e.key === 'F9') {
        e.preventDefault();
        if (this.simRunning) this.pauseSimulation();
        else this.startSimulation();
      } else if (e.key === 'F5') {
        e.preventDefault();
        this.stopSimulation(true);
      } else if (e.key === 'F10') {
        e.preventDefault();
        this.singleStep();
      }
    });
  }

  private bindDesktopMenu(): void {
    window.fluidforgeDesktop?.onMenuAction((action) => {
      switch (action) {
        case 'new':
          this.loadNewProject(createEmptyProject({ name: 'New Project' }), 'Created new project.');
          break;
        case 'open':
          void this.triggerFileImport();
          break;
        case 'save':
          this.downloadText(`${this.safeFileName()}.ffprj`, serializeProject(this.project), 'application/json');
          break;
        case 'export-svg':
          void this.handleExport('svg');
          break;
        case 'export-pdf':
          void this.handleExport('pdf');
          break;
        case 'export-dxf':
          void this.handleExport('dxf');
          break;
        case 'export-circ':
          void this.handleExport('circ');
          break;
        case 'undo':
          this.doUndo();
          break;
        case 'redo':
          this.doRedo();
          break;
        case 'delete':
          this.deleteSelection();
          break;
        case 'sim-play':
          this.startSimulation();
          break;
        case 'sim-pause':
          this.pauseSimulation();
          break;
        case 'sim-stop':
          this.stopSimulation(true);
          break;
        case 'sim-step':
          this.singleStep();
          break;
        case 'zoom-fit':
          this.canvasController.zoomFit();
          this.updateZoomHud();
          break;
      }
    });
  }
}

const appRoot = document.getElementById('app');
if (appRoot) {
  new FluidForgeApp(appRoot);
}
