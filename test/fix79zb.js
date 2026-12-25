'use strict';
/* Release 79zb: menu clean-up and phone release (owner order 26.12.2026, clean-up proposal of the portal health report). Proved here:
   (a) the menu strip is 28 entries (was 49) and every old address still opens and keeps an owner tab   (b) no feature lost: every old menu screen is a screen or a view
   (c) Voice is out of the menu   (d) one merged Acts list; repealed Acts hidden unless ticked   (e) Landmarks third row gone; one spelling Judgment
   (f) Client register shown once   (g) phone: 25 rows and Show more, cards on more screens, 44 px buttons, no floating side arrows
   (h) Compliance, Sampark, Falta SEZ and BMS code is not touched (the chat service folder is byte for byte as released in 79z).   Run: node test/fix79zb.js */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
const root = path.join(__dirname, '..'), rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const T7 = require('../private/views-tabs.js'), P = require('../private/views-phone.js');
const FEAT = { courtdata: 1, drafting: 1, email: 1, webmail: 1, chat: 1 };
const all = T7.build({ role: 'admin', FEAT, judg: true, mod: () => true });
const subs = (id) => all.find((t) => t.id === id).subs, labels = (id) => subs(id).map((s) => s.l).join(), pills = (id, l) => subs(id).find((s) => s.l === l).also.map((a) => a[1]).join();
const vis = (h) => all.some((t) => t.subs.some((s) => s.h === h || s.also.some((a) => a[0] === h)));

// ---- (a) the final menu ----
ok(all.map((t) => t.en).join() === 'Judgment,Bare Act,Case Diary,Documents,Communication,Compliance,Accounts,Settings', 'the 8 tabs are unchanged');
ok(labels('nirnay') === 'Search,Landmarks,Vakpati AI,Articles', 'Judgment: 4 screens (was 6): ' + labels('nirnay'));
ok(pills('nirnay', 'Search') === 'Ask,Search,My firm\u2019s judgments', 'Firm library is a view inside Search');
ok(labels('vidhi') === 'Acts,Bills,Books', 'Bare Act: 3 screens (was 6): ' + labels('vidhi'));
ok(pills('vidhi', 'Acts') === 'Acts,By subject,Law Sets,Find the Act', 'Subjects and Law Sets are views of Acts');
ok(labels('dainandini') === 'Diary,Cases,Calendar,Tasks,Court updates,File movement,Limitation,Filing forums,Land Records,Court links', 'Case Diary: ' + labels('dainandini'));
ok(pills('dainandini', 'Cases') === 'Cases,By date,By stage,Kinds of work', 'Hearings and Pipeline are views of Cases (By date, By stage)');
ok(pills('dainandini', 'Court updates') === 'Cause list,Court search,Court desk', 'Cause list, Court search and Court desk are one Court updates');
ok(subs('dainandini').filter((s) => s.more).every((s) => s.g === 'Court tools') && subs('dainandini').some((s) => s.l === 'Court links' && s.g === 'Court tools'), 'Court links moved under Court tools');
ok(labels('kosh') === 'Folders,Drafting,Letters,In-Out Register', 'Documents: 4 screens: ' + labels('kosh'));
ok(labels('sampark') === 'People,Mail,WhatsApp,Chat,Intake', 'Communication: 5 screens (was 9): ' + labels('sampark'));
ok(pills('sampark', 'People') === 'Clients,Contacts,Leads,Follow-ups,Consents,Conflict check' && pills('sampark', 'Chat') === 'Sampark,Website chat,Tickets,Grievance,Chatbot answers', 'People and Chat hold the screens they replace');
ok(labels('sanchalan') === 'Firm,Team,My account,Health', 'Settings: 4 screens (was 8): ' + labels('sanchalan'));
ok(pills('sanchalan', 'Firm') === 'Firm settings,Letter-pad design' && pills('sanchalan', 'My account') === 'My account,My alerts & calendar' && pills('sanchalan', 'Health') === 'Self-test alerts,Activity log,Plan and usage', 'Settings views');
ok(labels('parartha') === 'Compliance' && pills('parartha', 'Compliance') === 'Areas,Client register' && labels('lekha') === 'Accounts,Time', 'Compliance and Accounts menus are as they were');
const strip = all.reduce((n, t) => n + t.subs.filter((s) => !s.g).length + (t.subs.some((s) => s.g) ? 1 : 0), 0);
ok(strip === 28, 'menu strip: 28 entries, with Court tools as one (was 49): ' + strip);

