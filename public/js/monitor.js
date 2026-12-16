// IBcorporation — katta ekran (SOC monitor) + superadmin boshqaruvi
let TOKEN = localStorage.getItem('ibc_admin') || '';
let ST = null;          // serverdan kelgan to'liq holat
let socket = null;
let clockDelta = 0;
let feed = [];          // qarorlar oqimi (mahalliy)
let seenPlayers = new Set();
let flashes = new Map(); // pid -> {cls, until}
let freshAlerts = new Set();
let qrRole = undefined, qrModal = null;
let drawer = null, drawerPid = null;
let verifyState = null, fullAudit = null;
let replaying = false;
let attacks = new Map();

const MODE_ORDER = ['DAC', 'MAC', 'RBAC', 'ABAC', 'HYBRID'];
const MODE_LABEL = { DAC: ['DAC', 'Ixtiyoriy'], MAC: ['MAC', 'Majburiy'], RBAC: ['RBAC', 'Rolga oid'], ABAC: ['ABAC', 'Atributga oid'], HYBRID: ['GIBRID', 'Hammasi birga'] };
const MODE_INFO = {
  DAC: ['DAC — Discretionary', 'Resurs egasi kimga ruxsat berishni o\'zi hal qiladi (ACL). Windows fayl ruxsatlari, Google Drive "Share" tugmasi. Kamchiligi: ulashilgan ma\'lumot nazoratdan chiqib ketadi.'],
  MAC: ['MAC — Mandatory (Bell–LaPadula)', 'Tizim belgilaydi: xodimning ruxsat darajasi va hujjat yorlig\'i. "Yuqoriga o\'qish yo\'q, pastga yozish yo\'q". Harbiy va davlat tizimlari. Juda qat\'iy.'],
  RBAC: ['RBAC — Role-Based', 'Huquqlar lavozimga beriladi, xodim lavozim orqali oladi. Rollar ierarxiyasi (CFO ⊃ buxgalter). Korporativ tizimlarning 80%+ — Active Directory guruhlari, AWS IAM rollari.'],
  ABAC: ['ABAC — Attribute-Based', 'Qaror atributlar asosida: bo\'lim, vaqt, joylashuv, qurilma, daraja. Moslashuvchan, "Zero Trust" ning asosi. Masalan Azure Conditional Access.'],
  HYBRID: ['Gibrid — real kompaniya', '(RBAC ∨ DAC) ∧ ABAC ∧ MAC, deny-overrides: bitta model rad etsa — rad. Haqiqiy korxonalar aynan shunday ishlaydi: rol beradi, kontekst va maxfiylik cheklaydi.'],
};
const ACT_LETTER = { read: 'O', write: 'Z', delete: 'X', share: 'U', create: 'Y', approve: 'T' };
const LEVEL_COL = ['#94a3b8', '#60a5fa', '#f59e0b', '#ef4444'];

// ------------------------------------------------------------ kirish
async function boot() {
  if (!TOKEN) return showLogin();
  const r = await api('/api/admin/state', { token: TOKEN });
  if (!r.ok) return showLogin();
  $('#login').hidden = true;
  $('#app').hidden = false;
  setState(r.data);
  connect();
}
function showLogin() {
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#pin').focus();
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await api('/api/admin/login', { method: 'POST', body: { pin: $('#pin').value } });
  if (!r.ok) { $('#loginErr').textContent = r.data.message || 'Xato'; return; }
  TOKEN = r.data.token;
  localStorage.setItem('ibc_admin', TOKEN);
  boot();
});
const admin = (path, body) => api(`/api/admin/${path}`, { method: 'POST', body: body || {}, token: TOKEN }).then((r) => {
  if (r.status === 401) { localStorage.removeItem('ibc_admin'); location.reload(); }
  if (!r.ok && r.data?.message) toast(r.data.message, 'no');
  return r;
});

function connect() {
  socket = io({ auth: { token: TOKEN } });
  socket.on('state', setState);
  socket.on('decision', onDecision);
  socket.on('alert', (a) => { freshAlerts.add(a.id); setTimeout(() => { freshAlerts.delete(a.id); renderAlerts(); }, 6000); });
  socket.on('joined', onJoined);
  socket.on('terminated', (p) => toast(`${p.name} ishdan bo'shatildi — token bekor qilindi, sessiya uzildi`, 'no'));
  socket.on('request', (r) => toast(`Yangi kirish so'rovi: ${r.name} → ${r.resName}`, 'wa'));
  socket.on('attack:start', (a) => { attacks.set(a.id, a); renderAttacks(); renderOffice(); toast(`⚡ ${a.attackerName} → ${a.targetName} hisobiga hujum boshladi`, 'wa'); });
  socket.on('attack:progress', (a) => { attacks.set(a.id, a); renderAttacks(); });
  socket.on('attack:end', (a) => {
    attacks.delete(a.id); renderAttacks(); renderOffice();
    if (a.status === 'breached') toast(`💥 ${a.targetName} hisobi buzildi! (${a.attackerName}) — zaif parol`, 'no');
    else if (a.status === 'defended') toast(`🛡️ ${a.targetName} hujumni qaytardi (${a.how === 'mfa' ? 'MFA' : 'parol almashtirdi'})`, 'ok');
  });
  socket.on('connect_error', (e) => { if (e.message === 'unauthorized') { localStorage.removeItem('ibc_admin'); location.reload(); } });
}

