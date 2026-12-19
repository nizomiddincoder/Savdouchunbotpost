/* ==========================================================
   AI tahlil: o'ng pastdagi doimiy tugma (admin uchun, har qaysi bo'limda)
   ========================================================== */
'use strict';
let AI_OPEN = false, AI_LOADED = false;
const AI_QUICK = ['Shu oy foyda qancha?', 'Savdo hisoboti', 'Qarzdorlar kim?', 'Qaysi mahsulot yaxshi sotilyapti?', 'Leadlar qayerdan ko\'p kelyapti?', 'Ombor holati'];

const aiFmt = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');

function aiMount() {
  if ($('aiFab')) return;
  const fab = document.createElement('button');
  fab.id = 'aiFab'; fab.className = 'ai-fab'; fab.setAttribute('aria-label', 'AI tahlil');
  fab.innerHTML = icon('ai') + '<span>AI</span>';
  fab.onclick = aiToggle;
  document.body.appendChild(fab);
  const box = document.createElement('div');
  box.id = 'aiBox'; box.className = 'ai-box'; box.hidden = true;
  box.innerHTML =
    '<div class="ai-head"><div class="ai-ttl">' + icon('ai') + '<div><b>AI tahlil</b><div class="sub" id="aiMode">Dastur tahlilchisi</div></div></div>' +
    '<button class="icon-btn sm flat" id="aiClose" aria-label="Yopish">' + icon('x', 's') + '</button></div>' +
    '<div class="ai-body" id="aiBody"></div>' +
    '<div class="ai-chips" id="aiChips">' + AI_QUICK.map(x => '<button class="ai-chip">' + esc(x) + '</button>').join('') + '</div>' +
    '<form class="ai-form" id="aiForm"><input class="inp" id="aiQ" placeholder="Savol bering: masalan, shu oy foyda qancha?" autocomplete="off" maxlength="300"><button class="btn" id="aiSend" type="submit">' + icon('send', 's') + '</button></form>';
  document.body.appendChild(box);
  $('aiClose').onclick = aiToggle;
  $('aiForm').onsubmit = e => { e.preventDefault(); const v = $('aiQ').value.trim(); if (v) aiAsk(v); };
  $('aiChips').onclick = e => { const b = e.target.closest('.ai-chip'); if (b) aiAsk(b.textContent); };
}

function aiUnmount() {
  ['aiFab', 'aiBox'].forEach(id => { const x = $(id); if (x) x.remove(); });
  AI_OPEN = false; AI_LOADED = false;
}

function aiMsg(who, html) {
  const b = $('aiBody'); if (!b) return null;
  const d = document.createElement('div');
  d.className = 'ai-msg ' + who; d.innerHTML = html;
  b.appendChild(d); b.scrollTop = b.scrollHeight;
  return d;
}

async function aiToggle() {
  AI_OPEN = !AI_OPEN;
  $('aiBox').hidden = !AI_OPEN;
  $('aiFab').classList.toggle('on', AI_OPEN);
  if (AI_OPEN && !AI_LOADED) {
    AI_LOADED = true;
    const w = aiMsg('bot', '<span class="muted">Ma\'lumotlar tahlil qilinmoqda…</span>');
    try {
      const d = await api('/ai/brief');
      $('aiMode').textContent = d.ai ? 'Claude AI' : 'Dastur tahlilchisi';
      w.innerHTML = '<b>Bugungi xulosa</b><br>' + d.items.map(x => '<div class="ai-li">' + aiFmt(x) + '</div>').join('') +
        '<div class="muted sm" style="margin-top:6px">Savol bering — hisobot tayyorlab beraman.</div>';
    } catch (e) { w.innerHTML = 'Tahlil yuklanmadi: ' + esc(e.message); AI_LOADED = false; }
  }
  if (AI_OPEN) setTimeout(() => $('aiQ') && $('aiQ').focus(), 50);
}

async function aiAsk(question) {
  $('aiQ').value = '';
  aiMsg('me', esc(question));
  const w = aiMsg('bot', '<span class="ai-dots"><i></i><i></i><i></i></span>');
  $('aiSend').disabled = true;
  try {
    const d = await api('/ai/ask', { method: 'POST', body: { question } });
    $('aiMode').textContent = d.ai ? 'Claude AI' : 'Dastur tahlilchisi';
    w.innerHTML = aiFmt(d.text);
  } catch (e) { w.innerHTML = 'Xato: ' + esc(e.message); }
  $('aiSend').disabled = false;
  const b = $('aiBody'); if (b) b.scrollTop = b.scrollHeight;
}

// Faqat admin kirgan bo'lsa ko'rsatamiz (sahifa qayta chizilsa ham tugma qoladi)
setInterval(() => {
  const admin = typeof ME !== 'undefined' && ME && ME.role === 'admin' && typeof TOKEN !== 'undefined' && TOKEN;
  if (admin) aiMount(); else if ($('aiFab')) aiUnmount();
}, 800);
