// SPDX-License-Identifier: AGPL-3.0-only
// Live Oscilloscope, State Diagram, and Displacement-Step (Weg-Schritt) Canvas renderers.

import type {
  CircuitPage,
  DisplacementStepPoint,
  OscilloscopeChannel,
  SimulationSnapshot,
} from '../../core/src/types.ts';

export interface OscilloscopeViewOptions {
  timeWindowS: number;
  dark: boolean;
  hiddenChannelIds?: Set<string>;
}

/** Renders a multi-channel engineering oscilloscope with grid, autoscale/range labels, and legend. */
export function renderOscilloscopeCanvas(
  canvas: HTMLCanvasElement,
  channels: OscilloscopeChannel[],
  currentTimeS: number,
  options: OscilloscopeViewOptions
): void {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(300, Math.floor(rect.width || canvas.width || 600));
  const h = Math.max(120, Math.floor(rect.height || canvas.height || 180));
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);

  const bg = options.dark ? '#0a0f1d' : '#0f172a';
  const grid = options.dark ? '#1e293b' : '#1e293b';
  const axis = '#475569';
  const textCol = '#cbd5e1';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const padL = 52;
  const padR = 14;
  const padT = 22;
  const padB = 24;
  const plotW = Math.max(60, w - padL - padR);
  const plotH = Math.max(50, h - padT - padB);

  const windowS = Math.max(0.2, options.timeWindowS);
  const tEnd = Math.max(windowS, currentTimeS);
  const tStart = Math.max(0, tEnd - windowS);

  // Graticule grid (10x4 divisions)
  ctx.strokeStyle = grid;
  ctx.lineWidth = 1;
  for (let gx = 0; gx <= 10; gx++) {
    const x = padL + (plotW * gx) / 10;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();
  }
  for (let gy = 0; gy <= 4; gy++) {
    const y = padT + (plotH * gy) / 4;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
  }

  ctx.strokeStyle = axis;
  ctx.strokeRect(padL, padT, plotW, plotH);

  // Time axis labels
  ctx.fillStyle = textCol;
  ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'center';
  for (let gx = 0; gx <= 5; gx++) {
    const frac = gx / 5;
    const tVal = tStart + frac * (tEnd - tStart);
    ctx.fillText(`${tVal.toFixed(2)}s`, padL + frac * plotW, padT + plotH + 15);
  }

  const visible = channels.filter((c) => !options.hiddenChannelIds?.has(c.id));
  if (visible.length === 0) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 13px "Inter", "Liberation Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Run simulation to capture live pressure, position, voltage & current waveforms', padL + plotW / 2, padT + plotH / 2);
    ctx.restore();
    return;
  }

  // Compute global min/max or per-channel normalized range
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const ch of visible) {
    for (const s of ch.samples) {
      if (s.t < tStart) continue;
      if (s.v < yMin) yMin = s.v;
      if (s.v > yMax) yMax = s.v;
    }
  }
  if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
    yMin = 0;
    yMax = 10;
  }
  if (Math.abs(yMax - yMin) < 1e-3) {
    yMin -= 1;
    yMax += 1;
  }
  const ySpan = yMax - yMin;
  yMin -= ySpan * 0.08;
  yMax += ySpan * 0.08;

  // Y axis ticks
  ctx.textAlign = 'right';
  ctx.fillStyle = textCol;
  for (let gy = 0; gy <= 4; gy++) {
    const frac = gy / 4;
    const val = yMax - frac * (yMax - yMin);
    ctx.fillText(val.toFixed(1), padL - 6, padT + frac * plotH + 3);
  }

  // Plot waveforms
  ctx.save();
  ctx.beginPath();
  ctx.rect(padL, padT, plotW, plotH);
  ctx.clip();

  for (const ch of visible) {
    ctx.strokeStyle = ch.color || '#38bdf8';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    let started = false;
    for (const s of ch.samples) {
      if (s.t < tStart - 0.05) continue;
      const x = padL + ((s.t - tStart) / Math.max(1e-6, tEnd - tStart)) * plotW;
      const y = padT + (1 - (s.v - yMin) / (yMax - yMin)) * plotH;
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }
  ctx.restore();

  // Top legend bar with latest values
  let lx = padL;
  ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'left';
  for (const ch of visible.slice(0, 6)) {
    const last = ch.samples[ch.samples.length - 1];
    const txt = `${ch.label}: ${last ? last.v.toFixed(1) : '0.0'}${ch.unit}`;
    ctx.fillStyle = ch.color || '#38bdf8';
    ctx.fillRect(lx, 6, 8, 8);
    ctx.fillStyle = textCol;
    ctx.fillText(txt, lx + 12, 14);
    lx += Math.min(180, txt.length * 6.8 + 24);
  }

  ctx.restore();
}

