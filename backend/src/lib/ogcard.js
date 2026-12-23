// ogcard.js — draws the 1200x630 "link preview" pictures (WhatsApp, Facebook, X, LinkedIn…).
//
// One card design: brand purple, a big readable headline, orange accents and either real product photos or an icon.
// Used by scripts/make-og-images.js (the fixed pages: login, shop, about…) and by the server for category pages (/shop/phones),
// which are drawn on demand from your live catalogue and cached, so a new category gets its own card without any work.
// Text is measured with the real fonts, so headlines are as large as they can be and never overflow.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { Resvg } = require('@resvg/resvg-js');
const opentype = require('opentype.js');

const ROOT = path.join(__dirname, '..', '..', '..');          // project root (the folder with index.html)
const FONT_DIR = path.join(__dirname, '..', '..', 'assets', 'fonts');
const ICONS = require('../../assets/og-icons.json');
const W = 1200, H = 630;
const BRAND = { purple: '#291262', deep: '#1c0a4a', light: '#3b1c88', orange: '#fc8b23', peach: '#ffb066', lav: '#d8cff5' };

// ── Fonts (used for drawing AND for measuring, so text always fits) ─────────────────────────
const FONT_FILES = { WTD800: 'bricolage-grotesque-800.ttf', WTD700: 'bricolage-grotesque-700.ttf', WTB500: 'public-sans-500.ttf', WTB600: 'public-sans-600.ttf', WTB700: 'public-sans-700.ttf' };
const fonts = {};
for (const [k, f] of Object.entries(FONT_FILES)) { const b = fs.readFileSync(path.join(FONT_DIR, f)); fonts[k] = opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); }
const textW = (t, size, face) => fonts[face].getAdvanceWidth(String(t), size);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ── Pictures ────────────────────────────────────────────────────────────────────────────────
const logoPng = 'data:image/png;base64,' + fs.readFileSync(path.join(ROOT, 'IMAGES', 'logo-white.png')).toString('base64');
async function loadPhoto(src) {                    // product photo → { uri, clean } (clean = studio shot on a light background)
  let buf;
  if (/^https?:/i.test(src)) {
    const r = await fetch(src, { signal: AbortSignal.timeout(6000) }); if (!r.ok) throw new Error('HTTP ' + r.status);
    buf = Buffer.from(await r.arrayBuffer());
  } else {
    const f = path.join(ROOT, String(src).replace(/^\/+/, '')), pub = path.join(ROOT, 'public') + path.sep;
    if (!f.startsWith(pub)) throw new Error('not a public file');
    buf = fs.readFileSync(f);
  }
  const small = await sharp(buf).rotate().resize(24, 24, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  let sum = 0, min = 255, n = 0;
  for (let i = 0; i < 24; i++) for (const [x, y] of [[i, 0], [i, 23], [0, i], [23, i]]) { const k = (y * 24 + x) * 3, l = (small[k] + small[k + 1] + small[k + 2]) / 3; sum += l; n++; if (l < min) min = l; }
  const jpg = await sharp(buf).rotate().resize(560, 560, { fit: 'inside', background: '#ffffff' }).flatten({ background: '#ffffff' }).jpeg({ quality: 84 }).toBuffer();
  return { uri: 'data:image/jpeg;base64,' + jpg.toString('base64'), clean: sum / n > 236 && min > 200 };
}
const icon = (name) => { const d = ICONS[name]; if (!d) throw new Error('unknown icon ' + name); return d; };
function iconAt(name, cx, cy, size, fill) {        // an icon centred on (cx, cy), `size` px tall
  const i = icon(name), s = size / i.h;
  return `<g transform="translate(${cx - (i.w * s) / 2} ${cy - size / 2}) scale(${s})"><path d="${i.d}" fill="${fill}"/></g>`;
}

// ── Pieces of the card ──────────────────────────────────────────────────────────────────────
const LEFT = 64, COL_W = 590;
function headline(lines) {                         // as large as will fit the left column (never smaller than 56px)
  let size = 84;
  while (size > 56 && Math.max(...lines.map((l) => textW(l, size, 'WTD800'))) > COL_W) size -= 2;
  return { size, svg: lines.map((l, i) => `<text x="${LEFT}" y="${0}" data-i="${i}" font-family="WTD800" font-size="${size}" fill="#fff">${esc(l)}</text>`) };
}
function chips(items, y) {
  let size = 23, pad = 22;
  const width = (t, s) => 12 + 12 + textW(t, s, 'WTB600') + pad * 2 - 6;
  while (size > 18 && items.reduce((a, t) => a + width(t, size) + 12, -12) > COL_W + 10) size -= 1;
  let x = LEFT, out = '';
  for (const t of items) {
    const w = width(t, size);
    out += `<rect x="${x}" y="${y}" width="${w}" height="48" rx="24" fill="#fff" fill-opacity=".1" stroke="#fff" stroke-opacity=".2"/><circle cx="${x + pad - 2}" cy="${y + 24}" r="6" fill="${BRAND.orange}"/>` +
           `<text x="${x + pad + 12}" y="${y + 24 + size * 0.35}" font-family="WTB600" font-size="${size}" fill="#fff">${esc(t)}</text>`;
    x += w + 12;
  }
  return out;
}
const tile = (p, cx, cy, w, h, a) => `<g transform="translate(${cx} ${cy}) rotate(${a})" filter="url(#shadow)"><rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="34" fill="#fff"/>` +
  `<clipPath id="c${Math.abs(cx * 7 + cy * 13 | 0)}"><rect x="${-w / 2 + 12}" y="${-h / 2 + 12}" width="${w - 24}" height="${h - 24}" rx="24"/></clipPath>` +
  `<image href="${p.uri}" x="${-w / 2 + 12}" y="${-h / 2 + 12}" width="${w - 24}" height="${h - 24}" preserveAspectRatio="xMidYMid meet" clip-path="url(#c${Math.abs(cx * 7 + cy * 13 | 0)})"/></g>`;

function collage(photos) {                         // one big product + two more, all fully visible
  const [a, b, c] = photos;
  let s = '';
  if (c) s += tile(c, 1062, 428, 204, 204, -5);
  if (b) s += tile(b, 1060, 178, 204, 204, 6);
  s += tile(a, 850, 322, 296, 372, -3);
  s += `<g transform="translate(726 188) rotate(-12)"><circle r="62" fill="${BRAND.orange}" filter="url(#shadow)"/><text y="-6" text-anchor="middle" font-family="WTD800" font-size="27" fill="${BRAND.deep}">100%</text><text y="22" text-anchor="middle" font-family="WTB700" font-size="17" fill="${BRAND.deep}" letter-spacing="1.2">GENUINE</text></g>`;
  return s;
}
function iconArt(name, sats = []) {                // a big icon in a glowing circle with two smaller ones orbiting it
  const cx = 920, cy = 318;
  let s = `<circle cx="${cx}" cy="${cy}" r="226" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="2" stroke-dasharray="3 12" stroke-linecap="round"/>` +
    `<circle cx="${cx}" cy="${cy}" r="168" fill="url(#orange)" filter="url(#shadow)"/>` + iconAt(name, cx, cy, 150, '#fff');
  const pos = [[1090, 176], [770, 470], [1086, 470]];
  sats.slice(0, 3).forEach((n, i) => { const [x, y] = pos[i]; s += `<circle cx="${x}" cy="${y}" r="54" fill="#fff" filter="url(#shadow)"/>` + iconAt(n, x, y, 52, BRAND.purple); });
  return s;
}

function cardSvg(c, visual) {
  const hl = headline(c.headline);
  const lineH = Math.round(hl.size * 1.04), subLines = c.sub, subSize = 31;
  const kickerW = textW(c.kicker, 19, 'WTB700') + 40 + c.kicker.length * 1.6;
  // vertical rhythm: logo / kicker / headline / sub / chips
  const kickerY = 182, headTop = kickerY + 40 + 18, firstBase = headTop + hl.size * 0.82;
  const heads = hl.svg.map((t, i) => t.replace('y="0"', `y="${Math.round(firstBase + i * lineH)}"`)).join('');
  const subTop = Math.round(firstBase + (c.headline.length - 1) * lineH + 58);
  const subs = subLines.map((l, i) => `<text x="${LEFT}" y="${subTop + i * 42}" font-family="WTB600" font-size="${subSize}" fill="${BRAND.lav}">${esc(l)}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${BRAND.light}"/><stop offset=".55" stop-color="${BRAND.purple}"/><stop offset="1" stop-color="${BRAND.deep}"/></linearGradient>
  <radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${BRAND.orange}" stop-opacity=".5"/><stop offset="1" stop-color="${BRAND.orange}" stop-opacity="0"/></radialGradient>
  <linearGradient id="orange" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffa43f"/><stop offset="1" stop-color="#f26f0e"/></linearGradient>
  <filter id="shadow" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="16" stdDeviation="16" flood-color="#0a0330" flood-opacity=".5"/></filter>
</defs>
<rect width="${W}" height="${H}" fill="url(#bg)"/>
<circle cx="930" cy="330" r="330" fill="url(#glow)" opacity=".55"/>
<g fill="none" stroke="#fff" stroke-opacity=".07" stroke-width="2"><circle cx="1040" cy="600" r="250"/><circle cx="1040" cy="600" r="390"/><circle cx="1040" cy="600" r="530"/></g>
<image href="${logoPng}" x="${LEFT - 8}" y="22" width="${Math.round(138 * 2000 / 1647)}" height="138"/>
<text x="${LEFT + COL_W}" y="100" text-anchor="end" font-family="WTB700" font-size="27" fill="${BRAND.peach}">willstech.store</text>
<rect x="${LEFT}" y="${kickerY}" width="${kickerW}" height="40" rx="20" fill="${BRAND.orange}"/>
<text x="${LEFT + kickerW / 2}" y="${kickerY + 27}" text-anchor="middle" font-family="WTB700" font-size="19" letter-spacing="1.6" fill="${BRAND.deep}">${esc(c.kicker)}</text>
${heads}
${subs}
${chips(c.chips, 536)}
${visual}
</svg>`;
}

// Draws one card and returns it as a JPEG (Buffer).
async function renderJpeg(card, visual) {
  const svg = cardSvg(card, visual);
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: W }, font: { fontFiles: Object.values(FONT_FILES).map((f) => path.join(FONT_DIR, f)), loadSystemFonts: false, defaultFontFamily: 'WTB600' } }).render().asPng();
  return sharp(png).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
}

// The card for a shop category such as "Phones": built from the best clean photos in that category.
async function categoryCard({ label, count, photoSources }) {
  const clean = [];
  // the same photo is never shown twice
  for (const src of [...new Set(photoSources)]) { if (clean.length >= 3) break; try { const p = await loadPhoto(src); if (p.clean) clean.push(p); } catch (e) { /* photo missing: skip it */ } }
  const card = { kicker: 'SHOP BY CATEGORY', headline: [label, 'in Uganda'], sub: [`${count} authentic ${count === 1 ? 'product' : 'products'}, delivered`, 'across Uganda.'], chips: ['Pay on delivery', 'Genuine stock'] };
  return renderJpeg(card, clean.length >= 2 ? collage(clean) : iconArt('tag', ['mobile-screen', 'headphones', 'bag-shopping']));
}

module.exports = { renderJpeg, categoryCard, collage, iconArt, loadPhoto, BRAND, W, H };
