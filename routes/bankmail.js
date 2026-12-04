'use strict';
// Bank mailbox: the firm gives the mailbox that receives its bank e-mails (e.g. ICICI statements and debit/credit alerts).
// The portal logs in by IMAP, reads new bank mails and puts the entries into Bank reconciliation. Works for every firm.
const fs = require('fs'), path = require('path'), cp = require('child_process');
const L = require('../lib');
const AI = require('../aicore');
const BS = require('./bankstmt');
const { db, audit } = L;
const ACC = L.need('admin', 'accounts');

db.exec(`CREATE TABLE IF NOT EXISTS bank_mail_seen (tenant_id INTEGER NOT NULL, msg_id TEXT NOT NULL, kind TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (tenant_id, msg_id));`);

const tmpDir = () => { const d = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'bank-tmp'); fs.mkdirSync(d, { recursive: true }); return d; };
let imapFactory = (c) => { const { ImapFlow } = require('imapflow'); const cl = new ImapFlow({ host: c.host, port: c.port, secure: c.port === 993, auth: { user: c.user, pass: c.pass }, logger: false }); cl.on('error', () => {}); return cl; };
const parse = (src) => require('mailparser').simpleParser(src);
const S = (tid, k, d = '') => AI.getS(tid, 'bm_' + k, d);
const hostFor = (email) => { const d = String(email).split('@')[1] || ''; return /gmail|googlemail/i.test(d) ? 'imap.gmail.com' : /outlook|hotmail|live/i.test(d) ? 'outlook.office365.com' : /yahoo/i.test(d) ? 'imap.mail.yahoo.com' : 'imap.' + d; };
const conf = (tid) => ({ host: S(tid, 'host') || hostFor(S(tid, 'email')), port: 993, user: S(tid, 'email'), pass: AI.secret(tid, 'bm_pass') });
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const iso = (s) => {
  s = String(s || '').trim(); let m;
  if ((m = s.match(/^(\d{1,2})[-\/ ]([A-Za-z]{3})[a-z]*[-\/ ,]*(\d{2,4})$/))) { const mo = MONTHS[m[2].toLowerCase()]; let y = +m[3]; if (y < 100) y += 2000; if (mo) return `${y}-${String(mo).padStart(2, '0')}-${String(+m[1]).padStart(2, '0')}`; }
  if ((m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})$/))) { let y = +m[3]; if (y < 100) y += 2000; return `${y}-${String(+m[2]).padStart(2, '0')}-${String(+m[1]).padStart(2, '0')}`; }
  return null;
};
const paise = (s) => Math.round(parseFloat(String(s).replace(/,/g, '')) * 100);

// ICICI alert e-mails, e.g. "ICICI Bank Acct XX123 debited for Rs 500.00 on 12-Nov-26; ABC credited. UPI:123456. Call 18002662 for dispute."
//  and "Dear Customer, Your ICICI Bank Account XX123 has been credited with Rs. 5,000.00 on 12-Nov-26. Info: UPI/123/Name. The Available Balance is Rs. 9,999.00."
function parseAlert(text) {
  const t = String(text || '').replace(/\s+/g, ' ');
  const m = t.match(/(?:acct|account|a\/c)\s*(?:no\.?)?\s*([X*]*\d{3,})\s+(?:has been\s+)?(debited|credited)\s+(?:for|with|by)?\s*(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)\s+on\s+([0-9A-Za-z\-\/ ]{6,12}?)(?=[.;,]| Info|\s*$)/i);
  if (!m) return null;
  const date = iso(m[4].trim()); if (!date) return null;
  const amt = paise(m[3]); if (!(amt > 0)) return null;
  let info = ''; const i1 = t.match(/Info:?\s*([^.]*?(?:\.[A-Za-z0-9@][^.]*?)*)(?:\.\s|\.$|$)/i), i2 = t.match(/[;]\s*([^.]+?)\.\s*(?:UPI:?\s*(\d+))?/);
  if (i1) info = i1[1]; else if (i2) info = i2[1] + (i2[2] ? ' UPI:' + i2[2] : '');
  const bal = t.match(/available balance (?:is|:)?\s*(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)/i);
  return { date, dr: m[2].toLowerCase() === 'debited' ? amt : 0, cr: m[2].toLowerCase() === 'credited' ? amt : 0, narration: ('ICICI alert ' + (m[1] || '') + ' ' + info).replace(/\s+/g, ' ').trim().slice(0, 300), ref: (info.match(/(\d{9,})/) || [])[1] || '', bal: bal ? paise(bal[1]) : null };
}
const decrypt = (buf, pw, tid) => new Promise((res) => {
  const a = path.join(tmpDir(), 'bm-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.pdf'), b = a + '.out';
  fs.writeFileSync(a, buf);
  const done = (v) => { for (const f of [a, b]) try { fs.unlinkSync(f); } catch (e) {} res(v); };
  cp.execFile('qpdf', ['--password=' + (pw || ''), '--decrypt', a, b], (err) => { if (err && !fs.existsSync(b)) return done(err.code === 'ENOENT' ? { err: 'qpdf missing' } : { err: 'Statement password did not open the PDF' }); done({ buf: fs.readFileSync(b) }); });
});
const isEncrypted = (buf) => /\/Encrypt\b/.test(buf.slice(Math.max(0, buf.length - 4096)).toString('latin1')) || /\/Encrypt\b/.test(buf.slice(0, 4096).toString('latin1'));
const addAlertTxn = (tid, importId, t) => {
  const dup = db.prepare("SELECT 1 FROM bank_txns WHERE tenant_id=? AND txn_date=? AND debit_paise=? AND credit_paise=? AND (COALESCE(ref,'')=? OR COALESCE(narration,'')=?)").get(tid, t.date, t.dr, t.cr, t.ref || '', t.narration);
  if (dup) return 0;
  const x = db.prepare('INSERT INTO bank_txns(tenant_id,txn_date,narration,ref,debit_paise,credit_paise,balance_paise,import_id,source) VALUES (?,?,?,?,?,?,?,?,?)').run(tid, t.date, t.narration, t.ref || '', t.dr, t.cr, t.bal, importId, 'mail');
  BS.localMatch(tid, { id: x.lastInsertRowid, narration: t.narration }); return 1;
};

