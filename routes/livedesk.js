'use strict';
// Live Desk (owner 16.12.2026): a read-only mirror of the three tables in the Google Sheet Vakpati_Claims_Register (NOW, RESOURCES, PIPELINES).
// The Sheet stays the truth that every worker reads; the master chat pushes a snapshot here so the Super Admin sees it on one screen.
//   POST /api/livedesk   header X-Relay-Key only (same key as the masterstatus feed). Body JSON:
//        { now:[..], resources:[..], pipelines:[..], source_time }   source_time = ISO time with offset; resources and pipelines may not be empty;
//        an older source_time than the stored one is refused (409), one more than 5 minutes ahead is refused (400); oversize is refused, never cut
//   GET  /api/livedesk   Super Admin only: { desk:{ now, resources, pipelines, source_time, received }, now }
// One small file in the data folder, overwritten on every push (no history here; history lives in the Sheet ARCHIVE tab).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const L = require('../lib');
const { DATA_DIR } = require('../db');

// only these columns are kept, per table (anything else in a row is dropped); Fable design check 16.12.2026
const COLS = {
  now: ['area', 'key', 'mode', 'worker', 'task', 'since', 'expires', 'status', 'claim_id'],
  resources: ['resource', 'kind', 'status', 'used_by', 'since', 'claim_id', 'free_for', 'note', 'last_checked'],
  pipelines: ['pipeline', 'step', 'working', 'last_proof', 'owner_of_work', 'claim_key', 'note', 'last_checked'],
};
const TABLES = Object.keys(COLS);
const MAX_ROWS = 40, MAX_CELL = 300, MAX_BYTES = 60000, AHEAD_MS = 5 * 60000;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const FILE = path.join(DATA_DIR, 'livedesk.json');

const cell = (v) => (v === null || v === undefined ? '' : String(typeof v === 'object' ? JSON.stringify(v) : v)).slice(0, MAX_CELL);
const readDesk = () => { try { const d = JSON.parse(fs.readFileSync(FILE, 'utf8')); return d && typeof d === 'object' && !Array.isArray(d) ? d : null; } catch (e) { return null; } };
const writeDesk = (d) => { const t = FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(d)); fs.renameSync(t, FILE); };

module.exports = function (app) {
  const SA = L.need('superadmin');
  const relayKey = () => { for (const f of [path.join(DATA_DIR, 'relay.key'), '/data/relay.key']) { try { const k = fs.readFileSync(f, 'utf8').trim(); if (k.length >= 20) return k; } catch (e) { /* try next */ } } return ''; };

  // writes: the relay key only (no browser session can push, so no cross-site request can write here)
  const KEYONLY = (req, res, next) => {
    const kb = Buffer.from(String(req.headers['x-relay-key'] || '')), rb = Buffer.from(relayKey());
    if (kb.length && rb.length && kb.length === rb.length && crypto.timingSafeEqual(kb, rb)) return next();
    return res.status(401).json({ error: 'The relay key is required.' });
  };
  app.post('/api/livedesk', KEYONLY, (req, res) => {
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
    if (!b) return res.status(400).json({ error: 'Send JSON.' });
    if (JSON.stringify(b).length > MAX_BYTES) return res.status(413).json({ error: 'The desk is too big (limit ' + MAX_BYTES + ' characters).' });
    const st = typeof b.source_time === 'string' && ISO.test(b.source_time) ? Date.parse(b.source_time) : NaN;
    if (!Number.isFinite(st)) return res.status(400).json({ error: 'source_time must be an ISO time with its offset, for example 2026-12-16T19:40:00+05:30.' });
    if (st > Date.now() + AHEAD_MS) return res.status(400).json({ error: 'source_time is in the future.' });
    const old = readDesk();
    if (old && old.source_time && Date.parse(old.source_time) > st) return res.status(409).json({ error: 'A newer desk is already stored; this one is older and was refused.' });
    const desk = { received: new Date().toISOString(), source_time: b.source_time };
    for (const t of TABLES) {
      const a = b[t];
      if (!Array.isArray(a)) return res.status(400).json({ error: t + ' must be a list of rows.' });
      if (a.length > MAX_ROWS) return res.status(400).json({ error: t + ' has more than ' + MAX_ROWS + ' rows.' });
      if (t !== 'now' && !a.length) return res.status(400).json({ error: t + ' is empty; a failed Sheet read must not blank the desk.' });
      const rows = [];
      for (const r of a) {
        if (!r || typeof r !== 'object' || Array.isArray(r)) return res.status(400).json({ error: 'Every row in ' + t + ' must be an object.' });
        const o = {}; for (const k of COLS[t]) o[k] = cell(r[k]);
        rows.push(o);
      }
      desk[t] = rows;
    }
    try { writeDesk(desk); } catch (e) { return res.status(500).json({ error: 'Could not save the desk.' }); }
    res.json({ ok: true, received: desk.received, rows: TABLES.reduce((n, t) => n + desk[t].length, 0) });
  });

  app.get('/api/livedesk', SA, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ desk: readDesk(), now: new Date().toISOString() });
  });
};
