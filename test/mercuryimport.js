'use strict';
// v76: one-time Mercury.lawyer case import (firm Admin only, safe to repeat, no client exposed)
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc5-'));
const app = require('../server'); const { db } = require('../db'); const AI = require('../aicore'); const C = require('../routes/control'); const SH = require('../routes/shield');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body, raw) => { const h = { 'X-Requested-With': 'kcportal', cookie }; let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; if (raw) return r; let j = null; const tx = await r.text(); try { j = JSON.parse(tx); } catch (e) {} return { s: r.status, j, tx, h: r.headers }; }; }
const signup = async (c, email, pw) => { const row = db.prepare("SELECT invite_token t FROM users WHERE email=?").get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };

(async () => {
  const ad = client(), a1 = client();
  await signup(ad, 'kclegal.in@gmail.com', 'StrongPass123');
  await ad('POST', '/api/users', { name: 'Adv One', email: 'a1@example.com', role: 'advocate' }); await signup(a1, 'a1@example.com', 'StrongPass123');
  const mk = (i, over) => Object.assign({ mid: 'm' + i, cnr: 'WBCHCA0100' + String(1000 + i) + '2023', caseNo: 'WPA ' + i + '/2023', title: 'A' + i + ' Vs B' + i, court: 'Calcutta High Court - Appellate Side', status: 'Pending', group: 'LISTED', listing: '18-12-2026', prev: '17-12-2026', added: '19-02-2026', pet: ['A' + i], res: ['B' + i], padv: ['Adv'], tags: ['T'] }, over || {});
  let r0; const cases = [mk(1), mk(2, { group: 'DISPOSED', listing: '' }), mk(3, { cnr: '', group: 'NOT LISTED', listing: '', prev: '' })];
  ok((await a1('POST', '/api/import/mercury', { cases })).s === 403, 'advocate cannot import');
  ok((await ad('POST', '/api/import/mercury', { cases: [] })).s === 400, 'empty refused');
  r0 = await ad('POST', '/api/import/mercury', { cases: [mk(77)], firm_id: 999, dry: true }); ok(r0.s === 200 && r0.j.created === 1, 'firm admin cannot pick another firm (own firm used)');
  let r; r = await ad('POST', '/api/import/mercury', { cases, dry: true }); ok(r.s === 200 && r.j.created === 3 && r.j.closed === 1 && r.j.withNextDate === 1, 'dry run counts');
  ok(db.prepare('SELECT COUNT(*) n FROM matters').get().n === 0, 'dry run writes nothing');
  r = await ad('POST', '/api/import/mercury', { cases }); ok(r.s === 200 && r.j.created === 3 && r.j.skipped === 0, 'import creates 3');
  const ms = db.prepare('SELECT * FROM matters ORDER BY id').all(); ok(ms.length === 3, 'three cases');
  ok(ms[0].status === 'open' && ms[1].status === 'closed' && ms[2].status === 'open', 'status mapped');
  ok(/Old ID: m1/.test(ms[0].summary) && !/Mercury/.test(ms[0].summary) && /CNR: WBCHCA/.test(ms[0].summary), 'details kept');
  const cl = db.prepare("SELECT id FROM clients WHERE name LIKE 'Imported cases%'").all(); ok(cl.length === 1 && ms.every((m) => m.client_id === cl[0].id), 'one placeholder client');
  const h = db.prepare('SELECT * FROM hearings WHERE matter_id=?').get(ms[0].id); ok(h && h.next_date === '2026-12-18' && h.hearing_date === '2026-12-17', 'hearing dates converted');
  ok(db.prepare('SELECT next_date n FROM hearings WHERE matter_id=?').get(ms[1].id).n === null, 'disposed has no next date');
  r = await ad('POST', '/api/import/mercury', { cases }); ok(r.j.created === 0 && r.j.skipped === 3, 'repeat skips all');
  r = await ad('POST', '/api/import/mercury', { cases: [mk(9, { mid: 'other', cnr: cases[0].cnr })] }); ok(r.j.skipped === 1, 'same CNR skipped');
  console.log('mercuryimport: ' + pass + ' ok, ' + fail + ' failed'); srv.close(); process.exit(fail ? 1 : 0);
})();
