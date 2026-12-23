'use strict';
// Acts keep-updated (owner order 18.12.2026). Pure helpers, no network and no database.
//  1. kind(): is an uploaded PDF a consolidated Act or an Amendment Act?
//  2. decide(): may a newer consolidated text replace the stored one by itself?
//  3. parseChanges() / preview() / apply(): read the changes an Amendment Act makes, show them against the current text, apply only what is safe.
// Rule of this file: a change is applied only when the old words are found exactly once in the named section; everything else is shown to the
// Super Admin as "do by hand". Nothing here ever edits text that was not named by the Amendment Act.
const AU = require('./actupload');

const Q = (s) => String(s || '').replace(/[\u201c\u201d\u201e]/g, '"').replace(/[\u2018\u2019]/g, "'");
const nb = (s) => AU.norm(String(s || '').replace(/,?\s*(?:18|19|20)\d{2}\s*$/, ''));
const numKey = (n) => { const m = /^(\d+)([A-Z]*)$/.exec(n); return m ? [parseInt(m[1], 10), m[2]] : [0, String(n)]; };
const cmpNum = (a, b) => { const x = numKey(a), y = numKey(b); return x[0] !== y[0] ? x[0] - y[0] : (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0); };

// ---- 1. what kind of file is it?
function kind(text, info) {
  const head = Q(String(text || '').split('\n').slice(0, 120).join('\n'));
  const title = String((info && info.title) || '');
  if (/\b(repealing(?:\s+and\s+amending)?)\s+(act|ordinance)\b/i.test(title) || /\bAN\s+ACT\s+to\s+repeal\b/i.test(head)) return 'repeal';
  if (/\bamendment\b[^\n]{0,40}\b(act|ordinance)\b/i.test(title) || /\bamending\s+act\b/i.test(title)) return 'amendment';
  if (/\bAn\s+Act\s+(?:further\s+)?to\s+amend(?!\s+and\s+(?:codify|consolidate|declare))\b/i.test(head) && !/ARRANGEMENT OF SECTIONS/i.test(head)) return 'amendment';
  return 'consolidated';
}

