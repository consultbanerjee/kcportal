'use strict';
// MAIL HUB (79w, owner order 24.12.2026). Plain code only: no AI or outside service is called from this file.
//  1. One send function for the whole portal. It picks the sender:
//       accounts mail (bills, invoices, reminders, fee memos, accounts reports) -> the Titan accounts sender;
//       every other mail -> the firm's own mailbox when the firm has one and the Super Admin has it switched on,
//       otherwise the portal's default sender (set by the Super Admin).
//  2. Every send writes one row in the portal Sent record (mail_sent): message id, date and time (IST), from, to, subject,
//     category, firm, attachment names, sent or failed. A failed send is written too, marked failed with the reason.
//  3. A copy of every delivered mail is filed in the Sent folder of the mailbox it went from (IMAP), retried with a growing wait.
//     79z (owner 24.12.2026): this holds for every portal send, also a firm's mail that goes from the shared default or accounts mailbox,
//     and for the Mail screen. A copy that cannot be filed after all tries is marked in the Sent record and kept 7 days for one more round.
//  4. Inbox fetch: a timer in the portal process reads each firm's own mailbox into the portal (mail_inbox), with retry and
//     growing wait. The position and the wait are kept in the database, so a restart carries on where it stopped.
// Mailbox passwords are kept encrypted (aicore secret), entered by the Super Admin on screen, never written to a log.
const crypto = require('crypto');
const L = require('../lib.js');
const AI = require('../aicore');
const { db } = L;

db.exec(`
CREATE TABLE IF NOT EXISTS mail_sent (id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, message_id TEXT, sent_at TEXT NOT NULL, sent_ist TEXT NOT NULL,
  sender TEXT NOT NULL, box TEXT, from_addr TEXT, to_list TEXT, subject TEXT, category TEXT NOT NULL DEFAULT 'general', status TEXT NOT NULL, error TEXT,
  attachments TEXT, user_id INTEGER, ref TEXT, source TEXT, note TEXT, copy TEXT NOT NULL DEFAULT 'none', copy_tries INTEGER NOT NULL DEFAULT 0, copy_next TEXT, copy_err TEXT, raw BLOB);
CREATE INDEX IF NOT EXISTS mail_sent_t ON mail_sent(tenant_id, id);
CREATE INDEX IF NOT EXISTS mail_sent_c ON mail_sent(copy, copy_next);
CREATE TABLE IF NOT EXISTS mail_inbox (id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, uidv TEXT NOT NULL DEFAULT '', uid INTEGER NOT NULL, message_id TEXT,
  from_addr TEXT, from_name TEXT, subject TEXT, received_at TEXT, size INTEGER DEFAULT 0, attach INTEGER DEFAULT 0, seen INTEGER DEFAULT 0, fetched_at TEXT, UNIQUE (tenant_id, uidv, uid));
CREATE INDEX IF NOT EXISTS mail_inbox_t ON mail_inbox(tenant_id, id);
`);

// 79x: each inbox row also keeps the ready-made list line (sender, subject, preview, marks), so the Mail screen can open from the portal's own copy at once
if (!db.prepare('PRAGMA table_info(mail_inbox)').all().some((x) => x.name === 'item')) db.exec('ALTER TABLE mail_inbox ADD COLUMN item TEXT');
const AM = () => require('../routes/aimail');
const WM = () => require('../routes/webmail');
const CATS = ['general', 'accounts', 'reply', 'system'];
const TITAN = /(^|\.)titan\.email$/i;
const TITAN_SMTP = 'smtp.titan.email', TITAN_IMAP = 'imap.titan.email';
const EMAIL = /^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$/;
const ist = (d) => new Date((d ? d.getTime() : Date.now()) + 19800000).toISOString().replace('T', ' ').slice(0, 19);
const sendReady = (c) => !!(c && c.smtp.host && c.smtp.user && c.smtp.pass);
const imapReady = (c) => !!(c && c.imap.host && c.imap.user && c.imap.pass);
const isFirm = (tid) => !!(tid && db.prepare("SELECT 1 FROM tenants WHERE id=? AND kind='firm'").get(tid));
const firmName = (tid) => (db.prepare('SELECT name FROM tenants WHERE id=?').get(tid) || {}).name || '';

