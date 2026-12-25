'use strict';
/* ===== COMPLIANCE (parartha): landing page with areas (79t) and the client register (79s) =====
   #/compliance = areas; #/compliance/area/x = one area; #/compliance/register = one screen with six views (Board, Register, Clients, Staff, Calendar, Library) and a page per client.
   All dates are India-time dates sent by the server; "today" is the server value, never the browser clock. */
const CMP_ROLES = ['admin', 'advocate', 'staff'];
const CMP_TABS = [['board', 'Board'], ['register', 'Register'], ['clients', 'Clients'], ['staff', 'Staff'], ['calendar', 'Calendar'], ['library', 'Library']];
const CMP_ST = { pending: ['Pending', 'warn'], progress: ['In progress', ''], filed: ['Filed', 'ok'], na: ['Not applicable', ''] };
// name: English first; with the EN | भा switch on Indian names the heading follows the section name like every other section
const cmpName = () => (typeof uiLang === 'function' && uiLang() === 'bh' ? '<span lang="hi">परार्थ</span> <small class="mute" style="font-size:.5em;font-weight:400">Compliance</small>' : 'Compliance');
const cmpHead = (tab) => `<div class="row sp"><h1 style="margin-bottom:0">${cmpName()} <small class="mute" style="font-size:.5em;font-weight:400;letter-spacing:.02em">Client register</small></h1><span class="row noprint"><a class="btn sm ghost" href="#/compliance">All areas</a><button class="btn sm gold" id="cmpAdd">Add compliance</button></span></div>
  <nav class="tabs noprint">${CMP_TABS.map(([k, l]) => `<a href="#/compliance/register?tab=${k}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</nav>`;
const cmpDue = (r) => `${dt(r.due_date)}${r.overdue ? ' ' + pill('overdue', 'bad') : ''}`;
const cmpSt = (r) => pill(CMP_ST[r.status][0], CMP_ST[r.status][1]);
const cmpOpen = (r) => r.status === 'pending' || r.status === 'progress';
const cmpQs = (o) => Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');

