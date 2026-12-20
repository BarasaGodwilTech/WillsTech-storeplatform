// Smoke test: starts nothing, just checks a RUNNING site answers correctly.  npm run smoke   (BASE_URL=https://willstech.store npm run smoke)
const test = require('node:test');
const assert = require('node:assert/strict');
const BASE = process.env.BASE_URL || 'http://localhost:4000';
const get = (p, o) => fetch(BASE + p, { redirect: 'manual', ...o });

test('liveness and database health', async () => {
  assert.equal((await get('/healthz')).status, 200);
  const h = await (await get('/api/health')).json();
  assert.equal(h.status, 'ok'); assert.equal(h.db, 'up');
});

test('catalogue list is compact, cached and revalidates with 304', async () => {
  const r = await get('/api/products', { headers: { 'Accept-Encoding': 'identity' } });
  assert.equal(r.status, 200);
  const etag = r.headers.get('etag'); assert.ok(etag, 'ETag header');
  const d = await r.json(); assert.ok(Array.isArray(d.products)); assert.ok(d.version);
  if (d.products.length) assert.equal(d.products[0].specifications, undefined, 'list must not carry heavy spec tables');
  const again = await get('/api/products', { headers: { 'If-None-Match': etag } });
  assert.equal(again.status, 304);
});

test('one product: full record, and clean 404s', async () => {
  const list = await (await get('/api/products')).json();
  if (list.products.length) {
    const p = (await (await get(`/api/products/${list.products[0].id}`)).json()).product;
    assert.ok(p.name); assert.ok(p.specifications !== undefined, 'detail has specifications');
  }
  assert.equal((await get('/api/products/not-a-number')).status, 404);
  assert.equal((await get('/api/products/999999999999')).status, 404);
});

test('search endpoints', async () => {
  assert.equal((await get('/api/products/query?q=a&limit=3')).status, 200);
  assert.equal((await get('/api/products/suggest?q=ph')).status, 200);
  assert.equal((await get('/api/products/facets')).status, 200);
});

test('pages and SEO files', async () => {
  for (const p of ['/', '/shop', '/login', '/cart']) { const r = await get(p); assert.equal(r.status, 200, p); assert.match(r.headers.get('content-type'), /html/); }
  const sm = await get('/sitemap.xml'); assert.equal(sm.status, 200); assert.match(await sm.text(), /<urlset/);
  assert.equal((await get('/robots.txt')).status, 200);
});

test('home banner is public and well-formed', async () => {
  const r = await get('/api/shop/hero'); assert.equal(r.status, 200);
  const d = await r.json(); assert.ok(Array.isArray(d.slides)); assert.ok(d.settings.durationSec >= 3);
  d.slides.forEach((s) => { assert.ok(['video', 'image', 'product'].includes(s.kind)); });
});

test('admin and write endpoints are protected', async () => {
  for (const p of ['/api/orders', '/api/admin/users', '/api/admin/hero', '/api/admin/backup', '/api/products/admin/list']) assert.equal((await get(p)).status, 401, p);
  const w = await get('/api/admin/hero', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(w.status, 401);
});

test('responses carry security and rate-limit headers', async () => {
  const r = await get('/api/products/facets');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(r.headers.get('x-ratelimit-limit'));
});
