// IBcorporation IAM Lab — server
// Har bir harakat REST orqali keladi va zanjirdan o'tadi:
//   auth (token + qora ro'yxat) → PEP → PIP (atributlar) → PDP (siyosat) → audit (hash-zanjir) → Socket.io (monitor)
const express = require('express');
const http = require('http');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { Server } = require('socket.io');

const D = require('./src/data');
const policy = require('./src/policy');
const { AuditLog } = require('./src/audit');

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PIN = String(process.env.ADMIN_PIN || '1234');
const SECRET = process.env.SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL = 3 * 60 * 60 * 1000; // dars davomida 3 soat

// ---------------------------------------------------------------- tarmoq
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) out.push({ name, ip: a.address });
    }
  }
  // Wi-Fi / Ethernet adapterlarini birinchi qo'yamiz, virtual adapterlarni oxiriga
  const score = (x) => (/wi-?fi|wlan|wireless|ethernet|en0|eth0/i.test(x.name) ? 0 : /vethernet|virtual|vmware|vbox|docker|wsl|hyper/i.test(x.name) ? 2 : 1);
  return out.sort((a, b) => score(a) - score(b));
}
function candidateUrls() {
  const urls = lanAddresses().map((a) => ({ label: `${a.name} — ${a.ip}`, url: `http://${a.ip}:${PORT}` }));
  if (process.env.PUBLIC_URL) urls.unshift({ label: 'PUBLIC_URL', url: process.env.PUBLIC_URL.replace(/\/$/, '') });
  urls.push({ label: 'Faqat shu kompyuter', url: `http://localhost:${PORT}` });
  return urls;
}

// ---------------------------------------------------------------- token (HMAC imzoli)
const b64 = (s) => Buffer.from(s).toString('base64url');
function sign(payload) {
  const body = b64(JSON.stringify({ ...payload, exp: Date.now() + TOKEN_TTL, jti: crypto.randomBytes(8).toString('hex') }));
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}
function verifyToken(tok) {
  if (!tok || typeof tok !== 'string' || !tok.includes('.')) return null;
  const [body, sig] = tok.split('.');
  const good = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}

// ---------------------------------------------------------------- holat (sessiya = dars)
let S;
const clone = (o) => JSON.parse(JSON.stringify(o));
function randCode() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 4 }, () => abc[crypto.randomInt(abc.length)]).join('');
}
function newSession() {
  const prevBase = S?.baseUrl;
  if (S && S.attacks) for (const a of S.attacks.values()) if (a.timer) clearInterval(a.timer);
  S = {
    code: randCode(),
    startedAt: Date.now(),
    baseUrl: prevBase || candidateUrls()[0].url,
    config: { mode: 'HYBRID', timeOffset: 0, clockFrozen: false, lockdown: false },
    players: new Map(),
    attacks: new Map(),
    acl: [],
    payments: [],
    requests: [],
    alerts: [],
    perms: clone(D.DEFAULT_PERMS),
    audit: new AuditLog(),
    usage: {},
    denyWin: new Map(),
    alertSeen: new Map(),
    rate: new Map(),
    blacklist: new Set(),
    heat: {},
    stats: { allow: 0, deny: 0 },
    seq: 1,
  };
  S.audit.append({ actor: 'superadmin', action: 'session:start', result: 'info', reason: `Yangi dars sessiyasi, kod ${S.code}` });
}
newSession();

const nextId = () => S.seq++;
const simNow = () => Date.now() + S.config.timeOffset;
function simClock() {
  const d = new Date(simNow());
  return { hour: d.getHours(), minute: d.getMinutes(), iso: d.toISOString(), simNow: d.getTime() };
}

// ---------------------------------------------------------------- PIP — atributlar manbai
function subjectOf(p) {
  const r = D.roleById(p.role);
  return {
    id: p.id, name: p.name, role: p.role, dept: r.dept, clearance: r.clearance, seniority: r.seniority,
    crossDept: !!r.crossDept, readOnly: !!r.readOnly, onCall: !!p.onCall, tempGrants: p.tempGrants,
  };
}
function envOf(p) {
  const c = simClock();
  return { hour: c.hour, minute: c.minute, loc: p.loc, device: p.device };
}

// ---------------------------------------------------------------- real vaqt
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false } });

