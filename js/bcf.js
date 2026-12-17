// Export kolizí do BCF 2.1 (BIM Collaboration Format): otevřou ho Revit (přes doplněk), Navisworks, Solibri, BIMcollab a další.
// Čisté funkce: vrací seznam souborů archivu. Souřadnice pro pohled jsou v metrech v soustavě IFC (Z nahoru).

export const STATUS_BCF = { 'Nová': 'Open', 'K řešení': 'In Progress', 'Vyřešeno': 'Closed', 'Ignorovat': 'Closed' };

export function xml(text) {
  return String(text === undefined || text === null ? '' : text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function guid(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const b = random(16);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
}

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const vec = (name, v) => '<' + name + '><X>' + v[0].toFixed(4) + '</X><Y>' + v[1].toFixed(4) + '</Y><Z>' + v[2].toFixed(4) + '</Z></' + name + '>';

export function versionXml() {
  return HEAD + '<Version VersionId="2.1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n  <DetailedVersion>2.1</DetailedVersion>\n</Version>\n';
}

/** topic: {guid, viewpointGuid, commentGuid, index, title, description, status, date, author, comment, snapshot, guidA, guidB, camera:{position,direction,up}} */
export function markupXml(topic) {
  const out = [HEAD, '<Markup>\n', '  <Topic Guid="' + topic.guid + '" TopicType="Clash" TopicStatus="' + (STATUS_BCF[topic.status] || 'Open') + '">\n',
    '    <Title>' + xml(topic.title) + '</Title>\n', '    <Index>' + topic.index + '</Index>\n', '    <CreationDate>' + topic.date + '</CreationDate>\n',
    '    <CreationAuthor>' + xml(topic.author) + '</CreationAuthor>\n', '    <Description>' + xml(topic.description) + '</Description>\n', '  </Topic>\n'];
  if (topic.comment) {
    out.push('  <Comment Guid="' + topic.commentGuid + '">\n    <Date>' + topic.date + '</Date>\n    <Author>' + xml(topic.author) + '</Author>\n    <Comment>' + xml(topic.comment) + '</Comment>\n'
      + '    <Viewpoint Guid="' + topic.viewpointGuid + '"/>\n  </Comment>\n');
  }
  out.push('  <Viewpoints Guid="' + topic.viewpointGuid + '">\n    <Viewpoint>viewpoint.bcfv</Viewpoint>\n' + (topic.snapshot ? '    <Snapshot>snapshot.png</Snapshot>\n' : '') + '  </Viewpoints>\n</Markup>\n');
  return out.join('');
}

export function viewpointXml(topic) {
  const component = (g) => '<Component IfcGuid="' + xml(g) + '"/>';
  const both = [topic.guidA, topic.guidB].filter(Boolean);
  return HEAD + '<VisualizationInfo Guid="' + topic.viewpointGuid + '">\n  <Components>\n'
    + '    <Selection>' + both.map(component).join('') + '</Selection>\n'
    + '    <Visibility DefaultVisibility="true"/>\n'
    + '    <Coloring>' + (topic.guidA ? '<Color Color="FF3030">' + component(topic.guidA) + '</Color>' : '') + (topic.guidB ? '<Color Color="30C030">' + component(topic.guidB) + '</Color>' : '') + '</Coloring>\n'
    + '  </Components>\n  <PerspectiveCamera>\n    ' + vec('CameraViewPoint', topic.camera.position) + '\n    ' + vec('CameraDirection', topic.camera.direction) + '\n    '
    + vec('CameraUpVector', topic.camera.up) + '\n    <FieldOfView>60</FieldOfView>\n  </PerspectiveCamera>\n</VisualizationInfo>\n';
}

/** Soubory archivu .bcfzip; topic.snapshot jsou bajty PNG nebo null. */
export function bcfFiles(topics) {
  const files = [{ name: 'bcf.version', data: versionXml() }];
  for (const t of topics) {
    files.push({ name: t.guid + '/markup.bcf', data: markupXml(t) });
    files.push({ name: t.guid + '/viewpoint.bcfv', data: viewpointXml(t) });
    if (t.snapshot) files.push({ name: t.guid + '/snapshot.png', data: t.snapshot });
  }
  return files;
}

/** Kamera pro pohled na kvádr kolize (souřadnice pohledu: Y nahoru) zešikma shora: {position, direction, up} v IFC soustavě. */
export function cameraFor(min, max, origin, viewToIfc) {
  const centre = [0, 1, 2].map((i) => (min[i] + max[i]) / 2 + (origin ? origin[i] : 0));
  const radius = Math.max(1, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2 + 0.6);
  let dir = [1, 0.8, 1];
  const len = Math.hypot(...dir);
  dir = dir.map((v) => v / len);
  const distance = radius / Math.sin((30 * Math.PI) / 180);
  const position = centre.map((v, i) => v + dir[i] * distance);
  const dotUp = dir[1];
  let up = [-dir[0] * dotUp, 1 - dir[1] * dotUp, -dir[2] * dotUp];
  const upLen = Math.hypot(...up);
  up = up.map((v) => v / upLen);
  return { position: viewToIfc(position), direction: viewToIfc(dir.map((v) => -v)), up: viewToIfc(up) };
}
