'use strict';
// Fetch Desk texts, engine side (owner 11.12.2026). Runs inside the vljob container after desk.sh has copied the files to
// Google Drive (the master copy):   node /tools/desk-texts.js /desk
// /desk/texts/<item>.json holds one fetched item {item, kind:'bill'|'act', ref, title, meta, parts:[{part,title,text}]}.
//   bill -> bills.sqlite: bill_text (compressed), bill_part (clauses, Statement of Objects and Reasons, memoranda), bill_fts
//   act  -> lib.sqlite: act_text, provisions / prov_text (sections), acts.text_as_on; a new Act (e.g. a West Bengal Act) is
//           added with its jurisdiction; the "West Bengal State Acts" index item adds the Acts by name only.
// Each file is moved to /desk/texts/done/ and a line is written to /desk/texts-done.jsonl for the portal. Clear text only.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const { P, rw, lock } = require('/app/src/store/open');
const ST = require('/app/src/norm/statute');
const DIR = process.argv[2] || '/desk';
const T = path.join(DIR, 'texts'), DONE = path.join(T, 'done');
const files = fs.existsSync(T) ? fs.readdirSync(T).filter((f) => /^\d+\.json$/.test(f)) : [];
if (!files.length) { console.log(JSON.stringify({ texts: 0 })); process.exit(0); }
fs.mkdirSync(DONE, { recursive: true });
const out = []; const sum = { bills: 0, acts: 0, names: 0, convert: 0, failed: 0 };
const emit = (r) => out.push(r);
const joinParts = (j) => j.parts.map((p) => String(p.text || '')).join('\n\n\f\n');

// ---------------------------------------------------------------- Bills
function doBill(j) {
  const B = require('/app/bin/bills.js'); const id = +(j.meta && j.meta.bill_id); if (!id) return emit({ item: j.item, ok: false, note: 'no bill id' });
  const d = rw(B.FILE);
  const b = d.prepare('SELECT * FROM bills WHERE id=?').get(id); if (!b) { d.close(); return emit({ item: j.item, ok: false, note: 'bill ' + id + ' not in the Bills list' }); }
  const t = B.clean(joinParts(j)); const q = B.quality(t);
  if (q !== 'ok') { d.close(); sum.convert++; return emit({ item: j.item, convert: true, note: 'bill text ' + q }); }
  const P2 = B.parts(t); const cl = P2.filter((p) => p.kind === 'clause').length;
  const ver = /passed both|assent/i.test(j.parts.map((p) => p.title || p.part).join(' ')) ? 'passed both Houses' : /as passed by rajya/i.test(j.parts.map((p) => p.title || '').join(' ')) ? 'as passed by Rajya Sabha'
    : /as passed by lok/i.test(j.parts.map((p) => p.title || '').join(' ')) ? 'as passed by Lok Sabha' : 'as introduced';
  d.transaction(() => {
    d.prepare('INSERT OR REPLACE INTO bill_text(bill_id,version,z,len,clauses,has_sor,has_fm,has_mdl,quality,src_url,fetched_at,err) VALUES(?,?,?,?,?,?,?,?,?,?,datetime(),NULL)')
      .run(id, ver, zlib.brotliCompressSync(Buffer.from(t)), t.length, cl, +P2.some((p) => p.kind === 'sor'), +P2.some((p) => p.kind === 'fm'), +P2.some((p) => p.kind === 'mdl'), cl ? 'ok' : 'no-clauses', 'fetch desk');
    d.prepare('DELETE FROM bill_part WHERE bill_id=?').run(id);
    const ins = d.prepare('INSERT INTO bill_part(bill_id,seq,kind,no,heading,body) VALUES(?,?,?,?,?,?)'); P2.forEach((p, i) => ins.run(id, i, p.kind, p.no, p.heading, p.body));
    try { d.prepare('INSERT INTO bill_fts(rowid,title,ministry,body) VALUES(?,?,?,?)').run(id, b.title, b.ministry || '', t.slice(0, 400000)); } catch (e) { /* already indexed */ }
  })();
  d.pragma('wal_checkpoint(PASSIVE)'); d.close(); sum.bills++;
  emit({ item: j.item, ok: true, drive: true, target: 'bill:' + id, note: `Bill text stored: ${cl} clauses${P2.some((p) => p.kind === 'sor') ? ', Statement of Objects and Reasons' : ''}` });
}

