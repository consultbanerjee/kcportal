'use strict';
const http = require('http'); const assert = require('assert'); const create = require('../lib/searchclient');
const mk = (name, hits, extra = {}) => { const st = { calls: [], down: false }; const s = http.createServer((req, res) => {
  st.calls.push(req.url); if (st.down) { res.writeHead(503); return res.end('{}'); }
  if (req.headers['x-api-key'] !== name + 'key') { res.writeHead(401); return res.end('{}'); }
  const j = (o, c = 200) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.url.startsWith('/api/v1/search')) return j({ ms: 5, more: false, results: hits });
  if (req.url.startsWith('/api/v1/courts')) return j({ courts: [{ folder: name === 'new' ? 'SC' : 'SCI', name: 'SC', n: 1 }] });
  const m = req.url.match(/^\/api\/v1\/doc\/([A-Za-z]+)\/(\d+)(\/pdf)?$/);
  if (m && m[2] === '1') return m[3] ? (res.writeHead(200), res.end('%PDF-x')) : j({ doc: { id: 1, title: name + ' doc', body: 'text' } });
  j({ error: 'nf' }, 404); }); return new Promise((r) => s.listen(0, () => { st.server = s; st.url = 'http://127.0.0.1:' + s.address().port; r(st); })); };
(async () => {
  const OLD = await mk('old', [{ folder: 'SCI', id: 10, title: 'A v. B', court: 'SCI', snip: 'x', kcl: 'KCL 2000 SC 1' }, { folder: 'CalHC', id: 11, title: 'C v. D', court: 'CalHC' }]);
  const NEW = await mk('new', [{ folder: 'SC', id: 20, title: 'A v. B', court: 'SC', date: '2000-01-01', snip: '<mark>x</mark>', landmark: true }, { folder: 'SC', id: 21, title: 'E v. F', court: 'SC' }]);
  let mode = 'old'; let t = 0; const store = { get: () => mode, set: (m) => { mode = m; } };
  const env = () => ({ SEARCH_URL: OLD.url, SEARCH_API_KEY: 'oldkey', KC_ENGINE_URL: NEW.url, KC_ENGINE_TOKEN: 'newkey', KC_ENGINE_BREAK_MS: '1000' });
  const C = create({ env: env(), store, now: () => t });
  const q = { q: 'a v b' };
  // old mode: only old is called, fields normalised
  let r = await C.search(q); assert.equal(r.via, 'old'); assert.equal(NEW.calls.length, 0); assert.equal(r.results[0].folder, 'SCI'); assert.equal(r.results[0].kcl, 'KCL 2000 SC 1'); assert.equal(r.results[0].backend, 'old');
  // new mode: new answers, folder prefixed, fields present, old not called
  C.setMode('new'); OLD.calls.length = 0; r = await C.search(q); assert.equal(r.via, 'new'); assert.equal(OLD.calls.length, 0);
  assert.equal(r.results[0].folder, 'knSC'); assert.equal(r.results[0].decision_date, '2000-01-01'); assert.equal(r.results[0].id, '20'); assert.equal(r.results[0].landmark, true); assert.equal(r.results[1].kcl, '');
  // doc routing by prefix
  assert.equal((await C.doc('knSC', 1)).title, 'new doc'); assert.equal((await C.doc('SCI', 1)).title, 'old doc'); assert.equal(await C.doc('knSC', 99), null);
  assert.equal(await C.pdf('knSC', 1), null); assert.ok(await C.pdf('SCI', 1));
  // courts
  let c = await C.courts(); assert.equal(c.via, 'new'); assert.equal(c.courts[0].folder, 'knSC');
  // failover: engine returns 503 -> falls back to old, breaker opens, next call skips new entirely
  NEW.down = true; NEW.calls.length = 0; r = await C.search(q); assert.equal(r.via, 'old'); assert.equal(r.fallback, true); assert.equal(NEW.calls.length, 1);
  r = await C.search(q); assert.equal(r.via, 'old'); assert.equal(NEW.calls.length, 1, 'breaker must keep new untried');
  assert.equal((await C.health()).breaker_open, true);
  // after break time the engine is retried; when it is back, new answers again
  NEW.down = false; t += 1500; r = await C.search(q); assert.equal(r.via, 'new');
  // engine unreachable (connection refused) also falls back
  await new Promise((s) => NEW.server.close(s)); t += 5000; r = await C.search(q); assert.equal(r.via, 'old'); assert.equal(r.fallback, true);
  // compare mode: new answer + old list + overlap (A v. B in both)
  const NEW2 = await mk('new', [{ folder: 'SC', id: 20, title: 'A v. B', court: 'SC' }, { folder: 'SC', id: 21, title: 'E v. F', court: 'SC' }]);
  const C2 = create({ env: { ...env(), KC_ENGINE_URL: NEW2.url }, store, now: () => t }); C2.setMode('compare'); r = await C2.search(q);
  assert.equal(r.via, 'new'); assert.equal(r.compare.overlap, 1); assert.equal(r.compare.old_count, 2); assert.equal(r.compare.new_count, 2);
  // compare with engine down -> returns old, no throw
  NEW2.down = true; t += 9999; r = await C2.search(q); assert.equal(r.via, 'old');
  // per-call override and bad mode
  NEW2.down = false; t += 9999; r = await C2.search(q, { mode: 'old' }); assert.equal(r.via, 'old'); assert.throws(() => C2.setMode('bogus'), /Choose/);
  // engine not configured (no token) in new mode -> old
  const C3 = create({ env: { ...env(), KC_ENGINE_TOKEN: '' }, store: { get: () => 'new', set() {} } }); assert.equal((await C3.search(q)).via, 'old');
  // both down -> 502-style error
  OLD.down = true; await assert.rejects(C3.search(q));
  console.log('searchclient: all tests passed'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
