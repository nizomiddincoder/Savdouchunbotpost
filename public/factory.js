/* ==========================================================
   Ishlab chiqarish moduli (xomashyo, dilerlar, kirim, mahsulot yaratish,
   davomat, moliya) + omborchi / mijoz / diler sahifalari.
   app.js dan OLDIN yuklanadi; app.js global funksiyalari chaqiruv paytida ishlatiladi.
   ========================================================== */
'use strict';
const FTABS = {};
const UNITS = ['kg', 'gramm', 'dona', 'litr', 'ml', 'metr', 'qop', 'quti'];
const PROD_UNITS = ['dona', 'kg', 'gramm', 'litr', 'ml', 'metr', 'qop', 'quti', 'paket', 'juft'];
const fq = n => String(Math.round(Number(n) * 1000) / 1000).replace('.', ',');
const fnum = v => { const n = parseFloat(String(v).replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : 0; };
const monthNow = () => new Date().toLocaleDateString('sv-SE').slice(0, 7);
const MONTHS_UZ = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];

/* Xodimlar bo'limi: xodimlar + davomat/oylik + omborchilar bir joyda */
let F_HUB = 'emp';
async function fStaffHub(el) {
  el.innerHTML = '<div class="seg" id="hubSeg" style="margin-bottom:14px">' +
    [['emp', 'Xodimlar'], ['att', 'Davomat va oylik'], ['wh', 'Omborchilar']].map(s => '<button data-h="' + s[0] + '" class="' + (F_HUB === s[0] ? 'on' : '') + '">' + s[1] + '</button>').join('') +
    '</div><div id="hubBody"></div>';
  hubSeg.onclick = e => { const b = e.target.closest('[data-h]'); if (b) { F_HUB = b.dataset.h; renderTab('sellers'); } };
  const body = hubBody;
  if (F_HUB === 'att') await FTABS.attendance(body);
  else if (F_HUB === 'wh') await FTABS.staff(body);
  else await renderSellersTab(body);
}

function fInit() {
  // Yangi bo'limlarni yon menyuga joylaymiz
  const at = k => ADMIN_TABS.findIndex(t => t[0] === k);
  ADMIN_TABS.splice(at('products') + 1, 0,
    ['warehouse', 'Ombor', 'database', '#0EA5E9'],
    ['materials', 'Xomashyo', 'database', '#14B8A6'],
    ['dealers', 'Dilerlar', 'store', '#6366F1'],
    ['expenses', 'Chiqimlar', 'wallet', '#F97316']);
}

const fCopy = async (text, msg) => {
  try { await navigator.clipboard.writeText(text); toast(msg || 'Nusxalandi', true); }
  catch (e) { window.prompt('Nusxalang:', text); }
};
const opt = (v, t, sel) => '<option value="' + esc(v) + '"' + (String(v) === String(sel) ? ' selected' : '') + '>' + esc(t) + '</option>';
const statusBadge = s => s === 'pricing'
  ? '<span class="badge b-warn">Narx kutilmoqda</span>' : '<span class="badge b-ok">Narxlangan</span>';
const noBot = '<div class="muted sm">Bot ulanmagan: <code>.env</code> ga <code>BOT_TOKEN</code> (yoki <code>BOT_USERNAME</code>) yozing — havola shundan keyin chiqadi.</div>';

/* ---------- Umumiy: pul kiritish oynasi ---------- */
function fPrompt(title, fields, okText) {
  return new Promise(resolve => {
    openModal('<h3>' + esc(title) + '</h3>' +
      fields.map((f, i) => '<label class="auth-lbl" style="margin-top:10px">' + esc(f.label) +
        (f.type === 'select'
          ? '<select class="inp" id="fp' + i + '">' + f.options.map(o => opt(o[0], o[1], f.value)).join('') + '</select>'
          : '<input class="inp" id="fp' + i + '" type="' + (f.type || 'text') + '"' + (f.num ? ' inputmode="decimal"' : '') +
            ' placeholder="' + esc(f.placeholder || '') + '" value="' + esc(f.value == null ? '' : f.value) + '" autocomplete="off">') +
        '</label>').join('') +
      '<div class="modal-btns"><button class="btn ghost" id="fpNo">Bekor qilish</button><button class="btn" id="fpYes">' + esc(okText || 'Saqlash') + '</button></div>');
    const first = $('fp0'); if (first) first.focus();
    $('fpNo').onclick = () => { closeModal(); resolve(null); };
    const go = () => { const v = fields.map((f, i) => $('fp' + i).value.trim()); closeModal(); resolve(v); };
    $('fpYes').onclick = go;
    fields.forEach((f, i) => { if (f.type !== 'select') $('fp' + i).onkeydown = e => { if (e.key === 'Enter') go(); }; });
  });
}

/* ==========================================================
   MOLIYA: Boshqaruv oynasiga umumiy kirim / chiqim / sof foyda
   ========================================================== */
let F_PERIOD = 'month';
async function fDashExtra(el) {
  const holder = document.createElement('div');
  holder.id = 'finBlock';
  const head = el.firstElementChild;
  if (head && head.nextSibling) el.insertBefore(holder, head.nextSibling); else el.appendChild(holder);
  const draw = async () => {
    let d;
    try { d = await api('/finance/summary?period=' + F_PERIOD); } catch (e) { holder.innerHTML = ''; return; }
    const lbl = { today: 'Bugun', month: 'Shu oy', all: 'Hammasi' };
    const profitColor = d.profit >= 0 ? 'var(--success-strong)' : 'var(--danger-strong)';
    holder.innerHTML =
      '<div class="panel" style="margin-bottom:14px">' +
      '<div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('wallet') + '</span><div><div class="p-title">Moliyaviy natija</div>' +
      '<div class="p-sub">Kirim — sotuvlar; chiqim — xomashyo + xodim oyligi + boshqa chiqimlar</div></div></div>' +
      '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="btn sm" id="finAddExp">' + icon('plus', 's') + "Chiqim qo'shish</button>" +
      '<div class="seg" id="finSeg">' + Object.keys(lbl).map(k => '<button data-p="' + k + '" class="' + (k === F_PERIOD ? 'on' : '') + '">' + lbl[k] + '</button>').join('') + '</div></div></div>' +
      '<div class="stat-cards" style="margin-top:6px">' +
      '<div class="scard fin-card" data-kind="income" tabindex="0" role="button" aria-label="Kirim tafsilotlari"><div class="sc-l">Umumiy kirim <span class="fin-more">Batafsil ›</span></div><div class="sc-v num" style="color:var(--success-strong)">' + fmt(d.income) + '</div><div class="sc-s">so\'m · ' + d.sales_count + ' ta savdo</div></div>' +
      '<div class="scard fin-card" data-kind="expense" tabindex="0" role="button" aria-label="Chiqim tafsilotlari"><div class="sc-l">Umumiy chiqim <span class="fin-more">Batafsil ›</span></div><div class="sc-v num" style="color:var(--danger-strong)">' + fmt(d.expense) + '</div><div class="sc-s">so\'m · xomashyo ' + fmtShort(d.expense_materials) + ' + oylik ' + fmtShort(d.expense_salary) + ' + boshqa ' + fmtShort(d.expense_other) + '</div></div>' +
      '<div class="scard fin-card" data-kind="profit" tabindex="0" role="button" aria-label="Foyda tafsilotlari"><div class="sc-l">Sof foyda <span class="fin-more">Batafsil ›</span></div><div class="sc-v num" style="color:' + profitColor + '">' + fmt(d.profit) + '</div><div class="sc-s">so\'m</div></div>' +
      '</div>' +
      '<div class="muted sm" style="margin-top:10px;display:flex;gap:18px;flex-wrap:wrap">' +
      '<span>Xaridorlar qarzi: <b>' + money(d.customers_debt) + '</b></span>' +
      '<span>Dilerlarga qarz: <b>' + money(d.dealers_debt) + '</b></span>' +
      (d.pending_pricing ? '<a href="#" id="finPend" style="color:var(--warning-strong);font-weight:700">⚠ ' + d.pending_pricing + ' ta kirimga narx kiriting →</a>' : '') +
      '</div></div>';
    $('finAddExp').onclick = async () => { if (await fExpAdd()) draw(); };
    $('finSeg').onclick = e => { const b = e.target.closest('[data-p]'); if (b) { F_PERIOD = b.dataset.p; draw(); } };
    holder.querySelectorAll('.fin-card').forEach(c => {
      c.onclick = () => fFinDetail(c.dataset.kind, d);
      c.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); c.click(); } };
    });
    const pe = $('finPend'); if (pe) pe.onclick = ev => { ev.preventDefault(); F_MAT_SUB = 'receipts'; goTab('materials'); };
  };
  await draw();
}

/* Karta bosilganda: kirim / chiqim / foyda tafsiloti — har bo'lim alohida blok, jami summasi bilan */
async function fFinDetail(kind, sum) {
  let d;
  try { d = await api('/finance/details?period=' + F_PERIOD); } catch (e) { return toast(e.message); }
  const lbl = { today: 'Bugun', month: 'Shu oy', all: 'Hammasi' }[F_PERIOD];
  const row = (l, r, sub) => '<div class="li-row"><div>' + l + (sub ? '<div class="sub muted">' + sub + '</div>' : '') + '</div>' + r + '</div>';
  // Alohida bo'lim bloki: sarlavha + soni + jami summa
  const block = (title, count, total, color, inner) =>
    '<div style="border:1px solid var(--border);border-radius:14px;margin-top:14px;overflow:hidden">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px 16px;background:var(--bg-secondary);border-bottom:1px solid var(--border)">' +
    '<div><div style="font-weight:700">' + title + '</div><div class="sub muted">' + count + '</div></div>' +
    '<div class="num" style="font-size:18px;font-weight:800;color:' + color + '">' + fmt(total) + ' <span class="sm muted" style="font-weight:500">so\'m</span></div></div>' +
    '<div style="padding:2px 16px 6px">' + inner + '</div></div>';
  const ok = 'var(--success-strong)', bad = 'var(--danger-strong)';
  let title, body;
  if (kind === 'income') {
    title = 'Umumiy kirim';
    body = '<div class="stat-cards"><div class="scard"><div class="sc-l">Jami kirim</div><div class="sc-v num" style="color:' + ok + '">' + fmt(d.income) + '</div><div class="sc-s">so\'m · ' + sum.sales_count + ' ta savdo</div></div>' +
      d.by_method.map(m => '<div class="scard"><div class="sc-l">' + (PAY_UZ[m.k] || m.k) + '</div><div class="sc-v num">' + fmt(m.s) + '</div><div class="sc-s">' + m.c + ' ta savdo</div></div>').join('') + '</div>' +
      block('Savdolar' + (d.sales.length >= 200 ? ' (oxirgi 200 ta)' : ''), d.sales.length + ' ta chek', d.income, ok,
        d.sales.map(s => row('<b>#' + String(s.id).padStart(6, '0') + '</b> · ' + esc(s.customer), '<b class="num">' + fmt(s.total) + '</b>', s.t + ' · ' + esc(s.seller) + ' · ' + (PAY_UZ[s.method] || s.method))).join('') || '<div class="empty">Savdo yo\'q</div>');
  } else if (kind === 'expense') {
    title = 'Umumiy chiqim';
    body = '<div class="stat-cards"><div class="scard"><div class="sc-l">Jami chiqim</div><div class="sc-v num" style="color:' + bad + '">' + fmt(sum.expense) + '</div><div class="sc-s">so\'m</div></div>' +
      '<div class="scard"><div class="sc-l">Xomashyo</div><div class="sc-v num">' + fmt(sum.expense_materials) + '</div><div class="sc-s">' + d.receipts.length + ' ta kirim</div></div>' +
      '<div class="scard"><div class="sc-l">Xodim oyliklari</div><div class="sc-v num">' + fmt(sum.expense_salary) + '</div><div class="sc-s">' + d.salaries.length + ' ta yozuv</div></div>' +
      '<div class="scard"><div class="sc-l">Boshqa chiqimlar</div><div class="sc-v num">' + fmt(sum.expense_other) + '</div><div class="sc-s">' + d.others.length + ' ta yozuv</div></div></div>' +
      block('Xomashyo kirimlari', d.receipts.length + ' ta kirim', sum.expense_materials, bad,
        d.receipts.map(r => row('<b>#' + r.id + '</b> · ' + esc(r.dealer), '<b class="num">' + fmt(r.total) + '</b>',
          r.t + ' · ' + r.items.map(i => esc(i.name) + ' ' + fq(i.qty) + ' ' + esc(i.unit) + ' × ' + fmt(i.unit_price)).join(', '))).join('') || '<div class="empty">Kirim yo\'q</div>') +
      block('Xodim oyliklari', d.salaries.length + ' ta yozuv', sum.expense_salary, bad,
        d.salaries.map(s => row('<b>' + esc(s.name) + '</b>', '<b class="num">' + fmt(s.amount) + '</b>', s.t + (s.note ? ' · ' + esc(s.note) : ''))).join('') || '<div class="empty">Oylik yozilmagan</div>') +
      block('Boshqa chiqimlar', d.others.length + ' ta yozuv', sum.expense_other, bad,
        d.others.map(s => row('<b>' + esc(s.category) + '</b>', '<b class="num">' + fmt(s.amount) + '</b>', s.t + (s.note ? ' · ' + esc(s.note) : ''))).join('') || '<div class="empty">Chiqim yozilmagan</div>');
  } else {
    title = 'Sof foyda';
    const pc = sum.profit >= 0 ? ok : bad;
    const gross = d.products.reduce((a, p) => a + (p.gross || 0), 0);
    body = block('Hisob-kitob', 'kirim − chiqim', sum.profit, pc,
      row('Umumiy kirim (savdolar)', '<b class="num" style="color:' + ok + '">+ ' + fmt(sum.income) + '</b>', sum.sales_count + ' ta savdo') +
      row('Xomashyo kirimlari', '<b class="num" style="color:' + bad + '">− ' + fmt(sum.expense_materials) + '</b>', d.receipts.length + ' ta kirim') +
      row('Xodimlarga hisoblangan oylik', '<b class="num" style="color:' + bad + '">− ' + fmt(sum.expense_salary) + '</b>', d.salaries.length + ' ta yozuv') +
      row('Boshqa chiqimlar (ijara, elektr...)', '<b class="num" style="color:' + bad + '">− ' + fmt(sum.expense_other) + '</b>', d.others.length + ' ta yozuv') +
      row('<b>Sof foyda</b>', '<b class="num" style="color:' + pc + '">' + fmt(sum.profit) + ' so\'m</b>', sum.income > 0 ? 'Rentabellik: ' + Math.round(sum.profit / sum.income * 1000) / 10 + '%' : '')) +
      block('Mahsulotlar bo\'yicha foyda', d.products.length + ' ta mahsulot · sotuv − to\'liq tannarx (xomashyo + chiqim ulushi)', gross, gross >= 0 ? ok : bad,
        '<table class="table"><thead><tr><th>Mahsulot</th><th class="r">Sotildi</th><th class="r">Tushum</th><th class="r">Tannarx</th><th class="r">Foyda</th></tr></thead><tbody>' +
        (d.products.map(p => '<tr><td><b>' + esc(p.name) + '</b></td><td class="r num">' + fq(p.qty) + '</td><td class="r num">' + fmt(p.revenue) + '</td>' +
          '<td class="r num">' + (p.cost == null ? '<span class="muted">retsept yo\'q</span>' : fmt(p.cost)) + '</td>' +
          '<td class="r num">' + (p.gross == null ? '—' : '<b style="color:' + (p.gross >= 0 ? ok : bad) + '">' + fmt(p.gross) + '</b>') + '</td></tr>').join('')
          || '<tr><td colspan="5"><div class="empty">Savdo yo\'q</div></td></tr>') + '</tbody></table>' +
        '<div class="muted sm" style="margin:8px 0">Mahsulot foydasi xomashyo va umumiy chiqim ulushini hisobga oladi, lekin xodim oyligisiz.</div>');
  }
  openModal('<h3>' + esc(title) + ' <span class="muted sm">· ' + lbl + '</span></h3>' + body +
    '<div class="modal-btns"><button class="btn ghost" id="finClose">Yopish</button></div>', true);
  $('finClose').onclick = closeModal;
}

