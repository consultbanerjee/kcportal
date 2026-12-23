'use strict';
// LANDMARK JUDGEMENTS tab (white-label, every firm). Reads the new KC search engine over HTTP (GET /v1/landmarks, /v1/doc/:id)
// and groups the landmark judgments by subject using the curated landmark list (routes/landmarks_seed.json).
// The portal stores nothing here; if the engine is unreachable the tab says so and the old search is unaffected.
const L = require('../lib');
const SEED = require('./landmarks_seed.json');
const BASE = () => String(process.env.KC_ENGINE_URL || process.env.ENGINE_URL || 'http://vlengine:3210').replace(/\/+$/, '');
const norm = (s) => String(s || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set(['ltd', 'limited', 'union', 'india', 'state', 'of', 'and', 'the', 'others', 'ors', 'anr', 'co', 'v', 'vs', 'sc', 'in', 're', 'by']);
// owner 11.12.2026: foreign (UK, US, ICJ) and pre-1950 (Privy Council, Federal Court, pre-1950 High Courts) decisions are NOT landmarks of Vakpati;
// they live in their own section, grouped by court. Facts only (title, court, year, subject, citation).
const FOREIGN = require('./foreign_seed.json');
const FKEY = new Set(FOREIGN.map((x) => norm(x.title)));
const isForeign = (title) => { const n = norm(title); return FKEY.has(n) || FOREIGN.some((x) => { const k = norm(x.title); return k.length > 12 && n.startsWith(k); }); };
const toks = (s) => norm(s).split(' ').filter((t) => t.length > 2 && !STOP.has(t));
const SEEDT = SEED.map((x) => ({ subject: x.subject, t: toks(x.case.replace(/\(.*$/, '')) }));
// subject of one engine row: the engine's own subject when present, else the best overlap with the curated list, else General.
// a usable subject is a short heading (an Act or a branch of law), not a sentence describing the case
const shortSub = (x) => { const t = String(x || '').trim(); return t && t.length <= 45 && !/[.?]$/.test(t) && t.split(/\s+/).length <= 6; };
function subjectOf(r) {
  if (Array.isArray(r.subjects) && r.subjects.length) return String(r.subjects[0]).toUpperCase();
  if (shortSub(r.subject)) return String(r.subject).toUpperCase();
  const have = new Set(toks(r.title)); let best = null, bs = 0;
  for (const s of SEEDT) { if (!s.t.length) continue; const sc = s.t.filter((t) => have.has(t)).length / s.t.length; if (sc > bs) { bs = sc; best = s; } }
  return best && bs >= 0.99 ? best.subject : 'GENERAL';
}
const subjects = () => [...new Set(SEED.map((x) => x.subject.toUpperCase()))].sort();
async function engine(path, qs) {
  const u = BASE() + path + (qs ? '?' + new URLSearchParams(qs).toString() : '');
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 8000);
  try {
    const r = await fetch(u, { signal: ac.signal, headers: { accept: 'application/json', 'x-api-key': process.env.KC_ENGINE_TOKEN || process.env.ENGINE_TOKEN || process.env.KC_API_KEY || '' } });
    if (!r.ok) { const e = new Error('The search engine answered ' + r.status + '.'); e.status = 502; throw e; }
    return await r.json();
  } catch (e) { if (e.status) throw e; const x = new Error('The judgment engine is not reachable right now. Please try again shortly.'); x.status = 503; throw x; }
  finally { clearTimeout(t); }
}
const row = (r) => ({ id: r.id, title: r.title || '', court: r.court || 'SC', year: r.year || null, citation: r.citation || r.kcl || '', bench: r.bench || '',
  bench_size: r.bench_size || null, decision_date: r.decision_date || '', overruled: r.status === 'overruled' || !!r.overruled, status_ref: r.status_ref || '', subject: subjectOf(r), subjects: (Array.isArray(r.subjects) && r.subjects.length ? r.subjects.map((x) => String(x).toUpperCase()) : [subjectOf(r)]), point: r.point || (r.headnote && r.headnote[0]) || '' });

module.exports = (app) => {
  const gate = L.need('admin', 'advocate', 'staff', 'client');
  const W = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.message || 'Could not load landmark judgments.' }); } };
  app.get('/api/landmarks/subjects', gate, (req, res) => res.json({ subjects: subjects() }));
  app.get('/api/landmarks', gate, W(async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 200), subject = String(req.query.subject || '').toUpperCase().slice(0, 80), year = parseInt(req.query.year, 10) || 0;
    const bench = [3, 5, 7, 9].includes(+req.query.bench) ? +req.query.bench : 0;
    // the engine filters by year and bench size and, for a typed search, ranks the landmark judgments by relevance
    const qs = { limit: q ? 100 : 1000 }; if (year) qs.year = year; if (bench) qs.bench_min = bench; if (q) qs.q = q;
    const j = await engine('/v1/landmarks', qs);
    let items = (j.items || j.results || j || []).filter(Boolean).filter((r) => !isForeign(r.title)).map(row);
    if (year) items = items.filter((x) => !x.year || x.year === year);
    if (bench) items = items.filter((x) => (x.bench_size || 0) >= bench);
    const years = (j.years || []).map((y) => ({ year: y.year, count: y.n }));
    // subject list (Act / branch of law): one judgment may sit under more than one subject (owner 11.12.2026)
    const cnt = {}; for (const x of items) for (const s of x.subjects) cnt[s] = (cnt[s] || 0) + 1;
    const allSubjects = Object.keys(cnt).sort((a, b) => (a === 'GENERAL') - (b === 'GENERAL') || (a < b ? -1 : 1));
    if (subject) items = items.filter((x) => x.subjects.includes(subject));
    if (q) { const groups = [{ subject: 'Best matches', items }]; return res.json({ total: items.length, years, subjects: allSubjects.map((s) => ({ subject: s, count: cnt[s] })), items, groups }); }
    const groups = {}; for (const x of items) for (const s of (subject ? [subject] : x.subjects)) (groups[s] = groups[s] || []).push(x);
    for (const k of Object.keys(groups)) groups[k].sort((a, b) => (b.bench_size || 0) - (a.bench_size || 0) || (b.year || 0) - (a.year || 0));
    const order = Object.keys(groups).sort((a, b) => (a === 'GENERAL') - (b === 'GENERAL') || (a < b ? -1 : 1));
    res.json({ total: items.length, years, subjects: allSubjects.map((s) => ({ subject: s, count: cnt[s] })), items, groups: order.map((s) => ({ subject: s, items: groups[s] })) });
  }));
  app.get('/api/landmarks/foreign', gate, (req, res) => {
    const q = norm(req.query.q || ''); const groups = {};
    for (const x of FOREIGN) { if (q && !norm(x.title + ' ' + x.subject + ' ' + x.citation).includes(q)) continue; (groups[x.court] = groups[x.court] || []).push(x); }
    res.json({ total: Object.values(groups).reduce((a, g) => a + g.length, 0), groups: Object.keys(groups).map((c) => ({ court: c, items: groups[c] })) });
  });
  app.get('/api/landmarks/:id', gate, W(async (req, res) => {
    const id = parseInt(req.params.id, 10); if (!(id > 0)) return res.status(400).json({ error: 'Bad judgment number.' });
    const d = await engine('/v1/doc/' + id); res.json({ doc: d, review_flag: require('./judgreview').flagged({ id, court: d && (d.court || (d.header && d.header.court)) }) });   // 79q: flagged, never hidden
  }));
};
Object.assign(module.exports, { subjectOf, subjects, row, isForeign, FOREIGN });
