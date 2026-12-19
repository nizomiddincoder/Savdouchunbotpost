const { q, getSettings } = require('./db');
const { sign } = require('./auth');
const { toggleAttendance, markAttendance, hhmm } = require('./attendance');
const { phoneKey, findByPhone } = require('./customers');

let started = false;
let botUsername = process.env.BOT_USERNAME || '';
let groupChatId = process.env.GROUP_CHAT_ID ? String(process.env.GROUP_CHAT_ID) : null;

const API = m => `https://api.telegram.org/bot${process.env.BOT_TOKEN}/${m}`;
const sleep = ms => new Promise(res => setTimeout(res, ms));

async function tg(method, body) {
  try {
    const r = await fetch(API(method), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(35000)
    });
    return await r.json();
  } catch (e) { console.error('tg:', e.message); }
}

function fmtUz(n) {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}
const fmtQty = n => String(Math.round(Number(n) * 1000) / 1000).replace('.', ',');
const getBotUsername = () => botUsername;

/* ===== Havolalar ===== */
// Telegram web_app tugmasi faqat https bilan ishlaydi; lokalda oddiy matnli havola beramiz
function portalButton(token, text) {
  const base = String(process.env.APP_URL || '').replace(/\/+$/, '');
  if (!base) return null;
  const url = base + '/?tk=' + encodeURIComponent(token);
  return /^https:/.test(base) ? { reply_markup: { inline_keyboard: [[{ text, web_app: { url } }]] } } : { _url: url };
}
async function sendPortal(chatId, text, token, btnText, extraRow) {
  const b = portalButton(token, btnText);
  const extra = extraRow ? [extraRow] : [];
  if (!b) return tg('sendMessage', { chat_id: chatId, text, ...(extra.length ? { reply_markup: { inline_keyboard: extra } } : {}) });
  if (b._url) return tg('sendMessage', { chat_id: chatId, ...(extra.length ? { reply_markup: { inline_keyboard: extra } } : {}), text: text + '\n\n🔗 ' + b._url });
  return tg('sendMessage', { chat_id: chatId, text, reply_markup: { inline_keyboard: [...b.reply_markup.inline_keyboard, ...extra] } });
}

/* ===== Bildirishnomalar ===== */
async function sendTo(chatId, text) {
  if (!process.env.BOT_TOKEN || !chatId) return;
  await tg('sendMessage', { chat_id: chatId, text });
}
// Egasiga (admin) xabar: shaxsiy chat, yo'q bo'lsa guruh
async function notifyAdmin(text) {
  if (!process.env.BOT_TOKEN) return;
  try {
    const st = await getSettings();
    const chat = st.admin_tg_chat_id || groupChatId;
    if (chat) await sendTo(chat, text);
  } catch (e) { console.error('notifyAdmin:', e.message); }
}
async function notifyDealer(dealerId, text) {
  try {
    const d = (await q('SELECT tg_chat_id FROM dealers WHERE id = $1', [dealerId])).rows[0];
    if (d && d.tg_chat_id) await sendTo(d.tg_chat_id, text);
  } catch (e) { console.error('notifyDealer:', e.message); }
}

function receiptText(r) {
  const lines = r.items.map(i => `• ${i.name} ×${i.qty} — ${fmtUz(i.line_total_uzs)} so'm`).join('\n');
  const pay = { naqd: '💵 Naqd', karta: '💳 Plastik karta', nasiya: '📝 Nasiya' }[r.payment_method] || '💵 Naqd';
  const oldDebt = Number(r.old_debt_uzs || 0);
  const debtInfo = oldDebt > 0
    ? `📌 Eski nasiya: ${fmtUz(oldDebt)} so'm\n` +
      (r.payment_method === 'nasiya'
        ? `🧾 Umumiy nasiya: ${fmtUz(Number(r.total_with_debt_uzs != null ? r.total_with_debt_uzs : r.total_uzs + oldDebt))} so'm\n`
        : '')
    : '';
  return `🧾 Chek #${String(r.receipt_no).padStart(6, '0')}\n` +
    `🕒 ${r.datetime_local}\n` +
    `👤 Sotuvchi: ${r.seller_name}\n` +
    `🧑 Xaridor: ${r.customer_name}\n${lines}\n` +
    `💰 Jami: ${fmtUz(r.total_uzs)} so'm\n` + debtInfo + pay;
}

