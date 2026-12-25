'use strict';
/* ===== Landmark Judgments: subject index, search within landmarks, open in the judgment viewer ===== */
const LM = { q: '', subject: '', year: '', bench: '' };
const lmItem = (x) => `<div class="card lm-it" data-id="${x.id}" style="margin:.4rem 0;padding:.7rem 1rem">
  <div style="display:flex;gap:.6rem;align-items:baseline;flex-wrap:wrap"><b>${esc(x.title)}</b>${x.overruled ? '<span class="pill" style="background:#fde8e8;color:#9b1c1c" title="' + esc(x.status_ref || 'Later overruled') + '">Overruled</span>' : ''}</div>
  <div class="mute" style="font-size:12px">${esc(x.court)}${x.year ? ' · ' + esc(x.year) : ''}${cshow(x.citation) ? ' · ' + esc(cshow(x.citation)) : ''}${x.bench_size ? ' · ' + esc(x.bench_size) + '-judge bench' : ''}${x.bench ? ' · ' + esc(x.bench) : ''}</div>
  ${x.point ? '<div style="margin:.3rem 0;font-size:12px">' + esc(x.point) + '</div>' : ''}
  <button class="btn ghost sm lm-open" data-id="${x.id}">Open judgment</button></div>`;
async function lmLoad() {
  const box = $('#lmList'); if (!box) return; box.innerHTML = '<p class="mute">Loading…</p>';
  const qs = new URLSearchParams(); if (LM.q) qs.set('q', LM.q); if (LM.subject) qs.set('subject', LM.subject); if (LM.year) qs.set('year', LM.year); if (LM.bench) qs.set('bench', LM.bench);
  let r; try { r = await GET('/api/landmarks?' + qs.toString()); } catch (e) { box.innerHTML = `<div class="card"><p>${esc(e.message)}</p></div>`; return; }
  $('#lmSide').innerHTML = `<a href="#" class="lm-sub ${LM.subject ? '' : 'on'}" data-s="">All subjects</a>` + (r.subjects || []).map((s) => `<a href="#" class="lm-sub ${LM.subject === s.subject ? 'on' : ''}" data-s="${esc(s.subject)}">${esc(s.subject)} <span class="mute">(${s.count})</span></a>`).join('');
  box.innerHTML = r.total ? (r.groups || []).map((g) => `<h3 style="margin:1rem 0 .2rem">${esc(g.subject)}</h3>` + g.items.map(lmItem).join('')).join('') : '<p class="mute">No landmark judgment matches.</p>';
  const ss = $('#lmSubj'); if (ss) ss.innerHTML = '<option value="">All subjects / Acts</option>' + (r.subjects || []).map((s) => `<option value="${esc(s.subject)}" ${LM.subject === s.subject ? 'selected' : ''}>${esc(s.subject)} (${s.count})</option>`).join('');
  const ys = $('#lmYear'); if (ys && r.years && r.years.length && !ys.dataset.done) { ys.dataset.done = 1; ys.innerHTML = '<option value="">All years</option>' + r.years.map((y) => `<option value="${y.year}" ${String(y.year) === LM.year ? 'selected' : ''}>${y.year} (${y.count})</option>`).join(''); }
  $('#lmCount').textContent = r.total + ' landmark judgment' + (r.total === 1 ? '' : 's');
}
route(/^\/landmarks$/, async (_m, prm) => {
  if (prm && prm.get('q')) LM.q = prm.get('q');   // Home search "Landmarks" link carries the query
  view(`<div class="card"><h2>Landmark Judgments</h2><p class="mute">Landmark judgments of the Supreme Court and the High Courts, arranged by subject and Act. Choose a subject or Act from the list, or search by case name, citation, judge or point of law; filter by year and bench size. These judgments also come first in every Vakpati search.</p><p class="mute" id="lmCount"></p>
    <form id="lmF" class="row" style="gap:.5rem;flex-wrap:wrap" autocomplete="off"><input name="q" placeholder="Search landmarks: case name, citation, bench, point of law" style="flex:1;min-width:220px" aria-label="Search landmarks" value="${esc(LM.q)}"><select name="subject" id="lmSubj" aria-label="Subject or Act" style="max-width:260px"><option value="">All subjects / Acts</option>${LM.subject ? `<option selected value="${esc(LM.subject)}">${esc(LM.subject)}</option>` : ''}</select><select name="year" id="lmYear" aria-label="Year"><option value="">All years</option>${LM.year ? `<option selected value="${esc(LM.year)}">${esc(LM.year)}</option>` : ''}</select><select name="bench" aria-label="Bench size"><option value="">Any bench</option>${[3, 5, 7, 9].map((n) => `<option value="${n}" ${String(n) === LM.bench ? 'selected' : ''}>${n} or more judges</option>`).join('')}</select><button class="btn sm">Search</button></form></div>
    <div style="display:grid;grid-template-columns:minmax(150px,230px) 1fr;gap:1rem"><aside id="lmSide" class="card" style="align-self:start"></aside><section id="lmList"></section></div>`);
  $('#lmF').onsubmit = (e) => { e.preventDefault(); LM.q = e.target.q.value.trim(); LM.year = e.target.year.value; LM.bench = e.target.bench.value; LM.subject = e.target.subject.value; lmLoad(); };
  $('#lmF').onchange = (e) => { if (e.target.tagName === 'SELECT') $('#lmF').requestSubmit(); };
  $('#lmSide').onclick = (e) => { const a = e.target.closest('.lm-sub'); if (!a) return; e.preventDefault(); LM.subject = a.dataset.s; lmLoad(); };
  $('#lmList').onclick = (e) => { const b = e.target.closest('.lm-open'); if (b) location.hash = '#/judgment/' + b.dataset.id; };
  lmLoad();
});
/* Judgment text: re-flow the broken lines of the source text into proper justified paragraphs (display only, the stored text is not changed) */
function jFmt(body, hp) {
  const SW = /^(of|the|and|in|to|for|by|or|a|an|on|at|as|with|from|is|be|it|that|which|was|were|not)$/;
  const isHead = (l) => l.length <= 110 && /[A-Z]/.test(l) && !/[a-z]/.test(l);
  const blocks = []; let cur = [];
  const flush = () => { if (cur.length) { blocks.push({ h: false, l: cur }); cur = []; } };
  for (const l0 of String(body || '').replace(/\r/g, '').split('\n')) {
    const l = l0.replace(/\s+/g, ' ').trim();
    if (!l) { flush(); continue; }
    if (isHead(l) && l.length > 3 && !/^\d/.test(l)) { flush(); blocks.push({ h: true, l: [l] }); continue; }
    if (/^\d{1,3}\s*\.\s/.test(l)) flush();
    cur.push(l);
  }
  flush();
  const join = (arr) => arr.reduce((a, l) => {
    if (!a) return l;
    const m = a.match(/([A-Za-z]{3,})-$/), nx = l.match(/^([a-z]+)/);
    if (m && nx && !SW.test(nx[1])) return a.slice(0, -1) + l;
    return a + ' ' + l;
  }, '');
  return blocks.map((b) => {
    const t = join(b.l);
    if (b.h) return '<p style="text-align:center;font-weight:700;margin:1.1em 0 .6em;letter-spacing:.02em">' + esc(t) + '</p>';
    const hit = hp > 0 && new RegExp('^' + hp + '\\s*\\.\\s').test(t);
    return '<p style="text-align:justify;margin:0 0 .85em">' + (hit ? '<mark id="hpara">' + esc(t) + '</mark>' : esc(t)) + '</p>';
  }).join('');
}
route(/^\/judgment\/(\d+)$/, async ([id], prm) => {
  let r; try { r = await GET('/api/landmarks/' + id); } catch (e) { view(`<div class="card"><p>${esc(e.message)}</p><a class="btn ghost sm" href="#/landmarks">Back</a></div>`); return; }
  const d0 = r.doc || {}, d = Object.assign({}, d0.header || {}, d0); const body = d.text || d.body || ''; const hp = prm && +prm.get('p');
  const html = jFmt(body, hp);
  view(`<div class="card"><a class="btn ghost sm" href="#/landmarks" id="jBack">‹ Back</a><h2 style="text-align:center;margin:.6rem 0">${esc(d.title || 'Judgment')}</h2>${r.review_flag ? '<p style="text-align:center;margin:0 0 .4rem"><span class="pill warn" title="This text is being checked again against the court copy.">Under review</span></p>' : ''}<div class="row" style="gap:.5rem;margin:.4rem 0"><a class="btn ghost sm" href="/api/research/caselaw/doc/kn${esc(d.court || 'SC')}/${id}/pdf">Download PDF</a></div>
    <p class="mute" style="text-align:center">${esc([d.court || (d.header && d.header.court_name), d.case_no || (d.header && d.header.case_no), d.decision_date || (d.header && d.header.decision_date), d.bench || (d.header && d.header.judges)].filter(Boolean).join(' · '))}</p>
    ${d.status === 'overruled' ? '<p style="color:#9b1c1c"><b>Overruled</b>' + (d.status_ref ? ': ' + esc(typeof d.status_ref === 'string' ? d.status_ref : JSON.stringify(d.status_ref)) : '') + '</p>' : ''}
    <div style="max-width:860px;margin:1rem auto 0;padding:0 .5rem;font-family:'Bookman Old Style',Georgia,'Times New Roman',serif;font-size:16px;line-height:1.75">${html}</div></div>`);
  $('#jBack').onclick = (e) => { if (history.length > 1) { e.preventDefault(); history.back(); } };
  const m = $('#hpara'); if (m) m.scrollIntoView({ block: 'center' });
});

