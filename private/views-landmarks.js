'use strict';
/* ===== Landmark Judgements: subject index, search within landmarks, open in the judgment viewer ===== */
const LM = { q: '', subject: '', year: '' };
const lmItem = (x) => `<div class="card lm-it" data-id="${x.id}" style="margin:.4rem 0;padding:.7rem 1rem">
  <div style="display:flex;gap:.6rem;align-items:baseline;flex-wrap:wrap"><b>${esc(x.title)}</b>${x.overruled ? '<span class="pill" style="background:#fde8e8;color:#9b1c1c" title="' + esc(x.status_ref || 'Later overruled') + '">Overruled</span>' : ''}</div>
  <div class="mute" style="font-size:12px">${esc(x.court)}${x.year ? ' · ' + esc(x.year) : ''}${x.citation ? ' · ' + esc(x.citation) : ''}${x.bench_size ? ' · ' + esc(x.bench_size) + '-judge bench' : ''}${x.bench ? ' · ' + esc(x.bench) : ''}</div>
  ${x.point ? '<div style="margin:.3rem 0;font-size:12px">' + esc(x.point) + '</div>' : ''}
  <button class="btn ghost sm lm-open" data-id="${x.id}">Open judgment</button></div>`;
async function lmLoad() {
  const box = $('#lmList'); if (!box) return; box.innerHTML = '<p class="mute">Loading…</p>';
  const qs = new URLSearchParams(); if (LM.q) qs.set('q', LM.q); if (LM.subject) qs.set('subject', LM.subject); if (LM.year) qs.set('year', LM.year);
  let r; try { r = await GET('/api/landmarks?' + qs.toString()); } catch (e) { box.innerHTML = `<div class="card"><p>${esc(e.message)}</p></div>`; return; }
  $('#lmSide').innerHTML = `<a href="#" class="lm-sub ${LM.subject ? '' : 'on'}" data-s="">All subjects</a>` + (r.subjects || []).map((s) => `<a href="#" class="lm-sub ${LM.subject === s.subject ? 'on' : ''}" data-s="${esc(s.subject)}">${esc(s.subject)} <span class="mute">(${s.count})</span></a>`).join('');
  box.innerHTML = r.total ? (r.groups || []).map((g) => `<h3 style="margin:1rem 0 .2rem">${esc(g.subject)}</h3>` + g.items.map(lmItem).join('')).join('') : '<p class="mute">No landmark judgment matches.</p>';
  $('#lmCount').textContent = r.total + ' landmark judgment' + (r.total === 1 ? '' : 's');
}
route(/^\/landmarks$/, async () => {
  view(`<div class="card"><h2>Landmark Judgements</h2><p class="mute" id="lmCount"></p>
    <form id="lmF" class="row" style="gap:.5rem;flex-wrap:wrap" autocomplete="off"><input name="q" placeholder="Search landmarks: case name, citation, bench, point of law" style="flex:1;min-width:220px" aria-label="Search landmarks" value="${esc(LM.q)}"><input name="year" placeholder="Year" size="5" aria-label="Year" value="${esc(LM.year)}"><button class="btn sm">Search</button></form></div>
    <div style="display:grid;grid-template-columns:minmax(150px,230px) 1fr;gap:1rem"><aside id="lmSide" class="card" style="align-self:start"></aside><section id="lmList"></section></div>`);
  $('#lmF').onsubmit = (e) => { e.preventDefault(); LM.q = e.target.q.value.trim(); LM.year = e.target.year.value.trim(); lmLoad(); };
  $('#lmSide').onclick = (e) => { const a = e.target.closest('.lm-sub'); if (!a) return; e.preventDefault(); LM.subject = a.dataset.s; lmLoad(); };
  $('#lmList').onclick = (e) => { const b = e.target.closest('.lm-open'); if (b) location.hash = '#/judgment/' + b.dataset.id; };
  lmLoad();
});
route(/^\/judgment\/(\d+)$/, async ([id], prm) => {
  let r; try { r = await GET('/api/landmarks/' + id); } catch (e) { view(`<div class="card"><p>${esc(e.message)}</p><a class="btn ghost sm" href="#/landmarks">Back</a></div>`); return; }
  const d0 = r.doc || {}, d = Object.assign({}, d0.header || {}, d0); const body = d.text || d.body || ''; const hp = prm && +prm.get('p');
  // highlight paragraph hp (from the AI tab or search): from the line "hp." up to the line "hp+1."
  let html = esc(body);
  if (hp > 0) { const lines = body.split('\n'), st = lines.findIndex((l) => new RegExp('^\\s*' + hp + '\\s*\\.\\s').test(l)); if (st >= 0) { let en = lines.findIndex((l, i) => i > st && new RegExp('^\\s*' + (hp + 1) + '\\s*\\.\\s').test(l)); if (en < 0) en = Math.min(lines.length, st + 1);
    html = esc(lines.slice(0, st).join('\n')) + (st ? '\n' : '') + '<mark id="hpara">' + esc(lines.slice(st, en).join('\n')) + '</mark>\n' + esc(lines.slice(en).join('\n')); } }
  view(`<div class="card"><a class="btn ghost sm" href="#/landmarks" id="jBack">‹ Back</a><h2>${esc(d.title || 'Judgment')}</h2><div class="row" style="gap:.5rem;margin:.4rem 0"><a class="btn ghost sm" href="/api/research/caselaw/doc/kn${esc(d.court || 'SC')}/${id}/pdf">Download PDF</a></div>
    <p class="mute">${esc([d.court || (d.header && d.header.court_name), d.case_no || (d.header && d.header.case_no), d.decision_date || (d.header && d.header.decision_date), d.bench || (d.header && d.header.judges)].filter(Boolean).join(' · '))}</p>
    ${d.status === 'overruled' ? '<p style="color:#9b1c1c"><b>Overruled</b>' + (d.status_ref ? ': ' + esc(typeof d.status_ref === 'string' ? d.status_ref : JSON.stringify(d.status_ref)) : '') + '</p>' : ''}
    <div style="white-space:pre-wrap;font-size:12px;line-height:1.6;margin-top:.8rem">${html}</div></div>`);
  $('#jBack').onclick = (e) => { if (history.length > 1) { e.preventDefault(); history.back(); } };
  const m = $('#hpara'); if (m) m.scrollIntoView({ block: 'center' });
});
