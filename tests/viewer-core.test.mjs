// Tests of the pure parts of the IFC viewer (no browser): geometry, export content, property helpers and the loader on a real IFC.
// Run:  node --test tests/*.test.mjs     (the loader test needs WEBIFC_DIR = folder of the web-ifc package with web-ifc-api-node.js; otherwise it is skipped)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as G from '../js/geometry.js';
import * as E from '../js/exporters.js';
import * as P from '../js/props.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, a + ' != ' + b);

test('distance, polyline, angle', () => {
  near(G.distance([0, 0, 0], [3, 4, 0]), 5);
  near(G.polylineLength([[0, 0, 0], [3, 0, 0], [3, 4, 0]]), 7);
  near(G.angleDeg([1, 0, 0], [0, 0, 0], [0, 1, 0]), 90);
  near(G.angleDeg([1, 0, 0], [0, 0, 0], [-1, 0, 0]), 180);
  near(G.angleDeg([1, 0, 0], [0, 0, 0], [1, 0, 0]), 0);
  assert.equal(G.angleDeg([0, 0, 0], [0, 0, 0], [1, 0, 0]), 0);        // degenerate vertex, no NaN
});

test('polygon area in space, also tilted', () => {
  near(G.polygonArea([[0, 0, 0], [4, 0, 0], [4, 0, 3], [0, 0, 3]]), 12);
  near(G.polygonArea([[0, 0, 0], [3, 0, 0], [3, 4, 5], [0, 4, 5]]), 3 * Math.hypot(4, 5));
  assert.equal(G.polygonArea([[0, 0, 0], [1, 0, 0]]), 0);
});

test('closest point on a segment is clamped', () => {
  assert.deepEqual(G.closestOnSegment([5, 1, 0], [0, 0, 0], [2, 0, 0]), [2, 0, 0]);
  assert.deepEqual(G.closestOnSegment([1, 5, 0], [0, 0, 0], [2, 0, 0]), [1, 0, 0]);
  assert.deepEqual(G.closestOnSegment([1, 5, 0], [0, 0, 0], [0, 0, 0]), [0, 0, 0]);
});

test('volume and surface of a unit cube from triangles', () => {
  const p = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]);
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]];
  const idx = new Uint32Array(quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]));
  const m = G.meshMetrics(p, idx, 0, idx.length);
  near(m.volume, 1, 1e-6);
  near(m.area, 6, 1e-6);
});

test('view and IFC axes convert back and forth', () => {
  assert.deepEqual(G.viewToIfc(G.ifcToView([1, 2, 3])), [1, 2, 3]);
  assert.deepEqual(G.ifcToView([1, 2, 3]), [1, 3, -2]);
});

test('formatting uses decimal comma and units', () => {
  assert.equal(G.formatLength(0.123), '12,3 cm');
  assert.equal(G.formatLength(10.1466), '10,147 m');
  assert.equal(G.formatArea(12), '12,000 m²');
  assert.equal(G.formatVolume(1.5), '1,500 m³');
  assert.equal(G.formatAngle(90), '90,0 °');
});

test('CSV: quoting, BOM and no spreadsheet formulas', () => {
  assert.equal(E.csvCell('a;b'), '"a;b"');
  assert.equal(E.csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(E.csvCell('=1+1'), "'=1+1");
  assert.equal(E.csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(E.csvCell('-5'), '-5');                                   // a plain negative number stays a number
  assert.equal(E.csvCell('-5,5'), '-5,5');
  assert.equal(E.csvCell('-cmd'), "'-cmd");
  const csv = E.toCsv(['A', 'B'], [[1, 'x;y']]);
  assert.ok(csv.startsWith('\ufeffA;B\r\n'));
  assert.ok(csv.endsWith('1;"x;y"\r\n'));
  assert.equal(E.number(1.23456789), '1,2346');
  assert.equal(E.number(NaN), '');
});

test('OBJ keeps every element in its own group and renumbers the vertices', () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 5, 5]);
  const indices = new Uint32Array([0, 1, 2, 1, 2, 3]);
  const obj = E.toObj([{ name: 'Stěna 1', positions, indices, start: 0, count: 3 }, { name: 'Deska', positions, indices, start: 3, count: 3 }]);
  const lines = obj.trim().split('\n');
  assert.equal(lines.filter((l) => l.startsWith('g ')).length, 2);
  assert.deepEqual(lines.filter((l) => l.startsWith('f ')), ['f 1 2 3', 'f 4 5 6']);
  assert.ok(obj.includes('g Stěna_1'));
  const converted = E.toObj([{ name: 'a', positions: new Float32Array([1, 2, 3]), indices: new Uint32Array([0, 0, 0]), start: 0, count: 3 }], 't', G.viewToIfc);
  assert.ok(converted.includes('v 1.00000 -3.00000 2.00000'));
});

