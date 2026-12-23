// migrate.js — creates (or updates) all tables. Safe to run more than once.
require('dotenv').config();
const { pool } = require('./db');

const SQL = `
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  phone         TEXT,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
  photo_url     TEXT,
  preferences   JSONB NOT NULL DEFAULT '{}',
  login_history JSONB NOT NULL DEFAULT '[]',
  reset_token_hash    TEXT,
  reset_token_expires TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Safe to run against a database created before these columns existed.
ALTER TABLE users ADD COLUMN IF NOT EXISTS photo_url TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS preferences JSONB NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN IF NOT EXISTS login_history JSONB NOT NULL DEFAULT '[]';
ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_hash TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_expires TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS products (
  id               BIGINT PRIMARY KEY,
  name             TEXT NOT NULL,
  sku              TEXT,
  category         TEXT,
  description      TEXT,
  price            NUMERIC(12,2) NOT NULL DEFAULT 0,
  original_price   NUMERIC(12,2),
  images           JSONB NOT NULL DEFAULT '[]',
  videos           JSONB NOT NULL DEFAULT '[]',
  stock            TEXT NOT NULL DEFAULT 'in-stock',
  rating           NUMERIC(3,2) DEFAULT 0,
  review_count     INTEGER DEFAULT 0,
  badges           JSONB NOT NULL DEFAULT '[]',
  features         JSONB NOT NULL DEFAULT '[]',
  specifications   JSONB NOT NULL DEFAULT '{}',
  featured         BOOLEAN NOT NULL DEFAULT false,
  status           TEXT NOT NULL DEFAULT 'active',
  date_added       TIMESTAMPTZ NOT NULL DEFAULT now(),
  date_updated     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS site_settings (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL DEFAULT '{}',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS orders (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID REFERENCES users(id) ON DELETE SET NULL,
  customer_name     TEXT,
  customer_email    TEXT,
  customer_phone    TEXT,
  items             JSONB NOT NULL DEFAULT '[]',
  subtotal          NUMERIC(12,2) NOT NULL DEFAULT 0,
  total             NUMERIC(12,2) NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','confirmed','shipped','completed','cancelled')),
  shipping_address  JSONB DEFAULT '{}',
  payment_method    TEXT DEFAULT 'whatsapp',
  notes             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);

-- ── Customer account data (addresses, payment methods, wishlist) ────────
-- Added so account/order/wishlist/address/payment data lives in the same
-- Postgres database as everything else, instead of Firebase.

CREATE TABLE IF NOT EXISTS addresses (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  phone        TEXT NOT NULL,
  street       TEXT NOT NULL,
  city         TEXT NOT NULL,
  state        TEXT,
  postal_code  TEXT,
  country      TEXT NOT NULL DEFAULT 'Uganda',
  type         TEXT NOT NULL DEFAULT 'shipping' CHECK (type IN ('shipping', 'billing')),
  is_default   BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_addresses_user ON addresses(user_id);

-- Metadata only — never store full card numbers or CVVs. Card entries only
-- ever keep the last 4 digits (masked server-side); momo/airtel/bank entries
-- keep the phone or account number since there's no card network involved.
-- Nothing here is wired to an actual payment processor (checkout happens
-- over WhatsApp), so this is for the customer's own reference only.
CREATE TABLE IF NOT EXISTS payment_methods (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type           TEXT NOT NULL CHECK (type IN ('card', 'momo', 'airtel', 'bank')),
  last4          TEXT,
  expiry         TEXT,
  phone_number   TEXT,
  bank_name      TEXT,
  account_number TEXT,
  is_default     BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payment_methods_user ON payment_methods(user_id);

CREATE TABLE IF NOT EXISTS wishlist_items (
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id  BIGINT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, product_id)
);

-- ── Full e-commerce additions ───────────────────────────────────────────
-- Human-friendly order numbers (WT-2026-00042), delivery + discount columns.
CREATE SEQUENCE IF NOT EXISTS order_number_seq START 1;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_number  TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_zone TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_fee  NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount      NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS coupon_code   TEXT;

WITH todo AS (SELECT id, created_at FROM orders WHERE order_number IS NULL ORDER BY created_at)
UPDATE orders o
   SET order_number = 'WT-' || to_char(t.created_at, 'YYYY') || '-' || lpad(nextval('order_number_seq')::text, 5, '0')
  FROM todo t WHERE o.id = t.id;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_number ON orders(order_number);

-- Timeline shown on the order-tracking page.
CREATE TABLE IF NOT EXISTS order_events (
  id         BIGSERIAL PRIMARY KEY,
  order_id   UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status     TEXT NOT NULL,
  note       TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_events(order_id);

CREATE TABLE IF NOT EXISTS coupons (
  code          TEXT PRIMARY KEY,
  type          TEXT NOT NULL CHECK (type IN ('percent', 'fixed')),
  value         NUMERIC(12,2) NOT NULL,
  min_subtotal  NUMERIC(12,2) NOT NULL DEFAULT 0,
  max_uses      INTEGER,
  used_count    INTEGER NOT NULL DEFAULT 0,
  active        BOOLEAN NOT NULL DEFAULT true,
  expires_at    TIMESTAMPTZ,
  description   TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reviews (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  BIGINT NOT NULL,
  user_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL,
  rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title       TEXT,
  body        TEXT,
  verified    BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_reviews_product ON reviews(product_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_one_per_user ON reviews(product_id, user_id) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  email      TEXT PRIMARY KEY,
  source     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS contact_messages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  email      TEXT,
  phone      TEXT,
  subject    TEXT,
  message    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'new',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- ── v2: complete admin platform ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sku_counters (prefix TEXT PRIMARY KEY, last_n INTEGER NOT NULL DEFAULT 0);

ALTER TABLE products ADD COLUMN IF NOT EXISTS brand       TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS legacy_sku  TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_qty   INTEGER;      -- NULL = status is set by hand
ALTER TABLE products ADD COLUMN IF NOT EXISTS lead_time   TEXT;          -- shown for pre-order items
ALTER TABLE products ADD COLUMN IF NOT EXISTS short_description TEXT;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_date    DATE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_window  TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_note    TEXT;       -- message the customer sees when tracking
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rider_name       TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rider_phone      TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_fee_pending BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_status   TEXT NOT NULL DEFAULT 'unpaid';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_ref      TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at          TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS internal_note    TEXT;       -- staff only
ALTER TABLE orders ALTER COLUMN payment_method SET DEFAULT 'cod';
-- Merchant payments: which products must be paid up front, and what the customer sent us to check.
ALTER TABLE products ADD COLUMN IF NOT EXISTS payment_rule TEXT NOT NULL DEFAULT 'delivery';   -- 'delivery' | 'instant'
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pay_timing       TEXT NOT NULL DEFAULT 'delivery';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_txn_id  TEXT;

ALTER TABLE addresses ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
ALTER TABLE addresses ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
ALTER TABLE addresses ADD COLUMN IF NOT EXISTS landmark TEXT;

-- ── v3: Google sign-in + user management ────────────────────────────────
-- Google-only accounts have no password, so the hash must be optional.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id       TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_provider   TEXT NOT NULL DEFAULT 'password';   -- 'password' | 'google'
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified  BOOLEAN NOT NULL DEFAULT false;     -- true for Google accounts, or when an admin approves the email
ALTER TABLE users ADD COLUMN IF NOT EXISTS status          TEXT NOT NULL DEFAULT 'active';     -- 'active' | 'blocked'
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_reason   TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at   TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_ip       TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id) WHERE google_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
CREATE INDEX IF NOT EXISTS idx_users_created ON users(created_at DESC);
-- The store owner's own account is trusted.
UPDATE users SET email_verified = true WHERE role = 'admin' AND email_verified = false;

-- ── v4: email confirmation codes ────────────────────────────────────────
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_code_hash     TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_code_expires  TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_code_attempts INT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_code_sent_at  TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL DEFAULT 'info',
  title      TEXT NOT NULL,
  body       TEXT,
  link       TEXT,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarded_at TIMESTAMPTZ;

-- ── v5: indexes for scale + hero manager ────────────────────────────────
-- Products: the public catalogue and the admin table filter on these.
CREATE INDEX IF NOT EXISTS idx_products_active_added ON products(date_added DESC, id DESC) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_products_added ON products(date_added DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_products_stock ON products(stock);
-- Orders: admin lists, dashboard numbers, "my orders", customer grouping.
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_delivery ON orders(delivery_date) WHERE status IN ('confirmed','shipped');
CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders(customer_phone);
-- "Verified buyer" check looks inside the items of an order.
CREATE INDEX IF NOT EXISTS idx_orders_items_gin ON orders USING gin (items jsonb_path_ops);
-- Reviews and misc.
CREATE INDEX IF NOT EXISTS idx_reviews_product_created ON reviews(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reviews_created ON reviews(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_created ON contact_messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users(lower(email));

-- Delivery window per product ("arrives 15 to 30 days after ordering"), and the window each order was promised.
ALTER TABLE products ADD COLUMN IF NOT EXISTS lead_min_days INTEGER;
ALTER TABLE products ADD COLUMN IF NOT EXISTS lead_max_days INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS est_arrival_from DATE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS est_arrival_to DATE;

-- Hero banner on the home page: the admin controls the slides (video, image or product), their order and visibility.
CREATE TABLE IF NOT EXISTS hero_slides (
  id           BIGSERIAL PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('video','image','product')),
  title        TEXT,
  tagline      TEXT,
  media_url    TEXT,            -- video file / image file (uploaded here, or a link)
  poster_url   TEXT,            -- still picture shown before a video plays
  product_id   BIGINT,          -- 'product' slides: the product to show (NULL = pick the best one automatically)
  cta_label    TEXT,
  cta_url      TEXT,
  orientation  TEXT NOT NULL DEFAULT 'portrait' CHECK (orientation IN ('portrait','landscape','square')),
  sort_order   INTEGER NOT NULL DEFAULT 0,
  active       BOOLEAN NOT NULL DEFAULT true,
  starts_at    TIMESTAMPTZ,
  ends_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hero_order ON hero_slides(sort_order, id);
`;

