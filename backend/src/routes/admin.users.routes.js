// Admin-only user management: see everyone who signed up, how they signed in, and block / approve / delete accounts.
// Until emails are verified by a real verification email, this is how fake sign-ups are kept under control:
// Google accounts are verified automatically; email+password accounts show as "Not verified" until you approve them.
//
// NOTE: these routes answer 400/404 (never 401/403) for business-rule problems, because the admin panel treats a
// 401/403 as "your session expired" and signs the owner out.
const express = require('express');
const { pool } = require('../db');
const { requireAdmin } = require('../middleware/auth');
const { forget } = require('../lib/userStatus');
const { isDisposable } = require('../lib/emailCheck');

const router = express.Router();
router.use(requireAdmin);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cleanReason = (v) => (v == null ? null : String(v).replace(/\s+/g, ' ').trim().slice(0, 200) || null);

function shape(r, ipCounts) {
  const sameIp = r.signup_ip && !r.email_verified ? (ipCounts.get(r.signup_ip) || 0) : 0;
  return {
    id: r.id, name: r.name, email: r.email, phone: r.phone, role: r.role, photoUrl: r.photo_url || null,
    method: r.google_id ? (r.has_password ? 'both' : 'google') : 'email',
    emailVerified: !!r.email_verified, status: r.status, statusReason: r.status_reason || null,
    statusChangedAt: r.status_changed_at, createdAt: r.created_at, lastLoginAt: r.last_login_at,
    signupIp: r.signup_ip || null, orders: r.orders,
    disposable: isDisposable(r.email),          // an address from a throw-away inbox service
    sameIp: sameIp > 2 ? sameIp : 0,            // several unverified sign-ups from one place
  };
}

// GET /api/admin/users — everyone with an account (customers first; the owner account is included but protected).
router.get('/users', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.name, u.email, u.phone, u.role, u.photo_url, u.google_id, (u.password_hash IS NOT NULL) AS has_password,
              u.email_verified, u.status, u.status_reason, u.status_changed_at, u.created_at, u.last_login_at, u.signup_ip,
              (SELECT COUNT(*)::int FROM orders o WHERE o.user_id = u.id) AS orders
         FROM users u ORDER BY u.created_at DESC LIMIT 3000`);
    const ipCounts = new Map();
    rows.forEach((r) => { if (r.signup_ip && !r.email_verified) ipCounts.set(r.signup_ip, (ipCounts.get(r.signup_ip) || 0) + 1); });
    res.json({ users: rows.map((r) => shape(r, ipCounts)) });
  } catch (e) { console.error('[admin] users list:', e.message); res.status(500).json({ error: 'Could not load users' }); }
});

// Runs an action on one or many CUSTOMER accounts. The owner's own account can never be touched from here.
async function applyAction(action, ids, reason) {
  const targets = await pool.query(`SELECT id FROM users WHERE id = ANY($1::uuid[]) AND role = 'customer'`, [ids]);
  const okIds = targets.rows.map((r) => r.id);
  if (!okIds.length) return { changed: 0 };
  let changed = 0;
  if (action === 'block') {
    changed = (await pool.query(`UPDATE users SET status = 'blocked', status_reason = $2, status_changed_at = now(), updated_at = now() WHERE id = ANY($1::uuid[])`, [okIds, reason])).rowCount;
  } else if (action === 'unblock') {
    changed = (await pool.query(`UPDATE users SET status = 'active', status_reason = NULL, status_changed_at = now(), updated_at = now() WHERE id = ANY($1::uuid[])`, [okIds])).rowCount;
  } else if (action === 'verify') {
    changed = (await pool.query(`UPDATE users SET email_verified = true, updated_at = now() WHERE id = ANY($1::uuid[])`, [okIds])).rowCount;
  } else if (action === 'delete') {
    // Addresses, saved payment details and wishlists go with the account. Past orders are kept for your records
    // (they are simply no longer linked to a person), exactly like a customer deleting their own account.
    changed = (await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [okIds])).rowCount;
  }
  okIds.forEach(forget);
  return { changed };
}

const ACTIONS = ['block', 'unblock', 'verify', 'delete'];

// POST /api/admin/users/bulk  { ids: [...], action: 'block'|'unblock'|'verify'|'delete', reason? }
router.post('/users/bulk', async (req, res) => {
  try {
    const { action } = req.body || {};
    const ids = Array.isArray(req.body && req.body.ids) ? [...new Set(req.body.ids.map(String).filter((x) => UUID.test(x)))] : [];
    if (!ACTIONS.includes(action)) return res.status(400).json({ error: 'Unknown action' });
    if (!ids.length) return res.status(400).json({ error: 'Select at least one account' });
    if (ids.length > 500) return res.status(400).json({ error: 'Please select 500 accounts or fewer at a time' });
    res.json(await applyAction(action, ids, cleanReason(req.body.reason)));
  } catch (e) { console.error('[admin] users bulk:', e.message); res.status(500).json({ error: 'Could not update those accounts' }); }
});

// POST /api/admin/users/:id/:action  (block | unblock | verify)   and   DELETE /api/admin/users/:id
router.post('/users/:id/:action', async (req, res) => {
  try {
    const { id, action } = req.params;
    if (!UUID.test(id)) return res.status(400).json({ error: 'Invalid account' });
    if (!['block', 'unblock', 'verify'].includes(action)) return res.status(400).json({ error: 'Unknown action' });
    const r = await applyAction(action, [id], cleanReason(req.body && req.body.reason));
    if (!r.changed) return res.status(404).json({ error: 'Customer account not found' });
    res.json({ ok: true });
  } catch (e) { console.error('[admin] users action:', e.message); res.status(500).json({ error: 'Could not update that account' }); }
});

router.delete('/users/:id', async (req, res) => {
  try {
    if (!UUID.test(req.params.id)) return res.status(400).json({ error: 'Invalid account' });
    const r = await applyAction('delete', [req.params.id]);
    if (!r.changed) return res.status(404).json({ error: 'Customer account not found' });
    res.json({ ok: true });
  } catch (e) { console.error('[admin] users delete:', e.message); res.status(500).json({ error: 'Could not delete that account' }); }
});

module.exports = router;