/* ---------- the three kinds of sender ---------- */
// the firm's own mailbox switch: the Super Admin module switch "mailbox" (routes/superadmin.js MODULES, setting sa_off)
const firmOn = (tid) => isFirm(tid) && !AI.getS(tid, 'sa_off', '').split(',').includes('mailbox');
const firmConf = (tid) => AM().conf(tid);
// the portal's default sender: the same setting names as a firm mailbox, kept under tenant 0 (Super Admin > Mail senders)
const defConf = () => AM().conf(0);
// the accounts sender is always Titan Mail: only the address, password and sender name are entered. tid 0 = the portal's own; a firm may have its own.
function acctConf(tid) {
  const u = AI.getS(tid, 'acct_mail_user'), p = AI.secret(tid, 'acct_mail_pass');
  return { imap: { host: TITAN_IMAP, port: 993, user: u, pass: p }, smtp: { host: TITAN_SMTP, port: 465, user: u, pass: p }, fromName: AI.getS(tid, 'acct_mail_name'), signature: '' };
}
function pick(tid, cat, only) {
  const on = firmOn(tid), f = on ? firmConf(tid) : null;
  if (only === 'firm') return f && sendReady(f) ? { kind: 'firm', box: 'firm', conf: f } : null;
  let note = '';
  if (cat === 'accounts') {
    const a = on ? acctConf(tid) : null; if (a && sendReady(a)) return { kind: 'accounts', box: 'acct:' + tid, conf: a };
    if (f && sendReady(f) && TITAN.test(f.smtp.host)) return { kind: 'accounts', box: 'firm', conf: f };
    const p = acctConf(0); if (sendReady(p)) return { kind: 'accounts', box: 'acct:0', conf: p, shared: true };
    // 79z: the default sender is itself a Titan mailbox -> accounts mail goes through it (still Titan only), with its Sent folder copy
    const dt = defConf(); if (sendReady(dt) && TITAN.test(dt.smtp.host)) return { kind: 'accounts', box: 'def', conf: dt, shared: true };
    note = 'The Titan accounts sender is not set up; sent through the usual sender.';
  }
  if (f && sendReady(f)) return { kind: 'firm', box: 'firm', conf: f, note };
  const d = defConf(); if (sendReady(d)) return { kind: 'default', box: 'def', conf: d, shared: true, note };
  return null;
}
const mailReady = (tid) => !!AI.svc(tid, 'mailout') && !!pick(tid, 'general');

/* ---------- the portal Sent record ---------- */
const listOf = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,;\n]+/)).map((x) => { const s = String((x && x.address) || x || '').trim(), m = /<([^<>]+)>\s*$/.exec(s); return (m ? m[1] : s).trim(); }).filter((x) => EMAIL.test(x));
function record(tid, o) {
  try {
    const now = new Date(), names = (o.attachments || []).map((a) => L.str((a && (a.filename || a.originalname || a.name)) || a, 200)).filter(Boolean);
    return db.prepare('INSERT INTO mail_sent(tenant_id,message_id,sent_at,sent_ist,sender,box,from_addr,to_list,subject,category,status,error,attachments,user_id,ref,source,note,copy,raw) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(tid || 0, L.str(o.message_id, 500), now.toISOString(), ist(now) + ' IST', o.sender || 'firm', o.box || 'firm', L.str(o.from, 300), L.str(listOf(o.to).join(', '), 2000), L.str(o.subject, 400),
        CATS.includes(o.category) ? o.category : 'general', o.status === 'failed' ? 'failed' : 'sent', o.status === 'failed' ? L.str(o.error, 300) : null, JSON.stringify(names), L.int(o.user_id) || null, o.ref || null,
        L.str(o.source, 80), L.str(o.note, 200) || null, o.copy || 'none', o.copy === 'pending' && o.raw ? Buffer.from(o.raw) : null).lastInsertRowid;
  } catch (e) { console.error('mail hub record', e.message); return 0; }
}

