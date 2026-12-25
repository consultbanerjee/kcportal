'use strict';
/* Release 79w: the mail hub (lib/mailhub.js, routes/mailhub.js).
   (a) sender choice: firm mailbox when the firm has one and it is on, else the portal default sender; accounts mail -> the Titan accounts sender
   (b) the portal Sent record: one row for every send, sent or failed, with message id, IST time, from, to, subject, category, firm, attachment names
   (c) the Sent folder copy (IMAP), retried; never for system mail; a shared mailbox never takes another firm's mail unless allowed
   (d) inbox fetch per firm on a timer: position and waiting time kept in the database, growing wait after a failure
   (e) strict separation of firms     (f) the Super Admin switch per firm (module "mailbox")     (g) no AI call and no password in any log
   Uses a throw-away database and stand-ins for the mail servers.   Run: node test/mailbox.js */
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-79w-'));
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const root = path.join(__dirname, '..'), rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const app = require('../server'); const { db } = require('../db'); const AI = require('../aicore');
const AM = require('../routes/aimail'), WM = require('../routes/webmail'), H = require('../lib/mailhub'), SA = require('../routes/superadmin');
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body, raw) => { const h = { cookie }; if (!raw) h['X-Requested-With'] = 'kcportal'; let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const tx = await r.text(); let j = null; try { j = JSON.parse(tx); } catch (e) { /* not json */ } return { s: r.status, j, tx }; }; }
const signup = async (c, email, pw) => { const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };

