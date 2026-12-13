'use strict';
// FETCH (owner 13.12.2026), same for every firm. Chapter: Connect.
// Papers reach a client's folder three ways: uploaded by hand, taken from the firm's WhatsApp, taken from the firm's e-mail.
// - The firm Admin saves the firm's WhatsApp numbers and e-mail addresses (settings). Fetch reads ONLY those. If none are saved, Fetch says so and does nothing.
// - A file is taken only when its sender is the client (the client's saved e-mail / WhatsApp number) and its receiver is one of the firm's saved ones.
// - Files are saved as they arrive, with the original name. Each keeps its source, sender and time, and is flagged "to be named"
//   so that a later job (the local model on the Mac mini) can rename it. Nothing is renamed here. Duplicates (same bytes) are skipped.
// - Every run that takes something writes one line in the Case Diary of the client's latest open case.
// - Saving or changing a client's e-mail or phone runs a check for that client in the background.
const crypto = require('crypto');
const path = require('path');
const multer = require('multer');
const L = require('../lib');
const AI = require('../aicore');
const { db, audit } = L;
const T = (req) => req.user.tenant_id;
const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const lastTen = (s) => String(s || '').replace(/\D/g, '').slice(-10);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 10 } });

db.exec(`CREATE TABLE IF NOT EXISTS doc_intake (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, client_id INTEGER NOT NULL, node_id INTEGER, source TEXT NOT NULL,
  sender TEXT, received_at TEXT, original_name TEXT, to_name INTEGER NOT NULL DEFAULT 1, sha TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(tenant_id, client_id, sha));
CREATE INDEX IF NOT EXISTS ix_intake_name ON doc_intake(tenant_id, to_name);
CREATE TABLE IF NOT EXISTS wa_media_in (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, wa_id TEXT NOT NULL UNIQUE, from_phone TEXT, to_phone TEXT, media_id TEXT NOT NULL,
  kind TEXT, mime TEXT, filename TEXT, caption TEXT, received_at TEXT, taken INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);`);

const listOf = (t, k) => { try { const j = JSON.parse(AI.getS(t, k, '[]')); return Array.isArray(j) ? j : []; } catch (e) { return []; } };
const firmWa = (t) => listOf(t, 'fetch_wa_numbers'), firmMail = (t) => listOf(t, 'fetch_emails');
const clientMails = (c) => String(c.email || '').toLowerCase().split(/[\s,;]+/).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
const clientPhones = (c) => [...new Set(String(c.phone || '').split(/[,;/]+/).map(lastTen).filter((x) => x.length === 10))];
const EXT_OF_MIME = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'audio/ogg': '.ogg', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'video/mp4': '.mp4', 'application/msword': '.doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx' };

// keep one file in the client's folder, once
async function keep(app, t, uid, client, f) {
  const sha = crypto.createHash('sha256').update(f.buffer).digest('hex');
  if (db.prepare('SELECT 1 FROM doc_intake WHERE tenant_id=? AND client_id=? AND sha=?').get(t, client.id, sha)) return { dup: true };
  let name = path.basename(String(f.name || 'file')).trim() || 'file';
  let ext = path.extname(name).toLowerCase();
  if (!ext && f.mime && EXT_OF_MIME[f.mime]) { ext = EXT_OF_MIME[f.mime]; name += ext; }
  if (!L.ALLOWED_EXT.has(ext)) return { skipped: name };
  const h = app.locals.fsHelpers, parent = h.ensurePath(t, client.id, ['Client papers'], uid, false);
  const r = await h.putFile(t, { clientId: client.id, parent, name, buffer: f.buffer, mime: f.mime || null, uid, byClient: false, visible: false });
  db.prepare('INSERT INTO doc_intake(tenant_id,client_id,node_id,source,sender,received_at,original_name,sha) VALUES (?,?,?,?,?,?,?,?)').run(t, client.id, r.id, f.source, f.sender || null, f.at || new Date().toISOString(), name, sha);
  return { id: r.id, name };
}