// ------------------------------------------------------------ holat
function setState(s) {
  ST = s;
  clockDelta = s.config.simNow - Date.now();
  attacks = new Map((s.attacks || []).map((a) => [a.id, a]));
  renderHeader();
  renderRoles();
  renderOffice();
  renderAlerts();
  renderAttacks();
  renderQueue();
  const tab = $('.tabs [aria-selected=true]').dataset.tab;
  if (tab === 'policy') renderPolicy();
  if (tab === 'audit') renderAudit();
  if (tab === 'analytics') renderAnalytics();
  if (tab === 'settings') renderSettings();
  if (drawerPid) renderDrawer();
}

const roleOf = (id) => ST.roles.find((r) => r.id === id);
const deptColor = (d) => ST.depts[d]?.color || '#94a3b8';

function renderHeader() {
  $('#modes').innerHTML = MODE_ORDER.map((m) => `<button data-m="${m}" aria-pressed="${ST.config.mode === m}">${MODE_LABEL[m][0]}<small>${MODE_LABEL[m][1]}</small></button>`).join('');
  $('#kAllow').textContent = ST.stats.allow;
  $('#kDeny').textContent = ST.stats.deny;
  $('#kPlayers').textContent = ST.players.filter((p) => p.status === 'active' && !p.bot).length;
  $('#sessCode').textContent = ST.code;
  const lock = ST.config.lockdown;
  $('#btnLock').innerHTML = `${icon(lock ? 'unlock' : 'lock')} ${lock ? 'Lockdown\'ni bekor qilish' : 'LOCKDOWN'}`;
  $('#btnLock').setAttribute('aria-pressed', lock);
  $('#lockBanner').hidden = !lock;
  $('#btnInsider').innerHTML = `${icon('zap')} Insider hujum ssenariysi`;
  $('#btnReplay').innerHTML = `${icon('play')} Replay`;
  $('#ctrlClockIco').innerHTML = icon('clock');
  const sim = Math.abs(ST.config.timeOffset) > 60000;
  $('#clock').classList.toggle('sim', sim);
  $('#clockLbl').textContent = sim ? 'Simulyatsiya soati' : 'Real vaqt';
  if (document.activeElement !== $('#hourRange')) $('#hourRange').value = ST.config.hour;
  tickClock();
}
function tickClock() {
  if (!ST) return;
  const d = new Date(Date.now() + clockDelta);
  $('#clockVal').textContent = hhmmss(d);
  const h = d.getHours();
  $('#clock').classList.toggle('night', h < 9 || h >= 18);
}
setInterval(tickClock, 1000);

$('#modes').addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (b) admin('config', { mode: b.dataset.m }); });
$('#hourRange').addEventListener('change', (e) => admin('config', { hour: Number(e.target.value), minute: 0 }));
$('#quickHours').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.real) admin('config', { realtime: true }); else admin('config', { hour: Number(b.dataset.h), minute: 0 });
});
$('#btnLock').addEventListener('click', () => admin('config', { lockdown: !ST.config.lockdown }));
$('#btnInsider').addEventListener('click', async () => { const r = await admin('scenario/insider'); if (r.ok) toast('Ssenariy: "Jasur" uydan, shaxsiy noutbukdan ma\'lumot o\'g\'irlashga urinmoqda…', 'wa'); });
$('#btnReplay').addEventListener('click', replay);

