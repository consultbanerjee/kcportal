'use strict';
// One-off trial (owner 11.12.2026): same judgments, same prompt - Gemini vs the stored Claude headnote. Nothing is saved
// to judgment_notes. Run inside the portal container:  node - < tools/hn-trial.js   (cwd /app)
const fs = require('fs'); const path = require('path');
const AI = require('/app/aicore'); const P = require('/app/aiproviders'); const D = require('/app/db'); const db = D.db;
const SC = require('/app/lib/searchclient')({ store: { get: () => AI.getS(0, 'search_backend', 'old'), set: () => {} } });
const LR = require('/app/lib/lawreport');
const src = fs.readFileSync('/app/lib/headnote.js', 'utf8');
const grab = (name) => { const m = src.match(new RegExp('const ' + name + ' = `([\\s\\S]*?)`;')); return m ? m[1] : ''; };
const SYSTEM = grab('SYSTEM'), SHAPE = grab('SHAPE');
const HN = require('/app/lib/headnote');
const parseJson = (t) => { const s = String(t || ''); const a = s.indexOf('{'), b = s.lastIndexOf('}'); if (a < 0 || b <= a) return null; try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; } };
const kind = (n) => { const st = JSON.stringify((n && n.statutes) || []).toLowerCase() + ' ' + String((n && n.headnote) || '').toLowerCase();
  if (/constitution/.test(st)) return 'constitution'; if (/penal code|nyaya sanhita|criminal procedure|nagarik suraksha|evidence act|sakshya|ndps|prevention of corruption|arms act/.test(st)) return 'criminal'; return 'civil'; };
(async () => {
  const rows = db.prepare("SELECT folder, doc_id, data, provider, created_at FROM judgment_notes ORDER BY created_at").all();
  const cand = [];
  for (const r of rows) { let n; try { n = JSON.parse(r.data); } catch (e) { continue; }
    let d = null; for (const f of [r.folder, 'kn' + r.folder]) { try { d = await SC.doc(f, r.doc_id); } catch (e) { d = null; } if (d && d.body) break; }
    if (!d || !d.body) continue;
    cand.push({ folder: r.folder, id: r.doc_id, court: String(d.court || ''), title: d.title, date: d.decision_date, case_no: d.case_no, judge: d.judge, len: String(d.body).length, kind: kind(n), claude: n, provider: r.provider, body: String(d.body), official: (LR.parse(d) || {}).headnote || '' }); }
  const pick = []; const take = (fn, k) => { for (const c of cand) { if (pick.length >= 8 || k <= 0) break; if (!pick.includes(c) && fn(c)) { pick.push(c); k--; } } };
  const isSC = (c) => /^SC$/i.test(c.court) || /supreme/i.test(c.court); const isCal = (c) => /^CAL|calcutta/i.test(c.court);
  take((c) => isSC(c) && c.kind === 'constitution' && c.len > 60000, 1); take((c) => isSC(c) && c.kind === 'constitution', 2);
  take((c) => c.kind === 'criminal', 2); take((c) => c.kind === 'civil' && !isCal(c), 2); take(isCal, 1); take(() => true, 8 - pick.length);
  let PREV = {}; try { PREV = JSON.parse(fs.readFileSync('/data/hn-trial.json', 'utf8')); } catch (e) { /* first run */ }
  const model = P.modelOf('gemini', 'strong'); const out = { model, at: new Date().toISOString(), pool: cand.length, items: [] };
  for (const c of pick) {
    const text = c.body.slice(0, 180000); const t0 = Date.now(); let g = null, err = '', usage = null;
    const prev = (PREV.items || []).find((x) => x.folder === c.folder && x.id === c.id && !x.err && x.gemini);
    if (prev) { out.items.push(prev); process.stderr.write(`kept ${c.folder}/${c.id}\n`); continue; }
    for (let attempt = 1; attempt <= 5; attempt++) { err = '';
    try {
      const res = await P.callGemini({ system: SYSTEM, max_tokens: 16000, messages: [{ role: 'user', content: `Judgment (court: ${c.court}; stored title: ${c.title || ''}; stored date: ${c.date || ''}).\n\n${text}\n\nReturn JSON in exactly this shape:\n${SHAPE}` }] }, model, { timeoutMs: 170000 });
      g = parseJson(AI.textOf(res)); usage = res.usage || null; try { db.prepare('INSERT INTO ai_usage(tenant_id,feature,in_tok,out_tok,provider,model,cost_usd) VALUES (?,?,?,?,?,?,?)').run(0, 'headnote-trial', (res.usage||{}).input_tokens||0, (res.usage||{}).output_tokens||0, 'gemini', model, P.costUsd('gemini', res.usage||{})); } catch (e) {}
    } catch (e) { err = String(e.detail || e.message || e).slice(0, 300); }
    if (!err && !g) err = 'unparseable output (out_tok ' + ((usage||{}).output_tokens||0) + ')';
    if (!err && g) break; await new Promise((r) => setTimeout(r, 30000 * attempt)); }
    const ref = HN.refGet(c.folder, c.id); const off = [c.official, ref].filter(Boolean).join('\n');
    out.items.push({ folder: c.folder, id: c.id, court: c.court, title: c.title, date: c.date, case_no: c.case_no, judge: c.judge, len: c.len, kind: c.kind, secs: Math.round((Date.now() - t0) / 1000), usage, err,
      claude: c.claude, gemini: g, copy_claude: off ? HN.copied(c.claude.headnote, off) : 0, copy_gemini: off && g ? HN.copied(g.headnote, off) : 0, has_official: !!off, body: c.body.slice(0, 250000) });
    fs.writeFileSync('/data/hn-trial.json', JSON.stringify(Object.assign({}, out, { items: out.items.concat((PREV.items || []).filter((x) => !out.items.some((y) => y.folder === x.folder && y.id === x.id))) })));
    process.stderr.write(`done ${c.folder}/${c.id} ${c.kind} ${c.len} ${err ? 'ERR ' + err : 'ok'}\n`);
  }
  fs.writeFileSync('/data/hn-trial.json', JSON.stringify(out)); console.log(JSON.stringify({ model, pool: cand.length, picked: out.items.map((i) => [i.folder, i.id, i.kind, i.len, i.err ? 'ERR' : 'ok']) }));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
