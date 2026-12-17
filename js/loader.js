// Převod IFC (web-ifc) na data pro vykreslení. Bez three.js a bez DOM: běží ve Web Workeru a jde zkoušet i v Node.
// web-ifc už vrací souřadnice s osou Y nahoru (IFC (x, y, z) -> (x, z, -y)) a v metrech; geometry.js má opačný převod pro export.
import { meshMetrics } from './geometry.js';
import { ifcValue, schemaGroup, tintedColor } from './props.js';
import { relatedPairs } from './ifc-index.js';

const HIDDEN_BY_DEFAULT = ['IFCSPACE', 'IFCOPENINGELEMENT'];
const SPATIAL = ['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY', 'IFCSPACE', 'IFCFACILITY', 'IFCFACILITYPART', 'IFCBRIDGE', 'IFCROAD'];

function colorKey(rgb, alpha) {
  return [...rgb, alpha].map((v) => v.toFixed(2)).join('_');
}

/** Transformuje vrcholy (x, y, z, nx, ny, nz) maticí 4×4 po sloupcích. */
export function transformVertices(vertices, m) {
  const count = vertices.length / 6;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const x = vertices[i * 6], y = vertices[i * 6 + 1], z = vertices[i * 6 + 2];
    const nx = vertices[i * 6 + 3], ny = vertices[i * 6 + 4], nz = vertices[i * 6 + 5];
    positions[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
    positions[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    positions[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    normals[i * 3] = m[0] * nx + m[4] * ny + m[8] * nz;
    normals[i * 3 + 1] = m[1] * nx + m[5] * ny + m[9] * nz;
    normals[i * 3 + 2] = m[2] * nx + m[6] * ny + m[10] * nz;
  }
  return { positions, normals };
}

function concat(chunks, Type) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Type(total);
  let offset = 0;
  for (const c of chunks) { out.set(c, offset); offset += c.length; }
  return out;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Načte model do paměti. `api` je IfcAPI z web-ifc (už po Init). Vrací prostá data (typované pole + obyčejné objekty).
 * onProgress(0..1, text) se volá během práce.
 */
export async function loadModel(api, bytes, onProgress = () => {}) {
  const started = Date.now();
  onProgress(0.02, 'Čtení souboru');
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 400));
  if (!/ISO-10303-21/.test(head)) throw new Error('Soubor nevypadá jako IFC (chybí hlavička ISO-10303-21). Podporované jsou soubory .ifc ve formátu STEP.');
  const tail = new TextDecoder('latin1').decode(bytes.subarray(Math.max(0, bytes.length - 600)));
  const warnings = /END-ISO-10303-21/.test(tail) ? [] : ['Soubor je pravděpodobně neúplný (chybí závěr END-ISO-10303-21), zobrazí se jen to, co se podařilo přečíst.'];
  let modelID;
  try { modelID = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: true }); }
  catch (e) { throw new Error('Soubor je poškozený nebo ve formátu, který prohlížečka neumí přečíst.'); }
  if (modelID < 0) throw new Error('Soubor se nepodařilo otevřít jako IFC.');
  const schema = schemaGroup(api.GetModelSchema(modelID));

  onProgress(0.1, 'Převod geometrie');
  const batches = new Map();
  const elements = new Map();
  let streamed = 0;
  api.StreamAllMeshes(modelID, (flat, index, total) => {
    const id = flat.expressID;
    const typeCode = api.GetNameFromTypeCode(api.GetLineType(modelID, id)).toUpperCase();
    const placed = flat.geometries;
    for (let i = 0; i < placed.size(); i++) {
      const pg = placed.get(i);
      const geometry = api.GetGeometry(modelID, pg.geometryExpressID);
      try {
        const vertices = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize());
        const indices = api.GetIndexArray(geometry.GetIndexData(), geometry.GetIndexDataSize()).slice();
        if (!vertices.length || !indices.length) continue;
        const { positions, normals } = transformVertices(vertices, pg.flatTransformation);
        const rgb = tintedColor(typeCode, pg.color.x, pg.color.y, pg.color.z);
        const key = colorKey(rgb, pg.color.w);
        let batch = batches.get(key);
        if (!batch) {
          batch = { key, color: rgb, opacity: pg.color.w, positions: [], normals: [], indices: [], vertexCount: 0, indexCount: 0 };
          batches.set(key, batch);
        }
        let element = elements.get(id);
        if (!element) {
          element = { id, type: typeCode, name: '', globalId: '', level: '', ranges: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], volume: 0, area: 0 };
          elements.set(id, element);
        }
        const shifted = new Uint32Array(indices.length);
        for (let k = 0; k < indices.length; k++) shifted[k] = indices[k] + batch.vertexCount;
        batch.positions.push(positions);
        batch.normals.push(normals);
        batch.indices.push(shifted);
        element.ranges.push([key, batch.indexCount, indices.length]);
        batch.vertexCount += positions.length / 3;
        batch.indexCount += indices.length;
        for (let k = 0; k < positions.length; k += 3) {
          for (let a = 0; a < 3; a++) {
            const v = positions[k + a];
            if (v < element.min[a]) element.min[a] = v;
            if (v > element.max[a]) element.max[a] = v;
          }
        }
        const metrics = meshMetrics(positions, indices, 0, indices.length);
        element.area += metrics.area;
        element.volume += metrics.volume;
      } finally {
        geometry.delete();
      }
    }
    streamed++;
    if (streamed % 200 === 0) onProgress(0.1 + 0.6 * Math.min(1, index / Math.max(1, total)), 'Převod geometrie: ' + streamed + ' prvků');
  }, true);

  // Names, classes and levels.
  if (!elements.size) {
    api.CloseModel(modelID);
    throw new Error('Model neobsahuje žádnou geometrii, kterou by šlo zobrazit.');
  }
  onProgress(0.72, 'Čtení vlastností prvků');
  let done = 0;
  for (const element of elements.values()) {
    try {
      const line = api.GetLine(modelID, element.id, false);
      element.name = String(ifcValue(line.Name) || ifcValue(line.Tag) || '');
      element.globalId = String(ifcValue(line.GlobalId) || '');
    } catch (e) { /* the element stays without a name */ }
    if (++done % 500 === 0) { onProgress(0.72 + 0.1 * (done / elements.size), 'Čtení vlastností prvků'); await tick(); }
  }

  onProgress(0.84, 'Prostorová struktura');
  let tree = null;
  try {
    tree = await buildTree(api, modelID, elements);
  } catch (e) { tree = null; }

  onProgress(0.94, 'Příprava zobrazení');
  const finished = [];
  const keys = [];
  for (const batch of batches.values()) {
    keys.push(batch.key);
    finished.push({ key: batch.key, color: batch.color, opacity: batch.opacity, positions: concat(batch.positions, Float32Array),
                    normals: concat(batch.normals, Float32Array), indices: concat(batch.indices, Uint32Array) });
  }
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const list = [];
  for (const e of elements.values()) {
    for (let a = 0; a < 3; a++) {
      bounds.min[a] = Math.min(bounds.min[a], e.min[a]);
      bounds.max[a] = Math.max(bounds.max[a], e.max[a]);
    }
    // sizes along the IFC axes: the view (x, y, z) is IFC (x, z, -y)
    const size = [e.max[0] - e.min[0], e.max[2] - e.min[2], e.max[1] - e.min[1]];
    list.push({ id: e.id, type: e.type, name: e.name, globalId: e.globalId, level: e.level, volume: e.volume, area: e.area, size,
                min: e.min, max: e.max, ranges: e.ranges.map(([key, start, count]) => [keys.indexOf(key), start, count]),
                hiddenByDefault: HIDDEN_BY_DEFAULT.includes(e.type) });
  }
  onProgress(1, 'Hotovo');
  // COORDINATE_TO_ORIGIN moves each model next to the origin (float precision); the shift is kept so several models of one site can be aligned again
  const cm = api.GetCoordinationMatrix(modelID);
  const origin = [-cm[12], -cm[13], -cm[14]];
  let related = [];
  try { related = relatedPairs(api, modelID); } catch (e) { related = []; }
  return { modelID, schema, batches: finished, elements: list, tree, bounds, origin, related, loadMs: Date.now() - started, warnings };
}

