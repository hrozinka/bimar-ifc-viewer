// Web Worker: čtení IFC (web-ifc, WebAssembly) mimo hlavní vlákno, aby se okno během načítání nezasekávalo.
// Soubor ani model tento kód nikam neposílá; zprávy putují jen mezi stránkou a tímto workerem v počítači uživatele.
import * as WebIFC from '../vendor/web-ifc-api.js';
import { loadModel, elementProperties } from './loader.js';
import { propertyIndex } from './ifc-index.js';

let api = null;                     // one IfcAPI keeps all open models; they are told apart by modelID

async function ensureApi() {
  if (api) return api;
  api = new WebIFC.IfcAPI();
  api.SetWasmPath(new URL('../vendor/', import.meta.url).href, true);
  await api.Init(undefined, true);
  return api;
}

const plain = (value) => JSON.parse(JSON.stringify(value));

self.onmessage = async (event) => {
  const { cmd, requestId } = event.data;
  const reply = (type, payload, transfer) => self.postMessage({ requestId, type, ...payload }, transfer || []);
  try {
    if (cmd === 'load') {
      const ifc = await ensureApi();
      const model = await loadModel(ifc, new Uint8Array(event.data.bytes), (fraction, text) => reply('progress', { fraction, text }));
      const transfer = [];
      for (const b of model.batches) transfer.push(b.positions.buffer, b.normals.buffer, b.indices.buffer);
      reply('done', { model }, transfer);
    } else if (cmd === 'properties') {
      reply('done', { result: plain(await elementProperties(api, event.data.modelID, event.data.id)) });
    } else if (cmd === 'sets') {
      // property sets of many elements (export of quantities), reported step by step
      const out = {};
      const ids = event.data.ids;
      for (let i = 0; i < ids.length; i++) {
        try { out[ids[i]] = plain(await api.properties.getPropertySets(event.data.modelID, ids[i], true, true)); } catch (e) { out[ids[i]] = []; }
        if (i % 25 === 0) reply('progress', { fraction: i / ids.length, text: 'Čtení množství: ' + i + ' z ' + ids.length });
      }
      reply('done', { result: out });
    } else if (cmd === 'index') {
      const index = await propertyIndex(api, event.data.modelID, event.data.ids, (fraction, text) => reply('progress', { fraction, text }));
      reply('done', { result: index });
    } else if (cmd === 'close') {
      if (api) api.CloseModel(event.data.modelID);
      reply('done', {});
    }
  } catch (error) {
    reply('error', { message: String(error && error.message || error) });
  }
};
