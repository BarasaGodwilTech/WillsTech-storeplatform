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
const crypto = require('crypto');
const { sendResetEmail } = require('../lib/resetEmail');
const { issueCode } = require('../lib/emailVerify');

const router = express.Router();
router.use(requireAdmin);
router.param('id', (req, res, next, id) => (/^[0-9a-f-]{36}$/i.test(id) ? next() : res.status(404).json({ error: 'Account not found' })));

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
    // Newest 3,000 by default; ?q= searches EVERYONE (name, email or phone), so older accounts can always be found.
    const q = String(req.query.q || '').trim().slice(0, 80);
    const params = []; let where = '';
    if (q) { params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`); where = `WHERE (u.name ILIKE $1 OR u.email ILIKE $1 OR u.phone ILIKE $1)`; }
    const { rows } = await pool.query(
      `SELECT u.id, u.name, u.email, u.phone, u.role, u.photo_url, u.google_id, (u.password_hash IS NOT NULL) AS has_password,
              u.email_verified, u.status, u.status_reason, u.status_changed_at, u.created_at, u.last_login_at, u.signup_ip,
              (SELECT COUNT(*)::int FROM orders o WHERE o.user_id = u.id) AS orders
         FROM users u ${where} ORDER BY u.created_at DESC LIMIT 3000`, params);
    // "Several sign-ups from one connection" is counted over all unverified accounts, not just the ones on screen.
    const ips = [...new Set(rows.filter((r) => r.signup_ip && !r.email_verified).map((r) => r.signup_ip))];
    const ipCounts = new Map();
    if (ips.length) {
      const c = await pool.query(`SELECT signup_ip, COUNT(*)::int AS n FROM users WHERE email_verified = false AND signup_ip = ANY($1) GROUP BY signup_ip`, [ips]);
      c.rows.forEach((r) => ipCounts.set(r.signup_ip, r.n));
    }
    res.json({ users: rows.map((r) => shape(r, ipCounts)), truncated: rows.length >= 3000 });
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
// ── Account assistance: look at one customer, fix their details, help them get back in ─────────────────────────
const clean = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const getCustomer = async (id) => (await pool.query(`SELECT *, (password_hash IS NOT NULL) AS has_password FROM users WHERE id = $1 AND role <> 'admin'`, [id])).rows[0];

router.get('/users/:id/detail', async (req, res) => {
  try {
    if (!UUID.test(req.params.id)) return res.status(400).json({ error: 'Invalid account' });
    const r = await getCustomer(req.params.id);
    if (!r) return res.status(404).json({ error: 'Customer account not found' });
    const n = await pool.query('SELECT count(*)::int AS n FROM orders WHERE user_id = $1', [r.id]);
    const o = await pool.query('SELECT id, total, status, created_at FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 8', [r.id]);
    res.json({ user: shape({ ...r, orders: n.rows[0].n }, new Map()), orders: o.rows });
  } catch (e) { console.error('[admin] user detail:', e.message); res.status(500).json({ error: 'Could not load that account' }); }
});

router.put('/users/:id', async (req, res) => {
  try {
    if (!UUID.test(req.params.id)) return res.status(400).json({ error: 'Invalid account' });
    const name = clean(req.body && req.body.name, 120), phone = clean(req.body && req.body.phone, 30) || null;
    if (name.length < 2) return res.status(400).json({ error: 'Name must be at least 2 characters' });
    const r = await pool.query(`UPDATE users SET name = $1, phone = $2, updated_at = now() WHERE id = $3 AND role <> 'admin'`, [name, phone, req.params.id]);
    if (!r.rowCount) return res.status(404).json({ error: 'Customer account not found' });
    forget(req.params.id);
    res.json({ ok: true });
  } catch (e) { console.error('[admin] user edit:', e.message); res.status(500).json({ error: 'Could not save those changes' }); }
});

router.post('/users/:id/send-reset', async (req, res) => {
  try {
    if (!UUID.test(req.params.id)) return res.status(400).json({ error: 'Invalid account' });
    const u = await getCustomer(req.params.id);
    if (!u) return res.status(404).json({ error: 'Customer account not found' });
    if (u.status === 'blocked') return res.status(400).json({ error: 'Unblock this account first.' });
    const token = crypto.randomBytes(32).toString('hex');
    await pool.query('UPDATE users SET reset_token_hash = $1, reset_token_expires = $2 WHERE id = $3',
      [crypto.createHash('sha256').update(token).digest('hex'), new Date(Date.now() + 60 * 60 * 1000), u.id]);
    const base = (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const r = await sendResetEmail({ to: u.email, name: u.name, link: `${base}/reset-password?token=${token}` });
    if (!r.sent) return res.status(400).json({ error: r.error || 'Could not send the email' });
    res.json({ ok: true });
  } catch (e) { console.error('[admin] send-reset:', e.message); res.status(500).json({ error: 'Could not send the reset link' }); }
});

router.post('/users/:id/resend-code', async (req, res) => {
  try {
    if (!UUID.test(req.params.id)) return res.status(400).json({ error: 'Invalid account' });
    const u = await getCustomer(req.params.id);
    if (!u) return res.status(404).json({ error: 'Customer account not found' });
    if (u.email_verified) return res.status(400).json({ error: 'This email is already verified.' });
    const r = await issueCode(u, { respectCooldown: true });
    if (!r.sent) return res.status(400).json({ error: r.cooldown ? `Please wait ${r.cooldown}s before sending another code.` : (r.error || 'Could not send the code') });
    res.json({ ok: true });
  } catch (e) { console.error('[admin] resend-code:', e.message); res.status(500).json({ error: 'Could not send the code' }); }
});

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
