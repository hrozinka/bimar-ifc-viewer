// Čisté výpočty prohlížečky (bez three.js a bez DOM), aby je šlo zkoušet v Node. Souřadnice jsou v metrech, osa Y nahoru.

export function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
export function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function length(a) { return Math.hypot(a[0], a[1], a[2]); }

export function distance(a, b) { return length(sub(a, b)); }

export function polylineLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1], points[i]);
  return total;
}

/** Plocha rovinného mnohoúhelníku v prostoru (Newellova metoda); body nemusí být přesně v jedné rovině. */
export function polygonArea(points) {
  if (points.length < 3) return 0;
  let sum = [0, 0, 0];
  for (let i = 0; i < points.length; i++) {
    const c = cross(points[i], points[(i + 1) % points.length]);
    sum = [sum[0] + c[0], sum[1] + c[1], sum[2] + c[2]];
  }
  return length(sum) / 2;
}

/** Úhel ve vrcholu b mezi polopřímkami k bodům a a c, ve stupních. */
export function angleDeg(a, b, c) {
  const u = sub(a, b), v = sub(c, b);
  const lu = length(u), lv = length(v);
  if (lu === 0 || lv === 0) return 0;
  return Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (lu * lv)))) * 180 / Math.PI;
}

/** Nejbližší bod na úsečce ab k bodu p. */
export function closestOnSegment(p, a, b) {
  const ab = sub(b, a), t0 = dot(sub(p, a), ab), len2 = dot(ab, ab);
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, t0 / len2));
  return [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
}

/**
 * Plocha povrchu a objem tělesa z trojúhelníků indices[start .. start+count) (count je počet indexů).
 * Objem je součet orientovaných čtyřstěnů; má smysl jen u uzavřených těles se správnou orientací ploch.
 */
export function meshMetrics(positions, indices, start, count) {
  let area = 0, volume = 0;
  for (let i = start; i < start + count; i += 3) {
    const a = vertex(positions, indices[i]), b = vertex(positions, indices[i + 1]), c = vertex(positions, indices[i + 2]);
    area += length(cross(sub(b, a), sub(c, a))) / 2;
    volume += dot(a, cross(b, c)) / 6;
  }
  return { area, volume: Math.abs(volume) };
}

export function vertex(positions, index) {
  const o = index * 3;
  return [positions[o], positions[o + 1], positions[o + 2]];
}

/** Třída hrany Y-up (three.js) <-> Z-up (IFC): (x, y, z) IFC se v prohlížečce kreslí jako (x, z, -y). */
export function ifcToView(p) { return [p[0], p[2], -p[1]]; }
export function viewToIfc(p) { return [p[0], -p[2], p[1]]; }

/** Délka čitelně: do 1 m v centimetrech, jinak v metrech; desetinná čárka. */
export function formatLength(meters) {
  const v = Math.abs(meters);
  const text = v < 1 ? (meters * 100).toFixed(1) + ' cm' : meters.toFixed(3) + ' m';
  return text.replace('.', ',');
}
export function formatArea(squareMeters) { return squareMeters.toFixed(3).replace('.', ',') + ' m²'; }
export function formatVolume(cubicMeters) { return cubicMeters.toFixed(3).replace('.', ',') + ' m³'; }
export function formatAngle(deg) { return deg.toFixed(1).replace('.', ',') + ' °'; }
