'use strict';
// Free UPI collection: UTR claims (once only, auto-matched to imported bank credits or confirmed by staff) and the Cashfree option
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kcpay-'));
const app = require('../server');
const { db } = require('../db');
const G = require('../routes/gateway'), U = require('../routes/utrclaims');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body, hdr) => { const h = { 'X-Requested-With': 'kcportal', cookie, ...(hdr || {}) }; let b = body; if (body && typeof body === 'object') { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); } else if (body) { h['Content-Type'] = 'application/json'; }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; try { j = await r.clone().json(); } catch (e) {} return { s: r.status, j, r }; }; }
(async () => {
  const admin = client(), anon = client(), au = db.prepare("SELECT email, invite_token t FROM users WHERE role='admin' AND invite_token IS NOT NULL ORDER BY id LIMIT 1").get();
  await admin('POST', '/api/invite/' + au.t, { password: 'StrongPass123' }); await admin('POST', '/api/login', { email: au.email, password: 'StrongPass123' });
  const tid = db.prepare("SELECT tenant_id t FROM users WHERE email=?").get(au.email).t;
  const cid = (await admin('POST', '/api/clients', { name: 'Test Payer', phone: '9000000009', email: 'pay@example.com' })).j.id;
  const mk = async (rate) => { const id = (await admin('POST', '/api/invoices', { client_id: cid, items: [{ description: 'Fee', qty: 1, rate }] })).j.id; await admin('POST', '/api/invoices/' + id + '/issue', {}); return id; };
  const paidCount = (id) => db.prepare('SELECT COUNT(*) c FROM payments WHERE invoice_id=?').get(id).c;
  // 1. claim, nothing posted on the word alone
  const i1 = await mk(3000);
  let r = await admin('POST', '/api/invoices/' + i1 + '/claim-utr', { utr: '12' }); ok(r.s === 400, 'short reference refused');
  r = await admin('POST', '/api/invoices/' + i1 + '/claim-utr', { utr: '412345678901' }); ok(r.s === 200 && r.j.settled === false, 'claim accepted, not settled');
  ok(paidCount(i1) === 0, 'nothing posted on the client\'s word alone');
  r = await admin('POST', '/api/invoices/' + i1 + '/claim-utr', { utr: '412345678901' }); ok(r.s === 200, 'same claim again is harmless');
  // 2. the same UTR cannot be used for another invoice
  const i2 = await mk(4000);
  r = await admin('POST', '/api/invoices/' + i2 + '/claim-utr', { utr: '412345678901' }); ok(r.s === 400 && /already used/.test(r.j.error), 'a used UTR is refused elsewhere');
  // 3. statement import carries the UTR -> settles by itself
  db.prepare("INSERT INTO bank_txns(tenant_id,txn_date,narration,ref,credit_paise,status) VALUES (?,?,?,?,?,'unmatched')").run(tid, '2026-11-30', 'UPI/412345678901/PAYMENT FROM TEST PAYER', '', 300000);
  ok(U.sweep(tid) === 1, 'sweep finds the credit'); ok(paidCount(i1) === 1, 'receipt posted from the statement');
  ok(db.prepare("SELECT status FROM invoices WHERE id=?").get(i1).status === 'paid', 'invoice paid');
  ok(db.prepare("SELECT status FROM bank_txns WHERE narration LIKE '%412345678901%'").get().status === 'matched', 'statement line marked matched');
  U.sweep(tid); ok(paidCount(i1) === 1, 'no double posting');
  // 4. a credit that is too small does not settle
  const i3 = await mk(5000); await admin('POST', '/api/invoices/' + i3 + '/claim-utr', { utr: 'UTR55555555' });
  db.prepare("INSERT INTO bank_txns(tenant_id,txn_date,narration,credit_paise,status) VALUES (?,?,?,?,'unmatched')").run(tid, '2026-11-30', 'UPI/UTR55555555/X', 100000); U.sweep(tid);
  ok(paidCount(i3) === 0, 'short credit does not settle');
  // 5. staff confirm / reject
  let list = await admin('GET', '/api/upi-claims'); const cl = list.j.find((c) => c.utr === 'UTR55555555'); ok(cl && cl.status === 'pending' && cl.label, 'staff see the pending claim');
  r = await admin('POST', '/api/upi-claims/' + cl.id + '/confirm', {}); ok(r.s === 200 && paidCount(i3) === 1, 'staff confirm posts the receipt');
  r = await admin('POST', '/api/upi-claims/' + cl.id + '/confirm', {}); ok(r.s === 400, 'cannot confirm twice');
  const i4 = await mk(700); await admin('POST', '/api/invoices/' + i4 + '/claim-utr', { utr: 'UTR77777777' });
  const c4 = (await admin('GET', '/api/upi-claims')).j.find((c) => c.utr === 'UTR77777777'); r = await admin('POST', '/api/upi-claims/' + c4.id + '/reject', {}); ok(r.s === 200 && paidCount(i4) === 0, 'reject posts nothing');
  r = await anon('GET', '/api/upi-claims'); ok(r.s === 401 || r.s === 403, 'claims list is private');
  // 6. Cashfree
  r = await admin('PUT', '/api/pay-gateway', { cf: { on: true, client_id: 'CF123456789', secret: 'cfsecret_value_1' } }); ok(r.s === 200 && r.j.cf_active, 'Cashfree switched on');
  r = await anon('GET', '/api/public/pay-methods'); ok(r.j.online === true, 'online offered with Cashfree only');
  r = await admin('GET', '/api/pay-gateway'); ok(r.j.cf.has_secret && !JSON.stringify(r.j).includes('cfsecret_value_1'), 'Cashfree secret never returned');
  const i5 = await mk(2500); let seen, live = { link_status: 'PAID', link_amount_paid: 2500, link_notes: { tid: String(tid), kind: 'inv', ref: String(i5) } };
  G.setTransport(async (t, p, b) => { seen = { p, b }; return p.startsWith('cf:POST') ? { link_url: 'https://payments.cashfree.com/links/abc' } : live; });
  r = await admin('POST', '/api/invoices/' + i5 + '/pay-link', {}); ok(r.s === 200 && r.j.url.includes('cashfree') && seen.b.link_amount === 2500 && seen.b.link_notes.kind === 'inv', 'Cashfree link created for the exact due amount');
  const cfBody = JSON.stringify({ type: 'PAYMENT_LINK_EVENT', data: { link_id: 'k1-inv-9-abcde', link_status: 'PAID', link_notes: { tid: String(tid), kind: 'inv', ref: String(i5) } } });
  const ts = '1764525000', sg = (b, sec) => crypto.createHmac('sha256', sec || 'cfsecret_value_1').update(ts + b).digest('base64');
  const hk = (b, sig) => anon('POST', '/api/payments/cashfree-webhook', b, { 'x-webhook-signature': sig, 'x-webhook-timestamp': ts, 'Content-Type': 'application/json', 'X-Requested-With': 'x' });
  r = await hk(cfBody, sg(cfBody, 'wrong')); ok(r.s === 401 && paidCount(i5) === 0, 'forged Cashfree call refused');
  live = { link_status: 'ACTIVE' }; r = await hk(cfBody, sg(cfBody)); ok(r.s === 200 && paidCount(i5) === 0, 'not paid at Cashfree -> nothing posted');
  live = { link_status: 'PAID', link_amount_paid: 2500, link_notes: { tid: String(tid), kind: 'inv', ref: String(i5) } };
  r = await hk(cfBody, sg(cfBody)); ok(r.s === 200 && paidCount(i5) === 1, 'verified Cashfree payment posts the receipt');
  r = await hk(cfBody, sg(cfBody)); ok(paidCount(i5) === 1, 'repeat delivery not posted twice');
  srv.close(); console.log(`utr/cashfree: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
