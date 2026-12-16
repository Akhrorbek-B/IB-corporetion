// IBcorporation — xodim terminali (talaba telefoni)
// Muhim: brauzer hech narsani o'zi hal qilmaydi. Har bir tugma — REST so'rov → serverdagi PEP.
const qs = new URLSearchParams(location.search);
const CODE = (qs.get('c') || '').toUpperCase();
const ROLE = qs.get('r') || '';
let TOKEN = localStorage.getItem('ibc_tok') || '';
let M = null;            // /api/me javobi
let socket = null;
let page = 'docs';
let clockDelta = 0;
let hist = JSON.parse(sessionStorage.getItem('ibc_hist') || '[]');
let lastByRes = {};
let INFO = null;
let pickedRole = ROLE;
let underAttack = null;   // menga kelayotgan hujum
let myAttack = null;      // men boshlagan hujum

const show = (id) => ['joinView', 'termView', 'blockedView'].forEach((v) => ($('#' + v).hidden = v !== id));
const authed = (path, opts = {}) => api(path, { ...opts, token: TOKEN });

// ------------------------------------------------------------ boshlanish
async function boot() {
  if (TOKEN) {
    const r = await authed('/api/me');
    if (r.ok) return enter(r.data);
    if (r.data.error === 'terminated') return blocked({ text: 'Hisobingiz bloklandi' });
    localStorage.removeItem('ibc_tok'); TOKEN = '';
  }
  showJoin();
}

async function showJoin() {
  show('joinView');
  const r = await api('/api/info');
  INFO = r.data;
  if (!CODE) {
    $('#rolePick').innerHTML = `<div class="card"><b>QR kodni skanerlang</b><p class="mu sm" style="margin:6px 0 0">Katta ekrandagi lavozim QR kodini telefon kamerasi bilan skanerlang yoki sessiya kodini kiriting.</p></div>
      <label class="sm mu" for="codeIn">Sessiya kodi</label><input id="codeIn" type="text" maxlength="6" autocomplete="off" style="text-transform:uppercase;letter-spacing:.2em;font-weight:800" placeholder="7F3K">`;
  }
  renderRolePick();
}
function renderRolePick() {
  const box = $('#rolePick');
  const keep = CODE ? '' : box.innerHTML.split('<!--roles-->')[0];
  const role = INFO.roles.find((x) => x.id === ROLE);
  if (role) {
    const c = INFO.depts[role.dept].color;
    box.innerHTML = keep + `<!--roles--><div class="rolepick" style="--dc:${c}"><div class="av">${esc(role.short)}</div><div><span class="mu xs">Sizning lavozimingiz</span><b>${esc(role.title)}</b><span class="sm" style="color:${c}">${esc(INFO.depts[role.dept].name)}</span><div class="mu xs" style="margin-top:4px">${esc(role.desc)}</div></div></div>`;
    return;
  }
  box.innerHTML = keep + `<!--roles--><div class="sm mu" style="margin:6px 0 8px">Lavozimingizni tanlang</div><div class="rolegrid">${INFO.roles.map((x) => `<button type="button" data-role="${x.id}" aria-pressed="${pickedRole === x.id}" style="--dc:${INFO.depts[x.dept].color}">${esc(x.title)}<small>${esc(INFO.depts[x.dept].name)}</small></button>`).join('')}</div>`;
}
$('#rolePick').addEventListener('click', (e) => {
  const b = e.target.closest('[data-role]'); if (!b) return;
  pickedRole = b.dataset.role;
  $$('[data-role]').forEach((x) => x.setAttribute('aria-pressed', x === b));
});
$('#joinForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = CODE || ($('#codeIn')?.value || '').toUpperCase();
  if (!pickedRole) { $('#joinErr').textContent = 'Lavozimni tanlang'; return; }
  $('#joinBtn').disabled = true;
  const r = await api('/api/join', { method: 'POST', body: { code, role: pickedRole, name: $('#nameIn').value } });
  $('#joinBtn').disabled = false;
  if (!r.ok) { $('#joinErr').textContent = r.data.message || 'Xatolik'; return; }
  TOKEN = r.data.token;
  localStorage.setItem('ibc_tok', TOKEN);
  hist = []; sessionStorage.removeItem('ibc_hist');
  window.history.replaceState(null, '', '/join');
  const me = await authed('/api/me');
  enter(me.data);
});

function enter(data) {
  M = data;
  clockDelta = M.config.simNow - Date.now();
  show('termView');
  renderNav();
  renderAll();
  connect();
  if (!localStorage.getItem('ibc_intro')) { localStorage.setItem('ibc_intro', '1'); setTimeout(showIntro, 400); }
}

