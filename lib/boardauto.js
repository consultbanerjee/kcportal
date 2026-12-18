'use strict';
// Automatic Master Board rows (owner order 18.12.2026 "design"): the portal fills the Engines rows it can know by itself,
// so the board stays fresh with nobody signed in. Runs every 10 minutes inside the server.
// Rows it owns (auto: true in the note): "Headnote local worker" and "Fetch Desk". Other rows and sections are left as the master chat pushed them.
// It edits the same file as routes/masterboard.js but never changes seq, snapshot_ts or pushed_by (so the master-chat silent alert stays honest and a master push never gets a 409); it records its own time in auto_ts and section_ts.engines_auto.
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../db');

const FILE = path.join(DATA_DIR, 'masterboard.json');
const NAMES = ['Headnote local worker', 'Fetch Desk'];
const EVERY_MS = 10 * 60000, SEEN_MS = 10 * 60000;

const readJ = (f) => { try { const d = JSON.parse(fs.readFileSync(f, 'utf8')); return d && typeof d === 'object' && !Array.isArray(d) ? d : null; } catch (e) { return null; } };
const writeJ = (f, d) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(d)); fs.renameSync(t, f); };
// ISO time with the IST offset, as the board expects
const ist = (ms) => new Date(ms + 19800000).toISOString().slice(0, 19) + '+05:30';
const sumBy = (rows, st) => rows.filter((r) => st.includes(r.status)).reduce((a, r) => a + (Number(r.n) || 0), 0);

function buildRows(nowMs, deps) {
  const rows = [];
  try {
    const seen = Number(deps.getSeen()) || 0;
    const counts = deps.hnCounts() || [];
    const running = seen && nowMs - seen < SEEN_MS;
    rows.push({ name: NAMES[0], kind: 'local model', status: running ? 'running' : 'stopped', job: 'headnotes', output: 'queued ' + sumBy(counts, ['queued']) + ', done ' + sumBy(counts, ['done', 'published']), rate: '', last_run: seen ? ist(seen) : '', note: 'auto: Mac tab asks the server for work; stopped means no request for 10 minutes' });
  } catch (e) { /* skip this row, the old one stays */ }
  try {
    const c = deps.fdCounts() || {};
    rows.push({ name: NAMES[1], kind: 'fetch', status: 'ok', job: 'fetch desk', output: Object.keys(c).slice(0, 6).map((k) => k + ' ' + (typeof c[k] === 'object' ? JSON.stringify(c[k]).slice(0, 30) : c[k])).join(', ').slice(0, 200), rate: '', last_run: ist(nowMs), note: 'auto: counts read from the server' });
  } catch (e) { /* skip */ }
  return rows;
}

function refresh(deps, nowMs) {
  nowMs = nowMs || Date.now();
  const b = readJ(FILE);
  if (!b || !b.sections || !Number.isInteger(b.seq)) return false; // nothing to merge into until the master chat has pushed once
  const mine = buildRows(nowMs, deps);
  if (!mine.length) return false;
  const got = mine.map((r) => r.name);
  const keep = (b.sections.engines || []).filter((r) => !got.includes(r.name));
  b.sections.engines = keep.concat(mine);
  b.section_ts = Object.assign({}, b.section_ts, { engines_auto: ist(nowMs) });
  b.auto_ts = ist(nowMs);
  writeJ(FILE, b);
  return true;
}

function start(deps) {
  const t = setInterval(() => { try { refresh(deps); } catch (e) { /* never stop the server for the board */ } }, EVERY_MS);
  if (t.unref) t.unref();
  const f = setTimeout(() => { try { refresh(deps); } catch (e) { /* ignore */ } }, 15000);
  if (f.unref) f.unref();
  return t;
}
module.exports = { start, refresh, buildRows };
