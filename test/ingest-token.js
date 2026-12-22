'use strict';
// Phase 0 (23.12.2026): the ingest routes refuse an empty or short token file
const fs = require('fs'), os = require('os'), path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-ing-'));
process.env.DATA_DIR = tmp; process.env.INGEST_TOKEN_FILE = path.join(tmp, 'ingest.token');
const app = require('../server');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
const get = (u, t) => fetch(base + u, { headers: t === undefined ? {} : { 'x-ingest-token': t } }).then((r) => r.status);
(async () => {
  fs.writeFileSync(process.env.INGEST_TOKEN_FILE, '');
  ok(await get('/ingest-sarthac/have', '') === 403, 'empty token file + empty header is refused (sarthac)');
  ok(await get('/ingest-sarthac/have') === 403, 'empty token file + no header is refused (sarthac)');
  ok(await get('/ingest-statute/job', '') === 403, 'empty token file + empty header is refused (statute)');
  fs.writeFileSync(process.env.INGEST_TOKEN_FILE, 'short');
  ok(await get('/ingest-sarthac/have', 'short') === 403 && await get('/ingest-statute/job', 'short') === 403, 'a token under 16 characters is refused');
  const good = 'abcdefghijklmnop1234';
  fs.writeFileSync(process.env.INGEST_TOKEN_FILE, good + '\n');
  ok(await get('/ingest-sarthac/have', 'wrong-token-wrong-tok') === 403, 'wrong token refused');
  ok(await get('/ingest-sarthac/have', good) === 200, 'the right token works');
  // security headers now reach the ingest routes
  const r = await fetch(base + '/ingest-sarthac/have', { headers: { 'x-ingest-token': good } });
  ok(!!r.headers.get('x-content-type-options'), 'ingest routes carry the security headers');
  console.log('ingest-token tests: ' + pass + ' passed, ' + fail + ' failed');
  srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('ERROR', e); process.exit(1); });
