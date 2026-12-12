'use strict';
// Court VC ("Join VC") links - owner's design, 12.12.2026. Runs inside the portal: no Claude, no Mac mini.
// Finding (verified 12.12.2026): the Calcutta High Court prints one fixed Zoom link per court room in its daily cause list. The link stays the
// same for weeks or months (1-14 Dec 2026: 40 of 45 rooms identical) and is re-issued now and then, so it is read once a week and stored here.
// Court rooms are physical rooms: the same room carries the same link on the Appellate and the Original side.
// Kept: court key, room number, link, when first seen / last seen / last changed. Never: the cause list itself or any publisher name.
// Two ways in, both with no Claude: (1) the portal's own weekly job below (works when the court site accepts the server);
// (2) POST /api/vclinks/ingest with the platform token, used by the weekly GitHub Action (.github/workflows/vclinks-weekly.yml).
const https = require('https');
const crypto = require('crypto');
const D = require('../db'); const db = D.db;
const AI = require('../aicore');

db.exec(`
CREATE TABLE IF NOT EXISTS court_vc_links (source TEXT NOT NULL, room TEXT NOT NULL, url TEXT NOT NULL, meeting_id TEXT, alt TEXT, prev_url TEXT,
  first_seen TEXT, last_seen TEXT, changed_at TEXT, list_date TEXT, PRIMARY KEY (source, room));
CREATE TABLE IF NOT EXISTS vc_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, ran_at TEXT DEFAULT CURRENT_TIMESTAMP, via TEXT, source TEXT, status TEXT, rooms INTEGER, added INTEGER, changed INTEGER, note TEXT);
`);

const DAY = 86400e3;
const UA = 'VakpatiVC/1.0 (+https://app.vakpatilabs.com)';
const GAP_MS = Number(process.env.VC_GAP_MS || 2500);
const nowS = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const istNow = () => new Date(Date.now() + 5.5 * 3600e3);
const ddmmyyyy = (d) => String(d.getUTCDate()).padStart(2, '0') + String(d.getUTCMonth() + 1).padStart(2, '0') + d.getUTCFullYear();

// Courts whose cause lists carry the VC links. Add a court here (key must equal the cause-list source key) and it is picked up by the weekly job.
const SOURCES = [{
  key: 'calcutta-hc', name: 'Calcutta High Court', base: 'https://calcuttahighcourt.gov.in/downloads/old_cause_lists/',
  files: (d) => ['AS/cla' + d + '.html', 'OS/cl' + d + '.html'],
}];

const { parse, okHost, meetId } = require('./vclinks-parse');

// merge rooms from one list into the table; returns { added, changed, rooms }
function ingest(source, rooms, listDate) {
  let added = 0, changed = 0, n = 0; const t = nowS();
  const sel = db.prepare('SELECT * FROM court_vc_links WHERE source=? AND room=?');
  const ins = db.prepare('INSERT INTO court_vc_links(source,room,url,meeting_id,alt,first_seen,last_seen,changed_at,list_date) VALUES (?,?,?,?,?,?,?,?,?)');
  db.transaction(() => {
    for (const [room, links0] of Object.entries(rooms || {})) {
      const links = (Array.isArray(links0) ? links0 : [links0]).map(String).filter(okHost);
      if (!/^\d{1,4}$/.test(room) || !links.length) continue;
      n++; const url = links[0], alt = JSON.stringify(links.slice(1)), prev = sel.get(source, room);
      if (!prev) { ins.run(source, room, url, meetId(url), alt, t, t, t, listDate || null); added++; continue; }
      if (prev.url !== url) { db.prepare('UPDATE court_vc_links SET url=?, meeting_id=?, alt=?, prev_url=?, last_seen=?, changed_at=?, list_date=? WHERE source=? AND room=?').run(url, meetId(url), alt, prev.url, t, t, listDate || null, source, room); changed++; }
      else db.prepare('UPDATE court_vc_links SET last_seen=?, alt=?, list_date=? WHERE source=? AND room=?').run(t, alt, listDate || prev.list_date, source, room);
    }
  })();
  return { added, changed, rooms: n };
}

function get(url) {
  return new Promise((resolve) => {
    const req = https.get(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, timeout: 45000 }, (res) => {
      const chunks = []; let size = 0;
      res.on('data', (c) => { size += c.length; if (size > 25e6) { req.destroy(); return; } chunks.push(c); });
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: '', err: 'timeout' }); });
    req.on('error', (e) => resolve({ status: 0, body: '', err: e.message }));
  });
}

// Read the latest published daily lists (both sides) of one court and store the links. Tomorrow back to 7 days ago; stops after 2 lists per side.
async function runSource(src, via) {
  const sum = { source: src.key, lists: 0, blocked: 0, missing: 0, rooms: 0, added: 0, changed: 0, note: '' };
  const got = {}, merged = {}; let first = true, newest = null;
  for (let back = -1; back <= 7; back++) {
    const d = new Date(istNow().getTime() - back * DAY);
    if (d.getUTCDay() === 0) continue;
    const ds = ddmmyyyy(d), iso = d.toISOString().slice(0, 10);
    for (const f of src.files(ds)) {
      const side = f.slice(0, 2);
      if ((got[side] || 0) >= 2) continue;
      if (!first) await sleep(GAP_MS); first = false;
      const r = await get(src.base + f);
      if (r.status === 403 || r.status === 429 || r.status === 0) { sum.blocked++; if (sum.blocked >= 3 && !sum.lists) return sum; continue; }
      if (r.status !== 200) { sum.missing++; continue; }
      const rooms = parse(r.body);
      if (!Object.keys(rooms).length) { sum.missing++; continue; }
      for (const [rm, lk] of Object.entries(rooms)) if (!merged[rm]) merged[rm] = lk; // newest list wins
      if (!newest) newest = iso; got[side] = (got[side] || 0) + 1; sum.lists++;
    }
    if ((got.AS || 0) >= 2 && (got.OS || 0) >= 2) break;
  }
  if (sum.lists) { const x = ingest(src.key, merged, newest); sum.rooms = x.rooms; sum.added = x.added; sum.changed = x.changed; }
  return sum;
}

