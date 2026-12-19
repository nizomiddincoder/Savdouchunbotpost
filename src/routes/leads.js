/* Leadlar (potentsial mijozlar) va sotuv voronkasi */
const router = require('express').Router();
const { pool, q } = require('../db');
const { middleware } = require('../auth');
const { cleanName, cleanPhone, findByPhone, findByName, createCustomer } = require('../customers');

const adminOnly = middleware('admin');
const TZ = 'Asia/Tashkent';
const TODAY = `(now() AT TIME ZONE '${TZ}')::date`;

const STAGES = [
  { key: 'new', name: 'Yangi', color: '#3B82F6' },
  { key: 'negotiation', name: 'Peregavor', color: '#F59E0B' },
  { key: 'no_answer', name: "Ko'tarmadi", color: '#EF4444' },
  { key: 'callback', name: 'Qayta aloqa', color: '#F97316' },
  { key: 'won', name: '100% Zakaz', color: '#10B981' },
  { key: 'lost', name: 'Otkaz', color: '#94A3B8' }
];
const SOURCES = [
  { key: 'target', name: 'Target (Meta)', color: '#818CF8' },
  { key: 'instagram', name: 'Instagram', color: '#E1306C' },
  { key: 'telegram', name: 'Telegram', color: '#38BDF8' },
  { key: 'phone', name: 'Telefon', color: '#10B981' },
  { key: 'office', name: 'Ofisga keldi', color: '#F59E0B' },
  { key: 'sayt', name: 'Sayt orqali', color: '#3B82F6' },
  { key: 'boshqa', name: 'Boshqa', color: '#94A3B8' }
];
const stageOk = k => STAGES.some(s => s.key === k);
const sourceOk = k => SOURCES.some(s => s.key === k);
const num = v => Number(v) || 0;

// Davr sharti (leadning kelgan sanasi bo'yicha)
function rangeSql(r) {
  if (r === 'today') return `l.created_at AT TIME ZONE '${TZ}' >= ${TODAY}`;
  if (r === 'week') return `(l.created_at AT TIME ZONE '${TZ}')::date >= ${TODAY} - ((extract(isodow FROM ${TODAY})::int) - 1)`;
  if (r === 'month') return `(l.created_at AT TIME ZONE '${TZ}')::date >= date_trunc('month', ${TODAY})::date`;
  return 'true';
}

const COLS = `l.id, l.name, l.phone, l.source, l.stage, l.note, l.amount_uzs, l.assigned_name, l.customer_id, l.lost_reason,
  to_char(l.next_contact, 'YYYY-MM-DD') AS next_contact, l.created_at, l.updated_at, l.closed_at,
  (l.next_contact IS NOT NULL AND l.next_contact < ${TODAY} AND l.stage NOT IN ('won','lost')) AS overdue,
  (l.next_contact = ${TODAY} AND l.stage NOT IN ('won','lost')) AS due_today`;

router.get('/leads/meta', adminOnly, (req, res) => res.json({ stages: STAGES, sources: SOURCES }));

router.get('/leads', adminOnly, async (req, res, next) => {
  try {
    const where = ['l.is_deleted = false'], args = [];
    if (stageOk(req.query.stage)) { args.push(req.query.stage); where.push(`l.stage = $${args.length}`); }
    if (sourceOk(req.query.source)) { args.push(req.query.source); where.push(`l.source = $${args.length}`); }
    const s = String(req.query.q || '').trim();
    if (s) { args.push('%' + s.toLowerCase() + '%'); where.push(`(lower(l.name) LIKE $${args.length} OR l.phone LIKE $${args.length} OR lower(coalesce(l.note,'')) LIKE $${args.length})`); }
    where.push(rangeSql(req.query.range));
    const { rows } = await q(`SELECT ${COLS} FROM leads l WHERE ${where.join(' AND ')} ORDER BY l.updated_at DESC LIMIT 600`, args);
    res.json({ leads: rows.map(r => ({ ...r, amount_uzs: num(r.amount_uzs) })) });
  } catch (e) { next(e); }
});

