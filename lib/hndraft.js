'use strict';
// LOCAL model drafts, GEMINI refines, finalised without Claude (owner 15.12.2026, see the block 'local first' below).
// Older flow, still here and switched on with headnote_claude_check=1: Gemini drafts, Claude checks (owner 11.12.2026). A server worker asks Gemini (the firm's own Google key, inside its
// quota; never Anthropic credits) for a headnote draft of each queued judgment, runs the automatic checks and keeps the
// draft privately as 'draft-gemini'. Nothing is shown in Vakpati until the scheduled Claude checker approves, corrects
// or rewrites it; until then the output keeps saying "Creating headnote . . .". A draft that fails the checks twice is
// handed to Claude to write from scratch (queue status 'claude').
const D = require('../db'); const db = D.db; const AI = require('../aicore'); const P = require('../aiproviders');
const HN = require('./headnote');

db.exec(`CREATE TABLE IF NOT EXISTS hn_drafts(folder TEXT NOT NULL, doc_id TEXT NOT NULL, data TEXT NOT NULL, model TEXT, checks TEXT,
  status TEXT NOT NULL DEFAULT 'draft-gemini', created_at TEXT DEFAULT CURRENT_TIMESTAMP, leased_at TEXT, reviewed_at TEXT, review_note TEXT, PRIMARY KEY(folder, doc_id))`);
db.exec(`CREATE TABLE IF NOT EXISTS hn_gemini_log(day TEXT NOT NULL, model TEXT NOT NULL, calls INTEGER DEFAULT 0, ok INTEGER DEFAULT 0, limited INTEGER DEFAULT 0,
  errors INTEGER DEFAULT 0, in_tok INTEGER DEFAULT 0, out_tok INTEGER DEFAULT 0, PRIMARY KEY(day, model))`);

// owner 16.12.2026 09:41: the local model publishes at once; Gemini and Claude then refine the published notes, each on its own list (lane)
db.exec(`CREATE TABLE IF NOT EXISTS hn_refine(folder TEXT NOT NULL, doc_id TEXT NOT NULL, lane TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', added_at TEXT DEFAULT CURRENT_TIMESTAMP, done_at TEXT, PRIMARY KEY(folder, doc_id))`);
db.exec(`CREATE TABLE IF NOT EXISTS hn_hourly(hour TEXT PRIMARY KEY, data TEXT NOT NULL)`);

const S = (k, d) => AI.getS(0, k, d); const W = (k, v) => AI.setS(0, k, v);
const on =() => S('headnote_gemini', '1') === '1';
// Google's free quota resets at midnight Pacific time; the usage log follows the same day
const quotaDay = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t || new Date());
const LIMIT = () => parseInt(S('headnote_gemini_maxchars', '2500000'), 10) || 2500000; // well inside Gemini's input window
const dailyCap = () => parseInt(S('headnote_gemini_daily_cap', '500'), 10) || 500;

// ---------- automatic checks ----------
const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
// the judgment's own paragraph numbers: lines that start with "12." / "12)" / "(12)"
function paraNumbers(body) {
  const set = new Set(); const re = /^[ \t]*\(?(\d{1,4})[.)][ \t]+\S/gm; let m;
  while ((m = re.exec(String(body || '')))) set.add(parseInt(m[1], 10));
  if (set.size < 3) return new Set();
  const mx = Math.max(...set); if (mx > set.size * 3 + 10) return new Set(); // page numbers and list items, not paragraph numbers
  return set;
}
// numbers cited in [ ] in the headnote: [16], [16-18], [8, 9], [12 to 14], [paras 3 and 4]
function citedParas(text) {
  const out = []; const re = /\[([^\]]*\d[^\]]*)\]/g; let m;
  while ((m = re.exec(String(text || '')))) {
    const inner = m[1]; const nums = []; const r2 = /(\d{1,4})\s*(?:-|–|to)\s*(\d{1,4})|(\d{1,4})/g; let k;
    while ((k = r2.exec(inner))) { if (k[1]) nums.push(+k[1], +k[2]); else nums.push(+k[3]); }
    out.push({ raw: m[0], nums });
  }
  return out;
}
function check(j, doc, official) {
  const errs = [];
  if (!j || typeof j !== 'object' || typeof j.headnote !== 'string' || !j.headnote.trim()) return ['No headnote in the answer, or the answer was not valid JSON.'];
  const hn = j.headnote; const n = words(hn);
  if (n < 90 || n > 220) errs.push(`The headnote has ${n} words; it must be 90 to 220 words.`);
  if (!/held\s*:/i.test(hn)) errs.push('The headnote must give catchwords first, then "Held:" and the ratio.');
  const set = paraNumbers(doc && doc.body); const cites = citedParas(hn);
  if (!set.size) { if (cites.length) errs.push(`The judgment has no numbered paragraphs, so the headnote must not cite paragraph numbers in [ ]; found ${cites.map((c) => c.raw).join(' ')}.`); }
  else {
    const bad = []; for (const c of cites) for (const x of c.nums) if (!set.has(x)) bad.push(x);
    if (bad.length) errs.push(`Paragraph number(s) ${[...new Set(bad)].join(', ')} do not exist in this judgment (its paragraphs run 1 to ${Math.max(...set)}). Cite only the judgment's own paragraph numbers.`);
    if (!cites.length && !(j && j._stripped)) errs.push('Each holding must be followed by the judgment paragraph numbers it rests on, in [ ].');
  }
  // outcome: the judgment's closing words against the "result" the draft gives (a draft that turns "dismissed" into "allowed" is the worst error a headnote can have)
  if (doc && doc.body && j.result) {
    const tail = String(doc.body).slice(-1800).toLowerCase().replace(/\s+/g, ' '); const res = String(j.result).toLowerCase();
    const tD = /(appeals?|petitions?|applications?|suits?|writ petitions?)[^.]{0,60}\b(stand[s]? |is |are |be |hereby )?dismissed/.test(tail) && !/(allowed|partly allowed|set aside|disposed)/.test(tail.slice(-500));
    const tA = /(appeals?|petitions?|applications?)[^.]{0,60}\b(stand[s]? |is |are |be |hereby )?(allowed|accepted)/.test(tail) && !/dismissed/.test(tail.slice(-500));
    if (tD && /\ballowed\b/.test(res) && !/dismiss/.test(res)) errs.push('"result" says allowed but the judgment ends by dismissing; fix the result and the headnote.');
    if (tA && /dismiss/.test(res) && !/allow/.test(res)) errs.push('"result" says dismissed but the judgment ends by allowing; fix the result and the headnote.');
  }
  const off = [official, HN.refGet(doc && doc.folder, doc && doc.doc_id)].filter(Boolean).join('\n');
  if (off) { const c = HN.copied(hn, off); if (c > 0.05) errs.push(`The headnote repeats an existing headnote (${Math.round(c * 100)}% of 10-word runs). Write it entirely in your own words.`); }
  const empty = (v) => !v || (Array.isArray(v) ? !v.filter((x) => String(x || '').trim()).length : !String(v).trim());
  if (doc && String(doc.judge || '').trim() && empty(j.bench)) errs.push('"bench" is empty but the judgment header names the judges.');
  if (doc && String(doc.decision_date || '').trim() && empty(j.date_of_judgment)) errs.push('"date_of_judgment" is empty but the judgment gives the date.');
  if (doc && String(doc.case_no || '').trim() && empty(j.case_number)) errs.push('"case_number" is empty but the judgment gives the case number.');
  return errs;
}


