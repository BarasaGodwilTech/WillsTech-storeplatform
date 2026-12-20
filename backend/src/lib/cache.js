// cache.js — tiny in-process cache with "single flight" loading.
//
// Why: the storefront's public pages and API answers are identical for every visitor, but used to be rebuilt from the
// database on every request. With single flight, 500 visitors arriving in the same moment trigger ONE database query;
// the other 499 wait for that answer and share it.
//
// This cache lives in the memory of one Node process. If you run several processes or servers, each keeps its own copy
// (that is fine: every entry has a short life, and a write on one server clears that server's copy immediately).
function createCache({ ttlMs = 30000, max = 500 } = {}) {
  const store = new Map();      // key -> { value, at }
  const inflight = new Map();   // key -> Promise

  async function get(key, loader, ttl) {
    const life = ttl === undefined ? ttlMs : ttl;
    const hit = store.get(key);
    if (hit && Date.now() - hit.at < life) return hit.value;
    if (inflight.has(key)) return inflight.get(key);
    const p = (async () => {
      try {
        const value = await loader();
        store.set(key, { value, at: Date.now() });
        if (store.size > max) store.delete(store.keys().next().value);   // drop the oldest entry
        return value;
      } catch (e) {
        if (hit) return hit.value;     // the database hiccuped: serve the last good copy instead of an error page
        throw e;
      } finally { inflight.delete(key); }
    })();
    inflight.set(key, p);
    return p;
  }

  return {
    get,
    delete: (key) => store.delete(key),
    clear: () => store.clear(),
    clearPrefix: (prefix) => { for (const k of store.keys()) if (String(k).startsWith(prefix)) store.delete(k); },
    size: () => store.size,
  };
}

module.exports = { createCache };
