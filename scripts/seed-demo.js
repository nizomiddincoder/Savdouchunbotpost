/* Demo ma'lumot to'ldirish (mijozga ko'rsatish uchun).
   Server bo'sh bazada birinchi ishga tushganda buni o'zi chaqiradi (src/demo.js); o'chirish: DEMO_DATA=false.
   Ishlatish:  node scripts/seed-demo.js            — baza bo'sh bo'lsagina to'ldiradi
               node scripts/seed-demo.js --reset    — AVVAL barcha ma'lumotni O'CHIRIB, keyin to'ldiradi
   Hamma sana "bugun"ga nisbatan olinadi: oxirgi ~50 kun. */
const fs = require('fs');
const path = require('path');
try {
  for (const line of fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_]\w*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch (e) { /* .env yo'q (Railway) */ }
const { q, pool, initDb } = require('../src/db');
const { hashPin } = require('../src/auth');

// Takrorlanadigan "tasodif"
let seed = 20261219;
const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = a => a[Math.floor(rnd() * a.length)];

const DAYS_BACK = 50;
const dayAt = (daysAgo, h, m) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(h, m || 0, 0, 0); return d; };
const ymd = d => d.toLocaleDateString('sv-SE');

async function seedDemo(opts = {}) {
  if (opts.init) await initDb();
  const reset = !!opts.reset;
  const used = (await q(`SELECT (SELECT count(*) FROM sales) + (SELECT count(*) FROM products WHERE is_deleted = false) + (SELECT count(*) FROM materials) + (SELECT count(*) FROM sellers WHERE is_system = false) AS n`)).rows[0].n;
  if (Number(used) > 0 && !reset) {
    console.log('Bazada ma\'lumot bor. Hammasini o\'chirib qayta to\'ldirish uchun: node scripts/seed-demo.js --reset');
    return false;
  }
  if (reset) {
    await q(`TRUNCATE lead_log, leads, attendance, product_materials, material_receipt_items, material_receipts, dealer_payments, materials, dealers, staff_users,
             employee_tx, invites, sale_items, sales, customer_payments, customers, products, sellers RESTART IDENTITY CASCADE`);
  }

  /* ----- Omborchi ----- */
  await q(`INSERT INTO staff_users (name, username, pass_hash, role) VALUES ('Omborchi Sherzod', 'ombor', $1, 'warehouse')`, [hashPin('ombor123')]);

  /* ----- Dilerlar ----- */
  const dealers = [];
  for (const [n, p] of [['Karim Don-mahsulot', '901112233'], ['Dilnoza Sut-moy', '935554433'], ['Rustam Shirinlik', '977778899']]) {
    dealers.push((await q(`INSERT INTO dealers (name, phone, tg_token) VALUES ($1, $2, md5(random()::text || $1)) RETURNING id`, [n, p])).rows[0].id);
  }

  /* ----- Xomashyo (joriy narx) ----- */
  const MAT = {};
  for (const [name, unit, price] of [
    ['Un', 'kg', 8000], ['Shakar', 'kg', 12000], ['Sariyog\'', 'kg', 95000], ['Tuxum', 'dona', 1800],
    ['Sut', 'litr', 9000], ['Shokolad', 'kg', 62000], ['Yong\'oq', 'kg', 70000], ['Asal', 'kg', 85000]]) {
    MAT[name] = { id: (await q(`INSERT INTO materials (name, unit, price_uzs) VALUES ($1, $2, $3) RETURNING id`, [name, unit, price])).rows[0].id, unit, price };
  }

  /* ----- Mahsulotlar va retseptlar: [nom, sotuv narxi, {xomashyo: miqdor}] ----- */
  const PRODUCTS = [
    ['Pechenye (1 kg)', 45000, { Un: 0.45, Shakar: 0.15, 'Sariyog\'': 0.2, Tuxum: 2 }],
    ['Napoleon tort', 220000, { Un: 0.6, Shakar: 0.3, 'Sariyog\'': 0.5, Sut: 1, Tuxum: 4 }],
    ['Medovik tort', 200000, { Un: 0.55, Asal: 0.25, 'Sariyog\'': 0.3, Tuxum: 5, Shakar: 0.2 }],
    ['Shokoladli pirojniy', 18000, { Un: 0.06, Shokolad: 0.04, Shakar: 0.03, Tuxum: 1 }],
    ['Yong\'oqli kruassan', 15000, { Un: 0.08, 'Sariyog\'': 0.05, 'Yong\'oq': 0.03 }],
    ['Asalli pryanik (1 kg)', 60000, { Un: 0.5, Asal: 0.2, Shakar: 0.1 }]
  ];
  const prods = [];
  for (const [name, price, rec] of PRODUCTS) {
    const id = (await q(`INSERT INTO products (name, price, currency) VALUES ($1, $2, 'UZS') RETURNING id`, [name, price])).rows[0].id;
    let cost = 0;
    for (const [mn, qty] of Object.entries(rec)) {
      await q(`INSERT INTO product_materials (product_id, material_id, qty) VALUES ($1, $2, $3)`, [id, MAT[mn].id, qty]);
      cost += qty * MAT[mn].price;
    }
    prods.push({ id, name, price, cost, rec });
  }

  /* ----- Xomashyo kirimlari (narxlangan) — kunlar: [necha kun oldin, diler, {xomashyo: miqdor}] ----- */
  const RECEIPTS = [
    [47, 0, { Un: 300, Shakar: 120 }], [44, 1, { Sut: 150, 'Sariyog\'': 40, Tuxum: 600 }], [40, 2, { Shokolad: 25, 'Yong\'oq': 20, Asal: 20 }],
    [33, 0, { Un: 300, Shakar: 100 }], [29, 1, { Sut: 120, 'Sariyog\'': 40, Tuxum: 700 }],
    [21, 0, { Un: 250, Shakar: 100 }], [18, 2, { Shokolad: 20, 'Yong\'oq': 15, Asal: 15 }],
    [14, 1, { Sut: 100, 'Sariyog\'': 30, Tuxum: 500 }], [9, 0, { Un: 250, Shakar: 90 }], [5, 2, { Shokolad: 15, Asal: 10 }]
  ];
  let boughtByDealer = [0, 0, 0];
  for (const [ago, di, items] of RECEIPTS) {
    const at = dayAt(ago, ri(9, 12), ri(0, 59));
    const r = (await q(`INSERT INTO material_receipts (dealer_id, note, by_name, by_role, status, priced_at, created_at)
      VALUES ($1, '', 'Omborchi Sherzod', 'warehouse', 'priced', $2, $2) RETURNING id`, [dealers[di], at])).rows[0];
    for (const [mn, qty] of Object.entries(items)) {
      // Narx har kirimda biroz o'zgaradi (±5%)
      const price = Math.round(MAT[mn].price * (0.95 + rnd() * 0.1) / 100) * 100;
      await q(`INSERT INTO material_receipt_items (receipt_id, material_id, qty, unit_price_uzs) VALUES ($1, $2, $3, $4)`, [r.id, MAT[mn].id, qty, price]);
      boughtByDealer[di] += qty * price;
    }
  }
  // Narx kutilayotgan bitta yangi kirim (omborchi yozgan, narxsiz) — "narxni kiriting" ko'rinishi uchun
  const pend = (await q(`INSERT INTO material_receipts (dealer_id, note, by_name, by_role, status, created_at)
    VALUES ($1, 'Bugungi yetkazma', 'Omborchi Sherzod', 'warehouse', 'pricing', $2) RETURNING id`, [dealers[0], dayAt(0, 8, 30)])).rows[0];
  await q(`INSERT INTO material_receipt_items (receipt_id, material_id, qty) VALUES ($1, $2, 200), ($1, $3, 80)`, [pend.id, MAT.Un.id, MAT.Shakar.id]);
  // Dilerlarga to'lovlar: qarzning ko'p qismi yopilgan, ozgina qoldiq
  for (let i = 0; i < 3; i++) {
    const left = Math.round(boughtByDealer[i] * [0.12, 0.08, 0.15][i] / 10000) * 10000;
    const pay = Math.round((boughtByDealer[i] - left) / 10000) * 10000;
    const parts = [0.5, 0.3, 0.2];
    for (let k = 0; k < 3; k++) {
      await q(`INSERT INTO dealer_payments (dealer_id, amount_uzs, note, by_name, created_at) VALUES ($1, $2, $3, 'admin', $4)`,
        [dealers[i], Math.round(pay * parts[k] / 10000) * 10000, ['Avans', 'Qisman to\'lov', 'Hisob-kitob'][k], dayAt([35, 20, 7][k], 17, 0)]);
    }
  }

  /* ----- Xodimlar ----- */
  const EMPS = [['Jasur Karimov', '901234501', 3200000], ['Madina Yusupova', '901234502', 3600000], ['Aziz Rahimov', '901234503', 2800000], ['Nodira Ergasheva', '901234504', 3000000]];
  const emps = [];
  for (const [name, phone, sal] of EMPS) {
    const pin = String(1000 + emps.length * 1111);
    const id = (await q(`INSERT INTO sellers (name, phone, pin_hash, pin_view, salary_amount, hired_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [name, phone, hashPin(pin), pin, sal, ymd(dayAt(120, 9)) ])).rows[0].id;
    emps.push({ id, name, sal });
  }
  // Davomat (yakshanbadan boshqa kunlar), taxminan 8-9 soat
  const attByMonth = {};
  for (let ago = DAYS_BACK; ago >= 0; ago--) {
    const d = dayAt(ago, 0);
    if (d.getDay() === 0) continue;
    for (const e of emps) {
      if (rnd() < 0.06) continue; // ba'zan kelmaydi
      const inAt = dayAt(ago, 8 + (rnd() < 0.7 ? 0 : 1), ri(0, 55));
      const outAt = ago === 0 ? null : dayAt(ago, 17 + (rnd() < 0.5 ? 0 : 1), ri(0, 50));
      await q(`INSERT INTO attendance (seller_id, work_date, check_in, check_out) VALUES ($1, $2, $3, $4)`, [e.id, ymd(d), inAt, outAt]);
    }
  }
  // O'tgan oy oyligi — oy boshida yozilgan (kechagi hisob-kitob). Joriy oy hali yozilmagan (Davomat bo'limida "Oylikka yozish").
  const prevMonth = new Date(); prevMonth.setDate(1); prevMonth.setMonth(prevMonth.getMonth() - 1);
  const pmKey = prevMonth.toLocaleDateString('sv-SE').slice(0, 7);
  const { monthAccrual } = require('../src/attendance');
  const writeAt = new Date(); writeAt.setDate(2); writeAt.setHours(10, 0, 0, 0);
  if (writeAt > new Date()) writeAt.setMonth(writeAt.getMonth() - 1);
  for (const e of emps) {
    const a = await monthAccrual(e.id, pmKey);
    const amount = a.accrued_uzs > 0 ? a.accrued_uzs : e.sal;
    await q(`INSERT INTO employee_tx (seller_id, type, amount_uzs, orig_amount, currency, note, by_name, created_at) VALUES ($1, 'oylik', $2::bigint, $2::numeric, 'UZS', $3, 'admin', $4)`,
      [e.id, amount, 'Davomat: ' + pmKey, writeAt]);
    await q(`INSERT INTO employee_tx (seller_id, type, amount_uzs, orig_amount, currency, note, by_name, created_at) VALUES ($1, 'avans', $2::bigint, $2::numeric, 'UZS', 'Avans', 'admin', $3)`,
      [e.id, 500000, dayAt(10, 12)]);
  }

  /* ----- Xaridorlar va savdolar ----- */
  const CUST = ['Bobur Aliyev', 'Gulnora Tursunova', 'Sardor Qodirov', 'Kafe "Navbahor"', 'Restoran "Sharq"', 'Dilshod Saidov', 'Zilola Hakimova', 'Olma kafesi', 'Feruza Abdullayeva', 'Mirzo Bakery'];
  const custs = [];
  for (let i = 0; i < CUST.length; i++) {
    custs.push((await q(`INSERT INTO customers (name, phone, first_seller_id, created_at) VALUES ($1, $2, $3, $4) RETURNING id, name`,
      [CUST[i], '9099900' + String(10 + i), emps[i % emps.length].id, dayAt(DAYS_BACK + 5 - i, 11)])).rows[0]);
  }
  const rate = 12650;
  const debts = {};
  let salesTotal = 0;
  const soldLines = [];
  for (let ago = DAYS_BACK; ago >= 0; ago--) {
    const d = dayAt(ago, 0);
    if (d.getDay() === 0) continue;
    const n = ago === 0 ? ri(3, 5) : ri(2, 5);
    for (let s = 0; s < n; s++) {
      const seller = pick(emps), cust = pick(custs);
      const lines = [];
      const k = ri(1, 3);
      const chosen = new Set();
      for (let i = 0; i < k; i++) {
        let p; do { p = pick(prods); } while (chosen.has(p.id)); chosen.add(p.id);
        const qty = p.price >= 100000 ? ri(1, 3) : ri(5, 25);
        lines.push({ p, qty, total: p.price * qty });
      }
      const total = lines.reduce((a, l) => a + l.total, 0);
      // Asosan naqd/karta; nasiya — faqat ~5% savdo
      const r = rnd();
      const method = r < 0.05 ? 'nasiya' : r < 0.6 ? 'naqd' : 'karta';
      const at = dayAt(ago, ri(9, 19), ri(0, 59));
      const sale = (await q(`INSERT INTO sales (seller_id, customer_id, customer_name, total_uzs, usd_rate, payment_method, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [seller.id, cust.id, cust.name, total, rate, method, at])).rows[0];
      for (const l of lines) {
        await q(`INSERT INTO sale_items (sale_id, product_id, product_name, qty, price_orig, currency, price_uzs, line_total_uzs, base_price_uzs)
          VALUES ($1, $2, $3, $4, $5::numeric, 'UZS', $5::bigint, $6, $5::bigint)`, [sale.id, l.p.id, l.p.name, l.qty, l.p.price, l.total]);
      }
      for (const l of lines) soldLines.push({ p: l.p, qty: l.qty, ago });
      salesTotal += total;
      if (method === 'nasiya') debts[cust.id] = (debts[cust.id] || 0) + total;
    }
  }
  /* ----- Ishlab chiqarish: har hafta boshida o'sha hafta sotilganicha tayyorlangan, xomashyo ombordan ayrilgan ----- */
  const byWeek = {};
  for (const l of soldLines) {
    const w = Math.floor(l.ago / 7), k = w + ':' + l.p.id;
    byWeek[k] = byWeek[k] || { p: l.p, w, qty: 0 };
    byWeek[k].qty += l.qty;
  }
  const need = {};
  for (const b of Object.values(byWeek)) {
    const qty = b.qty + (b.w === 0 ? 8 : 0); // oxirgi haftada ozgina qoldiq ham bor
    const at = dayAt(b.w * 7 + 6 > DAYS_BACK ? DAYS_BACK : b.w * 7 + 6, 7, 30);
    const bid = (await q(`INSERT INTO production_batches (product_id, qty, note, by_name, by_role, created_at) VALUES ($1, $2, '', 'admin', 'admin', $3) RETURNING id`, [b.p.id, qty, at])).rows[0].id;
    for (const [mn, per] of Object.entries(b.p.rec)) {
      await q(`INSERT INTO material_usage (material_id, batch_id, qty, kind, by_name, created_at) VALUES ($1, $2, $3, 'production', 'admin', $4)`, [MAT[mn].id, bid, per * qty, at]);
      need[mn] = (need[mn] || 0) + per * qty;
    }
  }
  // Sarflangan xomashyoga yetadigan qilib boshlang'ich kirim (diler Karim) — ombor manfiyga tushmasin
  const stockNow = {};
  for (const r of (await q(`SELECT m.name, coalesce((SELECT sum(i.qty) FROM material_receipt_items i WHERE i.material_id = m.id), 0)
      - coalesce((SELECT sum(u.qty) FROM material_usage u WHERE u.material_id = m.id), 0) AS s FROM materials m`)).rows) stockNow[r.name] = Number(r.s);
  const top = (await q(`INSERT INTO material_receipts (dealer_id, note, by_name, by_role, status, priced_at, created_at) VALUES ($1, 'Boshlang''ich ombor', 'admin', 'admin', 'priced', $2, $2) RETURNING id`, [dealers[0], dayAt(DAYS_BACK + 1, 9)])).rows[0].id;
  let topCost = 0;
  for (const [mn, m] of Object.entries(MAT)) {
    const lack = -(stockNow[mn] || 0);
    const qty = Math.max(0, Math.ceil(lack * 1.1 / 5) * 5);
    if (qty > 0) {
      await q(`INSERT INTO material_receipt_items (receipt_id, material_id, qty, unit_price_uzs) VALUES ($1, $2, $3, $4)`, [top, m.id, qty, m.price]);
      topCost += qty * m.price;
    }
  }
  // Bu kirim qarzi ham to'langan bo'lsin
  await q(`INSERT INTO dealer_payments (dealer_id, amount_uzs, note, by_name, created_at) VALUES ($1, $2, 'Boshlang''ich ombor uchun', 'admin', $3)`, [dealers[0], Math.round(topCost / 10000) * 10000, dayAt(DAYS_BACK, 17)]);
  // Nasiya qarzlar: bir qismi to'langan, qoldig'i xaridorda
  for (const [cid, debt] of Object.entries(debts)) {
    const paid = Math.round(debt * 0.6 / 1000) * 1000;
    const left = debt - paid;
    await q(`UPDATE customers SET debt_uzs = $1 WHERE id = $2`, [left, cid]);
    await q(`INSERT INTO customer_payments (customer_id, amount_uzs, kind, note, by_name, debt_after_uzs, created_at) VALUES ($1, $2, 'payment', 'Qarz to''lovi', 'admin', $3, $4)`,
      [cid, -paid, left, dayAt(3, 15)]);
  }

  /* ----- Leadlar (sotuv voronkasi) ----- */
  const LEADS = [
    ['Akbar Yo\'ldoshev', '900100001', 'instagram', 'new', 'Tort buyurtma haqida so\'radi', 0, 0],
    ['Dildora Karimova', '900100002', 'telegram', 'new', 'Narx ro\'yxatini yuborish kerak', 0, 1],
    ['"Oila" kafesi', '900100003', 'target', 'new', 'Haftasiga 30 kg pechenye', 0, 0],
    ['Sherzod Normatov', '900100004', 'phone', 'negotiation', 'To\'y uchun 3 ta tort, narxni kelishmoqda', 2400000, 2],
    ['Gulbahor opa', '900100005', 'instagram', 'negotiation', 'Doimiy mijoz bo\'lmoqchi', 0, 3],
    ['Restoran "Registon"', '900100006', 'office', 'negotiation', 'Ulgurji narx so\'radi', 5200000, 1],
    ['Bekzod Aliyev', '900100007', 'target', 'no_answer', '2 marta qo\'ng\'iroq qilindi', 0, 4],
    ['Malika Sodiqova', '900100008', 'telegram', 'no_answer', 'Telefon ko\'tarmadi', 0, 2],
    ['Nargiza Tohirova', '900100009', 'phone', 'callback', 'Ertaga qayta qo\'ng\'iroq qilish', 1200000, 5],
    ['Kafe "Chinor"', '900100010', 'sayt', 'callback', 'Direktor kelishi bilan bog\'lanish', 3500000, 6],
    ['Jamshid Ergashev', '900100011', 'instagram', 'won', 'Tug\'ilgan kun torti', 850000, 12],
    ['Zarina Qodirova', '900100012', 'telegram', 'won', 'Har hafta 10 kg pechenye', 1900000, 9],
    ['Sardor Xolmatov', '900100013', 'target', 'won', 'Ulgurji buyurtma', 4300000, 14],
    ['Madina Rasulova', '900100014', 'office', 'won', 'Napoleon tort', 700000, 4],
    ['Otabek Mirzayev', '900100015', 'target', 'lost', 'Narx qimmat deb rad etdi', 0, 8],
    ['Shahlo Umarova', '900100016', 'sayt', 'lost', 'Boshqa joydan oldi', 0, 11],
    ['Aziza Nurmatova', '900100017', 'instagram', 'new', 'Yangi mahsulot haqida so\'radi', 0, 0],
    ['Bobur Saidov', '900100018', 'phone', 'negotiation', 'Korporativ buyurtma', 6800000, 3],
    ['Lola Hamidova', '900100019', 'telegram', 'won', 'Medovik tort', 640000, 18],
    ['Hamid Toshev', '900100020', 'target', 'lost', 'Javob bermay qo\'ydi', 0, 20]
  ];
  for (const [nm, ph, so, st, note, amt, ago] of LEADS) {
    const at = dayAt(ago, 10 + (ago % 6), 15);
    const next = (st === 'callback' || st === 'negotiation' || st === 'no_answer')
      ? ymd(dayAt(st === 'callback' ? 0 : -ri(0, 3), 9)) : null;
    const lid = (await q(`INSERT INTO leads (name, phone, source, stage, note, amount_uzs, assigned_name, next_contact, created_at, updated_at, closed_at)
      VALUES ($1,$2,$3,$4::text,$5,$6,$7,$8,$9::timestamptz,$9::timestamptz, CASE WHEN $4::text IN ('won','lost') THEN $9::timestamptz END) RETURNING id`,
      [nm, ph, so, st, note, amt, pick(emps).name, next, at])).rows[0].id;
    await q(`INSERT INTO lead_log (lead_id, from_stage, to_stage, by_name, created_at) VALUES ($1, NULL, 'new', 'admin', $2)`, [lid, at]);
    if (st !== 'new') await q(`INSERT INTO lead_log (lead_id, from_stage, to_stage, by_name, created_at) VALUES ($1, 'new', $2, 'admin', $3)`, [lid, st, at]);
  }

  // Natijani chiqaramiz
  const f = (await q(`SELECT
    (SELECT coalesce(sum(total_uzs), 0) FROM sales WHERE is_cancelled = false AND created_at >= date_trunc('month', now())) AS inc,
    (SELECT coalesce(sum(i.qty * i.unit_price_uzs), 0) FROM material_receipt_items i JOIN material_receipts r ON r.id = i.receipt_id WHERE r.status = 'priced' AND r.created_at >= date_trunc('month', now())) AS mat,
    (SELECT coalesce(sum(amount_uzs), 0) FROM employee_tx WHERE type = 'oylik' AND created_at >= date_trunc('month', now())) AS sal,
    (SELECT coalesce(sum(total_uzs), 0) FROM sales WHERE is_cancelled = false) AS inc_all,
    (SELECT coalesce(sum(debt_uzs), 0) FROM customers) AS debt`)).rows[0];
  const n = v => Number(v).toLocaleString('ru-RU');
  console.log('Demo ma\'lumot tayyor.');
  console.log('Shu oy: kirim', n(f.inc), '| xomashyo', n(f.mat), '| oylik', n(f.sal), '| SOF FOYDA', n(f.inc - f.mat - f.sal));
  console.log('Jami savdo (hammasi):', n(f.inc_all), '| Xaridorlar qarzi:', n(f.debt));
  console.log('Omborchi kirishi: ombor / ombor123');
  if (opts.close) await pool.end();
  return true;
}

module.exports = { seedDemo };
if (require.main === module) {
  seedDemo({ init: true, close: true, reset: process.argv.includes('--reset') }).catch(e => { console.error('XATO:', e); process.exit(1); });
}
