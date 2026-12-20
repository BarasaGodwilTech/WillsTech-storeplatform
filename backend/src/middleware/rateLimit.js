// Small in-memory rate limiter (per IP).
//
// Good for ONE server process. If you run several processes/servers, each counts separately (so the real limit is
// multiplied); put a shared limiter in front (nginx `limit_req`, Cloudflare rules) or swap this for Redis.
//
// Note for Uganda: many mobile users share one public IP (carrier-grade NAT), so limits on READ traffic are deliberately generous.
function rateLimit({ windowMs = 60000, max = 60, message = 'Too many requests', maxKeys = 100000, skip } = {}) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, Math.min(windowMs, 60000)).unref();

  return function limiter(req, res, next) {
    if (skip && skip(req)) return next();
    const now = Date.now();
    const key = req.ip;
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) {
      if (!entry && hits.size >= maxKeys) return next();     // under a flood of fake IPs, protect memory first
      entry = { count: 0, reset: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    res.setHeader('X-RateLimit-Limit', max);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, max - entry.count));
    if (entry.count > max) {
      res.setHeader('Retry-After', Math.ceil((entry.reset - now) / 1000));
      return res.status(429).json({ error: message });
    }
    next();
  };
}
module.exports = { rateLimit };