// repair what can be repaired from the stored record instead of failing the draft (15.12.2026): empty bench/date/case number are filled from
// the judgment header; paragraph cites that do not exist (or any cite when the judgment has no numbered paragraphs, e.g. SCR page-column marks) are removed
function autofix(j, doc) {
  if (!j || typeof j !== 'object') return j; j = JSON.parse(JSON.stringify(j)); const d = doc || {};
  const empty = (v) => !v || (Array.isArray(v) ? !v.filter((x) => String(x || '').trim()).length : !String(v).trim());
  if (empty(j.bench) && String(d.judge || '').trim()) j.bench = String(d.judge).split(/\s*(?:;|,|\band\b)\s*/i).map((x) => x.trim()).filter(Boolean);
  if (empty(j.date_of_judgment) && String(d.decision_date || '').trim()) j.date_of_judgment = String(d.decision_date).slice(0, 10);
  if (empty(j.case_number) && String(d.case_no || '').trim()) j.case_number = String(d.case_no).trim();
  if (typeof j.headnote === 'string') {
    const set = paraNumbers(d.body); const before = citedParas(j.headnote).length;
    j.headnote = j.headnote.replace(/\s*\[([^\]]*\d[^\]]*)\]/g, (m, inner) => {
      if (!set.size) return '';
      const nums = []; const r2 = /(\d{1,4})\s*(?:-|\u2013|to)\s*(\d{1,4})|(\d{1,4})/g; let k; while ((k = r2.exec(inner))) { if (k[1]) nums.push(+k[1], +k[2]); else nums.push(+k[3]); }
      return nums.every((x) => set.has(x)) ? m : '';
    }).replace(/[ \t]{2,}/g, ' ').replace(/\s+([.,;])/g, '$1');
    if (before && !citedParas(j.headnote).length) Object.defineProperty(j, '_stripped', { value: true, enumerable: false }); // marks that were not real paragraph numbers were removed: do not then demand paragraph cites
    if (!/held\s*:/i.test(j.headnote)) j.headnote = j.headnote.replace(/([.;\-])\s*(?:The Court |It was |It is |Court )?(?:held|holds)(?: that)?\s*[:,]?\s+/i, '$1 Held: ');
  }
  if (typeof j.headnote === 'string') { // over 220 words: cut whole sentences from the end, keeping the Held part
    let n = words(j.headnote); if (n > 220) { const parts = j.headnote.match(/[^.;]+[.;]?\s*/g) || [j.headnote]; while (parts.length > 3 && words(parts.join('')) > 215) parts.pop(); const t = parts.join('').trim(); if (/held\s*:/i.test(t)) j.headnote = t; }
  }
  if (j.result && check({ ...j, result: j.result }, d, '').some((e) => /^"result" says/.test(e))) delete j.result; // a result that contradicts the judgment's ending is dropped, not published
  return j;
}

// ---------- usage log and quota ----------
function log(model, f) {
  const day = quotaDay();
  db.prepare('INSERT INTO hn_gemini_log(day,model) VALUES(?,?) ON CONFLICT(day,model) DO NOTHING').run(day, model);
  const sets = Object.keys(f).map((k) => `${k}=${k}+?`).join(','); db.prepare(`UPDATE hn_gemini_log SET ${sets} WHERE day=? AND model=?`).run(...Object.values(f), day, model);
}
const today = () => db.prepare('SELECT model, calls, ok, limited, errors, in_tok, out_tok FROM hn_gemini_log WHERE day=?').all(quotaDay());
const okToday = () => today().reduce((a, r) => a + r.ok, 0);
const exhausted = (model) => S('headnote_gemini_out_' + model, '') === quotaDay();
const models = () => [...new Set([S('headnote_gemini_model', '') || P.modelOf('gemini', 'strong'), S('headnote_gemini_fallback', '1') === '1' ? P.modelOf('gemini', 'fast') : ''].filter(Boolean))];
const isDaily = (e) => /per\s*day|perday|daily/i.test(String(e.detail || '') + ' ' + String(e.message || ''));

