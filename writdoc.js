'use strict';
// Calcutta High Court writ set, built to the firm's standing sample (assets/writ): Writ-Index, Writ-Body, BackSheet,
// Letter and Vakalatnama as five Word files plus one combined Word file. The AI (Vakpati) writes only the content,
// as a "writ sheet" of labelled sections (see SHEET_FMT); this module lays it out exactly like the sample:
// Bookman Old Style 12, cause-title blocks in the right half of the page, "Versus" centred in that half,
// "...... Petitioners / Respondents" at the extreme right, page number alone at the top centre of the Writ-Body only.
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const DIR = path.join(__dirname, 'assets', 'writ');
const BLANK = '_ _ _ _';
const RH = 3960; // left indent of the right-half blocks (2.75 in)

// ---------- the writ sheet (what the AI writes and the advocate can edit) ----------
const SECTIONS = ['DETAILS', 'ADVOCATE', 'IN THE MATTER OF', 'PETITIONERS', 'RESPONDENTS', 'LIST OF DATES', 'SYNOPSIS', 'POINTS OF LAW', 'FACTS', 'AGGRIEVED', 'GROUNDS', 'OTHER PARAGRAPHS', 'PRAYER INTRO', 'PRAYERS', 'DEPONENT', 'AFFIDAVIT', 'LETTER ADDRESSEES', 'LETTER', 'VAKALATNAMA EXECUTANTS', 'ANNEXURES'];
const isSheet = (t) => /^##\s*PETITIONERS\s*$/m.test(String(t || '')) && /^##\s*FACTS\s*$/m.test(String(t || ''));

function parseSheet(text) {
  const sec = {}; let cur = null;
  for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
    const m = raw.match(/^##\s*(.+?)\s*$/);
    if (m) { cur = m[1].toUpperCase().replace(/\s+/g, ' '); sec[cur] = sec[cur] || []; continue; }
    if (cur) sec[cur].push(raw);
  }
  const items = (k) => (sec[k] || []).join('\n').split(/\n\s*\n/).map((s) => s.split('\n').map((x) => x.trim()).filter(Boolean).join(' ')).filter(Boolean);
  const lines = (k) => (sec[k] || []).map((x) => x.trim()).filter(Boolean);
  const det = {};
  for (const l of lines('DETAILS')) { const m = l.match(/^([^:]+):\s*(.*)$/); if (m) det[m[1].trim().toLowerCase()] = m[2].trim(); }
  const fix = (s) => String(s || '').replace(/\[●\]|\[\s*\]/g, BLANK);
  const strip = (re) => (s) => fix(s.replace(re, ''));
  const party = /^petitioner$/i.test(det.party || '') ? 'Petitioner' : 'Petitioners';
  const pet = items('PETITIONERS').map(strip(/^\d+[).]\s*/));
  return {
    district: fix(det.district || BLANK), ps: fix(det['police station'] || det.ps || BLANK), year: det.year || String(new Date().getFullYear()),
    caseNo: det['case no'] || '________', jurisdiction: (det.jurisdiction || 'CONSTITUTIONAL WRIT JURISDICTION').toUpperCase(), side: (det.side || 'APPELLATE SIDE').toUpperCase(),
    subject: fix(det.subject || 'Group ____ of the Classification List'),
    petShort: fix(det['petitioners short'] || (pet[0] ? pet[0].split(/[,;]/)[0] + (pet.length > 1 ? ' & Ors.' : '') : BLANK)),
    resShort: fix(det['respondents short'] || 'The State of West Bengal & Ors.'), party, cj: fix(det['chief justice'] || "The Hon'ble Chief Justice and His Companion Justices of the said Hon'ble Court."),
    advocate: lines('ADVOCATE').map(fix),
    matters: items('IN THE MATTER OF').map(fix), petitioners: pet, respondents: items('RESPONDENTS').map(strip(/^\d+[).]\s*/)),
    dates: lines('LIST OF DATES').map((l) => { const i = l.indexOf('|'); return i < 0 ? [BLANK, fix(l)] : [fix(l.slice(0, i).trim()), fix(l.slice(i + 1).trim())]; }),
    synopsis: items('SYNOPSIS').map(fix), points: items('POINTS OF LAW').map(strip(/^\d+[.)]\s*/)),
    facts: items('FACTS').map(strip(/^\d+\.\s*/)), aggrieved: fix(items('AGGRIEVED').join(' ')),
    grounds: items('GROUNDS').map(strip(/^[IVXLC]+\.\s*/)), other: items('OTHER PARAGRAPHS').map(strip(/^\d+\.\s*/)),
    prayerIntro: fix(items('PRAYER INTRO').join(' ')), prayers: items('PRAYERS').map(strip(/^\(?[a-z]{1,3}\)\s*/)),
    deponent: fix(items('DEPONENT').join(' ')), affidavit: items('AFFIDAVIT').map(strip(/^\d+\.\s*/)),
    letterTo: items('LETTER ADDRESSEES').map(strip(/^\d+\.\s*/)), letter: fix(items('LETTER').join(' ')),
    executants: lines('VAKALATNAMA EXECUTANTS').map(strip(/^\d+[).]\s*/)),
    annexures: lines('ANNEXURES').map((l) => { const m = l.match(/^(?:ANNEXURE\s*)?P\s*-?\s*(\d+)\s*\|\s*(.+)$/i); return m ? { n: Number(m[1]), title: fix(m[2]) } : null; }).filter(Boolean),
  };
}

