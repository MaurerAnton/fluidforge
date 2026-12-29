// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCoSimHttpServer, runCli } from '../src/index.ts';
import { getExampleProject } from '../../examples/src/index.ts';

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

  it('serves live HTTP JSON-RPC 2.0 co-simulation (writeVariables -> step -> readVariables)', async () => {
    const srv = createCoSimHttpServer(getExampleProject('pneu-direct-single'));
    const { host, port } = await srv.listen(0, '127.0.0.1');
    const baseUrl = `http://${host}:${port}`;
    try {
      const health = (await (await fetch(`${baseUrl}/health`)).json()) as { ok: boolean };
      assert.equal(health.ok, true);

      // Actuate valve -V1 via JSON-RPC 2.0 external I/O bridge
      const writeRes = (await (
        await fetch(`${baseUrl}/rpc`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'writeVariables', params: { values: { '-V1': true } } }),
        })
      ).json()) as { result: { updated: number } };
      assert.equal(writeRes.result.updated, 1);

      // Advance simulation 0.6 s via JSON-RPC step
      const stepRes = (await (
        await fetch(`${baseUrl}/rpc`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'step', params: { durationS: 0.6 } }),
        })
      ).json()) as { result: { timeS: number; outputs: Record<string, number | boolean> } };
      assert.ok(stepRes.result.timeS >= 0.59);
      assert.ok(Number(stepRes.result.outputs['-A1']) > 95, `Expected -A1 > 95mm via HTTP RPC, got ${stepRes.result.outputs['-A1']}`);

      // Verify readVariables and /state endpoint
      const readRes = (await (
        await fetch(`${baseUrl}/rpc`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'readVariables', params: { names: ['-A1'] } }),
        })
      ).json()) as { result: { values: Record<string, number> } };
      assert.ok(readRes.result.values['-A1']! > 95);

      const state = (await (await fetch(`${baseUrl}/state`)).json()) as { stepCount: number };
      assert.ok(state.stepCount > 100);
    } finally {
      await srv.close();
    }
  });
});
