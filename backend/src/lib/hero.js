// hero.js — the home-page banner: what the owner can put in it, and what visitors are shown.
//
// A slide is one of:
//   video    a clip (uploaded, or a direct link) with an optional still picture shown before it plays
//   image    a picture instead of a video
//   product  one of the shop's products (pin a specific one, or leave it empty and the best one is picked automatically)
// Each can be hidden, scheduled (start / end date), re-ordered or removed.
const { pool } = require('../db');
const { createCache } = require('./cache');

const KINDS = ['video', 'image', 'product'];
const ORIENTATIONS = ['portrait', 'landscape', 'square'];
const MAX_SLIDES = 20;
const DEFAULT_SETTINGS = { durationSec: 7 };

const cache = createCache({ ttlMs: 20000, max: 8 });
const invalidate = () => cache.clear();

const bad = (m) => { const e = new Error(m); e.status = 400; throw e; };
const text = (v, max) => { const t = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return t ? t.slice(0, max) : null; };

// A media link must be a file on this site (/public/...), or an https link. No "javascript:", no protocol tricks.
const VIDEO_EXT = /\.(mp4|webm|mov|m4v)(\?[^\s]*)?$/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif)(\?[^\s]*)?$/i;
function mediaUrl(v, type, label) {
  const u = String(v == null ? '' : v).trim();
  if (!u) return null;
  const local = /^\/public\/[\w\-./]+$/.test(u) && !u.includes('..');
  const remote = /^https:\/\/[^\s]+$/i.test(u);
  if (!local && !remote) bad(`${label}: use a file you uploaded here, or a link starting with https://`);
  if (u.length > 600) bad(`${label} link is too long.`);
  if (type === 'video' && !VIDEO_EXT.test(u)) bad(`${label} must be a video file (.mp4, .webm or .mov). YouTube links cannot be used in the banner.`);
  if (type === 'image' && !IMAGE_EXT.test(u)) bad(`${label} must be a picture (.jpg, .png, .webp, .gif or .avif).`);
  return u;
}
// A button link: a page on this site ("/shop/audio") or an https address.
function linkUrl(v) {
  const u = String(v == null ? '' : v).trim();
  if (!u) return null;
  if (/^\/(?!\/)[^\s]*$/.test(u) || /^https:\/\/[^\s]+$/i.test(u)) return u.slice(0, 500);
  bad('The button link must be a page on this site (like /shop/audio) or start with https://');
}
function when(v, label) {
  if (v === '' || v == null) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) bad(`${label} is not a valid date.`);
  return d.toISOString();
}

async function clean(b) {
  b = b || {};
  const kind = KINDS.includes(b.kind) ? b.kind : bad('Choose what this slide shows: a video, a picture or a product.');
  const out = {
    kind, title: text(b.title, 80), tagline: text(b.tagline, 160), ctaLabel: text(b.ctaLabel, 40), ctaUrl: linkUrl(b.ctaUrl),
    orientation: ORIENTATIONS.includes(b.orientation) ? b.orientation : (kind === 'video' ? 'portrait' : 'square'),
    mediaUrl: null, posterUrl: null, productId: null, startsAt: when(b.startsAt, 'The start date'), endsAt: when(b.endsAt, 'The end date'),
  };
  if (out.startsAt && out.endsAt && new Date(out.endsAt) <= new Date(out.startsAt)) bad('The end date must be after the start date.');
  if (out.ctaLabel && !out.ctaUrl && kind !== 'product') bad('Add a link for the button, or clear the button text.');
  if (kind === 'video') {
    out.mediaUrl = mediaUrl(b.mediaUrl, 'video', 'The video');
    if (!out.mediaUrl) bad('Upload a video or paste a link to one.');
    out.posterUrl = mediaUrl(b.posterUrl, 'image', 'The cover picture');
    if (!out.title) bad('Give the video a short title.');
  } else if (kind === 'image') {
    out.mediaUrl = mediaUrl(b.mediaUrl, 'image', 'The picture');
    if (!out.mediaUrl) bad('Upload a picture or paste a link to one.');
    if (!out.title) bad('Give the picture a short title.');
  } else {
    const id = b.productId === '' || b.productId == null ? null : String(b.productId);
    if (id !== null) {
      if (!/^\d{1,18}$/.test(id)) bad('Choose a product from the list.');
      const { rows } = await pool.query('SELECT 1 FROM products WHERE id = $1::bigint', [id]);
      if (!rows.length) bad('That product no longer exists.');
      out.productId = id;
    }
  }
  return out;
}

const isLive = (r) => r.active && (!r.starts_at || new Date(r.starts_at) <= new Date()) && (!r.ends_at || new Date(r.ends_at) > new Date());
const toAdmin = (r) => ({
  id: Number(r.id), kind: r.kind, title: r.title || '', tagline: r.tagline || '', mediaUrl: r.media_url || '', posterUrl: r.poster_url || '',
  productId: r.product_id == null ? null : String(r.product_id), ctaLabel: r.cta_label || '', ctaUrl: r.cta_url || '', orientation: r.orientation,
  sortOrder: r.sort_order, active: r.active, startsAt: r.starts_at, endsAt: r.ends_at, live: isLive(r),
  scheduled: r.active && r.starts_at && new Date(r.starts_at) > new Date(), expired: !!(r.ends_at && new Date(r.ends_at) <= new Date()),
  productName: r.product_name || null, productImage: r.product_image || null,
});
const toPublic = (r) => ({
  id: Number(r.id), kind: r.kind, title: r.title || '', tagline: r.tagline || '', mediaUrl: r.media_url || '', posterUrl: r.poster_url || '',
  productId: r.product_id == null ? null : String(r.product_id), ctaLabel: r.cta_label || '', ctaUrl: r.cta_url || '', orientation: r.orientation,
});

