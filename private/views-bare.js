/* ===== Bare Acts (75h): Central / State -> A to Z -> Act -> rules, regulations, notifications, circulars -> reader. Phone first. ===== */
const BA_CSS = '<style>.bq{display:flex;gap:.4rem;flex-wrap:wrap;align-items:center}.bq .btn{min-height:40px}.baz{display:flex;gap:.25rem;overflow-x:auto;padding:.3rem 0;-webkit-overflow-scrolling:touch}.baz a{flex:0 0 auto;min-width:34px;min-height:40px;display:flex;align-items:center;justify-content:center;border:1px solid #d9dce3;border-radius:8px;font-weight:600;text-decoration:none;color:inherit}.baz a.on{background:#1b3a6b;color:#fff;border-color:#1b3a6b}.baz a.off{opacity:.35;pointer-events:none}.bl{list-style:none;margin:0;padding:0}.bl li a{display:flex;justify-content:space-between;gap:.6rem;align-items:center;padding:.65rem .2rem;border-bottom:1px solid #eceef2;text-decoration:none;color:inherit;min-height:44px}.bl li a span.n{flex:1}.bc{font-size:.78rem;padding:.12rem .5rem;border-radius:99px;border:1px solid #cfd3dc;white-space:nowrap}.bc.ok{background:#e7f5ec;border-color:#9fd3b0}.bc.soon{background:#f4f5f8}.bc.rep{background:#fde9ea;border-color:#e3a2a7;color:#8a1020}.bgrp h2{font-size:1rem;margin:.9rem 0 .2rem}.bsec{white-space:pre-wrap;line-height:1.6;overflow-x:auto}.bnote{font-size:.9rem;border-top:1px dashed #cfd3dc;margin-top:.6rem;padding-top:.4rem}.bwarn{background:#fff6e0;border:1px solid #f0d58a;border-radius:8px;padding:.45rem .6rem;font-size:.88rem;margin:.4rem 0}.btoc{max-height:46vh;overflow:auto}.btoc a{display:block;padding:.5rem .2rem;border-bottom:1px solid #eceef2;text-decoration:none;color:inherit;min-height:40px}</style>';
const baBadge = (a) => a.tag === 'repealed' ? '<span class="bc rep">Repealed</span>' : (a.ready ? '<span class="bc ok">Ready</span>' : '<span class="bc soon">Coming soon</span>');
const baSoon = (t) => '<div class="card" style="text-align:center;padding:1.6rem 1rem"><div style="font-size:2rem">&#9878;</div><h2 style="margin:.3rem 0">Coming soon</h2><p class="mute" style="max-width:34rem;margin:.3rem auto">' + t + '</p></div>';
const BA_STATES = [['WB', 'West Bengal'], ['AP', 'Andhra Pradesh'], ['AR', 'Arunachal Pradesh'], ['AS', 'Assam'], ['BR', 'Bihar'], ['CG', 'Chhattisgarh'], ['DL', 'Delhi'], ['GA', 'Goa'], ['GJ', 'Gujarat'], ['HR', 'Haryana'], ['HP', 'Himachal Pradesh'], ['JK', 'Jammu and Kashmir'], ['JH', 'Jharkhand'], ['KA', 'Karnataka'], ['KL', 'Kerala'], ['MP', 'Madhya Pradesh'], ['MH', 'Maharashtra'], ['MN', 'Manipur'], ['ML', 'Meghalaya'], ['MZ', 'Mizoram'], ['NL', 'Nagaland'], ['OD', 'Odisha'], ['PB', 'Punjab'], ['RJ', 'Rajasthan'], ['SK', 'Sikkim'], ['TN', 'Tamil Nadu'], ['TS', 'Telangana'], ['TR', 'Tripura'], ['UP', 'Uttar Pradesh'], ['UK', 'Uttarakhand']];

