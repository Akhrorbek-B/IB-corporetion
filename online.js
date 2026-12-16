// IBcorporation — "online rejim" launcher.
// cloudflared tunnelni ko'taradi, ommaviy https havolani oladi va serverni
// PUBLIC_URL bilan ishga tushiradi, shunda QR kodlar o'sha havolaga ishora qiladi.
// Ishga tushirish: node online.js   (yoki start-online.bat ni ikki marta bosing)
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');

const PORT = process.env.PORT || 3000;
const CF = path.join(__dirname, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
let server = null, cf = null, done = false;

function log(msg) { process.stdout.write(msg + '\n'); }

function startServer(publicUrl) {
  if (done) return; done = true;
  log('\n  ╔════════════════════════════════════════════════════════════╗');
  log('  ║   IBcorporation ONLINE — istalgan joydan ulanish mumkin     ║');
  log('  ╚════════════════════════════════════════════════════════════╝\n');
  log('  Ommaviy havola (QR shu manzildan chiqadi):');
  log('    ' + publicUrl);
  log('    Katta ekran:  ' + publicUrl + '/monitor\n');
  log('  Eslatma: noutbuk yoniq va internetga ulangan turishi kerak.\n');
  server = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, PUBLIC_URL: publicUrl },
    stdio: 'inherit',
  });
  server.on('exit', () => shutdown());
}

function startTunnel() {
  log('  Tunnel ko\'tarilmoqda (cloudflared)…');
  cf = spawn(CF, ['tunnel', '--url', `http://localhost:${PORT}`, '--no-autoupdate'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const onData = (buf) => {
    const m = String(buf).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m) startServer(m[0]);
  };
  cf.stdout.on('data', onData);
  cf.stderr.on('data', onData);
  cf.on('error', (e) => { log('  cloudflared topilmadi: ' + e.message); process.exit(1); });
  cf.on('exit', () => { if (!done) { log('  Tunnel yopildi.'); process.exit(1); } else shutdown(); });
}

function shutdown() {
  try { server && server.kill(); } catch {}
  try { cf && cf.kill(); } catch {}
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

startTunnel();