test('property helpers flatten what web-ifc returns', () => {
  assert.equal(P.ifcValue({ type: 1, value: 'x' }), 'x');
  assert.equal(P.ifcValue(null), '');
  assert.equal(P.formatValue({ value: true }), 'ano');
  assert.equal(P.formatValue({ value: 2.5 }), '2,5');
  const sets = P.flattenPropertySets([
    { Name: { value: 'Pset_WallCommon' }, HasProperties: [{ Name: { value: 'FireRating' }, NominalValue: { value: 'EI30' } }, { Name: { value: 'IsExternal' }, NominalValue: { value: false } }] },
    { Name: { value: 'Qto_WallBaseQuantities' }, Quantities: [{ Name: { value: 'NetVolume' }, VolumeValue: { value: 8.5 } }, { Name: { value: 'Length' }, LengthValue: { value: 10 } }] },
  ]);
  assert.deepEqual(sets[0].rows, [['FireRating', 'EI30'], ['IsExternal', 'ne']]);
  assert.deepEqual(P.quantityValues(sets), { NetVolume: 8.5, Length: 10 });
  assert.equal(P.className('IFCWALL'), 'Stěna (IFCWALL)');
  assert.equal(P.className('IFCSOMETHING'), 'IFCSOMETHING');
  assert.deepEqual(P.schemaGroup('IFC4X3_ADD2'), 'IFC4X3_ADD2');
  assert.equal(P.schemaGroup('IFC2X3'), 'IFC2X3');
  assert.equal(P.schemaGroup('WEIRD'), 'other');
});

test('only neutral grey gets a class colour', () => {
  assert.deepEqual(P.tintedColor('IFCROOF', 0.8, 0.8, 0.8), [0.66, 0.38, 0.32]);
  assert.deepEqual(P.tintedColor('IFCROOF', 0.9, 0.1, 0.1), [0.9, 0.1, 0.1]);
  assert.deepEqual(P.tintedColor('IFCUNKNOWN', 0.8, 0.8, 0.8), [0.8, 0.8, 0.8]);
});

const WEBIFC = process.env.WEBIFC_DIR;
test('loader reads the sample house: classes, levels, units, vertical axis', { skip: !WEBIFC && 'WEBIFC_DIR is not set' }, async () => {
  const { loadModel } = await import('../js/loader.js');
  const WebIFC = createRequire(import.meta.url)(path.join(WEBIFC, 'web-ifc-api-node.js'));
  const api = new WebIFC.IfcAPI();
  api.SetWasmPath(WEBIFC + '/', true);
  await api.Init();
  const model = await loadModel(api, new Uint8Array(fs.readFileSync(path.join(here, 'fixtures/dum-referencni.ifc'))));
  assert.equal(model.schema, 'IFC4');
  assert.equal(model.elements.length, 20);
  assert.ok(model.elements.every((e) => e.type === 'IFCWALL' || e.type.startsWith('IFC')));
  // the file is in millimetres: the house is about 10 m long and 2.8 m high, and Y is the vertical axis of the view
  const height = model.bounds.max[1] - model.bounds.min[1];
  near(height, 2.8, 0.05);
  const wall = model.elements.find((e) => e.type === 'IFCWALL');
  assert.ok(wall.size[0] > 5 && wall.size[2] > 2.7 && wall.size[2] < 2.9, JSON.stringify(wall.size));
  assert.ok(wall.volume > 1 && wall.area > wall.volume);
  assert.ok(['1.NP', '2.NP'].includes(wall.level));
  assert.ok(model.tree && model.tree.type === 'IFCPROJECT');
  // every element range points to a real batch and stays inside its index buffer
  for (const e of model.elements) for (const [bi, start, count] of e.ranges) {
    assert.ok(bi >= 0 && bi < model.batches.length);
    assert.ok(start >= 0 && start + count <= model.batches[bi].indices.length && count % 3 === 0);
  }
  // the shift of COORDINATE_TO_ORIGIN is reported, so models of one site can be put back where they belong
  assert.ok(Math.abs(model.origin[0] - 4.5) < 0.01 && Math.abs(model.origin[2] - 0.182) < 0.01, JSON.stringify(model.origin));
  const { translateModel } = await import('../js/loader.js');
  const before = model.bounds.min.slice(), e0 = model.elements[0].min.slice(), px = model.batches[0].positions[0];
  translateModel(model, [10, 0, -5]);
  near(model.bounds.min[0], before[0] + 10); near(model.bounds.min[2], before[2] - 5);
  near(model.elements[0].min[0], e0[0] + 10);
  near(model.batches[0].positions[0], px + 10, 1e-4);
  api.CloseModel(model.modelID);
});

test('garbage is not accepted as an IFC file', { skip: !WEBIFC && 'WEBIFC_DIR is not set' }, async () => {
  const { loadModel } = await import('../js/loader.js');
  const WebIFC = createRequire(import.meta.url)(path.join(WEBIFC, 'web-ifc-api-node.js'));
  const api = new WebIFC.IfcAPI();
  api.SetWasmPath(WEBIFC + '/', true);
  await api.Init();
  await assert.rejects(() => loadModel(api, new TextEncoder().encode('this is not an IFC file at all')), /nevypadá jako IFC/);
  const empty = 'ISO-10303-21;\nHEADER;\nFILE_SCHEMA((\'IFC4\'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n';
  await assert.rejects(() => loadModel(api, new TextEncoder().encode(empty)), /geometri|poškozený|nepodařilo/);
});
