/* Will's Tech admin — Home banner manager.
   The owner controls every slide at the top of the home page: videos, pictures and products.
   Add, edit, switch on/off (hide), schedule, re-order and remove — without touching any code. */
(function () {
'use strict';
var A = window.A, E = A.esc, TOKEN = 'willstech_admin_token';
var $ = function (s, r) { return (r || document).querySelector(s); };

// Upload one file with a progress callback (fetch cannot report upload progress, XHR can).
function upload(file, onProgress) {
  return new Promise(function (resolve, reject) {
    var x = new XMLHttpRequest(); x.open('POST', '/api/admin/hero/upload');
    var tk = sessionStorage.getItem(TOKEN); if (tk) x.setRequestHeader('Authorization', 'Bearer ' + tk);
    x.upload.onprogress = function (e) { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
    x.onload = function () {
      var d = {}; try { d = JSON.parse(x.responseText); } catch (e) { /* not json */ }
      if (x.status >= 200 && x.status < 300 && d.url) resolve(d); else reject(new Error(d.error || ('Upload failed (' + x.status + ')')));
    };
    x.onerror = function () { reject(new Error('Network problem. Check your connection and try again.')); };
    var fd = new FormData(); fd.append('file', file); x.send(fd);
  });
}

var KIND = { video: ['Video', 'film', 'b-pur'], image: ['Picture', 'image', 'b-info'], product: ['Product', 'bag-shopping', 'b-n'] };

function thumb(s) {
  var inner;
  if (s.kind === 'image') inner = '<img src="' + E(s.mediaUrl) + '" alt="" loading="lazy">';
  else if (s.kind === 'video') inner = s.posterUrl ? '<img src="' + E(s.posterUrl) + '" alt="" loading="lazy">' : '<video src="' + E(s.mediaUrl) + '#t=0.5" preload="metadata" muted playsinline></video>';
  else inner = s.productImage ? '<img src="' + E(s.productImage) + '" alt="" loading="lazy">' : '<i class="fa-solid fa-wand-magic-sparkles"></i>';
  return '<div class="hthumb">' + inner + '</div>';
}
function status(s) {
  if (!s.active) return '<span class="b b-n">Hidden</span>';
  if (s.expired) return '<span class="b b-bad">Ended</span>';
  if (s.scheduled) return '<span class="b b-warn" title="Starts ' + E(A.date(s.startsAt)) + '">Scheduled</span>';
  return '<span class="b b-ok">Showing</span>';
}
function subtitle(s) {
  if (s.kind === 'product') return s.productId ? 'Pinned product: ' + E(s.productName || ('#' + s.productId)) : 'Picks the best product automatically';
  return s.tagline ? E(s.tagline) : '<span style="color:var(--t3)">No tagline</span>';
}
function dateInput(v) { if (!v) return ''; var d = new Date(v); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); }

A.pages.hero = async function (v) {
  var data = await A.api('/admin/hero'), slides = data.slides, info = data.storage;

  var head = A.head('Home banner',
    'The slides at the top of your home page. Switch any slide off to hide it, drag to re-order, or add your own videos and pictures.',
    '<label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--t2)">Seconds per slide <select class="sel" id="hdur" style="height:36px">' +
      [4, 5, 6, 7, 8, 10, 12, 15].map(function (n) { return '<option value="' + n + '"' + (n === data.settings.durationSec ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></label>' +
    '<a class="btn btn-s" href="/" target="_blank" rel="noopener"><i class="fa-solid fa-arrow-up-right-from-square"></i>View home page</a>' +
    '<button class="btn btn-p" id="hadd"><i class="fa-solid fa-plus"></i>Add slide</button>');

  var warn = info.mode === 'local'
    ? '<div class="card" style="margin-bottom:16px"><div class="pad" style="display:flex;gap:12px;align-items:flex-start"><i class="fa-solid fa-triangle-exclamation" style="color:var(--warn);margin-top:3px"></i><div style="color:var(--t2);font-size:14px;line-height:1.55"><b style="color:var(--t1)">Uploads are saved on this server.</b> If your hosting wipes files when you update the site, uploaded banner videos could disappear. Set up <a href="#photos">Photo storage</a> (Cloudflare R2) and they are kept safely and delivered faster.</div></div></div>'
    : '';
  var tip = '<div class="card" style="margin-bottom:16px"><div class="pad" style="display:flex;gap:12px;align-items:flex-start"><i class="fa-solid fa-circle-info" style="color:var(--info);margin-top:3px"></i><div style="color:var(--t2);font-size:14px;line-height:1.55"><b style="color:var(--t1)">Tips for videos.</b> Use MP4 (H.264), about 10–15 seconds and under ' + Math.min(15, info.videoMaxMb) + ' MB so it starts quickly on mobile data (hard limit ' + info.videoMaxMb + ' MB). Vertical (portrait) clips look best. Add a cover picture so something shows while the video loads. A product slide with no product chosen picks your best seller for you.</div></div></div>';

  v.innerHTML = head + warn + tip + '<div class="card"><div id="hlist"></div></div>';

  function draw() {
    var live = slides.filter(function (s) { return s.live; }).length;
    $('#hlist').innerHTML = slides.length ? slides.map(function (s, i) {
      var k = KIND[s.kind];
      return '<div class="hrow' + (s.active ? '' : ' off') + '" draggable="true" data-id="' + s.id + '">' +
        '<span class="hgrip" title="Drag to re-order"><i class="fa-solid fa-grip-vertical"></i></span>' + thumb(s) +
        '<div class="hmain"><div class="htitle"><b>' + E(s.title || (s.kind === 'product' ? (s.productName || 'Best product (automatic)') : 'Untitled')) + '</b> <span class="b ' + k[2] + '"><i class="fa-solid fa-' + k[1] + '"></i> ' + k[0] + '</span> ' + status(s) + '</div>' +
        '<small>' + subtitle(s) + (s.startsAt || s.endsAt ? ' · ' + (s.startsAt ? 'from ' + A.date(s.startsAt) : '') + (s.endsAt ? ' until ' + A.date(s.endsAt) : '') : '') + '</small></div>' +
        '<div class="hacts">' +
          '<button class="btn btn-s btn-sm" data-a="toggle" title="' + (s.active ? 'Hide this slide from the home page' : 'Show this slide on the home page') + '"><i class="fa-solid fa-' + (s.active ? 'eye' : 'eye-slash') + '"></i>' + (s.active ? 'Showing' : 'Hidden') + '</button>' +
          '<button class="btn btn-g btn-sm" data-a="up" title="Move up"' + (i === 0 ? ' disabled' : '') + '><i class="fa-solid fa-arrow-up"></i></button>' +
          '<button class="btn btn-g btn-sm" data-a="down" title="Move down"' + (i === slides.length - 1 ? ' disabled' : '') + '><i class="fa-solid fa-arrow-down"></i></button>' +
          '<button class="btn btn-s btn-sm" data-a="edit"><i class="fa-solid fa-pen"></i>Edit</button>' +
          '<button class="btn btn-g btn-sm" data-a="del" title="Remove"><i class="fa-regular fa-trash-can"></i></button>' +
        '</div></div>';
    }).join('') + '<div class="pad" style="color:var(--t3);font-size:13px">' + live + ' of ' + slides.length + ' slides showing now' + (live === 0 ? ' · with nothing showing, the home page falls back to your best products.' : '') + '</div>'
      : A.empty('film', 'No slides yet. Add your first video, picture or product.');
  }
  draw();

  async function reload() { data = await A.api('/admin/hero'); slides = data.slides; draw(); }
  async function saveOrder() {
    try { await A.api('/admin/hero/reorder', { method: 'POST', body: JSON.stringify({ ids: slides.map(function (s) { return String(s.id); }) }) }); A.toast('Order saved'); }
    catch (e) { A.toast(e.message, true); reload(); }
  }
  function move(id, delta) {
    var i = slides.findIndex(function (s) { return s.id === id; }), j = i + delta;
    if (i < 0 || j < 0 || j >= slides.length) return;
    var t = slides[i]; slides[i] = slides[j]; slides[j] = t; draw(); saveOrder();
  }

  $('#hlist').onclick = async function (e) {
    var b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
    var row = b.closest('.hrow'), id = Number(row.dataset.id), s = slides.find(function (x) { return x.id === id; });
    var act = b.dataset.a;
    if (act === 'up') return move(id, -1);
    if (act === 'down') return move(id, 1);
    if (act === 'edit') return editor(s);
    if (act === 'toggle') {
      try { await A.api('/admin/hero/' + id + '/active', { method: 'PATCH', body: JSON.stringify({ active: !s.active }) }); await reload(); A.toast(s.active ? 'Slide hidden' : 'Slide is showing'); }
      catch (err) { A.toast(err.message, true); }
    }
    if (act === 'del') {
      if (!(await A.confirm('Remove this slide?', 'It will disappear from the home page' + (s.kind !== 'product' ? ' and its uploaded file will be deleted' : '') + '. You can hide it instead if you might want it back.', 'Remove'))) return;
      try { await A.api('/admin/hero/' + id, { method: 'DELETE' }); await reload(); A.toast('Slide removed'); } catch (err) { A.toast(err.message, true); }
    }
  };

  // Drag and drop re-ordering
  var dragId = null;
  $('#hlist').addEventListener('dragstart', function (e) { var r = e.target.closest('.hrow'); if (!r) return; dragId = Number(r.dataset.id); r.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(dragId)); } catch (x) { /* ignore */ } });
  $('#hlist').addEventListener('dragend', function () { dragId = null; var d = $('.hrow.drag'); if (d) d.classList.remove('drag'); document.querySelectorAll('.hrow.over').forEach(function (x) { x.classList.remove('over'); }); });
  $('#hlist').addEventListener('dragover', function (e) { var r = e.target.closest('.hrow'); if (!r || dragId == null) return; e.preventDefault(); document.querySelectorAll('.hrow.over').forEach(function (x) { x.classList.remove('over'); }); r.classList.add('over'); });
  $('#hlist').addEventListener('drop', function (e) {
    var r = e.target.closest('.hrow'); if (!r || dragId == null) return; e.preventDefault();
    var to = Number(r.dataset.id); if (to === dragId) return;
    var from = slides.findIndex(function (s) { return s.id === dragId; }), at = slides.findIndex(function (s) { return s.id === to; });
    var m = slides.splice(from, 1)[0]; slides.splice(at, 0, m); draw(); saveOrder();
  });

  $('#hadd').onclick = function () { editor(null); };
  $('#hdur').onchange = async function () {
    try { await A.api('/admin/hero/settings', { method: 'PUT', body: JSON.stringify({ durationSec: Number(this.value) }) }); A.toast('Saved'); } catch (e) { A.toast(e.message, true); }
  };

  // ── Add / edit a slide ─────────────────────────────────────────────────
  function editor(s) {
    var isNew = !s;
    var m = s ? JSON.parse(JSON.stringify(s)) : { kind: 'video', title: '', tagline: '', mediaUrl: '', posterUrl: '', productId: null, ctaLabel: '', ctaUrl: '', orientation: 'portrait', startsAt: null, endsAt: null, active: true };
    var busy = false, localVideo = null;

    var body =
      '<div class="f"><label>What should this slide show?</label><div class="kinds">' +
        ['video', 'image', 'product'].map(function (k) { return '<label class="kind' + (m.kind === k ? ' on' : '') + '"><input type="radio" name="hk" value="' + k + '"' + (m.kind === k ? ' checked' : '') + '><i class="fa-solid fa-' + KIND[k][1] + '"></i><b>' + KIND[k][0] + '</b></label>'; }).join('') + '</div></div>' +

      '<div id="sec-video" class="sec"><div class="f"><label>Video</label>' +
        '<div class="up"><input type="file" id="vfile" accept="video/mp4,video/webm,video/quicktime"><div class="bar hidden" id="vbar"><i></i></div></div>' +
        '<input class="inp" id="vurl" placeholder="…or paste a direct link to an .mp4 / .webm file (https://…)" value="' + E(m.kind === 'video' ? m.mediaUrl : '') + '">' +
        '<small>MP4 works everywhere. YouTube links cannot be used here.</small><div id="vprev"></div></div>' +
        '<div class="f"><label>Cover picture <small>(shown while the video loads, and to visitors on data saver)</small></label>' +
        '<div class="up"><input type="file" id="pfile" accept="image/jpeg,image/png,image/webp"><button type="button" class="btn btn-s btn-sm" id="pframe" disabled><i class="fa-solid fa-camera"></i>Use a frame from the video</button><div class="bar hidden" id="pbar"><i></i></div></div>' +
        '<div id="pprev"></div></div>' +
        '<div class="f"><label>Video shape</label><select class="sel" id="vori"><option value="portrait">Portrait (tall, like a phone)</option><option value="landscape">Landscape (wide)</option><option value="square">Square</option></select></div></div>' +

      '<div id="sec-image" class="sec"><div class="f"><label>Picture</label>' +
        '<div class="up"><input type="file" id="ifile" accept="image/jpeg,image/png,image/webp,image/gif,image/avif"><div class="bar hidden" id="ibar"><i></i></div></div>' +
        '<input class="inp" id="iurl" placeholder="…or paste a link to a picture (https://…)" value="' + E(m.kind === 'image' ? m.mediaUrl : '') + '"><div id="iprev"></div></div>' +
        '<div class="f"><label>Picture shape</label><select class="sel" id="iori"><option value="square">Square</option><option value="landscape">Landscape (wide)</option><option value="portrait">Portrait (tall)</option></select></div></div>' +

      '<div id="sec-product" class="sec"><div class="f"><label>Which product?</label>' +
        '<div id="psel" class="psel"></div>' +
        '<input class="inp" id="pq" placeholder="Search your products to pin one…" autocomplete="off"><div id="pres" class="pres"></div>' +
        '<small>Leave it on “Pick automatically” and the home page chooses your best product (top-rated, discounted, in stock).</small></div></div>' +

      '<div id="sec-text"><div class="f"><label>Title <small id="treq"></small></label><input class="inp" id="htitle" maxlength="80" value="' + E(m.title) + '" placeholder="e.g. Festive deals"></div>' +
        '<div class="f"><label>Short line under the title</label><input class="inp" id="htag" maxlength="160" value="' + E(m.tagline) + '" placeholder="e.g. Up to 30% off phones this week"></div>' +
        '<div class="f2"><div class="f"><label>Button text</label><input class="inp" id="hcl" maxlength="40" value="' + E(m.ctaLabel) + '" placeholder="Shop now"></div>' +
        '<div class="f"><label>Button goes to</label><input class="inp" id="hcu" list="hlinks" value="' + E(m.ctaUrl) + '" placeholder="/shop"><datalist id="hlinks"><option value="/shop"><option value="/shop?filter=sale"><option value="/shop?filter=new"><option value="/shop?filter=bestseller"><option value="/contact"></datalist></div></div>' +
        '<small style="color:var(--t3)">Videos with no button link send people to the matching product, or to your contact form.</small></div>' +

      '<details class="f" ' + (m.startsAt || m.endsAt ? 'open' : '') + '><summary style="cursor:pointer;font-weight:600;font-size:13px">Schedule (optional)</summary><div class="f2" style="margin-top:10px">' +
        '<div class="f"><label>Start showing on</label><input class="inp" type="datetime-local" id="hst" value="' + dateInput(m.startsAt) + '"></div>' +
        '<div class="f"><label>Stop showing on</label><input class="inp" type="datetime-local" id="hen" value="' + dateInput(m.endsAt) + '"></div></div><small>Great for a weekend sale: add it now, it appears and disappears by itself.</small></details>' +
      '<label class="chk"><input type="checkbox" id="hact"' + (m.active ? ' checked' : '') + (isNew ? '' : ' disabled') + '> Show this slide on the home page' + (isNew ? '' : ' <small>(use the Showing / Hidden button on the list)</small>') + '</label>';

    A.drawer(isNew ? 'Add a slide' : 'Edit slide', body, '<button class="btn btn-s" id="hcancel">Cancel</button><button class="btn btn-p" id="hsave"><i class="fa-solid fa-check"></i>' + (isNew ? 'Add slide' : 'Save changes') + '</button>');
    $('#hcancel').onclick = A.closeDrawer;

    $('#vori').value = m.kind === 'video' ? m.orientation : 'portrait';
    $('#iori').value = m.kind === 'image' ? m.orientation : 'square';

    function show() {
      ['video', 'image', 'product'].forEach(function (k) { $('#sec-' + k).style.display = m.kind === k ? '' : 'none'; });
      $('#sec-text').style.display = '';
      $('#treq').textContent = m.kind === 'product' ? '(optional: the product name is used)' : '(required)';
      document.querySelectorAll('.kind').forEach(function (l) { l.classList.toggle('on', l.querySelector('input').value === m.kind); });
    }
    function previews() {
      $('#vprev').innerHTML = m.kind === 'video' && m.mediaUrl ? '<video class="prev" src="' + E(m.mediaUrl) + '" controls muted playsinline preload="metadata"></video>' : '';
      $('#pprev').innerHTML = m.posterUrl ? '<img class="prev" src="' + E(m.posterUrl) + '" alt="">' + ' <button type="button" class="btn btn-g btn-sm" id="pclear">Remove cover</button>' : '';
      $('#iprev').innerHTML = m.kind === 'image' && m.mediaUrl ? '<img class="prev" src="' + E(m.mediaUrl) + '" alt="">' : '';
      var pc = $('#pclear'); if (pc) pc.onclick = function () { m.posterUrl = ''; previews(); };
      $('#pframe').disabled = !(m.kind === 'video' && m.mediaUrl);
    }
    function productChip() {
      $('#psel').innerHTML = m.productId
        ? '<div class="chipsel"><i class="fa-solid fa-thumbtack"></i> <b>' + E(m.productName || ('Product #' + m.productId)) + '</b> <button type="button" class="btn btn-g btn-sm" id="punpin">Pick automatically instead</button></div>'
        : '<div class="chipsel auto"><i class="fa-solid fa-wand-magic-sparkles"></i> <b>Pick automatically</b> <small>(best product, chosen for you)</small></div>';
      var u = $('#punpin'); if (u) u.onclick = function () { m.productId = null; m.productName = null; productChip(); };
    }
    show(); previews(); productChip();

    document.querySelectorAll('input[name=hk]').forEach(function (r) { r.onchange = function () { m.kind = r.value; show(); previews(); }; });

    // Upload helpers: show progress, store the returned address in the slide
    async function doUpload(file, barId, kindWanted) {
      var bar = $('#' + barId); bar.classList.remove('hidden'); var fill = bar.querySelector('i'); fill.style.width = '2%'; busy = true; $('#hsave').disabled = true;
      try {
        var max = (kindWanted === 'video' ? info.videoMaxMb : info.imageMaxMb || 12) * 1024 * 1024;
        if (file.size > max) throw new Error('That file is ' + (file.size / 1048576).toFixed(1) + ' MB. The limit is ' + Math.round(max / 1048576) + ' MB' + (kindWanted === 'video' ? '. Compress the video first (a 10–15 second banner clip is usually under 10 MB).' : '.'));
        var d = await upload(file, function (p) { fill.style.width = Math.max(2, Math.round(p * 100)) + '%'; });
        if (kindWanted && d.type !== kindWanted) throw new Error(kindWanted === 'video' ? 'Please choose a video file here.' : 'Please choose a picture here.');
        return d;
      } finally { busy = false; $('#hsave').disabled = false; setTimeout(function () { bar.classList.add('hidden'); }, 600); }
    }
    $('#vfile').onchange = async function () {
      var f = this.files[0]; if (!f) return;
      try { var d = await doUpload(f, 'vbar', 'video'); m.mediaUrl = d.url; $('#vurl').value = d.url; localVideo = URL.createObjectURL(f); previews(); A.toast('Video uploaded'); if (!$('#htitle').value) $('#htitle').value = f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 80); }
      catch (e) { A.toast(e.message, true); this.value = ''; }
    };
    $('#pfile').onchange = async function () {
      var f = this.files[0]; if (!f) return;
      try { var d = await doUpload(f, 'pbar', 'image'); m.posterUrl = d.url; previews(); } catch (e) { A.toast(e.message, true); this.value = ''; }
    };
    $('#ifile').onchange = async function () {
      var f = this.files[0]; if (!f) return;
      try { var d = await doUpload(f, 'ibar', 'image'); m.mediaUrl = d.url; $('#iurl').value = d.url; previews(); A.toast('Picture uploaded'); } catch (e) { A.toast(e.message, true); this.value = ''; }
    };
    $('#vurl').onchange = function () { if (m.kind === 'video') { m.mediaUrl = this.value.trim(); previews(); } };
    $('#iurl').onchange = function () { if (m.kind === 'image') { m.mediaUrl = this.value.trim(); previews(); } };
    // Grab a still frame from the video in the browser and use it as the cover (no extra software needed).
    $('#pframe').onclick = function () {
      var src = localVideo || m.mediaUrl, vid = document.createElement('video');
      vid.crossOrigin = 'anonymous'; vid.muted = true; vid.playsInline = true; vid.preload = 'auto'; vid.src = src;
      vid.onloadeddata = function () { vid.currentTime = Math.min(1, (vid.duration || 2) / 3); };
      vid.onerror = function () { A.toast('Could not read the video to take a picture from it. Upload a cover picture instead.', true); };
      vid.onseeked = function () {
        try {
          var w = Math.min(720, vid.videoWidth), h = Math.round(w * vid.videoHeight / vid.videoWidth), c = document.createElement('canvas'); c.width = w; c.height = h;
          c.getContext('2d').drawImage(vid, 0, 0, w, h);
          c.toBlob(async function (blob) {
            if (!blob) return A.toast('Could not take a picture from this video. Upload a cover picture instead.', true);
            try { var d = await doUpload(new File([blob], 'cover.jpg', { type: 'image/jpeg' }), 'pbar', 'image'); m.posterUrl = d.url; previews(); A.toast('Cover picture added'); } catch (e) { A.toast(e.message, true); }
          }, 'image/jpeg', 0.85);
        } catch (e) { A.toast('This video cannot be used for a cover picture. Upload one instead.', true); }
      };
    };

    // Product search
    var tmr;
    $('#pq').oninput = function () {
      var q = this.value.trim(); clearTimeout(tmr);
      if (q.length < 2) { $('#pres').innerHTML = ''; return; }
      tmr = setTimeout(async function () {
        try {
          var r = await A.api('/products/admin/list?limit=6&vis=active&q=' + encodeURIComponent(q));
          $('#pres').innerHTML = r.products.length ? r.products.map(function (p) { return '<button type="button" class="pitem" data-id="' + p.id + '" data-name="' + E(p.name) + '">' + (p.images[0] ? '<img src="' + E(p.images[0]) + '" alt="">' : '') + '<span>' + E(p.name) + '</span></button>'; }).join('') : '<small>No matching products.</small>';
        } catch (e) { /* ignore */ }
      }, 250);
    };
    $('#pres').onclick = function (e) { var b = e.target.closest('.pitem'); if (!b) return; m.productId = b.dataset.id; m.productName = b.dataset.name; $('#pq').value = ''; $('#pres').innerHTML = ''; productChip(); };

    $('#hsave').onclick = async function () {
      if (busy) return;
      var kind = m.kind, orient = kind === 'video' ? $('#vori').value : kind === 'image' ? $('#iori').value : 'square';
      var payload = {
        kind: kind, title: $('#htitle').value, tagline: $('#htag').value, ctaLabel: $('#hcl').value, ctaUrl: $('#hcu').value, orientation: orient,
        mediaUrl: kind === 'video' ? ($('#vurl').value.trim() || m.mediaUrl) : kind === 'image' ? ($('#iurl').value.trim() || m.mediaUrl) : '',
        posterUrl: kind === 'video' ? m.posterUrl : '', productId: kind === 'product' ? m.productId : null,
        startsAt: $('#hst').value ? new Date($('#hst').value).toISOString() : null, endsAt: $('#hen').value ? new Date($('#hen').value).toISOString() : null,
        active: $('#hact').checked,
      };
      this.disabled = true;
      try {
        await A.api(isNew ? '/admin/hero' : '/admin/hero/' + s.id, { method: isNew ? 'POST' : 'PUT', body: JSON.stringify(payload) });
        A.closeDrawer(); await reload(); A.toast(isNew ? 'Slide added' : 'Slide saved');
      } catch (e) { A.toast(e.message, true); this.disabled = false; }
    };
  }
};
})();
