/* Ishlab chiqarish moduli: xomashyo, dilerlar, kirimlar, mahsulot yaratish (retsept + tannarx),
   omborchilar, davomat (QR) va oylik hisobi, moliya xulosasi, mijoz/diler sahifalari */
const router = require('express').Router();
const crypto = require('crypto');
const QRCode = { toString: (...a) => require('qrcode').toString(...a) };
const { pool, q, getSettings } = require('../db');
const { middleware, hashPin } = require('../auth');
const bot = require('../bot');
const { monthAccrual } = require('../attendance');
const { buildQrPdf } = require('../qrpdf');
const { overheadRate } = require('../overhead');

const adminOnly = middleware('admin');
const adminOrWh = middleware(['admin', 'warehouse']);
const customerOnly = middleware('customer');
const dealerOnly = middleware('dealer');
const sellerOnly = middleware('seller');
const TZ = 'Asia/Tashkent';
const TODAY = `(now() AT TIME ZONE '${TZ}')::date`;
const MONTH_START = `date_trunc('month', now() AT TIME ZONE '${TZ}')`;
const fmtT = c => `to_char((${c} AT TIME ZONE '${TZ}'), 'YYYY-MM-DD HH24:MI')`;
const num = v => Number(v) || 0;
const cleanText = (v, n) => String(v == null ? '' : v).trim().replace(/\s+/g, ' ').slice(0, n || 100);
const tgLink = prefix => {
  const u = bot.getBotUsername();
  return u ? `https://t.me/${u}?start=${prefix}` : null;
};

// Bot ulanmagan bo'lsa ham davomat QR/PDF ko'rinishini ko'rsatish uchun (namuna): haqiqiy bot ulangach avtomatik almashadi
const PREVIEW_BOT = 'davomat_bot';
const tgLinkPreview = prefix => tgLink(prefix) || `https://t.me/${PREVIEW_BOT}?start=${prefix}`;
const botNameOrPreview = () => bot.getBotUsername() || PREVIEW_BOT;
// Davomat QR: telefon kamerasi bilan skanerlansa veb-sahifa ochiladi (PIN bilan), Telegram shart emas
function attBase(req) {
  const env = String(process.env.APP_URL || '').replace(/\/+$/, '');
  return env || (req.headers['x-forwarded-proto'] || req.protocol) + '://' + req.headers.host;
}
const attUrl = (req, token, kind) => attBase(req) + '/davomat?t=' + token + '&a=' + kind;

router.get('/bot/info', adminOnly, (req, res) => res.json({ username: bot.getBotUsername() || '', has_token: !!process.env.BOT_TOKEN }));

// Admin panelda "narx kutilmoqda" belgisi uchun
router.get('/pending', adminOnly, async (req, res, next) => {
  try {
    const r = (await q(`SELECT count(*) AS n FROM material_receipts WHERE status = 'pricing'`)).rows[0];
    res.json({ pricing: num(r.n) });
  } catch (e) { next(e); }
});

/* ================= Xomashyo ================= */
router.get('/materials', adminOrWh, async (req, res, next) => {
  try {
    const isAdmin = req.user.role === 'admin';
    const { rows } = await q(`
      SELECT m.id, m.name, m.unit, m.price_uzs,
        coalesce((SELECT sum(i.qty) FROM material_receipt_items i WHERE i.material_id = m.id), 0)
          - coalesce((SELECT sum(u.qty) FROM material_usage u WHERE u.material_id = m.id), 0) AS stock,
        (SELECT count(*) FROM product_materials pm WHERE pm.material_id = m.id) AS used_in
      FROM materials m WHERE m.is_deleted = false ORDER BY lower(m.name)`);
    res.json({ materials: rows.map(r => ({
      id: r.id, name: r.name, unit: r.unit, stock: num(r.stock), used_in: num(r.used_in),
      ...(isAdmin ? { price_uzs: r.price_uzs == null ? null : num(r.price_uzs) } : {})
    })) });
  } catch (e) { next(e); }
});

router.post('/materials', adminOrWh, async (req, res, next) => {
  try {
    const name = cleanText(req.body.name, 80);
    if (name.length < 2) throw new Error('Xomashyo nomini kiriting');
    const unit = cleanText(req.body.unit || 'kg', 12) || 'kg';
    const ex = (await q('SELECT id FROM materials WHERE is_deleted = false AND lower(btrim(name)) = lower($1)', [name])).rows[0];
    if (ex) throw new Error('Bunday xomashyo allaqachon bor');
    const price = req.user.role === 'admin' && req.body.price_uzs !== undefined && req.body.price_uzs !== '' ? Math.round(Number(req.body.price_uzs)) : null;
    const r = (await q('INSERT INTO materials (name, unit, price_uzs) VALUES ($1, $2, $3) RETURNING id', [name, unit, price])).rows[0];
    res.json({ id: r.id });
  } catch (e) { next(e); }
});

router.patch('/materials/:id', adminOnly, async (req, res, next) => {
  try {
    if (req.body.name !== undefined) {
      const name = cleanText(req.body.name, 80);
      if (name.length < 2) throw new Error('Nom noto\'g\'ri');
      await q('UPDATE materials SET name = $1 WHERE id = $2', [name, req.params.id]);
    }
    if (req.body.unit !== undefined) await q('UPDATE materials SET unit = $1 WHERE id = $2', [cleanText(req.body.unit, 12) || 'kg', req.params.id]);
    if (req.body.price_uzs !== undefined) {
      const p = req.body.price_uzs === '' || req.body.price_uzs === null ? null : Math.round(Number(req.body.price_uzs));
      if (p !== null && !(p >= 0)) throw new Error('Narx noto\'g\'ri');
      await q('UPDATE materials SET price_uzs = $1 WHERE id = $2', [p, req.params.id]);
    }
    res.json({ ok: true });
  } catch (e) {
    if (e.code === '23505') return res.status(400).json({ error: 'Bunday xomashyo allaqachon bor' });
    next(e);
  }
});

