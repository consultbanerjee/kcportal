'use strict';
// Acts and sections used in a judgment (owner 15.12.2026): the list printed on the final output ("Statutes considered")
// when a judgment is printed or downloaded. The headnote writer (local model, then Gemini) lists them; this module reads the
// judgment text itself, adds what the model missed and drops any section the judgment never mentions.
// No AI, no network.

const ABBR = {
  'IPC': 'Indian Penal Code, 1860', 'I.P.C.': 'Indian Penal Code, 1860',
  'CRPC': 'Code of Criminal Procedure, 1973', 'CR.P.C.': 'Code of Criminal Procedure, 1973', 'CR.PC': 'Code of Criminal Procedure, 1973',
  'CPC': 'Code of Civil Procedure, 1908', 'C.P.C.': 'Code of Civil Procedure, 1908',
  'NI ACT': 'Negotiable Instruments Act, 1881', 'N.I. ACT': 'Negotiable Instruments Act, 1881',
  'BNS': 'Bharatiya Nyaya Sanhita, 2023', 'BNSS': 'Bharatiya Nagarik Suraksha Sanhita, 2023', 'BSA': 'Bharatiya Sakshya Adhiniyam, 2023',
  'IEA': 'Indian Evidence Act, 1872', 'EVIDENCE ACT': 'Indian Evidence Act, 1872',
  'NDPS ACT': 'Narcotic Drugs and Psychotropic Substances Act, 1985', 'POCSO ACT': 'Protection of Children from Sexual Offences Act, 2012',
  'IBC': 'Insolvency and Bankruptcy Code, 2016', 'SARFAESI ACT': 'Securitisation and Reconstruction of Financial Assets and Enforcement of Security Interest Act, 2002',
  'ID ACT': 'Industrial Disputes Act, 1947', 'LAA': 'Land Acquisition Act, 1894',
};
const ABBR_RE = Object.keys(ABBR).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.]/g, '\\.').replace(/ /g, '\\s*')).join('|');

const YEARS = {}; for (const v of Object.values(ABBR)) { const m = v.match(/^(.*), (\d{4})$/); if (m) YEARS[m[1].toLowerCase()] = m[2]; }
const clean = (s) => String(s || '').replace(/\s+/g, ' ').replace(/\s+,/g, ',').trim();
// "Payment of Gratuity Act 1972" and "Payment of Gratuity Act, 1972" are one Act
const normName = (n) => { const ab = ABBR[clean(n).toUpperCase().replace(/\s+/g, ' ')] || ABBR[clean(n).toUpperCase().replace(/\s+/g, '')]; if (ab) return ab; let x = clean(n).replace(/^the\s+/i, '').replace(/\s*,?\s*(?:of\s+)?(\d{4})$/, ', $1').replace(/\s+of\s*$/i, ''); if (!/\d{4}$/.test(x) && YEARS[x.toLowerCase()]) x += ', ' + YEARS[x.toLowerCase()]; return x; };
const BAD_NAME = /\b(Procedure and|and the|Impugned|New|Central|Said|Present|Principal|Such|Same|Order)\b/;
const stem = (n) => key(n).replace(/\d{4}$/, '');
const key = (n) => normName(n).toLowerCase().replace(/[^a-z0-9]+/g, '');

function sectionList(raw) {
  // "302, 34 and 120B" -> ["302","34","120B"]; "4(1)(a)" stays whole
  return String(raw || '').split(/\s*(?:,|and|&|\/|or)\s*/i).map((x) => x.replace(/^(?:sub-?section|sections?|sec\.|ss?\.)\s*/i, '').trim())
    .filter((x) => /^\d{1,4}[A-Z]{0,2}(?:\([0-9a-z]{1,4}\))*$/i.test(x)).map((x) => x.toUpperCase().replace(/\(([0-9A-Z]+)\)/g, (m, g) => '(' + (/^\d+$/.test(g) ? g : g.toLowerCase()) + ')'));
}

