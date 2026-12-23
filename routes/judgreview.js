'use strict';
// JUDGMENT REVIEW (owner decisions 23.12.2026, release 79q). Super Admin and back end only.
//  1. HELD FOR REVIEW: a judgment that fails a verification check is FLAGGED and listed here. Its text is NEVER hidden or withheld:
//     readers still see it, with a small "Under review" mark, until the owner confirms it.
//       POST /api/judgheld/feed            header X-Ledger-Token (and X-Requested-With: kcportal). body {items:[{doc_id, court, ref, title, checks:[], note}]}
//       GET  /api/judgheld                 Super Admin: the list (?status=held|confirmed|all)
//       GET  /api/judgheld/:id             Super Admin: one item, with its ledger row when there is one
//       POST /api/judgheld/:id/confirm     Super Admin: checked by hand and correct -> the flag is cleared
//       POST /api/judgheld/:id/keep        Super Admin: looked at, stays held
//       PUT  /api/judgheld/:id/ref         Super Admin: the judgment's number in the library, so the reader mark finds it
//     The document ledger also files an item here when a record carries the flag verify_fail or verify_fail:<check>.
//  2. REVIEW ENGINE ORDER: the first engine in the order reviews; when its limit is used up the next one takes over; when the limit
//     comes back the first one resumes. No key is kept or typed here: the keys are the ones already saved under Platform settings.
//       GET  /api/platform/review/engine         Super Admin: order, state of each engine, the status line
//       PUT  /api/platform/review/engine         Super Admin {order:[...]}
//       POST /api/platform/review/engine/limit   Super Admin {provider, minutes | restore_at | clear:true}
//       GET  /api/review/engine                  reviewing programs (X-Ledger-Token): which engine to use now
//       POST /api/review/engine/limit            reviewing programs (X-Ledger-Token): "this engine's limit is used up"
//  3. BENCHMARK QUESTIONS: the office keeps the 220 test questions here (view, add, edit, delete, reorder, import, export).
//       GET/POST /api/platform/benchmark, PUT/DELETE /api/platform/benchmark/:id, POST /api/platform/benchmark/:id/move,
//       POST /api/platform/benchmark/import, GET /api/platform/benchmark/export
//  4. ASK MODE: 'quotes' (default) = passages only, with case name and paragraph number; 'full' = the structured note.
//       GET/PUT /api/platform/review/ask-mode
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const AI = require('../aicore');
const P = require('../aiproviders');
const L = require('../lib');
const D = require('../db');
const { db } = L;

// ---------------------------------------------------------------- tables (migration mig_judgreview_79q)
function migrate() {
  db.exec(`CREATE TABLE IF NOT EXISTS judg_held(
    id INTEGER PRIMARY KEY AUTOINCREMENT, doc_id TEXT NOT NULL UNIQUE, court TEXT NOT NULL DEFAULT '', ref TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
    checks TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'held', times INTEGER NOT NULL DEFAULT 1,
    flagged_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, reviewed_at TEXT, reviewed_by INTEGER, review_note TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS judg_held_st ON judg_held(status, id);
    CREATE INDEX IF NOT EXISTS judg_held_ref ON judg_held(ref);
    CREATE TABLE IF NOT EXISTS bench_questions(
    id INTEGER PRIMARY KEY AUTOINCREMENT, pos INTEGER NOT NULL DEFAULT 0, question TEXT NOT NULL, expect TEXT NOT NULL DEFAULT '', tag TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_by INTEGER);
    CREATE INDEX IF NOT EXISTS bench_questions_pos ON bench_questions(pos, id);`);
  if (AI.getS(0, 'mig_judgreview_79q', '') !== '1') AI.setS(0, 'mig_judgreview_79q', '1');
}
migrate();

const nowSql = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const text = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const tokOk = (req) => { const t = AI.getS(0, 'ledger_token', ''); return t.length >= 16 && same(req.headers['x-ledger-token'] || '', t); };
const LINK = /https?:|www\./i;

// ---------------------------------------------------------------- 1. held for review
const checksOf = (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(',')).map((c) => text(c, 40).toLowerCase().replace(/^verify_fail:?/, '')).filter((c) => /^[a-z0-9_:-]{1,40}$/.test(c)))].sort().slice(0, 12);

