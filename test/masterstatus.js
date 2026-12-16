// /api/masterstatus: relay key or Super Admin writes, Super Admin reads, last 48 kept, bad input refused.
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kcm-'));
const fs = require('fs'), path = require('path'), assert = require('assert'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const express = require('express');
const KEY = 'k'.repeat(40); fs.writeFileSync(path.join(process.env.DATA_DIR, 'relay.key'), KEY);
const app = express(); app.use(express.json({ limit: '3mb' }));
let role = null; app.use((req, res, next) => { if (role) req.user = { role }; next(); });
require('../routes/masterstatus')(app);
const srv = app.listen(0, async () => {
  const base = 'http://127.0.0.1:' + srv.address().port; const J = { 'Content-Type': 'application/json' };
  const post = (b, h) => fetch(base + '/api/masterstatus', { method: 'POST', headers: { ...J, ...(h || {}) }, body: JSON.stringify(b) });
  try {
    let r = await post({ text: 'x' }); ok(r.status === 401 || r.status === 403, 'anonymous refused: ' + r.status);
    r = await post({ text: 'x' }, { 'X-Relay-Key': 'wrong' + KEY.slice(5) }); ok(r.status === 401 || r.status === 403, 'wrong key refused');
    r = await fetch(base + '/api/masterstatus'); ok(r.status === 401 || r.status === 403, 'GET refused without Super Admin');
    r = await fetch(base + '/api/masterstatus', { headers: { 'X-Relay-Key': KEY } }); ok(r.status === 401 || r.status === 403, 'relay key alone cannot read');
    role = 'staff'; r = await fetch(base + '/api/masterstatus'); ok(r.status === 403, 'staff cannot read'); r = await post({ text: 'x' }); ok(r.status === 403, 'staff cannot write'); role = null;
    r = await post({ text: 'Report 1', worker_jobs: { headnote: 12 }, cleaning: 'ok', downloads: [1, 2], bare_acts: 'b', rule_books: 'r', owner_queue: ['a'] }, { 'X-Relay-Key': KEY }); let j = await r.json(); ok(r.status === 200 && j.ok && j.kept === 1, 'relay key writes');
    r = await post({ text: '' }, { 'X-Relay-Key': KEY }); ok(r.status === 400, 'empty text refused');
    r = await post({ text: 'big', cleaning: 'z'.repeat(7000) }, { 'X-Relay-Key': KEY }); ok(r.status === 413, 'oversize field refused');
    r = await post([1], { 'X-Relay-Key': KEY }); ok(r.status === 400, 'array body refused');
    role = 'superadmin'; r = await post({ text: 'Report 2 by Super Admin session' }); ok(r.status === 200, 'Super Admin session writes');
    for (let i = 3; i <= 60; i++) await post({ text: 'Report ' + i }, { 'X-Relay-Key': KEY });
    r = await fetch(base + '/api/masterstatus'); j = await r.json();
    ok(r.status === 200 && j.reports.length === 48 && j.keep === 48, 'only the last 48 kept');
    ok(j.reports[0].text === 'Report 60' && j.reports[47].text === 'Report 13', 'newest first');
    ok(r.headers.get('cache-control') === 'no-store', 'not cached');
    ok(fs.statSync(path.join(process.env.DATA_DIR, 'masterstatus.json')).size < 20000, 'small file');
    console.log('masterstatus: ' + n + ' checks passed');
  } catch (e) { console.log('FAIL', e.message); process.exitCode = 1; }
  srv.close();
});
