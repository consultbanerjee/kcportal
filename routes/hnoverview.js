'use strict';
// Status without a sign-in (owner order 20.12.2026 "design"): the master chat reads the whole picture and posts the daily report from the worker page,
// using the same worker token as /api/hnlocal (header X-HN-Token, never in the URL), so nobody has to sign in to Chrome or open Super Admin.
//   GET  /api/hnoverview          headnote, cleaning, fetch desk and Add Acts counts, worker last seen, board and last report
//   POST /api/hnoverview/daily    JSON { text }  saves the daily status report (same list as /api/masterstatus) and renews the Master Board
// CORS answers only the Ollama page origin (127.0.0.1:11434 / localhost:11434), like /api/hnlocal.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const AI = require('../aicore');
const HN = require('../lib/headnote');
const { db } = require('../lib');
const { DATA_DIR } = require('../db');

const ORIGINS = ['http://127.0.0.1:11434', 'http://localhost:11434'];
const BOARD = path.join(DATA_DIR, 'masterboard.json');
const REPORTS = path.join(DATA_DIR, 'masterstatus.json');
const KEEP = 48, EXT = 72 * 3600000;

const token = () => AI.getS(0, 'hnlocal_token', '');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y); };
const readJ = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return dflt; } };
const writeJ = (f, d) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(d)); fs.renameSync(t, f); };
const one = (sql) => { try { return db.prepare(sql).get().n || 0; } catch (e) { return 0; } };
const rows = (sql) => { try { return db.prepare(sql).all(); } catch (e) { return []; } };

function overview() {
  const nowMs = Date.now();
  const seen = Number(AI.getS(0, 'hnlocal_seen', '0')) || 0;
  const hn = {}; for (const r of HN.counts()) hn[r.status] = r.n;
  const tq = {}; for (const r of rows('SELECT status, count(*) n FROM textfix_queue GROUP BY status')) tq[r.status] = r.n;
  const tcourt = {}; for (const r of rows("SELECT court, status, count(*) n FROM textfix_queue WHERE status IN ('queued','done') GROUP BY court, status")) (tcourt[r.court] = tcourt[r.court] || {})[r.status] = r.n;
  let fd = {}; try { fd = require('../lib/fetchdesk').counts(); } catch (e) { fd = {}; }
  const acts = {}; for (const r of rows('SELECT status, count(*) n FROM actupload_jobs GROUP BY status')) acts[r.status] = r.n;
  const b = readJ(BOARD, null);
  const reps = readJ(REPORTS, []);
  const last = Array.isArray(reps) && reps[0] ? { time: reps[0].time, text: String(reps[0].text || '').slice(0, 600) } : null;
  return {
    now: new Date(nowMs).toISOString(),
    headnotes: { counts: hn, worker_last_seen_s: seen ? Math.round((nowMs - seen) / 1000) : null, worker_running: !!(seen && nowMs - seen < 600000) },
    cleaning: {
      counts: tq, by_court: tcourt,
      done_today: one("SELECT count(*) n FROM textfix_queue WHERE status='done' AND done_at >= datetime('now','start of day')"),
      done_last_hour: one("SELECT count(*) n FROM textfix_queue WHERE status='done' AND done_at >= datetime('now','-1 hour')"),
      last_done: (rows("SELECT max(done_at) t FROM textfix_queue WHERE status='done'")[0] || {}).t || '',
      worker_running: one("SELECT count(*) n FROM textfix_queue WHERE status='leased' AND leased_at >= datetime('now','-10 minutes')") > 0
    },
    fetch_desk: fd,
    add_acts: acts,
    board: b ? { seq: b.seq, pushed_by: b.pushed_by, snapshot_ts: b.snapshot_ts, real_ts: b.real_ts || b.snapshot_ts } : null,
    last_report: last
  };
}

// renew the Master Board as a real push: new real_ts, one more seq, OPEN claims running out within a day get 72 more hours
function renewBoard() {
  const b = readJ(BOARD, null);
  if (!b || !b.sections || !Number.isInteger(b.seq)) return false;
  const nowMs = Date.now();
  const sections = Object.assign({}, b.sections);
  if (Array.isArray(sections.now)) sections.now = sections.now.map((r) => { const ex = Date.parse(r.expires); return r.status === 'OPEN' && Number.isFinite(ex) && ex < nowMs + 24 * 3600000 ? Object.assign({}, r, { expires: new Date(nowMs + EXT).toISOString() }) : r; });
  const ts = new Date(nowMs - 1000).toISOString();
  writeJ(BOARD, Object.assign({}, b, { seq: b.seq + 1, pushed_by: 'MASTER chat (worker token)', snapshot_ts: ts, real_ts: ts, received: new Date(nowMs).toISOString(), sections }));
  return true;
}

module.exports = function (app) {
  const cors = (req, res) => {
    if (ORIGINS.includes(req.headers.origin)) res.set({ 'Access-Control-Allow-Origin': req.headers.origin, 'Vary': 'Origin' });
    res.set({ 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-HN-Token', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Access-Control-Max-Age': '600' });
  };
  const auth = (req, res) => { cors(req, res); if (!same(req.get('x-hn-token') || '', token())) { res.status(403).json({ error: 'Token not valid.' }); return false; } return true; };
  app.use('/api/hnoverview', express.json({ limit: '64kb' }));
  for (const p of ['/api/hnoverview', '/api/hnoverview/daily']) app.options(p, (req, res) => { cors(req, res); res.status(204).end(); });

  app.get('/api/hnoverview', (req, res) => {
    if (!auth(req, res)) return;
    res.set('Cache-Control', 'no-store');
    try { res.json(overview()); } catch (e) { res.status(500).json({ error: 'Could not read the counts.' }); }
  });

  app.post('/api/hnoverview/daily', (req, res) => {
    if (!auth(req, res)) return;
    const text = String(req.body && req.body.text != null ? req.body.text : '').slice(0, 12000).trim();
    if (!text) return res.status(400).json({ error: 'The report text is empty.' });
    try {
      const all = [{ time: new Date().toISOString(), text }].concat(Array.isArray(readJ(REPORTS, [])) ? readJ(REPORTS, []) : []).slice(0, KEEP);
      writeJ(REPORTS, all);
      res.json({ ok: true, board_renewed: renewBoard(), kept: all.length });
    } catch (e) { res.status(500).json({ error: 'Could not save the report.' }); }
  });
};
module.exports._overview = overview;
module.exports._renewBoard = renewBoard;
