'use strict';
/* ===== Contacts (address book) — separate from clients; download as Excel / CSV; optional sync with Google Contacts ===== */
route(/^\/addressbook$/, async (m, p) => {
const q = p.get('q') || '';
const d = await GET('/api/addressbook' + (q ? '?q=' + encodeURIComponent(q) : '')), rows = d.rows;
const fields = (c) => [{ name: 'name', label: 'Name', value: c.name || '', required: true }, { name: 'org', label: 'Organisation / firm', value: c.org || '' }, { name: 'category', label: 'Category (e.g. Court staff, Opposite counsel, Vendor)', value: c.category || '' },
{ name: 'phone', label: 'Phone', type: 'tel', value: c.phone || '' }, { name: 'phone2', label: 'Second phone', type: 'tel', value: c.phone2 || '' }, { name: 'email', label: 'E-mail', value: c.email || '' },
{ name: 'address', label: 'Address', type: 'textarea', value: c.address || '' }, { name: 'notes', label: 'Notes', type: 'textarea', value: c.notes || '' }];
const last = d.last ? `<p class="mute">Last Google sync ${new Date(d.last.at).toLocaleString('en-IN')}: ${d.last.imported} imported, ${d.last.created_in_google} sent to Google, ${d.last.pushed} updated in Google, ${d.last.pulled} updated here, ${d.last.linked} matched.</p>` : '';
view(`<h1>Contacts</h1><div class="card noprint">
<form class="row" id="cf" style="gap:.5rem;flex-wrap:wrap"><input name="q" value="${esc(q)}" placeholder="Search name, phone, e-mail, organisation…" style="flex:1;min-width:200px"><button class="btn ghost">Search</button><button type="button" class="btn" id="add">Add contact</button></form>
<div class="row" style="gap:.5rem;flex-wrap:wrap;margin-top:.6rem">
<a class="btn sm" href="/api/addressbook/export?format=xlsx${q ? '&q=' + encodeURIComponent(q) : ''}">Download Excel (.xlsx)</a>
<a class="btn sm" href="/api/addressbook/export?format=csv${q ? '&q=' + encodeURIComponent(q) : ''}">Download CSV</a>
<label class="btn sm ghost" style="cursor:pointer">Import CSV<input type="file" id="imp" accept=".csv,text/csv" style="display:none"></label>
<button class="btn sm ghost" id="gs" type="button"${d.google_ready ? '' : ' title="Connect Google Contacts first (Storage page → Reconnect Google Drive)"'}>Sync with Google Contacts</button></div>
<p class="mute" style="margin-top:.5rem">This is the firm's own contact list, separate from clients. Google sync is optional and only runs when you press the button; contacts saved in Google as clients ("Cl-…") are never touched. The first row of an imported CSV must be the column names (Name, Phone, Email, Organisation, Address, Notes).</p>${last}</div>
<div class="card"><div class="tw">${rows.length ? `<table><tr><th>Name</th><th>Organisation</th><th>Category</th><th>Phone</th><th>E-mail</th><th>Address</th><th></th></tr>${rows.map((c) => `<tr><td><b>${esc(c.name)}</b>${c.notes ? `<div class="mute">${esc(c.notes).slice(0, 120)}</div>` : ''}</td><td>${esc(c.org || '')}</td><td>${esc(c.category || '')}</td><td>${c.phone ? `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : ''}${c.phone2 ? `<div><a href="tel:${esc(c.phone2)}">${esc(c.phone2)}</a></div>` : ''}</td><td>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ''}</td><td>${esc((c.address || '').slice(0, 100))}</td><td class="row" style="gap:.3rem"><button class="btn sm ghost" data-ed="${c.id}">Edit</button><button class="btn sm red" data-del="${c.id}">Delete</button></td></tr>`).join('')}</table>` : '<p class="mute">No contacts yet. Add one, import a CSV, or sync with Google.</p>'}</div></div>`);
$('#cf').onsubmit = (e) => { e.preventDefault(); const v = e.target.q.value.trim(); location.hash = '#/addressbook' + (v ? '?q=' + encodeURIComponent(v) : ''); };
$('#add').onclick = () => ask('Add contact', fields({}), 'Save', async (v) => { await POST('/api/addressbook', v); go(); }, true);
$$('[data-ed]').forEach((b) => (b.onclick = () => { const c = rows.find((x) => String(x.id) === b.dataset.ed); ask('Edit contact', fields(c), 'Save', async (v) => { await PUT('/api/addressbook/' + c.id, v); go(); }, true); }));
$$('[data-del]').forEach((b) => (b.onclick = async () => { if (!sure('Delete this contact? (It is not deleted from Google.)')) return; await DEL('/api/addressbook/' + b.dataset.del); go(); }));
$('#imp').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { const r = await POST('/api/addressbook/import', { csv: await f.text() }); toast(`${r.added} added, ${r.duplicates} already there.`); go(); } catch (x) { toast(x.message, true); } };
$('#gs').onclick = async () => { const b = $('#gs'); b.disabled = true; toast('Syncing with Google Contacts…'); try { const r = await POST('/api/addressbook/google-sync', {}); if (r.busy) toast('A sync is already running.'); else { toast('Google sync done.'); go(); } } catch (x) { b.disabled = false; toast(x.message, true); } };
}, { roles: ['admin', 'advocate', 'staff'] });
