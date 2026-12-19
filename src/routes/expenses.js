/* Umumiy chiqimlar (ijara, elektr, transport...) — tannarxga taqsimlanadi (B usuli, src/overhead.js) */
const router = require('express').Router();
const { q } = require('../db');
const { middleware } = require('../auth');
const { overheadRate } = require('../overhead');

const adminOnly = middleware('admin');
const TZ = 'Asia/Tashkent';
const num = v => Number(v) || 0;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const CATS = ['Ijara', 'Elektr', 'Gaz', 'Suv', 'Transport', 'Ta\'mirlash', 'Reklama', 'Soliq', 'Boshqa'];

router.get('/expenses', adminOnly, async (req, res, next) => {
  try {
    const month = MONTH_RE.test(req.query.month || '') ? req.query.month
      : (await q(`SELECT to_char(now() AT TIME ZONE '${TZ}', 'YYYY-MM') AS m`)).rows[0].m;
    const from = month + '-01';
    const rows = (await q(`SELECT id, category, amount_uzs, note, to_char(spent_on, 'YYYY-MM-DD') AS d, in_cost, by_name
      FROM expenses WHERE spent_on >= $1::date AND spent_on < ($1::date + interval '1 month') ORDER BY spent_on DESC, id DESC`, [from])).rows;
    const byCat = {};
    for (const r of rows) byCat[r.category] = (byCat[r.category] || 0) + num(r.amount_uzs);
    // Mahsulot retseptidagi xarajatlar (elektr, transport...) — ishlab chiqarilgan partiyalar bo'yicha
    const prod = (await q(`SELECT c.category AS k, sum(c.amount_uzs) AS v, count(DISTINCT c.batch_id) AS n
      FROM batch_costs c JOIN production_batches b ON b.id = c.batch_id
      WHERE (b.created_at AT TIME ZONE '${TZ}')::date >= $1::date AND (b.created_at AT TIME ZONE '${TZ}')::date < ($1::date + interval '1 month')
      GROUP BY c.category ORDER BY v DESC`, [from])).rows.map(r => ({ k: r.k, v: num(r.v), n: num(r.n) }));
    res.json({
      prod_costs: prod, prod_total: prod.reduce((a, r) => a + r.v, 0),
      month, categories: CATS,
      total: rows.reduce((a, r) => a + num(r.amount_uzs), 0),
      in_cost_total: rows.filter(r => r.in_cost).reduce((a, r) => a + num(r.amount_uzs), 0),
      by_category: Object.entries(byCat).map(([k, v]) => ({ k, v })).sort((a, b) => b.v - a.v),
      items: rows.map(r => ({ id: r.id, category: r.category, amount: num(r.amount_uzs), note: r.note || '', date: r.d, in_cost: r.in_cost, by: r.by_name })),
      rate: await overheadRate()
    });
  } catch (e) { next(e); }
});

router.post('/expenses', adminOnly, async (req, res, next) => {
  try {
    const amount = Math.round(num(req.body.amount));
    if (!(amount > 0) || amount > 1e13) throw new Error('Summani to\'g\'ri kiriting');
    const category = CATS.includes(req.body.category) ? req.body.category : 'Boshqa';
    const date = DATE_RE.test(req.body.date || '') ? req.body.date : null;
    const note = String(req.body.note || '').trim().slice(0, 200);
    const r = await q(`INSERT INTO expenses (category, amount_uzs, note, spent_on, in_cost, by_name)
      VALUES ($1, $2, $3, COALESCE($4::date, (now() AT TIME ZONE '${TZ}')::date), $5, $6) RETURNING id`,
    [category, amount, note, date, req.body.in_cost !== false, req.user.name || 'admin']);
    res.json({ ok: true, id: r.rows[0].id });
  } catch (e) { next(e); }
});

router.delete('/expenses/:id', adminOnly, async (req, res, next) => {
  try { await q('DELETE FROM expenses WHERE id = $1', [req.params.id]); res.json({ ok: true }); } catch (e) { next(e); }
});

// Boshlang'ich taxmin: o'tgan oydagi chiqim va ishlab chiqarilgan xomashyo qiymati
router.put('/expenses/baseline', adminOnly, async (req, res, next) => {
  try {
    const oh = Math.round(num(req.body.overhead)), val = Math.round(num(req.body.prod_value));
    if (oh < 0 || val < 0) throw new Error('Summa manfiy bo\'lmasin');
    if (oh > 0 && !(val > 0)) throw new Error('Ishlab chiqarilgan mahsulot qiymatini ham kiriting');
    await q('UPDATE settings SET base_overhead = $1, base_prod_value = $2 WHERE id = 1', [oh, val]);
    res.json({ ok: true, rate: await overheadRate() });
  } catch (e) { next(e); }
});

router.CATS = CATS;
module.exports = router;
