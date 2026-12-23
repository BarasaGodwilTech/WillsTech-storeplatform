// catalog.js — the public product catalogue, built ONCE per change and shared by every visitor.
//
// Before this file existed, every page view asked the database for every product (descriptions, specs and all) and
// rebuilt the same JSON/HTML again. Now:
//   • one query builds a "bundle" (the whole active catalogue + the ready-to-send JSON, already gzip/brotli compressed);
//   • every request is answered from memory, or with an empty "304 Not Modified" when the visitor's copy is current;
//   • the bundle is rebuilt only when something actually changed (a cheap check every few seconds, plus an instant
//     rebuild when an admin saves a product or an order changes stock).
//
// Memory: about 1–2 KB per product, so 20,000 products ≈ 30 MB. Beyond that, move listing to a search engine.
const zlib = require('zlib');
const crypto = require('crypto');
const { promisify } = require('util');
const { pool } = require('../db');
const { createCache } = require('./cache');
const catalogSettings = require('./catalogSettings');

const gzip = promisify(zlib.gzip);
const brotli = promisify(zlib.brotliCompress);

const CHECK_MS = Number(process.env.CATALOG_CHECK_MS) || 5000;        // how often we ask "did anything change?"
const HARD_TTL_MS = Number(process.env.CATALOG_HARD_TTL_MS) || 600000; // safety net: rebuild at least this often even if nothing looks changed
const LIST_MAX = Math.max(100, Number(process.env.CATALOG_LIST_MAX) || 3000);   // most products sent in the browser copy
const LIST_DESC_CHARS = 240;

// ── Row → what the browser gets ─────────────────────────────────────────────
const cut = (s, n) => {
  const t = String(s || '');
  if (t.length <= n) return t;
  return t.slice(0, n).replace(/\s+\S*$/, '') + '…';
};

function toClient(row, opts = {}) {
  const { slim = false, admin = false } = opts;
  const p = {
    id: Number(row.id), name: row.name, sku: row.sku, brand: row.brand || '', category: row.category,
    description: slim ? cut(row.description, LIST_DESC_CHARS) : row.description,
    shortDescription: row.short_description || '',
    price: Number(row.price), originalPrice: row.original_price !== null && row.original_price !== undefined ? Number(row.original_price) : null,
    images: (row.images || []).slice(0, slim ? 8 : 12), videos: row.videos || [], stock: row.stock, leadTime: row.lead_time || '',
    leadMinDays: row.lead_min_days === null || row.lead_min_days === undefined ? null : Number(row.lead_min_days),
    leadMaxDays: row.lead_max_days === null || row.lead_max_days === undefined ? null : Number(row.lead_max_days),
    rating: row.rating !== null && row.rating !== undefined ? Number(row.rating) : 0, reviewCount: row.review_count || 0,
    badges: row.badges || [], features: slim ? (row.features || []).slice(0, 6) : (row.features || []),
    featured: row.featured, status: row.status, paymentRule: row.payment_rule === 'instant' ? 'instant' : 'delivery', dateAdded: row.date_added, dateUpdated: row.date_updated,
  };
  if (!slim) p.specifications = row.specifications || {};
  if (admin) { p.stockQty = row.stock_qty === null || row.stock_qty === undefined ? null : Number(row.stock_qty); p.legacySku = row.legacy_sku || ''; }
  return p;
}

