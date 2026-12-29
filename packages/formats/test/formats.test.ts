// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  COMPONENT_TYPE_IDS,
  createComponentInstance,
  createEmptyProject,
  generateBom,
  generateCableList,
  generateCrossReferences,
  generateTerminalList,
} from '../../core/src/index.ts';
import {
  decodeHexLittleEndianDoubles,
  encodeHexLittleEndianDoubles,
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
  gzipCompress,
  gzipDecompress,
  importCircOrFsprj,
  importDxfAnnotations,
  parseXml,
  serializeXml,
} from '../src/index.ts';

function buildSampleMultiDomainProject() {
  const project = createEmptyProject({ name: 'Format Test Bench', author: 'FluidForge QA' });
  const page = project.pages[0]!;
  const supply = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_AIR_SUPPLY, 40, 140, page.components);
  const valve = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_VALVE_5_2, 70, 110, page.components);
  const cyl = createComponentInstance(COMPONENT_TYPE_IDS.PNEU_CYL_DOUBLE, 70, 45, page.components);
  const p24 = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_POT_24V, 180, 40, page.components);
  const pb = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_SWITCH_NO_PB, 180, 80, page.components);
  const sol = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_SOLENOID, 180, 130, page.components, {
    links: { targetValveId: valve.id, targetLabel: valve.designation },
  });
  const p0 = createComponentInstance(COMPONENT_TYPE_IDS.ELEC_POT_0V, 180, 175, page.components);
  page.components.push(supply, valve, cyl, p24, pb, sol, p0);

  page.wires.push(
    { id: 'w1', domain: 'pneumatic', from: { componentId: supply.id, portId: '1' }, to: { componentId: valve.id, portId: '1' }, waypoints: [] },
    { id: 'w2', domain: 'pneumatic', from: { componentId: valve.id, portId: '4' }, to: { componentId: cyl.id, portId: 'A' }, waypoints: [] },
    { id: 'w3', domain: 'pneumatic', from: { componentId: valve.id, portId: '2' }, to: { componentId: cyl.id, portId: 'B' }, waypoints: [] },
    { id: 'w4', domain: 'electric', from: { componentId: p24.id, portId: '1' }, to: { componentId: pb.id, portId: '13' }, waypoints: [], cableId: 'W1', wireColor: 'RD', crossSectionMm2: 0.75 },
    { id: 'w5', domain: 'electric', from: { componentId: pb.id, portId: '14' }, to: { componentId: sol.id, portId: 'A1' }, waypoints: [], cableId: 'W1', wireColor: 'WH', crossSectionMm2: 0.75 },
    { id: 'w6', domain: 'electric', from: { componentId: sol.id, portId: 'A2' }, to: { componentId: p0.id, portId: '1' }, waypoints: [], cableId: 'W1', wireColor: 'BU', crossSectionMm2: 0.75 }
  );
  page.annotations.push({
    id: 'ann1',
    kind: 'text',
    layerId: 'layer-default',
    x: 20,
    y: 20,
    text: 'Test Pneumatic Control Circuit',
    fontSize: 4,
  });
  return project;
}

describe('XML, Gzip, and IEEE 754 hex codecs', () => {
  it('parses and serializes XML with entities, comments, CDATA, and attributes', () => {
    const src = '<?xml version="1.0"?><root attr="A &amp; B"><!-- ignore --><child id="1"><![CDATA[x < y]]></child></root>';
    const doc = parseXml(src);
    assert.equal(doc.tag, 'root');
    assert.equal(doc.attrs.attr, 'A & B');
    assert.equal(doc.children[0]?.text, 'x < y');
    const back = serializeXml(doc);
    assert.ok(back.includes('A &amp; B'));
  });

  it('round-trips gzip compression and LE double hex encoding', async () => {
    const payload = new TextEncoder().encode('FluidForge AGPL-3.0-only compression verification '.repeat(20));
    const gz = await gzipCompress(payload);
    assert.equal(gz[0], 0x1f);
    assert.equal(gz[1], 0x8b);
    const out = await gzipDecompress(gz);
    assert.deepEqual(out, payload);

    const nums = [0, 51.0, -12.5, 24.75];
    const hex = encodeHexLittleEndianDoubles(nums);
    assert.equal(hex.length, nums.length * 16);
    const decoded = decodeHexLittleEndianDoubles(hex);
    assert.deepEqual(decoded, nums);
  });
});

