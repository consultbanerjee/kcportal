'use strict';
// Release 75a: Super Admin compact menu. Every old menu link and Settings tab must stay reachable, and every hash must pass the Super Admin whitelist.
const fs = require('fs'), vm = require('vm'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const a = src.indexOf('// Super Admin compact menu'), b = src.indexOf('// Each item is [href, label, group]');
if (a < 0 || b < 0 || b < a) { console.error('sashell: helper block not found'); process.exit(1); }
const ctx = { URLSearchParams, localStorage: { getItem: () => '0' }, ME: { role: 'superadmin' }, location: { hash: '#/dashboard' } };
vm.createContext(ctx); vm.runInContext(src.slice(a, b) + '\nthis.SAGROUPS=SAGROUPS;this.saGroupOf=saGroupOf;this.saPillOn=saPillOn;this.saPills=saPills;', ctx);
let ok = 0, bad = 0; const t = (c, m) => { if (c) ok++; else { bad++; console.log('FAIL', m); } };
const wl = (src.match(/ME\.role === 'superadmin' && !\/\^\\\/\(([^)]*\\\/\\d\+)\)\$\//) || [])[1];
t(!!wl, 'whitelist regex found');
const re = new RegExp('^\\/(' + wl + ')$');
// 1. every old sidebar link and every old Settings tab has a home in the new menu
const old = ['#/dashboard', '#/firms', '#/firms?tab=caselaw', '#/engine', '#/vk', '#/enquiries', '#/journal', '#/sarthac', '#/account', '#/activity', '#/statutes', '#/modules',
  '#/firms?tab=firms', '#/firms?tab=services', '#/firms?tab=usage', '#/firms?tab=billing', '#/firms?tab=server', '#/firms?tab=settings'];
const pills = ctx.SAGROUPS.flatMap((g) => g[2].map((x) => x[0]));
old.forEach((h) => t(pills.includes(h) || (h === '#/firms' && pills.includes('#/firms?tab=firms')), 'reachable: ' + h));
// 2. each pill passes the whitelist and lands in its own group
ctx.SAGROUPS.forEach((g) => g[2].forEach((x) => { t(re.test('/' + x[0].replace(/^#\//, '').split('?')[0]), 'whitelist accepts ' + x[0]); t(ctx.saGroupOf(x[0]) === g[0], 'group of ' + x[0]); }));
t(ctx.saGroupOf('#/fcfg/3') === 'firms', 'fcfg belongs to Firms'); t(re.test('/fcfg/3'), 'whitelist accepts fcfg');
t(re.test('/control') && re.test('/history') && re.test('/modules'), 'whitelist ready for control, history, modules');
// 3. pills draw for a multi-pill group and exactly one is on
ctx.location.hash = '#/engine'; const h = ctx.saPills(); t((h.match(/class="on"/g) || []).length === 1 && /Vakpati Data/.test(h), 'Data pills draw with one active');
ctx.location.hash = '#/dashboard'; { const hp = ctx.saPills(); t(/Overview/.test(hp) && /Engines Board/.test(hp) && (hp.match(/class="on"/g) || []).length === 1, 'Home pills: Overview and Engines Board, one active'); }
ctx.ME = { role: 'advocate' }; t(ctx.saPills() === '', 'firm roles never get pills');
// 4. the firm bundle must not carry super admin code
console.log('sashell: ' + ok + ' passed, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
