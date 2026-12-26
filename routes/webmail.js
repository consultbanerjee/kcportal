'use strict';
// Webmail (Titan-style): the firm's own mailbox read live over IMAP and sent over SMTP.
// Mail stays on the mail server (Titan, Gmail, any IMAP host). The portal keeps only small helpers:
// labels, blocked senders, templates, recent addresses, per-user mail settings and the scheduled-send queue.
const L = require('../lib');
const AI = require('../aicore');
const AM = require('./aimail');
const { db, audit } = L;

db.exec(`
CREATE TABLE IF NOT EXISTS wm_labels (id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#3b6fd8', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS wm_msg_labels (tenant_id INTEGER NOT NULL, message_id TEXT NOT NULL, label_id INTEGER NOT NULL, PRIMARY KEY (tenant_id, message_id, label_id));
CREATE TABLE IF NOT EXISTS wm_blocked (id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, email TEXT NOT NULL, created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE (tenant_id, email));
CREATE TABLE IF NOT EXISTS wm_templates (id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, name TEXT NOT NULL, subject TEXT, html TEXT NOT NULL, created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS wm_addr (tenant_id INTEGER NOT NULL, email TEXT NOT NULL, name TEXT, used INTEGER NOT NULL DEFAULT 1, last_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (tenant_id, email));
CREATE TABLE IF NOT EXISTS wm_outbox (id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, to_list TEXT NOT NULL, subject TEXT, raw BLOB NOT NULL, send_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled', error TEXT, reply_folder TEXT, reply_uid INTEGER, created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP, sent_at TEXT);
CREATE INDEX IF NOT EXISTS wm_outbox_due ON wm_outbox(status, send_at);
`);
// 23.12.2026 (owner: fix e-mail issues): a mail marked sending when the server stopped is picked up again, and a failed send is retried 3 times with a growing wait
// 79r: sent_mark is written the moment the mail server accepts a mail. A row that carries it is never sent again by any retry, recovery or "Send now".
for (const [col, def] of [['attempts', 'INTEGER NOT NULL DEFAULT 0'], ['picked_at', 'TEXT'], ['sent_mark', 'TEXT']]) if (!db.prepare('PRAGMA table_info(wm_outbox)').all().some((x) => x.name === col)) db.exec(`ALTER TABLE wm_outbox ADD COLUMN ${col} ${def}`);
// 79r: Bcc addresses are kept apart from the mail, with the person who wrote it. Only that person and the firm administrator are shown them; they never go to the register, the audit line or other users' lists.
db.exec('CREATE TABLE IF NOT EXISTS wm_bcc (tenant_id INTEGER NOT NULL, message_id TEXT NOT NULL, user_id INTEGER, bcc TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (tenant_id, message_id))');
const MAX_TRIES = 3;
const flying = new Set();   // outbox rows this process is sending right now: recovery never hands one of these to a second run
const notFlying = () => (flying.size ? ' AND id NOT IN (' + [...flying].map(Number).join(',') + ')' : '');
function recoverStuck() {
  const cut = new Date(Date.now() - 10 * 60000).toISOString();
  // delivered, only the last step was interrupted: close it as sent (and file the Sent copy), never send it again
  for (const r of db.prepare("SELECT id, tenant_id, raw FROM wm_outbox WHERE status IN ('sending','scheduled','failed') AND sent_mark IS NOT NULL" + notFlying()).all()) {
    db.prepare("UPDATE wm_outbox SET status='sent', sent_at=COALESCE(sent_at,sent_mark), error=NULL, raw=X'' WHERE id=?").run(r.id);
    if (r.raw && r.raw.length) saveToSent(r.tenant_id, Buffer.from(r.raw)).catch(() => {});
  }
  db.prepare("UPDATE wm_outbox SET status='scheduled', send_at=?, error='Interrupted while sending; trying again' WHERE status='sending' AND sent_mark IS NULL AND COALESCE(picked_at,'')<? AND attempts<?" + notFlying()).run(new Date().toISOString(), cut, MAX_TRIES);
  db.prepare("UPDATE wm_outbox SET status='failed', error='Did not finish after 3 attempts. Check the Sent folder, then use Send now if it is not there.' WHERE status='sending' AND sent_mark IS NULL AND COALESCE(picked_at,'')<? AND attempts>=?" + notFlying()).run(cut, MAX_TRIES);
}

const conf = (tid) => AM.conf(tid);
const ready = (c) => !!(c.imap.host && c.imap.user && c.imap.pass);
const sendReady = (c) => !!(c.smtp.host && c.smtp.user && c.smtp.pass);
const EMAIL = /^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$/;

/* ---------- IMAP connection: one per firm, reused, commands run one after another ---------- */
let factory = null; const setImap = (f) => { factory = f; pool.clear(); };
function connectImap(c) {
  if (factory) return factory(c);
  const { ImapFlow } = require('imapflow');
  const cl = new ImapFlow({ host: c.imap.host, port: c.imap.port, secure: c.imap.port === 993, auth: { user: c.imap.user, pass: c.imap.pass }, logger: false });
  cl.on('error', () => {});
  return cl.connect().then(() => cl);
}
const pool = new Map();
setInterval(() => { for (const e of pool.values()) { const c = e.cl; if (c && c.usable !== false && c.noop) c.noop().catch(() => {}); } }, 240000).unref();
function withImap(tid, fn) {
  let e = pool.get(tid); if (!e) { e = { q: Promise.resolve(), cl: null, t: null }; pool.set(tid, e); }
  const run = e.q.then(async () => {
    clearTimeout(e.t);
    if (!e.cl || e.cl.usable === false) e.cl = await connectImap(conf(tid));
    try { return await fn(e.cl); }
    catch (err) { if (!e.cl || e.cl.usable === false || /connection|socket|closed|timeout/i.test(String(err && err.message))) { try { e.cl && e.cl.close && e.cl.close(); } catch (x) {} e.cl = null; } throw err; }
    finally { e.t = setTimeout(() => { const c = e.cl; e.cl = null; if (c) Promise.resolve(c.logout && c.logout()).catch(() => {}); }, 21600000); if (e.t.unref) e.t.unref(); }
  });
  e.q = run.catch(() => {});
  return run;
}
async function inBox(cl, path, fn) { const lock = await cl.getMailboxLock(path); try { return await fn(); } finally { lock.release(); } }

/* ---------- folders ---------- */
const SPECIAL = { '\\Inbox': 'inbox', '\\Sent': 'sent', '\\Drafts': 'drafts', '\\Trash': 'trash', '\\Junk': 'spam', '\\Archive': 'archive', '\\Flagged': 'flagged', '\\All': 'all' };
const NAME_GUESS = [['sent', /^(sent|sent items|sent mail|sent messages)$/i], ['drafts', /^drafts?$/i], ['trash', /^(trash|deleted|deleted items|bin)$/i], ['spam', /^(spam|junk|junk e-?mail)$/i], ['archive', /^archives?$/i], ['scheduled', /^(scheduled|outbox)$/i]];
const ORDER = ['inbox', 'drafts', 'sent', 'scheduled', 'archive', 'spam', 'trash'];
async function folders(cl, withStatus) {
  const list = await cl.list(withStatus ? { statusQuery: { messages: true, unseen: true } } : {});
  const out = list.filter((m) => !(m.flags && (m.flags.has ? m.flags.has('\\Noselect') : (m.flags || []).includes('\\Noselect')))).map((m) => {
    let sp = SPECIAL[m.specialUse] || (m.path.toUpperCase() === 'INBOX' ? 'inbox' : '');
    if (!sp) { const g = NAME_GUESS.find(([, re]) => re.test(m.name)); if (g) sp = g[0]; }
    return { path: m.path, name: m.path.toUpperCase() === 'INBOX' ? 'Inbox' : m.name, special: sp, delim: m.delimiter, unseen: m.status ? m.status.unseen || 0 : 0, total: m.status ? m.status.messages || 0 : 0 };
  });
  const seen = new Set(); for (const f of out) { if (f.special && f.special !== 'flagged' && f.special !== 'all') { if (seen.has(f.special)) f.special = ''; else seen.add(f.special); } }
  return out.filter((f) => f.special !== 'flagged' && f.special !== 'all').sort((a, b) => {
    const x = a.special ? ORDER.indexOf(a.special) : 99, y = b.special ? ORDER.indexOf(b.special) : 99;
    return x - y || a.path.localeCompare(b.path);
  });
}
async function specialPath(cl, kind, create) {
  const f = (await folders(cl, false)).find((x) => x.special === kind);
  if (f) return f.path;
  if (!create) return null;
  const nm = { archive: 'Archive', trash: 'Trash', spam: 'Spam', sent: 'Sent', drafts: 'Drafts' }[kind];
  try { await cl.mailboxCreate(nm); } catch (e) { /* may already exist under another case */ }
  return nm;
}

/* ---------- message helpers ---------- */
const flagsArr = (f) => (f ? (Array.isArray(f) ? f : [...f]) : []);
const addrs = (a) => (a || []).map((x) => ({ name: x.name || '', address: x.address || '' })).filter((x) => x.address || x.name);
function hasAttach(bs) {
  if (!bs) return false;
  if (bs.disposition === 'attachment') return true;
  if (bs.dispositionParameters && bs.dispositionParameters.filename && !/^text\//.test(bs.type || '')) return true;
  return (bs.childNodes || []).some(hasAttach);
}
// plain text of a mail that came only as HTML (for the preview line, quoting in replies and AI)
const htmlText = (h) => String(h || '').replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d|blockquote)>/gi, '\n').replace(/<li[^>]*>/gi, '\u2022 ')
  .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const textOf = (p) => p.text || htmlText(p.html);
