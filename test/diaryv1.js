'use strict';
// 78a: Case Diary API v1 (next date with source, agenda)
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc5-'));
const app = require('../server'); const { db } = require('../db'); const AI = require('../aicore'); const C = require('../routes/control'); const SH = require('../routes/shield');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body, raw) => { const h = { 'X-Requested-With': 'kcportal', cookie }; let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; if (raw) return r; let j = null; const tx = await r.text(); try { j = JSON.parse(tx); } catch (e) {} return { s: r.status, j, tx, h: r.headers }; }; }
const signup = async (c, email, pw) => { const row = db.prepare("SELECT invite_token t FROM users WHERE email=?").get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };


(async () => {
  const ad = client(), anon = client();
  await signup(ad, 'kclegal.in@gmail.com', 'StrongPass123');
  const d0 = (n) => new Date(Date.now() + 5.5 * 3600000 + n * 864e5).toISOString().slice(0, 10);
  ok((await anon('GET', '/api/v1/diary/cases')).s === 401, 'sign-in required');
  let r = await ad('POST', '/api/clients', { name: 'V1 Client' }); const cid = r.j.id;
  const mk = async (title) => (await ad('POST', '/api/matters', { client_id: cid, title })).j.id;
  const m1 = await mk('Manual Matter'), m2 = await mk('Listed Matter'), m3 = await mk('No Date Matter'), m4 = await mk('Court Status Matter');
  const tid = db.prepare('SELECT tenant_id t FROM matters WHERE id=?').get(m1).t;
  ok((await ad('POST', `/api/matters/${m1}/hearings`, { hearing_date: d0(-5), purpose: 'Arguments', next_date: d0(10) })).s === 200, 'manual hearing saved');
  // cause-list hit for m2 and a manual date on m1 that differs from a hit
  db.prepare("INSERT INTO cause_lists(source, ext_id, title, list_date) VALUES ('t','x1','L',?)").run(d0(1));
  const lid = db.prepare("SELECT id FROM cause_lists WHERE ext_id='x1'").get().id;
  db.prepare("INSERT INTO cause_hits(tenant_id, matter_id, list_id, list_date, source, court_no, item_no, bench, list_type, stage) VALUES (?,?,?,?,?,?,?,?,?,?)").run(tid, m2, lid, d0(1), 't', '42', '120', 'Justice X', 'Daily', 'WRIT HEARING');
  db.prepare("INSERT INTO cause_hits(tenant_id, matter_id, list_id, list_date, source, court_no, item_no) VALUES (?,?,?,?,?,?,?)").run(tid, m1, lid, d0(1), 't', '7', '3');
  db.prepare("INSERT INTO matter_ecourt(matter_id, tenant_id, cnr, next_date, status, fetched_at) VALUES (?,?,?,?,?,?)").run(m4, tid, 'WBCHCA0108152023', d0(20), 'Pending', 'now');
  r = await ad('GET', '/api/v1/diary/cases'); const by = (id) => (r.j.data || []).find((c) => c.id === id);
  ok(r.s === 200 && r.j.ok === true && r.j.meta && r.j.meta.server_time && r.j.meta.server_time.endsWith('+05:30'), 'envelope with IST time');
  ok(by(m1) && by(m1).next.source === 'manual' && by(m1).next.date === d0(10) && by(m1).next.locked === true, 'manual date wins and is locked');
  ok(by(m1).next.conflict && by(m1).next.conflict.source === 'cause_list' && by(m1).next.conflict.date === d0(1), 'cause list shown as conflict on manual date');
  ok(by(m2).next.source === 'cause_list' && by(m2).listing.room === '42' && by(m2).listing.item === '120' && by(m2).flags.today === false && by(m2).next.days === 1, 'cause list date with room and item');
  ok(by(m3).next.source === 'none' && by(m3).flags.no_date === true && by(m3).next.date === null, 'no date flagged');
  ok(by(m4).next.source === 'court_status' && by(m4).next.date === d0(20), 'court status date');
  const order = r.j.data.map((c) => c.next.date || '9999'); ok(order.join() === order.slice().sort().join(), 'sorted by next date');
  ok((await ad('GET', '/api/v1/diary/cases?filter=nodate')).j.data.every((c) => c.flags.no_date) && (await ad('GET', '/api/v1/diary/cases?filter=nodate')).j.data.length === 1, 'filter nodate');
  ok((await ad('GET', '/api/v1/diary/cases?filter=conflict')).j.data.length === 1, 'filter conflict');
  ok((await ad('GET', '/api/v1/diary/cases?q=listed')).j.data.length === 1, 'search');
  r = await ad('GET', '/api/v1/diary/cases?limit=2'); ok(r.j.data.length === 2 && r.j.meta.cursor === '2' && r.j.meta.total === 4, 'paging cursor');
  r = await ad('GET', '/api/v1/diary/cases?limit=2&cursor=2'); ok(r.j.data.length === 2 && r.j.meta.cursor === null, 'paging last page');
  r = await ad('GET', '/api/v1/diary/cases/' + m2); ok(r.s === 200 && r.j.data.id === m2, 'one case');
  ok((await ad('GET', '/api/v1/diary/cases/999999')).s === 404 && (await ad('GET', '/api/v1/diary/cases/abc')).s === 400, 'missing and bad id');
  r = await ad('GET', '/api/v1/diary/agenda?date=' + d0(1)); ok(r.s === 200 && r.j.data.length === 2 && r.j.data.map((c) => c.id).sort().join() === [m1, m2].sort().join() && r.j.meta.count === 2, 'agenda for the day includes a case listed by the court though its own date differs');
  ok((await ad('GET', '/api/v1/diary/agenda?date=bad')).j.meta.date === d0(0), 'bad date falls back to today');
  const m5 = await mk('Disposed Matter'); db.prepare("UPDATE matters SET stage='Disposed' WHERE id=?").run(m5);
  r = await ad('GET', '/api/v1/diary/cases'); ok(!r.j.data.some((c) => c.id === m5), 'disposed hidden by default');
  ok((await ad('GET', '/api/v1/diary/cases?filter=disposed')).j.data.some((c) => c.id === m5), 'disposed filter shows it');
  ok((await ad('GET', '/api/v1/diary/cases?filter=today')).j.data.length === 0 && (await ad('GET', '/api/v1/diary/cases?filter=week')).j.data.some((c) => c.id === m2), 'week filter');
  // another firm must see nothing of this firm
  const other = db.prepare("INSERT INTO tenants(name, slug) VALUES ('Other','other')").run().lastInsertRowid;
  const oc = db.prepare("INSERT INTO clients(tenant_id, name) VALUES (?, 'O')").run(other).lastInsertRowid;
  db.prepare("INSERT INTO matters(tenant_id, client_id, file_no, title) VALUES (?,?,?,?)").run(other, oc, 'O/1', 'Other Firm Matter');
  r = await ad('GET', '/api/v1/diary/cases'); ok(!r.j.data.some((c) => c.title === 'Other Firm Matter'), 'no other-firm case in list');
  const om = db.prepare("SELECT id FROM matters WHERE title='Other Firm Matter'").get().id; ok((await ad('GET', '/api/v1/diary/cases/' + om)).s === 404, 'other-firm case not readable');
  console.log(`diaryv1 tests: ${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