route(/^\/bareact$/, async (_m, prm) => {
  const hq = new URLSearchParams(location.hash.split('?')[1] || '');
  const jur = hq.get('j') === 'S' ? 'S' : 'C', st = hq.get('st') || 'WB', q = (hq.get('q') || '').trim(), L1 = (hq.get('l') || '').toUpperCase().slice(0, 1), prev = hq.get('preview') === '1';
  view(BA_CSS + '<div class="row sp"><h1>Bare Acts</h1><span class="mute" id="baSt"></span></div><div id="baB"><div class="card"><span class="mute">Loading...</span></div></div>');
  let S; try { S = await GET('/api/bare/state'); } catch (e) { $('#baB').innerHTML = '<div class="card"><p>' + esc(e.message) + '</p></div>'; return; }
  const isSA = typeof ME !== 'undefined' && ME && ME.role === 'superadmin';
  const modeBox = isSA ? '<div class="card"><div class="bq"><b>Library switch (Super Admin)</b><select id="baMode"><option value="auto">Auto: opens when the first Act is ready</option><option value="on">Open now</option><option value="off">Closed (Coming soon)</option></select>' + (S.live ? '' : '<a class="btn sm ghost" href="#/bareact?preview=1">Preview the page</a>') + '<span class="mute">' + S.ready_acts + ' Acts ready, ' + S.planned_acts + ' planned, ' + S.planned_items + ' rules, notifications and other items listed</span></div></div>' : '';
  const bind = () => { const m = $('#baMode'); if (m) { m.value = S.mode; m.onchange = async () => { try { await PUT('/api/bare/mode', { mode: m.value }); toast('Saved'); go(); } catch (e) { toast(e.message); } }; } };
  if (!S.live && !prev) {
    $('#baB').innerHTML = modeBox + baSoon('Every Central and State Act, fully updated with all its amendments, rules, regulations, notifications, circulars and bye-laws, in one clean page. It opens here as soon as the first Acts are ready.');
    bind(); return;
  }
  let R; try { R = await GET('/api/bare/index?jur=' + jur + (jur === 'S' ? '&state=' + st : '')); } catch (e) { $('#baB').innerHTML = '<div class="card"><p>' + esc(e.message) + '</p></div>'; return; }
  const A = R.acts || [], key = (a) => String(a.name).replace(/^the\s+/i, '').charAt(0).toUpperCase();
  const have = {}; A.forEach((a) => { have[key(a)] = (have[key(a)] || 0) + 1; });
  const L0 = L1 || Object.keys(have).sort()[0] || 'A';
  const lnk = (o) => '#/bareact?' + new URLSearchParams(Object.assign({}, jur === 'S' ? { j: 'S', st } : {}, o));
  const href = (a) => a.id ? '#/bareact/' + a.id : '#/bareact/x?n=' + encodeURIComponent(a.name);
  const row = (a) => '<li><a href="' + href(a) + '"><span class="n">' + esc(a.name) + '</span>' + baBadge(a) + '</a></li>';
  const ql = q.toLowerCase(), shown = q.length >= 2 ? A.filter((a) => a.name.toLowerCase().includes(ql)) : A.filter((a) => key(a) === L0);
  const now = A.filter((a) => a.ready);
  $('#baSt').textContent = R.total + ' Acts';
  $('#baB').innerHTML = modeBox
    + '<div class="card"><div class="bq"><a class="btn sm' + (jur === 'S' ? ' ghost' : '') + '" href="#/bareact">Central Acts</a><a class="btn sm' + (jur === 'S' ? '' : ' ghost') + '" href="#/bareact?j=S&st=' + st + '">State Acts</a>'
    + (jur === 'S' ? '<select id="baSel" aria-label="State">' + BA_STATES.map((s) => '<option value="' + s[0] + '"' + (s[0] === st ? ' selected' : '') + '>' + s[1] + '</option>').join('') + '</select>' : '') + '</div>'
    + '<form id="baF" class="bq" style="margin-top:.5rem"><input name="q" type="search" placeholder="Search an Act by name" value="' + esc(q) + '" style="flex:1;min-width:12rem"><button class="btn">Search</button></form>'
    + '<div class="baz" role="navigation" aria-label="A to Z">' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => '<a class="' + (have[c] ? '' : 'off') + (!q && c === L0 ? ' on' : '') + '" href="' + lnk({ l: c }) + '">' + c + '</a>').join('') + '</div></div>'
    + (now.length && !q ? '<div class="card"><b>Available now</b><ul class="bl">' + now.map(row).join('') + '</ul></div>' : '')
    + '<div class="card"><b>' + (q.length >= 2 ? 'Results for "' + esc(q) + '"' : 'Acts beginning with ' + L0) + '</b> <span class="mute">' + shown.length + '</span>'
    + (shown.length ? '<ul class="bl">' + shown.slice(0, 300).map(row).join('') + '</ul>' : '<p class="mute">' + (jur === 'S' && st !== 'WB' ? 'The Acts of this State are being collected. Coming soon.' : 'No Act found.') + '</p>')
    + (R.engine ? '' : '<p class="mute">The full list of Acts could not be loaded just now; showing the Acts being prepared.</p>') + '</div>';
  bind();
  $('#baF').onsubmit = (e) => { e.preventDefault(); location.hash = lnk({ q: e.target.q.value.trim() }); };
  const sel = $('#baSel'); if (sel) sel.onchange = () => { location.hash = '#/bareact?j=S&st=' + sel.value; };
}, { office: true });