// ---- stand-in mail servers: one mailbox per login name ----
const boxes = {};
const boxOf = (user) => (boxes[user] = boxes[user] || { INBOX: [], Sent: [], Drafts: [], uidv: 7, next: 1, down: false });
const putMail = (user, from, subject) => { const st = boxOf(user), uid = st.next++; st.INBOX.push({ uid, raw: Buffer.from(`From: ${from}\r\nTo: ${user}\r\nSubject: ${subject}\r\nMessage-ID: <${uid}.${subject.replace(/\W+/g, '')}@x.test>\r\nDate: Thu, 24 Dec 2026 10:00:00 +0530\r\n\r\nText of ${subject}\r\n`), flags: new Set() }); return uid; };
function fakeImap(c) {
  const st = boxOf(c.imap.user); let cur = 'INBOX';
  const env = (raw) => { const h = String(raw).split(/\r?\n\r?\n/)[0], g = (k) => ((new RegExp('^' + k + ':[ \\t]*(.*)$', 'im').exec(h) || [])[1] || '').trim(); const f = g('from'), m = /<([^>]+)>/.exec(f);
    return { from: [{ name: m ? f.replace(/<[^>]+>/, '').replace(/"/g, '').trim() : '', address: m ? m[1] : f }], to: [{ address: g('to') }], messageId: g('message-id'), subject: g('subject'), date: new Date(g('date') || Date.now()) }; };
  const cl = { usable: true, mailbox: { exists: 0 },
    list: async () => [{ path: 'INBOX', name: 'INBOX', flags: new Set() }, { path: 'Sent', name: 'Sent', specialUse: '\\Sent', flags: new Set() }, { path: 'Drafts', name: 'Drafts', specialUse: '\\Drafts', flags: new Set() }],
    getMailboxLock: async (p) => { if (st.down) throw new Error('connection refused'); cur = p; cl.mailbox = { path: p, exists: (st[p] || []).length, uidValidity: BigInt(st.uidv), uidNext: st.next }; return { release() {} }; },
    append: async (p, raw, flags) => { if (st.down) throw new Error('connection refused'); const uid = st.next++; (st[p] = st[p] || []).push({ uid, raw: Buffer.from(raw), flags: new Set(flags || []) }); return { uid }; },
    search: async () => (st[cur] || []).map((m) => m.uid),
    fetch: (range, q, o) => (async function* () { const all = st[cur] || []; let pickd;
      if (o && o.uid) { const want = String(range).split(',').map(Number); pickd = all.filter((x) => want.includes(x.uid)); } else { const [lo, hi] = String(range).split(':').map(Number); pickd = all.slice(lo - 1, hi || lo); }
      for (const m of pickd) yield { uid: m.uid, envelope: env(m.raw), flags: m.flags, size: m.raw.length, internalDate: new Date(), bodyStructure: {}, source: m.raw }; })(),
    fetchOne: async (u) => { const m = (st[cur] || []).find((x) => x.uid === +u); return m ? { uid: m.uid, source: m.raw, flags: m.flags } : null; },
    messageFlagsAdd: async () => {}, messageFlagsRemove: async () => {}, messageMove: async () => {}, messageDelete: async () => {}, mailboxCreate: async () => {}, noop: async () => {}, logout: async () => {}, close() {} };
  return cl;
}
WM.setImap(async (c) => fakeImap(c)); H.setImap(async (c) => fakeImap(c));
const wire = []; let smtpDown = false;
AM.setMailer({ send: async (c, m) => { if (smtpDown) throw new Error('smtp down'); wire.push({ c, m }); }, fetch: async () => ({ messages: [], maxUid: 0, more: false, uidValidity: '1' }), verify: async (c) => ({ imap: 'ok', smtp: 'ok', user: c.smtp.user }) });
const last = () => wire[wire.length - 1];
const sentRows = (t) => db.prepare('SELECT * FROM mail_sent WHERE tenant_id=? ORDER BY id').all(t);
const lastRow = (t) => { const r = sentRows(t); return r[r.length - 1]; };
const PW = { def: 'Def-Secret-11', acct: 'Acct-Secret-22', a: 'FirmA-Secret-33', b: 'FirmB-Secret-44', ba: 'FirmB-Acct-55' };

(async () => {
  const a = client(), sa = client(), b = client(), anon = client();
  await signup(a, 'kclegal.in@gmail.com', 'StrongPass123'); await signup(sa, 'consultbanerjee@gmail.com', 'StrongPass123');
  let r = await sa('POST', '/api/platform/firms', { name: 'Second Chambers', prefix: 'SC', admin_name: 'Tara', admin_email: 'tara@test.in' }); const f2 = r.j.id; await signup(b, 'tara@test.in', 'StrongPass123');
  const f1 = db.prepare("SELECT tenant_id t FROM users WHERE email='kclegal.in@gmail.com'").get().t;
  await sa('PUT', '/api/platform/services', { id: 'mailout', firm_id: f2, on: true });
  const setTpl = (t, o) => { const row = db.prepare('SELECT settings FROM tenant_templates WHERE tenant_id=?').get(t); let s = {}; try { s = JSON.parse((row && row.settings) || '{}'); } catch (e) {} if (row) db.prepare('UPDATE tenant_templates SET settings=? WHERE tenant_id=?').run(JSON.stringify({ ...s, ...o }), t); return !!row; };
  const tplB = setTpl(f2, { email: 'contact@secondchambers.test' });

  // =============== (a) sender choice ===============
  ok(H.pick(f1, 'general') === null && H.pick(f2, 'general') === null && !AM.mailReady(f2), 'with nothing set up there is no sender');
  let threw = ''; try { await AM.sendMail(f2, { to: 'c@x.test', subject: 'None', text: 'x' }); } catch (e) { threw = e.message; }
  ok(/not set up/.test(threw) && sentRows(f2).length === 0 && wire.length === 0, 'a mail with no sender set up is refused before anything is sent');

  // only the Super Admin sets the senders
  const DEF = { user: 'info@kclegal.us', pass: PW.def, smtp_host: 'smtp.portal.test', smtp_port: 465, imap_host: 'imap.portal.test', imap_port: 993, from_name: 'Portal Office' };
  ok((await a('PUT', '/api/platform/mailhub', { def: DEF })).s === 403 && (await b('GET', '/api/platform/mailhub')).s === 403 && [401, 403].includes((await anon('GET', '/api/platform/mailhub')).s), 'a firm (or nobody signed in) cannot read or set the senders');
  ok((await sa('PUT', '/api/platform/mailhub', { def: { ...DEF, user: 'not-an-address' } })).s === 400, 'a wrong address is refused');
  r = await sa('PUT', '/api/platform/mailhub', { def: DEF }); ok(r.s === 200, 'Super Admin saves the default sender');
  r = await sa('GET', '/api/platform/mailhub');
  ok(r.s === 200 && r.j.def.user === 'info@kclegal.us' && r.j.def.pass_set === true && r.j.def.ready && !r.tx.includes(PW.def) && r.j.firms.length === 2, 'it reads back with "password saved" only, never the password');
  ok((await sa('POST', '/api/platform/mailhub/test', { which: 'default' })).j.user === 'info@kclegal.us', 'the default sender login can be tested');

  // firm B has no mailbox of its own -> default sender, in the firm's name, answered to the firm
  r = await AM.sendMail(f2, { to: 'Client One <c1@x.test>', subject: 'B general 1', text: 'hello', attachments: [{ filename: 'Notice.pdf', content: Buffer.from('pdf') }], user_id: 5, source: 'letter' });
  let w = last(), row = lastRow(f2);
  ok(w.c.smtp.user === 'info@kclegal.us' && w.m.envelope.from === 'info@kclegal.us' && w.m.envelope.to.join() === 'c1@x.test', 'firm without a mailbox: the mail goes from the default sender');
  const rawB1 = w.m.raw.toString();
  ok(/^From: "?Second Chambers"? <info@kclegal\.us>/m.test(rawB1) && (!tplB || /^Reply-To: contact@secondchambers\.test/m.test(rawB1)), 'it carries the firm name and is answered to the firm own contact address');
  ok(row && row.status === 'sent' && row.sender === 'default' && row.from_addr === 'info@kclegal.us' && row.to_list === 'c1@x.test' && row.subject === 'B general 1' && row.category === 'general' && row.tenant_id === f2 && row.source === 'letter', 'Sent record row: from, to, subject, category, firm');
  ok(/^<[^<>@\s]+@kclegal\.us>$/.test(row.message_id) && rawB1.includes('Message-ID: ' + row.message_id), 'the row carries the message id that is in the mail itself');
  ok(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} IST$/.test(row.sent_ist) && Math.abs(Date.parse(row.sent_ist.replace(' IST', '').replace(' ', 'T') + '+05:30') - Date.parse(row.sent_at)) < 2000, 'date and time are written in IST (and match the UTC stamp): ' + row.sent_ist);
  ok(JSON.parse(row.attachments).join() === 'Notice.pdf', 'attachment names are written');

  // firm A gets its own mailbox (the same address as the default sender, as the owner firm)
  const AMAIL = { text: { mail_imap_host: 'imap.portal.test', mail_imap_user: 'info@kclegal.us', mail_smtp_host: 'smtp.portal.test', mail_smtp_user: 'info@kclegal.us', mail_from_name: 'KC LEGAL' }, secrets: { mail_imap_pass: PW.a, mail_smtp_pass: PW.a } };
  ok((await a('PUT', '/api/ai-admin', AMAIL)).s === 404, 'a firm cannot enter mailbox details itself');
  ok((await sa('PUT', `/api/platform/f/${f1}/ai-admin`, AMAIL)).s === 200, 'the Super Admin enters firm A mailbox');
  ok((await sa('PUT', `/api/platform/f/${f2}/ai-admin`, { text: { mail_imap_host: 'imap.b.test', mail_imap_user: 'office@b.test', mail_smtp_host: 'smtp.b.test', mail_smtp_user: 'office@b.test', mail_from_name: 'Second Chambers' }, secrets: { mail_imap_pass: PW.b, mail_smtp_pass: PW.b } })).s === 200, 'and firm B mailbox');
  await AM.sendMail(f1, { to: 'a1@x.test', subject: 'A general 1', text: 'x' }); w = last();
  ok(w.c.smtp.user === 'info@kclegal.us' && w.c.smtp.pass === PW.a && lastRow(f1).sender === 'firm', 'firm A now sends from its own mailbox');
  await AM.sendMail(f2, { to: 'c2@x.test', cc: 'copy@x.test', subject: 'B general 2', text: 'x' }); w = last();
  ok(w.c.smtp.user === 'office@b.test' && lastRow(f2).sender === 'firm' && lastRow(f2).from_addr === 'office@b.test' && lastRow(f2).to_list === 'c2@x.test, copy@x.test' && !/^Reply-To:/m.test(w.m.raw.toString()), 'firm B now sends from its own mailbox (To and Cc recorded)');

  // =============== accounts mail -> Titan ===============
  let p = H.pick(f2, 'accounts'); ok(p.kind === 'firm' && /Titan accounts sender is not set up/.test(p.note), 'before the Titan accounts sender is set, accounts mail goes the usual way and says so');
  await AM.sendMail(f2, { to: 'c3@x.test', subject: 'B bill 0', text: 'x', category: 'accounts' }); ok(lastRow(f2).category === 'accounts' && /not set up/.test(lastRow(f2).note || ''), 'the Sent record carries that note');
  r = await sa('PUT', '/api/platform/mailhub', { acct: { user: 'accounts@kclegal.us', pass: PW.acct, from_name: 'Accounts' } }); ok(r.s === 200, 'Super Admin saves the Titan accounts sender');
  r = await sa('GET', '/api/platform/mailhub'); ok(r.j.acct.ready && r.j.acct.smtp_host === 'smtp.titan.email' && !r.tx.includes(PW.acct), 'the accounts sender is fixed to Titan Mail; password not shown');
  await AM.sendMail(f2, { to: 'c3@x.test', subject: 'B bill 1', text: 'x', category: 'accounts', attachments: [{ filename: 'Invoice-1.pdf', content: Buffer.from('p') }], reg: { remarks: 'Auto-entered from a test bill' } }); w = last(); row = lastRow(f2);
  ok(w.c.smtp.host === 'smtp.titan.email' && w.c.smtp.user === 'accounts@kclegal.us' && w.c.smtp.pass === PW.acct, 'a bill of a firm without a Titan mailbox goes through the Titan accounts sender');
  ok(row.sender === 'accounts' && row.category === 'accounts' && row.from_addr === 'accounts@kclegal.us' && /\/OUT\//.test(row.ref || '') && JSON.parse(row.attachments).join() === 'Invoice-1.pdf' && !row.note, 'Sent record: accounts, Titan address, Outward number, attachment name');
  await AM.sendMail(f1, { to: 'a2@x.test', subject: 'A bill 1', text: 'x', category: 'accounts' }); ok(last().c.smtp.user === 'accounts@kclegal.us' && lastRow(f1).sender === 'accounts', 'the same for firm A (its own mailbox is not on Titan)');
  await AM.sendMail(f2, { to: 'c4@x.test', subject: 'B general 3', text: 'x' }); ok(last().c.smtp.user === 'office@b.test', 'other mail of the firm still goes from the firm mailbox');
  // a firm with its own Titan accounts address
  ok((await b('PUT', `/api/platform/firms/${f2}/mailbox`, { acct_user: 'x@y.test' })).s === 403, 'a firm cannot set an accounts sender');
  r = await sa('PUT', `/api/platform/firms/${f2}/mailbox`, { acct_user: 'bills@b.test', acct_pass: PW.ba, acct_name: 'Second Chambers Accounts' }); ok(r.s === 200 && r.j.firm.acct_user === 'bills@b.test' && r.j.firm.acct_pass_set && !r.tx.includes(PW.ba), 'Super Admin gives firm B its own Titan accounts address');
  await AM.sendMail(f2, { to: 'c3@x.test', subject: 'B bill 2', text: 'x', category: 'accounts' }); w = last();
  ok(w.c.smtp.user === 'bills@b.test' && w.c.smtp.host === 'smtp.titan.email' && lastRow(f2).from_addr === 'bills@b.test', 'firm B bills now go from its own Titan address');
  AI.setS(f1, 'mail_smtp_host', 'smtp.titan.email'); p = H.pick(f1, 'accounts'); ok(p.kind === 'accounts' && p.box === 'firm' && p.conf.smtp.user === 'info@kclegal.us', 'a firm whose own mailbox is on Titan sends its bills from it'); AI.setS(f1, 'mail_smtp_host', 'smtp.portal.test');
  // every bill path asks for the accounts sender
  const call = (f) => { const s = rd(f), out = []; let i = 0; while ((i = s.indexOf('M.sendMail(', i)) >= 0) { out.push(s.slice(i, s.indexOf('\n', i))); i++; } return out; };
  ok(['routes/invsend.js', 'routes/reminders.js', 'routes/finalaccts.js', 'routes/memos.js'].every((f) => { const c = call(f); return c.length >= 1 && c.every((x) => /category: 'accounts'/.test(x)); }), 'invoices, payment reminders, accounts reports and fee memos are sent as accounts mail');
  ok(['routes/senddoc.js', 'routes/schedsend.js', 'routes/calendar.js', 'routes/auth.js'].every((f) => call(f).every((x) => !/category: 'accounts'/.test(x))), 'letters, messages, greetings and password mail are not');
  wire.length = 0; r = await a('POST', '/api/accounts/report/send', { type: 'tb', channel: 'email', to: 'ca@x.test' });
  ok(r.s === 200 && wire.length === 1 && wire[0].c.smtp.user === 'accounts@kclegal.us' && lastRow(f1).category === 'accounts' && lastRow(f1).source === 'accounts report' && JSON.parse(lastRow(f1).attachments).length === 1, 'through a real screen: an accounts report by e-mail goes through Titan and is in the Sent record: ' + JSON.stringify(r.j));

  // =============== (b) failure is recorded; (c) Sent folder copies ===============
  const nA = sentRows(f1).length, outN = () => db.prepare("SELECT count(*) n FROM register WHERE tenant_id=? AND kind='out'").get(f1).n, o0 = outN();
  smtpDown = true; threw = ''; try { await AM.sendMail(f1, { to: 'a3@x.test', subject: 'A fails', text: 'x', attachments: [{ filename: 'Letter.docx', content: Buffer.from('d') }], reg: { remarks: 'r' } }); } catch (e) { threw = e.message; } smtpDown = false;
  row = lastRow(f1);
  ok(threw === 'smtp down' && sentRows(f1).length === nA + 1 && row.status === 'failed' && row.error === 'smtp down' && row.subject === 'A fails' && row.to_list === 'a3@x.test' && JSON.parse(row.attachments).join() === 'Letter.docx' && row.copy === 'none' && row.raw == null, 'a send that fails is written in the Sent record, marked failed, with the reason');
  ok(outN() === o0 && !row.ref, 'and takes no Outward number');
  const pend = db.prepare("SELECT count(*) n FROM mail_sent WHERE copy='pending'").get().n; ok(pend >= 4, 'delivered mail waits for its Sent folder copy: ' + pend);
  boxOf('office@b.test').down = true; let done = 0; for (let i = 0; i < 3; i++) done += await H.flushCopies();
  const bRow = db.prepare("SELECT * FROM mail_sent WHERE tenant_id=? AND subject='B general 2'").get(f2);
  ok(bRow.copy === 'pending' && bRow.copy_tries === 1 && /connection refused/.test(bRow.copy_err) && Date.parse(bRow.copy_next) > Date.now() && bRow.raw && bRow.raw.length > 0, 'a copy that cannot be filed is kept and tried again later, with a growing wait');
  boxOf('office@b.test').down = false; db.prepare("UPDATE mail_sent SET copy_next=NULL WHERE copy='pending'").run(); for (let i = 0; i < 3; i++) await H.flushCopies();
  const sentIn = (user) => boxOf(user).Sent.map((m) => (/^Subject: (.*)$/m.exec(m.raw.toString()) || [])[1].trim());
  ok(db.prepare("SELECT count(*) n FROM mail_sent WHERE copy='pending'").get().n === 0 && db.prepare("SELECT count(*) n FROM mail_sent WHERE copy='saved' AND raw IS NOT NULL").get().n === 0, 'all copies are filed and the kept mail is cleared from the database');
  ok(sentIn('office@b.test').join('|') === 'B general 2|B bill 0|B general 3', 'firm B Sent folder holds the mail sent from firm B mailbox: ' + sentIn('office@b.test').join('|'));
  // 79z (owner 24.12.2026): every portal send has its copy in the Sent folder of the mailbox it went from, the shared mailboxes included
  ok(sentIn('info@kclegal.us').includes('A general 1') && sentIn('info@kclegal.us').includes('B general 1'), '79z: the default mailbox Sent folder holds the mail of every firm sent through it: ' + sentIn('info@kclegal.us').join('|'));
  ok(sentIn('accounts@kclegal.us').includes('B bill 1') && db.prepare("SELECT copy FROM mail_sent WHERE subject='B bill 1'").get().copy === 'saved', '79z: the shared Titan accounts mailbox files a firm bill in its Sent folder: ' + sentIn('accounts@kclegal.us').join('|'));
  ok(sentIn('bills@b.test').join('|') === 'B bill 2', 'a firm own accounts mailbox keeps its copy');
  await sa('PUT', `/api/platform/firms/${f2}/mailbox`, { acct_user: '', acct_pass: '__clear__' });
  ok((await sa('GET', '/api/platform/mailhub')).j.copy_all === true, '79z: the shared copy is on without anybody ticking it');
  await sa('PUT', '/api/platform/mailhub', { copy_all: false }); await AM.sendMail(f2, { to: 'c3@x.test', subject: 'B bill 3', text: 'x', category: 'accounts' }); await H.flushCopies();
  ok(!sentIn('accounts@kclegal.us').includes('B bill 3') && db.prepare("SELECT copy FROM mail_sent WHERE subject='B bill 3'").get().copy === 'none', 'only when the Super Admin switches the shared copy off does the shared mailbox take no firm mail (the Sent record has it)');
  await sa('PUT', '/api/platform/mailhub', { copy_all: true }); await AM.sendMail(f2, { to: 'c3@x.test', subject: 'B bill 4', text: 'x', category: 'accounts' }); await H.flushCopies();
  ok(sentIn('accounts@kclegal.us').includes('B bill 4') && /IST$/.test(db.prepare("SELECT sent_ist s FROM mail_sent WHERE subject='B bill 4'").get().s), 'switched on again: the bill is in the Titan Sent folder and its send date and time (IST) is in the Sent record');
  await AM.sendMail(f1, { to: 'u@x.test', subject: 'Set a new password', text: 'link', system: true, reg: { remarks: 'r' } }); row = lastRow(f1);
  ok(row.category === 'system' && row.copy === 'none' && row.raw == null && !row.ref && row.status === 'sent', 'system mail (password links) is recorded but never filed in a mailbox others read, and takes no number');
  // the Mail screen itself
  const wmWire = []; let wmDown = false; WM.setSmtp(async (c, env, raw) => { if (wmDown) throw new Error('smtp refused'); wmWire.push({ c, env, raw }); });
  r = await a('POST', '/api/wm/send', { to: 'Client <cw@x.test>', cc: 'cc@x.test', bcc: 'hidden@secret.test', subject: 'From the Mail screen', text: 'x' }); row = lastRow(f1);
  ok(r.s === 200 && row.subject === 'From the Mail screen' && row.status === 'sent' && row.sender === 'firm' && row.source === 'mailbox' && row.to_list === 'cw@x.test, cc@x.test' && row.ref === r.j.ref && /^<.+>$/.test(row.message_id), 'a mail written on the Mail screen is in the Sent record (To and Cc)');
  ok(!JSON.stringify(sentRows(f1)).includes('hidden@secret.test'), 'a Bcc address is never written in the Sent record');
  ok(sentIn('info@kclegal.us').includes('From the Mail screen'), 'and its copy is in the Sent folder');
  wmDown = true; r = await a('POST', '/api/wm/send', { to: 'cw@x.test', subject: 'Mail screen fails', text: 'x' }); wmDown = false; row = lastRow(f1);
  ok(r.s >= 400 && row.subject === 'Mail screen fails' && row.status === 'failed' && /smtp refused/.test(row.error), 'a failed send from the Mail screen is recorded as failed');
  AI.setS(f1, 'wm_save_sent', '0'); const before = boxOf('info@kclegal.us').Sent.length; await a('POST', '/api/wm/send', { to: 'cw@x.test', subject: 'Always copied', text: 'x' });
  ok(boxOf('info@kclegal.us').Sent.length === before + 1, 'the Sent copy can no longer be switched off by a setting');

  // =============== 79z: Sent folder copy of the Mail screen goes through the hub (retry, failed note, one more round) ===============
  row = lastRow(f1); ok(row.subject === 'Always copied' && row.copy === 'saved' && row.raw == null, '79z: a Mail screen send is filed at once and its row says saved');
  const infoBox = boxOf('info@kclegal.us'); infoBox.down = true;
  r = await a('POST', '/api/wm/send', { to: 'cw@x.test', bcc: 'hidden2@secret.test', subject: 'Copy must wait', text: 'x' }); row = lastRow(f1);
  ok(r.s === 200 && row.subject === 'Copy must wait' && row.status === 'sent' && row.copy === 'pending' && row.copy_tries === 1 && row.raw && row.raw.length > 0 && Date.parse(row.copy_next) > Date.now(), '79z: the mail went although the mail server took no Sent copy; the copy waits for the next try');
  ok(!sentIn('info@kclegal.us').includes('Copy must wait'), 'nothing is in the Sent folder yet');
  infoBox.down = false; db.prepare('UPDATE mail_sent SET copy_next=NULL WHERE id=?').run(row.id); await Promise.all([H.flushCopies(), H.copyNow(row.id), H.flushCopies()]);
  ok(sentIn('info@kclegal.us').filter((x) => x === 'Copy must wait').length === 1 && db.prepare('SELECT copy, raw, note FROM mail_sent WHERE id=?').get(row.id).copy === 'saved', '79z: the timer files it later, once only even when two runs meet');
  { // a run that read the row before it was filed must not file it a second time
    const stale = { id: row.id, tenant_id: f1, box: 'firm', raw: Buffer.from('Subject: Copy must wait\r\n\r\nx'), copy_tries: 0, note: null }; db.prepare("UPDATE mail_sent SET copy='pending', raw=? WHERE id=?").run(stale.raw, row.id);
    const snap = db.prepare("SELECT id, tenant_id, box, raw, copy_tries, note FROM mail_sent WHERE id=?").get(row.id); await H.copyNow(row.id); db.prepare('UPDATE mail_sent SET raw=? WHERE id=?').run(snap.raw, row.id); await H.flushCopies(); db.prepare('UPDATE mail_sent SET raw=NULL WHERE id=?').run(row.id);
    ok(sentIn('info@kclegal.us').filter((x) => x === 'Copy must wait').length === 2 && db.prepare('SELECT copy FROM mail_sent WHERE id=?').get(row.id).copy === 'saved', 'a row already marked saved is never filed again by a later run'); }
  ok(db.prepare('SELECT raw FROM mail_sent WHERE id=?').get(row.id).raw == null && !JSON.stringify(db.prepare('SELECT id,to_list,subject,note,copy_err,error FROM mail_sent').all()).includes('hidden2@secret.test'), 'the kept mail is cleared once filed and a Bcc address is in no readable column');
  // six tries, then the Sent record carries the note; the mail is kept for one more round
  infoBox.down = true; boxOf('office@b.test').down = true; await AM.sendMail(f2, { to: 'c9@x.test', subject: 'B copy never', text: 'x' }); const nv = lastRow(f2);
  for (let i = 0; i < 7; i++) { db.prepare('UPDATE mail_sent SET copy_next=NULL WHERE id=?').run(nv.id); await H.flushCopies(); }
  row = db.prepare('SELECT * FROM mail_sent WHERE id=?').get(nv.id);
  ok(row.status === 'sent' && row.copy === 'failed' && row.copy_tries === 6 && /connection refused/.test(row.copy_err) && row.note && row.note.includes(H.COPY_NOTE) && row.raw && row.raw.length > 0, '79z: after 6 tries the row is marked, with a note in the Sent record: ' + row.note);
  r = await sa('GET', '/api/platform/mailhub'); ok(r.j.failed_copies === 1, 'the Super Admin screen counts it');
  r = await sa('GET', '/api/platform/mailhub/sent?q=' + encodeURIComponent('B copy never')); ok(r.j.rows[0].copy === 'failed' && /connection refused/.test(r.j.rows[0].copy_err) && r.j.rows[0].copy_kept === 1 && r.j.rows[0].raw === undefined, 'the Super Admin Sent record shows the failed copy and its reason, never the mail itself');
  r = await b('GET', '/api/mailhub/sent?q=' + encodeURIComponent('B copy never')); ok(r.s === 200 && r.j.rows[0].note.includes(H.COPY_NOTE) && r.j.rows[0].copy_err === undefined && r.j.rows[0].copy === undefined, 'the firm sees the note in its own Sent record, not the mail server reason');
  ok((await b('POST', '/api/platform/mailhub/copies/retry', {})).s === 403 && [401, 403].includes((await anon('POST', '/api/platform/mailhub/copies/retry', {})).s), 'only the Super Admin can start one more round');
  infoBox.down = false; boxOf('office@b.test').down = false; r = await sa('POST', '/api/platform/mailhub/copies/retry', {}); await H.flushCopies(); row = db.prepare('SELECT * FROM mail_sent WHERE id=?').get(nv.id);
  ok(r.s === 200 && r.j.rows === 1 && row.copy === 'saved' && row.raw == null && !String(row.note || '').includes(H.COPY_NOTE) && sentIn(nv.from_addr).filter((x) => x === 'B copy never').length === 1, '79z: one more round files it, and the note goes');
  // kept mail of a failed copy is dropped after 7 days; the row and note stay
  db.prepare("INSERT INTO mail_sent(tenant_id,sent_at,sent_ist,sender,box,subject,status,copy,raw,note) VALUES (?,?,?,?,?,?,?,?,?,?)").run(f2, new Date(Date.now() - 8 * 86400000).toISOString(), 'x IST', 'default', 'def', 'B old failed copy', 'sent', 'failed', Buffer.from('old'), H.COPY_NOTE);
  const dropped = H.dropOldCopies(), oldRow = db.prepare("SELECT * FROM mail_sent WHERE subject='B old failed copy'").get();
  ok(dropped === 1 && oldRow.raw == null && oldRow.copy === 'failed' && oldRow.note === H.COPY_NOTE && (await sa('POST', '/api/platform/mailhub/copies/retry', {})).j.rows === 0, '79z: after 7 days the kept mail is dropped; nothing is left to retry');
  // accounts mail: when no Titan accounts sender exists but the default sender is itself a Titan mailbox, bills go through it (Titan only) with their Sent copy
  { const keepU = AI.getS(0, 'acct_mail_user'), keepH = AI.getS(0, 'mail_smtp_host');
    AI.setS(0, 'acct_mail_user', ''); let pk = H.pick(f2, 'accounts');
    ok(pk && pk.kind !== 'accounts' && /Titan accounts sender is not set up/.test(pk.note || ''), 'no Titan sender anywhere: the usual sender, and the Sent record says so');
    AI.setS(0, 'mail_smtp_host', 'smtp.titan.email'); pk = H.pick(f2, 'accounts');
    ok(pk && pk.kind === 'accounts' && pk.box === 'def' && pk.conf.smtp.user === 'info@kclegal.us' && !pk.note, '79z: a default sender on Titan carries accounts mail as Titan mail');
    const n0 = sentIn('info@kclegal.us').length; await AM.sendMail(f2, { to: 'c7@x.test', subject: 'B bill by default Titan', text: 'x', category: 'accounts' }); await H.flushCopies();
    ok(lastRow(f2).sender === 'accounts' && lastRow(f2).copy === 'saved' && sentIn('info@kclegal.us').length === n0 + 1, 'and the bill has its copy in that Titan Sent folder');
    AI.setS(0, 'acct_mail_user', keepU); AI.setS(0, 'mail_smtp_host', keepH); }
  ok(JSON.parse(rd('test/routes.lock.json')).includes('POST /api/platform/mailhub/copies/retry'), 'the new route is in the route lock');

  // =============== (d) inbox fetch, per firm, on a timer ===============
  putMail('info@kclegal.us', 'Alpha Client <alpha@a.test>', 'A inbox one'); putMail('info@kclegal.us', 'alpha2@a.test', 'A inbox two');
  putMail('office@b.test', 'Beta Client <beta@b-client.test>', 'B inbox one'); putMail('office@b.test', 'beta2@b-client.test', 'B inbox two'); putMail('office@b.test', 'beta3@b-client.test', 'B inbox three');
  await H.tick();
  const inb = (t) => db.prepare('SELECT subject FROM mail_inbox WHERE tenant_id=? ORDER BY uid').all(t).map((x) => x.subject);
  ok(inb(f1).join('|') === 'A inbox one|A inbox two' && inb(f2).join('|') === 'B inbox one|B inbox two|B inbox three', 'one timer round reads each firm mailbox into the portal, each under its own firm');
  ok(AI.getS(f2, 'mh_in_uid') !== '' && AI.getS(f2, 'mh_in_uv') === '7' && Date.parse(AI.getS(f2, 'mh_in_next')) > Date.now() && AI.getS(f2, 'mh_in_fail') === '0', 'the position and the next time are kept in the database (a restart carries on from there)');
  putMail('office@b.test', 'beta4@b-client.test', 'B inbox four'); await H.tick(); ok(inb(f2).length === 3, 'before the next time is due nothing is read');
  r = await H.pollFirm(f2, true); ok(r.fetched === 1 && inb(f2).length === 4 && inb(f2)[3] === 'B inbox four', 'when due, only the new mail is added (no row twice)');
  boxOf('office@b.test').down = true; r = await H.pollFirm(f2, true); const n1 = Date.parse(AI.getS(f2, 'mh_in_next'));
  ok(r.failed && r.tries === 1 && AI.getS(f2, 'mh_in_fail') === '1' && /connection refused/.test(AI.getS(f2, 'mh_in_err')), 'a mailbox that cannot be read is noted');
  r = await H.pollFirm(f2, false); ok(r.waiting === true, 'and is not hammered: it waits');
  r = await H.pollFirm(f2, true); const n2 = Date.parse(AI.getS(f2, 'mh_in_next')); ok(r.tries === 2 && r.wait_min === 20 && n2 > n1, 'the wait grows with every failure: ' + r.wait_min + ' min');
  ok((await H.pollFirm(f1, true)).fetched === 0 && inb(f1).length === 2, 'one firm mailbox being down does not stop another firm');
  boxOf('office@b.test').down = false; putMail('office@b.test', 'beta5@b-client.test', 'B inbox five'); AI.setS(f2, 'mh_in_next', new Date(Date.now() - 1000).toISOString()); await H.tick();
  ok(inb(f2).length === 5 && AI.getS(f2, 'mh_in_fail') === '0' && AI.getS(f2, 'mh_in_err') === '', 'when the mailbox is back the timer catches up by itself and the wait is cleared');
  boxOf('office@b.test').uidv = 8; putMail('office@b.test', 'beta6@b-client.test', 'B inbox six'); r = await H.pollFirm(f2, true);
  ok(!r.failed && AI.getS(f2, 'mh_in_uv') === '8' && db.prepare("SELECT count(*) n FROM mail_inbox WHERE tenant_id=? AND uidv='8'").get(f2).n === 6 && inb(f2).length === 6, 'a renumbered mailbox is read again from its newest mail');
  ok(/require\('\.\/lib\/mailhub'\)\.startWorker\(\)/.test(rd('server.js')) && /setInterval\(\(\) => \{ tick\(\); \}, 60000\)/.test(rd('lib/mailhub.js')), 'the timer is started with the portal process');

  // =============== (e) firms never see one another ===============
  const sub = (x) => (x.j.rows || []).map((y) => y.subject);
  const sA = await a('GET', '/api/mailhub/sent'), sB = await b('GET', '/api/mailhub/sent');
  ok(sA.s === 200 && sub(sA).length === sentRows(f1).length && sub(sA).every((x) => !/^B /.test(x)) && !/b\.test|secondchambers/.test(sA.tx), 'firm A Sent record lists only firm A mail');
  ok(sB.s === 200 && sub(sB).length === sentRows(f2).length && sub(sB).every((x) => /^B /.test(x)) && !/A general|A bill|Mail screen|a1@x\.test/.test(sB.tx), 'firm B Sent record lists only firm B mail');
  ok(sub(await b('GET', '/api/mailhub/sent?firm=' + f1 + '&tenant_id=' + f1)).every((x) => /^B /.test(x)), 'asking for another firm by number changes nothing');
  ok(sub(await b('GET', '/api/mailhub/sent?cat=accounts')).every((x) => /bill/.test(x)) && sub(await a('GET', '/api/mailhub/sent?status=failed')).join('|') === 'Mail screen fails|A fails' && sub(await a('GET', '/api/mailhub/sent?q=a2@x.test')).join() === 'A bill 1', 'the record can be narrowed by type, result and addressee');
  ok((await a('GET', '/api/platform/mailhub/sent')).s === 403 && (await b('GET', '/api/platform/mailhub/sent')).s === 403, 'the all-firms record is closed to firms');
  r = await sa('GET', '/api/platform/mailhub/sent'); ok(r.s === 200 && r.j.rows.some((x) => x.firm === 'Second Chambers') && r.j.rows.some((x) => x.tenant_id === f1), 'the Super Admin sees the record of all firms, with the firm name');
  r = await sa('GET', '/api/platform/mailhub/sent?firm=' + f2); ok(r.j.rows.length === sentRows(f2).length && r.j.rows.every((x) => x.tenant_id === f2), 'and of one firm');
  const iA = await a('GET', '/api/mailhub/inbox'), iB = await b('GET', '/api/mailhub/inbox');
  ok(iA.s === 200 && iA.j.rows.length === 2 && !/B inbox|b-client/.test(iA.tx) && iB.s === 200 && iB.j.rows.length === 6 && !/A inbox|alpha/.test(iB.tx), 'each firm inbox list holds only its own mail');
  const lA = await a('GET', '/api/wm/list?folder=INBOX'), lB = await b('GET', '/api/wm/list?folder=INBOX');
  ok(lA.s === 200 && lA.j.total === 2 && !/B inbox/.test(lA.tx) && lB.s === 200 && lB.j.total === 6 && !/A inbox/.test(lB.tx), 'the Mail screen of each firm opens only its own mailbox');
  const lS = await b('GET', '/api/wm/list?folder=Sent'); ok(lS.s === 200 && !/A general|From the Mail screen/.test(lS.tx), 'and only its own Sent folder');
  const stA = await a('GET', '/api/mailhub/status'), stB = await b('GET', '/api/mailhub/status');
  ok(stA.j.on && stA.j.address === 'info@kclegal.us' && stA.j.sender.own && stA.j.accounts.from === 'accounts@kclegal.us' && stB.j.address === 'office@b.test' && stB.j.sender.from === 'office@b.test' && stB.j.sent_n === sentRows(f2).length, 'the firm settings show the firm its own mailbox status');
  ok(!/office@b\.test/.test(stA.tx) && !/smtp\.|imap\.|pass/i.test(stA.tx + stB.tx), 'never another firm address, a server name or a password');
  ok(H.sentList(f2, {}).every((x) => x.tenant_id === f2) && H.inboxList(f1).length === 2, 'the engine lists are tied to one firm');

  // =============== (f) the Super Admin switch per firm ===============
  ok(SA.MODULES.some((m) => m[0] === 'mailbox') && Object.values(SA.PLANS).every((pl) => !pl.off.includes('mailbox')), 'the switch is in the plan modules list; no plan preset turns it off');
  ok(!(await b('GET', '/api/modules')).j.off.includes('mailbox') && (await b('GET', '/api/features')).j.webmail === true && (await b('GET', '/api/wm/status')).s === 200, 'default: on');
  ok((await b('PUT', `/api/platform/firms/${f2}/mailbox`, { on: false })).s === 403 && (await a('PUT', `/api/platform/firms/${f2}/mailbox`, { on: false })).s === 403 && [401, 403].includes((await anon('PUT', `/api/platform/firms/${f2}/mailbox`, { on: false })).s), 'only the Super Admin can switch');
  ok((await sa('PUT', '/api/platform/firms/999999/mailbox', { on: false })).s === 404, 'an unknown firm is refused');
  r = await sa('PUT', `/api/platform/firms/${f2}/mailbox`, { on: false }); ok(r.s === 200 && r.j.firm.on === false && r.j.firm.address === 'office@b.test', 'Super Admin switches firm B mailbox off (the address stays on record)');
  ok(AI.getS(f2, 'sa_off').split(',').includes('mailbox') && /mailbox/.test(db.prepare("SELECT detail FROM audit_log WHERE action='firm_modules_changed' ORDER BY id DESC").get().detail), 'it is the same store as the plan module ticks, and the change is in the activity log');
  ok((await b('GET', '/api/modules')).j.off.includes('mailbox') && (await b('GET', '/api/features')).j.webmail === false, 'firm B menu hides Mail');
  ok((await b('GET', '/api/wm/status')).s === 403 && (await b('GET', '/api/wm/list?folder=INBOX')).s === 403 && (await b('POST', '/api/wm/send', { to: 'x@x.test', subject: 'no', text: 'x' })).s === 403 && (await b('GET', '/api/mailhub/inbox')).s === 403, 'firm B Mail screen and inbox list are closed');
  await AM.sendMail(f2, { to: 'c9@x.test', subject: 'B general off', text: 'x' }); ok(last().c.smtp.user === 'info@kclegal.us' && lastRow(f2).sender === 'default', 'firm B mail now goes from the default sender');
  await AM.sendMail(f2, { to: 'c9@x.test', subject: 'B bill off', text: 'x', category: 'accounts' }); ok(last().c.smtp.user === 'accounts@kclegal.us', 'and its bills from the portal Titan accounts sender');
  putMail('office@b.test', 'beta7@b-client.test', 'B inbox while off'); r = await H.pollFirm(f2, true); ok(r.skipped && !inb(f2).includes('B inbox while off'), 'its mailbox is not read while off');
  stA.j2 = (await b('GET', '/api/mailhub/status')).j; ok(stA.j2.on === false && stA.j2.address === '' && stA.j2.sender.from === 'info@kclegal.us' && (await b('GET', '/api/mailhub/sent')).s === 200, 'the firm still sees its status and its Sent record');
  ok((await a('GET', '/api/wm/status')).s === 200 && (await a('GET', '/api/features')).j.webmail === true && H.pick(f1, 'general').kind === 'firm', 'firm A is not affected');
  r = await sa('GET', '/api/platform/mailhub'); const fb = r.j.firms.find((x) => x.id === f2);
  ok(fb.on === false && fb.address === 'office@b.test' && fb.sender.kind === 'default' && r.j.firms.find((x) => x.id === f1).on === true, 'Super Admin sees each firm address, switch and sender');
  r = await sa('PUT', `/api/platform/firms/${f2}/plan`, { off: [] }); ok(r.s === 200 && H.firmOn(f2) && (await b('GET', '/api/wm/status')).s === 200, 'the plan module tick switches it on again');
  await sa('PUT', `/api/platform/firms/${f2}/mailbox`, { on: false }); r = await sa('PUT', `/api/platform/firms/${f2}/mailbox`, { on: true });
  ok(r.j.firm.on && AI.getS(f2, 'mh_in_next') === '' && (await H.pollFirm(f2, false)).fetched === 1 && H.pick(f2, 'general').conf.smtp.user === 'office@b.test', 'switched on from the mailbox screen: read at once, own sender again');

  // =============== (g) no AI, no password in a log ===============
  const hub = rd('lib/mailhub.js') + rd('routes/mailhub.js');
  ok(!/AI\.call\(|aiproviders|anthropic|openai|gemini|(^|[^.\w])fetch\(/im.test(hub), 'the mail hub calls no AI and no outside web service');
  const blob = JSON.stringify(db.prepare('SELECT * FROM audit_log').all()) + JSON.stringify(db.prepare('SELECT id,tenant_id,message_id,from_addr,to_list,subject,error,note,copy_err,source FROM mail_sent').all()) + JSON.stringify(db.prepare('SELECT * FROM firm_settings').all());
  ok(Object.values(PW).every((x) => !blob.includes(x)), 'no mailbox password is in the activity log, the Sent record or the settings table in readable form');
  ok(AI.secret(0, 'mail_smtp_pass') === PW.def && AI.secret(0, 'acct_mail_pass') === PW.acct && /^enc|^v\d|:/.test(AI.getS(0, 'mail_smtp_pass')) && AI.getS(0, 'mail_smtp_pass') !== PW.def, 'passwords are stored encrypted, the same way as the other portal secrets');
  ok(!/sk-|password\s*[:=]\s*['"][^'"]+['"]/i.test(hub), 'nothing secret is written in the code');

  console.log(`mailbox (79w, 79z): ${pass} passed, ${fail} failed`);
  srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