/* ---------- send ---------- */
async function send(tid, m) {
  require('./viewguard').refuse();   // 79zd: nothing is sent while a Super Admin is only viewing a firm
  m = m || {};
  const cat = m.system ? 'system' : CATS.includes(m.category) ? m.category : 'general';
  if (!m.system && !m.skipSvc && !AI.svc(tid, 'mailout')) throw new Error('E-mail sending is not active for your firm. Please contact the portal provider.');
  const s = pick(tid, cat, m.only);
  if (!s) throw new Error('E-mail sending is not set up for your firm. Please contact the portal provider.');
  const c = s.conf, addr = c.smtp.user, firm = isFirm(tid), info = firm ? AI.firmInfo(tid) : {};
  const name = (s.shared ? (firm ? firmName(tid) : c.fromName) : (c.fromName || (firm ? firmName(tid) : ''))) || '';
  const to = listOf(m.to), cc = listOf(m.cc);
  const dom = (String(addr).split('@')[1] || 'portal.invalid').replace(/[^A-Za-z0-9.-]/g, '');
  const messageId = m.messageId || '<' + crypto.randomBytes(12).toString('hex') + '.' + Date.now() + '@' + dom + '>';
  // a mail that goes from a shared sender for a firm is answered to the firm's own contact address
  const replyTo = m.replyTo || (s.shared && firm && EMAIL.test(String(info.email || '').trim()) && String(info.email).trim().toLowerCase() !== String(addr).toLowerCase() ? String(info.email).trim() : undefined);
  const base = { message_id: messageId, sender: s.kind, box: s.box, from: addr, to: [...to, ...cc], subject: m.subject, category: cat, attachments: m.attachments, user_id: m.user_id || (m.reg && m.reg.created_by), source: m.source, note: s.note };
  let raw = null;
  try {
    if (!to.length) throw new Error('No valid e-mail address to send to.');
    const MailComposer = require('nodemailer/lib/mail-composer');
    const mail = new MailComposer({ from: name ? { name: name.replace(/"/g, ''), address: addr } : addr, to: m.to, cc: m.cc || undefined, replyTo, subject: m.subject, text: m.text, html: m.html || undefined, attachments: m.attachments || undefined,
      inReplyTo: m.inReplyTo || undefined, references: m.references || undefined, messageId });
    raw = await new Promise((ok, no) => mail.compile().build((e, b) => (e ? no(e) : ok(b))));
    await AM().mailer().send(c, { ...m, from: addr, fromName: name, replyTo, messageId, raw, envelope: { from: addr, to: [...to, ...cc] } });
  } catch (e) {
    record(tid, { ...base, status: 'failed', error: String((e && e.message) || e) });
    throw e;
  }
  // Outward number (79r): a letter, bill, memo, report or document that leaves the firm takes the next number from the register's own numbering
  let ref = null;
  if (m.reg && !m.system) { const t0 = String(m.to || ''); ref = require('../routes/register').record(tid, 'out', { party: t0, subject: L.str(m.subject, 300), mode: 'E-mail', remarks: L.str(m.reg.remarks, 200) || 'Auto-entered from sent e-mail', email: t0.split(/[,;\s]+/).filter(Boolean)[0] || '', created_by: m.reg.created_by }); }
  // the Sent folder copy. System mail (password links and the like) is never filed in a mailbox that others read; a shared mailbox takes a firm's mail only when that is allowed.
  const copy = cat !== 'system' && m.copy !== false && imapReady(c) && copyAllowed(tid, s) ? 'pending' : 'none';
  const id = record(tid, { ...base, status: 'sent', ref, copy, raw });
  return { ref, id, messageId, sender: s.kind, from: addr };
}
// 79z (owner 24.12.2026): every mail sent from the portal has its copy in the Sent folder of the mailbox it went from, the shared
// mailboxes (default sender, portal accounts sender) included. The Super Admin can switch the shared copy off (setting mh_copy_shared = 0);
// then a shared mailbox keeps a firm's mail only when the firm's own mailbox is that same address. The portal Sent record is written in every case.
const copyShared = () => AI.getS(0, 'mh_copy_shared', '1') !== '0';
function copyAllowed(tid, s) {
  if (!s.shared) return true;
  if (!isFirm(tid)) return true;
  if (copyShared()) return true;
  const own = String(firmConf(tid).imap.user || '').toLowerCase();
  return !!own && own === String(s.conf.imap.user || '').toLowerCase();
}

/* ---------- Sent folder copies (IMAP), retried ---------- */
let factory = null; const setImap = (f) => { factory = f; };
async function oneShot(c, fn) {
  let cl;
  if (factory) cl = await factory(c);
  else { const { ImapFlow } = require('imapflow'); cl = new ImapFlow({ host: c.imap.host, port: c.imap.port, secure: c.imap.port === 993, auth: { user: c.imap.user, pass: c.imap.pass }, logger: false }); cl.on('error', () => {}); await cl.connect(); }
  try { return await fn(cl); } finally { try { await (cl.logout && cl.logout()); } catch (e) { /* closed already */ } }
}
async function fileCopy(r) {
  const raw = Buffer.from(r.raw);
  if (r.box === 'firm') return WM().fileSent(r.tenant_id, raw);
  const c = r.box === 'def' ? defConf() : acctConf(L.int(String(r.box).split(':')[1], 0) || 0);
  if (!imapReady(c)) throw new Error('mailbox not set up');
  return oneShot(c, async (cl) => { const p = (await WM().specialPath(cl, 'sent', true)) || 'Sent'; await cl.append(p, raw, ['\\Seen']); });
}
const COPY_TRIES = 6, COPY_KEEP_DAYS = 7, COPY_NOTE = 'Sent folder copy not filed';
const filing = new Set();   // one filing per row at a time (the timer and a send that files at once never file the same mail twice)
const withNote = (old) => { const o = String(old || ''); return o.includes(COPY_NOTE) ? o : (o ? o + ' ' : '') + COPY_NOTE + ' (' + COPY_TRIES + ' tries).'; };
const noNote = (old) => String(old || '').replace(COPY_NOTE + ' (' + COPY_TRIES + ' tries).', '').trim() || null;
async function tryCopy(r) {
  if (filing.has(r.id)) return false;
  filing.add(r.id);
  try {
    // the row may have been filed by another run since it was read: look again before filing
    if ((db.prepare('SELECT copy FROM mail_sent WHERE id=?').get(r.id) || {}).copy !== 'pending') return false;
    if (!r.raw || !r.raw.length) throw new Error('nothing kept to file');
    await fileCopy(r);
    db.prepare("UPDATE mail_sent SET copy='saved', copy_err=NULL, copy_next=NULL, raw=NULL, note=? WHERE id=?").run(noNote(r.note), r.id);
    return true;
  } catch (e) {
    const n = (r.copy_tries || 0) + 1, msg = String((e && e.message) || e).slice(0, 200);
    // after the last try the row says so in its note; the mail itself is kept COPY_KEEP_DAYS days so the Super Admin can start one more round
    if (n >= COPY_TRIES) db.prepare("UPDATE mail_sent SET copy='failed', copy_tries=?, copy_err=?, copy_next=NULL, note=? WHERE id=?").run(n, msg, withNote(r.note), r.id);
    else db.prepare('UPDATE mail_sent SET copy_tries=?, copy_err=?, copy_next=? WHERE id=?').run(n, msg, new Date(Date.now() + Math.pow(2, n) * 60000).toISOString(), r.id);
    return false;
  } finally { filing.delete(r.id); }
}
const COPY_ROW = 'SELECT id, tenant_id, box, raw, copy_tries, note FROM mail_sent';
async function flushCopies() {
  const rows = db.prepare(COPY_ROW + " WHERE copy='pending' AND (copy_next IS NULL OR copy_next<=?) ORDER BY id LIMIT 10").all(new Date().toISOString());
  let done = 0;
  for (const r of rows) if (await tryCopy(r)) done++;
  return done;
}
// file one row at once (the Mail screen: the writer finds the mail in Sent straight away); a failure is left to the timer
async function copyNow(id) { const r = db.prepare(COPY_ROW + " WHERE id=? AND copy='pending'").get(L.int(id) || 0); return r ? tryCopy(r) : false; }
// one more round for copies that could not be filed (Super Admin button); only rows whose mail is still kept
function retryCopies() { return db.prepare("UPDATE mail_sent SET copy='pending', copy_tries=0, copy_next=NULL WHERE copy='failed' AND raw IS NOT NULL AND length(raw)>0").run().changes; }
// kept mail of failed copies is dropped after COPY_KEEP_DAYS days (the Sent record row and its note stay)
function dropOldCopies() { return db.prepare("UPDATE mail_sent SET raw=NULL WHERE copy='failed' AND raw IS NOT NULL AND sent_at<?").run(new Date(Date.now() - COPY_KEEP_DAYS * 86400000).toISOString()).changes; }

/* ---------- inbox fetch: each firm's own mailbox, into the portal ---------- */
const FIRST_MAX = 50, BATCH = 200, KEEP = 2000;
const hasAttach = (bs) => !!bs && (bs.disposition === 'attachment' || (bs.childNodes || []).some(hasAttach));
const flagsArr = (f) => (f ? (Array.isArray(f) ? f : [...f]) : []);
async function pollInbox(tid) {
  const c = firmConf(tid); if (!firmOn(tid) || !imapReady(c)) return { skipped: true };
  return WM().withImap(tid, async (cl) => {
    const lock = await cl.getMailboxLock('INBOX');
    try {
      const uv = String((cl.mailbox && cl.mailbox.uidValidity) || ''), first = AI.getS(tid, 'mh_in_uid', '') === '' || uv !== AI.getS(tid, 'mh_in_uv', '');
      const since = first ? 0 : L.int(AI.getS(tid, 'mh_in_uid', '0'), 0) || 0;
      let uids = ((await cl.search(first ? { all: true } : { uid: (since + 1) + ':*' }, { uid: true })) || []).filter((u) => u > since).sort((a, b) => a - b);
      if (first) uids = uids.slice(-FIRST_MAX);   // a first read (or a renumbered mailbox) takes the newest mail only, never the whole old mailbox
      const batch = uids.slice(0, BATCH); let n = 0;
      const ins = db.prepare('INSERT OR IGNORE INTO mail_inbox(tenant_id,uidv,uid,message_id,from_addr,from_name,subject,received_at,size,attach,seen,fetched_at,item) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
      const got = [];
      if (batch.length) for await (const m of cl.fetch(batch.join(','), WM().FETCH_Q, { uid: true })) got.push(m);
      for (const m of got) {
        const e = m.envelope || {}, f = (e.from && e.from[0]) || {}, d = e.date || m.internalDate;
        let item = null; try { item = JSON.stringify(await WM().rowOf(tid, m, null)); } catch (x) { item = null; }
        n += ins.run(tid, uv, m.uid, L.str(e.messageId, 500), L.str(f.address, 300), L.str(f.name, 200), L.str(e.subject, 400) || '(no subject)', d ? new Date(d).toISOString() : null, m.size || 0, hasAttach(m.bodyStructure) ? 1 : 0, flagsArr(m.flags).includes('\\Seen') ? 1 : 0, new Date().toISOString(), item).changes;
      }
      if (batch.length) AI.setS(tid, 'mh_in_uid', String(batch[batch.length - 1])); else if (first) AI.setS(tid, 'mh_in_uid', String(Math.max(0, ((cl.mailbox && cl.mailbox.uidNext) || 1) - 1)));
      if (uv !== AI.getS(tid, 'mh_in_uv', '')) db.prepare('DELETE FROM mail_inbox WHERE tenant_id=? AND uidv<>?').run(tid, uv);   // a renumbered mailbox: the old numbers mean nothing now
      AI.setS(tid, 'mh_in_uv', uv);
      if (n) db.prepare('DELETE FROM mail_inbox WHERE tenant_id=? AND id NOT IN (SELECT id FROM mail_inbox WHERE tenant_id=? ORDER BY id DESC LIMIT ?)').run(tid, tid, KEEP);
      return { fetched: n, more: uids.length > batch.length };
    } finally { lock.release(); }
  });
}
/* ---------- 79x: the inbox rows as the Mail screen's instant list ---------- */
const uvNow = (tid) => AI.getS(tid, 'mh_in_uv', '');
const itemOf = (r) => { let o = null; try { o = r.item ? JSON.parse(r.item) : null; } catch (e) { o = null; }
  return o || { uid: r.uid, seen: !!r.seen, flagged: false, answered: false, draft: false, subject: r.subject || '(no subject)', from: [{ name: r.from_name || '', address: r.from_addr || '' }], to: [], date: r.received_at, size: r.size || 0, attach: !!r.attach, message_id: r.message_id || '', snippet: '', labels: [] }; };
// newest first; null when the portal holds nothing for this firm yet
function indexItems(tid, per) {
  const uv = uvNow(tid), total = db.prepare('SELECT COUNT(*) n FROM mail_inbox WHERE tenant_id=? AND uidv=?').get(tid, uv).n; if (!total) return null;
  return { total, items: db.prepare('SELECT * FROM mail_inbox WHERE tenant_id=? AND uidv=? ORDER BY uid DESC LIMIT ?').all(tid, uv, Math.min(100, Math.max(1, per || 50))).map(itemOf) };
}
// the Mail screen has just read the first page of the Inbox from the mail server: write it over the portal's copy, and forget rows in that range that are no longer in the Inbox
function indexSync(tid, uv, items, whole) {
  try {
    uv = String(uv || ''); if (!firmOn(tid) || uv !== uvNow(tid)) return;   // a renumbered or not yet read mailbox is left to the timer
    const up = db.prepare('INSERT INTO mail_inbox(tenant_id,uidv,uid,message_id,from_addr,from_name,subject,received_at,size,attach,seen,fetched_at,item) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,uidv,uid) DO UPDATE SET seen=excluded.seen, attach=excluded.attach, subject=excluded.subject, item=excluded.item');
    const now = new Date().toISOString(), keep = new Set();
    for (const x of items) { const f = (x.from && x.from[0]) || {}; keep.add(x.uid); up.run(tid, uv, x.uid, L.str(x.message_id, 500), L.str(f.address, 300), L.str(f.name, 200), L.str(x.subject, 400), x.date ? new Date(x.date).toISOString() : null, x.size || 0, x.attach ? 1 : 0, x.seen ? 1 : 0, now, JSON.stringify({ ...x, labels: [], ai: undefined })); }
    const low = items.length ? Math.min(...items.map((x) => x.uid)) : 0;
    const gone = db.prepare('SELECT uid FROM mail_inbox WHERE tenant_id=? AND uidv=? AND uid>=?').all(tid, uv, whole ? 0 : low).map((r) => r.uid).filter((u) => !keep.has(u));
    if (gone.length) indexDrop(tid, gone);
  } catch (e) { console.error('mail hub index', String(e && e.message)); }
}
function indexDrop(tid, uids) { const d = db.prepare('DELETE FROM mail_inbox WHERE tenant_id=? AND uidv=? AND uid=?'), uv = uvNow(tid); for (const u of uids || []) d.run(tid, uv, u); }
function indexMark(tid, uids, ch) {
  const uv = uvNow(tid), g = db.prepare('SELECT * FROM mail_inbox WHERE tenant_id=? AND uidv=? AND uid=?'), s = db.prepare('UPDATE mail_inbox SET seen=?, item=? WHERE id=?');
  for (const u of uids || []) { const r = g.get(tid, uv, u); if (!r) continue; const o = itemOf(r); if (ch.seen != null) o.seen = !!ch.seen; if (ch.flagged != null) o.flagged = !!ch.flagged; s.run(o.seen ? 1 : 0, JSON.stringify(o), r.id); }
}
const pollEvery = (tid) => Math.max(2, L.int(AI.getS(tid, 'mail_poll_min', '5'), 5) || 5);
// one firm, one attempt: success clears the wait; a failure doubles it (up to 4 hours). All of it is kept in the database.
async function pollFirm(tid, force) {
  const next = AI.getS(tid, 'mh_in_next', ''), now = Date.now();
  if (!force && next && Date.parse(next) > now) return { waiting: true };
  const every = pollEvery(tid);
  try {
    let r = await pollInbox(tid); if (r.skipped) return r;
    for (let i = 0; i < 5 && r.more; i++) { const x = await pollInbox(tid); r = { fetched: r.fetched + (x.fetched || 0), more: x.more }; }
    AI.setS(tid, 'mh_in_fail', '0'); AI.setS(tid, 'mh_in_err', ''); AI.setS(tid, 'mh_in_last', new Date().toISOString());
    AI.setS(tid, 'mh_in_next', new Date(now + every * 60000).toISOString());
    return r;
  } catch (e) {
    const n = (L.int(AI.getS(tid, 'mh_in_fail', '0'), 0) || 0) + 1, wait = Math.min(240, every * Math.pow(2, Math.min(n, 8)));
    AI.setS(tid, 'mh_in_fail', String(n)); AI.setS(tid, 'mh_in_err', String((e && e.message) || e).slice(0, 200));
    AI.setS(tid, 'mh_in_next', new Date(now + wait * 60000).toISOString());
    return { failed: true, tries: n, wait_min: wait };
  }
}
let busy = false;
async function tick() {
  if (busy) return; busy = true;
  try {
    await flushCopies(); dropOldCopies();
    for (const t of db.prepare("SELECT id FROM tenants WHERE kind='firm' AND active=1").all()) await pollFirm(t.id, false);
  } catch (e) { console.error('mail hub worker', String(e && e.message)); } finally { busy = false; }
}
function startWorker() { setTimeout(() => { tick(); }, 20000).unref(); setInterval(() => { tick(); }, 60000).unref(); }

/* ---------- what the screens show ---------- */
function status(tid) {
  const on = firmOn(tid), c = firmConf(tid), g = (k) => AI.getS(tid, k, '');
  const s = pick(tid, 'general'), a = pick(tid, 'accounts');
  const n = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(status='failed'),0) f FROM mail_sent WHERE tenant_id=?").get(tid);
  return { on, address: on ? (c.imap.user || c.smtp.user || '') : '', receive: on && imapReady(c), send: on && sendReady(c), sending_on: !!AI.svc(tid, 'mailout'),
    sender: s ? { kind: s.kind, from: s.conf.smtp.user } : null, accounts: a ? { kind: a.kind, from: a.conf.smtp.user, titan: a.kind === 'accounts' } : null,
    last_fetch: g('mh_in_last'), last_error: g('mh_in_err'), next_try: g('mh_in_next'), fails: L.int(g('mh_in_fail'), 0) || 0,
    inbox_n: db.prepare('SELECT COUNT(*) n FROM mail_inbox WHERE tenant_id=?').get(tid).n, sent_n: n.n, failed_n: n.f };
}
const SENT_COLS = 'id, tenant_id, message_id, sent_at, sent_ist, sender, from_addr, to_list, subject, category, status, error, attachments, ref, source, note, copy, copy_tries, copy_err, (raw IS NOT NULL AND length(raw)>0) AS copy_kept';
function sentList(tid, q) {
  q = q || {}; const w = [], a = [];
  if (tid != null) { w.push('tenant_id=?'); a.push(tid); }
  if (CATS.includes(q.cat)) { w.push('category=?'); a.push(q.cat); }
  if (q.status === 'sent' || q.status === 'failed') { w.push('status=?'); a.push(q.status); }
  const s = L.str(q.q, 100).toLowerCase(); if (s) { w.push('(lower(to_list) LIKE ? OR lower(subject) LIKE ? OR lower(COALESCE(ref,\'\')) LIKE ?)'); a.push('%' + s + '%', '%' + s + '%', '%' + s + '%'); }
  const rows = db.prepare(`SELECT ${SENT_COLS} FROM mail_sent ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`).all(...a, Math.min(500, Math.max(1, L.int(q.limit, 200) || 200)));
  return rows.map((r) => { let att = []; try { att = JSON.parse(r.attachments || '[]'); } catch (e) {} return { ...r, attachments: att }; });
}
const inboxList = (tid, limit) => db.prepare('SELECT uid, message_id, from_addr, from_name, subject, received_at, size, attach, seen FROM mail_inbox WHERE tenant_id=? ORDER BY received_at DESC, id DESC LIMIT ?').all(tid, Math.min(500, Math.max(1, L.int(limit, 100) || 100)));

module.exports = { indexItems, indexSync, indexDrop, indexMark, send, pick, mailReady, record, status, sentList, inboxList, pollInbox, pollFirm, flushCopies, copyNow, retryCopies, dropOldCopies, copyShared, COPY_NOTE, tick, startWorker, setImap, firmOn, firmConf, defConf, acctConf, sendReady, imapReady, listOf, oneShot, ist, TITAN, CATS };
