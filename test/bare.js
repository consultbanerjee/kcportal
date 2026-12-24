'use strict';
// Bare Act library (75h): tree is sound, the factory feed is strict, nothing shows until published.
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bare-'));
process.env.KC_NO_TIMERS = '1';
const B = require('../lib/bare');
let ok = 0, bad = 0; const t = (n, c) => { if (c) ok++; else { bad++; console.log('FAIL ' + n); } };
const throws = (f) => { try { f(); return false; } catch (e) { return e.status === 400; } };

const T = B.TREE.acts, ids = new Set(T.map((a) => a.id));
t('41 Acts in the tree', T.length >= 40);
t('unique Act ids', ids.size === T.length);
t('child ids unique', new Set(T.flatMap((a) => a.children.map((c) => c.id))).size === T.reduce((s, a) => s + a.children.length, 0));
t('every child kind known', T.every((a) => a.children.every((c) => B.KINDS[c.kind])));
t('replace links are two-way', T.every((a) => a.replaces.every((r) => !r.id || !ids.has(r.id) || T.find((x) => x.id === r.id).replaced_by.some((y) => y.id === a.id))));
t('IPC is repealed and points to BNS', T.find((a) => a.id === 'ipc-1860').tag === 'repealed' && T.find((a) => a.id === 'ipc-1860').replaced_by[0].id === 'bns-2023');

// before any feed: Coming soon everywhere
let s = B.state(); t('closed when nothing is published (auto)', !s.live && s.ready_acts === 0);
t('act page lists groups', B.act('companies-2013').groups.length >= 4 && !B.act('companies-2013').ready);
let n = B.node('companies-2013', 'act'); t('Act text is Coming soon', n && n.soon === true);
t('unknown act is null', B.act('nope') === null && B.node('nope', 'act') === null);
const ix = B.index('C', [{ id: 9, name: 'Zoological Act, 1900', year: 1900, status: 'in_force' }, { id: 8, name: 'Companies Act, 2013', year: 2013, status: 'in_force' }]);
t('index merges engine names once', ix.filter((a) => /Companies Act, 2013/.test(a.name)).length === 1 && ix.some((a) => a.name.startsWith('Zoological')));
t('repealed Acts come last', ix.slice(-3).every((a) => a.tag === 'repealed'));
t('state index has WB Acts only from tree', B.index('WB', []).every((a) => a.jur === undefined) && B.index('WB', []).some((a) => a.id === 'wbao-1972'));

// strict feed
const good = { act_id: 'limitation-1963', node_id: 'act', status: 'published', verified_through: '2026-12-10', expected_sections: 2, sections: [{ num: '1', heading: 'Short title', text: 'This Act may be called the Limitation Act, 1963.' }, { num: '2A', heading: 'x', text: 'Text two.', notes: [{ n: '1', text: 'Substituted by Act 1 of 2000.' }] }] };
t('rejects draft', throws(() => B.feed(Object.assign({}, good, { status: 'draft' }))));
t('rejects unknown act', throws(() => B.feed(Object.assign({}, good, { act_id: 'zzz' }))));
t('rejects unknown node', throws(() => B.feed(Object.assign({}, good, { node_id: 'limitation-1963.rules9' }))));
t('rejects no verified date', throws(() => B.feed(Object.assign({}, good, { verified_through: '' }))));
t('rejects future date', throws(() => B.feed(Object.assign({}, good, { verified_through: '2999-01-01' }))));
t('rejects count mismatch', throws(() => B.feed(Object.assign({}, good, { expected_sections: 3 }))));
t('rejects duplicate section', throws(() => B.feed(Object.assign({}, good, { expected_sections: 2, sections: [good.sections[0], good.sections[0]] }))));
t('rejects empty text', throws(() => B.feed(Object.assign({}, good, { expected_sections: 1, sections: [{ num: '1', text: '  ' }] }))));
t('nothing shown after rejects', B.state().ready_acts === 0);
t('good feed accepted', B.feed(good).ok === true);
s = B.state(); t('auto opens after first Act', s.live && s.ready_acts === 1);
n = B.node('limitation-1963', 'act'); t('node ready with contents', !n.soon && n.toc.length === 2 && n.toc[1].num === '2A');
t('section with footnote', B.section('limitation-1963', 'act', '2A').notes.length === 1);
t('missing section is null', B.section('limitation-1963', 'act', '99') === null);
t('all() returns sections', B.all('limitation-1963', 'act').sections.length === 2);
t('stale flag false for fresh', B.node('limitation-1963', 'act').meta.stale === (Date.now() - Date.parse('2026-12-10') > 45 * 864e5));
B.feed(Object.assign({}, good, { verified_through: '2026-12-11' }));
t('previous edition kept', fs.existsSync(path.join(process.env.DATA_DIR, 'bare', 'limitation-1963', 'act.prev')));
t('index shows Act ready', B.index('C', []).find((a) => a.id === 'limitation-1963').ready === true);
B.setMode('off'); t('off closes it', !B.state().live); B.setMode('on'); t('on opens it', B.state().live); t('bad mode refused', B.setMode('x') === false);
t('path tricks refused', B.node('../etc', 'act') === null && B.section('limitation-1963', '../act', '1') === null);

