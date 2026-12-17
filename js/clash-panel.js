// Záložka „Kolize“: nastavení (které modely a kategorie proti sobě, průnik nebo i mezera, výjimky), výsledky ve skupinách
// se stavem a poznámkou a export BCF / zpráva HTML / CSV. Stavy a poznámky zůstávají v prohlížeči (localStorage), takže
// přežijí nové hledání: poznají se podle dvojice GlobalId.
import { findClashes, pairKey } from './clash.js';
import { bcfFiles, cameraFor, guid } from './bcf.js';
import { reportHtml } from './report.js';
import { zip } from './zip.js';
import { number } from './exporters.js';
import { viewToIfc } from './geometry.js';
import { className, shortClassName } from './props.js';

export const STATUSES = ['Nová', 'K řešení', 'Vyřešeno', 'Ignorovat'];
const STORE = 'bimar-ifc-clash-status';
const NEVER = new Set(['IFCSPACE', 'IFCOPENINGELEMENT', 'IFCANNOTATION', 'IFCGRID']);
const STRUCTURE = ['IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCSLAB', 'IFCCOLUMN', 'IFCBEAM', 'IFCFOOTING', 'IFCPILE', 'IFCROOF', 'IFCSTAIR', 'IFCSTAIRFLIGHT', 'IFCMEMBER', 'IFCPLATE'];
const SERVICES = /^IFC(FLOW|DISTRIBUTION|PIPE|DUCT|CABLE|AIRTERMINAL|SANITARY|VALVE|PUMP|FAN|BOILER|ELECTRIC|LIGHT|TANK|WASTE|UNITARY|SPACEHEATER|BUILDINGELEMENTPROXY)/;
const BEARING = new Set(['IFCCOLUMN', 'IFCBEAM', 'IFCSLAB', 'IFCFOOTING', 'IFCPILE', 'IFCMEMBER']);
const ARCHITECTURE = new Set(['IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCDOOR', 'IFCWINDOW', 'IFCSTAIR', 'IFCSTAIRFLIGHT', 'IFCRAILING', 'IFCCOVERING', 'IFCCURTAINWALL', 'IFCROOF']);

export const PRESETS = {
  all: { label: 'Vše proti všemu', a: null, b: null },
  services: { label: 'Rozvody (TZB) × nosné a stavební konstrukce', a: (t) => SERVICES.test(t), b: (t) => STRUCTURE.includes(t) },
  structure: { label: 'Architektura × nosná konstrukce', a: (t) => ARCHITECTURE.has(t), b: (t) => BEARING.has(t) },
  walls: { label: 'Stěny × desky a střechy', a: (t) => t.startsWith('IFCWALL'), b: (t) => t === 'IFCSLAB' || t === 'IFCROOF' },
};

const loadStore = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; } };
const saveStore = (data) => { try { localStorage.setItem(STORE, JSON.stringify(data)); } catch (e) { /* the state stays for this page only */ } };

