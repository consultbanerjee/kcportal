'use strict';
// AI tab test: no network, no real database, no real AI. A fake judgment engine and a fake Claude are used.
// Run: node test/legalai.test.js   (Node 22+, uses node:sqlite for the stand-in database)
const path = require('path'), http = require('http');
const { DatabaseSync } = require('node:sqlite');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } };

// ---- stand-ins for the portal modules ----
const mem = new DatabaseSync(':memory:');
mem.exec(`CREATE TABLE tenants(id INTEGER PRIMARY KEY, name TEXT); INSERT INTO tenants VALUES(1,'Test Firm');
  CREATE TABLE matters(id INTEGER PRIMARY KEY, tenant_id INT, file_no TEXT, title TEXT, forum TEXT, opposite_party TEXT, status TEXT, client_id INT);
  INSERT INTO matters VALUES(5,1,'KC/1','A v. Bank','DRT-2 Kolkata','Bank','open',9);
  CREATE TABLE fs_nodes(id INTEGER PRIMARY KEY, tenant_id INT, client_id INT, parent_id INT, kind TEXT, name TEXT, size INT, deleted_at TEXT);
  INSERT INTO fs_nodes VALUES(1,1,9,NULL,'folder','Uploaded',0,NULL),(2,1,9,1,'file','loan notice.txt',40,NULL),(3,1,9,1,'file','song.mp3',10,NULL),(4,1,8,NULL,'file','other client.txt',10,NULL);
  CREATE TABLE notings(id INTEGER PRIMARY KEY, tenant_id INT, matter_id INT, user_id INT, note TEXT);`);
const db = { exec: (s) => mem.exec(s), prepare: (s) => { const p = mem.prepare(s); return { run: (...a) => { const r = p.run(...a); return { lastInsertRowid: Number(r.lastInsertRowid) }; }, get: (...a) => p.get(...a), all: (...a) => p.all(...a) }; } };
const stub = (rel, exp) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports: exp }; };
const user = (req, res, next) => { req.user = { id: 7, tenant_id: 1, role: 'advocate' }; next(); };
stub('lib.js', { office: user, need: () => user, str: (v, n) => String(v == null ? '' : v).slice(0, n), int: (v) => parseInt(v, 10) || 0, ip: () => '127.0.0.1' });
stub('db.js', { db, audit: () => {} });
const settings = {}; let calls = [];
let step2 = '';
stub('aicore.js', { allowed: () => true, getS: (t, k, d) => (settings[k] !== undefined ? settings[k] : d), setS: (t, k, v) => { settings[k] = v; }, textOf: (r) => r.text,
  call: async (t, f, o) => { calls.push(o); const text = calls.length % 2 === 1 && /JSON/.test(JSON.stringify(o.messages)) ? JSON.stringify({ digest: 'Loan account; SA dismissed for default on 01.02.2025.', issues: ['restoration'], queries: ['restoration securitisation application dismissed default'] }) : step2; if (o.onText) o.onText(text); return { text }; } });
stub('exportdoc.js', { build: async (spec, fmt) => Buffer.from(fmt + ':' + JSON.stringify(spec)), send: (res, buf) => res.end(buf) });

// ---- fake engine ----
const BODY = `JUDGMENT\n1. The appellant filed a securitisation application.\n2. The Tribunal dismissed the securitisation application for default of appearance when counsel was absent.\n3. We hold that an application dismissed for default must be restored where sufficient cause is shown, and the Tribunal has power to restore it.\n4. Appeal allowed.`;
const docs = { 11: { id: 11, header: { court: 'SC', court_name: 'Supreme Court of India', title: 'Ram Lal v. State Bank of India', case_no: 'CA 1/2020', decision_date: '2020-01-01', citation: '(2020) 5 SCC 100', citations: ['(2020) 5 SCC 100'] }, status: '', body: BODY },
  12: { id: 12, header: { court: 'CALHC', court_name: 'Calcutta High Court', title: 'Old Co v. Union of India', decision_date: '1990-01-01', citation: '' }, status: 'overruled', body: '1. Facts.\n2. A securitisation application dismissed for default cannot be restored at all.' } };