function connect() {
  if (socket) return;
  socket = io({ auth: { token: TOKEN } });
  socket.on('me', (d) => { M = d; clockDelta = M.config.simNow - Date.now(); renderAll(); });
  socket.on('config', (c) => { Object.assign(M.config, c); clockDelta = c.simNow - Date.now(); renderHead(); renderCtx(); });
  socket.on('decision', (ev) => {
    hist.unshift({ ts: ev.ts, allow: ev.allow, res: ev.resName, act: ev.actionTitle, reason: ev.reason, mode: ev.mode });
    hist = hist.slice(0, 40);
    sessionStorage.setItem('ibc_hist', JSON.stringify(hist));
    lastByRes[ev.res] = ev.allow;
    if (page === 'me') renderPage();
  });
  socket.on('notify', (n) => {
    toast(n.text, n.kind === 'deny' || n.kind === 'lockdown' ? 'no' : n.kind === 'ok' || n.kind === 'share' ? 'ok' : 'wa');
    navigator.vibrate?.(n.kind === 'lockdown' ? [200, 80, 200] : 80);
  });
  socket.on('alarm', ({ attacker }) => { underAttack = { attacker, progress: 0 }; renderOverlay(); navigator.vibrate?.([300, 120, 300, 120, 300]); });
  socket.on('attack:start', (a) => {
    if (a.targetId === M.me.id) { underAttack = { attacker: a.attackerName, progress: a.progress || 0 }; renderOverlay(); }
    if (a.attackerId === M.me.id) { myAttack = a; if (page === 'sec') renderPage(); }
  });
  socket.on('attack:progress', (a) => {
    if (a.targetId === M.me.id) { underAttack = { attacker: a.attackerName, progress: a.progress }; renderOverlay(); }
    if (a.attackerId === M.me.id) { myAttack = a; if (page === 'sec') renderPage(); }
  });
  socket.on('attack:blocked', ({ attacker }) => toast(`${attacker} hisobingizga hujum qildi, lekin MFA sizni himoya qildi!`, 'ok'));
  socket.on('attack:end', (a) => {
    if (a.targetId === M.me.id) {
      if (a.status === 'defended') { underAttack = null; renderOverlay(); toast('Hujum qaytarildi! Siz tezroq harakat qildingiz.', 'ok'); }
      else if (a.status !== 'breached') { underAttack = null; renderOverlay(); }
    }
    if (a.attackerId === M.me.id) { myAttack = null; if (page === 'sec') renderPage(); }
  });
  socket.on('compromised', ({ attacker }) => { M.me.compromised = true; underAttack = { attacker, breached: true, progress: 100 }; renderOverlay(); navigator.vibrate?.([500, 150, 500]); });
  socket.on('breach:loot', ({ targetName, loot }) => showLoot(targetName, loot));
  socket.on('terminated', blocked);
  socket.on('connect_error', async () => {
    const r = await authed('/api/me');
    if (r.data?.error === 'terminated') blocked({ text: 'Hisobingiz bloklandi' });
    else if (r.status === 401) blocked({ text: 'Sessiya tugagan', ended: true });
  });
  setInterval(() => socket.connected && socket.emit('presence'), 20000);
}

function blocked(info = {}) {
  closeSheet();
  underAttack = null; renderOverlay();
  show('blockedView');
  $('.lock-ico').innerHTML = icon('lock');
  $('#blockedTitle').textContent = info.text || 'Hisobingiz bloklandi';
  $('#blockedText').textContent = info.ended
    ? 'Ustoz yangi dars sessiyasini boshladi. Katta ekrandagi yangi QR kodni skanerlang.'
    : 'Siz ishdan bo\'shatildingiz (leaver). Kirish tokeningiz qora ro\'yxatga kiritildi, barcha sessiyalar uzildi va sizga ulashilgan huquqlar bekor qilindi.';
  $('#blockedMeta').textContent = `${new Date().toLocaleTimeString('ru-RU')} · IBcorporation IAM`;
  navigator.vibrate?.([300, 100, 300]);
  $('#rejoin').hidden = !info.ended;
  if (info.ended) { localStorage.removeItem('ibc_tok'); }
  socket?.disconnect();
}

// ------------------------------------------------------------ chizish
const deptCol = (d) => M.depts[d]?.color || '#94a3b8';

function renderAll() { renderHead(); renderCtx(); renderPage(); }

function renderHead() {
  const me = M.me;
  const c = deptCol(me.dept);
  $('#meHead').style.setProperty('--dc', c);
  $('#meHead').innerHTML = `<div class="av">${esc(initials(me.name))}</div>
    <div class="t"><b>${esc(me.name)}</b><span>${esc(me.roleTitle)}</span></div>
    <button class="help-btn" id="helpBtn" aria-label="Darslik — tushuntirish" title="Darslik">?</button>
    <div class="r" id="clk"><span class="mu">Soat</span><b id="clkV">--:--</b></div>`;
  $('#helpBtn').addEventListener('click', showLesson);
  $('#lockdown').hidden = !M.config.lockdown;
  tick();
}
function tick() {
  const el = $('#clkV'); if (!el || !M) return;
  const d = new Date(Date.now() + clockDelta);
  el.textContent = hhmm(d);
  $('#clk').classList.toggle('night', d.getHours() < 9 || d.getHours() >= 18);
}
setInterval(tick, 1000);

