'use strict';
// Online collection for every firm: Razorpay payment links (cards, UPI, net-banking, wallets; Razorpay settles to the firm's own bank account)
// plus the firm's bank-transfer details (NEFT / IMPS / RTGS). Razorpay keys, webhook secret and bank details are entered by the firm's administrator;
// nothing is built in for any one firm. A booking or invoice is marked paid ONLY by a signature-verified Razorpay webhook (or by the office).
const crypto = require('crypto');
const L = require('../lib');
const AI = require('../aicore');
const { db, audit } = L;
const T = (req) => req.user.tenant_id;

db.exec(`CREATE TABLE IF NOT EXISTS gateway_events (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, event_id TEXT NOT NULL UNIQUE, payment_id TEXT, kind TEXT, ref TEXT,
  amount_paise INTEGER NOT NULL DEFAULT 0, payer TEXT, outcome TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);

const KEY_ID = /^rzp_(live|test)_[A-Za-z0-9]{8,40}$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const clean = (s) => String(s || '').replace(/[^A-Za-z0-9]/g, '');

let transport = null; // tests replace this
const setTransport = (fn) => { transport = fn; };

const bank = (tid) => {
  const b = { name: AI.getS(tid, 'bank_name', ''), account: AI.getS(tid, 'bank_account', ''), ifsc: AI.getS(tid, 'bank_ifsc', ''), bank: AI.getS(tid, 'bank_bank', ''), branch: AI.getS(tid, 'bank_branch', '') };
  return b.name && b.account && b.ifsc ? b : null;
};
const online = (tid) => AI.getS(tid, 'rzp_on', '0') === '1' && KEY_ID.test(AI.getS(tid, 'rzp_key_id', '')) && !!AI.secret(tid, 'rzp_key_secret') && !!AI.secret(tid, 'rzp_webhook_secret');
const cfOnline = (tid) => AI.getS(tid, 'cf_on', '0') === '1' && /^[A-Za-z0-9_-]{8,80}$/.test(AI.getS(tid, 'cf_client_id', '')) && !!AI.secret(tid, 'cf_secret');
const anyOnline = (tid) => online(tid) || cfOnline(tid);
const methods = (tid) => ({ online: anyOnline(tid), bank: bank(tid) });

async function api(tid, path, body) {
  if (transport) return transport(tid, path, body);
  const auth = Buffer.from(AI.getS(tid, 'rzp_key_id') + ':' + AI.secret(tid, 'rzp_key_secret')).toString('base64');
  const r = await fetch('https://api.razorpay.com/v1' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + auth }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error((j.error && j.error.description) || 'The payment gateway did not accept the request.'), { status: 502 });
  return j;
}

// A hosted Razorpay payment page for an exact amount. notes carry which firm / booking / invoice it belongs to.
async function createLink(tid, d) {
  if (!online(tid) && cfOnline(tid)) return createCashfreeLink(tid, d);
  if (!online(tid)) throw Object.assign(new Error('Online payment is not switched on for this firm.'), { status: 400 });
  const phone = clean(d.phone).slice(-10), body = {
    amount: d.amount_paise, currency: 'INR', accept_partial: false, reference_id: (d.kind + '-' + d.ref).slice(0, 40), description: String(d.description || 'Payment').slice(0, 250),
    customer: { ...(d.name ? { name: String(d.name).slice(0, 60) } : {}), ...(d.email ? { email: d.email } : {}), ...(phone.length === 10 ? { contact: '+91' + phone } : {}) },
    notify: { sms: false, email: false }, reminder_enable: false, notes: { tid: String(tid), kind: d.kind, ref: String(d.ref) }, callback_url: d.callback_url, callback_method: 'get' };
  const j = await api(tid, '/payment_links', body);
  if (!j.short_url) throw Object.assign(new Error('The payment gateway did not return a payment page.'), { status: 502 });
  return j.short_url;
}


// ---- Cashfree (optional alternative: free for new merchants on an introductory offer; UPI carries no bank charge) ----
async function cfApi(tid, method, path, body) {
  if (transport) return transport(tid, 'cf:' + method + ' ' + path, body);
  const r = await fetch('https://api.cashfree.com/pg' + path, { method, headers: { 'Content-Type': 'application/json', 'x-api-version': '2023-08-01', 'x-client-id': AI.getS(tid, 'cf_client_id'), 'x-client-secret': AI.secret(tid, 'cf_secret') }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.message || 'The payment gateway did not accept the request.'), { status: 502 });
  return j;
}
async function createCashfreeLink(tid, d) {
  const phone = clean(d.phone).slice(-10);
  const body = { link_id: ('k' + tid + '-' + d.kind + '-' + String(d.ref).replace(/[^A-Za-z0-9]/g, '') + '-' + L.rand(5)).slice(0, 50), link_amount: d.amount_paise / 100, link_currency: 'INR',
    link_purpose: String(d.description || 'Payment').slice(0, 480), link_partial_payments: false, link_auto_reminders: false,
    customer_details: { customer_phone: phone.length === 10 ? phone : '9999999999', ...(d.name ? { customer_name: String(d.name).slice(0, 60) } : {}), ...(d.email ? { customer_email: d.email } : {}) },
    link_notify: { send_sms: false, send_email: false }, link_meta: { return_url: d.callback_url }, link_notes: { tid: String(tid), kind: d.kind, ref: String(d.ref) } };
  const j = await cfApi(tid, 'POST', '/links', body);
  if (!j.link_url) throw Object.assign(new Error('The payment gateway did not return a payment page.'), { status: 502 });
  return j.link_url;
}
// Cashfree webhook: signature = base64(HMAC-SHA256(timestamp + rawBody, client secret)). The payment is then re-checked with Cashfree before anything is posted.
async function handleCashfreeWebhook(req, h) {
  const raw = req.rawBody; let ev;
  try { ev = JSON.parse(raw.toString('utf8')); } catch (e) { return { status: 400, body: { error: 'Bad request.' } }; }
  const d = ev.data || {}, notes = d.link_notes || (d.order && d.order.order_tags) || {}, tid = L.int(notes.tid);
  const secret = tid ? AI.secret(tid, 'cf_secret') : '', sig = String(req.headers['x-webhook-signature'] || ''), ts = String(req.headers['x-webhook-timestamp'] || '');
  if (!secret || !sig || !ts) return { status: 401, body: { error: 'Unauthorised.' } };
  const want = crypto.createHmac('sha256', secret).update(ts + raw.toString('utf8')).digest('base64');
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return { status: 401, body: { error: 'Unauthorised.' } };
  const linkId = String(d.link_id || '');
  if (!linkId || String(d.link_status || '').toUpperCase() !== 'PAID') return { status: 200, body: { ok: true, ignored: true } };
  let live; try { live = await cfApi(tid, 'GET', '/links/' + encodeURIComponent(linkId)); } catch (e) { return { status: 502, body: { error: 'Could not verify.' } }; } // Cashfree will retry
  if (String(live.link_status || '').toUpperCase() !== 'PAID') return { status: 200, body: { ok: true, ignored: true } };
  const amount = Math.round(Number(live.link_amount_paid || 0) * 100), ln = live.link_notes || notes;
  if (!(amount > 0) || String(L.int(ln.tid)) !== String(tid)) return { status: 400, body: { error: 'Bad request.' } };
  return settle(tid, String(ln.kind || ''), String(ln.ref || ''), amount, 'cf_' + linkId, 'cf_' + linkId, h, 'cashfree');
}

// Verify and apply a Razorpay webhook. h = { confirmAppointment, recordPayment }. Returns { status, body }.
function handleWebhook(req, h) {
  const raw = req.rawBody; let ev;
  try { ev = JSON.parse(raw.toString('utf8')); } catch (e) { return { status: 400, body: { error: 'Bad request.' } }; }
  const pl = (ev.payload || {}), link = (pl.payment_link || {}).entity || {}, pay = (pl.payment || {}).entity || {};
  const notes = link.notes || pay.notes || {}, tid = L.int(notes.tid);
  const secret = tid ? AI.secret(tid, 'rzp_webhook_secret') : '';
  const sig = String(req.headers['x-razorpay-signature'] || '');
  if (!secret || !sig) return { status: 401, body: { error: 'Unauthorised.' } };
  const want = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return { status: 401, body: { error: 'Unauthorised.' } };
  if (ev.event !== 'payment_link.paid' && ev.event !== 'payment.captured') return { status: 200, body: { ok: true, ignored: true } };
  if (ev.event === 'payment.captured' && link.id) return { status: 200, body: { ok: true, ignored: true } }; // payment_link.paid carries it
  const kind = String(notes.kind || ''), ref = String(notes.ref || ''), paymentId = String(pay.id || ''), amount = Number(link.amount_paid || pay.amount || 0);
  const eventId = String(req.headers['x-razorpay-event-id'] || paymentId || '');
  if (!eventId || !(amount > 0)) return { status: 400, body: { error: 'Bad request.' } };
  return settle(tid, kind, ref, amount, eventId, paymentId, h, 'razorpay', String(pay.email || pay.contact || '').slice(0, 80));
}


function settle(tid, kind, ref, amount, eventId, paymentId, h, provider, payer) {
  const fresh = db.prepare('INSERT OR IGNORE INTO gateway_events(tenant_id,event_id,payment_id,kind,ref,amount_paise,payer,outcome) VALUES (?,?,?,?,?,?,?,?)')
    .run(tid, eventId, paymentId, kind, ref, amount, payer || '', 'received');
  if (!fresh.changes) return { status: 200, body: { ok: true, duplicate: true } };
  const fake = { user: { tenant_id: tid, id: null, role: 'system' }, headers: {}, socket: {}, ip: provider };
  let outcome = 'unmatched';
  try {
    if (kind === 'appt') {
      const a = db.prepare('SELECT * FROM appointments WHERE pay_ref=? AND tenant_id=?').get(ref, tid);
      if (a && a.status !== 'confirmed' && amount >= a.fee_paise) { h.confirmAppointment(a, 'online', paymentId, null); outcome = 'appointment_confirmed'; }
      else if (a && a.status === 'confirmed') outcome = 'already_confirmed';
      else if (a) outcome = 'amount_short';
    } else if (kind === 'inv') {
      const i = db.prepare('SELECT * FROM invoices WHERE id=? AND tenant_id=?').get(L.int(ref), tid);
      if (i && !['draft', 'cancelled'].includes(i.status)) { h.recordPayment(fake, { client_id: i.client_id, invoice_id: i.id, amount_paise: amount, mode: 'online', pay_date: new Date().toISOString().slice(0, 10), reference: paymentId, notes: 'Paid online (' + provider + ') for ' + i.inv_no }); outcome = 'receipt_posted'; }
    }
  } catch (e) { console.error('gateway webhook:', e.message); outcome = 'error'; }
  db.prepare('UPDATE gateway_events SET outcome=? WHERE event_id=?').run(outcome, eventId);
  audit(tid, null, 'online_payment', kind || 'payment', 0, paymentId + ' ' + outcome, provider);
  return { status: 200, body: { ok: true } };
}

module.exports = (app, limiter) => {
  const base = (req) => process.env.PUBLIC_URL || `https://${req.headers.host}`;
  const firmOf = (req) => L.firmBySlug((req.body && req.body.firm) || req.query.firm);

  // ---- office settings (administrator) ----
  app.get('/api/pay-gateway', L.need('admin'), (req, res) => {
    const t = T(req), b = base(req);
    res.json({ on: AI.getS(t, 'rzp_on', '0') === '1', key_id: AI.getS(t, 'rzp_key_id', ''), has_secret: !!AI.secret(t, 'rzp_key_secret'), has_webhook_secret: !!AI.secret(t, 'rzp_webhook_secret'),
      active: online(t), cf: { on: AI.getS(t, 'cf_on', '0') === '1', client_id: AI.getS(t, 'cf_client_id', ''), has_secret: !!AI.secret(t, 'cf_secret'), active: cfOnline(t), webhook_url: b + '/api/payments/cashfree-webhook' }, webhook_url: b + '/api/payments/razorpay-webhook', bank: { name: AI.getS(t, 'bank_name', ''), account: AI.getS(t, 'bank_account', ''), ifsc: AI.getS(t, 'bank_ifsc', ''), bank: AI.getS(t, 'bank_bank', ''), branch: AI.getS(t, 'bank_branch', '') },
      recent: db.prepare('SELECT payment_id,kind,ref,amount_paise,outcome,created_at FROM gateway_events WHERE tenant_id=? ORDER BY id DESC LIMIT 15').all(t) });
  });
  app.put('/api/pay-gateway', L.need('admin'), (req, res) => {
    const t = T(req), b = req.body || {}, keyId = L.str(b.key_id, 60);
    if (!L.must(res, !keyId || KEY_ID.test(keyId), 'The Razorpay Key ID looks like rzp_live_xxxxxxxx (or rzp_test_…). Copy it from Razorpay → Settings → API Keys.')) return;
    const acct = clean(b.account), ifsc = clean(b.ifsc).toUpperCase();
    if (!L.must(res, !acct || (/^\d{6,20}$/.test(acct)), 'The account number should have only digits (6 to 20).')) return;
    if (!L.must(res, !ifsc || IFSC.test(ifsc), 'The IFSC should be 11 characters, like ICIC0006949.')) return;
    const has = (k) => b[k] !== undefined;
    if (has('key_id')) AI.setS(t, 'rzp_key_id', keyId);
    if (b.key_secret) AI.setSecret(t, 'rzp_key_secret', L.str(b.key_secret, 100));
    if (b.webhook_secret) AI.setSecret(t, 'rzp_webhook_secret', L.str(b.webhook_secret, 100));
    if (has('on')) AI.setS(t, 'rzp_on', b.on ? '1' : '0');
    if (b.cf) { const c = b.cf; if (c.client_id !== undefined) AI.setS(t, 'cf_client_id', L.str(c.client_id, 80)); if (c.secret) AI.setSecret(t, 'cf_secret', L.str(c.secret, 120)); if (c.on !== undefined) AI.setS(t, 'cf_on', c.on ? '1' : '0'); }
    if (has('name')) AI.setS(t, 'bank_name', L.str(b.name, 80));
    if (has('account')) AI.setS(t, 'bank_account', acct);
    if (has('ifsc')) AI.setS(t, 'bank_ifsc', ifsc);
    if (has('bank')) AI.setS(t, 'bank_bank', L.str(b.bank, 60));
    if (has('branch')) AI.setS(t, 'bank_branch', L.str(b.branch, 60));
    audit(t, req.user.id, 'pay_gateway_settings', 'settings', 0, 'razorpay ' + (b.on ? 'on' : 'off'), L.ip(req));
    res.json({ ok: true, active: online(t), cf_active: cfOnline(t) });
  });

  // ---- what a signed-in user / the public may use ----
  app.get('/api/pay-methods', L.requireLogin, (req, res) => res.json(methods(T(req))));
  app.get('/api/public/pay-methods', (req, res) => { const t = firmOf(req); if (!t) return res.status(404).json({ error: 'Firm not found.' }); res.json(methods(t.id)); });

  // ---- start an online payment ----
  app.post('/api/public/booking/:ref/pay-online', limiter || ((q, r, n) => n()), async (req, res) => {
    try {
      const a = db.prepare("SELECT * FROM appointments WHERE pay_ref=?").get(L.str(req.params.ref, 30));
      if (!a) return res.status(404).json({ error: 'Booking not found.' });
      if (!L.must(res, a.status === 'awaiting_payment', 'This booking is not waiting for payment.')) return;
      const url = await createLink(a.tenant_id, { amount_paise: a.fee_paise, kind: 'appt', ref: a.pay_ref, description: 'Consultation fee ' + a.pay_ref, name: a.name, email: a.email, phone: a.phone, callback_url: `${base(req)}/#/pay/${a.pay_ref}` });
      res.json({ url });
    } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not start the payment.' }); }
  });
  // The standing "Pay the firm" page: any amount, with a note (invoice no. / client name). Recorded for the office to allocate.
  app.post('/api/public/pay-online', limiter || ((q, r, n) => n()), async (req, res) => {
    try {
      const t = firmOf(req), amt = L.paise(req.body.amount), note = L.str(req.body.note, 60);
      if (!t) return res.status(404).json({ error: 'Firm not found.' });
      if (!L.must(res, amt >= 100 && amt <= 50000000, 'Enter an amount between ₹1 and ₹5,00,000.')) return;
      const url = await createLink(t.id, { amount_paise: amt, kind: 'gen', ref: L.rand(8), description: 'Payment to ' + t.name + (note ? ' — ' + note : ''), callback_url: `${base(req)}/#/pay-us?firm=${t.slug}` });
      res.json({ url });
    } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not start the payment.' }); }
  });
  app.post('/api/invoices/:id/pay-link', L.requireLogin, async (req, res) => {
    try {
      const i = db.prepare('SELECT i.*, c.name cname, c.email cemail, c.phone cphone FROM invoices i JOIN clients c ON c.id=i.client_id WHERE i.id=? AND i.tenant_id=?').get(L.int(req.params.id), T(req));
      const isClient = req.user.role === 'client';
      if (!i || (isClient && i.client_id !== req.user.client_id) || ['draft', 'cancelled'].includes(i.status)) return res.status(404).json({ error: 'Not found.' });
      const paid = db.prepare('SELECT COALESCE(SUM(amount_paise),0) v FROM payments WHERE invoice_id=?').get(i.id).v, due = i.total_paise - paid;
      if (!L.must(res, due > 0, 'This invoice is already paid.')) return;
      const url = await createLink(T(req), { amount_paise: due, kind: 'inv', ref: i.id, description: 'Invoice ' + i.inv_no, name: i.cname, email: i.cemail, phone: i.cphone, callback_url: `${base(req)}/#/invoices` });
      res.json({ url, amount_paise: due });
    } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not start the payment.' }); }
  });
};
Object.assign(module.exports, { handleCashfreeWebhook, cfApi, handleWebhook, methods, online, bank, setTransport });