async function notifySale(r) {
  if (!process.env.BOT_TOKEN) return;
  const text = receiptText(r);
  if (groupChatId) await tg('sendMessage', { chat_id: groupChatId, text });
  // Egasiga shaxsiy chatga ham (guruh bilan bir xil bo'lmasa)
  try {
    const st = await getSettings();
    if (st.admin_tg_chat_id && String(st.admin_tg_chat_id) !== String(groupChatId)) await sendTo(st.admin_tg_chat_id, text);
  } catch (e) { /* e'tiborsiz */ }
}

// Xaridorga o'z savdosi haqida shaxsiy xabar (xaridor botga /start bosgan bo'lsa)
async function notifyCustomerSale(customerId, r) {
  if (!process.env.BOT_TOKEN || !customerId) return;
  try {
    const c = (await q('SELECT tg_chat_id FROM customers WHERE id = $1', [customerId])).rows[0];
    if (c && c.tg_chat_id) await sendTo(c.tg_chat_id, receiptText(r));
  } catch (e) { console.error('notifyCustomerSale:', e.message); }
}

// Xodimga maosh harakati haqida shaxsiy xabar (xodim botga ulangan bo'lsa)
async function notifySalary(seller, tx) {
  if (!process.env.BOT_TOKEN || !seller || !seller.tg_chat_id) return;
  const bal = Number(tx.balance_uzs || 0);
  const head = tx.type === 'avans' ? '💸 Sizga avans berildi' : '💼 Oylik hisoblandi';
  const balLine = bal >= 0
    ? `💵 Sizga chiqadigan: ${fmtUz(bal)} so'm`
    : `⚠️ Siz qarzdor: ${fmtUz(-bal)} so'm`;
  await tg('sendMessage', {
    chat_id: seller.tg_chat_id,
    text: `${head}\n` +
      `💰 Summa: ${fmtUz(tx.amount_uzs)} so'm\n` +
      (tx.note ? `📝 Izoh: ${tx.note}\n` : '') +
      balLine
  });
}

async function notifyCancel(r, byName, reason) {
  if (!process.env.BOT_TOKEN || !groupChatId) return;
  await tg('sendMessage', {
    chat_id: groupChatId,
    text: `❌ Chek #${String(r.receipt_no).padStart(6, '0')} BEKOR QILINDI\n` +
      `🕒 ${r.datetime_local}\n` +
      `Bekor qilgan: ${byName}` + (reason ? `\nSabab: ${reason}` : '') + `\n` +
      `Summa: ${fmtUz(r.total_uzs)} so'm`
  });
}

/* ===== Botga kelgan xabarlar ===== */
// Telegram profilidan xaridor yaratadi (bazada qoladi); ism band bo'lsa raqam qo'shiladi
async function ensureCustomer(from, chatId) {
  const chat = String(chatId);
  const ex = (await q('SELECT id, name FROM customers WHERE tg_chat_id = $1', [chat])).rows[0];
  if (ex) return { ...ex, isNew: false };
  const base = [from.first_name, from.last_name].filter(Boolean).join(' ').trim() || from.username || 'Mijoz';
  for (let n = 0; n < 50; n++) {
    const name = n === 0 ? base : `${base} (${n + 1})`;
    try {
      const r = (await q(
        `INSERT INTO customers (name, tg_chat_id, tg_username) VALUES ($1, $2, $3) RETURNING id, name`,
        [name, chat, from.username || null])).rows[0];
      return { ...r, isNew: true };
    } catch (e) { if (e.code !== '23505') throw e; }
  }
  throw new Error('Xaridor yaratib bo\'lmadi');
}

/* ===== Xodim uchun «Davomat» tugmasi (pastki klaviatura) ===== */
// https bo'lsa «Davomat» tugmasi to'g'ridan-to'g'ri QR skanerni ochadi (Telegram Web App)
function empKb() {
  const base = String(process.env.APP_URL || '').replace(/\/+$/, '');
  const scan = /^https:/.test(base) ? { text: '📷 Davomat', web_app: { url: base + '/davomat?scan=1' } } : { text: '📷 Davomat' };
  return { keyboard: [[scan], [{ text: '💼 Kabinetim' }, { text: '💰 Oylik va avans' }], [{ text: '📅 Kelgan kunlarim' }]], resize_keyboard: true, is_persistent: true };
}
const sendEmpKeyboard = chatId => tg('sendMessage', { chat_id: chatId, text: 'Menyu 👇\nIshga kelganda va ketganda «📷 Davomat» tugmasini bosib, ish joyidagi QR kodni skanerlang.', reply_markup: empKb() });

