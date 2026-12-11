// notifications.routes.js — the customer's in-site bell.
const express = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const router = express.Router();

router.get('/', requireAuth, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, kind, title, body, link, read_at, created_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30', [req.user.id]);
    const unread = (await pool.query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user.id])).rows[0].n;
    res.set('Cache-Control', 'no-store').json({ unread, items: rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, link: r.link, read: !!r.read_at, createdAt: r.created_at })) });
  } catch (e) { console.error('[notifications] list:', e.message); res.status(500).json({ error: 'Could not load notifications' }); }
});

// POST /api/notifications/read   { ids?: [...] }  — no ids means "mark everything read"
router.post('/read', requireAuth, async (req, res) => {
  try {
    const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids.filter((x) => /^[0-9a-f-]{36}$/i.test(String(x))).slice(0, 60) : null;
    if (ids && ids.length) await pool.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND id = ANY($2::uuid[]) AND read_at IS NULL', [req.user.id, ids]);
    else await pool.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
    res.json({ ok: true });
  } catch (e) { console.error('[notifications] read:', e.message); res.status(500).json({ error: 'Could not update notifications' }); }
});
module.exports = router;
