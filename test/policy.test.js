// "Policy as code": siyosat jadval ko'rinishidagi holatlar bilan sinaladi. Ishga tushirish: npm test
const test = require('node:test');
const assert = require('node:assert');
const D = require('../src/data');
const { decide, effectiveRoles, grantedSet } = require('../src/policy');
const { AuditLog } = require('../src/audit');

const sub = (role, o = {}) => {
  const r = D.roleById(role);
  return { id: o.id || 1, role, dept: r.dept, clearance: r.clearance, seniority: r.seniority, crossDept: !!r.crossDept, readOnly: !!r.readOnly, onCall: !!r.onCall, tempGrants: [], ...o };
};
const OFFICE_DAY = { hour: 11, minute: 0, loc: 'office', device: 'corporate' };
const HOME_DAY = { hour: 11, minute: 0, loc: 'home', device: 'personal' };
const NIGHT = { hour: 21, minute: 0, loc: 'office', device: 'corporate' };

// [tavsif, rol, resurs, amal, rejim, muhit, kutilgan, qo'shimcha]
const CASES = [
  // RBAC
  ['RBAC: buxgalter hisob-fakturani o\'qiydi', 'accountant', 'invoices', 'read', 'RBAC', OFFICE_DAY, true],
  ['RBAC: CFO buxgalter huquqini meros oladi', 'cfo', 'invoices', 'write', 'RBAC', OFFICE_DAY, true],
  ['RBAC: CTO dasturchi va stajyordan meros oladi', 'cto', 'source_code', 'read', 'RBAC', OFFICE_DAY, true],
  ['RBAC: stajyor manba kodini o\'qiydi', 'intern', 'source_code', 'read', 'RBAC', OFFICE_DAY, true],
  ['RBAC: stajyor manba kodini o\'zgartira olmaydi', 'intern', 'source_code', 'write', 'RBAC', OFFICE_DAY, false],
  ['RBAC: dasturchi ish haqini ko\'rmaydi', 'developer', 'salary', 'read', 'RBAC', OFFICE_DAY, false],
  ['RBAC: hamma yangiliklarni o\'qiydi (bazaviy rol)', 'operator', 'news', 'read', 'RBAC', OFFICE_DAY, true],
  ['RBAC: CEO prod bazaga kira olmaydi (least privilege)', 'ceo', 'prod_db', 'read', 'RBAC', OFFICE_DAY, false],
  ['RBAC: kechasi ham RBAC vaqtga qaramaydi', 'cfo', 'salary', 'read', 'RBAC', NIGHT, true],
  ['RBAC: HR ish haqini o\'qiydi', 'hr', 'salary', 'read', 'RBAC', OFFICE_DAY, true],
  // MAC
  ['MAC: stajyor + manba kodi + o\'qish → rad', 'intern', 'source_code', 'read', 'MAC', OFFICE_DAY, false],
  ['MAC: dasturchi (2) maxfiy (2) hujjatni o\'qiydi', 'developer', 'customers', 'read', 'MAC', OFFICE_DAY, true],
  ['MAC: HR (2) o\'ta maxfiy ish haqini o\'qiy olmaydi', 'hr', 'salary', 'read', 'MAC', OFFICE_DAY, false],
  ['MAC: CEO (3) ochiq yangiliklarga yoza olmaydi (pastga yozish)', 'ceo', 'news', 'write', 'MAC', OFFICE_DAY, false],
  ['MAC: stajyor (0) strategiyaga yoza oladi (ko\'r-ko\'rona yuqoriga yozish)', 'intern', 'strategy', 'write', 'MAC', OFFICE_DAY, true],
  ['MAC: CISO (3) prod bazani o\'qiydi', 'ciso', 'prod_db', 'read', 'MAC', OFFICE_DAY, true],
  // DAC
  ['DAC: egasi (CFO) ish haqini o\'chiradi', 'cfo', 'salary', 'delete', 'DAC', OFFICE_DAY, true],
  ['DAC: egasi bo\'lmagan buxgalter ish haqini o\'qiy olmaydi', 'accountant', 'salary', 'read', 'DAC', OFFICE_DAY, false],
  ['DAC: ACL orqali ulashilgan hujjatni o\'qiydi', 'accountant', 'salary', 'read', 'DAC', OFFICE_DAY, true, { acl: [{ res: 'salary', grantee: 1, actions: ['read'], canReshare: false, byName: 'CFO' }] }],
  ['DAC: ulashilgan, lekin qayta ulasha olmaydi', 'accountant', 'salary', 'share', 'DAC', OFFICE_DAY, false, { acl: [{ res: 'salary', grantee: 1, actions: ['read'], canReshare: false, byName: 'CFO' }] }],
  ['DAC: can_reshare bilan qayta ulashadi', 'accountant', 'salary', 'share', 'DAC', OFFICE_DAY, true, { acl: [{ res: 'salary', grantee: 1, actions: ['read'], canReshare: true, byName: 'CFO' }] }],
  ['DAC: ACL boshqa xodimga berilgan bo\'lsa ishlamaydi', 'accountant', 'salary', 'read', 'DAC', OFFICE_DAY, false, { acl: [{ res: 'salary', grantee: 99, actions: ['read'], canReshare: false, byName: 'CFO' }] }],
  // ABAC
  ['ABAC: dasturchi ofisda kunduzi manba kodini o\'qiydi', 'developer', 'source_code', 'read', 'ABAC', OFFICE_DAY, true],
  ['ABAC: dasturchi uydan maxfiy kodni o\'qiy olmaydi', 'developer', 'source_code', 'read', 'ABAC', HOME_DAY, false],
  ['ABAC: dasturchi uydan ichki jurnallarni o\'qiydi', 'developer', 'server_logs', 'read', 'ABAC', HOME_DAY, true],
  ['ABAC: kechasi soat 21:00 da rad', 'developer', 'server_logs', 'read', 'ABAC', NIGHT, false],
  ['ABAC: CISO navbatchi — kechasi ham ishlaydi', 'ciso', 'server_logs', 'read', 'ABAC', NIGHT, true],
  ['ABAC: savdo menejeri moliya bo\'limiga kira olmaydi', 'sales', 'invoices', 'read', 'ABAC', OFFICE_DAY, false],
  ['ABAC: auditor boshqa bo\'limni o\'qiydi (crossDept)', 'auditor', 'invoices', 'read', 'ABAC', OFFICE_DAY, true],
  ['ABAC: auditor o\'zgartira olmaydi (readOnly)', 'auditor', 'invoices', 'write', 'ABAC', OFFICE_DAY, false],
  ['ABAC: dasturchi o\'chira olmaydi (daraja < 3)', 'developer', 'server_logs', 'delete', 'ABAC', OFFICE_DAY, false],
  ['ABAC: umumiy yangiliklar hamma bo\'limga ochiq', 'sales', 'news', 'read', 'ABAC', OFFICE_DAY, true],
  // GIBRID
  ['Gibrid: hammasi mos — ruxsat', 'cfo', 'salary', 'read', 'HYBRID', OFFICE_DAY, true],
  ['Gibrid: RBAC bor, lekin kechasi — rad (deny-overrides)', 'cfo', 'salary', 'read', 'HYBRID', NIGHT, false],
  ['Gibrid: RBAC bor, lekin uydan — rad', 'cfo', 'salary', 'read', 'HYBRID', HOME_DAY, false],
  ['Gibrid: stajyor RBAC bor, MAC rad', 'intern', 'source_code', 'read', 'HYBRID', OFFICE_DAY, false],
  ['Gibrid: HR RBAC bor, ABAC bo\'lim rad', 'hr', 'salary', 'read', 'HYBRID', OFFICE_DAY, false],
  ['Gibrid: DAC orqali ulashilgan, lekin MAC rad (2 < 3)', 'accountant', 'salary', 'read', 'HYBRID', OFFICE_DAY, false, { acl: [{ res: 'salary', grantee: 1, actions: ['read'], canReshare: false, byName: 'CFO' }] }],
  ['Gibrid: RBAC yo\'q, DAC orqali ulashilgan — ruxsat', 'ciso', 'prod_db', 'write', 'HYBRID', OFFICE_DAY, true, { acl: [{ res: 'prod_db', grantee: 1, actions: ['write'], canReshare: false, byName: 'CTO' }] }],
  ['Gibrid: lockdown — hamma rad', 'cfo', 'salary', 'read', 'HYBRID', OFFICE_DAY, false, { lockdown: true }],
  ['Gibrid: lockdown — CISO ishlaydi', 'ciso', 'sec_policy', 'write', 'HYBRID', OFFICE_DAY, true, { lockdown: true }],
  ['Gibrid: SoD qo\'shimcha shart rad etadi', 'cfo', 'payments', 'approve', 'HYBRID', OFFICE_DAY, false, { extra: [{ model: 'SoD', ok: false, reason: 'o\'zi yaratgan' }] }],
  ['Gibrid: dasturchi CRM ga kira olmaydi', 'developer', 'customers', 'read', 'HYBRID', OFFICE_DAY, false],
];

