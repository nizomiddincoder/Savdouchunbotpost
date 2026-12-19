/* AI tahlil: dastur ma'lumotlaridan qisqa yangiliklar/analitika va savolga hisobot.
   ANTHROPIC_API_KEY bo'lsa javobni Claude beradi (ma'lumotlar xulosasi unga yuboriladi);
   kalit yo'q bo'lsa — dasturning o'z tahlilchisi (internetsiz) javob beradi. */
const router = require('express').Router();
const { q } = require('../db');
const { middleware } = require('../auth');
const { overheadRate } = require('../overhead');

const adminOnly = middleware('admin');
const TZ = 'Asia/Tashkent';
const num = v => Number(v) || 0;
const fm = n => Math.round(num(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const short = n => { const a = Math.abs(num(n)); const s = num(n) < 0 ? '−' : ''; return a >= 1e9 ? s + (a / 1e9).toFixed(1).replace('.', ',') + ' mlrd' : a >= 1e6 ? s + (a / 1e6).toFixed(1).replace('.', ',') + ' mln' : s + fm(a); };
const pct = (a, b) => b > 0 ? Math.round((a - b) / b * 100) : null;
const trend = p => p == null ? '' : (p >= 0 ? ' (▲ ' + p + '%)' : ' (▼ ' + Math.abs(p) + '%)');

const NOW = `(now() AT TIME ZONE '${TZ}')`;
const col = `(v.created_at AT TIME ZONE '${TZ}')`;
const MS = `date_trunc('month', ${NOW})`;
const ACTIVE = 'v.is_cancelled = false';

async function snapshot() {
  const one = async (sql, p) => (await q(sql, p || [])).rows[0];
  const day = async off => num((await one(`SELECT coalesce(sum(total_uzs),0) AS s FROM sales v WHERE ${ACTIVE} AND ${col}::date = ${NOW}::date - ${off}`)).s);
  const cnt = async off => num((await one(`SELECT count(*) AS c FROM sales v WHERE ${ACTIVE} AND ${col}::date = ${NOW}::date - ${off}`)).c);
  const s = {};
  s.today = { sum: await day(0), count: await cnt(0) };
  s.yesterday = { sum: await day(1), count: await cnt(1) };
  const mo = await one(`SELECT coalesce(sum(total_uzs),0) AS s, count(*) AS c FROM sales v WHERE ${ACTIVE} AND ${col} >= ${MS}`);
  const pm = await one(`SELECT coalesce(sum(total_uzs),0) AS s FROM sales v WHERE ${ACTIVE}
      AND ${col} >= ${MS} - interval '1 month' AND ${col} < ${MS} - interval '1 month' + (extract(day FROM ${NOW}) || ' days')::interval`);
  s.month = { sum: num(mo.s), count: num(mo.c), prev_same_period: num(pm.s) };
  s.by_method = (await q(`SELECT payment_method AS k, count(*) AS c, coalesce(sum(total_uzs),0) AS s FROM sales v WHERE ${ACTIVE} AND ${col} >= ${MS} GROUP BY 1 ORDER BY 3 DESC`)).rows.map(r => ({ k: r.k, c: num(r.c), s: num(r.s) }));
  s.top_products = (await q(`SELECT si.product_name AS n, sum(si.qty) AS qty, sum(si.line_total_uzs) AS s FROM sale_items si JOIN sales v ON v.id = si.sale_id
      WHERE ${ACTIVE} AND ${col} >= ${MS} GROUP BY 1 ORDER BY 3 DESC LIMIT 5`)).rows.map(r => ({ n: r.n, qty: num(r.qty), s: num(r.s) }));
  s.top_customers = (await q(`SELECT customer_name AS n, count(*) AS c, sum(total_uzs) AS s FROM sales v WHERE ${ACTIVE} AND ${col} >= ${MS} GROUP BY 1 ORDER BY 3 DESC LIMIT 5`)).rows.map(r => ({ n: r.n, c: num(r.c), s: num(r.s) }));
  s.sellers = (await q(`SELECT se.name AS n, count(*) AS c, sum(v.total_uzs) AS s FROM sales v JOIN sellers se ON se.id = v.seller_id WHERE ${ACTIVE} AND ${col} >= ${MS} GROUP BY 1 ORDER BY 3 DESC LIMIT 5`)).rows.map(r => ({ n: r.n, c: num(r.c), s: num(r.s) }));
  // Qarzlar
  const debt = await one('SELECT coalesce(sum(debt_uzs),0) AS s, count(*) FILTER (WHERE debt_uzs > 0) AS c FROM customers');
  s.debt = { total: num(debt.s), count: num(debt.c),
    top: (await q('SELECT name AS n, debt_uzs AS d FROM customers WHERE debt_uzs > 0 ORDER BY debt_uzs DESC LIMIT 5')).rows.map(r => ({ n: r.n, d: num(r.d) })) };
  s.dealer_debt = num((await one(`SELECT
      coalesce((SELECT sum(coalesce((SELECT sum(i.qty * i.unit_price_uzs) FROM material_receipt_items i WHERE i.receipt_id = r.id), 0)) FROM material_receipts r WHERE r.status = 'priced'), 0)
      - coalesce((SELECT sum(amount_uzs) FROM dealer_payments), 0) AS s`)).s);
  s.idle_customers = num((await one(`SELECT count(*) AS c FROM customers c WHERE (SELECT max(created_at) FROM sales WHERE customer_id = c.id AND is_cancelled = false) < now() - interval '7 days'`)).c);
  // Moliya (shu oy)
  const mats = num((await one(`SELECT coalesce(sum(coalesce((SELECT sum(i.qty * i.unit_price_uzs) FROM material_receipt_items i WHERE i.receipt_id = r.id), 0)),0) AS s
      FROM material_receipts r WHERE r.status = 'priced' AND (r.created_at AT TIME ZONE '${TZ}') >= ${MS}`)).s);
  const sal = num((await one(`SELECT coalesce(sum(amount_uzs),0) AS s FROM employee_tx WHERE type = 'oylik' AND (created_at AT TIME ZONE '${TZ}') >= ${MS}`)).s);
  const oth = num((await one(`SELECT coalesce(sum(amount_uzs),0) AS s FROM expenses WHERE spent_on >= ${MS}::date`)).s);
  const exp = mats + sal + oth;
  s.finance = { income: s.month.sum, expense: exp, materials: mats, salary: sal, other: oth, profit: s.month.sum - exp };
  s.other_expenses = (await q(`SELECT category AS k, sum(amount_uzs) AS s FROM expenses WHERE spent_on >= ${MS}::date GROUP BY 1 ORDER BY 2 DESC`)).rows.map(r => ({ k: r.k, s: num(r.s) }));
  s.overhead_pct = (await overheadRate()).pct;
  // Leadlar
  const ld = await one(`SELECT count(*) AS c, count(*) FILTER (WHERE stage = 'won') AS won, count(*) FILTER (WHERE stage = 'lost') AS lost FROM leads WHERE is_deleted = false AND (created_at AT TIME ZONE '${TZ}') >= ${MS}`);
  s.leads = { count: num(ld.c), won: num(ld.won), lost: num(ld.lost),
    sources: (await q(`SELECT source AS k, count(*) AS c, count(*) FILTER (WHERE stage = 'won') AS w FROM leads WHERE is_deleted = false AND (created_at AT TIME ZONE '${TZ}') >= ${MS} GROUP BY 1 ORDER BY 2 DESC`)).rows.map(r => ({ k: r.k, c: num(r.c), w: num(r.w) })) };
  // Ombor
  s.low_products = (await q(`SELECT * FROM (SELECT p.name AS n,
      coalesce((SELECT sum(b.qty) FROM production_batches b WHERE b.product_id = p.id), 0) - coalesce((SELECT sum(si.qty) FROM sale_items si JOIN sales v ON v.id = si.sale_id WHERE si.product_id = p.id AND v.is_cancelled = false), 0) AS st
      FROM products p WHERE p.is_deleted = false AND EXISTS (SELECT 1 FROM product_materials pm WHERE pm.product_id = p.id)) t WHERE st <= 5 ORDER BY st LIMIT 6`)).rows.map(r => ({ n: r.n, st: num(r.st) }));
  s.low_materials = (await q(`SELECT * FROM (SELECT m.name AS n, m.unit AS u,
      coalesce((SELECT sum(i.qty) FROM material_receipt_items i WHERE i.material_id = m.id), 0) - coalesce((SELECT sum(x.qty) FROM material_usage x WHERE x.material_id = m.id), 0) AS st
      FROM materials m WHERE m.is_deleted = false) t WHERE st <= 5 ORDER BY st LIMIT 6`)).rows.map(r => ({ n: r.n, u: r.u, st: num(r.st) }));
  // Xodimlar
  const emp = await one(`SELECT (SELECT count(*) FROM sellers WHERE is_system = false AND is_active = true) AS total,
      (SELECT count(DISTINCT seller_id) FROM attendance WHERE work_date = ${NOW}::date) AS present`);
  s.staff = { total: num(emp.total), present: num(emp.present) };
  s.pending_pricing = num((await one(`SELECT count(*) AS c FROM material_receipts WHERE status = 'pricing'`)).c);
  return s;
}

/* ===== Dasturning o'z tahlilchisi (kalitsiz ishlaydi) ===== */
const L = (...a) => a.filter(Boolean).join('\n');

function repSales(s) {
  const dp = pct(s.today.sum, s.yesterday.sum), mp = pct(s.month.sum, s.month.prev_same_period);
  return L('📈 **Sotuv hisoboti**',
    `• Bugun: ${s.today.count} ta savdo, ${fm(s.today.sum)} so'm${trend(dp)} — kecha ${fm(s.yesterday.sum)}`,
    `• Shu oy: ${s.month.count} ta savdo, ${fm(s.month.sum)} so'm${trend(mp)} — o'tgan oyning shu davriga nisbatan`,
    s.by_method.length ? '• To\'lov usullari: ' + s.by_method.map(m => `${{ naqd: 'naqd', karta: 'karta', nasiya: 'nasiya' }[m.k] || m.k} ${short(m.s)}`).join(', ') : '',
    s.top_products.length ? '• Eng ko\'p sotilgan: ' + s.top_products.slice(0, 3).map(p => `${p.n} (${short(p.s)})`).join(', ') : '',
    s.sellers.length ? '• Sotuvchilar: ' + s.sellers.slice(0, 3).map(p => `${p.n} — ${p.c} ta, ${short(p.s)}`).join('; ') : '');
}
function repProfit(s) {
  const f = s.finance, mg = f.income > 0 ? Math.round(f.profit / f.income * 1000) / 10 : 0;
  return L('💰 **Foyda va moliya (shu oy)**',
    `• Kirim: ${fm(f.income)} so'm`,
    `• Chiqim: ${fm(f.expense)} so'm (xomashyo ${short(f.materials)}, oylik ${short(f.salary)}, boshqa ${short(f.other)})`,
    `• Sof foyda: **${fm(f.profit)} so'm**${f.income > 0 ? ' — rentabellik ' + mg + '%' : ''}`,
    f.profit < 0 ? '⚠ Chiqim kirimdan oshib ketgan — xomashyo xaridi va oyliklarni ko\'rib chiqing.' : '',
    s.overhead_pct ? `• Umumiy chiqimlar mahsulot tannarxiga +${String(s.overhead_pct).replace('.', ',')}% qo'shilmoqda` : '');
}
function repExpense(s) {
  const f = s.finance;
  return L('🧾 **Chiqimlar (shu oy)**', `• Jami: ${fm(f.expense)} so'm`,
    `• Xomashyo xaridi: ${fm(f.materials)}`, `• Xodim oyliklari: ${fm(f.salary)}`, `• Boshqa chiqimlar: ${fm(f.other)}`,
    s.other_expenses.length ? '• Boshqa chiqimlar turlari: ' + s.other_expenses.map(e => `${e.k} ${short(e.s)}`).join(', ') : '');
}
function repDebt(s) {
  return L('📝 **Qarzlar**', `• Xaridorlar qarzi: **${fm(s.debt.total)} so'm** (${s.debt.count} ta qarzdor)`,
    s.debt.top.length ? '• Eng katta qarzdorlar: ' + s.debt.top.slice(0, 4).map(d => `${d.n} — ${short(d.d)}`).join('; ') : '',
    `• Dilerlarga qarzimiz: ${fm(Math.max(s.dealer_debt, 0))} so'm`,
    s.debt.total > s.month.sum * 0.3 && s.month.sum > 0 ? '⚠ Qarz oylik savdoning 30% idan ko\'p — undirishga e\'tibor bering.' : '');
}
function repProducts(s) {
  return L('📦 **Mahsulotlar (shu oy)**',
    s.top_products.length ? s.top_products.map((p, i) => `${i + 1}. ${p.n} — ${fm(p.qty)} dona, ${fm(p.s)} so'm`).join('\n') : '• Hali savdo yo\'q',
    s.low_products.length ? '⚠ Tayyor mahsulot kam qolgan: ' + s.low_products.map(p => `${p.n} (${p.st})`).join(', ') : '');
}
function repCustomers(s) {
  return L('👥 **Xaridorlar**',
    s.top_customers.length ? '• Shu oy eng faol: ' + s.top_customers.map(c => `${c.n} — ${short(c.s)}`).join('; ') : '',
    `• 7 kundan beri xarid qilmaganlar: **${s.idle_customers} ta** — ularga qo'ng'iroq qilib eslatish tavsiya etiladi`);
}
function repLeads(s) {
  const l = s.leads, cv = l.count ? Math.round(l.won / l.count * 1000) / 10 : 0;
  return L('🎯 **Leadlar (shu oy)**', `• Kelgan: ${l.count} ta, zakaz: ${l.won}, otkaz: ${l.lost} — konversiya ${cv}%`,
    l.sources.length ? '• Manbalar: ' + l.sources.map(x => `${x.k} ${x.c} ta (${x.w} zakaz)`).join(', ') : '',
    l.sources[0] ? `• Eng ko'p lead: **${l.sources[0].k}**` : '');
}
function repStaff(s) {
  return L('🧑‍🏭 **Xodimlar**', `• Bugun ishda: ${s.staff.present} / ${s.staff.total}`, `• Shu oy hisoblangan oyliklar: ${fm(s.finance.salary)} so'm`,
    s.staff.total > 0 && s.staff.present === 0 ? '⚠ Bugun hali hech kim davomat belgilamagan.' : '');
}
function repStock(s) {
  return L('🏭 **Ombor**',
    s.low_materials.length ? '• Xomashyo kam: ' + s.low_materials.map(m => `${m.n} (${+m.st.toFixed(2)} ${m.u})`).join(', ') : '• Xomashyo yetarli',
    s.low_products.length ? '• Tayyor mahsulot kam: ' + s.low_products.map(p => `${p.n} (${p.st})`).join(', ') : '• Tayyor mahsulot yetarli',
    s.pending_pricing ? `⚠ ${s.pending_pricing} ta kirimga narx kiritilmagan` : '');
}

function brief(s) {
  const dp = pct(s.today.sum, s.yesterday.sum), mp = pct(s.month.sum, s.month.prev_same_period);
  const items = [];
  items.push(`📈 Bugun ${s.today.count} ta savdo — ${short(s.today.sum)} so'm${trend(dp)}. Shu oy jami ${short(s.month.sum)}${trend(mp)}.`);
  items.push(`💰 Shu oy sof foyda: ${short(s.finance.profit)} so'm (kirim ${short(s.finance.income)}, chiqim ${short(s.finance.expense)}).`);
  if (s.top_products[0]) items.push(`🏆 Oyning yetakchi mahsuloti: ${s.top_products[0].n} (${short(s.top_products[0].s)}).`);
  if (s.leads.count) items.push(`🎯 Leadlar: ${s.leads.count} ta kelgan, konversiya ${Math.round(s.leads.won / s.leads.count * 1000) / 10}%${s.leads.sources[0] ? ' · eng ko\'p: ' + s.leads.sources[0].k : ''}.`);
  const warn = [];
  if (s.debt.total > 0) warn.push(`xaridorlar qarzi ${short(s.debt.total)} so'm`);
  if (s.idle_customers) warn.push(`${s.idle_customers} ta xaridor 7+ kun xarid qilmagan`);
  if (s.low_materials.length) warn.push(`xomashyo kam: ${s.low_materials.slice(0, 3).map(m => m.n).join(', ')}`);
  if (s.low_products.length) warn.push(`mahsulot kam: ${s.low_products.slice(0, 3).map(m => m.n).join(', ')}`);
  if (s.pending_pricing) warn.push(`${s.pending_pricing} ta kirimga narx kerak`);
  if (s.finance.profit < 0) warn.push('chiqim kirimdan oshgan');
  if (warn.length) items.push('⚠ E\'tibor: ' + warn.join('; ') + '.');
  return items;
}

function localAnswer(question, s) {
  const t = String(question || '').toLowerCase();
  const has = (...w) => w.some(x => t.includes(x));
  const parts = [];
  if (has('foyda', 'daromad', 'rentab', 'moliy', 'pul')) parts.push(repProfit(s));
  if (has('chiqim', 'xarajat', 'harajat', 'rasxod')) parts.push(repExpense(s));
  if (has('qarz', 'nasiya', 'qarzdor')) parts.push(repDebt(s));
  if (has('lead', 'manba', 'instagram', 'telegram', 'reklama', 'voronka')) parts.push(repLeads(s));
  if (has('xodim', 'davomat', 'oylik', 'ishchi', 'sotuvchi')) parts.push(repStaff(s));
  if (has('ombor', 'xomashyo', 'qoldiq', 'tugab', 'kam')) parts.push(repStock(s));
  if (has('mahsulot', 'tovar', 'eng ko\'p', 'top')) parts.push(repProducts(s));
  if (has('mijoz', 'xaridor', 'klient')) parts.push(repCustomers(s));
  if (has('sotuv', 'savdo', 'tushum', 'kirim', 'bugun', 'oy ')) parts.push(repSales(s));
  if (!parts.length) {
    return L('Quyida dasturdagi hozirgi holat xulosasi:', '', ...brief(s), '',
      'Aniqroq so\'rang, masalan: «shu oy foyda qancha?», «kim eng ko\'p qarz?», «qaysi mahsulot yaxshi sotilyapti?», «leadlar qayerdan ko\'p kelyapti?», «ombor holati».');
  }
  return parts.join('\n\n');
}

/* ===== Claude (ixtiyoriy) ===== */
async function claudeAnswer(question, s) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const sys = 'Siz Savdo CRM (ishlab chiqarish va savdo) dasturining tahlilchisisiz. Faqat berilgan JSON ma\'lumotlarga tayanib, o\'zbek tilida (lotin), qisqa va aniq javob bering. ' +
    'Raqamlarni so\'mda, mingliklar bo\'sh joy bilan yozing. Kerak bo\'lsa 2-4 ta amaliy tavsiya bering. Ma\'lumotda yo\'q narsani to\'qimang. Markdown jadval ishlatmang; ro\'yxat uchun "• " belgisi, qalin uchun **matn**.';
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: process.env.AI_MODEL || 'claude-sonnet-5-5', max_tokens: 900, system: sys,
      messages: [{ role: 'user', content: 'Ma\'lumotlar (JSON):\n' + JSON.stringify(s) + '\n\nSavol: ' + question }] }),
    signal: AbortSignal.timeout(40000)
  });
  const d = await r.json();
  if (!r.ok) throw new Error((d.error && d.error.message) || 'AI xatosi');
  return (d.content || []).map(c => c.text || '').join('').trim() || null;
}

router.get('/ai/brief', adminOnly, async (req, res, next) => {
  try { res.json({ items: brief(await snapshot()), ai: !!process.env.ANTHROPIC_API_KEY }); } catch (e) { next(e); }
});

router.post('/ai/ask', adminOnly, async (req, res, next) => {
  try {
    const question = String(req.body.question || '').trim().slice(0, 500);
    if (!question) throw new Error('Savolni yozing');
    const s = await snapshot();
    let text = null, ai = false;
    try { text = await claudeAnswer(question, s); ai = !!text; } catch (e) { console.error('AI:', e.message); }
    if (!text) text = localAnswer(question, s);
    res.json({ text, ai });
  } catch (e) { next(e); }
});

module.exports = router;
