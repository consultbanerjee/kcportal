'use strict';
// PARARTHA (release 79s): the register of statutory compliances it looks after for its clients.
// Per client: compliance items with due date (India time), status, assigned staff, acknowledgement number and filed date.
// A template library adds common items in one click; marking an item Filed opens the next period by itself.
// Reminders reuse the task reminder: an open item with an assignee keeps one linked task (tasks.remind_at). No files are stored here.
// The Super Admin switches the module per firm through the plan modules list (routes/superadmin.js MODULES + GATES, key "compliance").
const L = require('../lib');
const AI = require('../aicore');
const { db, audit } = L;

db.exec(`CREATE TABLE IF NOT EXISTS comp_templates (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, category TEXT NOT NULL, title TEXT NOT NULL, authority TEXT,
  frequency TEXT NOT NULL, due_day INTEGER, due_dates TEXT, pmode TEXT NOT NULL DEFAULT 'prev', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS comp_items (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, client_id INTEGER NOT NULL, template_id INTEGER, parent_id INTEGER,
  category TEXT NOT NULL, title TEXT NOT NULL, authority TEXT, frequency TEXT NOT NULL, period TEXT, due_date TEXT NOT NULL,
  anchor_day INTEGER, due_dates TEXT, pmode TEXT NOT NULL DEFAULT 'prev', status TEXT NOT NULL DEFAULT 'pending',
  assigned_to INTEGER, ack_no TEXT, filed_date TEXT, notes TEXT, remind_days INTEGER NOT NULL DEFAULT 3, task_id INTEGER,
  created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS comp_log (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, client_id INTEGER NOT NULL, item_id INTEGER, user_id INTEGER,
  step TEXT NOT NULL, at TEXT DEFAULT CURRENT_TIMESTAMP);`);
// mig_compliance_79s: indexes, once (the statements are safe to repeat)
if (AI.getS(0, 'mig_compliance_79s', '') !== '1') {
  db.exec('CREATE INDEX IF NOT EXISTS comp_items_t_due ON comp_items(tenant_id, due_date); CREATE INDEX IF NOT EXISTS comp_items_t_client ON comp_items(tenant_id, client_id); CREATE INDEX IF NOT EXISTS comp_log_t_client ON comp_log(tenant_id, client_id); CREATE INDEX IF NOT EXISTS comp_templates_t ON comp_templates(tenant_id)');
  AI.setS(0, 'mig_compliance_79s', '1');
}

const CATS = ['Company law', 'GST', 'TDS and TCS', 'Income tax', 'Provident fund and ESI', 'Labour', 'Shops and establishments', 'Professional tax', 'FEMA', 'Licences', 'Real estate', 'Societies and associations', 'Other'];
const FREQ = ['monthly', 'quarterly', 'half-yearly', 'yearly', 'one-time'];
const STATUS = ['pending', 'progress', 'filed', 'na'];
const STATUS_LABEL = { pending: 'Pending', progress: 'In progress', filed: 'Filed', na: 'Not applicable' };
const STEP = { monthly: 1, quarterly: 3, 'half-yearly': 6, yearly: 12 };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---- dates: plain YYYY-MM-DD strings, India time only ----
const todayIST = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const pad = (n) => String(n).padStart(2, '0');
const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const mk = (y, m, d) => `${y}-${pad(m)}-${pad(Math.min(Math.max(1, d), dim(y, m)))}`;
const ymd = (s) => String(s).split('-').map(Number);
const shift = (y, m, n) => { const k = y * 12 + (m - 1) + n; return [Math.floor(k / 12), (k % 12) + 1]; };
const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const okDate = (s) => L.isDate(s) && s >= '2000-01-01' && s <= '2100-12-31' && mk(...ymd(s)) === s;
// "31-07, 31-10" (day-month) -> clean list, or null when a part is not a date
function parseDates(v) {
  const parts = (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean);
  if (parts.length > 12) return null;
  const out = [];
  for (const p of parts) { const m = /^(\d{1,2})[-/.](\d{1,2})$/.exec(p); if (!m) return null; const d = +m[1], mo = +m[2]; if (mo < 1 || mo > 12 || d < 1 || d > 31 || d > dim(2028, mo)) return null; out.push(pad(d) + '-' + pad(mo)); }
  return out;
}
// the next due date of a rule: on or after "from" (inclusive) or strictly after it
function nextDue(rule, from, inclusive) {
  const [y, m] = ymd(from), ok = (d) => (inclusive ? d >= from : d > from), list = parseDates(rule.due_dates) || [];
  if (rule.frequency === 'one-time') return null;
  if (rule.frequency !== 'monthly' && list.length) {
    const c = [];
    for (let yy = y - 1; yy <= y + 2; yy++) for (const p of list) c.push(mk(yy, +p.slice(3), +p.slice(0, 2)));
    return c.sort().find(ok) || null;
  }
  const day = rule.anchor_day || rule.due_day; if (!day) return null;
  if (rule.frequency !== 'monthly' && inclusive) return null;
  if (rule.frequency === 'monthly') { for (let i = 0; i < 3; i++) { const [a, b] = shift(y, m, i), d = mk(a, b, day); if (ok(d)) return d; } return null; }
  const [a, b] = shift(y, m, STEP[rule.frequency] || 12); return mk(a, b, day);
}
// the period a due date belongs to (financial year April to March)
function periodFor(freq, due, pmode) {
  let [y, m] = ymd(due); const prev = pmode !== 'cur';
  if (freq === 'monthly') { if (prev) [y, m] = shift(y, m, -1); return MON[m - 1] + ' ' + y; }
  if (freq === 'quarterly') { if (prev) [y, m] = shift(y, m, -3); const s = [1, 4, 7, 10][Math.floor((m - 1) / 3)]; return MON[s - 1] + '-' + MON[s + 1] + ' ' + y; }
  if (freq === 'half-yearly') { if (prev) [y, m] = shift(y, m, -6); if (m >= 4 && m <= 9) return 'Apr-Sep ' + y; const s = m >= 10 ? y : y - 1; return 'Oct ' + s + '-Mar ' + (s + 1); }
  if (freq === 'yearly') { let s = m >= 4 ? y : y - 1; if (prev) s--; return 'FY ' + s + '-' + pad((s + 1) % 100); }
  return '';
}

