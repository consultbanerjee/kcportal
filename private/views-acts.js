/* ===== Books > Central Acts: the central statutes database, each section linked to the judgments that cite it ===== */
const ACT_ST = { in_force: ['In force', ''], repealed: ['Repealed', 'color:#b00020'], struck_down: ['Struck down', 'color:#b00020'], spent: ['Spent', 'color:#8a6d00'] };
const actBadge = (s) => { const b = ACT_ST[s] || ACT_ST.in_force; return '<span class="mute" style="' + b[1] + '">' + b[0] + '</span>'; };
const secLabel = (s) => (s.kind === 'a' ? 'Article ' : s.kind === 'r' ? 'Rule ' : s.kind === 'o' ? 'Order ' : 'Section ') + String(s.num).toUpperCase();

route(/^\/acts$/, async (_m, prm) => {
  const q = (prm && prm.get && prm.get('q')) || (new URLSearchParams(location.hash.split('?')[1] || '')).get('q') || '';
  const st = (new URLSearchParams(location.hash.split('?')[1] || '')).get('state') === 'WB' ? 'WB' : '';
  // 79zb: one merged Acts list. With the tab menu this old address opens the Acts list (Bare Act > Acts); the Act pages (#/acts/<number>) are unchanged.
  if (typeof TABS7 !== 'undefined' && TABS7.on && TABS7.on() && (new URLSearchParams(location.hash.split('?')[1] || '')).get('list') !== '1') {
    location.replace(st ? '#/bareact?j=S&st=WB' : '#/bareact' + (q ? '?' + new URLSearchParams({ f: 'all', q }) : '')); return;
  }
  view('<div class="row sp"><h1>' + (st ? 'West Bengal Acts' : 'Central Acts') + '</h1><span><a class="btn ghost" href="#/bills">Bills</a> <a class="btn ghost" href="#/books">Books</a></span></div>'
    + '<div class="card"><div class="row" style="gap:.5rem;margin-bottom:.5rem"><a class="btn sm' + (st ? ' ghost' : '') + '" href="#/acts">Central Acts</a><a class="btn sm' + (st ? '' : ' ghost') + '" href="#/acts?state=WB">West Bengal Acts</a></div>'
    + '<form id="acF" class="row"><input name="q" placeholder="Search an Act by name, e.g. Arbitration, or a section, e.g. section 138 NI Act" value="' + esc(q) + '" style="flex:1;max-width:480px"><button class="btn">Search</button></form>'
    + '<p class="mute" style="margin:.4rem 0 0">' + (st ? 'The list of West Bengal State Acts. The text of each Act is added as it is collected.' : 'The list of Central Acts. Text and sections are re-checked every week; every section shows the judgments that cite it.') + '</p></div>'
    + '<div class="card" id="acL"><span class="mute">Loading...</span></div>');
  $('#acF').onsubmit = (e) => { e.preventDefault(); const v = e.target.q.value.trim(); if (typeof MODS !== 'undefined' && MODS && MODS.shell === 'tabs7' && /(?:^|\s)(?:section|sec\.?|s\.|u\/s|article|art\.?|rule|order)\s*\d+[a-z]{0,3}\b/i.test(v)) { location.hash = '#/?q=' + encodeURIComponent(v); return; } const u = new URLSearchParams(); if (v) u.set('q', v); if (st) u.set('state', st); const so = (new URLSearchParams(location.hash.split('?')[1] || '')).get('sort'); if (so) u.set('sort', so); location.hash = '#/acts' + (String(u) ? '?' + u : ''); };
  let r; try { r = await GET('/api/acts?q=' + encodeURIComponent(q) + (st ? '&state=' + st : '')); } catch (e) { $('#acL').innerHTML = '<span class="mute">' + esc(e.message) + '</span>'; return; }
  const A0 = r.acts || [];
  const sort = (new URLSearchParams(location.hash.split('?')[1] || '')).get('sort') === 'year' ? 'year' : 'az';
  const gone = (a) => a.status === 'repealed' || a.status === 'struck_down';
  const cmp = sort === 'year' ? (x, y) => (x.year || 0) - (y.year || 0) || String(x.name).localeCompare(y.name) : (x, y) => String(x.name).localeCompare(y.name);
  const A = A0.filter((a) => !gone(a)).sort(cmp).concat(A0.filter(gone).sort(cmp)); // Acts in force first; repealed Acts at the end, in red (owner 14.12.2026)
  const sl = (k, t) => '<a class="btn sm' + (sort === k ? '' : ' ghost') + '" href="#/acts?' + new URLSearchParams(Object.assign({}, q ? { q } : {}, st ? { state: st } : {}, { sort: k })) + '">' + t + '</a>';
  $('#acL').innerHTML = '<div class="row" style="gap:.5rem;margin-bottom:.4rem"><span class="mute">Order:</span>' + sl('az', 'A to Z') + sl('year', 'By year') + '<span class="mute">' + A.length + (q ? ' found' : ' of ' + r.total + ' Acts') + '</span></div>' + (A.length ? '<table class="tbl"><thead><tr><th>#</th><th>Act</th><th>Act No.</th><th>Sections</th><th>Judgments</th><th>Status</th></tr></thead><tbody>'
    + A.map((a) => '<tr' + (gone(a) ? ' style="color:#b00020"' : '') + '><td class="mute">' + (a.sno || '') + '</td><td><a href="#/acts/' + a.id + '"' + (gone(a) ? ' style="color:#b00020"' : '') + '><b>' + esc(a.name) + '</b></a>' + (gone(a) && a.replaced_by ? ' <a href="#/acts/' + a.replaced_by.id + '" title="Repealed. Now: ' + esc(a.replaced_by.name) + '" style="text-decoration:none">&#8618;</a><span class="mute" style="font-size:.85em"> ' + esc(a.replaced_by.name) + '</span>' : '') + '</td><td>' + esc(a.act_no || '') + '</td><td>' + (a.sections || '') + '</td><td>' + (a.judgments || '') + '</td><td>' + actBadge(a.status) + '</td></tr>').join('')
    + '</tbody></table>' : '<p>No Act found.</p>');
}, { office: true });

