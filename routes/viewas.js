'use strict';
// VIEW AS FIRM (79zd, owner order 26.12.2026). No AI, plain code. Same for every firm.
// A signed-in Super Admin may look at the portal exactly as one firm's Administrator sees it (same menu, screens, data, module switches),
// from his own sign-in, without the firm's password and without touching the firm's sessions.
//
// Rules kept on the server (the screen only shows them):
//   1. only a real Super Admin session can start it; a firm user or a signed-out visitor is refused; a view cannot start a view;
//   2. the target must be an active law firm with an active Administrator (never the platform, never another Super Admin);
//   3. READ ONLY, always: every POST / PUT / PATCH / DELETE is refused while viewing (only "stop" and "sign out" pass);
//      there is no switch that allows changes (design decision, see workflow handover 79zd);
//   4. reading routes that quietly change something are held too: lib/viewguard.js skips every database change and stops mail,
//      WhatsApp and number series for the length of the request; opening a mail does not mark it as read on the mail server;
//   5. the view ends after 60 minutes without use, and in any case 4 hours after it started;
//   6. start, stop, expiry and the firm viewed are written to the audit log against the Super Admin (platform log), with the time in IST;
//      what he opens while viewing is logged against him as well, never against the firm's user;
//   7. passwords, keys, tokens and secrets inside answers are blanked while viewing;
//   8. the firm's users are not signed out and get no message; their own activity log shows nothing of the view.
const crypto = require('crypto');
const L = require('../lib');
const VG = require('../lib/viewguard');
const { db, audit } = L;

db.exec(`CREATE TABLE IF NOT EXISTS viewas (
  sid TEXT PRIMARY KEY, sa_user_id INTEGER NOT NULL, tenant_id INTEGER NOT NULL, as_user_id INTEGER NOT NULL,
  started_at TEXT NOT NULL, last_seen TEXT NOT NULL)`);

const IDLE_MS = 60 * 60000, HARD_MS = 4 * 3600000, TOUCH_MS = 30000;
const sidOf = (req) => { const t = req.cookies && req.cookies.kc_session; return t ? crypto.createHash('sha256').update(String(t)).digest('hex') : null; };
const ist = (d) => { const x = new Date((d ? new Date(d) : new Date()).getTime() + 5.5 * 3600000).toISOString(); return x.slice(8, 10) + '.' + x.slice(5, 7) + '.' + x.slice(0, 4) + ' ' + x.slice(11, 19) + ' IST'; };
const firmOf = (id) => db.prepare("SELECT id, name FROM tenants WHERE id=? AND kind='firm' AND active=1").get(id);
const adminOf = (tid) => db.prepare("SELECT * FROM users WHERE tenant_id=? AND role='admin' AND active=1 ORDER BY id LIMIT 1").get(tid);
const firmName = (id) => (db.prepare('SELECT name FROM tenants WHERE id=?').get(id) || {}).name || ('firm ' + id);

// end a view and write the audit line (action: viewas_stop | viewas_expired)
function end(row, action, why, ip) {
  db.prepare('DELETE FROM viewas WHERE sid=?').run(row.sid);
  const sa = db.prepare('SELECT tenant_id FROM users WHERE id=?').get(row.sa_user_id) || {};
  audit(sa.tenant_id, row.sa_user_id, action, 'firm', row.tenant_id, `Firm: ${firmName(row.tenant_id)}; started ${ist(row.started_at)}; ended ${ist()}${why ? '; ' + why : ''}`, ip || null);
}
const stale = (row, now) => (now - Date.parse(row.last_seen) > IDLE_MS ? 'no use for 60 minutes' : now - Date.parse(row.started_at) > HARD_MS ? '4 hour limit' : '');
// views left open are closed and logged even when no further request comes in
function sweep() {
  const now = Date.now();
  for (const row of db.prepare('SELECT * FROM viewas').all()) { const w = stale(row, now); if (w) { try { end(row, 'viewas_expired', w); } catch (e) { /* next round */ } } }
}
setInterval(() => { try { sweep(); } catch (e) { /* never stops the server */ } }, 5 * 60000).unref();