// ---------- WordprocessingML, exactly as in the sample ----------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const RPR = '<w:rPr><w:rFonts w:ascii="Bookman Old Style" w:cs="Bookman Old Style" w:eastAsia="Bookman Old Style" w:hAnsi="Bookman Old Style"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>';
const run = (t) => '<w:r>' + RPR + String(t).split('\t').map((x) => '<w:t xml:space="preserve">' + esc(x) + '</w:t>').join('<w:tab/>') + '</w:r>';
// o: a=after b=before l=line jc ind={left,firstLine,hanging} tab=[{v,pos}] pb=page break before
function P(text, o = {}) {
  let pp = '';
  if (o.pb) pp += '<w:pageBreakBefore/>';
  if (o.tab) pp += '<w:tabs>' + o.tab.map((t) => `<w:tab w:val="${t.v || 'left'}" w:pos="${t.pos}"/>`).join('') + '</w:tabs>';
  if (o.a != null || o.l) pp += `<w:spacing w:after="${o.a || 0}"${o.l ? ` w:before="${o.b || 0}" w:line="${o.l}"` : ''}/>`;
  if (o.ind) pp += '<w:ind' + Object.entries(o.ind).map(([k, v]) => ` w:${k}="${v}"`).join('') + '/>';
  if (o.jc) pp += `<w:jc w:val="${o.jc}"/>`;
  return '<w:p>' + (pp ? '<w:pPr>' + pp + '</w:pPr>' : '') + (text == null ? '' : run(text)) + '</w:p>';
}
const L = (t, a = 60, x = {}) => P(t, { a, b: 0, l: 276, jc: 'left', ...x });
const C = (t, a = 60, x = {}) => P(t, { a, b: 0, l: 276, jc: 'center', ...x });
const R = (t, a = 160) => P(t, { a, b: 0, l: 276, jc: 'right' });
const H = (t, x = {}) => L(t, 120, { ind: { left: RH }, ...x }); // right-half block
const BODY = (t, x = {}) => P(t, { a: 0, b: 0, l: 480, ind: { left: 0, firstLine: 720 }, jc: 'both', ...x });
const HANG = (lab, t, x = {}) => P(lab + '\t' + t, { tab: [{ pos: 720 }], a: 0, b: 0, l: 480, ind: { left: 720, hanging: 720 }, jc: 'both', ...x });
const BORDER = '<w:tcBorders><w:top w:val="single" w:color="000000" w:sz="6"/><w:left w:val="single" w:color="000000" w:sz="6"/><w:bottom w:val="single" w:color="000000" w:sz="6"/><w:right w:val="single" w:color="000000" w:sz="6"/></w:tcBorders><w:tcMar><w:top w:type="dxa" w:w="60"/><w:left w:type="dxa" w:w="90"/><w:bottom w:type="dxa" w:w="60"/><w:right w:type="dxa" w:w="90"/></w:tcMar><w:vAlign w:val="top"/>';
function TBL(widths, head, rows) {
  const tw = widths.reduce((a, b) => a + b, 0), tb = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((k) => `<w:${k} w:val="single" w:color="auto" w:sz="4"/>`).join('');
  const tr = (cells, h) => `<w:tr><w:trPr><w:cantSplit/>${h ? '<w:tblHeader/>' : ''}</w:trPr>` + widths.map((w, i) => `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${w}"/>${BORDER}</w:tcPr>${P(cells[i] == null ? '' : cells[i], { a: 30, l: 276, jc: h ? 'center' : 'left' }).replace(' w:before="0"', '')}</w:tc>`).join('') + '</w:tr>';
  return `<w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="${tw}"/><w:tblBorders>${tb}</w:tblBorders></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>` + tr(head, true) + rows.map((r) => tr(r, false)).join('') + '</w:tbl>';
}
const roman = (n) => { let s = ''; for (const [v, r] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) while (n >= v) { s += r; n -= v; } return s; };
const letter = (i) => (i < 26 ? String.fromCharCode(97 + i) : String.fromCharCode(97 + Math.floor(i / 26) - 1) + String.fromCharCode(97 + (i % 26)));