const empByChat = async chatId => (await q('SELECT id, name, is_active FROM sellers WHERE tg_chat_id = $1 AND is_system = false', [String(chatId)])).rows[0];
const NOT_EMP = '❌ Siz xodim sifatida ulanmagansiz. Rahbaringiz bergan xodim havolasini bosing.';

async function empCabinet(m) {
  const e = await empByChat(m.chat.id);
  if (!e) return tg('sendMessage', { chat_id: m.chat.id, text: NOT_EMP });
  return sendPortal(m.chat.id, `${e.name}, kabinetingizni ochish uchun tugmani bosing 👇\nKelgan kunlaringiz, oylik, avans va barcha amaliyotlar shu yerda.`,
    await sign({ role: 'seller', id: e.id, name: e.name }), '💼 Mening kabinetim');
}

async function empMoney(m) {
  const e = await empByChat(m.chat.id);
  if (!e) return tg('sendMessage', { chat_id: m.chat.id, text: NOT_EMP });
  const s = (await q(`SELECT coalesce(sum(amount_uzs) FILTER (WHERE type='oylik'),0) AS o, coalesce(sum(amount_uzs) FILTER (WHERE type='avans'),0) AS a FROM employee_tx WHERE seller_id = $1`, [e.id])).rows[0];
  const last = (await q(`SELECT type, amount_uzs, note, to_char(created_at AT TIME ZONE 'Asia/Tashkent', 'DD.MM HH24:MI') AS t FROM employee_tx WHERE seller_id = $1 ORDER BY id DESC LIMIT 6`, [e.id])).rows;
  const bal = Number(s.o) - Number(s.a);
  return tg('sendMessage', { chat_id: m.chat.id, text: '💰 Oylik va avans\n\n' +
    `Hisoblangan oylik: ${fmtUz(Number(s.o))} so'm\nOlingan avans: ${fmtUz(Number(s.a))} so'm\n` +
    (bal >= 0 ? `Sizga chiqadigan: ${fmtUz(bal)} so'm` : `Qarzingiz: ${fmtUz(-bal)} so'm`) +
    (last.length ? '\n\nOxirgi amaliyotlar:\n' + last.map(t => `• ${t.t} — ${t.type === 'avans' ? 'Avans −' : 'Oylik +'}${fmtUz(Number(t.amount_uzs))}${t.note ? ' (' + t.note + ')' : ''}`).join('\n') : '') });
}

async function empDays(m) {
  const e = await empByChat(m.chat.id);
  if (!e) return tg('sendMessage', { chat_id: m.chat.id, text: NOT_EMP });
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' }).slice(0, 7);
  const a = await require('./attendance').monthAccrual(e.id, month);
  const lines = a.days.slice().reverse().map(d => `• ${d.d.slice(8)}.${d.d.slice(5, 7)}: ${d.rows.map(r => r.i + ' → ' + (r.o || '…')).join(', ')}`);
  return tg('sendMessage', { chat_id: m.chat.id, text: `📅 Shu oy kelgan kunlaringiz: ${a.worked_days} kun\nDavomatdan hisoblangan oylik: ${fmtUz(a.accrued_uzs)} so'm\n\n` + (lines.join('\n') || 'Bu oy hali davomat yo\'q') });
}

// Xodimga xabar (masalan, veb orqali davomat belgilanganda)
async function notifyEmployee(sellerId, text) {
  try {
    const s = (await q('SELECT tg_chat_id FROM sellers WHERE id = $1', [sellerId])).rows[0];
    if (s && s.tg_chat_id) await sendTo(s.tg_chat_id, text);
  } catch (e) { console.error('notifyEmployee:', e.message); }
}

async function sendAttendanceScan(m) {
  const chatId = m.chat.id;
  const emp = (await q('SELECT id, name, is_active FROM sellers WHERE tg_chat_id = $1 AND is_system = false', [String(chatId)])).rows[0];
  if (!emp) return tg('sendMessage', { chat_id: chatId, text: '❌ Siz xodim sifatida ulanmagansiz. Rahbaringiz bergan xodim havolasini bosing.' });
  if (!emp.is_active) return tg('sendMessage', { chat_id: chatId, text: '❌ Hisobingiz o\'chirilgan.' });
  const base = String(process.env.APP_URL || '').replace(/\/+$/, '');
  if (/^https:/.test(base)) {
    return tg('sendMessage', { chat_id: chatId, text: '📷 QR kodni skanerlash uchun tugmani bosing, so\'ng kamerani ish joyidagi «KIRISH» yoki «CHIQISH» QR kodiga qarating.',
      reply_markup: { inline_keyboard: [[{ text: '📷 QR kodni skanerlash', web_app: { url: base + '/davomat?scan=1' } }]] } });
  }
  return tg('sendMessage', { chat_id: chatId, text: 'ℹ️ Skaner internetdagi (https) manzilda ishlaydi. Hozircha ish joyidagi QR kodni telefon kamerasi bilan skanerlang.' });
}

