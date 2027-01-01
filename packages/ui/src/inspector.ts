// SPDX-License-Identifier: AGPL-3.0-only
// Right-hand Properties Inspector, Directional Valve Configurator, Cylinder & Distance-Rule Configurator, and Page Settings UI.

import type {
  CircuitPage,
  ComponentInstance,
  ComponentRuntimeState,
  FluidForgeProject,
  PaperFormat,
  ValveCenterType,
} from '../../core/src/types.ts';
import {
  buildValveBoxes,
  fitDrawingFrameToContent,
  getComponentSpec,
  PAPER_DIMENSIONS,
} from '../../core/src/index.ts';

export interface InspectorCallbacks {
  onMutateProject: (label: string, mutator: (project: FluidForgeProject) => void) => void;
  onDeleteComponent: (componentId: string) => void;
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

function makeField(labelText: string, inputEl: HTMLElement): HTMLElement {
  return el('div', { class: 'ff-field' }, [el('label', {}, [labelText]), inputEl]);
}

function makeNumberInput(value: number, step: number, onChange: (val: number) => void): HTMLInputElement {
  const inp = el('input', {
    class: 'ff-input',
    type: 'number',
    value: String(Number(value.toFixed(4))),
    step: String(step),
  });
  inp.addEventListener('change', () => {
    const n = Number(inp.value);
    if (Number.isFinite(n)) onChange(n);
  });
  return inp;
}

function makeTextInput(value: string, onChange: (val: string) => void): HTMLInputElement {
  const inp = el('input', { class: 'ff-input', type: 'text', value });
  inp.addEventListener('change', () => onChange(inp.value));
  return inp;
}

function makeSelect(
  value: string,
  options: Array<{ value: string; label: string }>,
  onChange: (val: string) => void
): HTMLSelectElement {
  const sel = el('select', { class: 'ff-select' });
  for (const opt of options) {
    const o = el('option', { value: opt.value }, [opt.label]);
    if (opt.value === value) o.selected = true;
    sel.append(o);
  }
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}

export function renderInspectorPanel(
  container: HTMLElement,
  project: FluidForgeProject,
  page: CircuitPage,
  selectedComponent: ComponentInstance | null,
  runtimeState: ComponentRuntimeState | undefined,
  callbacks: InspectorCallbacks
): void {
  container.innerHTML = '';

  if (!selectedComponent) {
    renderProjectPageInspector(container, project, page, callbacks);
    return;
  }

  const spec = getComponentSpec(selectedComponent.typeId);
  const compId = selectedComponent.id;

  // Component header & live telemetry readout
  const headerBox = el('div', { class: 'ff-section-box' }, [
    el('div', { class: 'ff-section-title' }, [spec?.name ?? selectedComponent.typeId]),
    el('div', { style: 'font-size:11px;color:var(--text-muted)' }, [
      `${spec?.standardRef ?? 'Custom'} • ${selectedComponent.typeId}`,
    ]),
  ]);

  if (runtimeState) {
    const metrics: string[] = [];
    if (runtimeState.positionMm !== undefined) metrics.push(`x = ${runtimeState.positionMm.toFixed(1)} mm`);
    if (runtimeState.velocityMS !== undefined) metrics.push(`v = ${runtimeState.velocityMS.toFixed(2)} m/s`);
    if (runtimeState.forceN !== undefined) metrics.push(`F = ${runtimeState.forceN.toFixed(1)} N`);
    if (runtimeState.pressureABar !== undefined) metrics.push(`pA = ${runtimeState.pressureABar.toFixed(2)} bar`);
    if (runtimeState.pressureBBar !== undefined) metrics.push(`pB = ${runtimeState.pressureBBar.toFixed(2)} bar`);
    else if (runtimeState.pressureBar !== undefined) metrics.push(`p = ${runtimeState.pressureBar.toFixed(2)} bar`);
    if (runtimeState.vacuumBar !== undefined) metrics.push(`vac = ${runtimeState.vacuumBar.toFixed(2)} bar`);
    if (runtimeState.flowLMin !== undefined && runtimeState.flowLMin > 0.01) metrics.push(`Q = ${runtimeState.flowLMin.toFixed(1)} l/min`);
    if (runtimeState.voltageV !== undefined) metrics.push(`U = ${runtimeState.voltageV.toFixed(2)} V`);
    if (runtimeState.currentA !== undefined) metrics.push(`I = ${(runtimeState.currentA * 1000).toFixed(1)} mA`);
    if (runtimeState.rpm !== undefined) metrics.push(`n = ${runtimeState.rpm.toFixed(0)} rpm`);
    if (runtimeState.count !== undefined) metrics.push(`cnt = ${runtimeState.count}`);
    if (runtimeState.timerElapsedS !== undefined) metrics.push(`t = ${runtimeState.timerElapsedS.toFixed(2)} s`);
    if (runtimeState.activeStep !== undefined) metrics.push(runtimeState.activeStep ? `ACTIVE (${(runtimeState.stepTimeS ?? 0).toFixed(2)}s)` : 'IDLE');
    if (metrics.length > 0) {
      headerBox.append(
        el('div', { style: 'font-family:var(--font-mono);font-size:11px;padding:4px 6px;background:var(--bg-active);border-radius:4px;' }, [
          metrics.join(' | '),
        ])
      );
    }
  }
  container.append(headerBox);

  // Identity & Transform
  const geomBox = el('div', { class: 'ff-section-box' }, [
    el('div', { class: 'ff-section-title' }, ['Identity & Geometry']),
    makeField(
      'Designation',
      makeTextInput(selectedComponent.designation, (val) => {
        callbacks.onMutateProject('Edit designation', (proj) => {
          const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
          if (c) c.designation = val;
        });
      })
    ),
    makeField(
      'Description',
      makeTextInput(selectedComponent.description ?? '', (val) => {
        callbacks.onMutateProject('Edit description', (proj) => {
          const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
          if (c) c.description = val;
        });
      })
    ),
    el('div', { class: 'ff-field-row' }, [
      makeField(
        'X (mm)',
        makeNumberInput(selectedComponent.x, 2, (val) => {
          callbacks.onMutateProject('Move component', (proj) => {
            const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
            if (c) c.x = val;
          });
        })
      ),
      makeField(
        'Y (mm)',
        makeNumberInput(selectedComponent.y, 2, (val) => {
          callbacks.onMutateProject('Move component', (proj) => {
            const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
            if (c) c.y = val;
          });
        })
      ),
    ]),
    el('div', { class: 'ff-field-row' }, [
      makeField(
        'Rotation',
        makeSelect(
          String(selectedComponent.rotation),
          [
            { value: '0', label: '0°' },
            { value: '90', label: '90°' },
            { value: '180', label: '180°' },
            { value: '270', label: '270°' },
          ],
          (val) => {
            callbacks.onMutateProject('Rotate component', (proj) => {
              const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
              if (c) c.rotation = Number(val) as 0 | 90 | 180 | 270;
            });
          }
        )
      ),
      makeField(
        'Linked Target / Label',
        makeTextInput(selectedComponent.links?.targetLabel || selectedComponent.links?.coilDesignation || '', (val) => {
          callbacks.onMutateProject('Edit link', (proj) => {
            const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
            if (c) {
              c.links = { ...(c.links ?? {}), targetLabel: val, coilDesignation: val };
            }
          });
        })
      ),
    ]),
  ]);
  container.append(geomBox);

  // Directional Valve Configurator (FluidSIM parity)
  if (selectedComponent.valveConfig) {
    const vc = selectedComponent.valveConfig;
    const valveBox = el('div', { class: 'ff-section-box' }, [
      el('div', { class: 'ff-section-title' }, ['Directional Valve Configurator']),
      el('div', { class: 'ff-field-row' }, [
        makeField(
          'Center Position',
          makeSelect(
            vc.centerType ?? 'closed',
            [
              { value: 'closed', label: 'Closed' },
              { value: 'exhaust', label: 'Exhaust' },
              { value: 'pressure', label: 'Pressure' },
              { value: 'tandem', label: 'Tandem (P→T)' },
              { value: 'open', label: 'Open' },
              { value: 'float', label: 'Float' },
            ],
            (val) => {
              callbacks.onMutateProject('Configure valve center', (proj) => {
                const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
                if (c?.valveConfig) {
                  c.valveConfig.centerType = val as ValveCenterType;
                  c.valveConfig.boxes = buildValveBoxes(c.valveConfig.ways, c.valveConfig.positions, val as ValveCenterType);
                }
              });
            }
          )
        ),
        makeField(
          'Nominal Flow (l/min)',
          makeNumberInput(vc.nominalFlowLMin, 10, (val) => {
            callbacks.onMutateProject('Edit valve flow', (proj) => {
              const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
              if (c?.valveConfig) c.valveConfig.nominalFlowLMin = Math.max(1, val);
            });
          })
        ),
      ]),
      el('div', { class: 'ff-field-row' }, [
        makeField(
          'Left Solenoid Label',
          makeTextInput(vc.leftActuation.solenoidLabel ?? '', (val) => {
            callbacks.onMutateProject('Edit left solenoid', (proj) => {
              const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
              if (c?.valveConfig) {
                c.valveConfig.leftActuation.solenoidLabel = val;
                c.valveConfig.leftActuation.electric = val ? 'solenoid' : 'none';
              }
            });
          })
        ),
        makeField(
          'Right Solenoid Label',
          makeTextInput(vc.rightActuation.solenoidLabel ?? '', (val) => {
            callbacks.onMutateProject('Edit right solenoid', (proj) => {
              const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
              if (c?.valveConfig) {
                c.valveConfig.rightActuation.solenoidLabel = val;
                c.valveConfig.rightActuation.electric = val ? 'solenoid' : 'none';
              }
            });
          })
        ),
      ]),
      el('div', { class: 'ff-field-row' }, [
        makeField(
          'Left Spring Return',
          makeSelect(
            String(vc.leftActuation.springReturn),
            [
              { value: 'false', label: 'No' },
              { value: 'true', label: 'Yes' },
            ],
            (val) => {
              callbacks.onMutateProject('Toggle left spring', (proj) => {
                const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
                if (c?.valveConfig) c.valveConfig.leftActuation.springReturn = val === 'true';
              });
            }
          )
        ),
        makeField(
          'Right Spring Return',
          makeSelect(
            String(vc.rightActuation.springReturn),
            [
              { value: 'false', label: 'No (Bistable)' },
              { value: 'true', label: 'Yes (Spring)' },
            ],
            (val) => {
              callbacks.onMutateProject('Toggle right spring', (proj) => {
                const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
                if (c?.valveConfig) c.valveConfig.rightActuation.springReturn = val === 'true';
              });
            }
          )
        ),
      ]),
    ]);
    container.append(valveBox);
  }

  // Cylinder & Distance Markers Configurator (FluidSIM parity)
  if (selectedComponent.cylinderConfig) {
    const cc = selectedComponent.cylinderConfig;
    const cylBox = el('div', { class: 'ff-section-box' }, [
      el('div', { class: 'ff-section-title' }, ['Cylinder & Load Parameters']),
      el('div', { class: 'ff-field-row' }, [
        makeField(
          'Bore (mm)',
          makeNumberInput(cc.boreMm, 1, (val) => {
            callbacks.onMutateProject('Edit bore', (proj) => {
              const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
              if (c?.cylinderConfig) c.cylinderConfig.boreMm = Math.max(4, val);
            });
          })
        ),
        makeField(
          'Rod (mm)',
          makeNumberInput(cc.rodMm, 1, (val) => {
            callbacks.onMutateProject('Edit rod', (proj) => {
              const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
              if (c?.cylinderConfig) c.cylinderConfig.rodMm = Math.max(0, val);
            });
          })
        ),
      ]),
      el('div', { class: 'ff-field-row' }, [
        makeField(
          'Stroke (mm)',
          makeNumberInput(cc.strokeMm, 10, (val) => {
            callbacks.onMutateProject('Edit stroke', (proj) => {
              const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
              if (c?.cylinderConfig) c.cylinderConfig.strokeMm = Math.max(5, val);
            });
          })
        ),
        makeField(
          'External Load (N)',
          makeNumberInput(cc.externalLoadN, 10, (val) => {
            callbacks.onMutateProject('Edit load', (proj) => {
              const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
              if (c?.cylinderConfig) c.cylinderConfig.externalLoadN = val;
            });
          })
        ),
      ]),
      el('div', { class: 'ff-field-row' }, [
        makeField(
          'Piston Mass (kg)',
          makeNumberInput(cc.pistonMassKg, 0.1, (val) => {
            callbacks.onMutateProject('Edit mass', (proj) => {
              const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
              if (c?.cylinderConfig) c.cylinderConfig.pistonMassKg = Math.max(0.05, val);
            });
          })
        ),
        makeField(
          'Inclination (deg)',
          makeNumberInput(cc.inclinationDeg, 5, (val) => {
            callbacks.onMutateProject('Edit inclination', (proj) => {
              const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
              if (c?.cylinderConfig) c.cylinderConfig.inclinationDeg = val;
            });
          })
        ),
      ]),
      makeField(
        'Actuating Labels (e.g. BG1:0, BG2:100)',
        makeTextInput(
          cc.markers.map((m) => `${m.label}:${m.startMm}`).join(', '),
          (val) => {
            callbacks.onMutateProject('Edit cylinder markers', (proj) => {
              const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
              if (!c?.cylinderConfig) return;
              const parsed = val
                .split(',')
                .map((part) => part.trim())
                .filter(Boolean)
                .map((part) => {
                  const [lbl, posStr] = part.split(':');
                  const pos = Number(posStr ?? 0);
                  return { label: (lbl ?? '').trim(), startMm: Number.isFinite(pos) ? pos : 0, endMm: Number.isFinite(pos) ? pos : 0 };
                })
                .filter((m) => m.label.length > 0);
              c.cylinderConfig.markers = parsed;
            });
          }
        )
      ),
    ]);
    container.append(cylBox);
  }

  // Dynamic Parameter Schema editor
  if (spec && spec.paramSchema.length > 0) {
    const paramBox = el('div', { class: 'ff-section-box' }, [
      el('div', { class: 'ff-section-title' }, ['Component Parameters']),
    ]);
    for (const field of spec.paramSchema) {
      const curVal = selectedComponent.params[field.key] ?? spec.defaultParams[field.key];
      const lbl = field.unit ? `${field.label} (${field.unit})` : field.label;
      if (field.type === 'number') {
        paramBox.append(
          makeField(
            lbl,
            makeNumberInput(Number(curVal ?? 0), field.step ?? 0.1, (val) => {
              callbacks.onMutateProject(`Edit ${field.key}`, (proj) => {
                const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
                if (c) c.params[field.key] = val;
              });
            })
          )
        );
      } else if (field.type === 'boolean') {
        paramBox.append(
          makeField(
            lbl,
            makeSelect(
              String(Boolean(curVal)),
              [
                { value: 'false', label: 'False' },
                { value: 'true', label: 'True' },
              ],
              (val) => {
                callbacks.onMutateProject(`Toggle ${field.key}`, (proj) => {
                  const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
                  if (c) c.params[field.key] = val === 'true';
                });
              }
            )
          )
        );
      } else if (field.type === 'enum' && field.options) {
        paramBox.append(
          makeField(
            lbl,
            makeSelect(
              String(curVal ?? ''),
              field.options.map((o) => ({ value: String(o.value), label: o.label })),
              (val) => {
                callbacks.onMutateProject(`Edit ${field.key}`, (proj) => {
                  const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
                  if (c) c.params[field.key] = val;
                });
              }
            )
          )
        );
      } else {
        paramBox.append(
          makeField(
            lbl,
            makeTextInput(String(curVal ?? ''), (val) => {
              callbacks.onMutateProject(`Edit ${field.key}`, (proj) => {
                const c = proj.pages.find((p) => p.id === page.id)?.components.find((x) => x.id === compId);
                if (c) c.params[field.key] = val;
              });
            })
          )
        );
      }
    }
    container.append(paramBox);
  }

  // Delete button
  const delBtn = el('button', { class: 'ff-btn danger', style: 'width:100%;justify-content:center;' }, [
    'Delete Component (Del)',
  ]);
  delBtn.addEventListener('click', () => callbacks.onDeleteComponent(compId));
  container.append(delBtn);
}

function renderProjectPageInspector(
  container: HTMLElement,
  project: FluidForgeProject,
  page: CircuitPage,
  callbacks: InspectorCallbacks
): void {
  const frame = page.drawingFrame;
  const sim = project.simulationSettings;

  container.append(
    el('div', { class: 'ff-section-box' }, [
      el('div', { class: 'ff-section-title' }, ['Drawing Frame & Title Block']),
      makeField(
        'Project Title',
        makeTextInput(project.name, (val) => {
          callbacks.onMutateProject('Rename project', (proj) => {
            proj.name = val;
            const p = proj.pages.find((x) => x.id === page.id);
            if (p) p.drawingFrame.titleBlock.title = val;
          });
        })
      ),
      makeField(
        'Author',
        makeTextInput(frame.titleBlock.author, (val) => {
          callbacks.onMutateProject('Edit author', (proj) => {
            proj.author = val;
            const p = proj.pages.find((x) => x.id === page.id);
            if (p) p.drawingFrame.titleBlock.author = val;
          });
        })
      ),
      el('div', { class: 'ff-field-row' }, [
        makeField(
          'Paper Format',
          makeSelect(
            frame.format,
            ['A4', 'A3', 'A2', 'A1', 'A0'].map((f) => ({ value: f, label: `ISO ${f}` })),
            (val) => {
              callbacks.onMutateProject('Resize drawing frame', (proj) => {
                const p = proj.pages.find((x) => x.id === page.id);
                if (!p) return;
                const fmt = val as Exclude<PaperFormat, 'custom'>;
                const dims = PAPER_DIMENSIONS[fmt][p.drawingFrame.orientation];
                p.drawingFrame.format = fmt;
                p.drawingFrame.widthMm = dims.widthMm;
                p.drawingFrame.heightMm = dims.heightMm;
              });
            }
          )
        ),
        makeField(
          'Orientation',
          makeSelect(
            frame.orientation,
            [
              { value: 'landscape', label: 'Landscape' },
              { value: 'portrait', label: 'Portrait' },
            ],
            (val) => {
              callbacks.onMutateProject('Change orientation', (proj) => {
                const p = proj.pages.find((x) => x.id === page.id);
                if (!p) return;
                p.drawingFrame.orientation = val as 'landscape' | 'portrait';
                if (p.drawingFrame.format !== 'custom') {
                  const dims = PAPER_DIMENSIONS[p.drawingFrame.format][p.drawingFrame.orientation];
                  p.drawingFrame.widthMm = dims.widthMm;
                  p.drawingFrame.heightMm = dims.heightMm;
                }
              });
            }
          )
        ),
      ]),
      el('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:6px;' }, [
        el('span', { style: 'font-size:11px;color:var(--text-muted);font-family:var(--font-mono);' }, [
          `${frame.widthMm} × ${frame.heightMm} mm`,
        ]),
        (() => {
          const fitBtn = el('button', { class: 'ff-btn', style: 'padding:2px 8px;font-size:11px;' }, ['Fit Frame to Content']);
          fitBtn.addEventListener('click', () => {
            callbacks.onMutateProject('Fit frame to content', (proj) => {
              const p = proj.pages.find((x) => x.id === page.id);
              if (p) p.drawingFrame = fitDrawingFrameToContent(p);
            });
          });
          return fitBtn;
        })(),
      ]),
    ]),
    el('div', { class: 'ff-section-box' }, [
      el('div', { class: 'ff-section-title' }, ['Physics & GRAFCET Settings']),
      el('div', { class: 'ff-field-row' }, [
        makeField(
          'Time Step (ms)',
          makeNumberInput(sim.timeStepS * 1000, 0.5, (val) => {
            callbacks.onMutateProject('Change dt', (proj) => {
              proj.simulationSettings.timeStepS = Math.max(0.0005, Math.min(0.02, val / 1000));
            });
          })
        ),
        makeField(
          'Slow Motion',
          makeSelect(
            String(sim.slowMotionFactor),
            [
              { value: '1', label: '1x (Real-time)' },
              { value: '2', label: '1:2' },
              { value: '5', label: '1:5' },
              { value: '10', label: '1:10' },
            ],
            (val) => {
              callbacks.onMutateProject('Change slow-motion', (proj) => {
                proj.simulationSettings.slowMotionFactor = Number(val);
              });
            }
          )
        ),
      ]),
      el('div', { class: 'ff-field-row' }, [
        makeField(
          'Oil Viscosity (cSt)',
          makeNumberInput(sim.fluidViscosityCSt, 2, (val) => {
            callbacks.onMutateProject('Edit viscosity', (proj) => {
              proj.simulationSettings.fluidViscosityCSt = Math.max(5, val);
            });
          })
        ),
        makeField(
          'GRAFCET Mode',
          makeSelect(
            project.grafcetSettings.mode,
            [
              { value: 'control', label: 'Control (GrafControl)' },
              { value: 'view', label: 'Observe (GrafView)' },
              { value: 'edit', label: 'Edit Only (GrafEdit)' },
            ],
            (val) => {
              callbacks.onMutateProject('Change GRAFCET mode', (proj) => {
                proj.grafcetSettings.mode = val as 'edit' | 'view' | 'control';
              });
            }
          )
        ),
      ]),
    ]),
    el('div', { style: 'font-size:11px;color:var(--text-muted);padding:4px;' }, [
      'Tip: Click any component on the canvas to configure its parameters, valves, cylinders, markers, and links. During simulation, click pushbuttons, switches, or manual valve overrides directly to actuate them.',
    ])
  );
}