for (const [name, role, res, act, mode, env, expected, opt = {}] of CASES) {
  test(name, () => {
    const d = decide({ sub: sub(role), obj: D.resById(res), act, env, mode, acl: opt.acl || [], lockdown: !!opt.lockdown, extra: opt.extra || [] });
    assert.strictEqual(d.allow, expected, `${name}\n${JSON.stringify(d.checks, null, 2)}`);
    assert.ok(d.checks.length > 0, 'har bir qaror izohga ega bo\'lishi kerak');
    if (!d.allow) assert.ok(d.checks.some((c) => c.ok === false), 'rad etilsa, sabab ko\'rsatilishi kerak');
  });
}

test('JIT ruxsat RBAC ni kengaytiradi va muddati tugaydi', () => {
  const now = Date.now();
  const s = sub('sales', { tempGrants: [{ res: 'invoices', act: 'read', exp: now + 60000 }] });
  assert.strictEqual(decide({ sub: s, obj: D.resById('invoices'), act: 'read', env: OFFICE_DAY, mode: 'RBAC', now }).allow, true);
  assert.strictEqual(decide({ sub: s, obj: D.resById('invoices'), act: 'read', env: OFFICE_DAY, mode: 'RBAC', now: now + 120000 }).allow, false);
});

test('rollar ierarxiyasi', () => {
  assert.deepStrictEqual(effectiveRoles('cto'), ['cto', 'developer', 'intern', 'employee']);
  assert.ok(grantedSet('cfo').has('invoices:read'));
  assert.ok(!grantedSet('accountant').has('salary:read'));
});

test('audit hash-zanjiri buzilishni aniqlaydi', () => {
  const log = new AuditLog();
  for (let i = 0; i < 10; i++) log.append({ actor: 'a' + i, action: 'read', resource: 'news', result: i % 2 ? 'deny' : 'allow' });
  assert.strictEqual(log.verify().ok, true);
  log.tamper(5);
  const v = log.verify();
  assert.strictEqual(v.ok, false);
  assert.strictEqual(v.firstBad, 5);
  log.restore();
  assert.strictEqual(log.verify().ok, true);
});
