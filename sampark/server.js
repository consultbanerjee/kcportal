'use strict';
// Sampark: one-to-one chat with files, the office assistant and booking. See DESIGN.md.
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
const makePush = require('./push');

const PORT = +process.env.PORT || 3400;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const PORTAL = (process.env.PORTAL_URL || 'http://portal:3000').replace(/\/$/, '');
const FIRM_SLUG = process.env.FIRM_SLUG || '';
const MAX_FILE = 1024 * 1024 * 1024;          // 1 GB per file
const CHUNK = 8 * 1024 * 1024;               // browser sends files in 8 MB pieces
const DAY_QUOTA = 3 * 1024 * 1024 * 1024;    // per person per day
const ARCHIVE_DAYS = 30;                     // chats older than this go to the cloud storage
const GUEST_FILE = 25 * 1024 * 1024;          // website visitors: 25 MB per file
const GUEST_DAY = 100 * 1024 * 1024;          // and 100 MB a day
const GUEST_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'rtf', 'csv', 'odt', 'mp3', 'm4a', 'ogg', 'opus', 'wav', 'webm'];
const EDIT_MS = 15 * 60000;                   // a message can be edited for 15 minutes
const DELETE_ALL_MS = 60 * 60000;             // and deleted for everyone for 1 hour
const OFFICE_ROLES = ['admin', 'advocate', 'staff', 'telecaller', 'accounts'];
fs.mkdirSync(path.join(DATA, 'files'), { recursive: true });

const SITES = JSON.parse(fs.readFileSync(path.join(__dirname, 'sites.json'), 'utf8'));
const siteOf = (k) => SITES.find((s) => s.key === k);
// Names and addresses come from sites.json (first site = the home firm); nothing about a firm is written in the code.
const HOME = SITES[0] || {};
const PORTAL_PUBLIC = (process.env.PORTAL_PUBLIC_URL || HOME.portal || '').replace(/\/$/, '');
const APP_URL = (process.env.SAMPARK_PUBLIC_URL || HOME.app_url || '').replace(/\/$/, '');
const DRIVE_FIRM = process.env.DRIVE_FIRM || HOME.inbox || '';
const botName = (site) => { const s = siteOf(site); return s ? (s.bot_name || s.title + ' Assistant') : 'Assistant'; };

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
// Later additions: each column is added once, existing chats and archives keep working (old rows simply have the default).
const addCol = (t, c, def) => { if (!db.prepare('PRAGMA table_info(' + t + ')').all().some((x) => x.name === c)) db.exec('ALTER TABLE ' + t + ' ADD COLUMN ' + c + ' ' + def); };
addCol('files', 'drive_id', 'TEXT');
addCol('msgs', 'reply_to', 'INTEGER'); addCol('msgs', 'edited', 'TEXT'); addCol('msgs', 'deleted', 'INTEGER DEFAULT 0'); addCol('msgs', 'fwd', 'INTEGER DEFAULT 0');
addCol('msgs', 'cid', 'TEXT'); addCol('msgs', 'shadow', 'INTEGER DEFAULT 0');
addCol('reads', 'delivered', 'INTEGER DEFAULT 0');
addCol('users', 'about', 'TEXT'); addCol('users', 'photo_ver', 'INTEGER DEFAULT 0'); addCol('users', 'tenant_id', 'INTEGER');
addCol('uploads', 'meta', 'TEXT');
db.exec(`
CREATE UNIQUE INDEX IF NOT EXISTS msgs_cid ON msgs(sender,cid) WHERE cid IS NOT NULL;
CREATE TABLE IF NOT EXISTS hidden (user_id INTEGER NOT NULL, conv INTEGER NOT NULL, msg INTEGER NOT NULL, PRIMARY KEY(user_id,msg));
CREATE TABLE IF NOT EXISTS prefs (conv INTEGER NOT NULL, user_id INTEGER NOT NULL, muted INTEGER DEFAULT 0, archived INTEGER DEFAULT 0, pinned INTEGER DEFAULT 0, PRIMARY KEY(conv,user_id));
CREATE TABLE IF NOT EXISTS blocks (user_id INTEGER NOT NULL, blocked INTEGER NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id,blocked));
CREATE TABLE IF NOT EXISTS avatars (user_id INTEGER PRIMARY KEY, data BLOB NOT NULL);
UPDATE reads SET delivered=last WHERE delivered IS NULL OR delivered<last;
UPDATE users SET name='Assistant' WHERE kind='bot';
`);
// 79v: mute for a time, clear chat, starred messages, files that wait for a connection, notifications
addCol('prefs', 'mute_until', 'TEXT'); addCol('prefs', 'cleared', 'INTEGER DEFAULT 0'); addCol('uploads', 'cid', 'TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS stars (user_id INTEGER NOT NULL, conv INTEGER NOT NULL, msg INTEGER NOT NULL, sender INTEGER, text TEXT, created TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id,msg));`);
const store = makeStore(db, { DATA, PORTAL, FIRM: DRIVE_FIRM, KEYFILE: path.join(DATA, 'bridge.key') });
const pushSvc = makePush(db, { DATA, SUBJECT: process.env.VAPID_SUBJECT || APP_URL || PORTAL_PUBLIC || 'https://sampark.invalid' });
// Secret for signed links (files, photos): made once, kept in the database.
let SIGN = (db.prepare("SELECT v FROM kv WHERE k='sign'").get() || {}).v;
if (!SIGN) { SIGN = crypto.randomBytes(32).toString('hex'); db.prepare("INSERT OR REPLACE INTO kv(k,v) VALUES ('sign',?)").run(SIGN); }
const sign = (s) => crypto.createHmac('sha256', SIGN).update(String(s)).digest('hex').slice(0, 32);
const sigOk = (given, s) => { const a = Buffer.from(String(given || '')), b = Buffer.from(sign(s)); return a.length === b.length && crypto.timingSafeEqual(a, b); };
// A file link works for about a day and only with its signature; a fresh one is given every time the messages are read.
const fileUrl = (id) => { const exp = Math.ceil((Date.now() + 24 * 3600000) / 3600000) * 3600; return `api/files/${id}/${exp}.${sign('f' + id + '.' + exp)}`; };
const photoUrl = (u) => (u && u.photo_ver ? `api/avatar/${u.id}/${u.photo_ver}.${sign('a' + u.id + '.' + u.photo_ver)}` : null);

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
  if (!u) u = U(db.prepare("INSERT INTO users(kind,name) VALUES ('bot','Assistant')").run().lastInsertRowid);
  return u;
}
const isStaff = (u) => u && u.kind === 'portal' && OFFICE_ROLES.includes(u.role);
const full = (u) => u && (u.kind === 'portal' || u.kind === 'app');

// Who may see a conversation
const sameFirm = (x, y) => !!x && !!y && !!x.firm && x.firm === y.firm && (!x.tenant_id || !y.tenant_id || x.tenant_id === y.tenant_id);
function canSee(u, c) {
  if (!u || !c) return false;
  if (c.a === u.id || c.b === u.id) return true;
  // a firm inbox: once it is tied to the portal's firm id only that firm's staff see it (the name alone is not enough)
  if (c.kind === 'site' && isStaff(u)) { const ib = U(c.b); return !!ib && (ib.tenant_id ? ib.tenant_id === u.tenant_id : ib.firm === u.firm); }
  return false;
}
const blocked = (by, whom) => !!db.prepare('SELECT 1 FROM blocks WHERE user_id=? AND blocked=?').get(by, whom);
const online = (uid) => { for (const [ws, u] of sockets) if (u === uid && ws.readyState === 1) return true; return false; };
// What one person may know about another (nothing personal from someone who has blocked them)
function card(viewer, o) {
  if (!o) return { name: 'Unknown' };
  const hid = blocked(o.id, viewer.id);
  return { id: o.id, name: o.name, phone: o.phone, about: hid ? null : o.about || null, photo: hid ? null : photoUrl(o), online: hid ? false : online(o.id), last_seen: hid ? null : o.last_seen, blocked: blocked(viewer.id, o.id) };
}
function otherParty(u, c) {
  if (c.kind === 'site') {
    if (c.a === u.id) { const s = siteOf(c.site); return { name: s ? s.title : U(c.b).name, site: true }; }
    const g = U(c.a); return { id: g && g.id, name: g ? g.name : 'Visitor', phone: g && g.phone, visitor: !!(g && g.kind === 'guest'), siteTitle: (siteOf(c.site) || {}).title, online: !!g && online(g.id), last_seen: g && g.last_seen, photo: photoUrl(g) };
  }
  return card(u, U(c.a === u.id ? c.b : c.a));
}
// Ticks: how far the other side has received and read. In a website chat the visitor sees the office as one party.
function peer(u, c) {
  if (c.kind === 'site' && c.a === u.id) { const r = db.prepare('SELECT MAX(last) r, MAX(delivered) d FROM reads WHERE conv=? AND user_id<>?').get(c.id, u.id); return { read: r.r || 0, delivered: Math.max(r.d || 0, r.r || 0) }; }
  const o = c.kind === 'site' ? c.a : (c.a === u.id ? c.b : c.a);
  const r = db.prepare('SELECT last, delivered FROM reads WHERE conv=? AND user_id=?').get(c.id, o) || {};
  return { read: r.last || 0, delivered: Math.max(r.delivered || 0, r.last || 0) };
}
const prefOf = (uid, cid) => db.prepare('SELECT muted, mute_until, archived, pinned, cleared FROM prefs WHERE conv=? AND user_id=?').get(cid, uid) || {};
const isMuted = (p) => !!p.muted && (!p.mute_until || p.mute_until > now());   // muted for 8 hours, 1 week or always
function convOut(u, c) {
  const p = prefOf(u.id, c.id);
  const inbox = c.kind === 'site' && c.a !== u.id;
  return { id: c.id, kind: c.kind, site: c.site, bot: !!c.bot, inbox, with: otherParty(u, c), muted: isMuted(p), mute_until: isMuted(p) ? p.mute_until || null : null, archived: !!p.archived, pinned: !!p.pinned, peer_id: inbox ? c.a : null };
}

