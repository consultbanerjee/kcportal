#!/usr/bin/env node
'use strict';
// Data-integrity checker for a kcengine data dir (source.sqlite + engine.sqlite + index.sqlite).  Read-only.
//   node integrity.js --data /data --engine /app [--json out.json] [--sample 5]
// Exit 0 = no hard failures, 1 = hard failures (HARD checks), warnings never fail the run.
const fs = require('fs'); const path = require('path');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const dataDir = arg('data', '/tmp/kcdata'), engineDir = arg('engine', '/home/claude/kc/engine'), sample = +arg('sample', 5), jsonOut = arg('json', '');
const D = require(path.join(engineDir, 'node_modules/better-sqlite3'));
const open = n => new D(path.join(dataDir, n + '.sqlite'), { readonly: true, fileMustExist: true });
const S = open('source'), E = open('engine'), X = open('index');
const res = []; const rec = (name, level, count, examples, note) => { res.push({ name, level, count, examples: (examples || []).slice(0, sample), note: note || '' }); };
const idsOf = (db, sql) => new Set(db.prepare(sql).all().map(r => r.id));

const docs = E.prepare('SELECT id,court,title,case_no,decision_date,doc_type,status,status_ref,landmark FROM docs').all();
const docIds = new Set(docs.map(d => d.id)); const active = docs.filter(d => !['junk', 'duplicate'].includes(d.doc_type));
const srcLen = new Map(S.prepare('SELECT id, length(text) n FROM source').all().map(r => [r.id, r.n]));
const ftsIds = idsOf(X, 'SELECT rowid AS id FROM fts');