// ------------------------------------------------------------ lavozimlar va QR
function renderRoles() {
  const counts = {};
  ST.players.forEach((p) => { if (p.status === 'active' && !p.bot) counts[p.role] = (counts[p.role] || 0) + 1; });
  const byDept = {};
  ST.roles.forEach((r) => (byDept[r.dept] = byDept[r.dept] || []).push(r));
  let html = `<button class="rolecard qr-all" data-qr="" style="--dc:var(--brand2)"><span class="av">${icon('qr')}</span><span class="t"><b>Umumiy QR</b><span>Talaba lavozimni o'zi tanlaydi</span></span></button>`;
  for (const [d, roles] of Object.entries(byDept)) {
    html += `<div class="dept-h" style="--dc:${deptColor(d)}"><i></i>${esc(ST.depts[d].name)}</div>`;
    html += roles.map((r) => `<button class="rolecard" data-qr="${r.id}" style="--dc:${deptColor(r.dept)}">
      <span class="av">${esc(r.short)}</span>
      <span class="t"><b>${esc(r.title)}</b><span>${esc(r.desc)}</span></span>
      <span class="n">${levelBar(r.clearance)}${counts[r.id] ? `<span class="chip">${counts[r.id]}</span>` : ''}</span></button>`).join('');
  }
  $('#roleList').innerHTML = html;
}
$('#roleList').addEventListener('click', (e) => { const b = e.target.closest('[data-qr]'); if (b) openQr(b.dataset.qr); });

async function openQr(role) {
  const r = await api(`/api/admin/qr?role=${encodeURIComponent(role)}`, { token: TOKEN });
  if (!r.ok) return;
  const ro = role ? roleOf(role) : null;
  const color = ro ? deptColor(ro.dept) : 'var(--brand2)';
  qrRole = role;
  const holders = ST.players.filter((p) => p.status === 'active' && (!role || p.role === role) && !p.bot);
  qrModal = modal(`
    <div class="mh" style="border-bottom-color:${color}">
      <div class="logo-mark" style="background:${color};color:#0a1020">${ro ? esc(ro.short) : icon('qr')}</div>
      <div><h2 style="font-size:24px">${ro ? esc(ro.title) : 'IBcorporation\'ga qo\'shilish'}</h2>
      <div class="mu sm">${ro ? `${esc(ST.depts[ro.dept].name)} · ruxsat darajasi ${ro.clearance} (${esc(ST.levels[ro.clearance])})` : 'Lavozimni telefonda tanlaysiz'}</div></div>
      <button class="x btn-ghost" data-close aria-label="Yopish">×</button>
    </div>
    <div class="mb col" style="gap:14px">
      <div class="qr-box">${r.data.svg}</div>
      <div class="qr-url">${esc(r.data.url)}</div>
      <p class="mu sm" style="margin:0;text-align:center">Telefon kamerasi bilan skanerlang → ismingizni yozing → siz ${ro ? `<b style="color:${color}">${esc(ro.title)}</b>` : 'xodim'}siz.</p>
      <div><div class="mu xs" style="margin-bottom:6px">Shu lavozimda: <b id="qrCount">${holders.length}</b></div><div class="qr-joined" id="qrJoined">${holders.map((p) => `<span class="chip ok">${esc(p.name)}</span>`).join('')}</div></div>
    </div>`, { wide: 620, onClose: () => { qrModal = null; qrRole = undefined; } });
}

function onJoined(p) {
  if (p.bot) { toast(`${p.name} tizimga kirdi (uydan, shaxsiy qurilma)`, 'wa'); return; }
  const c = deptColor(p.dept);
  const fx = $('#joinFx');
  fx.hidden = false;
  fx.innerHTML = `<div class="card" style="--dc:${c}"><div class="av">${esc(initials(p.name))}</div><h2>${esc(p.name)}</h2><p>endi — ${esc(p.roleTitle)}</p></div>`;
  clearTimeout(onJoined.t);
  onJoined.t = setTimeout(() => { fx.hidden = true; }, 2600);
  if (qrModal && (qrRole === '' || qrRole === p.role)) {
    const box = $('#qrJoined'); if (box) box.insertAdjacentHTML('beforeend', `<span class="chip ok">✓ ${esc(p.name)}</span>`);
    const n = $('#qrCount'); if (n) n.textContent = Number(n.textContent) + 1;
  }
}

