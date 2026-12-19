/* Admin ↔ xaridor (yoki lead) yozishmasi — Telegram bot orqali.
   Mijoz botga yozgan xabar shu yerda ko'rinadi, admin javobi botga yuboriladi. */
const router = require('express').Router();
const { q } = require('../db');
const { middleware } = require('../auth');

const adminOnly = middleware('admin');
const TZ = 'Asia/Tashkent';
const fmtT = c => `to_char((${c} AT TIME ZONE '${TZ}'), 'YYYY-MM-DD HH24:MI')`;

// 'c12' -> xaridor 12, 'l5' -> lead 5
function parseKey(k) {
  const m = /^([cl])(\d+)$/.exec(String(k || ''));
  if (!m) throw new Error('Suhbat topilmadi');
  return { kind: m[1], id: +m[2] };
}
async function contactOf(key) {
  const { kind, id } = parseKey(key);
  const r = kind === 'c'
    ? (await q('SELECT id, name, phone, tg_chat_id, debt_uzs FROM customers WHERE id = $1', [id])).rows[0]
    : (await q('SELECT id, name, phone, tg_chat_id, 0 AS debt_uzs FROM leads WHERE id = $1 AND is_deleted = false', [id])).rows[0];
  if (!r) throw new Error('Suhbat topilmadi');
  return { kind, ...r };
}
const colOf = kind => (kind === 'c' ? 'customer_id' : 'lead_id');

// Suhbatlar ro'yxati (oxirgi xabar bo'yicha), o'qilmaganlar soni bilan
router.get('/chat/threads', adminOnly, async (req, res, next) => {
  try {
    const rows = (await q(`
      SELECT t.customer_id, t.lead_id, t.last_at, t.unread, t.last_text, t.last_dir,
        coalesce(c.name, l.name) AS name, coalesce(c.phone, l.phone) AS phone, ${fmtT('t.last_at')} AS t
      FROM (SELECT customer_id, lead_id, max(created_at) AS last_at,
              count(*) FILTER (WHERE direction = 'in' AND NOT is_read) AS unread,
              (array_agg(text ORDER BY id DESC))[1] AS last_text, (array_agg(direction ORDER BY id DESC))[1] AS last_dir
            FROM messages GROUP BY customer_id, lead_id) t
      LEFT JOIN customers c ON c.id = t.customer_id
      LEFT JOIN leads l ON l.id = t.lead_id
      ORDER BY t.last_at DESC LIMIT 200`)).rows;
    res.json({ threads: rows.map(r => ({
      key: (r.customer_id ? 'c' : 'l') + (r.customer_id || r.lead_id), kind: r.customer_id ? 'c' : 'l',
      name: r.name || 'Noma\'lum', phone: r.phone || '', unread: Number(r.unread), last_text: r.last_text, last_dir: r.last_dir, t: r.t })) });
  } catch (e) { next(e); }
});

// Yangi suhbat boshlash uchun: botga ulangan xaridorlar
router.get('/chat/contacts', adminOnly, async (req, res, next) => {
  try {
    const s = '%' + String(req.query.q || '').trim().toLowerCase() + '%';
    const rows = (await q(`SELECT id, name, phone FROM customers WHERE tg_chat_id IS NOT NULL
      AND (lower(name) LIKE $1 OR coalesce(phone, '') LIKE $1) ORDER BY lower(name) LIMIT 40`, [s])).rows;
    res.json({ contacts: rows.map(r => ({ key: 'c' + r.id, name: r.name, phone: r.phone || '' })) });
  } catch (e) { next(e); }
});

router.get('/chat/unread', adminOnly, async (req, res, next) => {
  try {
    res.json({ count: Number((await q(`SELECT count(*) AS c FROM messages WHERE direction = 'in' AND NOT is_read`)).rows[0].c) });
  } catch (e) { next(e); }
});

router.get('/chat/:key', adminOnly, async (req, res, next) => {
  try {
    const c = await contactOf(req.params.key);
    const col = colOf(c.kind);
    const msgs = (await q(`SELECT id, direction, text, by_name, ${fmtT('created_at')} AS t FROM messages WHERE ${col} = $1 ORDER BY id DESC LIMIT 300`, [c.id])).rows.reverse();
    await q(`UPDATE messages SET is_read = true WHERE ${col} = $1 AND direction = 'in' AND NOT is_read`, [c.id]);
    res.json({ contact: { key: req.params.key, kind: c.kind, name: c.name, phone: c.phone || '', has_bot: !!c.tg_chat_id, debt: Number(c.debt_uzs) || 0 },
      messages: msgs.map(m => ({ id: m.id, dir: m.direction, text: m.text, by: m.by_name || '', t: m.t })) });
  } catch (e) { next(e); }
});

router.post('/chat/:key/send', adminOnly, async (req, res, next) => {
  try {
    const text = String(req.body.text || '').trim().slice(0, 3000);
    if (!text) throw new Error('Xabar matnini yozing');
    const c = await contactOf(req.params.key);
    if (!process.env.BOT_TOKEN) throw new Error('Telegram bot ulanmagan (BOT_TOKEN yo\'q) — xabar yuborib bo\'lmaydi');
    if (!c.tg_chat_id) throw new Error('Mijoz botga ulanmagan' + (c.phone ? ' — telefon qiling: ' + c.phone : ''));
    const ok = await require('../bot').sendText(c.tg_chat_id, text);
    if (!ok) throw new Error('Yuborilmadi (mijoz botni to\'xtatgan bo\'lishi mumkin)');
    await q(`INSERT INTO messages (${colOf(c.kind)}, direction, text, by_name, is_read) VALUES ($1, 'out', $2, $3, true)`, [c.id, text, req.user.name || 'admin']);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
