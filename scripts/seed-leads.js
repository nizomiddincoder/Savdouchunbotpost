/* Demo leadlar: ~70 ta, so'nggi 60 kun, manbalar turlicha (Instagram va Target ko'p, Ofis/Telefon sifatli).
   seed-demo.js ham, lokal yangilash ham shu moduldan foydalanadi. */
const FIRST_F = ['Dildora', 'Malika', 'Nargiza', 'Zarina', 'Madina', 'Shahlo', 'Aziza', 'Lola', 'Feruza', 'Gulnora', 'Sevara', 'Kamola', 'Mohira', 'Nodira', 'Hilola', 'Barno'];
const FIRST_M = ['Akbar', 'Sherzod', 'Bekzod', 'Jamshid', 'Sardor', 'Otabek', 'Bobur', 'Hamid', 'Dilshod', 'Anvar', 'Rustam', 'Javohir', 'Ulug\'bek', 'Sanjar', 'Azizbek', 'Timur'];
const LAST = ['Yo\'ldoshev', 'Karimov', 'Normatov', 'Aliyev', 'Ergashev', 'Xolmatov', 'Mirzayev', 'Saidov', 'Toshev', 'Rasulov', 'Umarov', 'Qodirov', 'Hamidov', 'Nurmatov', 'Sodiqov', 'Tohirov'];
const BIZ = ['Kafe "Chinor"', 'Restoran "Registon"', '"Oila" kafesi', 'Choyxona "Bahor"', '"Shirinlik" do\'koni', 'Oshxona "Navro\'z"', 'Mehmonxona "Samarqand"', '"Nonvoy" biznes', 'Maktab oshxonasi', 'Kofe "Aroma"', 'To\'yxona "Sharq"', 'Market "Bozor"', 'Bog\'cha "Quvnoq"', 'Kafe "Mehr"'];
const SRC = [['instagram', 30], ['target', 25], ['telegram', 18], ['phone', 12], ['office', 7], ['sayt', 5], ['boshqa', 3]];
const CONV = { instagram: 0.26, target: 0.14, telegram: 0.30, phone: 0.42, office: 0.58, sayt: 0.2, boshqa: 0.1 };
const NOTES = ['Tort buyurtma haqida so\'radi', 'Narx ro\'yxatini yuborish kerak', 'Haftasiga 30 kg pechenye kerak', 'To\'y uchun buyurtma', 'Ulgurji narx so\'radi',
  'Doimiy mijoz bo\'lmoqchi', 'Tug\'ilgan kun torti', 'Korporativ buyurtma', 'Yetkazib berish bormi deb so\'radi', 'Yangi mahsulot haqida so\'radi', 'Har hafta buyurtma beradi', 'Kafe uchun shirinliklar'];
const LOST = ['Narx qimmat', 'Boshqa joydan oldi', 'Javob bermay qo\'ydi', 'Hozircha kerak emas', 'Yetkazib berish yo\'q'];

async function seedLeads(q, { rnd, ri, pick, dayAt, ymd, emps }) {
  const wpick = list => { const tot = list.reduce((a, x) => a + x[1], 0); let r = rnd() * tot; for (const [k, w] of list) { if ((r -= w) < 0) return k; } return list[0][0]; };
  const N = 72;
  const ago = [];
  for (let i = 0; i < N; i++) ago.push(Math.min(59, Math.floor(Math.pow(rnd(), 1.15) * 60)));
  ago.sort((a, b) => b - a);
  for (let i = 0; i < N; i++) {
    const a = ago[i];
    const src = wpick(SRC);
    const biz = rnd() < 0.3;
    const name = biz ? pick(BIZ) : (rnd() < 0.5 ? pick(FIRST_F) + ' ' + pick(LAST) + 'a' : pick(FIRST_M) + ' ' + pick(LAST));
    const phone = '9' + String(ri(0, 9)) + String(ri(1000000, 9999999));
    let stage;
    if (a < 2) stage = rnd() < 0.6 ? 'new' : (rnd() < 0.7 ? 'negotiation' : 'no_answer');
    else if (rnd() < CONV[src] * (a > 6 ? 1 : 0.5)) stage = 'won';
    else if (a > 10 && rnd() < 0.55) stage = 'lost';
    else stage = pick(a > 6 ? ['negotiation', 'no_answer', 'callback', 'callback'] : ['new', 'negotiation', 'no_answer', 'callback']);
    const amount = (stage === 'won' || ((stage === 'negotiation' || stage === 'callback') && rnd() < 0.6)) ? ri(10, 120) * 50000 : 0;
    const at = dayAt(a, 9 + ri(0, 8), ri(0, 59));
    const next = (stage === 'callback') ? ymd(dayAt(ri(-2, 1), 9)) : stage === 'negotiation' ? ymd(dayAt(ri(-2, 4) * -1, 9)) : stage === 'no_answer' ? ymd(dayAt(ri(-1, 2) * -1, 9)) : null;
    const closed = stage === 'won' || stage === 'lost';
    const closeAt = closed ? dayAt(Math.max(0, a - ri(0, Math.min(a, 6))), 15, ri(0, 59)) : null;
    const lid = (await q(`INSERT INTO leads (name, phone, source, stage, note, amount_uzs, assigned_name, next_contact, lost_reason, created_at, updated_at, closed_at)
      VALUES ($1,$2,$3,$4::text,$5,$6,$7,$8,$9,$10::timestamptz,$11::timestamptz,$12::timestamptz) RETURNING id`,
      [name, phone, src, stage, pick(NOTES), amount, emps.length ? pick(emps).name : null, next, stage === 'lost' ? pick(LOST) : null, at, closeAt || at, closeAt])).rows[0].id;
    await q(`INSERT INTO lead_log (lead_id, from_stage, to_stage, by_name, created_at) VALUES ($1, NULL, 'new', 'admin', $2)`, [lid, at]);
    let prev = 'new';
    if (stage !== 'new') {
      if (closed && rnd() < 0.7) {
        await q(`INSERT INTO lead_log (lead_id, from_stage, to_stage, by_name, created_at) VALUES ($1, 'new', 'negotiation', 'admin', $2)`, [lid, at]);
        prev = 'negotiation';
      }
      await q(`INSERT INTO lead_log (lead_id, from_stage, to_stage, by_name, created_at) VALUES ($1, $2, $3, 'admin', $4)`, [lid, prev, stage, closeAt || at]);
    }
  }
  return N;
}

