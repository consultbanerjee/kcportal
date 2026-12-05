'use strict';
// Webmail (Titan-style mailbox) against a real IMAP server (hoodiecrow-imap) and a real SMTP server (smtp-server).
// Run:  NODE_PATH=<dir with hoodiecrow-imap and smtp-server>/node_modules node test/webmail.js
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kcwm-')); process.env.PUBLIC_URL = 'https://portal.kclegal.us';
let hoodiecrow, SMTPServer, simpleParser;
try { hoodiecrow = require('hoodiecrow-imap'); ({ SMTPServer } = require('smtp-server')); ({ simpleParser } = require('mailparser')); }
catch (e) { console.log('webmail: skipped (test IMAP/SMTP servers not installed: npm i --no-save hoodiecrow-imap smtp-server)'); process.exit(0); }
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const CRLF = (s) => s.replace(/\r?\n/g, '\r\n');
const plain = CRLF(`From: Ashok Mishra <amishra@himadri.com>\nTo: info@kclegal.us\nSubject: List of Documents for Lease Deed execution\nMessage-ID: <m1@himadri.com>\nDate: Wed, 02 Dec 2026 13:15:00 +0530\nContent-Type: text/plain; charset=utf-8\n\nDear Sir,\nLease rent agreement for falta will expire on 07/10/2029.\nRegards`);
const rich = CRLF(`From: SMGOLD JEWELLERS <sm@gold.in>\nTo: info@kclegal.us\nCc: partner@gold.in\nSubject: Re: Regarding lease deed\nMessage-ID: <m2@gold.in>\nDate: Tue, 01 Dec 2026 16:22:00 +0530\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="B1"\n\n--B1\nContent-Type: multipart/related; boundary="B2"\n\n--B2\nContent-Type: text/html; charset=utf-8\n\n<p>Hello <b>KC</b></p><script>alert(1)</script><img src="cid:logo1"><img src="https://track.example/p.gif">\n--B2\nContent-Type: image/png\nContent-ID: <logo1>\nContent-Disposition: inline; filename="logo.png"\nContent-Transfer-Encoding: base64\n\niVBORw0KGgo=\n--B2--\n--B1\nContent-Type: application/pdf; name="deed.pdf"\nContent-Disposition: attachment; filename="deed.pdf"\nContent-Transfer-Encoding: base64\n\nJVBERi0xLjQKJcOkw7w=\n--B1--`);
const junk = CRLF(`From: Promo <offers@spammy.biz>\nTo: info@kclegal.us\nSubject: Is your website helping you win customers?\nMessage-ID: <m3@spammy.biz>\nDate: Thu, 19 Nov 2026 16:18:00 +0530\nContent-Type: text/plain\n\nBuy now`);
const imap = hoodiecrow({ plugins: ['SPECIAL-USE', 'MOVE', 'UIDPLUS', 'LIST-STATUS', 'ID', 'ENABLE', 'UNSELECT', 'NAMESPACE', 'LITERAL+'], storage: { INBOX: { messages: [{ raw: junk, flags: [] }, { raw: rich, flags: [] }, { raw: plain, flags: [] }] }, '': { separator: '/', folders: { Sent: { 'special-use': '\\Sent' }, Drafts: { 'special-use': '\\Drafts' }, Trash: { 'special-use': '\\Trash' }, Spam: { 'special-use': '\\Junk' }, Archive: { 'special-use': '\\Archive' }, Scheduled: {} } } } });
const sent = [];
const smtp = new SMTPServer({ authOptional: true, allowInsecureAuth: true, disabledCommands: ['STARTTLS'], onAuth: (a, s, cb) => cb(null, { user: a.username }),
  onData: (stream, session, cb) => { const ch = []; stream.on('data', (d) => ch.push(d)); stream.on('end', async () => { sent.push({ rcpt: session.envelope.rcptTo.map((r) => r.address), mail: await simpleParser(Buffer.concat(ch)) }); cb(); }); } });

