'use strict';
// Hearing memos: a fee memorandum to the client for every hearing where one of the firm advocates appears
// (names read from the eCourts case data fetched every day). Drafts wait for review, then go by e-mail and WhatsApp as PDF.
const L = require('../lib');
const AI = require('../aicore');
const db = L.db;
const T = (req) => req.user.tenant_id;
const ROLES = ['admin', 'advocate', 'staff', 'accounts'];
const NL = String.fromCharCode(10);
db.exec("CREATE TABLE IF NOT EXISTS firm_advocates (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, name TEXT NOT NULL, enrolment TEXT, mobile TEXT, email TEXT, aliases TEXT, bank TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')))");
db.exec("CREATE TABLE IF NOT EXISTS matter_adv (matter_id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, pet TEXT, resp TEXT, updated_at TEXT)");
db.exec("CREATE TABLE IF NOT EXISTS memos (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, matter_id INTEGER NOT NULL, hearing_date TEXT NOT NULL, ref_no TEXT, memo_date TEXT, advocate_id INTEGER, case_text TEXT, nature TEXT, fee_paise INTEGER NOT NULL DEFAULT 0, clerkage_paise INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'draft', sent_email TEXT, sent_wa TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), sent_at TEXT, UNIQUE(matter_id, hearing_date))");
const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const dmy = (d) => (d ? String(d).slice(8, 10) + '/' + String(d).slice(5, 7) + '/' + String(d).slice(0, 4) : '');
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/ +/g, ' ').trim();
const S = (t, k, d) => AI.getS(t, k, d);

