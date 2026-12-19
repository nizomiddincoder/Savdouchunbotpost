const router = require('express').Router();
const { pool, q, getSettings } = require('../db');
const { middleware } = require('../auth');
const { broadcast } = require('../ws');
const { notifySale, notifyCancel, notifyCustomerSale } = require('../bot');
const { cleanName, cleanPhone, getOrCreateForSale } = require('../customers');

const anyAuth = middleware();
const adminOnly = middleware('admin');
const TZ = 'Asia/Tashkent';

async function buildReceipt(saleId) {
  const { rows } = await q(`SELECT s.*, sel.name AS seller_name, sel.phone AS seller_phone, c.phone AS customer_phone
    FROM sales s JOIN sellers sel ON sel.id = s.seller_id
    LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = $1`, [saleId]);
  const s = rows[0];
  if (!s) throw new Error('Savdo topilmadi');
  const items = (await q('SELECT product_name, qty, price_uzs, line_total_uzs FROM sale_items WHERE sale_id = $1', [saleId])).rows;
  const st = await getSettings();
  const dt = new Date(s.created_at).toLocaleString('sv-SE', { timeZone: TZ }).replace('T', ' ').slice(0, 16);
  return {
    receipt_no: s.id,
    receipt_title: st.receipt_title || 'SAVDO',
    shop_name: st.shop_name,
    shop_phone: st.shop_phone,
    phone_1: st.phone_1 || null,
    phone_2: st.phone_2 || null,
    datetime_local: dt,
    seller_name: s.seller_name,
    seller_phone: s.seller_phone || null,
    customer_name: s.customer_name,
    customer_phone: s.customer_phone || null,
    payment_method: s.payment_method || 'naqd',
    receipt_script: s.receipt_script === 'cyrillic' ? 'cyrillic' : 'latin',
    usd_rate: Number(s.usd_rate) || null,
    items: items.map(i => ({ name: i.product_name, qty: i.qty, price_uzs: Number(i.price_uzs), line_total_uzs: Number(i.line_total_uzs) })),
    total_uzs: Number(s.total_uzs),
    old_debt_uzs: Number(s.old_debt_uzs || 0),
    total_with_debt_uzs: Number(s.old_debt_uzs || 0) + Number(s.total_uzs),
    due_date: s.payment_method === 'nasiya' ? dateStr(s.due_date) : null,
    is_cancelled: s.is_cancelled,
    cancelled_by: s.cancelled_by,
    cancelled_at: s.cancelled_at ? new Date(s.cancelled_at).toLocaleString('sv-SE', { timeZone: TZ }).replace('T', ' ').slice(0, 16) : null,
    cancel_reason: s.cancel_reason
  };
}

