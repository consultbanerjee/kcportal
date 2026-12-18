'use strict';
// ACT SPLITTER routes (new, owner order 18.12.2026: connect the filed Acts with our engines to read, clean and process them).
// The Mac sends each Act's clean text once; the server splits it by rules (lib/actsplit.js), keeps a DRAFT with its checks and nothing else.
// Nothing is published automatically: a Super Admin reviews a draft and publishes it, which calls the Bare Acts feed in this process.
//   PUT  /api/actsplit/source/:short   (relay key or Super Admin) text/plain body, optional x-sha256; splits and stores the draft
//   GET  /api/actsplit/list            (relay key or Super Admin) one row per draft
//   GET  /api/actsplit/draft/:short    (relay key or Super Admin) summary and sections; ?num=12A gives the full text of one section
//   POST /api/actsplit/review/:short   (Super Admin) {note}  marks a flagged draft as read and corrected by a person
//   POST /api/actsplit/publish/:short  (Super Admin) {act_id, verified_through, node_id?}  only draft-auto-pass or reviewed
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const L = require('../lib');
const B = require('../lib/bare');
const AS = require('../lib/actsplit');
const { db, audit, DATA_DIR } = require('../db');

const OKSHORT = /^[A-Za-z0-9_-]{3,90}$/;
const SRC = path.join(DATA_DIR, 'actsplit', 'src');

db.exec(`CREATE TABLE IF NOT EXISTS actsplit_drafts (
  short TEXT PRIMARY KEY, sha TEXT NOT NULL, status TEXT NOT NULL, checks TEXT, problems TEXT,
  n_toc INTEGER, n_found INTEGER, data BLOB, note TEXT, act_id TEXT, updated_at TEXT NOT NULL)`);

// shared by the PUT route and the Super Admin Acts upload (routes/actupload.js): split by rules and keep the draft
function store(s, text, sha0) {
  const sha = sha0 || crypto.createHash('sha256').update(text, 'utf8').digest('hex');
  const r = AS.splitAct(text);
  // the draft keeps only the line ranges and sections; the source stays compressed on disk until the Act is published
  fs.mkdirSync(SRC, { recursive: true });
  fs.writeFileSync(path.join(SRC, s + '.txt.gz'), zlib.gzipSync(Buffer.from(text, 'utf8')));
  const data = zlib.gzipSync(Buffer.from(JSON.stringify({ toc: r.toc, sections: r.sections, buckets: r.buckets, lines: r.lines }), 'utf8'));
  db.prepare(`INSERT INTO actsplit_drafts (short, sha, status, checks, problems, n_toc, n_found, data, note, act_id, updated_at)
    VALUES (?,?,?,?,?,?,?,?,NULL,NULL,?)
    ON CONFLICT(short) DO UPDATE SET sha=excluded.sha, status=excluded.status, checks=excluded.checks, problems=excluded.problems,
    n_toc=excluded.n_toc, n_found=excluded.n_found, data=excluded.data, note=NULL, updated_at=excluded.updated_at`)
    .run(s, sha, r.status, JSON.stringify(r.checks), JSON.stringify((r.problems || []).slice(0, 40)), (r.toc || []).length, r.sections.length, data, new Date().toISOString());
  return r;
}
function markPublished(s, actId) { try { db.prepare("UPDATE actsplit_drafts SET status='published', act_id=?, updated_at=? WHERE short=?").run(actId, new Date().toISOString(), s); fs.unlinkSync(path.join(SRC, s + '.txt.gz')); } catch (e) { /* already gone */ } }

