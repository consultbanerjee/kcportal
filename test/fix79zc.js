'use strict';
/* Release 79zc: the leftovers of the clean-up release (owner order 26.12.2026), each proved here.
   (a) no law-report name beside a case name: only the court's own numbers are shown; the stored record is not changed
   (b) the Bills list "Overdue" filter counts the same way as the Accounts overdue total (the books)
   (c) Court links on a phone: every section is a card that opens on a tap
   (d) Voice Notes is out of the old-style menu; its address still opens
   No database is needed.   Run: node test/fix79zc.js */
const fs = require('fs'), path = require('path');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const root = path.join(__dirname, '..'), rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// ---------- (a) the display rule ----------
const CS = require('../lib/citeshow').show;
const app = rd('public/app.js');
const rxLine = app.split('\n').find((l) => l.startsWith('const CSHOW_RX = ')), fnLine = app.split('\n').find((l) => l.startsWith('const cshow = '));
ok(rxLine && fnLine, 'the screen has the same rule (cshow in public/app.js)');
const cshow = new Function(rxLine + '\n' + fnLine + '\nreturn cshow;')();
const CASES = [
  ['AIR 1973 SC 1461', ''], ['(1973) 4 SCC 225', ''], ['2023 SCC OnLine Cal 123', ''], ['MANU/SC/0445/1973', ''], ['[1932] AC 562', ''], ['2014 Cri LJ 123', ''],
  ['(2014) 8 SCC (Cri) 449', ''], ['2019 (2) CHN 45', ''], ['ILR 2015 (2) Cal 44', ''], ['2020 (3) SCALE 11', ''], ['JT 2001 (4) SC 1', ''], ['', ''], [null, ''], [undefined, ''],
  ['2024 INSC 12', '2024 INSC 12'], ['2024:CHC-AS:123', '2024:CHC-AS:123'], ['2023:DHC:4567-DB', '2023:DHC:4567-DB'], ['[1973] Supp. S.C.R. 1', '[1973] Supp. S.C.R. 1'], ['1950 SCR 88', '1950 SCR 88'],
  ['(1973) 4 SCC 225; AIR 1973 SC 1461; 2024 INSC 12', '2024 INSC 12'], ['(1978) 2 SCR 621, AIR 1978 SC 597', '(1978) 2 SCR 621'], ['(1950) SCR 88 : AIR 1950 SC 27', '(1950) SCR 88'],
  ['2024 INSC 12; 2024 INSC 12', '2024 INSC 12'],
];
for (const [inp, out] of CASES) { ok(CS(inp) === out, 'server rule: ' + JSON.stringify(inp) + ' -> ' + JSON.stringify(CS(inp))); ok(cshow(inp) === out, 'screen rule: ' + JSON.stringify(inp) + ' -> ' + JSON.stringify(cshow(inp))); }
const NAMES = /\b(?:AIR|SCC|SCALE|MANU|CHN|CWN|Cri\s?LJ|JT)\b/;
for (const [inp] of CASES) ok(!NAMES.test(CS(inp)), 'no report name is left in what is shown: ' + JSON.stringify(inp));