async function fromMail(app, t, uid, client, out) {
  const firm = firmMail(t).map((x) => x.toLowerCase()), mine = clientMails(client);
  if (!firm.length) return { skipped: "No firm e-mail is saved in the firm settings." };
  if (!mine.length) return { skipped: 'This client has no e-mail saved.' };
  const g = (k, d = '') => AI.getS(t, k, d), imap = { host: g('mail_imap_host'), port: L.int(g('mail_imap_port', '993'), 993), user: g('mail_imap_user'), pass: AI.secret(t, 'mail_imap_pass') };
  if (!imap.host || !imap.user || !imap.pass) return { skipped: 'The firm mailbox is not connected (Settings, mail).' };
  const { ImapFlow } = require('imapflow'), { simpleParser } = require('mailparser');
  const cl = new ImapFlow({ host: imap.host, port: imap.port, secure: imap.port === 993, auth: { user: imap.user, pass: imap.pass }, logger: false });
  cl.on('error', () => {}); let n = 0;
  await cl.connect();
  const lock = await cl.getMailboxLock('INBOX');
  try {
    for (const addr of mine) {
      const uids = ((await cl.search({ from: addr, since: new Date(Date.now() - 45 * 86400000) }, { uid: true })) || []).slice(-20);
      for (const u of uids) {
        const m = await cl.fetchOne(u, { source: true }, { uid: true }); if (!m || !m.source) continue;
        const p = await simpleParser(m.source);
        const to = [...(p.to ? [].concat(p.to) : []), ...(p.cc ? [].concat(p.cc) : [])].flatMap((x) => (x.value || []).map((v) => String(v.address || '').toLowerCase()));
        const dl = String((p.headers && p.headers.get('delivered-to')) || '').toLowerCase();
        if (!firm.some((fe) => to.includes(fe) || dl.includes(fe))) continue;
        for (const a of p.attachments || []) {
          if (a.contentDisposition === 'inline' && a.related && a.size < 30000) continue;
          const r = await keep(app, t, uid, client, { buffer: a.content, name: a.filename || 'attachment', mime: a.contentType, source: 'email', sender: addr, at: (p.date || new Date()).toISOString() });
          if (r.id) { n++; out.push(r.name); } else if (r.skipped) out.skipped.push(r.skipped);
        }
      }
    }
  } finally { lock.release(); await cl.logout().catch(() => {}); }
  return { n };
}

async function fromWa(app, t, uid, client, out) {
  const firm = firmWa(t).map(lastTen);
  if (!firm.length) return { skipped: 'No firm WhatsApp number is saved in the firm settings.' };
  const mine = clientPhones(client); if (!mine.length) return { skipped: 'This client has no WhatsApp number saved.' };
  const WA = require('./whatsapp'); let n = 0;
  for (const row of db.prepare('SELECT * FROM wa_media_in WHERE tenant_id=? AND taken=0 ORDER BY id LIMIT 200').all(t)) {
    if (!mine.includes(lastTen(row.from_phone)) || !firm.includes(lastTen(row.to_phone))) continue;
    try {
      const m = await WA.fetchMedia(t, row.media_id);
      const nm = row.filename || `WhatsApp ${row.kind || 'file'} ${String(row.received_at || '').slice(0, 10)}`;
      const r = await keep(app, t, uid, client, { buffer: m.buffer, name: nm, mime: m.mime || row.mime, source: 'whatsapp', sender: row.from_phone, at: row.received_at });
      db.prepare('UPDATE wa_media_in SET taken=1 WHERE id=?').run(row.id);
      if (r.id) { n++; out.push(r.name); } else if (r.skipped) out.skipped.push(r.skipped);
    } catch (e) { out.errors.push('WhatsApp file: ' + String(e.message).slice(0, 120)); }
  }
  return { n };
}

const running = new Set();
async function fetchFor(app, t, uid, client) {
  const key = t + ':' + client.id; if (running.has(key)) return { busy: true }; running.add(key);
  const names = [], out = Object.assign(names, { skipped: [], errors: [] }), res = { files: names };
  try {
    for (const [k, fn] of [['email', fromMail], ['whatsapp', fromWa]]) { try { res[k] = await fn(app, t, uid, client, out); } catch (e) { res[k] = { error: String(e.message).slice(0, 160) }; } }
    const n = (res.email && res.email.n || 0) + (res.whatsapp && res.whatsapp.n || 0);
    if (n > 0) {
      const m = db.prepare("SELECT id FROM matters WHERE tenant_id=? AND client_id=? AND status='open' ORDER BY id DESC LIMIT 1").get(t, client.id);
      if (m) try { require('./diary').put(t, m.id, { date: today(), kind: 'note', title: 'Documents fetched', note: `${n} new document(s) taken (email ${res.email && res.email.n || 0}, WhatsApp ${res.whatsapp && res.whatsapp.n || 0}): ${names.slice(0, 5).join(', ')}${names.length > 5 ? ' …' : ''}`, source: 'auto', ext: 'fetch:' + Date.now(), byName: 'Fetch' }); } catch (e) { /* diary is optional */ }
    }
    res.total = n; res.problems = out.errors; res.not_taken = out.skipped;
  } finally { running.delete(key); }
  return res;
}