function renderCtx() {
  const me = M.me;
  const b = (f, v, ic, l) => `<button data-f="${f}" data-v="${v}" aria-pressed="${me[f] === v}">${icon(ic)}${l}</button>`;
  $('#ctxBar').innerHTML = `
    <div class="seg" aria-label="Joylashuv">${b('loc', 'office', 'office', 'Ofis')}${b('loc', 'home', 'home', 'Uy')}${b('loc', 'cafe', 'coffee', 'Kafe')}</div>
    <div class="seg" aria-label="Qurilma">${b('device', 'corporate', 'laptop', 'Korp.')}${b('device', 'personal', 'phone', 'Shaxsiy')}</div>
    <span class="chip mode-chip" title="${esc(M.config.modeTitle)}">${esc(M.config.mode === 'HYBRID' ? 'GIBRID' : M.config.mode)}</span>`;
}
$('#ctxBar').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-f]'); if (!b) return;
  const r = await authed('/api/me/context', { method: 'POST', body: { [b.dataset.f]: b.dataset.v } });
  if (r.ok) { M.me = r.data.me; renderCtx(); }
});

function renderNav() {
  const items = { docs: ['file', 'Hujjatlar'], pay: ['cash', 'To\'lovlar'], share: ['share', 'Ulashish'], sec: ['shield', 'Xavfsizlik'], me: ['user', 'Profil'] };
  $$('#bottomNav button').forEach((b) => { const [ic, l] = items[b.dataset.p]; b.innerHTML = `${icon(ic)}${l}`; b.toggleAttribute('aria-current', b.dataset.p === page); if (b.dataset.p === page) b.setAttribute('aria-current', 'page'); });
}
$('#bottomNav').addEventListener('click', (e) => {
  const b = e.target.closest('[data-p]'); if (!b) return;
  page = b.dataset.p; renderNav(); renderPage(); window.scrollTo({ top: 0 });
});

