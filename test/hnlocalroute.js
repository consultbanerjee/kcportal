// /api/hnlocal routes: token in header, origin-bound CORS, next -> put -> local-done; no network beyond localhost.
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kcr-'));
const assert = require('assert'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const express = require('express'); const AI = require('../aicore'); const HN = require('../lib/headnote'); const { db } = require('../lib');
const body = 'IN THE SUPREME COURT\n' + Array.from({ length: 12 }, (_, i) => `${i + 1}. ` + 'The employer withheld the gratuity and the appellant challenged it. '.repeat(6)).join('\n');
const app = express(); app.use('/api/hnlocal', express.text({ type: () => true, limit: '2mb' }));
require('../routes/hnlocal')(app, { getDoc: async () => ({ title: 'A v. B', court: 'SC', decision_date: '2020-01-02', case_no: 'CA 1/2020', judge: 'X, J.', body }) });
const srv = app.listen(0, async () => {
  const base = 'http://127.0.0.1:' + srv.address().port; const tok = AI.getS(0, 'hnlocal_token', '') || (() => { const t = 'tok' + Date.now(); AI.setS(0, 'hnlocal_token', t); return t; })();
  const O = 'http://127.0.0.1:11434'; const H = { 'X-HN-Token': tok, Origin: O };
  try {
    AI.setS(0, 'hn_win_from', '0'); AI.setS(0, 'hn_win_to', '24'); AI.setS(0, 'hn_mac_yield', '1');
    let r = await fetch(base + '/api/hnlocal/next', { headers: { Origin: O } }); ok(r.status === 403, 'no token refused');
    r = await fetch(base + '/api/hnlocal/next?t=' + tok, { headers: { Origin: O } }); ok(r.status === 403, 'token in the URL is not accepted');
    r = await fetch(base + '/api/hnlocal/next', { headers: H }); let j = await r.json(); ok(j.empty === true, 'empty queue');
    ok(r.headers.get('access-control-allow-origin') === O, 'CORS answers the Ollama origin');
    r = await fetch(base + '/api/hnlocal/next', { headers: { ...H, Origin: 'https://evil.example' } }); ok(!r.headers.get('access-control-allow-origin'), 'CORS silent for other origins');
    HN.enqueue('SC', 11, 10);
    r = await fetch(base + '/api/hnlocal/next', { headers: H }); j = await r.json(); ok(j.folder === 'SC' && j.id === '11' && /gratuity/.test(j.body) && j.system && j.shape, 'job handed out');
    ok(j.yield === 1, 'campaign item: worker waits as long as the job took (shares the Mac model)');
    ok(db.prepare("SELECT status FROM judgment_queue WHERE doc_id='11'").get().status === 'ldrafting', 'leased as ldrafting');
    r = await fetch(base + '/api/hnlocal/next', { headers: H }); j = await r.json(); ok(j.empty, 'not handed out twice');
    HN.enqueue('SC', 12, 20); r = await fetch(base + '/api/hnlocal/next', { headers: H }); j = await r.json(); ok(j.id === '12' && j.yield === 0, 'opened or downloaded item runs at full speed');
    AI.setS(0, 'hn_mac_yield', '2'); HN.enqueue('SC', 13, 10); r = await fetch(base + '/api/hnlocal/next', { headers: H }); j = await r.json(); ok(j.id === '13' && j.yield === 2, 'yield setting is honoured');
    { const h = new Date(Date.now() + 19800000).getUTCHours(), a0 = (h + 3) % 22; AI.setS(0, 'hn_win_from', String(a0)); AI.setS(0, 'hn_win_to', String(a0 + 1));
      HN.enqueue('SC', 15, 10); r = await fetch(base + '/api/hnlocal/next', { headers: H }); j = await r.json(); ok(j.empty === true && j.window === false, 'outside the headnote window a campaign item is not handed out');
      HN.enqueue('SC', 16, 20); r = await fetch(base + '/api/hnlocal/next', { headers: H }); j = await r.json(); ok(j.id === '16' && j.yield === 0, 'opened or downloaded item is served outside the window');
      AI.setS(0, 'hn_win_from', '0'); AI.setS(0, 'hn_win_to', '24'); db.prepare("UPDATE judgment_queue SET status='skipped' WHERE doc_id IN ('15','16')").run(); }
    HN.enqueue('SC', 14, 20); r = await fetch(base + '/api/hnlocal/urgent', { headers: H }); j = await r.json(); ok(j.urgent === 1, 'urgent count');
    db.prepare("UPDATE judgment_queue SET status='skipped' WHERE doc_id='14'").run();
    AI.setS(0, 'hn_mac_yield', '1'); db.prepare("UPDATE judgment_queue SET status='skipped' WHERE doc_id IN ('12','13')").run();
    const hn = 'Payment of Gratuity Act, 1972 - s.4(6) - forfeiture - Held: ' + 'the employer could not forfeit gratuity without a finding of misconduct causing loss, and the order was set aside '.repeat(5) + '[3-5]';
    r = await fetch(base + '/api/hnlocal/put/SC/11', { method: 'POST', headers: { ...H, 'Content-Type': 'text/plain' }, body: JSON.stringify({ dry: true, data: { headnote: 'short', bench: ['X, J.'], date_of_judgment: '2020-01-02', case_number: 'CA 1/2020' } }) }); j = await r.json();
    ok(r.status === 200 && j.dry && j.checks.length > 0, 'dry run lists what is wrong');
    r = await fetch(base + '/api/hnlocal/put/SC/11', { method: 'POST', headers: { ...H, 'Content-Type': 'text/plain' }, body: JSON.stringify({ dry: true, data: { headnote: hn, bench: ['X, J.'], date_of_judgment: '2020-01-02', case_number: 'CA 1/2020' } }) }); j = await r.json();
    ok(j.dry && j.checks.length === 0, 'dry run passes a good draft: ' + JSON.stringify(j));
    ok(db.prepare("SELECT status FROM judgment_queue WHERE doc_id='11'").get().status === 'ldrafting' && !db.prepare("SELECT 1 FROM hn_drafts WHERE doc_id='11'").get(), 'dry run saves nothing');
    r = await fetch(base + '/api/hnlocal/put/SC/11', { method: 'POST', headers: { ...H, 'Content-Type': 'text/plain' }, body: JSON.stringify({ data: { headnote: hn, bench: ['X, J.'], date_of_judgment: '2020-01-02', case_number: 'CA 1/2020' }, model: 'gemma4:e4b' }) }); j = await r.json();
    ok(r.status === 200 && j.ok && j.checks.length === 0, 'draft accepted: ' + JSON.stringify(j));
    ok(db.prepare("SELECT status FROM judgment_queue WHERE doc_id='11'").get().status === 'local-done', 'queue local-done');
    ok(db.prepare("SELECT status, model FROM hn_drafts WHERE doc_id='11'").get().status === 'draft-local', 'draft kept as draft-local');
    r = await fetch(base + '/api/hnlocal/put/SC/11', { method: 'POST', headers: { ...H, 'Content-Type': 'text/plain' }, body: 'not json' }); ok(r.status === 400, 'bad body refused');
    r = await fetch(base + '/api/hnlocal/put/SC/99', { method: 'POST', headers: { ...H, 'Content-Type': 'text/plain' }, body: JSON.stringify({ skip: 'x' }) }); ok(r.status === 404, 'unknown item refused');
    r = await fetch(base + '/api/hnlocal/next', { method: 'OPTIONS', headers: { Origin: O, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-hn-token' } }); ok(r.status === 204 && /X-HN-Token/i.test(r.headers.get('access-control-allow-headers')), 'preflight ok');
    r = await fetch(base + '/api/hnlocal/pair', { method: 'POST', headers: { Origin: O }, body: JSON.stringify({ code: '12345678' }) }); ok(r.status === 403, 'wrong pairing code refused');
    r = await fetch(base + '/api/hnlocal/pair', { method: 'POST', headers: { Origin: 'https://evil.example' }, body: JSON.stringify({ code: '12345678' }) }); ok(r.status === 403, 'pairing from another origin refused');
    r = await fetch(base + '/api/hnlocal/pair', { method: 'OPTIONS', headers: { Origin: O } }); ok(r.status === 204, 'pairing preflight answers');
    console.log('hnlocalroute: ' + n + ' checks passed');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { srv.close(); setTimeout(() => process.exit(), 200); }
});