// ------------------------------------------------------------ ofis
function renderOffice() {
  const ps = ST.players;
  $('#onlineCount').textContent = ps.length ? `${ps.filter((p) => p.online && p.status === 'active').length} onlayn / ${ps.length}` : '';
  if (!ps.length) {
    $('#office').innerHTML = `<div class="empty" style="padding:70px 20px">${icon('users', '')}<h2 style="margin:14px 0 8px;color:var(--ink)">Ofis hozircha bo'sh</h2><p>Chapdagi lavozimni bosing — QR kod chiqadi.<br>Talaba telefonida skanerlaydi va shu lavozimdagi xodimga aylanadi.</p></div>`;
    return;
  }
  const byDept = {};
  ps.forEach((p) => (byDept[p.dept] = byDept[p.dept] || []).push(p));
  const now = Date.now();
  const atkA = new Set(), atkT = new Set();
  attacks.forEach((a) => { if (a.status === 'running') { atkA.add(a.attackerId); atkT.add(a.targetId); } });
  let html = '';
  for (const d of Object.keys(ST.depts)) {
    if (!byDept[d]) continue;
    html += `<div class="zone" style="--dc:${deptColor(d)}"><div class="zone-h">${esc(ST.depts[d].name)} <span class="mu xs">${byDept[d].length}</span></div><div class="people">`;
    html += byDept[d].map((p) => {
      const f = flashes.get(p.id);
      const cls = [p.status !== 'active' ? 'term' : '', p.bot ? 'bot' : '', !seenPlayers.has(p.id) ? 'new' : '', f && f.until > now ? f.cls : '', atkT.has(p.id) ? 'under-attack' : '', atkA.has(p.id) ? 'attacking' : '', p.compromised ? 'compromised' : ''].join(' ');
      const unsafeLoc = p.loc !== 'office', unsafeDev = p.device !== 'corporate';
      const secIco = p.compromised ? `<span title="Buzilgan hisob" style="color:var(--no)">${icon('unlock')}</span>` : p.mfa ? `<span title="MFA yoqilgan" style="color:var(--brand2)">${icon('shield')}</span>` : p.weak ? `<span title="Zaif parol" style="color:var(--wa)">${icon('key')}</span>` : '';
      const last = p.last ? `<span class="last ${p.last.allow ? 'ok' : 'no'}">${p.last.allow ? 'RUXSAT' : 'RAD'}</span>` : '';
      return `<button class="person ${cls}" data-pid="${p.id}" style="--dc:${deptColor(p.dept)}">
        <span class="av">${esc(initials(p.name))}<span class="dot ${p.online && p.status === 'active' ? 'on' : ''}"></span></span>
        <span class="t"><b>${esc(p.name)}</b><span>${esc(p.roleTitle)}</span>
          <span class="ctx"><span class="${unsafeLoc ? 'warn' : ''}" title="Joylashuv">${icon(p.loc === 'office' ? 'office' : p.loc === 'home' ? 'home' : 'coffee')}</span><span class="${unsafeDev ? 'warn' : ''}" title="Qurilma">${icon(p.device === 'corporate' ? 'laptop' : 'phone')}</span>${p.onCall ? `<span title="Navbatchi">${icon('clock')}</span>` : ''}${secIco}${p.tempGrants.length ? `<span title="Vaqtinchalik ruxsat" style="color:var(--brand2)">${icon('key')}</span>` : ''}<span class="xs mono" style="margin-left:auto"><span style="color:var(--ok)">${p.stats.allow}</span>/<span style="color:var(--no)">${p.stats.deny}</span></span></span>
        </span>${last}</button>`;
    }).join('');
    html += '</div></div>';
  }
  $('#office').innerHTML = html;
  ps.forEach((p) => seenPlayers.add(p.id));
}
$('#office').addEventListener('click', (e) => { const b = e.target.closest('[data-pid]'); if (b) openDrawer(Number(b.dataset.pid)); });

// ------------------------------------------------------------ qarorlar oqimi
function onDecision(ev) {
  if (replaying) return;
  feed.unshift(ev);
  feed = feed.slice(0, 120);
  flashes.set(ev.player.id, { cls: ev.allow ? 'flash-ok' : 'flash-no', until: Date.now() + 1600 });
  setTimeout(() => renderOffice(), 1650);
  $('#latency').textContent = `PDP: ${ev.latencyMs.toFixed(2)} ms`;
  renderFeed();
}
function renderFeed(list = feed, tag = '') {
  if (!list.length) { $('#feed').innerHTML = `<div class="empty sm">Xodimlar hujjatlarni ochganda qarorlar shu yerda paydo bo'ladi.</div>`; return; }
  $('#feed').innerHTML = list.slice(0, 80).map((ev, i) => `
    <button class="ev ${ev.allow ? 'ok' : 'no'}" data-i="${i}">
      <span class="bar"></span>
      <span><div class="l1"><b>${esc(ev.player.name)}</b> <span class="mu">(${esc(ev.player.roleTitle)})</span> → ${esc(ev.resName)} · <b>${esc(ev.actionTitle)}</b></div>
      ${ev.allow ? '' : `<div class="l2">${esc(ev.reason || '')}</div>`}</span>
      <span class="r"><span class="chip ${ev.allow ? 'ok' : 'no'}">${ev.allow ? 'RUXSAT' : 'RAD'}</span><span>${tag || esc(ev.decisive || ev.mode)} · ${hhmmss(new Date(ev.ts))}</span></span>
    </button>`).join('');
  $('#feed').dataset.src = tag ? 'replay' : 'live';
}
$('#feed').addEventListener('click', (e) => {
  const b = e.target.closest('[data-i]'); if (!b || $('#feed').dataset.src === 'replay') return;
  const ev = feed[Number(b.dataset.i)]; if (!ev) return;
  modal(`<div class="mh"><span class="chip ${ev.allow ? 'ok' : 'no'}" style="font-size:14px">${ev.allow ? 'RUXSAT' : 'RAD ETILDI'}</span><div><h3>${esc(ev.player.name)} → ${esc(ev.resName)}</h3><div class="mu sm">${esc(ev.player.roleTitle)} · ${esc(ev.actionTitle)} · rejim ${esc(ev.mode)}</div></div><button class="x btn-ghost" data-close aria-label="Yopish">×</button></div>
    <div class="mb"><h4 class="mu sm" style="margin-bottom:6px">Nega? — har bir tekshiruv (explain)</h4>${checksHtml(ev.checks)}<p class="mu xs" style="margin-bottom:0">Audit yozuvi #${ev.id} · PDP qaror vaqti ${ev.latencyMs.toFixed(3)} ms</p></div>`, { wide: 620 });
});