function renderPage() {
  const g = new Set(M.granted);
  const P = $('#page');
  if (page === 'docs') {
    P.innerHTML = `<div class="mode-banner">${icon('shield')}<div><b>Hozirgi qoida: ${esc(M.config.modeTitle)}</b><span>Hujjatni bosing → amalni tanlang. Tizim ochadimi yoki yo'qmi — va NEGA — ko'rsatadi. <button class="lnk" id="docHelp">Darslik</button></span></div></div>
      <h2 class="pt">Korporativ hujjatlar</h2>
      <p class="hint">Yashil harflar — lavozimingizga berilgan huquqlar: <b class="mono">O</b>‘qish, <b class="mono">Z</b> o‘zgartirish, <b class="mono">X</b> o‘chirish, <b class="mono">U</b>lashish. Lekin rejimga qarab boshqa qoidalar ham tekshiriladi!</p>
      <div class="docs">${M.resources.map((r) => {
        const L = ['read', 'write', 'delete', 'share'].map((a, i) => `<i class="${g.has(`${r.id}:${a}`) ? 'y' : ''}">${'OZXU'[i]}</i>`).join('');
        const last = lastByRes[r.id];
        return `<button class="doc" data-res="${r.id}" style="--dc:${deptCol(r.dept)}"><span class="di">${icon(r.icon)}</span>
          <span class="t"><b>${esc(r.name)}</b><span>${esc(M.depts[r.dept].name)} · ${levelChip(r.level, M.levels)}</span><span class="gr">${L}</span></span>
          ${last === undefined ? '' : `<span class="last ${last ? 'ok' : 'no'}"></span>`}</button>`;
      }).join('')}</div>`;
  } else if (page === 'pay') {
    const pend = M.payments.slice().reverse();
    P.innerHTML = `<h2 class="pt">To'lovlar tizimi</h2>
      <p class="hint">Vazifalar taqsimoti (SoD): to'lovni yaratgan odam uni o'zi tasdiqlay olmaydi. 50 mln so'mdan katta to'lovlarni faqat Bosh direktor tasdiqlaydi.</p>
      <form class="card" id="payForm">
        <div class="field"><label for="amt">Summa (so'm)</label><input id="amt" type="number" inputmode="numeric" min="1" placeholder="12000000" required></div>
        <div class="field"><label for="purp">Maqsad</label><input id="purp" type="text" maxlength="60" placeholder="Ofis ijarasi, dekabr"></div>
        <button class="btn-pri big" style="width:100%">${icon('send')} To'lov yaratish</button>
      </form>
      ${pend.length ? pend.map((p) => `<div class="card pay"><div class="grow"><b>${money(p.amount)} so'm</b><div class="sm">${esc(p.purpose)}</div><div class="mu xs">№${p.id} · yaratdi: ${esc(p.createdByName)}${p.approvedByName ? ` · tasdiqladi: ${esc(p.approvedByName)}` : ''}</div></div>
        ${p.status === 'pending' ? `<button class="btn-ok" data-approve="${p.id}">${icon('check')} Tasdiqlash</button>` : '<span class="chip ok">tasdiqlangan</span>'}</div>`).join('') : '<div class="empty sm">Hali to\'lovlar yo\'q</div>'}`;
    $('#payForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await authed('/api/payments', { method: 'POST', body: { amount: $('#amt').value, purpose: $('#purp').value } });
      openVerdict('To\'lov yaratish', r);
    });
  } else if (page === 'share') {
    const res = M.resources;
    P.innerHTML = `<h2 class="pt">Hujjatni ulashish (DAC)</h2>
      <p class="hint">Hujjat egasi (yoki qayta ulashish huquqi borlar) uni hamkasbga ulasha oladi. Ulashish ACL yozuvi yaratadi — u DAC va Gibrid rejimlarida ishlaydi.</p>
      <form class="card" id="shareForm">
        <div class="field"><label for="shRes">Hujjat</label><select id="shRes">${res.map((r) => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</select></div>
        <div class="field"><label for="shTo">Kimga</label><select id="shTo">${M.colleagues.length ? M.colleagues.map((c) => `<option value="${c.id}">${esc(c.name)} — ${esc(c.roleTitle)}</option>`).join('') : '<option value="">Hali hamkasblar yo\'q</option>'}</select></div>
        <label class="checkrow"><input type="checkbox" id="shR" checked> O'qish huquqi</label>
        <label class="checkrow"><input type="checkbox" id="shW"> O'zgartirish huquqi</label>
        <label class="checkrow"><input type="checkbox" id="shRe"> Qayta ulashishga ruxsat (can_reshare)</label>
        <button class="btn-pri big" style="width:100%;margin-top:8px">${icon('share')} Ulashish</button>
      </form>
      <h2 class="pt">Men bilan ulashilganlar</h2>
      ${M.sharedWithMe.length ? M.sharedWithMe.map((g) => `<div class="card"><b>${esc(g.resName)}</b><div class="mu sm">${esc(g.byName)} dan · ${g.actions.map((a) => esc(M.actions[a])).join(', ')}${g.canReshare ? ' · qayta ulasha olasiz' : ''}</div></div>`).join('') : '<div class="empty sm">Hech kim siz bilan hali hech narsa ulashmagan</div>'}`;
    $('#shareForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const actions = [$('#shR').checked && 'read', $('#shW').checked && 'write'].filter(Boolean);
      const r = await authed('/api/share', { method: 'POST', body: { resource: $('#shRes').value, to: $('#shTo').value, actions, canReshare: $('#shRe').checked } });
      openVerdict('Ulashish', r);
    });
  } else if (page === 'sec') {
    renderSecurity(P);
  } else {
    const role = M.role;
    const perms = [...g].map((x) => x.split(':')).map(([res, a]) => `<span class="chip" style="margin:0 4px 6px 0">${esc(M.resources.find((r) => r.id === res)?.name || 'To\'lovlar')} · ${esc(M.actions[a])}</span>`).join('');
    P.innerHTML = `<h2 class="pt">Mening profilim</h2>
      <div class="card kv2">
        <span>Lavozim</span><b>${esc(role.title)}</b>
        <span>Bo'lim</span><b>${esc(M.depts[role.dept].name)}</b>
        <span>Ruxsat darajasi (MAC)</span><b>${levelBar(role.clearance)} ${esc(M.levels[role.clearance])}</b>
        <span>Lavozim darajasi</span><b>${role.seniority}</b>
        <span>Atributlar (ABAC)</span><b>${[role.crossDept && 'bo\'limlararo', role.readOnly && 'faqat o\'qish', M.me.onCall && 'navbatchi'].filter(Boolean).join(', ') || '—'}</b>
      </div>
      <h2 class="pt">Rolimga berilgan huquqlar (RBAC)</h2>
      <div class="card">${perms || '<span class="mu">Yo\'q</span>'}${M.me.tempGrants.length ? `<div class="sm" style="margin-top:6px;color:var(--brand2)">${icon('key')} Vaqtinchalik: ${M.me.tempGrants.map((t) => `${esc(t.res)} · ${esc(M.actions[t.act])}`).join(', ')}</div>` : ''}</div>
      ${M.myRequests.length ? `<h2 class="pt">Kirish so'rovlarim</h2>${M.myRequests.slice().reverse().map((r) => `<div class="card row"><span class="grow">${esc(r.resName)} · ${esc(M.actions[r.act])}</span><span class="chip ${r.status === 'approved' ? 'ok' : r.status === 'rejected' ? 'no' : 'wa'}">${r.status === 'approved' ? 'tasdiqlandi' : r.status === 'rejected' ? 'rad etildi' : 'kutilmoqda'}</span></div>`).join('')}` : ''}
      <h2 class="pt">Mening harakatlarim</h2>
      <div class="card" style="padding-top:4px;padding-bottom:4px">${hist.length ? hist.map((h) => `<div class="hist"><span class="chip ${h.allow ? 'ok' : 'no'}">${h.allow ? '✓' : '✕'}</span><span class="grow">${esc(h.res)} · ${esc(h.act)}${h.reason ? `<div class="mu xs">${esc(h.reason)}</div>` : ''}</span><span class="mu xs">${hhmm(new Date(h.ts))}</span></div>`).join('') : '<div class="empty sm">Hali hech narsa qilmadingiz</div>'}</div>
      <button class="btn-ghost" id="leave" style="width:100%;margin-top:10px">${icon('logout')} Bu qurilmadan chiqish</button>`;
    $('#leave').addEventListener('click', () => { localStorage.removeItem('ibc_tok'); location.href = '/join'; });
  }
}

// To'lovni tasdiqlash
$('#page').addEventListener('click', async (e) => {
  if (e.target.closest('#docHelp')) { showLesson(); return; }
  const ap = e.target.closest('[data-approve]');
  if (ap) { const r = await authed(`/api/payments/${ap.dataset.approve}/approve`, { method: 'POST' }); openVerdict('To\'lovni tasdiqlash', r); return; }
  const atk = e.target.closest('[data-attack]');
  if (atk) {
    atk.disabled = true;
    const r = await authed('/api/attack', { method: 'POST', body: { target: Number(atk.dataset.attack) } });
    if (r.ok && r.data.blocked) toast(r.data.message, 'wa');
    else if (r.ok) { myAttack = { targetName: r.data.targetName, progress: 0, attackerId: M.me.id }; toast(`Hujum boshlandi: ${r.data.targetName}. Nishon himoyalanmasa hisob buziladi.`, 'wa'); renderPage(); }
    else { toast(r.data.message || 'Xato', 'no'); atk.disabled = false; }
    return;
  }
  const d = e.target.closest('[data-res]');
  if (d) openDoc(d.dataset.res);
});

// ------------------------------------------------------------ hujjat paneli
let sheetRes = null;
function openSheet(html) {
  $('#sheet').innerHTML = `<div class="grab"></div>${html}`;
  $('#sheet').hidden = false; $('#sheetBack').hidden = false;
}
function closeSheet() { $('#sheet').hidden = true; $('#sheetBack').hidden = true; sheetRes = null; }
$('#sheetBack').addEventListener('click', closeSheet);

function openDoc(resId) {
  const r = M.resources.find((x) => x.id === resId);
  sheetRes = resId;
  openSheet(`<div class="row"><span class="di" style="color:${deptCol(r.dept)}">${icon(r.icon)}</span><div class="grow"><h3>${esc(r.name)}</h3><div class="mu sm">${esc(M.depts[r.dept].name)} · ${levelChip(r.level, M.levels)}</div></div><button class="x btn-ghost" id="sx" aria-label="Yopish">×</button></div>
    <div class="acts">
      <button data-act="read">${icon('eye')} O'qish</button>
      <button data-act="write">${icon('edit')} O'zgartirish</button>
      <button data-act="delete" class="btn-no">${icon('trash')} O'chirish</button>
      <button data-go="share">${icon('share')} Ulashish</button>
    </div>
    <div id="verdict"></div>`);
  $('#sx').addEventListener('click', closeSheet);
}
$('#sheet').addEventListener('click', async (e) => {
  const a = e.target.closest('[data-act]');
  if (a && sheetRes) {
    $$('[data-act]', $('#sheet')).forEach((b) => (b.disabled = true));
    const r = await authed('/api/access', { method: 'POST', body: { resource: sheetRes, action: a.dataset.act } });
    $$('[data-act]', $('#sheet')).forEach((b) => (b.disabled = false));
    if (r.status === 401) return handle401(r);
    $('#verdict').innerHTML = verdictHtml(r, a.dataset.act);
    navigator.vibrate?.(r.ok ? 40 : [80, 60, 80]);
    $('#verdict').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }
  const go = e.target.closest('[data-go]');
  if (go) { const res = sheetRes; closeSheet(); page = 'share'; renderNav(); renderPage(); $('#shRes').value = res; return; }
  const rq = e.target.closest('[data-request]');
  if (rq) {
    const [res, act] = rq.dataset.request.split(':');
    const reason = $('#rqReason')?.value || '';
    const r = await authed('/api/requests', { method: 'POST', body: { resource: res, action: act, reason } });
    if (r.ok) { toast('So\'rov superadminga yuborildi. Katta ekranda ko\'rinadi.', 'ok'); rq.closest('.req').innerHTML = '<div class="mu sm">So\'rov yuborildi — javobni kuting.</div>'; }
    else toast(r.data.message || 'Xato', 'no');
  }
});

function handle401(r) {
  if (r.data?.error === 'terminated') blocked({ text: 'Hisobingiz bloklandi' });
  else blocked({ text: 'Sessiya tugagan', ended: true });
}

function verdictHtml(r, act) {
  const d = r.data;
  if (r.status === 429) return `<div class="verdict no"><div class="vh">${icon('alert')} Juda tez!</div><div class="sm">${esc(d.message)}</div></div>`;
  if (!r.ok && d.allow === undefined) return `<div class="verdict no"><div class="vh">${icon('x')} Xato</div><div class="sm">${esc(d.message || '')}</div></div>`;
  // Oddiy, jargonsiz bitta sabab (katta harflar bilan ko'rsatiladi)
  const okReasons = d.checks.filter((c) => c.ok === true).map((c) => c.reason);
  const failCheck = d.checks.find((c) => c.ok === false);
  const plain = d.allow ? (okReasons[0] || 'Barcha qoidalar bajarildi') : (failCheck ? failCheck.reason : 'Qoidalardan biri bajarilmadi');
  const detail = `<details class="why-d"><summary>Qoidalar qanday ishladi? ${icon('eye')}</summary><div class="why">${checksHtml(d.checks)}</div></details>`;
  if (d.allow) {
    const body = d.result?.kind === 'table'
      ? `<div class="doc-body"><table class="doc">${d.result.rows.map((row, i) => `<tr>${row.map((c) => (i ? `<td>${esc(c)}</td>` : `<th>${esc(c)}</th>`)).join('')}</tr>`).join('')}</table></div><div class="watermark">${esc(M.me.name)} · ${new Date().toLocaleString('ru-RU')} · IBcorporation</div>`
      : `<div class="sm result-msg">${esc(d.result?.text || '')}</div>`;
    return `<div class="verdict ok"><div class="vh">${icon('check')} Ochildi!</div>
      <p class="plain">${esc(plain)}</p>${body}${detail}</div>`;
  }
  const canReq = sheetRes && ['read', 'write', 'delete'].includes(act);
  return `<div class="verdict no"><div class="vh">${icon('lock')} Yopiq</div>
    <p class="plain">${esc(plain)}</p>${detail}
    ${canReq ? `<div class="req" style="margin-top:12px"><p class="sm mu" style="margin:0 0 6px">Agar bu sizga ish uchun kerak bo'lsa, superadmindan ruxsat so'rang:</p><input id="rqReason" type="text" maxlength="120" placeholder="Nima uchun kerak? (ixtiyoriy)"><button class="btn-pri" style="width:100%;margin-top:8px" data-request="${sheetRes}:${act}">${icon('hand')} Ruxsat so'rash</button></div>` : ''}
  </div>`;
}

// Kirishdagi qisqa tanishtiruv
function showIntro() {
  const me = M.me, c = deptCol(me.dept);
  modal(`<div class="mh" style="border-bottom-color:${c}">
      <div class="logo-mark" style="background:${c};color:#0a1020;border-radius:50%">${esc(initials(me.name))}</div>
      <div><h2 style="font-size:22px">Salom, ${esc(me.name)}! 👋</h2><div class="mu sm">Siz — ${esc(me.roleTitle)}</div></div>
      <button class="x btn-ghost" data-close aria-label="Yopish">×</button></div>
    <div class="mb intro">
      <p>Siz bugun <b>IBcorporation</b> kompaniyasiga ishga kirdingiz. Bu o'yin kompaniyalarda <b>"kim nimaga kira oladi?"</b> degan savol qanday hal qilinishini ko'rsatadi.</p>
      <div class="intro-steps">
        <div><span class="n">1</span><div><b>Hujjatlarni oching</b><p>O'qish, o'zgartirish, o'chirishga urinib ko'ring. Ba'zilari ochiladi, ba'zilari yo'q.</p></div></div>
        <div><span class="n">2</span><div><b>"Nega?" ni o'qing</b><p>Har safar tizim nega ruxsat bergani yoki rad etganini oddiy tilda tushuntiradi.</p></div></div>
        <div><span class="n">3</span><div><b>Boshqa ishlar</b><p>To'lov yarating, hujjat ulashing, xavfsizlik — parol va hatto hujum!</p></div></div>
      </div>
      <p class="mu sm">Yuqoridagi <b>?</b> tugmasi orqali istalgan vaqtda qisqa darslikni ochasiz.</p>
      <button class="btn-pri big" data-close style="width:100%">Boshladik! 🚀</button>
    </div>`, { wide: 540 });
}

// Darslik — modellar va tushunchalar soddagina
const LESSONS = [
  ['user', 'Lavozim qoidasi (RBAC)', 'Huquq lavozimga beriladi. Direktor ko\'p narsani ko\'radi, stajyor — ozini. Haqiqiy hayotda kompaniyalarning aksariyati shunday ishlaydi (masalan AD guruhlari, AWS rollari).'],
  ['shield', 'Maxfiylik darajasi (MAC)', 'Har hujjatda yorliq bor: Ochiq → O\'ta maxfiy. Har xodimda ruxsat darajasi. Darajangiz past bo\'lsa, maxfiy hujjatni ko\'ra olmaysiz. Harbiy va davlat tizimlari shunday.'],
  ['share', 'Egalik va ulashish (DAC)', 'Hujjat egasi uni kimga berishni o\'zi hal qiladi. Google Drive\'dagi "Share" tugmasi kabi. Kamchiligi: ulashilgan narsa nazoratdan chiqib ketishi mumkin.'],
  ['clock', 'Sharoit (ABAC)', 'Qaror vaqt, joy va qurilmaga ham bog\'liq. Kechasi yoki kafedan, shaxsiy telefondan maxfiy hujjat ochilmaydi. Zamonaviy "Zero Trust" shunga asoslanadi.'],
  ['zap', 'Gibrid (hammasi birga)', 'Haqiqiy kompaniya shunday: lavozim ruxsat beradi, lekin sharoit va maxfiylik cheklaydi. Qoidalardan bittasi "yo\'q" desa — natija ham "yo\'q".'],
  ['key', 'Parol va MFA', 'Zaif parolni "parol tanlash" hujumi bilan topib bo\'ladi. Kuchli parol + ikki bosqichli tekshiruv (MFA) hisobni himoya qiladi. Xavfsizlik bo\'limida sinab ko\'ring.'],
  ['cash', 'Vazifa taqsimoti (SoD)', 'To\'lovni yaratgan odam uni o\'zi tasdiqlay olmaydi — boshqa rahbar tasdiqlaydi. Bu firibgarlikning oldini oladi.'],
];
function showLesson() {
  modal(`<div class="mh"><div class="logo-mark">IB</div><div><h2 style="font-size:20px">Darslik</h2><div class="mu sm">Kirish nazorati — sodda tilda</div></div><button class="x btn-ghost" data-close aria-label="Yopish">×</button></div>
    <div class="mb lessons">
      <p class="mu sm" style="margin-top:0">Hozirgi rejim: <b style="color:var(--brand2)">${esc(M.config.modeTitle)}</b>. Rejimni o'qituvchi katta ekrandan almashtiradi.</p>
      ${LESSONS.map((l) => `<div class="lesson"><span class="li">${icon(l[0])}</span><div><b>${esc(l[1])}</b><p>${esc(l[2])}</p></div></div>`).join('')}
    </div>`, { wide: 560 });
}

function openVerdict(title, r) {
  if (r.status === 401) return handle401(r);
  if (!r.ok && r.data.allow === undefined) { toast(r.data.message || 'Xato', 'no'); return; }
  sheetRes = null;
  openSheet(`<div class="row"><h3 class="grow">${esc(title)}</h3><button class="x btn-ghost" id="sx" aria-label="Yopish">×</button></div>${verdictHtml(r, '')}`);
  $('#sx').addEventListener('click', closeSheet);
  navigator.vibrate?.(r.ok ? 40 : [80, 60, 80]);
}

// ------------------------------------------------------------ Xavfsizlik sahifasi (himoya + hujum)
function renderSecurity(P) {
  const me = M.me;
  const st = me.mfa ? 5 : (me.strength || 1);
  const names = ['', 'Juda zaif', 'Zaif', 'O\'rtacha', 'Kuchli', 'MFA himoyalangan'];
  const cols = ['', '#ef4444', '#f59e0b', '#eab308', '#22c55e', '#22d3ee'];
  const targets = M.colleagues;
  P.innerHTML = `
    <h2 class="pt">Mening himoyam</h2>
    ${me.compromised ? `<div class="card" style="border-color:var(--no);background:var(--nobg)"><b style="color:#fca5a5">${icon('unlock')} Hisobingiz buzilgan!</b><p class="sm" style="margin:6px 0 0">Darhol kuchli parol qo'ying yoki MFA yoqing.</p></div>` : ''}
    <div class="card">
      <div class="row" style="justify-content:space-between"><span class="mu sm">Parol kuchi</span><b style="color:${cols[st]}">${names[st]}</b></div>
      <div class="str-meter">${[1, 2, 3, 4, 5].map((i) => `<i style="background:${i <= st ? cols[st] : 'var(--ln2)'}"></i>`).join('')}</div>
      <div class="field" style="margin-top:14px"><label for="newPw">Yangi parol</label><input id="newPw" type="text" autocomplete="off" placeholder="Masalan: K!ber2027#"></div>
      <button class="btn-pri big" id="savePw" style="width:100%">${icon('key')} Parolni o'zgartirish</button>
      <label class="checkrow" style="margin-top:14px"><input type="checkbox" id="mfaChk" ${me.mfa ? 'checked' : ''}> Ikki bosqichli tekshiruv (MFA) — parol tanlash hujumini butunlay to'xtatadi</label>
    </div>
    <h2 class="pt">Boshqa xodimga hujum (demo)</h2>
    <p class="hint">O'quv demosi: zaif parolli hamkasbingizga "parol tanlash" (brute-force) hujumini boshlang. U tez orada parolini o'zgartirsa yoki MFA yoqsa — siz yutqazasiz. Ulgurmasa — hisob buziladi va ma'lumoti o'g'irlanadi.</p>
    ${myAttack ? `<div class="card" style="border-color:var(--wa)"><b>${icon('target')} Hujum: ${esc(myAttack.targetName || '')}</b><div class="atk-bar" style="margin-top:8px"><i style="width:${myAttack.progress}%"></i></div><div class="mu sm" style="margin-top:6px">${Math.round(myAttack.progress)}% — nishon himoyalanmasa buziladi</div></div>` : ''}
    <div class="docs">${targets.length ? targets.map((c) => `<div class="doc" style="--dc:${c.compromised ? '#ef4444' : c.mfa ? '#22d3ee' : c.weak ? '#ef4444' : '#eab308'}"><span class="di">${icon(c.mfa ? 'shield' : 'user')}</span><span class="t"><b>${esc(c.name)}</b><span>${esc(c.roleTitle)} · ${c.compromised ? 'buzilgan' : c.mfa ? 'MFA yoqilgan' : c.weak ? 'zaif parol' : 'o\'rtacha parol'}</span></span>${c.mfa ? '<span class="chip ok">himoyalangan</span>' : `<button class="btn-no btn-sm" data-attack="${c.id}">${icon('target')} Hujum</button>`}</div>`).join('') : '<div class="empty sm">Boshqa xodimlar yo\'q. Ustoz ko\'proq talabalarni qo\'shsin.</div>'}</div>`;
  $('#savePw').addEventListener('click', async () => {
    const pw = $('#newPw').value;
    if (pw.length < 1) return toast('Parol kiriting', 'no');
    const r = await authed('/api/me/password', { method: 'POST', body: { password: pw } });
    if (r.ok) { M.me.strength = r.data.strength; M.me.compromised = r.data.strength >= 3 ? false : M.me.compromised; renderPage(); toast(r.data.defended ? 'Parol yangilandi — hujum qaytarildi!' : 'Parol yangilandi', 'ok'); }
  });
  $('#mfaChk').addEventListener('change', async (e) => {
    const r = await authed('/api/me/mfa', { method: 'POST', body: { on: e.target.checked } });
    if (r.ok) { M.me.mfa = r.data.mfa; if (r.data.mfa) M.me.compromised = false; renderPage(); toast(r.data.mfa ? 'MFA yoqildi — endi parol tanlash hujumi ishlamaydi' : 'MFA o\'chirildi', r.data.mfa ? 'ok' : 'wa'); }
  });
}

function renderOverlay() {
  const el = $('#attackOverlay');
  if (!underAttack) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  const recover = `<div class="atk-recover"><input id="atkPw" type="text" autocomplete="off" placeholder="Yangi kuchli parol"><button class="btn-pri big" id="atkChange">${icon('key')} Parolni DARHOL o'zgartirish</button><button class="btn-ok big" id="atkMfa">${icon('shield')} MFA yoqish (eng ishonchli)</button></div>`;
  if (underAttack.breached) {
    el.className = 'atk-overlay breached';
    el.innerHTML = `<div class="atk-card"><div class="atk-ico">${icon('unlock')}</div><h1>HISOBINGIZ BUZIB OCHILDI</h1><p><b>${esc(underAttack.attacker)}</b> zaif parolingizni topdi va ma'lumotlaringizni o'g'irladi.</p>${recover}<p class="atk-tip">Saboq: kuchli parol + MFA bu hujumning oldini olardi.</p></div>`;
  } else {
    el.className = 'atk-overlay';
    el.innerHTML = `<div class="atk-card"><div class="atk-ico pulse">${icon('alert')}</div><h1>SIZGA HUJUM!</h1><p><b>${esc(underAttack.attacker)}</b> parolingizni topishga urinmoqda. Tez harakat qiling!</p><div class="atk-bar"><i style="width:${underAttack.progress}%"></i></div><div class="atk-pct">${Math.round(underAttack.progress)}%</div>${recover}</div>`;
  }
  $('#atkChange').addEventListener('click', async () => {
    const pw = $('#atkPw').value || ('Kiber' + Math.random().toString(36).slice(2, 7) + '!2027');
    const r = await authed('/api/me/password', { method: 'POST', body: { password: pw } });
    if (r.ok) { M.me.compromised = false; M.me.strength = r.data.strength; underAttack = null; renderOverlay(); if (page === 'sec') renderPage(); toast('Parol o\'zgartirildi — hisobingiz himoyalandi!', 'ok'); }
  });
  $('#atkMfa').addEventListener('click', async () => {
    const r = await authed('/api/me/mfa', { method: 'POST', body: { on: true } });
    if (r.ok) { M.me.mfa = true; M.me.compromised = false; underAttack = null; renderOverlay(); if (page === 'sec') renderPage(); toast('MFA yoqildi — hisobingiz himoyalandi!', 'ok'); }
  });
}

function showLoot(targetName, loot) {
  openSheet(`<div class="row"><h3 class="grow">Hujum muvaffaqiyatli</h3><button class="x btn-ghost" id="sx" aria-label="Yopish">×</button></div>
    <div class="verdict ok"><div class="vh">${icon('unlock')} ${esc(targetName)} hisobi buzildi</div>
    <div class="sm">Zaif parol topildi. O'g'irlangan ma'lumot: <b>${esc(loot.name)}</b></div>
    <div class="doc-body"><table class="doc">${loot.rows.map((row, i) => `<tr>${row.map((c) => (i ? `<td>${esc(c)}</td>` : `<th>${esc(c)}</th>`)).join('')}</tr>`).join('')}</table></div>
    <p class="atk-tip" style="margin-top:10px;color:var(--mu)">Haqiqiy hayotda bu — jiddiy insidensiya. Shuning uchun kuchli parol va MFA majburiy.</p></div>`);
  $('#sx').addEventListener('click', closeSheet);
  navigator.vibrate?.(60);
}

$('#rejoin').addEventListener('click', () => { localStorage.removeItem('ibc_tok'); location.href = '/join'; });
boot();
