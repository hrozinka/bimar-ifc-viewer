// IFC prohlížečka BIMař: propojení stránky (panely, nástrojová lišta, export) s vykreslováním, měřením a čtením IFC.
// Model se nikdy neodesílá.
import { Viewer } from './viewer.js';
import { translateModel } from './loader.js';
import { Measurements, KINDS } from './measure.js';
import { IfcClient } from './ifc-client.js';
import { className, shortClassName, flattenPropertySets, quantityValues } from './props.js';
import { toCsv, toObj, elementRows, ELEMENT_HEADERS, MEASURE_HEADERS, measureRows, number } from './exporters.js';
import { viewToIfc, formatLength, formatArea, formatVolume } from './geometry.js';
import { track } from './usage.js';
import { createClashPanel } from './clash-panel.js';
import { createSortPanel } from './sort-panel.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cz = (n, digits = 2) => n.toFixed(digits).replace('.', ',');

const viewer = new Viewer($('#viewport'));
const measure = new Measurements(viewer, $('#labels'), () => renderMeasurements());
let client = null;
const loaded = [];                    // open models: {index, name, size, data}
let modelCounter = 0;
let refOrigin = null;                // origin (shift of COORDINATE_TO_ORIGIN) of the first model: the others are put into its coordinates
let fileName = 'model';
const GID = 2 ** 26;                  // element ids of model n are n * GID + express id, so several models never collide
const PALETTE = [0x4aa8ff, 0xff9f43, 0x5fd38d, 0xc792ea, 0xffd24a, 0xff6b81];
let treeFilter = '';
let propsToken = 0;
const expanded = new Set();

export const app = { viewer, measure, loaded, get model() { return loaded.length ? loaded[0].data : null; }, openBuffer, select, runClash: () => clashPanel.run() };

