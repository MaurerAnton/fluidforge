// SPDX-License-Identifier: AGPL-3.0-only
// Bottom multi-tab engineering workbench dock: Oscilloscope, State Diagram, Displacement-Step,
// GRAFCET Monitor, PLC ST/Ladder IDE, Fault Injection & Diagnosis, ERC Checker, and BOM/Reports.

import type {
  CircuitPage,
  ErcDiagnostic,
  FaultType,
  FluidForgeProject,
  LadderElement,
  SimulationSnapshot,
} from '../../core/src/types.ts';
import {
  generateBom,
  generateCableList,
  generateCrossReferences,
  generateTerminalList,
  getComponentSpec,
  runErcCheck,
} from '../../core/src/index.ts';
import {
  exportBomToCsv,
  exportBomToHtml,
  exportBomToMarkdown,
  exportOscilloscopeToCsv,
} from '../../formats/src/index.ts';
import type { FaultManager } from '../../physics/src/faults/manager.ts';
import { StructuredTextEngine } from '../../physics/src/plc/st_engine.ts';
import {
  renderDisplacementStepCanvas,
  renderOscilloscopeCanvas,
  renderStateDiagramCanvas,
} from './oscilloscope.ts';

export type DockTabId =
  | 'oscilloscope'
  | 'state'
  | 'displacement'
  | 'grafcet'
  | 'plc'
  | 'faults'
  | 'erc'
  | 'bom';

export interface DockCallbacks {
  onSelectComponent: (componentId: string) => void;
  onMutateProject: (label: string, mutator: (project: FluidForgeProject) => void) => void;
  onDownloadText: (fileName: string, content: string, mime: string) => void;
  onFaultChanged: () => void;
  onStatusText: (msg: string) => void;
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

export class WorkbenchDockController {
  private readonly bodyEl: HTMLElement;
  private activeTab: DockTabId = 'oscilloscope';
  private oscTimeWindowS = 5.0;
  private oscCanvas: HTMLCanvasElement | null = null;
  private stateCanvas: HTMLCanvasElement | null = null;
  private dispCanvas: HTMLCanvasElement | null = null;
  private reportSubTab: 'bom' | 'terminals' | 'cables' | 'xrefs' = 'bom';
  private selectedPlcIndex = 0;
  private lastFaultManager: FaultManager | null = null;
  private lastDark = false;
  private lastPlcCompileStatus: { progId: string; text: string; ok: boolean } | null = null;

  constructor(bodyEl: HTMLElement) {
    this.bodyEl = bodyEl;
  }

  getActiveTab(): DockTabId {
    return this.activeTab;
  }

  setActiveTab(tab: DockTabId): void {
    this.activeTab = tab;
    this.oscCanvas = null;
    this.stateCanvas = null;
    this.dispCanvas = null;
  }

  /** Fast live canvas refresh during animation frames (avoids rebuilding DOM on every simulation tick). */
  refreshLivePlots(page: CircuitPage, snapshot: SimulationSnapshot | null, dark: boolean): void {
    if (this.activeTab === 'oscilloscope' && this.oscCanvas) {
      renderOscilloscopeCanvas(this.oscCanvas, snapshot?.oscilloscope ?? [], snapshot?.timeS ?? 0, {
        timeWindowS: this.oscTimeWindowS,
        dark,
      });
    } else if (this.activeTab === 'state' && this.stateCanvas) {
      renderStateDiagramCanvas(this.stateCanvas, snapshot?.oscilloscope ?? [], snapshot?.timeS ?? 0, dark);
    } else if (this.activeTab === 'displacement' && this.dispCanvas) {
      renderDisplacementStepCanvas(this.dispCanvas, page, snapshot?.displacementSteps ?? [], snapshot, dark);
    }
  }

