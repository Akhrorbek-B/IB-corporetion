// IBcorporation — tashkiliy tuzilma, resurslar va boshlang'ich siyosatlar.
// Hammasi uydirma kompaniya uchun o'quv ma'lumotlari.

const COMPANY = 'IBcorporation';

const DEPTS = {
  mgmt:     { name: 'Rahbariyat',            color: '#a78bfa' },
  finance:  { name: 'Moliya',                color: '#34d399' },
  hr:       { name: 'Kadrlar (HR)',          color: '#f472b6' },
  it:       { name: 'IT departamenti',       color: '#38bdf8' },
  sales:    { name: 'Savdo',                 color: '#fbbf24' },
  security: { name: 'Axborot xavfsizligi',   color: '#f87171' },
  audit:    { name: 'Ichki audit',           color: '#94a3b8' },
  legal:    { name: 'Yuridik bo\'lim',        color: '#2dd4bf' },
  general:  { name: 'Umumiy',                color: '#cbd5e1' },
};

// clearance: MAC ruxsat darajasi (0 ochiq … 3 o'ta maxfiy)
// seniority: lavozim darajasi (ABAC: o'chirish faqat 3-darajaga)
const ROLES = [
  { id: 'ceo',        title: 'Bosh direktor',                   short: 'CEO', dept: 'mgmt',     clearance: 3, seniority: 3, crossDept: true,  desc: 'Kompaniya strategiyasi va yakuniy qarorlar' },
  { id: 'coo',        title: 'Operatsion direktor',             short: 'COO', dept: 'mgmt',     clearance: 3, seniority: 3, crossDept: true, desc: 'Kundalik operatsiyalar va bo\'limlar faoliyati' },
  { id: 'assistant',  title: 'Direktor yordamchisi',            short: 'DY',  dept: 'mgmt',     clearance: 1, seniority: 1, desc: 'Hujjat aylanishi, yig\'ilishlar, e\'lonlar' },
  { id: 'cfo',        title: 'Moliya direktori',                short: 'CFO', dept: 'finance',  clearance: 3, seniority: 3, desc: 'Ish haqi, byudjet, to\'lovlarni tasdiqlash' },
  { id: 'accountant', title: 'Bosh buxgalter',                  short: 'BX',  dept: 'finance',  clearance: 2, seniority: 2, desc: 'Hisob-fakturalar va to\'lov yaratish' },
  { id: 'economist',  title: 'Iqtisodchi',                      short: 'IQ',  dept: 'finance',  clearance: 2, seniority: 2, desc: 'Byudjet rejalashtirish va tahlil' },
  { id: 'cashier',    title: 'Kassir',                          short: 'KS',  dept: 'finance',  clearance: 1, seniority: 1, desc: 'Naqd va kichik to\'lovlar' },
  { id: 'hr_director', title: 'HR direktori',                   short: 'HRD', dept: 'hr',       clearance: 3, seniority: 3, desc: 'Kadrlar siyosati, ishdan bo\'shatish qarorlari' },
  { id: 'hr',         title: 'HR menejer',                      short: 'HR',  dept: 'hr',       clearance: 2, seniority: 2, desc: 'Xodimlar shaxsiy ishi, ishga olish va bo\'shatish' },
  { id: 'recruiter',  title: 'Rekruter',                        short: 'RK',  dept: 'hr',       clearance: 1, seniority: 1, desc: 'Nomzodlarni qidirish va suhbatlar' },
  { id: 'cto',        title: 'IT direktori',                    short: 'CTO', dept: 'it',       clearance: 3, seniority: 3, desc: 'Infratuzilma, production baza, manba kodi egasi' },
  { id: 'developer',  title: 'Dasturchi',                       short: 'DEV', dept: 'it',       clearance: 2, seniority: 2, desc: 'Manba kodi bilan ishlaydi' },
  { id: 'devops',     title: 'DevOps muhandisi',                short: 'OPS', dept: 'it',       clearance: 2, seniority: 2, desc: 'Deploy, serverlar, CI/CD' },
  { id: 'sysadmin',   title: 'Tizim administratori',            short: 'SA',  dept: 'it',       clearance: 2, seniority: 2, onCall: true, desc: 'Serverlar va jurnallar, navbatchi' },
  { id: 'qa',         title: 'Test muhandisi (QA)',             short: 'QA',  dept: 'it',       clearance: 1, seniority: 1, desc: 'Dasturni sinash, xatolarni topish' },
  { id: 'helpdesk',   title: 'Texnik yordam xodimi',            short: 'HD',  dept: 'it',       clearance: 1, seniority: 1, desc: 'Xodimlarning kompyuter muammolari' },
  { id: 'intern',     title: 'Stajyor',                         short: 'ST',  dept: 'it',       clearance: 0, seniority: 0, desc: 'Yangi kelgan, minimal huquqlar' },
  { id: 'sales_director', title: 'Savdo direktori',             short: 'SD',  dept: 'sales',    clearance: 2, seniority: 3, desc: 'Savdo rejasi, yirik mijozlar, narx siyosati' },
  { id: 'sales',      title: 'Savdo menejeri',                  short: 'SM',  dept: 'sales',    clearance: 1, seniority: 2, desc: 'Mijozlar bazasi (CRM) va narxlar' },
  { id: 'operator',   title: 'Call-markaz operatori',           short: 'OP',  dept: 'sales',    clearance: 0, seniority: 0, desc: 'Mijozlar bilan telefon orqali ishlaydi' },
  { id: 'ciso',       title: 'Axborot xavfsizligi boshlig\'i',  short: 'SEC', dept: 'security', clearance: 3, seniority: 3, crossDept: true, onCall: true, desc: 'Incidentlar, xavfsizlik siyosati, lockdown' },
  { id: 'soc_analyst', title: 'SOC tahlilchisi',               short: 'SOC', dept: 'security', clearance: 2, seniority: 2, onCall: true, desc: 'Hodisalarni kuzatish, alertlarni tahlil qilish' },
  { id: 'auditor',    title: 'Ichki auditor',                   short: 'AU',  dept: 'audit',    clearance: 2, seniority: 2, crossDept: true, readOnly: true, desc: 'Hamma bo\'limni faqat o\'qiydi' },
  { id: 'lawyer',     title: 'Yurist',                          short: 'YR',  dept: 'legal',    clearance: 2, seniority: 2, desc: 'Shartnomalar va huquqiy masalalar' },
];

