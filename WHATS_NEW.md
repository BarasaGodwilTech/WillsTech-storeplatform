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

---

# Update 2: automatic "New", delivery windows, better share images

## Automatic "New" badge
* A product is marked **New** by itself for a number of days after you add it (default **14**). It disappears on its own.
* Change the number in **Admin → Products** (the yellow bar above the table). `0` switches it off, and then only the hand-typed
  `new` badge counts. When the automatic rule is on, the hand-typed `new` badge is ignored, so old products never stay "New" forever.
* Editing a product shows when its New period ends. Tick **"Show as New again"** to restart it from today (for example after restocking).
* Applies everywhere: product cards, the product page, the **New in** filter, and the shop's "New arrivals".

## Delivery windows ("Arrives between 6 Jan and 21 Jan")
* In the product editor there is a new **Delivery time** section. Enter **days after the customer orders** (for example 15 to 30),
  or choose **"I know the dates"** and pick calendar dates: they are converted to days counted from today.
* Customers see **their own dates**, counted from the day they order. Someone ordering today sees 6 to 21 Jan; someone ordering a
  week later sees 13 to 28 Jan, from the same product. The editor previews both while you type.
* Shown on the product page, on every cart line, and as **Estimated arrival** in the cart and checkout (the slowest item sets the
  date, because the order arrives together).
* The window shown at checkout is **saved on the order**, so it stays fixed even if you change the product's delivery time later. It
  appears on the confirmation page, the tracking page and in the admin order drawer ("Promised arrival").
* Existing text such as "3-5 days" or "2-3 weeks" was converted into day ranges automatically (the text is kept as a note).
* Dates use Uganda time and calendar days (weekends count). A single number (for example just "7") gives one arrival date.

## Share pictures for WhatsApp, Facebook, X and LinkedIn
* New design: big readable headline (legible even as a small phone thumbnail), your real product photos, brand colours.
* **Every page has its own picture**: home, shop, login, register, about, contact, FAQ, shipping, returns, track order, wishlist,
  cart, account, privacy, terms and cookies. Files are in `IMAGES/og/`.
* **Every shop category gets its own picture automatically** (`/shop/phones` shows "Phones in Uganda" with phone photos). They are drawn
  from your live catalogue, so a new category needs no work.
* Product links keep their existing product-photo card.
* `/signup`, `/sign-up`, `/join` now go to `/register`, and `/signin`, `/sign-in` go to `/login` (tracking parameters are kept).
* To reword a card or change the products shown, edit `backend/scripts/make-og-images.js` and run `npm run og`, then upload `IMAGES/og`.

### Checking the previews (important)
WhatsApp, Facebook and others **remember** a link's preview. After deploying:
1. Open the **Facebook Sharing Debugger** (developers.facebook.com/tools/debug), paste your link and press **Scrape Again**.
2. WhatsApp keeps its own copy for a few days. To see the new picture straight away, share the link with something extra on the end,
   for example `https://willstech.store/?v=2`.
3. Picture files change name/version automatically when re-made, so this is only needed once.

## Upgrading
Run the migration (it adds the delivery columns and converts old lead-time text), then restart. Your cron command does both:
`npm install --omit=dev && npm run migrate && pm2 restart willstech --update-env`. The new share-image tools install with `npm install`.

---

# Update 3: Sign in / Sign up for Google's extra links ("sitelinks")

The extra links under your site in Google ("Contact us", "Shop", "About us", "Delivery & payment") are chosen by Google automatically
from your visible links; nothing can force a page into them. They came from the footer. So:

* The footer now has **Sign in** and **Create account** (shown to visitors who are not signed in, which is also what Google sees;
  signed-in customers see **My account** instead). Both pages were already indexable, in the sitemap and had clear titles.
* The footer paragraph ("We are your go-to for authentic tech…") is marked `data-nosnippet`, so Google stops using it as the
  description under Contact, Shop and Smartphones, and uses each page's own description instead.

**To speed it up (Google Search Console, free):**
1. Open Search Console → **URL inspection**, paste `https://willstech.store/login`, then **Request indexing**. Repeat for `/register`
   and `/` (the home page, so Google re-reads the new footer).
2. Make sure `https://willstech.store/sitemap.xml` is submitted under **Sitemaps**.
3. Be patient: Google re-evaluates sitelinks over days to weeks, and login pages are not always chosen because Google tends to prefer
   content pages. If they do not appear after a few weeks, that is Google's choice, not a problem with the site.