function renderAlerts() {
  const a = ST.alerts.slice().reverse();
  $('#alertCount').textContent = a.length;
  $('#alerts').innerHTML = a.length ? a.map((x) => `<div class="alert ${x.severity} ${freshAlerts.has(x.id) ? 'fresh' : ''}">${icon('alert')}<div><div>${esc(x.text)}</div><div class="mu xs">${hhmmss(new Date(x.ts))} · ${esc(x.type)}</div></div></div>`).join('') : `<div class="empty sm">Hozircha tinch. Qoida: 1 daqiqada 3 ta rad, tungi urinish, xavfsiz bo'lmagan muhit, SoD buzilishi, bloklangan token.</div>`;
}

function renderAttacks() {
  const list = [...attacks.values()].filter((a) => a.status === 'running');
  $('#attackPane').hidden = !list.length;
  if (!list.length) { $('#attacks').innerHTML = ''; return; }
  $('#attackCount').textContent = list.length;
  $('#attacks').innerHTML = list.map((a) => `<div class="atk-row"><div class="sm"><b>${esc(a.attackerName)}</b> <span class="mu">(${esc(a.attackerRoleTitle || '')})</span> → <b style="color:#fca5a5">${esc(a.targetName)}</b></div><div class="atk-bar"><i style="width:${a.progress}%"></i></div><div class="mu xs">${a.progress}% · parol tanlash (brute-force) hujumi</div></div>`).join('');
}

function renderQueue() {
  const pend = ST.requests.filter((r) => r.status === 'pending');
  $('#queuePane').hidden = !pend.length;
  $('#queue').innerHTML = pend.map((r) => `<div class="qitem"><div><b>${esc(r.name)}</b> <span class="mu">(${esc(r.roleTitle)})</span></div>
    <div>"${esc(r.resName)}" — <b>${esc(ST.actions[r.act])}</b></div>${r.reason ? `<div class="mu xs">«${esc(r.reason)}»</div>` : ''}
    <div class="row" style="margin-top:6px"><button class="btn-ok btn-sm" data-req="${r.id}" data-ap="1">Tasdiqlash (10 daq)</button><button class="btn-no btn-sm" data-req="${r.id}" data-ap="0">Rad etish</button></div></div>`).join('');
}
$('#queue').addEventListener('click', (e) => { const b = e.target.closest('[data-req]'); if (b) admin(`requests/${b.dataset.req}`, { approve: b.dataset.ap === '1' }); });

