'use strict';
/* Release 79za: fixes from the portal health report of 26.12.2026, each proved here.
   (a) search allowance: screens and background jobs on one login have separate allowances; the refusal says how many minutes are left
   (b) Accounts: overdue is part of the total owed, never more than it
   (c) a name saved already encoded ("A &amp; B") is not encoded twice     (d) the Settings count is drawn once
   (e) self-test time in IST     (f) the withdrawn number is not mentioned in the search box     (g) no source name or work note in Central Acts
   (h) Bare Acts marks an Act open when its text is in the statutes database (same data as Central Acts)     (i) Mail fits a phone
   Uses a throw-away database.   Run: node test/fix79za.js */
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-79za-'));
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const root = path.join(__dirname, '..'), rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// ---------- (a) the allowance rule on its own ----------
const SL = require('../lib/searchlimit');
{
  let t = 1000000; const lim = SL.make({ name: 't', human: 3, job: 5, now: () => t });
  const call = (headers, cookie, uid) => { const out = { code: 200, body: null, h: {} }; const res = { set: (k, v) => { out.h[k] = v; }, status: (c) => { out.code = c; return res; }, json: (j) => { out.body = j; } }; let went = false; lim({ headers, cookies: { kc_session: cookie }, user: { id: uid || 7 } }, res, () => { went = true; }); out.went = went; return out; };
  const scr = { 'x-requested-with': 'kcportal' };
  for (let i = 0; i < 5; i++) ok(call({}, 'sA').went, 'job call ' + (i + 1) + ' of 5 allowed');
  const j6 = call({}, 'sA'); ok(!j6.went && j6.code === 429 && j6.body.bucket === 'job', 'the 6th job call is refused');
  ok(call(scr, 'sA').went && call(scr, 'sA').went && call(scr, 'sA').went, 'the person on the screen is still served after the job used up its allowance (same login, same session)');
  const s4 = call(scr, 'sA'); ok(!s4.went && s4.code === 429 && s4.body.bucket === 'screen', 'the 4th screen call is refused');
  ok(/try again in 60 minutes\.$/.test(s4.body.error) && s4.body.minutes_left === 60, 'the refusal says the minutes left: ' + (s4.body && s4.body.error));
  ok(call(scr, 'sB').went, 'another device of the same login has its own allowance');
  ok(call(scr, 'sA', 8).went, 'another login is not affected');
  ok(call({ 'x-requested-with': 'kcportal', 'x-vakpati-job': 'headnotes' }, 'sA', 9).went && lim.bucketOf({ headers: { 'x-requested-with': 'kcportal', 'x-vakpati-job': 'x' }, user: { id: 9 } }).kind === 'job', 'a call that names itself as a job is counted as a job');
  t += 45 * 60000; const s5 = call(scr, 'sA'); ok(!s5.went && s5.body.minutes_left === 15 && /in 15 minutes/.test(s5.body.error), 'minutes left count down');
  t += 16 * 60000; ok(call(scr, 'sA').went && call({}, 'sA').went, 'both allowances open again after the hour');
  ok(/searchlimit'\)\.make\(\{ name: 'cl', human: 600, job: 3000/.test(rd('routes/caselaw.js')) && /searchlimit'\)\.create\(\{ name: 'jn', human: 600, job: 3000/.test(rd('routes/judgsearch.js')), 'both search routes use the rule: 600 for a person, 3000 for jobs');
  ok(!/limit: 200/.test(rd('routes/caselaw.js')), 'the old shared limit of 200 is gone');
}

const app = require('../server'); const { db } = require('../db');
const srv = app.listen(0), base = 'http://127.0.0.1:' + srv.address().port;
function client() { let cookie = ''; return async (method, url, body, extra) => { const h = Object.assign({ 'X-Requested-With': 'kcportal', cookie }, extra || {}); if (extra && extra.noscreen) { delete h['X-Requested-With']; delete h.noscreen; } let b = body; if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + url, { method, headers: h, body: b }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; const tx = await r.text(); try { j = JSON.parse(tx); } catch (e) {} return { s: r.status, j, tx, h: r.headers }; }; }
const signup = async (c, email, pw) => { const row = db.prepare('SELECT invite_token t FROM users WHERE email=?').get(email); await c('POST', '/api/invite/' + row.t, { password: pw }); return c('POST', '/api/login', { email, password: pw }); };

(async () => {
  const ad = client(); await signup(ad, 'kclegal.in@gmail.com', 'StrongPass123');
  const t = db.prepare("SELECT tenant_id t FROM users WHERE email='kclegal.in@gmail.com'").get().t;

  // ---------- (a) over the wire: the search route answers with the allowance headers, signed out it is closed ----------
  const r1 = await ad('GET', '/api/research/caselaw/search?q=ab'); ok(r1.s === 200 && r1.h.get('ratelimit-limit') === '600', 'screen search carries the allowance of 600: ' + r1.s + ' ' + r1.h.get('ratelimit-limit'));
  const r2 = await ad('GET', '/api/research/caselaw/search?q=ab', null, { noscreen: 1 }); ok(r2.s === 200 && r2.h.get('ratelimit-limit') === '3000', 'the same login without the screen header is counted as a job (3000)');
  ok((await client()('GET', '/api/research/caselaw/search?q=abc')).s === 401, 'signed out: 401');

  // ---------- (b) overdue can never be more than the total owed ----------
  const B = require('../routes/books');
  const mkC = (n) => db.prepare('INSERT INTO clients(tenant_id,name) VALUES (?,?)').run(t, n).lastInsertRowid;
  const inv = (c, no, date, due, total, st) => db.prepare('INSERT INTO invoices(tenant_id,client_id,inv_no,inv_date,due_date,status,total_paise) VALUES (?,?,?,?,?,?,?)').run(t, c, no, date, due, st || 'sent', total).lastInsertRowid;
  let rn = 0; const pay = (c, i, date, amt) => db.prepare("INSERT INTO payments(tenant_id,client_id,invoice_id,rec_no,pay_date,amount_paise,mode) VALUES (?,?,?,?,?,?,'bank')").run(t, c, i, 'R' + (++rn), date, amt);
  const c1 = mkC('Alpha'), c2 = mkC('Beta'), c3 = mkC('Gamma');
  const i1 = inv(c1, 'I-1', '2026-01-10', '2026-02-10', 1000000);   // overdue, Rs 10,000
  inv(c1, 'I-2', '2026-03-10', '2026-04-10', 500000);               // overdue, Rs 5,000
  pay(c1, null, '2026-05-01', 1200000);                             // Rs 12,000 received on account, NOT tied to a bill (this is what made overdue larger than the total)
  inv(c2, 'I-3', '2026-06-01', '2099-01-01', 700000);               // not yet due
  inv(c2, 'I-4', '2026-06-02', null, 300000);                       // no due date: never overdue
  inv(c3, 'I-5', '2026-06-03', '2026-06-20', 900000, 'draft');      // a draft is not owed
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const bk = B.build(t, '2026-04-01', today);
  ok(bk.receivable_paise === 300000 + 700000 + 300000, 'total owed = 3,000 + 7,000 + 3,000: ' + bk.receivable_paise);
  ok(bk.overdue_paise === 300000 && bk.overdue_count === 1, 'overdue = 3,000 in 1 bill (the on-account money is set off against the oldest bill): ' + bk.overdue_paise + ' / ' + bk.overdue_count);
  ok(bk.overdue_paise <= bk.receivable_paise, 'overdue is never more than the total owed');
  const list = (await ad('GET', '/api/invoices')).j, bal = (i) => i.total_paise - i.paid_paise;
  const oldOver = list.filter((i) => ['sent', 'part_paid'].includes(i.status) && bal(i) > 0 && i.due_date && i.due_date < today).reduce((s, i) => s + bal(i), 0);
  ok(oldOver === 1500000 && oldOver > bk.receivable_paise, 'the old way (bill by bill, ignoring money on account) gave 15,000 overdue against 13,000 owed: the fault in the report');
  const api = (await ad('GET', '/api/books')).j; ok(api && api.overdue_paise === 300000 && api.overdue_count === 1 && api.overdue_paise <= api.receivable_paise, 'the Accounts screen receives the corrected figures');
  pay(c1, i1, today, 300000); const bk2 = B.build(t, '2026-04-01', today); ok(bk2.overdue_paise === 0 && bk2.receivable_paise === 1000000, 'after the balance is paid nothing is overdue');
  ok(B.overdueOf([{ invoices: [{ id: 1, due_date: today, due_paise: 5 }] }], today).paise === 0, 'a bill due today is not overdue today');
  const vb = rd('private/views-billing.js'); ok(/B\.overdue_paise/.test(vb) && /Math\.min\(/.test(vb) && /overN/.test(vb), 'the screen uses the figures of the books and caps overdue at the total');

  // ---------- (c) no double encoding ----------
  const escSrc = rd('public/app.js').split('\n').find((l) => l.startsWith('const esc = ')); const esc = new Function(escSrc + '; return esc;')();
  ok(esc('STATE OF WEST BENGAL &amp; ORS') === 'STATE OF WEST BENGAL &amp; ORS', 'a name saved as &amp;amp; shows one ampersand');
  ok(esc('A &amp;amp; B') === 'A &amp; B', 'a name encoded twice is brought back to one');
  ok(esc('A & B') === 'A &amp; B' && esc('<b>"x"</b>') === '&lt;b&gt;&quot;x&quot;&lt;/b&gt;' && esc("it's") === 'it&#39;s', 'plain text is still made safe');
  ok(esc('&lt;script&gt;') === '&lt;script&gt;' && !/</.test(esc('<script>alert(1)</script>')), 'nothing can run in the page');
  ok(esc(null) === '' && esc(5) === '5', 'empty and numbers');

  // ---------- (d) (e) (f) (g) ----------
  const vt = rd('private/views-tabs.js'); ok(/data-tab="sanchalan"\] > span/.test(vt) && /el\.classList\.contains\('abadge'\)/.test(vt), 'the Settings count goes on the label only, once');
  const va = rd('private/views-alerts.js'); ok(!/UTC/.test(va) && /dtm\(d\.last_run\)\) \+ ' IST'/.test(va), 'self-test time is shown in IST');
  ok(!/KCL/.test(rd('private/views-desk.js').split('\n').find((l) => /id="cq"/.test(l)) || 'KCL'), 'the search box no longer mentions the withdrawn number');
  const vc = rd('private/views-acts.js'), rc = rd('routes/centralacts.js');
  ok(!/India Code/i.test(vc) && !/India Code/i.test(rc), 'no source name in Central Acts');
  ok(/note: ''/.test(rc) && !/note: s\.note/.test(rc) && !/note: a\.note/.test(rc), 'the work note is not sent to firms');
  const showName = new Function(rc.split('\n').find((l) => l.startsWith('const showName = ')) + '; return showName;')();
  ok(showName('The Negotiable Instruments Act, 1881 [text re-check pending]') === 'The Negotiable Instruments Act, 1881' && showName('The Limitation Act, 1963') === 'The Limitation Act, 1963' && showName('[x]') === '[x]', 'a bracketed work note at the end of an Act name is not shown');
  const mi = rd('routes/mercuryimport.js'); ok(/PLACEHOLDER = 'Imported cases \(to be assigned\)'/.test(mi) && /reword\(\);/.test(mi), 'the holding client and case notes carry no outside product name');

  // ---------- (h) Bare Acts reads the same live data as Central Acts ----------
  const RB = require('../routes/bare'), LB = require('../lib/bare');
  const rows = LB.CEN_ROWS(), ni = rows.find((r) => /^(the )?negotiable instruments act/i.test(r.name) && r.year === 1881);
  ok(!!ni, 'the Negotiable Instruments Act is in the Bare Acts register');
  if (ni) {
    const map = RB.buildLive([{ id: 501, name: 'The Negotiable Instruments Act, 1881', year: 1881, sections: 148, as_on: '2026-12-20' }, { id: 502, name: 'The Companies Act, 2013', year: 2013, sections: 0 }]);
    ok(map[ni.id] && map[ni.id].eid === 501 && map[ni.id].sections === 148, 'matched by name and year to the statutes database');
    ok(Object.keys(map).length === 1, 'an Act with no sections in the statutes database is not marked open');
    const before = (await ad('GET', '/api/bare/act/' + ni.id)).j; ok(before && before.ready === false && !before.linked, 'before: Coming soon');
    RB._setLive(map);
    const st = (await ad('GET', '/api/bare/state')).j; ok(st.ready_list.includes(ni.id) && st.held_list.includes(ni.id) && st.linked_acts === 1 && st.live === true, 'the Bare Acts list now marks it Open');
    const a = (await ad('GET', '/api/bare/act/' + ni.id)).j; ok(a.ready === true && a.linked && a.linked.eid === 501 && a.text.count === 148 && a.text.grade === 'held', 'the Act page is open and points to the same text as Central Acts');
    const n = (await ad('GET', '/api/bare/act/' + ni.id + '/node/act')).j; ok(n.soon === true && n.linked && n.linked.eid === 501, 'the reader hands over to that text');
    LB.setLive(ni.id, false); const off = (await ad('GET', '/api/bare/act/' + ni.id)).j; ok(off.ready === false && !off.linked, 'an Act the Super Admin switched off stays closed');
    ok(!(await ad('GET', '/api/bare/state')).j.ready_list.includes(ni.id), 'and it leaves the open list'); LB.setLive(ni.id, true);
    RB._setLive({});
  }
  const vbr = rd('private/views-bare.js'); ok(/a\.linked \? '#\/acts\/' \+ a\.linked\.eid/.test(vbr) && /n\.soon && n\.linked/.test(vbr), 'the screen opens the linked text');
  ok((await client()('GET', '/api/bare/state')).s === 401, 'Bare Acts state signed out: 401');

  // ---------- (i) Mail on a phone ----------
  const css = rd('public/style.css'); ok(/\.wm,\.wm-body,\.wm-list,\.wm-read,[^{]*\{min-width:0\}/.test(css) && /\.wm\{width:100%;max-width:100vw;overflow-x:hidden\}/.test(css), 'Mail boxes may shrink and the screen cannot run off the side');
  ok(/\.wm-list\{flex:1;width:auto;border-right:0\}\.wm-read\{display:none\}/.test(css), 'on a phone the list and the reader are stacked (one at a time)');

  console.log('fix79za tests: ' + pass + ' passed, ' + fail + ' failed'); srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
