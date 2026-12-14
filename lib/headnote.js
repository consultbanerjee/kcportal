'use strict';
// Vakpati headnotes and judgment details (owner 11.12.2026).
// Claude reads the judgment once, fills every field of the Vakpati Law Report and writes an original headnote in its
// own words (any existing headnote is only examined, never copied). The result is stored in judgment_notes and reused,
// so the AI is not needed again for that judgment.
const D = require('../db'); const db = D.db; const AI = require('../aicore');

db.exec(`CREATE TABLE IF NOT EXISTS judgment_notes(folder TEXT NOT NULL, doc_id TEXT NOT NULL, data TEXT NOT NULL, provider TEXT, model TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(folder, doc_id))`);
db.exec(`CREATE TABLE IF NOT EXISTS judgment_queue(folder TEXT NOT NULL, doc_id TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'queued',
  added_at TEXT DEFAULT CURRENT_TIMESTAMP, leased_at TEXT, tries INTEGER NOT NULL DEFAULT 0, note TEXT, PRIMARY KEY(folder, doc_id))`);
// owner 11.12.2026: headnotes found in other sources are kept here privately as reading material for our own editor.
// They are never shown in Vakpati output, never copied (the copy check compares against them) and are deleted once our
// own headnote for the judgment is saved.
db.exec(`CREATE TABLE IF NOT EXISTS ref_notes(folder TEXT NOT NULL, doc_id TEXT NOT NULL, note TEXT NOT NULL, added_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(folder, doc_id))`);
const key = (folder) => String(folder || '').replace(/^kn/, ''); // same judgment whichever search backend found it
const get = (folder, id) => { const r = db.prepare('SELECT data FROM judgment_notes WHERE folder=? AND doc_id=?').get(key(folder), String(id)); if (!r) return null; try { return JSON.parse(r.data); } catch (e) { return null; } };
// a headnote edited by hand (provider 'manual', Super Admin > Vakpati Data) is never overwritten by an automatic draft (owner 14.12.2026)
const locked = (folder, id) => { const r = db.prepare('SELECT provider FROM judgment_notes WHERE folder=? AND doc_id=?').get(key(folder), String(id)); return !!r && r.provider === 'manual'; };
const save = (folder, id, data, provider, model) => (provider !== 'manual' && locked(folder, id)) ? null : db.prepare('INSERT OR REPLACE INTO judgment_notes(folder,doc_id,data,provider,model) VALUES(?,?,?,?,?)').run(key(folder), String(id), JSON.stringify(data), provider || '', model || '');
const todayCount = () => db.prepare("SELECT count(*) n FROM judgment_notes WHERE created_at >= date('now')").get().n;
const cap = () => parseInt(AI.getS(0, 'headnote_daily_cap', '300'), 10) || 300; // Super Admin setting; protects the AI budget

const SYSTEM = `You are the editor of the Vakpati Law Report, an Indian law report. You read one judgment and return its details and an ORIGINAL headnote as JSON.
Rules:
- Use only what is in the judgment text. Never invent a name, date, number, section or citation; leave a field empty ("" or []) when the judgment does not give it.
- The headnote must be written in your own words. Any headnote or summary already present in the text (for example an official report headnote) may be read to check your understanding but must NOT be copied or closely paraphrased.
- Headnote form: catchwords first (Act, sections, topic) separated by " - ", then "Held:" and the court's ratio in 2 to 5 short sentences, each holding followed by the judgment paragraph numbers it rests on in square brackets, e.g. [16-18]. 90 to 220 words in all. Neutral, precise, no adjectives of praise.
- Paragraph numbers are the judgment's own numbered paragraphs.
- Statute names in full with year (e.g. "Payment of Gratuity Act, 1972"), sections as written in the judgment (e.g. "4(3)").
- Precedents: cases the judgment cites, with the citation given in the judgment and the paragraph where it is discussed; treatment one of followed, relied on, distinguished, overruled, referred to.
- Return JSON only, no other text.`;
const SHAPE = `{"headnote":"","author":"","bench":[""],"date_of_judgment":"YYYY-MM-DD","case_number":"","connected_cases":[""],"appellants":"","respondents":"","arising_from":"","appearances":[""],"statutes":[{"name":"","sections":[""]}],"precedents":[{"name":"","citation":"","para":"","treatment":""}],"result":""}`;

// words shared with an existing headnote: a run of 10 identical words counts as copying
function copied(mine, theirs) {
  if (!mine || !theirs) return 0; const w = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const A = w(mine), B = new Set(); const b = w(theirs); for (let i = 0; i + 10 <= b.length; i++) B.add(b.slice(i, i + 10).join(' '));
  let hit = 0; for (let i = 0; i + 10 <= A.length; i++) if (B.has(A.slice(i, i + 10).join(' '))) hit++; return A.length ? hit / A.length : 0;
}
function parseJson(t) { const s = String(t || ''); const a = s.indexOf('{'), b = s.lastIndexOf('}'); if (a < 0 || b <= a) return null; try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; } }
const clean = (v) => (Array.isArray(v) ? v.map(clean).filter((x) => x && (typeof x !== 'string' || x.trim())) : typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v);
// never carry another publisher's name into our record
const BANNED = /man\s*upatra|scc\s*online|indian\s*kanoon|case\s*finder|india\s*law\s*library|lexis|westlaw|legitquest/gi;
const scrub = (v) => JSON.parse(JSON.stringify(v).replace(BANNED, ' '));