const fileRow = (id) => (id ? db.prepare('SELECT * FROM files WHERE id=?').get(id) : null);
function preview(m) {
  if (m.deleted) return 'This message was deleted';
  if (m.type === 'file') { const f = fileRow(m.file_id), mime = (f && f.mime) || '', meta = m.meta ? (typeof m.meta === 'string' ? JSON.parse(m.meta) : m.meta) : {}; const cap = meta.cap ? ' ' + meta.cap : '';
    return meta.voice ? '🎤 Voice message' : /^image\//.test(mime) ? '📷 Photo' + cap : /^video\//.test(mime) ? '🎥 Video' + cap : /^audio\//.test(mime) ? '🎵 Audio' : '📎 ' + (m.body || 'File'); }
  if (m.type === 'booking') return 'Book a consultation';
  if (m.type === 'contact') return '👤 ' + (m.body || 'Contact');
  if (m.type === 'location') return '📍 Location';
  return String(m.body || '').slice(0, 120);
}
function msgOut(m, c) {
  const s = U(m.sender), f = m.deleted ? null : fileRow(m.file_id), isBot = !!(s && s.kind === 'bot');
  if (isBot && !c) c = db.prepare('SELECT site FROM convs WHERE id=?').get(m.conv);
  const o = { id: m.id, conv: m.conv, sender: m.sender, sender_name: isBot ? botName(c && c.site) : s ? s.name : '', bot: isBot, staff: !!(s && (s.kind === 'portal')) && isStaff(s),
    type: m.deleted ? 'text' : m.type, body: m.deleted ? '' : m.body, meta: m.deleted ? null : m.meta ? JSON.parse(m.meta) : null, created: m.created,
    file: f ? { name: f.name, mime: f.mime, size: f.size, gone: !!f.gone, url: f.gone ? null : fileUrl(f.id) } : null };
  if (m.deleted) o.deleted = true;
  if (m.edited) o.edited = m.edited;
  if (m.fwd) o.fwd = true;
  if (m.cid) o.cid = m.cid;
  if (m.shadow) o.hold = true;   // only its sender ever receives it: stays on one tick
  return o;
}
function setLast(c) {
  const m = db.prepare('SELECT * FROM msgs WHERE conv=? AND shadow=0 ORDER BY id DESC LIMIT 1').get(c.id);
  if (m) db.prepare('UPDATE convs SET last_text=? WHERE id=?').run(preview(m), c.id);
}
// Record how far a person has received / read a chat and tell the chat (ticks).
function receipt(c, uid, o) {
  const r = db.prepare('SELECT last, delivered FROM reads WHERE conv=? AND user_id=?').get(c.id, uid) || {};
  const last = Math.max(r.last || 0, o.read || 0), del = Math.max(r.delivered || 0, o.delivered || 0, last);
  if (last === (r.last || 0) && del === (r.delivered || 0)) return;
  db.prepare('INSERT INTO reads(conv,user_id,last,delivered) VALUES (?,?,?,?) ON CONFLICT(conv,user_id) DO UPDATE SET last=excluded.last, delivered=excluded.delivered').run(c.id, uid, last, del);
  push(c, { t: 'rcpt', conv: c.id, uid, delivered: del, read: last });
}
function addMsg(conv, sender, type, body, fileId, meta, x) {
  x = x || {};
  const id = db.prepare('INSERT INTO msgs(conv,sender,type,body,file_id,meta,created,fwd,cid,shadow) VALUES (?,?,?,?,?,?,?,?,?,?)').run(conv.id, sender, type, body || null, fileId || null, meta ? JSON.stringify(meta) : null, now(), x.fwd ? 1 : 0, x.cid || null, x.shadow ? 1 : 0).lastInsertRowid;
  const row = db.prepare('SELECT * FROM msgs WHERE id=?').get(id), m = msgOut(row, conv);
  if (x.shadow) { pushUser(sender, { t: 'msg', m }); return m; }   // the receiver has blocked the sender: kept for the sender only
  db.prepare('UPDATE convs SET last_text=?, updated=? WHERE id=?').run(preview(row), now(), conv.id);
  db.prepare('UPDATE prefs SET archived=0 WHERE conv=? AND archived=1').run(conv.id);
  const got = new Set();
  for (const [ws, uid] of sockets) if (uid !== sender && ws.readyState === 1 && !got.has(uid) && canSee(U(uid), conv)) got.add(uid);
  push(conv, { t: 'msg', m });
  for (const uid of got) receipt(conv, uid, { delivered: Number(id) });
  if (type !== 'system') notifyAway(conv, sender, m, row);
  return m;
}
// Notification to the devices that are not connected. Never for a muted chat, never from a blocked sender (those return above),
// and never to the assistant or a website visitor (they have no devices here).
function notifyAway(conv, sender, m, row) {
  try {
    let to = [];
    if (conv.kind === 'direct') to = [conv.a === sender ? conv.b : conv.a];
    else { const ib = U(conv.b); to = [conv.a, ...(ib ? db.prepare("SELECT id FROM users WHERE kind='portal' AND firm=?").all(ib.firm).map((r) => r.id) : [])]; }
    for (const uid of new Set(to)) {
      if (uid === sender) continue;
      const u = U(uid); if (!u || !full(u) || !canSee(u, conv) || isMuted(prefOf(uid, conv.id))) continue;
      const live = new Set(); for (const [ws, w] of sockets) if (w === uid && ws.readyState === 1 && ws.sid) live.add(ws.sid);
      pushSvc.send(uid, { t: m.sender_name || 'Sampark', b: preview(row).slice(0, 160), c: conv.id, i: m.id }, live).catch(() => {});
    }
  } catch (e) { console.error('notify', e.message); }
}
// May this person write in this chat? A blocked sender is not told: the message stays with them on one tick.
function gate(u, c) {
  if (c.kind !== 'direct') return {};
  const o = c.a === u.id ? c.b : c.a;
  if (blocked(u.id, o)) return { error: 'Unblock this contact to send a message.' };
  return { shadow: blocked(o, u.id) };
}
function postMsg(u, c, o) {
  if (o.cid) { const ex = db.prepare('SELECT * FROM msgs WHERE sender=? AND cid=?').get(u.id, o.cid); if (ex) return { m: msgOut(ex, c), dup: true }; }
  const g = gate(u, c); if (g.error) return { error: g.error, code: 403 };
  if (c.kind === 'site' && c.a !== u.id && c.bot) { db.prepare('UPDATE convs SET bot=0 WHERE id=?').run(c.id); addMsg(c, botUser().id, 'system', 'The office has joined this chat.'); push(c, { t: 'conv', id: c.id, bot: false }); }
  let meta = o.meta || null;
  if (o.reply_to) {
    const q = db.prepare('SELECT * FROM msgs WHERE id=? AND conv=? AND deleted=0').get(+o.reply_to || 0, c.id);
    if (q && (!q.shadow || q.sender === u.id)) { const qo = msgOut(q, c); meta = Object.assign({}, meta, { q: { id: q.id, sender: q.sender, name: qo.sender_name, text: preview(q).slice(0, 140) } }); }
  }
  return { m: addMsg(c, u.id, o.type || 'text', o.body, o.fileId, meta, { fwd: o.fwd, cid: o.cid, shadow: g.shadow }) };
}

// ---------- realtime ----------
const sockets = new Map(); // ws -> user id
const tickets = new Map(); // one-time key for opening the live connection (the sign-in token never goes into an address)
function pushUser(uid, payload) { const d = JSON.stringify(payload); for (const [ws, u] of sockets) if (u === uid && ws.readyState === 1) ws.send(d); }
function push(conv, payload) {
  const c = db.prepare('SELECT * FROM convs WHERE id=?').get(conv.id || conv);
  const data = JSON.stringify(payload);
  for (const [ws, uid] of sockets) { if (ws.readyState === 1 && canSee(U(uid), c)) ws.send(data); }
}
// Online / last seen: told to the people this person has a chat with (never to someone they have blocked).
function presence(uid) {
  const u = U(uid); if (!u) return;
  const cs = db.prepare('SELECT * FROM convs WHERE a=? OR b=? ORDER BY updated DESC LIMIT 300').all(uid, uid);
  const data = JSON.stringify({ t: 'presence', uid, online: online(uid), last_seen: u.last_seen }), seen = new Map();
  for (const [ws, vid] of sockets) {
    if (vid === uid || ws.readyState !== 1) continue;
    let ok = seen.get(vid);
    if (ok === undefined) { const v = U(vid); ok = !!v && !blocked(uid, vid) && cs.some((c) => canSee(v, c)); seen.set(vid, ok); }
    if (ok) ws.send(data);
  }
}
// When a person comes online everything waiting for them counts as delivered (second tick).
function deliverAll(u) {
  const ib = isStaff(u) ? db.prepare("SELECT id FROM users WHERE kind='inbox' AND firm=?").get(u.firm) : null;
  const rows = db.prepare(`SELECT m.conv conv, MAX(m.id) mx FROM msgs m WHERE m.shadow=0 AND m.sender<>? AND m.conv IN (SELECT id FROM convs WHERE a=? OR b=? OR (kind='site' AND b=?)) GROUP BY m.conv`).all(u.id, u.id, u.id, ib ? ib.id : -1);
  for (const r of rows) { const c = db.prepare('SELECT * FROM convs WHERE id=?').get(r.conv); if (canSee(u, c)) receipt(c, u.id, { delivered: r.mx }); }
}

// ---------- assistant (portal's existing website chat) ----------
async function portalCall(p, body, ip) {
  const r = await fetch(PORTAL + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'kcportal', ...(ip ? { 'X-Forwarded-For': ip } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'Assistant unavailable'); e.data = j; throw e; }
  return j;
}
const firmQ = () => (FIRM_SLUG ? '?firm=' + encodeURIComponent(FIRM_SLUG) : '');
async function botReply(conv, text, ip, upto) {
  const bot = botUser(), site = (siteOf(conv.site) || {}).title || 'office';
  if (upto) receipt(conv, bot.id, { read: upto });
  push(conv, { t: 'typing', conv: conv.id, name: botName(conv.site), uid: bot.id });
  try {
    let tok = conv.portal_tok;
    if (!tok) { tok = (await portalCall('/api/public/chat/start' + firmQ(), {}, ip)).token; db.prepare('UPDATE convs SET portal_tok=? WHERE id=?').run(tok, conv.id); }
    const j = await portalCall('/api/public/chat/' + tok + '/message', { text }, ip);
    const fresh = db.prepare('SELECT bot FROM convs WHERE id=?').get(conv.id);
    if (!fresh || !fresh.bot) return; // office took over meanwhile
    addMsg(conv, bot.id, 'text', j.reply);
    if (j.booking) addMsg(conv, bot.id, 'booking', 'Book a paid online consultation', null, { url: j.url || PORTAL_PUBLIC + '/#/book' + firmQ() });
    if (j.human || j.ticket) addMsg(conv, bot.id, 'system', 'The ' + site + ' office has been informed and will reply here.');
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
    res.set({ 'Access-Control-Allow-Origin': o, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-File-Name', 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS', 'Access-Control-Max-Age': '600' });
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  // the chat app runs only its own scripts and may be shown inside the portal page of the same address
  if (/^\/app\/?($|index\.html)/.test(req.path)) res.set('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'");
  next();
});

// simple rate limiter: per signed-in person where there is one (an office shares one address), else per address
const hits = new Map();
const limit = (name, max, ms) => (req, res, next) => {
  const k = name + ':' + (req.u ? 'u' + req.u.id : req.ip), t = Date.now(), a = (hits.get(k) || []).filter((x) => t - x < ms);
  if (a.length >= max) return res.status(429).json({ error: 'Too many attempts. Please wait a little.' });
  a.push(t); hits.set(k, a); next();
};
setInterval(() => { const t = Date.now(); for (const [k, a] of hits) if (!a.some((x) => t - x < 3600000)) hits.delete(k); for (const [k, v] of tickets) if (v.exp < t) tickets.delete(k); }, 600000).unref();

const auth = (req, res, next) => {
  const h = req.headers.authorization || '';
  req.u = userByToken(h.startsWith('Bearer ') ? h.slice(7) : '');   // header only: a token in an address would end up in logs
  if (!req.u) return res.status(401).json({ error: 'Please sign in.' });
  if (!req.u.last_seen || Date.now() - Date.parse(req.u.last_seen) > 60000) db.prepare('UPDATE users SET last_seen=? WHERE id=?').run(now(), req.u.id);
  next();
};
const fullOnly = (req, res, next) => (full(req.u) ? next() : res.status(403).json({ error: 'Not available in this chat.' }));
const json = express.json({ limit: '64kb' });
const pub = (u) => ({ id: u.id, kind: u.kind, name: u.name, phone: u.phone, role: u.role, firm: u.firm, staff: isStaff(u), about: u.about || '', photo: photoUrl(u) });

app.get('/api/health', (req, res) => res.json({ ok: true }));

// Public site settings for a widget
app.get('/api/site/:key', (req, res) => {
  const s = siteOf(req.params.key); if (!s) return res.status(404).json({ error: 'Unknown site.' });
  res.json({ key: s.key, title: s.title, subtitle: s.subtitle || '', greeting: s.greeting, bot: !!s.bot, bot_name: botName(s.key), color: s.color || '#0b2a5b', max_file: GUEST_FILE });
});
// The offices a person can write to from the app and the product page
app.get('/api/sites', (req, res) => res.json(SITES.filter((s) => s.in_app).map((s) => ({ key: s.key, title: s.title, subtitle: s.subtitle || '' }))));

// Website visitor: a private chat with the site's inbox only
app.post('/api/guest', json, limit('guest', 20, 3600000), (req, res) => {
  const s = siteOf(str(req.body.site, 40)); if (!s) return res.status(404).json({ error: 'Unknown site.' });
  // a browser always names the website it is on: it must be an approved one (or Sampark's own page); no name, no chat
  const o = req.headers.origin; if (!o || !((s.origins || []).includes(o) || o.replace(/^https?:\/\//, '') === req.headers.host)) return res.status(403).json({ error: 'Not allowed from this website.' });
  let g = U(db.prepare("INSERT INTO users(kind,name,site) VALUES ('guest','Website visitor',?)").run(s.key).lastInsertRowid);
  db.prepare('UPDATE users SET name=? WHERE id=?').run('Visitor ' + g.id + ' (' + s.title + ')', g.id); g = U(g.id);
  const ib = inboxFor(s.inbox);
  const cid = db.prepare("INSERT INTO convs(kind,a,b,site,bot) VALUES ('site',?,?,?,?)").run(g.id, ib.id, s.key, s.bot ? 1 : 0).lastInsertRowid;
  res.json({ token: session(g.id, 90), conv: cid });
});

// Signed-in portal user (the portal cookie is passed through when Sampark is opened under the portal address, /sampark)
app.post('/api/portal-session', limit('ps', 600, 3600000), async (req, res) => {   // per address: a whole office opens the chat from one address
  const cookie = req.headers.cookie || '';
  if (!/kc_session=/.test(cookie)) return res.status(401).json({ error: 'Not signed in to the portal.' });
  try {
    const r = await fetch(PORTAL + '/api/me', { headers: { Cookie: cookie }, signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    if (!j.user) return res.status(401).json({ error: 'Not signed in to the portal.' });
    const p = j.user, firm = firmKey(j.tenant && j.tenant.name), phone = normPhone(p.phone), tid = +(j.tenant && j.tenant.id) || null;
    let u = db.prepare('SELECT * FROM users WHERE portal_uid=?').get(p.id);
    const phoneFree = phone && !db.prepare('SELECT 1 FROM users WHERE phone=? AND (portal_uid IS NULL OR portal_uid<>?)').get(phone, p.id);
    if (u) db.prepare('UPDATE users SET name=?, email=?, role=?, firm=?, tenant_id=COALESCE(?,tenant_id), phone=COALESCE(?,phone) WHERE id=?').run(p.name, p.email || null, p.role, firm, tid, phoneFree ? phone : null, u.id);
    else u = U(db.prepare("INSERT INTO users(kind,portal_uid,name,email,role,firm,tenant_id,phone) VALUES ('portal',?,?,?,?,?,?,?)").run(p.id, p.name, p.email || null, p.role, firm, tid, phoneFree ? phone : null).lastInsertRowid);
    u = U(u.id);
    // the firm inbox is tied to the portal's firm id the first time its staff sign in; from then on the name alone does not open it
    if (isStaff(u)) { const ib = inboxFor(j.tenant.name); if (tid && !ib.tenant_id) db.prepare('UPDATE users SET tenant_id=? WHERE id=?').run(tid, ib.id); }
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
app.post('/api/logout', auth, json, (req, res) => {
  if (req.body && req.body.endpoint) pushSvc.unsubscribe(req.u.id, req.body.endpoint);   // this device stops getting notifications
  db.prepare('DELETE FROM sessions WHERE token=?').run((req.headers.authorization || '').slice(7)); res.json({ ok: true });
});
// Notifications when the app is closed: the browser's subscription is kept per device
app.get('/api/push/key', auth, fullOnly, (req, res) => res.json({ key: pushSvc.publicKey }));
app.post('/api/push/subscribe', auth, fullOnly, json, limit('pushsub', 30, 3600000), (req, res) => {
  const b = req.body || {}, k = b.keys || {};
  if (!pushSvc.endpointOk(b.endpoint) || !pushSvc.keysOk(k.p256dh, k.auth)) return res.status(400).json({ error: 'This browser cannot receive notifications here.' });
  res.json({ ok: true, sid: pushSvc.subscribe(req.u.id, String(b.endpoint), String(k.p256dh), String(k.auth)) });
});
app.post('/api/push/unsubscribe', auth, fullOnly, json, (req, res) => res.json({ ok: true, removed: pushSvc.unsubscribe(req.u.id, (req.body || {}).endpoint) }));
app.get('/api/me', auth, (req, res) => res.json({ user: pub(req.u) }));
app.put('/api/me', auth, fullOnly, json, (req, res) => {
  const name = str(req.body.name, 80); if (name) db.prepare('UPDATE users SET name=? WHERE id=?').run(name, req.u.id);
  if (req.body.about != null) db.prepare('UPDATE users SET about=? WHERE id=?').run(str(req.body.about, 140) || null, req.u.id);
  if (req.u.kind === 'app' && req.body.password) {
    if (String(req.body.password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    db.prepare('UPDATE users SET pass=? WHERE id=?').run(bcrypt.hashSync(String(req.body.password), 10), req.u.id);
  }
  res.json({ user: pub(U(req.u.id)) });
});
// Profile photo: the app sends a small square JPEG (under 48 KB); kept beside the account, not as a chat file.
app.put('/api/me/photo', auth, fullOnly, limit('photo', 12, 3600000), express.raw({ type: () => true, limit: 64 * 1024 }), (req, res) => {
  const b = req.body;
  if (!Buffer.isBuffer(b) || b.length < 100 || b.length > 48 * 1024 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return res.status(400).json({ error: 'Please choose a photo.' });
  db.prepare('INSERT INTO avatars(user_id,data) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data').run(req.u.id, b);
  db.prepare('UPDATE users SET photo_ver=COALESCE(photo_ver,0)+1 WHERE id=?').run(req.u.id);
  res.json({ user: pub(U(req.u.id)) });
});
app.delete('/api/me/photo', auth, fullOnly, (req, res) => {
  db.prepare('DELETE FROM avatars WHERE user_id=?').run(req.u.id); db.prepare('UPDATE users SET photo_ver=0 WHERE id=?').run(req.u.id);
  res.json({ user: pub(U(req.u.id)) });
});
app.get('/api/avatar/:id/:sig', (req, res) => {
  const id = +req.params.id, [ver, sg] = String(req.params.sig).split('.'), u = U(id);
  if (!u || !u.photo_ver || String(u.photo_ver) !== ver || !sigOk(sg, 'a' + id + '.' + ver)) return res.status(404).end();
  const r = db.prepare('SELECT data FROM avatars WHERE user_id=?').get(id); if (!r) return res.status(404).end();
  res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=604800, immutable', 'Content-Security-Policy': "default-src 'none'; sandbox" }).end(Buffer.from(r.data));
});
// One-time key for the live connection (30 seconds, used once)
app.post('/api/ws-ticket', auth, json, limit('wst', 120, 600000), (req, res) => {
  const t = rand(24), sid = +(req.body || {}).sid || 0;   // sid: this device's notification id, so a connected device is not notified twice
  tickets.set(t, { uid: req.u.id, exp: Date.now() + 30000, sid: sid && db.prepare('SELECT 1 FROM push_subs WHERE id=? AND user_id=?').get(sid, req.u.id) ? sid : 0 });
  res.json({ ticket: t });
});

function convList(u) {
  const own = db.prepare('SELECT * FROM convs WHERE a=? OR b=? ORDER BY updated DESC LIMIT 300').all(u.id, u.id);
  let inbox = [];
  if (isStaff(u)) { const ib = db.prepare("SELECT * FROM users WHERE kind='inbox' AND firm=?").get(u.firm); if (ib && (ib.tenant_id ? ib.tenant_id === u.tenant_id : true)) inbox = db.prepare("SELECT * FROM convs WHERE kind='site' AND b=? AND last_text IS NOT NULL ORDER BY updated DESC LIMIT 300").all(ib.id); }
  return [...own, ...inbox.filter((c) => !own.some((o) => o.id === c.id))].map((c) => {
    const r = db.prepare('SELECT last FROM reads WHERE conv=? AND user_id=?').get(c.id, u.id), cl = prefOf(u.id, c.id).cleared || 0;
    const unread = db.prepare('SELECT COUNT(*) n FROM msgs WHERE conv=? AND id>? AND sender<>? AND shadow=0 AND deleted=0').get(c.id, Math.max(r ? r.last : 0, cl), u.id).n;
    // last line as this person sees it (their own held or hidden messages counted correctly)
    const lm = db.prepare("SELECT * FROM msgs WHERE conv=? AND (shadow=0 OR sender=?) AND type<>'system' AND id>? AND id NOT IN (SELECT msg FROM hidden WHERE user_id=? AND conv=?) ORDER BY id DESC LIMIT 1").get(c.id, u.id, cl, u.id, c.id);
    const o = convOut(u, c);
    o.last = lm ? preview(lm) : cl ? '' : c.last_text; o.updated = lm && lm.created > (c.updated || '') ? lm.created : c.updated; o.unread = unread;
    if (lm && lm.sender === u.id && !lm.deleted) { const p = peer(u, c); o.last_st = lm.shadow ? 0 : lm.id <= p.read ? 2 : lm.id <= p.delivered ? 1 : 0; }
    return o;
  }).sort((x, y) => (y.updated || '').localeCompare(x.updated || ''));
}
app.get('/api/convs', auth, (req, res) => res.json(convList(req.u)));

// Start a chat with a person by phone number
app.post('/api/convs', auth, fullOnly, json, (req, res) => {
  let other = null;
  if (req.body.user_id) {
    // by id only for a colleague of the same office or someone already in a chat with you; everyone else is found by their exact number
    other = U(+req.body.user_id);
    const known = other && db.prepare("SELECT 1 FROM convs WHERE kind='direct' AND a=? AND b=?").get(Math.min(req.u.id, other.id), Math.max(req.u.id, other.id));
    if (!other || !(known || (isStaff(req.u) && isStaff(other) && sameFirm(req.u, other)))) return res.status(404).json({ error: 'Person not found.' });
  } else { const p = normPhone(req.body.phone); if (!p) return res.status(400).json({ error: 'Enter a mobile number with country code.' }); other = db.prepare("SELECT * FROM users WHERE phone=? AND kind IN ('app','portal')").get(p); }
  if (!other || !full(other)) return res.status(404).json({ error: 'This number is not on Sampark yet.' + (APP_URL ? ' Invite them to ' + APP_URL.replace(/^https?:\/\//, '') : '') });
  if (other.id === req.u.id) return res.status(400).json({ error: 'That is your own number.' });
  const [a, b] = [Math.min(req.u.id, other.id), Math.max(req.u.id, other.id)];
  let c = db.prepare("SELECT * FROM convs WHERE kind='direct' AND a=? AND b=?").get(a, b);
  if (!c) c = db.prepare('SELECT * FROM convs WHERE id=?').get(db.prepare("INSERT INTO convs(kind,a,b) VALUES ('direct',?,?)").run(a, b).lastInsertRowid);
  res.json({ id: c.id });
});
// Chat with a firm/site from inside the app
app.post('/api/convs/site/:key', auth, fullOnly, (req, res) => {
  const s = siteOf(req.params.key); if (!s) return res.status(404).json({ error: 'Unknown.' });
  let c = db.prepare("SELECT * FROM convs WHERE kind='site' AND a=? AND site=?").get(req.u.id, s.key);
  if (!c) c = db.prepare('SELECT * FROM convs WHERE id=?').get(db.prepare("INSERT INTO convs(kind,a,b,site,bot) VALUES ('site',?,?,?,?)").run(req.u.id, inboxFor(s.inbox).id, s.key, s.bot ? 1 : 0).lastInsertRowid);
  res.json({ id: c.id });
});
// People you can reach easily: office colleagues of your firm and people you chatted with
app.get('/api/contacts', auth, fullOnly, (req, res) => {
  const colleagues = req.u.firm && isStaff(req.u) ? db.prepare("SELECT * FROM users WHERE kind='portal' AND firm=? AND id<>? ORDER BY name").all(req.u.firm, req.u.id).filter((x) => isStaff(x) && sameFirm(req.u, x)) : [];
  res.json({ colleagues: colleagues.map((x) => ({ id: x.id, name: x.name, role: x.role, photo: photoUrl(x), about: x.about || '' })), sites: SITES.filter((s) => s.in_app).map((s) => ({ key: s.key, title: s.title, subtitle: s.subtitle || '' })) });
});

const convFor = (req, res) => {
  const c = db.prepare('SELECT * FROM convs WHERE id=?').get(+req.params.id);
  if (!canSee(req.u, c)) { res.status(404).json({ error: 'Chat not found.' }); return null; }
  return c;
};
// Older messages: first from the server, then (for chats moved to the cloud storage) from the monthly archives.
const archCache = new Map();
async function archRows(a) {
  if (archCache.has(a.id)) return archCache.get(a.id);
  const rows = JSON.parse(zlib.gunzipSync(await store.getBuffer(a.drive_id)).toString('utf8'));
  archCache.set(a.id, rows); if (archCache.size > 40) archCache.delete(archCache.keys().next().value);
  return rows;
}
// What a person has removed for themselves: single messages (delete for me) and everything up to a point (clear chat)
const hiddenSet = (u, c) => { const s = new Set(db.prepare('SELECT msg FROM hidden WHERE user_id=? AND conv=?').all(u.id, c.id).map((r) => r.msg)); s.cleared = prefOf(u.id, c.id).cleared || 0; return s; };
const mayRead = (u, m, hid) => (!m.shadow || m.sender === u.id) && !hid.has(m.id) && m.id > (hid.cleared || 0);
// One message of a chat, also when it has been moved to the monthly archive
async function findMsg(c, id) {
  const m = db.prepare('SELECT * FROM msgs WHERE id=? AND conv=?').get(id, c.id); if (m) return m;
  const a = db.prepare('SELECT * FROM archives WHERE conv=? AND first_id<=? AND last_id>=?').get(c.id, id, id); if (!a) return null;
  try { return (await archRows(a)).find((x) => x.id === id) || null; } catch (e) { return null; }
}
app.get('/api/convs/:id/msgs', auth, async (req, res) => {
  const c = convFor(req, res); if (!c) return;
  const before = +req.query.before || 1e15, want = 60, hid = hiddenSet(req.u, c);
  let rows = db.prepare('SELECT * FROM msgs WHERE conv=? AND id<? AND id>? AND (shadow=0 OR sender=?) AND id NOT IN (SELECT msg FROM hidden WHERE user_id=? AND conv=?) ORDER BY id DESC LIMIT ?').all(c.id, before, hid.cleared, req.u.id, req.u.id, c.id, want).reverse();
  let edge = rows.length ? rows[0].id : before;
  try {
    while (rows.length < want) {
      const a = db.prepare('SELECT * FROM archives WHERE conv=? AND first_id<? AND last_id>? ORDER BY last_id DESC LIMIT 1').get(c.id, edge, hid.cleared);
      if (!a) break;
      const older = (await archRows(a)).filter((m) => m.id < edge && mayRead(req.u, m, hid));
      rows = older.slice(-(want - rows.length)).concat(rows);
      edge = Math.min(a.first_id, rows.length ? rows[0].id : a.first_id);
    }
  } catch (e) { console.error('archive read', e.message); }
  const first = rows.length ? rows[0].id : edge;
  const more = !!(db.prepare('SELECT 1 FROM msgs WHERE conv=? AND id<? AND id>?').get(c.id, first, hid.cleared) || db.prepare('SELECT 1 FROM archives WHERE conv=? AND first_id<? AND last_id>?').get(c.id, first, hid.cleared));
  res.json({ conv: convOut(req.u, c), msgs: rows.map((m) => msgOut(m, c)), more, peer: peer(req.u, c), stars: db.prepare('SELECT msg FROM stars WHERE user_id=? AND conv=?').all(req.u.id, c.id).map((r) => r.msg) });
});
const CID = /^[A-Za-z0-9_-]{6,40}$/;
app.post('/api/convs/:id/msgs', auth, json, limit('msg', 40, 60000), (req, res) => {
  const c = convFor(req, res); if (!c) return;
  const b = req.body || {}, type = full(req.u) && ['contact', 'location'].includes(b.type) ? b.type : 'text';
  let text = str(b.text, 4000), meta = null;
  if (type === 'contact') { const nm = str(b.name, 80), ph = normPhone(b.phone); if (!nm || !ph) return res.status(400).json({ error: 'Enter the name and the mobile number with country code.' }); text = nm; meta = { name: nm, phone: ph }; }
  else if (type === 'location') { const la = +b.lat, lo = +b.lng; if (!(Math.abs(la) <= 90) || !(Math.abs(lo) <= 180) || b.lat == null || b.lng == null) return res.status(400).json({ error: 'Location not available.' }); text = 'Location'; meta = { lat: +la.toFixed(6), lng: +lo.toFixed(6) }; }
  if (!text) return res.status(400).json({ error: 'Empty message.' });
  const r = postMsg(req.u, c, { type, body: text, meta, reply_to: b.reply_to, cid: CID.test(String(b.cid || '')) ? String(b.cid) : null });
  if (r.error) return res.status(r.code || 400).json({ error: r.error });
  res.json(r.m);
  if (r.dup) return;
  const fresh = db.prepare('SELECT * FROM convs WHERE id=?').get(c.id);
  if (type === 'text' && fresh.kind === 'site' && fresh.bot && fresh.a === req.u.id) botReply(fresh, text, req.ip, r.m.id).catch((e) => console.error('bot', e.message));
});
// Edit (own text, 15 minutes) and delete (for me: any message; for everyone: own message, 1 hour)
const ownMsg = (req, res, c) => {
  const m = db.prepare('SELECT * FROM msgs WHERE id=? AND conv=?').get(+req.params.mid || 0, c.id);
  if (!m || m.sender !== req.u.id || m.deleted) { res.status(404).json({ error: 'Message not found.' }); return null; }
  return m;
};
const tell = (c, m, payload) => (m.shadow ? pushUser(m.sender, payload) : push(c, payload));
app.put('/api/convs/:id/msgs/:mid', auth, json, limit('edit', 30, 60000), (req, res) => {
  const c = convFor(req, res); if (!c) return; const m = ownMsg(req, res, c); if (!m) return;
  const text = str(req.body.text, 4000);
  if (m.type !== 'text' || !text) return res.status(400).json({ error: 'Only a text message can be edited.' });
  if (Date.now() - Date.parse(m.created) > EDIT_MS) return res.status(403).json({ error: 'A message can be edited for 15 minutes after it is sent.' });
  if (text !== m.body) { db.prepare('UPDATE msgs SET body=?, edited=? WHERE id=?').run(text, now(), m.id); setLast(c); }
  const out = msgOut(db.prepare('SELECT * FROM msgs WHERE id=?').get(m.id), c);
  tell(c, m, { t: 'edit', m: out }); res.json(out);
});
app.post('/api/convs/:id/msgs/:mid/delete', auth, json, limit('del', 60, 60000), (req, res) => {
  const c = convFor(req, res); if (!c) return; const mid = +req.params.mid || 0;
  if (!(req.body && req.body.all)) {   // for me: also works for messages already moved to the archive
    if (mid < 1) return res.status(404).json({ error: 'Message not found.' });
    db.prepare('INSERT OR IGNORE INTO hidden(user_id,conv,msg) VALUES (?,?,?)').run(req.u.id, c.id, mid);
    db.prepare('DELETE FROM stars WHERE user_id=? AND msg=?').run(req.u.id, mid);
    return res.json({ ok: true, id: mid });
  }
  const m = ownMsg(req, res, c); if (!m) return;
  if (Date.now() - Date.parse(m.created) > DELETE_ALL_MS) return res.status(403).json({ error: 'A message can be deleted for everyone for 1 hour after it is sent.' });
  db.prepare('UPDATE msgs SET deleted=1, body=NULL, meta=NULL, file_id=NULL WHERE id=?').run(m.id);
  db.prepare('DELETE FROM stars WHERE msg=?').run(m.id);
  if (m.file_id && !db.prepare('SELECT 1 FROM msgs WHERE file_id=?').get(m.file_id)) {   // the file goes too, unless it was forwarded elsewhere
    const f = fileRow(m.file_id); db.prepare('UPDATE files SET gone=1 WHERE id=?').run(m.file_id);
    if (f && f.drive_id) store.trash(f.drive_id).catch((e) => console.error('trash', e.message));
  }
  setLast(c);
  tell(c, m, { t: 'del', conv: c.id, id: m.id }); res.json({ ok: true, id: m.id, all: true });
});
// Forward messages to other chats (up to 20 messages to 5 chats)
app.post('/api/forward', auth, fullOnly, json, limit('fwd', 20, 60000), (req, res) => {
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).slice(0, 20).map(Number).filter(Boolean), to = (Array.isArray(req.body.to) ? req.body.to : []).slice(0, 5).map(Number).filter(Boolean);
  if (!ids.length || !to.length) return res.status(400).json({ error: 'Choose a message and a chat.' });
  const src = [];
  for (const id of ids.sort((x, y) => x - y)) {
    const m = db.prepare('SELECT * FROM msgs WHERE id=? AND deleted=0').get(id), c = m && db.prepare('SELECT * FROM convs WHERE id=?').get(m.conv);
    if (!m || !canSee(req.u, c) || !mayRead(req.u, m, hiddenSet(req.u, c)) || !['text', 'file', 'contact', 'location'].includes(m.type)) return res.status(404).json({ error: 'Message not found.' });
    if (m.type === 'file') { const f = fileRow(m.file_id); if (!f || f.gone) return res.status(404).json({ error: 'This file is no longer available.' }); }
    src.push(m);
  }
  let sent = 0;
  for (const cid of to) {
    const c = db.prepare('SELECT * FROM convs WHERE id=?').get(cid);
    if (!canSee(req.u, c)) return res.status(404).json({ error: 'Chat not found.' });
    for (const m of src) { const meta = m.meta ? JSON.parse(m.meta) : null; if (meta) delete meta.q; const r = postMsg(req.u, c, { type: m.type, body: m.body, fileId: m.file_id, meta: meta && Object.keys(meta).length ? meta : null, fwd: true }); if (!r.error) sent++; }
  }
  res.json({ ok: true, sent });
});
// Search inside a chat; older=1 also reads the months already moved to the archive
app.get('/api/convs/:id/search', auth, limit('search', 30, 60000), async (req, res) => {
  const c = convFor(req, res); if (!c) return;
  const q = str(req.query.q, 80).toLowerCase(); if (q.length < 2) return res.json({ hits: [], older: false });
  const hid = hiddenSet(req.u, c), like = '%' + q.replace(/[\\%_]/g, (x) => '\\' + x) + '%';
  const capOf = (m) => { try { return String((typeof m.meta === 'string' ? JSON.parse(m.meta) : m.meta || {}).cap || '').toLowerCase(); } catch (e) { return ''; } };
  let rows = db.prepare("SELECT * FROM msgs WHERE conv=? AND deleted=0 AND type<>'system' AND id>? AND (shadow=0 OR sender=?) AND LOWER(body) LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 60").all(c.id, hid.cleared, req.u.id, like);
  const caps = db.prepare("SELECT * FROM msgs WHERE conv=? AND deleted=0 AND type='file' AND (shadow=0 OR sender=?) AND meta LIKE '%\"cap\"%' ORDER BY id DESC LIMIT 400").all(c.id, req.u.id).filter((m) => capOf(m).includes(q) && !rows.some((r) => r.id === m.id));
  rows = rows.concat(caps).filter((m) => !hid.has(m.id)).sort((x, y) => y.id - x.id);
  const archs = db.prepare('SELECT * FROM archives WHERE conv=? AND last_id>? ORDER BY last_id DESC LIMIT 36').all(c.id, hid.cleared);
  if (req.query.older && archs.length) {
    try { for (const a of archs) { if (rows.length >= 120) break; rows = rows.concat((await archRows(a)).filter((m) => !m.deleted && m.type !== 'system' && mayRead(req.u, m, hid) && (String(m.body || '').toLowerCase().includes(q) || capOf(m).includes(q))).reverse()); } }
    catch (e) { console.error('archive search', e.message); }
  }
  res.json({ hits: rows.slice(0, 120).map((m) => { const o = msgOut(m, c); return { id: m.id, created: m.created, sender: m.sender, sender_name: o.sender_name, text: preview(m) }; }), older: !req.query.older && archs.length > 0 });
});
// Mute, archive, pin (each person's own setting for a chat)
const MUTE_FOR = { '8h': 8 * 3600000, '1w': 7 * 864e5, always: 0 };
app.put('/api/convs/:id/prefs', auth, json, limit('prefs', 60, 60000), (req, res) => {
  const c = convFor(req, res); if (!c) return;
  const cur = Object.assign({ muted: 0, mute_until: null, archived: 0, pinned: 0 }, prefOf(req.u.id, c.id));
  if (!isMuted(cur)) { cur.muted = 0; cur.mute_until = null; }
  const v = (k) => (req.body[k] == null ? cur[k] : req.body[k] ? 1 : 0), n = { muted: v('muted'), archived: v('archived'), pinned: v('pinned'), mute_until: cur.mute_until };
  if (req.body.muted != null) { const ms = MUTE_FOR[String(req.body.mute_for || 'always')]; n.mute_until = n.muted && ms ? new Date(Date.now() + ms).toISOString() : null; }
  if (n.pinned && !cur.pinned && db.prepare('SELECT COUNT(*) n FROM prefs WHERE user_id=? AND pinned=1').get(req.u.id).n >= 3) return res.status(400).json({ error: 'You can pin up to 3 chats.' });
  db.prepare('INSERT INTO prefs(conv,user_id,muted,archived,pinned,mute_until) VALUES (?,?,?,?,?,?) ON CONFLICT(conv,user_id) DO UPDATE SET muted=excluded.muted, archived=excluded.archived, pinned=excluded.pinned, mute_until=excluded.mute_until').run(c.id, req.u.id, n.muted, n.archived, n.pinned, n.mute_until);
  res.json({ ok: true, muted: !!n.muted, mute_until: n.muted ? n.mute_until : null, archived: !!n.archived, pinned: !!n.pinned });
});
// Delete several messages for me at once
app.post('/api/convs/:id/hide', auth, json, limit('del', 60, 60000), (req, res) => {
  const c = convFor(req, res); if (!c) return;
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).slice(0, 100).map((x) => Math.floor(+x)).filter((x) => x > 0);
  if (!ids.length) return res.status(400).json({ error: 'Choose a message.' });
  const ins = db.prepare('INSERT OR IGNORE INTO hidden(user_id,conv,msg) VALUES (?,?,?)'), st = db.prepare('DELETE FROM stars WHERE user_id=? AND msg=?');
  for (const id of ids) { ins.run(req.u.id, c.id, id); st.run(req.u.id, id); }
  res.json({ ok: true, ids });
});
// Clear chat: everything up to now is removed for this person only (the other side keeps its copy)
app.post('/api/convs/:id/clear', auth, json, limit('clear', 20, 600000), (req, res) => {
  const c = convFor(req, res); if (!c) return;
  const top = db.prepare('SELECT MAX(id) m FROM msgs').get().m || 0;   // ids run across all chats, so this covers the whole chat
  db.prepare('INSERT INTO prefs(conv,user_id,cleared) VALUES (?,?,?) ON CONFLICT(conv,user_id) DO UPDATE SET cleared=excluded.cleared').run(c.id, req.u.id, top);
  db.prepare('DELETE FROM hidden WHERE user_id=? AND conv=?').run(req.u.id, c.id);
  db.prepare('DELETE FROM stars WHERE user_id=? AND conv=?').run(req.u.id, c.id);
  receipt(c, req.u.id, { read: db.prepare('SELECT MAX(id) m FROM msgs WHERE conv=? AND shadow=0').get(c.id).m || 0 });
  res.json({ ok: true });
});
// Starred messages (each person's own list). A short copy of the line is kept so the list still reads after the month is archived.
app.post('/api/convs/:id/msgs/:mid/star', auth, fullOnly, json, limit('star', 120, 60000), async (req, res) => {
  const c = convFor(req, res); if (!c) return; const mid = Math.floor(+req.params.mid) || 0;
  if (req.body && req.body.on === false) { db.prepare('DELETE FROM stars WHERE user_id=? AND msg=?').run(req.u.id, mid); return res.json({ ok: true, on: false }); }
  const m = await findMsg(c, mid);
  if (!m || m.deleted || m.type === 'system' || !mayRead(req.u, m, hiddenSet(req.u, c))) return res.status(404).json({ error: 'Message not found.' });
  if (db.prepare('SELECT COUNT(*) n FROM stars WHERE user_id=?').get(req.u.id).n >= 500) return res.status(400).json({ error: 'You can star up to 500 messages.' });
  db.prepare('INSERT OR REPLACE INTO stars(user_id,conv,msg,sender,text,created) VALUES (?,?,?,?,?,?)').run(req.u.id, c.id, m.id, m.sender, preview(m).slice(0, 200), m.created);
  res.json({ ok: true, on: true });
});
app.get('/api/starred', auth, fullOnly, (req, res) => {
  const out = [];
  for (const s of db.prepare('SELECT * FROM stars WHERE user_id=? ORDER BY msg DESC LIMIT 500').all(req.u.id)) {
    const c = db.prepare('SELECT * FROM convs WHERE id=?').get(s.conv); if (!canSee(req.u, c)) continue;
    const live = db.prepare('SELECT * FROM msgs WHERE id=?').get(s.msg), who = U(s.sender);
    out.push({ id: s.msg, conv: s.conv, with: otherParty(req.u, c).name, sender: s.sender, sender_name: who && who.kind === 'bot' ? botName(c.site) : who ? who.name : '', text: live ? preview(live).slice(0, 200) : s.text, created: s.created });
  }
  res.json(out);
});
// Block / unblock a person you have a chat with
app.get('/api/blocks', auth, fullOnly, (req, res) => res.json(db.prepare('SELECT u.id, u.name, u.phone FROM blocks b JOIN users u ON u.id=b.blocked WHERE b.user_id=? ORDER BY u.name').all(req.u.id)));
app.post('/api/blocks', auth, fullOnly, json, limit('block', 30, 600000), (req, res) => {
  const o = U(+req.body.user_id || 0);
  if (!o || !full(o) || o.id === req.u.id || !db.prepare("SELECT 1 FROM convs WHERE kind='direct' AND a=? AND b=?").get(Math.min(req.u.id, o.id), Math.max(req.u.id, o.id))) return res.status(404).json({ error: 'Person not found.' });
  if (req.body.on === false) db.prepare('DELETE FROM blocks WHERE user_id=? AND blocked=?').run(req.u.id, o.id);
  else db.prepare('INSERT OR IGNORE INTO blocks(user_id,blocked) VALUES (?,?)').run(req.u.id, o.id);
  const on = blocked(req.u.id, o.id);
  pushUser(o.id, { t: 'presence', uid: req.u.id, online: on ? false : online(req.u.id), last_seen: on ? null : req.u.last_seen });
  res.json({ ok: true, blocked: on });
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
app.post('/api/convs/:id/read', auth, json, limit('read', 120, 60000), (req, res) => {
  const c = convFor(req, res); if (!c) return;
  const top = db.prepare('SELECT MAX(id) m FROM msgs WHERE conv=? AND shadow=0').get(c.id).m || 0;
  receipt(c, req.u.id, { read: Math.min(Math.max(0, Math.floor(+req.body.last || 0)), top) });
  res.json({ ok: true });
});
app.post('/api/convs/:id/typing', auth, limit('typing', 30, 60000), (req, res) => {
  const c = convFor(req, res); if (!c) return;
  if (!(c.kind === 'direct' && (gate(req.u, c).error || gate(req.u, c).shadow))) push(c, { t: 'typing', conv: c.id, name: req.u.name, uid: req.u.id });
  res.json({ ok: true });
});

// Files: the browser sends a file in 8 MB pieces (resumable); when complete it goes to the firm's cloud storage and the server copy is deleted.
const tmpOf = (id) => path.join(store.TMP, 'u' + id);
function freeBytes() { try { const s = fs.statfsSync(store.TMP); return s.bavail * s.bsize; } catch (e) { return Infinity; } }
const extOf = (n) => (String(n).toLowerCase().match(/\.([a-z0-9]{1,6})$/) || [])[1] || '';
// What a person may send. Signed-in people: any file up to 1 GB. Website visitors: common papers, pictures and sound up to 25 MB.
function uploadProblem(u, c, name, size) {
  if (size < 1) return [400, 'Empty file.'];
  const g = gate(u, c); if (g.error) return [403, g.error];
  const day = db.prepare("SELECT COALESCE(SUM(size),0) s, COUNT(*) n FROM uploads WHERE user_id=? AND created > datetime('now','-1 day')").get(u.id);
  const open = db.prepare("SELECT COUNT(*) n FROM uploads WHERE user_id=? AND state IN ('open','saving')").get(u.id).n;
  if (!full(u)) {
    if (!GUEST_EXT.includes(extOf(name))) return [415, 'This kind of file cannot be sent here. Please send a PDF, a picture, a Word or Excel file, or a sound recording.'];
    if (size > GUEST_FILE) return [413, 'Files up to 25 MB can be sent here.'];
    if (day.s + size > GUEST_DAY || day.n >= 20) return [429, 'The limit for today has been reached. Please try tomorrow.'];
    if (open >= 1) return [429, 'Please wait for your other file to finish.'];
  } else {
    if (size > MAX_FILE) return [413, 'Files up to 1 GB can be sent.'];
    if (day.s + size > DAY_QUOTA) return [429, 'Daily limit of 3 GB reached. Please try tomorrow.'];
    if (open >= 6) return [429, 'Please wait for your other files to finish.'];
  }
  if (freeBytes() < size + 3 * 1024 ** 3) return [507, 'The server is busy. Please try again in a while.'];
  return null;
}
// Visitors: the first bytes must look like what the name says (a renamed program is refused).
function looksRight(ext, b) {
  const h = b.subarray(0, 12).toString('hex'), asc = b.subarray(0, 12).toString('latin1');
  if (ext === 'pdf') return asc.startsWith('%PDF');
  if (ext === 'jpg' || ext === 'jpeg') return h.startsWith('ffd8ff');
  if (ext === 'png') return h.startsWith('89504e47');
  if (ext === 'gif') return asc.startsWith('GIF8');
  if (ext === 'webp' || ext === 'wav') return asc.startsWith('RIFF');
  if (['docx', 'xlsx', 'pptx', 'odt'].includes(ext)) return h.startsWith('504b0304');
  if (['doc', 'xls', 'ppt'].includes(ext)) return h.startsWith('d0cf11e0');
  if (ext === 'rtf') return asc.startsWith('{\\rt');
  if (ext === 'txt' || ext === 'csv') return !b.subarray(0, 4096).includes(0);
  if (ext === 'webm') return h.startsWith('1a45dfa3');
  if (ext === 'ogg' || ext === 'opus') return asc.startsWith('OggS');
  if (ext === 'mp3') return asc.startsWith('ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
  if (ext === 'm4a') return asc.slice(4, 8) === 'ftyp';
  return false;
}
const THUMB = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{100,24000}$/;
function fileMeta(b) {
  const m = {}; if (!b) return null;
  const cap = str(b.caption, 1000); if (cap) m.cap = cap;
  if (typeof b.thumb === 'string' && THUMB.test(b.thumb)) m.thumb = b.thumb;
  if (b.voice) m.voice = 1;
  for (const k of ['dur', 'w', 'h']) { const v = Math.round(+b[k]); if (v > 0 && v < 100000) m[k] = v; }
  const x = {}; if (+b.reply_to > 0) x.reply_to = Math.floor(+b.reply_to); if (CID.test(String(b.cid || ''))) x.cid = String(b.cid);
  return Object.keys(m).length || Object.keys(x).length ? { m, x } : null;
}
app.post('/api/convs/:id/uploads', auth, json, limit('upstart', 60, 600000), (req, res) => {
  const c = convFor(req, res); if (!c) return;
  const size = Math.floor(+req.body.size || 0), name = str(req.body.name, 180).replace(/[\\/]/g, '_') || 'file', mime = str(req.body.mime, 100) || 'application/octet-stream';
  // a file the app is sending again after a lost connection (same client id): go on where it stopped, never store it twice
  const cid = CID.test(String(req.body.cid || '')) ? String(req.body.cid) : null;
  if (cid) {
    if (db.prepare('SELECT 1 FROM msgs WHERE sender=? AND cid=?').get(req.u.id, cid)) return res.json({ done: true });
    const ex = db.prepare("SELECT * FROM uploads WHERE user_id=? AND cid=? AND conv=? AND size=? AND state IN ('open','saving','error','done') ORDER BY created DESC LIMIT 1").get(req.u.id, cid, c.id, size);
    if (ex) return res.json(ex.state === 'open' ? { id: ex.id, chunk: CHUNK, received: ex.received } : { id: ex.id, chunk: CHUNK, received: ex.size, saving: true });
  }
  const bad = uploadProblem(req.u, c, name, size); if (bad) return res.status(bad[0]).json({ error: bad[1] });
  const id = rand(16), fm = full(req.u) ? fileMeta(req.body) : null;
  db.prepare('INSERT INTO uploads(id,conv,user_id,name,mime,size,meta,cid) VALUES (?,?,?,?,?,?,?,?)').run(id, c.id, req.u.id, name, mime, size, fm ? JSON.stringify(fm) : null, cid);
  fs.writeFileSync(tmpOf(id), '');
  res.json({ id, chunk: CHUNK, received: 0 });
});
const upFor = (req, res) => { const u = db.prepare('SELECT * FROM uploads WHERE id=?').get(String(req.params.uid).slice(0, 40)); if (!u || u.user_id !== req.u.id) { res.status(404).json({ error: 'Upload not found.' }); return null; } return u; };
app.get('/api/uploads/:uid', auth, (req, res) => { const u = upFor(req, res); if (u) res.json({ received: u.received, size: u.size, state: u.state, error: u.state === 'error' ? 'Could not save the file yet. It will be retried automatically.' : null }); });
app.put('/api/uploads/:uid', auth, limit('piece', 900, 600000), express.raw({ type: () => true, limit: CHUNK + 1024 }), (req, res) => {
  const u = upFor(req, res); if (!u) return;
  if (u.state !== 'open') return res.status(409).json({ received: u.received, state: u.state });
  const off = +req.query.offset || 0, buf = req.body;
  if (off !== u.received) return res.status(409).json({ received: u.received, state: u.state });
  if (!buf || !buf.length || u.received + buf.length > u.size) return res.status(400).json({ error: 'Bad piece.' });
  if (off === 0 && !full(req.u) && !looksRight(extOf(u.name), buf)) {
    fs.rmSync(tmpOf(u.id), { force: true }); db.prepare("UPDATE uploads SET state='dropped' WHERE id=?").run(u.id);
    return res.status(415).json({ error: 'This file does not look like what its name says. Please send the original file.' });
  }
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
    const c = db.prepare('SELECT * FROM convs WHERE id=?').get(u.conv), who = U(u.user_id);
    const fid = db.prepare('INSERT INTO files(token,name,mime,size,conv,uploader,drive_id) VALUES (?,?,?,?,?,?,?)').run(rand(16), u.name, u.mime, u.size, u.conv, u.user_id, driveId).lastInsertRowid;
    fs.rmSync(tmpOf(u.id), { force: true });
    db.prepare("UPDATE uploads SET state='done', error=NULL WHERE id=?").run(u.id);
    const fm = u.meta ? JSON.parse(u.meta) : {};
    const r = postMsg(who, c, { type: 'file', body: u.name, fileId: fid, meta: fm.m && Object.keys(fm.m).length ? fm.m : null, reply_to: fm.x && fm.x.reply_to, cid: fm.x && fm.x.cid });
    if (r.error) addMsg(c, u.user_id, 'file', u.name, fid, null, { shadow: 1 });   // blocked meanwhile: it stays with the sender
    pushUser(u.user_id, { t: 'upload', id: u.id, state: 'done' });
    const fresh = db.prepare('SELECT * FROM convs WHERE id=?').get(c.id);
    if (fresh.kind === 'site' && fresh.bot && fresh.a === u.user_id) { receipt(fresh, botUser().id, { read: r.m ? r.m.id : 0 }); addMsg(fresh, botUser().id, 'text', 'Thank you, the file has reached ' + ((siteOf(fresh.site) || {}).title || 'the office') + '. An advocate will look at it.'); }
  } catch (e) {
    console.error('save upload', e.message);
    db.prepare("UPDATE uploads SET state='error', error=?, tries=tries+1 WHERE id=?").run(String(e.message).slice(0, 200), u.id);
    pushUser(u.user_id, { t: 'upload', id: u.id, state: 'error', error: 'Could not save the file yet. It will be retried automatically.' });
  }
}
// Download: streamed straight from the cloud storage (supports resume / seeking). The link is signed and works for about a day.
app.get('/api/files/:id/:tok', async (req, res) => {
  const id = +req.params.id, [exp, sg] = String(req.params.tok).split('.');
  if (!(+exp > Date.now() / 1000) || !sigOk(sg, 'f' + id + '.' + exp)) return res.status(403).send('This link has expired. Please open the chat again.');
  const f = db.prepare('SELECT * FROM files WHERE id=? AND gone=0').get(id);
  if (!f) return res.status(404).send('This file is no longer available.');
  const inline = !req.query.dl && /^image\/(png|jpeg|gif|webp)$|^application\/pdf$|^audio\/|^video\/(mp4|webm)$/.test(f.mime);
  res.set({ 'Content-Type': inline ? f.mime : 'application/octet-stream', 'Content-Disposition': (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(f.name), 'Cache-Control': 'private, max-age=3600', 'Accept-Ranges': 'bytes', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox" });
  if (!f.drive_id) { const p = path.join(DATA, 'files', String(f.id)); if (!fs.existsSync(p)) return res.status(404).end(); return fs.createReadStream(p).pipe(res); }
  try {
    const r = await store.get(f.drive_id, req.headers.range);
    if (!r.ok && r.status !== 206) return res.status(502).send('Could not fetch the file. Please try again.');
    res.status(r.status === 206 ? 206 : 200);
    for (const h of ['content-length', 'content-range']) { const v = r.headers.get(h); if (v) res.set(h, v); }
    Readable.fromWeb(r.body).on('error', () => res.destroy()).pipe(res);
  } catch (e) { res.status(502).send('Could not fetch the file. Please try again.'); }
});
// Small single-request upload kept for older clients; same checks, same way (cloud storage, then deleted here).
app.post('/api/convs/:id/files', auth, limit('file', 20, 600000), express.raw({ type: () => true, limit: CHUNK }), (req, res) => {
  const c = convFor(req, res); if (!c) return;
  if (!req.body || !req.body.length) return res.status(400).json({ error: 'Empty file.' });
  let nm = 'file'; try { nm = decodeURIComponent(req.headers['x-file-name'] || 'file'); } catch (e) { /* keep "file" */ }
  const id = rand(16), name = str(nm, 180).replace(/[\\/]/g, '_') || 'file';
  const bad = uploadProblem(req.u, c, name, req.body.length) || (!full(req.u) && !looksRight(extOf(name), req.body) ? [415, 'This file does not look like what its name says. Please send the original file.'] : null);
  if (bad) return res.status(bad[0]).json({ error: bad[1] });
  db.prepare("INSERT INTO uploads(id,conv,user_id,name,mime,size,received,state) VALUES (?,?,?,?,?,?,?,'saving')").run(id, c.id, req.u.id, name, str(req.headers['content-type'], 100) || 'application/octet-stream', req.body.length, req.body.length);
  fs.writeFileSync(tmpOf(id), req.body);
  saveUpload(id);
  res.json({ ok: true, saving: true });
});

// Chats older than 30 days: compressed per chat per month into the cloud storage, then removed from the server.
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
    if (moved) { db.pragma('wal_checkpoint(TRUNCATE)'); db.exec('VACUUM'); console.log('archived', moved, 'messages'); }
  } catch (e) { console.error('archive', e.message); } finally { archiving = false; }
}
// Housekeeping: retry unsaved files, move any old server copies to the cloud storage, clear leftovers.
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
  const k = String(u.searchParams.get('ticket') || ''), tk = tickets.get(k); tickets.delete(k);   // one-time key from /api/ws-ticket
  const user = tk && tk.exp > Date.now() ? U(tk.uid) : null;
  if (!user) return sock.destroy();
  wss.handleUpgrade(req, sock, head, (ws) => {
    const first = !online(user.id);
    sockets.set(ws, user.id); ws.isAlive = true; ws.sid = tk.sid || 0;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('close', () => { sockets.delete(ws); if (!online(user.id)) { db.prepare('UPDATE users SET last_seen=? WHERE id=?').run(now(), user.id); presence(user.id); } });
    ws.on('message', () => {});
    try { if (first) presence(user.id); deliverAll(U(user.id)); } catch (e) { console.error('ws open', e.message); }
  });
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); } }, 30000).unref();
server.listen(PORT, () => console.log('Sampark on', PORT));
