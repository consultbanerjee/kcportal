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
const RF = require('../lib/rulefix');
const os = require('os');
const L = require('../lib');
const { db } = L;

db.exec(`CREATE TABLE IF NOT EXISTS textfix_queue(court TEXT NOT NULL, doc_id TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'queued',
  leased_at TEXT, added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, tries INTEGER NOT NULL DEFAULT 0, note TEXT, total INTEGER, nextchunk INTEGER NOT NULL DEFAULT 0, need_num INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(court, doc_id));
  CREATE INDEX IF NOT EXISTS textfix_q ON textfix_queue(status, priority DESC, added_at);
  CREATE TABLE IF NOT EXISTS textfix_parts(court TEXT NOT NULL, doc_id TEXT NOT NULL, i INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(court, doc_id, i));`);
try { db.exec('ALTER TABLE textfix_queue ADD COLUMN done_at TEXT'); } catch (e) { /* column already there */ }
try { db.exec('ALTER TABLE textfix_queue ADD COLUMN via_rules INTEGER NOT NULL DEFAULT 0'); } catch (e) { /* column already there */ }
// rules pass (flag textfix_rules = on): one row per judgment the rules have looked at; also the per-judgment log (id, court, path, flags, ms)
db.exec(`CREATE TABLE IF NOT EXISTS textfix_rules_seen(court TEXT NOT NULL, doc_id TEXT NOT NULL, path TEXT NOT NULL, flags INTEGER NOT NULL DEFAULT 0, ms REAL, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(court, doc_id));`);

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
// ONE-MACHINE PLAN switch (owner 16.12.2026): setting textfix_rules = on turns the rules pass on; anything else (the default) keeps the old all-model pipeline unchanged.
// Rollback = set it to off: the raw text is never altered and cleaned files are new versions.
const rulesOn = () => String(AI.getS(0, 'textfix_rules', 'off')) === 'on';
const writeOut = (court, id, rec) => {
  fs.mkdirSync(outDir(court), { recursive: true });
  const tmp = path.join(outDir(court), id + '.json.tmp');
  fs.writeFileSync(tmp, JSON.stringify(rec)); fs.renameSync(tmp, path.join(outDir(court), id + '.json'));
};

