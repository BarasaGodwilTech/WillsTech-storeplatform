// Admin: manage the home-page banner (add / edit / hide / reorder / remove videos, pictures and product slides).
//
// NOTE: like the other admin routes, business-rule problems answer 400/404 (never 401/403), because the admin panel treats
// a 401/403 as "your session expired".
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const multer = require('multer');
const { requireAdmin } = require('../middleware/auth');
const hero = require('../lib/hero');
const storage = require('../lib/storage');

const router = express.Router();
router.use(requireAdmin);
router.param('id', (req, res, next, id) => (/^\d{1,18}$/.test(id) ? next() : res.status(404).json({ error: 'Slide not found' })));

const MAX_VIDEO_MB = Number(process.env.HERO_VIDEO_MAX_MB) || 60;
const MAX_IMAGE_MB = 12;
const VIDEO_MIMES = { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' };
const IMAGE_MIMES = { 'image/jpeg': true, 'image/png': true, 'image/webp': true, 'image/gif': true, 'image/avif': true };

// Large files go to a temporary file on disk (never into memory), then on to R2 or the local folder.
const upload = multer({
  storage: multer.diskStorage({ destination: os.tmpdir(), filename: (req, file, cb) => cb(null, `hero-up-${Date.now()}-${Math.random().toString(36).slice(2)}`) }),
  limits: { fileSize: MAX_VIDEO_MB * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => (VIDEO_MIMES[file.mimetype] || IMAGE_MIMES[file.mimetype] ? cb(null, true) : cb(Object.assign(new Error('Unsupported file. Use MP4, WebM or MOV for videos, and JPG, PNG, WebP, GIF or AVIF for pictures.'), { status: 400 }))),
});

// The first bytes of a file tell us what it really is (the browser's label can be wrong or forged).
function sniff(file) {
  const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(16); fs.readSync(fd, b, 0, 16, 0); fs.closeSync(fd);
  const ascii = (a, z) => b.toString('latin1', a, z);
  if (ascii(4, 8) === 'ftyp') return /avif|avis/.test(ascii(8, 12)) ? 'image/avif' : 'video/mp4';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(0, 3) === 'GIF') return 'image/gif';
  return null;
}

const send = (res, fn) => async (req, res2) => {
  try { await fn(req, res2); }
  catch (e) {
    if (e.status) return res2.status(e.status).json({ error: e.message });
    console.error('[hero]', e.message); res2.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
};

router.get('/', send(null, async (req, res) => {
  const st = await storage.status();
  res.set('Cache-Control', 'no-store').json({ ...(await hero.adminSlides()), storage: { mode: st.mode || (st.r2 ? 'r2' : 'local'), videoMaxMb: MAX_VIDEO_MB, imageMaxMb: MAX_IMAGE_MB } });
}));

router.post('/', send(null, async (req, res) => { res.status(201).json({ slide: await hero.create(req.body) }); }));

router.put('/settings', send(null, async (req, res) => { res.json({ settings: await hero.saveSettings(req.body) }); }));

router.post('/reorder', send(null, async (req, res) => { await hero.reorder(req.body && req.body.ids); res.json({ ok: true }); }));

router.put('/:id', send(null, async (req, res) => {
  const r = await hero.update(req.params.id, req.body);
  if (!r) return res.status(404).json({ error: 'Slide not found' });
  (await hero.unusedFiles(r.orphans)).forEach((u) => storage.deleteHeroUrl(u));     // replaced uploads are cleaned up
  res.json({ slide: r.slide });
}));

router.patch('/:id/active', send(null, async (req, res) => {
  const s = await hero.setActive(req.params.id, !!(req.body && req.body.active));
  if (!s) return res.status(404).json({ error: 'Slide not found' });
  res.json({ slide: s });
}));

router.delete('/:id', send(null, async (req, res) => {
  const files = await hero.remove(req.params.id);
  if (!files) return res.status(404).json({ error: 'Slide not found' });
  (await hero.unusedFiles(files)).forEach((u) => storage.deleteHeroUrl(u));
  res.json({ ok: true });
}));

// POST /api/admin/hero/upload — multipart field "file". Returns { url, type: 'video' | 'image' }.
router.post('/upload', (req, res) => {
  upload.single('file')(req, res, async (err) => {
    const tmp = req.file && req.file.path;
    const done = () => { try { if (tmp) fs.unlinkSync(tmp); } catch (e) { /* none */ } };
    try {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `That file is too large. Videos can be up to ${MAX_VIDEO_MB} MB (compress it first; 8–15 MB is plenty for a banner).` });
        return res.status(err.status || 400).json({ error: err.message || 'Upload failed' });
      }
      if (!req.file) return res.status(400).json({ error: 'Choose a file to upload.' });
      const real = sniff(tmp);
      if (!real || (!VIDEO_MIMES[real] && !IMAGE_MIMES[real])) return res.status(400).json({ error: 'That file does not look like a real video or picture.' });
      if (IMAGE_MIMES[real]) {
        if (req.file.size > MAX_IMAGE_MB * 1024 * 1024) return res.status(400).json({ error: `Pictures can be up to ${MAX_IMAGE_MB} MB.` });
        return res.json({ url: await storage.saveHeroImage(tmp, real), type: 'image' });
      }
      return res.json({ url: await storage.saveHeroFile(tmp, VIDEO_MIMES[real], real), type: 'video', bytes: req.file.size });
    } catch (e) {
      console.error('[hero] upload failed:', e.message);
      res.status(500).json({ error: 'The upload could not be saved. Please try again.' });
    } finally { done(); }
  });
});

module.exports = router;
