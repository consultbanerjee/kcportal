'use strict';
// Vakpati writ set: the writ sheet is laid out exactly like the firm's sample writ (assets/writ/sample-sheet.txt).
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kcw-')); process.env.PUBLIC_URL = 'https://portal.kclegal.us';
const JSZip = require('jszip');
const W = require('../writdoc');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const SAMPLE = fs.readFileSync(path.join(__dirname, '..', 'assets', 'writ', 'sample-sheet.txt'), 'utf8');
const docXml = async (buf) => (await JSZip.loadAsync(buf)).file('word/document.xml').async('string');
const text = (x) => [...x.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>|<w:tab\/>/g)].map((m) => (m[1] == null ? '\t' : m[1])).join('');

(async () => {
  // ---- engine alone ----
  ok(W.isSheet(SAMPLE) && !W.isSheet('@CB WRIT PETITION\n1. That ...'), 'writ sheet recognised, old markup not');
  const m = W.parseSheet(SAMPLE);
  ok(m.petitioners.length === 36 && m.respondents.length === 11 && m.facts.length === 16 && m.grounds.length === 15 && m.prayers.length === 11 && m.annexures.length === 7, 'sample sheet parsed: ' + [m.petitioners.length, m.respondents.length, m.facts.length, m.grounds.length, m.prayers.length, m.annexures.length]);
  const set = await W.buildSet(SAMPLE, { pages: { body: 22, annex: { 1: '23–25' } } });
  ok(set.map((f) => f.name).join(',') === '1_Writ-Index.docx,2_Writ-Body.docx,3_BackSheet.docx,4_Letter.docx,5_Vakalatnama.docx,Writ Petition - complete set.docx', 'five papers + combined set');
  const body = await docXml(set[1].buf), all = await docXml(set[5].buf), idx = await docXml(set[0].buf);
  ok(/36\) Samsunahar Bibi/.test(text(body)) && /XV\. FOR THAT/.test(text(body)) && /\(k\)\tSuch further order/.test(text(body)) && /22\. That this application is made bona fide/.test(text(body)), 'petitioners, grounds, prayers and paragraphs numbered by the portal');
  ok(body.includes('<w:ind w:left="3960"/><w:jc w:val="left"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Bookman Old Style"') && /<w:ind w:left="3960"\/><w:jc w:val="center"\/><\/w:pPr><w:r>.*?~ Versus ~/.test(body), 'parties in the right half; Versus centred in that half');
  ok(/<w:jc w:val="right"\/><\/w:pPr><w:r>.*?\.\.\.\.\.\.\.\.\.\.\.\. Petitioners/.test(body) && /<w:jc w:val="right"\/><\/w:pPr><w:r>.*?\.\.\.\.\.\.\.\.\.\.\.\. Respondents/.test(idx), 'Petitioners / Respondents tails at the extreme right');
  const z = await JSZip.loadAsync(set[1].buf), hdr = await z.file('word/header1.xml').async('string');
  ok(/PAGE/.test(hdr) && !/Page /.test(hdr) && body.includes('r:id="rIdHn"') && body.includes('w:start="1"'), 'Writ-Body: page number alone at the top, from 1');
  ok((all.match(/<w:sectPr>/g) || []).length === 5 && (all.match(/rIdHn/g) || []).length === 1, 'combined set: five sections, only the body numbered');
  ok(!/\[●\]/.test(all) && /_ _ _ _/.test(all), 'blanks written as "_ _ _ _"');
  ok(/1–22/.test(text(idx)) && /23–25/.test(text(idx)) && /ANNEXURE P-7/.test(text(idx)), 'index carries the page ranges and annexure marks');
  const core = await (await JSZip.loadAsync(set[5].buf)).file('docProps/core.xml').async('string');
  ok(!/creator|lastModifiedBy|created|modified/.test(core), 'no metadata');
  const vak = text(await docXml(set[4].buf));
  ok(/appoint Krishnika Chatterjee, Advocate, High Court, Calcutta, Delta House, 10th Floor, 4, Govt\. Place, Kolkata 700001, or any one/.test(vak) && /Petitioner Nos\. 1 to 36/.test(vak), 'vakalatnama: advocate and schedule');
  const let_ = text(await docXml(set[3].buf));
  ok((let_.match(/Government Pleader/g) || []).length === 1 && /12\. The Officer-in-Charge/.test(let_), 'letter: Government Pleader once, respondents numbered');
  // one petitioner: singular wording, no numbering
  const one = SAMPLE.replace(/## PETITIONERS[\s\S]*?## RESPONDENTS/, '## PETITIONERS\nSita Devi, wife of Ram Lal; a resident of Kolkata;\n\n## RESPONDENTS').replace('Party: Petitioners', 'Party: Petitioner');
  const b1 = text(await docXml((await W.buildSet(one))[1].buf));
  ok(/Sita Devi, wife of Ram Lal/.test(b1) && !/1\) Sita/.test(b1) && /petition of the petitioner above named/.test(b1) && /your petitioner as in duty bound/.test(b1), 'single petitioner wording');

  // ---- through Vakpati drafting ----
  const app = require('../server'); const { db } = require('../db'); const AI = require('../aicore');
  const { PDFDocument } = require('pdf-lib');
  const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
  const client = () => { let cookie = ''; return async (method, url, body, raw) => { const h = { 'X-Requested-With': 'kcportal', cookie }; let b = body; if (body && !(body instanceof FormData)) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
    const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; if (raw) return { s: r.status, buf: Buffer.from(await r.arrayBuffer()), h: r.headers }; let j = null; try { j = await r.json(); } catch (e) {} return { s: r.status, j }; }; };
  const admin = client(), tok = db.prepare("SELECT invite_token t FROM users WHERE role='admin' AND email='kclegal.in@gmail.com'").get().t;
  await admin('POST', '/api/invite/' + tok, { password: 'StrongPass123' }); await admin('POST', '/api/login', { email: 'kclegal.in@gmail.com', password: 'StrongPass123' });
  const t = db.prepare("SELECT id FROM tenants WHERE kind='firm'").get().id;
  AI.setS(t, 'ai_drafting', '1'); AI.setSecret(t, 'ai_key', 'k');
  let sys = '';
  AI.setTransport(async (bodyReq) => {
    sys = bodyReq.system; const ids = [...JSON.stringify(bodyReq.messages).matchAll(/DOCUMENT ID (\d+)/g)].map((x) => +x[1]);
    return { content: [{ type: 'text', text: SAMPLE + '\n=====ANNEXURES=====\n' + JSON.stringify(ids.map((d, i) => ({ n: i + 1, doc_id: d, title: 'Document ' + (i + 1), date: '2026-01-0' + (i + 1) }))) + '\n=====NOTES FOR ADVOCATE=====\n- fill the blanks' }], usage: { input_tokens: 10, output_tokens: 10 } };
  });
  const pdfOf = async (n) => { const d = await PDFDocument.create(); for (let i = 0; i < n; i++) d.addPage([595, 842]); return Buffer.from(await d.save()); };
  const cid = (await admin('POST', '/api/clients', { name: 'Anup Kr. Mondal', phone: '9830012345' })).j.id;
  const h = app.locals.fsHelpers; h.seed(t, cid, null); const folder = h.ensurePath(t, cid, ['Uploaded'], null, false);
  const f1 = await h.putFile(t, { clientId: cid, parent: folder, name: 'Deed.pdf', buffer: await pdfOf(3), mime: 'application/pdf' });
  const f2 = await h.putFile(t, { clientId: cid, parent: folder, name: 'Notice.pdf', buffer: await pdfOf(2), mime: 'application/pdf' });
  const fd = new FormData(); fd.append('kind', 'writ_petition'); fd.append('client_id', cid); fd.append('doc_ids', [f1.id, f2.id].join(',')); fd.append('instruction', 'Draft the writ');
  const x = await admin('POST', '/api/ai/draft', fd); let d;
  for (let i = 0; i < 150; i++) { d = await admin('GET', '/api/ai/drafts/' + x.j.id); if (d.j.status !== 'working' && d.j.built.length) break; await new Promise((z) => setTimeout(z, 100)); }
  ok(/## PETITIONERS/.test(sys) && /writ sheet/.test(sys) && /Do not number anything/.test(sys), 'Vakpati asked for the writ sheet');
  const names = d.j.built.map((f) => f.name);
  ok(d.j.status === 'ready' && names.length === 9 && names.includes('1_Writ-Index.docx') && names.includes('5_Vakalatnama.docx') && names.some((n) => /complete set\.docx$/.test(n)) && names.some((n) => /Petition\.pdf$/.test(n)) && names.filter((n) => /^Annexure P-/.test(n)).length === 2, 'whole set built at one go: ' + names.join(' | '));
  const main = d.j.built.find((f) => f.kind === 'main'), a1 = d.j.built.find((f) => /^Annexure P-1/.test(f.name));
  ok(main.pages > 10 && a1.pages === 3, 'petition PDF and stamped annexures: ' + main.pages + ' / ' + a1.pages);
  const ix = await admin('GET', `/api/ai/drafts/${d.j.id}/files/${d.j.built.find((f) => f.name === '1_Writ-Index.docx').n}`, null, true);
  const ixt = text(await docXml(ix.buf));
  ok(ixt.includes('1–' + main.pages) && ixt.includes(`${main.pages + 1}–${main.pages + 3}`) && ixt.includes('Document 2'), 'index pages follow the petition and annexures');
  let r = await admin('GET', `/api/ai/drafts/${d.j.id}/download/docx`, null, true); ok(r.s === 200 && r.buf.subarray(0, 2).toString() === 'PK', 'download: complete set as Word');
  r = await admin('GET', `/api/ai/drafts/${d.j.id}/download/pdf`, null, true); ok(r.s === 200 && r.buf.subarray(0, 4).toString() === '%PDF', 'download: petition as PDF');
  srv.close();
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
