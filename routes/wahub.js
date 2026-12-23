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
// 79r: a running job writes the time of its last step (beat_at). A job that is still 'running' but has not moved for 15 minutes is stuck (a hung request,
// an error outside the loop, a stopped worker): the sweep puts it back in the queue from the client it had reached, at most twice, and after that closes it
// as failed. Either way a plain note says what happened. The same sweep closes single messages left 'queued' for 15 minutes as failed, with a note.
for (const [col, def] of [['beat_at', 'TEXT'], ['note', 'TEXT'], ['requeued', 'INTEGER NOT NULL DEFAULT 0']]) if (!db.prepare('PRAGMA table_info(wa_bulk)').all().some((x) => x.name === col)) db.exec(`ALTER TABLE wa_bulk ADD COLUMN ${col} ${def}`);
const STUCK_MIN = 15, MAX_REQUEUE = 2;
const active = new Set();   // jobs this process is working on right now
const IST = 5.5 * 3600000;
const nowUtc = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
function toUtc(date, time) {
  if (!/^\d{4}-\d\d-\d\d$/.test(String(date || '')) || !/^\d{1,2}:\d\d$/.test(String(time || ''))) return null;
  const d = new Date(Date.parse(date + 'T' + String(time).padStart(5, '0') + ':00Z') - IST);
  return isNaN(d) ? null : d.toISOString().slice(0, 19).replace('T', ' ');
}
const fillVars = (vars, c) => (vars || []).map((v) => String(v).replace(/\{name\}/gi, c.name || '').replace(/\{phone\}/gi, c.phone || ''));
// one WhatsApp request may take at most 60 seconds; after that the client is counted as failed and the job moves on
const within = (p, ms) => { let h; return Promise.race([p, new Promise((_, no) => { h = setTimeout(() => no(new Error('No answer from WhatsApp in time.')), ms); })]).finally(() => clearTimeout(h)); };
function sweep(now) {
  const at = now || Date.now(), cut = new Date(at - STUCK_MIN * 60000).toISOString().slice(0, 19).replace('T', ' '), stamp = nowUtc(), out = { requeued: 0, failed: 0, messages: 0 };
  for (const j of db.prepare("SELECT id, pos, requeued, client_ids FROM wa_bulk WHERE status='running' AND COALESCE(beat_at, run_at) < ?").all(cut)) {
    if (active.has(j.id)) continue;   // still being worked on here: its own 60-second limit moves it along
    let total = 0; try { total = JSON.parse(j.client_ids || '[]').length; } catch (e) { total = -1; }
    if (total >= 0 && (j.requeued || 0) < MAX_REQUEUE) {
      if (db.prepare("UPDATE wa_bulk SET status='pending', requeued=requeued+1, beat_at=?, note=? WHERE id=? AND status='running'").run(stamp, 'Stopped for ' + STUCK_MIN + ' minutes at client ' + (j.pos || 0) + ' of ' + total + '; put back in the queue to carry on from there.', j.id).changes) out.requeued++;
    } else if (db.prepare("UPDATE wa_bulk SET status='failed', done_at=?, note=? WHERE id=? AND status='running'").run(stamp, total < 0 ? 'The list of clients could not be read; closed as failed.' : 'Stopped ' + (MAX_REQUEUE + 1) + ' times at client ' + (j.pos || 0) + ' of ' + total + '; closed as failed. Clients after that were not messaged.', j.id).changes) out.failed++;
  }
  out.messages = db.prepare("UPDATE wa_messages SET status='failed', error='No answer from WhatsApp for " + STUCK_MIN + " minutes; closed as failed. Check the chat before sending again.' WHERE direction='out' AND status='queued' AND created_at < ?").run(cut).changes;
  return out;
}
async function runJob(j) {
  active.add(j.id);
  try { await runJob_(j); }
  catch (e) { db.prepare("UPDATE wa_bulk SET status='failed', done_at=?, note=? WHERE id=? AND status='running'").run(nowUtc(), ('Stopped by an error: ' + String((e && e.message) || e)).slice(0, 250), j.id); throw e; }   // never left 'running' by an error
  finally { active.delete(j.id); }
}
async function runJob_(j) {
  if (db.prepare("UPDATE wa_bulk SET status='running', beat_at=? WHERE id=? AND status IN ('pending','running')").run(nowUtc(), j.id).changes !== 1) return;   // cancelled or closed meanwhile
  const ids = JSON.parse(j.client_ids || '[]'); let sent = j.sent || 0, failed = j.failed || 0, skipped = j.skipped || 0, manual = 0;
  const vars = JSON.parse(j.vars || '[]');
  for (let i = j.pos || 0; i < ids.length; i++) {
    const id = ids[i];
    const c = db.prepare('SELECT id,name,phone,wa_optout FROM clients WHERE id=? AND tenant_id=?').get(id, j.tenant_id);
    if (!c || c.wa_optout || !WA.normPhone(c.phone || '')) skipped++;
    else {
      try {
        const r = await within(WA.sendToClient(j.tenant_id, c.id, j.template ? { template: j.template, vars: fillVars(vars, c) } : { text: String(j.text || '').replace(/\{name\}/gi, c.name || '') }, j.created_by), 60000);
        if (r && r.link) { skipped++; manual++; } else sent++;   // without the WhatsApp API only a wa.me link is made: nothing was sent, so it must not be counted as sent
      } catch (e) { failed++; }
    }
    if (db.prepare("UPDATE wa_bulk SET pos=?, sent=?, failed=?, skipped=?, beat_at=? WHERE id=? AND status='running'").run(i + 1, sent, failed, skipped, nowUtc(), j.id).changes !== 1) return;   // cancelled, swept or taken over meanwhile: stop here, send nothing more   // saved before the pause, so a restart never resends to the same client
    if (!(!c || c.wa_optout)) await new Promise((r) => setTimeout(r, 1100));
  }
  const status = sent === 0 && manual > 0 && !failed ? 'needs manual send' : failed && !sent ? 'failed' : 'done';
  db.prepare("UPDATE wa_bulk SET status=?, sent=?, failed=?, skipped=?, done_at=? WHERE id=? AND status='running'").run(status, sent, failed, skipped, nowUtc(), j.id);
}
let busy = false;
async function tick() {
  try { sweep(); } catch (e) { console.error('wahub sweep:', e.message); }
  if (busy) return; busy = true;
  try { for (const j of db.prepare("SELECT * FROM wa_bulk WHERE status='pending' AND run_at<=? ORDER BY run_at LIMIT 3").all(nowUtc())) { if (db.prepare("UPDATE wa_bulk SET status='running' WHERE id=? AND status='pending'").run(j.id).changes !== 1) continue; await runJob({ ...j, status: 'running' }); } }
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
module.exports.runJob = runJob; module.exports.sweep = sweep; module.exports.tick = tick;
