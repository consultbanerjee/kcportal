// Renewal dates keep themselves right: read from Hostinger's API, or moved forward by their cycle (same for every firm's platform)
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kct-')); // never touch real data
const assert = require('assert'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const AI = require('../aicore');
const S = require('../routes/serverinfo');
(async () => {
  ok(S.addMonths('2026-12-08', 1) === '2027-01-08' && S.addMonths('2027-01-31', 1) === '2027-02-28' && S.addMonths('2026-03-15', 12) === '2027-03-15', 'month arithmetic');
  ok(S.subDate({ id: 1, expires_at: '2027-01-08T10:00:00Z', created_at: '2026-11-08' }) === '2027-01-08', 'expiry field read');
  ok(S.subDate({ next_billing_at: '2027-02-01 00:00:00' }) === '2027-02-01' && S.subDate({ name: 'x' }) === '', 'other field names, and none');

  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const past = S.addMonths(today, -1), future = S.addMonths(today, 1);
  AI.setS(0, 'renewals', JSON.stringify([
    { id: 1, name: 'Server (Hostinger KVM 2 VPS)', due: past, note: '', url: '' },
    { id: 2, name: 'Google Drive storage', due: past, note: '', url: '', cycle: 'monthly' },
    { id: 3, name: 'Domain kclegal.us', due: past, note: '', url: '' },
  ]));
  // without a token: the Hostinger line rolls forward by its cycle and asks for confirmation
  let st = await S.syncRenewals(); let r = JSON.parse(AI.getS(0, 'renewals'));
  ok(r[0].src === 'hostinger' && r[0].cycle === 'monthly', 'old Hostinger line upgraded');
  ok(r[0].due >= today && r[0].rolled === today, 'Hostinger line moved forward when not connected');
  ok(r[1].due >= today && r[1].rolled, 'monthly line moved forward');
  ok(r[2].due === past && !r[2].rolled, 'line without a cycle left alone');
  ok(st.msgs.some((m) => /not connected/.test(m)), 'tells that Hostinger is not connected');

  // with a token: the date comes from Hostinger
  AI.setSecret(0, 'hostinger_api', 'test-token-abcdefghijklmnop');
  let seen = '';
  global.fetch = async (u, o) => { seen = o.headers.Authorization; return { ok: true, status: 200, json: async () => ({ data: [{ id: 77, name: 'KVM 2 VPS', expires_at: future + 'T00:00:00Z' }, { id: 78, name: 'Premium Web Hosting', expires_at: '2030-01-01' }], meta: { last_page: 1 } }) }; };
  st = await S.syncRenewals(); r = JSON.parse(AI.getS(0, 'renewals'));
  ok(seen === 'Bearer test-token-abcdefghijklmnop', 'token sent as bearer');
  ok(r[0].due === future && r[0].synced === today && !r[0].rolled && r[0].hsub === '77', 'server date taken from Hostinger');
  ok(!st.error, 'no error');
  global.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
  st = await S.syncRenewals(); ok(/refused the API token/.test(st.error || ''), 'bad token reported');
  console.log('renewals tests passed:', n);
})().catch((e) => { console.error(e); process.exit(1); });
