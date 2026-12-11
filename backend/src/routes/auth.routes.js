const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { OAuth2Client } = require('google-auth-library');
const { pool } = require('../db');
const { signToken } = require('../utils/jwt');
const { requireAuth, BLOCKED_MESSAGE } = require('../middleware/auth');
const { checkEmail, normalizeEmail } = require('../lib/emailCheck');
const { issueCode, codeMatches, MAX_ATTEMPTS } = require('../lib/emailVerify');
const mailer = require('../lib/mailer');
const { sendResetEmail } = require('../lib/resetEmail');
const { notify } = require('../lib/notify');

const router = express.Router();

function publicUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    photoUrl: row.photo_url || null,
    emailVerified: !!row.email_verified,
    // 'google' = Google only, 'password' = email + password only, 'both' = linked
    provider: row.google_id ? (row.password_hash ? 'both' : 'google') : 'password',
  };
}

// ── Google sign-in ──────────────────────────────────────
// The browser gets a Google "ID token" from Google's button and sends it here. We never trust the browser's word
// for who the person is: the token's signature, expiry, audience (our Client ID) and issuer are all verified by
// Google's library, and Google must say the email address is verified.
// Only the Client ID (public by design) is needed — there is no client secret in this flow.
const googleClientId = () => (process.env.GOOGLE_CLIENT_ID || '').trim();
let googleClient = null;
const gClient = () => googleClient || (googleClient = new OAuth2Client());

// The storefront asks which sign-in methods are switched on, so the Client ID never has to be hard-coded in a page.
// Email sign-up needs a way to send the confirmation code. Until SMTP is set up on the server, email sign-up is
// switched off and people use Google instead (Google already confirms the address).
const emailSignupOn = () => mailer.isConfigured() || process.env.NODE_ENV === 'development';
const USE_GOOGLE_MSG = 'Sign-up with email is not available yet. Please tap “Continue with Google” instead.';
router.get('/config', (req, res) => {
  res.set('Cache-Control', 'no-store').json({ googleClientId: googleClientId() || null, emailSignup: emailSignupOn() });
});

router.post('/google', async (req, res) => {
  try {
    const clientId = googleClientId();
    if (!clientId) return res.status(503).json({ error: 'Sign-in with Google is not switched on yet. Please use your email and password.' });

    const credential = req.body && req.body.credential;
    if (typeof credential !== 'string' || credential.length < 20 || credential.length > 8192) {
      return res.status(400).json({ error: 'Missing Google sign-in details. Please try again.' });
    }

    let payload;
    try {
      const ticket = await gClient().verifyIdToken({ idToken: credential, audience: clientId });
      payload = ticket.getPayload();
    } catch (e) {
      console.warn('[auth] google token rejected:', e.message);
      return res.status(401).json({ error: 'Google could not confirm your sign-in. Please try again.' });
    }
    if (!payload || !payload.sub || !payload.email) return res.status(401).json({ error: 'Google did not share an email address. Please try again.' });
    if (payload.email_verified !== true) return res.status(401).json({ error: 'Your Google email address is not verified.' });

    const email = normalizeEmail(payload.email);
    const googleId = String(payload.sub);
    const picture = payload.picture ? String(payload.picture).slice(0, 500) : null;
    const name = String(payload.name || email.split('@')[0]).trim().slice(0, 120) || 'Customer';

    let { rows } = await pool.query('SELECT * FROM users WHERE google_id = $1', [googleId]);
    let isNew = false;
    let user = rows[0];

    if (!user) {
      ({ rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]));
      const existing = rows[0];
      if (existing) {
        // The store owner signs in from /admin/login only: a Google account must never be a way into the admin panel.
        if (existing.role === 'admin') return res.status(403).json({ error: 'This email belongs to the store owner. Please sign in from the admin page.' });
        // Same person, now proven by Google. If the old email+password account was never verified, drop its
        // password: whoever typed it when signing up may not own this inbox (pre-registration takeover).
        const clearPassword = !existing.email_verified;
        ({ rows } = await pool.query(
          `UPDATE users SET google_id = $1, email_verified = true,
                  password_hash = CASE WHEN $2 THEN NULL ELSE password_hash END,
                  photo_url = COALESCE(photo_url, $3), updated_at = now()
            WHERE id = $4 RETURNING *`, [googleId, clearPassword, picture, existing.id]));
        user = rows[0];
      } else {
        try {
          ({ rows } = await pool.query(
            `INSERT INTO users (name, email, password_hash, role, google_id, auth_provider, email_verified, photo_url, signup_ip)
             VALUES ($1, $2, NULL, 'customer', $3, 'google', true, $4, $5) RETURNING *`,
            [name, email, googleId, picture, req.ip || null]));
          user = rows[0];
          isNew = true;
          notify(pool, user.id, { kind: 'welcome', title: "Welcome to Will's Tech Store", body: 'Add your phone number and delivery address so checkout takes one tap.', link: '/account' });
        } catch (e) {
          if (e && e.code === '23505') {      // two sign-ins raced: use the account the other one just made
            ({ rows } = await pool.query('SELECT * FROM users WHERE google_id = $1 OR email = $2 LIMIT 1', [googleId, email]));
            user = rows[0];
          } else throw e;
        }
      }
    }
    if (!user) return res.status(500).json({ error: 'Could not sign you in' });
    if (user.role === 'admin') return res.status(403).json({ error: 'This email belongs to the store owner. Please sign in from the admin page.' });
    if (user.status === 'blocked') return res.status(403).json({ error: BLOCKED_MESSAGE });

    ({ rows } = await pool.query('UPDATE users SET last_login_at = now() WHERE id = $1 RETURNING *', [user.id]));
    user = rows[0];
    const token = signToken({ id: user.id, role: user.role, email: user.email });
    res.json({ token, user: publicUser(user), isNew });
  } catch (err) {
    console.error('[auth] google sign-in error:', err.message);
    res.status(500).json({ error: 'Could not sign you in with Google' });
  }
});

