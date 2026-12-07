'use strict';
// Delete my account (Play Store): request, login closed, admin completes / undoes, automatic completion after 30 days
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kcad-'));
const app = require('../server'); const { db } = require('../db'); const AD = require('../routes/acctdel');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body) => { const h = { 'X-Requested-With': 'kcportal', cookie }; let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; const tx = await r.text(); try { j = JSON.parse(tx); } catch (e) {} return { s: r.status, j }; }; }
const signup = async (c, email, pw) => { const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };
(async () => {
  const ad = client(), cl = client(), cl2 = client(), st = client();
  await signup(ad, 'kclegal.in@gmail.com', 'StrongPass123');
  let r = await ad('POST', '/api/clients', { name: 'Gone Client', email: 'gone@example.com' }); const cid = r.j.id;
  await ad('POST', '/api/matters', { client_id: cid, title: 'Kept Case' });
  await ad('POST', `/api/clients/${cid}/login`, { email: 'gone@example.com' });
  const cid2 = (await ad('POST', '/api/clients', { name: 'Two', email: 'two@example.com' })).j.id; await ad('POST', `/api/clients/${cid2}/login`, { email: 'two@example.com' });
  await ad('POST', '/api/users', { name: 'Stf', email: 'stf@example.com', role: 'staff' });
  ok((await signup(cl, 'gone@example.com', 'StrongPass123')).s === 200, 'client signs in');
  await signup(cl2, 'two@example.com', 'StrongPass123'); await signup(st, 'stf@example.com', 'StrongPass123');
  ok((await cl('GET', '/api/account/delete-request')).j.allowed === true, 'client may ask');
  ok((await ad('GET', '/api/account/delete-request')).j.allowed === false, 'admin may not');
  ok((await ad('POST', '/api/account/delete-request', { password: 'StrongPass123', confirm: 'DELETE' })).s === 403, 'admin blocked');
  ok((await cl('POST', '/api/account/delete-request', { password: 'wrong', confirm: 'DELETE' })).s === 400, 'needs password');
  ok((await cl('POST', '/api/account/delete-request', { password: 'StrongPass123', confirm: 'no' })).s === 400, 'needs DELETE');
  ok((await cl('POST', '/api/account/delete-request', { password: 'StrongPass123', confirm: 'delete', reason: 'done' })).s === 200, 'request accepted');
  ok((await cl('GET', '/api/me')).j.user == null, 'signed out at once');
  ok((await client()('POST', '/api/login', { email: 'gone@example.com', password: 'StrongPass123' })).s === 401, 'cannot sign in again');
  ok((await cl2('GET', '/api/account-deletions')).s === 403 && (await st('GET', '/api/account-deletions')).s === 403, 'only admin sees list');
  const list = (await ad('GET', '/api/account-deletions')).j; ok(list.length === 1 && list[0].status === 'pending' && list[0].due, 'admin sees pending');
  ok((await ad('POST', `/api/account-deletions/${list[0].id}/undo`)).s === 200, 'undo');
  ok((await client()('POST', '/api/login', { email: 'gone@example.com', password: 'StrongPass123' })).s === 200, 'login works after undo');
  const c3 = client(); await c3('POST', '/api/login', { email: 'gone@example.com', password: 'StrongPass123' });
  await c3('POST', '/api/account/delete-request', { password: 'StrongPass123', confirm: 'DELETE' });
  const id2 = (await ad('GET', '/api/account-deletions')).j.find((x) => x.status === 'pending').id;
  ok((await ad('POST', `/api/account-deletions/${id2}/complete`)).s === 200, 'admin completes');
  const u = db.prepare("SELECT * FROM users WHERE id=(SELECT user_id FROM account_deletions WHERE id=?)").get(id2);
  ok(u.name === 'Deleted user' && /@deleted\.invalid$/.test(u.email) && !u.pass_hash && !u.phone && u.active === 0, 'login erased');
  ok(db.prepare('SELECT COUNT(*) n FROM matters WHERE client_id=?').get(cid).n === 1, 'case kept');
  ok(db.prepare('SELECT email FROM account_deletions WHERE id=?').get(id2).email === null, 'email dropped from request log');
  ok((await ad('POST', `/api/account-deletions/${id2}/undo`)).s === 404, 'done cannot be undone');
  await st('POST', '/api/account/delete-request', { password: 'StrongPass123', confirm: 'DELETE' });
  db.prepare("UPDATE account_deletions SET requested_at='2020-01-01T00:00:00.000Z' WHERE status='pending'").run(); AD.tick();
  ok(db.prepare("SELECT COUNT(*) n FROM account_deletions WHERE status='done'").get().n === 2, 'auto-completes after 30 days');
  ok((await cl2('GET', '/api/me')).j.user.email === 'two@example.com', 'other user untouched');
  console.log(`account deletion tests: ${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
