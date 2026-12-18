'use strict';
// Master Board (owner 16.12.2026, release 76g): one page that shows every work, and watches for collisions, duplicates and silent stops.
// The Google Sheet Vakpati_Claims_Register stays the truth for claims. The master chat pushes a snapshot here; the server works out the alerts.
//   POST /api/masterboard      relay key or Super Admin session. Body JSON: { seq, pushed_by, snapshot_ts, <sections> }
//        seq = whole number, higher than the stored one (else 409); snapshot_ts = ISO time with offset, not more than 5 minutes ahead (else 400).
//        Sections are optional: a section that is missing means "unchanged". A section that is sent replaces the stored one. Bad data is refused (400), the old snapshot stays.
//        sections: now, resources, pipelines, downloads, automation, engines, schedules, inque, needs (lists of rows) and deploy (one object).
//        The answer carries the current alerts, so the master chat sees a collision at once.
//   GET  /api/masterboard      Super Admin only: { board, alerts, history, now }. Time based alerts are worked out here on the server clock.
//   POST /api/masterboard/ack  Super Admin session only: { id, note } marks an alert as seen (it clears only when the condition is gone).
// Alerts: DUP_KEY, CONFLICT, EXPIRED, SCHED_DUP, WORKER_DOWN, DUP_WORK, STALE_PUSH. History of the last 50 alert events is kept in a small file.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const L = require('../lib');
const { DATA_DIR } = require('../db');

const COLS = {
  now: ['area', 'key', 'mode', 'worker', 'task', 'since', 'expires', 'status', 'claim_id'],
  resources: ['resource', 'kind', 'status', 'used_by', 'since', 'claim_id', 'free_for', 'note', 'last_checked'],
  pipelines: ['pipeline', 'step', 'working', 'last_proof', 'owner_of_work', 'claim_key', 'note', 'last_checked'],
  downloads: ['kind', 'source', 'status', 'current', 'band1', 'band2', 'band3', 'expected', 'done', 'last_run', 'note'],
  automation: ['name', 'status', 'detail', 'count', 'last_run', 'owner', 'note'],
  engines: ['name', 'kind', 'status', 'job', 'output', 'rate', 'last_run', 'note'],
  schedules: ['id', 'name', 'schedule', 'status', 'interval_min', 'last_run', 'next_run', 'result', 'owner'],
  inque: ['task', 'assigned', 'quantity', 'status', 'owner'],
  needs: ['text', 'link', 'since'],
};
const SECTIONS = Object.keys(COLS);
const MAY_BE_EMPTY = ['now', 'inque', 'needs'];
const DEPLOY = ['last', 'present', 'state', 'queued'];
const MAX_ROWS = 60, MAX_CELL = 300, MAX_BYTES = 60000, AHEAD_MS = 5 * 60000, GRACE = 10 * 60000, STALE_MS = 45 * 60000, MAX_HIST = 50;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const FILE = path.join(DATA_DIR, 'masterboard.json');
const AFILE = path.join(DATA_DIR, 'masterboard-alerts.json');

const cell = (v) => (v === null || v === undefined ? '' : String(typeof v === 'object' ? JSON.stringify(v) : v)).slice(0, MAX_CELL);
const readJ = (f) => { try { const d = JSON.parse(fs.readFileSync(f, 'utf8')); return d && typeof d === 'object' && !Array.isArray(d) ? d : null; } catch (e) { return null; } };
const writeJ = (f, d) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(d)); fs.renameSync(t, f); };
const isoMs = (v) => (typeof v === 'string' && ISO.test(v) ? Date.parse(v) : NaN);
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 10);

