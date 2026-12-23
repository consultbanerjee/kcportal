'use strict';
/* ===== Super Admin: Document ledger (79e) - how far every judgment, Act and petition has got, who is reporting, and what needs the owner ===== */
const ldNum = (n) => (n === null || n === undefined || n === '' ? '—' : Number(n).toLocaleString('en-IN'));
const ldAt = (t) => { const ms = Date.parse(String(t || '').includes('T') ? t : String(t || '').replace(' ', 'T') + 'Z'); return ms ? new Date(ms).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + ' IST' : '—'; };
const ldChip = (t, c) => `<span class="chip ${c || ''}" style="display:inline-block;padding:.1rem .5rem;border-radius:10px;font-size:12px;background:${c === 'bad' ? '#fde4e1' : c === 'warn' ? '#fff3d6' : c === 'ok' ? '#e1f4e6' : '#eceff5'}">${esc(t)}</span>`;
const LD_STAGES = ['FETCHED', 'TEXT', 'VERIFIED', 'CLEAN', 'NUMBERED', 'HEADNOTE', 'INDEXED', 'LIVE', 'QUARANTINE'];

route(/^\/ledger$/, async () => {
  view('<h1 style="margin:.1rem 0 .5rem">Document ledger</h1><p class="mute">Loading…</p>');
  const ok = (p) => p.then((v) => ({ v }), (e) => ({ e: e && e.message ? e.message : 'not reachable' }));
  const [S, H, N, Q] = await Promise.all([ok(GET('/api/ledger/summary')), ok(GET('/api/ledger/health')), ok(GET('/api/ledger/needs')), ok(GET('/api/ledger/quarantine'))]);
  if (S.e || H.e || N.e) { view(`<h1 style="margin:.1rem 0 .5rem">Document ledger</h1><p>${ldChip('not reachable', 'bad')} ${esc(S.e || H.e || N.e)}</p>`); return; }
  const sm = S.v, h = H.v, needs = (N.v.needs || []);
  const open = needs.filter((x) => !x.resolved_at);
  const chips = [
    ldChip(sm.total ? ldNum(sm.total) + ' documents' : 'no documents yet', sm.total ? 'ok' : 'warn'),
    h.none_reporting ? ldChip('no program has reported yet', 'warn') : h.any_stale ? ldChip('a program has gone quiet', 'bad') : ldChip('programs reporting', 'ok'),
    sm.quarantine ? ldChip(ldNum(sm.quarantine) + ' in quarantine', 'bad') : ldChip('nothing in quarantine', 'ok'),
    (sm.needs_open || open.length) ? ldChip((sm.needs_open || open.length) + ' need you', 'warn') : ldChip('nothing needs you', 'ok'),
  ].join(' ');
  const needRows = open.length ? open.map((x) => `<tr><td>${ldChip(x.kind, 'warn')}</td><td><b>${esc(x.ref)}</b><div class="mute" style="font-size:12px">${esc(x.detail || '')}</div></td><td class="mute">${esc(ldAt(x.created_at))}</td><td><button class="btn sm" data-ld-resolve="${x.id}">Done</button></td></tr>`).join('')
    : '<tr><td colspan="4" class="mute">Nothing is waiting for you.</td></tr>';
  const done = needs.filter((x) => x.resolved_at).slice(0, 5);
  const workers = (h.workers || []).length ? h.workers.map((w) => `<tr><td><b>${esc(w.worker)}</b></td><td>${w.stale ? ldChip('quiet for ' + w.minutes_ago + ' min', 'bad') : ldChip('alive, ' + (w.minutes_ago < 1 ? 'just now' : w.minutes_ago + ' min ago'), 'ok')}</td><td class="mute" style="font-size:12px">${esc(Object.entries(w.info || {}).map(([k, v]) => k.replace(/_/g, ' ') + ' ' + v).join(' · '))}</td><td>${w.stale ? `<button class="btn sm" data-ld-forget="${esc(w.worker)}">Forget</button>` : ''}</td></tr>`).join('')
    : '<tr><td colspan="4" class="mute">No program has reported yet. When the Mac runner starts, its heartbeat appears here.</td></tr>';
  const qRows = ((Q.v && Q.v.docs) || []).map((d) => `<tr><td><b>${esc(d.doc_id)}</b></td><td>${esc(d.court)}</td><td>${esc(d.prev_stage || 'FETCHED')}</td><td class="mute">${esc(d.note || '')}</td><td><button class="btn sm" data-ld-release="${esc(d.doc_id)}" data-ld-stage="${esc(d.prev_stage || 'FETCHED')}">Release to ${esc(d.prev_stage || 'FETCHED')}</button></td></tr>`).join('');
  const stageCols = LD_STAGES.map((s) => `<th>${s[0] + s.slice(1).toLowerCase()}</th>`).join('');
  const courtRows = (sm.courts || []).length ? sm.courts.map((c) => `<tr><td><b>${esc(c.court)}</b></td><td>${ldNum(c.total)}</td>${LD_STAGES.map((s) => `<td class="mute">${c.stages[s] ? ldNum(c.stages[s]) : '·'}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${LD_STAGES.length + 2}" class="mute">The ledger is empty. Documents appear as the Mac programs report them.</td></tr>`;
  const tiers = ['A', 'B', 'C', 'D', 'X'].map((t) => `${t}: <b>${ldNum(sm.tiers[t] || 0)}</b>`).join(' &nbsp; ');
  view(`<h1 style="margin:.1rem 0 .3rem">Document ledger</h1>
    <p class="mute" style="margin:0 0 .6rem">One row per judgment, Act or petition: how far it has got and how sure we are of its text. Counts only; no text and no source names are kept here.</p>
    <div style="margin:.3rem 0 .8rem">${chips}</div>
    <div class="card"><h3 style="margin-top:0">Needs you</h3><div class="tw"><table><tr><th>Kind</th><th>What</th><th>Since</th><th></th></tr>${needRows}</table></div>
      ${done.length ? `<p class="mute" style="font-size:12px;margin:.4rem 0 0">Recently done: ${done.map((x) => esc(x.ref)).join(', ')}</p>` : ''}</div>
    ${qRows ? `<div class="card"><h3 style="margin-top:0">In quarantine</h3><div class="tw"><table><tr><th>Document</th><th>Court</th><th>Was at</th><th>Note</th><th></th></tr>${qRows}</table></div></div>` : ''}
    <div class="card"><h3 style="margin-top:0">Programs</h3><div class="tw"><table><tr><th>Program</th><th>State</th><th>Last report</th><th></th></tr>${workers}</table></div>
      <p class="mute" style="font-size:12px;margin:.3rem 0 0">A program is marked quiet after ${esc(h.stale_after_minutes)} minutes without a report.</p></div>
    <div class="card"><h3 style="margin-top:0">Documents by court and stage</h3><div class="tw"><table><tr><th>Court</th><th>Total</th>${stageCols}</tr>${courtRows}</table></div>
      <p class="mute" style="font-size:12px;margin:.4rem 0 0">Text confidence: ${tiers} <span class="mute">(A exact, B full text unverified, C details only, D order only, X duplicate)</span></p></div>`);
  document.querySelectorAll('[data-ld-release]').forEach((b) => { b.onclick = async () => { b.disabled = true; try { await POST('/api/ledger/release', { doc_id: b.dataset.ldRelease, stage: b.dataset.ldStage }); toast('Released'); go(); } catch (e) { b.disabled = false; toast(e.message || 'Could not release'); } }; });
  document.querySelectorAll('[data-ld-forget]').forEach((b) => { b.onclick = async () => { b.disabled = true; try { await POST('/api/ledger/worker/forget', { worker: b.dataset.ldForget }); toast('Forgotten'); go(); } catch (e) { b.disabled = false; toast(e.message || 'Could not forget'); } }; });
  document.querySelectorAll('[data-ld-resolve]').forEach((b) => { b.onclick = async () => { b.disabled = true; try { await POST('/api/ledger/needs/' + b.dataset.ldResolve + '/resolve'); toast('Marked done'); go(); } catch (e) { b.disabled = false; toast(e.message || 'Could not save', true); } }; });
});