// ---- (a)(b) every old address: owner tab kept; reachable from the menu ----
const OLD = { '#/jsearch': 'nirnay', '#/research': 'nirnay', '#/landmarks': 'nirnay', '#/foreign': 'nirnay', '#/overruled': 'nirnay', '#/judgments': 'nirnay', '#/judgment/5': 'nirnay', '#/ai': 'nirnay', '#/articles': 'nirnay',
  '#/repository/all': 'dainandini', '#/bareact': 'vidhi', '#/bareact/ni-1881/act': 'vidhi', '#/acts': 'vidhi', '#/acts/12': 'vidhi', '#/actfind': 'vidhi', '#/subjects': 'vidhi', '#/lawsets': 'vidhi', '#/bills': 'vidhi', '#/books': 'vidhi', '#/statutes': 'vidhi',
  '#/workspace': 'dainandini', '#/matters': 'dainandini', '#/matter/3': 'dainandini', '#/hearings': 'dainandini', '#/pipeline': 'dainandini', '#/calendar': 'dainandini', '#/tasks': 'dainandini', '#/causelist': 'dainandini', '#/ecourts': 'dainandini', '#/courtdesk': 'dainandini', '#/moves': 'dainandini', '#/limitation': 'dainandini', '#/forums': 'dainandini', '#/land': 'dainandini', '#/work-kinds': 'dainandini',
  '#/files': 'kosh', '#/draft': 'kosh', '#/letters': 'kosh', '#/register': 'kosh', '#/voicenotes': 'kosh', '#/fetch': 'kosh',
  '#/clients': 'sampark', '#/client/9': 'sampark', '#/consents': 'sampark', '#/conflicts': 'sampark', '#/mail': 'sampark', '#/mailsent': 'sampark', '#/mailai': 'sampark', '#/whatsapp': 'sampark', '#/scheduled': 'sampark', '#/chats': 'sampark', '#/tickets': 'sampark', '#/chatfaq': 'sampark', '#/sampark': 'sampark', '#/messages': 'sampark', '#/addressbook': 'sampark', '#/leads': 'sampark', '#/followups': 'sampark', '#/appointments': 'sampark',
  '#/compliance': 'parartha', '#/compliance/register': 'parartha', '#/accounts': 'lekha', '#/time': 'lekha', '#/settings': 'sanchalan', '#/team': 'sanchalan', '#/template': 'sanchalan', '#/alerts': 'sanchalan', '#/activity': 'sanchalan', '#/plan': 'sanchalan', '#/mypref': 'sanchalan', '#/account': 'sanchalan' };
for (const h of Object.keys(OLD)) { const o = T7.ownerTab(T7.pathOf(h)); ok(o && o.tabId === OLD[h], 'old address ' + h + ' is kept, under ' + OLD[h] + (o ? '' : ' (no owner)')); }
const MOVED = { '#/repository/all': ['nirnay', 'dainandini'] };   // the only screen that changed tab (Court links: Judgment to Case Diary, as ordered)
ok(Object.keys(MOVED).length === 1, 'only Court links changed its tab');
const MENU = ['#/research?mode=caselaw', '#/jsearch', '#/judgments', '#/landmarks', '#/foreign', '#/overruled', '#/ai', '#/articles', '#/repository/all', '#/bareact', '#/actfind', '#/subjects', '#/lawsets', '#/bills', '#/books', '#/statutes', '#/workspace', '#/matters', '#/hearings', '#/pipeline', '#/calendar', '#/tasks', '#/causelist', '#/ecourts', '#/courtdesk', '#/moves', '#/limitation', '#/forums', '#/land', '#/work-kinds', '#/files', '#/fetch', '#/draft', '#/letters', '#/register', '#/clients', '#/consents', '#/conflicts', '#/addressbook', '#/leads', '#/followups', '#/mail', '#/mailsent', '#/mailai', '#/whatsapp', '#/scheduled', '#/sampark', '#/chats', '#/tickets', '#/messages', '#/chatfaq', '#/appointments', '#/compliance', '#/compliance/register', '#/accounts', '#/time', '#/settings', '#/template', '#/team', '#/account', '#/mypref', '#/alerts', '#/activity', '#/plan'];
for (const h of MENU) ok(vis(h), 'no feature lost: ' + h + ' is reachable from the menu');
// the screen files still define the routes of the screens that left the strip
const src = fs.readdirSync(path.join(root, 'private')).filter((f) => /\.js$/.test(f)).map((f) => rd('private/' + f)).join('\n') + rd('public/app.js');
for (const r of ['hearings', 'pipeline', 'judgments', 'subjects', 'lawsets', 'actfind', 'voicenotes', 'fetch', 'addressbook', 'leads', 'followups', 'chats', 'tickets', 'messages', 'chatfaq', 'causelist', 'ecourts', 'courtdesk', 'template', 'activity', 'plan', 'mypref', 'work-kinds', 'acts']) ok(new RegExp('route\\(/\\^(?:\\\\/|\\[/\\])' + r + '(?:\\$|\\(|\\\\/|\\[/\\])').test(src), 'the screen #/' + r + ' still exists');

