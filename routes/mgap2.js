'use strict';
// Court desk (12.12.2026), same for every firm: saved party/advocate watches, caveat register with expiry alerts, court vacation calendar.
// Vacation dates are typed in by the firm Admin (nothing is assumed); hearings that fall inside a vacation raise a bell alert.
const L = require('../lib');
const { db, audit } = L;
require('../lib/watches');

db.exec(`
CREATE TABLE IF NOT EXISTS caveats (id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, user_id INTEGER, matter_id INTEGER, party TEXT NOT NULL, court TEXT, filed_on TEXT NOT NULL, expires_on TEXT NOT NULL, notes TEXT, status TEXT NOT NULL DEFAULT 'active', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS court_vacations (id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, court TEXT, title TEXT NOT NULL, from_date TEXT NOT NULL, to_date TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
`);
const T = (req) => req.user.tenant_id;
const isD = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const addDays = (d, n) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
const istDate = (p = 0) => new Date(Date.now() + 5.5 * 3600e3 + p * 864e5).toISOString().slice(0, 10);
const note = (tid, uid, kind, title, body, link, dedupe) => { try { db.prepare('INSERT OR IGNORE INTO notif(tenant_id,user_id,kind,title,body,link,dedupe) VALUES (?,?,?,?,?,?,?)').run(tid, uid, kind, title, body || '', link || '', dedupe); } catch (e) { /* best effort */ } };

let busy = false;
function tick() {
  if (busy) return; busy = true;
  try {
    const today = istDate(), soon = istDate(14);
    for (const c of db.prepare("SELECT * FROM caveats WHERE status='active' AND expires_on<=?").all(soon)) {
      const who = c.user_id ? [{ id: c.user_id }] : db.prepare("SELECT id FROM users WHERE tenant_id=? AND role='admin' AND active=1").all(c.tenant_id);
      const exp = c.expires_on < today;
      for (const u of who) note(c.tenant_id, u.id, 'caveat', (exp ? 'Caveat expired: ' : 'Caveat expiring ' + c.expires_on + ': ') + c.party, (c.court || '') + ' | filed ' + c.filed_on + (exp ? ' | file a fresh caveat if still needed' : ''), '#/courtdesk', 'cv:' + c.id + ':' + (exp ? 'x' : 's'));
    }
    const vac = db.prepare('SELECT * FROM court_vacations WHERE to_date>=?').all(today);
    if (vac.length) for (const h of db.prepare(`SELECT m.id, m.tenant_id, m.title, m.forum, m.assigned_to, CASE WHEN COALESCE(h.next_date,'')<>'' THEN h.next_date ELSE h.hearing_date END d FROM matters m JOIN hearings h ON h.id=(SELECT id FROM hearings WHERE matter_id=m.id ORDER BY hearing_date DESC, id DESC LIMIT 1) WHERE m.status='open'`).all()) {
      if (h.d < today) continue;
      const v = vac.find((x) => x.tenant_id === h.tenant_id && h.d >= x.from_date && h.d <= x.to_date && (!x.court || String(h.forum || '').toLowerCase().includes(String(x.court).toLowerCase())));
      if (!v) continue;
      const who = h.assigned_to ? [{ id: h.assigned_to }] : db.prepare("SELECT id FROM users WHERE tenant_id=? AND role='admin' AND active=1").all(h.tenant_id);
      for (const u of who) note(h.tenant_id, u.id, 'vacation', 'Date in vacation: ' + h.title, h.d + ' falls in ' + v.title + ' (' + v.from_date + ' to ' + v.to_date + '). Check the listing date.', '#/workspace/' + h.id, 'vc:' + h.id + ':' + h.d);
    }
  } catch (e) { console.error('mgap2', e.message); } finally { busy = false; }
}