// 1 docs without source text (HARD)
const noText = docs.filter(d => !srcLen.has(d.id) || srcLen.get(d.id) < 1);
rec('docs without source text', 'HARD', noText.length, noText.map(d => `${d.id} ${d.title}`));
// 2 source rows with no doc (not yet processed: warning only)
const orphanSrc = [...srcLen.keys()].filter(id => !docIds.has(id)); rec('source rows without a doc (unprocessed backlog)', 'WARN', orphanSrc.length, orphanSrc.map(String));
// 3 FTS rows without docs (HARD) and active docs missing from FTS (HARD)
const ftsOrph = [...ftsIds].filter(id => !docIds.has(id)); rec('FTS rows without docs', 'HARD', ftsOrph.length, ftsOrph.map(String));
const retiredInFts = docs.filter(d => ['junk', 'duplicate'].includes(d.doc_type) && ftsIds.has(d.id)); rec('junk/duplicate docs still searchable (in FTS)', 'HARD', retiredInFts.length, retiredInFts.map(d => `${d.id} ${d.doc_type} ${d.title}`));
const missFts = active.filter(d => !ftsIds.has(d.id)); rec('active docs missing from FTS (not searchable)', 'HARD', missFts.length, missFts.map(d => `${d.id} ${d.title}`));
// 4 duplicate keys
const dupKey = S.prepare("SELECT key, COUNT(*) n FROM source GROUP BY key HAVING n>1").all(); rec('duplicate source keys', 'HARD', dupKey.length, dupKey.map(r => `${r.key} x${r.n}`));
const normKey = k => String(k).toLowerCase().replace(/[^a-z0-9]/g, ''); const seen = new Map(); const dupNorm = [];
for (const r of S.prepare('SELECT id,key FROM source').iterate()) { const k = normKey(r.key); if (seen.has(k) && seen.get(k) !== r.id) dupNorm.push(`${seen.get(k)}~${r.id} ${r.key}`); else seen.set(k, r.id); }
rec('source keys equal after normalisation (same file loaded twice)', 'WARN', dupNorm.length, dupNorm);
const grp = new Map(); for (const d of active) { if (!d.case_no || !d.decision_date) continue; const k = `${d.court}|${normKey(d.case_no)}|${d.decision_date}`; (grp.get(k) || grp.set(k, []).get(k)).push(d.id); }
const dupCase = [...grp.entries()].filter(([, v]) => v.length > 1); rec('active docs sharing court + case no + decision date (possible duplicates)', 'WARN', dupCase.length, dupCase.map(([k, v]) => `${k} -> ${v.join(',')}`));
// 5 landmark flags without text
const lmNoText = docs.filter(d => d.landmark && (!srcLen.has(d.id) || srcLen.get(d.id) < 1000)); rec('landmark flags without (or with under 1000 chars of) text', 'HARD', lmNoText.length, lmNoText.map(d => `${d.id} ${d.title} (${srcLen.get(d.id) || 0} chars)`));
const lmRetired = docs.filter(d => d.landmark && ['junk', 'duplicate'].includes(d.doc_type)); rec('landmark flag on a retired (junk/duplicate) doc', 'HARD', lmRetired.length, lmRetired.map(d => `${d.id} ${d.title}`));
// 6 edges with dangling dst / src
const edgeCount = E.prepare('SELECT COUNT(*) n FROM edges').get().n;
const dangDst = E.prepare('SELECT src,dst FROM edges WHERE dst IS NOT NULL AND dst NOT IN (SELECT id FROM docs)').all(); rec('edges whose dst is not a doc (dangling)', 'HARD', dangDst.length, dangDst.map(r => `${r.src}->${r.dst}`));
const dangSrc = E.prepare('SELECT src,dst FROM edges WHERE src NOT IN (SELECT id FROM docs)').all(); rec('edges whose src is not a doc', 'HARD', dangSrc.length, dangSrc.map(r => `${r.src}->${r.dst}`));
const toRetired = E.prepare("SELECT src,dst FROM edges WHERE dst IN (SELECT id FROM docs WHERE doc_type IN ('junk','duplicate'))").all(); rec('edges pointing at retired (junk/duplicate) docs', 'WARN', toRetired.length, toRetired.map(r => `${r.src}->${r.dst}`));
// 7 extra consistency
const cOrph = E.prepare('SELECT DISTINCT doc_id id FROM doc_cites WHERE doc_id NOT IN (SELECT id FROM docs)').all(); rec('doc_cites rows for missing docs', 'HARD', cOrph.length, cOrph.map(r => String(r.id)));
const cardOrph = E.prepare('SELECT DISTINCT doc_id id FROM cards WHERE doc_id NOT IN (SELECT id FROM docs)').all(); rec('cards for missing docs', 'WARN', cardOrph.length, cardOrph.map(r => String(r.id)));
const ovrNoRef = docs.filter(d => d.status === 'overruled' && !d.status_ref); rec('overruled docs without status_ref (cannot show who overruled)', 'WARN', ovrNoRef.length, ovrNoRef.map(d => `${d.id} ${d.title}`));
const noTitle = active.filter(d => !d.title || String(d.title).trim().length < 3); rec('active docs without a title', 'WARN', noTitle.length, noTitle.map(d => String(d.id)));
const noCourt = active.filter(d => !d.court); rec('active docs without a court', 'HARD', noCourt.length, noCourt.map(d => String(d.id)));
const noDate = active.filter(d => !d.decision_date); rec('active docs without a decision date', 'INFO', noDate.length, noDate.map(d => String(d.id)));
const lt = E.prepare("SELECT state, COUNT(*) n FROM jobs GROUP BY state").all(); rec('job states', 'INFO', lt.reduce((s, r) => s + r.n, 0), lt.map(r => `${r.state}=${r.n}`));
const stage = E.prepare("SELECT stage, SUM(ok=0) bad, COUNT(*) n FROM stage_ledger GROUP BY stage").all(); const badStage = stage.filter(r => r.bad > 0); rec('stage_ledger failures', 'WARN', badStage.reduce((s, r) => s + r.bad, 0), badStage.map(r => `${r.stage}: ${r.bad}/${r.n}`));

const totals = { docs: docs.length, active: active.length, source: srcLen.size, fts: ftsIds.size, edges: edgeCount, landmarks: docs.filter(d => d.landmark).length, byCourt: Object.fromEntries(E.prepare("SELECT court, COUNT(*) n FROM docs WHERE doc_type NOT IN ('junk','duplicate') GROUP BY court").all().map(r => [r.court, r.n])) };
const hard = res.filter(r => r.level === 'HARD' && r.count > 0);
const out = { dir: dataDir, at: new Date().toISOString(), totals, hardFailures: hard.length, checks: res };
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(out, null, 1));
console.log(`Integrity: ${dataDir}\nTotals: ${JSON.stringify(totals)}\n`);
for (const r of res) console.log(`${r.count === 0 || r.level === 'INFO' ? 'ok  ' : (r.level === 'HARD' ? 'FAIL' : 'warn')} [${r.level}] ${r.name}: ${r.count}${r.examples.length && r.count ? '  e.g. ' + r.examples.join(' | ').slice(0, 220) : ''}`);
console.log(`\n${hard.length ? 'RESULT: ' + hard.length + ' hard failure(s)' : 'RESULT: no hard failures'}`);
process.exit(hard.length ? 1 : 0);
