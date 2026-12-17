// Hledání kolizí mezi prvky modelů (čisté funkce bez DOM a bez three.js, zkouší se v Node).
// Postup: hrubé třídění podle obalových kvádrů, potom přesná zkouška průniku trojúhelníků. Souřadnice v metrech.
import { sub, cross, dot } from './geometry.js';

const EPS = 1e-10;

function sideOf(d) { return Math.abs(d) < EPS ? 0 : d; }

/** Průnik dvou trojúhelníků v prostoru (Möllerova zkouška přes průsečnici rovin; rovnoběžné roviny zvlášť). */
export function trianglesIntersect(a0, a1, a2, b0, b1, b2) {
  const n2 = cross(sub(b1, b0), sub(b2, b0));
  const d2 = -dot(n2, b0);
  const da0 = sideOf(dot(n2, a0) + d2), da1 = sideOf(dot(n2, a1) + d2), da2 = sideOf(dot(n2, a2) + d2);
  if (da0 * da1 > 0 && da0 * da2 > 0) return false;
  const n1 = cross(sub(a1, a0), sub(a2, a0));
  const d1 = -dot(n1, a0);
  const db0 = sideOf(dot(n1, b0) + d1), db1 = sideOf(dot(n1, b1) + d1), db2 = sideOf(dot(n1, b2) + d1);
  if (db0 * db1 > 0 && db0 * db2 > 0) return false;
  const dir = cross(n1, n2);
  const ax = Math.abs(dir[0]), ay = Math.abs(dir[1]), az = Math.abs(dir[2]);
  if (ax + ay + az < 1e-14) return coplanarIntersect(n1, a0, a1, a2, b0, b1, b2);
  const k = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
  const ia = interval([a0[k], a1[k], a2[k]], da0, da1, da2);
  const ib = interval([b0[k], b1[k], b2[k]], db0, db1, db2);
  if (!ia || !ib) return coplanarIntersect(n1, a0, a1, a2, b0, b1, b2);
  const [a, b] = ia[0] <= ia[1] ? ia : [ia[1], ia[0]];
  const [c, d] = ib[0] <= ib[1] ? ib : [ib[1], ib[0]];
  return !(b < c || d < a);
}

/** Interval, který trojúhelník vyplní na průsečnici rovin; v je souřadnice vrcholů promítnutá na průsečnici, d jsou jejich vzdálenosti od druhé roviny. */
function interval(v, d0, d1, d2) {
  const ds = [d0, d1, d2];
  const d = (i) => ds[i];
  const cut = (i, j, k) => [v[i] + (v[j] - v[i]) * d(i) / (d(i) - d(j)), v[i] + (v[k] - v[i]) * d(i) / (d(i) - d(k))];
  if (d0 * d1 > 0) return cut(2, 0, 1);
  if (d0 * d2 > 0) return cut(1, 0, 2);
  if (d1 * d2 > 0 || d0 !== 0) return cut(0, 1, 2);
  if (d1 !== 0) return cut(1, 0, 2);
  if (d2 !== 0) return cut(2, 0, 1);
  return null;                                                         // all three on the plane: coplanar
}

function coplanarIntersect(n, a0, a1, a2, b0, b1, b2) {
  const drop = Math.abs(n[0]) >= Math.abs(n[1]) && Math.abs(n[0]) >= Math.abs(n[2]) ? 0 : Math.abs(n[1]) >= Math.abs(n[2]) ? 1 : 2;
  const keep = [0, 1, 2].filter((i) => i !== drop);
  const P = (v) => [v[keep[0]], v[keep[1]]];
  const A = [P(a0), P(a1), P(a2)], B = [P(b0), P(b1), P(b2)];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (segmentsCross(A[i], A[(i + 1) % 3], B[j], B[(j + 1) % 3])) return true;
  return pointInTriangle(A[0], B) || pointInTriangle(B[0], A);
}

function orient(p, q, r) { return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); }