router.delete('/materials/:id', adminOnly, async (req, res, next) => {
  try {
    const u = (await q('SELECT count(*) AS n FROM product_materials WHERE material_id = $1', [req.params.id])).rows[0];
    if (num(u.n) > 0) throw new Error('Bu xomashyo mahsulot retseptida ishlatilgan — avval retseptdan olib tashlang');
    await q('UPDATE materials SET is_deleted = true WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ================= Dilerlar ================= */
router.get('/dealers/options', adminOrWh, async (req, res, next) => {
  try {
    const { rows } = await q('SELECT id, name FROM dealers WHERE is_deleted = false ORDER BY lower(name)');
    res.json({ dealers: rows });
  } catch (e) { next(e); }
});

const RECEIPT_TOTAL = `coalesce((SELECT sum(i.qty * i.unit_price_uzs) FROM material_receipt_items i WHERE i.receipt_id = r.id), 0)`;

router.get('/dealers', adminOnly, async (req, res, next) => {
  try {
    const { rows } = await q(`
      SELECT d.id, d.name, d.phone, d.tg_token, d.tg_chat_id IS NOT NULL AS linked, d.source, d.created_at > now() - interval '3 days' AS is_new,
        coalesce((SELECT sum(${RECEIPT_TOTAL}) FROM material_receipts r WHERE r.dealer_id = d.id AND r.status = 'priced'), 0) AS bought,
        coalesce((SELECT sum(p.amount_uzs) FROM dealer_payments p WHERE p.dealer_id = d.id), 0) AS paid,
        (SELECT count(*) FROM material_receipts r WHERE r.dealer_id = d.id AND r.status = 'pricing') AS pending,
        (SELECT count(*) FROM material_receipts r WHERE r.dealer_id = d.id) AS receipts
      FROM dealers d WHERE d.is_deleted = false ORDER BY lower(d.name)`);
    res.json({ dealers: rows.map(r => ({
      id: r.id, name: r.name, phone: r.phone || '', linked: r.linked, source: r.source, is_new: r.is_new, link: tgLink('d_' + r.tg_token),
      bought: num(r.bought), paid: num(r.paid), balance: num(r.bought) - num(r.paid),
      pending: num(r.pending), receipts: num(r.receipts)
    })) });
  } catch (e) { next(e); }
});

router.post('/dealers', adminOnly, async (req, res, next) => {
  try {
    const name = cleanText(req.body.name, 80);
    if (name.length < 2) throw new Error('Diler nomini kiriting');
    const phone = String(req.body.phone || '').replace(/[^\d+]/g, '') || null;
    const tok = crypto.randomBytes(12).toString('hex');
    const r = (await q('INSERT INTO dealers (name, phone, tg_token) VALUES ($1, $2, $3) RETURNING id', [name, phone, tok])).rows[0];
    res.json({ id: r.id, link: tgLink('d_' + tok) });
  } catch (e) { next(e); }
});

router.patch('/dealers/:id', adminOnly, async (req, res, next) => {
  try {
    if (req.body.name !== undefined) await q('UPDATE dealers SET name = $1 WHERE id = $2', [cleanText(req.body.name, 80), req.params.id]);
    if (req.body.phone !== undefined) await q('UPDATE dealers SET phone = $1 WHERE id = $2', [String(req.body.phone || '').replace(/[^\d+]/g, '') || null, req.params.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.delete('/dealers/:id', adminOnly, async (req, res, next) => {
  try {
    await q('UPDATE dealers SET is_deleted = true WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

async function loadReceipts(where, params, withPrices) {
  const { rows } = await q(`
    SELECT r.id, r.dealer_id, d.name AS dealer_name, r.note, r.by_name, r.by_role, r.status,
      ${fmtT('r.created_at')} AS t,
      (SELECT json_agg(json_build_object('id', i.id, 'material_id', i.material_id, 'name', m.name, 'unit', m.unit,
        'qty', i.qty, 'unit_price', i.unit_price_uzs) ORDER BY i.id)
        FROM material_receipt_items i JOIN materials m ON m.id = i.material_id WHERE i.receipt_id = r.id) AS items
    FROM material_receipts r JOIN dealers d ON d.id = r.dealer_id
    ${where} ORDER BY r.id DESC LIMIT 300`, params);
  return rows.map(r => {
    const items = (r.items || []).map(i => ({
      id: i.id, material_id: i.material_id, name: i.name, unit: i.unit, qty: num(i.qty),
      ...(withPrices ? { unit_price: i.unit_price == null ? null : num(i.unit_price),
        total: i.unit_price == null ? null : Math.round(num(i.qty) * num(i.unit_price)) } : {})
    }));
    return {
      id: r.id, dealer_id: r.dealer_id, dealer_name: r.dealer_name, note: r.note || '', by_name: r.by_name, by_role: r.by_role,
      status: r.status, t: r.t, items,
      ...(withPrices ? { total: items.reduce((a, i) => a + (i.total || 0), 0) } : {})
    };
  });
}

router.get('/dealers/:id', adminOnly, async (req, res, next) => {
  try {
    const d = (await q('SELECT id, name, phone, tg_token, tg_chat_id IS NOT NULL AS linked FROM dealers WHERE id = $1', [req.params.id])).rows[0];
    if (!d) throw new Error('Diler topilmadi');
    const receipts = await loadReceipts('WHERE r.dealer_id = $1', [d.id], true);
    const pays = (await q(`SELECT id, amount_uzs, note, by_name, ${fmtT('created_at')} AS t FROM dealer_payments WHERE dealer_id = $1 ORDER BY id DESC`, [d.id])).rows;
    const bought = receipts.filter(r => r.status === 'priced').reduce((a, r) => a + r.total, 0);
    const paid = pays.reduce((a, p) => a + num(p.amount_uzs), 0);
    res.json({
      dealer: { id: d.id, name: d.name, phone: d.phone || '', linked: d.linked, link: tgLink('d_' + d.tg_token) },
      receipts, payments: pays.map(p => ({ id: p.id, amount: num(p.amount_uzs), note: p.note || '', by_name: p.by_name, t: p.t })),
      bought, paid, balance: bought - paid
    });
  } catch (e) { next(e); }
});

router.post('/dealers/:id/payments', adminOnly, async (req, res, next) => {
  try {
    const amount = Math.round(Number(req.body.amount));
    if (!(amount > 0)) throw new Error('Summani kiriting');
    const d = (await q('SELECT id, name FROM dealers WHERE id = $1 AND is_deleted = false', [req.params.id])).rows[0];
    if (!d) throw new Error('Diler topilmadi');
    const note = cleanText(req.body.note, 200) || null;
    await q('INSERT INTO dealer_payments (dealer_id, amount_uzs, note, by_name) VALUES ($1, $2, $3, $4)', [d.id, amount, note, req.user.name]);
    const sum = (await q(`SELECT
        coalesce((SELECT sum(${RECEIPT_TOTAL}) FROM material_receipts r WHERE r.dealer_id = $1 AND r.status = 'priced'), 0) AS bought,
        coalesce((SELECT sum(amount_uzs) FROM dealer_payments WHERE dealer_id = $1), 0) AS paid`, [d.id])).rows[0];
    const bal = num(sum.bought) - num(sum.paid);
    bot.notifyDealer(d.id, `💸 Sizga to'lov qilindi: ${bot.fmtUz(amount)} so'm` + (note ? `\n📝 ${note}` : '') +
      `\n${bal > 0 ? '📕 Qolgan qarz: ' + bot.fmtUz(bal) + " so'm" : bal < 0 ? '💼 Oldindan to\'langan: ' + bot.fmtUz(-bal) + " so'm" : '✅ Hisob-kitob to\'liq yopildi'}`).catch(() => {});
    res.json({ ok: true, balance: bal });
  } catch (e) { next(e); }
});

/* ================= Kirimlar (xomashyo) ================= */
router.get('/receipts', adminOrWh, async (req, res, next) => {
  try {
    const isAdmin = req.user.role === 'admin';
    const where = req.query.status === 'pricing' ? `WHERE r.status = 'pricing'` : '';
    res.json({ receipts: await loadReceipts(where, [], isAdmin) });
  } catch (e) { next(e); }
});

function itemsText(items) {
  return items.map(i => `• ${i.name} — ${bot.fmtQty(i.qty)} ${i.unit}` + (i.unit_price != null ? ` × ${bot.fmtUz(i.unit_price)} = ${bot.fmtUz(Math.round(i.qty * i.unit_price))} so'm` : '')).join('\n');
}

router.post('/receipts', adminOrWh, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const isAdmin = req.user.role === 'admin';
    const dealerId = parseInt(req.body.dealer_id, 10);
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (!dealerId) throw new Error('Dilerni tanlang');
    if (!items.length) throw new Error('Kamida bitta xomashyo kiriting');
    await client.query('BEGIN');
    const dealer = (await client.query('SELECT id, name FROM dealers WHERE id = $1 AND is_deleted = false', [dealerId])).rows[0];
    if (!dealer) throw new Error('Diler topilmadi');
    const clean = [];
    for (const it of items) {
      const mid = parseInt(it.material_id, 10);
      const qty = Number(it.qty);
      if (!mid || !(qty > 0)) throw new Error('Xomashyo va miqdorni to\'g\'ri kiriting');
      const m = (await client.query('SELECT id, name, unit FROM materials WHERE id = $1 AND is_deleted = false', [mid])).rows[0];
      if (!m) throw new Error('Xomashyo topilmadi');
      let price = null;
      if (isAdmin && it.unit_price !== undefined && it.unit_price !== '' && it.unit_price !== null) {
        price = Math.round(Number(it.unit_price));
        if (!(price >= 0)) throw new Error(m.name + ' — narx noto\'g\'ri');
      }
      clean.push({ m, qty, price });
    }
    const allPriced = clean.every(c => c.price !== null);
    const rec = (await client.query(
      `INSERT INTO material_receipts (dealer_id, note, by_name, by_role, status, priced_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [dealerId, cleanText(req.body.note, 200) || null, req.user.name, req.user.role, allPriced ? 'priced' : 'pricing', allPriced ? new Date() : null])).rows[0];
    for (const c of clean) {
      await client.query('INSERT INTO material_receipt_items (receipt_id, material_id, qty, unit_price_uzs) VALUES ($1, $2, $3, $4)', [rec.id, c.m.id, c.qty, c.price]);
      if (c.price !== null) await client.query('UPDATE materials SET price_uzs = $1 WHERE id = $2', [c.price, c.m.id]);
    }
    await client.query('COMMIT');
    const view = clean.map(c => ({ name: c.m.name, unit: c.m.unit, qty: c.qty, unit_price: c.price }));
    if (allPriced) {
      const total = clean.reduce((a, c) => a + Math.round(c.qty * c.price), 0);
      bot.notifyDealer(dealerId, `📦 Yangi kirim #${rec.id}\n${itemsText(view)}\n💰 Jami: ${bot.fmtUz(total)} so'm`).catch(() => {});
    } else {
      bot.notifyAdmin(`📥 Yangi xomashyo kirimi #${rec.id}\n🚚 Diler: ${dealer.name}\n👷 Kiritdi: ${req.user.name}\n${itemsText(view)}\n\n💰 Narxlarni kiriting: Xomashyo → Kirimlar`).catch(() => {});
    }
    res.json({ ok: true, id: rec.id, status: allPriced ? 'priced' : 'pricing' });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    next(e);
  } finally {
    client.release();
  }
});

// Admin kirim narxlarini kiritadi (yoki o'zgartiradi)
router.put('/receipts/:id/prices', adminOnly, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const prices = Array.isArray(req.body.items) ? req.body.items : [];
    await client.query('BEGIN');
    const rec = (await client.query('SELECT id, dealer_id, status FROM material_receipts WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!rec) throw new Error('Kirim topilmadi');
    for (const p of prices) {
      const price = Math.round(Number(p.unit_price));
      if (!(price >= 0) || p.unit_price === '' || p.unit_price === null) throw new Error('Barcha xomashyo narxini kiriting');
      await client.query('UPDATE material_receipt_items SET unit_price_uzs = $1 WHERE id = $2 AND receipt_id = $3', [price, p.id, rec.id]);
    }
    const left = (await client.query('SELECT count(*) AS n FROM material_receipt_items WHERE receipt_id = $1 AND unit_price_uzs IS NULL', [rec.id])).rows[0];
    if (num(left.n) > 0) throw new Error('Hamma qatorga narx kiriting');
    await client.query(`UPDATE material_receipts SET status = 'priced', priced_at = now() WHERE id = $1`, [rec.id]);
    // Xomashyoning joriy narxi — oxirgi narxlangan kirimdagi narx
    await client.query(`
      UPDATE materials m SET price_uzs = x.unit_price_uzs FROM (
        SELECT DISTINCT ON (i.material_id) i.material_id, i.unit_price_uzs
        FROM material_receipt_items i JOIN material_receipts r ON r.id = i.receipt_id
        WHERE r.status = 'priced' AND i.material_id IN (SELECT material_id FROM material_receipt_items WHERE receipt_id = $1)
        ORDER BY i.material_id, r.created_at DESC, r.id DESC) x
      WHERE m.id = x.material_id`, [rec.id]);
    await client.query('COMMIT');
    const r = (await loadReceipts('WHERE r.id = $1', [rec.id], true))[0];
    if (rec.status === 'pricing') {
      bot.notifyDealer(rec.dealer_id, `📦 Yangi kirim #${r.id}\n${itemsText(r.items.map(i => ({ ...i, unit_price: i.unit_price })))}\n💰 Jami: ${bot.fmtUz(r.total)} so'm`).catch(() => {});
    } else {
      bot.notifyDealer(rec.dealer_id, `✏️ Kirim #${r.id} narxi yangilandi\n${itemsText(r.items)}\n💰 Jami: ${bot.fmtUz(r.total)} so'm`).catch(() => {});
    }
    res.json({ ok: true, total: r.total });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    next(e);
  } finally {
    client.release();
  }
});

router.delete('/receipts/:id', adminOnly, async (req, res, next) => {
  try {
    await q('DELETE FROM material_receipts WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ================= Ishlab chiqarish: xomashyo ombordan sarflanadi ================= */
const STOCK_SQL = `
  coalesce((SELECT sum(i.qty) FROM material_receipt_items i WHERE i.material_id = m.id), 0)
  - coalesce((SELECT sum(u.qty) FROM material_usage u WHERE u.material_id = m.id), 0)`;

// Retseptli mahsulotlar (narxsiz — omborchi ham ko'radi)
router.get('/production/products', adminOrWh, async (req, res, next) => {
  try {
    const { rows } = await q(`
      SELECT p.id, p.name, p.recipe_output, p.unit,
        (SELECT json_agg(json_build_object('material_id', pm.material_id, 'name', m.name, 'unit', m.unit, 'qty', pm.qty,
           'stock', ${STOCK_SQL}) ORDER BY m.name)
         FROM product_materials pm JOIN materials m ON m.id = pm.material_id WHERE pm.product_id = p.id) AS items
      FROM products p WHERE p.is_deleted = false
        AND EXISTS (SELECT 1 FROM product_materials x WHERE x.product_id = p.id) ORDER BY lower(p.name)`);
    res.json({ products: rows.map(r => ({ id: r.id, name: r.name, unit: r.unit || 'dona', output_qty: num(r.recipe_output) || 1,
      items: r.items.map(i => ({ ...i, qty: num(i.qty), stock: num(i.stock) })) })) });
  } catch (e) { next(e); }
});

router.get('/production', adminOrWh, async (req, res, next) => {
  try {
    const isAdmin = req.user.role === 'admin';
    const { rows } = await q(`
      SELECT b.id, b.qty, b.note, b.by_name, ${fmtT('b.created_at')} AS t, p.name AS product,
        (SELECT json_agg(json_build_object('name', m.name, 'unit', m.unit, 'qty', u.qty, 'price', m.price_uzs) ORDER BY m.name)
         FROM material_usage u JOIN materials m ON m.id = u.material_id WHERE u.batch_id = b.id) AS items
      FROM production_batches b JOIN products p ON p.id = b.product_id ORDER BY b.id DESC LIMIT 100`);
    const writeoffs = (await q(`
      SELECT u.id, u.qty, u.note, u.by_name, ${fmtT('u.created_at')} AS t, m.name, m.unit
      FROM material_usage u JOIN materials m ON m.id = u.material_id WHERE u.kind = 'writeoff' ORDER BY u.id DESC LIMIT 50`)).rows;
    res.json({
      batches: rows.map(r => {
        const items = (r.items || []).map(i => ({ name: i.name, unit: i.unit, qty: num(i.qty),
          ...(isAdmin ? { cost: i.price == null ? null : Math.round(num(i.qty) * num(i.price)) } : {}) }));
        return { id: r.id, product: r.product, qty: num(r.qty), note: r.note || '', by: r.by_name, t: r.t, items,
          ...(isAdmin ? { cost: items.reduce((a, i) => a + (i.cost || 0), 0) } : {}) };
      }),
      writeoffs: writeoffs.map(w => ({ id: w.id, name: w.name, unit: w.unit, qty: num(w.qty), note: w.note || '', by: w.by_name, t: w.t }))
    });
  } catch (e) { next(e); }
});

// Mahsulot tayyorlash: retsept × miqdor xomashyo ombordan ayriladi (yetmasa — xato)
router.post('/production', adminOrWh, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const productId = +req.body.product_id;
    const qty = Number(req.body.qty);
    if (!productId) throw new Error('Mahsulotni tanlang');
    if (!(qty > 0) || qty > 1e6) throw new Error('Miqdorni to\'g\'ri kiriting');
    await client.query('BEGIN');
    await client.query('LOCK TABLE material_usage IN SHARE ROW EXCLUSIVE MODE');
    const prod = (await client.query('SELECT name FROM products WHERE id = $1 AND is_deleted = false', [productId])).rows[0];
    if (!prod) throw new Error('Mahsulot topilmadi');
    const need = (await client.query(`
      SELECT pm.material_id, pm.qty * $2 AS need, m.name, m.unit, ${STOCK_SQL} AS stock
      FROM product_materials pm JOIN materials m ON m.id = pm.material_id WHERE pm.product_id = $1`, [productId, qty])).rows;
    if (!need.length) throw new Error('Bu mahsulotda retsept yo\'q. Avval «Mahsulot yaratish» bo\'limida xomashyo tarkibini kiriting');
    const lack = need.filter(n => num(n.stock) + 1e-9 < num(n.need));
    if (lack.length) throw new Error('Omborda yetmaydi: ' + lack.map(n => `${n.name} — kerak ${+num(n.need).toFixed(3)} ${n.unit}, bor ${+num(n.stock).toFixed(3)}`).join('; '));
    const b = (await client.query(`INSERT INTO production_batches (product_id, qty, note, by_name, by_role) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [productId, qty, cleanText(req.body.note, 200), req.user.name || req.user.role, req.user.role])).rows[0];
    for (const n of need) {
      await client.query(`INSERT INTO material_usage (material_id, batch_id, qty, kind, by_name) VALUES ($1, $2, $3, 'production', $4)`,
        [n.material_id, b.id, n.need, req.user.name || req.user.role]);
    }
    // Retseptdagi xarajatlar (elektr, transport...) shu partiya hajmiga qarab Chiqimlarga yoziladi
    const outQty = num((await client.query('SELECT recipe_output FROM products WHERE id = $1', [productId])).rows[0].recipe_output) || 1;
    await client.query(`INSERT INTO batch_costs (batch_id, category, amount_uzs)
      SELECT $1, category, round(amount_uzs * $3::numeric / $4::numeric) FROM product_costs WHERE product_id = $2`, [b.id, productId, qty, outQty]);
    await client.query('COMMIT');
    res.json({ ok: true, id: b.id });
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); next(e); }
  finally { client.release(); }
});

// Ishlab chiqarishni bekor qilish — xomashyo omborga qaytadi (faqat rahbar)
router.delete('/production/:id', adminOnly, async (req, res, next) => {
  try {
    const r = await q('DELETE FROM production_batches WHERE id = $1', [req.params.id]);
    if (!r.rowCount) throw new Error('Topilmadi');
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Brak / yo'qotish — xomashyoni hisobdan chiqarish
router.post('/materials/:id/writeoff', adminOrWh, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const qty = Number(req.body.qty);
    const note = cleanText(req.body.note, 200);
    if (!(qty > 0)) throw new Error('Miqdorni kiriting');
    if (note.length < 2) throw new Error('Sababini yozing (masalan: buzildi, to\'kildi)');
    await client.query('BEGIN');
    await client.query('LOCK TABLE material_usage IN SHARE ROW EXCLUSIVE MODE');
    const m = (await client.query(`SELECT m.name, m.unit, ${STOCK_SQL} AS stock FROM materials m WHERE m.id = $1 AND m.is_deleted = false`, [req.params.id])).rows[0];
    if (!m) throw new Error('Xomashyo topilmadi');
    if (num(m.stock) + 1e-9 < qty) throw new Error(`Omborda faqat ${+num(m.stock).toFixed(3)} ${m.unit} bor`);
    await client.query(`INSERT INTO material_usage (material_id, qty, kind, note, by_name) VALUES ($1, $2, 'writeoff', $3, $4)`,
      [req.params.id, qty, note, req.user.name || req.user.role]);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); next(e); }
  finally { client.release(); }
});

/* ================= Mahsulot yaratish (retsept + tannarx) ================= */
async function loadRecipes(productId) {
  const { rows } = await q(`
    SELECT p.id, p.name, p.price, p.currency, p.recipe_output, p.unit, p.image IS NOT NULL AS has_image,
      (SELECT json_agg(json_build_object('material_id', pm.material_id, 'name', m.name, 'unit', m.unit, 'qty', pm.qty, 'qty_input', pm.qty_input, 'unit_input', pm.unit_input, 'loss_pct', pm.loss_pct, 'price', m.price_uzs) ORDER BY m.name)
         FROM product_materials pm JOIN materials m ON m.id = pm.material_id WHERE pm.product_id = p.id) AS items,
      (SELECT json_agg(json_build_object('category', c.category, 'amount', c.amount_uzs) ORDER BY c.id)
         FROM product_costs c WHERE c.product_id = p.id) AS extras
    FROM products p WHERE p.is_deleted = false ${productId ? 'AND p.id = $1' : ''} ORDER BY p.created_at DESC`, productId ? [productId] : []);
  const st = await getSettings();
  const rate = num(st.usd_rate);
  const oh = await overheadRate();
  return rows.map(r => {
    const items = (r.items || []).map(i => ({
      material_id: i.material_id, name: i.name, unit: i.unit, qty: num(i.qty),
      qty_input: i.qty_input == null ? num(i.qty) : num(i.qty_input), unit_input: i.unit_input || i.unit, loss_pct: num(i.loss_pct),
      price: i.price == null ? null : num(i.price),
      cost: i.price == null ? null : Math.round(num(i.qty) * num(i.price))
    }));
    const sell = r.currency === 'USD' ? Math.round(num(r.price) * rate) : Math.round(num(r.price));
    const cost = items.reduce((a, i) => a + (i.cost || 0), 0);
    // Umumiy chiqim ulushi (B usuli): xomashyo tannarxiga mutanosib
    const outQty = num(r.recipe_output) || 1;
    // Retseptdagi xarajatlar (elektr, transport...): partiya summasi -> 1 dona uchun
    const extras = (r.extras || []).map(x => ({ category: x.category, amount: num(x.amount), per_unit: Math.round(num(x.amount) / outQty) }));
    const extraCost = Math.round(extras.reduce((a, x) => a + x.amount, 0) / outQty);
    const overhead = Math.round(cost * oh.k), full = cost + extraCost + overhead;
    return {
      id: r.id, name: r.name, price: num(r.price), currency: r.currency, has_image: r.has_image, sell_uzs: sell, items, cost, extras, extra_cost: extraCost, overhead, full_cost: full, overhead_pct: oh.pct,
      output_qty: outQty, unit: r.unit || 'dona',
      missing_price: items.some(i => i.price == null), has_recipe: items.length > 0,
      profit: sell - full, margin: sell > 0 ? Math.round((sell - full) / sell * 1000) / 10 : 0
    };
  });
}

router.get('/make', adminOnly, async (req, res, next) => {
  try { res.json({ products: await loadRecipes() }); } catch (e) { next(e); }
});

// Xomashyoning asosiy birligi -> retseptda yozish mumkin bo'lgan birliklar (asosiy birlikka ko'paytiruvchi)
const UNIT_FACTOR = {
  kg: { kg: 1, gramm: 0.001 }, gramm: { gramm: 1, kg: 1000 },
  litr: { litr: 1, ml: 0.001 }, ml: { ml: 1, litr: 1000 }
};

const PROD_UNITS = ['dona', 'kg', 'gramm', 'litr', 'ml', 'metr', 'qop', 'quti', 'paket', 'juft'];
// Mahsulot yaratish/yangilash: nom, sotuv narxi (so'm) va xomashyo tarkibi
router.post('/make', adminOnly, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const name = cleanText(req.body.name, 100);
    const price = Math.round(Number(req.body.price) * 100) / 100;
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const output = Number(req.body.output_qty) || 1;
    if (!(output > 0) || output > 1e6) throw new Error('Partiyadan chiqadigan mahsulot sonini to\'g\'ri kiriting');
    if (!name) throw new Error('Mahsulot nomini kiriting');
    if (!(price > 0)) throw new Error('Sotuv narxini kiriting');
    const currency = req.body.currency === 'USD' ? 'USD' : 'UZS';
    const unit = PROD_UNITS.includes(req.body.unit) ? req.body.unit : 'dona';
    const image = req.body.image ? Buffer.from(String(req.body.image).split(',').pop(), 'base64') : null;
    const imageMime = image ? (req.body.image_mime || 'image/jpeg') : null;
    const CATS = require('./expenses').CATS;
    const extras = (Array.isArray(req.body.extras) ? req.body.extras : [])
      .map(x => ({ category: CATS.includes(x.category) ? x.category : 'Boshqa', amount: Math.round(Number(x.amount) || 0) }))
      .filter(x => x.amount !== 0);
    if (extras.some(x => x.amount < 0 || x.amount > 1e12)) throw new Error('Xarajat summasini to\'g\'ri kiriting');
    const seen = new Set();
    for (const it of items) {
      if (!parseInt(it.material_id, 10) || !(Number(it.qty) > 0)) throw new Error('Xomashyo va miqdorni to\'g\'ri kiriting');
      const lp = Number(it.loss_pct) || 0;
      if (lp < 0 || lp > 90) throw new Error('Poterya foizi 0 dan 90 gacha bo\'lishi kerak');
      if (seen.has(+it.material_id)) throw new Error('Bir xomashyo ikki marta qo\'shilgan');
      seen.add(+it.material_id);
    }
    await client.query('BEGIN');
    let id = parseInt(req.body.id, 10) || null;
    if (id) {
      await client.query(`UPDATE products SET name = $1, price = $2, currency = $5, recipe_output = $4, unit = $8,
        image = COALESCE($6, image), image_mime = CASE WHEN $6 IS NULL THEN image_mime ELSE $7 END WHERE id = $3 AND is_deleted = false`, [name, price, id, output, currency, image, imageMime, unit]);
      await client.query('DELETE FROM product_materials WHERE product_id = $1', [id]);
    } else {
      id = (await client.query(`INSERT INTO products (name, price, currency, recipe_output, image, image_mime, unit) VALUES ($1, $2, $5, $3, $4, $6, $7) RETURNING id`, [name, price, output, image, currency, imageMime, unit])).rows[0].id;
    }
    for (const it of items) {
      // Miqdor kiritilgan birlikda saqlanadi, hisob-kitob uchun xomashyoning asosiy birligiga o'tkaziladi
      const m = (await client.query('SELECT unit FROM materials WHERE id = $1', [it.material_id])).rows[0];
      if (!m) throw new Error('Xomashyo topilmadi');
      const unit = cleanText(it.unit || m.unit, 12);
      const f = (UNIT_FACTOR[m.unit] || {})[unit] || (unit === m.unit ? 1 : 0);
      if (!f) throw new Error(`"${unit}" birligini ${m.unit} ga o'tkazib bo'lmaydi`);
      // Partiya miqdori -> 1 dona mahsulotga: miqdor x birlik x (1 + poterya%) / chiqadigan mahsulot soni
      const loss = Number(it.loss_pct) || 0;
      const perUnit = Number(it.qty) * f * (1 + loss / 100) / output;
      await client.query('INSERT INTO product_materials (product_id, material_id, qty, qty_input, unit_input, loss_pct) VALUES ($1, $2, $3, $4, $5, $6)',
        [id, it.material_id, perUnit, Number(it.qty), unit, loss]);
    }
    await client.query('DELETE FROM product_costs WHERE product_id = $1', [id]);
    for (const x of extras) await client.query('INSERT INTO product_costs (product_id, category, amount_uzs) VALUES ($1, $2, $3)', [id, x.category, x.amount]);
    await client.query('COMMIT');
    res.json({ ok: true, id, product: (await loadRecipes(id))[0] });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') return res.status(400).json({ error: 'Bunday nomli mahsulot allaqachon mavjud' });
    next(e);
  } finally {
    client.release();
  }
});

/* ================= Omborchilar (login/parol bilan kiradigan akkauntlar) ================= */
router.get('/staff', adminOnly, async (req, res, next) => {
  try {
    const { rows } = await q(`SELECT id, name, username, role, is_active, ${fmtT('created_at')} AS t FROM staff_users ORDER BY id`);
    res.json({ staff: rows });
  } catch (e) { next(e); }
});

router.post('/staff', adminOnly, async (req, res, next) => {
  try {
    const name = cleanText(req.body.name, 60);
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (name.length < 2) throw new Error('Ismni kiriting');
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new Error('Login 3-30 ta lotin harf, raqam yoki . _ - belgilaridan iborat bo\'lsin');
    if (password.length < 6) throw new Error('Parol kamida 6 belgi bo\'lsin');
    if (username === String(process.env.ADMIN_USER || 'admin').toLowerCase()) throw new Error('Bu login band');
    const r = (await q(`INSERT INTO staff_users (name, username, pass_hash, role) VALUES ($1, $2, $3, 'warehouse') RETURNING id`, [name, username, hashPin(password)])).rows[0];
    res.json({ id: r.id });
  } catch (e) {
    if (e.code === '23505') return res.status(400).json({ error: 'Bu login band' });
    next(e);
  }
});

router.patch('/staff/:id', adminOnly, async (req, res, next) => {
  try {
    if (typeof req.body.is_active === 'boolean') await q('UPDATE staff_users SET is_active = $1 WHERE id = $2', [req.body.is_active, req.params.id]);
    if (req.body.name) await q('UPDATE staff_users SET name = $1 WHERE id = $2', [cleanText(req.body.name, 60), req.params.id]);
    if (req.body.password !== undefined) {
      if (String(req.body.password).length < 6) throw new Error('Parol kamida 6 belgi bo\'lsin');
      await q('UPDATE staff_users SET pass_hash = $1 WHERE id = $2', [hashPin(String(req.body.password)), req.params.id]);
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.delete('/staff/:id', adminOnly, async (req, res, next) => {
  try { await q('DELETE FROM staff_users WHERE id = $1', [req.params.id]); res.json({ ok: true }); } catch (e) { next(e); }
});

/* ================= Davomat ================= */
router.get('/attendance/qr', adminOnly, async (req, res, next) => {
  try {
    const st = await getSettings();
    const urlIn = attUrl(req, st.attendance_token, 'in'), urlOut = attUrl(req, st.attendance_token, 'out');
    const mk = u => QRCode.toString(u, { type: 'svg', margin: 1, width: 280, errorCorrectionLevel: 'M' });
    res.json({ url: urlIn, username: botNameOrPreview(), local: !process.env.APP_URL && /localhost|127\.0\.0\.1|192\.168\./.test(attBase(req)),
      in: { url: urlIn, svg: await mk(urlIn) }, out: { url: urlOut, svg: await mk(urlOut) } });
  } catch (e) { next(e); }
});

// Chop etish uchun alohida PDF: ?type=in (kirish) yoki ?type=out (chiqish)
router.get('/attendance/qr.pdf', adminOnly, async (req, res, next) => {
  try {
    const st = await getSettings();
    const isIn = req.query.type !== 'out';
    const url = attUrl(req, st.attendance_token, isIn ? 'in' : 'out');
    const base = { shop: st.shop_name, url };
    const pdf = await buildQrPdf(isIn
      ? { ...base, title: 'KIRISH', subtitle: 'ISHGA KELDIM', color: '#16A34A', steps: ['QR kodni telefon kamerasi bilan skanerlang', 'Ochilgan sahifada PIN kodingizni kiriting', 'Ishga kelganingiz belgilanadi', 'Telegram botdagi "Davomat" tugmasi bilan ham mumkin'] }
      : { ...base, title: 'CHIQISH', subtitle: 'ISHDAN KETDIM', color: '#DC2626', steps: ['QR kodni telefon kamerasi bilan skanerlang', 'Ochilgan sahifada PIN kodingizni kiriting', 'Ishdan ketganingiz va ishlagan vaqtingiz belgilanadi', 'Telegram botdagi "Davomat" tugmasi bilan ham mumkin'] });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="davomat-qr-${isIn ? 'kirish' : 'chiqish'}.pdf"`);
    res.send(pdf);
  } catch (e) { next(e); }
});

router.post('/attendance/qr/rotate', adminOnly, async (req, res, next) => {
  try {
    await q(`UPDATE settings SET attendance_token = md5(random()::text || clock_timestamp()::text) WHERE id = 1`);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.get('/payroll-settings', adminOnly, async (req, res, next) => {
  try {
    const st = await getSettings();
    res.json({ work_hours_per_day: num(st.work_hours_per_day), work_days_per_month: num(st.work_days_per_month) });
  } catch (e) { next(e); }
});
router.put('/payroll-settings', adminOnly, async (req, res, next) => {
  try {
    const h = Number(req.body.work_hours_per_day), d = parseInt(req.body.work_days_per_month, 10);
    if (!(h > 0 && h <= 24)) throw new Error('Kunlik ish soati noto\'g\'ri');
    if (!(d > 0 && d <= 31)) throw new Error('Oylik ish kunlari noto\'g\'ri');
    await q('UPDATE settings SET work_hours_per_day = $1, work_days_per_month = $2 WHERE id = 1', [h, d]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

const MONTH_RE = /^\d{4}-\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const curMonth = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ }).slice(0, 7);

// Tanlangan kun: kim keldi / ketdi / kelmadi
router.get('/attendance/day', adminOnly, async (req, res, next) => {
  try {
    const date = DATE_RE.test(req.query.date || '') ? req.query.date : new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
    const emps = (await q(`SELECT id, name, phone, tg_token, tg_chat_id IS NOT NULL AS linked FROM sellers WHERE is_system = false AND is_active = true ORDER BY lower(name)`)).rows;
    const recs = (await q(`SELECT id, seller_id,
        to_char(check_in AT TIME ZONE '${TZ}', 'HH24:MI') AS i, to_char(check_out AT TIME ZONE '${TZ}', 'HH24:MI') AS o,
        extract(epoch FROM (check_out - check_in)) / 3600 AS h
      FROM attendance WHERE work_date = $1 ORDER BY check_in`, [date])).rows;
    res.json({
      date,
      employees: emps.map(e => {
        const rs = recs.filter(r => r.seller_id === e.id);
        const open = rs.some(r => r.o === null);
        return {
          id: e.id, name: e.name, phone: e.phone || '', linked: e.linked, link: tgLink('e_' + e.tg_token),
          status: !rs.length ? 'absent' : open ? 'in' : 'left',
          hours: rs.reduce((a, r) => a + (r.h == null ? 0 : num(r.h)), 0),
          records: rs.map(r => ({ id: r.id, i: r.i, o: r.o }))
        };
      })
    });
  } catch (e) { next(e); }
});

// Xodimni botga ulash havolasi
router.get('/sellers/:id/bot-link', adminOnly, async (req, res, next) => {
  try {
    const s = (await q('SELECT tg_token, tg_chat_id IS NOT NULL AS linked FROM sellers WHERE id = $1 AND is_system = false', [req.params.id])).rows[0];
    if (!s) throw new Error('Xodim topilmadi');
    res.json({ link: tgLink('e_' + s.tg_token), linked: s.linked });
  } catch (e) { next(e); }
});

// Oy bo'yicha hamma xodimning davomatdan hisoblangan oyligi
router.get('/attendance/month', adminOnly, async (req, res, next) => {
  try {
    const month = MONTH_RE.test(req.query.month || '') ? req.query.month : curMonth();
    const emps = (await q(`SELECT id, name, salary_amount, salary_currency FROM sellers WHERE is_system = false AND is_active = true ORDER BY lower(name)`)).rows;
    const out = [];
    for (const e of emps) {
      const a = await monthAccrual(e.id, month);
      const written = num((await q(`SELECT coalesce(sum(amount_uzs), 0) AS s FROM employee_tx WHERE seller_id = $1 AND type = 'oylik' AND note = $2`, [e.id, 'Davomat: ' + month])).rows[0].s);
      out.push({ id: e.id, name: e.name, salary_amount: num(e.salary_amount), salary_currency: e.salary_currency,
        monthly_uzs: a.monthly_uzs, worked_days: a.worked_days, units: a.units, accrued_uzs: a.accrued_uzs, written_uzs: written, diff_uzs: a.accrued_uzs - written });
    }
    const st = await getSettings();
    res.json({ month, hours_per_day: num(st.work_hours_per_day), days_per_month: num(st.work_days_per_month), employees: out });
  } catch (e) { next(e); }
});

// Oylik davomat jadvali: har xodim uchun kelgan kunlar (kun raqamlari)
router.get('/attendance/matrix', adminOnly, async (req, res, next) => {
  try {
    const month = MONTH_RE.test(req.query.month || '') ? req.query.month : curMonth();
    const [y, m] = month.split('-').map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
    const emps = (await q(`SELECT id, name, to_char(hired_at, 'YYYY-MM-DD') AS hired FROM sellers WHERE is_system = false AND is_active = true ORDER BY lower(name)`)).rows;
    const recs = (await q(`SELECT seller_id, extract(day FROM work_date)::int AS d, count(*) AS n FROM attendance
      WHERE to_char(work_date, 'YYYY-MM') = $1 GROUP BY seller_id, work_date`, [month])).rows;
    res.json({
      month, days: daysInMonth, today,
      employees: emps.map(e => ({ id: e.id, name: e.name, hired: e.hired || null, present: recs.filter(r => r.seller_id === e.id).map(r => r.d) }))
    });
  } catch (e) { next(e); }
});

router.get('/attendance/employee/:id', adminOnly, async (req, res, next) => {
  try {
    const month = MONTH_RE.test(req.query.month || '') ? req.query.month : curMonth();
    res.json(await monthAccrual(+req.params.id, month));
  } catch (e) { next(e); }
});

// Davomatdan hisoblangan oylikni xodim hisobiga yozish (takror bosilsa faqat farqi qo'shiladi)
router.post('/attendance/accrue', adminOnly, async (req, res, next) => {
  try {
    const month = MONTH_RE.test(req.body.month || '') ? req.body.month : curMonth();
    const sid = parseInt(req.body.seller_id, 10);
    const s = (await q('SELECT id, name, tg_chat_id FROM sellers WHERE id = $1 AND is_system = false', [sid])).rows[0];
    if (!s) throw new Error('Xodim topilmadi');
    const a = await monthAccrual(sid, month);
    const tag = 'Davomat: ' + month;
    const written = num((await q(`SELECT coalesce(sum(amount_uzs), 0) AS s FROM employee_tx WHERE seller_id = $1 AND type = 'oylik' AND note = $2`, [sid, tag])).rows[0].s);
    const diff = a.accrued_uzs - written;
    if (diff === 0) throw new Error('Bu oy uchun oylik allaqachon to\'liq yozilgan');
    const st = await getSettings();
    await q(`INSERT INTO employee_tx (seller_id, type, amount_uzs, orig_amount, currency, usd_rate, note, by_name)
             VALUES ($1, 'oylik', $2::bigint, $2::numeric, 'UZS', $3, $4, $5)`, [sid, diff, num(st.usd_rate) || null, tag, req.user.name]);
    const bal = num((await q(`SELECT coalesce(sum(CASE WHEN type='oylik' THEN amount_uzs ELSE -amount_uzs END), 0) AS b FROM employee_tx WHERE seller_id = $1`, [sid])).rows[0].b);
    bot.notifySalary(s, { type: 'oylik', amount_uzs: diff, note: tag, balance_uzs: bal }).catch(() => {});
    res.json({ ok: true, added: diff, balance_uzs: bal });
  } catch (e) { next(e); }
});

// Admin qo'lda davomat qo'shadi (xodim QR skanerlashni unutgan bo'lsa)
router.post('/attendance/manual', adminOnly, async (req, res, next) => {
  try {
    const sid = parseInt(req.body.seller_id, 10);
    const date = String(req.body.date || '');
    const tIn = String(req.body.check_in || ''), tOut = String(req.body.check_out || '');
    if (!sid || !DATE_RE.test(date) || !/^\d{2}:\d{2}$/.test(tIn)) throw new Error('Sana va kelgan vaqtni kiriting');
    if (tOut && !/^\d{2}:\d{2}$/.test(tOut)) throw new Error('Ketgan vaqt noto\'g\'ri');
    if (tOut && tOut <= tIn) throw new Error('Ketgan vaqt kelgan vaqtdan keyin bo\'lsin');
    await q(`INSERT INTO attendance (seller_id, work_date, check_in, check_out)
             VALUES ($1, $2, ($2::text || ' ' || $3)::timestamp AT TIME ZONE '${TZ}', CASE WHEN $4 = '' THEN NULL ELSE ($2::text || ' ' || $4)::timestamp AT TIME ZONE '${TZ}' END)`,
      [sid, date, tIn, tOut]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.delete('/attendance/:id', adminOnly, async (req, res, next) => {
  try { await q('DELETE FROM attendance WHERE id = $1', [req.params.id]); res.json({ ok: true }); } catch (e) { next(e); }
});

// Xodimning o'z davomati (mini app)
// Xodim bilan bo'lgan har bir amaliyot: keldi/ketdi, oylik, avans — xabarlar ko'rinishida (yangisi tepada)
router.get('/me/feed', sellerOnly, async (req, res, next) => {
  try {
    const fmtD = d => new Date(d).toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16);
    const att = (await q(`SELECT check_in, check_out FROM attendance WHERE seller_id = $1 ORDER BY id DESC LIMIT 80`, [req.user.id])).rows;
    const txs = (await q(`SELECT type, amount_uzs, note, by_name, created_at FROM employee_tx WHERE seller_id = $1 ORDER BY id DESC LIMIT 80`, [req.user.id])).rows;
    const ev = [];
    for (const r of att) {
      ev.push({ k: 'in', at: new Date(r.check_in) });
      if (r.check_out) ev.push({ k: 'out', at: new Date(r.check_out), hours: (new Date(r.check_out) - new Date(r.check_in)) / 3600000 });
    }
    for (const t of txs) ev.push({ k: t.type, at: new Date(t.created_at), amount: num(t.amount_uzs), note: t.note || '', by: t.by_name });
    ev.sort((a, b) => b.at - a.at);
    res.json({ items: ev.slice(0, 150).map(e => ({ ...e, at: undefined, t: fmtD(e.at) })) });
  } catch (e) { next(e); }
});

router.get('/me/attendance', sellerOnly, async (req, res, next) => {
  try {
    const a = await monthAccrual(req.user.id, curMonth());
    const today = (await q(`SELECT to_char(check_in AT TIME ZONE '${TZ}', 'HH24:MI') AS i, to_char(check_out AT TIME ZONE '${TZ}', 'HH24:MI') AS o
      FROM attendance WHERE seller_id = $1 AND work_date = ${TODAY} ORDER BY check_in`, [req.user.id])).rows;
    res.json({ month: a.month, worked_days: a.worked_days, units: a.units, accrued_uzs: a.accrued_uzs, days: a.days.slice().reverse(), today });
  } catch (e) { next(e); }
});

/* ================= Moliya xulosasi: umumiy kirim, chiqim, sof foyda ================= */
router.get('/finance/summary', adminOnly, async (req, res, next) => {
  try {
    const period = ['today', 'month', 'all'].includes(req.query.period) ? req.query.period : 'month';
    const cond = col => period === 'today' ? `AND (${col} AT TIME ZONE '${TZ}')::date = ${TODAY}`
      : period === 'month' ? `AND (${col} AT TIME ZONE '${TZ}') >= ${MONTH_START}` : '';
    const expCond = period === 'today' ? `AND spent_on = ${TODAY}` : period === 'month' ? `AND spent_on >= ${MONTH_START}::date` : '';
    const sales = (await q(`SELECT coalesce(sum(total_uzs), 0) AS s, count(*) AS c FROM sales WHERE is_cancelled = false ${cond('created_at')}`)).rows[0];
    const mats = (await q(`SELECT coalesce(sum(${RECEIPT_TOTAL}), 0) AS s FROM material_receipts r WHERE r.status = 'priced' ${cond('r.created_at')}`)).rows[0];
    const sal = (await q(`SELECT coalesce(sum(amount_uzs), 0) AS s FROM employee_tx WHERE type = 'oylik' ${cond('created_at')}`)).rows[0];
    const debt = (await q('SELECT coalesce(sum(debt_uzs), 0) AS s FROM customers')).rows[0];
    const dealerDebt = (await q(`SELECT
        coalesce((SELECT sum(${RECEIPT_TOTAL}) FROM material_receipts r WHERE r.status = 'priced'), 0) -
        coalesce((SELECT sum(amount_uzs) FROM dealer_payments), 0) AS s`)).rows[0];
    const pend = (await q(`SELECT count(*) AS n FROM material_receipts WHERE status = 'pricing'`)).rows[0];
    const oth = (await q(`SELECT coalesce(sum(amount_uzs), 0) AS s FROM expenses WHERE true ${expCond}`)).rows[0];
    const bc = (await q(`SELECT coalesce(sum(c.amount_uzs), 0) AS s FROM batch_costs c JOIN production_batches b ON b.id = c.batch_id WHERE true ${cond('b.created_at')}`)).rows[0];
    const otherAll = num(oth.s) + num(bc.s);   // umumiy chiqimlar + retsept xarajatlari (elektr, transport...)
    const income = num(sales.s), expense = num(mats.s) + num(sal.s) + otherAll;
    res.json({
      period, income, sales_count: num(sales.c),
      expense, expense_materials: num(mats.s), expense_salary: num(sal.s), expense_other: otherAll,
      profit: income - expense,
      customers_debt: num(debt.s), dealers_debt: num(dealerDebt.s), pending_pricing: num(pend.n)
    });
  } catch (e) { next(e); }
});

// Kartalarni bosganda ochiladigan batafsil ma'lumot (kirim / chiqim / foyda)
router.get('/finance/details', adminOnly, async (req, res, next) => {
  try {
    const period = ['today', 'month', 'all'].includes(req.query.period) ? req.query.period : 'month';
    const cond = col => period === 'today' ? `AND (${col} AT TIME ZONE '${TZ}')::date = ${TODAY}`
      : period === 'month' ? `AND (${col} AT TIME ZONE '${TZ}') >= ${MONTH_START}` : '';
    const sales = (await q(`
      SELECT v.id, v.customer_name, v.total_uzs, v.payment_method, sel.name AS seller, ${fmtT('v.created_at')} AS t
      FROM sales v JOIN sellers sel ON sel.id = v.seller_id
      WHERE v.is_cancelled = false ${cond('v.created_at')} ORDER BY v.id DESC LIMIT 200`)).rows;
    const byMethod = (await q(`SELECT payment_method AS k, count(*) AS c, coalesce(sum(total_uzs), 0) AS s
      FROM sales WHERE is_cancelled = false ${cond('created_at')} GROUP BY payment_method ORDER BY s DESC`)).rows;
    const sold = (await q(`
      SELECT si.product_id, si.product_name AS name, sum(si.qty) AS qty, sum(si.line_total_uzs) AS rev
      FROM sale_items si JOIN sales v ON v.id = si.sale_id
      WHERE v.is_cancelled = false ${cond('v.created_at')}
      GROUP BY si.product_id, si.product_name ORDER BY rev DESC`)).rows;
    const receipts = await loadReceipts(`WHERE r.status = 'priced' ${cond('r.created_at')}`, [], true);
    const salaries = (await q(`
      SELECT t.id, s.name, t.amount_uzs, t.note, ${fmtT('t.created_at')} AS t
      FROM employee_tx t JOIN sellers s ON s.id = t.seller_id
      WHERE t.type = 'oylik' ${cond('t.created_at')} ORDER BY t.id DESC LIMIT 200`)).rows;
    const expCond = period === 'today' ? `AND spent_on = ${TODAY}` : period === 'month' ? `AND spent_on >= ${MONTH_START}::date` : '';
    const others = (await q(`SELECT id, category, amount_uzs, note, to_char(spent_on, 'DD.MM.YYYY') AS t FROM expenses WHERE true ${expCond} ORDER BY spent_on DESC, id DESC LIMIT 200`)).rows;
    const prodCosts = (await q(`SELECT c.category, sum(c.amount_uzs) AS s, count(DISTINCT c.batch_id) AS n
      FROM batch_costs c JOIN production_batches b ON b.id = c.batch_id WHERE true ${cond('b.created_at')} GROUP BY c.category ORDER BY s DESC`)).rows;
    const recipes = new Map((await loadRecipes()).map(p => [p.id, p]));
    const products = sold.map(r => {
      const rc = recipes.get(r.product_id);
      const unitCost = rc && rc.has_recipe ? rc.full_cost : null;
      return { name: r.name, qty: num(r.qty), revenue: num(r.rev), unit_cost: unitCost,
        cost: unitCost == null ? null : Math.round(unitCost * num(r.qty)),
        gross: unitCost == null ? null : num(r.rev) - Math.round(unitCost * num(r.qty)) };
    });
    const income = sales.length ? (await q(`SELECT coalesce(sum(total_uzs), 0) AS s FROM sales WHERE is_cancelled = false ${cond('created_at')}`)).rows[0].s : 0;
    res.json({
      period, income: num(income),
      sales: sales.map(r => ({ id: r.id, customer: r.customer_name, total: num(r.total_uzs), method: r.payment_method, seller: r.seller, t: r.t })),
      by_method: byMethod.map(r => ({ k: r.k, c: num(r.c), s: num(r.s) })),
      products,
      receipts: receipts.map(r => ({ id: r.id, dealer: r.dealer_name, total: r.total, t: r.t, items: r.items })),
      salaries: salaries.map(r => ({ id: r.id, name: r.name, amount: num(r.amount_uzs), note: r.note || '', t: r.t })),
      others: others.map(r => ({ id: r.id, category: r.category, amount: num(r.amount_uzs), note: r.note || '', t: r.t }))
        .concat(prodCosts.map(r => ({ id: null, category: r.category, amount: num(r.s), note: 'Ishlab chiqarish (' + num(r.n) + ' partiya)', t: '' })))
    });
  } catch (e) { next(e); }
});

/* ================= Mijoz va diler sahifalari (bot orqali kirgan) ================= */
router.get('/portal/customer', customerOnly, async (req, res, next) => {
  try {
    const c = (await q('SELECT id, name, phone, debt_uzs FROM customers WHERE id = $1', [req.user.id])).rows[0];
    if (!c) throw new Error('Xaridor topilmadi');
    const sales = (await q(`
      SELECT v.id, v.total_uzs, v.payment_method, v.is_cancelled, ${fmtT('v.created_at')} AS t,
        (SELECT json_agg(json_build_object('name', i.product_name, 'qty', i.qty, 'price', i.price_uzs, 'total', i.line_total_uzs) ORDER BY i.id)
           FROM sale_items i WHERE i.sale_id = v.id) AS items
      FROM sales v WHERE v.customer_id = $1 ORDER BY v.id DESC LIMIT 100`, [c.id])).rows;
    const pays = (await q(`SELECT id, amount_uzs, kind, note, debt_after_uzs, ${fmtT('created_at')} AS t
      FROM customer_payments WHERE customer_id = $1 ORDER BY id DESC LIMIT 100`, [c.id])).rows;
    res.json({
      name: c.name, phone: c.phone || '', debt: num(c.debt_uzs),
      total_spent: sales.filter(s => !s.is_cancelled).reduce((a, s) => a + num(s.total_uzs), 0),
      sales: sales.map(s => ({ id: s.id, total: num(s.total_uzs), method: s.payment_method, cancelled: s.is_cancelled, t: s.t, items: s.items || [] })),
      payments: pays.map(p => ({ id: p.id, amount: num(p.amount_uzs), kind: p.kind, note: p.note || '', debt_after: num(p.debt_after_uzs), t: p.t }))
    });
  } catch (e) { next(e); }
});

router.get('/portal/dealer', dealerOnly, async (req, res, next) => {
  try {
    const d = (await q('SELECT id, name FROM dealers WHERE id = $1 AND is_deleted = false', [req.user.id])).rows[0];
    if (!d) throw new Error('Diler topilmadi');
    const receipts = await loadReceipts('WHERE r.dealer_id = $1', [d.id], true);
    const pays = (await q(`SELECT id, amount_uzs, note, ${fmtT('created_at')} AS t FROM dealer_payments WHERE dealer_id = $1 ORDER BY id DESC`, [d.id])).rows;
    const bought = receipts.filter(r => r.status === 'priced').reduce((a, r) => a + r.total, 0);
    const paid = pays.reduce((a, p) => a + num(p.amount_uzs), 0);
    res.json({
      name: d.name, bought, paid, balance: bought - paid,
      receipts: receipts.map(r => ({ id: r.id, status: r.status, t: r.t, note: r.note, items: r.items, total: r.status === 'priced' ? r.total : null })),
      payments: pays.map(p => ({ id: p.id, amount: num(p.amount_uzs), note: p.note || '', t: p.t }))
    });
  } catch (e) { next(e); }
});

module.exports = router;