// level: ma'lumot yorlig'i (0 ochiq, 1 ichki, 2 maxfiy, 3 o'ta maxfiy)
const RESOURCES = [
  { id: 'news',        name: 'Korporativ yangiliklar',      dept: 'general',  level: 0, owner: 'hr',         icon: 'news' },
  { id: 'price_list',  name: 'Narxlar ro\'yxati',            dept: 'sales',    level: 0, owner: 'sales',      icon: 'tag' },
  { id: 'customers',   name: 'Mijozlar bazasi (CRM)',       dept: 'sales',    level: 2, owner: 'sales',      icon: 'users' },
  { id: 'invoices',    name: 'Hisob-fakturalar',            dept: 'finance',  level: 1, owner: 'accountant', icon: 'file' },
  { id: 'budget',      name: 'Yillik byudjet 2027',         dept: 'finance',  level: 2, owner: 'cfo',        icon: 'chart' },
  { id: 'salary',      name: 'Ish haqi jadvali',            dept: 'finance',  level: 3, owner: 'cfo',        icon: 'cash' },
  { id: 'candidates',  name: 'Nomzodlar rezyumelari',       dept: 'hr',       level: 1, owner: 'recruiter',  icon: 'users' },
  { id: 'personnel',   name: 'Xodimlar shaxsiy ishi',       dept: 'hr',       level: 2, owner: 'hr',         icon: 'id' },
  { id: 'source_code', name: 'Manba kodi (Git)',            dept: 'it',       level: 2, owner: 'cto',        icon: 'code' },
  { id: 'server_logs', name: 'Server jurnallari',           dept: 'it',       level: 1, owner: 'cto',        icon: 'terminal' },
  { id: 'prod_db',     name: 'Production ma\'lumotlar bazasi', dept: 'it',    level: 3, owner: 'cto',        icon: 'db' },
  { id: 'strategy',    name: 'Strategik reja (maxfiy)',     dept: 'mgmt',     level: 3, owner: 'ceo',        icon: 'target' },
  { id: 'sec_policy',  name: 'Xavfsizlik siyosati',         dept: 'security', level: 1, owner: 'ciso',       icon: 'shield' },
  { id: 'contracts',   name: 'Shartnomalar',                dept: 'legal',    level: 2, owner: 'lawyer',     icon: 'file' },
  { id: 'payments',    name: 'To\'lovlar tizimi',            dept: 'finance',  level: 2, owner: 'cfo',        icon: 'cash', system: true },
];