// owner 11.12.2026: no API credits for this work. Headnotes are written by scheduled Claude sessions from the queue;
// the API is used only if the Super Admin turns 'headnote_api' on.
const apiOn = () => AI.getS(0, 'headnote_api', '0') === '1';
function enqueue(folder, id, priority) {
  db.prepare("INSERT INTO judgment_queue(folder,doc_id,priority) VALUES(?,?,?) ON CONFLICT(folder,doc_id) DO UPDATE SET priority=max(priority,excluded.priority), status=CASE WHEN status IN ('done','ldrafting','local-done','local-weak','gfinishing') THEN status ELSE 'queued' END")
    .run(key(folder), String(id), priority || 0);
}
// next judgment for the editor session; a lease of 30 minutes stops two sessions taking the same one
// owner 11.12.2026: judgments whose Gemini draft failed its checks twice ('claude') come first; then the ordinary queue
function lease() {
  const r = db.prepare("SELECT folder, doc_id FROM judgment_queue WHERE status IN (CASE WHEN ? THEN 'queued' ELSE 'claude' END,'claude') OR (status='leased' AND leased_at < datetime('now','-30 minutes')) ORDER BY (status='claude') DESC, priority DESC, added_at LIMIT 1").get(AI.getS(0, 'headnote_claude_check', '0') === '1' ? 1 : 0);
  if (r) db.prepare("UPDATE judgment_queue SET status='leased', leased_at=datetime('now'), tries=tries+1 WHERE folder=? AND doc_id=?").run(r.folder, r.doc_id);
  return r;
}
const refGet = (folder, id) => { const r = db.prepare('SELECT note FROM ref_notes WHERE folder=? AND doc_id=?').get(key(folder), String(id)); return r ? r.note : ''; };
const refPut = (folder, id, note) => db.prepare('INSERT OR REPLACE INTO ref_notes(folder,doc_id,note) VALUES(?,?,?)').run(key(folder), String(id), String(note || '').slice(0, 60000));
const refDrop = (folder, id) => db.prepare('DELETE FROM ref_notes WHERE folder=? AND doc_id=?').run(key(folder), String(id));
function done(folder, id, status, note) { db.prepare('UPDATE judgment_queue SET status=?, note=? WHERE folder=? AND doc_id=?').run(status, note || null, key(folder), String(id)); }
const counts = () => db.prepare('SELECT status, count(*) n FROM judgment_queue GROUP BY status').all();
// a headnote written by the editor session: same checks as the API path, then stored
function accept(folder, id, j, official, provider) {
  if (!j || typeof j !== 'object' || !j.headnote || String(j.headnote).length < 60) throw Object.assign(new Error('headnote missing or too short'), { status: 400 });
  for (const t of [official, refGet(folder, id)]) if (t && copied(j.headnote, t) > 0.05) throw Object.assign(new Error('headnote repeats the existing headnote; write it in your own words'), { status: 422 });
  const data = scrub(clean(j)); save(folder, id, data, provider || 'claude-session', 'scheduled'); done(folder, id, 'done'); refDrop(folder, id); return data;
}
const busy = new Map();
// queue priority (owner 11.12.2026): tried to download 20, opened in Vakpati 15, landmark 10; bulk sets are not queued for now
async function make(tid, doc, folder, id, official, priority) {
  if (!apiOn()) { enqueue(folder, id, priority || 15); return null; }
  const k = key(folder) + '/' + id; if (busy.has(k)) return busy.get(k);
  const job = (async () => {
    const have = get(folder, id); if (have) return have;
    if (todayCount() >= cap()) return null;
    const text = String(doc.body || '').slice(0, 180000); if (text.length < 400) return null;
    const ask = async (extra) => {
      const res = await AI.call(tid, 'headnote', { system: SYSTEM, max_tokens: 3000, timeoutMs: 150000,
        messages: [{ role: 'user', content: `Judgment (court: ${doc.court_name || doc.court || ''}; stored title: ${doc.title || ''}; stored date: ${doc.decision_date || ''}).\n\n${text}\n\nReturn JSON in exactly this shape:\n${SHAPE}${extra || ''}` }] });
      return { j: parseJson(AI.textOf(res)), res };
    };
    const ref = refGet(folder, id); if (ref) official = official ? official + '\n' + ref : ref;
    let { j, res } = await ask();
    if (j && official && copied(j.headnote, official) > 0.05) ({ j, res } = await ask('\nYour previous headnote repeated the existing headnote word for word. Write it again entirely in your own words.'));
    if (!j || !j.headnote) return null;
    if (official && copied(j.headnote, official) > 0.05) return null; // still a copy: do not store
    const data = scrub(clean(j)); save(folder, id, data, res && res.provider, res && res.model); refDrop(folder, id); return data;
  })().finally(() => busy.delete(k));
  busy.set(k, job); return job;
}
module.exports = { SYSTEM, SHAPE, parseJson, key, get, make, save, copied, enqueue, lease, done, counts, accept, apiOn, refGet, refPut, refDrop };
