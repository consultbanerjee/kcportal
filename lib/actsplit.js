'use strict';
// Act splitter (owner order 18.12.2026, Fable design check 03:44).
// Rules first: the "Arrangement of sections" table gives the list of expected sections; the body starts are found by line number, in that order.
// The splitter NEVER edits text: it only decides which source lines belong to which bucket (front, toc, section, tail). The server slices; a model may only
// be asked (later) to name line numbers where the rules and the table disagree. Every line goes to exactly one bucket, so nothing can be lost or changed.
const FOOT = /^(Subs\.|Ins\.|Rep\.|Omitted|The words|The word|Added|Clause|Sub-section|Section|Paragraph|Proviso|Renumbered|Re-numbered|See |Ibid|For |Substituted|Inserted|Repealed|Certain words|This Act|The Act|The proviso|The explanation|The entry|Now|Vide|Ceased|Came into|In the)/i;
const END_BODY = /^\s*(THE\s+)?(FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH)?\s*SCHEDULE\b|^\s*LIST OF AMENDING ACTS|^\s*LIST OF ABBREVIATIONS|^\s*STATEMENT OF OBJECTS/;
const FOOT2 = /(w\.e\.f\.|\bibid\b|by Act \d+ of \d{4}|\bs\. \d+|\bre-?lettered\b|\bre-?numbered\b|omitted by|\bSubs\b|\bIns\b|\brep\. by)/i;
const ENTRY = /^\s{0,8}(\d{1,3}[A-Z]{0,3})\.\s*(.*\S)\s*$/;
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const numKey = (n) => { const m = /^(\d+)([A-Z]*)$/.exec(n); return m ? [parseInt(m[1], 10), m[2]] : [0, n]; };
const after = (a, b) => { const x = numKey(a), y = numKey(b); return x[0] !== y[0] ? x[0] > y[0] : x[1] > y[1]; };

const wordsHit = (h, win) => { const w = String(h).toLowerCase().split(/[^a-z0-9]+/).filter((x) => x.length > 3); if (!w.length) return true; return w.filter((x) => win.includes(x)).length / w.length >= 0.6; };

