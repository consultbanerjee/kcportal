'use strict';
// Vakpati Law Report: a judgment PDF in Vakpati's own report layout (owner 10.12.2026).
// Details box, headnote, judgment with numbered paragraphs, footnotes. Built only from the judgment's own data;
// no publisher names, no file properties (no Producer / Creator / dates).
const fs = require('fs');
const { PDFDocument, rgb } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const { fontPath } = require('../draftdoc');

// black only (owner 11.12.2026): all text, lines and borders black on white
const INK = rgb(0, 0, 0), MUTE = rgb(0, 0, 0), RULE = rgb(0, 0, 0);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` : String(s || ''); };
const tidy = (s) => String(s || '').replace(/[ \t]/g, ' ').replace(/\s+/g, ' ').trim();
const titleCase = (s) => String(s || '').toLowerCase().replace(/(^|[\s(.'-])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(Of|And|The|In|For|To|On|At|By|V\.|Vs\.)\b/g, (w) => w.toLowerCase());

// ---- reading the judgment text ----------------------------------------------------------------------------------
function parse(doc) {
  let t = String(doc.body || '').replace(/\r/g, '');
  t = t.replace(/\n\s*SOURCE\s*\n[\s\S]*$/i, '');                                   // never carry a data-source line
  // running heads repeated on every page of the court's PDF ("Civil Appeal No... / X Vs. Y", bare page numbers)
  { const cnt = new Map(); for (const l of t.split('\n')) { const k = tidy(l); if (k && k.length < 140) cnt.set(k, (cnt.get(k) || 0) + 1); }
    t = t.split('\n').filter((l) => { const k = tidy(l); return !(k && k.length < 140 && cnt.get(k) >= 3 && !/^[“"]|[.:;]$/.test(k) && !/^(?:No costs|Appeal|Petition)/i.test(k)); }).filter((l, i, a) => !/^\s*\d{1,3}\s*$/.test(l) || !(i > 0 && /^\s*$/.test(a[i - 1]) && i + 1 < a.length && /^\s*$/.test(a[i + 1]))).join('\n'); }
  const out = { headnote: '', cited: '', citedTable: [], history: '', counsel: [], author: '', paras: [], footnotes: [], scr: '', reporter: '' };
  const scr = /^\s*\[(\d{4})\]\s*(\d+)\s*(?:Suppl\.\s*)?S\.\s?C\.\s?R\.\s*(\d+)/.exec(t); if (scr) out.scr = `[${scr[1]}] ${scr[2]} S.C.R. ${scr[3]}`;
  const bench = t.search(/\[[A-Z][A-Z .,'\-]+(?:AND|,)[A-Z .,'\-]+JJ?\.\]/);
  const juris = t.search(/\n\s*(?:CIVIL|CRIMINAL|ORIGINAL|ADVISORY|EXTRAORDINARY)\s+(?:APPELLATE\s+)?JURISDICTION/);
  if (bench >= 0 && juris > bench) {
    let hn = t.slice(t.indexOf(']', bench) + 1, juris);
    const ref = hn.search(/\n\s*Case Law Reference/i);
    if (ref >= 0) { out.citedTable = hn.slice(ref).split('\n').map(tidy).filter((x) => x && !/^Case Law Reference$/i.test(x)); hn = hn.slice(0, ref); }
    const cit = hn.match(/\n([^\n]*\bv\.[\s\S]*?(?:referred|relied|followed|distinguished|overruled|considered)[^\n]*?\.)\s*$/i);
    if (cit) { out.cited = tidy(cit[1]); hn = hn.slice(0, cit.index); }
    // one headnote only (owner 11.12.2026): the short summary; the long "Allowing the appeal, the Court HELD" part is
    // dropped and the judgment paragraphs it rests on are given at the end as [16-18, 20-24]
    const cut = hn.search(/\n\s*(?:Allowing|Dismissing|Disposing of|Partly allowing)\s+the\s+(?:appeals?|petitions?|writ petitions?)[^\n]*Court/i);
    const nums = new Set(); let pm; const prx = /\[Paras?\s+([\d\s,.and&–-]+)\]/gi;
    while ((pm = prx.exec(hn))) for (const part of pm[1].split(/\s*(?:,|and|&)\s*/)) { const r = /^(\d+)(?:\.\d+)?\s*[–-]\s*(\d+)/.exec(part.trim()); if (r) { for (let i = +r[1]; i <= +r[2]; i++) nums.add(i); } else if (/^\d+/.test(part.trim())) nums.add(parseInt(part, 10)); }
    let summary = (cut > 0 ? hn.slice(0, cut) : hn).replace(/\[Paras?[^\]]*\](?:\s*\[[^\]]*\])?/gi, '').trim();
    const sorted = [...nums].sort((a, b) => a - b), rng = [];
    for (let i = 0; i < sorted.length; i++) { let j = i; while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++; rng.push(j > i ? `${sorted[i]}–${sorted[j]}` : String(sorted[i])); i = j; }
    out.headnote = summary + (rng.length ? ` [${rng.join(', ')}]` : '');
  }
  let rest = juris >= 0 ? t.slice(juris) : t;
  const hist = /From the (?:Judgment|Order)[\s\S]*?\.(?=\s*\n)/.exec(rest); if (hist) out.history = tidy(hist[0]);
  const cm = rest.match(/\n([^\n]*?(?:Adv|Advs|Advocate|AOR)[\s\S]*?for\s+(?:the\s+)?(?:Appellant|Petitioner|Respondent|Intervener|State)[^.\n]*\.)/gi) || [];
  out.counsel = out.scr ? cm.map(tidy).filter((x) => x.length < 600) : [];
  const by = /The Judgment of the Court was delivered by\s*\n?\s*([^\n]+)\n/i.exec(rest) || /\n\s*([A-Z][A-Z .]+,\s*(?:CJI|J)\.)\s*\n/.exec(rest);
  let body = rest;
  if (by) { out.author = tidy(by[1]); body = rest.slice(by.index + by[0].length); }
  // reporter's initials + disposal at the very end ("Name  Appeal allowed.")
  const end = /\n\s*([A-Z][a-z]+(?: [A-Z][a-z]+){0,3})\s+((?:Appeal|Appeals|Petition|Petitions|Writ Petition|Transfer Petition)s?\s+(?:allowed|dismissed|disposed of|partly allowed)[^\n]*)\s*$/.exec(body);
  if (end) { out.reporter = end[1]; out.disposal = end[2].replace(/\.$/, ''); body = body.slice(0, end.index); }
  // footnotes: "N text" lines whose number appears as a marker in the text ("Court1", "Ltd.4")
  const lines = body.split('\n'); const keep = [];
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i].trim(); let m = /^(\d{1,2})\s+(\S.{2,80})$/.exec(s);
    if (!m && /^\d{1,2}$/.test(s) && i + 1 < lines.length && lines[i + 1].trim().length < 80 && !/^\d/.test(lines[i + 1].trim())) { m = [s, s, lines[i + 1].trim()]; i++; }
    if (m) { const n = m[1], txt = m[2]; const marked = new RegExp('(?:[A-Za-z]\\.?|\\))' + n + '(?=[\\s,.;:]|$)').test(body);
      if (marked && (/^(?:\(\d{4}\)|\[\d{4}\]|AIR\b|No\.|The\s|In\s|Hereinafter|\d{4}\s)/.test(txt) || txt.length < 60)) { out.footnotes.push([n, txt]); continue; }
      if (m[0] !== s) { keep.push(lines[i - 1]); keep.push(lines[i]); continue; } }
    if (/^(?:\(\d{4}\)|\[\d{4}\]|AIR\s)\s?\S.{4,60}$/.test(s) && keep.length) { const pm = /([^\d\s])(\d{1,2})\s*$/.exec(keep[keep.length - 1]);
      if (pm) { out.footnotes.push([pm[2], s]); keep[keep.length - 1] = keep[keep.length - 1].slice(0, pm.index + 1); continue; } }
    keep.push(lines[i]);
  }
  out.footnotes.sort((a, b) => a[0] - b[0]);
  // paragraphs: a new paragraph starts at "12." / "12.1." / "(i)" / quoted extract after ':'
  const paras = []; let cur = '';
  const flush = () => { const x = tidy(cur.replace(/-\s+(?=[a-z])/g, '')); if (x) paras.push(x); cur = ''; };
  for (const raw of keep) {
    const s = raw.trim(); if (!s) continue;
    // "(ii)" at the start of a source line is a new sub-point only when the text before it closes or introduces a list
    const sub = /^\((?:[ivx]+|[a-z])\)\s/.test(s), opens = /[:;.,\u2014\u2013\u2026-]\s*$|\b(?:and|or)\s*$/.test(cur);
    if (sub && cur && opens) { // split the earlier sibling too: "(a) on his superannuation, or" + "(b) ..." -> a) / b)
      const lab = /^\(([ivx]+|[a-z])\)/.exec(s)[1]; const R = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii'];
      const prev = R.includes(lab) && R.indexOf(lab) > 0 ? R[R.indexOf(lab) - 1] : (/^[b-z]$/.test(lab) ? String.fromCharCode(lab.charCodeAt(0) - 1) : null);
      const at = prev ? cur.lastIndexOf('(' + prev + ') ') : -1;
      if (at > 0) { const tail = cur.slice(at); cur = cur.slice(0, at); flush(); cur = tail; } }
    if (/^\d{1,3}(?:\.\d{1,2})*\.\s+\S/.test(s) || /^\d{1,3}\.\d{1,2}(?:\.\d{1,2})?\s+[A-Z]/.test(s) || /^\d{1,3}\.$/.test(s) || (sub && (!cur || opens))) { flush(); cur = s; continue; }
    cur += (cur ? ' ' : '') + s;
  }
  flush();
  // join "14." lines left alone with the next paragraph
  for (let i = 0; i < paras.length - 1; i++) if (/^\d{1,3}\.$/.test(paras[i])) { paras[i] = paras[i] + ' ' + paras[i + 1]; paras.splice(i + 1, 1); }
  out.paras = paras.map((p) => { const m = /^(\d{1,3}(?:\.\d{1,2})*\.?|\((?:[ivx]+|[a-z])\))\s+([\s\S]*)$/.exec(p); return m ? { no: m[1], text: m[2] } : { no: '', text: p }; })
    .map((p) => ({ no: p.no, text: p.text.replace(/([A-Za-z]{2,}\.?|\))(\d{1,2})(?=\s|[,.;:](?:\s|$)|$)/g, (w, a, n, at, str) => (out.footnotes.some((f) => f[0] === n) && !/^(?:Rs|No|Nos|s|ss|Art|Rule|Para|Sec)\.?$/i.test(a) ? `${a}[${n}]` : w)) }));
  return out;
}
function actsOf(text) {
  const acts = new Map(); const rx = /\b([A-Z][A-Za-z'&.-]*(?:\s+(?:of|and|for|the|in|on|to|\(Amendment\)|\([A-Za-z ]+\)|[A-Z][A-Za-z'&.-]*)){0,9}\s+Act),?\s+(\d{4})/g; let m;
  while ((m = rx.exec(text))) { const name = tidy(m[1]).replace(/^(?:The|Of|And|Under|Said|In|By)\s+/i, ''); if (name.split(' ').length < 2) continue; const k = `${name}, ${m[2]}`; acts.set(k, (acts.get(k) || 0) + 1); }
  return [...acts.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
}
function sectionsOf(text, actShort) {
  const s = new Set(); let m; const rx = /\bSections?\s+(\d+[A-Z]?(?:\(\d+[a-z]?\))?(?:\s*(?:,|and)\s*\d+[A-Z]?(?:\(\d+[a-z]?\))?)*)\s+of\s+the\s+(?:said\s+)?Act/gi;
  while ((m = rx.exec(text))) for (const x of m[1].split(/\s*(?:,|and)\s*/)) s.add(x.trim());
  const key = (x) => { const n = /^(\d+)([A-Z]?)(?:\((\d+))?/.exec(x) || [0, 0]; return (+n[1]) * 1000 + (n[3] ? +n[3] : 0); };
  return [...s].sort((a, b) => key(a) - key(b));
}

// "Reported in" (owner 11.12.2026): only the standard citations from the owner's list, in the list's order;
// never Vakpati's own reference. Unlisted reporters are left out.
const STD = [
  ['INSC', /\b\d{4}\s*INSC\s*\d+/i], ['SCR', /S\.?\s?C\.?\s?R\.?/i], ['SCC (Cri)', /SCC\s*\(Cri/i], ['SCC (L&S)', /SCC\s*\(L\s*&\s*S\)/i], ['SCC (Civ)', /SCC\s*\(Civ/i],
  ['SCC OnLine', /SCC\s*OnLine/i], ['SCC', /\bSCC\b/], ['AIR', /\bAIR\b/], ['SCALE', /\bSCALE\b/i], ['JT', /\bJT\b/], ['MANU', /^MANU\//i],
  ['CHC', /\d{4}:CHC-/], ['ILR', /\bILR/], ['CWN', /\bCWN\b/], ['CHN', /\bCHN\b/], ['CLJ', /\bCLJ\b|Cal\s*LJ/], ['Cal LT', /Cal\s*LT\b|\bCLT\b/], ['WBLR', /\bWBLR\b/],
  ['Cri LJ', /Cri\.?\s*LJ|Cr\.?\s*L\.?\s*J/i], ['Crimes', /\bCrimes\b/], ['RCR', /\bRCR\b/], ['LLJ', /\bLLJ\b|-LLJ-/], ['FLR', /\bFLR\b/], ['Lab IC', /Lab\.?\s*IC\b/],
  ['CLR', /\bCLR\b/], ['LLN', /\bLLN\b/], ['SLR', /\bSLR\b/], ['SLJ', /\bSLJ\b/], ['Comp Cas', /Comp\.?\s*Cas/i], ['SCL', /\bSCL\b/], ['CLA', /\bCLA\b/], ['Comp LJ', /Comp\.?\s*LJ/i],
  ['Arb LR', /Arb\.?\s*LR/i], ['BC', /\)\s*\d+\s*BC\s+\d/], ['DRTC', /\bDRTC\b/], ['ITR', /\bITR\b/], ['Taxman', /\bTaxman\b/i], ['CTR', /\bCTR\b/], ['ELT', /\bE\.?L\.?T\b/], ['STC', /\bSTC\b/], ['GSTL', /\bGSTL\b/],
  ['CPJ', /\bCPJ\b/], ['CPR', /\bCPR\b/], ['ACJ', /\bACJ\b/], ['TAC', /\bTAC\b/], ['DMC', /\bDMC\b/], ['PTC', /\bPTC\b/],
  ['HC neutral', /\d{4}:(?:DHC|BHC-[AO]S|MHC|AHC|KER|KHC|GUJHC|PHHC)\b/], ['DLT', /\bDLT\b/], ['DRJ', /\bDRJ\b/], ['Bom', /Bom\.?\s*(?:LR|CR)\b/], ['Mah LJ', /Mah\.?\s*LJ/], ['MLJ', /\bMLJ\b/], ['CTC', /\bCTC\b/], ['LW', /\bLW\b/],
  ['All LJ', /All\.?\s*LJ/], ['AWC', /\bAWC\b/], ['ADJ', /\bADJ\b/], ['ALR', /\bALR\b/], ['PLJR', /\bPLJR\b/], ['BLJR', /\bBLJR\b/], ['JLJR', /\bJLJR\b/], ['JCR', /\bJCR\b/], ['KLT', /\bKLT\b/], ['KLJ', /\bKLJ\b/], ['KHC', /\bKHC\b/],
  ['Kar LJ', /Kar\.?\s*LJ/], ['GLR', /\bGLR\b/], ['GLH', /\bGLH\b/], ['ALT', /\bALT\b/], ['ALD', /\bALD\b/], ['PLR', /\bPLR\b/], ['MPLJ', /\bMPLJ\b/], ['JLJ', /\bJLJ\b/], ['OLR', /\bOLR\b/], ['RLW', /\bRLW\b/], ['WLC', /\bWLC\b/],
  ['AC/QB/KB/Ch', /\]\s*\d*\s*(?:AC|QB|KB|Ch)\s+\d/], ['WLR', /\bWLR\b/], ['All ER', /All\s*ER/], ['Lloyd', /Lloyd.s\s*Rep/i], ['UK neutral', /\b(?:UKSC|UKHL|EWCA\s*Civ)\b/], ['US', /\bU\.S\.\s|\bS\.\s?Ct\.|\bL\.\s?Ed\./],
];
// display order = the owner's list (matching above runs most-specific first)
const ORDER = ['INSC', 'SCR', 'SCC', 'AIR', 'SCALE', 'JT', 'SCC OnLine', 'MANU', 'CHC', 'ILR', 'CWN', 'CHN', 'CLJ', 'Cal LT', 'WBLR', 'Cri LJ', 'SCC (Cri)', 'Crimes', 'RCR', 'LLJ', 'FLR', 'Lab IC', 'CLR', 'LLN', 'SCC (L&S)',
  'SLR', 'SLJ', 'Comp Cas', 'SCL', 'CLA', 'Comp LJ', 'Arb LR', 'BC', 'DRTC', 'ITR', 'Taxman', 'CTR', 'ELT', 'STC', 'GSTL', 'CPJ', 'CPR', 'ACJ', 'TAC', 'DMC', 'SCC (Civ)', 'PTC'];
function rank(c) { if (/^VLR\/|^VAKPATI|^Ref\.\s/i.test(c)) return -1; if (/\bLabLN\b/.test(c)) return -1;
  for (const [name, rx] of STD) if (rx.test(c)) { const i = ORDER.indexOf(name); return i >= 0 ? i : ORDER.length + STD.findIndex((x) => x[0] === name); } return -1; }
// 79zc: only the court's own numbers are printed (lib/citeshow.js)
const CS = require('./citeshow').show;
function reported(doc, P) {
  const seen = new Set(), out = []; const key = (c) => c.replace(/[\s.()\[\]]/g, '').toUpperCase();
  for (const c of [doc.citation, P.scr, ...(Array.isArray(doc.citations) ? doc.citations : [])]) { let v = tidy(c); while (/\)$/.test(v) && (v.match(/\)/g) || []).length > (v.match(/\(/g) || []).length) v = v.slice(0, -1).trim();
    v = CS(v); const r = rank(v); if (!v || r < 0) continue; const k = key(v); if (seen.has(k)) continue; seen.add(k); out.push([r, out.length, v]); }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]).join('; ');
}
// ---- drawing -----------------------------------------------------------------------------------------------------
async function build(doc, opt = {}) {
  const P = parse(doc);
  // details and headnote prepared once by Claude and stored (lib/headnote.js); they fill whatever the text's own header lacks.
  // The headnote printed is only ever that one: an existing headnote is never reproduced as it stands (owner 11.12.2026)
  const N = opt.notes || {}; const A = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);
  const officialHeadnote = P.headnote; P.headnote = N.headnote ? String(N.headnote) : '';
  if (!P.author && N.author) P.author = String(N.author);
  if (!P.history && N.arising_from) P.history = String(N.arising_from);
  if (!P.counsel.length && A(N.appearances).length) P.counsel = A(N.appearances).map(String);
  if (!P.disposal && N.result) P.disposal = String(N.result);
  if (!P.cited && A(N.precedents).length) P.cited = A(N.precedents).map((c) => [c.name, CS(c.citation)].filter(Boolean).join(', ') + (c.para ? ` [${c.para}]` : '')).join('; ');
  doc = { ...doc, case_no: doc.case_no || N.case_number || '', decision_date: doc.decision_date || N.date_of_judgment || '', judge: doc.judge || A(N.bench).join(', '),
    parties: doc.parties || (N.appellants && N.respondents ? `${N.appellants} v. ${N.respondents}` : '') };
  // Acts and sections (owner 15.12.2026): the model's list, checked against and completed from the judgment text itself
  let statList = []; try { statList = require('./statutes').complete(A(N.statutes), doc.body || ''); } catch (e) { statList = A(N.statutes); }
  const notesStatutes = statList.map((x) => (x && x.name ? x.name + (A(x.sections).length ? (/^Art\./.test(A(x.sections)[0]) ? ` — ${A(x.sections).join(', ')}` : ` — Section${A(x.sections).length > 1 ? 's' : ''} ${A(x.sections).join(', ')}`) : '') : '')).filter(Boolean);
  const connected = A(N.connected_cases);
  // print options (owner 10.12.2026): font size 10-14 pt, line gap 1.0-2.0, headnote on/off
  const BS = Math.min(14, Math.max(10, +opt.size || 12)), LH = Math.min(2, Math.max(1, +opt.lh || 1.42)), HN = opt.headnote !== false;
  const pdf = await PDFDocument.create({ updateMetadata: false }); pdf.registerFontkit(fontkit);
  const F = {}; for (const k of ['r', 'b', 'i']) F[k] = await pdf.embedFont(fs.readFileSync(fontPath('Times New Roman', k)), { subset: true });
  const W = 595.28, H = 841.89, ML = 62, MR = 62, TW = W - ML - MR, TOP = 70, BOT = 64;
  const cite = doc.citation || ''; const shortT = String(doc.title || '').replace(/\s+/g, ' ');
  let page, y; const pages = [];
  // footnotes at the foot of the page that refers to them (owner 11.12.2026)
  const NOTE = new Map((P.footnotes || []).map(([n, t]) => [String(n), t])), placed = new Set(); let pageNotes = [], reserved = 0;
  const NSZ = 9, NLH = 11.5, noteLines = (n) => wrap(`${n}  ${NOTE.get(n)}`, F.r, NSZ, TW - 14).length;
  const noteH = (n) => noteLines(n) * NLH + 2;
  const finishPage = () => { if (!page || !pageNotes.length) return; let ny = BOT + reserved - 4;
    page.drawLine({ start: { x: ML, y: ny + 2 }, end: { x: ML + 120, y: ny + 2 }, thickness: 0.5, color: INK }); ny -= 4;
    for (const n of pageNotes) { const L = wrap(NOTE.get(n), F.r, NSZ, TW - 14); L.forEach((ws, i) => { ny -= NLH; if (!i) page.drawText(n, { x: ML, y: ny, size: NSZ, font: F.b, color: INK }); page.drawText(ws.join(' '), { x: ML + 14, y: ny, size: NSZ, font: F.r, color: INK }); }); ny -= 2; }
    pageNotes = []; reserved = 0; };
  const newPage = () => { finishPage(); page = pdf.addPage([W, H]); pages.push(page); y = H - TOP;
    if (pages.length > 1) { page.drawText(fit(shortT, F.i, 9, TW * 0.55), { x: ML, y: H - 44, size: 9, font: F.i, color: MUTE });
      page.drawLine({ start: { x: ML, y: H - 50 }, end: { x: W - MR, y: H - 50 }, thickness: 0.5, color: RULE }); } };
  const need = (h) => { if (y - h < BOT + reserved) newPage(); };
  function fit(s, f, sz, w) { s = String(s); if (f.widthOfTextAtSize(s, sz) <= w) return s; while (s.length > 3 && f.widthOfTextAtSize(s + '…', sz) > w) s = s.slice(0, -1); return s + '…'; }
  const wrap = (s, f, sz, w) => { const words = tidy(s).split(' '); const L = []; let cur = [];
    for (const wd of words) { const tryL = cur.concat(wd).join(' '); if (cur.length && f.widthOfTextAtSize(tryL, sz) > w) { L.push(cur); cur = [wd]; } else cur.push(wd); }
    if (cur.length) L.push(cur); return L; };
  // justified paragraph, optional hanging number
  function para(text, o = {}) { const f = o.font || F.r, sz = o.size || BS, lh = o.lh || sz * LH, ind = o.indent || 0, x0 = ML + ind, w = TW - ind;
    const L = wrap(text, f, sz, w);
    L.forEach((ws, i) => { const marks = [...ws.join(' ').matchAll(/\[(\d{1,2})\]/g)].map((m) => m[1]).filter((n) => NOTE.has(n) && !placed.has(n));
      const extra = () => marks.reduce((a, n) => a + noteH(n), 0) + (marks.length && !pageNotes.length ? 10 : 0);
      if (y - lh < BOT + reserved + extra()) newPage(); const ex = extra(); y -= lh; if (marks.length) { reserved += ex; for (const n of marks) { placed.add(n); pageNotes.push(n); } }
      const last = i === L.length - 1;
      if (i === 0 && o.no) page.drawText(o.no, { x: o.noX || ML, y, size: sz, font: F.b, color: INK });
      const fw = (wd) => (o.bold && o.bold.test(wd) ? F.b : f), tx = (wd) => (o.bold && o.bold.test(wd) ? wd.toUpperCase() : wd);
      const wordsW = ws.reduce((a, b) => a + fw(b).widthOfTextAtSize(tx(b), sz), 0), sp = f.widthOfTextAtSize(' ', sz);
      const gap = last || ws.length === 1 || o.left ? sp : (w - wordsW) / (ws.length - 1); let x = x0;
      for (const wd of ws) { page.drawText(tx(wd), { x, y, size: sz, font: fw(wd), color: o.color || INK }); x += fw(wd).widthOfTextAtSize(tx(wd), sz) + gap; } });
    y -= o.after == null ? sz * 0.55 : o.after; }
  const centre = (s, f, sz, c = INK, gap = sz * 1.35) => { need(gap); y -= gap; page.drawText(s, { x: (W - f.widthOfTextAtSize(s, sz)) / 2, y, size: sz, font: f, color: c }); };
  const heading = (s) => { need(40); y -= 22; page.drawText(s, { x: ML, y, size: 10.5, font: F.b, color: RULE }); y -= 5; page.drawLine({ start: { x: ML, y }, end: { x: W - MR, y }, thickness: 0.6, color: RULE }); y -= 4; };

  // page 1 band
  newPage();
  // the downloading law firm's name (owner 11.12.2026)
  const firm = String(opt.firm || '').trim().toUpperCase();
  y = H - 64;
  centre(String(doc.court_name || 'Supreme Court of India').toUpperCase(), F.b, 12, INK, 18);
  if (doc.case_no) centre(doc.case_no, F.r, 10.5, MUTE, 15);
  const [pa, pb] = String(doc.parties || doc.title || '').split(/\s+v(?:s)?\.\s+/i);
  y -= 6; for (const l of wrap(pa || '', F.b, 15, TW - 40)) centre(l.join(' '), F.b, 15, INK, 19);
  if (pb) { centre('Versus', F.i, 10.5, MUTE, 16); for (const l of wrap(pb, F.b, 15, TW - 40)) centre(l.join(' '), F.b, 15, INK, 19); }
  y -= 10;

  // details box
  const judges = String(doc.judge || '').split(/\s*,\s*/).filter(Boolean).map((j) => titleCase(j));
  const acts = actsOf((officialHeadnote || '') + '\n' + (doc.body || '').slice(0, 60000));
  const main = acts[0]; const secs = main ? sectionsOf(doc.body || '', main) : [];
  const rows = [
    ['Date of judgment', longDate(doc.decision_date)],
    ['Bench', judges.length ? judges.join(', ') + (judges.length > 1 ? ', JJ.' : ', J.') : ''],
    ['Author', P.author ? titleCase(P.author.replace(/,\s*(?:CJI|J)\.?$/i, '')) + ', J.' : ''],
    ['Reported in', reported(doc, P)],
    ['Case number', [doc.case_no, connected.length ? `with ${connected.join('; ')}` : ''].filter(Boolean).join(' ')], ['Arising from', P.history.replace(/^From the /, '')],
    ...P.counsel.map((c, i) => [i === 0 ? 'Appearances' : '', c]),
    ['Statutes considered', notesStatutes.length ? notesStatutes.join('; ') : acts.map((a, i) => (i === 0 && secs.length ? `${a} — Sections ${secs.join(', ')}` : a)).join('; ')],
    ['Precedents cited', P.cited.replace(/\s*[–-]\s*referred to\.?$/i, '')],
    ['Result', P.disposal || doc.disposal || ''],
  ].filter(([, v]) => v);
  const LW = 104, VW = TW - LW - 16; let boxTop = y; const drawn = [];
  for (const [k, v] of rows) { const L = wrap(v, F.r, 10, VW); need(L.length * 13.5 + 6); if (drawn.length && page !== drawn[drawn.length - 1].page) boxTop = y;
    y -= 13.5; page.drawText(k, { x: ML + 8, y, size: 9.5, font: F.b, color: MUTE }); L.forEach((ws, i) => { if (i) y -= 13.5; page.drawText(ws.join(' '), { x: ML + 8 + LW, y, size: 10, font: F.r, color: INK }); });
    y -= 4; drawn.push({ page, boxTop }); }
  page.drawRectangle({ x: ML, y: y - 4, width: TW, height: boxTop - y + 6, borderColor: RULE, borderWidth: 0.6, opacity: 0 });
  y -= 10;

  if (HN && !P.headnote && opt.pending) { heading('HEADNOTE'); para('Creating headnote . . .', { size: BS - 0.5, font: F.i, left: true }); } // owner 11.12.2026: shown until the background session writes it
  if (HN && P.headnote) { heading('HEADNOTE'); const hn = tidy(P.headnote.replace(/-\s*\n\s*(?=[a-z])/g, '')).replace(/\s*(Allowing the appeal, the Court|Dismissing the appeal, the Court|Disposing of the appeal, the Court)\s*/, '\n$1\n').replace(/(\]\s*)(?=\d{1,2}(?:\.\d{1,2})?\s+[A-Z])/g, '$1\n').replace(/\s*(HELD\s*:)/, '\n$1');
    for (const h of hn.split('\n').map(tidy).filter(Boolean)) para(h, { size: BS - 0.5, after: 5, bold: /^(?:HELD:?|Held:)$/, font: /^(Allowing|Dismissing|Disposing)/.test(h) ? F.i : F.r }); }
  if (HN && P.citedTable.length) { heading('CASE LAW REFERENCE'); for (const l of P.citedTable) para(l, { size: 10, left: true, after: 2 }); }

  heading('JUDGMENT');
  if (P.author) { need(18); y -= 16; page.drawText(titleCase(P.author.replace(/,\s*(?:CJI|J)\.?$/i, '')) + ', J.', { x: ML, y, size: 11, font: F.b, color: INK }); y -= 6; }
  // numbering (owner 10.12.2026): 1. / 1.1. / 1.1.1. for numbered paragraphs, a) / i) for lettered and roman sub-points
  const ROMAN = /^(?:i{1,3}|iv|v|vi{1,3}|ix|x|xi{1,3}|xiv|xv)$/;
  const label = (no) => { let m;
    if ((m = /^(\d{1,3})\.$/.exec(no))) return { lv: 1, t: m[1] + '.' };
    if ((m = /^(\d{1,3}\.\d{1,2})\.?$/.exec(no))) return { lv: 2, t: m[1] + '.' };
    if ((m = /^(\d{1,3}\.\d{1,2}\.\d{1,2})\.?$/.exec(no))) return { lv: 3, t: m[1] + '.' };
    if ((m = /^\(([a-z]+)\)$/.exec(no))) return ROMAN.test(m[1]) ? { lv: 3, t: m[1] + ')' } : { lv: 2, t: m[1] + ')' };
    return { lv: 1, t: no }; };
  let lastLv = 1, curMain = 0;
  // judgment paragraphs run 1, 2, 3...: a number out of sequence (a clause quoted from a deed or statute) is quoted text
  for (const p0 of P.paras) { let p = p0; const L0 = p.no ? label(p.no) : null;
    if (L0) { const n = parseInt(L0.t, 10);
      const ok = L0.lv === 1 ? (n === curMain + 1 || (curMain === 0 && n <= 2)) : /^\d/.test(L0.t) ? n === curMain : true;
      if (!ok) p = { no: '', text: p.no + ' ' + p.text, quoted: true }; else if (L0.lv === 1) curMain = n; }
    const quote = (/^[“"]/.test(p.text) || p.quoted) && !p.no;
    if (p.no) { const L = label(p.no); lastLv = L.lv; const x = (L.lv - 1) * 36; para(p.text, { no: L.t, noX: ML + x, indent: x + 36, size: BS }); }
    else para(p.text, { indent: quote ? lastLv * 36 + 14 : lastLv * 36, size: quote ? BS - 0.5 : BS, font: quote ? F.i : F.r }); }
  if (judges.length) { y -= 8; for (const j of judges) { need(16); y -= 15; const s = `(${j}), J.`; page.drawText(s, { x: W - MR - F.b.widthOfTextAtSize(s, 10.5), y, size: 10.5, font: F.b, color: INK }); } }
  // owner 11.12.2026: other proceedings of the same party, as a special reference (how the party has litigated)
  const rel = (opt.related || []).filter((r) => r && r.title);
  if (rel.length) { y -= 10; heading('SPECIAL REFERENCE - OTHER PROCEEDINGS OF ' + String(opt.relatedParty || 'THE PARTY').toUpperCase());
    rel.forEach((r, i) => para(`${i + 1}. ${tidy(r.title)}${r.case_no ? ' - ' + r.case_no : ''}${r.court ? ' - ' + r.court : ''}${r.date ? ' - ' + longDate(r.date) : ''}`, { size: 10, left: true, after: 2 })); }
  finishPage();

  const NP = pages.length; const vid = `Ref. ${doc.court || 'SC'} ${doc.id || ''} (${String(doc.decision_date || '').slice(0, 4)})`; // Vakpati's own reference, own format
  // firm name top right of every page, in colour (owner 11.12.2026) - the only coloured text
  const FIRMC = rgb(0.06, 0.20, 0.47);
  if (firm) { const ft = fit(firm, F.b, 11, TW * 0.4); pages.forEach((pg) => pg.drawText(ft, { x: W - MR - F.b.widthOfTextAtSize(ft, 11), y: H - 44, size: 11, font: F.b, color: FIRMC })); }
  pages.forEach((pg, i) => { pg.drawLine({ start: { x: ML, y: 46 }, end: { x: W - MR, y: 46 }, thickness: 0.5, color: RULE });
    pg.drawText('Vakpati', { x: ML, y: 32, size: 8.5, font: F.b, color: RULE });
    const pn = `Page ${i + 1} of ${NP}`; pg.drawText(pn, { x: (W - F.r.widthOfTextAtSize(pn, 8.5)) / 2, y: 32, size: 8.5, font: F.r, color: MUTE });
    pg.drawText(vid, { x: W - MR - F.r.widthOfTextAtSize(vid, 8.5), y: 32, size: 8.5, font: F.r, color: MUTE }); });
  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}
module.exports = { build, parse, reported };
