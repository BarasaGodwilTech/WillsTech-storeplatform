// emailCheck.js — cheap, honest checks for sign-ups until real email verification exists.
// These do NOT prove an inbox exists (only a verification email or Google sign-in can do that).
// They stop typos, obvious junk and throw-away inbox services.

const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

// Throw-away / disposable inbox providers. Extend freely: one domain per entry, lower case.
const DISPOSABLE = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamail.biz', 'guerrillamail.de',
  'sharklasers.com', 'grr.la', 'pokemail.net', 'spam4.me', '10minutemail.com', '10minutemail.net', '10minemail.com',
  'tempmail.com', 'temp-mail.org', 'temp-mail.io', 'tempmail.net', 'tempmailo.com', 'tempail.com', 'tempinbox.com',
  'throwawaymail.com', 'trashmail.com', 'trashmail.net', 'trashmail.de', 'trash-mail.com', 'yopmail.com', 'yopmail.net',
  'yopmail.fr', 'getnada.com', 'nada.email', 'maildrop.cc', 'mailnesia.com', 'mintemail.com', 'mohmal.com', 'moakt.com',
  'dispostable.com', 'fakeinbox.com', 'fakemailgenerator.com', 'emailondeck.com', 'getairmail.com', 'spamgourmet.com',
  'mytemp.email', 'burnermail.io', 'discard.email', 'discardmail.com', 'dropmail.me', 'mailcatch.com', 'mailnull.com',
  'mailtemp.info', 'minuteinbox.com', 'inboxkitten.com', 'emailfake.com', 'fakemail.net', 'tmail.ws', 'tmpmail.org',
  'tmpmail.net', 'harakirimail.com', 'jetable.org', 'spambox.us', 'spamex.com', 'tempr.email', 'anonbox.net',
  'mail.tm', 'guerrillamailblock.com', 'cuvox.de', 'armyspy.com', 'dayrep.com', 'einrot.com',
  'fleckens.hu', 'gustr.com', 'jourrapide.com', 'rhyta.com', 'superrito.com', 'teleworm.us', 'example.com', 'example.org',
  'test.com', 'test.test', 'email.com.invalid',
]);

function normalizeEmail(v) {
  return String(v == null ? '' : v).trim().toLowerCase();
}

function domainOf(email) {
  const i = email.lastIndexOf('@');
  return i < 0 ? '' : email.slice(i + 1);
}

function isDisposable(email) {
  const d = domainOf(normalizeEmail(email));
  if (!d) return false;
  if (DISPOSABLE.has(d)) return true;
  // sub-domains of a listed provider (x.mailinator.com)
  return [...DISPOSABLE].some((x) => d.endsWith('.' + x));
}

// Returns { ok: true, email } or { ok: false, error }.
function checkEmail(raw) {
  const email = normalizeEmail(raw);
  if (!email || email.length > 254) return { ok: false, error: 'Please enter a valid email address.' };
  if (!EMAIL_RE.test(email)) return { ok: false, error: 'That email address does not look right.' };
  const local = email.slice(0, email.lastIndexOf('@'));
  if (local.length > 64) return { ok: false, error: 'That email address does not look right.' };
  const tld = domainOf(email).split('.').pop();
  if (tld.length < 2) return { ok: false, error: 'That email address does not look right.' };
  if (isDisposable(email)) return { ok: false, error: 'Temporary email addresses are not accepted. Please use your real email, or continue with Google.' };
  return { ok: true, email };
}

module.exports = { checkEmail, isDisposable, normalizeEmail };
