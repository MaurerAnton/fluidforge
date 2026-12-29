// SPDX-License-Identifier: AGPL-3.0-only
// Programmatic headless CLI runner for FluidForge (simulation, ERC, BOM, vector export, and .circ conversion).

import fs from 'node:fs';
import path from 'node:path';
import type { FluidForgeProject, SimulationSnapshot } from '../../core/src/types.ts';
import {
  deserializeProject,
  generateBom,
  generateCableList,
  generateCrossReferences,
  generateTerminalList,
  runErcCheck,
  serializeProject,
} from '../../core/src/index.ts';
import { SimulationEngine } from '../../physics/src/index.ts';
import {
  exportBomToCsv,
  exportBomToHtml,
  exportBomToMarkdown,
  exportCablesToCsv,
  exportCrossReferencesToCsv,
  exportOscilloscopeToCsv,
  exportPageToCircBytes,
  exportPageToDxf,
  exportPageToSvg,
  exportProjectToFsprjBytes,
  exportProjectToPdf,
  exportTerminalsToCsv,
  importCircOrFsprj,
} from '../../formats/src/index.ts';
import { getExampleProject, listExamples } from '../../examples/src/index.ts';

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export async function loadProjectFromPath(filePath: string): Promise<FluidForgeProject> {
  const bytes = new Uint8Array(fs.readFileSync(filePath));
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.circ') || lower.endsWith('.fsprj') || lower.endsWith('.xml')) {
    const res = await importCircOrFsprj(bytes, path.basename(filePath));
    return res.project;
  }
  return deserializeProject(new TextDecoder('utf-8').decode(bytes));
}

function getFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