router.post('/register', async (req, res) => {
  try {
    if (!emailSignupOn()) return res.status(503).json({ error: USE_GOOGLE_MSG, useGoogle: true });
    const { name, password, phone } = req.body || {};
    if (!name || !req.body.email || !password) {
      return res.status(400).json({ error: 'name, email and password are required' });
    }
    if (String(name).trim().length < 2) return res.status(400).json({ error: 'Name must be at least 2 characters' });
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    const chk = checkEmail(req.body.email);
    if (!chk.ok) return res.status(400).json({ error: chk.error });
    const email = chk.email;

    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const hash = await bcrypt.hash(password, 10);
    const { rows } = await pool.query(
      `INSERT INTO users (name, email, phone, password_hash, role, auth_provider, email_verified, signup_ip, last_login_at)
       VALUES ($1, $2, $3, $4, 'customer', 'password', false, $5, now()) RETURNING *`,
      [String(name).trim().slice(0, 120), email, phone || null, hash, req.ip || null]
    );

    // No sign-in token yet: the account only opens once the emailed 6-digit code is entered (POST /verify-email).
    const user = rows[0];
    const issued = await issueCode(user, { respectCooldown: false });
    const out = { needsVerification: true, email: user.email, sent: !!issued.sent };
    if (issued.error) out.error = issued.error;
    if (issued.devCode && isLocalDevRequest(req)) out.devCode = issued.devCode;
    res.status(201).json(out);
  } catch (err) {
    if (err && err.code === '23505') return res.status(409).json({ error: 'An account with this email already exists' });
    console.error('[auth] register error:', err.message);
    res.status(500).json({ error: 'Could not create account' });
  }
});