// Botdan oddiy matn yozgan mijoz/lead xabari — adminning «Xabarlar» bo'limiga tushadi
async function saveIncoming(m) {
  const chat = String(m.chat.id), text = (m.text || '').trim();
  if (!text || text.startsWith('/')) return false;
  const c = (await q('SELECT id, name FROM customers WHERE tg_chat_id = $1', [chat])).rows[0];
  const l = c ? null : (await q('SELECT id, name FROM leads WHERE tg_chat_id = $1 AND is_deleted = false ORDER BY id DESC LIMIT 1', [chat])).rows[0];
  const who = c || l;
  if (!who) return false;
  const col = c ? 'customer_id' : 'lead_id';
  const recent = (await q(`SELECT 1 FROM messages WHERE ${col} = $1 AND direction = 'in' AND created_at > now() - interval '30 minutes' LIMIT 1`, [who.id])).rows[0];
  await q(`INSERT INTO messages (${col}, direction, text) VALUES ($1, 'in', $2)`, [who.id, text.slice(0, 3000)]);
  notifyAdmin('💬 ' + who.name + ':\n' + text.slice(0, 300) + '\n\n«Xabarlar» bo\'limida javob bering.').catch(() => {});
  if (!recent) await tg('sendMessage', { chat_id: m.chat.id, text: '✅ Xabaringiz yetkazildi. Tez orada javob beramiz.' });
  return true;
}
const sendText = async (chatId, text) => { const r = await tg('sendMessage', { chat_id: chatId, text }); return !!(r && r.ok); };

