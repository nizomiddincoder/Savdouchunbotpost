/* Davomat QR kodi uchun bitta A4 sahifali PDF (vektor QR, qo'shimcha kutubxonasiz).
   Faqat Helvetica (lotin harflari) ishlatiladi. */
const QRCode = require('qrcode');

// Helvetica AFM kengliklari (1000 birlik / em). Noma'lum belgi = 556.
const W_REG = { ' ': 278, '.': 278, ',': 278, ':': 278, '-': 333, "'": 191, '(': 333, ')': 333, '/': 278, '@': 1015, '_': 556, '!': 278, '?': 556,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500,
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611 };
const W_BOLD = { ' ': 278, '.': 278, ',': 278, ':': 333, '-': 333, "'": 238, '(': 333, ')': 333, '/': 278, '@': 975, '_': 556, '!': 333, '?': 611,
  a: 556, b: 611, c: 556, d: 611, e: 556, f: 333, g: 611, h: 611, i: 278, j: 278, k: 556, l: 278, m: 889, n: 611, o: 611, p: 611, q: 611, r: 389, s: 556, t: 333, u: 611, v: 556, w: 778, x: 556, y: 556, z: 500,
  A: 722, B: 722, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 556, K: 722, L: 611, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611 };

const ascii = s => String(s == null ? '' : s)
  .replace(/[\u2018\u2019\u02BB\u02BC\u2032`]/g, "'").replace(/[\u201C\u201D]/g, '"')
  .replace(/[^\x20-\x7E]/g, '?');
const esc = s => ascii(s).replace(/([\\()])/g, '\\$1');
const width = (s, size, bold) => [...ascii(s)].reduce((a, ch) => a + ((bold ? W_BOLD : W_REG)[ch] || 556), 0) * size / 1000;

function hex(c) { return [1, 3, 5].map(i => (parseInt(c.slice(i, i + 2), 16) / 255).toFixed(3)).join(' '); }

async function buildQrPdf({ title, subtitle, shop, url, botName, color, steps }) {
  const PW = 595, PH = 842;
  const o = [];
  const text = (s, x, y, size, bold, rgb) => o.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb || '0.1 0.1 0.1'} rg ${x.toFixed(2)} ${y.toFixed(2)} Td (${esc(s)}) Tj ET`);
  const center = (s, y, size, bold, rgb) => text(s, (PW - width(s, size, bold)) / 2, y, size, bold, rgb);
  const col = hex(color);

  // Do'kon nomi
  center(shop || 'Savdo', 790, 16, true, '0.35 0.35 0.35');
  // Rangli lenta
  o.push(`${col} rg 40 650 515 120 re f`);
  center(title, 705, 58, true, '1 1 1');
  center(subtitle, 668, 20, false, '1 1 1');

  // QR (vektor)
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size, quiet = 2, cell = 340 / (n + quiet * 2);
  const qx = (PW - 340) / 2, qy = 270;
  o.push(`${col} RG 4 w ${qx - 22} ${qy - 22} ${340 + 44} ${340 + 44} re S`);
  o.push('1 1 1 rg ' + `${qx - 20} ${qy - 20} ${340 + 40} ${340 + 40} re f`);
  o.push('0 0 0 rg');
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!qr.modules.get(r, c)) { c++; continue; }
      let e = c; while (e < n && qr.modules.get(r, e)) e++;
      const x = qx + (quiet + c) * cell, y = qy + 340 - (quiet + r + 1) * cell;
      o.push(`${x.toFixed(2)} ${y.toFixed(2)} ${((e - c) * cell + 0.15).toFixed(2)} ${(cell + 0.15).toFixed(2)} re f`);
      c = e;
    }
  }

  // Qo'llanma
  steps.forEach((s, i) => center((i + 1) + '. ' + s, 215 - i * 24, 15, false, '0.15 0.15 0.15'));
  if (botName) center('Bot: @' + botName, 120, 18, true, hex(color).replace(/ /g, ' '));
  center('Faqat o\'zingiz uchun skanerlang', 85, 11, false, '0.5 0.5 0.5');

  const stream = o.join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>`,
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
  ];
  let pdf = '%PDF-1.4\n';
  const offs = [];
  objs.forEach((b, i) => { offs.push(Buffer.byteLength(pdf, 'latin1')); pdf += `${i + 1} 0 obj\n${b}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(x => String(x).padStart(10, '0') + ' 00000 n \n').join('');
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

module.exports = { buildQrPdf };