// the Act an Amendment Act amends: "to amend the Indian Evidence Act, 1872"; returns {title, year} or null
function target(text) {
  const head = Q(String(text || '').split('\n').slice(0, 200).join(' ').replace(/\s+/g, ' '));
  const m = /to\s+amend\s+(?:further\s+)?(?:the\s+)?([A-Z][A-Za-z0-9 ,&()'.\-\/]{3,140}?\b(?:Act|Code|Sanhita|Adhiniyam)),?\s*((?:18|19|20)\d{2})/.exec(head);
  return m ? { title: m[1].trim(), year: +m[2] } : null;
}
function findTarget(rows, t) {
  if (!t) return [];
  const want = nb(t.title);
  return (rows || []).filter((r) => r.year === t.year && nb(r.name) === want);
}

// section-wise commencement: the Amendment Act does not say when it applies by itself
function commencement(text) {
  return /(come|comes)\s+into\s+force\s+on\s+such\s+date\s+as\s+the\s+(?:Central|State)\s+Government\s+may[^.]{0,80}notification|different\s+dates\s+(?:may\s+be\s+)?appointed|different\s+provisions\s+of\s+this\s+Act/i.test(Q(text).replace(/\s+/g, ' '));
}

// the date the Amendment Act received assent, from its first lines: "[5th April, 2024.]"
function assentDate(text) {
  const h = String(text || '').split('\n').slice(0, 80).join('\n');
  const m = /\[?\s*(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+),?\s+((?:19|20)\d{2})\s*\.?\s*\]/.exec(h);
  if (!m) return null;
  const mo = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 }[m[2].toLowerCase()];
  if (!mo) return null;
  const iso = m[3] + '-' + String(mo).padStart(2, '0') + '-' + String(+m[1]).padStart(2, '0');
  return Date.parse(iso) <= Date.now() ? iso : null;
}

// ---- 2. may a newer consolidated text replace the stored one by itself?
// stored {as_on, count}; fresh {as_on, count, split ('draft-auto-pass' when the rules split it cleanly)}; repealed: the register shows the Act as repealed
function decide(stored, fresh, repealed) {
  if (repealed) return { auto: false, why: 'The register shows this Act as repealed or no longer in force.' };
  if (!stored || !stored.count) return { auto: false, why: 'There is no stored text to compare with.' };
  if (!stored.as_on) return { auto: false, why: 'The stored text has no as-on date, so the new file cannot be shown to be newer.' };
  if (!fresh.as_on) return { auto: false, why: 'The new file does not state an as-on date.' };
  if (fresh.as_on <= stored.as_on) return { auto: false, why: 'The new file is as on ' + fresh.as_on + ', which is not later than the stored text (' + stored.as_on + ').' };
  if (fresh.split !== 'draft-auto-pass') return { auto: false, why: 'The new text could not be split into sections with confidence.' };
  if (stored.count > 2 && fresh.count < Math.ceil(stored.count * 0.85)) return { auto: false, why: 'The number of sections fell from ' + stored.count + ' to ' + fresh.count + '.' };
  return { auto: true, why: 'newer as-on date (' + fresh.as_on + ' after ' + stored.as_on + '), ' + fresh.count + ' sections against ' + stored.count };
}

// ---- 3. read the changes
// the amending Act's own sections: "2. Amendment of section 5.—In section 5 ..."
function amendingSections(text) {
  const lines = String(text || '').split('\n'), out = []; let cur = null, started = false;
  for (const l of lines) {
    const m = /^\s{0,10}(\d{1,3})\.\s+(\S.*)$/.exec(l);
    if (m && (+m[1] === 1 || (cur && +m[1] === cur.n + 1))) { cur = { n: +m[1], text: l.trim() }; out.push(cur); started = true; continue; }
    if (started && cur) cur.text += '\n' + l;
  }
  return out;
}
const WORDS = '(?:words?|figures?|expressions?|letters?|brackets?|signs?|punctuation|numbers?|abbreviations?)';
function wsRx(s) { return new RegExp(String(s).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'g'); }

function parseChanges(text) {
  const out = []; let id = 0;
  for (const sec of amendingSections(text)) {
    const body = Q(sec.text), flat = body.replace(/\s+/g, ' ');
    if (sec.n === 1 && /short title/i.test(flat)) continue;
    if (!/principal\s+Act|section\s+\d/i.test(flat)) continue;
    // whole-section changes
    let m;
    const shalls = (flat.match(/shall\s+be\s+(?:substituted|inserted|omitted|repealed)/gi) || []).length, otherAct = !/principal\s+Act/i.test(flat) && /\bsection\s+\d+[A-Z]{0,3}\s+of\s+(?:the\s+)?(?!principal\b)[A-Z][^,;]{3,80}(?:Act|Code|Sanhita),?\s*\d{4}/.test(flat);
    if (otherAct) { out.push({ id: ++id, from: sec.n, op: 'manual', section: null, raw: flat.slice(0, 500) }); continue; }
    if ((m = /\b(?:For|for)\s+section\s+(\d+[A-Z]{0,3})\b[^"]*?following\s+section\s+shall\s+be\s+substituted[^"]*?"([\s\S]+)"\s*\.?\s*$/.exec(body))) {
      out.push({ id: ++id, from: sec.n, op: 'replace_section', section: m[1], text: m[2].trim(), raw: flat.slice(0, 400) }); continue;
    }
    if ((m = /\b(?:After|after)\s+section\s+(\d+[A-Z]{0,3})\b[^"]*?following\s+sections?\s+shall\s+be\s+inserted[^"]*?"([\s\S]+)"\s*\.?\s*$/.exec(body))) {
      const nm = /^\s*(\d+[A-Z]{0,3})\.\s/.exec(m[2]);
      out.push({ id: ++id, from: sec.n, op: 'insert_section', anchor: m[1], section: nm ? nm[1] : null, text: m[2].trim(), raw: flat.slice(0, 400) }); continue;
    }
    if ((m = /\bsection\s+(\d+[A-Z]{0,3})\s+(?:of\s+the\s+principal\s+Act\s+)?shall\s+be\s+(?:omitted|repealed)/i.exec(flat)) && !/\bwords?\b/i.test(flat.slice(0, m.index + 30)) && !/\b(?:sub-section|clause|paragraph|proviso|explanation|item)\b[^;]{0,60}\bsection\s+\d/i.test(flat.slice(Math.max(0, m.index - 80), m.index + m[0].length)) && shalls === 1) {
      out.push({ id: ++id, from: sec.n, op: 'omit_section', section: m[1], raw: flat.slice(0, 400) }); continue;
    }
    // word-level changes inside a named section
    const sm = /\b(?:In|in)\s+(?:the\s+)?section\s+(\d+[A-Z]{0,3})\b/.exec(flat) || /\b(?:In|in)\s+(?:sub-section\s*\([^)]+\)\s+of\s+)?section\s+(\d+[A-Z]{0,3})\b/.exec(flat);
    const section = sm ? sm[1] : null, before = out.length;
    const ops = [
      [new RegExp('for\\s+(?:the\\s+)?' + WORDS + '?\\s*"([^"]+)"\\s*,?\\s*(?:the\\s+' + WORDS + '\\s*)?"([^"]+)"\\s*shall\\s+be\\s+substituted', 'gi'), 'substitute'],
      [new RegExp('for\\s+(?:the\\s+)?' + WORDS + '?\\s*"([^"]+)"\\s*,?\\s*substitute\\s+(?:the\\s+' + WORDS + '\\s*)?"([^"]+)"', 'gi'), 'substitute'],
      [new RegExp('after\\s+the\\s+' + WORDS + '\\s*"([^"]+)"\\s*,?\\s*the\\s+' + WORDS + '\\s*"([^"]+)"\\s*shall\\s+be\\s+inserted', 'gi'), 'insert_after'],
      [new RegExp('the\\s+' + WORDS + '\\s*"([^"]+)"\\s*shall\\s+be\\s+omitted', 'gi'), 'omit_words'],
    ];
    for (const [rx, op] of ops) { let w; while ((w = rx.exec(flat))) out.push({ id: ++id, from: sec.n, op, section, find: w[1], repl: w[2] != null ? w[2] : null, raw: w[0].slice(0, 300) }); }
    if (out.length > before && shalls > out.length - before) out.push({ id: ++id, from: sec.n, op: 'manual', section, raw: 'Part of this section could not be read: ' + flat.slice(0, 450) });
    if (out.length === before) out.push({ id: ++id, from: sec.n, op: 'manual', section, raw: flat.slice(0, 500) });
    else if (out.slice(before).some((c) => !c.section)) out.slice(before).forEach((c) => { if (!c.section) c.op = 'manual'; });
  }
  return out;
}