/* ==========================================================
   CHIQIMLAR: umumiy chiqimlar + tannarxga taqsimlash (B usuli)
   ========================================================== */
const EXP_CATS = ['Ijara', 'Elektr', 'Gaz', 'Suv', 'Transport', "Ta'mirlash", 'Reklama', 'Soliq', 'Boshqa'];
let F_EXP_MONTH = '';

// Chiqim qo'shish oynasi (Boshqaruv va Chiqimlar bo'limidan chaqiriladi). Saqlansa true qaytaradi
async function fExpAdd() {
  const v = await fPrompt("Chiqim qo'shish", [
    { label: 'Turi', type: 'select', options: EXP_CATS.map(c => [c, c]), value: 'Ijara' },
    { label: "Summa (so'm)", num: true, placeholder: 'masalan: 1500000' },
    { label: 'Sana', type: 'date', value: todayStr() },
    { label: 'Izoh (ixtiyoriy)', placeholder: 'masalan: dekabr oyi ijarasi' },
    { label: "Tannarxga qo'shilsinmi?", type: 'select', options: [['1', "Ha — mahsulot tannarxiga taqsimlansin"], ['0', "Yo'q — faqat umumiy chiqim"]], value: '1' }
  ], 'Saqlash');
  if (!v) return false;
  try {
    await api('/expenses', { method: 'POST', body: { category: v[0], amount: fnum(v[1]), date: v[2], note: v[3], in_cost: v[4] === '1' } });
    toast("Chiqim qo'shildi", true); return true;
  } catch (e) { toast(e.message); return false; }
}

FTABS.expenses = async function (el) {
  const d = await api('/expenses' + (F_EXP_MONTH ? '?month=' + F_EXP_MONTH : ''));
  F_EXP_MONTH = d.month;
  const r = d.rate;
  const pctTxt = r.pct ? '+' + String(r.pct).replace('.', ',') + '%' : '0%';
  el.innerHTML = pageHead('Chiqimlar', "Ijara, elektr, transport va boshqa umumiy chiqimlar mahsulot tannarxiga xomashyo qiymatiga mutanosib taqsimlanadi",
    '<button class="btn" id="exAdd">' + icon('plus', 's') + "Chiqim qo'shish</button>") +
    '<div class="panel" style="margin-bottom:14px"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('wallet') + '</span><div>' +
    '<div class="p-title">Tannarxga taqsimlash</div>' +
    '<div class="p-sub">Hozirgi qo\'shimcha: har bir mahsulot xomashyo tannarxiga <b>' + pctTxt + '</b> qo\'shiladi</div></div></div></div>' +
    '<div class="muted sm" style="margin:2px 0 10px">Dastur yangi ishga tushganda hisob 0 dan boshlanmasin deb, <b>o\'tgan oy taxmini</b>ni kiriting. ' +
    'Oy o\'tgan sari haqiqiy chiqim va ishlab chiqarish taxmin o\'rnini egallaydi (hozir taxmin vazni: ' + Math.round(r.weight * 100) + '%).</div>' +
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;align-items:end">' +
    '<label class="auth-lbl">O\'tgan oydagi umumiy chiqim (so\'m)<input class="inp" id="exBO" inputmode="numeric" value="' + (r.base_overhead || '') + '" placeholder="masalan: 10000000"></label>' +
    '<label class="auth-lbl">O\'tgan oy ishlab chiqarilgan mahsulotning xomashyo qiymati (so\'m)<input class="inp" id="exBV" inputmode="numeric" value="' + (r.base_prod_value || '') + '" placeholder="masalan: 50000000"></label>' +
    '<button class="btn" id="exBS">Saqlash</button></div>' +
    '<div class="muted sm" style="margin-top:10px">Misol: chiqim 10 mln, ishlab chiqarilgan xomashyo 50 mln bo\'lsa, har bir mahsulotga xomashyo tannarxining 20% i qo\'shiladi. ' +
    'Bu oy: chiqim ' + money(r.actual_overhead) + ', ishlab chiqarilgan xomashyo ' + money(r.actual_prod_value) + '.</div></div>' +
    '<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:12px"><input class="inp" type="month" id="exMonth" value="' + d.month + '" style="max-width:190px">' +
    '<span class="muted sm">Jami: <b>' + money(d.total) + '</b> · tannarxga kiradi: <b>' + money(d.in_cost_total) + '</b></span></div>' +
    (d.by_category.length ? '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">' +
      d.by_category.map(c => '<span class="badge b-info nodot">' + esc(c.k) + ': <b>' + fmt(c.v) + '</b></span>').join('') + '</div>' : '') +
    (d.prod_costs && d.prod_costs.length ? '<div class="panel" style="margin-bottom:14px"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('sparkle') + '</span><div>' +
      '<div class="p-title">Ishlab chiqarish xarajatlari</div><div class="p-sub">Mahsulot yaratishda belgilangan xarajatlar (elektr, transport...) — tayyorlangan partiyalar bo\'yicha, tannarxga allaqachon kiritilgan</div></div></div>' +
      '<b class="num">' + money(d.prod_total) + '</b></div>' +
      d.prod_costs.map(c => '<div class="li-row"><b>' + esc(c.k) + '</b><span class="muted sm">' + c.n + ' partiya</span><b class="num">' + fmt(c.v) + '</b></div>').join('') + '</div>' : '') +
    (d.items.length ? '<div class="table-wrap"><table class="table"><thead><tr><th>Sana</th><th>Turi</th><th>Izoh</th><th class="r">Summa</th><th>Tannarxda</th><th></th></tr></thead><tbody>' +
      d.items.map(x => '<tr><td class="sm">' + esc(x.date) + '</td><td><b>' + esc(x.category) + '</b></td><td class="muted sm">' + esc(x.note) + '</td>' +
        '<td class="r num"><b>' + fmt(x.amount) + '</b></td><td>' + (x.in_cost ? '<span class="badge b-ok">Ha</span>' : '<span class="badge b-warn">Yo\'q</span>') + '</td>' +
        '<td><button class="icon-btn sm flat danger" data-xdel="' + x.id + '" aria-label="O\'chirish">' + icon('trash', 's') + '</button></td></tr>').join('') +
      '</tbody></table></div>' : '<div class="empty">' + icon('wallet') + 'Bu oy chiqim yozilmagan. «Chiqim qo\'shish» tugmasini bosing.</div>');
  $('exAdd').onclick = async () => { if (await fExpAdd()) FTABS.expenses(el); };
  $('exMonth').onchange = e => { F_EXP_MONTH = e.target.value; FTABS.expenses(el); };
  $('exBS').onclick = async () => {
    try { await api('/expenses/baseline', { method: 'PUT', body: { overhead: fnum($('exBO').value), prod_value: fnum($('exBV').value) } }); toast('Saqlandi', true); FTABS.expenses(el); }
    catch (e) { toast(e.message); }
  };
  el.querySelectorAll('[data-xdel]').forEach(b => b.onclick = async () => {
    if (!(await askModal("Chiqim o'chirilsinmi?", { okText: "O'chirish" }))) return;
    try { await api('/expenses/' + b.dataset.xdel, { method: 'DELETE' }); FTABS.expenses(el); } catch (e) { toast(e.message); }
  });
};

/* ==========================================================
   OMBOR: xomashyo + tayyor mahsulot qoldig'i bir joyda
   ========================================================== */
