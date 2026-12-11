'use strict';
// LAW MAP (owner 11.12.2026): LLB subject -> bare Acts -> the exact bare Act -> each section's notes -> the judgments.
// Repealed Acts are kept and tagged; every repeal is linked both ways (new Act -> "Repeals", old Act -> "Repealed by"),
// taken from the repeal and savings section of the new Act. Old and new sections are linked both ways where a
// correspondence table exists (IPC <-> BNS, CrPC <-> BNSS, Evidence Act <-> BSA).
// The Acts, their text and the section -> judgment links live in the judgment engine; this file keeps only the map
// (keyed by Act name + year, so it survives an engine rebuild), the notes, and a cache of the engine's Act ids.
const D = require('../db'); const db = D.db;
const SEED = require('../routes/lawmap_seed.json');

db.exec(`CREATE TABLE IF NOT EXISTS lm_meta(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS lm_subjects(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS lm_acts(akey TEXT PRIMARY KEY, name TEXT NOT NULL, year INTEGER, act_id INTEGER, status TEXT, ename TEXT, resolved_at TEXT);
CREATE TABLE IF NOT EXISTS lm_subject_acts(subject_id INTEGER NOT NULL, akey TEXT NOT NULL, src TEXT NOT NULL DEFAULT 'seed', PRIMARY KEY(subject_id, akey));
CREATE TABLE IF NOT EXISTS lm_repeals(new_key TEXT NOT NULL, old_key TEXT NOT NULL, section TEXT, savings TEXT, wef TEXT, status TEXT NOT NULL DEFAULT 'in_force', note TEXT, PRIMARY KEY(new_key, old_key));
CREATE TABLE IF NOT EXISTS lm_xwalk(old_key TEXT NOT NULL, old_num TEXT NOT NULL, new_key TEXT NOT NULL, new_num TEXT NOT NULL, PRIMARY KEY(old_key, old_num, new_key, new_num));
CREATE INDEX IF NOT EXISTS ix_lmx_new ON lm_xwalk(new_key, new_num);
CREATE TABLE IF NOT EXISTS lm_notes(id INTEGER PRIMARY KEY AUTOINCREMENT, akey TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 's', num TEXT NOT NULL, body TEXT NOT NULL,
  author TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_lmn ON lm_notes(akey, kind, num);`);

// ---- names: "The Code on Wages, 2019" and "Code on Wages Act" (2019) give the same key
const base = (n) => String(n || '').toLowerCase().replace(/[’‘]/g, "'").replace(/,?\s*\b(1[6-9]|20)\d\d\b\.?/g, ' ').replace(/\(\s*\d+\s*of\s*\d+\s*\)/g, ' ')
  .replace(/\b(the|act|acts)\b/g, ' ').replace(/[^a-z0-9]+/g, '');
const keyOf = (name, year) => base(name) + '|' + (parseInt(year, 10) || 0);
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

function ensureAct(name, year) {
  const k = keyOf(name, year);
  db.prepare('INSERT OR IGNORE INTO lm_acts(akey,name,year) VALUES (?,?,?)').run(k, String(name), parseInt(year, 10) || null);
  return k;
}
function subjectId(name) {
  db.prepare('INSERT OR IGNORE INTO lm_subjects(name) VALUES (?)').run(String(name));
  return db.prepare('SELECT id FROM lm_subjects WHERE name=?').get(String(name)).id;
}

// ---- seed (re-applied when its version changes; admin changes, marked src='admin', are kept)
function loadSeed(seed = SEED) {
  const have = (db.prepare("SELECT v FROM lm_meta WHERE k='seed'").get() || {}).v;
  if (have === seed.version) return false;
  db.transaction(() => {
    db.prepare("DELETE FROM lm_subject_acts WHERE src='seed'").run();
    for (const s of seed.subjects) subjectId(s);
    const ins = db.prepare("INSERT OR IGNORE INTO lm_subject_acts(subject_id,akey,src) VALUES (?,?,'seed')");
    for (const [name, year, subs] of seed.map) { const k = ensureAct(name, year); for (const s of subs) ins.run(subjectId(s), k); }
    db.prepare('DELETE FROM lm_repeals').run();
    const rp = db.prepare('INSERT OR REPLACE INTO lm_repeals(new_key,old_key,section,savings,wef,status,note) VALUES (?,?,?,?,?,?,?)');
    for (const r of seed.repeals) rp.run(ensureAct(r.new, r.new_year), ensureAct(r.old, r.old_year), r.section || null, r.savings || null, r.wef || null, r.status || 'in_force', r.note || null);
    db.prepare('DELETE FROM lm_xwalk').run();
    const xw = db.prepare('INSERT OR IGNORE INTO lm_xwalk(old_key,old_num,new_key,new_num) VALUES (?,?,?,?)');
    for (const x of seed.xwalk) { const o = ensureAct(x.old[0], x.old[1]), n = ensureAct(x.new[0], x.new[1]); for (const [a, b] of x.pairs) xw.run(o, String(a).toLowerCase(), n, String(b).toLowerCase()); }
    db.prepare("INSERT OR REPLACE INTO lm_meta(k,v) VALUES ('seed',?)").run(seed.version);
  })();
  return true;
}

