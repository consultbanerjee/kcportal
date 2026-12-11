'use strict';
// Vakpati statute PDF (owner 11.12.2026): an Act, its Rules and notifications, printed in Vakpati's own house format -
// black text, the downloading firm's name top right in colour, own headings and section styling, amendment notes at
// the foot of the page, "Vakpati" / page N of M / own reference in the footer. No file properties, no source names.
const fs = require('fs');
const { PDFDocument, rgb } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const { fontPath } = require('../draftdoc');

const INK = rgb(0, 0, 0), FIRMC = rgb(0.06, 0.20, 0.47);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` : String(s || ''); };
const tidy = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const IND = { sub: 0, p: 0, cl: 22, subcl: 44, item: 62, expl: 22, proviso: 22, 'illus-h': 22, illus: 22, ph: 0, 'note-h': 0 };
const inForceText = (rows) => (rows || []).map(([w, d]) => (/^\d{4}-/.test(d) ? (w === 'whole' ? '' : w + ': ') + longDate(d) : (w === 'whole' ? '' : w + ': ') + d)).join('; ');

async function build(set, opt = {}) {
  const part = opt.part || 'all';
  const BS = Math.min(14, Math.max(10, +opt.size || 12)), LH = Math.min(2, Math.max(1, +opt.lh || 1.42));
  const pdf = await PDFDocument.create({ updateMetadata: false }); pdf.registerFontkit(fontkit);
  const F = {}; for (const k of ['r', 'b', 'i']) F[k] = await pdf.embedFont(fs.readFileSync(fontPath('Times New Roman', k)), { subset: true });
  const W = 595.28, H = 841.89, ML = 62, MR = 62, TW = W - ML - MR, TOP = 70, BOT = 64;
  let page, y, runHead = ''; const pages = [];
  // notes at the foot of the page
  let pageNotes = [], reserved = 0; const NSZ = 9, NLH = 11.5;
  const wrap = (s, f, sz, w) => { const words = tidy(s).split(' ').filter(Boolean); const L = []; let cur = [];
    for (const wd of words) { const t = cur.concat(wd).join(' '); if (cur.length && f.widthOfTextAtSize(t, sz) > w) { L.push(cur); cur = [wd]; } else cur.push(wd); }
    if (cur.length) L.push(cur); return L; };
  const noteH = (t) => wrap(t, F.r, NSZ, TW - 14).length * NLH + 2;
  const finishPage = () => { if (!page || !pageNotes.length) return; let ny = BOT + reserved - 4;
    page.drawLine({ start: { x: ML, y: ny + 2 }, end: { x: ML + 120, y: ny + 2 }, thickness: 0.5, color: INK }); ny -= 4;
    for (const [n, t] of pageNotes) { wrap(t, F.r, NSZ, TW - 14).forEach((ws, i) => { ny -= NLH; if (!i) page.drawText(String(n), { x: ML, y: ny, size: NSZ, font: F.b, color: INK }); page.drawText(ws.join(' '), { x: ML + 14, y: ny, size: NSZ, font: F.r, color: INK }); }); ny -= 2; }
    pageNotes = []; reserved = 0; };
  const newPage = () => { finishPage(); page = pdf.addPage([W, H]); pages.push(page); y = H - TOP;
    if (runHead) { page.drawText(fit(runHead, F.i, 9, TW * 0.55), { x: ML, y: H - 44, size: 9, font: F.i, color: INK }); page.drawLine({ start: { x: ML, y: H - 50 }, end: { x: W - MR, y: H - 50 }, thickness: 0.5, color: INK }); } };
  const need = (h) => { if (!page || y - h < BOT + reserved) newPage(); };
  function fit(s, f, sz, w) { s = String(s); if (f.widthOfTextAtSize(s, sz) <= w) return s; while (s.length > 3 && f.widthOfTextAtSize(s + '…', sz) > w) s = s.slice(0, -1); return s + '…'; }
  let noteNo = 0;
  // justified paragraph; [^k] markers become superscript note numbers, the note goes to this page's foot
  function para(text, o = {}) { const f = o.font || F.r, sz = o.size || BS, lh = sz * LH, ind = o.indent || 0, x0 = ML + ind, w = TW - ind;
    const notes = o.notes || [];
    const L = wrap(String(text).replace(/\[\^(\d+)\]/g, (m, k) => '\u0000' + k), f, sz, w);
    L.forEach((ws, i) => { const marks = ws.flatMap((wd) => [...wd.matchAll(/\u0000(\d+)/g)].map((m) => +m[1]));
      const ex = marks.reduce((a, k) => a + noteH(notes[k - 1] || ''), 0) + (marks.length && !pageNotes.length ? 10 : 0);
      if (!page || y - lh < BOT + reserved + ex) newPage(); y -= lh;
      const shown = ws.map((wd) => { let out = wd; for (const k of [...wd.matchAll(/\u0000(\d+)/g)].map((m) => +m[1])) { noteNo++; pageNotes.push([noteNo, notes[k - 1] || '']); out = out.replace('\u0000' + k, '\u0001' + noteNo); } return out; });
      if (marks.length) reserved += ex;
      if (i === 0 && o.no) page.drawText(o.no, { x: o.noX != null ? o.noX : ML, y, size: sz, font: F.b, color: INK });
      const plain = (wd) => wd.replace(/\u0001\d+/g, ''); const sup = (wd) => (/\u0001(\d+)/.exec(wd) || [])[1];
      const wordsW = shown.reduce((a, b) => a + f.widthOfTextAtSize(plain(b), sz) + (sup(b) ? F.r.widthOfTextAtSize(sup(b), sz * 0.6) : 0), 0), sp = f.widthOfTextAtSize(' ', sz);
      const gap = i === L.length - 1 || shown.length === 1 || o.left ? sp : (w - wordsW) / (shown.length - 1); let x = x0;
      for (const wd of shown) { const t = plain(wd); page.drawText(t, { x, y, size: sz, font: f, color: INK }); x += f.widthOfTextAtSize(t, sz);
        const s = sup(wd); if (s) { page.drawText(s, { x, y: y + sz * 0.38, size: sz * 0.6, font: F.r, color: INK }); x += F.r.widthOfTextAtSize(s, sz * 0.6); } x += gap; } });
    y -= o.after == null ? sz * 0.45 : o.after; }
  const centre = (s, f, sz, gap = sz * 1.35) => { for (const ws of wrap(s, f, sz, TW - 30)) { const t = ws.join(' '); need(gap); y -= gap; page.drawText(t, { x: (W - f.widthOfTextAtSize(t, sz)) / 2, y, size: sz, font: f, color: INK }); } };
  const heading = (s) => { need(44); y -= 22; page.drawText(s, { x: ML, y, size: 10.5, font: F.b, color: INK }); y -= 5; page.drawLine({ start: { x: ML, y }, end: { x: W - MR, y }, thickness: 0.6, color: INK }); y -= 6; };
  const small = (s) => para(s, { size: BS - 2, font: F.i, left: true, after: 4 });
  // a table with wrapped cells; rows break across pages, header repeats
  function table(t, caption) {
    if (caption) para(caption, { font: F.b, size: BS - 1, left: true });
    const n = t.columns.length, first = 40, rest = (TW - first) / (n - 1), cw = [first].concat(Array(n - 1).fill(rest)), sz = BS - 2, lh = sz * 1.3, pad = 4;
    const rowH = (cells, f) => Math.max(...cells.map((c, i) => wrap(c, f, sz, cw[i] - 2 * pad).length)) * lh + 2 * pad;
    const drawRow = (cells, f) => { const h = rowH(cells, f); let x = ML;
      cells.forEach((c, i) => { page.drawRectangle({ x, y: y - h, width: cw[i], height: h, borderColor: INK, borderWidth: 0.5 });
        wrap(c, f, sz, cw[i] - 2 * pad).forEach((ws, k) => page.drawText(ws.join(' '), { x: x + pad, y: y - pad - (k + 1) * lh + 3, size: sz, font: f, color: INK })); x += cw[i]; }); y -= h; };
    const head = () => { need(rowH(t.columns, F.b) + 20); drawRow(t.columns, F.b); };
    head();
    for (const r of t.rows) { const h = rowH(r, F.r); if (y - h < BOT + reserved) { newPage(); head(); } drawRow(r, F.r); }
    y -= 8; }
  const kindPara = (p, notes) => {
    const ind = IND[p.k] != null ? IND[p.k] : 0;
    if (p.k === 'ph' || p.k === 'note-h') return para(p.t, { font: F.b, left: true, notes, after: 4 });
    if (p.k === 'illus-h') return para(p.t, { indent: ind, font: F.i, left: true, notes, after: 2 });
    if (p.k === 'illus') return para(p.t, { indent: ind, size: BS - 1, notes });
    if (p.k === 'expl' || p.k === 'proviso') return para(p.t, { indent: ind, size: BS - 0.5, notes });
    return para(p.t, { indent: ind, notes });
  };
  // ---- title band ----
  newPage();
  y = H - 80; centre(set.title.toUpperCase(), F.b, 15, 20); y -= 4;
  const A = set.act, R = set.rules;
  const what = { act: A.title, rules: R && R.title, notifications: 'Notifications, Orders and Circulars' }[part] || 'Act, Rules, Notifications and Circulars';
  centre(what, F.r, 11.5); centre('As on ' + longDate(set.as_on), F.i, 10); y -= 10;
  // ---- the Act ----
  if (part === 'all' || part === 'act') {
    runHead = A.title;
    centre(A.title.toUpperCase(), F.b, 13, 18); centre('(' + A.number + ')', F.r, 11); centre('[' + longDate(A.date) + ']', F.r, 11); y -= 6;
    heading('ARRANGEMENT OF SECTIONS');
    for (const c of A.chapters) { para('CHAPTER ' + c.no + ' — ' + c.title.toUpperCase(), { font: F.b, size: BS - 1, left: true, after: 2 });
      for (const s of c.sections) para(s.no + '. ' + s.heading + '.', { size: BS - 1, indent: 18, left: true, after: 1 }); }
    if (A.schedule) para(A.schedule.title || 'THE SCHEDULE', { font: F.b, size: BS - 1, left: true });
    for (const x of A.schedules_extra || []) para(x.title, { font: F.b, size: BS - 1, left: true });
    heading('THE ACT');
    para(A.long_title, { font: F.i }); para(A.enacting);
    for (const c of A.chapters) { y -= 6; centre('CHAPTER ' + c.no, F.b, BS); centre(c.title.toUpperCase(), F.b, BS - 1); y -= 4;
      for (const s of c.sections) { need(BS * 4); y -= 4;
        para(s.no + '. ' + s.heading + '.', { font: F.b, left: true, after: 2 });
        const inf = inForceText(s.in_force); if (inf) small('In force: ' + inf);
        s.paras.forEach((p) => kindPara(p, s.notes)); } }
    if (A.schedule) { y -= 8; centre(A.schedule.title, F.b, BS); centre(A.schedule.ref, F.r, BS - 1); y -= 4; table(A.schedule); }
    for (const x of A.schedules_extra || []) { newPage(); centre(x.title, F.b, BS); if (x.ref) centre(x.ref, F.r, BS - 1); if (x.caption) centre(x.caption.toUpperCase(), F.b, BS - 1); y -= 6; x.paras.forEach((q) => kindPara(q, [])); }
  }
  // ---- the Rules ----
  if (R && (part === 'all' || part === 'rules')) {
    runHead = R.title; newPage();
    centre(R.title.toUpperCase(), F.b, 13, 18); centre('[' + R.number + ', dated ' + longDate(R.date) + ']', F.r, 11); y -= 6;
    heading('ARRANGEMENT OF RULES');
    for (const r of R.rules) para(r.no + '. ' + r.heading + '.', { size: BS - 1, indent: 18, left: true, after: 1 });
    for (const s of R.schedules) para((s.label || s.title.charAt(0) + s.title.slice(1).toLowerCase().replace('schedule', 'Schedule')) + (s.caption ? ' — ' + s.caption : ''), { size: BS - 1, indent: 18, left: true, after: 1 });
    if (R.status) small(R.status);
    heading('THE RULES'); for (const p of R.preamble || []) para(p);
    for (const r of R.rules) { need(BS * 4); y -= 4; para(r.no + '. ' + r.heading + '.', { font: F.b, left: true, after: 2 });
      const inf = inForceText(r.in_force); if (inf) small('In force: ' + inf);
      r.paras.forEach((p) => kindPara(p, r.notes)); }
    for (const s of R.schedules) { newPage(); centre(s.title, F.b, BS); centre(s.ref, F.r, BS - 1); if (s.caption) centre(s.caption, F.b, BS - 1); y -= 6;
      (s.tables || []).forEach((t) => table(t.table, t.caption)); (s.paras || []).forEach((p) => kindPara(p, s.notes)); }
    if (R.sign) { y -= 6; para('[' + R.sign.file + ']', { left: true }); para(R.sign.by, { left: true, font: F.b }); }
  }
  // ---- notifications and circulars ----
  if (part === 'all' || part === 'notifications') {
    runHead = set.title + ' — Notifications'; newPage(); heading('NOTIFICATIONS AND ORDERS');
    for (const n of set.notifications || []) { need(BS * 6); y -= 6;
      para(n.number + ' — ' + longDate(n.date) + (n.published && n.published !== n.date ? ' (published ' + longDate(n.published) + ')' : ''), { font: F.b, left: true, after: 2 });
      para(n.subject + (n.under && n.under !== '—' ? ' [' + n.under + ']' : ''), { font: F.i, left: true, after: 3 });
      if (n.see === 'rules') para('The text of these Rules is printed in full under the Rules.', { left: true });
      (n.text || []).forEach((t) => para(t, { indent: /^\(/.test(t) ? 22 : 0 }));
      if (n.file || n.by) para([n.file && '[' + n.file + ']', n.by].filter(Boolean).join('   '), { left: true, size: BS - 1 });
      if (n.effect) small('Effect: ' + n.effect); }
    if ((set.circulars || []).length) { heading('CIRCULARS, PRESS NOTES AND OTHER PAPERS');
      for (const c of set.circulars) { need(BS * 4); y -= 4; para(c.number + ' — ' + longDate(c.date) + ' — ' + c.kind, { font: F.b, left: true, after: 2 }); para(c.subject, { font: F.i }); if (c.status) small(c.status); (c.text || []).forEach((t) => para(t, { indent: /^\(/.test(t) ? 22 : 0 })); } }
    for (const l of set.lists || []) { newPage(); heading(l.title.toUpperCase() + ' (AS ON ' + longDate(l.as_on) + ')'); table(l); }
    for (const d of set.docs || []) { newPage(); heading(d.title.toUpperCase()); small(d.kind); d.paras.forEach((q) => kindPara(q, [])); }
  }
  finishPage();
  const NP = pages.length, ref = 'Ref. ' + (set.short || set.id).toUpperCase() + ' ' + ({ act: 'Act', rules: 'Rules', notifications: 'Notif.' }[part] || 'Set') + ' (' + String(set.as_on).slice(0, 4) + ')';
  const firm = String(opt.firm || '').trim().toUpperCase();
  pages.forEach((pg, i) => {
    if (firm) { const ft = fit(firm, F.b, 11, TW * 0.4); pg.drawText(ft, { x: W - MR - F.b.widthOfTextAtSize(ft, 11), y: H - 44, size: 11, font: F.b, color: FIRMC }); }
    pg.drawLine({ start: { x: ML, y: 44 }, end: { x: W - MR, y: 44 }, thickness: 0.5, color: INK });
    pg.drawText('Vakpati', { x: ML, y: 32, size: 8.5, font: F.b, color: INK });
    const pn = `Page ${i + 1} of ${NP}`; pg.drawText(pn, { x: (W - F.r.widthOfTextAtSize(pn, 8.5)) / 2, y: 32, size: 8.5, font: F.r, color: INK });
    pg.drawText(ref, { x: W - MR - F.r.widthOfTextAtSize(ref, 8.5), y: 32, size: 8.5, font: F.r, color: INK });
  });
  return Buffer.from(await pdf.save());
}
module.exports = { build };
