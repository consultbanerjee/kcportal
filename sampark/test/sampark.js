'use strict';
/* Sampark service test (releases 79u and 79v). Boots the service in a temporary data folder with a stand-in portal and a stand-in
   cloud storage (both in this process), then checks the chat features and the security rules.
   Run from the kcportal folder:   NODE_OPTIONS="--require /tmp/shim/sq.js --no-warnings" node sampark/test/sampark.js
   Needs the packages express, bcryptjs, better-sqlite3 (or the shim) and ws. If ws is not installed beside the service,
   put it anywhere and point SAMPARK_TEST_MODULES at that node_modules folder (default /tmp/spk-ws/node_modules):
     npm install --prefix /tmp/spk-ws ws@8 */
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), zlib = require('zlib');
const { spawn } = require('child_process');
const APP = path.join(__dirname, '..'), EXTRA = process.env.SAMPARK_TEST_MODULES || '/tmp/spk-ws/node_modules';
const NODE_PATH = [EXTRA, path.join(APP, 'node_modules'), path.join(APP, '..', 'node_modules'), process.env.NODE_PATH || ''].filter(Boolean).join(path.delimiter);
process.env.NODE_PATH = NODE_PATH; require('module').Module._initPaths();
let WS, bcrypt, DatabaseSync;
try { WS = require('ws'); bcrypt = require('bcryptjs'); ({ DatabaseSync } = require('node:sqlite')); }
catch (e) { console.log('sampark: cannot start, a package is missing (' + e.message.split('\n')[0] + '). See the note at the top of this file.'); process.exit(1); }

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sampark-test-')), PORT = 34000 + Math.floor(Math.random() * 900), FAKE = PORT + 1;
const B = 'http://127.0.0.1:' + PORT + '/';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- stand-in portal and cloud storage ----------
const cloud = {}, binned = [], pushed = []; let fid = 0;
const PEOPLE = { s1: [{ id: 11, name: 'Staff One', role: 'staff', phone: '9000000011' }, { id: 5, name: 'Home Firm' }], s2: [{ id: 12, name: 'Staff Two', role: 'advocate', phone: '9000000012' }, { id: 5, name: 'Home Firm' }],
  x1: [{ id: 21, name: 'Look Alike', role: 'admin', phone: '9000000021' }, { id: 9, name: 'home-firm' }], c1: [{ id: 31, name: 'Client One', role: 'client', phone: '9000000031' }, { id: 5, name: 'Home Firm' }] };
const fake = http.createServer((q, s) => {
  const u = new URL(q.url, 'http://x'), ch = []; q.on('data', (c) => ch.push(c)); q.on('end', () => {
    const b = Buffer.concat(ch), J = (o, c = 200, h = {}) => { s.writeHead(c, { 'content-type': 'application/json', ...h }); s.end(JSON.stringify(o)); };
    if (u.pathname === '/api/sampark-bridge/drive') return J({ token: 'tk', folder: 'root', exp: Date.now() + 3e6 });
    if (u.pathname === '/api/public/chat/start') return J({ token: 'pt1' });
    if (/\/api\/public\/chat\/.+\/message/.test(u.pathname)) { const t = JSON.parse(b).text; return J({ reply: 'ANSWER: ' + t, booking: /book/.test(t), url: 'https://portal.example/#/book?firm=x', human: /person/.test(t) }); }
    if (u.pathname === '/api/me') { const m = /kc_session=(\w+)/.exec(q.headers.cookie || ''), p = PEOPLE[m && m[1]]; return J(p ? { user: p[0], tenant: { id: p[1].id, name: p[1].name, kind: 'firm' } } : { user: null }); }
    if (u.pathname === '/push/gone') return J({}, 410);
    if (u.pathname.startsWith('/push/')) { pushed.push({ to: u.pathname.slice(6), h: q.headers, body: b }); return J({}, 201); }
    if (u.pathname === '/d/files' && q.method === 'GET') return J({ files: [] });
    if (u.pathname === '/d/files' && q.method === 'POST') return J({ id: 'd' + (++fid) });
    if (u.pathname === '/u/files' && q.method === 'POST') return J({}, 200, { location: 'http://127.0.0.1:' + FAKE + '/u/put/g' + (++fid) });
    if (u.pathname.startsWith('/u/put/')) { const id = u.pathname.split('/').pop(); cloud[id] = b; return J({ id }); }
    if (u.pathname.startsWith('/d/files/') && q.method === 'PATCH') { binned.push(u.pathname.split('/').pop()); return J({}); }
    if (u.pathname.startsWith('/d/files/')) { const f = cloud[u.pathname.split('/').pop()]; if (!f) return J({}, 404); s.writeHead(200, { 'content-length': f.length }); return s.end(f); }
    J({}, 404);
  });
});

// ---------- the service ----------
let child = null, logs = '';
function boot(extra) {
  return new Promise((res, rej) => {
    child = spawn(process.execPath, ['server.js'], { cwd: APP, env: { ...process.env, NODE_PATH, PORT: String(PORT), DATA_DIR: DATA, PORTAL_URL: 'http://127.0.0.1:' + FAKE, DRIVE_API: 'http://127.0.0.1:' + FAKE + '/d', DRIVE_UP: 'http://127.0.0.1:' + FAKE + '/u', SAMPARK_KEY: 'k'.repeat(40), PUSH_ALLOW: '127.0.0.1:' + FAKE, ...(extra || {}) } });
    const t = setTimeout(() => rej(new Error('service did not start:\n' + logs)), 15000);
    const on = (d) => { logs += d; if (/Sampark on/.test(logs)) { clearTimeout(t); res(); } };
    child.stdout.on('data', on); child.stderr.on('data', on); child.on('exit', (c) => { if (c) rej(new Error('service stopped (' + c + '):\n' + logs)); });
  });
}
const stop = () => new Promise((r) => { if (!child) return r(); child.on('exit', r); child.kill(); child = null; logs = ''; });
async function r(method, p, body, tok, h) {
  const raw = Buffer.isBuffer(body);
  const x = await fetch(B + 'api/' + p, { method, headers: { ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...(raw ? { 'content-type': 'application/octet-stream' } : {}), ...(tok ? { authorization: 'Bearer ' + tok } : {}), ...(h || {}) }, body: body ? (raw ? body : JSON.stringify(body)) : undefined });
  const t = await x.text(); let j; try { j = JSON.parse(t); } catch (e) { j = t; }
  return { s: x.status, j, h: x.headers };
}
async function live(tok, sid) {
  const t = (await r('POST', 'ws-ticket', sid ? { sid } : null, tok)).j.ticket, ev = [];
  const ws = new WS('ws://127.0.0.1:' + PORT + '/ws?ticket=' + t); ws.on('message', (d) => ev.push(JSON.parse(d)));
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  await sleep(120);
  return { ws, ev, of: (k) => ev.filter((e) => e.t === k), close: async () => { ws.close(); await sleep(150); } };
}
// what a browser does with a notification: open it with the device's own key (RFC 8291)
const crypto = require('crypto'), b64u = (b) => Buffer.from(b).toString('base64url');
function device() { const e = crypto.createECDH('prime256v1'); e.generateKeys(); const auth = crypto.randomBytes(16); return { e, auth, keys: { p256dh: b64u(e.getPublicKey()), auth: b64u(auth) } }; }
function openPush(body, dev) {
  const salt = body.subarray(0, 16), n = body[20], as = body.subarray(21, 21 + n), ct = body.subarray(21 + n), ua = dev.e.getPublicKey();
  const ikm = Buffer.from(crypto.hkdfSync('sha256', dev.e.computeSecret(as), dev.auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)), nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
  const p = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]); return JSON.parse(p.subarray(0, p.lastIndexOf(2)).toString());
}
const refused = (url) => new Promise((res) => { const ws = new WS(url); ws.on('open', () => { ws.close(); res(false); }); ws.on('error', () => res(true)); });
const sql = (fn) => { const d = new DatabaseSync(path.join(DATA, 'sampark.db')); try { return fn(d); } finally { d.close(); } };
async function sendFile(tok, conv, name, buf, extra, hdr) {
  const st = await r('POST', 'convs/' + conv + '/uploads', { name, size: buf.length, mime: (extra && extra.mime) || 'application/octet-stream', ...(extra || {}) }, tok, hdr);
  if (st.s !== 200) return st;
  const pc = await r('PUT', 'uploads/' + st.j.id + '?offset=0', buf, tok); await sleep(500);
  return pc;
}
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(600, 1)]), PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2000, 32)]);
const THUMB = 'data:image/jpeg;base64,' + JPEG.toString('base64');

