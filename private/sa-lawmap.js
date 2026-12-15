/* Super Admin copy of views-lawmap.js: the Super Admin login loads only sa-*.js files, so this page is repeated here (release 75l). Keep in step with views-lawmap.js. */
/* ===== Books > Subjects (owner 11.12.2026): LLB subject -> its bare Acts (in force and repealed) -> the bare Act -> section notes -> judgments ===== */
const LMST = { in_force: ['In force', 'color:#1b6e3a'], repealed: ['Repealed', 'color:#b00020'], struck_down: ['Struck down', 'color:#b00020'], spent: ['Spent', 'color:#8a6d00'] };
const lmBadge = (s) => { const b = LMST[s] || LMST.in_force; return '<span class="pill" style="' + b[1] + ';font-weight:600">' + b[0] + '</span>'; };
const lmActLink = (a, extra) => a && a.id ? '<a href="#/acts/' + a.id + (extra || '') + '"><b>' + esc(a.name) + '</b></a>' + (a.year && !/\d{4}/.test(a.name) ? ', ' + a.year : '')
  : '<b>' + esc((a && a.name) || '') + '</b>' + (a && a.year ? ', ' + a.year : '') + ' <span class="mute">(text being added to the library)</span>';

route(/^\/subjects$/, async () => {
  const q = (new URLSearchParams(location.hash.split('?')[1] || '')).get('q') || '';
  view('<div class="row sp"><h1>Subjects and Acts</h1><span><a class="btn ghost" href="#/books">Books</a> <a class="btn ghost" href="#/acts">Central Acts</a>'
    + (ME && (ME.role === 'admin' || ME.role === 'advocate') ? ' <a class="btn ghost" href="#/lawmap-admin">Map queue</a>' : '') + '</span></div>'
    + '<div class="card"><input id="lmq" placeholder="Search a subject, e.g. Labour" value="' + esc(q) + '" style="width:100%;max-width:420px">'
    + '<p class="mute" style="margin:.4rem 0 0">Each LLB subject lists its bare Acts, including repealed Acts (still needed for old cases). Open an Act for the exact bare text, the notes on each section and the judgments that cite it.</p></div>'
    + '<div class="card" id="lmS"><span class="mute">Loading...</span></div>');
  let r; try { r = await GET('/api/lawmap/subjects'); } catch (e) { $('#lmS').innerHTML = '<p>' + esc(e.message) + '</p>'; return; }
  const draw = (t) => { const S = (r.subjects || []).filter((s) => !t || s.name.toLowerCase().includes(t.toLowerCase()));
    $('#lmS').innerHTML = S.length ? '<ul class="list">' + S.map((s) => '<li><a href="#/subjects/' + s.id + '"><b>' + esc(s.name) + '</b></a> <span class="mute">' + s.n + ' Act' + (s.n > 1 ? 's' : '') + '</span></li>').join('') + '</ul>' : '<p class="mute">No subject found.</p>'; };
  draw(q); $('#lmq').oninput = (e) => draw(e.target.value);
}, { office: true });

route(/^\/subjects\/(\d+)$/, async ([id]) => {
  const f = (new URLSearchParams(location.hash.split('?')[1] || '')).get('f') || 'all';
  view('<div class="card"><span class="mute">Loading...</span></div>');
  let r; try { r = await GET('/api/lawmap/subjects/' + id + '?f=' + encodeURIComponent(f)); } catch (e) { view('<div class="card"><p>' + esc(e.message) + '</p><a class="btn ghost" href="#/subjects">Subjects</a></div>'); return; }
  const c = r.counts || {}, A = r.acts || [];
  const tab = (k, label, n) => '<a class="btn sm' + (r.filter === k ? '' : ' ghost') + '" href="#/subjects/' + id + (k === 'all' ? '' : '?f=' + k) + '">' + label + ' (' + (n || 0) + ')</a>';
  view('<div class="row sp"><h1>' + esc(r.subject.name) + '</h1><a class="btn ghost" href="#/subjects">All subjects</a></div>'
    + '<div class="card"><div class="row" style="gap:.5rem">' + tab('all', 'All', c.all) + tab('in_force', 'In force', c.in_force) + tab('repealed', 'Repealed', c.repealed) + '</div></div>'
    + '<div class="card">' + (A.length ? '<table class="tbl"><thead><tr><th>Bare Act</th><th>Status</th><th>Link</th></tr></thead><tbody>'
      + A.map((a) => '<tr><td>' + lmActLink(a) + (a.via ? ' <span class="mute">(repealed law of this subject)</span>' : '') + '</td><td>' + lmBadge(a.status) + '</td><td>'
        + (a.repealed_by ? 'Repealed by ' + lmActLink(a.repealed_by) + (a.repealed_by.section ? ', ' + esc(a.repealed_by.section) : '') + (a.repealed_by.wef ? ', w.e.f. ' + esc(a.repealed_by.wef) : '')
          : a.repeals ? '<span class="mute">Repeals ' + a.repeals + ' earlier Act' + (a.repeals > 1 ? 's' : '') + '</span>' : '') + '</td></tr>').join('')
      + '</tbody></table>' : '<p class="mute">No Act under this filter.</p>') + '</div>');
}, { office: true });