// every screen that draws a citation passes it through the rule
const VIEWS = ['home', 'landmarks', 'desk', 'research', 'legalai', 'lawmap', 'args', 'find', 'office', 'ecourts', 'acts'];
for (const v of VIEWS) {
  const src = rd('private/views-' + v + '.js');
  const bare = src.match(/(?<!cshow\()\b[a-z]\.citation\b(?!\s*[:=])/g) || [];
  ok(bare.length === 0, 'views-' + v + '.js: a citation is never drawn as stored (' + bare.length + ' left)');
  ok(/cshow\(/.test(src), 'views-' + v + '.js uses the rule');
}
// no report name in hints and examples on the firm screens
for (const f of fs.readdirSync(path.join(root, 'private')).filter((x) => /^views-.*\.js$/.test(x))) ok(!/\bAIR\b|\bSCC\b/.test(rd('private/' + f)), f + ': no report name in the words on the screen');
ok(!/\bAIR\b|\bSCC\b/.test(app), 'public/app.js: no report name');

ok(require('../routes/foreign_seed.json').every((x) => !/\bAIR\b|All ER|\bSCC\b/.test(x.title + ' ' + x.subject + ' ' + x.court)), 'Foreign and pre-1950 list: no report name inside a case name');
// the printed law report, the judgment export, the everything-search and the judgment notes use the rule
ok(/v = CS\(v\); const r = rank\(v\)/.test(rd('lib/lawreport.js')) && /CS\(c\.citation\)/.test(rd('lib/lawreport.js')), 'Vakpati Law Report: Reported in and Precedents cited');
ok(/citeshow'\)\.show\(doc\.citation\)/.test(rd('lib/exportjudgment.js')), 'judgment export');
ok((rd('routes/caselaw.js').match(/citeshow'\)\.show\(d\.citation\)/g) || []).length === 3, 'case-law export and saved note');
ok(/citeshow'\)\.show\(r\.citation\)/.test(rd('routes/finder.js')), 'everything-search');
const JN = require('../lib/judgnote');
ok(JN.cleanCite('(1980) 2 SCC 565') === '' && JN.cleanCite('AIR 1978 SC 597; 2024 INSC 12') === '2024 INSC 12' && JN.cleanCite('2024:CHC-AS:9') === '2024:CHC-AS:9', 'judgment answers carry only the court\u2019s own numbers');
ok(JN.route('(2014) 8 SCC 273', 'auto') === 'citation' && JN.route('AIR 1978 SC 597') === 'citation', 'a search typed by any citation is still understood');
{
  const LR = require('../lib/lawreport');
  ok(typeof LR.build === 'function', 'law report still loads');
}

// ---------- (b) Bills: Overdue = the books ----------
const vb = rd('private/views-billing.js');
const fnSrc = vb.slice(vb.indexOf('function accOverdue(B) {'), vb.indexOf('/* ---- Overview ---- */'));
const accOverdue = new Function(fnSrc + '\nreturn accOverdue;')();
ok(accOverdue(null) === null && accOverdue({}) === null, 'no books answer: the old bill-by-bill count is the fallback');
{
  // the case of test/fix79za.js: two old bills (10,000 and 5,000), 12,000 paid on account; the books say 1 bill overdue, 3,000
  const B = { overdue_ids: [2], overdue_count: 1, overdue_paise: 300000, receivables: [{ invoices: [{ id: 2, due_paise: 300000 }, { id: 3, due_paise: 700000 }] }] };
  const OV = accOverdue(B), rows = [{ id: 1, status: 'sent', total_paise: 1000000, paid_paise: 0, due_date: '2026-02-10' }, { id: 2, status: 'sent', total_paise: 500000, paid_paise: 0, due_date: '2026-04-10' }, { id: 3, status: 'sent', total_paise: 700000, paid_paise: 0, due_date: '2099-01-01' }];
  const isOver = (i) => OV.has(i.id), left = (i) => OV.get(i.id);
  ok(rows.filter(isOver).length === B.overdue_count, 'the filter shows as many bills as the Accounts total counts (1, not 2)');
  ok(rows.filter(isOver).reduce((s, i) => s + left(i), 0) === B.overdue_paise, 'and the amounts add up to the Accounts overdue total (3,000)');
}
ok(/GET\('\/api\/books'\)\.catch\(\(\) => null\)/.test(vb) && /const OV = accOverdue\(BK\), isOver = \(i\) => \(OV \? OV\.has\(i\.id\)/.test(vb), 'the Bills list asks the books and uses its list of overdue bills');
ok(/isOver\(i\) \? leftOf\(i\)/.test(vb), 'an overdue row shows the money still due as the books count it');
ok(/overdue_ids: od\.ids/.test(rd('routes/books.js')) && /invoices: open/.test(rd('routes/books.js')), 'the books answer carries the list (no change on the server)');

// ---------- (c) Court links on a phone ----------
const vr = rd('private/views-repo.js'), css = rd('public/style.css');
ok(/const fold = typeof KCPhone !== 'undefined' && KCPhone\.isPhone\(window\.innerWidth\)/.test(vr), 'the fold is used only on a phone');
ok(/<details class="card repo-fold"\$\{openAll \? ' open' : ''\}><summary>/.test(vr) && /openAll = !!q \|\| cats\.length === 1/.test(vr), 'sections are closed cards; a search or a single section is open');
ok(/<span class="mute">\$\{ls\.length\}<\/span><\/span><\/summary>/.test(vr), 'each card says how many links it holds');
ok(/\$\{fold \? '<\/details>' : '<\/div>'\}/.test(vr) && /`<div class="card"><h2>\$\{esc\(c\.cat\)\}<\/h2>`/.test(vr), 'on a wide screen the page is as before');
ok(/details\.repo-fold>summary\{[^}]*min-height:44px/.test(css), 'the card heading is finger size');
const KP = require('../private/views-phone.js');
ok(KP.isPhone(390) && !KP.isPhone(1280) && KP.limitOf(73, 0) === 25 && !KP.skipPath('#/repository/all'), 'a long section inside a card still gets 25 rows and Show more');

// ---------- (d) Voice Notes out of the old-style menu ----------
ok(!/'#\/voicenotes'/.test(app) && !/Voice Notes/.test(app), 'the old-style menu, its sections and the old home boxes no longer list Voice Notes');
ok(/route\(\/\^\\\/voicenotes\$\//.test(rd('private/views-voice.js')), 'the address #/voicenotes still opens the screen');
ok(/own: \['\/files', '\/fetch', '\/voicenotes'\]/.test(rd('private/views-tabs.js')), 'and it still has an owner tab in the new menu');

// ---------- version ----------
ok((rd('public/index.html').match(/\?v=79z[c-z]/g) || []).length === 4 && !/\?v=79zb/.test(rd('public/index.html')) && /kc-shell-v79z[c-z]/.test(rd('public/sw.js')) && /views-home\.js\?v=79z[c-z]/.test(rd('private/views-tabs.js')), 'version 79zc or later in the four places, the cache name and the home script');
ok(/79zc/.test(rd('routes/journal.js')), 'Build Journal row for 79zc');

console.log('fix79zc tests: ' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
