'use strict';
// Act splitter and batch publish (79y): table reading, repealed sections, as-on date, register id on the draft, held text, verified text never replaced.
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'actsplit-'));
process.env.KC_NO_TIMERS = '1';
const AS = require('../lib/actsplit'), AU = require('../lib/actupload'), B = require('../lib/bare');
const { db } = require('../db');
let ok = 0, bad = 0; const t = (n, c) => { if (c) ok++; else { bad++; console.log('FAIL ' + n); } };

// ---- a small Act in the usual layout: the table lists PREAMBLE first, a chapter title sits at the margin, one section is repealed
const mk = (o) => [
  'THE SAMPLE CONTRACTS ACT, 1872', '                 ____________', '            ARRANGEMENT OF SECTIONS', '                 ____________', 'SECTIONS',
  o.preamble ? '   PREAMBLE' : '', '                        PRELIMINARY',
  '   1. Short title.', '      Extent.', '   2. Interpretation-clause.', 'CHAPTER I', 'OF THE COMMUNICATION OF PROPOSALS',
  '   3. Communication, acceptance and revocation of proposals.', '   4. [Repealed.]', '   5. Power to make rules.',
  'THE SAMPLE CONTRACTS ACT, 1872', 'ACT NO. 9 OF 1872', ' [As on the 30th August, 2026]', '                                   [25th April, 1872.]',
  'An Act to define and amend certain parts of the law relating to contracts.', 'WHEREAS it is expedient to define certain parts of the law; It is hereby enacted as follows:\u2014',
  '                        PRELIMINARY',
  '    1. Short title.\u2014This Act may be called the Sample Contracts Act, 1872.',
  '    Extent.\u2014It extends to the whole of India.',
  '    2. Interpretation-clause.\u2014In this Act the following words are used in the following senses.',
  '                         CHAPTER I', '          OF THE COMMUNICATION OF PROPOSALS',
  '    3. Communication, acceptance and revocation of proposals.\u2014The communication of proposals is deemed to be made by any act of the party proposing.',
  '    1. Subs. by Act 3 of 1951, s. 3 and the Schedule, for certain words.',
  o.repealed ? '    4. [Amendment of Act 4 of 1882.] Rep. by the Repealing and Amending Act, 1914 (10 of 1914), s. 3 and the Second Schedule.' : '    4. Something else entirely.\u2014Words that have nothing to do with the table.',
  '    5. Power to make rules.\u2014The Central Government may make rules to carry out the purposes of this Act.',
  'THE SCHEDULE', 'Enactments affected.', ''].join('\n');
const TXT = mk({ preamble: true, repealed: true });
let r = AS.splitAct(TXT);
t('table read although it lists PREAMBLE first', r.toc.length === 5 && r.toc[0].num === '1');
t('chapter title at the margin is not part of a heading', r.toc[1].heading === 'Interpretation-clause.' && !/COMMUNICATION OF/.test(r.toc[1].heading));
t('heading keeps its own second line', /Short title\. Extent\./.test(r.toc[0].heading));
t('all five sections found in order', r.sections.length === 5 && r.checks.in_order && r.checks.all_sections_found);
t('repealed section confirmed by the word in the body', r.checks.headings_confirmed && r.status === 'draft-auto-pass');
t('footnote line is not taken as a section start', /^\s*3\. Communication/.test(r.sections[2].text) && /Subs\. by Act 3 of 1951/.test(r.sections[2].text));
t('schedule stays out of the last section', !/Enactments affected/.test(r.sections[4].text));
t('no word lost or changed', r.checks.no_loss === true);
t('every section text is cut from the source as it stands', r.sections.every((s) => TXT.includes(s.text)));
const r2 = AS.splitAct(mk({ preamble: true, repealed: false }));
t('a table entry [Repealed.] is not confirmed by an unrelated body line', r2.status === 'draft-flagged' && r2.problems.some((p) => /heading not confirmed for 4/.test(p)));
const r3 = AS.splitAct(mk({ preamble: false, repealed: true }));
t('table without a PREAMBLE line still read', r3.status === 'draft-auto-pass' && r3.toc.length === 5);
t('PREAMBLE after the entries still ends the table', (() => { const x = AS.parseToc(['ARRANGEMENT OF SECTIONS', ' 1. Short title.', ' 2. Definitions.', 'PREAMBLE', ' 1. Short title.\u2014text']); return x.entries.length === 2 && x.end === 3; })());
t('text with no table is flagged, never passed', AS.splitAct('An Act\n1. Short title.\u2014x\n2. Other.\u2014y\n').status === 'draft-flagged');

