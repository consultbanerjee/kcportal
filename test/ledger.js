'use strict';
// Phase 0 (23.12.2026): document ledger and the ingest token fix
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-led-'));
const app = require('../server'); const { db } = require('../db'); const AI = require('../aicore');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body, hdr) => { const h = Object.assign({ 'X-Requested-With': 'kcportal', cookie }, hdr || {}); let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; const tx = await r.text(); try { j = JSON.parse(tx); } catch (e) {} return { s: r.status, j, tx }; }; }
const signup = async (c, email, pw) => { const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };
const H64 = (c) => c.repeat(64);

(async () => {
  const sa = client(), firm = client(), anon = client();
  await signup(sa, 'consultbanerjee@gmail.com', 'StrongPass123');
  await signup(firm, 'kclegal.in@gmail.com', 'StrongPass123');
  const tok = (await sa('GET', '/api/ledger/token')).j.token;
  ok(typeof tok === 'string' && tok.length >= 16, 'token is made and long enough');
  ok((await firm('GET', '/api/ledger/token')).s === 403 && (await anon('GET', '/api/ledger/summary')).s === 401, 'only the Super Admin reads the ledger');
  ok((await firm('GET', '/api/ledger/summary')).s === 403 && (await firm('GET', '/api/ledger/health')).s === 403 && (await firm('GET', '/api/ledger/needs')).s === 403 && (await firm('POST', '/api/ledger/needs/1/resolve')).s === 403 && (await firm('POST', '/api/ledger/release', { doc_id: 'x', stage: 'TEXT' })).s === 403, 'a firm admin gets 403 on every ledger screen call');
  // the feed works without the CSRF header (token only), and refuses a wrong or missing token
  const feedNoCsrf = (body, t) => fetch(base + '/api/ledger/feed', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ledger-Token': t }, body: JSON.stringify(body) }).then(async (r) => ({ s: r.status, j: await r.json() }));
  ok((await feedNoCsrf({ records: [] }, 'wrong')).s === 403 && (await feedNoCsrf({ records: [] }, '')).s === 403, 'bad token refused');
  const feed = (b) => feedNoCsrf(b, tok);
  let r = await feed({ records: [{ doc_id: 'SC-2026-0001', court: 'SC', source_code: 'SCI_GOV', source_sha256: H64('a'), stage: 'FETCHED' }], heartbeat: { worker: 'fetcher', info: { queue: 3 } } });
  ok(r.s === 200 && r.j.accepted === 1 && r.j.created === 1 && r.j.rejected.length === 0, 'first record created');
  r = await feed({ records: [{ doc_id: 'SC-2026-0001', court: 'SC', stage: 'TEXT', text_sha256: H64('b') }] });
  ok(r.j.accepted === 1 && r.j.created === 0, 'moves forward to TEXT');
  r = await feed({ records: [{ doc_id: 'SC-2026-0001', court: 'SC', stage: 'FETCHED' }] });
  ok(r.j.accepted === 0 && /cannot go back/.test(r.j.rejected[0].reason), 'stage cannot go back');
  r = await feed({ records: [{ doc_id: 'SC-2026-0001', court: 'SC', stage: 'VERIFIED', tier: 'A' }] });
  ok(r.j.accepted === 1, 'tier A at VERIFIED with an earlier text hash is accepted');
  r = await feed({ records: [{ doc_id: 'SC-2026-0002', court: 'SC', stage: 'FETCHED', tier: 'A' }, { doc_id: 'SC-2026-0003', court: 'SC', stage: 'VERIFIED', tier: 'A' }] });
  ok(r.j.accepted === 0 && r.j.rejected.length === 2, 'tier A without a text hash, or before VERIFIED, is refused');
  r = await feed({ records: [{ doc_id: 'SC-2026-0004', court: 'SC', source_code: 'Some Name', stage: 'FETCHED' }, { doc_id: 'SC-2026-0005', court: 'SC', source_code: 'SCI_GOV', stage: 'FETCHED', note: 'from https://example.org' }, { doc_id: 'SC-2026-0006', court: 'SC', stage: 'FETCHED', source_sha256: 'xyz' }, { doc_id: 'x', court: 'SC', stage: 'FETCHED' }, { doc_id: 'SC-2026-0007', court: 'SC', stage: 'NOPE' }] });
  ok(r.j.accepted === 0 && r.j.rejected.length === 5, 'names, links, bad hashes, short ids and bad stages are refused');
  r = await feed({ records: [{ doc_id: 'SC-2026-0001', court: 'SC', stage: 'QUARANTINE', note: 'text differs from raw' }] });
  ok(r.j.accepted === 1, 'can be sent to QUARANTINE');
  r = await feed({ records: [{ doc_id: 'SC-2026-0001', court: 'SC', stage: 'CLEAN' }] });
  ok(r.j.accepted === 0 && /QUARANTINE/.test(r.j.rejected[0].reason), 'a program cannot take a document out of QUARANTINE');
  ok((await sa('POST', '/api/ledger/release', { doc_id: 'SC-2026-0001', stage: 'TEXT' })).j.ok === true, 'Super Admin releases it');
  const d = (await sa('GET', '/api/ledger/doc/SC-2026-0001')).j;
  ok(d.doc.stage === 'TEXT' && d.events.length >= 4 && d.events[d.events.length - 1].detail === 'released by Super Admin', 'history kept');
  ok((await sa('POST', '/api/ledger/release', { doc_id: 'SC-2026-0001', stage: 'TEXT' })).s === 400, 'release only works on QUARANTINE');
  // source hash cannot be swapped
  r = await feed({ records: [{ doc_id: 'SC-2026-0001', court: 'SC', stage: 'TEXT', source_sha256: H64('c') }] });
  ok(r.j.accepted === 0 && /source_sha256/.test(r.j.rejected[0].reason), 'source hash cannot change');
  // review fixes: partial updates keep flags and note, quarantine rules, hash immutability, bad heartbeat
  r = await feed({ records: [{ doc_id: 'SC-2026-0010', court: 'SC', stage: 'FETCHED', flags: ['two_columns', 'low_scan'], note: 'first note', attempts: 2, stored_sha256: H64('d') }] });
  r = await feed({ records: [{ doc_id: 'SC-2026-0010', court: 'SC', stage: 'TEXT' }] });
  let dd = (await sa('GET', '/api/ledger/doc/SC-2026-0010')).j.doc;
  ok(dd.flags === 'two_columns,low_scan' && dd.note === 'first note' && dd.attempts === 2, 'a stage-only update keeps flags, note and attempts');
  r = await feed({ records: [{ doc_id: 'SC-2026-0010', court: 'SC', stage: 'TEXT', stored_sha256: H64('e') }] });
  ok(r.j.accepted === 0 && /stored_sha256/.test(r.j.rejected[0].reason), 'stored hash cannot be swapped');
  r = await feed({ records: [{ doc_id: 'SC-2026-0010', court: 'SC', stage: 'QUARANTINE', text_sha256: H64('f') }] });
  ok(r.j.accepted === 1, 'goes to quarantine');
  r = await feed({ records: [{ doc_id: 'SC-2026-0010', court: 'SC', stage: 'QUARANTINE', tier: 'A' }, { doc_id: 'SC-2026-0011', court: 'SC', stage: 'QUARANTINE', tier: 'A', text_sha256: H64('9') }] });
  ok(r.j.accepted === 0, 'tier A cannot be set in quarantine, new or old');
  ok((await sa('POST', '/api/ledger/release', { doc_id: 'SC-2026-0010', stage: 'LIVE' })).s === 400, 'release cannot jump past the stage it left from');
  ok((await sa('POST', '/api/ledger/release', { doc_id: 'SC-2026-0010', stage: 'FETCHED' })).j.ok === true, 'release to an earlier stage works');
  r = await feed({ records: [], heartbeat: { worker: ['abc'], info: { x: 'text' } } });
  ok(r.s === 200, 'a heartbeat with a list as worker does not break the post');
  r = await feed({ records: [], heartbeat: { worker: 'dispatcher', info: { queue: 4, name: 'a name', ok: true } } });
  const h0 = (await sa('GET', '/api/ledger/health')).j; const dw = h0.workers.find((w) => w.worker === 'dispatcher');
  ok(dw && dw.info.queue === 4 && dw.info.name === undefined && dw.info.ok === undefined, 'heartbeat info keeps numbers only');
  r = await feed({ records: [{ doc_id: 'SC-2026-0012', court: 'SC', stage: 'FETCHED', source_sha256: H64('a') + 'ff' }] });
  ok(r.j.accepted === 0, 'a hash longer than 64 characters is refused, not cut');
  // size limit
  r = await feed({ records: Array.from({ length: 501 }, (_, i) => ({ doc_id: 'BULK-' + i + '-xx', court: 'SC', stage: 'FETCHED' })) });
  ok(r.s === 413, '501 records refused');
  r = await feed({ records: Array.from({ length: 500 }, (_, i) => ({ doc_id: 'BULK-' + i + '-xx', court: i % 2 ? 'CalHC' : 'SC', stage: 'FETCHED' })) });
  ok(r.s === 200 && r.j.created === 500, '500 records in one post');
  // needs-owner list
  r = await feed({ needs: [{ kind: 'captcha', ref: 'SC-daily', detail: 'court page asks for a code' }, { kind: 'captcha', ref: 'SC-daily', detail: 'again' }, { kind: 'login', ref: 'x', detail: 'see https://a.b' }] });
  const needs = (await sa('GET', '/api/ledger/needs')).j.needs;
  ok(needs.length === 1 && needs[0].kind === 'captcha', 'needs list de-duplicates and refuses links');
  ok((await sa('POST', '/api/ledger/needs/' + needs[0].id + '/resolve')).j.ok === true && (await sa('GET', '/api/ledger/summary')).j.needs_open === 0, 'need resolved');
  // summary and health
  const sm = (await sa('GET', '/api/ledger/summary')).j;
  ok(sm.total === 502 && sm.courts.find((c) => c.court === 'CalHC').total === 250 && sm.tiers.A === undefined, 'summary counts by court and tier (tier A was cleared when the document went back below VERIFIED)');
  let h = (await sa('GET', '/api/ledger/health')).j;
  ok(h.workers.length === 2 && h.workers.find((w) => w.worker === 'fetcher').stale === false && h.workers.find((w) => w.worker === 'fetcher').info.queue === 3, 'heartbeat shown, not stale');
  db.prepare("UPDATE ledger_heartbeat SET at=datetime('now','-120 minutes')").run();
  h = (await sa('GET', '/api/ledger/health')).j;
  ok(h.any_stale === true && h.workers.every((w) => w.minutes_ago >= 119), 'stale heartbeat is flagged');
  console.log('ledger tests: ' + pass + ' passed, ' + fail + ' failed');
  srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('ERROR', e); process.exit(1); });
