// emailVerify.js — 6-digit email confirmation codes.
// Only a keyed hash of the code is stored (never the code itself). Codes expire after 15 minutes, allow 5 wrong
// tries, and a new one can be requested once a minute.
const crypto = require('crypto');
const { pool } = require('../db');
const mailer = require('./mailer');

const CODE_TTL_MIN = 15;
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_S = 60;

function hashCode(userId, code) {
  const secret = process.env.JWT_SECRET || 'dev-secret';
  return crypto.createHmac('sha256', secret).update(`${userId}:${code}`).digest('hex');
}

function codeMatches(userId, code, storedHash) {
  if (!storedHash) return false;
  const a = Buffer.from(hashCode(userId, code), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function emailBody(name, code) {
  const first = escapeHtml(String(name || '').trim().split(/\s+/)[0] || 'there');
  const text = `Hi ${String(name || '').trim().split(/\s+/)[0] || 'there'},\n\nYour Will's Tech Store verification code is: ${code}\n\nIt expires in ${CODE_TTL_MIN} minutes. If you didn't try to create an account, you can ignore this email.\n\nWill's Tech Store`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1b1233">
  <h2 style="margin:0 0 12px;color:#2a1262">Confirm your email</h2>
  <p>Hi ${first},</p>
  <p>Enter this code on Will's Tech Store to confirm your email address:</p>
  <p style="font-size:34px;letter-spacing:8px;font-weight:700;background:#f1edfa;border-radius:10px;padding:14px 0;text-align:center;margin:18px 0">${code}</p>
  <p style="color:#555">It expires in ${CODE_TTL_MIN} minutes. If you didn't try to create an account, you can ignore this email.</p>
  <p style="color:#888;font-size:12px">Will's Tech Store · Kampala &amp; Mbale, Uganda</p></div>`;
  return { text, html };
}

// Creates a fresh code for the user and emails it.
// Returns { sent, cooldown?, error?, devCode? }. `sent:false` with `cooldown` means a code was sent a moment ago.
async function issueCode(user, { respectCooldown = true } = {}) {
  if (respectCooldown && user.email_code_sent_at) {
    const waited = (Date.now() - new Date(user.email_code_sent_at).getTime()) / 1000;
    if (waited < RESEND_COOLDOWN_S) return { sent: false, cooldown: Math.ceil(RESEND_COOLDOWN_S - waited) };
  }

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await pool.query(
    `UPDATE users SET email_code_hash = $1, email_code_expires = now() + ($2 || ' minutes')::interval,
            email_code_attempts = 0, email_code_sent_at = now() WHERE id = $3`,
    [hashCode(user.id, code), String(CODE_TTL_MIN), user.id]
  );

  if (!mailer.isConfigured()) {
    if (process.env.NODE_ENV === 'development') {
      console.log(`[auth] (dev, no SMTP configured) email code for ${user.email}: ${code}`);
      return { sent: true, devCode: code };
    }
    console.error('[auth] Cannot send verification code: SMTP_* settings are missing in backend/.env');
    await pool.query('UPDATE users SET email_code_sent_at = NULL WHERE id = $1', [user.id]);
    return { sent: false, error: 'Email sending is not set up yet.' };
  }

  try {
    const { text, html } = emailBody(user.name, code);
    await mailer.sendMail({ to: user.email, subject: `${code} is your Will's Tech Store verification code`, text, html });
    return { sent: true };
  } catch (e) {
    console.error('[auth] verification email failed:', e.message);
    await pool.query('UPDATE users SET email_code_sent_at = NULL WHERE id = $1', [user.id]);
    return { sent: false, error: 'We could not send the email right now.' };
  }
}

module.exports = { issueCode, codeMatches, MAX_ATTEMPTS, CODE_TTL_MIN, RESEND_COOLDOWN_S };
