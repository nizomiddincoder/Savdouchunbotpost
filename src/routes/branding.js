/* Tashkilot logotipi va admin rasmi.
   Logo ochiq (kirish sahifasida ham ko'rinadi); admin rasmi faqat admin tokeni bilan olinadi. */
const router = require('express').Router();
const { q } = require('../db');
const { middleware } = require('../auth');

const adminOnly = middleware('admin');
const MAX_BYTES = 3 * 1024 * 1024;
const OK_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);

// "data:image/png;base64,...." -> { buf, mime }
function parseDataUrl(s) {
  const m = /^data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(s || ''));
  if (!m || !OK_MIME.has(m[1].toLowerCase())) throw new Error('Faqat PNG, JPG yoki WEBP rasm yuklash mumkin');
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) throw new Error('Rasm bo\'sh');
  if (buf.length > MAX_BYTES) throw new Error('Rasm hajmi 3 MB dan oshmasin');
  return { buf, mime: m[1].toLowerCase() };
}

// Kirish sahifasi uchun: logo bormi
router.get('/branding/info', async (req, res, next) => {
  try {
    const r = (await q('SELECT logo IS NOT NULL AS has_logo, v FROM branding WHERE id = 1')).rows[0] || { has_logo: false, v: 1 };
    res.json({ has_logo: r.has_logo, v: r.v });
  } catch (e) { next(e); }
});

router.get('/branding/logo', async (req, res, next) => {
  try {
    const r = (await q('SELECT logo, logo_mime FROM branding WHERE id = 1')).rows[0];
    if (!r || !r.logo) return res.status(404).end();
    res.set('Content-Type', r.logo_mime || 'image/png');
    res.set('Cache-Control', 'public, max-age=31536000, immutable'); // ?v= bilan yangilanadi
    res.send(r.logo);
  } catch (e) { next(e); }
});

// Admin rasmi data-URL ko'rinishida (token bilan)
router.get('/branding/me', adminOnly, async (req, res, next) => {
  try {
    const r = (await q('SELECT logo IS NOT NULL AS has_logo, avatar, avatar_mime, v, admin_name FROM branding WHERE id = 1')).rows[0] || {};
    res.json({
      has_logo: !!r.has_logo, v: r.v || 1, admin_name: r.admin_name || null,
      avatar: r.avatar ? `data:${r.avatar_mime || 'image/jpeg'};base64,${Buffer.from(r.avatar).toString('base64')}` : null
    });
  } catch (e) { next(e); }
});

async function ensureRow() { await q('INSERT INTO branding (id) VALUES (1) ON CONFLICT (id) DO NOTHING'); }

router.put('/branding/logo', adminOnly, async (req, res, next) => {
  try {
    const { buf, mime } = parseDataUrl(req.body.image);
    await ensureRow();
    await q('UPDATE branding SET logo = $1, logo_mime = $2, v = v + 1 WHERE id = 1', [buf, mime]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
router.delete('/branding/logo', adminOnly, async (req, res, next) => {
  try { await ensureRow(); await q('UPDATE branding SET logo = NULL, logo_mime = NULL, v = v + 1 WHERE id = 1'); res.json({ ok: true }); } catch (e) { next(e); }
});

router.put('/branding/admin-name', adminOnly, async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    await ensureRow();
    await q('UPDATE branding SET admin_name = $1 WHERE id = 1', [name || null]);
    res.json({ ok: true, name: name || null });
  } catch (e) { next(e); }
});

router.put('/branding/avatar', adminOnly, async (req, res, next) => {
  try {
    const { buf, mime } = parseDataUrl(req.body.image);
    await ensureRow();
    await q('UPDATE branding SET avatar = $1, avatar_mime = $2, v = v + 1 WHERE id = 1', [buf, mime]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
router.delete('/branding/avatar', adminOnly, async (req, res, next) => {
  try { await ensureRow(); await q('UPDATE branding SET avatar = NULL, avatar_mime = NULL, v = v + 1 WHERE id = 1'); res.json({ ok: true }); } catch (e) { next(e); }
});

module.exports = router;
