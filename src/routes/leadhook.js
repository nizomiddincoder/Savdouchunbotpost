/* Tashqaridan (target reklama, sayt formasi, Zapier/Make...) lead qabul qilish.
   POST /api/hook/lead?key=KALIT   — oddiy webhook (JSON yoki form)
   GET/POST /api/hook/meta         — Meta (Facebook/Instagram) Lead Ads to'g'ridan-to'g'ri */
const router = require('express').Router();
const express = require('express');
const crypto = require('crypto');
const { pool, q, getSettings } = require('../db');
const { middleware } = require('../auth');
const { cleanName, cleanPhone } = require('../customers');

const adminOnly = middleware('admin');
const SOURCE_KEYS = ['target', 'instagram', 'telegram', 'phone', 'office', 'sayt', 'boshqa'];

const eq = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); };

// Oddiy IP limiti: daqiqasiga 60 ta
const hits = new Map();
setInterval(() => hits.clear(), 60 * 1000).unref();
const limited = ip => { const n = (hits.get(ip) || 0) + 1; hits.set(ip, n); return n > 60; };

async function hookKey() {
  const st = await getSettings();
  return process.env.LEAD_HOOK_KEY || st.lead_hook_key;
}

// Leadni bazaga yozish (bir xil telefon 24 soat ichida takrorlansa — yangi lead ochmaydi)
async function addLead({ name, phone, source, note }) {
  let ph = null;
  try { ph = cleanPhone(phone, false) || null; } catch (e) { ph = null; }
  let nm = 'Target lead';
  try { nm = cleanName(name) || nm; if (nm.length < 2) nm = 'Target lead'; } catch (e) { /* */ }
  const src = SOURCE_KEYS.includes(source) ? source : 'target';
  if (ph) {
    const key = String(ph).replace(/\D/g, '').slice(-9);
    const d = key.length >= 9 ? (await q(`SELECT id FROM leads WHERE right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 9) = $1 AND source = $2 AND is_deleted = false AND created_at > now() - interval '24 hours' LIMIT 1`, [key, src])).rows[0] : null;
    if (d) return { id: d.id, duplicate: true };
  }
  const { rows } = await q(`INSERT INTO leads (name, phone, source, stage, note) VALUES ($1, $2, $3, 'new', $4) RETURNING id`, [nm, ph, src, note ? String(note).slice(0, 1000) : null]);
  await q(`INSERT INTO lead_log (lead_id, from_stage, to_stage, by_name) VALUES ($1, NULL, 'new', $2)`, [rows[0].id, 'Target']);
  try {
    await require('../bot').notifyAdmin('🆕 Yangi lead (' + (src === 'target' ? 'Target' : src) + ')\n👤 ' + nm + '\n📞 ' + (ph || 'telefon yo\'q') + (note ? '\n📝 ' + String(note).slice(0, 200) : '') + '\nLeadlar bo\'limida ko\'ring va qo\'ng\'iroq qiling.');
  } catch (e) { /* bot ulanmagan bo'lishi mumkin */ }
  return { id: rows[0].id, duplicate: false };
}

const pick = (b, keys) => { for (const k of keys) { const v = b[k]; if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim(); } return ''; };

