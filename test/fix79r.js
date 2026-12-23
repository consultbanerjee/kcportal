'use strict';
/* Release 79r: seven fixes from the second code review, each proved here.
   (a) Send-document address cannot step outside the listed download addresses     (b) Bcc is kept for the writer and the administrator only
   (c) outward e-mail takes the next Outward number from the register's own numbering   (d) blocked senders are matched exactly
   (e) a delivered mail is never sent twice (sent marker)     (f) a WhatsApp job stuck in 'running' is put back in the queue or closed, with a note
   (g) Judgment "Ask" answers only with an engine token and a good probe in the last 10 minutes
   Uses a throw-away database, a fake judgment engine on 127.0.0.1, and stand-ins for the mail servers.   Run: node test/fix79r.js */
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-79r-'));
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const root = path.join(__dirname, '..'), rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// ---- fake judgment engine ----
const BODY = (t) => `JUDGMENT\n1. The appellant was arrested.\n2. ${t} This has been the consistent view of this Court on the question of personal liberty of an accused person.\n3. The court considered the conditions for bail under section 437 including reasonable grounds, flight risk and tampering with evidence, and the nature and gravity of the accusation against the accused.\n4. Appeal disposed of.`;
const DOCS = { 11: { id: 11, header: { court: 'SC', court_name: 'Supreme Court of India', title: 'Ram v. State', decision_date: '2021-01-01' }, status: '', body: BODY('It is well settled that bail is the rule and the conditions under section 437 must be satisfied before bail is refused.') } };
const E = { up: true, probes: 0, searches: 0 };
const eng = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); res.setHeader('content-type', 'application/json');
  if (req.headers['x-api-key'] !== 'tok-79r') { res.statusCode = 401; return res.end('{}'); }
  if (!E.up) { res.statusCode = 500; return res.end('{}'); }
  if (u.pathname === '/v1/search') { if (u.searchParams.get('q') === 'court' && u.searchParams.get('limit') === '1') E.probes++; else E.searches++; return res.end(JSON.stringify({ results: [{ id: 11, court: 'SC' }] })); }
  const m = u.pathname.match(/^\/v1\/doc\/(\d+)$/); if (m && DOCS[m[1]]) return res.end(JSON.stringify(DOCS[m[1]]));
  res.statusCode = 404; res.end('{}');
});

