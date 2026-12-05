'use strict';
// Task reminders: set a date/time (India time) and optional repeat on a task; the assignee is reminded in the portal when it falls due.
const L = require('../lib');
const { db, audit } = L;
for (const c of ['remind_at TEXT', 'remind_repeat TEXT']) { try { db.exec('ALTER TABLE tasks ADD COLUMN ' + c); } catch (e) { /* already there */ } }
const IST = 5.5 * 3600000;
const nowUtc = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
function toUtc(date, time) {
  if (!/^\d{4}-\d\d-\d\d$/.test(String(date || '')) || !/^\d{1,2}:\d\d$/.test(String(time || ''))) return null;
  const d = new Date(Date.parse(date + 'T' + String(time).padStart(5, '0') + ':00Z') - IST);
  return isNaN(d) ? null : d.toISOString().slice(0, 19).replace('T', ' ');
}
function advance(at, rep) {
  const d = new Date(String(at).replace(' ', 'T') + 'Z');
  if (rep === 'daily') d.setUTCDate(d.getUTCDate() + 1); else if (rep === 'weekly') d.setUTCDate(d.getUTCDate() + 7); else if (rep === 'monthly') d.setUTCMonth(d.getUTCMonth() + 1); else return null;
  while (d.getTime() <= Date.now()) { if (rep === 'daily') d.setUTCDate(d.getUTCDate() + 1); else if (rep === 'weekly') d.setUTCDate(d.getUTCDate() + 7); else d.setUTCMonth(d.getUTCMonth() + 1); }
  return d.toISOString().slice(0, 19).replace('T', ' ');
}
module.exports = (app) => {
  const T = (req) => req.user.tenant_id;
  app.put('/api/tasks/:id/reminder', L.office, (req, res) => {
    const t = db.prepare('SELECT * FROM tasks WHERE id=? AND tenant_id=?').get(req.params.id, T(req));
    if (!t) return res.status(404).json({ error: 'Not found.' });
    if (!(t.assigned_to === req.user.id || t.assigned_by === req.user.id || ['admin', 'advocate'].includes(req.user.role))) return res.status(403).json({ error: 'Only the assignee, the assigner or an advocate can set a reminder.' });
    const b = req.body || {}; const at = b.date ? toUtc(b.date, b.time || '09:00') : null;
    if (b.date && !at) return res.status(400).json({ error: 'Give a valid date and time.' });
    const rep = ['daily', 'weekly', 'monthly'].includes(b.repeat) ? b.repeat : null;
    db.prepare('UPDATE tasks SET remind_at=?, remind_repeat=? WHERE id=?').run(at, rep, t.id);
    audit(T(req), req.user.id, 'task_reminder', 'task', t.id, at || 'cleared', L.ip(req));
    res.json({ ok: true, remind_at: at });
  });
  app.get('/api/tasks/reminders/due', L.office, (req, res) => {
    res.json(db.prepare("SELECT id,title,due_date,remind_at FROM tasks WHERE tenant_id=? AND assigned_to=? AND status<>'done' AND remind_at IS NOT NULL AND remind_at<=? ORDER BY remind_at LIMIT 20").all(T(req), req.user.id, nowUtc()));
  });
  app.post('/api/tasks/:id/reminder/ack', L.office, (req, res) => {
    const t = db.prepare('SELECT * FROM tasks WHERE id=? AND tenant_id=? AND assigned_to=?').get(req.params.id, T(req), req.user.id);
    if (!t) return res.status(404).json({ error: 'Not found.' });
    db.prepare('UPDATE tasks SET remind_at=? WHERE id=?').run(t.remind_at ? advance(t.remind_at, t.remind_repeat) : null, t.id);
    res.json({ ok: true });
  });
};
