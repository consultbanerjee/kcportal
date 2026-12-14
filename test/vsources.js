'use strict';
// Vakpati Data desk: source list, link states, manual add, headnote lock, completed log
process.env.NODE_ENV = 'test'; process.env.DB_PATH = ':memory:';
const assert = require('assert');
const V = require('../routes/vsources'); const D = require('../db'); const db = D.db;
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
ok(db.prepare('SELECT count(*) n FROM vk_sources').get().n >= 10, 'official list seeded');
const mk = (code, err) => async () => { if (err) throw err; return { status: code, body: { cancel: async () => {} } }; };
const s = db.prepare("SELECT * FROM vk_sources LIMIT 1").get();
(async () => {
  ok(await V.checkOne(mk(200), s) === 'ok', '200 is ok');
  ok(await V.checkOne(mk(403), s) === 'blocked', '403 is blocked, not broken');
  ok(await V.checkOne(mk(404), s) === 'broken', '404 is broken');
  ok(await V.checkOne(mk(0, Object.assign(new Error('x'), { cause: { code: 'ENOTFOUND' } })), s) === 'broken', 'no such site is broken');
  const H = require('../lib/headnote');
  H.save('f', '1', { headnote: 'auto draft text of some length here [1]' }, 'gemini', 'm');
  H.save('f', '1', { headnote: 'manual edit that is long enough to keep [2]' }, 'manual', 'super-admin');
  H.save('f', '1', { headnote: 'later automatic draft must not replace it [3]' }, 'claude-session', 'm');
  ok(/manual edit/.test(H.get('f', '1').headnote), 'manual headnote is locked against automatic drafts');
  V.doneAdd('judgement', 'Supreme Court, May 2026: complete');
  ok(db.prepare('SELECT count(*) n FROM vk_done WHERE seen=0').get().n === 1, 'completed log records');
  ok(V.MAN_KINDS.judgement === 'landmark' && V.MAN_KINDS.rule === 'act', 'manual kinds map to desk queues');
  console.log('vsources: ' + n + ' checks passed');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
