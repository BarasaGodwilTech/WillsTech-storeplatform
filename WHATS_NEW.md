# What changed: scaling, production hardening, Home banner manager, cleaner Google button

## 1. Home banner manager (Admin → Store setup → **Home banner**)
The slides at the top of the home page are now fully controlled from the admin panel.

* **Add** a video (upload an MP4/WebM/MOV, or paste a direct link), a **picture**, or a **product** slide.
* **Hide / show** any slide with one click, or **remove** it. Hidden slides stay saved so you can bring them back.
* **Re-order** by dragging (or with the arrow buttons). **Seconds per slide** is adjustable (3-20).
* Each slide can have a title, a short line, a button (text + link), a **cover picture** for videos (upload one, or click
  "Use a frame from the video"), and an optional **schedule** (start / end date), perfect for weekend sales.
* A product slide can be **pinned** to one product, or left on "pick automatically" (best seller / discounted / in stock).
* Your existing home page is preserved: the first time the server starts, the banner is created with exactly the current
  sequence (product, iPhone video, product, iPad video, product). Nothing changes until you edit it.
* If every slide is hidden, the home page shows your best products instead of an empty banner. If the banner list cannot
  be loaded, the original built-in sequence is shown.
* Visitors on data-saver / 2G connections see the cover picture instead of an auto-playing video.
* Uploads are checked by their real content (not just the file name), pictures are optimised to WebP, and deleting a slide removes
  only files uploaded through the manager (never the videos that ship with the site).

New files: `backend/src/lib/hero.js`, `backend/src/routes/admin.hero.routes.js`, `js/admin/hero.js`.
Public API: `GET /api/shop/hero`.  Admin API: `/api/admin/hero` (list, create, edit, hide, reorder, delete, upload, settings).

## 2. Scaling: measured on 5,014 products, 20,001 users, 40,000 orders (same machine, 50 simultaneous visitors)

| What | Before | After |
|---|---|---|
| Home page `/` | 1,284 ms avg (~42 req/s) | **18 ms** (~2,600 req/s) |
| `/shop` | 1,920 ms | **20 ms** |
| Product page | 130+ ms | **22 ms** |
| `/api/products` (catalogue) | 13.3 MB; timed out under load | 3.1 MB raw, **74 KB** compressed; returning visitors get a **0-byte 304** in ~7 ms |
| `/api/products/:id` | 104 ms | **35 ms** |
| `/sitemap.xml` | 1,287 ms, silently cut at 1,000 products | 107 ms, all products (up to 49,000) |
| Admin dashboard / Orders screen download | **31 MB** per visit (+ again for every order opened) | **10-120 KB** |
| Admin Products screen download | **14 MB** | **28 KB** |

How: one shared in-memory catalogue (rebuilt only when something changes, instantly when an admin saves a product or an order changes
stock), pre-compressed JSON and pre-rendered pages with ETags, shortened descriptions in the list (full details are fetched for the one
product being viewed), many new database indexes, `id::text = $1` lookups replaced by indexed typed lookups, paginated and
server-filtered admin Orders / Products, server-side user search across **all** accounts (the list used to stop at the newest 3,000),
streamed CSV exports, and a streamed full backup. For catalogues above `CATALOG_LIST_MAX` (3,000) the shop page and search box
automatically switch to server-side search.

## 3. Production hardening
* Database: statement timeout, idle-transaction timeout, slow-query log, configurable pool.
* Server: global rate limiter (generous for reads because mobile carriers share IPs), keep-alive/request timeouts, graceful shutdown,
  exits and restarts cleanly after an unexpected error (instead of running in an unknown state), `/healthz` (liveness) next to `/api/health`.
* Process: `npm run start:cluster` (one worker per CPU core) or `pm2 start ecosystem.config.js`.
* Docker: runs as a non-root user, `npm ci`, health check, uploads on a volume, database port no longer open to the internet.
* CI: tests (syntax check of every script + a real-database smoke test) must pass before deploying; one deploy at a time.
  `deploy/deploy.sh.example` checks the site is healthy after deploying and **rolls back automatically** if it is not.
* `deploy/nginx.conf`: TLS, upload size, login rate limits, long caching of uploaded media.
* The admin "Backup" button previously exported whatever the screen had loaded. It is now a complete server-side backup.
* Fixed: a product photo that never finishes loading could keep the home banner on its loading skeleton forever.

## 4. "Continue with Google" button
The sign-in and register pages now show a clean full-width pill, "Continue with Google", with the Google logo (like X), instead of
Google's "Sign in as …" box. Underneath, Google's own official button is laid invisibly on top of it, so the sign-in is still Google's
secure flow. The divider now simply says "or".

## Tests included
`npm run smoke` (8 checks against a running site), `npm run loadtest -- http://localhost:4000 100 15`.
