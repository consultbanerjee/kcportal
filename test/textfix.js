// lib/textfix + /api/textfix: checks, chunk-by-chunk protocol, original never rewritten.
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kcr-'));
const assert = require('assert'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const TF = require('../lib/textfix');
const express = require('express'); const AI = require('../aicore'); const { db } = require('../lib');
// unit
const t0 = 'The Schoo! was closed.\nSee section 12 of the Act.';
let r = TF.applyFixes(t0, [{ f: 'Schoo!', r: 'School' }, { f: 'section 12', r: 'section 21' }, { f: 'was', r: 'was' }, { f: 'of', r: 'off' }]);
ok(r.text.includes('School') && r.text.includes('section 12') && r.applied.length === 1 && r.rejected >= 2, 'fix applied, digit change refused, duplicate/short refused');
const body = 'IN THE SUPREME COURT\nJUDGMENT\n\n' + Array.from({ length: 6 }, (_, i) => 'The appellant says that point number ' + (i + 1) + ' arises and the High Court erred in its view of the matter. '.repeat(12)).join('\n\n');
const starts = Array.from({ length: 6 }, (_, i) => 'The appellant says that point number ' + (i + 1));
let b = TF.build(body, [{ fixes: [], starts }], true);
ok(b.ok && b.numbered && b.paras === 6 && b.text.includes('[1] The appellant') && b.text.replace(/\[\d+\] /g, '') === body, 'numbers added, nothing else changed');
b = TF.build(body, [{ fixes: [], starts: ['This phrase is not in the text at all'] }], true);
ok(b.ok && !b.numbered && b.text === body, 'too few paragraph starts: no numbering, text untouched');
b = TF.build('1. one one one one.\n2. two two two two.\n3. three three three.\n', [{ starts: ['one one one one.'] }], true);
ok(b.ok && !b.numbered, 'already numbered text is not renumbered');
// route
const app = express(); app.use('/api/textfix', express.text({ type: () => true, limit: '2mb' }));
let calls = 0; const long = body + '\n\n' + 'x'.repeat(0);
require('../routes/textfix')(app, { engineDoc: async () => { calls++; return body; } });
db.prepare("INSERT INTO textfix_queue(court,doc_id) VALUES('SC','77')").run();
const srv = app.listen(0, async () => {
  const base = 'http://127.0.0.1:' + srv.address().port; const tok = AI.getS(0, 'hnlocal_token', '') || (() => { const t = 'tok' + Date.now(); AI.setS(0, 'hnlocal_token', t); return t; })();
  const H = { 'X-HN-Token': tok, Origin: 'http://127.0.0.1:11434' };
  try {
    let x = await fetch(base + '/api/textfix/next'); ok(x.status === 403, 'no token refused');
    x = await fetch(base + '/api/textfix/next', { headers: H }); let j = await x.json();
    ok(j.court === 'SC' && j.id === '77' && j.i === 0 && j.total === 1 && j.need_num === false || j.need_num === true, 'first chunk handed out');
    x = await fetch(base + '/api/textfix/part/SC/77', { method: 'POST', headers: { ...H, 'Content-Type': 'text/plain' }, body: JSON.stringify({ i: 5, fixes: [] }) }); ok(x.status === 409, 'wrong chunk number refused');
    x = await fetch(base + '/api/textfix/part/SC/77', { method: 'POST', headers: { ...H, 'Content-Type': 'text/plain' }, body: JSON.stringify({ i: 0, fixes: [], starts }) }); j = await x.json();
    ok(j.done && j.numbered && j.paras === 6, 'finished and numbered: ' + JSON.stringify(j));
    const f = JSON.parse(require('fs').readFileSync(require('path').join(process.env.DATA_DIR, 'textfix', 'SC', '77.json'), 'utf8'));
    ok(f.text_clean.includes('[6] ') && !('text' in f), 'output file written, original text not in it');
    ok(db.prepare("SELECT status FROM textfix_queue WHERE doc_id='77'").get().status === 'done', 'queue done');
    x = await fetch(base + '/api/textfix/next', { headers: H }); j = await x.json(); ok(j.empty, 'queue empty');
    console.log('textfix ok', n); srv.close(); process.exit(0);
  } catch (e) { console.error('FAIL', e.message); srv.close(); process.exit(1); }
});
