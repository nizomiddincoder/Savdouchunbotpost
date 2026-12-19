const router = require('express').Router();
const ExcelJS = { Workbook: function () { return new (require('exceljs').Workbook)(...arguments); } }; // sekin yuklanadi — faqat Excel kerak bo'lganda
const { pool, q, getSettings } = require('../db');
const { middleware, hashPin, checkPin } = require('../auth');
const { createCustomer, searchSql } = require('../customers');

const anyAuth = middleware();
const adminOnly = middleware('admin');
const TZ = 'Asia/Tashkent';
const TODAY = `(now() AT TIME ZONE '${TZ}')::date`;
const MONTH_START = `date_trunc('month', now() AT TIME ZONE '${TZ}')`;

/* ================= Sotuvchilar ================= */
function genPin() { return String(Math.floor(1000 + Math.random() * 9000)); }

async function uniquePin(excludeId) {
  const { rows } = await q('SELECT id, pin_hash FROM sellers WHERE is_active = true AND id <> COALESCE($1, 0)', [excludeId || null]);
  for (let i = 0; i < 300; i++) {
    const p = genPin();
    if (!rows.some(r => checkPin(p, r.pin_hash))) return p;
  }
  throw new Error('PIN yaratib bo\'lmadi, qayta urinib ko\'ring');
}

// Balans = hisoblangan oylik − berilgan avans (so'mda). Musbat = xodimga chiqadigan, manfiy = xodim qarzdor.
const BAL_EXPR = `(SELECT coalesce(sum(CASE WHEN t.type='oylik' THEN t.amount_uzs ELSE -t.amount_uzs END), 0) FROM employee_tx t WHERE t.seller_id = s.id)`;

router.get('/sellers', adminOnly, async (req, res, next) => {
  try {
    const { rows } = await q(`
      SELECT s.id, s.name, s.phone, s.is_active, s.pin_view,
        s.salary_amount, s.salary_currency, to_char(s.hired_at, 'YYYY-MM-DD') AS hired_at,
        ${BAL_EXPR} AS balance_uzs,
        (SELECT max(t.created_at) FROM employee_tx t WHERE t.seller_id = s.id) AS last_tx,
        (SELECT count(*) FROM sales v WHERE v.seller_id = s.id AND v.is_cancelled = false AND (v.created_at AT TIME ZONE '${TZ}')::date = ${TODAY}) AS today_c,
        (SELECT coalesce(sum(v.total_uzs), 0) FROM sales v WHERE v.seller_id = s.id AND v.is_cancelled = false AND (v.created_at AT TIME ZONE '${TZ}')::date = ${TODAY}) AS today_s,
        (SELECT count(*) FROM sales v WHERE v.seller_id = s.id AND v.is_cancelled = false AND (v.created_at AT TIME ZONE '${TZ}') >= ${MONTH_START}) AS month_c,
        (SELECT coalesce(sum(v.total_uzs), 0) FROM sales v WHERE v.seller_id = s.id AND v.is_cancelled = false AND (v.created_at AT TIME ZONE '${TZ}') >= ${MONTH_START}) AS month_s
      FROM sellers s WHERE s.is_system = false ORDER BY s.is_active DESC, s.name`);
    res.json({
      sellers: rows.map(r => ({
        id: r.id, name: r.name, phone: r.phone || '', pin_view: r.pin_view || '', is_active: r.is_active,
        salary_amount: Number(r.salary_amount), salary_currency: r.salary_currency || 'UZS', hired_at: r.hired_at,
        balance_uzs: Number(r.balance_uzs),
        last_tx: r.last_tx ? new Date(r.last_tx).toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16) : null,
        today_c: Number(r.today_c), today_s: Number(r.today_s),
        month_c: Number(r.month_c), month_s: Number(r.month_s)
      }))
    });
  } catch (e) { next(e); }
});

router.post('/sellers', adminOnly, async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2) throw new Error('Sotuvchi ismini kiriting');
    const phone = String(req.body.phone || '').replace(/[^\d+]/g, '');
    if (!/^\+?\d{7,15}$/.test(phone)) throw new Error("Sotuvchi telefon raqami shart (masalan: 901234567 yoki +998901234567)");
    const pin = await uniquePin();
    const { rows } = await q('INSERT INTO sellers (name, phone, pin_hash, pin_view) VALUES ($1, $2, $3, $4) RETURNING id', [name, phone, hashPin(pin), pin]);
    res.json({ id: rows[0].id, pin });
  } catch (e) { next(e); }
});

router.post('/sellers/:id/reset-pin', adminOnly, async (req, res, next) => {
  try {
    const pin = await uniquePin(+req.params.id);
    await q('UPDATE sellers SET pin_hash = $1, pin_view = $2 WHERE id = $3', [hashPin(pin), pin, req.params.id]);
    res.json({ pin });
  } catch (e) { next(e); }
});

