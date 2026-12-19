/* ==========================================================
   XABARLAR: mijozlar bilan bot orqali yozishma (admin)
   ========================================================== */
'use strict';
let CHAT_SEL = null, CHAT_TIMER = null, CHAT_LAST_UNREAD = 0;

// Boshqa joydan (masalan, xaridor qatoridan) suhbatni ochish
function openChat(key) { CHAT_SEL = key; goTab('messages'); }

FTABS.messages = async function (el) {
  clearInterval(CHAT_TIMER);
  el.innerHTML = pageHead('Xabarlar', 'Mijozlar bilan Telegram bot orqali yozishing — ular yozsa shu yerda ko\'rinadi',
    '<button class="btn" id="chNew">' + icon('plus', 's') + 'Yangi suhbat</button>') +
    '<div class="chat-wrap" id="chatWrap"><div class="chat-list panel" id="chList"></div><div class="chat-pane panel" id="chPane"></div></div>';
  let threads = [], cur = null, curCount = -1;

  const drawList = () => {
    $('chList').innerHTML = threads.length ? threads.map(t =>
      '<div class="chat-th' + (t.key === CHAT_SEL ? ' on' : '') + '" data-k="' + t.key + '">' + avatar(t.name, 38) +
      '<div class="chat-th-b"><div class="chat-th-top"><b>' + esc(t.name) + '</b><span class="sub muted">' + esc((t.t || '').slice(5)) + '</span></div>' +
      '<div class="chat-th-last sub muted">' + (t.last_dir === 'out' ? 'Siz: ' : '') + esc((t.last_text || '').slice(0, 60)) + '</div></div>' +
      (t.unread ? '<span class="nav-badge">' + t.unread + '</span>' : '') + '</div>').join('')
      : '<div class="empty" style="padding:30px 10px">' + icon('send') + 'Hali suhbat yo\'q.<br>«Yangi suhbat» tugmasini bosing yoki mijoz botga yozishini kuting.</div>';
  };

  const drawThread = (d, keepInput) => {
    const c = d.contact;
    const bubbles = d.messages.map(m => '<div class="chat-b ' + (m.dir === 'in' ? 'in' : 'out') + '"><div>' + esc(m.text).replace(/\n/g, '<br>') + '</div><div class="chat-t">' + esc(m.t.slice(5)) + (m.dir === 'out' && m.by ? ' · ' + esc(m.by) : '') + '</div></div>').join('');
    if (!keepInput || !$('chMsgs')) {
      $('chPane').innerHTML =
        '<div class="chat-head"><button class="icon-btn sm flat chat-back" id="chBack" aria-label="Orqaga">' + icon('arrowL', 's') + '</button>' + avatar(c.name, 38) +
        '<div style="flex:1;min-width:0"><b>' + esc(c.name) + '</b><div class="sub muted">' + esc(c.phone || 'telefon yo\'q') + (c.debt > 0 ? ' · qarz ' + fmt(c.debt) + ' so\'m' : '') + '</div></div>' +
        (c.kind === 'c' ? '<button class="btn ghost sm" id="chHist">' + icon('history', 's') + 'Tarix</button>' : '') + '</div>' +
        '<div class="chat-msgs" id="chMsgs"></div>' +
        (c.has_bot ? '<form class="chat-form" id="chForm"><textarea class="inp" id="chText" rows="1" placeholder="Xabar yozing… (Enter — yuborish)" maxlength="3000"></textarea><button class="btn" type="submit" id="chSend">' + icon('send', 's') + '</button></form>'
          : '<div class="ld-alert" style="margin:10px">' + icon('alert', 's') + '<span>Mijoz botga ulanmagan — xabar yuborib bo\'lmaydi. Telefon qiling' + (c.phone ? ': <b>' + esc(c.phone) + '</b>' : '') + '.</span></div>');
      $('chBack').onclick = () => { CHAT_SEL = null; $('chatWrap').classList.remove('show-pane'); drawList(); };
      if ($('chHist')) $('chHist').onclick = () => openCustomerHistory(+c.key.slice(1));
      if ($('chForm')) {
        const send = async () => {
          const v = $('chText').value.trim(); if (!v) return;
          $('chSend').disabled = true;
          try { await api('/chat/' + c.key + '/send', { method: 'POST', body: { text: v } }); $('chText').value = ''; await load(true); }
          catch (e) { toast(e.message); }
          $('chSend').disabled = false; if ($('chText')) $('chText').focus();
        };
        $('chForm').onsubmit = e => { e.preventDefault(); send(); };
        $('chText').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } };
        $('chText').focus();
      }
    }
    const box = $('chMsgs'), atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    box.innerHTML = bubbles || '<div class="muted sm" style="text-align:center;margin-top:30px">Hali xabar yo\'q — birinchi bo\'lib yozing</div>';
    if (atEnd || !keepInput || curCount !== d.messages.length) box.scrollTop = box.scrollHeight;
    curCount = d.messages.length;
  };

  const load = async (force) => {
    if (!$('chatWrap')) { clearInterval(CHAT_TIMER); return; }
    try {
      threads = (await api('/chat/threads')).threads;
      if (CHAT_SEL && !threads.find(t => t.key === CHAT_SEL) && !force && !cur) { /* yangi suhbat — ro'yxatda yo'q, lekin ochiladi */ }
      if (CHAT_SEL) {
        const d = await api('/chat/' + CHAT_SEL);
        const keep = cur === CHAT_SEL;
        cur = CHAT_SEL;
        $('chatWrap').classList.add('show-pane');
        drawThread(d, keep);
        threads = (await api('/chat/threads')).threads;   // o'qilgan deb belgilangach yangilaymiz
      } else { cur = null; $('chPane').innerHTML = '<div class="empty" style="margin:auto">' + icon('send') + 'Suhbatni tanlang</div>'; }
      drawList(); chatBadge();
    } catch (e) { toast(e.message); clearInterval(CHAT_TIMER); }
  };

  $('chList').onclick = e => { const t = e.target.closest('[data-k]'); if (t) { CHAT_SEL = t.dataset.k; cur = null; load(); } };
  $('chNew').onclick = async () => {
    openModal('<h3>Yangi suhbat</h3><div class="muted sm">Faqat botga ulangan xaridorlar bilan yozishish mumkin</div>' +
      '<input class="inp" id="cnQ" placeholder="Ism yoki telefon…" style="margin-top:10px" autocomplete="off"><div id="cnList" style="max-height:300px;overflow-y:auto;margin-top:8px"></div>' +
      '<div class="modal-btns"><button class="btn ghost" id="cnNo">Yopish</button></div>', true);
    $('cnNo').onclick = closeModal;
    const find = async () => {
      const r = (await api('/chat/contacts?q=' + encodeURIComponent($('cnQ').value))).contacts;
      $('cnList').innerHTML = r.map(c => '<div class="li-row sale-link" data-c="' + c.key + '"><div><b>' + esc(c.name) + '</b><div class="sub muted">' + esc(c.phone) + '</div></div>' + icon('send', 's') + '</div>').join('') || '<div class="empty">Topilmadi</div>';
    };
    let tm; $('cnQ').oninput = () => { clearTimeout(tm); tm = setTimeout(find, 200); };
    $('cnList').onclick = e => { const r = e.target.closest('[data-c]'); if (r) { closeModal(); CHAT_SEL = r.dataset.c; cur = null; load(); } };
    $('cnQ').focus(); find();
  };

  await load();
  CHAT_TIMER = setInterval(() => load(), 5000);
};

/* ----- Yon menyudagi o'qilmagan xabarlar belgisi ----- */
function chatBadge(n) {
  const btn = document.querySelector('#tabs [data-tab="messages"]'); if (!btn) return;
  let b = btn.querySelector('.nav-badge');
  if (n === undefined) { api('/chat/unread').then(d => chatBadge(d.count)).catch(() => {}); return; }
  if (n > 0) { if (!b) { b = document.createElement('span'); b.className = 'nav-badge'; btn.appendChild(b); } b.textContent = n; }
  else if (b) b.remove();
  if (n > CHAT_LAST_UNREAD && ADMIN_TAB !== 'messages') toast('💬 Yangi xabar keldi', true);
  CHAT_LAST_UNREAD = n;
}

// «Xabarlar» bo'limini yon menyuga qo'shamiz (Xaridorlardan keyin)
(function () {
  const i = ADMIN_TABS.findIndex(t => t[0] === 'customers');
  ADMIN_TABS.splice(i + 1, 0, ['messages', 'Xabarlar', 'chat', '#06B6D4']);
})();
setInterval(() => { if (typeof ME !== 'undefined' && ME && ME.role === 'admin' && typeof TOKEN !== 'undefined' && TOKEN) chatBadge(); }, 15000);