// file one failed judgment. Returns { ok, created, reheld } or { error }. The text itself is never touched.
function hold(r) {
  r = r || {};
  const doc_id = text(r.doc_id, 80);
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(doc_id)) return { error: 'doc_id must be 1 to 80 letters, digits, dot, underscore or dash' };
  const court = text(r.court, 12); if (court && !/^[A-Za-z0-9]{1,12}$/.test(court)) return { error: 'court code not valid' };
  const ref = text(r.ref, 40); if (ref && !/^[A-Za-z0-9._/-]{1,40}$/.test(ref)) return { error: 'ref not valid' };
  const title = text(r.title, 200), note = text(r.note, 300);
  if (LINK.test(note) || LINK.test(title)) return { error: 'the note and the title must not hold a link or a source name' };
  const checks = checksOf(r.checks).join(',');
  const old = db.prepare('SELECT * FROM judg_held WHERE doc_id=?').get(doc_id);
  if (!old) { db.prepare('INSERT INTO judg_held(doc_id,court,ref,title,checks,note) VALUES (?,?,?,?,?,?)').run(doc_id, court, ref, title, checks, note); return { ok: true, created: true }; }
  // a judgment the owner has confirmed stays confirmed when the same checks are reported again; a new failed check holds it again
  const fresh = checksOf(checks).filter((c) => !old.checks.split(',').includes(c));
  const reheld = old.status === 'confirmed' && fresh.length > 0;
  const all = checksOf(old.checks.split(',').filter(Boolean).concat(checksOf(checks))).join(',');
  db.prepare('UPDATE judg_held SET court=?, ref=?, title=?, checks=?, note=?, status=?, times=times+1, flagged_at=? WHERE id=?')
    .run(court || old.court, ref || old.ref, title || old.title, all, note || old.note, reheld ? 'held' : old.status, reheld || old.status === 'held' ? nowSql() : old.flagged_at, old.id);
  return { ok: true, created: false, reheld };
}
// the small reader mark: is this judgment held now? Looks the judgment up by its ledger id or by its number in the library.
function flagged(d) {
  d = d || {}; const id = text(d.id, 40); if (!id) return false;
  const keys = [...new Set([id, d.court ? text(d.court, 12) + '-' + id : '', d.court ? text(d.court, 12) + '/' + id : '', d.folder ? text(d.folder, 20) + '/' + id : ''].filter(Boolean))];
  try { const q = keys.map(() => '?').join(','); return !!db.prepare(`SELECT 1 FROM judg_held WHERE status='held' AND (doc_id IN (${q}) OR ref IN (${q})) LIMIT 1`).get(...keys, ...keys); } catch (e) { return false; }
}
const FLAG_NOTE = 'Under review: this text is being checked again against the court copy.';