let F_WH_Q = '', F_WH_SUB = 'all';
FTABS.warehouse = async function (el) {
  const [m, p] = await Promise.all([api('/materials'), api('/products')]);
  const mats = m.materials;
  const prods = p.products.filter(x => x.stock !== null);   // faqat ishlab chiqariladigan (retseptli) mahsulotlar
  const LOW = 5;
  const matVal = mats.reduce((s, x) => s + (x.price_uzs == null ? 0 : x.stock * x.price_uzs), 0);
  const prodVal = prods.reduce((s, x) => s + Math.max(0, x.stock) * x.price_uzs, 0);
  const matOut = mats.filter(x => x.stock <= 0), prodOut = prods.filter(x => x.stock <= 0);
  const low = x => x.stock <= 0 ? '<span class="badge b-no nodot">Tugagan</span>' : x.stock <= LOW ? '<span class="badge b-warn nodot">Oz qolgan</span>' : '<span class="badge b-ok nodot">Yetarli</span>';
  const cards = [
    ['Xomashyo turi', mats.length, 'ta · qiymati ' + fmtShort(matVal) + ' so\'m'],
    ['Tayyor mahsulot', prods.length, 'ta tur · qiymati ' + fmtShort(prodVal) + ' so\'m'],
    ['Tugagan xomashyo', matOut.length, 'ta'],
    ['Tugagan mahsulot', prodOut.length, 'ta']
  ].map(c => '<div class="scard"><div class="sc-l">' + c[0] + '</div><div class="sc-v num">' + c[1] + '</div><div class="sc-s">' + c[2] + '</div></div>').join('');
  el.innerHTML = pageHead('Ombor', 'Xomashyo va tayyor mahsulot qoldig\'i',
    '<button class="btn ghost" id="whProdBtn" title="Tayyor mahsulotni omborga kirim qilish — retsept bo\'yicha granula (xomashyo) ombordan ayriladi">' + icon('sparkle', 's') + 'Mahsulot kirimi</button>' +
    '<button class="btn" id="whRecBtn" title="Xomashyoni omborga kirim qilish">' + icon('download', 's') + 'Xomashyo kirimi</button>') +
    '<div class="stat-cards">' + cards + '</div>' +
    '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:14px 0">' +
    '<div class="seg" id="whSeg">' + [['all', 'Hammasi'], ['mat', 'Xomashyo'], ['prod', 'Tayyor mahsulot']].map(s => '<button data-s="' + s[0] + '" class="' + (F_WH_SUB === s[0] ? 'on' : '') + '">' + s[1] + '</button>').join('') + '</div>' +
    '<input class="inp" id="whQ" placeholder="Qidirish…" value="' + esc(F_WH_Q) + '" style="max-width:240px"></div>' +
    '<div id="whBody"></div>';
  const draw = () => {
    const k = F_WH_Q.trim().toLowerCase();
    const f = a => a.filter(x => !k || x.name.toLowerCase().includes(k));
    let h = '';
    if (F_WH_SUB !== 'prod') {
      const a = f(mats);
      h += '<div class="panel" style="margin-bottom:14px"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('database') + '</span><div class="p-title">Xomashyo</div></div></div>' +
        '<div class="table-wrap"><table class="table"><thead><tr><th>Nomi</th><th class="r">Qoldiq</th><th class="r">Narxi</th><th class="r">Qiymati</th><th>Holat</th></tr></thead><tbody>' +
        (a.map(x => '<tr><td><b>' + esc(x.name) + '</b></td><td class="r num">' + fq(x.stock) + ' ' + esc(x.unit) + '</td>' +
          '<td class="r num">' + (x.price_uzs == null ? '<span class="badge b-warn nodot">kiritilmagan</span>' : fmt(x.price_uzs)) + '</td>' +
          '<td class="r num">' + (x.price_uzs == null ? '—' : fmt(x.stock * x.price_uzs)) + '</td><td>' + low(x) + '</td></tr>').join('')
          || '<tr><td colspan="5"><div class="empty">Xomashyo topilmadi</div></td></tr>') + '</tbody></table></div></div>';
    }
    if (F_WH_SUB !== 'mat') {
      const a = f(prods);
      h += '<div class="panel"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('cart') + '</span><div class="p-title">Tayyor mahsulot</div></div></div>' +
        '<div class="table-wrap"><table class="table"><thead><tr><th>Nomi</th><th class="r">Qoldiq</th><th class="r">Sotuv narxi</th><th class="r">Qiymati</th><th>Holat</th></tr></thead><tbody>' +
        (a.map(x => '<tr><td><b>' + esc(x.name) + '</b></td><td class="r num">' + fq(x.stock) + ' ' + esc(x.unit) + '</td>' +
          '<td class="r num">' + fmt(x.price_uzs) + '</td><td class="r num">' + fmt(Math.max(0, x.stock) * x.price_uzs) + '</td><td>' + low(x) + '</td></tr>').join('')
          || '<tr><td colspan="5"><div class="empty">Retseptli mahsulot yo\'q. «Mahsulot yaratish» bo\'limida retsept tuzing.</div></td></tr>') + '</tbody></table></div></div>';
    }
    $('whBody').innerHTML = h;
  };
  draw();
  $('whSeg').onclick = e => { const b = e.target.closest('[data-s]'); if (b) { F_WH_SUB = b.dataset.s; renderTab('warehouse'); } };
  $('whQ').oninput = e => { F_WH_Q = e.target.value; draw(); };
  $('whProdBtn').onclick = () => fProdForm(() => renderTab('warehouse'));
  $('whRecBtn').onclick = () => fReceiptForm({ admin: true, onDone: () => renderTab('warehouse') });
};

/* ==========================================================
   XOMASHYO + KIRIMLAR
   ========================================================== */
let F_MAT_SUB = 'stock';

FTABS.materials = async function (el) {
  const pend = await api('/pending').catch(() => ({ pricing: 0 }));
  el.innerHTML = pageHead('Xomashyo', 'Ombordagi xomashyo va dilerlardan kirimlar',
    '<button class="btn ghost" id="fNewMat">' + icon('plus', 's') + 'Xomashyo qo\'shish</button>' +
    '<button class="btn" id="fNewRec">' + icon('download', 's') + 'Kirim qilish</button>') +
    '<div class="seg" id="matSeg" style="margin-bottom:14px">' +
    '<button data-s="stock" class="' + (F_MAT_SUB === 'stock' ? 'on' : '') + '">Xomashyolar</button>' +
    '<button data-s="receipts" class="' + (F_MAT_SUB === 'receipts' ? 'on' : '') + '">Kirimlar' + (pend.pricing ? ' <span class="badge b-warn nodot">' + pend.pricing + '</span>' : '') + '</button>' +
    '<button data-s="prod" class="' + (F_MAT_SUB === 'prod' ? 'on' : '') + '">Ishlab chiqarish</button></div>' +
    '<div id="matBody"></div>';
  $('matSeg').onclick = e => { const b = e.target.closest('[data-s]'); if (b) { F_MAT_SUB = b.dataset.s; renderTab('materials'); } };
  $('fNewMat').onclick = async () => { if (await fCreateMaterial()) renderTab('materials'); };
  $('fNewRec').onclick = () => fReceiptForm({ admin: true, onDone: () => { F_MAT_SUB = 'receipts'; renderTab('materials'); } });
  if (F_MAT_SUB === 'stock') await fMatStock($('matBody'));
  else if (F_MAT_SUB === 'prod') await fProdList($('matBody'), true);
  else await fReceiptList($('matBody'), true);
};

/* Ishlab chiqarish: mahsulot tayyorlash (xomashyo ombordan ayriladi) */
async function fProdForm(onDone) {
  let d;
  try { d = await api('/production/products'); } catch (e) { return toast(e.message); }
  if (!d.products.length) return toast('Avval «Mahsulot yaratish» bo\'limida retseptli mahsulot yarating');
  openModal('<h3>Mahsulot kirimi (tayyorlash)</h3><div class="muted sm">Tayyor mahsulot omborga kirim bo\'ladi, retsept bo\'yicha granula (xomashyo) ombordan avtomatik ayriladi.</div>' +
    '<label class="auth-lbl" style="margin-top:10px">Mahsulot<select class="inp" id="pdP">' + d.products.map(p => '<option value="' + p.id + '">' + esc(p.name) + '</option>').join('') + '</select></label>' +
    '<div id="pdBatch" style="margin-top:8px"></div>' +
    '<label class="auth-lbl" style="margin-top:10px">Necha dona / kg tayyorlandi<input class="inp" id="pdQ" inputmode="decimal" placeholder="Masalan: 20" autocomplete="off"></label>' +
    '<div id="pdNeed" style="margin:10px 0"></div>' +
    '<label class="auth-lbl" style="margin-top:10px">Izoh (ixtiyoriy)<input class="inp" id="pdN" autocomplete="off"></label>' +
    '<div class="modal-btns"><button class="btn ghost" id="pdC">Bekor qilish</button><button class="btn" id="pdS">Tayyorlandi</button></div>', true);
  const calc = () => {
    const p = d.products.find(x => x.id === +$('pdP').value);
    const n = fnum($('pdQ').value) || 0;
    $('pdNeed').innerHTML = '<div class="muted sm" style="margin-bottom:4px">Ombordan ayriladi:</div>' + p.items.map(i => {
      const need = i.qty * n, bad = need > i.stock + 1e-9;
      return '<div class="li-row"><span>' + esc(i.name) + '</span><span class="num"' + (bad ? ' style="color:var(--danger-strong);font-weight:700"' : '') + '>' +
        fq(Math.round(need * 1000) / 1000) + ' / ' + fq(i.stock) + ' ' + esc(i.unit) + (bad ? ' — yetmaydi' : '') + '</span></div>';
    }).join('');
  };
  // Standart partiya tugmalari: 1, 2, 3 partiya = N dona
  const batchBtns = () => {
    const p = d.products.find(x => x.id === +$('pdP').value);
    $('pdBatch').innerHTML = p.output_qty > 1
      ? '<div class="muted sm" style="margin-bottom:4px">Standart partiya: <b>' + fq(p.output_qty) + ' dona</b></div><div class="acts">' + [1, 2, 3, 5].map(k => '<button type="button" class="btn ghost sm" data-bt="' + k + '">' + k + ' partiya (' + fq(p.output_qty * k) + ')</button>').join('') + '</div>' : '';
  };
  $('pdBatch').onclick = e => { const b = e.target.closest('[data-bt]'); if (!b) return; const p = d.products.find(x => x.id === +$('pdP').value); $('pdQ').value = String(p.output_qty * +b.dataset.bt).replace('.', ','); calc(); };
  $('pdP').onchange = () => { batchBtns(); calc(); }; $('pdQ').oninput = calc; batchBtns(); calc();
  $('pdC').onclick = closeModal;
  $('pdS').onclick = async () => {
    try {
      await api('/production', { method: 'POST', body: { product_id: +$('pdP').value, qty: fnum($('pdQ').value), note: $('pdN').value } });
      closeModal(); toast('Mahsulot omborga kirim bo\'ldi, xomashyo ayrildi', true); onDone();
    } catch (e) { toast(e.message); }
  };
  setTimeout(() => $('pdQ').focus(), 50);
}

async function fProdList(body, admin) {
  const d = await api('/production');
  body.innerHTML = '<div style="margin-bottom:12px"><button class="btn" id="pdNew">' + icon('plus', 's') + 'Mahsulot tayyorlash</button></div>' +
    '<div class="panel"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('sparkle') + '</span><div class="p-title">Ishlab chiqarish tarixi</div></div></div>' +
    (d.batches.map(b => '<div class="li-row"><div><b>#' + b.id + ' · ' + esc(b.product) + ' × ' + fq(b.qty) + '</b>' +
      '<div class="sub muted">' + b.t + ' · ' + esc(b.by) + ' · ' + b.items.map(i => esc(i.name) + ' ' + fq(i.qty) + ' ' + esc(i.unit)).join(', ') + (b.note ? ' · ' + esc(b.note) : '') + '</div></div>' +
      '<div style="text-align:right">' + (admin ? '<b class="num">' + fmt(b.cost) + '</b> ' : '') +
      (admin ? '<button class="icon-btn sm flat danger" data-undo="' + b.id + '" title="Bekor qilish (xomashyo omborga qaytadi)">' + icon('trash', 's') + '</button>' : '') + '</div></div>').join('')
      || '<div class="empty">Hali ishlab chiqarish yozilmagan</div>') + '</div>' +
    (d.writeoffs.length ? '<div class="panel" style="margin-top:12px"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('trash') + '</span><div class="p-title">Hisobdan chiqarilgan (brak)</div></div></div>' +
      d.writeoffs.map(w => '<div class="li-row"><div><b>' + esc(w.name) + '</b><div class="sub muted">' + w.t + ' · ' + esc(w.by) + ' · ' + esc(w.note) + '</div></div><b class="num">− ' + fq(w.qty) + ' ' + esc(w.unit) + '</b></div>').join('') + '</div>' : '');
  $('pdNew').onclick = () => fProdForm(() => renderTab('materials'));
  body.onclick = async e => {
    const u = e.target.closest('[data-undo]');
    if (!u) return;
    if (await askModal('Ishlab chiqarish #' + u.dataset.undo + ' bekor qilinsinmi? Xomashyo omborga qaytadi.', { okText: 'Bekor qilish', danger: true })) {
      try { await api('/production/' + u.dataset.undo, { method: 'DELETE' }); toast('Bekor qilindi', true); renderTab('materials'); } catch (err) { toast(err.message); }
    }
  };
}

async function fWriteoff(m, onDone) {
  const v = await fPrompt(m.name + ' — hisobdan chiqarish (omborda ' + fq(m.stock) + ' ' + m.unit + ')', [
    { label: 'Miqdor (' + m.unit + ')', num: true }, { label: 'Sababi', placeholder: 'Buzildi, to\'kildi, muddati o\'tdi...' }]);
  if (!v) return;
  try { await api('/materials/' + m.id + '/writeoff', { method: 'POST', body: { qty: fnum(v[0]), note: v[1] } }); toast('Hisobdan chiqarildi', true); onDone(); }
  catch (e) { toast(e.message); }
}

async function fCreateMaterial() {
  const v = await fPrompt('Yangi xomashyo', [
    { label: 'Nomi', placeholder: 'Masalan: Un' },
    { label: 'O\'lchov birligi', type: 'select', options: UNITS.map(u => [u, u]), value: 'kg' }]);
  if (!v) return null;
  try { return (await api('/materials', { method: 'POST', body: { name: v[0], unit: v[1] } })).id; }
  catch (e) { toast(e.message); return null; }
}

