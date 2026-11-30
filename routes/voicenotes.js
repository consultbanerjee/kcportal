'use strict';
// Voice notes: notes dictated (or typed) by a person in the office. Private to the writer; can be downloaded as Word / PDF,
// added to a case diary, or turned into a task by the screen. Written once for every firm.
const L = require('../lib'); const D = require('../db'); const db = D.db; const EX = require('../exportdoc');
db.exec(`CREATE TABLE IF NOT EXISTS voice_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, user_id INTEGER NOT NULL, title TEXT DEFAULT '', body TEXT NOT NULL,
  lang TEXT DEFAULT '', matter_id INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, deleted_at TEXT)`);
db.exec('CREATE INDEX IF NOT EXISTS ix_vn_user ON voice_notes(tenant_id, user_id, deleted_at)');
const T = (req) => req.user.tenant_id;
module.exports = (app) => {
  const mine = (req, id) => db.prepare('SELECT * FROM voice_notes WHERE id=? AND tenant_id=? AND user_id=? AND deleted_at IS NULL').get(L.int(id), T(req), req.user.id);
  const matterOk = (req, mid) => { if (!mid) return true; const m = db.prepare('SELECT * FROM matters WHERE id=? AND tenant_id=?').get(L.int(mid), T(req)); return !!(m && app.locals.matterAtLeast(req, m, 'work')); };
  app.get('/api/voice-notes', L.office, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    let rows = db.prepare(`SELECT n.*, m.title matter_title FROM voice_notes n LEFT JOIN matters m ON m.id=n.matter_id WHERE n.tenant_id=? AND n.user_id=? AND n.deleted_at IS NULL ORDER BY n.id DESC LIMIT 300`).all(T(req), req.user.id);
    if (q) rows = rows.filter((r) => (r.title + ' ' + r.body).toLowerCase().includes(q));
    res.json({ rows });
  });
  app.post('/api/voice-notes', L.office, (req, res) => {
    const b = req.body || {}, body = L.str(b.body, 8000); if (!L.must(res, body, 'Say or write the note.')) return;
    if (!matterOk(req, b.matter_id)) return res.status(403).json({ error: 'You do not have access to that case.' });
    const title = L.str(b.title, 160) || body.replace(/\s+/g, ' ').slice(0, 60);
    const id = db.prepare('INSERT INTO voice_notes(tenant_id,user_id,title,body,lang,matter_id) VALUES (?,?,?,?,?,?)').run(T(req), req.user.id, title, body, L.str(b.lang, 10), L.int(b.matter_id) || null).lastInsertRowid;
    res.json({ ok: true, id });
  });
  app.put('/api/voice-notes/:id', L.office, (req, res) => {
    const n = mine(req, req.params.id); if (!n) return res.status(404).json({ error: 'Not found.' });
    const b = req.body || {}, body = L.str(b.body ?? n.body, 8000); if (!L.must(res, body, 'The note cannot be empty.')) return;
    if (b.matter_id !== undefined && !matterOk(req, b.matter_id)) return res.status(403).json({ error: 'You do not have access to that case.' });
    db.prepare('UPDATE voice_notes SET title=?, body=?, matter_id=?, updated_at=CURRENT_TIMESTAMP WHERE id=?').run(L.str(b.title ?? n.title, 160), body, b.matter_id === undefined ? n.matter_id : (L.int(b.matter_id) || null), n.id);
    res.json({ ok: true });
  });
  app.delete('/api/voice-notes/:id', L.office, (req, res) => {
    const n = mine(req, req.params.id); if (!n) return res.status(404).json({ error: 'Not found.' });
    db.prepare("UPDATE voice_notes SET deleted_at=CURRENT_TIMESTAMP WHERE id=?").run(n.id); res.json({ ok: true });
  });
  const specOf = (n, who) => ({ firm: '', title: n.title || 'Note', subtitle: `${who} · ${String(n.created_at).slice(0, 10)}`, sections: [{ heading: '', text: n.body }] });
  app.get('/api/voice-notes/:id/export/:fmt', L.office, async (req, res) => {
    const n = mine(req, req.params.id), fmt = req.params.fmt; if (!n) return res.status(404).json({ error: 'Not found.' }); if (!['docx', 'pdf'].includes(fmt)) return res.status(400).json({ error: 'Choose docx or pdf.' });
    const name = ('Note ' + (n.title || n.id)).replace(/[^\w .-]/g, '_').replace(/\s+/g, ' ').slice(0, 70).trim();
    try { EX.send(res, await EX.build(specOf(n, req.user.name), fmt), fmt, name); } catch (e) { res.status(500).json({ error: 'Could not make the file.' }); }
  });
  // put the note in a case's diary as an own note
  app.post('/api/voice-notes/:id/to-diary', L.office, (req, res) => {
    const n = mine(req, req.params.id); if (!n) return res.status(404).json({ error: 'Not found.' });
    const mid = L.int((req.body || {}).matter_id) || n.matter_id; if (!mid) return res.status(400).json({ error: 'Choose a case.' });
    const m = db.prepare('SELECT * FROM matters WHERE id=? AND tenant_id=?').get(mid, T(req)); if (!m || !app.locals.matterAtLeast(req, m, 'work')) return res.status(403).json({ error: 'You do not have access to that case.' });
    const date = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
    require('./diary').put(T(req), m.id, { date, kind: 'note', title: n.title || '', note: n.body, by: req.user.id, byName: req.user.name });
    db.prepare('UPDATE voice_notes SET matter_id=? WHERE id=?').run(m.id, n.id); D.audit(T(req), req.user.id, 'diary_added', 'matter', m.id, 'note', req.ip);
    res.json({ ok: true });
  });
};