router.patch('/sellers/:id', adminOnly, async (req, res, next) => {
  try {
    if (typeof req.body.is_active === 'boolean') await q('UPDATE sellers SET is_active = $1 WHERE id = $2', [req.body.is_active, req.params.id]);
    if (req.body.name) await q('UPDATE sellers SET name = $1 WHERE id = $2', [String(req.body.name).trim().slice(0, 60), req.params.id]);
    if (req.body.phone !== undefined) {
      const ph = String(req.body.phone || '').replace(/[^\d+]/g, '');
      if (!/^\+?\d{7,15}$/.test(ph)) throw new Error("Sotuvchi telefon raqami noto'g'ri yoki bo'sh");
      await q('UPDATE sellers SET phone = $1 WHERE id = $2', [ph, req.params.id]);
    }
    // Oylik maosh (summa + valyuta)
    if (req.body.salary_amount !== undefined) {
      const amt = Math.round(Number(req.body.salary_amount) * 100) / 100;
      if (!isFinite(amt) || amt < 0) throw new Error('Oylik maosh summasi noto\'g\'ri');
      const cur = req.body.salary_currency === 'USD' ? 'USD' : 'UZS';
      await q('UPDATE sellers SET salary_amount = $1, salary_currency = $2 WHERE id = $3', [amt, cur, req.params.id]);
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ================= Xodim maoshi: avans va oylik ================= */
// Kiritilgan summani (valyuta bilan) so'mga aylantiradi
function toUzs(amount, currency, rate) {
  return currency === 'USD' ? Math.round(Number(amount) * Number(rate || 0)) : Math.round(Number(amount));
}

// Bitta moliyaviy harakat yozadi va xodimga xabar yuboradi
async function addEmployeeTx(sellerId, type, body, byName) {
  const s = (await q('SELECT id, name, salary_currency, tg_chat_id FROM sellers WHERE id = $1 AND is_system = false', [sellerId])).rows[0];
  if (!s) throw new Error('Xodim topilmadi');
  const st = await getSettings();
  const rate = Number(st.usd_rate);
  const currency = body.currency === 'USD' ? 'USD' : 'UZS';
  const orig = Math.round(Number(body.amount) * 100) / 100;
  if (!isFinite(orig) || orig <= 0) throw new Error('Summani kiriting');
  if (currency === 'USD' && !(rate > 0)) throw new Error('USD kursi belgilanmagan');
  const uzs = toUzs(orig, currency, rate);
  const note = String(body.note || '').trim().slice(0, 200) || null;
  const row = (await q(
    `INSERT INTO employee_tx (seller_id, type, amount_uzs, orig_amount, currency, usd_rate, note, by_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, created_at`,
    [sellerId, type, uzs, orig, currency, rate || null, note, byName || 'Admin'])).rows[0];
  const bal = Number((await q(`SELECT coalesce(sum(CASE WHEN type='oylik' THEN amount_uzs ELSE -amount_uzs END), 0) AS b FROM employee_tx WHERE seller_id = $1`, [sellerId])).rows[0].b);
  // Telegram xabar (xodim botni ishga tushirgan bo'lsa)
  try {
    const { notifySalary } = require('../bot');
    notifySalary(s, { type, amount_uzs: uzs, note, balance_uzs: bal }).catch(() => {});
  } catch (e) { /* bot yo'q bo'lsa — ilova ichidagi xabar ishlaydi */ }
  return { id: row.id, balance_uzs: bal };
}

// Avans berish (xodimga pul berildi — balansdan chiqim)
router.post('/sellers/:id/advance', adminOnly, async (req, res, next) => {
  try { res.json({ ok: true, ...(await addEmployeeTx(+req.params.id, 'avans', req.body, req.user.name)) }); }
  catch (e) { next(e); }
});

// Oylik qo'shish (maosh hisoblandi — balansga kirim)
router.post('/sellers/:id/salary', adminOnly, async (req, res, next) => {
  try { res.json({ ok: true, ...(await addEmployeeTx(+req.params.id, 'oylik', req.body, req.user.name)) }); }
  catch (e) { next(e); }
});

// Xodim moliyaviy tarixi + balans (admin ko'rinishi)
router.get('/sellers/:id/ledger', adminOnly, async (req, res, next) => {
  try {
    const s = (await q(`SELECT id, name, phone, salary_amount, salary_currency, is_active, pin_view, to_char(hired_at,'YYYY-MM-DD') AS hired_at FROM sellers WHERE id = $1 AND is_system = false`, [req.params.id])).rows[0];
    if (!s) throw new Error('Xodim topilmadi');
    const txs = (await q(`
      SELECT id, type, amount_uzs, orig_amount, currency, note, by_name,
        to_char((created_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD HH24:MI') AS t
      FROM employee_tx WHERE seller_id = $1 ORDER BY id DESC LIMIT 300`, [req.params.id])).rows;
    const bal = Number((await q(`SELECT coalesce(sum(CASE WHEN type='oylik' THEN amount_uzs ELSE -amount_uzs END), 0) AS b FROM employee_tx WHERE seller_id = $1`, [req.params.id])).rows[0].b);
    const sums = (await q(`SELECT
        coalesce(sum(amount_uzs) FILTER (WHERE type='oylik'),0) AS oylik,
        coalesce(sum(amount_uzs) FILTER (WHERE type='avans'),0) AS avans FROM employee_tx WHERE seller_id = $1`, [req.params.id])).rows[0];
    res.json({
      seller: { id: s.id, name: s.name, phone: s.phone || '', salary_amount: Number(s.salary_amount), salary_currency: s.salary_currency || 'UZS', hired_at: s.hired_at, is_active: s.is_active, pin_view: s.pin_view || '' },
      balance_uzs: bal, total_oylik: Number(sums.oylik), total_avans: Number(sums.avans),
      txs: txs.map(t => ({ id: t.id, type: t.type, amount_uzs: Number(t.amount_uzs), orig_amount: Number(t.orig_amount), currency: t.currency, note: t.note, by_name: t.by_name, t: t.t }))
    });
  } catch (e) { next(e); }
});

// Bitta harakatni o'chirish (xato yozilsa)
router.delete('/employee-tx/:txid', adminOnly, async (req, res, next) => {
  try {
    await q('DELETE FROM employee_tx WHERE id = $1', [req.params.txid]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ================= Taklif havolalari ================= */
const crypto = require('crypto');
function inviteLink(token) {
  const base = (process.env.APP_URL || '').replace(/\/+$/, '');
  return (base || '') + '/?invite=' + token;
}

router.post('/invites', adminOnly, async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const phone = String(req.body.phone || '').replace(/[^\d+]/g, '');
    if (phone && !/^\+?\d{7,15}$/.test(phone)) throw new Error("Telefon raqami noto'g'ri");
    const amt = Math.round(Number(req.body.salary_amount || 0) * 100) / 100;
    if (!isFinite(amt) || amt < 0) throw new Error('Oylik maosh summasi noto\'g\'ri');
    const cur = req.body.salary_currency === 'USD' ? 'USD' : 'UZS';
    const days = Math.min(Math.max(parseInt(req.body.days) || 7, 1), 90);
    const token = crypto.randomBytes(18).toString('base64url');
    const { rows } = await q(
      `INSERT INTO invites (token, name, phone, salary_amount, salary_currency, created_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, now() + ($7 || ' days')::interval) RETURNING id`,
      [token, name || null, phone || null, amt, cur, req.user.name || 'Admin', String(days)]);
    res.json({ id: rows[0].id, token, link: inviteLink(token) });
  } catch (e) { next(e); }
});

router.get('/invites', adminOnly, async (req, res, next) => {
  try {
    const { rows } = await q(`
      SELECT i.id, i.token, i.name, i.phone, i.salary_amount, i.salary_currency,
        i.used_by, s.name AS used_name, i.expires_at < now() AS expired,
        to_char((i.created_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD HH24:MI') AS created,
        to_char((i.used_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD HH24:MI') AS used,
        to_char((i.expires_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD HH24:MI') AS expires
      FROM invites i LEFT JOIN sellers s ON s.id = i.used_by
      ORDER BY i.id DESC LIMIT 100`);
    res.json({
      invites: rows.map(i => ({
        id: i.id, token: i.token, link: inviteLink(i.token), name: i.name, phone: i.phone,
        salary_amount: Number(i.salary_amount), salary_currency: i.salary_currency,
        status: i.used_by ? 'used' : (i.expired ? 'expired' : 'pending'),
        used_name: i.used_name, created: i.created, used: i.used, expires: i.expires
      }))
    });
  } catch (e) { next(e); }
});

router.delete('/invites/:id', adminOnly, async (req, res, next) => {
  try {
    await q('DELETE FROM invites WHERE id = $1 AND used_by IS NULL', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ================= Xaridorlar ================= */
router.get('/customers', adminOnly, async (req, res, next) => {
  try {
    const params = [];
    const s = searchSql(req.query.q, params, 'c');
    const debtOnly = req.query.debt === '1' ? ' AND c.debt_uzs > 0' : '';
    const order = req.query.sort === 'debt' ? 'c.debt_uzs DESC'
      : req.query.sort === 'spent' ? 'total_spent DESC'
      : req.query.sort === 'name' ? 'lower(c.name) ASC'
      : req.query.sort === 'name_desc' ? 'lower(c.name) DESC'
      : req.query.sort === 'new' ? 'c.created_at DESC'
      : req.query.sort === 'old' ? 'c.created_at ASC'
      : 'max(v.created_at) DESC NULLS LAST';
    // Sana oralig'i: shu davrda savdosi (bekor qilinmagan) bo'lgan xaridorlar
    const re = /^\d{4}-\d{2}-\d{2}$/;
    const dateConds = [];
    if (re.test(req.query.from || '')) { params.push(req.query.from); dateConds.push(`(v2.created_at AT TIME ZONE '${TZ}')::date >= $${params.length}::date`); }
    if (re.test(req.query.to || '')) { params.push(req.query.to); dateConds.push(`(v2.created_at AT TIME ZONE '${TZ}')::date <= $${params.length}::date`); }
    const dateCond = dateConds.length
      ? ` AND EXISTS (SELECT 1 FROM sales v2 WHERE v2.customer_id = c.id AND v2.is_cancelled = false AND ${dateConds.join(' AND ')})`
      : '';
    const { rows } = await q(`
      SELECT c.id, c.name, c.phone, c.debt_uzs, s.name AS first_seller, c.tg_chat_id IS NOT NULL AS from_bot, c.tg_username,
        c.created_at > now() - interval '3 days' AS is_new,
        to_char((c.created_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD') AS first_seen,
        count(v.id) FILTER (WHERE v.is_cancelled = false) AS visits,
        coalesce(sum(v.total_uzs) FILTER (WHERE v.is_cancelled = false), 0) AS total_spent,
        to_char(max(v.created_at) AT TIME ZONE '${TZ}', 'YYYY-MM-DD HH24:MI') AS last_visit
      FROM customers c
      LEFT JOIN sellers s ON s.id = c.first_seller_id
      LEFT JOIN sales v ON v.customer_id = c.id
      WHERE ${s.where}${debtOnly}${dateCond}
      GROUP BY c.id, c.name, c.phone, c.debt_uzs, s.name, c.created_at, c.tg_chat_id, c.tg_username
      ORDER BY ${s.rank ? s.rank + ', ' : ''}${order}
      LIMIT 500`, params);
    const tot = (await q('SELECT count(*) AS c, count(*) FILTER (WHERE debt_uzs > 0) AS d, coalesce(sum(debt_uzs), 0) AS s, count(*) FILTER (WHERE tg_chat_id IS NOT NULL) AS b FROM customers')).rows[0];
    // Tanlangan ro'yxatning (filtrlangan) umumiy qarzi
    const shownDebt = rows.reduce((a, r) => a + Number(r.debt_uzs || 0), 0);
    const shownDebtors = rows.filter(r => Number(r.debt_uzs) > 0).length;
    res.json({
      total: Number(tot.c), debtors: Number(tot.d), debt_sum: Number(tot.s), from_bot: Number(tot.b),
      shown_debt: shownDebt, shown_debtors: shownDebtors, shown: rows.length,
      customers: rows.map(r => ({
        id: r.id, name: r.name, phone: r.phone, first_seller: r.first_seller, first_seen: r.first_seen,
        visits: Number(r.visits), total_spent: Number(r.total_spent), last_visit: r.last_visit,
        debt_uzs: Number(r.debt_uzs), from_bot: r.from_bot, tg_username: r.tg_username, is_new: r.is_new
      }))
    });
  } catch (e) { next(e); }
});

router.get('/customers/names', anyAuth, async (req, res, next) => {
  try {
    const { rows } = await q('SELECT name, phone, debt_uzs FROM customers ORDER BY created_at DESC LIMIT 300');
    res.json({ names: rows.map(r => ({ name: r.name, phone: r.phone, debt: Number(r.debt_uzs) })) });
  } catch (e) { next(e); }
});

/* Xaridorlarni Excel'ga yuklab olish — hozirgi filtr (q, debt, from, to, sort) bo'yicha */
router.get('/customers/export.xlsx', adminOnly, async (req, res, next) => {
  try {
    const params = [];
    const s = searchSql(req.query.q, params, 'c');
    const debtOnly = req.query.debt === '1' ? ' AND c.debt_uzs > 0' : '';
    const order = req.query.sort === 'debt' ? 'c.debt_uzs DESC'
      : req.query.sort === 'spent' ? 'total_spent DESC'
      : req.query.sort === 'name' ? 'lower(c.name) ASC'
      : req.query.sort === 'name_desc' ? 'lower(c.name) DESC'
      : req.query.sort === 'new' ? 'c.created_at DESC'
      : req.query.sort === 'old' ? 'c.created_at ASC'
      : 'max(v.created_at) DESC NULLS LAST';
    const re = /^\d{4}-\d{2}-\d{2}$/;
    const dateConds = [];
    if (re.test(req.query.from || '')) { params.push(req.query.from); dateConds.push(`(v2.created_at AT TIME ZONE '${TZ}')::date >= $${params.length}::date`); }
    if (re.test(req.query.to || '')) { params.push(req.query.to); dateConds.push(`(v2.created_at AT TIME ZONE '${TZ}')::date <= $${params.length}::date`); }
    const dateCond = dateConds.length
      ? ` AND EXISTS (SELECT 1 FROM sales v2 WHERE v2.customer_id = c.id AND v2.is_cancelled = false AND ${dateConds.join(' AND ')})`
      : '';
    const { rows } = await q(`
      SELECT c.id, c.name, c.phone, c.debt_uzs, s.name AS first_seller, c.tg_chat_id IS NOT NULL AS from_bot, c.tg_username,
        c.created_at > now() - interval '3 days' AS is_new,
        to_char((c.created_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD') AS first_seen,
        count(v.id) FILTER (WHERE v.is_cancelled = false) AS visits,
        coalesce(sum(v.total_uzs) FILTER (WHERE v.is_cancelled = false), 0) AS total_spent,
        to_char(max(v.created_at) AT TIME ZONE '${TZ}', 'YYYY-MM-DD HH24:MI') AS last_visit
      FROM customers c
      LEFT JOIN sellers s ON s.id = c.first_seller_id
      LEFT JOIN sales v ON v.customer_id = c.id
      WHERE ${s.where}${debtOnly}${dateCond}
      GROUP BY c.id, c.name, c.phone, c.debt_uzs, s.name, c.created_at, c.tg_chat_id, c.tg_username
      ORDER BY ${s.rank ? s.rank + ', ' : ''}${order}
      LIMIT 10000`, params);
    const st = await getSettings();
    const rate = Number(st.usd_rate) || 0;
    const month = new Date().toLocaleDateString('sv-SE', { timeZone: TZ }).slice(0, 7);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Xaridorlar');
    ws.columns = [
      { header: '№', key: 'no', width: 6 },
      { header: 'Ism', key: 'name', width: 28 },
      { header: 'Telefon', key: 'phone', width: 16 },
      { header: "Qarz (so'm)", key: 'debt', width: 16 },
      { header: 'Qarz ($)', key: 'debt_usd', width: 12 },
      { header: 'Savdolar', key: 'visits', width: 10 },
      { header: "Jami xarid (so'm)", key: 'spent', width: 18 },
      { header: 'Oxirgi savdo', key: 'last', width: 17 },
      { header: 'Birinchi sotuvchi', key: 'seller', width: 18 },
      { header: "Ro'yxatga olingan", key: 'first', width: 17 },
      { header: 'Holati', key: 'status', width: 10 }
    ];
    rows.forEach((r, i) => ws.addRow({
      no: i + 1, name: r.name, phone: r.phone || '',
      debt: Number(r.debt_uzs),
      debt_usd: rate > 0 && Number(r.debt_uzs) > 0 ? Math.round(Number(r.debt_uzs) / rate * 100) / 100 : '',
      visits: Number(r.visits), spent: Number(r.total_spent),
      last: r.last_visit || '', seller: r.first_seller || '', first: r.first_seen || '',
      status: Number(r.debt_uzs) > 0 ? 'Qarzdor' : 'Toza'
    }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.eachRow((row, n) => { if (n > 1) { row.getCell(4).numFmt = '#,##0'; row.getCell(7).numFmt = '#,##0'; row.getCell(5).numFmt = '#,##0.00'; } });
    // Yakuniy qator: jami qarz
    const totalDebt = rows.reduce((a, r) => a + Number(r.debt_uzs || 0), 0);
    ws.addRow({});
    ws.addRow({ name: 'Jami: ' + rows.length + ' ta xaridor', debt: totalDebt, debt_usd: rate > 0 ? Math.round(totalDebt / rate * 100) / 100 : '' });
    ws.lastRow.font = { bold: true };

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="xaridorlar-' + month + '.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (e) { next(e); }
});

/* Sotuvchi uchun xaridorlar ro'yxati — "Eski mijoz" tugmasi shundan tanlaydi.
   Qidiruv serverda bajariladi (ism yoki telefon), shuning uchun mijozlar ko'p bo'lsa ham hammasi topiladi. */
router.get('/customers/list', anyAuth, async (req, res, next) => {
  try {
    // Ism (lotin/kirill, bir nechta so'z) yoki telefon raqami bo'yicha; boshidan mos kelganlar yuqorida
    const params = [];
    const s = searchSql(req.query.q, params, 'c');
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 300, 1), 1000);
    params.push(limit);
    const { rows } = await q(`
      SELECT c.id, c.name, c.phone, c.debt_uzs,
        count(v.id) FILTER (WHERE v.is_cancelled = false) AS visits,
        to_char(max(v.created_at) AT TIME ZONE '${TZ}', 'YYYY-MM-DD HH24:MI') AS last_visit
      FROM customers c
      LEFT JOIN sales v ON v.customer_id = c.id
      WHERE ${s.where}
      GROUP BY c.id, c.name, c.phone, c.debt_uzs
      ORDER BY ${s.rank ? s.rank + ', ' : ''}max(v.created_at) DESC NULLS LAST, c.name
      LIMIT $${params.length}`, params);
    const total = (await q('SELECT count(*) AS c FROM customers')).rows[0];
    res.json({
      total: Number(total.c),
      customers: rows.map(r => ({
        id: r.id, name: r.name, phone: r.phone || '', debt: Number(r.debt_uzs),
        visits: Number(r.visits), last_visit: r.last_visit
      }))
    });
  } catch (e) { next(e); }
});

/* Yangi xaridor — ism va telefon bilan. Mavjud xaridorni qayta yaratib bo'lmaydi */
router.post('/customers', anyAuth, async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const c = await createCustomer(client, {
      name: req.body.name,
      phone: req.body.phone,
      sellerId: req.user.role === 'seller' ? req.user.id : null
    });
    await client.query('COMMIT');
    res.json({
      ok: true,
      customer: {
        id: c.id, name: c.name, phone: c.phone || '', debt: Number(c.debt_uzs || 0),
        visits: 0, last_visit: null
      }
    });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    next(e);
  } finally {
    client.release();
  }
});

/* Xaridorning to'liq tarixi: savdolar + qarz harakatlari (faqat admin) */
/* ===== Qarzdorlarga qarzini to'lash haqida botdan xabar ===== */
async function debtMessage(c) {
  const st = await getSettings();
  const due = (await q(`SELECT to_char(min(due_date), 'DD.MM.YYYY') AS d, min(due_date) < (now() AT TIME ZONE '${TZ}')::date AS late
    FROM sales WHERE customer_id = $1 AND is_cancelled = false AND payment_method = 'nasiya' AND due_date IS NOT NULL`, [c.id])).rows[0];
  const sum = Math.round(Number(c.debt_uzs)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `📝 Hurmatli ${c.name}!\n\n${st.shop_name || 'Do\'kon'} oldidagi qarzingiz: ${sum} so'm.` +
    (due && due.d ? `\n⏰ To'lov muddati: ${due.d}${due.late ? ' (muddati o\'tgan!)' : ''}` : '') +
    `\n\nIltimos, qarzni to'lashni unutmang. Rahmat!`;
}
async function remindOne(c) {
  const bot = require('../bot');
  await bot.sendTo(c.tg_chat_id, await debtMessage(c));
}

router.post('/customers/remind-all', adminOnly, async (req, res, next) => {
  try {
    if (!process.env.BOT_TOKEN) throw new Error('Telegram bot ulanmagan (BOT_TOKEN yo\'q) — xabar yuborib bo\'lmaydi');
    const rows = (await q('SELECT id, name, phone, debt_uzs, tg_chat_id FROM customers WHERE debt_uzs > 0 ORDER BY debt_uzs DESC')).rows;
    let sent = 0; const noBot = [];
    for (const c of rows) {
      if (!c.tg_chat_id) { noBot.push({ name: c.name, phone: c.phone || '', debt: Number(c.debt_uzs) }); continue; }
      try { await remindOne(c); sent++; } catch (e) { noBot.push({ name: c.name, phone: c.phone || '', debt: Number(c.debt_uzs) }); }
      await new Promise(r => setTimeout(r, 60));
    }
    res.json({ ok: true, total: rows.length, sent, no_bot: noBot });
  } catch (e) { next(e); }
});

router.post('/customers/:id/remind', adminOnly, async (req, res, next) => {
  try {
    const c = (await q('SELECT id, name, phone, debt_uzs, tg_chat_id FROM customers WHERE id = $1', [req.params.id])).rows[0];
    if (!c) throw new Error('Xaridor topilmadi');
    if (!(Number(c.debt_uzs) > 0)) throw new Error('Bu xaridorning qarzi yo\'q');
    if (!process.env.BOT_TOKEN) throw new Error('Telegram bot ulanmagan (BOT_TOKEN yo\'q) — xabar yuborib bo\'lmaydi');
    if (!c.tg_chat_id) throw new Error('Xaridor botga ulanmagan — telefon qiling' + (c.phone ? ': ' + c.phone : ''));
    await remindOne(c);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.get('/customers/:id/history', adminOnly, async (req, res, next) => {
  try {
    const { rows } = await q(`
      SELECT c.id, c.name, c.phone, c.debt_uzs, s.name AS first_seller, c.tg_chat_id IS NOT NULL AS from_bot, c.tg_username,
        c.created_at > now() - interval '3 days' AS is_new,
        to_char((c.created_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD') AS first_seen
      FROM customers c LEFT JOIN sellers s ON s.id = c.first_seller_id
      WHERE c.id = $1`, [req.params.id]);
    const c = rows[0];
    if (!c) throw new Error('Xaridor topilmadi');
    const sales = (await q(`
      SELECT v.id, v.total_uzs, v.old_debt_uzs, v.payment_method, v.is_cancelled, v.cancelled_by,
        to_char((v.created_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD HH24:MI') AS t,
        sel.name AS seller_name,
        (SELECT count(*) FROM sale_items si WHERE si.sale_id = v.id) AS items_count
      FROM sales v JOIN sellers sel ON sel.id = v.seller_id
      WHERE v.customer_id = $1 ORDER BY v.id DESC LIMIT 200`, [req.params.id])).rows;
    const payments = (await q(`
      SELECT id, amount_uzs, kind, note, by_name, debt_after_uzs,
        to_char((created_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD HH24:MI') AS t
      FROM customer_payments WHERE customer_id = $1 ORDER BY id DESC LIMIT 200`, [req.params.id])).rows;
    res.json({
      customer: {
        id: c.id, name: c.name, phone: c.phone, debt_uzs: Number(c.debt_uzs),
        first_seller: c.first_seller, first_seen: c.first_seen
      },
      sales: sales.map(s => ({
        id: s.id, t: s.t, total_uzs: Number(s.total_uzs), old_debt_uzs: Number(s.old_debt_uzs),
        payment_method: s.payment_method, is_cancelled: s.is_cancelled, cancelled_by: s.cancelled_by,
        seller_name: s.seller_name, items_count: Number(s.items_count)
      })),
      payments: payments.map(p => ({
        id: p.id, t: p.t, amount_uzs: Number(p.amount_uzs), kind: p.kind, note: p.note,
        by_name: p.by_name, debt_after_uzs: Number(p.debt_after_uzs)
      }))
    });
  } catch (e) { next(e); }
});

/* Qarz to'lovini qayd etish (qarz kamayadi) */
router.post('/customers/:id/pay-debt', adminOnly, async (req, res, next) => {
  try {
    const amount = Math.round(Number(req.body.amount));
    if (!(amount > 0)) throw new Error("To'lov summasini kiriting");
    const note = String(req.body.note || '').trim().slice(0, 200) || null;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const c = (await client.query('SELECT id, debt_uzs FROM customers WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!c) throw new Error('Xaridor topilmadi');
      const debt = Number(c.debt_uzs);
      if (debt <= 0) throw new Error("Bu xaridorning qarzi yo'q");
      if (amount > debt) throw new Error("To'lov qarzdan katta bo'lmasligi kerak (qarz: " + debt + " so'm)");
      const upd = (await client.query('UPDATE customers SET debt_uzs = debt_uzs - $1 WHERE id = $2 RETURNING debt_uzs', [amount, c.id])).rows[0];
      await client.query(
        `INSERT INTO customer_payments (customer_id, amount_uzs, kind, note, by_name, debt_after_uzs)
         VALUES ($1, $2, 'payment', $3, $4, $5)`,
        [c.id, -amount, note, req.user.name, Number(upd.debt_uzs)]);
      await client.query('COMMIT');
      res.json({ ok: true, debt_uzs: Number(upd.debt_uzs) });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch (e) { next(e); }
});

/* Qarzni qo'lda tuzatish (admin istalgan qiymatga o'zgartiradi) */
router.patch('/customers/:id/debt', adminOnly, async (req, res, next) => {
  try {
    const newDebt = Math.round(Number(req.body.debt_uzs));
    if (!isFinite(newDebt) || newDebt < 0) throw new Error("Qarz summasi noto'g'ri");
    const reason = String(req.body.reason || '').trim().slice(0, 200) || 'admin tuzatdi';
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const c = (await client.query('SELECT id, debt_uzs FROM customers WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!c) throw new Error('Xaridor topilmadi');
      const delta = newDebt - Number(c.debt_uzs);
      if (delta !== 0) {
        await client.query('UPDATE customers SET debt_uzs = $1 WHERE id = $2', [newDebt, c.id]);
        await client.query(
          `INSERT INTO customer_payments (customer_id, amount_uzs, kind, note, by_name, debt_after_uzs)
           VALUES ($1, $2, 'adjust', $3, $4, $5)`,
          [c.id, delta, reason, req.user.name, newDebt]);
      }
      await client.query('COMMIT');
      res.json({ ok: true, debt_uzs: newDebt });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch (e) { next(e); }
});

/* ================= Dublikat xaridorlar (bir xil telefon) ================= */
// Telefonning oxirgi 9 raqami bo'yicha normallashtirish (998901234567 = 901234567)
const PHONE_KEY = `right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 9)`;
const PHONE_DIGITS = `regexp_replace(coalesce(phone, ''), '\\D', '', 'g')`;

/* Bir xil telefon raqamli xaridorlar guruhlari */
router.get('/customers/duplicates', adminOnly, async (req, res, next) => {
  try {
    const { rows } = await q(`
      WITH c AS (
        SELECT id, name, phone, debt_uzs, created_at,
          ${PHONE_KEY} AS pk,
          (SELECT count(*) FROM sales v WHERE v.customer_id = customers.id AND v.is_cancelled = false) AS visits,
          (SELECT coalesce(sum(v.total_uzs), 0) FROM sales v WHERE v.customer_id = customers.id AND v.is_cancelled = false) AS spent
        FROM customers
        WHERE length(${PHONE_DIGITS}) >= 7
      )
      SELECT pk, count(*) AS n,
        json_agg(json_build_object(
          'id', id, 'name', name, 'phone', phone, 'debt_uzs', debt_uzs,
          'visits', visits, 'spent', spent,
          'first_seen', to_char((created_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD')
        ) ORDER BY visits DESC, spent DESC, created_at) AS members
      FROM c GROUP BY pk HAVING count(*) > 1
      ORDER BY count(*) DESC, pk`);
    res.json({
      groups: rows.map(r => ({
        phone_key: r.pk,
        members: r.members.map(m => ({
          id: m.id, name: m.name, phone: m.phone, first_seen: m.first_seen,
          debt_uzs: Number(m.debt_uzs), visits: Number(m.visits), spent: Number(m.spent)
        }))
      }))
    });
  } catch (e) { next(e); }
});

/* Bir guruhni birlashtirish: keep_id — qoladigan xaridor; ids — birlashtiriladigan hammasi.
   Savdolar va qarz harakatlari keep_id ga ko'chiriladi, qarzlar QO'SHILADI, tarix saqlanadi. */
async function mergeInto(client, keepId, allIds, byName) {
  const ids = [...new Set(allIds.map(x => parseInt(x, 10)).filter(Boolean))];
  const others = ids.filter(x => x !== keepId);
  if (!others.length) return 0;
  const rows = (await client.query(
    'SELECT id, name, phone, debt_uzs FROM customers WHERE id = ANY($1::int[]) FOR UPDATE',
    [[keepId, ...others]])).rows;
  const keep = rows.find(r => r.id === keepId);
  if (!keep) throw new Error('Asosiy xaridor topilmadi');
  const merged = rows.filter(r => r.id !== keepId);
  if (!merged.length) return 0;
  const mergedIds = merged.map(r => r.id);
  // Savdolar va qarz harakatlarini asosiy xaridorga ko'chiramiz (savdodagi ism o'zgarmaydi)
  await client.query('UPDATE sales SET customer_id = $1 WHERE customer_id = ANY($2::int[])', [keepId, mergedIds]);
  await client.query('UPDATE customer_payments SET customer_id = $1 WHERE customer_id = ANY($2::int[])', [keepId, mergedIds]);
  // Birinchi sotuvchi bo'sh bo'lsa, birlashtirilganlardan olamiz
  await client.query(
    `UPDATE customers SET first_seller_id = coalesce(first_seller_id,
       (SELECT first_seller_id FROM customers WHERE id = ANY($2::int[]) AND first_seller_id IS NOT NULL LIMIT 1))
     WHERE id = $1`, [keepId, mergedIds]);
  const addDebt = merged.reduce((a, r) => a + Number(r.debt_uzs || 0), 0);
  const keepPhone = keep.phone || (merged.find(r => r.phone) || {}).phone || null;
  const newDebt = Number(keep.debt_uzs || 0) + addDebt;
  await client.query('UPDATE customers SET debt_uzs = $1, phone = $2 WHERE id = $3', [newDebt, keepPhone, keepId]);
  // Audit yozuvi — qarz tarixida "birlashtirildi" ko'rinib tursin
  await client.query(
    `INSERT INTO customer_payments (customer_id, amount_uzs, kind, note, by_name, debt_after_uzs)
     VALUES ($1, $2, 'adjust', $3, $4, $5)`,
    [keepId, addDebt, 'Dublikat birlashtirildi: ' + merged.map(r => r.name).join(', '), byName || 'Admin', newDebt]);
  await client.query('DELETE FROM customers WHERE id = ANY($1::int[])', [mergedIds]);
  return merged.length;
}

router.post('/customers/merge', adminOnly, async (req, res, next) => {
  try {
    const keepId = parseInt(req.body.keep_id, 10);
    const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
    if (!keepId) throw new Error('Qoldiriladigan xaridor tanlanmagan');
    if (ids.length < 2) throw new Error('Birlashtirish uchun kamida 2 ta xaridor kerak');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const n = await mergeInto(client, keepId, ids, req.user.name);
      await client.query('COMMIT');
      res.json({ ok: true, merged: n });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  } catch (e) { next(e); }
});

/* Barcha dublikatlarni avtomatik birlashtirish: har guruhda savdosi ko'pi (bo'lmasa eng eskisi) qoladi */
router.post('/customers/merge-all', adminOnly, async (req, res, next) => {
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const groups = (await client.query(`
        WITH c AS (
          SELECT id, ${PHONE_KEY} AS pk, created_at,
            (SELECT count(*) FROM sales v WHERE v.customer_id = customers.id AND v.is_cancelled = false) AS visits,
            (SELECT coalesce(sum(v.total_uzs), 0) FROM sales v WHERE v.customer_id = customers.id AND v.is_cancelled = false) AS spent
          FROM customers WHERE length(${PHONE_DIGITS}) >= 7
        )
        SELECT pk,
          (array_agg(id ORDER BY visits DESC, spent DESC, created_at))[1] AS keep_id,
          array_agg(id) AS ids
        FROM c GROUP BY pk HAVING count(*) > 1`)).rows;
      let total = 0;
      for (const g of groups) total += await mergeInto(client, g.keep_id, g.ids, req.user.name);
      await client.query('COMMIT');
      res.json({ ok: true, groups: groups.length, merged: total });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  } catch (e) { next(e); }
});

/* ================= Dashboard ================= */
router.get('/stats/dashboard', adminOnly, async (req, res, next) => {
  try {
    const day = (await q(`SELECT count(*) FILTER (WHERE is_cancelled = false) AS c,
        coalesce(sum(total_uzs) FILTER (WHERE is_cancelled = false), 0) AS s,
        count(*) FILTER (WHERE is_cancelled) AS cc,
        coalesce(sum(total_uzs) FILTER (WHERE is_cancelled), 0) AS cs
      FROM sales WHERE (created_at AT TIME ZONE '${TZ}')::date = ${TODAY}`)).rows[0];
    const month = (await q(`SELECT count(*) FILTER (WHERE is_cancelled = false) AS c,
        coalesce(sum(total_uzs) FILTER (WHERE is_cancelled = false), 0) AS s
      FROM sales WHERE (created_at AT TIME ZONE '${TZ}') >= ${MONTH_START}`)).rows[0];
    const sellers = (await q(`SELECT sel.name, count(*) AS c, coalesce(sum(v.total_uzs), 0) AS s
      FROM sales v JOIN sellers sel ON sel.id = v.seller_id
      WHERE v.is_cancelled = false AND (v.created_at AT TIME ZONE '${TZ}') >= ${MONTH_START}
      GROUP BY sel.name ORDER BY s DESC`)).rows;
    const top = (await q(`SELECT si.product_name AS name, sum(si.qty) AS qty, sum(si.line_total_uzs) AS s
      FROM sale_items si JOIN sales v ON v.id = si.sale_id
      WHERE v.is_cancelled = false AND (v.created_at AT TIME ZONE '${TZ}') >= ${MONTH_START}
      GROUP BY si.product_name ORDER BY s DESC LIMIT 10`)).rows;
    const cust = (await q(`SELECT
        count(DISTINCT c.id) FILTER (WHERE (c.created_at AT TIME ZONE '${TZ}')::date = ${TODAY}) AS new_today,
        count(DISTINCT v.customer_id) FILTER (WHERE v.is_cancelled = false AND (v.created_at AT TIME ZONE '${TZ}')::date = ${TODAY}
          AND (c.created_at AT TIME ZONE '${TZ}')::date < ${TODAY}) AS returning_today
      FROM customers c LEFT JOIN sales v ON v.customer_id = c.id`)).rows[0];
    // Grafik uchun: oxirgi 7 kun va oxirgi 6 oy (bo'sh kunlar 0 bilan)
    const days = (await q(`
      SELECT to_char(d, 'YYYY-MM-DD') AS k, coalesce(sum(v.total_uzs) FILTER (WHERE v.is_cancelled = false), 0) AS s,
        count(v.id) FILTER (WHERE v.is_cancelled = false) AS c
      FROM generate_series(${TODAY} - 6, ${TODAY}, interval '1 day') d
      LEFT JOIN sales v ON (v.created_at AT TIME ZONE '${TZ}')::date = d::date
      GROUP BY d ORDER BY d`)).rows;
    const months = (await q(`
      SELECT to_char(m, 'YYYY-MM') AS k, coalesce(sum(v.total_uzs) FILTER (WHERE v.is_cancelled = false), 0) AS s,
        count(v.id) FILTER (WHERE v.is_cancelled = false) AS c
      FROM generate_series(${MONTH_START} - interval '5 months', ${MONTH_START}, interval '1 month') m
      LEFT JOIN sales v ON date_trunc('month', v.created_at AT TIME ZONE '${TZ}') = m
      GROUP BY m ORDER BY m`)).rows;
    const pays = (await q(`SELECT payment_method AS k, count(*) AS c, coalesce(sum(total_uzs), 0) AS s
      FROM sales WHERE is_cancelled = false AND (created_at AT TIME ZONE '${TZ}') >= ${MONTH_START}
      GROUP BY payment_method`)).rows;
    const debt = (await q(`SELECT count(*) FILTER (WHERE debt_uzs > 0) AS c, coalesce(sum(debt_uzs), 0) AS s, count(*) AS total FROM customers`)).rows[0];
    const recent = (await q(`
      SELECT v.id, v.customer_name, v.total_uzs, v.payment_method, v.is_cancelled, sel.name AS seller_name,
        to_char((v.created_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD') AS d, to_char((v.created_at AT TIME ZONE '${TZ}'), 'HH24:MI') AS t
      FROM sales v JOIN sellers sel ON sel.id = v.seller_id ORDER BY v.id DESC LIMIT 6`)).rows;
    // Eng ko'p xarid qilgan mijozlar (bekor qilinmagan savdolar bo'yicha)
    const topCust = (await q(`SELECT c.id, c.name, c.phone, count(v.id) AS c, coalesce(sum(v.total_uzs), 0) AS s
      FROM sales v JOIN customers c ON c.id = v.customer_id
      WHERE v.is_cancelled = false GROUP BY c.id, c.name, c.phone HAVING coalesce(sum(v.total_uzs), 0) > 0 ORDER BY s DESC LIMIT 8`)).rows;
    // Qarzdorlar: eng katta qarz birinchi; eng yaqin qaytarish sanasi bilan
    const debtors = (await q(`SELECT c.id, c.name, c.phone, c.debt_uzs,
        (SELECT to_char(min(v.due_date), 'YYYY-MM-DD') FROM sales v WHERE v.customer_id = c.id AND v.payment_method = 'nasiya' AND v.is_cancelled = false AND v.due_date IS NOT NULL) AS due
      FROM customers c WHERE c.debt_uzs > 0 ORDER BY c.debt_uzs DESC LIMIT 8`)).rows;
    // 7 kundan beri xarid qilmagan xaridorlar (kamida bitta savdosi bo'lgan, eng uzoq kutganlar birinchi)
    const idleAll = (await q(`SELECT c.id, c.name, c.phone, c.debt_uzs,
        (max(v.created_at) AT TIME ZONE '${TZ}')::date AS last_d,
        (${TODAY} - (max(v.created_at) AT TIME ZONE '${TZ}')::date) AS days
      FROM customers c JOIN sales v ON v.customer_id = c.id AND v.is_cancelled = false
      GROUP BY c.id, c.name, c.phone, c.debt_uzs
      HAVING (${TODAY} - (max(v.created_at) AT TIME ZONE '${TZ}')::date) >= 7
      ORDER BY days DESC`)).rows;
    const st = await getSettings();
    res.json({
      idle: { total: idleAll.length, list: idleAll.slice(0, 12).map(r => ({ id: r.id, name: r.name, phone: r.phone || '', debt: Number(r.debt_uzs || 0),
        last: new Date(r.last_d).toLocaleDateString('sv-SE'), days: Number(r.days) })) },
      top_customers: topCust.map(r => ({ id: r.id, name: r.name, phone: r.phone || '', c: Number(r.c), s: Number(r.s) })),
      debtors: debtors.map(r => ({ id: r.id, name: r.name, phone: r.phone || '', debt: Number(r.debt_uzs), due: r.due || null })),
      series: {
        days: days.map(r => ({ k: r.k, s: Number(r.s), c: Number(r.c) })),
        months: months.map(r => ({ k: r.k, s: Number(r.s), c: Number(r.c) }))
      },
      pays: pays.map(r => ({ k: r.k, c: Number(r.c), s: Number(r.s) })),
      debt: { c: Number(debt.c), s: Number(debt.s), customers: Number(debt.total) },
      recent: recent.map(r => ({ id: r.id, customer_name: r.customer_name, total_uzs: Number(r.total_uzs),
        payment_method: r.payment_method, is_cancelled: r.is_cancelled, seller_name: r.seller_name, d: r.d, t: r.t })),
      day: { c: Number(day.c), s: Number(day.s), cc: Number(day.cc), cs: Number(day.cs) },
      month: { c: Number(month.c), s: Number(month.s) },
      sellers: sellers.map(x => ({ name: x.name, c: Number(x.c), s: Number(x.s) })),
      top: top.map(x => ({ name: x.name, qty: Number(x.qty), s: Number(x.s) })),
      customers: { new_today: Number(cust.new_today), returning_today: Number(cust.returning_today) },
      usd_rate: Number(st.usd_rate), shop_name: st.shop_name, shop_phone: st.shop_phone
    });
  } catch (e) { next(e); }
});

/* ================= Sozlamalar ================= */
router.get('/settings', adminOnly, async (req, res, next) => {
  try {
    const st = await getSettings();
    res.json({ shop_name: st.shop_name, shop_phone: st.shop_phone, usd_rate: Number(st.usd_rate), printer_name: st.printer_name || '',
      phone_1: st.phone_1 || '', phone_2: st.phone_2 || '', receipt_title: st.receipt_title || 'SAVDO' });
  } catch (e) { next(e); }
});

router.put('/settings', adminOnly, async (req, res, next) => {
  try {
    const { shop_name, shop_phone, usd_rate, printer_name, phone_1, phone_2, receipt_title } = req.body;
    if (!(Number(usd_rate) > 0)) throw new Error('USD kursi noto\'g\'ri');
    await q('UPDATE settings SET shop_name = $1, shop_phone = $2, usd_rate = $3, printer_name = $4, phone_1 = $5, phone_2 = $6, receipt_title = $7 WHERE id = 1',
      [String(shop_name || '').trim().slice(0, 100) || 'Mening dokoni', String(shop_phone || '').trim().slice(0, 30),
       usd_rate, String(printer_name || '').trim().slice(0, 120),
       String(phone_1 || '').trim().slice(0, 30), String(phone_2 || '').trim().slice(0, 30),
       (String(receipt_title || '').trim().slice(0, 24).toUpperCase() || 'SAVDO')]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* Print-agent holati — do'kondagi agent ulanganmi (chek chiqyaptimi) */
router.get('/printer/status', anyAuth, async (req, res, next) => {
  try {
    const { agentOnline } = require('../ws');
    res.json({ online: agentOnline() });
  } catch (e) { next(e); }
});

/* Print-agent test cheki — ulangan agentga { type: 'test-print' } yuboradi */
router.post('/printer/test', anyAuth, async (req, res, next) => {
  try {
    const { agentOnline, broadcast } = require('../ws');
    if (!agentOnline()) {
      return res.status(503).json({ error: 'Print-agent ulanmagan. Do\'kondagi kompyuterda print-agent ishga tushirilganini tekshiring (node agent.js).' });
    }
    broadcast({ type: 'test-print' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ================= Excel hisobotlar ================= */
async function buildReport(period, value, res, filename) {
  const dateWhere = a => period === 'day'
    ? `(${a}.created_at AT TIME ZONE '${TZ}')::date = $1::date`
    : `to_char((${a}.created_at AT TIME ZONE '${TZ}'), 'YYYY-MM') = $1`;
  const where = dateWhere('v');
  const sales = (await q(`
    SELECT v.id, to_char((v.created_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD HH24:MI') AS t,
      sel.name AS seller, v.customer_name, v.total_uzs, v.old_debt_uzs, v.payment_method, v.is_cancelled, v.cancelled_by, v.cancel_reason,
      (SELECT string_agg(si.product_name || ' x' || si.qty, ', ') FROM sale_items si WHERE si.sale_id = v.id) AS items
    FROM sales v JOIN sellers sel ON sel.id = v.seller_id WHERE ${where} ORDER BY v.id`, [value])).rows;
  const prods = (await q(`
    SELECT si.product_name AS name, sum(si.qty) AS qty, sum(si.line_total_uzs) AS s
    FROM sale_items si JOIN sales v ON v.id = si.sale_id
    WHERE v.is_cancelled = false AND ${where} GROUP BY si.product_name ORDER BY s DESC`, [value])).rows;
  const sels = (await q(`
    SELECT sel.name, count(*) AS c, coalesce(sum(v.total_uzs), 0) AS s
    FROM sales v JOIN sellers sel ON sel.id = v.seller_id
    WHERE v.is_cancelled = false AND ${where} GROUP BY sel.name ORDER BY s DESC`, [value])).rows;
  const custs = (await q(`
    SELECT c.name, s.name AS first_seller,
      to_char((c.created_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD') AS first_seen,
      count(v.id) FILTER (WHERE v.is_cancelled = false) AS c,
      coalesce(sum(v.total_uzs) FILTER (WHERE v.is_cancelled = false), 0) AS s
    FROM customers c
    LEFT JOIN sellers s ON s.id = c.first_seller_id
    LEFT JOIN sales v ON v.customer_id = c.id AND ${where}
    GROUP BY c.id, c.name, s.name, c.created_at
    HAVING count(v.id) > 0
    ORDER BY s DESC`, [value])).rows;

  const wb = new ExcelJS.Workbook();
  const mk = (name, cols, rows) => {
    const ws = wb.addWorksheet(name);
    ws.columns = cols;
    rows.forEach(r => ws.addRow(r));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  };
  mk('Savdolar', [
    { header: 'Chek #', key: 'id', width: 9 },
    { header: 'Sana/vaqt', key: 't', width: 17 },
    { header: 'Sotuvchi', key: 'seller', width: 18 },
    { header: 'Xaridor', key: 'customer', width: 20 },
    { header: 'Mahsulotlar', key: 'items', width: 55 },
    { header: "Summa (so'm)", key: 'sum', width: 15 },
    { header: "To'lov", key: 'pay', width: 13 },
    { header: 'Eski nasiya', key: 'olddebt', width: 13 },
    { header: 'Umumiy nasiya', key: 'totdebt', width: 14 },
    { header: 'Holat', key: 'status', width: 24 }
  ], sales.map(s => ({
    id: s.id, t: s.t, seller: s.seller, customer: s.customer_name, items: s.items || '',
    sum: s.is_cancelled ? 0 : Number(s.total_uzs),
    pay: { naqd: 'Naqd', karta: 'Karta', nasiya: 'Nasiya' }[s.payment_method] || 'Naqd',
    olddebt: s.payment_method === 'nasiya' ? Number(s.old_debt_uzs || 0) : '',
    totdebt: s.payment_method === 'nasiya' ? Number(s.old_debt_uzs || 0) + Number(s.total_uzs) : '',
    status: s.is_cancelled ? 'BEKOR (' + (s.cancelled_by || '') + (s.cancel_reason ? ': ' + s.cancel_reason : '') + ')' : 'sotilgan'
  })));
  mk('Mahsulotlar', [
    { header: 'Nomi', key: 'name', width: 35 },
    { header: 'Soni', key: 'qty', width: 10 },
    { header: "Summa (so'm)", key: 's', width: 16 }
  ], prods.map(p => ({ name: p.name, qty: Number(p.qty), s: Number(p.s) })));
  mk('Sotuvchilar', [
    { header: 'Nomi', key: 'name', width: 25 },
    { header: 'Savdolar', key: 'c', width: 12 },
    { header: "Summa (so'm)", key: 's', width: 16 }
  ], sels.map(s => ({ name: s.name, c: Number(s.c), s: Number(s.s) })));
  mk('Xaridorlar', [
    { header: 'Nomi', key: 'name', width: 25 },
    { header: 'Savdolar', key: 'c', width: 12 },
    { header: "Summa (so'm)", key: 's', width: 16 },
    { header: 'Holati', key: 'st', width: 10 },
    { header: 'Birinchi sotuvchi', key: 'fs', width: 18 }
  ], custs.map(c => ({
    name: c.name, c: Number(c.c), s: Number(c.s),
    st: (period === 'day' ? c.first_seen === value : c.first_seen.slice(0, 7) === value) ? 'yangi' : 'eski',
    fs: c.first_seller || ''
  })));
  // Qarzdor xaridorlar — hozirgi qarz va shu davrda qilingan to'lovlar
  const debts = (await q(`
    SELECT c.name, c.phone, c.debt_uzs,
      (SELECT coalesce(sum(-p.amount_uzs), 0) FROM customer_payments p
        WHERE p.customer_id = c.id AND p.kind = 'payment' AND ${dateWhere('p')})
    FROM customers c WHERE c.debt_uzs > 0 ORDER BY c.debt_uzs DESC`, [value])).rows;
  mk('Qarzlar', [
    { header: 'Xaridor', key: 'name', width: 25 },
    { header: 'Telefon', key: 'phone', width: 18 },
    { header: "Hozirgi qarz (so'm)", key: 'debt', width: 20 },
    { header: "To'langan (so'm)", key: 'paid', width: 18 }
  ], debts.map(d => ({
    name: d.name, phone: d.phone || '', debt: Number(d.debt_uzs), paid: Number(d.paid)
  })));
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
  await wb.xlsx.write(res);
  res.end();
}

router.get('/reports/daily.xlsx', adminOnly, async (req, res, next) => {
  try {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date
      : new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
    await buildReport('day', date, res, 'savdo-' + date + '.xlsx');
  } catch (e) { next(e); }
});

router.get('/reports/monthly.xlsx', adminOnly, async (req, res, next) => {
  try {
    const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month
      : new Date().toLocaleDateString('sv-SE', { timeZone: TZ }).slice(0, 7);
    await buildReport('month', month, res, 'savdo-' + month + '.xlsx');
  } catch (e) { next(e); }
});

module.exports = router;
