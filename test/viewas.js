'use strict';
/* Release 79zd: View as firm (owner order 26.12.2026). A Super Admin sees the portal as one firm's Administrator sees it, READ ONLY.
   Proved here, on a throw-away portal: who may start it; what is seen; every change refused; reading routes change nothing;
   audit lines; secrets blanked; expiry; exit; the firm's own users untouched; module switches kept.   Run: node test/viewas.js */
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc79zd-'));
const app = require('../server'); const { db } = require('../db'); const VA = require('../routes/viewas'); const VG = require('../lib/viewguard');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const rd = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; const c = async (method, url, body, raw) => { const h = { cookie }; if (!raw) h['X-Requested-With'] = 'kcportal'; let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b, redirect: 'manual' }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const tx = await r.text(); let j = null; try { j = JSON.parse(tx); } catch (e) { /* not json */ } return { s: r.status, j, tx }; };
  c.token = () => cookie.replace(/^kc_session=/, ''); return c; }
const signup = async (c, email, pw) => { const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };
const sid = (c) => crypto.createHash('sha256').update(c.token()).digest('hex');
const one = (sql, ...a) => db.prepare(sql).get(...a);
const DATA = ['clients', 'matters', 'tasks', 'letters', 'invoices', 'payments', 'counters', 'firm_settings', 'users', 'sessions', 'documents', 'register', 'hearings', 'notings'];
const snap = () => DATA.map((t) => { try { return t + ':' + crypto.createHash('md5').update(JSON.stringify(db.prepare('SELECT * FROM ' + t).all())).digest('hex'); } catch (e) { return t + ':-'; } }).join('|');
const audits = (where, ...a) => db.prepare('SELECT * FROM audit_log WHERE ' + where + ' ORDER BY id').all(...a);

