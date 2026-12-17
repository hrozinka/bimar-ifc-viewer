// Vykreslování (three.js): dávky trojúhelníků podle barvy, výběr, skrývání, izolace, řezy, kamera, snímek.
// Model zůstává v paměti stránky; nic se nikam neposílá.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';

const HIGHLIGHT = 0xffd24a;
const VIEW_DIRECTIONS = { top: [0, 1, 0.0001], front: [0, 0.0001, 1], back: [0, 0.0001, -1], left: [-1, 0.0001, 0], right: [1, 0.0001, 0], iso: [1, 0.8, 1] };

export class Viewer {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.localClippingEnabled = true;                 // planes are set per material, so the measurement overlay is never clipped
    container.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x101215);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x6d727c, 1.35));
    this.sun = new THREE.DirectionalLight(0xffffff, 1.6);
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
    this.perspective = new THREE.PerspectiveCamera(50, 1, 0.05, 5000);
    this.orthographic = new THREE.OrthographicCamera(-10, 10, 10, -10, -5000, 5000);
    this.camera = this.perspective;
    this.perspective.position.set(12, 9, 12);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false;
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('change', () => this.requestRender());
    this.modelGroup = new THREE.Group();
    this.highlightGroup = new THREE.Group();
    this.overlayGroup = new THREE.Group();            // measurements (added by measure.js)
    this.clashGroup = new THREE.Group();
    this.scene.add(this.modelGroup, this.highlightGroup, this.clashGroup, this.overlayGroup);
    this.models = [];                 // loaded models: {index, name, data, visible, opacity, tint, batches, bounds}
    this.modelByIndex = new Map();
    this.batches = [];                // batches of all models
    this.elements = [];               // elements of all models (pick works on this list)
    this.elementById = new Map();
    this.hidden = new Set();
    this.classVisible = new Map();
    this.isolated = null;
    this.selected = new Set();
    this.planes = { x: null, y: null, z: null };
    this.xray = 0;
    this.colorMap = null;
    this.renderCallbacks = [];
    this.needsRender = true;
    this.size = new THREE.Vector2(1, 1);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.loop = () => {
      if (this.needsRender) {
        this.needsRender = false;
        this.sun.position.copy(this.camera.position).add(new THREE.Vector3(3, 6, 2));
        this.sun.target.position.copy(this.controls.target);
        this.renderer.render(this.scene, this.camera);
        for (const cb of this.renderCallbacks) cb();
      }
      requestAnimationFrame(this.loop);
    };
    requestAnimationFrame(this.loop);
  }

  requestRender() { this.needsRender = true; }

  resize() {
    const w = Math.max(1, this.container.clientWidth), h = Math.max(1, this.container.clientHeight);
    this.size.set(w, h);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px';
    this.renderer.domElement.style.height = h + 'px';
    this.perspective.aspect = w / h;
    this.perspective.updateProjectionMatrix();
    this.updateOrtho();
    this.requestRender();
  }

  updateOrtho() {
    const distance = Math.max(0.1, this.camera.position.distanceTo(this.controls.target));
    const half = distance * Math.tan(THREE.MathUtils.degToRad(this.perspective.fov / 2));
    const aspect = this.size.x / this.size.y;
    if (this.camera === this.orthographic) return;
    this.orthographic.left = -half * aspect; this.orthographic.right = half * aspect;
    this.orthographic.top = half; this.orthographic.bottom = -half;
    this.orthographic.updateProjectionMatrix();
  }

  // ---- models ------------------------------------------------------------------------------------------------------
  get hasModel() { return this.models.length > 0; }

  /** Přidá model k ostatním; data jsou výstup loader.js doplněný o index modelu a globální id prvků. */
  addModel(data, name) {
    const entry = { index: data.index, name, data, visible: true, opacity: 1, tint: null, batches: [], bounds: new THREE.Box3(new THREE.Vector3(...data.bounds.min), new THREE.Vector3(...data.bounds.max)) };
    data.batches.forEach((b) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(b.positions, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(b.normals, 3));
      geometry.setIndex(new THREE.BufferAttribute(b.indices, 1));
      const baseColor = new THREE.Color(b.color[0], b.color[1], b.color[2]);
      const material = new THREE.MeshLambertMaterial({ color: baseColor.clone(), side: THREE.DoubleSide, transparent: b.opacity < 0.999, opacity: b.opacity, clippingPlanes: [] });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      this.modelGroup.add(mesh);
      // Seen through a cut the inside faces show as an orange fill, so cut walls and slabs read as solid in plans and sections.
      const inside = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0xee7f22, side: THREE.BackSide, clippingPlanes: [] }));
      inside.frustumCulled = false;
      inside.visible = false;
      this.modelGroup.add(inside);
      const batch = { mesh, inside, geometry, material, baseColor, positions: b.positions, indices: b.indices, baseOpacity: b.opacity, ranges: [], full: geometry.index, model: entry };
      entry.batches.push(batch);
      this.batches.push(batch);
    });
    for (const e of data.elements) {
      e.box = new THREE.Box3(new THREE.Vector3(...e.min), new THREE.Vector3(...e.max));
      e.modelIndex = entry.index;
      e.ranges = e.ranges.map(([bi, start, count]) => { entry.batches[bi].ranges.push({ id: e.id, start, count }); return [entry.batches[bi], start, count]; });
      this.elementById.set(e.id, e);
      this.elements.push(e);
      const key = entry.index + ':' + e.type;
      if (!this.classVisible.has(key)) this.classVisible.set(key, !e.hiddenByDefault);
    }
    this.models.push(entry);
    this.modelByIndex.set(entry.index, entry);
    this.applyModelMaterials(entry);
    this.updateBounds();
    this.applyVisibility();
    return entry;
  }

  removeModel(index) {
    const entry = this.modelByIndex.get(index);
    if (!entry) return;
    for (const b of entry.batches) { b.geometry.dispose(); b.material.dispose(); b.inside.material.dispose(); this.modelGroup.remove(b.mesh, b.inside); }
    this.batches = this.batches.filter((b) => b.model !== entry);
    for (const e of entry.data.elements) { this.elementById.delete(e.id); this.hidden.delete(e.id); this.selected.delete(e.id); if (this.isolated) this.isolated.delete(e.id); if (this.colorMap) this.colorMap.delete(e.id); }
    for (const key of [...this.classVisible.keys()]) if (key.startsWith(index + ':')) this.classVisible.delete(key);
    this.elements = this.elements.filter((e) => e.modelIndex !== index);
    this.models = this.models.filter((m) => m !== entry);
    this.modelByIndex.delete(index);
    this.clearClash();
    this.rebuildHighlight();
    this.updateBounds();
    this.applyVisibility();
  }

  clearModels() { for (const m of [...this.models]) this.removeModel(m.index); this.classVisible.clear(); this.hidden.clear(); this.isolated = null; }

  setModelVisible(index, on) { const m = this.modelByIndex.get(index); if (!m) return; m.visible = on; this.deselectHidden(); this.updateBounds(); this.applyVisibility(); }
  setModelOpacity(index, value) { const m = this.modelByIndex.get(index); if (!m) return; m.opacity = value; this.applyModelMaterials(m); }
  /** Barva celého modelu (číslo 0xRRGGBB) nebo null pro původní barvy z IFC. */
  setModelTint(index, hex) { const m = this.modelByIndex.get(index); if (!m) return; m.tint = hex; this.applyModelMaterials(m); }

  applyModelMaterials(entry) {
    const planes = this.activePlanes();
    for (const b of entry.batches) {
      const painted = this.paintBatch(b);
      b.material.vertexColors = painted;
      if (painted) b.material.color.setHex(0xffffff);
      else if (entry.tint === null) b.material.color.copy(b.baseColor);
      else b.material.color.setHex(entry.tint);
      const opacity = b.baseOpacity * entry.opacity * (1 - 0.85 * this.xray);
      b.material.opacity = opacity;
      b.material.transparent = opacity < 0.999;
      b.material.depthWrite = opacity >= 0.999;
      b.material.needsUpdate = true;
      b.inside.visible = planes.length > 0 && opacity >= 0.999;
    }
    this.requestRender();
  }

  updateBounds() {
    const box = new THREE.Box3();
    for (const m of this.models) if (m.visible) box.union(m.bounds);
    this.bounds = box;
  }

  isVisible(id) {
    const e = this.elementById.get(id);
    if (!e || this.hidden.has(id) || !this.classVisible.get(e.modelIndex + ':' + e.type) || !this.modelByIndex.get(e.modelIndex).visible) return false;
    return !this.isolated || this.isolated.has(id);
  }

  /** Index buffers se přestaví tak, aby obsahovaly jen viditelné prvky. */
  applyVisibility() {
    let allVisible = true;
    for (const b of this.batches) {
      let total = 0;
      for (const r of b.ranges) if (this.isVisible(r.id)) total += r.count; else allVisible = false;
      if (total === b.indices.length) { b.geometry.setIndex(b.full); continue; }
      const out = new Uint32Array(total);
      let offset = 0;
      for (const r of b.ranges) if (this.isVisible(r.id)) { out.set(b.indices.subarray(r.start, r.start + r.count), offset); offset += r.count; }
      b.geometry.setIndex(new THREE.BufferAttribute(out, 1));
    }
    this.requestRender();
    return allVisible;
  }

  visibleElements() { return this.elements.filter((e) => this.isVisible(e.id)); }

  hide(ids) { for (const id of ids) this.hidden.add(id); this.deselectHidden(); this.applyVisibility(); }
  isolate(ids) { this.isolated = new Set(ids); this.deselectHidden(); this.applyVisibility(); }
  showAll() { this.hidden.clear(); this.isolated = null; for (const [key] of this.classVisible) this.classVisible.set(key, !this.defaultHidden(key.split(':')[1])); for (const m of this.models) m.visible = true; this.updateBounds(); this.applyVisibility(); }
  defaultHidden(type) { return type === 'IFCSPACE' || type === 'IFCOPENINGELEMENT'; }
  /** Třída zapnutá/vypnutá v jednom modelu, nebo (bez čísla modelu) ve všech. */
  setClassVisible(type, on, modelIndex) {
    const indices = modelIndex === undefined ? this.models.map((m) => m.index) : [modelIndex];
    for (const i of indices) if (this.classVisible.has(i + ':' + type)) this.classVisible.set(i + ':' + type, on);
    this.deselectHidden();
    this.applyVisibility();
  }
  /** true = zapnutá všude, false = vypnutá všude, null = někde ano a někde ne. */
  classState(type) {
    const values = this.models.filter((m) => this.classVisible.has(m.index + ':' + type)).map((m) => this.classVisible.get(m.index + ':' + type));
    return values.every(Boolean) ? true : values.some(Boolean) ? null : false;
  }
  setAllClasses(on, modelIndex) {
    for (const [key] of this.classVisible) if (modelIndex === undefined || key.startsWith(modelIndex + ':')) this.classVisible.set(key, on);
    this.deselectHidden();
    this.applyVisibility();
  }

  /** Obarvení jednotlivých prvků (mapa id → 0xRRGGBB); null vrátí barvy modelu. Prvky mimo mapu zešednou. */
  setElementColors(map) {
    this.colorMap = map && map.size ? map : null;
    for (const m of this.models) this.applyModelMaterials(m);
  }

  paintBatch(batch) {
    if (!this.colorMap) return false;
    let attribute = batch.geometry.getAttribute('color');
    if (!attribute) { attribute = new THREE.BufferAttribute(new Float32Array(batch.positions.length), 3); batch.geometry.setAttribute('color', attribute); }
    const colors = attribute.array;
    const tmp = new THREE.Color();
    for (const r of batch.ranges) {
      const hex = this.colorMap.get(r.id);
      tmp.setHex(hex === undefined ? 0x6b6f76 : hex);
      for (let i = r.start; i < r.start + r.count; i++) { const o = batch.indices[i] * 3; colors[o] = tmp.r; colors[o + 1] = tmp.g; colors[o + 2] = tmp.b; }
    }
    attribute.needsUpdate = true;
    return true;
  }
  setElementsVisible(ids, on) { for (const id of ids) on ? this.hidden.delete(id) : this.hidden.add(id); this.deselectHidden(); this.applyVisibility(); }

  deselectHidden() {
    let changed = false;
    for (const id of [...this.selected]) if (!this.isVisible(id)) { this.selected.delete(id); changed = true; }
    if (changed) this.rebuildHighlight();
  }

  setXray(value) {
    this.xray = value;
    for (const m of this.models) this.applyModelMaterials(m);
  }

  // ---- selection ---------------------------------------------------------------------------------------------------
  setSelection(ids) { this.selected = new Set(ids); this.rebuildHighlight(); }
  toggleSelection(id) { if (this.selected.has(id)) this.selected.delete(id); else this.selected.add(id); this.rebuildHighlight(); }

  clearHighlight() {
    for (const m of this.highlightGroup.children) m.geometry.dispose();
    this.highlightGroup.clear();
  }

  rebuildHighlight() {
    this.clearHighlight();
    const material = new THREE.MeshBasicMaterial({ color: HIGHLIGHT, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthTest: true,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, clippingPlanes: this.activePlanes() });
    let budget = 3000;
    for (const id of this.selected) {
      const e = this.elementById.get(id);
      if (!e || budget-- <= 0) continue;
      for (const [b, start, count] of e.ranges) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', b.geometry.getAttribute('position'));
        g.setIndex(new THREE.BufferAttribute(b.indices.subarray(start, start + count), 1));
        const mesh = new THREE.Mesh(g, material);
        mesh.frustumCulled = false;
        this.highlightGroup.add(mesh);
      }
    }
    this.requestRender();
  }

  selectionBox() {
    const box = new THREE.Box3();
    for (const id of this.selected) { const e = this.elementById.get(id); if (e) box.union(e.box); }
    return box.isEmpty() ? null : box;
  }

  // ---- picking -----------------------------------------------------------------------------------------------------
  rayFromPointer(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, this.camera);
    return raycaster.ray;
  }

  /** Nejbližší zásah viditelného prvku: {id, point, distance, triangle:[a,b,c]} nebo null. Prvky se předtřídí podle obalového kvádru. */
  pick(clientX, clientY) {
    if (!this.models.length) return null;
    const ray = this.rayFromPointer(clientX, clientY);
    const candidates = [];
    const tmp = new THREE.Vector3();
    for (const e of this.elements) {
      if (!this.isVisible(e.id)) continue;
      const hit = ray.intersectBox(e.box, tmp);
      if (hit) candidates.push([ray.origin.distanceTo(hit), e]);
    }
    candidates.sort((x, y) => x[0] - y[0]);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), target = new THREE.Vector3();
    const planes = this.activePlanes();
    let best = null;
    for (const [entry, e] of candidates) {
      if (best && entry > best.distance) break;
      for (const [batch, start, count] of e.ranges) {
        const p = batch.positions, ix = batch.indices;
        for (let i = start; i < start + count; i += 3) {
          a.fromArray(p, ix[i] * 3); b.fromArray(p, ix[i + 1] * 3); c.fromArray(p, ix[i + 2] * 3);
          if (!ray.intersectTriangle(a, b, c, false, target)) continue;
          const d = ray.origin.distanceTo(target);
          if (best && d >= best.distance) continue;
          if (planes.some((pl) => pl.distanceToPoint(target) < 0)) continue;
          best = { id: e.id, distance: d, point: target.clone(), triangle: [a.clone(), b.clone(), c.clone()] };
        }
      }
    }
    return best;
  }

  project(point) {
    const v = point.clone().project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: (v.x + 1) / 2 * rect.width, y: (1 - v.y) / 2 * rect.height, visible: v.z > -1 && v.z < 1 };
  }

  // ---- camera ------------------------------------------------------------------------------------------------------
  fit(box) {
    box = box || this.bounds;
    if (!box || box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(0.5, box.getSize(new THREE.Vector3()).length() / 2);
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    if (!isFinite(direction.x)) direction.set(1, 0.8, 1).normalize();
    this.placeCamera(center, direction, radius);
  }

  /** Přiblíží kameru na kvádr daný rohy min a max (pole [x, y, z]), nejméně na okolí 1 m. */
  fitBox(min, max) {
    const box = new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max));
    box.expandByScalar(0.6);
    this.fit(box);
  }

  placeCamera(center, direction, radius) {
    const distance = radius / Math.sin(THREE.MathUtils.degToRad(this.perspective.fov / 2)) * 1.05;
    this.controls.target.copy(center);
    this.perspective.position.copy(center).addScaledVector(direction.clone().normalize(), distance);
    this.perspective.near = Math.max(0.01, distance / 2000);
    this.perspective.far = distance * 40;
    this.perspective.updateProjectionMatrix();
    this.orthographic.position.copy(this.perspective.position);
    const half = radius * 1.05;
    const aspect = this.size.x / this.size.y;
    this.orthographic.left = -half * Math.max(1, aspect); this.orthographic.right = half * Math.max(1, aspect);
    this.orthographic.top = half * Math.max(1, 1 / aspect); this.orthographic.bottom = -half * Math.max(1, 1 / aspect);
    this.orthographic.zoom = 1;
    this.orthographic.near = -distance * 20; this.orthographic.far = distance * 40;
    this.orthographic.updateProjectionMatrix();
    this.controls.update();
    this.requestRender();
  }

  setView(name) {
    if (!this.bounds || this.bounds.isEmpty()) return;
    const box = this.bounds;
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(0.5, box.getSize(new THREE.Vector3()).length() / 2);
    this.placeCamera(center, new THREE.Vector3(...VIEW_DIRECTIONS[name]), radius);
  }

  setProjection(kind) {
    const target = kind === 'ortho' ? this.orthographic : this.perspective;
    if (target === this.camera) return;
    const distance = Math.max(0.1, this.camera.position.distanceTo(this.controls.target));
    target.position.copy(this.camera.position);
    target.quaternion.copy(this.camera.quaternion);
    if (kind === 'ortho') {
      const half = distance * Math.tan(THREE.MathUtils.degToRad(this.perspective.fov / 2));
      const aspect = this.size.x / this.size.y;
      this.orthographic.left = -half * aspect; this.orthographic.right = half * aspect;
      this.orthographic.top = half; this.orthographic.bottom = -half;
      this.orthographic.zoom = 1;
      this.orthographic.near = -distance * 20; this.orthographic.far = distance * 40;
      this.orthographic.updateProjectionMatrix();
    }
    this.camera = target;
    this.controls.object = target;
    this.controls.update();
    this.requestRender();
  }

  // ---- sections ----------------------------------------------------------------------------------------------------
  /** Řez rovinou kolmou na osu (x, y = výška, z v osách pohledu); zůstane strana, kam míří normála. */
  setSection(axis, enabled, offset = 0, flip = false) {
    if (!enabled) this.planes[axis] = null;
    else {
      const sign = flip ? -1 : 1;
      const normal = new THREE.Vector3(axis === 'x' ? sign : 0, axis === 'y' ? sign : 0, axis === 'z' ? sign : 0);
      this.planes[axis] = new THREE.Plane(normal, -sign * offset);
    }
    const planes = this.activePlanes();
    for (const b of this.batches) {
      b.material.clippingPlanes = planes;
      b.material.side = planes.length ? THREE.FrontSide : THREE.DoubleSide;     // the inside is drawn by the cut fill
      b.material.needsUpdate = true;
      b.inside.material.clippingPlanes = planes;
    }
    for (const m of this.models) this.applyModelMaterials(m);
    this.rebuildHighlight();
  }

  activePlanes() { return Object.values(this.planes).filter(Boolean); }

  // ---- clashes -----------------------------------------------------------------------------------------------------
  /** Kolizní prvky se vykreslí červeně přes model; pairIds jsou prvky právě vybrané dvojice (výraznější). */
  setClash(ids, pairIds = []) {
    this.clearClash();
    const loud = new Set(pairIds);
    const soft = new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.55, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, clippingPlanes: this.activePlanes() });
    const strong = new THREE.MeshBasicMaterial({ color: 0xff0033, transparent: true, opacity: 0.95, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, clippingPlanes: this.activePlanes() });
    for (const id of ids) {
      const e = this.elementById.get(id);
      if (!e || !this.isVisible(id)) continue;
      for (const [b, start, count] of e.ranges) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', b.geometry.getAttribute('position'));
        g.setIndex(new THREE.BufferAttribute(b.indices.subarray(start, start + count), 1));
        const mesh = new THREE.Mesh(g, loud.has(id) ? strong : soft);
        mesh.frustumCulled = false;
        this.clashGroup.add(mesh);
      }
    }
    this.requestRender();
  }

  clearClash() {
    for (const m of this.clashGroup.children) m.geometry.dispose();
    this.clashGroup.clear();
    this.requestRender();
  }

  /** Obrázek jedné kolize: kamera zešikma na místo, prvek A červeně, B zeleně, okolní model zprůhledněný. Stav pohledu se poté vrátí. */
  snapshotPair(min, max, idA, idB, width = 640) {
    const saved = { position: this.camera.position.clone(), target: this.controls.target.clone(), camera: this.camera, xray: this.xray, color: this.colorMap, clash: [...this.clashGroup.children] };
    this.clashGroup.clear();
    this.highlightGroup.visible = false;            // the yellow selection must not cover the two colours
    this.xray = 0.55;
    for (const m of this.models) this.applyModelMaterials(m);
    const materials = [new THREE.MeshBasicMaterial({ color: 0xff3030, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.85 }),
                       new THREE.MeshBasicMaterial({ color: 0x30c030, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.6 })];
    [idA, idB].forEach((id, i) => {
      const e = this.elementById.get(id);
      if (!e) return;
      for (const [b, start, count] of e.ranges) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', b.geometry.getAttribute('position'));
        g.setIndex(new THREE.BufferAttribute(b.indices.subarray(start, start + count), 1));
        const mesh = new THREE.Mesh(g, materials[i]);
        mesh.frustumCulled = false;
        mesh.renderOrder = 500 + i;
        this.clashGroup.add(mesh);
      }
    });
    this.setProjection('persp');
    const box = new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)).expandByScalar(0.6);
    this.placeCamera(box.getCenter(new THREE.Vector3()), new THREE.Vector3(1, 0.8, 1), Math.max(1, box.getSize(new THREE.Vector3()).length() / 2));
    this.renderer.render(this.scene, this.camera);
    const source = this.renderer.domElement;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.round((width * source.height) / source.width);
    canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    for (const m of this.clashGroup.children) m.geometry.dispose();
    this.clashGroup.clear();
    for (const m of saved.clash) this.clashGroup.add(m);
    this.highlightGroup.visible = true;
    this.xray = saved.xray;
    for (const m of this.models) this.applyModelMaterials(m);
    this.camera = saved.camera;
    this.controls.object = saved.camera;
    this.camera.position.copy(saved.position);
    this.controls.target.copy(saved.target);
    this.controls.update();
    this.requestRender();
    return dataUrl;
  }

  // ---- output ------------------------------------------------------------------------------------------------------
  screenshot() {
    this.renderer.render(this.scene, this.camera);
    return new Promise((resolve) => this.renderer.domElement.toBlob(resolve, 'image/png'));
  }

  dispose() { this.resizeObserver.disconnect(); this.renderer.dispose(); }
}
