// resetEmail.js — the password-reset email (used by "Forgot password" and by the admin's "Send reset link").
const mailer = require('./mailer');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function sendResetEmail({ to, name, link }) {
  if (!mailer.isConfigured()) return { sent: false, error: 'Email sending is not set up yet.' };
  const first = esc(String(name || 'there').split(' ')[0]);
  const text = `Hi ${String(name || 'there').split(' ')[0]},\n\nUse this link to choose a new password (valid for 1 hour):\n${link}\n\nIf you did not ask for this, you can ignore this email.\n\nWill's Tech Store`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px"><h2 style="margin:0 0 12px">Reset your password</h2><p>Hi ${first}, use the button below to choose a new password. The link works for 1 hour.</p><p style="margin:24px 0"><a href="${esc(link)}" style="background:#ff9a1f;color:#1c1540;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:bold">Choose a new password</a></p><p style="color:#666;font-size:13px">If you did not ask for this, you can ignore this email. Nothing changes until you use the link.</p></div>`;
  try { await mailer.sendMail({ to, subject: 'Reset your Will\'s Tech Store password', text, html }); return { sent: true }; }
  catch (e) { console.error('[auth] reset email failed:', e.message); return { sent: false, error: 'We could not send the email right now.' }; }
}
module.exports = { sendResetEmail };
