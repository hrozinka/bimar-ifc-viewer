// Čisté funkce pro seskupení prvků podle hodnot parametru (bez DOM).

export const NO_VALUE = '(bez hodnoty)';

/** ids prvků a mapa id → hodnota → [{value, label, ids}] od nejpočetnější; prvky bez hodnoty poslední. */
export function groupValues(ids, values) {
  const groups = new Map();
  for (const id of ids) {
    const value = values.get(id);
    const key = value === undefined || value === null || value === '' ? '' : String(value);
    let g = groups.get(key);
    if (!g) { g = { value: key, label: key || NO_VALUE, ids: [] }; groups.set(key, g); }
    g.ids.push(id);
  }
  return [...groups.values()].sort((a, b) => (a.value === '') - (b.value === '') || b.ids.length - a.ids.length || a.label.localeCompare(b.label, 'cs', { numeric: true }));
}

/** Rozlišitelná barva skupiny podle pořadí (zlatý úhel v odstínech); prvky bez hodnoty šedé. Vrací 0xRRGGBB. */
export function groupColor(index, value) {
  if (value === '') return 0x6b6f76;
  const hue = (index * 137.508 + 20) % 360, s = 0.68, l = index % 2 ? 0.66 : 0.52;
  const a = s * Math.min(l, 1 - l);
  const channel = (n) => {
    const k = (n + hue / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return (channel(0) << 16) | (channel(8) << 8) | channel(4);
}

export const GROUP_HEADERS = ['Model', 'Třída', 'Název', 'Podlaží', 'GlobalId', 'ID (Express)', 'Objem (m³)', 'Povrch (m²)'];

/** Řádky tabulky: hodnota parametru a za ní jednotlivé prvky. */
export function groupRows(groups, element, classLabel) {
  const rows = [];
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v * 10000) / 10000).replace('.', ',') : '');
  for (const g of groups) {
    for (const id of g.ids) {
      const e = element(id);
      if (e) rows.push([g.label, e.modelName || '', classLabel(e.type), e.name, e.level, e.globalId, e.expressId, num(e.volume), num(e.area)]);
    }
  }
  return rows;
}