// ===== Umumiy webhook =====
router.post('/lead', express.json({ limit: '100kb' }), express.urlencoded({ extended: false, limit: '100kb' }), async (req, res) => {
  try {
    if (limited(req.ip)) return res.status(429).json({ error: 'Juda ko\'p so\'rov' });
    const key = req.query.key || req.headers['x-lead-key'] || (req.body && req.body.key);
    if (!eq(key, await hookKey())) return res.status(401).json({ error: 'Kalit noto\'g\'ri' });
    const b = req.body || {};
    const camp = [pick(b, ['campaign', 'utm_campaign', 'campaign_name']), pick(b, ['adset', 'adset_name']), pick(b, ['ad', 'ad_name']), pick(b, ['form', 'form_name'])].filter(Boolean).join(' / ');
    const extra = pick(b, ['note', 'comment', 'message', 'izoh']);
    const r = await addLead({
      name: pick(b, ['name', 'full_name', 'fullname', 'ism', 'first_name']) + (b.last_name ? ' ' + b.last_name : ''),
      phone: pick(b, ['phone', 'phone_number', 'telefon', 'tel', 'mobile']),
      source: pick(b, ['source', 'manba']) || 'target',
      note: [camp && ('Kampaniya: ' + camp), extra].filter(Boolean).join('\n')
    });
    res.json({ ok: true, id: r.id, duplicate: r.duplicate });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// ===== Meta (Facebook / Instagram) Lead Ads — to'g'ridan-to'g'ri =====
// Kerak: META_VERIFY_TOKEN (webhook tasdiqlash uchun), META_PAGE_TOKEN (lead ma'lumotini olish), ixtiyoriy META_APP_SECRET (imzo tekshirish)
router.get('/meta', async (req, res) => {
  const verify = process.env.META_VERIFY_TOKEN || (await hookKey());
  if (req.query['hub.mode'] === 'subscribe' && eq(req.query['hub.verify_token'], verify)) return res.status(200).send(String(req.query['hub.challenge'] || ''));
  res.sendStatus(403);
});

router.post('/meta', express.json({ limit: '500kb', verify: (req, res, buf) => { req.rawBody = buf; } }), async (req, res) => {
  try {
    if (limited(req.ip)) return res.sendStatus(429);
    const secret = process.env.META_APP_SECRET;
    if (secret) {
      const sig = String(req.headers['x-hub-signature-256'] || '');
      const exp = 'sha256=' + crypto.createHmac('sha256', secret).update(req.rawBody || '').digest('hex');
      if (!eq(sig, exp)) return res.sendStatus(401);
    } else if (!process.env.META_PAGE_TOKEN) {
      return res.sendStatus(403);
    }
    res.sendStatus(200);   // Meta tez javob kutadi — ishlov keyin
    const token = process.env.META_PAGE_TOKEN;
    for (const en of (req.body.entry || [])) for (const ch of (en.changes || [])) {
      const v = ch.value || {};
      if (!v.leadgen_id || !token) continue;
      try {
        const r = await fetch('https://graph.facebook.com/v19.0/' + encodeURIComponent(v.leadgen_id) + '?access_token=' + encodeURIComponent(token));
        const d = await r.json();
        const f = {};
        for (const x of (d.field_data || [])) f[String(x.name).toLowerCase()] = (x.values || [])[0];
        await addLead({
          name: f.full_name || [f.first_name, f.last_name].filter(Boolean).join(' '),
          phone: f.phone_number || f.phone || '',
          source: 'target',
          note: 'Kampaniya: ' + [d.campaign_name, d.adset_name, d.ad_name, d.form_id && ('forma ' + d.form_id)].filter(Boolean).join(' / ')
        });
      } catch (e) { console.error('Meta lead xatosi:', e.message); }
    }
  } catch (e) { if (!res.headersSent) res.sendStatus(400); }
});

// ===== Admin: ulash ma'lumoti =====
router.get('/info', adminOnly, async (req, res, next) => {
  try {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol).split(',')[0];
    const base = process.env.APP_URL ? process.env.APP_URL.replace(/\/$/, '') : proto + '://' + req.get('host');
    const key = await hookKey();
    res.json({ webhook_url: base + '/api/hook/lead?key=' + key, meta_url: base + '/api/hook/meta', meta_verify: process.env.META_VERIFY_TOKEN || key,
      meta_ready: !!process.env.META_PAGE_TOKEN, key });
  } catch (e) { next(e); }
});
router.post('/rotate', adminOnly, async (req, res, next) => {
  try {
    await q('UPDATE settings SET lead_hook_key = $1 WHERE id = 1', [crypto.randomBytes(18).toString('hex')]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
