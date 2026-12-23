'use strict';
// Release 79k: the 7-tab shell is switched on for every firm once; the Super Admin can still switch back and the migration never runs again.
const fs = require('fs'), path = require('path');
const sa = fs.readFileSync(path.join(__dirname, '..', 'routes', 'superadmin.js'), 'utf8');
const tabs = fs.readFileSync(path.join(__dirname, '..', 'private', 'views-tabs.js'), 'utf8');
let ok = 0, bad = 0; const t = (c, m) => { if (c) ok++; else { bad++; console.log('FAIL', m); } };
const i = sa.indexOf("if (AI.getS(0, 'mig_shell_79k'"), line = sa.slice(i, sa.indexOf('\n', i));
t(i > 0, 'migration present');
t(/!== '1'/.test(line) && /setS\(0, 'ui_shell', 'tabs7'\)/.test(line) && /setS\(0, 'mig_shell_79k', '1'\)/.test(line), 'sets tabs7 once and marks itself done');
// run the guarded statement against a fake settings store
const store = {}; const AI = { getS: (t0, k, d) => (k in store ? store[k] : d), setS: (t0, k, v) => { store[k] = v; } };
const run = () => new Function('AI', line.trim().replace(/^if \(/, 'if (').replace(/\/\/.*$/, ''))(AI);
run(); t(store.ui_shell === 'tabs7' && store.mig_shell_79k === '1', 'first boot switches to 7 tabs');
store.ui_shell = 'sections'; run(); t(store.ui_shell === 'sections', 'a later boot leaves the Super Admin choice alone');
t(!/soon\/anuvad|soon\/shulk/.test(tabs), 'the two coming-soon stubs are hidden');
console.log('shellmig: ' + ok + ' passed, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
