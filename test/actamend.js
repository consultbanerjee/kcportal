'use strict';
// Acts keep-updated: kind detection, amendment reading, preview/apply safety, replace decision, listing parser.
const assert = require('assert'); const AM = require('../lib/actamend'), W = require('../lib/actwatch');
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); };
// kind
ok(AM.kind('x', { title: 'The Indian Evidence (Amendment) Act, 2023' }) === 'amendment', 'amendment by title');
ok(AM.kind('AN\nAn Act further to amend the Indian Evidence Act, 1872.\nBE it enacted', {}) === 'amendment', 'amendment by head');
ok(AM.kind('ARRANGEMENT OF SECTIONS', { title: 'The Indian Evidence Act, 1872' }) === 'consolidated', 'consolidated');
ok(AM.kind('x', { title: 'The Repealing and Amending Act, 2023' }) === 'repeal', 'repeal');
// target
const t = AM.target('An Act further to amend the Indian Evidence Act, 1872.\nBE it enacted by Parliament');
ok(t && t.year === 1872 && /Indian Evidence/.test(t.title), 'target');
const rows = [{ id: 'c1872-1', name: 'The Indian Evidence Act, 1872', year: 1872, no: 1 }, { id: 'c1900-9', name: 'The Other Act, 1900', year: 1900 }];
ok(AM.findTarget(rows, t).length === 1, 'findTarget');
// decide
const d = (s, f, r) => AM.decide(s, f, r).auto;
ok(d({ as_on: '2020-01-01', count: 100 }, { as_on: '2024-01-01', count: 105, split: 'draft-auto-pass' }) === true, 'newer replaces');
ok(d({ as_on: '2020-01-01', count: 100 }, { as_on: '2019-01-01', count: 100, split: 'draft-auto-pass' }) === false, 'older held');
ok(d({ as_on: '2020-01-01', count: 100 }, { as_on: '2024-01-01', count: 60, split: 'draft-auto-pass' }) === false, 'sharp drop held');
ok(d({ as_on: '2020-01-01', count: 100 }, { as_on: '2024-01-01', count: 100, split: 'draft-auto-pass' }, true) === false, 'repealed held');
ok(d({ as_on: null, count: 100 }, { as_on: '2024-01-01', count: 100, split: 'draft-auto-pass' }) === false, 'no stored date held');
ok(d({ as_on: '2020-01-01', count: 100 }, { as_on: '2024-01-01', count: 100, split: 'other' }) === false, 'poor split held');
// parse + preview + apply
const AMT = `THE INDIAN EVIDENCE (AMENDMENT) ACT, 2023
[5th April, 2023.]
An Act further to amend the Indian Evidence Act, 1872.
BE it enacted by Parliament as follows:
1. Short title and commencement.\u2014(1) This Act may be called the Indian Evidence (Amendment) Act, 2023.
   (2) It shall come into force on such date as the Central Government may, by notification, appoint.
2. Amendment of section 3.\u2014In section 3 of the Indian Evidence Act, 1872 (hereinafter referred to as the principal Act), for the words \u201ctwo years\u201d, the words \u201cthree years\u201d shall be substituted.
3. Amendment of section 5.\u2014In section 5 of the principal Act, the words \u201cor otherwise\u201d shall be omitted.
4. Amendment of section 6.\u2014In section 6 of the principal Act, after the words \u201csubject to\u201d, the words \u201cthe provisions of\u201d shall be inserted.
5. Substitution of new section for section 7.\u2014For section 7 of the principal Act, the following section shall be substituted, namely:\u2014
   \u201c7. Facts. A fact is relevant when the court so holds.\u201d.
6. Insertion of new section 7A.\u2014After section 7 of the principal Act, the following section shall be inserted, namely:\u2014
   \u201c7A. New rule. A new rule applies.\u201d.
7. Amendment of section 9.\u2014In section 9 of the principal Act, for the words \u201cthe\u201d, the words \u201cthat\u201d shall be substituted.
8. Omission of section 8.\u2014Section 8 of the principal Act shall be omitted.
9. Amendment of section 4.\u2014In section 4 of the principal Act, some clause shall be re-arranged as the court thinks fit.
`;
ok(AM.commencement(AMT) === true, 'commencement flagged');
ok(AM.assentDate(AMT) === '2023-04-05', 'assent ' + AM.assentDate(AMT));
const ch = AM.parseChanges(AMT);
ok(ch.length === 8, 'eight changes, got ' + ch.length + ' ' + ch.map((c) => c.op).join());
const sec = (num, text) => ({ num, heading: '', part: '', text, status: 'in_force', notes: [] });
const cur = [sec('3', '3. The term is two years from the date.'), sec('4', '4. Plain.'), sec('5', '5. A fact or otherwise a thing.'), sec('6', '6. The rule is subject to\n   the court.'), sec('7', '7. Old.'), sec('8', '8. Gone soon.'), sec('9', '9. the cat and the dog.')];
const pv = AM.preview(cur, ch);
ok(pv[0].ok && /three years/.test(pv[0].after), 'substitute');
ok(pv[1].ok && !/otherwise/.test(pv[1].after), 'omit words');
ok(pv[2].ok && /subject to the provisions of/.test(pv[2].after), 'insert after across line break');
ok(pv[3].ok && /relevant when the court/.test(pv[3].after), 'replace section');
ok(pv[4].ok && pv[4].section === '7A', 'insert section');
ok(!pv[5].ok && /occur 2 times/.test(pv[5].why), 'ambiguous words not applied');
ok(pv[6].ok && pv[6].op === 'omit_section', 'omit section');
ok(!pv[7].ok && pv[7].op === 'manual', 'unreadable change left by hand');
const res = AM.apply(cur, ch, [], 'the Act');
ok(res.applied.length === 6 && res.left.length === 2, 'applied 6, left 2: ' + res.applied.length + '/' + res.left.length);
ok(res.sections.map((s) => s.num).join() === '3,4,5,6,7,7A,8,9', 'order ' + res.sections.map((s) => s.num).join());
ok(/Omitted by/.test(res.sections.find((s) => s.num === '8').text), 'omitted text');
ok(res.sections.find((s) => s.num === '9').text === cur[6].text, 'ambiguous section untouched');
ok(cur[0].text.includes('two years'), 'input not mutated');
ok(AM.apply(cur, ch, [1], 'x').applied.indexOf(1) < 0, 'skip honoured');
// listing parser
const txt = W.plain('<li>The Code of Civil Procedure (Amendment) Act, 2025 &nbsp; 04.07.2025</li><li>The Foo Bar Ordinance, 2026</li><li>The Repealing and Amending Act, 2025</li><li>The Plain Act, 2020</li><li>The Jan Vishwas (Amendment of Provisions) Act, 2023</li>');
const it = W.parseListing(txt);
ok(it.length === 4 && it.every((x) => x.title !== 'The Plain Act, 2020'), 'listing ' + it.map((x) => x.title).join('|'));
ok(it[0].date === '2025-07-04', 'date ' + it[0].date);
const mt = W.match(it, [{ id: 'c1908-5', name: 'The Code of Civil Procedure, 1908', year: 1908 }], { 'c1908-5': { act: { as_on: '2024-01-01' } } });
ok(mt[0].targets.length === 1 && !mt[0].multi, 'matched target');
ok(mt[1].multi || !mt[1].targets.length, 'ordinance without register act');
ok(mt.find((x) => x.kind === 'repeal').multi, 'repeal flagged');
ok(W.waiting(mt[0], '2024-01-01') && !W.waiting(mt[0], '2025-12-01'), 'waiting by date');
console.log('actamend: ' + n + ' checks passed');
