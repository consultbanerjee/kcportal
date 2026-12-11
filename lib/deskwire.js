'use strict';
// Fetch Desk -> Books wiring (owner 11.12.2026, "build it"). Texts fetched from the Mac mini (desk_texts) are put where the
// reader sees them:
//   Bills  -> the engine's Bills store (clauses, Statement of Objects and Reasons, memoranda) via texts/<item>.json
//   Acts   -> the engine's statute library (Act text and sections; West Bengal Acts index as names) via texts/<item>.json
//   SEZ    -> the SEZ law set (lawset_add overlay): rule-amendment notifications with footnotes on the rules they amend,
//             Instruction 113, CBIC GST / Customs circulars, FTP / HBP / FEMA papers, and the DESH Bill marked "not in force".
// The engine job (tools/engine/desk.sh) copies each texts/<item>.json to Google Drive first (master copy), applies it, and
// writes texts-done.jsonl; the portal then marks the item wired and drops its desk_texts rows (server-space rule).
// Text too thin to use (a scanned PDF) goes to the conversion queue (convert.jsonl) and shows on the Fetch Desk screen.
// Clear text only; no source or publisher name is kept in what readers see.
const fs = require('fs');
const path = require('path');
const D = require('../db'); const db = D.db;
const FD = require('./fetchdesk');

db.exec(`CREATE TABLE IF NOT EXISTS lawset_add(set_id TEXT NOT NULL, tab TEXT NOT NULL, key TEXT NOT NULL, data TEXT NOT NULL,
  item_id INTEGER, added_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(set_id, tab, key));
CREATE TABLE IF NOT EXISTS desk_convert(item_id INTEGER PRIMARY KEY, kind TEXT, title TEXT, reason TEXT, url TEXT, status TEXT NOT NULL DEFAULT 'pending',
  added_at TEXT DEFAULT CURRENT_TIMESTAMP, done_at TEXT);`);

const J = (s, d) => { try { return JSON.parse(s); } catch (e) { return d; } };
const MIN_CHARS = 1000;                    // less than this from a whole item means the source was a scan
let VER = 0;                                // bumped whenever the overlay changes (lawsets.js caches by it)