// ---- Central Act register (75p)
const CI = B.centralIndex(); t('central register loaded', !!CI && CI.total > 5000);
const rows = JSON.parse(CI.json).rows, RB = Object.fromEntries(rows.map((r) => [r[0], r]));
t('ids unique and valid', new Set(rows.map((r) => r[0])).size === rows.length && rows.every((r) => /^[a-z0-9][a-z0-9._-]{0,80}$/.test(r[0])));
t('rb positions valid', rows.every((r) => r[5] == null || rows[r[5]]));
const leak = (JSON.stringify(rows) + JSON.stringify(B.act('c1962-52')) + JSON.stringify(B.list('c1962-52', 'notif', '', 1, ''))).toLowerCase();
t('no source leakage', !/ministry|_cen_|india code|press release|http/.test(leak));
t('baretree ids resolve', B.TREE.acts.every((a) => B.act(a.id) && B.act(a.id).id === a.id));
t('alias gives same page', B.act('c1860-45').id === 'ipc-1860');
let ip = B.act('ipc-1860'); t('IPC repealed by BNS from 2024-07-01', ip.tag === 'repealed' && ip.repeal.wef === '2024-07-01' && ip.repeal.by[0].id === 'bns-2023' && ip.replaced_by[0].id === 'bns-2023');
const bns = B.act('bns-2023'); t('BNS lists IPC among Acts it replaced', bns.replaces.some((x) => x.id === 'ipc-1860') && B.repeals('bns-2023', 1).items.some((x) => x.id === 'ipc-1860'));
const fa = B.act('c1948-63'); t('Factories Act 1948 repealed 2025-11-21 by OSH Code', fa && fa.tag === 'repealed' && fa.repeal.wef === '2025-11-21' && /Occupational Safety/.test(fa.repeal.by[0].name));
const it61 = B.act('c1961-43'); t('Income-tax 1961 repealed from 2026-04-01', it61 && it61.repeal && it61.repeal.wef === '2026-04-01');
t('every repeal link is two-way', rows.filter((r) => r[4] === 'R').slice(0, 400).every((r) => { const a = B.act(r[0]); return a.repeal.by.every((b) => { const x = B.repeals(b.id, 1); for (let p = 1; p <= x.pages; p++) if (B.repeals(b.id, p).items.some((i) => i.id === a.id)) return true; return false; }); }));
t('repeals ascending by year', (() => { const x = B.repeals('c1938-1', 1).items; return x.length === 50 && x.every((v, i) => !i || v.year >= x[i - 1].year); })());
const cu = B.act('c1962-52'); const g = cu.groups.find((x) => x.kind === 'notif'); t('Customs notifications grouped', g && g.count > 900 && g.items.length === 100);
const l1 = B.list('c1962-52', 'notif', '', 1, ''); t('list page sorted newest first', l1.items.length === 100 && l1.items[0].date >= l1.items[99].date);
const y = g.years[1]; t('year filter total matches', B.list('c1962-52', 'notif', y[0], 1, '').total === y[1]);
t('page beyond the end is empty-safe', B.list('c1962-52', 'notif', '', 999, '').items.length >= 0);
// feed on a Central Act and on an instrument
const iid = l1.items[0].id;
t('feed accepted for a Central Act', B.feed({ act_id: 'c1962-52', node_id: 'act', status: 'published', verified_through: '2026-12-10', expected_sections: 1, sections: [{ num: '1', text: 'Short title.' }] }).ok === true);
t('feed accepted for an instrument', B.feed({ act_id: 'c1962-52', node_id: iid, status: 'published', verified_through: '2026-12-10', expected_sections: 1, sections: [{ num: '1', text: 'x' }] }).ok === true);
t('feed refused for unknown instrument', throws(() => B.feed({ act_id: 'c1962-52', node_id: 'notif-zzzzzzz', status: 'published', verified_through: '2026-12-10', expected_sections: 1, sections: [{ num: '1', text: 'x' }] })));
t('ready list in state', B.state().ready_list.includes('c1962-52'));
t('node of an instrument is ready', B.node('c1962-52', iid).soon === false);
t('act cold time under 50 ms', (() => { const a = Date.now(); B.act('c1962-52'); return Date.now() - a < 50; })());
t('index gz small', CI.gz.length < 120 * 1024);
// ---- Courts and Tribunals (76a)
const TI = B.tribunalIndex(), TJ = JSON.parse(TI.json), tb = new Set(TJ.bodies.map((x) => x[0]));
t('tribunal index loads', TJ.bodies.length > 150 && TJ.items.length >= 500);
t('every item belongs to a body', TJ.items.every((i) => tb.has(i[1])));
t('item ids unique', new Set(TJ.items.map((i) => i[0])).size === TJ.items.length);
t('every link resolves to an Act page', TJ.items.every((i) => !i[6] || B.act(i[6])));
t('every instrument link resolves', TJ.items.every((i) => !i[7] || B.node(i[6], i[7])));
t('Tribunals Reforms Act 2021 repealed, replaced by 2026 Act', (() => { const a = B.act('c2021-33'); return a.tag === 'repealed' && a.repeal.wef === '2026-08-25' && a.replaced_by.some((x) => x.id === 'c2026-17'); })());
t('NJAC Act shown struck down', B.act('c2014-40').tag === 'struck_down');
t('tribunal index no source leakage', !/india code|_cen_|http|ministry/.test(TI.json.toLowerCase()));
t('tribunal etag stable', TI.etag === B.tribunalIndex().etag && TI.gz.length < 60 * 1024);
// ---- 79y: two grades (verified / held), the ready manifest, the per-Act switch
const DD = path.join(process.env.DATA_DIR, 'bare'), MF = path.join(DD, '_ready.json');
t('a feed without a grade is verified', B.node('limitation-1963', 'act').meta.grade === 'verified' && B.feed(good).grade === 'verified');
t('bad grade refused', throws(() => B.feed(Object.assign({}, good, { grade: 'draft' }))));
const held = { act_id: 'c1872-9', node_id: 'act', status: 'published', grade: 'held', verified_through: '2026-12-10', expected_sections: 1, sections: [{ num: '1', text: 'Held text.' }] };
t('held feed accepted', B.feed(held).grade === 'held');
const hid = B.resolveId('c1872-9'); let hm = B.node(hid, 'act').meta;
t('held text: grade held, no as-on date unless the text carries one, never stale', hm.grade === 'held' && hm.as_on === null && hm.stale === false);
B.feed(Object.assign({}, held, { as_on: '2026-08-30', verified_through: '2020-01-01' })); hm = B.node(hid, 'act').meta;
t('held text keeps the date printed in it and is not stale even when old', hm.as_on === '2026-08-30' && hm.stale === false);
t('verified text goes stale after 45 days', (() => { B.feed({ act_id: 'c1908-5', node_id: 'act', status: 'published', verified_through: '2020-01-01', expected_sections: 1, sections: [{ num: '1', text: 'x' }] }); return B.node('c1908-5', 'act').meta.stale === true; })());
t('held text cannot replace verified text', throws(() => B.feed(Object.assign({}, good, { grade: 'held' }))) && B.node('limitation-1963', 'act').meta.grade === 'verified');
t('verified text replaces held text', B.feed(Object.assign({}, held, { grade: 'verified' })).grade === 'verified' && B.node(hid, 'act').meta.grade === 'verified');
B.feed({ act_id: 'c1882-4', node_id: 'act', status: 'published', grade: 'held', verified_through: '2026-12-10', expected_sections: 1, sections: [{ num: '1', text: 'Held two.' }] });
s = B.state(); t('state counts both grades', s.held_acts === 1 && s.verified_acts === s.ready_acts - 1 && s.held_list.length === 1 && s.held_list[0] === B.resolveId('c1882-4'));
t('index row carries the grade', B.index('C', []).find((a) => a.id === 'limitation-1963').grade === 'verified');
t('act page says which grade', B.act('c1882-4').text.grade === 'held' && B.act('c1882-4').has_text === true && B.act('c1882-4').off === false);
t('manifest file written', fs.existsSync(MF) && JSON.parse(fs.readFileSync(MF, 'utf8')).acts['limitation-1963'].act.grade === 'verified');
// the switch
const before = B.state().ready_acts;
t('switch off an unknown Act is null', B.setLive('nope', false) === null);
t('switch off', B.setLive('c1882-4', false).off === true);
s = B.state(); t('off Act leaves the ready list and is counted', s.ready_acts === before - 1 && !s.ready_list.includes(B.resolveId('c1882-4')) && s.off_acts === 1 && s.held_acts === 0);
t('off Act reads as Coming soon', B.node('c1882-4', 'act').soon === true && B.section('c1882-4', 'act', '1') === null && B.all('c1882-4', 'act') === null);
t('off Act page shows the switch state and keeps its text', B.act('c1882-4').off === true && B.act('c1882-4').has_text === true && B.act('c1882-4').ready === false && fs.existsSync(path.join(DD, B.resolveId('c1882-4'), 'act.json')));
t('a feed does not switch it back on', (() => { B.feed({ act_id: 'c1882-4', node_id: 'act', status: 'published', grade: 'held', verified_through: '2026-12-11', expected_sections: 1, sections: [{ num: '1', text: 'Held two again.' }] }); return B.node('c1882-4', 'act').soon === true; })());
t('switch on again', B.setLive('c1882-4', true).off === false && B.node('c1882-4', 'act').soon === false && B.section('c1882-4', 'act', '1').text === 'Held two again.' && B.state().off_acts === 0);
// the manifest rebuilds itself from the texts (first start after the upgrade, or a lost file); texts fed before 79y have no grade and count as verified
const oldDir = path.join(DD, 'c1838-5'); fs.mkdirSync(oldDir, { recursive: true });
fs.writeFileSync(path.join(oldDir, 'act.json'), JSON.stringify({ status: 'published', act_id: 'c1838-5', node_id: 'act', title: 'Old', as_on: '2026-12-01', verified_through: '2026-12-01', sections: [{ num: '1', text: 'Old text.' }] }));
fs.writeFileSync(path.join(DD, 'stray.txt'), 'x');
const n0 = B.state().ready_acts; fs.unlinkSync(MF);
s = B.state(); t('manifest rebuilt from the texts', fs.existsSync(MF) && s.ready_acts === n0 + 1 && s.ready_list.includes('c1838-5') && B.node('c1838-5', 'act').meta.grade === 'verified');
t('rebuild() gives the same answer', B.rebuild().ready_acts === s.ready_acts);
// speed with a large library: pages must not open the texts to know what is ready
const many = rows.filter((r) => r[4] === 'L' && /^c\d/.test(r[0])).slice(0, 400);
const bigText = 'Section text. '.repeat(1500);
for (const r of many) { try { B.feed({ act_id: r[0], node_id: 'act', status: 'published', grade: 'held', verified_through: '2026-12-10', expected_sections: 3, sections: [{ num: '1', text: bigText }, { num: '2', text: bigText }, { num: '3', text: bigText }] }); } catch (e) { /* an Act that already holds verified text from the tests above */ } }
s = B.state(); t('400 Acts open', s.ready_acts >= 400);
t('state() with 400 Acts is quick', (() => { const a = Date.now(); for (let i = 0; i < 200; i++) B.state(); return Date.now() - a < 400; })());
t('act page with 400 Acts is quick', (() => { const a = Date.now(); for (let i = 0; i < 200; i++) B.act(many[i][0]); return Date.now() - a < 400; })());
t('moving between sections re-uses the opened text', (() => { const a = Date.now(); for (let i = 0; i < 300; i++) B.section(many[5][0], 'act', String(1 + (i % 3))); return Date.now() - a < 150; })());
t('manifest stays small', fs.statSync(MF).size < 200 * 1024);
console.log(`bare: ${ok} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
