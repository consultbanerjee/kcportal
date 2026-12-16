'use strict';
// Local-model headnote worker (owner 15.12.2026). The Mac mini's Ollama cannot be reached from the server, so the Mac pulls:
// a Chrome tab on http://127.0.0.1:11434/ asks this route for the next queued judgment, runs it through the local model and posts the
// draft back. The draft then goes to Gemini for refinement and is finalised in lib/hndraft.js (local alone if Gemini is unavailable).
//   GET  /api/hnlocal/next   (header X-HN-Token)                   next queued judgment as JSON {folder,id,meta,body,system,shape,paras}
//   POST /api/hnlocal/put/:folder/:id           {data:{...headnote JSON...}, model} | {skip:"reason"}   (text/plain body)
//   GET  /api/hnlocal/status                  counts
//   GET  /api/research/headnote-queue/local-token     editor: show / create the token and the one-line worker start
// Token in the X-HN-Token header (never in the URL, so it stays out of logs and referrers); no cookies are read; CORS answers only the Ollama page origin (127.0.0.1:11434 / localhost:11434).
const crypto = require('crypto');
const L = require('../lib');
const AI = require('../aicore');
const HN = require('../lib/headnote');
const HD = require('../lib/hndraft');
const { db } = L;

const okFolder = (f) => /^[A-Za-z0-9_-]{1,24}$/.test(String(f || ''));
const okId = (i) => /^[A-Za-z0-9_.-]{1,40}$/.test(String(i || ''));
const CUT = 60000; // characters sent to the local model (its context is small): the start, then the end where the order is
const token = () => { let t = AI.getS(0, 'hnlocal_token', ''); if (!t) { t = crypto.randomBytes(18).toString('hex'); AI.setS(0, 'hnlocal_token', t); } return t; };
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

// the local model is small: shorter shape, same rules (HN.SYSTEM) plus the plain list of Acts and sections
const LOCAL_SYSTEM = HN.SYSTEM + '\n- Also list in "statutes" every Act, Code, Rules or Article of the Constitution the judgment applies, with the section numbers as written; do not list one that the judgment only mentions in passing.';

// The Mac's one local model is shared with the judgment-cleaning worker of another chat (owner 16.12.2026: "you decide").
// User-triggered and landmark items (priority >= 15) run at full speed; campaign items make the worker wait yield x (time the job took) before the next one,
// so the headnote worker uses at most about half the model and the cleaning worker keeps the rest. Setting hn_mac_yield (0 to 4) changes it with no change on the Mac.
const yieldFor = (priority) => { if (Number(priority) >= 15) return 0; const v = Number(AI.getS(0, 'hn_mac_yield', '0')); return Number.isFinite(v) ? Math.min(4, Math.max(0, v)) : 0; };
// Clock split (owner OK 16.12.2026 10:46, Work Log): the cleaning worker has the Mac 00:00-12:00 IST, the headnote worker 12:00-24:00 IST. Campaign items are handed out only inside
// the headnote window (settings hn_win_from / hn_win_to, IST hours, default 12 and 24); opened, downloaded and landmark items (priority >= 15) are served at any hour.
const inWindow = (d) => { const h = new Date((d || Date.now()) + 19800000).getUTCHours(); const a = Number(AI.getS(0, 'hn_win_from', '12')), b = Number(AI.getS(0, 'hn_win_to', '24')); return h >= a && h < b; };

