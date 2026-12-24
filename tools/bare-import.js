#!/usr/bin/env node
'use strict';
// BARE ACT IMPORT (release 79y). Plain Node 18+, no packages, no AI. Runs on the Mac mini or on the VPS.
// It sends each Act text file to the portal's splitter and then asks the portal to publish every text that passed all the checks.
//
//   BARE_RELAY_KEY=<relay key>  node tools/bare-import.js --dir "<folder of .txt files>" [options]
//
// Options
//   --dir <folder>       folder holding the Act texts, one file per Act: <ShortName>.txt   (required)
//   --map <file>         short name -> register id. Default: tools/bare-import-map.json (799 Acts).
//                        A .json file ({"map":{"Limitation1963":"c1963-36"}} or a plain object) or the Acts index saved as .csv
//                        (needs the columns short_name, year, no; rows whose status is not "done" are left out).
//   --base <url>         portal address. Default: https://app.vakpatilabs.com  (on the VPS: http://127.0.0.1:3000)
//   --only a,b,c         send only these short names
//   --limit <n>          send at most n files
//   --no-publish         send and split only; do not publish
//   --publish-only       skip sending; only publish what is already waiting
//   --replace            let a held text already in the library be replaced (a verified text is never replaced)
//   --dry                show what would be sent and what would be published; change nothing
//   --log <file>         where to write the full result (default: ./bare-import-log.json)
//
// The relay key is read from the environment only (BARE_RELAY_KEY, or RELAY_KEY). It is never printed or written to the log.
// Safe to run again: an Act already published is skipped, a draft sent again is simply split again.
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const args = process.argv.slice(2);
const flag = (n) => args.includes('--' + n);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const die = (m) => { console.error('STOP: ' + m); process.exit(2); };

const KEY = String(process.env.BARE_RELAY_KEY || process.env.RELAY_KEY || '').trim();
const BASE = String(opt('base', 'https://app.vakpatilabs.com')).replace(/\/+$/, '');
const DIR = opt('dir', '');
const MAPF = opt('map', path.join(__dirname, 'bare-import-map.json'));
const LOG = opt('log', path.join(process.cwd(), 'bare-import-log.json'));
const DRY = flag('dry'), NOPUB = flag('no-publish'), PUBONLY = flag('publish-only'), REPLACE = flag('replace');
const ONLY = opt('only', '') ? new Set(opt('only', '').split(',').map((x) => x.trim()).filter(Boolean)) : null;
const LIMIT = parseInt(opt('limit', '0'), 10) || 0;
const OKSHORT = /^[A-Za-z0-9_-]{3,120}$/;

if (typeof fetch !== 'function') die('Node 18 or newer is needed.');
if (!KEY || KEY.length < 20) die('Set the relay key in the environment first: BARE_RELAY_KEY=...');
if (!PUBONLY && (!DIR || !fs.existsSync(DIR) || !fs.statSync(DIR).isDirectory())) die('Give the folder of Act text files with --dir.');

// ---- the mapping
function csvRows(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; continue; }
    if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
