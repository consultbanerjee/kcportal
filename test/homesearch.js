'use strict';
/* 7-tab shell and Home search (14.12.2026). Node only: no server, no database, no network.
   1. TABS integrity  2. every office screen has exactly one owner tab (the "nothing unmapped" guarantee)  3. role builds
   4. the Home query classifier  5. India-time dates.   Run: node test/homesearch.js   (test/mustwork.js runs it too) */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const T7 = require('../private/views-tabs.js'), HQ = require('../private/views-home.js');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };

// ---- every screen route in the code (any indentation, \/ or [/]) ----
const files = [...fs.readdirSync(path.join(root, 'private')).filter((f) => f.endsWith('.js')).map((f) => 'private/' + f), 'public/app.js', 'public/views-public.js'];
const ROUTES = [];
for (const f of files) for (const m of rd(f).matchAll(/^\s*route\(\/\^((?:\\\/|\[\/\])[^\n]*?)\$\//gm)) ROUTES.push({ src: m[1], file: f, re: new RegExp('^' + m[1] + '$') });
ok(ROUTES.length > 100, 'found the screen routes (' + ROUTES.length + ')');
const routeFor = (p) => ROUTES.find((r) => r.re.test(p));

// sample paths for a route pattern (alternatives expanded, optional tails both ways); each sample is checked against the real regex
function samples(src) {
  let s = src.replace(/\[\/\]/g, '/').replace(/\\\//g, '/');
  const outs = new Set(), work = [s];
  while (work.length) {
    const x = work.pop();
    let m = x.match(/\(\?:\/\(([^()]*(?:\([^()]*\))?[^()]*)\)\)\?/);           // (?:/(X))?
    if (m) { work.push(x.replace(m[0], ''), x.replace(m[0], '/(' + m[1] + ')')); continue; }
    m = x.match(/\((?:\?:)?([a-z-]+(?:\|[a-z-]+)+)\)/);                           // (a|b) or (?:a|b)
    if (m) { for (const alt of m[1].split('|')) work.push(x.replace(m[0], alt)); continue; }
    outs.add(x.replace(/\(\\d\+\)/g, '1').replace(/\(PAY-[^)]*\)/g, 'PAY-A1').replace(/\(\[a-f0-9\][^)]*\)/g, 'abcdef0123456789abcdef').replace(/\(\[A-Za-z\]\{4\}\[A-Za-z0-9\]\{12\}\)/g, 'ABCD12345678901X').replace(/\([^()]*\)/g, 'x1'));
  }
  return [...outs];
}

// 1. TABS integrity
const ids = T7.TABS.map((t) => t.id);
ok(ids.join() === 'nirnay,vidhi,dainandini,kosh,sampark,parartha,lekha,sanchalan', '8 tabs in order (79t: Compliance after Communication): ' + ids.join());
const app = rd('public/app.js'), secIds = [...app.matchAll(/^\s*\['(\w+)', '[^']*', '([^']+)', \[/gm)].map((m) => [m[1], m[2]]);
for (const id of ids) ok(secIds.some(([i, bh]) => i === id && /[ऀ-ॿ]/.test(bh)), 'tab ' + id + ' has an Indian name in SECTIONS');
ok(secIds.length === 20, 'SECTIONS has its 20 rows (79t added Compliance) (' + secIds.length + ')');
const ownerOf = {};
for (const t of T7.TABS) for (const s of t.subs) for (const o of s.own) { ok(!ownerOf[o], 'path ' + o + ' owned twice (' + (ownerOf[o] || '') + ' and ' + t.id + ')'); ownerOf[o] = t.id + ' › ' + s.l; }
for (const t of T7.TABS) for (const s of t.subs) for (const h of [s.h, ...(s.also || []).map((a) => a[0])]) { const p = T7.pathOf(h); ok(!!routeFor(p), 'sub-tab link ' + h + ' (' + t.id + ') opens a real screen'); ok(T7.ownerTab(p) && T7.ownerTab(p).tabId === t.id, 'sub-tab link ' + h + ' is owned by its own tab ' + t.id); }

// 2. coverage: every screen in the code and in the route lock is owned by a tab, or is Home / Super Admin / client / public
const HOME = T7.HOME_PATHS;
const NOT_OFFICE = ['/dashboard', '/firms', '/fcfg', '/engine', '/vk', '/enquiries', '/journal', '/sarthac', '/modules', '/control', '/board', '/ledger', '/review', '/benchmark', '/master', '/actamend', '/mailhub', '/soon/shulk', '/soon/anuvad',          // Super Admin (decision 1)
  '/myfiles', '/consent', '/livechat', '/invoices', '/book',                                                                       // client portal
  '/login', '/contact', '/forgot', '/invite', '/pay', '/inv', '/pack'];                                                            // public pages
const lock = JSON.parse(rd('test/routes.lock.json')).filter((x) => x.startsWith('SCREEN ')).map((x) => x.slice(7));
const allSrc = [...new Set([...ROUTES.map((r) => r.src.replace(/\[\/\]/g, '/').replace(/\\\//g, '/')), ...lock])];
let checked = 0;
for (const src of allSrc) {
  for (const p of samples(src)) {
    const re = new RegExp('^' + src + '$'); if (!re.test(p)) { ok(false, 'test could not make a sample path for ' + src + ' (got ' + p + ')'); continue; }
    checked++;
    const o = T7.ownerTab(p), skip = HOME.includes(p) || NOT_OFFICE.some((n) => p === n || p.startsWith(n + '/'));
    if (p === '/register' || p === '/activity' || p === '/account' || p === '/statutes') { ok(!!o, p + ' (shared with a public / Super Admin page) still has an office owner'); continue; }
    ok(o || skip, 'screen ' + p + ' (route ' + src + ') has no owner tab');
  }
}
ok(checked > 110, 'coverage checked ' + checked + ' sample paths');

// 3. role builds (computed, not hard-coded; S2: the server's fixed module lists for accounts and telecaller)
const ADV = ['allcases', 'clients', 'ecourts', 'calendar', 'tasks', 'files', 'letters', 'register', 'draft', 'limitation', 'messages', 'mail', 'chats', 'crm', 'consents', 'accounts', 'judgments', 'repository', 'research', 'land', 'time'];
const FEAT = { courtdata: true, drafting: true, email: true, webmail: true, chat: true };
const build = (role, on) => T7.build({ role, FEAT, mod: (k) => (on === 'all' ? true : !ADV.includes(k) || on.includes(k)) });
const tabsOf = (b) => b.map((t) => t.id).join();
const subs = (b, id) => ((b.find((t) => t.id === id) || { subs: [] }).subs).map((s) => s.l);
const pills = (b, id, l) => (((b.find((t) => t.id === id) || { subs: [] }).subs.find((s) => s.l === l) || { also: [] }).also).map((a) => a[1]);
const vis = (b) => (h) => b.some((t) => t.subs.some((s) => s.h === h || s.also.some((a) => a[0] === h)));
const adm = build('admin', 'all');
ok(tabsOf(adm) === ids.join(), 'admin sees all 7 tabs');
ok(adm.find((t) => t.id === 'sanchalan').first === '#/settings', 'admin Settings opens Firm settings');
ok(adm.find((t) => t.id === 'nirnay').first === '#/research?mode=caselaw', 'Judgment opens Search first');
ok(adm.find((t) => t.id === 'dainandini').first === '#/workspace', 'Case Diary opens the Diary first');
const advAll = build('advocate', 'all');
ok(tabsOf(advAll) === ids.join() && subs(advAll, 'sanchalan').join() === 'My account', 'advocate (all modules on): 7 tabs; Settings without the admin screens');
const advDef = build('advocate', []);
ok(!subs(advDef, 'sampark').includes('Clients') && !subs(advDef, 'dainandini').includes('Calendar') && !subs(advDef, 'lekha').length, 'advocate (default, modules off): no Clients, no Calendar, no Accounts tab');
const staff = build('staff', ADV);
ok(subs(staff, 'lekha').join() === 'Time', 'staff: Accounts tab shows Time, not the Accounts screen they are refused (fix 15)');
const staffNoTime = build('staff', ADV.filter((k) => k !== 'time'));
ok(!staffNoTime.some((t) => t.id === 'lekha'), 'staff without Time: Accounts tab hidden (a coming-soon page alone never shows a tab)');
const acc = build('accounts', ['accounts']);
ok(tabsOf(acc) === 'dainandini,lekha,sanchalan', 'accounts: Case Diary, Accounts, Settings (' + tabsOf(acc) + ')');
ok(!subs(acc, 'sampark').includes('Clients'), 'accounts: no Clients screen, so Home never calls the client list directly (B3)');
const tc = build('telecaller', ['crm', 'chats']);
ok(tabsOf(tc) === 'dainandini,sampark,sanchalan', 'telecaller: Case Diary, Communication, Settings (' + tabsOf(tc) + ')');
ok(subs(tc, 'sampark').join() === 'People,Chat,Intake' && pills(tc, 'sampark', 'People').join() === 'Leads,Follow-ups,Conflict check' && pills(tc, 'sampark', 'Chat').join() === 'Sampark,Website chat,Tickets', 'telecaller Communication (79zb): People (Leads, Follow-ups, Conflict check), Chat (Sampark, Website chat, Tickets), Intake (' + subs(tc, 'sampark').join() + ' / ' + pills(tc, 'sampark', 'People').join() + ' / ' + pills(tc, 'sampark', 'Chat').join() + ')');
const advNoClients = build('advocate', ADV.filter((k) => k !== 'clients'));
ok(!subs(advNoClients, 'sampark').includes('Clients'), 'advocate with "All clients" off: no Clients screen (B3)');
for (const [nm, b] of [['admin', adm], ['advocate', advAll], ['staff', staff], ['accounts', acc], ['telecaller', tc]]) {
  for (const t of b) ok(t.subs.some((s) => !s.soon), nm + ': tab ' + t.id + ' has a real screen');
  const b5 = T7.bottom5(b); ok(b5.main.length <= 3 && b5.main.length + b5.rest.length === b.length, nm + ': 5-slot phone bar = Home + 3 tabs + More');
}
// 79m regrouping: Case Diary keeps 5 daily screens and puts the other 9 under "Court tools"; Communication = People, Messages, Intake. No screen is lost.
const rawSubs = (id) => T7.TABS.find((t) => t.id === id).subs;
ok(rawSubs('dainandini').length === 10 && rawSubs('sampark').length === 5 && rawSubs('nirnay').length === 4 && rawSubs('vidhi').filter((s) => s.need !== 'superadmin').length === 3 && rawSubs('kosh').length === 4 && rawSubs('sanchalan').length === 4, '79zb: Judgment 4, Bare Act 3, Case Diary 4 + 6 court tools, Documents 4, Communication 5, Settings 4');
// 79u: Sampark chat sits under Messages, straight after Website chat; office roles see it, the accounts role does not; the module key "sampark" switches it off
ok(rawSubs('sampark').map((s) => s.l).join() === 'People,Mail,WhatsApp,Chat,Intake' && rawSubs('sampark').find((s) => s.l === 'Chat').also.map((a) => a[1]).join() === 'Sampark,Website chat,Tickets,Grievance,Chatbot answers', 'Communication (79zb): People, Mail, WhatsApp, Chat, Intake; Chat = Sampark, Website chat, Tickets, Grievance, Chatbot answers');
ok(pills(adm, 'sampark', 'Chat').includes('Sampark') && vis(staff)('#/sampark') && vis(advDef)('#/sampark') && vis(tc)('#/sampark') && !vis(acc)('#/sampark'), 'Sampark chat: admin, advocate, staff and telecaller; not the accounts role');
ok(!vis(T7.build({ role: 'admin', FEAT, mod: (k) => k !== 'sampark' }))('#/sampark'), 'Sampark chat hidden when its module is off');
ok(T7.ownerTab('/sampark') && T7.ownerTab('/sampark').tabId === 'sampark' && /route\(\/\^\\\/sampark\$\//.test(rd('private/views-tabs.js')) && /\/sampark\/api\/health/.test(rd('private/views-tabs.js')), 'the Sampark screen exists, is owned by Communication and checks the chat service before showing it');
ok(/'#\/sampark', 'Sampark chat', 'CRM'/.test(app) && /sampark: '#\/sampark'/.test(rd('private/views-home.js')), 'old menu and Home search words know Sampark chat');
ok(/startsWith\('\/sampark\/'\)/.test(rd('public/sw.js')), 'the portal service worker leaves the chat service alone (no chat data or files in the page cache)');
ok(rawSubs('dainandini').filter((s) => !s.more).map((s) => s.l).join() === 'Diary,Cases,Calendar,Tasks' && pills(adm, 'dainandini', 'Cases').join() === 'Cases,By date,By stage,Kinds of work', 'Case Diary strip (79zb): Diary, Cases, Calendar, Tasks; Hearings and Pipeline are views of Cases');
ok(rawSubs('dainandini').filter((s) => s.more).map((s) => s.l).join() === 'Court updates,File movement,Limitation,Filing forums,Land Records,Court links' && rawSubs('dainandini').filter((s) => s.more).every((s) => s.g === 'Court tools') && pills(adm, 'dainandini', 'Court updates').join() === 'Cause list,Court search,Court desk', 'Court tools (79zb): Court updates (Cause list, Court search, Court desk), File movement, Limitation, Filing forums, Land Records, Court links');
ok(rawSubs('sampark').find((s) => s.l === 'Intake').h === '#/appointments' && rawSubs('sampark').find((s) => s.l === 'People').also.map((a) => a[1]).join() === 'Clients,Contacts,Leads,Follow-ups,Consents,Conflict check', 'Intake = Consultations; People = Clients, Contacts, Leads (79zb)');
ok(!T7.TABS.some((t) => t.subs.some((s) => /voice/i.test(s.l) || (s.also || []).some((a) => /voice/i.test(a[1] + a[0])))) && T7.ownerTab('/voicenotes').tabId === 'kosh', 'Voice is out of the menu; its address still has an owner tab (79zb)');
for (const [nm, b] of [['admin', adm], ['advocate', advAll], ['staff', staff], ['accounts', acc], ['telecaller', tc]]) for (const t of b) {
  const rows = T7.sheetItems(t.subs).filter((x) => x[0] !== '-');
  ok(rows.length === t.subs.length && t.subs.every((s) => rows.some((x) => x[2] === s)), nm + ': the phone sheet of ' + t.id + ' lists every visible screen once');
}
ok(T7.sheetItems(adm.find((t) => t.id === 'sampark').subs).filter((x) => x[0] === '-').length === 0, 'Communication sheet (79zb): five screens, no headings');
ok(T7.sheetItems(adm.find((t) => t.id === 'dainandini').subs).filter((x) => x[0] === '-').map((x) => x[1]).join() === 'Court tools', 'Case Diary sheet heading: Court tools');
ok(T7.sheetItems(adm.find((t) => t.id === 'sanchalan').subs).filter((x) => x[0] === '-').length === 0 && subs(adm, 'sanchalan').join() === 'Firm,Team,My account,Health' && pills(adm, 'sanchalan', 'Health').join() === 'Self-test alerts,Activity log,Plan and usage', 'Settings (79zb): Firm, Team, My account, Health');
{ // 79zb: every address that was in the old menu still opens a real screen and has an owner tab; the whole strip is 28 entries for an admin with everything on
  const OLD = ['#/jsearch', '#/research?mode=caselaw', '#/landmarks', '#/foreign', '#/overruled', '#/judgments', '#/ai', '#/repository/all', '#/articles', '#/bareact', '#/acts', '#/actfind', '#/subjects', '#/lawsets', '#/bills', '#/books', '#/statutes', '#/workspace', '#/matters', '#/hearings', '#/calendar', '#/tasks', '#/causelist', '#/ecourts', '#/courtdesk', '#/moves', '#/pipeline', '#/limitation', '#/forums', '#/land', '#/work-kinds', '#/files', '#/draft', '#/letters', '#/register', '#/voicenotes', '#/fetch', '#/clients', '#/consents', '#/conflicts', '#/mail', '#/mailsent', '#/mailai', '#/whatsapp', '#/scheduled', '#/chats', '#/tickets', '#/chatfaq', '#/sampark', '#/messages', '#/addressbook', '#/leads', '#/followups', '#/appointments', '#/compliance', '#/compliance/register', '#/accounts', '#/time', '#/settings', '#/team', '#/template', '#/alerts', '#/activity', '#/plan', '#/mypref', '#/account'];
  for (const h of OLD) { const pth = T7.pathOf(h); ok(!!routeFor(pth) && !!T7.ownerTab(pth), 'old address ' + h + ' still opens and has an owner tab'); }
  const all = T7.build({ role: 'admin', FEAT, judg: true, mod: () => true });
  ok(T7.ownerTab('/acts').tabId === 'vidhi' && T7.ownerTab('/acts/12').sub.l === 'Acts', 'the separate Central Acts list is merged into Acts; its address and its Act pages belong to Acts');
  for (const h of OLD.filter((x) => x !== '#/voicenotes' && x !== '#/acts')) ok(vis(all)(h), 'old menu screen ' + h + ' is still reachable from the menu (as a screen or a view)');
  const strip = all.reduce((n, t) => n + t.subs.filter((s) => !s.g).length + (t.subs.some((s) => s.g) ? 1 : 0), 0);
  ok(strip === 28, 'the menu strip has 28 entries for an admin with everything on (was 49): ' + strip);
  ok(pills(all, 'nirnay', 'Search').join() === 'Ask,Search,My firm\u2019s judgments' && subs(all, 'nirnay').join() === 'Search,Landmarks,Vakpati AI,Articles', 'Judgment (79zb): Search (with Ask and My firm\u2019s judgments), Landmarks, Vakpati AI, Articles');
  ok(subs(all, 'vidhi').join() === 'Acts,Bills,Books' && pills(all, 'vidhi', 'Acts').join() === 'Acts,By subject,Law Sets,Find the Act', 'Bare Act (79zb): Acts (one list), Bills, Books');
  ok(subs(all, 'kosh').join() === 'Folders,Drafting,Letters,In-Out Register', 'Documents (79zb): Folders, Drafting, Letters, In-Out Register');
}
// gating of Home intents mirrors the screens (B3)
const cx = (role, b, on) => ({ role, mod: (k) => (on === 'all' ? true : !ADV.includes(k) || on.includes(k)), vis: vis(b) });
ok(!HQ.allowed('docs', cx('accounts', acc, ['accounts'])), 'accounts: documents intent blocked');
ok(!HQ.allowed('section', cx('accounts', acc, ['accounts'])) && !HQ.allowed('legal', cx('telecaller', tc, ['crm', 'chats'])), 'section / legal intents only for admin, advocate, staff');
ok(HQ.allowed('invoice', cx('accounts', acc, ['accounts'])) && !HQ.allowed('invoice', cx('staff', staff, ADV)), 'invoice intent: accounts yes, staff no');
ok(!HQ.allowed('docs', cx('advocate', build('advocate', []), [])), 'advocate without Files and Clients: documents intent blocked');
ok(HQ.allowed('legal', cx('admin', adm, 'all')) && !HQ.allowed('legal', cx('advocate', advDef, [])), 'legal intent follows the Research switch');

// 4. classifier (pure rules; no network)
const go = { calendar: '#/calendar', tasks: '#/tasks', files: '#/files', folders: '#/files', 'case diary': '#/workspace' };
const C = (q) => HQ.classify(q, { go });
const CASES = [
  ['WPA 1234 of 2025', 'case_no', { type: 'WPA', num: '1234', year: '2025' }], ['crr 55/2024', 'case_no', { type: 'CRR', num: '55' }], ['C.S. 101 of 2023', 'case_no', { type: 'CS', num: '101', year: '2023' }],
  ['W.P.(A) 1234/2025', 'case_no', { type: 'WPA' }], ['W.P.(C) 1234/2025', 'case_no', { type: 'WPC' }], ['CRR 45 of 25', 'case_no', { num: '45', year: '2025' }], ['CS (Comm) 12/2024', 'case_no', { type: 'CSCOMM', num: '12' }],
  ['MAT 123 of 2024', 'case_no', { type: 'MAT' }], ['1234/2025', 'case_no', { num: '1234', year: '2025' }], ['file KC/123', 'case_no', { file_no: 'KC/123' }], ['next date of WPA 12/2024', 'case_no', { type: 'WPA', num: '12' }],
  ['section 138 NI Act', 'section', { kind: 's', num: '138', act: 'Negotiable Instruments Act, 1881' }], ['धारा 138 एनआई एक्ट', 'section', { num: '138', act: 'Negotiable Instruments Act, 1881' }], ['s. 482 crpc', 'section', { num: '482', act: 'Code of Criminal Procedure, 1973' }],
  ['article 226', 'section', { kind: 'a', act: 'Constitution of India' }], ['138 ni act', 'section', { num: '138' }], ['section 302 IPC', 'section', { act: 'Indian Penal Code, 1860' }], ['sec 13 hma', 'section', { act: 'Hindu Marriage Act, 1955' }],
  ['u/s 34 arbitration act', 'section', { act: 'Arbitration and Conciliation Act, 1996' }], ['order 39 rule 1 cpc', 'section', { kind: 'o', act: 'Code of Civil Procedure, 1908' }], ['what is section 2 of the companies act', 'section', { act: 'Companies Act, 2013' }],
  ['hearings tomorrow', 'hearings_on', {}], ['कल की सुनवाई', 'hearings_on', {}], ['আগামীকাল শুনানি', 'hearings_on', {}], ['cases on 18/12', 'hearings_on', {}], ["tomorrow's hearings", 'hearings_on', {}], ['hearings this week', 'hearings_on', {}],
  ['my cases on monday', 'hearings_on', {}], ['court dates next week', 'hearings_on', {}], ['which cases are listed today', 'hearings_on', {}], ['आज की सुनवाई', 'hearings_on', {}], ['hearings', 'hearings_on', {}],
  ['next date of Sharma', 'next_date', { x: 'sharma' }], ['शर्मा की अगली तारीख', 'next_date', { x: 'शर्मा' }], ["Sharma's next hearing", 'next_date', { x: 'sharma' }], ['when is the next hearing of Das', 'next_date', { x: 'das' }],
  ['Sukhobrishti documents', 'docs', { x: 'sukhobrishti' }], ['files of Arch Pharmalabs', 'docs', { x: 'arch pharmalabs' }], ['Ramesh details', 'client', { x: 'ramesh' }], ['who is Ramesh Sharma', 'client', { x: 'ramesh sharma' }],
  ['what is the phone number of Ramesh', 'client', { x: 'ramesh' }], ['9830012345', 'phone', { digits: '9830012345' }], ['+91 98300 12345', 'phone', { digits: '9830012345' }], ['033 2222 1234', 'phone', {}], ['ram@example.com', 'email', {}],
  ['INV/000101', 'invoice', { inv_no: 'INV/000101' }], ['unpaid bills of Das', 'invoice', { name: 'das', unpaid: true }], ['invoice 12 of 2025', 'invoice', {}], ['receipts of Sen', 'invoice', { name: 'sen' }],
  ['whether anticipatory bail lies after chargesheet', 'legal', {}], ['Kesavananda Bharati v. State of Kerala', 'legal', {}], ['can a cheque dishonour complaint be quashed', 'legal', {}],
  ['it act section 66a', 'section', { num: '66a' }], ['open calendar', 'go', { href: '#/calendar' }], ['open files', 'go', { href: '#/files' }], ['go to tasks', 'go', { href: '#/tasks' }],
  ['add client', 'action', { kind: 'client' }], ['new task call Das tomorrow', 'action', { kind: 'task', rest: 'call das tomorrow' }], ['WBKO010012342025', 'cnr', { cnr: 'WBKO010012342025' }],
  ['Sharma', 'generic', { q: 'sharma' }], ['Sharma bail', 'generic', {}], ['', 'empty', {}],
];
for (const [q, intent, slots] of CASES) {
  const c = C(q); let good = c.intent === intent;
  for (const [k, v] of Object.entries(slots)) if (c.slots[k] !== v) good = false;
  ok(good, `classify "${q}" → ${intent} ${JSON.stringify(slots)} (got ${c.intent} ${JSON.stringify(c.slots)})`);
}
ok(CASES.length >= 50, 'at least 50 classifier cases (' + CASES.length + ')');
ok(C('it act section 66a').alts.length === 2, '"it act" offers both Acts');
ok(C('Kesavananda Bharati v. State of Kerala').alts.some((a) => a.intent === 'generic'), 'a case name also offers the firm\'s own cases');
ok(C('Sharma bail').alts.some((a) => a.intent === 'legal'), 'short query with a legal word: firm results first, judgments as a button (S5)');
ok(C('open files').intent === 'go', 'exact screen name wins over the documents rule (S5)');
const t0 = Date.now(); for (let i = 0; i < 2000; i++) C('next date of Sharma'); ok((Date.now() - t0) / 2000 < 2, 'classifier under 2 ms a query');

// 5. India-time dates
const at = (s) => Date.parse(s);
ok(HQ.dateOf('today', at('2026-12-14T19:00:00Z')).from === '2026-12-15', 'today at 00:30 IST is the new IST day (not UTC)');
ok(HQ.dateOf('today', at('2026-12-14T18:00:00Z')).from === '2026-12-14', 'today at 23:30 IST');
ok(HQ.dateOf('tomorrow', at('2026-12-14T19:00:00Z')).from === '2026-12-16', 'tomorrow after IST midnight');
ok(HQ.dateOf('2 jan', at('2026-12-14T06:00:00Z')).from === '2027-01-02', '"2 Jan" typed in December is next January');
ok(HQ.dateOf('10 dec', at('2026-12-14T06:00:00Z')).from === '2026-12-10', 'a few days back stays this year');
ok(HQ.dateOf('18/12', at('2026-12-14T06:00:00Z')).from === '2026-12-18', 'dd/mm');
ok(HQ.dateOf('31/02') === null, 'impossible date refused');
const wk = HQ.dateOf('this week', at('2026-12-14T06:00:00Z')); ok(wk.from === '2026-12-14' && wk.to === '2026-12-20', 'this week = today to Sunday');
ok(HQ.dateOf('monday', at('2026-12-15T06:00:00Z')).from === '2026-12-21', 'monday = the next Monday');

// 6. no AI and no outside request at search time: the Home search code calls only the portal's own /api/ endpoints
const home = rd('private/views-home.js');
ok(!/fetch\(\s*['"`]https?:/.test(home) && !/\/api\/(ai|legalai|research\/ask|research\/caselaw\/doc|aichat)/.test(home), 'Home search calls no AI endpoint and no outside address');
ok(/search_ai/.test(home) && /register\(fn\)/.test(home), 'AI hook present (flag + adapter), off by default');

console.log(`homesearch: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
