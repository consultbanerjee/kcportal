'use strict';
// JUDGMENT TAB structured note (step 2, 14.12.2026). Pure rules, no AI, no network: the route hands in what the firm's own judgment
// engine and the portal database already hold (matched paragraphs, overruled / landmark marks, stored Vakpati headnotes) and this file
// turns them into: issue -> rule -> conditions -> best judgments grouped by proposition -> practical steps. Nothing is invented: every
// sentence shown is a sentence of a judgment or of a stored headnote, with its paragraph number.

// ---- issue detection ----
const ACT_WORDS = /(?:act|code|sanhita|adhiniyam|constitution|ipc|crpc|cpc|bns|bnss|bsa|ni act|sarfaesi|ndps|pocso|ibc|rules?)/i;
const SEC_RE = /\b(section|sec\.?|s\.|u\/s\.?|article|art\.?|rule|order)\s*(\d{1,4}[a-z]{0,3})((?:\s*\(\s*[0-9a-z]{1,4}\s*\))*)(?:\s+(?:of\s+)?(?:the\s+)?([a-z .&()-]{2,60}?\b(?:act|code|sanhita|adhiniyam|constitution|ipc|crpc|cpc|bns|bnss|bsa|sarfaesi|ndps|pocso|ibc)\b(?:,?\s*(?:19|20)\d{2})?))?/gi;
const ALIAS = { ipc: 'Indian Penal Code, 1860', crpc: 'Code of Criminal Procedure, 1973', 'cr.p.c.': 'Code of Criminal Procedure, 1973', cpc: 'Code of Civil Procedure, 1908', bns: 'Bharatiya Nyaya Sanhita, 2023', bnss: 'Bharatiya Nagarik Suraksha Sanhita, 2023', bsa: 'Bharatiya Sakshya Adhiniyam, 2023', 'ni act': 'Negotiable Instruments Act, 1881', 'n.i. act': 'Negotiable Instruments Act, 1881', sarfaesi: 'SARFAESI Act, 2002', ndps: 'NDPS Act, 1985', pocso: 'POCSO Act, 2012', ibc: 'Insolvency and Bankruptcy Code, 2016', constitution: 'Constitution of India' };
const kindOf = (w) => (/^art/i.test(w) ? 'a' : /^rule/i.test(w) ? 'r' : /^order/i.test(w) ? 'o' : 's');
const KL = { s: 'Section', a: 'Article', r: 'Rule', o: 'Order' };
// topics: label + words that signal it + words that signal a condition in that branch (used for query widening and condition cues)
const TOPICS = [
  ['Bail', /\b(bail|anticipatory|surety|custody|default bail)\b/i, 'bail conditions'],
  ['Cheque dishonour', /\b(cheque|dishonou?r)\b/i, 'cheque dishonour section 138'],
  ['Quashing', /\b(quash\w*|inherent power)\b/i, 'quashing inherent powers'],
  ['Limitation and delay', /\b(limitation|condonation|condone|delay|sufficient cause)\b/i, 'condonation of delay sufficient cause'],
  ['Injunction', /\b(injunction|interim relief|status quo|prima facie|balance of convenience)\b/i, 'temporary injunction prima facie balance of convenience'],
  ['Maintenance', /\b(maintenance|alimony)\b/i, 'maintenance wife'],
  ['Divorce and matrimonial', /\b(divorce|cruelty|desertion|matrimonial|498a|dowry)\b/i, 'divorce cruelty'],
  ['Eviction and tenancy', /\b(evict\w*|tenan\w*|landlord|rent)\b/i, 'eviction tenant'],
  ['Arbitration', /\b(arbitra\w*|award)\b/i, 'arbitration award'],
  ['SARFAESI and recovery', /\b(sarfaesi|securiti[sz]ation|drt|secured creditor|recovery)\b/i, 'securitisation application'],
  ['Writ jurisdiction', /\b(writ|article 226|article 32|mandamus|certiorari|alternative remedy)\b/i, 'writ alternative remedy'],
  ['Specific performance', /\b(specific performance|agreement for sale|readiness and willingness)\b/i, 'specific performance readiness willingness'],
  ['Consumer', /\b(consumer|deficiency|unfair trade)\b/i, 'consumer deficiency in service'],
  ['Service law', /\b(service|termination|dismissal|pension|seniority|promotion|disciplinary)\b/i, 'disciplinary proceedings'],
  ['Land and property', /\b(land acquisition|partition|succession|probate|mutation|title)\b/i, 'title partition'],
  ['Labour and gratuity', /\b(gratuity|industrial dispute|workman|retrenchment|wages)\b/i, 'workman industrial dispute'],
  ['Criminal trial', /\b(acquittal|conviction|sentence|charge ?sheet|fir|evidence|witness)\b/i, 'conviction evidence'],
];
const STOP = new Set('a an the of in on at to for and or but is are was were be been by with as from that this these those it its into under upon whether can may shall not no any all if then than which who whom whose what when where how why do does did have has had could would should i we you he she they their his her our your court case section act law said such there also other being made per possible get got kya on what condition conditions'.split(' '));
const terms = (s) => [...new Set(String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => (w.length > 2 || /^\d+[a-z]?$/.test(w)) && !STOP.has(w)))];

