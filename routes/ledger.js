'use strict';
// DOCUMENT LEDGER (owner design 23.12.2026, Phase 0): one row per judgment, Act or petition, saying how far it has got.
// The Mac programs post to it with a token; the Super Admin reads the counts, the heartbeats and the "needs owner" list.
// It holds NO text and NO publisher or source names: only ids, hashes, stages, tiers and short flags. The text stays in Drive.
//   POST /api/ledger/feed              header X-Ledger-Token. body {records:[...], needs:[...], heartbeat:{worker,info}} (max 500 records)
//   GET  /api/ledger/summary           Super Admin: documents by court and stage, tiers, quarantine, open needs
//   GET  /api/ledger/health            Super Admin: last heartbeat of each program, stale after 30 minutes
//   GET  /api/ledger/doc/:id           Super Admin: one row and its stage history
//   GET  /api/ledger/needs             Super Admin: the needs-owner list (open first)
//   POST /api/ledger/needs/:id/resolve Super Admin: mark one item done
//   POST /api/ledger/release           Super Admin {doc_id, stage}: take a document out of QUARANTINE
//   GET  /api/ledger/token             Super Admin: the feed token
// Stages move forward only (or to QUARANTINE). Tier A needs a text hash. A document in QUARANTINE can only be released by the Super Admin.
const crypto = require('crypto');
const AI = require('../aicore');
const L = require('../lib');
const { db } = L;

const STAGES = ['FETCHED', 'TEXT', 'VERIFIED', 'CLEAN', 'NUMBERED', 'HEADNOTE', 'INDEXED', 'LIVE'];
const ALL_STAGES = STAGES.concat(['QUARANTINE']);
const TIERS = ['', 'A', 'B', 'C', 'D', 'X'];
const NEED_KINDS = ['captcha', 'login', 'forbidden', 'unresolved_line', 'rate_limit', 'other'];
const STALE_MIN = 90;   // the master loop reports hourly; a program is quiet only after 90 minutes

db.exec(`CREATE TABLE IF NOT EXISTS doc_ledger(
  doc_id TEXT PRIMARY KEY, court TEXT NOT NULL, source_code TEXT NOT NULL DEFAULT '', source_sha256 TEXT NOT NULL DEFAULT '', stored_sha256 TEXT NOT NULL DEFAULT '',
  text_sha256 TEXT NOT NULL DEFAULT '', stage TEXT NOT NULL, tier TEXT NOT NULL DEFAULT '', flags TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '', prev_stage TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE INDEX IF NOT EXISTS doc_ledger_cs ON doc_ledger(court, stage);
  CREATE INDEX IF NOT EXISTS doc_ledger_src ON doc_ledger(source_sha256);
  CREATE TABLE IF NOT EXISTS doc_ledger_events(id INTEGER PRIMARY KEY AUTOINCREMENT, doc_id TEXT NOT NULL, stage TEXT NOT NULL, tier TEXT NOT NULL DEFAULT '', at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, detail TEXT NOT NULL DEFAULT '');
  CREATE INDEX IF NOT EXISTS doc_ledger_ev ON doc_ledger_events(doc_id, id);
  CREATE TABLE IF NOT EXISTS ledger_heartbeat(worker TEXT PRIMARY KEY, at TEXT NOT NULL, info TEXT NOT NULL DEFAULT '');
  CREATE TABLE IF NOT EXISTS ledger_needs(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, ref TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, resolved_at TEXT);
  CREATE INDEX IF NOT EXISTS ledger_needs_open ON ledger_needs(resolved_at, kind);`);

const nowSql = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const text = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const token = () => { let t = AI.getS(0, 'ledger_token', ''); if (!t) { t = crypto.randomBytes(18).toString('hex'); AI.setS(0, 'ledger_token', t); } return t; };
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const tokOk = (req) => { const t = token(); return t.length >= 16 && same(req.headers['x-ledger-token'] || '', t); };
const rank = (s) => STAGES.indexOf(s);

// 79q (owner 23.12.2026): a record flagged verify_fail or verify_fail:<check> is filed in the held-for-review list. It is only flagged:
// the document keeps moving through its stages and its text stays visible to readers until the owner confirms it.
function heldIfFailed(r) {
  if (!r || !Array.isArray(r.flags)) return;
  const row = db.prepare('SELECT doc_id, court, flags, note FROM doc_ledger WHERE doc_id=?').get(text(r.doc_id, 80));
  const failed = row ? row.flags.split(',').filter((f) => /^verify_fail(:|$)/.test(f)) : [];
  if (failed.length) require('./judgreview').hold({ doc_id: row.doc_id, court: row.court, ref: r.ref, title: r.title, checks: failed, note: row.note });
}

