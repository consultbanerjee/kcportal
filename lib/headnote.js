'use strict';
// Vakpati headnotes and judgment details (owner 11.12.2026).
// Claude reads the judgment once, fills every field of the Vakpati Law Report and writes an original headnote in its
// own words (any existing headnote is only examined, never copied). The result is stored in judgment_notes and reused,
// so the AI is not needed again for that judgment.
const D = require('../db'); const db = D.db; const AI = require('../aicore');

db.exec(`CREATE TABLE IF NOT EXISTS judgment_notes(folder TEXT NOT NULL, doc_id TEXT NOT NULL, data TEXT NOT NULL, provider TEXT, model TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(folder, doc_id))`);
const key = (folder) => String(folder || '').replace(/^kn/, ''); // same judgment whichever search backend found it
const get = (folder, id) => { const r = db.prepare('SELECT data FROM judgment_notes WHERE folder=? AND doc_id=?').get(key(folder), String(id)); if (!r) return null; try { return JSON.parse(r.data); } catch (e) { return null; } };
const save = (folder, id, data, provider, model) => db.prepare('INSERT OR REPLACE INTO judgment_notes(folder,doc_id,data,provider,model) VALUES(?,?,?,?,?)').run(key(folder), String(id), JSON.stringify(data), provider || '', model || '');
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

const busy = new Map();
async function make(tid, doc, folder, id, official) {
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
    let { j, res } = await ask();
    if (j && official && copied(j.headnote, official) > 0.05) ({ j, res } = await ask('\nYour previous headnote repeated the existing headnote word for word. Write it again entirely in your own words.'));
    if (!j || !j.headnote) return null;
    if (official && copied(j.headnote, official) > 0.05) return null; // still a copy: do not store
    const data = scrub(clean(j)); save(folder, id, data, res && res.provider, res && res.model); return data;
  })().finally(() => busy.delete(k));
  busy.set(k, job); return job;
}
module.exports = { get, make, save, copied };
