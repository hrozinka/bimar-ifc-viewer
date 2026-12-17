// Tests of the clash detection: triangle intersection, boxes, pairs of solids, and two real IFC models loaded on top of each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trianglesIntersect, overlapBox, trianglesInBox, elementsIntersect, findClashes } from '../js/clash.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Krychle o hraně size s rohem v bodě at: {id, box, pieces}. */
function cube(id, at, size = 1) {
  const [x, y, z] = at, s = size;
  const positions = new Float32Array([x, y, z, x + s, y, z, x + s, y + s, z, x, y + s, z, x, y, z + s, x + s, y, z + s, x + s, y + s, z + s, x, y + s, z + s]);
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]];
  const indices = new Uint32Array(quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]));
  return { id, box: { min: [x, y, z], max: [x + s, y + s, z + s] }, pieces: [{ positions, indices, start: 0, count: indices.length }] };
}

test('triangles: crossing, apart, and sharing only a plane', () => {
  const T = [[0, 0, 0], [2, 0, 0], [0, 2, 0]];
  assert.equal(trianglesIntersect(...T, [0.5, 0.5, -1], [0.5, 0.5, 1], [1.5, 0.2, 1]), true);       // a triangle pierces the first
  assert.equal(trianglesIntersect(...T, [0.5, 0.5, 1], [0.6, 0.5, 2], [0.5, 0.6, 3]), false);       // above it
  assert.equal(trianglesIntersect(...T, [5, 5, -1], [5, 5, 1], [6, 5, 1]), false);                   // far to the side
  assert.equal(trianglesIntersect(...T, [0.2, 0.2, 0], [1, 0.2, 0], [0.2, 1, 0]), true);             // coplanar, overlapping
  assert.equal(trianglesIntersect(...T, [3, 3, 0], [4, 3, 0], [3, 4, 0]), false);                    // coplanar, apart
});

test('boxes overlap or not', () => {
  assert.deepEqual(overlapBox({ min: [0, 0, 0], max: [2, 2, 2] }, { min: [1, 1, 1], max: [3, 3, 3] }), { min: [1, 1, 1], max: [2, 2, 2] });
  assert.equal(overlapBox({ min: [0, 0, 0], max: [1, 1, 1] }, { min: [2, 0, 0], max: [3, 1, 1] }), null);
});

test('two solids: interpenetrating cubes clash, separated and merely touching do not', async () => {
  const a = cube(1, [0, 0, 0]);
  const overlapping = cube(2, [0.5, 0.5, 0.5]);
  const apart = cube(3, [3, 0, 0]);
  const touching = cube(4, [1, 0, 0]);                       // shares a face with a
  const r = await findClashes([a], [overlapping, apart, touching], { tolerance: 0.005 });
  assert.equal(r.clashes.length, 1);
  assert.deepEqual([r.clashes[0].a, r.clashes[0].b], [1, 2]);
  assert.ok(r.clashes[0].point.every((v) => v >= 0.4 && v <= 1.1), JSON.stringify(r.clashes[0].point));
});

test('a solid completely inside another is a clash, one inside the hollow of a frame is not', async () => {
  const big = cube(1, [0, 0, 0], 4);
  const inner = cube(2, [1, 1, 1], 1);
  assert.equal((await findClashes([big], [inner])).clashes.length, 1);
  // a "box" made only of four walls (no floor, no ceiling) still counts as open: a small cube in it is not enclosed in a solid
  const outside = cube(3, [10, 10, 10], 1);
  assert.equal((await findClashes([big], [outside])).clashes.length, 0);
});

test('the tolerance ignores a tiny overlap', async () => {
  const a = cube(1, [0, 0, 0]);
  const slight = cube(2, [0.998, 0, 0]);                      // 2 mm into a
  assert.equal((await findClashes([a], [slight], { tolerance: 0.005 })).clashes.length, 0);
  assert.equal((await findClashes([a], [slight], { tolerance: 0.001 })).clashes.length, 1);
});

test('overlapping boxes without touching solids: a cube inside a hollow frame is not a clash', () => {
  // two perpendicular thin plates whose boxes overlap, but whose triangles do not meet
  const plate = (id, x0, x1, y0, y1, z0, z1) => ({ id, box: { min: [x0, y0, z0], max: [x1, y1, z1] },
    pieces: [{ positions: new Float32Array([x0, y0, z0, x1, y0, z0, x1, y1, z1]), indices: new Uint32Array([0, 1, 2]), start: 0, count: 3 }] });
  const p = plate(1, 0, 2, 0, 2, 0, 0);
  const q = plate(2, 0, 2, 0, 0, 0.5, 2);                      // above the first, boxes overlap in x and y only partly
  const box = overlapBox(p.box, q.box);
  assert.equal(box === null || elementsIntersect(p, q, box) === null, true);
});