let running = false;
async function run(via = 'weekly') {
  if (running) return { busy: true };
  running = true; const out = [];
  try {
    for (const src of SOURCES) {
      const s = await runSource(src, via).catch((e) => ({ source: src.key, lists: 0, blocked: 0, note: e.message }));
      const status = s.lists ? 'ok' : s.blocked ? 'blocked' : 'none';
      db.prepare('INSERT INTO vc_runs(via,source,status,rooms,added,changed,note) VALUES (?,?,?,?,?,?,?)').run(via, src.key, status, s.rooms || 0, s.added || 0, s.changed || 0, s.note || (status === 'blocked' ? 'court site refused the server (403)' : ''));
      out.push({ ...s, status });
    }
    const ok = out.some((x) => x.status === 'ok');
    AI.setS(0, 'vc_last_try', new Date().toISOString());
    if (ok) { AI.setS(0, 'vc_last_ok', new Date().toISOString()); AI.setS(0, 'vc_tries', '0'); }
    else AI.setS(0, 'vc_tries', String((parseInt(AI.getS(0, 'vc_tries', '0'), 10) || 0) + 1));
    watchdog();
    return { ok, sources: out };
  } finally { running = false; }
}

// A link store older than 15 days raises an alert for the Super Admin (the weekly GitHub Action is the other way in).
function watchdog() {
  try {
    const ok = Date.parse(AI.getS(0, 'vc_last_ok', '')) || 0;
    if (ok && Date.now() - ok < 15 * DAY) return;
    const cl = require('../routes/causelist');
    cl.canary('vc:stale', 'Court VC links have not been refreshed for over 15 days', ok ? 'Last refreshed ' + new Date(ok).toISOString().slice(0, 10) + '. The court site may be refusing the server; the weekly GitHub Action (vclinks-weekly) can supply them.' : 'No refresh has succeeded yet. The court site may be refusing the server; the weekly GitHub Action (vclinks-weekly) can supply them.');
  } catch (e) { /* alerts are best effort */ }
}

// weekly slot: Sunday 04:00 IST or later; if a week has been missed, any time. After a failed try, again after 6 hours.
function due(now = Date.now()) {
  const ok = Date.parse(AI.getS(0, 'vc_last_ok', '')) || 0, tried = Date.parse(AI.getS(0, 'vc_last_try', '')) || 0, age = now - ok;
  if (age < 6.9 * DAY) return false;
  const ist = new Date(now + 5.5 * 3600e3);
  const slot = (ist.getUTCDay() === 0 && ist.getUTCHours() >= 4) || age > 8 * DAY;
  return slot && now - tried > 6 * 3600e3;
}

function startWorker() {
  const tick = () => { if (due()) run('weekly').catch((e) => console.error('vclinks', e.message)); };
  const t = setInterval(tick, 30 * 60 * 1000), f = setTimeout(tick, 4 * 60 * 1000);
  t.unref && t.unref(); f.unref && f.unref();
}

// token for outside runners (GitHub Action); created once, shown to the Super Admin only
function token() {
  let t = AI.getS(0, 'vc_token', '');
  if (!t) { t = crypto.randomBytes(24).toString('hex'); AI.setS(0, 'vc_token', t); }
  return t;
}
const tokenOk = (given) => { const a = Buffer.from(String(given || '')), b = Buffer.from(token()); return a.length === b.length && crypto.timingSafeEqual(a, b); };

const lookup = (source, room) => db.prepare('SELECT room, url, meeting_id, changed_at, last_seen FROM court_vc_links WHERE source=? AND room=?').get(source, String(+room || room || ''));
const list = (source) => db.prepare('SELECT room, url, changed_at, last_seen FROM court_vc_links WHERE source=? ORDER BY CAST(room AS INTEGER)').all(source);
const status = () => ({
  last_ok: AI.getS(0, 'vc_last_ok', ''), last_try: AI.getS(0, 'vc_last_try', ''), tries: parseInt(AI.getS(0, 'vc_tries', '0'), 10) || 0, schedule: 'Every Sunday 04:00 IST (retry every 6 hours until it succeeds)',
  rooms: db.prepare('SELECT source, COUNT(*) n, MAX(changed_at) changed, MAX(last_seen) seen FROM court_vc_links GROUP BY source').all(),
  runs: db.prepare('SELECT ran_at, via, source, status, rooms, added, changed, note FROM vc_runs ORDER BY id DESC LIMIT 12').all(),
});

module.exports = { parse, ingest, run, due, startWorker, token, tokenOk, lookup, list, status, SOURCES, okHost };