// every alert is worked out from the stored snapshot and the server clock; only OPEN, unexpired claims count (10 minutes of grace)
function evaluate(b, nowMs) {
  const out = [];
  if (!b || !b.sections) return out;
  const S = b.sections;
  const add = (type, key, parties, text) => out.push({ id: hash(type + '|' + key + '|' + parties.slice().sort().join(',')), type, key, text });
  const st = Date.parse(b.snapshot_ts);
  if (Number.isFinite(st) && nowMs - st > STALE_MS) add('STALE_PUSH', 'snapshot', [], 'The master chat has not pushed a snapshot for ' + Math.round((nowMs - st) / 60000) + ' minutes. Everything on the board may be out of date.');
  const claims = S.now || [], liveClaims = [];
  for (const r of claims) {
    if (r.status !== 'OPEN') continue;
    const ex = isoMs(r.expires);
    if (Number.isFinite(ex) && ex < nowMs - GRACE) { add('EXPIRED', r.key, [r.claim_id, r.worker], 'Claim ' + r.claim_id + ' on ' + r.key + ' by ' + r.worker + ' ran out ' + Math.round((nowMs - ex) / 60000) + ' minutes ago and is still open. Renew it or close it.'); continue; }
    liveClaims.push(r);
  }
  const byKey = {};
  for (const r of liveClaims) (byKey[r.key] = byKey[r.key] || []).push(r);
  for (const k of Object.keys(byKey)) {
    const g = byKey[k]; if (g.length < 2) continue;
    const workers = Array.from(new Set(g.map((r) => r.worker))), anyX = g.some((r) => r.mode === 'X');
    const ids = g.map((r) => r.claim_id + '/' + r.worker);
    if (workers.length > 1 && anyX) add('CONFLICT', k, ids, 'Collision on ' + k + ': ' + g.map((r) => r.worker + ' (' + r.claim_id + ')').join(' and ') + ' both hold it and one is exclusive. The earlier claim wins; the later one must stop.');
    else if (!(g.every((r) => r.mode === 'R'))) add('DUP_KEY', k, ids, 'Duplicate claim on ' + k + ': ' + g.length + ' open rows (' + ids.join(', ') + '). Keep one.');
  }
  const sch = (S.schedules || []).filter((r) => !/^(paused|disabled|deleted|done)$/i.test(r.status));
  const byName = {};
  for (const r of sch) (byName[norm(r.name)] = byName[norm(r.name)] || []).push(r);
  for (const k of Object.keys(byName)) if (k && byName[k].length > 1) add('SCHED_DUP', k, byName[k].map((r) => r.id || r.name), 'Scheduled task "' + byName[k][0].name + '" appears ' + byName[k].length + ' times. Two copies would run the same job twice.');
  for (const r of S.schedules || []) {
    if (!/^(running|ok)$/i.test(r.status)) continue;
    const lr = isoMs(r.last_run), iv = Number(r.interval_min);
    if (Number.isFinite(lr) && iv > 0 && nowMs - lr > 2 * iv * 60000 + GRACE) add('WORKER_DOWN', 'sched:' + norm(r.name), [r.id || r.name], 'Scheduled task "' + r.name + '" has not run for ' + Math.round((nowMs - lr) / 60000) + ' minutes (it should run every ' + iv + ').');
  }
  for (const r of S.engines || []) {
    if (!/^running$/i.test(r.status)) continue;
    const lr = isoMs(r.last_run);
    if (Number.isFinite(lr) && nowMs - lr > 30 * 60000 + GRACE) add('WORKER_DOWN', 'engine:' + norm(r.name), [r.name], 'Engine "' + r.name + '" shows running but has produced nothing for ' + Math.round((nowMs - lr) / 60000) + ' minutes.');
  }
  const byWork = {};
  for (const r of S.downloads || []) if (/^running$/i.test(r.status) && r.current) (byWork[norm(r.source) + '|' + norm(r.current)] = byWork[norm(r.source) + '|' + norm(r.current)] || []).push(r);
  for (const k of Object.keys(byWork)) if (byWork[k].length > 1) add('DUP_WORK', k, [k], 'The same download is running twice: ' + byWork[k][0].source + ' ' + byWork[k][0].current + '. One copy must stop.');
  return out;
}

