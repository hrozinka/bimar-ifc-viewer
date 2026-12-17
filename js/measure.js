// Měření v prohlížečce: vzdálenost, délka lomené čáry, plocha, úhel. Body se přichytávají k vrcholům a hranám.
import * as THREE from 'three';
import { distance, polylineLength, polygonArea, angleDeg, closestOnSegment, viewToIfc, formatLength, formatArea, formatAngle } from './geometry.js';

const COLOR = 0x0a7cff;
const SNAP_VERTEX_PX = 14;
const SNAP_EDGE_PX = 8;

export const KINDS = {
  distance: { label: 'Vzdálenost', need: 2, hint: 'Klikněte na dva body.' },
  polyline: { label: 'Délka čáry', need: 0, hint: 'Klikejte na body, dokončete dvojklikem nebo klávesou Enter.' },
  area: { label: 'Plocha', need: 0, hint: 'Klikejte na vrcholy plochy, dokončete dvojklikem nebo klávesou Enter.' },
  angle: { label: 'Úhel', need: 3, hint: 'Klikněte na první bod, vrchol úhlu a druhý bod.' },
};

export class Measurements {
  constructor(viewer, labelLayer, onChange) {
    this.viewer = viewer;
    this.labelLayer = labelLayer;
    this.onChange = onChange;
    this.kind = null;
    this.points = [];            // body rozpracovaného měření (souřadnice pohledu)
    this.items = [];
    this.counter = 0;
    this.cursor = null;
    this.work = new THREE.Group();
    this.viewer.overlayGroup.add(this.work);
    this.snapMarker = this.marker(0xffb000);
    this.snapMarker.visible = false;
    this.viewer.overlayGroup.add(this.snapMarker);
    this.previewLabel = this.makeLabel('');
    this.previewLabel.style.display = 'none';
    viewer.renderCallbacks.push(() => this.placeLabels());
  }

