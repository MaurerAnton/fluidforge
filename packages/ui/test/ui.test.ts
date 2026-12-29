// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEmptyPage } from '../../core/src/index.ts';
import {
  renderDisplacementStepCanvas,
  renderOscilloscopeCanvas,
  renderStateDiagramCanvas,
} from '../src/oscilloscope.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function createMockCanvas(width = 640, height = 200) {
  const ops: string[] = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    save: () => ops.push('save'),
    restore: () => ops.push('restore'),
    scale: () => ops.push('scale'),
    fillRect: () => ops.push('fillRect'),
    strokeRect: () => ops.push('strokeRect'),
    beginPath: () => ops.push('beginPath'),
    moveTo: () => ops.push('moveTo'),
    lineTo: () => ops.push('lineTo'),
    stroke: () => ops.push('stroke'),
    rect: () => ops.push('rect'),
    clip: () => ops.push('clip'),
    fillText: (t: string) => ops.push(`text:${t}`),
  };
  const canvas = {
    width,
    height,
    getBoundingClientRect: () => ({ width, height, left: 0, top: 0, right: width, bottom: height }),
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;
  return { canvas, ops };
}

describe('FluidForge UI plotting & assets integrity', () => {
  it('renders oscilloscope, state diagram, and displacement-step canvases cleanly', () => {
    (globalThis as unknown as { window?: { devicePixelRatio: number } }).window = { devicePixelRatio: 1 };
    const channels = [
      {
        id: 'c1',
        componentId: 'cyl1',
        property: 'positionMm',
        label: '-MM1 Pos',
        unit: 'mm',
        color: '#38bdf8',
        samples: [
          { t: 0, v: 0 },
          { t: 0.2, v: 50 },
          { t: 0.5, v: 100 },
        ],
      },
    ];

    const m1 = createMockCanvas();
    renderOscilloscopeCanvas(m1.canvas, channels, 0.5, { timeWindowS: 5, dark: false });
    assert.ok(m1.ops.includes('stroke'));
    assert.ok(m1.ops.some((o) => o.includes('-MM1 Pos')));

    const m2 = createMockCanvas();
    renderStateDiagramCanvas(m2.canvas, channels, 0.5, true);
    assert.ok(m2.ops.includes('stroke'));

    const page = createEmptyPage({ name: 'PlotTest' });
    const m3 = createMockCanvas();
    renderDisplacementStepCanvas(m3.canvas, page, [], null, false);
    assert.ok(m3.ops.some((o) => o.includes('Displacement-Step')));
  });

  it('ships valid HTML entrypoint, CSS studio styles, and Vite config', () => {
    const uiDir = path.resolve(__dirname, '..');
    const html = fs.readFileSync(path.join(uiDir, 'index.html'), 'utf-8');
    const css = fs.readFileSync(path.join(uiDir, 'src', 'styles.css'), 'utf-8');
    const vite = fs.readFileSync(path.join(uiDir, 'vite.config.ts'), 'utf-8');
    assert.ok(html.includes('FluidForge'));
    assert.ok(html.includes('./src/main.ts'));
    assert.ok(css.includes('--accent'));
    assert.ok(css.includes("data-theme='dark'"));
    assert.ok(vite.includes('@fluidforge/core'));
  });
});
