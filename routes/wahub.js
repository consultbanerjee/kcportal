'use strict';
// WhatsApp hub: status, templates, bulk send (now or scheduled), message log. Uses the Meta Cloud API sender in whatsapp.js.
const L = require('../lib');
const WA = require('./whatsapp');
const { db, audit } = L;
db.exec("CREATE TABLE IF NOT EXISTS wa_bulk (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, title TEXT, template TEXT, vars TEXT, text TEXT, client_ids TEXT, run_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', sent INTEGER DEFAULT 0, failed INTEGER DEFAULT 0, skipped INTEGER DEFAULT 0, created_by INTEGER, created_at TEXT DEFAULT (datetime('now')), done_at TEXT)");
// 23.12.2026 (owner: fix e-mail issues): a bulk job remembers how far it got (pos), so after a restart it carries on from there instead of staying 'running' for ever or sending twice
if (!db.prepare('PRAGMA table_info(wa_bulk)').all().some((x) => x.name === 'pos')) {
  db.exec('ALTER TABLE wa_bulk ADD COLUMN pos INTEGER NOT NULL DEFAULT 0');
  db.exec("UPDATE wa_bulk SET status='failed', done_at=datetime('now') WHERE status='running'");   // a job left running by the old code has no position: it is closed as failed, never started again from the first client
}
const IST = 5.5 * 3600000;
const nowUtc = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
function toUtc(date, time) {
  if (!/^\d{4}-\d\d-\d\d$/.test(String(date || '')) || !/^\d{1,2}:\d\d$/.test(String(time || ''))) return null;
  const d = new Date(Date.parse(date + 'T' + String(time).padStart(5, '0') + ':00Z') - IST);
  return isNaN(d) ? null : d.toISOString().slice(0, 19).replace('T', ' ');
}
const fillVars = (vars, c) => (vars || []).map((v) => String(v).replace(/\{name\}/gi, c.name || '').replace(/\{phone\}/gi, c.phone || ''));
async function runJob(j) {
  const ids = JSON.parse(j.client_ids || '[]'); let sent = j.sent || 0, failed = j.failed || 0, skipped = j.skipped || 0, manual = 0;
  const vars = JSON.parse(j.vars || '[]');
  for (let i = j.pos || 0; i < ids.length; i++) {
    const id = ids[i];
    const c = db.prepare('SELECT id,name,phone,wa_optout FROM clients WHERE id=? AND tenant_id=?').get(id, j.tenant_id);
    if (!c || c.wa_optout || !WA.normPhone(c.phone || '')) skipped++;
    else {
      try {
        const r = await WA.sendToClient(j.tenant_id, c.id, j.template ? { template: j.template, vars: fillVars(vars, c) } : { text: String(j.text || '').replace(/\{name\}/gi, c.name || '') }, j.created_by);
        if (r && r.link) { skipped++; manual++; } else sent++;   // without the WhatsApp API only a wa.me link is made: nothing was sent, so it must not be counted as sent
      } catch (e) { failed++; }
    }
    db.prepare('UPDATE wa_bulk SET pos=?, sent=?, failed=?, skipped=? WHERE id=?').run(i + 1, sent, failed, skipped, j.id);   // saved before the pause, so a restart never resends to the same client
    if (!(!c || c.wa_optout)) await new Promise((r) => setTimeout(r, 1100));
  }
  const status = sent === 0 && manual > 0 && !failed ? 'needs manual send' : failed && !sent ? 'failed' : 'done';
  db.prepare("UPDATE wa_bulk SET status=?, sent=?, failed=?, skipped=?, done_at=? WHERE id=?").run(status, sent, failed, skipped, nowUtc(), j.id);
}
let busy = false;
async function tick() {
  if (busy) return; busy = true;
  try { for (const j of db.prepare("SELECT * FROM wa_bulk WHERE status='pending' AND run_at<=? ORDER BY run_at LIMIT 3").all(nowUtc())) { if (db.prepare("UPDATE wa_bulk SET status='running' WHERE id=? AND status='pending'").run(j.id).changes !== 1) continue; await runJob(j); } }
  catch (e) { console.error('wahub:', e.message); } finally { busy = false; }
}
module.exports = (app) => {
  const T = (req) => req.user.tenant_id, staffy = L.need('admin', 'advocate', 'staff');
  app.get('/api/wa/overview', staffy, (req, res) => {
    const t = T(req);
    res.json({ configured: WA.configured(t), templates: WA.templates(t),
      counts: db.prepare("SELECT status, COUNT(*) n FROM wa_messages WHERE tenant_id=? AND direction='out' GROUP BY status").all(t),
      log: db.prepare('SELECT m.id,m.created_at,m.phone,m.kind,m.template,m.body,m.status,m.error,c.name client FROM wa_messages m LEFT JOIN clients c ON c.id=m.client_id WHERE m.tenant_id=? ORDER BY m.id DESC LIMIT 60').all(t),
      jobs: db.prepare('SELECT * FROM wa_bulk WHERE tenant_id=? ORDER BY id DESC LIMIT 30').all(t),
      clients: db.prepare("SELECT id,name,phone,wa_optout FROM clients WHERE tenant_id=? AND phone IS NOT NULL AND phone<>'' ORDER BY name").all(t) });
  });
  app.post('/api/wa/bulk', staffy, async (req, res) => {
    const t = T(req), b = req.body || {};
    const ids = [...new Set((Array.isArray(b.client_ids) ? b.client_ids : []).map(Number).filter(Boolean))].slice(0, 2000);
    if (!ids.length) return res.status(400).json({ error: 'Choose at least one client.' });
    if (!b.template && !String(b.text || '').trim()) return res.status(400).json({ error: 'Choose a template or write a message.' });
    if (b.template && !WA.templates(t).find((x) => x.name === b.template)) return res.status(400).json({ error: 'Unknown template.' });
    const when = b.date ? toUtc(b.date, b.time || '10:00') : nowUtc();
    if (!when) return res.status(400).json({ error: 'Give a valid date and time.' });
    const r = db.prepare('INSERT INTO wa_bulk (tenant_id,title,template,vars,text,client_ids,run_at,created_by) VALUES (?,?,?,?,?,?,?,?)').run(t, L.str(b.title || '', 120), b.template || null, JSON.stringify((b.vars || []).map((v) => L.str(v, 300))), b.template ? null : L.str(b.text, 1500), JSON.stringify(ids), when, req.user.id);
    audit(t, req.user.id, 'wa_bulk', 'wa', r.lastInsertRowid, String(ids.length), L.ip(req));
    if (!b.date) setImmediate(tick);
    res.json({ id: r.lastInsertRowid, queued: ids.length, scheduled: !!b.date });
  });
  app.delete('/api/wa/bulk/:id', staffy, (req, res) => {
    const r = db.prepare("UPDATE wa_bulk SET status='cancelled' WHERE id=? AND tenant_id=? AND status='pending'").run(req.params.id, T(req));
    res.json({ ok: r.changes === 1 });
  });
};
module.exports.startWorker = () => { db.prepare("UPDATE wa_bulk SET status='pending' WHERE status='running'").run(); setInterval(tick, 30000).unref(); };
module.exports.runJob = runJob;
