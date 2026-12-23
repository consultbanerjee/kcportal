'use strict';
// JUDGMENT "ASK", QUOTES-ONLY (owner decision 23.12.2026, release 79q). Pure rules, no AI, no network.
// Takes the structured note built by lib/judgnote.js and keeps ONLY the passages of the judgments themselves, each with its case name and
// paragraph number. Everything written about a judgment is left out: the rule line, the conditions list, the propositions, the practical
// steps, the warnings in sentence form and every headnote. A passage with no paragraph number is not shown as a quote; its judgment is
// listed under "more" so the reader can open it.
const MAXLEN = 1500;

function quotes(note, opt) {
  opt = opt || {}; const max = opt.max || 20; const out = [], more = [];
  for (const j of (note && note.judgments) || []) {
    const base = { id: j.id, title: j.title, court: j.court_name || j.court || '', date: j.date || '', citation: j.citation || '', case_no: j.case_no || '', overruled: !!j.overruled, landmark: !!j.landmark, report: j.report };
    const seen = new Set(); let any = false;
    for (const p of j.paras || []) {
      const n = parseInt(p.n, 10) || 0, text = String(p.text || '').trim();
      if (!n || !text || seen.has(n)) continue;
      seen.add(n); any = true;
      if (out.length < max) out.push({ ...base, para: n, text: text.slice(0, MAXLEN), cut: text.length > MAXLEN, view: '#/judgment/' + encodeURIComponent(j.id) + '?p=' + n });
    }
    if (!any) more.push({ id: j.id, title: j.title, court: base.court, date: base.date, overruled: base.overruled, view: '#/judgment/' + encodeURIComponent(j.id) });
  }
  const iss = (note && note.issue) || {};
  return { mode: 'quotes', q: note ? note.q : '', issue: { label: iss.label || '', sections: iss.sections || [], topics: iss.topics || [], terms: iss.terms || [] },
    quotes: out, more: more.slice(0, 10), nearest: (note && note.nearest) || [], found: out.length, judgments: [] };
}

module.exports = { quotes, MAXLEN };