/** Renders a FluidSIM-style stacked State Diagram (individual normalized horizontal tracks per actuator/relay/valve). */
export function renderStateDiagramCanvas(
  canvas: HTMLCanvasElement,
  channels: OscilloscopeChannel[],
  currentTimeS: number,
  dark: boolean
): void {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(300, Math.floor(rect.width || canvas.width || 600));
  const h = Math.max(120, Math.floor(rect.height || canvas.height || 180));
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.fillStyle = dark ? '#111827' : '#ffffff';
  ctx.fillRect(0, 0, w, h);

  const shown = channels.slice(0, 6);
  if (shown.length === 0) {
    ctx.fillStyle = dark ? '#94a3b8' : '#64748b';
    ctx.font = '12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('No state diagram tracks recorded yet — start simulation to plot actuator & signal states.', w / 2, h / 2);
    ctx.restore();
    return;
  }

  const labelW = 135;
  const padR = 12;
  const padT = 8;
  const padB = 20;
  const plotW = Math.max(80, w - labelW - padR);
  const trackH = Math.max(22, (h - padT - padB) / shown.length);
  const tEnd = Math.max(2, currentTimeS);
  const tStart = Math.max(0, tEnd - 10);

  for (let i = 0; i < shown.length; i++) {
    const ch = shown[i]!;
    const yTop = padT + i * trackH;
    const yBot = yTop + trackH - 4;

    ctx.fillStyle = i % 2 === 0 ? (dark ? '#1e293b' : '#f8fafc') : (dark ? '#0f172a' : '#ffffff');
    ctx.fillRect(labelW, yTop, plotW, trackH - 2);
    ctx.strokeStyle = dark ? '#334155' : '#cbd5e1';
    ctx.strokeRect(labelW, yTop, plotW, trackH - 2);

    ctx.fillStyle = dark ? '#e2e8f0' : '#0f172a';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    const last = ch.samples[ch.samples.length - 1];
    ctx.fillText(`${ch.label}`, 6, yTop + 13);
    ctx.fillStyle = dark ? '#94a3b8' : '#64748b';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(last ? `${last.v.toFixed(1)} ${ch.unit}` : `0 ${ch.unit}`, 6, yTop + 25);

    let lo = Infinity;
    let hi = -Infinity;
    for (const s of ch.samples) {
      if (s.v < lo) lo = s.v;
      if (s.v > hi) hi = s.v;
    }
    if (!Number.isFinite(lo) || hi - lo < 1e-4) {
      lo = 0;
      hi = Math.max(1, hi || 1);
    }

    ctx.strokeStyle = ch.color || '#2563eb';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    let started = false;
    for (const s of ch.samples) {
      if (s.t < tStart) continue;
      const x = labelW + ((s.t - tStart) / Math.max(1e-6, tEnd - tStart)) * plotW;
      const norm = (s.v - lo) / (hi - lo);
      const y = yBot - 3 - norm * (trackH - 10);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }

  ctx.restore();
}

/** Renders a DIN/ISO Displacement-Step (Weg-Schritt / Functional) Diagram across cylinder motion steps. */
export function renderDisplacementStepCanvas(
  canvas: HTMLCanvasElement,
  page: CircuitPage,
  points: DisplacementStepPoint[],
  snapshot: SimulationSnapshot | null,
  dark: boolean
): void {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(300, Math.floor(rect.width || canvas.width || 600));
  const h = Math.max(120, Math.floor(rect.height || canvas.height || 180));
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.fillStyle = dark ? '#111827' : '#ffffff';
  ctx.fillRect(0, 0, w, h);

  const actuators = page.components.filter((c) => Boolean(c.cylinderConfig));
  if (actuators.length === 0) {
    ctx.fillStyle = dark ? '#94a3b8' : '#64748b';
    ctx.font = '12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Add pneumatic or hydraulic cylinders to plot a DIN Displacement-Step (Weg-Schritt) diagram.', w / 2, h / 2);
    ctx.restore();
    return;
  }

  const labelW = 120;
  const padR = 16;
  const padT = 22;
  const padB = 18;
  const plotW = Math.max(80, w - labelW - padR);
  const rowH = Math.max(30, (h - padT - padB) / actuators.length);
  const stepCols = Math.max(6, points.length);

  // Vertical step column gridlines
  ctx.strokeStyle = dark ? '#334155' : '#cbd5e1';
  ctx.fillStyle = dark ? '#cbd5e1' : '#334155';
  ctx.font = '10px ui-monospace, monospace';
  ctx.textAlign = 'center';
  for (let s = 0; s <= stepCols; s++) {
    const x = labelW + (plotW * s) / stepCols;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + rowH * actuators.length);
    ctx.stroke();
    if (s < stepCols) {
      ctx.fillText(`Step ${s + 1}`, x + plotW / (2 * stepCols), 14);
    }
  }

  const colors = ['#2563eb', '#dc2626', '#16a34a', '#9333ea', '#ea580c'];

  for (let i = 0; i < actuators.length; i++) {
    const cyl = actuators[i]!;
    const yTop = padT + i * rowH;
    const yBot = yTop + rowH;
    ctx.strokeStyle = dark ? '#475569' : '#94a3b8';
    ctx.strokeRect(labelW, yTop, plotW, rowH);

    const livePos = snapshot?.components[cyl.id]?.positionMm ?? 0;
    const stroke = cyl.cylinderConfig?.strokeMm ?? 100;
    ctx.fillStyle = dark ? '#e2e8f0' : '#0f172a';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${cyl.designation}`, 8, yTop + 14);
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillStyle = dark ? '#94a3b8' : '#64748b';
    ctx.fillText(`${livePos.toFixed(1)}/${stroke}mm`, 8, yTop + 27);
    ctx.fillText('1', labelW - 14, yTop + 11);
    ctx.fillText('0', labelW - 14, yBot - 4);

    if (points.length >= 2) {
      ctx.strokeStyle = colors[i % colors.length]!;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let p = 0; p < points.length; p++) {
        const pt = points[p]!;
        const x = labelW + (plotW * p) / stepCols;
        const ratio = Math.max(0, Math.min(1, pt.values[cyl.id] ?? 0));
        const y = yBot - 5 - ratio * (rowH - 10);
        if (p === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  ctx.restore();
}
