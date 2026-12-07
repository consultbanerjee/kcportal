'use strict';
// Client consent: the client accepts online (typed name, time, IP) before a consultation and before any work is taken.
const L = require('../lib');
const AI = require('../aicore');
const db = L.db;
const T = (req) => req.user.tenant_id;
const REQUIRED = 'Handling my case papers and personal data';
const OPTIONAL = ['Contacting me by WhatsApp / SMS', 'Contacting me by email', 'Birthday and festival greetings', 'Sharing documents through the client portal'];
db.exec("CREATE TABLE IF NOT EXISTS booking_consents (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, appointment_id INTEGER, name TEXT, phone TEXT, email TEXT, notice TEXT, ip TEXT, accepted_at TEXT NOT NULL DEFAULT (datetime('now')))");
const DEFAULT_NOTICE = 'I agree that {firm} may keep and use my personal data and the papers I give, to advise me and act for me; may keep notes of my consultation; and may contact me by phone, WhatsApp and e-mail about my matter. What I tell the firm is confidential. Fees are as shown to me before I pay or engage the firm, and no work starts until I have agreed. I can withdraw the optional permissions at any time by telling the firm.';
const noticeFor = (tid) => {
  const t = db.prepare('SELECT name FROM tenants WHERE id=?').get(tid);
  return String(AI.getS(tid, 'consent_notice', '') || DEFAULT_NOTICE).split('{firm}').join(t ? t.name : 'the firm');
};
const required = (tid) => AI.getS(tid, 'consent_required', 'on') !== 'off';
const active = (tid, cid) => db.prepare('SELECT purpose FROM client_consents WHERE tenant_id=? AND client_id=? AND withdrawn_on IS NULL').all(tid, cid).map((r) => r.purpose);
function ok(tid, cid) { return !required(tid) || active(tid, cid).indexOf(REQUIRED) >= 0; }
function recordBooking(tid, apptId, name, phone, email, b, req) {
  db.prepare('INSERT INTO booking_consents(tenant_id,appointment_id,name,phone,email,notice,ip) VALUES (?,?,?,?,?,?,?)').run(tid, apptId, name, phone, email, noticeFor(tid).slice(0, 3000), L.ip(req));
}
const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);

module.exports = function (app) {
  app.get('/api/my/consent', L.requireLogin, (req, res) => {
    if (req.user.role !== 'client') return res.status(403).json({ error: 'Clients only.' });
    const given = active(T(req), req.user.client_id);
    res.json({ notice: noticeFor(T(req)), required: REQUIRED, optional: OPTIONAL, given: given, needed: required(T(req)) && given.indexOf(REQUIRED) < 0 });
  });
  app.post('/api/my/consent', L.requireLogin, (req, res) => {
    if (req.user.role !== 'client') return res.status(403).json({ error: 'Clients only.' });
    const tid = T(req), cid = req.user.client_id;
    const picked = (Array.isArray(req.body.purposes) ? req.body.purposes : []).map((x) => L.str(x, 120)).filter((x) => x === REQUIRED || OPTIONAL.indexOf(x) >= 0);
    const name = L.str(req.body.name, 120).trim();
    if (!L.must(res, picked.indexOf(REQUIRED) >= 0, 'Please tick the main consent to continue.')) return;
    if (!L.must(res, name.length >= 3, 'Please type your full name to sign.')) return;
    const have = active(tid, cid), note = ('Accepted online by ' + name + ' from IP ' + L.ip(req)).slice(0, 300);
    const ins = db.prepare("INSERT INTO client_consents(tenant_id,client_id,purpose,mode,given_on,note,created_by) VALUES (?,?,?,'portal',?,?,?)");
    db.transaction(() => picked.forEach((p) => { if (have.indexOf(p) < 0) ins.run(tid, cid, p, today(), note, req.user.id); }))();
    L.audit(tid, req.user.id, 'consent_given_online', 'client', cid, name, L.ip(req));
    res.json({ ok: true });
  });
  app.post('/api/my/consent/withdraw', L.requireLogin, (req, res) => {
    if (req.user.role !== 'client') return res.status(403).json({ error: 'Clients only.' });
    const p = L.str(req.body.purpose, 120);
    if (!L.must(res, OPTIONAL.indexOf(p) >= 0, 'To withdraw the main consent, please write to the office.')) return;
    db.prepare('UPDATE client_consents SET withdrawn_on=? WHERE tenant_id=? AND client_id=? AND purpose=? AND withdrawn_on IS NULL').run(today(), T(req), req.user.client_id, p);
    if (/WhatsApp|SMS/i.test(p)) db.prepare('UPDATE clients SET wa_optout=1 WHERE id=? AND tenant_id=?').run(req.user.client_id, T(req));
    if (/greeting/i.test(p)) db.prepare('UPDATE cal_birthdays SET active=0 WHERE client_id=? AND tenant_id=?').run(req.user.client_id, T(req));
    res.json({ ok: true });
  });
  app.get('/api/public/consent-notice', (req, res) => {
    const slug = L.str(req.query.firm, 80);
    const t = slug ? db.prepare('SELECT id FROM tenants WHERE slug=?').get(slug) : db.prepare('SELECT id FROM tenants ORDER BY id LIMIT 1').get();
    if (!t) return res.status(404).json({ error: 'Firm not found.' });
    res.json({ notice: noticeFor(t.id) });
  });
  app.put('/api/consents/required', L.need('admin'), (req, res) => {
    AI.setS(T(req), 'consent_required', req.body.on ? 'on' : 'off');
    res.json({ ok: true });
  });
  app.get('/api/consents/required', L.need('admin', 'advocate', 'staff'), (req, res) => res.json({ on: required(T(req)) }));
};
module.exports.ok = ok;
module.exports.recordBooking = recordBooking;
module.exports.noticeFor = noticeFor;