// ---------------------------------------------------------------- 2. review engine order
const ENGINES = ['gemini', 'anthropic'];
const NAME = { gemini: 'Gemini', anthropic: 'Claude' };
function order() {
  const o = String(AI.getS(0, 'review_order', 'gemini,anthropic')).split(',').map((s) => s.trim()).filter((p, i, a) => ENGINES.includes(p) && a.indexOf(p) === i);
  for (const p of ENGINES) if (!o.includes(p)) o.push(p);
  return o;
}
// free limits come back at midnight Pacific time; used when the program does not say when
function nextReset(now) {
  const t = now || Date.now();
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(new Date(t)).map((x) => [x.type, parseInt(x.value, 10)]));
  const gone = ((parts.hour % 24) * 3600 + parts.minute * 60 + parts.second) * 1000;
  return t + (86400000 - gone) + 60000;
}
const outUntil = (p, now) => { const ms = Date.parse(AI.getS(0, 'review_out_' + p, '')) || 0; return ms > (now || Date.now()) ? ms : 0; };
function markExhausted(p, restoreAt, now) {
  if (!ENGINES.includes(p)) return { error: 'engine not known' };
  const t = now || Date.now(); let ms = typeof restoreAt === 'number' ? restoreAt : Date.parse(restoreAt || '') || 0;
  if (!(ms > t)) ms = nextReset(t);
  ms = Math.min(ms, t + 7 * 86400000);
  AI.setS(0, 'review_out_' + p, new Date(ms).toISOString());
  return { ok: true, provider: p, restore_at: new Date(ms).toISOString() };
}
const clearExhausted = (p) => { if (ENGINES.includes(p)) AI.setS(0, 'review_out_' + p, ''); };
// the switch: the first engine in the order whose limit is not used up (an engine with a saved key is preferred to one without)
function pick(now) {
  const t = now || Date.now(), free = order().filter((p) => !outUntil(p, t));
  return free.find((p) => !!P.keyOf(p)) || free[0] || null;
}
function istAt(ms) { return new Date(ms).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + ' IST'; }
function engineState(now) {
  const t = now || Date.now(), o = order(), active = pick(t);
  const engines = o.map((p) => { const u = outUntil(p, t); return { id: p, name: NAME[p], key: !!P.keyOf(p), exhausted: !!u, restore_at: u ? new Date(u).toISOString() : null, active: p === active }; });
  const first = engines[0]; let line;
  if (!active) line = 'No review engine is free: every limit is used up. ' + NAME[o[0]] + ' resumes at ' + istAt(Math.min(...engines.map((e) => Date.parse(e.restore_at)))) + '.';
  else if (active === o[0]) line = NAME[active] + ' is reviewing.';
  else line = NAME[o[0]] + ' has used up its limit; ' + NAME[active] + ' is reviewing until ' + NAME[o[0]] + ' resumes at ' + istAt(Date.parse(first.restore_at)) + '.';
  if (active && !engines.find((e) => e.id === active).key) line += ' No key is saved for ' + NAME[active] + ' (Platform settings).';
  return { order: o, active, engines, line };
}

