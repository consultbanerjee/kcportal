'use strict';
/* Judgment tab "Ask" (step 2, 14.12.2026): intent routing, ranking, overruled flag, structured note, role scoping, no outbound call, no AI.
   Uses a fake judgment engine on 127.0.0.1 and a throw-away database.   Run: node test/judgsearch.js */
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kcjs-'));
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const root = path.join(__dirname, '..'), rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const HQ = require('../private/views-home.js'), JN = require('../lib/judgnote'), T7 = require('../private/views-tabs.js');

// ---------- 1. intent routing (browser classifier, shared with Home) ----------
const R = (q, c) => HQ.judgRoute(q, c, {});
ok(R('section 138 NI Act', '').go === 'section' && R('section 138 NI Act', '').slots.act === 'Negotiable Instruments Act, 1881', 'section lookup -> section card');
ok(R('article 21', '').go === 'section' && R('article 21', '').slots.act === 'Constitution of India', 'article -> Constitution');
ok(R('138 NI Act', 'section').go === 'section', 'Section chip on "138 NI Act"');
ok(R('302', 'section').go === 'section' && R('302', 'section').slots.num === '302', 'Section chip adds "section"');
const bq = R('under section 437 crpc how is bail possible, on what conditions', '');
ok(bq.go === 'note' && bq.kind === 'auto' && bq.sec[0].num === '437' && /Criminal Procedure/.test(bq.sec[0].act), 'legal question -> note with section hint');
ok(R('Arnesh Kumar', 'party').kind === 'party' && R('Justice Chandrachud', 'judge').kind === 'judge', 'party / judge chips');
ok(R('(2014) 8 SCC 273', 'citation').kind === 'citation' && R('Civil Appeal 1234 of 2020', 'caseno').kind === 'caseno', 'citation / case no chips');
ok(R('Negotiable Instruments', 'act').go === 'act', 'Act chip');
ok(R('', '').go === 'empty', 'empty');
ok(HQ.JCHIPS.map((c) => c[1]).join('|') === 'Question|Section|Case no.|Citation|Party|Judge|Act', 'chips in the owner order');
ok(HQ.secsIn('bail u/s 439 crpc and 483 bnss').length === 2, 'two sections found in one question');
// server-side routing when no chip is sent
ok(JN.route('(2014) 8 SCC 273', 'auto') === 'citation' && JN.route('AIR 1978 SC 597') === 'citation' && JN.route('2024 INSC 12') === 'citation', 'server: citation by shape');
ok(JN.route('CA 1234 of 2020') === 'caseno' && JN.route('how is bail granted') === 'question' && JN.route('x', 'party') === 'party' && JN.route('x', 'evil') === 'question', 'server: case no / question / unknown chip');
const iss = JN.detect('Under section 437 of the Code of Criminal Procedure, 1973 how is bail possible, on what conditions');
ok(iss.sections[0] && iss.sections[0].num === '437' && /Criminal Procedure/.test(iss.sections[0].act) && iss.topics[0].label === 'Bail', 'issue: section + topic');
ok(/Bail - Section 437/.test(iss.label), 'issue label: ' + iss.label);
ok(JN.detect('bail 439 crpc').sections[0].act === 'Code of Criminal Procedure, 1973', 'bare "439 crpc"');
ok(JN.queries(iss).length >= 2 && JN.queries(iss).every((x) => x.length < 300), 'query widening by section and topic');