// ---------------------------------------------------------------- Acts
const norm = (s) => ST.aliasNorm(String(s || '').replace(/^the\s+/i, ''));
function actId(lib, title, juris) {
  const name = title.replace(/\s+/g, ' ').trim(); const year = +((name.match(/(\d{4})\s*$/) || [])[1]) || null;
  const keys = [norm(name), norm(name.replace(/,\s*(\d{4})$/, ' $1')), norm(name.replace(/,?\s*\d{4}$/, '')) + (year || ''), norm('The ' + name)];
  for (const k of keys) { const x = lib.prepare('SELECT act_id FROM act_alias WHERE alias_norm=?').pluck().get(k); if (x) return { id: x, made: false }; }
  if (/^constitution of india$/i.test(name)) { const x = lib.prepare("SELECT act_id FROM acts WHERE lower(name) LIKE 'constitution of india%' LIMIT 1").pluck().get(); if (x) return { id: x, made: false }; }
  const id = lib.prepare('INSERT INTO acts(name,short,year,jurisdiction,status) VALUES(?,?,?,?,?)').run(year && !/,\s*\d{4}$/.test(name) ? name.replace(/\s+(\d{4})$/, ', $1') : name, null, year, juris, 'in_force').lastInsertRowid;
  for (const k of keys) lib.prepare('INSERT OR IGNORE INTO act_alias(alias_norm,act_id) VALUES(?,?)').run(k, id);
  try { lib.prepare("INSERT OR IGNORE INTO act_source(act_id,note) VALUES(?, 'added from the Fetch Desk')").run(id); } catch (e) { /* older schema */ }
  return { id, made: true };
}
function doAct(lib, j) {
  const juris = /west bengal|new town kolkata/i.test(j.title) ? 'WB' : 'central';
  if (j.ref === 'act-west-bengal-acts-index') {                // names only: one Act per line
    let n = 0; lib.transaction(() => { for (const ln of joinParts(j).split('\n')) {
      const m = ln.match(/^\s*(?:\d+[.)]\s*)?((?:The\s+)?[A-Z][^|\t]{5,200}?(?:Act|Ordinance|Code)[^|\t]{0,40}?,?\s*\d{4})\b/); if (!m) continue;
      const r = actId(lib, m[1].replace(/\s+/g, ' ').trim(), 'WB'); if (r.made) n++; } })();
    sum.names += n; return emit({ item: j.item, ok: true, drive: true, target: 'acts:WB', note: `${n} West Bengal Acts added to the list (names)` });
  }
  const text = joinParts(j).replace(/\r\n?/g, '\n'); if (text.length < 1000) { sum.convert++; return emit({ item: j.item, convert: true, note: 'Act text too short' }); }
  const S = require('/app/bin/statutes.js'); let secs = []; try { secs = S.sections('\n' + text); } catch (e) { secs = []; }
  const { id, made } = actId(lib, j.title, juris);
  lib.transaction(() => {
    lib.prepare('INSERT OR REPLACE INTO act_text(act_id,z,len,as_on) VALUES(?,?,?,date())').run(id, zlib.brotliCompressSync(Buffer.from(text)), text.length);
    const up = lib.prepare('INSERT INTO provisions(act_id,kind,num,heading) VALUES(?,?,?,?) ON CONFLICT(act_id,kind,num) DO UPDATE SET heading=excluded.heading RETURNING prov_id');
    const tx = lib.prepare('INSERT INTO prov_text(prov_id,text,ver,updated_at) VALUES(?,?,1,CURRENT_TIMESTAMP) ON CONFLICT(prov_id) DO UPDATE SET text=excluded.text, ver=ver+1, updated_at=CURRENT_TIMESTAMP');
    for (const s of secs) tx.run(up.get(id, s.kind, s.num, s.heading).prov_id, s.text.slice(0, 200000));
    try { lib.prepare('UPDATE acts SET text_as_on=date() WHERE act_id=?').run(id); } catch (e) { /* older schema */ }
    try { lib.prepare("UPDATE act_source SET sections_n=?, fetched_at=CURRENT_TIMESTAMP, checked_at=CURRENT_TIMESTAMP, err=NULL, note=trim(coalesce(note,'') || CASE WHEN coalesce(note,'') LIKE '%Fetch Desk%' THEN '' ELSE ' [text from the Fetch Desk]' END) WHERE act_id=?").run(secs.length, id); } catch (e) { /* */ }
  })();
  sum.acts++;
  emit({ item: j.item, ok: true, drive: true, target: 'act:' + id, note: `${made ? 'new Act added; ' : ''}text stored, ${secs.length} sections` });
}

const free = lock('desk-texts');
let lib = null;
try {
  for (const f of files) {
    let j; try { j = JSON.parse(fs.readFileSync(path.join(T, f), 'utf8')); } catch (e) { continue; }
    try {
      if (j.kind === 'bill') doBill(j);
      else if (j.kind === 'act') { lib = lib || rw(P.lib); doAct(lib, j); }
      else emit({ item: j.item, ok: false, note: 'kind ' + j.kind + ' is not handled by the engine' });
    } catch (e) { sum.failed++; emit({ item: j.item, ok: false, note: String(e.message || e).slice(0, 300) }); }
    fs.renameSync(path.join(T, f), path.join(DONE, f));
  }
} finally { if (lib) { lib.pragma("wal_checkpoint(PASSIVE)"); lib.close(); } if (typeof free === "function") free(); }
if (out.length) fs.appendFileSync(path.join(DIR, 'texts-done.jsonl'), out.map((x) => JSON.stringify(x)).join('\n') + '\n');
console.log(JSON.stringify(Object.assign({ texts: files.length }, sum)));