const eng = http.createServer((req, res) => {
  ok(req.headers['x-api-key'] === 'secret-token-123456', 'engine token sent');
  const u = new URL(req.url, 'http://x'); res.setHeader('content-type', 'application/json');
  if (u.pathname === '/v1/search') return res.end(JSON.stringify({ results: [{ id: 12, court: 'CALHC' }, { id: 11, court: 'SC' }] }));
  const m = u.pathname.match(/^\/v1\/doc\/(\d+)$/); if (m && docs[m[1]]) return res.end(JSON.stringify(docs[m[1]]));
  res.statusCode = 404; res.end('{}');
});

(async () => {
  await new Promise((r) => eng.listen(0, r));
  process.env.KC_ENGINE_URL = 'http://127.0.0.1:' + eng.address().port; process.env.KC_ENGINE_TOKEN = 'secret-token-123456';
  const express = require('express'); const app = express(); app.use(express.json());
  app.locals.matterAtLeast = () => true;
  app.locals.fsHelpers = { readBuffer: async (t, n) => Buffer.from('Notice under Section 13(2) dated 02.03.2024 for Rs 5 lakh. ' + n.name) };
  const LA = require('../routes/legalai'); LA(app);
  const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = 'http://127.0.0.1:' + srv.address().port;
  const post = async (u, fields) => { const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.append(k, v); const r = await fetch(base + u, { method: 'POST', body: fd }); return { s: r.status, j: await r.json() }; };

  // paragraphs + scoring
  const ps = LA.paragraphs(BODY); ok(ps.length === 3 && ps[2].n === 3, 'paragraph split (very short paragraphs left out)');

  // 1. research mode: program only, no AI call, SC first, best paragraph
  calls = [];
  let r = await post('/api/legalai/run', { mode: 'research', q: 'restoration of securitisation application dismissed for default' });
  ok(r.s === 200, 'research 200 ' + JSON.stringify(r.j).slice(0, 200));
  ok(calls.length === 0, 'research makes no AI call');
  ok(r.j.sources[0].id === 11 && r.j.sources[0].court === 'SC', 'Supreme Court first');
  ok(r.j.sources.some((s) => s.id === 11 && s.para === 3), 'para 3 found');
  ok(r.j.sources.some((s) => s.status === 'overruled'), 'overruled source shown with status');
  ok(!('body' in r.j.sources[0]), 'full body not sent to browser');

  // 2. ask mode: good citation passes, invented case / citation / quote are flagged
  step2 = `## Law\nRestoration is allowed: Ram Lal v. State Bank of India [S1] held "an application dismissed for default must be restored where sufficient cause is shown" [S1].\nAlso Fake Pvt Ltd v. Imaginary Bank, AIR 2019 SC 999 supports this.\nAnd "the Tribunal must always restore every application" [S1]. See [S9].`;
  calls = [];
  r = await post('/api/legalai/run', { mode: 'ask', q: 'Can a dismissed SA be restored?', matter_id: '5' });
  ok(r.s === 200, 'ask 200');
  ok(calls.length === 2, 'two AI calls (digest + answer), got ' + calls.length);
  const src2 = JSON.stringify(calls[1] && calls[1].messages); ok(/\[S1\]/.test(src2) && /OVERRULED/.test(src2), 'sources (with overruled mark) given to AI');
  const ft = r.j.flags.map((f) => f.text).join(' || ');
  ok(!/Ram Lal/.test(ft), 'real library case not flagged: ' + ft);
  ok(!r.j.flags.some((f) => /sufficient cause is shown/.test(f.text)), 'true quote not flagged');
  ok(/Fake Pvt Ltd v\. Imaginary Bank/.test(ft), 'invented case flagged');
  ok(/AIR 2019 SC 999/.test(ft), 'invented citation flagged');
  ok(/must always restore/.test(ft), 'false quote flagged');
  ok(/\[S9\]/.test(ft), 'missing source tag flagged');
  ok(r.j.sources.length === 1 && r.j.sources[0].tag === 'S1', 'only used sources returned');

  // 3. overruled reliance flagged
  const ov = LA.verify('As held in Old Co v. Union of India [S2].', [{ tag: 'S1', title: 'X v. Y', text: '', body: '', citations: [] }, { tag: 'S2', title: 'Old Co v. Union of India', status: 'overruled', text: '', body: '', citations: [] }]);
  ok(ov.flags.some((f) => /overruled/.test(f.why)), 'reliance on overruled source flagged');

  // 4. history, item, save to case, export
  const id = r.j.id;
  const h = await (await fetch(base + '/api/legalai/history')).json(); ok(h.length === 2, 'history lists 2');
  const it = await (await fetch(base + '/api/legalai/item/' + id)).json(); ok(it.flags.length === r.j.flags.length, 'item reload keeps flags');
  const sv = await fetch(base + '/api/legalai/item/' + id + '/to-case', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ matter_id: 5 }) });
  ok(sv.status === 200 && mem.prepare('SELECT COUNT(*) n FROM notings').get().n === 1, 'saved to case notings');
  const ex = await (await fetch(base + '/api/legalai/item/' + id + '/docx')).text(); ok(/NOT VERIFIED/.test(ex) && /Authorities/.test(ex), 'export marks unverified items');
  const bad = await fetch(base + '/api/legalai/item/' + id + '/exe'); ok(bad.status === 404, 'unknown export format refused');

  // 5. the case's own papers from the client's folder
  const cd = await (await fetch(base + '/api/legalai/case-docs?matter_id=5')).json();
  ok(cd.length === 2 && cd.find((d) => d.name === 'loan notice.txt').ok && !cd.find((d) => d.name === 'song.mp3').ok && cd[0].path === 'Uploaded', 'case papers listed (only this client, unreadable marked)');
  step2 = '## List of dates\n02.03.2024 — Section 13(2) notice — loan notice.txt'; calls = [];
  r = await post('/api/legalai/run', { mode: 'dates', matter_id: '5', doc_ids: '2,4' });
  const sent = JSON.stringify(calls[0] && calls[0].messages);
  ok(r.s === 200 && /Section 13\(2\) dated 02.03.2024/.test(sent) && /loan notice.txt/.test(sent), 'ticked case paper read by the AI');
  ok(!/other client/.test(sent), 'another client\'s file cannot be pulled in');

  // 5b. conversations: a follow-up carries the earlier turns; threads list, open and delete
  const tid = r.j.thread; ok(tid === r.j.id, 'first turn starts its own thread');
  calls = []; step2 = 'Follow-up answer.';
  const r2 = await post('/api/legalai/run', { mode: 'ask', q: 'And what about limitation?', thread: String(tid) });
  ok(r2.s === 200 && r2.j.thread === tid && r2.j.id !== tid, 'follow-up joins the same thread');
  ok(/EARLIER IN THIS CONVERSATION/.test(JSON.stringify(calls)) && /Section 13\(2\) notice/.test(JSON.stringify(calls)), 'earlier turn given to the AI');
  const ths = await (await fetch(base + '/api/legalai/threads')).json();
  ok(ths.some((x) => x.thread === tid && x.turns === 2), 'thread listed with 2 turns');
  const one = await (await fetch(base + '/api/legalai/thread/' + tid)).json();
  ok(one.turns.length === 2 && one.turns[1].q === 'And what about limitation?', 'thread opens in order with the user\'s words');
  const badT = await post('/api/legalai/run', { mode: 'ask', q: 'x', thread: '99999' }); ok(badT.s === 404, 'unknown thread refused');
  const dl = await fetch(base + '/api/legalai/thread/' + tid, { method: 'DELETE' }); ok(dl.status === 200, 'thread deleted ' + dl.status + ' ' + (await dl.text()).slice(0, 200));
  ok((await fetch(base + '/api/legalai/thread/' + tid)).status === 404, 'deleted thread gone');

  // 5c. streamed answer (stream=1): status lines, text pieces and the final result
  { calls = []; step2 = 'Streamed answer citing [S1].';
    const fd = new FormData(); fd.append('mode', 'ask'); fd.append('q', 'Can a dismissed SA be restored?'); fd.append('stream', '1');
    const sr = await fetch(base + '/api/legalai/run', { method: 'POST', body: fd }); const txt = await sr.text();
    const evs = txt.split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
    ok(/event-stream/.test(sr.headers.get('content-type') || ''), 'stream content type');
    ok(evs.some((e) => e.t === 'st') && evs.some((e) => e.t === 'd' && /Streamed answer/.test(e.x)), 'status and text pieces sent');
    const dn = evs.find((e) => e.t === 'done'); ok(dn && dn.r.id && dn.r.output === step2 && Array.isArray(dn.r.sources), 'final result sent at the end'); }

  // 6. switch off
  settings.legalai_on = '0'; r = await post('/api/legalai/run', { mode: 'research', q: 'x' }); ok(r.s === 403, 'firm switch off blocks');

  srv.close(); eng.close();
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