// Voronka: bosqichlar, manbalar, konversiya
router.get('/leads/stats', adminOnly, async (req, res, next) => {
  try {
    const range = ['today', 'week', 'month', 'all'].includes(req.query.range) ? req.query.range : 'month';
    const w = `l.is_deleted = false AND ${rangeSql(range)}`;
    const byStage = (await q(`SELECT l.stage, count(*)::int AS c, coalesce(sum(l.amount_uzs), 0) AS s FROM leads l WHERE ${w} GROUP BY l.stage`)).rows;
    const bySource = (await q(`SELECT l.source, count(*)::int AS c, count(*) FILTER (WHERE l.stage = 'won')::int AS won,
        coalesce(sum(l.amount_uzs) FILTER (WHERE l.stage = 'won'), 0) AS s FROM leads l WHERE ${w} GROUP BY l.source`)).rows;
    const todo = (await q(`SELECT count(*) FILTER (WHERE next_contact < ${TODAY})::int AS overdue,
        count(*) FILTER (WHERE next_contact = ${TODAY})::int AS today
      FROM leads l WHERE l.is_deleted = false AND l.stage NOT IN ('won','lost') AND l.next_contact IS NOT NULL`)).rows[0];
    // Oxirgi 8 hafta: har hafta qaysi manbadan nechta lead kelgan (davr filtridan mustaqil)
    const wk = (await q(`SELECT to_char(date_trunc('week', l.created_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD') AS w, l.source, count(*)::int AS c
        FROM leads l WHERE l.is_deleted = false AND (l.created_at AT TIME ZONE '${TZ}')::date >= ${TODAY} - 55
        GROUP BY 1, 2 ORDER BY 1`)).rows;
    const mondays = (await q(`SELECT to_char(date_trunc('week', ${TODAY})::date - (g * 7), 'YYYY-MM-DD') AS w FROM generate_series(7, 0, -1) g`)).rows.map(r => r.w);
    const trend = mondays.map(m => { const by = {}; let tot = 0; wk.filter(x => x.w === m).forEach(x => { by[x.source] = x.c; tot += x.c; }); return { w: m, total: tot, by }; });
    const ops = (await q(`SELECT coalesce(l.assigned_name, 'Biriktirilmagan') AS name, count(*)::int AS c,
        count(*) FILTER (WHERE l.stage NOT IN ('won','lost'))::int AS active, count(*) FILTER (WHERE l.stage = 'won')::int AS won,
        count(*) FILTER (WHERE l.stage = 'lost')::int AS lost, coalesce(sum(l.amount_uzs) FILTER (WHERE l.stage = 'won'), 0) AS s
      FROM leads l WHERE ${w} GROUP BY 1 ORDER BY c DESC`)).rows;
    const lostWhy = (await q(`SELECT coalesce(nullif(l.lost_reason, ''), 'Sabab ko''rsatilmagan') AS reason, count(*)::int AS c
      FROM leads l WHERE ${w} AND l.stage = 'lost' GROUP BY 1 ORDER BY c DESC LIMIT 6`)).rows;
    const total = byStage.reduce((a, r) => a + r.c, 0);
    const stages = STAGES.map(st => {
      const r = byStage.find(x => x.stage === st.key);
      return { ...st, c: r ? r.c : 0, s: r ? num(r.s) : 0 };
    });
    const won = stages.find(x => x.key === 'won'), lost = stages.find(x => x.key === 'lost');
    res.json({
      range, total, won: won.c, lost: lost.c, active: total - won.c - lost.c,
      won_sum: won.s, conversion: total ? Math.round(won.c * 1000 / total) / 10 : 0,
      stages,
      sources: SOURCES.map(so => {
        const r = bySource.find(x => x.source === so.key);
        const c = r ? r.c : 0, wn = r ? r.won : 0;
        return { ...so, c, won: wn, s: r ? num(r.s) : 0, conversion: c ? Math.round(wn * 1000 / c) / 10 : 0, share: total ? Math.round(c * 1000 / total) / 10 : 0 };
      }).filter(x => x.c > 0).sort((a, b) => b.c - a.c),
      trend,
      operators: ops.map(o => ({ name: o.name, c: o.c, active: o.active, won: o.won, lost: o.lost, s: num(o.s), conversion: o.c ? Math.round(o.won * 1000 / o.c) / 10 : 0 })),
      lost_reasons: lostWhy,
      overdue: todo.overdue, today: todo.today
    });
  } catch (e) { next(e); }
});

function parseBody(b, partial) {
  const out = {};
  if (!partial || b.name !== undefined) {
    out.name = cleanName(b.name);
    if (out.name.length < 2) throw new Error('Lead ismini kiriting (kamida 2 harf)');
  }
  if (!partial || b.phone !== undefined) out.phone = cleanPhone(b.phone, false);
  if (!partial || b.source !== undefined) out.source = sourceOk(b.source) ? b.source : 'boshqa';
  if (!partial || b.note !== undefined) out.note = String(b.note || '').trim().slice(0, 1000) || null;
  if (!partial || b.amount_uzs !== undefined) {
    out.amount_uzs = Math.max(0, Math.round(Number(b.amount_uzs) || 0));
  }
  if (!partial || b.assigned_name !== undefined) out.assigned_name = String(b.assigned_name || '').trim().slice(0, 80) || null;
  if (!partial || b.next_contact !== undefined) {
    const d = String(b.next_contact || '');
    if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error("Aloqa sanasi noto'g'ri");
    out.next_contact = d || null;
  }
  return out;
}

async function logStage(client, id, from, to, by) {
  await client.query('INSERT INTO lead_log (lead_id, from_stage, to_stage, by_name) VALUES ($1, $2, $3, $4)', [id, from, to, by || 'admin']);
}

