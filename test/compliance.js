'use strict';
// 79s: compliance register (parartha) - date rules, sign-in and role guards, input checks, next period on Filed, linked task reminder,
// steps recorded against the client, CSV export, and tenant isolation (firm A cannot read or change firm B rows).
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc79s-'));
const app = require('../server'); const { db } = require('../db'); const CM = require('../routes/compliance');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body, raw) => { const h = { cookie }; if (!raw) h['X-Requested-With'] = 'kcportal'; let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const tx = await r.text(); let j = null; try { j = JSON.parse(tx); } catch (e) { /* not json */ } return { s: r.status, j, tx, ct: r.headers.get('content-type') || '' }; }; }
const signup = async (c, email, pw) => { const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };
const P = '/api/compliance';
(async () => {
  // ---- pure date rules ----
  ok(CM.nextDue({ frequency: 'monthly', due_day: 20 }, '2026-12-24', true) === '2027-01-20' && CM.nextDue({ frequency: 'monthly', due_day: 24 }, '2026-12-24', true) === '2026-12-24', 'monthly: next day of month, today counts');
  ok(CM.nextDue({ frequency: 'monthly', due_day: 31 }, '2027-02-01', true) === '2027-02-28', 'monthly: day 31 is clamped to the month end');
  ok(CM.nextDue({ frequency: 'quarterly', due_dates: '31-07, 31-10, 31-01, 31-05' }, '2026-12-24', true) === '2027-01-31' && CM.nextDue({ frequency: 'quarterly', due_dates: '31-07, 31-10, 31-01, 31-05' }, '2027-01-31', false) === '2027-05-31', 'quarterly: listed dates in order');
  ok(CM.nextDue({ frequency: 'yearly', due_dates: '30-09' }, '2026-09-30', false) === '2027-09-30' && CM.nextDue({ frequency: 'yearly', anchor_day: 15 }, '2026-06-15', false) === '2027-06-15', 'yearly: next year');
  ok(CM.nextDue({ frequency: 'one-time', due_day: 5 }, '2026-06-15', false) === null && CM.nextDue({ frequency: 'yearly' }, '2026-06-15', true) === null, 'one-time never repeats; no rule gives no date');
  ok(CM.periodFor('monthly', '2027-01-20', 'prev') === 'Dec 2026' && CM.periodFor('quarterly', '2027-01-31', 'prev') === 'Oct-Dec 2026' && CM.periodFor('quarterly', '2027-05-31', 'prev') === 'Jan-Mar 2027' && CM.periodFor('quarterly', '2026-12-15', 'cur') === 'Oct-Dec 2026', 'periods: month and quarter');
  ok(CM.periodFor('half-yearly', '2026-10-31', 'prev') === 'Apr-Sep 2026' && CM.periodFor('half-yearly', '2027-04-30', 'prev') === 'Oct 2026-Mar 2027' && CM.periodFor('yearly', '2026-07-31', 'prev') === 'FY 2025-26' && CM.periodFor('yearly', '2027-03-31', 'cur') === 'FY 2026-27', 'periods: half year and financial year');
  ok(CM.parseDates('31-07, 1/4').join() === '31-07,01-04' && CM.parseDates('31-02') === null && CM.parseDates('x') === null && CM.parseDates('').length === 0, 'day-month lists are checked');
  ok(/^\d{4}-\d\d-\d\d$/.test(CM.todayIST()) && CM.todayIST() === new Date(Date.now() + 19800000).toISOString().slice(0, 10), 'today is the India date');
  ok(CM.SEED.every((s) => CM.CATS.includes(s[0]) && s[1] && s[2] && CM.parseDates(s[5]) && (s[3] === 'monthly' ? s[4] >= 1 : CM.parseDates(s[5]).length >= 1)), 'every starter entry is complete');

  // ---- signed out ----
  const anon = client();
  let r = await anon('GET', P + '/items'); ok(r.s === 401 || r.s === 403, 'signed out: list refused (' + r.s + ')');
  r = await anon('POST', P + '/items', { client_id: 1, title: 'x', due_date: '2027-01-01' }); ok(r.s === 401 || r.s === 403, 'signed out: add refused');
  r = await anon('GET', P + '/export.csv'); ok(r.s === 401 || r.s === 403, 'signed out: export refused');

  // ---- two firms ----
  const a = client(), sa = client(), b = client();
  await signup(a, 'kclegal.in@gmail.com', 'StrongPass123'); await signup(sa, 'consultbanerjee@gmail.com', 'StrongPass123');
  r = await sa('POST', '/api/platform/firms', { name: 'Second Chambers', prefix: 'SC', admin_name: 'Tara', admin_email: 'tara@test.in' }); ok(r.s === 200, 'second firm made'); await signup(b, 'tara@test.in', 'StrongPass123');
  const ca = (await a('POST', '/api/clients', { name: 'Alpha Private Limited' })).j.id, cb = (await b('POST', '/api/clients', { name: 'Beta Union' })).j.id;
  const meA = db.prepare("SELECT id, tenant_id FROM users WHERE email='kclegal.in@gmail.com'").get(), meB = db.prepare("SELECT id, tenant_id FROM users WHERE email='tara@test.in'").get();
  ok(ca && cb && meA.tenant_id !== meB.tenant_id, 'each firm has a client');
  ok((await sa('GET', P + '/items')).s === 403, 'Super Admin holds no client work: refused');
  r = await a('POST', P + '/items', { client_id: ca, title: 'x', due_date: '2027-01-01' }, true); ok(r.s === 403, 'a post without the portal header is blocked');

  // library: seeded per firm, once
  r = await a('GET', P + '/templates'); ok(r.s === 200 && r.j.rows.length === CM.SEED.length && r.j.rows.every((x) => x.next_due >= r.j.today), 'library seeded with next due dates');
  ok((await a('GET', P + '/templates')).j.rows.length === CM.SEED.length, 'library is not seeded twice');
  const tA = r.j.rows, gst = tA.find((x) => x.title === 'GSTR-3B (monthly)'), tds = tA.find((x) => x.title === 'TDS quarterly statement');
  const tB = (await b('GET', P + '/templates')).j.rows; ok(tB.length === CM.SEED.length && !tB.some((x) => tA.some((y) => y.id === x.id)), 'firm B has its own library rows');

  // input checks
  ok((await a('POST', P + '/items', { client_id: ca, title: '', due_date: '2027-01-01' })).s === 400, 'title needed');
  ok((await a('POST', P + '/items', { client_id: ca, title: 'T', due_date: '2027-02-30' })).s === 400 && (await a('POST', P + '/items', { client_id: ca, title: 'T', due_date: 'soon' })).s === 400, 'bad due date refused');
  ok((await a('POST', P + '/items', { client_id: ca, title: 'T', due_date: '2027-01-01', frequency: 'weekly' })).s === 400 && (await a('POST', P + '/items', { client_id: ca, title: 'T', due_date: '2027-01-01', category: 'Nope' })).s === 400, 'unknown frequency and category refused');
  ok((await a('POST', P + '/items', { client_id: ca, title: 'T', due_date: '2027-01-01', remind_days: 99 })).s === 400, 'reminder days bounded');
  ok((await a('POST', P + '/items', { client_id: ca, title: 'T', due_date: '2027-01-01', assigned_to: meB.id })).s === 400, 'cannot assign to a person of another firm');
  ok((await a('POST', P + '/items', { client_id: cb, title: 'T', due_date: '2027-01-01' })).s === 400, 'cannot add to a client of another firm');
  ok((await a('POST', P + '/items', { client_id: ca, template_id: tB[0].id })).s === 400, 'cannot use the library row of another firm');
  r = await a('POST', P + '/items', { client_id: ca, title: 'A'.repeat(500), due_date: '2027-01-01' }); ok(r.s === 200 && db.prepare('SELECT length(title) n FROM comp_items WHERE id=?').get(r.j.id).n === 200, 'long title is cut to 200');
  await a('DELETE', P + '/items/' + r.j.id);
  r = await a('POST', P + '/items', { client_id: ca, title: "x'); DROP TABLE comp_items;--", due_date: '2027-01-01' }); ok(r.s === 200 && db.prepare('SELECT COUNT(*) n FROM comp_items').get().n >= 1, 'quote characters are stored as text'); await a('DELETE', P + '/items/' + r.j.id);

  // add from library, assigned -> linked task with reminder 3 days before at 09:00 India time
  r = await a('POST', P + '/items', { client_id: ca, template_id: gst.id, assigned_to: meA.id }); ok(r.s === 200, 'added from library');
  const i1 = r.j.id; let row = db.prepare('SELECT * FROM comp_items WHERE id=?').get(i1);
  ok(row.due_date === gst.next_due && row.period === gst.next_period && row.status === 'pending' && row.tenant_id === meA.tenant_id, 'due date and period filled from the library');
  let task = db.prepare('SELECT * FROM tasks WHERE id=?').get(row.task_id);
  ok(task && task.tenant_id === meA.tenant_id && task.assigned_to === meA.id && task.due_date === row.due_date && task.remind_at === new Date(Date.parse(row.due_date + 'T03:30:00Z') - 3 * 86400000).toISOString().slice(0, 19).replace('T', ' ') && /^Compliance: /.test(task.title), 'reminder rides on a linked task');
  // one click set
  r = await a('POST', P + '/apply', { client_id: ca, template_ids: [gst.id, tds.id, 999999] }); ok(r.s === 200 && r.j.added === 1 && r.j.skipped.length === 1, 'apply adds new ones and leaves out the one already open');
  ok((await a('POST', P + '/apply', { client_id: ca, template_ids: [] })).s === 400 && (await a('POST', P + '/apply', { client_id: cb, template_ids: [gst.id] })).s === 400, 'apply checks its inputs');

  // overdue turns on by India date
  r = await a('POST', P + '/items', { client_id: ca, title: 'Old notice reply', due_date: '2026-01-10', frequency: 'one-time' }); const iOld = r.j.id;
  r = await a('POST', P + '/items', { client_id: ca, title: 'Due today item', due_date: CM.todayIST(), frequency: 'one-time' }); const iToday = r.j.id;
  r = await a('GET', P + '/items'); ok(r.s === 200 && r.j.today === CM.todayIST() && r.j.rows.find((x) => x.id === iOld).overdue === true && r.j.rows.find((x) => x.id === iToday).overdue === false && r.j.rows.find((x) => x.id === i1).overdue === false, 'overdue only when the due date is before today (India)');
  ok((await a('GET', P + '/items?status=open&to=2026-12-31&q=Old')).j.rows.length === 1 && (await a('GET', P + '/items?assigned_to=none')).j.rows.every((x) => !x.assigned_to) && (await a('GET', P + "/items?q=%27%20OR%201=1--")).j.rows.length === 0, 'filters work and are bound as values');

  // filed -> next period once; task closed; steps recorded
  ok((await a('POST', P + `/items/${i1}/status`, { status: 'filed', filed_date: '2099-01-01' })).s === 400 && (await a('POST', P + `/items/${i1}/status`, { status: 'done' })).s === 400, 'bad filing date and unknown status refused');
  r = await a('POST', P + `/items/${i1}/status`, { status: 'filed', ack_no: 'AA1234567890' }); ok(r.s === 200 && r.j.next && r.j.next.due_date === CM.nextDue({ frequency: 'monthly', due_day: 20 }, row.due_date, false), 'filed opens the next period');
  row = db.prepare('SELECT * FROM comp_items WHERE id=?').get(i1); ok(row.status === 'filed' && row.filed_date === CM.todayIST() && row.ack_no === 'AA1234567890', 'filed date defaults to today (India) and the number is kept');
  ok(db.prepare('SELECT status, remind_at FROM tasks WHERE id=?').get(row.task_id).status === 'done', 'the linked task is closed');
  const nx = db.prepare('SELECT * FROM comp_items WHERE parent_id=?').get(i1); ok(nx && nx.status === 'pending' && nx.assigned_to === meA.id && nx.task_id && nx.client_id === ca && nx.tenant_id === meA.tenant_id, 'next item is pending with the same assignee and its own task');
  r = await a('POST', P + `/items/${i1}/status`, { status: 'filed' }); ok(r.s === 200 && r.j.next === null && db.prepare('SELECT COUNT(*) n FROM comp_items WHERE parent_id=?').get(i1).n === 1, 'filing again never opens a second next period');
  r = await a('POST', P + `/items/${iOld}/status`, { status: 'filed' }); ok(r.j.next === null, 'one-time item has no next period');
  r = await a('PUT', P + '/items/' + nx.id, { due_date: '2027-03-05', assigned_to: '' }); ok(r.s === 200 && db.prepare('SELECT status FROM tasks WHERE id=?').get(nx.task_id).status === 'done' && db.prepare('SELECT due_date, title FROM comp_items WHERE id=?').get(nx.id).due_date === '2027-03-05', 'edit keeps other fields; no assignee closes the task');
  r = await a('GET', P + '/clients/' + ca); ok(r.s === 200 && r.j.client.name === 'Alpha Private Limited' && r.j.log.length >= 6 && r.j.log.some((l) => /^Compliance filed: /.test(l.step)) && r.j.log.some((l) => /^Next period opened: /.test(l.step)), 'steps are recorded under the client');
  ok(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE tenant_id=? AND entity='client' AND entity_id=? AND action LIKE 'compliance_%'").get(meA.tenant_id, ca).n >= 6, 'steps also reach the firm activity log against the client');
  r = await a('GET', P + '/export.csv'); ok(r.s === 200 && /text\/csv/.test(r.ct) && /"Client","Compliance"/.test(r.tx) && /Alpha Private Limited/.test(r.tx) && !/Beta Union/.test(r.tx), 'CSV export of own rows');
  r = await a('POST', P + '/items', { client_id: ca, title: '=HYPERLINK("x")', due_date: '2027-01-01' }); ok(/" =HYPERLINK/.test((await a('GET', P + '/export.csv')).tx), 'CSV cells that start like a formula are made plain'); await a('DELETE', P + '/items/' + r.j.id);

  // ---- tenant isolation ----
  r = await b('POST', P + '/items', { client_id: cb, title: 'Trade union annual return', due_date: '2027-04-30', frequency: 'yearly', assigned_to: meB.id }); const iB = r.j.id; ok(r.s === 200, 'firm B adds its own item');
  ok((await a('GET', P + '/items')).j.rows.every((x) => x.client_id === ca) && !(await a('GET', P + '/items')).j.rows.some((x) => x.id === iB), 'firm A list has no firm B row');
  ok((await a('GET', P + '/items?client_id=' + cb)).j.rows.length === 0, 'asking for the other firm client returns nothing');
  ok((await a('GET', P + '/clients/' + cb)).s === 404, 'firm A cannot open the firm B client page');
  ok((await a('PUT', P + '/items/' + iB, { title: 'Hacked' })).s === 404 && (await a('POST', P + `/items/${iB}/status`, { status: 'filed' })).s === 404 && (await a('DELETE', P + '/items/' + iB)).s === 404, 'firm A cannot edit, file or remove a firm B item');
  ok((await a('PUT', P + '/templates/' + tB[0].id, { title: 'Hacked' })).s === 404 && (await a('DELETE', P + '/templates/' + tB[0].id)).s === 404, 'firm A cannot change the firm B library');
  const rb = db.prepare('SELECT * FROM comp_items WHERE id=?').get(iB); ok(rb.title === 'Trade union annual return' && rb.status === 'pending' && db.prepare('SELECT title FROM comp_templates WHERE id=?').get(tB[0].id).title === tB[0].title, 'firm B rows are untouched');
  ok(!/Beta Union|Trade union annual return/.test((await a('GET', P + '/export.csv')).tx) && !/Beta Union/.test((await a('GET', P + '/export.csv?client_id=' + cb)).tx), 'firm A export has no firm B row');
  ok((await b('GET', P + '/items')).j.rows.length === 1 && (await b('GET', P + '/clients/' + cb)).j.rows.length === 1 && (await b('GET', P + '/clients/' + ca)).s === 404, 'firm B sees only its own');
  ok(db.prepare('SELECT COUNT(*) n FROM tasks t JOIN comp_items i ON i.task_id=t.id WHERE t.tenant_id<>i.tenant_id').get().n === 0 && db.prepare('SELECT COUNT(*) n FROM comp_log l JOIN clients c ON c.id=l.client_id WHERE c.tenant_id<>l.tenant_id').get().n === 0, 'no task or step crosses firms');

  // ---- roles ----
  ok((await a('POST', P + '/templates', { title: 'Custom filing', frequency: 'yearly', due_dates: '15-08', category: 'Other' })).s === 200 && (await a('POST', P + '/templates', { title: 'Bad', due_dates: '40-01' })).s === 400 && (await a('POST', P + '/templates', { title: 'Bad', due_day: 45 })).s === 400, 'library entry checked');
  const staff = client(); r = await a('POST', '/api/users', { name: 'Clerk One', email: 'clerk@test.in', role: 'staff' });
  if (r.s === 200 && db.prepare("SELECT invite_token t FROM users WHERE email='clerk@test.in'").get()) {
    await signup(staff, 'clerk@test.in', 'StrongPass123');
    ok((await staff('GET', P + '/items')).s === 200, 'staff reads the register');
    ok((await staff('DELETE', P + '/items/' + iToday)).s === 403 && (await staff('POST', P + '/templates', { title: 'X' })).s === 403, 'staff cannot remove items or change the library');
  } else ok(false, 'could not make a staff user (' + r.s + ')');
  ok((await a('DELETE', P + '/items/' + iToday)).s === 200 && !db.prepare('SELECT 1 FROM comp_items WHERE id=?').get(iToday), 'advocate or admin removes an item');

  console.log('compliance: ' + pass + ' passed, ' + fail + ' failed'); srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