/* ===== Foreign & Pre-1950 Decisions (owner 11.12.2026): UK, US, international courts, Privy Council, Federal Court and pre-1950 High Courts, grouped by court ===== */
route(/^\/foreign$/, async () => {
  view('<div class="card"><h2>Foreign &amp; Pre-1950 Decisions</h2><p class="mute">Leading decisions of foreign and international courts and of the courts in India before 1950, often cited in Indian law. Grouped by court. These are not part of the Vakpati landmark list.</p><form id="fgF" class="row" style="gap:.5rem" autocomplete="off"><input name="q" placeholder="Search by case name, subject or citation" style="flex:1" aria-label="Search foreign and pre-1950 decisions"><button class="btn sm">Search</button></form></div><section id="fgList"></section>');
  const load = async (q) => {
    const box = $('#fgList'); box.innerHTML = '<p class="mute">Loading…</p>';
    let r; try { r = await GET('/api/landmarks/foreign' + (q ? '?q=' + encodeURIComponent(q) : '')); } catch (e) { box.innerHTML = '<div class="card"><p>' + esc(e.message) + '</p></div>'; return; }
    box.innerHTML = r.total ? r.groups.map((g) => '<h3 style="margin:1rem 0 .2rem">' + esc(g.court) + ' <span class="mute" style="font-size:12px">(' + g.items.length + ')</span></h3>' + g.items.map((x) => '<div class="card" style="margin:.4rem 0;padding:.6rem 1rem"><b>' + esc(x.title) + '</b><div class="mute" style="font-size:12px">' + esc([x.year, cshow(x.citation), x.subject].filter(Boolean).join(' · ')) + '</div></div>').join('')).join('') : '<p class="mute">Nothing matches.</p>';
  };
  $('#fgF').onsubmit = (e) => { e.preventDefault(); load(e.target.q.value.trim()); };
  load('');
});