module.exports = (app) => {
  const OFF = L.need('admin', 'advocate', 'staff'), ADMIN = L.need('admin');
  const clientOf = (req) => db.prepare('SELECT * FROM clients WHERE id=? AND tenant_id=?').get(L.int(req.params.id || req.body.client_id), T(req));

  app.get('/api/fetch/settings', OFF, (req, res) => res.json({ whatsapp: firmWa(T(req)), emails: firmMail(T(req)), can_set: req.user.role === 'admin' }));
  app.put('/api/fetch/settings', ADMIN, (req, res) => {
    const b = req.body || {}, t = T(req), lines = (v) => (Array.isArray(v) ? v : String(v || '').split(/[\n,;]+/)).map((x) => String(x).trim()).filter(Boolean);
    const wa = [...new Set(lines(b.whatsapp).map((x) => x.replace(/[^\d+]/g, '')).filter((x) => x.replace(/\D/g, '').length >= 10))].slice(0, 10);
    const em = [...new Set(lines(b.emails).map((x) => x.toLowerCase()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)))].slice(0, 10);
    AI.setS(t, 'fetch_wa_numbers', JSON.stringify(wa)); AI.setS(t, 'fetch_emails', JSON.stringify(em));
    audit(t, req.user.id, 'fetch_settings', 'settings', 0, wa.length + ' number(s), ' + em.length + ' e-mail(s)', L.ip(req));
    res.json({ whatsapp: wa, emails: em });
  });

  // the Fetch button: e-mail and WhatsApp for one client
  app.post('/api/fetch/client/:id', OFF, async (req, res) => {
    const c = clientOf(req); if (!c) return res.status(404).json({ error: 'Client not found.' });
    try { const r = await fetchFor(app, T(req), req.user.id, c); audit(T(req), req.user.id, 'fetch_run', 'client', c.id, String(r.total || 0), L.ip(req)); res.json(r); }
    catch (e) { res.status(500).json({ error: 'Fetch failed: ' + String(e.message).slice(0, 120) }); }
  });
  // a file added by hand (source: upload, or one picked from Drive on the Files screen)
  app.post('/api/fetch/upload', OFF, upload.array('file', 10), async (req, res) => {
    const c = clientOf(req); if (!c) return res.status(404).json({ error: 'Client not found.' });
    const out = { added: [], duplicates: 0, not_allowed: [] };
    for (const f of req.files || []) {
      const r = await keep(app, T(req), req.user.id, c, { buffer: f.buffer, name: f.originalname, mime: f.mimetype, source: 'upload', sender: req.user.name });
      if (r.id) out.added.push(r.name); else if (r.dup) out.duplicates++; else out.not_allowed.push(r.skipped);
    }
    if (out.added.length) audit(T(req), req.user.id, 'fetch_upload', 'client', c.id, String(out.added.length), L.ip(req));
    res.json(out);
  });
  app.get('/api/fetch/client/:id/log', OFF, (req, res) => {
    const c = clientOf(req); if (!c) return res.status(404).json({ error: 'Client not found.' });
    res.json({ client: { id: c.id, name: c.name, email: c.email, phone: c.phone }, items: db.prepare('SELECT i.id, i.node_id, i.source, i.sender, i.received_at, i.original_name, i.to_name, n.name FROM doc_intake i LEFT JOIN fs_nodes n ON n.id=i.node_id WHERE i.tenant_id=? AND i.client_id=? ORDER BY i.id DESC LIMIT 200').all(T(req), c.id) });
  });
  // the list for the later naming job
  app.get('/api/fetch/to-name', OFF, (req, res) => res.json({ items: db.prepare('SELECT i.id, i.client_id, i.node_id, i.source, i.sender, i.received_at, i.original_name FROM doc_intake i WHERE i.tenant_id=? AND i.to_name=1 ORDER BY i.id LIMIT 500').all(T(req)) }));

  // saving or changing a client's e-mail or phone runs a check for that client
  app.use((req, res, next) => {
    const m = req.method === 'PUT' && /^\/api\/clients\/(\d+)$/.exec(req.path);
    if (m && req.body && (req.body.email !== undefined || req.body.phone !== undefined)) res.on('finish', () => {
      if (res.statusCode < 300 && req.user && req.user.tenant_id) setTimeout(() => {
        try { const c = db.prepare('SELECT * FROM clients WHERE id=? AND tenant_id=?').get(+m[1], req.user.tenant_id); if (c) fetchFor(app, req.user.tenant_id, req.user.id, c).catch((e) => console.error('fetch check', e.message)); } catch (e) { console.error('fetch check', e.message); }
      }, 2000).unref();
    });
    next();
  });
};
Object.assign(module.exports, { fetchFor, keep });
