// SPDX-License-Identifier: AGPL-3.0-only
// Barrel export for @fluidforge/examples: 16 original AGPL-3.0-only didactic engineering circuits.

import type { Domain, FluidForgeProject } from '../../core/src/types.ts';
import {
  PNEUMATICS_HYDRAULICS_EXAMPLES,
  type ExampleDifficulty,
  type ExampleEntry,
} from './pneumatics_hydraulics.ts';
import { ELECTRICS_DIGITAL_PLC_EXAMPLES } from './electrics_digital_plc.ts';
import { PLC_FAULTS_EXAMPLES } from './plc_faults.ts';

export type { ExampleDifficulty, ExampleEntry };

/** Public metadata descriptor for a didactic example circuit in the FluidForge library. */
export interface ExampleMetadata {
  id: string;
  title: string;
  domain: Domain;
  difficulty: ExampleDifficulty;
  description: string;
  tags: readonly string[];
}

const ALL_EXAMPLE_ENTRIES: readonly ExampleEntry[] = [
  ...PNEUMATICS_HYDRAULICS_EXAMPLES,
  ...ELECTRICS_DIGITAL_PLC_EXAMPLES,
  ...PLC_FAULTS_EXAMPLES,
];

const ENTRY_BY_ID = new Map<string, ExampleEntry>();
for (const entry of ALL_EXAMPLE_ENTRIES) {
  ENTRY_BY_ID.set(entry.id, entry);
}

/** Read-only metadata catalog of all built-in didactic examples (16 circuits). */
export const EXAMPLE_LIBRARY: readonly ExampleMetadata[] = Object.freeze(
  ALL_EXAMPLE_ENTRIES.map((entry) =>
    Object.freeze({
      id: entry.id,
      title: entry.title,
      domain: entry.domain,
      difficulty: entry.difficulty,
      description: entry.description,
      tags: Object.freeze([...entry.tags]),
    })
  )
);

/** Returns metadata for every built-in didactic example circuit. */
export function listExamples(): readonly ExampleMetadata[] {
  return EXAMPLE_LIBRARY;
}

/** Instantiates a fresh, independent FluidForgeProject for the requested example ID. */
export function getExampleProject(id: string): FluidForgeProject {
  const entry = ENTRY_BY_ID.get(id);
  if (!entry) {
    const known = ALL_EXAMPLE_ENTRIES.map((e) => e.id).join(', ');
    throw new Error(`Unknown FluidForge example "${id}". Available examples: ${known}`);
  }
  return entry.build();
}