async function fMatStock(body) {
  const d = await api('/materials');
  body.innerHTML = '<div class="table-wrap"><table class="table"><thead><tr><th>Xomashyo</th><th class="r">Omborda</th><th class="r">Joriy narx</th><th class="r">Qiymati</th><th></th></tr></thead><tbody>' +
    (d.materials.map(m =>
      '<tr><td><b>' + esc(m.name) + '</b></td>' +
      '<td class="r num">' + fq(m.stock) + ' ' + esc(m.unit) + '</td>' +
      '<td class="r num">' + (m.price_uzs == null ? '<span class="badge b-warn nodot">kiritilmagan</span>' : fmt(m.price_uzs) + ' <span class="muted">/ ' + esc(m.unit) + '</span>') + '</td>' +
      '<td class="r num">' + (m.price_uzs == null ? '—' : '<b>' + fmt(m.stock * m.price_uzs) + '</b>') + '</td>' +
      '<td><div class="acts"><button class="icon-btn sm flat" data-price="' + m.id + '" title="Narxni o\'zgartirish">' + icon('edit', 's') + '</button>' +
      '<button class="icon-btn sm flat" data-wo="' + m.id + '" title="Hisobdan chiqarish (brak)">' + icon('minus', 's') + '</button>' +
      '<button class="icon-btn sm flat danger" data-del="' + m.id + '" title="O\'chirish">' + icon('trash', 's') + '</button></div></td></tr>'
    ).join('') || '<tr><td colspan="5"><div class="empty">' + icon('database') + 'Xomashyo yo\'q. «Xomashyo qo\'shish» yoki «Kirim qilish» tugmasini bosing.</div></td></tr>') +
    '</tbody></table></div>';
  body.onclick = async e => {
    const p = e.target.closest('[data-price]');
    if (p) {
      const m = d.materials.find(x => x.id === +p.dataset.price);
      const v = await fPrompt(m.name + ' — joriy narx (so\'m / ' + m.unit + ')', [{ label: 'Narx', num: true, value: m.price_uzs == null ? '' : m.price_uzs }]);
      if (!v) return;
      try { await api('/materials/' + m.id, { method: 'PATCH', body: { price_uzs: fnum(v[0]) } }); toast('Saqlandi', true); renderTab('materials'); } catch (err) { toast(err.message); }
    }
    const wo = e.target.closest('[data-wo]');
    if (wo) return fWriteoff(d.materials.find(x => x.id === +wo.dataset.wo), () => renderTab('materials'));
    const dl = e.target.closest('[data-del]');
    if (dl) {
      const m = d.materials.find(x => x.id === +dl.dataset.del);
      if (await askModal('"' + m.name + '" o\'chirilsinmi?', { okText: 'O\'chirish', danger: true })) {
        try { await api('/materials/' + m.id, { method: 'DELETE' }); toast('O\'chirildi', true); renderTab('materials'); } catch (err) { toast(err.message); }
      }
    }
  };
}

function fReceiptCard(r, admin) {
  const pending = r.status === 'pricing';
  return '<div class="panel" style="margin-bottom:12px" data-rec="' + r.id + '">' +
    '<div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('download') + '</span><div><div class="p-title">Kirim #' + r.id + ' · ' + esc(r.dealer_name) + '</div>' +
    '<div class="p-sub">' + r.t + ' · kiritdi: ' + esc(r.by_name) + (r.note ? ' · ' + esc(r.note) : '') + '</div></div></div>' +
    (admin ? statusBadge(r.status) : (pending ? '<span class="badge b-warn">Narx kutilmoqda</span>' : '<span class="badge b-ok">Qabul qilindi</span>')) + '</div>' +
    '<table class="table"><thead><tr><th>Xomashyo</th><th class="r">Miqdor</th>' + (admin ? '<th class="r">Narxi (so\'m)</th><th class="r">Summa</th>' : '') + '</tr></thead><tbody>' +
    r.items.map(i => '<tr><td>' + esc(i.name) + '</td><td class="r num">' + fq(i.qty) + ' ' + esc(i.unit) + '</td>' +
      (admin ? '<td class="r"><input class="inp price-inp" style="width:130px;text-align:right" inputmode="numeric" data-item="' + i.id + '" data-qty="' + i.qty + '" value="' + (i.unit_price == null ? '' : i.unit_price) + '" placeholder="narx"></td>' +
        '<td class="r num" data-line="' + i.id + '">' + (i.total == null ? '—' : fmt(i.total)) + '</td>' : '') + '</tr>').join('') +
    '</tbody></table>' +
    (admin ? '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;gap:10px;flex-wrap:wrap">' +
      '<b>Jami: <span class="num" data-total="' + r.id + '">' + fmt(r.total || 0) + '</span> so\'m</b>' +
      '<div class="acts"><button class="btn sm" data-save="' + r.id + '">' + icon('check', 's') + (pending ? 'Narxlarni saqlash' : 'Narxni yangilash') + '</button>' +
      '<button class="icon-btn sm flat danger" data-delrec="' + r.id + '" title="Kirimni o\'chirish">' + icon('trash', 's') + '</button></div></div>' : '') +
    '</div>';
}

async function fReceiptList(body, admin, filter) {
  const d = await api('/receipts' + (filter ? '?status=' + filter : ''));
  body.innerHTML = d.receipts.length ? d.receipts.map(r => fReceiptCard(r, admin)).join('')
    : '<div class="empty">' + icon('download') + 'Hali kirim yo\'q</div>';
  if (!admin) return;
  const recalc = card => {
    let tot = 0;
    card.querySelectorAll('[data-item]').forEach(inp => {
      const line = Math.round(fnum(inp.dataset.qty) * fnum(inp.value));
      const c = card.querySelector('[data-line="' + inp.dataset.item + '"]');
      if (c) c.textContent = inp.value === '' ? '—' : fmt(line);
      tot += line;
    });
    const t = card.querySelector('[data-total]'); if (t) t.textContent = fmt(tot);
  };
  body.oninput = e => { const c = e.target.closest('[data-rec]'); if (c && e.target.dataset.item) recalc(c); };
  body.onclick = async e => {
    const sv = e.target.closest('[data-save]');
    if (sv) {
      const card = sv.closest('[data-rec]');
      const items = [...card.querySelectorAll('[data-item]')].map(i => ({ id: +i.dataset.item, unit_price: i.value === '' ? null : fnum(i.value) }));
      if (items.some(i => i.unit_price === null)) return toast('Hamma xomashyo narxini kiriting');
      try { await api('/receipts/' + sv.dataset.save + '/prices', { method: 'PUT', body: { items } }); toast('Narxlar saqlandi, diler xabardor qilindi', true); renderTab('materials'); }
      catch (err) { toast(err.message); }
    }
    const dr = e.target.closest('[data-delrec]');
    if (dr && await askModal('Kirim #' + dr.dataset.delrec + ' o\'chirilsinmi?', { text: 'Ombor qoldig\'i va diler hisobi ham o\'zgaradi.', okText: 'O\'chirish', danger: true })) {
      try { await api('/receipts/' + dr.dataset.delrec, { method: 'DELETE' }); toast('O\'chirildi', true); renderTab('materials'); } catch (err) { toast(err.message); }
    }
  };
}

/* Kirim formasi (admin ham, omborchi ham). Omborchi narx maydonini ko'rmaydi. */
async function fReceiptForm(st) {
  if (!st.mats) {
    try {
      st.mats = (await api('/materials')).materials;
      st.dealers = (await api('/dealers/options')).dealers;
    } catch (e) { return toast(e.message); }
    st.rows = [{ material_id: '', qty: '', unit: '', price: '' }];
    st.dealer_id = st.dealers.length === 1 ? st.dealers[0].id : '';
    st.note = '';
  }
  // Oyna bir marta chiziladi; faqat qatorlar qayta chiziladi (yozayotgan narsa yo'qolmaydi)
  const mat = id => st.mats.find(x => x.id === +id);
  const unitSel = (r, i) => {
    const m = mat(r.material_id);
    if (!m) return '<select class="inp" disabled style="width:86px"><option>—</option></select>';
    const opts = fUnitOpts(m.unit);
    if (!opts.includes(r.unit)) r.unit = m.unit;
    return '<select class="inp" data-u="' + i + '" style="width:86px">' + opts.map(u => opt(u, u, r.unit)).join('') + '</select>';
  };
  const rowsHtml = () => st.rows.map((r, i) =>
    '<div style="display:flex;gap:6px;align-items:center">' +
    '<select class="inp" data-m="' + i + '" style="flex:2;min-width:0"><option value="">Xomashyo…</option>' + st.mats.map(x => opt(x.id, x.name, r.material_id)).join('') + '<option value="new">➕ Yangi xomashyo…</option></select>' +
    '<input class="inp" data-q="' + i + '" inputmode="decimal" placeholder="Miqdor" value="' + esc(r.qty) + '" style="flex:1;min-width:0">' +
    unitSel(r, i) +
    (st.admin ? '<input class="inp" data-p="' + i + '" inputmode="numeric" placeholder="' + (r.unit ? 'Narxi / ' + esc(r.unit) : 'Narxi') + '" value="' + esc(r.price) + '" style="flex:1;min-width:0">' : '') +
    (st.rows.length > 1 ? '<button class="icon-btn sm flat danger" data-rm="' + i + '" aria-label="Olib tashlash">' + icon('x', 's') + '</button>' : '<span style="width:34px"></span>') + '</div>').join('');
  const drawRows = () => { $('rcRows').innerHTML = rowsHtml(); };

  openModal('<h3>' + icon('download') + 'Xomashyo kirimi</h3>' +
    (st.dealers.length ? '' : '<div class="err">Avval «Dilerlar» bo\'limida diler yarating</div>') +
    '<label class="auth-lbl">Diler<select class="inp" id="rcDealer"><option value="">— tanlang —</option>' + st.dealers.map(d => opt(d.id, d.name, st.dealer_id)).join('') + '</select></label>' +
    '<div id="rcRows" style="margin-top:12px;display:flex;flex-direction:column;gap:8px"></div>' +
    '<button class="btn ghost sm" id="rcAdd" style="margin-top:8px">' + icon('plus', 's') + 'Yana xomashyo</button>' +
    '<label class="auth-lbl" style="margin-top:12px">Izoh (ixtiyoriy)<input class="inp" id="rcNote" value="' + esc(st.note) + '"></label>' +
    (st.admin ? '<div class="muted sm" style="margin-top:6px">Narxni hozir kiritmasangiz — «Narx kutilmoqda» holatida saqlanadi.</div>'
      : '<div class="muted sm" style="margin-top:6px">Narxni rahbar kiritadi — sizga narx ko\'rinmaydi.</div>') +
    '<div class="modal-btns"><button class="btn ghost" id="rcNo">Bekor qilish</button><button class="btn" id="rcYes">Kirim qilish</button></div>', true);
  drawRows();
  $('rcNo').onclick = closeModal;
  $('rcAdd').onclick = () => { st.rows.push({ material_id: '', qty: '', unit: '', price: '' }); drawRows(); const q = $('rcRows').querySelector('[data-m="' + (st.rows.length - 1) + '"]'); if (q) q.focus(); };
  $('rcRows').onchange = async e => {
    const t = e.target;
    if (t.dataset.m !== undefined) {
      const r = st.rows[+t.dataset.m];
      if (t.value === 'new') {
        const id = await fCreateMaterial();
        if (id) { st.mats = (await api('/materials')).materials; r.material_id = String(id); } else r.material_id = '';
      } else r.material_id = t.value;
      const m = mat(r.material_id); r.unit = m ? m.unit : '';
      drawRows();
    } else if (t.dataset.u !== undefined) { st.rows[+t.dataset.u].unit = t.value; drawRows(); }
  };
  $('rcRows').oninput = e => {
    const t = e.target;
    if (t.dataset.q !== undefined) st.rows[+t.dataset.q].qty = t.value;
    else if (t.dataset.p !== undefined) st.rows[+t.dataset.p].price = t.value;
  };
  $('rcRows').onclick = e => { const b = e.target.closest('[data-rm]'); if (b) { st.rows.splice(+b.dataset.rm, 1); drawRows(); } };
  $('rcYes').onclick = async () => {
    const dealer = $('rcDealer').value, note = $('rcNote').value;
    // Server asosiy birlikda saqlaydi: miqdor va narx tanlangan birlikdan asosiyga o'tkaziladi
    const items = st.rows.filter(r => r.material_id || r.qty).map(r => {
      const m = mat(r.material_id), f = m ? fUnitFactor(m.unit, r.unit) : 1;
      return { material_id: +r.material_id, qty: fnum(r.qty) * f, unit_price: st.admin && r.price !== '' ? fnum(r.price) / f : undefined };
    });
    if (!dealer) return toast('Dilerni tanlang');
    if (!items.length || items.some(i => !i.material_id || !(i.qty > 0))) return toast('Xomashyo va miqdorni to\'g\'ri kiriting');
    try {
      const r = await api('/receipts', { method: 'POST', body: { dealer_id: +dealer, note, items } });
      closeModal();
      toast(r.status === 'pricing' ? 'Kirim saqlandi. Rahbarga xabar yuborildi' : 'Kirim saqlandi', true);
      if (st.onDone) st.onDone();
    } catch (e) { toast(e.message); }
  };
}

/* ==========================================================
   DILERLAR
   ========================================================== */
