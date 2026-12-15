'use strict';
// Supreme Court / Calcutta High Court judgment intake (owner 14.12.2026).
//   POST /api/fetchdesk/up/scpdf?t=<day token>&court=SC&date=YYYY-MM-DD&case_no=..&parties=..&bench=..&cite=..&cite=..
//   body = the court's judgment PDF. Text is read on the server (pdftotext), sent to the engine as clear text; the PDF is spooled to /data/pdfspool and moved to Drive by the VPS.
//   The day token is HMAC(ingest token, "scintake|YYYY-MM-DD") for the current IST day; it works for this route only.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const PUB = /legal\s*eagle|capital\s*law\s*infotech|manupatra|scc\s*online|indian\s*kanoon|lexis|westlaw|casemine/i;
const OK_COURT = new Set(['SC', 'CALHC']);
const secret = () => process.env.KC_INGEST_TOKEN || process.env.KC_ENGINE_TOKEN || process.env.KC_API_KEY || '';
const istDay = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const dayToken = () => crypto.createHmac('sha256', secret()).update('scintake|' + istDay()).digest('hex').slice(0, 24);
const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { maxBuffer: 80 * 1024 * 1024, timeout: 180000 }, (e, out) => resolve(e ? null : String(out))));
async function ingest(op) {
  const url = String(process.env.KC_ENGINE_URL || 'http://vlengine:3210').replace(/\/+$/, '') + '/v2/ingest';
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': secret() }, body: JSON.stringify(op), signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error('engine ' + r.status + ' ' + (j.error || '')); return j;
}
const cors = (res) => res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Cross-Origin-Resource-Policy': 'cross-origin' });

module.exports = (app) => {
  app.options('/api/fetchdesk/up/scpdf', (req, res) => { cors(res); res.status(204).end(); });
  app.post('/api/fetchdesk/up/scpdf', async (req, res) => {
    cors(res);
    try {
      const t = String(req.query.t || ''), want = dayToken();
      if (!secret() || t.length !== want.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(want))) return res.status(403).json({ error: 'Token not valid for today.' });
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buf.slice(0, 5).toString() !== '%PDF-') return res.status(400).json({ error: 'Body is not a PDF.' });
      const court = String(req.query.court || '').toUpperCase();
      if (!OK_COURT.has(court)) return res.status(400).json({ error: 'Only the Supreme Court (SC) and Calcutta High Court (CALHC) are taken for now.' });
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : '';
      const key = String(req.query.key || '').slice(0, 120);
      if (!date || !key) return res.status(400).json({ error: 'date (YYYY-MM-DD) and key are required.' });
      const file = path.join(os.tmpdir(), 'sci-' + crypto.randomBytes(6).toString('hex') + '.pdf');
      let text = '';
      try { const sd = path.join('/data/pdfspool', court, date.slice(0, 7)); fs.mkdirSync(sd, { recursive: true }); fs.writeFileSync(path.join(sd, key.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100) + '.pdf'), buf); } catch (e) { /* keeping the PDF must never block the intake */ }
      try { fs.writeFileSync(file, buf); text = (await run('pdftotext', ['-layout', file, '-'])) || ''; } finally { try { fs.rmSync(file, { force: true }); } catch (e) { /* */ } }
      text = text.replace(/\f/g, '\n').split('\n').filter((l) => !PUB.test(l)).join('\n').trim();
      if (text.length < 1500) return res.status(422).json({ error: 'Text too short (' + text.length + '); the PDF may be scanned.', chars: text.length });
      const cites = [].concat(req.query.cite || []).map(String).filter((c) => c && !PUB.test(c));
      const op = { kind: 'upsert_doc', source: { kind: 'desk', key: 'intake:' + court + ':' + key }, noted: { court, case_no: String(req.query.case_no || '').slice(0, 200), decided_on: date, parties: String(req.query.parties || '').slice(0, 400), bench: String(req.query.bench || '').slice(0, 300), citations: cites }, text, text_source: 'desk' };
      const j = await ingest(op);
      res.json({ ok: true, chars: text.length, op: (j.op_ids || [])[0] || null });
    } catch (e) { res.status(500).json({ error: String(e.message || e).slice(0, 300) }); }
  });
  module.exports.dayToken = dayToken;
};