const snippetOf = async (src) => {
  if (!src) return '';
  try { const p = await require('mailparser').simpleParser(src); return String(textOf(p) || '').replace(/\s+/g, ' ').trim().slice(0, 160); } catch (e) { return ''; }
};
const labelsFor = (tid, ids) => {
  const out = {}; const clean = ids.filter(Boolean); if (!clean.length) return out;
  const rows = db.prepare(`SELECT message_id, label_id FROM wm_msg_labels WHERE tenant_id=? AND message_id IN (${clean.map(() => '?').join(',')})`).all(tid, ...clean);
  for (const r of rows) (out[r.message_id] = out[r.message_id] || []).push(r.label_id);
  return out;
};
const rowOf = async (tid, m, labs) => ({
  uid: m.uid, seen: flagsArr(m.flags).includes('\\Seen'), flagged: flagsArr(m.flags).includes('\\Flagged'), answered: flagsArr(m.flags).includes('\\Answered'), draft: flagsArr(m.flags).includes('\\Draft'),
  subject: (m.envelope && m.envelope.subject) || '(no subject)', from: addrs(m.envelope && m.envelope.from), to: addrs(m.envelope && m.envelope.to),
  date: (m.envelope && m.envelope.date) || m.internalDate || null, size: m.size || 0, attach: hasAttach(m.bodyStructure), message_id: (m.envelope && m.envelope.messageId) || '',
  snippet: await snippetOf(m.source), labels: (labs && labs[(m.envelope && m.envelope.messageId) || '']) || [],
});
const FETCH_Q = { uid: true, flags: true, envelope: true, bodyStructure: true, internalDate: true, size: true, source: { start: 0, maxLength: 2500 } };

// parsed full messages are kept so the body, pictures and attachments do not download again.
// 79x: up to 200 messages or 150 MB for 30 minutes (was 40 for 10), so a mail opened or pre-read a while ago still opens at once.
const cache = new Map(); let cacheBytes = 0;
const CACHE_MS = 30 * 60000, CACHE_N = 200, CACHE_MAX = 150 * 1024 * 1024;
const cacheDel = (k) => { const h = cache.get(k); if (h) { cacheBytes -= h.n; cache.delete(k); } };
async function parsed(tid, cl, folder, uid) {
  const k = tid + '|' + folder + '|' + uid, hit = cache.get(k);
  if (hit && Date.now() - hit.t < CACHE_MS) return hit.p;
  const m = await inBox(cl, folder, () => cl.fetchOne(String(uid), { source: true, flags: true, uid: true }, { uid: true }));
  if (!m || !m.source) { const er = new Error('This message is no longer in the folder.'); er.status = 404; throw er; }
  const p = await require('mailparser').simpleParser(m.source);
  p._raw = m.source; p._flags = flagsArr(m.flags);
  cacheDel(k); const n = m.source.length || 0; cache.set(k, { t: Date.now(), p, n }); cacheBytes += n;
  while (cache.size > CACHE_N || (cacheBytes > CACHE_MAX && cache.size > 1)) cacheDel(cache.keys().next().value);
  return p;
}
const cached = (tid, folder, uid) => { const h = cache.get(tid + '|' + folder + '|' + uid); return h && Date.now() - h.t < CACHE_MS ? h.p : null; };
const dropCache = (tid, folder) => { for (const k of [...cache.keys()]) if (k.startsWith(tid + '|' + folder + '|')) cacheDel(k); };

/* ---------- 79x: the last folder list and the last message lists, kept in the database ----------
   The Mail screen is drawn from these at once (also straight after a restart) and the mail server is asked afterwards. Only this firm's rows are read: the firm id is part of the key. */
db.exec('CREATE TABLE IF NOT EXISTS wm_snap (tenant_id INTEGER NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (tenant_id, kind, key))');
const snapGet = (tid, kind, key) => { const r = db.prepare('SELECT body, at FROM wm_snap WHERE tenant_id=? AND kind=? AND key=?').get(tid, kind, key); if (!r) return null; try { return { o: JSON.parse(r.body), at: r.at }; } catch (e) { return null; } };
function snapPut(tid, kind, key, o) {
  try {
    db.prepare('INSERT INTO wm_snap(tenant_id,kind,key,body,at) VALUES (?,?,?,?,?) ON CONFLICT(tenant_id,kind,key) DO UPDATE SET body=excluded.body, at=excluded.at').run(tid, kind, key, JSON.stringify(o), new Date().toISOString());
    if (kind === 'list') db.prepare("DELETE FROM wm_snap WHERE tenant_id=? AND kind='list' AND key NOT IN (SELECT key FROM wm_snap WHERE tenant_id=? AND kind='list' ORDER BY at DESC LIMIT 40)").run(tid, tid);
  } catch (e) { console.error('webmail snapshot', e.message); }
}
// kept lists of one folder are corrected on the spot when mail is marked, moved or deleted there, so a kept list never shows what the user has just changed
function snapEdit(tid, folder, fn) {
  for (const r of db.prepare("SELECT key, body FROM wm_snap WHERE tenant_id=? AND kind='list'").all(tid)) {
    if (r.key.split('\n')[0] !== folder) continue;
    try { const o = JSON.parse(r.body); fn(o); db.prepare("UPDATE wm_snap SET body=? WHERE tenant_id=? AND kind='list' AND key=?").run(JSON.stringify(o), tid, r.key); } catch (e) { db.prepare("DELETE FROM wm_snap WHERE tenant_id=? AND kind='list' AND key=?").run(tid, r.key); }
  }
}
const snapMark = (tid, folder, uids, ch) => { snapEdit(tid, folder, (o) => { for (const x of o.items || []) if (uids.includes(x.uid)) { if (ch.seen != null) x.seen = !!ch.seen; if (ch.flagged != null) x.flagged = !!ch.flagged; } }); if (String(folder).toUpperCase() === 'INBOX') require('../lib/mailhub').indexMark(tid, uids, ch); };
const snapDrop = (tid, folder, uids) => { snapEdit(tid, folder, (o) => { const n = (o.items || []).length; o.items = (o.items || []).filter((x) => !uids.includes(x.uid)); o.total = Math.max(0, (o.total || 0) - (n - o.items.length)); }); if (String(folder).toUpperCase() === 'INBOX') require('../lib/mailhub').indexDrop(tid, uids); };
// lists of every other folder of the firm are forgotten (mail arrived there, a mail was sent, a draft saved): they are read again when opened
const snapForget = (tid, keepFolder) => { for (const r of db.prepare("SELECT key FROM wm_snap WHERE tenant_id=? AND kind='list'").all(tid)) { const f = r.key.split('\n')[0]; if (f !== keepFolder && f.toUpperCase() !== 'INBOX') db.prepare("DELETE FROM wm_snap WHERE tenant_id=? AND kind='list' AND key=?").run(tid, r.key); } };
const listKey = (folder, page, per, f) => [folder, page, per, f || ''].join('\n');

function blockedList(tid) { return db.prepare('SELECT email FROM wm_blocked WHERE tenant_id=?').all(tid).map((r) => r.email); }
// 79r: a blocked entry is one whole address (name@firm.com) or one whole domain (@firm.com). It is compared exactly, after tidying both sides
// (capitals, spaces, angle brackets, a trailing dot): never by "contains", so blocking a@b.com does not catch xa@b.com, a@b.com.other.org or a sender whose name mentions it.
const normAddr = (s) => { let v = String(s == null ? '' : s).normalize('NFKC').trim().toLowerCase(); const m = /<([^<>]*)>\s*$/.exec(v); if (m) v = m[1].trim(); return v.replace(/^mailto:/, '').replace(/\s+/g, '').replace(/\.+$/, ''); };
const DOMAIN = /^@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
function blockMatch(entries, addr) {
  const a = normAddr(addr), at = a.lastIndexOf('@'); if (at < 1) return false;
  const dom = a.slice(at);
  return (entries || []).some((e) => { const x = normAddr(e); return x && (x[0] === '@' ? x === dom : x === a); });
}
// the mail server's own "from" search is a "contains" search, so it is used only to shortlist; each shortlisted mail is then checked exactly on its sender address
async function exactBlockedUids(cl, entries) {
  const cand = new Set(), hits = [];
  for (const e of entries) { const x = normAddr(e); if (x) for (const u of (await cl.search({ from: x }, { uid: true })) || []) cand.add(u); }
  if (cand.size) for await (const m of cl.fetch([...cand].join(','), { uid: true, envelope: true }, { uid: true })) { const f = m.envelope && m.envelope.from && m.envelope.from[0]; if (f && blockMatch(entries, f.address)) hits.push(m.uid); }
  return hits;
}
function rememberAddr(tid, list) {
  const up = db.prepare("INSERT INTO wm_addr(tenant_id,email,name) VALUES (?,?,?) ON CONFLICT(tenant_id,email) DO UPDATE SET used=used+1, last_at=CURRENT_TIMESTAMP, name=COALESCE(NULLIF(excluded.name,''),wm_addr.name)");
  for (const a of list) if (a && a.address && EMAIL.test(a.address)) up.run(tid, a.address.toLowerCase(), L.str(a.name, 120));
}
function parseList(s) {
  const out = [];
  for (const part of String(s || '').split(/[,;\n]+/)) {
    const t = part.trim(); if (!t) continue;
    const m = t.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
    const a = m ? { name: m[1].trim(), address: m[2].trim() } : { name: '', address: t };
    if (!EMAIL.test(a.address)) { const e = new Error('Not a valid e-mail address: ' + t.slice(0, 80)); e.status = 400; throw e; }
    out.push(a);
  }
  return out;
}