  renderFull(
    project: FluidForgeProject,
    page: CircuitPage,
    snapshot: SimulationSnapshot | null,
    faultManager: FaultManager,
    dark: boolean,
    cb: DockCallbacks
  ): void {
    this.bodyEl.innerHTML = '';
    this.oscCanvas = null;
    this.stateCanvas = null;
    this.dispCanvas = null;
    this.lastFaultManager = faultManager;
    this.lastDark = dark;

    switch (this.activeTab) {
      case 'oscilloscope': {
        const bar = el('div', { style: 'display:flex;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;' });
        const sel = el('select', { class: 'ff-select' });
        for (const win of [1, 2, 5, 10, 20]) {
          const opt = el('option', { value: String(win) }, [`Window: ${win}s`]);
          if (win === this.oscTimeWindowS) opt.selected = true;
          sel.append(opt);
        }
        sel.addEventListener('change', () => {
          this.oscTimeWindowS = Number(sel.value);
          this.refreshLivePlots(page, snapshot, dark);
        });
        const csvBtn = el('button', { class: 'ff-btn' }, ['Export Trace CSV']);
        csvBtn.addEventListener('click', () => {
          const csv = exportOscilloscopeToCsv(snapshot?.oscilloscope ?? []);
          cb.onDownloadText(`${project.name.replace(/\s+/g, '_')}_trace.csv`, csv, 'text/csv');
        });
        bar.append(sel, csvBtn, el('span', { style: 'font-size:11px;color:var(--text-muted);' }, [
          `${snapshot?.oscilloscope.length ?? 0} active channels`,
        ]));

        const canvas = el('canvas', { style: 'width:100%;height:155px;display:block;border-radius:4px;' });
        this.oscCanvas = canvas;
        this.bodyEl.append(bar, canvas);
        this.refreshLivePlots(page, snapshot, dark);
        break;
      }

      case 'state': {
        const canvas = el('canvas', { style: 'width:100%;height:185px;display:block;border-radius:4px;' });
        this.stateCanvas = canvas;
        this.bodyEl.append(canvas);
        this.refreshLivePlots(page, snapshot, dark);
        break;
      }

      case 'displacement': {
        const canvas = el('canvas', { style: 'width:100%;height:185px;display:block;border-radius:4px;' });
        this.dispCanvas = canvas;
        this.bodyEl.append(canvas);
        this.refreshLivePlots(page, snapshot, dark);
        break;
      }

      case 'grafcet': {
        const gc = snapshot?.grafcet;
        const header = el('div', { style: 'display:flex;align-items:center;gap:10px;margin-bottom:8px;flex-wrap:wrap;' }, [
          el('strong', {}, [`IEC 60848 GRAFCET Monitor — Mode: ${project.grafcetSettings.mode.toUpperCase()}`]),
          el('span', { style: 'font-family:var(--font-mono);font-size:11px;' }, [
            `Active Steps: ${gc && gc.activeSteps.length > 0 ? gc.activeSteps.join(', ') : '(none)'}`,
          ]),
        ]);
        this.bodyEl.append(header);

        if (gc && Object.keys(gc.forcingActive).length > 0) {
          this.bodyEl.append(
            el('div', { style: 'margin-bottom:6px;font-size:11px;color:var(--warning);font-weight:600;' }, [
              `Active Forcing Orders: ${Object.entries(gc.forcingActive).map(([k, v]) => `${k} {${v}}`).join(' | ')}`,
            ])
          );
        }

        if (gc && gc.monitoringViolations.length > 0) {
          const vioBox = el('div', { style: 'margin-bottom:6px;padding:6px;border:1px solid var(--danger);border-radius:4px;font-size:11px;' });
          for (const v of gc.monitoringViolations) {
            vioBox.append(el('div', { class: 'ff-badge-err' }, [`[${v.timeS.toFixed(2)}s] ${v.variable}: ${v.message}`]));
          }
          this.bodyEl.append(vioBox);
        }

        const varEntries = gc ? Object.entries(gc.variables) : [];
        if (varEntries.length === 0) {
          this.bodyEl.append(
            el('div', { style: 'color:var(--text-muted);font-size:12px;' }, [
              'No GRAFCET steps/variables active on this page. Add GRAFCET Step, Transition, Action, and GRAFCET-PLC components or load the GRAFCET Handling Station example.',
            ])
          );
        } else {
          const table = el('table', { class: 'ff-table' });
          table.append(el('thead', {}, [el('tr', {}, [el('th', {}, ['Variable']), el('th', {}, ['Value']), el('th', {}, ['Step Timers'])])]));
          const tbody = el('tbody');
          const timers = gc ? Object.entries(gc.stepTimers) : [];
          const rows = Math.max(varEntries.length, timers.length);
          for (let i = 0; i < rows; i++) {
            const v = varEntries[i];
            const t = timers[i];
            tbody.append(
              el('tr', {}, [
                el('td', { style: 'font-family:var(--font-mono)' }, [v ? v[0] : '']),
                el('td', { style: 'font-family:var(--font-mono)' }, [v ? String(v[1]) : '']),
                el('td', { style: 'font-family:var(--font-mono)' }, [t ? `X${t[0]}.t = ${t[1].toFixed(2)}s` : '']),
              ])
            );
          }
          table.append(tbody);
          this.bodyEl.append(table);
        }
        break;
      }

      case 'plc': {
        this.renderPlcTab(project, page, snapshot, cb);
        break;
      }

      case 'faults': {
        this.renderFaultsTab(project, page, snapshot, faultManager, cb);
        break;
      }

      case 'erc': {
        const diags: ErcDiagnostic[] = runErcCheck(project);
        const errCnt = diags.filter((d) => d.severity === 'error').length;
        const warnCnt = diags.filter((d) => d.severity === 'warning').length;
        this.bodyEl.append(
          el('div', { style: 'margin-bottom:8px;display:flex;gap:12px;font-size:12px;' }, [
            el('span', { class: errCnt > 0 ? 'ff-badge-err' : 'ff-badge-ok' }, [`Errors: ${errCnt}`]),
            el('span', { class: warnCnt > 0 ? 'ff-badge-warn' : 'ff-badge-ok' }, [`Warnings: ${warnCnt}`]),
            el('span', {}, [`Total diagnostics: ${diags.length}`]),
          ])
        );
        if (diags.length === 0) {
          this.bodyEl.append(el('div', { class: 'ff-badge-ok' }, ['Schematic passed all Electrical & Fluid Design Rule Checks (0 errors, 0 warnings).']));
        } else {
          const table = el('table', { class: 'ff-table' });
          table.append(el('thead', {}, [el('tr', {}, [el('th', {}, ['Severity']), el('th', {}, ['Code']), el('th', {}, ['Message'])])]));
          const tbody = el('tbody');
          for (const d of diags) {
            const tr = el('tr', { style: d.componentId ? 'cursor:pointer;' : '' }, [
              el('td', { class: d.severity === 'error' ? 'ff-badge-err' : d.severity === 'warning' ? 'ff-badge-warn' : '' }, [d.severity.toUpperCase()]),
              el('td', { style: 'font-family:var(--font-mono)' }, [d.code]),
              el('td', {}, [d.message]),
            ]);
            if (d.componentId) {
              tr.addEventListener('click', () => cb.onSelectComponent(d.componentId!));
            }
            tbody.append(tr);
          }
          table.append(tbody);
          this.bodyEl.append(table);
        }
        break;
      }

      case 'bom': {
        this.renderReportsTab(project, cb);
        break;
      }
    }
  }

