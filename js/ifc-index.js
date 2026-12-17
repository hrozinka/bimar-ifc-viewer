// Čtení vztahů a parametrů z IFC přes web-ifc: které prvky k sobě patří (otvory, výplně, sestavy) a rejstřík hodnot parametrů.
// Bez DOM a three.js; běží ve workeru a zkouší se v Node.
import { ifcValue, formatValue } from './props.js';

function lines(api, modelID, typeName) {
  const ids = api.GetLineIDsWithType(modelID, api.GetTypeCodeFromName(typeName));
  const out = [];
  for (let i = 0; i < ids.size(); i++) out.push(ids.get(i));
  return out;
}

const read = (api, modelID, id) => { try { return api.GetLine(modelID, id, false); } catch (e) { return null; } };
const ref = (handle) => (handle && typeof handle.value === 'number' ? handle.value : null);
const refs = (list) => (Array.isArray(list) ? list.map(ref).filter((v) => v !== null) : []);

/**
 * Dvojice prvků, které k sobě záměrně patří, a proto nejsou kolizí: stěna × dveře/okno v ní (přes otvor), stěna × otvor,
 * sestava a její části i části mezi sebou (schodiště, lehký obvodový plášť). Vrací pole [idA, idB] (express ID).
 */
export function relatedPairs(api, modelID) {
  const pairs = [];
  const opening = new Map();                       // opening -> element it cuts
  for (const id of lines(api, modelID, 'IFCRELVOIDSELEMENT')) {
    const rel = read(api, modelID, id);
    const host = ref(rel && rel.RelatingBuildingElement), hole = ref(rel && rel.RelatedOpeningElement);
    if (host !== null && hole !== null) { opening.set(hole, host); pairs.push([host, hole]); }
  }
  for (const id of lines(api, modelID, 'IFCRELFILLSELEMENT')) {
    const rel = read(api, modelID, id);
    const hole = ref(rel && rel.RelatingOpeningElement), filler = ref(rel && rel.RelatedBuildingElement);
    if (hole !== null && filler !== null && opening.has(hole)) pairs.push([opening.get(hole), filler]);
  }
  for (const id of lines(api, modelID, 'IFCRELAGGREGATES')) {
    const rel = read(api, modelID, id);
    const whole = ref(rel && rel.RelatingObject), parts = refs(rel && rel.RelatedObjects);
    if (whole === null || parts.length > 200) continue;            // the project/building structure is not an assembly of elements
    for (let i = 0; i < parts.length; i++) {
      pairs.push([whole, parts[i]]);
      for (let j = i + 1; j < parts.length; j++) pairs.push([parts[i], parts[j]]);
    }
  }
  return pairs;
}

/** Hodnoty vlastnosti nebo množství jako text ("" když žádná). */
function propertyValue(p) {
  if (p.NominalValue !== undefined && p.NominalValue !== null) return formatValue(p.NominalValue);
  if (Array.isArray(p.EnumerationValues)) return p.EnumerationValues.map(formatValue).join(', ');
  const key = Object.keys(p).find((k) => /Value$/.test(k) && k !== 'NominalValue');
  return key && p[key] !== null ? formatValue(p[key]) : '';
}

/**
 * Rejstřík parametrů prvků z množiny `elements` (express ID):
 * [{key: "Sada|Parametr", set, name, values: [[hodnota, [id, ...]], ...]}], navíc "Materiál" a "Typ".
 */
export async function propertyIndex(api, modelID, elements, onProgress = () => {}) {
  const wanted = new Set(elements);
  const keys = new Map();
  const add = (set, name, value, id) => {
    if (value === '' || value === undefined) return;
    const key = set + '|' + name;
    let entry = keys.get(key);
    if (!entry) { entry = { key, set, name, values: new Map() }; keys.set(key, entry); }
    let ids = entry.values.get(value);
    if (!ids) { ids = new Set(); entry.values.set(value, ids); }
    ids.add(id);
  };

  const definitions = new Map();                                   // property set id -> [[set, name, value]]
  const definition = (id) => {
    if (definitions.has(id)) return definitions.get(id);
    const out = [];
    const line = read(api, modelID, id);
    if (line) {
      const set = String(ifcValue(line.Name) || 'Sada vlastností');
      for (const pid of refs(line.HasProperties).concat(refs(line.Quantities))) {
        const p = read(api, modelID, pid);
        if (p) out.push([set, String(ifcValue(p.Name)), propertyValue(p)]);
      }
    }
    definitions.set(id, out);
    return out;
  };

  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const assign = async (relName, label, handle) => {
    const rels = lines(api, modelID, relName);
    for (let i = 0; i < rels.length; i++) {
      const rel = read(api, modelID, rels[i]);
      if (rel) handle(rel, refs(rel.RelatedObjects).filter((id) => wanted.has(id)));
      if (i % 400 === 0) { onProgress(i / rels.length, label); await tick(); }
    }
  };

  await assign('IFCRELDEFINESBYPROPERTIES', 'Čtení parametrů', (rel, ids) => {
    if (!ids.length) return;
    const def = ref(rel.RelatingPropertyDefinition);
    if (def === null) return;
    for (const [set, name, value] of definition(def)) for (const id of ids) add(set, name, value, id);
  });

  await assign('IFCRELDEFINESBYTYPE', 'Čtení typů', (rel, ids) => {
    if (!ids.length) return;
    const type = read(api, modelID, ref(rel.RelatingType));
    if (!type) return;
    const typeName = String(ifcValue(type.Name) || '');
    for (const id of ids) add('Obecné', 'Typ', typeName, id);
    for (const def of refs(type.HasPropertySets)) for (const [set, name, value] of definition(def)) for (const id of ids) add(set, name, value, id);
  });

  const materialName = (id, depth = 0) => {
    if (id === null || depth > 4) return [];
    const m = read(api, modelID, id);
    if (!m) return [];
    if (m.ForLayerSet) return materialName(ref(m.ForLayerSet), depth + 1);
    if (m.MaterialLayers) return refs(m.MaterialLayers).flatMap((l) => materialName(l, depth + 1));
    if (m.Materials) return refs(m.Materials).flatMap((l) => materialName(l, depth + 1));
    if (m.Material) return materialName(ref(m.Material), depth + 1);
    const name = String(ifcValue(m.Name) || '');
    return name ? [name] : [];
  };
  await assign('IFCRELASSOCIATESMATERIAL', 'Čtení materiálů', (rel, ids) => {
    if (!ids.length) return;
    const name = [...new Set(materialName(ref(rel.RelatingMaterial)))].join(' + ');
    for (const id of ids) add('Obecné', 'Materiál', name, id);
  });

  return [...keys.values()]
    .map((e) => ({ key: e.key, set: e.set, name: e.name, values: [...e.values].map(([value, ids]) => [value, [...ids]]) }))
    .sort((a, b) => a.set.localeCompare(b.set, 'cs') || a.name.localeCompare(b.name, 'cs'));
}