// one record -> { ok:true } or { error }. Runs inside a transaction.
function upsert(r) {
  const tooLong = (v, n) => String(v == null ? '' : v).trim().length > n;
  if (tooLong(r.doc_id, 80) || tooLong(r.court, 12) || tooLong(r.source_code, 24) || tooLong(r.stage, 20) || tooLong(r.tier, 1)) return { error: 'doc_id, court, source_code, stage or tier is longer than allowed' };
  const doc_id = text(r.doc_id, 80);
  if (!/^[A-Za-z0-9._-]{4,80}$/.test(doc_id)) return { error: 'doc_id must be 4 to 80 letters, digits, dot, underscore or dash' };
  const court = text(r.court, 12);
  if (!/^[A-Za-z0-9]{2,12}$/.test(court)) return { error: 'court code not valid' };
  const source_code = text(r.source_code, 24);
  if (source_code && !/^[A-Z0-9_]{2,24}$/.test(source_code)) return { error: 'source_code must be an official host code (capital letters, digits, underscore), never a name or a link' };
  const hx = (v) => { const h = String(v == null ? '' : v).trim().toLowerCase(); return h === '' || /^[0-9a-f]{64}$/.test(h) ? h : null; };
  const source_sha256 = hx(r.source_sha256), stored_sha256 = hx(r.stored_sha256), text_sha256 = hx(r.text_sha256);
  if (source_sha256 === null || stored_sha256 === null || text_sha256 === null) return { error: 'a hash is not 64 hex characters' };
  const stage = text(r.stage, 20);
  if (!ALL_STAGES.includes(stage)) return { error: 'stage not valid' };
  const tier = text(r.tier, 1).toUpperCase();
  if (!TIERS.includes(tier)) return { error: 'tier not valid' };
  const old = db.prepare('SELECT * FROM doc_ledger WHERE doc_id=?').get(doc_id);
  let flags = Array.isArray(r.flags) ? r.flags : (old ? old.flags.split(',').filter(Boolean) : []);
  flags = [...new Set(flags.map((f) => text(f, 40).toLowerCase()).filter((f) => /^[a-z0-9_:-]{1,40}$/.test(f)))].slice(0, 12);
  const note = r.note === undefined && old ? old.note : text(r.note, 200);
  if (/https?:|www\./i.test(note)) return { error: 'the note must not hold a link or a source name' };
  const attempts = r.attempts === undefined && old ? old.attempts : Math.max(0, Math.min(99, parseInt(r.attempts, 10) || 0));
  if (tier === 'A' && !(text_sha256 || (old && old.text_sha256))) return { error: 'tier A needs a text hash' };
  if (tier === 'A' && (stage === 'QUARANTINE' || rank(stage) < rank('VERIFIED'))) return { error: 'tier A can only be set from VERIFIED onward, never in QUARANTINE' };
  if (old && old.stage === 'QUARANTINE' && tier && tier !== old.tier) return { error: 'the tier cannot change while in QUARANTINE' };
  if (!old) {
    db.prepare('INSERT INTO doc_ledger(doc_id,court,source_code,source_sha256,stored_sha256,text_sha256,stage,tier,flags,attempts,note) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(doc_id, court, source_code, source_sha256, stored_sha256, text_sha256, stage, tier, flags.join(','), attempts, note);
    db.prepare('INSERT INTO doc_ledger_events(doc_id,stage,tier,detail) VALUES (?,?,?,?)').run(doc_id, stage, tier, 'created');
    return { ok: true, created: true };
  }
  if (old.stage === 'QUARANTINE' && stage !== 'QUARANTINE') return { error: 'document is in QUARANTINE; only the Super Admin can release it' };
  if (stage !== 'QUARANTINE' && rank(stage) < rank(old.stage)) return { error: 'stage cannot go back from ' + old.stage + ' to ' + stage };
  // the hashes of the file as fetched never change; the others may be filled in later but not replaced by a different value once set
  if (old.source_sha256 && source_sha256 && old.source_sha256 !== source_sha256) return { error: 'source_sha256 differs from the stored one' };
  if (old.stored_sha256 && stored_sha256 && old.stored_sha256 !== stored_sha256) return { error: 'stored_sha256 differs from the stored one' };
  if (old.text_sha256 && text_sha256 && old.text_sha256 !== text_sha256 && (rank(old.stage) >= rank('VERIFIED') || old.stage === 'QUARANTINE')) return { error: 'text_sha256 changed after verification' };
  const keep = (a, b) => b || a;
  const prev = stage === 'QUARANTINE' && old.stage !== 'QUARANTINE' ? old.stage : old.prev_stage;
  db.prepare('UPDATE doc_ledger SET source_code=?,source_sha256=?,stored_sha256=?,text_sha256=?,stage=?,tier=?,flags=?,attempts=?,note=?,prev_stage=?,updated_at=? WHERE doc_id=?')
    .run(keep(old.source_code, source_code), keep(old.source_sha256, source_sha256), keep(old.stored_sha256, stored_sha256), keep(old.text_sha256, text_sha256), stage, tier || old.tier, flags.join(','), attempts, note, prev, nowSql(), doc_id);
  if ((stage !== old.stage || (tier && tier !== old.tier)) && db.prepare('SELECT count(*) n FROM doc_ledger_events WHERE doc_id=?').get(doc_id).n < 40) db.prepare('INSERT INTO doc_ledger_events(doc_id,stage,tier,detail) VALUES (?,?,?,?)').run(doc_id, stage, tier || old.tier, note.slice(0, 120));
  return { ok: true, created: false };
}

module.exports = function (app) {
  const SA = L.need('superadmin');

  app.post('/api/ledger/feed', (req, res) => {
    if (!tokOk(req)) return res.status(403).json({ error: 'Token not valid.' });
    const b = req.body || {};
    const recs = Array.isArray(b.records) ? b.records : [];
    if (recs.length > 500) return res.status(413).json({ error: 'At most 500 records in one post.' });
    const rejected = []; let accepted = 0, created = 0;
    const run = db.transaction(() => {
      recs.forEach((r, i) => { const x = upsert(r || {}); if (x.error) rejected.push({ i, doc_id: text(r && r.doc_id, 80), reason: x.error }); else { accepted++; if (x.created) created++; heldIfFailed(r); } });
      for (const n of (Array.isArray(b.needs) ? b.needs.slice(0, 50) : [])) {
        const kind = NEED_KINDS.includes(n && n.kind) ? n.kind : 'other', ref = text(n && n.ref, 120), detail = text(n && n.detail, 300);
        if (!/^[A-Za-z0-9._:-]{2,120}$/.test(ref) || /https?:|www\./i.test(detail)) continue;
        if (!db.prepare('SELECT id FROM ledger_needs WHERE kind=? AND ref=? AND resolved_at IS NULL').get(kind, ref)) db.prepare('INSERT INTO ledger_needs(kind,ref,detail) VALUES (?,?,?)').run(kind, ref, detail);
      }
      const h = b.heartbeat;
      const wname = h && typeof h.worker === 'string' ? h.worker : '';
      if (/^[a-z0-9_-]{2,30}$/.test(wname)) {
        const num = {}; if (h.info && typeof h.info === 'object') for (const [k, v] of Object.entries(h.info).slice(0, 12)) if (/^[a-z0-9_]{1,24}$/.test(k) && typeof v === 'number' && isFinite(v)) num[k] = v;
        db.prepare('INSERT INTO ledger_heartbeat(worker,at,info) VALUES (?,?,?) ON CONFLICT(worker) DO UPDATE SET at=excluded.at, info=excluded.info').run(wname, nowSql(), JSON.stringify(num));
      }
    });
    run();
    res.json({ ok: true, accepted, created, rejected });
  });

  app.get('/api/ledger/token', SA, (req, res) => res.json({ token: token() }));

  app.get('/api/ledger/summary', SA, (req, res) => {
    const rows = db.prepare('SELECT court, stage, count(*) n FROM doc_ledger GROUP BY court, stage ORDER BY court').all();
    const by = {};
    for (const r of rows) { (by[r.court] = by[r.court] || { court: r.court, total: 0, stages: {} }); by[r.court].stages[r.stage] = r.n; by[r.court].total += r.n; }
    const tiers = Object.fromEntries(db.prepare("SELECT tier, count(*) n FROM doc_ledger WHERE tier<>'' GROUP BY tier").all().map((r) => [r.tier, r.n]));
    const needs = db.prepare('SELECT count(*) n FROM ledger_needs WHERE resolved_at IS NULL').get().n;
    const total = db.prepare('SELECT count(*) n FROM doc_ledger').get().n;
    res.json({ total, courts: Object.values(by), tiers, quarantine: db.prepare("SELECT count(*) n FROM doc_ledger WHERE stage='QUARANTINE'").get().n, needs_open: needs, stages: ALL_STAGES });
  });

  app.get('/api/ledger/health', SA, (req, res) => {
    const now = Date.now();
    const workers = db.prepare('SELECT worker, at, info FROM ledger_heartbeat ORDER BY worker').all().map((w) => {
      const mins = Math.round((now - Date.parse(w.at.replace(' ', 'T') + 'Z')) / 60000);
      let info = {}; try { info = JSON.parse(w.info || '{}'); } catch (e) {}
      return { worker: w.worker, at: w.at, minutes_ago: mins, stale: mins > STALE_MIN, info };
    });
    res.json({ stale_after_minutes: STALE_MIN, workers, any_stale: workers.some((w) => w.stale), none_reporting: workers.length === 0 });
  });

  app.get('/api/ledger/doc/:id', SA, (req, res) => {
    const d = db.prepare('SELECT * FROM doc_ledger WHERE doc_id=?').get(String(req.params.id));
    if (!d) return res.status(404).json({ error: 'Not found' });
    res.json({ doc: d, events: db.prepare('SELECT stage, tier, at, detail FROM doc_ledger_events WHERE doc_id=? ORDER BY id').all(d.doc_id) });
  });

  app.get('/api/ledger/needs', SA, (req, res) => {
    res.json({ needs: db.prepare('SELECT * FROM ledger_needs ORDER BY (resolved_at IS NOT NULL), id DESC LIMIT 200').all() });
  });
  app.post('/api/ledger/needs/:id/resolve', SA, (req, res) => {
    const id = L.int(req.params.id);
    const r = db.prepare('UPDATE ledger_needs SET resolved_at=? WHERE id=? AND resolved_at IS NULL').run(nowSql(), id);
    res.json({ ok: r.changes === 1 });
  });

  app.get('/api/ledger/quarantine', SA, (req, res) => {
    res.json({ docs: db.prepare("SELECT doc_id, court, prev_stage, updated_at, (SELECT detail FROM doc_ledger_events e WHERE e.doc_id=doc_ledger.doc_id ORDER BY id DESC LIMIT 1) note FROM doc_ledger WHERE stage='QUARANTINE' ORDER BY updated_at DESC LIMIT 200").all() });
  });
  app.post('/api/ledger/worker/forget', SA, (req, res) => {   // a retired or renamed program should stop showing as quiet
    const w = text(req.body && req.body.worker, 60);
    res.json({ ok: db.prepare('DELETE FROM ledger_heartbeat WHERE worker=?').run(w).changes === 1 });
  });
  app.post('/api/ledger/release', SA, (req, res) => {
    const doc_id = text(req.body && req.body.doc_id, 80), stage = text(req.body && req.body.stage, 20);
    const d = db.prepare('SELECT * FROM doc_ledger WHERE doc_id=?').get(doc_id);
    if (!d) return res.status(404).json({ error: 'Not found' });
    if (d.stage !== 'QUARANTINE') return res.status(400).json({ error: 'Not in QUARANTINE' });
    if (!STAGES.includes(stage)) return res.status(400).json({ error: 'Give the stage to return to' });
    if (rank(stage) > rank(d.prev_stage || 'FETCHED')) return res.status(400).json({ error: 'It can only go back to ' + (d.prev_stage || 'FETCHED') + ' or an earlier stage' });
    const tierKeep = d.tier === 'A' && rank(stage) < rank('VERIFIED') ? '' : d.tier;
    db.prepare('UPDATE doc_ledger SET stage=?, tier=?, updated_at=? WHERE doc_id=?').run(stage, tierKeep, nowSql(), doc_id);
    db.prepare('INSERT INTO doc_ledger_events(doc_id,stage,tier,detail) VALUES (?,?,?,?)').run(doc_id, stage, tierKeep, 'released by Super Admin');
    res.json({ ok: true });
  });
};