module.exports = (app) => {
  const SA = L.need('superadmin');
  const KEYF = '/data/relay.key';
  const relayKey = () => { try { return fs.readFileSync(KEYF, 'utf8').trim(); } catch (e) { return ''; } };
  const AUTH = (req, res, next) => {
    const k = String(req.headers['x-relay-key'] || ''), rk = relayKey();
    if (k && rk.length >= 20 && k.length === rk.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(rk))) return next();
    return SA(req, res, next);
  };
  const W = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.message || 'Act splitter error.' }); } };
  const bad = (m, s) => { const e = new Error(m); e.status = s || 400; throw e; };
  const short = (req) => { const s = String(req.params.short || ''); if (!OKSHORT.test(s)) bad('Short name not valid.'); return s; };
  const load = (s) => { const r = db.prepare('SELECT * FROM actsplit_drafts WHERE short=?').get(s); if (!r) bad('No draft for this Act.', 404); return r; };
  const unpack = (r) => JSON.parse(zlib.gunzipSync(r.data).toString('utf8'));

  app.put('/api/actsplit/source/:short', AUTH, W(async (req, res) => {
    const s = short(req);
    const text = typeof req.body === 'string' ? req.body : '';
    if (text.length < 500) bad('Text missing or too short.');
    const sha = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
    const given = String(req.headers['x-sha256'] || '').toLowerCase();
    if (given && given !== sha) bad('Checksum does not match the text received; send it again.', 422);
    const prev = db.prepare('SELECT status, sha FROM actsplit_drafts WHERE short=?').get(s);
    if (prev && prev.status === 'published') bad('This Act is already published; delete the draft before sending it again.', 409);
    const r = store(s, text, sha);
    res.json({ ok: true, short: s, status: r.status, toc: (r.toc || []).length, found: r.sections.length, checks: r.checks, problems: (r.problems || []).slice(0, 10) });
  }));

  app.get('/api/actsplit/list', AUTH, W(async (req, res) => {
    const rows = db.prepare('SELECT short, status, n_toc, n_found, act_id, updated_at FROM actsplit_drafts ORDER BY short').all();
    const by = {}; for (const r of rows) by[r.status] = (by[r.status] || 0) + 1;
    res.json({ total: rows.length, by_status: by, drafts: rows });
  }));

  app.get('/api/actsplit/draft/:short', AUTH, W(async (req, res) => {
    const s = short(req), r = load(s), d = unpack(r);
    if (req.query.num != null) {
      const sec = d.sections.find((x) => String(x.num) === String(req.query.num));
      if (!sec) bad('No such section in this draft.', 404);
      return res.json({ short: s, num: sec.num, heading: sec.heading, text: sec.text });
    }
    res.json({ short: s, status: r.status, checks: JSON.parse(r.checks || '{}'), problems: JSON.parse(r.problems || '[]'), note: r.note,
      toc: d.toc, sections: d.sections.map((x) => ({ num: x.num, heading: x.heading, chars: String(x.text || '').length, head: String(x.text || '').slice(0, 160) })) });
  }));

  app.post('/api/actsplit/review/:short', SA, W(async (req, res) => {
    const s = short(req), r = load(s);
    if (r.status === 'published') bad('Already published.', 409);
    const note = String((req.body || {}).note || '').slice(0, 500);
    db.prepare("UPDATE actsplit_drafts SET status='reviewed', note=?, updated_at=? WHERE short=?").run(note, new Date().toISOString(), s);
    audit(null, req.user.id, 'actsplit_review', 'actsplit', 0, s, L.ip(req));
    res.json({ ok: true, short: s, status: 'reviewed' });
  }));

  app.post('/api/actsplit/publish/:short', SA, W(async (req, res) => {
    const s = short(req), r = load(s), b = req.body || {};
    if (r.status !== 'draft-auto-pass' && r.status !== 'reviewed') bad('Only a draft that passed every check, or one a person has reviewed, can be published.', 409);
    const d = unpack(r);
    if (!d.sections.length) bad('Draft has no sections.');
    if (d.sections.some((x) => String(x.text || '').length > 200000)) bad('A section is over the feed limit of 200,000 characters; not trimmed, not published.');
    const body = { act_id: String(b.act_id || ''), node_id: String(b.node_id || 'act'), status: 'published', verified_through: String(b.verified_through || ''),
      expected_sections: d.sections.length, sections: d.sections.map((x) => ({ num: String(x.num), heading: String(x.heading || ''), part: '', text: String(x.text || ''), status: 'in_force', notes: [] })) };
    if (JSON.stringify(body).length > 2.8 * 1024 * 1024) bad('Draft is larger than the 3 MB request limit; it needs to be fed in parts, not published here.');
    const out = B.feed(body); // throws with a clear message if any rule of the library fails
    db.prepare("UPDATE actsplit_drafts SET status='published', act_id=?, updated_at=? WHERE short=?").run(body.act_id, new Date().toISOString(), s);
    try { fs.unlinkSync(path.join(SRC, s + '.txt.gz')); } catch (e) { /* already gone */ }
    audit(null, req.user.id, 'actsplit_publish', 'actsplit', 0, s + ' -> ' + body.act_id, L.ip(req));
    res.json({ ok: true, short: s, act_id: body.act_id, sections: out.sections });
  }));
};
module.exports.store = store;
module.exports.markPublished = markPublished;