router.post('/leads', adminOnly, async (req, res, next) => {
  try {
    const d = parseBody(req.body, false);
    const stage = stageOk(req.body.stage) ? req.body.stage : 'new';
    const { rows } = await q(
      `INSERT INTO leads (name, phone, source, stage, note, amount_uzs, assigned_name, next_contact, closed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $4 IN ('won','lost') THEN now() END) RETURNING id`,
      [d.name, d.phone, d.source, stage, d.note, d.amount_uzs, d.assigned_name, d.next_contact]);
    await logStage(pool, rows[0].id, null, stage, req.user.name);
    res.json({ ok: true, id: rows[0].id });
  } catch (e) { next(e); }
});

router.get('/leads/:id', adminOnly, async (req, res, next) => {
  try {
    const l = (await q(`SELECT ${COLS} FROM leads l WHERE l.id = $1 AND l.is_deleted = false`, [req.params.id])).rows[0];
    if (!l) throw new Error('Lead topilmadi');
    const log = (await q('SELECT from_stage, to_stage, by_name, created_at FROM lead_log WHERE lead_id = $1 ORDER BY id DESC LIMIT 50', [l.id])).rows;
    const cust = l.customer_id ? (await q('SELECT id, name, phone FROM customers WHERE id = $1', [l.customer_id])).rows[0] : null;
    res.json({ lead: { ...l, amount_uzs: num(l.amount_uzs) }, log, customer: cust || null });
  } catch (e) { next(e); }
});

router.patch('/leads/:id', adminOnly, async (req, res, next) => {
  try {
    const d = parseBody(req.body, true);
    const keys = Object.keys(d);
    if (!keys.length) return res.json({ ok: true });
    const sets = keys.map((k, i) => `${k} = $${i + 2}`);
    const r = await q(`UPDATE leads SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND is_deleted = false RETURNING id`, [req.params.id, ...keys.map(k => d[k])]);
    if (!r.rows.length) throw new Error('Lead topilmadi');
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Bosqichni o'zgartirish (Kanban'da sudrash yoki tanlash)
router.post('/leads/:id/stage', adminOnly, async (req, res, next) => {
  try {
    const to = req.body.stage;
    if (!stageOk(to)) throw new Error("Bosqich noto'g'ri");
    const cur = (await q('SELECT stage FROM leads WHERE id = $1 AND is_deleted = false', [req.params.id])).rows[0];
    if (!cur) throw new Error('Lead topilmadi');
    if (cur.stage === to) return res.json({ ok: true });
    const reason = to === 'lost' ? (String(req.body.reason || '').trim().slice(0, 200) || null) : null;
    await q(`UPDATE leads SET stage = $2, updated_at = now(),
        closed_at = CASE WHEN $2 IN ('won','lost') THEN now() ELSE NULL END,
        lost_reason = CASE WHEN $2 = 'lost' THEN $3 ELSE NULL END WHERE id = $1`, [req.params.id, to, reason]);
    await logStage(pool, +req.params.id, cur.stage, to, req.user.name);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Leaddan xaridor yaratish (telefon yoki ism bo'yicha mavjud bo'lsa — shunga bog'laydi) va "100% Zakaz"ga o'tkazish
router.post('/leads/:id/convert', adminOnly, async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const l = (await client.query('SELECT * FROM leads WHERE id = $1 AND is_deleted = false FOR UPDATE', [req.params.id])).rows[0];
    if (!l) throw new Error('Lead topilmadi');
    if (l.customer_id) throw new Error('Bu lead allaqachon xaridorga aylangan');
    let cust = l.phone ? await findByPhone(client, l.phone) : null;
    if (!cust) cust = await findByName(client, l.name);
    let created = false;
    if (!cust) {
      if (!l.phone) throw new Error("Xaridor yaratish uchun leadga telefon raqam kiriting");
      cust = await createCustomer(client, { name: l.name, phone: l.phone });
      created = true;
    }
    await client.query(`UPDATE leads SET customer_id = $2, stage = 'won', closed_at = coalesce(closed_at, now()), updated_at = now() WHERE id = $1`, [l.id, cust.id]);
    if (l.stage !== 'won') await logStage(client, l.id, l.stage, 'won', req.user.name);
    await client.query('COMMIT');
    if (l.tg_chat_id) {
      const cu = (await q('SELECT tg_chat_id FROM customers WHERE id = $1', [cust.id])).rows[0];
      if (cu && !cu.tg_chat_id) {
        await q('UPDATE customers SET tg_chat_id = $1, tg_username = coalesce($2, tg_username) WHERE id = $3', [l.tg_chat_id, l.tg_username, cust.id]);
        require('../bot').welcomeCustomer(l.tg_chat_id, cust).catch(() => {});
      }
    }
    res.json({ ok: true, customer: { id: cust.id, name: cust.name }, created });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    next(e);
  } finally { client.release(); }
});

router.delete('/leads/:id', adminOnly, async (req, res, next) => {
  try {
    await q('UPDATE leads SET is_deleted = true, updated_at = now() WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
module.exports.STAGES = STAGES;
module.exports.SOURCES = SOURCES;
