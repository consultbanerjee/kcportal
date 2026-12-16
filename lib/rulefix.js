'use strict';
// Vakpati-2: rules-only judgment text cleaning (ONE-MACHINE PLAN steps 2-4, owner 16.12.2026). No model, no network.
// clean(court, raw) -> {text, path:'skip-model'|'model-flagged', flags, numbered, paras, ok, ms, ...}; ok=false means the safety check failed: keep the raw text.
// The raw text is never changed in place: clean() returns a NEW text plus the facts needed to check it.
const NL = '\n';
const alnum = (s) => String(s || '').replace(/[^A-Za-z0-9ऀ-ॿঀ-৿]/g, '');
const digitsOf = (s) => String(s || '').replace(/[^0-9]/g, '');
const END = /[.?!:;)"'”’—]$/;
const HDR = /^\s*(adv\b|advs\b|mr\.|ms\.|mrs\.|dr\.|sri\b|smt\b|…|\.\.\.|for the\b|before\b|the hon|date\s*:|appearance|versus\b|vs\b|v\.|\(?[A-Z .,&'-]{3,}\)?\s*$)/i;
const SIG = /^\s*\(.{3,60}[,.]?\s*J{1,2}\.?\)?\s*$|^\s*\(.{3,60}\)\s*$/;
const NUMSTART = /^\s{0,2}(\d{1,3})[.)]?\s+\S/;

function stripPageJunk(lines, removed) {
  // a form feed (\x0c) marks a page break; header/footer lines follow it
  const counts = new Map();
  for (const l of lines) { const k = l.t.trim(); if (k && k.length < 90) counts.set(k, (counts.get(k) || 0) + 1); }
  const out = []; let afterBreak = 0;
  for (const l of lines) {
    if (l.ff) afterBreak = 3;
    const k = l.t.trim();
    if (afterBreak > 0 && k) {
      afterBreak--;
      const isNum = /^\d{1,4}$/.test(k);
      const isSCR = /S\.C\.R\./.test(k) && /^\d{0,4}\s*\[?\d{4}\]?\s*\d*\s*S\.C\.R\.\s*\d*$/.test(k);
      const isDSCR = /^digital supreme court reports$/i.test(k);
      const rep = (counts.get(k) || 0) >= 3 && k.length < 80;
      if (isNum || isSCR || isDSCR || rep) { removed.push(k); continue; }
      afterBreak = 0;
    }
    out.push(l);
  }
  return out;
}

function dehyphen(paras) {
  const vocab = new Set(); for (const p of paras) for (const w of p.match(/[a-z]{3,}/g) || []) vocab.add(w);
  return paras.map((p) => p.replace(/([A-Za-z]{2,})-\s+([a-z]{2,})/g, (m, a, b) => {
    // only a break that was at a line end is joined (the caller joined lines with one space)
    const j = (a + b).toLowerCase();
    return vocab.has(j) && !vocab.has((a + '-' + b).toLowerCase()) && !/^(non|pre|re|anti|co|sub|inter|ex|self|cross)$/i.test(a) ? a + b : m;
  }));
}

function splitCalhc(lines) {
  // lines: non-empty trimmed-right strings with leading indent kept
  let bodyAt = lines.findIndex((l) => l.trim().length >= 50 && !HDR.test(l));
  if (bodyAt < 0) bodyAt = lines.length;
  const head = lines.slice(0, bodyAt).map((l) => l.trim());
  let tailAt = lines.length; while (tailAt > bodyAt && SIG.test(lines[tailAt - 1])) tailAt--;
  const tail = lines.slice(tailAt).map((l) => l.trim());
  const body = []; let cur = null;
  for (let i = bodyAt; i < tailAt; i++) {
    const l = lines[i]; const indented = /^\s+\S/.test(l); const t = l.trim();
    if (cur === null) { cur = t; continue; }
    if (indented && END.test(cur)) { body.push(cur); cur = t; } else cur += ' ' + t;
  }
  if (cur !== null) body.push(cur);
  return { head, body, tail };
}

function flagsOf(paras, joined) {
  const f = [];
  paras.forEach((p, i) => {
    let why = null;
    if (/[|¢§~^�]/.test(p)) why = 'stray symbol';
    else if (/\b[a-z]{2,}\d+[a-z]*\b|\b[a-z]*\d+[a-z]{2,}\b/.test(p.replace(/\b\d+(st|nd|rd|th|s)\b/gi, ''))) why = 'digit inside word';
    else if (/\b[a-z]*[bcdfghjklmnpqrstvwxz]{6,}[a-z]*\b/.test(p)) why = 'consonant run';
    else if (joined && /^[a-z]/.test(p) && i > 0) why = 'paragraph starts lowercase';
    if (why) f.push({ i, why });
  });
  return f;
}

function clean(court, raw) {
  const t0 = process.hrtime.bigint();
  const src = String(raw || '').replace(/\r\n?/g, NL).replace(/\x08/g, '');
  const lines = src.split(NL).map((t) => ({ t: t.replace(/\x0c/g, '').replace(/\s+$/, ''), ff: t.indexOf('\x0c') >= 0 }));
  const removed = [];
  const kept = stripPageJunk(lines, removed).map((l) => l.t).filter((t) => t.trim() !== '');
  const res = { court, path: 'rules', existingNumbers: 0, numbered: false, paras: 0, gap: false };
  let paras, head = [], tail = [], marks = false;
  const nums = kept.map((l) => (NUMSTART.exec(l) || [])[1]).filter(Boolean).map(Number);
  // existing numbering = at least 3 numbered paragraph starts that run 1,2,3...
  let run = 0, expect = 1, hits = 0; for (const n of nums) { if (n === expect) { hits++; expect++; } else if (n > expect && n - expect <= 3) { res.gap = true; expect = n + 1; hits++; } }
  res.existingNumbers = hits;
  if (hits >= 3) {
    // already numbered (Supreme Court style): keep the layout, only strip junk and join soft-wrapped lines inside a numbered paragraph
    // numbered judgments keep their own layout: lines stay as they are, only page junk is removed and line-end hyphens are healed
    paras = kept.map((l) => l.trim()); res.keepLayout = true;
  } else if (court === 'CALHC') {
    const s = splitCalhc(kept); head = s.head; tail = s.tail; paras = s.body;
    const bodyParas = paras.filter((p) => p.length >= 60).length;
    if (bodyParas >= 3) { let n = 0; paras = paras.map((p) => (p.length >= 60 ? '\u0001' + (++n) + '\u0002 ' + p : p)); res.numbered = true; res.paras = n; marks = true; }
  } else {
    // Supreme Court text with no numbers: layout differs by section, so rules only join and strip; numbering is left to the model path
    paras = kept.map((l) => l.trim()); res.needsModelNumbering = true;
  }
  paras = dehyphen(paras);
  const textM = head.concat(paras, tail).join(res.keepLayout ? NL : NL + NL);
  const text = textM.replace(/\u0001(\d+)\u0002/g, '[$1]');
  const flags = flagsOf(paras.map((p) => p.replace(/^\u0001\d+\u0002 /, '')), !(res.needsModelNumbering || res.keepLayout));
  if (res.gap) flags.push({ i: -1, why: 'numbering gap' });
  if (res.needsModelNumbering) flags.push({ i: -1, why: 'needs numbering' });
  res.flags = flags.length; res.flagReasons = flags.reduce((a, x) => (a[x.why] = (a[x.why] || 0) + 1, a), {});
  res.path = flags.length === 0 ? 'skip-model' : 'model-flagged';
  // invariant: letters/digits unchanged except the removed page header/footer lines and the paragraph markers
  const bare = textM.replace(/\u0001\d+\u0002 /g, '');
  const want = alnum(src.replace(/\x0c/g, '')) ;
  let remov = alnum(removed.join(''));
  const got = alnum(bare);
  res.ok = got.length + remov.length === want.length && digitsOf(bare) .length + digitsOf(removed.join('')).length === digitsOf(src).length;
  res.removedLines = removed.length; res.inLen = raw.length; res.outLen = text.length;
  res.ms = Number(process.hrtime.bigint() - t0) / 1e6;
  res.text = text;
  return res;
}
module.exports = { clean };