// one table of items; withClient = show the client column
function cmpTable(rows, D, withClient) {
  if (!rows.length) return '<p class="mute">Nothing here.</p>';
  return `<div class="tw"><table class="tbl"><tr><th>Due</th>${withClient ? '<th>Client</th>' : ''}<th>Compliance</th><th>Period</th><th>Status</th><th>Assigned to</th><th>Action</th></tr>${rows.map((r) => `<tr>
    <td>${cmpDue(r)}</td>${withClient ? `<td><a href="#/compliance/client/${r.client_id}">${esc(r.client)}</a></td>` : ''}
    <td><b>${esc(r.title)}</b><div class="mute">${esc([r.authority, r.frequency].filter(Boolean).join(' · '))}${r.ack_no ? ' · Ack. ' + esc(r.ack_no) : ''}${r.filed_date ? ' · filed ' + dt(r.filed_date) : ''}</div>${r.notes ? `<div class="mute">${esc(r.notes)}</div>` : ''}</td>
    <td>${esc(r.period || '—')}</td><td>${cmpSt(r)}</td><td>${esc(r.assignee || '—')}</td>
    <td><span class="row noprint">${cmpOpen(r) ? `<button class="btn sm" data-cf="${r.id}">Filed</button>` : ''}<button class="btn sm ghost" data-cs="${r.id}">Status</button><button class="btn sm ghost" data-ce="${r.id}">Edit</button>${D.can_lead ? `<button class="btn sm ghost" data-cd="${r.id}">Remove</button>` : ''}</span></td></tr>`).join('')}</table></div>`;
}
async function cmpStaff() { return (await GET('/api/users')).filter((u) => u.active).map((u) => [u.id, u.name]); }
async function cmpClients() { return (await GET('/api/clients')).map((c) => [c.id, c.name]); }
function cmpFields(D, staff, v) {
  return [
    { name: 'title', label: 'Compliance', required: true, value: v.title || '', ph: 'e.g. Annual return' },
    { name: 'authority', label: 'Authority or Act', value: v.authority || '' },
    { name: 'category', label: 'Category', type: 'select', value: v.category || 'Other', options: D.categories },
    { name: 'frequency', label: 'Falls due', type: 'select', value: v.frequency || 'one-time', options: D.frequencies },
    { name: 'due_date', label: 'Due date', type: 'date', required: true, value: v.due_date || '' },
    { name: 'period', label: 'Period', value: v.period || '', hint: 'Left blank, the period is worked out from the due date.' },
    { name: 'assigned_to', label: 'Assigned to', type: 'select', value: v.assigned_to || '', options: [['', 'Nobody yet'], ...staff] },
    { name: 'remind_days', label: 'Remind the assignee this many days before the due date', type: 'number', value: v.remind_days == null ? 3 : v.remind_days },
    { name: 'notes', label: 'Notes', type: 'textarea', value: v.notes || '' },
  ];
}
async function cmpAddDialog(D, clientId) {
  const [staff, clients] = await Promise.all([cmpStaff(), clientId ? [] : cmpClients()]);
  const first = clientId ? [] : [{ name: 'client_id', label: 'Client', type: 'select', required: true, options: [['', 'Choose a client'], ...clients] }];
  ask('Add compliance', [...first, ...cmpFields(D, staff, {})], 'Add', async (v) => { await POST('/api/compliance/items', { ...v, client_id: clientId || v.client_id }); toast('Compliance added.'); go(); }, true);
}
// buttons inside any item table
function cmpWire(rows, D, clientId) {
  const by = Object.fromEntries(rows.map((r) => [String(r.id), r]));
  const add = $('#cmpAdd'); if (add) add.onclick = () => cmpAddDialog(D, clientId);
  $$('[data-cf]').forEach((b) => (b.onclick = () => { const r = by[b.dataset.cf];
    ask('Mark as filed: ' + r.title, [{ name: 'filed_date', label: 'Filed on', type: 'date', required: true, value: D.today }, { name: 'ack_no', label: 'Filing or acknowledgement number', value: r.ack_no || '' }, { name: 'notes', label: 'Notes', type: 'textarea', value: r.notes || '' }], 'Mark as filed', async (v) => {
      const x = await POST(`/api/compliance/items/${r.id}/status`, { status: 'filed', ...v });
      toast(x.next ? `Filed. Next period opened: ${x.next.period || 'next'} due ${dt(x.next.due_date)}.` : 'Filed.'); go(); }); }));
  $$('[data-cs]').forEach((b) => (b.onclick = () => { const r = by[b.dataset.cs];
    ask('Status: ' + r.title, [{ name: 'status', label: 'Status', type: 'select', value: r.status, options: Object.entries(CMP_ST).map(([k, x]) => [k, x[0]]) }, { name: 'notes', label: 'Notes', type: 'textarea', value: r.notes || '' }], 'Save', async (v) => {
      const body = { status: v.status, notes: v.notes }; if (v.status === 'filed') body.filed_date = r.filed_date || D.today;
      await POST(`/api/compliance/items/${r.id}/status`, body); go(); }); }));
  $$('[data-ce]').forEach((b) => (b.onclick = async () => { const r = by[b.dataset.ce];
    ask('Edit compliance', cmpFields(D, await cmpStaff(), r), 'Save', async (v) => { await PUT('/api/compliance/items/' + r.id, v); go(); }, true); }));
  $$('[data-cd]').forEach((b) => (b.onclick = async () => { const r = by[b.dataset.cd]; if (!sure(`Remove "${r.title}" (${r.period || dt(r.due_date)}) from the register?`)) return; await DEL('/api/compliance/items/' + r.id); go(); }));
}

/* Compliance areas (79t). One editable list: [short web name, area name]. Change, add or remove rows here; each row gets a card and its own page.
   The compliances of each area will be designed later, so an area page only says so for now. */