/* ===== Judgments section: top tabs (Judgments, Landmark, Overruled check, Statutes finder) ===== */
const JT = [['#/judgments', 'Judgments', /^#[/]judgment/], ['#/landmarks', 'Landmark Judgments', /^#[/]landmark/], ['#/foreign', 'Foreign & Pre-1950 Decisions', /^#[/]foreign/], ['#/overruled', 'Overruled cases', /^#[/]overruled/], ['#/actfind', 'Acts and sections', /^#[/]actfind/]];
function jtStrip() {
  const h = location.hash || '';
  if (!JT.some((x) => x[2].test(h))) return;
  if (typeof TABS7 !== 'undefined' && TABS7.on && TABS7.on()) { const old = document.getElementById('jtabs'); if (old) old.remove(); return; }   // 79zb: the tab strip already shows Landmarks, Foreign and Overruled; this third row repeated them
  const v = document.getElementById('view');
  if (!v || document.getElementById('jtabs')) return;
  const d = document.createElement('div'); d.id = 'jtabs';
  d.style.cssText = 'display:flex;gap:.4rem;flex-wrap:wrap;margin:0 0 .8rem;border-bottom:1px solid #ddd';
  d.innerHTML = JT.map((x) => '<a href="' + x[0] + '" style="padding:.55rem .9rem;text-decoration:none;font-weight:600;color:' + (x[2].test(h) ? '#1b2a5c' : '#667') + ';border-bottom:3px solid ' + (x[2].test(h) ? '#c9a227' : 'transparent') + '">' + x[1] + '</a>').join('');
  v.insertBefore(d, v.firstChild);
}
new MutationObserver(jtStrip).observe(document.documentElement, { childList: true, subtree: true });
window.addEventListener('hashchange', () => setTimeout(jtStrip, 50));

route(/^[/]overruled$/, async () => {
  view('<div class="card"><h2>Overruled cases</h2><p class="mute">Type a case name or citation. The check says whether it has been overruled, doubted, distinguished or affirmed by a later bench. Always verify on the official report before relying on it.</p><form id="ovf" class="row" style="gap:.5rem;flex-wrap:wrap"><input name="c" placeholder="Case name or citation, e.g. 2024 INSC 12" style="flex:1;min-width:16rem"><button class="btn" type="submit">Check</button></form><div id="ovr" style="margin-top:1rem"></div></div>');
  $('#ovf').onsubmit = async (e) => {
    e.preventDefault(); const c = e.target.c.value.trim(); const out = $('#ovr');
    if (c.length < 5) { out.innerHTML = '<span class="mute">Enter at least 5 characters.</span>'; return; }
    out.innerHTML = '<span class="mute">Checking...</span>';
    try { const r = await POST('/api/research/overruled', { case: c }); out.innerHTML = '<div style="white-space:pre-wrap;border-left:3px solid #c9a227;padding:.5rem .8rem;background:#fffdf6">' + esc(r.answer) + '</div>'; } catch (x) { out.innerHTML = '<span style="color:#b00020">' + esc(x.message) + '</span>'; }
  };
});

route(/^[/]actfind$/, async () => {
  view('<div class="card"><h2>Find the relevant Act or section</h2><p class="mute">Describe the point or situation, or type an Act name or section. Press Find.</p><form id="aff" class="row" style="gap:.5rem;flex-wrap:wrap"><input name="q" placeholder="e.g. cheating by a company director, or Section 138 NI Act" style="flex:1;min-width:16rem"><button class="btn" type="submit">Find</button></form><div id="afr" style="margin-top:1rem"></div></div>');
  let cat = null;
  const flat = (o, out) => { if (Array.isArray(o)) o.forEach((x) => typeof x === 'string' ? out.push(x) : flat(x, out)); else if (o && typeof o === 'object') Object.keys(o).forEach((k) => flat(o[k], out)); return out; };
  $('#aff').onsubmit = async (e) => {
    e.preventDefault(); const q = e.target.q.value.trim(); const out = $('#afr');
    if (q.length < 3) { out.innerHTML = '<span class="mute">Enter at least 3 characters.</span>'; return; }
    out.innerHTML = '<span class="mute">Searching...</span>';
    const toks = q.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
    let html = '';
    try { if (!cat) cat = flat(await GET('/api/statutes/catalog'), []); } catch (x) { cat = []; }
    const hitsA = cat.filter((s) => toks.length && toks.every((w) => s.toLowerCase().indexOf(w) >= 0)).slice(0, 15);
    if (hitsA.length) html += '<h4>Acts and rules in the library</h4><ul class="list">' + hitsA.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ul>';
    try {
      const r = await GET('/api/research/search?mode=act&q=' + encodeURIComponent(q));
      if (r.judgments && r.judgments.length) html += '<h4>Judgments on this Act or section</h4><ul class="list">' + r.judgments.slice(0, 15).map((j) => '<li><a href="#/judgment/' + j.id + '"><b>' + esc(j.title || j.case_no) + '</b></a> <span class="mute">' + esc([j.court, j.decided_on, cshow(j.citation)].filter(Boolean).join(' · ')) + '</span></li>').join('') + '</ul>';
    } catch (x) { /* ignore */ }
    out.innerHTML = html + '<div id="afai"><span class="mute">Asking the Research Desk for the relevant provisions...</span></div>';
    if (q.length >= 8) {
      try { const a = await POST('/api/research/ask', { q: 'Which Act and which sections of Indian law apply to this? Give the Act, section numbers and a one-line reason for each. Point: ' + q }); $('#afai').innerHTML = '<h4>Relevant provisions (AI - verify before use)</h4><div style="white-space:pre-wrap;border-left:3px solid #c9a227;padding:.5rem .8rem;background:#fffdf6">' + esc(a.answer) + '</div>'; } catch (x) { $('#afai').innerHTML = '<span class="mute">' + esc(x.message) + '</span>'; }
    } else $('#afai').innerHTML = '';
  };
});
