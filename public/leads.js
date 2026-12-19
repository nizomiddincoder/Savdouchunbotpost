/* ==========================================================
   LEADLAR: Kanban voronka + ro'yxat + boshqaruvdagi lead voronka
   ========================================================== */
const LD = { view: 'board', range: 'all', source: '', q: '', meta: null, dashRange: 'month' };
const LD_RANGES = [['today', 'Bugun'], ['week', 'Hafta'], ['month', 'Oy'], ['all', 'Hammasi']];

async function ldMeta() { if (!LD.meta) LD.meta = await api('/leads/meta'); return LD.meta; }
const ldStage = k => (LD.meta.stages.find(s => s.key === k) || { key: k, name: k, color: '#94A3B8' });
const ldSrc = k => (LD.meta.sources.find(s => s.key === k) || { key: k, name: k, color: '#94A3B8' });
const ldDate = d => d ? d.slice(8, 10) + '.' + d.slice(5, 7) : '';
const ldDT = x => { const d = new Date(x); return d.toLocaleDateString('ru-RU') + ' ' + d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); };
const ldTodayStr = () => new Date().toLocaleDateString('sv-SE');
const ldSeg = (id, items, cur) => '<div class="seg" id="' + id + '">' + items.map(s => '<button data-v="' + s[0] + '" class="' + (cur === s[0] ? 'on' : '') + '">' + s[1] + '</button>').join('') + '</div>';

function ldCard(l) {
  const so = ldSrc(l.source);
  return '<div class="ld-card" draggable="true" data-id="' + l.id + '">' +
    '<div class="ld-top"><b>' + esc(l.name) + '</b>' + (l.amount_uzs ? '<span class="ld-amt">' + fmt(l.amount_uzs) + '</span>' : '') + '</div>' +
    (l.phone ? '<div class="ld-ph">' + icon('phone', 's') + esc(l.phone) + '</div>' : '') +
    (l.note ? '<div class="ld-note">' + esc(l.note) + '</div>' : '') +
    '<div class="ld-foot"><span class="ld-src" style="--c:' + so.color + '">' + esc(so.name) + '</span>' +
    (l.customer_id ? '<span class="ld-ok" title="Xaridorga aylangan">' + icon('check', 's') + 'xaridor</span>' : '') +
    (l.next_contact && l.stage !== 'won' && l.stage !== 'lost' ? '<span class="ld-next' + (l.overdue ? ' over' : l.due_today ? ' today' : '') + '" title="Keyingi aloqa">' + icon('clock', 's') + ldDate(l.next_contact) + '</span>' : '') +
    '</div></div>';
}

function ldBoard(leads) {
  return '<div class="ld-board">' + LD.meta.stages.map(st => {
    const items = leads.filter(l => l.stage === st.key);
    const sum = items.reduce((a, l) => a + l.amount_uzs, 0);
    return '<div class="ld-col" data-stage="' + st.key + '"><div class="ld-colhead" style="--c:' + st.color + '">' +
      '<span class="ld-dot"></span><b>' + esc(st.name) + '</b><span class="ld-cnt">' + items.length + '</span></div>' +
      (sum ? '<div class="ld-colsum">' + fmt(sum) + " so'm</div>" : '') +
      '<div class="ld-cards">' + (items.map(ldCard).join('') || '<div class="ld-empty">Bo\'sh</div>') + '</div></div>';
  }).join('') + '</div>';
}

