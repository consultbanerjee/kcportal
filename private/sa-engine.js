'use strict';
/* ===== Super Admin: Claude reading schedule for the case-law engine ===== */
const ENG_LBL = { landmark: 'Landmark judgments', sc: 'Supreme Court', calhc: 'High Court (first priority court)', other: 'Others' };
const ENG_ST = { pending: 'Waiting', exported: 'Sent to Claude', done: 'Read', error: 'Failed' };
route(/^\/engine$/, async (_, q) => {
  location.replace('#/vk'); return; /* old engine retired 10.12.2026; Claude reading is now the headnote worker on Vakpati Data */
  const tab = q.get('tab') || 'plan';
  const tabs = [['plan', 'Schedule'], ['queue', 'Queue'], ['results', 'Results']];
  const head = `<h1>Claude reading schedule</h1><p class="mute">Claude reads judgments in the case-law engine and writes verified notes (headnote, issues, held). Landmarks are read first, then the Supreme Court, then the High Courts.</p>
    <div class="row" style="margin:.6rem 0">${tabs.map((t) => `<a class="btn ${t[0] === tab ? 'gold' : 'ghost'} sm" href="#/engine?tab=${t[0]}">${t[1]}</a>`).join(' ')}</div>`;
  view(head + '<p class="mute">Loading…</p>');
  const fail = (ex) => view(head + `<div class="card"><p class="err">${esc(ex.message)}</p></div>`);
  try {
    if (tab === 'queue') return engQueue(head, q);
    if (tab === 'results') return engResults(head, q);
    const s = await GET('/api/platform/engine/claude'), st = s.settings || {}, c = s.counts || {}, bk = c.bucket || {};
    let pri = (st.priority || ['landmark', 'sc', 'calhc']).slice();
    const prog = ['landmark', 'sc', 'calhc'].map((b) => { const x = bk[b] || {}, d = x.done || 0, t = (x.pending || 0) + (x.exported || 0) + d + (x.error || 0); return `<tr><td>${ENG_LBL[b]}</td><td>${d} of ${t}</td><td><div style="background:#e6e9ef;border-radius:6px;height:8px;width:160px"><div style="background:var(--gold,#c9a24b);height:8px;border-radius:6px;width:${t ? Math.round(100 * d / t) : 0}%"></div></div></td></tr>`; }).join('');
    const drawPri = () => pri.map((b, i) => `<li class="row" style="gap:.5rem"><b>${i + 1}.</b> ${esc(ENG_LBL[b])} <button type="button" class="btn ghost sm" data-m="${i}:-1" ${i === 0 ? 'disabled' : ''}>Up</button><button type="button" class="btn ghost sm" data-m="${i}:1" ${i === pri.length - 1 ? 'disabled' : ''}>Down</button></li>`).join('');
    view(head + `<div class="card"><div class="row" style="justify-content:space-between"><div>${engDot('ce:claude', !!s.running, s.running ? 'Running' : 'Paused', 'schedule switched on')} <span class="mute">· ${c.pending || 0} waiting · ${c.exported || 0} with Claude · ${c.done || 0} read · ${c.error || 0} failed</span><div class="mute">Read today: ${s.today_done || 0}${s.last_slot_at ? ' · last slot ' + esc(s.last_slot_at) : ''}</div></div>
        <div><button class="btn ${s.running ? 'ghost' : 'gold'}" id="ec">${s.running ? 'Pause' : 'Start'}</button></div></div></div>
      <div class="card"><h2>Progress</h2><table class="tbl"><tbody>${prog}</tbody></table></div>
      <form class="card" id="ef"><h2>Settings</h2>
        <label class="row" style="gap:.5rem"><input type="checkbox" name="enabled" ${st.enabled ? 'checked' : ''}> Claude reading is switched on</label>
        <div class="grid2"><div><label>Slots per day</label><input type="number" name="slots_per_day" min="1" max="24" value="${esc(st.slots_per_day ?? 1)}"></div>
          <div><label>Judgments per slot</label><input type="number" name="max_docs_per_slot" min="1" max="500" value="${esc(st.max_docs_per_slot ?? 40)}"></div></div>
        <label>Daily cap (judgments per day, all slots)</label><input type="number" name="daily_cap" min="1" max="5000" value="${esc(st.daily_cap ?? 300)}">
        <label>Order of reading</label><ul class="list" id="ep">${drawPri()}</ul>
        <p class="err" hidden></p><div style="margin-top:1rem"><button class="btn gold">Save settings</button> <span class="mute" id="eo"></span></div></form>
      <form class="card" id="er"><h2>Read one judgment now</h2><p class="mute">Puts the judgment at the front of the queue. Use the judgment number shown in the engine.</p>
        <div class="row"><input name="doc_id" type="number" min="1" placeholder="Judgment number" style="max-width:220px"><button class="btn">Read now</button></div><p class="err" hidden></p><span class="mute" id="ero"></span></form>`);
    engPoll('ce', /^#\/engine/, async () => { const z = await GET('/api/platform/engine/claude'); engSet('ce:claude', !!z.running, 'schedule switched on', z.running ? 'Running' : 'Paused'); });
    $('#ep').onclick = (e) => { const b = e.target.closest('[data-m]'); if (!b) return; const [i, d] = b.dataset.m.split(':').map(Number); const j = i + d; if (j < 0 || j >= pri.length) return; [pri[i], pri[j]] = [pri[j], pri[i]]; $('#ep').innerHTML = drawPri(); };
    $('#ec').onclick = async (e) => { e.target.disabled = true; try { await POST('/api/platform/engine/claude/control', { action: s.running ? 'pause' : 'start' }); } catch (ex) { alert(ex.message); } go(); };
    $('#ef').onsubmit = async (e) => {
      e.preventDefault(); const f = e.target, err = $('.err', f); err.hidden = true;
      try { await PUT('/api/platform/engine/claude/settings', { enabled: f.enabled.checked, slots_per_day: +f.slots_per_day.value, max_docs_per_slot: +f.max_docs_per_slot.value, daily_cap: +f.daily_cap.value, priority: pri }); $('#eo').textContent = 'Saved.'; }
      catch (ex) { err.hidden = false; err.textContent = ex.message; }
    };
    $('#er').onsubmit = async (e) => {
      e.preventDefault(); const f = e.target, err = $('.err', f); err.hidden = true;
      try { await POST('/api/platform/engine/claude/read-now', { doc_id: +f.doc_id.value }); $('#ero').textContent = 'Queued at the front.'; f.reset(); }
      catch (ex) { err.hidden = false; err.textContent = ex.message; }
    };
  } catch (ex) { fail(ex); }
});
const engPager = (tab, q, total, lim) => { const o = +(q.get('offset') || 0); const href = (n, extra) => `#/engine?tab=${tab}&offset=${n}${q.get('state') ? '&state=' + q.get('state') : ''}${q.get('bucket') ? '&bucket=' + q.get('bucket') : ''}`; return `<div class="row" style="margin-top:.6rem"><span class="mute">${total ? o + 1 : 0}–${Math.min(total, o + lim)} of ${total}</span>${o > 0 ? `<a class="btn ghost sm" href="${href(Math.max(0, o - lim))}">Previous</a>` : ''}${o + lim < total ? `<a class="btn ghost sm" href="${href(o + lim)}">Next</a>` : ''}</div>`; };
async function engQueue(head, q) {
  const st = q.get('state') || '', bk = q.get('bucket') || '', off = +(q.get('offset') || 0), lim = 50;
  const r = await GET(`/api/platform/engine/claude/queue?limit=${lim}&offset=${off}${st ? '&state=' + st : ''}${bk ? '&bucket=' + bk : ''}`);
  const sel = (name, opts, cur) => `<select data-f="${name}"><option value="">All</option>${opts.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  view(head + `<div class="card"><div class="row">Show ${sel('state', Object.entries(ENG_ST), st)} ${sel('bucket', Object.entries(ENG_LBL), bk)}</div>
    <table class="tbl" style="margin-top:.6rem"><thead><tr><th>No.</th><th>Judgment</th><th>Group</th><th>Status</th><th>Tries</th><th></th></tr></thead><tbody>${(r.rows || []).map((x) => `<tr><td>${x.doc_id}</td><td>${esc(x.title || '')}<div class="mute">${esc(x.court || '')} ${esc(x.year || '')}</div></td><td>${esc(ENG_LBL[x.bucket] || x.bucket || '')}</td><td>${esc(ENG_ST[x.state] || x.state)}${x.error ? `<div class="err">${esc(x.error)}</div>` : ''}</td><td>${x.attempts || 0}</td><td>${x.state === 'done' ? `<a href="#/engine?tab=results&doc=${x.doc_id}">View</a>` : `<button class="btn ghost sm" data-r="${x.doc_id}">Read now</button>`}</td></tr>`).join('') || '<tr><td colspan="6" class="mute">Nothing in the queue.</td></tr>'}</tbody></table>${engPager('queue', q, r.total || 0, lim)}</div>`);
  $$('[data-f]').forEach((s) => (s.onchange = () => { const p = new URLSearchParams({ tab: 'queue' }); $$('[data-f]').forEach((z) => z.value && p.set(z.dataset.f, z.value)); location.hash = '#/engine?' + p; }));
  $$('[data-r]').forEach((b) => (b.onclick = async () => { b.disabled = true; try { await POST('/api/platform/engine/claude/read-now', { doc_id: +b.dataset.r }); b.textContent = 'Queued'; } catch (ex) { alert(ex.message); b.disabled = false; } }));
}
async function engResults(head, q) {
  const doc = q.get('doc'), off = +(q.get('offset') || 0), lim = 50;
  if (doc) {
    const r = await GET('/api/platform/engine/claude/results/' + encodeURIComponent(doc)), d = r.doc || {}, c = r.card || {};
    const list = (a) => (a && a.length ? `<ul>${a.map((x) => `<li>${esc(typeof x === 'string' ? x : x.text || JSON.stringify(x))}</li>`).join('')}</ul>` : '<p class="mute">None recorded.</p>');
    return view(head + `<div class="card"><a href="#/engine?tab=results">Back to results</a><h2>${esc(d.title || 'Judgment ' + doc)}</h2><p class="mute">${esc(d.court || '')} ${esc(d.year || '')} ${r.verified ? '· verified against the text' : '· not yet verified'}</p>
      <h3>Headnote</h3>${list(c.headnote)}<h3>Issues</h3>${list(c.issues)}<h3>Held</h3>${list(c.held)}</div>`);
  }
  const r = await GET(`/api/platform/engine/claude/results?limit=${lim}&offset=${off}`);
  view(head + `<div class="card"><table class="tbl"><thead><tr><th>No.</th><th>Judgment</th><th>Read on</th><th>Check</th></tr></thead><tbody>${(r.rows || []).map((x) => `<tr><td>${x.doc_id}</td><td><a href="#/engine?tab=results&doc=${x.doc_id}">${esc(x.title || '')}</a><div class="mute">${esc(x.court || '')} ${esc(x.year || '')}</div></td><td>${esc(x.created_at || '')}</td><td>${x.verified ? 'Verified' : 'Pending'}</td></tr>`).join('') || '<tr><td colspan="4" class="mute">No judgment read yet.</td></tr>'}</tbody></table>${engPager('results', q, r.total || 0, lim)}</div>`);
}
