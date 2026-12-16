'use strict';
// OCR clean-up and paragraph numbering by the Mac's local model, chunk by chunk (owner 16.12.2026).
// The Mac pulls one chunk at a time (same token, origin and pairing as /api/hnlocal), the model answers small fixes / paragraph starts,
// lib/textfix.js checks and applies them. Finished judgments are written as files under DATA_DIR/textfix/<court>/ and a host script moves them to Drive.
//   GET  /api/textfix/next                     -> {court,id,i,total,text,need_num,system} | {empty:true}
//   POST /api/textfix/part/:court/:id          {i, fixes:[{f,r}], starts:[...]}  | {i, skip:"reason"}   (text/plain body)
//   GET  /api/textfix/status
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const AI = require('../aicore');
const TF = require('../lib/textfix');
const L = require('../lib');
const { db } = L;

db.exec(`CREATE TABLE IF NOT EXISTS textfix_queue(court TEXT NOT NULL, doc_id TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'queued',
  leased_at TEXT, added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, tries INTEGER NOT NULL DEFAULT 0, note TEXT, total INTEGER, nextchunk INTEGER NOT NULL DEFAULT 0, need_num INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(court, doc_id));
  CREATE INDEX IF NOT EXISTS textfix_q ON textfix_queue(status, priority DESC, added_at);
  CREATE TABLE IF NOT EXISTS textfix_parts(court TEXT NOT NULL, doc_id TEXT NOT NULL, i INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(court, doc_id, i));`);
try { db.exec('ALTER TABLE textfix_queue ADD COLUMN done_at TEXT'); } catch (e) { /* column already there */ }

const COURTS = { SC: '1', CALHC: '2' }; // engine court ids
const okCourt = (c) => Object.prototype.hasOwnProperty.call(COURTS, String(c));
const okId = (i) => /^[0-9]{1,12}$/.test(String(i || ''));
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const token = () => { let t = AI.getS(0, 'hnlocal_token', ''); if (!t) { t = crypto.randomBytes(18).toString('hex'); AI.setS(0, 'hnlocal_token', t); } return t; };

const SYSTEM = 'You proofread one piece of an Indian court judgment that came from a scan (OCR). Reply with JSON only: {"fixes":[{"f":"exact words as printed","r":"corrected words"}],"starts":["first 6 to 10 words of a paragraph, exactly as printed"]}. '
  + 'FIXES: only clear OCR slips inside single words or a word split by a stray space or hyphen (for example "Schoo!" to "School", "revers- c ed" to "reversed", "arc" for "are" where the sense needs it). "f" must appear exactly once in the piece. Never change a number, date, section, name, citation or legal term, never rewrite or improve style, never add words. If unsure, leave it. '
  + 'STARTS: only if asked (need_num true): the opening words of each paragraph of the Court\'s own reasoning, in order, copied exactly. Do not list the headnote, the cause title, the counsel list or the head of the order. If the piece has no paragraph start, return an empty list.';

async function engineDoc(id) {
  const base = String(process.env.KC_ENGINE_URL || process.env.ENGINE_URL || 'http://vlengine:3210').replace(/\/+$/, '');
  const r = await fetch(base + '/v1/doc/' + encodeURIComponent(id), { signal: AbortSignal.timeout(20000), headers: { accept: 'application/json', 'x-api-key': process.env.KC_ENGINE_TOKEN || process.env.ENGINE_TOKEN || process.env.KC_API_KEY || '' } });
  if (!r.ok) throw new Error('engine ' + r.status);
  const j = await r.json();
  return String((j && (j.body || (j.doc && j.doc.body))) || '');
}

const outDir = (court) => path.join(process.env.DATA_DIR || '/data', 'textfix', court);