  private renderPlcTab(
    project: FluidForgeProject,
    page: CircuitPage,
    snapshot: SimulationSnapshot | null,
    cb: DockCallbacks
  ): void {
    const programs = page.plcPrograms;
    const bar = el('div', { style: 'display:flex;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap;' });

    const addStBtn = el('button', { class: 'ff-btn', 'data-testid': 'btn-plc-new-st' }, ['+ New ST Program']);
    addStBtn.addEventListener('click', () => {
      cb.onMutateProject('Add ST PLC Program', (proj) => {
        const p = proj.pages.find((x) => x.id === page.id);
        if (!p) return;
        p.plcPrograms.push({
          id: `plc_${Date.now()}`,
          name: `Main_ST_${p.plcPrograms.length + 1}`,
          language: 'ST',
          enabled: true,
          sourceText: `PROGRAM Main\nVAR_INPUT\n  StartPB : BOOL;\n  StopPB : BOOL;\nEND_VAR\nVAR_OUTPUT\n  Solenoid1 : BOOL;\nEND_VAR\nIF StartPB THEN\n  Solenoid1 := TRUE;\nEND_IF;\nIF StopPB THEN\n  Solenoid1 := FALSE;\nEND_IF;\nEND_PROGRAM`,
          ioMapping: [
            { plcVar: 'StartPB', direction: 'I', label: 'I0' },
            { plcVar: 'StopPB', direction: 'I', label: 'I1' },
            { plcVar: 'Solenoid1', direction: 'Q', label: 'Q0' },
          ],
        });
        this.selectedPlcIndex = p.plcPrograms.length - 1;
      });
    });

    const addLdBtn = el('button', { class: 'ff-btn', 'data-testid': 'btn-plc-new-ld' }, ['+ New LD Program']);
    addLdBtn.addEventListener('click', () => {
      cb.onMutateProject('Add LD PLC Program', (proj) => {
        const p = proj.pages.find((x) => x.id === page.id);
        if (!p) return;
        p.plcPrograms.push({
          id: `plc_ld_${Date.now()}`,
          name: `Ladder_${p.plcPrograms.length + 1}`,
          language: 'LD',
          enabled: true,
          ladderRungs: [
            {
              id: 'rung-1',
              comment: 'Direct contact to output coil',
              branches: [[{ id: 'c1', kind: 'NO', variable: 'START_PB' }]],
              outputs: [{ id: 'q1', kind: 'COIL', variable: 'OUT_Q0' }],
            },
          ],
          ioMapping: [
            { plcVar: 'START_PB', direction: 'I', label: '-SF1' },
            { plcVar: 'OUT_Q0', direction: 'Q', label: '-Y1' },
          ],
        });
        this.selectedPlcIndex = p.plcPrograms.length - 1;
      });
    });

    bar.append(addStBtn, addLdBtn);
    if (programs.length > 1) {
      const progSel = el('select', { class: 'ff-select', 'data-testid': 'select-plc-program' });
      programs.forEach((pr, idx) => {
        const opt = el('option', { value: String(idx) }, [`${pr.name} (${pr.language})`]);
        if (idx === Math.min(this.selectedPlcIndex, programs.length - 1)) opt.selected = true;
        progSel.append(opt);
      });
      progSel.addEventListener('change', () => {
        this.selectedPlcIndex = Number(progSel.value);
        if (this.lastFaultManager) {
          this.renderFull(project, page, snapshot, this.lastFaultManager, this.lastDark, cb);
        }
      });
      bar.append(progSel);
    }
    if (snapshot?.plc) {
      bar.append(
        el('span', { style: 'font-family:var(--font-mono);font-size:11px;color:var(--text-muted);' }, [
          `Scan: ${snapshot.plc.scanTimeMs.toFixed(2)} ms | Vars: ${Object.keys(snapshot.plc.variables).length}`,
        ])
      );
    }
    this.bodyEl.append(bar);

    if (programs.length === 0) {
      this.bodyEl.append(
        el('div', { style: 'color:var(--text-muted);font-size:12px;' }, [
          'No IEC 61131-3 PLC programs on this page. Click "+ New ST Program", "+ New LD Program", or load the PLC Structured Text / Ladder examples.',
        ])
      );
      return;
    }

    const progIdx = Math.max(0, Math.min(this.selectedPlcIndex, programs.length - 1));
    const prog = programs[progIdx]!;
    if (prog.language === 'ST') {
      const savedStatus = this.lastPlcCompileStatus?.progId === prog.id ? this.lastPlcCompileStatus : null;
      const statusSpan = el(
        'span',
        {
          style: 'font-size:11px;',
          class: savedStatus ? (savedStatus.ok ? 'ff-badge-ok' : 'ff-badge-err') : '',
          'data-testid': 'plc-st-status',
        },
        [savedStatus ? savedStatus.text : 'Ready']
      );
      const textarea = el('textarea', { class: 'ff-code-editor', 'data-testid': 'plc-st-editor' });
      textarea.value = prog.sourceText ?? '';

      const validateBtn = el('button', { class: 'ff-btn primary', 'data-testid': 'btn-plc-compile' }, ['Compile & Apply ST']);
      validateBtn.addEventListener('click', () => {
        const eng = new StructuredTextEngine();
        const compiled = eng.compile(textarea.value);
        if (compiled.errors.length > 0) {
          const msg = `Syntax Error (L${compiled.errors[0]!.line}): ${compiled.errors[0]!.message}`;
          this.lastPlcCompileStatus = { progId: prog.id, text: msg, ok: false };
          statusSpan.textContent = msg;
          statusSpan.className = 'ff-badge-err';
        } else {
          const msg = 'Compiled cleanly (0 errors)';
          this.lastPlcCompileStatus = { progId: prog.id, text: msg, ok: true };
          statusSpan.textContent = msg;
          statusSpan.className = 'ff-badge-ok';
          cb.onStatusText(`${prog.name}: ${msg}`);
          cb.onMutateProject('Update PLC ST code', (proj) => {
            const p = proj.pages.find((x) => x.id === page.id)?.plcPrograms.find((x) => x.id === prog.id);
            if (p) p.sourceText = textarea.value;
          });
        }
      });

      this.bodyEl.append(
        el('div', { style: 'display:flex;align-items:center;gap:8px;margin-bottom:6px;' }, [
          el('strong', {}, [`${prog.name} (IEC 61131-3 Structured Text)`]),
          validateBtn,
          statusSpan,
        ]),
        textarea
      );
    } else {
      // Interactive Ladder Diagram visual rung editor with live energization indicators
      this.bodyEl.append(
        el('div', { style: 'font-weight:600;margin-bottom:6px;' }, [
          `${prog.name} (IEC 61131-3 Ladder Diagram — ${prog.ladderRungs?.length ?? 0} rungs)`,
        ])
      );

      const addForm = el('div', {
        style: 'display:flex;gap:4px;align-items:center;margin-bottom:6px;flex-wrap:wrap;',
      });
      const inKindSel = el('select', { class: 'ff-select', 'data-testid': 'ld-in-kind' }, [
        el('option', { value: 'NO' }, ['NO [ ]']),
        el('option', { value: 'NC' }, ['NC [/]']),
        el('option', { value: 'P_TRIG' }, ['P_TRIG [P]']),
        el('option', { value: 'N_TRIG' }, ['N_TRIG [N]']),
      ]);
      const inVarInp = el('input', {
        class: 'ff-input',
        style: 'width:110px;',
        placeholder: 'Input var',
        value: 'START_PB',
        'data-testid': 'ld-in-var',
      });
      const outKindSel = el('select', { class: 'ff-select', 'data-testid': 'ld-out-kind' }, [
        el('option', { value: 'COIL' }, ['COIL ( )']),
        el('option', { value: 'SET_COIL' }, ['SET (S)']),
        el('option', { value: 'RESET_COIL' }, ['RESET (R)']),
        el('option', { value: 'TON' }, ['TON Timer']),
        el('option', { value: 'TOF' }, ['TOF Timer']),
        el('option', { value: 'CTU' }, ['CTU Counter']),
      ]);
      const outVarInp = el('input', {
        class: 'ff-input',
        style: 'width:110px;',
        placeholder: 'Output var',
        value: 'AUX_COIL',
        'data-testid': 'ld-out-var',
      });
      const presetInp = el('input', {
        class: 'ff-input',
        type: 'number',
        style: 'width:76px;',
        placeholder: 'Preset',
        value: '1000',
        title: 'Timer preset (ms) or Counter PV',
      });
      const addRungBtn = el('button', { class: 'ff-btn primary', 'data-testid': 'btn-ld-add-rung' }, ['+ Add Rung']);
      addRungBtn.addEventListener('click', () => {
        const inVar = inVarInp.value.trim() || 'START_PB';
        const outVar = outVarInp.value.trim() || 'AUX_COIL';
        const outKind = outKindSel.value as LadderElement['kind'];
        const presetVal = Number(presetInp.value) || 1000;
        cb.onMutateProject('Add Ladder rung', (proj) => {
          const targetProg = proj.pages.find((x) => x.id === page.id)?.plcPrograms.find((x) => x.id === prog.id);
          if (!targetProg) return;
          if (!targetProg.ladderRungs) targetProg.ladderRungs = [];
          const idx = targetProg.ladderRungs.length + 1;
          const outEl: LadderElement = { id: `r${idx}-out`, kind: outKind, variable: outVar };
          if (outKind === 'TON' || outKind === 'TOF') outEl.presetMs = presetVal;
          if (outKind === 'CTU') outEl.presetCount = Math.max(1, Math.round(presetVal));
          targetProg.ladderRungs.push({
            id: `rung-${idx}`,
            comment: `${inKindSel.value} ${inVar} -> ${outKind} ${outVar}`,
            branches: [[{ id: `r${idx}-c1`, kind: inKindSel.value as LadderElement['kind'], variable: inVar }]],
            outputs: [outEl],
          });
        });
        cb.onStatusText(`Added Ladder rung: ${inVar} -> ${outVar}`);
      });
      addForm.append(inKindSel, inVarInp, el('span', {}, ['→']), outKindSel, outVarInp, presetInp, addRungBtn);
      this.bodyEl.append(addForm);

      const liveVars = snapshot?.plc?.variables ?? {};
      const table = el('table', { class: 'ff-table' });
      table.append(
        el('thead', {}, [
          el('tr', {}, [
            el('th', {}, ['Rung']),
            el('th', {}, ['Power Rail / Contacts']),
            el('th', {}, ['Outputs']),
            el('th', {}, ['Comment']),
            el('th', {}, ['']),
          ]),
        ])
      );
      const tbody = el('tbody');
      for (const r of prog.ladderRungs ?? []) {
        const condCell = el('td', { style: 'font-family:var(--font-mono);font-size:11px;' });
        r.branches.forEach((br, bi) => {
          if (bi > 0) condCell.append(el('span', { style: 'color:var(--text-muted);margin:0 4px;' }, ['OR']));
          for (const e of br) {
            const val = Boolean(liveVars[e.variable]);
            const hot = e.kind === 'NC' ? !val : val;
            condCell.append(
              el(
                'span',
                {
                  style: `display:inline-block;padding:1px 4px;margin-right:3px;border-radius:3px;border:1px solid ${hot && snapshot ? '#16a34a' : 'var(--border)'};color:${hot && snapshot ? '#16a34a' : 'inherit'};`,
                },
                [e.kind === 'NC' ? `[/ ${e.variable}]` : `[${e.kind} ${e.variable}]`]
              )
            );
          }
        });
        const outCell = el('td', { style: 'font-family:var(--font-mono);font-size:11px;' });
        for (const o of r.outputs) {
          const hot = Boolean(liveVars[o.variable]);
          outCell.append(
            el(
              'span',
              {
                style: `display:inline-block;padding:1px 4px;margin-right:3px;border-radius:3px;border:1px solid ${hot && snapshot ? '#16a34a' : 'var(--border)'};color:${hot && snapshot ? '#16a34a' : 'inherit'};`,
              },
              [`(${o.kind} ${o.variable}${o.presetMs ? ` ${o.presetMs}ms` : ''}${o.presetCount ? ` PV=${o.presetCount}` : ''})`]
            )
          );
        }
        const delBtn = el('button', { class: 'ff-btn danger', style: 'padding:1px 6px;font-size:10px;' }, ['×']);
        delBtn.addEventListener('click', () => {
          cb.onMutateProject(`Delete rung ${r.id}`, (proj) => {
            const targetProg = proj.pages.find((x) => x.id === page.id)?.plcPrograms.find((x) => x.id === prog.id);
            if (targetProg?.ladderRungs) {
              targetProg.ladderRungs = targetProg.ladderRungs.filter((x) => x.id !== r.id);
            }
          });
        });
        tbody.append(
          el('tr', {}, [
            el('td', { style: 'font-family:var(--font-mono)' }, [r.id]),
            condCell,
            outCell,
            el('td', {}, [r.comment ?? '']),
            el('td', {}, [delBtn]),
          ])
        );
      }
      table.append(tbody);
      this.bodyEl.append(table);
    }

    if (snapshot?.plc && Object.keys(snapshot.plc.variables).length > 0) {
      const watch = Object.entries(snapshot.plc.variables)
        .map(([k, v]) => `${k}=${v}`)
        .join(' | ');
      this.bodyEl.append(
        el('div', { style: 'margin-top:6px;font-family:var(--font-mono);font-size:11px;padding:4px 6px;background:var(--bg-panel);border-radius:4px;' }, [
          `Live PLC Watch: ${watch}`,
        ])
      );
    }
  }