function segmentsCross(p1, p2, p3, p4) {
  const d1 = orient(p3, p4, p1), d2 = orient(p3, p4, p2), d3 = orient(p1, p2, p3), d4 = orient(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function pointInTriangle(p, t) {
  const s1 = orient(t[0], t[1], p), s2 = orient(t[1], t[2], p), s3 = orient(t[2], t[0], p);
  return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
}

/** Překryv dvou obalových kvádrů {min, max}; vrací null, když se nepřekrývají. */
export function overlapBox(a, b) {
  const min = [Math.max(a.min[0], b.min[0]), Math.max(a.min[1], b.min[1]), Math.max(a.min[2], b.min[2])];
  const max = [Math.min(a.max[0], b.max[0]), Math.min(a.max[1], b.max[1]), Math.min(a.max[2], b.max[2])];
  return max[0] < min[0] || max[1] < min[1] || max[2] < min[2] ? null : { min, max };
}

/** Trojúhelníky prvku, jejichž obalový kvádr zasahuje do boxu: pole [x0,y0,z0, x1,y1,z1, x2,y2,z2]. */
export function trianglesInBox(pieces, box) {
  const out = [];
  for (const piece of pieces) {
    const p = piece.positions, ix = piece.indices;
    for (let i = piece.start; i < piece.start + piece.count; i += 3) {
      const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3;
      let ok = true;
      for (let k = 0; k < 3 && ok; k++) {
        const lo = Math.min(p[a + k], p[b + k], p[c + k]), hi = Math.max(p[a + k], p[b + k], p[c + k]);
        if (hi < box.min[k] || lo > box.max[k]) ok = false;
      }
      if (ok) out.push([p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2], 0]);
    }
  }
  return out;
}

function triBox(t) {
  return [Math.min(t[0], t[3], t[6]), Math.min(t[1], t[4], t[7]), Math.min(t[2], t[5], t[8]),
          Math.max(t[0], t[3], t[6]), Math.max(t[1], t[4], t[7]), Math.max(t[2], t[5], t[8])];
}

/** Přesná zkouška dvou prvků v překryvu jejich kvádrů. Vrací {point, pairs} nebo null. budget omezuje počet zkoušených dvojic. */
export function elementsIntersect(a, b, box, budget = 3e6) {
  const ta = trianglesInBox(a.pieces, box), tb = trianglesInBox(b.pieces, box);
  const boxesB = tb.map(triBox);
  let tested = 0;
  for (const t of ta) {
    const ba = triBox(t);
    for (let j = 0; j < tb.length; j++) {
      const bb = boxesB[j];
      if (ba[3] < bb[0] || bb[3] < ba[0] || ba[4] < bb[1] || bb[4] < ba[1] || ba[5] < bb[2] || bb[5] < ba[2]) continue;
      if (++tested > budget) return { incomplete: true, point: null };
      const u = tb[j];
      if (trianglesIntersect([t[0], t[1], t[2]], [t[3], t[4], t[5]], [t[6], t[7], t[8]], [u[0], u[1], u[2]], [u[3], u[4], u[5]], [u[6], u[7], u[8]])) {
        const lo = [Math.max(ba[0], bb[0]), Math.max(ba[1], bb[1]), Math.max(ba[2], bb[2])], hi = [Math.min(ba[3], bb[3]), Math.min(ba[4], bb[4]), Math.min(ba[5], bb[5])];
        return { point: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], incomplete: false };
      }
    }
  }
  // No surfaces meet: one solid can still lie completely inside the other (a pipe in a block). A vertex of each in the other decides.
  const va = firstVertex(a.pieces), vb = firstVertex(b.pieces);
  if (va && insideSolid(b.pieces, va, box)) return { point: va, incomplete: false };
  if (vb && insideSolid(a.pieces, vb, box)) return { point: vb, incomplete: false };
  return null;
}

function firstVertex(pieces) {
  for (const piece of pieces) if (piece.count >= 3) { const o = piece.indices[piece.start] * 3; return [piece.positions[o], piece.positions[o + 1], piece.positions[o + 2]]; }
  return null;
}