// ---------------------------------------------------------------- helpers
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function firstDate(t) {
  const s = String(t || '').slice(0, 3000); let m;
  if ((m = s.match(/(\d{1,2})(?:st|nd|rd|th)?\s+(?:day of\s+)?(January|February|March|April|May|June|July|August|September|October|November|December),?\s+(\d{4})/i)))
    return `${m[3]}-${String(MON[m[2].slice(0, 3).toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if ((m = s.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/))) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}
const gsr = (t) => ((String(t || '').match(/\b(G\.?\s?S\.?\s?R\.?|S\.?\s?O\.?)\s*(\d{1,5}\s*\(E\))/i) || []));
const number = (t) => { const m = gsr(t); return m[0] ? m[1].replace(/\s|\./g, '').replace(/^GSR$/i, 'G.S.R.').replace(/^SO$/i, 'S.O.') + ' ' + m[2].replace(/\s+/g, '') : ''; };
function paras(text) {
  const t = String(text || '').replace(/\r\n?/g, '\n').trim();
  const blocks = /\n\s*\n/.test(t) ? t.split(/\n\s*\n+/) : t.split('\n');
  return blocks.map((b) => b.replace(/\s*\n\s*/g, ' ').replace(/[ \t]{2,}/g, ' ').trim()).filter(Boolean)
    .map((x) => ({ k: /^Provided\b/.test(x) ? 'proviso' : /^Explanation\b/i.test(x) ? 'expl' : /^\((?:[a-z]{1,3}|[ivx]+)\)/.test(x) ? 'cl' : 'p', t: x }));
}
const lines = (text) => paras(text).map((p) => p.t);
function itemParts(id) { return db.prepare('SELECT part, title, text, chars FROM desk_texts WHERE item_id=? ORDER BY id').all(+id); }

// ---------------------------------------------------------------- conversion queue
function toConvert(it, reason, url) {
  db.prepare('INSERT OR REPLACE INTO desk_convert(item_id,kind,title,reason,url,status) VALUES(?,?,?,?,?,\'pending\')').run(it.id, it.kind, it.title, String(reason || '').slice(0, 300), String(url || '').slice(0, 500));
  FD.appendJsonl('convert.jsonl', { item: it.id, kind: it.kind, title: it.title, reason, url: url || '' });
  FD.finish(it.id, 'convert', 'needs conversion: ' + String(reason || '').slice(0, 200));
}
function convertList(status) {
  return db.prepare('SELECT * FROM desk_convert WHERE status=? ORDER BY added_at DESC LIMIT 500').all(status || 'pending');
}

// ---------------------------------------------------------------- SEZ overlay
function put(set, tab, key, data, itemId) {
  db.prepare('INSERT OR REPLACE INTO lawset_add(set_id,tab,key,data,item_id) VALUES(?,?,?,?,?)').run(set, tab, key, JSON.stringify(data), itemId || null); VER++;
}
const DOCKIND = {
  'sez-rules-2006-original': 'SEZ Rules, 2006 - text as originally notified', 'sez-ftp-chapter': 'Foreign Trade Policy - provisions on SEZ / EOU',
  'sez-hbp-provisions': 'Handbook of Procedures - provisions on SEZ', 'sez-fema-rbi': 'FEMA / RBI - provisions for SEZ units', 'sez-desh-bill': 'Bill - not in force',
};
function sezApply(it, parts) {
  const ref = it.ref; let n = 0;
  for (const p of parts) {
    const key = it.id + ':' + p.part, title = (p.title && p.title !== it.title ? p.title : it.title).replace(/\s+/g, ' ').trim();
    if (ref === 'sez-rules-amendments-2009-2026') {
      const no = number(p.text) || title, date = firstDate(p.text);
      put('sez', 'notifications', key, { id: 'd' + it.id + '-' + p.part.replace(/[^\w-]/g, ''), number: no, date, kind: 'Amendment rules', under: 'Section 55',
        subject: (p.text.match(/Special Economic Zones?\s*\((?:[^)]*\s)?Amendment\)\s*Rules?,?\s*\d{4}/i) || [title])[0].replace(/\s+/g, ' '), text: lines(p.text), effect: '' }, it.id);
      // footnote on every rule the notification amends ("in rule 5", "for rule 11A", "after rule 76")
      const hit = new Set(); for (const m of String(p.text).matchAll(/\b(?:in|for|after|before|of)\s+rule\s+(\d{1,3}[A-Z]{0,2})\b/gi)) hit.add(m[1].toUpperCase());
      for (const r of hit) put('sez', 'rulenote', r + ':' + key, { rule: r, note: `Amended by ${no || 'notification'}${date ? ' dated ' + date.split('-').reverse().join('.') : ''} (see Notifications).` }, it.id);
    } else if (ref === 'sez-instruction-113') {
      put('sez', 'circulars', 'Instruction No. 113', { id: 'c113', number: 'Instruction No. 113', date: firstDate(p.text), kind: 'Department of Commerce — instruction', subject: title.replace(/^SEZ\s+/i, ''), status: '', text: lines(p.text), text_quality: 'ok' }, it.id);
    } else if (ref === 'sez-gst-circulars' || ref === 'sez-customs-circulars') {
      const no = (p.text.match(/Circular\s+No\.?\s*[\w./-]+/i) || p.text.match(/Notification\s+No\.?\s*[\w./()-]+/i) || [number(p.text) || title])[0].replace(/\s+/g, ' ');
      put('sez', 'circulars', key, { id: 'g' + it.id + '-' + p.part.replace(/[^\w-]/g, ''), number: no, date: firstDate(p.text), kind: ref === 'sez-gst-circulars' ? 'CBIC — GST' : 'CBIC — Customs', subject: title, status: '', text: lines(p.text), text_quality: 'ok' }, it.id);
    } else {
      put('sez', 'docs', key, { id: 'k' + it.id + '-' + p.part.replace(/[^\w-]/g, ''), title: ref === 'sez-desh-bill' ? title.replace(/\s*\(mark[^)]*\)/i, '') : title, kind: DOCKIND[ref] || 'Paper', date: firstDate(p.text), status: ref === 'sez-desh-bill' ? 'Bill — not in force' : '', paras: paras(p.text) }, it.id);
    }
    n++;
  }
  return n;
}
// the overlay merged into a law set (lawsets.js calls this; result cached per set and overlay version)
const CACHE = new Map();
function merged(s) {
  const c = CACHE.get(s.id); if (c && c.ver === VER && c.base === s) return c.out;
  const rows = db.prepare('SELECT tab, key, data FROM lawset_add WHERE set_id=? ORDER BY added_at, key').all(s.id);
  if (!rows.length) { CACHE.set(s.id, { ver: VER, base: s, out: s }); return s; }
  const o = { ...s, notifications: [...(s.notifications || [])], circulars: [...(s.circulars || [])], docs: [...(s.docs || [])] };
  if (s.rules) o.rules = { ...s.rules, rules: (s.rules.rules || []).map((r) => ({ ...r, notes: [...(r.notes || [])] })) };
  for (const r of rows) {
    const d = J(r.data, null); if (!d) continue;
    if (r.tab === 'notifications') o.notifications.push(d);
    else if (r.tab === 'circulars') { const i = o.circulars.findIndex((x) => x.number === d.number); if (i >= 0) o.circulars[i] = { ...o.circulars[i], ...d, id: o.circulars[i].id }; else o.circulars.push(d); }
    else if (r.tab === 'docs') o.docs.push(d);
    else if (r.tab === 'rulenote' && o.rules) { const ru = o.rules.rules.find((x) => String(x.no).toUpperCase() === d.rule); if (ru && !ru.notes.includes(d.note)) ru.notes.push(d.note); }
  }
  o.notifications.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  CACHE.set(s.id, { ver: VER, base: s, out: o });
  return o;
}

// ---------------------------------------------------------------- hand-over when an item is finished
// called by routes/fetchdesk.js on step=done for act / bill / sez; returns what was done
function onDone(it) {
  const parts = itemParts(it.id); const chars = parts.reduce((a, p) => a + (p.chars || 0), 0);
  if (!parts.length) return { wired: false, why: 'nothing posted' };
  if (chars < MIN_CHARS && it.ref !== 'act-west-bengal-acts-index') { toConvert(it, `only ${chars} characters read (scanned or image PDF)`, (it.meta && it.meta.sources) || ''); return { wired: false, convert: true, chars }; }
  if (it.kind === 'sez') { const n = sezApply(it, parts); FD.finish(it.id, 'done', `${n} part(s) added to the SEZ law set`, { wired: 'lawset:sez', parts: n }); return { wired: 'lawset:sez', parts: n }; }
  // Acts and Bills go to the engine: one file per item, picked up by tools/engine/desk.sh (Drive copy first)
  const dir = path.join(FD.DIR, 'texts'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, it.id + '.json'), JSON.stringify({ item: it.id, kind: it.kind, ref: it.ref, title: it.title, meta: it.meta || {}, parts }));
  FD.finish(it.id, 'wiring', `${parts.length} part(s), ${chars} characters; waiting for the engine`);
  return { wired: 'engine', parts: parts.length, chars };
}

// engine results (texts-done.jsonl): mark the item, drop its server copy of the text (master copy is on Drive and in the engine)
function applyTextResults() {
  const file = path.join(FD.DIR, 'texts-done.jsonl'); if (!fs.existsSync(file)) return 0;
  const AI = require('../aicore'); const off = +AI.getS(0, 'desk_texts_off', '0') || 0;
  const buf = fs.readFileSync(file, 'utf8'); if (buf.length <= off) return 0;
  let n = 0;
  for (const l of buf.slice(off).split('\n').filter(Boolean)) {
    const r = J(l, null); if (!r || !r.item) continue;
    const it = db.prepare('SELECT * FROM desk_items WHERE id=?').get(+r.item); if (!it) continue;
    if (r.convert) { toConvert({ ...it, meta: J(it.meta, {}) }, r.note || 'text not usable', r.url || ''); n++; continue; }
    if (r.ok) { FD.finish(it.id, 'done', r.note || 'stored', { wired: r.target || 'engine' }); if (r.drive) db.prepare('DELETE FROM desk_texts WHERE item_id=?').run(it.id); }
    else FD.finish(it.id, 'failed', 'engine: ' + String(r.note || 'not stored').slice(0, 300));
    n++;
  }
  AI.setS(0, 'desk_texts_off', String(buf.length));
  return n;
}

module.exports = { onDone, applyTextResults, merged, convertList, toConvert, sezApply, paras, number, firstDate, ver: () => VER };