// ---- stand-in for the firm mailbox (IMAP): folders, append, search (a "contains" search, as real mail servers do), fetch, move ----
function fakeImap() {
  const box = { INBOX: [], Sent: [], Drafts: [], Spam: [] }; let uid = 100, cur = 'INBOX';
  const env = (raw) => { const h = String(raw).split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, ' '), g = (k) => ((new RegExp('^' + k + ':[ \\t]*(.*)$', 'im').exec(h) || [])[1] || '').trim();
    const f = g('from'), m = /<([^>]+)>/.exec(f); return { fromText: f, from: [{ name: m ? f.replace(/<[^>]+>/, '').replace(/"/g, '').trim() : '', address: m ? m[1] : f }], messageId: g('message-id'), subject: g('subject') }; };
  const cl = { usable: true, mailbox: { exists: 0 }, box,
    list: async () => [{ path: 'INBOX', name: 'INBOX', flags: new Set() }, { path: 'Sent', name: 'Sent', specialUse: '\\Sent', flags: new Set() }, { path: 'Drafts', name: 'Drafts', specialUse: '\\Drafts', flags: new Set() }, { path: 'Spam', name: 'Spam', specialUse: '\\Junk', flags: new Set() }],
    getMailboxLock: async (p) => { cur = p; cl.mailbox = { path: p, exists: (box[p] || []).length }; return { release() {} }; },
    append: async (p, raw, flags) => { const u = ++uid; (box[p] = box[p] || []).push({ uid: u, raw: Buffer.from(raw), flags: new Set(flags || []) }); return { uid: u }; },
    fetchOne: async (u) => { const m = (box[cur] || []).find((x) => x.uid === +u); return m ? { uid: m.uid, source: m.raw, flags: m.flags } : null; },
    search: async (q) => (box[cur] || []).filter((m) => !q.from || env(m.raw).fromText.toLowerCase().includes(String(q.from).toLowerCase())).map((m) => m.uid),
    fetch: (range) => (async function* () { const want = String(range).split(',').map(Number); for (const m of (box[cur] || []).filter((x) => want.includes(x.uid))) yield { uid: m.uid, envelope: env(m.raw), flags: m.flags }; })(),
    messageMove: async (range, dest) => { const want = String(range).split(',').map(Number), keep = []; for (const m of box[cur]) (want.includes(m.uid) ? (box[dest] = box[dest] || []) : keep).push(m); box[cur] = keep; },
    messageDelete: async () => {}, messageFlagsAdd: async () => {}, messageFlagsRemove: async () => {}, mailboxCreate: async () => {}, noop: async () => {}, logout: async () => {}, close() {} };
  return cl;
}
const mailFrom = (from, id) => Buffer.from(`From: ${from}\r\nTo: office@firm.test\r\nSubject: S${id}\r\nMessage-ID: <in${id}@x.test>\r\nDate: Wed, 23 Dec 2026 10:00:00 +0000\r\n\r\nbody ${id}\r\n`);

(async () => {
  await new Promise((r) => eng.listen(0, '127.0.0.1', r));
  process.env.KC_ENGINE_URL = 'http://127.0.0.1:' + eng.address().port; process.env.KC_ENGINE_TOKEN = 'tok-79r';
  const app = require('../server'); const { db, DATA_DIR } = require('../db'); const AI = require('../aicore');
  const SD = require('../routes/senddoc'), WM = require('../routes/webmail'), AM = require('../routes/aimail'), WH = require('../routes/wahub'), REG = require('../routes/register'), JS = require('../routes/judgsearch');
  AI.setTransport(async () => ({ content: [{ type: 'text', text: 'x' }], usage: { input_tokens: 1, output_tokens: 1 } }));
  const srv = app.listen(0), port = srv.address().port, base = 'http://127.0.0.1:' + port; process.env.PORT = String(port);
  const realFetch = globalThis.fetch, inner = []; globalThis.fetch = (u, o) => { if (String(u).startsWith('http://127.0.0.1:' + port + '/')) inner.push(String(u)); return realFetch(u, o); };
  const errLog = console.error; console.error = () => {};
  function client() { let cookie = ''; return async (method, url, body) => { const h = { 'X-Requested-With': 'kcportal', cookie }; let b; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
    const r = await realFetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const tx = await r.text(); let j = null; try { j = JSON.parse(tx); } catch (e) { /* text */ } return { s: r.status, j, tx }; }; }
  const signup = async (c, email, pw) => { const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };
  const ad = client(), a1 = client(), st = client(), sa = client();
  await signup(ad, 'kclegal.in@gmail.com', 'StrongPass123'); await signup(sa, 'consultbanerjee@gmail.com', 'StrongPass123');
  for (const [c, e, r] of [[a1, 'a1@example.com', 'advocate'], [st, 'st@example.com', 'staff']]) { await ad('POST', '/api/users', { name: r, email: e, role: r }); await signup(c, e, 'StrongPass123'); }
  const t = db.prepare("SELECT id FROM tenants WHERE kind='firm'").get().id;
  const uidOf = (e) => db.prepare('SELECT id FROM users WHERE email=?').get(e).id;
  const everywhere = (needle, except) => { const hit = []; for (const tb of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) { if (except.includes(tb.name)) continue; let rows = []; try { rows = db.prepare('SELECT * FROM "' + tb.name + '"').all(); } catch (e) { continue; } if (rows.some((r) => Object.values(r).some((v) => (Buffer.isBuffer(v) || v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : String(v)).includes(needle)))) hit.push(tb.name); } return hit; };

  // =====================================================================================================================
  // (a) send-document: the address cannot step outside the listed download addresses
  // =====================================================================================================================
  const BAD = ['/api/ai/draft/../../platform/overview', '/api/ai/draft/..', '/api/ai/drafts/../../users', '/api/ai/draft/./x', '/api/ai/draft/%2e%2e/%2e%2e/users', '/api/ai/draft/%2E%2E/users', '/api/ai/draft/.%2e/users', '/api/ai/draft/%252e%252e/users',
    '/api/ai/draft/..%2fusers', '/api/ai/draft/x%2f..%2fy', '/api/ai/draft/..%5cusers', '/api/ai/draft\\..\\users', '/api/ai/draft/%00', '//evil.example/api/letters/1/download/pdf', 'http://evil.example/api/letters/1/download/pdf', 'https://evil.example/api/ai/draft',
    '/\\evil.example/api/ai/draft', 'api/letters/1/download/pdf', '/api/letters/1/download/pdf/../../../users', '/api/accounts/report?type=..', '/api/ai/draft@evil.example/x', '/api/ai/draft/x#/../y', '/api/ai/draft/ x', '/api/ai/draft/\tx', '/api/users', '/etc/passwd', '/api/ai/draft/' + 'a'.repeat(500), '', null, undefined, 42, { path: 'x' }, ['/api/ai/drafts']];
  ok(BAD.every((p) => SD.safePath(p) === null), 'every stepping-out, absolute, encoded or unlisted address is refused: ' + JSON.stringify(BAD.filter((p) => SD.safePath(p) !== null)));
  const GOOD = ['/api/matters/12/history/pdf', '/api/matters/3/ecourt/record/docx', '/api/letters/7/download/pdf', '/api/accounts/report?type=pl&from=2026-04-01&to=2026-12-23&fmt=pdf', '/api/ai/drafts/5/file/0', '/api/invoices/9/pdf', '/api/payments/4/receipt.pdf'];
  ok(GOOD.every((p) => SD.safePath(p) === p), 'the listed download addresses still pass unchanged: ' + JSON.stringify(GOOD.filter((p) => SD.safePath(p) !== p)));
  inner.length = 0; let allRefused = true;
  for (const p of BAD.filter((x) => typeof x === 'string' && x)) { const r = await ad('POST', '/api/send/doc', { path: p, channel: 'email', to: 'c@x.test' }); if (r.s !== 400 || !/cannot be sent/.test((r.j || {}).error || '')) { allRefused = false; console.log('   not refused:', p, r.s); } }
  ok(allRefused, 'the route answers 400 for each of them');
  ok(inner.length === 0, 'and the server asks itself for nothing at all for a refused address: ' + inner.join(' '));
  let r = await ad('POST', '/api/send/doc', { path: '/api/ai/drafts', channel: 'none' });
  ok(inner.length === 1 && inner[0] === base + '/api/ai/drafts' && !/cannot be sent/.test((r.j || {}).error || ''), 'a listed address goes through to the same address, letter for letter (' + r.s + ')');
  // the shared-file link reads only from the shares folder
  const tok1 = 'a'.repeat(36), tok2 = 'b'.repeat(36), tok3 = 'c'.repeat(36), shares = path.join(DATA_DIR, 'shares');
  fs.writeFileSync(path.join(shares, tok1), 'inside'); fs.writeFileSync(path.join(DATA_DIR, 'secret.txt'), 'outside');
  const sh = db.prepare("INSERT INTO file_shares(token,tenant_id,name,mime,path,expires_at) VALUES (?,?,?,?,?,datetime('now','+1 day'))");
  sh.run(tok1, t, 'a.txt', 'text/plain', path.join(shares, tok1)); sh.run(tok2, t, 'b.txt', 'text/plain', path.join(DATA_DIR, 'secret.txt')); sh.run(tok3, t, 'c.txt', 'text/plain', path.join(shares, '..', 'secret.txt'));
  const anon = client();
  ok((await anon('GET', '/api/public/file/' + tok1)).tx === 'inside', 'a shared file inside the shares folder is served');
  ok((await anon('GET', '/api/public/file/' + tok2)).s === 404 && (await anon('GET', '/api/public/file/' + tok3)).s === 404, 'a stored path outside the shares folder (plain or with ..) is never served');
  ok(SD.inDir(path.join(shares, tok1), tok1) && !SD.inDir(path.join(shares, tok1), tok2) && !SD.inDir('/etc/passwd', tok1) && !SD.inDir(path.join(shares, tok1, '..', '..', 'secret.txt'), tok1), 'folder check: own token name only');

  // =====================================================================================================================
  // (b) Bcc: delivered to, kept for the writer and the administrator, shown to nobody else, never in the register
  // =====================================================================================================================
  AI.setS(t, 'mail_imap_host', 'imap.test'); AI.setS(t, 'mail_imap_user', 'office@firm.test'); AI.setSecret(t, 'mail_imap_pass', 'pw');
  AI.setS(t, 'mail_smtp_host', 'smtp.test'); AI.setS(t, 'mail_smtp_user', 'office@firm.test'); AI.setSecret(t, 'mail_smtp_pass', 'pw');
  const imap = fakeImap(); WM.setImap(async () => imap);
  const wire = []; let smtpHook = null; WM.setSmtp(async (c, env, raw) => { if (smtpHook) await smtpHook(env, raw); wire.push({ env, raw: Buffer.from(raw).toString('latin1') }); });
  const HID = 'secret.person@hidden.test';
  r = await a1('POST', '/api/wm/send', { to: 'Client <client@x.test>', cc: 'copy@x.test', bcc: 'Quiet One <' + HID + '>', subject: 'Notice of hearing', text: 'Please see.' });
  ok(r.s === 200 && r.j.ok && /\/OUT\//.test(r.j.ref || ''), 'mail with a Bcc is sent and takes an Outward number: ' + JSON.stringify(r.j));
  ok(wire.length === 1 && wire[0].env.to.join() === 'client@x.test,copy@x.test,' + HID, 'the mail server is told to deliver to To, Cc and Bcc');
  ok(!wire[0].raw.includes(HID) && !/^bcc:/im.test(wire[0].raw), 'the mail that goes out carries no Bcc line and no Bcc address');
  const reg1 = db.prepare("SELECT * FROM register WHERE tenant_id=? AND kind='out' ORDER BY id DESC").get(t);
  ok(reg1.no === r.j.ref && reg1.party === 'client@x.test, copy@x.test', 'the register entry names To and Cc only: ' + reg1.party);
  ok(everywhere(HID, ['wm_bcc']).length === 0, 'the Bcc address is stored in one place only (kept for its writer): also in ' + everywhere(HID, ['wm_bcc']).join(','));
  ok(/\+1 Bcc/.test(db.prepare("SELECT detail FROM audit_log WHERE action='mail_send' ORDER BY id DESC").get().detail), 'the activity line says only that there was one Bcc');
  const sentUid = imap.box.Sent[0].uid, MSG = '/api/wm/msg?folder=Sent&uid=' + sentUid;
  const mA = await a1('GET', MSG), mS = await st('GET', MSG), mD = await ad('GET', MSG);
  ok(mA.s === 200 && mA.j.bcc.length === 1 && mA.j.bcc[0].address === HID, 'the writer sees the Bcc on the sent mail');
  ok(mD.s === 200 && mD.j.bcc.length === 1 && mD.j.bcc[0].address === HID, 'the firm administrator sees it');
  ok(mS.s === 200 && Array.isArray(mS.j.bcc) && mS.j.bcc.length === 0 && !mS.tx.includes(HID), 'another member of staff does not: ' + JSON.stringify(mS.j && mS.j.bcc));
  ok(((await st('GET', '/api/wm/contacts?q=hidden')).j || []).length === 0 && ((await st('GET', '/api/wm/contacts?q=client')).j || []).length === 1, 'a Bcc address is not offered to others in the address suggestions; To still is');
  // a mail filed with a Bcc line by another mail program: administrator only
  imap.box.Sent.push({ uid: 900, raw: Buffer.from('From: office@firm.test\r\nTo: a@x.test\r\nBcc: other@hidden.test\r\nSubject: Old\r\nMessage-ID: <old1@firm.test>\r\n\r\nx\r\n'), flags: new Set() });
  ok((await ad('GET', '/api/wm/msg?folder=Sent&uid=900')).j.bcc.length === 1 && (await a1('GET', '/api/wm/msg?folder=Sent&uid=900')).j.bcc.length === 0, 'a Bcc line on a mail nobody here is recorded as writing: administrator only');
  // scheduled mail
  r = await a1('POST', '/api/wm/send', { to: 'client@x.test', bcc: HID, subject: 'Later', text: 'x', send_at: new Date(Date.now() + 3600000).toISOString() });
  ok(r.s === 200 && r.j.scheduled && wire.length === 1, 'a mail with a Bcc is scheduled');
  const schId = r.j.id, SC = '/api/wm/scheduled', pick = (x) => (x.j || []).find((y) => y.id === schId && y.kind === 'mail');
  const cA = pick(await a1('GET', SC)), cS = pick(await st('GET', SC)), cD = pick(await ad('GET', SC));
  ok(cA.to === 'client@x.test' && cA.bcc === HID && cD.bcc === HID, 'Scheduled list: the writer and the administrator see the Bcc, kept apart from To');
  ok(cS.to === 'client@x.test' && cS.bcc === undefined && !(await st('GET', SC)).tx.includes(HID), 'Scheduled list: another member of staff sees To only');
  // a row queued by the earlier release (no split stored): To and Cc are read from the mail itself
  const legacy = db.prepare('INSERT INTO wm_outbox(tenant_id,to_list,subject,raw,send_at,created_by) VALUES (?,?,?,?,?,?)').run(t, JSON.stringify({ from: 'office@firm.test', to: ['old@x.test', 'oldcc@x.test', HID] }), 'Legacy', Buffer.from('From: office@firm.test\r\nTo: Old <old@x.test>\r\nCc: oldcc@x.test\r\nSubject: Legacy\r\nMessage-ID: <leg@firm.test>\r\n\r\nx\r\n'), new Date(Date.now() + 3600000).toISOString(), uidOf('a1@example.com')).lastInsertRowid;
  const lS = ((await st('GET', SC)).j || []).find((y) => y.id === legacy), lA = ((await a1('GET', SC)).j || []).find((y) => y.id === legacy);
  ok(lS.to === 'old@x.test, oldcc@x.test' && lS.bcc === undefined && lA.bcc === HID, 'a mail queued before this release is split the same way: ' + JSON.stringify(lS));
  db.prepare('UPDATE wm_outbox SET send_at=? WHERE id IN (?,?)').run(new Date(Date.now() - 1000).toISOString(), schId, legacy);
  await WM.sendDue();
  ok(wire.length === 3 && wire.slice(1).every((w) => w.env.to.includes(HID) && !w.raw.includes(HID)), 'when they go out, the Bcc is delivered to and still not written in the mail');
  const regs = db.prepare("SELECT party FROM register WHERE tenant_id=? AND kind='out' ORDER BY id DESC LIMIT 2").all(t).map((x) => x.party).sort();
  ok(regs.join('|') === 'client@x.test|old@x.test, oldcc@x.test', 'their register entries name To and Cc only: ' + regs.join('|'));
  ok(everywhere(HID, ['wm_bcc', 'wm_outbox']).length === 0, 'after all of that the Bcc address is in no register, activity or address table: ' + everywhere(HID, ['wm_bcc', 'wm_outbox']).join(','));
  // a draft keeps its Bcc for its writer only
  r = await a1('POST', '/api/wm/draft', { to: 'client@x.test', bcc: HID, subject: 'Draft', text: 'x' });
  const dU = '/api/wm/msg?folder=Drafts&uid=' + r.j.uid;
  ok(r.s === 200 && (await a1('GET', dU)).j.bcc.length === 1 && (await st('GET', dU)).j.bcc.length === 0, 'a draft gives its Bcc back to its writer only');
  const withB = Buffer.from('From: a@b.c\r\nTo: x@y.z\r\nBcc: h1@y.z,\r\n h2@y.z\r\nSubject: s\r\n\r\nBcc: this line is part of the text\r\n'), cut = WM.stripBcc(withB).toString();
  ok(!/h1@y\.z|h2@y\.z/.test(cut) && /^Subject: s\r\n\r\nBcc: this line is part of the text/m.test(cut) && WM.stripBcc(Buffer.from('From: a\r\n\r\nx')).toString() === 'From: a\r\n\r\nx', 'a Bcc line (even a folded one) is cut from what goes to the mail server; the text is untouched');

  // =====================================================================================================================
  // (c) outward e-mail takes the next Outward number, from the register's own numbering
  // =====================================================================================================================
  const mails = []; let mailFail = false;
  AM.setMailer({ send: async (c, m) => { if (mailFail) throw new Error('smtp down'); mails.push(m); }, fetch: async () => ({ messages: [], maxUid: 0, more: false, uidValidity: '1' }), verify: async () => ({}) });
  const nextOut = async () => (await ad('GET', '/api/register/format')).j.out.example;
  const outCount = () => db.prepare("SELECT count(*) n FROM register WHERE tenant_id=? AND kind='out'").get(t).n;
  let expect = await nextOut(), n0 = outCount();
  let s1 = await AM.sendMail(t, { to: 'c1@x.test', subject: 'Memo', text: 'x', reg: { remarks: 'Auto-entered from a test letter', created_by: uidOf('a1@example.com') } });
  let row1 = db.prepare("SELECT * FROM register WHERE tenant_id=? AND kind='out' ORDER BY id DESC").get(t);
  ok(s1.ref === expect && row1.no === expect && row1.party === 'c1@x.test' && row1.subject === 'Memo' && row1.mode === 'E-mail' && row1.created_by === uidOf('a1@example.com') && outCount() === n0 + 1, 'a mail sent with reg takes exactly the number the register showed as next: ' + s1.ref + ' / ' + expect);
  expect = await nextOut(); s1 = await AM.sendMail(t, { to: 'c2@x.test, c3@x.test', subject: 'Bill', text: 'x', reg: { remarks: 'r' } });
  ok(s1.ref === expect && s1.ref !== row1.no && outCount() === n0 + 2, 'the following mail takes the following number: ' + s1.ref);
  expect = await nextOut();
  ok((await AM.sendMail(t, { to: 'staff@x.test', subject: 'Agenda', text: 'x' })).ref === null && (await AM.sendMail(t, { to: 'u@x.test', subject: 'Password', text: 'x', system: true, reg: { remarks: 'r' } })).ref === null && outCount() === n0 + 2 && (await nextOut()) === expect, 'internal notices and system mail take no number');
  mailFail = true; let threw = false; try { await AM.sendMail(t, { to: 'c4@x.test', subject: 'Fail', text: 'x', reg: { remarks: 'r' } }); } catch (e) { threw = true; } mailFail = false;
  ok(threw && outCount() === n0 + 2 && (await nextOut()) === expect, 'a mail that is not delivered takes no number and uses none up');
  AI.setS(t, 'reg_auto_mail', '0'); ok((await AM.sendMail(t, { to: 'c5@x.test', subject: 'Off', text: 'x', reg: { remarks: 'r' } })).ref === null && outCount() === n0 + 2, 'the firm switch for automatic entries is respected'); AI.setS(t, 'reg_auto_mail', '1');
  // through a real route: Send document by e-mail
  expect = await nextOut(); mails.length = 0;
  r = await ad('POST', '/api/send/doc', { path: '/api/accounts/report?type=tb&fmt=pdf', channel: 'email', to: 'doc@x.test', message: 'As discussed' });
  const rowD = db.prepare("SELECT * FROM register WHERE tenant_id=? AND kind='out' ORDER BY id DESC").get(t);
  ok(r.s === 200 && r.j.ref === expect && rowD.no === expect && rowD.party === 'doc@x.test' && mails.length === 1 && mails[0].attachments.length === 1, 'Send document by e-mail returns and records the next Outward number: ' + JSON.stringify(r.j));
  ok(/\[.*\/OUT\/.*\]/.test(db.prepare("SELECT detail FROM audit_log WHERE action='doc_emailed' ORDER BY id DESC").get().detail), 'the activity line carries the number');
  const callOf = (f) => { const s = rd(f), out = []; let i = 0; while ((i = s.indexOf('M.sendMail(', i)) >= 0) { out.push(s.slice(i, s.indexOf('\n', i))); i++; } return out; };
  const WITH = ['routes/senddoc.js', 'routes/finalaccts.js', 'routes/aidraft.js', 'routes/memos.js', 'routes/invsend.js', 'routes/schedsend.js', 'routes/reminders.js'];
  const WITHOUT = ['routes/moves.js', 'routes/diary.js', 'routes/clientnotice.js', 'routes/calendar.js', 'routes/mgap.js', 'routes/auth.js', 'routes/acctdel.js'];
  ok(WITH.every((f) => { const c = callOf(f); return c.length >= 1 && c.every((x) => /reg: \{ remarks: /.test(x)); }), 'every caller that sends a document, bill, memo, report or client message out asks for a number: ' + WITH.filter((f) => !callOf(f).every((x) => /reg: \{ remarks: /.test(x))).join(','));
  ok(WITHOUT.every((f) => { const c = callOf(f); return c.length >= 1 && c.every((x) => !/reg: \{/.test(x)); }), 'internal notices, greetings and system mail do not');
  ok(!/generate\(|counters/.test(rd('routes/aimail.js')) && /require\('\.\/register'\)\.record\(tid, 'out'/.test(rd('routes/aimail.js')), 'numbers come only from the register function; none is made up in the mail code');

  // =====================================================================================================================
  // (d) blocked senders: exact address or exact domain, never "contains"
  // =====================================================================================================================
  const BM = WM.blockMatch;
  ok(BM(['a@b.com'], 'a@b.com') && BM(['a@b.com'], ' A@B.com ') && BM(['A@B.COM'], 'a@b.com') && BM(['a@b.com'], 'Someone <a@b.com>') && BM(['a@b.com'], 'a@b.com.'), 'same address matches after tidying (capitals, spaces, brackets, trailing dot)');
  ok(!BM(['a@b.com'], 'xa@b.com') && !BM(['a@b.com'], 'a@b.com.evil.org') && !BM(['a@b.com'], 'a@b.co') && !BM(['a@b.com'], 'a@xb.com') && !BM(['a@b.com'], 'a@b.com@evil.org') && !BM(['a@b.com'], 'aa@b.com') && !BM(['a@b.com'], 'a+x@b.com'), 'an address that merely contains the blocked one does not match');
  ok(BM(['@spam.test'], 'x@spam.test') && BM(['@SPAM.test'], 'Y@Spam.Test') && !BM(['@spam.test'], 'x@notspam.test') && !BM(['@spam.test'], 'x@sub.spam.test') && !BM(['@spam.test'], 'x@spam.test.org') && !BM(['@spam.test'], 'spam.test@x.org'), 'a blocked domain matches that domain exactly, not a longer or shorter one');
  ok(!BM([], 'a@b.com') && !BM(['a@b.com'], '') && !BM(['a@b.com'], null) && !BM([''], 'a@b.com') && !BM(['@'], 'a@b.com') && !BM(['b.com'], 'a@b.com'), 'empty or malformed entries match nothing');
  imap.box.INBOX = [['a@b.com', 1], ['xa@b.com', 2], ['a@b.com.evil.org', 3], ['"a@b.com" <other@z.com>', 4], ['Real Name <A@B.com>', 5], ['x@spam.test', 6], ['x@notspam.test', 7], ['x@sub.spam.test', 8]].map(([f, i]) => ({ uid: i, raw: mailFrom(f, i), flags: new Set() }));
  ok((await imap.search({ from: 'a@b.com' })).length >= 0 && (await (async () => { await imap.getMailboxLock('INBOX'); return imap.search({ from: 'a@b.com' }); })()).length === 5, 'the mail server itself would return 5 mails for "a@b.com" (a contains search)');
  r = await ad('POST', '/api/wm/block', { email: ' A@B.com ' });
  ok(r.s === 200 && imap.box.Spam.map((m) => m.uid).sort().join() === '1,5' && imap.box.INBOX.length === 6, 'blocking a@b.com moves only the 2 mails really from a@b.com: ' + imap.box.Spam.map((m) => m.uid));
  ok(db.prepare('SELECT email FROM wm_blocked WHERE tenant_id=?').all(t).map((x) => x.email).join() === 'a@b.com', 'the entry is stored tidied');
  ok((await ad('GET', '/api/wm/msg?folder=INBOX&uid=2&peek=1')).j.blocked === false && (await ad('GET', '/api/wm/msg?folder=INBOX&uid=4&peek=1')).j.blocked === false && (await ad('GET', '/api/wm/msg?folder=Spam&uid=5&peek=1')).j.blocked === true, 'the "blocked" mark on a mail follows the same exact rule');
  r = await ad('POST', '/api/wm/block', { email: '@spam.test' });
  ok(r.s === 200 && imap.box.Spam.map((m) => m.uid).sort().join() === '1,5,6' && imap.box.INBOX.map((m) => m.uid).sort().join() === '2,3,4,7,8', 'blocking the domain @spam.test moves only mail from exactly that domain');
  ok((await ad('POST', '/api/wm/block', { email: 'not an address' })).s === 400 && (await ad('POST', '/api/wm/block', { email: 'office@firm.test' })).s === 400 && (await ad('POST', '/api/wm/block', { email: '@firm.test' })).s === 400, 'nonsense, the firm own address and the firm own domain cannot be blocked');
  imap.box.INBOX.push({ uid: 20, raw: mailFrom('a@b.com', 20), flags: new Set() }, { uid: 21, raw: mailFrom('za@b.com', 21), flags: new Set() }); await imap.getMailboxLock('INBOX');
  ok((await WM.exactBlockedUids(imap, ['a@b.com', '@spam.test'])).join() === '20', 'the Inbox sweep picks only the exact sender among new mail');

  // =====================================================================================================================
  // (e) a delivered mail is never sent twice
  // =====================================================================================================================
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  const ob = (status, o = {}) => db.prepare('INSERT INTO wm_outbox(tenant_id,to_list,subject,raw,send_at,status,attempts,picked_at,sent_mark) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(t, JSON.stringify({ from: 'office@firm.test', to: ['x@y.test'], vis: ['x@y.test'], bcc: [] }), 'E', Buffer.from('From: office@firm.test\r\nTo: x@y.test\r\nSubject: E\r\n\r\nraw'), ago(1), status, o.attempts || 0, o.picked || null, o.mark || null).lastInsertRowid;
  const og = (id) => db.prepare('SELECT status, attempts, error, sent_mark, sent_at, length(raw) rawlen FROM wm_outbox WHERE id=?').get(id);
  wire.length = 0; const sentCopies = imap.box.Sent.length;
  const e1 = ob('scheduled'); await WM.sendDue(); let g = og(e1);
  ok(g.status === 'sent' && !!g.sent_mark && wire.length === 1, 'a delivered mail carries the sent marker');
  db.prepare("UPDATE wm_outbox SET status='scheduled', send_at=? WHERE id=?").run(ago(1), e1); await WM.sendDue(); await WM.sendDue();
  ok(wire.length === 1 && og(e1).status === 'sent', 'put back in the queue by mistake, a mail with the sent marker is closed as sent, not sent again');
  const e2 = ob('sending', { attempts: 1, picked: ago(20), mark: ago(20) }); await WM.sendDue(); g = og(e2);
  ok(g.status === 'sent' && wire.length === 1 && g.rawlen === 0, 'stopped right after delivery (still "sending", marker written): recovery closes it as sent and does not send again');
  await new Promise((z) => setTimeout(z, 50)); ok(imap.box.Sent.length === sentCopies + 2, 'and its copy is still filed in Sent');
  const e3 = ob('failed', { attempts: 3, mark: ago(5) }); r = await ad('POST', '/api/wm/scheduled/' + e3 + '/now');
  ok(r.s === 200 && r.j.already_sent === true && wire.length === 1 && og(e3).status === 'sent', '"Send now" on a mail that did go out answers already sent and sends nothing');
  const e4 = ob('scheduled', { mark: ago(5) }); ok((await ad('POST', '/api/wm/scheduled/' + e4 + '/cancel')).s === 404 && imap.box.Drafts.every((m) => !/Subject: E\r\n/.test(m.raw.toString())), 'a mail that did go out cannot be cancelled back into Drafts');
  await WM.sendDue();
  // a second run while the first is still talking to the mail server (the row looks abandoned): no second delivery
  const e5 = ob('scheduled'); let reentered = 0;
  smtpHook = async () => { smtpHook = null; db.prepare('UPDATE wm_outbox SET picked_at=? WHERE id=?').run(ago(30), e5); reentered++; await WM.sendDue(); };
  await WM.sendDue(); g = og(e5);
  ok(reentered === 1 && wire.length === 2 && g.status === 'sent' && g.attempts === 1, 'a second run during a slow send does not take the same mail: delivered once (' + (wire.length - 1) + ')');
  const before = db.prepare("SELECT count(*) n FROM register WHERE tenant_id=? AND kind='out' AND tracking=?").get(t, 'outbox-' + e5).n;
  ok(before === 1 && REG.record(t, 'out', { party: 'x@y.test', subject: 'E', tracking: 'outbox-' + e5 }) === db.prepare("SELECT no FROM register WHERE tenant_id=? AND tracking=?").get(t, 'outbox-' + e5).no && db.prepare("SELECT count(*) n FROM register WHERE tenant_id=? AND tracking=?").get(t, 'outbox-' + e5).n === 1, 'one queued mail has one Outward number, however often it is recorded');
  // a real failure is still retried, and goes out once
  let failOnce = true; smtpHook = async () => { if (failOnce) { failOnce = false; throw new Error('smtp down'); } };
  const e6 = ob('scheduled'); await WM.sendDue(); g = og(e6);
  ok(g.status === 'scheduled' && g.attempts === 1 && !g.sent_mark && wire.length === 2, 'a send that really failed has no marker and waits for its retry');
  db.prepare('UPDATE wm_outbox SET send_at=? WHERE id=?').run(ago(1), e6); await WM.sendDue(); smtpHook = null;
  ok(og(e6).status === 'sent' && wire.length === 3, 'the retry delivers it, once');
  // assistant replies: same marker, and the same Message-ID on every attempt
  const rep = (status, o = {}) => db.prepare('INSERT INTO mail_replies(tenant_id,mail_id,to_addr,subject,body,status,send_at,attempts,picked_at,sent_mark) VALUES (?,?,?,?,?,?,?,?,?,?)').run(t, null, 'r@y.test', 'Re: Q', 'Reply text', status, ago(1), o.attempts || 0, o.picked || null, o.mark || null).lastInsertRowid;
  const rg = (id) => db.prepare('SELECT status, attempts, sent_mark, error FROM mail_replies WHERE id=?').get(id);
  mails.length = 0; const ids = []; let rf = 1;
  AM.setMailer({ send: async (c, m) => { ids.push(m.messageId); if (rf-- > 0) throw new Error('smtp down'); mails.push(m); }, fetch: async () => ({ messages: [], maxUid: 0, more: false, uidValidity: '1' }), verify: async () => ({}) });
  const p1 = rep('scheduled'); await AM.sendDue(t);
  ok(rg(p1).status === 'scheduled' && !rg(p1).sent_mark && mails.length === 0, 'reply: a failed attempt has no marker');
  db.prepare('UPDATE mail_replies SET send_at=? WHERE id=?').run(ago(1), p1); await AM.sendDue(t);
  ok(rg(p1).status === 'sent' && !!rg(p1).sent_mark && mails.length === 1 && ids.length === 2 && ids[0] === ids[1] && /^<reply-\d+-[0-9a-f]{16}@firm\.test>$/.test(ids[0]), 'reply: the retry uses the same Message-ID as the first attempt and is marked sent: ' + ids.join(' '));
  db.prepare("UPDATE mail_replies SET status='scheduled', send_at=? WHERE id=?").run(ago(1), p1); await AM.sendDue(t);
  ok(mails.length === 1 && rg(p1).status === 'sent', 'reply: with the marker it is never sent again');
  const p2 = rep('sending', { attempts: 1, picked: ago(20), mark: ago(20) }); await AM.sendDue(t);
  ok(rg(p2).status === 'sent' && mails.length === 1, 'reply: stopped right after delivery, recovery closes it as sent');
  const p3 = rep('failed', { attempts: 3, mark: ago(5) }); AI.setS(t, 'ai_email', '1'); AI.setS(t, 'sa_claude', '1');
  r = await ad('POST', '/api/mail/replies/' + p3 + '/schedule', {});
  ok((r.s === 200 && r.j.already_sent === true && mails.length === 1 && rg(p3).status === 'sent') || r.s === 403, 'reply: approving again a reply that did go out sends nothing (' + r.s + ')');
  if (r.s === 403) { await AM.sendDue(t); ok(rg(p3).status === 'sent' && mails.length === 1, 'reply: (assistant switched off for the test firm) recovery closes it without sending'); }
  const p4 = rep('sending', { attempts: 1, picked: ago(20) }); await AM.sendDue(t);
  ok(rg(p4).status === 'sent' && mails.length === 2, 'reply: stopped before delivery (no marker) is still recovered and sent, once');

  // =====================================================================================================================
  // (f) WhatsApp hub: a job stuck in 'running' goes back to the queue or is closed, with a note
  // =====================================================================================================================
  const utc = (min) => new Date(Date.now() - min * 60000).toISOString().slice(0, 19).replace('T', ' ');
  const cids = [1, 2, 3].map((i) => db.prepare('INSERT INTO clients(tenant_id,name,phone) VALUES (?,?,?)').run(t, 'WA ' + i, '98300001' + (10 + i)).lastInsertRowid);
  const job = (status, o = {}) => db.prepare('INSERT INTO wa_bulk(tenant_id,title,text,client_ids,run_at,status,pos,sent,beat_at,requeued) VALUES (?,?,?,?,?,?,?,?,?,?)').run(t, 'J', 'Hello {name}', o.ids === undefined ? JSON.stringify(cids) : o.ids, utc(o.run === undefined ? 60 : o.run), status, o.pos || 0, o.pos || 0, o.beat === undefined ? null : utc(o.beat), o.requeued || 0).lastInsertRowid;
  const jg = (id) => db.prepare('SELECT * FROM wa_bulk WHERE id=?').get(id);
  const j1 = job('running', { pos: 1, beat: 20 }), j2 = job('running', { pos: 2, beat: 20, requeued: 2 }), j3 = job('running', { pos: 1, beat: 2 }), j4 = job('running', { beat: 20, ids: '{broken' }), j5 = job('running', { pos: 0, run: 40 }), j6 = job('pending', { run: 600 }), j7 = job('done', { beat: 500 });
  const m1 = db.prepare("INSERT INTO wa_messages(tenant_id,client_id,phone,direction,kind,body,status,created_at) VALUES (?,?,?,'out','text','x','queued',?)").run(t, cids[0], '919830000111', utc(20)).lastInsertRowid;
  const m2 = db.prepare("INSERT INTO wa_messages(tenant_id,client_id,phone,direction,kind,body,status,created_at) VALUES (?,?,?,'out','text','x','queued',?)").run(t, cids[0], '919830000111', utc(2)).lastInsertRowid;
  const m3 = db.prepare("INSERT INTO wa_messages(tenant_id,client_id,phone,direction,kind,body,status,created_at) VALUES (?,?,?,'out','text','x','sent',?)").run(t, cids[0], '919830000111', utc(90)).lastInsertRowid;
  const sw = WH.sweep();
  ok(jg(j1).status === 'pending' && jg(j1).pos === 1 && jg(j1).requeued === 1 && /15 minutes at client 1 of 3.*queue/.test(jg(j1).note), 'a job silent for 20 minutes goes back to the queue at the client it had reached, with a note: ' + jg(j1).note);
  ok(jg(j2).status === 'failed' && !!jg(j2).done_at && /closed as failed/.test(jg(j2).note) && /client 2 of 3/.test(jg(j2).note), 'after two returns to the queue it is closed as failed, with a note: ' + jg(j2).note);
  ok(jg(j3).status === 'running' && !jg(j3).note, 'a job that moved 2 minutes ago is left alone');
  ok(jg(j4).status === 'failed' && /could not be read/.test(jg(j4).note), 'a job whose client list cannot be read is closed as failed, not queued for ever');
  ok(jg(j5).status === 'pending' && jg(j5).requeued === 1, 'a job left running by the earlier release (no time of last step) is judged by its start time');
  ok(jg(j6).status === 'pending' && !jg(j6).note && jg(j7).status === 'done' && !jg(j7).note, 'waiting and finished jobs are not touched');
  const mg = (id) => db.prepare('SELECT status, error FROM wa_messages WHERE id=?').get(id);
  ok(mg(m1).status === 'failed' && /15 minutes/.test(mg(m1).error) && mg(m2).status === 'queued' && mg(m3).status === 'sent', 'a single message left "queued" for 20 minutes is closed as failed with a note; a fresh one and a sent one are not');
  ok(sw.requeued === 2 && sw.failed === 2 && sw.messages === 1, 'the sweep reports what it did: ' + JSON.stringify(sw));
  const again = WH.sweep(); ok(again.requeued === 0 && again.failed === 0 && again.messages === 0, 'a second sweep finds nothing more to do');
  db.prepare('UPDATE wa_bulk SET beat_at=? WHERE id=?').run(utc(1), j3);
  ok(WH.sweep(Date.now() + 20 * 60000).requeued >= 1 && jg(j3).status === 'pending', 'the same job, 20 minutes later without a step, is swept');
  // the requeued job really carries on from where it stopped (no WhatsApp API in the test: the remaining clients are counted as needing a manual send)
  db.prepare("UPDATE wa_bulk SET status='cancelled' WHERE id IN (?,?,?)").run(j3, j5, j6);
  await WH.runJob(jg(j1)); const d1 = jg(j1);
  ok(d1.pos === 3 && d1.sent === 1 && d1.skipped === 2 && d1.status !== 'running' && d1.status !== 'pending', 'the job put back in the queue carries on from client 1 and finishes: ' + d1.status);
  const j8 = job('pending', { ids: 'not json' }); let rej = false; try { await WH.runJob(jg(j8)); } catch (e) { rej = true; }
  ok(rej && jg(j8).status === 'failed' && /Stopped by an error/.test(jg(j8).note), 'a job that hits an error is closed as failed with the reason, never left running');
  const j9 = job('cancelled'); await WH.runJob(jg(j9)); ok(jg(j9).status === 'cancelled' && jg(j9).pos === 0, 'a cancelled job is not started');
  r = await ad('GET', '/api/wa/overview'); ok(r.s === 200 && r.j.jobs.some((x) => x.id === j2 && /closed as failed/.test(x.note)) && /j\.note \? /.test(rd('private/views-wa.js')), 'the note reaches the WhatsApp screen');

  // =====================================================================================================================
  // (g) Judgment "Ask": only with an engine token and a good probe in the last 10 minutes
  // =====================================================================================================================
  const S0 = (k) => AI.getS(0, k, ''), minsAgo = (m) => new Date(Date.now() - m * 60000).toISOString();
  const Q = (w) => '/api/research/judgnote?q=' + encodeURIComponent('under section 437 crpc how is bail possible on what conditions ' + (w || '')) + '&sec=s:437&act=' + encodeURIComponent('Code of Criminal Procedure, 1973');
  ok(S0('mig_judg_79r') === '1' && S0('judg_search') !== '1', 'migration mig_judg_79r has run; the switch is off by default');
  ok((await ad('GET', Q())).s === 403, 'switch off: Ask is refused as before');
  E.up = false; r = await sa('PUT', '/api/platform/settings', { judg_search: true, search_mic: false });
  ok(r.s === 409 && /not ready/.test(r.j.error) && S0('judg_search') !== '1' && S0('search_mic') !== '0', 'engine down: the switch cannot be turned on, and nothing else in that save is half applied: ' + JSON.stringify(r.j));
  E.up = true; process.env.KC_ENGINE_TOKEN = ''; JS._reset(); r = await sa('PUT', '/api/platform/settings', { judg_search: true });
  ok(r.s === 409 && /token/.test(r.j.error) && S0('judg_search') !== '1', 'no engine token: the switch cannot be turned on: ' + JSON.stringify(r.j));
  process.env.KC_ENGINE_TOKEN = 'wrong'; r = await sa('PUT', '/api/platform/settings', { judg_search: true });
  ok(r.s === 409 && S0('judg_search') !== '1', 'a token the engine refuses: the switch cannot be turned on');
  process.env.KC_ENGINE_TOKEN = 'tok-79r'; E.probes = 0; r = await sa('PUT', '/api/platform/settings', { judg_search: true });
  ok(r.s === 200 && S0('judg_search') === '1' && E.probes === 1 && JS.probeFresh() && JS.ready(), 'token set and probe good: the switch turns on and the probe time is recorded');
  ok((await a1('PUT', '/api/platform/settings', { judg_search: false })).s === 403, 'only the Super Admin sets the switch');
  await sa('PUT', '/api/platform/settings', { ui_shell: 'tabs7' });
  E.down = 0; r = await ad('GET', Q());
  ok(r.s === 200 && r.j.ready !== false && r.j.mode === 'quotes' && r.j.quotes.length >= 1 && E.probes === 1, 'ready: Ask answers (quotes mode from 79q untouched), with no extra probe inside the 10 minutes');
  r = await sa('PUT', '/api/platform/settings', { judg_search: true, search_mic: true }); ok(r.s === 200 && E.probes === 1, 'saving the settings again with the switch already on does not probe again');
  // probe older than 10 minutes and the engine down
  AI.setS(0, 'judg_probe_ok_at', minsAgo(11)); E.up = false; JS._reset(); const sBefore = E.searches;
  r = await ad('GET', Q('one'));
  ok(r.s === 200 && r.j.ready === false && r.j.state === 'engine_not_ready' && /search engine is not ready/i.test(r.j.message) && r.j.quotes.length === 0 && r.j.judgments.length === 0 && !('rule' in r.j) && !('mode' in r.j), 'probe older than 10 minutes and engine down: the plain "not ready" state, no results: ' + JSON.stringify(r.j));
  ok(E.searches === sBefore && !JS.ready() && /500/.test(S0('judg_probe_note')), 'no search was run, and the reason is recorded: ' + S0('judg_probe_note'));
  E.up = true; r = await ad('GET', Q('one'));
  ok(r.j.ready === false && E.probes === 1, 'asked again within 30 seconds: still "not ready", and the engine is not probed on every question');
  JS._reset(); r = await ad('GET', Q('one'));
  ok(r.s === 200 && r.j.ready !== false && r.j.quotes.length >= 1 && E.probes === 2 && JS.ready(), 'engine back: the next probe succeeds, is recorded, and Ask answers again');
  AI.setS(0, 'judg_probe_ok_at', minsAgo(9)); r = await ad('GET', Q('two')); ok(r.j.ready !== false && E.probes === 2, 'a probe 9 minutes old still counts');
  AI.setS(0, 'judg_probe_ok_at', minsAgo(10.1)); JS._reset(); r = await ad('GET', Q('three')); ok(r.j.ready !== false && E.probes === 3, 'at just over 10 minutes a new probe is needed (and made) before answering');
  AI.setS(0, 'judg_probe_ok_at', new Date(Date.now() + 3600000).toISOString()); ok(!JS.probeFresh(), 'a probe time in the future does not count');
  AI.setS(0, 'judg_probe_ok_at', 'junk'); ok(!JS.probeFresh() && !JS.ready(), 'an unreadable probe time does not count');
  JS._reset(); await JS.probe(); ok(JS.ready(), 'probe again');
  // token removed while the probe is still fresh
  process.env.KC_ENGINE_TOKEN = ''; r = await ad('GET', Q('four'));
  ok(r.j.ready === false && r.j.state === 'engine_not_ready' && JS.probeFresh() && !JS.ready(), 'a fresh probe without an engine token is not enough: "not ready"');
  process.env.KC_ENGINE_TOKEN = 'tok-79r';
  // the engine fails in the middle of a search although the probe is fresh
  E.up = false; r = await ad('GET', '/api/research/judgnote?q=' + encodeURIComponent('when is a cheque dishonour complaint under section 138 maintainable') + '&sec=s:138&act=' + encodeURIComponent('Negotiable Instruments Act, 1881'));   // a question not asked before, so nothing is held from an earlier answer
  ok(r.s === 200 && r.j.ready === false && r.j.kind === 'question' && r.j.quotes.length === 0 && !JS.probeFresh(), 'engine fails during the search: "not ready" instead of an empty note, and the good-probe record is withdrawn');
  JS._reset(); await new Promise((z) => setTimeout(z, 10)); E.up = true; await JS.probe(); E.up = false;
  r = await ad('GET', '/api/research/judgnote?q=Ram&kind=party');
  ok(r.s === 200 && r.j.ready === false && r.j.kind === 'party' && r.j.judgments.length === 0, 'the same for the Party / Citation / Judge lists');
  E.up = true; JS._reset(); r = await ad('GET', '/api/research/judgnote?q=Ram&kind=party'); ok(r.s === 200 && r.j.ready !== false && r.j.judgments.length === 1, 'and the list answers again once the engine is back');
  // ask_mode (79q) is a separate setting and keeps working
  ok((await sa('PUT', '/api/platform/review/ask-mode', { ask_mode: 'full' })).j.ask_mode === 'full', 'Ask mode set to full');
  r = await ad('GET', Q('six')); ok(r.j.ready !== false && r.j.mode === 'full' && Array.isArray(r.j.judgments), 'ready + full mode: the full note');
  AI.setS(0, 'judg_probe_ok_at', minsAgo(30)); E.up = false; JS._reset(); r = await ad('GET', Q('six'));
  ok(r.j.ready === false && S0('ask_mode') === 'full', 'not ready in full mode too; the Ask mode setting is left exactly as it was');
  E.up = true; JS._reset(); await sa('PUT', '/api/platform/review/ask-mode', { ask_mode: 'quotes' });
  r = await sa('PUT', '/api/platform/settings', { judg_search: false }); ok(r.s === 200 && (await ad('GET', Q())).s === 403, 'switching off needs no probe and works at once');
  // the migration itself: a switch left on with no engine token is turned off, once
  AI.setS(0, 'judg_search', '1'); AI.setS(0, 'mig_judg_79r', ''); process.env.KC_ENGINE_TOKEN = ''; const keepKey = process.env.KC_API_KEY, keepTok = process.env.ENGINE_TOKEN; delete process.env.KC_API_KEY; delete process.env.ENGINE_TOKEN;
  delete require.cache[require.resolve('../routes/judgsearch')]; require('../routes/judgsearch');
  ok(S0('judg_search') === '0' && S0('mig_judg_79r') === '1' && /79r/.test(S0('judg_probe_note')), 'mig_judg_79r: on without a token becomes off, with a note');
  AI.setS(0, 'judg_search', '1'); delete require.cache[require.resolve('../routes/judgsearch')]; require('../routes/judgsearch');
  ok(S0('judg_search') === '1', 'the migration runs once only');
  AI.setS(0, 'mig_judg_79r', ''); process.env.KC_ENGINE_TOKEN = 'tok-79r'; delete require.cache[require.resolve('../routes/judgsearch')]; require('../routes/judgsearch');
  ok(S0('judg_search') === '1' && S0('mig_judg_79r') === '1' && S0('ask_mode') !== 'full', 'mig_judg_79r: on with a token stays on; ask_mode is not touched');
  if (keepKey !== undefined) process.env.KC_API_KEY = keepKey; if (keepTok !== undefined) process.env.ENGINE_TOKEN = keepTok;
  ok(!/aicore|AI\.call|anthropic|openai|gemini|https?:\/\/(?!vlengine)/i.test(rd('routes/judgsearch.js').replace(/\/\/[^\n]*\n/g, '\n')), 'the guard adds no AI and no outside address to the Ask route');

  // no publisher or source name in anything this release added
  const NAMES = /scc\s*online|manupatra|indian\s*kanoon|livelaw|bar\s*(and|&)\s*bench|westlaw|lexis/i;
  ok(['routes/senddoc.js', 'routes/webmail.js', 'routes/aimail.js', 'routes/wahub.js', 'routes/judgsearch.js', 'private/views-wa.js'].every((f) => !NAMES.test(rd(f))), 'no publisher or source name in the changed files');

  console.error = errLog;
  console.log('fix79r tests: ' + pass + ' passed, ' + fail + ' failed'); srv.close(); eng.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('ERROR', e); process.exit(1); });