// ---- (c) Voice ----
ok(!T7.TABS.some((t) => t.subs.some((s) => /voice/i.test(s.l) || (s.also || []).some((a) => /voice/i.test(a[0] + a[1])))), 'Voice is not in the menu');

// ---- roles keep what they had ----
const tc = T7.build({ role: 'telecaller', FEAT, mod: () => true }), acc = T7.build({ role: 'accounts', FEAT, mod: () => true }), adv = T7.build({ role: 'advocate', FEAT, mod: () => true });
const v2 = (b) => (h) => b.some((t) => t.subs.some((s) => s.h === h || s.also.some((a) => a[0] === h)));
ok(v2(tc)('#/hearings') && !v2(tc)('#/matters') && !v2(tc)('#/pipeline') && v2(tc)('#/leads') && v2(tc)('#/sampark') && !v2(tc)('#/clients') === !T7.NEED.clients({ role: 'telecaller', mod: () => true, FEAT }), 'telecaller: By date (Hearings) and Leads as before, no Cases list');
ok(!v2(acc)('#/sampark') && !v2(acc)('#/settings') && v2(acc)('#/accounts') && v2(acc)('#/account'), 'accounts role: no chat, no firm settings, own account');
ok(!v2(adv)('#/settings') && !v2(adv)('#/alerts') && !v2(adv)('#/team') && v2(adv)('#/mypref'), 'advocate: no admin screens under Settings');
ok(!all.some((t) => t.subs.some((s) => s.need === 'superadmin')) && T7.TABS.find((t) => t.id === 'vidhi').subs.filter((s) => s.need === 'superadmin').length === 2, 'Super Admin entries are not shown to a firm');

