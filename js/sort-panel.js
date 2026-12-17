// Záložka „Třídění“: seskupí prvky podle parametru (Třída, Podlaží, Materiál, Typ, libovolná vlastnost nebo množství),
// umí skupiny skrýt, vybrat, obarvit podle hodnot s legendou a vyexportovat tabulku.
import { groupValues, groupColor, groupRows, GROUP_HEADERS } from './grouping.js';
import { shortClassName } from './props.js';

export function createSortPanel(ctx) {
  const { viewer, loaded, $, esc, download, toCsv, track } = ctx;
  const indexes = new Map();               // modelID -> [{key,set,name,values}]
  let groups = [];
  let colored = false;
  let loading = false;

  const select = $('#sort-param');
  const list = $('#sort-list');

  function reset() {
    indexes.clear();
    groups = [];
    colored = false;
    $('#sort-color').checked = false;
    viewer.setElementColors(null);
    list.textContent = '';
    select.textContent = '';
  }

  /** Volá se po přidání nebo odebrání modelu: staré seskupení už neplatí. */
  function modelsChanged() {
    for (const id of [...indexes.keys()]) if (!loaded.some((m) => m.data.modelID === id)) indexes.delete(id);
    groups = [];
    colored = false;
    $('#sort-color').checked = false;
    viewer.setElementColors(null);
    list.textContent = '';
    if (!loaded.length) { select.textContent = ''; return; }
    fillSelect();
    if (!$('#tab-sort').hidden) show();
  }

  function fillSelect() {
    const previous = select.value;
    select.textContent = '';
    const option = (parent, value, text) => { const o = document.createElement('option'); o.value = value; o.textContent = text; parent.appendChild(o); };
    const basic = document.createElement('optgroup');
    basic.label = 'Základní';
    option(basic, '@class', 'Třída IFC');
    option(basic, '@level', 'Podlaží');
    if (loaded.length > 1) option(basic, '@model', 'Model');
    select.appendChild(basic);
    const all = new Map();
    for (const index of indexes.values()) for (const k of index) all.set(k.key, k);
    const bySet = new Map();
    for (const k of [...all.values()].sort((a, b) => a.set.localeCompare(b.set, 'cs') || a.name.localeCompare(b.name, 'cs'))) {
      if (!bySet.has(k.set)) bySet.set(k.set, []);
      bySet.get(k.set).push(k);
    }
    for (const [set, keys] of bySet) {
      const group = document.createElement('optgroup');
      group.label = set;
      for (const k of keys) option(group, k.key, k.name);
      select.appendChild(group);
    }
    if ([...select.options].some((o) => o.value === previous)) select.value = previous;
  }

  async function ensureIndex() {
    if (loading) return;
    loading = true;
    try {
      for (const m of loaded) {
        if (indexes.has(m.data.modelID)) continue;
        const index = await ctx.client().index(m.data.modelID, m.data.elements.map((e) => e.expressId), (f, text) => { $('#sort-status').textContent = m.name + ': ' + text + ' ' + Math.round(f * 100) + ' %'; });
        indexes.set(m.data.modelID, index);
      }
      $('#sort-status').textContent = '';
      fillSelect();
    } catch (error) {
      $('#sort-status').textContent = 'Parametry se nepodařilo přečíst: ' + error.message;
    }
    loading = false;
  }

  /** Hodnota zvoleného parametru pro každý prvek (globální id → text). */
  function valueMap(key) {
    const map = new Map();
    if (key === '@class') for (const e of viewer.elements) map.set(e.id, shortClassName(e.type));
    else if (key === '@level') for (const e of viewer.elements) map.set(e.id, e.level || '');
    else if (key === '@model') for (const e of viewer.elements) map.set(e.id, e.modelName);
    else {
      for (const m of loaded) {
        const entry = (indexes.get(m.data.modelID) || []).find((k) => k.key === key);
        if (!entry) continue;
        const gid = new Map(m.data.elements.map((e) => [e.expressId, e.id]));
        for (const [value, ids] of entry.values) for (const id of ids) if (gid.has(id)) map.set(gid.get(id), value);
      }
    }
    return map;
  }

  function show() {
    if (!loaded.length) return;
    groups = groupValues(viewer.elements.map((e) => e.id), valueMap(select.value || '@class'));
    render();
    if (colored) paint();
  }

  function paint() {
    const map = new Map();
    groups.forEach((g, i) => { for (const id of g.ids) map.set(id, groupColor(i, g.value)); });
    viewer.setElementColors(map);
  }

  function render() {
    list.textContent = '';
    const q = $('#sort-filter').value.trim().toLowerCase();
    const shown = groups.filter((g) => !q || g.label.toLowerCase().includes(q));
    $('#sort-summary').textContent = groups.length + ' hodnot, ' + viewer.elements.length + ' prvků';
    shown.slice(0, 400).forEach((g) => {
      const i = groups.indexOf(g);
      const row = document.createElement('div');
      row.className = 'group-row';
      const visible = g.ids.some((id) => viewer.isVisible(id));
      row.innerHTML = '<input type="checkbox"' + (visible ? ' checked' : '') + ' aria-label="Zobrazit skupinu">'
        + '<span class="swatch" style="background:' + (colored ? '#' + groupColor(i, g.value).toString(16).padStart(6, '0') : 'transparent') + '"></span>'
        + '<button type="button" class="group-name" title="Vybrat prvky této skupiny">' + esc(g.label) + '</button><span class="count">' + g.ids.length + '</span>';
      row.firstChild.addEventListener('change', (event) => { viewer.setElementsVisible(g.ids, event.target.checked); ctx.afterVisibility(); });
      row.querySelector('.group-name').addEventListener('click', (event) => {
        ctx.select(g.ids.filter((id) => viewer.isVisible(id)), event.ctrlKey || event.shiftKey);
        const box = viewer.selectionBox();
        if (box) viewer.fit(box);
      });
      list.appendChild(row);
    });
    if (shown.length > 400) list.insertAdjacentHTML('beforeend', '<p class="muted small">Zobrazeno prvních 400 hodnot, upřesněte hledání.</p>');
  }

  async function open() {
    if (!loaded.length) return;
    fillSelect();
    show();
    await ensureIndex();
    show();
  }

  select.addEventListener('change', () => { show(); track('export', { kind: 'group' }, true); });
  $('#sort-filter').addEventListener('input', () => render());
  $('#sort-color').addEventListener('change', (e) => { colored = e.target.checked; if (colored) { show(); } else { viewer.setElementColors(null); render(); } });
  $('#sort-isolate').addEventListener('click', () => {
    const q = $('#sort-filter').value.trim().toLowerCase();
    const ids = groups.filter((g) => !q || g.label.toLowerCase().includes(q)).flatMap((g) => g.ids);
    if (ids.length) { viewer.isolate(ids); ctx.afterVisibility(); }
  });
  $('#sort-show').addEventListener('click', () => { viewer.showAll(); ctx.afterVisibility(); render(); });
  $('#sort-csv').addEventListener('click', () => {
    if (!groups.length) return;
    const name = select.selectedOptions[0] ? select.selectedOptions[0].textContent : 'skupina';
    download(toCsv([name, ...GROUP_HEADERS], groupRows(groups, (id) => viewer.elementById.get(id), shortClassName)), ctx.baseName() + '-trideni.csv', 'text/csv;charset=utf-8');
    track('export', { kind: 'group-csv' }, true);
  });

  return { open, modelsChanged, reset, groups: () => groups };
}