module.exports = function (app, deps) {
  const fetchDoc = (deps && deps.engineDoc) || engineDoc;
  // rules pass on the server's own CPU: judgments whose rule output has no flag are finished here without the model; the rest are marked for the model
  let draining = false;
  async function drain(budgetMs) {
    if (draining || !rulesOn()) return { skipped: true };
    if (process.memoryUsage().rss > 900 * 1024 * 1024 || os.freemem() / os.totalmem() < 0.06) return { skipped: 'memory' };
    draining = true; const t0 = Date.now(); const r = { done: 0, flagged: 0, failed: 0 };
    try {
      while (Date.now() - t0 < (budgetMs || 15000) && rulesOn()) {
        const q = db.prepare("SELECT q.* FROM textfix_queue q LEFT JOIN textfix_rules_seen s ON s.court=q.court AND s.doc_id=q.doc_id WHERE q.status='queued' AND s.doc_id IS NULL ORDER BY q.priority DESC, q.added_at, q.rowid LIMIT 1").get();
        if (!q) break;
        let text; try { text = await fetchDoc(q.doc_id); } catch (e) { r.failed++; break; }
        if (text.length < 400) { db.prepare("UPDATE textfix_queue SET status='skip', note='no text' WHERE court=? AND doc_id=?").run(q.court, q.doc_id); continue; }
        let x; try { x = RF.clean(q.court, text); } catch (e) { x = { ok: false, path: 'model-raw', flags: 0, ms: 0 }; }
        if (!x.ok) { db.prepare("INSERT OR REPLACE INTO textfix_rules_seen(court,doc_id,path,flags,ms) VALUES(?,?,?,?,?)").run(q.court, q.doc_id, 'model-raw', 0, x.ms || 0); r.flagged++; continue; }
        if (x.path === 'skip-model') {
          writeOut(q.court, q.doc_id, { court: q.court, id: String(q.doc_id), numbered: !!x.numbered, paras: x.paras, fixes: [], rejected_fixes: 0, text_clean: x.text, made: new Date().toISOString(), via: 'rules' });
          db.prepare("UPDATE textfix_queue SET status='done', done_at=datetime('now'), via_rules=1, note=? WHERE court=? AND doc_id=?").run('rules; ' + (x.numbered ? 'numbered ' + x.paras : 'no numbers added'), q.court, q.doc_id);
          db.prepare("INSERT OR REPLACE INTO textfix_rules_seen(court,doc_id,path,flags,ms) VALUES(?,?,?,?,?)").run(q.court, q.doc_id, 'skip-model', 0, x.ms); r.done++;
        } else { db.prepare("INSERT OR REPLACE INTO textfix_rules_seen(court,doc_id,path,flags,ms) VALUES(?,?,?,?,?)").run(q.court, q.doc_id, 'model-flagged', x.flags, x.ms); r.flagged++; }
      }
    } finally { draining = false; }
    return r;
  }
  if (!process.env.TEXTFIX_NO_TIMER) { const tm = setInterval(() => { drain(15000).catch(() => {}); }, 20000); if (tm.unref) tm.unref(); }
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
    const rules = { on: rulesOn(), done: one("SELECT count(*) n FROM textfix_queue WHERE via_rules=1 AND status='done'"), waiting_for_model: one("SELECT count(*) n FROM textfix_queue q JOIN textfix_rules_seen s ON s.court=q.court AND s.doc_id=q.doc_id WHERE q.status='queued' AND s.path IN ('model-flagged','model-raw')"), not_yet_looked_at: one("SELECT count(*) n FROM textfix_queue q LEFT JOIN textfix_rules_seen s ON s.court=q.court AND s.doc_id=q.doc_id WHERE q.status='queued' AND s.doc_id IS NULL"), avg_ms: (db.prepare("SELECT avg(ms) a FROM textfix_rules_seen").get().a || 0) };
    return ({ rules, hourly, at: new Date().toISOString(), queue, by_court, done_today: one("SELECT count(*) n FROM textfix_queue WHERE status='done' AND done_at >= datetime('now','start of day')"), done_hour: one("SELECT count(*) n FROM textfix_queue WHERE status='done' AND done_at >= datetime('now','-1 hour')"), last_done: last, current: cur, working: alive, next_priority: range && range.b });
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
        const useRules = rulesOn();
        let q = db.prepare("SELECT * FROM textfix_queue WHERE status='leased' AND nextchunk>0 ORDER BY nextchunk DESC, leased_at LIMIT 1").get()
          || (useRules ? db.prepare("SELECT q.* FROM textfix_queue q JOIN textfix_rules_seen s ON s.court=q.court AND s.doc_id=q.doc_id WHERE q.status='queued' AND s.path IN ('model-flagged','model-raw') ORDER BY q.priority DESC, q.added_at, q.rowid LIMIT 1").get()
            : db.prepare("SELECT * FROM textfix_queue WHERE status='queued' ORDER BY priority DESC, added_at, rowid LIMIT 1").get());
        if (!q) return res.json({ empty: true });
        db.prepare("UPDATE textfix_queue SET status='leased', leased_at=datetime('now') WHERE court=? AND doc_id=?").run(q.court, q.doc_id);
        let text; try { text = await fetchDoc(q.doc_id); } catch (e) { db.prepare("UPDATE textfix_queue SET status='queued' WHERE court=? AND doc_id=?").run(q.court, q.doc_id); return res.status(503).json({ error: 'Text store not reachable.' }); }
        if (q.nextchunk === 0) { // decided once per judgment, so every later piece and the final rebuild see the same text
          const seen = useRules ? db.prepare('SELECT path FROM textfix_rules_seen WHERE court=? AND doc_id=?').get(q.court, q.doc_id) : null;
          q.via_rules = seen && seen.path === 'model-flagged' ? 1 : 0;
          db.prepare('UPDATE textfix_queue SET via_rules=? WHERE court=? AND doc_id=?').run(q.via_rules, q.court, q.doc_id);
        }
        if (q.via_rules) { const x = RF.clean(q.court, text); if (x.ok) text = x.text; else db.prepare('UPDATE textfix_queue SET via_rules=0 WHERE court=? AND doc_id=?').run(q.court, q.doc_id); }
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
      let text = await fetchDoc(id); if (q.via_rules) { const x = RF.clean(court, text); if (x.ok) text = x.text; }
      const pieces = db.prepare('SELECT data FROM textfix_parts WHERE court=? AND doc_id=? ORDER BY i').all(court, String(id)).map((r) => JSON.parse(r.data));
      const out = TF.build(text, pieces, !!q.need_num);
      if (!out.ok) { db.prepare("UPDATE textfix_queue SET status='failed', note=? WHERE court=? AND doc_id=?").run(out.why || 'check failed', court, String(id)); db.prepare('DELETE FROM textfix_parts WHERE court=? AND doc_id=?').run(court, String(id)); return res.json({ ok: true, done: true, kept_original: true }); }
      writeOut(court, id, { court, id: String(id), numbered: out.numbered || (q.via_rules && /\[1\] /.test(out.text)), paras: out.paras, fixes: out.applied, rejected_fixes: out.rejected, text_clean: out.text, made: new Date().toISOString(), via: q.via_rules ? 'rules+model' : 'model' });
      db.prepare("UPDATE textfix_queue SET status='done', done_at=datetime('now'), note=? WHERE court=? AND doc_id=?").run((out.numbered ? 'numbered ' + out.paras + '; ' : '') + out.applied.length + ' fixes', court, String(id));
      db.prepare('DELETE FROM textfix_parts WHERE court=? AND doc_id=?').run(court, String(id));
      res.json({ ok: true, done: true, numbered: out.numbered, paras: out.paras, fixes: out.applied.length });
    } catch (e) { res.status(500).json({ error: String(e.message || e).slice(0, 300) }); }
  });
  app.options('/api/textfix/priority', (req, res) => { cors(req, res); res.status(204).end(); });
  app.post('/api/textfix/priority', (req, res) => { // worker token: move waiting judgments of one court up or down the queue (optional doc id range)
    if (!auth(req, res)) return;
    let b = null; try { b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch (e) { b = null; }
    if (!b || !okCourt(b.court)) return res.status(400).json({ error: 'Court not valid.' });
    const p = Number(b.priority); if (!Number.isInteger(p) || p < 0 || p > 20) return res.status(400).json({ error: 'Priority must be 0 to 20.' });
    const lo = Number.isInteger(b.min_id) ? b.min_id : 0, hi = Number.isInteger(b.max_id) ? b.max_id : 999999999999;
    const r = db.prepare("UPDATE textfix_queue SET priority=? WHERE court=? AND status='queued' AND CAST(doc_id AS INTEGER) BETWEEN ? AND ?").run(p, b.court, lo, hi);
    res.json({ ok: true, changed: r.changes });
  });
  app.options('/api/textfix/rules', (req, res) => { cors(req, res); res.status(204).end(); });
  app.post('/api/textfix/rules', (req, res) => { // worker token: turn the rules-only cleaning pass on or off (owner switch)
    if (!auth(req, res)) return;
    let b = null; try { b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch (e) { b = null; }
    if (!b || (b.on !== true && b.on !== false)) return res.status(400).json({ error: 'Send on true or false.' });
    AI.setS(0, 'textfix_rules', b.on ? 'on' : 'off');
    res.json({ ok: true, rules: rulesOn() });
  });
  return { drain, rulesOn };
};
