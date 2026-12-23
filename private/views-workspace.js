/* ===== Case workspace ===== */
route(/^\/workspace(?:\/(\d+))?$/, async ([mid]) => {
  const rows = await GET('/api/matters');
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const today = iso(t0);
  const dayDiff = (s) => s ? Math.round((new Date(s + 'T00:00:00') - t0) / 864e5) : null;
  const fd = (s) => s ? String(s).slice(0, 10).split('-').reverse().join('-') : '—';
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const isDisp = (m) => /dispos|closed|decided/i.test((m.stage || '') + (m.status || ''));
  const chip = (m) => isDisp(m) ? '<span class="wsc off">DISPOSED</span>' : '<span class="wsc on">● LISTED</span>';
  const left = (d) => { const n = dayDiff(d); return n === null ? '' : n < 0 ? '<span class="wsb red">' + (-n) + 'd ago</span>' : n === 0 ? '<span class="wsb gold">TODAY</span>' : n === 1 ? '<span class="wsb gold">TOMORROW</span>' : '<span class="wsb">in ' + n + 'd</span>'; };
  let filt = 'all', q = '', forum = '';
  const forums = [...new Set(rows.map((r) => r.forum).filter(Boolean))].sort();
  let sel = mid ? +mid : (rows[0] && rows[0].id);

  view('<div class="wsbar"><b>CASE DIARY</b><a class="on" href="#/workspace">Cases</a><a href="#/calendar">Calendar</a><a href="#/hearings">Hearing board</a><a href="#/causelist">Cause list</a><a href="#/ecourts">eCourts</a><a href="#/tasks">Tasks</a><a href="#/moves">File movement</a><a href="#/limitation">Limitation</a><a href="#/forums">Forums</a></div>' + (mid ? '<a class="wsback noprint" href="#/workspace">‹ All cases</a>' : '') + '<div class="ws ' + (mid ? 'ws-det' : 'ws-lst') + '"><div class="wsl"><div class="wsq"><input id="wsq" placeholder="Search cases, parties, file no.  ( / )"><select id="wsf"><option value="">All forums</option>' + forums.map((f) => '<option>' + esc(f) + '</option>').join('') + '</select></div>' +
    '<div class="wsch" id="wsch">' + [['all', 'All'], ['today', 'Today'], ['week', '7 days'], ['over', 'Overdue'], ['none', 'No date'], ['disp', 'Disposed']].map((c) => '<button data-k="' + c[0] + '"' + (c[0] === 'all' ? ' class="on"' : '') + '>' + c[1] + '</button>').join('') + '</div>' +
    '<div class="wsn" id="wsn"></div><div class="wslist" id="wslist"></div></div><div class="wsr" id="wsr"></div></div>');

  const match = (r) => {
    const d = dayDiff(r.next_date), disp = isDisp(r);
    if (filt === 'today' && d !== 0) return false;
    if (filt === 'week' && !(d !== null && d >= 0 && d <= 7)) return false;
    if (filt === 'over' && !(d !== null && d < 0 && !disp)) return false;
    if (filt === 'none' && r.next_date) return false;
    if (filt === 'disp' && !disp) return false;
    if (forum && r.forum !== forum) return false;
    if (q && !((r.title || '') + ' ' + (r.file_no || '') + ' ' + (r.case_no || '') + ' ' + (r.client_name || '') + ' ' + (r.forum || '')).toLowerCase().includes(q)) return false;
    return true;
  };
  const drawList = () => {
    const L = rows.filter(match).sort((a, b) => String(a.next_date || '9').localeCompare(String(b.next_date || '9')));
    $('#wsn').textContent = L.length + ' of ' + rows.length + ' cases';
    $('#wslist').innerHTML = L.map((r) => {
      const dt = r.next_date ? new Date(r.next_date + 'T00:00:00') : null;
      return '<a class="wsc2' + (r.id === sel ? ' on' : '') + '" href="#/workspace/' + r.id + '" data-id="' + r.id + '"><div class="wsd">' + (dt ? '<b>' + String(dt.getDate()).padStart(2, '0') + '</b><span>' + MON[dt.getMonth()] + '</span>' : '<b>—</b><span>NO DATE</span>') + '</div><div class="wsx"><div>' + chip(r) + ' <span class="mono">' + esc(r.case_no || r.file_no || '') + '</span> ' + left(r.next_date) + '</div><div class="wst">' + esc(r.title) + '</div><div class="mute">' + esc([r.forum, r.client_name].filter(Boolean).join(' · ')) + '</div>' + (r.labels ? '<div>' + String(r.labels).split(',').map((x) => '<span class="wsl2">' + esc(x.trim()) + '</span>').join('') + '</div>' : '') + '</div></a>';
    }).join('') || '<div class="mute" style="padding:1rem">No case matches.</div>';
  };
  drawList();
  $('#wsq').oninput = (e) => { q = e.target.value.toLowerCase(); drawList(); };
  $('#wsf').onchange = (e) => { forum = e.target.value; drawList(); };
  $('#wsch').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; filt = b.dataset.k; [...$('#wsch').children].forEach((x) => x.classList.toggle('on', x === b)); drawList(); };
  if (window.__wsKey) document.removeEventListener('keydown', window.__wsKey);
  window.__wsKey = (e) => {
    if (!location.hash.startsWith('#/workspace')) return;
    const typing = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName || '');
    if (e.key === '/' && !typing) { e.preventDefault(); $('#wsq').focus(); return; }
    if (typing || (e.key !== 'j' && e.key !== 'k')) return;
    const ids = [...document.querySelectorAll('.wsc2')].map((a) => +a.dataset.id); const i = ids.indexOf(sel);
    const n = ids[Math.max(0, Math.min(ids.length - 1, i + (e.key === 'j' ? 1 : -1)))]; if (n) location.hash = '#/workspace/' + n;
  };
  document.addEventListener('keydown', window.__wsKey);

  if (!sel) { $('#wsr').innerHTML = '<div class="wsempty">No cases yet. Add a case from Cases and court.</div>'; return; }
  const R = $('#wsr'); R.innerHTML = '<div class="wsempty">Loading case…</div>';
  const [d, e] = await Promise.all([GET('/api/matters/' + sel), GET('/api/matters/' + sel + '/ecourt').catch(() => null)]);
  const b = (e && e.brief) || {}, orders = (e && e.orders) || [], hs = (d.hearings || []).slice().sort((x, y) => String(y.hearing_date).localeCompare(String(x.hearing_date)));
  const nextH = d.next_date || (hs.find((h) => h.next_date && h.next_date >= today) || {}).next_date;
  const last = orders.slice().sort((x, y) => String(y.date).localeCompare(String(x.date)))[0];
  const people = (a) => (a || []).join(', ') || '—';
  const kv = (k, v) => '<div class="wskv"><small>' + k + '</small><div>' + (v || '—') + '</div></div>';
  const days = nextH ? dayDiff(nextH) : null;
  const unpaid = (d.invoices || []).filter((i) => !/paid/i.test(i.status || '')).length;
  const tabs = [['ov', 'Overview'], ['hr', 'Hearings · ' + hs.length], ['or', 'Orders · ' + orders.length], ['tl', 'Timeline'], ['dc', 'Docs · ' + (d.documents || []).length], ['nt', 'Notes · ' + (d.notings || []).length], ['tk', 'Tasks · ' + (d.tasks || []).length], ['bl', 'Billing' + (unpaid ? ' · ' + unpaid + ' due' : '')]];
  const sumHtml = (o) => (o.summary && o.summary.length ? '<ul>' + o.summary.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ul>' : '<span class="mute">No summary yet.</span>');
  const ics = () => { const s = nextH.replace(/-/g, ''); const x = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:' + s + '\r\nSUMMARY:Hearing - ' + (d.title || '').replace(/[,;\r\n]/g, ' ') + '\r\nDESCRIPTION:' + (d.file_no || '') + '\r\nEND:VEVENT\r\nEND:VCALENDAR'; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([x], { type: 'text/calendar' })); a.download = 'hearing-' + nextH + '.ics'; a.click(); };

  const pane = {
    ov: () => '<div class="wsg"><div class="wscard"><div class="wsk">' + kv('File no.', esc(d.file_no)) + kv('Case no.', esc(d.case_no || b.case_number)) + kv('CNR', esc(b.cnr)) + kv('Forum', esc(d.forum)) + kv('Case type', esc(b.case_type)) + kv('Stage', esc(d.stage)) + kv('Petitioners', esc(people(b.petitioners))) + kv('Respondents', esc(people(b.respondents) !== '—' ? people(b.respondents) : d.opposite_party)) + kv('Petitioner advocates', esc(people(b.petitioner_advocates))) + kv('Client', esc(d.client_name)) + '</div>' + (d.summary ? '<div class="wsum"><small>CASE NOTE</small><p>' + esc(d.summary) + '</p></div>' : '') + '</div>' +
      '<div class="wscard gold"><small>NEXT HEARING</small><div class="wsbig">' + fd(nextH) + '</div><div>' + (days === null ? 'Not listed' : days < 0 ? 'Date passed ' + (-days) + ' days ago' : days === 0 ? 'Today' : 'In ' + days + ' days') + '</div>' + '<div id="wsnd"></div>' + (nextH ? '<button class="btn sm" id="wsics">Add to my calendar</button>' : '') + '<div id="wsvc"></div>' + '<div class="wsmini"><div><small>HEARINGS</small><b>' + hs.length + '</b></div><div><small>ORDERS</small><b>' + orders.length + '</b></div><div><small>LAST ORDER</small><b>' + (last ? fd(last.date) : '—') + '</b></div></div></div></div>' +
      '<div class="wscard"><div class="row sp"><h3>Latest order</h3></div>' + (last ? '<div class="wsord"><div><small>ORDER DATE</small><b>' + fd(last.date) + '</b><div class="mute">' + esc(last.kind || last.type || '') + '</div></div><div>' + sumHtml(last) + '</div></div>' : '<div class="mute">No order has been fetched for this case.</div>') + '</div>',
    hr: () => '<div class="wscard"><div class="row sp"><h3>Hearing history</h3><button class="btn sm" id="wsah">+ Add hearing</button></div><div id="wsahf"></div><table class="tbl"><tr><th>Date</th><th>Purpose / business</th><th>Outcome</th><th>Next date</th></tr>' + (hs.map((h) => '<tr><td>' + fd(h.hearing_date) + '</td><td>' + esc(h.purpose) + '</td><td>' + esc(h.outcome) + '</td><td><b>' + fd(h.next_date) + '</b></td></tr>').join('') || '<tr><td colspan="4" class="mute">No hearings recorded.</td></tr>') + '</table></div>',
    or: () => '<div class="wscard"><div class="row sp"><h3>Orders</h3><span class="mute">Click an order to read it on the right. Summaries are generated from the order PDF; verify against the original.</span></div>' + (orders.slice().sort((x, y) => String(y.date).localeCompare(String(x.date))).map((o) => '<div class="wsord b" data-of="' + esc(o.file || '') + '" data-od="' + esc(fd(o.date)) + '" style="cursor:pointer" title="Click to read this order"><div><small>DATE</small><b>' + fd(o.date) + '</b><div class="mute">' + esc(o.kind || o.type || '') + '</div>' + (o.next ? '<div class="mute">Next: ' + fd(o.next) + '</div>' : '') + '</div><div>' + sumHtml(o) + '</div></div>').join('') || '<div class="mute">No orders.</div>') + '</div>',
    tl: () => { const ev = [...hs.map((h) => ({ d: h.hearing_date, k: 'Hearing', t: (h.purpose || '') + (h.outcome ? ' — ' + h.outcome : '') })), ...orders.map((o) => ({ d: o.date, k: 'Order', t: (o.kind || o.type || 'Order') + (o.summary && o.summary[0] ? ' — ' + o.summary[0] : '') })), ...(d.documents || []).map((x) => ({ d: (x.created_at || '').slice(0, 10), k: 'Document', t: x.name })), ...(d.notings || []).map((n) => ({ d: (n.created_at || '').slice(0, 10), k: 'Note', t: n.note }))].filter((x) => x.d).sort((x, y) => y.d.localeCompare(x.d)); return '<div class="wscard"><h3>Timeline</h3><div class="wstl">' + (ev.map((x) => '<div class="wsev"><i class="' + x.k + '"></i><small>' + fd(x.d) + ' · ' + x.k + '</small><div>' + esc(String(x.t).slice(0, 220)) + '</div></div>').join('') || '<div class="mute">Nothing yet.</div>') + '</div></div>'; },
    dc: () => '<div class="wscard"><div class="row sp"><h3>Documents</h3><a class="btn sm" href="#/matter/' + sel + '">Upload in matter file ›</a></div><table class="tbl"><tr><th>Name</th><th>Size</th><th>Added</th></tr>' + ((d.documents || []).map((x) => '<tr data-df="' + x.id + '" data-dn="' + esc(x.name) + '" style="cursor:pointer" title="Click to open"><td>' + esc(x.name) + '</td><td>' + Math.round((x.size || 0) / 1024) + ' KB</td><td>' + fd((x.created_at || '').slice(0, 10)) + '</td></tr>').join('') || '<tr><td colspan="3" class="mute">No documents.</td></tr>') + '</table></div><div class="wscard" id="wscf">Loading the client folder...</div>',
    nt: () => '<div class="wscard"><h3>Notes</h3><textarea id="wsnote" rows="3" style="width:100%" placeholder="Write a noting..."></textarea><button class="btn sm" id="wsns">Save noting</button><p class="mute">Drag a note up or down to reorder it. Use Edit or Delete on each note.</p><div class="wstl" id="wsnl">' + ((d.notings || []).map((n) => '<div class="wsnt" draggable="true" data-nid="' + n.id + '" style="display:flex;gap:.6rem;align-items:flex-start;border-left:3px solid #c9a227;padding:.4rem .6rem;margin:.4rem 0;background:#fffdf6"><span style="cursor:grab;color:#999">::</span><div style="flex:1"><div class="mute" style="font-size:.8rem">' + esc(n.user_name || '') + ' - ' + fd(String(n.created_at || '').slice(0, 10)) + '</div><div style="white-space:pre-wrap">' + esc(n.note) + '</div></div><button class="btn sm ghost" data-ne="' + n.id + '">Edit</button><button class="btn sm ghost" data-nd="' + n.id + '">Delete</button></div>').join('') || '<div class="mute">No notes.</div>') + '</div></div>',
    tk: () => '<div class="wscard" id="wstk">Loading...</div>',
    bl: () => '<div class="wscard" id="wsacc">Loading...</div>',
  };
  function openPane(title, url) {
    const old = document.getElementById('wsdrawer'); if (old) old.remove();
    const dl = url.replace(/[&?]inline=1/, '');
    if (/[.](docx?|xlsx?|pptx?)$/i.test(title)) { location.href = dl; return; }
    const p = document.createElement('div'); p.id = 'wsdrawer';
    p.style.cssText = 'position:fixed;top:0;right:0;width:min(54vw,920px);height:100vh;background:#fff;box-shadow:-6px 0 24px rgba(0,0,0,.28);z-index:60;display:flex;flex-direction:column';
    p.innerHTML = '<div style="display:flex;gap:.5rem;align-items:center;padding:.6rem .8rem;border-bottom:1px solid #ddd"><b style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(title) + '</b><a class="btn sm ghost" target="_blank" href="' + esc(url) + '">New tab</a><a class="btn sm ghost" href="' + esc(dl) + '">Download</a><button class="btn sm" id="wsdx" type="button">Close</button></div><iframe src="' + esc(url) + '" style="flex:1;border:0;width:100%"></iframe>';
    document.body.appendChild(p);
    document.getElementById('wsdx').onclick = () => p.remove();
    if (!window.__wsdh) { window.__wsdh = 1; window.addEventListener('hashchange', () => { const q = document.getElementById('wsdrawer'); if (q && location.hash.indexOf('#/workspace') !== 0) q.remove(); }); }
  }
  const reload = () => { const h = location.hash; location.hash = '#/'; setTimeout(() => { location.hash = h; }, 30); };
  const draw = (k) => {
    R.innerHTML = '<div class="wsh"><div>' + chip(d) + ' <span class="mono">' + esc((d.file_no || '') + ' · ' + (d.forum || '')) + '</span></div><h2>' + esc(d.title) + '</h2><div class="wsact"><a class="btn sm" href="#/matter/' + sel + '">Open full file</a><button class="btn sm" id="wscp">Copy link</button><button class="btn sm" data-print>Print</button></div></div><div class="wstabs">' + tabs.map((t) => '<button data-t="' + t[0] + '"' + (t[0] === k ? ' class="on"' : '') + '>' + t[1] + '</button>').join('') + '</div><div id="wsp">' + pane[k]() + '</div>';
    R.querySelectorAll('.wstabs [data-t]').forEach((x) => x.onclick = () => draw(x.dataset.t));
    $('#wscp').onclick = () => { if (navigator.clipboard) navigator.clipboard.writeText(location.href); toast('Link copied'); };
    if ($('#wsics')) $('#wsics').onclick = ics;
    if ($('#wsnd')) { const sid = sel; GET('/api/v1/diary/cases/' + sid).then((j) => { if (sid !== sel) return; const n = j && j.data && j.data.next, el = $('#wsnd'); if (!n || !el) return; const L = j.data.listing && j.data.listing.date === n.date ? j.data.listing : null; el.innerHTML = '<div class="wsnd"><span class="wsb' + (n.confidence === 'medium' ? ' gold' : '') + '">' + esc(n.label) + '</span>' + (L && L.room ? ' <span class="mute">Court ' + esc(L.room) + (L.item ? ' · Item ' + esc(L.item) : '') + (L.stage ? ' · ' + esc(L.stage) : '') + '</span>' : '') + (n.conflict ? '<div class="wsnc">Another source shows ' + esc(fd(n.conflict.date)) + ' (' + esc(n.conflict.label) + '). Please check.</div>' : '') + '</div>'; }).catch(() => {}); }
    if ($('#wsvc')) GET('/api/vclinks/matter/' + sel).then((v) => { if (!v || !v.court_no) return; const el = $('#wsvc'); if (el) el.innerHTML = v.url ? '<a class="btn sm gold" href="' + esc(v.url) + '" target="_blank" rel="noopener noreferrer">Join VC</a> <span class="mute">Court ' + esc(v.court_no) + (v.list_date ? ' · listed ' + fd(v.list_date) : '') + '</span>' : '<span class="mute">Court ' + esc(v.court_no) + ' · VC link not available yet</span>'; }).catch(() => {});
    if ($('#wsns')) $('#wsns').onclick = async () => { const v = $('#wsnote').value.trim(); if (!v) return; await POST('/api/matters/' + sel + '/notings', { note: v }); toast('Saved'); reload(); };
    R.querySelectorAll('[data-of]').forEach((x) => { x.onclick = () => { if (!x.dataset.of) return toast('The order file is not available for this entry.', true); openPane('Order ' + x.dataset.od, '/api/ecourts/case/' + encodeURIComponent(b.cnr || '') + '/order?file=' + encodeURIComponent(x.dataset.of) + '&inline=1'); }; });
    R.querySelectorAll('[data-df]').forEach((x) => { x.onclick = () => openPane(x.dataset.dn, '/api/fs/' + x.dataset.df + '/download?inline=1'); });
    R.querySelectorAll('[data-ne]').forEach((x) => { x.onclick = () => { const n = (d.notings || []).find((q) => String(q.id) === x.dataset.ne); ask('Edit note', [{ name: 'note', label: 'Note', type: 'textarea', required: true, value: n.note }], 'Save', async (v) => { await PUT('/api/matters/' + sel + '/notings/' + n.id, { note: v.note }); toast('Saved'); reload(); }, true); }; });
    R.querySelectorAll('[data-nd]').forEach((x) => { x.onclick = async () => { if (!(await sure('Delete this note?'))) return; await DEL('/api/matters/' + sel + '/notings/' + x.dataset.nd); toast('Deleted'); reload(); }; });
    const nl = document.getElementById('wsnl'); let dragEl = null;
    if (nl) nl.querySelectorAll('.wsnt').forEach((el) => {
      el.ondragstart = (e) => { dragEl = el; e.dataTransfer.effectAllowed = 'move'; el.style.opacity = '.4'; };
      el.ondragend = async () => { el.style.opacity = ''; dragEl = null; const ids = Array.from(nl.querySelectorAll('.wsnt')).map((q) => Number(q.dataset.nid)); try { await POST('/api/matters/' + sel + '/notings/reorder', { ids: ids }); toast('Order saved'); } catch (x) { toast(x.message, true); } };
      el.ondragover = (e) => { e.preventDefault(); if (!dragEl || dragEl === el) return; const r = el.getBoundingClientRect(); if (e.clientY < r.top + r.height / 2) nl.insertBefore(dragEl, el); else nl.insertBefore(dragEl, el.nextSibling); };
    });
    const inr = (p) => '₹' + (Number(p || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const fdt = (v) => String(v || '').slice(0, 16).replace('T', ' ');
    const STL = { todo: 'To do', doing: 'In progress', review: 'In review', done: 'Done' };
    if ($('#wstk')) {
      const box = $('#wstk'); let cur = { tasks: [], activity: [], users: [] };
      const taskForm = (t) => [
        { name: 'title', label: 'Task', required: true, value: t ? t.title : '' },
        { name: 'details', label: 'Details', type: 'textarea', value: t ? (t.details || '') : '' },
        { name: 'assigned_to', label: 'Assigned to', type: 'select', options: cur.users.map((u) => [String(u.id), u.name + ' (' + u.role + ')']), value: t ? String(t.assigned_to) : String(ME.id) },
        { name: 'due_date', label: 'Due date', type: 'date', value: t ? (t.due_date || '') : '' },
        { name: 'priority', label: 'Priority', type: 'select', options: [['normal', 'Normal'], ['high', 'High']], value: t ? t.priority : 'normal' },
        { name: 'status', label: 'Status', type: 'select', options: [['todo', 'To do'], ['doing', 'In progress'], ['review', 'In review'], ['done', 'Done']], value: t ? t.status : 'todo' }
      ];
      const load = async () => {
        try { cur = await GET('/api/matters/' + sel + '/taskboard'); } catch (e) { box.innerHTML = '<div class="mute">' + esc(e.message) + '</div>'; return; }
        box.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center"><h3>Tasks assigned for this case</h3><button class="btn sm" id="wsta" type="button">+ Assign task</button></div>'
          + (cur.tasks.map((t) => '<div style="border:1px solid #e2e2e2;border-left:4px solid ' + (t.status === 'done' ? '#2e7d32' : '#c9a227') + ';border-radius:6px;padding:.6rem .8rem;margin:.5rem 0"><div style="display:flex;gap:.5rem;align-items:center"><b style="flex:1">' + esc(t.title) + '</b><span class="pill">' + esc(STL[t.status] || t.status) + '</span>' + (t.priority === 'high' ? '<span class="pill">High</span>' : '') + '</div><div class="mute" style="font-size:.85rem">Assigned to <b>' + esc(t.assignee || '-') + '</b> by ' + esc(t.assigner || '-') + ' on ' + esc(String(t.created_at || '').slice(0, 10)) + (t.due_date ? ' · due ' + esc(t.due_date) : '') + '</div>' + (t.details ? '<div style="white-space:pre-wrap;margin:.3rem 0">' + esc(t.details) + '</div>' : '') + t.notes.map((n) => '<div class="mute" style="font-size:.82rem;border-top:1px dashed #ddd;padding-top:.2rem">' + esc(fdt(n.created_at)) + ' · ' + esc(n.user_name || '') + ': ' + esc(n.note) + '</div>').join('') + '<div style="margin-top:.4rem;display:flex;gap:.4rem"><button class="btn sm ghost" data-tu="' + t.id + '">Add update</button><button class="btn sm ghost" data-te="' + t.id + '">Edit</button><button class="btn sm ghost" data-tdl="' + t.id + '">Delete</button></div></div>').join('') || '<div class="mute">No tasks assigned for this case yet.</div>')
          + '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:1.2rem"><h3>Sequence of activities</h3><button class="btn sm" id="wsla" type="button">+ Add entry</button></div><div class="mute" style="font-size:.85rem">Everything that has happened in this case, newest first. Entries you add can be edited or deleted.</div>'
          + (cur.activity.map((x) => '<div style="display:flex;gap:.6rem;align-items:flex-start;border-left:3px solid #1b2a5c;padding:.3rem .6rem;margin:.3rem 0"><div class="mute" style="min-width:9rem">' + esc(fdt(x.at)) + '</div><div style="flex:1"><span class="pill">' + esc(x.kind) + '</span> ' + esc(x.text) + (x.who ? ' <span class="mute">- ' + esc(x.who) + '</span>' : '') + '</div>' + (x.log_id ? '<button class="btn sm ghost" data-le="' + x.log_id + '">Edit</button><button class="btn sm ghost" data-ld="' + x.log_id + '">Delete</button>' : '') + '</div>').join('') || '<div class="mute">No activity yet.</div>');
        $('#wsta').onclick = () => ask('Assign task', taskForm(null), 'Save', async (v) => { await POST('/api/matters/' + sel + '/task', v); toast('Task assigned'); load(); }, true);
        $('#wsla').onclick = () => ask('Add entry', [{ name: 'at', label: 'Date', type: 'date', value: new Date().toISOString().slice(0, 10) }, { name: 'text', label: 'What happened', type: 'textarea', required: true }], 'Save', async (v) => { await POST('/api/matters/' + sel + '/log', v); toast('Added'); load(); }, true);
        box.querySelectorAll('[data-te]').forEach((x) => { x.onclick = () => { const t = cur.tasks.find((q) => String(q.id) === x.dataset.te); ask('Edit task', taskForm(t), 'Save', async (v) => { await PUT('/api/tasks/' + t.id, v); toast('Saved'); load(); }, true); }; });
        box.querySelectorAll('[data-tu]').forEach((x) => { x.onclick = () => ask('Add update', [{ name: 'note', label: 'Update', type: 'textarea', required: true }], 'Save', async (v) => { await POST('/api/tasks/' + x.dataset.tu + '/note', v); toast('Saved'); load(); }, true); });
        box.querySelectorAll('[data-tdl]').forEach((x) => { x.onclick = async () => { if (!(await sure('Delete this task?'))) return; await DEL('/api/tasks/' + x.dataset.tdl); toast('Deleted'); load(); }; });
        box.querySelectorAll('[data-le]').forEach((x) => { x.onclick = () => { const l = cur.activity.find((q) => String(q.log_id) === x.dataset.le); ask('Edit entry', [{ name: 'at', label: 'Date', type: 'date', value: String(l.at || '').slice(0, 10) }, { name: 'text', label: 'What happened', type: 'textarea', required: true, value: l.text }], 'Save', async (v) => { await PUT('/api/matters/' + sel + '/log/' + l.log_id, v); toast('Saved'); load(); }, true); }; });
        box.querySelectorAll('[data-ld]').forEach((x) => { x.onclick = async () => { if (!(await sure('Delete this entry?'))) return; await DEL('/api/matters/' + sel + '/log/' + x.dataset.ld); toast('Deleted'); load(); }; });
        const B = cur.brief || {};
        const bx = (l, k) => '<div style="border:1px solid #e2e2e2;border-radius:8px;padding:.6rem .8rem;margin:.4rem 0;background:#fffdf6"><div class="mute" style="font-size:.8rem;text-transform:uppercase">' + l + '</div><div style="white-space:pre-wrap">' + esc(B[k] || '-') + '</div></div>';
        const bd = document.createElement('div');
        bd.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:1.2rem"><h3>Case brief</h3><button class="btn sm" id="wsbe" type="button">Edit</button></div>' + (B.auto ? '<div class="mute" style="font-size:.85rem">Prepared automatically from the case data. Edit it to save your own version.</div>' : '') + bx('Summary of the case', 'summary') + bx('Next course of action', 'next_action') + bx('Pending from our end', 'pending') + bx('Special attention', 'attention');
        box.appendChild(bd);
        $('#wsbe').onclick = () => ask('Case brief', [{ name: 'summary', label: 'Summary of the case', type: 'textarea', value: B.summary || '' }, { name: 'next_action', label: 'Next course of action', type: 'textarea', value: B.next_action || '' }, { name: 'pending', label: 'Pending from our end', type: 'textarea', value: B.pending || '' }, { name: 'attention', label: 'Special attention', type: 'textarea', value: B.attention || '' }], 'Save', async (v) => { await PUT('/api/matters/' + sel + '/brief', v); toast('Saved'); load(); }, true);
      };
      load();
    }
    if ($('#wscf')) {
      const cb = $('#wscf');
      GET('/api/matters/' + sel + '/clientfiles').then((r) => {
        let last = null;
        cb.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center"><h3>Client folder - all files of ' + esc(d.client_name || 'this client') + '</h3><a class="btn sm ghost" href="#/folders">Open Folders</a></div><div class="mute" style="font-size:.85rem">Click a file to read it on the right.</div>'
          + (r.files.map((f) => { const hd = f.path !== last ? '<div style="font-weight:600;margin:.6rem 0 .2rem;color:#1b2a5c">' + esc(f.path || 'Client folder') + '</div>' : ''; last = f.path; return hd + '<div data-cf="' + f.id + '" data-cn="' + esc(f.name) + '" style="cursor:pointer;display:flex;gap:.6rem;padding:.25rem .4rem;border-bottom:1px solid #eee"><span style="flex:1">' + esc(f.name) + (f.this_case ? ' <span class="pill">this case</span>' : '') + '</span><span class="mute">' + Math.round((f.size || 0) / 1024) + ' KB</span><span class="mute">' + fd(String(f.created_at || '').slice(0, 10)) + '</span></div>'; }).join('') || '<div class="mute">No files in this client folder yet.</div>');
        cb.querySelectorAll('[data-cf]').forEach((x) => { x.onclick = () => openPane(x.dataset.cn, '/api/fs/' + x.dataset.cf + '/download?inline=1'); });
      }).catch((e) => { cb.innerHTML = '<div class="mute">' + esc(e.message) + '</div>'; });
    }
    if ($('#wsacc')) {
      const abox = $('#wsacc');
      GET('/api/matters/' + sel + '/accounts').then((r) => {
        const tile = (l, v, c) => '<div style="flex:1;min-width:9rem;border:1px solid #e2e2e2;border-radius:8px;padding:.6rem .8rem"><div class="mute" style="font-size:.8rem">' + l + '</div><div style="font-size:1.3rem;font-weight:700;color:' + (c || '#1b2a5c') + '">' + v + '</div></div>';
        const tbl = (h, rws, empty) => '<table class="tbl"><tr>' + h.map((x) => '<th>' + x + '</th>').join('') + '</tr>' + (rws.join('') || '<tr><td colspan="' + h.length + '" class="mute">' + empty + '</td></tr>') + '</table>';
        const bal = r.billed - r.received;
        abox.innerHTML = '<h3>Accounts - ' + esc(d.client_name || '') + '</h3><div style="display:flex;gap:.6rem;flex-wrap:wrap;margin:.5rem 0">' + tile('Billed (this client)', inr(r.billed)) + tile('Received', inr(r.received), '#2e7d32') + tile('Balance due', inr(bal), bal > 0 ? '#b00020' : '#2e7d32') + '</div>'
          + '<h4>Invoices of this case</h4>' + tbl(['Invoice', 'Date', 'Amount', 'Paid', 'Status'], r.invoices.map((i) => '<tr><td>' + esc(i.inv_no) + '</td><td>' + fd(i.inv_date) + '</td><td>' + inr(i.total_paise) + '</td><td>' + inr(i.paid_paise) + '</td><td>' + esc(i.status) + '</td></tr>'), 'No invoices for this case.')
          + '<h4>Receipts and payments of this client</h4>' + tbl(['Receipt', 'Date', 'Amount', 'Mode', 'Reference', 'Against'], r.payments.map((p) => '<tr><td>' + esc(p.rec_no || '') + '</td><td>' + fd(p.pay_date) + '</td><td>' + inr(p.amount_paise) + '</td><td>' + esc(p.mode || '') + '</td><td>' + esc(p.reference || '') + '</td><td>' + esc(p.inv_no || 'On account') + '</td></tr>'), 'No receipts yet.')
          + '<h4>Hearing memos (appearance fees)</h4>' + tbl(['Ref', 'Hearing', 'Fee + clerkage', 'Status'], r.memos.map((x) => '<tr><td>' + esc(x.ref_no) + '</td><td>' + fd(x.hearing_date) + '</td><td>' + inr(x.fee_paise + x.clerkage_paise) + '</td><td>' + esc(x.status) + '</td></tr>'), 'No memos.')
          + (r.expenses.length ? '<h4>Expenses on this case</h4>' + tbl(['Date', 'Head', 'Amount', 'Narration'], r.expenses.map((x) => '<tr><td>' + fd(x.exp_date) + '</td><td>' + esc(x.head || '') + '</td><td>' + inr(x.amount_paise) + '</td><td>' + esc(x.narration || '') + '</td></tr>'), '') : '')
          + '<p><a class="btn sm" href="#/accounts">Open full Accounts</a></p>';
      }).catch((e) => { abox.innerHTML = '<div class="mute">' + esc(e.message) + '</div>'; });
    }
    if ($('#wsah')) $('#wsah').onclick = () => { $('#wsahf').innerHTML = '<div class="wsf"><input type="date" id="h1"><input id="h2" placeholder="Purpose"><input id="h3" placeholder="Outcome"><input type="date" id="h4" title="Next date"><button class="btn sm" id="h5">Save</button></div>'; $('#h5').onclick = async () => { if (!$('#h1').value) return toast('Enter the date'); await POST('/api/matters/' + sel + '/hearings', { hearing_date: $('#h1').value, purpose: $('#h2').value, outcome: $('#h3').value, next_date: $('#h4').value || null }); toast('Saved'); reload(); }; };
  };
  draw('ov');
});