(async () => {
  const a = client(), sa = client(), b = client(), anon = client();
  await signup(a, 'kclegal.in@gmail.com', 'StrongPass123'); await signup(sa, 'consultbanerjee@gmail.com', 'StrongPass123');
  let r = await sa('POST', '/api/platform/firms', { name: 'Second Chambers', prefix: 'SC', admin_name: 'Tara', admin_email: 'tara@test.in' }); const f2 = r.j.id; await signup(b, 'tara@test.in', 'StrongPass123');
  const f1 = one("SELECT tenant_id t FROM users WHERE email='kclegal.in@gmail.com'").t, plat = one("SELECT id FROM tenants WHERE kind='platform'").id;
  const saId = one("SELECT id FROM users WHERE role='superadmin'").id, taraId = one("SELECT id FROM users WHERE email='tara@test.in'").id, kcId = one("SELECT id FROM users WHERE email='kclegal.in@gmail.com'").id;
  const ca = (await a('POST', '/api/clients', { name: 'Alpha Mills' })).j.id, cb = (await b('POST', '/api/clients', { name: 'Beta Union' })).j.id;
  ok(ca && cb, 'each firm has one client of its own');

  // ---- 1. who may start ----
  r = await anon('POST', '/api/viewas/start', { firm_id: f2 }); ok(r.s === 401, 'signed out: start refused (401)');
  r = await anon('GET', '/api/viewas/firms'); ok(r.s === 401, 'signed out: firm list refused');
  r = await anon('GET', '/api/viewas'); ok(r.s === 401, 'signed out: status refused');
  r = await a('POST', '/api/viewas/start', { firm_id: f2 }); ok(r.s === 403, 'a firm Administrator cannot start a view of another firm (403)');
  r = await a('POST', '/api/viewas/start', { firm_id: f1 }); ok(r.s === 403, 'a firm Administrator cannot start a view of his own firm (403)');
  r = await a('GET', '/api/viewas/firms'); ok(r.s === 403, 'a firm Administrator cannot list firms');
  r = await a('GET', '/api/viewas'); ok(r.s === 200 && r.j.can === false && r.j.viewing === null, 'status for a firm user: cannot, not viewing');
  ok(one('SELECT COUNT(*) c FROM viewas').c === 0, 'no view was opened by the refused attempts');
  r = await sa('POST', '/api/viewas/start', { firm_id: f2 }, true); ok(r.s === 403 && one('SELECT COUNT(*) c FROM viewas').c === 0, 'start needs the portal header (cross-site post blocked)');
  r = await sa('POST', '/api/viewas/start', { firm_id: plat }); ok(r.s === 404, 'the platform (Super Admin side) cannot be viewed as');
  r = await sa('POST', '/api/viewas/start', { firm_id: 99999 }); ok(r.s === 404, 'an unknown firm is refused');
  r = await sa('POST', '/api/viewas/start', {}); ok(r.s === 404, 'no firm named is refused');
  r = await sa('GET', '/api/viewas/firms'); ok(r.s === 200 && r.j.firms.length === 2 && r.j.firms.every((f) => f.ok) && !r.j.firms.some((f) => f.id === plat), 'Super Admin sees the two firms, not the platform');
  // a forged view row for a firm user does nothing
  db.prepare('INSERT INTO viewas(sid,sa_user_id,tenant_id,as_user_id,started_at,last_seen) VALUES (?,?,?,?,?,?)').run(sid(a), kcId, f2, taraId, new Date().toISOString(), new Date().toISOString());
  r = await a('GET', '/api/me'); ok(r.j.user.id === kcId && !r.j.view_as, 'a view row planted for a firm user is ignored');
  r = await a('GET', '/api/clients'); ok(r.s === 200 && r.j.every((c) => c.name !== 'Beta Union'), 'and he still sees only his own firm');
  db.prepare('DELETE FROM viewas').run();

  // the module switch is set before the view: it must hold inside the view
  ok((await sa('PUT', `/api/platform/firms/${f2}/plan`, { off: ['compliance'] })).s === 200, 'Super Admin switches Compliance off for firm B');

  // ---- 2. start, and what is seen ----
  const aud0 = one('SELECT COALESCE(MAX(id),0) m FROM audit_log').m;
  r = await sa('POST', '/api/viewas/start', { firm_id: f2 }); ok(r.s === 200 && r.j.viewing.firm === 'Second Chambers' && r.j.viewing.read_only === true, 'Super Admin starts viewing firm B');
  const row = one('SELECT * FROM viewas'); ok(row && row.sa_user_id === saId && row.tenant_id === f2 && row.as_user_id === taraId && row.sid !== sa.token() && row.sid === sid(sa), 'the view is tied to this sign-in (stored as a hash), to the firm and to its Administrator');
  ok(one('SELECT role FROM users WHERE id=?', row.as_user_id).role === 'admin', 'the user seen as is a firm Administrator, never a Super Admin');
  r = await sa('GET', '/api/me'); ok(r.s === 200 && r.j.user.role === 'admin' && r.j.user.id === taraId && r.j.tenant.id === f2 && r.j.tenant.name === 'Second Chambers', 'the shell is told: firm B, Administrator');
  ok(r.j.view_as && r.j.view_as.firm === 'Second Chambers' && r.j.view_as.read_only === true && / IST$/.test(r.j.view_as.since) && r.j.view_as.idle_minutes === 60, 'and that it is a view (banner data, time in IST, 60 minutes)');
  ok(!/pass_hash|invite_token|totp/.test(r.tx), 'no password or secret field in the answer');
  r = await sa('GET', '/api/me', null, true); ok(r.j.user.role === 'superadmin' && !r.j.view_as, 'another service asking who this sign-in is (no portal header) is told the truth: Super Admin');
  r = await sa('GET', '/api/bundle'); ok(r.s === 200 && r.j.files.includes('views-office') && !r.j.files.some((n) => n.startsWith('sa-')), 'the firm screens load, not the Super Admin screens');
  ok((await sa('GET', '/x/sa-core.js')).s === 404 && (await sa('GET', '/x/views-office.js')).s === 200, 'Super Admin scripts are not served inside the view');
  ok((await sa('GET', '/api/platform/overview')).s === 403 && (await sa('GET', '/api/viewas/firms')).s === 200, 'Super Admin data is closed inside the view; only the view controls answer');
  r = await sa('GET', '/api/clients'); ok(r.s === 200 && r.j.length === 1 && r.j[0].name === 'Beta Union', 'the same data as the firm: its client, not the other firm s client');
  ok((await sa('GET', '/api/clients/' + ca)).s === 404, 'a record of another firm stays closed');
  r = await sa('GET', '/api/modules'); ok(r.s === 200 && r.j.off.includes('compliance'), 'the per-firm module switch holds in the view (menu)');
  ok((await sa('GET', '/api/compliance/items')).s === 403, 'and on the server (module route closed)');
  r = await sa('GET', '/api/viewas'); ok(r.j.can === true && r.j.viewing && r.j.viewing.firm_id === f2, 'status: viewing firm B');

  // ---- 3. every change is refused ----
  const before = snap(), cnt = () => one('SELECT COUNT(*) c FROM clients').c, c0 = cnt();
  const W = [['POST', '/api/clients', { name: 'Should Not Exist' }], ['PUT', '/api/clients/' + cb, { name: 'Renamed' }], ['PATCH', '/api/clients/' + cb, { name: 'Renamed' }], ['DELETE', '/api/clients/' + cb],
    ['POST', '/api/matters', { client_id: cb, title: 'X' }], ['POST', '/api/invoices', { client_id: cb, items: [{ description: 'Fee', amount: 100 }] }], ['POST', '/api/payments', { client_id: cb, amount: 10 }],
    ['POST', '/api/letters', { to_name: 'A', subject: 'B', body: 'C' }], ['POST', '/api/register', { kind: 'out', party: 'P', subject: 'S' }], ['POST', '/api/wm/send', { to: 'x@y.in', subject: 's', text: 't' }], ['POST', '/api/mail/compose', { to: 'x@y.in' }],
    ['POST', '/api/wa/bulk', { text: 'hi' }], ['POST', '/api/clients/' + cb + '/whatsapp', { text: 'hi' }], ['POST', '/api/invoices/1/send', {}], ['POST', '/api/invoices/1/pay-link', {}], ['POST', '/api/public/pay-online', {}],
    ['POST', '/api/users', { name: 'New', email: 'new@test.in', role: 'staff' }], ['POST', '/api/password', { current: 'StrongPass123', next: 'OtherPass1234' }], ['POST', '/api/2fa/start', {}], ['POST', '/api/me/prefs', { ui_lang: 'bh' }],
    ['PUT', '/api/portal-access', { client_portal: false }], ['POST', '/api/storage/disconnect', {}], ['POST', '/api/platform/firms', { name: 'Z', prefix: 'ZZ', admin_name: 'Z', admin_email: 'z@test.in' }], ['PUT', `/api/platform/firms/${f2}/plan`, { off: [] }]];
  let refused = 0; for (const [m, u, body] of W) { r = await sa(m, u, body); if (r.s === 403 && r.j && r.j.read_only === true && /Read only/.test(r.j.error)) refused++; else console.log('  not refused:', m, u, r.s); }
  ok(refused === W.length, `all ${W.length} changes tried in the view are refused with the read-only message (clients, cases, bills, payments, letters, outward register, mail, WhatsApp, users, password, settings, platform)`);
  ok(cnt() === c0 && snap() === before, 'nothing in the data changed');
  ok((await sa('GET', '/api/storage/connect')).s === 403, 'a cloud-drive link cannot be started from the view');
  ok(one('SELECT name FROM clients WHERE id=?', cb).name === 'Beta Union' && !one("SELECT 1 x FROM users WHERE email='new@test.in'"), 'client not renamed, user not created');
  ok((await b('POST', '/api/login', { email: 'tara@test.in', password: 'StrongPass123' })).s === 200, 'the firm Administrator s password is unchanged');

  // ---- 4. reading routes that quietly write: nothing is written ----
  const G = ['/api/me', '/api/modules', '/api/features', '/api/clients', '/api/clients/' + cb, '/api/matters', '/api/invoices', '/api/payments', '/api/letters', '/api/tasks', '/api/users', '/api/messages', '/api/register', '/api/books', '/api/calendar', '/api/activity',
    '/api/mg/agenda', '/api/conflicts?q=beta', '/api/contacts', '/api/fs/list', '/api/template', '/api/portal-access', '/api/2fa', '/api/quote', '/api/dashboard', '/api/research/history', '/api/wm/folders', '/api/whatsapp/status', '/api/export/firm'];
  const snapG = snap(), firmAud = audits('tenant_id=?', f2).length; let srvErr = 0;
  for (const u of G) { r = await sa('GET', u); if (r.s >= 500) { srvErr++; console.log('  server error on', u, r.s); } }
  ok(srvErr === 0, 'the firm reading routes answer without a server error inside the view');
  ok(snap() === snapG, 'reading inside the view changed no data row');
  ok(audits('tenant_id=?', f2).length === firmAud, 'nothing is written into the firm s own activity log');
  ok(audits("id>? AND user_id=? AND action<>'login'", aud0, taraId).length === 0, 'no audit line is written against the firm user');
  // the guard itself: a change tried in code during a viewed request is skipped; numbers and sends stop
  const D = require('../db');
  VG.run({ sa: saId, platform: plat, firm: 'Second Chambers', firm_id: f2, done: false, pass: false }, () => {
    const x = db.prepare("INSERT INTO clients(tenant_id,name) VALUES (?, 'Ghost')").run(f2); ok(x.changes === 0 && cnt() === c0, 'guard: an insert during a view is skipped');
    db.transaction(() => { db.prepare("UPDATE clients SET name='Hacked' WHERE id=?").run(cb); })(); ok(one('SELECT name FROM clients WHERE id=?', cb).name === 'Beta Union', 'guard: an update inside a transaction is skipped');
    ok(db.prepare("UPDATE clients SET name='H2' WHERE id=? RETURNING id").all(cb).length === 0 && db.prepare("DELETE FROM clients WHERE id=? RETURNING id").get(cb) === undefined, 'guard: a change written as a reading statement is skipped too');
    db.exec("DELETE FROM clients"); ok(cnt() === c0, 'guard: a bulk statement is skipped');
    let t = null; try { D.nextNumber(f2, 'out'); } catch (e) { t = e; } ok(t && t.viewAs && !one("SELECT 1 x FROM counters WHERE tenant_id=? AND kind='out'", f2), 'guard: the outward number series does not move');
    let m = null; try { VG.refuse(); } catch (e) { m = e; } ok(m && /Read only/.test(m.message), 'guard: mail and WhatsApp send points stop with the read-only message');
    D.audit(f2, taraId, 'file_downloaded', 'fs', 1, 'x.pdf'); const last = one('SELECT * FROM audit_log ORDER BY id DESC LIMIT 1');
    ok(last.user_id === saId && last.tenant_id === plat && /^\[viewing as Second Chambers\] x\.pdf$/.test(last.detail), 'guard: an audit line raised during a view goes to the Super Admin, marked with the firm');
    ok(db.prepare('SELECT COUNT(*) c FROM clients WHERE tenant_id=?').get(f2).c === 1, 'guard: reading is untouched');
  });
  const st = { sa: saId, platform: plat, firm: 'X', firm_id: f2, done: true, pass: false };
  VG.run(st, () => { ok(!VG.viewing(), 'guard: lifted once the answer has gone out (background work is not left read-only)'); });
  ok(!VG.viewing() && db.prepare("INSERT INTO clients(tenant_id,name) VALUES (?, 'Real')").run(f1).changes === 1, 'guard: outside a view everything writes as before');
  for (const f of ['routes/whatsapp.js', 'lib/mailhub.js', 'routes/webmail.js', 'routes/aimail.js']) ok(/viewguard'\)\.refuse\(\)/.test(rd(f)), 'send point guarded: ' + f);
  ok(/VG\.refuse\(\)/.test(rd('db.js')), 'number series guarded in db.js');

  // ---- 5. secrets are blanked in answers ----
  const src = { smtp_pass: 'p', imap_password: 'p', client_secret: 's', token: 't', access_token: 'a', invite_token: 'i', accessToken: 'a', api_key: 'k', relay_key: 'r', pass_hash: 'h', totp_secret: 'x', next_page_token: 'keep', nextPageToken: 'keep', key: 'compliance', name: 'KC', bypass: 'keep', tokens: 12, has_token: true, list: [{ app_secret: 'z', label: 'ok' }] };
  const out = VA.blank(src, 0);
  ok(['smtp_pass', 'imap_password', 'client_secret', 'token', 'access_token', 'invite_token', 'accessToken', 'api_key', 'relay_key', 'pass_hash', 'totp_secret'].every((k) => out[k] === '') && out.list[0].app_secret === '', 'passwords, keys, tokens and secrets are blanked');
  ok(out.next_page_token === 'keep' && out.nextPageToken === 'keep' && out.key === 'compliance' && out.name === 'KC' && out.bypass === 'keep' && out.tokens === 12 && out.has_token === true && out.list[0].label === 'ok', 'ordinary fields are left as they are');
  ok(src.smtp_pass === 'p' && src.list[0].app_secret === 'z', 'the stored object itself is not altered (only the copy that is sent)');
  const plain = { a: 1, b: [{ c: 'x' }] }; ok(VA.blank(plain, 0) === plain, 'an answer without secrets is passed on untouched');

  // ---- 6. the firm s own users are untouched ----
  r = await b('GET', '/api/me'); ok(r.s === 200 && r.j.user.id === taraId && !r.j.view_as, 'the firm Administrator is still signed in, and sees no view');
  r = await b('POST', '/api/clients', { name: 'Gamma Works' }); ok(r.s === 200, 'and works normally (can add a client) while the Super Admin views');
  r = await sa('GET', '/api/clients'); ok(r.j.length === 2, 'the view shows the firm s new client at once (same live data)');
  ok(db.prepare('SELECT COUNT(*) c FROM sessions WHERE user_id=?').get(taraId).c >= 1 && !db.prepare('SELECT 1 x FROM sessions WHERE user_id=? AND token=?').get(taraId, sa.token()), 'no session of the firm user was made or removed for the view');

  // ---- 7. audit ----
  let au = audits("id>? AND action='viewas_start'", aud0);
  ok(au.length === 1 && au[0].user_id === saId && au[0].tenant_id === plat && au[0].entity === 'firm' && au[0].entity_id === f2 && /Firm: Second Chambers/.test(au[0].detail) && /started \d\d\.\d\d\.\d{4} \d\d:\d\d:\d\d IST/.test(au[0].detail) && /read only/.test(au[0].detail), 'start is in the audit log: Super Admin id, firm, time in IST');
  r = await sa('GET', '/api/viewas'); ok(r.j.viewing.firm_id === f2, 'still viewing B');

  // ---- 8. switch firm, stop ----
  r = await sa('POST', '/api/viewas/start', { firm_id: f1 }); ok(r.s === 200 && r.j.viewing.firm_id === f1, 'switching straight to firm A works from inside the view');
  r = await sa('GET', '/api/clients'); ok(r.s === 200 && r.j.some((c) => c.name === 'Alpha Mills') && !r.j.some((c) => c.name === 'Beta Union'), 'now firm A s data, not firm B s');
  ok(!(await sa('GET', '/api/modules')).j.off.includes('compliance') && (await sa('GET', '/api/compliance/items')).s === 200, 'firm A has Compliance on: each firm keeps its own switches');
  au = audits("id>? AND action IN ('viewas_start','viewas_stop')", aud0);
  ok(au.length === 3 && au[1].action === 'viewas_stop' && au[1].entity_id === f2 && /switched/.test(au[1].detail) && au[2].action === 'viewas_start' && au[2].entity_id === f1 && au.every((x) => x.user_id === saId), 'each firm viewed is logged: stop B, start A, all against the Super Admin');
  ok(one('SELECT COUNT(*) c FROM viewas').c === 1, 'one view at a time for one sign-in');
  r = await sa('POST', '/api/viewas/stop'); ok(r.s === 200 && r.j.was_viewing === true && one('SELECT COUNT(*) c FROM viewas').c === 0, 'Back to Super Admin: one call ends the view');
  r = await sa('GET', '/api/me'); ok(r.j.user.role === 'superadmin' && !r.j.view_as && r.j.tenant.kind === 'platform', 'he is the Super Admin again');
  ok((await sa('GET', '/api/platform/overview')).s === 200 && (await sa('GET', '/x/sa-core.js')).s === 200, 'Super Admin screens answer again');
  ok((await sa('PUT', `/api/platform/firms/${f2}/plan`, { off: [] })).s === 200, 'and he can make changes again');
  au = audits("id>? AND action='viewas_stop'", aud0); ok(au.length === 2 && au[1].entity_id === f1 && /ended \d\d\.\d\d\.\d{4} \d\d:\d\d:\d\d IST/.test(au[1].detail), 'stop is in the audit log with the time in IST');
  r = await sa('POST', '/api/viewas/stop'); ok(r.s === 200 && r.j.was_viewing === false, 'stop when not viewing is harmless');
  r = await a('POST', '/api/viewas/stop'); ok(r.s === 200 && r.j.was_viewing === false, 'stop by a firm user does nothing');
  r = await sa('GET', '/api/platform/activity?kind=changes'); ok(r.s === 200 && r.j.rows.some((x) => /started viewing a firm/.test(x.what)) && r.j.rows.some((x) => /stopped viewing a firm/.test(x.what)), 'the Super Admin activity screen shows the view lines in plain words');
  r = await b('GET', '/api/activity'); ok(r.s === 200 && !r.j.rows.some((x) => /view/i.test(x.what + ' ' + x.detail)), 'the firm s own activity screen shows nothing of the view (not notified)');

  // ---- 9. expiry ----
  await sa('POST', '/api/viewas/start', { firm_id: f2 });
  db.prepare('UPDATE viewas SET last_seen=?').run(new Date(Date.now() - 59 * 60000).toISOString());
  ok((await sa('GET', '/api/me')).j.user.role === 'admin', '59 minutes without use: still viewing');
  ok(Date.now() - Date.parse(one('SELECT last_seen l FROM viewas').l) < 5000, 'use of the view renews the 60 minutes');
  db.prepare('UPDATE viewas SET last_seen=?').run(new Date(Date.now() - 59 * 60000).toISOString());
  ok((await sa('POST', '/api/clients', { name: 'No' })).s === 403 && Date.now() - Date.parse(one('SELECT last_seen l FROM viewas').l) > 58 * 60000, 'a refused call does not renew it');
  db.prepare('UPDATE viewas SET last_seen=?').run(new Date(Date.now() - 61 * 60000).toISOString());
  r = await sa('GET', '/api/me'); ok(r.j.user.role === 'superadmin' && !r.j.view_as && one('SELECT COUNT(*) c FROM viewas').c === 0, '61 minutes without use: the view has ended by itself');
  au = audits("id>? AND action='viewas_expired'", aud0); ok(au.length === 1 && au[0].user_id === saId && au[0].entity_id === f2 && /no use for 60 minutes/.test(au[0].detail), 'the expiry is in the audit log');
  await sa('POST', '/api/viewas/start', { firm_id: f2 });
  db.prepare('UPDATE viewas SET started_at=?').run(new Date(Date.now() - 241 * 60000).toISOString());
  r = await sa('GET', '/api/me'); ok(r.j.user.role === 'superadmin' && /4 hour limit/.test(audits("id>? AND action='viewas_expired'", aud0).pop().detail), 'a view never lasts more than 4 hours, even when in use');
  await sa('POST', '/api/viewas/start', { firm_id: f2 });
  db.prepare('UPDATE viewas SET last_seen=?').run(new Date(Date.now() - 61 * 60000).toISOString());
  VA.sweep(); ok(one('SELECT COUNT(*) c FROM viewas').c === 0 && audits("id>? AND action='viewas_expired'", aud0).length === 3, 'a view left open is closed and logged by the server on its own (no request needed)');

  // ---- 10. the firm or its Administrator goes away, sign-out ----
  await sa('POST', '/api/viewas/start', { firm_id: f2 });
  db.prepare('UPDATE users SET active=0 WHERE id=?').run(taraId);
  r = await sa('GET', '/api/me'); ok(r.j.user.role === 'superadmin' && one('SELECT COUNT(*) c FROM viewas').c === 0, 'the Administrator is switched off during a view: the view ends');
  r = await sa('GET', '/api/viewas/firms'); ok(r.j.firms.find((f) => f.id === f2).ok === false, 'the firm is then shown as not viewable');
  ok((await sa('POST', '/api/viewas/start', { firm_id: f2 })).s === 409, 'a firm without an active Administrator cannot be viewed');
  db.prepare('UPDATE users SET active=1 WHERE id=?').run(taraId);
  db.prepare('UPDATE tenants SET active=0 WHERE id=?').run(f2);
  ok((await sa('POST', '/api/viewas/start', { firm_id: f2 })).s === 404, 'a switched-off firm cannot be viewed');
  db.prepare('UPDATE tenants SET active=1 WHERE id=?').run(f2);
  await sa('POST', '/api/viewas/start', { firm_id: f2 });
  const tok = sa.token(); r = await sa('POST', '/api/logout'); ok(r.s === 200 && one('SELECT COUNT(*) c FROM viewas').c === 0 && !one('SELECT 1 x FROM sessions WHERE token=?', tok), 'Sign out inside a view signs the Super Admin out and ends the view');
  au = audits("id>? AND action='viewas_stop'", aud0); ok(/signed out/.test(au.pop().detail), 'logged as ended by sign-out');
  ok(audits("id>? AND action='logout' AND user_id=?", aud0, saId).length === 1 && audits("id>? AND action='logout' AND user_id=?", aud0, taraId).length === 0, 'the sign-out is recorded for the Super Admin, not for the firm user');
  ok((await b('GET', '/api/me')).j.user.id === taraId, 'the firm Administrator is still signed in after all of it');

  // ---- 11. the screen and the release ----
  const appjs = rd('public/app.js'), css = rd('public/style.css'), lock = JSON.parse(rd('test/routes.lock.json'));
  ok(/Viewing as <b>\$\{esc\(VIEWAS\.firm\)\}<\/b> - read only/.test(appjs) && /Back to Super Admin/.test(appjs) && /id="vaback"/.test(appjs), 'banner: Viewing as <firm> - read only, with Back to Super Admin');
  ok(/class="vapick noprint"/.test(appjs) && /ME\.role === 'superadmin' \? '<select class="vapick/.test(appjs), 'the firm picker is drawn only for the Super Admin');
  ok(/#vabar\{position:sticky;top:0/.test(css) && /#vabar \.vat\{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis\}/.test(css), 'the banner stays on top and its text shortens on a narrow phone');
  ok(['GET /api/viewas', 'GET /api/viewas/firms', 'POST /api/viewas/start', 'POST /api/viewas/stop'].every((x) => lock.includes(x)), 'the four new routes are in the route lock');
  ok(/app\.use\(L\.loadUser\);\napp\.use\(require\('\.\/routes\/viewas'\)\.mw\)/.test(rd('server.js')), 'the view check runs straight after the sign-in is read, before every route');
  ok(!/allow_write|write_mode|writes_on/.test(rd('routes/viewas.js')), 'there is no switch that allows changes in a view');
  ok((rd('public/index.html').match(/\?v=79zd/g) || []).length === 4 && /kc-shell-v79zd/.test(rd('public/sw.js')) && /views-home\.js\?v=79zd/.test(rd('private/views-tabs.js')), 'version 79zd in the four places, the cache name and the home script');
  ok(/79zd/.test(rd('routes/journal.js')), 'Build Journal row for 79zd');

  console.log('viewas tests: ' + pass + ' passed, ' + fail + ' failed'); srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
