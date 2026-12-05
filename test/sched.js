'use strict';
// v6.6: scheduled sending (date and time) for e-mail and WhatsApp
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kcs-')); process.env.PUBLIC_URL = 'https://portal.kclegal.us';
const app = require('../server'); const { db } = require('../db'); const AI = require('../aicore'); const AIM = require('../routes/aimail'); const WA = require('../routes/whatsapp'); const SS = require('../routes/schedsend');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const mails = [], was = [];
AIM.setMailer({ fetch: async () => ({ messages: [], maxUid: 0 }), send: async (c, m) => { mails.push(m); }, verify: async () => ({}) });
WA.setTransport(async (method, url, { body }) => { was.push(JSON.parse(body)); return { status: 200, json: async () => ({ messages: [{ id: 'w' + was.length }] }) }; });
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body) => { const h = { 'X-Requested-With': 'kcportal', cookie }; let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; try { j = await r.json(); } catch (e) {} return { s: r.status, j }; }; }
const istParts = (ms) => { const i = new Date(ms + 5.5 * 3600000).toISOString(); return { date: i.slice(0, 10), time: i.slice(11, 16) }; };
(async () => {
  ok(SS.toUtc('2026-12-01', '10:30') === '2026-12-01 05:00:00' && SS.toUtc('2026-12-01', '02:00') === '2026-11-30 20:30:00' && SS.toUtc('x', '10:00') === null && SS.toUtc('2026-12-01', '25:00') === null, 'India time to UTC');
  ok(SS.toIst('2026-11-30 20:30:00').date === '2026-12-01' && SS.toIst('2026-11-30 20:30:00').time === '02:00', 'UTC back to India time');
  const a = client(), anon = client(), tok = db.prepare("SELECT invite_token t FROM users WHERE role='admin' AND email='kclegal.in@gmail.com'").get().t;
  await a('POST', '/api/invite/' + tok, { password: 'StrongPass123' }); await a('POST', '/api/login', { email: 'kclegal.in@gmail.com', password: 'StrongPass123' });
  const t = db.prepare("SELECT id FROM tenants WHERE kind='firm'").get().id;
  AI.setS(t, 'mail_smtp_host', 'smtp.x'); AI.setS(t, 'mail_smtp_user', 'info@kclegal.us'); AI.setSecret(t, 'mail_smtp_pass', 'pw');
  const cid = (await a('POST', '/api/clients', { name: 'Sita Devi', phone: '9830012345', email: 'sita@example.com' })).j.id;
  const inv = (await a('POST', '/api/invoices', { client_id: cid, subject: 'Lease', items: [{ description: 'Deed', qty: 1, rate: 5000 }] })).j.id;
  const fut = istParts(Date.now() + 2 * 864e5), past = istParts(Date.now() - 3600000);
  let r;
  ok((await anon('GET', '/api/scheduled')).s === 401, 'sign-in needed');
  ok((await a('POST', '/api/scheduled', { kind: 'message', email: true, message: 'Hi', date: past.date, time: past.time, client_id: cid })).s === 400, 'past time refused');
  ok((await a('POST', '/api/scheduled', { kind: 'message', email: true, message: 'Hi', client_id: cid })).s === 400, 'date and time needed');
  ok((await a('POST', '/api/scheduled', { kind: 'message', message: 'Hi', date: fut.date, time: fut.time, client_id: cid })).s === 400, 'channel needed');
  ok((await a('POST', '/api/scheduled', { kind: 'message', email: true, message: 'Hi', date: fut.date, time: fut.time, to: 'bad' })).s === 400, 'bad address refused');
  ok((await a('POST', '/api/scheduled', { kind: 'message', whatsapp: true, message: 'Hi', date: fut.date, time: fut.time })).s === 400, 'WhatsApp needs a client');
  ok((await a('POST', '/api/scheduled', { kind: 'message', email: true, message: '', date: fut.date, time: fut.time, client_id: cid })).s === 400, 'empty message refused');
  ok((await a('POST', '/api/scheduled', { kind: 'invoice', invoice_id: 99999, email: true, date: fut.date, time: fut.time })).s === 404, 'unknown invoice');
  // schedule a message and an invoice for later: nothing is sent yet
  r = await a('POST', '/api/scheduled', { kind: 'message', email: true, whatsapp: true, subject: 'Hearing', message: 'Your case is listed on Monday.', date: fut.date, time: fut.time, client_id: cid }); ok(r.s === 200, 'message scheduled'); const m1 = r.j.id;
  r = await a('POST', '/api/scheduled', { kind: 'invoice', invoice_id: inv, email: true, to: 'accounts@firm.com', date: fut.date, time: '09:15', message: 'Kindly pay' }); ok(r.s === 200, 'invoice scheduled'); const i1 = r.j.id;
  ok(mails.length === 0 && was.length === 0, 'nothing sent before the time');
  ok((await SS.runDue()) === 0 && mails.length === 0, 'worker leaves future items alone');
  r = await a('GET', '/api/scheduled?status=pending'); ok(r.j.rows.length === 2 && r.j.rows[0].run_date === fut.date && r.j.rows.every((x) => x.status === 'pending'), 'listed as waiting, earliest first');
  // change one
  r = await a('PUT', '/api/scheduled/' + m1, { email: true, whatsapp: false, subject: 'Hearing', message: 'Changed text', date: fut.date, time: '11:00', client_id: cid }); ok(r.s === 200 && db.prepare('SELECT message,whatsapp,run_at FROM scheduled_sends WHERE id=?').get(m1).message === 'Changed text', 'edited');
  ok(db.prepare('SELECT run_at FROM scheduled_sends WHERE id=?').get(m1).run_at === SS.toUtc(fut.date, '11:00'), 'edited time stored in UTC');
  // make it due and run
  db.prepare("UPDATE scheduled_sends SET run_at=datetime('now','-1 minute') WHERE id IN (?,?)").run(m1, i1);
  ok((await SS.runDue()) === 2, 'due items run');
  ok(mails.length === 2 && mails[0].to === 'sita@example.com' && /Changed text/.test(mails[0].text) && mails[0].subject === 'Hearing' && /Dear Sita Devi/.test(mails[0].text), 'message mailed to the client');
  ok(mails[1].to === 'accounts@firm.com' && /Dear Sir\/Madam/.test(mails[1].text) && /Kindly pay/.test(mails[1].text) && (mails[1].attachments || []).some((a) => /\.pdf$/.test(a.filename)), 'invoice mailed to the other address (PDF attached)');
  ok((await SS.runDue()) === 0 && mails.length === 2, 'never sent twice');
  r = await a('GET', '/api/scheduled?status=done'); ok(r.j.rows.length === 2 && r.j.rows.every((x) => x.status === 'sent' && x.done_at), 'marked sent');
  // cancel
  r = await a('POST', '/api/scheduled', { kind: 'message', email: true, message: 'Later', date: fut.date, time: '12:00', client_id: cid }); const c1 = r.j.id;
  ok((await a('DELETE', '/api/scheduled/' + c1)).s === 200 && db.prepare('SELECT status FROM scheduled_sends WHERE id=?').get(c1).status === 'cancelled', 'cancelled');
  db.prepare("UPDATE scheduled_sends SET run_at=datetime('now','-1 minute') WHERE id=?").run(c1); await SS.runDue(); ok(mails.length === 2, 'cancelled item is not sent');
  ok((await a('PUT', '/api/scheduled/' + c1, { email: true, message: 'x', date: fut.date, time: '12:00', client_id: cid })).s === 409, 'only a waiting item can be changed');
  ok((await a('DELETE', '/api/scheduled/' + c1)).s === 200 && !db.prepare('SELECT 1 FROM scheduled_sends WHERE id=?').get(c1), 'cancelled item can be removed');
  // WhatsApp without the API: ready with a link at the time
  r = await a('POST', '/api/scheduled', { kind: 'message', whatsapp: true, message: 'Please call the office', date: fut.date, time: '13:00', client_id: cid, wa_to: '98300 99999' }); const w1 = r.j.id;
  db.prepare("UPDATE scheduled_sends SET run_at=datetime('now','-1 minute') WHERE id=?").run(w1); await SS.runDue();
  const w = db.prepare('SELECT * FROM scheduled_sends WHERE id=?').get(w1); ok(w.status === 'ready' && /^https:\/\/wa\.me\/919830099999\?text=/.test(w.wa_link) && was.length === 0, 'WhatsApp without API waits as Ready with a link');
  // send now, and a failing mailbox is reported
  r = await a('POST', '/api/scheduled', { kind: 'message', email: true, message: 'Now please', date: fut.date, time: '14:00', client_id: cid }); const n1 = r.j.id;
  r = await a('POST', `/api/scheduled/${n1}/send-now`); ok(r.s === 200 && r.j.status === 'sent' && mails.length === 3, 'send now');
  ok((await a('POST', `/api/scheduled/${n1}/send-now`)).s === 409, 'send now only once');
  AI.setS(t, 'mail_smtp_host', ''); r = await a('POST', '/api/scheduled', { kind: 'message', email: true, message: 'Fails', date: fut.date, time: '15:00', client_id: cid }); const f1 = r.j.id;
  r = await a('POST', `/api/scheduled/${f1}/send-now`); ok(r.j.status === 'failed' && /not set up|not active/.test(r.j.result), 'failure is shown');
  // another firm cannot see or touch it
  const o = client(); { const t2 = db.prepare("INSERT INTO tenants(name,slug,kind) VALUES ('Other','other','firm')").run().lastInsertRowid; db.prepare("INSERT INTO scheduled_sends(tenant_id,kind,email,message,run_at) VALUES (?,?,?,?,datetime('now','+1 day'))").run(t2, 'message', 1, 'x'); }
  ok(db.prepare("SELECT COUNT(*) n FROM scheduled_sends WHERE tenant_id=?").get(t).n >= 5, 'own rows present');
  r = await a('GET', '/api/scheduled'); ok(!r.j.rows.some((x) => x.message === 'x'), 'other firm items hidden');
  console.log(`sched: ${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('ERR', e); process.exit(1); });