function detect(q, hint) {
  const text = String(q || '').replace(/\s+/g, ' ').trim(), sections = [];
  for (const m of text.matchAll(SEC_RE)) {
    let act = (m[4] || '').trim();
    // a full Act name with its year ("of the Code of Criminal Procedure, 1973") beats the short match
    const yr = /^\s*(?:of\s+)?(?:the\s+)?([a-z][a-z .&()-]{2,80}?,?\s*(?:18|19|20)\d{2})\b/i.exec(text.slice(m.index + m[1].length + 1 + m[2].length + (m[3] || '').length));
    if (yr && ACT_WORDS.test(yr[1])) act = yr[1].trim();
    const k = act.toLowerCase().replace(/^the\s+/, '');
    if (ALIAS[k]) act = ALIAS[k];
    sections.push({ kind: kindOf(m[1]), num: m[2].toLowerCase(), sub: (m[3] || '').replace(/\s/g, ''), act: act || '' });
  }
  // a bare "438 crpc" / "138 ni act"
  for (const m of text.matchAll(/\b(\d{2,4}[a-z]?)\s+(ipc|crpc|cpc|bns|bnss|bsa|ni act)\b/gi)) if (!sections.some((s) => s.num === m[1].toLowerCase())) sections.push({ kind: 's', num: m[1].toLowerCase(), sub: '', act: ALIAS[m[2].toLowerCase()] });
  for (const s of sections) if (!s.act && hint && hint.act) s.act = String(hint.act).slice(0, 120);
  for (const s of sections) if (!s.act && s.kind === 'a') s.act = 'Constitution of India';
  if (hint && Array.isArray(hint.sec)) for (const h of hint.sec) if (h && h.num && !sections.some((s) => s.num === String(h.num).toLowerCase())) sections.push({ kind: KL[h.kind] ? h.kind : 's', num: String(h.num).toLowerCase(), sub: '', act: String(h.act || (hint && hint.act) || '').slice(0, 120) });
  const topics = TOPICS.filter(([, re]) => re.test(text)).map(([label, , q2]) => ({ label, q: q2 }));
  // a bare number points to a topic only together with its Act ("482 CrPC", "34 IPC" must not become Bail / Arbitration)
  const SECTOPIC = [[/crpc|criminal procedure|bnss|nagarik/i, /^(437|438|439|480|483|167)$/, 'Bail'], [/crpc|criminal procedure/i, /^482$/, 'Quashing'], [/bnss|nagarik/i, /^528$/, 'Quashing'], [/negotiable|\bni act\b/i, /^138$/, 'Cheque dishonour'], [/crpc|criminal procedure|bnss/i, /^(125|144)$/, 'Maintenance'], [/arbitration/i, /^(34|11)$/, 'Arbitration'], [/sarfaesi|securiti/i, /^13$/, 'SARFAESI and recovery']];
  for (const sc of sections) for (const [ar, nr, lab] of SECTOPIC) if (ar.test(sc.act || '') && nr.test(sc.num) && !topics.some((t) => t.label === lab)) { const T0 = TOPICS.find((t) => t[0] === lab); if (T0) topics.push({ label: lab, q: T0[2] }); }
  const label = [topics[0] && topics[0].label, ...sections.slice(0, 2).map((s) => KL[s.kind] + ' ' + s.num + s.sub + (s.act ? ', ' + s.act : ''))].filter(Boolean).join(' - ');
  return { text, sections: sections.slice(0, 4), topics: topics.slice(0, 3), terms: terms(text), label: label || text.slice(0, 120) };
}
// the engine searches to run (all go to the firm's own engine): the question, then section + topic words, then the topic phrase
function queries(issue) {
  const out = [issue.text];
  const sec = issue.sections[0];
  if (sec) out.push([KL[sec.kind].toLowerCase(), sec.num, sec.act.replace(/,?\s*(19|20)\d{2}$/, ''), issue.topics[0] ? issue.topics[0].q : ''].filter(Boolean).join(' '));
  if (issue.topics[0]) out.push(issue.topics[0].q + ' ' + issue.terms.filter((t) => !/^\d/.test(t)).slice(0, 4).join(' '));
  return [...new Set(out.map((x) => x.trim()).filter(Boolean))].slice(0, 3);
}