// ---------- the five papers ----------
const heading = (m, first) => L('DISTRICT: ' + m.district.toUpperCase(), 120, first ? {} : { pb: true }) + C('IN THE HIGH COURT AT CALCUTTA') + C(m.jurisdiction) + C(m.side, 120) + C(`W.P.A. No. ${m.caseNo} of ${m.year}`, 200);
const tails = (m) => ({ p: '............ ' + m.party, r: '............ Respondents' });
const shortTitle = (m, withApp, vs = '– Versus –') => (withApp ? L('In the matter of:') + L((m.matters[0] || 'An application under Article 226 of the Constitution of India.').replace(/[;,]\s*$/, '.')) + C('– And –') : '') + L('In the matter of:') + L(m.petShort) + R(tails(m).p) + C(vs) + L(m.resShort) + R(tails(m).r);
const advBlock = (m, x = {}) => m.advocate.map((t) => L(t, 0, x)).join('');

function index(m, pages = {}) {
  const ann = m.annexures.length ? m.annexures : [];
  const rows = [['1', 'List of Dates, Synopsis and Points of Law', '—', '—'], ['2', 'Writ petition with affidavit', '', pages.body ? '1–' + pages.body : BLANK]]
    .concat(ann.map((a, i) => [String(i + 3), a.title, 'ANNEXURE P-' + a.n, (pages.annex && pages.annex[a.n]) || BLANK]));
  const part = (title, inner) => heading(m, false) + shortTitle(m, true) + C(title, 120, { b: 200 }).replace('w:before="0"', 'w:before="200"') + inner;
  return heading(m, true) + L('Subject matter relating to:') + L(m.subject, 200, { ind: { left: RH } }) + L('In the matter of:') + L(m.petShort) + R(tails(m).p) + C('– Versus –') + L(m.resShort) + R(tails(m).r)
    + P(null, { a: 600 }) + L('Advocate-on-Record:') + advBlock(m)
    + part('INDEX', TBL([700, 4300, 1700, 1000], ['Sl. No.', 'Particulars', 'ANNEXURE', 'Pages'], rows))
    + part('LIST OF DATES', TBL([2200, 6100], ['Date', 'Event'], m.dates))
    + part('SYNOPSIS', m.synopsis.map((t) => P(t, { a: 160, b: 0, l: 360, ind: { left: 0, firstLine: 720 }, jc: 'both' })).join(''))
    + part('POINTS OF LAW', m.points.map((t, i) => P(`${i + 1}.\t${t}`, { tab: [{ pos: 720 }], a: 160, b: 0, l: 360, ind: { left: 720, hanging: 720 }, jc: 'both' })).join(''));
}