// ------------------------------------------------------------ xodim kartasi (boshqaruv)
function openDrawer(pid) {
  drawerPid = pid;
  drawer = modal('<div id="drawerBody" class="drawer"></div>', { wide: 600, onClose: () => { drawerPid = null; drawer = null; } });
  renderDrawer();
}
function renderDrawer() {
  const p = ST.players.find((x) => x.id === drawerPid);
  const box = $('#drawerBody'); if (!box) return;
  if (!p) { drawer && drawer.close(); return; }
  const c = deptColor(p.dept);
  const segBtn = (field, val, label) => `<button data-f="${field}" data-v="${val}" aria-pressed="${p[field] === val}">${label}</button>`;
  box.innerHTML = `
    <div class="mh" style="border-bottom-color:${c}">
      <div class="logo-mark" style="background:${c};color:#0a1020;border-radius:50%">${esc(initials(p.name))}</div>
      <div><h2 style="font-size:22px">${esc(p.name)} ${p.bot ? '<span class="chip wa">bot</span>' : ''}</h2><div class="mu sm">${esc(p.roleTitle)} · ${esc(ST.depts[p.dept].name)}</div></div>
      <button class="x btn-ghost" data-close aria-label="Yopish">×</button>
    </div>
    <div class="mb">
      <div class="kv">
        <span>Holat</span><b>${p.status === 'active' ? '<span class="chip ok">faol</span>' : '<span class="chip no">bo\'shatilgan — token qora ro\'yxatda</span>'} ${p.online ? '<span class="chip">onlayn</span>' : ''}</b>
        <span>Ruxsat darajasi</span><b>${levelBar(p.clearance)} ${esc(ST.levels[p.clearance])}</b>
        <span>Statistika</span><b><span style="color:var(--ok)">${p.stats.allow} ruxsat</span> · <span style="color:var(--no)">${p.stats.deny} rad</span></b>
        <span>Vaqtinchalik</span><b>${p.tempGrants.length ? p.tempGrants.map((g) => `<span class="chip">${esc(g.res)}:${esc(g.act)}</span>`).join(' ') : '<span class="mu">yo\'q</span>'}</b>
      </div>
      <h4>Lavozim (mover — rolni almashtirish)</h4>
      <select id="dRole">${ST.roles.map((r) => `<option value="${r.id}" ${r.id === p.role ? 'selected' : ''}>${esc(r.title)}</option>`).join('')}</select>
      <h4>Kontekst (ABAC atributlari)</h4>
      <div class="row wrap">
        <div class="seg">${segBtn('loc', 'office', 'Ofis')}${segBtn('loc', 'home', 'Uy')}${segBtn('loc', 'cafe', 'Kafe')}</div>
        <div class="seg">${segBtn('device', 'corporate', 'Korporativ')}${segBtn('device', 'personal', 'Shaxsiy')}</div>
        <div class="seg"><button data-oncall="1" aria-pressed="${p.onCall}">Navbatchi</button></div>
      </div>
      <h4>Hayot sikli (Joiner–Mover–Leaver)</h4>
      <div class="row wrap">
        ${p.status === 'active' ? `<button class="btn-no" id="dTerm">${icon('logout')} Ishdan bo'shatish (leaver)</button>` : `<button class="btn-ok" id="dRestore">Qayta ishga olish</button>`}
        <button class="btn-ghost btn-sm" id="dKick">Sessiyadan o'chirish</button>
      </div>
    </div>`;
  $('#dRole').addEventListener('change', (e) => admin(`players/${p.id}`, { role: e.target.value }));
  $$('[data-f]', box).forEach((b) => b.addEventListener('click', () => admin(`players/${p.id}`, { [b.dataset.f]: b.dataset.v })));
  $('[data-oncall]', box).addEventListener('click', () => admin(`players/${p.id}`, { onCall: !p.onCall }));
  $('#dTerm')?.addEventListener('click', () => admin(`players/${p.id}/terminate`));
  $('#dRestore')?.addEventListener('click', () => admin(`players/${p.id}/restore`));
  $('#dKick').addEventListener('click', () => { admin(`players/${p.id}/kick`); drawer && drawer.close(); });
}

// ------------------------------------------------------------ tablar
$('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  $$('.tabs [data-tab]').forEach((x) => x.setAttribute('aria-selected', x === b));
  $$('.tab').forEach((t) => (t.hidden = t.id !== `tab-${b.dataset.tab}`));
  setState(ST);
  if (b.dataset.tab === 'audit') loadAudit();
});

// ------------------------------------------------------------ siyosat muharriri
function effRoles(role) {
  const out = [];
  const walk = (r) => { if (!r || out.includes(r)) return; out.push(r); (ST.hierarchy[r] || []).forEach(walk); };
  walk(role);
  return out;
}
function renderPolicy() {
  const rows = [{ id: 'employee', title: 'Xodim (bazaviy rol)', dept: 'general' }, ...ST.roles];
  const head = `<thead><tr><th style="left:0;z-index:3;text-align:left">Rol \\ Resurs</th>${ST.resources.map((r) => `<th title="${esc(r.name)}">${esc(r.name.length > 16 ? r.name.slice(0, 15) + '…' : r.name)}<span class="lv">${levelChip(r.level, ST.levels)}</span></th>`).join('')}</tr></thead>`;
  const body = rows.map((ro) => {
    const inherited = effRoles(ro.id).slice(1);
    const parents = (ST.hierarchy[ro.id] || []).map((x) => x === 'employee' ? 'xodim' : roleOf(x)?.short).join(', ');
    return `<tr><th style="--dc:${deptColor(ro.dept)}">${esc(ro.title)}${parents ? `<div class="mu xs">⊃ ${esc(parents)}</div>` : ''}</th>${ST.resources.map((res) => {
      const acts = res.system ? ['create', 'approve'] : ['read', 'write', 'delete', 'share'];
      return `<td><span class="pc">${acts.map((a) => {
        const direct = (ST.perms[ro.id]?.[res.id] || []).includes(a);
        const inh = !direct && inherited.some((r) => (ST.perms[r]?.[res.id] || []).includes(a));
        return `<button class="${direct ? 'on' : inh ? 'inh' : ''}" data-role="${ro.id}" data-res="${res.id}" data-act="${a}" data-on="${direct}" title="${esc(ST.actions[a])}${inh ? ' (meros)' : ''}">${ACT_LETTER[a]}</button>`;
      }).join('')}</span></td>`;
    }).join('')}</tr>`;
  }).join('');
  $('#matrix').innerHTML = head + `<tbody>${body}</tbody>`;
  $('#permLegend').innerHTML = Object.entries(ACT_LETTER).map(([a, l]) => `<span><b class="mono">${l}</b> = ${esc(ST.actions[a])}</span>`).join('');
  $('#modelCards').innerHTML = MODE_ORDER.map((m) => `<div class="panel mcard ${ST.config.mode === m ? 'cur' : ''}"><h4>${MODE_INFO[m][0]}</h4><p>${MODE_INFO[m][1]}</p></div>`).join('');
}
$('#matrix').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  admin('perms', { role: b.dataset.role, resource: b.dataset.res, action: b.dataset.act, on: b.dataset.on !== 'true' });
});
$('#permReset').addEventListener('click', () => admin('perms/reset'));

// ------------------------------------------------------------ audit
async function loadAudit() {
  const r = await api('/api/admin/audit', { token: TOKEN });
  if (r.ok) { fullAudit = r.data.entries; renderAudit(); }
}
function renderAudit() {
  const entries = (fullAudit && fullAudit.length >= ST.auditTotal - 1 ? fullAudit : ST.audit).slice().reverse();
  const vm = new Map((verifyState?.rows || []).map((x) => [x.id, x]));
  $('#auditTable').innerHTML = `<thead><tr><th>#</th><th>Vaqt</th><th>Kim</th><th>Amal</th><th>Resurs</th><th>Natija</th><th>Sabab</th><th>prev_hash</th><th>hash</th></tr></thead><tbody>${entries.map((e) => {
    const v = vm.get(e.id);
    const cls = v ? (!v.ok ? 'bad' : v.untrusted ? 'untr' : 'good') : '';
    return `<tr class="${cls}"><td class="mono">${e.id}</td><td class="mono">${hhmmss(new Date(e.ts))}</td><td>${esc(e.actor)}</td><td class="mono">${esc(e.action)}</td><td>${esc(e.resource || '')}</td>
      <td class="res-${esc(e.result)}">${esc(e.result)}</td><td class="sm" style="max-width:420px">${esc(e.reason || '')}</td>
      <td class="h">${esc(e.prevHash.slice(0, 10))}…</td><td class="h">${esc(e.hash.slice(0, 10))}…${v && !v.ok ? ' ✕' : ''}</td></tr>`;
  }).join('')}</tbody>`;
}
$('#auditVerify').addEventListener('click', async () => {
  const r = await admin('audit/verify');
  if (!r.ok) return;
  verifyState = r.data;
  const v = r.data;
  $('#verifyResult').innerHTML = v.ok
    ? `<div class="big ok">${icon('shield')} Zanjir butun — ${v.total} ta yozuvning hammasi tasdiqlandi</div>`
    : `<div class="big no">${icon('alert')} ZANJIR UZILGAN: #${v.firstBad}-yozuv o'zgartirilgan. Undan keyingi ${v.total - v.firstBad} ta yozuvga ishonib bo'lmaydi!</div>`;
  await loadAudit();
});
$('#auditTamper').addEventListener('click', async () => {
  const r = await admin('audit/tamper');
  if (r.ok) { toast(`"Hujumchi" #${r.data.id}-yozuvni bazada qo'lda o'zgartirdi. Endi tekshirib ko'ring.`, 'wa'); verifyState = null; $('#verifyResult').innerHTML = ''; loadAudit(); }
});
$('#auditRestore').addEventListener('click', async () => { await admin('audit/restore'); verifyState = null; $('#verifyResult').innerHTML = ''; loadAudit(); toast('Asl yozuvlar tiklandi', 'ok'); });