// ---- weights (exported so the test can check the order rules) ----
const W = { court: 1.2, recency: 0.6, landmark: 1, overruled: 0.3, headnote: 1.5 };
function courtRank(code, name) {
  const c = String(code || '').toUpperCase(), n = String(name || '').toLowerCase();
  if (c === 'SC' || c === 'SCI' || /supreme court/.test(n)) return 3;
  if (/HC$|^HC|HIGHCOURT/.test(c) || /high court/.test(n)) return 2;
  if (/tribunal|commission|nclt|nclat|drt|drat|cat|itat|cestat|ngt|board/.test(n) || /^(NCLT|NCLAT|DRT|DRAT|CAT|ITAT|CESTAT|NGT|NCDRC|SCDRC)/.test(c)) return 1;
  return 0.5;
}
const yearOf = (d) => { const m = /((?:18|19|20)\d{2})/.exec(String(d || '')); return m ? +m[1] : 0; };
const recency = (y) => (y ? Math.max(0, Math.min(1, (y - 1950) / 75)) : 0);

// publisher names never appear in Vakpati output (owner 10.12.2026)
const BANNED = /man\s*upatra|scc\s*online|indian\s*kanoon|case\s*finder|india\s*law\s*library|lexis(?:nexis)?|westlaw|legitquest/gi;
const scrub = (s) => String(s == null ? '' : s).replace(BANNED, '').replace(/\s{2,}/g, ' ').trim();
const cleanCite = (s) => (new RegExp(BANNED.source, 'i').test(String(s || '')) ? '' : require('./citeshow').show(scrub(s)));   // 79zc: only the court's own numbers