// One-time data steps; each is recorded in site_settings so it never runs twice.
async function once(key, fn) {
  const { rows } = await pool.query(`SELECT 1 FROM site_settings WHERE key = $1`, ['migration:' + key]);
  if (rows.length) return false;
  await fn();
  await pool.query(`INSERT INTO site_settings (key, value) VALUES ($1, '{"done":true}') ON CONFLICT (key) DO NOTHING`, ['migration:' + key]);
  return true;
}

async function run() {
  await pool.query(SQL);
  await pool.query(`UPDATE orders SET payment_method = 'cod' WHERE payment_method = 'whatsapp'`);

  // SKUs: every product gets an automatic SKU. Old hand-typed codes are converted once and kept in legacy_sku.
  const { backfillSkus } = require('./lib/sku');
  await once('sku-v1', async () => {
    const n = await backfillSkus(pool, { renumberAll: true });
    if (n) console.log(`[migrate] Generated SKUs for ${n} existing product(s).`);
  });
  await backfillSkus(pool);   // always fill any gaps
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_products_sku ON products(sku) WHERE sku IS NOT NULL`)
    .catch((e) => console.warn('[migrate] could not add unique SKU index:', e.message));

  // Ratings: the old stars were typed in by hand. Clear them once; from now on they come only from real reviews.
  await once('ratings-reset-v1', async () => {
    const { recalcAll } = require('./lib/ratings');
    await recalcAll(pool);
    console.log('[migrate] Cleared the old hand-entered product ratings.');
  });

  // Everyone who already has an account has been through sign-up: only brand-new accounts see the first-sign-in form.
  await once('onboarding-backfill-v1', async () => { await pool.query('UPDATE users SET onboarded_at = now() WHERE onboarded_at IS NULL'); });


  // Hero: start with exactly what the home page showed before this was editable (auto product, video, auto product, video,
  // auto product) so nothing changes until the owner edits it.
  await once('hero-seed-v1', async () => {
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM hero_slides');
    if (rows[0].n) return;
    const v = (title, tagline, file) => [title, tagline, `/public/videos/${file}.mp4`, `/public/videos/posters/${file}.jpg`];
    const a = v('iPhone 17 Pro', 'Pro cameras in cosmic orange', 'iphone-17-pro'), b = v('iPad', 'Bright colours, built for everyday', 'ipad-colors');
    const seedRows = [['product', null], ['video', a], ['product', null], ['video', b], ['product', null]];
    for (let i = 0; i < seedRows.length; i++) {
      const [kind, x] = seedRows[i];
      await pool.query(`INSERT INTO hero_slides (kind, title, tagline, media_url, poster_url, sort_order) VALUES ($1,$2,$3,$4,$5,$6)`,
        [kind, x ? x[0] : null, x ? x[1] : null, x ? x[2] : null, x ? x[3] : null, (i + 1) * 10]);
    }
    console.log('[migrate] Hero banner slides created from the current home page.');
  });

  // Existing free-text lead times such as "3-5 days" or "2 to 3 weeks" become real day ranges (the text is kept as a note).
  await once('lead-days-from-text-v1', async () => {
    const { rows } = await pool.query(`SELECT id, lead_time FROM products WHERE lead_time IS NOT NULL AND lead_time <> '' AND lead_min_days IS NULL`);
    let n = 0;
    for (const r of rows) {
      const m = /(\d{1,3})\s*(?:-|–|—|to)\s*(\d{1,3})\s*(day|week)/i.exec(r.lead_time) || /(\d{1,3})\s*(day|week)/i.exec(r.lead_time);
      if (!m) continue;
      const unit = String(m[m.length - 1]).toLowerCase().startsWith('week') ? 7 : 1;
      const lo = Number(m[1]) * unit, hi = (m.length === 4 ? Number(m[2]) : Number(m[1])) * unit;
      if (lo > 365 || hi > 365 || hi < lo) continue;
      await pool.query('UPDATE products SET lead_min_days = $1, lead_max_days = $2 WHERE id = $3', [lo, hi, r.id]); n++;
    }
    if (n) console.log(`[migrate] Converted ${n} product lead time(s) from text to day ranges.`);
  });

  // Optional, helps admin search on very large catalogues. Skipped quietly where the database does not allow extensions.
  try {
    await pool.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_products_name_trgm ON products USING gin (name gin_trgm_ops)');
  } catch (e) { console.warn('[migrate] pg_trgm not available (admin search stays fine up to ~50k products):', e.message); }

  // The old "coming soon" landing-page settings are not used any more.
  await pool.query(`DELETE FROM site_settings WHERE key IN ('hero', 'content', 'social')`);
}

module.exports = { run, SQL };

if (require.main === module) {
  console.log('[migrate] Connecting to database...');
  run()
    .then(() => console.log('[migrate] ✅ Tables are up to date.'))
    .catch((err) => { console.error('[migrate] ❌ Migration failed:', err.message); process.exitCode = 1; })
    .finally(() => pool.end());
}