/** Bod uvnitř uzavřeného tělesa: paprsek vede z bodu a počítá se, kolikrát protne povrch (lichý počet = uvnitř). */
export function insideSolid(pieces, p, box) {
  const dir = [1, 0.000123, 0.000271];
  let hits = 0;
  for (const piece of pieces) {
    const pos = piece.positions, ix = piece.indices;
    for (let i = piece.start; i < piece.start + piece.count; i += 3) {
      const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3;
      const v0 = [pos[a], pos[a + 1], pos[a + 2]], v1 = [pos[b], pos[b + 1], pos[b + 2]], v2 = [pos[c], pos[c + 1], pos[c + 2]];
      const e1 = sub(v1, v0), e2 = sub(v2, v0), h = cross(dir, e2), det = dot(e1, h);
      if (Math.abs(det) < 1e-14) continue;
      const f = 1 / det, s = sub(p, v0), u = f * dot(s, h);
      if (u < 0 || u > 1) continue;
      const q = cross(s, e1), v = f * dot(dir, q);
      if (v < 0 || u + v > 1) continue;
      if (f * dot(e2, q) > 1e-9) hits++;
    }
  }
  return hits % 2 === 1;
}

// ---- smallest distance of two solids (for the "too close" check) ---------------------------------------------------------
const len2 = (v) => dot(v, v);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Nejbližší body dvou úseček, vrací [čtverec vzdálenosti, bod na první, bod na druhé]. */
function segmentSegment(p1, q1, p2, q2) {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = len2(d1), e = len2(d2), f = dot(d2, r);
  let s = 0, t = 0;
  if (a <= EPS && e > EPS) t = clamp01(f / e);
  else if (a > EPS) {
    const c = dot(d1, r);
    if (e <= EPS) s = clamp01(-c / a);
    else {
      const b = dot(d1, d2), denom = a * e - b * b;
      s = denom > EPS ? clamp01((b * f - c * e) / denom) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); } else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  const x = [p1[0] + d1[0] * s, p1[1] + d1[1] * s, p1[2] + d1[2] * s], y = [p2[0] + d2[0] * t, p2[1] + d2[1] * t, p2[2] + d2[2] * t];
  return [len2(sub(x, y)), x, y];
}

/** Nejbližší bod trojúhelníku k bodu p (rozdělení roviny na oblasti vrcholů, hran a plochy). */
function closestOnTriangle(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return [a[0] + ab[0] * v, a[1] + ab[1] * v, a[2] + ab[2] * v]; }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return [a[0] + ac[0] * w, a[1] + ac[1] * w, a[2] + ac[2] * w]; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return [b[0] + (c[0] - b[0]) * w, b[1] + (c[1] - b[1]) * w, b[2] + (c[2] - b[2]) * w]; }
  const denom = 1 / (va + vb + vc), v = vb * denom, w = vc * denom;
  return [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w];
}

/** Nejmenší vzdálenost dvou neprotínajících se trojúhelníků: [vzdálenost², bod na A, bod na B]. */
export function triangleDistance(a0, a1, a2, b0, b1, b2) {
  const A = [a0, a1, a2], B = [b0, b1, b2];
  let best = [Infinity, null, null];
  for (const p of A) { const q = closestOnTriangle(p, b0, b1, b2); const d = len2(sub(p, q)); if (d < best[0]) best = [d, p, q]; }
  for (const q of B) { const p = closestOnTriangle(q, a0, a1, a2); const d = len2(sub(p, q)); if (d < best[0]) best = [d, p, q]; }
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const s = segmentSegment(A[i], A[(i + 1) % 3], B[j], B[(j + 1) % 3]); if (s[0] < best[0]) best = s; }
  return best;
}