module.exports = (app) => {
  // ---- watches ----
  app.get('/api/mg/watches', L.office, (req, res) => res.json(db.prepare('SELECT id, kind, term, created_at FROM watches WHERE user_id=? ORDER BY id DESC').all(req.user.id)));
  app.post('/api/mg/watches', L.office, (req, res) => {
    const kind = req.body.kind === 'advocate' ? 'advocate' : 'party', term = L.str(req.body.term, 80).trim();
    if (term.replace(/[^A-Za-z]/g, '').length < 4) return res.status(400).json({ error: 'Type at least 4 letters of the name.' });
    if (db.prepare('SELECT COUNT(*) v FROM watches WHERE user_id=?').get(req.user.id).v >= 30) return res.status(400).json({ error: 'You can keep up to 30 watches.' });
    db.prepare('INSERT OR IGNORE INTO watches(tenant_id,user_id,kind,term) VALUES (?,?,?,?)').run(T(req), req.user.id, kind, term); res.json({ ok: true });
  });
  app.delete('/api/mg/watches/:id', L.office, (req, res) => { db.prepare('DELETE FROM watches WHERE id=? AND user_id=?').run(L.int(req.params.id), req.user.id); res.json({ ok: true }); });

  // ---- caveats ----
  app.get('/api/mg/caveats', L.office, (req, res) => res.json(db.prepare("SELECT c.*, m.title matter_title FROM caveats c LEFT JOIN matters m ON m.id=c.matter_id WHERE c.tenant_id=? ORDER BY c.status, c.expires_on").all(T(req))));
  app.post('/api/mg/caveats', L.need('admin', 'advocate', 'staff'), (req, res) => {
    const b = req.body || {}, party = L.str(b.party, 200).trim(); if (!party) return res.status(400).json({ error: 'Name the person or party the caveat is against.' });
    const filed = isD(b.filed_on) ? b.filed_on : istDate(), exp = isD(b.expires_on) ? b.expires_on : addDays(filed, 90);
    const mid = L.int(b.matter_id) || null;
    if (mid && !db.prepare('SELECT 1 FROM matters WHERE id=? AND tenant_id=?').get(mid, T(req))) return res.status(400).json({ error: 'Case not found.' });
    const r = db.prepare('INSERT INTO caveats(tenant_id,user_id,matter_id,party,court,filed_on,expires_on,notes) VALUES (?,?,?,?,?,?,?,?)').run(T(req), req.user.id, mid, party, L.str(b.court, 120), filed, exp, L.str(b.notes, 500));
    audit(T(req), req.user.id, 'caveat_added', 'caveat', r.lastInsertRowid, party, L.ip(req)); res.json({ ok: true, id: r.lastInsertRowid, expires_on: exp });
  });
  app.put('/api/mg/caveats/:id', L.need('admin', 'advocate', 'staff'), (req, res) => {
    const st = ['active', 'closed'].includes(req.body.status) ? req.body.status : 'active';
    db.prepare('UPDATE caveats SET status=?, expires_on=COALESCE(?, expires_on) WHERE id=? AND tenant_id=?').run(st, isD(req.body.expires_on) ? req.body.expires_on : null, L.int(req.params.id), T(req)); res.json({ ok: true });
  });
  app.delete('/api/mg/caveats/:id', L.need('admin'), (req, res) => { db.prepare('DELETE FROM caveats WHERE id=? AND tenant_id=?').run(L.int(req.params.id), T(req)); res.json({ ok: true }); });

  // ---- court vacations ----
  app.get('/api/mg/vacations', L.office, (req, res) => res.json(db.prepare("SELECT id, court, title, from_date, to_date FROM court_vacations WHERE tenant_id=? AND to_date>=date('now','-30 days') ORDER BY from_date").all(T(req))));
  app.post('/api/mg/vacations', L.need('admin'), (req, res) => {
    const b = req.body || {}, title = L.str(b.title, 120).trim();
    if (!title || !isD(b.from_date) || !isD(b.to_date) || b.to_date < b.from_date) return res.status(400).json({ error: 'Give a name and a valid From and To date.' });
    db.prepare('INSERT INTO court_vacations(tenant_id,court,title,from_date,to_date) VALUES (?,?,?,?,?)').run(T(req), L.str(b.court, 120), title, b.from_date, b.to_date); res.json({ ok: true });
  });
  app.delete('/api/mg/vacations/:id', L.need('admin'), (req, res) => { db.prepare('DELETE FROM court_vacations WHERE id=? AND tenant_id=?').run(L.int(req.params.id), T(req)); res.json({ ok: true }); });
};
module.exports.startWorker = () => { const t = setInterval(tick, 30 * 60 * 1000), f = setTimeout(tick, 120 * 1000); t.unref && t.unref(); f.unref && f.unref(); };