// ------------------------------------------------------------ replay
async function replay() {
  if (replaying) return;
  const r = await api('/api/admin/audit', { token: TOKEN });
  if (!r.ok) return;
  const evs = r.data.entries.filter((e) => e.result === 'allow' || e.result === 'deny').filter((e) => e.resource);
  if (!evs.length) return toast('Hali qayta o\'ynatadigan qaror yo\'q', 'wa');
  replaying = true;
  $('#btnReplay').disabled = true;
  const list = [];
  const resName = (id) => ST.resources.find((x) => x.id === id)?.name || id;
  toast(`Replay: ${evs.length} ta qaror boshidan qayta o'ynatilmoqda`, '');
  for (const e of evs) {
    list.unshift({ ts: e.ts, allow: e.result === 'allow', player: { name: e.actor, roleTitle: roleOf(e.role)?.title || e.role || '' }, resName: resName(e.resource), actionTitle: ST.actions[e.action] || e.action, reason: e.reason, mode: e.model });
    renderFeed(list, 'REPLAY');
    await new Promise((ok) => setTimeout(ok, Math.max(90, 6000 / evs.length)));
  }
  await new Promise((ok) => setTimeout(ok, 2500));
  replaying = false;
  $('#btnReplay').disabled = false;
  renderFeed();
}

