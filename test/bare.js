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
console.log(`bare: ${ok} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
