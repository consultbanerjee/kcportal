// /api/livedesk: only the relay key writes, Super Admin reads, old/empty/partial/oversize pushes refused, empty state when nothing stored.
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kcd-'));
const fs = require('fs'), path = require('path'), assert = require('assert'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const express = require('express');
const KEY = 'k'.repeat(40); fs.writeFileSync(path.join(process.env.DATA_DIR, 'relay.key'), KEY);
const app = express(); app.use(express.json({ limit: '3mb' }));
let role = null; app.use((req, res, next) => { if (role) req.user = { role }; next(); });
require('../routes/livedesk')(app);
const srv = app.listen(0, async () => {
  const base = 'http://127.0.0.1:' + srv.address().port; const J = { 'Content-Type': 'application/json' }, K = { 'X-Relay-Key': KEY };
  const post = (b, h) => fetch(base + '/api/livedesk', { method: 'POST', headers: { ...J, ...(h || {}) }, body: JSON.stringify(b) });
  const iso = (min) => new Date(Date.now() + min * 60000).toISOString();
  const good = (t) => ({ now: [{ key: 'OLLAMA:mac', worker: 'worker B', expires: iso(60), status: 'OPEN', extra: 'dropped' }], resources: [{ resource: 'Gemini', status: 'FREE' }], pipelines: [{ pipeline: 'Judgments', working: 'WORKING' }], source_time: t || iso(-1) });
  try {
    let r = await fetch(base + '/api/livedesk'); ok(r.status === 401 || r.status === 403, 'GET refused without Super Admin');
    role = 'superadmin'; r = await fetch(base + '/api/livedesk'); let j = await r.json(); ok(r.status === 200 && j.desk === null, 'empty state, not an error'); role = null;
    r = await post(good()); ok(r.status === 401, 'anonymous cannot write');
    r = await post(good(), { 'X-Relay-Key': 'wrong' + KEY.slice(5) }); ok(r.status === 401, 'wrong key refused');
    role = 'superadmin'; r = await post(good()); ok(r.status === 401, 'a Super Admin session cannot write, relay key only');
    role = 'staff'; r = await fetch(base + '/api/livedesk'); ok(r.status === 403, 'staff cannot read'); role = null;
    r = await fetch(base + '/api/livedesk', { headers: K }); ok(r.status === 401 || r.status === 403, 'relay key alone cannot read');
    r = await post(good(), K); j = await r.json(); ok(r.status === 200 && j.ok && j.rows === 3, 'relay key writes');
    r = await post({ ...good(), source_time: '19:40' }, K); ok(r.status === 400, 'source_time that is not ISO refused');
    r = await post({ ...good(), source_time: iso(30) }, K); ok(r.status === 400, 'source_time far in the future refused');
    r = await post(good(iso(-20)), K); ok(r.status === 409, 'older snapshot than the stored one refused');
    r = await post({ ...good(), now: 'x' }, K); ok(r.status === 400, 'table that is not a list refused');
    const g = good(); delete g.pipelines; r = await post(g, K); ok(r.status === 400, 'missing table refused');
    r = await post({ ...good(), resources: [] }, K); ok(r.status === 400, 'empty resources refused');
    r = await post({ ...good(), pipelines: [] }, K); ok(r.status === 400, 'empty pipelines refused');
    r = await post({ ...good(), resources: [1] }, K); ok(r.status === 400, 'row that is not an object refused');
    r = await post({ ...good(), pipelines: new Array(41).fill({ pipeline: 'b' }) }, K); ok(r.status === 400, 'too many rows refused, not cut');
    r = await post({ ...good(), now: new Array(40).fill({ key: 'z'.repeat(300), task: 'z'.repeat(300), worker: 'z'.repeat(300), status: 'z'.repeat(300), area: 'z'.repeat(300), mode: 'z'.repeat(300) }) }, K); ok(r.status === 413, 'oversize desk refused');
    r = await post([1], K); ok(r.status === 400, 'array body refused');
    r = await post({ ...good(iso(0)), now: [{ key: 'TEXT:CalHC', status: 'QUEUED', task: 'q'.repeat(900) }] }, K); ok(r.status === 200, 'newer push accepted');
    role = 'superadmin'; r = await fetch(base + '/api/livedesk'); j = await r.json();
    ok(r.status === 200 && j.desk.now.length === 1 && j.desk.now[0].key === 'TEXT:CalHC', 'newer push overwrites the older');
    ok(j.desk.now[0].task.length === 300 && j.desk.now[0].extra === undefined, 'long cell cut, unknown column dropped');
    ok(r.headers.get('cache-control') === 'no-store', 'not cached');
    fs.writeFileSync(path.join(process.env.DATA_DIR, 'livedesk.json'), '{broken'); r = await fetch(base + '/api/livedesk'); j = await r.json(); ok(r.status === 200 && j.desk === null, 'corrupt file gives the empty state');
    ok(fs.readdirSync(process.env.DATA_DIR).every((f) => !f.endsWith('.tmp')), 'no temp file left');
    console.log('livedesk: ' + n + ' checks passed');
  } catch (e) { console.log('FAIL', e.message); process.exitCode = 1; }
  srv.close();
});
