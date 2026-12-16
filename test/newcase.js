'use strict';
// v77: new case without a client (court picked from our own index), tag to a client afterwards
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc77-'));
const app = require('../server'); const { db } = require('../db');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body) => { const h = { 'X-Requested-With': 'kcportal', cookie }; let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; try { j = await r.json(); } catch (e) {} return { s: r.status, j }; }; }
const signup = async (c, email, pw) => { const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); await c('POST', '/api/login', { email, password: pw }); };
(async () => {
  const ad = client(); await signup(ad, 'kclegal.in@gmail.com', 'StrongPass123');
  let r = await ad('GET', '/api/courtindex'); ok(r.s === 200 && r.j.hc.length >= 20 && r.j.sc.ct.length > 20 && r.j.tr.length > 5, 'court index served');
  ok((await client()('GET', '/api/courtindex')).s === 401, 'index needs login');
  r = await ad('POST', '/api/matters', { title: 'Free v. Case', forum: 'High Court at Calcutta - Appellate Side', case_no: 'WPA 1234 of 2024', court: JSON.stringify({ type: 'High Court', key: 'cno', vals: { Year: '2024' } }) });
  ok(r.s === 200 && r.j.id, 'case created with no client'); const id = r.j.id;
  let m = (await ad('GET', '/api/matters/' + id)).j; ok(m.unassigned === 1 && m.case_no === 'WPA 1234 of 2024', 'held as unassigned');
  ok((await ad('GET', '/api/matters')).j.some((x) => x.id === id), 'shows in the case list');
  ok((await ad('POST', '/api/matters', { forum: 'x' })).s === 400, 'title still required');
  const c = (await ad('POST', '/api/clients', { name: 'Real Client' })).j.id;
  ok((await ad('PUT', `/api/matters/${id}/client`, { client_id: 99999 })).s === 400, 'bad client refused');
  r = await ad('PUT', `/api/matters/${id}/client`, { client_id: c }); ok(r.s === 200, 'tagged');
  m = (await ad('GET', '/api/matters/' + id)).j; ok(m.unassigned === 0 && m.client_id === c, 'now under the client');
  ok((await ad('GET', '/api/clients/' + c)).j.matters.some((x) => x.id === id), 'on the client page');
  r = await ad('POST', '/api/matters', { client_id: c, title: 'With client' }); ok(r.s === 200 && (await ad('GET', '/api/matters/' + r.j.id)).j.unassigned === 0, 'client given at creation still works');
  console.log(`newcase tests: ${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