// ---------- 2. ranking and overruled flag (pure) ----------
const src = (id, court, date, para, text, score, extra) => Object.assign({ id, court, court_name: court === 'SC' ? 'Supreme Court of India' : 'Calcutta High Court', title: 'Case ' + id, date, citation: '', para, text, score }, extra || {});
const S = [
  src(1, 'CALHC', '1995-01-01', 4, 'The court held that bail must be granted where the accused is not a flight risk and conditions are satisfied.', 6),
  src(2, 'SC', '2021-03-01', 12, 'It is well settled that bail is the rule and jail the exception; the conditions under section 437 must be satisfied.', 5),
  src(3, 'SC', '2022-01-01', 7, 'Bail cannot be granted at all under section 437 for any offence, and conditions are irrelevant.', 9, { status: 'overruled', status_ref: { by: 'Case 2' } }),
  src(4, 'SC', '1980-01-01', 3, 'Bail under section 437 is subject to conditions; the court must consider reasonable grounds and the nature of the accusation.', 4, { landmark: true, citation: '(1980) 2 SCC 565 SCC OnLine' }),
];
const note = JN.build('bail conditions section 437', iss, S, new Map(), [{ id: 3 }, { id: 1 }, { id: 2 }, { id: 4 }], {});
const order = note.judgments.map((j) => j.id);
ok(order[order.length - 1] === 3, 'overruled judgment ranked last even with the best paragraph and first engine rank: ' + order);
ok(order.indexOf(2) < order.indexOf(1), 'Supreme Court above High Court');
ok(note.judgments.find((j) => j.id === 3).overruled && note.warnings.length === 1 && /OVERRULED/.test(note.warnings[0]) && /Case 2/.test(note.warnings[0]), 'overruled warning names the later case');
ok(!note.rule || note.rule.from.id !== 3, 'rule never taken from an overruled judgment');
ok(note.conditions.every((c) => c.from.id !== 3) && note.conditions.length >= 1, 'conditions found, none from the overruled case');
ok(note.conditions.every((c) => c.from.para > 0 && /^#\/judgment\/\d+\?p=\d+$/.test(c.from.view)), 'every condition carries a paragraph link');
ok(note.groups.length >= 1 && note.groups[note.groups.length - 1].overruled, 'overruled group comes last');
ok(note.judgments.every((j) => /^\/api\/research\/caselaw\/doc\/kn[A-Z]+\/\d+\/pdf$/.test(j.report)), 'every judgment links the Vakpati Law Report');
ok(note.practical.length >= 3 && /Supreme Court/.test(note.practical[0].text) && note.practical.some((p) => p.warn && /Case 3/.test(p.text)), 'practical steps: lead with SC, avoid the overruled case');
ok(note.judgments.find((j) => j.id === 4).citation === '', 'citation carrying a publisher name is dropped');
ok(!/scc\s*online|manupatra|indian\s*kanoon/i.test(JSON.stringify(note)), 'no publisher name anywhere in the note');
const wOld = JN.build('x', JN.detect('bail'), [src(5, 'SC', '1960-01-01', 1, 'Bail text paragraph long enough to be a sentence of the judgment.', 3), src(6, 'SC', '2024-01-01', 1, 'Bail text paragraph long enough to be a sentence of the judgment.', 3)], new Map(), [{ id: 5 }, { id: 6 }], {});
ok(JN.recency(2024) > JN.recency(1960) && JN.W.recency > 0 && wOld.judgments.find((j) => j.id === 6).score > wOld.judgments.find((j) => j.id === 5).score - 2 / 1 + 2 / 2, 'recency counts for newer judgments');
ok(JN.courtRank('SC') === 3 && JN.courtRank('CALHC') === 2 && JN.courtRank('X', 'National Company Law Tribunal') === 1 && JN.courtRank('X', 'District Court') === 0.5, 'court hierarchy');
const lst = JN.rankList([{ id: 1, court: 'SC', decision_date: '2020-01-01', status: 'overruled' }, { id: 2, court: 'CALHC', decision_date: '2019-01-01' }]);
ok(lst[0].id === 2 && lst[1].overruled, 'list order: overruled goes down');
// stored headnote: holdings with their paragraph numbers
const heads = new Map([['SC/2', { headnote: 'Criminal Procedure - Bail - Section 437 - Held: Bail is the rule; the court must record that the conditions under section 437 are satisfied [12-13]. Conditions must be proportionate [14].' }]]);
const n2 = JN.build('bail conditions section 437', iss, S, heads, [], {});
ok(n2.rule && n2.rule.from.id === 2 && n2.rule.from.paras.includes(12), 'rule taken from the stored Vakpati headnote with its paragraphs');
ok(n2.judgments.find((j) => j.id === 2).headnote.held.length === 2, 'headnote holdings parsed');
// not found: nearest from the engine's own hits
const nf = JN.build('xyz', JN.detect('xyz'), [], new Map(), [{ id: 9, title: 'Near v. Far', court: 'SC', citation: 'Manupatra/2020' }], {});
ok(nf.found === 0 && nf.nearest.length === 1 && nf.nearest[0].citation === '' && nf.rule === null, 'not found -> nearest, publisher citation dropped');

// ---------- 3. tab wiring ----------
const ctxOn = { role: 'advocate', mod: () => true, judg: true, FEAT: {} }, ctxOff = { role: 'advocate', mod: () => true, FEAT: {} };
const jt = (c) => T7.build(c).find((t) => t.id === 'nirnay');
ok(jt(ctxOn).first === '#/jsearch' && jt(ctxOn).subs[0].l === 'Search' && jt(ctxOn).subs[0].also[0][1] === 'Ask', 'switch on: Judgment tab opens on Ask (79zb: Ask is the first view of Search)');
ok(jt(ctxOff).first === '#/research?mode=caselaw' && !jt(ctxOff).subs.some((s) => s.h === '#/jsearch' || s.also.some((a) => a[0] === '#/jsearch')), 'switch off: Judgment tab opens on Search, no Ask');
ok(!jt({ role: 'accounts', mod: () => true, judg: true, FEAT: {} }) || !jt({ role: 'accounts', mod: () => true, judg: true, FEAT: {} }).subs.some((s) => s.h === '#/jsearch' || s.also.some((a) => a[0] === '#/jsearch')), 'accounts never gets Ask');
ok(!jt({ role: 'advocate', mod: (k) => k !== 'research', judg: true, FEAT: {} }) || !jt({ role: 'advocate', mod: (k) => k !== 'research', judg: true, FEAT: {} }).subs.some((s) => s.h === '#/jsearch' || s.also.some((a) => a[0] === '#/jsearch')), 'research module off: no Ask');
ok(T7.ownerTab('/jsearch').tabId === 'nirnay', '/jsearch owned by Judgment');

// ---------- 4. no AI, no outside call in the code ----------
for (const f of ['lib/judgnote.js', 'routes/judgsearch.js']) { const s = rd(f); ok(!/aicore|AI\.call|anthropic|openai|gemini|https?:\/\/(?!vlengine)/i.test(s.replace(/\/\/[^\n]*\n/g, '\n')), f + ': no AI and no outside address'); }
{ const s = rd('private/views-home.js'); const a = s.indexOf('step 2: Judgment tab "Ask"'), b = s.indexOf('function mountJudg'); const part = s.slice(a, s.indexOf('\n    }\n', b));
  ok(a > 0 && !/fetch\(|https?:\/\//.test(part) && !/SearchAI\.adapter\(/.test(part.replace(/on\(\$\('#jout'\), 'click', '\[data-ai\]'[^\n]*/, '')), 'note UI: only GET to the portal; AI only on a tap'); }
ok(!/HN\.make|\.make\(/.test(rd('routes/judgsearch.js')), 'search never starts headnote writing');

// ---------- 5. server: role scoping, switches, no outbound call, no AI ----------
const BODY = (t) => `JUDGMENT\n1. The appellant was arrested.\n2. ${t} This has been the consistent view of this Court on the question of personal liberty of an accused person.\n3. The court considered the conditions for bail under section 437 including reasonable grounds, flight risk and tampering with evidence, and the nature and gravity of the accusation against the accused.\n4. Appeal disposed of.`;
const DOCS = { 11: { id: 11, header: { court: 'SC', court_name: 'Supreme Court of India', title: 'Ram v. State', decision_date: '2021-01-01', citation: '(2021) 3 SCC 10' }, status: '', landmark: true, body: BODY('It is well settled that bail is the rule and the conditions under section 437 must be satisfied before bail is refused.') },
  12: { id: 12, header: { court: 'SC', court_name: 'Supreme Court of India', title: 'Old v. State', decision_date: '1990-01-01' }, status: 'overruled', status_ref: { by: 'Ram v. State' }, body: BODY('Bail under section 437 cannot be granted where the offence is serious, whatever the conditions.') } };
const seen = [];
const eng = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); seen.push(u.pathname + '?' + u.searchParams.get('q')); res.setHeader('content-type', 'application/json');
  if (u.pathname === '/v1/search') { const q = u.searchParams.get('q') || ''; return res.end(JSON.stringify({ results: /zzz/.test(q) ? [] : /party:/.test(q) ? [{ id: 11, court: 'SC', title: 'Ram v. State', decision_date: '2021-01-01' }] : [{ id: 12, court: 'SC' }, { id: 11, court: 'SC' }] })); }
  const m = u.pathname.match(/^\/v1\/doc\/(\d+)$/); if (m && DOCS[m[1]]) return res.end(JSON.stringify(DOCS[m[1]]));
  res.statusCode = 404; res.end('{}');
});
(async () => {
  await new Promise((r) => eng.listen(0, '127.0.0.1', r));
  process.env.KC_ENGINE_URL = 'http://127.0.0.1:' + eng.address().port; process.env.KC_ENGINE_TOKEN = 'tok-123';
  const app = require('../server'); const { db } = require('../db'); const AI = require('../aicore'); const HN = require('../lib/headnote');
  let aiCalls = 0; AI.setTransport(async () => { aiCalls++; return { content: [{ type: 'text', text: 'x' }], usage: { input_tokens: 1, output_tokens: 1 } }; });
  const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
  // every request the server makes during the searches must go to the engine on 127.0.0.1 (record outbound hosts)
  const realFetch = globalThis.fetch, outbound = [];
  function client() { let cookie = ''; return async (method, url, body) => { const h = { 'X-Requested-With': 'kcportal', cookie }; let b; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
    const r = await realFetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const tx = await r.text(); let j = null; try { j = JSON.parse(tx); } catch (e) { /* text */ } return { s: r.status, j }; }; }
  const signup = async (c, email, pw) => { const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };
  const ad = client(), a1 = client(), acc = client(), tc = client(), sa = client(), anon = client();
  await signup(ad, 'kclegal.in@gmail.com', 'StrongPass123'); await signup(sa, 'consultbanerjee@gmail.com', 'StrongPass123');
  for (const [c, e, r] of [[a1, 'a1@example.com', 'advocate'], [acc, 'acc@example.com', 'accounts'], [tc, 'tc@example.com', 'telecaller']]) { await ad('POST', '/api/users', { name: r, email: e, role: r }); await signup(c, e, 'StrongPass123'); }
  const t = db.prepare("SELECT id FROM tenants WHERE kind='firm'").get().id;
  globalThis.fetch = (u, o) => { outbound.push(new URL(String(u)).host); return realFetch(u, o); };
  const Q = '/api/research/judgnote?q=' + encodeURIComponent('under section 437 crpc how is bail possible on what conditions') + '&sec=s:437&act=' + encodeURIComponent('Code of Criminal Procedure, 1973');

  // switch off (default): refused, and the menu flag is false
  ok((await ad('GET', Q)).s === 403, 'switch off by default: 403');
  ok((await ad('GET', '/api/modules')).j.judg_search === false, '/api/modules: judg_search false by default');
  // Super Admin turns it on, but the 7-tab shell is still off: still refused
  await sa('PUT', '/api/platform/settings', { ui_shell: 'sections' });   // 79k: the 7 tabs are now on by default; this step needs them off
  ok((await sa('PUT', '/api/platform/settings', { judg_search: true })).s === 200, 'Super Admin saves the switch');
  ok((await ad('GET', Q)).s === 403 && (await ad('GET', '/api/modules')).j.judg_search === false, 'needs the 7-tab shell too');
  ok((await sa('PUT', '/api/platform/settings', { ui_shell_firms: String(t) })).s === 200, 'shell on for this firm');
  ok((await ad('GET', '/api/modules')).j.judg_search === true && (await sa('GET', '/api/platform/overview')).j.judg_search === true, 'flag on in modules and overview');
  ok((await a1('PUT', '/api/platform/settings', { judg_search: false })).s === 403, 'only the Super Admin sets the switch');

  // the note (admin)
  HN.save('SC', 11, { headnote: 'Criminal Procedure - Bail - Section 437 - Held: Bail is the rule; the conditions under section 437 must be satisfied before bail is refused [2-3].' }, 'manual', 'test');
  // 79q: Ask opens QUOTES-ONLY by default: passages with case name and paragraph number, nothing written about them
  outbound.length = 0; aiCalls = 0;
  let r = await ad('GET', Q);
  ok(r.s === 200 && r.j.mode === 'quotes' && r.j.quotes.length >= 1, 'default mode is quotes ' + JSON.stringify(r.j).slice(0, 300));
  ok(r.j.quotes.every((x) => x.title && x.para > 0 && x.text && /^#\/judgment\/\d+\?p=\d+$/.test(x.view)), 'every passage has its case name, paragraph number and link');
  ok(r.j.quotes.every((x) => Object.values(DOCS).some((d) => d.body.replace(/\s+/g, ' ').includes(x.text.replace(/\s+/g, ' ').slice(0, 80)))), 'every passage is in the words of the judgment');
  ok(!('rule' in r.j) && !('conditions' in r.j) && !('practical' in r.j) && !('groups' in r.j) && !('warnings' in r.j) && !/headnote/i.test(JSON.stringify(r.j)) && !/Lead with|Do not rely/.test(JSON.stringify(r.j)), 'quotes mode: no rule, conditions, steps, opinion or headnote');
  ok(r.j.quotes.some((x) => x.id === 12 && x.overruled) || r.j.more.some((x) => x.id === 12 && x.overruled), 'an overruled judgment keeps its mark in quotes mode');
  ok((await a1('PUT', '/api/platform/review/ask-mode', { ask_mode: 'full' })).s === 403 && (await sa('PUT', '/api/platform/review/ask-mode', { ask_mode: 'x' })).s === 400, 'only the Super Admin sets the Ask mode; only quotes or full');
  ok((await sa('PUT', '/api/platform/review/ask-mode', { ask_mode: 'full' })).j.ask_mode === 'full', 'Super Admin switches the full note on');
  r = await ad('GET', Q);   // the engine answers are kept for a short while, so the outbound and AI counts cover both modes
  ok(r.s === 200 && r.j.kind === 'question', 'note 200 ' + JSON.stringify(r.j).slice(0, 400));
  if (!r.j || !r.j.judgments || !r.j.judgments.length) console.log(JSON.stringify(r.j).slice(0, 1500), seen);
  ok(r.j.issue && /Bail/.test(r.j.issue.label) && /437/.test(r.j.issue.label), 'issue detected: ' + (r.j.issue && r.j.issue.label));
  ok(r.j.judgments[0].id === 11 && r.j.judgments[r.j.judgments.length - 1].id === 12, 'live SC landmark first, overruled last');
  ok(r.j.judgments.find((j) => j.id === 12).overruled && r.j.warnings.some((w) => /Old v\. State/.test(w)), 'overruled flag and warning from the engine');
  ok(r.j.rule && r.j.rule.from.id === 11 && r.j.rule.from.paras.includes(2), 'rule from the stored headnote, para 2');
  ok(r.j.conditions.length >= 1 && r.j.practical.length >= 2, 'conditions and practical steps');
  ok(r.j.judgments.every((j) => !('body' in j)) && !JSON.stringify(r.j).includes('The appellant was arrested'), 'judgment text not sent whole');
  ok(outbound.length > 0 && outbound.every((h) => h === '127.0.0.1:' + eng.address().port), 'only the firm engine was called: ' + [...new Set(outbound)].join(','));
  ok(aiCalls === 0, 'no AI call at search time');
  ok(seen.some((x) => /section 437/.test(x)), 'section widening query sent to the engine');
  // list kinds
  r = await ad('GET', '/api/research/judgnote?q=Ram&kind=party'); ok(r.s === 200 && r.j.kind === 'party' && r.j.judgments[0].id === 11 && seen.some((x) => /party:"Ram"/.test(x)), 'party list');
  await sa('POST', '/api/judgments', { court: 'Supreme Court of India', title: 'Firm v. Copy', case_no: 'CA 5/2019', citation: '(2019) 4 SCC 1', judge: 'Justice Q', subject: 'bail', summary: 's', decided_on: '2019-01-01' });
  r = await ad('GET', '/api/research/judgnote?q=' + encodeURIComponent('(2019) 4 SCC 1')); ok(r.s === 200 && r.j.kind === 'citation' && r.j.firm.length === 1, 'citation: engine list + firm library');
  r = await ad('GET', '/api/research/judgnote?q=Justice%20Q&kind=judge'); ok(r.s === 200 && r.j.firm.length === 1, 'judge: firm library');
  r = await ad('GET', '/api/research/judgnote?q=zzz%20qqq%20www'); ok(r.s === 200 && r.j.found === 0 && Array.isArray(r.j.nearest), 'not found state');
  ok((await ad('GET', '/api/research/judgnote?q=ab')).s === 400, 'too short refused');

  // role scoping
  ok((await anon('GET', Q)).s === 401, 'not signed in: 401');
  ok((await acc('GET', Q)).s === 403, 'accounts: 403');
  ok((await tc('GET', Q)).s === 403, 'telecaller: 403');
  ok((await a1('GET', Q)).s === 403, 'advocate without the Research switch for his role: 403');
  await ad('PUT', '/api/team/settings', { advocate: ['research'] }); ok((await a1('GET', Q)).s === 200, 'advocate allowed when the firm opens Research');
  ok((await ad('PUT', '/api/research/settings', { on: false })).s === 200 && (await ad('GET', Q)).s === 403, 'firm Research switch off: 403');
  await ad('PUT', '/api/research/settings', { on: true });
  AI.setS(t, 'sa_off', 'research'); ok((await ad('GET', Q)).s === 403, 'plan without Research: 403'); AI.setS(t, 'sa_off', '');
  ok((await ad('GET', Q)).s === 200, 'back on');
  await sa('PUT', '/api/platform/settings', { judg_search: false }); ok((await ad('GET', Q)).s === 403, 'Super Admin switches it off again: 403');
  ok(aiCalls === 0, 'still no AI call');

  { // 14.12.2026 Fable fixes S1-S3
    const JNx = require('../lib/judgnote');
    ok(JNx.detect('482 CrPC quashing').topics[0].label === 'Quashing' && !JNx.detect('482 CrPC quashing').topics.some((x) => x.label === 'Bail'), 'S2: 482 CrPC is Quashing, not Bail');
    ok(!JNx.detect('34 IPC').topics.some((x) => x.label === 'Arbitration'), 'S2: 34 IPC is not Arbitration');
    ok(JNx.detect('section 34 of the Arbitration and Conciliation Act, 1996').topics.some((x) => x.label === 'Arbitration'), 'S2: s.34 of the Arbitration Act is Arbitration');
    const rl = JNx.rankList([{ id: 'a', status: 'overruled', court: 'SC', title: 'Old' }, { id: 'b', court: 'ZZ', title: 'New' }], { max: 5 });
    ok(rl[0].id === 'b' && rl[1].overruled, 'S3: overruled judgment listed last');
  }
  globalThis.fetch = realFetch; srv.close(); eng.close();
  console.log(`judgsearch: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
