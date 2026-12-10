const { verifyToken } = require('../utils/jwt');
const { getAccess } = require('../lib/userStatus');

function getTokenFromRequest(req) {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) return header.slice(7);
  if (req.cookies && req.cookies.token) return req.cookies.token;
  return null;
}

const BLOCKED_MESSAGE = 'This account has been suspended. Please contact the store if you think this is a mistake.';

// Checks the token, then the user's CURRENT state in the database (deleted, blocked, role changed).
// Resolves to { user } on success, or { status, error } when the request must be refused.
async function resolve(req) {
  const token = getTokenFromRequest(req);
  if (!token) return { status: 401, error: 'Not authenticated' };
  let decoded;
  try { decoded = verifyToken(token); } catch (e) { return { status: 401, error: 'Invalid or expired session' }; }
  let access;
  try { access = await getAccess(decoded.id); } catch (e) { return { status: 503, error: 'Could not verify your session. Please try again.' }; }
  if (!access) return { status: 401, error: 'Invalid or expired session' };            // account was deleted
  if (access.status === 'blocked') return { status: 401, error: BLOCKED_MESSAGE, blocked: true };
  // Nobody gets in until their email address is confirmed (admins and Google accounts are already verified).
  if (!access.email_verified && access.role !== 'admin') {
    return { status: 403, error: 'Please confirm your email address to continue.', needsVerification: true };
  }
  // role comes from the database, not from the (possibly old) token
  return { user: { ...decoded, role: access.role } };
}

// Attaches req.user if a valid token is present; never blocks the request.
async function optionalAuth(req, res, next) {
  try {
    const r = await resolve(req);
    if (r.user) req.user = r.user;
  } catch (e) { /* treat as logged out */ }
  next();
}

// Requires a valid token for any logged-in, non-blocked user (customer or admin).
async function requireAuth(req, res, next) {
  try {
    const r = await resolve(req);
    if (!r.user) return res.status(r.status).json({ error: r.error, blocked: !!r.blocked, needsVerification: !!r.needsVerification });
    req.user = r.user;
    next();
  } catch (e) { next(e); }
}

// Requires a valid token AND role === 'admin'.
async function requireAdmin(req, res, next) {
  try {
    const r = await resolve(req);
    if (!r.user) return res.status(r.status).json({ error: r.error });
    if (r.user.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
    req.user = r.user;
    next();
  } catch (e) { next(e); }
}

module.exports = { optionalAuth, requireAuth, requireAdmin, BLOCKED_MESSAGE };