module.exports = function (app, deps) {
  const fetchDoc = (deps && deps.engineDoc) || engineDoc;
  const ORIGINS = ['http://127.0.0.1:11434', 'http://localhost:11434'];
  const cors = (req, res) => { if (ORIGINS.includes(req.headers.origin)) res.set({ 'Access-Control-Allow-Origin': req.headers.origin, 'Vary': 'Origin' }); res.set({ 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'X-HN-Token, Content-Type' }); };
  const auth = (req, res) => { cors(req, res); if (!same(req.get('x-hn-token') || '', token())) { res.status(403).json({ error: 'Token not valid.' }); return false; } return true; };
  for (const p of ['/api/textfix/next', '/api/textfix/status', '/api/textfix/part/:court/:id']) app.options(p, (req, res) => { cors(req, res); res.status(204).end(); });

  // progress for Super Admin > Vakpati Data: pending, done, per hour, and whether the worker is alive
  const adminData = () => {
    const one = (sql) => { try { return db.prepare(sql).get().n || 0; } catch (e) { return 0; } };
    const queue = {}, by_court = {};
    for (const r of db.prepare('SELECT court, status, count(*) n FROM textfix_queue GROUP BY court, status').all()) { queue[r.status] = (queue[r.status] || 0) + r.n; (by_court[r.court] = by_court[r.court] || {})[r.status] = r.n; }
    const hourly = db.prepare("SELECT strftime('%Y-%m-%d %H', done_at) h, count(*) n, sum(court='SC') sc, sum(court='CALHC') hc FROM textfix_queue WHERE status='done' AND done_at >= datetime('now','-26 hours') GROUP BY h ORDER BY h DESC").all();
    const last = db.prepare("SELECT max(done_at) t FROM textfix_queue WHERE status='done'").get().t || '';
    const cur = db.prepare("SELECT court, doc_id, nextchunk, total, leased_at FROM textfix_queue WHERE status='leased' ORDER BY leased_at DESC LIMIT 1").get() || null;
    const alive = one("SELECT count(*) n FROM textfix_queue WHERE status='leased' AND leased_at >= datetime('now','-10 minutes')") > 0;
    const range = db.prepare("SELECT min(priority) a, max(priority) b FROM textfix_queue WHERE status='queued'").get();
    return ({ hourly, at: new Date().toISOString(), queue, by_court, done_today: one("SELECT count(*) n FROM textfix_queue WHERE status='done' AND done_at >= datetime('now','start of day')"), done_hour: one("SELECT count(*) n FROM textfix_queue WHERE status='done' AND done_at >= datetime('now','-1 hour')"), last_done: last, current: cur, working: alive, next_priority: range && range.b });
  };
  app.get('/api/textfix/status', (req, res) => {
    if (req.get('x-hn-token')) { if (!auth(req, res)) return; return res.json({ counts: db.prepare('SELECT court, status, count(*) n FROM textfix_queue GROUP BY court, status').all() }); }
    return L.need('superadmin')(req, res, () => res.json(adminData()));
  });

  app.get('/api/textfix/next', async (req, res) => {
    if (!auth(req, res)) return;
    try {
      db.prepare("UPDATE textfix_queue SET status='queued' WHERE status='leased' AND leased_at < datetime('now','-30 minutes')").run();
      for (let n = 0; n < 6; n++) {
        let q = db.prepare("SELECT * FROM textfix_queue WHERE status='leased' AND nextchunk>0 ORDER BY nextchunk DESC, leased_at LIMIT 1").get() || db.prepare("SELECT * FROM textfix_queue WHERE status='queued' ORDER BY priority DESC, added_at, rowid LIMIT 1").get();
        if (!q) return res.json({ empty: true });
        db.prepare("UPDATE textfix_queue SET status='leased', leased_at=datetime('now') WHERE court=? AND doc_id=?").run(q.court, q.doc_id);
        let text; try { text = await fetchDoc(q.doc_id); } catch (e) { db.prepare("UPDATE textfix_queue SET status='queued' WHERE court=? AND doc_id=?").run(q.court, q.doc_id); return res.status(503).json({ error: 'Text store not reachable.' }); }
        if (text.length < 400) { db.prepare("UPDATE textfix_queue SET status='skip', note='no text' WHERE court=? AND doc_id=?").run(q.court, q.doc_id); continue; }
        const ch = TF.chunk(text); const needNum = !TF.hasNumbering(text) && !TF.hasMarkers(text) && text.length >= 3000 ? 1 : 0;
        if (q.total !== ch.length || q.need_num !== needNum) { db.prepare('DELETE FROM textfix_parts WHERE court=? AND doc_id=?').run(q.court, q.doc_id); db.prepare('UPDATE textfix_queue SET total=?, need_num=?, nextchunk=0 WHERE court=? AND doc_id=?').run(ch.length, needNum, q.court, q.doc_id); q.nextchunk = 0; }
        const i = q.nextchunk;
        return res.json({ court: q.court, id: q.doc_id, i, total: ch.length, need_num: !!needNum, system: SYSTEM, text: ch[i] });
      }
      res.json({ empty: true });
    } catch (e) { res.status(500).json({ error: String(e.message || e).slice(0, 200) }); }
  });

  app.post('/api/textfix/part/:court/:id', async (req, res) => {
    if (!auth(req, res)) return;
    const { court, id } = req.params;
    if (!okCourt(court) || !okId(id)) return res.status(400).json({ error: 'Not found.' });
    let b = null; try { b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch (e) { b = null; }
    if (!b || typeof b !== 'object') return res.status(400).json({ error: 'Send JSON.' });
    try {
      const q = db.prepare('SELECT * FROM textfix_queue WHERE court=? AND doc_id=?').get(court, String(id));
      if (!q) return res.status(404).json({ error: 'Not queued.' });
      if (q.status !== 'leased') return res.status(409).json({ error: 'Not leased (status ' + q.status + ').' });
      if (Number(b.i) !== q.nextchunk) return res.status(409).json({ error: 'Expected chunk ' + q.nextchunk + '.' });
      if (b.skip) { // the model could not read this piece: no fixes and no numbers for it, the judgment goes on
        db.prepare('INSERT OR REPLACE INTO textfix_parts(court,doc_id,i,data) VALUES(?,?,?,?)').run(court, String(id), q.nextchunk, '{}');
      } else {
        const d = { fixes: Array.isArray(b.fixes) ? b.fixes.slice(0, 60) : [], starts: Array.isArray(b.starts) ? b.starts.slice(0, 150) : [] };
        db.prepare('INSERT OR REPLACE INTO textfix_parts(court,doc_id,i,data) VALUES(?,?,?,?)').run(court, String(id), q.nextchunk, JSON.stringify(d));
      }
      const next = q.nextchunk + 1;
      if (next < q.total) { db.prepare("UPDATE textfix_queue SET nextchunk=?, leased_at=datetime('now') WHERE court=? AND doc_id=?").run(next, court, String(id)); return res.json({ ok: true, next }); }
      // last piece: rebuild the whole judgment with the checks
      const text = await fetchDoc(id); const pieces = db.prepare('SELECT data FROM textfix_parts WHERE court=? AND doc_id=? ORDER BY i').all(court, String(id)).map((r) => JSON.parse(r.data));
      const out = TF.build(text, pieces, !!q.need_num);
      if (!out.ok) { db.prepare("UPDATE textfix_queue SET status='failed', note=? WHERE court=? AND doc_id=?").run(out.why || 'check failed', court, String(id)); db.prepare('DELETE FROM textfix_parts WHERE court=? AND doc_id=?').run(court, String(id)); return res.json({ ok: true, done: true, kept_original: true }); }
      fs.mkdirSync(outDir(court), { recursive: true });
      const tmp = path.join(outDir(court), id + '.json.tmp');
      fs.writeFileSync(tmp, JSON.stringify({ court, id: String(id), numbered: out.numbered, paras: out.paras, fixes: out.applied, rejected_fixes: out.rejected, text_clean: out.text, made: new Date().toISOString() }));
      fs.renameSync(tmp, path.join(outDir(court), id + '.json'));
      db.prepare("UPDATE textfix_queue SET status='done', done_at=datetime('now'), note=? WHERE court=? AND doc_id=?").run((out.numbered ? 'numbered ' + out.paras + '; ' : '') + out.applied.length + ' fixes', court, String(id));
      db.prepare('DELETE FROM textfix_parts WHERE court=? AND doc_id=?').run(court, String(id));
      res.json({ ok: true, done: true, numbered: out.numbered, paras: out.paras, fixes: out.applied.length });
    } catch (e) { res.status(500).json({ error: String(e.message || e).slice(0, 300) }); }
  });
};