function loadMap(f) {
  if (!fs.existsSync(f)) die('Mapping file not found: ' + f);
  const raw = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
  const m = {};
  if (/\.csv$/i.test(f)) {
    const rows = csvRows(raw), head = (rows.shift() || []).map((h) => h.trim().toLowerCase());
    const ci = (n) => head.indexOf(n), s = ci('short_name'), y = ci('year'), n = ci('no'), st = ci('status');
    if (s < 0 || y < 0 || n < 0) die('The CSV needs the columns short_name, year and no.');
    for (const r of rows) {
      if (st >= 0 && String(r[st] || '').trim() !== 'done') continue;
      const sh = String(r[s] || '').trim(), yy = parseInt(r[y], 10), nn = parseInt(r[n], 10);
      if (OKSHORT.test(sh) && yy && nn) m[sh] = 'c' + yy + '-' + nn;
    }
  } else {
    let j; try { j = JSON.parse(raw); } catch (e) { die('The mapping file is not valid JSON.'); }
    const o = j && j.map && typeof j.map === 'object' ? j.map : j;
    for (const k of Object.keys(o || {})) if (OKSHORT.test(k) && typeof o[k] === 'string') m[k] = o[k];
  }
  if (!Object.keys(m).length) die('The mapping file has no usable rows.');
  return m;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(method, url, body, headers) {
  let last = null;
  for (let t = 0; t < 4; t++) {
    try {
      const r = await fetch(BASE + url, { method, body, headers: Object.assign({ 'x-relay-key': KEY, 'X-Requested-With': 'kcportal', accept: 'application/json' }, headers || {}), signal: AbortSignal.timeout(180000) });
      let j = null; try { j = await r.json(); } catch (e) { j = null; }
      if (r.status >= 500 || r.status === 429) { last = { status: r.status, j }; await sleep(2000 * (t + 1)); continue; }
      return { status: r.status, j };
    } catch (e) { last = { status: 0, j: { error: String(e.message || e) } }; await sleep(2000 * (t + 1)); }
  }
  return last;
}

(async () => {
  const out = { started: new Date().toISOString(), base: BASE, dry: DRY, sent: [], not_sent: [], publish: null };
  const count = { pass: 0, flagged: 0, already: 0, no_id: 0, error: 0 };
  if (!PUBONLY) {
    const map = loadMap(MAPF);
    let files = fs.readdirSync(DIR).filter((f) => /\.txt$/i.test(f)).sort();
    if (ONLY) files = files.filter((f) => ONLY.has(f.replace(/\.txt$/i, '')));
    if (LIMIT) files = files.slice(0, LIMIT);
    console.log(files.length + ' text file(s) in the folder; ' + Object.keys(map).length + ' Acts in the mapping.');
    let i = 0;
    for (const f of files) {
      i++;
      const short = f.replace(/\.txt$/i, ''), id = map[short];
      if (!OKSHORT.test(short)) { count.error++; out.not_sent.push({ short, why: 'file name not usable as a short name' }); continue; }
      if (!id) { count.no_id++; out.not_sent.push({ short, why: 'not in the mapping' }); continue; }
      let text; try { text = fs.readFileSync(path.join(DIR, f), 'utf8'); } catch (e) { count.error++; out.not_sent.push({ short, why: 'could not read the file: ' + e.code }); continue; }
      if (text.length < 500) { count.error++; out.not_sent.push({ short, why: 'text too short' }); continue; }
      if (Buffer.byteLength(text, 'utf8') > 3.9 * 1024 * 1024) { count.error++; out.not_sent.push({ short, why: 'over 3.9 MB; send it by hand in parts' }); continue; }
      if (DRY) { out.sent.push({ short, act_id: id, status: 'would send', chars: text.length }); continue; }
      const sha = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
      const r = await call('PUT', '/api/actsplit/source/' + encodeURIComponent(short), text, { 'content-type': 'text/plain; charset=utf-8', 'x-sha256': sha, 'x-act-id': id });
      if (r.status === 200 && r.j && r.j.ok) {
        if (r.j.status === 'draft-auto-pass') count.pass++; else count.flagged++;
        out.sent.push({ short, act_id: r.j.act_id, status: r.j.status, toc: r.j.toc, found: r.j.found, problems: (r.j.problems || []).slice(0, 3) });
      } else if (r.status === 409) { count.already++; out.sent.push({ short, act_id: id, status: 'already published' }); }
      else if (r.status === 401 || r.status === 403) { fs.writeFileSync(LOG, JSON.stringify(out, null, 1)); die('The portal refused the relay key (' + r.status + '). Nothing more was sent.'); }
      else { count.error++; out.not_sent.push({ short, why: 'portal answered ' + r.status + ': ' + String((r.j && r.j.error) || '').slice(0, 160) }); }
      if (i % 25 === 0) console.log('  ' + i + ' / ' + files.length + ' sent');
      await sleep(120);
    }
    console.log(DRY ? out.sent.length + ' file(s) would be sent; ' + count.no_id + ' not in the mapping.'
      : 'Sent. Passed every check: ' + count.pass + '. Held for review: ' + count.flagged + '. Already published: ' + count.already + '. Not in the mapping: ' + count.no_id + '. Errors: ' + count.error + '.');
  }
  if (!NOPUB) {
    const body = { dry: DRY, replace: REPLACE };
    if (ONLY) body.shorts = [...ONLY];
    const r = await call('POST', '/api/actsplit/publish-batch', JSON.stringify(body), { 'content-type': 'application/json' });
    if (r.status !== 200 || !r.j) { out.publish = { error: 'portal answered ' + r.status + ': ' + String((r.j && r.j.error) || '') }; console.log('Publish step failed: ' + out.publish.error); }
    else {
      out.publish = r.j;
      console.log((DRY ? 'Would publish: ' : 'Published: ') + r.j.published + ' Act(s), ' + r.j.sections + ' sections. Skipped: ' + (r.j.skipped_count || 0) + '. Failed: ' + r.j.failed.length + '.');
      if (r.j.state) console.log('Library now: ' + r.j.state.ready_acts + ' open (' + r.j.state.verified_acts + ' verified, ' + r.j.state.held_acts + ' update check pending), ' + r.j.state.off_acts + ' switched off; page ' + (r.j.state.live ? 'OPEN' : 'closed') + '.');
    }
  }
  out.count = count; out.finished = new Date().toISOString();
  try { fs.writeFileSync(LOG, JSON.stringify(out, null, 1)); console.log('Full result: ' + LOG); } catch (e) { console.log('Could not write the log file: ' + e.message); }
  process.exit(count.error || (out.publish && out.publish.error) ? 1 : 0);
})();