// ---- as-on date
t('as on the 30th August, 2026', AU.asOn(TXT) === '2026-08-30');
t('as on 1 January 2024', AU.asOn('X\n[As on 1 January 2024]\n') === '2024-01-01');
t('updated up to 31.03.2024', AU.asOn('updated up to 31.03.2024') === '2024-03-31');
t('no date gives null', AU.asOn('THE ACT\nNothing here') === null);
t('a future date is refused', AU.asOn('as on the 1st January, 2999') === null);

// ---- routes, called directly (the relay key and Super Admin gates are the same ones the other routes use)
const H = {}; const reg = (m) => (p, ...h) => { H[m + ' ' + p] = h[h.length - 1]; };
require('../routes/actsplit')({ get: reg('GET'), put: reg('PUT'), post: reg('POST'), delete: reg('DELETE') });
const call = async (key, o) => { const res = { code: 200, status(c) { this.code = c; return this; }, json(x) { this.body = x; return this; } }; await H[key](Object.assign({ params: {}, headers: {}, query: {}, body: '', user: { id: 1 }, ip: '127.0.0.1', socket: {} }, o), res); return res; };
(async () => {
  t('publish-batch route exists', typeof H['POST /api/actsplit/publish-batch'] === 'function');
  let x = await call('PUT /api/actsplit/source/:short', { params: { short: 'SampleContracts1872' }, headers: { 'x-act-id': 'zzz-nope' }, body: TXT });
  t('unknown register id refused', x.code === 400);
  x = await call('PUT /api/actsplit/source/:short', { params: { short: 'SampleContracts1872' }, headers: { 'x-act-id': 'c1872-9' }, body: TXT });
  t('text accepted with its register id', x.code === 200 && x.body.status === 'draft-auto-pass' && x.body.act_id === B.resolveId('c1872-9'));
  t('register id kept on the draft', db.prepare('SELECT act_id FROM actsplit_drafts WHERE short=?').get('SampleContracts1872').act_id === B.resolveId('c1872-9'));
  x = await call('PUT /api/actsplit/source/:short', { params: { short: 'NoIdAct1900' }, body: TXT });
  t('text without an id is stored', x.code === 200 && x.body.act_id === null);
  x = await call('PUT /api/actsplit/source/:short', { params: { short: 'Flagged1901' }, headers: { 'x-act-id': 'c1908-5' }, body: mk({ preamble: true, repealed: false }) });
  t('flagged draft stored', x.code === 200 && x.body.status === 'draft-flagged');
  const longName = 'A'.repeat(99) + '1999';
  x = await call('PUT /api/actsplit/source/:short', { params: { short: longName }, body: TXT }); t('short name up to 120 letters accepted', x.code === 200);
  x = await call('PUT /api/actsplit/source/:short', { params: { short: 'A'.repeat(121) }, body: TXT }); t('longer short name refused', x.code === 400);

  x = await call('POST /api/actsplit/publish-batch', { body: JSON.stringify({ dry: true }) });
  t('dry run counts and changes nothing', x.body.dry === true && x.body.published === 1 && B.state().ready_acts === 0);
  t('draft without an id is skipped with the reason', x.body.skipped.some((s) => s.short === 'NoIdAct1900' && /register id/.test(s.why)));
  x = await call('POST /api/actsplit/publish-batch', { body: '{}' });
  const id = B.resolveId('c1872-9');
  t('batch published the one clean draft', x.code === 200 && x.body.published === 1 && x.body.sections === 5 && x.body.failed.length === 0);
  let n = B.node(id, 'act'); t('Act is open as held text', n && !n.soon && n.meta.grade === 'held' && n.toc.length === 5);
  t('as-on date taken from the text', n.meta.as_on === '2026-08-30');
  t('held text is never called stale', n.meta.stale === false);
  t('state counts it as held', B.state().held_acts === 1 && B.state().verified_acts === 0 && B.state().held_list.includes(id) && B.state().live);
  t('flagged draft was not published', db.prepare("SELECT status FROM actsplit_drafts WHERE short='Flagged1901'").get().status === 'draft-flagged' && !B.hasText(B.resolveId('c1908-5')));
  t('draft marked published and its source removed', db.prepare("SELECT status FROM actsplit_drafts WHERE short='SampleContracts1872'").get().status === 'published' && !fs.existsSync(path.join(process.env.DATA_DIR, 'actsplit', 'src', 'SampleContracts1872.txt.gz')));
  t('section text is the source text', B.section(id, 'act', '3').text.includes('The communication of proposals is deemed'));
  x = await call('PUT /api/actsplit/source/:short', { params: { short: 'SampleContracts1872' }, headers: { 'x-act-id': 'c1872-9' }, body: TXT });
  t('published draft cannot be overwritten by a re-send', x.code === 409);

  // a second text for the same Act: skipped unless replace is asked
  await call('PUT /api/actsplit/source/:short', { params: { short: 'SampleContractsB1872' }, headers: { 'x-act-id': 'c1872-9' }, body: TXT });
  x = await call('POST /api/actsplit/publish-batch', { body: '{}' });
  t('an Act that already has text is skipped', x.body.published === 0 && x.body.skipped.some((s) => s.short === 'SampleContractsB1872' && /already has text/.test(s.why)));
  x = await call('POST /api/actsplit/publish-batch', { body: JSON.stringify({ replace: true, shorts: ['SampleContractsB1872'] }) });
  t('held text replaced when asked', x.body.published === 1 && fs.existsSync(path.join(process.env.DATA_DIR, 'bare', id, 'act.prev')));

  // verified text is never replaced by the batch
  B.feed({ act_id: 'c1908-5', node_id: 'act', status: 'published', verified_through: '2026-12-20', expected_sections: 1, sections: [{ num: '1', text: 'Verified text.' }] });
  db.prepare("UPDATE actsplit_drafts SET status='draft-auto-pass' WHERE short='Flagged1901'").run();
  x = await call('POST /api/actsplit/publish-batch', { body: JSON.stringify({ replace: true }) });
  t('verified text is never replaced', x.body.published === 0 && x.body.skipped.some((s) => s.short === 'Flagged1901' && /verified/.test(s.why)) && B.section('c1908-5', 'act', '1').text === 'Verified text.');
  t('state after: one verified, one held', B.state().verified_acts === 1 && B.state().held_acts === 1);

  // single publish from the review route is held text too, and reads a JSON body that arrives as text
  db.prepare("UPDATE actsplit_drafts SET status='draft-auto-pass', act_id=NULL WHERE short='NoIdAct1900'").run();
  x = await call('POST /api/actsplit/publish/:short', { params: { short: 'NoIdAct1900' }, body: JSON.stringify({ act_id: 'c1882-4' }) });
  t('single publish works with a JSON body and is held', x.code === 200 && B.node('c1882-4', 'act').meta.grade === 'held');
  x = await call('POST /api/actsplit/review/:short', { params: { short: 'Flagged1901' }, body: JSON.stringify({ note: 'read by a person' }) });
  t('review note saved from a JSON body', x.code === 200 && db.prepare("SELECT note FROM actsplit_drafts WHERE short='Flagged1901'").get().note === 'read by a person');

  // the import tool: no key in it, reads the folder and the mapping, uses the relay key from the environment only
  const tool = fs.readFileSync(path.join(__dirname, '..', 'tools', 'bare-import.js'), 'utf8');
  t('import tool takes the key from the environment only', /process\.env\.BARE_RELAY_KEY/.test(tool) && !/x-relay-key': '[A-Za-z0-9]/.test(tool));
  t('import tool sends x-act-id and calls publish-batch', /'x-act-id': id/.test(tool) && /\/api\/actsplit\/publish-batch/.test(tool));
  const map = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'tools', 'bare-import-map.json'), 'utf8')).map;
  t('mapping: every id is an Act in the register, none twice', Object.keys(map).length >= 799 && Object.values(map).every((v) => B.resolveId(v)) && new Set(Object.values(map)).size === Object.keys(map).length);
  t('mapping carries no source name or link', !/http|india ?code|gov\.in|manupatra|scc/i.test(JSON.stringify(map)));
  console.log(`actsplit: ${ok} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL crashed: ' + (e && e.stack || e)); process.exit(1); });