// ---- starter library: common items with their usual dates; every firm gets its own editable copy ----
// [category, title, authority, frequency, day of month, dates each year (day-month), period mode]
const SEED = [
  ['Company law', 'Annual general meeting', 'Companies Act, 2013', 'yearly', null, '30-09', 'prev'],
  ['Company law', 'Financial statements filing (Form AOC-4)', 'Companies Act, 2013', 'yearly', null, '30-10', 'prev'],
  ['Company law', 'Annual return (Form MGT-7 or MGT-7A)', 'Companies Act, 2013', 'yearly', null, '29-11', 'prev'],
  ['Company law', 'Auditor appointment intimation (Form ADT-1)', 'Companies Act, 2013', 'yearly', null, '15-10', 'prev'],
  ['Company law', 'Director KYC (Form DIR-3 KYC)', 'Companies (Appointment and Qualification of Directors) Rules, 2014', 'yearly', null, '30-09', 'prev'],
  ['Company law', 'Return of deposits (Form DPT-3)', 'Companies (Acceptance of Deposits) Rules, 2014', 'yearly', null, '30-06', 'prev'],
  ['Company law', 'Outstanding payments to micro and small enterprises (Form MSME-1)', 'Companies Act, 2013', 'half-yearly', null, '30-04, 31-10', 'prev'],
  ['Company law', 'Board meeting', 'Companies Act, 2013', 'quarterly', null, '30-06, 30-09, 31-12, 31-03', 'cur'],
  ['Company law', 'LLP annual return (Form 11)', 'Limited Liability Partnership Act, 2008', 'yearly', null, '30-05', 'prev'],
  ['Company law', 'LLP statement of account and solvency (Form 8)', 'Limited Liability Partnership Act, 2008', 'yearly', null, '30-10', 'prev'],
  ['GST', 'GSTR-1 (monthly)', 'Central Goods and Services Tax Act, 2017', 'monthly', 11, '', 'prev'],
  ['GST', 'GSTR-3B (monthly)', 'Central Goods and Services Tax Act, 2017', 'monthly', 20, '', 'prev'],
  ['GST', 'GSTR-1 (quarterly)', 'Central Goods and Services Tax Act, 2017', 'quarterly', null, '13-07, 13-10, 13-01, 13-04', 'prev'],
  ['GST', 'GSTR-3B (quarterly)', 'Central Goods and Services Tax Act, 2017', 'quarterly', null, '22-07, 22-10, 22-01, 22-04', 'prev'],
  ['GST', 'Composition statement (Form CMP-08)', 'Central Goods and Services Tax Act, 2017', 'quarterly', null, '18-07, 18-10, 18-01, 18-04', 'prev'],
  ['GST', 'Annual return (GSTR-9, with GSTR-9C where it applies)', 'Central Goods and Services Tax Act, 2017', 'yearly', null, '31-12', 'prev'],
  ['TDS and TCS', 'TDS and TCS deposit', 'Income-tax law', 'monthly', 7, '', 'prev'],
  ['TDS and TCS', 'TDS quarterly statement', 'Income-tax law', 'quarterly', null, '31-07, 31-10, 31-01, 31-05', 'prev'],
  ['TDS and TCS', 'TCS quarterly statement', 'Income-tax law', 'quarterly', null, '15-07, 15-10, 15-01, 15-05', 'prev'],
  ['TDS and TCS', 'TDS certificates to deductees (quarterly)', 'Income-tax law', 'quarterly', null, '15-08, 15-11, 15-02, 15-06', 'prev'],
  ['TDS and TCS', 'Salary TDS certificates to employees (yearly)', 'Income-tax law', 'yearly', null, '15-06', 'prev'],
  ['Income tax', 'Advance tax instalment', 'Income-tax law', 'quarterly', null, '15-06, 15-09, 15-12, 15-03', 'cur'],
  ['Income tax', 'Income-tax return (accounts not under audit)', 'Income-tax law', 'yearly', null, '31-07', 'prev'],
  ['Income tax', 'Tax audit report', 'Income-tax law', 'yearly', null, '30-09', 'prev'],
  ['Income tax', 'Income-tax return (accounts under audit)', 'Income-tax law', 'yearly', null, '31-10', 'prev'],
  ['Provident fund and ESI', 'Provident fund contribution and monthly return', 'Code on Social Security, 2020', 'monthly', 15, '', 'prev'],
  ['Provident fund and ESI', 'ESI contribution', 'Code on Social Security, 2020', 'monthly', 15, '', 'prev'],
  ['Labour', 'Registers of wages, attendance and deductions (monthly check)', 'Code on Wages, 2019 and the Rules', 'monthly', 10, '', 'prev'],
  ['Labour', 'Unified annual return', 'Labour Codes and the Rules', 'yearly', null, '01-02', 'prev'],
  ['Labour', 'Labour welfare fund contribution', 'State labour welfare fund law', 'half-yearly', null, '15-07, 15-01', 'prev'],
  ['Labour', 'Annual report of the Internal Committee', 'Sexual Harassment of Women at Workplace (Prevention, Prohibition and Redressal) Act, 2013', 'yearly', null, '31-01', 'prev'],
  ['Labour', 'Trade union annual return', 'Industrial Relations Code, 2020', 'yearly', null, '30-04', 'prev'],
  ['Labour', 'Factory licence renewal', 'Occupational Safety, Health and Working Conditions Code, 2020', 'yearly', null, '31-12', 'cur'],
  ['Shops and establishments', 'Shops and establishments registration renewal', 'State shops and establishments law', 'yearly', null, '31-12', 'cur'],
  ['Professional tax', 'Professional tax deducted from salaries (monthly payment)', 'State professional tax law', 'monthly', 21, '', 'prev'],
  ['Professional tax', 'Professional tax enrolment (yearly payment)', 'State professional tax law', 'yearly', null, '31-07', 'cur'],
  ['FEMA', 'Annual return on foreign liabilities and assets', 'Foreign Exchange Management Act, 1999', 'yearly', null, '15-07', 'prev'],
  ['FEMA', 'Annual performance report on overseas investment', 'Foreign Exchange Management Act, 1999', 'yearly', null, '31-12', 'prev'],
  ['FEMA', 'External commercial borrowing monthly return', 'Foreign Exchange Management Act, 1999', 'monthly', 7, '', 'prev'],
  ['Licences', 'Trade licence renewal', 'Municipal law', 'yearly', null, '31-03', 'cur'],
  ['Real estate', 'Quarterly project update', 'Real Estate (Regulation and Development) Act, 2016', 'quarterly', null, '15-07, 15-10, 15-01, 15-04', 'prev'],
  ['Real estate', 'Annual audited statement of project accounts', 'Real Estate (Regulation and Development) Act, 2016', 'yearly', null, '30-09', 'prev'],
  ['Societies and associations', 'Annual general meeting and annual return of the society', 'Societies registration law', 'yearly', null, '30-09', 'prev'],
  ['Societies and associations', 'Association annual accounts and audit', 'Law under which the association is registered', 'yearly', null, '30-09', 'prev'],
];
function ensureSeed(t) {
  if (AI.getS(t, 'comp_seeded', '') === '1') return;
  const ins = db.prepare('INSERT INTO comp_templates(tenant_id,category,title,authority,frequency,due_day,due_dates,pmode) VALUES (?,?,?,?,?,?,?,?)');
  db.transaction(() => { for (const s of SEED) ins.run(t, s[0], s[1], s[2], s[3], s[4], (parseDates(s[5]) || []).join(', '), s[6]); })();
  AI.setS(t, 'comp_seeded', '1');
}

