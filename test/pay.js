'use strict';
// Online payments: Razorpay payment links + bank details; a booking / invoice is paid only by a signed webhook
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kcpay-'));
const app = require('../server');
const { db } = require('../db');
const G = require('../routes/gateway');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body, hdr) => { const h = { 'X-Requested-With': 'kcportal', cookie, ...(hdr || {}) }; let b = body; if (body && typeof body === 'object') { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); } else if (body) { h['Content-Type'] = 'application/json'; }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; try { j = await r.clone().json(); } catch (e) {} return { s: r.status, j, r }; }; }
(async () => {
  const admin = client(), anon = client(), au = db.prepare("SELECT email, invite_token t FROM users WHERE role='admin' AND invite_token IS NOT NULL ORDER BY id LIMIT 1").get(), tok = au.t;
  await admin('POST', '/api/invite/' + tok, { password: 'StrongPass123' }); await admin('POST', '/api/login', { email: au.email, password: 'StrongPass123' });
  const tid = db.prepare("SELECT tenant_id t FROM users WHERE email=?").get(au.email).t;
  let r = await anon('GET', '/api/public/pay-methods'); ok(r.s === 200 && r.j.online === false && r.j.bank === null, 'nothing on until the firm sets it up');
  r = await admin('PUT', '/api/pay-gateway', { ifsc: 'ICIC00', name: 'X' }); ok(r.s === 400, 'bad IFSC refused');
  r = await admin('PUT', '/api/pay-gateway', { key_id: 'nonsense' }); ok(r.s === 400, 'bad Razorpay key id refused');
  r = await admin('PUT', '/api/pay-gateway', { name: 'Test Firm', account: '1234-5678-9012', ifsc: 'ICIC-000-6949', bank: 'ICICI Bank', branch: 'Kolkata', on: false }); ok(r.s === 200, 'bank details saved');
  r = await anon('GET', '/api/public/pay-methods'); ok(r.j.bank && r.j.bank.account === '123456789012' && r.j.bank.ifsc === 'ICIC0006949' && r.j.online === false, 'bank shown to payers, cleaned');
  r = await admin('GET', '/api/pay-gateway'); ok(!JSON.stringify(r.j).includes('whsec_secret'), 'no secret returned');
  r = await admin('PUT', '/api/pay-gateway', { on: true, key_id: 'rzp_test_abcdefgh1234', key_secret: 'keysecret1234', webhook_secret: 'whsec_secret_value' }); ok(r.s === 200 && r.j.active, 'online switched on');
  r = await admin('GET', '/api/pay-gateway'); ok(r.j.has_secret && r.j.has_webhook_secret && r.j.key_secret === undefined && r.j.active, 'secrets reported only as saved');
  // invoice
  const cid = (await admin('POST', '/api/clients', { name: 'Test Payer', phone: '9000000009', email: 'pay@example.com' })).j.id;
  const inv = (await admin('POST', '/api/invoices', { client_id: cid, items: [{ description: 'Fee', qty: 1, rate: 5000 }] })).j.id;
  r = await admin('POST', '/api/invoices/' + inv + '/pay-link', {}); ok(r.s === 404, 'draft invoice cannot be paid');
  await admin('POST', '/api/invoices/' + inv + '/issue', {});
  let seen; G.setTransport(async (t, p, b) => { seen = { t, p, b }; return { short_url: 'https://rzp.io/i/abc123' }; });
  r = await admin('POST', '/api/invoices/' + inv + '/pay-link', {}); ok(r.s === 200 && r.j.url === 'https://rzp.io/i/abc123' && r.j.amount_paise === 500000 && seen.p === '/payment_links' && seen.b.amount === 500000 && seen.b.notes.kind === 'inv' && seen.b.notes.tid === String(tid), 'pay link for the exact amount due');
  const evt = (kind, ref, amt, pid) => JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { amount_paid: amt, notes: { tid: String(tid), kind, ref: String(ref) } } }, payment: { entity: { id: pid, amount: amt, email: 'pay@example.com' } } } });
  const sign = (body, sec) => crypto.createHmac('sha256', sec || 'whsec_secret_value').update(body).digest('hex');
  const hook = (body, sig, id) => anon('POST', '/api/payments/razorpay-webhook', body, { 'x-razorpay-signature': sig, 'x-razorpay-event-id': id, 'Content-Type': 'application/json', 'X-Requested-With': '' });
  let body = evt('inv', inv, 500000, 'pay_AAA111');
  r = await hook(body, sign(body, 'wrong'), 'evt1'); ok(r.s === 401, 'wrong signature refused');
  r = await hook(body, '', 'evt1'); ok(r.s === 401, 'missing signature refused');
  ok(db.prepare('SELECT COUNT(*) c FROM payments WHERE invoice_id=?').get(inv).c === 0, 'nothing posted by a forged call');
  r = await hook(body, sign(body), 'evt1'); ok(r.s === 200, 'signed webhook accepted');
  let p = db.prepare('SELECT * FROM payments WHERE invoice_id=?').all(inv); ok(p.length === 1 && p[0].amount_paise === 500000 && p[0].mode === 'online' && p[0].reference === 'pay_AAA111', 'receipt posted');
  ok(db.prepare('SELECT status FROM invoices WHERE id=?').get(inv).status === 'paid', 'invoice marked paid');
  r = await hook(body, sign(body), 'evt1'); ok(r.s === 200 && r.j.duplicate && db.prepare('SELECT COUNT(*) c FROM payments WHERE invoice_id=?').get(inv).c === 1, 'replayed event not posted twice');
  r = await admin('POST', '/api/invoices/' + inv + '/pay-link', {}); ok(r.s === 400, 'paid invoice cannot be paid again');
  // booking
  const ct = db.prepare('SELECT id FROM consult_types WHERE tenant_id=? LIMIT 1').get(tid), adv = db.prepare("SELECT id FROM users WHERE tenant_id=? AND role='admin' LIMIT 1").get(tid);
  const mk = (ref, fee) => db.prepare("INSERT INTO appointments(tenant_id,name,phone,email,advocate_id,consult_type_id,start_at,end_at,fee_paise,status,pay_ref) VALUES (?,?,?,?,?,?,?,?,?,'awaiting_payment',?)").run(tid, 'Walk In', '9111111111', 'w@example.com', adv.id, ct.id, '2027-01-05T05:00:00.000Z', '2027-01-05T05:30:00.000Z', fee, ref).lastInsertRowid;
  const a1 = mk('PAY-AAAA1111', 50000);
  r = await anon('GET', '/api/public/booking/PAY-AAAA1111'); ok(r.j.online === true && r.j.bank && r.j.bank.ifsc === 'ICIC0006949' && !('tenant_id' in r.j), 'booking page offers online + bank, no tenant leak');
  r = await anon('POST', '/api/public/booking/PAY-AAAA1111/pay-online', {}); ok(r.s === 200 && r.j.url && seen.b.notes.kind === 'appt' && seen.b.notes.ref === 'PAY-AAAA1111' && seen.b.amount === 50000, 'booking pay link');
  body = evt('appt', 'PAY-AAAA1111', 40000, 'pay_BBB222'); r = await hook(body, sign(body), 'evt2');
  ok(db.prepare('SELECT status FROM appointments WHERE id=?').get(a1).status === 'awaiting_payment', 'short payment does not confirm the booking');
  body = evt('appt', 'PAY-AAAA1111', 50000, 'pay_CCC333'); r = await hook(body, sign(body), 'evt3');
  ok(db.prepare('SELECT status FROM appointments WHERE id=?').get(a1).status === 'confirmed', 'full payment confirms the booking');
  ok(db.prepare("SELECT COUNT(*) c FROM payments WHERE reference='pay_CCC333' AND mode='online'").get().c === 1, 'booking receipt posted');
  r = await admin('GET', '/api/pay-gateway'); ok(r.j.recent.length >= 3 && r.j.recent.some((x) => x.outcome === 'appointment_confirmed'), 'office sees recent online payments');
  // standing page
  r = await anon('POST', '/api/public/pay-online', { amount: 0 }); ok(r.s === 400, 'amount required');
  r = await anon('POST', '/api/public/pay-online', { amount: 2500, note: 'INV 7' }); ok(r.s === 200 && seen.b.amount === 250000 && seen.b.notes.kind === 'gen', 'free-amount pay link');
  r = await admin('PUT', '/api/pay-gateway', { on: false }); r = await anon('POST', '/api/public/pay-online', { amount: 2500 }); ok(r.s === 400, 'off means off');
  console.log(`\n${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
