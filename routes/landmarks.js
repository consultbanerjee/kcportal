'use strict';
// LANDMARK JUDGEMENTS tab (white-label, every firm). Reads the new KC search engine over HTTP (GET /v1/landmarks, /v1/doc/:id)
// and groups the landmark judgments by subject using the curated landmark list (routes/landmarks_seed.json).
// The portal stores nothing here; if the engine is unreachable the tab says so and the old search is unaffected.
const L = require('../lib');
const SEED = require('./landmarks_seed.json');
const BASE = () => String(process.env.KC_ENGINE_URL || process.env.ENGINE_URL || 'http://vlengine:3210').replace(/\/+$/, '');
const norm = (s) => String(s || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set(['ltd', 'limited', 'union', 'india', 'state', 'of', 'and', 'the', 'others', 'ors', 'anr', 'co', 'v', 'vs', 'sc', 'in', 're', 'by']);
const toks = (s) => norm(s).split(' ').filter((t) => t.length > 2 && !STOP.has(t));
const SEEDT = SEED.map((x) => ({ subject: x.subject, t: toks(x.case.replace(/\(.*$/, '')) }));
// subject of one engine row: the engine's own subject when present, else the best overlap with the curated list, else General.
function subjectOf(r) {
  if (r.subject) return String(r.subject).toUpperCase();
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
  bench_size: r.bench_size || null, decision_date: r.decision_date || '', overruled: r.status === 'overruled' || !!r.overruled, status_ref: r.status_ref || '', subject: subjectOf(r), point: r.point || (r.headnote && r.headnote[0]) || '' });

module.exports = (app) => {
  const gate = L.need('admin', 'advocate', 'staff', 'client');
  const W = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.message || 'Could not load landmark judgments.' }); } };
  app.get('/api/landmarks/subjects', gate, (req, res) => res.json({ subjects: subjects() }));
  app.get('/api/landmarks', gate, W(async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 200), subject = String(req.query.subject || '').toUpperCase().slice(0, 80), year = parseInt(req.query.year, 10) || 0;
    const j = await engine('/v1/landmarks', { limit: 500 });
    let items = (j.items || j.results || j || []).map(row);
    if (subject) items = items.filter((x) => x.subject === subject);
    if (year) items = items.filter((x) => x.year === year);
    if (q && /\(\d{4}\)|\bSCC\b|\bAIR\b|\bSCR\b/i.test(q) && /\d/.test(q)) { const ql = q.toLowerCase().replace(/\s+/g, ' '); items = items.filter((x) => x.citation.toLowerCase().replace(/\s+/g, ' ').includes(ql)); }
    else if (q) { const qt = toks(q); const ql = q.toLowerCase(); items = items.filter((x) => { const h = norm(x.title + ' ' + x.citation + ' ' + x.bench + ' ' + x.point); return h.includes(norm(q)) || (qt.length && qt.every((t) => h.includes(t))) || x.citation.toLowerCase().includes(ql); }); }
    items.sort((a, b) => (a.subject === b.subject ? (b.year || 0) - (a.year || 0) : a.subject < b.subject ? -1 : 1));
    const groups = {}; for (const x of items) (groups[x.subject] = groups[x.subject] || []).push(x);
    res.json({ total: items.length, subjects: Object.keys(groups).map((s) => ({ subject: s, count: groups[s].length })), items, groups: Object.keys(groups).map((s) => ({ subject: s, items: groups[s] })) });
  }));
  app.get('/api/landmarks/:id', gate, W(async (req, res) => {
    const id = parseInt(req.params.id, 10); if (!(id > 0)) return res.status(400).json({ error: 'Bad judgment number.' });
    const d = await engine('/v1/doc/' + id); res.json({ doc: d });
  }));
};
Object.assign(module.exports, { subjectOf, subjects, row });
