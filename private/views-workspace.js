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

  view('<div class="wsbar"><b>CASE DIARY</b><a class="on" href="#/workspace">Cases</a><a href="#/calendar">Calendar</a><a href="#/hearings">Hearing board</a><a href="#/causelist">Cause list</a><a href="#/ecourts">eCourts</a><a href="#/tasks">Tasks</a><a href="#/moves">File movement</a><a href="#/limitation">Limitation</a><a href="#/forums">Forums</a></div><div class="ws"><div class="wsl"><div class="wsq"><input id="wsq" placeholder="Search cases, parties, file no.  ( / )"><select id="wsf"><option value="">All forums</option>' + forums.map((f) => '<option>' + esc(f) + '</option>').join('') + '</select></div>' +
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
      '<div class="wscard gold"><small>NEXT HEARING</small><div class="wsbig">' + fd(nextH) + '</div><div>' + (days === null ? 'Not listed' : days < 0 ? 'Date passed ' + (-days) + ' days ago' : days === 0 ? 'Today' : 'In ' + days + ' days') + '</div>' + (nextH ? '<button class="btn sm" id="wsics">Add to my calendar</button>' : '') + '<div class="wsmini"><div><small>HEARINGS</small><b>' + hs.length + '</b></div><div><small>ORDERS</small><b>' + orders.length + '</b></div><div><small>LAST ORDER</small><b>' + (last ? fd(last.date) : '—') + '</b></div></div></div></div>' +
      '<div class="wscard"><div class="row sp"><h3>Latest order</h3></div>' + (last ? '<div class="wsord"><div><small>ORDER DATE</small><b>' + fd(last.date) + '</b><div class="mute">' + esc(last.kind || last.type || '') + '</div></div><div>' + sumHtml(last) + '</div></div>' : '<div class="mute">No order has been fetched for this case.</div>') + '</div>',
    hr: () => '<div class="wscard"><div class="row sp"><h3>Hearing history</h3><button class="btn sm" id="wsah">+ Add hearing</button></div><div id="wsahf"></div><table class="tbl"><tr><th>Date</th><th>Purpose / business</th><th>Outcome</th><th>Next date</th></tr>' + (hs.map((h) => '<tr><td>' + fd(h.hearing_date) + '</td><td>' + esc(h.purpose) + '</td><td>' + esc(h.outcome) + '</td><td><b>' + fd(h.next_date) + '</b></td></tr>').join('') || '<tr><td colspan="4" class="mute">No hearings recorded.</td></tr>') + '</table></div>',
    or: () => '<div class="wscard"><div class="row sp"><h3>Orders</h3><span class="mute">Summaries are generated from the order PDF; verify against the original.</span></div>' + (orders.slice().sort((x, y) => String(y.date).localeCompare(String(x.date))).map((o) => '<div class="wsord b"><div><small>DATE</small><b>' + fd(o.date) + '</b><div class="mute">' + esc(o.kind || o.type || '') + '</div>' + (o.next ? '<div class="mute">Next: ' + fd(o.next) + '</div>' : '') + '</div><div>' + sumHtml(o) + '</div></div>').join('') || '<div class="mute">No orders.</div>') + '</div>',
    tl: () => { const ev = [...hs.map((h) => ({ d: h.hearing_date, k: 'Hearing', t: (h.purpose || '') + (h.outcome ? ' — ' + h.outcome : '') })), ...orders.map((o) => ({ d: o.date, k: 'Order', t: (o.kind || o.type || 'Order') + (o.summary && o.summary[0] ? ' — ' + o.summary[0] : '') })), ...(d.documents || []).map((x) => ({ d: (x.created_at || '').slice(0, 10), k: 'Document', t: x.name })), ...(d.notings || []).map((n) => ({ d: (n.created_at || '').slice(0, 10), k: 'Note', t: n.note }))].filter((x) => x.d).sort((x, y) => y.d.localeCompare(x.d)); return '<div class="wscard"><h3>Timeline</h3><div class="wstl">' + (ev.map((x) => '<div class="wsev"><i class="' + x.k + '"></i><small>' + fd(x.d) + ' · ' + x.k + '</small><div>' + esc(String(x.t).slice(0, 220)) + '</div></div>').join('') || '<div class="mute">Nothing yet.</div>') + '</div></div>'; },
    dc: () => '<div class="wscard"><div class="row sp"><h3>Documents</h3><a class="btn sm" href="#/matter/' + sel + '">Upload in matter file ›</a></div><table class="tbl"><tr><th>Name</th><th>Size</th><th>Added</th></tr>' + ((d.documents || []).map((x) => '<tr><td>' + esc(x.name) + '</td><td>' + Math.round((x.size || 0) / 1024) + ' KB</td><td>' + fd((x.created_at || '').slice(0, 10)) + '</td></tr>').join('') || '<tr><td colspan="3" class="mute">No documents.</td></tr>') + '</table></div>',
    nt: () => '<div class="wscard"><h3>Notes</h3><textarea id="wsnote" rows="3" style="width:100%" placeholder="Write a noting…"></textarea><button class="btn sm" id="wsns">Save noting</button><div class="wstl">' + ((d.notings || []).slice().reverse().map((n) => '<div class="wsev"><i class="Note"></i><small>' + fd((n.created_at || '').slice(0, 10)) + '</small><div>' + esc(n.note) + '</div></div>').join('') || '<div class="mute">No notes.</div>') + '</div></div>',
    tk: () => '<div class="wscard"><div class="row sp"><h3>Tasks</h3></div>' + ((d.tasks || []).map((x) => '<div class="wsev"><small>' + fd(x.due_date || '') + ' · ' + esc(x.status || '') + '</small><div>' + esc(x.title || x.text || '') + '</div></div>').join('') || '<div class="mute">No tasks for this case.</div>') + '</div>',
    bl: () => '<div class="wscard"><h3>Billing</h3><table class="tbl"><tr><th>Invoice</th><th>Date</th><th>Amount</th><th>Status</th></tr>' + ((d.invoices || []).map((x) => '<tr><td>' + esc(x.number || x.id) + '</td><td>' + fd(x.date || x.created_at) + '</td><td>' + esc(x.total || x.amount || '') + '</td><td>' + esc(x.status || '') + '</td></tr>').join('') || '<tr><td colspan="4" class="mute">No invoices.</td></tr>') + '</table></div>'
  };
  const reload = () => { const h = location.hash; location.hash = '#/'; setTimeout(() => { location.hash = h; }, 30); };
  const draw = (k) => {
    R.innerHTML = '<div class="wsh"><div>' + chip(d) + ' <span class="mono">' + esc((d.file_no || '') + ' · ' + (d.forum || '')) + '</span></div><h2>' + esc(d.title) + '</h2><div class="wsact"><a class="btn sm" href="#/matter/' + sel + '">Open full file</a><button class="btn sm" id="wscp">Copy link</button><button class="btn sm" onclick="window.print()">Print</button></div></div><div class="wstabs">' + tabs.map((t) => '<button data-t="' + t[0] + '"' + (t[0] === k ? ' class="on"' : '') + '>' + t[1] + '</button>').join('') + '</div><div id="wsp">' + pane[k]() + '</div>';
    R.querySelectorAll('.wstabs [data-t]').forEach((x) => x.onclick = () => draw(x.dataset.t));
    $('#wscp').onclick = () => { if (navigator.clipboard) navigator.clipboard.writeText(location.href); toast('Link copied'); };
    if ($('#wsics')) $('#wsics').onclick = ics;
    if ($('#wsns')) $('#wsns').onclick = async () => { const v = $('#wsnote').value.trim(); if (!v) return; await POST('/api/matters/' + sel + '/notings', { note: v }); toast('Saved'); reload(); };
    if ($('#wsah')) $('#wsah').onclick = () => { $('#wsahf').innerHTML = '<div class="wsf"><input type="date" id="h1"><input id="h2" placeholder="Purpose"><input id="h3" placeholder="Outcome"><input type="date" id="h4" title="Next date"><button class="btn sm" id="h5">Save</button></div>'; $('#h5').onclick = async () => { if (!$('#h1').value) return toast('Enter the date'); await POST('/api/matters/' + sel + '/hearings', { hearing_date: $('#h1').value, purpose: $('#h2').value, outcome: $('#h3').value, next_date: $('#h4').value || null }); toast('Saved'); reload(); }; };
  };
  draw('ov');
});
