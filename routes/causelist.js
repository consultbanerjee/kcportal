'use strict';
// Nightly cause lists from the courts' own websites (owner's design, 11.12.2026). Runs inside the portal on the VPS: no Claude, no API.
// - Only the cause lists of courts / benches where some firm has an open case with a case number are read (the watchlist).
// - 21:00 IST main run, catch-up runs at 23:00 and 06:30 (supplementary and late lists). Each run is idempotent: only new or changed
//   PDFs are read (ETag / Last-Modified, then SHA-256), one at a time, at low priority, under one lock.
// - pdftotext page by page; bench, court room, list type and stage headings are carried forward; a list stops being read once every
//   watched case for it is found. Exact key match only: BENCH|TYPE|NUMBER|YEAR. Connected ("with") cases take the lead item's details.
// - The PDF and its text are deleted after reading; the temp folder is swept at start. Kept: the hit (date, room, item, bench, list type,
//   stage, matched line, connected flag, confidence) and a source log (URL, date, hash, ETag, pages, hits, status). Never: the PDF, the
//   unmatched text, or any publisher name.
// - One digest per firm after the 21:00 run; later runs send changes only. "Not listed" is said only when every expected list was read
//   cleanly; otherwise "could not verify". Canaries go to the Super Admin's alerts.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const L = require('../lib');
const AI = require('../aicore');
const { db } = L;

db.exec(`
CREATE TABLE IF NOT EXISTS cause_lists (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, ext_id TEXT NOT NULL, title TEXT, list_date TEXT, side TEXT, url TEXT,
  status TEXT NOT NULL DEFAULT 'new', tries INTEGER NOT NULL DEFAULT 0, chars INTEGER, hits INTEGER NOT NULL DEFAULT 0, note TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(source, ext_id));
CREATE TABLE IF NOT EXISTS cause_hits (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, matter_id INTEGER NOT NULL, list_id INTEGER NOT NULL, list_date TEXT NOT NULL,
  source TEXT, court_no TEXT, item_no TEXT, snippet TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(matter_id, list_date, source));
CREATE INDEX IF NOT EXISTS ix_cause_hits_t ON cause_hits(tenant_id, list_date);
CREATE TABLE IF NOT EXISTS cause_possible (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, list_id INTEGER NOT NULL, list_date TEXT, source TEXT, advocate TEXT,
  line TEXT, room TEXT, item TEXT, status TEXT NOT NULL DEFAULT 'open', matter_id INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(tenant_id, list_id, line));
`);
for (const c of ['etag TEXT', 'last_mod TEXT', 'hash TEXT', 'pages INTEGER', 'fetched_at TEXT', 'list_type TEXT', 'bench TEXT', 'patterns INTEGER'])
  try { db.exec('ALTER TABLE cause_lists ADD COLUMN ' + c); } catch (e) { /* exists */ }
for (const c of ['bench TEXT', 'list_type TEXT', 'stage TEXT', 'connected INTEGER DEFAULT 0', "confidence TEXT DEFAULT 'exact'", 'judges TEXT', 'board_item TEXT', 'board_at TEXT'])
  try { db.exec('ALTER TABLE cause_hits ADD COLUMN ' + c); } catch (e) { /* exists */ }

const SLOTS = [[21, 0], [23, 0], [6, 30]];
const UA = 'VakpatiCauseList/2.0 (+https://app.vakpatilabs.com' + (process.env.CL_CONTACT ? '; contact: ' + process.env.CL_CONTACT : '') + ')';
const GAP_MS = Number(process.env.CL_GAP_MS || 3000);
const CALCUTTA = { name: 'Calcutta High Court', key: 'calcutta-hc', index: 'https://www.calcuttahighcourt.gov.in/Notices/All', link: '/Notice-Files/CL/(\\d+)', must: 'cause\\s*list', forum: 'calcutta|high court at calcutta|\\bc\\.?h\\.?c\\b' };
// Supreme Court: daily and advance cause lists are PDFs linked from the cause-list page (no captcha for the files).
const SC = { name: 'Supreme Court of India', key: 'sc', index: 'https://www.sci.gov.in/cause-list/', link: 'jonew/cl/((?:advance/)?\\d{4}-\\d{2}-\\d{2}/[A-Za-z0-9_]+)\\.pdf', must: '', forum: 'supreme court|\\bsci\\b|^\\s*sc\\s*$|\\bs\\.c\\.' };
// NCLT publishes every bench's daily cause list as a PDF on one page (newest first).
const NCLT = { name: 'NCLT (all benches)', key: 'nclt', index: 'https://nclt.gov.in/all-cause-list', link: '/sites/default/files/pdf_cause_list/[^"\']+?\\.pdf', must: '', forum: 'nclt|national company law tribunal' };
const BUILTIN = ['calcutta-hc', 'sc', 'nclt'];
const istNow = () => new Date(Date.now() + 5.5 * 3600e3);
const ymd = (d) => d.toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const sources = () => {
  let extra = []; try { extra = JSON.parse(AI.getS(0, 'cl_sources', '[]')); } catch (e) { /* none */ }
  return [CALCUTTA, SC, NCLT, ...extra.filter((s) => s && s.index && s.link && s.name).map((s) => ({ ...s, key: 'x-' + String(s.name).toLowerCase().replace(/[^a-z0-9]+/g, '-'), must: s.must || '', forum: s.forum || '' }))];
};
const forumOk = (src, forum) => { try { return !!src.forum && new RegExp(src.forum, 'i').test(String(forum || '')); } catch (e) { return false; } };

