'use strict';
/* 79q (owner decisions 23.12.2026): held-for-review list (flag, never hide), review engine order, benchmark questions, Ask mode.
   Throw-away database, no outside call.   Run: node test/judgreview.js */
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-jr-'));
delete process.env.GEMINI_API_KEY; delete process.env.ANTHROPIC_API_KEY;
const app = require('../server'); const { db } = require('../db'); const AI = require('../aicore');
const JR = require('../routes/judgreview'); const JQ = require('../lib/judgquotes');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const root = path.join(__dirname, '..'), rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body, hdr) => { const h = Object.assign({ 'X-Requested-With': 'kcportal', cookie }, hdr || {}); let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; const tx = await r.text(); try { j = JSON.parse(tx); } catch (e) {} return { s: r.status, j, tx, h: r.headers }; }; }
const signup = async (c, email, pw) => { const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };
const H64 = (c) => c.repeat(64);

(async () => {
  const sa = client(), firm = client(), anon = client();
  await signup(sa, 'consultbanerjee@gmail.com', 'StrongPass123');
  await signup(firm, 'kclegal.in@gmail.com', 'StrongPass123');
  const tok = (await sa('GET', '/api/ledger/token')).j.token, TH = { 'X-Ledger-Token': tok };

  // ---------- migration ----------
  ok(AI.getS(0, 'mig_judgreview_79q', '') === '1', 'migration mig_judgreview_79q is marked done');
  ok(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name IN ('judg_held','bench_questions')").get().n === 2, 'tables judg_held and bench_questions exist');
  JR.migrate(); ok(true, 'migration can run twice');

  // ---------- 1. held for review ----------
  ok((await anon('POST', '/api/judgheld/feed', { items: [] })).s === 403 && (await anon('POST', '/api/judgheld/feed', { items: [] }, { 'X-Ledger-Token': 'wrong' })).s === 403, 'feed refuses a missing or wrong token');
  let r = await anon('POST', '/api/judgheld/feed', { items: [{ doc_id: 'SC-2026-0007', court: 'SC', ref: '4411', title: 'Ram v. State', checks: ['hash_mismatch', 'verify_fail:page_count'], note: 'text differs on page 3' }, { doc_id: 'bad id!' }, { doc_id: 'SC-2026-0008', note: 'see http://x.example' }] }, TH);
  ok(r.s === 200 && r.j.accepted === 1 && r.j.created === 1 && r.j.rejected.length === 2, 'feed files one item and refuses a bad id and a note with a link');
  for (const u of ['/api/judgheld', '/api/judgheld/1', '/api/platform/review/engine', '/api/platform/benchmark', '/api/platform/benchmark/export', '/api/platform/review/ask-mode']) ok((await firm('GET', u)).s === 403 && (await anon('GET', u)).s === 401, 'Super Admin only: GET ' + u);
  ok((await firm('POST', '/api/judgheld/1/confirm', {})).s === 403 && (await firm('POST', '/api/judgheld/1/keep', {})).s === 403 && (await firm('PUT', '/api/judgheld/1/ref', { ref: '1' })).s === 403, 'a firm admin cannot confirm, keep or renumber');
  r = await sa('GET', '/api/judgheld');
  ok(r.s === 200 && r.j.held === 1 && r.j.items[0].doc_id === 'SC-2026-0007' && r.j.items[0].checks === 'hash_mismatch,page_count' && r.j.items[0].status === 'held', 'list shows the held item with its failed checks');
  const hid = r.j.items[0].id;
  r = await sa('GET', '/api/judgheld/' + hid);
  ok(r.s === 200 && r.j.item.title === 'Ram v. State' && r.j.open === '#/judgment/4411' && r.j.ledger === null, 'open one: details and the link to its text');
  ok(JR.flagged({ id: 4411 }) && JR.flagged({ id: '0007', court: 'X' }) === false && JR.flagged({ id: 'SC-2026-0007' }), 'the reader mark finds a held judgment by its library number or its ledger id');
  // keep held: stays flagged, the look is recorded
  r = await sa('POST', '/api/judgheld/' + hid + '/keep', { note: 'page 3 still to compare' });
  ok(r.s === 200 && r.j.status === 'held' && JR.flagged({ id: 4411 }), 'Keep held: still flagged');
  ok((await sa('GET', '/api/judgheld/' + hid)).j.item.review_note === 'page 3 still to compare' && !!(await sa('GET', '/api/judgheld/' + hid)).j.item.reviewed_at, 'Keep held: the note and the time are kept');
  ok((await sa('POST', '/api/judgheld/' + hid + '/confirm', { note: 'see https://x.example' })).s === 400, 'a review note with a link is refused');
  // confirm: flag cleared, item moves to Confirmed
  r = await sa('POST', '/api/judgheld/' + hid + '/confirm', { note: 'matched with the court copy' });
  ok(r.s === 200 && r.j.status === 'confirmed' && !JR.flagged({ id: 4411 }), 'Confirm clears the flag');
  r = await sa('GET', '/api/judgheld'); ok(r.j.held === 0 && r.j.confirmed === 1 && r.j.items.length === 0, 'held list is empty after Confirm');
  ok((await sa('GET', '/api/judgheld?status=confirmed')).j.items.length === 1 && (await sa('GET', '/api/judgheld?status=all')).j.items.length === 1, 'confirmed items stay retrievable');
  // the same failure reported again does not undo the owner's confirmation; a new failed check holds it again
  await anon('POST', '/api/judgheld/feed', { items: [{ doc_id: 'SC-2026-0007', checks: ['hash_mismatch'] }] }, TH);
  ok(!JR.flagged({ id: 4411 }), 'same check again: stays confirmed');
  await anon('POST', '/api/judgheld/feed', { items: [{ doc_id: 'SC-2026-0007', checks: ['para_gap'] }] }, TH);
  ok(JR.flagged({ id: 4411 }) && (await sa('GET', '/api/judgheld')).j.items[0].checks === 'hash_mismatch,page_count,para_gap', 'a new failed check holds it again');
  ok((await sa('POST', '/api/judgheld/999/confirm', {})).s === 404 && (await sa('GET', '/api/judgheld/999')).s === 404, 'unknown item: 404');
  // library number set by hand
  await anon('POST', '/api/judgheld/feed', { items: [{ doc_id: 'CalHC-2026-0100', court: 'CalHC', checks: ['ocr_low'] }] }, TH);
  const h2 = (await sa('GET', '/api/judgheld')).j.items.find((x) => x.doc_id === 'CalHC-2026-0100').id;
  ok((await sa('GET', '/api/judgheld/' + h2)).j.open === '' && !JR.flagged({ id: 5500 }), 'no library number yet: no reader link');
  ok((await sa('PUT', '/api/judgheld/' + h2 + '/ref', { ref: '5500' })).s === 200 && JR.flagged({ id: 5500 }) && (await sa('GET', '/api/judgheld/' + h2)).j.open === '#/judgment/5500', 'library number saved: mark and link work');
  ok((await sa('PUT', '/api/judgheld/' + h2 + '/ref', { ref: 'a b<c' })).s === 400, 'a bad library number is refused');

  // the document ledger files a failed record here, and does NOT stop it moving or put it in quarantine
  const feed = (b) => fetch(base + '/api/ledger/feed', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ledger-Token': tok }, body: JSON.stringify(b) }).then(async (x) => ({ s: x.status, j: await x.json() }));
  r = await feed({ records: [{ doc_id: 'SC-2026-0300', court: 'SC', source_sha256: H64('a'), text_sha256: H64('b'), stage: 'TEXT', flags: ['verify_fail:word_count', 'scanned'], note: 'word count differs' }, { doc_id: 'SC-2026-0301', court: 'SC', stage: 'TEXT', flags: ['scanned'] }] });
  ok(r.j.accepted === 2, 'ledger accepts the flagged record');
  r = await sa('GET', '/api/judgheld');
  ok(r.j.items.some((x) => x.doc_id === 'SC-2026-0300' && x.checks === 'word_count') && !r.j.items.some((x) => x.doc_id === 'SC-2026-0301'), 'ledger flag verify_fail files the judgment in the held list; other flags do not');
  r = await feed({ records: [{ doc_id: 'SC-2026-0300', court: 'SC', stage: 'CLEAN' }, { doc_id: 'SC-2026-0300', court: 'SC', stage: 'LIVE' }] });
  ok(r.j.accepted === 2 && (await sa('GET', '/api/ledger/doc/SC-2026-0300')).j.doc.stage === 'LIVE' && (await sa('GET', '/api/ledger/summary')).j.quarantine === 0, 'a flagged judgment still goes LIVE: flagged, not withheld');
  ok((await sa('GET', '/api/judgheld/' + (await sa('GET', '/api/judgheld')).j.items.find((x) => x.doc_id === 'SC-2026-0300').id)).j.ledger.stage === 'LIVE', 'open one shows its ledger stage');
  // code: nothing in the reader path hides a held judgment
  ok(/review_flag/.test(rd('routes/landmarks.js')) && /review_flag/.test(rd('routes/caselaw.js')) && /Under review/.test(rd('private/views-landmarks.js')) && /Under review/.test(rd('private/views-desk.js')) && /Under review/.test(rd('private/views-home.js')), 'readers get the small mark in all three places');
  ok(!/judgreview|flagged\(/.test(rd('lib/searchclient.js')) && !/status\(40[34]\)[^\n]*flagged/.test(rd('routes/landmarks.js') + rd('routes/caselaw.js') + rd('routes/judgsearch.js')), 'no route refuses a judgment because it is flagged');

  // ---------- 2. review engine order ----------
  const T0 = Date.parse('2026-12-23T06:00:00Z');
  ok(JR.order().join(',') === 'gemini,anthropic' && JR.pick(T0) === 'gemini', 'default order: Gemini first, then Claude');
  r = await sa('GET', '/api/platform/review/engine');
  ok(r.s === 200 && r.j.active === 'gemini' && /^Gemini is reviewing\./.test(r.j.line) && r.j.engines.length === 2 && r.j.engines.every((e) => typeof e.key === 'boolean') && !/sk-|AIza/.test(r.tx), 'status line: Gemini is reviewing; keys shown only as yes or no');
  const m = JR.markExhausted('gemini', null, T0);
  ok(m.ok && Date.parse(m.restore_at) > T0 && Date.parse(m.restore_at) - T0 <= 24 * 3600000 + 60000 && new Date(Date.parse(m.restore_at) - 60000).toLocaleString('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', hour12: false }).replace(/^24/, '00') === '00:00', 'limit used up: restore time is the next Pacific midnight (' + m.restore_at + ')');
  ok(JR.pick(T0 + 1000) === 'anthropic', 'Gemini out: Claude reviews');
  const st = JR.engineState(T0 + 1000);
  ok(st.active === 'anthropic' && /Gemini has used up its limit; Claude is reviewing until Gemini resumes at .* IST/.test(st.line) && st.engines[0].exhausted && st.engines[0].restore_at === m.restore_at, 'status line names the takeover and the restore time in IST: ' + st.line);
  ok(JR.pick(Date.parse(m.restore_at) + 1000) === 'gemini' && /^Gemini is reviewing/.test(JR.engineState(Date.parse(m.restore_at) + 1000).line), 'limit restored: Gemini resumes by itself');
  JR.markExhausted('anthropic', T0 + 3600000, T0);
  ok(JR.pick(T0 + 1000) === null && /No review engine is free/.test(JR.engineState(T0 + 1000).line) && JR.pick(T0 + 3600001) === 'anthropic', 'both out: nobody reviews until the earliest limit is back');
  JR.clearExhausted('gemini'); JR.clearExhausted('anthropic');
  // routes: Super Admin marks and clears; the reviewing program asks and reports with the token
  r = await sa('POST', '/api/platform/review/engine/limit', { provider: 'gemini', minutes: 90 });
  ok(r.s === 200 && r.j.active === 'anthropic' && Math.abs(Date.parse(r.j.engines[0].restore_at) - Date.now() - 90 * 60000) < 5000, 'Super Admin marks the limit for 90 minutes');
  r = await anon('GET', '/api/review/engine', null, TH); ok(r.s === 200 && r.j.provider === 'anthropic' && !('key' in r.j.engines[0]), 'the reviewing program is told to use Claude now');
  ok((await anon('GET', '/api/review/engine')).s === 403 && (await anon('POST', '/api/review/engine/limit', { provider: 'gemini' })).s === 403, 'program routes need the token');
  r = await sa('POST', '/api/platform/review/engine/limit', { provider: 'gemini', clear: true }); ok(r.j.active === 'gemini', 'limit is back: Gemini again');
  r = await anon('POST', '/api/review/engine/limit', { provider: 'gemini', restore_at: new Date(Date.now() + 7200000).toISOString() }, TH);
  ok(r.s === 200 && r.j.active === 'anthropic' && (await anon('GET', '/api/review/engine', null, TH)).j.provider === 'anthropic', 'the program reports the limit itself');
  await sa('POST', '/api/platform/review/engine/limit', { provider: 'gemini', clear: true });
  ok((await sa('POST', '/api/platform/review/engine/limit', { provider: 'other' })).s === 400 && (await sa('PUT', '/api/platform/review/engine', { order: ['x'] })).s === 400, 'unknown engine refused');
  r = await sa('PUT', '/api/platform/review/engine', { order: ['anthropic', 'gemini'] }); ok(r.j.order.join(',') === 'anthropic,gemini' && r.j.active === 'anthropic', 'order can be changed');
  r = await sa('PUT', '/api/platform/review/engine', { order: ['gemini'] }); ok(r.j.order.join(',') === 'gemini,anthropic', 'order set back; a missing engine is added at the end');
  ok(!/sk-ant-|AIza[0-9A-Za-z_-]{10}|api[_-]?key\s*[:=]\s*['"][^'"]{8}/i.test(rd('routes/judgreview.js') + rd('private/sa-judgreview.js')), 'no key in the code');
  AI.setS(0, 'platform_gemini_key', ''); ok(/No key is saved for Gemini/.test(JR.engineState().line), 'status line says when the reviewing engine has no key saved');

  // ---------- 3. benchmark questions ----------
  r = await sa('GET', '/api/platform/benchmark'); ok(r.s === 200 && r.j.count === 0 && r.j.target === 220, 'no seed file in the tree: the list starts empty, target 220');
  ok((await firm('POST', '/api/platform/benchmark', { question: 'x y z' })).s === 403 && (await firm('POST', '/api/platform/benchmark/import', { text: 'a b c' })).s === 403 && (await firm('DELETE', '/api/platform/benchmark/1')).s === 403, 'a firm admin cannot change the benchmark');
  ok((await sa('POST', '/api/platform/benchmark', { question: '' })).s === 400, 'an empty question is refused');
  const a = (await sa('POST', '/api/platform/benchmark', { question: 'Under section 437 CrPC, on what conditions is bail granted?', expect: 'bail conditions', tag: 'bail' })).j;
  const b = (await sa('POST', '/api/platform/benchmark', { question: 'Is a cheque given as security covered by section 138?' })).j;
  const c = (await sa('POST', '/api/platform/benchmark', { question: 'Maneka Gandhi', tag: 'party' })).j;
  ok(a.pos === 1 && b.pos === 2 && c.pos === 3, 'add: each new question goes to the end');
  ok((await sa('POST', '/api/platform/benchmark', { question: 'maneka gandhi' })).s === 409, 'the same question twice is refused');
  ok((await sa('PUT', '/api/platform/benchmark/' + b.id, { question: 'Is a security cheque covered by section 138 NI Act?', expect: 'yes, if debt exists on the date', tag: 'cheque' })).s === 200, 'edit');
  r = await sa('GET', '/api/platform/benchmark'); ok(r.j.items[1].question === 'Is a security cheque covered by section 138 NI Act?' && r.j.items[1].expect === 'yes, if debt exists on the date' && r.j.items[1].tag === 'cheque', 'edit is saved');
  ok((await sa('PUT', '/api/platform/benchmark/' + b.id, { question: 'Maneka Gandhi' })).s === 409 && (await sa('PUT', '/api/platform/benchmark/9999', { question: 'not there' })).s === 404, 'edit: no duplicate, 404 for unknown');
  const orderOf = async () => (await sa('GET', '/api/platform/benchmark')).j.items.map((x) => x.id + ':' + x.pos).join(',');
  ok((await sa('POST', '/api/platform/benchmark/' + c.id + '/move', { to: 1 })).s === 200 && (await orderOf()) === [c.id + ':1', a.id + ':2', b.id + ':3'].join(','), 'reorder: move the last to the top');
  ok((await sa('POST', '/api/platform/benchmark/' + c.id + '/move', { to: 99 })).j.pos === 3 && (await orderOf()) === [a.id + ':1', b.id + ':2', c.id + ':3'].join(','), 'reorder: a place past the end means last');
  ok((await sa('POST', '/api/platform/benchmark/' + c.id + '/move', {})).s === 400 && (await sa('POST', '/api/platform/benchmark/9999/move', { to: 1 })).s === 404, 'reorder: needs a place; 404 for unknown');
  ok((await sa('DELETE', '/api/platform/benchmark/' + a.id)).s === 200 && (await orderOf()) === [b.id + ':1', c.id + ':2'].join(','), 'delete renumbers the list');
  // import: lines, numbered lines, JSON; duplicates skipped
  r = await sa('POST', '/api/platform/benchmark/import', { text: '# heading line\n1. What is the limitation for a suit on a promissory note? | three years | limitation\n2) Maneka Gandhi\n\nArticle 21 and the right to travel abroad' });
  ok(r.s === 200 && r.j.added === 2 && r.j.skipped === 1 && r.j.count === 4, 'text import: 2 added, the one already there skipped');
  r = await sa('GET', '/api/platform/benchmark'); ok(r.j.items[2].question === 'What is the limitation for a suit on a promissory note?' && r.j.items[2].expect === 'three years' && r.j.items[2].tag === 'limitation' && r.j.items.map((x) => x.pos).join('') === '1234', 'line numbers dropped; answer and group read from the bars');
  r = await sa('POST', '/api/platform/benchmark/import', { text: JSON.stringify([{ query: 'Who can file under section 482?', expected: ['accused', 'complainant'], kind: 'quashing' }, 'Order 39 Rule 1 CPC']) });
  ok(r.j.added === 2 && (await sa('GET', '/api/platform/benchmark')).j.items[4].expect === 'accused; complainant', 'JSON import (the engine benchmark file shape)');
  ok(JR.parseImport(JSON.stringify({ queries: [{ q: 'one two three' }] })).length === 1 && JR.parseImport('').length === 0, 'JSON with a queries list; empty text');
  ok((await sa('POST', '/api/platform/benchmark/import', { text: '   ' })).s === 400, 'empty import refused');
  // export
  r = await sa('GET', '/api/platform/benchmark/export'); const ex = JSON.parse(r.tx);
  ok(r.s === 200 && /attachment; filename="benchmark-questions\.json"/.test(r.h.get('content-disposition')) && ex.length === 6 && ex[0].n === 1 && ex[5].question === 'Order 39 Rule 1 CPC', 'export JSON: the whole list in order');
  r = await sa('GET', '/api/platform/benchmark/export?fmt=txt');
  ok(/benchmark-questions\.txt/.test(r.h.get('content-disposition')) && r.tx.trim().split('\n').length === 6 && /^What is the limitation for a suit on a promissory note\? \| three years \| limitation$/m.test(r.tx), 'export text: one line per question');
  // round trip: the text export imports back as the same list
  const before = (await sa('GET', '/api/platform/benchmark')).j.items.map((x) => [x.question, x.expect, x.tag].join('|'));
  r = await sa('POST', '/api/platform/benchmark/import', { text: r.tx, replace: true });
  ok(r.j.added === 6 && (await sa('GET', '/api/platform/benchmark')).j.items.map((x) => [x.question, x.expect, x.tag].join('|')).join('\n') === before.join('\n'), 'export then import with Replace gives the same list');
  // 220 questions fit and are counted
  r = await sa('POST', '/api/platform/benchmark/import', { text: Array.from({ length: 220 }, (_, i) => 'Benchmark question number ' + (i + 1) + ' about bail').join('\n'), replace: true });
  ok(r.j.added === 220 && (await sa('GET', '/api/platform/benchmark')).j.count === 220, '220 questions import in one go');
  // seed from the engine benchmark file when it is there (first start only)
  db.prepare('DELETE FROM bench_questions').run(); const sf = path.join(process.env.DATA_DIR, 'queries.json'); fs.writeFileSync(sf, JSON.stringify([{ query: 'seed question one' }, { query: 'seed question two' }]));
  process.env.BENCH_QUERIES = sf; ok(JR.seedBench() === 2 && JR.seedBench() === 0 && AI.getS(0, 'mig_bench_seed_79q', '') === '1', 'seed from queries.json once, when the file exists');
  delete process.env.BENCH_QUERIES;

  // ---------- 4. matrimonial cases are not masked (no masking change in this release) ----------
  ok(!/matrimonial|mask/i.test(rd('routes/judgreview.js') + rd('lib/judgquotes.js') + rd('private/sa-judgreview.js')), 'no masking code added');

  // ---------- 5. Ask mode ----------
  ok(JR.askMode() === 'quotes' && (await sa('GET', '/api/platform/review/ask-mode')).j.ask_mode === 'quotes', "ask_mode default is 'quotes'");
  ok((await sa('PUT', '/api/platform/review/ask-mode', { ask_mode: 'full' })).j.ask_mode === 'full' && JR.askMode() === 'full' && AI.getS(0, 'ask_mode', '') === 'full', "Super Admin can switch to 'full'");
  ok((await sa('PUT', '/api/platform/review/ask-mode', { ask_mode: 'summary' })).s === 400 && (await firm('PUT', '/api/platform/review/ask-mode', { ask_mode: 'full' })).s === 403, 'only quotes or full; only the Super Admin');
  await sa('PUT', '/api/platform/review/ask-mode', { ask_mode: 'quotes' }); AI.setS(0, 'ask_mode', 'junk'); ok(JR.askMode() === 'quotes', 'an unknown stored value means quotes');
  // the pure filter
  const note = { q: 'bail', issue: { label: 'Bail', sections: [], topics: ['Bail'], terms: ['bail'] }, rule: { text: 'R' }, conditions: [{ text: 'C' }], groups: [{ proposition: 'P' }], practical: [{ text: 'Lead with X' }], warnings: ['W'], nearest: [], found: 3,
    judgments: [{ id: 1, court: 'SC', court_name: 'Supreme Court of India', title: 'A v. B', date: '2021-01-01', citation: '', overruled: false, landmark: true, report: '/r/1', headnote: { text: 'HN summary' }, why: ['x'], paras: [{ n: 12, text: 'Bail is the rule.' }, { n: 12, text: 'dup' }, { n: 0, text: 'no number' }, { n: 14, text: 'x'.repeat(JQ.MAXLEN + 10) }] },
      { id: 2, court: 'SC', court_name: 'Supreme Court of India', title: 'C v. D', overruled: true, paras: [{ n: 0, text: 'unnumbered' }] }, { id: 3, title: 'E v. F', paras: [] }] };
  const qo = JQ.quotes(note);
  ok(qo.mode === 'quotes' && qo.quotes.length === 2 && qo.quotes[0].title === 'A v. B' && qo.quotes[0].para === 12 && qo.quotes[0].text === 'Bail is the rule.' && qo.quotes[0].view === '#/judgment/1?p=12', 'a quote = the passage, the case name, the paragraph number');
  ok(qo.quotes[1].cut && qo.quotes[1].text.length === JQ.MAXLEN && qo.found === 2, 'a very long passage is cut and marked as cut');
  ok(qo.more.length === 2 && qo.more[0].id === 2 && qo.more[0].overruled && !JSON.stringify(qo.more).includes('unnumbered'), 'a judgment with no numbered passage is listed to open, its text not quoted');
  ok(!/HN summary|Lead with|"rule"|"conditions"|"practical"|"groups"|"warnings"|"headnote"|"why"|"score"/.test(JSON.stringify(qo)), 'nothing written about the judgments survives');

  // ---------- no publisher or source names, no credit lines ----------
  for (const f of ['routes/judgreview.js', 'lib/judgquotes.js', 'private/sa-judgreview.js']) ok(!/scc\s*online|manupatra|indian\s*kanoon|livelaw|bar\s*(and|&)\s*bench|courtesy|credit:|source:/i.test(rd(f)), f + ': no publisher name or credit line');

  console.log('judgreview: ' + pass + ' passed, ' + fail + ' failed'); srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('ERROR', e); process.exit(1); });