function ldList(leads) {
  if (!leads.length) return '<div class="panel"><div class="empty">' + icon('users') + 'Lead topilmadi</div></div>';
  return '<div class="panel"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Lead</th><th>Telefon</th><th>Manba</th><th>Bosqich</th><th class="r">Summa</th><th>Aloqa</th><th>Kelgan</th></tr></thead><tbody>' +
    leads.map(l => { const st = ldStage(l.stage), so = ldSrc(l.source);
      return '<tr class="clickable" data-id="' + l.id + '"><td><div class="t-name">' + avatar(l.name, 30) + '<b>' + esc(l.name) + '</b></div></td>' +
        '<td>' + esc(l.phone || '—') + '</td><td><span class="ld-src" style="--c:' + so.color + '">' + esc(so.name) + '</span></td>' +
        '<td><span class="ld-stage" style="--c:' + st.color + '">' + esc(st.name) + '</span></td>' +
        '<td class="r num">' + (l.amount_uzs ? fmt(l.amount_uzs) : '—') + '</td>' +
        '<td>' + (l.next_contact && l.stage !== 'won' && l.stage !== 'lost' ? '<span class="ld-next' + (l.overdue ? ' over' : l.due_today ? ' today' : '') + '">' + ldDate(l.next_contact) + '</span>' : '—') + '</td>' +
        '<td class="muted">' + esc(ldDT(l.created_at).slice(0, 10)) + '</td></tr>'; }).join('') +
    '</tbody></table></div></div>';
}