  private renderFaultsTab(
    project: FluidForgeProject,
    page: CircuitPage,
    snapshot: SimulationSnapshot | null,
    faultManager: FaultManager,
    cb: DockCallbacks
  ): void {
    const summary = faultManager.getSummary();
    const diagMode = faultManager.isDiagnosisMode();

    const controls = el('div', { style: 'display:flex;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap;' });
    const modeBtn = el('button', { class: `ff-btn ${diagMode ? 'primary' : ''}` }, [
      diagMode ? 'Student Diagnosis Mode: ON' : 'Instructor Mode (Show All Faults)',
    ]);
    modeBtn.addEventListener('click', () => {
      faultManager.setDiagnosisMode(!diagMode);
      cb.onFaultChanged();
    });

    const compSel = el('select', { class: 'ff-select' });
    for (const c of page.components) {
      compSel.append(el('option', { value: c.id }, [`${c.designation} (${c.typeId})`]));
    }
    const faultSel = el('select', { class: 'ff-select' });
    const faultTypes: FaultType[] = [
      'open_circuit',
      'short_circuit',
      'coil_burnout',
      'blown_fuse',
      'wire_break',
      'stuck_position',
      'stuck_open',
      'stuck_closed',
      'clogged',
      'internal_leak',
      'sensor_stuck_high',
      'sensor_stuck_low',
      'pressure_drop',
    ];
    for (const ft of faultTypes) {
      faultSel.append(el('option', { value: ft }, [ft]));
    }

    const injectBtn = el('button', { class: 'ff-btn danger' }, [diagMode ? 'Attempt Repair' : '+ Inject Fault']);
    injectBtn.addEventListener('click', () => {
      const compId = compSel.value;
      const ft = faultSel.value as FaultType;
      if (!compId) return;
      if (diagMode) {
        const res = faultManager.attemptRepair(compId, ft, snapshot?.timeS ?? 0);
        cb.onStatusText(res.correct ? `Correct! Repaired ${ft} on ${compId}.` : `No matching active fault "${ft}" on ${compId}.`);
        cb.onFaultChanged();
      } else {
        faultManager.addFault({
          id: `flt_${Date.now()}`,
          componentId: compId,
          faultType: ft,
          severity: 1,
          active: true,
          hidden: false,
          repaired: false,
          description: `Injected ${ft} on ${compId}`,
        });
        faultManager.syncToPage(page);
        cb.onFaultChanged();
      }
    });

    controls.append(
      modeBtn,
      compSel,
      faultSel,
      injectBtn,
      el('span', { style: 'font-family:var(--font-mono);font-size:11px;' }, [
        `Repaired: ${summary.repairedFaults}/${summary.totalFaults} | Hidden remaining: ${summary.remainingHiddenFaults} | Score: ${summary.scorePct}%`,
      ])
    );
    this.bodyEl.append(controls);

    const visibleFaults = faultManager.listFaults(!diagMode);
    if (visibleFaults.length === 0) {
      this.bodyEl.append(
        el('div', { style: 'color:var(--text-muted);font-size:12px;' }, [
          diagMode
            ? `Diagnosis mode active — ${summary.remainingHiddenFaults} concealed fault(s) remain. Inspect live measurements and attempt repairs above.`
            : 'No fault injections configured. Select a component & fault type above to simulate failures.',
        ])
      );
      return;
    }

    const table = el('table', { class: 'ff-table' });
    table.append(el('thead', {}, [el('tr', {}, [el('th', {}, ['Component']), el('th', {}, ['Fault Type']), el('th', {}, ['Status']), el('th', {}, ['Action'])])]));
    const tbody = el('tbody');
    for (const f of visibleFaults) {
      const comp = page.components.find((c) => c.id === f.componentId);
      const spec = comp ? getComponentSpec(comp.typeId) : undefined;
      const toggleBtn = el('button', { class: 'ff-btn' }, [f.active ? 'Repair / Clear' : 'Re-activate']);
      toggleBtn.addEventListener('click', () => {
        faultManager.toggleFault(f.id, !f.active);
        faultManager.syncToPage(page);
        cb.onFaultChanged();
      });
      tbody.append(
        el('tr', {}, [
          el('td', {}, [`${comp?.designation ?? f.componentId} (${spec?.name ?? ''})`]),
          el('td', { style: 'font-family:var(--font-mono)' }, [f.faultType]),
          el('td', { class: f.active ? 'ff-badge-err' : 'ff-badge-ok' }, [f.repaired ? 'REPAIRED' : f.active ? 'ACTIVE' : 'INACTIVE']),
          el('td', {}, [toggleBtn]),
        ])
      );
    }
    table.append(tbody);
    this.bodyEl.append(table);
  }