// ---- answers: secrets are blanked while viewing ----
const SECRET = /^(pass|passwd|otp|session|kc_session)$|password$|secret$|pass_hash$|(_|^)pass$|api_?key$|relay_?key$|(?<!page_?)token$|^totp_(secret|pending)$/i;
function blank(v, depth) {
  if (v == null || typeof v !== 'object' || depth > 12 || Buffer.isBuffer(v)) return v;
  if (Array.isArray(v)) { let out = null; for (let i = 0; i < v.length; i++) { const n = blank(v[i], depth + 1); if (n !== v[i]) { if (!out) out = v.slice(); out[i] = n; } } return out || v; }
  let out = null;
  for (const k of Object.keys(v)) {
    const x = v[k]; let n = x;
    if (typeof x === 'string') { if (x && SECRET.test(k)) n = ''; } else if (x && typeof x === 'object') n = blank(x, depth + 1);
    if (n !== x) { if (!out) out = { ...v }; out[k] = n; }
  }
  return out || v;
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const OWN = /^\/api\/(viewas(\/|$)|logout$)/;            // answered with the Super Admin's real identity
const CLOSED = /^\/api\/storage\/(connect|callback)$/;   // starting a cloud-drive link belongs to the firm itself

// Runs straight after the sign-in is read. Outside a view it does nothing.
function mw(req, res, next) {
  const u = req.user;
  if (!u || u.role !== 'superadmin') return next();
  const sid = sidOf(req), row = sid ? db.prepare('SELECT * FROM viewas WHERE sid=?').get(sid) : null;
  if (!row) return next();
  if (row.sa_user_id !== u.id) { db.prepare('DELETE FROM viewas WHERE sid=?').run(sid); return next(); }
  const now = Date.now(), w = stale(row, now);
  if (w) { end(row, 'viewas_expired', w, L.ip(req)); return next(); }
  if (OWN.test(req.path)) { if (req.path === '/api/logout') end(row, 'viewas_stop', 'signed out', L.ip(req)); return next(); }
  // another service that only asks "who is this sign-in" (the chat service) is told the truth: the Super Admin
  if (req.path === '/api/me' && req.headers['x-requested-with'] !== 'kcportal') return next();
  const firm = firmOf(row.tenant_id), adm = firm ? db.prepare("SELECT * FROM users WHERE id=? AND tenant_id=? AND role='admin' AND active=1").get(row.as_user_id, firm.id) : null;
  if (!firm || !adm) { end(row, 'viewas_stop', 'the firm or its Administrator is no longer active', L.ip(req)); return next(); }
  if (!SAFE.has(req.method)) return res.status(403).json({ error: VG.MSG, view_as: true, read_only: true });
  if (CLOSED.test(req.path)) return res.status(403).json({ error: VG.MSG, view_as: true, read_only: true });
  if (req.path === '/api/wm/msg') {      // open a mail without marking it as read on the firm's mail server
    const i = req.url.indexOf('?'), q = new URLSearchParams(i < 0 ? '' : req.url.slice(i + 1)); q.set('peek', '1');
    req.url = (i < 0 ? req.url : req.url.slice(0, i)) + '?' + q.toString();
  }
  req.realUser = u;
  req.viewAs = { firm_id: firm.id, firm: firm.name, started: row.started_at, sa_id: u.id, sa_name: u.name };
  req.user = { ...adm, pass_hash: null, invite_token: null, invite_expires: null, totp_secret: null, totp_pending: null, expires_at: u.expires_at };
  const json = res.json.bind(res); res.json = (body) => json(blank(body, 0));
  const store = { sa: u.id, platform: u.tenant_id, firm: firm.name, firm_id: firm.id, done: false, pass: false };
  res.on('finish', () => {
    if (res.statusCode < 400 && now - Date.parse(row.last_seen) > TOUCH_MS) VG.bypass(() => db.prepare('UPDATE viewas SET last_seen=? WHERE sid=?').run(new Date().toISOString(), sid));
  });
  res.on('close', () => { store.done = true; });
  VG.run(store, next);
}

// what the shell needs to draw the banner (added to GET /api/me)
const publicView = (req) => (req.viewAs ? { firm_id: req.viewAs.firm_id, firm: req.viewAs.firm, since: ist(req.viewAs.started), read_only: true, by: req.viewAs.sa_name, idle_minutes: IDLE_MS / 60000 } : undefined);

module.exports = (app) => {
  const SA = L.need('superadmin');
  const mine = (req) => { const sid = sidOf(req); return sid ? db.prepare('SELECT * FROM viewas WHERE sid=?').get(sid) : null; };

  // the firms that can be viewed (Super Admin only)
  app.get('/api/viewas/firms', SA, (req, res) => {
    const rows = db.prepare("SELECT id, name FROM tenants WHERE kind='firm' AND active=1 ORDER BY name").all();
    res.json({ firms: rows.map((f) => ({ id: f.id, name: f.name, ok: !!adminOf(f.id) })) });
  });
  // where this sign-in stands
  app.get('/api/viewas', L.requireLogin, (req, res) => {
    const row = req.user.role === 'superadmin' ? mine(req) : null;
    res.json({ can: req.user.role === 'superadmin', viewing: row ? { firm_id: row.tenant_id, firm: firmName(row.tenant_id), since: ist(row.started_at), read_only: true, idle_minutes: IDLE_MS / 60000 } : null });
  });
  app.post('/api/viewas/start', SA, (req, res) => {
    const firm = firmOf(L.int((req.body || {}).firm_id));
    if (!firm) return res.status(404).json({ error: 'Choose an active law firm.' });
    const adm = adminOf(firm.id);
    if (!adm) return res.status(409).json({ error: 'This firm has no active Administrator to view as.' });
    const sid = sidOf(req), old = mine(req);
    if (old) end(old, 'viewas_stop', 'switched to another firm', L.ip(req));
    const at = new Date().toISOString();
    db.prepare('INSERT INTO viewas(sid, sa_user_id, tenant_id, as_user_id, started_at, last_seen) VALUES (?,?,?,?,?,?)').run(sid, req.user.id, firm.id, adm.id, at, at);
    audit(req.user.tenant_id, req.user.id, 'viewas_start', 'firm', firm.id, `Firm: ${firm.name}; seen as its Administrator (${adm.name}); read only; started ${ist(at)}`, L.ip(req));
    res.json({ ok: true, viewing: { firm_id: firm.id, firm: firm.name, since: ist(at), read_only: true, idle_minutes: IDLE_MS / 60000 } });
  });
  app.post('/api/viewas/stop', L.requireLogin, (req, res) => {
    const row = req.user.role === 'superadmin' ? mine(req) : null;
    if (row) end(row, 'viewas_stop', '', L.ip(req));
    res.json({ ok: true, was_viewing: !!row });
  });
};
Object.assign(module.exports, { mw, publicView, sweep, blank, IDLE_MS, HARD_MS });