async function handleStart(m, payload) {
  const chatId = m.chat.id;

  // Xodim havolasi: e_<token>
  if (payload.startsWith('e_')) {
    const s = (await q('SELECT id, name FROM sellers WHERE tg_token = $1 AND is_system = false', [payload.slice(2)])).rows[0];
    if (!s) return tg('sendMessage', { chat_id: chatId, text: '❌ Havola yaroqsiz yoki eskirgan. Rahbaringizdan yangisini so\'rang.' });
    await q('UPDATE sellers SET tg_chat_id = $1 WHERE id = $2', [String(chatId), s.id]);
    return sendPortal(chatId,
      `✅ ${s.name}, siz xodim sifatida ulandingiz!\n\nIshga kelganda va ketganda ish joyidagi QR kodni skanerlang (telefon kamerasi yoki pastdagi «📷 Davomat» tugmasi) — davomatingiz belgilanadi.`,
      await sign({ role: 'seller', id: s.id, name: s.name }), '💼 Mening oyligim').then(() => sendEmpKeyboard(chatId));
  }

  // Diler havolasi: d_<token>
  if (payload.startsWith('d_')) {
    const d = (await q('SELECT id, name FROM dealers WHERE tg_token = $1 AND is_deleted = false', [payload.slice(2)])).rows[0];
    if (!d) return tg('sendMessage', { chat_id: chatId, text: '❌ Havola yaroqsiz yoki eskirgan.' });
    await q('UPDATE dealers SET tg_chat_id = $1 WHERE id = $2', [String(chatId), d.id]);
    return sendPortal(chatId,
      `✅ ${d.name}, siz diler sifatida ulandingiz!\n\nBizga yetkazgan xomashyolaringiz va hisob-kitoblar haqida shu yerda xabar olasiz.`,
      await sign({ role: 'dealer', id: d.id, name: d.name }), '📦 Kirimlar va hisob');
  }

  // Davomat QR: ain_<token> (kirish), aout_<token> (chiqish); eski att_<token> — almashtirib turadi
  const attM = payload.match(/^(att|ain|aout)_(.+)$/);
  if (attM) {
    const st = await getSettings();
    if (attM[2] !== st.attendance_token) return tg('sendMessage', { chat_id: chatId, text: '❌ QR kod eskirgan. Yangi QR kodni skanerlang.' });
    const s = (await q('SELECT id, name, is_active FROM sellers WHERE tg_chat_id = $1 AND is_system = false', [String(chatId)])).rows[0];
    if (!s) return tg('sendMessage', { chat_id: chatId, text: '❌ Siz xodim sifatida ulanmagansiz. Rahbaringiz bergan xodim havolasini bosing.' });
    if (!s.is_active) return tg('sendMessage', { chat_id: chatId, text: '❌ Hisobingiz o\'chirilgan.' });
    if (attM[1] !== 'att') {
      const k = await markAttendance(s.id, attM[1] === 'ain' ? 'in' : 'out');
      if (k.action === 'already_in') return tg('sendMessage', { chat_id: chatId, text: `ℹ️ Siz allaqachon ishdasiz (keldingiz: ${hhmm(k.since)}).\nKetayotganda «CHIQISH» QR kodini skanerlang.` });
      if (k.action === 'no_in') return tg('sendMessage', { chat_id: chatId, text: '⚠️ Ishga kelganingiz belgilanmagan. Avval «KIRISH» QR kodini skanerlang.' });
      if (k.action === 'in') return tg('sendMessage', { chat_id: chatId, text: `✅ ${s.name}, ishga keldingiz!\n🕒 ${hhmm(k.at)}\nIsh kuningiz muvaffaqiyatli o'tsin 💪` });
      const hh = Math.floor(k.hours), mi = Math.round((k.hours - hh) * 60);
      return tg('sendMessage', { chat_id: chatId, text: `👋 ${s.name}, ishdan ketdingiz.\n🕒 Keldi: ${hhmm(k.since)} → Ketdi: ${hhmm(k.at)}\n⏱ Ishlagan vaqt: ${hh} soat ${mi} daqiqa` });
    }
    const r = await toggleAttendance(s.id);
    if (r.action === 'dup') return tg('sendMessage', { chat_id: chatId, text: `ℹ️ Davomat hozirgina belgilangan (${hhmm(r.at)}).` });
    if (r.action === 'in') {
      return tg('sendMessage', { chat_id: chatId, text: `✅ ${s.name}, ishga keldingiz!\n🕒 ${hhmm(r.at)}\nIsh kuningiz muvaffaqiyatli o'tsin 💪` });
    }
    const h = Math.floor(r.hours), mm = Math.round((r.hours - h) * 60);
    return tg('sendMessage', { chat_id: chatId, text: `👋 ${s.name}, ishdan ketdingiz.\n🕒 Keldi: ${hhmm(r.since)} → Ketdi: ${hhmm(r.at)}\n⏱ Ishlagan vaqt: ${h} soat ${mm} daqiqa` });
  }

  // Boshqa hamma — xaridor
  // Mavjud xodim/diler o'z sahifasini ko'radi (ularga xaridor yozuvi yaratilmaydi)
  const emp = (await q('SELECT id, name FROM sellers WHERE tg_chat_id = $1 AND is_system = false', [String(chatId)])).rows[0];
  if (emp) {
    return sendPortal(chatId, `Assalomu alaykum, ${emp.name}! Oyligingizni ko'rish uchun tugmani bosing 👇`,
      await sign({ role: 'seller', id: emp.id, name: emp.name }), '💼 Mening oyligim').then(() => sendEmpKeyboard(chatId));
  }
  const dl = (await q('SELECT id, name FROM dealers WHERE tg_chat_id = $1 AND is_deleted = false', [String(chatId)])).rows[0];
  if (dl) {
    return sendPortal(chatId, `Assalomu alaykum, ${dl.name}! Hisob-kitobingizni ko'rish uchun tugmani bosing 👇`,
      await sign({ role: 'dealer', id: dl.id, name: dl.name }), '📦 Kirimlar va hisob');
  }
  const chat = String(chatId);
  const c = (await q('SELECT id, name, phone FROM customers WHERE tg_chat_id = $1', [chat])).rows[0];
  if (c) {
    // Admin keyinroq shu raqamni diler qilib kiritgan bo'lsa — avtomatik diler hisobiga o'tadi
    if (c.phone) { const dl2 = await findDealerByPhone(c.phone); if (dl2) return linkDealer(chatId, dl2); }
    await sendPortal(chatId, `Assalomu alaykum, ${c.name}! Xaridlaringiz va hisobingizni ko'rish uchun tugmani bosing 👇`,
      await sign({ role: 'customer', id: c.id, name: c.name }), '🛍️ Mening xaridlarim');
    if (!c.phone) return tg('sendMessage', { chat_id: chatId, text: '📱 Hisobingizni to\'liq ochish uchun telefon raqamingizni yuboring (pastdagi tugma).', reply_markup: CONTACT_KB });
    return;
  }
  // Yangi odam: admin leaddan xaridor yaratgan bo'lsa — hisobiga bog'lanadi
  if (await claimFromLead(chatId)) return;
  const lead = (await q('SELECT id FROM leads WHERE tg_chat_id = $1 AND is_deleted = false ORDER BY id DESC LIMIT 1', [chat])).rows[0];
  if (lead) return tg('sendMessage', { chat_id: chatId, text: '✅ Arizangiz qabul qilingan. Administrator tez orada siz bilan telefon orqali bog\'lanadi.', reply_markup: { remove_keyboard: true } });
  // Ro'yxatdan o'tish: avval ism, keyin telefon
  regState.set(chat, { step: 'name' });
  return tg('sendMessage', { chat_id: chatId, text: 'Assalomu alaykum! 👋 Ro\'yxatdan o\'tish uchun ism familiyangizni yozing:', reply_markup: { remove_keyboard: true } });
}