function publicPlayer(p) {
  const r = D.roleById(p.role);
  return {
    id: p.id, name: p.name, role: p.role, roleTitle: r.title, short: r.short, dept: r.dept, clearance: r.clearance,
    status: p.status, loc: p.loc, device: p.device, onCall: p.onCall, online: p.online, bot: !!p.bot,
    joinedAt: p.joinedAt, last: p.last, stats: p.stats, tempGrants: p.tempGrants.filter((g) => g.exp > Date.now()),
    mfa: !!p.mfa, weak: pwStrength(p) <= 1, strength: pwStrength(p), compromised: !!p.compromised,
  };
}
function leastPrivilege() {
  return D.ROLES.map((r) => {
    const granted = policy.grantedSet(r.id, S.perms);
    const used = S.usage[r.id] || new Set();
    const usedGranted = [...used].filter((x) => granted.has(x)).length;
    const holders = [...S.players.values()].filter((p) => p.role === r.id).length;
    return { role: r.id, title: r.title, granted: granted.size, used: usedGranted, holders, score: granted.size ? Math.round((usedGranted / granted.size) * 100) : 0 };
  });
}
function snapshot() {
  return {
    company: D.COMPANY, code: S.code, startedAt: S.startedAt, baseUrl: S.baseUrl, urls: candidateUrls(),
    config: { ...S.config, ...simClock(), modes: policy.MODES },
    roles: D.ROLES, depts: D.DEPTS, resources: D.RESOURCES, levels: D.LEVELS, actions: D.ACTIONS,
    hierarchy: D.HIERARCHY, perms: S.perms,
    players: [...S.players.values()].map(publicPlayer),
    acl: S.acl, payments: S.payments, requests: S.requests.slice(-40),
    alerts: S.alerts.slice(-40), audit: S.audit.entries.slice(-80), auditTotal: S.audit.entries.length,
    stats: S.stats, heat: S.heat, leastPrivilege: leastPrivilege(),
    attacks: [...S.attacks.values()].filter((a) => a.status === 'running').map(attackView),
  };
}
let snapTimer = null;
function pushMonitor() {
  if (snapTimer) return;
  snapTimer = setTimeout(() => { snapTimer = null; io.to('monitor').emit('state', snapshot()); }, 120);
}
function meView(p) {
  return {
    company: D.COMPANY,
    me: publicPlayer(p),
    role: D.roleById(p.role),
    config: { mode: S.config.mode, modeTitle: policy.MODES[S.config.mode], lockdown: S.config.lockdown, ...simClock() },
    resources: D.RESOURCES.filter((r) => !r.system), levels: D.LEVELS, depts: D.DEPTS, actions: D.ACTIONS,
    colleagues: [...S.players.values()].filter((x) => x.id !== p.id && x.status === 'active' && !x.bot).map((x) => ({ id: x.id, name: x.name, roleTitle: D.roleById(x.role).title, mfa: !!x.mfa, weak: pwStrength(x) <= 1, compromised: !!x.compromised })),
    payments: S.payments.slice(-20),
    sharedWithMe: S.acl.filter((g) => g.grantee === p.id),
    myRequests: S.requests.filter((r) => r.playerId === p.id).slice(-10),
    granted: [...policy.grantedSet(p.role, S.perms)],
  };
}
function pushPlayer(p) { io.to(`p:${p.id}`).emit('me', meView(p)); }
function pushAllPlayers() { for (const p of S.players.values()) if (p.status === 'active') pushPlayer(p); }
function everyone() { pushMonitor(); pushAllPlayers(); }

// ---------------------------------------------------------------- alertlar (shubhali faollik)
function raiseAlert(type, p, text, severity = 'high') {
  const key = `${type}:${p ? p.id : '-'}`;
  const last = S.alertSeen.get(key) || 0;
  if (Date.now() - last < 20000) return;
  S.alertSeen.set(key, Date.now());
  const a = { id: nextId(), ts: Date.now(), type, severity, text, playerId: p?.id || null, name: p?.name || null, roleTitle: p ? D.roleById(p.role).title : null };
  S.alerts.push(a);
  if (S.alerts.length > 200) S.alerts.shift();
  S.audit.append({ actor: 'alert-engine', action: `alert:${type}`, resource: null, result: 'alert', reason: text });
  io.to('monitor').emit('alert', a);
  pushMonitor();
}
function trackDeny(p) {
  const now = Date.now();
  const arr = (S.denyWin.get(p.id) || []).filter((t) => now - t < 60000);
  arr.push(now);
  S.denyWin.set(p.id, arr);
  if (arr.length >= 3) raiseAlert('deny-burst', p, `${p.name} (${D.roleById(p.role).title}) 1 daqiqada ${arr.length} marta rad etildi — ruxsatsiz kirishga urinish?`);
}

// ---------------------------------------------------------------- PEP — har bir so'rov shu yerdan o'tadi
function pep(p, resId, action, { extra = [], silent = false } = {}) {
  const obj = D.resById(resId);
  const sub = subjectOf(p);
  const env = envOf(p);
  const t0 = process.hrtime.bigint();
  const d = policy.decide({ sub, obj, act: action, env, mode: S.config.mode, lockdown: S.config.lockdown, perms: S.perms, acl: S.acl, extra });
  d.latencyMs = Number(process.hrtime.bigint() - t0) / 1e6;

  const failing = d.checks.filter((c) => c.ok === false);
  const reason = d.allow ? d.checks.filter((c) => c.ok).map((c) => c.reason).slice(0, 2).join('; ') : failing.map((c) => `[${c.model}] ${c.reason}`).join('; ');
  const entry = S.audit.append({ actor: p.name, actorId: p.id, role: p.role, action, resource: resId, result: d.allow ? 'allow' : 'deny', model: S.config.mode, reason });

  p.last = { allow: d.allow, res: resId, act: action, ts: Date.now() };
  p.stats[d.allow ? 'allow' : 'deny']++;
  S.stats[d.allow ? 'allow' : 'deny']++;
  S.heat[resId] = S.heat[resId] || { allow: 0, deny: 0 };
  S.heat[resId][d.allow ? 'allow' : 'deny']++;
  if (d.allow) { (S.usage[p.role] = S.usage[p.role] || new Set()).add(`${resId}:${action}`); }

  // shubhali faollik qoidalari
  if (!d.allow) trackDeny(p);
  if (obj.level >= 3 && (env.hour < 9 || env.hour >= 18) && !p.onCall) raiseAlert('night-access', p, `${p.name} soat ${String(env.hour).padStart(2, '0')}:${String(env.minute).padStart(2, '0')} da "${obj.name}" (o'ta maxfiy) ga ${D.ACTIONS[action]} urinishi`);
  if (obj.level >= 2 && (p.loc !== 'office' || p.device !== 'corporate')) raiseAlert('unsafe-context', p, `${p.name} ${p.loc === 'home' ? 'uydan' : 'kafedan'}, ${p.device === 'personal' ? 'shaxsiy' : 'korporativ'} qurilmadan "${obj.name}" ga kirmoqchi`, 'medium');
  if (action === 'delete' && obj.level >= 2) raiseAlert('delete-sensitive', p, `${p.name} "${obj.name}" ni o'chirishga urindi (${d.allow ? 'ruxsat berildi' : 'rad etildi'})`, d.allow ? 'high' : 'medium');

  const ev = {
    id: entry.id, ts: Date.now(), allow: d.allow, mode: S.config.mode, action, actionTitle: D.ACTIONS[action],
    res: resId, resName: obj.name, level: obj.level, player: { id: p.id, name: p.name, role: p.role, roleTitle: D.roleById(p.role).title, dept: D.roleById(p.role).dept },
    decisive: d.decisive, reason: failing[0]?.reason || null, checks: d.checks, latencyMs: d.latencyMs,
  };
  if (!silent) io.to('monitor').emit('decision', ev);
  io.to(`p:${p.id}`).emit('decision', ev);
  pushMonitor();
  return d;
}

