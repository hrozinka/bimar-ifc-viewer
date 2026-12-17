// The parameter index and related pairs on the sample house (skipped without WEBIFC_DIR).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WEBIFC = process.env.WEBIFC_DIR;

test('index of parameters and pairs that belong together', { skip: !WEBIFC && 'WEBIFC_DIR is not set' }, async () => {
  const { loadModel } = await import('../js/loader.js');
  const { propertyIndex, relatedPairs } = await import('../js/ifc-index.js');
  const WebIFC = createRequire(import.meta.url)(path.join(WEBIFC, 'web-ifc-api-node.js'));
  const api = new WebIFC.IfcAPI();
  api.SetWasmPath(WEBIFC + '/', true);
  await api.Init();
  const model = await loadModel(api, new Uint8Array(fs.readFileSync(path.join(here, 'fixtures/dum-referencni.ifc'))));
  const ids = model.elements.map((e) => e.id);
  const index = await propertyIndex(api, model.modelID, ids);
  assert.ok(Array.isArray(index));
  for (const key of index) {
    assert.equal(key.key, key.set + '|' + key.name);
    for (const [value, list] of key.values) { assert.equal(typeof value, 'string'); assert.ok(list.length && list.every((id) => ids.includes(id))); }
  }
  assert.ok(Array.isArray(relatedPairs(api, model.modelID)));
  api.CloseModel(model.modelID);
});
