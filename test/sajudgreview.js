'use strict';
// 79q: the Super Admin screens Judgment review (#/review, #/review?held=N) and Benchmark questions (#/benchmark) draw without a script error
// for empty and busy data, wire their buttons, show IST times and never a key or a token.
const fs = require('fs'), vm = require('vm'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '..', 'private', 'sa-judgreview.js'), 'utf8');
let ok = 0, bad = 0; const t = (c, m) => { if (c) { ok++; } else { bad++; console.log('FAIL', m); } };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// a tiny page: elements are found by the attributes and ids written in the last view()
function page(out) {
  const mk = (attrs) => ({ dataset: Object.fromEntries(Object.entries(attrs).filter(([k]) => k.startsWith('data-')).map(([k, v]) => [k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v])), value: attrs.value || '', onclick: null, onsubmit: null });
  const els = new Map();
  const all = (sel) => { const m = /^\[(data-[a-z-]+)\]$/.exec(sel); if (!m) return []; const key = sel + '|' + out.n; if (!els.has(key)) els.set(key, [...out.html.matchAll(new RegExp('<[a-z]+[^>]*\\s' + m[1] + '="([^"]*)"[^>]*>', 'g'))].map((x) => mk(Object.fromEntries([...x[0].matchAll(/([a-z-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]))))); return els.get(key); };
  const one = (sel) => { const m = /^#([A-Za-z]+)$/.exec(sel); if (!m || !new RegExp('id="' + m[1] + '"').test(out.html)) return null; const key = sel + '|' + out.n; if (!els.has(key)) els.set(key, mk({})); return els.get(key); };
  return { querySelectorAll: all, querySelector: one };
}
async function draw(hashPath, params, data, sureAnswer) {
  const out = { html: '', n: 0, routes: [], calls: [], toasts: [], asks: [], went: 0 };
  const call = (m) => async (u, b) => { out.calls.push([m, u, b]); const d = data[m + ' ' + u] !== undefined ? data[m + ' ' + u] : data[u]; if (d instanceof Error) throw d; return d === undefined ? { ok: true } : d; };
  const ctx = { esc, console, Date, Promise, Number, String, encodeURIComponent, location: { hash: '#' + hashPath },
    pill: (x, k = '') => `<span class="pill ${k}">${esc(x)}</span>`, toast: (m, b) => out.toasts.push([m, !!b]), go: () => { out.went++; }, sure: () => sureAnswer !== false,
    ask: (title, fields, okLabel, fn) => { out.asks.push({ title, fields, okLabel, fn }); },
    route: (re, fn) => out.routes.push({ re, fn }), view: (h) => { out.html = h; out.n++; },
    GET: call('GET'), POST: call('POST'), PUT: call('PUT'), DEL: call('DELETE') };
  ctx.document = page(out);
  vm.createContext(ctx); vm.runInContext(code, ctx);
  const r = out.routes.find((x) => x.re.test(hashPath)); t(!!r, 'route registered for ' + hashPath);
  await r.fn([], new URLSearchParams(params || '')); out.ctx = ctx; return out;
}
const ENG = { order: ['gemini', 'anthropic'], active: 'gemini', line: 'Gemini is reviewing.', engines: [{ id: 'gemini', name: 'Gemini', key: true, exhausted: false, restore_at: null, active: true }, { id: 'anthropic', name: 'Claude', key: false, exhausted: false, restore_at: null, active: false }] };
const ENG_OUT = { order: ['gemini', 'anthropic'], active: 'anthropic', line: 'Gemini has used up its limit; Claude is reviewing until Gemini resumes at 24 Dec, 13:31 IST.', engines: [{ id: 'gemini', name: 'Gemini', key: true, exhausted: true, restore_at: '2026-12-24T08:01:00.000Z', active: false }, { id: 'anthropic', name: 'Claude', key: true, exhausted: false, restore_at: null, active: true }] };
(async () => {
  // ----- Judgment review, nothing held
  let o = await draw('/review', '', { '/api/platform/review/engine': ENG, '/api/platform/review/ask-mode': { ask_mode: 'quotes' }, '/api/judgheld?status=held': { status: 'held', items: [], held: 0, confirmed: 0 } });
  t(/Judgment review/.test(o.html) && /Gemini is reviewing\./.test(o.html) && /Nothing is held for review/.test(o.html) && /Held \(0\)/.test(o.html), 'empty: status line and an honest empty list');
  t(/data-jr-ask="quotes" aria-pressed="true"/.test(o.html) && /data-jr-ask="full" aria-pressed="false"/.test(o.html) && /Passages only \(default\)/.test(o.html), 'Ask mode toggle shows quotes as the default, pressed');
  t(/key saved/.test(o.html) && /no key saved/.test(o.html) && !/sk-|AIza|token/i.test(o.html) && !/type="password"/.test(o.html), 'keys shown only as saved or not; no key box, no token');
  t(/never hidden|still see its text/.test(o.html), 'the screen says the text stays visible');
  // buttons: Ask mode, limit used up, swap
  await o.ctx.document.querySelectorAll('[data-jr-ask]')[1].onclick();
  t(o.calls.some((c) => c[0] === 'PUT' && c[1] === '/api/platform/review/ask-mode' && c[2].ask_mode === 'full') && o.went === 1, 'Full note button saves ask_mode full');
  await o.ctx.document.querySelectorAll('[data-jr-out]')[0].onclick();
  t(o.calls.some((c) => c[0] === 'POST' && c[1] === '/api/platform/review/engine/limit' && c[2].provider === 'gemini' && !c[2].clear), 'Limit used up button marks that engine');
  await o.ctx.document.querySelector('#jrswap').onclick();
  t(o.calls.some((c) => c[0] === 'PUT' && c[1] === '/api/platform/review/engine' && c[2].order.join(',') === 'anthropic,gemini'), 'Swap the order sends the reversed order');
  // ----- busy: Gemini out, two held
  o = await draw('/review', '', { '/api/platform/review/engine': ENG_OUT, '/api/platform/review/ask-mode': { ask_mode: 'full' }, '/api/judgheld?status=held': { status: 'held', held: 2, confirmed: 5, items: [
    { id: 9, doc_id: 'SC-2026-0300', court: 'SC', ref: '4411', title: 'Ram v. <State>', checks: 'hash_mismatch,page_count', status: 'held', times: 2, flagged_at: '2026-12-23 01:00:00' },
    { id: 8, doc_id: 'CalHC-2026-0100', court: 'CalHC', ref: '', title: '', checks: '', status: 'held', times: 1, flagged_at: '2026-12-22 10:00:00' }] } });
  t(/Claude is reviewing until Gemini resumes/.test(o.html) && /limit used up/.test(o.html) && /reviewing now/.test(o.html) && /resumes 24 Dec, 13:31 IST/.test(o.html), 'takeover: status line, states and the restore time in IST');
  t(/data-jr-clear="gemini"/.test(o.html) && !/data-jr-out="gemini"/.test(o.html), 'an engine that is out gets the "Limit is back" button');
  t(/Held \(2\)/.test(o.html) && /Confirmed \(5\)/.test(o.html) && /href="#\/review\?held=9"/.test(o.html) && /Ram v\. &lt;State&gt;/.test(o.html) && /hash mismatch/.test(o.html) && /check not named/.test(o.html) && /CalHC-2026-0100/.test(o.html), 'held rows: escaped title, failed checks, open link');
  t(/23 Dec, 06:30 IST/.test(o.html), 'flagged time in IST');
  await o.ctx.document.querySelectorAll('[data-jr-clear]')[0].onclick();
  t(o.calls.some((c) => c[0] === 'POST' && c[2] && c[2].provider === 'gemini' && c[2].clear === true), 'Limit is back clears the mark');
  o = await draw('/review', 'status=confirmed', { '/api/platform/review/engine': ENG, '/api/platform/review/ask-mode': { ask_mode: 'quotes' }, '/api/judgheld?status=confirmed': { status: 'confirmed', items: [], held: 0, confirmed: 0 } });
  t(o.calls.some((c) => c[1] === '/api/judgheld?status=confirmed') && /Nothing here yet/.test(o.html), 'Confirmed tab asks for confirmed items');
  // ----- one held item
  const ITEM = { item: { id: 9, doc_id: 'SC-2026-0300', court: 'SC', ref: '4411', title: 'Ram v. State', checks: 'hash_mismatch', note: 'text differs on page 3', status: 'held', times: 2, flagged_at: '2026-12-23 01:00:00', reviewed_at: '2026-12-23 02:00:00', reviewed_by_name: 'Office', review_note: 'page 3 pending' }, ledger: { doc_id: 'SC-2026-0300', stage: 'LIVE', tier: 'B', updated_at: '2026-12-23 01:30:00' }, open: '#/judgment/4411' };
  o = await draw('/review', 'held=9', { '/api/judgheld/9': ITEM });
  t(/Ram v\. State/.test(o.html) && /held for review/.test(o.html) && /hash mismatch/.test(o.html) && /text differs on page 3/.test(o.html) && /stage LIVE/.test(o.html) && /href="#\/judgment\/4411"/.test(o.html), 'open one: what failed, the ledger stage and the link to the text');
  t(/Confirm: text is correct, clear the flag/.test(o.html) && /Keep held/.test(o.html) && /Its text is never hidden/.test(o.html) && /Last looked at 23 Dec, 07:30 IST by Office: page 3 pending/.test(o.html), 'Confirm and Keep held buttons; last look shown');
  o.ctx.document.querySelector('#jrnote').value = 'matched';
  await o.ctx.document.querySelector('#jrok').onclick();
  t(o.calls.some((c) => c[0] === 'POST' && c[1] === '/api/judgheld/9/confirm' && c[2].note === 'matched') && o.ctx.location.hash === '#/review', 'Confirm posts the note and returns to the list');
  o = await draw('/review', 'held=9', { '/api/judgheld/9': ITEM });
  await o.ctx.document.querySelector('#jrkeep').onclick();
  t(o.calls.some((c) => c[0] === 'POST' && c[1] === '/api/judgheld/9/keep'), 'Keep held posts to keep');
  o = await draw('/review', 'held=9', { '/api/judgheld/9': { item: Object.assign({}, ITEM.item, { ref: '', reviewed_at: null }), ledger: null, open: '' } });
  t(/Save the judgment number/.test(o.html) && !/Open the judgment/.test(o.html), 'no library number: asks for it, no dead link');
  o = await draw('/review', 'held=77', { '/api/judgheld/77': new Error('Not found') });
  t(/Not found/.test(o.html) && /Back to the list/.test(o.html), 'an error is shown, not a blank page');
  o = await draw('/review', '', { '/api/platform/review/engine': new Error('Forbidden'), '/api/platform/review/ask-mode': { ask_mode: 'quotes' }, '/api/judgheld?status=held': { items: [], held: 0, confirmed: 0 } });
  t(/Forbidden/.test(o.html), 'list error shown');

  // ----- Benchmark questions
  o = await draw('/benchmark', '', { '/api/platform/benchmark': { items: [], count: 0, target: 220 } });
  t(/Benchmark questions/.test(o.html) && /0 of 220 questions/.test(o.html) && /No question yet/.test(o.html) && /id="jbimp"/.test(o.html) && /export\?fmt=json/.test(o.html) && /export\?fmt=txt/.test(o.html), 'empty: count, import box and both exports');
  o.ctx.document.querySelector('#jbadd').onclick();
  t(o.asks.length === 1 && o.asks[0].fields.map((f) => f.name).join(',') === 'question,expect,tag' && o.asks[0].fields[0].required, 'Add opens the form');
  await o.asks[0].fn({ question: 'Q one two', expect: '', tag: '' });
  t(o.calls.some((c) => c[0] === 'POST' && c[1] === '/api/platform/benchmark' && c[2].question === 'Q one two'), 'Add saves the question');
  const ITEMS = [{ id: 5, pos: 1, question: 'Is <b>bail</b> a right?', expect: 'bail is the rule', tag: 'bail' }, { id: 7, pos: 2, question: 'Maneka Gandhi', expect: '', tag: '' }, { id: 6, pos: 3, question: 'Article 21', expect: '', tag: 'constitution' }];
  o = await draw('/benchmark', '', { '/api/platform/benchmark': { items: ITEMS, count: 3, target: 220 } });
  t(/3 of 220 questions/.test(o.html) && /Is &lt;b&gt;bail&lt;\/b&gt; a right\?/.test(o.html) && /Expected: bail is the rule/.test(o.html) && (o.html.match(/data-jb-edit=/g) || []).length === 3 && (o.html.match(/data-jb-del=/g) || []).length === 3, 'list: escaped question, expected answer, Edit and Delete on every row');
  t(/data-jb-up="5" data-pos="1" aria-label="Move up" disabled/.test(o.html) && /data-jb-down="6" data-pos="3" aria-label="Move down" disabled/.test(o.html), 'first cannot go up, last cannot go down');
  await o.ctx.document.querySelectorAll('[data-jb-down]')[0].onclick();
  t(o.calls.some((c) => c[0] === 'POST' && c[1] === '/api/platform/benchmark/5/move' && c[2].to === 2), 'Move down posts the next place');
  await o.ctx.document.querySelectorAll('[data-jb-up]')[2].onclick();
  t(o.calls.some((c) => c[1] === '/api/platform/benchmark/6/move' && c[2].to === 2), 'Move up posts the place before');
  o.ctx.document.querySelectorAll('[data-jb-edit]')[1].onclick();
  t(o.asks[0].title === 'Edit question 2' && o.asks[0].fields[0].value === 'Maneka Gandhi', 'Edit opens the form filled in');
  await o.asks[0].fn({ question: 'Maneka Gandhi v. Union', expect: '', tag: 'party' });
  t(o.calls.some((c) => c[0] === 'PUT' && c[1] === '/api/platform/benchmark/7' && c[2].tag === 'party'), 'Edit saves');
  await o.ctx.document.querySelectorAll('[data-jb-del]')[2].onclick();
  t(o.calls.some((c) => c[0] === 'DELETE' && c[1] === '/api/platform/benchmark/6'), 'Delete asks and deletes');
  const o2 = await draw('/benchmark', '', { '/api/platform/benchmark': { items: ITEMS, count: 3, target: 220 } }, false);
  await o2.ctx.document.querySelectorAll('[data-jb-del]')[0].onclick();
  t(!o2.calls.some((c) => c[0] === 'DELETE'), 'Delete does nothing when the question "sure?" is answered No');
  // import
  const form = { preventDefault() {}, target: { elements: { text: { value: 'one question here\nanother question' }, replace: { checked: false } } } };
  await o.ctx.document.querySelector('#jbimp').onsubmit(form);
  t(o.calls.some((c) => c[0] === 'POST' && c[1] === '/api/platform/benchmark/import' && c[2].replace === false && /another question/.test(c[2].text)), 'Import posts the text');
  await o2.ctx.document.querySelector('#jbimp').onsubmit({ preventDefault() {}, target: { elements: { text: { value: 'x y z' }, replace: { checked: true } } } });
  t(!o2.calls.some((c) => c[1] === '/api/platform/benchmark/import'), 'Replace needs a Yes first');
  o = await draw('/benchmark', '', { '/api/platform/benchmark': { items: Array.from({ length: 220 }, (_, i) => ({ id: i + 1, pos: i + 1, question: 'Q ' + (i + 1), expect: '', tag: '' })), count: 220, target: 220 } });
  t(/pill ok">220 of 220 questions/.test(o.html), '220 of 220 shows as complete');
  // the menu and the whitelist know both screens
  const appjs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  t(/\['#\/review', 'Judgment review'\]/.test(appjs) && /\['#\/benchmark', 'Benchmark questions'\]/.test(appjs) && (appjs.match(/\|ledger\|review\|benchmark\|master\|/g) || []).length === 2, 'both screens are in the Super Admin menu and in both whitelists');
  t(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'private', 'manifest.json'), 'utf8')).sa.includes('sa-judgreview') && !JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'private', 'manifest.json'), 'utf8')).core.includes('sa-judgreview'), 'the screen is in the Super Admin bundle only');
  t(!/#[0-9a-fA-F]{3,6}\b|rgb\(/.test(code), 'no hard-coded colours: design tokens and shared classes only');
  console.log('sajudgreview: ' + ok + ' passed, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('ERROR', e); process.exit(1); });
