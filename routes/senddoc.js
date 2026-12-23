'use strict';
// "Send" for every Word / PDF download in the portal: e-mail it as an attachment, or send a WhatsApp message with a private
// download link (valid 14 days). The file is produced by the same download address the person already uses, called with their
// own login, so each section's own access rules apply and nothing new is exposed. Only listed download addresses are allowed.
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const L = require('../lib'); const WA = require('./whatsapp'); const { db, audit } = L; const { DATA_DIR } = require('../db');
db.exec("CREATE TABLE IF NOT EXISTS file_shares (token TEXT PRIMARY KEY, tenant_id INTEGER NOT NULL, name TEXT, mime TEXT, path TEXT, expires_at TEXT, created_at TEXT DEFAULT (datetime('now')))");
const ALLOWED = [/^\/api\/matters\/\d+\/history\/(docx|pdf)$/, /^\/api\/matters\/\d+\/ecourt\/record\/(docx|pdf)$/, /^\/api\/letters\/\d+\/download\/(docx|pdf)$/, /^\/api\/accounts\/report\?[\w=&.\-]+$/, /^\/api\/ai\/draft[\w\/\-.?=&]*$/, /^\/api\/invoices\/\d+\/(pdf|docx)$/, /^\/api\/payments\/\d+\/receipt(\.pdf|\/pdf)?$/];
// 79r: the address is taken exactly as written. Anything that could step outside the listed download addresses is refused before the list is
// looked at: '..' or '.' steps, another host (//host, scheme:), a backslash, a space or control character, and the encoded forms of dot, slash,
// backslash, percent and null (%2e %2f %5c %25 %00). What the server will really ask for must be the same address, letter for letter.
function safePath(v) {
  if (typeof v !== 'string' || !v || v.length > 400) return null;
  if (v[0] !== '/' || v[1] === '/' || /[\\\s\x00-\x1f\x7f#@]/.test(v)) return null;
  if (/%(2e|2f|5c|25|00)/i.test(v)) return null;
  let dec; try { dec = decodeURIComponent(v); } catch (e) { return null; }
  if (dec.includes('..') || /[\\\x00-\x1f]/.test(dec) || dec.split('?')[0].split('/').includes('.')) return null;
  if (!ALLOWED.some((re) => re.test(v))) return null;
  let u; try { u = new URL('http://127.0.0.1' + v); } catch (e) { return null; }
  if (u.hostname !== '127.0.0.1' || u.username || u.password || u.pathname + u.search !== v) return null;
  return v;
}
const base = () => (process.env.PUBLIC_URL || 'http://localhost:' + (process.env.PORT || 3000)).replace(/\/$/, '');
const dir = path.join(DATA_DIR, 'shares'); fs.mkdirSync(dir, { recursive: true });
// 79r: a shared file is read or removed only when it sits directly in the shares folder under its own token name; a stored path pointing anywhere else is never touched
const inDir = (p, tok) => typeof p === 'string' && /^[0-9a-f]{36}$/.test(String(tok)) && path.resolve(p) === path.join(path.resolve(dir), String(tok));
const clean = () => { for (const r of db.prepare("SELECT token,path FROM file_shares WHERE expires_at<=datetime('now')").all()) { if (inDir(r.path, r.token)) { try { fs.unlinkSync(r.path); } catch (e) {} } db.prepare('DELETE FROM file_shares WHERE token=?').run(r.token); } };
setInterval(clean, 6 * 3600 * 1000).unref();

module.exports = (app) => {
  app.post('/api/send/doc', L.office, async (req, res) => {
    const t = req.user.tenant_id, b = req.body || {}, p = safePath(b.path), ch = b.channel, note = L.str(b.message, 800);
    if (!p) return res.status(400).json({ error: 'This item cannot be sent from here.' });
    let r; try { r = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}${p}`, { headers: { cookie: req.headers.cookie || '' }, redirect: 'manual' }); } catch (e) { return res.status(502).json({ error: 'Could not prepare the file.' }); }
    if (!r.ok) return res.status(r.status === 403 || r.status === 404 ? r.status : 500).json({ error: 'Could not prepare the file.' });
    const buf = Buffer.from(await r.arrayBuffer()), mime = r.headers.get('content-type') || 'application/octet-stream', cd = r.headers.get('content-disposition') || '';
    let name = 'Document'; const m = /filename\*=UTF-8''([^;]+)/i.exec(cd) || /filename="?([^";]+)"?/i.exec(cd); if (m) { try { name = decodeURIComponent(m[1]); } catch (e) { name = m[1]; } }
    const firm = (db.prepare('SELECT name FROM tenants WHERE id=?').get(t) || {}).name || '';
    try {
      if (ch === 'email') {
        const M = require('./aimail'), to = String(b.to || '').trim(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return res.status(400).json({ error: 'Enter a valid e-mail address.' });
        if (!M.mailReady(t)) return res.status(409).json({ error: 'E-mail sending is not set up for your firm.' });
        const sm = await M.sendMail(t, { to, subject: `${name.replace(/\.(pdf|docx)$/i, '')} — ${firm}`, text: `${note ? note + '\n\n' : ''}Please find the attached document.\n\n${firm}`, attachments: [{ filename: name, content: buf }], reg: { remarks: 'Auto-entered from a document sent by e-mail', created_by: req.user.id } });
        audit(t, req.user.id, 'doc_emailed', 'doc', 0, name.slice(0, 80) + ' to ' + to + (sm && sm.ref ? ' [' + sm.ref + ']' : ''), L.ip(req)); return res.json({ ok: true, ref: (sm && sm.ref) || undefined });
      }
      if (ch === 'whatsapp') {
        const to = WA.normPhone(b.to); if (!to) return res.status(400).json({ error: 'Enter a valid mobile number.' });
        // 23.12.2026 (owner: fix e-mail issues; his rule: the PDF itself, never a link): when WhatsApp is set up and the number is a client's, a PDF goes as a real WhatsApp document
        if (WA.configured(t) && /pdf/i.test(mime)) {
          const last10 = to.slice(-10), cl = db.prepare("SELECT id FROM clients WHERE tenant_id=? AND replace(replace(replace(replace(phone,' ',''),'-',''),'+',''),'(','') LIKE ? LIMIT 1").get(t, '%' + last10);
          if (cl) { let gone = false; try { await WA.sendDocument(t, cl.id, buf, name, (note ? note + ' - ' : '') + name.replace(/\.pdf$/i, '') + ' - ' + firm, req.user.id); gone = true; } catch (e) { /* falls back to the private link below */ } if (gone) { try { audit(t, req.user.id, 'doc_whatsapp', 'doc', 0, name.slice(0, 80) + ' to ' + to + ' (file)', L.ip(req)); } catch (e) {} return res.json({ ok: true, sent_as_file: true }); } }
        }
        const tok = crypto.randomBytes(18).toString('hex'), fp = path.join(dir, tok); fs.writeFileSync(fp, buf);
        db.prepare("INSERT INTO file_shares(token,tenant_id,name,mime,path,expires_at) VALUES (?,?,?,?,?,datetime('now','+14 days'))").run(tok, t, name, mime, fp);
        const text = `${note ? note + '\n' : ''}${name.replace(/\.(pdf|docx)$/i, '')} — ${firm}\nDownload (valid for 14 days): ${base()}/api/public/file/${tok}`;
        audit(t, req.user.id, 'doc_whatsapp', 'doc', 0, name.slice(0, 80) + ' to ' + to, L.ip(req)); return res.json({ ok: true, wa_link: `https://wa.me/${to}?text=${encodeURIComponent(text)}` });
      }
      res.status(400).json({ error: 'Choose e-mail or WhatsApp.' });
    } catch (e) { res.status(500).json({ error: String(e.message || 'Could not send.').slice(0, 200) }); }
  });
  app.get('/api/public/file/:tok', (req, res) => {
    const s = /^[0-9a-f]{36}$/.test(req.params.tok) && db.prepare("SELECT * FROM file_shares WHERE token=? AND expires_at>datetime('now')").get(req.params.tok);
    if (!s || !inDir(s.path, s.token) || !fs.existsSync(s.path)) return res.status(404).json({ error: 'This link has expired or is not valid.' });
    res.set({ 'Content-Type': s.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(s.name)}` }); res.send(fs.readFileSync(s.path));
  });
};
module.exports.safePath = safePath; module.exports.inDir = inDir;
