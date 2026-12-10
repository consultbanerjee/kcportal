// Court Cases free by default (owner 11.12.2026): the paid service is not called unless the Super Admin switches it on;
// free tools (official sites, manual record) work and cost nothing. No network.
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kct-'));
const assert = require('assert'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const express = require('express');
const L = require('../lib'); const { db } = L; const AI = require('../aicore');
const E = require('../routes/ecourts');

(async () => {
  const t = db.prepare("INSERT INTO tenants(name,slug,kind,active) VALUES ('Free Firm','free-firm','firm',1)").run().lastInsertRowid;
  const u = db.prepare("INSERT INTO users(tenant_id,name,email,role,active) VALUES (?,?,?,?,1)").run(t, 'Admin', 'admin@example.test', 'admin').lastInsertRowid;
  const cl = db.prepare("INSERT INTO clients(tenant_id,name) VALUES (?,'Client')").run(t).lastInsertRowid;
  const mid = db.prepare("INSERT INTO matters(tenant_id,client_id,file_no,title,case_no,forum,status) VALUES (?,?,?,?,?,?,'open')").run(t, cl, 'F/1', 'A v. B', 'WPA 12 of 2025', 'Calcutta High Court').lastInsertRowid;
  AI.setSecret(0, 'platform_ecourts_key', 'test-key-abcdefghijklmnop');
  let paidCalls = 0; E.setTransport(async () => { paidCalls++; return { ok: true, status: 200, json: async () => ({ data: {} }) }; });
  const app = express(); app.use(express.json());
  app.use((req, res, next) => { req.user = db.prepare('SELECT * FROM users WHERE id=?').get(u); next(); });
  E(app);
  const srv = app.listen(0); const base = 'http://127.0.0.1:' + srv.address().port;
  const call = async (m, p, b) => { const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };

  ok(E.mode() === 'free', 'free is the default mode');
  let r = await call('GET', '/api/ecourts/config'); ok(r.j.mode === 'free' && r.j.paid === false && r.j.official && r.j.official.sc, 'config shows free mode and the official sites');
  r = await call('GET', '/api/ecourts/search?cnr=WBCHCA0100012025'); ok(r.s === 409 && r.j.free && paidCalls === 0, 'paid search refused in free mode, no paid call made');
  r = await call('PUT', '/api/ecourts/config', { paid: true }); ok(r.s === 400, 'a firm cannot switch the paid service on in free mode');
  r = await call('GET', '/api/ecourts/free/official'); ok(r.j.cost === 0 && r.j.sites.district, 'official sites offered free');
  r = await call('POST', `/api/matters/${mid}/ecourt/manual`, { next_date: '2026-12-21', stage: 'For orders', court_no: '12' });
  ok(r.s === 200 && r.j.cost === 0, 'manual record saved free');
  ok(db.prepare("SELECT next_date FROM matter_ecourt WHERE matter_id=?").get(mid).next_date === '2026-12-21' && db.prepare("SELECT COUNT(*) n FROM hearings WHERE matter_id=? AND next_date='2026-12-21'").get(mid).n === 1, 'next date on the case and its hearings');
  ok(db.prepare('SELECT COUNT(*) n FROM ecourt_usage WHERE tenant_id=?').get(t).n === 0, 'nothing metered');
  // both: firm may opt in, then the paid path is used
  AI.setS(0, 'courtdata_mode', 'both');
  r = await call('PUT', '/api/ecourts/config', { paid: true }); ok(r.s === 200 && E.paidMode(t), 'firm switches the paid service on in "both" mode');
  r = await call('GET', '/api/ecourts/search?cnr=WBCHCA0100012025'); ok(paidCalls === 1, 'paid lookup only after the switch');
  AI.setS(0, 'courtdata_mode', 'free'); ok(!E.on(t), 'Super Admin back to free: the paid service stops for every firm');
  srv.close(); console.log('courtfree: ' + n + ' checks passed'); process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