async function ask(model, system, user) {
  const res = await P.callGemini({ system, max_tokens: 16000, messages: [{ role: 'user', content: user }] }, model, { timeoutMs: 170000 });
  const u = res.usage || {}; log(model, { calls: 1, in_tok: u.input_tokens || 0, out_tok: u.output_tokens || 0 });
  try { db.prepare('INSERT INTO ai_usage(tenant_id,feature,in_tok,out_tok,provider,model,cost_usd) VALUES (?,?,?,?,?,?,?)').run(0, 'headnote-gemini', u.input_tokens || 0, u.output_tokens || 0, 'gemini', model, P.costUsd('gemini', u)); } catch (e) { /* usage table optional */ }
  return AI.textOf(res);
}
// a very long judgment is read in parts (split at paragraph starts); notes from each part keep the original paragraph numbers
function parts(body, size) {
  const out = []; let i = 0; while (i < body.length) { let end = Math.min(body.length, i + size); if (end < body.length) { const k = body.lastIndexOf('\n', end); if (k > i + size / 2) end = k; } out.push(body.slice(i, end)); i = end; }
  return out;
}
async function draftOnce(model, doc, extra) {
  const head = `Judgment (court: ${doc.court_name || doc.court || ''}; stored title: ${doc.title || ''}; stored date: ${doc.decision_date || ''}; stored case number: ${doc.case_no || ''}; stored bench: ${doc.judge || ''}).`;
  let text = String(doc.body); const lim = LIMIT();
  if (text.length > lim) {
    const notes = [];
    for (const [k, part] of parts(text, lim).entries()) {
      const t = await ask(model, 'You read one part of a long Indian judgment and list, in your own words, each finding or holding in it with the judgment\'s own paragraph numbers in square brackets. Plain text only.', `${head}\nPart ${k + 1}:\n\n${part}`);
      notes.push(`Part ${k + 1} notes:\n${t}`);
    }
    text = text.slice(0, 60000) + '\n\n[The rest of the judgment is summarised below in notes that keep its paragraph numbers.]\n\n' + notes.join('\n\n');
  }
  const t = await ask(model, HN.SYSTEM, `${head}\n\n${text}\n\nReturn JSON in exactly this shape:\n${HN.SHAPE}${extra || ''}`);
  return HN.parseJson(t);
}

// ---------- local first (owner 15.12.2026) ----------
// 1. the local model on the Mac mini (pulled through routes/hnlocal.js) writes a first headnote and lists Acts and sections -> status 'local-done'
// 2. Gemini corrects and refines it against the judgment; the result passes check() and is saved as the headnote
// 3. if Gemini is out of quota, not switched on, has no key, errors or fails the checks twice, the local draft is saved alone when it passes check()
// Claude does not intervene (owner: headnotes are decided by the local model and Gemini); set headnote_claude_check=1 to bring the old Claude step back.
const claudeCheck = () => S('headnote_claude_check', '0') === '1';
const localSeen = () => parseInt(S('hnlocal_seen', '0'), 10) || 0;
const localActive = () => Date.now() - localSeen() < 20 * 60 * 1000; // the Mac tab asked for work in the last 20 minutes
const STAT = () => require('./statutes');
function withStatutes(j, doc) { const o = JSON.parse(JSON.stringify(j)); try { o.statutes = STAT().merge(o.statutes, doc && doc.body); } catch (e) { /* keep the model's list */ } return o; }
// store the finished headnote (or, with the Claude step on, keep it as a draft for the checker)
const claudeReview = () => S('headnote_claude_review', '0') === '1'; // owner 15.12.2026 13:30: Gemini off; the local draft is always checked and finalised by Claude
const claudeFallback = () => S('headnote_claude_fallback', '1') === '1'; // owner 15.12.2026: when Gemini is busy or fails, Claude checks and finalises
function publish(q, j, doc, official, provider, model, viaClaude) {
  const data = withStatutes(j, doc);
  if (claudeCheck() || viaClaude) { db.prepare("INSERT OR REPLACE INTO hn_drafts(folder,doc_id,data,model,checks,status,created_at) VALUES(?,?,?,?,?,'draft-gemini',CURRENT_TIMESTAMP)").run(q.folder, q.doc_id, JSON.stringify(data), model, 'passed'); putBack(q, 'draft-gemini'); return 'draft'; }
  HN.accept(q.folder, q.doc_id, data, official, provider);
  db.prepare("UPDATE hn_drafts SET status='final', reviewed_at=datetime('now'), review_note=? WHERE folder=? AND doc_id=?").run(provider, q.folder, q.doc_id);
  if (provider === 'local') addLane(q.folder, q.doc_id);
  return 'final';
}
// a published local note is refined later: landmarks (priority 12 or more) by Claude, the rest by Gemini - separate lists, no double checking
function addLane(folder, id) {
  const f = HN.key(folder); const pr = (db.prepare('SELECT priority p FROM judgment_queue WHERE folder=? AND doc_id=?').get(f, String(id)) || {}).p || 0;
  db.prepare('INSERT OR IGNORE INTO hn_refine(folder,doc_id,lane) VALUES(?,?,?)').run(f, String(id), pr >= 12 ? 'claude' : 'gemini');
}
const localDraft = (q) => { const r = db.prepare("SELECT data, model FROM hn_drafts WHERE folder=? AND doc_id=? AND status IN ('draft-local')").get(q.folder, q.doc_id); if (!r) return null; try { return { j: JSON.parse(r.data), model: r.model }; } catch (e) { return null; } };
const REFINE = (first, errs) => '\n\nA first headnote was written by a local model (JSON below). Check every statement against the judgment, correct anything wrong, remove anything the judgment does not say, put the Act and section in the catchwords, keep the Held part short (rule first, then application), and cite in [ ] only the paragraphs that carry the holding. Add any Act or section the first draft missed and fix wrong ones. Return the final JSON in the same shape.\nFIRST DRAFT:\n' + JSON.stringify(first) + (errs && errs.length ? '\n\nYour previous answer failed these checks; correct every point:\n- ' + errs.join('\n- ') : '');
const geminiReady = () => on() && getDoc && P.keyOf('gemini') && okToday() < dailyCap() && Date.now() >= (parseInt(S('headnote_gemini_next_at', '0'), 10) || 0) && models().some((m) => !exhausted(m));

