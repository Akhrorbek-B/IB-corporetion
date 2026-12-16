// Hash-zanjirli audit jurnali: faqat qo'shish mumkin.
// hash = sha256(prevHash + yozuv mazmuni). Bitta yozuv o'zgartirilsa — zanjir o'sha joyda uziladi.
const crypto = require('crypto');

const GENESIS = '0'.repeat(64);
const FIELDS = ['id', 'ts', 'actor', 'role', 'action', 'resource', 'result', 'model', 'reason'];

function hashOf(e) {
  const body = JSON.stringify(FIELDS.map((f) => e[f] ?? null));
  return crypto.createHash('sha256').update(e.prevHash + body).digest('hex');
}

class AuditLog {
  constructor() {
    this.entries = [];
    this.originals = new Map(); // faqat demo: buzilgan yozuvni tiklash uchun
  }

  append(rec) {
    const prev = this.entries.length ? this.entries[this.entries.length - 1].hash : GENESIS;
    const e = {
      id: this.entries.length + 1,
      ts: new Date().toISOString(),
      actor: rec.actor || 'system',
      actorId: rec.actorId || null,
      role: rec.role || null,
      action: rec.action,
      resource: rec.resource || null,
      result: rec.result,
      model: rec.model || null,
      reason: rec.reason || null,
      prevHash: prev,
    };
    e.hash = hashOf(e);
    this.entries.push(e);
    return e;
  }

  // Tekshirish: har bir yozuvning hash'i va bog'lanishi qayta hisoblanadi
  verify() {
    let prev = GENESIS;
    let firstBad = null;
    const rows = this.entries.map((e) => {
      const linkOk = e.prevHash === prev;
      const hashOk = hashOf(e) === e.hash;
      const ok = linkOk && hashOk;
      if (!ok && firstBad === null) firstBad = e.id;
      prev = e.hash;
      return { id: e.id, ok, untrusted: firstBad !== null && ok, linkOk, hashOk };
    });
    return { ok: firstBad === null, firstBad, total: this.entries.length, rows, checkedAt: new Date().toISOString() };
  }

  // DEMO: "hujumchi" bazada bitta yozuvni qo'lda o'zgartiradi (hash'ni qayta hisoblay olmaydi)
  tamper(id) {
    const e = this.entries.find((x) => x.id === id) || this.pickVictim();
    if (!e) return null;
    if (!this.originals.has(e.id)) this.originals.set(e.id, { result: e.result, reason: e.reason, actor: e.actor });
    e.result = e.result === 'deny' ? 'allow' : e.result === 'allow' ? 'deny' : 'allow';
    e.reason = '(yozuv qo\'lda o\'zgartirilgan)';
    return e;
  }

  pickVictim() {
    const denies = this.entries.filter((x) => x.result === 'deny');
    const pool = denies.length ? denies : this.entries;
    return pool[Math.floor(pool.length / 2)] || null;
  }

  restore() {
    for (const [id, o] of this.originals) Object.assign(this.entries[id - 1], o);
    const n = this.originals.size;
    this.originals.clear();
    return n;
  }
}

module.exports = { AuditLog, hashOf, GENESIS };
