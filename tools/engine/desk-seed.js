'use strict';
// Fetch Desk seeds (owner 11.12.2026), run once inside the vljob container:
//   node /tools/desk-seed.js /desk
// Writes seed-landmark.jsonl, seed-act.jsonl, seed-sez.jsonl, seed-bill.jsonl into the portal's desk folder; the portal
// imports each file once (duplicates are ignored by kind + ref).
const fs = require('fs'), path = require('path');
const DIR = process.argv[2] || '/desk'; const DATA = process.env.VK_DATA || '/data';
const slug = (s) => String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90);
const write = (kind, rows) => { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(path.join(DIR, `seed-${kind}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); return rows.length; };
const out = {};

// 1. landmark judgments we lack: the missing list, plus the 1950-56 Supreme Court landmarks
const lm = new Map();
try {
  for (const l of fs.readFileSync(path.join(DATA, 'lists', 'missing.txt'), 'utf8').split('\n')) {
    const m = l.match(/^LANDMARK (not held|check)\s*\|\s*([^|]*)\|\s*([^|]+?)\s*\|\s*(\d{4})?/); if (!m) continue;
    const title = m[3].trim(), year = m[4] || '', ref = slug(title) + (year ? '-' + year : '');
    lm.set(ref, { ref, title, priority: m[1] === 'not held' ? 15 : 12, meta: { year, subject: m[2].trim() || 'General', note: m[1] === 'check' ? 'we may already hold it: check the held candidates first' : 'not in our database' } });
  }
} catch (e) { console.error('missing.txt:', e.message); }
const EARLY = [['A.K. Gopalan v. State of Madras', 1950, 'Constitution'], ['Romesh Thappar v. State of Madras', 1950, 'Constitution'], ['Brij Bhushan v. State of Delhi', 1950, 'Constitution'],
  ['Chintaman Rao v. State of Madhya Pradesh', 1950, 'Constitution'], ['Charanjit Lal Chowdhury v. Union of India', 1950, 'Constitution'], ['Rashid Ahmed v. Municipal Board, Kairana', 1950, 'Constitution'],
  ['Sankari Prasad Singh Deo v. Union of India', 1951, 'Constitution'], ['State of Bombay v. F.N. Balsara', 1951, 'Constitution'], ['Keshavan Madhava Menon v. State of Bombay', 1951, 'Constitution'],
  ['State of Madras v. V.G. Row', 1952, 'Constitution'], ['State of West Bengal v. Anwar Ali Sarkar', 1952, 'Constitution'], ['Kathi Raning Rawat v. State of Saurashtra', 1952, 'Constitution'],
  ['State of Bihar v. Maharajadhiraja Sir Kameshwar Singh', 1952, 'Constitution'], ['State of Madras v. Champakam Dorairajan', 1951, 'Constitution'], ['M.P. Sharma v. Satish Chandra', 1954, 'Evidence'],
  ['Saghir Ahmad v. State of U.P.', 1954, 'Constitution'], ['Behram Khurshed Pesikaka v. State of Bombay', 1954, 'Constitution'], ['Commissioner, Hindu Religious Endowments v. Sri Lakshmindra Thirtha Swamiar of Sri Shirur Mutt', 1954, 'Constitution'],
  ['Ram Jawaya Kapur v. State of Punjab', 1955, 'Constitution'], ['Bengal Immunity Co. Ltd. v. State of Bihar', 1955, 'Tax'], ['Bidi Supply Co. v. Union of India', 1956, 'Constitution'],
  ['Kapur Singh v. State of PEPSU', 1956, 'Criminal'], ['Virsa Singh v. State of Punjab', 1958, 'Criminal'], ['Basheshar Nath v. Commissioner of Income Tax', 1958, 'Constitution'], ['Sri Venkataramana Devaru v. State of Mysore', 1957, 'Constitution']];
for (const [t, y, s] of EARLY) { const ref = slug(t) + '-' + y; if (![...lm.values()].some((x) => slug(x.title).slice(0, 25) === slug(t).slice(0, 25))) lm.set(ref, { ref, title: t, priority: 16, meta: { year: String(y), subject: s, court: 'Supreme Court', note: '1950-56 landmark (owner: only landmarks for these years)' } }); }
out.landmark = write('landmark', [...lm.values()]);

// 2. Acts: the priority list first, then the West Bengal Acts index
const IC = 'https://www.indiacode.nic.in (search the short title; take the Act text and its amendments)';
const ACTS = ['Constitution of India', 'Bharatiya Nyaya Sanhita, 2023', 'Bharatiya Nagarik Suraksha Sanhita, 2023', 'Bharatiya Sakshya Adhiniyam, 2023', 'Code of Civil Procedure, 1908', 'Code on Wages, 2019',
  'Industrial Relations Code, 2020', 'Code on Social Security, 2020', 'Occupational Safety, Health and Working Conditions Code, 2020', 'Arbitration and Conciliation Act, 1996', 'Companies Act, 2013',
  'Insolvency and Bankruptcy Code, 2016', 'Securitisation and Reconstruction of Financial Assets and Enforcement of Security Interest Act, 2002', 'Consumer Protection Act, 2019', 'Indian Contract Act, 1872',
  'Transfer of Property Act, 1882', 'Specific Relief Act, 1963', 'Limitation Act, 1963', 'Indian Evidence Act, 1872', 'Information Technology Act, 2000', 'Real Estate (Regulation and Development) Act, 2016'];
const acts = ACTS.map((t, i) => ({ ref: 'act-' + slug(t), title: t, priority: 30 - i, meta: { sources: IC, take: 'the full Act text as amended, with the amendment notes' } }));
acts.push({ ref: 'act-west-bengal-apartment-ownership-act-1972', title: 'West Bengal Apartment Ownership Act, 1972', priority: 9, meta: { sources: 'wblc.gov.in / wbja.gov.in / indiacode.nic.in (State Acts: West Bengal)' } });
acts.push({ ref: 'act-new-town-kolkata-development-authority-act-2007', title: 'New Town Kolkata Development Authority Act, 2007', priority: 9, meta: { sources: 'indiacode.nic.in (State Acts: West Bengal) / nkdamar.org' } });
acts.push({ ref: 'act-west-bengal-acts-index', title: 'West Bengal State Acts: full list (names, numbers, years)', priority: 8, meta: { sources: 'indiacode.nic.in (State Acts: West Bengal)', take: 'one line per Act: short title, Act number, year, date of assent; post as text' } });
out.act = write('act', acts);

// 3. SEZ gaps
const SEZ = [['sez-rules-amendments-2009-2026', 'SEZ Rules, 2006: every amendment notification after May 2009 (text)', 'sezindia.gov.in (SEZ Rules and amendments) / egazette.gov.in'],
  ['sez-rules-2006-original', 'SEZ Rules, 2006 as notified (clean text of the scanned original)', 'sezindia.gov.in / egazette.gov.in'],
  ['sez-instruction-113', 'SEZ Instruction No. 113 (Department of Commerce)', 'sezindia.gov.in (Instructions)'],
  ['sez-ftp-chapter', 'Foreign Trade Policy: provisions on SEZ / EOU (current FTP)', 'dgft.gov.in (Foreign Trade Policy)'],
  ['sez-hbp-provisions', 'Handbook of Procedures: provisions on SEZ', 'dgft.gov.in (Handbook of Procedures)'],
  ['sez-gst-circulars', 'CBIC GST circulars and notifications on SEZ (zero-rated supply, LUT, refunds)', 'cbic.gov.in / cbic-gst.gov.in'],
  ['sez-customs-circulars', 'CBIC Customs circulars and notifications on SEZ', 'cbic.gov.in'],
  ['sez-fema-rbi', 'RBI / FEMA: provisions for SEZ units (master directions)', 'rbi.org.in (Master Directions)'],
  ['sez-desh-bill', 'Development of Enterprise and Service Hubs (DESH) Bill: draft (mark as a Bill, not in force)', 'commerce.gov.in / sezindia.gov.in']];
out.sez = write('sez', SEZ.map(([ref, title, src], i) => ({ ref, title, priority: 20 - i, meta: { sources: src } })));

// 4. Bills without text
try {
  const Database = require('/app/node_modules/better-sqlite3'); const b = new Database(path.join(DATA, 'bills.sqlite'), { readonly: true });
  const rows = b.prepare('SELECT * FROM bills WHERE id NOT IN (SELECT bill_id FROM bill_text WHERE len > 0) ORDER BY year DESC, id DESC LIMIT 5000').all();
  out.bill = write('bill', rows.map((r) => ({ ref: 'bill-' + r.id, title: r.title + (r.bill_no ? ` (Bill No. ${r.bill_no} of ${r.year || ''})` : ''), priority: 5,
    meta: { bill_id: r.id, house: r.house || '', year: r.year || '', sources: Object.entries(r).filter(([k, v]) => /url|link|pdf/i.test(k) && v).map(([, v]) => v).concat('sansad.in (Bills)').join(' | ') } })));
} catch (e) { console.error('bills:', e.message); out.bill = 0; }
console.log(JSON.stringify(out));