function parseToc(lines) {
  let a = -1;
  for (let i = 0; i < Math.min(lines.length, 500); i++) if (/ARRANGEMENT OF SECTIONS?/i.test(lines[i])) { a = i; break; }
  if (a < 0) return { a: -1, end: 0, entries: [] };
  let end = lines.length;
  // 79y: the table itself may list "PREAMBLE" as its first line; that word ends the table only after a numbered entry has been seen
  let seen = false;
  for (let i = a + 1; i < lines.length; i++) {
    if (/^\s*(\[?\(?ACT NO\b|\(?Act No\b|An Act |AN ACT |WHEREAS)/.test(lines[i]) || (seen && /^\s*PREAMBLE/.test(lines[i]))) { end = i; break; }
    if (ENTRY.test(lines[i])) seen = true;
  }
  // the title line repeated just before "ACT NO." belongs to the body, not to the table
  while (end > a + 1 && /^\s*(THE |The )?[A-Z0-9 ,.()&'\u2019-]{6,}\d?\s*$/.test(lines[end - 1]) && !ENTRY.test(lines[end - 1])) end--;
  const entries = []; let last = null;
  for (let i = a + 1; i < end; i++) {
    const l = lines[i]; const m = ENTRY.exec(l);
    if (m && (!last || after(m[1], last.num) || (m[1] === last.num && false))) { last = { num: m[1], heading: m[2].trim(), line: i }; entries.push(last); continue; }
    if (!last) continue;
    if (/^\s*\d+\s*$/.test(l) || !l.trim() || /^\s*(SECTIONS?|CHAPTER|PART|THE SCHEDULE)\b/i.test(l)) continue;
    if (/^\s{25,}[A-Z0-9 ,.'()&\u2019-]+$/.test(l)) continue; // centred capitals = chapter title
    if (/[A-Z]{3}/.test(l) && !/[a-z]/.test(l)) continue; // 79y: a line all in capitals is a chapter or part title wherever it sits, never part of a section heading
    if (/^\s{2,}\S/.test(l)) last.heading += ' ' + l.trim();
  }
  return { a, end, entries };
}

function splitAct(text) {
  const lines = String(text).split('\n');
  const problems = []; const toc = parseToc(lines);
  const sections = []; let pos = toc.end;
  for (const e of toc.entries) {
    const rx = new RegExp('^\\s{0,12}(?:[\\[*]\\s?)*(?:\\d{1,3}[\\[\\s*]+)?(?:[\\[*]\\s?)*' + e.num + '\\]?\\.\\s*(?=\\S)');
    let pick = -1, loose = -1; const want = norm(e.heading).slice(0, 18);
    // 79y: a section the table shows as repealed or omitted is confirmed by the same word at its place in the body; a heading is also confirmed by its first sentence
    const gone = /^\[?\s*(repealed|omitted)\b/i.test(e.heading.trim()), lead = norm(e.heading.split(/\.(\s|$)/)[0]);
    for (let i = pos; i < lines.length; i++) {
      if (END_BODY.test(lines[i]) && sections.length && i > pos + 5) { /* a schedule may still repeat section numbers: stop looking for body starts */ break; }
      const m = rx.exec(lines[i]); if (!m) continue;
      const rest = lines[i].slice(m[0].length); if (FOOT.test(rest.trim()) || (FOOT2.test(rest) && !/\u2014/.test(lines[i]) && !/^\s*\[/.test(rest))) continue;
      if (loose < 0) loose = i;
      const win = norm(lines.slice(Math.max(pos, i - 6), i + 4).join(' '));
      if (!want || win.includes(want) || wordsHit(e.heading, win)) { pick = i; break; }
      if (lead.length >= 6 && win.includes(lead)) { pick = i; break; }
      if (gone && /(\brep\.|\brepealed\b|\bomitted\b|\bomit\.)/i.test(lines.slice(i, i + 3).join(' '))) { pick = i; break; }
    }
    if (pick < 0 && loose >= 0) { pick = loose; problems.push('heading not confirmed for ' + e.num); }
    if (pick < 0) { problems.push('section ' + e.num + ' not found in body'); continue; }
    sections.push({ num: e.num, heading: e.heading, start: pick }); pos = pick + 1;
  }
  // end of body: the first schedule / amending list after the last start
  let bodyEnd = lines.length;
  if (sections.length) { for (let i = sections[sections.length - 1].start + 1; i < lines.length; i++) if (END_BODY.test(lines[i])) { bodyEnd = i; break; } }
  for (let k = 0; k < sections.length; k++) {
    const s = sections[k]; s.end = k + 1 < sections.length ? sections[k + 1].start : bodyEnd;
    s.text = lines.slice(s.start, s.end).join('\n').replace(/\s+$/, '');
  }
  const first = sections.length ? sections[0].start : lines.length;
  const buckets = { front: [0, toc.a >= 0 ? toc.a : first], toc: toc.a >= 0 ? [toc.a, toc.end] : [0, 0], pre: [toc.end, first], tail: [bodyEnd, lines.length] };
  const checks = {
    toc_found: toc.entries.length > 0,
    all_sections_found: sections.length === toc.entries.length,
    count: { toc: toc.entries.length, found: sections.length },
    headings_confirmed: !problems.some((p) => /heading not confirmed/.test(p)),
    in_order: sections.every((s, i) => i === 0 || s.start > sections[i - 1].start),
    no_loss: true,
  };
  // every line in exactly one bucket: front + toc + pre + sections + tail joined must be the source (checked on the non-whitespace stream)
  const parts = [lines.slice(...buckets.front), lines.slice(...buckets.toc), lines.slice(...buckets.pre), ...sections.map((s) => lines.slice(s.start, s.end)), lines.slice(...buckets.tail)];
  const strip = (x) => x.replace(/\s+/g, '');
  const rejoined = parts.map((p) => p.join('\n')).join('\n');
  checks.no_loss = strip(rejoined) === strip(String(text)) || toc.a < 0 && false;
  // when front and toc overlap or a region is empty the join can still be equal; if the table is missing nothing is sent
  const pass = checks.toc_found && checks.all_sections_found && checks.headings_confirmed && checks.in_order && checks.no_loss;
  return { lines: lines.length, toc: toc.entries, sections, buckets, checks, problems, status: pass ? 'draft-auto-pass' : 'draft-flagged' };
}

module.exports = { splitAct, parseToc };
