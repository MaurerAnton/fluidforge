// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli } from '../src/index.ts';

describe('FluidForge Headless CLI', () => {
  it('prints help and lists all built-in didactic examples', async () => {
    const help = await runCli(['--help']);
    assert.equal(help.exitCode, 0);
    assert.ok(help.stdout.includes('FluidForge CLI'));

    const ex = await runCli(['examples']);
    assert.equal(ex.exitCode, 0);
    const lines = ex.stdout.trim().split('\n').filter(Boolean);
    assert.ok(lines.length >= 16, `Expected >= 16 built-in examples, got ${lines.length}`);
  });

  it('passes verify-all (ERC + headless simulation) on every built-in example', async () => {
    const res = await runCli(['verify-all']);
    assert.equal(res.exitCode, 0, `verify-all failed:\n${res.stdout}\n${res.stderr}`);
    assert.ok(res.stdout.includes('(0 failures)'));
  });

  it('simulates, generates BOM, and exports SVG/PDF/DXF/.circ/.fsprj cleanly', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-cli-'));
    try {
      const csvFile = path.join(tmpDir, 'trace.csv');
      const sim = await runCli(['simulate', '--example', 'pneu-direct-single', '--duration', '0.3', '--csv', csvFile]);
      assert.equal(sim.exitCode, 0, sim.stderr);
      const parsed = JSON.parse(sim.stdout) as { stepCount: number };
      assert.ok(parsed.stepCount > 50);
      assert.ok(fs.existsSync(csvFile));

      const bom = await runCli(['bom', '--example', 'pneu-direct-single', '--format', 'csv']);
      assert.equal(bom.exitCode, 0);
      assert.ok(bom.stdout.includes('Designation'));

      for (const fmt of ['svg', 'pdf', 'dxf', 'circ', 'fsprj', 'ffprj']) {
        const outPath = path.join(tmpDir, `out.${fmt}`);
        const exp = await runCli(['export', '--example', 'pneu-direct-single', '--format', fmt, '--out', outPath]);
        assert.equal(exp.exitCode, 0, `export ${fmt} failed: ${exp.stderr}`);
        assert.ok(fs.statSync(outPath).size > 100, `exported ${fmt} unexpectedly small`);
      }

      // Re-run ERC on exported .circ file
      const ercCirc = await runCli(['erc', path.join(tmpDir, 'out.circ')]);
      assert.equal(ercCirc.exitCode, 0, `ERC on exported .circ failed: ${ercCirc.stdout}`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