FTABS.dealers = async function (el) {
  const [d, bi] = await Promise.all([api('/dealers'), api('/bot/info')]);
  el.innerHTML = pageHead('Dilerlar', 'Xomashyo yetkazib beruvchilar. Har bir diler botga maxsus havola orqali ulanadi',
    '<button class="btn" id="fNewDealer">' + icon('plus', 's') + 'Diler qo\'shish</button>') +
    (bi.username ? '' : '<div class="panel" style="margin-bottom:12px">' + noBot + '</div>') +
    '<div class="table-wrap"><table class="table"><thead><tr><th>Diler</th><th>Bot</th><th class="r">Jami kirim</th><th class="r">To\'langan</th><th class="r">Qoldiq (qarz)</th><th></th></tr></thead><tbody>' +
    (d.dealers.map(x => '<tr><td><b>' + esc(x.name) + '</b>' + (x.source === 'bot' ? ' <span class="badge b-neu nodot">' + icon('send', 's') + ' Botdan</span>' : '') + (x.is_new && x.source === 'bot' ? ' <span class="badge b-ok nodot">Yangi</span>' : '') + '<div class="sub muted">' + esc(x.phone) + (x.pending ? ' · <span style="color:var(--warning-strong)">' + x.pending + ' ta narx kutilmoqda</span>' : '') + '</div></td>' +
      '<td>' + (x.linked ? '<span class="badge b-ok">Ulangan</span>' : '<span class="badge b-neu">Ulanmagan</span>') + '</td>' +
      '<td class="r num">' + fmt(x.bought) + '</td><td class="r num">' + fmt(x.paid) + '</td>' +
      '<td class="r num"><b style="color:' + (x.balance > 0 ? 'var(--danger-strong)' : 'inherit') + '">' + fmt(x.balance) + '</b></td>' +
      '<td><div class="acts">' + (x.link ? '<button class="btn ghost sm" data-link="' + x.id + '">' + icon('send', 's') + 'Havola</button>' : '') +
      '<button class="btn ghost sm" data-open="' + x.id + '">Ochish</button>' +
      '<button class="icon-btn sm flat danger" data-del="' + x.id + '" aria-label="O\'chirish">' + icon('trash', 's') + '</button></div></td></tr>'
    ).join('') || '<tr><td colspan="6"><div class="empty">' + icon('store') + 'Hali diler yo\'q</div></td></tr>') + '</tbody></table></div>';
  $('fNewDealer').onclick = async () => {
    const v = await fPrompt('Yangi diler', [{ label: 'Nomi / ismi' }, { label: 'Telefon', num: true, placeholder: '901234567' }], 'Yaratish');
    if (!v) return;
    try {
      const r = await api('/dealers', { method: 'POST', body: { name: v[0], phone: v[1] } });
      if (r.link) { await fCopy(r.link, 'Havola nusxalandi — dilerga yuboring'); }
      renderTab('dealers');
    } catch (e) { toast(e.message); }
  };
  el.onclick = async e => {
    const l = e.target.closest('[data-link]');
    if (l) return fCopy(d.dealers.find(x => x.id === +l.dataset.link).link, 'Havola nusxalandi — dilerga yuboring');
    const o = e.target.closest('[data-open]');
    if (o) return fDealerDetail(+o.dataset.open);
    const dl = e.target.closest('[data-del]');
    if (dl && await askModal('Diler o\'chirilsinmi?', { text: 'Kirim tarixi saqlanadi.', okText: 'O\'chirish', danger: true })) {
      try { await api('/dealers/' + dl.dataset.del, { method: 'DELETE' }); renderTab('dealers'); } catch (err) { toast(err.message); }
    }
  };
};

async function fDealerDetail(id) {
  let d;
  try { d = await api('/dealers/' + id); } catch (e) { return toast(e.message); }
  openModal('<h3>' + icon('store') + esc(d.dealer.name) + '</h3>' +
    '<div class="stat-cards"><div class="scard"><div class="sc-l">Jami kirim</div><div class="sc-v num">' + fmt(d.bought) + '</div></div>' +
    '<div class="scard"><div class="sc-l">To\'langan</div><div class="sc-v num" style="color:var(--success-strong)">' + fmt(d.paid) + '</div></div>' +
    '<div class="scard"><div class="sc-l">Qoldiq (qarz)</div><div class="sc-v num" style="color:' + (d.balance > 0 ? 'var(--danger-strong)' : 'inherit') + '">' + fmt(d.balance) + '</div></div></div>' +
    '<div style="display:flex;gap:8px;margin:12px 0"><button class="btn" id="dPay">' + icon('cash', 's') + 'To\'lov qilish</button>' +
    (d.dealer.link ? '<button class="btn ghost" id="dLink">' + icon('send', 's') + 'Bot havolasi</button>' : '') + '</div>' +
    '<div class="p-title" style="margin:8px 0">Kirimlar</div>' +
    (d.receipts.map(r => '<div class="li-row"><div><b>#' + r.id + '</b> · ' + r.t + '<div class="sub muted">' + r.items.map(i => esc(i.name) + ' ' + fq(i.qty) + ' ' + esc(i.unit)).join(', ') + '</div></div>' +
      '<b class="num">' + (r.status === 'pricing' ? '<span class="badge b-warn nodot">narx kutilmoqda</span>' : fmt(r.total)) + '</b></div>').join('') || '<div class="empty">Kirim yo\'q</div>') +
    '<div class="p-title" style="margin:12px 0 8px">To\'lovlar</div>' +
    (d.payments.map(p => '<div class="li-row"><div>' + p.t + '<div class="sub muted">' + esc(p.note) + ' ' + esc(p.by_name) + '</div></div><b class="num" style="color:var(--success-strong)">− ' + fmt(p.amount) + '</b></div>').join('') || '<div class="empty">To\'lov yo\'q</div>') +
    '<div class="modal-btns"><button class="btn ghost" id="dClose">Yopish</button></div>', true);
  $('dClose').onclick = () => { closeModal(); if (ADMIN_TAB === 'dealers') renderTab('dealers'); };
  if ($('dLink')) $('dLink').onclick = () => fCopy(d.dealer.link, 'Havola nusxalandi');
  $('dPay').onclick = async () => {
    const v = await fPrompt('Dilerga to\'lov', [{ label: 'Summa (so\'m)', num: true }, { label: 'Izoh (ixtiyoriy)' }], 'To\'lash');
    if (!v) return fDealerDetail(id);
    try { await api('/dealers/' + id + '/payments', { method: 'POST', body: { amount: fnum(v[0]), note: v[1] } }); toast('To\'lov yozildi, diler xabardor qilindi', true); }
    catch (e) { toast(e.message); }
    fDealerDetail(id);
  };
}

/* ==========================================================
   MAHSULOT YARATISH (retsept + tannarx)
   ========================================================== */
FTABS.make = async function (el) {
  const d = await api('/make');
  el.innerHTML = pageHead('Mahsulot yaratish', 'Xomashyodan mahsulot tarkibini tuzing — tannarx xomashyo narxidan avtomatik chiqadi',
    '<button class="btn" id="fNewProd">' + icon('plus', 's') + 'Mahsulot yaratish</button>') +
    (d.products.length ? '<div class="table-wrap"><table class="table"><thead><tr><th>Mahsulot</th><th>Tarkibi</th><th class="r">Tannarx</th><th class="r">Sotuv narxi</th><th class="r">Foyda</th><th></th></tr></thead><tbody>' +
      d.products.map(p => '<tr><td><b>' + esc(p.name) + '</b></td>' +
        '<td class="muted sm">' + (p.has_recipe ? p.items.map(i => esc(i.name) + ' ' + fq(i.qty) + ' ' + esc(i.unit)).join(', ') : '<span class="badge b-warn nodot">retsept yo\'q</span>') + '</td>' +
        '<td class="r num">' + (p.has_recipe ? '<b>' + fmt(p.full_cost) + '</b>' + '<div class="sub muted">xomashyo ' + fmt(p.cost) + (p.extra_cost ? ' + xarajat ' + fmt(p.extra_cost) : '') + ' + chiqim ' + fmt(p.overhead) + '</div>' + (p.missing_price ? ' <span title="Ba\'zi xomashyo narxi kiritilmagan" style="color:var(--warning-strong)">⚠</span>' : '') : '—') + '</td>' +
        '<td class="r num">' + fmt(p.sell_uzs) + '</td>' +
        '<td class="r num">' + (p.has_recipe ? '<b style="color:' + (p.profit >= 0 ? 'var(--success-strong)' : 'var(--danger-strong)') + '">' + fmt(p.profit) + '</b><div class="sub muted">' + p.margin + '%</div>' : '—') + '</td>' +
        '<td><button class="icon-btn sm flat" data-edit="' + p.id + '" aria-label="Tahrirlash">' + icon('edit', 's') + '</button></td></tr>').join('') +
      '</tbody></table></div>' : '<div class="empty">' + icon('sparkle') + 'Hali mahsulot yo\'q. «Mahsulot yaratish» tugmasini bosing.</div>');
  $('fNewProd').onclick = () => fProductForm(null);
  el.onclick = e => { const b = e.target.closest('[data-edit]'); if (b) fProductForm(d.products.find(p => p.id === +b.dataset.edit)); };
};

// Xomashyo asosiy birligi -> retseptda tanlash mumkin birliklar (serverdagi UNIT_FACTOR bilan bir xil)
const UNIT_OPTS = { kg: [['kg', 1], ['gramm', 0.001]], gramm: [['gramm', 1], ['kg', 1000]], litr: [['litr', 1], ['ml', 0.001]], ml: [['ml', 1], ['litr', 1000]] };
const fUnitOpts = base => (UNIT_OPTS[base] || [[base, 1]]).map(u => u[0]);
const fUnitFactor = (base, u) => { const f = (UNIT_OPTS[base] || [[base, 1]]).find(x => x[0] === u); return f ? f[1] : 1; };

// Mahsulotlar bo'limidan: yangi (id yo'q) yoki mavjudini retsepti bilan ochadi
async function fProductOpen(id) {
  if (!id) return fProductForm(null);
  try { const d = await api('/make'); fProductForm(d.products.find(x => x.id === +id) || null); } catch (e) { toast(e.message); }
}