route(/^\/lawmap-admin$/, async () => {
  if (!ME || ME.role !== 'superadmin') { location.hash = '#/'; return; }
  view('<div class="card"><span class="mute">Loading...</span></div>');
  let r, S; try { [r, S] = await Promise.all([GET('/api/lawmap/queue'), GET('/api/lawmap/subjects')]); } catch (e) { view('<div class="card"><p>' + esc(e.message) + '</p></div>'); return; }
  const st = r.stats || {}; const opts = '<option value="">Subject...</option>' + ((S && S.subjects) || []).map((s) => '<option value="' + s.id + '">' + esc(s.name) + '</option>').join('');
  view('<div class="row sp"><h1>Subject map queue</h1><a class="btn ghost" href="#/subjects">Subjects</a></div>'
    + '<div class="card"><p>' + st.subjects + ' subjects, ' + st.acts + ' Acts mapped, ' + st.repeal_links + ' repeal links (' + st.repeal_links_in_force + ' in force), ' + st.xwalk_links + ' old/new section links, ' + st.notes + ' section notes.'
    + (st.nightly ? ' <span class="mute">Last nightly check ' + esc(st.nightly.at) + ': ' + st.nightly.found + ' Acts found, ' + st.nightly.missing + ' not yet in the library (' + st.nightly.queued + ' sent to the fetcher).</span>' : '') + '</p></div>'
    + '<div class="card"><h2>Central Acts with no subject (' + r.unassigned.length + ')</h2>' + (r.unassigned.length ? '<table class="tbl"><tbody>' + r.unassigned.map((a) => '<tr><td><a href="#/acts/' + a.id + '">' + esc(a.name) + '</a>' + (a.year ? ', ' + a.year : '') + '</td><td><select data-as="' + a.id + '">' + opts + '</select></td></tr>').join('') + '</tbody></table>' : '<p class="mute">None.</p>') + '</div>'
    + '<div class="card"><h2>Acts on the map not yet in the library (' + r.missing.length + ')</h2>' + (r.missing.length ? '<ul class="list">' + r.missing.map((a) => '<li>' + esc(a.name) + (a.year ? ', ' + a.year : '') + '</li>').join('') + '</ul><p class="mute">These are queued for the Mac mini fetcher every night.</p>' : '<p class="mute">None.</p>') + '</div>');
  document.querySelectorAll('[data-as]').forEach((x) => { x.onchange = async () => { if (!x.value) return; try { await POST('/api/lawmap/assign', { subject_id: +x.value, act_id: +x.dataset.as }); x.closest('tr').style.opacity = '.4'; toast('Added to the subject'); } catch (e) { toast(e.message, true); } }; });
}, { office: true });