// ---- dates ----
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function parseDate(s) {
  s = String(s || ''); let m = s.match(/((?:19|20)\d{2})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -,]*(\d{4})/); if (m && MON[m[2].toLowerCase()]) return `${m[3]}-${String(MON[m[2].toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}
// court holidays: weekends + the Super Admin's list (setting cl_holidays = ["2026-12-25", ...])
function isHoliday(day) {
  const d = new Date(day + 'T00:00:00Z').getUTCDay(); if (d === 0 || d === 6) return true;
  try { return JSON.parse(AI.getS(0, 'cl_holidays', '[]')).includes(day); } catch (e) { return false; }
}
function nextWorkingDay(day) { let d = new Date(day + 'T00:00:00Z'); for (let i = 0; i < 10; i++) { d = new Date(d.getTime() + 86400e3); const s = ymd(d); if (!isHoliday(s)) return s; } return ymd(d); }

const strip = (h) => String(h).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// ---- polite fetching: one request at a time, a gap between requests, retries with backoff ----
let lastReq = 0;
async function req(url, headers = {}, tries = 3) {
  for (let i = 0; i < tries; i++) {
    const wait = lastReq + GAP_MS - Date.now(); if (wait > 0) await sleep(wait);
    lastReq = Date.now();
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*', ...headers }, signal: AbortSignal.timeout(60000), redirect: 'follow' });
      if (r.status === 304) return { status: 304, headers: r.headers };
      if (r.status >= 500 || r.status === 429) throw new Error('HTTP ' + r.status);
      if (!r.ok) return { status: r.status, headers: r.headers };
      return { status: r.status, headers: r.headers, buf: Buffer.from(await r.arrayBuffer()) };
    } catch (e) { if (i === tries - 1) throw e; await sleep(GAP_MS * Math.pow(3, i + 1)); }
  }
}
// robots.txt is honoured: a path disallowed for us (or for every robot) is not fetched; checked once a day per host
const ROBOTS = new Map();
async function allowedByRobots(url) {
  const u = new URL(url), day = ymd(istNow()), c = ROBOTS.get(u.host);
  let rules = c && c.day === day ? c.rules : null;
  if (!rules) {
    rules = [];
    try {
      const r = await req(u.origin + '/robots.txt', {}, 1);
      if (r.buf) { let on = false; for (const ln of r.buf.toString('utf8').split(/\r?\n/)) { const l = ln.replace(/#.*/, '').trim(); const m = l.match(/^([A-Za-z-]+)\s*:\s*(.*)$/); if (!m) continue; const k = m[1].toLowerCase(), v = m[2].trim();
        if (k === 'user-agent') on = v === '*' || /vakpati/i.test(v); else if (on && k === 'disallow' && v) rules.push(v); } }
    } catch (e) { /* no robots.txt: allowed */ }
    ROBOTS.set(u.host, { day, rules });
  }
  return !rules.some((p) => (u.pathname + u.search).startsWith(p));
}
// The notice page lists each file with its title ("Daily Cause List Dated 27.11.2026 - Appellate Side Uploaded:26-Nov-2026 21:10:10").
function listLinks(html, src) {
  const out = [], re = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>((?:(?!<a\b)[\s\S]){0,300})/gi, lk = new RegExp(src.link); let m;
  const mustRe = src.must ? new RegExp(src.must, 'i') : null;
  while ((m = re.exec(html))) {
    const href = m[1], idm = href.match(lk), id = idm && (idm[1] || idm[0]);
    if (!id) continue;
    const title = strip(m[2]) || strip(m[3]).slice(0, 140), ctx = strip(m[2] + ' ' + m[3]);
    if (mustRe && !mustRe.test(title + ' ' + ctx)) continue;
    let dec = href; try { dec = decodeURIComponent(href); } catch (e) { /* keep */ }
    out.push({ id, url: new URL(href, src.index).href, title: title.slice(0, 200), date: parseDate(title) || parseDate(ctx) || parseDate(dec),
      side: /original/i.test(ctx) ? 'Original Side' : /jalpaiguri/i.test(ctx) ? 'Jalpaiguri' : /port\s*blair|andaman/i.test(ctx) ? 'Port Blair' : /appellate/i.test(ctx) ? 'Appellate Side' : '',
      list_type: /supplement/i.test(ctx + dec) ? 'Supplementary' : /advance/i.test(ctx + dec) ? 'Advance' : /monthly/i.test(ctx) ? 'Monthly' : 'Daily' });
  }
  return [...new Map(out.map((x) => [x.id, x])).values()];
}

// ---- benches: Calcutta HC sides and circuit benches are numbered separately; so is the SC ----
const CHC_OS_TYPES = new Set(['CS', 'AP', 'APO', 'APOT', 'WPO', 'EC', 'GA', 'ITAT', 'ITA', 'TS', 'PLA', 'CSCOM', 'APDCOM', 'IPDPTA', 'IPDTM', 'IPDATM', 'EOS', 'APD', 'CP', 'OCO', 'ALP', 'EOPLA']);
function benchOfMatter(src, m, type) {
  if (src.key === 'sc') return 'SC';
  if (src.key !== 'calcutta-hc') return src.key.toUpperCase();
  const f = String(m.forum || '');
  if (/jalpaiguri/i.test(f)) return 'CHC-JAL';
  if (/port\s*blair|andaman/i.test(f)) return 'CHC-PB';
  if (/original\s*side|\bO\.S\.?(?=\W|$)/i.test(f)) return 'CHC-OS';
  if (/appellate\s*side/i.test(f)) return 'CHC-AS';
  return CHC_OS_TYPES.has(type) ? 'CHC-OS' : 'CHC-AS';
}
function benchOfList(src, row) {
  if (src.key === 'sc') return 'SC';
  if (src.key !== 'calcutta-hc') return src.key.toUpperCase();
  const s = String((row.side || '') + ' ' + (row.title || ''));
  return /jalpaiguri/i.test(s) ? 'CHC-JAL' : /port\s*blair|andaman/i.test(s) ? 'CHC-PB' : /original/i.test(s) ? 'CHC-OS' : 'CHC-AS';
}

// ---- case-number keys: TYPE|NUMBER|YEAR, exact match only ----
const ALIAS = { WRITPETITION: 'WP', WRITPETITIONCIVIL: 'WPC', WPCIVIL: 'WPC', WRITPETITIONCRIMINAL: 'WPCRL', WPCRIMINAL: 'WPCRL', CRIMINALREVISION: 'CRR', CRIMINALAPPEAL: 'CRLA', CRLAPPEAL: 'CRLA', CIVILAPPEAL: 'CA',
  SPECIALLEAVEPETITIONCIVIL: 'SLPC', SPECIALLEAVEPETITIONC: 'SLPC', SLPCIVIL: 'SLPC', SPECIALLEAVEPETITIONCRIMINAL: 'SLPCRL', SLPCRIMINAL: 'SLPCRL', TRANSFERPETITIONCIVIL: 'TPC', TPCIVIL: 'TPC', TRANSFERPETITIONCRIMINAL: 'TPCRL',
  MISCELLANEOUSAPPLICATION: 'MA', CONTEMPTPETITIONCIVIL: 'CONMTPC', REVIEWPETITIONCIVIL: 'RPC', CURATIVEPETITIONCIVIL: 'CURPC', COMPANYPETITION: 'CP', INTERLOCUTORYAPPLICATION: 'IA' };
const STOPW = /^(VS|V|VERSUS|AND|WITH|IN|OF|THE|NOS?|ITEM|SL|SR|SRL|CASE|CASENOS?)$/;
function normType(raw) {
  // only the words right before the number: "ABC VS XYZ WPA" -> "WPA"; "Civil Appeal" -> "CA"; "SLP (C)" -> "SLPC"
  const words = String(raw || '').toUpperCase().replace(/[^A-Z.()\s&]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const tail = [];
  for (let i = words.length - 1; i >= 0 && tail.length < 5; i--) { const w = words[i].replace(/[^A-Z]/g, ''); if (!w) continue; if (STOPW.test(w)) { if (tail.length) break; continue; } tail.unshift({ w, raw: words[i] }); }
  if (!tail.length) return '';
  for (let j = 0; j < tail.length; j++) { const t = tail.slice(j).map((x) => x.w).join(''); if (ALIAS[t]) return ALIAS[t]; }
  const last = tail[tail.length - 1];
  if (/^\(\w{1,4}\)$/.test(last.raw) && tail.length > 1) return tail[tail.length - 2].w + last.w;   // "SLP (C)"
  return last.w.length > 14 ? last.w.slice(-14) : last.w;
}
const normYear = (y) => { y = String(y); return y.length === 2 ? (Number(y) > 50 ? '19' : '20') + y : y; };
const NO_RE = /([A-Za-z][A-Za-z.()\s&]{0,40}?)[\s.\/:-]*(?:\bNos?\.?)?[\s.\/:-]*0*(\d{1,7})\s*(?:of|\/|-|\\)\s*((?:19|20)\d{2}|\d{2})(?!\d)/gi;
// all case numbers written in a piece of text
function keysIn(text) {
  const out = []; let m; const re = new RegExp(NO_RE.source, 'gi');
  while ((m = re.exec(String(text || '')))) out.push({ type: normType(m[1]), no: String(parseInt(m[2], 10)), year: normYear(m[3]), at: m.index });
  return out;
}
// keys of a matter's case number field (several allowed: "WPA 12 of 2025 with CAN 3 of 2025")
function caseKeys(cn) { return keysIn(cn).filter((k) => k.type).map(({ type, no, year }) => ({ type, no, year })); }
const keyStr = (bench, k) => `${bench}|${k.type}|${k.no}|${k.year}`;
// kept for older callers: does this line carry this key?
function lineHas(line, k) { return keysIn(line).some((x) => x.no === String(parseInt(k.no, 10)) && x.year === normYear(k.year) && (!k.type || x.type === k.type)); }

// ---- reading a list: page by page, headings carried forward, stop when everything watched is found ----
const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { maxBuffer: 80 * 1024 * 1024, timeout: 120000 }, (e, out) => resolve(e ? null : String(out))));
const nice = async (cmd, args) => { const r = await run('nice', ['-n', '15', cmd, ...args]); return r === null ? run(cmd, args) : r; };
async function pageCount(file) { const o = await nice('pdfinfo', [file]); const m = o && o.match(/Pages:\s+(\d+)/); return m ? +m[1] : 0; }
async function pageText(file, p) { return (await nice('pdftotext', ['-layout', '-f', String(p), '-l', String(p), file, '-'])) || ''; }
const HEAD = {
  room: /court\s*(?:no\.?|room)\s*[:.-]?\s*(\d{1,3})\b/i,
  judge: /\b(?:HON'?BLE|HONOURABLE|JUSTICE)\b.{3,120}/i,
  ltype: /\b(DAILY|SUPPLEMENTARY|ADVANCE|MISCELLANEOUS|REGULAR|CHAMBER|REGISTRAR|FRESH|MONTHLY)\s+(?:CAUSE\s*)?LIST\b/i,
  stage: /\b(FOR\s+(?:ORDERS?|HEARING|ADMISSION|JUDGMENT|MENTION(?:ING)?|DIRECTIONS?|FINAL\s+DISPOSAL)|AFTER\s+NOTICE|FRESH\s+MATTERS?|ADJOURNED\s+MATTERS?|TO\s+BE\s+MENTIONED|UNLISTED)\b/i,
  item: /^\s*(\d{1,4})[.)]?\s+\S/,
  withLine: /^\s*(?:WITH|AND|ALONG\s*WITH|CONNECTED)\b/i };
// text -> hits for the watched keys of this bench. ctx carries headings across pages.
function scanPage(text, bench, want, ctx, found, advs, possible) {
  const lines = String(text || '').split(/\r?\n/);
  for (const ln of lines) {
    if (!ln.trim()) continue;
    let h;
    if ((h = ln.match(HEAD.room))) ctx.room = h[1];
    if (HEAD.judge.test(ln) && !/\d+\s*(?:of|\/)\s*\d{2,4}/i.test(ln)) ctx.judges = ln.replace(/\s+/g, ' ').trim().slice(0, 200);
    if ((h = ln.match(HEAD.ltype))) ctx.ltype = h[1].toUpperCase();
    if ((h = ln.match(HEAD.stage))) ctx.stage = h[1].replace(/\s+/g, ' ').toUpperCase();
    const keys = keysIn(ln), it = ln.match(HEAD.item), isWith = HEAD.withLine.test(ln);
    ctx.patterns = (ctx.patterns || 0) + keys.length;
    const lead = !!(it && keys.length && !isWith);
    if (lead) ctx.item = it[1];
    keys.forEach((k, i) => {
      if (!k.type) return;
      const ks = keyStr(bench, k); if (!want.has(ks) || found.has(ks)) return;
      found.set(ks, { room: ctx.room || '', item: ctx.item || '', judges: ctx.judges || '', ltype: ctx.ltype || '', stage: ctx.stage || '', connected: lead && i === 0 ? 0 : 1, line: ln.replace(/\s+/g, ' ').trim().slice(0, 300) });
    });
    // the firm's advocate named on a line whose case is not watched: a possible match for a person to confirm, never a case update
    if (advs && advs.length && possible && possible.length < 200 && !keys.some((k) => want.has(keyStr(bench, k))))
      for (const a of advs) if (a.re.test(ln)) possible.push({ tid: a.tid, uid: a.uid, advocate: a.name, room: ctx.room || '', item: ctx.item || '', line: ln.replace(/\s+/g, ' ').trim().slice(0, 300) });
  }
}
async function readList(file, bench, want, advs) {
  const pages = await pageCount(file), ctx = { patterns: 0 }, found = new Map(), possible = [];
  let chars = 0;
  for (let p = 1; p <= Math.max(1, pages); p++) {
    const t = await pageText(file, p); chars += t.trim().length;
    scanPage(t, bench, want, ctx, found, advs, possible);
    if (want.size && found.size >= want.size && !(advs && advs.length)) break;   // every watched case for this list is found
  }
  return { pages, chars, patterns: ctx.patterns, found, possible };
}

// ---- the watchlist: open matters with a case number, per source and bench ----
function watchlist() {
  const out = new Map();                                                   // src.key -> Map(keyStr -> [{tid, m}])
  const firms = db.prepare("SELECT id FROM tenants WHERE kind='firm' AND active=1").all().filter((f) => AI.getS(f.id, 'cl_auto', '1') === '1');
  for (const f of firms) {
    const ms = db.prepare("SELECT id, tenant_id, title, file_no, case_no, forum FROM matters WHERE tenant_id=? AND status='open' AND case_no IS NOT NULL AND TRIM(case_no)<>''").all(f.id);
    for (const m of ms) for (const src of sources()) {
      if (!forumOk(src, m.forum)) continue;
      for (const k of caseKeys(m.case_no)) {
        const ks = keyStr(benchOfMatter(src, m, k.type), k);
        if (!out.has(src.key)) out.set(src.key, new Map());
        const w = out.get(src.key); if (!w.has(ks)) w.set(ks, []); w.get(ks).push({ tid: f.id, m });
      }
    }
  }
  return out;
}

// the firm's advocates, for possible matches by name (setting cl_advocates: "A. K. Sen, R. Banerjee"; empty = off)
function advocates() {
  const out = [];
  for (const f of db.prepare("SELECT id FROM tenants WHERE kind='firm' AND active=1").all()) {
    if (AI.getS(f.id, 'cl_auto', '1') !== '1') continue;
    for (const n of String(AI.getS(f.id, 'cl_advocates', '') || '').split(/[,;\n]+/).map((x) => x.trim()).filter((x) => x.replace(/[^A-Za-z]/g, '').length >= 5).slice(0, 20)) {
      const parts = n.replace(/[^A-Za-z\s.]/g, ' ').split(/[\s.]+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, ''));
      out.push({ tid: f.id, name: n, re: new RegExp('\\b' + parts.join('[\\s.]*') + '\\b', 'i') });
    }
  }
  try { out.push(...require('../lib/watches').entries()); } catch (e) { /* watches are optional */ }
  return out;
}
function recordPossible(row, src, possible) {
  const ins = db.prepare('INSERT OR IGNORE INTO cause_possible(tenant_id,list_id,list_date,source,advocate,line,room,item) VALUES (?,?,?,?,?,?,?,?)');
  let n = 0; db.transaction(() => { for (const p of possible) { const c = ins.run(p.tid, row.id, row.list_date || '', src.key, p.advocate, p.line, p.room, p.item).changes; n += c; if (c && p.uid) require('../lib/watches').alert(p, row, src); } })();
  return n;
}

// events collected during a run, sent as one digest per firm at the end
let EVENTS = new Map();
function event(tid, m, text) { if (!EVENTS.has(tid)) EVENTS.set(tid, []); EVENTS.get(tid).push(`${m.title || m.file_no}: ${text}`); }
const where = (f) => [f.room ? 'Court ' + f.room : '', f.item ? 'item ' + f.item : ''].filter(Boolean).join(', ');

// ---- recording: one transaction per list ----
function record(row, src, found, watch) {
  let n = 0; const ld = row.list_date; if (!ld) return 0;
  const before = new Set(db.prepare('SELECT matter_id FROM cause_hits WHERE list_id=?').all(row.id).map((x) => x.matter_id));
  const seen = new Set();
  db.transaction(() => {
    for (const [ks, f] of found) for (const { tid, m } of (watch.get(ks) || [])) {
      seen.add(m.id);
      const prev = db.prepare('SELECT * FROM cause_hits WHERE matter_id=? AND list_date=? AND source=?').get(m.id, ld, src.key);
      const vals = [f.room, f.item, f.line, benchOfList(src, row), f.ltype || row.list_type || '', f.stage, f.connected, f.judges];
      if (prev) {
        if ((prev.court_no || '') !== f.room || (prev.item_no || '') !== f.item || (prev.judges || '') !== f.judges) {
          db.prepare('UPDATE cause_hits SET court_no=?, item_no=?, snippet=?, bench=?, list_type=?, stage=?, connected=?, judges=?, list_id=? WHERE id=?').run(...vals, row.id, prev.id);
          event(tid, m, `item or bench changed for ${ld}: ${where(f) || 'see list'} (was ${[prev.court_no ? 'Court ' + prev.court_no : '', prev.item_no ? 'item ' + prev.item_no : ''].filter(Boolean).join(', ') || '—'})`);
        } else if (prev.list_id !== row.id) db.prepare('UPDATE cause_hits SET list_id=? WHERE id=?').run(row.id, prev.id);
        continue;
      }
      db.prepare("INSERT INTO cause_hits(tenant_id,matter_id,list_id,list_date,source,court_no,item_no,snippet,bench,list_type,stage,connected,judges,confidence) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'exact')")
        .run(tid, m.id, row.id, ld, src.key, ...vals); n++;
      const purpose = `Listed in ${src.name} ${(f.ltype || row.list_type || '').toLowerCase()} cause list${row.side ? ' (' + row.side + ')' : ''}${where(f) ? ', ' + where(f) : ''}${f.stage ? ', ' + f.stage.toLowerCase() : ''}${f.connected ? ' (connected matter)' : ''}`;
      if (!db.prepare("SELECT 1 FROM hearings WHERE matter_id=? AND hearing_date=? AND source='causelist'").get(m.id, ld))
        db.prepare("INSERT INTO hearings(tenant_id,matter_id,hearing_date,purpose,next_date,source) VALUES (?,?,?,?,?,'causelist')").run(tid, m.id, ld, L.str(purpose, 250), ld);
      event(tid, m, `listed on ${ld}${where(f) ? ' — ' + where(f) : ''}${f.connected ? ' (connected)' : ''}`);
    }
    // a re-read list that no longer carries a case it carried before: dropped
    for (const mid of before) if (!seen.has(mid)) {
      const h = db.prepare('SELECT id FROM cause_hits WHERE list_id=? AND matter_id=?').get(row.id, mid); if (h) db.prepare('DELETE FROM cause_hits WHERE id=?').run(h.id);
      const m = db.prepare('SELECT id, tenant_id, title, file_no FROM matters WHERE id=?').get(mid);
      if (m) event(m.tenant_id, m, `dropped from the ${ld} list (it was in the earlier copy of that list)`);
    }
  })();
  return n;
}

function canary(key, title, detail) {
  try {
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19), r = db.prepare('SELECT id FROM alerts WHERE tenant_id=0 AND akey=?').get(key);
    if (r) db.prepare("UPDATE alerts SET last_seen=?, times=times+1, status='open', detail=? WHERE id=?").run(now, detail, r.id);
    else db.prepare("INSERT INTO alerts(tenant_id,akey,severity,area,title,detail,href,status,first_seen,last_seen) VALUES (0,?,'high','Cause lists',?,?,'',?,?,?)").run(key, title, detail, 'open', now, now);
  } catch (e) { /* alerts table not ready */ }
}

// one task per firm: the full position after the main run, changes only after the catch-up runs
function digest(main) {
  const next = nextWorkingDay(ymd(istNow()));
  for (const f of db.prepare("SELECT id FROM tenants WHERE kind='firm' AND active=1").all()) {
    const ev = EVENTS.get(f.id) || [];
    let lines = [];
    if (main) {
      lines = db.prepare(`SELECT h.court_no, h.item_no, h.connected, m.title, m.file_no FROM cause_hits h JOIN matters m ON m.id=h.matter_id WHERE h.tenant_id=? AND h.list_date=? ORDER BY CAST(h.court_no AS INTEGER), CAST(h.item_no AS INTEGER)`).all(f.id, next)
        .map((x) => `${x.title || x.file_no}: listed ${next}${x.court_no ? ', Court ' + x.court_no : ''}${x.item_no ? ', item ' + x.item_no : ''}${x.connected ? ' (connected)' : ''}`);
      // cases expected on that date (their next date) but not found in any list
      for (const m of db.prepare(`SELECT m.id, m.title, m.file_no, m.forum FROM matters m WHERE m.tenant_id=? AND m.status='open' AND TRIM(COALESCE(m.case_no,''))<>''
          AND EXISTS (SELECT 1 FROM hearings h WHERE h.matter_id=m.id AND h.next_date=?) AND NOT EXISTS (SELECT 1 FROM cause_hits c WHERE c.matter_id=m.id AND c.list_date=?)`).all(f.id, next, next)) {
        const src = sources().find((s) => forumOk(s, m.forum)); if (!src) continue;
        const lists = db.prepare('SELECT status, chars FROM cause_lists WHERE source=? AND list_date=?').all(src.key, next);
        const clean = lists.length > 0 && lists.every((l) => l.status === 'done');
        lines.push(`${m.title || m.file_no}: ${clean ? 'not listed on ' + next + ' (every list for that date was read)' : 'could not verify the ' + next + ' listing — check the official cause list'}`);
      }
    }
    const extra = ev.filter((x) => !lines.some((l) => l.split(':')[0] === x.split(':')[0]));
    const all = [...lines, ...(main ? extra : ev)];
    if (!all.length) continue;
    const who = (db.prepare("SELECT id FROM users WHERE tenant_id=? AND role='admin' AND active=1 ORDER BY id LIMIT 1").get(f.id) || {}).id || null;
    try {
      db.prepare("INSERT INTO tasks(tenant_id,matter_id,title,details,assigned_to,priority,status) VALUES (?,NULL,?,?,?,'high','todo')")
        .run(f.id, (main ? `Cause list for ${next}` : 'Cause list changes').slice(0, 200), (all.join('\n') + '\n\nVerify against the official cause list before acting.').slice(0, 4000), who);
    } catch (e) { console.error('causelist digest', e.message); }
  }
  EVENTS = new Map();
}

// ---- one run ----
let busy = false;
const TMP = path.join(os.tmpdir(), 'vk-causelist');
function sweep() { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* */ } try { for (const f of fs.readdirSync(os.tmpdir())) if (/^cl-\d+/.test(f)) fs.rmSync(path.join(os.tmpdir(), f), { force: true }); } catch (e) { /* */ } }
async function runOnce(why, opt = {}) {
  if (busy) return { busy: true }; busy = true; const sum = { new: 0, hits: 0, read: 0, unchanged: 0, errors: [], canaries: [] };
  const main = /21:00|manual/.test(why);
  sweep(); fs.mkdirSync(TMP, { recursive: true });
  try {
    const today = ymd(istNow()), watch = opt.watch || watchlist(), upcoming = nextWorkingDay(today), advs = opt.watch ? [] : advocates();
    sum.watched = [...watch.values()].reduce((a, w) => a + w.size, 0);
    if (!opt.watch) { try { sum.hits += await viaEcourts(); } catch (e) { /* paid service off or failed */ } }
    for (const src of sources()) {
      const w = watch.get(src.key); if (!w || !w.size) { sum.skipped = (sum.skipped || 0) + 1; continue; }   // no linked case in this court (advocate names are looked for only in lists read anyway)
      if (!(await allowedByRobots(src.index).catch(() => true))) { sum.errors.push(src.name + ': robots.txt disallows the list page'); canary('cl:robots:' + src.key, `${src.name}: robots.txt disallows the cause-list page`, 'The list page was not read. Check the court site terms.'); continue; }
      let idx; try { idx = await req(src.index); } catch (e) { sum.errors.push(src.name + ': ' + e.message); continue; }
      if (!idx.buf) { sum.errors.push(src.name + ': list page HTTP ' + idx.status); continue; }
      const links = listLinks(idx.buf.toString('utf8'), src).filter((x) => !x.date || x.date >= today).slice(0, 80);
      if (main && !opt.watch && !isHoliday(upcoming) && BUILTIN.includes(src.key) && src.key !== 'nclt' && !links.some((x) => x.date === upcoming)) {
        sum.canaries.push(`${src.name}: no list yet for ${upcoming}`);
        canary('cl:none:' + src.key, `${src.name}: no cause list found for ${upcoming}`, 'The court page showed no list for the next working day at the 21:00 run. The 23:00 and 06:30 runs look again.');
      }
      for (const x of links) {
        let row = db.prepare('SELECT * FROM cause_lists WHERE source=? AND ext_id=?').get(src.key, x.id);
        if (!row) { db.prepare('INSERT INTO cause_lists(source,ext_id,title,list_date,side,url,list_type) VALUES (?,?,?,?,?,?,?)').run(src.key, x.id, x.title, x.date, x.side, x.url, x.list_type); row = db.prepare('SELECT * FROM cause_lists WHERE source=? AND ext_id=?').get(src.key, x.id); sum.new++; }
        if (row.tries >= 6 && row.status !== 'done') continue;
        const bench = benchOfList(src, row), want = new Set([...w.keys()].filter((k) => k.startsWith(bench + '|')));
        if (!want.size) continue;                                            // nothing watched on this side / bench
        const file = path.join(TMP, 'l-' + row.id + '.pdf');
        try {
          if (!(await allowedByRobots(row.url).catch(() => true))) { sum.errors.push((row.title || row.url) + ': robots.txt disallows'); continue; }
          const r = await req(row.url, { ...(row.etag ? { 'If-None-Match': row.etag } : {}), ...(row.last_mod ? { 'If-Modified-Since': row.last_mod } : {}) });
          db.prepare("UPDATE cause_lists SET fetched_at=datetime('now') WHERE id=?").run(row.id);
          if (r.status === 304) { sum.unchanged++; continue; }
          if (!r.buf) throw new Error('HTTP ' + r.status);
          const hash = crypto.createHash('sha256').update(r.buf).digest('hex');
          db.prepare('UPDATE cause_lists SET etag=?, last_mod=? WHERE id=?').run(r.headers.get('etag') || null, r.headers.get('last-modified') || null, row.id);
          if (row.hash === hash && row.status === 'done') { sum.unchanged++; continue; }
          if (r.buf.slice(0, 4).toString() !== '%PDF') throw new Error('not a PDF');
          fs.writeFileSync(file, r.buf);
          const res = await readList(file, bench, want, advs.filter((x) => (w.get ? [...w.values()].some((arr) => arr.some((o) => o.tid === x.tid)) : false))); sum.read++;
          if (res.chars < 30 * Math.max(1, res.pages)) {
            canary('cl:scan:' + src.key + ':' + row.id, `${src.name}: a cause list has no readable text`, `${row.title || row.url} (${res.pages} pages) looks scanned; its cases could not be checked.`); sum.canaries.push((row.title || row.url) + ': no text');
            db.prepare("UPDATE cause_lists SET tries=tries+1, status='retry', note='no readable text (scanned?)', hash=?, pages=?, chars=? WHERE id=?").run(hash, res.pages, res.chars, row.id); continue;
          }
          if (res.pages >= 5 && res.patterns === 0) { canary('cl:nopat:' + src.key, `${src.name}: cause list with no case numbers`, `${row.title || row.url} has ${res.pages} pages but no case-number pattern was found. The list format may have changed.`); sum.canaries.push((row.title || row.url) + ': no case numbers'); }
          const n = record(row, src, res.found, w); sum.hits += n;
          if (res.possible.length) sum.possible = (sum.possible || 0) + recordPossible(row, src, res.possible);
          db.prepare("UPDATE cause_lists SET status='done', chars=?, hits=?, tries=tries+1, note=NULL, hash=?, pages=?, patterns=? WHERE id=?").run(res.chars, res.found.size, hash, res.pages, res.patterns, row.id);
        } catch (e) {
          db.prepare("UPDATE cause_lists SET tries=tries+1, status='retry', note=? WHERE id=?").run(String(e.message).slice(0, 200), row.id); sum.errors.push((x.title || x.url) + ': ' + e.message);
        } finally { try { fs.rmSync(file, { force: true }); } catch (e) { /* */ } }   // the PDF and its text are never kept
      }
    }
    if (!opt.quiet) digest(main); else EVENTS = new Map();
    sample();
    if (!opt.watch) AI.setS(0, 'cl_last', JSON.stringify({ at: new Date().toISOString(), why, ...sum }));
    return sum;
  } finally { busy = false; sweep(); }
}
// linked eCourts cases: only when the paid court-data service is on (Super Admin mode paid / both)
async function viaEcourts() {
  const E = require('./ecourts'); let n = 0;
  const rows = db.prepare("SELECT e.cnr, e.tenant_id, m.id mid FROM matter_ecourt e JOIN matters m ON m.id=e.matter_id WHERE m.status='open' AND e.cnr<>''").all();
  const byT = new Map(); for (const r of rows) { if (!E.on(r.tenant_id)) continue; if (!byT.has(r.tenant_id)) byT.set(r.tenant_id, []); byT.get(r.tenant_id).push({ cnr: r.cnr, mid: r.mid }); }
  for (const [t, list] of byT) {
    let r; try { r = await E.listing(t, list.slice(0, 100)); } catch (e) { continue; }
    for (const x of r) {
      const ins = db.prepare("INSERT OR IGNORE INTO cause_hits(tenant_id,matter_id,list_id,list_date,source,court_no,item_no,snippet,confidence) VALUES (?,?,0,?,'ecourts',?,?,?,'service')").run(t, x.mid, x.date, x.court, x.item, 'From the paid court-data service');
      if (!ins.changes) continue; n++;
      if (!db.prepare("SELECT 1 FROM hearings WHERE matter_id=? AND hearing_date=? AND source='causelist'").get(x.mid, x.date))
        db.prepare("INSERT INTO hearings(tenant_id,matter_id,hearing_date,purpose,next_date,source) VALUES (?,?,?,?,?,'causelist')").run(t, x.mid, x.date, 'Listed in cause list' + (x.court ? ', Court ' + x.court : '') + (x.item ? ', item ' + x.item : ''), x.date);
    }
  }
  return n;
}
// monthly sample for a human accuracy check: 10 random hits of the last month, shown to the Super Admin
function sample() {
  const mon = ymd(istNow()).slice(0, 7); if (AI.getS(0, 'cl_sample_month', '') === mon) return;
  const rows = db.prepare("SELECT h.list_date, h.source, h.court_no, h.item_no, h.snippet, m.case_no FROM cause_hits h JOIN matters m ON m.id=h.matter_id WHERE h.list_date>=date('now','-31 days') ORDER BY RANDOM() LIMIT 10").all();
  AI.setS(0, 'cl_sample', JSON.stringify({ month: mon, rows })); AI.setS(0, 'cl_sample_month', mon);
}

// A case was added, linked or its number/forum changed: backfill that case from today's and upcoming lists of its own court.
const pending = new Map();
function onCase(matterId) {
  clearTimeout(pending.get(matterId));
  pending.set(matterId, setTimeout(async () => {
    pending.delete(matterId);
    try {
      const m = db.prepare("SELECT id, tenant_id, title, file_no, forum, case_no FROM matters WHERE id=? AND status='open'").get(matterId);
      if (!m || !String(m.case_no || '').trim() || AI.getS(m.tenant_id, 'cl_auto', '1') !== '1') return;
      const watch = new Map();
      for (const src of sources()) { if (!forumOk(src, m.forum)) continue; const w = new Map(); for (const k of caseKeys(m.case_no)) w.set(keyStr(benchOfMatter(src, m, k.type), k), [{ tid: m.tenant_id, m }]); if (w.size) watch.set(src.key, w); }
      if (!watch.size) return;
      // lists already read are read again for this case (cleared hash), only today's and later ones
      for (const k of watch.keys()) db.prepare('UPDATE cause_lists SET hash=NULL, etag=NULL, last_mod=NULL WHERE source=? AND list_date>=?').run(k, ymd(istNow()));
      await runOnce('backfill', { watch, quiet: true });
    } catch (e) { console.error('causelist onCase', e.message); }
  }, 4000));
  if (pending.get(matterId).unref) pending.get(matterId).unref();
}

// ---- court display boards: during court hours, only for courts where a firm's case is listed today ----
// Super Admin setting cl_boards = [{ name, url, source, row }]: row is a pattern with two groups (court room, current item).
const BOARD_ROW = '(?:court|ct\\.?)\\s*(?:no\\.?|room)?\\s*[:.-]?\\s*(\\d{1,3})\\D{1,60}?(?:item|sl\\.?\\s*no\\.?|serial)?\\s*[:.-]?\\s*(\\d{1,4})\\b';
const boards = () => { try { return JSON.parse(AI.getS(0, 'cl_boards', '[]')).filter((b) => b && b.url && b.source); } catch (e) { return []; } };
function parseBoard(text, rowPat) {
  const out = new Map(); let re; try { re = new RegExp(rowPat || BOARD_ROW, 'gi'); } catch (e) { re = new RegExp(BOARD_ROW, 'gi'); }
  let m; while ((m = re.exec(String(text || '')))) { if (!out.has(String(+m[1]))) out.set(String(+m[1]), String(+m[2])); if (re.lastIndex === m.index) re.lastIndex++; }
  return out;
}
async function pollBoards() {
  const today = ymd(istNow()); if (isHoliday(today)) return 0;
  let n = 0;
  for (const b of boards()) {
    const hits = db.prepare("SELECT id, court_no FROM cause_hits WHERE source=? AND list_date=? AND TRIM(COALESCE(court_no,''))<>''").all(b.source, today);
    if (!hits.length) continue;                                          // nobody's case is listed in this court today
    try {
      if (!(await allowedByRobots(b.url).catch(() => true))) continue;
      const r = await req(b.url, {}, 1); if (!r.buf) continue;
      const now = parseBoard(strip(r.buf.toString('utf8')), b.row), at = new Date().toISOString().replace('T', ' ').slice(0, 16);
      const up = db.prepare('UPDATE cause_hits SET board_item=?, board_at=? WHERE id=?');
      db.transaction(() => { for (const h of hits) { const cur = now.get(String(+h.court_no)); if (cur) { up.run(cur, at, h.id); n++; } } })();
      if (!now.size) canary('cl:board:' + b.source, `${b.name || b.source}: display board shows no court/item pairs`, 'The board page was read but no court room and item could be found. Its layout may have changed.');
    } catch (e) { /* board unreachable: try at the next poll */ }
  }
  return n;
}

function startWorker() {
  sweep();
  let lastBoard = 0;
  const boardTick = async () => {
    const n = istNow(), mins = n.getUTCHours() * 60 + n.getUTCMinutes();
    if (mins < 10 * 60 + 15 || mins > 17 * 60 || Date.now() - lastBoard < 10 * 60e3) return;   // court hours, every 10 minutes
    lastBoard = Date.now(); try { await pollBoards(); } catch (e) { console.error('causelist board', e.message); }
  };
  const bt = setInterval(boardTick, 60 * 1000); bt.unref && bt.unref();
  const tick = async () => {
    const n = istNow(), day = ymd(n), mins = n.getUTCHours() * 60 + n.getUTCMinutes();
    const due = SLOTS.filter(([h, m]) => h * 60 + m <= mins && AI.getS(0, 'cl_slot_' + day + '_' + h + m, '') !== '1');
    if (!due.length) return;
    for (const [h, m] of due) AI.setS(0, 'cl_slot_' + day + '_' + h + m, '1');
    // owner 11.12.2026: the court sites refuse our server (403), so the lists are now read from the Mac mini's Chrome through
    // the Fetch Desk. The server-side fetch runs only if Super Admin turns cl_server_fetch on again.
    if (AI.getS(0, 'cl_server_fetch', '0') !== '1') return;
    const last = due.find(([h]) => h === 21) || due[due.length - 1];
    try { await runOnce('slot ' + last[0] + ':' + String(last[1]).padStart(2, '0')); } catch (e) { console.error('causelist', e.message); }
  };
  const t = setInterval(tick, 60 * 1000), f = setTimeout(tick, 90 * 1000); t.unref && t.unref(); f.unref && f.unref();
}

module.exports = (app) => {
  const T = (req) => req.user.tenant_id;
  const SA = L.need('superadmin');
  // upcoming and recent cause-list entries for this firm's cases
  app.get('/api/causelist/hits', L.office, (req, res) => {
    const f = app.locals.teamSql ? app.locals.teamSql(req) : { sql: '', args: [] };   // a restricted advocate sees only allotted cases
    res.json(db.prepare(`SELECT h.list_date, h.source, h.court_no, h.item_no, h.snippet, h.bench, h.list_type, h.stage, h.connected, h.confidence, h.board_item, h.board_at, m.id matter_id, m.title, m.file_no, m.case_no, l.side
      FROM cause_hits h JOIN matters m ON m.id=h.matter_id LEFT JOIN cause_lists l ON l.id=h.list_id
      WHERE h.tenant_id=? AND h.list_date>=date('now','-7 days')${f.sql} ORDER BY h.list_date DESC, m.title LIMIT 300`).all(T(req), ...f.args));
  });
  // possible matches by advocate name: shown for a person to confirm against a case, or dismiss. Never applied on their own.
  app.get('/api/causelist/possible', L.office, (req, res) => {
    res.json(db.prepare("SELECT id, list_date, source, advocate, line, room, item, status FROM cause_possible WHERE tenant_id=? AND status='open' AND list_date>=date('now','-3 days') ORDER BY list_date DESC, id LIMIT 200").all(T(req)));
  });
  app.post('/api/causelist/possible/:id', L.need('admin', 'advocate', 'staff'), (req, res) => {
    const p = db.prepare("SELECT * FROM cause_possible WHERE id=? AND tenant_id=? AND status='open'").get(L.int(req.params.id), T(req));
    if (!p) return res.status(404).json({ error: 'Not found.' });
    if (req.body.dismiss) { db.prepare("UPDATE cause_possible SET status='dismissed' WHERE id=?").run(p.id); return res.json({ ok: true }); }
    const m = db.prepare("SELECT id FROM matters WHERE id=? AND tenant_id=?").get(L.int(req.body.matter_id), T(req));
    if (!m || !p.list_date) return res.status(400).json({ error: 'Choose the case this line belongs to.' });
    db.transaction(() => {
      db.prepare("INSERT OR IGNORE INTO cause_hits(tenant_id,matter_id,list_id,list_date,source,court_no,item_no,snippet,confidence) VALUES (?,?,?,?,?,?,?,?,'confirmed')").run(T(req), m.id, p.list_id, p.list_date, p.source, p.room, p.item, p.line);
      if (!db.prepare("SELECT 1 FROM hearings WHERE matter_id=? AND hearing_date=? AND source='causelist'").get(m.id, p.list_date))
        db.prepare("INSERT INTO hearings(tenant_id,matter_id,hearing_date,purpose,next_date,source) VALUES (?,?,?,?,?,'causelist')").run(T(req), m.id, p.list_date, L.str('Listed in cause list (confirmed by name)' + (p.room ? ', Court ' + p.room : '') + (p.item ? ', item ' + p.item : ''), 250), p.list_date);
      db.prepare("UPDATE cause_possible SET status='confirmed', matter_id=? WHERE id=?").run(m.id, p.id);
    })();
    res.json({ ok: true });
  });
  app.get('/api/causelist/settings', L.office, (req, res) => res.json({ auto: AI.getS(T(req), 'cl_auto', '1') === '1', advocates: AI.getS(T(req), 'cl_advocates', '') }));
  app.put('/api/causelist/settings', L.need('admin'), (req, res) => {
    if (req.body.auto !== undefined) AI.setS(T(req), 'cl_auto', req.body.auto ? '1' : '0');
    if (req.body.advocates !== undefined) AI.setS(T(req), 'cl_advocates', L.str(String(req.body.advocates), 600));
    res.json({ ok: true });
  });
  app.put('/api/platform/causelist/boards', SA, (req, res) => {
    const arr = (Array.isArray(req.body.boards) ? req.body.boards : []).map((b) => ({ name: L.str(b.name, 80), url: L.str(b.url, 300), source: L.str(b.source, 60), row: L.str(b.row || '', 300) })).filter((b) => b.url && b.source && /^https?:\/\//.test(b.url));
    for (const b of arr) if (b.row) { try { new RegExp(b.row); } catch (e) { return res.status(400).json({ error: 'Bad row pattern for ' + (b.name || b.url) }); } }
    AI.setS(0, 'cl_boards', JSON.stringify(arr)); res.json({ ok: true, boards: arr.length });
  });
  app.get('/api/platform/causelist', SA, (req, res) => {
    let last = {}, smp = {}, hol = []; try { last = JSON.parse(AI.getS(0, 'cl_last', '{}')); } catch (e) { /* */ } try { smp = JSON.parse(AI.getS(0, 'cl_sample', '{}')); } catch (e) { /* */ } try { hol = JSON.parse(AI.getS(0, 'cl_holidays', '[]')); } catch (e) { /* */ }
    res.json({ last, sample: smp, holidays: hol, boards: boards(), slots: SLOTS.map(([h, m]) => h + ':' + String(m).padStart(2, '0')), sources: sources().map((s) => ({ name: s.name, index: s.index, link: s.link, must: s.must, forum: s.forum, builtin: BUILTIN.includes(s.key) })),
      lists: db.prepare('SELECT title, list_date, side, status, hits, tries, note, source, pages, fetched_at FROM cause_lists ORDER BY id DESC LIMIT 20').all() });
  });
  app.post('/api/platform/causelist/run', SA, async (req, res) => { res.json(await runOnce('manual').catch((e) => ({ errors: [e.message] }))); });
  app.put('/api/platform/causelist/holidays', SA, (req, res) => {
    const arr = (Array.isArray(req.body.holidays) ? req.body.holidays : String(req.body.holidays || '').split(/[\s,;]+/)).map((x) => parseDate(x)).filter(Boolean);
    AI.setS(0, 'cl_holidays', JSON.stringify([...new Set(arr)].sort())); res.json({ ok: true, holidays: arr.length });
  });
  app.put('/api/platform/causelist/sources', SA, (req, res) => {
    const arr = (Array.isArray(req.body.sources) ? req.body.sources : []).map((s) => ({ name: L.str(s.name, 80), index: L.str(s.index, 300), link: L.str(s.link, 200), must: L.str(s.must, 100), forum: L.str(s.forum, 150) })).filter((s) => s.name && s.index && s.link);
    for (const s of arr) { try { new RegExp(s.link); if (s.must) new RegExp(s.must); if (s.forum) new RegExp(s.forum); } catch (e) { return res.status(400).json({ error: 'Bad link pattern for ' + s.name }); } }
    AI.setS(0, 'cl_sources', JSON.stringify(arr)); res.json({ ok: true });
  });
};
Object.assign(module.exports, { pollBoards, parseBoard, advocates, onCase, startWorker, listLinks, caseKeys, keysIn, scanPage, readList, parseDate, lineHas, benchOfMatter, benchOfList, normType, runOnce, isHoliday, nextWorkingDay, allowedByRobots, watchlist, sources, record, recordPossible, digest, canary, istNow, ymd, TMP, sweep });