// seed the advocates of KC LEGAL once
for (const t of db.prepare("SELECT id FROM tenants WHERE name LIKE '%KC LEGAL%' OR name LIKE '%KC Legal%'").all()) {
  if (!db.prepare('SELECT 1 FROM firm_advocates WHERE tenant_id=?').get(t.id)) {
    const ins = db.prepare('INSERT INTO firm_advocates(tenant_id,name,aliases) VALUES (?,?,?)');
    ins.run(t.id, 'Raja Satyajit Banerjee', 'Raja Banerjee, R S Banerjee, Rajasatyajit Banerjee');
    ins.run(t.id, 'Krishnika Chatterjee', 'Krishnika Chatterji, K Chatterjee');
  }
}
function matchAdv(t, text) {
  const hay = ' ' + norm(text) + ' ';
  for (const a of db.prepare('SELECT * FROM firm_advocates WHERE tenant_id=? AND active=1 ORDER BY id').all(t)) {
    const names = [a.name].concat(String(a.aliases || '').split(',')).map(norm).filter((x) => x.length > 3);
    for (const n of names) {
      const tk = n.split(' ').filter((w) => w.length > 1);
      if (tk.length >= 2 && tk.every((w) => hay.indexOf(' ' + w + ' ') >= 0)) return a;
      if (tk.length === 1 && hay.indexOf(' ' + tk[0] + ' ') >= 0 && n === norm(a.name)) return a;
    }
  }
  return null;
}
function noteAdvocates(t, matterId, b) {
  const j = (v) => (Array.isArray(v) ? v.join('; ') : String(v || ''));
  db.prepare("INSERT INTO matter_adv(matter_id,tenant_id,pet,resp,updated_at) VALUES (?,?,?,?,datetime('now')) ON CONFLICT(matter_id) DO UPDATE SET pet=excluded.pet, resp=excluded.resp, updated_at=excluded.updated_at").run(matterId, t, L.str(j(b.petitioner_advocates), 1000), L.str(j(b.respondent_advocates), 1000));
}
function nextRef(t, a) {
  const pre = (db.prepare('SELECT prefix FROM tenants WHERE id=?').get(t) || {}).prefix || 'KC';
  const yr = today().slice(0, 4), n = db.prepare("SELECT COUNT(*) n FROM memos WHERE tenant_id=? AND memo_date LIKE ?").get(t, yr + '%').n + 1;
  return pre + '/MEMO/' + yr + '/' + String(n).padStart(3, '0');
}
function caseText(m, h) {
  return 'IN THE MATTER OF :-' + NL + (m.forum ? 'BEFORE ' + m.forum.toUpperCase() + NL : '') + (m.case_no ? m.case_no + NL : '') + (m.title || '') + NL + '(hearing on ' + dmy(h.hearing_date) + (h.purpose ? ' for ' + h.purpose : '') + ')';
}
function make(t, m, h, adv) {
  const fee = Number(S(t, 'memo_fee_paise', '250000')), cl = Number(S(t, 'memo_clerkage_paise', '25000'));
  try {
    return db.prepare('INSERT INTO memos(tenant_id,matter_id,hearing_date,ref_no,memo_date,advocate_id,case_text,nature,fee_paise,clerkage_paise) VALUES (?,?,?,?,?,?,?,?,?,?)').run(t, m.id, h.hearing_date, nextRef(t, adv), today(), adv.id, caseText(m, h), '1) Appearance on ' + dmy(h.hearing_date) + NL + '2) Clerkage', fee, cl).lastInsertRowid;
  } catch (e) { return null; }
}
function generate(t) {
  let made = 0;
  const rows = db.prepare('SELECT m.*, a.pet, a.resp FROM matter_adv a JOIN matters m ON m.id=a.matter_id WHERE a.tenant_id=? AND m.deleted_at IS NULL').all(t);
  const lo = new Date(Date.now() + 19800000 - 30 * 86400000).toISOString().slice(0, 10), hi = today();
  for (const m of rows) {
    const adv = matchAdv(t, (m.pet || '') + ' ; ' + (m.resp || ''));
    if (!adv) continue;
    for (const h of db.prepare('SELECT * FROM hearings WHERE matter_id=? AND hearing_date>=? AND hearing_date<=? ORDER BY hearing_date').all(m.id, lo, hi)) {
      if (db.prepare('SELECT 1 FROM memos WHERE matter_id=? AND hearing_date=?').get(m.id, h.hearing_date)) continue;
      if (make(t, m, h, adv)) made++;
    }
  }
  return made;
}
const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function words(n) {
  if (n === 0) return 'Zero';
  const two = (x) => (x < 20 ? ones[x] : tens[Math.floor(x / 10)] + (x % 10 ? ' ' + ones[x % 10] : ''));
  const three = (x) => (x >= 100 ? ones[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' + two(x % 100) : '') : two(x));
  const parts = [];
  const cr = Math.floor(n / 10000000), lk = Math.floor(n / 100000) % 100, th = Math.floor(n / 1000) % 100, rest = n % 1000;
  if (cr) parts.push(three(cr) + ' Crore'); if (lk) parts.push(two(lk) + ' Lakh'); if (th) parts.push(two(th) + ' Thousand'); if (rest) parts.push(three(rest));
  return parts.join(' ');
}
const inr = (p) => (p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
function load(t, id) {
  const r = db.prepare('SELECT * FROM memos WHERE id=? AND tenant_id=?').get(id, t);
  if (!r) return null;
  r.matter = db.prepare('SELECT * FROM matters WHERE id=?').get(r.matter_id) || {};
  r.client = db.prepare('SELECT * FROM clients WHERE id=?').get(r.matter.client_id) || {};
  r.adv = db.prepare('SELECT * FROM firm_advocates WHERE id=?').get(r.advocate_id) || { name: 'Advocate' };
  return r;
}
async function pdf(t, r) {
  const X = require('../exportdoc');
  const total = r.fee_paise + r.clerkage_paise;
  const lines = String(r.nature || '').split(NL);
  const rows = [[dmy(r.hearing_date), r.case_text.split(NL).join(' '), lines[0] || '', inr(r.fee_paise) + '/-']];
  if (lines[1]) rows.push(['', '', lines[1], inr(r.clerkage_paise) + '/-']);
  for (let i = 2; i < lines.length; i++) rows.push(['', '', lines[i], '']);
  const spec = {
    firm: r.adv.name + ' (Advocate)', title: 'MEMORANDUM', subtitle: 'Ref/Bill no: ' + r.ref_no + '   Date: ' + dmy(r.memo_date),
    sections: [
      { heading: 'From', text: r.adv.name + ' (Advocate)' + (r.adv.mobile ? NL + 'Mobile no: ' + r.adv.mobile : '') + (r.adv.email ? NL + 'Email id: ' + r.adv.email : '') },
      { cols: [{ h: 'Date of delivery of brief', w: 1 }, { h: 'Name of case', w: 4 }, { h: 'Nature of brief', w: 2 }, { h: 'Amount of fees (Rs.)', w: 1 }], rows: rows },
      { text: 'Total (Rupees ' + words(Math.round(total / 100)) + ' only)   Rs. ' + inr(total) + '/-' },
      { heading: 'Kindly pay to', text: r.adv.bank || S(t, 'memo_bank', '') || r.adv.name },
      { heading: 'To', text: (r.client.name || '') + (r.client.address ? NL + r.client.address : '') }
    ]
  };
  return X.build(spec, 'pdf');
}
const fname = (r) => 'Memo-' + String(r.ref_no).replace(/[^A-Za-z0-9]/g, '-') + '.pdf';

module.exports = function (app) {
  const NEED = L.need.apply(null, ROLES);
  app.get('/api/firm-advocates', NEED, (req, res) => res.json(db.prepare('SELECT * FROM firm_advocates WHERE tenant_id=? ORDER BY id').all(T(req))));
  const advBody = (b) => [L.str(b.name, 120).trim(), L.str(b.enrolment, 60), L.str(b.mobile, 30), L.str(b.email, 200), L.str(b.aliases, 400), L.str(b.bank, 600), b.active === 0 || b.active === false ? 0 : 1];
  app.post('/api/firm-advocates', L.need('admin'), (req, res) => {
    const v = advBody(req.body);
    if (!L.must(res, v[0].length >= 3, 'Enter the advocate name.')) return;
    db.prepare('INSERT INTO firm_advocates(tenant_id,name,enrolment,mobile,email,aliases,bank,active) VALUES (?,?,?,?,?,?,?,?)').run(T(req), ...v);
    res.json({ ok: true });
  });
  app.post('/api/firm-advocates/:id', L.need('admin'), (req, res) => {
    const v = advBody(req.body);
    if (!L.must(res, v[0].length >= 3, 'Enter the advocate name.')) return;
    db.prepare('UPDATE firm_advocates SET name=?,enrolment=?,mobile=?,email=?,aliases=?,bank=?,active=? WHERE id=? AND tenant_id=?').run(...v, L.int(req.params.id), T(req));
    res.json({ ok: true });
  });
  app.post('/api/firm-advocates/:id/delete', L.need('admin'), (req, res) => { db.prepare('DELETE FROM firm_advocates WHERE id=? AND tenant_id=?').run(L.int(req.params.id), T(req)); res.json({ ok: true }); });

  app.get('/api/memos', NEED, (req, res) => {
    const st = L.str(req.query.status, 20);
    const rows = db.prepare("SELECT k.*, m.title, m.forum, m.case_no, c.name client, c.email client_email, c.phone client_phone, a.name advocate FROM memos k LEFT JOIN matters m ON m.id=k.matter_id LEFT JOIN clients c ON c.id=m.client_id LEFT JOIN firm_advocates a ON a.id=k.advocate_id WHERE k.tenant_id=? " + (st ? 'AND k.status=? ' : '') + 'ORDER BY k.hearing_date DESC, k.id DESC LIMIT 300').all(...(st ? [T(req), st] : [T(req)]));
    res.json({ rows: rows, settings: { fee: Number(S(T(req), 'memo_fee_paise', '250000')) / 100, clerkage: Number(S(T(req), 'memo_clerkage_paise', '25000')) / 100, bank: S(T(req), 'memo_bank', '') } });
  });
  app.put('/api/memos/settings', L.need('admin', 'accounts'), (req, res) => {
    AI.setS(T(req), 'memo_fee_paise', String(Math.round(Number(req.body.fee) * 100) || 0));
    AI.setS(T(req), 'memo_clerkage_paise', String(Math.round(Number(req.body.clerkage) * 100) || 0));
    AI.setS(T(req), 'memo_bank', L.str(req.body.bank, 600));
    res.json({ ok: true });
  });
  app.post('/api/memos/generate', NEED, (req, res) => res.json({ made: generate(T(req)) }));
  app.post('/api/memos', NEED, (req, res) => {
    const t = T(req), m = db.prepare('SELECT * FROM matters WHERE id=? AND tenant_id=?').get(L.int(req.body.matter_id), t);
    if (!L.must(res, m && L.isDate(req.body.hearing_date), 'Choose the case and the hearing date.')) return;
    const adv = db.prepare('SELECT * FROM firm_advocates WHERE tenant_id=? AND active=1 ORDER BY id').get(t);
    if (!L.must(res, adv, 'Add the firm advocates first (Settings, Firm advocates).')) return;
    const id = make(t, m, { hearing_date: req.body.hearing_date, purpose: L.str(req.body.purpose, 100) }, adv);
    if (!L.must(res, id, 'A memo for that hearing already exists.')) return;
    res.json({ ok: true, id: id });
  });
  app.post('/api/memos/:id', NEED, (req, res) => {
    const r = load(T(req), L.int(req.params.id));
    if (!r) return res.status(404).json({ error: 'Not found.' });
    const b = req.body;
    db.prepare("UPDATE memos SET fee_paise=?, clerkage_paise=?, nature=?, case_text=?, advocate_id=?, status=CASE WHEN status='sent' THEN 'sent' ELSE 'draft' END WHERE id=?").run(Math.round(Number(b.fee) * 100) || 0, Math.round(Number(b.clerkage) * 100) || 0, L.str(b.nature, 600) || r.nature, L.str(b.case_text, 800) || r.case_text, L.int(b.advocate_id) || r.advocate_id, r.id);
    res.json({ ok: true });
  });
  app.post('/api/memos/:id/approve', NEED, (req, res) => { db.prepare("UPDATE memos SET status='approved' WHERE id=? AND tenant_id=? AND status='draft'").run(L.int(req.params.id), T(req)); res.json({ ok: true }); });
  app.post('/api/memos/:id/delete', NEED, (req, res) => { db.prepare('DELETE FROM memos WHERE id=? AND tenant_id=?').run(L.int(req.params.id), T(req)); res.json({ ok: true }); });
  app.get('/api/memos/:id/pdf', NEED, async (req, res) => {
    const r = load(T(req), L.int(req.params.id));
    if (!r) return res.status(404).json({ error: 'Not found.' });
    const buf = await pdf(T(req), r);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="' + fname(r) + '"', 'Cache-Control': 'private, no-store' }).send(buf);
  });
  app.post('/api/memos/:id/send', NEED, async (req, res) => {
    const t = T(req), r = load(t, L.int(req.params.id));
    if (!r) return res.status(404).json({ error: 'Not found.' });
    if (!L.must(res, r.status !== 'draft', 'Approve the memo first.')) return;
    const out = { sent: [], failed: [] }, buf = await pdf(t, r);
    const sub = 'Memorandum ' + r.ref_no + ' - ' + (r.matter.title || 'hearing on ' + dmy(r.hearing_date));
    const body = 'Dear ' + (r.client.name || 'Sir/Madam') + ',' + NL + NL + 'Please find attached the memorandum for our appearance on ' + dmy(r.hearing_date) + ' in ' + (r.matter.title || 'your case') + '.' + NL + NL + 'Total: Rs. ' + inr(r.fee_paise + r.clerkage_paise) + '/-' + NL + NL + r.adv.name + ', Advocate';
    if (req.body.email) {
      try {
        const M = require('./aimail'), to = L.str(req.body.to || r.client.email, 300);
        if (!to) throw new Error('This client has no e-mail address.');
        if (!M.mailReady(t)) throw new Error('E-mail sending is not set up for your firm.');
        const sm = await M.sendMail(t, { category: 'accounts', source: 'fee memorandum', to: to, subject: sub, text: body, attachments: [{ filename: fname(r), content: buf }], reg: { remarks: 'Auto-entered from a memorandum sent by e-mail', created_by: req.user.id } });
        db.prepare("UPDATE memos SET sent_email=datetime('now') WHERE id=?").run(r.id); out.sent.push('email'); if (sm && sm.ref) out.ref = sm.ref;
      } catch (e) { out.failed.push('email: ' + e.message); }
    }
    if (req.body.whatsapp) {
      try {
        await require('./whatsapp').sendDocument(t, r.matter.client_id, buf, fname(r), 'Memorandum ' + r.ref_no + ' for hearing on ' + dmy(r.hearing_date), req.user.id);
        db.prepare("UPDATE memos SET sent_wa=datetime('now') WHERE id=?").run(r.id); out.sent.push('whatsapp');
      } catch (e) { out.failed.push('whatsapp: ' + e.message); }
    }
    if (out.sent.length) db.prepare("UPDATE memos SET status='sent', sent_at=datetime('now') WHERE id=?").run(r.id);
    res.json(out);
  });
  // new drafts every few hours, after the eCourts fetch
  const tick = () => { try { for (const t of db.prepare('SELECT id FROM tenants').all()) generate(t.id); } catch (e) { /* next time */ } };
  setTimeout(tick, 5 * 60000).unref(); setInterval(tick, 3 * 3600000).unref();
};
module.exports.noteAdvocates = noteAdvocates;
