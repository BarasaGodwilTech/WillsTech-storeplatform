const express = require('express');
const { pool } = require('../db');
const { optionalAuth, requireAdmin } = require('../middleware/auth');
const { nextSku } = require('../lib/sku');
const { normalizeVideos } = require('../lib/video');
const { deriveStock } = require('../lib/stock');
const catalog = require('../lib/catalog');
const { cleanLeadDays } = require('../lib/delivery');

const seo = require('../lib/seo');

const router = express.Router();

// One shape for a product everywhere (see lib/catalog.js). `admin` adds the stock quantity and the old SKU.
const toClientProduct = (row, admin) => catalog.toClient(row, { admin: !!admin });
const bad = (m, status = 400) => { const e = new Error(m); e.status = status; throw e; };
const likeEscape = (s) => String(s).replace(/[\\%_]/g, '\\$&');

// Validates and tidies what the admin form sends. Throws an Error with .status 400 for anything the admin can fix.
function clean(body) {
  const b = body || {};
  const name = String(b.name || '').replace(/\s+/g, ' ').trim();
  if (name.length < 3) bad('Please give the product a name (at least 3 characters).');
  if (name.length > 200) bad('The product name is too long (200 characters max).');
  const price = Number(b.price);
  if (!Number.isFinite(price) || price <= 0) bad('Enter a price greater than zero.');
  let originalPrice = b.originalPrice === '' || b.originalPrice == null ? null : Number(b.originalPrice);
  if (originalPrice !== null && (!Number.isFinite(originalPrice) || originalPrice <= price)) originalPrice = null;   // an "old price" must be higher
  const strList = (v, max, len) => (Array.isArray(v) ? v : []).map((x) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, len)).filter(Boolean).slice(0, max);
  const specs = {};
  if (b.specifications && typeof b.specifications === 'object' && !Array.isArray(b.specifications)) {
    Object.entries(b.specifications).slice(0, 60).forEach(([k, v]) => { const key = String(k).trim().slice(0, 60), val = String(v == null ? '' : v).trim().slice(0, 200); if (key && val) specs[key] = val; });
  }
  let videos; try { videos = normalizeVideos(b.videos); } catch (e) { bad(e.message); }
  let stockQty = b.stockQty === '' || b.stockQty == null ? null : Math.max(0, Math.floor(Number(b.stockQty)));
  if (Number.isNaN(stockQty)) stockQty = null;
  let lead; try { lead = cleanLeadDays(b.leadMinDays, b.leadMaxDays); } catch (e) { bad(e.message); }
  const stockVal = ['in-stock', 'limited', 'out-of-stock', 'pre-order'].includes(b.stock) ? b.stock : 'in-stock';
  return {
    name, price, originalPrice,
    sku: String(b.sku || '').trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '').slice(0, 40),
    brand: String(b.brand || '').trim().slice(0, 60) || null,
    category: String(b.category || '').trim().toLowerCase().slice(0, 60) || null,
    description: String(b.description || '').replace(/\r\n/g, '\n').trim().slice(0, 8000) || null,
    shortDescription: String(b.shortDescription || '').replace(/\s+/g, ' ').trim().slice(0, 240) || null,
    images: strList(b.images, 12, 600), videos,
    stock: deriveStock(stockQty, stockVal), stockQty,
    leadTime: String(b.leadTime || '').trim().slice(0, 120) || null,
    leadMinDays: lead ? lead.min : null, leadMaxDays: lead ? lead.max : null, restartNew: b.restartNew === true,
    badges: strList(b.badges, 6, 30).map((x) => x.toLowerCase().replace(/[^a-z-]/g, '')).filter(Boolean),
    features: strList(b.features, 20, 160), specifications: specs,
    paymentRule: b.paymentRule === 'instant' ? 'instant' : 'delivery',
    featured: !!b.featured, status: b.status === 'inactive' ? 'inactive' : 'active',
  };
}

