'use strict';
/* ===== Super Admin: Engines Board (75f) - how every engine and automation is doing, on one page ===== */
let bdTimer = null;
const bdNum = (n) => (n === null || n === undefined || n === '' ? '—' : Number(n).toLocaleString('en-IN'));
const bdAgo = (t) => {
  if (!t) return 'never';
  const ms = typeof t === 'number' ? t : Date.parse(t); if (!ms || isNaN(ms)) return String(t).slice(0, 16);
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 90) return 'just now'; if (s < 5400) return Math.round(s / 60) + ' min ago'; if (s < 129600) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' days ago';
};
const bdAt = (t) => { const ms = typeof t === 'number' ? t : Date.parse(t); return ms ? new Date(ms).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '—'; };
const bdBar = (a, b) => { const pc = b ? Math.min(100, Math.round(100 * a / b)) : 0; return `<span style="display:inline-block;width:70px;height:7px;background:#e6e6e6;border-radius:4px;vertical-align:middle"><span style="display:block;width:${pc}%;height:100%;background:#1b7f4b;border-radius:4px"></span></span> <span class="mute">${pc}%</span>`; };

route(/^\/board$/, async () => {
  clearInterval(bdTimer);
  view('<h1 style="margin:.1rem 0 .5rem">Engines Board</h1><p class="mute">Loading…</p>');
  const ok = (p) => p.then((v) => ({ v }), (e) => ({ e: e && e.message ? e.message : 'not reachable' }));
  const [B, E, S, SA, A, CL, SV, VK, ST] = await Promise.all([
    ok(GET('/api/platform/board')), ok(GET('/api/platform/caselaw/engine')), ok(GET('/api/platform/caselaw/stats')), ok(GET('/api/superadmin/sarthac')), ok(GET('/api/platform/ai')),
    ok(GET('/api/platform/engine/claude')), ok(GET('/api/platform/server')), ok(GET('/api/platform/vk/summary')), ok(GET('/api/superadmin/statute-updates'))]);
  const shaped = (o, f) => (o && f(o) ? o : null);
  const b = B.v || {}, eng = shaped(E.v, (o) => o.run && Array.isArray(o.courts) && o.settings && o.drive), st = S.v, sar = shaped(SA.v, (o) => typeof o === 'object'), ai = shaped(A.v, (o) => Array.isArray(o.providers)), cl = CL.v, sv = SV.v, vk = VK.v || {}, su = ST.v;
  const need = (b.attention || []).slice();
  const addNeed = (where, text, href) => need.push({ where, text, href });
  const stateCls = (c) => (c === 'bad' ? 'bad' : c === 'warn' ? 'warn' : c === 'ok' ? 'ok' : '');

  /* status strip */
  const chips = [];
  const nowSv = sv && sv.now, dk = nowSv && nowSv.disk;
  if (!sv) chips.push(['Portal', 'not reachable', 'bad']); else chips.push(['Portal', dk && dk.pct > 85 ? 'disk ' + dk.pct + '% full' : 'healthy', dk && dk.pct > 85 ? 'warn' : 'ok']);
  if (dk && dk.pct > 85) addNeed('Server', 'Server disk is ' + dk.pct + '% full', '#/firms?tab=server');
  if (!eng) { chips.push(['Judgments', 'engine not reachable', 'bad']); addNeed('Judgment engine', 'The case law engine did not answer' + (E.e ? ': ' + E.e : ''), '#/firms?tab=caselaw'); }
  else { const r = eng.run; chips.push(['Judgments', r.running ? 'collecting ' + (r.current || '') : r.paused ? 'paused' : 'idle', r.paused ? 'warn' : r.running ? 'ok' : '']); if (!eng.drive.connected) addNeed('Judgment engine', 'Google Drive is not linked to the search service', '#/firms?tab=caselaw'); if (r.paused) addNeed('Judgment engine', 'The collectors are paused', '#/firms?tab=caselaw'); }
  const relayOn = sar && sar.relay && sar.relay.seen && (sar.now - sar.relay.seen < 90000);
  chips.push(['SARTHAC', !sar ? 'not reachable' : relayOn ? 'relay online' : 'relay offline', !sar ? 'bad' : relayOn ? 'ok' : 'warn']);
  const actsFeed = b.feeds && b.feeds.acts, ad = actsFeed && actsFeed.data;
  chips.push(['Bare Acts', ad ? (ad.running ? 'compiling' : 'reporting') : 'no report yet', ad ? 'ok' : 'warn']);
  const provDown = ai && (Array.isArray(ai.live) ? ai.live : []).filter((x) => x.down_until || x.over_budget);
  chips.push(['AI', !ai ? 'not reachable' : provDown.length ? provDown.length + ' provider(s) down' : 'working', !ai ? 'bad' : provDown.length ? 'warn' : 'ok']);
  if (provDown && provDown.length) addNeed('AI', 'Provider down or over budget: ' + provDown.map((x) => x.id).join(', '), '#/firms?tab=settings');
  const drv = sv && sv.drive; chips.push(['Drive', !sv ? 'unknown' : drv && !drv.error ? 'linked' : 'problem', !sv ? '' : drv && !drv.error ? 'ok' : 'bad']);
  if (sv && drv && drv.error) addNeed('Drive', 'Cloud drive: ' + drv.error, '#/firms?tab=server');
  if (!relayOn && sar) addNeed('SARTHAC relay', 'The SARTHAC relay is offline' + (sar.relay && sar.relay.seen ? ' (last seen ' + bdAgo(sar.relay.seen) + ')' : ' (never seen)'), '#/sarthac');
  const strip = chips.map(([k, v, c]) => `<span class="pill ${stateCls(c)}" style="font-size:12px"><b>${esc(k)}</b> · ${esc(v)}</span>`).join(' ');

  /* judgments by court */
  const sMap = {}; if (st && Array.isArray(st.courts)) for (const c of st.courts) sMap[String(c.court || '').toLowerCase()] = c;
  const TIER = { off: 'not collecting', meta: 'search data', full: 'full text + PDFs' };
  const courtRows = eng ? eng.courts.map((c) => {
    const s = sMap[String(c.name || '').toLowerCase()] || sMap[String(c.code || '').toLowerCase()] || null, r = eng.run;
    let state, cls;
    if (c.source === 'planned') { state = 'planned'; cls = ''; }
    else if (c.tier === 'off') { state = 'switched off'; cls = ''; }
    else if (r.running && r.current && (r.current === c.name || r.current === c.code)) { state = 'running now'; cls = 'ok'; }
    else if ((r.queued || []).some((x) => x === c.name || x === c.code)) { state = 'queued'; cls = 'warn'; }
    else if (c.last_status && c.last_status !== 'ok') { state = 'needs a look: ' + c.last_status; cls = 'bad'; }
    else { state = 'up to date'; cls = 'ok'; }
    if (cls === 'bad') addNeed('Judgments · ' + c.name, 'Last update reported: ' + c.last_status, '#/firms?tab=caselaw');
    const latest = s && (s.last_date || s.latest || s.max_date || s.newest) || null;
    return `<tr><td><b>${esc(c.name)}</b></td><td class="mute">${esc(TIER[c.tier] || c.tier || '')}</td><td>${bdNum(s ? s.rows : c.docs)}</td><td>${s ? bdNum(s.text) + ' <span class="mute">(' + (s.rows ? Math.round(100 * s.text / s.rows) : 0) + '%)</span>' : '—'}</td><td>${s ? bdNum(s.meta_only) : '—'}</td><td>${bdNum(c.pdfs)}</td><td>${latest ? esc(latest) : '<span class="mute">not reported by the engine</span>'}</td><td>${c.last_sync ? esc(bdAt(c.last_sync)) : '<span class="mute">never</span>'}</td><td>${pill(state, cls)}</td></tr>`;
  }).join('') : '';
  const tot = st && st.total;
  const judg = !eng ? `<p>${pill('engine not reachable', 'bad')} ${esc(E.e || '')}</p>` : `<div class="row" style="gap:1.4rem;flex-wrap:wrap;margin-bottom:.4rem">
      <div><b style="font-size:1.35rem">${bdNum(tot ? tot.rows : eng.courts.reduce((a, c) => a + (c.docs || 0), 0))}</b><br><span class="mute">records held</span></div>
      <div><b style="font-size:1.35rem">${bdNum(tot && tot.text)}</b><br><span class="mute">with full text</span></div>
      <div><b style="font-size:1.35rem">${bdNum(tot && tot.meta_only)}</b><br><span class="mute">search data only</span></div>
      <div><b style="font-size:1.35rem">${bdNum(eng.courts.reduce((a, c) => a + (c.pdfs || 0), 0))}</b><br><span class="mute">PDFs in Drive</span></div>
      <div><b style="font-size:1.35rem">${esc(String(eng.run.free_gb))} GB</b><br><span class="mute">server disk free</span></div></div>
    <div class="mute" style="margin-bottom:.4rem">Collectors: ${eng.run.running ? 'working on ' + esc(eng.run.current || '') : eng.run.paused ? 'paused' : 'idle'} · daily run ${eng.settings.auto ? 'at ' + String(eng.settings.hour).padStart(2, '0') + ':00 IST' : 'OFF'} · last daily run ${esc(eng.run.last_run || 'never')} · queue ${(eng.run.queued || []).length ? esc(eng.run.queued.join(', ')) : 'empty'}</div>
    <div class="tw"><table><tr><th>Court</th><th>Collecting</th><th>Records</th><th>Full text</th><th>Search only</th><th>PDFs</th><th>Latest judgment</th><th>Last update</th><th>State</th></tr>${courtRows}</table></div>`;

  /* SARTHAC */
  let sarthac;
  if (!sar) sarthac = `<p>${pill('not reachable', 'bad')} ${esc(SA.e || '')}</p>`;
  else {
    const s = (b.sarthac && b.sarthac.status) || sar.status || {}, f = b.feeds && b.feeds.sarthac && b.feeds.sarthac.data || {}, jc = (b.sarthac && b.sarthac.jobs) || {}, sf = (b.sarthac && b.sarthac.fetch) || {};
    const idx = s.indexed, dn = s.done, pd = s.pending;
    sarthac = `<table class="dbt"><tbody>
      <tr><td>Petitions fetched and indexed</td><td><b>${bdNum(idx)}</b></td></tr>
      <tr><td>Fetched up to</td><td>${f.last_date ? esc(f.last_date) : '<span class="mute">not reported yet</span>'}</td></tr>
      <tr><td>Text read (PDF to text)</td><td><b>${bdNum(dn)}</b> ${idx ? bdBar(dn, idx) : ''}</td></tr>
      <tr><td>Waiting for text reading</td><td>${bdNum(pd)}</td></tr>
      <tr><td>Quality of the text</td><td>${f.quality ? esc(f.quality) : '<span class="mute">not reported yet</span>'}</td></tr>
      <tr><td>Reader or model</td><td>${f.model ? esc(f.model) : esc(s.phase || '') || '<span class="mute">not reported yet</span>'}</td></tr>
      <tr><td>Relay</td><td>${relayOn ? pill('online', 'ok') : pill('offline', 'warn')} <span class="mute">last seen ${bdAgo(sar.relay && sar.relay.seen)}</span></td></tr>
      <tr><td>Jobs</td><td>${jc.running || 0} running · ${jc.queued || 0} queued · ${jc.done || 0} done${sf.failed ? ' · ' + pill(sf.failed + ' fetches failed', 'bad') : ''}</td></tr></tbody></table>
      <p class="mute" style="font-size:11px;margin:.3rem 0 0">Fetched-up-to date, quality and model appear here when the SARTHAC worker reports them (it can send them to this board by itself).</p>`;
  }

  /* Bare Acts */
  const dact = (vk.desk && vk.desk.act) || (b.desk && b.desk.act) || {}, dsum = Object.values(dact).reduce((a, n) => a + n, 0);
  let acts = `<table class="dbt"><tbody>`;
  if (ad) acts += `<tr><td>Acts in the plan</td><td><b>${bdNum(ad.total)}</b></td></tr>
    <tr><td>Published (fully up to date)</td><td><b>${bdNum(ad.done)}</b> ${ad.total ? bdBar(ad.done, ad.total) : ''}</td></tr>
    <tr><td>Compiling now</td><td>${bdNum(ad.running)}${ad.current ? ' <span class="mute">' + esc(ad.current) + '</span>' : ''}</td></tr>
    <tr><td>Waiting</td><td>${bdNum(ad.pending)}</td></tr>
    <tr><td>Needs a look</td><td>${ad.blocked ? pill(ad.blocked + ' blocked', 'bad') : pill('none', 'ok')}</td></tr>
    <tr><td>Last report from the factory</td><td>${esc(bdAgo(b.feeds.acts.at))}</td></tr>`;
  else acts += `<tr><td colspan="2">${pill('the Acts factory has not reported to this board yet', 'warn')}<div class="mute" style="font-size:11px;margin-top:.2rem">Its daily report can send total, done, running and pending here. Until then only the fetch desk is shown.</div></td></tr>`;
  let bst = null; try { bst = await GET('/api/bare/state'); } catch (e) { bst = null; }
  if (bst) acts += `<tr><td>Bare Act page for lawyers</td><td>${bst.live ? pill('open', 'ok') : pill('Coming soon', 'warn')} <select id="bdbm" style="font-size:11px"><option value="auto"${bst.mode === 'auto' ? ' selected' : ''}>auto (opens at first Act)</option><option value="on"${bst.mode === 'on' ? ' selected' : ''}>open now</option><option value="off"${bst.mode === 'off' ? ' selected' : ''}>closed</option></select> <span class="mute">${bst.ready_acts} ready of ${bst.planned_acts} listed</span></td></tr>`;
  acts += `<tr><td>Fetch desk, Acts</td><td>${dsum ? Object.entries(dact).map(([k, n]) => esc(k) + ' ' + n).join(' · ') : '<span class="mute">empty</span>'}</td></tr>
    <tr><td>Statute watcher (new amendments)</td><td>${su ? (su.enabled ? pill('on', 'ok') : pill('off', 'warn')) + ' <span class="mute">last check ' + esc(su.last_check ? bdAgo(su.last_check) : 'never') + '</span>' : '<span class="mute">not reachable</span>'}</td></tr></tbody></table>`;

  /* AI engines */
  const prov = ai ? ai.providers.map((p) => { const lv = (Array.isArray(ai.live) ? ai.live : []).find((x) => x.id === p.id) || {}; const down = lv.down_until || lv.over_budget;
    return `<tr><td>${esc(p.label || p.id)}${p.paid ? ' <span class="mute">(paid)</span>' : ''}</td><td>${p.enabled ? (p.ready ? (down ? pill(lv.over_budget ? 'over budget' : 'failing', 'bad') : pill('working', 'ok')) : pill('not set up', 'warn')) : '<span class="mute">switched off</span>'}</td><td>${bdNum(p.usage && p.usage.calls)} calls this month</td></tr>`; }).join('') : '';
  const claudeRow = cl ? `<tr><td>Claude reading engine</td><td>${cl.settings && cl.settings.enabled ? (cl.running ? pill('reading now', 'ok') : pill('on, idle')) : pill('switched off', 'warn')}</td><td>${bdNum(cl.today_done)} today${cl.settings && cl.settings.daily_cap ? ' of ' + bdNum(cl.settings.daily_cap) : ''} · pending ${bdNum(cl.counts && cl.counts.pending)} · done ${bdNum(cl.counts && cl.counts.done)} · errors ${bdNum(cl.counts && cl.counts.error)}</td></tr>` : `<tr><td>Claude reading engine</td><td>${pill('not reachable', 'bad')}</td><td></td></tr>`;
  const hn = b.headnotes || {}, hnTot = Object.values(hn).reduce((a, n) => a + n, 0);
  const aiTable = `<div class="tw"><table class="dbt"><tbody>${claudeRow}${prov || `<tr><td colspan="3">${pill('AI settings not reachable', 'bad')}</td></tr>`}
    <tr><td>Headnote queue</td><td>${hnTot ? '' : '<span class="mute">empty</span>'}</td><td>${Object.entries(hn).map(([k, n]) => esc(k) + ' ' + n).join(' · ')}</td></tr></tbody></table></div>`;

  /* automations */
  const T = b.times || {};
  const autos = [
    ['Judgment collectors', eng ? (eng.settings.auto ? 'daily ' + String(eng.settings.hour).padStart(2, '0') + ':00' : 'OFF') : '—', eng ? eng.run.last_run || 'never' : '—', eng && eng.settings.auto ? 'ok' : 'warn'],
    ['Law map nightly check', 'nightly 02:40', '—', 'ok'],
    ['Court VC links', 'Sunday 04:00', T.vc_last_ok ? bdAgo(T.vc_last_ok) : 'never', T.vc_last_ok ? 'ok' : 'warn'],
    ['Source link check', 'monthly', T.links_checked ? bdAgo(T.links_checked) : (vk.checked_at ? bdAgo(vk.checked_at) : 'never'), 'ok'],
    ['Statute watcher', su ? 'every ' + (su.interval_days || '?') + ' days' : '—', su && su.last_check ? bdAgo(su.last_check) : 'never', su && su.enabled ? 'ok' : 'warn'],
    ['Renewals sync', 'every 6 hours', sv && sv.renewals_sync && sv.renewals_sync.at ? bdAgo(sv.renewals_sync.at) : 'never', sv && sv.renewals_sync && sv.renewals_sync.error ? 'bad' : 'ok'],
    ['Server health record', 'every 10 minutes', sv && sv.history && sv.history.length ? bdAgo(sv.history[sv.history.length - 1].t) : '—', 'ok'],
    ['SARTHAC relay', 'continuous', sar && sar.relay && sar.relay.seen ? bdAgo(sar.relay.seen) : 'never', relayOn ? 'ok' : 'warn']
  ];
  const autoTable = `<div class="tw"><table class="dbt"><tr><th>Automation</th><th>Runs</th><th>Last ran</th><th></th></tr>${autos.map((a) => `<tr><td>${esc(a[0])}</td><td class="mute">${esc(a[1])}</td><td>${esc(a[2])}</td><td>${pill(a[3] === 'ok' ? 'ok' : a[3] === 'bad' ? 'problem' : 'check', a[3])}</td></tr>`).join('')}</tbody></table></div>`;

  /* needs you */
  const needHtml = need.length ? `<ul style="margin:.2rem 0 0;padding-left:1.1rem">${need.map((n) => `<li><b>${esc(n.where)}</b>: ${esc(n.text)}${n.href ? ` · <a href="${esc(n.href)}">Open</a>` : ''}</li>`).join('')}</ul>` : `<p style="margin:.2rem 0 0">${pill('Nothing needs you right now', 'ok')} <span class="mute">Everything is running by itself.</span></p>`;

  view(`<style>.bdg{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.6rem}.bdx{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:.6rem .75rem;min-width:0;font-size:12px}.bdx h3{margin:0 0 .35rem;font:700 13px Georgia,serif}.bdx table th{font-size:11px;text-align:left;color:var(--mute,#666)}@media(max-width:1000px){.bdg{grid-template-columns:1fr}}</style>
    <div class="row sp" style="margin-bottom:.4rem"><h1 style="margin:0;font-size:20px">Engines Board</h1><span class="mute" style="font-size:11px">As on ${bdAt(Date.now())} · refreshes every minute <button class="btn sm ghost" id="bdr">Refresh</button></span></div>
    <div style="margin-bottom:.5rem;display:flex;gap:.35rem;flex-wrap:wrap">${strip}</div>
    <section class="bdx" style="margin-bottom:.6rem"><h3>Needs you</h3>${needHtml}</section>
    <section class="bdx" style="margin-bottom:.6rem"><div class="row sp"><h3>Judgments by court</h3><a href="#/firms?tab=caselaw" class="dbl">Open engine</a></div>${judg}</section>
    <div class="bdg">
      <section class="bdx"><div class="row sp"><h3>SARTHAC petitions</h3><a href="#/sarthac" class="dbl">Open</a></div>${sarthac}</section>
      <section class="bdx"><div class="row sp"><h3>Bare Acts</h3><a href="#/vk" class="dbl">Open</a></div>${acts}</section>
      <section class="bdx"><div class="row sp"><h3>AI engines</h3><a href="#/engine" class="dbl">Claude reading</a></div>${aiTable}</section>
      <section class="bdx"><h3>Automations</h3>${autoTable}</section>
    </div>
    <section class="bdx" style="margin-top:.6rem"><div class="row sp"><h3>Plan and notes</h3><span class="mute" style="font-size:11px">How we go on. You can edit this.</span></div>
      <textarea id="bdp" rows="6" style="width:100%;font:inherit">${esc(b.plan || '')}</textarea><div style="margin-top:.3rem"><button class="btn sm" id="bdps">Save plan</button></div></section>`);
  const saved = b.plan || '', dirty = () => $('#bdp') && $('#bdp').value !== saved;
  $('#bdr').onclick = () => { if (dirty() && !confirm('You have unsaved changes in the plan. Refresh anyway?')) return; go(); };
  if ($('#bdbm')) $('#bdbm').onchange = async () => { try { await PUT('/api/bare/mode', { mode: $('#bdbm').value }); toast('Saved'); go(); } catch (e) { toast(e.message, true); } };
  $('#bdps').onclick = async () => { try { await PUT('/api/platform/board/plan', { text: $('#bdp').value }); toast('Saved'); } catch (e) { toast(e.message, true); } };
  bdTimer = setInterval(() => { if (location.hash !== '#/board' || !$('#bdp')) { clearInterval(bdTimer); return; } if (dirty() || (document.activeElement && document.activeElement.id === 'bdp')) return; go(); }, 60000);
});