// POST /api/auth/verify-email — finish sign-up with the 6-digit code from the email. This is the only way a
// password account gets a sign-in token for the first time.
router.post('/verify-email', async (req, res) => {
  try {
    const email = normalizeEmail((req.body || {}).email || '');
    const code = String((req.body || {}).code || '').replace(/\D/g, '');
    if (!email || code.length !== 6) return res.status(400).json({ error: 'Enter the 6-digit code from your email.' });

    const found = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    const user = found.rows[0];
    if (!user) return res.status(400).json({ error: 'That code is not correct.' });
    if (user.status === 'blocked') return res.status(403).json({ error: BLOCKED_MESSAGE });
    if (user.email_verified) return res.status(400).json({ error: 'This email is already confirmed. Please sign in.' });
    if (!user.email_code_hash || !user.email_code_expires || new Date(user.email_code_expires) < new Date()) {
      return res.status(400).json({ error: 'That code has expired. Tap “Send a new code”.', expired: true });
    }

    // Count the try first (atomically) so parallel guesses can't beat the limit.
    const tried = await pool.query(
      'UPDATE users SET email_code_attempts = email_code_attempts + 1 WHERE id = $1 AND email_code_attempts < $2 RETURNING email_code_attempts',
      [user.id, MAX_ATTEMPTS]);
    if (!tried.rows.length) return res.status(429).json({ error: 'Too many wrong tries. Tap “Send a new code”.', expired: true });

    if (!codeMatches(user.id, code, user.email_code_hash)) {
      const left = MAX_ATTEMPTS - tried.rows[0].email_code_attempts;
      return res.status(400).json({ error: left > 0 ? `That code is not correct. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong tries. Tap “Send a new code”.', expired: left <= 0 });
    }

    const { rows } = await pool.query(
      `UPDATE users SET email_verified = true, email_code_hash = NULL, email_code_expires = NULL, email_code_attempts = 0,
              last_login_at = now(), updated_at = now() WHERE id = $1 RETURNING *`, [user.id]);
    const verified = rows[0];
    require('../lib/userStatus').forget(verified.id);
    notify(pool, verified.id, { kind: 'welcome', title: "Welcome to Will's Tech Store", body: 'Your email is confirmed. Add your phone number and delivery address so checkout takes one tap.', link: '/account' });
    const token = signToken({ id: verified.id, role: verified.role, email: verified.email });
    res.json({ token, user: publicUser(verified) });
  } catch (err) {
    console.error('[auth] verify-email error:', err.message);
    res.status(500).json({ error: 'Could not confirm your email' });
  }
});

// POST /api/auth/resend-verification — send a new code (once a minute). Always answers the same way, so it can't
// be used to find out which emails have accounts.
router.post('/resend-verification', async (req, res) => {
  try {
    const email = normalizeEmail((req.body || {}).email || '');
    if (!email) return res.status(400).json({ error: 'email is required' });
    const generic = { ok: true, message: 'If that email is waiting to be confirmed, a new code has been sent.' };
    const { rows } = await pool.query(`SELECT * FROM users WHERE email = $1 AND email_verified = false AND status <> 'blocked'`, [email]);
    if (!rows.length) return res.json(generic);
    const issued = await issueCode(rows[0]);
    if (issued.error) return res.status(503).json({ error: issued.error + ' Please try again in a moment.' });
    const out = { ...generic };
    if (issued.cooldown) out.retryAfter = issued.cooldown;
    if (issued.devCode && isLocalDevRequest(req)) out.devCode = issued.devCode;
    res.json(out);
  } catch (err) {
    console.error('[auth] resend-verification error:', err.message);
    res.status(500).json({ error: 'Could not send a new code' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'email and password are required' });
    }

    const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [normalizeEmail(email)]);
    const user = rows[0];
    if (!user) return res.status(401).json({ error: 'Invalid email or password' });
    if (!user.password_hash) {
      return res.status(401).json({ error: 'This account uses Google to sign in. Please tap “Continue with Google”.' });
    }

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: 'Invalid email or password' });
    if (user.status === 'blocked') return res.status(403).json({ error: BLOCKED_MESSAGE });

    // Correct password, but the email was never confirmed: send a fresh code and ask for it instead of signing in.
    if (!user.email_verified && user.role !== 'admin') {
      if (!emailSignupOn()) {
        return res.status(403).json({ error: 'Your email has not been confirmed yet, and we cannot send codes right now. Please tap “Continue with Google” and choose the Google account with this email address.', useGoogle: true });
      }
      const issued = await issueCode(user);
      const out = { needsVerification: true, email: user.email, sent: !!issued.sent || !!issued.cooldown,
        error: 'Please confirm your email address to sign in.' };
      if (issued.devCode && isLocalDevRequest(req)) out.devCode = issued.devCode;
      return res.status(403).json(out);
    }

    pool.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]).catch(() => {});
    const token = signToken({ id: user.id, role: user.role, email: user.email });
    res.json({ token, user: publicUser(user) });
  } catch (err) {
    console.error('[auth] login error:', err.message);
    res.status(500).json({ error: 'Could not log in' });
  }
});

router.get('/me', requireAuth, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'User not found' });
    res.json({ user: publicUser(rows[0]) });
  } catch (err) {
    res.status(500).json({ error: 'Could not load account' });
  }
});

// PUT /api/auth/me — update the logged-in user's own profile (name/phone).
router.put('/me', requireAuth, async (req, res) => {
  try {
    const { name, phone } = req.body || {};
    if (name !== undefined && (!name || String(name).trim().length < 2)) {
      return res.status(400).json({ error: 'Name must be at least 2 characters' });
    }
    const { rows } = await pool.query(
      `UPDATE users SET
         name = COALESCE($1, name),
         phone = COALESCE($2, phone),
         updated_at = now()
       WHERE id = $3 RETURNING *`,
      [name ? String(name).trim() : null, phone !== undefined ? phone : null, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'User not found' });
    res.json({ user: publicUser(rows[0]) });
  } catch (err) {
    console.error('[auth] update profile error:', err.message);
    res.status(500).json({ error: 'Could not update profile' });
  }
});

// PUT /api/auth/me/password — change the logged-in user's own password.
router.put('/me/password', requireAuth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'currentPassword and newPassword are required' });
    }
    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters' });
    }

    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'User not found' });

    if (!rows[0].password_hash) return res.status(400).json({ error: 'Your account signs in with Google, so there is no password to change.' });
    const ok = await bcrypt.compare(currentPassword, rows[0].password_hash);
    if (!ok) return res.status(401).json({ error: 'Current password is incorrect' });

    const hash = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2', [hash, req.user.id]);
    res.json({ ok: true });
  } catch (err) {
    console.error('[auth] change password error:', err.message);
    res.status(500).json({ error: 'Could not update password' });
  }
});

// DELETE /api/auth/me — permanently delete the logged-in user's account.
// Addresses, payment methods and wishlist items cascade-delete via their
// foreign keys; past orders are kept for business records but their
// user_id is cleared (ON DELETE SET NULL) so they're no longer linked to
// a person.
router.delete('/me', requireAuth, async (req, res) => {
  try {
    await pool.query('DELETE FROM users WHERE id = $1', [req.user.id]);
    res.json({ ok: true });
  } catch (err) {
    console.error('[auth] delete account error:', err.message);
    res.status(500).json({ error: 'Could not delete account' });
  }
});

// POST /api/auth/forgot-password — request a reset link.
// Always returns a generic success message, whether or not the email is
// registered, so this endpoint can't be used to check which emails have
// accounts. The token is a random value; only its SHA-256 hash is stored,
// so a leaked database doesn't expose usable tokens.
//
// NOTE: no email-sending provider is wired up yet, so the link can't
// actually reach the customer's inbox in production. Plug in a provider
// (Resend, SendGrid, Mailgun, etc.) in the block marked below when you're
// ready — until then this only helps in development, where the link is
// returned directly in the response so you can test the flow.
function isLocalDevRequest(req) {
  if (process.env.NODE_ENV !== 'development') return false;
  const addr = req.socket && req.socket.remoteAddress || '';
  const loopback = addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
  const proxied = !!(req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.headers['forwarded'] || req.headers['x-forwarded-host']);
  const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '');
  return loopback && !proxied && localHost;
}

router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body || {};
    if (!email) return res.status(400).json({ error: 'email is required' });

    const { rows } = await pool.query(`SELECT id, name, email FROM users WHERE email = $1 AND status <> 'blocked'`, [normalizeEmail(email)]);
    const genericResponse = { ok: true, message: 'If an account exists for that email, a reset link has been sent.' };

    if (!rows.length) return res.json(genericResponse);

    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const expires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await pool.query(
      'UPDATE users SET reset_token_hash = $1, reset_token_expires = $2 WHERE id = $3',
      [tokenHash, expires, rows[0].id]
    );

    const resetLink = `${req.protocol}://${req.get('host')}/reset-password?token=${token}`;

    // ── Plug in a real email provider here ────────────────────────────
    // Example with a provider's SDK:
    //   await emailProvider.send({ to: email, subject: 'Reset your password', ... resetLink ... });
    if (process.env.NODE_ENV === 'development') console.log(`[auth] Password reset link for ${email}: ${resetLink}`);
    sendResetEmail({ to: rows[0].email, name: rows[0].name, link: resetLink });

    // SECURITY: the reset link is the only thing protecting the account, so it must never
    // be returned to a remote caller. It is only echoed back when the server is explicitly in
    // development mode AND the request really comes from this machine (not via a proxy / public host).
    if (isLocalDevRequest(req)) {
      return res.json({ ...genericResponse, devResetLink: resetLink });
    }
    res.json(genericResponse);
  } catch (err) {
    console.error('[auth] forgot-password error:', err.message);
    res.status(500).json({ error: 'Could not process request' });
  }
});

// POST /api/auth/reset-password — complete a reset using the token from
// the emailed (or, in development, returned) link.
router.post('/reset-password', async (req, res) => {
  try {
    const { token, newPassword } = req.body || {};
    if (!token || !newPassword) {
      return res.status(400).json({ error: 'token and newPassword are required' });
    }
    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const { rows } = await pool.query(
      'SELECT id FROM users WHERE reset_token_hash = $1 AND reset_token_expires > now()',
      [tokenHash]
    );
    if (!rows.length) {
      return res.status(400).json({ error: 'This reset link is invalid or has expired' });
    }

    const hash = await bcrypt.hash(newPassword, 10);
    await pool.query(
      'UPDATE users SET password_hash = $1, reset_token_hash = NULL, reset_token_expires = NULL, updated_at = now() WHERE id = $2',
      [hash, rows[0].id]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error('[auth] reset-password error:', err.message);
    res.status(500).json({ error: 'Could not reset password' });
  }
});

module.exports = router;