// ---- helpers ---------------------------------------------------------------------------------------------------------
function download(data, name, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
const baseName = () => (loaded.length > 1 ? 'modely-' + loaded.length : fileName).replace(/\.ifc$/i, '').replace(/[^\w.\-]+/g, '_') || 'model';

function showProgress(visible, text = '', fraction = 0) {
  $('#progress').hidden = !visible;
  $('#progress-text').textContent = text;
  $('#progress-bar').style.width = Math.round(fraction * 100) + '%';
}

function hint(text) {
  const el = $('#hint');
  el.hidden = !text;
  el.textContent = text || '';
}

function selectionIds() { return [...viewer.selected]; }

// ---- loading ---------------------------------------------------------------------------------------------------------
const MAX_TOTAL_BYTES = 1.5 * 1024 ** 3;

/** Otevře soubory: první nahradí dosavadní modely (replace), ostatní se přidají; po jednom, aby se paměť nezahltila najednou. */
async function openFiles(files, replace) {
  const list = [...files].filter(Boolean);
  if (!list.length) return;
  const bad = list.filter((f) => !/\.ifc$/i.test(f.name));
  if (bad.length) hint('Podporovaný je formát .ifc (IFC2x3, IFC4, IFC4x3). Přeskočeno: ' + bad.map((f) => f.name).join(', '));
  const good = list.filter((f) => /\.ifc$/i.test(f.name));
  const sum = good.reduce((s, f) => s + f.size, loaded.reduce((s, m) => s + m.size, replace ? -loaded.reduce((x, m) => x + m.size, 0) : 0));
  if (sum > MAX_TOTAL_BYTES) { hint('Dohromady je to přes 1,5 GB, prohlížeč to pravděpodobně nezvládne. Otevřete méně souborů.'); return; }
  let first = true;
  for (const file of good) {
    await openBuffer(await file.arrayBuffer(), file.name, { replace: replace && first });
    first = false;
  }
}

async function closeAll() {
  measure.stop();
  measure.clear();
  setActiveTool(null);
  clashPanel.clear();
  sortPanel.reset();
  for (const m of loaded.splice(0)) { try { await client.close(m.data.modelID); } catch (e) { /* the worker keeps nothing we need */ } }
  viewer.clearModels();
}

async function openBuffer(buffer, name, { replace = true } = {}) {
  const size = buffer.byteLength;
  showProgress(true, 'Načítání…', 0.01);
  let data;
  try {
    client = client || new IfcClient();
    data = await client.load(buffer, (fraction, text) => showProgress(true, text, fraction));
  } catch (error) {
    showProgress(false);
    track('error', { kind: 'load' });
    if (!loaded.length) $('#drop').hidden = false;
    hint('Soubor se nepodařilo načíst: ' + error.message);
    setTimeout(() => hint(''), 8000);
    return;
  }
  if (replace) await closeAll();
  measure.stop();
  setActiveTool(null);
  data.index = ++modelCounter;
  let alignNote = '';
  if (!loaded.length) refOrigin = data.origin.slice();
  else {
    // models of one site share coordinates: shift by the difference of their origins; far-apart (unrelated) models are put on top of each other by their centres
    let shift = data.origin.map((v, i) => v - refOrigin[i]);
    if (Math.hypot(...shift) > 5000) {
      const all = viewer.bounds, c = all.getCenter(new all.min.constructor());
      shift = [c.x - (data.bounds.min[0] + data.bounds.max[0]) / 2, 0, c.z - (data.bounds.min[2] + data.bounds.max[2]) / 2];
      alignNote = 'Model ' + name + ' má jiné souřadnice než první (jiná stavba nebo bez georeference), proto je srovnán na střed prvního. Kolize mezi nimi nemusí dávat smysl.';
    }
    translateModel(data, shift);
  }
  const remap = (node) => { node.expressId = node.id; node.id = data.index * GID + node.id; node.children.forEach(remap); };
  for (const e of data.elements) { e.expressId = e.id; e.id = data.index * GID + e.id; e.modelID = data.modelID; e.modelName = name; }
  if (data.tree) remap(data.tree);
  const entry = { index: data.index, name, size, data };
  loaded.push(entry);
  viewer.addModel(data, name);
  // several models: each gets its own colour at first, so they can be told apart (the Models tab can restore the original colours)
  if (loaded.length === 2) loaded.forEach((m, i) => viewer.setModelTint(m.index, PALETTE[i % PALETTE.length]));
  else if (loaded.length > 2) viewer.setModelTint(entry.index, PALETTE[(loaded.length - 1) % PALETTE.length]);
  viewer.fit();
  showProgress(false);
  $('#drop').hidden = true;
  fileName = name;
  expanded.clear();
  refreshAll();
  const warn = [...(data.warnings || []), alignNote].filter(Boolean).join(' ');
  $('#status-warn').textContent = warn ? '⚠ ' + warn : '';
  track('open', { size_kb: Math.round(size / 1024), elements: data.elements.length, schema: data.schema, load_ms: data.loadMs, models: loaded.length });
}

/** Po každé změně sady modelů: strom, třídy, řezy, podlaží, seznam modelů, stavový řádek. */
function refreshAll() {
  buildTree();
  buildClasses();
  buildSections();
  buildStoreys();
  buildModelList();
  clashPanel.modelsChanged();
  sortPanel.modelsChanged();
  renderSelection();
  const triangles = loaded.reduce((s, m) => s + m.data.batches.reduce((x, b) => x + b.indices.length / 3, 0), 0);
  const elements = loaded.reduce((s, m) => s + m.data.elements.length, 0);
  if (!loaded.length) {
    $('#status-file').textContent = 'Žádný model';
    $('#status-info').textContent = '';
    $('#status-warn').textContent = '';
    $('#drop').hidden = false;
    return;
  }
  const mb = loaded.reduce((s, m) => s + m.size, 0) / 1048576;
  $('#status-file').textContent = (loaded.length === 1 ? loaded[0].name : loaded.length + ' modely') + ' · ' + cz(mb, 1) + ' MB';
  const schemas = [...new Set(loaded.map((m) => m.data.schema))].join(', ');
  $('#status-info').textContent = schemas + ' · ' + elements.toLocaleString('cs-CZ') + ' prvků · ' + Math.round(triangles).toLocaleString('cs-CZ') + ' trojúhelníků'
    + (loaded.length === 1 ? ' · načteno za ' + cz(loaded[0].data.loadMs / 1000, 1) + ' s' : '');
}

// ---- selection and properties ----------------------------------------------------------------------------------------
function select(ids, additive = false) {
  if (additive) for (const id of ids) viewer.toggleSelection(id);
  else viewer.setSelection(ids);
  renderSelection();
}

function renderSelection() {
  const ids = selectionIds();
  $$('#tree .node[data-id]').forEach((row) => row.classList.toggle('selected', viewer.selected.has(Number(row.dataset.id))));
  const elements = ids.map((id) => viewer.elementById.get(id)).filter(Boolean);
  if (!elements.length) { $('#status-sel').textContent = ''; $('#props').innerHTML = '<p class="muted">Klikněte na prvek v modelu. Více prvků vyberete s klávesou Ctrl nebo Shift.</p>'; return; }
  const volume = elements.reduce((s, e) => s + e.volume, 0);
  const area = elements.reduce((s, e) => s + e.area, 0);
  $('#status-sel').textContent = 'Vybráno: ' + elements.length + ' · objem ' + formatVolume(volume) + ' · povrch ' + formatArea(area);
  if (elements.length === 1) showProperties(elements[0]);
  else {
    const byClass = new Map();
    for (const e of elements) byClass.set(e.type, (byClass.get(e.type) || 0) + 1);
    $('#props').innerHTML = '<h2>Vybráno ' + elements.length + ' prvků</h2><div class="sub">' + [...byClass].map(([t, n]) => n + '× ' + esc(shortClassName(t))).join(', ') + '</div>'
      + '<table><tr><td>Objem z geometrie</td><td>' + formatVolume(volume) + '</td></tr><tr><td>Povrch z geometrie</td><td>' + formatArea(area) + '</td></tr></table>'
      + '<p class="muted small">Podrobné vlastnosti se zobrazují pro jediný vybraný prvek. Export vlastností vybraných prvků je v záložce Export.</p>';
  }
}

async function showProperties(e) {
  const token = ++propsToken;
  const head = '<h2>' + esc(e.name || className(e.type)) + '</h2><div class="sub">' + esc(className(e.type)) + (e.level ? ' · ' + esc(e.level) : '') + (loaded.length > 1 ? ' · ' + esc(e.modelName) : '') + '<br>GlobalId: ' + esc(e.globalId) + ' · #' + e.expressId + '</div>'
    + '<div class="row"><button class="tool small" id="zoom-selected" type="button">Přiblížit</button></div>'
    + '<details open><summary>Tvar</summary><table><tr><td>Rozměry (X × Y × Z)</td><td>' + e.size.map((v) => cz(v, 3)).join(' × ') + ' m</td></tr>'
    + '<tr><td>Objem z geometrie</td><td>' + formatVolume(e.volume) + '</td></tr><tr><td>Povrch z geometrie</td><td>' + formatArea(e.area) + '</td></tr></table></details>';
  $('#props').innerHTML = head + '<p class="muted">Načítání vlastností…</p>';
  $('#zoom-selected').onclick = () => viewer.fit(e.box);
  let data;
  try { data = await client.properties(e.modelID, e.expressId); } catch (error) { data = null; }
  if (token !== propsToken) return;
  let html = head;
  if (data) {
    const attributes = data.attributes.filter(([k]) => !['Name', 'GlobalId'].includes(k));
    if (attributes.length) html += '<details><summary>Atributy</summary><table>' + attributes.map(([k, v]) => '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>').join('') + '</table></details>';
    for (const set of flattenPropertySets(data.sets)) {
      if (!set.rows.length) continue;
      html += '<details><summary>' + esc(set.name) + '</summary><table>' + set.rows.map(([k, v]) => '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>').join('') + '</table></details>';
    }
    const materials = flattenMaterials(data.materials);
    if (materials) html += '<details><summary>Materiály</summary><table>' + materials + '</table></details>';
  } else html += '<p class="muted">Vlastnosti se nepodařilo přečíst.</p>';
  $('#props').innerHTML = html;
  $('#zoom-selected').onclick = () => viewer.fit(e.box);
}

function flattenMaterials(list) {
  const rows = [];
  const walk = (m) => {
    if (!m || typeof m !== 'object') return;
    const name = m.Name && m.Name.value !== undefined ? m.Name.value : '';
    if (name) rows.push('<tr><td>' + esc(m.LayerThickness ? 'Vrstva' : 'Materiál') + '</td><td>' + esc(name) + (m.LayerThickness && m.LayerThickness.value ? ' · ' + cz(m.LayerThickness.value * 1000, 0) + ' mm' : '') + '</td></tr>');
    for (const key of ['Material', 'MaterialLayers', 'ForLayerSet', 'Materials']) {
      const child = m[key];
      if (Array.isArray(child)) child.forEach(walk); else if (child) walk(child);
    }
  };
  (list || []).forEach(walk);
  return rows.join('');
}

// ---- tree ------------------------------------------------------------------------------------------------------------
function leafIds(node, out = []) {
  if (viewer.elementById.has(node.id)) out.push(node.id);
  for (const c of node.children) leafIds(c, out);
  return out;
}

function modelTree(m) {
  if (m.data.tree) return m.data.tree;
  const byClass = new Map();
  for (const e of m.data.elements) { if (!byClass.has(e.type)) byClass.set(e.type, []); byClass.get(e.type).push({ id: e.id, type: e.type, name: e.name, children: [] }); }
  return { id: -m.index * 100, type: 'MODEL', name: m.name, children: [...byClass].map(([t, list], i) => ({ id: -m.index * 100 - 1 - i, type: t, name: shortClassName(t), children: list })) };
}

function treeRoot() {
  if (loaded.length === 1) return modelTree(loaded[0]);
  return { id: -1, type: 'MODELS', name: loaded.length + ' modely', children: loaded.map((m) => ({ id: -m.index * 100 - 99, type: 'MODELFILE', name: m.name, children: modelTree(m).children.length || m.data.tree ? [modelTree(m)] : [] })) };
}

function buildTree() {
  const root = $('#tree');
  root.textContent = '';
  if (treeFilter) {
    const q = treeFilter.toLowerCase();
    const matches = viewer.elements.filter((e) => (e.name + ' ' + e.type + ' ' + e.globalId + ' ' + e.level).toLowerCase().includes(q)).slice(0, 500);
    for (const e of matches) root.appendChild(rowFor({ id: e.id, type: e.type, name: e.name, children: [] }, 0));
    if (!matches.length) root.innerHTML = '<p class="muted">Nic nenalezeno.</p>';
    return;
  }
  if (!expanded.size) openToStoreys(treeRoot(), 0);
  root.appendChild(rowFor(treeRoot(), 0, true));
}

/** At first the structure is open down to the storeys, so the model is readable without clicking. */
function openToStoreys(node, depth) {
  if (node.type === 'IFCBUILDINGSTOREY' || !node.children.length || depth > 5) return;
  expanded.add(node.id + ':' + node.type + ':' + depth);
  for (const c of node.children) openToStoreys(c, depth + 1);
}

function rowFor(node, depth, open = false) {
  const wrapper = document.createElement('div');
  const isElement = viewer.elementById.has(node.id);
  const hasChildren = node.children.length > 0;
  const key = node.id + ':' + node.type + ':' + depth;
  const row = document.createElement('div');
  row.className = 'node';
  if (isElement) row.dataset.id = node.id;
  const open_ = open || expanded.has(key);
  const label = node.name || shortClassName(node.type);
  const ids = hasChildren ? leafIds(node) : isElement ? [node.id] : [];
  row.innerHTML = '<span class="twisty">' + (hasChildren ? (open_ ? '▾' : '▸') : '') + '</span><span class="label" title="' + esc(className(node.type)) + '">' + esc(label)
    + (isElement && node.name ? ' <span class="count">' + esc(shortClassName(node.type)) + '</span>' : '') + '</span>'
    + (hasChildren && ids.length ? '<span class="count">' + ids.length + '</span>' : '') + '<button class="eye" type="button" title="Zobrazit / skrýt">👁</button>';
  wrapper.appendChild(row);
  const children = document.createElement('div');
  children.className = 'children';
  wrapper.appendChild(children);
  const fill = () => { children.textContent = ''; for (const c of node.children) children.appendChild(rowFor(c, depth + 1)); };
  if (open_ && hasChildren) fill();
  row.addEventListener('click', (event) => {
    if (event.target.closest('.eye')) {
      const visible = ids.some((id) => viewer.isVisible(id));
      viewer.setElementsVisible(ids, !visible);
      renderSelection();
      row.style.opacity = visible ? .45 : 1;
      return;
    }
    if (hasChildren) {
      if (expanded.has(key)) { expanded.delete(key); children.textContent = ''; row.firstChild.textContent = '▸'; }
      else { expanded.add(key); fill(); row.firstChild.textContent = '▾'; }
    }
    if (isElement) select([node.id], event.ctrlKey || event.shiftKey || event.metaKey);
  });
  row.addEventListener('dblclick', () => {
    if (ids.length) { select(ids); const box = viewer.selectionBox(); if (box) viewer.fit(box); }
  });
  if (ids.length && !ids.some((id) => viewer.isVisible(id))) row.style.opacity = .45;
  return wrapper;
}

function buildClasses() {
  const counts = new Map();
  for (const e of viewer.elements) counts.set(e.type, (counts.get(e.type) || 0) + 1);
  const list = $('#class-list');
  list.textContent = '';
  for (const [type, count] of [...counts].sort((a, b) => b[1] - a[1])) {
    const row = document.createElement('label');
    row.className = 'class-row';
    const state = viewer.classState(type);
    row.innerHTML = '<input type="checkbox"' + (state ? ' checked' : '') + '> <span>' + esc(className(type)) + '</span><span class="count">' + count + '</span>';
    row.firstChild.indeterminate = state === null;
    row.firstChild.addEventListener('change', (event) => { viewer.setClassVisible(type, event.target.checked); buildModelList(); buildTree(); renderSelection(); });
    list.appendChild(row);
  }
}

// ---- sections --------------------------------------------------------------------------------------------------------
const sectionState = { x: { on: false, value: 0, flip: false }, y: { on: false, value: 0, flip: false }, z: { on: false, value: 0, flip: false } };

function buildSections() {
  for (const row of $$('.section-row')) {
    const axis = row.dataset.axis;
    const lo = viewer.bounds.min[axis], hi = viewer.bounds.max[axis];
    const range = $('input[type=range]', row), check = $('input[type=checkbox]', row);
    range.min = lo; range.max = hi; range.step = Math.max(0.001, (hi - lo) / 400);
    sectionState[axis] = { on: false, value: axis === 'y' ? lo + (hi - lo) * 0.6 : (lo + hi) / 2, flip: axis === 'y' };
    range.value = sectionState[axis].value;
    check.checked = false;
    updateSection(axis, row);
  }
}

function updateSection(axis, row) {
  const s = sectionState[axis];
  viewer.setSection(axis, s.on, s.value, s.flip);
  const shown = axis === 'z' ? -s.value : s.value;
  const name = axis === 'x' ? 'X' : axis === 'z' ? 'Y' : 'Z';
  $('output', row).textContent = name + ' = ' + cz(shown, 2) + ' m · ' + (s.on ? 'zachována strana ' + (s.flip ? 'menších' : 'větších') + ' hodnot' : 'vypnuto');
  if (s.on) track('section', { kind: axis }, true);
}

for (const row of $$('.section-row')) {
  const axis = row.dataset.axis;
  $('input[type=checkbox]', row).addEventListener('change', (e) => { sectionState[axis].on = e.target.checked; updateSection(axis, row); });
  $('input[type=range]', row).addEventListener('input', (e) => { sectionState[axis].value = Number(e.target.value); if (!sectionState[axis].on) { sectionState[axis].on = true; $('input[type=checkbox]', row).checked = true; } updateSection(axis, row); });
  $('.flip', row).addEventListener('click', () => { sectionState[axis].flip = !sectionState[axis].flip; updateSection(axis, row); });
}
$('#section-clear').addEventListener('click', () => {
  for (const row of $$('.section-row')) { sectionState[row.dataset.axis].on = false; $('input[type=checkbox]', row).checked = false; updateSection(row.dataset.axis, row); }
});

function storeys() {
  const found = [];
  const walk = (node) => { if (node.type === 'IFCBUILDINGSTOREY') found.push(node); node.children.forEach(walk); };
  for (const m of loaded) if (m.data.tree) walk(m.data.tree);
  return found;
}

function buildStoreys() {
  const select_ = $('#storey-select');
  select_.textContent = '';
  const list = storeys();
  list.forEach((node, i) => { const o = document.createElement('option'); o.value = i; o.textContent = node.name || 'Podlaží ' + (i + 1); select_.appendChild(o); });
  $('#storey-cut').disabled = !list.length;
  if (!list.length) { const o = document.createElement('option'); o.textContent = 'Model nemá podlaží'; select_.appendChild(o); }
}

$('#storey-cut').addEventListener('click', () => {
  const node = storeys()[Number($('#storey-select').value)];
  if (!node) return;
  const ids = leafIds(node).map((id) => viewer.elementById.get(id)).filter((e) => e && viewer.isVisible(e.id));
  if (!ids.length) return;
  const lows = ids.map((e) => e.min[1]).sort((a, b) => a - b);
  const base = lows[Math.floor(lows.length * 0.1)];
  const row = $('.section-row[data-axis="y"]');
  sectionState.y = { on: true, value: base + 1.2, flip: true };
  $('input[type=range]', row).value = sectionState.y.value;
  $('input[type=checkbox]', row).checked = true;
  updateSection('y', row);
  viewer.setProjection('ortho');
  $('#projection').textContent = '◫ Rovnoběžné';
  viewer.setView('top');
  track('section', { kind: 'storey' }, true);
});

// ---- measuring -------------------------------------------------------------------------------------------------------
function setActiveTool(kind) {
  $$('[data-measure]').forEach((b) => b.classList.toggle('active', b.dataset.measure === kind));
  hint(kind ? KINDS[kind].hint : '');
}

for (const button of $$('[data-measure]')) {
  button.addEventListener('click', () => {
    const kind = button.dataset.measure;
    if (measure.kind === kind) { measure.stop(); setActiveTool(null); return; }
    if (!viewer.hasModel) return;
    measure.start(kind);
    setActiveTool(kind);
    activateTab('right', 'measure');
  });
}

function renderMeasurements() {
  const list = $('#measure-list');
  list.textContent = '';
  for (const m of measure.items) {
    const row = document.createElement('div');
    row.className = 'measure-item';
    row.innerHTML = '<div><div>' + esc(m.label) + '</div><div class="value">' + esc(m.text) + '</div><div class="detail">' + esc(m.detail) + '</div></div><button type="button" title="Smazat">✕</button>';
    $('button', row).addEventListener('click', () => measure.remove(m.id));
    list.appendChild(row);
  }
  if (!measure.items.length) list.innerHTML = '<p class="muted small">Zatím žádné měření.</p>';
}
renderMeasurements();
$('#measure-clear').addEventListener('click', () => measure.clear());
$('#measure-csv').addEventListener('click', exportMeasurements);

// ---- pointer interaction ---------------------------------------------------------------------------------------------
const canvas = viewer.renderer.domElement;
let down = null;
let hoverTimer = 0;

canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now(), button: e.button }; });
canvas.addEventListener('pointerup', (e) => {
  if (!down || down.button !== 0 || !viewer.hasModel) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  const quick = performance.now() - down.t < 700;
  down = null;
  if (moved > 5 || !quick) return;
  const hit = viewer.pick(e.clientX, e.clientY);
  if (measure.kind) {
    if (measure.click(hit, e.clientX, e.clientY)) track('measure', { kind: measure.kind }, true);
    return;
  }
  if (hit) select([hit.id], e.ctrlKey || e.shiftKey || e.metaKey);
  else if (!e.ctrlKey && !e.shiftKey) select([]);
});
canvas.addEventListener('dblclick', (e) => {
  if (!viewer.hasModel) return;
  if (measure.kind) {
    // the two clicks of the double click already added the last point twice
    if (measure.points.length > 1 && !KINDS[measure.kind].need) { measure.points.pop(); measure.finish(); track('measure', { kind: measure.kind }, true); }
    return;
  }
  const hit = viewer.pick(e.clientX, e.clientY);
  if (hit) { select([hit.id]); viewer.fit(viewer.elementById.get(hit.id).box); }
});
canvas.addEventListener('pointermove', (e) => {
  if (!measure.kind || !viewer.hasModel || e.buttons) return;
  const x = e.clientX, y = e.clientY;
  if (hoverTimer) return;
  hoverTimer = setTimeout(() => { hoverTimer = 0; measure.hover(viewer.pick(x, y), x, y); }, 40);
});