(async () => {
  // 0. a database as release 79t left it (old columns only): it must open and keep its chats
  sql((d) => {
    d.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, portal_uid INTEGER UNIQUE, name TEXT NOT NULL, phone TEXT UNIQUE, email TEXT, pass TEXT, firm TEXT, role TEXT, site TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP, last_seen TEXT);
      CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires TEXT NOT NULL);
      CREATE TABLE convs (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL, site TEXT, bot INTEGER DEFAULT 0, portal_tok TEXT, last_text TEXT, updated TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE msgs (id INTEGER PRIMARY KEY, conv INTEGER NOT NULL, sender INTEGER NOT NULL, type TEXT NOT NULL DEFAULT 'text', body TEXT, file_id INTEGER, meta TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE reads (conv INTEGER NOT NULL, user_id INTEGER NOT NULL, last INTEGER NOT NULL, PRIMARY KEY(conv,user_id));
      CREATE TABLE files (id INTEGER PRIMARY KEY, token TEXT NOT NULL, name TEXT, mime TEXT, size INTEGER, conv INTEGER, uploader INTEGER, created TEXT DEFAULT CURRENT_TIMESTAMP, gone INTEGER DEFAULT 0, drive_id TEXT);
      CREATE TABLE uploads (id TEXT PRIMARY KEY, conv INTEGER NOT NULL, user_id INTEGER NOT NULL, name TEXT, mime TEXT, size INTEGER, received INTEGER DEFAULT 0, state TEXT DEFAULT 'open', error TEXT, tries INTEGER DEFAULT 0, created TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE archives (id INTEGER PRIMARY KEY, conv INTEGER NOT NULL, first_id INTEGER, last_id INTEGER, n INTEGER, month TEXT, drive_id TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP);`);
    const h = bcrypt.hashSync('oldpassword', 4);
    d.prepare("INSERT INTO users(id,kind,name,phone,pass) VALUES (1,'app','Old One','919700000001',?),(2,'app','Old Two','919700000002',?)").run(h, h);
    d.exec("INSERT INTO users(id,kind,name) VALUES (3,'bot','KC LEGAL Assistant')");
    d.exec("INSERT INTO convs(id,kind,a,b,last_text) VALUES (1,'direct',1,2,'old three')");
    d.exec("INSERT INTO files(id,token,name,mime,size,conv,uploader,drive_id) VALUES (1,'oldtoken00000000','old.pdf','application/pdf',9,1,1,'gold')");
    d.exec("INSERT INTO msgs(conv,sender,type,body,file_id,created) VALUES (1,1,'text','old one',NULL,'2026-12-20T10:00:00.000Z'),(1,2,'text','old two',NULL,'2026-12-20T10:01:00.000Z'),(1,1,'file','old.pdf',1,'2026-12-20T10:02:00.000Z')");
    d.exec('INSERT INTO reads(conv,user_id,last) VALUES (1,2,1)');
  });
  cloud.gold = Buffer.from('%PDF-old');
  await new Promise((res) => fake.listen(FAKE, res));
  await boot();

  const old1 = (await r('POST', 'login', { phone: '9700000001', password: 'oldpassword' })).j;
  ok(old1.token, 'an account made before this release still signs in');
  let om = (await r('GET', 'convs/1/msgs', null, old1.token)).j;
  ok(om.msgs.length === 3 && om.msgs[0].body === 'old one' && om.peer.read === 1 && om.peer.delivered === 1, 'old chat opens; the old read mark became the ticks (' + JSON.stringify(om.peer) + ')');
  const of = om.msgs[2].file; ok(of && /^api\/files\/1\/\d+\.[a-f0-9]{32}$/.test(of.url), 'an old file gets a signed link');
  ok((await fetch(B + of.url)).status === 200, 'old file downloads with the signed link');
  ok((await fetch(B + 'api/files/1/oldtoken00000000')).status === 403, 'the old never-expiring file link no longer works');
  ok(sql((d) => d.prepare("SELECT name FROM users WHERE kind='bot'").get().name) === 'Assistant', 'the assistant account no longer carries a firm name');

  // 1. accounts
  const A = (await r('POST', 'register', { name: 'Asha <img src=x onerror=alert(1)>', phone: '9811111111', password: 'password1' })).j;
  const Bm = (await r('POST', 'register', { name: 'Bimal', phone: '9822222222', password: 'password2' })).j;
  const C = (await r('POST', 'register', { name: 'Chandan', phone: '9833333333', password: 'password3' })).j;
  ok(A.token && Bm.token && C.token, 'three people register');
  ok((await r('POST', 'register', { name: 'x', phone: '9811111111', password: 'password1' })).s === 409, 'a number registers once');
  ok((await r('POST', 'login', { phone: '9811111111', password: 'nope' })).s === 401, 'wrong password refused');
  ok((await fetch(B + 'api/me?token=' + A.token)).status === 401, 'SECURITY e: a sign-in token in the address is not accepted');
  ok((await r('GET', 'me', null, A.token)).j.user.id === A.user.id, 'the token works in the header');

  // 2. finding people
  ok((await r('POST', 'convs', { phone: '9899999999' }, A.token)).s === 404, 'unknown number: not on Sampark');
  const cv = (await r('POST', 'convs', { phone: '98222 22222' }, A.token)).j.id; ok(cv > 0, 'chat started by mobile number');
  const leak = await r('POST', 'convs', { user_id: A.user.id }, C.token);
  ok(leak.s === 404 && !JSON.stringify(leak.j).includes('9811111111'), 'SECURITY a: a stranger cannot open a chat by account number (no name or phone leaks)');
  for (let i = 1; i <= 8; i++) ok((await r('POST', 'convs', { user_id: i }, C.token)).s === 404 || i === C.user.id, 'SECURITY a: walking account numbers gives nothing (' + i + ')');
  ok((await r('POST', 'convs', { user_id: Bm.user.id }, A.token)).j.id === cv, 'someone you already chat with can be opened by id');
  ok((await r('GET', 'convs/' + cv + '/msgs', null, C.token)).s === 404 && (await r('POST', 'convs/' + cv + '/msgs', { text: 'x' }, C.token)).s === 404, 'a third person can neither read nor write in the chat');

  // 3. live connection
  ok(await refused('ws://127.0.0.1:' + PORT + '/ws?token=' + A.token), 'SECURITY e: the live connection refuses a sign-in token in its address');
  const tk = (await r('POST', 'ws-ticket', null, A.token)).j.ticket;
  ok(!(await refused('ws://127.0.0.1:' + PORT + '/ws?ticket=' + tk)), 'a one-time key opens the live connection');
  ok(await refused('ws://127.0.0.1:' + PORT + '/ws?ticket=' + tk), 'the same key does not work twice');
  await sleep(200);

  // 4. sending, ticks, presence
  const la = await live(A.token);
  const m1 = (await r('POST', 'convs/' + cv + '/msgs', { text: 'hello <b>x</b>', cid: 'cid-000001' }, A.token)).j;
  ok(m1.id && m1.body === 'hello <b>x</b>' && m1.cid === 'cid-000001', 'text sent as typed (shown as text, never as page code)');
  const m1b = (await r('POST', 'convs/' + cv + '/msgs', { text: 'hello <b>x</b>', cid: 'cid-000001' }, A.token)).j;
  ok(m1b.id === m1.id && (await r('GET', 'convs/' + cv + '/msgs', null, A.token)).j.msgs.length === 1, 'a resent message (same client id) is stored once');
  let pa = (await r('GET', 'convs/' + cv + '/msgs', null, A.token)).j;
  ok(pa.peer.delivered === 0 && pa.peer.read === 0 && pa.conv.with.online === false, 'receiver offline: one tick, not online');
  ok((await r('GET', 'convs', null, A.token)).j.find((c) => c.id === cv).last_st === 0, 'chat list shows one tick');
  const lb = await live(Bm.token); await sleep(150);
  ok(la.of('rcpt').some((e) => e.conv === cv && e.uid === Bm.user.id && e.delivered === m1.id && e.read === 0), 'receiver comes online: second tick reaches the sender');
  ok(la.of('presence').some((e) => e.uid === Bm.user.id && e.online === true), 'sender is told the receiver is online');
  const bl = (await r('GET', 'convs', null, Bm.token)).j[0]; ok(bl.unread === 1 && bl.last === 'hello <b>x</b>' && bl.with.online === true, 'receiver: unread 1, last message, sender online');
  await r('POST', 'convs/' + cv + '/read', { last: 99999 }, Bm.token); await sleep(100);
  ok(la.of('rcpt').some((e) => e.uid === Bm.user.id && e.read === m1.id), 'receiver reads: blue ticks reach the sender (a made-up number is cut to the real last message)');
  ok((await r('GET', 'convs', null, A.token)).j.find((c) => c.id === cv).last_st === 2 && (await r('GET', 'convs', null, Bm.token)).j[0].unread === 0, 'chat list: blue ticks for the sender, unread 0 for the receiver');
  const m2 = (await r('POST', 'convs/' + cv + '/msgs', { text: 'second' }, A.token)).j; await sleep(120);
  ok(lb.of('msg').some((e) => e.m.id === m2.id) && la.of('rcpt').some((e) => e.delivered === m2.id), 'receiver online: message arrives live and is marked delivered at once');
  await r('POST', 'convs/' + cv + '/typing', null, A.token); await sleep(80);
  ok(lb.of('typing').some((e) => e.uid === A.user.id), 'typing is shown to the other side');
  await lb.close();
  const off = la.of('presence').filter((e) => e.uid === Bm.user.id).pop(); ok(off && off.online === false && off.last_seen, 'receiver leaves: sender gets last seen');

  // 5. reply, forward, contact, location
  const m3 = (await r('POST', 'convs/' + cv + '/msgs', { text: 'my answer', reply_to: m1.id }, Bm.token)).j;
  ok(m3.meta && m3.meta.q && m3.meta.q.id === m1.id && m3.meta.q.text === 'hello <b>x</b>' && m3.meta.q.sender === A.user.id, 'reply carries the quoted message');
  const cvAC = (await r('POST', 'convs', { phone: '9833333333' }, A.token)).j.id;
  const fw = await r('POST', 'forward', { ids: [m3.id, m1.id], to: [cvAC] }, A.token);
  const acm = (await r('GET', 'convs/' + cvAC + '/msgs', null, C.token)).j.msgs;
  ok(fw.j.sent === 2 && acm.length === 2 && acm[0].body === 'hello <b>x</b>' && acm[0].fwd === true && acm[1].fwd === true && !acm[1].meta, 'forward: in order, marked forwarded, quote not carried');
  ok((await r('POST', 'forward', { ids: [m1.id], to: [cv] }, C.token)).s === 404, 'a message from a chat you are not in cannot be forwarded');
  ok((await r('POST', 'forward', { ids: [acm[0].id], to: [cv] }, C.token)).s === 404, 'nor forwarded into a chat you are not in');
  const ct = (await r('POST', 'convs/' + cv + '/msgs', { type: 'contact', name: 'Ravi', phone: '9844444444' }, A.token)).j;
  ok(ct.type === 'contact' && ct.meta.phone === '919844444444', 'contact card');
  const lo = (await r('POST', 'convs/' + cv + '/msgs', { type: 'location', lat: 22.5726, lng: 88.3639 }, A.token)).j;
  ok(lo.type === 'location' && lo.meta.lat === 22.5726 && (await r('POST', 'convs/' + cv + '/msgs', { type: 'location', lat: 222, lng: 1 }, A.token)).s === 400, 'location shared; impossible place refused');

  // 6. edit and delete
  const lb2 = await live(Bm.token);
  const ed = await r('PUT', 'convs/' + cv + '/msgs/' + m2.id, { text: 'second (corrected)' }, A.token); await sleep(80);
  ok(ed.j.body === 'second (corrected)' && ed.j.edited && lb2.of('edit').some((e) => e.m.id === m2.id && e.m.edited), 'edit within 15 minutes: text changes, marked edited, the other side is told');
  ok((await r('PUT', 'convs/' + cv + '/msgs/' + m2.id, { text: 'x' }, Bm.token)).s === 404, 'only the sender can edit');
  ok((await r('PUT', 'convs/' + cv + '/msgs/' + ct.id, { text: 'x' }, A.token)).s === 400, 'only text can be edited');
  sql((d) => d.prepare('UPDATE msgs SET created=? WHERE id=?').run(new Date(Date.now() - 16 * 60000).toISOString(), m2.id));
  ok((await r('PUT', 'convs/' + cv + '/msgs/' + m2.id, { text: 'late' }, A.token)).s === 403, 'edit after 15 minutes refused');
  ok((await r('POST', 'convs/' + cv + '/msgs/' + m1.id + '/delete', {}, Bm.token)).j.ok, 'delete for me');
  ok(!(await r('GET', 'convs/' + cv + '/msgs', null, Bm.token)).j.msgs.some((m) => m.id === m1.id) && (await r('GET', 'convs/' + cv + '/msgs', null, A.token)).j.msgs.some((m) => m.id === m1.id), 'gone for me only; the other person still has it');
  ok((await r('POST', 'convs/' + cv + '/msgs/' + m3.id + '/delete', { all: true }, A.token)).s === 404, 'delete for everyone: only your own message');
  const dl = await r('POST', 'convs/' + cv + '/msgs/' + lo.id + '/delete', { all: true }, A.token); await sleep(80);
  const dm = (await r('GET', 'convs/' + cv + '/msgs', null, Bm.token)).j.msgs.find((m) => m.id === lo.id);
  ok(dl.j.all && dm.deleted === true && dm.body === '' && !dm.meta && lb2.of('del').some((e) => e.id === lo.id), 'delete for everyone: a placeholder stays, content gone, the other side is told');
  ok((await r('GET', 'convs', null, A.token)).j.find((c) => c.id === cv).last === 'This message was deleted', 'chat list shows "This message was deleted"');
  sql((d) => d.prepare('UPDATE msgs SET created=? WHERE id=?').run(new Date(Date.now() - 61 * 60000).toISOString(), ct.id));
  ok((await r('POST', 'convs/' + cv + '/msgs/' + ct.id + '/delete', { all: true }, A.token)).s === 403, 'delete for everyone after 1 hour refused');
  await lb2.close();

  // 7. files
  const up = await sendFile(A.token, cv, '../../photo.jpg', JPEG, { mime: 'image/jpeg', caption: 'the deed page', thumb: THUMB, w: 800, h: 600, cid: 'cid-file-01', reply_to: m3.id });
  ok(up.j.saving === true, 'file sent in pieces');
  let fm = (await r('GET', 'convs/' + cv + '/msgs', null, Bm.token)).j.msgs.find((m) => m.type === 'file');
  ok(fm && fm.file.name === '.._.._photo.jpg' && fm.meta.cap === 'the deed page' && fm.meta.thumb === THUMB && fm.meta.q.id === m3.id && fm.cid === 'cid-file-01', 'photo message: safe name, caption, small preview, quote');
  ok(fs.readdirSync(path.join(DATA, 'tmp')).length === 0 && Object.keys(cloud).length >= 2, 'the server keeps no copy once the file is stored');
  const g1 = await fetch(B + fm.file.url); ok(g1.status === 200 && g1.headers.get('content-type') === 'image/jpeg' && /sandbox/.test(g1.headers.get('content-security-policy')) && (await g1.arrayBuffer()).byteLength === JPEG.length, 'download through the signed link');
  const [fp, ft] = [fm.file.url.slice(0, fm.file.url.lastIndexOf('/') + 1), fm.file.url.split('/').pop()], [fe, fs_] = ft.split('.');
  ok((await fetch(B + fp + (+fe + 999999) + '.' + fs_)).status === 403 && (await fetch(B + fp + fe + '.' + 'a'.repeat(32))).status === 403 && (await fetch(B + fp + '1.' + fs_)).status === 403, 'SECURITY e: a changed, guessed or expired file link is refused');
  ok((await fetch(B + fm.file.url + '?dl=1')).headers.get('content-disposition').startsWith('attachment'), 'download button saves the file');
  const html = await sendFile(A.token, cv, 'page.html', Buffer.from('<script>alert(1)</script>'), { mime: 'text/html' });
  const hm = (await r('GET', 'convs/' + cv + '/msgs', null, A.token)).j.msgs.filter((m) => m.type === 'file').pop(), hg = await fetch(B + hm.file.url);
  ok(html.s === 200 && hg.headers.get('content-type') === 'application/octet-stream' && hg.headers.get('content-disposition').startsWith('attachment'), 'a web page sent as a file is only ever downloaded, never opened');
  ok((await r('POST', 'convs/' + cv + '/uploads', { name: 'a.bin', size: 2e9 }, A.token)).s === 413, 'over 1 GB refused');
  const delF = await r('POST', 'convs/' + cv + '/msgs/' + hm.id + '/delete', { all: true }, A.token); await sleep(150);
  ok(delF.j.all && binned.length === 1 && (await fetch(B + hm.file.url)).status === 404, 'delete for everyone removes the file too');
  await r('POST', 'forward', { ids: [fm.id], to: [cvAC] }, Bm.token).then(() => 0); // B is not in A-C: refused, nothing sent
  const ffw = await r('POST', 'forward', { ids: [fm.id], to: [cvAC] }, A.token);
  ok(ffw.j.sent === 1 && (await r('GET', 'convs/' + cvAC + '/msgs', null, C.token)).j.msgs.pop().file.name === '.._.._photo.jpg', 'a file can be forwarded without sending it again');

  // 8. block
  const lb3 = await live(Bm.token), la0 = la.ev.length;
  ok((await r('POST', 'blocks', { user_id: C.user.id }, Bm.token)).s === 404, 'you can block only someone you have a chat with');
  ok((await r('POST', 'blocks', { user_id: A.user.id }, Bm.token)).j.blocked === true && (await r('GET', 'blocks', null, Bm.token)).j[0].id === A.user.id, 'block');
  const unreadBefore = (await r('GET', 'convs', null, Bm.token)).j.find((c) => c.id === cv).unread;
  const hb = (await r('POST', 'convs/' + cv + '/msgs', { text: 'are you there' }, A.token)); await sleep(120);
  ok(hb.s === 200 && hb.j.hold === true && !lb3.of('msg').some((e) => e.m.id === hb.j.id), 'blocked sender: the message stays with them, the receiver gets nothing');
  ok(!(await r('GET', 'convs/' + cv + '/msgs', null, Bm.token)).j.msgs.some((m) => m.id === hb.j.id) && (await r('GET', 'convs', null, Bm.token)).j.find((c) => c.id === cv).unread === unreadBefore, 'not in the receiver\'s chat, not counted as unread');
  const av = (await r('GET', 'convs/' + cv + '/msgs', null, A.token)).j;
  ok(av.msgs.some((m) => m.id === hb.j.id) && av.peer.delivered < hb.j.id && av.conv.with.online === false && av.conv.with.last_seen === null && av.conv.with.photo === null, 'blocked sender sees one tick and no online, last seen or photo');
  await r('POST', 'convs/' + cv + '/typing', null, A.token); await sleep(80);
  ok(!lb3.ev.slice(-3).some((e) => e.t === 'typing' && e.uid === A.user.id), 'typing from a blocked person is not shown');
  ok((await r('POST', 'convs/' + cv + '/msgs', { text: 'x' }, Bm.token)).s === 403, 'you cannot write to someone you blocked until you unblock');
  ok((await r('POST', 'blocks', { user_id: A.user.id, on: false }, Bm.token)).j.blocked === false, 'unblock');
  const ab = (await r('POST', 'convs/' + cv + '/msgs', { text: 'back again' }, A.token)).j; await sleep(100);
  ok(!ab.hold && lb3.of('msg').some((e) => e.m.id === ab.id) && !(await r('GET', 'convs/' + cv + '/msgs', null, Bm.token)).j.msgs.some((m) => m.id === hb.j.id), 'after unblocking new messages arrive; the held one never does');
  ok(la.ev.length > la0, 'sender kept receiving live events');
  await lb3.close();

  // 9. mute, archive, pin
  ok((await r('PUT', 'convs/' + cv + '/prefs', { muted: true, archived: true }, Bm.token)).j.archived === true, 'mute + archive');
  let bc = (await r('GET', 'convs', null, Bm.token)).j.find((c) => c.id === cv); ok(bc.muted && bc.archived && !bc.pinned && !(await r('GET', 'convs', null, A.token)).j.find((c) => c.id === cv).archived, 'each person has their own settings');
  await r('POST', 'convs/' + cv + '/msgs', { text: 'wake up' }, A.token);
  bc = (await r('GET', 'convs', null, Bm.token)).j.find((c) => c.id === cv); ok(!bc.archived && bc.muted, 'a new message brings an archived chat back; mute stays');
  const extra = []; for (const p of ['9700000001', '9833333333', '9000000099']) { const x = await r('POST', 'convs', { phone: p }, Bm.token); if (x.j.id) extra.push(x.j.id); }
  const kc = (await r('POST', 'convs/site/kclegal', null, Bm.token)).j.id;
  const pins = []; for (const id of [cv, ...extra, kc]) pins.push((await r('PUT', 'convs/' + id + '/prefs', { pinned: true }, Bm.token)).s);
  ok(pins.join() === '200,200,200,400', 'up to 3 pinned chats (' + pins.join() + ')');
  ok((await r('PUT', 'convs/' + cv + '/prefs', { pinned: true }, C.token)).s === 404, 'settings only on your own chats');

  // 10. profile
  ok((await r('PUT', 'me', { about: 'Advocate, Calcutta High Court', name: 'Bimal Roy' }, Bm.token)).j.user.about === 'Advocate, Calcutta High Court', 'about text');
  ok((await r('PUT', 'me/photo', Buffer.from('<svg onload=alert(1)>'.repeat(10)), Bm.token)).s === 400, 'profile photo must be a real JPEG');
  const ph = (await r('PUT', 'me/photo', JPEG, Bm.token)).j.user.photo; ok(/^api\/avatar\/\d+\/1\.[a-f0-9]{32}$/.test(ph), 'profile photo saved');
  const pg = await fetch(B + ph); ok(pg.status === 200 && pg.headers.get('content-type') === 'image/jpeg' && (await pg.arrayBuffer()).byteLength === JPEG.length, 'photo served');
  ok((await fetch(B + ph.replace(/\.[a-f0-9]{32}$/, '.' + 'b'.repeat(32)))).status === 404, 'photo link cannot be guessed');
  const wb = (await r('GET', 'convs/' + cv + '/msgs', null, A.token)).j.conv.with; ok(wb.name === 'Bimal Roy' && wb.about === 'Advocate, Calcutta High Court' && wb.photo === ph, 'the other person sees name, about and photo');
  ok((await r('DELETE', 'me/photo', null, Bm.token)).j.user.photo === null && (await fetch(B + ph)).status === 404, 'photo removed');

  // 11. website visitor
  const O = { origin: 'https://kclegal.us' };
  ok((await r('POST', 'guest', { site: 'kclegal' })).s === 403, 'SECURITY d: a visitor chat without a website name is refused');
  ok((await r('POST', 'guest', { site: 'kclegal' }, null, { origin: 'https://evil.example' })).s === 403, 'SECURITY d: an unapproved website is refused');
  const g = (await r('POST', 'guest', { site: 'kclegal' }, null, O)).j; ok(g.token && g.conv, 'visitor chat from an approved website');
  ok((await r('POST', 'guest', { site: 'kclegal' }, null, { origin: 'http://127.0.0.1:' + PORT })).s === 200, 'Sampark\'s own product page may open a visitor chat');
  const lg = await live(g.token);
  const gm = (await r('POST', 'convs/' + g.conv + '/msgs', { text: 'I want to book' }, g.token)).j; await sleep(500);
  const gt = (await r('GET', 'convs/' + g.conv + '/msgs', null, g.token)).j;
  ok(gt.msgs.length === 3 && gt.msgs[1].bot && gt.msgs[1].sender_name === 'KC LEGAL Assistant' && gt.msgs[1].body === 'ANSWER: I want to book' && gt.msgs[2].type === 'booking' && gt.msgs[2].meta.url, 'assistant answers first and offers booking; its name comes from the site settings');
  ok(gt.peer.read >= gm.id && lg.of('rcpt').some((e) => e.read >= gm.id), 'visitor sees blue ticks when the assistant has taken the message');
  ok((await r('GET', 'site/kclegal')).j.bot_name === 'KC LEGAL Assistant' && (await r('GET', 'site/kclegal')).j.max_file === 25 * 1024 * 1024 && (await r('GET', 'sites')).j[0].key === 'kclegal', 'site settings for the widget and product page');
  ok((await r('POST', 'convs', { phone: '9811111111' }, g.token)).s === 403 && (await r('GET', 'contacts', null, g.token)).s === 403 && (await r('POST', 'forward', { ids: [gm.id], to: [g.conv] }, g.token)).s === 403 && (await r('PUT', 'me', { about: 'x' }, g.token)).s === 403, 'a visitor can only use their own office chat');
  ok((await r('GET', 'convs/' + cv + '/msgs', null, g.token)).s === 404, 'a visitor cannot read other chats');
  ok((await r('POST', 'convs/' + g.conv + '/msgs', { type: 'contact', name: 'x', phone: '9811111111', text: 'plain' }, g.token)).j.type === 'text', 'visitors send plain text only');
  ok((await r('POST', 'convs/' + g.conv + '/uploads', { name: 'big.pdf', size: 26 * 1024 * 1024 }, g.token)).s === 413, 'SECURITY c: visitor file over 25 MB refused');
  ok((await r('POST', 'convs/' + g.conv + '/uploads', { name: 'tool.exe', size: 5000 }, g.token)).s === 415 && (await r('POST', 'convs/' + g.conv + '/uploads', { name: 'page.html', size: 5000 }, g.token)).s === 415, 'SECURITY c: visitor may send only listed kinds of file');
  const fakePdf = await sendFile(g.token, g.conv, 'paper.pdf', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(3000, 0)]), {});
  ok(fakePdf.s === 415, 'SECURITY c: a program renamed to .pdf is refused');
  const goodPdf = await sendFile(g.token, g.conv, 'notice.pdf', PDF, { mime: 'application/pdf', caption: 'ignored for visitors' });
  const gf = (await r('GET', 'convs/' + g.conv + '/msgs', null, g.token)).j.msgs.filter((m) => m.type === 'file').pop();
  ok(goodPdf.j.saving && gf && gf.file.name === 'notice.pdf' && !gf.meta, 'a real PDF from a visitor is accepted');
  ok((await r('POST', 'convs/' + g.conv + '/files', Buffer.from('MZ' + 'x'.repeat(50)), g.token, { 'x-file-name': 'a.pdf' })).s === 415, 'the older one-step upload follows the same visitor rules');

  // 12. office inbox, same-name firm, colleagues
  const s1 = (await r('POST', 'portal-session', null, null, { cookie: 'kc_session=s1' })).j, s2 = (await r('POST', 'portal-session', null, null, { cookie: 'kc_session=s2' })).j;
  const x1 = (await r('POST', 'portal-session', null, null, { cookie: 'kc_session=x1' })).j, c1 = (await r('POST', 'portal-session', null, null, { cookie: 'kc_session=c1' })).j;
  ok(s1.user.staff && s2.user.staff && x1.user.staff && !c1.user.staff, 'portal sign-on: staff, another firm, a client');
  ok((await r('POST', 'portal-session', null, null, { cookie: 'kc_session=nobody' })).s === 401, 'no portal session, no Sampark');
  // the firm in the stand-in portal is called "Home Firm": its inbox is separate from the site's inbox "KC LEGAL"
  const homeInbox = sql((d) => d.prepare("SELECT id, tenant_id FROM users WHERE kind='inbox' AND firm='homefirm'").get());
  ok(homeInbox && homeInbox.tenant_id === 5, 'SECURITY f: the firm inbox is tied to the portal firm id on first staff sign-on');
  sql((d) => d.prepare("UPDATE convs SET b=? WHERE id=?").run(homeInbox.id, g.conv));   // put the visitor chat into that firm's inbox
  ok((await r('GET', 'convs', null, s1.token)).j.some((c) => c.id === g.conv && c.inbox), 'staff of the firm see the website chat');
  ok(!(await r('GET', 'convs', null, x1.token)).j.some((c) => c.id === g.conv) && (await r('GET', 'convs/' + g.conv + '/msgs', null, x1.token)).s === 404, 'SECURITY f: staff of another firm with a look-alike name see nothing');
  ok(!(await r('GET', 'convs', null, c1.token)).j.some((c) => c.id === g.conv) && (await r('GET', 'convs/' + g.conv + '/msgs', null, c1.token)).s === 404, 'a client of the firm does not see the office inbox');
  const col = (await r('GET', 'contacts', null, s1.token)).j.colleagues; ok(col.length === 1 && col[0].name === 'Staff Two' && (await r('GET', 'contacts', null, x1.token)).j.colleagues.length === 0, 'colleagues: only staff of the same firm');
  ok((await r('POST', 'convs', { user_id: s2.user.id }, s1.token)).j.id > 0 && (await r('POST', 'convs', { user_id: s1.user.id }, x1.token)).s === 404 && (await r('POST', 'convs', { user_id: s1.user.id }, c1.token)).s === 404, 'a colleague opens by id; another firm and a client do not');
  const sr = await r('POST', 'convs/' + g.conv + '/msgs', { text: 'Office here' }, s1.token); await sleep(100);
  await r('POST', 'convs/' + g.conv + '/msgs', { text: 'thank you' }, g.token); await sleep(400);
  const tail = (await r('GET', 'convs/' + g.conv + '/msgs', null, g.token)).j.msgs.slice(-3).map((m) => [m.type, m.bot, m.staff, m.body].join('|'));
  ok(sr.s === 200 && tail.join(' / ') === 'system|true|false|The office has joined this chat. / text|false|true|Office here / text|false|false|thank you', 'office takes over: the assistant stops (' + tail.join(' / ') + ')');
  ok((await r('POST', 'convs/' + g.conv + '/bot', { on: true }, g.token)).s === 403 && (await r('POST', 'convs/' + g.conv + '/bot', { on: true }, s1.token)).j.ok, 'only the office hands the chat back to the assistant');
  await lg.close();

  // 13. search, rate limits
  const hits = (await r('GET', 'convs/' + cv + '/search?q=' + encodeURIComponent('HELLO'), null, A.token)).j.hits;
  ok(hits.length === 1 && hits[0].id === m1.id && (await r('GET', 'convs/' + cv + '/search?q=hello', null, Bm.token)).j.hits.length === 0, 'search inside a chat (any case); a message deleted for me is not found');
  ok((await r('GET', 'convs/' + cv + '/search?q=deed', null, Bm.token)).j.hits.some((h) => h.id === fm.id), 'search finds photo captions');
  ok((await r('GET', 'convs/' + cv + '/search?q=' + encodeURIComponent('100%_'), null, A.token)).j.hits.length === 0 && (await r('GET', 'convs/' + cv + '/search?q=hello', null, C.token)).s === 404, 'search signs are taken literally; outsiders cannot search');
  let t429 = 0, t200 = 0; for (let i = 0; i < 34; i++) if ((await r('POST', 'convs/' + cv + '/typing', null, C.token)).s === 200) t200++;
  ok(t200 === 0, 'an outsider can never signal typing into a chat');
  t429 = 0; for (let i = 0; i < 34; i++) if ((await r('POST', 'convs/' + cv + '/typing', null, Bm.token)).s === 429) t429++;
  ok(t429 >= 3, 'SECURITY h: typing signals are limited (' + t429 + ' refused of 34)');
  t429 = 0; for (let i = 0; i < 125; i++) if ((await r('POST', 'convs/' + cv + '/read', { last: 1 }, Bm.token)).s === 429) t429++;
  ok(t429 >= 4, 'SECURITY h: read marks are limited (' + t429 + ' refused of 125)');
  ok((await r('POST', 'convs/' + cv + '/msgs', { text: 'still fine' }, A.token)).s === 200, 'one person\'s limit does not stop another person');
  await la.close();

  // 13a (79v). mute for a time
  const mu = (await r('PUT', 'convs/' + cvAC + '/prefs', { muted: true, mute_for: '8h' }, C.token)).j, hrs = (Date.parse(mu.mute_until) - Date.now()) / 3600000;
  ok(mu.muted && hrs > 7.9 && hrs < 8.1, 'mute for 8 hours (' + hrs.toFixed(2) + ')');
  const mw = (await r('PUT', 'convs/' + cvAC + '/prefs', { muted: true, mute_for: '1w' }, C.token)).j; ok(Math.round((Date.parse(mw.mute_until) - Date.now()) / 864e5) === 7, 'mute for 1 week');
  ok((await r('PUT', 'convs/' + cvAC + '/prefs', { pinned: true }, C.token)).j.mute_until === mw.mute_until, 'pinning does not change the mute time');
  sql((d) => d.prepare('UPDATE prefs SET mute_until=? WHERE conv=? AND user_id=?').run(new Date(Date.now() - 1000).toISOString(), cvAC, C.user.id));
  ok((await r('GET', 'convs', null, C.token)).j.find((c) => c.id === cvAC).muted === false, 'a timed mute ends by itself');
  const ma = (await r('PUT', 'convs/' + cvAC + '/prefs', { muted: true }, C.token)).j; ok(ma.muted && ma.mute_until === null && (await r('GET', 'convs', null, C.token)).j.find((c) => c.id === cvAC).muted, 'mute always');
  ok((await r('PUT', 'convs/' + cvAC + '/prefs', { muted: false }, C.token)).j.muted === false, 'unmute');

  // 13b (79v). starred messages
  ok((await r('POST', 'convs/' + cv + '/msgs/' + m1.id + '/star', { on: true }, A.token)).j.on === true && (await r('GET', 'convs/' + cv + '/msgs', null, A.token)).j.stars.join() === String(m1.id), 'star a message');
  const sl = (await r('GET', 'starred', null, A.token)).j; ok(sl.length === 1 && sl[0].id === m1.id && sl[0].conv === cv && sl[0].text === 'hello <b>x</b>' && sl[0].with === 'Bimal Roy', 'starred list across chats');
  ok((await r('GET', 'convs/' + cv + '/msgs', null, Bm.token)).j.stars.length === 0 && (await r('GET', 'starred', null, Bm.token)).j.length === 0, 'stars are each person\'s own');
  ok((await r('POST', 'convs/' + cv + '/msgs/' + m1.id + '/star', { on: true }, C.token)).s === 404 && (await r('POST', 'convs/' + cvAC + '/msgs/' + m1.id + '/star', { on: true }, C.token)).s === 404, 'no star on a message of someone else\'s chat');
  ok((await r('POST', 'convs/' + cv + '/msgs/' + m1.id + '/star', { on: true }, Bm.token)).s === 404, 'no star on a message you deleted for yourself');
  const sx = (await r('POST', 'convs/' + cv + '/msgs', { text: 'star then delete' }, A.token)).j; await r('POST', 'convs/' + cv + '/msgs/' + sx.id + '/star', { on: true }, A.token); await r('POST', 'convs/' + cv + '/msgs/' + sx.id + '/star', { on: true }, Bm.token);
  await r('POST', 'convs/' + cv + '/msgs/' + sx.id + '/delete', { all: true }, A.token);
  ok((await r('GET', 'starred', null, A.token)).j.length === 1 && (await r('GET', 'starred', null, Bm.token)).j.length === 0, 'delete for everyone takes the star away on both sides');
  ok((await r('POST', 'convs/' + g.conv + '/msgs/' + gm.id + '/star', { on: true }, g.token)).s === 403, 'website visitors have no starred list');

  // 13c (79v). delete several for me, clear chat
  const c1m = (await r('POST', 'convs/' + cvAC + '/msgs', { text: 'one' }, C.token)).j, c2m = (await r('POST', 'convs/' + cvAC + '/msgs', { text: 'two' }, C.token)).j, c3m = (await r('POST', 'convs/' + cvAC + '/msgs', { text: 'three' }, C.token)).j;
  const beforeC = (await r('GET', 'convs/' + cvAC + '/msgs', null, C.token)).j.msgs.length, beforeA = (await r('GET', 'convs/' + cvAC + '/msgs', null, A.token)).j.msgs.length;
  ok((await r('POST', 'convs/' + cvAC + '/hide', { ids: [c1m.id, c2m.id] }, C.token)).j.ids.length === 2 && (await r('POST', 'convs/' + cvAC + '/hide', { ids: [] }, C.token)).s === 400 && (await r('POST', 'convs/' + cvAC + '/hide', { ids: [c3m.id] }, Bm.token)).s === 404, 'delete several for me in one go; only in your own chat');
  const afterHide = (await r('GET', 'convs/' + cvAC + '/msgs', null, C.token)).j.msgs; ok(afterHide.length === beforeC - 2 && afterHide[afterHide.length - 1].id === c3m.id && (await r('GET', 'convs/' + cvAC + '/msgs', null, A.token)).j.msgs.length === beforeA, 'they are gone for me only');
  await r('POST', 'convs/' + cvAC + '/msgs/' + c3m.id + '/star', { on: true }, C.token);
  ok((await r('POST', 'convs/' + cvAC + '/clear', {}, C.token)).j.ok && (await r('POST', 'convs/' + cvAC + '/clear', {}, Bm.token)).s === 404, 'clear chat');
  const cc = (await r('GET', 'convs', null, C.token)).j.find((c) => c.id === cvAC), cm = (await r('GET', 'convs/' + cvAC + '/msgs', null, C.token)).j;
  ok(cm.msgs.length === 0 && cm.more === false && cm.stars.length === 0 && cc.last === '' && cc.unread === 0 && (await r('GET', 'starred', null, C.token)).j.length === 0, 'cleared: no messages, no last line, no stars for me');
  ok((await r('GET', 'convs/' + cvAC + '/msgs', null, A.token)).j.msgs.length === beforeA && (await r('GET', 'convs/' + cvAC + '/search?q=three', null, C.token)).j.hits.length === 0 && (await r('GET', 'convs/' + cvAC + '/search?q=three', null, A.token)).j.hits.length === 1, 'the other person keeps everything; search follows the clearing');
  const an = (await r('POST', 'convs/' + cvAC + '/msgs', { text: 'after clearing' }, A.token)).j, cm2 = (await r('GET', 'convs', null, C.token)).j.find((c) => c.id === cvAC);
  ok((await r('GET', 'convs/' + cvAC + '/msgs', null, C.token)).j.msgs.map((m) => m.id).join() === String(an.id) && cm2.last === 'after clearing' && cm2.unread === 1, 'new messages show after a clear');

  // 13d (79v). a file sent again after a lost connection goes on where it stopped and is stored once
  const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(9000, 65)]), upA = (await r('POST', 'convs/' + cvAC + '/uploads', { name: 'deed.pdf', size: big.length, mime: 'application/pdf', cid: 'cid-resume-1', caption: 'the deed' }, A.token)).j;
  ok((await r('PUT', 'uploads/' + upA.id + '?offset=0', big.subarray(0, 4000), A.token)).j.received === 4000, 'first part of a file');
  const upB = (await r('POST', 'convs/' + cvAC + '/uploads', { name: 'deed.pdf', size: big.length, mime: 'application/pdf', cid: 'cid-resume-1' }, A.token)).j;
  ok(upB.id === upA.id && upB.received === 4000, 'asking again with the same client id continues the same upload (' + upB.received + ')');
  ok((await r('PUT', 'uploads/' + upB.id + '?offset=4000', big.subarray(4000), A.token)).j.saving === true, 'rest of the file'); await sleep(500);
  const upC = (await r('POST', 'convs/' + cvAC + '/uploads', { name: 'deed.pdf', size: big.length, mime: 'application/pdf', cid: 'cid-resume-1' }, A.token)).j, fms = (await r('GET', 'convs/' + cvAC + '/msgs', null, A.token)).j.msgs.filter((m) => m.cid === 'cid-resume-1');
  ok(upC.done === true && fms.length === 1 && fms[0].meta.cap === 'the deed' && fms[0].file.size === big.length, 'once it has arrived a further try is answered "done"; one message only');
  ok((await r('GET', 'uploads/' + upA.id, null, C.token)).s === 404, 'an upload belongs to the person who started it');

  // 13e (79v). notifications when the app is closed (stand-in notification service)
  const PU = 'http://127.0.0.1:' + FAKE + '/push/', devA = device(), devA2 = device(), key = (await r('GET', 'push/key', null, A.token)).j.key, pub = Buffer.from(key, 'base64url');
  ok(pub.length === 65 && pub[0] === 4 && fs.existsSync(path.join(DATA, 'vapid.json')) && !fs.existsSync(path.join(APP, 'vapid.json')), 'the server made its own notification key in the data folder');
  for (const bad of ['https://evil.example/x', 'http://169.254.169.254/latest', 'http://127.0.0.1:' + PORT + '/api/health', 'https://fcm.googleapis.com.evil.example/x', 'file:///etc/passwd', ''])
    ok((await r('POST', 'push/subscribe', { endpoint: bad, keys: devA.keys }, A.token)).s === 400, 'SECURITY: notification address refused: ' + (bad || '(empty)'));
  ok((await r('POST', 'push/subscribe', { endpoint: PU + 'a1', keys: { p256dh: 'AAAA', auth: 'AAAA' } }, A.token)).s === 400, 'bad device key refused');
  ok((await r('POST', 'push/subscribe', { endpoint: PU + 'g', keys: devA.keys }, g.token)).s === 403, 'website visitors get no notifications');
  const sub1 = (await r('POST', 'push/subscribe', { endpoint: PU + 'a1', keys: devA.keys }, A.token)).j; ok(sub1.sid > 0 && (await r('POST', 'push/subscribe', { endpoint: PU + 'a1', keys: devA.keys }, A.token)).j.sid === sub1.sid, 'device registered (again = same entry)');
  const p1 = (await r('POST', 'convs/' + cv + '/msgs', { text: 'are you free at 4?' }, Bm.token)).j; await sleep(300);
  const got1 = pushed.filter((p) => p.to === 'a1'); let note1 = null; try { note1 = openPush(got1[0].body, devA); } catch (e) { note1 = { err: e.message }; }
  ok(got1.length === 1 && note1.t === 'Bimal Roy' && note1.b === 'are you free at 4?' && note1.c === cv && note1.i === p1.id, 'app closed: a notification reaches the device, readable only with the device key (' + JSON.stringify(note1) + ')');
  ok(got1[0].h['content-encoding'] === 'aes128gcm' && +got1[0].h.ttl > 0 && !got1[0].body.toString('latin1').includes('are you free'), 'sent encrypted, with a time to live');
  const au = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(got1[0].h.authorization || ''), claims = au ? JSON.parse(Buffer.from(au[2], 'base64url')) : {};
  const pk = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) } });
  ok(au && au[4] === key && crypto.verify('sha256', Buffer.from(au[1] + '.' + au[2]), { key: pk, dsaEncoding: 'ieee-p1363' }, Buffer.from(au[3], 'base64url')) && claims.aud === 'http://127.0.0.1:' + FAKE && claims.exp > Date.now() / 1000 && /^https:/.test(claims.sub), 'signed with the server key, for that service only');
  await sendFile(Bm.token, cv, 'site.jpg', JPEG, { mime: 'image/jpeg' });
  ok(openPush(pushed.filter((p) => p.to === 'a1')[1].body, devA).b === '📷 Photo', 'a photo is announced as Photo');
  const n0 = pushed.length; await r('POST', 'push/subscribe', { endpoint: PU + 'a2', keys: devA2.keys }, A.token);
  const la2 = await live(A.token, sub1.sid); await r('POST', 'convs/' + cv + '/msgs', { text: 'second device' }, Bm.token); await sleep(300);
  ok(pushed.slice(n0).map((p) => p.to).join() === 'a2' && openPush(pushed[pushed.length - 1].body, devA2).b === 'second device', 'a connected device is not notified twice; the person\'s other device is');
  await la2.close();
  await r('PUT', 'convs/' + cv + '/prefs', { muted: true, mute_for: '8h' }, A.token); const n1 = pushed.length; await r('POST', 'convs/' + cv + '/msgs', { text: 'muted secret' }, Bm.token); await sleep(250);
  ok(pushed.length === n1, 'a muted chat sends no notification (nothing leaves the server)'); await r('PUT', 'convs/' + cv + '/prefs', { muted: false }, A.token);
  await r('POST', 'blocks', { user_id: Bm.user.id }, A.token); const n2 = pushed.length; await r('POST', 'convs/' + cv + '/msgs', { text: 'blocked secret' }, Bm.token); await sleep(250);
  ok(pushed.length === n2, 'a blocked sender causes no notification'); await r('POST', 'blocks', { user_id: Bm.user.id, on: false }, A.token);
  await r('POST', 'convs/' + cv + '/msgs', { text: 'to the sender nothing' }, A.token); await sleep(250); ok(pushed.slice(n2).every((p) => p.to !== 'a1' && p.to !== 'a2'), 'the sender is not notified of their own message');
  ok((await r('POST', 'push/unsubscribe', { endpoint: PU + 'a2' }, Bm.token)).j.removed === 0 && (await r('POST', 'push/unsubscribe', { endpoint: PU + 'a2' }, A.token)).j.removed === 1, 'a device is removed only by its owner');
  await r('POST', 'push/subscribe', { endpoint: PU + 'gone', keys: devA2.keys }, A.token); await r('POST', 'convs/' + cv + '/msgs', { text: 'tidy' }, Bm.token); await sleep(300);
  ok(sql((d) => d.prepare('SELECT endpoint FROM push_subs WHERE user_id=?').all(A.user.id).map((x) => x.endpoint.split('/').pop()).join()) === 'a1', 'a device the browser has dropped is forgotten');
  const A3 = (await r('POST', 'login', { phone: '9811111111', password: 'password1' })).j; await r('POST', 'logout', { endpoint: PU + 'a1' }, A3.token);
  ok(sql((d) => d.prepare('SELECT COUNT(*) n FROM push_subs WHERE user_id=?').get(A.user.id).n) === 0 && (await r('GET', 'me', null, A3.token)).s === 401, 'signing out on a device stops its notifications');
  ok(/addEventListener\('push'/.test(fs.readFileSync(path.join(APP, 'public/app/sw.js'), 'utf8')) && /notificationclick/.test(fs.readFileSync(path.join(APP, 'public/app/sw.js'), 'utf8')) && /push\.js/.test(fs.readFileSync(path.join(APP, 'Dockerfile'), 'utf8')), 'the app has a real notification helper and the image includes the notification code');
  const dep = fs.readFileSync(path.join(APP, '..', 'docker-compose.yml'), 'utf8'), dsh = fs.readFileSync(path.join(APP, '..', 'deploy.sh'), 'utf8');
  ok(/\n  sampark:\n    build: \.\/sampark/.test(dep) && /\.\/sampark\/data:\/data/.test(dep) && !/sampark:[\s\S]{0,200}env_file/.test(dep) && /sampark_step \|\| true/.test(dsh) && dsh.indexOf('sampark_step || true') > dsh.indexOf('docker compose up -d --build portal'), 'the chat service is in docker-compose.yml (without the portal secrets) and deploy.sh rebuilds it after the portal, never failing the deploy');

  // 14. one month old: packed away, brought back on scroll, searchable, still deletable for me
  const total = (await r('GET', 'convs/' + cv + '/msgs', null, A.token)).j.msgs.length;
  sql((d) => d.prepare("UPDATE msgs SET created='2026-11-01T10:00:00.000Z' WHERE conv=? AND id<=?").run(cv, fm.id));
  await stop(); await boot({ ARCHIVE_NOW: '1' }); await sleep(3500);
  const local = sql((d) => d.prepare('SELECT COUNT(*) n FROM msgs WHERE conv=?').get(cv).n), arch = sql((d) => d.prepare('SELECT * FROM archives WHERE conv=?').all(cv));
  ok(arch.length === 1 && local < total && JSON.parse(zlib.gunzipSync(cloud[arch[0].drive_id])).length === arch[0].n, 'messages over 30 days old are compressed into storage and leave the server (' + arch[0].n + ' packed, ' + local + ' kept)');
  const A2 = (await r('POST', 'login', { phone: '9811111111', password: 'password1' })).j, back = (await r('GET', 'convs/' + cv + '/msgs', null, A2.token)).j;
  ok(back.msgs.length === total && back.msgs[0].id === m1.id && back.msgs.find((m) => m.id === fm.id).file.url, 'opening the chat brings the old messages back, files included');
  const sh = (await r('GET', 'convs/' + cv + '/search?q=hello', null, A2.token)).j; ok(sh.hits.length === 0 && sh.older === true && (await r('GET', 'convs/' + cv + '/search?q=hello&older=1', null, A2.token)).j.hits[0].id === m1.id, 'search offers the older months and finds the message there');
  const B2 = (await r('POST', 'login', { phone: '9822222222', password: 'password2' })).j;
  ok(!(await r('GET', 'convs/' + cv + '/msgs', null, B2.token)).j.msgs.some((m) => m.id === m1.id || m.id === hb.j.id), 'in the old months too: a message deleted for me stays hidden, a held message stays with its sender');
  await r('POST', 'convs/' + cv + '/msgs/' + m3.id + '/delete', {}, A2.token);
  ok(!(await r('GET', 'convs/' + cv + '/msgs', null, A2.token)).j.msgs.some((m) => m.id === m3.id), 'delete for me works on a packed-away message');
  ok((await r('PUT', 'convs/' + cv + '/msgs/' + m1.id, { text: 'x' }, A2.token)).s === 404, 'a packed-away message can no longer be edited');

  // 15. wording and files of the release
  const rd = (f) => fs.readFileSync(path.join(APP, f), 'utf8'), pubFiles = ['public/index.html', 'public/widget.js', 'public/app/index.html', 'public/app/app.js', 'public/app/app.css', 'public/manifest.webmanifest'];
  for (const f of pubFiles) { ok(fs.existsSync(path.join(APP, f)), f + ' exists'); if (!fs.existsSync(path.join(APP, f))) continue; const t = rd(f);
    ok(!/google|\bdrive\b/i.test(t.replace(/https:\/\/maps\.google\.com\/\?q=/g, '')), f + ': no storage or company name in what people read (the map link address aside)');
    ok(!/KC LEGAL|kclegal\.us/.test(t.replace(/site=kclegal|'kclegal'|"kclegal"/g, '')), f + ': no firm name written into the page');
    ok(!/https?:\/\/(?!www\.w3\.org|maps\.google)[a-z0-9.-]+\.[a-z]{2,}/i.test(t.replace(/https:\/\/sampark\.example[^\s'"]*/g, '')) || f === 'public/widget.js', f + ': nothing loaded from another website'); }
  ok(!/KC LEGAL|kclegal/.test(rd('server.js')) && !/Google Drive'|to Google Drive/.test(rd('server.js')), 'server.js: no firm name; no storage name in messages to people');
  ok(!/<script(?![^>]*\bsrc=)/i.test(rd('public/app/index.html')) && /app\.js/.test(rd('public/app/index.html')) && /app\.css/.test(rd('public/app/index.html')), 'the app page is split into app.css and app.js (no script inside the page)');
  ok(/1 GB/.test(rd('public/index.html')) && !/15 MB|top-right|by Vakpati/i.test(rd('public/index.html')), 'product page: 1 GB, no old wording');
  const csp = (await fetch(B + 'app/')).headers.get('content-security-policy') || ''; ok(/default-src 'self'/.test(csp) && /frame-ancestors 'self'/.test(csp), 'the app page runs only its own scripts and frames only inside its own address');
  ok((await fetch(B + 'app/app.js')).status === 200 && (await fetch(B + 'app/app.css')).status === 200 && (await fetch(B + 'widget.js?site=kclegal')).status === 200 && (await fetch(B)).status === 200, 'app, widget and product page are served');

  await stop(); fake.close(); fs.rmSync(DATA, { recursive: true, force: true });
  console.log(`sampark: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(async (e) => { console.error('sampark test stopped:', e && e.stack || e); try { await stop(); fake.close(); fs.rmSync(DATA, { recursive: true, force: true }); } catch (x) { /* nothing */ } process.exit(1); });