  private renderReportsTab(project: FluidForgeProject, cb: DockCallbacks): void {
    const bom = generateBom(project);
    const terminals = generateTerminalList(project);
    const cables = generateCableList(project);
    const xrefs = generateCrossReferences(project);

    const bar = el('div', { style: 'display:flex;align-items:center;gap:6px;margin-bottom:8px;flex-wrap:wrap;' });
    const tabs: Array<{ id: 'bom' | 'terminals' | 'cables' | 'xrefs'; label: string }> = [
      { id: 'bom', label: `Parts List (${bom.length})` },
      { id: 'terminals', label: `Terminals (${terminals.length})` },
      { id: 'cables', label: `Cables (${cables.length})` },
      { id: 'xrefs', label: `Cross-References (${xrefs.length})` },
    ];
    for (const t of tabs) {
      const b = el('button', { class: `ff-btn ${this.reportSubTab === t.id ? 'active' : ''}` }, [t.label]);
      b.addEventListener('click', () => {
        this.reportSubTab = t.id;
        this.bodyEl.innerHTML = '';
        this.renderReportsTab(project, cb);
      });
      bar.append(b);
    }

    const csvBtn = el('button', { class: 'ff-btn' }, ['Export BOM CSV']);
    csvBtn.addEventListener('click', () => cb.onDownloadText(`${project.name}_bom.csv`, exportBomToCsv(bom), 'text/csv'));
    const htmlBtn = el('button', { class: 'ff-btn' }, ['Export BOM HTML']);
    htmlBtn.addEventListener('click', () => cb.onDownloadText(`${project.name}_bom.html`, exportBomToHtml(bom, project.name), 'text/html'));
    const mdBtn = el('button', { class: 'ff-btn' }, ['Export BOM Markdown']);
    mdBtn.addEventListener('click', () => cb.onDownloadText(`${project.name}_bom.md`, exportBomToMarkdown(bom), 'text/markdown'));
    bar.append(csvBtn, htmlBtn, mdBtn);
    this.bodyEl.append(bar);

    const table = el('table', { class: 'ff-table' });
    if (this.reportSubTab === 'bom') {
      table.append(el('thead', {}, [el('tr', {}, [el('th', {}, ['#']), el('th', {}, ['Designation']), el('th', {}, ['Component']), el('th', {}, ['Domain']), el('th', {}, ['Standard']), el('th', {}, ['Qty']), el('th', {}, ['Zone'])])]));
      const tb = el('tbody');
      for (const e of bom) {
        tb.append(el('tr', {}, [
          el('td', {}, [String(e.position)]),
          el('td', { style: 'font-family:var(--font-mono)' }, [e.designation]),
          el('td', {}, [e.name]),
          el('td', {}, [e.domain]),
          el('td', {}, [e.standardRef]),
          el('td', {}, [String(e.quantity)]),
          el('td', {}, [`P${e.pageNumber}/${e.gridZone}`]),
        ]));
      }
      table.append(tb);
    } else if (this.reportSubTab === 'terminals') {
      table.append(el('thead', {}, [el('tr', {}, [el('th', {}, ['Strip']), el('th', {}, ['Term']), el('th', {}, ['From']), el('th', {}, ['To']), el('th', {}, ['Wire']), el('th', {}, ['Color'])])]));
      const tb = el('tbody');
      for (const t of terminals) {
        tb.append(el('tr', {}, [
          el('td', {}, [t.strip]),
          el('td', {}, [t.terminal]),
          el('td', {}, [`${t.fromDesignation}.${t.fromPort}`]),
          el('td', {}, [`${t.toDesignation}.${t.toPort}`]),
          el('td', {}, [t.wireLabel]),
          el('td', {}, [t.wireColor]),
        ]));
      }
      table.append(tb);
    } else if (this.reportSubTab === 'cables') {
      table.append(el('thead', {}, [el('tr', {}, [el('th', {}, ['Cable']), el('th', {}, ['Cores']), el('th', {}, ['From']), el('th', {}, ['To'])])]));
      const tb = el('tbody');
      for (const c of cables) {
        tb.append(el('tr', {}, [el('td', {}, [c.cableId]), el('td', {}, [String(c.wireCount)]), el('td', {}, [c.from]), el('td', {}, [c.to])]));
      }
      table.append(tb);
    } else {
      table.append(el('thead', {}, [el('tr', {}, [el('th', {}, ['Master']), el('th', {}, ['Zone']), el('th', {}, ['Kind']), el('th', {}, ['Linked Element']), el('th', {}, ['Zone'])])]));
      const tb = el('tbody');
      for (const x of xrefs) {
        tb.append(el('tr', {}, [
          el('td', { style: 'font-family:var(--font-mono)' }, [x.masterDesignation]),
          el('td', {}, [x.masterZone]),
          el('td', {}, [x.contactKind]),
          el('td', { style: 'font-family:var(--font-mono)' }, [x.slaveDesignation]),
          el('td', {}, [x.slaveZone]),
        ]));
      }
      table.append(tb);
    }
    this.bodyEl.append(table);
  }
}