/** Nejmenší mezera dvou prvků, které se neprotínají, pokud je menší než limit; jinak null. */
export function elementsGap(a, b, limit, budget = 1.5e6) {
  const grow = (box) => ({ min: box.min.map((v) => v - limit), max: box.max.map((v) => v + limit) });
  const ta = trianglesInBox(a.pieces, grow(b.box)), tb = trianglesInBox(b.pieces, grow(a.box));
  const boxesB = tb.map(triBox);
  let best = [limit * limit, null, null], tested = 0;
  for (const t of ta) {
    const ba = triBox(t);
    for (let j = 0; j < tb.length; j++) {
      const bb = boxesB[j];
      const dx = Math.max(0, bb[0] - ba[3], ba[0] - bb[3]), dy = Math.max(0, bb[1] - ba[4], ba[1] - bb[4]), dz = Math.max(0, bb[2] - ba[5], ba[2] - bb[5]);
      if (dx * dx + dy * dy + dz * dz >= best[0]) continue;
      if (++tested > budget) return { incomplete: true };
      const u = tb[j];
      const r = triangleDistance([t[0], t[1], t[2]], [t[3], t[4], t[5]], [t[6], t[7], t[8]], [u[0], u[1], u[2]], [u[3], u[4], u[5]], [u[6], u[7], u[8]]);
      if (r[0] < best[0]) best = r;
    }
  }
  return best[1] ? { distance: Math.sqrt(best[0]), point: [(best[1][0] + best[2][0]) / 2, (best[1][1] + best[2][1]) / 2, (best[1][2] + best[2][2]) / 2] } : null;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Kolize mezi prvky množiny A a množiny B (prvek = {id, box:{min,max}, pieces:[{positions, indices, start, count}]}).
 * Volby: tolerance (m) — nejmenší hloubka překryvu obalů, menší se nehlásí; clearance (m) — když > 0, hlásí se i dvojice bližší než tato mezera;
 * exclude — množina klíčů pairKey(a, b) dvojic, které k sobě patří a nezkoušejí se; onProgress(0..1) a isCancelled().
 * Výsledek: {clashes: [{a, b, type: 'průnik'|'mezera', distance, depth, point, box}], incomplete, candidates, cancelled}.
 */
export function pairKey(a, b) { return a < b ? a + ':' + b : b + ':' + a; }

export async function findClashes(setA, setB, { tolerance = 0.005, clearance = 0, exclude = null, onProgress = () => {}, isCancelled = () => false } = {}) {
  const sortedB = [...setB].sort((x, y) => x.box.min[0] - y.box.min[0]);
  const seen = new Set();
  const clashes = [];
  let incomplete = 0, candidates = 0, last = Date.now();
  for (let i = 0; i < setA.length; i++) {
    const a = setA[i];
    for (const b of sortedB) {
      if (b.box.min[0] > a.box.max[0] + clearance) break;
      if (b.box.max[0] < a.box.min[0] - clearance || a.id === b.id) continue;
      const key = pairKey(a.id, b.id);
      if (seen.has(key) || (exclude && exclude.has(key))) continue;
      const box = overlapBox(a.box, b.box);
      const depth = box ? Math.min(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) : -1;
      const near = clearance > 0 && overlapBox({ min: a.box.min.map((v) => v - clearance), max: a.box.max.map((v) => v + clearance) }, b.box);
      const hard = box && depth >= tolerance;
      if (!hard && !near) continue;
      candidates++;
      seen.add(key);
      if (box) {
        const hit = elementsIntersect(a, b, box);
        if (hit && hit.incomplete) { incomplete++; continue; }
        if (hit) { if (hard) clashes.push({ a: a.id, b: b.id, type: 'průnik', distance: 0, depth, point: hit.point, box }); continue; }
      }
      if (near) {
        const gap = elementsGap(a, b, clearance);
        if (gap && gap.incomplete) { incomplete++; continue; }
        if (gap) {
          const half = clearance / 2, at = gap.point;
          clashes.push({ a: a.id, b: b.id, type: 'mezera', distance: gap.distance, depth: 0, point: at, box: { min: at.map((v) => v - half), max: at.map((v) => v + half) } });
        }
      }
    }
    if (Date.now() - last > 30) {
      last = Date.now();
      onProgress((i + 1) / setA.length);
      await tick();
      if (isCancelled()) return { clashes, incomplete, candidates, cancelled: true };
    }
  }
  onProgress(1);
  return { clashes, incomplete, candidates, cancelled: false };
}