module.exports = { seedLeads };

/* "Uzoq vaqtdan beri xarid qilmaganlar" uchun: bir necha xaridor 8-46 kun oldin xarid qilib, keyin kelmagan */
const IDLE = [['Qodirov Shaxzod', 8], ['Kafe "Sulton"', 10], ['Muhabbat opa', 13], ['Restoran "Bahor"', 17], ['Anvar Rahmonov', 24], ['Choyxona "Ziyofat"', 33], ['Nilufar Ismoilova', 46]];

async function seedIdleCustomers(q, { rnd, ri, pick, dayAt }) {
  const prods = (await q(`SELECT product_id AS id, product_name AS name, max(price_uzs)::bigint AS price FROM sale_items WHERE product_id IS NOT NULL GROUP BY 1, 2`)).rows;
  const sellers = (await q(`SELECT id FROM sellers WHERE is_system = false`)).rows;
  const rate = Number((await q('SELECT usd_rate FROM settings WHERE id = 1')).rows[0].usd_rate) || 12650;
  if (!prods.length) return 0;
  let n = 0;
  for (const [name, idle] of IDLE) {
    const phone = '9099900' + String(40 + n);
    const cid = (await q(`INSERT INTO customers (name, phone, first_seller_id, created_at) VALUES ($1, $2, $3, $4) RETURNING id`,
      [name, phone, sellers.length ? pick(sellers).id : null, dayAt(idle + ri(5, 30), 11)])).rows[0].id;
    const visits = ri(1, 3);
    for (let v = 0; v < visits; v++) {
      const ago = idle + v * ri(4, 9);
      const p = pick(prods), qty = Number(p.price) >= 100000 ? ri(1, 2) : ri(3, 8), total = Number(p.price) * qty;
      const at = dayAt(ago, ri(9, 18), ri(0, 59));
      const sid = (await q(`INSERT INTO sales (seller_id, customer_id, customer_name, total_uzs, usd_rate, payment_method, created_at) VALUES ($1,$2,$3,$4,$5,'naqd',$6) RETURNING id`,
        [sellers.length ? pick(sellers).id : null, cid, name, total, rate, at])).rows[0].id;
      await q(`INSERT INTO sale_items (sale_id, product_id, product_name, qty, price_orig, currency, price_uzs, line_total_uzs, base_price_uzs)
        VALUES ($1, $2, $3, $4, $5::numeric, 'UZS', $5::bigint, $6, $5::bigint)`, [sid, p.id, p.name, qty, p.price, total]);
      // ombor qoldig'i manfiyga tushmasin: shuncha mahsulot oldin tayyorlangan deb yozamiz
      await q(`INSERT INTO production_batches (product_id, qty, note, by_name, by_role, created_at) VALUES ($1, $2, '', 'admin', 'admin', $3)`, [p.id, qty, dayAt(ago + 1, 7, 30)]);
    }
    n++;
  }
  return n;
}

module.exports.seedIdleCustomers = seedIdleCustomers;