export function createClashPanel(ctx) {
  const { viewer, loaded, $, $$, esc, download, toCsv, track, select } = ctx;
  const state = { results: [], running: false, cancel: false, settings: [] };
  const chosen = { a: null, b: null };               // null = every category, otherwise a Set of class codes

  // ---- setup --------------------------------------------------------------------------------------------------------
  function modelElements(index) { return viewer.elements.filter((e) => e.modelIndex === index && !NEVER.has(e.type)); }

  function fillModels() {
    for (const side of ['a', 'b']) {
      const sel = $('#clash-' + side);
      const previous = sel.value;
      sel.textContent = '';
      loaded.forEach((m) => { const o = document.createElement('option'); o.value = m.index; o.textContent = m.name; sel.appendChild(o); });
      if ([...sel.options].some((o) => o.value === previous)) sel.value = previous;
    }
    if (loaded.length > 1 && $('#clash-a').value === $('#clash-b').value) $('#clash-b').value = loaded[1].index;
  }

  function classesOf(side) {
    const counts = new Map();
    for (const e of modelElements(Number($('#clash-' + side).value))) counts.set(e.type, (counts.get(e.type) || 0) + 1);
    return [...counts].sort((x, y) => y[1] - x[1]);
  }

  function fillClasses(side) {
    const box = $('#clash-' + side + '-classes');
    const list = $('.list', box);
    list.textContent = '';
    const classes = classesOf(side);
    for (const [type, count] of classes) {
      const row = document.createElement('label');
      row.className = 'class-row';
      row.innerHTML = '<input type="checkbox"' + (!chosen[side] || chosen[side].has(type) ? ' checked' : '') + '> <span>' + esc(className(type)) + '</span><span class="count">' + count + '</span>';
      row.firstChild.addEventListener('change', (event) => {
        if (!chosen[side]) chosen[side] = new Set(classes.map(([t]) => t));
        if (event.target.checked) chosen[side].add(type); else chosen[side].delete(type);
        $('#clash-preset').value = 'custom';
        summarise(side, classes);
      });
      list.appendChild(row);
    }
    summarise(side, classes);
  }

  function summarise(side, classes = classesOf(side)) {
    const n = classes.filter(([t]) => !chosen[side] || chosen[side].has(t)).length;
    $('#clash-' + side + '-classes summary').textContent = 'Kategorie ' + side.toUpperCase() + ': ' + (n === classes.length ? 'všechny' : n + ' z ' + classes.length);
  }

  function applyPreset(key) {
    const preset = PRESETS[key];
    if (!preset) return;
    for (const side of ['a', 'b']) {
      const match = preset[side];
      chosen[side] = match ? new Set(classesOf(side).map(([t]) => t).filter(match)) : null;
      fillClasses(side);
    }
  }

  function modelsChanged() {
    clear();
    if (!loaded.length) return;
    fillModels();
    const key = $('#clash-preset').value;
    if (PRESETS[key]) applyPreset(key); else { fillClasses('a'); fillClasses('b'); }
  }

  // ---- search -------------------------------------------------------------------------------------------------------
  function shape(e) {
    if (!e.clashShape) e.clashShape = { id: e.id, box: { min: e.min, max: e.max }, pieces: e.ranges.map(([b, start, count]) => ({ positions: b.positions, indices: b.indices, start, count })) };
    return e.clashShape;
  }

  function related() {
    const set = new Set();
    for (const m of loaded) {
      const gid = new Map(m.data.elements.map((e) => [e.expressId, e.id]));
      for (const [x, y] of m.data.related || []) if (gid.has(x) && gid.has(y)) set.add(pairKey(gid.get(x), gid.get(y)));
    }
    return set;
  }

  const keyOf = (ea, eb) => [ea.globalId || ea.id, eb.globalId || eb.id].sort().join('|');

  async function run() {
    if (state.running || !loaded.length) return;
    const ia = Number($('#clash-a').value), ib = Number($('#clash-b').value);
    const tolerance = Math.max(0, Number($('#clash-tol').value) || 0) / 1000;
    const clearance = $('#clash-mode').value === 'gap' ? Math.max(0, Number($('#clash-gap').value) || 0) / 1000 : 0;
    const onlyVisible = $('#clash-visible').checked;
    const skipRelated = $('#clash-related').checked;
    const take = (index, side) => modelElements(index).filter((e) => (!chosen[side] || chosen[side].has(e.type)) && (!onlyVisible || viewer.isVisible(e.id))).map(shape);
    const setA = take(ia, 'a'), setB = ia === ib && String(chosen.a && [...chosen.a].sort()) === String(chosen.b && [...chosen.b].sort()) ? setA : take(ib, 'b');
    clear();
    if (!setA.length || !setB.length) { $('#clash-summary').textContent = 'Jedna ze skupin je prázdná (zkontrolujte modely, kategorie a viditelnost).'; return; }
    state.running = true; state.cancel = false;
    $('#clash-run').disabled = true; $('#clash-cancel').hidden = false;
    const started = Date.now();
    let result = null;
    try {
      result = await findClashes(setA, setB, { tolerance, clearance, exclude: skipRelated ? related() : null, isCancelled: () => state.cancel,
        onProgress: (f) => { $('#clash-summary').textContent = 'Hledám kolize… ' + Math.round(f * 100) + ' %'; } });
    } catch (error) {
      $('#clash-summary').textContent = 'Hledání se nezdařilo: ' + error.message;
    }
    state.running = false;
    $('#clash-run').disabled = false; $('#clash-cancel').hidden = true;
    if (!result) return;
    const store = loadStore();
    const found = result.clashes.map((c) => {
      const ea = viewer.elementById.get(c.a), eb = viewer.elementById.get(c.b);
      const saved = store[keyOf(ea, eb)] || {};
      return { ...c, ea, eb, key: keyOf(ea, eb), status: saved.status || 'Nová', comment: saved.comment || '' };
    });
    // stable numbering: by storey, then classes, then names
    found.sort((x, y) => (x.ea.level || '').localeCompare(y.ea.level || '', 'cs', { numeric: true }) || (x.ea.type + x.eb.type).localeCompare(y.ea.type + y.eb.type) || x.ea.name.localeCompare(y.ea.name, 'cs'));
    found.forEach((c, i) => { c.code = 'K-' + String(i + 1).padStart(3, '0'); });
    state.results = found;
    const name = (index) => (loaded.find((m) => m.index === index) || {}).name;
    const sideText = (side, index) => side.toUpperCase() + ': ' + name(index) + (chosen[side] ? ' — ' + [...chosen[side]].map(shortClassName).join(', ') : ' — všechny kategorie');
    state.settings = [sideText('a', ia), sideText('b', ib), clearance ? 'Průniky a mezery pod ' + clearance * 1000 + ' mm; nejmenší průnik ' + tolerance * 1000 + ' mm' : 'Jen průniky od hloubky ' + tolerance * 1000 + ' mm',
      (skipRelated ? 'Prvky, které k sobě patří (otvory, sestavy), jsou vynechány' : 'Zahrnuty i prvky, které k sobě patří') + (onlyVisible ? '; jen viditelné prvky' : '')];
    const note = (result.cancelled ? ' Hledání bylo zrušeno, výsledek je neúplný.' : '') + (result.incomplete ? ' ' + result.incomplete + ' příliš složitých dvojic bylo přeskočeno.' : '');
    const hard = found.filter((c) => c.type === 'průnik').length;
    $('#clash-summary').textContent = 'Nalezeno ' + found.length + ' (průniků ' + hard + ', malých mezer ' + (found.length - hard) + '; zkoušeno ' + result.candidates + ' dvojic, ' + number((Date.now() - started) / 1000, 1) + ' s).' + note;
    $('#clash-results').hidden = !found.length;
    render();
    highlight();
    track('clash', { count: found.length, models: loaded.length });
  }

  // ---- results ------------------------------------------------------------------------------------------------------
  function filtered() {
    const filter = $('#clash-filter').value;
    return state.results.filter((c) => (filter === 'all' ? true : filter === 'open' ? c.status === 'Nová' || c.status === 'K řešení' : c.status === filter));
  }

  const ids = (list) => [...new Set(list.flatMap((c) => [c.a, c.b]))];
  function highlight(pair = []) { viewer.setClash(ids(filtered()), pair); }

  const label = (e) => (e.name || shortClassName(e.type));
  const groupName = {
    pair: (c) => shortClassName(c.ea.type) + ' × ' + shortClassName(c.eb.type),
    level: (c) => c.ea.level || c.eb.level || '(bez podlaží)',
    element: (c) => shortClassName(c.ea.type) + ': ' + label(c.ea),
    none: () => '',
  };

  function measureText(c) { return c.type === 'mezera' ? 'mezera ' + Math.round(c.distance * 1000) + ' mm' : 'průnik ~' + Math.round(c.depth * 1000) + ' mm'; }

  function render() {
    const list = $('#clash-list');
    list.textContent = '';
    const shown = filtered();
    const groupBy = groupName[$('#clash-group').value] || groupName.pair;
    const groups = new Map();
    for (const c of shown) { const g = groupBy(c); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(c); }
    let budget = 300;
    for (const [name, items] of [...groups].sort((x, y) => y[1].length - x[1].length)) {
      const box = document.createElement('details');
      box.className = 'clash-group';
      box.open = groups.size <= 1 || budget === 300;
      if (name) box.innerHTML = '<summary>' + esc(name) + ' <span class="count">' + items.length + '</span></summary>';
      else box.open = true;
      const fill = () => {
        if (box.dataset.filled) return;
        box.dataset.filled = '1';
        for (const c of items) { if (budget <= 0) break; budget--; box.appendChild(row(c)); }
      };
      if (box.open) fill(); else box.addEventListener('toggle', fill, { once: true });
      list.appendChild(box);
    }
    if (shown.length > 300) list.insertAdjacentHTML('beforeend', '<p class="muted small">Na obrazovce je nejvýš 300 řádků; export obsahuje všechny (' + shown.length + ').</p>');
  }

  function row(c) {
    const el = document.createElement('div');
    el.className = 'clash-item' + (c.status === 'Ignorovat' || c.status === 'Vyřešeno' ? ' done' : '');
    el.innerHTML = '<div><strong>' + c.code + '</strong> ' + esc(label(c.ea)) + ' <span class="pair">↔ ' + esc(label(c.eb)) + '</span></div>'
      + '<div class="pair">' + esc(measureText(c) + ((c.ea.level || c.eb.level) ? ' · ' + (c.ea.level || c.eb.level) : '')) + (loaded.length > 1 ? ' · ' + esc(c.ea.modelName) + ' × ' + esc(c.eb.modelName) : '') + '</div>'
      + '<div class="clash-edit"><select aria-label="Stav">' + STATUSES.map((s) => '<option' + (s === c.status ? ' selected' : '') + '>' + s + '</option>').join('') + '</select>'
      + '<input type="text" placeholder="Poznámka" value="' + esc(c.comment) + '" aria-label="Poznámka"></div>';
    el.addEventListener('click', (event) => {
      if (event.target.closest('.clash-edit')) return;
      $$('.clash-item', $('#clash-list')).forEach((r) => r.classList.remove('active'));
      el.classList.add('active');
      select([c.a, c.b]);
      highlight([c.a, c.b]);
      viewer.fitBox(c.box.min, c.box.max);
    });
    const remember = () => {
      const store = loadStore();
      if (c.status === 'Nová' && !c.comment) delete store[c.key]; else store[c.key] = { status: c.status, comment: c.comment };
      saveStore(store);
    };
    el.querySelector('select').addEventListener('change', (e) => { c.status = e.target.value; el.classList.toggle('done', c.status === 'Ignorovat' || c.status === 'Vyřešeno'); remember(); });
    el.querySelector('input').addEventListener('change', (e) => { c.comment = e.target.value; remember(); });
    return el;
  }

  function clear() {
    state.results = [];
    viewer.clearClash();
    $('#clash-list').textContent = '';
    $('#clash-summary').textContent = '';
    $('#clash-results').hidden = true;
  }

  // ---- export -------------------------------------------------------------------------------------------------------
  /** Export bere to, co je vybráno filtrem; u „všechny“ vynechá ignorované (do CSV patří vše). */
  function toExport(keepIgnored) {
    return filtered().filter((c) => keepIgnored || $('#clash-filter').value !== 'all' || c.status !== 'Ignorovat');
  }

  const sceneData = (c) => ({ cls: shortClassName(c.ea.type), name: c.ea.name, model: c.ea.modelName, guid: c.ea.globalId });
  const sceneDataB = (c) => ({ cls: shortClassName(c.eb.type), name: c.eb.name, model: c.eb.modelName, guid: c.eb.globalId });
  const world = (p) => viewToIfc(p.map((v, i) => v + (ctx.refOrigin() ? ctx.refOrigin()[i] : 0)));

  async function snapshots(list, progress) {
    const max = 150, images = new Map();
    for (let i = 0; i < Math.min(list.length, max); i++) {
      const c = list[i];
      images.set(c.code, viewer.snapshotPair(c.box.min, c.box.max, c.a, c.b));
      if (i % 5 === 0) { progress('Obrázky kolizí: ' + (i + 1) + ' z ' + Math.min(list.length, max)); await new Promise((r) => setTimeout(r, 0)); }
    }
    highlight();
    return images;
  }

  const png = (dataUrl) => Uint8Array.from(atob(dataUrl.split(',')[1]), (ch) => ch.charCodeAt(0));
  const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

  async function exporting(kind, work) {
    const list = toExport(kind === 'csv');
    if (!list.length) { $('#clash-export-status').textContent = 'Ve filtru nejsou žádné kolize k exportu.'; return; }
    $('#clash-export-status').textContent = 'Připravuji export…';
    try {
      await work(list, (text) => { $('#clash-export-status').textContent = text; });
      $('#clash-export-status').textContent = 'Hotovo: ' + list.length + ' kolizí.';
      track('export', { kind: 'clash-' + kind, count: list.length }, true);
    } catch (error) {
      $('#clash-export-status').textContent = 'Export se nezdařil: ' + error.message;
    }
  }

  $('#clash-bcf').addEventListener('click', () => exporting('bcf', async (list, progress) => {
    const images = $('#clash-images').checked ? await snapshots(list, progress) : new Map();
    const date = stamp();
    const topics = list.slice(0, 1000).map((c, i) => ({
      guid: guid(), viewpointGuid: guid(), commentGuid: guid(), index: i + 1, status: c.status, date, author: 'BIMař IFC prohlížeč', comment: c.comment,
      title: c.code + ' ' + shortClassName(c.ea.type) + ' × ' + shortClassName(c.eb.type) + (c.ea.level ? ' (' + c.ea.level + ')' : ''),
      description: measureText(c) + '. A: ' + label(c.ea) + ' [' + c.ea.modelName + ', ' + c.ea.globalId + ']. B: ' + label(c.eb) + ' [' + c.eb.modelName + ', ' + c.eb.globalId + '].',
      guidA: c.ea.globalId, guidB: c.eb.globalId, camera: cameraFor(c.box.min, c.box.max, ctx.refOrigin(), viewToIfc),
      snapshot: images.has(c.code) ? png(images.get(c.code)) : null,
    }));
    download(new Blob([zip(bcfFiles(topics))], { type: 'application/zip' }), ctx.baseName() + '-kolize.bcfzip');
  }));

  $('#clash-report').addEventListener('click', () => exporting('html', async (list, progress) => {
    const images = $('#clash-images').checked ? await snapshots(list, progress) : new Map();
    const rows = list.map((c) => ({ code: c.code, type: c.type, status: c.status, comment: c.comment, levels: c.ea.level || c.eb.level || '', a: sceneData(c), b: sceneDataB(c),
      distanceMm: Math.round(c.distance * 1000), depthMm: Math.round(c.depth * 1000), position: world(c.point), image: images.get(c.code) || '' }));
    const html = reportHtml({ title: 'Zpráva o kolizích', date: new Date().toLocaleString('cs-CZ'), settings: state.settings, rows });
    download(html, ctx.baseName() + '-kolize.html', 'text/html;charset=utf-8');
  }));

  $('#clash-csv').addEventListener('click', () => exporting('csv', async (list) => {
    const headers = ['Číslo', 'Stav', 'Poznámka', 'Druh', 'Průnik (mm)', 'Mezera (mm)', 'Podlaží', 'Model A', 'Třída A', 'Název A', 'GlobalId A', 'ID A', 'Model B', 'Třída B', 'Název B', 'GlobalId B', 'ID B', 'X (m)', 'Y (m)', 'Z (m)'];
    const rows = list.map((c) => { const p = world(c.point); return [c.code, c.status, c.comment, c.type, c.type === 'průnik' ? Math.round(c.depth * 1000) : '', c.type === 'mezera' ? Math.round(c.distance * 1000) : '', c.ea.level || c.eb.level,
      c.ea.modelName, shortClassName(c.ea.type), c.ea.name, c.ea.globalId, c.ea.expressId, c.eb.modelName, shortClassName(c.eb.type), c.eb.name, c.eb.globalId, c.eb.expressId, number(p[0], 3), number(p[1], 3), number(p[2], 3)]; });
    download(toCsv(headers, rows), ctx.baseName() + '-kolize.csv', 'text/csv;charset=utf-8');
  }));

  // ---- controls -----------------------------------------------------------------------------------------------------
  const presetSelect = $('#clash-preset');
  for (const [key, preset] of Object.entries(PRESETS)) { const o = document.createElement('option'); o.value = key; o.textContent = preset.label; presetSelect.appendChild(o); }
  presetSelect.insertAdjacentHTML('beforeend', '<option value="custom">Vlastní výběr kategorií</option>');
  presetSelect.addEventListener('change', () => applyPreset(presetSelect.value));
  for (const side of ['a', 'b']) $('#clash-' + side).addEventListener('change', () => { if (PRESETS[presetSelect.value]) applyPreset(presetSelect.value); else { chosen[side] = null; fillClasses(side); } });
  $('#clash-mode').addEventListener('change', (e) => { $('#clash-gap-field').hidden = e.target.value !== 'gap'; });
  $('#clash-run').addEventListener('click', run);
  $('#clash-cancel').addEventListener('click', () => { state.cancel = true; });
  $('#clash-clear').addEventListener('click', clear);
  $('#clash-group').addEventListener('change', render);
  $('#clash-filter').addEventListener('change', () => { render(); highlight(); });
  $('#clash-isolate').addEventListener('click', () => { const list = ids(filtered()); if (list.length) { viewer.isolate(list); ctx.afterVisibility(); highlight(); } });

  return { run, clear, modelsChanged, results: () => state.results };
}
