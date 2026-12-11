/* ===== Books > Law Sets: an Act with its Rules, Schedules, notifications and circulars, in Vakpati's own format (owner 11.12.2026) ===== */
const LS_D = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? m[3] + '.' + m[2] + '.' + m[1] : esc(s || ''); };
const LS_IND = { sub: 0, p: 0, cl: 1.6, subcl: 3.2, item: 4.4, expl: 1.6, proviso: 1.6, 'illus-h': 1.6, illus: 1.6, ph: 0, 'note-h': 0 };
const lsText = (t) => esc(t).replace(/\[\^(\d+)\]/g, '<sup>$1</sup>');
const lsParas = (P) => (P || []).map((p) => '<p style="margin:.25rem 0 .25rem ' + (LS_IND[p.k] || 0) + 'rem;text-align:justify'
  + (p.k === 'illus-h' ? ';font-style:italic' : '') + (p.k === 'illus' || p.k === 'expl' || p.k === 'proviso' ? ';font-size:.95em' : '') + (p.k === 'ph' || p.k === 'note-h' ? ';font-weight:600' : '') + '">' + lsText(p.t) + '</p>').join('');
const lsNotes = (N) => (N && N.length ? '<div style="border-top:1px solid #ccc;margin-top:.5rem;padding-top:.3rem;font-size:.85em">' + N.map((n, i) => '<div><sup>' + (i + 1) + '</sup> ' + esc(n) + '</div>').join('') + '</div>' : '');
const lsForce = (rows) => (rows || []).map(([w, d]) => (w === 'whole' ? '' : esc(w) + ': ') + (/^\d{4}-/.test(d) ? LS_D(d) : esc(d))).join('; ');
const lsTable = (t, cap) => (cap ? '<p><b>' + esc(cap) + '</b></p>' : '') + '<div style="overflow-x:auto"><table class="tbl"><thead><tr>' + t.columns.map((c) => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>'
  + t.rows.map((r) => '<tr>' + r.map((c) => '<td style="vertical-align:top">' + esc(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
const lsPrint = (id, print) => { let pv = {}; try { pv = JSON.parse(localStorage.getItem('vk_lsopt') || '{}'); } catch (e) { pv = {}; }
  ask(print ? 'Print' : 'Download PDF', [
    { name: 'part', label: 'What to include', type: 'select', value: pv.part || 'all', options: [['all', 'Act, Rules, Notifications'], ['act', 'Act only'], ['rules', 'Rules only'], ['notifications', 'Notifications and circulars']] },
    { name: 'size', label: 'Font size', type: 'select', value: String(pv.size || 12), options: [['10', '10 pt'], ['11', '11 pt'], ['12', '12 pt'], ['13', '13 pt'], ['14', '14 pt']] },
    { name: 'lh', label: 'Line gap', type: 'select', value: String(pv.lh || '1.42'), options: [['1.15', 'Single'], ['1.42', 'Normal'], ['1.5', '1.5 lines'], ['2', 'Double']] }], print ? 'Print' : 'Download', async (v) => {
    try { localStorage.setItem('vk_lsopt', JSON.stringify(v)); } catch (e) { /* ignore */ }
    const u = '/api/lawsets/' + id + '/pdf?part=' + encodeURIComponent(v.part) + '&size=' + encodeURIComponent(v.size) + '&lh=' + encodeURIComponent(v.lh);
    if (print) window.open(u + '&print=1', '_blank'); else location.href = u; }); };

route(/^\/lawsets$/, async () => {
  view('<div class="row sp"><h1>Law Sets</h1><a class="btn ghost" href="#/books">Books</a></div><div class="card" id="lsL"><span class="mute">Loading...</span></div>');
  let r; try { r = await GET('/api/lawsets'); } catch (e) { $('#lsL').innerHTML = '<p>' + esc(e.message) + '</p>'; return; }
  const by = {}; for (const s of r.sets || []) (by[s.category] = by[s.category] || []).push(s);
  $('#lsL').innerHTML = Object.keys(by).length ? Object.keys(by).sort().map((c) => '<h3>' + esc(c) + '</h3><ul class="list">' + by[c].map((s) => '<li><a href="#/lawsets/' + esc(s.id) + '"><b>' + esc(s.title) + '</b></a> <span class="mute">'
    + [s.counts.sections && s.counts.sections + ' sections', s.counts.rules && s.counts.rules + ' rules', s.counts.schedules && s.counts.schedules + ' schedules', s.counts.notifications && s.counts.notifications + ' notifications', s.counts.circulars && s.counts.circulars + ' circulars'].filter(Boolean).join(' | ')
    + ' | as on ' + LS_D(s.as_on) + '</span></li>').join('') + '</ul>').join('') : '<p class="mute">No law set yet.</p>';
}, { office: true });

route(/^\/lawsets\/([a-z0-9]+)$/, async ([id], prm) => {
  const qs = new URLSearchParams(location.hash.split('?')[1] || ''); const tab = qs.get('t') || 'act', q = qs.get('q') || '';
  view('<div class="card"><span class="mute">Loading...</span></div>');
  let S; try { S = await GET('/api/lawsets/' + id); } catch (e) { view('<div class="card"><p>' + esc(e.message) + '</p><a class="btn ghost" href="#/lawsets">Law Sets</a></div>'); return; }
  const A = S.act || {}, R = S.rules || {};
  const tabs = [['act', 'Act'], ['rules', 'Rules'], ['notifications', 'Notifications'], ['circulars', (S.circulars || []).some((c) => /instruction/i.test(c.kind || '')) ? 'Instructions & Circulars' : 'Circulars & FAQs']].concat((S.lists || []).length ? [['lists', 'Lists']] : [], (S.docs || []).length ? [['docs', 'State laws & other']] : []);
  const go = (t, extra) => '#/lawsets/' + id + '?t=' + t + (extra || '');
  view('<div class="row sp"><h1>' + esc(S.title) + '</h1><span><a class="btn ghost" href="#/lawsets">Law Sets</a> <button class="btn sm" id="lsDl" type="button">Download PDF</button> <button class="btn sm ghost" id="lsPr" type="button">Print</button></span></div>'
    + '<div class="card"><form id="lsF" class="row"><input name="q" placeholder="Search the Act, Rules, Schedules and notifications" value="' + esc(q) + '" style="flex:1;max-width:520px"><button class="btn">Search</button></form>'
    + '<div class="row" style="gap:.4rem;margin-top:.5rem;flex-wrap:wrap">' + tabs.map(([k, n]) => '<a class="btn sm' + (k === tab && !q ? '' : ' ghost') + '" href="' + go(k) + '">' + n + '</a>').join('') + '<span class="mute">As on ' + LS_D(S.as_on) + '</span></div></div>'
    + '<div class="card" id="lsB"></div>');
  $('#lsDl').onclick = () => lsPrint(id, false); $('#lsPr').onclick = () => lsPrint(id, true);
  $('#lsF').onsubmit = (e) => { e.preventDefault(); const v = e.target.q.value.trim(); location.hash = '#/lawsets/' + id + (v ? '?q=' + encodeURIComponent(v) : ''); };
  const B = $('#lsB');
  const N = {}; (S.notifications || []).forEach((n) => { N[n.id] = n; }); (S.circulars || []).forEach((c) => { N[c.id] = c; });
  const rlink = (x) => (typeof x === 'number' ? '<a href="' + go('rules', '&r=' + x) + '">Rule ' + x + '</a>' : '<a href="' + go('rules', '&r=' + x) + '">' + ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh'][+x.slice(1)] + ' Schedule</a>');
  if (q) {
    B.innerHTML = '<span class="mute">Searching...</span>';
    let r; try { r = await GET('/api/lawsets/' + id + '/search?q=' + encodeURIComponent(q)); } catch (e) { B.innerHTML = '<p>' + esc(e.message) + '</p>'; return; }
    const R0 = r.results || [];
    B.innerHTML = '<p class="mute">' + R0.length + ' found</p><ul class="list">' + R0.map((x) => '<li><a href="' + go(x.where === 'act' ? 'act' : x.where, x.where === 'act' ? '&s=' + x.no : x.where === 'rules' ? '&r=' + x.no : '&n=' + encodeURIComponent(x.no)) + '"><b>' + esc(x.ref) + '</b>' + (x.title ? ' - ' + esc(x.title) : '') + '</a><div class="mute" style="font-size:.9em">' + esc(x.snip) + '</div></li>').join('') + '</ul>';
    return;
  }
  if (tab === 'act') {
    const sel = qs.get('s');
    B.innerHTML = '<h2 style="text-align:center;margin:.2rem 0">' + esc(A.title) + '</h2><p style="text-align:center" class="mute">' + esc(A.number) + ' | ' + LS_D(A.date) + '</p>'
      + '<p style="font-style:italic;text-align:justify">' + esc(A.long_title || '') + '</p><h3>Arrangement of Sections</h3>'
      + (A.chapters || []).map((c) => '<p style="margin:.6rem 0 .2rem"><b>Chapter ' + esc(c.no) + ' — ' + esc(c.title) + '</b></p><ul class="list">' + c.sections.map((s) => '<li><a href="#" data-s="' + s.no + '"><b>' + s.no + '.</b> ' + esc(s.heading) + '</a>'
        + (s.notes && s.notes.length ? ' <span class="mute">(amended)</span>' : '') + '<div data-sb="' + s.no + '" style="display:none;margin:.4rem 0 .8rem 1rem"></div></li>').join('') + '</ul>').join('')
      + (A.schedule ? '<p><a href="#" data-s="sch"><b>' + esc(A.schedule.title && A.schedule.title !== 'The Schedule' ? A.schedule.title.charAt(0) + A.schedule.title.slice(1).toLowerCase().replace(/schedule/, 'Schedule') : 'The Schedule') + '</b> — ' + esc(A.schedule.caption || (A.schedules_extra ? 'enactments' : 'penalties')) + '</a></p><div data-sb="sch" style="display:none">' + lsTable(A.schedule, A.schedule.ref) + '</div>' : '')
      + (A.schedules_extra || []).map((x, i) => '<p><a href="#" data-s="sx' + i + '"><b>' + esc(x.title.charAt(0) + x.title.slice(1).toLowerCase().replace(/schedule/, 'Schedule')) + '</b>' + (x.caption ? ' — ' + esc(x.caption) : '') + '</a></p><div data-sb="sx' + i + '" style="display:none"><p class="mute">' + esc(x.ref || '') + '</p>' + lsParas(x.paras) + '</div>').join('');
    const secs = {}; (A.chapters || []).forEach((c) => c.sections.forEach((s) => { secs[s.no] = s; }));
    const open = (no) => { const box = B.querySelector('[data-sb="' + no + '"]'); if (!box) return; if (box.style.display !== 'none') { box.style.display = 'none'; return; } box.style.display = '';
      if (no === 'sch' || /^sx/.test(no)) return; const s = secs[no];
      box.innerHTML = '<p class="mute" style="margin:0">In force: ' + lsForce(s.in_force) + '</p>' + lsParas(s.paras) + lsNotes(s.notes)
        + ((s.rules || []).length ? '<p style="margin:.4rem 0 0"><b>Rules:</b> ' + s.rules.map(rlink).join(', ') + '</p>' : '')
        + ((s.notifs || []).length ? '<p style="margin:.2rem 0 0"><b>Notifications:</b> ' + s.notifs.filter((k) => N[k]).map((k) => '<a href="' + go(N[k].kind && /circular|press|draft/i.test(N[k].kind) ? 'circulars' : 'notifications', '&n=' + k) + '">' + esc(N[k].number) + ' (' + LS_D(N[k].date) + ')</a>').join(', ') + '</p>' : ''); };
    B.querySelectorAll('[data-s]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); open(a.dataset.s); }; });
    if (sel) { open(sel); const el = B.querySelector('[data-sb="' + sel + '"]'); if (el) el.scrollIntoView({ block: 'center' }); }
  } else if (tab === 'rules') {
    const sel = qs.get('r');
    const SN = ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh'];
    B.innerHTML = '<h2 style="text-align:center;margin:.2rem 0">' + esc(R.title || '') + '</h2><p style="text-align:center" class="mute">' + esc(R.number || '') + ' | ' + LS_D(R.date) + '</p>'
      + (R.status ? '<p class="mute" style="text-align:center">' + esc(R.status) + '</p>' : '') + '<h3>Arrangement of Rules</h3><ul class="list">' + (R.rules || []).map((r) => '<li><a href="#" data-r="' + r.no + '"><b>' + r.no + '.</b> ' + esc(r.heading) + '</a> <span class="mute">in force ' + lsForce(r.in_force) + '</span><div data-rb="' + r.no + '" style="display:none;margin:.4rem 0 .8rem 1rem"></div></li>').join('')
      + (R.schedules || []).map((s) => '<li><a href="#" data-r="S' + s.no + '"><b>' + (s.label ? esc(s.label) : SN[s.no] + ' Schedule') + '</b> ' + esc(s.ref) + (s.caption ? ' — ' + esc(s.caption) : '') + '</a><div data-rb="S' + s.no + '" style="display:none;margin:.4rem 0 .8rem 1rem"></div></li>').join('') + '</ul>';
    const RR = {}; (R.rules || []).forEach((r) => { RR[r.no] = r; }); (R.schedules || []).forEach((s) => { RR['S' + s.no] = s; });
    const open = (k) => { const box = B.querySelector('[data-rb="' + k + '"]'); if (!box) return; if (box.style.display !== 'none') { box.style.display = 'none'; return; } box.style.display = ''; const r = RR[k];
      box.innerHTML = (r.in_force ? '<p class="mute" style="margin:0">In force: ' + lsForce(r.in_force) + '</p>' : '') + (r.tables || []).map((t) => lsTable(t.table, t.caption)).join('') + lsParas(r.paras) + lsNotes(r.notes)
        + ((r.sections || []).length ? '<p style="margin:.4rem 0 0"><b>Under the Act:</b> ' + r.sections.map((n) => '<a href="' + go('act', '&s=' + n) + '">Section ' + n + '</a>').join(', ') + '</p>' : ''); };
    B.querySelectorAll('[data-r]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); open(a.dataset.r); }; });
    if (sel) { open(sel); const el = B.querySelector('[data-rb="' + sel + '"]'); if (el) el.scrollIntoView({ block: 'center' }); }
  } else if (tab === 'notifications') {
    const sel = qs.get('n');
    B.innerHTML = '<h3>Notifications and Orders</h3><ul class="list">' + (S.notifications || []).map((n) => '<li id="ls-' + esc(n.id) + '"><b>' + esc(n.number) + '</b> <span class="mute">' + LS_D(n.date) + (n.published && n.published !== n.date ? ', published ' + LS_D(n.published) : '') + ' | ' + esc(n.kind) + (n.under && n.under !== '—' ? ' | ' + esc(n.under) : '') + '</span><div>' + esc(n.subject) + '</div>'
      + (n.effect ? '<div class="mute" style="font-size:.9em">Effect: ' + esc(n.effect) + '</div>' : '') + '<a href="#" data-n="' + esc(n.id) + '">' + (n.see === 'rules' ? 'Open the Rules' : 'Full text') + '</a><div data-nb="' + esc(n.id) + '" style="display:none;margin:.4rem 0 .6rem 1rem"></div></li>').join('') + '</ul>';
    B.querySelectorAll('[data-n]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); const n = N[a.dataset.n]; if (n.see === 'rules') { location.hash = go('rules'); return; }
      const box = B.querySelector('[data-nb="' + a.dataset.n + '"]'); if (box.style.display !== 'none') { box.style.display = 'none'; return; } box.style.display = '';
      box.innerHTML = (n.text || []).map((t) => '<p style="text-align:justify;margin:.25rem 0 .25rem ' + (/^\(/.test(t) ? 1.6 : 0) + 'rem">' + esc(t) + '</p>').join('') + (n.file || n.by ? '<p class="mute">' + esc([n.file && '[' + n.file + ']', n.by].filter(Boolean).join('  ')) + '</p>' : '') + (n.gazette ? '<p class="mute" style="font-size:.85em">' + esc(n.gazette) + '</p>' : ''); }; });
    if (sel) { const a = B.querySelector('[data-n="' + sel + '"]'); if (a) { a.click(); a.scrollIntoView({ block: 'center' }); } }
  } else if (tab === 'lists') {
    B.innerHTML = (S.lists || []).map((l) => '<h3>' + esc(l.title) + '</h3><p class="mute">As on ' + LS_D(l.as_on) + ' | ' + l.rows.length + ' entries</p><input id="lsLf" placeholder="Filter by name, place, state or type" style="max-width:420px;margin-bottom:.5rem"><div class="lsLt">' + lsTable(l) + '</div>').join('');
    const f = $('#lsLf'); if (f) f.oninput = () => { const v = f.value.toLowerCase(); B.querySelectorAll('.lsLt tbody tr').forEach((tr) => { tr.style.display = !v || tr.textContent.toLowerCase().includes(v) ? '' : 'none'; }); };
  } else if (tab === 'docs') {
    B.innerHTML = (S.docs || []).map((d) => '<h3>' + esc(d.title) + '</h3><p class="mute">' + esc(d.kind) + '</p>' + lsParas(d.paras)).join('<hr>');
  } else {
    const sel = qs.get('n');
    B.innerHTML = '<h3>' + ((S.circulars || []).some((c) => /instruction/i.test(c.kind || '')) ? 'Instructions, circulars and office memoranda' : 'Circulars, press notes and other papers') + '</h3><ul class="list">' + (S.circulars || []).map((c) => '<li id="ls-' + esc(c.id) + '"><b>' + esc(c.number) + '</b> <span class="mute">' + LS_D(c.date) + ' | ' + esc(c.kind) + '</span><div>' + esc(c.subject) + '</div>' + (c.status ? '<div class="mute" style="font-size:.9em">' + esc(c.status) + '</div>' : '')
      + ((c.text || []).length ? '<a href="#" data-c="' + esc(c.id) + '">Full text</a><div data-cb="' + esc(c.id) + '" style="display:none;margin:.4rem 0 .6rem 1rem">' + c.text.map((t) => '<p style="text-align:justify;margin:.25rem 0">' + esc(t) + '</p>').join('') + '</div>' : '') + '</li>').join('') + '</ul>';
    B.querySelectorAll('[data-c]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); const b = B.querySelector('[data-cb="' + a.dataset.c + '"]'); b.style.display = b.style.display === 'none' ? '' : 'none'; }; });
    if (sel) { const el = B.querySelector('#ls-' + sel); if (el) { const a = el.querySelector('[data-c]'); if (a) a.click(); el.scrollIntoView({ block: 'center' }); } }
  }
}, { office: true });
