'use strict';
// Fetch Desk (owner 11.12.2026): court and government sites refuse our server, so fetching is done from the Mac mini's
// Chrome by scheduled Claude sessions. The portal keeps the work queue; a session leases one item at a time
// (GET /api/fetchdesk/next), fetches it in Chrome, and posts the result straight from the source page to
// /api/fetchdesk/up/:id?lease=… (the lease token is the only credential for that one item, valid 30 minutes).
// What is kept: clear text only. No PDF is stored (a cause-list PDF is read and deleted at once), no publisher or
// source name is stored, and another publisher's headnote is kept only privately as reading material (ref_notes).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const D = require('../db'); const db = D.db;

const KINDS = ['landmark', 'act', 'bill', 'sez', 'causelist'];
const LEASE_MIN = 30;
const DIR = process.env.DESK_DIR || '/data/desk';

db.exec(`CREATE TABLE IF NOT EXISTS desk_items(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, ref TEXT NOT NULL, title TEXT NOT NULL,
  meta TEXT, priority INTEGER NOT NULL DEFAULT 10, status TEXT NOT NULL DEFAULT 'queued', lease TEXT, leased_at TEXT, tries INTEGER NOT NULL DEFAULT 0,
  note TEXT, result TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(kind, ref));
CREATE INDEX IF NOT EXISTS ix_desk_q ON desk_items(kind, status, priority DESC, id);
CREATE TABLE IF NOT EXISTS desk_texts(id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL, part TEXT, title TEXT, text TEXT NOT NULL,
  src_url TEXT, chars INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(item_id, part));`);

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const J = (s, d) => { try { return JSON.parse(s); } catch (e) { return d; } };

function add(kind, ref, title, meta = {}, priority = 10) {
  if (!KINDS.includes(kind) || !ref || !title) return false;
  return db.prepare('INSERT OR IGNORE INTO desk_items(kind,ref,title,meta,priority) VALUES (?,?,?,?,?)')
    .run(kind, String(ref).slice(0, 200), String(title).slice(0, 300), JSON.stringify(meta || {}), +priority || 10).changes > 0;
}

// a lease runs out after 30 minutes; an item tried 4 times without a result is parked as 'failed'
function lease(kind) {
  db.prepare(`UPDATE desk_items SET status='queued', lease=NULL WHERE status='leased' AND leased_at < datetime('now', '-${LEASE_MIN} minutes')`).run();
  db.prepare("UPDATE desk_items SET status='failed', note=COALESCE(note,'') || ' [4 tries]' WHERE status='queued' AND tries >= 4").run();
  const it = db.prepare("SELECT * FROM desk_items WHERE kind=? AND status='queued' ORDER BY priority DESC, id LIMIT 1").get(kind);
  if (!it) return null;
  const token = crypto.randomBytes(16).toString('hex');
  db.prepare("UPDATE desk_items SET status='leased', lease=?, leased_at=datetime('now'), tries=tries+1, updated_at=datetime('now') WHERE id=?").run(token, it.id);
  return { ...it, lease: token, meta: J(it.meta, {}) };
}

// the lease token is the credential for an upload; it must match and still be current
function byLease(id, token) {
  const it = db.prepare('SELECT * FROM desk_items WHERE id=?').get(+id);
  if (!it || !token || it.status !== 'leased' || !it.lease || it.lease.length !== String(token).length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(it.lease), Buffer.from(String(token)))) return null;
  if (db.prepare(`SELECT 1 FROM desk_items WHERE id=? AND leased_at < datetime('now', '-${LEASE_MIN} minutes')`).get(it.id)) return null;
  db.prepare("UPDATE desk_items SET leased_at=datetime('now') WHERE id=?").run(it.id);      // every upload keeps the lease alive
  return { ...it, meta: J(it.meta, {}) };
}

function finish(id, status, note, result) {
  db.prepare("UPDATE desk_items SET status=?, note=?, result=COALESCE(?, result), lease=NULL, updated_at=datetime('now') WHERE id=?")
    .run(status, note ? String(note).slice(0, 500) : null, result === undefined ? null : JSON.stringify(result), +id);
}

