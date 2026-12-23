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

test('every page has its own share picture that really loads', async () => {
  const seen = new Set();
  for (const page of ['/', '/shop', '/login', '/register', '/about', '/contact', '/faq', '/shipping']) {
    const html = await (await get(page, { headers: { 'Accept-Encoding': 'identity' } })).text();
    const m = /property="og:image" content="([^"]+)"/.exec(html); assert.ok(m, page + ' has og:image');
    const img = await fetch(m[1].replace('&amp;', '&'));
    assert.equal(img.status, 200, page + ' image loads'); assert.match(img.headers.get('content-type'), /image\/jpeg/);
    const bytes = (await img.arrayBuffer()).byteLength; assert.ok(bytes > 10000 && bytes < 300 * 1024, `${page} image is ${bytes} bytes (WhatsApp needs under ~300 KB)`);
    seen.add(m[1].split('?')[0]);
  }
  assert.equal(seen.size, 8, 'each of the 8 pages has a different picture');
});

test('friendly sign-up / sign-in addresses redirect', async () => {
  const a = await get('/signup?ref=wa'); assert.equal(a.status, 301); assert.match(a.headers.get('location'), /\/register\?ref=wa$/);
  const b = await get('/signin'); assert.equal(b.status, 301); assert.match(b.headers.get('location'), /\/login$/);
});

test('unknown category pictures fall back safely', async () => {
  const r = await get('/share/category/no-such-category.jpg'); assert.equal(r.status, 302);
});