async function fProductForm(p) {
  let mats;
  try { mats = (await api('/materials')).materials; } catch (e) { return toast(e.message); }
  let ohPct = 0;
  try { ohPct = (await api('/expenses')).rate.pct || 0; } catch (e) { /* chiqim ulushi yo'q */ }
  const st = { id: p ? p.id : null, image: null, unit: p && p.unit ? p.unit : 'dona', currency: p && p.currency ? p.currency : 'UZS',
    rows: p && p.items.length ? p.items.map(i => ({ material_id: String(i.material_id), qty: String(i.qty_input), unit: i.unit_input, loss: i.loss_pct ? String(i.loss_pct) : '' })) : [{ material_id: '', qty: '', unit: '', loss: '' }],
    // Qo'shimcha xarajatlar (elektr, transport...): bir partiya uchun summa
    ex: p && p.extras ? p.extras.map(x => ({ category: x.category, amount: String(x.amount) })) : [] };
  const exSum = () => st.ex.reduce((a, x) => a + fnum(x.amount), 0);
  const mat = id => mats.find(x => x.id === +id);
  // Qator narxi: butun partiya uchun, poterya hisobga olingan holda
  const lineCost = r => { const m = mat(r.material_id); return m && m.price_uzs != null ? fnum(r.qty) * fUnitFactor(m.unit, r.unit) * (1 + fnum(r.loss) / 100) * m.price_uzs : 0; };
  const batchCost = () => st.rows.reduce((a, r) => a + lineCost(r), 0);
  const missing = () => st.rows.some(r => { const m = mat(r.material_id); return m && m.price_uzs == null; });
  const outQty = () => Math.max(fnum($('pfOut').value), 0) || 1;

  // Faqat summalarni yangilaydi — oyna qayta chizilmaydi
  const sellUzs = () => st.currency === 'USD' ? fnum($('pfPrice').value) * (USD_RATE || 0) : fnum($('pfPrice').value);
  const calc = () => {
    const out = outQty(), b = Math.round(batchCost()), one = Math.round(b / out), s = Math.round(sellUzs());
    $('pfBatch').textContent = fmt(b);
    const oh = Math.round(one * ohPct / 100), ex = Math.round(exSum() / out), full = one + ex + oh;
    $('pfCost').textContent = fmt(full);
    $('pfCostSub').textContent = 'xomashyo ' + fmt(one) + (ex ? ' + xarajat ' + fmt(ex) : '') + (ohPct ? ' + chiqim ' + fmt(oh) + ' (' + String(ohPct).replace('.', ',') + '%)' : '');
    $('pfProfit').textContent = fmt(s - full);
    $('pfProfit').style.color = s - full >= 0 ? 'var(--success-strong)' : 'var(--danger-strong)';
    $('pfWarn').hidden = !missing();
    const un = st.unit;
    $('pfOutTxt').textContent = fq(out) + ' ' + un;
    $('pfLblPrice').textContent = 'Sotuv narxi (1 ' + un + ')'; $('pfLblCost').textContent = 'Tannarx (1 ' + un + ')'; $('pfLblProfit').textContent = 'Foyda (1 ' + un + ')';
    st.rows.forEach((r, i) => {
      const m = mat(r.material_id), el = $('pfLine' + i); if (!el) return;
      el.innerHTML = m ? (m.price_uzs == null ? '<span style="color:var(--warning-strong)">narx yo\'q</span>' : fmt(Math.round(lineCost(r)))) : '';
    });
  };
  const unitSel = (r, i) => {
    const m = mat(r.material_id);
    if (!m) return '<select class="inp" disabled style="width:80px"><option>—</option></select>';
    const opts = fUnitOpts(m.unit);
    if (!opts.includes(r.unit)) r.unit = m.unit;
    return '<select class="inp" data-u="' + i + '" style="width:80px">' + opts.map(u => opt(u, u, r.unit)).join('') + '</select>';
  };
  const rowsHtml = () => st.rows.map((r, i) =>
    '<div style="display:flex;gap:6px;align-items:center"><select class="inp" data-m="' + i + '" style="flex:2;min-width:0"><option value="">Xomashyo…</option>' +
    mats.map(x => opt(x.id, x.name, r.material_id)).join('') + '</select>' +
    '<input class="inp" data-q="' + i + '" inputmode="decimal" placeholder="Miqdor" value="' + esc(r.qty) + '" style="flex:1;min-width:0">' +
    unitSel(r, i) +
    '<input class="inp" data-l="' + i + '" inputmode="decimal" placeholder="Poterya %" title="Poterya (yo\'qotish) foizi" value="' + esc(r.loss) + '" style="width:84px">' +
    '<span class="num sm" id="pfLine' + i + '" style="width:84px;text-align:right"></span>' +
    (st.rows.length > 1 ? '<button class="icon-btn sm flat danger" data-rm="' + i + '" aria-label="Olib tashlash">' + icon('x', 's') + '</button>' : '<span style="width:34px"></span>') + '</div>').join('');
  const drawRows = () => { $('pfRows').innerHTML = rowsHtml(); calc(); };
  const exHtml = () => st.ex.map((x, i) =>
    '<div style="display:flex;gap:6px;align-items:center"><select class="inp" data-xc="' + i + '" style="flex:1;min-width:0">' + EXP_CATS.map(c => opt(c, c, x.category)).join('') + '</select>' +
    '<input class="inp" data-xa="' + i + '" inputmode="numeric" placeholder="Summa (so\'m, bir partiya)" value="' + esc(x.amount) + '" style="flex:1;min-width:0">' +
    '<button class="icon-btn sm flat danger" data-xrm="' + i + '" aria-label="Olib tashlash">' + icon('x', 's') + '</button></div>').join('');
  const drawEx = () => { $('pfEx').innerHTML = exHtml(); calc(); };

  openModal('<h3>' + icon('sparkle') + (st.id ? 'Mahsulotni tahrirlash' : 'Mahsulot yaratish') + '</h3>' +
    '<label class="auth-lbl">Mahsulot nomi<input class="inp" id="pfName" value="' + esc(p ? p.name : '') + '" placeholder="Masalan: Pechenye"></label>' +
    '<div style="display:flex;gap:12px;align-items:center;margin-top:12px"><div class="brand-prev logo" id="pfImgPrev" style="width:64px;height:64px;margin:0">' + (p && p.has_image ? '<img alt="" src="/api/products/' + p.id + '/image">' : icon('box')) + '</div>' +
    '<div><button class="btn ghost sm" type="button" id="pfImgBtn">' + icon('upload', 's') + 'Mahsulot rasmi (ixtiyoriy)</button><input type="file" id="pfImgFile" accept="image/png,image/jpeg,image/webp" hidden></div></div>' +
    '<div class="p-title" style="margin:14px 0 4px">Standart retsept (bir partiya) <span class="muted sm" style="font-weight:400">— ixtiyoriy</span></div>' +
    '<div class="muted sm" style="margin-bottom:8px">Quyida bir partiyaga ketadigan xomashyoni yozing, so\'ng shu partiyadan nechta mahsulot chiqishini kiriting. Masalan: 10 kg un → 40 dona.</div>' +
    '<div class="muted sm" style="display:flex;gap:6px;padding:0 2px 4px"><span style="flex:2">Xomashyo</span><span style="flex:1">Miqdor</span><span style="width:80px">Birlik</span><span style="width:84px">Poterya %</span><span style="width:84px;text-align:right">Summa</span><span style="width:34px"></span></div>' +
    '<div id="pfRows" style="display:flex;flex-direction:column;gap:8px"></div>' +
    '<button class="btn ghost sm" id="pfAdd" style="margin-top:8px">' + icon('plus', 's') + 'Xomashyo qo\'shish</button>' +
    '<div class="p-title" style="margin:16px 0 4px">Qo\'shimcha xarajatlar (bir partiya) <span class="muted sm" style="font-weight:400">— ixtiyoriy</span></div>' +
    '<div class="muted sm" style="margin-bottom:8px">Elektr, transport, gaz va boshqa xarajatlar. Tannarxga qo\'shiladi va mahsulot tayyorlanganda «Chiqimlar»da shu turlar bo\'yicha ko\'rinadi. Bu xarajatni «Chiqimlar»da alohida ham yozsangiz — ikki marta hisoblanmasin.</div>' +
    '<div id="pfEx" style="display:flex;flex-direction:column;gap:8px"></div>' +
    '<button class="btn ghost sm" id="pfExAdd" style="margin-top:8px">' + icon('plus', 's') + 'Xarajat qo\'shish</button>' +
    '<div id="pfWarn" class="muted sm" style="color:var(--warning-strong);margin-top:8px" hidden>⚠ Ba\'zi xomashyo narxi kiritilmagan — tannarx to\'liq emas. Narxni «Xomashyo» bo\'limida kiriting.</div>' +
    '<div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap">' +
    '<label class="auth-lbl" style="flex:1;min-width:200px">Shu partiyadan qancha mahsulot chiqadi<span style="display:flex;gap:6px"><input class="inp" id="pfOut" inputmode="decimal" value="' + esc(p ? p.output_qty : 1) + '" placeholder="Masalan: 40" style="flex:1;min-width:0">' +
    '<select class="inp" id="pfUnit" style="width:96px">' + PROD_UNITS.map(u => opt(u, u, st.unit)).join('') + '</select></span></label>' +
    '<label class="auth-lbl" style="flex:1;min-width:200px"><span id="pfLblPrice">Sotuv narxi (1 dona)</span><span style="display:flex;gap:6px"><input class="inp" id="pfPrice" inputmode="decimal" value="' + esc(p ? p.price : '') + '" placeholder="Masalan: 30000" style="flex:1;min-width:0">' +
    '<select class="inp" id="pfCur" style="width:84px"><option value="UZS"' + (st.currency === 'UZS' ? ' selected' : '') + '>so\'m</option><option value="USD"' + (st.currency === 'USD' ? ' selected' : '') + '>USD</option></select></span></label></div>' +
    '<div class="muted sm" style="margin-top:6px">Poterya % — xomashyoning shuncha qismi yo\'qoladi (to\'kiladi, kuyadi), shuning uchun shuncha ko\'proq sarflanadi. Hisob: miqdor × (1 + poterya%).</div>' +
    '<div class="stat-cards" style="margin-top:12px"><div class="scard"><div class="sc-l">Partiya xomashyosi</div><div class="sc-v num" id="pfBatch">0</div><div class="sc-s" id="pfOutTxt"></div></div>' +
    '<div class="scard"><div class="sc-l" id="pfLblCost">Tannarx (1 dona)</div><div class="sc-v num" id="pfCost">0</div><div class="sc-s" id="pfCostSub"></div></div>' +
    '<div class="scard"><div class="sc-l" id="pfLblProfit">Foyda (1 dona)</div><div class="sc-v num" id="pfProfit">0</div></div></div>' +
    '<div class="modal-btns"><button class="btn ghost" id="pfNo">Bekor qilish</button><button class="btn" id="pfYes">Saqlash</button></div>', true);
  drawRows(); drawEx();

  $('pfNo').onclick = closeModal;
  $('pfExAdd').onclick = () => { st.ex.push({ category: 'Elektr', amount: '' }); drawEx(); };
  $('pfEx').onchange = e => { if (e.target.dataset.xc !== undefined) st.ex[+e.target.dataset.xc].category = e.target.value; };
  $('pfEx').oninput = e => { if (e.target.dataset.xa !== undefined) { st.ex[+e.target.dataset.xa].amount = e.target.value; calc(); } };
  $('pfEx').onclick = e => { const b = e.target.closest('[data-xrm]'); if (b) { st.ex.splice(+b.dataset.xrm, 1); drawEx(); } };
  $('pfAdd').onclick = () => { st.rows.push({ material_id: '', qty: '', unit: '', loss: '' }); drawRows(); const q = $('pfRows').querySelector('[data-m="' + (st.rows.length - 1) + '"]'); if (q) q.focus(); };
  $('pfPrice').oninput = calc; $('pfOut').oninput = calc;
  $('pfUnit').onchange = () => { st.unit = $('pfUnit').value; calc(); };
  $('pfCur').onchange = () => { st.currency = $('pfCur').value; calc(); };
  $('pfImgBtn').onclick = () => $('pfImgFile').click();
  $('pfImgFile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { st.image = await imageToDataUrl(f, { max: 600, jpeg: true }); $('pfImgPrev').innerHTML = '<img alt="" src="' + st.image + '">'; } catch (err) { toast(err.message); }
  };
  $('pfRows').onchange = e => {
    const t = e.target;
    if (t.dataset.m !== undefined) { const r = st.rows[+t.dataset.m]; r.material_id = t.value; const m = mat(t.value); r.unit = m ? m.unit : ''; drawRows(); }
    else if (t.dataset.u !== undefined) { st.rows[+t.dataset.u].unit = t.value; calc(); }
  };
  $('pfRows').oninput = e => {
    const t = e.target;
    if (t.dataset.q !== undefined) { st.rows[+t.dataset.q].qty = t.value; calc(); }
    else if (t.dataset.l !== undefined) { st.rows[+t.dataset.l].loss = t.value; calc(); }
  };
  $('pfRows').onclick = e => { const b = e.target.closest('[data-rm]'); if (b) { st.rows.splice(+b.dataset.rm, 1); drawRows(); } };
  $('pfYes').onclick = async () => {
    const items = st.rows.filter(r => r.material_id).map(r => ({ material_id: +r.material_id, qty: fnum(r.qty), unit: r.unit, loss_pct: fnum(r.loss) }));
    try {
      await api('/make', { method: 'POST', body: { id: st.id, name: $('pfName').value, price: fnum($('pfPrice').value), currency: st.currency, unit: st.unit, output_qty: outQty(), items, extras: st.ex.map(x => ({ category: x.category, amount: fnum(x.amount) })), image: st.image || undefined, image_mime: st.image ? 'image/jpeg' : undefined } });
      closeModal(); toast('Mahsulot saqlandi', true); renderTab(ADMIN_TAB);
    } catch (e) { toast(e.message); }
  };
  setTimeout(() => { const n = $('pfName'); if (n && !n.value) n.focus(); }, 50);
}

/* ==========================================================
   OMBORCHILAR
   ========================================================== */
FTABS.staff = async function (el) {
  const d = await api('/staff');
  el.innerHTML = pageHead('Omborchilar', 'Omborchi login va parol bilan kiradi: xomashyo kirimini yozadi, lekin narxni ko\'rmaydi',
    '<button class="btn" id="fNewStaff">' + icon('plus', 's') + 'Omborchi qo\'shish</button>') +
    '<div class="table-wrap"><table class="table"><thead><tr><th>Ism</th><th>Login</th><th>Holati</th><th></th></tr></thead><tbody>' +
    (d.staff.map(s => '<tr><td><b>' + esc(s.name) + '</b></td><td>' + esc(s.username) + '</td>' +
      '<td>' + (s.is_active ? '<span class="badge b-ok">Faol</span>' : '<span class="badge b-neu">O\'chirilgan</span>') + '</td>' +
      '<td><div class="acts"><button class="btn ghost sm" data-pw="' + s.id + '">' + icon('key', 's') + 'Parol</button>' +
      '<button class="btn ghost sm" data-tg="' + s.id + '" data-on="' + (s.is_active ? 1 : 0) + '">' + (s.is_active ? 'O\'chirish' : 'Yoqish') + '</button>' +
      '<button class="icon-btn sm flat danger" data-del="' + s.id + '" aria-label="O\'chirish">' + icon('trash', 's') + '</button></div></td></tr>').join('')
      || '<tr><td colspan="4"><div class="empty">' + icon('key') + 'Omborchi yo\'q</div></td></tr>') + '</tbody></table></div>';
  $('fNewStaff').onclick = async () => {
    const v = await fPrompt('Yangi omborchi', [{ label: 'Ism' }, { label: 'Login (lotin harflarda)', placeholder: 'ombor1' }, { label: 'Parol (kamida 6 belgi)', type: 'text' }], 'Yaratish');
    if (!v) return;
    try { await api('/staff', { method: 'POST', body: { name: v[0], username: v[1], password: v[2] } }); toast('Omborchi yaratildi', true); renderTab('sellers'); }
    catch (e) { toast(e.message); }
  };
  el.onclick = async e => {
    const pw = e.target.closest('[data-pw]');
    if (pw) {
      const v = await fPrompt('Yangi parol', [{ label: 'Parol (kamida 6 belgi)' }]);
      if (!v) return;
      try { await api('/staff/' + pw.dataset.pw, { method: 'PATCH', body: { password: v[0] } }); toast('Parol o\'zgartirildi', true); } catch (err) { toast(err.message); }
    }
    const tg = e.target.closest('[data-tg]');
    if (tg) { try { await api('/staff/' + tg.dataset.tg, { method: 'PATCH', body: { is_active: tg.dataset.on !== '1' } }); renderTab('sellers'); } catch (err) { toast(err.message); } }
    const dl = e.target.closest('[data-del]');
    if (dl && await askModal('Omborchi o\'chirilsinmi?', { okText: 'O\'chirish', danger: true })) {
      try { await api('/staff/' + dl.dataset.del, { method: 'DELETE' }); renderTab('sellers'); } catch (err) { toast(err.message); }
    }
  };
};

