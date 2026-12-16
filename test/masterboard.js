'use strict';
// /api/masterboard: relay key or Super Admin writes, only Super Admin reads, ordered pushes, partial pushes keep the rest, alerts for collisions and duplicates.
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kcm-'));
const fs = require('fs'), path = require('path'), assert = require('assert'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const express = require('express');
const KEY = 'k'.repeat(40); fs.writeFileSync(path.join(process.env.DATA_DIR, 'relay.key'), KEY);
const app = express(); app.use(express.json({ limit: '3mb' }));
let role = null; app.use((req, res, next) => { if (role) req.user = { role, name: 'Owner' }; next(); });
require('../routes/masterboard')(app);
const { evaluate } = require('../routes/masterboard');
const srv = app.listen(0, async () => {
  const base = 'http://127.0.0.1:' + srv.address().port; const J = { 'Content-Type': 'application/json' }, K = { 'X-Relay-Key': KEY };
  const post = (b, h, p) => fetch(base + (p || '/api/masterboard'), { method: 'POST', headers: { ...J, ...(h || {}) }, body: JSON.stringify(b) });
  const iso = (min) => new Date(Date.now() + min * 60000).toISOString();
  const claim = (key, worker, mode, id, exp) => ({ area: 'J', key, mode, worker, task: 't', since: iso(-30), expires: exp || iso(60), status: 'OPEN', claim_id: id });
  try {
    let r = await fetch(base + '/api/masterboard'); ok(r.status === 401 || r.status === 403, 'GET refused without Super Admin');
    role = 'superadmin'; r = await fetch(base + '/api/masterboard'); let j = await r.json(); ok(r.status === 200 && j.board === null && j.alerts.length === 0, 'empty state');
    ok(r.headers.get('cache-control') === 'no-store', 'not cached'); role = null;
    r = await post({ seq: 1, snapshot_ts: iso(-1), now: [] }); ok(r.status === 401 || r.status === 403, 'anonymous cannot write');
    role = 'staff'; r = await post({ seq: 1, snapshot_ts: iso(-1), now: [] }); ok(r.status === 403, 'staff cannot write'); r = await fetch(base + '/api/masterboard'); ok(r.status === 403, 'staff cannot read'); role = null;
    r = await post({ seq: 1, snapshot_ts: iso(-1), now: [] }, { 'X-Relay-Key': 'wrong' + KEY.slice(5) }); ok(r.status === 401 || r.status === 403, 'wrong key refused');
    r = await post({ seq: 1, snapshot_ts: iso(-1), now: [claim('OLLAMA:mac', 'worker B', 'X', 'J-002')], engines: [{ name: 'gemma4:e4b', status: 'running', last_run: iso(-1), junk: 'dropped' }] }, K); j = await r.json();
    ok(r.status === 200 && j.ok && j.alerts.length === 0, 'relay key writes, no alert for a clean claim');
    r = await post({ seq: 1, snapshot_ts: iso(-1), now: [] }, K); ok(r.status === 409, 'same seq refused');
    r = await post({ seq: 0, snapshot_ts: iso(-1), now: [] }, K); ok(r.status === 400, 'seq 0 refused');
    r = await post({ seq: 2.5, snapshot_ts: iso(-1), now: [] }, K); ok(r.status === 400, 'seq not whole refused');
    r = await post({ seq: 2, snapshot_ts: '21:00', now: [] }, K); ok(r.status === 400, 'snapshot_ts not ISO refused');
    r = await post({ seq: 2, snapshot_ts: iso(30), now: [] }, K); ok(r.status === 400, 'snapshot_ts in the future refused');
    r = await post({ seq: 2, snapshot_ts: iso(-1) }, K); ok(r.status === 400, 'no section refused');
    r = await post({ seq: 2, snapshot_ts: iso(-1), resources: [] }, K); ok(r.status === 400, 'empty resources refused');
    r = await post({ seq: 2, snapshot_ts: iso(-1), now: 'x' }, K); ok(r.status === 400, 'section not a list refused');
    r = await post({ seq: 2, snapshot_ts: iso(-1), now: [1] }, K); ok(r.status === 400, 'row not an object refused');
    r = await post({ seq: 2, snapshot_ts: iso(-1), schedules: new Array(61).fill({ name: 'x' }) }, K); ok(r.status === 400, 'too many rows refused');
    r = await post({ seq: 2, snapshot_ts: iso(-1), deploy: [1] }, K); ok(r.status === 400, 'deploy not an object refused');
    r = await post([1], K); ok(r.status === 400, 'array body refused');
    r = await post({ seq: 2, snapshot_ts: iso(-1), inque: new Array(60).fill({ task: 'z'.repeat(300), assigned: 'z'.repeat(300), quantity: 'z'.repeat(300), status: 'z'.repeat(300), owner: 'z'.repeat(300) }) }, K); ok(r.status === 413, 'oversize refused');
    role = 'superadmin'; r = await fetch(base + '/api/masterboard'); j = await r.json();
    ok(j.board.seq === 1 && j.board.sections.now.length === 1 && j.board.sections.engines[0].junk === undefined, 'refused pushes left the old board in place; unknown column dropped'); role = null;
    // a partial push changes only what it sends
    r = await post({ seq: 2, snapshot_ts: iso(-1), schedules: [{ id: 's1', name: 'LiveLaw fetch', status: 'ok', interval_min: '1440', last_run: iso(-60) }], deploy: { last: '76f', present: 'board', state: 'running', queued: '0', parts: ['Home', 'Data'] } }, K); ok(r.status === 200, 'partial push accepted');
    role = 'superadmin'; r = await fetch(base + '/api/masterboard'); j = await r.json();
    ok(j.board.sections.now.length === 1 && j.board.sections.schedules.length === 1 && j.board.sections.deploy.parts.length === 2, 'a missing section means unchanged'); ok(j.board.section_ts.schedules && j.board.section_ts.now, 'each section has its own time');
    // Super Admin session can push too
    r = await post({ seq: 3, snapshot_ts: iso(-1), needs: [{ text: 'Allow tap', link: '#/vk' }] }); ok(r.status === 200, 'Super Admin session writes'); role = null;
    // collisions and duplicates
    r = await post({ seq: 4, snapshot_ts: iso(-1), now: [claim('HEADNOTE:CalHC', 'worker B', 'X', 'J-005'), claim('HEADNOTE:CalHC', 'MASTER chat', 'X', 'P-009')] }, K); j = await r.json();
    ok(j.alerts.some((a) => a.type === 'CONFLICT' && a.key === 'HEADNOTE:CalHC'), 'two workers, one exclusive: CONFLICT');
    r = await post({ seq: 5, snapshot_ts: iso(-1), now: [claim('TEXT:CalHC', 'worker B', 'X', 'J-005'), claim('TEXT:CalHC', 'worker B', 'X', 'J-007')] }, K); j = await r.json();
    ok(j.alerts.some((a) => a.type === 'DUP_KEY') && !j.alerts.some((a) => a.type === 'CONFLICT'), 'same worker twice on one key: DUP_KEY');
    r = await post({ seq: 6, snapshot_ts: iso(-1), now: [claim('DRIVE:abc', 'A', 'R', 'J-1'), claim('DRIVE:abc', 'B', 'R', 'J-2')] }, K); j = await r.json();
    ok(j.alerts.length === 0, 'two read-only claims on one folder are fine');
    r = await post({ seq: 7, snapshot_ts: iso(-1), now: [claim('X:1', 'A', 'X', 'J-1', iso(-5)), claim('X:2', 'A', 'X', 'J-2', iso(-30))] }, K); j = await r.json();
    ok(j.alerts.filter((a) => a.type === 'EXPIRED').length === 1 && j.alerts[0].key === 'X:2', 'EXPIRED only after the 10 minute grace');
    r = await post({ seq: 8, snapshot_ts: iso(-1), now: [{ ...claim('Y:1', 'A', 'X', 'J-3'), status: 'DONE' }, { ...claim('Y:1', 'B', 'X', 'J-4'), status: 'DONE' }] }, K); j = await r.json();
    ok(j.alerts.length === 0, 'closed claims never collide');
    r = await post({ seq: 9, snapshot_ts: iso(-1), schedules: [{ id: 'a', name: 'LiveLaw fetch', status: 'ok' }, { id: 'b', name: 'livelaw  Fetch', status: 'ok' }, { id: 'c', name: 'Old job', status: 'paused' }, { id: 'd', name: 'old job', status: 'ok' }] }, K); j = await r.json();
    ok(j.alerts.filter((a) => a.type === 'SCHED_DUP').length === 1, 'same task twice: SCHED_DUP, a paused copy is ignored');
    r = await post({ seq: 10, snapshot_ts: iso(-1), schedules: [{ id: 'a', name: 'Daily', status: 'ok', interval_min: '30', last_run: iso(-120) }, { id: 'b', name: 'Fine', status: 'ok', interval_min: '30', last_run: iso(-40) }, { id: 'c', name: 'Daily paused', status: 'paused', interval_min: '30', last_run: iso(-500) }], engines: [{ name: 'Gemini', status: 'running', last_run: iso(-90) }, { name: 'Local', status: 'running', last_run: iso(-1) }] }, K); j = await r.json();
    ok(j.alerts.filter((a) => a.type === 'WORKER_DOWN').length === 2, 'WORKER_DOWN for a late task and a silent engine, not for a paused or timely one');
    r = await post({ seq: 11, snapshot_ts: iso(-1), downloads: [{ kind: 'Judgements', source: 'Calcutta High Court', status: 'running', current: '2025' }, { kind: 'Judgements', source: 'calcutta high court', status: 'running', current: '2025' }, { kind: 'Judgements', source: 'Calcutta High Court', status: 'running', current: '2024' }] }, K); j = await r.json();
    ok(j.alerts.filter((a) => a.type === 'DUP_WORK').length === 1, 'same court and year running twice: DUP_WORK');
    // alert ids are stable and an alert clears only when the condition is gone
    r = await post({ seq: 12, snapshot_ts: iso(-1), downloads: [{ kind: 'Judgements', source: 'Calcutta High Court', status: 'running', current: '2025' }, { kind: 'Judgements', source: 'calcutta high court', status: 'running', current: '2025' }] }, K); j = await r.json();
    const id = j.alerts.find((a) => a.type === 'DUP_WORK').id;
    role = 'superadmin'; r = await post({ id, note: 'seen' }, null, '/api/masterboard/ack'); ok(r.status === 200, 'acknowledge works');
    r = await post({ id: 'nope' }, null, '/api/masterboard/ack'); ok(r.status === 404, 'unknown alert id refused');
    r = await fetch(base + '/api/masterboard'); j = await r.json(); ok(j.alerts.find((a) => a.id === id).acked.by === 'Owner', 'acknowledged but still open'); role = null;
    r = await post({ seq: 13, snapshot_ts: iso(-1), downloads: [{ kind: 'Judgements', source: 'Calcutta High Court', status: 'running', current: '2025' }] }, K); j = await r.json();
    ok(!j.alerts.some((a) => a.id === id), 'cleared once the newer snapshot no longer shows it');
    role = 'superadmin'; r = await fetch(base + '/api/masterboard'); j = await r.json();
    ok(j.history.some((h) => h.event === 'opened') && j.history.some((h) => h.event === 'cleared') && j.history.some((h) => h.event === 'acked'), 'history keeps opened, acked and cleared'); role = null;
    // a stale snapshot is worked out at read time
    const E = evaluate({ snapshot_ts: iso(-60), sections: { now: [] } }, Date.now()); ok(E.length === 1 && E[0].type === 'STALE_PUSH', 'STALE_PUSH after 45 minutes');
    ok(evaluate({ snapshot_ts: iso(-10), sections: { now: [] } }, Date.now()).length === 0, 'no STALE_PUSH at 10 minutes');
    ok(evaluate({ snapshot_ts: iso(-1), sections: { now: [{ key: 'K', worker: 'A', mode: 'X', status: 'OPEN', expires: '21:35', claim_id: '1' }, { key: 'K', worker: 'B', mode: 'X', status: 'OPEN', expires: '21:35', claim_id: '2' }] } }, Date.now()).some((a) => a.type === 'CONFLICT'), 'a time that is not ISO never causes a false EXPIRED, and a real collision still shows');
    ok(fs.readdirSync(process.env.DATA_DIR).every((f) => !f.endsWith('.tmp')), 'no temp file left');
    fs.writeFileSync(path.join(process.env.DATA_DIR, 'masterboard.json'), '{broken'); role = 'superadmin'; r = await fetch(base + '/api/masterboard'); j = await r.json(); ok(r.status === 200 && j.board === null, 'corrupt file gives the empty state');
    console.log('masterboard: ' + n + ' checks passed'); srv.close(); process.exit(0);
  } catch (e) { console.log('FAIL: ' + e.message); console.log(e.stack.split('\n').slice(0, 4).join('\n')); srv.close(); process.exit(1); }
});
