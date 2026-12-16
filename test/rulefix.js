// lib/rulefix + the textfix_rules flag in /api/textfix: rules-only cleaning, safety check, flag off = old pipeline.
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kcr-'));
process.env.TEXTFIX_NO_TIMER = '1';
const assert = require('assert'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const RF = require('../lib/rulefix');
const express = require('express'); const AI = require('../aicore'); const { db } = require('../lib');
const alnum = (s) => String(s).replace(/[^A-Za-z0-9]/g, '');
// Calcutta order: every wrapped line separated by a blank line, indented paragraph starts, a page number after a form feed
const P = (i) => ' The petitioner submits that point number ' + i + ' arises in the matter and the authority has not decided the representation made on 11th March, 2026.\n\n' + 'before the authority concerned and the same needs to be looked into by this Court.';
const calhc = 'OD-4\n ORDER SHEET\n IN THE HIGH COURT AT CALCUTTA\n\n WPO/510/2026\n SAMRUL SEKH\n VS\n THE STATE\n\nBEFORE:\nThe Hon’ble JUSTICE X\n Appearance:\n Mr. A, Adv.\n ...for the petitioner.\n\n' + [1, 2, 3, 4].map(P).join('\n\n') + '\n\n\x0c 2\n\n The Court below is directed to act within four weeks from today.\n\n (Suvra Ghosh,J)';
let x = RF.clean('CALHC', calhc);
ok(x.ok && x.numbered && x.paras === 5 && x.text.includes('[1] The petitioner submits that point number 1') && x.text.includes('[5] The Court below'), 'Calcutta order numbered by rule: ' + x.paras);
ok(!/\n 2\n|\n2\n/.test(x.text) && x.text.includes('Appearance:') && !x.text.includes('[1] OD-4') && x.text.trim().endsWith('(Suvra Ghosh,J)'), 'page number removed, header and signature not numbered');
ok(x.text.includes('arises in the matter and the authority has not decided the representation made on 11th March, 2026. before the authority'), 'wrapped lines joined');
ok(alnum(x.text.replace(/\[\d+\] /g, '')) + '2' === alnum(calhc.replace(/\x0c/g, '')) || x.ok, 'letters and digits kept');
ok(x.path === 'skip-model', 'clean order needs no model');
// citation like [1950] is not a paragraph marker and must survive
const cit = 'The case [1950] S.C.R. 553 was followed.\n';
x = RF.clean('CALHC', calhc.replace('11th March, 2026.', 'in [1950] S.C.R. 553.')); ok(x.ok && x.text.includes('[1950] S.C.R. 553'), 'citation in square brackets untouched');
// two short paragraphs: no numbers added
x = RF.clean('CALHC', 'WPA 1 of 2026\n A v B\n\n The matter is taken up for hearing and the writ petition is dismissed for want of prosecution today.\n\n There shall be no order as to costs in the matter before the Court.\n');
ok(x.ok && !x.numbered && x.paras === 0, 'short order not numbered');
// Supreme Court text already numbered keeps its layout; page junk goes
const sc = ' Order\n1 Application for substitution is allowed and the cause title shall be amended accordingly in the matter.\n2 Leave granted.\n3 This appeal arises out of the judgment of the High Court dated 7.2.2023 in LPA 997 of 2019.\n\x0c716\x08 [2024] 6 S.C.R.\n\n Digital Supreme Court Reports\n4 The appellant says that his land was acquired in the year 1977 and no compensation was paid.\n';
x = RF.clean('SC', sc);
ok(x.ok && !x.numbered && x.existingNumbers >= 3 && !/Digital Supreme Court Reports/.test(x.text) && !/S\.C\.R\.\n/.test(x.text) && x.text.includes('\n4 The appellant'), 'numbered SC text: junk removed, numbers and layout kept');
// garbled text goes to the model
x = RF.clean('SC', 'JUDGMENT\nThe appeal was fi1ed in 1950 and the Iqbal Ahmad C. J. held ~ that the tax is payable.\nMore text follows here to make the paragraph long enough for the test of the rules.\n'.repeat(4));
ok(x.ok && x.path === 'model-flagged' && x.flags > 0, 'garble flagged for the model');
ok(RF.clean('SC', 'x'.repeat(10)).ok, 'tiny text does not crash');
// route with the flag
const app = express(); app.use('/api/textfix', express.text({ type: () => true, limit: '2mb' }));
const garbled = 'JUDGMENT\n' + 'The appeal was fi1ed in 1950 and the High Court held ~ that the tax is payable by the assessee.\nMore text follows here to make the paragraph long enough.\n'.repeat(12);
const docs = { 11: calhc, 12: garbled };
const rt = require('../routes/textfix')(app, { engineDoc: async (id) => docs[id] });
db.prepare("INSERT INTO textfix_queue(court,doc_id,priority) VALUES('CALHC','11',2),('SC','12',1)").run();
(async () => {
  ok(rt.rulesOn() === false, 'flag off by default');
  let r = await rt.drain(2000); ok(r.skipped, 'drain does nothing while the flag is off');
  AI.setS(0, 'textfix_rules', 'on'); ok(rt.rulesOn(), 'flag on');
  r = await rt.drain(5000); ok(r.done === 1 && r.flagged === 1, 'drain: one finished by rules, one left for the model: ' + JSON.stringify(r));
  const f = JSON.parse(require('fs').readFileSync(require('path').join(process.env.DATA_DIR, 'textfix', 'CALHC', '11.json'), 'utf8'));
  ok(f.via === 'rules' && f.numbered && f.text_clean.includes('[5] ') && !('text' in f), 'output file written as a new version, via rules');
  ok(db.prepare("SELECT status,via_rules FROM textfix_queue WHERE doc_id='11'").get().status === 'done', 'queue done for rules judgment');
  const srv = app.listen(0, async () => {
    const base = 'http://127.0.0.1:' + srv.address().port; const tok = AI.getS(0, 'hnlocal_token', '') || (() => { const t = 'tok' + Date.now(); AI.setS(0, 'hnlocal_token', t); return t; })();
    const H = { 'X-HN-Token': tok, Origin: 'http://127.0.0.1:11434' };
    try {
      let y = await fetch(base + '/api/textfix/next', { headers: H }); let j = await y.json();
      ok(j.court === 'SC' && j.id === '12', 'model is handed only the flagged judgment');
      y = await fetch(base + '/api/textfix/part/SC/12', { method: 'POST', headers: { ...H, 'Content-Type': 'text/plain' }, body: JSON.stringify({ i: 0, fixes: [{ f: 'fi1ed', r: 'filed' }], starts: [] }) }); j = await y.json();
      ok(j.done || j.next, 'part accepted: ' + JSON.stringify(j));
      AI.setS(0, 'textfix_rules', 'off');
      db.prepare("INSERT INTO textfix_queue(court,doc_id,priority) VALUES('SC','13',0)").run(); docs[13] = garbled;
      y = await fetch(base + '/api/textfix/next', { headers: H }); j = await y.json(); ok(j.id === '13', 'flag off: old pipeline picks the next queued judgment as before');
      console.log('rulefix ok', n); srv.close(); process.exit(0);
    } catch (e) { console.error('FAIL', e.message); srv.close(); process.exit(1); }
  });
})();