// finish one queued item whose local draft exists: Gemini refine when it can, else the local draft alone
async function finishLocal(q, aloneOnly) {
  const ld = localDraft(q); const d = await getDoc('kn' + q.folder, q.doc_id).catch(() => null);
  if (!ld || !d || !d.body) { putBack(q, 'queued', 'local draft or text missing'); return { requeued: true }; }
  const doc = { ...d, folder: q.folder, doc_id: q.doc_id }; const official = parseHeadnote(d); ld.j = autofix(ld.j, doc);
  const localOk = () => check(ld.j, doc, official).length === 0;
  // Claude checks by hand: landmarks (priority 12 or more), benches of three or more judges, an unknown bench, and one in twenty of the rest as a sample
  const needsClaude = () => {
    const pr = (db.prepare('SELECT priority p FROM judgment_queue WHERE folder=? AND doc_id=?').get(q.folder, q.doc_id) || {}).p || 0;
    const nb = Array.isArray(ld.j.bench) ? ld.j.bench.filter(Boolean).length : 0;
    return pr >= 12 || nb === 0 || nb >= 3 || (parseInt(String(q.doc_id), 10) || 0) % 20 === 0;
  };
  const aloneOrWait = (why) => {
    if (localOk() && !claudeReview()) { publish(q, ld.j, doc, official, 'local', ld.model); return { final: 'local-alone', why }; }
    if (localOk() && claudeReview() && !needsClaude()) { publish(q, ld.j, doc, official, 'local', ld.model); return { final: 'local-checked', why }; } // owner 15.12.2026: one or two judges publish after the server checks
    if (localOk() && claudeReview()) { publish(q, ld.j, doc, official, 'local', ld.model, true); putBack(q, 'draft-gemini', 'local draft waits for the Claude check'); return { claude: true, why }; }
    if (claudeFallback()) { publish(q, ld.j, doc, official, 'local', ld.model, true); putBack(q, 'draft-gemini', ('cannot be repaired automatically (' + check(ld.j, doc, official).join(' | ') + '); ' + why).slice(0, 900)); return { claude: true, why }; }
    const t = db.prepare('UPDATE judgment_queue SET tries=tries+1 WHERE folder=? AND doc_id=? RETURNING tries').get(q.folder, q.doc_id).tries;
    putBack(q, t >= 4 ? 'failed' : 'local-weak', ('local draft fails checks (' + check(ld.j, doc, official).join(' | ') + '); ' + why).slice(0, 900)); return { weak: true, why };
  };
  if (aloneOnly || !geminiReady()) return aloneOrWait(aloneOnly ? 'backlog: automatic route' : 'Gemini not available');
  const model = models().find((m) => !exhausted(m));
  try {
    let j = autofix(await draftOnce(model, doc, REFINE(ld.j)), doc); let errs = check(j, doc, official);
    if (errs.length) { j = autofix(await draftOnce(model, doc, REFINE(ld.j, errs)), doc); errs = check(j, doc, official); }
    if (errs.length) { log(model, { errors: 1 }); return aloneOrWait('Gemini failed checks: ' + errs.join(' | ')); }
    // keep the local model's statutes too (merge adds what the judgment text confirms)
    j.statutes = [...(Array.isArray(j.statutes) ? j.statutes : []), ...(Array.isArray(ld.j.statutes) ? ld.j.statutes : [])];
    log(model, { ok: 1 }); W('headnote_gemini_streak', '0');
    // owner 16.12.2026 00:16: what Gemini finalises is published without a second Claude check, landmarks included
    publish(q, j, doc, official, 'local+gemini', model); return { final: 'local+gemini' };
  } catch (e) {
    if (e.httpStatus === 429) { log(model, { limited: 1 }); const streak = (parseInt(S('headnote_gemini_streak', '0'), 10) || 0) + 1; W('headnote_gemini_streak', String(streak)); if (isDaily(e) || streak >= 3) { W('headnote_gemini_out_' + model, quotaDay()); W('headnote_gemini_streak', '0'); } W('headnote_gemini_next_at', String(Date.now() + 2 * 60 * 1000)); }
    else { log(model, { errors: 1 }); W('headnote_gemini_next_at', String(Date.now() + 5 * 60 * 1000)); }
    W('headnote_gemini_last_error', (new Date().toISOString().slice(0, 16) + ' ' + String(e.detail || e.message || e)).slice(0, 300));
    const hard = (e.httpStatus === 429 && (isDaily(e) || exhausted(model))) || e.httpStatus === 400 || e.httpStatus === 401 || e.httpStatus === 403;
    const tries = db.prepare('UPDATE judgment_queue SET tries=tries+1 WHERE folder=? AND doc_id=? RETURNING tries').get(q.folder, q.doc_id).tries;
    if (!hard && tries < 3) { putBack(q, 'local-done', 'Gemini busy, will retry'); return { retry: true }; } // a one-minute rate limit is not an outage
    return aloneOrWait('Gemini error: ' + String(e.detail || e.message || e).slice(0, 120)); // "if gemini does not work, let the local model do it alone"
  }
}
// parked drafts (waiting for a check) are uploaded: a local draft as 'local' (then refined later), a Gemini draft as 'local+gemini' (final, no Claude check)
async function publishWaiting(limit) {
  if (claudeCheck()) return 0; // the older flow keeps its drafts for Claude
  const rows = db.prepare("SELECT h.folder, h.doc_id, h.data, h.model FROM hn_drafts h JOIN judgment_queue q ON q.folder=h.folder AND q.doc_id=h.doc_id AND q.status='draft-gemini' WHERE h.status='draft-gemini' OR (h.status='reviewing' AND h.leased_at < datetime('now','-30 minutes')) LIMIT ?").all(limit);
  let n = 0;
  for (const r of rows) {
    try {
      const d = await getDoc('kn' + r.folder, r.doc_id).catch(() => null); if (!d || !d.body) continue;
      const doc = { ...d, folder: r.folder, doc_id: r.doc_id }; const official = parseHeadnote(d); const j = autofix(JSON.parse(r.data), doc);
      if (check(j, doc, official).length) continue; // does not pass: stays for Claude to write
      const local = /^local/.test(String(r.model || '')); const q = { folder: r.folder, doc_id: r.doc_id };
      publish(q, j, doc, official, local ? 'local' : 'local+gemini', r.model); n++;
    } catch (e) { /* leave it parked */ }
  }
  return n;
}
async function refineGemini(r) {
  const mark = (st) => db.prepare("UPDATE hn_refine SET status=?, done_at=datetime('now') WHERE folder=? AND doc_id=?").run(st, r.folder, r.doc_id);
  const cur = HN.get(r.folder, r.doc_id); const d = await getDoc('kn' + r.folder, r.doc_id).catch(() => null);
  if (!cur || !d || !d.body) { mark('skip'); return true; }
  const doc = { ...d, folder: r.folder, doc_id: r.doc_id }; const official = parseHeadnote(d); const model = models().find((m) => !exhausted(m)); if (!model) return false;
  try {
    let j = autofix(await draftOnce(model, doc, REFINE(cur)), doc); let errs = check(j, doc, official);
    if (errs.length) { j = autofix(await draftOnce(model, doc, REFINE(cur, errs)), doc); errs = check(j, doc, official); }
    if (errs.length) { log(model, { errors: 1 }); mark('kept'); return true; } // the local note stays
    j.statutes = [...(Array.isArray(j.statutes) ? j.statutes : []), ...(Array.isArray(cur.statutes) ? cur.statutes : [])];
    log(model, { ok: 1 }); W('headnote_gemini_streak', '0');
    try { HN.accept(r.folder, r.doc_id, withStatutes(j, doc), official, 'local+gemini'); mark('done'); } catch (e) { mark('kept'); }
    return true;
  } catch (e) {
    if (e.httpStatus === 429) { log(model, { limited: 1 }); const streak = (parseInt(S('headnote_gemini_streak', '0'), 10) || 0) + 1; W('headnote_gemini_streak', String(streak)); if (isDaily(e) || streak >= 3) { W('headnote_gemini_out_' + model, quotaDay()); W('headnote_gemini_streak', '0'); } W('headnote_gemini_next_at', String(Date.now() + 2 * 60 * 1000)); }
    else { log(model, { errors: 1 }); W('headnote_gemini_next_at', String(Date.now() + 5 * 60 * 1000)); }
    W('headnote_gemini_last_error', (new Date().toISOString().slice(0, 16) + ' ' + String(e.detail || e.message || e)).slice(0, 300));
    return false;
  }
}
// local drafts waiting: with Gemini ready one at a time; without it, all of them are finalised from the local draft
async function drainLocal() {
  if (S('hn_policy_claude_review', '') !== '1') { // one-time (15.12.2026 13:30): Gemini switched off, local drafts go to Claude for the check
    W('hn_policy_claude_review', '1'); W('headnote_gemini', '0'); W('headnote_claude_review', '1');
  }
  if (S('hn_policy_gemini_back', '') !== '1') { W('hn_policy_gemini_back', '1'); W('headnote_gemini', '1'); }
  if (S('hn_policy_requeue_waiting3', '') !== '1') { // owner 16.12.2026: local drafts waiting for the Claude check go to Gemini to finalise
    W('hn_policy_requeue_waiting3', '1');
    db.prepare("UPDATE hn_drafts SET status='draft-local', leased_at=NULL WHERE status IN ('draft-gemini','reviewing') AND model LIKE 'local%' AND EXISTS(SELECT 1 FROM judgment_queue q WHERE q.folder=hn_drafts.folder AND q.doc_id=hn_drafts.doc_id AND q.status='draft-gemini')").run();
    db.prepare("UPDATE judgment_queue SET status='local-done', tries=0, leased_at=NULL WHERE status='draft-gemini' AND EXISTS(SELECT 1 FROM hn_drafts h WHERE h.folder=judgment_queue.folder AND h.doc_id=judgment_queue.doc_id AND h.status='draft-local')").run();
  } // owner 16.12.2026 00:08: use Gemini also and share the work
  if (S('hn_autofix_revived2', '') !== '1') {
    W('hn_autofix_revived2', '1');
    db.prepare("UPDATE judgment_queue SET status='local-done', tries=0, leased_at=NULL WHERE status IN ('local-weak','failed','draft-gemini') AND note LIKE '%cannot be repaired%' OR (status IN ('local-weak','failed') AND EXISTS(SELECT 1 FROM hn_drafts h WHERE h.folder=judgment_queue.folder AND h.doc_id=judgment_queue.doc_id AND h.status='draft-local'))").run();
  }
  // one-time (15.12.2026): drafts parked only because of things autofix now repairs go back to the finishing step
  if (S('hn_autofix_revived', '') !== '1') {
    W('hn_autofix_revived', '1');
    db.prepare("UPDATE judgment_queue SET status='local-done', tries=0, leased_at=NULL WHERE status IN ('local-weak','failed') AND EXISTS(SELECT 1 FROM hn_drafts h WHERE h.folder=judgment_queue.folder AND h.doc_id=judgment_queue.doc_id AND h.status='draft-local')").run();
  }
  db.prepare("UPDATE judgment_queue SET status='queued' WHERE status='ldrafting' AND leased_at < datetime('now','-30 minutes')").run();
  db.prepare("UPDATE judgment_queue SET status='local-done' WHERE status='gfinishing' AND leased_at < datetime('now','-30 minutes')").run();
  // owner 16.12.2026 09:41: one-time - local drafts are uploaded at once; Claude no longer holds them back
  if (S('hn_policy_publish_first', '') !== '1') {
    W('hn_policy_publish_first', '1'); W('headnote_claude_review', '0'); W('headnote_claude_check', '0'); W('headnote_gemini', '1');
    db.prepare("INSERT OR IGNORE INTO hn_refine(folder,doc_id,lane) SELECT n.folder, n.doc_id, CASE WHEN COALESCE(q.priority,0) >= 12 THEN 'claude' ELSE 'gemini' END FROM judgment_notes n LEFT JOIN judgment_queue q ON q.folder=n.folder AND q.doc_id=n.doc_id WHERE n.provider='local'").run();
  }
  let n = 0;
  n += await publishWaiting(40); // drafts that were parked for a check go live now
  for (let i = 0; i < 60; i++) { // every finished local draft is published after the server checks
    const q = db.prepare("SELECT folder, doc_id FROM judgment_queue WHERE status='local-done' ORDER BY priority DESC, added_at LIMIT 1").get(); if (!q) break;
    db.prepare("UPDATE judgment_queue SET status='gfinishing', leased_at=datetime('now') WHERE folder=? AND doc_id=?").run(q.folder, q.doc_id);
    try { await finishLocal(q, true); n++; } catch (e) { putBack(q, 'local-done', String(e.message || e).slice(0, 200)); break; }
  }
  // Gemini's own list: published local notes (not landmarks) are refined and replaced; Claude is not asked to check them
  for (let i = 0; i < 3 && geminiReady(); i++) {
    const r = db.prepare("SELECT folder, doc_id FROM hn_refine WHERE lane='gemini' AND status='pending' ORDER BY added_at LIMIT 1").get(); if (!r) break;
    try { if (!(await refineGemini(r))) break; n++; } catch (e) { console.error('hn refine', e.message); break; }
  }
  return n;
}