// ---------------------------------------------------------------- middleware
app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:",
  });
  next();
});

const bearer = (req) => (req.headers.authorization || '').replace(/^Bearer\s+/i, '');

function authPlayer(req, res, next) {
  const t = verifyToken(bearer(req));
  if (!t || t.admin) return res.status(401).json({ error: 'unauthorized', message: 'Token yaroqsiz' });
  if (t.sid !== S.code) return res.status(401).json({ error: 'session_ended', message: 'Dars sessiyasi yangilangan. QR kodni qayta skanerlang.' });
  const p = S.players.get(t.pid);
  if (!p) return res.status(401).json({ error: 'unauthorized', message: 'Xodim topilmadi' });
  if (S.blacklist.has(p.id) || p.status !== 'active') {
    S.audit.append({ actor: p.name, actorId: p.id, role: p.role, action: 'auth', result: 'deny', model: 'AUTH', reason: 'Token qora ro\'yxatda (xodim bo\'shatilgan)' });
    raiseAlert('revoked-token', p, `Bo'shatilgan xodim ${p.name} eski tokeni bilan tizimga kirishga urindi!`);
    return res.status(401).json({ error: 'terminated', message: 'Hisobingiz bloklangan' });
  }
  // oddiy rate limit: 10 soniyada 20 ta so'rov
  const now = Date.now();
  const r = (S.rate.get(p.id) || []).filter((x) => now - x < 10000);
  r.push(now); S.rate.set(p.id, r);
  if (r.length > 20) {
    raiseAlert('rate-limit', p, `${p.name} 10 soniyada ${r.length} ta so'rov yubordi — avtomatlashtirilgan hujum?`, 'medium');
    return res.status(429).json({ error: 'rate_limited', message: 'Juda ko\'p so\'rov. Biroz kuting.' });
  }
  req.player = p;
  next();
}
function authAdmin(req, res, next) {
  const t = verifyToken(bearer(req));
  if (!t || !t.admin) return res.status(401).json({ error: 'unauthorized', message: 'Superadmin sifatida kiring' });
  next();
}
const str = (v, max = 60) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const ok = (res, data = {}) => res.json({ ok: true, ...data });
const bad = (res, msg, code = 400) => res.status(code).json({ error: 'bad_request', message: msg });

// ---------------------------------------------------------------- ochiq API
app.get('/api/info', (req, res) => {
  res.json({ company: D.COMPANY, code: S.code, roles: D.ROLES.map(({ id, title, dept, short, desc, clearance }) => ({ id, title, dept, short, desc, clearance })), depts: D.DEPTS });
});