// ── Public catalogue ────────────────────────────────────────────────────────
// GET /api/products — the storefront's copy of the catalogue. Served from memory, compressed, with an ETag, so a returning
// visitor usually receives an empty "304 Not Modified". Descriptions are shortened and specs left out: product pages and
// the compare view ask for the full details of the one product they need (GET /api/products/:id).
router.get('/', async (req, res, next) => {
  if (req.query.all === '1') return next();           // admin view, handled below
  try {
    if (!req.query.category && req.query.featured !== '1') return await catalog.sendList(req, res);
    // Legacy filters: answer from the same in-memory catalogue.
    const b = await catalog.get();
    let list = b.items;
    if (req.query.category) list = list.filter((p) => p.category === String(req.query.category));
    if (req.query.featured === '1') list = list.filter((p) => p.featured);
    res.set('Cache-Control', 'no-cache');
    res.json({ version: b.version, slim: true, products: list });
  } catch (err) { console.error('[products] list error:', err.message); res.status(500).json({ error: 'Could not load products' }); }
}, optionalAuth, async (req, res) => {
  // GET /api/products?all=1 (admin): kept for older admin screens. Capped, and without the heavy text fields.
  try {
    if (!(req.user && req.user.role === 'admin')) return res.status(403).json({ error: 'Admin access required' });
    const { rows } = await pool.query(
      `SELECT id, name, sku, brand, category, left(description, 300) AS description, short_description, price, original_price, images, videos, stock, stock_qty,
              lead_time, lead_min_days, lead_max_days, rating, review_count, badges, features, featured, status, date_added, date_updated, legacy_sku, payment_rule
         FROM products ORDER BY date_added DESC, id DESC LIMIT 1000`);
    res.set('Cache-Control', 'no-store');
    res.json({ products: rows.map((r) => toClientProduct(r, true)), truncated: rows.length >= 1000 });
  } catch (err) { console.error('[products] admin list error:', err.message); res.status(500).json({ error: 'Could not load products' }); }
});

// Server-side search/filter/paging. The shop page and the search box use these when the catalogue is too big to ship to the browser.
router.get('/query', async (req, res) => {
  try {
    const b = await catalog.get();
    const q = req.query;
    const out = catalog.query(b, {
      q: String(q.q || '').slice(0, 80), category: q.category, collection: q.filter, sort: q.sort, min: q.min, max: q.max,
      instock: q.stock === '1', brands: String(q.brand || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20),
      offset: q.offset, limit: q.limit,
    });
    res.set('Cache-Control', 'public, max-age=15');
    res.json({ version: b.version, ...out });
  } catch (err) { console.error('[products] query error:', err.message); res.status(500).json({ error: 'Could not search products' }); }
});
router.get('/suggest', async (req, res) => {
  try {
    const b = await catalog.get();
    res.set('Cache-Control', 'public, max-age=15');
    res.json({ products: catalog.suggest(b, String(req.query.q || '').slice(0, 80), 10) });
  } catch (err) { res.status(500).json({ error: 'Could not search products' }); }
});
router.get('/facets', async (req, res) => {
  try {
    const b = await catalog.get();
    res.set('Cache-Control', 'public, max-age=15');
    res.json({ version: b.version, total: b.total, ...b.facets });
  } catch (err) { res.status(500).json({ error: 'Could not load filters' }); }
});

// ── Admin: paginated product table ──────────────────────────────────────────
// GET /api/products/admin/list?page=1&limit=50&q=&category=&stock=low|in-stock|…&vis=active|inactive
router.get('/admin/list', requireAdmin, async (req, res) => {
  try {
    const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit)) || 50));
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const where = []; const params = [];
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (q) { params.push(`%${likeEscape(q)}%`); where.push(`(name ILIKE $${params.length} OR sku ILIKE $${params.length} OR brand ILIKE $${params.length})`); }
    if (req.query.category && req.query.category !== 'all') { params.push(String(req.query.category)); where.push(`category = $${params.length}`); }
    const stock = String(req.query.stock || 'all');
    if (stock === 'low') where.push(`stock IN ('limited','out-of-stock')`);
    else if (['in-stock', 'limited', 'out-of-stock', 'pre-order'].includes(stock)) { params.push(stock); where.push(`stock = $${params.length}`); }
    if (req.query.vis === 'active') where.push(`status = 'active'`); else if (req.query.vis === 'inactive') where.push(`status <> 'active'`);
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [list, count, totals, cats] = await Promise.all([
      pool.query(
        `SELECT id, name, sku, brand, category, price, original_price, images->0 AS cover, stock, stock_qty, status, featured, rating, review_count, date_updated, payment_rule
           FROM products ${w} ORDER BY date_added DESC, id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params),
      pool.query(`SELECT count(*)::int AS n FROM products ${w}`, params),
      pool.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status <> 'active')::int AS hidden, count(*) FILTER (WHERE stock IN ('limited','out-of-stock'))::int AS low FROM products`),
      pool.query(`SELECT category FROM products WHERE category IS NOT NULL AND category <> '' GROUP BY category ORDER BY category`),
    ]);
    res.set('Cache-Control', 'no-store');
    res.json({
      products: list.rows.map((r) => ({
        id: Number(r.id), name: r.name, sku: r.sku, brand: r.brand || '', category: r.category, price: Number(r.price),
        originalPrice: r.original_price !== null ? Number(r.original_price) : null, images: r.cover ? [r.cover] : [], stock: r.stock,
        stockQty: r.stock_qty === null ? null : Number(r.stock_qty), status: r.status, featured: r.featured, paymentRule: r.payment_rule,
      })),
      total: count.rows[0].n, page, pages: Math.max(1, Math.ceil(count.rows[0].n / limit)), limit,
      counts: totals.rows[0], categories: cats.rows.map((r) => r.category),
    });
  } catch (err) { console.error('[products] admin list error:', err.message); res.status(500).json({ error: 'Could not load products' }); }
});