// every "section N of the X Act, YYYY" / "s. N IPC" / "Article N of the Constitution" in the text
function scan(body) {
  const text = String(body || '').replace(/\s+/g, ' '); const hits = new Map(); // key -> { name, sections:Set, n }
  const add = (name, secs) => {
    name = normName(name); if (BAD_NAME.test(name)) return; const k = stem(name); if (!k) return;
    const h = hits.get(k) || { name, sections: new Set(), n: 0 }; if (/\d{4}$/.test(name) && !/\d{4}$/.test(h.name)) h.name = name;
    for (const x of secs) h.sections.add(x); h.n++; hits.set(k, h);
  };
  const SEC = '((?:\\d{1,4}[A-Za-z]{0,2}(?![0-9A-Za-z])(?:\\s*\\([0-9A-Za-z]{1,4}\\))*)(?:\\s*(?:,|and|&|/|or)\\s*\\d{1,4}[A-Za-z]{0,2}(?:\\s*\\([0-9A-Za-z]{1,4}\\))*){0,6})';
  const PRE = '\\b(?:[Ss]ub-?[Ss]ections?|[Ss]ections?|[Ss]ecs?\\.?|[Uu]/[Ss]\\.?|[Ss]{1,2}\\.)\\s*';
  let m;
  // section N of the <Name> Act, YYYY
  const re1 = new RegExp(PRE + SEC + '\\s*(?:\\([0-9a-z]\\)\\s*)?(?:of|under|in)\\s+(?:the\\s+)?([A-Z][A-Za-z&\'-]*\\s+(?:(?:[A-Z][A-Za-z&\'-]*|of|and|for|the)\\s+){0,8}?(?:Act|Code|Sanhita|Adhiniyam|Rules|Regulations)(?:\\s*,?\\s*(?:of\\s+)?\\d{4})?)', 'g');
  while ((m = re1.exec(text))) { if (/^(?:this|that|the same)/i.test(m[2])) continue; add(m[2], sectionList(m[1].replace(/\s*\(\s*/g, '(').replace(/\s*\)/g, ')'))); }
  // s. N IPC / section N of the IPC
  const re2 = new RegExp(PRE + SEC + '\\s*(?:of\\s+(?:the\\s+)?)?(' + ABBR_RE + ')(?![A-Za-z])', 'gi');
  while ((m = re2.exec(text))) { const full = ABBR[m[2].toUpperCase().replace(/\s+/g, ' ')] || ABBR[m[2].toUpperCase().replace(/\s+/g, '')]; if (full) add(full, sectionList(m[1].replace(/\s*\(\s*/g, '(').replace(/\s*\)/g, ')'))); }
  // Article(s) N of the Constitution
  const re3 = /\bArticles?\s+(\d{1,3}[A-Z]?(?![0-9A-Za-z])(?:\s*\([0-9A-Za-z]{1,4}\))*(?:\s*(?:,|and|&|\/|or)\s*\d{1,3}[A-Z]?(?![0-9A-Za-z])(?:\s*\([0-9A-Za-z]{1,4}\))*){0,6})\s*(?:of|in)\s+the\s+Constitution\b/g;
  while ((m = re3.exec(text))) add('Constitution of India', sectionList(m[1].replace(/\s*\(\s*/g, '(').replace(/\s*\)/g, ')')).map((x) => 'Art. ' + x));
  // Code of Civil / Criminal Procedure written out
  const re4 = new RegExp(PRE + SEC + '\\s*(?:of|under|in)\\s+(?:the\\s+)?(?:Code of (Civil|Criminal) Procedure)(?![A-Za-z])', 'g');
  while ((m = re4.exec(text))) add(m[2] === 'Civil' ? 'Code of Civil Procedure, 1908' : 'Code of Criminal Procedure, 1973', sectionList(m[1].replace(/\s*\(\s*/g, '(').replace(/\s*\)/g, ')')));
  return hits;
}

const secPresent = (secs, text, isArt) => secs.filter((s) => { const core = s.replace(/^Art\.\s*/, ''); const base = core.replace(/\(.*$/, ''); return new RegExp('(?:\\b|[^0-9A-Za-z])' + base + '(?![0-9])').test(text); });

// ai: the model's list [{name, sections:[...]}]; body: judgment text. Returns [{name, sections:[...]}], Constitution first, then by use.
function merge(ai, body) {
  const text = String(body || ''); const hits = scan(text); const out = new Map();
  const put = (name, secs, n) => { const k = stem(name); if (!k) return; const o = out.get(k) || { name: normName(name), sections: [], n: 0 }; if (/\d{4}$/.test(normName(name)) && !/\d{4}$/.test(o.name)) o.name = normName(name); for (const s of secs) if (!o.sections.includes(s)) o.sections.push(s); o.n = Math.max(o.n, n || 0); out.set(k, o); };
  for (const h of hits.values()) put(h.name, [...h.sections], h.n);
  for (const a of Array.isArray(ai) ? ai : []) {
    if (!a || !a.name) continue; const name = normName(a.name);
    // keep the model's Act only if the judgment names it (or its abbreviation); keep its sections only if they appear in the text
    const stemOf = stem(name); const named = key(text).includes(stemOf) || hits.has(stem(name));
    if (!named) continue;
    const secs = (Array.isArray(a.sections) ? a.sections : []).map((x) => String(x || '').replace(/^(?:sections?|sec\.|s\.|ss\.)\s*/i, '').trim()).filter(Boolean);
    // a section the model gives is kept only if the judgment text pairs it with this very Act (the scan found that pair); an unpaired number is dropped
    const known = hits.get(stem(name));
    put(name, secs.filter((s) => known && known.sections.has(s)), 1);
  }
  const sortSec = (a, b) => (parseInt(String(a).replace(/^Art\.\s*/, ''), 10) || 0) - (parseInt(String(b).replace(/^Art\.\s*/, ''), 10) || 0);
  return [...out.values()].map((o) => ({ ...o, sections: o.sections.sort(sortSec) }))
    .sort((a, b) => (/constitution/i.test(b.name) - /constitution/i.test(a.name)) || b.n - a.n || a.name.localeCompare(b.name))
    .map((o) => ({ name: o.name, sections: o.sections }));
}
// print time: keep the stored list exactly as it is, only add Acts the text names that the list lacks
function complete(stored, body) {
  const out = (Array.isArray(stored) ? stored : []).filter((x) => x && x.name).map((x) => ({ name: x.name, sections: Array.isArray(x.sections) ? x.sections : [] }));
  const have = new Set(out.map((x) => stem(x.name)));
  for (const h of scan(body).values()) if (!have.has(stem(h.name))) out.push({ name: h.name, sections: [...h.sections] });
  return out;
}
module.exports = { scan, merge, complete, normName };
