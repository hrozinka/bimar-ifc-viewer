// Tests of the exports: ZIP, BCF 2.1 content, HTML report and grouping by parameter.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { zip, crc32 } from '../js/zip.js';
import { bcfFiles, markupXml, viewpointXml, cameraFor, guid, xml } from '../js/bcf.js';
import { reportHtml } from '../js/report.js';
import { groupValues, groupColor, groupRows, NO_VALUE } from '../js/grouping.js';
import { viewToIfc } from '../js/geometry.js';

const topic = (i, extra = {}) => ({ guid: guid(), viewpointGuid: guid(), commentGuid: guid(), index: i, title: 'Kolize ' + i + ': Stěna × "Potrubí" <1>', description: 'Průnik 20 mm', status: 'K řešení',
  date: '2026-12-16T10:00:00Z', author: 'BIMař', comment: 'přeložit & zkontrolovat', snapshot: new Uint8Array([137, 80, 78, 71]), guidA: '0AbC$defGhIjKlMnOpQrSt', guidB: '1AbC_defGhIjKlMnOpQrSt',
  camera: cameraFor([0, 0, 0], [1, 1, 1], [100, 0, -50], viewToIfc), ...extra });

test('crc32 matches the known check value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('the ZIP opens in another program (Python) with the right content', (t) => {
  const python = process.env.PYTHON || 'python';
  const out = path.join(os.tmpdir(), 'bimar-zip-' + process.pid + '.zip');
  fs.writeFileSync(out, zip([{ name: 'a/čeština.txt', data: 'příliš žluťoučký' }, { name: 'b.bin', data: new Uint8Array([1, 2, 3]) }]));
  try {
    const code = "import sys,zipfile,json\nz=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None\nprint(json.dumps([[i.filename, z.read(i).decode('utf8','replace')] for i in z.infolist()]))";
    let printed;
    try { printed = execFileSync(python, ['-X', 'utf8', '-c', code, out], { encoding: 'utf8' }); } catch (e) { t.skip('python not available: ' + e.message); return; }
    const list = JSON.parse(printed);
    assert.deepEqual(list[0], ['a/čeština.txt', 'příliš žluťoučký']);
    assert.equal(list[1][0], 'b.bin');
  } finally { fs.rmSync(out, { force: true }); }
});

test('BCF: files, statuses, escaping, components and a camera in IFC coordinates', () => {
  const t1 = topic(1), files = bcfFiles([t1, topic(2, { comment: '', snapshot: null })]);
  assert.deepEqual(files.map((f) => f.name.split('/').pop()), ['bcf.version', 'markup.bcf', 'viewpoint.bcfv', 'snapshot.png', 'markup.bcf', 'viewpoint.bcfv']);
  const markup = markupXml(t1);
  assert.ok(markup.includes('TopicType="Clash" TopicStatus="In Progress"'));
  assert.ok(markup.includes('&lt;1&gt;') && markup.includes('&quot;Potrubí&quot;') && markup.includes('přeložit &amp; zkontrolovat'));
  assert.ok(markup.indexOf('<Title>') < markup.indexOf('<CreationDate>') && markup.indexOf('</Topic>') < markup.indexOf('<Comment Guid') && markup.indexOf('<Comment Guid') < markup.indexOf('<Viewpoints'));
  const view = viewpointXml(t1);
  assert.ok(view.includes('<Selection><Component IfcGuid="0AbC$defGhIjKlMnOpQrSt"/>'));
  assert.ok(view.includes('Color="FF3030"') && view.includes('Color="30C030"') && view.includes('<PerspectiveCamera>'));
  // the camera looks at the middle of the clash (shifted by the origin of the model), Z is up in IFC
  const c = t1.camera;
  const centre = viewToIfc([100.5, 0.5, -49.5]);
  const toCentre = centre.map((v, i) => v - c.position[i]);
  const len = Math.hypot(...toCentre);
  toCentre.forEach((v, i) => assert.ok(Math.abs(v / len - c.direction[i]) < 1e-9));
  assert.ok(c.up[2] > 0.5 && c.position[2] > centre[2]);
});

test('a GUID has the standard form and XML drops control characters', () => {
  assert.match(guid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(xml('a\u0001b<'), 'ab&lt;');
});

test('HTML report: summary by class pair, escaping and no script from names', () => {
  const row = (code, a, b) => ({ code, type: 'průnik', status: 'Nová', comment: '<script>alert(1)</script>', levels: '1.NP', a: { cls: a, name: '<img onerror=x>', model: 'm', guid: 'g' }, b: { cls: b, name: 'n', model: 'm', guid: 'h' },
    distanceMm: 0, depthMm: 12, position: [1, 2, 3], image: '' });
  const html = reportHtml({ title: 'Kolize', date: '16. 12. 2026', settings: ['A: x', 'B: y'], rows: [row('K-001', 'Stěna', 'Potrubí'), row('K-002', 'Stěna', 'Potrubí'), row('K-003', 'Deska', 'Sloup')] });
  assert.ok(!html.includes('<script>alert') && !html.includes('<img onerror'));
  assert.ok(html.includes('<td>Stěna × Potrubí</td><td>2</td>'));
  assert.ok(html.includes('Souhrn: 3 kolizí'));
});

test('grouping by a parameter, its colours and its table', () => {
  const groups = groupValues([1, 2, 3, 4], new Map([[1, 'EI30'], [2, 'EI30'], [3, 'EI60']]));
  assert.deepEqual(groups.map((g) => [g.label, g.ids.length]), [['EI30', 2], ['EI60', 1], [NO_VALUE, 1]]);
  assert.equal(groupColor(0, ''), 0x6b6f76);
  assert.notEqual(groupColor(0, 'a'), groupColor(1, 'b'));
  assert.ok(Array.from({ length: 50 }, (_, i) => groupColor(i, 'v')).every((c) => c >= 0 && c <= 0xffffff));
  const rows = groupRows(groups, (id) => ({ modelName: 'm', type: 'IFCWALL', name: 'w' + id, level: '1.NP', globalId: 'g' + id, expressId: id, volume: 1.5, area: 2 }), (t) => 'Stěna');
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0].slice(0, 4), ['EI30', 'm', 'Stěna', 'w1']);
});
