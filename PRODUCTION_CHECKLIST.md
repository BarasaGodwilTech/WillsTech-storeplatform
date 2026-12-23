# Production checklist

Tick these off before (and after) going live. Items marked **you** cannot be done from the code.

## Must do
- [ ] **you** Photo storage: set up Cloudflare R2 (Admin → Photo storage). Without it, product photos *and banner videos* are saved on the
      server's disk, and many hosts erase that disk on every deploy. R2 also serves them faster and takes the load off your server.
- [ ] **you** Database backups: use a database plan with point-in-time restore (Neon: enable it), and ALSO download Admin → Settings → Backup
      regularly. Test restoring once.
- [ ] `JWT_SECRET` is a long random value, `NODE_ENV=production`, and the admin password is no longer `ChangeMe123!`.
- [ ] If a password in `.env` contains `#`, put it in quotes (`ADMIN_PASSWORD="abc#123"`), otherwise everything after the `#` is silently dropped.
- [ ] Email (SMTP) is configured: customers need it for sign-up codes and password resets.
- [ ] `TRUST_PROXY` matches your setup (1 behind nginx / a host, 2 with Cloudflare + nginx).
- [ ] Run `npm run migrate` once before the first start of this version (it adds indexes and the banner table; on a very large live
      database do it at a quiet time, creating an index briefly pauses writes to that table).

## Strongly recommended
- [ ] **you** Put Cloudflare (free) in front of the site: caching of images/video, DDoS protection, faster for Ugandan visitors.
- [ ] **you** Uptime monitor (UptimeRobot, free) on `https://willstech.store/api/health`, alerting your phone/email.
- [ ] Run more than one CPU core: `npm run start:cluster` or `pm2 start ecosystem.config.js` (needs a server with more than 1 core).
- [ ] After each deploy run `BASE_URL=https://willstech.store npm run smoke`.
- [ ] Watch the server log for `[db] slow query` lines: they tell you what to optimise next.

## Know the limits (and what to do when you reach them)
| Limit | Where it bites | What to do |
|---|---|---|
| Catalogue lives in server memory (~1.5 KB/product) | ~20,000+ products | Move listing/search to a search service (Meilisearch / Typesense) |
| Browser copy of the catalogue is capped at 3,000 products (`CATALOG_LIST_MAX`) | Beyond that the shop/search use the server automatically | Nothing, it is automatic |
| Rate limiter and caches are per process | More than one server | Add a shared limiter (nginx `limit_req` is included in `deploy/nginx.conf`, or Redis) |
| Database connections (`DATABASE_POOL_MAX` × processes) | Many workers on a small DB plan | Use Neon's `-pooler` URL; keep pool × workers under the plan's connection limit |
| One database | Very high traffic | Add a read replica later; the heavy public reads are already served from memory |
| No Content-Security-Policy header | Defence-in-depth against injected scripts | Pages use inline scripts, so a CSP needs a careful rollout (start with Report-Only) |
| Login limit is per IP (20 / 15 min) | Many customers behind one mobile-carrier IP could lock each other out at busy times | Raise `max` in `server.js` (authLimiter) if support reports it |

## What was tested here (and what was not)
Tested: a real PostgreSQL 16 database loaded with 5,014 products / 20,001 users / 40,000 orders; the API, the cached pages, cluster mode,
graceful shutdown, uploads (including a spoofed file), and the admin Dashboard / Orders / Products / Home banner screens and the public home
banner driven through a DOM (jsdom) against the live server.
**Not** tested here: a real browser (visual look on phones, video playback), Google's real sign-in (the Google script was stubbed, so please
try "Continue with Google" once on the live site), Cloudflare R2 uploads, email delivery, and your actual server/network. Please click
through the new Home banner screen and the home page on a phone after deploying.

## Added with the delivery-window and share-picture update
- [ ] After deploying, refresh the link preview in Facebook's Sharing Debugger and test a link in WhatsApp (see WHATS_NEW.md, "Checking the previews").
- [ ] Open a product, set a delivery time of 15 to 30 days, and confirm the dates on the product page, the cart and a test order's tracking page.
- [ ] Share `/login`, `/shop` and a category such as `/shop/phones` in WhatsApp to confirm each shows its own picture.
- Not tested here: a real phone's WhatsApp / Facebook rendering of the new pictures (the files, tags and sizes were verified, under 85 KB each).
