'use strict';
// 79s: the Super Admin switches the compliance module per firm (plan modules list, key "compliance").
// Default on; off hides it from the menu list and closes every /api/compliance route for that firm only; only the Super Admin can switch; the change is audit-logged.
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc79s-sa-'));
const app = require('../server'); const { db } = require('../db'); const SA = require('../routes/superadmin');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body, raw) => { const h = { cookie }; if (!raw) h['X-Requested-With'] = 'kcportal'; let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const tx = await r.text(); let j = null; try { j = JSON.parse(tx); } catch (e) { /* not json */ } return { s: r.status, j }; }; }
const signup = async (c, email, pw) => { const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };
const P = '/api/compliance';
(async () => {
  ok(SA.MODULES.some((m) => m[0] === 'compliance' && /^Compliance/.test(m[1]) && !/[\u0900-\u097f]/.test(m[1])), 'the module is in the plan modules list under its English name');
  ok(Object.values(SA.PLANS).every((p) => !p.off.includes('compliance')), 'no plan preset switches it off');
  const tabs = fs.readFileSync(path.join(__dirname, '..', 'private', 'views-tabs.js'), 'utf8'), appjs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8'), view = fs.readFileSync(path.join(__dirname, '..', 'private', 'views-compliance.js'), 'utf8');
  ok(/compliance: \(c\) => PRO\.includes\(c\.role\) && c\.mod\('compliance'\)/.test(tabs) && /id: 'parartha', en: 'Compliance'/.test(tabs) && /own: \['\/compliance'\], need: 'compliance'/.test(tabs), '7-tab menu: own tab, depends on the switch');
  const T7 = require('../private/views-tabs.js'), ids = (off) => T7.build({ role: 'admin', FEAT: {}, mod: (k) => !off.includes(k) }).map((t) => t.id);
  ok(ids([]).indexOf('parartha') === ids([]).indexOf('sampark') + 1 && !ids(['compliance']).includes('parartha') && ids(['compliance']).length === ids([]).length - 1, 'the tab sits straight after Communication and disappears when the module is off');
  ok(['advocate', 'staff'].every((r) => T7.build({ role: r, FEAT: {}, mod: () => true }).some((t) => t.id === 'parartha')) && ['accounts', 'telecaller'].every((r) => !T7.build({ role: r, FEAT: {}, mod: () => true }).some((t) => t.id === 'parartha')), 'advocate and staff see the tab; accounts and telecaller do not');
  ok(!T7.TABS.find((t) => t.id === 'sampark').subs.some((s) => /compliance/.test(s.h)), 'it is no longer listed under Communication');
  ok(/mod\('compliance'\)\) n\.push\(\['#\/compliance', 'Compliance'/.test(appjs) && /\['parartha', 'Compliance', 'परार्थ', \['#\/compliance'\]\]/.test(appjs), 'old menu entry depends on the switch; English name with the Indian name in SECTIONS');
  ok(/const CMP_AREAS = \[\['tax', 'Tax'\], \['gst', 'GST'\], \['sez', 'SEZ'\], \['medical', 'Medical'\]/.test(view) && /will be listed here/.test(view) && /Client register/.test(view) && /route\(\/\^\\\/compliance\\\/register\$\//.test(view), 'landing page: one area list, placeholder pages, and the client register kept');

  const a = client(), sa = client(), b = client(), anon = client();
  await signup(a, 'kclegal.in@gmail.com', 'StrongPass123'); await signup(sa, 'consultbanerjee@gmail.com', 'StrongPass123');
  let r = await sa('POST', '/api/platform/firms', { name: 'Second Chambers', prefix: 'SC', admin_name: 'Tara', admin_email: 'tara@test.in' }); const f2 = r.j.id; await signup(b, 'tara@test.in', 'StrongPass123');
  const f1 = db.prepare("SELECT tenant_id t FROM users WHERE email='kclegal.in@gmail.com'").get().t;
  const cb = (await b('POST', '/api/clients', { name: 'Beta Union' })).j.id;

  // default: on for the existing firm and for a new firm, with nothing stored
  ok(!(await a('GET', '/api/modules')).j.off.includes('compliance') && !(await b('GET', '/api/modules')).j.off.includes('compliance'), 'default on for both firms');
  ok((await a('GET', P + '/items')).s === 200 && (await b('GET', P + '/items')).s === 200, 'both firms can open the register');
  r = await sa('GET', '/api/platform/overview'); ok(r.s === 200 && r.j.modules.some((m) => m[0] === 'compliance') && r.j.firms.every((f) => !f.off.includes('compliance')), 'Super Admin sees the switch, on for every firm');
  r = await b('POST', P + '/items', { client_id: cb, title: 'Annual return', due_date: '2027-04-30', frequency: 'yearly' }); const ib = r.j.id; ok(r.s === 200, 'firm B adds an item while on');

  // only the Super Admin switches
  ok((await a('PUT', `/api/platform/firms/${f2}/plan`, { off: ['compliance'] })).s === 403 && (await b('PUT', `/api/platform/firms/${f2}/plan`, { off: ['compliance'] })).s === 403, 'a firm admin cannot switch (own firm or another)');
  r = await anon('PUT', `/api/platform/firms/${f2}/plan`, { off: ['compliance'] }); ok(r.s === 401 || r.s === 403, 'signed out cannot switch');
  ok((await sa('PUT', `/api/platform/firms/${f2}/plan`, { off: ['compliance'] }, true)).s === 403, 'the switch needs the portal header');
  ok((await b('GET', P + '/items')).s === 200, 'still on after the refused attempts');

  // off for firm B
  r = await sa('PUT', `/api/platform/firms/${f2}/plan`, { off: ['compliance', 'not-a-module'] }); ok(r.s === 200, 'Super Admin switches it off for firm B');
  ok((await b('GET', '/api/modules')).j.off.join() === 'compliance' || (await b('GET', '/api/modules')).j.off.includes('compliance'), 'firm B menu list now hides it');
  const calls = [['GET', '/items'], ['GET', '/export.csv'], ['GET', '/templates'], ['GET', '/clients/' + cb], ['POST', '/items', { client_id: cb, title: 'x', due_date: '2027-01-01' }], ['POST', '/apply', { client_id: cb, template_ids: [1] }],
    ['PUT', '/items/' + ib, { title: 'y' }], ['POST', `/items/${ib}/status`, { status: 'filed' }], ['DELETE', '/items/' + ib], ['POST', '/templates', { title: 'z' }], ['PUT', '/templates/1', { title: 'z' }], ['DELETE', '/templates/1']];
  for (const [m, u, body] of calls) { r = await b(m, P + u, body); ok(r.s === 403, 'off: ' + m + ' ' + u + ' answers 403 (' + r.s + ')'); }
  ok((await b('GET', '/api/compliance')).s === 403 && (await b('GET', '/api/compliance/anything/else')).s === 403, 'off: any path of the module is closed');
  ok(db.prepare('SELECT title, status FROM comp_items WHERE id=?').get(ib).title === 'Annual return' && db.prepare('SELECT status FROM comp_items WHERE id=?').get(ib).status === 'pending', 'off: nothing was changed and the data is kept');
  // others unaffected
  ok((await a('GET', P + '/items')).s === 200 && !(await a('GET', '/api/modules')).j.off.includes('compliance'), 'firm A is unaffected');
  ok((await b('GET', '/api/clients')).s === 200, 'firm B keeps its other parts');
  ok((await sa('GET', '/api/platform/overview')).j.firms.find((f) => f.id === f2).off.join() === 'compliance' && (await sa('GET', '/api/platform/overview')).j.firms.find((f) => f.id === f1).off.length === 0, 'Super Admin sees off for B only; unknown keys were dropped');
  const au = db.prepare("SELECT * FROM audit_log WHERE action='firm_modules_changed' ORDER BY id DESC").get(); ok(au && au.entity_id === f2 && /off now: compliance/.test(au.detail) && /off before: none/.test(au.detail), 'the switch is audit-logged with before and after');

  // back on: data is still there
  r = await sa('PUT', `/api/platform/firms/${f2}/plan`, { off: [] }); ok(r.s === 200 && (await b('GET', P + '/items')).j.rows.some((x) => x.id === ib), 'on again: the register and its rows are back');
  ok(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='firm_modules_changed'").get().n === 2, 'both changes are in the audit log');
  r = await sa('PUT', `/api/platform/firms/${f2}/plan`, { plan: 'starter', apply_preset: true }); ok(r.s === 200 && (await b('GET', P + '/items')).s === 200, 'a plan preset leaves the module on');

  console.log('sacompliance: ' + pass + ' passed, ' + fail + ' failed'); srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