module.exports = (app) => {
  const T = (req) => req.user.tenant_id;
  const WORK = L.need('admin', 'advocate', 'staff'), LEAD = L.need('admin', 'advocate');
  const today = todayIST;
  // a staff member limited to their own clients sees only those clients here as well
  const seeClient = (req, cid) => !app.locals.clientRestricted || !app.locals.clientRestricted(req) || !!app.locals.clientLevel(req, cid);
  const clientOf = (req, id) => { const c = db.prepare('SELECT id,name FROM clients WHERE id=? AND tenant_id=?').get(L.int(id) || 0, T(req)); return c && seeClient(req, c.id) ? c : null; };
  const staffOk = (req, id) => !!db.prepare("SELECT 1 FROM users WHERE id=? AND tenant_id=? AND role<>'client' AND active=1").get(id, T(req));
  const itemOf = (req, id) => { const i = db.prepare('SELECT * FROM comp_items WHERE id=? AND tenant_id=?').get(L.int(id) || 0, T(req)); return i && seeClient(req, i.client_id) ? i : null; };
  const step = (req, item, verb, text) => {
    db.prepare('INSERT INTO comp_log(tenant_id,client_id,item_id,user_id,step) VALUES (?,?,?,?,?)').run(T(req), item.client_id, item.id || null, req.user.id, String(text).slice(0, 400));
    audit(T(req), req.user.id, 'compliance_' + verb, 'client', item.client_id, String(text).slice(0, 400), L.ip(req));
  };
  const label = (i) => i.title + (i.period ? ' (' + i.period + ')' : '');

  // reminder = the task reminder that already exists: one linked task per open item that has an assignee
  function syncTask(req, id) {
    const t = T(req), i = db.prepare('SELECT i.*, c.name client FROM comp_items i JOIN clients c ON c.id=i.client_id WHERE i.id=? AND i.tenant_id=?').get(id, t); if (!i) return;
    const open = i.status === 'pending' || i.status === 'progress', task = i.task_id ? db.prepare('SELECT id FROM tasks WHERE id=? AND tenant_id=?').get(i.task_id, t) : null;
    if (!open || !i.assigned_to) { if (task) db.prepare("UPDATE tasks SET status='done', remind_at=NULL, remind_repeat=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=? AND tenant_id=?").run(task.id, t); return; }
    const title = ('Compliance: ' + label(i) + ' - ' + i.client).slice(0, 250), at = addDays(i.due_date, -(i.remind_days || 0)) + ' 03:30:00';   // 09:00 India time
    if (task) db.prepare("UPDATE tasks SET title=?, assigned_to=?, due_date=?, remind_at=?, remind_repeat=NULL, status=CASE status WHEN 'done' THEN 'todo' ELSE status END, updated_at=CURRENT_TIMESTAMP WHERE id=? AND tenant_id=?").run(title, i.assigned_to, i.due_date, at, task.id, t);
    else { const r = db.prepare('INSERT INTO tasks(tenant_id,title,details,assigned_to,assigned_by,due_date,priority,remind_at) VALUES (?,?,?,?,?,?,?,?)').run(t, title, 'Opened from the compliance register. Update the item there when it is filed.', i.assigned_to, req.user.id, i.due_date, 'normal', at); db.prepare('UPDATE comp_items SET task_id=? WHERE id=? AND tenant_id=?').run(r.lastInsertRowid, i.id, t); }
  }

  // fields of an item taken from a request body; returns { error } or the clean values
  function clean(req, b, base) {
    const o = {};
    o.title = L.str(b.title !== undefined ? b.title : base.title, 200); if (!o.title) return { error: 'Give the compliance a title.' };
    o.authority = L.str(b.authority !== undefined ? b.authority : base.authority, 200);
    o.category = b.category !== undefined ? String(b.category) : base.category || 'Other'; if (!CATS.includes(o.category)) return { error: 'Choose a category from the list.' };
    o.frequency = b.frequency !== undefined ? String(b.frequency) : base.frequency || 'one-time'; if (!FREQ.includes(o.frequency)) return { error: 'Choose how often it falls due.' };
    o.due_date = b.due_date !== undefined ? String(b.due_date) : base.due_date; if (!okDate(o.due_date)) return { error: 'Give a valid due date.' };
    o.period = b.period !== undefined ? L.str(b.period, 60) : base.period !== undefined && base.period !== null ? base.period : periodFor(o.frequency, o.due_date, base.pmode);
    if (!o.period) o.period = periodFor(o.frequency, o.due_date, base.pmode);
    o.notes = L.str(b.notes !== undefined ? b.notes : base.notes, 2000);
    o.ack_no = L.str(b.ack_no !== undefined ? b.ack_no : base.ack_no, 80);
    const rd = b.remind_days !== undefined ? L.int(b.remind_days, -1) : base.remind_days === undefined ? 3 : base.remind_days; if (!(rd >= 0 && rd <= 60)) return { error: 'Reminder days must be between 0 and 60.' }; o.remind_days = rd;
    const as = b.assigned_to !== undefined ? (L.int(b.assigned_to) || null) : base.assigned_to || null; if (as && !staffOk(req, as)) return { error: 'Choose a member of your office.' }; o.assigned_to = as;
    return o;
  }
  const insertItem = db.prepare('INSERT INTO comp_items(tenant_id,client_id,template_id,parent_id,category,title,authority,frequency,period,due_date,anchor_day,due_dates,pmode,status,assigned_to,notes,remind_days,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');

  // ---- lists ----
  function listRows(req, qq) {
    const q = qq || req.query, w = ['i.tenant_id=?'], p = [T(req)];
    if (L.int(q.client_id)) { w.push('i.client_id=?'); p.push(L.int(q.client_id)); }
    if (q.assigned_to === 'none') w.push('i.assigned_to IS NULL'); else if (L.int(q.assigned_to)) { w.push('i.assigned_to=?'); p.push(L.int(q.assigned_to)); }
    if (q.status === 'open') w.push("i.status IN ('pending','progress')"); else if (STATUS.includes(q.status)) { w.push('i.status=?'); p.push(q.status); }
    if (CATS.includes(q.category)) { w.push('i.category=?'); p.push(q.category); }
    if (L.isDate(q.from)) { w.push('i.due_date>=?'); p.push(q.from); }
    if (L.isDate(q.to)) { w.push('i.due_date<=?'); p.push(q.to); }
    const s = L.str(q.q, 80); if (s) { w.push('(i.title LIKE ? OR c.name LIKE ? OR i.ack_no LIKE ?)'); const k = '%' + s.replace(/[%_]/g, ' ') + '%'; p.push(k, k, k); }
    const rows = db.prepare(`SELECT i.id,i.client_id,i.template_id,i.category,i.title,i.authority,i.frequency,i.period,i.due_date,i.status,i.assigned_to,i.ack_no,i.filed_date,i.notes,i.remind_days,i.updated_at, c.name client, u.name assignee
      FROM comp_items i JOIN clients c ON c.id=i.client_id AND c.tenant_id=i.tenant_id LEFT JOIN users u ON u.id=i.assigned_to AND u.tenant_id=i.tenant_id
      WHERE ${w.join(' AND ')} ORDER BY i.due_date, i.id LIMIT 3000`).all(...p);
    const lim = app.locals.clientRestricted && app.locals.clientRestricted(req), seen = {};
    const out = lim ? rows.filter((r) => (seen[r.client_id] === undefined ? (seen[r.client_id] = !!app.locals.clientLevel(req, r.client_id)) : seen[r.client_id])) : rows;
    const td = today();
    return out.map((r) => ({ ...r, overdue: (r.status === 'pending' || r.status === 'progress') && r.due_date < td }));
  }
  app.get('/api/compliance/items', WORK, (req, res) => {
    res.json({ today: today(), week_end: addDays(today(), 7), categories: CATS, frequencies: FREQ, statuses: STATUS.map((s) => [s, STATUS_LABEL[s]]), me: req.user.id, can_lead: ['admin', 'advocate'].includes(req.user.role), rows: listRows(req) });
  });
  app.get('/api/compliance/export.csv', WORK, (req, res) => {
    const cell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = ' ' + s; return '"' + s.replace(/"/g, '""') + '"'; };
    const head = ['Client', 'Compliance', 'Authority or Act', 'Category', 'Frequency', 'Period', 'Due date', 'Status', 'Overdue', 'Assigned to', 'Acknowledgement no.', 'Filed on', 'Notes'];
    const lines = listRows(req).map((r) => [r.client, r.title, r.authority, r.category, r.frequency, r.period, r.due_date, STATUS_LABEL[r.status], r.overdue ? 'Yes' : '', r.assignee, r.ack_no, r.filed_date, r.notes].map(cell).join(','));
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="compliance-' + today() + '.csv"').send('\ufeff' + [head.map(cell).join(','), ...lines].join('\r\n') + '\r\n');
  });
  app.get('/api/compliance/clients/:id', WORK, (req, res) => {
    const c = clientOf(req, req.params.id); if (!c) return res.status(404).json({ error: 'Not found.' });
    const log = db.prepare('SELECT l.id,l.step,l.at,l.item_id,u.name by_name FROM comp_log l LEFT JOIN users u ON u.id=l.user_id AND u.tenant_id=l.tenant_id WHERE l.tenant_id=? AND l.client_id=? ORDER BY l.id DESC LIMIT 200').all(T(req), c.id);
    res.json({ client: c, today: today(), rows: listRows(req, { client_id: String(c.id) }), log });
  });

  // ---- items ----
  app.post('/api/compliance/items', WORK, (req, res) => {
    const b = req.body || {}, c = clientOf(req, b.client_id); if (!c) return res.status(400).json({ error: 'Choose a client.' });
    let tp = null; if (b.template_id) { tp = db.prepare('SELECT * FROM comp_templates WHERE id=? AND tenant_id=?').get(L.int(b.template_id) || 0, T(req)); if (!tp) return res.status(400).json({ error: 'That library entry was not found.' }); }
    const base = tp ? { title: tp.title, authority: tp.authority, category: tp.category, frequency: tp.frequency, pmode: tp.pmode } : { pmode: 'prev' };
    if (tp && b.due_date === undefined) base.due_date = nextDue(tp, today(), true);
    const o = clean(req, b, base); if (o.error) return res.status(400).json({ error: o.error });
    const dates = tp ? tp.due_dates : '', anchor = tp && tp.due_day ? tp.due_day : ymd(o.due_date)[2];
    const id = insertItem.run(T(req), c.id, tp ? tp.id : null, null, o.category, o.title, o.authority, o.frequency, o.period, o.due_date, anchor, dates, base.pmode, 'pending', o.assigned_to, o.notes, o.remind_days, req.user.id).lastInsertRowid;
    step(req, { id, client_id: c.id }, 'added', 'Compliance added: ' + label(o) + ', due ' + o.due_date);
    syncTask(req, id);
    res.json({ id });
  });
  // one click: add several library entries to a client, each with its next usual due date
  app.post('/api/compliance/apply', WORK, (req, res) => {
    const b = req.body || {}, c = clientOf(req, b.client_id); if (!c) return res.status(400).json({ error: 'Choose a client.' });
    const ids = Array.isArray(b.template_ids) ? b.template_ids.map((x) => L.int(x)).filter(Boolean).slice(0, 100) : []; if (!ids.length) return res.status(400).json({ error: 'Tick at least one entry.' });
    const as = L.int(b.assigned_to) || null; if (as && !staffOk(req, as)) return res.status(400).json({ error: 'Choose a member of your office.' });
    const added = [], skipped = [], td = today();
    for (const tid of ids) {
      const tp = db.prepare('SELECT * FROM comp_templates WHERE id=? AND tenant_id=?').get(tid, T(req)); if (!tp) continue;
      const due = nextDue(tp, td, true); if (!due) { skipped.push(tp.title + ' (needs a due date)'); continue; }
      if (db.prepare("SELECT 1 FROM comp_items WHERE tenant_id=? AND client_id=? AND template_id=? AND status IN ('pending','progress')").get(T(req), c.id, tp.id)) { skipped.push(tp.title + ' (already open for this client)'); continue; }
      const period = periodFor(tp.frequency, due, tp.pmode);
      const id = insertItem.run(T(req), c.id, tp.id, null, tp.category, tp.title, tp.authority, tp.frequency, period, due, tp.due_day || ymd(due)[2], tp.due_dates, tp.pmode, 'pending', as, '', 3, req.user.id).lastInsertRowid;
      step(req, { id, client_id: c.id }, 'added', 'Compliance added: ' + label({ title: tp.title, period }) + ', due ' + due);
      syncTask(req, id); added.push(id);
    }
    res.json({ added: added.length, skipped });
  });
  app.put('/api/compliance/items/:id', WORK, (req, res) => {
    const i = itemOf(req, req.params.id); if (!i) return res.status(404).json({ error: 'Not found.' });
    const o = clean(req, req.body || {}, i); if (o.error) return res.status(400).json({ error: o.error });
    db.prepare('UPDATE comp_items SET title=?, authority=?, category=?, frequency=?, period=?, due_date=?, notes=?, ack_no=?, remind_days=?, assigned_to=?, anchor_day=CASE WHEN due_date<>? THEN ? ELSE anchor_day END, updated_at=CURRENT_TIMESTAMP WHERE id=? AND tenant_id=?')
      .run(o.title, o.authority, o.category, o.frequency, o.period, o.due_date, o.notes, o.ack_no, o.remind_days, o.assigned_to, o.due_date, ymd(o.due_date)[2], i.id, T(req));
    const ch = []; if (o.due_date !== i.due_date) ch.push('due date ' + i.due_date + ' to ' + o.due_date); if ((o.assigned_to || 0) !== (i.assigned_to || 0)) ch.push('assignee changed'); if (o.title !== i.title) ch.push('title changed');
    step(req, i, 'edited', 'Compliance updated: ' + label(o) + (ch.length ? ' - ' + ch.join(', ') : ''));
    syncTask(req, i.id);
    res.json({ ok: true });
  });
  app.post('/api/compliance/items/:id/status', WORK, (req, res) => {
    const i = itemOf(req, req.params.id); if (!i) return res.status(404).json({ error: 'Not found.' });
    const b = req.body || {}, st = String(b.status || ''); if (!STATUS.includes(st)) return res.status(400).json({ error: 'Choose a status from the list.' });
    let filed = null; const ack = b.ack_no !== undefined ? L.str(b.ack_no, 80) : i.ack_no || '';
    if (st === 'filed') { filed = b.filed_date ? String(b.filed_date) : today(); if (!okDate(filed)) return res.status(400).json({ error: 'Give a valid filing date.' }); if (filed > today()) return res.status(400).json({ error: 'The filing date cannot be after today.' }); }
    const notes = b.notes !== undefined ? L.str(b.notes, 2000) : i.notes || '';
    db.prepare('UPDATE comp_items SET status=?, filed_date=?, ack_no=?, notes=?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND tenant_id=?').run(st, filed, ack, notes, i.id, T(req));
    step(req, i, 'status', 'Compliance ' + STATUS_LABEL[st].toLowerCase() + ': ' + label(i) + (st === 'filed' ? ' on ' + filed + (ack ? ', acknowledgement ' + ack : '') : ''));
    syncTask(req, i.id);
    // filed: open the next period once (never twice for the same item)
    let next = null;
    if (st === 'filed' && i.frequency !== 'one-time' && !db.prepare('SELECT 1 FROM comp_items WHERE tenant_id=? AND parent_id=?').get(T(req), i.id)) {
      const due = nextDue(i, i.due_date, false);
      if (due && okDate(due)) {
        const period = periodFor(i.frequency, due, i.pmode);
        const id = insertItem.run(T(req), i.client_id, i.template_id, i.id, i.category, i.title, i.authority, i.frequency, period, due, i.anchor_day, i.due_dates, i.pmode, 'pending', i.assigned_to && staffOk(req, i.assigned_to) ? i.assigned_to : null, '', i.remind_days, req.user.id).lastInsertRowid;
        step(req, { id, client_id: i.client_id }, 'next', 'Next period opened: ' + label({ title: i.title, period }) + ', due ' + due);
        syncTask(req, id); next = { id, due_date: due, period };
      }
    }
    res.json({ ok: true, next });
  });
  app.delete('/api/compliance/items/:id', LEAD, (req, res) => {
    const i = itemOf(req, req.params.id); if (!i) return res.status(404).json({ error: 'Not found.' });
    db.prepare('UPDATE comp_items SET status=? WHERE id=? AND tenant_id=?').run('na', i.id, T(req)); syncTask(req, i.id);   // closes the linked task
    db.prepare('DELETE FROM comp_items WHERE id=? AND tenant_id=?').run(i.id, T(req));
    step(req, { id: null, client_id: i.client_id }, 'removed', 'Compliance removed: ' + label(i) + ', due ' + i.due_date);
    res.json({ ok: true });
  });

  // ---- library ----
  function cleanTpl(b, base) {
    const o = {};
    o.title = L.str(b.title !== undefined ? b.title : base.title, 200); if (!o.title) return { error: 'Give the entry a title.' };
    o.authority = L.str(b.authority !== undefined ? b.authority : base.authority, 200);
    o.category = b.category !== undefined ? String(b.category) : base.category || 'Other'; if (!CATS.includes(o.category)) return { error: 'Choose a category from the list.' };
    o.frequency = b.frequency !== undefined ? String(b.frequency) : base.frequency || 'yearly'; if (!FREQ.includes(o.frequency)) return { error: 'Choose how often it falls due.' };
    const dd = b.due_day !== undefined ? (b.due_day === '' || b.due_day === null ? null : L.int(b.due_day, -1)) : base.due_day || null; if (dd !== null && !(dd >= 1 && dd <= 31)) return { error: 'The day of the month must be 1 to 31.' }; o.due_day = dd;
    const ds = parseDates(b.due_dates !== undefined ? b.due_dates : base.due_dates); if (!ds) return { error: 'Write the dates as day-month, for example 31-07, 31-10.' }; o.due_dates = ds.join(', ');
    o.pmode = (b.pmode !== undefined ? b.pmode : base.pmode) === 'cur' ? 'cur' : 'prev';
    return o;
  }
  app.get('/api/compliance/templates', WORK, (req, res) => {
    ensureSeed(T(req)); const td = today();
    const rows = db.prepare('SELECT id,category,title,authority,frequency,due_day,due_dates,pmode FROM comp_templates WHERE tenant_id=? ORDER BY category, title LIMIT 1000').all(T(req));
    res.json({ today: td, categories: CATS, frequencies: FREQ, can_lead: ['admin', 'advocate'].includes(req.user.role), rows: rows.map((r) => { const d = nextDue(r, td, true); return { ...r, next_due: d, next_period: d ? periodFor(r.frequency, d, r.pmode) : '' }; }) });
  });
  app.post('/api/compliance/templates', LEAD, (req, res) => {
    ensureSeed(T(req)); const o = cleanTpl(req.body || {}, {}); if (o.error) return res.status(400).json({ error: o.error });
    if (db.prepare('SELECT COUNT(*) n FROM comp_templates WHERE tenant_id=?').get(T(req)).n >= 1000) return res.status(400).json({ error: 'The library is full. Remove an entry first.' });
    const id = db.prepare('INSERT INTO comp_templates(tenant_id,category,title,authority,frequency,due_day,due_dates,pmode) VALUES (?,?,?,?,?,?,?,?)').run(T(req), o.category, o.title, o.authority, o.frequency, o.due_day, o.due_dates, o.pmode).lastInsertRowid;
    audit(T(req), req.user.id, 'compliance_library_added', 'compliance', id, o.title, L.ip(req));
    res.json({ id });
  });
  app.put('/api/compliance/templates/:id', LEAD, (req, res) => {
    const tp = db.prepare('SELECT * FROM comp_templates WHERE id=? AND tenant_id=?').get(L.int(req.params.id) || 0, T(req)); if (!tp) return res.status(404).json({ error: 'Not found.' });
    const o = cleanTpl(req.body || {}, tp); if (o.error) return res.status(400).json({ error: o.error });
    db.prepare('UPDATE comp_templates SET category=?, title=?, authority=?, frequency=?, due_day=?, due_dates=?, pmode=? WHERE id=? AND tenant_id=?').run(o.category, o.title, o.authority, o.frequency, o.due_day, o.due_dates, o.pmode, tp.id, T(req));
    audit(T(req), req.user.id, 'compliance_library_edited', 'compliance', tp.id, o.title, L.ip(req));
    res.json({ ok: true });
  });
  app.delete('/api/compliance/templates/:id', LEAD, (req, res) => {
    const tp = db.prepare('SELECT * FROM comp_templates WHERE id=? AND tenant_id=?').get(L.int(req.params.id) || 0, T(req)); if (!tp) return res.status(404).json({ error: 'Not found.' });
    db.prepare('DELETE FROM comp_templates WHERE id=? AND tenant_id=?').run(tp.id, T(req));
    audit(T(req), req.user.id, 'compliance_library_removed', 'compliance', tp.id, tp.title, L.ip(req));
    res.json({ ok: true });
  });
};
Object.assign(module.exports, { nextDue, periodFor, parseDates, todayIST, SEED, CATS });