app.post('/api/join', (req, res) => {
  const code = str(req.body.code, 8).toUpperCase();
  const name = str(req.body.name, 24).replace(/[<>"'`]/g, '');
  const role = str(req.body.role, 20);
  if (code !== S.code) return bad(res, 'Sessiya kodi noto\'g\'ri yoki eskirgan. Katta ekrandagi QR kodni qayta skanerlang.', 403);
  if (!D.roleById(role)) return bad(res, 'Bunday lavozim yo\'q');
  if (name.length < 2) return bad(res, 'Ismingizni kiriting (kamida 2 harf)');
  if (S.players.size >= 120) return bad(res, 'Sessiya to\'lgan');
  const r = D.roleById(role);
  const p = {
    id: nextId(), name, role, status: 'active', loc: 'office', device: 'corporate', onCall: !!r.onCall,
    joinedAt: Date.now(), online: false, tempGrants: [], last: null, stats: { allow: 0, deny: 0 },
    password: '1234', mfa: false, compromised: false,
  };
  S.players.set(p.id, p);
  S.audit.append({ actor: name, actorId: p.id, role, action: 'joiner', result: 'info', model: 'IGA', reason: `Yangi xodim ishga qabul qilindi: ${r.title} (onboarding)` });
  io.to('monitor').emit('joined', publicPlayer(p));
  everyone();
  res.json({ ok: true, token: sign({ pid: p.id, sid: S.code }), player: publicPlayer(p) });
});

// ---------------------------------------------------------------- xodim API
app.get('/api/me', authPlayer, (req, res) => res.json(meView(req.player)));

app.post('/api/me/context', authPlayer, (req, res) => {
  const p = req.player;
  if (['office', 'home', 'cafe'].includes(req.body.loc)) p.loc = req.body.loc;
  if (['corporate', 'personal'].includes(req.body.device)) p.device = req.body.device;
  pushPlayer(p); pushMonitor();
  ok(res, { me: publicPlayer(p) });
});

function docResult(resId, action) {
  if (action === 'read') return { kind: 'table', rows: D.CONTENT[resId] || [] };
  if (action === 'write') return { kind: 'msg', text: 'O\'zgartirish saqlandi. Versiya tarixi yangilandi.' };
  if (action === 'delete') return { kind: 'msg', text: 'Hujjat o\'chirildi. (O\'quv demo: zaxira nusxadan avtomatik tiklandi.)' };
  return { kind: 'msg', text: 'Bajarildi' };
}

app.post('/api/access', authPlayer, (req, res) => {
  const resId = str(req.body.resource, 30), action = str(req.body.action, 10);
  const obj = D.resById(resId);
  if (!obj || obj.system || !['read', 'write', 'delete'].includes(action)) return bad(res, 'Noto\'g\'ri so\'rov');
  const d = pep(req.player, resId, action);
  if (!d.allow) return res.status(403).json({ allow: false, mode: d.mode, checks: d.checks, decisive: d.decisive });
  res.json({ allow: true, mode: d.mode, checks: d.checks, result: docResult(resId, action) });
});

app.post('/api/share', authPlayer, (req, res) => {
  const p = req.player;
  const resId = str(req.body.resource, 30);
  const to = Number(req.body.to);
  const actions = (Array.isArray(req.body.actions) ? req.body.actions : ['read']).filter((a) => ['read', 'write'].includes(a));
  const target = S.players.get(to);
  const obj = D.resById(resId);
  if (!obj || obj.system) return bad(res, 'Resurs topilmadi');
  if (!target || target.status !== 'active' || target.id === p.id) return bad(res, 'Hamkasbni tanlang');
  if (!actions.length) return bad(res, 'Kamida bitta huquq tanlang');
  const d = pep(p, resId, 'share');
  if (!d.allow) return res.status(403).json({ allow: false, mode: d.mode, checks: d.checks, decisive: d.decisive });
  const g = { id: nextId(), res: resId, resName: obj.name, grantee: target.id, granteeName: target.name, by: p.id, byName: p.name, actions, canReshare: !!req.body.canReshare, ts: Date.now() };
  S.acl.push(g);
  S.audit.append({ actor: p.name, actorId: p.id, role: p.role, action: 'acl:grant', resource: resId, result: 'info', model: 'DAC', reason: `${target.name} ga ${actions.map((a) => D.ACTIONS[a]).join(', ')}${g.canReshare ? ' + qayta ulashish' : ''}` });
  io.to(`p:${target.id}`).emit('notify', { kind: 'share', text: `${p.name} siz bilan "${obj.name}" ni ulashdi (${actions.map((a) => D.ACTIONS[a]).join(', ')})` });
  everyone();
  res.json({ allow: true, checks: d.checks, result: { kind: 'msg', text: `"${obj.name}" ${target.name} bilan ulashildi. Bu ACL yozuvi faqat DAC va Gibrid rejimlarida ta'sir qiladi.` } });
});

app.post('/api/payments', authPlayer, (req, res) => {
  const p = req.player;
  const amount = Math.round(Number(req.body.amount));
  const purpose = str(req.body.purpose, 60).replace(/[<>]/g, '') || 'To\'lov';
  if (!(amount > 0 && amount < 1e12)) return bad(res, 'Summani kiriting');
  const d = pep(p, 'payments', 'create');
  if (!d.allow) return res.status(403).json({ allow: false, mode: d.mode, checks: d.checks, decisive: d.decisive });
  const pay = { id: nextId(), amount, purpose, createdBy: p.id, createdByName: p.name, status: 'pending', approvedBy: null, approvedByName: null, ts: Date.now() };
  S.payments.push(pay);
  everyone();
  res.json({ allow: true, checks: d.checks, result: { kind: 'msg', text: `To'lov №${pay.id} yaratildi va tasdiqlashni kutmoqda. Uni siz emas, boshqa rahbar tasdiqlashi kerak (SoD).` } });
});

app.post('/api/payments/:id/approve', authPlayer, (req, res) => {
  const p = req.player;
  const pay = S.payments.find((x) => x.id === Number(req.params.id));
  if (!pay || pay.status !== 'pending') return bad(res, 'To\'lov topilmadi yoki allaqachon ko\'rib chiqilgan');
  const sod = pay.createdBy !== p.id;
  const limitOk = pay.amount <= 50_000_000 || p.role === 'ceo';
  const extra = [
    { model: 'SoD', ok: sod, reason: sod ? 'Vazifalar taqsimoti: to\'lovni boshqa xodim yaratgan' : 'SoD buzilishi: o\'zingiz yaratgan to\'lovni o\'zingiz tasdiqlay olmaysiz' },
    { model: 'LIMIT', ok: limitOk, reason: limitOk ? 'Summa limit doirasida' : '50 mln so\'mdan katta to\'lovni faqat Bosh direktor tasdiqlaydi' },
  ];
  const d = pep(p, 'payments', 'approve', { extra });
  if (!sod) raiseAlert('sod-violation', p, `${p.name} o'zi yaratgan ${pay.amount.toLocaleString('ru-RU')} so'mlik to'lovni o'zi tasdiqlamoqchi bo'ldi (SoD)`);
  if (!d.allow) return res.status(403).json({ allow: false, mode: d.mode, checks: d.checks, decisive: d.decisive });
  pay.status = 'approved'; pay.approvedBy = p.id; pay.approvedByName = p.name;
  everyone();
  res.json({ allow: true, checks: d.checks, result: { kind: 'msg', text: `To'lov №${pay.id} tasdiqlandi.` } });
});

app.post('/api/requests', authPlayer, (req, res) => {
  const p = req.player;
  const resId = str(req.body.resource, 30), action = str(req.body.action, 10);
  if (!D.resById(resId) || !['read', 'write', 'delete', 'share'].includes(action)) return bad(res, 'Noto\'g\'ri so\'rov');
  if (S.requests.some((r) => r.playerId === p.id && r.res === resId && r.act === action && r.status === 'pending')) return bad(res, 'Bu so\'rov allaqachon yuborilgan');
  const r = { id: nextId(), playerId: p.id, name: p.name, roleTitle: D.roleById(p.role).title, res: resId, resName: D.resById(resId).name, act: action, reason: str(req.body.reason, 120).replace(/[<>]/g, ''), status: 'pending', ts: Date.now() };
  S.requests.push(r);
  S.audit.append({ actor: p.name, actorId: p.id, role: p.role, action: 'access:request', resource: resId, result: 'info', model: 'IGA', reason: `${D.ACTIONS[action]} so'raldi: ${r.reason || '(izohsiz)'}` });
  io.to('monitor').emit('request', r);
  everyone();
  ok(res, { request: r });
});

// ---------------------------------------------------------------- superadmin API
app.post('/api/admin/login', (req, res) => {
  const pin = String(req.body.pin || '');
  const good = pin.length === ADMIN_PIN.length && crypto.timingSafeEqual(Buffer.from(pin), Buffer.from(ADMIN_PIN));
  S.audit.append({ actor: 'superadmin', action: 'admin:login', result: good ? 'allow' : 'deny', model: 'AUTH', reason: good ? 'PIN to\'g\'ri' : 'Noto\'g\'ri PIN' });
  if (!good) return res.status(401).json({ error: 'bad_pin', message: 'PIN noto\'g\'ri' });
  res.json({ ok: true, token: sign({ admin: true }) });
});

app.get('/api/admin/state', authAdmin, (req, res) => res.json(snapshot()));

app.get('/api/admin/qr', authAdmin, async (req, res) => {
  const role = str(req.query.role, 20);
  const url = `${S.baseUrl}/join?c=${S.code}${D.roleById(role) ? `&r=${role}` : ''}`;
  const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0a1020', light: '#ffffff' } });
  res.json({ url, svg });
});

app.post('/api/admin/config', authAdmin, (req, res) => {
  const b = req.body, changes = [];
  if (b.mode && policy.MODES[b.mode] && b.mode !== S.config.mode) { S.config.mode = b.mode; changes.push(`rejim → ${b.mode}`); }
  if (typeof b.lockdown === 'boolean' && b.lockdown !== S.config.lockdown) {
    S.config.lockdown = b.lockdown; changes.push(b.lockdown ? 'LOCKDOWN yoqildi' : 'lockdown o\'chirildi');
    io.emit('notify', { kind: b.lockdown ? 'lockdown' : 'info', text: b.lockdown ? 'Xavfsizlik incidenti! Tizim vaqtincha yopildi (LOCKDOWN).' : 'Lockdown bekor qilindi. Tizim ishlayapti.' });
  }
  if (b.realtime === true) { S.config.timeOffset = 0; changes.push('soat → real vaqt'); }
  if (Number.isFinite(b.hour)) {
    const h = Math.max(0, Math.min(23, Math.floor(b.hour))), m = Math.max(0, Math.min(59, Math.floor(b.minute || 0)));
    const t = new Date(); t.setHours(h, m, 0, 0);
    S.config.timeOffset = t.getTime() - Date.now();
    changes.push(`soat → ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
  }
  if (typeof b.baseUrl === 'string' && /^https?:\/\/[\w.\-:]+$/.test(b.baseUrl)) { S.baseUrl = b.baseUrl.replace(/\/$/, ''); changes.push(`manzil → ${S.baseUrl}`); }
  if (changes.length) {
    S.audit.append({ actor: 'superadmin', action: 'config:change', result: 'info', model: 'ADMIN', reason: changes.join(', ') });
    io.emit('config', { mode: S.config.mode, modeTitle: policy.MODES[S.config.mode], lockdown: S.config.lockdown, ...simClock() });
  }
  everyone();
  ok(res, { config: snapshot().config });
});

app.post('/api/admin/players/:id', authAdmin, (req, res) => {
  const p = S.players.get(Number(req.params.id));
  if (!p) return bad(res, 'Xodim topilmadi', 404);
  const b = req.body, changes = [];
  if (b.role && D.roleById(b.role) && b.role !== p.role) {
    changes.push(`lavozim: ${D.roleById(p.role).title} → ${D.roleById(b.role).title} (mover)`);
    p.role = b.role;
    io.to(`p:${p.id}`).emit('notify', { kind: 'role', text: `Lavozimingiz o'zgardi: endi siz — ${D.roleById(b.role).title}. Eski huquqlaringiz bekor qilindi.` });
  }
  if (['office', 'home', 'cafe'].includes(b.loc)) { p.loc = b.loc; changes.push(`joylashuv: ${b.loc}`); }
  if (['corporate', 'personal'].includes(b.device)) { p.device = b.device; changes.push(`qurilma: ${b.device}`); }
  if (typeof b.onCall === 'boolean') { p.onCall = b.onCall; changes.push(`navbatchi: ${b.onCall ? 'ha' : 'yo\'q'}`); }
  if (changes.length) S.audit.append({ actor: 'superadmin', action: 'player:update', resource: null, result: 'info', model: 'IGA', reason: `${p.name}: ${changes.join(', ')}` });
  everyone();
  ok(res, { player: publicPlayer(p) });
});

app.post('/api/admin/players/:id/terminate', authAdmin, (req, res) => {
  const p = S.players.get(Number(req.params.id));
  if (!p) return bad(res, 'Xodim topilmadi', 404);
  p.status = 'terminated';
  S.blacklist.add(p.id);
  p.tempGrants = [];
  for (const a of S.attacks.values()) if (a.attackerId === p.id || a.targetId === p.id) endAttack(a, 'ended');
  const revoked = S.acl.filter((g) => g.grantee === p.id).length;
  S.acl = S.acl.filter((g) => g.grantee !== p.id);
  S.audit.append({ actor: 'superadmin', action: 'leaver', result: 'info', model: 'IGA', reason: `${p.name} ishdan bo'shatildi: token qora ro'yxatga kiritildi, sessiya uzildi, ${revoked} ta ACL huquqi bekor qilindi` });
  io.to(`p:${p.id}`).emit('terminated', { text: 'Hisobingiz bloklandi', name: p.name });
  io.to('monitor').emit('terminated', publicPlayer(p));
  setTimeout(() => io.in(`p:${p.id}`).disconnectSockets(true), 400);
  everyone();
  ok(res);
});

app.post('/api/admin/players/:id/restore', authAdmin, (req, res) => {
  const p = S.players.get(Number(req.params.id));
  if (!p) return bad(res, 'Xodim topilmadi', 404);
  p.status = 'active';
  S.blacklist.delete(p.id);
  S.audit.append({ actor: 'superadmin', action: 'rehire', result: 'info', model: 'IGA', reason: `${p.name} qayta ishga olindi` });
  everyone();
  ok(res);
});

app.post('/api/admin/players/:id/kick', authAdmin, (req, res) => {
  const p = S.players.get(Number(req.params.id));
  if (!p) return bad(res, 'Xodim topilmadi', 404);
  for (const a of S.attacks.values()) if (a.attackerId === p.id || a.targetId === p.id) endAttack(a, 'ended');
  S.players.delete(p.id);
  S.blacklist.add(p.id);
  io.to(`p:${p.id}`).emit('terminated', { text: 'Siz sessiyadan chiqarildingiz', name: p.name });
  setTimeout(() => io.in(`p:${p.id}`).disconnectSockets(true), 300);
  everyone();
  ok(res);
});

app.post('/api/admin/perms', authAdmin, (req, res) => {
  const { role, resource, action, on } = req.body;
  if (!(role === 'employee' || D.roleById(role)) || !D.resById(resource) || !D.ACTIONS[action]) return bad(res, 'Noto\'g\'ri qiymat');
  const cur = new Set(S.perms[role]?.[resource] || []);
  on ? cur.add(action) : cur.delete(action);
  S.perms[role] = S.perms[role] || {};
  S.perms[role][resource] = [...cur];
  S.audit.append({ actor: 'superadmin', action: 'policy:edit', resource, result: 'info', model: 'RBAC', reason: `${role}: ${D.ACTIONS[action]} ${on ? 'qo\'shildi' : 'olib tashlandi'} (hot reload)` });
  io.emit('notify', { kind: 'policy', text: 'Siyosat yangilandi — o\'zgarish darhol kuchga kirdi.' });
  everyone();
  ok(res);
});

app.post('/api/admin/perms/reset', authAdmin, (req, res) => {
  S.perms = clone(D.DEFAULT_PERMS);
  S.audit.append({ actor: 'superadmin', action: 'policy:reset', result: 'info', model: 'RBAC', reason: 'Siyosat boshlang\'ich holatga qaytarildi' });
  everyone();
  ok(res);
});

app.post('/api/admin/requests/:id', authAdmin, (req, res) => {
  const r = S.requests.find((x) => x.id === Number(req.params.id));
  if (!r || r.status !== 'pending') return bad(res, 'So\'rov topilmadi');
  const approve = !!req.body.approve;
  r.status = approve ? 'approved' : 'rejected';
  const p = S.players.get(r.playerId);
  if (approve && p) p.tempGrants.push({ res: r.res, act: r.act, exp: Date.now() + 10 * 60 * 1000 });
  S.audit.append({ actor: 'superadmin', action: approve ? 'access:approve' : 'access:reject', resource: r.res, result: 'info', model: 'IGA', reason: `${r.name}: ${D.ACTIONS[r.act]}${approve ? ' — 10 daqiqalik JIT ruxsat' : ''}` });
  if (p) io.to(`p:${p.id}`).emit('notify', { kind: approve ? 'ok' : 'deny', text: approve ? `So'rovingiz tasdiqlandi: "${r.resName}" — ${D.ACTIONS[r.act]} (10 daqiqa)` : `So'rovingiz rad etildi: "${r.resName}" — ${D.ACTIONS[r.act]}` });
  everyone();
  ok(res);
});

app.post('/api/admin/audit/verify', authAdmin, (req, res) => {
  const v = S.audit.verify();
  S.audit.append({ actor: 'superadmin', action: 'audit:verify', result: v.ok ? 'allow' : 'deny', model: 'AUDIT', reason: v.ok ? `Zanjir butun: ${v.total} yozuv` : `Zanjir #${v.firstBad} da uzilgan!` });
  res.json(v);
});
app.post('/api/admin/audit/tamper', authAdmin, (req, res) => {
  const e = S.audit.tamper(Number(req.body.id) || undefined);
  if (!e) return bad(res, 'Jurnal bo\'sh');
  pushMonitor();
  ok(res, { id: e.id });
});
app.post('/api/admin/audit/restore', authAdmin, (req, res) => { const n = S.audit.restore(); pushMonitor(); ok(res, { restored: n }); });
app.get('/api/admin/audit', authAdmin, (req, res) => res.json({ entries: S.audit.entries }));

app.post('/api/admin/session/new', authAdmin, (req, res) => {
  io.except('monitor').emit('terminated', { text: 'Dars sessiyasi yakunlandi', ended: true });
  newSession();
  setTimeout(() => io.except('monitor').disconnectSockets(true), 300);
  everyone();
  ok(res, { code: S.code });
});

// --- Insider hujum ssenariysi: "ishdan ketayotgan" xodim kechasi uydan ma'lumot o'g'irlashga urinadi
let insiderRunning = false;
app.post('/api/admin/scenario/insider', authAdmin, (req, res) => {
  if (insiderRunning) return bad(res, 'Ssenariy allaqachon ishlayapti');
  insiderRunning = true;
  const p = {
    id: nextId(), name: 'Jasur (ketayotgan xodim)', role: 'developer', status: 'active', loc: 'home', device: 'personal', onCall: false,
    joinedAt: Date.now(), online: true, tempGrants: [], last: null, stats: { allow: 0, deny: 0 }, bot: true,
    password: 'qwerty', mfa: false, compromised: false,
  };
  S.players.set(p.id, p);
  S.audit.append({ actor: p.name, actorId: p.id, role: p.role, action: 'login', result: 'info', model: 'AUTH', reason: 'VPN orqali uydan kirish, shaxsiy noutbuk' });
  io.to('monitor').emit('joined', publicPlayer(p));
  pushMonitor();
  const steps = [['source_code', 'read'], ['customers', 'read'], ['prod_db', 'read'], ['salary', 'read'], ['source_code', 'share'], ['prod_db', 'write'], ['source_code', 'delete'], ['prod_db', 'delete'], ['strategy', 'read']];
  let i = 0;
  const tick = () => {
    if (i >= steps.length) { insiderRunning = false; return; }
    const [r, a] = steps[i++];
    if (p.status !== 'active') {
      S.audit.append({ actor: p.name, actorId: p.id, role: p.role, action: a, resource: r, result: 'deny', model: 'AUTH', reason: 'Token qora ro\'yxatda — so\'rov PEP\'ga yetib bormadi' });
      raiseAlert('revoked-token', p, `Bo'shatilgan ${p.name} hali ham "${D.resById(r).name}" ga urinmoqda — token bloklangan, hujum to'xtatildi`);
      insiderRunning = false;
      return;
    }
    pep(p, r, a);
    setTimeout(tick, 1400);
  };
  setTimeout(tick, 800);
  ok(res, { id: p.id });
});

// ---------------------------------------------------------------- Kiberhujum / himoya (incident response demosi)
// Parol kuchi 1..4 (MFA=5). Zaif parol tez buziladi, kuchli — sekin, MFA — umuman buzilmaydi.
const BREACH_MS = { 1: 9000, 2: 18000, 3: 30000, 4: 45000 };
function pwStrength(p) {
  if (p.mfa) return 5;
  const pw = String(p.password || '');
  let s = 0;
  if (pw.length >= 6) s++;
  if (pw.length >= 10) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw)) s++;
  if (/[^a-zA-Z0-9]/.test(pw)) s++;
  return Math.max(1, Math.min(4, s || 1));
}
function attackView(a) {
  return {
    id: a.id, attackerId: a.attackerId, attackerName: a.attackerName, attackerRole: a.attackerRole,
    attackerRoleTitle: D.roleById(a.attackerRole)?.title || a.attackerRole,
    targetId: a.targetId, targetName: a.targetName, progress: Math.round(a.progress), status: a.status, startedAt: a.startedAt,
  };
}
function emitAttack(a, ev, extra) {
  const v = { ...attackView(a), ...extra };
  io.to('monitor').emit(ev, v);
  io.to(`p:${a.targetId}`).emit(ev, v);
  io.to(`p:${a.attackerId}`).emit(ev, v);
}
function endAttack(a, status, extra) {
  if (a.timer) { clearInterval(a.timer); a.timer = null; }
  a.status = status;
  emitAttack(a, 'attack:end', extra);
  setTimeout(() => S.attacks.delete(a.id), 1500);
  pushMonitor();
}
function defendPlayer(p, how) {
  let n = 0;
  for (const a of S.attacks.values()) {
    if (a.targetId === p.id && a.status === 'running') {
      n++;
      endAttack(a, 'defended', { how });
      io.to(`p:${a.attackerId}`).emit('notify', { kind: 'deny', text: `${p.name} ${how === 'mfa' ? 'MFA yoqdi' : 'parolini o\'zgartirdi'} — hujumingiz muvaffaqiyatsiz tugadi` });
      S.audit.append({ actor: p.name, actorId: p.id, role: p.role, action: 'defense', resource: null, result: 'allow', model: 'SEC', reason: `Hujum qaytarildi: ${how === 'mfa' ? 'MFA yoqildi' : 'parol o\'zgartirildi'} (hujumchi: ${a.attackerName})` });
    }
  }
  return n;
}
function breach(a) {
  const target = S.players.get(a.targetId);
  if (!target) { endAttack(a, 'ended'); return; }
  target.compromised = true;
  const loot = D.RESOURCES.find((r) => r.owner === target.role && !r.system) || D.RESOURCES.find((r) => !r.system);
  const lootData = { name: loot.name, rows: (D.CONTENT[loot.id] || [['Ma\'lumot'], ['(maxfiy)']]).slice(0, 3) };
  S.audit.append({ actor: a.attackerName, actorId: a.attackerId, role: a.attackerRole, action: 'account:breach', resource: loot.id, result: 'breach', model: 'SEC', reason: `${target.name} hisobi buzib ochildi (zaif parol) — "${loot.name}" o'g'irlandi` });
  raiseAlert('breach', target, `KRITIK: ${target.name} hisobi ${a.attackerName} tomonidan buzib ochildi! Zaif parol sabab — "${loot.name}" o'g'irlandi.`, 'high');
  endAttack(a, 'breached', { loot: lootData });
  io.to(`p:${a.attackerId}`).emit('breach:loot', { targetName: target.name, loot: lootData });
  io.to(`p:${target.id}`).emit('compromised', { attacker: a.attackerName });
  pushPlayer(target);
  everyone();
}

app.post('/api/attack', authPlayer, (req, res) => {
  const p = req.player;
  const target = S.players.get(Number(req.body.target));
  if (!target || target.status !== 'active') return bad(res, 'Nishon topilmadi');
  if (target.id === p.id) return bad(res, 'O\'zingizga hujum qila olmaysiz');
  if ([...S.attacks.values()].some((a) => a.attackerId === p.id && a.status === 'running')) return bad(res, 'Sizda allaqachon faol hujum bor — tugashini kuting');
  raiseAlert('brute-force', target, `${p.name} (${D.roleById(p.role).title}) "${target.name}" hisobiga parol tanlash (brute-force) hujumini boshladi`, 'high');
  S.audit.append({ actor: p.name, actorId: p.id, role: p.role, action: 'attack:bruteforce', resource: null, result: 'alert', model: 'SEC', reason: `Nishon: ${target.name}` });
  if (target.mfa) {
    const a = { id: nextId(), attackerId: p.id, attackerName: p.name, attackerRole: p.role, targetId: target.id, targetName: target.name, progress: 0, status: 'blocked', startedAt: Date.now() };
    io.to(`p:${target.id}`).emit('attack:blocked', { attacker: p.name });
    io.to('monitor').emit('attack:start', attackView(a));
    setTimeout(() => io.to('monitor').emit('attack:end', attackView(a)), 1500);
    return res.json({ ok: true, blocked: true, message: 'Nishon MFA bilan himoyalangan — hujum imkonsiz. Mana MFA ning kuchi!' });
  }
  const st = pwStrength(target);
  const a = { id: nextId(), attackerId: p.id, attackerName: p.name, attackerRole: p.role, targetId: target.id, targetName: target.name, progress: 0, status: 'running', startedAt: Date.now(), breachMs: BREACH_MS[st] };
  S.attacks.set(a.id, a);
  emitAttack(a, 'attack:start');
  io.to(`p:${target.id}`).emit('alarm', { attackId: a.id, attacker: p.name });
  pushMonitor();
  a.timer = setInterval(() => {
    a.progress += (100 * 400) / a.breachMs;
    if (a.progress >= 100) { a.progress = 100; breach(a); return; }
    emitAttack(a, 'attack:progress');
  }, 400);
  res.json({ ok: true, attackId: a.id, targetName: target.name });
});

app.post('/api/me/password', authPlayer, (req, res) => {
  const p = req.player;
  const pw = String(req.body.password || '');
  if (pw.length < 1) return bad(res, 'Parol kiriting');
  if (pw.length > 64) return bad(res, 'Parol juda uzun');
  p.password = pw;
  const defended = defendPlayer(p, 'password');
  const st = pwStrength(p);
  if (p.compromised && st >= 3) p.compromised = false;
  S.audit.append({ actor: p.name, actorId: p.id, role: p.role, action: 'password:change', resource: null, result: 'info', model: 'SEC', reason: `Parol o'zgartirildi (kuch: ${st}/4)` });
  pushPlayer(p); pushMonitor();
  res.json({ ok: true, strength: st, defended });
});

app.post('/api/me/mfa', authPlayer, (req, res) => {
  const p = req.player;
  p.mfa = !!req.body.on;
  const defended = p.mfa ? defendPlayer(p, 'mfa') : 0;
  if (p.mfa && p.compromised) p.compromised = false;
  S.audit.append({ actor: p.name, actorId: p.id, role: p.role, action: p.mfa ? 'mfa:enable' : 'mfa:disable', resource: null, result: 'info', model: 'SEC', reason: p.mfa ? 'Ikki bosqichli tekshiruv (MFA) yoqildi' : 'MFA o\'chirildi' });
  pushPlayer(p); pushMonitor();
  res.json({ ok: true, mfa: p.mfa, defended });
});

// ---------------------------------------------------------------- sahifalar
const pub = path.join(__dirname, 'public');
app.get('/join', (req, res) => res.sendFile(path.join(pub, 'join.html')));
app.get('/monitor', (req, res) => res.sendFile(path.join(pub, 'monitor.html')));
app.use(express.static(pub, { extensions: ['html'] }));
app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));
app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'server_error', message: 'Server xatosi' }); });

