// Fetch Desk (owner 11.12.2026): lease and token, seeds, judgment page split (court text vs editorial), court codes,
// PDF text extraction with the file deleted, cause-list upload path, and the engine hand-back. No network.
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kct-'));
process.env.DESK_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'desk-'));
const fs = require('fs'), path = require('path');
const assert = require('assert'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const L = require('../lib'); const { db } = L;
const FD = require('../lib/fetchdesk');

const PAGE = `AI Chat
Party Name Search
Back to ResultsCited in 494Referred in 34Sections
ISSUE FOR CONSIDERATION
LAW POINTS
HEADNOTES
1950 Legal Eagle (SC) 20
IN THE SUPREME COURT OF INDIA
Equivalent Citations : 1950 AIR(SC) 124: 1950 CrLJ 1514: 1950 SCR 594: 1950 Legal Eagle (SC) 20
[Before : M.C.Mahajan, S.R.Dass, B.K.Mukherjee, M.Patanjali Sastri, M.Fazal Ali Syed, H.J.Kania]
Romesh Thappar
vs.
State of Madras
Case No. : 16 of 1950
Date of Decision : 26 May 1950
ISSUE FOR CONSIDERATION
Whether the order violates Article 19(1)(a).
LAW POINTS
1) Freedom of speech includes freedom of circulation.
HEADNOTE/S
Constitution of India — Article 19(1)(a) — held invalid.
Show Background Facts & Parties' Contentions
Advocates
Acts Referred
Cases Cited
Raman C.R.Pattabhi, Mehta P.A.
JUDGMENT ORDER :
Fazl Ali J. [Dissenting judgment ] –
For the reasons given by me in Brij Bhushan v. The State of Delhi I dissent.
* Namely, the Madras Maintenance of Public Order Act, 1949 - Ed.
${'2. It appears to me that in the ultimate analysis the real question to be decided is the validity of the law. '.repeat(30)}
14. The application is therefore allowed.
Order accordingly.
AI
© 2026 Capital Law Infotech
Privacy`;

(async () => {
  // page split
  const f = FD.parsePage(PAGE);
  ok(!f.error, 'page parsed');
  ok(f.date === '1950-05-26' && f.case_no === '16 of 1950', 'date and case number');
  ok(/Kania/.test(f.bench) && f.parties === 'Romesh Thappar v. State of Madras', 'bench and parties');
  ok(f.citations.includes('1950 AIR(SC) 124') && !f.citations.some((c) => /eagle/i.test(c)), 'citations kept, publisher citation dropped');
  ok(/Fazl Ali J/.test(f.text) && /Order accordingly\.$/.test(f.text), 'court text from the start line to the end');
  ok(!/Capital Law|Legal Eagle|- Ed\.|Article 19\(1\)\(a\)\.\nLAW/.test(f.text) && !/HEADNOTE/.test(f.text), 'no editorial, footer or publisher lines in the court text');
  ok(/Freedom of speech includes/.test(f.ref_note) && !/Advocates|Show Background/.test(f.ref_note), 'their editorial part kept apart (private reading only)');
  ok(FD.parsePage('just some text').error, 'unknown layout refused');
  // court codes
  const courts = [{ code: 'CALHC', name: 'High Court at Calcutta' }, { code: 'BOMHC', name: 'Bombay High Court' }];
  ok(FD.courtCode('IN THE SUPREME COURT OF INDIA', courts) === 'SC' && FD.courtCode('IN THE HIGH COURT OF CALCUTTA', courts) === 'CALHC' && FD.courtCode('BOMBAY HIGH COURT', courts) === 'BOMHC', 'court codes');
  ok(FD.isoDate('26 May 1950') === '1950-05-26' && FD.isoDate('05.09.1960') === '1960-09-05', 'dates');
  // seeds, lease, token
  fs.writeFileSync(path.join(process.env.DESK_DIR, 'seed-landmark.jsonl'), [JSON.stringify({ ref: 'romesh-1950', title: 'Romesh Thappar v. State of Madras', meta: { year: 1950, subject: 'Constitution' }, priority: 15 }), JSON.stringify({ ref: 'gopalan-1950', title: 'A.K. Gopalan v. State of Madras', meta: { year: 1950 } }), 'bad line'].join('\n'));
  ok(FD.importSeeds() === 2 && fs.existsSync(path.join(process.env.DESK_DIR, 'seed-landmark.jsonl.done')), 'seeds imported once, file renamed');
  ok(FD.importSeeds() === 0, 'nothing imported twice');
  const a = FD.lease('landmark'); ok(a && a.ref === 'romesh-1950' && a.lease.length === 32, 'highest priority leased first with a token');
  ok(!FD.byLease(a.id, 'x'.repeat(32)) && !FD.byLease(a.id, ''), 'wrong token refused');
  ok(FD.byLease(a.id, a.lease).id === a.id, 'right token accepted');
  const b = FD.lease('landmark'); ok(b && b.ref === 'gopalan-1950', 'a leased item is not given out twice');
  ok(FD.lease('landmark') === null, 'queue empty');
  db.prepare("UPDATE desk_items SET leased_at=datetime('now','-31 minutes') WHERE id=?").run(b.id);
  ok(!FD.byLease(b.id, b.lease), 'expired lease refused');
  ok(FD.lease('landmark').id === b.id, 'expired lease goes back to the queue');
  // hand-back from the engine: headnote queued, private note stored, item done
  FD.finish(a.id, 'stored', 'sent', { ref_note: 'their headnote text' });
  fs.writeFileSync(path.join(process.env.DESK_DIR, 'resolved.jsonl'), JSON.stringify({ item: a.id, folder: 'SC', doc_id: 777 }) + '\n');
  ok(FD.applyResolved() === 1, 'resolved line applied');
  const HN = require('../lib/headnote');
  ok(db.prepare("SELECT priority FROM judgment_queue WHERE folder='SC' AND doc_id='777'").get().priority === 10, 'headnote queued at priority 10');
  ok(HN.refGet('SC', 777) === 'their headnote text', 'their note kept privately for the editor');
  ok(db.prepare('SELECT status FROM desk_items WHERE id=?').get(a.id).status === 'done' && !/their headnote/.test(db.prepare('SELECT result FROM desk_items WHERE id=?').get(a.id).result), 'item done; note not kept on the item');
  ok(FD.applyResolved() === 0, 'resolved lines applied once');
  // text store
  const c = FD.add('act', 'act-dpdp', 'DPDP Act') && db.prepare("SELECT id FROM desk_items WHERE ref='act-dpdp'").get().id;
  ok(FD.putText(c, 'main', 'DPDP', 'Line one   \r\nLine two\n\n\n\n\nEnd') === 'Line one\nLine two\n\n\nEnd'.length, 'text stored clean');
  const cnt = FD.counts(); ok(cnt.landmark.done === 1 && cnt.act.queued === 1, 'counts');
  // the route's PDF step: text kept, file deleted
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const d = await PDFDocument.create(), font = await d.embedFont(StandardFonts.Courier); d.addPage([600, 842]).drawText('Section 1. Short title. This Act may be called the Test Act.', { x: 30, y: 800, size: 10, font });
  const pdf = Buffer.from(await d.save());
  const tmpBefore = fs.readdirSync(require('os').tmpdir()).filter((x) => /^desk-/.test(x) && /\.pdf$/.test(x)).length;
  const express = require('express'); const app = express(); app.use('/api/fetchdesk/up', express.raw({ type: () => true, limit: '40mb' })); app.use(express.json()); app.use((req, _r, nx) => { req.user = null; nx(); });
  require('../routes/fetchdesk')(app);
  const srv = app.listen(0); const port = srv.address().port; const it = FD.lease('act');
  const r1 = await fetch(`http://127.0.0.1:${port}/api/fetchdesk/up/${it.id}?lease=${it.lease}&step=pdf&part=act`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: pdf }); const j1 = await r1.json();
  ok(r1.status === 200 && j1.chars > 20 && r1.headers.get('access-control-allow-origin') === '*', 'PDF read through CORS upload: ' + JSON.stringify(j1));
  ok(/Test Act/.test(db.prepare('SELECT text FROM desk_texts WHERE item_id=? AND part=?').get(it.id, 'act').text), 'PDF text stored');
  ok(fs.readdirSync(require('os').tmpdir()).filter((x) => /^desk-/.test(x) && /\.pdf$/.test(x)).length === tmpBefore, 'PDF file deleted');
  const r2 = await fetch(`http://127.0.0.1:${port}/api/fetchdesk/up/${it.id}?lease=wrong&step=done`, { method: 'POST', body: '{}' }); ok(r2.status === 403, 'upload without the lease token refused');
  const r3 = await fetch(`http://127.0.0.1:${port}/api/fetchdesk/up/${it.id}?lease=${it.lease}&step=done`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ summary: 'Act text' }) });
  const j3 = await r3.json(); ok(j3.parts === 2 && ['wiring', 'convert'].includes(db.prepare('SELECT status FROM desk_items WHERE id=?').get(it.id).status) && (j3.wired || j3.convert), 'done step closes the item and hands the text on (engine, or conversion for a thin text)');
  const r4 = await fetch(`http://127.0.0.1:${port}/api/fetchdesk/up/${it.id}?lease=${it.lease}&step=done`, { method: 'POST', body: '{}' }); ok(r4.status === 403, 'finished item takes no more uploads');
  const r5 = await fetch(`http://127.0.0.1:${port}/api/fetchdesk/up/1`, { method: 'OPTIONS' }); ok(r5.status === 204 && /POST/.test(r5.headers.get('access-control-allow-methods')), 'CORS preflight');
  srv.close();
  console.log(`fetchdesk: ${n} checks passed`);
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
