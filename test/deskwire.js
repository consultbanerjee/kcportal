// Fetch Desk -> Books wiring (owner 11.12.2026): SEZ overlay (amendment notifications with rule footnotes, Instruction 113
// replacing the poor copy, CBIC circulars, DESH Bill marked not in force), Acts / Bills handed to the engine as files,
// thin texts to the conversion queue, engine results marking items done and dropping the server copy. No network.
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kct-'));
process.env.DESK_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'desk-'));
const fs = require('fs'), path = require('path');
const assert = require('assert'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const L = require('../lib'); const { db } = L;
const FD = require('../lib/fetchdesk');
const DW = require('../lib/deskwire');
const DIR = process.env.DESK_DIR;
const LONG = (s) => (s + ' ').repeat(300);

const take = (kind, ref, title, meta) => { FD.add(kind, ref, title, meta || {}, 10); const it = FD.lease(kind); ok(it && it.ref === ref, 'leased ' + ref); return it; };

// ---- SEZ: amendment notification -> Notifications tab + footnote on the rules it amends
let it = take('sez', 'sez-rules-amendments-2009-2026', 'SEZ Rules, 2006: every amendment notification after May 2009 (text)');
FD.putText(it.id, 'gsr-100', 'G.S.R. 100(E)', 'MINISTRY OF COMMERCE AND INDUSTRY\nNOTIFICATION\nNew Delhi, the 5th March, 2010\nG.S.R. 100(E).—In exercise of the powers conferred by section 55 of the Special Economic Zones Act, 2005, the Central Government hereby makes the following rules, namely:—\n\n1. (1) These rules may be called the Special Economic Zones (Amendment) Rules, 2010.\n\n2. In the Special Economic Zones Rules, 2006, in rule 5, in sub-rule (2), for the words "one hundred" the words "fifty" shall be substituted.\n\n3. After rule 11A, the following rule shall be inserted. ' + LONG('text'), '');
let r = DW.onDone(FD.byLease(it.id, it.lease));
ok(r.wired === 'lawset:sez' && r.parts === 1, 'SEZ item wired into the law set');
const base = { id: 'sez', notifications: [{ id: 'n1', number: 'G.S.R. 1(E)', date: '2006-02-10' }], circulars: [{ id: 'c1', number: 'Instruction No. 113', subject: 'poor copy', text: ['garbled'], text_quality: 'poor' }], docs: [],
  rules: { rules: [{ no: '5', heading: 'Requirements', notes: [] }, { no: '11A', heading: 'x', notes: [] }, { no: '9', heading: 'y', notes: [] }] } };
let m = DW.merged(base);
const added = m.notifications.find((x) => /100\(E\)/.test(x.number));
ok(added && added.date === '2010-03-05' && /Amendment\) Rules, 2010/.test(added.subject), 'amendment listed with number, date and title');
ok(m.rules.rules.find((x) => x.no === '5').notes.some((t) => /G\.S\.R\. 100\(E\) dated 05\.03\.2010/.test(t)), 'footnote on rule 5');
ok(m.rules.rules.find((x) => x.no === '11A').notes.length === 1 && m.rules.rules.find((x) => x.no === '9').notes.length === 0, 'footnote only on the rules it amends');
ok(base.rules.rules[0].notes.length === 0 && base.notifications.length === 1, 'the stored law set itself is not changed');
ok(DW.merged(base) === m, 'merged copy cached until the overlay changes');

// ---- Instruction 113 replaces the poor copy; GST circulars added; DESH Bill marked not in force
it = take('sez', 'sez-instruction-113', 'SEZ Instruction No. 113 (Department of Commerce)');
FD.putText(it.id, 'main', 'Instruction No. 113', 'Instruction No. 113\nDated the 12th January, 2024\n' + LONG('Clear text of the instruction.'), '');
DW.onDone(FD.byLease(it.id, it.lease));
it = take('sez', 'sez-gst-circulars', 'CBIC GST circulars on SEZ');
FD.putText(it.id, 'c1', 'Clarification on LUT for SEZ', 'Circular No. 48/22/2018-GST\nDated the 14th June, 2018\n' + LONG('zero rated supply to SEZ under LUT'), '');
DW.onDone(FD.byLease(it.id, it.lease));
it = take('sez', 'sez-desh-bill', 'Development of Enterprise and Service Hubs (DESH) Bill: draft (mark as a Bill, not in force)');
FD.putText(it.id, 'main', '', LONG('Draft Bill text clause.'), '');
DW.onDone(FD.byLease(it.id, it.lease));
m = DW.merged(base);
const i113 = m.circulars.filter((c) => c.number === 'Instruction No. 113');
ok(i113.length === 1 && i113[0].id === 'c1' && /Clear text/.test(i113[0].text.join(' ')) && i113[0].text_quality === 'ok', 'Instruction 113: clean text replaces the poor copy, same entry');
ok(m.circulars.some((c) => /Circular No\. 48\/22\/2018-GST/.test(c.number) && c.kind === 'CBIC — GST' && c.date === '2018-06-14'), 'GST circular added with number and date');
const desh = m.docs.find((d) => /DESH/.test(d.title));
ok(desh && desh.status === 'Bill — not in force' && /not in force/.test(desh.kind) && !/mark as/i.test(desh.title), 'DESH Bill shown as a Bill, not in force');

// ---- Bill and Act: handed to the engine as a file, item waits for the engine
it = take('bill', 'bill-42', 'The Test Bill, 2026', { bill_id: 42 });
FD.putText(it.id, 'main', 'as introduced', LONG('1. Short title. This Act may be called the Test Act, 2026.'), '');
r = DW.onDone(FD.byLease(it.id, it.lease));
const file = path.join(DIR, 'texts', it.id + '.json');
ok(r.wired === 'engine' && fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).meta.bill_id === 42, 'Bill text written for the engine');
ok(db.prepare('SELECT status FROM desk_items WHERE id=?').get(it.id).status === 'wiring', 'item waits for the engine');
const billItem = it.id;

// ---- a scanned PDF (thin text) goes to the conversion queue
it = take('act', 'act-x', 'Some Act, 1950');
FD.putText(it.id, 'main', '', 'Some Act 1950 page 1', '');
r = DW.onDone(FD.byLease(it.id, it.lease));
ok(r.convert && db.prepare('SELECT status FROM desk_items WHERE id=?').get(it.id).status === 'convert', 'thin text: item marked for conversion');
ok(DW.convertList().some((x) => x.item_id === it.id) && /scanned/.test(DW.convertList()[0].reason), 'listed for conversion with the reason');
ok(fs.readFileSync(path.join(DIR, 'convert.jsonl'), 'utf8').includes('"item":' + it.id), 'conversion request written for the engine queue');
ok(!fs.existsSync(path.join(DIR, 'texts', it.id + '.json')), 'nothing sent to the engine for a scan');

// ---- engine results: done + server copy removed; failure kept with the reason
fs.writeFileSync(path.join(DIR, 'texts-done.jsonl'), JSON.stringify({ item: billItem, ok: true, drive: true, target: 'bill:42', note: 'Bill text stored: 1 clauses' }) + '\n');
ok(DW.applyTextResults() === 1, 'engine result applied');
ok(db.prepare('SELECT status FROM desk_items WHERE id=?').get(billItem).status === 'done', 'item done');
ok(db.prepare('SELECT count(*) n FROM desk_texts WHERE item_id=?').get(billItem).n === 0, 'server copy of the text removed (master copy on Drive and in the engine)');
ok(DW.applyTextResults() === 0, 'a result is applied only once');

console.log('deskwire: ' + n + ' checks passed');