// ---- toolbar ---------------------------------------------------------------------------------------------------------
$('#file-input').addEventListener('change', (e) => { openFiles(e.target.files, true); e.target.value = ''; });
$('#file-add').addEventListener('change', (e) => { openFiles(e.target.files, false); e.target.value = ''; });
$('#fit').addEventListener('click', () => viewer.fit(viewer.selectionBox() || undefined));
$('#view-select').addEventListener('change', (e) => { if (e.target.value) viewer.setView(e.target.value); e.target.value = ''; });
$('#projection').addEventListener('click', (e) => {
  const ortho = viewer.camera === viewer.orthographic;
  viewer.setProjection(ortho ? 'persp' : 'ortho');
  e.currentTarget.textContent = ortho ? '◫ Perspektiva' : '◫ Rovnoběžné';
});
$('#hide').addEventListener('click', hideSelected);
$('#isolate').addEventListener('click', isolateSelected);
$('#show-all').addEventListener('click', showAll);
$('#xray').addEventListener('input', (e) => viewer.setXray(Number(e.target.value) / 100));
function hideSelected() { if (viewer.selected.size) { viewer.hide(selectionIds()); buildTree(); renderSelection(); } }
function isolateSelected() { if (viewer.selected.size) { viewer.isolate(selectionIds()); buildTree(); renderSelection(); } }
function showAll() { if (viewer.hasModel) { viewer.showAll(); buildTree(); buildClasses(); renderSelection(); } }