describe('.circ and .fsprj clean-room round-trip compatibility', () => {
  it('exports and re-imports single-page .circ faithfully', async () => {
    const project = buildSampleMultiDomainProject();
    const bytes = await exportPageToCircBytes(project.pages[0]!);
    assert.equal(bytes[0], 0x1f);
    const res = await importCircOrFsprj(bytes, 'roundtrip.circ');
    assert.equal(res.stats.pagesImported, 1);
    assert.equal(res.stats.componentsImported, project.pages[0]!.components.length);
    assert.equal(res.stats.wiresImported, project.pages[0]!.wires.length);
    assert.equal(res.stats.mappedComponents, project.pages[0]!.components.length);
  });

  it('exports and re-imports multi-page .fsprj archive faithfully', async () => {
    const project = buildSampleMultiDomainProject();
    const page2 = structuredClone(project.pages[0]!);
    page2.id = 'page-2';
    page2.name = 'Hydraulics Sheet';
    page2.pageNumber = 2;
    project.pages.push(page2);

    const bytes = await exportProjectToFsprjBytes(project);
    const res = await importCircOrFsprj(bytes, 'multi.fsprj');
    assert.equal(res.stats.pagesImported, 2);
    assert.equal(res.project.pages.length, 2);
    assert.equal(res.stats.componentsImported, project.pages[0]!.components.length * 2);
  });

  it('imports optional real-world local .circ files when present on disk', async () => {
    const localSamples = [
      '/home/user/Downloads/GC Zylinder AB1/GC_Zylinder_AB1.circ',
      '/home/user/.gemini/antigravity/scratch/fluidsim-linux/v5/prefix/drive_c/FluidSIM5/circ/demo01_pneu.circ',
    ];
    for (const filePath of localSamples) {
      if (!fs.existsSync(filePath)) continue;
      const bytes = new Uint8Array(fs.readFileSync(filePath));
      const res = await importCircOrFsprj(bytes, filePath);
      assert.ok(res.stats.componentsImported > 20, `Expected components from ${filePath}`);
      assert.ok(res.stats.wiresImported > 10, `Expected wires from ${filePath}`);
      assert.ok(res.stats.mappedComponents / res.stats.componentsImported > 0.85, `Expected >85% semantic mapping on ${filePath}`);
    }
  });
});

describe('SVG, PDF 1.4, DXF R12, and tabular report exporters', () => {
  it('exports valid SVG, PDF 1.4 binary, and round-trips DXF entities', () => {
    const project = buildSampleMultiDomainProject();
    const page = project.pages[0]!;

    const svg = exportPageToSvg(page);
    assert.ok(svg.includes('<svg'));
    assert.ok(svg.includes('</svg>'));

    const pdf = exportProjectToPdf(project);
    const pdfHead = new TextDecoder('latin1').decode(pdf.slice(0, 128));
    const pdfTail = new TextDecoder('latin1').decode(pdf.slice(-64));
    assert.ok(pdfHead.startsWith('%PDF-1.4'));
    assert.ok(pdfTail.includes('%%EOF'));
    assert.ok(pdf.byteLength > 500);

    const dxf = exportPageToDxf(page);
    assert.ok(dxf.includes('AC1009'));
    assert.ok(dxf.includes('ENTITIES'));
    const importedAnns = importDxfAnnotations(dxf, page.drawingFrame.heightMm);
    assert.ok(importedAnns.length > 10);
  });

  it('exports BOM, terminals, cables, cross-references, and oscilloscope CSV cleanly', () => {
    const project = buildSampleMultiDomainProject();
    const bom = generateBom(project);
    assert.ok(exportBomToCsv(bom).includes('Designation'));
    assert.ok(exportBomToMarkdown(bom).includes('| Pos |'));
    assert.ok(exportBomToHtml(bom, project.name).includes('<!DOCTYPE html>'));

    const terminals = generateTerminalList(project);
    assert.ok(exportTerminalsToCsv(terminals).includes('Strip,Terminal'));

    const cables = generateCableList(project);
    assert.ok(exportCablesToCsv(cables).includes('W1'));

    const xrefs = generateCrossReferences(project);
    assert.ok(exportCrossReferencesToCsv(xrefs).includes('Master,Master Zone'));

    const csv = exportOscilloscopeToCsv([
      {
        id: 'ch1',
        componentId: 'c1',
        property: 'positionMm',
        label: 'Cylinder -MM1',
        unit: 'mm',
        color: '#2563eb',
        samples: [
          { t: 0, v: 0 },
          { t: 0.1, v: 42.5 },
        ],
      },
    ]);
    assert.ok(csv.includes('time_s,Cylinder -MM1 (mm)'));
    assert.ok(csv.includes('0.100000,42.5'));
  });
});
