// PDP — siyosat qaror nuqtasi.
// Sof funksiyalar: tashqi holatga bog'liq emas, shuning uchun test/ ichida jadval bilan sinaladi.
// Har bir model nafaqat true/false, balki izoh (explain) ham qaytaradi:
//   { model, ok, reason }

const D = require('./data');

const MODES = {
  DAC: 'DAC — ixtiyoriy (egasi hal qiladi)',
  MAC: 'MAC — majburiy (Bell–LaPadula)',
  RBAC: 'RBAC — rolga asoslangan',
  ABAC: 'ABAC — atributlarga asoslangan',
  HYBRID: 'Gibrid — (RBAC ∨ DAC) ∧ ABAC ∧ MAC',
};

const READ_LIKE = new Set(['read', 'share']);
const act = (a) => D.ACTIONS[a] || a;
const lvl = (n) => `${n} (${D.LEVELS[n]})`;
const roleTitle = (id) => (D.roleById(id) || { title: id === 'employee' ? 'Xodim (bazaviy)' : id }).title;

function effectiveRoles(role, hierarchy = D.HIERARCHY) {
  const out = [];
  const walk = (r) => {
    if (!r || out.includes(r)) return;
    out.push(r);
    (hierarchy[r] || []).forEach(walk);
  };
  walk(role);
  return out;
}

function activeTemp(sub, obj, a, now) {
  return (sub.tempGrants || []).find((g) => g.res === obj.id && g.act === a && g.exp > now);
}

// ---------- RBAC ----------
function rbac({ sub, obj, act: a, perms, hierarchy, now }) {
  const roles = effectiveRoles(sub.role, hierarchy);
  for (const r of roles) {
    if ((perms[r]?.[obj.id] || []).includes(a)) {
      const via = r === sub.role ? '' : ` (meros: "${roleTitle(r)}")`;
      return { model: 'RBAC', ok: true, reason: `"${roleTitle(sub.role)}" roli${via} "${obj.name}" uchun ${act(a)} ruxsatiga ega` };
    }
  }
  const t = activeTemp(sub, obj, a, now);
  if (t) return { model: 'RBAC', ok: true, reason: `Vaqtinchalik (JIT) ruxsat: superadmin tasdiqlagan, ${Math.ceil((t.exp - now) / 60000)} daq qoldi` };
  return { model: 'RBAC', ok: false, reason: `"${roleTitle(sub.role)}" rolida "${obj.name}" uchun ${act(a)} ruxsati yo'q` };
}

// ---------- DAC ----------
function dac({ sub, obj, act: a, acl, now }) {
  if (sub.role === obj.owner) return { model: 'DAC', ok: true, reason: `Siz resurs egasisiz ("${roleTitle(obj.owner)}") — egasi hamma narsani hal qiladi` };
  const mine = (acl || []).filter((g) => g.res === obj.id && g.grantee === sub.id);
  if (a === 'share') {
    const g = mine.find((x) => x.canReshare);
    if (g) return { model: 'DAC', ok: true, reason: `${g.byName} sizga qayta ulashish huquqini bergan` };
    return { model: 'DAC', ok: false, reason: mine.length ? 'Sizga ulashilgan, lekin qayta ulashish (can_reshare) huquqi berilmagan' : `Egasi emassiz va ACL'da sizga ruxsat yo'q (egasi: "${roleTitle(obj.owner)}")` };
  }
  const g = mine.find((x) => x.actions.includes(a));
  if (g) return { model: 'DAC', ok: true, reason: `ACL: ${g.byName} sizga ${act(a)} huquqini bergan` };
  const t = activeTemp(sub, obj, a, now);
  if (t) return { model: 'DAC', ok: true, reason: 'Vaqtinchalik (JIT) ruxsat ACL\'ga qo\'shilgan' };
  return { model: 'DAC', ok: false, reason: `Egasi emassiz va ACL'da sizga ${act(a)} ruxsati yo'q (egasi: "${roleTitle(obj.owner)}")` };
}

// ---------- MAC (Bell–LaPadula) ----------
function mac({ sub, obj, act: a, strict }) {
  const c = sub.clearance, l = obj.level;
  if (!strict || READ_LIKE.has(a)) {
    const ok = c >= l;
    return {
      model: 'MAC', ok,
      reason: ok
        ? `Ruxsat darajangiz ${lvl(c)} ≥ hujjat yorlig'i ${lvl(l)}`
        : `"Yuqoriga o'qish taqiqlangan": darajangiz ${lvl(c)} < hujjat yorlig'i ${lvl(l)}`,
    };
  }
  const ok = c <= l;
  return {
    model: 'MAC', ok,
    reason: ok
      ? `*-xususiyat: darajangiz ${lvl(c)} ≤ yorliq ${lvl(l)} — pastroq darajaga sizib chiqmaydi`
      : `"Pastga yozish taqiqlangan" (*-xususiyat): darajangiz ${lvl(c)} > yorliq ${lvl(l)} — maxfiy ma'lumot ochiq hujjatga oqib ketishi mumkin`,
  };
}

