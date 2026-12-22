'use strict';
// 79e: the Super Admin Document ledger screen draws for an empty ledger and for a busy one, without a script error, and shows IST times and no tokens
const fs = require('fs'), vm = require('vm'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '..', 'private', 'sa-ledger.js'), 'utf8');
let ok = 0, bad = 0; const t = (c, m) => { if (c) { ok++; } else { bad++; console.log('FAIL', m); } };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function draw(data) {
  const out = { html: '', route: null, calls: [] };
  const ctx = { esc, console, Date, Promise, document: { querySelectorAll: () => [] }, toast() {}, go() {},
    route: (re, fn) => { out.route = { re, fn }; }, view: (h) => { out.html = h; },
    GET: async (u) => { out.calls.push(u); const d = data[u]; if (d instanceof Error) throw d; return d; }, POST: async () => ({ ok: true }) };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  t(out.route && out.route.re.test('/ledger'), 'route /ledger registered');
  await out.route.fn(); return out;
}
(async () => {
  const empty = await draw({ '/api/ledger/summary': { total: 0, courts: [], tiers: {}, quarantine: 0, needs_open: 0 }, '/api/ledger/health': { stale_after_minutes: 30, workers: [], any_stale: false, none_reporting: true }, '/api/ledger/needs': { needs: [] } });
  t(/no documents yet/.test(empty.html) && /no program has reported yet/.test(empty.html) && /Nothing is waiting for you/.test(empty.html) && /ledger is empty/.test(empty.html), 'empty ledger: honest empty states');
  const busy = await draw({ '/api/ledger/summary': { total: 502, courts: [{ court: 'SC', total: 2, stages: { TEXT: 1, QUARANTINE: 1 } }, { court: 'CalHC', total: 500, stages: { FETCHED: 500 } }], tiers: { A: 3, B: 40 }, quarantine: 1, needs_open: 1 },
    '/api/ledger/health': { stale_after_minutes: 30, workers: [{ worker: 'mac_runner', at: '2026-12-23 01:00:00', minutes_ago: 95, stale: true, info: { free_gb: 410, ollama_models: 3 } }], any_stale: true, none_reporting: false },
    '/api/ledger/needs': { needs: [{ id: 7, kind: 'captcha', ref: 'SC-daily', detail: 'court page asks for a code', created_at: '2026-12-23 00:30:00' }, { id: 8, kind: 'login', ref: 'old', detail: 'x', created_at: '2026-12-22 10:00:00', resolved_at: '2026-12-22 11:00:00' }] } });
  t(/502 documents/.test(busy.html) && /1 in quarantine/.test(busy.html) && /a program has gone quiet/.test(busy.html) && /quiet for 95 min/.test(busy.html), 'busy ledger: counts, quarantine, quiet program');
  t(/data-ld-resolve="7"/.test(busy.html) && !/data-ld-resolve="8"/.test(busy.html) && /SC-daily/.test(busy.html) && /Recently done: old/.test(busy.html), 'open needs have a Done button, resolved ones are listed as done');
  t(/IST/.test(busy.html) && /free gb 410/.test(busy.html) && /A: <b>3<\/b>/.test(busy.html), 'IST times, heartbeat numbers, tier counts');
  t(!/token/i.test(busy.html), 'the feed token is never shown on the screen');
  const down = await draw({ '/api/ledger/summary': new Error('Forbidden'), '/api/ledger/health': { workers: [] }, '/api/ledger/needs': { needs: [] } });
  t(/not reachable/.test(down.html) && /Forbidden/.test(down.html), 'an error is shown, not a blank page');
  console.log('saledger: ' + ok + ' passed, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('ERROR', e); process.exit(1); });
