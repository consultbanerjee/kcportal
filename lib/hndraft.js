'use strict';
// Gemini drafts, Claude checks (owner 11.12.2026). A server worker asks Gemini (the firm's own Google key, inside its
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

const S = (k, d) => AI.getS(0, k, d); const W = (k, v) => AI.setS(0, k, v);
const on = () => S('headnote_gemini', '1') === '1';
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
  return set.size >= 3 ? set : new Set();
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
    if (!cites.length) errs.push('Each holding must be followed by the judgment paragraph numbers it rests on, in [ ].');
  }
  const off = [official, HN.refGet(doc && doc.folder, doc && doc.doc_id)].filter(Boolean).join('\n');
  if (off) { const c = HN.copied(hn, off); if (c > 0.05) errs.push(`The headnote repeats an existing headnote (${Math.round(c * 100)}% of 10-word runs). Write it entirely in your own words.`); }
  const empty = (v) => !v || (Array.isArray(v) ? !v.filter((x) => String(x || '').trim()).length : !String(v).trim());
  if (doc && String(doc.judge || '').trim() && empty(j.bench)) errs.push('"bench" is empty but the judgment header names the judges.');
  if (doc && String(doc.decision_date || '').trim() && empty(j.date_of_judgment)) errs.push('"date_of_judgment" is empty but the judgment gives the date.');
  if (doc && String(doc.case_no || '').trim() && empty(j.case_number)) errs.push('"case_number" is empty but the judgment gives the case number.');
  return errs;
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

// ---------- the worker ----------
let running = false; let getDoc = null; let parseHeadnote = () => '';
function leaseOne() {
  const r = db.prepare("SELECT folder, doc_id FROM judgment_queue WHERE status='queued' OR (status='gdrafting' AND leased_at < datetime('now','-30 minutes')) ORDER BY priority DESC, added_at LIMIT 1").get();
  if (r) db.prepare("UPDATE judgment_queue SET status='gdrafting', leased_at=datetime('now') WHERE folder=? AND doc_id=?").run(r.folder, r.doc_id);
  return r;
}
const putBack = (q, status, note) => db.prepare('UPDATE judgment_queue SET status=?, note=? WHERE folder=? AND doc_id=?').run(status, note || null, q.folder, q.doc_id);
async function tick() {
  if (running || !on() || !getDoc || !P.keyOf('gemini')) return { idle: true };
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
    if (errs.length) { log(model, { errors: 1 }); putBack(q, 'claude', ('Gemini draft failed checks: ' + errs.join(' | ')).slice(0, 900)); return { handed: true, errs }; }
    const data = JSON.parse(JSON.stringify(j));
    db.prepare("INSERT OR REPLACE INTO hn_drafts(folder,doc_id,data,model,checks,status,created_at) VALUES(?,?,?,?,?,'draft-gemini',CURRENT_TIMESTAMP)").run(q.folder, q.doc_id, JSON.stringify(data), model, 'passed');
    putBack(q, 'draft-gemini'); log(model, { ok: 1 }); W('headnote_gemini_streak', '0'); return { drafted: true };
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
  if (r) db.prepare("UPDATE hn_drafts SET status='reviewing', leased_at=datetime('now') WHERE folder=? AND doc_id=?").run(r.folder, r.doc_id);
  return r;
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
  const prov = { approve: 'gemini+claude-checked', correct: 'gemini+claude-corrected', rewrite: 'claude-session' }[action];
  const saved = HN.accept(folder, id, j, official, prov); setDraft(folder, id, { approve: 'approved', correct: 'corrected', rewrite: 'rewritten' }[action], note);
  return { saved: true, data: saved };
}
function status() {
  const drafts = {}; for (const r of db.prepare('SELECT status, count(*) n FROM hn_drafts GROUP BY status').all()) drafts[r.status] = r.n;
  return { on: on(), key: !!P.keyOf('gemini'), models: models().map((m) => ({ model: m, out_today: exhausted(m) })), day: quotaDay(), today: today(), cap: dailyCap(),
    last_error: S('headnote_gemini_last_error', ''), drafts, week: db.prepare("SELECT day, sum(calls) calls, sum(ok) ok, sum(limited) limited FROM hn_gemini_log GROUP BY day ORDER BY day DESC LIMIT 7").all() };
}
function startWorker(opts) {
  getDoc = opts.getDoc; parseHeadnote = opts.parseHeadnote || parseHeadnote;
  const run = () => tick().catch((e) => console.error('hndraft', e.message));
  const t = setInterval(run, (parseInt(S('headnote_gemini_every_s', '150'), 10) || 150) * 1000); t.unref && t.unref(); setTimeout(run, 90000).unref();
}
const configure = (opts) => { getDoc = opts.getDoc; parseHeadnote = opts.parseHeadnote || parseHeadnote; };
module.exports = { check, paraNumbers, citedParas, words, tick, leaseDraft, draftOf, review, status, startWorker, configure, quotaDay, on };