/* ==========================================================
   DAVOMAT VA OYLIK
   ========================================================== */
let F_ATT_DATE = '';
let F_ATT_MONTH = '';
FTABS.attendance = async function (el) {
  F_ATT_DATE = F_ATT_DATE || todayStr();
  F_ATT_MONTH = F_ATT_MONTH || monthNow();
  const [qr, day, mon, ps] = await Promise.all([
    api('/attendance/qr'), api('/attendance/day?date=' + F_ATT_DATE), api('/attendance/month?month=' + F_ATT_MONTH), api('/payroll-settings')]);
  const stTxt = { in: '<span class="badge b-ok">Ishda</span>', left: '<span class="badge b-neu">Ketdi</span>', absent: '<span class="badge b-warn">Kelmadi</span>' };
  el.innerHTML = pageHead('Davomat va oylik', 'Xodimlar ish joyidagi QR kodni botda skanerlab keldi-ketdisini belgilaydi') +
    '<div class="panel" style="margin-bottom:14px"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('clock') + '</span><div><div class="p-title">Davomat QR kodlari</div>' +
    '<div class="p-sub">Ikkita alohida QR: «Kirish» va «Chiqish». PDF qilib yuklab oling, chop etib ish joyiga yopishtiring. Xodim telefon kamerasi bilan skanerlaydi, PIN kodini kiritadi — davomat belgilanadi</div></div></div>' +
    (qr.url ? '<button class="btn ghost" id="qrRot">' + icon('refresh', 's') + 'QR larni yangilash</button>' : '') + '</div>' +
    (qr.url ? '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px">' +
      [['in', 'KIRISH', 'Ishga keldim', '#16A34A'], ['out', 'CHIQISH', 'Ishdan ketdim', '#DC2626']].map(k =>
        '<div style="border:2px solid ' + k[3] + ';border-radius:14px;padding:14px;text-align:center">' +
        '<div style="background:' + k[3] + ';color:#fff;border-radius:10px;padding:8px;margin-bottom:10px"><b style="font-size:20px;letter-spacing:.04em">' + k[1] + '</b><div class="sm" style="opacity:.9">' + k[2] + '</div></div>' +
        '<div class="qr-box" style="width:190px;height:190px;margin:0 auto;background:#fff;border-radius:12px;padding:6px">' + qr[k[0]].svg + '</div>' +
        '<div class="acts" style="justify-content:center;margin-top:12px"><button class="btn" data-qrpdf="' + k[0] + '">' + icon('file', 's') + 'PDF yuklab olish</button>' +
        '<button class="btn ghost" data-qrcopy="' + k[0] + '">' + icon('send', 's') + 'Havola</button></div></div>').join('') +
      '</div>' + (qr.local ? '<div class="ld-alert" style="margin:12px 0 0">' + icon('alert', 's') + '<span><b>Diqqat:</b> QR hozir kompyuter manziliga (localhost) bog\'langan — telefon ochmaydi. Sayt internetga joylangach (<code>APP_URL</code> yozilgach) PDF ni qayta yuklab oling.</span></div>' : '') + '<div class="muted sm" style="margin-top:10px">Xodim QR ni telefon kamerasi bilan skanerlab PIN kodini kiritadi (Telegram shart emas). Telegram botdagi «Davomat» tugmasi orqali ham skanerlash mumkin. «Yangilash» eski QR larni o\'chiradi — yangilarini qayta chop etishingiz kerak.</div>' : noBot) + '</div>' +
    '<div class="panel" style="margin-bottom:14px"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('users') + '</span><div class="p-title">Kunlik davomat</div></div>' +
    '<input type="date" class="inp" id="attDate" value="' + day.date + '" style="width:auto"></div>' +
    '<table class="table"><thead><tr><th>Xodim</th><th>Bot</th><th>Holati</th><th>Keldi → Ketdi</th><th class="r">Soat</th><th></th></tr></thead><tbody>' +
    (day.employees.map(e => '<tr><td><b>' + esc(e.name) + '</b></td>' +
      '<td>' + (e.linked ? '<span class="badge b-ok nodot">Ulangan</span>' : (e.link ? '<button class="btn ghost sm" data-elink="' + e.id + '">' + icon('send', 's') + 'Havola</button>' : '<span class="badge b-neu nodot">Ulanmagan</span>')) + '</td>' +
      '<td>' + stTxt[e.status] + '</td>' +
      '<td class="num">' + (e.records.map(r => r.i + ' → ' + (r.o || '…') + ' <button class="icon-btn sm flat danger" data-delatt="' + r.id + '" aria-label="O\'chirish">' + icon('x', 's') + '</button>').join('<br>') || '—') + '</td>' +
      '<td class="r num">' + (e.hours ? e.hours.toFixed(1) : '—') + '</td>' +
      '<td><button class="btn ghost sm" data-manual="' + e.id + '">' + icon('plus', 's') + 'Qo\'lda</button></td></tr>').join('')
      || '<tr><td colspan="6"><div class="empty">' + icon('user') + 'Xodim yo\'q. «Xodimlar» bo\'limida xodim yarating.</div></td></tr>') + '</tbody></table></div>' +

    '<div class="panel"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('wallet') + '</span><div><div class="p-title">Oylik hisobi (davomatdan)</div>' +
    '<div class="p-sub">Oylik ÷ ' + mon.days_per_month + ' kun × ishlangan kun ulushi (kuniga ' + mon.hours_per_day + ' soat = 1 kun)</div></div></div>' +
    '<div class="acts"><input type="month" class="inp" id="attMonth" value="' + mon.month + '" style="width:auto"><button class="btn ghost sm" id="payCfg">' + icon('settings', 's') + 'Ish vaqti</button></div></div>' +
    '<table class="table"><thead><tr><th>Xodim</th><th class="r">Oylik maosh</th><th class="r">Ishlagan kun</th><th class="r">Hisoblandi</th><th class="r">Yozilgan</th><th></th></tr></thead><tbody>' +
    (mon.employees.map(e => '<tr><td><b>' + esc(e.name) + '</b></td><td class="r num">' + fmt(e.monthly_uzs) + '</td>' +
      '<td class="r num">' + e.worked_days + ' <span class="muted">(' + e.units + ')</span></td>' +
      '<td class="r num"><b>' + fmt(e.accrued_uzs) + '</b></td><td class="r num">' + fmt(e.written_uzs) + '</td>' +
      '<td><div class="acts"><button class="btn ghost sm" data-detail="' + e.id + '">Kunlar</button>' +
      '<button class="btn sm" data-accrue="' + e.id + '"' + (e.diff_uzs === 0 ? ' disabled' : '') + '>' + (e.diff_uzs === 0 ? 'Yozilgan' : 'Oylikka yozish') + '</button></div></td></tr>').join('')
      || '<tr><td colspan="6"><div class="empty">Xodim yo\'q</div></td></tr>') + '</tbody></table></div>';

  if (qr.url) {
    document.querySelectorAll('[data-qrpdf]').forEach(b => b.onclick = () =>
      downloadFile('/attendance/qr.pdf?type=' + b.dataset.qrpdf, 'davomat-qr-' + (b.dataset.qrpdf === 'in' ? 'kirish' : 'chiqish') + '.pdf'));
    document.querySelectorAll('[data-qrcopy]').forEach(b => b.onclick = () => fCopy(qr[b.dataset.qrcopy].url, 'Havola nusxalandi'));    $('qrRot').onclick = async () => {
      if (!await askModal('QR kod yangilansinmi?', { text: 'Eski QR ishlamay qoladi — yangisini qayta chop etishingiz kerak.', okText: 'Yangilash' })) return;
      await api('/attendance/qr/rotate', { method: 'POST' }); renderTab('sellers');
    };
  }
  $('attDate').onchange = e => { F_ATT_DATE = e.target.value || todayStr(); renderTab('sellers'); };
  $('attMonth').onchange = e => { F_ATT_MONTH = e.target.value || monthNow(); renderTab('sellers'); };
  $('payCfg').onclick = async () => {
    const v = await fPrompt('Ish vaqti sozlamasi', [{ label: 'Kuniga necha soat = 1 ish kuni', num: true, value: ps.work_hours_per_day }, { label: 'Oyiga necha ish kuni', num: true, value: ps.work_days_per_month }]);
    if (!v) return;
    try { await api('/payroll-settings', { method: 'PUT', body: { work_hours_per_day: fnum(v[0]), work_days_per_month: fnum(v[1]) } }); toast('Saqlandi', true); renderTab('sellers'); } catch (e) { toast(e.message); }
  };
  el.onclick = async e => {
    const el1 = e.target.closest('[data-elink]');
    if (el1) return fCopy(day.employees.find(x => x.id === +el1.dataset.elink).link, 'Xodim havolasi nusxalandi — xodimga yuboring');
    const da = e.target.closest('[data-delatt]');
    if (da && await askModal('Davomat yozuvi o\'chirilsinmi?', { okText: 'O\'chirish', danger: true })) { await api('/attendance/' + da.dataset.delatt, { method: 'DELETE' }); return renderTab('sellers'); }
    const mn = e.target.closest('[data-manual]');
    if (mn) {
      const v = await fPrompt('Davomatni qo\'lda kiritish (' + day.date + ')', [{ label: 'Keldi (SS:DD)', placeholder: '09:00', value: '09:00' }, { label: 'Ketdi (SS:DD, ixtiyoriy)', placeholder: '18:00' }]);
      if (!v) return;
      try { await api('/attendance/manual', { method: 'POST', body: { seller_id: +mn.dataset.manual, date: day.date, check_in: v[0], check_out: v[1] } }); renderTab('sellers'); } catch (err) { toast(err.message); }
    }
    const ac = e.target.closest('[data-accrue]');
    if (ac) {
      try { const r = await api('/attendance/accrue', { method: 'POST', body: { seller_id: +ac.dataset.accrue, month: mon.month } }); toast(fmt(r.added) + ' so\'m oylik yozildi', true); renderTab('sellers'); } catch (err) { toast(err.message); }
    }
    const dt = e.target.closest('[data-detail]');
    if (dt) {
      const a = await api('/attendance/employee/' + dt.dataset.detail + '?month=' + mon.month);
      const emp = mon.employees.find(x => x.id === +dt.dataset.detail);
      openModal('<h3>' + esc(emp.name) + ' — ' + MONTHS_UZ[+mon.month.slice(5) - 1] + ' ' + mon.month.slice(0, 4) + '</h3>' +
        (a.days.map(d => '<div class="li-row"><div><b>' + d.d + '</b><div class="sub muted">' + d.rows.map(r => r.i + ' → ' + (r.o || '— (chiqish belgilanmagan)')).join(', ') + '</div></div>' +
          '<b class="num">' + (d.frac >= 1 ? '1 kun' : d.frac.toFixed(2) + ' kun') + (d.open ? ' ⚠' : '') + '</b></div>').join('') || '<div class="empty">Bu oyda davomat yo\'q</div>') +
        '<div style="margin-top:10px"><b>Jami: ' + a.units + ' kun → ' + fmt(a.accrued_uzs) + ' so\'m</b></div>' +
        '<div class="modal-btns"><button class="btn ghost" id="dtClose">Yopish</button></div>', true);
      $('dtClose').onclick = closeModal;
    }
  };
};

/* ==========================================================
   OMBORCHI SAHIFASI (login bilan kirgan)
   ========================================================== */
async function fWarehouse() {
  document.onkeydown = null;
  let d;
  try { d = await api('/receipts'); } catch (e) { return; }
  const mats = (await api('/materials')).materials;
  app.innerHTML =
    '<header class="topbar"><div><div class="shop-name">Ombor</div><div class="muted sm">' + esc(ME.name) + '</div></div>' +
    '<div class="tb-right"><button class="icon-btn" id="btnRefresh" aria-label="Yangilash">' + icon('refresh') + '</button>' + scriptBtnHtml() + themeBtnHtml() +
    '<button class="icon-btn danger" id="btnLogout" aria-label="Chiqish">' + icon('logout') + '</button></div></header>' +
    '<div class="wrap" id="whWrap">' +
    '<button class="btn big" id="whNew" style="width:100%;margin-bottom:10px">' + icon('plus', 's') + 'Xomashyo kirim qilish</button>' +
    '<button class="btn big ghost" id="whProd" style="width:100%;margin-bottom:14px">' + icon('sparkle', 's') + 'Mahsulot tayyorlash (xomashyo sarfi)</button>' +
    '<div class="panel"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('database') + '</span><div class="p-title">Ombordagi xomashyo</div></div></div>' +
    (mats.map(m => '<div class="li-row"><b>' + esc(m.name) + '</b><b class="num">' + fq(m.stock) + ' ' + esc(m.unit) + '</b></div>').join('') || '<div class="empty">Hali xomashyo yo\'q</div>') + '</div>' +
    '<div class="panel" style="margin-top:12px"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('history') + '</span><div class="p-title">So\'nggi kirimlar</div></div></div>' +
    (d.receipts.map(r => '<div class="li-row"><div><b>#' + r.id + ' · ' + esc(r.dealer_name) + '</b><div class="sub muted">' + r.t + ' · ' +
      r.items.map(i => esc(i.name) + ' ' + fq(i.qty) + ' ' + esc(i.unit)).join(', ') + '</div></div>' +
      (r.status === 'pricing' ? '<span class="badge b-warn nodot">kutilmoqda</span>' : '<span class="badge b-ok nodot">qabul</span>') + '</div>').join('') || '<div class="empty">Kirim yo\'q</div>') + '</div></div>';
  $('btnRefresh').onclick = fWarehouse;
  $('btnLogout').onclick = confirmLogout;
  $('whNew').onclick = () => fReceiptForm({ admin: false, onDone: fWarehouse });
  $('whProd').onclick = () => fProdForm(fWarehouse);
}

