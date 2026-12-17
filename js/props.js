// Čisté pomocné funkce pro vlastnosti a názvy IFC tříd (bez DOM a bez three.js).

const CLASS_NAMES = {
  IFCWALL: 'Stěna', IFCWALLSTANDARDCASE: 'Stěna', IFCSLAB: 'Deska', IFCDOOR: 'Dveře', IFCWINDOW: 'Okno', IFCCOLUMN: 'Sloup',
  IFCBEAM: 'Nosník', IFCROOF: 'Střecha', IFCSTAIR: 'Schodiště', IFCSTAIRFLIGHT: 'Schodišťové rameno', IFCRAMP: 'Rampa',
  IFCRAMPFLIGHT: 'Rameno rampy', IFCRAILING: 'Zábradlí', IFCSPACE: 'Prostor', IFCFURNISHINGELEMENT: 'Vybavení', IFCCOVERING: 'Povrch / podhled',
  IFCPLATE: 'Deska plechu', IFCMEMBER: 'Prut', IFCFOOTING: 'Základ', IFCPILE: 'Pilota', IFCOPENINGELEMENT: 'Otvor',
  IFCBUILDINGELEMENTPROXY: 'Obecný prvek', IFCCURTAINWALL: 'Obvodový plášť', IFCFLOWTERMINAL: 'Koncový prvek rozvodu',
  IFCFLOWSEGMENT: 'Potrubí / vedení', IFCFLOWFITTING: 'Tvarovka rozvodu', IFCDISTRIBUTIONELEMENT: 'Prvek rozvodu',
  IFCTRANSPORTELEMENT: 'Dopravní prvek', IFCGEOGRAPHICELEMENT: 'Terén / okolí', IFCSITE: 'Pozemek', IFCBUILDING: 'Budova',
  IFCBUILDINGSTOREY: 'Podlaží', IFCPROJECT: 'Projekt', IFCREINFORCINGBAR: 'Výztuž', IFCCHIMNEY: 'Komín', IFCSHADINGDEVICE: 'Stínění',
  IFCCIVILELEMENT: 'Inženýrský prvek', IFCANNOTATION: 'Anotace', IFCGRID: 'Osnova',
};

/** "IFCWALL" → "Stěna (IFCWALL)"; neznámé třídy se ukážou jako "IFCXYZ". */
export function className(code) {
  const czech = CLASS_NAMES[code];
  return czech ? czech + ' (' + code + ')' : code;
}
export function shortClassName(code) { return CLASS_NAMES[code] || code; }

/** web-ifc balí hodnoty do {type, value}; vrátí prostou hodnotu (nebo prázdný řetězec). */
export function ifcValue(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if ('value' in v) return ifcValue(v.value);
    return '';
  }
  return v;
}

export function formatValue(v) {
  const value = ifcValue(v);
  if (typeof value === 'boolean') return value ? 'ano' : 'ne';
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(Math.round(value * 10000) / 10000).replace('.', ',');
  return String(value);
}

/** Z vlastností a množství prvku (výstup web-ifc) udělá seznam sad [{name, rows:[[název, hodnota]]}]. */
export function flattenPropertySets(sets) {
  const out = [];
  for (const set of sets || []) {
    if (!set) continue;
    const rows = [];
    for (const p of set.HasProperties || []) {
      if (!p) continue;
      const name = ifcValue(p.Name);
      if (!name) continue;
      const unit = p.Unit && p.Unit.Name ? ' ' + ifcValue(p.Unit.Name) : '';
      let value = p.NominalValue !== undefined ? formatValue(p.NominalValue) : p.EnumerationValues ? (p.EnumerationValues || []).map(formatValue).join(', ') : '';
      rows.push([name, value + unit]);
    }
    for (const q of set.Quantities || []) {
      if (!q) continue;
      const name = ifcValue(q.Name);
      const key = Object.keys(q).find((k) => /Value$/.test(k) && k !== 'NominalValue');
      if (name && key) rows.push([name, formatValue(q[key])]);
    }
    out.push({ name: ifcValue(set.Name) || 'Sada vlastností', rows });
  }
  return out;
}

/** Hodnoty množství pro tabulku: {NetVolume: 1.2, GrossArea: 3, ...} z výstupu flattenPropertySets. */
export function quantityValues(sets) {
  const result = {};
  for (const set of sets) {
    if (!/quantit/i.test(set.name)) continue;
    for (const [name, text] of set.rows) {
      const n = Number(String(text).replace(',', '.'));
      if (Number.isFinite(n)) result[name] = n;
    }
  }
  return result;
}

export function schemaGroup(schema) {
  const s = String(schema || '').toUpperCase();
  if (s.startsWith('IFC2X3')) return 'IFC2X3';
  if (s.startsWith('IFC4X3_ADD2')) return 'IFC4X3_ADD2';
  if (s.startsWith('IFC4X3')) return 'IFC4X3';
  if (s.startsWith('IFC4')) return 'IFC4';
  return 'other';
}

const CLASS_COLORS = {
  IFCWALL: [0.86, 0.82, 0.75], IFCWALLSTANDARDCASE: [0.86, 0.82, 0.75], IFCSLAB: [0.70, 0.71, 0.74], IFCROOF: [0.66, 0.38, 0.32],
  IFCWINDOW: [0.50, 0.72, 0.88], IFCDOOR: [0.60, 0.42, 0.27], IFCCOLUMN: [0.62, 0.64, 0.68], IFCBEAM: [0.60, 0.62, 0.66],
  IFCSTAIR: [0.78, 0.73, 0.60], IFCSTAIRFLIGHT: [0.78, 0.73, 0.60], IFCRAILING: [0.36, 0.38, 0.42], IFCFOOTING: [0.56, 0.56, 0.58],
  IFCCOVERING: [0.90, 0.88, 0.83], IFCFURNISHINGELEMENT: [0.74, 0.62, 0.46], IFCPLATE: [0.65, 0.78, 0.86], IFCMEMBER: [0.58, 0.60, 0.64],
  IFCCURTAINWALL: [0.60, 0.78, 0.88], IFCSPACE: [0.35, 0.62, 0.90], IFCFLOWSEGMENT: [0.30, 0.62, 0.86], IFCFLOWTERMINAL: [0.40, 0.70, 0.80],
};

/** Prvky bez vlastní barvy (šedá z IFC) dostanou barvu podle třídy, ať je model čitelný. Vlastní barvy zůstávají. */
export function tintedColor(typeCode, r, g, b) {
  const neutral = Math.abs(r - g) < 0.03 && Math.abs(g - b) < 0.03 && r > 0.5;
  const tint = CLASS_COLORS[typeCode];
  return neutral && tint ? tint : [r, g, b];
}