/* ---------- compose a message (raw RFC 822) ---------- */
async function buildRaw(tid, user, b, files, cl) {
  const c = conf(tid), MailComposer = require('nodemailer/lib/mail-composer');
  const to = parseList(b.to), cc = parseList(b.cc), bcc = parseList(b.bcc);
  const from = c.fromName ? { name: c.fromName, address: c.smtp.user || c.imap.user } : (c.smtp.user || c.imap.user);
  const attachments = (files || []).map((f) => ({ filename: f.originalname, content: f.buffer, contentType: f.mimetype }));
  if (b.fwd_folder && b.fwd_uid && cl) {   // forward: bring the original attachments along
    const keep = String(b.fwd_keep || '').split(',').filter(Boolean).map(Number);
    const p = await parsed(tid, cl, b.fwd_folder, L.int(b.fwd_uid));
    (p.attachments || []).forEach((a, i) => { if (!keep.length || keep.includes(i)) attachments.push({ filename: a.filename || 'attachment', content: a.content, contentType: a.contentType, cid: a.cid || undefined }); });
  }
  const html = String(b.html || '').slice(0, 2000000), text = String(b.text || '').slice(0, 500000);
  const mail = new MailComposer({ from, to, cc: cc.length ? cc : undefined, bcc: bcc.length ? bcc : undefined, subject: L.str(b.subject, 400), html: html || undefined, text: text || undefined,
    inReplyTo: L.str(b.in_reply_to, 500) || undefined, references: L.str(b.references, 4000) || undefined, attachments, keepBcc: true, headers: { 'X-Mailer': 'Portal Webmail' } });
  const raw = await new Promise((ok, no) => mail.compile().build((e, m) => (e ? no(e) : ok(m))));
  const mm = /^message-id:[ \t]*(<[^<>\r\n]+>)/im.exec(headOf(raw));
  return { raw, to, cc, bcc, from: c.smtp.user || c.imap.user, msgId: mm ? mm[1] : '' };
}
const headOf = (raw) => { const s = Buffer.from(raw).subarray(0, 65536).toString('latin1'), i = s.indexOf('\r\n\r\n'); return i < 0 ? s : s.slice(0, i + 2); };
// what goes to the mail server never carries a Bcc line, whatever built the message
function stripBcc(raw) {
  const b = Buffer.from(raw), s = b.subarray(0, 65536).toString('latin1'), i = s.indexOf('\r\n\r\n'); if (i < 0) return raw;
  const head = s.slice(0, i + 2); if (!/^bcc:/im.test(head)) return raw;
  return Buffer.concat([Buffer.from(head.replace(/^bcc:.*\r\n(?:[ \t].*\r\n)*/gim, ''), 'latin1'), b.subarray(i + 2)]);
}
const saveBcc = (tid, msgId, userId, list) => { if (msgId && list && list.length) db.prepare('INSERT OR REPLACE INTO wm_bcc(tenant_id,message_id,user_id,bcc) VALUES (?,?,?,?)').run(tid, msgId, userId || null, JSON.stringify(list.map((x) => ({ name: x.name || '', address: x.address })))); };
// may this person be shown the Bcc addresses of a mail? only its writer and the firm administrator
const bccOwner = (user, ownerId) => !!user && (user.role === 'admin' || (!!ownerId && ownerId === user.id));
// an outbox row's addresses: to = everyone the mail server must deliver to; vis = To and Cc only (what may be shown and entered); bcc = hidden copies.
// A row queued before 79r has no split, so To and Cc are read from the stored mail itself.
function envOf(r) {
  let e = {}; try { e = JSON.parse(r.to_list) || {}; } catch (x) {}
  const all = Array.isArray(e.to) ? e.to : [];
  if (!Array.isArray(e.vis)) {
    const h = r.raw && r.raw.length ? headOf(r.raw).replace(/\r\n[ \t]+/g, ' ') : '', shown = new Set();
    for (const line of h.split('\r\n')) if (/^(to|cc):/i.test(line)) for (const a of line.match(/[^\s<>,;:"]+@[^\s<>,;:"]+/g) || []) shown.add(a.toLowerCase());
    e.vis = h ? all.filter((a) => shown.has(String(a).toLowerCase())) : []; e.bcc = all.filter((a) => !e.vis.includes(a));
    if (!h) { e.vis = all.slice(0, 1); e.bcc = []; }   // nothing left to read from: show the first address only
  }
  return { from: e.from, to: all, vis: e.vis, bcc: Array.isArray(e.bcc) ? e.bcc : [] };
}
let smtpSend = null; const setSmtp = (f) => { smtpSend = f; };
async function deliver(tid, env, raw) {
  require('../lib/viewguard').refuse();   // 79zd: nothing is sent while a Super Admin is only viewing a firm
  const c = conf(tid);
  if (smtpSend) return smtpSend(c, env, raw);
  const tr = require('nodemailer').createTransport({ host: c.smtp.host, port: c.smtp.port, secure: c.smtp.port === 465, auth: { user: c.smtp.user, pass: c.smtp.pass }, connectionTimeout: 60000, socketTimeout: 300000 });
  await tr.sendMail({ envelope: { from: env.from, to: env.to }, raw: stripBcc(raw) });
}
// 79w (owner 24.12.2026): a copy of every mail sent is always filed in Sent; there is no setting that turns it off.
const fileSent = (tid, raw) => withImap(tid, async (cl) => { const p = await specialPath(cl, 'sent', true); await cl.append(p, raw, ['\\Seen']); dropCache(tid, p); });
// 79z: the copy goes through the mail hub: tried at once, and when the mail server does not take it the hub timer tries again with a growing wait
// and marks the Sent record if it could not be filed at all. id = the Sent record row written by hubRecord.
async function saveToSent(tid, raw, id) {
  if (id) { try { await require('../lib/mailhub').copyNow(id); } catch (e) { console.error('webmail sent copy', e.message); } return; }
  await fileSent(tid, raw).catch((e) => console.error('webmail sent copy', e.message));
}
// the portal Sent record (lib/mailhub.js): one row for every mail, sent or failed. Only To and Cc are written, never Bcc.
const hubRecord = (tid, o) => { try { return require('../lib/mailhub').record(tid, { sender: 'firm', box: 'firm', category: 'general', copy: o.status === 'failed' ? 'none' : 'own', ...o }); } catch (e) { return 0; /* never stops a send */ } };
async function markAnswered(tid, folder, uid) {
  if (!folder || !uid) return;
  await withImap(tid, (cl) => inBox(cl, folder, () => cl.messageFlagsAdd(String(uid), ['\\Answered'], { uid: true }))).catch(() => {});
}

/* ---------- scheduled sending ---------- */
async function sendDue() {
  recoverStuck();
  const due = db.prepare("SELECT * FROM wm_outbox WHERE status='scheduled' AND send_at<=? ORDER BY send_at LIMIT 20").all(new Date().toISOString());
  for (const r of due) {
    const pk = new Date().toISOString(); let delivered = false;
    if (flying.has(r.id) || db.prepare("UPDATE wm_outbox SET status='sending', picked_at=?, attempts=attempts+1 WHERE id=? AND status='scheduled' AND sent_mark IS NULL").run(pk, r.id).changes !== 1) continue;
    flying.add(r.id);
    try {
      const env = envOf(r);
      if (!AI.svc(r.tenant_id, 'mailout')) throw new Error('E-mail sending is switched off for this firm.');
      await deliver(r.tenant_id, { from: env.from, to: env.to }, r.raw);
      delivered = true;
      const at = new Date().toISOString();
      db.prepare('UPDATE wm_outbox SET sent_mark=? WHERE id=?').run(at, r.id);   // the sent marker comes first and on its own, so nothing after it can cause a second send
      require('./register').record(r.tenant_id, 'out', { party: env.vis.join(', '), subject: r.subject, mode: 'E-mail', remarks: 'Auto-entered from scheduled e-mail', email: env.vis[0], created_by: r.created_by, tracking: 'outbox-' + r.id });   // To and Cc only, never Bcc; one number per mail
      db.prepare("UPDATE wm_outbox SET status='sent', sent_at=?, error=NULL, raw=X'' WHERE id=?").run(at, r.id);
      const hid = hubRecord(r.tenant_id, { message_id: msgIdOf(r.raw), from: env.from, to: env.vis, subject: r.subject, attachments: attOf(r), user_id: r.created_by, status: 'sent', source: 'scheduled e-mail', copy: 'pending', raw: r.raw, ref: (db.prepare("SELECT no FROM register WHERE tenant_id=? AND kind='out' AND tracking=?").get(r.tenant_id, 'outbox-' + r.id) || {}).no });
      await saveToSent(r.tenant_id, r.raw, hid); await markAnswered(r.tenant_id, r.reply_folder, r.reply_uid);
    } catch (e) {
      const tries = (r.attempts || 0) + 1, msg = String(e.message).slice(0, 200);
      // only the run that claimed the row may change it; if the mail was already delivered it is never rescheduled
      if (delivered) db.prepare("UPDATE wm_outbox SET status='sent', sent_at=?, sent_mark=COALESCE(sent_mark,?), error=NULL, raw=X'' WHERE id=?").run(new Date().toISOString(), new Date().toISOString(), r.id);
      else if (tries < MAX_TRIES) db.prepare("UPDATE wm_outbox SET status='scheduled', send_at=?, error=? WHERE id=? AND status='sending' AND picked_at=?").run(new Date(Date.now() + Math.pow(2, tries) * 120000).toISOString(), 'Attempt ' + tries + ' failed, will retry: ' + msg, r.id, pk);
      else if (db.prepare("UPDATE wm_outbox SET status='failed', error=? WHERE id=? AND status='sending' AND picked_at=?").run(msg, r.id, pk).changes === 1) { const ev = envOf(r); hubRecord(r.tenant_id, { message_id: msgIdOf(r.raw), from: ev.from, to: ev.vis, subject: r.subject, attachments: attOf(r), user_id: r.created_by, status: 'failed', error: msg, source: 'scheduled e-mail' }); }
    } finally { flying.delete(r.id); }
  }
}
const msgIdOf = (raw) => { const m = raw && raw.length ? /^message-id:[ \t]*(<[^<>\r\n]+>)/im.exec(headOf(raw)) : null; return m ? m[1] : ''; };
const attOf = (r) => { try { const a = (JSON.parse(r.to_list) || {}).att; return Array.isArray(a) ? a : []; } catch (e) { return []; } };
function warmAll() {
  let rows = []; try { rows = db.prepare('SELECT id FROM tenants').all(); } catch (e) {}
  const FC = (global.__wmFC = global.__wmFC || new Map());
  for (const r of rows) { try { if (ready(conf(r.id))) withImap(r.id, (cl) => folders(cl, true)).then((l) => { FC.set(r.id, { t: Date.now(), list: l }); snapPut(r.id, 'folders', '', l); }).catch(() => {}); } catch (e) {} }
}
function startWorker() { setTimeout(warmAll, 4000).unref(); setInterval(warmAll, 900000).unref(); setInterval(() => { sendDue().catch((e) => console.error('webmail outbox', e.message)); }, 30000).unref(); }

