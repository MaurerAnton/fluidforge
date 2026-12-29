// SPDX-License-Identifier: AGPL-3.0-only
// Theme palette and color mapping helpers for FluidForge vector symbol rendering.

import type { Domain, PortType } from '../../core/src/types.ts';

export interface SchematicTheme {
  name: 'light' | 'dark';
  /** Paper / canvas background color. */
  paperBackground: string;
  /** Outer ISO border stroke and fill. */
  frameStroke: string;
  frameOuterStroke: string;
  frameFill: string;
  frameLabelFill: string;
  /** Grid lines. */
  gridLine: string;
  gridLineMajor: string;
  /** Default component symbol drawing colors. */
  symbolStroke: string;
  symbolFill: string;
  symbolSubtleFill: string;
  symbolSecondaryStroke: string;
  /** Text colors. */
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textOnAccent: string;
  /** Pneumatic wire colors (ISO 1219-1 / FluidSIM convention). */
  wireWorking: string;
  wireLowPressure: string;
  wirePilot: string;
  wireDrain: string;
  vacuumColor: string;
  /** Hydraulic wire colors. */
  hydHighPressure: string;
  hydPilotLow: string;
  hydDrain: string;
  /** Electrical wire and potential colors (IEC 60204-1 / DIN EN 60204-1). */
  elec24V: string;
  elec0V: string;
  elecWire: string;
  elecSignal: string;
  elecNeutral: string;
  /** Digital & GRAFCET state colors. */
  digitalActive: string;
  digitalInactive: string;
  digitalWire: string;
  grafcetActive: string;
  grafcetInactive: string;
  grafcetStroke: string;
  grafcetToken: string;
  /** Measured / energized tints. */
  energizedFill: string;
  energizedStroke: string;
  energizedGlow: string;
  lampOnFill: string;
  lampOnStroke: string;
  coilOnFill: string;
  coilOnStroke: string;
  activeBoxFill: string;
  activeBoxStroke: string;
  activeActionFill: string;
  /** Chamber / level fluid tints. */
  pneumaticFillTint: string;
  hydraulicFillTint: string;
  vacuumFillTint: string;
  /** Interaction and diagnostics. */
  selectionColor: string;
  selectionFill: string;
  hoverColor: string;
  warningColor: string;
  faultColor: string;
  faultFill: string;
  /** 7-segment LED display colors. */
  segOnColor: string;
  segOffColor: string;
  segBackground: string;
  /** Valve / switch highlight colors. */
  spoolGlow: string;
  metalFill: string;
  rubberFill: string;
  glassFill: string;
}

export const LIGHT_THEME: SchematicTheme = {
  name: 'light',
  paperBackground: '#ffffff',
  frameStroke: '#111827',
  frameOuterStroke: '#111827',
  frameFill: '#f8fafc',
  frameLabelFill: '#e2e8f0',
  gridLine: '#e5e7eb',
  gridLineMajor: '#cbd5e1',
  symbolStroke: '#111827',
  symbolFill: '#ffffff',
  symbolSubtleFill: '#f3f4f6',
  symbolSecondaryStroke: '#374151',
  textPrimary: '#111827',
  textSecondary: '#374151',
  textMuted: '#6b7280',
  textOnAccent: '#ffffff',
  wireWorking: '#0052cc',
  wireLowPressure: '#66a3ff',
  wirePilot: '#2563eb',
  wireDrain: '#4b5563',
  vacuumColor: '#0284c7',
  hydHighPressure: '#b91c1c',
  hydPilotLow: '#f97316',
  hydDrain: '#57534e',
  elec24V: '#dc2626',
  elec0V: '#1d4ed8',
  elecWire: '#1f2937',
  elecSignal: '#7c3aed',
  elecNeutral: '#0284c7',
  digitalActive: '#16a34a',
  digitalInactive: '#9ca3af',
  digitalWire: '#334155',
  grafcetActive: '#16a34a',
  grafcetInactive: '#6b7280',
  grafcetStroke: '#111827',
  grafcetToken: '#dc2626',
  energizedFill: '#fef08a',
  energizedStroke: '#d97706',
  energizedGlow: '#fbbf24',
  lampOnFill: '#fde047',
  lampOnStroke: '#ca8a04',
  coilOnFill: '#fed7aa',
  coilOnStroke: '#ea580c',
  activeBoxFill: '#dbeafe',
  activeBoxStroke: '#0052cc',
  activeActionFill: '#dcfce7',
  pneumaticFillTint: '#dbeafe',
  hydraulicFillTint: '#fee2e2',
  vacuumFillTint: '#e0f2fe',
  selectionColor: '#0284c7',
  selectionFill: '#e0f2fe',
  hoverColor: '#38bdf8',
  warningColor: '#d97706',
  faultColor: '#dc2626',
  faultFill: '#fee2e2',
  segOnColor: '#dc2626',
  segOffColor: '#e5e7eb',
  segBackground: '#111827',
  spoolGlow: '#93c5fd',
  metalFill: '#e5e7eb',
  rubberFill: '#374151',
  glassFill: '#eff6ff',
};

