# IBcorporation — IAM amaliy laboratoriyasi

"Foydalanuvchilarni boshqarish" fani uchun real vaqtli simulyator. Talabalar QR orqali uydirma
IBcorporation kompaniyasining xodimiga aylanadi, telefonida hujjatlarni ochishga urinadi. Katta ekranda
esa hammasi jonli ko'rinadi.

## Ishga tushirish (Windows)
1. Node.js 18+ o'rnatilgan bo'lsin.
2. `start.bat` ni ikki marta bosing (yoki `npm install` va `npm start`).
3. Brauzerda `http://localhost:3000/monitor` ochiladi. **PIN: 1234** (o'zgartirish: `set ADMIN_PIN=7777`).
4. Proyektorga chiqaring, lavozimni bosing, QR ko'rsating.

**Telefonlar ulanishi uchun:** noutbuk va telefonlar bitta Wi‑Fi tarmog'ida bo'lishi kerak. Windows Firewall
so'rasa, "Private networks" uchun ruxsat bering. QR ochilmasa, Sozlamalar → "QR kod manzili" dan boshqa adapterni tanlang.
Universitet Wi‑Fi qurilmalarni bir-biridan ajratib qo'ysa, telefoningizdan hotspot ulang.

## Online rejim (istalgan joydan, internet orqali)
Talabalar boshqa tarmoqdan yoki mobil internetdan ulanishi uchun **Cloudflare tunnel** ishlatiladi
(ro'yxatdan o'tish shart emas):
1. `cloudflared.exe` ni loyiha papkasiga qo'ying (rasmiy: https://github.com/cloudflare/cloudflared/releases → `cloudflared-windows-amd64.exe`).
2. `start-online.bat` ni ikki marta bosing. U tunnelni ko'taradi va serverni ommaviy `https://…trycloudflare.com`
   havolasi bilan ishga tushiradi. QR kodlar avtomatik shu havolaga ishora qiladi.
3. Noutbuk yoniq va internetga ulangan turishi kerak.

Agar `trycloudflare.com` havolasi ochilmasa (Cloudflare tomonidagi vaqtinchalik DNS kechikishi), bir-ikki daqiqadan so'ng
qayta urinib ko'ring yoki oddiy `start.bat` (bitta Wi‑Fi) rejimidan foydalaning. `online.js` — tunnel va serverni
birga boshqaradigan launcher.

## Arxitektura
Har bir tugma REST so'rov bo'lib serverga boradi: auth (HMAC token + qora ro'yxat) → PEP → PIP → PDP → audit (SHA-256 hash-zanjir) → Socket.io → monitor.

| Fayl | Vazifasi |
|---|---|
| `src/data.js` | Lavozimlar, bo'limlar, resurslar, RBAC siyosati, rollar ierarxiyasi |
| `src/policy.js` | PDP: DAC, MAC (Bell–LaPadula), RBAC, ABAC, Gibrid + `explain` |
| `src/audit.js` | Faqat qo'shiladigan hash-zanjirli jurnal |
| `server.js` | API, PEP, alertlar, Socket.io |
| `test/policy.test.js` | 46 ta jadval ko'rinishidagi test ("policy as code") — `npm test` |

Holat xotirada saqlanadi: server qayta ishga tushsa, dars qaytadan boshlanadi.