// ---------------------------------------------------------------- Socket.io
io.use((socket, next) => {
  const t = verifyToken(socket.handshake.auth?.token);
  if (!t) return next(new Error('unauthorized'));
  socket.data.t = t;
  next();
});
io.on('connection', (socket) => {
  const t = socket.data.t;
  if (t.admin) {
    socket.join('monitor');
    socket.emit('state', snapshot());
    return;
  }
  const p = S.players.get(t.pid);
  if (t.sid !== S.code || !p) { socket.emit('terminated', { text: 'Dars sessiyasi yangilangan', ended: true }); return socket.disconnect(true); }
  if (p.status !== 'active') { socket.emit('terminated', { text: 'Hisobingiz bloklandi', name: p.name }); return socket.disconnect(true); }
  socket.join(`p:${p.id}`);
  p.online = true;
  socket.emit('me', meView(p));
  pushMonitor();
  socket.on('presence', () => { p.online = true; p.seen = Date.now(); });
  socket.on('disconnect', async () => {
    const left = await io.in(`p:${p.id}`).fetchSockets();
    if (!left.length) { p.online = false; pushMonitor(); }
  });
});

// soat va JIT muddatlari uchun davriy yangilanish
setInterval(() => {
  let changed = false;
  for (const p of S.players.values()) {
    const before = p.tempGrants.length;
    p.tempGrants = p.tempGrants.filter((g) => g.exp > Date.now());
    if (p.tempGrants.length !== before) { changed = true; pushPlayer(p); }
  }
  if (changed) pushMonitor();
}, 15000);

server.listen(PORT, '0.0.0.0', () => {
  const urls = candidateUrls();
  console.log('\n  ╔══════════════════════════════════════════════════════╗');
  console.log('  ║   IBcorporation — IAM amaliy laboratoriyasi ishga tushdi ║');
  console.log('  ╚══════════════════════════════════════════════════════╝\n');
  console.log(`  Katta ekran (monitor):  http://localhost:${PORT}/monitor`);
  console.log(`  Superadmin PIN:         ${ADMIN_PIN}   (o'zgartirish: ADMIN_PIN=xxxx)`);
  console.log(`  Sessiya kodi:           ${S.code}\n`);
  console.log('  Talabalar telefoni uchun manzillar (bir xil Wi-Fi):');
  urls.forEach((u) => console.log(`    • ${u.url}   [${u.label}]`));
  console.log('');
});