async function ldTab(el) {
  await ldMeta();
  const qs = '?range=' + LD.range + (LD.source ? '&source=' + LD.source : '') + (LD.q ? '&q=' + encodeURIComponent(LD.q) : '');
  const [d, st] = await Promise.all([api('/leads' + qs), api('/leads/stats?range=' + LD.range)]);
  const kpi = (l, v, c) => '<div class="ld-kpi"><div class="muted sm">' + l + '</div><div class="ld-kv"' + (c ? ' style="color:' + c + '"' : '') + '>' + v + '</div></div>';
  el.innerHTML = pageHead('Leadlar', 'Potentsial mijozlar va sotuv voronkasi',
      '<button class="btn ghost" id="ldHook">' + icon('send', 's') + 'Target ulash</button><button class="btn" id="ldNew">' + icon('plus', 's') + 'Yangi lead</button>') +
    '<div class="ld-kpis">' + kpi('Jami lead', st.total) + kpi('Jarayonda', st.active, '#F59E0B') + kpi('100% Zakaz', st.won, '#10B981') +
    kpi('Otkaz', st.lost, '#94A3B8') + kpi('Konversiya', String(st.conversion).replace('.', ',') + '%', 'var(--primary)') + '</div>' +
    ((st.overdue || st.today) ? '<div class="ld-alert">' + icon('clock', 's') + (st.today ? 'Bugun aloqa qilish kerak: <b>' + st.today + ' ta</b>' : '') +
      (st.overdue ? (st.today ? ' · ' : '') + '<span style="color:var(--danger-strong)">Muddati o\'tgan: <b>' + st.overdue + ' ta</b></span>' : '') + '</div>' : '') +
    '<div class="ld-bar">' + ldSeg('ldView', [['board', 'Kanban'], ['list', "Ro'yxat"], ['stats', 'Tahlil (manbalar)']], LD.view) + ldSeg('ldRange', LD_RANGES, LD.range) +
    '<select class="inp" id="ldSrc"><option value="">Barcha manbalar</option>' + LD.meta.sources.map(s => '<option value="' + s.key + '"' + (LD.source === s.key ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select>' +
    '<input class="inp" id="ldQ" placeholder="Ism, telefon yoki izoh…" value="' + esc(LD.q) + '" autocomplete="off"></div>' +
    '<div id="ldBody">' + (LD.view === 'board' ? ldBoard(d.leads) : LD.view === 'stats' ? ldAnalytics(st) : ldList(d.leads)) + '</div>';

  const reload = () => renderTab('leads');
  $('ldNew').onclick = () => ldModal(null, reload);
  $('ldHook').onclick = async () => {
    let i; try { i = await api('/hook/info'); } catch (e) { return toast(e.message); }
    const row = (t, v) => '<div style="margin:10px 0 2px" class="muted sm">' + t + '</div><div style="display:flex;gap:6px"><input class="inp" readonly value="' + esc(v) + '" style="flex:1;min-width:0" onclick="this.select()"><button class="btn ghost sm" data-copy="' + esc(v) + '">Nusxa</button></div>';
    openModal('<h3>Target (reklama) leadlarini ulash</h3>' +
      '<div class="muted sm">Reklamadan kelgan odam formani to\'ldirsa, u shu yerda <b>«Yangi»</b> bosqichida avtomatik paydo bo\'ladi va adminga Telegram\'da xabar boradi.</div>' +
      '<h4 class="sec-t">1-usul — Zapier / Make / Pabbly / sayt formasi (eng oson)</h4>' +
      '<div class="muted sm">Facebook Lead Ads → «Webhook (POST)» harakatiga quyidagi manzilni qo\'ying. Maydonlar: <b>name</b>, <b>phone</b>, ixtiyoriy <b>campaign</b>, <b>note</b>.</div>' + row('Webhook manzili (POST)', i.webhook_url) +
      '<h4 class="sec-t">2-usul — Meta (Facebook/Instagram) to\'g\'ridan-to\'g\'ri</h4>' +
      '<div class="muted sm">Meta Developers → App → Webhooks → Page → <b>leadgen</b>. Quyidagilarni kiriting; Railway Variables\'ga <b>META_PAGE_TOKEN</b> ham qo\'ying' + (i.meta_ready ? ' <span style="color:var(--success-strong)">(qo\'yilgan ✓)</span>' : ' <span style="color:var(--danger-strong)">(hali yo\'q)</span>') + '.</div>' +
      row('Callback URL', i.meta_url) + row('Verify token', i.meta_verify) +
      '<div class="modal-btns"><button class="btn ghost" id="hkRot">Kalitni yangilash</button><button class="btn" id="hkOk">Yopish</button></div>', true);
    $('hkOk').onclick = closeModal;
    $('hkRot').onclick = async () => { if (!(await askModal('Eski manzil ishlamay qoladi. Kalit yangilansinmi?', { okText: 'Yangilash' }))) return; await api('/hook/rotate', { method: 'POST' }); closeModal(); toast('Kalit yangilandi', true); };
    document.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => { navigator.clipboard.writeText(b.dataset.copy).then(() => toast('Nusxalandi', true)).catch(() => toast('Qo\'lda nusxalang')); });
  };
  $('ldView').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { LD.view = b.dataset.v; reload(); } };
  $('ldRange').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { LD.range = b.dataset.v; reload(); } };
  $('ldSrc').onchange = e => { LD.source = e.target.value; reload(); };
  let t; $('ldQ').oninput = e => { LD.q = e.target.value.trim(); clearTimeout(t); t = setTimeout(async () => { reload(); }, 450); };
  if (document.activeElement === document.body && LD.q) { const i = $('ldQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }

  el.onclick = e => {
    const c = e.target.closest('[data-id]');
    if (c && el.contains(c)) ldModal(+c.dataset.id, reload);
  };
  // Kanban: sudrab bosqichni almashtirish
  let dragId = null;
  el.ondragstart = e => { const c = e.target.closest && e.target.closest('.ld-card'); if (!c) return; dragId = +c.dataset.id; c.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(dragId)); } catch (x) { /* */ } };
  el.ondragend = () => { dragId = null; el.querySelectorAll('.drag,.over').forEach(x => x.classList.remove('drag', 'over')); };
  el.ondragover = e => { const col = e.target.closest && e.target.closest('.ld-col'); if (col && dragId) { e.preventDefault(); el.querySelectorAll('.ld-col.over').forEach(x => x !== col && x.classList.remove('over')); col.classList.add('over'); } };
  el.ondrop = async e => {
    const col = e.target.closest && e.target.closest('.ld-col'); if (!col || !dragId) return;
    e.preventDefault();
    const id = dragId, to = col.dataset.stage;
    const cur = d.leads.find(l => l.id === id);
    dragId = null;
    if (!cur || cur.stage === to) return el.ondragend();
    await ldMove(id, to, reload);
  };
}