$('#classes-all').addEventListener('click', () => { viewer.setAllClasses(true); buildClasses(); buildModelList(); buildTree(); renderSelection(); });
$('#classes-none').addEventListener('click', () => { viewer.setAllClasses(false); buildClasses(); buildModelList(); buildTree(); renderSelection(); });
let filterTimer = 0;
$('#tree-filter').addEventListener('input', (e) => { clearTimeout(filterTimer); filterTimer = setTimeout(() => { treeFilter = e.target.value.trim(); if (viewer.hasModel) buildTree(); }, 200); });

function activateTab(side, name) {
  const panel = $(side === 'left' ? '#left' : '#right');
  $$('.tabs button', panel).forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab-body', panel).forEach((b) => { b.hidden = b.id !== 'tab-' + name; });
}
for (const panel of $$('.panel')) {
  for (const button of $$('.tabs button', panel)) button.addEventListener('click', () => activateTab(panel.id, button.dataset.tab));
}
$('#toggle-left').addEventListener('click', () => { $('#left').classList.toggle('open'); $('#right').classList.remove('open'); });
$('#toggle-right').addEventListener('click', () => { $('#right').classList.toggle('open'); $('#left').classList.remove('open'); });

for (const [button, dialog] of [['#help-open', '#help-dialog']]) $(button).addEventListener('click', () => $(dialog).showModal());
for (const close of $$('[data-close]')) close.addEventListener('click', () => close.closest('dialog').close());