(async () => {
  await new Promise((r) => imap.listen(0, '127.0.0.1', r)); await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  const app = require('../server'); const { db } = require('../db'); const AI = require('../aicore'); const WMR = require('../routes/webmail');
  const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
  const client = () => { let cookie = ''; return async (method, url, body, raw) => { const h = { 'X-Requested-With': 'kcportal', cookie }; let b = body;
    if (body && !(body instanceof FormData)) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
    const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    if (raw) return { s: r.status, h: r.headers, t: Buffer.from(await r.arrayBuffer()) }; let j = null; try { j = await r.json(); } catch (e) {} return { s: r.status, j }; }; };
  const a = client(), tok = db.prepare("SELECT invite_token t FROM users WHERE role='admin' AND email='kclegal.in@gmail.com'").get().t;
  await a('POST', '/api/invite/' + tok, { password: 'StrongPass123' }); await a('POST', '/api/login', { email: 'kclegal.in@gmail.com', password: 'StrongPass123' });
  const t = db.prepare("SELECT id FROM tenants WHERE kind='firm'").get().id;
  let r = await a('GET', '/api/wm/folders'); ok(r.s === 400 && r.j.setup, 'mailbox not set up yet is reported');
  AI.setS(t, 'mail_imap_host', '127.0.0.1'); AI.setS(t, 'mail_imap_port', String(imap.server ? imap.server.address().port : imap.address().port)); AI.setS(t, 'mail_imap_user', 'testuser'); AI.setSecret(t, 'mail_imap_pass', 'testpass');
  AI.setS(t, 'mail_smtp_host', '127.0.0.1'); AI.setS(t, 'mail_smtp_port', String(smtp.server.address().port)); AI.setS(t, 'mail_smtp_user', 'info@kclegal.us'); AI.setSecret(t, 'mail_smtp_pass', 'pw'); AI.setS(t, 'mail_from_name', 'KC LEGAL');
  r = await a('GET', '/api/features'); ok(r.j.webmail === true, 'menu shows Email when a mailbox is set up');
  r = await a('GET', '/api/wm/status'); ok(r.s === 200 && r.j.ready && r.j.allowed && r.j.address === 'testuser', 'status');
  r = await a('GET', '/api/wm/folders'); const F = r.j.folders;
  ok(r.s === 200 && ['inbox', 'drafts', 'sent', 'archive', 'spam', 'trash'].every((k) => F.some((f) => f.special === k)), 'special folders found: ' + JSON.stringify(F.map((f) => f.special)));
  ok(F.find((f) => f.path === 'Scheduled').special === 'scheduled', 'mail server Scheduled folder recognised (not shown twice)');
  ok(F[0].special === 'inbox' && F.find((f) => f.special === 'inbox').unseen === 3, 'Inbox first with 3 unread');
  r = await a('GET', '/api/wm/list?folder=INBOX'); const L1 = r.j.items;
  ok(r.s === 200 && r.j.total === 3 && L1.length === 3 && L1[0].subject === 'List of Documents for Lease Deed execution', 'Inbox list newest first');
  ok(/falta will expire/.test(L1[0].snippet) && !L1[0].seen, 'preview line and unread');
  const richM = L1.find((m) => m.message_id === '<m2@gold.in>'); ok(richM && richM.attach, 'attachment icon for the mail with a PDF');
  r = await a('GET', `/api/wm/msg?folder=INBOX&uid=${richM.uid}`); const M = r.j;
  ok(r.s === 200 && M.hasHtml && M.cc[0].address === 'partner@gold.in' && M.attachments.length === 2 && M.attachments.some((x) => x.name === 'deed.pdf'), 'open message: cc + attachments');
  ok(M.remote === true, 'remote pictures noticed');
  ok(/Hello KC/.test(M.text) && /Hello KC/.test(richM.snippet), 'HTML-only mail gives plain text for preview and quoting');
  r = await a('GET', '/api/wm/list?folder=INBOX&f=unread'); ok(r.j.total === 2, 'opening marks it read (unread filter shows 2)');
  r = await a('GET', `/api/wm/html?folder=INBOX&uid=${richM.uid}`, null, true); const html = r.t.toString();
  ok(r.s === 200 && !/<script/i.test(html) && (/\/api\/wm\/att\?folder=INBOX&uid=\d+&cid=logo1/.test(html) || /src="data:image\/png;base64,/.test(html)) && /data-blocked/.test(html) && /sandbox/.test(r.h.get('content-security-policy')), 'mail HTML: script removed, cid pictures rewritten, internet pictures held back, sandboxed');
  r = await a('GET', `/api/wm/html?folder=INBOX&uid=${richM.uid}&img=1`, null, true); ok(/track\.example/.test(r.t.toString()) && /https:/.test(r.h.get('content-security-policy')), 'show pictures on request');
  const pdf = M.attachments.find((x) => x.name === 'deed.pdf');
  r = await a('GET', `/api/wm/att?folder=INBOX&uid=${richM.uid}&i=${pdf.i}`, null, true); ok(r.s === 200 && r.t.toString().startsWith('%PDF') && /attachment/.test(r.h.get('content-disposition')), 'attachment download');
  r = await a('GET', `/api/wm/raw?folder=INBOX&uid=${richM.uid}`, null, true); ok(/Message-ID: <m2@gold.in>/.test(r.t.toString()), 'download .eml');
  // star, search
  r = await a('POST', '/api/wm/flags', { folder: 'INBOX', uids: [L1[0].uid], flagged: true }); ok(r.s === 200, 'star');
  r = await a('GET', '/api/wm/list?folder=__starred'); ok(r.j.total === 1 && r.j.items[0].flagged, 'Starred view');
  r = await a('GET', '/api/wm/list?folder=INBOX&q=falta'); ok(r.j.total === 1 && r.j.items[0].uid === L1[0].uid, 'search by text');
  r = await a('GET', '/api/wm/list?folder=INBOX&f=attach'); ok(r.j.total === 1 && r.j.items[0].uid === richM.uid, 'filter: has attachment');
  r = await a('POST', '/api/wm/flags', { folder: 'INBOX', uids: [richM.uid], seen: false }); r = await a('GET', '/api/wm/list?folder=INBOX&f=unread'); ok(r.j.total === 3, 'mark unread');
  // labels
  const lid = (await a('POST', '/api/wm/labels', { name: 'Falta SEZ', color: '#1f7a4d' })).j.id;
  r = await a('POST', '/api/wm/label', { folder: 'INBOX', uids: [L1[0].uid], label_id: lid, on: true }); ok(r.j.n === 1, 'label applied');
  r = await a('GET', '/api/wm/list?folder=INBOX'); ok(r.j.items.find((m) => m.uid === L1[0].uid).labels.includes(lid), 'label shown in list');
  // block sender -> spam
  const junkM = L1.find((m) => m.message_id === '<m3@spammy.biz>');
  r = await a('POST', '/api/wm/block', { email: 'offers@spammy.biz' }); ok(r.s === 200, 'block');
  r = await a('GET', '/api/wm/list?folder=INBOX'); ok(r.j.total === 2 && !r.j.items.some((m) => m.message_id === '<m3@spammy.biz>'), 'blocked sender left the Inbox');
  r = await a('GET', '/api/wm/list?folder=Spam'); ok(r.j.total === 1 && r.j.items[0].message_id === '<m3@spammy.biz>', 'and is in Spam');
  r = await a('GET', '/api/wm/blocked'); ok(r.j.length === 1, 'blocked list');
  r = await a('POST', '/api/wm/move', { folder: 'Spam', uids: [r.j.length && (await a('GET', '/api/wm/list?folder=Spam')).j.items[0].uid], to: 'inbox' }); ok(r.s === 200, 'not spam → Inbox');
  await a('DELETE', '/api/wm/blocked/' + (await a('GET', '/api/wm/blocked')).j[0].id);
  // archive, trash, delete for ever, empty
  r = await a('GET', '/api/wm/list?folder=INBOX'); const back = r.j.items.find((m) => m.message_id === '<m3@spammy.biz>'); ok(!!back && junkM, 'back in the Inbox after unblocking');
  r = await a('POST', '/api/wm/move', { folder: 'INBOX', uids: [back.uid], to: 'archive' }); r = await a('GET', '/api/wm/list?folder=Archive'); ok(r.j.total === 1, 'archive');
  r = await a('POST', '/api/wm/delete', { folder: 'Archive', uids: [r.j.items[0].uid] }); ok(r.j.forever === false, 'delete moves to Trash');
  r = await a('GET', '/api/wm/list?folder=Trash'); ok(r.j.total === 1, 'in Trash');
  r = await a('POST', '/api/wm/empty', { folder: 'INBOX' }); ok(r.s === 400, 'Inbox cannot be emptied');
  r = await a('POST', '/api/wm/empty', { folder: 'Trash' }); r = await a('GET', '/api/wm/list?folder=Trash'); ok(r.j.total === 0, 'Trash emptied');
  // own folders
  r = await a('POST', '/api/wm/folder', { name: 'Interns' }); ok(r.s === 200, 'create folder');
  r = await a('POST', '/api/wm/move', { folder: 'INBOX', uids: [richM.uid], to: 'Interns' }); r = await a('GET', '/api/wm/list?folder=Interns'); ok(r.j.total === 1, 'move into own folder');
  r = await a('POST', '/api/wm/folder/rename', { path: 'Interns', name: 'Interns 2027' }); ok(r.s === 200, 'rename folder');
  r = await a('POST', '/api/wm/folder/rename', { path: 'INBOX', name: 'X' }); ok(r.s === 400, 'system folders cannot be renamed');
  r = await a('POST', '/api/wm/folder/delete', { path: 'Interns 2027' }); r = await a('GET', '/api/wm/folders');
  ok(!r.j.folders.some((f) => /Interns/.test(f.path)) && r.j.folders.find((f) => f.special === 'trash').total === 1, 'delete folder: its mail goes to Trash');
  // send with an attachment, as a reply
  const fd = new FormData(); fd.append('to', 'Ashok Mishra <amishra@himadri.com>'); fd.append('cc', 'kamlesh@himadri.com'); fd.append('bcc', 'office@kclegal.us'); fd.append('subject', 'Re: List of Documents');
  fd.append('html', '<p>Dear Sir, quotation <b>attached</b>.</p>'); fd.append('text', 'Dear Sir, quotation attached.'); fd.append('in_reply_to', '<m1@himadri.com>'); fd.append('references', '<m1@himadri.com>');
  fd.append('reply_folder', 'INBOX'); fd.append('reply_uid', String(L1[0].uid)); fd.append('files', new Blob(['fee quote']), 'Quotation.txt');
  r = await a('POST', '/api/wm/send', fd); ok(r.s === 200, 'send: ' + JSON.stringify(r.j));
  const s1 = sent[sent.length - 1];
  ok(s1 && s1.rcpt.length === 3 && s1.mail.subject === 'Re: List of Documents' && s1.mail.inReplyTo === '<m1@himadri.com>' && s1.mail.attachments[0].filename === 'Quotation.txt' && !s1.mail.headers.get('bcc') && /KC LEGAL/.test(s1.mail.from.text), 'delivered with attachment, threading, Bcc hidden');
  r = await a('GET', '/api/wm/list?folder=Sent'); ok(r.j.total === 1 && r.j.items[0].seen && r.j.items[0].to[0].address === 'amishra@himadri.com', 'copy saved in Sent');
  r = await a('GET', '/api/wm/list?folder=INBOX'); ok(r.j.items.find((m) => m.uid === L1[0].uid).answered, 'original marked as replied');
  r = await a('GET', '/api/wm/contacts?q=ashok'); ok(r.j.some((c) => c.email === 'amishra@himadri.com'), 'address remembered for suggestions');
  const bad = new FormData(); bad.append('to', 'not-an-address'); bad.append('subject', 'x'); r = await a('POST', '/api/wm/send', bad); ok(r.s === 400, 'bad address refused');
  // forward with the original attachments (message is now in Trash)
  const tr = (await a('GET', '/api/wm/list?folder=Trash')).j.items[0];
  const fw = new FormData(); fw.append('to', 'clerk@court.in'); fw.append('subject', 'Fwd: lease'); fw.append('text', 'see below'); fw.append('fwd_folder', 'Trash'); fw.append('fwd_uid', String(tr.uid)); fw.append('fwd_keep', '1');
  r = await a('POST', '/api/wm/send', fw); const s2 = sent[sent.length - 1]; ok(r.s === 200 && s2.mail.attachments.length === 1 && s2.mail.attachments[0].filename === 'deed.pdf', 'forward carries the chosen original attachment');
  // drafts
  const dr = new FormData(); dr.append('to', 'half typed'); dr.append('subject', 'Draft lease'); dr.append('html', '<p>work in progress</p>');
  r = await a('POST', '/api/wm/draft', dr); ok(r.s === 200, 'draft saved even with an unfinished address'); const d1 = r.j.uid;
  r = await a('GET', '/api/wm/list?folder=Drafts'); ok(r.j.total === 1 && r.j.items[0].draft, 'in Drafts');
  const dr2 = new FormData(); dr2.append('to', 'x@y.com'); dr2.append('subject', 'Draft lease v2'); dr2.append('draft_uid', String(r.j.items[0].uid)); r = await a('POST', '/api/wm/draft', dr2);
  r = await a('GET', '/api/wm/list?folder=Drafts'); ok(r.j.total === 1 && r.j.items[0].subject === 'Draft lease v2', 'saving again replaces the draft' + (d1 ? '' : ' (server gave no uid)'));
  const sd = new FormData(); sd.append('to', 'x@y.com'); sd.append('subject', 'Draft lease v2'); sd.append('text', 'final'); sd.append('draft_uid', String(r.j.items[0].uid));
  r = await a('POST', '/api/wm/send', sd); r = await a('GET', '/api/wm/list?folder=Drafts'); ok(r.j.total === 0, 'sending a draft removes it from Drafts');
  // schedule send
  const sc = new FormData(); sc.append('to', 'later@x.com'); sc.append('subject', 'Hearing on Monday'); sc.append('text', 'Reminder'); sc.append('send_at', new Date(Date.now() + 3 * 864e5).toISOString());
  const before = sent.length; r = await a('POST', '/api/wm/send', sc); ok(r.s === 200 && r.j.scheduled && sent.length === before, 'scheduled, not sent yet');
  r = await a('GET', '/api/wm/scheduled'); ok(r.j.length === 1 && r.j[0].to === 'later@x.com', 'Scheduled view');
  r = await a('GET', '/api/wm/folders'); ok(r.j.scheduled === 1, 'scheduled count in folders');
  await WMR.sendDue(); ok(sent.length === before, 'worker leaves future mail alone');
  r = await a('POST', `/api/wm/scheduled/${(await a('GET', '/api/wm/scheduled')).j[0].id}/cancel`); r = await a('GET', '/api/wm/list?folder=Drafts'); ok(r.j.total === 1 && r.j.items[0].subject === 'Hearing on Monday', 'cancelled scheduled mail returns to Drafts');
  const sc2 = new FormData(); sc2.append('to', 'later@x.com'); sc2.append('subject', 'Now please'); sc2.append('text', 'x'); sc2.append('send_at', new Date(Date.now() + 864e5).toISOString()); await a('POST', '/api/wm/send', sc2);
  r = await a('POST', `/api/wm/scheduled/${(await a('GET', '/api/wm/scheduled')).j[0].id}/now`); ok(r.s === 200 && sent[sent.length - 1].mail.subject === 'Now please', 'send a scheduled mail now');
  // templates + settings
  r = await a('POST', '/api/wm/templates', { name: 'Fee quote', subject: 'Quotation', html: '<p>Our fee is _ _ _ _</p>' }); ok(r.s === 200, 'template saved');
  r = await a('GET', '/api/wm/templates'); ok(r.j.length === 1, 'template listed');
  r = await a('PUT', '/api/wm/settings', { pane: 'off', undo: 10, signature: '<b>KC LEGAL</b>' }); r = await a('GET', '/api/wm/status'); ok(r.j.settings.pane === 'off' && r.j.settings.undo === 10 && r.j.settings.signature === '<b>KC LEGAL</b>', 'personal mail settings');
  // access
  const anon = client(); r = await anon('GET', '/api/wm/folders'); ok(r.s === 401, 'sign-in needed');
  AI.setSvcFirm(t, 'mailout', false); const nf = new FormData(); nf.append('to', 'a@b.com'); nf.append('subject', 'x'); r = await a('POST', '/api/wm/send', nf); ok(r.s === 400 && /not active/.test(r.j.error), 'sending switched off by Super Admin is respected');
  console.log(`webmail: ${pass} passed, ${fail} failed`);
  srv.close(); imap.close(); smtp.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
