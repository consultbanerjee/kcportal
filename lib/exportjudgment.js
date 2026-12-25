'use strict';
// Judgment export in the Manupatra-style layout: firm branding block (from tenant settings, white-label), court heading,
// case details (case no., decided on, citation, parties, coram, disposal), then the judgment text.
// Two outputs from one doc: buildDocx(doc, tenant) -> Buffer, buildPdf(doc, tenant) -> Buffer. Both are stripped of ALL metadata
// (author, last-modified-by, creator/producer, dates, title) and use Bookman Old Style 12, A4, justified body.
//
// doc    = { id, title, court, case_no, decision_date, judge, citation, parties, disposal, status, status_ref, body }   (shape of /api/v1/doc/:court/:id)
// tenant = { name, lines: [..letterhead lines: address, phone, email..], tagline, logo: Buffer | 'data:image/png;base64,..' | absolute file path }
//          Nothing about any particular firm is hard-coded here; a firm with no logo/lines simply gets its name.
const fs = require('fs');
const FONT = 'Bookman Old Style', SIZE = 12;

// ---------- shared helpers ----------
const COURTS = { SC: 'SUPREME COURT OF INDIA', SCI: 'SUPREME COURT OF INDIA', CALHC: 'HIGH COURT AT CALCUTTA', DELHC: 'HIGH COURT OF DELHI', BOMHC: 'HIGH COURT OF JUDICATURE AT BOMBAY',
  MADHC: 'HIGH COURT OF JUDICATURE AT MADRAS', ALLHC: 'HIGH COURT OF JUDICATURE AT ALLAHABAD', KARHC: 'HIGH COURT OF KARNATAKA', KERHC: 'HIGH COURT OF KERALA',
  PHHC: 'HIGH COURT OF PUNJAB AND HARYANA', GUJHC: 'HIGH COURT OF GUJARAT' };
const courtHeading = (c) => { const s = String(c || '').trim(); if (!s) return 'IN THE COURT'; const k = COURTS[s.toUpperCase().replace(/[^A-Z]/g, '')]; return 'IN THE ' + (k || s.toUpperCase()); };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const niceDate = (d) => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/) || String(d || '').match(/^(\d{2})[-\/.](\d{2})[-\/.](\d{4})/); if (!m) return String(d || '').trim();
  const iso = m[1].length === 4; const y = iso ? m[1] : m[3], mo = +m[2], da = +(iso ? m[3] : m[1]); return `${String(da).padStart(2, '0')} ${MONTHS[mo - 1] || ''} ${y}`.replace('  ', ' '); };
const norm = (s) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/ /g, ' ');
const oneLine = (s) => norm(s).replace(/\s+/g, ' ').trim();