// Same rule the storefront uses to name a product's brand (js/products.js), so server and browser always agree.
const BRAND_MAP = { jbl: 'JBL', dji: 'DJI', kz: 'KZ', galaxy: 'Samsung', iphone: 'Apple', ipad: 'Apple', macbook: 'Apple', airpods: 'Apple' };
function brandOf(p) {
  const w = String((p && p.name) || '').trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, '');
  return BRAND_MAP[w] || (w ? w.charAt(0).toUpperCase() + w.slice(1) : '');
}
const slug = (v) => String(v || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const discountPct = (p) => (p.originalPrice && Number(p.originalPrice) > Number(p.price) ? Math.round((1 - Number(p.price) / Number(p.originalPrice)) * 100) : 0);

// ── Building the bundle ─────────────────────────────────────────────────────
const ROW_SQL = `SELECT id, name, sku, brand, category, left(description, 600) AS description, short_description, price, original_price,
                        images, videos, stock, lead_time, lead_min_days, lead_max_days, rating, review_count, badges, features, featured, status, payment_rule, date_added, date_updated
                   FROM products WHERE status = 'active' ORDER BY date_added DESC, id DESC`;
const STAMP_SQL = `SELECT count(*)::int AS n, coalesce(max(date_updated), 'epoch'::timestamptz) AS u,
                          coalesce(sum(review_count), 0)::bigint AS r, coalesce(sum((rating * 100)::int), 0)::bigint AS s
                     FROM products WHERE status = 'active'`;

let bundle = null;       // the current catalogue
let checkedAt = 0;       // when we last asked the database whether it changed
let building = null;     // a build in progress (shared by everyone who asks meanwhile)
let forceNext = false;   // set by invalidate(): rebuild without comparing stamps

async function build(stamp, newDays) {
  const { rows } = await pool.query(ROW_SQL);
  const items = rows.map((r) => toClient(r, { slim: true }));
  // The copy sent to browsers: featured / best sellers / in-stock first if it has to be cut to LIST_MAX.
  let list = items;
  const truncated = items.length > LIST_MAX;
  if (truncated) {
    const rank = (p) => (p.featured ? 4 : 0) + ((p.badges || []).includes('bestseller') ? 2 : 0) + (p.stock !== 'out-of-stock' ? 1 : 0);
    list = [...items].sort((a, b) => rank(b) - rank(a)).slice(0, LIST_MAX);
  }
  const payload = { version: '', total: items.length, truncated, slim: true, newDays, products: list };
  const hash = crypto.createHash('sha1').update(JSON.stringify(list) + '|' + newDays).digest('hex');
  payload.version = `${hash.slice(0, 10)}-${items.length}`;
  const json = JSON.stringify(payload);
  const buf = Buffer.from(json);
  const [gz, br] = await Promise.all([gzip(buf, { level: 6 }), brotli(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } })]);

  // Lower-cased search text, category slug and brand for every product, worked out once (not on every search).
  const meta = items.map((p) => ({ hay: `${p.name} ${p.category} ${p.sku || ''} ${p.description || ''}`.toLowerCase(), name: p.name.toLowerCase(), cat: slug(p.category), brand: brandOf(p), disc: discountPct(p) }));
  const cats = new Map(), brands = new Map();
  items.forEach((p) => {
    if (p.category) cats.set(p.category, (cats.get(p.category) || 0) + 1);
    const b = brandOf(p); if (b) brands.set(b, (brands.get(b) || 0) + 1);
  });
  const facets = {
    categories: [...cats.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    brands: [...brands.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
  // Product order the search engines prefer: featured first, then most recently updated.
  const seoRows = [...rows].sort((a, b) => (Number(b.featured) - Number(a.featured)) || (new Date(b.date_updated) - new Date(a.date_updated)));
  return {
    stamp, newDays, builtAt: Date.now(), rows, seoRows, items, meta, facets, version: payload.version, total: items.length, truncated,
    list: { json: buf, gzip: gz, br, etag: `"${hash.slice(0, 20)}"`, bytes: buf.length },
    html: new Map(),   // rendered HTML fragments for this exact catalogue (see seo.js), dropped with the bundle
  };
}

// The current catalogue. Cheap: usually returns straight from memory.
async function get() {
  const now = Date.now();
  if (bundle && !forceNext && now - checkedAt < CHECK_MS && now - bundle.builtAt < HARD_TTL_MS) return bundle;
  if (building) return building;
  building = (async () => {
    try {
      const [{ rows }, settings] = await Promise.all([pool.query(STAMP_SQL), catalogSettings.get()]);
      const s = rows[0];
      const stamp = `${s.n}|${new Date(s.u).getTime()}|${s.r}|${s.s}|${settings.newDays}`;
      checkedAt = Date.now();
      const stale = !bundle || forceNext || stamp !== bundle.stamp || Date.now() - bundle.builtAt >= HARD_TTL_MS;
      if (stale) { forceNext = false; bundle = await build(stamp, settings.newDays); }
      return bundle;
    } catch (e) {
      if (bundle) { checkedAt = Date.now(); return bundle; }   // database hiccup: keep serving the last good catalogue
      throw e;
    } finally { building = null; }
  })();
  return building;
}

// One product's full row (description, specs...) for product pages. Cached briefly and shared by everyone who asks.
const detailCache = createCache({ ttlMs: 15000, max: 2000 });
const isId = (v) => /^\d{1,18}$/.test(String(v));
async function getProductRow(id) {
  if (!isId(id)) return null;
  return detailCache.get(String(id), async () => {
    const { rows } = await pool.query('SELECT * FROM products WHERE id = $1::bigint', [String(id)]);
    return rows[0] || null;
  });
}

// Call after anything that changes a product (admin save, stock change, new review). The next visitor gets a fresh build.
function invalidate() { forceNext = true; detailCache.clear(); }

// ── Sending the list (ETag + pre-compressed) ────────────────────────────────
async function sendList(req, res) {
  const b = await get();
  res.set({
    'ETag': b.list.etag, 'X-Catalog-Version': b.version, 'Vary': 'Accept-Encoding',
    // Browsers must ask first (a "304" costs almost nothing); shared caches / CDNs may keep it for 15 s.
    'Cache-Control': 'public, max-age=0, must-revalidate, s-maxage=15, stale-while-revalidate=60',
  });
  if (req.headers['if-none-match'] === b.list.etag) return res.status(304).end();
  const ae = String(req.headers['accept-encoding'] || '');
  res.type('application/json');
  if (/\bbr\b/.test(ae)) { res.set('Content-Encoding', 'br'); return res.send(b.list.br); }
  if (/\bgzip\b/.test(ae)) { res.set('Content-Encoding', 'gzip'); return res.send(b.list.gzip); }
  return res.send(b.list.json);
}

// ── Searching / filtering in memory (used by the shop page and the search box when the catalogue is large) ─────────
const SORTS = {
  featured: (a, b) => Number(b.featured) - Number(a.featured) || (b.rating || 0) - (a.rating || 0),
  newest: (a, b) => new Date(b.dateAdded || 0) - new Date(a.dateAdded || 0),
  'price-asc': (a, b) => a.price - b.price,
  'price-desc': (a, b) => b.price - a.price,
  rating: (a, b) => (b.rating || 0) - (a.rating || 0) || (b.reviewCount || 0) - (a.reviewCount || 0),
  discount: (a, b) => discountPct(b) - discountPct(a),
};

function query(b, f = {}) {
  const key = 'q:' + JSON.stringify([f.q, f.category, f.collection, f.sort, f.min, f.max, f.instock, f.brands, f.offset, f.limit, f.collection === 'new' ? Math.floor(Date.now() / 3600000) : 0]);   // "new" ages with time
  const hit = b.html.get(key);
  if (hit) return hit;                                     // same search again for this catalogue version: reuse the answer
  const words = String(f.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const cat = slug(f.category);
  const brands = Array.isArray(f.brands) ? f.brands : [];
  const min = f.min === '' || f.min == null ? NaN : Number(f.min), max = f.max === '' || f.max == null ? NaN : Number(f.max);
  const picked = [];
  for (let i = 0; i < b.items.length; i++) {
    const p = b.items[i], m = b.meta[i];
    if (cat && m.cat !== cat) continue;
    if (f.collection === 'new' && !catalogSettings.isNew(p, b.newDays)) continue;
    if (f.collection === 'bestseller' && !(p.badges || []).includes('bestseller')) continue;
    if (f.collection === 'sale' && m.disc <= 0) continue;
    if (f.instock && (p.stock === 'out-of-stock' || p.stock === 'pre-order')) continue;
    if (brands.length && !brands.includes(m.brand)) continue;
    if (Number.isFinite(min) && p.price < min) continue;
    if (Number.isFinite(max) && p.price > max) continue;
    if (words.length && !words.every((w) => m.hay.includes(w))) continue;
    picked.push(p);
  }
  picked.sort(SORTS[f.sort] || SORTS.featured);
  const offset = Math.max(0, Math.floor(Number(f.offset)) || 0);
  const limit = Math.min(300, Math.max(1, Math.floor(Number(f.limit)) || 12));
  const out = { total: picked.length, products: picked.slice(offset, offset + limit) };
  if (b.html.size < 2000) b.html.set(key, out);
  return out;
}

// Quick suggestions for the search box (same matching rule as the old in-browser search).
function suggest(b, q, limit = 10) {
  const sq = String(q || '').toLowerCase().trim();
  if (sq.length < 2) return [];
  const key = 's:' + sq + ':' + limit;
  const hit = b.html.get(key); if (hit) return hit;
  const out = [];
  for (let i = 0; i < b.items.length && out.length < limit; i++) {
    const p = b.items[i];
    if (b.meta[i].name.includes(sq) || (p.category && p.category.toLowerCase().includes(sq)) || (p.description && p.description.toLowerCase().includes(sq))) out.push(p);
  }
  if (b.html.size < 2000) b.html.set(key, out);
  return out;
}

module.exports = { get, invalidate, getProductRow, isId, sendList, query, suggest, toClient, brandOf, slug, discountPct, LIST_MAX };