  marker(color) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
    const points = new THREE.Points(geometry, new THREE.PointsMaterial({ color, size: 10, sizeAttenuation: false, depthTest: false }));
    points.renderOrder = 1000;
    points.frustumCulled = false;
    return points;
  }

  makeLabel(text) {
    const el = document.createElement('div');
    el.className = 'measure-label';
    el.textContent = text;
    this.labelLayer.appendChild(el);
    return el;
  }

  line(points, closed) {
    const vertices = [];
    const list = closed ? [...points, points[0]] : points;
    for (const p of list) vertices.push(p.x, p.y, p.z);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: COLOR, depthTest: false }));
    line.renderOrder = 999;
    line.frustumCulled = false;
    return line;
  }

  start(kind) {
    this.cancel();
    this.kind = kind;
    this.viewer.container.classList.toggle('measuring', !!kind);
  }

  cancel() {
    this.points = [];
    this.cursor = null;
    this.snapMarker.visible = false;
    this.previewLabel.style.display = 'none';
    this.clearPreview();
    this.viewer.requestRender();
  }

  clearPreview() {
    if (this.previewObject) { this.work.remove(this.previewObject); this.previewObject.geometry.dispose(); this.previewObject = null; }
  }

  /** Přichycení k vrcholu nebo hraně trojúhelníku pod kurzorem (podle vzdálenosti na obrazovce). */
  snap(hit, clientX, clientY) {
    const rect = this.viewer.renderer.domElement.getBoundingClientRect();
    const mx = clientX - rect.left, my = clientY - rect.top;
    const screen = (p) => { const s = this.viewer.project(p); return Math.hypot(s.x - mx, s.y - my); };
    let best = { point: hit.point, kind: 'plocha', d: Infinity };
    for (const v of hit.triangle) { const d = screen(v); if (d < SNAP_VERTEX_PX && d < best.d) best = { point: v, kind: 'vrchol', d }; }
    if (best.kind === 'vrchol') return best;
    const tri = hit.triangle;
    for (let i = 0; i < 3; i++) {
      const a = tri[i], b = tri[(i + 1) % 3];
      const q = closestOnSegment(hit.point.toArray(), a.toArray(), b.toArray());
      const p = new THREE.Vector3(...q);
      const d = screen(p);
      if (d < SNAP_EDGE_PX && d < best.d) best = { point: p, kind: 'hrana', d };
    }
    return best;
  }

  hover(hit, clientX, clientY) {
    if (!this.kind) return;
    if (!hit) { this.cursor = null; this.snapMarker.visible = false; this.clearPreview(); this.previewLabel.style.display = 'none'; this.viewer.requestRender(); return; }
    const s = this.snap(hit, clientX, clientY);
    this.cursor = s.point;
    this.snapMarker.position.copy(s.point);
    this.snapMarker.visible = true;
    this.updatePreview();
    this.viewer.requestRender();
  }

  updatePreview() {
    this.clearPreview();
    if (!this.points.length || !this.cursor) { this.previewLabel.style.display = 'none'; return; }
    const pts = [...this.points, this.cursor];
    this.previewObject = this.line(pts, false);
    this.work.add(this.previewObject);
    const result = this.compute(pts, true);
    if (result) { this.previewLabel.textContent = result.text; this.previewLabel.style.display = ''; this.previewLabel.anchor = this.cursor; }
  }

  /** Klik na model: přidá bod; vrací true, když měření právě skončilo. */
  click(hit, clientX, clientY) {
    if (!this.kind || !hit) return false;
    const s = this.snap(hit, clientX, clientY);
    this.points.push(s.point.clone());
    const need = KINDS[this.kind].need;
    if (need && this.points.length >= need) { this.finish(); return true; }
    this.updatePreview();
    this.viewer.requestRender();
    return false;
  }

  /** Hodnota a text měření z bodů (souřadnice pohledu); live = rozpracované měření bez konce. */
  compute(points, live = false) {
    const p = points.map((v) => v.toArray());
    switch (this.kind) {
      case 'distance': {
        if (p.length < 2) return null;
        const a = viewToIfc(p[0]), b = viewToIfc(p[1]);
        const d = distance(p[0], p[1]);
        return { value: d, unit: 'm', text: formatLength(d), detail: 'ΔX ' + formatLength(b[0] - a[0]) + ' · ΔY ' + formatLength(b[1] - a[1]) + ' · ΔZ ' + formatLength(b[2] - a[2]) };
      }
      case 'polyline': {
        if (p.length < 2) return null;
        const d = polylineLength(p);
        return { value: d, unit: 'm', text: formatLength(d), detail: p.length + ' bodů' };
      }
      case 'area': {
        if (p.length < 3) return live ? { value: 0, unit: 'm²', text: 'plocha: min. 3 body', detail: '' } : null;
        const a = polygonArea(p);
        return { value: a, unit: 'm²', text: formatArea(a), detail: 'obvod ' + formatLength(polylineLength([...p, p[0]])) };
      }
      case 'angle': {
        if (p.length < 3) return null;
        const g = angleDeg(p[0], p[1], p[2]);
        return { value: g, unit: '°', text: formatAngle(g), detail: '' };
      }
    }
    return null;
  }

  finish() {
    const kind = this.kind;
    const result = this.compute(this.points);
    const minimum = kind === 'area' ? 3 : kind === 'polyline' ? 2 : KINDS[kind].need;
    if (!result || this.points.length < minimum) { this.cancel(); return; }
    const points = this.points.map((v) => v.clone());
    const group = new THREE.Group();
    group.add(this.line(points, kind === 'area'));
    for (const v of points) { const m = this.marker(COLOR); m.position.copy(v); group.add(m); }
    this.work.add(group);
    const label = this.makeLabel(result.text);
    const item = { id: ++this.counter, kind, label: KINDS[kind].label, value: result.value, unit: result.unit, text: result.text, detail: result.detail,
                   points: points.map((v) => viewToIfc(v.toArray())), view: points, group, labelEl: label, anchor: points[points.length - 1] };
    this.items.push(item);
    this.cancel();
    this.kind = kind;                 // stay in the same tool for the next measurement
    this.onChange(this.items, item);
  }

  remove(id) {
    const i = this.items.findIndex((m) => m.id === id);
    if (i < 0) return;
    const [item] = this.items.splice(i, 1);
    this.work.remove(item.group);
    item.group.traverse((o) => o.geometry && o.geometry.dispose());
    item.labelEl.remove();
    this.viewer.requestRender();
    this.onChange(this.items, null);
  }

  clear() { for (const m of [...this.items]) this.remove(m.id); this.cancel(); }

  stop() { this.cancel(); this.kind = null; this.viewer.container.classList.remove('measuring'); }

  placeLabels() {
    const place = (el, anchor) => {
      if (!anchor) { el.style.display = 'none'; return; }
      const s = this.viewer.project(anchor);
      el.style.display = s.visible ? '' : 'none';
      el.style.transform = 'translate(' + Math.round(s.x + 8) + 'px,' + Math.round(s.y - 22) + 'px)';
    };
    for (const m of this.items) place(m.labelEl, m.anchor);
    if (this.previewLabel.style.display !== 'none') place(this.previewLabel, this.previewLabel.anchor);
  }
}