route(/^\/bareact\/x$/, async () => {
  const n = new URLSearchParams(location.hash.split('?')[1] || '').get('n') || 'This Act';
  view(BA_CSS + '<div class="row sp"><h1>' + esc(n) + '</h1><a class="btn ghost" href="#/bareact">Bare Acts</a></div>' + baSoon('This Act is in the list and is being prepared. Its updated Bare Act, rules, regulations and notifications will open here when ready.'));
}, { office: true });

route(/^\/bareact\/([a-z0-9._-]+)$/, async ([id]) => {
  view(BA_CSS + '<div class="card"><span class="mute">Loading...</span></div>');
  let a; try { a = await GET('/api/bare/act/' + id); } catch (e) { view(BA_CSS + '<div class="card"><p>' + esc(e.message) + '</p><a class="btn ghost" href="#/bareact">Bare Acts</a></div>'); return; }
  const lk = (r) => r.id ? '<a href="#/bareact/' + r.id + '"><b>' + esc(r.name) + '</b></a>' : '<b>' + esc(r.name) + '</b>';
  const wef = (r) => r.wef ? ' <span class="mute">(' + esc(r.wef) + ')</span>' : '';
  const it = (i) => '<li><a href="#/bareact/' + a.id + '/' + i.id + '"><span class="n">' + esc(i.title) + '</span><span class="bc ' + (i.ready ? 'ok' : 'soon') + '">' + (i.ready ? 'Ready' : 'Coming soon') + '</span></a></li>';
  view(BA_CSS + '<div class="row sp"><h1 style="font-size:1.25rem">' + esc(a.name) + '</h1><a class="btn ghost" href="#/bareact' + (a.jur === 'WB' ? '?j=S&st=WB' : '') + '">Bare Acts</a></div>'
    + '<div class="card"><div class="bq">' + baBadge(a) + (a.text ? '<span class="mute">Updated up to ' + esc(a.text.verified_through || '') + '</span>' : '') + '</div>'
    + (a.tag === 'repealed' ? '<div class="bwarn">This Act is repealed. It is kept because old cases are still decided under it.</div>' : '')
    + (a.replaced_by.length ? '<p style="margin:.4rem 0">Replaced by ' + a.replaced_by.map((r) => lk(r) + wef(r)).join(', ') + '</p>' : '')
    + (a.replaces.length ? '<p style="margin:.4rem 0">Replaces ' + a.replaces.map((r) => lk(r) + wef(r)).join(', ') + '</p>' : '')
    + (a.repeals.length ? '<details><summary>Repeals ' + a.repeals.length + ' earlier Acts</summary><ul>' + a.repeals.map((r) => '<li>' + esc(r.name) + '</li>').join('') + '</ul></details>' : '')
    + '<ul class="bl" style="margin-top:.5rem"><li><a href="#/bareact/' + a.id + '/act"><span class="n"><b>The Act</b> (bare Act, fully updated)</span><span class="bc ' + (a.ready ? 'ok' : 'soon') + '">' + (a.ready ? 'Ready' : 'Coming soon') + '</span></a></li></ul></div>'
    + a.groups.map((g) => '<div class="card bgrp"><h2>' + esc(g.label) + ' <span class="mute">' + g.items.length + '</span></h2><ul class="bl">' + g.items.map(it).join('') + '</ul></div>').join('')
    + (a.groups.length ? '' : '<div class="card"><span class="mute">Rules, notifications and circulars for this Act will be listed here.</span></div>'));
}, { office: true });