// ---------------------------------------------------------------- 3. benchmark questions
const BENCH_TARGET = 220;
const benchAll = () => db.prepare('SELECT id, pos, question, expect, tag, updated_at FROM bench_questions ORDER BY pos, id').all();
const renumber = () => { const ids = db.prepare('SELECT id FROM bench_questions ORDER BY pos, id').all(); const u = db.prepare('UPDATE bench_questions SET pos=? WHERE id=?'); ids.forEach((r, i) => u.run(i + 1, r.id)); };
const qText = (v) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, 1000);
// text -> [{question, expect, tag}]. Accepts JSON (a list of strings, or of objects) or plain lines: question | expected answer | tag
function parseImport(raw) {
  const s = String(raw || '').trim(); if (!s) return [];
  const one = (x) => {
    if (typeof x === 'string') return { question: qText(x), expect: '', tag: '' };
    if (!x || typeof x !== 'object') return null;
    const ex = x.expect != null ? x.expect : x.expected != null ? x.expected : x.answer != null ? x.answer : x.gold != null ? x.gold : '';
    return { question: qText(x.question || x.query || x.q || x.text), expect: qText(Array.isArray(ex) ? ex.join('; ') : typeof ex === 'object' ? JSON.stringify(ex) : ex), tag: text(x.tag || x.kind || x.category || x.type || '', 40) };
  };
  if (/^[[{]/.test(s)) {
    try { const j = JSON.parse(s); const list = Array.isArray(j) ? j : Array.isArray(j.queries) ? j.queries : Array.isArray(j.questions) ? j.questions : Array.isArray(j.items) ? j.items : []; return list.map(one).filter((x) => x && x.question); } catch (e) { /* not JSON: read as lines */ }
  }
  return s.split(/\r?\n/).map((ln) => ln.trim()).filter((ln) => ln && !/^#/.test(ln)).map((ln) => { const [q, e, t] = ln.replace(/^\d{1,3}[.)]\s+/, '').split(/\s*\|\s*/); return { question: qText(q), expect: qText(e), tag: text(t, 40) }; }).filter((x) => x.question);
}
function benchAdd(list, by) {
  let pos = (db.prepare('SELECT COALESCE(MAX(pos),0) m FROM bench_questions').get().m) || 0, added = 0, skipped = 0;
  const has = new Set(db.prepare('SELECT question FROM bench_questions').all().map((r) => r.question.toLowerCase()));
  const ins = db.prepare('INSERT INTO bench_questions(pos,question,expect,tag,updated_by) VALUES (?,?,?,?,?)');
  for (const x of list) { const k = x.question.toLowerCase(); if (has.has(k)) { skipped++; continue; } has.add(k); ins.run(++pos, x.question, x.expect || '', x.tag || '', by || null); added++; }
  return { added, skipped };
}
// first start only: bring in the engine benchmark file when it sits beside the portal
function seedBench() {
  try {
    if (db.prepare('SELECT count(*) n FROM bench_questions').get().n > 0 || AI.getS(0, 'mig_bench_seed_79q', '') === '1') return 0;
    const f = [process.env.BENCH_QUERIES, path.join(__dirname, '..', 'kcengine-bench', 'queries.json'), path.join(__dirname, '..', '..', 'kcengine-bench', 'queries.json')].filter(Boolean).find((x) => fs.existsSync(x));
    if (!f) return 0;
    const list = parseImport(fs.readFileSync(f, 'utf8')).slice(0, 2000); if (!list.length) return 0;
    const n = db.transaction(() => benchAdd(list, null).added)();
    AI.setS(0, 'mig_bench_seed_79q', '1'); return n;
  } catch (e) { return 0; }
}
seedBench();

// ---------------------------------------------------------------- 4. ask mode
const askMode = () => (AI.getS(0, 'ask_mode', 'quotes') === 'full' ? 'full' : 'quotes');

module.exports = function (app) {
  const SA = L.need('superadmin');
  const audit = (req, action, id, detail) => { try { D.audit(null, req.user.id, action, 'judgreview', id || null, detail || '', req.ip); } catch (e) { /* the log never blocks the work */ } };

  // ---- held for review
  app.post('/api/judgheld/feed', (req, res) => {
    if (!tokOk(req)) return res.status(403).json({ error: 'Token not valid.' });
    const items = Array.isArray(req.body && req.body.items) ? req.body.items : [];
    if (items.length > 500) return res.status(413).json({ error: 'At most 500 items in one post.' });
    const rejected = []; let accepted = 0, created = 0;
    db.transaction(() => { items.forEach((r, i) => { const x = hold(r); if (x.error) rejected.push({ i, doc_id: text(r && r.doc_id, 80), reason: x.error }); else { accepted++; if (x.created) created++; } }); })();
    res.json({ ok: true, accepted, created, rejected });
  });
  app.get('/api/judgheld', SA, (req, res) => {
    const st = ['held', 'confirmed', 'all'].includes(req.query.status) ? req.query.status : 'held';
    const rows = db.prepare(`SELECT id, doc_id, court, ref, title, checks, note, status, times, flagged_at, reviewed_at, review_note FROM judg_held ${st === 'all' ? '' : 'WHERE status=?'} ORDER BY id DESC LIMIT 500`).all(...(st === 'all' ? [] : [st]));
    const n = (s) => db.prepare('SELECT count(*) n FROM judg_held WHERE status=?').get(s).n;
    res.json({ status: st, items: rows, held: n('held'), confirmed: n('confirmed') });
  });
  app.get('/api/judgheld/:id', SA, (req, res) => {
    const h = db.prepare('SELECT * FROM judg_held WHERE id=?').get(L.int(req.params.id, 0));
    if (!h) return res.status(404).json({ error: 'Not found' });
    let ledger = null; try { ledger = db.prepare('SELECT doc_id, court, stage, tier, flags, note, updated_at FROM doc_ledger WHERE doc_id=?').get(h.doc_id) || null; } catch (e) { /* no ledger table yet */ }
    let by = ''; if (h.reviewed_by) { const u = db.prepare('SELECT name FROM users WHERE id=?').get(h.reviewed_by); by = u ? u.name : ''; }
    res.json({ item: { ...h, reviewed_by_name: by }, ledger, open: /^\d+$/.test(h.ref) ? '#/judgment/' + h.ref : /^\d+$/.test(h.doc_id) ? '#/judgment/' + h.doc_id : '' });
  });
  const review = (status, action) => (req, res) => {
    const id = L.int(req.params.id, 0), note = text(req.body && req.body.note, 300);
    if (LINK.test(note)) return res.status(400).json({ error: 'The note must not hold a link.' });
    const r = db.prepare('UPDATE judg_held SET status=?, reviewed_at=?, reviewed_by=?, review_note=? WHERE id=?').run(status, nowSql(), req.user.id, note, id);
    if (r.changes !== 1) return res.status(404).json({ error: 'Not found' });
    audit(req, action, id, note); res.json({ ok: true, status });
  };
  app.post('/api/judgheld/:id/confirm', SA, review('confirmed', 'judgheld_confirm'));
  app.post('/api/judgheld/:id/keep', SA, review('held', 'judgheld_keep'));
  app.put('/api/judgheld/:id/ref', SA, (req, res) => {
    const ref = text(req.body && req.body.ref, 40);
    if (ref && !/^[A-Za-z0-9._/-]{1,40}$/.test(ref)) return res.status(400).json({ error: 'Give the judgment number as it is in the library.' });
    const r = db.prepare('UPDATE judg_held SET ref=? WHERE id=?').run(ref, L.int(req.params.id, 0));
    if (r.changes !== 1) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true, ref });
  });

  // ---- review engine order
  app.get('/api/platform/review/engine', SA, (req, res) => res.json(engineState()));
  app.put('/api/platform/review/engine', SA, (req, res) => {
    const o = (Array.isArray(req.body && req.body.order) ? req.body.order : String((req.body && req.body.order) || '').split(',')).map((s) => String(s).trim()).filter((p, i, a) => ENGINES.includes(p) && a.indexOf(p) === i);
    if (!o.length) return res.status(400).json({ error: 'Give the order of the engines.' });
    AI.setS(0, 'review_order', o.join(',')); audit(req, 'review_order', null, o.join(',')); res.json(engineState());
  });
  const limit = (req, res) => {
    const b = req.body || {}, p = String(b.provider || '');
    if (!ENGINES.includes(p)) return res.status(400).json({ error: 'Engine not known.' });
    if (b.clear) { clearExhausted(p); return res.json(engineState()); }
    const mins = parseInt(b.minutes, 10);
    markExhausted(p, mins > 0 ? Date.now() + Math.min(mins, 10080) * 60000 : b.restore_at);
    res.json(engineState());
  };
  app.post('/api/platform/review/engine/limit', SA, limit);
  app.get('/api/review/engine', (req, res) => { if (!tokOk(req)) return res.status(403).json({ error: 'Token not valid.' }); const s = engineState(); res.json({ provider: s.active, order: s.order, engines: s.engines.map(({ id, exhausted, restore_at }) => ({ id, exhausted, restore_at })) }); });
  app.post('/api/review/engine/limit', (req, res) => { if (!tokOk(req)) return res.status(403).json({ error: 'Token not valid.' }); limit(req, res); });

  // ---- benchmark questions
  app.get('/api/platform/benchmark', SA, (req, res) => { const items = benchAll(); res.json({ items, count: items.length, target: BENCH_TARGET }); });
  app.post('/api/platform/benchmark', SA, (req, res) => {
    const b = req.body || {}, question = qText(b.question);
    if (question.length < 3) return res.status(400).json({ error: 'Type the question.' });
    if (db.prepare('SELECT 1 FROM bench_questions WHERE lower(question)=lower(?)').get(question)) return res.status(409).json({ error: 'This question is already in the list.' });
    const pos = db.prepare('SELECT COALESCE(MAX(pos),0)+1 p FROM bench_questions').get().p;
    const r = db.prepare('INSERT INTO bench_questions(pos,question,expect,tag,updated_by) VALUES (?,?,?,?,?)').run(pos, question, qText(b.expect), text(b.tag, 40), req.user.id);
    res.json({ ok: true, id: Number(r.lastInsertRowid), pos });
  });
  app.put('/api/platform/benchmark/:id', SA, (req, res) => {
    const b = req.body || {}, id = L.int(req.params.id, 0), question = qText(b.question);
    if (question.length < 3) return res.status(400).json({ error: 'Type the question.' });
    if (db.prepare('SELECT 1 FROM bench_questions WHERE lower(question)=lower(?) AND id<>?').get(question, id)) return res.status(409).json({ error: 'This question is already in the list.' });
    const r = db.prepare('UPDATE bench_questions SET question=?, expect=?, tag=?, updated_at=?, updated_by=? WHERE id=?').run(question, qText(b.expect), text(b.tag, 40), nowSql(), req.user.id, id);
    if (r.changes !== 1) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  });
  app.delete('/api/platform/benchmark/:id', SA, (req, res) => {
    const id = L.int(req.params.id, 0); const old = db.prepare('SELECT question FROM bench_questions WHERE id=?').get(id);
    if (!old) return res.status(404).json({ error: 'Not found' });
    db.transaction(() => { db.prepare('DELETE FROM bench_questions WHERE id=?').run(id); renumber(); })();
    audit(req, 'benchmark_delete', id, old.question.slice(0, 200)); res.json({ ok: true });
  });
  // move one question to a place in the list (1 = first)
  app.post('/api/platform/benchmark/:id/move', SA, (req, res) => {
    const id = L.int(req.params.id, 0), ids = db.prepare('SELECT id FROM bench_questions ORDER BY pos, id').all().map((r) => r.id), at = ids.indexOf(id);
    if (at < 0) return res.status(404).json({ error: 'Not found' });
    const to = Math.max(1, Math.min(ids.length, L.int(req.body && req.body.to, 0) || 0));
    if (!L.int(req.body && req.body.to, 0)) return res.status(400).json({ error: 'Give the new place in the list.' });
    ids.splice(at, 1); ids.splice(to - 1, 0, id);
    db.transaction(() => { const u = db.prepare('UPDATE bench_questions SET pos=? WHERE id=?'); ids.forEach((x, i) => u.run(i + 1, x)); })();
    res.json({ ok: true, pos: to });
  });
  app.post('/api/platform/benchmark/import', SA, (req, res) => {
    const b = req.body || {}, list = parseImport(b.text);
    if (!list.length) return res.status(400).json({ error: 'No question found in the text. Put one question on each line, or paste the JSON list.' });
    if (list.length > 2000) return res.status(413).json({ error: 'At most 2000 questions in one import.' });
    const out = db.transaction(() => { if (b.replace === true) db.prepare('DELETE FROM bench_questions').run(); const r = benchAdd(list, req.user.id); renumber(); return r; })();
    audit(req, 'benchmark_import', null, out.added + ' added, ' + out.skipped + ' already there' + (b.replace === true ? ', list replaced' : ''));
    res.json({ ok: true, ...out, count: db.prepare('SELECT count(*) n FROM bench_questions').get().n });
  });
  app.get('/api/platform/benchmark/export', SA, (req, res) => {
    const items = benchAll(), fmt = req.query.fmt === 'txt' ? 'txt' : 'json';
    const flat = (s) => String(s || '').replace(/\s*\r?\n\s*/g, ' ').replace(/\|/g, '/');
    const body = fmt === 'txt' ? items.map((x) => [flat(x.question), flat(x.expect), flat(x.tag)].join(' | ').replace(/( \| )+$/, '')).join('\n') + '\n'
      : JSON.stringify(items.map((x) => ({ n: x.pos, question: x.question, expect: x.expect, tag: x.tag })), null, 1) + '\n';
    res.set({ 'Content-Type': (fmt === 'txt' ? 'text/plain' : 'application/json') + '; charset=utf-8', 'Content-Disposition': 'attachment; filename="benchmark-questions.' + fmt + '"', 'Cache-Control': 'no-store' }).send(body);
  });

  // ---- ask mode
  app.get('/api/platform/review/ask-mode', SA, (req, res) => res.json({ ask_mode: askMode() }));
  app.put('/api/platform/review/ask-mode', SA, (req, res) => {
    const m = String((req.body && req.body.ask_mode) || '');
    if (!['quotes', 'full'].includes(m)) return res.status(400).json({ error: 'Choose quotes or full.' });
    AI.setS(0, 'ask_mode', m); audit(req, 'ask_mode', null, m); res.json({ ask_mode: askMode() });
  });
};
Object.assign(module.exports, { hold, flagged, checksOf, FLAG_NOTE, order, pick, markExhausted, clearExhausted, engineState, nextReset, askMode, parseImport, benchAdd, seedBench, migrate, BENCH_TARGET, ENGINES });
