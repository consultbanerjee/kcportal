'use strict';
/* 79zc (owner order 26.12.2026): no law-report names beside a case name.
   Of a citation line only the numbers given by the court itself are shown: the neutral citation
   (2024 INSC 12, 2024:CHC-AS:123, 2023:DHC:4567-DB) and the page of the court's own reports (S.C.R.).
   Every other report reference is left out of what is shown. The stored record is not changed, so a
   search by any citation still finds the judgment. The same function is in public/app.js (cshow). */
const OWN = /(?:\b\d{4}\s*INSC\s*\d+\b|\b\d{4}\s*[:\/]\s*[A-Z]{2,6}(?:-[A-Z]{1,3})?\s*[:\/]\s*\d+(?:-[A-Z]{1,3})?\b|(?:\(\d{4}\)|\[\d{4}\]|\b\d{4})\s*(?:Supp\.?\s*)?(?:\(?\d{1,2}\)?\s*)?S\.?\s?C\.?\s?R\.?(?![A-Za-z])\s*(?:\(?Supp\.?\)?\s*)?\d+)/g;
function show(c) {
  const s = String(c == null ? '' : c); if (!s) return '';
  const seen = new Set(), out = [];
  for (const m of s.match(OWN) || []) { const v = m.replace(/\s+/g, ' ').trim(), k = v.replace(/[\s.]/g, '').toUpperCase(); if (!seen.has(k)) { seen.add(k); out.push(v); } }
  return out.join('; ');
}
module.exports = { show, OWN };
