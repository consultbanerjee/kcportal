'use strict';
// Local-model text clean-up for judgments: OCR fixes and editorial paragraph numbers (owner 16.12.2026).
// The local model only PROPOSES; everything here is deterministic and checked, so the judgment text cannot be rewritten.
//  - an OCR fix is {f, r}: f must occur exactly once in the chunk, be short, differ from r by only a few letters,
//    and f and r must carry the very same digits (numbers, dates and section numbers never change)
//  - a paragraph start is the first words of a paragraph; a marker "[n] " is put before it, nothing else moves
const NL = String.fromCharCode(10);
const CH = 5500;

const hasNumbering = (s) => (String(s || '').match(/(^|\n)\s*\d{1,3}\s*[.)]\s+\S/g) || []).length >= 3;
const hasMarkers = (s) => /\[\d+\] /.test(String(s || ''));
const digits = (s) => String(s || '').replace(/[^0-9]/g, '');

// split into pieces that join back to the exact text
function chunk(text, size) {
  const t = String(text || ''); const n = size || CH; const out = []; let i = 0;
  while (i < t.length) {
    let end = Math.min(t.length, i + n);
    if (end < t.length) { const k = t.lastIndexOf(NL, end); if (k > i + n * 0.5) end = k + 1; }
    out.push(t.slice(i, end)); i = end;
  }
  return out;
}

function lev(a, b) {
  const m = a.length, n = b.length; let p = []; for (let j = 0; j <= n; j++) p[j] = j;
  for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; }
  return p[n];
}

function applyFixes(text, fixes) {
  let t = String(text); const ok = []; let bad = 0;
  for (const x of (Array.isArray(fixes) ? fixes.slice(0, 60) : [])) {
    const f = x && x.f, r = x && x.r;
    if (typeof f !== 'string' || typeof r !== 'string' || f === r || f.length < 3 || f.length > 80 || r.length > 100) { bad++; continue; }
    if (digits(f) !== digits(r)) { bad++; continue; }
    if (t.split(f).length !== 2) { bad++; continue; }
    if (r.indexOf(NL) >= 0 && f.indexOf(NL) < 0) { bad++; continue; }
    if (lev(f, r) > Math.max(3, Math.ceil(f.length * 0.3))) { bad++; continue; }
    t = t.replace(f, () => r); ok.push({ f, r });
  }
  return { text: t, applied: ok, rejected: bad };
}

// put "[n] " before each paragraph start, in order, never moving or removing any text
function numberParas(text, starts, startN, fx) {
  const t = String(text); let out = '', pos = 0, n = startN || 0, added = 0;
  for (const a of (Array.isArray(starts) ? starts.slice(0, 150) : [])) {
    if (typeof a !== 'string') continue;
    let s = a.trim(); if (s.length < 8 || s.length > 140) continue;
    let k = t.indexOf(s, pos);
    if (k < 0 && fx && fx.length) { let s2 = s; for (const x of fx) s2 = s2.split(x.f).join(x.r); if (s2 !== s) { k = t.indexOf(s2, pos); if (k >= 0) s = s2; } }
    if (k < 0) continue;
    if (k > 0 && !/\s/.test(t[k - 1])) continue;
    let q = k - 1; while (q >= 0 && (t[q] === ' ' || t[q] === '\t')) q--;
    if (q >= 0 && t[q] !== NL && !/[.;:?!)"'”]/.test(t[q])) continue; // a paragraph starts after a full stop or a line break
    n++; added++; out += t.slice(pos, k) + '[' + n + '] ' + s; pos = k + s.length;
  }
  out += t.slice(pos);
  return { text: out, n, added };
}

// whole judgment: pieces = [{fixes, starts}] in chunk order
function build(original, pieces, needNum) {
  const ch = chunk(original); const rec = { applied: [], rejected: 0, paras: 0, numbered: false };
  const allowNum = !!needNum && !hasMarkers(original) && !hasNumbering(original);
  let n = 0; let out = '';
  for (let i = 0; i < ch.length; i++) {
    const p = (pieces && pieces[i]) || {};
    const f = applyFixes(ch[i], p.fixes); rec.applied.push(...f.applied); rec.rejected += f.rejected;
    let t = f.text;
    if (allowNum) { const r = numberParas(t, p.starts, n, f.applied); t = r.text; n = r.n; }
    out += t;
  }
  rec.paras = n;
  if (allowNum && n >= 3) rec.numbered = true; else out = applyOnly(ch, pieces);
  // invariant: digits unchanged, text close to the original, markers are the only addition
  const bare = rec.numbered ? out.replace(/\[\d+\] /g, '') : out;
  if (digits(bare) !== digits(original) || Math.abs(bare.length - original.length) > Math.max(40, original.length * 0.02)) { return { ok: false, why: 'check failed' }; }
  rec.text = out; rec.ok = true;
  return rec;
}
function applyOnly(ch, pieces) { let o = ''; for (let i = 0; i < ch.length; i++) o += applyFixes(ch[i], ((pieces && pieces[i]) || {}).fixes).text; return o; }

module.exports = { CH, chunk, hasNumbering, hasMarkers, applyFixes, numberParas, build, lev };
