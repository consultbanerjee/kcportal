'use strict';
// DELETE MY ACCOUNT (Google Play requirement; same rules for every firm).
// A signed-in client or staff member asks for deletion from Account. The login is blocked at once and the firm's administrators are told.
// The firm administrator completes the request (or it completes by itself after 30 days): the login and personal account details are erased,
// the person's own portal chat messages are blanked. Case files, bills and receipts stay with the firm, as the law requires.
// The firm administrator can undo a request made by mistake until it is completed. Firm administrators cannot delete their own login here.
const L = require('../lib'); const D = require('../db'); const db = D.db;
db.exec(`CREATE TABLE IF NOT EXISTS account_deletions (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, user_id INTEGER NOT NULL, name TEXT, email TEXT, role TEXT, reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending', requested_at TEXT NOT NULL, done_at TEXT, done_by INTEGER);
CREATE INDEX IF NOT EXISTS idx_acctdel ON account_deletions(tenant_id, status);`);
const DAYS = 30;
const SELF_ROLES = ['client', 'advocate', 'staff', 'telecaller', 'accounts'];
const now = () => new Date().toISOString();

function complete(row, byUserId) {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id);
  const tx = db.transaction(() => {
    if (u) {
      const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
      const blank = ['phone', 'pass_hash', 'invite_token', 'invite_expires', 'locked_until', 'totp_secret', 'totp_pending'].filter((c) => cols.includes(c));
      db.prepare(`UPDATE users SET name='Deleted user', email=?, active=0${blank.map((c) => `, ${c}=NULL`).join('')}${cols.includes('totp_on') ? ', totp_on=0' : ''} WHERE id=?`)
        .run(`deleted-${u.id}-${L.rand(6)}@deleted.invalid`, u.id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
      db.prepare("UPDATE messages SET body='[message removed at the sender''s request]' WHERE from_user=? AND tenant_id=?").run(u.id, row.tenant_id);
    }
    db.prepare("UPDATE account_deletions SET status='done', done_at=?, done_by=?, email=NULL WHERE id=?").run(now(), byUserId || null, row.id);
  });
  tx();
  D.audit(row.tenant_id, byUserId || null, 'account_deleted', 'user', row.user_id, byUserId ? 'by administrator' : `automatic after ${DAYS} days`, null);
}

function tick() {
  const cut = new Date(Date.now() - DAYS * 864e5).toISOString();
  for (const r of db.prepare("SELECT * FROM account_deletions WHERE status='pending' AND requested_at<?").all(cut)) { try { complete(r, null); } catch (e) { console.error('acctdel', e.message); } }
}

module.exports = (app) => {
  app.get('/api/account/delete-request', L.requireLogin, (req, res) => {
    res.json({ allowed: SELF_ROLES.includes(req.user.role), days: DAYS });
  });
  app.post('/api/account/delete-request', L.requireLogin, (req, res) => {
    const u = req.user;
    if (!SELF_ROLES.includes(u.role) || req.saProxy) return res.status(403).json({ error: 'An administrator login cannot be deleted from here. Please contact the portal provider.' });
    if (!L.checkPassword(String((req.body || {}).password || ''), u.pass_hash)) return res.status(400).json({ error: 'Password is not correct.' });
    if (String((req.body || {}).confirm || '').trim().toUpperCase() !== 'DELETE') return res.status(400).json({ error: 'Type DELETE to confirm.' });
    const reason = L.str((req.body || {}).reason, 500) || null;
    const id = db.prepare("INSERT INTO account_deletions(tenant_id,user_id,name,email,role,reason,requested_at) VALUES (?,?,?,?,?,?,?)").run(u.tenant_id, u.id, u.name, u.email, u.role, reason, now()).lastInsertRowid;
    db.prepare('UPDATE users SET active=0 WHERE id=?').run(u.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
    D.audit(u.tenant_id, u.id, 'account_delete_requested', 'user', u.id, reason, L.ip(req));
    res.json({ ok: true, id, message: `Your request is received. Your login is now closed, and your account will be deleted within ${DAYS} days. Case files, bills and receipts stay with the firm as the law requires.` });
    setImmediate(() => {
      try {
        const M = require('./aimail'); const firm = (db.prepare('SELECT name FROM tenants WHERE id=?').get(u.tenant_id) || {}).name || '';
        for (const a of db.prepare("SELECT name,email FROM users WHERE tenant_id=? AND role='admin' AND active=1").all(u.tenant_id))
          M.sendMail(u.tenant_id, { system: true, to: a.email, subject: 'Account deletion request - ' + u.name, text: `Dear ${a.name},\n\n${u.name} (${u.email}, ${u.role}) has asked for their portal account to be deleted.${reason ? '\nReason: ' + reason : ''}\n\nTheir login is already closed. Open Account in the portal to complete or undo the request. If nothing is done, it completes by itself after ${DAYS} days.\n\n${firm}` }).catch(() => {});
        M.sendMail(u.tenant_id, { system: true, to: u.email, subject: 'Your account deletion request - ' + firm, text: `Dear ${u.name},\n\nWe have received your request to delete your portal account. Your login is now closed, and the account will be deleted within ${DAYS} days. Case files, bills and receipts stay with the firm for as long as the law requires.\n\nIf you did not make this request, please contact the office at once.\n\n${firm}` }).catch(() => {});
      } catch (e) { /* mail is best effort */ }
    });
  });
  app.get('/api/account-deletions', L.need('admin'), (req, res) => {
    res.json(db.prepare('SELECT id,user_id,name,role,reason,status,requested_at,done_at FROM account_deletions WHERE tenant_id=? ORDER BY id DESC LIMIT 200').all(req.user.tenant_id).map((r) => ({ ...r, due: new Date(Date.parse(r.requested_at) + DAYS * 864e5).toISOString() })));
  });
  const row = (req, res) => { const r = db.prepare("SELECT * FROM account_deletions WHERE id=? AND tenant_id=? AND status='pending'").get(L.int(req.params.id), req.user.tenant_id); if (!r) res.status(404).json({ error: 'Not found.' }); return r; };
  app.post('/api/account-deletions/:id/complete', L.need('admin'), (req, res) => { const r = row(req, res); if (!r) return; complete(r, req.user.id); res.json({ ok: true }); });
  app.post('/api/account-deletions/:id/undo', L.need('admin'), (req, res) => {
    const r = row(req, res); if (!r) return;
    db.prepare('UPDATE users SET active=1 WHERE id=? AND tenant_id=?').run(r.user_id, r.tenant_id);
    db.prepare("UPDATE account_deletions SET status='cancelled', done_at=?, done_by=? WHERE id=?").run(now(), req.user.id, r.id);
    D.audit(r.tenant_id, req.user.id, 'account_delete_undone', 'user', r.user_id, null, L.ip(req)); res.json({ ok: true });
  });
};
module.exports.tick = tick;
module.exports.startWorker = () => { setTimeout(tick, 60e3).unref(); setInterval(tick, 6 * 3600e3).unref(); };
// start the 30-day completion check when the real server runs (not inside tests)
if (require.main && /server\.js$/.test(require.main.filename)) module.exports.startWorker();