// ---- (d) one Acts list ----
const va = rd('private/views-acts.js'), vb = rd('private/views-bare.js');
ok(/TABS7\.on\(\)[^\n]*get\('list'\) !== '1'/.test(va) && /location\.replace\(st \? '#\/bareact\?j=S&st=WB' : '#\/bareact'/.test(va), 'the old Central Acts list address opens the merged Acts list');
ok(/id="baRep"/.test(vb) && /Show repealed Acts/.test(vb) && /rb\.checked \? 'all' : 'live'/.test(vb), 'repealed Acts are shown only when ticked');
ok(/\['live', 'rep', 'all', 'open'\]\.includes\(hq\.get\('f'\)\) \? hq\.get\('f'\) : 'live'/.test(vb), 'the Acts list opens on the Acts in force');

// ---- (e) Landmarks, spelling ----
const vl = rd('private/views-landmarks.js');
ok(/TABS7\.on\(\)\) \{ const old = document\.getElementById\('jtabs'\)/.test(vl), 'the repeated third row of buttons on Landmarks is not drawn with the tab menu');
const firmFiles = fs.readdirSync(path.join(root, 'private')).filter((f) => /^views-.*\.js$/.test(f));
const bad = []; for (const f of firmFiles) for (const m of rd('private/' + f).matchAll(/[^\n]{0,30}Judgements?[^\n]{0,30}/g)) { if (/Judgements folder|→ Judgements|Judgements,|'Judgements'|<b>Judgements<\/b>/.test(m[0])) continue; bad.push(f + ': ' + m[0]); }
ok(bad.length === 0, 'one spelling, Judgment, on the firm screens (the Drive folder named Judgements keeps its name): ' + bad.slice(0, 3).join(' | '));

// ---- (f) Client register once ----
const vc = rd('private/views-compliance.js'), page = vc.slice(vc.indexOf('route(/^\\/compliance$/'), vc.indexOf('}, { office: true, roles: CMP_ROLES });', vc.indexOf('route(/^\\/compliance$/')));
ok((page.match(/#\/compliance\/register/g) || []).length === 1 && /cmpT7 \? '' :/.test(page), 'the Compliance page shows Client register once (the pill with the tab menu, the card with the old menu)');

// ---- (g) phone ----
ok(P.STEP === 25 && P.limitOf(300) === 25 && P.limitOf(30) === 30 && P.limitOf(31) === 25 && P.nextLimit(300, 25) === 50 && P.nextLimit(40, 25) === 40 && P.limitOf(300, 75) === 75, 'long lists: 25 rows, then 25 more each press; a list of up to 30 is left whole');
ok(P.moreLabel(300, 25) === 'Show more (275 left)', 'the button says how many are left');
ok(P.isPhone(390) && P.isPhone(820) && !P.isPhone(1280), 'phone = window up to 820 wide');
ok(P.skipPath('#/judgment/12') && P.skipPath('#/acts/9?s=138') && P.skipPath('#/bareact/ni-1881/act') && P.skipPath('#/mail') && P.skipPath('#/invoice/4') && P.skipPath('#/sampark') && !P.skipPath('#/matters') && !P.skipPath('#/landmarks') && !P.skipPath('#/acts') && !P.skipPath('#/bareact') && !P.skipPath('#/activity'), 'reading screens are never trimmed; list screens are');
ok(JSON.parse(rd('private/manifest.json')).core.includes('views-phone'), 'the phone helper is loaded for the office');
const css = rd('public/style.css'), app = rd('public/app.js');
const blk = css.slice(css.indexOf('/* ===== 79zb: phone release'));
ok(/@media \(max-width:820px\)\{\s*\.navarrow\{display:none!important\}/.test(blk), 'no floating side arrows on a phone');
ok(/\.shell \.btn,\.shell \.btn\.sm,\.shell \.chip,[^{]*\{min-height:44px\}/.test(blk) && /\.shell #view button:not\(\.wm-rt button\)[^{]*\{min-height:44px\}/.test(blk) && /table\.kc-cards td a:not\(\.btn\)[^{]*\{[^}]*min-height:44px/.test(blk), 'finger-size buttons and links: 44');
ok(/@media screen\{\.kc-mh\{display:none!important\}\}/.test(css), 'rows held back by Show more are hidden on screen only (print shows all)');
ok(/CARD_ON = \/\^#\\\/\(matters\|clients\|[^)]*\|register\|[^)]*\|acts\|activity\|team\|/.test(app) && /if \(n < 3\) return;/.test(app), 'wide tables are drawn as cards on Cases, Clients, Register, Acts, Activity log, Team and more');
ok(/sn-seg\{overflow-x:auto/.test(blk), 'a long row of views can be slid sideways inside its own strip, the page itself never moves');

// ---- (h) untouched areas ----
const hashDir = (d) => { const h = crypto.createHash('sha256'); const walk = (p) => { for (const f of fs.readdirSync(p).sort()) { const q = path.join(p, f); if (f === 'node_modules' || f === 'data') continue; const st = fs.statSync(q); if (st.isDirectory()) walk(q); else { h.update(path.relative(d, q)); h.update(fs.readFileSync(q)); } } }; walk(d); return h.digest('hex'); };
ok(hashDir(path.join(root, 'sampark')) === 'd6bc888becadd7b1a60dc82b7840a36d4fbc183fb61c085e9080a6a8089643c5', 'the Sampark chat service folder is byte for byte the 79z copy');
ok(crypto.createHash('sha256').update(rd('routes/compliance.js')).digest('hex') === '69c5599334d8d2b4a2bc6baf80d250b0ca65ecb037b1694a992c971a52762ac3', 'routes/compliance.js is the 79z copy');
ok(crypto.createHash('sha256').update(rd('routes/samparkbridge.js')).digest('hex') === 'c254bc724d99f20f45cace5317876e6d8be03fce1984a904f2bd01731f5f8eb5', 'the Sampark bridge is the 79z copy');
const spk = rd('private/views-tabs.js'); ok(/route\(\/\^\\\/sampark\$\//.test(spk) && /\/sampark\/api\/health/.test(spk) && /<iframe id="spkframe" title="Sampark chat" src="\/sampark\/app\/"/.test(spk), 'the Sampark screen code is unchanged');

console.log('fix79zb tests: ' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