async function buildTree(api, modelID, elements) {
  const root = await api.properties.getSpatialStructure(modelID, false);
  const convert = (node, level) => {
    const type = String(typeof node.type === 'string' ? node.type : api.GetNameFromTypeCode(node.type)).toUpperCase();
    const element = elements.get(node.expressID);
    let name = element ? element.name : '';
    if (!element) {
      try { name = String(ifcValue(api.GetLine(modelID, node.expressID, false).Name) || ''); } catch (e) { name = ''; }
    }
    const spatial = SPATIAL.includes(type);
    const here = type === 'IFCBUILDINGSTOREY' ? name || 'Podlaží' : level;
    if (element && !spatial) element.level = level;
    const children = (node.children || []).map((c) => convert(c, here)).filter((c) => c.children.length || elements.has(c.id));
    return { id: node.expressID, type, name, children };
  };
  return convert(root, '');
}

/** Vlastnosti jednoho prvku pro panel (atributy, sady vlastností, materiály). */
export async function elementProperties(api, modelID, id) {
  const result = { attributes: [], sets: [], materials: [] };
  try {
    const item = await api.properties.getItemProperties(modelID, id, false);
    for (const [key, value] of Object.entries(item || {})) {
      if (key === 'expressID' || key === 'type') continue;
      const v = ifcValue(value);
      if (v !== '' && typeof v !== 'object') result.attributes.push([key, v]);
    }
  } catch (e) { /* no attributes */ }
  try { result.sets = await api.properties.getPropertySets(modelID, id, true, true); } catch (e) { result.sets = []; }
  try { result.materials = await api.properties.getMaterialsProperties(modelID, id, true, true); } catch (e) { result.materials = []; }
  return result;
}

/** Posune celý model o vektor (souřadnice pohledu, metry): vrcholy, obalové kvádry prvků i obálku modelu. */
export function translateModel(model, shift) {
  if (!shift[0] && !shift[1] && !shift[2]) return;
  for (const b of model.batches) for (let i = 0; i < b.positions.length; i += 3) { b.positions[i] += shift[0]; b.positions[i + 1] += shift[1]; b.positions[i + 2] += shift[2]; }
  for (const e of model.elements) for (let a = 0; a < 3; a++) { e.min[a] += shift[a]; e.max[a] += shift[a]; }
  for (let a = 0; a < 3; a++) { model.bounds.min[a] += shift[a]; model.bounds.max[a] += shift[a]; }
  for (let a = 0; a < 3; a++) model.origin[a] -= shift[a];
}
