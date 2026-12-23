/**
 * utils.js — shared helpers for every page. Exposes the WT namespace.
 * Loaded after api-config.js and site.js.
 */
(function () {
  'use strict';
  // <html data-abs> (used by the 404 page) forces absolute paths because it can be served from any URL depth.
  // Clean URLs: every page lives at a root path (/shop, /cart, /product/<name>-<id>), so ALL links and assets are root-absolute.
  const WT = (window.WT = window.WT || {});
  WT.isSub = true;
  WT.root = '/';
  // WT.page('/shop?x=1') -> '/shop?x=1' ; WT.page('index.html') -> '/'. Accepts names with or without .html.

  // ── Arrival dates ("arrives N to M days after you order") ──────────────────────
  // Products store a number of DAYS, so every customer sees THEIR OWN dates counted from the day they order. Dates are plain
  // 'YYYY-MM-DD' strings in Uganda's time zone, the same rule the server uses when it saves the promise on an order.
  WT.today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  WT.addDays = (ymd, n) => { const [y, m, d] = String(ymd).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const hasDays = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
  WT.arrival = (minDays, maxDays, from) => {
    if (!hasDays(minDays) && !hasDays(maxDays)) return null;
    const lo = hasDays(minDays) ? Number(minDays) : Number(maxDays), hi = Math.max(lo, hasDays(maxDays) ? Number(maxDays) : lo), day = from || WT.today();
    return { from: WT.addDays(day, lo), to: WT.addDays(day, hi), minDays: lo, maxDays: hi };
  };
  // Products in a cart: the order arrives together, when its slowest item does. Items with no delivery time do not delay it.
  WT.arrivalFor = (products, from) => {
    const timed = products.filter((p) => p && (hasDays(p.leadMinDays) || hasDays(p.leadMaxDays)));
    if (!timed.length) return null;
    const lo = Math.max(...timed.map((p) => (hasDays(p.leadMinDays) ? Number(p.leadMinDays) : Number(p.leadMaxDays))));
    const hi = Math.max(...timed.map((p) => (hasDays(p.leadMaxDays) ? Number(p.leadMaxDays) : Number(p.leadMinDays))));
    return WT.arrival(lo, Math.max(lo, hi), from);
  };
  // "Tue 5 Jan", or "Tue 5 Jan 2027" when the year matters. Works on the date itself, so the visitor's own time zone never shifts it.
  const fmtDay = (ymd, withYear) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC', ...(withYear ? { year: 'numeric' } : {}) });
  WT.fmtDay = fmtDay;
  // "Tue 5 Jan to Wed 20 Jan" (one date when they are the same day). Years are added only when the window crosses a year or is not this year.
  WT.fmtWindow = (w, joiner) => {
    if (!w) return '';
    const yr = WT.today().slice(0, 4), y = w.from.slice(0, 4) !== yr || w.to.slice(0, 4) !== yr;
    return w.from === w.to ? fmtDay(w.from, y) : `${fmtDay(w.from, y)} ${joiner || '–'} ${fmtDay(w.to, y)}`;
  };
  WT.arrivalSentence = (w) => (!w ? '' : w.from === w.to ? `Arrives on ${fmtDay(w.from, w.from.slice(0, 4) !== WT.today().slice(0, 4))}` : `Arrives between ${WT.fmtWindow(w, 'and')}`);
  // "15 to 30 days", "7 days", "same day"
  WT.leadWords = (w) => (!w ? '' : w.minDays === 0 && w.maxDays === 0 ? 'same day' : w.minDays === w.maxDays ? `${w.maxDays} day${w.maxDays === 1 ? '' : 's'}` : `${w.minDays} to ${w.maxDays} days`);

  WT.page = (file) => {
    const m = /^\/?(?:pages\/)?([^?#]*?)(?:\.html)?([?#].*)?$/.exec(String(file || ''));
    const base = m && m[1] !== 'index' ? m[1] : '';
    return '/' + base + ((m && m[2]) || '');
  };
  // Which page are we on? 'index', 'shop', 'product', 'cart' ...
  WT.here = (location.pathname.replace(/\/+$/, '').split('/')[1] || 'index').replace(/\.html$/, '').toLowerCase();
  // Same rule as the server (backend/src/lib/pages.js): short, whole words only. The id at the end is what identifies the product.
  const baseSlug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  WT.slug = (name) => {
    let t = baseSlug(String(name || '').split(/\s[-–—]\s|[,|(]/)[0]) || baseSlug(name);
    if (t.length > 60) { t = t.slice(0, 60); const i = t.lastIndexOf('-'); if (i > 15) t = t.slice(0, i); }
    return t.replace(/-+$/, '');
  };
  WT.productPath = (p) => { const s = WT.slug(p.name); return '/product/' + (s ? s + '-' : '') + encodeURIComponent(p.id); };
  // Product id from the current URL (/product/some-name-123456) with a fallback for old ?id= links.
  WT.productIdFromUrl = () => { if (window.__PRODUCT_ID__) return window.__PRODUCT_ID__; const m = /\/product\/(?:[^/]*-)?(\d+)\/?$/.exec(location.pathname); return m ? m[1] : new URLSearchParams(location.search).get('id'); };
  WT.waLink = (text) => `https://wa.me/${(window.SITE && SITE.whatsapp) || '256751924844'}${text ? '?text=' + encodeURIComponent(text) : ''}`;
  // Same rule as the server's category addresses (/shop/<slug>).
  WT.catSlug = (s) => String(s || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  // Share something with a friend. NO phone number in the address, so WhatsApp opens its "choose a chat" screen
  // (waLink above is for messaging the STORE, so it always goes to the store's number).
  WT.waShare = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;
  // Phones and tablets: open the device's own share sheet (WhatsApp, Telegram, SMS, Instagram…). Returns false when unsupported.
  WT.nativeShare = async (data) => {
    if (!navigator.share) return false;
    try { await navigator.share(data); return true; } catch (e) { return e && e.name === 'AbortError'; }   // closing the sheet is not an error
  };

  // ── Formatting ─────────────────────────────────────────
  window.formatPrice = function formatPrice(amount) {
    const n = Number(amount);
    if (isNaN(n)) return 'UGX 0';
    return 'UGX ' + n.toLocaleString('en-UG', { maximumFractionDigits: 0 });
  };
  window.escapeHTML = function escapeHTML(v) {
    return String(v === null || v === undefined ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  const esc = window.escapeHTML;
  WT.cap = (s) => String(s || '').replace(/(^|[\s-])\w/g, (m) => m.toUpperCase());
  WT.date = (d, opts) => new Date(d).toLocaleDateString('en-UG', opts || { day: 'numeric', month: 'short', year: 'numeric' });
  WT.time = (d) => new Date(d).toLocaleTimeString('en-UG', { hour: 'numeric', minute: '2-digit' });

  // ── Images ─────────────────────────────────────────────
  // Product photos were saved as absolute GitHub URLs; the same files ship in /public/images/products,
  // so prefer the local copy (fast, offline-friendly) and fall back to the original URL if it is missing.
  WT.img = function (url) {
    if (!url) return WT.root + 'IMAGES/logo-mark-phone-purple.svg';
    const m = /\/public\/images\/products\/([^/?#]+)$/.exec(url);
    if (m) return WT.root + 'public/images/products/' + m[1];
    if (/^(https?:|data:|blob:)/.test(url)) return url;
    return WT.root + String(url).replace(/^\//, '');
  };
  // Small copy for product cards (made automatically at upload as "name-sm.webp"). Older photos have none, so keep their URL.
  WT.thumb = function (url) {
    const full = WT.img(url);
    return /\.webp(\?.*)?$/i.test(full) && !/-sm\.webp/i.test(full) && !/IMAGES\//.test(full) ? full.replace(/\.webp/i, '-sm.webp') : full;
  };
  WT.imgOriginal = (url) => (url && /^https?:/.test(url) ? url : '');
  // Fade images in once they have loaded (CSS shows a shimmer behind them until then).
  const fitHero = (i) => { if (i.classList.contains('hs-img') && i.naturalWidth && Math.abs(i.naturalWidth / i.naturalHeight - 1) > 0.12) i.classList.add('fit'); };
  document.addEventListener('load', (e) => { if (e.target && e.target.tagName === 'IMG') { e.target.classList.add('is-loaded'); fitHero(e.target); } }, true);
  WT.markLoaded = (root) => (root || document).querySelectorAll('img').forEach((i) => { if (i.complete && i.naturalWidth) { i.classList.add('is-loaded'); fitHero(i); } });
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!img || img.tagName !== 'IMG') return;
    if (img.dataset.fallback && !img.dataset.triedFallback) { img.dataset.triedFallback = '1'; img.src = img.dataset.fallback; return; }
    if (!img.dataset.placeholder) { img.dataset.placeholder = '1'; img.src = WT.root + 'IMAGES/logo-mark-phone-purple.svg'; img.classList.add('img-missing', 'is-loaded'); }
  }, true);

  // ── DOM / timing ───────────────────────────────────────
  window.createElement = (tag, cls, html) => { const el = document.createElement(tag); if (cls) el.className = cls; if (html !== undefined) el.innerHTML = html; return el; };
  window.debounce = (fn, ms) => { let t; return function (...a) { clearTimeout(t); t = setTimeout(() => fn.apply(this, a), ms); }; };
  window.lazyLoadImages = function () {
    const imgs = document.querySelectorAll('img[data-src]');
    imgs.forEach((i) => { i.src = i.dataset.src; i.removeAttribute('data-src'); });
  };

  // Run fn once products are loaded (immediately if they already are).
  const queue = [];
  WT.productsReady = false;
  // When the catalogue is already loaded (cached visit) the callback is deferred to a microtask, so it runs only AFTER the calling
  // page script has finished evaluating (otherwise a page's later `const` declarations are not initialised yet and it crashes).
  WT.ready = (fn) => {
    if (!WT.productsReady) { queue.push(fn); return; }
    Promise.resolve().then(() => { try { fn(); } catch (e) { console.error(e); } });
  };
  WT._flush = () => { WT.productsReady = true; while (queue.length) { try { queue.shift()(); } catch (e) { console.error(e); } } };

  // ── Icons ──────────────────────────────────────────────
  WT.stars = function (rating) {
    const r = Number(rating) || 0; let h = '';
    for (let i = 1; i <= 5; i++) h += i <= Math.floor(r + 0.25) ? '<i class="fa-solid fa-star"></i>' : (i - r < 1 && i - r > 0.25 ? '<i class="fa-solid fa-star-half-stroke"></i>' : '<i class="fa-solid fa-star off"></i>');
    return `<span class="stars" aria-hidden="true">${h}</span>`;
  };
  WT.categoryIcon = (c) => ({ smartphones: 'fa-mobile-screen', phones: 'fa-mobile-screen', laptops: 'fa-laptop', tablets: 'fa-tablet-screen-button', audio: 'fa-headphones', accessories: 'fa-plug', gaming: 'fa-gamepad', cameras: 'fa-camera', wearables: 'fa-clock' }[String(c || '').toLowerCase()] || 'fa-box');

  // ── Toasts ─────────────────────────────────────────────
  window.showNotification = function (message, type, action) {
    type = type || 'info';
    let stack = document.querySelector('.toast-stack');
    if (!stack) { stack = createElement('div', 'toast-stack'); stack.setAttribute('aria-live', 'polite'); document.body.appendChild(stack); }
    const icon = { success: 'fa-circle-check', error: 'fa-circle-exclamation', info: 'fa-circle-info' }[type] || 'fa-circle-info';
    const t = createElement('div', 'wt-toast ' + type);
    const kill = () => { t.classList.add('leaving'); setTimeout(() => t.remove(), 300); };
    t.setAttribute('role', type === 'error' ? 'alert' : 'status');
    t.innerHTML = `<i class="fa-solid ${icon}" aria-hidden="true"></i><span>${esc(message)}</span>` + (action ? (action.onClick ? `<button type="button" class="wt-toast-action">${esc(action.label)}</button>` : `<a class="wt-toast-action" href="${esc(action.href)}">${esc(action.label)}</a>`) : '');
    if (action && action.onClick) t.querySelector('.wt-toast-action').addEventListener('click', (e) => { e.stopPropagation(); action.onClick(); kill(); });
    stack.appendChild(t);
    while (stack.children.length > 3) stack.firstChild.remove();
    t.addEventListener('click', (e) => { if (!e.target.closest('a')) kill(); });
    setTimeout(kill, action ? 6000 : 3200);
  };

  // ── Wishlist button state (heart icon) ─────────────────
  WT.setWishlistState = function (productId, isIn) {
    document.querySelectorAll(`.wishlist-btn[data-product-id="${productId}"], .wishlist-btn-detail[data-product-id="${productId}"]`).forEach((btn) => {
      btn.classList.toggle('active', !!isIn);
      const i = btn.querySelector('i.fa-heart');
      if (i) i.className = (isIn ? 'fa-solid' : 'fa-regular') + ' fa-heart';
      const label = btn.querySelector('.wl-label');
      if (label) label.textContent = isIn ? 'Saved to wishlist' : 'Save to wishlist';
      btn.setAttribute('aria-pressed', isIn ? 'true' : 'false');
    });
  };

  // ── Recently viewed ────────────────────────────────────
  const RV = 'willstech-recently-viewed';
  WT.recent = {
    get() { try { return JSON.parse(localStorage.getItem(RV) || '[]'); } catch (e) { return []; } },
    add(id) { try { const a = this.get().filter((x) => String(x) !== String(id)); a.unshift(id); localStorage.setItem(RV, JSON.stringify(a.slice(0, 12))); } catch (e) { /* ignore */ } },
  };

  // ── "Is this a clean studio shot?" (for picking hero images) ──
  const cleanCache = new Map();
  WT.isCleanImage = function (url) {
    if (cleanCache.has(url)) return cleanCache.get(url);
    const p = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const n = 24, c = document.createElement('canvas'); c.width = c.height = n;
          const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, n, n);
          const d = g.getImageData(0, 0, n, n).data; let sum = 0, cnt = 0, min = 255;
          for (let i = 0; i < n; i++) for (const [x, y] of [[i, 0], [i, n - 1], [0, i], [n - 1, i]]) {
            const k = (y * n + x) * 4; const lum = (d[k] + d[k + 1] + d[k + 2]) / 3; sum += lum; cnt++; if (lum < min) min = lum;
          }
          resolve(sum / cnt > 238 && min > 205);
        } catch (e) { resolve(false); }
      };
      img.onerror = () => resolve(false);
      setTimeout(() => resolve(false), 2500);   // a slow or stalled photo must never hold the home banner back
      img.src = url;
    });
    cleanCache.set(url, p); return p;
  };
})();