// ---- show each change against the current sections (sections: [{num, heading, text, status}])
function preview(sections, changes) {
  const by = new Map((sections || []).map((s) => [String(s.num), s]));
  return (changes || []).map((c) => {
    const r = { ...c, ok: false, why: '', before: null, after: null };
    const s = c.section ? by.get(String(c.section)) : null;
    if (c.op === 'manual') { r.why = 'This change is not in a form the portal can read; do it by hand.'; return r; }
    if (c.op === 'insert_section') {
      const a = by.get(String(c.anchor));
      if (!a) { r.why = 'Section ' + c.anchor + ' (to insert after) is not in the current text.'; return r; }
      if (!c.section) { r.why = 'The number of the new section could not be read.'; return r; }
      if (by.has(String(c.section))) { r.why = 'Section ' + c.section + ' already exists.'; return r; }
      r.ok = true; r.after = c.text; return r;
    }
    if (!s) { r.why = 'Section ' + c.section + ' is not in the current text.'; return r; }
    r.before = s.text;
    if (c.op === 'replace_section') { r.ok = true; r.after = c.text; return r; }
    if (c.op === 'omit_section') { r.ok = true; r.after = '[Omitted]'; return r; }
    const hits = String(s.text).match(wsRx(c.find));
    if (!hits) { r.why = 'The words "' + c.find + '" were not found in section ' + c.section + '.'; return r; }
    if (hits.length > 1) { r.why = 'The words "' + c.find + '" occur ' + hits.length + ' times in section ' + c.section + '; choose which by hand.'; return r; }
    r.after = String(s.text).replace(wsRx(c.find), () => (c.op === 'omit_words' ? '' : c.op === 'insert_after' ? c.find + ' ' + c.repl : c.repl)).replace(/[ \t]{2,}/g, ' ');
    r.ok = true; return r;
  });
}

// apply the changes that are ok and not skipped; returns {sections, applied:[ids], left:[ids]}
function apply(sections, changes, skip, label) {
  const pv = preview(sections, changes), skipSet = new Set((skip || []).map(Number));
  let secs = (sections || []).map((s) => ({ ...s })); const applied = [], left = [];
  const idx = () => new Map(secs.map((s, i) => [String(s.num), i]));
  for (const c of pv) {
    if (!c.ok || skipSet.has(c.id)) { left.push(c.id); continue; }
    const ix = idx();
    if (c.op === 'insert_section') {
      const n = { num: String(c.section), heading: '', part: '', text: c.text, status: 'in_force', notes: [] };
      secs.splice(ix.get(String(c.anchor)) + 1, 0, n);
    } else {
      const s = secs[ix.get(String(c.section))];
      if (c.op === 'omit_section') { s.text = '[Omitted by ' + label + ']'; s.status = 'omitted'; }
      else { s.text = c.after; if (c.op === 'replace_section') s.status = 'in_force'; }
    }
    applied.push(c.id);
    // later changes see the new text
    const rest = pv.filter((x) => x.id > c.id && x.ok);
    if (rest.length) { const re = preview(secs, rest); re.forEach((x) => { const o = pv.find((p) => p.id === x.id); Object.assign(o, x); }); }
  }
  return { sections: secs, applied, left };
}

module.exports = { kind, target, findTarget, commencement, assentDate, decide, amendingSections, parseChanges, preview, apply, nb, cmpNum };
