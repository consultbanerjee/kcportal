'use strict';
/* Release 79x: the Mail screen opens at once from what the portal keeps, then brings itself up to date.
   (a) the first list and the folders are answered from the database (portal inbox copy, kept lists) without touching the mail server, even when it is down
   (b) fresh=1 reads the mail server and renews what is kept; new mail fetched by the timer shows at the top at once
   (c) marking, moving and deleting correct the kept lists on the spot     (d) a mail read ahead opens without the mail server; marking as read follows behind
   (e) what is kept survives a restart (database)     (f) firms stay apart     (g) plain code, no AI
   Run: node test/mailfast.js */
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-79x-'));
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const root = path.join(__dirname, '..'), rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const app = require('../server'); const { db } = require('../db'); const AI = require('../aicore');
const WM = require('../routes/webmail'), H = require('../lib/mailhub');
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body) => { const h = { cookie, 'X-Requested-With': 'kcportal' }; let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const tx = await r.text(); let j = null; try { j = JSON.parse(tx); } catch (e) { /* not json */ } return { s: r.status, j, tx }; }; }
const signup = async (c, email, pw) => { const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };
const OPS = { n: 0, flag: 0 };   // how often the stand-in mail server was touched
const wait = (ms) => new Promise((z) => setTimeout(z, ms));
// ---- stand-in mail servers: one mailbox per login name ----
const boxes = {};
const boxOf = (user) => (boxes[user] = boxes[user] || { INBOX: [], Sent: [], Drafts: [], uidv: 7, next: 1, down: false });
const putMail = (user, from, subject) => { const st = boxOf(user), uid = st.next++; st.INBOX.push({ uid, raw: Buffer.from(`From: ${from}\r\nTo: ${user}\r\nSubject: ${subject}\r\nMessage-ID: <${uid}.${subject.replace(/\W+/g, '')}@x.test>\r\nDate: Thu, 24 Dec 2026 10:00:00 +0530\r\n\r\nText of ${subject}\r\n`), flags: new Set() }); return uid; };
function fakeImap(c) {
  const st = boxOf(c.imap.user); let cur = 'INBOX';
  const env = (raw) => { const h = String(raw).split(/\r?\n\r?\n/)[0], g = (k) => ((new RegExp('^' + k + ':[ \\t]*(.*)$', 'im').exec(h) || [])[1] || '').trim(); const f = g('from'), m = /<([^>]+)>/.exec(f);
    return { from: [{ name: m ? f.replace(/<[^>]+>/, '').replace(/"/g, '').trim() : '', address: m ? m[1] : f }], to: [{ address: g('to') }], messageId: g('message-id'), subject: g('subject'), date: new Date(g('date') || Date.now()) }; };
  const cl = { usable: true, mailbox: { exists: 0 },
    list: async () => { OPS.n++; if (st.down) throw new Error('connection refused'); return [{ path: 'INBOX', name: 'INBOX', flags: new Set() }, { path: 'Sent', name: 'Sent', specialUse: '\\Sent', flags: new Set() }, { path: 'Drafts', name: 'Drafts', specialUse: '\\Drafts', flags: new Set() }]; },
    getMailboxLock: async (p) => { OPS.n++; if (st.down) throw new Error('connection refused'); cur = p; cl.mailbox = { path: p, exists: (st[p] || []).length, uidValidity: BigInt(st.uidv), uidNext: st.next }; return { release() {} }; },
    append: async (p, raw, flags) => { if (st.down) throw new Error('connection refused'); const uid = st.next++; (st[p] = st[p] || []).push({ uid, raw: Buffer.from(raw), flags: new Set(flags || []) }); return { uid }; },
    search: async () => (st[cur] || []).map((m) => m.uid),
    fetch: (range, q, o) => (async function* () { const all = st[cur] || []; let pickd;
      if (o && o.uid) { const want = String(range).split(',').map(Number); pickd = all.filter((x) => want.includes(x.uid)); } else { const [lo, hi] = String(range).split(':').map(Number); pickd = all.slice(lo - 1, hi || lo); }
      for (const m of pickd) yield { uid: m.uid, envelope: env(m.raw), flags: m.flags, size: m.raw.length, internalDate: new Date(), bodyStructure: {}, source: m.raw }; })(),
    fetchOne: async (u) => { const m = (st[cur] || []).find((x) => x.uid === +u); return m ? { uid: m.uid, source: m.raw, flags: m.flags } : null; },
    messageFlagsAdd: async (u, fl) => { OPS.flag++; (st[cur] || []).forEach((m) => { if (String(u).split(',').map(Number).includes(m.uid)) fl.forEach((x) => m.flags.add(x)); }); }, messageFlagsRemove: async () => {}, messageMove: async () => {}, messageDelete: async () => {}, mailboxCreate: async () => {}, noop: async () => {}, logout: async () => {}, close() {} };
  return cl;
}
WM.setImap(async (c) => fakeImap(c)); H.setImap(async (c) => fakeImap(c));

(async () => {
  const a = client(), sa = client(), b = client();
  await signup(a, 'kclegal.in@gmail.com', 'StrongPass123'); await signup(sa, 'consultbanerjee@gmail.com', 'StrongPass123');
  let r = await sa('POST', '/api/platform/firms', { name: 'Second Chambers', prefix: 'SC', admin_name: 'Tara', admin_email: 'tara@test.in' }); const f2 = r.j.id; await signup(b, 'tara@test.in', 'StrongPass123');
  const f1 = db.prepare("SELECT tenant_id t FROM users WHERE email='kclegal.in@gmail.com'").get().t;
  const setBox = (t, user) => { for (const k of ['imap', 'smtp']) { AI.setS(t, `mail_${k}_host`, k + '.x.test'); AI.setS(t, `mail_${k}_user`, user); AI.setSecret(t, `mail_${k}_pass`, 'pw'); } };
  setBox(f1, 'office@a.test'); setBox(f2, 'office@b.test'); await sa('PUT', '/api/platform/services', { id: 'mailout', firm_id: f2, on: true });
  const A = boxOf('office@a.test'), u1 = putMail('office@a.test', 'One <one@x.test>', 'A first'), u2 = putMail('office@a.test', 'two@x.test', 'A second'), u3 = putMail('office@a.test', 'three@x.test', 'A third');
  putMail('office@b.test', 'b1@y.test', 'B only');
  await H.pollFirm(f1, true);   // the timer has read firm A's inbox into the portal; firm B's has not been read yet
  const L1 = '/api/wm/list?folder=INBOX&per=50', subj = (x) => (x.j.items || []).map((y) => y.subject).join('|');

  // (a) first opening: from the portal's copy, the mail server is not touched, not even when it is down
  A.down = true; let n0 = OPS.n;
  r = await a('GET', L1);
  ok(r.s === 200 && r.j.stale === true && subj(r) === 'A third|A second|A first' && r.j.total === 3 && OPS.n === n0, 'the Inbox list opens from the portal copy without the mail server (even while it is down): ' + subj(r));
  ok(r.j.items[0].snippet === 'Text of A third' && r.j.items[2].from[0].name === 'One' && r.j.items[0].seen === false && Array.isArray(r.j.items[0].labels), 'with sender, preview line and unread mark, in the same shape as the usual list');
  r = await a('GET', '/api/wm/folders');
  ok(r.s === 200 && r.j.stale === true && r.j.folders.length === 1 && r.j.folders[0].special === 'inbox' && r.j.folders[0].unseen === 3, 'the folder list answers at once too (Inbox with its unread count) while the mail server is asked behind the screen');
  ok((await a('GET', '/api/wm/status')).s === 200 && (await a('GET', L1 + '&fresh=1')).s === 502 && (await a('GET', L1)).s === 200, 'asking the mail server fails while it is down; the kept list still opens');
  ok((await a('GET', '/api/wm/list?folder=INBOX&q=third')).s === 502, 'a search is always read from the mail server');
  A.down = false;

  // (b) fresh=1 renews what is kept
  r = await a('GET', L1 + '&fresh=1'); ok(r.s === 200 && r.j.stale === undefined && subj(r) === 'A third|A second|A first', 'fresh=1 reads the mail server');
  ok(!!WM.snapGet(f1, 'list', ['INBOX', 1, 50, ''].join('\n')) && db.prepare("SELECT count(*) n FROM wm_snap WHERE tenant_id=? AND kind='list'").get(f1).n === 1, 'and keeps that list in the database');
  r = await a('GET', '/api/wm/folders?fresh=1'); ok(r.s === 200 && !r.j.stale && r.j.folders.length === 3 && !!WM.snapGet(f1, 'folders', ''), 'the full folder list is kept as well');
  n0 = OPS.n; r = await a('GET', '/api/wm/folders'); ok(r.j.folders.length === 3 && OPS.n === n0, 'the next opening has all folders at once');
  const u4 = putMail('office@a.test', 'four@x.test', 'A fourth'); await H.pollFirm(f1, true); n0 = OPS.n;
  r = await a('GET', L1); ok(r.j.stale && subj(r) === 'A fourth|A third|A second|A first' && r.j.total === 4 && OPS.n === n0, 'mail fetched by the timer is at the top of the list on opening, before the mail server is asked');
  // a mail removed elsewhere (phone, other program) leaves the portal copy on the next fresh read
  A.INBOX = A.INBOX.filter((m) => m.uid !== u1); r = await a('GET', L1 + '&fresh=1');
  ok(subj(r) === 'A fourth|A third|A second' && H.indexItems(f1, 50).items.length === 3 && subj(await a('GET', L1)) === 'A fourth|A third|A second', 'a mail deleted elsewhere drops out of the portal copy at the next fresh read');

  // (c) changes made on the screen correct the kept list on the spot
  r = await a('POST', '/api/wm/flags', { folder: 'INBOX', uids: [u3], seen: true, flagged: true }); A.down = true;
  r = await a('GET', L1); let it = r.j.items.find((x) => x.uid === u3);
  ok(r.s === 200 && it.seen === true && it.flagged === true && r.j.items.find((x) => x.uid === u2).seen === false && H.indexItems(f1, 50).items.find((x) => x.uid === u3).seen === true, 'marking as read and starring shows in the kept list at once');
  A.down = false; r = await a('POST', '/api/wm/delete', { folder: 'INBOX', uids: [u2] }); A.down = true;
  r = await a('GET', L1); ok(r.s === 200 && subj(r) === 'A fourth|A third' && r.j.total === 2, 'a deleted mail is gone from the kept list at once: ' + subj(r));
  r = await a('GET', '/api/wm/folders'); ok(r.s === 200 && r.j.folders.length === 3, 'after a change the folders still answer at once (counts follow behind)');
  A.down = false; A.INBOX = A.INBOX.filter((m) => m.uid !== u2); await wait(60);

  // (d) a mail read ahead opens without the mail server; marking as read follows behind
  r = await a('GET', `/api/wm/msg?folder=INBOX&uid=${u4}&peek=1`); ok(r.s === 200 && r.j.subject === 'A fourth' && r.j.seen === false && !A.INBOX.find((m) => m.uid === u4).flags.has('\\Seen'), 'reading ahead does not mark the mail as read');
  ok(!!WM.cached(f1, 'INBOX', u4), 'the mail read ahead is kept ready');
  A.down = true; n0 = OPS.n; const t0 = Date.now(); r = await a('GET', `/api/wm/msg?folder=INBOX&uid=${u4}`);
  ok(r.s === 200 && r.j.subject === 'A fourth' && /Text of A fourth/.test(r.j.text) && r.j.seen === true, 'it then opens without waiting for the mail server (' + (Date.now() - t0) + ' ms, mail server down)');
  ok((await a('GET', `/api/wm/html?folder=INBOX&uid=${u4}`)).s === 200, 'and so does its formatted view');
  ok((await a('GET', L1)).j.items.find((x) => x.uid === u4).seen === true, 'the kept list shows it as read at once');
  A.down = false; const fl0 = OPS.flag; r = await a('GET', `/api/wm/msg?folder=INBOX&uid=${u3}`); await wait(80);
  ok(r.s === 200 && OPS.flag === fl0, 'an already read mail needs no mark');
  A.INBOX.find((m) => m.uid === u4).flags.delete('\\Seen'); db.prepare("DELETE FROM wm_snap WHERE tenant_id=?").run(f1);
  const u5 = putMail('office@a.test', 'five@x.test', 'A fifth'); r = await a('GET', `/api/wm/msg?folder=INBOX&uid=${u5}`); await wait(80);
  ok(r.s === 200 && r.j.seen === true && A.INBOX.find((m) => m.uid === u5).flags.has('\\Seen'), 'opening an unread mail answers first and marks it as read on the mail server just after');

  // (e) what is kept is in the database: after a restart the screen still opens at once
  await a('GET', L1 + '&fresh=1'); await a('GET', '/api/wm/folders?fresh=1'); global.__wmFC.clear(); A.down = true; n0 = OPS.n;
  r = await a('GET', '/api/wm/folders'); const r2 = await a('GET', L1);
  ok(r.s === 200 && r.j.stale && r.j.folders.length === 3 && r2.s === 200 && r2.j.stale && r2.j.items.length === 3 && OPS.n - n0 <= 1, 'with the memory of the process empty (as after a restart) folders and list open from the database');
  A.down = false;

  // (f) firms stay apart
  r = await b('GET', L1); ok(r.s === 200 && subj(r) === 'B only' && !/A f|A t|A s/.test(r.tx), 'firm B, with nothing kept yet, reads its own mailbox and sees only its own mail');
  ok(db.prepare("SELECT count(*) n FROM wm_snap WHERE tenant_id=?").get(f2).n === 1 && subj(await b('GET', L1)) === 'B only' && !/B only/.test((await a('GET', L1)).tx), 'each firm has its own kept lists; neither is ever given the other');
  ok((await b('GET', `/api/wm/msg?folder=INBOX&uid=${u5}`)).j.subject !== 'A fifth', 'a mail kept ready for firm A is not opened by its number from firm B');
  await sa('PUT', `/api/platform/firms/${f2}/mailbox`, { on: false }); ok((await b('GET', L1)).s === 403 && (await b('GET', '/api/wm/folders')).s === 403, 'with the firm mailbox switched off nothing kept is served');

  // (g) the screen code and the rules
  const v = rd('private/views-mail.js'), w = rd('routes/webmail.js');
  ok(/function wmPrefetch\(\)/.test(v) && /peek: 1/.test(v) && /if \(r\.stale\) \{ r = await GET\(url \+ '&fresh=1'\)/.test(v) && /WM\.lc = WM\.lc \|\| new Map\(\)/.test(v), 'the screen draws what is kept, asks again, and reads the first mails ahead');
  ok(!/await Promise\.all\(\[fl, wmLoadList\(\)\]\)/.test(v), 'the list no longer waits for the folder list');
  ok(!/localStorage|sessionStorage|indexedDB/.test(v), 'no mail is kept in the browser storage of the computer');
  ok(!/x-wm-bg/.test(w) && /CACHE_N = 200/.test(w), 'the old self-call is gone; more opened mails are kept ready');
  ok(!/AI\.call\(|anthropic|openai|gemini/i.test(rd('lib/mailhub.js')) && !/AI\.call\(/.test(w.slice(w.indexOf('79x: the last folder list'), w.indexOf('/* ---------- scheduled sending'))), 'plain code: no AI in the list, folder or read-ahead path');

  console.log(`mailfast (79x): ${pass} passed, ${fail} failed`);
  srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