// Telefon raqami bo'yicha diler izlash (admin dilerni raqami bilan kiritgan bo'ladi)
async function findDealerByPhone(phone) {
  const key = phoneKey(phone);
  if (key.length < 9) return null;
  return (await q(`SELECT id, name FROM dealers WHERE is_deleted = false
    AND right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), length($1)) = $1 LIMIT 1`, [key])).rows[0] || null;
}

// Avtomatik yaratilgan bo'sh xaridor yozuvi (xarid, qarz, to'lov yo'q) — o'chiriladi
const dropEmptyCustomer = chat => q(`DELETE FROM customers WHERE tg_chat_id = $1 AND debt_uzs = 0
  AND NOT EXISTS (SELECT 1 FROM sales s WHERE s.customer_id = customers.id)
  AND NOT EXISTS (SELECT 1 FROM customer_payments p WHERE p.customer_id = customers.id)`, [chat]);

// Diler telefon raqami bo'yicha topildi — shu Telegram hisobi diler hisobiga bog'lanadi
async function linkDealer(chatId, d) {
  const chat = String(chatId);
  await q('UPDATE dealers SET tg_chat_id = $1 WHERE id = $2', [chat, d.id]);
  await dropEmptyCustomer(chat);
  return sendPortal(chatId, `Assalomu alaykum, ${d.name}! Siz diler sifatida tizimga kirdingiz ✅\n\nYetkazgan xomashyolaringiz va hisob-kitoblaringizni shu yerda ko'rasiz.`,
    await sign({ role: 'dealer', id: d.id, name: d.name }), '📦 Kirimlar va hisob');
}

