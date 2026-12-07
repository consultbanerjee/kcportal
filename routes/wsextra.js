'use strict';
// Case workspace: task board, sequence of activities (editable log), accounts of the case's client.
const L = require('../lib');
const db = L.db;
db.exec('CREATE TABLE IF NOT EXISTS case_log (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER, matter_id INTEGER, at TEXT, text TEXT, user_id INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP)');
db.exec('CREATE TABLE IF NOT EXISTS case_brief (matter_id INTEGER PRIMARY KEY, tenant_id INTEGER, summary TEXT, next_action TEXT, pending TEXT, attention TEXT, updated_at TEXT, updated_by INTEGER)');
const STAT = ['todo', 'doing', 'review', 'done'];
module.exports = function (app) {
  const T = (req) => req.user.tenant_id;
  const rows = (sql, ...a) => { try { return db.prepare(sql).all(...a); } catch (e) { return []; } };
  const matter = (req, res) => {
    const m = db.prepare('SELECT * FROM matters WHERE id=? AND tenant_id=?').get(L.int(req.params.id), T(req));
    if (!m) { res.status(404).json({ error: 'Case not found.' }); return null; }
    if (app.locals.matterAtLeast && !app.locals.matterAtLeast(req, m, 'work')) { res.status(403).json({ error: 'You do not have access to this case.' }); return null; }
    return m;
  };
  const person = (req, id) => db.prepare("SELECT id,name FROM users WHERE id=? AND tenant_id=? AND role<>'client' AND active=1").get(id, T(req));
  const taskOf = (req, res) => {
    const t = db.prepare('SELECT * FROM tasks WHERE id=? AND tenant_id=?').get(L.int(req.params.id), T(req));
    if (!t) { res.status(404).json({ error: 'Task not found.' }); return null; }
    if (!(t.assigned_to === req.user.id || t.assigned_by === req.user.id || ['admin', 'advocate'].indexOf(req.user.role) >= 0)) { res.status(403).json({ error: 'Only the assignee, the assigner or an advocate can change this task.' }); return null; }
    return t;
  };
  const note = (req, taskId, text) => db.prepare('INSERT INTO task_notes(tenant_id,task_id,user_id,note) VALUES (?,?,?,?)').run(T(req), taskId, req.user.id, L.str(text, 1000));

  app.get('/api/matters/:id/taskboard', L.office, (req, res) => {
    const m = matter(req, res); if (!m) return;
    const tasks = rows('SELECT t.*, a.name AS assignee, b.name AS assigner FROM tasks t LEFT JOIN users a ON a.id=t.assigned_to LEFT JOIN users b ON b.id=t.assigned_by WHERE t.matter_id=? AND t.tenant_id=? ORDER BY t.id DESC', m.id, T(req));
    tasks.forEach((t) => { t.notes = rows('SELECT n.note, n.created_at, u.name AS user_name FROM task_notes n LEFT JOIN users u ON u.id=n.user_id WHERE n.task_id=? ORDER BY n.id', t.id); });
    const act = [];
    tasks.forEach((t) => {
      act.push({ at: t.created_at, kind: 'task', text: 'Task assigned to ' + (t.assignee || '-') + ': ' + t.title, who: t.assigner });
      t.notes.forEach((n) => act.push({ at: n.created_at, kind: 'task update', text: t.title + ' - ' + n.note, who: n.user_name }));
    });
    rows('SELECT hearing_date, purpose, outcome, next_date FROM hearings WHERE matter_id=? ORDER BY hearing_date DESC LIMIT 60', m.id).forEach((h) => act.push({ at: h.hearing_date, kind: 'hearing', text: (h.purpose || 'Hearing') + (h.outcome ? ' - ' + h.outcome : '') + (h.next_date ? ' (next: ' + h.next_date + ')' : ''), who: '' }));
    rows('SELECT n.note, n.created_at, u.name AS user_name FROM notings n LEFT JOIN users u ON u.id=n.user_id WHERE n.matter_id=?', m.id).forEach((n) => act.push({ at: n.created_at, kind: 'note', text: n.note, who: n.user_name }));
    rows('SELECT name, created_at FROM fs_nodes WHERE matter_id=? AND tenant_id=? AND deleted_at IS NULL', m.id, T(req)).forEach((d) => act.push({ at: d.created_at, kind: 'document', text: 'Added: ' + d.name, who: '' }));
    const invs = rows('SELECT id, inv_no, inv_date, status, total_paise, created_at FROM invoices WHERE matter_id=? AND tenant_id=?', m.id, T(req));
    invs.forEach((i) => act.push({ at: i.inv_date || i.created_at, kind: 'invoice', text: 'Invoice ' + i.inv_no + ' - Rs ' + (i.total_paise / 100).toFixed(2) + ' (' + i.status + ')', who: '' }));
    rows('SELECT p.rec_no, p.pay_date, p.amount_paise, p.mode, p.invoice_id FROM payments p WHERE p.client_id=? AND p.tenant_id=?', m.client_id, T(req)).filter((p) => invs.some((i) => i.id === p.invoice_id)).forEach((p) => act.push({ at: p.pay_date, kind: 'receipt', text: 'Receipt ' + (p.rec_no || '') + ' - Rs ' + (p.amount_paise / 100).toFixed(2) + (p.mode ? ' by ' + p.mode : ''), who: '' }));
    rows('SELECT ref_no, hearing_date, status, created_at FROM memos WHERE matter_id=? AND tenant_id=?', m.id, T(req)).forEach((x) => act.push({ at: x.hearing_date || x.created_at, kind: 'memo', text: 'Hearing memo ' + x.ref_no + ' (' + x.status + ')', who: '' }));
    rows('SELECT l.id, l.at, l.text, u.name AS user_name FROM case_log l LEFT JOIN users u ON u.id=l.user_id WHERE l.matter_id=? AND l.tenant_id=?', m.id, T(req)).forEach((l) => act.push({ at: l.at, kind: 'entry', text: l.text, who: l.user_name, log_id: l.id }));
    act.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    const users = rows("SELECT id, name, role FROM users WHERE tenant_id=? AND role<>'client' AND active=1 ORDER BY name", T(req));
    const today = L.nowIso().slice(0, 10);
    const openT = tasks.filter((t) => t.status !== 'done');
    const lastH = rows('SELECT hearing_date, purpose, outcome, next_date FROM hearings WHERE matter_id=? ORDER BY hearing_date DESC LIMIT 1', m.id)[0] || {};
    const cl = (rows('SELECT name FROM clients WHERE id=?', m.client_id)[0] || {}).name || '';
    const billed = (rows("SELECT COALESCE(SUM(total_paise),0) v FROM invoices WHERE client_id=? AND tenant_id=? AND status NOT IN ('draft','cancelled')", m.client_id, T(req))[0] || {}).v || 0;
    const recd = (rows('SELECT COALESCE(SUM(amount_paise),0) v FROM payments WHERE client_id=? AND tenant_id=?', m.client_id, T(req))[0] || {}).v || 0;
    const dm = (rows("SELECT COUNT(*) n FROM memos WHERE matter_id=? AND tenant_id=? AND status='draft'", m.id, T(req))[0] || {}).n || 0;
    const od = openT.filter((t) => t.due_date && t.due_date < today);
    const auto = {
      summary: [m.title, m.forum, m.case_no && ('Case no. ' + m.case_no), m.stage && ('Stage: ' + m.stage), cl && ('Client: ' + cl), lastH.hearing_date && ('Last hearing ' + lastH.hearing_date + (lastH.outcome ? ' - ' + lastH.outcome : ''))].filter(Boolean).join('. ') + '.',
      next_action: (lastH.next_date ? 'Next hearing on ' + lastH.next_date + '.' : 'No next date is listed - check eCourts.') + (openT.length ? ' To do: ' + openT.map((t) => t.title).join('; ') + '.' : ''),
      pending: [openT.length ? openT.length + ' task(s) open: ' + openT.map((t) => t.title + ' (' + (t.assignee || '-') + ')').join('; ') : '', billed - recd > 0 ? 'Client balance due Rs ' + ((billed - recd) / 100).toFixed(2) : '', dm ? dm + ' hearing memo(s) awaiting review' : ''].filter(Boolean).join('. ') || 'Nothing pending from our side.',
      attention: [od.length ? od.length + ' task(s) overdue' : '', openT.some((t) => t.priority === 'high') ? 'High-priority task open' : '', lastH.next_date ? '' : 'No next hearing date'].filter(Boolean).join('. ') || 'None.'
    };
    const sv = rows('SELECT summary, next_action, pending, attention, updated_at FROM case_brief WHERE matter_id=? AND tenant_id=?', m.id, T(req))[0];
    const brief = sv ? Object.assign({ auto: false }, sv) : Object.assign({ auto: true }, auto);
    res.json({ tasks: tasks, activity: act.slice(0, 300), users: users, brief: brief });
  });

  app.post('/api/matters/:id/task', L.office, (req, res) => {
    const m = matter(req, res); if (!m) return;
    const title = L.str(req.body.title, 250).trim();
    if (!L.must(res, title, 'Describe the task.')) return;
    const as = L.int(req.body.assigned_to, req.user.id);
    if (!L.must(res, person(req, as), 'Choose who the task is for.')) return;
    if (req.body.due_date && !L.must(res, L.isDate(req.body.due_date), 'Due date is not valid.')) return;
    const st = STAT.indexOf(req.body.status) >= 0 ? req.body.status : 'todo';
    const r = db.prepare('INSERT INTO tasks(tenant_id,matter_id,title,details,assigned_to,assigned_by,due_date,priority,status) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(T(req), m.id, title, L.str(req.body.details, 2000), as, req.user.id, req.body.due_date || null, req.body.priority === 'high' ? 'high' : 'normal', st);
    res.json({ id: r.lastInsertRowid });
  });
  app.put('/api/tasks/:id', L.office, (req, res) => {
    const t = taskOf(req, res); if (!t) return;
    const title = L.str(req.body.title, 250).trim() || t.title;
    const as = L.int(req.body.assigned_to, t.assigned_to);
    const who = person(req, as);
    if (!L.must(res, who, 'Choose who the task is for.')) return;
    if (req.body.due_date && !L.must(res, L.isDate(req.body.due_date), 'Due date is not valid.')) return;
    const st = STAT.indexOf(req.body.status) >= 0 ? req.body.status : t.status;
    db.prepare('UPDATE tasks SET title=?, details=?, assigned_to=?, due_date=?, priority=?, status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?')
      .run(title, req.body.details === undefined ? t.details : L.str(req.body.details, 2000), as, req.body.due_date || null, req.body.priority === 'high' ? 'high' : 'normal', st, t.id);
    if (as !== t.assigned_to) note(req, t.id, 'Reassigned to ' + who.name);
    if (st !== t.status) note(req, t.id, 'Status changed to ' + st);
    res.json({ ok: true });
  });
  app.post('/api/tasks/:id/note', L.office, (req, res) => {
    const t = taskOf(req, res); if (!t) return;
    const text = L.str(req.body.note, 1000).trim();
    if (!L.must(res, text, 'Write the update.')) return;
    note(req, t.id, text);
    res.json({ ok: true });
  });
  app.delete('/api/tasks/:id', L.office, (req, res) => {
    const t = taskOf(req, res); if (!t) return;
    db.prepare('DELETE FROM task_notes WHERE task_id=?').run(t.id);
    db.prepare('DELETE FROM tasks WHERE id=?').run(t.id);
    res.json({ ok: true });
  });

  app.post('/api/matters/:id/log', L.office, (req, res) => {
    const m = matter(req, res); if (!m) return;
    const text = L.str(req.body.text, 2000).trim();
    if (!L.must(res, text, 'Write what happened.')) return;
    const at = req.body.at && L.isDate(req.body.at) ? req.body.at : L.nowIso().slice(0, 10);
    const r = db.prepare('INSERT INTO case_log(tenant_id,matter_id,at,text,user_id) VALUES (?,?,?,?,?)').run(T(req), m.id, at, text, req.user.id);
    res.json({ id: r.lastInsertRowid });
  });
  const logOf = (req, res) => {
    const l = db.prepare('SELECT * FROM case_log WHERE id=? AND matter_id=? AND tenant_id=?').get(L.int(req.params.lid), L.int(req.params.id), T(req));
    if (!l) { res.status(404).json({ error: 'Entry not found.' }); return null; }
    if (l.user_id !== req.user.id && ['admin', 'advocate'].indexOf(req.user.role) < 0) { res.status(403).json({ error: 'Only the writer, an advocate or an admin can change this entry.' }); return null; }
    return l;
  };
  app.put('/api/matters/:id/log/:lid', L.office, (req, res) => {
    const l = logOf(req, res); if (!l) return;
    const text = L.str(req.body.text, 2000).trim();
    if (!L.must(res, text, 'The entry cannot be empty.')) return;
    db.prepare('UPDATE case_log SET text=?, at=? WHERE id=?').run(text, req.body.at && L.isDate(req.body.at) ? req.body.at : l.at, l.id);
    res.json({ ok: true });
  });
  app.delete('/api/matters/:id/log/:lid', L.office, (req, res) => {
    const l = logOf(req, res); if (!l) return;
    db.prepare('DELETE FROM case_log WHERE id=?').run(l.id);
    res.json({ ok: true });
  });

  app.get('/api/matters/:id/accounts', L.office, (req, res) => {
    const m = matter(req, res); if (!m) return;
    const t = T(req);
    const pays = rows('SELECT p.id, p.rec_no, p.pay_date, p.amount_paise, p.mode, p.reference, p.notes, p.invoice_id, i.inv_no FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id WHERE p.client_id=? AND p.tenant_id=? ORDER BY p.pay_date DESC, p.id DESC LIMIT 300', m.client_id, t);
    const paid = {}; pays.forEach((p) => { if (p.invoice_id) paid[p.invoice_id] = (paid[p.invoice_id] || 0) + p.amount_paise; });
    const invoices = rows('SELECT id, inv_no, inv_date, due_date, status, total_paise FROM invoices WHERE matter_id=? AND tenant_id=? ORDER BY id DESC', m.id, t).map((i) => Object.assign(i, { paid_paise: paid[i.id] || 0 }));
    const billed = (rows("SELECT COALESCE(SUM(total_paise),0) v FROM invoices WHERE client_id=? AND tenant_id=? AND status NOT IN ('draft','cancelled')", m.client_id, t)[0] || {}).v || 0;
    const received = pays.reduce((s, p) => s + p.amount_paise, 0);
    const memos = rows('SELECT id, ref_no, hearing_date, fee_paise, clerkage_paise, status FROM memos WHERE matter_id=? AND tenant_id=? ORDER BY hearing_date DESC', m.id, t);
    const expenses = rows('SELECT exp_date, head, amount_paise, narration, reimbursable FROM expenses WHERE matter_id=? AND tenant_id=? ORDER BY exp_date DESC', m.id, t);
    res.json({ billed: billed, received: received, invoices: invoices, payments: pays, memos: memos, expenses: expenses });
  });
  app.put('/api/matters/:id/brief', L.office, (req, res) => {
    const m = matter(req, res); if (!m) return;
    const f = (k) => L.str(req.body[k], 3000);
    db.prepare('INSERT INTO case_brief(matter_id,tenant_id,summary,next_action,pending,attention,updated_at,updated_by) VALUES (?,?,?,?,?,?,CURRENT_TIMESTAMP,?) ON CONFLICT(matter_id) DO UPDATE SET summary=excluded.summary, next_action=excluded.next_action, pending=excluded.pending, attention=excluded.attention, updated_at=CURRENT_TIMESTAMP, updated_by=excluded.updated_by')
      .run(m.id, T(req), f('summary'), f('next_action'), f('pending'), f('attention'), req.user.id);
    res.json({ ok: true });
  });
  app.get('/api/matters/:id/clientfiles', L.office, (req, res) => {
    const m = matter(req, res); if (!m) return;
    const all = rows('SELECT id, parent_id, kind, name, size, created_at, matter_id FROM fs_nodes WHERE client_id=? AND tenant_id=? AND deleted_at IS NULL', m.client_id, T(req));
    const byId = {}; all.forEach((n) => { byId[n.id] = n; });
    const pathOf = (n) => { const p = []; let c = byId[n.parent_id]; let g = 0; while (c && g++ < 12) { p.unshift(c.name); c = byId[c.parent_id]; } return p.join(' / '); };
    const files = all.filter((n) => n.kind !== 'folder').map((n) => ({ id: n.id, name: n.name, size: n.size, created_at: n.created_at, path: pathOf(n), this_case: n.matter_id === m.id }));
    files.sort((a, b) => (a.path + '/' + a.name).localeCompare(b.path + '/' + b.name));
    res.json({ files: files });
  });
};