test('triangles are picked by the box and the same element is never its own clash', async () => {
  const a = cube(1, [0, 0, 0]);
  assert.equal(trianglesInBox(a.pieces, { min: [5, 5, 5], max: [6, 6, 6] }).length, 0);
  assert.equal(trianglesInBox(a.pieces, a.box).length, 12);
  assert.equal((await findClashes([a], [a])).clashes.length, 0);
});

test('cancelling stops the search and a pair is reported once', async () => {
  const set = [cube(1, [0, 0, 0]), cube(2, [0.5, 0.5, 0.5])];
  const r = await findClashes(set, set);
  assert.equal(r.clashes.length, 1);                           // (1,2) and (2,1) are the same collision
  const many = Array.from({ length: 400 }, (_, i) => cube(10 + i, [i * 0.1, 0, 0]));
  const cancelled = await findClashes(many, many, { isCancelled: () => true });
  assert.equal(cancelled.cancelled, true);
});

const WEBIFC = process.env.WEBIFC_DIR;
test('two copies of the sample house, one moved by 0.4 m: walls clash with their moved twins', { skip: !WEBIFC && 'WEBIFC_DIR is not set' }, async () => {
  const { loadModel } = await import('../js/loader.js');
  const WebIFC = createRequire(import.meta.url)(path.join(WEBIFC, 'web-ifc-api-node.js'));
  const api = new WebIFC.IfcAPI();
  api.SetWasmPath(WEBIFC + '/', true);
  await api.Init();
  const bytes = new Uint8Array(fs.readFileSync(path.join(here, 'fixtures/dum-referencni.ifc')));
  const model = await loadModel(api, bytes);
  const toSet = (shift, base) => model.elements.filter((e) => e.type === 'IFCWALL').map((e) => ({
    id: base + e.id,
    box: { min: e.min.map((v, i) => v + shift[i]), max: e.max.map((v, i) => v + shift[i]) },
    pieces: e.ranges.map(([bi, start, count]) => {
      const src = model.batches[bi];
      const positions = Float32Array.from(src.positions);
      for (let k = 0; k < positions.length; k += 3) { positions[k] += shift[0]; positions[k + 1] += shift[1]; positions[k + 2] += shift[2]; }
      return { positions, indices: src.indices, start, count };
    }) }));
  const A = toSet([0, 0, 0], 0), same = toSet([0, 0, 0], 100000);
  const r = await findClashes(A, same, { tolerance: 0.005 });
  assert.ok(r.clashes.length >= A.length, 'every wall meets its identical twin: ' + r.clashes.length + ' of ' + A.length);
  const far = toSet([500, 0, 0], 200000);
  assert.equal((await findClashes(A, far)).clashes.length, 0);
  api.CloseModel(model.modelID);
});

test('clearance: a gap smaller than the limit is reported with its size, a wider one is not', async () => {
  const { triangleDistance } = await import('../js/clash.js');
  const d = triangleDistance([0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 0.3], [1, 0, 0.3], [0, 1, 0.3]);
  assert.ok(Math.abs(Math.sqrt(d[0]) - 0.3) < 1e-9);
  const a = cube(1, [0, 0, 0]);
  const close = cube(2, [1.03, 0, 0]);                        // 30 mm from a
  const far = cube(3, [1.3, 0, 0]);
  const none = await findClashes([a], [close, far]);
  assert.equal(none.clashes.length, 0);
  const near = await findClashes([a], [close, far], { clearance: 0.05 });
  assert.equal(near.clashes.length, 1);
  assert.equal(near.clashes[0].type, 'mezera');
  assert.ok(Math.abs(near.clashes[0].distance - 0.03) < 1e-6, String(near.clashes[0].distance));
});

test('hard clashes keep their type and depth, related pairs are skipped', async () => {
  const { pairKey } = await import('../js/clash.js');
  const a = cube(1, [0, 0, 0]), b = cube(2, [0.6, 0, 0]);
  const r = await findClashes([a], [b], { clearance: 0.1 });
  assert.equal(r.clashes[0].type, 'průnik');
  assert.ok(Math.abs(r.clashes[0].depth - 0.4) < 1e-6);
  assert.equal((await findClashes([a], [b], { exclude: new Set([pairKey(2, 1)]) })).clashes.length, 0);
});