const ACTIONS = {
  read:    'o\'qish',
  write:   'o\'zgartirish',
  delete:  'o\'chirish',
  share:   'ulashish',
  create:  'yaratish',
  approve: 'tasdiqlash',
};
const DOC_ACTIONS = ['read', 'write', 'delete', 'share'];

const LEVELS = ['Ochiq', 'Ichki', 'Maxfiy', 'O\'ta maxfiy'];

// Rollar ierarxiyasi: kalit roli qiymatdagi rollarning huquqlarini meros oladi.
// 'employee' — hamma xodimlar uchun bazaviy rol.
const HIERARCHY = {
  ceo: ['employee'],
  coo: ['employee'],
  assistant: ['employee'],
  economist: ['employee'],
  cashier: ['employee'],
  hr_director: ['hr', 'recruiter'],
  recruiter: ['employee'],
  devops: ['developer'],
  sysadmin: ['employee'],
  qa: ['intern'],
  helpdesk: ['employee'],
  sales_director: ['sales'],
  soc_analyst: ['employee'],
  lawyer: ['employee'],
  cfo: ['accountant'],
  accountant: ['employee'],
  hr: ['employee'],
  cto: ['developer'],
  developer: ['intern'],
  intern: ['employee'],
  sales: ['operator'],
  operator: ['employee'],
  ciso: ['employee'],
  auditor: ['employee'],
};

// RBAC: rol -> resurs -> amallar (faqat to'g'ridan-to'g'ri berilganlar; meros alohida hisoblanadi)
const DEFAULT_PERMS = {
  employee:   { news: ['read'], sec_policy: ['read'] },
  ceo:        { strategy: ['read', 'write', 'delete', 'share'], salary: ['read'], budget: ['read'], customers: ['read'], contracts: ['read'], payments: ['approve'] },
  coo:        { strategy: ['read'], budget: ['read'], customers: ['read'], contracts: ['read'], server_logs: ['read'] },
  assistant:  { news: ['write'], price_list: ['read'] },
  economist:  { budget: ['read', 'write'], invoices: ['read'] },
  cashier:    { invoices: ['read'], payments: ['create'] },
  hr_director: { personnel: ['delete'], candidates: ['delete'] },
  recruiter:  { candidates: ['read', 'write', 'share'], personnel: ['read'] },
  devops:     { server_logs: ['write'], prod_db: ['read'] },
  sysadmin:   { server_logs: ['read', 'write', 'delete'], prod_db: ['read'] },
  qa:         { server_logs: ['read'] },
  helpdesk:   { server_logs: ['read'] },
  sales_director: { customers: ['delete'], price_list: ['share', 'delete'], contracts: ['read'] },
  soc_analyst: { server_logs: ['read'], sec_policy: ['share'] },
  lawyer:     { contracts: ['read', 'write', 'share'], personnel: ['read'] },
  cfo:        { salary: ['read', 'write', 'share'], budget: ['write', 'share'], invoices: ['delete', 'share'], payments: ['approve'] },
  accountant: { invoices: ['read', 'write'], budget: ['read'], payments: ['create'] },
  hr:         { personnel: ['read', 'write', 'share'], news: ['write'], salary: ['read'] },
  cto:        { prod_db: ['read', 'write'], server_logs: ['write', 'delete'], source_code: ['delete', 'share'] },
  developer:  { source_code: ['write'], server_logs: ['read'] },
  intern:     { source_code: ['read'] },
  sales:      { price_list: ['write'], customers: ['write', 'share'] },
  operator:   { price_list: ['read'], customers: ['read'] },
  ciso:       { sec_policy: ['write', 'share'], server_logs: ['read'], prod_db: ['read'] },
  auditor:    { invoices: ['read'], salary: ['read'], budget: ['read'], personnel: ['read'], server_logs: ['read'] },
};

