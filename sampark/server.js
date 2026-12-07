'use strict';
// Sampark: one-to-one chat with files, a KC LEGAL assistant and booking. See DESIGN.md.
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

const PORT = +process.env.PORT || 3400;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const PORTAL = (process.env.PORTAL_URL || 'http://portal:3000').replace(/\/$/, '');
const PORTAL_PUBLIC = (process.env.PORTAL_PUBLIC_URL || 'https://portal.kclegal.us').replace(/\/$/, '');
const FIRM_SLUG = process.env.FIRM_SLUG || '';
const MAX_FILE = 15 * 1024 * 1024;
const FILE_DAYS = 60;
const OFFICE_ROLES = ['admin', 'advocate', 'staff', 'telecaller', 'accounts'];
fs.mkdirSync(path.join(DATA, 'files'), { recursive: true });

const SITES = JSON.parse(fs.readFileSync(path.join(__dirname, 'sites.json'), 'utf8'));
const siteOf = (k) => SITES.find((s) => s.key === k);

// ---------- database ----------
const db = new Database(path.join(DATA, 'sampark.db'));
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, portal_uid INTEGER UNIQUE, name TEXT NOT NULL,
  phone TEXT UNIQUE, email TEXT, pass TEXT, firm TEXT, role TEXT, site TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP, last_seen TEXT);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS convs (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL, site TEXT,
  bot INTEGER DEFAULT 0, portal_tok TEXT, last_text TEXT, updated TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX IF NOT EXISTS convs_direct ON convs(a,b) WHERE kind='direct';
CREATE UNIQUE INDEX IF NOT EXISTS convs_site ON convs(a,site) WHERE kind='site';
CREATE TABLE IF NOT EXISTS msgs (id INTEGER PRIMARY KEY, conv INTEGER NOT NULL, sender INTEGER NOT NULL, type TEXT NOT NULL DEFAULT 'text',
  body TEXT, file_id INTEGER, meta TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS msgs_conv ON msgs(conv,id);
CREATE TABLE IF NOT EXISTS reads (conv INTEGER NOT NULL, user_id INTEGER NOT NULL, last INTEGER NOT NULL, PRIMARY KEY(conv,user_id));
CREATE TABLE IF NOT EXISTS files (id INTEGER PRIMARY KEY, token TEXT NOT NULL, name TEXT, mime TEXT, size INTEGER, conv INTEGER, uploader INTEGER,
  created TEXT DEFAULT CURRENT_TIMESTAMP, gone INTEGER DEFAULT 0);
`);

const now = () => new Date().toISOString();
const rand = (n = 24) => crypto.randomBytes(n).toString('hex');
const str = (v, n = 500) => (v == null ? '' : String(v).trim().slice(0, n));
const normPhone = (p) => { let d = String(p || '').replace(/\D/g, ''); if (d.length === 10) d = '91' + d; return d.length >= 11 && d.length <= 15 ? d : ''; };
const firmKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const U = (id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);

function session(uid, days = 30) {
  const t = rand(32);
  db.prepare('INSERT INTO sessions(token,user_id,expires) VALUES (?,?,?)').run(t, uid, new Date(Date.now() + days * 864e5).toISOString());
  return t;
}
function userByToken(t) {
  if (!t) return null;
  const r = db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').get(String(t).slice(0, 80), now());
  return r || null;
}
function inboxFor(firmName) {
  let u = db.prepare("SELECT * FROM users WHERE kind='inbox' AND firm=?").get(firmKey(firmName));
  if (!u) { const id = db.prepare("INSERT INTO users(kind,name,firm) VALUES ('inbox',?,?)").run(firmName, firmKey(firmName)).lastInsertRowid; u = U(id); }
  return u;
}
function botUser() {
  let u = db.prepare("SELECT * FROM users WHERE kind='bot'").get();
  if (!u) u = U(db.prepare("INSERT INTO users(kind,name) VALUES ('bot','KC LEGAL Assistant')").run().lastInsertRowid);
  return u;
}
const isStaff = (u) => u && u.kind === 'portal' && OFFICE_ROLES.includes(u.role);
const full = (u) => u && (u.kind === 'portal' || u.kind === 'app');

// Who may see a conversation
function canSee(u, c) {
  if (!u || !c) return false;
  if (c.a === u.id || c.b === u.id) return true;
  if (c.kind === 'site' && isStaff(u)) { const ib = U(c.b); return !!ib && ib.firm === u.firm; }
  return false;
}
function otherParty(u, c) {
  if (c.kind === 'site') {
    if (c.a === u.id) { const s = siteOf(c.site); return { name: s ? s.title : U(c.b).name, site: true }; }
    const g = U(c.a); return { name: g ? g.name : 'Visitor', phone: g && g.phone, visitor: g && g.kind === 'guest', siteTitle: (siteOf(c.site) || {}).title };
  }
  const o = U(c.a === u.id ? c.b : c.a); return { name: o ? o.name : 'Unknown', phone: o && o.phone, id: o && o.id };
}

function msgOut(m) {
  const s = U(m.sender), f = m.file_id ? db.prepare('SELECT * FROM files WHERE id=?').get(m.file_id) : null;
  return { id: m.id, conv: m.conv, sender: m.sender, sender_name: s ? s.name : '', bot: !!(s && s.kind === 'bot'), staff: !!(s && (s.kind === 'portal')) && isStaff(s),
    type: m.type, body: m.body, meta: m.meta ? JSON.parse(m.meta) : null, created: m.created,
    file: f ? { name: f.name, mime: f.mime, size: f.size, gone: !!f.gone, url: f.gone ? null : `api/files/${f.id}/${f.token}` } : null };
}
function addMsg(conv, sender, type, body, fileId, meta) {
  const id = db.prepare('INSERT INTO msgs(conv,sender,type,body,file_id,meta,created) VALUES (?,?,?,?,?,?,?)').run(conv.id, sender, type, body || null, fileId || null, meta ? JSON.stringify(meta) : null, now()).lastInsertRowid;
  const preview = type === 'file' ? '📎 ' + (body || 'File') : type === 'booking' ? 'Book a consultation' : String(body || '').slice(0, 120);
  db.prepare('UPDATE convs SET last_text=?, updated=? WHERE id=?').run(preview, now(), conv.id);
  const m = msgOut(db.prepare('SELECT * FROM msgs WHERE id=?').get(id));
  push(conv, { t: 'msg', m });
  return m;
}

// ---------- realtime ----------
const sockets = new Map(); // ws -> user id
function push(conv, payload) {
  const c = db.prepare('SELECT * FROM convs WHERE id=?').get(conv.id || conv);
  const data = JSON.stringify(payload);
  for (const [ws, uid] of sockets) { if (ws.readyState === 1 && canSee(U(uid), c)) ws.send(data); }
}

// ---------- assistant (portal's existing website chat) ----------
async function portalCall(p, body, ip) {
  const r = await fetch(PORTAL + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'kcportal', ...(ip ? { 'X-Forwarded-For': ip } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'Assistant unavailable'); e.data = j; throw e; }
  return j;
}
const firmQ = () => (FIRM_SLUG ? '?firm=' + encodeURIComponent(FIRM_SLUG) : '');
async function botReply(conv, text, ip) {
  const bot = botUser();
  push(conv, { t: 'typing', conv: conv.id, name: bot.name });
  try {
    let tok = conv.portal_tok;
    if (!tok) { tok = (await portalCall('/api/public/chat/start' + firmQ(), {}, ip)).token; db.prepare('UPDATE convs SET portal_tok=? WHERE id=?').run(tok, conv.id); }
    const j = await portalCall('/api/public/chat/' + tok + '/message', { text }, ip);
    const fresh = db.prepare('SELECT bot FROM convs WHERE id=?').get(conv.id);
    if (!fresh || !fresh.bot) return; // office took over meanwhile
    addMsg(conv, bot.id, 'text', j.reply);
    if (j.booking) addMsg(conv, bot.id, 'booking', 'Book a paid online consultation', null, { url: j.url || PORTAL_PUBLIC + '/#/book' + firmQ() });
    if (j.human || j.ticket) addMsg(conv, bot.id, 'system', 'The KC LEGAL office has been informed and will reply here.');
  } catch (e) {
    const d = e.data || {};
    if (d.booking) addMsg(conv, bot.id, 'booking', 'Book a paid online consultation', null, { url: d.url || PORTAL_PUBLIC + '/#/book' + firmQ() });
    addMsg(conv, bot.id, 'text', d.error || 'Thank you. Our office will reply to you here shortly.');
  }
}

// ---------- http ----------
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
  const o = req.headers.origin;
  if (o && req.path.startsWith('/api/') && SITES.some((s) => (s.origins || []).includes(o))) {
    res.set({ 'Access-Control-Allow-Origin': o, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-File-Name', 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Access-Control-Max-Age': '600' });
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// simple per-IP rate limiter
const hits = new Map();
const limit = (name, max, ms) => (req, res, next) => {
  const k = name + ':' + req.ip, t = Date.now(), a = (hits.get(k) || []).filter((x) => t - x < ms);
  if (a.length >= max) return res.status(429).json({ error: 'Too many attempts. Please wait a little.' });
  a.push(t); hits.set(k, a); next();
};
setInterval(() => { const t = Date.now(); for (const [k, a] of hits) if (!a.some((x) => t - x < 3600000)) hits.delete(k); }, 600000).unref();

const auth = (req, res, next) => {
  const h = req.headers.authorization || '';
  req.u = userByToken(h.startsWith('Bearer ') ? h.slice(7) : req.query.token);
  if (!req.u) return res.status(401).json({ error: 'Please sign in.' });
  db.prepare('UPDATE users SET last_seen=? WHERE id=?').run(now(), req.u.id);
  next();
};
const fullOnly = (req, res, next) => (full(req.u) ? next() : res.status(403).json({ error: 'Not available in this chat.' }));
const json = express.json({ limit: '64kb' });
const pub = (u) => ({ id: u.id, kind: u.kind, name: u.name, phone: u.phone, role: u.role, firm: u.firm, staff: isStaff(u) });

app.get('/api/health', (req, res) => res.json({ ok: true }));

// Public site settings for a widget
app.get('/api/site/:key', (req, res) => {
  const s = siteOf(req.params.key); if (!s) return res.status(404).json({ error: 'Unknown site.' });
  res.json({ key: s.key, title: s.title, subtitle: s.subtitle || '', greeting: s.greeting, bot: !!s.bot, color: s.color || '#0b2a5b' });
});

// Website visitor: a private chat with the site's inbox only
app.post('/api/guest', json, limit('guest', 20, 3600000), (req, res) => {
  const s = siteOf(str(req.body.site, 40)); if (!s) return res.status(404).json({ error: 'Unknown site.' });
  const o = req.headers.origin; if (o && !(s.origins || []).includes(o)) return res.status(403).json({ error: 'Not allowed from this website.' });
  let g = U(db.prepare("INSERT INTO users(kind,name,site) VALUES ('guest','Website visitor',?)").run(s.key).lastInsertRowid);
  db.prepare('UPDATE users SET name=? WHERE id=?').run('Visitor ' + g.id + ' (' + s.title + ')', g.id); g = U(g.id);
  const ib = inboxFor(s.inbox);
  const cid = db.prepare("INSERT INTO convs(kind,a,b,site,bot) VALUES ('site',?,?,?,?)").run(g.id, ib.id, s.key, s.bot ? 1 : 0).lastInsertRowid;
  res.json({ token: session(g.id, 90), conv: cid });
});

// Signed-in portal user (cookie of portal.kclegal.us is passed through when opened at portal.kclegal.us/sampark)
app.post('/api/portal-session', limit('ps', 60, 3600000), async (req, res) => {
  const cookie = req.headers.cookie || '';
  if (!/kc_session=/.test(cookie)) return res.status(401).json({ error: 'Not signed in to the portal.' });
  try {
    const r = await fetch(PORTAL + '/api/me', { headers: { Cookie: cookie }, signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    if (!j.user) return res.status(401).json({ error: 'Not signed in to the portal.' });
    const p = j.user, firm = firmKey(j.tenant && j.tenant.name), phone = normPhone(p.phone);
    let u = db.prepare('SELECT * FROM users WHERE portal_uid=?').get(p.id);
    const phoneFree = phone && !db.prepare('SELECT 1 FROM users WHERE phone=? AND (portal_uid IS NULL OR portal_uid<>?)').get(phone, p.id);
    if (u) db.prepare('UPDATE users SET name=?, email=?, role=?, firm=?, phone=COALESCE(?,phone) WHERE id=?').run(p.name, p.email || null, p.role, firm, phoneFree ? phone : null, u.id);
    else u = U(db.prepare("INSERT INTO users(kind,portal_uid,name,email,role,firm,phone) VALUES ('portal',?,?,?,?,?,?)").run(p.id, p.name, p.email || null, p.role, firm, phoneFree ? phone : null).lastInsertRowid);
    u = U(u.id);
    if (isStaff(u)) inboxFor(j.tenant.name);
    res.json({ token: session(u.id, 7), user: pub(u) });
  } catch (e) { res.status(502).json({ error: 'Could not reach the portal.' }); }
});

app.post('/api/register', json, limit('reg', 8, 3600000), (req, res) => {
  const name = str(req.body.name, 80), phone = normPhone(req.body.phone), pw = String(req.body.password || '');
  if (!name || !phone) return res.status(400).json({ error: 'Enter your name and mobile number with country code.' });
  if (pw.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  if (db.prepare('SELECT 1 FROM users WHERE phone=?').get(phone)) return res.status(409).json({ error: 'This number is already on Sampark. Please sign in.' });
  const u = U(db.prepare("INSERT INTO users(kind,name,phone,pass) VALUES ('app',?,?,?)").run(name, phone, bcrypt.hashSync(pw, 10)).lastInsertRowid);
  res.json({ token: session(u.id), user: pub(u) });
});
app.post('/api/login', json, limit('login', 15, 900000), (req, res) => {
  const phone = normPhone(req.body.phone), u = phone && db.prepare("SELECT * FROM users WHERE phone=? AND kind='app'").get(phone);
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.pass || '')) return res.status(401).json({ error: 'Wrong number or password.' });
  res.json({ token: session(u.id), user: pub(u) });
});
app.post('/api/logout', auth, (req, res) => { db.prepare('DELETE FROM sessions WHERE token=?').run((req.headers.authorization || '').slice(7)); res.json({ ok: true }); });
app.get('/api/me', auth, (req, res) => res.json({ user: pub(req.u) }));
app.put('/api/me', auth, fullOnly, json, (req, res) => {
  const name = str(req.body.name, 80); if (name) db.prepare('UPDATE users SET name=? WHERE id=?').run(name, req.u.id);
  if (req.u.kind === 'app' && req.body.password) {
    if (String(req.body.password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    db.prepare('UPDATE users SET pass=? WHERE id=?').run(bcrypt.hashSync(String(req.body.password), 10), req.u.id);
  }
  res.json({ user: pub(U(req.u.id)) });
});

function convList(u) {
  const own = db.prepare('SELECT * FROM convs WHERE a=? OR b=? ORDER BY updated DESC LIMIT 300').all(u.id, u.id);
  let inbox = [];
  if (isStaff(u)) { const ib = db.prepare("SELECT id FROM users WHERE kind='inbox' AND firm=?").get(u.firm); if (ib) inbox = db.prepare("SELECT * FROM convs WHERE kind='site' AND b=? AND last_text IS NOT NULL ORDER BY updated DESC LIMIT 300").all(ib.id); }
  return [...own, ...inbox.filter((c) => !own.some((o) => o.id === c.id))].map((c) => {
    const r = db.prepare('SELECT last FROM reads WHERE conv=? AND user_id=?').get(c.id, u.id);
    const unread = db.prepare('SELECT COUNT(*) n FROM msgs WHERE conv=? AND id>? AND sender<>?').get(c.id, r ? r.last : 0, u.id).n;
    return { id: c.id, kind: c.kind, site: c.site, bot: !!c.bot, inbox: c.kind === 'site' && c.a !== u.id, with: otherParty(u, c), last: c.last_text, updated: c.updated, unread };
  }).sort((x, y) => (y.updated || '').localeCompare(x.updated || ''));
}
app.get('/api/convs', auth, (req, res) => res.json(convList(req.u)));

// Start a chat with a person by phone number
app.post('/api/convs', auth, fullOnly, json, (req, res) => {
  let other = null;
  if (req.body.user_id) other = U(+req.body.user_id);
  else { const p = normPhone(req.body.phone); if (!p) return res.status(400).json({ error: 'Enter a mobile number with country code.' }); other = db.prepare("SELECT * FROM users WHERE phone=? AND kind IN ('app','portal')").get(p); }
  if (!other || !full(other)) return res.status(404).json({ error: 'This number is not on Sampark yet. Invite them to sampark.kclegal.us' });
  if (other.id === req.u.id) return res.status(400).json({ error: 'That is your own number.' });
  const [a, b] = [Math.min(req.u.id, other.id), Math.max(req.u.id, other.id)];
  let c = db.prepare("SELECT * FROM convs WHERE kind='direct' AND a=? AND b=?").get(a, b);
  if (!c) c = db.prepare('SELECT * FROM convs WHERE id=?').get(db.prepare("INSERT INTO convs(kind,a,b) VALUES ('direct',?,?)").run(a, b).lastInsertRowid);
  res.json({ id: c.id });
});
// Chat with a firm/site from inside the app ("Chat with KC LEGAL")
app.post('/api/convs/site/:key', auth, fullOnly, (req, res) => {
  const s = siteOf(req.params.key); if (!s) return res.status(404).json({ error: 'Unknown.' });
  let c = db.prepare("SELECT * FROM convs WHERE kind='site' AND a=? AND site=?").get(req.u.id, s.key);
  if (!c) c = db.prepare('SELECT * FROM convs WHERE id=?').get(db.prepare("INSERT INTO convs(kind,a,b,site,bot) VALUES ('site',?,?,?,?)").run(req.u.id, inboxFor(s.inbox).id, s.key, s.bot ? 1 : 0).lastInsertRowid);
  res.json({ id: c.id });
});
// People you can reach easily: office colleagues of your firm and people you chatted with
app.get('/api/contacts', auth, fullOnly, (req, res) => {
  const colleagues = req.u.firm && isStaff(req.u) ? db.prepare("SELECT * FROM users WHERE kind='portal' AND firm=? AND id<>? ORDER BY name").all(req.u.firm, req.u.id).filter(isStaff) : [];
  res.json({ colleagues: colleagues.map((x) => ({ id: x.id, name: x.name, role: x.role })), sites: SITES.filter((s) => s.in_app).map((s) => ({ key: s.key, title: s.title, subtitle: s.subtitle || '' })) });
});

const convFor = (req, res) => {
  const c = db.prepare('SELECT * FROM convs WHERE id=?').get(+req.params.id);
  if (!canSee(req.u, c)) { res.status(404).json({ error: 'Chat not found.' }); return null; }
  return c;
};
app.get('/api/convs/:id/msgs', auth, (req, res) => {
  const c = convFor(req, res); if (!c) return;
  const before = +req.query.before || 1e15;
  const rows = db.prepare('SELECT * FROM msgs WHERE conv=? AND id<? ORDER BY id DESC LIMIT 60').all(c.id, before).reverse();
  res.json({ conv: { id: c.id, kind: c.kind, site: c.site, bot: !!c.bot, inbox: c.kind === 'site' && c.a !== req.u.id, with: otherParty(req.u, c) }, msgs: rows.map(msgOut) });
});
app.post('/api/convs/:id/msgs', auth, json, limit('msg', 40, 60000), (req, res) => {
  const c = convFor(req, res); if (!c) return;
  const text = str(req.body.text, 4000); if (!text) return res.status(400).json({ error: 'Empty message.' });
  const staffReply = c.kind === 'site' && c.a !== req.u.id;
  const sender = req.u.id;
  if (staffReply && c.bot) { db.prepare('UPDATE convs SET bot=0 WHERE id=?').run(c.id); addMsg(c, botUser().id, 'system', 'The office has joined this chat.'); push(c, { t: 'conv', id: c.id, bot: false }); }
  const m = addMsg(c, sender, 'text', text);
  res.json(m);
  const fresh = db.prepare('SELECT * FROM convs WHERE id=?').get(c.id);
  if (fresh.kind === 'site' && fresh.bot && fresh.a === req.u.id) botReply(fresh, text, req.ip).catch((e) => console.error('bot', e.message));
});
// Office: switch the assistant on/off for a website chat
app.post('/api/convs/:id/bot', auth, json, (req, res) => {
  const c = convFor(req, res); if (!c) return;
  if (!(c.kind === 'site' && c.a !== req.u.id && isStaff(req.u))) return res.status(403).json({ error: 'Office only.' });
  const on = req.body.on ? 1 : 0;
  db.prepare('UPDATE convs SET bot=? WHERE id=?').run(on, c.id);
  addMsg(c, botUser().id, 'system', on ? 'The assistant is back in this chat.' : 'The office has joined this chat.');
  push(c, { t: 'conv', id: c.id, bot: !!on });
  res.json({ ok: true });
});
app.post('/api/convs/:id/read', auth, json, (req, res) => {
  const c = convFor(req, res); if (!c) return;
  const last = +req.body.last || 0;
  db.prepare('INSERT INTO reads(conv,user_id,last) VALUES (?,?,?) ON CONFLICT(conv,user_id) DO UPDATE SET last=MAX(last,excluded.last)').run(c.id, req.u.id, last);
  res.json({ ok: true });
});
app.post('/api/convs/:id/typing', auth, (req, res) => {
  const c = convFor(req, res); if (!c) return;
  push(c, { t: 'typing', conv: c.id, name: req.u.name, uid: req.u.id }); res.json({ ok: true });
});

// Files
app.post('/api/convs/:id/files', auth, limit('file', 20, 600000), express.raw({ type: () => true, limit: MAX_FILE }), (req, res) => {
  const c = convFor(req, res); if (!c) return;
  if (!req.body || !req.body.length) return res.status(400).json({ error: 'Empty file.' });
  const name = str(decodeURIComponent(req.headers['x-file-name'] || 'file'), 180).replace(/[\\/]/g, '_') || 'file';
  const mime = str(req.headers['content-type'], 100) || 'application/octet-stream';
  const tok = rand(16);
  const fid = db.prepare('INSERT INTO files(token,name,mime,size,conv,uploader) VALUES (?,?,?,?,?,?)').run(tok, name, mime, req.body.length, c.id, req.u.id).lastInsertRowid;
  fs.writeFileSync(path.join(DATA, 'files', String(fid)), req.body);
  if (c.kind === 'site' && c.a !== req.u.id && c.bot) db.prepare('UPDATE convs SET bot=0 WHERE id=?').run(c.id);
  const m = addMsg(c, req.u.id, 'file', name, fid);
  if (c.kind === 'site' && c.bot && c.a === req.u.id) addMsg(c, botUser().id, 'text', 'Thank you, the file has reached KC LEGAL. An advocate will look at it.');
  res.json(m);
});
app.get('/api/files/:id/:tok', (req, res) => {
  const f = db.prepare('SELECT * FROM files WHERE id=? AND token=? AND gone=0').get(+req.params.id, String(req.params.tok));
  if (!f) return res.status(404).send('This file is no longer available.');
  const inline = /^image\/(png|jpeg|gif|webp)$|^application\/pdf$|^audio\//.test(f.mime);
  res.set({ 'Content-Type': inline ? f.mime : 'application/octet-stream', 'Content-Disposition': (inline ? 'inline' : 'attachment') + '; filename*=UTF-8\'\'' + encodeURIComponent(f.name), 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" });
  fs.createReadStream(path.join(DATA, 'files', String(f.id))).on('error', () => res.status(404).end()).pipe(res);
});
// Remove old files to keep the server small
function sweep() {
  const old = db.prepare("SELECT id FROM files WHERE gone=0 AND created < datetime('now', ?)").all(`-${FILE_DAYS} days`);
  for (const f of old) { try { fs.unlinkSync(path.join(DATA, 'files', String(f.id))); } catch (e) {} db.prepare('UPDATE files SET gone=1 WHERE id=?').run(f.id); }
  db.prepare('DELETE FROM sessions WHERE expires<?').run(now());
}
setInterval(sweep, 6 * 3600000).unref(); sweep();

// Static: product page, web app, widget
const pub_ = path.join(__dirname, 'public');
app.get('/widget.js', (req, res) => { res.set('Cache-Control', 'public, max-age=600'); res.sendFile(path.join(pub_, 'widget.js')); });
app.use(express.static(pub_, { maxAge: '10m', index: 'index.html' }));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use((err, req, res, _n) => { if (err.type === 'entity.too.large') return res.status(413).json({ error: 'File is larger than 15 MB.' }); console.error(err); res.status(500).json({ error: 'Something went wrong.' }); });

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
server.on('upgrade', (req, sock, head) => {
  const u = new URL(req.url, 'http://x');
  if (!/\/ws$/.test(u.pathname)) return sock.destroy();
  const user = userByToken(u.searchParams.get('token'));
  if (!user) return sock.destroy();
  wss.handleUpgrade(req, sock, head, (ws) => {
    sockets.set(ws, user.id); ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('close', () => sockets.delete(ws));
    ws.on('message', () => {});
  });
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); } }, 30000).unref();
server.listen(PORT, () => console.log('Sampark on', PORT));