// ---------- headnote campaign (owner 15.12.2026) ----------
// 1) landmark judgments of the Supreme Court and the Calcutta High Court first; 2) then every judgment of those courts year by year, 2026 down to 2016, newest first.
// It only tops the local queue up (never more than 40 waiting), so the Mac worker is never starved and the VPS never holds a long list. Progress is kept in the setting hn_camp_state.
const CAMP_COURTS = ['SC', 'CalHC']; const CAMP_LAST_YEAR = 2016; const CAMP_Q = ['the', 'court', 'appeal', 'petition', 'order'];
const campState = () => { try { return JSON.parse(S('hn_camp_state', '') || 'null') || { phase: 'landmarks', year: 2026, ci: 0, qi: 0, off: 0, queued: 0, landmarks: 0 }; } catch (e) { return { phase: 'landmarks', year: 2026, ci: 0, qi: 0, off: 0, queued: 0, landmarks: 0 }; } };
const campSave = (st) => W('hn_camp_state', JSON.stringify(st));
let SCC = null; const searchClient = () => SCC || (SCC = require('./searchclient')({ store: { get: () => S('search_backend', 'old'), set: (m) => W('search_backend', m) } }));
const courtCode = (c) => { const x = String(c || ''); return /^sc$|supreme/i.test(x) ? 'SC' : /cal/i.test(x) ? 'CalHC' : ''; };
async function engineGet(path, qs) {
  const base = String(process.env.KC_ENGINE_URL || process.env.ENGINE_URL || 'http://vlengine:3210').replace(/\/+$/, '');
  const r = await fetch(base + path + (qs ? '?' + new URLSearchParams(qs) : ''), { signal: AbortSignal.timeout(15000), headers: { accept: 'application/json', 'x-api-key': process.env.KC_ENGINE_TOKEN || process.env.ENGINE_TOKEN || process.env.KC_API_KEY || '' } });
  if (!r.ok) throw new Error('engine ' + r.status); return r.json();
}
async function campaign() {
  if (S('hn_camp_on', '1') !== '1') return 0;
  const queued = db.prepare("SELECT count(*) c FROM judgment_queue WHERE status='queued'").get().c; if (queued >= 40) return 0;
  const st = campState(); if (st.phase === 'done') return 0; let added = 0;
  try {
    if (st.phase === 'landmarks') {
      const j = await engineGet('/v1/landmarks', { limit: '1000' }); const items = (j.items || j.results || j || []).filter(Boolean);
      for (const r of items) { const f = courtCode(r.court || r.folder); if (!f || !r.id || HN.get(f, r.id)) continue; HN.enqueue(f, r.id, 12); added++; }
      st.phase = 'years'; st.landmarks = added; st.queued += added; campSave(st); return added;
    }
    for (let page = 0; page < 3 && added < 30; page++) {
      if (st.year < CAMP_LAST_YEAR) { st.phase = 'done'; break; }
      const court = CAMP_COURTS[st.ci];
      const j = await searchClient().search(new URLSearchParams({ q: CAMP_Q[st.qi], limit: '30', offset: String(st.off), sort: 'date', courts: court, year_from: String(st.year), year_to: String(st.year) }));
      const rows = (j.results || []).filter((h) => h && h.id);
      if (!rows.length) { // this court-year is finished (or this query matches nothing): try the next query once, then the next court, then the previous year
        if (st.off === 0 && st.qi < CAMP_Q.length - 1 && !st.hit) { st.qi++; continue; }
        st.off = 0; st.qi = 0; st.hit = false; st.ci++; if (st.ci >= CAMP_COURTS.length) { st.ci = 0; st.year--; } continue;
      }
      st.hit = true; for (const h of rows) { const f = HN.key(h.folder || court); if (HN.get(f, h.id)) continue; HN.enqueue(f, h.id, 10); added++; }
      st.off += rows.length; if (rows.length < 30) { st.off = 0; st.qi = 0; st.hit = false; st.ci++; if (st.ci >= CAMP_COURTS.length) { st.ci = 0; st.year--; } }
    }
    st.queued += added; campSave(st);
  } catch (e) { st.err = String(e.message || e).slice(0, 120); campSave(st); }
  return added;
}
const campaignState = () => ({ ...campState(), on: S('hn_camp_on', '1') === '1' });