async function getSettings() {
  const { rows } = await pool.query(`SELECT value FROM site_settings WHERE key = 'hero_settings'`);
  const v = rows[0] && rows[0].value || {};
  const d = Number(v.durationSec);
  return { durationSec: Number.isFinite(d) ? Math.min(20, Math.max(3, Math.round(d))) : DEFAULT_SETTINGS.durationSec };
}
async function saveSettings(b) {
  const d = Number(b && b.durationSec);
  if (!Number.isFinite(d) || d < 3 || d > 20) bad('Seconds per slide must be between 3 and 20.');
  await pool.query(`INSERT INTO site_settings (key, value, updated_at) VALUES ('hero_settings', $1, now()) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = now()`, [JSON.stringify({ durationSec: Math.round(d) })]);
  invalidate();
  return getSettings();
}

// What visitors get: only slides that are switched on and inside their dates, in order.
function publicSlides() {
  return cache.get('public', async () => {
    const [{ rows }, settings] = await Promise.all([
      pool.query(`SELECT * FROM hero_slides WHERE active AND (starts_at IS NULL OR starts_at <= now()) AND (ends_at IS NULL OR ends_at > now()) ORDER BY sort_order, id`),
      getSettings(),
    ]);
    return { configured: true, settings, slides: rows.map(toPublic) };
  });
}
// What the owner sees: everything, including hidden and scheduled slides.
async function adminSlides() {
  const [{ rows }, settings] = await Promise.all([
    pool.query(`SELECT h.*, p.name AS product_name, p.images->>0 AS product_image FROM hero_slides h LEFT JOIN products p ON p.id = h.product_id ORDER BY h.sort_order, h.id`),
    getSettings(),
  ]);
  return { slides: rows.map(toAdmin), settings, max: MAX_SLIDES };
}

const COLS = (c) => [c.kind, c.title, c.tagline, c.mediaUrl, c.posterUrl, c.productId, c.ctaLabel, c.ctaUrl, c.orientation, c.startsAt, c.endsAt];

async function create(body) {
  const c = await clean(body);
  const { rows: n } = await pool.query('SELECT count(*)::int AS n, coalesce(max(sort_order), 0) AS m FROM hero_slides');
  if (n[0].n >= MAX_SLIDES) bad(`The banner can hold ${MAX_SLIDES} slides. Remove one first.`);
  const { rows } = await pool.query(
    `INSERT INTO hero_slides (kind, title, tagline, media_url, poster_url, product_id, cta_label, cta_url, orientation, starts_at, ends_at, sort_order, active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`, [...COLS(c), n[0].m + 10, body.active !== false]);
  invalidate();
  return toAdmin(rows[0]);
}
async function update(id, body) {
  const c = await clean(body);
  const { rows: old } = await pool.query('SELECT media_url, poster_url FROM hero_slides WHERE id = $1', [id]);
  if (!old.length) return null;
  const { rows } = await pool.query(
    `UPDATE hero_slides SET kind=$1, title=$2, tagline=$3, media_url=$4, poster_url=$5, product_id=$6, cta_label=$7, cta_url=$8, orientation=$9,
            starts_at=$10, ends_at=$11, updated_at=now() WHERE id = $12 RETURNING *`, [...COLS(c), id]);
  invalidate();
  // files that were replaced and are not used any more
  const gone = [old[0].media_url, old[0].poster_url].filter((u) => u && u !== c.mediaUrl && u !== c.posterUrl);
  return { slide: toAdmin(rows[0]), orphans: gone };
}
async function setActive(id, active) {
  const { rows } = await pool.query('UPDATE hero_slides SET active = $1, updated_at = now() WHERE id = $2 RETURNING *', [!!active, id]);
  invalidate();
  return rows[0] ? toAdmin(rows[0]) : null;
}
async function reorder(ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_SLIDES) bad('Nothing to reorder.');
  const list = ids.map((i) => String(i)).filter((i) => /^\d{1,18}$/.test(i));
  if (list.length !== ids.length || new Set(list).size !== list.length) bad('Invalid order.');
  await pool.query(`UPDATE hero_slides h SET sort_order = v.pos * 10, updated_at = now() FROM (SELECT x::bigint AS id, ord AS pos FROM unnest($1::text[]) WITH ORDINALITY AS t(x, ord)) v WHERE h.id = v.id`, [list]);
  invalidate();
}
async function remove(id) {
  const { rows } = await pool.query('DELETE FROM hero_slides WHERE id = $1 RETURNING media_url, poster_url', [id]);
  invalidate();
  return rows[0] ? [rows[0].media_url, rows[0].poster_url].filter(Boolean) : null;
}
// Files can be shared by several slides (e.g. one clip used twice); only delete one when nothing else points at it.
async function unusedFiles(urls) {
  const out = [];
  for (const u of urls) {
    const { rows } = await pool.query('SELECT 1 FROM hero_slides WHERE media_url = $1 OR poster_url = $1 LIMIT 1', [u]);
    if (!rows.length) out.push(u);
  }
  return out;
}

module.exports = { publicSlides, adminSlides, create, update, setActive, reorder, remove, unusedFiles, saveSettings, invalidate, MAX_SLIDES };