function body(m) {
  const pl = m.party === 'Petitioners', we = pl ? 'petitioners' : 'petitioner';
  let x = heading(m, true);
  m.matters.forEach((t, i) => { if (i) x += C('And', 120); x += L('In the matter of:') + H(t); });
  x += C('And', 120) + L('In the matter of:');
  x += m.petitioners.map((t, i) => H((m.petitioners.length > 1 ? `${i + 1}) ` : '') + t, { a: 100 }).replace('w:after="120"', 'w:after="100"')).join('') + R(tails(m).p);
  x += P('~ Versus ~', { a: 120, b: 0, l: 276, ind: { left: RH }, jc: 'center' });
  x += m.respondents.map((t, i) => H(`${i + 1}) ${t}`).replace('w:after="120"', 'w:after="100"')).join('') + R(tails(m).r);
  x += L('To') + L(m.cj, 120) + L(`The humble petition of the ${we} above named;`, 120) + L('Most Respectfully Sheweth :', 120);
  let n = 0;
  x += m.facts.map((t) => BODY(`${++n}. ${t}`)).join('');
  if (m.aggrieved) x += P(m.aggrieved, { a: 120, b: 120, l: 480, ind: { left: 0, firstLine: 720 }, jc: 'left' });
  x += C('GROUNDS', 120);
  x += m.grounds.map((t, i) => BODY(`${roman(i + 1)}. ${/^for that/i.test(t) ? t : 'FOR THAT ' + t}`)).join('');
  x += m.other.map((t) => BODY(`${++n}. ${t}`)).join('');
  x += P(m.prayerIntro || `In the premises, your ${we} pray that Your Lordships would graciously be pleased to issue:-`, { a: 120, b: 120, l: 480, jc: 'left' });
  x += m.prayers.map((t, i) => HANG(`(${letter(i)})`, t)).join('');
  x += P(`And your ${we} as in duty bound shall ever pray.`, { a: 200, b: 160, l: 480, ind: { left: 0, firstLine: 720 }, jc: 'left' });
  x += C('AFFIDAVIT', 160, { pb: true });
  if (m.deponent) x += BODY(m.deponent);
  x += m.affidavit.map((t, i, a) => HANG(`${i + 1}.`, t, i === a.length - 1 ? { a: 200 } : {})).join('');
  const tab = [{ pos: 5200 }];
  x += L('Prepared in my office\tDeponent', 120, { tab }) + L('Advocate\tThe deponent is known to me', 120, { tab }) + L('Clerk to', 0) + L('Advocate', 200)
    + L(`Solemnly affirmed before me on this ____ day of ________, ${m.year}.`, 200) + L('Commissioner', 0);
  return x;
}

const backsheet = (m) => heading(m, true) + shortTitle(m, true) + C('WRIT PETITION', 480).replace('w:before="0"', 'w:before="360"') + advBlock(m, { ind: { left: RH } });

function svcLetter(m) {
  const list = m.letterTo.length ? m.letterTo : m.respondents, to = /government pleader/i.test(list[0] || '') ? list : ['The Government Pleader, Calcutta High Court, Appellate Side;'].concat(list);
  const adv = m.advocate[0] || BLANK;
  return advBlock(m) + P(null, { a: 160 }) + L('To\tDate: _ _ _ _ _ _ _ _ _ _', 120, { tab: [{ v: 'right', pos: 9026 }] })
    + to.map((t, i) => P(`${i + 1}. ${t}`, { a: 80, b: 0, l: 276, ind: { left: 360, hanging: 360 }, jc: 'left' })).join('')
    + L(`Re: W.P.A. No. ${m.caseNo} of ${m.year}`, 80).replace('w:before="0"', 'w:before="120"') + L(m.petShort, 0) + P(tails(m).p, { a: 0, b: 0, l: 276, jc: 'right' }) + C('-Versus-', 0) + L(m.resShort, 0) + R(tails(m).r)
    + L('Sir / Madam,', 120) + P(m.letter || `Enclosed please find herewith a copy of the writ application along with all annexures under Article 226 of the Constitution of India, filed before the Hon’ble High Court, Calcutta, which will be moved before the Hon’ble Justice ______________________________, on _______________, or on any other subsequent date when the business of the Hon’ble Court will permit.`, { a: 120, b: 0, l: 276, jc: 'both' })
    + L('Please attend at the time of hearing.', 160) + L('Yours faithfully,', 360) + L(`(${adv})`, 0) + L('Advocate for the ' + m.party, 160) + L('Enclo: As above.', 0);
}