// ---------- the worker ----------
let running = false; let getDoc = null; let parseHeadnote = () => '';
function leaseOne() {
  const r = db.prepare("SELECT folder, doc_id FROM judgment_queue WHERE (status='queued' AND ?) OR status='localfail' OR (status='gdrafting' AND leased_at < datetime('now','-30 minutes')) OR (status='gfinishing' AND leased_at < datetime('now','-30 minutes')) ORDER BY priority DESC, added_at LIMIT 1").get(localActive() ? 0 : 1);
  if (r) db.prepare("UPDATE judgment_queue SET status='gdrafting', leased_at=datetime('now') WHERE folder=? AND doc_id=?").run(r.folder, r.doc_id);
  return r;
}
const putBack = (q, status, note) => db.prepare('UPDATE judgment_queue SET status=?, note=? WHERE folder=? AND doc_id=?').run(status, note || null, q.folder, q.doc_id);
async function tick() {
  hourlySnapshot();
  if (running || !getDoc) return { idle: true };
  running = true; try { await campaign().catch(() => 0); const n = await drainLocal(); if (n) return { drained: n }; } catch (e) { console.error('hndraft local', e.message); } finally { running = false; }
  if (!on() || !P.keyOf('gemini')) return { idle: true };
  if (okToday() >= dailyCap()) return { idle: true, cap: true };
  if (Date.now() < (parseInt(S('headnote_gemini_next_at', '0'), 10) || 0)) return { idle: true, wait: true };
  const model = models().find((m) => !exhausted(m)); if (!model) return { idle: true, quota: true };
  running = true; let q = null;
  try {
    q = leaseOne(); if (!q) return { idle: true, empty: true };
    let d = null; try { d = await getDoc('kn' + q.folder, q.doc_id); } catch (e) { d = null; }
    if (!d || !d.body || String(d.body).length < 400) { putBack(q, 'skipped', 'no text'); return { skipped: true }; }
    const doc = { ...d, folder: q.folder, doc_id: q.doc_id }; const official = parseHeadnote(d);
    let j = await draftOnce(model, doc); let errs = check(j, doc, official);
    if (errs.length) { j = await draftOnce(model, doc, '\n\nYour previous answer failed these checks; correct every point:\n- ' + errs.join('\n- ')); errs = check(j, doc, official); }
    if (errs.length) { log(model, { errors: 1 }); putBack(q, claudeCheck() ? 'claude' : 'failed', ('Gemini draft failed checks: ' + errs.join(' | ')).slice(0, 900)); return { handed: true, errs }; }
    const how = publish(q, j, doc, official, 'gemini', model);
    log(model, { ok: 1 }); W('headnote_gemini_streak', '0'); return how === 'draft' ? { drafted: true } : { drafted: true, final: true };
  } catch (e) {
    if (q) putBack(q, 'queued');
    if (e.httpStatus === 429) {
      log(model, { limited: 1 }); const streak = (parseInt(S('headnote_gemini_streak', '0'), 10) || 0) + 1; W('headnote_gemini_streak', String(streak));
      if (isDaily(e) || streak >= 3) { W('headnote_gemini_out_' + model, quotaDay()); W('headnote_gemini_streak', '0'); }
      W('headnote_gemini_next_at', String(Date.now() + 2 * 60 * 1000));
    } else { log(model, { errors: 1 }); W('headnote_gemini_next_at', String(Date.now() + 5 * 60 * 1000)); }
    W('headnote_gemini_last_error', (new Date().toISOString().slice(0, 16) + ' ' + String(e.detail || e.message || e)).slice(0, 300));
    return { error: true };
  } finally { running = false; }
}

