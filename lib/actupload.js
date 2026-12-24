'use strict';
// Super Admin "Add Acts" (owner order 18.12.2026): pure helpers for reading an uploaded Central Act PDF.
// Nothing here touches the network or the database. routes/actupload.js does the steps in order.
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { execFile } = require('child_process');

// lines that name a publisher or a source site are never kept (owner rule 10.12.2026)
const PUB = /legal\s*eagle|capital\s*law\s*infotech|manupatra|scc\s*online|indian\s*kanoon|lexis|westlaw|casemine|india\s*code|indiacode|egazette|digital\s*library|nic\.in|\.gov\.in/i;

const run = (cmd, args, tmo) => new Promise((resolve) => execFile(cmd, args, { maxBuffer: 200 * 1024 * 1024, timeout: tmo || 180000 }, (e, out) => resolve(e ? null : String(out))));

async function pdfText(buf) {
  const f = path.join(os.tmpdir(), 'actup-' + crypto.randomBytes(6).toString('hex') + '.pdf');
  try {
    fs.writeFileSync(f, buf);
    const t = (await run('pdftotext', ['-layout', f, '-'])) || '';
    const info = (await run('pdfinfo', [f])) || '';
    const m = info.match(/Pages:\s+(\d+)/);
    return { text: t, pages: m ? +m[1] : 0 };
  } finally { try { fs.rmSync(f, { force: true }); } catch (e) { /* */ } }
}

// Only lines that name a publisher or source site AND repeat (page headers and footers) are removed, so statutory text is never cut;
// a short line that names one of the commercial publishers is removed even once. The count removed is returned for the job record.
const STRONG = /legal\s*eagle|capital\s*law\s*infotech|manupatra|scc\s*online|indian\s*kanoon|lexis|westlaw|casemine/i;
function cleanText(t, rep) {
  const lines = String(t || '').replace(/\r/g, '').replace(/\f/g, '\n').split('\n');
  const seen = {}; lines.forEach((l) => { if (PUB.test(l)) { const k = l.trim().toLowerCase().replace(/\d+/g, '#'); seen[k] = (seen[k] || 0) + 1; } });
  let removed = 0;
  const keep = lines.filter((l) => { if (!PUB.test(l)) return true; const k = l.trim().toLowerCase().replace(/\d+/g, '#'); if (seen[k] >= 3 || (STRONG.test(l) && l.trim().length < 90)) { removed++; return false; } return true; });
  if (rep) rep.removed = removed;
  return keep.map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n{4,}/g, '\n\n\n').trim() + '\n';
}

// can this text be trusted as an Act? (per-page size, share of letters, and a statute look)
function quality(text, pages, info) {
  const t = String(text || ''), ns = t.replace(/\s/g, '').length, letters = (t.match(/[A-Za-z]/g) || []).length, dev = (t.match(/[\u0900-\u097F]/g) || []).length;
  const per = pages ? ns / pages : ns;
  const looks = /\b(Act|Code|Sanhita|Adhiniyam)\b/.test(t) && /\b(shall|section|sections)\b/i.test(t);
  const problems = [];
  if (!ns || ns < 800) problems.push('very little text was read');
  else if (per < 400) problems.push('only ' + Math.round(per) + ' characters a page were read (a scan?)');
  if (ns && letters / ns < 0.6) problems.push('too few letters in the text');
  if (ns && dev / ns > 0.2) problems.push('the text is mostly Hindi; the English version is needed');
  if (!looks) problems.push('the text does not look like an Act');
  return { ok: !problems.length, problems, chars: ns, per_page: Math.round(per) };
}

// "as on 1 January 2024" / "updated up to 31.03.2024" / "as amended up to ..." in the first pages
const MON = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
function asOn(text) {
  let h = String(text || '').split('\n').slice(0, 260).join('\n'); const be = /\bBE\s+it\s+enacted/i.exec(h); if (be) h = h.slice(0, be.index);
  const rx = /(?:as\s+on|updated\s+(?:up\s*)?to|amended\s+up\s*to|as\s+amended\s+(?:up\s*)?to)\s*[:\-]?\s*(?:the\s+)?(?:(\d{1,2})(?:st|nd|rd|th)?[\s.\/-]+([A-Za-z]+|\d{1,2})[\s,.\/-]+(\d{4}))/i;
  const m = rx.exec(h); if (!m) return null;
  const d = +m[1], y = +m[3]; let mo = /^\d+$/.test(m[2]) ? +m[2] : MON[String(m[2]).toLowerCase()];
  if (!mo || mo > 12 || d < 1 || d > 31 || y < 1800) return null;
  const iso = y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  return Date.parse(iso) <= Date.now() ? iso : null;
}

// titles that are about another instrument, never the Act itself
const NOT_ACT = /\b(amendment|amending|repealing|repeal|ordinance|bill|rules|regulations|notification|order)\b/i;