const CMP_AREAS = [['tax', 'Tax'], ['gst', 'GST'], ['sez', 'SEZ'], ['medical', 'Medical'], ['company-law', 'Company law (ROC/MCA)'], ['labour', 'Labour'], ['pf-esi', 'Provident fund and ESI'], ['fema', 'FEMA'], ['licences', 'Licences'], ['real-estate', 'Real estate'], ['societies', 'Societies and associations'], ['other', 'Other']];
route(/^\/compliance$/, async () => {
  // 79zb: the Client register link is shown once. With the tab menu it is the pill at the top of this page; with the old menu it is the card below.
  const cmpT7 = typeof TABS7 !== 'undefined' && TABS7.on && TABS7.on();
  view(`<div class="row sp"><h1 style="margin-bottom:0">${cmpName()}</h1></div>
    <div class="card"><h2>Select a compliance area</h2><div class="grid">${CMP_AREAS.map(([k, l]) => `<a class="stat" href="#/compliance/area/${k}"><b style="font-size:15px">${esc(l)}</b><span>Open</span></a>`).join('')}</div></div>
    ${cmpT7 ? '' : '<div class="card"><div class="row sp"><span><b>Client register</b><div class="mute">Board, Register, Clients, Staff, Calendar and Library.</div></span><a class="btn sm" href="#/compliance/register">Open</a></div></div>'}`);
}, { office: true, roles: CMP_ROLES });
route(/^\/compliance\/area\/([a-z0-9-]+)$/, async ([k]) => {
  const a = CMP_AREAS.find((x) => x[0] === k), back = '<p class="noprint"><a class="btn sm ghost" href="#/compliance">Back to all areas</a></p>';
  if (!a) return view(`<h1>${cmpName()}</h1><div class="card"><p>This area was not found.</p></div>${back}`);
  view(`<div class="row sp"><h1 style="margin-bottom:0">${esc(a[1])} <small class="mute" style="font-size:.5em;font-weight:400">Compliance</small></h1></div><div class="card"><p class="mute">Compliances for ${esc(a[1])} will be listed here.</p></div>${back}`);
}, { office: true, roles: CMP_ROLES });