const PAY_METHODS = ['naqd', 'karta', 'nasiya'];
// DATE ustunini 'YYYY-MM-DD' matnga aylantiradi (vaqt zonasi siljimasin)
function dateStr(d) { if (!d) return null; if (typeof d === 'string') return d.slice(0, 10); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

// "Admin" tizim sotuvchisi — admin POS orqali sotganda savdo shu nomga yoziladi.
// is_active = false: bu yozuv bilan PIN orqali kirib bo'lmaydi.
let adminSellerCache = null;
async function adminSellerId() {
  if (adminSellerCache) {
    const ok = (await q('SELECT 1 FROM sellers WHERE id = $1 AND is_system = true', [adminSellerCache])).rows[0];
    if (ok) return adminSellerCache;
  }
  let r = (await q('SELECT id FROM sellers WHERE is_system = true ORDER BY id LIMIT 1')).rows[0];
  if (!r) {
    const { hashPin } = require('../auth');
    r = (await q(`INSERT INTO sellers (name, phone, pin_hash, pin_view, is_active, is_system)
      VALUES ('Admin', '', $1, '-', false, true) RETURNING id`, [hashPin(require('crypto').randomBytes(24).toString('hex'))])).rows[0];
  }
  adminSellerCache = r.id;
  return r.id;
}

// Yangi savdo
router.post('/', anyAuth, async (req, res, next) => {
  try {
    const { items, customer_name, customer_phone } = req.body;
    // Sotuvchi o'z nomidan sotadi. Admin (POS panel) tanlangan sotuvchi nomidan yoki "Admin" nomidan sotadi.
    let sellerId = req.user.id;
    if (req.user.role === 'admin') {
      const pick = parseInt(req.body.seller_id, 10);
      if (pick > 0) {
        const s = (await q('SELECT id FROM sellers WHERE id = $1 AND is_system = false', [pick])).rows[0];
        if (!s) throw new Error('Tanlangan sotuvchi topilmadi');
        sellerId = s.id;
      } else {
        sellerId = await adminSellerId();
      }
    } else if (req.user.role !== 'seller') {
      throw new Error('Ruxsat yo\'q');
    }
    // Sotuvchi "Eski mijoz" ro'yxatidan tanlagan bo'lsa — customer_id yuboriladi
    const customerId = req.body.customer_id ? parseInt(req.body.customer_id, 10) : null;
    const cname = cleanName(customer_name);
    if (!customerId && !cname) throw new Error('Xaridorni tanlang yoki yangi xaridor qo\'shing');
    if (!Array.isArray(items) || !items.length) throw new Error('Savat bo\'sh');
    const pay = PAY_METHODS.includes(req.body.payment_method) ? req.body.payment_method : 'naqd';
    // Nasiya: qaytarish sanasi majburiy (bugundan oldin bo'lmasin)
    let dueDate = null;
    if (pay === 'nasiya') {
      dueDate = String(req.body.due_date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || isNaN(new Date(dueDate))) throw new Error('Nasiya uchun qaytarish sanasini belgilang');
      const todayTz = new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
      if (dueDate < todayTz) throw new Error('Qaytarish sanasi bugundan oldin bo\'lmasin');
    }
    // Sotuvchi tanlagan yozuv (lotin/kirill) — chek shu yozuvda chiqadi
    const rscript = req.body.script === 'cyrillic' ? 'cyrillic' : 'latin';
    const phone = customerId ? null : cleanPhone(customer_phone, false);
    const st = await getSettings();
    const rate = Number(st.usd_rate);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      let c;
      if (customerId) {
        // Ro'yxatdan tanlangan xaridor — ism/telefon bazadan olinadi
        const found = (await client.query('SELECT id, name, phone, debt_uzs FROM customers WHERE id = $1', [customerId])).rows[0];
        if (!found) throw new Error('Tanlangan xaridor topilmadi — ro\'yxatni yangilab, qaytadan tanlang');
        c = found;
      } else {
        // Orqaga moslik: ism bo'yicha mavjudini topadi yoki yaratadi (telefon dublikati tekshiriladi)
        c = await getOrCreateForSale(client, { name: cname, phone, sellerId: req.user.role === 'seller' ? sellerId : null });
      }
      const custName = c.name;
      // Xaridorning eski nasiyasi (har safar ko'rsatiladi, faqat nasiya savdosida qarzga qo'shiladi)
      const oldDebt = Number(c.debt_uzs || 0);
      let total = 0;
      const lines = [];
      for (const it of items) {
        const qty = Math.max(1, parseInt(it.qty) || 1);
        const p = (await client.query('SELECT id, name, price, currency FROM products WHERE id = $1 AND is_deleted = false', [it.product_id])).rows[0];
        if (!p) throw new Error('Mahsulot topilmadi (ID ' + it.product_id + ')');
        const baseUzs = p.currency === 'USD' ? Math.round(Number(p.price) * rate) : Math.round(Number(p.price));
        let priceUzs = baseUzs;
        // Sotish paytida har bir mahsulot narxini o'zgartirish mumkin (har qanday to'lov usulida).
        // Asl narx base_price_uzs ustunida saqlanadi — hisobotda farqni ko'rish mumkin.
        if (it.price_uzs !== undefined && it.price_uzs !== null && it.price_uzs !== '') {
          const cp = Math.round(Number(it.price_uzs));
          if (!isFinite(cp) || cp < 0) throw new Error(p.name + " — narx noto'g'ri kiritilgan");
          priceUzs = cp;
        }
        const lineTotal = priceUzs * qty;
        total += lineTotal;
        lines.push({ p, qty, priceUzs, baseUzs, lineTotal });
      }
      const sale = (await client.query(
        `INSERT INTO sales (seller_id, customer_id, customer_name, total_uzs, usd_rate, payment_method, old_debt_uzs, receipt_script, due_date)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [sellerId, c.id, custName, total, rate, pay, oldDebt, rscript, dueDate])).rows[0];
      for (const l of lines) {
        await client.query(
          `INSERT INTO sale_items (sale_id, product_id, product_name, qty, price_orig, currency, price_uzs, line_total_uzs, base_price_uzs)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [sale.id, l.p.id, l.p.name, l.qty, l.p.price, l.p.currency, l.priceUzs, l.lineTotal, l.baseUzs]);
      }
      // Nasiya savdo summasi xaridor qarziga qo'shiladi
      if (pay === 'nasiya' && total > 0) {
        await client.query('UPDATE customers SET debt_uzs = debt_uzs + $1 WHERE id = $2', [total, c.id]);
      }
      await client.query('COMMIT');
      // Savdo bazaga yozildi. Chekni tayyorlash yoki printerga yuborishda xato bo'lsa
      // savdo baribir saqlanadi — aks holda sotuvchi xato ko'rib qayta sotadi va
      // dublikat savdo paydo bo'ladi.
      let receipt = null;
      try {
        receipt = await buildReceipt(sale.id);
      } catch (e) {
        console.error('Chek tayyorlashda xato (savdo saqlandi, chek printerga yuborilmadi):', e.message);
      }
      if (receipt) {
        notifySale(receipt).catch(() => {});
        notifyCustomerSale(c.id, receipt).catch(() => {});
      } else {
        // Chek to'liq yig'ilmasa ham sotuvchiga minimal ma'lumot qaytaramiz
        receipt = {
          receipt_no: sale.id, customer_name: custName, customer_phone: (c && c.phone) || '',
          payment_method: pay, usd_rate: rate, total_uzs: total, old_debt_uzs: oldDebt,
          total_with_debt_uzs: total + oldDebt, is_cancelled: false,
          items: lines.map(l => ({ name: l.p.name, qty: l.qty, price_uzs: l.priceUzs, line_total_uzs: l.lineTotal })),
          receipt_script: rscript === 'cyrillic' ? 'cyrillic' : 'latin'
        };
      }
      res.json({ ok: true, receipt });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch (e) { next(e); }
});

// Savdolar ro'yxati
router.get('/', anyAuth, async (req, res, next) => {
  try {
    const params = [];
    let where = 'TRUE';
    if (req.query.from) { params.push(req.query.from); where += ` AND (v.created_at AT TIME ZONE '${TZ}')::date >= $${params.length}::date`; }
    if (req.query.to) { params.push(req.query.to); where += ` AND (v.created_at AT TIME ZONE '${TZ}')::date <= $${params.length}::date`; }
    let sellerFilter = '';
    if (req.user.role === 'seller') {
      params.push(req.user.id);
      sellerFilter = ` AND v.seller_id = $${params.length}`;
    } else if (req.query.seller_id) {
      params.push(req.query.seller_id);
      sellerFilter = ` AND v.seller_id = $${params.length}`;
    }
    const limit = Math.min(parseInt(req.query.limit) || 200, 500);
    params.push(limit);
    const { rows } = await q(`
      SELECT v.id, v.created_at, v.customer_name, v.total_uzs, v.is_cancelled, v.payment_method,
             v.cancelled_by, v.cancelled_at, v.cancel_reason, v.reprint_count, to_char(v.due_date, 'YYYY-MM-DD') AS due_date,
             sel.name AS seller_name,
             (SELECT count(*) FROM sale_items si WHERE si.sale_id = v.id) AS items_count,
             (SELECT COALESCE(SUM(r.amount_uzs), 0) FROM sale_returns r WHERE r.sale_id = v.id) AS returned
      FROM sales v JOIN sellers sel ON sel.id = v.seller_id
      WHERE ${where}${sellerFilter}
      ORDER BY v.id DESC LIMIT $${params.length}`, params);
    res.json({ sales: rows.map(r => ({
      ...r,
      total_uzs: Number(r.total_uzs),
      items_count: Number(r.items_count),
      returned: Number(r.returned),
      reprint_count: Number(r.reprint_count),
      created_at: new Date(r.created_at).toLocaleString('sv-SE', { timeZone: TZ }).replace('T', ' ').slice(0, 16),
      cancelled_at: r.cancelled_at ? new Date(r.cancelled_at).toLocaleString('sv-SE', { timeZone: TZ }).replace('T', ' ').slice(0, 16) : null
    })) });
  } catch (e) { next(e); }
});

router.get('/my-stats', middleware('seller'), async (req, res, next) => {
  try {
    const id = req.user.id;
    const today = (await q(`SELECT count(*) AS c, coalesce(sum(total_uzs),0) AS s FROM sales
      WHERE seller_id = $1 AND is_cancelled = false AND (created_at AT TIME ZONE '${TZ}')::date = (now() AT TIME ZONE '${TZ}')::date`, [id])).rows[0];
    const month = (await q(`SELECT count(*) AS c, coalesce(sum(total_uzs),0) AS s FROM sales
      WHERE seller_id = $1 AND is_cancelled = false AND (created_at AT TIME ZONE '${TZ}') >= date_trunc('month', now() AT TIME ZONE '${TZ}')`, [id])).rows[0];
    const top = (await q(`SELECT si.product_name AS name, sum(si.qty) AS qty, sum(si.line_total_uzs) AS s
      FROM sale_items si JOIN sales v ON v.id = si.sale_id
      WHERE v.seller_id = $1 AND v.is_cancelled = false AND (v.created_at AT TIME ZONE '${TZ}') >= date_trunc('month', now() AT TIME ZONE '${TZ}')
      GROUP BY si.product_name ORDER BY s DESC LIMIT 10`, [id])).rows;
    const recent = (await q(`SELECT v.id, v.created_at, v.customer_name, v.total_uzs, v.is_cancelled, v.cancelled_by, v.cancelled_at, v.cancel_reason, v.payment_method,
             (SELECT count(*) FROM sale_items si WHERE si.sale_id = v.id) AS items_count
      FROM sales v WHERE v.seller_id = $1 ORDER BY v.id DESC LIMIT 30`, [id])).rows;
    res.json({
      today: { c: Number(today.c), s: Number(today.s) },
      month: { c: Number(month.c), s: Number(month.s) },
      top: top.map(t => ({ name: t.name, qty: Number(t.qty), s: Number(t.s) })),
      recent: recent.map(r => ({
        ...r,
        total_uzs: Number(r.total_uzs),
        items_count: Number(r.items_count),
        created_at: new Date(r.created_at).toLocaleString('sv-SE', { timeZone: TZ }).replace('T', ' ').slice(0, 16),
        cancelled_at: r.cancelled_at ? new Date(r.cancelled_at).toLocaleString('sv-SE', { timeZone: TZ }).replace('T', ' ').slice(0, 16) : null
      }))
    });
  } catch (e) { next(e); }
});

router.get('/:id/receipt', anyAuth, async (req, res, next) => {
  try { res.json(await buildReceipt(req.params.id)); } catch (e) { next(e); }
});

// Savdo tafsiloti: ro'yxat ko'rinishida (chek emas) + qaytarishlar tarixi
router.get('/:id/detail', anyAuth, async (req, res, next) => {
  try {
    const s = (await q(`SELECT s.*, sel.name AS seller_name, c.phone AS customer_phone
      FROM sales s JOIN sellers sel ON sel.id = s.seller_id LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = $1`, [req.params.id])).rows[0];
    if (!s) throw new Error('Savdo topilmadi');
    if (req.user.role === 'seller' && s.seller_id !== req.user.id) throw new Error('Ruxsat yo\'q');
    const fmtT = d => d ? new Date(d).toLocaleString('sv-SE', { timeZone: TZ }).replace('T', ' ').slice(0, 16) : null;
    const items = (await q('SELECT id, product_name, qty, orig_qty, price_uzs, line_total_uzs FROM sale_items WHERE sale_id = $1 ORDER BY id', [s.id])).rows;
    const rets = (await q('SELECT product_name, qty, amount_uzs, by_name, reason, created_at FROM sale_returns WHERE sale_id = $1 ORDER BY id', [s.id])).rows;
    const outItems = items.map(i => {
      const orig = i.orig_qty == null ? i.qty : i.orig_qty;
      return { id: i.id, name: i.product_name, price: Number(i.price_uzs), orig_qty: orig, qty: i.qty, returned: orig - i.qty, total: Number(i.line_total_uzs) };
    });
    const returnedSum = rets.reduce((a, r) => a + Number(r.amount_uzs), 0);
    res.json({
      id: s.id, created_at: fmtT(s.created_at), seller_name: s.seller_name, customer_name: s.customer_name, customer_phone: s.customer_phone || null,
      payment_method: s.payment_method, due_date: s.payment_method === 'nasiya' ? dateStr(s.due_date) : null, total_uzs: Number(s.total_uzs), returned_uzs: returnedSum, original_uzs: Number(s.total_uzs) + returnedSum,
      is_cancelled: s.is_cancelled, cancelled_by: s.cancelled_by, cancelled_at: fmtT(s.cancelled_at), cancel_reason: s.cancel_reason,
      items: outItems,
      returns: rets.map(r => ({ name: r.product_name, qty: r.qty, amount: Number(r.amount_uzs), by: r.by_name, reason: r.reason, t: fmtT(r.created_at) }))
    });
  } catch (e) { next(e); }
});

// Qisman qaytarish: body { items: [{ id: sale_item_id, qty }], reason }
router.post('/:id/return', anyAuth, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const list = (Array.isArray(req.body.items) ? req.body.items : [])
      .map(x => ({ id: parseInt(x.id, 10), qty: parseInt(x.qty, 10) })).filter(x => x.id && x.qty > 0);
    if (!list.length) throw new Error('Qaytariladigan miqdorni kiriting');
    const reason = String(req.body.reason || '').trim().slice(0, 200) || null;
    await client.query('BEGIN');
    const s = (await client.query('SELECT * FROM sales WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!s) throw new Error('Savdo topilmadi');
    if (s.is_cancelled) throw new Error('Bekor qilingan savdodan qaytarib bo\'lmaydi');
    if (req.user.role === 'seller' && s.seller_id !== req.user.id) throw new Error('Faqat o\'z savdongizdan qaytara olasiz');
    const byName = req.user.role === 'admin' ? 'Admin' : req.user.name;
    let amount = 0;
    for (const x of list) {
      const it = (await client.query('SELECT * FROM sale_items WHERE id = $1 AND sale_id = $2 FOR UPDATE', [x.id, s.id])).rows[0];
      if (!it) throw new Error('Mahsulot topilmadi');
      if (x.qty > it.qty) throw new Error(`"${it.product_name}" — qaytariladigan miqdor ${it.qty} tadan oshmasin`);
      const sum = Number(it.price_uzs) * x.qty;
      await client.query('UPDATE sale_items SET orig_qty = COALESCE(orig_qty, qty), qty = qty - $1, line_total_uzs = line_total_uzs - $2 WHERE id = $3', [x.qty, sum, it.id]);
      await client.query('INSERT INTO sale_returns (sale_id, sale_item_id, product_name, qty, amount_uzs, by_name, reason) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [s.id, it.id, it.product_name, x.qty, sum, byName, reason]);
      amount += sum;
    }
    await client.query('UPDATE sales SET total_uzs = total_uzs - $1 WHERE id = $2', [amount, s.id]);
    // Nasiya bo'lsa — qaytarilgan summa qarzdan yechiladi
    if (s.payment_method === 'nasiya' && s.customer_id && amount > 0) {
      const upd = await client.query('UPDATE customers SET debt_uzs = GREATEST(debt_uzs - $1, 0) WHERE id = $2 RETURNING debt_uzs', [amount, s.customer_id]);
      if (upd.rows[0]) {
        await client.query(`INSERT INTO customer_payments (customer_id, amount_uzs, kind, note, by_name, debt_after_uzs) VALUES ($1, $2, 'return', $3, $4, $5)`,
          [s.customer_id, -amount, 'Chek #' + s.id + ' dan mahsulot qaytarildi', byName, Number(upd.rows[0].debt_uzs)]);
      }
    }
    // Hammasi qaytarilgan bo'lsa — savdo bekor qilingan hisoblanadi
    const left = (await client.query('SELECT COALESCE(SUM(qty), 0)::int AS n FROM sale_items WHERE sale_id = $1', [s.id])).rows[0].n;
    if (left === 0) {
      await client.query('UPDATE sales SET is_cancelled = true, cancelled_by = $1, cancelled_at = now(), cancel_reason = $2 WHERE id = $3',
        [byName, 'Hammasi qaytarildi' + (reason ? ' (' + reason + ')' : ''), s.id]);
    }
    await client.query('COMMIT');
    res.json({ ok: true, amount, all_returned: left === 0 });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    next(e);
  } finally { client.release(); }
});

// Sotuvchi faqat o'z savdosini, admin xohlagan savdoni bekor qiladi
router.post('/:id/cancel', anyAuth, async (req, res, next) => {
  try {
    const { rows } = await q('SELECT * FROM sales WHERE id = $1', [req.params.id]);
    const s = rows[0];
    if (!s) throw new Error('Savdo topilmadi');
    if (s.is_cancelled) throw new Error('Bu savdo allaqachon bekor qilingan');
    if (req.user.role === 'seller' && s.seller_id !== req.user.id) throw new Error('Faqat o\'z savdongizni bekor qila olasiz');
    const byName = req.user.role === 'admin' ? 'Admin' : req.user.name;
    await q('UPDATE sales SET is_cancelled = true, cancelled_by = $1, cancelled_at = now(), cancel_reason = $2 WHERE id = $3',
      [byName, String(req.body.reason || '').trim().slice(0, 200) || null, s.id]);
    // Nasiya savdo bekor qilinsa — qarzdan ham yechiladi va tarixga yoziladi
    if (s.payment_method === 'nasiya' && s.customer_id && Number(s.total_uzs) > 0) {
      const upd = await q('UPDATE customers SET debt_uzs = GREATEST(debt_uzs - $1, 0) WHERE id = $2 RETURNING debt_uzs',
        [Number(s.total_uzs), s.customer_id]);
      if (upd.rows[0]) {
        await q(`INSERT INTO customer_payments (customer_id, amount_uzs, kind, note, by_name, debt_after_uzs)
          VALUES ($1, $2, 'cancel', $3, $4, $5)`,
          [s.customer_id, -Number(s.total_uzs), 'Chek #' + s.id + ' bekor qilindi' + (req.body.reason ? ' (' + String(req.body.reason).slice(0, 150) + ')' : ''), byName, Number(upd.rows[0].debt_uzs)]);
      }
    }
    const receipt = await buildReceipt(s.id);
    notifyCancel(receipt, byName, req.body.reason).catch(() => {});
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