// ---- the judgment engine (Acts, text, section -> judgment links)
const BASE = () => String(process.env.KC_ENGINE_URL || process.env.ENGINE_URL || 'http://vlengine:3210').replace(/\/+$/, '');
let fetchImpl = (u, o) => fetch(u, o);
async function engine(path, qs) {
  const u = BASE() + path + (qs ? '?' + new URLSearchParams(qs).toString() : '');
  const r = await fetchImpl(u, { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json', 'x-api-key': process.env.KC_ENGINE_TOKEN || process.env.ENGINE_TOKEN || process.env.KC_API_KEY || '' } });
  if (r.status === 404) return null;
  if (!r.ok) { const e = new Error('The statutes database answered ' + r.status + '.'); e.status = 502; throw e; }
  return r.json();
}
let central = null; // { at, byKey: Map(akey -> {id,status,name}) }
async function centralList() {
  if (central && Date.now() - central.at < 30 * 60000) return central;
  const j = await engine('/v2/acts', { central: '1', limit: 1000 });
  const m = new Map(); for (const a of (j && j.acts) || []) m.set(keyOf(a.name, a.year), { id: a.act_id, status: a.status, name: a.name, year: a.year });
  central = { at: Date.now(), byKey: m }; return central;
}
const sameName = (a, b) => base(a) === base(b);
// find the engine's Act id for one map entry (central list first, then a name search; year may differ by one)
async function resolve(akey, force) {
  const row = db.prepare('SELECT * FROM lm_acts WHERE akey=?').get(akey); if (!row) return null;
  if (!force && row.resolved_at && (row.act_id || Date.now() - Date.parse(row.resolved_at + 'Z') < 864e5)) return row;
  let hit = null;
  try {
    const c = await centralList();
    hit = c.byKey.get(akey) || c.byKey.get(keyOf(row.name, row.year - 1)) || c.byKey.get(keyOf(row.name, row.year + 1)) || null;
    if (!hit) {
      const j = await engine('/v2/acts', { q: row.name.replace(/\s+act$/i, ''), limit: 20 });
      const xs = ((j && j.acts) || []).filter((a) => sameName(a.name, row.name) && (!row.year || !a.year || Math.abs(a.year - row.year) <= 1));
      if (xs[0]) hit = { id: xs[0].act_id, status: xs[0].status, name: xs[0].name };
    }
  } catch (e) { return row; } // engine away: keep what we had, try again later
  db.prepare('UPDATE lm_acts SET act_id=?, status=?, ename=?, resolved_at=? WHERE akey=?').run(hit ? hit.id : null, hit ? hit.status : null, hit ? hit.name : null, now(), akey);
  return db.prepare('SELECT * FROM lm_acts WHERE akey=?').get(akey);
}
async function resolveMany(keys) { const out = new Map(); for (const k of keys) out.set(k, await resolve(k)); return out; }
// akey for an engine Act id (from the cache, else from the engine)
async function keyForId(id) {
  const r = db.prepare('SELECT akey FROM lm_acts WHERE act_id=?').get(+id); if (r) return r.akey;
  const j = await engine('/v2/act/' + (+id)); if (!j || !j.act) return null;
  const k = keyOf(j.act.name, j.act.year);
  db.prepare('INSERT OR IGNORE INTO lm_acts(akey,name,year) VALUES (?,?,?)').run(k, j.act.name, j.act.year || null);
  db.prepare('UPDATE lm_acts SET act_id=?, status=?, ename=?, resolved_at=? WHERE akey=?').run(+id, j.act.status || null, j.act.name, now(), k);
  return k;
}

const today = () => { const d = new Date(Date.now() + 5.5 * 3600e3); return d.toISOString().slice(0, 10); };
const isoOf = (dmy) => { const m = String(dmy || '').match(/^(\d\d)\.(\d\d)\.(\d{4})$/); return m ? m[3] + '-' + m[2] + '-' + m[1] : ''; };
// a repeal counts once it is in force and its date has come
const effective = (r) => r.status === 'in_force' && (!r.wef || isoOf(r.wef) <= today());
function repealedBy(akey) { return db.prepare('SELECT * FROM lm_repeals WHERE old_key=?').all(akey); }
function repealsOf(akey) { return db.prepare('SELECT * FROM lm_repeals WHERE new_key=?').all(akey); }
// status shown in Vakpati: the map's repeal links override the engine's own status
function statusOf(akey, engineStatus) {
  if (repealedBy(akey).some(effective)) return 'repealed';
  return engineStatus || 'in_force';
}
const actOut = (row) => row && ({ id: row.act_id || null, name: row.ename || row.name, year: row.year, akey: row.akey });

// ---- subjects
function subjects() {
  return db.prepare(`SELECT s.id, s.name, count(sa.akey) n FROM lm_subjects s LEFT JOIN lm_subject_acts sa ON sa.subject_id=s.id GROUP BY s.id ORDER BY s.name`).all();
}
// the Acts of one subject; an Act repealed by one of them is listed too, so old law stays reachable
async function subjectActs(id, filter) {
  const s = db.prepare('SELECT * FROM lm_subjects WHERE id=?').get(+id); if (!s) return null;
  const keys = db.prepare('SELECT akey FROM lm_subject_acts WHERE subject_id=?').pluck().all(+id);
  const all = new Set(keys); for (const k of keys) for (const r of repealsOf(k)) all.add(r.old_key);
  const rows = await resolveMany([...all]);
  let acts = [...all].map((k) => {
    const row = rows.get(k); const by = repealedBy(k).filter(effective)[0];
    const byRow = by ? db.prepare('SELECT * FROM lm_acts WHERE akey=?').get(by.new_key) : null;
    return Object.assign(actOut(row), { status: statusOf(k, row && row.status), via: !keys.includes(k),
      repealed_by: by ? Object.assign(actOut(byRow), { section: by.section, wef: by.wef }) : null,
      repeals: repealsOf(k).filter(effective).length });
  });
  const n = { all: acts.length, in_force: acts.filter((a) => a.status !== 'repealed').length, repealed: acts.filter((a) => a.status === 'repealed').length };
  if (filter === 'in_force') acts = acts.filter((a) => a.status !== 'repealed'); else if (filter === 'repealed') acts = acts.filter((a) => a.status === 'repealed');
  acts.sort((a, b) => (a.status === 'repealed') - (b.status === 'repealed') || String(a.name).localeCompare(String(b.name)));
  return { subject: s, counts: n, acts };
}

// ---- one Act: subjects, Repeals panel, Repealed-by banner
async function actLinks(id) {
  const k = await keyForId(id); if (!k) return null;
  const subs = db.prepare('SELECT s.id, s.name FROM lm_subject_acts sa JOIN lm_subjects s ON s.id=sa.subject_id WHERE sa.akey=? ORDER BY s.name').all(k);
  const rep = repealsOf(k), by = repealedBy(k);
  const rows = await resolveMany(rep.map((r) => r.old_key).concat(by.map((r) => r.new_key)));
  const one = (r, key) => Object.assign(actOut(rows.get(key)), { section: r.section, savings: r.savings, wef: r.wef, in_force: effective(r), status: r.status, note: r.note });
  const me = db.prepare('SELECT * FROM lm_acts WHERE akey=?').get(k);
  return { akey: k, status: statusOf(k, me && me.status), subjects: subs,
    repeals: rep.map((r) => one(r, r.old_key)), repealed_by: by.map((r) => one(r, r.new_key)),
    has_xwalk: !!db.prepare('SELECT 1 FROM lm_xwalk WHERE old_key=? OR new_key=? LIMIT 1').get(k, k) };
}

// ---- one section: corresponding sections both ways, and the notes
const numOf = (n) => String(n || '').toLowerCase().replace(/[^0-9a-z]/g, '').slice(0, 12);
async function sectionLinks(id, kind, num) {
  const k = await keyForId(id); if (!k) return null; const n = numOf(num);
  const olds = db.prepare('SELECT old_key k, old_num num FROM lm_xwalk WHERE new_key=? AND new_num=?').all(k, n).map((x) => Object.assign(x, { dir: 'earlier law' }));
  const news = db.prepare('SELECT new_key k, new_num num FROM lm_xwalk WHERE old_key=? AND old_num=?').all(k, n).map((x) => Object.assign(x, { dir: 'new law' }));
  const rows = await resolveMany([...new Set(olds.concat(news).map((x) => x.k))]);
  const links = olds.concat(news).map((x) => Object.assign(actOut(rows.get(x.k)), { num: x.num, dir: x.dir }));
  return { akey: k, links, notes: notes(k, kind, n) };
}
function notes(akey, kind, num) { return db.prepare('SELECT id, body, author, updated_at FROM lm_notes WHERE akey=? AND kind=? AND num=? ORDER BY id').all(akey, kind || 's', numOf(num)); }
function saveNote(akey, kind, num, body, author, id) {
  const b = String(body || '').trim().slice(0, 20000); if (!b) return null;
  if (id) { db.prepare('UPDATE lm_notes SET body=?, author=?, updated_at=? WHERE id=? AND akey=?').run(b, author || null, now(), +id, akey); return +id; }
  return db.prepare('INSERT INTO lm_notes(akey,kind,num,body,author) VALUES (?,?,?,?,?)').run(akey, kind || 's', numOf(num), b, author || null).lastInsertRowid;
}

// ---- citations and cause titles inside a note -> the judgment
const CITE = /(\(\d{4}\)\s*\d+\s*(?:SCC|SCR|SCALE)\s*\d+|AIR\s*\d{4}\s*[A-Z][A-Za-z]*\s*\d+|\d{4}\s*INSC\s*\d+|\[\d{4}\]\s*\d+\s*S\.?C\.?R\.?\s*\d+|\d{4}\s*SCC\s*OnLine\s*[A-Z][A-Za-z]*\s*\d+)/;
const TITLE = /([A-Z][A-Za-z.&'’ ]{2,60}?\s+v(?:s)?\.?\s+[A-Z][A-Za-z.&'’ ]{2,60}?)(?=[,;(]|\s+\(|\s+\d{4}|\s*$)/;
function noteRefs(body) {
  const out = []; const s = String(body || '');
  for (const m of s.matchAll(new RegExp(CITE.source, 'g'))) out.push({ kind: 'cite', text: m[1].replace(/\s+/g, ' ').trim() });
  for (const m of s.matchAll(new RegExp(TITLE.source, 'gm'))) out.push({ kind: 'title', text: m[1].trim() });
  return out;
}

// ---- admin queue: Central Acts with no subject, and map entries the engine does not have yet
async function queue() {
  const c = await centralList().catch(() => ({ byKey: new Map() }));
  const mapped = new Set(db.prepare('SELECT DISTINCT akey FROM lm_subject_acts').pluck().all());
  const unassigned = [...c.byKey.entries()].filter(([k]) => !mapped.has(k)).map(([k, a]) => ({ akey: k, id: a.id, name: a.name, year: a.year, status: a.status }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const missing = db.prepare('SELECT akey, name, year FROM lm_acts WHERE act_id IS NULL AND resolved_at IS NOT NULL ORDER BY name').all();
  return { unassigned, missing };
}
async function assign(subjectIdNum, actId, on) {
  const k = await keyForId(actId); if (!k) return false;
  if (on) db.prepare("INSERT OR REPLACE INTO lm_subject_acts(subject_id,akey,src) VALUES (?,?,'admin')").run(+subjectIdNum, k);
  else db.prepare('DELETE FROM lm_subject_acts WHERE subject_id=? AND akey=?').run(+subjectIdNum, k);
  return true;
}

// ---- nightly: re-resolve every Act, and ask the Mac mini fetcher for any Act the engine does not have yet
async function nightly() {
  central = null; let found = 0, missing = 0, queued = 0;
  const keys = db.prepare('SELECT akey FROM lm_acts').pluck().all();
  for (const k of keys) { const r = await resolve(k, true); if (r && r.act_id) found++; else if (r && r.resolved_at) missing++; }
  try { const FD = require('./fetchdesk');
    for (const r of db.prepare('SELECT akey, name, year FROM lm_acts WHERE act_id IS NULL AND resolved_at IS NOT NULL').all())
      if (FD.add('act', 'lawmap-' + r.akey.replace(/[^a-z0-9]/g, '-'), r.name + (r.year ? ', ' + r.year : '') + ' (bare Act text, for the subject map)', { name: r.name, year: r.year, from: 'lawmap' }, 8)) queued++;
  } catch (e) { /* fetch desk not present */ }
  db.prepare("INSERT OR REPLACE INTO lm_meta(k,v) VALUES ('nightly',?)").run(JSON.stringify({ at: now(), found, missing, queued }));
  return { found, missing, queued };
}
function stats() {
  const q = (s) => db.prepare(s).get().n;
  return { subjects: q('SELECT count(*) n FROM lm_subjects s WHERE EXISTS (SELECT 1 FROM lm_subject_acts WHERE subject_id=s.id)'), acts: q('SELECT count(DISTINCT akey) n FROM lm_subject_acts'),
    repeal_links: q('SELECT count(*) n FROM lm_repeals'), repeal_links_in_force: db.prepare('SELECT * FROM lm_repeals').all().filter(effective).length,
    xwalk_links: q('SELECT count(*) n FROM lm_xwalk'), notes: q('SELECT count(*) n FROM lm_notes'), nightly: JSON.parse((db.prepare("SELECT v FROM lm_meta WHERE k='nightly'").get() || { v: 'null' }).v) };
}

loadSeed();
module.exports = { keyOf, base, loadSeed, resolve, keyForId, subjects, subjectActs, actLinks, sectionLinks, notes, saveNote, noteRefs, queue, assign, nightly, stats, effective, statusOf,
  _setFetch: (f) => { fetchImpl = f; central = null; } };