async function ldMove(id, to, done) {
  let reason = '';
  if (to === 'lost') {
    const r = await askModal('Otkaz sababi', { input: true, placeholder: 'Masalan: narx qimmat (ixtiyoriy)', okText: 'Otkazga o\'tkazish' });
    if (r === null) return done && done();
    reason = r;
  }
  try { await api('/leads/' + id + '/stage', { method: 'POST', body: { stage: to, reason } }); } catch (e) { toast(e.message); }
  done && done();
}

async function ldModal(id, done) {
  await ldMeta();
  let L = { name: '', phone: '', source: 'phone', stage: 'new', note: '', amount_uzs: 0, assigned_name: '', next_contact: '' }, log = [], cust = null;
  if (id) {
    try { const r = await api('/leads/' + id); L = r.lead; log = r.log; cust = r.customer; } catch (e) { return toast(e.message); }
  }
  const f = (lbl, inner) => '<label class="auth-lbl" style="margin-top:10px">' + lbl + inner + '</label>';
  openModal('<h3>' + (id ? esc(L.name) : 'Yangi lead') + '</h3>' +
    f('Ism / kompaniya', '<input class="inp" id="lmName" value="' + esc(L.name) + '" autocomplete="off">') +
    '<div class="ld-row2">' + f('Telefon', '<input class="inp" id="lmPhone" inputmode="tel" placeholder="901234567" value="' + esc(L.phone || '') + '" autocomplete="off">') +
    f('Manba', '<select class="inp" id="lmSrc">' + LD.meta.sources.map(s => '<option value="' + s.key + '"' + (L.source === s.key ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select>') + '</div>' +
    '<div class="ld-row2">' + f('Bosqich', '<select class="inp" id="lmStage">' + LD.meta.stages.map(s => '<option value="' + s.key + '"' + (L.stage === s.key ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select>') +
    f('Taxminiy summa (so\'m)', '<input class="inp" id="lmAmt" inputmode="numeric" value="' + (L.amount_uzs ? fmt(L.amount_uzs) : '') + '" placeholder="0" autocomplete="off">') + '</div>' +
    '<div class="ld-row2">' + f('Keyingi aloqa sanasi', '<input class="inp" id="lmNext" type="date" value="' + esc(L.next_contact || '') + '">') +
    f('Mas\'ul xodim', '<input class="inp" id="lmAss" value="' + esc(L.assigned_name || '') + '" autocomplete="off">') + '</div>' +
    f('Izoh', '<textarea class="inp" id="lmNote" rows="3" style="resize:vertical">' + esc(L.note || '') + '</textarea>') +
    (id && cust ? '<div class="ld-linked">' + icon('check', 's') + 'Xaridor: <b>' + esc(cust.name) + '</b></div>' : '') +
    (id && L.stage === 'lost' && L.lost_reason ? '<div class="muted sm" style="margin-top:8px">Otkaz sababi: ' + esc(L.lost_reason) + '</div>' : '') +
    (id && log.length ? '<div class="ld-log"><div class="muted sm" style="margin-bottom:4px">Tarix</div>' + log.map(x =>
      '<div class="ld-logrow"><span>' + esc(x.from_stage ? ldStage(x.from_stage).name + ' → ' + ldStage(x.to_stage).name : 'Yaratildi: ' + ldStage(x.to_stage).name) + '</span><span class="muted">' + esc(ldDT(x.created_at)) + '</span></div>').join('') + '</div>' : '') +
    '<div class="modal-btns" style="flex-wrap:wrap">' +
    (id ? '<button class="btn ghost danger-t" id="lmDel">' + icon('trash', 's') + 'O\'chirish</button>' : '') +
    (id && !L.customer_id ? '<button class="btn ghost" id="lmConv">Xaridorga aylantirish</button>' : '') +
    '<button class="btn ghost" id="lmNo">Yopish</button><button class="btn" id="lmYes">Saqlash</button></div>', true);
  $('lmNo').onclick = closeModal;
  $('lmName').focus();
  $('lmAmt').oninput = e => { const n = e.target.value.replace(/\D/g, ''); e.target.value = n ? fmt(+n) : ''; };
  $('lmYes').onclick = async () => {
    const body = { name: $('lmName').value, phone: $('lmPhone').value, source: $('lmSrc').value, note: $('lmNote').value,
      amount_uzs: ($('lmAmt').value || '').replace(/\D/g, ''), next_contact: $('lmNext').value, assigned_name: $('lmAss').value };
    const stage = $('lmStage').value;
    try {
      if (id) {
        await api('/leads/' + id, { method: 'PATCH', body });
        if (stage !== L.stage) await api('/leads/' + id + '/stage', { method: 'POST', body: { stage } });
      } else await api('/leads', { method: 'POST', body: { ...body, stage } });
      closeModal(); toast('Saqlandi', true); done && done();
    } catch (e) { toast(e.message); }
  };
  if (id) {
    $('lmDel').onclick = async () => { if (await askModal('Lead o\'chirilsinmi?', { okText: 'O\'chirish', danger: true })) { try { await api('/leads/' + id, { method: 'DELETE' }); toast('O\'chirildi', true); done && done(); } catch (e) { toast(e.message); } } };
    if ($('lmConv')) $('lmConv').onclick = async () => {
      try { const r = await api('/leads/' + id + '/convert', { method: 'POST' }); closeModal(); toast(r.created ? 'Yangi xaridor yaratildi: ' + r.customer.name : 'Mavjud xaridorga bog\'landi: ' + r.customer.name, true); done && done(); }
      catch (e) { toast(e.message); }
    };
  }
}

FTABS.leads = ldTab;


/* ===== Manba tahlili (Leadlar → Tahlil va Boshqaruv uchun umumiy) ===== */
const ldPct = v => String(v).replace('.', ',') + '%';
const ldWeek = w => w.slice(8, 10) + '.' + w.slice(5, 7);

function ldSourceBars(s) {
  if (!s.sources.length) return '<div class="empty">' + icon('users') + 'Bu davrda lead yo\'q</div>';
  const top = s.sources[0];
  return '<div class="lds-top">Eng ko\'p lead: <b style="color:' + top.color + '">' + esc(top.name) + '</b> — ' + top.c + ' ta (' + ldPct(top.share) + ')</div>' +
    s.sources.map(x => '<div class="lds-row"><div class="lds-name"><span class="ld-dot" style="--c:' + x.color + '"></span>' + esc(x.name) + '</div>' +
      '<div class="lds-track"><div class="lds-fill" style="width:' + Math.max(3, x.share) + '%;background:' + x.color + '"></div></div>' +
      '<div class="lds-val"><b>' + x.c + '</b> <span class="muted">' + ldPct(x.share) + '</span></div></div>').join('');
}

function ldSourceCards(s) {
  if (!s.sources.length) return '';
  const best = s.sources.filter(x => x.c >= 3).sort((a, b) => b.conversion - a.conversion)[0];
  return '<div class="lds-cards">' + s.sources.map(x =>
    '<div class="lds-card" style="--c:' + x.color + '"><div class="lds-ch"><span class="ld-dot" style="--c:' + x.color + '"></span><b>' + esc(x.name) + '</b>' +
    (best && best.key === x.key ? '<span class="lds-best">Eng sifatli</span>' : '') + '</div>' +
    '<div class="lds-nums"><span class="lds-big">' + x.c + '<small> lead</small></span><span class="lds-won">' + x.won + ' zakaz</span></div>' +
    '<div class="lds-track" style="margin-top:8px"><div class="lds-fill" style="width:' + Math.min(100, x.conversion) + '%;background:' + x.color + '"></div></div>' +
    '<div class="lds-meta"><span>' + ldPct(x.conversion) + ' konversiya</span><b style="color:var(--success-strong)">' + (x.s ? fmt(x.s) + " so'm" : '—') + '</b></div></div>').join('') + '</div>';
}

function ldTrend(s) {
  const max = Math.max(...s.trend.map(t => t.total), 1);
  const srcs = LD.meta.sources;
  return '<div class="ldt-chart">' + s.trend.map(t => {
    const segs = srcs.filter(so => t.by[so.key]).map(so => '<div class="ldt-seg" style="height:' + Math.round(t.by[so.key] * 100 / max) + 'px;background:' + so.color + '" title="' + esc(so.name) + ': ' + t.by[so.key] + '"></div>').join('');
    return '<div class="ldt-col"><div class="ldt-val">' + (t.total || '') + '</div><div class="ldt-stack">' + segs + '</div><div class="ldt-lbl">' + ldWeek(t.w) + '</div></div>';
  }).join('') + '</div><div class="ldt-legend">' + srcs.map(so => '<span><span class="ld-dot" style="--c:' + so.color + '"></span>' + esc(so.name) + '</span>').join('') + '</div>';
}

function ldOps(s) {
  if (!s.operators.length) return '<div class="empty">' + icon('users') + 'Ma\'lumot yo\'q</div>';
  return '<table class="ldf-src"><thead><tr><th>Xodim</th><th class="r">Lead</th><th class="r">Jarayonda</th><th class="r">Zakaz</th><th class="r">Otkaz</th><th class="r">Konversiya</th></tr></thead><tbody>' +
    s.operators.map(o => '<tr><td><b>' + esc(o.name) + '</b></td><td class="r num">' + o.c + '</td><td class="r num">' + o.active + '</td><td class="r num" style="color:var(--success-strong)">' + o.won +
      '</td><td class="r num">' + o.lost + '</td><td class="r num"><b>' + ldPct(o.conversion) + '</b></td></tr>').join('') + '</tbody></table>';
}

function ldLostWhy(s) {
  if (!s.lost_reasons.length) return '<div class="empty">' + icon('users') + 'Otkaz yo\'q</div>';
  const max = Math.max(...s.lost_reasons.map(x => x.c), 1);
  return s.lost_reasons.map(x => '<div class="lds-row"><div class="lds-name">' + esc(x.reason) + '</div><div class="lds-track"><div class="lds-fill" style="width:' + Math.round(x.c * 100 / max) + '%;background:#94A3B8"></div></div><div class="lds-val"><b>' + x.c + '</b></div></div>').join('');
}

function ldAnalytics(s) {
  const p = (t, sub, body) => '<section class="panel" style="margin-bottom:14px"><div class="p-head"><div class="p-head-l"><div><div class="p-title">' + t + '</div>' + (sub ? '<div class="p-sub">' + sub + '</div>' : '') + '</div></div></div>' + body + '</section>';
  return p('Lead qayerdan kelmoqda?', 'Manbalar bo\'yicha leadlar soni, zakazga aylanishi va konversiya', '<div class="ldf-grid"><div>' + ldSourceBars(s) + '</div><div>' + ldSourceCards(s).replace('lds-cards', 'lds-cards two') + '</div></div>') +
    p('Haftalik dinamika', 'Oxirgi 8 hafta: har haftada kelgan leadlar manbalar kesimida', ldTrend(s)) +
    '<div class="ldf-grid">' + p('Xodimlar kesimida', 'Har bir xodimning leadlari va natijasi', ldOps(s)) + p('Otkaz sabablari', 'Nega mijozlar rad etmoqda', ldLostWhy(s)) + '</div>';
}

/* ===== Yon menyuga qo'shish ===== */
(function () {
  const origInit = fInit;
  fInit = function () {
    origInit();
    const at = ADMIN_TABS.findIndex(t => t[0] === 'customers');
    ADMIN_TABS.splice(at < 0 ? ADMIN_TABS.length : at, 0, ['leads', 'Leadlar', 'phone', '#F59E0B']);
  };
})();

/* ===== Boshqaruv: lead voronka ===== */
async function ldDashDraw(box) {
  let s;
  try { await ldMeta(); s = await api('/leads/stats?range=' + LD.dashRange); } catch (e) { box.innerHTML = ''; return; }
  const max = Math.max(...s.stages.map(x => x.c), 1);
  const funnel = s.stages.map(x => {
    const w = x.c ? Math.max(14, Math.round(x.c * 100 / max)) : 6;
    const pct = s.total ? Math.round(x.c * 100 / s.total) : 0;
    return '<div class="ldf-row" data-go-leads="1"><div class="ldf-name">' + esc(x.name) + '</div>' +
      '<div class="ldf-track"><div class="ldf-bar" style="width:' + w + '%;background:' + x.color + '"><span>' + x.c + '</span></div></div>' +
      '<div class="ldf-pct">' + pct + '%</div></div>';
  }).join('');
  const srcs = '<div class="lds-title">Lead qayerdan kelmoqda?</div>' + ldSourceBars(s);
  const kp = (l, v, c) => '<div class="ldf-kpi"><div class="muted sm">' + l + '</div><div class="ldf-kv"' + (c ? ' style="color:' + c + '"' : '') + '>' + v + '</div></div>';
  box.innerHTML = '<div class="p-head"><div class="p-head-l"><span class="ttl-ic">' + icon('phone') + '</span><div><div class="p-title">Lead voronka</div>' +
    '<div class="p-sub">Kelgan leadlar bosqichlar va manbalar bo\'yicha</div></div></div>' +
    '<div class="acts-row">' + ldSeg('ldfRange', LD_RANGES, LD.dashRange) + '<button class="arrow-btn" id="ldfGo" title="Leadlar" aria-label="Leadlar">' + icon('arrowUR') + '</button></div></div>' +
    '<div class="ldf-kpis">' + kp('Jami lead', s.total) + kp('Jarayonda', s.active, '#F59E0B') + kp('100% Zakaz', s.won, '#10B981') +
    kp('Otkaz', s.lost, '#94A3B8') + kp('Konversiya', String(s.conversion).replace('.', ',') + '%', 'var(--primary)') +
    kp('Zakaz summasi', fmt(s.won_sum) + ' <small>so\'m</small>', '#10B981') + '</div>' +
    ((s.today || s.overdue) ? '<div class="ld-alert">' + icon('clock', 's') + (s.today ? 'Bugun aloqa qilish kerak: <b>' + s.today + ' ta</b>' : '') +
      (s.overdue ? (s.today ? ' · ' : '') + '<span style="color:var(--danger-strong)">Muddati o\'tgan: <b>' + s.overdue + ' ta</b></span>' : '') + '</div>' : '') +
    '<div class="ldf-grid"><div class="ldf-funnel">' + funnel + '</div><div>' + srcs + '</div></div>' +
    (s.sources.length ? '<div class="lds-title" style="margin-top:16px">Kanallar bo\'yicha natija</div>' + ldSourceCards(s) : '');
  $('ldfRange').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { LD.dashRange = b.dataset.v; ldDashDraw(box); } };
  $('ldfGo').onclick = () => goTab('leads');
  box.querySelectorAll('[data-go-leads]').forEach(r => { r.onclick = () => { LD.range = LD.dashRange; goTab('leads'); }; });
}

(function () {
  const origDash = fDashExtra;
  fDashExtra = async function (el) {
    await origDash(el);
    const box = document.createElement('section');
    box.className = 'panel ld-dash'; box.id = 'ldDash';
    const fb = el.querySelector('#finBlock');
    if (fb) fb.after(box); else if (el.firstElementChild) el.firstElementChild.after(box); else el.appendChild(box);
    await ldDashDraw(box);
  };
})();