/* ---------- the safe HTML view of a message ---------- */
function htmlDoc(p, base, imgs) {
  let h = String(p.html || '');
  h = h.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<(iframe|object|embed|form|meta|base|link)[^>]*>/gi, '');
  h = h.replace(/\bcid:([^"'\s)>]+)/gi, (m, id) => `${base}&cid=${encodeURIComponent(id)}`);
  if (!imgs) h = h.replace(/(<img[^>]*?)\ssrc=(["'])(https?:[^"']*)\2/gi, '$1 data-blocked="1" src=""');
  return `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>body{margin:0;padding:4px 2px;font:14px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1c2230;word-wrap:break-word;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}blockquote{margin:0 0 0 .6em;padding-left:.8em;border-left:3px solid #d5dbe8;color:#4a5568}pre{white-space:pre-wrap}</style></head><body>${h}</body></html>`;
}

module.exports = (app) => {
  // The folder list (with counts) is the slowest call to the mail server; keep it for 20 s, and forget it on any change.
  const FCACHE = (global.__wmFC = global.__wmFC || new Map());
  // 79x: a change by one firm marks only that firm's folder counts as old (they are still shown at once, and read again behind the screen)
  app.use('/api/wm', (req, res, next) => { if (req.method !== 'GET' && req.user && req.user.tenant_id) { const h = FCACHE.get(req.user.tenant_id); if (h) h.t = 0; } next(); });
  const FBUSY = new Set();
  const foldersNow = async (tid) => { const list = await withImap(tid, (cl) => folders(cl, true)); FCACHE.set(tid, { t: Date.now(), list }); snapPut(tid, 'folders', '', list); return list; };
  const foldersBehind = (tid) => { if (FBUSY.has(tid)) return; FBUSY.add(tid); foldersNow(tid).catch(() => {}).then(() => FBUSY.delete(tid)); };
  const T = (req) => req.user.tenant_id;
  const Ctl = () => require('./control');
  const allowed = (u) => u && ['admin', 'advocate', 'staff'].includes(u.role) && (u.role === 'admin' || Ctl().canUse(u, 'email') || Ctl().canUse(u, 'mailout'));
  const gate = [L.need('admin', 'advocate', 'staff'), (req, res, next) => {
    if (!allowed(req.user)) return res.status(403).json({ error: 'E-mail is not enabled for you. Please ask your firm administrator.' });
    if (!ready(conf(T(req)))) return res.status(400).json({ error: 'The firm mailbox is not set up yet. Please contact the portal provider.', setup: true });
    next();
  }];
  const fail = (res, e) => res.status(e.status || 502).json({ error: e.status ? e.message : 'Mail server: ' + String((e && e.message) || e).slice(0, 160) });
  const W = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { fail(res, e); } };
  app.use('/api/wm', (req, res, next) => { if (req.method !== 'GET' && req.user && req.user.tenant_id && !/^\/(flags|move|delete|empty|settings|label|labels|templates)(\/|$)/.test(req.path)) { const t = req.user.tenant_id; res.on('finish', () => { try { snapForget(t, null); } catch (e) { /* the lists are simply read again */ } }); } next(); });
  const multer = require('multer');
  const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 20 } });
  const upMw = (req, res, next) => up.array('files', 20)(req, res, (e) => (e ? res.status(400).json({ error: e.code === 'LIMIT_FILE_SIZE' ? 'An attachment is larger than 25 MB.' : 'Could not read the attachments.' }) : next()));
  const uidsOf = (b) => (Array.isArray(b.uids) ? b.uids : [b.uid]).map((x) => L.int(x)).filter((x) => x > 0).slice(0, 500);
  const userSet = (req) => { try { return JSON.parse(AI.getS(T(req), 'wm_u' + req.user.id, '{}')) || {}; } catch (e) { return {}; } };

  /* status + settings */
  app.get('/api/wm/status', L.need('admin', 'advocate', 'staff'), (req, res) => {
    const c = conf(T(req)), s = userSet(req);
    res.json({ allowed: allowed(req.user), ready: ready(c), address: c.imap.user || '', mine: [c.imap.user, c.smtp.user].filter(Boolean).map((x) => String(x).toLowerCase()), name: c.fromName || '', canSend: sendReady(c) && AI.svc(T(req), 'mailout'), ai: AI.on(T(req), 'email'),
      settings: { pane: s.pane || 'right', density: s.density || 'normal', images: s.images !== 'off', signature: s.signature != null ? s.signature : String(c.signature || '').replace(/[&<>]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[x])).replace(/\n/g, '<br>'), undo: s.undo != null ? s.undo : 6, per: s.per || 50, preview: s.preview !== 'off' } });
  });
  app.put('/api/wm/settings', gate, (req, res) => {
    const s = userSet(req), b = req.body || {};
    if (b.pane) s.pane = b.pane === 'off' ? 'off' : 'right';
    if (b.density) s.density = b.density === 'compact' ? 'compact' : 'normal';
    if (b.images != null) s.images = b.images ? 'on' : 'off';
    if (b.preview != null) s.preview = b.preview ? 'on' : 'off';
    if (b.signature != null) s.signature = String(b.signature).slice(0, 20000);
    if (b.undo != null) s.undo = [0, 5, 10, 20, 30].includes(L.int(b.undo)) ? L.int(b.undo) : 6;
    if (b.per != null) s.per = [25, 50, 100].includes(L.int(b.per)) ? L.int(b.per) : 50;
    AI.setS(T(req), 'wm_u' + req.user.id, JSON.stringify(s)); res.json({ ok: true });
  });

  /* folders */
  app.get('/api/wm/folders', gate, W(async (req, res) => {
    const tid = T(req), hit = FCACHE.get(tid), fresh = req.query.fresh === '1';
    let list, stale = false;
    if (fresh) list = await foldersNow(tid);
    else if (hit && Date.now() - hit.t < 20000) list = hit.list;
    else {
      // 79x: never wait for the mail server here. Show the last known folders (memory, else the database, else the Inbox from the portal's own copy) and read the mail server behind the screen.
      const s = hit ? hit.list : (snapGet(tid, 'folders', '') || {}).o;
      if (Array.isArray(s) && s.length) list = s;
      else { const n = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(seen=0),0) u FROM mail_inbox WHERE tenant_id=? AND uidv=?').get(tid, AI.getS(tid, 'mh_in_uv', '')); list = [{ path: 'INBOX', name: 'Inbox', special: 'inbox', delim: '/', unseen: n.u, total: n.n }]; }
      stale = true; foldersBehind(tid);
    }
    const sched = db.prepare("SELECT COUNT(*) n FROM wm_outbox WHERE tenant_id=? AND status IN ('scheduled','failed')").get(tid).n + db.prepare("SELECT COUNT(*) n FROM mail_replies WHERE tenant_id=? AND status='scheduled'").get(tid).n;
    res.json({ folders: list, scheduled: sched, stale: stale || undefined });
  }));
  app.post('/api/wm/folder', gate, W(async (req, res) => {
    const name = L.str(req.body.name, 80).replace(/[\\"*%]/g, ''); if (!L.must(res, name, 'Enter a folder name.')) return;
    const parent = L.str(req.body.parent, 300);
    await withImap(T(req), async (cl) => { const f = parent ? (await folders(cl, false)).find((x) => x.path === parent) : null; await cl.mailboxCreate(f ? f.path + (f.delim || '/') + name : name); });
    audit(T(req), req.user.id, 'mail_folder_create', 'mail', null, name, L.ip(req)); res.json({ ok: true });
  }));
  app.post('/api/wm/folder/rename', gate, W(async (req, res) => {
    const p = L.str(req.body.path, 300), name = L.str(req.body.name, 80).replace(/[\\"*%]/g, ''); if (!L.must(res, p && name, 'Enter the new name.')) return;
    await withImap(T(req), async (cl) => {
      const f = (await folders(cl, false)).find((x) => x.path === p); if (!f || f.special) { const e = new Error('Only your own folders can be renamed.'); e.status = 400; throw e; }
      const parts = f.path.split(f.delim || '/'); parts[parts.length - 1] = name; await cl.mailboxRename(f.path, parts.join(f.delim || '/'));
    });
    res.json({ ok: true });
  }));
  app.post('/api/wm/folder/delete', gate, W(async (req, res) => {
    const p = L.str(req.body.path, 300);
    await withImap(T(req), async (cl) => {
      const f = (await folders(cl, true)).find((x) => x.path === p); if (!f || f.special) { const e = new Error('Only your own folders can be deleted.'); e.status = 400; throw e; }
      if (f.total) { const tr = await specialPath(cl, 'trash', true); await inBox(cl, f.path, () => cl.messageMove('1:*', tr)); }
      await cl.mailboxDelete(f.path);
    });
    audit(T(req), req.user.id, 'mail_folder_delete', 'mail', null, p, L.ip(req)); res.json({ ok: true });
  }));

  /* message list.
     79x: opening is instant. Without fresh=1 the answer comes from the database: the last list of that folder, and for the first page of the Inbox also the
     portal's own copy of the Inbox (kept up to date by the timer in lib/mailhub.js), so new mail shows at once. It is marked stale:true and the screen then asks
     again with fresh=1, which reads the mail server and renews what is kept. A search is always read from the mail server. */
  const decorate = (tid, out) => {
    const ids = out.items.map((x) => x.message_id).filter(Boolean), labs = labelsFor(tid, ids);
    out.items.forEach((x) => { x.labels = labs[x.message_id] || []; delete x.ai; });
    // AI notes (triage) for the Inbox
    if (ids.length) { const ai = db.prepare(`SELECT message_id, needs_human, urgency, summary FROM mail_messages WHERE tenant_id=? AND message_id IN (${ids.map(() => '?').join(',')})`).all(tid, ...ids); const by = Object.fromEntries(ai.map((a) => [a.message_id, a])); out.items.forEach((x) => { const a = by[x.message_id]; if (a) x.ai = { needs_human: !!a.needs_human, urgent: a.urgency === 'high' }; }); }
    return out;
  };
  app.get('/api/wm/list', gate, W(async (req, res) => {
    const tid = T(req), q = L.str(req.query.q, 200), f = L.str(req.query.f, 20), page = Math.max(1, L.int(req.query.page, 1)), per = Math.min(100, Math.max(10, L.int(req.query.per, 50)));
    let folder = L.str(req.query.folder, 300) || 'INBOX'; const starred = folder === '__starred', key = listKey(folder, page, per, f);
    if (starred) folder = 'INBOX';
    const inboxTop = !starred && folder.toUpperCase() === 'INBOX' && page === 1 && !f && !q;
    if (!q && req.query.fresh !== '1') {
      const s = snapGet(tid, 'list', key); let out = s ? s.o : null;
      if (inboxTop) {
        const ix = require('../lib/mailhub').indexItems(tid, per);
        if (!out && ix) out = { total: ix.total, page, per, items: ix.items };
        else if (out && ix) { const top = out.items.reduce((m, x) => Math.max(m, x.uid), 0), newer = ix.items.filter((x) => x.uid > top); if (newer.length) { out.items = [...newer, ...out.items].slice(0, per); out.total = (out.total || 0) + newer.length; } }
      }
      if (out && Array.isArray(out.items)) return res.json({ ...decorate(tid, out), stale: true, kept_at: s ? s.at : null });
    }
    let uv = '', exists0 = 0;
    const out = await withImap(tid, async (cl) => {
      // blocked senders: anything new from them in the Inbox goes to Spam
      if (folder.toUpperCase() === 'INBOX' && page === 1 && !q) {
        const sw = (global.__wmSweep = global.__wmSweep || {}); const bl = (Date.now() - (sw[tid] || 0) < 60000) ? [] : (sw[tid] = Date.now(), blockedList(tid));
        if (bl.length) {
          const hits = await inBox(cl, 'INBOX', () => exactBlockedUids(cl, bl));
          if (hits.length) { const sp = await specialPath(cl, 'spam', true); await inBox(cl, 'INBOX', () => cl.messageMove(hits.join(','), sp, { uid: true })); }
        }
      }
      return inBox(cl, folder, async () => {
        const exists = cl.mailbox.exists || 0; let rows = [], total = exists; uv = String(cl.mailbox.uidValidity || ''); exists0 = exists;
        const crit = {}; if (q) crit.or = [{ from: q }, { to: q }, { subject: q }, { body: q }];
        if (f === 'unread') crit.seen = false; if (f === 'starred' || starred) crit.flagged = true;
        if (Object.keys(crit).length || f === 'attach') {
          let uids = ((await cl.search(Object.keys(crit).length ? crit : { all: true }, { uid: true })) || []).sort((a, b) => b - a);
          if (f === 'attach') { const keep = []; for await (const m of cl.fetch(uids.slice(0, 600).join(',') || '0', { uid: true, bodyStructure: true }, { uid: true })) if (hasAttach(m.bodyStructure)) keep.push(m.uid); uids = keep.sort((a, b) => b - a); }
          total = uids.length; const pick = uids.slice((page - 1) * per, page * per);
          if (pick.length) for await (const m of cl.fetch(pick.join(','), FETCH_Q, { uid: true })) rows.push(m);
        } else if (exists) {
          const hi = exists - (page - 1) * per, lo = Math.max(1, hi - per + 1);
          if (hi >= 1) for await (const m of cl.fetch(`${lo}:${hi}`, FETCH_Q)) rows.push(m);
        }
        rows.sort((a, b) => b.uid - a.uid);
        const items = []; for (const m of rows) items.push(await rowOf(tid, m, null));
        return { total, page, per, items };
      });
    });
    if (!q) snapPut(tid, 'list', key, out);
    if (inboxTop) require('../lib/mailhub').indexSync(tid, uv, out.items, exists0 <= per);
    res.json(decorate(tid, out));
  }));

  /* one message */
  app.get('/api/wm/msg', gate, W(async (req, res) => {
    const tid = T(req), folder = L.str(req.query.folder, 300), uid = L.int(req.query.uid); if (!L.must(res, folder && uid, 'Message not found.')) return;
    const p = cached(tid, folder, uid) || await withImap(tid, (cl) => parsed(tid, cl, folder, uid));   // a mail already read or pre-read is answered without touching the mail server
    // 79x: the mail is shown first; marking it as read on the mail server follows behind and no longer holds up the answer
    if (!p._flags.includes('\\Seen') && req.query.peek !== '1') { p._flags.push('\\Seen'); snapMark(tid, folder, [uid], { seen: true }); const fh = FCACHE.get(tid); if (fh) fh.t = 0;
      withImap(tid, (cl) => inBox(cl, folder, () => cl.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }))).catch(() => {}); }
    const mid = p.messageId || '', ai = mid ? db.prepare('SELECT id, summary, needs_human, urgency, category FROM mail_messages WHERE tenant_id=? AND message_id=?').get(tid, mid) : null;
    const aiDraft = ai ? db.prepare("SELECT id, subject, body, status FROM mail_replies WHERE mail_id=? AND status IN ('draft','scheduled') ORDER BY id DESC LIMIT 1").get(ai.id) : null;
    const hv = (h) => { const v = p.headers.get(h); return v ? (v.text || v.value || String(v)) : ''; };
    // 79r: Bcc is shown only to the person who wrote the mail and to the firm administrator
    const kept = mid ? db.prepare('SELECT user_id, bcc FROM wm_bcc WHERE tenant_id=? AND message_id=?').get(tid, mid) : null; let bccOut = [];
    if (bccOwner(req.user, kept && kept.user_id)) { bccOut = addrs(p.bcc && p.bcc.value); if (!bccOut.length && kept) { try { bccOut = addrs(JSON.parse(kept.bcc)); } catch (e) { bccOut = []; } } }
    res.json({
      saved: db.prepare('SELECT s.client_id, s.files, s.created_at, c.name client_name FROM wm_saved s LEFT JOIN clients c ON c.id=s.client_id WHERE s.tenant_id=? AND s.message_id=? ORDER BY s.id DESC').all(tid, mid || (folder + '|' + uid)),
      folder, uid, subject: p.subject || '(no subject)', date: p.date || null, message_id: mid, references: [].concat(p.references || []).join(' '),
      from: addrs(p.from && p.from.value), to: addrs(p.to && p.to.value), cc: addrs(p.cc && p.cc.value), bcc: bccOut, reply_to: addrs(p.replyTo && p.replyTo.value),
      text: String(textOf(p) || '').slice(0, 300000), hasHtml: !!p.html, remote: /<img[^>]+src=["']https?:/i.test(String(p.html || '')),
      flags: p._flags, seen: p._flags.includes('\\Seen'), flagged: p._flags.includes('\\Flagged'), draft: p._flags.includes('\\Draft'),
      attachments: (p.attachments || []).map((a, i) => ({ i, name: a.filename || (a.contentType || 'file').replace('/', '.'), size: a.size || (a.content ? a.content.length : 0), type: a.contentType || '', inline: a.contentDisposition === 'inline' && !!a.cid && /^image\//.test(a.contentType || '') })),
      labels: mid ? db.prepare('SELECT label_id FROM wm_msg_labels WHERE tenant_id=? AND message_id=?').all(tid, mid).map((r) => r.label_id) : [],
      unsubscribe: hv('list-unsubscribe').slice(0, 500), blocked: !!(p.from && p.from.value[0] && blockMatch(blockedList(tid), p.from.value[0].address)),
      ai: ai ? { id: ai.id, summary: ai.summary, needs_human: !!ai.needs_human, urgent: ai.urgency === 'high', category: ai.category, draft: aiDraft } : null,
    });
  }));
  app.get('/api/wm/html', gate, W(async (req, res) => {
    const tid = T(req), folder = L.str(req.query.folder, 300), uid = L.int(req.query.uid);
    if (!folder || !uid) return res.status(400).json({ error: 'Choose a message first.' });
    const p = cached(tid, folder, uid) || await withImap(tid, (cl) => parsed(tid, cl, folder, uid));
    const imgs = req.query.img === '1';
    res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Frame-Options': 'SAMEORIGIN',
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:${imgs ? ' https: http:' : ''}; font-src data:${imgs ? ' https:' : ''}; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-popups allow-popups-to-escape-sandbox allow-same-origin` });
    res.send(htmlDoc(p, `/api/wm/att?folder=${encodeURIComponent(folder)}&uid=${uid}`, imgs));
  }));
  app.get('/api/wm/att', gate, W(async (req, res) => {
    const tid = T(req), folder = L.str(req.query.folder, 300), uid = L.int(req.query.uid);
    if (!folder || !uid) return res.status(400).json({ error: 'Choose a message first.' });
    const p = cached(tid, folder, uid) || await withImap(tid, (cl) => parsed(tid, cl, folder, uid));
    const list = p.attachments || [], cid = L.str(req.query.cid, 300);
    const a = cid ? list.find((x) => x.cid === cid || (x.contentId || '').replace(/[<>]/g, '') === cid) : list[L.int(req.query.i, -1)];
    if (!a) return res.status(404).json({ error: 'Attachment not found.' });
    const name = (a.filename || 'attachment').replace(/[\r\n"]/g, '_'), type = a.contentType || 'application/octet-stream';
    const inline = (cid || req.query.inline === '1') && /^(image\/(png|jpe?g|gif|webp|bmp)|application\/pdf|text\/plain)$/i.test(type);
    res.set({ 'Content-Type': type, 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(a.filename || 'attachment')}`, 'Cache-Control': 'private, max-age=600', 'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; plugin-types application/pdf; sandbox", 'X-Frame-Options': 'SAMEORIGIN' });
    res.send(a.content);
  }));
  app.get('/api/wm/raw', gate, W(async (req, res) => {
    const tid = T(req), folder = L.str(req.query.folder, 300), uid = L.int(req.query.uid);
    if (!folder || !uid) return res.status(400).json({ error: 'Choose a message first.' });
    const p = await withImap(tid, (cl) => parsed(tid, cl, folder, uid));
    const view = req.query.view === '1';
    res.set({ 'Content-Type': view ? 'text/plain; charset=utf-8' : 'message/rfc822', 'Content-Disposition': view ? 'inline' : `attachment; filename="${(p.subject || 'message').replace(/[^\w\- .]+/g, '_').slice(0, 80)}.eml"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    res.send(p._raw);
  }));

  /* save a message (readable PDF + original .eml) and its attachments into a client's "Uploaded" folder, so the AI drafting desk can use them */
  db.exec('CREATE TABLE IF NOT EXISTS wm_saved (id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, message_id TEXT NOT NULL, client_id INTEGER NOT NULL, files INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP)');
  app.post('/api/wm/save-to-client', gate, W(async (req, res) => {
    const tid = T(req), folder = L.str(req.body.folder, 300), uid = L.int(req.body.uid), cid = L.int(req.body.client_id);
    if (!L.must(res, folder && uid, 'Message not found.')) return;
    const cli = cid && db.prepare('SELECT id,name FROM clients WHERE id=? AND tenant_id=?').get(cid, tid);
    if (!cli) return res.status(400).json({ error: 'Choose a client.' });
    const lv = app.locals.clientLevel ? app.locals.clientLevel(req, cid) : 'edit';
    if (!lv || lv === 'view') return res.status(403).json({ error: 'You are not on a case for this client with rights to add files.' });
    const H = app.locals.fsHelpers; if (!H) return res.status(503).json({ error: 'The file manager is not ready yet. Please try again.' });
    const p = await withImap(tid, (cl) => parsed(tid, cl, folder, uid));
    const key = p.messageId || (folder + '|' + uid);
    const prev = db.prepare('SELECT created_at FROM wm_saved WHERE tenant_id=? AND message_id=? AND client_id=?').get(tid, key, cid);
    if (prev && !req.body.again) return res.status(409).json({ error: 'This email was already saved to this client on ' + String(prev.created_at).slice(0, 10) + '.', already: true });
    const bad = /[\\/:*?"<>|\u0000-\u001f]/g, clean = (x, n) => String(x || '').replace(bad, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
    const when = p.date ? new Date(p.date) : new Date(), ymd = isNaN(when) ? new Date().toISOString().slice(0, 10) : when.toISOString().slice(0, 10);
    const stem = clean(ymd + ' ' + (p.subject || 'Email'), 60).replace(/[. ]+$/, '') || ymd + ' Email';
    const fmtA = (a) => (a && a.value ? a.value.map((x) => (x.name ? x.name + ' ' : '') + '<' + x.address + '>').join(', ') : '');
    const withAtt = req.body.attachments !== false && req.body.attachments !== '0' && req.body.attachments !== 0;
    const atts = withAtt ? (p.attachments || []).filter((a) => a.content && !(a.related && a.size < 30000)) : [];
    const MIMEX = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'text/plain': '.txt' };
    const files = [], skipped = [];
    atts.forEach((a, i) => {
      const nm = clean(a.filename, 110) || 'attachment-' + (i + 1) + (MIMEX[a.contentType] || '');
      if (!L.ALLOWED_EXT.has((nm.match(/\.[A-Za-z0-9]+$/) || [''])[0].toLowerCase())) return skipped.push(nm + ' (type not allowed)');
      if (a.content.length > 25 * 1024 * 1024) return skipped.push(nm + ' (over 25 MB)');
      files.push({ name: stem + ' - ' + nm, buffer: a.content, mime: a.contentType });
    });
    const kv = [['From', fmtA(p.from)], ['To', fmtA(p.to)], ['Cc', fmtA(p.cc)], ['Date', isNaN(when) ? '' : when.toUTCString()], ['Subject', p.subject || ''], ['Attachments', files.map((f) => f.name.slice(stem.length + 3)).join('; ')]];
    let pdf = await require('../exportdoc').toPdf({ firm: AI.firmInfo(tid).name, title: 'Email: ' + clean(p.subject, 90), subtitle: 'Saved from the firm mailbox for client ' + cli.name, sections: [{ heading: 'Header', kv }, { heading: 'Message', text: String(textOf(p) || '').slice(0, 60000) || '(no text)' }] });
    try { // no author / producer / dates inside the file
      const { PDFDocument, PDFName } = require('pdf-lib'), d = await PDFDocument.load(pdf, { updateMetadata: false }), info = d.context.lookup(d.context.trailerInfo.Info);
      if (info && info.delete) ['Producer', 'Creator', 'CreationDate', 'ModDate', 'Title', 'Author', 'Subject', 'Keywords'].forEach((k) => info.delete(PDFName.of(k)));
      pdf = Buffer.from(await d.save({ updateMetadata: false }));
    } catch (e) { /* keep as built */ }
    files.unshift({ name: stem + ' - Email.pdf', buffer: pdf, mime: 'application/pdf' });
    if (p._raw) files.splice(1, 0, { name: stem + ' - Email.eml', buffer: Buffer.from(p._raw), mime: 'message/rfc822' });
    H.seed(tid, cid, req.user.id);
    const parent = H.ensureInbox(tid, cid), saved = [];
    for (const f of files) { const r = await H.putFile(tid, { clientId: cid, parent, name: f.name, buffer: f.buffer, mime: f.mime, uid: req.user.id, visible: false }); saved.push(r.name); }
    db.prepare('INSERT INTO wm_saved(tenant_id,message_id,client_id,files,created_by) VALUES (?,?,?,?,?)').run(tid, key, cid, saved.length, req.user.id);
    audit(tid, req.user.id, 'mail_saved_to_client', 'mail', null, cli.name + ' (' + saved.length + ' files)', L.ip(req));
    res.json({ ok: true, client: cli.name, saved, skipped, attachments: atts.length });
  }));

  /* actions on messages */
  app.post('/api/wm/flags', gate, W(async (req, res) => {
    const tid = T(req), folder = L.str(req.body.folder, 300), uids = uidsOf(req.body); if (!L.must(res, folder && uids.length, 'Select a message.')) return;
    const add = [], rem = [];
    if (req.body.seen != null) (req.body.seen ? add : rem).push('\\Seen');
    if (req.body.flagged != null) (req.body.flagged ? add : rem).push('\\Flagged');
    await withImap(tid, (cl) => inBox(cl, folder, async () => { if (add.length) await cl.messageFlagsAdd(uids.join(','), add, { uid: true }); if (rem.length) await cl.messageFlagsRemove(uids.join(','), rem, { uid: true }); }));
    uids.forEach((u) => cacheDel(tid + '|' + folder + '|' + u)); snapMark(tid, folder, uids, { seen: req.body.seen, flagged: req.body.flagged }); res.json({ ok: true });
  }));
  app.post('/api/wm/move', gate, W(async (req, res) => {
    const tid = T(req), folder = L.str(req.body.folder, 300), uids = uidsOf(req.body), to = L.str(req.body.to, 300); if (!L.must(res, folder && uids.length && to, 'Select a message and a folder.')) return;
    await withImap(tid, async (cl) => {
      const dest = ['archive', 'trash', 'spam', 'inbox'].includes(to) ? (to === 'inbox' ? 'INBOX' : await specialPath(cl, to, true)) : to;
      if (dest === folder) return;
      await inBox(cl, folder, () => cl.messageMove(uids.join(','), dest, { uid: true }));
    });
    dropCache(tid, folder); snapDrop(tid, folder, uids); snapForget(tid, folder); audit(tid, req.user.id, 'mail_move', 'mail', null, `${uids.length} → ${to}`, L.ip(req)); res.json({ ok: true });
  }));
  app.post('/api/wm/delete', gate, W(async (req, res) => {
    const tid = T(req), folder = L.str(req.body.folder, 300), uids = uidsOf(req.body); if (!L.must(res, folder && uids.length, 'Select a message.')) return;
    let forever = false;
    await withImap(tid, async (cl) => {
      const f = (await folders(cl, false)).find((x) => x.path === folder);
      if (f && (f.special === 'trash' || f.special === 'spam' || f.special === 'drafts' && req.body.draft)) { forever = true; await inBox(cl, folder, () => cl.messageDelete(uids.join(','), { uid: true })); }
      else { const tr = await specialPath(cl, 'trash', true); await inBox(cl, folder, () => cl.messageMove(uids.join(','), tr, { uid: true })); }
    });
    dropCache(tid, folder); snapDrop(tid, folder, uids); snapForget(tid, folder); audit(tid, req.user.id, forever ? 'mail_delete_forever' : 'mail_trash', 'mail', null, `${uids.length} in ${folder}`, L.ip(req)); res.json({ ok: true, forever });
  }));
  app.post('/api/wm/empty', gate, W(async (req, res) => {
    const tid = T(req), folder = L.str(req.body.folder, 300);
    await withImap(tid, async (cl) => {
      const f = (await folders(cl, true)).find((x) => x.path === folder); if (!f || !['trash', 'spam'].includes(f.special)) { const e = new Error('Only Trash and Spam can be emptied.'); e.status = 400; throw e; }
      if (f.total) await inBox(cl, folder, () => cl.messageDelete('1:*'));
    });
    dropCache(tid, folder); db.prepare("DELETE FROM wm_snap WHERE tenant_id=? AND kind='list'").run(tid); audit(tid, req.user.id, 'mail_empty', 'mail', null, folder, L.ip(req)); res.json({ ok: true });
  }));

  /* labels */
  app.get('/api/wm/labels', gate, (req, res) => res.json(db.prepare('SELECT id,name,color FROM wm_labels WHERE tenant_id=? ORDER BY name').all(T(req))));
  app.post('/api/wm/labels', gate, (req, res) => {
    const name = L.str(req.body.name, 40), color = /^#[0-9a-f]{6}$/i.test(req.body.color || '') ? req.body.color : '#3b6fd8'; if (!L.must(res, name, 'Enter a label name.')) return;
    res.json({ id: db.prepare('INSERT INTO wm_labels(tenant_id,name,color) VALUES (?,?,?)').run(T(req), name, color).lastInsertRowid });
  });
  app.patch('/api/wm/labels/:id', gate, (req, res) => {
    const l = db.prepare('SELECT * FROM wm_labels WHERE id=? AND tenant_id=?').get(req.params.id, T(req)); if (!l) return res.status(404).json({ error: 'Not found.' });
    db.prepare('UPDATE wm_labels SET name=?, color=? WHERE id=?').run(L.str(req.body.name, 40) || l.name, /^#[0-9a-f]{6}$/i.test(req.body.color || '') ? req.body.color : l.color, l.id); res.json({ ok: true });
  });
  app.delete('/api/wm/labels/:id', gate, (req, res) => { db.prepare('DELETE FROM wm_msg_labels WHERE tenant_id=? AND label_id=?').run(T(req), req.params.id); db.prepare('DELETE FROM wm_labels WHERE id=? AND tenant_id=?').run(req.params.id, T(req)); res.json({ ok: true }); });
  app.post('/api/wm/label', gate, W(async (req, res) => {
    const tid = T(req), folder = L.str(req.body.folder, 300), uids = uidsOf(req.body), lid = L.int(req.body.label_id), on = !!req.body.on;
    if (!db.prepare('SELECT 1 FROM wm_labels WHERE id=? AND tenant_id=?').get(lid, tid)) return res.status(404).json({ error: 'Label not found.' });
    const ids = []; await withImap(tid, (cl) => inBox(cl, folder, async () => { for await (const m of cl.fetch(uids.join(','), { uid: true, envelope: true }, { uid: true })) if (m.envelope && m.envelope.messageId) ids.push(m.envelope.messageId); }));
    const st = on ? db.prepare('INSERT OR IGNORE INTO wm_msg_labels(tenant_id,message_id,label_id) VALUES (?,?,?)') : db.prepare('DELETE FROM wm_msg_labels WHERE tenant_id=? AND message_id=? AND label_id=?');
    ids.forEach((m) => st.run(tid, m, lid)); res.json({ ok: true, n: ids.length });
  }));
  app.get('/api/wm/labelled', gate, W(async (req, res) => {   // every message carrying a label, from any folder
    const tid = T(req), lid = L.int(req.query.label), ids = db.prepare('SELECT message_id FROM wm_msg_labels WHERE tenant_id=? AND label_id=?').all(tid, lid).map((r) => r.message_id);
    if (!ids.length) return res.json({ items: [], total: 0 });
    const items = await withImap(tid, async (cl) => {
      const out = [];
      for (const f of (await folders(cl, false)).filter((x) => x.special !== 'trash')) {
        await inBox(cl, f.path, async () => {
          const uids = new Set(); for (const id of ids.slice(0, 200)) for (const u of (await cl.search({ header: { 'message-id': id } }, { uid: true })) || []) uids.add(u);
          if (uids.size) for await (const m of cl.fetch([...uids].join(','), FETCH_Q, { uid: true })) { const r = await rowOf(tid, m, labelsFor(tid, [m.envelope && m.envelope.messageId])); r.folder = f.path; out.push(r); }
        });
      }
      return out.sort((a, b) => new Date(b.date) - new Date(a.date));
    });
    res.json({ items, total: items.length });
  }));

  /* blocked senders */
  app.get('/api/wm/blocked', gate, (req, res) => res.json(db.prepare('SELECT id,email,created_at FROM wm_blocked WHERE tenant_id=? ORDER BY email').all(T(req))));
  app.post('/api/wm/block', gate, W(async (req, res) => {
    const tid = T(req), email = normAddr(L.str(req.body.email, 200)); if (!L.must(res, EMAIL.test(email) || DOMAIN.test(email), 'Enter one e-mail address (name@firm.com) or one domain (@firm.com).')) return;
    if (!L.must(res, !blockMatch([email], conf(tid).imap.user) && !blockMatch([email], conf(tid).smtp.user), 'You cannot block your own address.')) return;
    db.prepare('INSERT OR IGNORE INTO wm_blocked(tenant_id,email,created_by) VALUES (?,?,?)').run(tid, email, req.user.id);
    await withImap(tid, async (cl) => { const sp = await specialPath(cl, 'spam', true); await inBox(cl, 'INBOX', async () => { const u = await exactBlockedUids(cl, [email]); if (u.length) await cl.messageMove(u.join(','), sp, { uid: true }); }); });
    dropCache(tid, 'INBOX'); audit(tid, req.user.id, 'mail_block', 'mail', null, email, L.ip(req)); res.json({ ok: true });
  }));
  app.delete('/api/wm/blocked/:id', gate, (req, res) => { db.prepare('DELETE FROM wm_blocked WHERE id=? AND tenant_id=?').run(req.params.id, T(req)); res.json({ ok: true }); });

  /* templates (ready-made e-mails) */
  app.get('/api/wm/templates', gate, (req, res) => res.json(db.prepare('SELECT id,name,subject,html FROM wm_templates WHERE tenant_id=? ORDER BY name').all(T(req))));
  app.post('/api/wm/templates', gate, (req, res) => {
    const name = L.str(req.body.name, 80), html = String(req.body.html || '').slice(0, 200000); if (!L.must(res, name && html, 'Give the template a name and some text.')) return;
    if (req.body.id) { db.prepare('UPDATE wm_templates SET name=?, subject=?, html=? WHERE id=? AND tenant_id=?').run(name, L.str(req.body.subject, 300), html, req.body.id, T(req)); return res.json({ id: req.body.id }); }
    res.json({ id: db.prepare('INSERT INTO wm_templates(tenant_id,name,subject,html,created_by) VALUES (?,?,?,?,?)').run(T(req), name, L.str(req.body.subject, 300), html, req.user.id).lastInsertRowid });
  });
  app.delete('/api/wm/templates/:id', gate, (req, res) => { db.prepare('DELETE FROM wm_templates WHERE id=? AND tenant_id=?').run(req.params.id, T(req)); res.json({ ok: true }); });

  /* address book: firm clients + addresses used before */
  app.get('/api/wm/contacts', gate, (req, res) => {
    const q = '%' + L.str(req.query.q, 80).toLowerCase() + '%', tid = T(req);
    const a = db.prepare("SELECT name, email FROM clients WHERE tenant_id=? AND email IS NOT NULL AND email<>'' AND (lower(name) LIKE ? OR lower(email) LIKE ?) LIMIT 15").all(tid, q, q);
    const b = db.prepare('SELECT name, email FROM wm_addr WHERE tenant_id=? AND (lower(name) LIKE ? OR email LIKE ?) ORDER BY used DESC, last_at DESC LIMIT 15').all(tid, q, q);
    const seen = new Set(), out = []; for (const x of [...b, ...a]) { const e = String(x.email).toLowerCase(); if (!seen.has(e)) { seen.add(e); out.push({ name: x.name || '', email: e }); } }
    res.json(out.slice(0, 20));
  });

  /* send, schedule, drafts */
  const composeOk = (req, res) => {
    if (!L.must(res, sendReady(conf(T(req))), 'E-mail sending is not set up for your firm. Please contact the portal provider.')) return false;
    if (!L.must(res, AI.svc(T(req), 'mailout'), 'E-mail sending is not active for your firm. Please contact the portal provider.')) return false;
    return true;
  };
  app.post('/api/wm/send', gate, upMw, W(async (req, res) => {
    if (!composeOk(req, res)) return;
    const tid = T(req), b = req.body || {};
    if (!L.must(res, String(b.to || '').trim(), 'Add at least one recipient.')) return;
    const built = b.fwd_folder ? await withImap(tid, (cl) => buildRaw(tid, req.user, b, req.files, cl)) : await buildRaw(tid, req.user, b, req.files, null);
    // 79r: vis = To and Cc (may be shown, entered in the register and logged); hidden = Bcc (delivered to, kept only for the writer and the administrator)
    const vis = [...built.to, ...built.cc].map((x) => x.address), hidden = built.bcc.map((x) => x.address), nb = hidden.length ? ' (+' + hidden.length + ' Bcc)' : '';
    const env = { from: built.from, to: [...vis, ...hidden] };
    const at = b.send_at ? Date.parse(b.send_at) : 0, attNames = (req.files || []).map((f) => L.str(f.originalname, 200)).filter(Boolean);
    rememberAddr(tid, [...built.to, ...built.cc]);
    saveBcc(tid, built.msgId, req.user.id, built.bcc);
    if (at && at > Date.now() + 30000) {
      const id = db.prepare('INSERT INTO wm_outbox(tenant_id,to_list,subject,raw,send_at,reply_folder,reply_uid,created_by) VALUES (?,?,?,?,?,?,?,?)').run(tid, JSON.stringify({ from: env.from, to: env.to, vis, bcc: hidden, att: attNames }), L.str(b.subject, 300), built.raw, new Date(at).toISOString(), L.str(b.reply_folder, 300) || null, L.int(b.reply_uid) || null, req.user.id).lastInsertRowid;
      audit(tid, req.user.id, 'mail_schedule', 'mail', id, (vis.join(', ') + nb).slice(0, 300), L.ip(req));
      if (b.draft_uid) await withImap(tid, async (cl) => { const d = await specialPath(cl, 'drafts', false); if (d) await inBox(cl, d, () => cl.messageDelete(String(L.int(b.draft_uid)), { uid: true })); }).catch(() => {});
      return res.json({ ok: true, scheduled: new Date(at).toISOString(), id });
    }
    const sentRow = { message_id: built.msgId, from: built.from, to: vis, subject: L.str(b.subject, 400), attachments: attNames, user_id: req.user.id, source: 'mailbox' };
    try { await deliver(tid, env, built.raw); } catch (e) { hubRecord(tid, { ...sentRow, status: 'failed', error: String((e && e.message) || e) }); throw e; }   // 79w: a failed send is in the Sent record too, marked failed
    const ref = require('./register').record(tid, 'out', { party: vis.join(', '), subject: L.str(b.subject, 300), mode: 'E-mail', remarks: 'Auto-entered from sent e-mail', email: vis[0], created_by: req.user.id });
    const hid = hubRecord(tid, { ...sentRow, status: 'sent', ref, copy: 'pending', raw: built.raw });
    audit(tid, req.user.id, 'mail_send', 'mail', null, (L.str(b.subject, 120) + ' → ' + vis.join(', ') + nb).slice(0, 300), L.ip(req));
    await saveToSent(tid, built.raw, hid);
    await markAnswered(tid, L.str(b.reply_folder, 300), L.int(b.reply_uid));
    if (b.draft_uid) await withImap(tid, async (cl) => { const d = await specialPath(cl, 'drafts', false); if (d) { await inBox(cl, d, () => cl.messageDelete(String(L.int(b.draft_uid)), { uid: true })); dropCache(tid, d); } }).catch(() => {});
    if (b.ai_reply_id) { const r = db.prepare('SELECT * FROM mail_replies WHERE id=? AND tenant_id=?').get(L.int(b.ai_reply_id), tid); if (r) { db.prepare("UPDATE mail_replies SET status='sent', sent_at=?, body=? WHERE id=?").run(new Date().toISOString(), String(b.text || r.body).slice(0, 20000), r.id); if (r.mail_id) db.prepare("UPDATE mail_messages SET status='replied' WHERE id=?").run(r.mail_id); } }
    res.json({ ok: true, ref: ref || undefined });
  }));
  app.post('/api/wm/draft', gate, upMw, W(async (req, res) => {
    const tid = T(req), b = req.body || {}; b.to = b.to || '';
    const safe = { ...b }; for (const k of ['to', 'cc', 'bcc']) { try { parseList(safe[k]); } catch (e) { safe[k] = ''; } }
    const uid = await withImap(tid, async (cl) => {
      const built = await buildRaw(tid, req.user, safe, req.files, b.fwd_folder ? cl : null);
      const d = await specialPath(cl, 'drafts', true);
      const r = await cl.append(d, built.raw, ['\\Draft', '\\Seen']);
      saveBcc(tid, built.msgId, req.user.id, built.bcc);   // a draft's Bcc line comes back only for the person who wrote it
      if (b.draft_uid) await inBox(cl, d, () => cl.messageDelete(String(L.int(b.draft_uid)), { uid: true })).catch(() => {});
      dropCache(tid, d);
      return r && r.uid;
    });
    res.json({ ok: true, uid: uid || null });
  }));
  app.get('/api/wm/scheduled', gate, (req, res) => {
    const tid = T(req);
    const a = db.prepare("SELECT id, subject, to_list, raw, created_by, send_at, status, error FROM wm_outbox WHERE tenant_id=? AND status IN ('scheduled','failed') ORDER BY send_at").all(tid).map((r) => {
      const e = envOf(r), o = { kind: 'mail', id: r.id, subject: r.subject, to: e.vis.join(', '), send_at: r.send_at, status: r.status, error: r.error };
      if (e.bcc.length && bccOwner(req.user, r.created_by)) o.bcc = e.bcc.join(', ');   // 79r: Bcc only for the writer and the administrator
      return o;
    });
    const b = db.prepare("SELECT id, subject, to_addr, send_at, status, auto FROM mail_replies WHERE tenant_id=? AND status='scheduled' ORDER BY send_at").all(tid).map((r) => ({ kind: 'ai', id: r.id, subject: r.subject, to: r.to_addr, send_at: r.send_at, status: r.status, auto: !!r.auto }));
    res.json([...a, ...b].sort((x, y) => String(x.send_at).localeCompare(String(y.send_at))));
  });
  app.post('/api/wm/scheduled/:id/cancel', gate, W(async (req, res) => {   // cancelled scheduled mail goes back to Drafts
    const tid = T(req), r = db.prepare("SELECT * FROM wm_outbox WHERE id=? AND tenant_id=? AND status IN ('scheduled','failed') AND sent_mark IS NULL").get(req.params.id, tid);
    if (!r) return res.status(404).json({ error: 'Not found or already sent.' });
    await withImap(tid, async (cl) => { const d = await specialPath(cl, 'drafts', true); await cl.append(d, r.raw, ['\\Draft', '\\Seen']); });   // copy to Drafts first: if it fails the mail stays scheduled
    if (db.prepare("UPDATE wm_outbox SET status='cancelled' WHERE id=? AND status IN ('scheduled','failed') AND sent_mark IS NULL").run(r.id).changes !== 1) return res.status(409).json({ error: 'It was sent meanwhile.' });
    db.prepare("UPDATE wm_outbox SET raw=X'' WHERE id=?").run(r.id); res.json({ ok: true });
  }));
  app.post('/api/wm/scheduled/:id/now', gate, W(async (req, res) => {
    if (!composeOk(req, res)) return;
    const r = db.prepare("SELECT id, sent_mark FROM wm_outbox WHERE id=? AND tenant_id=? AND status IN ('scheduled','failed')").get(req.params.id, T(req)); if (!r) return res.status(404).json({ error: 'Not found or already sent.' });
    if (r.sent_mark) { recoverStuck(); return res.json({ ok: true, already_sent: true }); }   // 79r: it did go out; "Send now" never sends a second copy
    db.prepare("UPDATE wm_outbox SET status='scheduled', send_at=?, error=NULL, attempts=0 WHERE id=? AND sent_mark IS NULL").run(new Date(Date.now() - 1000).toISOString(), r.id); await sendDue();
    const s = db.prepare('SELECT status, error FROM wm_outbox WHERE id=?').get(r.id); s.status === 'sent' ? res.json({ ok: true }) : res.status(502).json({ error: s.error || 'Could not send.' });
  }));

  /* AI: draft a reply to any message (uses the firm's e-mail assistant) */
  app.post('/api/wm/ai-reply', gate, W(async (req, res) => {
    const tid = T(req); if (!AI.on(tid, 'email') || !Ctl().canUse(req.user, 'email')) return res.status(403).json({ error: 'The AI e-mail assistant is not active for you.' });
    const folder = L.str(req.body.folder, 300), uid = L.int(req.body.uid);
    const p = await withImap(tid, (cl) => parsed(tid, cl, folder, uid));
    const f = (p.from && p.from.value[0]) || {};
    const t = await AM.triage(tid, { from_name: f.name || '', from_addr: f.address || '', subject: p.subject || '', body: String(textOf(p) || '').slice(0, 8000) }, L.str(req.body.instruction, 1500));
    if (!t || !t.reply_body) return res.status(502).json({ error: 'Could not draft a reply.' });
    res.json({ subject: L.str(t.reply_subject, 300), body: String(t.reply_body), summary: t.summary || '', needs_human: !!t.needs_human });
  }));
  app.post('/api/wm/ai-write', gate, W(async (req, res) => {   // write or polish an e-mail from an instruction
    const tid = T(req); if (!AI.on(tid, 'email') || !Ctl().canUse(req.user, 'email')) return res.status(403).json({ error: 'The AI e-mail assistant is not active for you.' });
    const ins = L.str(req.body.instruction, 3000), cur = String(req.body.current || '').slice(0, 12000); if (!L.must(res, ins, 'Say what the e-mail should say.')) return;
    const r = await AI.call(tid, 'email', { system: `You write emails for ${AI.firmInfo(tid).name}, a law firm in India, reviewed by an advocate before sending. Plain text, polite, concise, no signature. Never invent facts, dates or amounts; write _ _ _ _ for any missing detail. No legal opinions by email. If a current draft is given, rewrite it as instructed. Return only the email body.`, max_tokens: 1500,
      messages: [{ role: 'user', content: (cur ? 'Current draft:\n' + cur + '\n\n' : '') + 'Instruction: ' + ins }] });
    res.json({ body: AI.textOf(r) });
  }));
};
Object.assign(module.exports, { rowOf, FETCH_Q, snapGet, snapPut, cached, fileSent, specialPath, startWorker, sendDue, setImap, setSmtp, withImap, folders, normAddr, blockMatch, exactBlockedUids, stripBcc, envOf, bccOwner, saveBcc, buildRaw, recoverStuck });
