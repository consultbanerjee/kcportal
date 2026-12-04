#!/usr/bin/env node
'use strict';
// KC engine search benchmark.  Works against the engine library (--data DIR --engine DIR) or an HTTP backend (--api URL).
//   node bench.js --data /data --engine /app --label after-calhc [--queries queries.json] [--out results] [--prev results/before.json]
//   node bench.js --api http://localhost:3300 --key $KC_API_KEY --label api   (anything speaking /api/v1/search?q=)
// Writes <out>/<label>.json and <out>/<label>.md ; with --prev also <out>/<label>-vs-<prevlabel>.md and exit 2 on regressions.
const fs = require('fs'); const path = require('path');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : d; };
const has = k => process.argv.includes('--' + k);
const label = arg('label', 'run'), outDir = arg('out', path.join(__dirname, 'results')), qFile = arg('queries', path.join(__dirname, 'queries.json'));
const limit = +arg('limit', 10), maxQ = +arg('max', 0), prevFile = arg('prev', ''), apiBase = arg('api', ''); const engineDir = arg('engine', '/home/claude/kc/engine');
const apiKey = arg('key', process.env.KC_API_KEY || '');
const queries = JSON.parse(fs.readFileSync(qFile, 'utf8')).slice(0, maxQ || undefined);

// ---- name matching -------------------------------------------------------------------------------------------
const SW = new Set('the and ors anr another others ltd limited union india state of vs versus co pvt private through its re v'.split(' '));
const toks = s => String(s || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(t => t.length > 1 && !SW.has(t));
function nameMatches(expect, title) {
  const a = toks(expect), b = new Set(toks(title)); if (!a.length) return false;
  const k = a.filter(t => b.has(t)).length; return k / a.length >= (a.length >= 3 ? 0.75 : 1);
}
const firstRank = (q, results) => { if (!q.expect.length) return null; for (let i = 0; i < results.length; i++) if (q.expect.some(e => nameMatches(e, results[i].title))) return i + 1; return 0; };

// ---- backends --------------------------------------------------------------------------------------------------
let backend, titlesForAnswerable = null;
if (apiBase) {
  backend = { name: 'api ' + apiBase, async search(q) { const t0 = process.hrtime.bigint(); const r = await fetch(`${apiBase}/api/v1/search?limit=${limit}&q=${encodeURIComponent(q)}`, { headers: apiKey ? { 'x-api-key': apiKey } : {} }); if (!r.ok) throw new Error('HTTP ' + r.status); const j = await r.json(); const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    return { mode: j.mode, ms, results: (j.results || []).map(x => ({ id: x.id, title: x.title, court: x.court, status: x.status || 'good', landmark: !!x.landmark, overruled_by: x.overruled_by })) }; } };
} else {
  const dataDir = arg('data', '/tmp/kcdata'); const { create } = require(path.join(engineDir, 'src/engine')); const { search } = require(path.join(engineDir, 'src/search/search'));
  const ctx = create(dataDir);
  titlesForAnswerable = ctx.engine.prepare("SELECT title FROM docs WHERE doc_type NOT IN ('junk','duplicate')").all().map(r => r.title);
  backend = { name: 'lib ' + dataDir, ctx, async search(q) { const t0 = process.hrtime.bigint(); const r = search(ctx, q, { nowhy: true, limit }); const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    return { mode: r.mode, ms, results: r.results.map(x => ({ id: x.id, title: x.title, court: x.court, status: x.status, landmark: x.landmark, overruled_by: x.overruled_by })) }; } };
}
const pct = (n, d) => d ? +(100 * n / d).toFixed(1) : null;
const quant = (arr, p) => { if (!arr.length) return null; const s = arr.slice().sort((a, b) => a - b); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(1); };

(async () => {
  const per = [], t0 = Date.now();
  for (const q of queries) {
    let r; try { r = await backend.search(q.q); } catch (e) { r = { mode: 'error', ms: 0, results: [], error: String(e.message || e) }; }
    const rank = firstRank(q, r.results);
    const answerable = titlesForAnswerable && q.expect.length ? q.expect.some(e => titlesForAnswerable.some(t => nameMatches(e, t))) : null;
    const top = r.results.slice(0, 5);
    // SC-first: among top-10, no non-SC result may precede an SC result that is not overruled
    let scViol = false; { let seenNon = false; for (const x of r.results) { if (x.court !== 'SC') seenNon = true; else if (seenNon && x.status !== 'overruled') { scViol = true; break; } } }
    const mixed = r.results.some(x => x.court === 'SC') && r.results.some(x => x.court !== 'SC');
    per.push({ id: q.id, type: q.type, q: q.q, expect: q.expect, mode: r.mode, ms: +r.ms.toFixed(1), n: r.results.length, rank, answerable, mixed, scViol,
      overruledTop5: top.filter(x => x.status === 'overruled').length, error: r.error || undefined,
      top: r.results.slice(0, 5).map(x => `${x.court}:${x.id}:${String(x.title).slice(0, 60)}${x.status && x.status !== 'good' ? ' [' + x.status + ']' : ''}`) });
  }
  const sum = summarize(per); const run = { label, backend: backend.name, at: new Date().toISOString(), seconds: +((Date.now() - t0) / 1000).toFixed(1), queries: queries.length, summary: sum, per };
  fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(path.join(outDir, label + '.json'), JSON.stringify(run, null, 1));
  let md = renderMd(run); let exit = 0;
  if (prevFile) { const prev = JSON.parse(fs.readFileSync(prevFile, 'utf8')); const d = diff(prev, run); md += '\n' + d.md; fs.writeFileSync(path.join(outDir, `${label}-vs-${prev.label}.md`), d.md); if (d.regressions) exit = 2; }
  fs.writeFileSync(path.join(outDir, label + '.md'), md); console.log(md.split('\n').slice(0, 60).join('\n')); process.exit(exit);
})();

function summarize(per) {
  const ex = per.filter(p => p.expect.length), ans = ex.filter(p => p.answerable !== false);
  const hit = (set, k) => set.filter(p => p.rank && p.rank <= k).length;
  const mrr = set => set.length ? +(set.reduce((s, p) => s + (p.rank ? 1 / p.rank : 0), 0) / set.length).toFixed(3) : null;
  const byType = {}; for (const t of [...new Set(per.map(p => p.type))]) { const s = ex.filter(p => p.type === t); byType[t] = { n: per.filter(p => p.type === t).length, withExpect: s.length, top1: pct(hit(s, 1), s.length), top5: pct(hit(s, 5), s.length), top10: pct(hit(s, 10), s.length) }; }
  const cit = per.filter(p => p.type === 'citation'), probe = per.filter(p => p.type === 'overruled_probe'), mixed = per.filter(p => p.mixed), ms = per.map(p => p.ms);
  return {
    expectations: ex.length, answerable: titlesForAnswerable ? ans.length : null,
    all: { top1: pct(hit(ex, 1), ex.length), top5: pct(hit(ex, 5), ex.length), top10: pct(hit(ex, 10), ex.length), mrr: mrr(ex) },
    answerableOnly: titlesForAnswerable ? { top1: pct(hit(ans, 1), ans.length), top5: pct(hit(ans, 5), ans.length), top10: pct(hit(ans, 10), ans.length), mrr: mrr(ans) } : null,
    byType,
    scFirst: { mixedResultQueries: mixed.length, violations: mixed.filter(p => p.scViol).length, okPct: pct(mixed.filter(p => !p.scViol).length, mixed.length) },
    overruled: { queriesWithOverruledInTop5: per.filter(p => p.type !== 'overruled_probe' && p.overruledTop5 > 0).length, ofQueries: per.filter(p => p.type !== 'overruled_probe').length,
      probesFound: probe.filter(p => p.rank).length, probes: probe.length, probesFlagged: probe.filter(p => p.rank && /\[overruled\]/.test(p.top[p.rank - 1] || '')).length },
    citation: { queries: cit.length, resolvedByCitationMode: cit.filter(p => p.mode === 'citation' && p.n > 0).length, correctTop1: cit.filter(p => p.rank === 1).length, resolvedPct: pct(cit.filter(p => p.mode === 'citation' && p.n > 0).length, cit.length) },
    emptyResults: per.filter(p => p.n === 0).length, errors: per.filter(p => p.error).length,
    latencyMs: { p50: quant(ms, 0.5), p90: quant(ms, 0.9), p95: quant(ms, 0.95), p99: quant(ms, 0.99), max: quant(ms, 1), mean: ms.length ? +(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(1) : null },
  };
}
function renderMd(run) {
  const s = run.summary; const L = [];
  L.push(`# Search benchmark: ${run.label}`, '', `Backend: ${run.backend} | ${run.queries} queries | ${run.at} | ${run.seconds}s`, '');
  L.push('| Metric | Value |', '|---|---|', `| Queries with expected cases | ${s.expectations} |`, `| Top-1 / Top-5 / Top-10 (all) | ${s.all.top1}% / ${s.all.top5}% / ${s.all.top10}% (MRR ${s.all.mrr}) |`);
  if (s.answerableOnly) L.push(`| Top-1 / Top-5 / Top-10 (expected case is in the corpus, n=${s.answerable}) | ${s.answerableOnly.top1}% / ${s.answerableOnly.top5}% / ${s.answerableOnly.top10}% (MRR ${s.answerableOnly.mrr}) |`);
  L.push(`| Supreme Court first (mixed-court result lists) | ${s.scFirst.okPct == null ? "n/a" : s.scFirst.okPct + "%"} ok, ${s.scFirst.violations} violations of ${s.scFirst.mixedResultQueries} |`,
    `| Overruled cases in top-5 of ordinary queries | ${s.overruled.queriesWithOverruledInTop5} of ${s.overruled.ofQueries} queries |`,
    `| Overruled cases searched by name: found / flagged | ${s.overruled.probesFound}/${s.overruled.probes} found, ${s.overruled.probesFlagged} flagged overruled |`,
    `| Citation resolution | ${s.citation.resolvedByCitationMode}/${s.citation.queries} resolved (${s.citation.resolvedPct}%), ${s.citation.correctTop1} correct at #1 |`,
    `| Empty result sets / errors | ${s.emptyResults} / ${s.errors} |`, `| Latency ms p50 / p90 / p95 / p99 / max | ${s.latencyMs.p50} / ${s.latencyMs.p90} / ${s.latencyMs.p95} / ${s.latencyMs.p99} / ${s.latencyMs.max} |`, '');
  L.push('## By query type', '', '| Type | Queries | With expected | Top-1 | Top-5 | Top-10 |', '|---|---|---|---|---|---|');
  for (const [t, v] of Object.entries(s.byType)) L.push(`| ${t} | ${v.n} | ${v.withExpect} | ${v.top1 ?? '-'}% | ${v.top5 ?? '-'}% | ${v.top10 ?? '-'}% |`);
  const miss = run.per.filter(p => p.expect.length && !p.rank && p.answerable !== false).slice(0, 25);
  if (miss.length) { L.push('', '## Missed (expected case is present but not in top results), first 25', ''); for (const p of miss) L.push(`- [${p.type}] "${p.q.slice(0, 90)}" expected ${p.expect[0]} | got: ${p.top[0] || 'nothing'}`); }
  return L.join('\n') + '\n';
}
function diff(a, b) {
  const L = [`# Comparison: ${a.label} -> ${b.label}`, '', `Before: ${a.backend} (${a.at})`, `After: ${b.backend} (${b.at})`, ''];
  const m = (name, x, y, hi = true, tol = false) => { const d = (y == null || x == null) ? null : +(y - x).toFixed(3); const flag = d == null || d === 0 || (tol && x && Math.abs(d / x) < 0.2) ? '' : ((d > 0) === hi ? ' better' : ' WORSE'); return `| ${name} | ${x ?? '-'} | ${y ?? '-'} | ${d ?? '-'}${flag} |`; };
  const common = new Set(a.per.map(p => p.id)); const ids = new Set(b.per.filter(p => common.has(p.id)).map(p => p.id));
  const A = summarize(a.per.filter(p => ids.has(p.id))), B = summarize(b.per.filter(p => ids.has(p.id)));
  L.push(`Compared on the ${ids.size} queries present in both runs.`, ''); L.push('| Metric | Before | After | Change |', '|---|---|---|---|', m('Top-1 % (all)', A.all.top1, B.all.top1), m('Top-5 % (all)', A.all.top5, B.all.top5), m('Top-10 % (all)', A.all.top10, B.all.top10), m('MRR', A.all.mrr, B.all.mrr),
    m('Top-5 % (answerable)', A.answerableOnly && A.answerableOnly.top5, B.answerableOnly && B.answerableOnly.top5), m('SC-first ok %', A.scFirst.okPct, B.scFirst.okPct), m('Citation resolved %', A.citation.resolvedPct, B.citation.resolvedPct),
    m('Overruled in top-5 (queries)', A.overruled.queriesWithOverruledInTop5, B.overruled.queriesWithOverruledInTop5, false), m('Empty result sets', A.emptyResults, B.emptyResults, false), m('Latency p50 ms', A.latencyMs.p50, B.latencyMs.p50, false, true), m('Latency p95 ms', A.latencyMs.p95, B.latencyMs.p95, false, true), '');
  const idx = new Map(a.per.map(p => [p.id, p])); let lost = [], gained = [], moved = [], top1chg = 0, same = 0;
  for (const p of b.per) { const o = idx.get(p.id); if (!o) continue; if (o.top[0] !== p.top[0]) top1chg++; else same++;
    if (p.expect.length) { if (o.rank && !p.rank) lost.push([p, o]); else if (!o.rank && p.rank) gained.push([p, o]); else if (o.rank && p.rank && o.rank !== p.rank) moved.push([p, o]); } }
  L.push(`Same top result: ${same}, changed top result: ${top1chg}`, '');
  const list = (t, arr) => { if (!arr.length) return; L.push(`## ${t} (${arr.length})`, ''); for (const [p, o] of arr.slice(0, 40)) L.push(`- [${p.type}] "${p.q.slice(0, 80)}": rank ${o.rank || 'miss'} -> ${p.rank || 'miss'}; now top: ${p.top[0] || '-'}`); L.push(''); };
  list('LOST (found before, missing now)', lost); list('GAINED', gained); list('Rank moved', moved);
  const regressions = lost.length > 0 || (B.all.top5 != null && A.all.top5 != null && B.all.top5 < A.all.top5 - 1) || B.scFirst.violations > A.scFirst.violations || B.errors > A.errors;
  L.push(regressions ? '**RESULT: regressions found** (lost hits, top-5 drop over 1 point, more SC-first violations, or errors).' : '**RESULT: no regressions.**');
  return { md: L.join('\n') + '\n', regressions };
}