function vakalatnama(m) {
  const names = m.executants.length ? m.executants : m.petitioners.map((t) => t.split(';')[0].replace(/[;,.]\s*$/, ''));
  const adv = m.advocate[0] || BLANK, advFull = m.advocate.filter((t) => !/^(ph|phone|mob|mobile|email|e-mail)\b/i.test(t)).map((t) => t.replace(/[.,;]\s*$/, '')).join(', ') || BLANK;
  const many = names.length > 1, we = many ? 'we' : 'I', our = many ? 'our' : 'my', us = many ? 'us' : 'me';
  const n = many ? ` (${m.party.replace(/s$/, '')} Nos. 1 to ${names.length} named in the Schedule below)` : '';
  return C('“VAKALATNAMA”', 120) + C('In the High Court at Calcutta') + L(`PS: ${m.ps}\tDistrict : ${m.district}`, 120, { tab: [{ v: 'right', pos: 9026 }] }) + C(`W.P.A. No………………………………………… of ${m.year}`, 120)
    + L(`${m.petShort}${n} ........ ${m.party}`) + C('~ Versus ~') + L(`${m.resShort} ........ Respondents`, 120)
    + L(`Vakalatnama on behalf of the ${m.party}${many ? ' named in the Schedule below' : ''},`, 120)
    + P(`know all men by these presents that by this vakalatnama ${we} appoint ${advFull}, or any one of the Advocate(s) noted below, as ${our} lawful Advocate(s) for filing the petition / memorandum of appeal / for entering appearance in the above matter, for appearing and conducting and arguing the same, for depositing or withdrawing any money in connection therewith, for moving the court in any matter connected therewith, for preparing the paper book in the case and for putting in paper, petition etc. on ${our} behalf, for filing or taking back any documents, for withdrawing suits or appeals or petitions with permission to institute fresh suit, appeals, petition etc., for signing and filing the petition of compromise in connection with the said matter, for taking copies of paper from the Record, and ${we} further say that any act done by ${our} said Advocate or Advocates or by any one of them after accepting this vakalatnama shall be considered as ${our} true and lawful act.`, { a: 120, b: 0, l: 276, jc: 'both' })
    + P(`And ${we} further hereby agree and undertake to pay the said Advocate or Advocates his or their fees as settled and all other sums that may be necessary to carry out the requisition of the court and otherwise to enable the said Advocate or Advocates to conduct the case properly, and the said Advocate or Advocates after notice to ${us} will be at liberty to withdraw from the further conduct of the case.`, { a: 120, b: 0, l: 276, jc: 'both' })
    + P(`IN WITNESS THEREOF ${we} sign and execute this vakalatnama, on this the…………………………………… day of …………………………………..${m.year}.`, { a: 160, b: 0, l: 276, jc: 'both' })
    + L('SCHEDULE OF EXECUTANTS', 100) + TBL([600, 4600, 3826], ['Sl.', 'Name of ' + m.party.replace(/s$/, ''), 'Signature / Thumb impression'], names.map((t, i) => [String(i + 1), t, '']))
    + P(null, { a: 160 }) + L('Accepted:', 360) + L(`(${adv})`, 0) + L('Advocate for the ' + m.party, 0);
}