// ---------- the checker's side ----------
function leaseDraft() {
  const r = db.prepare("SELECT folder, doc_id, data, model, created_at FROM hn_drafts WHERE status='draft-gemini' OR (status='reviewing' AND leased_at < datetime('now','-30 minutes')) ORDER BY created_at LIMIT 1").get();
  if (r) { db.prepare("UPDATE hn_drafts SET status='reviewing', leased_at=datetime('now') WHERE folder=? AND doc_id=?").run(r.folder, r.doc_id); return r; }
  // Claude's own list: landmark notes already published from the local model; they stay live until Claude approves, corrects or rewrites them
  const l = db.prepare("SELECT f.folder, f.doc_id, n.data FROM hn_refine f JOIN judgment_notes n ON n.folder=f.folder AND n.doc_id=f.doc_id LEFT JOIN judgment_queue q ON q.folder=f.folder AND q.doc_id=f.doc_id WHERE f.lane='claude' AND f.status='pending' ORDER BY COALESCE(q.priority,0) DESC, f.added_at LIMIT 1").get();
  if (!l) return r;
  db.prepare("INSERT OR REPLACE INTO hn_drafts(folder,doc_id,data,model,checks,status,created_at,leased_at) VALUES(?,?,?,?,?,'reviewing',CURRENT_TIMESTAMP,datetime('now'))").run(l.folder, l.doc_id, l.data, 'local-live', 'published');
  return { folder: l.folder, doc_id: l.doc_id, data: l.data, model: 'local-live', created_at: '' };
}
const draftOf = (folder, id) => db.prepare('SELECT * FROM hn_drafts WHERE folder=? AND doc_id=?').get(HN.key(folder), String(id));
const setDraft = (folder, id, status, note) => db.prepare("UPDATE hn_drafts SET status=?, review_note=?, reviewed_at=datetime('now') WHERE folder=? AND doc_id=?").run(status, note || null, HN.key(folder), String(id));
// action: approve (draft as it is) | correct (corrected JSON) | rewrite (Claude's own headnote) | reject (Claude writes it later)
function review(folder, id, action, data, doc, official, note) {
  const dr = draftOf(folder, id); if (!dr) throw Object.assign(new Error('No Gemini draft for this judgment.'), { status: 404 });
  if (action === 'reject') { setDraft(folder, id, 'rejected', note); db.prepare("UPDATE judgment_queue SET status='claude', note=? WHERE folder=? AND doc_id=?").run(('Gemini draft rejected: ' + (note || '')).slice(0, 900), HN.key(folder), String(id)); return { rejected: true }; }
  const j = action === 'approve' ? JSON.parse(dr.data) : data;
  if (!['approve', 'correct', 'rewrite'].includes(action)) throw Object.assign(new Error('action: approve | correct | rewrite | reject'), { status: 400 });
  if (doc) { const errs = check(j, { ...doc, folder: HN.key(folder), doc_id: String(id) }, official); if (errs.length) throw Object.assign(new Error('Checks failed: ' + errs.join(' | ')), { status: 422 }); }
  const lv = /^local/.test(String(dr.model || '')); // a note that started with the local model
  const prov = { approve: lv ? 'local+claude-checked' : 'gemini+claude-checked', correct: lv ? 'local+claude-corrected' : 'gemini+claude-corrected', rewrite: 'claude-session' }[action];
  const saved = HN.accept(folder, id, j, official, prov); setDraft(folder, id, { approve: 'approved', correct: 'corrected', rewrite: 'rewritten' }[action], note);
  db.prepare("UPDATE hn_refine SET status='done', done_at=datetime('now') WHERE folder=? AND doc_id=?").run(HN.key(folder), String(id));
  return { saved: true, data: saved };
}
function status() {
  const drafts = {}; for (const r of db.prepare('SELECT status, count(*) n FROM hn_drafts GROUP BY status').all()) drafts[r.status] = r.n;
  return { on: on(), key: !!P.keyOf('gemini'), models: models().map((m) => ({ model: m, out_today: exhausted(m) })), day: quotaDay(), today: today(), cap: dailyCap(),
    last_error: S('headnote_gemini_last_error', ''), drafts, week: db.prepare("SELECT day, sum(calls) calls, sum(ok) ok, sum(limited) limited FROM hn_gemini_log GROUP BY day ORDER BY day DESC LIMIT 7").all() };
}
// ---------- reports for Super Admin (owner 16.12.2026: hourly report, engines working and their output) ----------
function engineReport() {
  const one = (sql, ...a) => { try { return db.prepare(sql).get(...a).n || 0; } catch (e) { return 0; } };
  const grp = (sql) => { const o = {}; try { for (const r of db.prepare(sql).all()) o[r.k || 'none'] = r.n; } catch (e) { /* */ } return o; };
  const gl = today(); const st = status();
  const hr = (like) => one("SELECT count(*) n FROM judgment_notes WHERE provider LIKE ? AND created_at >= datetime('now','-1 hour')", like);
  const eng = [];
  eng.push({ name: 'Local AI (Mac mini)', role: 'writes the first headnote and uploads it', working: localActive(), total: one("SELECT count(*) n FROM judgment_notes WHERE provider LIKE 'local%'"), hour: hr('local%'), note: localActive() ? 'drafting' : 'no request from the Mac tab in 20 minutes' });
  for (const m of models()) {
    const g = gl.find((x) => x.model === m) || {}; const out = exhausted(m);
    eng.push({ name: 'Gemini ' + m.replace(/^gemini-/, ''), role: 'refines published notes (own list)', working: on() && !out, total: g.ok || 0, hour: null, calls_today: g.calls || 0, errors_today: g.errors || 0, note: out ? 'daily quota used up' : (on() ? 'ready' : 'switched off') });
  }
  const lastClaude = (db.prepare("SELECT max(reviewed_at) t FROM hn_drafts WHERE status IN ('approved','corrected','rewritten')").get() || {}).t || '';
  const cl = lastClaude && (Date.now() - Date.parse(lastClaude.replace(' ', 'T') + 'Z')) < 90 * 60 * 1000;
  eng.push({ name: 'Claude (checks and rewrites)', role: 'landmarks list, separate from Gemini', working: !!cl, total: one("SELECT count(*) n FROM judgment_notes WHERE provider LIKE '%claude%'"), hour: hr('%claude%'), note: cl ? 'reviewing' : 'last review ' + (lastClaude || 'none') });
  const lanes = {}; try { for (const r of db.prepare('SELECT lane, status, count(*) n FROM hn_refine GROUP BY lane, status').all()) (lanes[r.lane] = lanes[r.lane] || {})[r.status] = r.n; } catch (e) { /* */ }
  return { at: new Date().toISOString(), engines: eng, working: eng.filter((e) => e.working).length, total: one('SELECT count(*) n FROM judgment_notes'), by_provider: grp('SELECT provider k, count(*) n FROM judgment_notes GROUP BY provider'),
    by_court: grp("SELECT folder k, count(*) n FROM judgment_notes GROUP BY folder"), queue: grp('SELECT status k, count(*) n FROM judgment_queue GROUP BY status'), lanes, mac_yield: Number(AI.getS(0, 'hn_mac_yield', '1')) || 0, gemini: { out: st.models.filter((m) => m.out_today).map((m) => m.model) } };
}
function hourlySnapshot() {
  const h = new Date().toISOString().slice(0, 13);
  try { if (!db.prepare('SELECT 1 FROM hn_hourly WHERE hour=?').get(h)) db.prepare('INSERT OR IGNORE INTO hn_hourly(hour,data) VALUES(?,?)').run(h, JSON.stringify(engineReport())); } catch (e) { console.error('hn hourly', e.message); }
}
const hourly = (n) => db.prepare('SELECT hour, data FROM hn_hourly ORDER BY hour DESC LIMIT ?').all(n || 48).map((r) => { try { return { hour: r.hour, ...JSON.parse(r.data) }; } catch (e) { return { hour: r.hour }; } });
function startWorker(opts) {
  getDoc = opts.getDoc; parseHeadnote = opts.parseHeadnote || parseHeadnote;
  const run = () => tick().catch((e) => console.error('hndraft', e.message));
  const t = setInterval(run, (parseInt(S('headnote_gemini_every_s', '150'), 10) || 150) * 1000); t.unref && t.unref(); setTimeout(run, 90000).unref();
}
const configure = (opts) => { getDoc = opts.getDoc; parseHeadnote = opts.parseHeadnote || parseHeadnote; };
module.exports = { engineReport, hourly, hourlySnapshot, publishWaiting, refineGemini, campaign, campaignState, autofix, publish, finishLocal, drainLocal, localActive, geminiReady, check, paraNumbers, citedParas, words, tick, leaseDraft, draftOf, review, status, startWorker, configure, quotaDay, on };
