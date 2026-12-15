'use strict';
// 75b: Control Centre engine - empty settings change nothing; each switch gates; inheritance; client and Super Admin never gated
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc75b-'));
const app = require('../server'); const { db } = require('../db'); const AI = require('../aicore'); const CT = require('../lib/controls');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body) => { const h = { 'X-Requested-With': 'kcportal', cookie }; let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const tx = await r.text(); let j = null; try { j = JSON.parse(tx); } catch (e) { /* not json */ } return { s: r.status, j }; }; }
const signup = async (c, email, pw) => { const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };
(async () => {
  // pure rules
  ok(CT.keyOfPath('/letters/5') === 'letters' && CT.keyOfPath('/matters') === null && CT.keyOfPath('/acts/3/text') === 'library' && CT.keyOfPath('/moves') === 'moves' && CT.keyOfPath('/matters/7/moves') === 'moves', 'paths map to keys; core stays unmapped');
  ok(CT.exempt({ role: 'client', tenant_id: 1 }) && CT.exempt({ role: 'superadmin', tenant_id: 1 }) && CT.exempt(null) && !CT.exempt({ role: 'advocate', tenant_id: 1 }), 'client and superadmin exempt');
  const store = {}; const g = (t, k, d) => (store[t + '|' + k] !== undefined ? store[t + '|' + k] : d);
  ok(CT.offKeys(g, 1).length === 0, 'empty settings: nothing off');
  store['0|ctl_off'] = 'letters,mail'; ok(CT.offKeys(g, 1).join() === 'letters,mail', 'platform default off applies');
  store['1|ctl_set'] = JSON.stringify({ letters: 'on', moves: 'off', bogus: 'off' }); ok(CT.offKeys(g, 1).join() === 'mail,moves' || CT.offKeys(g, 1).sort().join() === 'mail,moves', 'firm override wins over default; unknown ignored');
  ok(CT.offKeys(g, 0).length === 0, 'no tenant: nothing');
  // live
  const ad = client(), sa = client();
  await signup(ad, 'kclegal.in@gmail.com', 'StrongPass123');
  await signup(sa, 'consultbanerjee@gmail.com', 'StrongPass123');
  const base0 = await ad('GET', '/api/modules'); ok(base0.s === 200 && Array.isArray(base0.j.off), 'modules answers');
  const offBefore = JSON.stringify(base0.j.off);
  ok((await ad('GET', '/api/letters')).s !== 403, 'letters open by default');
  ok((await ad('GET', '/api/platform/controls')).s === 403, 'firm admin cannot read controls');
  let r = await sa('GET', '/api/platform/controls'); ok(r.s === 200 && r.j.items.length === CT.KEYS.length && r.j.items.every((x) => x.effective === 'on'), 'superadmin reads controls, all on');
  r = await sa('PUT', '/api/platform/controls', { firm: 1, key: 'letters', state: 'off' }); ok(r.s === 200, 'superadmin switches letters off for firm 1');
  ok((await ad('GET', '/api/letters')).s === 403, 'endpoint switch gates the firm');
  ok((await sa('GET', '/api/platform/controls?firm=1')).j.items.find((x) => x.key === 'letters').effective === 'off', 'firm view shows off');
  ok((await sa('PUT', '/api/platform/controls', { firm: 1, key: 'nope', state: 'off' })).s === 400, 'unknown key refused');
  ok((await sa('PUT', '/api/platform/controls', { firm: 1, key: 'letters', state: 'inherit' })).s === 200, 'inherit clears');
  ok((await ad('GET', '/api/letters')).s !== 403, 'inherit: open again');
  ok((await sa('PUT', '/api/platform/controls', { key: 'moves', state: 'inherit' })).s === 400, 'platform default has no inherit');
  ok((await sa('PUT', '/api/platform/controls', { firm: 'abc', key: 'moves', state: 'off' })).s === 400, 'malformed firm refused');
  ok((await sa('GET', '/api/letters')).s !== 403, 'superadmin passes the gate');
  ok((await sa('PUT', '/api/platform/controls', { firm: 1, key: 'mail', state: 'off' })).s === 200, 'mail off');
  let hh = await sa('GET', '/api/platform/controls/history?firm=1'); ok(hh.s === 200 && hh.j.rows.length >= 1 && hh.j.rows[0].ckey === 'mail', 'history lists newest first');
  ok((await sa('POST', '/api/platform/controls/rollback/' + hh.j.rows[0].id, {})).s === 200, 'rollback ok');
  ok((await sa('GET', '/api/platform/controls?firm=1')).j.items.find((x) => x.key === 'mail').firm === 'inherit', 'rollback restored inherit');
  await sa('PUT', '/api/platform/controls', { firm: 1, key: 'chats', state: 'off' }); await sa('PUT', '/api/platform/controls', { firm: 1, key: 'consents', state: 'off' });
  const rs = await sa('POST', '/api/platform/controls/reset', { firm: 1 }); ok(rs.s === 200 && rs.j.cleared === 2, 'reset clears firm overrides');
  ok((await ad('POST', '/api/platform/controls/reset', { firm: 1 })).s === 403, 'firm admin cannot reset');
  ok((await sa('POST', '/api/platform/controls/reset', {})).s === 400, 'reset needs a firm');
  ok(db.prepare('SELECT COUNT(*) n FROM ctl_log').get().n >= 2, 'changes logged');
  // drive the switches through the stored settings (same store the endpoint writes) and prove the gate
  AI.setS(1, 'ctl_set', JSON.stringify({ letters: 'off' }));
  ok((await ad('GET', '/api/letters')).s === 403, 'letters off for the firm: 403');
  ok((await ad('GET', '/api/register')).s !== 403, 'other sections unaffected');
  ok((await ad('GET', '/api/modules')).j.off.includes('letters'), '/api/modules lists letters in off');
  AI.setS(1, 'ctl_set', ''); AI.setS(0, 'ctl_off', 'moves');
  ok((await ad('GET', '/api/moves')).s === 403, 'platform default off gates every firm');
  ok(CT.keyOfPath('/wm/list') === 'mail' && CT.keyOfPath('/chatfaq') === 'chats' && CT.keyOfPath('/voice-notes') === 'voice' && CT.keyOfPath('/appointments/4/join') === 'meet' && CT.keyOfPath('/invoices/9/pdf') === 'invsend' && CT.keyOfPath('/upi') === 'pay', 'new keys map (75e)');
  ok(CT.keyOfPath('/public/invoice/abc') === null && CT.keyOfPath('/public/upi') === null && CT.keyOfPath('/public/booking/x/paid') === null && CT.keyOfPath('/payments/razorpay-webhook') === null && CT.keyOfPath('/invoices/9') === null, 'public pages, webhooks and the invoice record itself are never gated');
  AI.setS(1, 'ctl_set', JSON.stringify({ moves: 'on' }));
  ok((await ad('GET', '/api/moves')).s !== 403, 'firm override on beats default off');
  AI.setS(1, 'ctl_set', ''); AI.setS(0, 'ctl_off', '');
  ok(JSON.stringify((await ad('GET', '/api/modules')).j.off) === offBefore, 'cleared settings: /api/modules identical to the start');
  ok((await ad('GET', '/api/letters')).s !== 403, 'cleared: letters open again');
  srv.close(); console.log(`controls: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('ERR', e); process.exit(1); });