route(/^\/bareact\/([a-z0-9._-]+)\/([a-z0-9._-]+)$/, async ([id, nid]) => {
  view(BA_CSS + '<div class="card"><span class="mute">Loading...</span></div>');
  let n; try { n = await GET('/api/bare/act/' + id + '/node/' + nid); } catch (e) { view(BA_CSS + '<div class="card"><p>' + esc(e.message) + '</p><a class="btn ghost" href="#/bareact/' + id + '">Back</a></div>'); return; }
  const head = '<div class="row sp"><h1 style="font-size:1.15rem">' + esc(n.node.title) + '</h1><a class="btn ghost" href="#/bareact/' + id + '">' + esc(n.act.name) + '</a></div>';
  if (n.soon) { view(BA_CSS + head + baSoon('This will open here as soon as it is finished and checked against the official text.')); return; }
  const T = n.toc, M = n.meta, want = new URLSearchParams(location.hash.split('?')[1] || '').get('s');
  let cur = Math.max(0, T.findIndex((t) => String(t.num).toLowerCase() === String(want || '').toLowerCase()));
  view(BA_CSS + head + '<div class="card"><div class="bq"><span class="mute">As on ' + esc(M.as_on || '') + ' &middot; checked up to ' + esc(M.verified_through || '') + (M.edition ? ' &middot; ' + esc(M.edition) : '') + '</span></div>'
    + (M.stale ? '<div class="bwarn">This text was last checked on ' + esc(M.verified_through) + '. A newer amendment may not be in it yet.</div>' : '')
    + '<div class="bq" style="margin-top:.4rem"><button class="btn sm ghost" id="baT" type="button">Contents (' + T.length + ')</button><button class="btn sm ghost" id="baPs" type="button">Print this section</button><button class="btn sm ghost" id="baPa" type="button">Print all</button><button class="btn sm" id="baBk" type="button">Bare Act book (PDF)</button></div><div id="baTc" class="btoc" style="display:none"></div></div>'
    + '<div class="card" id="baS"></div><div class="bq" style="justify-content:space-between"><button class="btn ghost" id="baP" type="button">Previous</button><button class="btn ghost" id="baN" type="button">Next</button></div>');
  const lab = (t) => (/^\d/.test(String(t.num)) ? 'Section ' : '') + t.num + (t.heading ? ' - ' + t.heading : '');
  $('#baTc').innerHTML = T.map((t, i) => '<a href="#" data-i="' + i + '">' + (t.part ? '<span class="mute">' + esc(t.part) + '</span><br>' : '') + esc(lab(t)) + '</a>').join('');
  let last = null;
  const secHtml = (s) => '<h2 style="font-size:1.05rem;margin:0 0 .4rem">' + esc((/^\d/.test(String(s.num)) ? 'Section ' : '') + s.num + (s.heading ? '. ' + s.heading : '')) + '</h2>'
    + (s.status && s.status !== 'in_force' ? '<div class="bwarn">' + (s.status === 'not_yet_in_force' ? 'Not yet in force' + (s.in_force_from ? ' (from ' + esc(s.in_force_from) + ')' : '') : s.status === 'omitted' ? 'Omitted' : 'Substituted') + '</div>' : '')
    + '<div class="bsec">' + esc(s.text) + '</div>'
    + (s.notes && s.notes.length ? '<div class="bnote">' + s.notes.map((x) => '<p style="margin:.25rem 0"><sup>' + esc(x.n) + '</sup> ' + esc(x.text) + (x.status === 'not_yet_in_force' ? ' <b>(not yet in force)</b>' : '') + '</p>').join('') + '</div>' : '');
  const show = async (i) => {
    cur = Math.min(Math.max(0, i), T.length - 1); $('#baS').innerHTML = '<span class="mute">Loading...</span>';
    try { last = await GET('/api/bare/act/' + id + '/node/' + nid + '/section?num=' + encodeURIComponent(T[cur].num)); $('#baS').innerHTML = secHtml(last); window.scrollTo(0, 0); }
    catch (e) { $('#baS').innerHTML = '<p>' + esc(e.message) + '</p>'; }
    $('#baP').disabled = cur === 0; $('#baN').disabled = cur === T.length - 1;
  };
  $('#baT').onclick = () => { const b = $('#baTc'); b.style.display = b.style.display === 'none' ? '' : 'none'; };
  $('#baTc').onclick = (e) => { const x = e.target.closest('[data-i]'); if (!x) return; e.preventDefault(); $('#baTc').style.display = 'none'; show(+x.dataset.i); };
  $('#baP').onclick = () => show(cur - 1); $('#baN').onclick = () => show(cur + 1);
  // printing: one section, or everything, or the book (cover, contents, then the text); done in a hidden frame so no pop-up is blocked
  const PCSS = '@page{size:A5;margin:16mm 14mm 18mm;@bottom-center{content:counter(page)}}body{font:11pt/1.5 "Bookman Old Style",Georgia,serif;text-align:justify}h1,h2,h3{text-align:center}h3{font-size:11pt;text-align:left;margin:1.2em 0 .3em}.t{white-space:pre-wrap}.f{font-size:9pt;border-top:1px solid #999;margin-top:.4em;padding-top:.2em}.cv{height:170mm;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;page-break-after:always}.cv h1{font-size:22pt}.pb{page-break-after:always}';
  const sx = (s) => '<h3>' + esc((/^\d/.test(String(s.num)) ? 'Section ' : '') + s.num + (s.heading ? '. ' + s.heading : '')) + '</h3><div class="t">' + esc(s.text) + '</div>' + ((s.notes || []).length ? '<div class="f">' + s.notes.map((x) => '<div>' + esc(x.n) + ' ' + esc(x.text) + '</div>').join('') + '</div>' : '');
  const printDoc = (body) => {
    const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(f);
    const d = f.contentWindow.document; d.open(); d.write('<!doctype html><html><head><meta charset="utf-8"><title>Vakpati</title><style>' + PCSS + '</style></head><body>' + body + '</body></html>'); d.close();
    setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { toast('Printing is not available here.'); } setTimeout(() => f.remove(), 60000); }, 300);
  };
  $('#baPs').onclick = () => { if (last) printDoc('<h2>' + esc(n.node.title) + '</h2>' + sx(last)); };
  const whole = async () => GET('/api/bare/act/' + id + '/node/' + nid + '/all');
  $('#baPa').onclick = async () => { try { const w = await whole(); printDoc('<h2>' + esc(w.title) + '</h2>' + w.sections.map(sx).join('')); } catch (e) { toast(e.message); } };
  $('#baBk').onclick = async () => {
    try {
      const w = await whole();
      printDoc('<div class="cv"><div style="letter-spacing:.2em;font-size:10pt">VAKPATI</div><h1>' + esc(w.title) + '</h1><div>Bare Act, updated up to ' + esc(w.meta.verified_through || '') + '</div><div style="margin-top:2.4em">Raja Satyajit Banerjee</div><div style="font-size:10pt">Advocate</div></div><div class="pb"></div>'
        + '<h2>Contents</h2><div class="pb">' + w.sections.map((s) => '<div>' + esc((/^\d/.test(String(s.num)) ? 'Section ' : '') + s.num + (s.heading ? '. ' + s.heading : '')) + '</div>').join('') + '</div>' + w.sections.map(sx).join(''));
    } catch (e) { toast(e.message); }
  };
  show(cur);
}, { office: true });
