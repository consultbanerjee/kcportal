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
const zlib = require('zlib');
const { Readable } = require('stream');
const makeStore = require('./store');

const PORT = +process.env.PORT || 3400;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const PORTAL = (process.env.PORTAL_URL || 'http://portal:3000').replace(/\/$/, '');
const PORTAL_PUBLIC = (process.env.PORTAL_PUBLIC_URL || 'https://portal.kclegal.us').replace(/\/$/, '');
const FIRM_SLUG = process.env.FIRM_SLUG || '';
const MAX_FILE = 1024 * 1024 * 1024;          // 1 GB per file
const CHUNK = 8 * 1024 * 1024;               // browser sends files in 8 MB pieces
const DAY_QUOTA = 3 * 1024 * 1024 * 1024;    // per person per day
const ARCHIVE_DAYS = 30;                     // chats older than this go to Google Drive
const DRIVE_FIRM = process.env.DRIVE_FIRM || 'KC LEGAL';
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
CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, conv INTEGER NOT NULL, user_id INTEGER NOT NULL, name TEXT, mime TEXT, size INTEGER,
  received INTEGER DEFAULT 0, state TEXT DEFAULT 'open', error TEXT, tries INTEGER DEFAULT 0, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS archives (id INTEGER PRIMARY KEY, conv INTEGER NOT NULL, first_id INTEGER, last_id INTEGER, n INTEGER, month TEXT,
  drive_id TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS arch_conv ON archives(conv,last_id);
`);
if (!db.prepare('PRAGMA table_info(files)').all().some((c) => c.name === 'drive_id')) db.exec('ALTER TABLE files ADD COLUMN drive_id TEXT');
const store = makeStore(db, { DATA, PORTAL, FIRM: DRIVE_FIRM, KEYFILE: path.join(DATA, 'bridge.key') });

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
function pushUser(uid, payload) { const d = JSON.stringify(payload); for (const [ws, u] of sockets) if (u === uid && ws.readyState === 1) ws.send(d); }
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
// Older messages: first from the server, then (for chats moved to Google Drive) from the monthly archives.
const archCache = new Map();
async function archRows(a) {
  if (archCache.has(a.id)) return archCache.get(a.id);
  const rows = JSON.parse(zlib.gunzipSync(await store.getBuffer(a.drive_id)).toString('utf8'));
  archCache.set(a.id, rows); if (archCache.size > 40) archCache.delete(archCache.keys().next().value);
  return rows;
}
app.get('/api/convs/:id/msgs', auth, async (req, res) => {
  const c = convFor(req, res); if (!c) return;
  const before = +req.query.before || 1e15, want = 60;
  let rows = db.prepare('SELECT * FROM msgs WHERE conv=? AND id<? ORDER BY id DESC LIMIT ?').all(c.id, before, want).reverse();
  try {
    let edge = rows.length ? rows[0].id : before;
    while (rows.length < want) {
      const a = db.prepare('SELECT * FROM archives WHERE conv=? AND first_id<? ORDER BY last_id DESC LIMIT 1').get(c.id, edge);
      if (!a) break;
      const older = (await archRows(a)).filter((m) => m.id < edge);
      rows = older.slice(-(want - rows.length)).concat(rows);
      edge = a.first_id;
    }
  } catch (e) { console.error('archive read', e.message); }
  const first = rows.length ? rows[0].id : before;
  const more = !!(db.prepare('SELECT 1 FROM msgs WHERE conv=? AND id<?').get(c.id, first) || db.prepare('SELECT 1 FROM archives WHERE conv=? AND first_id<?').get(c.id, first));
  res.json({ conv: { id: c.id, kind: c.kind, site: c.site, bot: !!c.bot, inbox: c.kind === 'site' && c.a !== req.u.id, with: otherParty(req.u, c) }, msgs: rows.map(msgOut), more });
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

// Files: the browser sends a file in 8 MB pieces (resumable); when complete it goes to Google Drive and the server copy is deleted.
const tmpOf = (id) => path.join(store.TMP, 'u' + id);
function freeBytes() { try { const s = fs.statfsSync(store.TMP); return s.bavail * s.bsize; } catch (e) { return Infinity; } }
app.post('/api/convs/:id/uploads', auth, json, limit('upstart', 30, 600000), (req, res) => {
  const c = convFor(req, res); if (!c) return;
  const size = Math.floor(+req.body.size || 0), name = str(req.body.name, 180).replace(/[\\/]/g, '_') || 'file', mime = str(req.body.mime, 100) || 'application/octet-stream';
  if (size < 1) return res.status(400).json({ error: 'Empty file.' });
  if (size > MAX_FILE) return res.status(413).json({ error: 'Files up to 1 GB can be sent.' });
  const today = db.prepare("SELECT COALESCE(SUM(size),0) s FROM uploads WHERE user_id=? AND created > datetime('now','-1 day')").get(req.u.id).s;
  if (today + size > DAY_QUOTA) return res.status(429).json({ error: 'Daily limit of 3 GB reached. Please try tomorrow.' });
  if (db.prepare("SELECT COUNT(*) n FROM uploads WHERE user_id=? AND state IN ('open','saving')").get(req.u.id).n >= 3) return res.status(429).json({ error: 'Please wait for your other files to finish.' });
  if (freeBytes() < size + 3 * 1024 ** 3) return res.status(507).json({ error: 'The server is busy. Please try again in a while.' });
  const id = rand(16);
  db.prepare('INSERT INTO uploads(id,conv,user_id,name,mime,size) VALUES (?,?,?,?,?,?)').run(id, c.id, req.u.id, name, mime, size);
  fs.writeFileSync(tmpOf(id), '');
  res.json({ id, chunk: CHUNK, received: 0 });
});
const upFor = (req, res) => { const u = db.prepare('SELECT * FROM uploads WHERE id=?').get(String(req.params.uid).slice(0, 40)); if (!u || u.user_id !== req.u.id) { res.status(404).json({ error: 'Upload not found.' }); return null; } return u; };
app.get('/api/uploads/:uid', auth, (req, res) => { const u = upFor(req, res); if (u) res.json({ received: u.received, size: u.size, state: u.state, error: u.error }); });
app.put('/api/uploads/:uid', auth, limit('piece', 600, 600000), express.raw({ type: () => true, limit: CHUNK + 1024 }), (req, res) => {
  const u = upFor(req, res); if (!u) return;
  if (u.state !== 'open') return res.status(409).json({ received: u.received, state: u.state });
  const off = +req.query.offset || 0, buf = req.body;
  if (off !== u.received) return res.status(409).json({ received: u.received, state: u.state });
  if (!buf || !buf.length || u.received + buf.length > u.size) return res.status(400).json({ error: 'Bad piece.' });
  fs.appendFileSync(tmpOf(u.id), buf);
  const got = u.received + buf.length;
  db.prepare('UPDATE uploads SET received=? WHERE id=?').run(got, u.id);
  if (got === u.size) { db.prepare("UPDATE uploads SET state='saving' WHERE id=?").run(u.id); saveUpload(u.id); }
  res.json({ received: got, saving: got === u.size });
});
async function saveUpload(uid) {
  const u = db.prepare('SELECT * FROM uploads WHERE id=?').get(uid); if (!u) return;
  try {
    const driveId = await store.putFile(tmpOf(u.id), u.name, u.mime, ['Files', store.month()]);
    const c = db.prepare('SELECT * FROM convs WHERE id=?').get(u.conv);
    const fid = db.prepare('INSERT INTO files(token,name,mime,size,conv,uploader,drive_id) VALUES (?,?,?,?,?,?,?)').run(rand(16), u.name, u.mime, u.size, u.conv, u.user_id, driveId).lastInsertRowid;
    fs.rmSync(tmpOf(u.id), { force: true });
    db.prepare("UPDATE uploads SET state='done', error=NULL WHERE id=?").run(u.id);
    if (c.kind === 'site' && c.a !== u.user_id && c.bot) db.prepare('UPDATE convs SET bot=0 WHERE id=?').run(c.id);
    addMsg(c, u.user_id, 'file', u.name, fid);
    pushUser(u.user_id, { t: 'upload', id: u.id, state: 'done' });
    const fresh = db.prepare('SELECT * FROM convs WHERE id=?').get(c.id);
    if (fresh.kind === 'site' && fresh.bot && fresh.a === u.user_id) addMsg(fresh, botUser().id, 'text', 'Thank you, the file has reached ' + ((siteOf(fresh.site) || {}).title || 'the office') + '. An advocate will look at it.');
  } catch (e) {
    console.error('save upload', e.message);
    db.prepare("UPDATE uploads SET state='error', error=?, tries=tries+1 WHERE id=?").run(String(e.message).slice(0, 200), u.id);
    pushUser(u.user_id, { t: 'upload', id: u.id, state: 'error', error: 'Could not save the file to Google Drive yet. It will be retried automatically.' });
  }
}
// Download: streamed straight from Google Drive (supports resume / seeking).
app.get('/api/files/:id/:tok', async (req, res) => {
  const f = db.prepare('SELECT * FROM files WHERE id=? AND token=? AND gone=0').get(+req.params.id, String(req.params.tok));
  if (!f) return res.status(404).send('This file is no longer available.');
  const inline = /^image\/(png|jpeg|gif|webp)$|^application\/pdf$|^audio\/|^video\/(mp4|webm)$/.test(f.mime);
  res.set({ 'Content-Type': inline ? f.mime : 'application/octet-stream', 'Content-Disposition': (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(f.name), 'Cache-Control': 'private, max-age=86400', 'Accept-Ranges': 'bytes', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox" });
  if (!f.drive_id) { const p = path.join(DATA, 'files', String(f.id)); if (!fs.existsSync(p)) return res.status(404).end(); return fs.createReadStream(p).pipe(res); }
  try {
    const r = await store.get(f.drive_id, req.headers.range);
    if (!r.ok && r.status !== 206) return res.status(502).send('Could not fetch the file from Google Drive. Please try again.');
    res.status(r.status === 206 ? 206 : 200);
    for (const h of ['content-length', 'content-range']) { const v = r.headers.get(h); if (v) res.set(h, v); }
    Readable.fromWeb(r.body).on('error', () => res.destroy()).pipe(res);
  } catch (e) { res.status(502).send('Could not fetch the file from Google Drive. Please try again.'); }
});
// Small single-request upload kept for older clients; goes the same way (Drive, then deleted here).
app.post('/api/convs/:id/files', auth, limit('file', 20, 600000), express.raw({ type: () => true, limit: CHUNK }), (req, res) => {
  const c = convFor(req, res); if (!c) return;
  if (!req.body || !req.body.length) return res.status(400).json({ error: 'Empty file.' });
  const id = rand(16), name = str(decodeURIComponent(req.headers['x-file-name'] || 'file'), 180).replace(/[\\/]/g, '_') || 'file';
  db.prepare("INSERT INTO uploads(id,conv,user_id,name,mime,size,received,state) VALUES (?,?,?,?,?,?,?,'saving')").run(id, c.id, req.u.id, name, str(req.headers['content-type'], 100) || 'application/octet-stream', req.body.length, req.body.length);
  fs.writeFileSync(tmpOf(id), req.body);
  saveUpload(id);
  res.json({ ok: true, saving: true });
});

// Chats older than 30 days: compressed per chat per month into Google Drive, then removed from the server.
let archiving = false;
async function archiveOld() {
  if (archiving) return; archiving = true; let moved = 0;
  try {
    const cutoff = new Date(Date.now() - ARCHIVE_DAYS * 864e5).toISOString();
    for (const { conv } of db.prepare('SELECT DISTINCT conv FROM msgs WHERE created < ?').all(cutoff)) {
      const rows = db.prepare('SELECT * FROM msgs WHERE conv=? AND created < ? ORDER BY id').all(conv, cutoff);
      const byMonth = new Map();
      for (const r of rows) { const m = String(r.created).slice(0, 7); if (!byMonth.has(m)) byMonth.set(m, []); byMonth.get(m).push(r); }
      for (const [m, list] of byMonth) {
        const gz = zlib.gzipSync(Buffer.from(JSON.stringify(list)), { level: 9 });
        const driveId = await store.putBuffer(gz, `chat-${conv}-${m}-${list[0].id}.json.gz`, 'application/gzip', ['Chats', m]);
        const ids = list.map((r) => r.id);
        db.transaction(() => {
          db.prepare('INSERT INTO archives(conv,first_id,last_id,n,month,drive_id) VALUES (?,?,?,?,?,?)').run(conv, ids[0], ids[ids.length - 1], ids.length, m, driveId);
          const del = db.prepare('DELETE FROM msgs WHERE id=?'); for (const i of ids) del.run(i);
        })();
        moved += ids.length;
      }
    }
    if (moved) { db.pragma('wal_checkpoint(TRUNCATE)'); db.exec('VACUUM'); console.log('archived', moved, 'messages to Google Drive'); }
  } catch (e) { console.error('archive', e.message); } finally { archiving = false; }
}
// Housekeeping: retry unsaved files, move any old server copies to Drive, clear leftovers.
async function sweep() {
  db.prepare('DELETE FROM sessions WHERE expires<?').run(now());
  for (const u of db.prepare("SELECT * FROM uploads WHERE state='error' AND tries < 20").all()) await saveUpload(u.id);
  for (const u of db.prepare("SELECT id FROM uploads WHERE (state='open' AND created < datetime('now','-1 day')) OR (state='error' AND tries >= 20)").all()) { fs.rmSync(tmpOf(u.id), { force: true }); db.prepare("UPDATE uploads SET state='dropped' WHERE id=?").run(u.id); }
  for (const f of db.prepare('SELECT * FROM files WHERE drive_id IS NULL AND gone=0').all()) {
    const p = path.join(DATA, 'files', String(f.id));
    if (!fs.existsSync(p)) { db.prepare('UPDATE files SET gone=1 WHERE id=?').run(f.id); continue; }
    try { const d = await store.putFile(p, f.name, f.mime, ['Files', String(f.created).slice(0, 7)]); db.prepare('UPDATE files SET drive_id=? WHERE id=?').run(d, f.id); fs.rmSync(p, { force: true }); } catch (e) { console.error('move file', e.message); break; }
  }
  for (const n of fs.readdirSync(store.TMP)) { const p = path.join(store.TMP, n); try { if (Date.now() - fs.statSync(p).mtimeMs > 2 * 864e5 && !db.prepare("SELECT 1 FROM uploads WHERE 'u'||id=? AND state IN ('open','saving','error')").get(n)) fs.rmSync(p, { force: true }); } catch (e) {} }
}
setInterval(() => sweep().catch((e) => console.error('sweep', e.message)), 3 * 3600000).unref();
setTimeout(() => sweep().catch((e) => console.error('sweep', e.message)), 20000).unref();
setInterval(() => archiveOld(), 24 * 3600000).unref();
setTimeout(() => archiveOld(), 5 * 60000).unref();
if (process.env.ARCHIVE_NOW) setTimeout(() => archiveOld(), 1500);
// "saving" uploads interrupted by a restart are retried
for (const u of db.prepare("SELECT id FROM uploads WHERE state='saving'").all()) setTimeout(() => saveUpload(u.id), 15000);

// Static: product page, web app, widget
const pub_ = path.join(__dirname, 'public');
app.get('/widget.js', (req, res) => { res.set('Cache-Control', 'public, max-age=600'); res.sendFile(path.join(pub_, 'widget.js')); });
app.use(express.static(pub_, { maxAge: '10m', index: 'index.html' }));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use((err, req, res, _n) => { if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Piece too large.' }); console.error(err); res.status(500).json({ error: 'Something went wrong.' }); });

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
