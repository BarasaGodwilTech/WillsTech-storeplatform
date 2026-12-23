// catalogSettings.js — shop-wide product rules the owner can change in the admin panel.
//   newDays: a product is marked "New" automatically for this many days after it was added (0 = off, use the manual badge instead).
const { pool } = require('../db');
const { createCache } = require('./cache');

const DEFAULTS = { newDays: 14 };
const cache = createCache({ ttlMs: 15000, max: 2 });

const clean = (v) => {
  const n = Math.floor(Number(v && v.newDays));
  return { newDays: Number.isFinite(n) ? Math.min(90, Math.max(0, n)) : DEFAULTS.newDays };
};
async function get() {
  return cache.get('s', async () => {
    const { rows } = await pool.query(`SELECT value FROM site_settings WHERE key = 'catalog'`);
    return rows[0] ? clean(rows[0].value) : { ...DEFAULTS };
  });
}
async function save(v) {
  const value = clean(v);
  await pool.query(`INSERT INTO site_settings (key, value, updated_at) VALUES ('catalog', $1, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(value)]);
  cache.clear();
  return value;
}

// Is this product "New" right now? With the automatic rule on, only its age counts; with it off, only the manual "new" badge does.
function isNew(p, newDays, now = Date.now()) {
  if (newDays > 0) { const t = new Date(p.dateAdded || p.date_added || 0).getTime(); return t > 0 && now - t < newDays * 86400000; }
  return (p.badges || []).includes('new');
}
module.exports = { get, save, clean, isNew, DEFAULTS };