function counts() {
  const out = {}; for (const k of KINDS) out[k] = {};
  for (const r of db.prepare('SELECT kind, status, count(*) n FROM desk_items GROUP BY kind, status').all()) (out[r.kind] = out[r.kind] || {})[r.status] = r.n;
  return out;
}

function putText(itemId, part, title, text, srcUrl) {
  const t = String(text || '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
  db.prepare('INSERT OR REPLACE INTO desk_texts(item_id,part,title,text,src_url,chars) VALUES (?,?,?,?,?,?)')
    .run(+itemId, String(part || 'main').slice(0, 120), String(title || '').slice(0, 300), t, String(srcUrl || '').slice(0, 500), t.length);
  return t.length;
}

// ---- judgment pages: header, the publisher's editorial sections, then the court's own text ----
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function isoDate(s) {
  s = String(s || '').trim(); let m;
  if ((m = s.match(/(\d{1,2})[\s.-]+([A-Za-z]{3,9})[\s.,-]+(\d{4})/))) { const mo = MONTHS[m[2].slice(0, 3).toLowerCase()]; if (mo) return `${m[3]}-${String(mo).padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  if ((m = s.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/))) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if ((m = s.match(/(\d{4})-(\d{2})-(\d{2})/))) return m[0];
  return '';
}
const PUB = /legal\s*eagle|capital\s*law\s*infotech|manupatra|scc\s*online|indian\s*kanoon|lexis|westlaw|casemine/i;
const UI = /^(Show Background Facts.*|Advocates|Acts Referred|Cases Cited|Back to Results.*|Overruled By|Sections|AI|Translate|Case Builder|Rate this result.*)$/i;
// split a page's text (document.body.innerText) into header fields, the editorial part (kept privately) and the court's text
function parsePage(page) {
  const L = String(page || '').replace(/\r\n?/g, '\n').split('\n');
  const courtAt = L.findIndex((l) => /^\s*IN THE (SUPREME COURT OF INDIA|HIGH COURT\b.*)$/i.test(l.trim()) || /^\s*(SUPREME COURT OF INDIA|HIGH COURT OF [A-Z ]+|[A-Z ]+ HIGH COURT)\s*$/.test(l.trim()));
  if (courtAt < 0) return { error: 'court line not found' };
  const startAt = L.findIndex((l, i) => i > courtAt && /^\s*(JUDGMENT|JUDGEMENT|ORDER|JUDGMENT ORDER|J U D G M E N T|O R D E R)\s*:?\s*$/i.test(l.trim()));
  if (startAt < 0) return { error: 'judgment start not found' };
  const head = L.slice(courtAt, Math.min(startAt, courtAt + 40));
  const f = { court_line: L[courtAt].trim(), citations: [], bench: '', case_no: '', date: '', parties: '' };
  const hj = head.join('\n');
  let m;
  if ((m = hj.match(/Equivalent Citations?\s*:\s*([^\n]+)/i))) f.citations = m[1].split(/\s*[:;]\s*(?=\d{4}\b|\()/).map((x) => x.trim()).filter((x) => x && !PUB.test(x));
  if ((m = hj.match(/\[\s*Before\s*:\s*([^\]]+)\]/i))) f.bench = m[1].replace(/\s+/g, ' ').trim();
  if ((m = hj.match(/Case No\.?\s*:\s*([^\n]+)/i))) f.case_no = m[1].trim();
  if ((m = hj.match(/Date of (?:Decision|Judgment|Order)\s*:\s*([^\n]+)/i))) f.date = isoDate(m[1]);
  const vs = head.findIndex((l) => /^\s*(vs?\.?|versus)\s*$/i.test(l.trim()));
  if (vs > 0) {
    const a = []; for (let i = vs - 1; i > 0 && a.length < 3; i--) { const t = head[i].trim(); if (!t || /\]|citation|before|^in the/i.test(t)) break; a.unshift(t); }
    const b = []; for (let i = vs + 1; i < head.length && b.length < 3; i++) { const t = head[i].trim(); if (!t || /case no|date of/i.test(t)) break; b.push(t); }
    if (a.length && b.length) f.parties = a.join(' ') + ' v. ' + b.join(' ');
  }
  // editorial part (issue, law points, headnotes, held, facts, contentions, disposition, notes): private reading only
  const issues = []; L.forEach((l, i) => { if (/^\s*ISSUE FOR CONSIDERATION\s*$/i.test(l.trim())) issues.push(i); });
  const edFrom = issues.find((i) => i > courtAt) ?? -1;
  const ref = edFrom > 0 ? L.slice(edFrom, startAt).filter((l) => !UI.test(l.trim()) && !PUB.test(l)).join('\n').trim() : '';
  // the court's text: after the start line, up to the site footer; editorial footnotes ("- Ed.") and publisher lines dropped
  let end = L.length; for (let i = startAt + 1; i < L.length; i++) if (/^\s*©|^\s*\(c\)\s*\d{4}/i.test(L[i]) || (/^\s*AI\s*$/.test(L[i]) && /^\s*©/.test(L[i + 1] || ''))) { end = i; break; }
  const text = L.slice(startAt + 1, end).filter((l) => !/-\s*Ed\.?\s*$/.test(l.trim()) && !PUB.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { ...f, ref_note: ref, text };
}

// court name on the page -> engine court code
function courtCode(line, courts) {
  const s = String(line || '').toUpperCase();
  if (/SUPREME COURT/.test(s)) return 'SC';
  const words = (s.match(/HIGH COURT (?:OF|AT) ([A-Z ]+)/) || s.match(/([A-Z]+)\s+HIGH COURT/) || [])[1];
  if (!words) return '';
  const w = words.trim().split(/\s+/)[0];
  const c = (courts || []).find((x) => new RegExp('\\b' + w + '\\b', 'i').test(x.name || '') && /high court/i.test(x.name || ''));
  return c ? String(c.code || c.folder || '').replace(/^kn/, '') : '';
}

// ---- files shared with the engine job (host: /opt/kcportal/data/desk) ----
function appendJsonl(name, obj) { fs.mkdirSync(DIR, { recursive: true }); fs.appendFileSync(path.join(DIR, name), JSON.stringify(obj) + '\n'); }

// seed-<kind>.jsonl dropped into the folder are imported once, then renamed .done
function importSeeds() {
  let n = 0; let files = [];
  try { files = fs.readdirSync(DIR).filter((f) => /^seed-[a-z]+.*\.jsonl$/.test(f)); } catch (e) { return 0; }
  for (const f of files) {
    const kind = f.match(/^seed-([a-z]+)/)[1]; if (!KINDS.includes(kind)) continue;
    const rows = fs.readFileSync(path.join(DIR, f), 'utf8').split('\n').filter(Boolean).map((l) => J(l, null)).filter(Boolean);
    db.transaction(() => { for (const r of rows) if (add(kind, r.ref, r.title, r.meta || {}, r.priority || 10)) n++; })();
    fs.renameSync(path.join(DIR, f), path.join(DIR, f + '.done'));
  }
  return n;
}

// resolved.jsonl, written by the engine job once a fetched judgment has its id: queue our headnote, keep their note privately
function applyResolved() {
  const file = path.join(DIR, 'resolved.jsonl'); if (!fs.existsSync(file)) return 0;
  const AI = require('../aicore'); const off = +AI.getS(0, 'desk_resolved_off', '0') || 0;
  const buf = fs.readFileSync(file, 'utf8'); if (buf.length <= off) return 0;
  const HN = require('./headnote'); let n = 0;
  for (const l of buf.slice(off).split('\n').filter(Boolean)) {
    const r = J(l, null); if (!r || !r.item || !r.folder || !r.doc_id) continue;
    const it = db.prepare('SELECT * FROM desk_items WHERE id=?').get(+r.item); if (!it) continue;
    const res = J(it.result, {});
    if (res.ref_note) HN.refPut(r.folder, r.doc_id, res.ref_note);
    HN.enqueue(r.folder, String(r.doc_id), 10);
    finish(it.id, 'done', `stored as ${r.folder} ${r.doc_id}`, { ...res, ref_note: undefined, folder: r.folder, doc_id: r.doc_id }); n++;
  }
  AI.setS(0, 'desk_resolved_off', String(buf.length));
  return n;
}

module.exports = { KINDS, DIR, add, lease, byLease, finish, counts, putText, parsePage, courtCode, isoDate, appendJsonl, importSeeds, applyResolved, PUB };
