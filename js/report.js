// Zpráva o kolizích jako jeden samostatný soubor HTML (jde otevřít, poslat e-mailem i vytisknout do PDF). Čisté funkce.
import { xml as esc } from './bcf.js';

/** rows: [{code, type, status, comment, levels, a:{cls,name,model,guid}, b:{...}, distanceMm, depthMm, position:[x,y,z], image}] */
export function reportHtml({ title, date, settings, rows }) {
  const count = (key) => {
    const map = new Map();
    for (const r of rows) { const k = key(r); map.set(k, (map.get(k) || 0) + 1); }
    return [...map].sort((a, b) => b[1] - a[1]);
  };
  const table = (head, data) => '<table class="small"><tr><th>' + esc(head) + '</th><th>Počet</th></tr>' + data.map(([k, n]) => '<tr><td>' + esc(k) + '</td><td>' + n + '</td></tr>').join('') + '</table>';
  const element = (e) => '<strong>' + esc(e.cls) + '</strong> ' + esc(e.name) + '<div class="muted">' + esc(e.model) + ' · ' + esc(e.guid) + '</div>';
  const body = rows.map((r) => '<tr><td><strong>' + esc(r.code) + '</strong><div class="muted">' + esc(r.status) + '</div></td>'
    + '<td>' + (r.image ? '<img src="' + esc(r.image) + '" alt="Pohled na kolizi ' + esc(r.code) + '">' : '') + '</td>'
    + '<td>' + element(r.a) + '<hr>' + element(r.b) + '</td>'
    + '<td>' + esc(r.type === 'mezera' ? 'Mezera ' + r.distanceMm + ' mm' : 'Průnik' + (r.depthMm ? ' cca ' + r.depthMm + ' mm' : '')) + '<div class="muted">' + esc(r.levels) + '</div>'
    + '<div class="muted">X ' + r.position[0].toFixed(2) + ', Y ' + r.position[1].toFixed(2) + ', Z ' + r.position[2].toFixed(2) + ' m</div></td>'
    + '<td>' + esc(r.comment) + '</td></tr>').join('\n');
  return '<!DOCTYPE html>\n<html lang="cs"><head><meta charset="utf-8"><title>' + esc(title) + '</title>\n<style>'
    + 'body{font:13px/1.5 "Segoe UI",system-ui,sans-serif;color:#1a1714;margin:24px}h1{font-size:22px;margin:0}h2{font-size:15px;margin:20px 0 6px}'
    + '.muted{color:#6f685f;font-size:11px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ddd6cc;padding:6px 8px;vertical-align:top;text-align:left}'
    + 'th{background:#f4f1ed}img{width:240px;display:block}hr{border:0;border-top:1px solid #ddd6cc;margin:6px 0}table.small{width:auto;min-width:320px}'
    + '.cols{display:flex;gap:24px;flex-wrap:wrap}tr{page-break-inside:avoid}</style></head><body>\n'
    + '<h1>' + esc(title) + '</h1><div class="muted">' + esc(date) + ' · BIMař IFC prohlížeč</div>\n'
    + '<h2>Co se porovnávalo</h2><p>' + settings.map((s) => esc(s)).join('<br>') + '</p>\n'
    + '<h2>Souhrn: ' + rows.length + ' kolizí</h2><div class="cols">' + table('Dvojice tříd', count((r) => r.a.cls + ' × ' + r.b.cls)) + table('Podlaží', count((r) => r.levels || '(bez podlaží)'))
    + table('Stav', count((r) => r.status)) + '</div>\n'
    + '<h2>Seznam</h2><table><tr><th>Č.</th><th>Pohled</th><th>Prvky (A / B)</th><th>Druh a místo</th><th>Poznámka</th></tr>\n' + body + '\n</table></body></html>\n';
}
