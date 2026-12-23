'use strict';
// Scheduled sending: choose a date and time (India time) and the portal sends the e-mail and/or WhatsApp message then.
// Two kinds: an invoice (the same message as "Send invoice") or a free message to a client or to anyone.
// WhatsApp: with the WhatsApp Business API connected it goes out by itself; without it the portal cannot press Send for you,
// so at the due time the message is marked "Ready" and the list shows an "Open WhatsApp" button.
const L = require('../lib');
const WA = require('./whatsapp');
const { db, audit } = L;
db.exec(`CREATE TABLE IF NOT EXISTS scheduled_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, kind TEXT NOT NULL, invoice_id INTEGER, client_id INTEGER,
  email INTEGER DEFAULT 0, whatsapp INTEGER DEFAULT 0, to_email TEXT, to_phone TEXT, subject TEXT, message TEXT,
  run_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', result TEXT, wa_link TEXT,
  created_by INTEGER, created_at TEXT DEFAULT (datetime('now')), done_at TEXT)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_sched_due ON scheduled_sends(status, run_at)');
const T = (req) => req.user.tenant_id;
const IST = 5.5 * 3600000;
const nowUtc = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
// date 'YYYY-MM-DD' + time 'HH:MM' in India time -> UTC 'YYYY-MM-DD HH:MM:SS'
function toUtc(date, time) {
  if (!/^\d{4}-\d\d-\d\d$/.test(String(date || '')) || !/^\d{1,2}:\d\d$/.test(String(time || ''))) return null;
  const [y, m, d] = date.split('-').map(Number), [hh, mm] = time.split(':').map(Number);
  if (hh > 23 || mm > 59) return null;
  const ms = Date.UTC(y, m - 1, d, hh, mm) - IST; if (!isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}
const toIst = (utc) => { const d = new Date(String(utc).replace(' ', 'T') + 'Z'); const i = new Date(d.getTime() + IST).toISOString(); return { date: i.slice(0, 10), time: i.slice(11, 16) }; };
const validEmails = (s) => { const l = String(s || '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean).slice(0, 5); return l.length && l.every((x) => /^[^\s@<>",;]+@[^\s@<>",;]+\.[A-Za-z]{2,}$/.test(x)) ? l.join(', ') : null; };

function row(r) { const w = toIst(r.run_at); return { ...r, run_date: w.date, run_time: w.time }; }

// perform one scheduled item; returns { status, result, wa_link }
async function perform(r) {
  const t = r.tenant_id, out = [], bad = []; let link = null;
  if (r.kind === 'invoice') {
    const IS = require('./invsend');
    const x = await IS.sendInvoice(t, r.invoice_id, { email: !!r.email, whatsapp: !!r.whatsapp, to: r.to_email || '', wa_to: r.to_phone || '', message: r.message || '' }, r.created_by, true);
    x.sent.forEach((s) => out.push(s)); x.failed.forEach((f) => bad.push(f)); if (x.wa_link) link = x.wa_link;
  } else {
    const cl = r.client_id ? db.prepare('SELECT id,name,email,phone FROM clients WHERE id=? AND tenant_id=?').get(r.client_id, t) : null;
    const firm = (db.prepare('SELECT name FROM tenants WHERE id=?').get(t) || {}).name || 'Law Office';
    if (r.email) {
      try {
        const M = require('./aimail'), to = r.to_email || (cl && cl.email) || '';
        if (!to) throw new Error('no e-mail address'); if (!M.mailReady(t)) throw new Error('e-mail sending is not set up');
        const who = cl && (!r.to_email || r.to_email.toLowerCase() === String(cl.email || '').toLowerCase()) ? cl.name : 'Sir/Madam';
        await M.sendMail(t, { to, subject: r.subject || ('Message from ' + firm), text: `Dear ${who},\n\n${r.message}\n\nRegards,\n${firm}`, reg: { remarks: 'Auto-entered from a scheduled message sent by e-mail', created_by: r.created_by } }); out.push('email');
      } catch (e) { bad.push('email: ' + e.message); }
    }
    if (r.whatsapp) {
      try {
        if (!cl) throw new Error('choose a client for WhatsApp');
        const own = !r.to_phone || WA.normPhone(r.to_phone) === WA.normPhone(cl.phone);
        const x = await WA.sendToClient(t, cl.id, { template: 'kc_general_update', vars: [own ? cl.name : 'Sir/Madam', r.message, firm], to_phone: r.to_phone || undefined }, r.created_by);
        if (x.link) link = x.link; else out.push('whatsapp');
      } catch (e) { bad.push('whatsapp: ' + e.message); }
    }
  }
  const status = bad.length && !out.length && !link ? 'failed' : link && !bad.length ? (out.length ? 'sent' : 'ready') : bad.length ? 'failed' : 'sent';
  return { status, result: (out.length ? 'Sent by ' + out.join(' and ') + '. ' : '') + (link ? 'WhatsApp message is ready to open. ' : '') + bad.join(' · '), wa_link: link };
}
async function runOne(id) {
  if (db.prepare("UPDATE scheduled_sends SET status='running' WHERE id=? AND status IN ('pending')").run(id).changes !== 1) return null;   // claim first: never send twice
  const r = db.prepare('SELECT * FROM scheduled_sends WHERE id=?').get(id); let o;
  try { o = await perform(r); } catch (e) { o = { status: 'failed', result: String(e.message || e).slice(0, 250), wa_link: null }; }
  db.prepare("UPDATE scheduled_sends SET status=?, result=?, wa_link=?, done_at=datetime('now') WHERE id=?").run(o.status, String(o.result || '').trim().slice(0, 400), o.wa_link, id);
  audit(r.tenant_id, r.created_by || null, 'scheduled_send', 'scheduled', id, o.status, '');
  return o;
}
async function runDue() { let n = 0; for (const r of db.prepare("SELECT id FROM scheduled_sends WHERE status='pending' AND run_at<=? ORDER BY run_at LIMIT 50").all(nowUtc())) { try { if (await runOne(r.id)) n++; } catch (e) { console.error('schedsend', e.message); } } return n; }
let timer; function startWorker() {
  // a send that was 'running' when the server stopped is not repeated (it may have gone out); mark it so the person can check
  db.prepare("UPDATE scheduled_sends SET status='failed', result='The server restarted while sending. Please check before sending again.', done_at=datetime('now') WHERE status='running'").run();
  timer = setInterval(() => runDue().catch((e) => console.error('schedsend', e.message)), 30 * 1000); if (timer.unref) timer.unref(); setTimeout(() => runDue().catch(() => {}), 15000).unref();
}

function build(req, b) {
  const t = T(req), at = toUtc(b.date, b.time); if (!at) return { err: 'Choose the date and the time.' };
  if (at < new Date(Date.now() + 30000).toISOString().slice(0, 19).replace('T', ' ')) return { err: 'Choose a date and time that is still to come.' };
  if (at > new Date(Date.now() + 366 * 864e5).toISOString().slice(0, 19).replace('T', ' ')) return { err: 'Choose a date within the next year.' };
  const email = b.email ? 1 : 0, wa = b.whatsapp ? 1 : 0; if (!email && !wa) return { err: 'Choose e-mail or WhatsApp.' };
  let to_email = '', to_phone = '';
  if (email && String(b.to || '').trim()) { to_email = validEmails(b.to); if (!to_email) return { err: 'Check the e-mail address. It does not look right.' }; }
  if (wa && String(b.wa_to || '').trim()) { to_phone = WA.normPhone(b.wa_to); if (!to_phone) return { err: 'Check the WhatsApp number. It does not look right.' }; }
  const message = L.str(b.message, 1500);
  if (b.kind === 'invoice') {
    const inv = db.prepare('SELECT id,status,client_id FROM invoices WHERE id=? AND tenant_id=?').get(L.int(b.invoice_id), t);
    if (!inv) return { err: 'Invoice not found.', code: 404 }; if (inv.status === 'cancelled') return { err: 'A cancelled invoice cannot be sent.', code: 409 };
    const cl = db.prepare('SELECT email,phone FROM clients WHERE id=?').get(inv.client_id);
    if (email && !to_email && !(cl && cl.email)) return { err: 'This client has no e-mail address. Type an address to send to.' };
    if (wa && !to_phone && !(cl && WA.normPhone(cl.phone))) return { err: 'This client has no valid mobile number. Type a number to send to.' };
    return { v: [t, 'invoice', inv.id, inv.client_id, email, wa, to_email, to_phone, '', message, at, req.user.id] };
  }
  if (!message) return { err: 'Write the message.' };
  const cid = L.int(b.client_id) || null, cl = cid ? db.prepare('SELECT id,email,phone FROM clients WHERE id=? AND tenant_id=?').get(cid, t) : null;
  if (cid && !cl) return { err: 'Client not found.', code: 404 };
  if (wa && !cl) return { err: 'Choose a client. WhatsApp messages are sent through a client record.' };
  if (email && !to_email && !(cl && cl.email)) return { err: 'Type the e-mail address to send to.' };
  if (wa && !to_phone && !(cl && WA.normPhone(cl.phone))) return { err: 'Type the mobile number to send to.' };
  return { v: [t, 'message', null, cid, email, wa, to_email, to_phone, L.str(b.subject, 200), message, at, req.user.id] };
}
const INS = 'INSERT INTO scheduled_sends(tenant_id,kind,invoice_id,client_id,email,whatsapp,to_email,to_phone,subject,message,run_at,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)';

module.exports = (app) => {
  const OFF = L.office;
  app.get('/api/scheduled', OFF, (req, res) => {
    const st = String(req.query.status || ''), t = T(req);
    const rows = db.prepare(`SELECT s.*, c.name client_name, i.inv_no FROM scheduled_sends s LEFT JOIN clients c ON c.id=s.client_id LEFT JOIN invoices i ON i.id=s.invoice_id
      WHERE s.tenant_id=? ${st === 'pending' ? "AND s.status='pending'" : st === 'done' ? "AND s.status<>'pending'" : ''} ORDER BY CASE WHEN s.status='pending' THEN 0 ELSE 1 END, CASE WHEN s.status='pending' THEN s.run_at END ASC, s.run_at DESC LIMIT 300`).all(t);
    res.json({ rows: rows.map(row), wa_api: WA.configured(t), mail_ready: require('./aimail').mailReady(t) });
  });
  app.post('/api/scheduled', OFF, (req, res) => {
    const b = req.body || {}; if (b.kind === 'invoice' && !['admin', 'advocate', 'accounts'].includes(req.user.role)) return res.status(403).json({ error: 'Not allowed.' });
    const x = build(req, b); if (x.err) return res.status(x.code || 400).json({ error: x.err });
    const id = db.prepare(INS).run(...x.v).lastInsertRowid; audit(T(req), req.user.id, 'scheduled_create', 'scheduled', id, b.kind, L.ip(req));
    res.json({ ok: true, id, row: row(db.prepare('SELECT * FROM scheduled_sends WHERE id=?').get(id)) });
  });
  const mine = (req, res) => { const r = db.prepare('SELECT * FROM scheduled_sends WHERE id=? AND tenant_id=?').get(L.int(req.params.id), T(req)); if (!r) { res.status(404).json({ error: 'Not found.' }); return null; } return r; };
  app.put('/api/scheduled/:id', OFF, (req, res) => {
    const r = mine(req, res); if (!r) return; if (r.status !== 'pending') return res.status(409).json({ error: 'Only a waiting message can be changed.' });
    const b = { ...req.body, kind: r.kind, invoice_id: r.invoice_id }, x = build(req, b); if (x.err) return res.status(x.code || 400).json({ error: x.err });
    const v = x.v; db.prepare('UPDATE scheduled_sends SET client_id=?, email=?, whatsapp=?, to_email=?, to_phone=?, subject=?, message=?, run_at=? WHERE id=? AND status=\'pending\'').run(v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], r.id);
    res.json({ ok: true });
  });
  app.delete('/api/scheduled/:id', OFF, (req, res) => {
    const r = mine(req, res); if (!r) return;
    if (r.status === 'pending') { db.prepare("UPDATE scheduled_sends SET status='cancelled', done_at=datetime('now') WHERE id=? AND status='pending'").run(r.id); audit(T(req), req.user.id, 'scheduled_cancel', 'scheduled', r.id, '', L.ip(req)); }
    else if (['sent', 'failed', 'cancelled', 'ready'].includes(r.status)) db.prepare('DELETE FROM scheduled_sends WHERE id=?').run(r.id);
    res.json({ ok: true });
  });
  app.post('/api/scheduled/:id/send-now', OFF, async (req, res) => {
    const r = mine(req, res); if (!r) return; if (r.status !== 'pending') return res.status(409).json({ error: 'This message is no longer waiting.' });
    const o = await runOne(r.id); res.json({ ok: true, status: o && o.status, result: o && o.result, wa_link: o && o.wa_link });
  });
};
Object.assign(module.exports, { startWorker, runDue, runOne, toUtc, toIst });