// GET /api/products/admin/export — every product as CSV, streamed in batches so it works for any catalogue size.
router.get('/admin/export', requireAdmin, async (req, res) => {
  try {
    const cell = (v) => { v = String(v == null ? '' : v); return /["\n,\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
    res.type('text/csv').set('Content-Disposition', `attachment; filename="products-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.write('\uFEFFid,name,sku,brand,category,price,original_price,stock,stock_qty,status,featured,description,image\n');
    let last = 0;
    for (;;) {
      const { rows } = await pool.query(
        `SELECT id, name, sku, brand, category, price, original_price, stock, stock_qty, status, featured, description, images->>0 AS image
           FROM products WHERE id > $1 ORDER BY id LIMIT 500`, [last]);
      if (!rows.length) break;
      res.write(rows.map((r) => [r.id, r.name, r.sku, r.brand, r.category, r.price, r.original_price == null ? '' : r.original_price, r.stock, r.stock_qty == null ? '' : r.stock_qty, r.status, r.featured, r.description, r.image].map(cell).join(',')).join('\n') + '\n');
      last = Number(rows[rows.length - 1].id);
    }
    res.end();
  } catch (err) { console.error('[products] export error:', err.message); if (!res.headersSent) res.status(500).json({ error: 'Could not export products' }); else res.end(); }
});

// ── One product ─────────────────────────────────────────────────────────────
// Visible products are public (cached for a few seconds). Hidden ones are only returned to the admin.
router.get('/:id', async (req, res) => {
  try {
    if (!catalog.isId(req.params.id)) return res.status(404).json({ error: 'Product not found' });
    const row = await catalog.getProductRow(req.params.id);
    if (row && row.status === 'active') return res.json({ product: toClientProduct(row, false) });
    optionalAuth(req, res, () => {
      if (!row || !(req.user && req.user.role === 'admin')) return res.status(404).json({ error: 'Product not found' });
      pool.query('SELECT * FROM products WHERE id = $1::bigint', [req.params.id])
        .then(({ rows }) => res.json({ product: toClientProduct(rows[0], true) }))
        .catch(() => res.status(500).json({ error: 'Could not load product' }));
    });
  } catch (err) { res.status(500).json({ error: 'Could not load product' }); }
});

async function skuTaken(sku, exceptId) {
  const { rows } = await pool.query('SELECT 1 FROM products WHERE sku = $1 AND ($2::bigint IS NULL OR id <> $2::bigint) LIMIT 1', [sku, exceptId && catalog.isId(exceptId) ? String(exceptId) : null]);
  return rows.length > 0;
}

const COLS = `name, sku, brand, category, description, short_description, price, original_price, images, videos,
  stock, stock_qty, lead_time, badges, features, specifications, featured, status, lead_min_days, lead_max_days, payment_rule`;
const vals = (p, sku) => [p.name, sku, p.brand, p.category, p.description, p.shortDescription, p.price, p.originalPrice, JSON.stringify(p.images), JSON.stringify(p.videos),
  p.stock, p.stockQty, p.leadTime, JSON.stringify(p.badges), JSON.stringify(p.features), JSON.stringify(p.specifications), p.featured, p.status, p.leadMinDays, p.leadMaxDays, p.paymentRule];

router.post('/', requireAdmin, async (req, res) => {
  try {
    const p = clean(req.body);
    if (p.sku && await skuTaken(p.sku)) return res.status(409).json({ error: `The SKU ${p.sku} is already used by another product. Leave it blank to generate one.` });
    const sku = p.sku || await nextSku(pool, p.category);
    const { rows } = await pool.query(`INSERT INTO products (id, ${COLS}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *`,
      [Number(req.body.id) || Date.now(), ...vals(p, sku)]);
    catalog.invalidate();
    seo.notifyProduct(rows[0]);   // tell Bing/IndexNow about the new page
    res.status(201).json({ product: toClientProduct(rows[0], true) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error('[products] create error:', err.message); res.status(500).json({ error: 'Could not create product' });
  }
});

// Ratings are NOT editable here: they are calculated from real customer reviews.
router.put('/:id', requireAdmin, async (req, res) => {
  try {
    if (!catalog.isId(req.params.id)) return res.status(404).json({ error: 'Product not found' });
    const p = clean(req.body);
    if (p.sku && await skuTaken(p.sku, req.params.id)) return res.status(409).json({ error: `The SKU ${p.sku} is already used by another product.` });
    const cur = await pool.query('SELECT sku FROM products WHERE id = $1::bigint', [req.params.id]);
    if (!cur.rows.length) return res.status(404).json({ error: 'Product not found' });
    const sku = p.sku || cur.rows[0].sku || await nextSku(pool, p.category);
    const { rows } = await pool.query(
      `UPDATE products SET name=$1, sku=$2, brand=$3, category=$4, description=$5, short_description=$6, price=$7, original_price=$8,
         images=$9, videos=$10, stock=$11, stock_qty=$12, lead_time=$13, badges=$14, features=$15, specifications=$16,
         featured=$17, status=$18, lead_min_days=$19, lead_max_days=$20, payment_rule=$21, date_updated=now()${p.restartNew ? ', date_added=now()' : ''} WHERE id = $22::bigint RETURNING *`, [...vals(p, sku), req.params.id]);
    catalog.invalidate();
    seo.notifyProduct(rows[0]);
    res.json({ product: toClientProduct(rows[0], true) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error('[products] update error:', err.message); res.status(500).json({ error: 'Could not update product' });
  }
});

// Copy a product (starts hidden, with a fresh SKU).
router.post('/:id/duplicate', requireAdmin, async (req, res) => {
  try {
    if (!catalog.isId(req.params.id)) return res.status(404).json({ error: 'Product not found' });
    const { rows } = await pool.query('SELECT * FROM products WHERE id = $1::bigint', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Product not found' });
    const o = rows[0]; const sku = await nextSku(pool, o.category);
    const ins = await pool.query(
      `INSERT INTO products (id, name, sku, brand, category, description, short_description, price, original_price, images, videos, stock, stock_qty, lead_time, badges, features, specifications, featured, status, lead_min_days, lead_max_days, payment_rule)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,false,'inactive',$18,$19,$20) RETURNING *`,
      [Date.now(), `${o.name} (copy)`.slice(0, 200), sku, o.brand, o.category, o.description, o.short_description, o.price, o.original_price,
        JSON.stringify(o.images || []), JSON.stringify(o.videos || []), o.stock, o.stock_qty, o.lead_time, JSON.stringify(o.badges || []), JSON.stringify(o.features || []), JSON.stringify(o.specifications || {}), o.lead_min_days, o.lead_max_days, o.payment_rule]);
    catalog.invalidate();
    res.status(201).json({ product: toClientProduct(ins.rows[0], true) });
  } catch (err) { console.error('[products] duplicate error:', err.message); res.status(500).json({ error: 'Could not duplicate product' }); }
});

router.patch('/:id/status', requireAdmin, async (req, res) => {
  try {
    if (!catalog.isId(req.params.id)) return res.status(404).json({ error: 'Product not found' });
    const status = req.body && req.body.status === 'inactive' ? 'inactive' : 'active';
    const { rows } = await pool.query('UPDATE products SET status = $1, date_updated = now() WHERE id = $2::bigint RETURNING *', [status, req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Product not found' });
    catalog.invalidate();
    seo.notifyProduct(rows[0]);
    res.json({ product: toClientProduct(rows[0], true) });
  } catch (err) { res.status(500).json({ error: 'Could not update product status' }); }
});

router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    if (!catalog.isId(req.params.id)) return res.status(404).json({ error: 'Product not found' });
    const { rowCount } = await pool.query('DELETE FROM products WHERE id = $1::bigint', [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Product not found' });
    catalog.invalidate();
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: 'Could not delete product' }); }
});

module.exports = router;