export async function runCli(argv: string[]): Promise<CliResult> {
  const [cmd, ...rest] = argv;

  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    const help = [
      'FluidForge CLI v1.0.0 (AGPL-3.0-only)',
      '',
      'Usage:',
      '  fluidforge examples                                       List all built-in didactic circuits',
      '  fluidforge verify-all                                     Run ERC + headless simulation on every built-in example',
      '  fluidforge erc <file | --example id>                      Run Electrical & Fluid Design Rule Check',
      '  fluidforge simulate <file | --example id> [--duration 2] [--actuate id1,id2] [--csv out.csv]',
      '  fluidforge bom <file | --example id> [--format csv|md|html|json] [--out file]',
      '  fluidforge export <file | --example id> --format svg|pdf|dxf|circ|fsprj|ffprj --out <path>',
      '',
    ].join('\n');
    return { exitCode: 0, stdout: help, stderr: '' };
  }

  if (cmd === 'examples') {
    const list = listExamples();
    const lines = list.map((e) => `${e.id.padEnd(26)} [${e.domain.padEnd(10)}] (${e.difficulty.padEnd(12)}) ${e.title}`);
    return { exitCode: 0, stdout: lines.join('\n') + '\n', stderr: '' };
  }

  if (cmd === 'verify-all') {
    const examples = listExamples();
    const lines: string[] = [];
    let failures = 0;
    for (const meta of examples) {
      const proj = getExampleProject(meta.id);
      const diags = runErcCheck(proj);
      const errors = diags.filter((d) => d.severity === 'error');
      const engine = new SimulationEngine(proj);
      const snap: SimulationSnapshot = engine.runFor(0.5);
      const ok = errors.length === 0 && Number.isFinite(snap.timeS) && snap.stepCount > 0;
      if (!ok) failures++;
      lines.push(
        `${ok ? 'PASS' : 'FAIL'} ${meta.id.padEnd(26)} steps=${String(snap.stepCount).padStart(4)} channels=${snap.oscilloscope.length} ercErrors=${errors.length} warnings=${snap.warnings.length}`
      );
    }
    lines.push(`\nVerified ${examples.length} built-in examples (${failures} failures).`);
    return { exitCode: failures === 0 ? 0 : 1, stdout: lines.join('\n') + '\n', stderr: '' };
  }

  const exampleId = getFlag(rest, '--example');
  const positionalFile = rest.find((a, i) => !a.startsWith('--') && (i === 0 || !rest[i - 1]?.startsWith('--')));

  const resolveProject = async (): Promise<FluidForgeProject> => {
    if (exampleId) return getExampleProject(exampleId);
    if (positionalFile) return loadProjectFromPath(positionalFile);
    throw new Error('Provide either a project/.circ file path or --example <id>.');
  };

  try {
    if (cmd === 'erc') {
      const proj = await resolveProject();
      const diags = runErcCheck(proj);
      const out = diags.length === 0
        ? 'ERC PASS: 0 diagnostics.\n'
        : diags.map((d) => `[${d.severity.toUpperCase()}] ${d.code}: ${d.message}`).join('\n') + '\n';
      const hasErrors = diags.some((d) => d.severity === 'error');
      return { exitCode: hasErrors ? 1 : 0, stdout: out, stderr: '' };
    }

    if (cmd === 'simulate') {
      const proj = await resolveProject();
      const durationS = Number(getFlag(rest, '--duration') ?? '2.0');
      const actuateRaw = getFlag(rest, '--actuate') ?? '';
      const csvOut = getFlag(rest, '--csv');
      const engine = new SimulationEngine(proj);

      if (actuateRaw.trim()) {
        const activePage = proj.pages.find((p) => p.id === proj.activePageId) ?? proj.pages[0]!;
        for (const token of actuateRaw.split(',').map((s) => s.trim()).filter(Boolean)) {
          const match = activePage.components.find((c) => c.id === token || c.designation === token);
          engine.setManualInput(match ? match.id : token, true);
        }
      }

      const snap = engine.runFor(Math.max(0.01, durationS));
      if (csvOut) {
        fs.writeFileSync(csvOut, exportOscilloscopeToCsv(snap.oscilloscope), 'utf-8');
      }

      const summary = {
        project: proj.name,
        timeS: Number(snap.timeS.toFixed(4)),
        stepCount: snap.stepCount,
        activeGrafcetSteps: snap.grafcet.activeSteps,
        plcVariables: snap.plc.variables,
        warnings: snap.warnings,
        oscilloscopeChannels: snap.oscilloscope.map((ch) => ({
          label: ch.label,
          unit: ch.unit,
          samples: ch.samples.length,
          lastValue: ch.samples[ch.samples.length - 1]?.v ?? null,
        })),
      };
      return { exitCode: 0, stdout: JSON.stringify(summary, null, 2) + '\n', stderr: '' };
    }

    if (cmd === 'bom') {
      const proj = await resolveProject();
      const format = (getFlag(rest, '--format') ?? 'md').toLowerCase();
      const kind = (getFlag(rest, '--kind') ?? 'bom').toLowerCase();
      const outPath = getFlag(rest, '--out');

      let content = '';
      if (kind === 'terminals') {
        content = exportTerminalsToCsv(generateTerminalList(proj));
      } else if (kind === 'cables') {
        content = exportCablesToCsv(generateCableList(proj));
      } else if (kind === 'xrefs') {
        content = exportCrossReferencesToCsv(generateCrossReferences(proj));
      } else {
        const bom = generateBom(proj);
        content =
          format === 'csv'
            ? exportBomToCsv(bom)
            : format === 'html'
              ? exportBomToHtml(bom, proj.name)
              : format === 'json'
                ? JSON.stringify(bom, null, 2) + '\n'
                : exportBomToMarkdown(bom);
      }
      if (outPath) {
        fs.writeFileSync(outPath, content, 'utf-8');
        return { exitCode: 0, stdout: `Wrote ${outPath}\n`, stderr: '' };
      }
      return { exitCode: 0, stdout: content, stderr: '' };
    }

    if (cmd === 'export') {
      const proj = await resolveProject();
      const format = (getFlag(rest, '--format') ?? 'svg').toLowerCase();
      const outPath = getFlag(rest, '--out');
      if (!outPath) throw new Error('export requires --out <path>');
      const page = proj.pages.find((p) => p.id === proj.activePageId) ?? proj.pages[0]!;

      if (format === 'svg') {
        fs.writeFileSync(outPath, exportPageToSvg(page), 'utf-8');
      } else if (format === 'pdf') {
        fs.writeFileSync(outPath, exportProjectToPdf(proj));
      } else if (format === 'dxf') {
        fs.writeFileSync(outPath, exportPageToDxf(page), 'utf-8');
      } else if (format === 'circ') {
        fs.writeFileSync(outPath, await exportPageToCircBytes(page));
      } else if (format === 'fsprj') {
        fs.writeFileSync(outPath, await exportProjectToFsprjBytes(proj));
      } else if (format === 'ffprj' || format === 'json') {
        fs.writeFileSync(outPath, serializeProject(proj), 'utf-8');
      } else {
        throw new Error(`Unsupported export format: ${format}`);
      }
      return { exitCode: 0, stdout: `Exported ${format.toUpperCase()} to ${outPath}\n`, stderr: '' };
    }

    return { exitCode: 1, stdout: '', stderr: `Unknown command: ${cmd}. Run with --help.\n` };
  } catch (err) {
    return { exitCode: 1, stdout: '', stderr: `${err instanceof Error ? err.message : String(err)}\n` };
  }
}