route(/^\/compliance\/register$/, async (m, p) => {
  let tab = p.get('tab') || 'board'; if (!CMP_TABS.some((t) => t[0] === tab)) tab = 'board';
  if (tab === 'library') return cmpLibrary(p);
  const f = { client_id: p.get('client_id') || '', assigned_to: p.get('assigned_to') || '', status: p.get('status') || '', category: p.get('category') || '', q: p.get('q') || '', from: p.get('from') || '', to: p.get('to') || '' };
  const D = await GET('/api/compliance/items' + (tab === 'register' ? '?' + cmpQs(f) : '')), rows = D.rows;
  const open = rows.filter(cmpOpen), mineOnly = p.get('mine') === '1';
  let body = '';
  if (tab === 'board') {
    const mine = mineOnly ? open.filter((r) => r.assigned_to === D.me) : open;
    const od = mine.filter((r) => r.overdue), td = mine.filter((r) => r.due_date === D.today), wk = mine.filter((r) => r.due_date > D.today && r.due_date <= D.week_end);
    const filedM = rows.filter((r) => r.status === 'filed' && String(r.filed_date || '').slice(0, 7) === D.today.slice(0, 7)).length;
    body = `<div class="grid"><a class="stat" href="#/compliance/register?tab=register&status=open&to=${cmpAddDays(D.today, -1)}"><b>${od.length}</b><span>Overdue</span></a><div class="stat"><b>${td.length}</b><span>Due today</span></div><div class="stat"><b>${wk.length}</b><span>Next 7 days</span></div><a class="stat" href="#/compliance/register?tab=register&status=open"><b>${mine.length}</b><span>Open</span></a><a class="stat" href="#/compliance/register?tab=register&status=filed"><b>${filedM}</b><span>Filed this month</span></a></div>
      <p class="noprint"><a href="#/compliance/register?tab=board${mineOnly ? '' : '&mine=1'}" class="btn sm ghost">${mineOnly ? 'Show everyone' : 'Show only mine'}</a></p>
      <div class="card"><h2>Overdue <span class="mute">${od.length}</span></h2>${cmpTable(od, D, true)}</div>
      <div class="card"><h2>Today <span class="mute">${dt(D.today)}</span></h2>${cmpTable(td, D, true)}</div>
      <div class="card"><h2>This week <span class="mute">up to ${dt(D.week_end)}</span></h2>${cmpTable(wk, D, true)}</div>`;
  } else if (tab === 'register') {
    const [staff, clients] = await Promise.all([cmpStaff(), cmpClients()]);
    const sel = (n, opts, v) => `<select name="${n}">${opts.map(([a, b]) => `<option value="${esc(a)}" ${String(a) === String(v) ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select>`;
    body = `<form id="cmpF" class="card noprint"><div class="row" style="flex-wrap:wrap;gap:.5rem;align-items:flex-end">
      <label>Client${sel('client_id', [['', 'All clients'], ...clients], f.client_id)}</label>
      <label>Assigned to${sel('assigned_to', [['', 'Anyone'], ['none', 'Nobody yet'], ...staff], f.assigned_to)}</label>
      <label>Status${sel('status', [['', 'All'], ['open', 'Open (pending or in progress)'], ...D.statuses], f.status)}</label>
      <label>Category${sel('category', [['', 'All'], ...D.categories.map((c) => [c, c])], f.category)}</label>
      <label>Due from<input type="date" name="from" value="${esc(f.from)}"></label><label>Due up to<input type="date" name="to" value="${esc(f.to)}"></label>
      <label>Search<input name="q" value="${esc(f.q)}" placeholder="title, client, number"></label>
      <button class="btn sm">Show</button> <a class="btn sm ghost" href="#/compliance/register?tab=register">Clear</a> <a class="btn sm ghost" href="/api/compliance/export.csv?${esc(cmpQs(f))}" download>Export CSV</a></div></form>
      <div class="card"><h2>Register <span class="mute">${rows.length}</span></h2>${cmpTable(rows, D, true)}</div>`;
  } else if (tab === 'clients' || tab === 'staff') {
    const key = tab === 'clients' ? 'client_id' : 'assigned_to', name = tab === 'clients' ? 'client' : 'assignee', G = {};
    rows.forEach((r) => { const k = r[key] || 0, g = G[k] || (G[k] = { id: k, name: r[name] || 'Nobody yet', open: 0, od: 0, wk: 0, filed: 0, next: '' });
      if (cmpOpen(r)) { g.open++; if (r.overdue) g.od++; else if (r.due_date <= D.week_end) g.wk++; if (!g.next || r.due_date < g.next) g.next = r.due_date; } else if (r.status === 'filed') g.filed++; });
    const list = Object.values(G).sort((a, b) => b.od - a.od || String(a.next || '9').localeCompare(String(b.next || '9')) || a.name.localeCompare(b.name));
    const href = (g) => (tab === 'clients' ? `#/compliance/client/${g.id}` : `#/compliance/register?tab=register&status=open&assigned_to=${g.id || 'none'}`);
    body = `<div class="card"><h2>${tab === 'clients' ? 'By client' : 'By staff'} <span class="mute">${list.length}</span></h2>${list.length ? `<div class="tw"><table class="tbl"><tr><th>${tab === 'clients' ? 'Client' : 'Staff'}</th><th>Open</th><th>Overdue</th><th>Next 7 days</th><th>Next due</th><th>Filed</th></tr>${list.map((g) => `<tr><td><a href="${href(g)}"><b>${esc(g.name)}</b></a></td><td>${g.open}</td><td>${g.od ? pill(String(g.od), 'bad') : '0'}</td><td>${g.wk}</td><td>${g.next ? dt(g.next) : '—'}</td><td>${g.filed}</td></tr>`).join('')}</table></div>` : '<p class="mute">Nothing here yet. Add a compliance, or add a set from the Library.</p>'}</div>`;
  } else {
    const ym = /^\d{4}-\d{2}$/.test(p.get('m') || '') ? p.get('m') : D.today.slice(0, 7), [y, mo] = ym.split('-').map(Number);
    const mv = (n) => { const k = y * 12 + (mo - 1) + n; return Math.floor(k / 12) + '-' + String((k % 12) + 1).padStart(2, '0'); };
    const inM = rows.filter((r) => r.due_date.slice(0, 7) === ym && r.status !== 'na'), days = {};
    inM.forEach((r) => (days[r.due_date] = days[r.due_date] || []).push(r));
    const title = new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const wd = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' });
    body = `<div class="card"><div class="row sp"><h2>${esc(title)} <span class="mute">${inM.length} due</span></h2><span class="row noprint"><a class="btn sm ghost" href="#/compliance/register?tab=calendar&m=${mv(-1)}">Earlier</a><a class="btn sm ghost" href="#/compliance/register?tab=calendar">This month</a><a class="btn sm ghost" href="#/compliance/register?tab=calendar&m=${mv(1)}">Later</a></span></div>
      ${Object.keys(days).sort().map((d) => `<h3 style="margin:.9rem 0 .2rem">${dt(d)} <span class="mute">${wd(d)}${d === D.today ? ' · today' : ''}</span></h3><ul class="list">${days[d].map((r) => `<li><span><b>${esc(r.title)}</b> <span class="mute">${esc(r.period || '')}</span><div class="mute"><a href="#/compliance/client/${r.client_id}">${esc(r.client)}</a>${r.assignee ? ' · ' + esc(r.assignee) : ''}</div></span><span>${cmpSt(r)}${r.overdue ? ' ' + pill('overdue', 'bad') : ''}</span></li>`).join('')}</ul>`).join('') || '<p class="mute">Nothing falls due in this month.</p>'}</div>`;
  }
  view(cmpHead(tab) + body);
  cmpWire(rows, D, 0);
  const F = $('#cmpF'); if (F) F.onsubmit = (e) => { e.preventDefault(); const o = {}; ['client_id', 'assigned_to', 'status', 'category', 'from', 'to', 'q'].forEach((n) => (o[n] = F.elements[n].value.trim())); location.hash = '#/compliance/register?tab=register' + (cmpQs(o) ? '&' + cmpQs(o) : ''); };
}, { office: true, roles: CMP_ROLES });
function cmpAddDays(s, n) { return new Date(Date.parse(s + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); }

// Library: the list each firm keeps of common compliances; tick some and add them to a client in one click
async function cmpLibrary(p) {
  const [L0, staff, clients] = await Promise.all([GET('/api/compliance/templates'), cmpStaff(), cmpClients()]);
  const pre = p.get('client') || '', cats = L0.categories.filter((c) => L0.rows.some((r) => r.category === c));
  const when = (r) => (r.frequency === 'monthly' ? (r.due_day ? 'day ' + r.due_day + ' of each month' : 'monthly') : r.due_dates ? r.frequency + ': ' + r.due_dates : r.frequency);
  view(cmpHead('library') + `<div class="card noprint"><div class="row" style="flex-wrap:wrap;gap:.5rem;align-items:flex-end">
      <label>Add the ticked entries to<select id="cmpLc"><option value="">Choose a client</option>${clients.map(([a, b]) => `<option value="${a}" ${String(a) === pre ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></label>
      <label>Assigned to<select id="cmpLs"><option value="">Nobody yet</option>${staff.map(([a, b]) => `<option value="${a}">${esc(b)}</option>`).join('')}</select></label>
      <button class="btn sm gold" id="cmpLa">Add to client</button>${L0.can_lead ? ' <button class="btn sm ghost" id="cmpLn">New library entry</button>' : ''}</div>
      <p class="mute" style="margin:.5rem 0 0">Each entry carries its usual due dates. The next due date and period are filled in for you and can be changed on the item.</p></div>
    ${cats.map((c) => `<div class="card"><h2>${esc(c)}</h2><ul class="list">${L0.rows.filter((r) => r.category === c).map((r) => `<li><label class="chk" style="flex:1"><input type="checkbox" data-lt="${r.id}"> <span><b>${esc(r.title)}</b><div class="mute">${esc([r.authority, when(r)].filter(Boolean).join(' · '))}${r.next_due ? ' · next due ' + dt(r.next_due) + (r.next_period ? ' (' + esc(r.next_period) + ')' : '') : ''}</div></span></label>${L0.can_lead ? `<span class="row noprint"><button class="btn sm ghost" data-le="${r.id}">Edit</button><button class="btn sm ghost" data-ld="${r.id}">Remove</button></span>` : ''}</li>`).join('')}</ul></div>`).join('')}`);
  const D = { categories: L0.categories, frequencies: L0.frequencies, today: L0.today };
  $('#cmpAdd').onclick = () => cmpAddDialog(D, 0);
  $('#cmpLa').onclick = async () => {
    const ids = $$('[data-lt]').filter((x) => x.checked).map((x) => +x.dataset.lt), c = $('#cmpLc').value;
    if (!c) return toast('Choose a client first.', true); if (!ids.length) return toast('Tick at least one entry.', true);
    const r = await POST('/api/compliance/apply', { client_id: +c, template_ids: ids, assigned_to: $('#cmpLs').value || null });
    toast(`${r.added} added${r.skipped.length ? '; left out: ' + r.skipped.join(', ') : ''}.`); location.hash = '#/compliance/client/' + c;
  };
  const tf = (v) => [
    { name: 'title', label: 'Compliance', required: true, value: v.title || '' }, { name: 'authority', label: 'Authority or Act', value: v.authority || '' },
    { name: 'category', label: 'Category', type: 'select', value: v.category || 'Other', options: L0.categories }, { name: 'frequency', label: 'Falls due', type: 'select', value: v.frequency || 'yearly', options: L0.frequencies },
    { name: 'due_day', label: 'Monthly: day of the month', type: 'number', value: v.due_day || '' },
    { name: 'due_dates', label: 'Other frequencies: due dates each year, as day-month', value: v.due_dates || '', ph: '31-07, 31-10, 31-01, 31-05' },
    { name: 'pmode', label: 'The period is', type: 'select', value: v.pmode || 'prev', options: [['prev', 'the one that ended before the due date'], ['cur', 'the one in which the due date falls']] }];
  const ln = $('#cmpLn'); if (ln) ln.onclick = () => ask('New library entry', tf({}), 'Add', async (v) => { await POST('/api/compliance/templates', v); go(); }, true);
  $$('[data-le]').forEach((b) => (b.onclick = () => { const r = L0.rows.find((x) => x.id === +b.dataset.le); ask('Edit library entry', tf(r), 'Save', async (v) => { await PUT('/api/compliance/templates/' + r.id, v); go(); }, true); }));
  $$('[data-ld]').forEach((b) => (b.onclick = async () => { const r = L0.rows.find((x) => x.id === +b.dataset.ld); if (!sure(`Remove "${r.title}" from the library? Items already added to clients stay.`)) return; await DEL('/api/compliance/templates/' + r.id); go(); }));
}

// one client: every compliance of the client and the steps recorded for it
route(/^\/compliance\/client\/(\d+)$/, async ([id]) => {
  const [C, D] = await Promise.all([GET('/api/compliance/clients/' + id), GET('/api/compliance/items?client_id=' + id)]);
  const open = C.rows.filter(cmpOpen), done = C.rows.filter((r) => !cmpOpen(r)).reverse();
  view(cmpHead('clients') + `<div class="card"><div class="row sp"><h2>${esc(C.client.name)}</h2><span class="row noprint"><a class="btn sm ghost" href="#/compliance/register?tab=library&client=${C.client.id}">Add from Library</a><a class="btn sm ghost" href="#/client/${C.client.id}?tab=files">Client files</a><a class="btn sm ghost" href="#/client/${C.client.id}">Client page</a><a class="btn sm ghost" href="/api/compliance/export.csv?client_id=${C.client.id}" download>Export CSV</a></span></div>
      <p class="mute">Acknowledgements and filed papers are kept in the client files; nothing is stored in this register.</p></div>
    <div class="card"><h2>Open <span class="mute">${open.length}</span></h2>${cmpTable(open, D, false)}</div>
    <div class="card"><h2>Filed and closed <span class="mute">${done.length}</span></h2>${cmpTable(done, D, false)}</div>
    <div class="card"><h2>Steps recorded <span class="mute">${C.log.length}</span></h2>${C.log.length ? `<ul class="list">${C.log.map((l) => `<li><span>${esc(l.step)}<div class="mute">${esc(l.by_name || '')}</div></span><span class="mute">${dtm(l.at)}</span></li>`).join('')}</ul>` : '<p class="mute">No steps yet.</p>'}</div>`);
  cmpWire(C.rows, D, C.client.id);
}, { office: true, roles: CMP_ROLES });
