'use strict';
// v6.6: scheduled sending (date and time) for e-mail and WhatsApp
if (!process.env.DATA_DIR) process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kct-')); // never touch real data
const fs = require('fs'), os = require('os'), path = require('path');
const app = require('../server'); const { db } = require('../db');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body) => { const h = { 'X-Requested-With': 'kcportal', cookie }; let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; try { j = await r.json(); } catch (e) {} return { s: r.status, j }; }; }
(async () => {
  const a = client(), anon = client(), tok = db.prepare("SELECT invite_token t FROM users WHERE role='admin' AND email='kclegal.in@gmail.com'").get().t;
  await a('POST', '/api/invite/' + tok, { password: 'StrongPass123' }); await a('POST', '/api/login', { email: 'kclegal.in@gmail.com', password: 'StrongPass123' });
  let r = await anon('GET', '/api/voice-notes'); ok(r.s === 401, 'sign-in needed');
  r = await a('POST', '/api/voice-notes', { body: '' }); ok(r.s === 400, 'empty refused');
  r = await a('POST', '/api/voice-notes', { body: 'Check the order of 12 March.', lang: 'en-IN' }); ok(r.s === 200 && r.j.id, 'created');
  const id = r.j.id;
  r = await a('GET', '/api/voice-notes'); ok(r.j.rows.length === 1 && r.j.rows[0].title.startsWith('Check the order'), 'listed with auto title');
  r = await a('GET', '/api/voice-notes?q=zzz'); ok(r.j.rows.length === 0, 'search filters');
  r = await a('PUT', '/api/voice-notes/' + id, { title: 'Order', body: 'Updated text' }); ok(r.j && r.j.ok, 'edited');
  r = await a('GET', '/api/voice-notes/' + id + '/export/docx'); ok(r.s === 200, 'docx');
  r = await a('GET', '/api/voice-notes/' + id + '/export/pdf'); ok(r.s === 200, 'pdf');
  r = await a('GET', '/api/voice-notes/' + id + '/export/txt'); ok(r.s === 400, 'other format refused');
  r = await a('POST', '/api/voice-notes/' + id + '/to-diary', {}); ok(r.s === 400, 'diary needs a case');
  r = await a('POST', '/api/voice-notes', { body: 'x', matter_id: 99999999 }); ok(r.s === 403, 'foreign case refused');
  const mt = await a('POST', '/api/matters', { title: 'Das v State', client_id: (await a('POST', '/api/clients', { name: 'Das' })).j.id });
  if (mt.j && mt.j.id) { r = await a('POST', '/api/voice-notes/' + id + '/to-diary', { matter_id: mt.j.id }); ok(r.s === 200, 'added to diary'); ok(db.prepare("SELECT COUNT(*) n FROM matter_diary WHERE matter_id=? AND kind='note'").get(mt.j.id).n === 1, 'diary row'); }
  r = await a('DELETE', '/api/voice-notes/' + id); ok(r.j && r.j.ok, 'removed');
  r = await a('GET', '/api/voice-notes'); ok(r.j.rows.length === 0, 'gone from list');
  r = await a('PUT', '/api/voice-notes/' + id, { body: 'again' }); ok(r.s === 404, 'removed note not editable');
  new Function(require('fs').readFileSync(require('path').join(__dirname, '..', 'private', 'views-voice.js'), 'utf8')); ok(true, 'front-end parses');
  console.log(`voice: ${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('ERR', e); process.exit(1); });
