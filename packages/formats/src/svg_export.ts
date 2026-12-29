// SPDX-License-Identifier: AGPL-3.0-only
// Standalone printable SVG exporter wrapper for FluidForge schematics.

import type { CircuitPage, SimulationSnapshot } from '../../core/src/types.ts';
import { LIGHT_THEME, renderPageToSvg, type PageRenderOptions } from '../../symbols/src/index.ts';

export function exportPageToSvg(
  page: CircuitPage,
  snapshot?: SimulationSnapshot,
  options?: PageRenderOptions
): string {
  return renderPageToSvg(page, snapshot, {
    theme: LIGHT_THEME,
    showGrid: false,
    showPorts: false,
    showValues: Boolean(snapshot),
    ...options,
  });
}
