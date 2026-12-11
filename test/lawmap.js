// Law map (owner 11.12.2026): subject -> Acts (in force and repealed) -> sections -> notes; repeal links both ways;
// IPC <-> BNS / CrPC <-> BNSS / IEA <-> BSA section links. A fake engine stands in for VLengine. No network.
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kct-'));
process.env.KC_NO_TIMERS = '1';
const assert = require('assert'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const LM = require('../lib/lawmap');
const SEED = require('../routes/lawmap_seed.json');

// fake engine: a few Acts by id
const ACTS = [
  [1, 'The Code on Wages, 2019', 2019, 'in_force', true], [2, 'The Payment of Wages Act, 1936', 1936, 'in_force', true], [3, 'The Minimum Wages Act, 1948', 1948, 'in_force', true],
  [4, 'The Payment of Bonus Act, 1965', 1965, 'in_force', true], [5, 'The Equal Remuneration Act, 1976', 1976, 'in_force', true],
  [10, 'The Bharatiya Nyaya Sanhita, 2023', 2023, 'in_force', true], [11, 'The Indian Penal Code, 1860', 1860, 'repealed', false],
  [20, "The Employees' Provident Funds and Miscellaneous Provisions Act, 1952", 1952, 'in_force', true], [21, 'The Code on Social Security, 2020', 2020, 'in_force', true],
  [30, 'The Insolvency and Bankruptcy Code, 2016', 2016, 'in_force', true], [31, 'The Provincial Insolvency Act, 1920', 1920, 'in_force', true],
  [40, 'The Some Unmapped Act, 1999', 1999, 'in_force', true],
];
const J = (o) => ({ ok: true, status: 200, json: async () => o });
LM._setFetch(async (u) => {
  const url = new URL(u); const p = url.pathname;
  if (p === '/v2/acts' && url.searchParams.get('central') === '1') return J({ total: 10, acts: ACTS.filter((a) => a[4]).map((a) => ({ act_id: a[0], name: a[1], year: a[2], status: a[3] })) });
  if (p === '/v2/acts') { const q = (url.searchParams.get('q') || '').toLowerCase(); return J({ acts: ACTS.filter((a) => a[1].toLowerCase().includes(q)).map((a) => ({ act_id: a[0], name: a[1], year: a[2], status: a[3] })) }); }
  const m = p.match(/^\/v2\/act\/(\d+)$/); if (m) { const a = ACTS.find((x) => x[0] === +m[1]); return a ? J({ act: { act_id: a[0], name: a[1], year: a[2], status: a[3] } }) : { ok: false, status: 404 }; }
  return { ok: false, status: 404 };
});

(async () => {
  // keys
  ok(LM.keyOf('Code on Wages Act', 2019) === LM.keyOf('The Code on Wages, 2019', 2019), 'list name and engine name give one key');
  ok(LM.keyOf("Employees' State Insurance Act", 1948) === LM.keyOf('The Employees’ State Insurance Act, 1948', 1948), 'curly and straight apostrophes match');
  ok(LM.keyOf('Companies Act', 1956) !== LM.keyOf('Companies Act', 2013), 'same name, different year: two Acts');
  ok(LM.loadSeed() === false, 'seed already loaded once');

  // seed contents
  const st = LM.stats();
  ok(st.subjects >= 70 && st.acts >= 500, 'subjects and Acts mapped: ' + st.subjects + ' / ' + st.acts);
  ok(st.repeal_links === SEED.repeals.length && st.repeal_links >= 40, 'repeal links loaded: ' + st.repeal_links);
  ok(st.xwalk_links > 1200, 'section links loaded: ' + st.xwalk_links);

  // subject page: Labour lists the Code and the repealed Acts, filters work
  const lab = LM.subjects().find((s) => s.name === 'Labour and Industrial Law');
  let r = await LM.subjectActs(lab.id, 'all');
  const wages = r.acts.find((a) => a.id === 1), pw = r.acts.find((a) => a.id === 2), epf = r.acts.find((a) => a.id === 20);
  ok(wages && wages.status === 'in_force' && wages.repeals === 4, 'Code on Wages in force, repeals 4 Acts');
  ok(pw && pw.status === 'repealed' && pw.repealed_by && pw.repealed_by.id === 1 && pw.repealed_by.section === 's. 69(1)' && pw.repealed_by.wef === '21.11.2025', 'Payment of Wages Act: Repealed by Code on Wages, s. 69(1), w.e.f. 21.11.2025');
  ok(epf && epf.status === 'in_force' && !epf.repealed_by, 'EPF Act stays in force (repeal not notified)');
  const ir = r.acts.find((a) => /industrial relations/i.test(a.name));
  ok(ir && ir.id === null, 'an Act the engine does not have yet is still listed, without a link');
  r = await LM.subjectActs(lab.id, 'repealed'); ok(r.acts.length && r.acts.every((a) => a.status === 'repealed'), 'filter: repealed only');
  r = await LM.subjectActs(lab.id, 'in_force'); ok(r.acts.length && r.acts.every((a) => a.status !== 'repealed'), 'filter: in force only');
  ok(r.counts.all === r.counts.in_force + r.counts.repealed, 'counts add up');

  // Act page both ways
  let a = await LM.actLinks(1);
  ok(a.repeals.length === 4 && a.repeals.every((o) => o.in_force) && a.repeals.map((o) => o.id).sort().join() === '2,3,4,5', 'Code on Wages: Repeals panel links all four old Acts');
  ok(a.subjects.some((s) => s.name === 'Labour and Industrial Law'), 'Code on Wages: subject chips');
  a = await LM.actLinks(2);
  ok(a.status === 'repealed' && a.repealed_by.length === 1 && a.repealed_by[0].id === 1 && a.repealed_by[0].savings === 's. 69(2)', 'Payment of Wages Act: Repealed-by banner with savings clause, link back');
  a = await LM.actLinks(31);
  ok(a.status === 'in_force' && a.repealed_by[0].in_force === false && /not been brought into force/.test(a.repealed_by[0].note), 'Provincial Insolvency Act: IBC s. 243 not in force, Act stays in force');
  a = await LM.actLinks(11); ok(a.status === 'repealed' && a.repealed_by[0].id === 10 && a.has_xwalk, 'IPC: repealed by BNS, has section links');
  ok(LM.statusOf(LM.keyOf('Minimum Wages Act', 1948), 'in_force') === 'repealed', 'Central Acts list shows the repeal');

  // sections both ways
  let s = await LM.sectionLinks(11, 's', '302');
  ok(s.links.some((x) => x.id === 10 && x.num === '103' && x.dir === 'new law'), 'IPC s. 302 -> BNS s. 103');
  s = await LM.sectionLinks(10, 's', '103');
  ok(s.links.some((x) => x.id === 11 && x.num === '302' && x.dir === 'earlier law'), 'BNS s. 103 -> IPC s. 302');
  s = await LM.sectionLinks(10, 's', '85'); ok(s.links.some((x) => x.num === '498a'), 'BNS s. 85 -> IPC s. 498A');

  // notes, with citations and cause titles found
  const k = await LM.keyForId(10);
  const id = LM.saveNote(k, 's', '103', 'Murder: see Virsa Singh v. State of Punjab, AIR 1958 SC 465, and (2017) 10 SCC 1.', 'Test');
  ok(id > 0 && LM.notes(k, 's', '103').length === 1, 'note saved on BNS s. 103');
  const refs = LM.noteRefs(LM.notes(k, 's', '103')[0].body);
  ok(refs.some((x) => x.kind === 'cite' && x.text === 'AIR 1958 SC 465') && refs.some((x) => x.kind === 'cite' && x.text === '(2017) 10 SCC 1'), 'citations found in the note');
  ok(refs.some((x) => x.kind === 'title' && /Virsa Singh v\. State of Punjab/.test(x.text)), 'cause title found in the note');
  ok(LM.saveNote(k, 's', '103', '   ', 'x') === null, 'empty note refused');

  // admin queue and assignment
  const q = await LM.queue(); ok(q.unassigned.some((x) => x.id === 40), 'unmapped Central Act in the queue');
  const sub = LM.subjects().find((x) => x.name === 'Company Law');
  ok(await LM.assign(sub.id, 40, true) && !(await LM.queue()).unassigned.some((x) => x.id === 40), 'assigned Act leaves the queue');
  LM.loadSeed(Object.assign({}, SEED, { version: 'test-2' }));
  ok(!(await LM.queue()).unassigned.some((x) => x.id === 40), 'admin assignment survives a new seed');

  // nightly: resolves and asks the fetcher for missing Acts
  process.env.DESK_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'desk-'));
  const nr = await LM.nightly(); ok(nr.found >= 10 && nr.missing > 0 && nr.queued > 0, 'nightly: found ' + nr.found + ', missing ' + nr.missing + ', queued ' + nr.queued);
  ok((await LM.nightly()).queued === 0, 'nightly does not queue the same Act twice');

  console.log('lawmap: ' + n + ' checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