const CONTACT_KB = { keyboard: [[{ text: '📱 Telefon raqamni yuborish', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true };

const regState = new Map();   // chatId -> { step: 'name' | 'phone', name }
const RM_KB = { remove_keyboard: true };

// Adminga lead haqida xabar
function notifyNewLead(name, phone, username) {
  return notifyAdmin('🆕 Yangi lead (Telegram bot)\n👤 ' + name + '\n📞 ' + phone + (username ? '\n@' + username : '') + '\nLeadlar bo\'limida ko\'ring va mijozga qo\'ng\'iroq qiling.').catch(() => {});
}

// Xaridor yaratilganda (leaddan yoki qo'lda) — botdagi odam xaridor hisobiga bog'lanadi, barcha tarix ko'rinadi
async function welcomeCustomer(chatId, c) {
  return sendPortal(chatId, `Assalomu alaykum, ${c.name}! Siz mijozlar ro'yxatiga qo'shildingiz 🎉\nBarcha xaridlaringiz tarixi va hisobingiz shu yerda ko'rinadi 👇`,
    await sign({ role: 'customer', id: c.id, name: c.name }), '🛍️ Mening xaridlarim');
}

// Lead egasi (botdagi odam) uchun xaridor yaratilgan bo'lsa — bog'laydi
async function claimFromLead(chatId) {
  const chat = String(chatId);
  const l = (await q('SELECT id, phone, customer_id, tg_username FROM leads WHERE tg_chat_id = $1 AND is_deleted = false ORDER BY id DESC LIMIT 1', [chat])).rows[0];
  if (!l) return false;
  let c = null;
  if (l.customer_id) c = (await q('SELECT id, name, tg_chat_id FROM customers WHERE id = $1', [l.customer_id])).rows[0];
  if (!c && l.phone) {
    const f = await findByPhone(require('./db').pool, l.phone);
    if (f) c = (await q('SELECT id, name, tg_chat_id FROM customers WHERE id = $1', [f.id])).rows[0];
  }
  if (!c || (c.tg_chat_id && c.tg_chat_id !== chat)) return false;
  await q('UPDATE customers SET tg_chat_id = $1, tg_username = coalesce($2, tg_username) WHERE id = $3', [chat, l.tg_username, c.id]);
  await q('UPDATE leads SET customer_id = coalesce(customer_id, $1) WHERE id = $2', [c.id, l.id]);
  await welcomeCustomer(chatId, c);
  return true;
}

async function createBotLead(m, name, phone) {
  const chat = String(m.chat.id), key = phoneKey(phone), un = (m.from && m.from.username) || null;
  const ex = (await q(`SELECT id FROM leads WHERE is_deleted = false AND stage NOT IN ('won','lost')
    AND right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), length($1)) = $1 LIMIT 1`, [key])).rows[0];
  if (ex) await q('UPDATE leads SET tg_chat_id = $1, tg_username = $2, updated_at = now() WHERE id = $3', [chat, un, ex.id]);
  else {
    const r = (await q(`INSERT INTO leads (name, phone, source, stage, note, tg_chat_id, tg_username)
      VALUES ($1, $2, 'telegram', 'new', 'Telegram bot orqali ro''yxatdan o''tdi', $3, $4) RETURNING id`, [name, phone, chat, un])).rows[0];
    await q(`INSERT INTO lead_log (lead_id, from_stage, to_stage, by_name) VALUES ($1, NULL, 'new', 'bot')`, [r.id]);
  }
  notifyNewLead(name, phone, un);
  return tg('sendMessage', { chat_id: m.chat.id, text: `✅ Rahmat, ${name}! Arizangiz qabul qilindi.\nAdministrator tez orada siz bilan telefon orqali bog'lanadi.`, reply_markup: RM_KB });
}

// Foydalanuvchi telefon raqamini yubordi (Telegram o'zi tasdiqlaydi):
// diler bo'lsa — diler hisobi; bazadagi xaridor bo'lsa — xaridor hisobi (tarix bilan); aks holda — LEAD sifatida adminga tushadi
async function handleContact(m) {
  const chatId = m.chat.id, chat = String(chatId), ct = m.contact;
  if (!ct || String(ct.user_id) !== String(m.from && m.from.id)) {
    return tg('sendMessage', { chat_id: chatId, text: '❌ Faqat o\'zingizning raqamingizni yuboring (pastdagi tugma orqali).', reply_markup: CONTACT_KB });
  }
  const phone = '+' + String(ct.phone_number || '').replace(/\D/g, '');
  const st = regState.get(chat); regState.delete(chat);
  const prof = [m.from.first_name, m.from.last_name].filter(Boolean).join(' ').trim() || m.from.username || 'Mijoz';
  const name = (st && st.name) || prof;
  const d = await findDealerByPhone(phone);
  if (d) { await tg('sendMessage', { chat_id: chatId, text: '✅ Raqamingiz qabul qilindi', reply_markup: RM_KB }); return linkDealer(chatId, d); }
  const mine = (await q('SELECT id, name FROM customers WHERE tg_chat_id = $1', [chat])).rows[0];
  const f = await findByPhone(require('./db').pool, phone, mine ? mine.id : 0);
  if (f) {
    const o = (await q('SELECT id, name, tg_chat_id FROM customers WHERE id = $1', [f.id])).rows[0];
    if (o && !o.tg_chat_id && !mine) {
      await q('UPDATE customers SET tg_chat_id = $1, tg_username = $2 WHERE id = $3', [chat, m.from.username || null, o.id]);
      await tg('sendMessage', { chat_id: chatId, text: '✅ Raqamingiz qabul qilindi', reply_markup: RM_KB });
      return welcomeCustomer(chatId, o);
    }
    return tg('sendMessage', { chat_id: chatId, text: 'ℹ️ Bu raqam boshqa hisobga bog\'langan. Do\'kon xodimiga murojaat qiling.', reply_markup: RM_KB });
  }
  if (mine) {
    await q('UPDATE customers SET phone = $1 WHERE id = $2', [phone, mine.id]);
    await tg('sendMessage', { chat_id: chatId, text: '✅ Raqamingiz saqlandi', reply_markup: RM_KB });
    return welcomeCustomer(chatId, mine);
  }
  // Bazada yo'q — lead
  return createBotLead(m, name, phone);
}

async function handleCallback(cb) {
  tg('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
}

async function handleMessage(m) {
  if (m.contact) return handleContact(m);
  const text = (m.text || '').trim();
  const rs = regState.get(String(m.chat.id));
  if (rs && !text.startsWith('/')) {
    if (rs.step === 'name') {
      const nm = text.replace(/\s+/g, ' ').slice(0, 80);
      if (nm.length < 2) return tg('sendMessage', { chat_id: m.chat.id, text: 'Ism familiyangizni yozing (kamida 2 harf):' });
      regState.set(String(m.chat.id), { step: 'phone', name: nm });
      return tg('sendMessage', { chat_id: m.chat.id, text: `Rahmat, ${nm}! Endi telefon raqamingizni yuboring — pastdagi tugmani bosing 👇`, reply_markup: CONTACT_KB });
    }
    return tg('sendMessage', { chat_id: m.chat.id, text: 'Telefon raqamingizni pastdagi «📱 Telefon raqamni yuborish» tugmasi orqali yuboring.', reply_markup: CONTACT_KB });
  }
  if (text.startsWith('/id')) return tg('sendMessage', { chat_id: m.chat.id, text: 'Chat ID: ' + m.chat.id });
  // Egasi: /admin <parol> — xabarlar shu chatga keladi
  if (text.startsWith('/admin')) {
    const pass = text.split(/\s+/)[1] || '';
    const { checkPin } = require('./auth');
    const st = await getSettings();
    const ok = (st.admin_password_hash && checkPin(pass, st.admin_password_hash)) || pass === (process.env.ADMIN_PASSWORD || 'admin123');
    if (!ok) return tg('sendMessage', { chat_id: m.chat.id, text: '❌ Parol xato. Format: /admin <parol>' });
    await q('UPDATE settings SET admin_tg_chat_id = $1 WHERE id = 1', [String(m.chat.id)]);
    return tg('sendMessage', { chat_id: m.chat.id, text: '✅ Bu chat endi egasi chati: kirim, savdo va xodim xabarlari shu yerga keladi.' });
  }
  if (/^(💼\s*)?kabinetim$/i.test(text)) return empCabinet(m);
  if (/^(💰\s*)?oylik va avans$/i.test(text)) return empMoney(m);
  if (/^(📅\s*)?kelgan kunlarim$/i.test(text)) return empDays(m);
  if (/^(📷\s*)?davomat$/i.test(text)) return sendAttendanceScan(m);
  if (text.startsWith('/start')) return handleStart(m, text.split(/\s+/)[1] || '');
  // Xaridor/lead yozgan oddiy matn — adminga yozishma sifatida boradi
  if (await saveIncoming(m)) return;
  // Boshqa har qanday xabar — o'z sahifasi tugmasini qaytaramiz
  return handleStart(m, '');
}

function initBot() {
  if (started) return;
  started = true;
  if (!process.env.BOT_TOKEN) { console.log('BOT_TOKEN yo\'q — bot ishlamaydi'); return; }
  (async () => {
    const me = await tg('getMe', {});
    if (me && me.ok) { botUsername = me.result.username; console.log('Bot:', '@' + botUsername); }
  })();
  let offset = 0;
  (async function loop() {
    while (true) {
      try {
        const r = await tg('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
        if (!r || !r.ok) { await sleep(5000); continue; }
        for (const u of r.result || []) {
          offset = u.update_id + 1;
          if (u.callback_query) { handleCallback(u.callback_query).catch(e => console.error('bot callback:', e.message)); continue; }
          const m = u.message;
          if (!m || (!m.text && !m.contact) || (m.chat.type !== 'private' && !(m.text || '').startsWith('/id'))) continue;
          handleMessage(m).catch(e => console.error('bot xabar:', e.message));
        }
      } catch (e) {
        console.error('bot loop:', e.message);
        await sleep(3000);
      }
    }
  })();
  console.log('Telegram bot ishlayapti. Guruh:', groupChatId || 'belgilanmagan');
}

module.exports = {
  initBot, notifySale, notifyCancel, notifySalary, notifyAdmin, notifyDealer, notifyEmployee, welcomeCustomer, sendTo, sendText, notifyCustomerSale,
  getBotUsername, handleMessage, handleCallback, fmtUz, fmtQty
};