export const DARK_THEME: SchematicTheme = {
  name: 'dark',
  paperBackground: '#0b1220',
  frameStroke: '#94a3b8',
  frameOuterStroke: '#cbd5e1',
  frameFill: '#0f172a',
  frameLabelFill: '#1e293b',
  gridLine: '#172033',
  gridLineMajor: '#24324a',
  symbolStroke: '#f1f5f9',
  symbolFill: '#0f172a',
  symbolSubtleFill: '#1e293b',
  symbolSecondaryStroke: '#cbd5e1',
  textPrimary: '#f8fafc',
  textSecondary: '#cbd5e1',
  textMuted: '#94a3b8',
  textOnAccent: '#0b1220',
  wireWorking: '#38bdf8',
  wireLowPressure: '#7dd3fc',
  wirePilot: '#60a5fa',
  wireDrain: '#94a3b8',
  vacuumColor: '#22d3ee',
  hydHighPressure: '#f87171',
  hydPilotLow: '#fb923c',
  hydDrain: '#a8a29e',
  elec24V: '#f87171',
  elec0V: '#60a5fa',
  elecWire: '#cbd5e1',
  elecSignal: '#c084fc',
  elecNeutral: '#38bdf8',
  digitalActive: '#4ade80',
  digitalInactive: '#475569',
  digitalWire: '#94a3b8',
  grafcetActive: '#4ade80',
  grafcetInactive: '#64748b',
  grafcetStroke: '#f1f5f9',
  grafcetToken: '#f87171',
  energizedFill: '#854d0e',
  energizedStroke: '#facc15',
  energizedGlow: '#fde047',
  lampOnFill: '#facc15',
  lampOnStroke: '#fef08a',
  coilOnFill: '#7c2d12',
  coilOnStroke: '#fb923c',
  activeBoxFill: '#1e3a5f',
  activeBoxStroke: '#38bdf8',
  activeActionFill: '#14532d',
  pneumaticFillTint: '#1e3a5f',
  hydraulicFillTint: '#4c1d1d',
  vacuumFillTint: '#164e63',
  selectionColor: '#38bdf8',
  selectionFill: '#0c4a6e',
  hoverColor: '#7dd3fc',
  warningColor: '#fbbf24',
  faultColor: '#f87171',
  faultFill: '#450a0a',
  segOnColor: '#ef4444',
  segOffColor: '#1e293b',
  segBackground: '#020617',
  spoolGlow: '#38bdf8',
  metalFill: '#334155',
  rubberFill: '#94a3b8',
  glassFill: '#1e293b',
};

/**
 * Determine wire / chamber color from pressure value in bar and fluid domain.
 */
export function getPressureColor(
  pressureBar: number | undefined,
  domain: Domain | PortType,
  theme: SchematicTheme = LIGHT_THEME,
): string {
  const isHydraulic = domain === 'hydraulic';
  if (isHydraulic) {
    if (pressureBar === undefined || !Number.isFinite(pressureBar)) {
      return theme.hydDrain;
    }
    if (Math.abs(pressureBar) <= 0.15) {
      return theme.textMuted;
    }
    if (pressureBar >= 25 || pressureBar < -0.2) {
      return theme.hydHighPressure;
    }
    return theme.hydPilotLow;
  }

  // Pneumatic / vacuum
  if (pressureBar === undefined || !Number.isFinite(pressureBar)) {
    return theme.wireDrain;
  }
  if (pressureBar < -0.05) {
    return theme.vacuumColor;
  }
  if (Math.abs(pressureBar) <= 0.15) {
    return theme.textMuted;
  }
  if (pressureBar >= 2.2) {
    return theme.wireWorking;
  }
  return theme.wireLowPressure;
}

/**
 * Determine electrical wire color from voltage (V) and energized state.
 */
export function getVoltageColor(
  voltageV: number | undefined,
  energized: boolean,
  theme: SchematicTheme = LIGHT_THEME,
): string {
  if (voltageV !== undefined && Number.isFinite(voltageV)) {
    const absV = Math.abs(voltageV);
    if (absV >= 18) {
      return theme.elec24V;
    }
    if (absV > 0.5) {
      return energized ? theme.elec24V : theme.elecSignal;
    }
    if (absV <= 0.5 && (energized || absV === 0)) {
      return theme.elec0V;
    }
  }
  if (energized) {
    return theme.elec24V;
  }
  return theme.elecWire;
}

/**
 * Parse `#rrggbb` into [r, g, b]. Returns null for non-hex colors.
 */
export function parseHexColor(hex: string): [number, number, number] | null {
  const clean = hex.trim();
  if (!clean.startsWith('#') || clean.length !== 7) {
    return null;
  }
  const r = Number.parseInt(clean.slice(1, 3), 16);
  const g = Number.parseInt(clean.slice(3, 5), 16);
  const b = Number.parseInt(clean.slice(5, 7), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return null;
  }
  return [r, g, b];
}

/**
 * Blend foreground hex color into background hex color with ratio t in [0, 1].
 */
export function mixColors(bgHex: string, fgHex: string, t: number): string {
  const bg = parseHexColor(bgHex);
  const fg = parseHexColor(fgHex);
  if (!bg || !fg) {
    return t >= 0.5 ? fgHex : bgHex;
  }
  const k = Math.max(0, Math.min(1, t));
  const r = Math.round(bg[0] + (fg[0] - bg[0]) * k);
  const g = Math.round(bg[1] + (fg[1] - bg[1]) * k);
  const b = Math.round(bg[2] + (fg[2] - bg[2]) * k);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}
