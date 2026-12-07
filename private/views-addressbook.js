'use strict';
/* ===== Contacts: like Google Contacts (labels, favourites, merge, trash, vCard, Google sync) - one page, top to bottom ===== */
route(/^\/addressbook$/, async () => {
  const S = { q: '', label: '', view: 'all', open: null, sel: new Set() };
  let D = { rows: [], counts: { all: 0, starred: 0, trash: 0 }, labels: [], birthdays: [] }, DUP = [];
  const ini = (n) => (String(n || '').trim().split(' ').filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('')) || '?';
  const hue = (n) => { let h = 0; for (const ch of String(n || '')) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
  const av = (n) => '<span style="display:inline-flex;width:38px;height:38px;border-radius:50%;align-items:center;justify-content:center;color:#fff;font-weight:700;background:hsl(' + hue(n) + ',55%,42%);flex:none">' + esc(ini(n)) + '</span>';
  const wa = (p) => { const d = String(p || '').replace(/[^0-9]/g, ''); return 'https://wa.me/' + (d.length === 10 ? '91' + d : d); };
  const web = (w) => (/^https?:/.test(w) ? w : 'http://' + w);
  const labs = (c) => String(c.labels || '').split(',').filter(Boolean);
  const FLD = (c) => [
    { name: 'name', label: 'Name', value: c.name || '' }, { name: 'org', label: 'Organisation / firm', value: c.org || '' }, { name: 'title', label: 'Job title', value: c.title || '' },
    { name: 'phone', label: 'Phone', type: 'tel', value: c.phone || '' }, { name: 'phone2', label: 'Second phone', type: 'tel', value: c.phone2 || '' },
    { name: 'email', label: 'E-mail', value: c.email || '' }, { name: 'email2', label: 'Second e-mail', value: c.email2 || '' },
    { name: 'website', label: 'Website', value: c.website || '' }, { name: 'birthday', label: 'Birthday (YYYY-MM-DD)', value: c.birthday || '' },
    { name: 'category', label: 'Category (e.g. Court staff, Opposite counsel, Vendor)', value: c.category || '' }, { name: 'labels', label: 'Labels (comma separated)', value: c.labels || '' },
    { name: 'address', label: 'Address', type: 'textarea', value: c.address || '' }, { name: 'notes', label: 'Notes', type: 'textarea', value: c.notes || '' }];
  const tabBtn = (v, t, n) => '<a href="#" data-v="' + v + '" class="' + (S.view === v ? 'on' : '') + '">' + t + (n == null ? '' : ' (' + n + ')') + '</a>';
  const detail = (c) => {
    const ln = (k, h) => (h ? '<div><span class="mute">' + k + '</span> ' + h + '</div>' : '');
    return '<div style="margin:.6rem 0 .2rem 3.2rem;display:grid;gap:.25rem">'
      + ln('Phone', c.phone ? '<a href="tel:' + esc(c.phone) + '">' + esc(c.phone) + '</a> · <a target="_blank" href="' + wa(c.phone) + '">WhatsApp</a>' : '')
      + ln('Second phone', c.phone2 ? '<a href="tel:' + esc(c.phone2) + '">' + esc(c.phone2) + '</a>' : '')
      + ln('E-mail', c.email ? '<a href="mailto:' + esc(c.email) + '">' + esc(c.email) + '</a>' : '') + ln('Second e-mail', c.email2 ? '<a href="mailto:' + esc(c.email2) + '">' + esc(c.email2) + '</a>' : '')
      + ln('Website', c.website ? '<a target="_blank" href="' + esc(web(c.website)) + '">' + esc(c.website) + '</a>' : '') + ln('Birthday', esc(c.birthday || '')) + ln('Category', esc(c.category || ''))
      + ln('Address', esc(c.address || '')) + (c.notes ? '<div style="white-space:pre-wrap">' + esc(c.notes) + '</div>' : '')
      + '<div class="row" style="gap:.4rem;margin-top:.4rem">' + (S.view === 'trash' ? '<button class="btn sm" data-restore="' + c.id + '">Restore</button><button class="btn sm ghost" data-del="' + c.id + '">Delete forever</button>' : '<button class="btn sm" data-edit="' + c.id + '">Edit</button><button class="btn sm ghost" data-trash="' + c.id + '">Move to trash</button>') + '</div></div>';
  };
  const rowHtml = (c) => '<div class="card" style="padding:.6rem .8rem;margin:.35rem 0"><div class="row" style="gap:.7rem;flex-wrap:nowrap;align-items:center"><input type="checkbox" data-s="' + c.id + '"' + (S.sel.has(c.id) ? ' checked' : '') + '>' + av(c.name)
    + '<div style="flex:1;min-width:0;cursor:pointer" data-o="' + c.id + '"><b>' + esc(c.name) + '</b><div class="mute">' + esc([c.title, c.org].filter(Boolean).join(', ') || c.phone || c.email || '') + '</div></div>'
    + '<span class="mute" style="font-size:.85rem">' + labs(c).map((x) => '<span style="background:#e8ecf7;border-radius:10px;padding:.1rem .5rem;margin-left:.2rem">' + esc(x) + '</span>').join('') + '</span>'
    + (S.view === 'trash' ? '' : '<a href="#" data-st="' + c.id + '" style="font-size:1.3rem;text-decoration:none;color:#c9a227">' + (c.starred ? '★' : '☆') + '</a>') + '</div>' + (S.open === c.id ? detail(c) : '') + '</div>';
  const draw = () => {
    const sel = Array.from(S.sel);
    let h = '<div class="tabs" style="margin:.6rem 0">' + tabBtn('all', 'Contacts', D.counts.all) + tabBtn('starred', 'Starred', D.counts.starred) + tabBtn('dups', 'Merge and fix duplicates') + tabBtn('trash', 'Trash', D.counts.trash) + '</div>';
    if (S.view === 'dups') {
      h += DUP.length ? DUP.map((g, i) => '<div class="card"><h3>Possible duplicates</h3>' + g.map((c) => '<div>' + esc(c.name) + ' <span class="mute">' + esc([c.phone, c.email].filter(Boolean).join(' · ')) + '</span></div>').join('') + '<button class="btn sm" data-merge="' + i + '" style="margin-top:.5rem">Merge into ' + esc(g[0].name) + '</button></div>').join('') : '<div class="card"><p class="mute">No duplicates found.</p></div>';
      $('#cx').innerHTML = h; return wire();
    }
    if (S.view !== 'trash') h += '<div class="row" style="gap:.4rem;flex-wrap:wrap;margin:.4rem 0"><a href="#" data-l="" class="btn sm ' + (S.label ? 'ghost' : '') + '">All labels</a>' + D.labels.map((l) => '<a href="#" data-l="' + esc(l.label) + '" class="btn sm ' + (S.label === l.label ? '' : 'ghost') + '">' + esc(l.label) + ' (' + l.n + ')</a>').join('') + '<a href="#" data-newlabel="1" class="btn sm ghost">+ Label</a></div>';
    if (S.view === 'all' && !S.q && !S.label && D.birthdays.length) h += '<div class="card"><h3>Upcoming birthdays</h3>' + D.birthdays.map((b) => '<div>' + esc(b.name) + ' <span class="mute">' + (b.days === 0 ? 'today' : 'in ' + b.days + ' day' + (b.days > 1 ? 's' : '')) + '</span></div>').join('') + '</div>';
    if (sel.length) h += '<div class="card row" style="gap:.4rem;flex-wrap:wrap;position:sticky;top:0;z-index:5"><b>' + sel.length + ' selected</b>' + (S.view === 'trash' ? '<button class="btn sm" data-b="restore">Restore</button><button class="btn sm ghost" data-b="delete">Delete forever</button>' : '<button class="btn sm" data-b="label_add">Add label</button><button class="btn sm ghost" data-b="label_remove">Remove label</button><button class="btn sm ghost" data-b="star">Star</button><button class="btn sm ghost" data-b="vcard">Export vCard</button><button class="btn sm ghost" data-b="trash">Move to trash</button>') + '<button class="btn sm ghost" data-b="clear">Clear</button></div>';
    h += D.rows.length ? '<div class="row" style="gap:.5rem;margin:.3rem 0"><label><input type="checkbox" id="all"> Select all ' + D.rows.length + '</label></div>' + D.rows.map(rowHtml).join('') : '<div class="card"><p class="mute">' + (S.view === 'trash' ? 'Trash is empty. Contacts in the trash are deleted after 30 days.' : 'No contacts here. Add one, import a CSV or vCard, or sync with Google.') + '</p></div>';
    $('#cx').innerHTML = h; wire();
  };
  const load = async () => {
    if (S.view === 'dups') DUP = await GET('/api/contacts/duplicates');
    else D = await GET('/api/contacts?view=' + S.view + '&label=' + encodeURIComponent(S.label) + '&q=' + encodeURIComponent(S.q));
    if (S.view === 'dups' && !D.counts.all) D = await GET('/api/contacts');
    draw();
  };
  const run = async (fn) => { try { await fn(); await load(); } catch (x) { toast(x.message, true); } };
  const byId = (id) => D.rows.find((x) => String(x.id) === String(id));
  const bulk = (action, label) => run(() => POST('/api/contacts/bulk', { ids: Array.from(S.sel), action: action, label: label }).then(() => { if (action !== 'label_add' && action !== 'label_remove' && action !== 'star') S.sel.clear(); }));
  const wire = () => {
    const root = $('#cx');
    root.querySelectorAll('[data-v]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); S.view = a.dataset.v; S.sel.clear(); S.open = null; load(); }; });
    root.querySelectorAll('[data-l]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); S.label = a.dataset.l; load(); }; });
    root.querySelectorAll('[data-newlabel]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); toast('Select contacts, then use Add label.'); }; });
    root.querySelectorAll('[data-o]').forEach((a) => { a.onclick = () => { const id = Number(a.dataset.o); S.open = S.open === id ? null : id; draw(); }; });
    root.querySelectorAll('[data-s]').forEach((a) => { a.onchange = () => { const id = Number(a.dataset.s); if (a.checked) S.sel.add(id); else S.sel.delete(id); draw(); }; });
    const all = $('#all'); if (all) all.onchange = () => { D.rows.forEach((r) => { if (all.checked) S.sel.add(r.id); else S.sel.delete(r.id); }); draw(); };
    root.querySelectorAll('[data-st]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); const c = byId(a.dataset.st); run(() => POST('/api/contacts/bulk', { ids: [c.id], action: c.starred ? 'unstar' : 'star' })); }; });
    root.querySelectorAll('[data-edit]').forEach((a) => { a.onclick = () => { const c = byId(a.dataset.edit); ask('Edit contact', FLD(c), 'Save', async (v) => { await POST('/api/contacts/' + c.id, v); load(); }, true); }; });
    root.querySelectorAll('[data-trash]').forEach((a) => { a.onclick = () => run(() => POST('/api/contacts/bulk', { ids: [Number(a.dataset.trash)], action: 'trash' })); });
    root.querySelectorAll('[data-restore]').forEach((a) => { a.onclick = () => run(() => POST('/api/contacts/bulk', { ids: [Number(a.dataset.restore)], action: 'restore' })); });
    root.querySelectorAll('[data-del]').forEach((a) => { a.onclick = async () => { if (!(await sure('Delete this contact forever?'))) return; run(() => POST('/api/contacts/bulk', { ids: [Number(a.dataset.del)], action: 'delete' })); }; });
    root.querySelectorAll('[data-merge]').forEach((a) => { a.onclick = async () => { const g = DUP[Number(a.dataset.merge)]; if (!(await sure('Merge these ' + g.length + ' contacts into one? The others go to the trash.'))) return; run(() => POST('/api/contacts/merge', { ids: g.map((c) => c.id) })); }; });
    root.querySelectorAll('[data-b]').forEach((a) => { a.onclick = async () => {
      const k = a.dataset.b;
      if (k === 'clear') { S.sel.clear(); return draw(); }
      if (k === 'vcard') { location.href = '/api/contacts/export.vcf?ids=' + Array.from(S.sel).join(','); return; }
      if (k === 'delete' && !(await sure('Delete the selected contacts forever?'))) return;
      if (k === 'label_add' || k === 'label_remove') return ask(k === 'label_add' ? 'Add label' : 'Remove label', [{ name: 'label', label: 'Label', required: true }], 'Apply', async (v) => { await bulk(k, v.label); }, true);
      bulk(k);
    }; });
  };
  view('<div class="row sp noprint"><h1>Contacts</h1><button class="btn" id="add" type="button">Add contact</button></div>'
    + '<div class="card noprint"><input id="q" placeholder="Search name, phone, e-mail, organisation, label, notes…" style="width:100%;box-sizing:border-box">'
    + '<div class="row" style="gap:.5rem;flex-wrap:wrap;margin-top:.6rem"><a class="btn sm" href="/api/addressbook/export?format=xlsx">Download Excel (.xlsx)</a><a class="btn sm" href="/api/addressbook/export?format=csv">Download CSV</a><a class="btn sm" href="/api/contacts/export.vcf">Download vCard</a>'
    + '<label class="btn sm ghost" style="cursor:pointer">Import CSV or vCard<input type="file" id="imp" accept=".csv,.vcf,text/csv,text/vcard" style="display:none"></label><button class="btn sm ghost" id="gs" type="button">Sync with Google Contacts</button></div>'
    + '<p class="mute" style="margin-top:.5rem">The firm own contact list, separate from clients. Google sync is optional and only runs when you press the button; contacts saved in Google as clients (Cl-…) are never touched. A CSV needs column names in the first row (Name, Phone, Email, Organisation, Address, Notes).</p></div><div id="cx"></div>');
  let tm = null;
  $('#q').oninput = (e) => { clearTimeout(tm); tm = setTimeout(() => { S.q = e.target.value.trim(); if (S.view === 'dups') S.view = 'all'; load(); }, 250); };
  $('#add').onclick = () => ask('Add contact', FLD({}), 'Save', async (v) => { await POST('/api/contacts', v); load(); }, true);
  $('#imp').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { const txt = await f.text(); const r = /[.]vcf$/i.test(f.name) ? await POST('/api/contacts/import-vcard', { text: txt }) : await POST('/api/addressbook/import', { csv: txt }); toast((r.added || 0) + ' added, ' + (r.skipped || r.duplicates || 0) + ' already there.'); load(); } catch (x) { toast(x.message, true); } };
  $('#gs').onclick = async () => { const b = $('#gs'); b.disabled = true; toast('Syncing with Google Contacts…'); try { const r = await POST('/api/addressbook/google-sync', {}); toast(r.busy ? 'A sync is already running.' : 'Google sync done.'); load(); } catch (x) { toast(x.message, true); } b.disabled = false; };
  await load();
}, { roles: ['admin', 'advocate', 'staff'] });
