'use strict';
// Fetch Desk, engine side (owner 11.12.2026). Runs inside the vljob container after `bin/writer.js --once`:
//   node /tools/desk-apply.js /desk
// /desk is the portal's data/desk folder. marks.jsonl (written by the portal) lists judgments fetched from the Mac mini
// (source key desk:<item>) or found already held (doc_id). For each one this marks the judgment landmark with its
// subject, adds the standard citations from the page (no publisher's own citation) and writes resolved.jsonl, which the
// portal reads to queue our own headnote. Lines are handled once (applied.txt keeps the item ids done).
const fs = require('fs'), path = require('path');
const { P, rw, lock } = require('/app/src/store/open');
const CI = require('/app/src/norm/cite');
const DIR = process.argv[2] || '/desk';
const marks = path.join(DIR, 'marks.jsonl'); if (!fs.existsSync(marks)) { console.log(JSON.stringify({ marks: 0 })); process.exit(0); }
const doneFile = path.join(DIR, 'applied.txt'); const done = new Set(fs.existsSync(doneFile) ? fs.readFileSync(doneFile, 'utf8').split('\n').filter(Boolean) : []);
lock('desk-apply'); const lib = rw(P.lib);
lib.exec(`CREATE TABLE IF NOT EXISTS landmark_subject(doc_id INTEGER NOT NULL, subject TEXT NOT NULL, list_title TEXT, how TEXT,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(doc_id, subject)) WITHOUT ROWID; CREATE INDEX IF NOT EXISTS ix_lmsub_s ON landmark_subject(subject);`);
const PUB = /legal\s*eagle|manupatra|scc\s*online|indian\s*kanoon|capital\s*law/i;
const byKey = lib.prepare("SELECT doc_id FROM source_keys WHERE kind='desk' AND key=?").pluck();
const redirect = lib.prepare('SELECT new_id FROM id_redirect WHERE old_id=?').pluck();
const code = lib.prepare('SELECT c.code FROM docs d JOIN courts c ON c.court_id=d.court_id WHERE d.id=?').pluck();
const mark = lib.prepare('UPDATE docs SET landmark=1, updated_at=CURRENT_TIMESTAMP WHERE id=?');
const sub = lib.prepare('INSERT OR REPLACE INTO landmark_subject(doc_id,subject,list_title,how) VALUES(?,?,?,?)');
const cite = lib.prepare("INSERT OR IGNORE INTO doc_cites(doc_id,ckey,rep,year,vol,page,raw,is_primary,src) VALUES(?,?,?,?,?,?,?,0,'desk')");
const dirty = lib.prepare("INSERT OR REPLACE INTO fts_dirty(doc_id,why) VALUES(?,'landmark')");
const out = []; let pending = 0, applied = 0, cites = 0;
const rows = fs.readFileSync(marks, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
lib.transaction(() => {
  for (const r of rows) {
    if (!r.item || done.has(String(r.item))) continue;
    let id = r.doc_id ? +r.doc_id : byKey.get(r.key);
    if (!id) { pending++; continue; }                                       // the writer has not applied it yet (or rejected it)
    for (let i = 0; i < 5; i++) { const n = redirect.get(id); if (!n) break; id = n; }   // a duplicate points to the kept record
    const c = code.get(id); if (!c) { pending++; continue; }
    mark.run(id); sub.run(id, r.subject || 'General', r.title || '', r.how || 'fetch desk'); dirty.run(id);
    for (const raw of (r.citations || [])) { if (PUB.test(raw)) continue; for (const x of CI.parseAll(raw)) { if (/eagle/i.test(x.rep || '')) continue; cites += cite.run(id, x.key, x.rep, x.year || null, x.vol || '', x.page, x.raw).changes; } }
    out.push({ item: r.item, folder: c, doc_id: id }); done.add(String(r.item)); applied++;
  }
})();
if (out.length) fs.appendFileSync(path.join(DIR, 'resolved.jsonl'), out.map((x) => JSON.stringify(x)).join('\n') + '\n');
fs.writeFileSync(doneFile, [...done].join('\n') + '\n');
console.log(JSON.stringify({ marks: rows.length, applied, pending, cites }));