/* ==========================================================
   MIJOZ SAHIFASI (bot orqali)
   ========================================================== */
const PAY_UZ = { naqd: 'Naqd', karta: 'Karta', nasiya: 'Nasiya' };
async function fCustomer() {
  document.onkeydown = null;
  let d;
  try { d = await api('/portal/customer'); } catch (e) { return; }
  app.innerHTML =
    '<header class="topbar"><div><div class="shop-name">Mening xaridlarim</div><div class="muted sm">' + esc(d.name) + '</div></div>' +
    '<div class="tb-right"><button class="icon-btn" id="btnRefresh" aria-label="Yangilash">' + icon('refresh') + '</button>' + scriptBtnHtml() + themeBtnHtml() + '</div></header>' +
    '<div class="wrap">' +
    '<div class="emp-hero ' + (d.debt > 0 ? 'debt' : 'ok') + '"><div class="eh-top">' + icon(d.debt > 0 ? 'book' : 'wallet') + '<span>' + (d.debt > 0 ? 'Sizning qarzingiz' : 'Qarzingiz yo\'q') + '</span></div>' +
    '<div class="eh-val num">' + fmt(d.debt) + ' so\'m</div></div>' +
    '<div class="stat-cards"><div class="scard"><div class="sc-l">Jami xaridlar</div><div class="sc-v num">' + fmt(d.total_spent) + '</div><div class="sc-s">so\'m</div></div>' +
    '<div class="scard"><div class="sc-l">Savdolar soni</div><div class="sc-v num">' + d.sales.filter(s => !s.cancelled).length + '</div></div></div>' +
    '<div class="panel"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('receipt') + '</span><div class="p-title">Xaridlar tarixi</div></div></div>' +
    (d.sales.map(s => '<div class="li-row"><div><b>Chek #' + String(s.id).padStart(6, '0') + '</b> · ' + s.t + (s.cancelled ? ' <span class="badge b-err nodot">bekor</span>' : '') +
      '<div class="sub muted">' + s.items.map(i => esc(i.name) + ' ×' + i.qty).join(', ') + ' · ' + (PAY_UZ[s.method] || s.method) + '</div></div>' +
      '<b class="num"' + (s.cancelled ? ' style="text-decoration:line-through"' : '') + '>' + fmt(s.total) + '</b></div>').join('') || '<div class="empty">Hali xarid yo\'q</div>') + '</div>' +
    (d.payments.length ? '<div class="panel" style="margin-top:12px"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('cash') + '</span><div class="p-title">Qarz harakatlari</div></div></div>' +
      d.payments.map(p => '<div class="li-row"><div>' + p.t + '<div class="sub muted">' + esc(p.note || (p.kind === 'payment' ? 'To\'lov' : 'Tuzatish')) + ' · qarz: ' + fmt(p.debt_after) + '</div></div>' +
        '<b class="num" style="color:' + (p.amount < 0 ? 'var(--success-strong)' : 'var(--danger-strong)') + '">' + (p.amount < 0 ? '− ' : '+ ') + fmt(Math.abs(p.amount)) + '</b></div>').join('') + '</div>' : '') +
    '</div>';
  $('btnRefresh').onclick = fCustomer;
}

/* ==========================================================
   DILER SAHIFASI (bot orqali)
   ========================================================== */
async function fDealer() {
  document.onkeydown = null;
  let d;
  try { d = await api('/portal/dealer'); } catch (e) { return; }
  app.innerHTML =
    '<header class="topbar"><div><div class="shop-name">Hisob-kitob</div><div class="muted sm">' + esc(d.name) + '</div></div>' +
    '<div class="tb-right"><button class="icon-btn" id="btnRefresh" aria-label="Yangilash">' + icon('refresh') + '</button>' + scriptBtnHtml() + themeBtnHtml() + '</div></header>' +
    '<div class="wrap">' +
    '<div class="emp-hero ' + (d.balance > 0 ? 'ok' : 'debt') + '"><div class="eh-top">' + icon('wallet') + '<span>' + (d.balance > 0 ? 'Sizga to\'lanishi kerak' : d.balance < 0 ? 'Oldindan to\'langan' : 'Hisob-kitob yopilgan') + '</span></div>' +
    '<div class="eh-val num">' + fmt(Math.abs(d.balance)) + ' so\'m</div></div>' +
    '<div class="stat-cards"><div class="scard"><div class="sc-l">Jami yetkazilgan</div><div class="sc-v num">' + fmt(d.bought) + '</div></div>' +
    '<div class="scard"><div class="sc-l">To\'langan</div><div class="sc-v num" style="color:var(--success-strong)">' + fmt(d.paid) + '</div></div></div>' +
    '<div class="panel"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('download') + '</span><div class="p-title">Yetkazilgan xomashyo</div></div></div>' +
    (d.receipts.map(r => '<div class="li-row"><div><b>Kirim #' + r.id + '</b> · ' + r.t + '<div class="sub muted">' +
      r.items.map(i => esc(i.name) + ' ' + fq(i.qty) + ' ' + esc(i.unit) + (i.unit_price != null ? ' × ' + fmt(i.unit_price) : '')).join(', ') + '</div></div>' +
      '<b class="num">' + (r.total == null ? '<span class="badge b-warn nodot">narx kutilmoqda</span>' : fmt(r.total)) + '</b></div>').join('') || '<div class="empty">Kirim yo\'q</div>') + '</div>' +
    '<div class="panel" style="margin-top:12px"><div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('cash') + '</span><div class="p-title">To\'lovlar</div></div></div>' +
    (d.payments.map(p => '<div class="li-row"><div>' + p.t + '<div class="sub muted">' + esc(p.note) + '</div></div><b class="num" style="color:var(--success-strong)">' + fmt(p.amount) + '</b></div>').join('') || '<div class="empty">To\'lov yo\'q</div>') + '</div></div>';
  $('btnRefresh').onclick = fDealer;
}

/* ==========================================================
   XODIM SAHIFASIGA DAVOMAT BLOKI (renderEmployee dan keyin)
   ========================================================== */
async function fEmpExtra() {
  let d, feed;
  try { d = await api('/me/attendance'); feed = (await api('/me/feed')).items; } catch (e) { return; }
  const w = document.querySelector('.wrap'); if (!w) return;
  const oldTx = $('empTxs'); if (oldTx && oldTx.closest('.panel')) oldTx.closest('.panel').remove();
  const box = document.createElement('div');
  box.className = 'panel';
  box.style.marginBottom = '12px';
  box.innerHTML = '<div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('clock') + '</span><div><div class="p-title">Bugungi davomat</div>' +
    '<div class="p-sub">Ish joyidagi QR kodni skanerlab keldi/ketdi belgilang</div></div></div></div>' +
    (d.today.length ? d.today.map(r => '<div class="li-row"><span>Keldi <b class="num">' + r.i + '</b></span><span>Ketdi <b class="num">' + (r.o || '…') + '</b></span></div>').join('') : '<div class="muted sm">Bugun hali belgilanmagan</div>') +
    '<div class="muted sm" style="margin-top:8px">Shu oy: <b>' + d.worked_days + '</b> kun ishlangan · davomat bo\'yicha hisoblangan <b>' + fmt(d.accrued_uzs) + ' so\'m</b></div>' +
    (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData ? '<button class="btn big" id="empScan" style="margin-top:12px">' + icon('camera', 's') + ' QR kodni skanerlash</button>' : '');
  w.insertBefore(box, w.children[1] || null);
  if ($('empScan')) $('empScan').onclick = () => { location.href = '/davomat?scan=1'; };

  // Kelgan kunlari (shu oy)
  const days = document.createElement('div');
  days.className = 'panel'; days.style.marginBottom = '12px';
  days.innerHTML = '<div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('calendar') + '</span><div><div class="p-title">Kelgan kunlarim</div><div class="p-sub">' + MONTHS_UZ[+d.month.slice(5) - 1] + ' · ' + d.worked_days + ' kun</div></div></div></div>' +
    (d.days.length ? d.days.map(x => '<div class="li-row"><div><b>' + x.d.slice(8) + '.' + x.d.slice(5, 7) + '</b><div class="sub muted">' + x.rows.map(r => r.i + ' → ' + (r.o || '…')).join(', ') + '</div></div>' +
      '<b class="num" style="color:var(--success-strong)">' + (x.frac >= 1 ? '1 kun' : x.frac.toFixed(2) + ' kun') + '</b></div>').join('') : '<div class="muted sm">Bu oy hali davomat yo\'q</div>');
  box.after(days);

  // Barcha amaliyotlar — xabarlar ko'rinishida
  const msg = e => {
    const mk = (cls, ic, title, sub) => '<div style="display:flex;gap:10px;margin:8px 0"><div class="m-icon" style="margin:0;width:34px;height:34px;flex:none">' + icon(ic, 's') + '</div>' +
      '<div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:14px;padding:8px 12px;flex:1"><div style="font-weight:600">' + title + '</div>' +
      (sub ? '<div class="sub muted">' + sub + '</div>' : '') + '<div class="sub muted" style="text-align:right">' + e.t + '</div></div></div>';
    if (e.k === 'in') return mk('', 'check', 'Ishga keldingiz', '');
    if (e.k === 'out') { const h = Math.floor(e.hours), m = Math.round((e.hours - h) * 60); return mk('', 'clock', 'Ishdan ketdingiz', 'Ishlagan vaqt: ' + h + ' soat ' + m + ' daqiqa'); }
    if (e.k === 'avans') return mk('', 'wallet', 'Avans berildi: <span style="color:var(--danger-strong)">−' + fmt(e.amount) + ' so\'m</span>', (e.note ? esc(e.note) + ' · ' : '') + (e.by ? esc(e.by) : ''));
    return mk('', 'wallet', 'Oylik hisoblandi: <span style="color:var(--success-strong)">+' + fmt(e.amount) + ' so\'m</span>', (e.note ? esc(e.note) : ''));
  };
  const fp = document.createElement('div');
  fp.className = 'panel';
  fp.innerHTML = '<div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('history') + '</span><div><div class="p-title">Xabarlar</div><div class="p-sub">Siz bilan bo\'lgan barcha amaliyotlar</div></div></div></div>' +
    (feed.length ? '<div style="max-height:480px;overflow-y:auto">' + feed.map(msg).join('') + '</div>' : '<div class="empty">Hali amaliyot yo\'q</div>');
  days.after(fp);
}

/* Boshqaruvdagi davomat jadvali uchun: xodimning oy bo'yicha tafsiloti */
async function fAttDetail(id, month, name, absent) {
  let a;
  try { a = await api('/attendance/employee/' + id + '?month=' + month); } catch (e) { return toast(e.message); }
  openModal('<h3>' + esc(name) + ' — ' + MONTHS_UZ[+month.slice(5) - 1] + ' ' + month.slice(0, 4) + '</h3>' +
    '<div class="stat-cards"><div class="scard"><div class="sc-l">Kelgan kun</div><div class="sc-v num" style="color:var(--success-strong)">' + fq(a.units) + '</div></div>' +
    '<div class="scard"><div class="sc-l">Kelmagan kun</div><div class="sc-v num" style="color:var(--danger-strong)">' + absent + '</div></div>' +
    '<div class="scard"><div class="sc-l">Davomatdan oylik</div><div class="sc-v num" style="font-size:16px">' + fmt(a.accrued_uzs) + '</div></div></div>' +
    '<div style="max-height:320px;overflow-y:auto;margin-top:10px">' +
    (a.days.map(d => '<div class="li-row"><div><b>' + d.d + '</b><div class="sub muted">' + d.rows.map(r => r.i + ' → ' + (r.o || '— (chiqish belgilanmagan)')).join(', ') + '</div></div>' +
      '<b class="num">' + (d.frac >= 1 ? '1 kun' : d.frac.toFixed(2) + ' kun') + (d.open ? ' ⚠' : '') + '</b></div>').join('') || '<div class="empty">Bu oyda davomat yo\'q</div>') + '</div>' +
    '<div class="modal-btns"><button class="btn ghost" id="dtClose">Yopish</button></div>', true);
  $('dtClose').onclick = closeModal;
}

window.FTABS = FTABS;