// ---------- ABAC ----------
function abac({ sub, obj, act: a, env }) {
  const checks = [];
  const deptOk = obj.dept === 'general' || sub.dept === obj.dept || !!sub.crossDept;
  checks.push({
    model: 'ABAC', ok: deptOk, rule: 'bo\'lim',
    reason: deptOk
      ? (sub.crossDept && sub.dept !== obj.dept && obj.dept !== 'general' ? 'Bo\'limlararo ruxsat (crossDept) bor' : 'Bo\'lim mos keladi')
      : `Bo'lim mos emas: siz "${D.DEPTS[sub.dept].name}", hujjat "${D.DEPTS[obj.dept].name}"`,
  });
  const inHours = env.hour >= 9 && env.hour < 18;
  const timeOk = inHours || !!sub.onCall;
  const hh = `${String(env.hour).padStart(2, '0')}:${String(env.minute || 0).padStart(2, '0')}`;
  checks.push({
    model: 'ABAC', ok: timeOk, rule: 'vaqt',
    reason: timeOk ? (inHours ? `Ish vaqti (${hh})` : `Ish vaqtidan tashqari (${hh}), lekin siz navbatchisiz`) : `Ish vaqtidan tashqari: ${hh} (ruxsat 09:00–18:00)`,
  });
  const ctxOk = obj.level < 2 || (env.loc === 'office' && env.device === 'corporate');
  checks.push({
    model: 'ABAC', ok: ctxOk, rule: 'muhit',
    reason: ctxOk
      ? (obj.level < 2 ? 'Hujjat darajasi past — joylashuv talab qilinmaydi' : 'Ofisda, korporativ qurilmadan')
      : `Maxfiy hujjat faqat ofisdan va korporativ qurilmadan ochiladi (siz: ${env.loc === 'office' ? 'ofis' : env.loc === 'home' ? 'uy' : 'kafe'}, ${env.device === 'corporate' ? 'korporativ' : 'shaxsiy'} qurilma)`,
  });
  if (sub.readOnly && a !== 'read') {
    checks.push({ model: 'ABAC', ok: false, rule: 'faqat o\'qish', reason: 'Auditor atributi readOnly=true: faqat o\'qishi mumkin' });
  }
  if (a === 'delete') {
    const ok = sub.seniority >= 3;
    checks.push({ model: 'ABAC', ok, rule: 'daraja', reason: ok ? 'O\'chirish uchun rahbar darajasi (3) bor' : `O'chirish faqat rahbarlarga (daraja 3), sizniki ${sub.seniority}` });
  }
  return checks;
}

// ---------- Umumiy (global) qoidalar ----------
function globalChecks({ sub, lockdown }) {
  const out = [];
  if (lockdown) {
    const ok = sub.role === 'ciso';
    out.push({ model: 'GLOBAL', ok, reason: ok ? 'Lockdown: xavfsizlik boshlig\'iga ruxsat' : 'LOCKDOWN: tizim xavfsizlik incidenti sababli yopilgan' });
  }
  return out;
}

/**
 * Asosiy qaror funksiyasi.
 * @returns {{allow:boolean, mode:string, checks:Array<{model,ok,reason,rule?}>, decisive?:string}}
 */
function decide({ sub, obj, act: a, env, mode = 'HYBRID', lockdown = false, perms = D.DEFAULT_PERMS, hierarchy = D.HIERARCHY, acl = [], extra = [], now = Date.now() }) {
  const ctx = { sub, obj, act: a, env, perms, hierarchy, acl, now };
  const g = globalChecks({ sub, lockdown });
  let checks = [...g];
  let modelOk;

  switch (mode) {
    case 'RBAC': { const r = rbac(ctx); checks.push(r); modelOk = r.ok; break; }
    case 'DAC':  { const r = dac(ctx);  checks.push(r); modelOk = r.ok; break; }
    case 'MAC':  { const r = mac({ ...ctx, strict: true }); checks.push(r); modelOk = r.ok; break; }
    case 'ABAC': { const r = abac(ctx); checks.push(...r); modelOk = r.every((c) => c.ok); break; }
    default: {
      // Gibrid: (RBAC ∨ DAC) ∧ ABAC ∧ MAC  — deny-overrides
      const r = rbac(ctx), d = dac(ctx), ab = abac(ctx), m = mac({ ...ctx, strict: false });
      const grant = r.ok || d.ok;
      if (grant) { checks.push(r.ok ? r : d); if (!r.ok) checks.push({ ...r, ok: null, reason: r.reason + ' — lekin DAC orqali berilgan' }); }
      else checks.push(r, d);
      checks.push(...ab, m);
      modelOk = grant && ab.every((c) => c.ok) && m.ok;
    }
  }
  checks.push(...extra);
  const allow = g.every((c) => c.ok) && modelOk && extra.every((c) => c.ok);
  const firstFail = checks.find((c) => c.ok === false);
  return { allow, mode, checks, decisive: allow ? null : firstFail ? firstFail.model : mode };
}

// RBAC bo'yicha rolning amaldagi barcha ruxsatlari ("res:act" to'plami)
function grantedSet(role, perms = D.DEFAULT_PERMS, hierarchy = D.HIERARCHY) {
  const s = new Set();
  for (const r of effectiveRoles(role, hierarchy)) {
    for (const [res, acts] of Object.entries(perms[r] || {})) acts.forEach((x) => s.add(`${res}:${x}`));
  }
  return s;
}

module.exports = { MODES, decide, rbac, dac, mac, abac, effectiveRoles, grantedSet };