// drag and drop
const drop = $('#drop');
for (const type of ['dragenter', 'dragover']) window.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add('dragging'); if (!viewer.hasModel) drop.hidden = false; });
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) drop.classList.remove('dragging'); });
window.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('dragging'); if (viewer.hasModel) drop.hidden = true; openFiles(e.dataTransfer.files, !viewer.hasModel); });

window.addEventListener('keydown', (e) => {
  if (e.target.matches('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === 'f') viewer.fit(viewer.selectionBox() || undefined);
  else if (key === 'h') hideSelected();
  else if (key === 'i') isolateSelected();
  else if (key === 'a') showAll();
  else if (key === 'enter' && measure.kind && measure.points.length) { measure.finish(); track('measure', { kind: measure.kind }, true); }
  else if (key === 'escape') {
    if (measure.kind && measure.points.length) measure.cancel();
    else if (measure.kind) { measure.stop(); setActiveTool(null); }
    else select([]);
  }
});

// ---- export ----------------------------------------------------------------------------------------------------------
function scopeElements() {
  const scope = $('#table-scope').value;
  if (scope === 'selected') return selectionIds().map((id) => viewer.elementById.get(id)).filter(Boolean);
  if (scope === 'all') return viewer.elements;
  return viewer.visibleElements();
}

async function withBusy(text, work) {
  showProgress(true, text, 0);
  try { await work((f, t) => showProgress(true, t || text, f)); }
  catch (error) { alert('Export se nezdařil: ' + error.message); }
  finally { showProgress(false); }
}

$('#export-png').addEventListener('click', async () => {
  if (!viewer.hasModel) return;
  download(await viewer.screenshot(), baseName() + '-snimek.png');
  track('export', { kind: 'png' }, true);
});

$('#export-csv').addEventListener('click', () => withBusy('Příprava tabulky…', async (progress) => {
  if (!viewer.hasModel) return;
  const elements = scopeElements();
  if (!elements.length) { alert('V zadaném výběru nejsou žádné prvky.'); return; }
  let headers = ELEMENT_HEADERS.slice();
  let rows = elementRows(elements, shortClassName);
  if ($('#table-quantities').checked) {
    const byModel = new Map();
    for (const e of elements) { if (!byModel.has(e.modelID)) byModel.set(e.modelID, []); byModel.get(e.modelID).push(e.expressId); }
    const sets = new Map();
    for (const [modelID, ids] of byModel) sets.set(modelID, await client.sets(modelID, ids, progress));
    const quantities = elements.map((e) => quantityValues(flattenPropertySets(sets.get(e.modelID)[e.expressId])));
    const names = [...new Set(quantities.flatMap((q) => Object.keys(q)))].sort();
    headers = headers.concat(names.map((n) => 'IFC: ' + n));
    rows = rows.map((row, i) => row.concat(names.map((n) => (n in quantities[i] ? number(quantities[i][n]) : ''))));
  }
  download(toCsv(headers, rows), baseName() + '-prvky.csv', 'text/csv;charset=utf-8');
  track('export', { kind: 'csv', count: rows.length }, true);
}));

$('#export-json').addEventListener('click', () => withBusy('Čtení vlastností…', async (progress) => {
  const ids = selectionIds();
  if (!ids.length) { alert('Nejdřív vyberte prvky v modelu.'); return; }
  if (ids.length > 500) { alert('Pro JSON vyberte nejvýše 500 prvků.'); return; }
  const out = [];
  for (let i = 0; i < ids.length; i++) {
    const e = viewer.elementById.get(ids[i]);
    const data = await client.properties(e.modelID, e.expressId);
    out.push({ id: e.expressId, model: e.modelName, globalId: e.globalId, class: e.type, name: e.name, level: e.level, geometry: { volume_m3: e.volume, surface_m2: e.area, size_m: e.size },
               attributes: Object.fromEntries(data.attributes), propertySets: flattenPropertySets(data.sets) });
    progress(i / ids.length, 'Čtení vlastností: ' + (i + 1) + ' z ' + ids.length);
  }
  download(JSON.stringify(out, null, 2), baseName() + '-vlastnosti.json', 'application/json');
  track('export', { kind: 'json', count: out.length }, true);
}));

function exportMeasurements() {
  if (!measure.items.length) { alert('Zatím nic neměříte.'); return; }
  download(toCsv(MEASURE_HEADERS, measureRows(measure.items)), baseName() + '-mereni.csv', 'text/csv;charset=utf-8');
  track('export', { kind: 'measure' }, true);
}
$('#export-measure').addEventListener('click', exportMeasurements);

$('#export-obj').addEventListener('click', () => {
  if (!viewer.hasModel) return;
  const pieces = [];
  for (const e of viewer.visibleElements()) {
    for (const [bi, start, count] of e.ranges) {
      const batch = viewer.batches[bi];
      pieces.push({ name: e.type + '_' + (e.name || e.id), positions: batch.positions, indices: batch.indices, start, count });
    }
  }
  if (!pieces.length) { alert('Není co exportovat: všechny prvky jsou skryté.'); return; }
  download(toObj(pieces, 'BIMař IFC prohlížečka: ' + fileName, viewToIfc), baseName() + '.obj', 'text/plain;charset=utf-8');
  track('export', { kind: 'obj' }, true);
});

$('#export-glb').addEventListener('click', () => withBusy('Příprava GLB…', async () => {
  if (!viewer.hasModel) return;
  const { GLTFExporter } = await import('../vendor/GLTFExporter.js');
  const glb = await new GLTFExporter().parseAsync(viewer.modelGroup, { binary: true });
  download(new Blob([glb], { type: 'model/gltf-binary' }), baseName() + '.glb');
  track('export', { kind: 'glb' }, true);
}));

// ---- models list -----------------------------------------------------------------------------------------------------
const hex = (n) => '#' + n.toString(16).padStart(6, '0');

function buildModelList() {
  const list = $('#model-list');
  list.textContent = '';
  for (const m of loaded) {
    const entry = viewer.modelByIndex.get(m.index);
    const row = document.createElement('div');
    row.className = 'model-row';
    row.innerHTML = '<div class="model-head"><span class="swatch" style="background:' + (entry.tint === null ? '#9aa1aa' : hex(entry.tint)) + '"></span><strong>' + esc(m.name) + '</strong></div>'
      + '<div class="muted small">' + esc(m.data.schema) + ' · ' + m.data.elements.length.toLocaleString('cs-CZ') + ' prvků · ' + cz(m.size / 1048576, 1) + ' MB</div>'
      + '<div class="model-controls"><button class="tool small eye" type="button" title="Zobrazit / skrýt model">👁</button>'
      + '<label>Průhlednost <input class="opacity" type="range" min="0" max="90" value="' + Math.round((1 - entry.opacity) * 100) + '" aria-label="Průhlednost modelu"></label>'
      + '<input class="tint" type="color" value="' + (entry.tint === null ? '#9aa1aa' : hex(entry.tint)) + '" title="Barva modelu">'
      + '<button class="tool small orig" type="button" title="Původní barvy z IFC">↺</button>'
      + '<button class="tool small fitm" type="button">Přiblížit</button>'
      + '<button class="tool small drop-model" type="button" title="Odebrat model">✕</button></div>';
    row.appendChild(modelCategories(m));
    $('.eye', row).style.opacity = entry.visible ? 1 : 0.45;
    $('.eye', row).addEventListener('click', () => { viewer.setModelVisible(m.index, !entry.visible); buildModelList(); buildTree(); renderSelection(); });
    $('.opacity', row).addEventListener('input', (e) => viewer.setModelOpacity(m.index, 1 - Number(e.target.value) / 100));
    $('.tint', row).addEventListener('input', (e) => { viewer.setModelTint(m.index, parseInt(e.target.value.slice(1), 16)); $('.swatch', row).style.background = e.target.value; });
    $('.orig', row).addEventListener('click', () => { viewer.setModelTint(m.index, null); buildModelList(); });
    $('.fitm', row).addEventListener('click', () => viewer.fitBox(entry.bounds.min.toArray(), entry.bounds.max.toArray()));
    $('.drop-model', row).addEventListener('click', async () => {
      try { await client.close(m.data.modelID); } catch (e) { /* closed anyway */ }
      viewer.removeModel(m.index);
      loaded.splice(loaded.indexOf(m), 1);
      clashPanel.clear();
      if (loaded.length === 1) viewer.setModelTint(loaded[0].index, null);
      expanded.clear();
      refreshAll();
    });
    list.appendChild(row);
  }
}

const openCategories = new Set();

/** Rozbalovací seznam kategorií (IFC tříd) jednoho modelu; každou lze vypnout jen v tomto modelu. */
function modelCategories(m) {
  const counts = new Map();
  for (const e of m.data.elements) counts.set(e.type, (counts.get(e.type) || 0) + 1);
  const box = document.createElement('details');
  box.className = 'model-categories';
  box.open = openCategories.has(m.index);
  box.addEventListener('toggle', () => { if (box.open) openCategories.add(m.index); else openCategories.delete(m.index); });
  box.innerHTML = '<summary>Kategorie (' + counts.size + ')</summary><div class="row"><button class="tool small all" type="button">Vše</button><button class="tool small none" type="button">Nic</button></div>';
  for (const [type, count] of [...counts].sort((a, b) => b[1] - a[1])) {
    const row = document.createElement('label');
    row.className = 'class-row';
    row.innerHTML = '<input type="checkbox"' + (viewer.classVisible.get(m.index + ':' + type) ? ' checked' : '') + '> <span>' + esc(className(type)) + '</span><span class="count">' + count + '</span>';
    row.firstChild.addEventListener('change', (event) => { viewer.setClassVisible(type, event.target.checked, m.index); buildClasses(); buildTree(); renderSelection(); });
    box.appendChild(row);
  }
  const set = (on) => { viewer.setAllClasses(on, m.index); buildModelList(); buildClasses(); buildTree(); renderSelection(); };
  $('.all', box).addEventListener('click', () => set(true));
  $('.none', box).addEventListener('click', () => set(false));
  return box;
}

// ---- panels with their own modules ------------------------------------------------------------------------------------
const panelContext = {
  viewer, loaded, $, $$, esc, download, toCsv, track, baseName, select, client: () => client, refOrigin: () => refOrigin,
  afterVisibility: () => { buildTree(); buildClasses(); buildModelList(); renderSelection(); },
};
const clashPanel = createClashPanel(panelContext);
const sortPanel = createSortPanel(panelContext);
$('[data-tab=sort]').addEventListener('click', () => sortPanel.open());

window.addEventListener('beforeunload', () => { if (client) client.worker.terminate(); });