module.exports = function (app, deps) {
  const getDoc = deps && deps.getDoc;
  const ORIGINS = ['http://127.0.0.1:11434', 'http://localhost:11434'];
  const cors = (req, res) => { if (ORIGINS.includes(req.headers.origin)) res.set({ 'Access-Control-Allow-Origin': req.headers.origin, 'Vary': 'Origin' }); res.set({ 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-HN-Token', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Access-Control-Max-Age': '600' }); };
  const auth = (req, res, quiet) => { cors(req, res); if (!same(req.get('x-hn-token') || '', token())) { res.status(403).json({ error: 'Token not valid.' }); return false; } if (!quiet) AI.setS(0, 'hnlocal_seen', String(Date.now())); return true; };
  for (const p of ['/api/hnlocal/next', '/api/hnlocal/status', '/api/hnlocal/urgent', '/api/hnlocal/put/:folder/:id']) app.options(p, (req, res) => { cors(req, res); res.status(204).end(); });

  app.get('/api/hnlocal/urgent', (req, res) => { if (!auth(req, res, true)) return; res.json({ urgent: db.prepare("SELECT count(*) c FROM judgment_queue WHERE status='queued' AND priority>=15").get().c }); });
  app.get('/api/hnlocal/status', (req, res) => { if (!auth(req, res, true)) return; res.json({ campaign: HD.campaignState(), counts: HN.counts(), notes: db.prepare("SELECT status, substr(note,1,300) n, count(*) c FROM judgment_queue WHERE status IN ('local-weak','failed','localfail') AND note IS NOT NULL GROUP BY status, substr(note,1,120) ORDER BY c DESC LIMIT 25").all() }); });

  app.get('/api/hnlocal/next', async (req, res) => {
    if (!auth(req, res)) return;
    try {
      // an item the Mac took more than 30 minutes ago and never returned goes back to the queue
      db.prepare("UPDATE judgment_queue SET status='queued' WHERE status='ldrafting' AND leased_at < datetime('now','-30 minutes')").run();
      for (let n = 0; n < 8; n++) {
        const q = db.prepare("SELECT folder, doc_id, priority FROM judgment_queue WHERE status='queued' " + (inWindow() ? '' : 'AND priority >= 15 ') + "ORDER BY priority DESC, added_at LIMIT 1").get();
        if (!q) return res.json({ empty: true, window: inWindow() });
        db.prepare("UPDATE judgment_queue SET status='ldrafting', leased_at=datetime('now') WHERE folder=? AND doc_id=?").run(q.folder, q.doc_id);
        let d = null; try { d = await getDoc('kn' + q.folder, q.doc_id); } catch (e) { db.prepare("UPDATE judgment_queue SET status='queued' WHERE folder=? AND doc_id=?").run(q.folder, q.doc_id); return res.status(503).json({ error: 'Judgment store not reachable; try again.' }); }
        if (!d || !d.body || String(d.body).length < 400) { HN.done(q.folder, q.doc_id, 'skipped', 'no text'); continue; }
        const body = String(d.body); const cut = body.length > CUT ? body.slice(0, CUT * 0.75) + '\n\n[...middle of the judgment left out for length...]\n\n' + body.slice(-CUT * 0.25) : body;
        return res.json({ yield: yieldFor(q.priority), folder: q.folder, id: q.doc_id, system: LOCAL_SYSTEM, shape: HN.SHAPE, paras: [...HD.paraNumbers(body)].length ? Math.max(...HD.paraNumbers(body)) : 0,
          meta: { court: d.court_name || d.court || '', title: d.title || '', date: d.decision_date || '', case_no: d.case_no || '', bench: d.judge || '' }, body: cut, reference: [(() => { try { return require('../lib/lawreport').parse(d).headnote || ''; } catch (e) { return ''; } })(), HN.refGet(q.folder, q.doc_id)].filter(Boolean).join('\n').slice(0, 6000) });
      }
      res.json({ empty: true });
    } catch (e) { res.status(500).json({ error: String(e.message || e).slice(0, 200) }); }
  });

  app.post('/api/hnlocal/put/:folder/:id', async (req, res) => {
    if (!auth(req, res)) return;
    if (!okFolder(req.params.folder) || !okId(req.params.id)) return res.status(400).json({ error: 'Not found.' });
    const { folder, id } = req.params; let b = null;
    try { b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch (e) { b = null; }
    if (!b || typeof b !== 'object') return res.status(400).json({ error: 'Send JSON.' });
    try {
      const q = db.prepare('SELECT status FROM judgment_queue WHERE folder=? AND doc_id=?').get(HN.key(folder), String(id));
      if (!q) return res.status(404).json({ error: 'Not queued.' });
      if (q.status !== 'ldrafting') return res.status(409).json({ error: 'Not waiting for a local draft (status ' + q.status + ').' });
      if (b.skip) { // the local model could not do it: after 2 tries Gemini takes it from scratch (status localfail)
        const t = db.prepare('UPDATE judgment_queue SET tries=tries+1 WHERE folder=? AND doc_id=? RETURNING tries').get(HN.key(folder), String(id)).tries;
        HN.done(folder, id, t >= 2 ? 'localfail' : 'queued', 'local: ' + String(b.skip).slice(0, 150)); return res.json({ ok: true, skipped: true, tries: t });
      }
      const j = b.data && typeof b.data === 'object' ? b.data : null;
      if (!j || !j.headnote) return res.status(400).json({ error: 'No headnote in the answer.' });
      const d = await getDoc('kn' + HN.key(folder), id).catch(() => null);
      if (b.dry) { // the worker asks what is still wrong, so the local model can mend its own draft before it is saved
        const dd = d ? { ...d, folder: HN.key(folder), doc_id: String(id) } : null; return res.json({ ok: true, dry: true, checks: HD.check(HD.autofix(j, dd), dd, '') });
      }
      const errs = HD.check(j, d ? { ...d, folder: HN.key(folder), doc_id: String(id) } : null, '');
      db.prepare("INSERT OR REPLACE INTO hn_drafts(folder,doc_id,data,model,checks,status,created_at) VALUES(?,?,?,?,?,'draft-local',CURRENT_TIMESTAMP)").run(HN.key(folder), String(id), JSON.stringify(j), 'local:' + String(b.model || '').slice(0, 40), errs.length ? errs.join(' | ').slice(0, 800) : 'passed');
      HN.done(folder, id, 'local-done', errs.length ? 'local draft has check issues' : null);
      res.json({ ok: true, checks: errs });
    } catch (e) { res.status(e.status || 500).json({ error: String(e.message || e).slice(0, 300) }); }
  });

  // pairing (owner 15.12.2026): the worker tab swaps a short one-time code for the token, so the token itself never has to be copied by hand
  const pairs = new Map(); let pairBad = 0;
  const canPair = (req) => req.user && (req.user.role === 'superadmin' || (req.user.role === 'admin' && String((req.user && req.user.tenant_id)) === String(AI.getS(0, 'headnote_editor_tenant', '1'))));
  app.options('/api/hnlocal/pair', (req, res) => { cors(req, res); res.status(204).end(); });
  app.post('/api/research/headnote-queue/pair-code', L.requireLogin, (req, res) => {
    if (!canPair(req)) return res.status(403).json({ error: 'Not allowed.' });
    const now = Date.now(); for (const [k, v] of pairs) if (v < now) pairs.delete(k);
    const code = String(crypto.randomInt(10000000, 99999999)); pairs.set(code, now + 300000); pairBad = 0;
    res.json({ code, valid_minutes: 5 });
  });
  app.post('/api/hnlocal/pair', (req, res) => {
    cors(req, res);
    if (!ORIGINS.includes(req.headers.origin)) return res.status(403).json({ error: 'Not allowed.' });
    let code = ''; try { const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; code = String((b && b.code) || ''); } catch (e) { code = ''; }
    const exp = pairs.get(code);
    if (!exp || exp < Date.now()) { if (++pairBad >= 5) { pairs.clear(); pairBad = 0; } return res.status(403).json({ error: 'Code not valid.' }); }
    pairs.delete(code); pairBad = 0;
    res.json({ token: token(), base: String(process.env.PUBLIC_URL || 'https://app.vakpatilabs.com').replace(/\/+$/, '') });
  });

  // drafts waiting for the Claude check, with their queue priority (12 or more = landmark), so the checker can tell landmarks from the rest
  app.get('/api/research/headnote-queue/waiting', L.requireLogin, (req, res) => {
    if (!canPair(req)) return res.status(403).json({ error: 'Not allowed.' });
    res.json({ items: db.prepare("SELECT d.folder AS folder, d.doc_id AS id, COALESCE(q.priority,0) AS priority FROM hn_drafts d LEFT JOIN judgment_queue q ON q.folder=d.folder AND q.doc_id=d.doc_id WHERE d.status IN ('draft-gemini','reviewing')").all() });
  });

  // editor: token and the line the Mac tab runs
  app.get('/api/research/headnote-queue/local-token', L.requireLogin, (req, res) => {
    const T = (r) => (r.user && r.user.tenant_id); // owner's own firm admin (the headnote editor tenant) may fetch it too
    if (!(req.user && (req.user.role === 'superadmin' || (req.user.role === 'admin' && String(T(req)) === String(AI.getS(0, 'headnote_editor_tenant', '1')))))) return res.status(403).json({ error: 'Not allowed.' });
    const base = String(process.env.PUBLIC_URL || 'https://app.vakpatilabs.com').replace(/\/+$/, '');
    res.json({ token: token(), base, active: HD.localActive(), counts: HN.counts() });
  });
};
