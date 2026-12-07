'use strict';
// Case-diary notes: edit, delete and drag-to-reorder.
const L = require('../lib');
const db = L.db;
try { db.exec('ALTER TABLE notings ADD COLUMN sort_order INTEGER'); } catch (e) { /* already there */ }
module.exports = function (app) {
  const T = (req) => req.user.tenant_id;
  const mine = (req, res) => {
    const n = db.prepare('SELECT * FROM notings WHERE id=? AND matter_id=? AND tenant_id=?').get(L.int(req.params.nid), L.int(req.params.id), T(req));
    if (!n) { res.status(404).json({ error: 'Note not found.' }); return null; }
    if (n.user_id !== req.user.id && ['admin', 'advocate'].indexOf(req.user.role) < 0) { res.status(403).json({ error: 'Only the writer, an advocate or an admin can change this note.' }); return null; }
    return n;
  };
  app.post('/api/matters/:id/notings/reorder', L.office, (req, res) => {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.map((x) => L.int(x)).filter(Boolean) : [];
    const up = db.prepare('UPDATE notings SET sort_order=? WHERE id=? AND matter_id=? AND tenant_id=?');
    db.transaction(() => ids.forEach((id, i) => up.run(i + 1, id, L.int(req.params.id), T(req))))();
    res.json({ ok: true });
  });
  app.put('/api/matters/:id/notings/:nid', L.office, (req, res) => {
    const n = mine(req, res); if (!n) return;
    const text = L.str(req.body.note, 2000).trim();
    if (!L.must(res, text, 'The note cannot be empty.')) return;
    db.prepare('UPDATE notings SET note=? WHERE id=?').run(text, n.id);
    res.json({ ok: true });
  });
  app.delete('/api/matters/:id/notings/:nid', L.office, (req, res) => {
    const n = mine(req, res); if (!n) return;
    db.prepare('DELETE FROM notings WHERE id=?').run(n.id);
    res.json({ ok: true });
  });
};