const running = new Set();
async function fetchNow(tid, opts = {}) {
  if (running.has(tid)) return { busy: true };
  running.add(tid);
  const out = { mails: 0, statements: 0, alerts: 0, added: 0, errors: [] };
  const c = conf(tid); let cl;
  try {
    if (!c.user || !c.pass) throw new Error('Mailbox e-mail and password are not saved yet.');
    cl = imapFactory(c); await cl.connect();
    const lock = await cl.getMailboxLock('INBOX');
    try {
      const days = Math.min(365, Math.max(1, +S(tid, 'days', '30') || 30)), since = new Date(Date.now() - days * 864e5);
      const filter = S(tid, 'from', 'icicibank').toLowerCase().split(/[,\s]+/).filter(Boolean);
      const uids = await cl.search({ since }, { uid: true }) || [];
      const alertImp = { id: null };
      for (const uid of uids.slice(-400)) {
        const m = await cl.fetchOne(String(uid), { source: true, envelope: true }, { uid: true });
        if (!m || !m.source) continue;
        const p = await parse(m.source), from = ((p.from && p.from.text) || '').toLowerCase();
        if (filter.length && !filter.some((f) => from.includes(f))) continue;
        const mid = String(p.messageId || (m.envelope && m.envelope.messageId) || 'uid' + uid);
        if (db.prepare('SELECT 1 FROM bank_mail_seen WHERE tenant_id=? AND msg_id=?').get(tid, mid)) continue;
        out.mails++;
        const pdfs = (p.attachments || []).filter((a) => /pdf/i.test(a.contentType + a.filename));
        let did = false;
        for (const a of pdfs) {
          let buf = a.content;
          if (isEncrypted(buf)) { const d = await decrypt(buf, AI.secret(tid, 'bm_pdfpass'), tid); if (d.err) { out.errors.push((a.filename || 'statement.pdf') + ': ' + d.err + (d.err === 'qpdf missing' ? '' : ' — check the statement password in the settings.')); continue; } buf = d.buf; }
          if (!AI.configured(tid)) { out.errors.push((a.filename || 'statement.pdf') + ': AI is not active for the firm, so a PDF cannot be read.'); continue; }
          const r = db.prepare('INSERT INTO bank_imports(tenant_id,filename,source) VALUES (?,?,?)').run(tid, L.str('Mail: ' + (a.filename || 'statement.pdf'), 120), 'mail');
          fs.writeFileSync(path.join(tmpDir(), r.lastInsertRowid + '.pdf'), buf); BS.processImport(r.lastInsertRowid);
          out.statements++; did = true;
        }
        if (!pdfs.length) {
          const a = parseAlert(p.text || String(p.html || '').replace(/<[^>]+>/g, ' '));
          if (a) {
            if (!alertImp.id) alertImp.id = db.prepare("INSERT INTO bank_imports(tenant_id,filename,source,status,message) VALUES (?,?,?,'done',?)").run(tid, 'Mail alerts ' + new Date().toISOString().slice(0, 10), 'mail', null).lastInsertRowid;
            const n = db.transaction(() => addAlertTxn(tid, alertImp.id, a))(); out.alerts++; out.added += n;
            db.prepare('UPDATE bank_imports SET added=added+? WHERE id=?').run(n, alertImp.id); did = true;
          }
        }
        if (did || !pdfs.length) db.prepare('INSERT OR IGNORE INTO bank_mail_seen(tenant_id,msg_id,kind) VALUES (?,?,?)').run(tid, mid, did ? (pdfs.length ? 'statement' : 'alert') : 'ignored');
      }
    } finally { lock.release(); }
    await cl.logout();
    AI.setS(tid, 'bm_last_run', new Date().toISOString()); AI.setS(tid, 'bm_last_msg', `${out.mails} new mail(s): ${out.statements} statement(s), ${out.alerts} alert(s)${out.errors.length ? '; ' + out.errors.length + ' problem(s)' : ''}`);
  } catch (e) {
    const msg = /AUTHENTICATIONFAILED|Invalid credentials|authenticat/i.test(String(e.message) + String(e.response || '')) ? 'Login failed — for Gmail use an App Password (Google account → Security → 2-Step Verification → App passwords), not the normal password.' : String(e.message).slice(0, 160);
    out.errors.push(msg); AI.setS(tid, 'bm_last_run', new Date().toISOString()); AI.setS(tid, 'bm_last_msg', msg);
    try { if (cl) await cl.logout(); } catch (x) {}
  } finally { running.delete(tid); }
  return out;
}