// ------------------------------------------------------------ tahlil
function renderAnalytics() {
  $('#lp').innerHTML = ST.leastPrivilege.map((x) => {
    const c = x.score >= 60 ? 'var(--ok)' : x.score >= 25 ? 'var(--wa)' : 'var(--no)';
    return `<div class="lp-row"><span>${esc(x.title)} <span class="mu xs">(${x.holders} xodim)</span></span><div class="lp-bar"><i style="width:${x.score}%;background:${c}"></i></div><span class="mono sm">${x.used}/${x.granted} · ${x.score}%</span></div>`;
  }).join('');
  $('#heat').innerHTML = `<div class="heat">${ST.resources.map((r) => {
    const h = ST.heat[r.id] || { allow: 0, deny: 0 };
    const tot = h.allow + h.deny;
    const ratio = tot ? h.deny / tot : 0;
    const bg = tot ? `rgba(${Math.round(34 + ratio * 205)},${Math.round(197 - ratio * 129)},${Math.round(94 - ratio * 26)},${0.12 + Math.min(tot, 20) / 60})` : 'var(--bg2)';
    return `<div class="hcell" style="background:${bg}"><b>${esc(r.name)}</b>${levelChip(r.level, ST.levels)}<div class="mono" style="margin-top:6px"><span style="color:#86efac">${h.allow}</span> / <span style="color:#fca5a5">${h.deny}</span></div></div>`;
  }).join('')}</div>`;
  $('#aclList').innerHTML = ST.acl.length ? ST.acl.slice().reverse().map((g) => `<div class="qitem"><b>${esc(g.byName)}</b> → <b>${esc(g.granteeName)}</b>: "${esc(g.resName)}" (${g.actions.map((a) => esc(ST.actions[a])).join(', ')})${g.canReshare ? ' <span class="chip wa">qayta ulasha oladi</span>' : ''}</div>`).join('') : '<div class="empty sm">Hali hech kim hech narsa ulashmagan.</div>';
  $('#payList').innerHTML = ST.payments.length ? ST.payments.slice().reverse().map((p) => `<div class="qitem"><b>№${p.id}</b> ${money(p.amount)} so'm — ${esc(p.purpose)}<div class="mu xs">Yaratdi: ${esc(p.createdByName)}${p.approvedByName ? ` · Tasdiqladi: ${esc(p.approvedByName)}` : ''}</div> <span class="chip ${p.status === 'approved' ? 'ok' : 'wa'}">${p.status === 'approved' ? 'tasdiqlangan' : 'kutilmoqda'}</span></div>`).join('') : '<div class="empty sm">To\'lovlar yo\'q. Bosh buxgalter yaratadi, Moliya direktori tasdiqlaydi.</div>';
}

// ------------------------------------------------------------ sozlamalar
function renderSettings() {
  $('#baseUrl').innerHTML = ST.urls.map((u) => `<option value="${esc(u.url)}" ${u.url === ST.baseUrl ? 'selected' : ''}>${esc(u.url)} — ${esc(u.label)}</option>`).join('');
}
$('#baseUrl').addEventListener('change', (e) => admin('config', { baseUrl: e.target.value }));
$('#newSession').addEventListener('click', async () => {
  const b = $('#newSession');
  if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Ishonchingiz komilmi? Yana bosing'; setTimeout(() => { b.dataset.confirm = ''; b.textContent = 'Yangi dars boshlash'; }, 4000); return; }
  const r = await admin('session/new');
  if (r.ok) { feed = []; seenPlayers.clear(); verifyState = null; fullAudit = null; renderFeed(); toast(`Yangi sessiya: ${r.data.code}`, 'ok'); }
  b.dataset.confirm = ''; b.textContent = 'Yangi dars boshlash';
});
$('#logout').addEventListener('click', () => { localStorage.removeItem('ibc_admin'); location.reload(); });

renderFeed();
boot();
