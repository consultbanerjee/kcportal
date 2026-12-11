// Free nightly cause lists (owner's design 11.12.2026): watchlist only, exact keys, page by page, connected matters, changed / dropped,
// digest, "not listed" vs "could not verify", conditional fetch, PDFs never kept. Fixture PDFs are made here; no network.
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kct-'));
process.env.CL_GAP_MS = '0';
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const { PDFDocument, StandardFonts } = require('pdf-lib');
const L = require('../lib'); const { db } = L;
const AI = require('../aicore');
const C = require('../routes/causelist');
try { require('../routes/alerts'); } catch (e) { /* the alerts table comes with it */ }

async function pdf(pages) {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Courier);
  for (const lines of pages) { const p = d.addPage([600, 842]); lines.forEach((l, i) => p.drawText(l, { x: 30, y: 800 - i * 16, size: 10, font: f })); }
  return Buffer.from(await d.save());
}
const istDay = (o) => new Date(Date.now() + 5.5 * 3600e3 + o * 86400e3).toISOString().slice(0, 10);

(async () => {
  // keys
  ok(JSON.stringify(C.caseKeys('W.P.A. 99 of 2024')) === JSON.stringify([{ type: 'WPA', no: '99', year: '2024' }]), 'W.P.A. alias');
  ok(C.caseKeys('C.R.R. No. 045 of 23')[0].no === '45' && C.caseKeys('C.R.R. No. 045 of 23')[0].year === '2023', 'leading zeros dropped, two-digit year expanded');
  ok(C.caseKeys('SLP (C) No. 5/2025')[0].type === 'SLPC' && C.caseKeys('Civil Appeal No. 77 of 2019')[0].type === 'CA', 'SC aliases');
  ok(C.benchOfMatter({ key: 'calcutta-hc' }, { forum: 'Calcutta High Court' }, 'CS') === 'CHC-OS' && C.benchOfMatter({ key: 'calcutta-hc' }, { forum: 'Calcutta HC, Jalpaiguri' }, 'WPA') === 'CHC-JAL', 'benches');
  ok(C.parseDate('jonew/cl/2026-12-11/M_J_1.pdf') === '2026-12-11', 'ISO date in a link');

  // a firm with cases
  const t = db.prepare("INSERT INTO tenants(name,slug,kind,active) VALUES ('Test Firm','test-firm','firm',1)").run().lastInsertRowid;
  db.prepare("INSERT INTO users(tenant_id,name,email,role,active) VALUES (?,?,?,?,1)").run(t, 'Admin', 'a@example.test', 'admin');
  const cl = db.prepare("INSERT INTO clients(tenant_id,name) VALUES (?,'Client')").run(t).lastInsertRowid;
  const mk = (title, cn, forum) => db.prepare("INSERT INTO matters(tenant_id,client_id,file_no,title,case_no,forum,status) VALUES (?,?,?,?,?,?,'open')").run(t, cl, 'F/' + title, title, cn, forum).lastInsertRowid;
  const a = mk('Lead case', 'WPA 1234 of 2025', 'Calcutta High Court'), b = mk('Connected case', 'CAN 5 of 2025', 'Calcutta High Court'),
    c = mk('Expected case', 'WPA 7 of 2025', 'Calcutta High Court'), d = mk('Other side case', 'CS 12 of 2020', 'Calcutta High Court, Original Side'),
    e = mk('Look-alike', 'WPA 1234 of 2024', 'Calcutta High Court');
  const day = C.nextWorkingDay(istDay(0)); // the list date: next working day
  db.prepare("INSERT INTO hearings(tenant_id,matter_id,hearing_date,purpose,next_date,source) VALUES (?,?,?,?,?,'manual')").run(t, c, istDay(-5), 'x', day);
  const ddmmyyyy = day.split('-').reverse().join('.');
  const p1 = await pdf([[`DAILY CAUSE LIST DATED ${ddmmyyyy}`, 'COURT NO. 12', "HON'BLE JUSTICE A. B. C.", 'FOR ORDERS', '  5  WPA/1234/2025 RAM VS STATE OF WEST BENGAL', '     WITH CAN 5/25', '  6  WPA 1234 OF 2023 SOMEONE VS STATE'],
    ['COURT NO. 14', 'FOR HEARING', '  2  W.P.A. 99 of 2024 X VS Y']]);
  let pdfBuf = p1, gets = 0, cond = 0;
  const idx = `<html><a href="/Notice-Files/CL/101">Daily Cause List Dated ${ddmmyyyy} - Appellate Side</a> Uploaded
    <a href="/Notice-Files/CL/102">Daily Cause List Dated ${ddmmyyyy} - Original Side</a></html>`;
  global.fetch = async (u, o) => {
    gets++;
    const H = (h) => ({ get: (k) => h[k.toLowerCase()] || null });
    if (/Notices\/All/.test(u)) return { ok: true, status: 200, headers: H({}), arrayBuffer: async () => Buffer.from(idx) };
    if (/CL\/101/.test(u)) { if (o.headers['If-None-Match'] === '"v1"' && pdfBuf === p1) { cond++; return { ok: false, status: 304, headers: H({}) }; } return { ok: true, status: 200, headers: H({ etag: pdfBuf === p1 ? '"v1"' : '"v2"' }), arrayBuffer: async () => pdfBuf }; }
    if (/CL\/102/.test(u)) return { ok: true, status: 200, headers: H({}), arrayBuffer: async () => await pdf([['ORIGINAL SIDE', 'COURT NO. 3', '  1  C.S. No. 12 of 2020 A VS B']]) };
    return { ok: false, status: 404, headers: H({}) };
  };
  let s = await C.runOnce('manual');
  ok(!s.busy && s.read === 2, 'both sides read (each has a watched case)');
  const hit = (mid) => db.prepare('SELECT * FROM cause_hits WHERE matter_id=? AND list_date=?').get(mid, day);
  ok(hit(a) && hit(a).court_no === '12' && hit(a).item_no === '5' && !hit(a).connected && hit(a).stage === 'FOR ORDERS', 'lead case: room, item, stage');
  ok(hit(b) && hit(b).item_no === '5' && hit(b).connected === 1, 'connected matter takes the lead item');
  ok(hit(d) && hit(d).court_no === '3', 'Original Side case found in the Original Side list');
  ok(!hit(e) && !hit(c), 'exact key only (2023 / 2024 look-alikes ignored); unlisted case not hit');
  ok(db.prepare("SELECT COUNT(*) n FROM hearings WHERE matter_id=? AND source='causelist' AND hearing_date=?").get(a, day).n === 1, 'hearing recorded');
  const task = db.prepare('SELECT * FROM tasks WHERE tenant_id=? ORDER BY id DESC').get(t);
  ok(task && /Cause list for/.test(task.title) && /Lead case: listed/.test(task.details) && /Expected case: (not listed|could not verify)/.test(task.details) && /official cause list/.test(task.details), 'digest with listings, not-listed line and verify note');
  ok(!fs.existsSync(path.join(os.tmpdir(), 'vk-causelist')) || fs.readdirSync(path.join(os.tmpdir(), 'vk-causelist')).length === 0, 'no PDF kept');
  const row = db.prepare("SELECT * FROM cause_lists WHERE ext_id='101'").get();
  ok(row.hash && row.etag === '"v1"' && row.pages === 2 && row.status === 'done', 'source log: hash, ETag, pages, status');

  // second run: unchanged (304) -> nothing read, no new task
  const tasks0 = db.prepare('SELECT COUNT(*) n FROM tasks').get().n;
  s = await C.runOnce('slot 23:00'); ok(s.unchanged >= 1 && cond === 1, 'conditional request: 304 skips the list');
  ok(db.prepare('SELECT COUNT(*) n FROM tasks').get().n === tasks0, 'catch-up run with no change sends nothing');

  // list re-issued: lead case moves, connected case dropped
  pdfBuf = await pdf([[`DAILY CAUSE LIST DATED ${ddmmyyyy}`, 'COURT NO. 9', 'FOR ORDERS', '  8  WPA/1234/2025 RAM VS STATE']]);
  s = await C.runOnce('slot 23:00');
  ok(hit(a).court_no === '9' && hit(a).item_no === '8', 'changed item / room updated');
  ok(!hit(b), 'dropped case removed');
  const t2 = db.prepare('SELECT * FROM tasks WHERE tenant_id=? ORDER BY id DESC').get(t);
  ok(t2.title === 'Cause list changes' && /changed/.test(t2.details) && /dropped/.test(t2.details), 'changes-only message after a catch-up run');

  // scanned list -> canary to Super Admin
  pdfBuf = await pdf([['   ']]);
  s = await C.runOnce('slot 23:00');
  ok(db.prepare("SELECT COUNT(*) n FROM alerts WHERE tenant_id=0 AND akey LIKE 'cl:scan:%'").get().n === 1, 'scanned list raises a Super Admin alert');
  ok(C.isHoliday('2026-12-12') && !C.isHoliday('2026-12-14'), 'weekend holiday calendar');
  AI.setS(0, 'cl_holidays', JSON.stringify(['2026-12-25'])); ok(C.isHoliday('2026-12-25'), 'listed holiday');
  // advocate-name possible match: never updates a case, a person confirms it
  AI.setS(t, 'cl_advocates', 'R. K. Mitra');
  pdfBuf = await pdf([[`DAILY CAUSE LIST DATED ${ddmmyyyy}`, 'COURT NO. 9', '  8  WPA/1234/2025 RAM VS STATE', '  9  WPA/555/2026 NEW CLIENT VS STATE  MR. R.K. MITRA']]);
  const hearings0 = db.prepare("SELECT COUNT(*) n FROM hearings WHERE tenant_id=?").get(t).n;
  s = await C.runOnce('slot 23:00');
  const pos = db.prepare("SELECT * FROM cause_possible WHERE tenant_id=?").all(t);
  ok(pos.length === 1 && /555/.test(pos[0].line) && pos[0].room === '9' && pos[0].status === 'open', 'advocate name gives a possible match only');
  ok(db.prepare("SELECT COUNT(*) n FROM hearings WHERE tenant_id=?").get(t).n === hearings0, 'possible match changes no case by itself');
  ok(C.advocates().length === 1 && !C.advocates()[0].re.test('MR. R. MITRA'), 'name pattern is specific');
  // display board: court room -> current item
  const bm = C.parseBoard('Court No. 12  Item 7   | Court No 9 : Sl. No. 21 | Ct. 3 - 4');
  ok(bm.get('12') === '7' && bm.get('9') === '21' && bm.get('3') === '4', 'display board parsed: room and current item');
  AI.setS(0, 'cl_boards', JSON.stringify([{ name: 'Test board', url: 'https://board.example/now', source: 'calcutta-hc' }]));
  db.prepare("UPDATE cause_hits SET list_date=date('now','+5 hours','+30 minutes') WHERE matter_id=?").run(a);
  global.fetch = async (u) => ({ ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => Buffer.from(/robots/.test(u) ? '' : '<table><tr><td>Court No. 9</td><td>Item 6</td></tr></table>') });
  if (!C.isHoliday(istDay(0))) { await C.pollBoards(); ok(db.prepare('SELECT board_item FROM cause_hits WHERE matter_id=?').get(a).board_item === '6', 'board polled for a case listed today'); }
  global.fetch = async (u) => ({ ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => Buffer.from('User-agent: *\nDisallow: /private/\n') });
  ok(!(await C.allowedByRobots('https://robots.example/private/x.pdf')) && (await C.allowedByRobots('https://robots.example/cl/x.pdf')), 'robots.txt honoured');
  console.log('causelist: ' + n + ' checks passed');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
