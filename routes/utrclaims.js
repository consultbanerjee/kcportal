'use strict';
// Free UPI / bank-transfer collection. The client pays to the firm's own account, then gives the 12-digit UTR. The claim is held until the
// money is seen: automatically, when a bank-statement line carrying that UTR (credit >= amount) is imported, or by staff who confirm it.
// A UTR can be used once only. Nothing is confirmed on the client's word alone.
const L = require('../lib');
const { db, audit } = L;
const T = (req) => req.user.tenant_id;

db.exec(`CREATE TABLE IF NOT EXISTS upi_claims (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, utr TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, amount_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', how TEXT, bank_txn_id INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP, settled_at TEXT, UNIQUE(tenant_id, utr))`);

let appRef = null;
const H = () => ({ confirmAppointment: appRef.locals.confirmAppointment, recordPayment: appRef.locals.recordPayment }); // set by business.js
const fakeReq = (tid, uid) => ({ user: { tenant_id: tid, id: uid || null, role: 'system' }, headers: {}, socket: {}, ip: 'utr-match' });
const normUtr = (s) => String(s || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();

function apply(c, how, txnId, userId) {
  if (!appRef) return false;
  const hooks = H();
  const fresh = db.prepare("UPDATE upi_claims SET status='settled', how=?, bank_txn_id=?, settled_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'").run(how, txnId || null, c.id);
  if (!fresh.changes) return false;
  try {
    if (c.kind === 'appt') {
      const a = db.prepare('SELECT * FROM appointments WHERE pay_ref=? AND tenant_id=?').get(c.ref, c.tenant_id);
      if (a && a.status !== 'confirmed') hooks.confirmAppointment(a, 'upi', c.utr, userId || null);
    } else if (c.kind === 'inv') {
      const i = db.prepare('SELECT * FROM invoices WHERE id=? AND tenant_id=?').get(L.int(c.ref), c.tenant_id);
      if (i && !['draft', 'cancelled'].includes(i.status)) {
        const pr = hooks.recordPayment(fakeReq(c.tenant_id, userId), { client_id: i.client_id, invoice_id: i.id, amount_paise: c.amount_paise, mode: 'upi', pay_date: new Date().toISOString().slice(0, 10), reference: c.utr, bank_txn_id: txnId || null, notes: 'UPI ' + c.utr + ' for ' + i.inv_no });
        if (txnId) db.prepare("UPDATE bank_txns SET status='matched', matched_payment_id=?, matched_client_id=? WHERE id=?").run(pr.id, i.client_id, txnId);
      }
    }
    if (txnId && c.kind === 'appt') db.prepare("UPDATE bank_txns SET status='tagged', remark=? WHERE id=?").run('Consultation ' + c.ref, txnId);
  } catch (e) { console.error('utr claim apply:', e.message); db.prepare("UPDATE upi_claims SET status='pending' WHERE id=?").run(c.id); return false; }
  audit(c.tenant_id, userId || null, 'upi_claim_settled', c.kind, c.id, c.utr + ' ' + how, 'utr-match');
  return true;
}

// Look for a credit carrying this claim's UTR in the imported bank statement.
function tryMatch(c) {
  if (c.status !== 'pending' || c.utr.length < 8) return false;
  const t = db.prepare("SELECT id FROM bank_txns WHERE tenant_id=? AND credit_paise>=? AND instr(upper(COALESCE(narration,'')||' '||COALESCE(ref,'')), ?)>0 AND matched_payment_id IS NULL AND status IN ('unmatched','suggested') ORDER BY id LIMIT 1").get(c.tenant_id, c.amount_paise, c.utr);
  return t ? apply(c, 'statement', t.id, null) : false;
}
// Called for every newly imported statement line, and when a claim is made.
function sweep(tid) { let n = 0; for (const c of db.prepare("SELECT * FROM upi_claims WHERE tenant_id=? AND status='pending'").all(tid)) if (tryMatch(c)) n++; return n; }

// Returns { ok, error, settled }.
function add(tid, kind, ref, utrRaw, amountPaise) {
  const utr = normUtr(utrRaw);
  if (utr.length < 8) return { ok: false, error: 'Enter the 12-digit UPI reference (UTR) shown in your payment app.' };
  const dup = db.prepare('SELECT kind, ref FROM upi_claims WHERE tenant_id=? AND utr=?').get(tid, utr);
  if (dup) return dup.kind === kind && dup.ref === String(ref) ? { ok: true, settled: false, again: true } : { ok: false, error: 'This reference was already used for another payment. Please check it, or contact the office.' };
  const r = db.prepare('INSERT INTO upi_claims(tenant_id,utr,kind,ref,amount_paise) VALUES (?,?,?,?,?)').run(tid, utr, kind, String(ref), amountPaise);
  const c = db.prepare('SELECT * FROM upi_claims WHERE id=?').get(r.lastInsertRowid);
  return { ok: true, settled: tryMatch(c), id: c.id };
}

module.exports = (app) => {
  appRef = app;
  const OFFICE = L.need('admin', 'advocate', 'staff', 'accounts');
  // A client (or staff for a client) gives the UTR against an invoice.
  app.post('/api/invoices/:id/claim-utr', L.requireLogin, (req, res) => {
    const i = db.prepare('SELECT i.* FROM invoices i WHERE i.id=? AND i.tenant_id=?').get(L.int(req.params.id), T(req));
    if (!i || (req.user.role === 'client' && i.client_id !== req.user.client_id) || ['draft', 'cancelled'].includes(i.status)) return res.status(404).json({ error: 'Not found.' });
    const paid = db.prepare('SELECT COALESCE(SUM(amount_paise),0) v FROM payments WHERE invoice_id=?').get(i.id).v, due = i.total_paise - paid;
    if (!L.must(res, due > 0, 'This invoice is already paid.')) return;
    const r = add(T(req), 'inv', i.id, req.body.utr, due);
    if (!r.ok) return res.status(400).json({ error: r.error });
    audit(T(req), req.user.id, 'upi_claim', 'invoice', i.id, normUtr(req.body.utr), L.ip(req));
    res.json({ ok: true, settled: r.settled });
  });
  app.get('/api/upi-claims', OFFICE, (req, res) => res.json(db.prepare(`SELECT u.id,u.utr,u.kind,u.ref,u.amount_paise,u.status,u.how,u.created_at,
      CASE u.kind WHEN 'inv' THEN (SELECT inv_no FROM invoices WHERE id=CAST(u.ref AS INTEGER)) ELSE u.ref END label FROM upi_claims u WHERE u.tenant_id=? ORDER BY (u.status='pending') DESC, u.id DESC LIMIT 60`).all(T(req))));
  // Staff have seen the credit in the bank account.
  app.post('/api/upi-claims/:id/confirm', OFFICE, (req, res) => {
    const c = db.prepare('SELECT * FROM upi_claims WHERE id=? AND tenant_id=?').get(L.int(req.params.id), T(req));
    if (!c) return res.status(404).json({ error: 'Not found.' });
    if (!L.must(res, c.status === 'pending', 'Already settled or rejected.')) return;
    if (!apply(c, 'staff', null, req.user.id)) return res.status(500).json({ error: 'Could not post this payment.' });
    res.json({ ok: true });
  });
  app.post('/api/upi-claims/:id/reject', OFFICE, (req, res) => {
    const r = db.prepare("UPDATE upi_claims SET status='rejected', settled_at=CURRENT_TIMESTAMP WHERE id=? AND tenant_id=? AND status='pending'").run(L.int(req.params.id), T(req));
    if (!r.changes) return res.status(404).json({ error: 'Not found.' });
    audit(T(req), req.user.id, 'upi_claim_rejected', 'upi_claim', L.int(req.params.id), '', L.ip(req)); res.json({ ok: true });
  });
};
Object.assign(module.exports, { add, sweep, tryMatch });