// ---------- packaging ----------
const NS = 'xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:w10="urn:schemas-microsoft-com:office:word" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml" xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" xmlns:wpi="http://schemas.microsoft.com/office/word/2010/wordprocessingInk" xmlns:wne="http://schemas.microsoft.com/office/word/2006/wordml" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" mc:Ignorable="w14 w15 wp14"';
const WIDE = { top: 2880, right: 1440, bottom: 1440, left: 2160 }, ONE = { top: 1440, right: 1440, bottom: 1440, left: 1440 };
const PARTS = [
  { key: 'index', name: '1_Writ-Index', m: WIDE, build: index },
  { key: 'body', name: '2_Writ-Body', m: WIDE, build: body, num: true },
  { key: 'backsheet', name: '3_BackSheet', m: ONE, build: backsheet },
  { key: 'letter', name: '4_Letter', m: ONE, build: svcLetter },
  { key: 'vakalatnama', name: '5_Vakalatnama', m: ONE, build: vakalatnama },
];
const sectPr = (p, last) => `<w:sectPr><w:headerReference w:type="default" r:id="${p.num ? 'rIdHn' : 'rIdHe'}"/><w:footerReference w:type="default" r:id="rIdFe"/><w:pgSz w:w="11906" w:h="16838" w:orient="portrait"/><w:pgMar w:top="${p.m.top}" w:right="${p.m.right}" w:bottom="${p.m.bottom}" w:left="${p.m.left}" w:header="708" w:footer="708" w:gutter="0"/><w:pgNumType${p.num ? ' w:start="1"' : ''}/><w:docGrid w:linePitch="360"/></w:sectPr>`;
const HDR = (inner, tag) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:${tag} ${NS}>${inner}</w:${tag}>`;
const PAGE_NO = '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r>' + RPR + '<w:fldChar w:fldCharType="begin"/></w:r><w:r>' + RPR + '<w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r>' + RPR + '<w:fldChar w:fldCharType="separate"/></w:r><w:r>' + RPR + '<w:t>1</w:t></w:r><w:r>' + RPR + '<w:fldChar w:fldCharType="end"/></w:r></w:p>';

async function pack(sections) {
  // sections: [{ part, xml }]; a section break sits in the last paragraph of every section but the final one
  let bodyXml = '';
  sections.forEach((s, i) => {
    const last = i === sections.length - 1, sp = sectPr(s.part, last);
    if (last) bodyXml += s.xml + sp;
    else { const k = s.xml.lastIndexOf('<w:p>'); const tail = s.xml.slice(k); bodyXml += s.xml.slice(0, k) + (tail.startsWith('<w:p><w:pPr>') ? tail.replace('</w:pPr>', sp + '</w:pPr>') : '<w:p><w:pPr>' + sp + '</w:pPr>' + tail.slice(5)); }
  });
  const z = new JSZip(), ct = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
  z.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${ct}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${ct}.styles+xml"/><Override PartName="/word/settings.xml" ContentType="${ct}.settings+xml"/><Override PartName="/word/header1.xml" ContentType="${ct}.header+xml"/><Override PartName="/word/header2.xml" ContentType="${ct}.header+xml"/><Override PartName="/word/footer1.xml" ContentType="${ct}.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`);
  z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>');
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  z.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}styles" Target="styles.xml"/><Relationship Id="rId2" Type="${R}settings" Target="settings.xml"/><Relationship Id="rIdHn" Type="${R}header" Target="header1.xml"/><Relationship Id="rIdHe" Type="${R}header" Target="header2.xml"/><Relationship Id="rIdFe" Type="${R}footer" Target="footer1.xml"/></Relationships>`);
  z.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${bodyXml}</w:body></w:document>`);
  z.file('word/styles.xml', fs.readFileSync(path.join(DIR, 'styles.xml')));
  z.file('word/settings.xml', fs.readFileSync(path.join(DIR, 'settings.xml')));
  z.file('word/header1.xml', HDR(PAGE_NO, 'hdr')); z.file('word/header2.xml', HDR('<w:p/>', 'hdr')); z.file('word/footer1.xml', HDR('<w:p/>', 'ftr'));
  // no author, dates or other document properties (firm rule: files carry no metadata)
  z.file('docProps/core.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"></cp:coreProperties>');
  z.file('docProps/app.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"></Properties>');
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', date: new Date(Date.UTC(1980, 0, 1)) });
}

// returns [{ key, name, buf }] - the five papers and the combined set (last)
async function buildSet(text, opts = {}) {
  const m = typeof text === 'string' ? parseSheet(text) : text;
  if (opts.annexures && opts.annexures.length) m.annexures = opts.annexures.map((a) => ({ n: Number(a.n), title: String(a.title || '') })).sort((a, b) => a.n - b.n);
  const secs = PARTS.map((p) => ({ part: p, xml: p.key === 'index' ? p.build(m, opts.pages || {}) : p.build(m) }));
  const out = [];
  for (const s of secs) out.push({ key: s.part.key, name: s.part.name + '.docx', buf: await pack([s]) });
  out.push({ key: 'combined', name: 'Writ Petition - complete set.docx', buf: await pack(secs) });
  return out;
}

// the petition (Writ-Body) in the portal's markup, for the PDF and for page counting
function bodyMarkup(text) {
  const m = typeof text === 'string' ? parseSheet(text) : text, we = m.party === 'Petitioners' ? 'petitioners' : 'petitioner', o = [];
  o.push('@L DISTRICT: ' + m.district.toUpperCase(), '@C IN THE HIGH COURT AT CALCUTTA', '@C ' + m.jurisdiction, '@C ' + m.side, `@C W.P.A. No. ${m.caseNo} of ${m.year}`);
  m.matters.forEach((t, i) => { if (i) o.push('@C And'); o.push('@L In the matter of:', '@RH ' + t); });
  o.push('@C And', '@L In the matter of:'); m.petitioners.forEach((t, i) => o.push('@RH ' + (m.petitioners.length > 1 ? `${i + 1}) ` : '') + t)); o.push('@R ............ ' + m.party, '@RHC ~ Versus ~');
  m.respondents.forEach((t, i) => o.push(`@RH ${i + 1}) ${t}`)); o.push('@R ............ Respondents', '@L To', '@L ' + m.cj, `@L The humble petition of the ${we} above named;`, '@L Most Respectfully Sheweth :', '');
  let n = 0; m.facts.forEach((t) => o.push(`${++n}. ${t}`, '')); if (m.aggrieved) o.push('@I ' + m.aggrieved, ''); o.push('@C GROUNDS', '');
  m.grounds.forEach((t, i) => o.push(`${roman(i + 1)}. ${/^for that/i.test(t) ? t : 'FOR THAT ' + t}`, '')); m.other.forEach((t) => o.push(`${++n}. ${t}`, ''));
  o.push('@I ' + (m.prayerIntro || `In the premises, your ${we} pray that Your Lordships would graciously be pleased to issue:-`), ''); m.prayers.forEach((t, i) => o.push(`@I (${letter(i)})  ${t}`, ''));
  o.push(`And your ${we} as in duty bound shall ever pray.`, '', '@PB', '@C AFFIDAVIT', ''); if (m.deponent) o.push(m.deponent, ''); m.affidavit.forEach((t, i) => o.push(`@I ${i + 1}.  ${t}`, ''));
  o.push('@L Prepared in my office                    Deponent', '@L Advocate                    The deponent is known to me', '@L Clerk to', '@L Advocate', `@L Solemnly affirmed before me on this ____ day of ________, ${m.year}.`, '@L Commissioner');
  return o.join('\n');
}
// PDF page set-up of the sample Writ-Body
const BODY_FMT = { label: 'Writ (firm sample)', font: 'Bookman Old Style', size: 12, spacing: 2, tightSpacing: 1.15, paraGap: 0, m: { top: 2, bottom: 1, left: 1.5, right: 1 }, annex: 'P', page: 'A4', topnum: true };

const SHEET_FMT = `OUTPUT FORMAT FOR THE WRIT: a "writ sheet". The portal lays it out exactly like the firm's sample writ (cover, index, list of dates, synopsis, points of law, cause title with the parties in the right half, petition, grounds, prayers, affidavit, back sheet, service letter, vakalatnama), so write ONLY the content under these headings, in this order, each heading on its own line starting "## ". Inside a section put each item (paragraph, party, ground, prayer) as its own paragraph separated by a blank line. Do not number anything and do not add "1)", "I.", "(a)": the portal numbers facts, grounds, prayers, parties and affidavit paragraphs itself. Do not use any @ markup.
## DETAILS  (one "Key: value" per line) District: / Police Station: / Year: / Case No: ________ / Jurisdiction: CONSTITUTIONAL WRIT JURISDICTION / Side: APPELLATE SIDE / Subject: Group ____ of the Classification List (<subject in a few words>) / Petitioners short: <first petitioner> & Ors. (or just the name if one) / Respondents short: The State of West Bengal & Ors. / Party: Petitioners (or Petitioner if only one) / Chief Justice: The Hon’ble <name if known, else ____>, Chief Justice and His Companion Justices of the said Hon’ble Court.
## ADVOCATE  (one line each: name, "Advocate", "High Court, Calcutta.", address lines, "Ph: ...", "Email: ...")
## IN THE MATTER OF  (first item exactly "An application under Article 226 of the Constitution of India;", second the writs sought "Writ of and/or in the nature of Mandamus, Certiorari, Prohibition and appropriate writs, orders and/or directions issued thereunder;", third the impugned action/order described in one sentence)
## PETITIONERS  (one item each: "Name, son/daughter/wife of ...; a resident of ..., P.S. ..., Dist. ..., PIN ...;")
## RESPONDENTS  (one item each: designation and full address, ending ";" and the last "." )
## LIST OF DATES  (one row per line: "date | event", chronological; the last row "_ _ _ _ | ... Hence this writ petition.")
## SYNOPSIS  (2 to 4 paragraphs)
## POINTS OF LAW  (each item a question starting "Whether ...")
## FACTS  (each paragraph starts "That your petitioners state that ..."; annexure sentences "A copy of the said ___ dated ___ is enclosed herewith and marked as ANNEXURE P-1.")
## AGGRIEVED  (one line: "Being aggrieved by and dissatisfied with the aforesaid ..., your petitioners beg to move before Your Lordships on the following amongst other:-")
## GROUNDS  (each starts "FOR THAT ..." and ends ";", the last ".")
## OTHER PARAGRAPHS  (the standard paragraphs, in this order: jurisdiction "That your petitioners state that this Hon’ble Court has the jurisdiction to try and entertain this writ petition, as the cause of action ... lie within the appellate jurisdiction of this Hon’ble Court."; "That your petitioners have not moved earlier before this Hon’ble Court or any other forum on the self-same cause of action."; "That there is no other alternative efficacious legal remedy except this writ jurisdiction ..."; "That unless the orders as prayed for herein are passed, your petitioners will suffer irreparable loss, injury and prejudice."; any undertaking; "That this application is made bona fide and for the ends of justice.")
## PRAYER INTRO  ("In the premises, your petitioners pray that Your Lordships would graciously be pleased to issue:-")
## PRAYERS  (each relief one item, ending ";"; then "Rule NISI in terms of prayers (a) to (_) above;", "Ad-interim order in terms of the prayers above, namely ...;", "Costs and incidental charges;", "Such further order or orders, direction or directions as Your Lordships may deem fit and proper.")
## DEPONENT  ("I, <name>, son of <father>, aged about _ _ _ _ years, by faith _ _ _ _, by occupation _ _ _ _, residing at <address>, do hereby solemnly affirm and say as follows :")
## AFFIDAVIT  (items: "That I am the petitioner no. 1 and am authorised by the other petitioners to affirm this affidavit on their behalf. I am well acquainted with the facts and circumstances of the above case and I am competent to affirm the instant affidavit."; "That the statements made in paragraphs nos. 1 to __ of the foregoing petition are true to my knowledge and derived from the records and documents, and the rest are my respectful submissions before this Hon’ble Court."; "That the annexures are true copies of their respective originals.")
## LETTER ADDRESSEES  (each respondent with a short postal address; the Government Pleader is added by the portal as No. 1)
## LETTER  (one paragraph: "Enclosed please find herewith a copy of the writ application along with all annexures under Article 226 of the Constitution of India, filed before the Hon’ble High Court, Calcutta, which will be moved before the Hon’ble Justice ______________________________, on _______________, or on any other subsequent date when the business of the Hon’ble Court will permit." and add one sentence on urgency if any)
## VAKALATNAMA EXECUTANTS  (one line per petitioner: "Name, son/wife of ...")
## ANNEXURES  (one line each in order: "P-1 | <description for the index>")
Blanks are written "_ _ _ _"; never "[●]". Keep the singular "petitioner" wording if there is only one petitioner.`;

module.exports = { isSheet, parseSheet, buildSet, bodyMarkup, BODY_FMT, SHEET_FMT, SECTIONS };