const norm = (n) => String(n || '').toLowerCase().replace(/\b(the|act|acts|code)\b/g, ' ').replace(/[^a-z0-9]+/g, '');
const titleCase = (s) => String(s).toLowerCase().replace(/(^|[\s(\-])([a-z])/g, (m, a, b) => a + b.toUpperCase());

// Act number, year and title from the first lines of the text
function identify(text) {
  const lines = String(text || '').split('\n').slice(0, 400).map((l) => l.trim()).filter(Boolean);
  const head = lines.join('\n');
  let no = null, year = null, title = '';
  const m = /ACT\s+NO\.?\s*(\d{1,3})\s+OF\s+((?:18|19|20)\d{2})/i.exec(head);
  if (m) { no = +m[1]; year = +m[2]; }
  // title: a line ending "... Act, 1974" / "... Code, 2019" (capitals or mixed case), not a sentence
  for (const l of lines) {
    const t = /^["\u201c\u2018']?\s*(?:THE\s+)?(.{4,170}?),?\s*((?:18|19|20)\d{2})\s*\.?$/i.exec(l);
    if (t && /\b(act|code|sanhita|adhiniyam|ordinance)\b/i.test(l) && l.length < 190 && !/^an?\s/i.test(l) && !/\b(to provide|to amend|to repeal|to consolidate|received the assent)\b/i.test(l)) { title = l.replace(/^["\u201c\u2018']\s*/, ''); if (!year) year = +t[2]; break; }
  }
  if (title && title === title.toUpperCase()) title = titleCase(title);
  title = title.replace(/\s+/g, ' ').replace(/^the\s/i, 'The ').trim();
  return { no, year, title };
}

// match the Central register. rows: [{id,name,year,no,st}]. Returns {ok, row, candidates, why}
function match(rows, info) {
  rows = rows || [];
  const byName = (r) => info.title && norm(r.name) === norm(info.title);
  const sameYear = (r) => !info.year || r.year === info.year;
  const sameNo = (r) => info.no == null || r.no == null || r.no === info.no;
  // 1. publish by itself only when the Act number, the year AND the title all agree with one register row, and the title is the Act's own
  if (info.no != null && info.year && info.title && !NOT_ACT.test(info.title)) {
    const r = rows.find((x) => x.year === info.year && x.no === info.no);
    if (r && byName(r)) return { ok: true, row: r, candidates: [], why: 'number, year and title agree' };
  }
  // 2. anything weaker (title and year only, a number that is not in the register, an Amendment or Repealing Act) is left to the Super Admin to confirm
  if (info.title) {
    const c = rows.filter((r) => byName(r) && sameYear(r) && sameNo(r));
    if (c.length) return { ok: false, row: null, candidates: c.slice(0, 8), why: c.length === 1 ? 'the title and year match one Act but the Act number could not be confirmed' : 'several Acts share this title and year' };
  }
  // 3. looser: same year and the title words mostly present
  const words = info.title ? String(info.title).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !/^(act|the|code)$/.test(w)) : [];
  const near = words.length ? rows.filter((r) => sameYear(r) && words.filter((w) => String(r.name).toLowerCase().includes(w)).length / words.length >= 0.8).slice(0, 8) : [];
  return { ok: false, row: null, candidates: near, why: info.title || info.no ? 'no single Act in the register matches' : 'could not read the Act title or number' };
}

// file name in the library's own style: CodeOnWages2019, WaterPreventionAndControlOfPollution1974
function shortName(title, year) {
  let t = String(title || '').replace(/^the\s+/i, '').replace(/,?\s*(?:18|19|20)\d{2}\s*$/, '').replace(/\s+act\s*$/i, '');
  t = t.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('');
  t = t.slice(0, 80) || 'Act';
  return t + (year || '');
}

// the whole text as sections of at most 150,000 characters, cut at a line end (used only when the rules cannot split the Act and the Act has no text yet)
function wholeSection(text) {
  const lines = String(text).split('\n'), out = []; let cur = '';
  for (const l of lines) { if (cur.length + l.length + 1 > 150000 && cur) { out.push(cur); cur = ''; } cur += l + '\n'; }
  if (cur.trim()) out.push(cur);
  return out.map((t, i) => ({ num: out.length === 1 ? 'Full' : 'Full-' + (i + 1), heading: out.length === 1 ? 'Full text of the Act' : 'Full text of the Act, part ' + (i + 1), part: '', text: t, status: 'in_force', notes: [] }));
}

const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);

// remove Info, XMP and the dates from a PDF (owner rule: no metadata in any file made)
async function stripPdf(buf) {
  const { PDFDocument, PDFName } = require('pdf-lib');
  const doc = await PDFDocument.load(buf, { updateMetadata: false, ignoreEncryption: false });
  try { doc.setTitle(''); doc.setAuthor(''); doc.setSubject(''); doc.setKeywords([]); doc.setProducer(''); doc.setCreator(''); } catch (e) { /* */ }
  try { doc.catalog.delete(PDFName.of('Metadata')); } catch (e) { /* */ }
  try { delete doc.context.trailerInfo.Info; } catch (e) { /* */ }
  const out = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
  return Buffer.from(out);
}

module.exports = { PUB, NOT_ACT, quality, asOn, pdfText, cleanText, identify, match, shortName, wholeSection, istToday, stripPdf, norm };