route(/^\/acts\/(\d+)$/, async ([id], prm) => {
  view('<div class="card"><span class="mute">Loading...</span></div>');
  let r; try { r = await GET('/api/acts/' + id); } catch (e) { view('<div class="card"><p>' + esc(e.message) + '</p><a class="btn ghost" href="#/acts">Central Acts</a></div>'); return; }
  const a = r.act, S = r.sections || [];
  view('<div class="row sp"><h1>' + esc(a.name) + '</h1><a class="btn ghost" href="#/acts">Acts</a></div>'
    + '<div class="card"><div class="row" style="gap:1rem;flex-wrap:wrap">' + (a.act_no ? '<span>Act No. <b>' + esc(a.act_no) + '</b> of ' + a.year + '</span>' : '') + actBadge(a.status)
    + (r.replaced_by ? '<span>Replaced by <a href="#/acts/' + r.replaced_by.id + '"><b>' + esc(r.replaced_by.name) + '</b></a></span>' : '')
    + (a.text_as_on ? '<span class="mute">Text as on ' + esc(a.text_as_on) + '</span>' : '') + '</div>'
    + (a.note && typeof ME !== 'undefined' && ME && ME.role === 'superadmin' ? '<p class="mute" style="margin:.4rem 0 0">' + esc(a.note) + '</p>' : '')
    + '<div id="lmBox"></div>'
    + '<div class="row" style="margin-top:.5rem;gap:.5rem"><button class="btn sm" id="acTxt" type="button">Full text</button>' + '<a class="btn sm ghost" href="#/bills?act=' + id + '">Bills on this Act</a>' + (a.official ? '<a class="btn sm ghost" target="_blank" rel="noopener" href="' + esc(a.official) + '">Official copy</a>' : '')
    + '<label class="row" style="gap:.3rem"><input type="checkbox" id="acOn"> Only judgments that interpret or apply a section</label></div></div>'
    + '<div class="card" id="acBody">' + (S.length ? '<ul class="list">' + S.map((s, i) => '<li><a href="#" data-i="' + i + '"><b>' + secLabel(s) + '</b>' + (s.heading ? ' - ' + esc(s.heading) : '') + '</a> <span class="mute">' + (s.judgments ? s.judgments + ' judgment' + (s.judgments > 1 ? 's' : '') : '') + '</span><div data-b="' + i + '" style="display:none;margin:.4rem 0 .6rem 1rem"></div></li>').join('') + '</ul>'
      : '<p class="mute">Sections of this Act are not in the database yet. They are added when the official copy is fetched.</p>') + '</div>');
  if (typeof lmActPanel === 'function') lmActPanel(id, '#lmBox'); // repeal banner, Repeals panel, subjects (views-lawmap.js)
  // Home search "Open the Act" (#/acts/:id?s=138&k=s): open that section once the page is drawn
  const s0 = prm && prm.get('s') ? String(prm.get('s')).toLowerCase() : '', k0 = (prm && prm.get('k')) || 's';
  if (s0) setTimeout(() => { const i = S.findIndex((x) => String(x.num).toLowerCase() === s0 && (x.kind || 's') === k0); const a = i >= 0 && document.querySelector('#acBody [data-i="' + i + '"]'); if (a) { a.click(); a.scrollIntoView({ block: 'start' }); } }, 0);
  $('#acTxt').onclick = async () => {
    const box = $('#acBody'); box.innerHTML = '<span class="mute">Loading...</span>';
    try { const t = await GET('/api/acts/' + id + '/text'); box.innerHTML = t.text ? '<pre style="white-space:pre-wrap;font:inherit">' + esc(t.text) + '</pre>' : '<p class="mute">The text of this Act is not in the database yet.</p>'; }
    catch (e) { box.innerHTML = '<p>' + esc(e.message) + '</p>'; }
  };
  $('#acBody').onclick = async (e) => {
    const x = e.target.closest('[data-i]'); if (!x) return; e.preventDefault();
    const s = S[+x.dataset.i], box = document.querySelector('[data-b="' + x.dataset.i + '"]');
    if (box.style.display !== 'none') { box.style.display = 'none'; return; }
    box.style.display = ''; box.innerHTML = '<span class="mute">Loading...</span>';
    try {
      const j = await GET('/api/acts/' + id + '/section?kind=' + encodeURIComponent(s.kind) + '&num=' + encodeURIComponent(s.num) + ($('#acOn').checked ? '&on=1' : ''));
      const sec = j.section || {};
      box.innerHTML = (sec.text ? '<pre style="white-space:pre-wrap;font:inherit;background:#f7f7f9;padding:.5rem;border-radius:6px">' + esc(sec.text) + '</pre>' : '')
        + ((sec.equivalents || []).length ? '<p class="mute">Corresponding: ' + sec.equivalents.map((q) => esc(q.act + ', ' + secLabel(q))).join('; ') + '</p>' : '')
        + '<p><b>Judgments citing ' + secLabel(s) + '</b> <span class="mute">' + j.total + '</span></p>'
        + (j.judgments.length ? '<ul class="list">' + j.judgments.map((d) => '<li><a href="#/judgment/' + d.id + (d.paras && d.paras[0] ? '?p=' + d.paras[0] : '') + '"' + (d.overruled ? ' style="color:#b00020"' : '') + '>' + esc(d.title) + '</a> <span class="mute">' + esc([d.court, d.date, cshow(d.citation)].filter(Boolean).join(' | ')) + (/interpreted|applied|struck/.test(d.role) ? ' | <b>' + esc(d.role) + '</b>' : '') + '</span></li>').join('') + '</ul>' : '<p class="mute">No judgment in the database cites this section yet.</p>');
      if (typeof lmSectionExtra === 'function') lmSectionExtra(id, s, box); // old <-> new sections, notes (views-lawmap.js)
    } catch (err) { box.innerHTML = '<p>' + esc(err.message) + '</p>'; }
  };
  // #/acts/<id>?s=s:302 opens that section at once (links from the subject map and from the old / new law)
  const want = (new URLSearchParams(location.hash.split('?')[1] || '')).get('s');
  if (want) { const [k, n] = want.includes(':') ? want.split(':') : ['s', want]; const i = S.findIndex((x) => x.kind === k && String(x.num).toLowerCase() === String(n).toLowerCase());
    const x = i >= 0 && document.querySelector('[data-i="' + i + '"]'); if (x) { x.click(); x.scrollIntoView({ block: 'center' }); } }
}, { office: true });