module.exports = function (app) {
  const SA = L.need('superadmin');
  const relayKey = () => { for (const f of [path.join(DATA_DIR, 'relay.key'), '/data/relay.key']) { try { const k = fs.readFileSync(f, 'utf8').trim(); if (k.length >= 20) return k; } catch (e) { /* try next */ } } return ''; };
  const FEEDAUTH = (req, res, next) => {
    const kb = Buffer.from(String(req.headers['x-relay-key'] || '')), rb = Buffer.from(relayKey());
    if (kb.length && rb.length && kb.length === rb.length && crypto.timingSafeEqual(kb, rb)) return next();
    return SA(req, res, next);
  };

  // keeps the list of open alerts and a short history; an alert is cleared only when a newer view no longer shows the condition
  const track = (alerts, nowMs) => {
    const st = readJ(AFILE) || { open: {}, history: [] };
    st.open = st.open || {}; st.history = Array.isArray(st.history) ? st.history : [];
    let changed = false;
    const log = (ev, a) => { st.history.unshift({ t: new Date(nowMs).toISOString(), event: ev, type: a.type, key: a.key, text: a.text }); st.history = st.history.slice(0, MAX_HIST); changed = true; };
    const ids = new Set(alerts.map((a) => a.id));
    for (const a of alerts) {
      if (!st.open[a.id]) { st.open[a.id] = { id: a.id, type: a.type, key: a.key, text: a.text, first: new Date(nowMs).toISOString(), acked: null }; log('opened', a); }
      else st.open[a.id].text = a.text;
    }
    for (const id of Object.keys(st.open)) if (!ids.has(id)) { log('cleared', st.open[id]); delete st.open[id]; }
    if (changed) { try { writeJ(AFILE, st); } catch (e) { /* the alert list is still returned */ } }
    return st;
  };
  const view = (nowMs) => {
    const b = readJ(FILE), alerts = evaluate(b, nowMs);
    const st = b ? track(alerts, nowMs) : { open: {}, history: [] };
    return { board: b, alerts: alerts.map((a) => ({ ...a, first: (st.open[a.id] || {}).first, acked: (st.open[a.id] || {}).acked || null })), history: st.history.slice(0, 20) };
  };

  app.post('/api/masterboard', FEEDAUTH, (req, res) => {
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
    if (!b) return res.status(400).json({ error: 'Send JSON.' });
    if (JSON.stringify(b).length > MAX_BYTES) return res.status(413).json({ error: 'The snapshot is too big (limit ' + MAX_BYTES + ' characters).' });
    if (!Number.isInteger(b.seq) || b.seq < 1) return res.status(400).json({ error: 'seq must be a whole number of 1 or more.' });
    const ts = isoMs(b.snapshot_ts);
    if (!Number.isFinite(ts)) return res.status(400).json({ error: 'snapshot_ts must be an ISO time with its offset, for example 2026-12-16T21:00:00+05:30.' });
    if (ts > Date.now() + AHEAD_MS) return res.status(400).json({ error: 'snapshot_ts is in the future.' });
    const old = readJ(FILE);
    if (old && Number.isInteger(old.seq) && b.seq <= old.seq) return res.status(409).json({ error: 'seq ' + b.seq + ' is not newer than the stored ' + old.seq + '; the push was refused.' });
    const sections = Object.assign({}, old && old.sections), stamps = Object.assign({}, old && old.section_ts);
    let sent = 0;
    for (const t of SECTIONS) {
      if (b[t] === undefined) continue;
      const a = b[t];
      if (!Array.isArray(a)) return res.status(400).json({ error: t + ' must be a list of rows.' });
      if (a.length > MAX_ROWS) return res.status(400).json({ error: t + ' has more than ' + MAX_ROWS + ' rows.' });
      if (!a.length && !MAY_BE_EMPTY.includes(t)) return res.status(400).json({ error: t + ' is empty; a failed read must not blank the board.' });
      const rows = [];
      for (const r of a) {
        if (!r || typeof r !== 'object' || Array.isArray(r)) return res.status(400).json({ error: 'Every row in ' + t + ' must be an object.' });
        const o = {}; for (const k of COLS[t]) o[k] = cell(r[k]);
        rows.push(o);
      }
      sections[t] = rows; stamps[t] = b.snapshot_ts; sent++;
    }
    if (b.deploy !== undefined) {
      if (!b.deploy || typeof b.deploy !== 'object' || Array.isArray(b.deploy)) return res.status(400).json({ error: 'deploy must be one object.' });
      const d = {}; for (const k of DEPLOY) d[k] = cell(b.deploy[k]);
      d.parts = (Array.isArray(b.deploy.parts) ? b.deploy.parts : []).slice(0, 12).map(cell);
      sections.deploy = d; stamps.deploy = b.snapshot_ts; sent++;
    }
    if (!sent) return res.status(400).json({ error: 'Send at least one section.' });
    const board = { seq: b.seq, pushed_by: cell(b.pushed_by) || 'master chat', snapshot_ts: b.snapshot_ts, real_ts: b.snapshot_ts, received: new Date().toISOString(), sections, section_ts: stamps };
    try { writeJ(FILE, board); } catch (e) { return res.status(500).json({ error: 'Could not save the board.' }); }
    const v = view(Date.now());
    res.json({ ok: true, seq: board.seq, received: board.received, alerts: v.alerts });
  });

  app.get('/api/masterboard', SA, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const nowMs = Date.now(), v = view(nowMs);
    res.json({ board: v.board, alerts: v.alerts, history: v.history, now: new Date(nowMs).toISOString() });
  });

  app.post('/api/masterboard/ack', SA, (req, res) => {
    const id = String((req.body && req.body.id) || ''), st = readJ(AFILE);
    if (!st || !st.open || !st.open[id]) return res.status(404).json({ error: 'That alert is not open any more.' });
    const who = (req.user && (req.user.name || req.user.email)) || 'Super Admin';
    st.open[id].acked = { by: cell(who), at: new Date().toISOString(), note: cell(req.body.note) };
    st.history = [{ t: new Date().toISOString(), event: 'acked', type: st.open[id].type, key: st.open[id].key, text: cell(req.body.note) }, ...(st.history || [])].slice(0, MAX_HIST);
    try { writeJ(AFILE, st); } catch (e) { return res.status(500).json({ error: 'Could not save.' }); }
    res.json({ ok: true });
  });
  // Owner order 18.12.2026 22:12: the portal itself keeps the board fresh between the master chat's rare pushes (carry forward).
  // Every 15 minutes it re-stamps the stored board and extends open claims that would run out within a day, but only while the
  // master chat's last real push is under 36 hours old; after that the normal STALE_PUSH and EXPIRED alerts appear on their own.
  const CARRY_EVERY = 15 * 60000, CARRY_MAX = 36 * 3600000, CARRY_EXT = 72 * 3600000;
  const carry = () => {
    try {
      const b = readJ(FILE); if (!b || !b.sections || !Number.isInteger(b.seq)) return;
      const nowMs = Date.now(), real = Date.parse(b.real_ts || b.snapshot_ts);
      if (!Number.isFinite(real) || nowMs - real > CARRY_MAX) return;
      const sections = Object.assign({}, b.sections);
      if (Array.isArray(sections.now)) sections.now = sections.now.map((r) => { const ex = isoMs(r.expires); return r.status === 'OPEN' && Number.isFinite(ex) && ex < nowMs + 24 * 3600000 ? Object.assign({}, r, { expires: new Date(nowMs + CARRY_EXT).toISOString() }) : r; });
      const nb = Object.assign({}, b, { seq: b.seq + 1, pushed_by: 'portal auto (carry forward)', snapshot_ts: new Date(nowMs - 1000).toISOString(), real_ts: b.real_ts || b.snapshot_ts, received: new Date(nowMs).toISOString(), sections });
      writeJ(FILE, nb);
    } catch (e) { /* the next round tries again */ }
  };
  const t1 = setTimeout(carry, 60000), t2 = setInterval(carry, CARRY_EVERY);
  if (t1.unref) { t1.unref(); t2.unref(); }
  module.exports._carry = carry;
};
module.exports.evaluate = evaluate;