// Telefonda "hujjat ochilganda" ko'rinadigan namunaviy (uydirma) mazmun
const CONTENT = {
  news: [['Sana', 'Yangilik'], ['15.12', 'Yangi yil korporativi 28-dekabr'], ['12.12', 'Ofisda yangi qahva mashinasi'], ['10.12', 'Parollarni yangilash haftasi']],
  price_list: [['Mahsulot', 'Narx (so\'m)'], ['IB Cloud Basic', '450 000'], ['IB Cloud Pro', '1 200 000'], ['IB Secure VPN', '320 000']],
  customers: [['Mijoz', 'Telefon', 'Shartnoma'], ['"Navbahor" MChJ', '+998 90 *** ** 12', '120 mln'], ['"Turon Savdo"', '+998 93 *** ** 45', '75 mln'], ['"Kamalak Tex"', '+998 97 *** ** 78', '310 mln']],
  invoices: [['№', 'Kontragent', 'Summa'], ['F-1021', 'Uztelecom', '14 500 000'], ['F-1022', 'Artel', '8 200 000'], ['F-1023', 'Ofis ijarasi', '22 000 000']],
  budget: [['Modda', '2027 reja (mln)'], ['IT infratuzilma', '1 800'], ['Marketing', '950'], ['Ish haqi fondi', '6 400']],
  salary: [['Lavozim', 'Oylik (so\'m)'], ['Bosh direktor', '48 000 000'], ['Dasturchi', '18 500 000'], ['Stajyor', '4 000 000']],
  personnel: [['F.I.Sh.', 'Pasport', 'Manzil'], ['Karimov A.', 'AB *** 4521', 'Toshkent, Chilonzor'], ['Rahimova D.', 'AC *** 9902', 'Toshkent, Yunusobod']],
  source_code: [['Fayl', 'Oxirgi commit'], ['auth/login.ts', 'fix: token muddati'], ['payments/api.ts', 'feat: SoD tekshiruvi'], ['.env.example', 'chore: sozlamalar']],
  server_logs: [['Vaqt', 'Hodisa'], ['02:14', 'SSH login muvaffaqiyatsiz x5'], ['09:01', 'Deploy v2.3.1'], ['11:40', 'CPU 92%']],
  prod_db: [['Jadval', 'Yozuvlar'], ['clients', '184 220'], ['transactions', '9 812 004'], ['cards', '62 115 (shifrlangan)']],
  strategy: [['Yo\'nalish', 'Reja'], ['Q1', 'Qozog\'iston bozoriga chiqish'], ['Q2', '"Turon Savdo"ni sotib olish (maxfiy)'], ['Q3', 'IPO tayyorgarligi']],
  candidates: [['Nomzod', 'Lavozim', 'Holat'], ['Toshmatov S.', 'Dasturchi', '2-bosqich suhbat'], ['Yo\'ldosheva M.', 'Buxgalter', 'Taklif yuborildi'], ['Hasanov B.', 'QA', 'Rad etildi']],
  contracts: [['Shartnoma', 'Kontragent', 'Muddat'], ['№ 2026/114', '"Navbahor" MChJ', '31.12.2027'], ['№ 2026/120', 'Ofis ijarasi', '01.06.2027'], ['NDA-07', '"Turon Savdo"', 'muddatsiz']],
  sec_policy: [['Bo\'lim', 'Talab'], ['Parol', 'Kamida 12 belgi + MFA'], ['Qurilma', 'Faqat korporativ noutbuk'], ['Ish vaqti', '09:00–18:00']],
};

const roleById = (id) => ROLES.find((r) => r.id === id);
const resById = (id) => RESOURCES.find((r) => r.id === id);

module.exports = {
  COMPANY, DEPTS, ROLES, RESOURCES, ACTIONS, DOC_ACTIONS, LEVELS, HIERARCHY, DEFAULT_PERMS, CONTENT,
  roleById, resById,
};
