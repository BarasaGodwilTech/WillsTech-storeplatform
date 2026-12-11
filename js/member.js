/* member.js — for signed-in customers only: the notification bell and the one-time "finish setting up" form. */
(function () {
  'use strict';
  const TOKEN = 'willstech_token';
  const tok = () => { try { return localStorage.getItem(TOKEN); } catch (e) { return null; } };
  const api = (p, o) => window.apiFetch(p, o);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ago = (d) => { const s = Math.max(1, (Date.now() - new Date(d)) / 1000); if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + ' min ago'; if (s < 86400) return Math.floor(s / 3600) + ' h ago'; return Math.floor(s / 86400) + ' d ago'; };
  const ICON = { order: 'fa-box', welcome: 'fa-hand-sparkles', info: 'fa-bell' };

  // ── Notification bell ─────────────────────────────────────────────
  const box = document.getElementById('notif'), btn = document.getElementById('notif-btn'),
        badge = document.getElementById('notif-badge'), panel = document.getElementById('notif-panel');
  let items = [];
  const setBadge = (n) => { if (!badge) return; badge.hidden = !n; badge.textContent = n > 9 ? '9+' : String(n); };
  function render() {
    const unread = items.filter((i) => !i.read).length;
    panel.innerHTML = `<div class="notif-head"><b>Notifications</b>${unread ? '<button type="button" class="notif-all">Mark all read</button>' : ''}</div>` +
      (items.length ? `<ul>${items.map((i) => `<li><button type="button" class="notif-item${i.read ? '' : ' unread'}" data-id="${esc(i.id)}" data-link="${esc(i.link || '')}"><span class="notif-ic"><i class="fa-solid ${ICON[i.kind] || ICON.info}"></i></span><span class="notif-tx"><b>${esc(i.title)}</b>${i.body ? `<small>${esc(i.body)}</small>` : ''}<em>${ago(i.createdAt)}</em></span></button></li>`).join('')}</ul>`
        : '<div class="notif-empty"><i class="fa-regular fa-bell"></i><p>You are all caught up.</p><small>Order updates will show up here.</small></div>');
  }
  async function load() {
    if (!box) return;
    if (!tok()) { box.hidden = true; return; }
    try { const d = await api('/notifications'); items = d.items || []; box.hidden = false; setBadge(d.unread || 0); if (!panel.hidden) render(); }
    catch (e) { if (e.status === 401 || e.status === 403) box.hidden = true; }
  }
  const markRead = (ids) => api('/notifications/read', { method: 'POST', body: JSON.stringify(ids ? { ids } : {}) }).catch(() => {});
  function toggle(open) {
    panel.hidden = !open; btn.setAttribute('aria-expanded', String(open));
    if (open) { render(); load(); }
  }
  if (box && btn && panel) {
    btn.addEventListener('click', (e) => { e.stopPropagation(); toggle(panel.hidden); });
    document.addEventListener('click', (e) => { if (!panel.hidden && !box.contains(e.target)) toggle(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { toggle(false); btn.focus(); } });
    panel.addEventListener('click', async (e) => {
      if (e.target.closest('.notif-all')) { items.forEach((i) => { i.read = true; }); setBadge(0); render(); markRead(); return; }
      const it = e.target.closest('.notif-item'); if (!it) return;
      const id = it.dataset.id, link = it.dataset.link;
      const row = items.find((i) => i.id === id); if (row && !row.read) { row.read = true; setBadge(items.filter((i) => !i.read).length); await markRead([id]); }
      if (link) location.href = link; else render();
    });
    load();
    setInterval(() => { if (!document.hidden) load(); }, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
    window.addEventListener('storage', (e) => { if (e.key === TOKEN) load(); });
  }

  // ── First sign-in: ask for phone + delivery address ONCE per account (never nags; reachable later from My account) ──
  let onbOpen = false;
  async function onboard(force) {
    if (onbOpen || !tok()) return;
    if (!force && /^\/(checkout|login|register|reset-password|admin)/.test(location.pathname)) return;
    let me;
    try {
      if (!force) { const st = await api('/account/onboarding'); if (!st || !st.show) return; }
      me = (await api('/auth/me')).user;
    } catch (e) { return; }
    if (!me) return;
    if (!force) api('/account/onboarding/done', { method: 'POST', body: '{}' }).catch(() => {});   // seen once = never again
    onbOpen = true;
    const wrap = document.createElement('div'); wrap.className = 'onb-back';
    wrap.innerHTML = `<form class="onb" role="dialog" aria-modal="true" aria-labelledby="onb-t" novalidate>
      <h2 id="onb-t">Finish setting up</h2><p>Add your delivery details once and checkout takes one tap. You can change them any time in My account.</p>
      <label>Full name<input name="name" autocomplete="name" value="${esc(me.name || '')}" required></label>
      <div class="onb-row">
        <label>Phone number<input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0751 924 844" value="${esc(me.phone || '')}" required></label>
        <label>Town / city<input name="city" list="onb-cities" autocomplete="address-level2" placeholder="e.g. Mbale" required></label>
      </div>
      <datalist id="onb-cities"><option>Kampala</option><option>Wakiso</option><option>Entebbe</option><option>Jinja</option><option>Mbale</option><option>Mbarara</option><option>Gulu</option></datalist>
      <label>Street / area<input name="street" autocomplete="street-address" placeholder="Where should we deliver?" required></label>
      <label>Landmark <small>(optional)</small><input name="landmark" placeholder="Near a school, shop or stage"></label>
      <p class="onb-err" role="alert" hidden></p>
      <div class="onb-actions"><button type="button" class="onb-skip">Not now</button><button type="submit" class="onb-save">Save details</button></div></form>`;
    document.body.appendChild(wrap);
    const prevOverflow = document.documentElement.style.overflow; document.documentElement.style.overflow = 'hidden';
    const f = wrap.querySelector('form'), err = wrap.querySelector('.onb-err');
    const close = () => { onbOpen = false; document.documentElement.style.overflow = prevOverflow; document.removeEventListener('keydown', onKey); wrap.remove(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
    wrap.querySelector('.onb-skip').addEventListener('click', close);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(f).entries()); Object.keys(v).forEach((k) => { v[k] = String(v[k]).trim(); });
      const digits = v.phone.replace(/\D/g, '');
      const bad = v.name.length < 2 ? 'Enter your full name.' : (digits.length < 9 || digits.length > 15) ? 'Enter a phone number we can reach you on.' : !v.city ? 'Enter your town or city.' : v.street.length < 3 ? 'Tell us where to deliver.' : '';
      err.hidden = !bad; err.textContent = bad; if (bad) return;
      const save = wrap.querySelector('.onb-save'); save.disabled = true; save.textContent = 'Saving…';
      try {
        await api('/account/addresses', { method: 'POST', body: JSON.stringify({ name: v.name, phone: v.phone, street: v.street, city: v.city, landmark: v.landmark, country: 'Uganda', type: 'shipping', isDefault: true }) });
        await api('/auth/me', { method: 'PUT', body: JSON.stringify({ name: v.name, phone: v.phone }) });
        close(); if (typeof showNotification === 'function') showNotification('Saved. Checkout will use these details.', 'success');
        load();
      } catch (x) { err.hidden = false; err.textContent = x.message || 'Could not save. Try again.'; save.disabled = false; save.textContent = 'Save details'; }
    });
    f.querySelector('input[name=phone]').focus({ preventScroll: true });
  }
  document.addEventListener('click', (e) => { if (e.target.closest('[data-open-onboarding]')) { e.preventDefault(); onboard(true); } });
  setTimeout(() => onboard(false), 3200);
})();