module.exports = (app) => {
  const T = (req) => req.user.tenant_id;
  app.get('/api/bank/mailbox', ACC, (req, res) => { const t = T(req); res.json({ email: S(t, 'email'), host: S(t, 'host'), enabled: S(t, 'enabled', '0') === '1', has_password: !!AI.secret(t, 'bm_pass'), has_pdf_password: !!AI.secret(t, 'bm_pdfpass'), from: S(t, 'from', 'icicibank'), days: +S(t, 'days', '30') || 30, last_run: S(t, 'last_run'), last_msg: S(t, 'last_msg') }); });
  app.post('/api/bank/mailbox', ACC, (req, res) => {
    const t = T(req), b = req.body || {}, email = L.str(b.email, 120).trim().toLowerCase();
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Enter a proper e-mail address.' });
    AI.setS(t, 'bm_email', email); AI.setS(t, 'bm_host', L.str(b.host, 80).trim()); AI.setS(t, 'bm_from', L.str(b.from, 120).trim() || 'icicibank');
    AI.setS(t, 'bm_days', String(Math.min(365, Math.max(1, +b.days || 30)))); AI.setS(t, 'bm_enabled', b.enabled ? '1' : '0');
    if (typeof b.password === 'string' && b.password.trim()) AI.setSecret(t, 'bm_pass', b.password.replace(/\s+/g, ''));
    if (typeof b.pdf_password === 'string' && b.pdf_password.trim()) AI.setSecret(t, 'bm_pdfpass', b.pdf_password.trim());
    if (b.clear_password) AI.setSecret(t, 'bm_pass', '');
    audit(t, req.user.id, 'bank_mailbox_save', 'bank', 0, email, L.ip(req)); res.json({ ok: true });
  });
  app.post('/api/bank/mailbox/test', ACC, async (req, res) => {
    const c = conf(T(req)); if (!c.user || !c.pass) return res.status(400).json({ error: 'Save the e-mail address and password first.' });
    try { const cl = imapFactory(c); await cl.connect(); await cl.logout(); res.json({ ok: true }); }
    catch (e) { res.status(400).json({ error: /authenticat|credential/i.test(String(e.message) + String(e.response || '')) ? 'Login failed — for Gmail use an App Password, not the normal password.' : 'Could not connect: ' + String(e.message).slice(0, 120) }); }
  });
  app.post('/api/bank/mailbox/fetch', ACC, async (req, res) => { const r = await fetchNow(T(req)); res.json(r); });
};
const startWorker = () => {
  const tick = async () => { try { for (const r of db.prepare("SELECT tenant_id FROM firm_settings WHERE key='bm_enabled' AND value='1'").all()) await fetchNow(r.tenant_id); } catch (e) {} };
  setTimeout(tick, 90e3); setInterval(tick, 30 * 60e3).unref();
};
Object.assign(module.exports, { fetchNow, parseAlert, startWorker, setImap: (f) => { imapFactory = f; } });
