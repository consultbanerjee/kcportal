'use strict';
// v6.6: Land Records (read, save, search, export, file in client folder)
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc66-'));
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const LP = require('../landparse');
(async () => {
  const t1 = 'District : Hooghly\nBlock : Chinsurah-Mogra\nMouza : Bhadreswar\nJL No : 27\nKhatian No : 1234\nPlot No : 567\nLand Class : Bastu\nArea : 0.12 Acre\nName of Owner : Ramesh Chandra Banerjee\nShare : 1/2';
  let p = LP.parse(t1); ok(p.fields.mouza === 'Bhadreswar' && p.fields.khatian_no === '1234' && p.fields.plot_no === '567' && p.fields.area_decimal === 12 && p.fields.owners[0] === 'Ramesh Chandra Banerjee' && !p.missing.length, 'plain text read');
  p = LP.parse('<table><tr><td>District</td><td>North 24 Parganas</td></tr><tr><td>Mouza</td><td>Rajarhat</td></tr><tr><td>Khatian No</td><td>88</td></tr></table><table><tr><th>Sl</th><th>Name of Owner</th></tr><tr><td>1</td><td>Sk Abdul Rahim</td></tr><tr><td>2</td><td>Smt Kalyani Das</td></tr></table>');
  ok(p.fields.owners.length === 2 && p.fields.district === 'North 24 Parganas' && p.missing.includes('plot_no'), 'html table read, missing field reported');
  ok(LP.fold('Banerjee') === LP.fold('Bonerjee') && LP.areaOf('0.5 Hectare').decimal === 123.5525, 'spelling fold and area units');
  ok(!LP.parse('<script>alert(1)</script>Mouza : X').text.includes('alert'), 'scripts removed');

  const app = require('../server'); const { db } = require('../db'); const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
  function client() { let cookie = ''; return async (method, url, body) => { const h = { 'X-Requested-With': 'kcportal', cookie }; let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
    const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; try { j = JSON.parse(await r.text()); } catch (e) {} return { s: r.status, j }; }; }
  const ad = client(); const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get('kclegal.in@gmail.com'); await ad('POST', '/api/invite/' + row.t, { password: 'StrongPass123' }); await ad('POST', '/api/login', { email: 'kclegal.in@gmail.com', password: 'StrongPass123' });
  let r = await ad('POST', '/api/land/parse', { text: t1 }); ok(r.s === 200 && r.j.fields.khatian_no === '1234', 'parse endpoint');
  ok((await ad('POST', '/api/land/parse', { text: 'x' })).s === 400, 'empty paste refused');
  const cl = (await ad('POST', '/api/clients', { name: 'Test Client', phone: '9000000001' })).j;
  const rec = { ...r.j.fields, raw_text: r.j.raw, client_id: cl.id, fetched_on: '2026-11-29' };
  r = await ad('POST', '/api/land', rec); ok(r.s === 200 && !r.j.updated, 'saved'); const id = r.j.id;
  r = await ad('POST', '/api/land', { ...rec, share: '1/3', fetched_on: '2026-12-01' }); ok(r.s === 200 && r.j.updated && r.j.id === id, 'same plot updates the same record');
  r = await ad('GET', '/api/land/' + id); ok(r.j.history.length === 1 && r.j.record.share === '1/3', 'earlier copy kept in history');
  ok((await ad('POST', '/api/land', { district: 'Hooghly' })).s === 400, 'incomplete record refused');
  await ad('POST', '/api/land', { district: 'Howrah', mouza: 'Bally', khatian_no: '9', plot_no: '4', owners: ['Sk Abdul Rahim'], fetched_on: '2026-11-29' });
  r = await ad('GET', '/api/land?q=banerji'); ok(r.j.rows.length === 1 && r.j.rows[0].id === id, 'search by owner, spelling variant finds it');
  r = await ad('GET', '/api/land?q=sheikh rahim'); ok(r.j.rows.length === 1 && r.j.rows[0].mouza === 'Bally', 'Sk / Sheikh found');
  r = await ad('GET', '/api/land?q=khatian 1234'); ok(r.j.rows.length === 1, 'search by khatian');
  r = await ad('GET', '/api/land?district=howrah'); ok(r.j.rows.length === 1, 'filter by district');
  r = await ad('GET', '/api/land?q=banerji+zzzz'); ok(r.j.rows.length === 0, 'every word must match');
  for (const fm of ['pdf', 'docx']) { const rs = await fetch(base + `/api/land/${id}/export/${fm}?head=0&source=0`, { headers: { 'X-Requested-With': 'kcportal', cookie: '' } }); ok(rs.status === 401 || rs.status === 403, 'export needs sign-in'); }
  const cookieOf = async () => 0;
  r = await ad('POST', `/api/land/${id}/to-client`, { client_id: cl.id, kind: 'docx' }); ok(r.s === 200 && /Land record/.test(r.j.name), 'filed in client folder');
  const f = db.prepare("SELECT id FROM fs_nodes WHERE client_id=? AND lower(name)='land records' AND kind='folder'").get(cl.id); ok(f && db.prepare("SELECT COUNT(*) n FROM fs_nodes WHERE parent_id=? AND kind='file'").get(f.id).n === 1, 'Land Records folder holds the file');
  ok((await ad('POST', `/api/land/${id}/to-client`, { client_id: 99999, kind: 'pdf' })).s === 404, 'unknown client refused');
  r = await ad('PUT', '/api/land/' + id, { remarks: 'checked' }); ok(r.s === 200 && (await ad('GET', '/api/land/' + id)).j.record.remarks === 'checked', 'edit');
  r = await ad('DELETE', '/api/land/' + id); ok(r.s === 200 && (await ad('GET', '/api/land/' + id)).s === 404, 'removed');
  ok((await client()('GET', '/api/land')).s === 401, 'sign-in needed');
  console.log(`v66: ${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('ERR', e); process.exit(1); });