// Body text -> paragraphs. Hard-wrapped lines are joined (a line that does not end a sentence and is followed by a lower-case line);
// blank lines separate paragraphs.
function paragraphs(body) {
  const lines = norm(body).split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()); const out = []; let cur = '';
  const flush = () => { if (cur) out.push(cur); cur = ''; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]; if (!l) { flush(); continue; }
    if (cur) { if (!/[.:;?!”"')\]]$/.test(cur) && /^[a-z(]/.test(l)) { cur += ' ' + l; continue; } flush(); }
    cur = l;
  }
  flush(); return out;
}

function details(doc) {
  const rows = [];
  const add = (k, v) => { v = oneLine(v); if (v) rows.push([k, v]); };
  add('Case No.', doc.case_no); add('Decided On', niceDate(doc.decision_date)); add('Citation', require('./citeshow').show(doc.citation));   // 79zc
  add('Coram', doc.judge); add('Disposal', doc.disposal);
  return rows;
}
const partiesLine = (doc) => oneLine(doc.parties || doc.title || '');
const statusNote = (doc) => (doc.status === 'overruled' ? 'Note: this judgment is marked as overruled' + (doc.status_ref && (doc.status_ref.by || doc.status_ref.title) ? ' by ' + oneLine(doc.status_ref.by || doc.status_ref.title) : '') + '. Verify before relying on it.' : '');
const tenantLines = (t) => [t && t.tagline, ...((t && t.lines) || [])].map(oneLine).filter(Boolean);

function logoBuffer(t) {
  const l = t && t.logo; if (!l) return null;
  try { if (Buffer.isBuffer(l)) return l; const m = String(l).match(/^data:image\/(?:png|jpe?g);base64,(.+)$/); if (m) return Buffer.from(m[1], 'base64'); if (String(l).startsWith('/') && fs.existsSync(l)) return fs.readFileSync(l); } catch (e) { /* no logo */ }
  return null;
}
function imageInfo(b) { // { type:'png'|'jpg', w, h } from the header bytes
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { type: 'png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) { let i = 2; while (i < b.length - 9) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1]; if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: 'jpg', h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) }; i += 2 + b.readUInt16BE(i + 2); } }
  return null;
}
const LOGO_MAX_H = 54, LOGO_MAX_W = 180; // points
function logoSize(info) { let h = Math.min(LOGO_MAX_H, info.h), w = info.w * (h / info.h); if (w > LOGO_MAX_W) { w = LOGO_MAX_W; h = info.h * (w / info.w); } return { w, h }; }

// ---------- DOCX ----------
async function buildDocx(doc, tenant) {
  const D = require('docx'); const JSZip = require('jszip');
  const { Document, Packer, Paragraph, TextRun, AlignmentType, ImageRun, Table, TableRow, TableCell, WidthType, BorderStyle, Footer, PageNumber, TableLayoutType } = D;
  const run = (text, o = {}) => new TextRun({ text, font: FONT, size: SIZE * 2, ...o });
  const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, noBorders = { top: none, bottom: none, left: none, right: none };
  const rule = { bottom: { style: BorderStyle.SINGLE, size: 6, color: '000000', space: 4 } };
  const kids = []; const t = tenant || {};
  // 1. firm branding (white-label)
  const lb = logoBuffer(t), li = lb && imageInfo(lb);
  if (li) { const s = logoSize(li); kids.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [new ImageRun({ type: li.type, data: lb, transformation: { width: Math.round(s.w * 96 / 72), height: Math.round(s.h * 96 / 72) } })] })); }
  if (t.name) kids.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 20 }, children: [run(oneLine(t.name), { bold: true })] }));
  tenantLines(t).forEach((l) => kids.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [run(l)] })));
  kids.push(new Paragraph({ border: rule, spacing: { after: 200 }, children: [] }));
  // 2. court heading
  kids.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 200 }, children: [run(courtHeading(doc.court), { bold: true })] }));
  // 3. details table
  const rows = details(doc);
  if (rows.length) kids.push(new Table({ width: { size: 9026, type: WidthType.DXA }, columnWidths: [1900, 7126], layout: TableLayoutType.FIXED, borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none },
    rows: rows.map(([k, v]) => new TableRow({ children: [
      new TableCell({ width: { size: 1900, type: WidthType.DXA }, borders: noBorders, children: [new Paragraph({ spacing: { after: 60 }, children: [run(k + ':', { bold: true })] })] }),
      new TableCell({ width: { size: 7126, type: WidthType.DXA }, borders: noBorders, children: [new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { after: 60 }, children: [run(v)] })] })] })) }));
  const pl = partiesLine(doc);
  if (pl) kids.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 200, after: 120 }, children: [run(pl, { bold: true })] }));
  const note = statusNote(doc); if (note) kids.push(new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { after: 120 }, children: [run(note, { bold: true })] }));
  kids.push(new Paragraph({ border: rule, spacing: { after: 160 }, children: [] }));
  kids.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 160 }, children: [run('JUDGMENT', { bold: true })] }));
  // 4. body
  for (const p of paragraphs(doc.body)) kids.push(new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { after: 140, line: 300 }, children: [run(p)] }));
  const footer = new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [run(t.name ? oneLine(t.name) + '   |   ' : '', { size: 18 }), run('Page ', { size: 18 }), new TextRun({ font: FONT, size: 18, children: [PageNumber.CURRENT] }), run(' of ', { size: 18 }), new TextRun({ font: FONT, size: 18, children: [PageNumber.TOTAL_PAGES] })] })] });
  const d = new Document({ creator: '', lastModifiedBy: '', title: '', subject: '', description: '', keywords: '',
    styles: { default: { document: { run: { font: FONT, size: SIZE * 2 }, paragraph: { alignment: AlignmentType.JUSTIFIED } } } },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1440, right: 1440, bottom: 1440, left: 1440, footer: 700 } } }, footers: { default: footer }, children: kids }] });
  const raw = await Packer.toBuffer(d);
  return stripDocx(raw, JSZip);
}
// docx -> same file with empty core/app properties (no author, last-modified-by, dates, title, application, company ...)
async function stripDocx(buf, JSZip) {
  const z = await JSZip.loadAsync(buf);
  const NS = 'xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"';
  z.file('docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties ${NS}/>`);
  z.file('docProps/app.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"/>');
  for (const n of Object.keys(z.files)) if (z.files[n].dir) z.remove(n); // folder entries upset some Word/cloud co-editing paths
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', platform: 'UNIX', date: new Date(0) });
}

// ---------- PDF ----------
function findFont(weight) { // portal font first (draftdoc.fontPath), then env override, then common metric-compatible serif faces
  const tries = [];
  try { const { fontPath } = require('../draftdoc'); tries.push(() => fontPath(FONT, weight), () => fontPath('Times New Roman', weight)); } catch (e) { /* standalone */ }
  tries.push(() => process.env[weight === 'b' ? 'KC_FONT_B' : 'KC_FONT_R']);
  const bonum = weight === 'b' ? 'bold' : 'regular';
  tries.push(() => `/usr/share/texmf/fonts/opentype/public/tex-gyre/texgyrebonum-${bonum}.otf`, () => `/usr/share/fonts/truetype/dejavu/DejaVuSerif${weight === 'b' ? '-Bold' : ''}.ttf`);
  for (const f of tries) { try { const p = f(); if (p && fs.existsSync(p)) return p; } catch (e) { /* next */ } }
  throw new Error('no usable font file for the PDF');
}

async function buildPdf(doc, tenant) {
  const { PDFDocument, rgb } = require('pdf-lib'); const fontkit = require('@pdf-lib/fontkit');
  const pdf = await PDFDocument.create({ updateMetadata: false }); // no Producer / Creator / dates are written
  pdf.registerFontkit(fontkit);
  const R = await pdf.embedFont(fs.readFileSync(findFont('r')), { subset: false }), B = await pdf.embedFont(fs.readFileSync(findFont('b')), { subset: false });
  const W = 595.28, H = 841.89, M = 72, TW = W - 2 * M, LEAD = 16, ink = rgb(0, 0, 0), t = tenant || {};
  const cs = new Set(R.getCharacterSet()); const clean = (s) => { let o = ''; for (const ch of String(s)) { const c = ch.codePointAt(0); o += cs.has(c) ? ch : (ch === '\t' ? ' ' : (c === 0x2018 || c === 0x2019 ? "'" : c === 0x201c || c === 0x201d ? '"' : c === 0x2013 || c === 0x2014 ? '-' : '?')); } return o; };
  let page, y; const pages = [];
  const newPage = () => { page = pdf.addPage([W, H]); pages.push(page); y = H - M; };
  const need = (h) => { if (y - h < M) newPage(); };
  const wrap = (text, font, size, width) => { const words = clean(text).split(/\s+/).filter(Boolean), lines = []; let cur = [];
    for (const w of words) { const t2 = cur.concat(w).join(' '); if (cur.length && font.widthOfTextAtSize(t2, size) > width) { lines.push(cur); cur = [w]; } else cur.push(w); }
    if (cur.length) lines.push(cur); return lines; };
  const line = (words, font, x, width, justify) => { const size = SIZE; let txt = words.join(' ');
    if (justify && words.length > 1) { const wsum = words.reduce((a, w) => a + font.widthOfTextAtSize(w, size), 0), gap = (width - wsum) / (words.length - 1); let cx = x;
      if (gap > 0 && gap < size * 2.2) { for (const w of words) { page.drawText(w, { x: cx, y, size, font, color: ink }); cx += font.widthOfTextAtSize(w, size) + gap; } return; } }
    page.drawText(txt, { x, y, size, font, color: ink }); };
  const centered = (text, font) => { for (const ws of wrap(text, font, SIZE, TW)) { need(LEAD); const tx = ws.join(' '); page.drawText(tx, { x: M + (TW - font.widthOfTextAtSize(tx, SIZE)) / 2, y: y - SIZE, size: SIZE, font, color: ink }); y -= LEAD; } };
  const rule = (gap = 6) => { need(gap * 2); y -= gap; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: ink }); y -= gap + 4; };
  const block = (text, font, justify, x = M, width = TW, after = 8) => { const ls = wrap(text, font, SIZE, width); ls.forEach((ws, i) => { need(LEAD); y -= SIZE; line(ws, font, x, width, justify && i < ls.length - 1); y -= LEAD - SIZE; }); y -= after; };
  newPage();
  // 1. firm branding
  const lb = logoBuffer(t), li = lb && imageInfo(lb);
  if (li) { const img = li.type === 'png' ? await pdf.embedPng(lb) : await pdf.embedJpg(lb), s = logoSize(li); y -= s.h; page.drawImage(img, { x: M + (TW - s.w) / 2, y, width: s.w, height: s.h }); y -= 6; }
  if (t.name) centered(oneLine(t.name), B);
  for (const l of tenantLines(t)) centered(l, R);
  rule(); y -= 6;
  // 2. court heading, 3. details
  centered(courtHeading(doc.court), B); y -= 10;
  const rows = details(doc), KW = 105;
  for (const [k, v] of rows) { const ls = wrap(v, R, SIZE, TW - KW); need(LEAD * Math.min(2, ls.length)); const y0 = y - SIZE; page.drawText(clean(k + ':'), { x: M, y: y0, size: SIZE, font: B, color: ink });
    ls.forEach((ws, i) => { need(LEAD); y -= SIZE; line(ws, R, M + KW, TW - KW, i < ls.length - 1); y -= LEAD - SIZE; }); y -= 3; }
  const pl = partiesLine(doc); if (pl) { y -= 8; centered(pl, B); y -= 4; }
  const note = statusNote(doc); if (note) { y -= 4; block(note, B, true, M, TW, 4); }
  rule(); centered('JUDGMENT', B); y -= 8;
  // 4. body
  for (const p of paragraphs(doc.body)) block(p, R, true, M, TW, 7);
  // footers: firm name + Page N of M
  const total = pages.length; pages.forEach((pg, i) => { const tx = clean((t.name ? oneLine(t.name) + '   |   ' : '') + `Page ${i + 1} of ${total}`); pg.drawText(tx, { x: M + (TW - R.widthOfTextAtSize(tx, 9)) / 2, y: 36, size: 9, font: R, color: ink }); });
  return Buffer.from(await pdf.save({ useObjectStreams: false })); // no XMP, no Info dictionary
}

module.exports = { buildDocx, buildPdf, paragraphs, courtHeading, niceDate };
