'use strict';
/* Release 79z: tools/bare-import.js matches a file name that differs from the mapping only in capitals, spaces or punctuation.
   Nothing is guessed: letters and digits must be the same, in the same order.   Run: node test/bareimport.js */
const path = require('path');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const T = require('../tools/bare-import.js');
const map = { MadrasCivilCourts1873: 'c1873-3', Limitation1963: 'c1963-36', Finance2019: 'c2019-7', FinanceNo22019: 'c2019-23', 'Coal-Mines1974': 'c1974-26', CoalMines1974: 'c1974-99' };
let r = T.matchNames(['MadrasCivilCourtS1873', 'Limitation1963', 'Unknown1900'], map);
ok(r.MadrasCivilCourtS1873.key === 'MadrasCivilCourts1873' && r.MadrasCivilCourtS1873.id === 'c1873-3' && r.MadrasCivilCourtS1873.near === true, 'a capital-letter difference is matched to the mapping row');
ok(r.Limitation1963.key === 'Limitation1963' && !r.Limitation1963.near, 'an exact name stays exact');
ok(!r.Unknown1900.id && r.Unknown1900.why === 'not in the mapping', 'an unknown name is still left out');
r = T.matchNames(['Madras Civil Courts, 1873', 'limitation_1963'], map);
ok(r['Madras Civil Courts, 1873'].key === 'MadrasCivilCourts1873' && r.limitation_1963.id === 'c1963-36', 'spaces, commas and underscores do not matter');
r = T.matchNames(['Finance2018', 'FinanceNo32019', 'MadrasCivilCourt1873', 'MadrasCivilCourts1837'], map);
ok(Object.values(r).every((x) => !x.id), 'a different year, number or letter is never matched (no guessing)');
r = T.matchNames(['coalmines1974'], map);
ok(!r.coalmines1974.id && /more than one mapping row/.test(r.coalmines1974.why), 'a name that fits two mapping rows is left out');
r = T.matchNames(['MadrasCivilCourtS1873', 'madrascivilcourts1873'], map);
ok(!r.MadrasCivilCourtS1873.id && !r.madrascivilcourts1873.id && /more than one file/.test(r.madrascivilcourts1873.why), 'two files that fit the same row are both left out');
r = T.matchNames(['MadrasCivilCourtS1873', 'MadrasCivilCourts1873'], map);
ok(r.MadrasCivilCourts1873.id === 'c1873-3' && !r.MadrasCivilCourtS1873.id && /same Act as the file/.test(r.MadrasCivilCourtS1873.why), 'the exact file wins; its near twin is left out');
ok(T.plainName('Mádras  Civil-Courts_1873') === 'madrascivilcourts1873' && T.matchNames([''], map)[''].why === 'not in the mapping', 'accents are folded; an empty name matches nothing');
const real = require(path.join('..', 'tools', 'bare-import-map.json')).map, seen = {}; let clash = 0;
for (const k of Object.keys(real)) { const p = T.plainName(k); if (seen[p]) clash++; seen[p] = k; }
ok(clash === 0 && T.matchNames(['MadrasCivilCourtS1873'], real).MadrasCivilCourtS1873.id === real.MadrasCivilCourts1873, 'the real mapping has no two rows with the same plain name, and the reported file now matches');
console.log(`bareimport (79z): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