// ---- used by the bare Act page (views-acts.js): repeal banner, Repeals panel, subjects
async function lmActPanel(id, boxSel) {
  const box = document.querySelector(boxSel); if (!box) return null;
  let r; try { r = await GET('/api/lawmap/act/' + id); } catch (e) { box.innerHTML = ''; return null; }
  const by = (r.repealed_by || []), rep = (r.repeals || []);
  let h = '';
  for (const b of by) h += b.in_force ? '<div style="background:#fdecee;border-left:4px solid #b00020;padding:.5rem .7rem;margin:.4rem 0"><b style="color:#b00020">Repealed</b> by ' + lmActLink(b) + (b.section ? ', ' + esc(b.section) : '') + (b.wef ? ', w.e.f. ' + esc(b.wef) : '') + '.'
      + (b.savings ? ' Savings: ' + (b.id ? '<a href="#/acts/' + b.id + '?s=s:' + encodeURIComponent(String(b.savings).replace(/^s\.\s*/, '').replace(/\(.*/, '')) + '">' + esc(b.savings) + '</a>' : esc(b.savings)) + ' of that Act (proceedings, rights and liabilities under this Act).' : '')
      + (b.note ? '<div class="mute">' + esc(b.note) + '</div>' : '') + '</div>'
    : '<div class="mute" style="margin:.4rem 0">To be repealed by ' + lmActLink(b) + (b.section ? ', ' + esc(b.section) : '') + ' - not yet in force.' + (b.note ? ' ' + esc(b.note) : '') + '</div>';
  if (rep.length) h += '<div style="margin:.5rem 0"><b>Acts repealed by this Act</b><table class="tbl" style="margin:.3rem 0 0"><thead><tr><th>Repealed Act</th><th>Year</th><th>Section</th><th>W.e.f.</th><th>Note</th></tr></thead><tbody>' + rep.map((o) => '<tr><td>' + lmActLink(o) + ' ' + (o.in_force ? lmBadge('repealed') : '<span class="mute">(not yet in force)</span>') + '</td><td>' + esc(o.year || '') + '</td><td>' + esc(o.section || '') + '</td><td>' + esc(o.wef || '') + '</td><td class="mute">' + esc(o.note || '') + '</td></tr>').join('') + '</tbody></table></div>';
  if ((r.subjects || []).length) h += '<div class="row" style="gap:.4rem;flex-wrap:wrap;margin-top:.3rem"><span class="mute">Subjects:</span>' + r.subjects.map((s) => '<a class="pill" href="#/subjects/' + s.id + '">' + esc(s.name) + '</a>').join('') + '</div>';
  box.innerHTML = h; return r;
}
// notes with citations and cause titles made clickable
function lmNoteHtml(n) {
  let t = esc(n.body);
  for (const ref of (n.refs || [])) { const e = esc(ref.text); t = t.split(e).join('<a href="#" class="lm-ref" data-q="' + e + '">' + e + '</a>'); }
  return '<div style="white-space:pre-wrap;border-left:3px solid #c9a227;padding:.3rem .6rem;margin:.3rem 0">' + t + '<div class="mute" style="font-size:11px">' + esc([n.author, String(n.updated_at || '').slice(0, 10)].filter(Boolean).join(' · ')) + '</div></div>';
}
async function lmSectionExtra(id, s, box) {
  let r; try { r = await GET('/api/lawmap/act/' + id + '/section?kind=' + encodeURIComponent(s.kind) + '&num=' + encodeURIComponent(s.num)); } catch (e) { return; }
  const can = ME && (ME.role === 'admin' || ME.role === 'advocate');
  const lab = (x) => (x.num ? 'Section ' + String(x.num).toUpperCase() : '');
  let h = '';
  if ((r.links || []).length) h += '<div style="margin:.4rem 0"><b>Corresponding sections</b><ul class="list" style="margin:.2rem 0">' + r.links.map((x, i) => '<li><span class="mute">' + esc(x.dir) + ':</span> '
    + (x.id ? '<a href="#/acts/' + x.id + '?s=s:' + encodeURIComponent(x.num) + '">' + esc(x.name) + ', ' + lab(x) + '</a> <a href="#" class="mute" data-xj="' + i + '">judgments</a><div data-xjb="' + i + '"></div>' : esc(x.name) + ', ' + lab(x)) + '</li>').join('') + '</ul></div>';
  h += '<div style="margin:.4rem 0"><b>Notes and commentary</b>' + ((r.notes || []).length ? r.notes.map(lmNoteHtml).join('') : ' <span class="mute">No note on this section yet.</span>')
    + (can ? '<details style="margin-top:.3rem"><summary class="mute">Add a note</summary><textarea data-nt rows="4" style="width:100%" placeholder="Commentary. Cite judgments by citation, e.g. (2017) 10 SCC 1, or by cause title, e.g. K.S. Puttaswamy v. Union of India."></textarea><button class="btn sm" type="button" data-ns>Save note</button></details>' : '') + '</div>';
  const wrap = document.createElement('div'); wrap.innerHTML = h; box.appendChild(wrap);
  wrap.querySelectorAll('[data-xj]').forEach((a) => { a.onclick = async (e) => { e.preventDefault(); const x = r.links[+a.dataset.xj], b = wrap.querySelector('[data-xjb="' + a.dataset.xj + '"]');
    b.innerHTML = '<span class="mute">Loading...</span>';
    try { const j = await GET('/api/acts/' + x.id + '/section?kind=s&num=' + encodeURIComponent(x.num));
      b.innerHTML = (j.judgments || []).length ? '<ul class="list">' + j.judgments.map((d) => '<li><a href="#/judgment/' + d.id + '">' + esc(d.title) + '</a> <span class="mute">' + esc([d.court, d.date, d.citation].filter(Boolean).join(' | ')) + '</span></li>').join('') + '</ul>' : '<span class="mute">No judgment cites it yet.</span>'; }
    catch (err) { b.innerHTML = '<span class="mute">' + esc(err.message) + '</span>'; } }; });
  const sv = wrap.querySelector('[data-ns]');
  if (sv) sv.onclick = async () => { const t = wrap.querySelector('[data-nt]').value.trim(); if (!t) return;
    try { await POST('/api/lawmap/note', { act_id: +id, kind: s.kind, num: s.num, body: t }); toast('Note saved'); wrap.remove(); lmSectionExtra(id, s, box); } catch (e) { toast(e.message, true); } };
}
// clicking a citation or cause title in a note opens the judgment (or the search when it is not in Vakpati yet)
document.addEventListener('click', async (e) => {
  const a = e.target.closest && e.target.closest('.lm-ref'); if (!a) return; e.preventDefault();
  try { const r = await GET('/api/lawmap/find-judgment?q=' + encodeURIComponent(a.dataset.q)); if (r.id) { location.hash = '#/judgment/' + r.id; return; } } catch (err) { /* fall through */ }
  location.hash = '#/research?q=' + encodeURIComponent(a.dataset.q);
});
