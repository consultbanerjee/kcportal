'use strict';
// JUDGMENT TAB "Ask" (step 2, 14.12.2026): a legal question in plain words -> a structured note from the firm's own judgment engine
// and the stored Vakpati headnotes. No AI, no paid service, no outside request at search time: the engine is the firm's own server
// (the same one the Research Desk and Landmarks use) and the note is built by rules (lib/judgnote.js).
// Lives under /api/research, so the Super Admin plan switch and the per-role switch for "research" already apply before this file runs.
// Extra gates here: office lawyers only (admin, advocate, staff), the firm's Research switch, and the Super Admin switch judg_search
// (Settings > Office menu and Home search; default off; only with the 7-tab shell).
const rateLimit = require('express-rate-limit');
const L = require('../lib'); const D = require('../db'); const db = D.db;
const JN = require('../lib/judgnote');
const LA = require('./legalai');
const HN = require('../lib/headnote');
const JQ = require('../lib/judgquotes');
const JR = require('./judgreview');   // 79q: Ask mode (quotes only by default) and the held-for-review mark

const T = (req) => req.user.tenant_id;
const BASE = () => String(process.env.KC_ENGINE_URL || process.env.ENGINE_URL || 'http://vlengine:3210').replace(/\/+$/, '');
const TOKEN = () => process.env.KC_ENGINE_TOKEN || process.env.ENGINE_TOKEN || process.env.KC_API_KEY || '';
// ---- 79r guard (migration mig_judg_79r): Ask answers only while the engine is known to be ready ----
// Ready means BOTH: an engine token is set on the server, AND a probe of the engine succeeded in the last 10 minutes and was recorded
// (platform setting judg_probe_ok_at). Otherwise Ask gives one plain state, "search engine not ready", never an empty or half answer.
// The Super Admin switch judg_search can be turned on only when a probe succeeds at that moment. Separate from ask_mode (79q), which only chooses quotes or full note.
const PROBE_FRESH_MS = 10 * 60000, PROBE_GAP_MS = 30000;
const NOT_READY = 'The search engine is not ready. Please try again in a few minutes.';
const s0 = (k) => { const r = db.prepare('SELECT value FROM firm_settings WHERE tenant_id=0 AND key=?').get(k); return r && r.value != null ? String(r.value) : ''; };
const set0 = (k, v) => db.prepare('INSERT INTO firm_settings(tenant_id,key,value) VALUES (0,?,?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value').run(k, v == null ? '' : String(v));
const probeFresh = (now) => { const at = Date.parse(s0('judg_probe_ok_at')), n = now || Date.now(); return !!at && at <= n + 60000 && n - at < PROBE_FRESH_MS; };
const ready = (now) => !!TOKEN() && probeFresh(now);
let probing = null, lastTry = 0;
// the probe: one small search on the engine with the server's token; success is recorded with its time, failure with a short reason
function probe() {
  if (!TOKEN()) { set0('judg_probe_note', 'No engine token is set on the server.'); return Promise.resolve(false); }
  if (probing) return probing;
  lastTry = Date.now();
  probing = (async () => {
    try {
      const r = await fetch(BASE() + '/v1/search?limit=1&q=court', { headers: { accept: 'application/json', 'x-api-key': TOKEN() }, signal: AbortSignal.timeout(6000) });
      if (!r.ok) throw new Error('The engine answered ' + r.status + '.');
      const j = await r.json(); if (!j || !(Array.isArray(j.results) || Array.isArray(j.items))) throw new Error('The engine answer was not understood.');
      set0('judg_probe_ok_at', new Date().toISOString()); set0('judg_probe_note', ''); return true;
    } catch (e) { set0('judg_probe_note', String((e && e.message) || e).slice(0, 160)); return false; } finally { probing = null; }
  })();
  return probing;
}
// ready now? if the last good probe is older than 10 minutes, probe once (at most one new probe every 30 seconds) and go by its result
async function ensureReady() {
  if (ready()) return true;
  if (!TOKEN()) return false;
  if (!probing && Date.now() - lastTry < PROBE_GAP_MS) return false;
  await probe(); return ready();
}
const notReady = (res, kind) => res.json({ ready: false, state: 'engine_not_ready', engine: false, kind: kind || undefined, message: NOT_READY, judgments: [], quotes: [], more: [], firm: [] });
const engineFailed = () => set0('judg_probe_ok_at', '');   // the engine failed during a search: the next question probes again before anything is answered
// mig_judg_79r (once): a switch left on while the server has no engine token is turned off; with a token the switch is kept and the probe decides
(function migrate() {
  if (s0('mig_judg_79r') === '1') return;
  if (s0('judg_search') === '1' && !TOKEN()) { set0('judg_search', '0'); set0('judg_probe_note', 'Switched off in release 79r: no engine token is set on the server.'); }
  set0('mig_judg_79r', '1');
})();
// list searches (Case no. / Citation / Party / Judge) on the same engine
async function engineSearch(q, limit) {
  const r = await fetch(BASE() + '/v1/search?limit=' + (limit || 15) + '&q=' + encodeURIComponent(q), { headers: { accept: 'application/json', 'x-api-key': TOKEN() }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) { const e = new Error('engine ' + r.status); e.status = 502; throw e; }
  const j = await r.json(); return j.results || j.items || [];
}
// stored headnotes for the judgments found (read only; never generated here)
function headsFor(sources) {
  const m = new Map();
  for (const s of sources || []) { const k = String(s.court || '').replace(/^kn/, '') + '/' + s.id; if (m.has(k)) continue; try { m.set(k, HN.get(s.court, s.id)); } catch (e) { m.set(k, null); } }
  return m;
}

module.exports = (app) => {
  const FO = require('./research').firmOn;
  const PRO = L.need('admin', 'advocate', 'staff');
  const ON = async (req, res, next) => {
    if (!FO(T(req))) return res.status(403).json({ error: 'The Research Desk has been switched off by your firm.' });
    const f = app.locals.uiFlags ? app.locals.uiFlags(T(req)) : {};
    if (!f.judg_search) return res.status(403).json({ error: 'This search is not switched on yet.' });
    let go = false; try { go = await ensureReady(); } catch (e) { go = false; }
    if (!go) return notReady(res);   // 79r: switched on, but no token or no good probe in the last 10 minutes
    next();
  };
  const lim = rateLimit({ windowMs: 3600000, limit: 200, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => 'jn' + req.user.id, message: { error: 'Many searches in the last hour. Please try again a little later.' } });

  app.get('/api/research/judgnote', PRO, ON, lim, async (req, res) => {
    const q = L.str(req.query.q, 300).replace(/\s+/g, ' ').trim();
    if (q.length < 3) return res.status(400).json({ error: 'Type a question, a section, a case number, a citation, a party or a judge.' });
    const kind = JN.route(q, String(req.query.kind || 'auto'));
    const hint = { act: L.str(req.query.act, 120), sec: String(req.query.sec || '').split(',').slice(0, 3).map((x) => { const [k, n] = x.split(':'); return n ? { kind: k, num: L.str(n, 8) } : null; }).filter(Boolean) };
    try {
      if (kind === 'question') {
        const issue = JN.detect(q, hint);
        // one overall deadline (22 s) so the screen never hangs on a slow engine
        const DL = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => { const e = new Error('deadline'); e.status = 504; rej(e); }, 22000))]);
        let R = await DL(LA.research(JN.queries(issue), { maxDocs: 10, perDoc: 3, maxSrc: 30 }));
        let widened = false;
        if (!R.sources.length && issue.topics[0]) { R = await DL(LA.research([issue.topics[0].q + ' ' + issue.terms.slice(0, 4).join(' ')], { maxDocs: 8, perDoc: 3, maxSrc: 24 })); widened = true; }
        if (!R.engineOk && !R.sources.length) { engineFailed(); return notReady(res, kind); }   // 79r: the engine failed and nothing came back: say so plainly, never an empty note
        const note = JN.build(q, issue, R.sources, headsFor(R.sources), R.hits || [], { max: 10 });
        // 79q: a judgment held for review is still shown, with a small mark; it is never left out
        const code = new Map(note.judgments.map((j) => [String(j.id), String(j.court || '').replace(/^kn/, '')]));
        const mark = (x) => (JR.flagged({ id: x.id, court: code.get(String(x.id)) }) ? { ...x, flagged: true } : x);
        // owner decision 23.12.2026: Ask opens QUOTES-ONLY (passages with case name and paragraph number; no rule line, no conditions, no steps, no headnote)
        if (JR.askMode() !== 'full') { const qo = JQ.quotes(note, { max: 20 }); return res.json({ kind, engine: R.engineOk, widened, ...qo, quotes: qo.quotes.map(mark), more: qo.more.map(mark) }); }
        return res.json({ kind, engine: R.engineOk, widened, mode: 'full', ...note, judgments: note.judgments.map(mark) });
      }
      // lists: Case no., Citation, Party, Judge (party uses the engine's party: filter, as the report's "other proceedings" does)
      const eq = kind === 'party' ? `party:"${q.replace(/"/g, '')}"` : q;
      let hits = []; let engineOk = true; try { hits = await engineSearch(eq, 20); } catch (e) { engineOk = false; }
      if (!engineOk) { engineFailed(); return notReady(res, kind); }   // 79r: no list made from the firm's own few entries alone while the engine is down
      const mode = { citation: 'citation', party: 'party', judge: 'judge', caseno: 'citation' }[kind];
      const like = '%' + q.replace(/[%_]/g, '') + '%';
      const col = { citation: ['citation', 'case_no'], party: ['title', 'case_no'], judge: ['judge'] }[mode];
      const firm = db.prepare(`SELECT id,court,case_no,title,judge,decided_on,citation,subject FROM judgments WHERE tenant_id=? AND (${col.map((c) => c + ' LIKE ?').join(' OR ')}) ORDER BY decided_on DESC LIMIT 10`).all(T(req), ...col.map(() => like));
      res.json({ kind, q, engine: engineOk, judgments: JN.rankList(hits, { max: 15, tiers: ((db.prepare("SELECT value FROM firm_settings WHERE tenant_id=0 AND key='rank_tiers'").get() || {}).value) !== '0' }), firm: firm.map((x) => ({ ...x, title: JN.scrub(x.title), citation: JN.cleanCite(x.citation) })) });
    } catch (e) { res.status(e.status && e.status < 600 ? e.status : 500).json({ error: 'The judgment database could not answer. Please try again shortly.' }); }
  });
};
Object.assign(module.exports, { probe, ready, ensureReady, probeFresh, NOT_READY, PROBE_FRESH_MS, _reset: () => { probing = null; lastTry = 0; } });
