// Tiny load test with no extra tools:  npm run loadtest -- http://localhost:4000 50 15
//   (address, number of simultaneous visitors, seconds).  Each "visitor" keeps browsing: home page, shop, a product, the catalogue,
//   search, the banner. Prints requests/second, latency percentiles and errors.
// Raise the limits first when testing your OWN server from ONE computer:  RATE_LIMIT_READ=10000000 npm start
const base = (process.argv[2] || 'http://localhost:4000').replace(/\/$/, '');
const users = Number(process.argv[3]) || 50, secs = Number(process.argv[4]) || 15;
(async () => {
  const list = await (await fetch(base + '/api/products')).json().catch(() => ({ products: [] }));
  const ids = (list.products || []).slice(0, 200).map((p) => p.id);
  const paths = ['/', '/shop', '/api/products', '/api/shop/hero', '/api/products/query?q=phone&limit=12', '/api/products/suggest?q=sam', ...ids.slice(0, 20).map((i) => `/api/products/${i}`)];
  const lat = [], status = {}, per = {}; let stop = false, done = 0, bytes = 0;
  const visitor = async () => {
    const seen = {};                      // like a real browser, remember each page's ETag and send it back (a quick 304 instead of the full catalogue)
    while (!stop) {
      const p = paths[Math.floor(Math.random() * paths.length)], t = performance.now();
      try { const h = { 'Accept-Encoding': 'gzip' }; if (seen[p]) h['If-None-Match'] = seen[p];
        const r = await fetch(base + p, { headers: h }); const b = await r.arrayBuffer(); bytes += b.byteLength; if (r.headers.get('etag')) seen[p] = r.headers.get('etag'); status[r.status] = (status[r.status] || 0) + 1; }
      catch (e) { status.error = (status.error || 0) + 1; }
      const ms = performance.now() - t; lat.push(ms); (per[p.replace(/\/\d+$/, '/:id')] = per[p.replace(/\/\d+$/, '/:id')] || []).push(ms); done++;
    }
  };
  console.log(`Load test: ${users} visitors for ${secs}s against ${base}`);
  const t0 = Date.now(); const ws = Array.from({ length: users }, visitor);
  setTimeout(() => { stop = true; }, secs * 1000); await Promise.all(ws);
  lat.sort((a, b) => a - b); const q = (x) => lat[Math.min(lat.length - 1, Math.floor(lat.length * x))].toFixed(0);
  console.log(`requests: ${done}  (${(done / ((Date.now() - t0) / 1000)).toFixed(0)}/s)   data: ${(bytes / 1048576).toFixed(0)} MB`);
  console.log(`latency ms: median ${q(0.5)}  p95 ${q(0.95)}  p99 ${q(0.99)}  max ${lat[lat.length - 1].toFixed(0)}`);
  console.log('status codes:', status);
  console.log('by page (p95 ms):', Object.entries(per).map(([k, v]) => { v.sort((a, b) => a - b); return [k, v.length, v[Math.floor(v.length * 0.95)] | 0]; }).sort((a, b) => b[2] - a[2]).slice(0, 6).map(([k, n, p]) => `${k} ${p} (n=${n})`).join(' | '));
  if (status[429]) console.log('Note: 429 = the rate limiter answered. For a test from one computer set RATE_LIMIT_READ=10000000 on the server.');
})();