// ---- sentences ----
const HOLD = /\b(held|hold|we are of the (?:view|opinion)|it is (?:well )?settled|settled (?:law|position)|the law is|must|shall|cannot|can not|is entitled|is not entitled|ought to|the principle|is mandatory|is not maintainable|is maintainable|would be|has to be)\b/i;
const COND = /\b(provided that|subject to|conditions?|only if|only when|unless|so long as|satisf\w+|twin|reasonable grounds?|must (?:be|show|establish|prove)|requires?|pre-?requisites?|factors?|considerations?)\b|\(\s*(?:i|ii|a|b)\s*\)/i;
// a party's or counsel's argument is not the court's holding
const SUBM = /\b(learned (?:senior )?(?:counsel|advocate)|(?:counsel|advocate|mr\.?|ms\.?|shri|smt\.?)\b[^.]{0,60}\b(?:submit\w*|contend\w*|argu\w*|urg\w*)|it (?:is|was) (?:submitted|contended|argued|urged)|(?:petitioners?|appellants?|respondents?|defendants?|plaintiffs?|complainants?|accused) (?:submit\w*|contend\w*|argu\w*|urge\w*|has|have) (?:submitted|contended|argued)|(?:the )?(?:submission|contention|argument)s? (?:of|that|is that|was that))\b/i;
function sentences(text) {
  return String(text || '').replace(/\s+/g, ' ').split(/(?<=[.;])\s+(?=[A-Z(“"])/).map((s) => s.trim()).filter((s) => s.length >= 40 && s.length <= 700);
}
const overlap = (s, ts) => { const low = s.toLowerCase(); let n = 0; for (const t of ts) if (low.includes(t)) n += t.length > 6 ? 1.5 : 1; return n; };
const jacc = (a, b) => { const A = new Set(terms(a)), B = new Set(terms(b)); if (!A.size || !B.size) return 0; let i = 0; for (const x of A) if (B.has(x)) i++; return i / (A.size + B.size - i); };
// "Held: ... [16-18]" -> [{text, paras:[16,17,18]}]
function headnoteHeld(h) {
  const s = String(h || ''), at = s.search(/\bHeld\s*:/i), body = at >= 0 ? s.slice(at).replace(/^Held\s*:\s*/i, '') : s;
  const out = [];
  for (const m of body.matchAll(/([^[\]]{30,600}?)\s*\[([\d\s,–-]+)\]/g)) {
    const paras = []; for (const part of m[2].split(',')) { const r = /(\d+)\s*[–-]\s*(\d+)/.exec(part); if (r) { for (let i = +r[1]; i <= +r[2] && paras.length < 12; i++) paras.push(i); } else if (/\d/.test(part)) paras.push(parseInt(part, 10)); }
    out.push({ text: m[1].trim().replace(/^[.;\s]+/, ''), paras });
  }
  return out;
}
const catchwords = (h) => { const s = String(h || ''); const at = s.search(/\bHeld\s*:/i); return (at > 0 ? s.slice(0, at) : '').split(/\s+-\s+/).map((x) => x.trim()).filter(Boolean).slice(0, 5); };

// ---- build ----
// sources: rows from routes/legalai.js research() (paragraph level). heads: Map "COURT/id" -> stored headnote data. hits: engine hits (for "nearest").
function build(q, issue, sources, heads, hits, opt) {
  opt = opt || {}; const ts = issue.terms; const byId = new Map();
  (sources || []).forEach((s, i) => {
    let j = byId.get(s.id);
    if (!j) {
      const y = yearOf(s.date);
      j = { id: s.id, court: s.court || '', court_name: s.court_name || s.court || '', title: scrub(s.title) || 'Judgment', case_no: scrub(s.case_no), date: s.date || '', year: y, citation: cleanCite(s.citation),
        overruled: s.status === 'overruled', status_ref: s.status_ref ? scrub(typeof s.status_ref === 'string' ? s.status_ref : (s.status_ref.by || s.status_ref.title || '')) : '', landmark: !!s.landmark,
        first: i, paras: [], headnote: null };
      const hn = heads && heads.get(String(s.court || '').replace(/^kn/, '') + '/' + s.id); if (hn && hn.headnote) j.headnote = { text: scrub(hn.headnote).slice(0, 1200), held: headnoteHeld(scrub(hn.headnote)), catch: catchwords(scrub(hn.headnote)) };
      byId.set(s.id, j);
    }
    if (j.paras.length < 3) j.paras.push({ n: s.para || 0, text: scrub(s.text), score: +s.score || 0 });
  });
  const J = [...byId.values()];
  const rankOf = new Map((hits || []).map((h, i) => [String(h.id), i]));
  for (const j of J) {
    const ps = j.paras.map((p) => p.score).sort((a, b) => b - a);
    const er = rankOf.has(String(j.id)) ? rankOf.get(String(j.id)) : j.first;
    let rel = (ps[0] || 0) + 0.3 * ps.slice(1).reduce((a, b) => a + b, 0) + 2 / (1 + er);
    if (j.headnote && overlap(j.headnote.text, ts) >= 2) rel += W.headnote;
    const cr = courtRank(j.court, j.court_name);
    let score = rel + W.court * cr + W.recency * recency(j.year) + (j.landmark ? W.landmark : 0);
    if (j.overruled) score *= W.overruled;
    j.score = Math.round(score * 100) / 100; j.court_level = cr;
    j.why = [cr === 3 ? 'Supreme Court' : cr === 2 ? 'High Court' : cr === 1 ? 'Tribunal' : '', j.landmark ? 'landmark' : '', j.year ? String(j.year) : '', j.headnote ? 'Vakpati headnote' : '', j.overruled ? 'OVERRULED' : ''].filter(Boolean);
    const rc = String(j.court || '').replace(/^kn/, '') || 'SC';
    j.report = '/api/research/caselaw/doc/kn' + encodeURIComponent(rc) + '/' + encodeURIComponent(j.id) + '/pdf';
    j.view = '#/judgment/' + encodeURIComponent(j.id) + (j.paras[0] && j.paras[0].n ? '?p=' + j.paras[0].n : '');
  }
  J.sort((a, b) => (a.overruled - b.overruled) || b.score - a.score || (b.year - a.year));
  const live = J.filter((j) => !j.overruled);
  // candidate sentences: stored headnote holdings first (with their paragraphs), then sentences of the matched paragraphs
  const cands = [];
  for (const j of live) {
    if (j.headnote) for (const h of j.headnote.held) cands.push({ text: h.text, j, para: h.paras[0] || 0, paras: h.paras, src: 'headnote' });
    for (const p of j.paras) for (const s of sentences(p.text)) if (!SUBM.test(s)) cands.push({ text: s, j, para: p.n, paras: [p.n], src: 'para' });
  }
  const sc = (c, cue) => overlap(c.text, ts) + (cue.test(c.text) ? 2 : 0) + (c.src === 'headnote' ? 1.5 : 0) + 0.5 * c.j.court_level + Math.min(2, c.j.score / 6);
  const ref = (c) => ({ src: c.src, id: c.j.id, title: c.j.title, court: c.j.court_name, para: c.para, paras: c.paras, view: '#/judgment/' + encodeURIComponent(c.j.id) + (c.para ? '?p=' + c.para : ''), report: c.j.report });
  const ruleC = cands.filter((c) => HOLD.test(c.text) && overlap(c.text, ts) >= 1).sort((a, b) => sc(b, HOLD) - sc(a, HOLD))[0] || null;
  const rule = ruleC ? { text: ruleC.text, from: ref(ruleC) } : null;
  const conditions = [];
  for (const c of cands.filter((x) => COND.test(x.text) && overlap(x.text, ts) >= 1 && (!ruleC || x.text !== ruleC.text)).sort((a, b) => sc(b, COND) - sc(a, COND))) {
    if (conditions.some((k) => jacc(k.text, c.text) > 0.5)) continue;
    conditions.push({ text: c.text, from: ref(c) }); if (conditions.length >= 5) break;
  }
  // propositions: each judgment's best sentence; greedy grouping by shared words
  const best = (j) => { const cs = cands.filter((c) => c.j === j); return cs.sort((a, b) => sc(b, HOLD) - sc(a, HOLD))[0] || { text: (j.paras[0] && j.paras[0].text) || j.title }; };
  const groups = [];
  for (const j of J.slice(0, opt.max || 10)) {
    const b = j.overruled ? { text: 'Marked overruled' } : best(j), key = j.headnote && j.headnote.catch[0] ? j.headnote.catch.join(' ') : b.text;
    const g = j.overruled ? groups.find((x) => x.overruled) : groups.find((x) => !x.overruled && jacc(x.key, key) >= 0.3);
    if (g) g.items.push(j.id); else groups.push({ proposition: j.overruled ? 'Overruled - do not rely on these' : String(b.text).slice(0, 220), key, items: [j.id], overruled: j.overruled });
  }
  groups.sort((a, b) => a.overruled - b.overruled);
  // practical "how it can be": steps built only from what was found
  const practical = [], top = live[0], sc1 = live.find((j) => j.court_level === 3), hc1 = live.find((j) => j.court_level === 2);
  const cite = (j, n) => j.title + (j.year ? ' (' + j.year + ')' : '') + (n ? ', para ' + n : '');
  if (sc1) practical.push({ text: 'Lead with the Supreme Court: ' + cite(sc1, sc1.paras[0] && sc1.paras[0].n) + '. It binds every court.', id: sc1.id, view: sc1.view });
  else if (top) practical.push({ text: 'Lead with ' + cite(top, top.paras[0] && top.paras[0].n) + ' (no Supreme Court judgment matched this question in the library).', id: top.id, view: top.view });
  if (conditions.length) practical.push({ text: 'Show the court each condition is met, one by one, with the paragraph that states it (' + conditions.length + ' found above). Put the facts and documents against each.' });
  if (hc1) practical.push({ text: 'Add the High Court view: ' + cite(hc1, hc1.paras[0] && hc1.paras[0].n) + '.', id: hc1.id, view: hc1.view });
  const dead = J.filter((j) => j.overruled);
  if (dead.length) practical.push({ text: 'Do not rely on ' + dead.slice(0, 3).map((j) => j.title + (j.status_ref ? ' (overruled: ' + j.status_ref + ')' : '')).join('; ') + '. Expect the other side to cite it and answer that it is overruled.', warn: true });
  if (issue.sections[0]) practical.push({ text: 'Read the text of ' + KL[issue.sections[0].kind] + ' ' + issue.sections[0].num + (issue.sections[0].act ? ', ' + issue.sections[0].act : '') + ' with these judgments (Bare Act link below).' });
  if (J.length) practical.push({ text: 'Read each cited paragraph in the Vakpati Law Report before filing.' });
  const warnings = dead.map((j) => j.title + ' is marked OVERRULED' + (j.status_ref ? ' by ' + j.status_ref : '') + '. Do not rely on it.');
  const nearest = J.length ? [] : (hits || []).slice(0, 5).map((h) => ({ id: h.id, title: scrub(h.title || h.parties || 'Judgment'), court: h.court || '', date: h.decision_date || h.date || '', citation: cleanCite(h.citation), view: '#/judgment/' + encodeURIComponent(h.id), overruled: h.status === 'overruled' }));
  return { q, issue: { label: issue.label, sections: issue.sections, topics: issue.topics.map((t) => t.label), terms: ts }, rule, conditions, groups: groups.map(({ key, ...g }) => g), judgments: J.slice(0, opt.max || 10).map(({ first, ...j }) => j), practical, warnings, nearest, found: J.length };
}
// 79k tiered order (owner rule, permanent): landmark and Important first, then Supreme Court (larger bench first), High Court larger bench, High Court division bench, High Court single, tribunals, others; overruled always last.
function tierOf(h) {
  const cr = courtRank(h.court, h.court_name), bench = Number(h.bench || h.bench_size || 0) || 0;
  if (h.landmark || h.important) return 0;
  if (cr === 3) return bench >= 3 ? 1 : 2;
  if (cr === 2) return bench >= 3 ? 3 : bench === 2 ? 4 : 5;
  if (cr === 1) return 6;
  return 7;
}
// lists for Case no. / Citation / Party / Judge: the same order rules, without the note
function rankList(hits, opt) {
  const rows = (hits || []).map((h, i) => { const y = yearOf(h.decision_date || h.date), cr = courtRank(h.court, h.court_name); let s = 2 / (1 + i) + W.court * cr + W.recency * recency(y) + (h.landmark ? W.landmark : 0); const ov = h.status === 'overruled' || !!h.overruled || !!h.treat; if (ov) s *= W.overruled;
    const rc = String(h.folder || h.court || 'SC').replace(/^kn/, '');
    return { id: h.id, title: scrub(h.title || h.parties || 'Judgment'), court: h.court_name || h.court || '', date: h.decision_date || h.date || '', year: y, citation: cleanCite(h.citation), case_no: scrub(h.case_no), overruled: ov, landmark: !!h.landmark, snip: scrub(String(h.snip || '').replace(/<[^>]*>/g, '')).slice(0, 300), score: Math.round(s * 100) / 100, view: '#/judgment/' + encodeURIComponent(h.id), report: '/api/research/caselaw/doc/kn' + encodeURIComponent(rc) + '/' + encodeURIComponent(h.id) + '/pdf' }; });
  if (!opt || opt.tiers !== false) for (const r of rows) r.tier = tierOf(hits.find((h) => String(h.id) === String(r.id)) || {});
  rows.sort((a, b) => (a.overruled - b.overruled) || ((opt && opt.tiers === false) ? 0 : (a.tier - b.tier)) || (b.score - a.score));
  return rows.slice(0, (opt && opt.max) || 15);
}
const KINDS = ['auto', 'question', 'caseno', 'citation', 'party', 'judge'];
// which search a query takes (chip wins; else rules)
function route(q, kind) {
  const k = KINDS.includes(kind) ? kind : 'auto'; if (k !== 'auto') return k;
  const t = String(q || '').trim();
  if (/^(?:\(\d{4}\)\s*\d+\s+[a-z.]+\s+\d+|\[\d{4}\]\s*\d+\s+[a-z.]+\s+\d+|air\s+\d{4}\s+[a-z]+\s+\d+|\d{4}\s+insc\s+\d+|(?:kcl\s+)?\d{4}\s+[a-z0-9]{1,8}\s+\d{1,6})$/i.test(t)) return 'citation';
  if (/^[a-z.()/ ]{1,20}\s*(?:no\.?\s*)?\d{1,7}\s*(?:of|\/)\s*(?:19|20)\d{2}$/i.test(t)) return 'caseno';
  return 'question';
}
module.exports = { detect, queries, build, rankList, tierOf, route, courtRank, recency, yearOf, headnoteHeld, sentences, scrub, cleanCite, W, TOPICS, KINDS, BANNED };
