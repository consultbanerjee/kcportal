'use strict';
// 75f: Engines Board - Super Admin only; plan note; worker feed
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc75f-'));
const app = require('../server'); const { db } = require('../db'); const AI = require('../aicore');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body) => { const h = { 'X-Requested-With': 'kcportal', cookie }; let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const tx = await r.text(); let j = null; try { j = JSON.parse(tx); } catch (e) { /* not json */ } return { s: r.status, j }; }; }
const signup = async (c, email, pw) => { const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };

(async () => {
  const ad = client(), sa = client();
  await signup(ad, 'kclegal.in@gmail.com', 'StrongPass123');
  await signup(sa, 'consultbanerjee@gmail.com', 'StrongPass123');
  ok((await ad('GET', '/api/platform/board')).s === 403, 'firm admin cannot read the board');
  ok((await ad('PUT', '/api/platform/board/plan', { text: 'x' })).s === 403, 'firm admin cannot write the plan');
  const r = await sa('GET', '/api/platform/board'); ok(r.s === 200 && Array.isArray(r.j.attention) && r.j.feeds && 'acts' in r.j.feeds && typeof r.j.plan === 'string' && r.j.plan.length > 20, 'superadmin reads the board with a default plan');
  ok((await sa('PUT', '/api/platform/board/plan', { text: 'My plan' })).s === 200 && (await sa('GET', '/api/platform/board')).j.plan === 'My plan', 'plan saved');
  ok((await sa('POST', '/api/platform/board/feed', { engine: 'bogus', data: {} })).s === 400, 'unknown engine refused');
  ok((await sa('POST', '/api/platform/board/feed', { engine: 'acts', data: 'x' })).s === 400, 'non-object refused');
  ok((await ad('POST', '/api/platform/board/feed', { engine: 'acts', data: { total: 1 } })).s === 403, 'firm admin cannot report');
  ok((await sa('POST', '/api/platform/board/feed', { engine: 'acts', data: { total: 40, done: 3, running: 1, pending: 36 } })).s === 200, 'feed accepted');
  const f = (await sa('GET', '/api/platform/board')).j.feeds.acts; ok(f && f.data.total === 40 && f.data.done === 3 && f.at, 'feed readable with time');
  ok((await sa('POST', '/api/platform/board/feed', { engine: 'acts', data: { big: 'x'.repeat(21000) } })).s === 400, 'oversize refused');
  const noKey = await fetch(base + '/api/platform/board/feed', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Requested-With': 'kcportal', 'x-relay-key': 'short' }, body: JSON.stringify({ engine: 'acts', data: { total: 2 } }) }); ok(noKey.status === 401 || noKey.status === 403, 'wrong relay key refused');
  const pr = await fetch(base + '/api/platform/board', { headers: { 'x-relay-key': 'wrong' } }); ok(pr.status === 401 || pr.status === 403, 'anonymous refused');
  srv.close(); console.log(`board: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('ERR', e); process.exit(1); });
