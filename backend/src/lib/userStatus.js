// userStatus.js — answers "is this signed-in user still allowed in?" on every request.
// A JWT stays valid until it expires, so on its own it can't lock anyone out. The admin's Block button has to
// take effect right away, so each request re-checks the user's current status/role in the database.
// A 10-second in-memory cache keeps that from becoming one extra query per request.
const { pool } = require('../db');

const TTL_MS = 10 * 1000;
const cache = new Map();   // userId -> { at, row }

async function getAccess(userId) {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.row;
  const { rows } = await pool.query('SELECT id, role, status, status_reason, email_verified FROM users WHERE id = $1', [userId]);
  const row = rows[0] || null;
  cache.set(userId, { at: Date.now(), row });
  if (cache.size > 5000) cache.clear();
  return row;
}

// Call after any admin change so the new status applies immediately on this server.
function forget(userId) {
  if (userId) cache.delete(userId); else cache.clear();
}

module.exports = { getAccess, forget };
