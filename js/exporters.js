// Sestavení obsahu exportovaných souborů (čisté funkce, bez DOM). Stahování souborů řeší app.js.

/** Buňka CSV: uvozovky při potřebě a ochrana proti vzorcům v Excelu (=, +, -, @ na začátku textu). */
export function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+([.,]\d+)?$/.test(text)) text = "'" + text;
  return /[";\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

/** CSV se středníkem a BOM (Excel v češtině jej otevře správně). */
export function toCsv(headers, rows) {
  const lines = [headers.map(csvCell).join(';')];
  for (const row of rows) lines.push(row.map(csvCell).join(';'));
  return '\ufeff' + lines.join('\r\n') + '\r\n';
}

export function number(value, digits = 4) {
  return typeof value === 'number' && Number.isFinite(value) ? String(Math.round(value * 10 ** digits) / 10 ** digits).replace('.', ',') : '';
}

/**
 * Wavefront OBJ z kusů geometrie {name, positions, indices, start, count}; pozice se převedou funkcí convert (z pohledu Y nahoru na IFC, Z nahoru), metry.
 * Indexy se přečíslují, takže každý prvek má vlastní skupinu (g) a soubor je samostatný.
 */
export function toObj(pieces, title = 'BIMař IFC prohlížečka', convert = (p) => p) {
  const lines = ['# ' + title, '# jednotky: metry, osa Z nahoru'];
  let offset = 1;
  for (const piece of pieces) {
    const used = new Map();
    const order = [];
    for (let i = piece.start; i < piece.start + piece.count; i++) {
      const index = piece.indices[i];
      if (!used.has(index)) { used.set(index, offset + order.length); order.push(index); }
    }
    lines.push('g ' + String(piece.name || 'prvek').replace(/\s+/g, '_'));
    for (const index of order) {
      const o = index * 3;
      const p = convert([piece.positions[o], piece.positions[o + 1], piece.positions[o + 2]]);
      lines.push('v ' + p[0].toFixed(5) + ' ' + p[1].toFixed(5) + ' ' + p[2].toFixed(5));
    }
    for (let i = piece.start; i < piece.start + piece.count; i += 3) {
      lines.push('f ' + used.get(piece.indices[i]) + ' ' + used.get(piece.indices[i + 1]) + ' ' + used.get(piece.indices[i + 2]));
    }
    offset += order.length;
  }
  return lines.join('\n') + '\n';
}

export const ELEMENT_HEADERS = ['ID (Express)', 'GlobalId', 'Třída IFC', 'Třída', 'Název', 'Model', 'Podlaží', 'Objem z geometrie (m³)', 'Povrch z geometrie (m²)', 'Šířka X (m)', 'Hloubka Y (m)', 'Výška Z (m)'];

/** Řádky tabulky prvků; rozměry jsou rozměry ohraničujícího kvádru v osách IFC. */
export function elementRows(elements, classLabel) {
  return elements.map((e) => [e.expressId === undefined ? e.id : e.expressId, e.globalId, e.type, classLabel(e.type), e.name, e.modelName || '', e.level, number(e.volume), number(e.area),
    number(e.size[0]), number(e.size[1]), number(e.size[2])]);
}

export const MEASURE_HEADERS = ['Č.', 'Druh', 'Hodnota', 'Jednotka', 'Body v souřadnicích IFC (X; Y; Z v metrech)'];

export function measureRows(measures) {
  return measures.map((m, i) => [i + 1, m.label, number(m.value, 4), m.unit, m.points.map((p) => '(' + p.map((c) => c.toFixed(4).replace('.', ',')).join('; ') + ')').join(' ')]);
}
