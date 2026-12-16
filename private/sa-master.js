'use strict';
/* ===== Super Admin: Master Board (owner 16.12.2026, release 76g) =====
   One dense page that shows every work: alerts, downloads, automation, queue, engines, scheduled tasks and live claims.
   Green spinning ball = running, red still ball = idle or down (the same ball as the Engines Board). Collisions and duplicates show in red at the top.
   Live parts come from the existing endpoints; the rest is the snapshot the master chat pushes (the Google Sheet Vakpati_Claims_Register stays the truth).
   Every value goes through esc(): nothing from a snapshot is put in as HTML. Existing pages are untouched. */
let mbTimer = null;
const mbIso = (v) => (/^\d{4}-\d{2}-\d{2}T/.test(String(v || '')) ? Date.parse(v) : NaN);
const mbHm = (v) => { const t = mbIso(v); return Number.isFinite(t) ? new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }) : (v ? String(v).slice(0, 16) : ''); };
const mbRun = (s) => /^(running|live|working|yes|on|ok)$/i.test(String(s || ''));
const mbRow = (key, st, name, detail, val, sub) => '<div style="display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:8px;padding:5px 0;border-top:1px solid #eee;align-items:start">'
  + '<div style="padding-top:2px">' + engDot('mb:' + key, mbRun(st)) + '</div>'
  + '<div><div style="font-size:13.5px">' + esc(name) + (st && !mbRun(st) ? ' <span class="mute" style="font-size:11px">' + esc(st) + '</span>' : '') + '</div>' + (detail ? '<div class="mute" style="font-size:12px">' + esc(detail) + '</div>' : '') + '</div>'
  + '<div style="text-align:right;font-size:13px;white-space:nowrap">' + esc(val || '') + (sub ? '<div class="mute" style="font-size:11px">' + esc(sub) + '</div>' : '') + '</div></div>';
const mbBox = (title, note, body, asof) => '<section class="card" style="padding:.6rem .8rem;margin:0 0 .6rem"><div class="row sp"><h3 style="margin:0;font-size:15px">' + esc(title) + '</h3><span class="mute" style="font-size:11px">' + esc(note || '') + (asof ? ' · as of ' + esc(mbHm(asof)) : '') + '</span></div>' + body + '</section>';
const mbNone = (t) => '<p class="mute" style="margin:.4rem 0 0">' + esc(t) + '</p>';

route(/^\/master$/, async () => {
  clearInterval(mbTimer);
  view('<h1 style="margin:.1rem 0 .5rem">Master Board</h1><p class="mute">Loading…</p>');
  const draw = async () => {
    const ok = (p) => p.then((v) => ({ v }), (e) => ({ e: e && e.message ? e.message : 'not reachable' }));
    const [M, H, B] = await Promise.all([ok(GET('/api/masterboard')), ok(GET('/api/platform/vk/headnote-stats')), ok(GET('/api/platform/board'))]);
    if (!$('#mbp') && location.hash !== '#/master') return;
    const m = M.v || {}, b = m.board, S = (b && b.sections) || {}, T = (b && b.section_ts) || {}, nowMs = Date.parse(m.now) || Date.now();
    const hn = H.v, rep = (hn && hn.report) || {}, E = rep.engines || [], battn = (B.v && B.v.attention) || [];
    const age = b && Number.isFinite(Date.parse(b.snapshot_ts)) ? Math.max(0, Math.round((nowMs - Date.parse(b.snapshot_ts)) / 60000)) : null;
    const col = age === null || age > 45 ? '#b00020' : age > 35 ? '#8a6d00' : '#1b7f3b';
    let h = '<div id="mbp" class="row sp" style="margin:.1rem 0 .4rem"><h1 style="margin:0">Master Board</h1><span style="font-weight:600;font-size:12px;color:' + col + '">'
      + (M.e ? esc('Board not reachable: ' + M.e) : age === null ? 'No snapshot pushed yet' : 'Snapshot ' + age + ' min old' + (age > 45 ? ' (master chat silent)' : '')) + '</span></div>'
      + '<p class="mute" style="margin:0 0 .5rem;font-size:12px">As on ' + esc(new Date(nowMs).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })) + ' · refreshes every minute · the Google Sheet Vakpati_Claims_Register is the truth for claims; this board shows it and checks it.</p>';
    // alerts: collisions, duplicates, stopped work
    const al = m.alerts || [];
    h += al.length ? '<section class="card" style="border:2px solid #b00020;padding:.6rem .8rem;margin:0 0 .6rem"><div class="row sp"><h3 style="margin:0;font-size:15px;color:#b00020">Collision or duplicate alert · ' + al.length + '</h3><span class="mute" style="font-size:11px">stays until the cause is gone</span></div>'
      + al.map((a) => '<div style="padding:5px 0;border-top:1px solid #eee"><b style="font-size:12px;color:#b00020">' + esc(a.type) + '</b> <span style="font-size:13px">' + esc(a.text) + '</span>' + (a.acked ? ' <span class="mute" style="font-size:11px">seen by ' + esc(a.acked.by) + ' ' + esc(mbHm(a.acked.at)) + '</span>' : ' <a href="#" class="mbAck" data-id="' + esc(a.id) + '" style="font-size:12px">Mark seen</a>') + '</div>').join('') + '</section>'
      : '<section class="card" style="padding:.4rem .8rem;margin:0 0 .6rem"><span style="font-size:13px;color:#1b7f3b;font-weight:600">No collision or duplicate found</span> <span class="mute" style="font-size:12px">checked on every push and every refresh</span></section>';
    // needs you now
    const needs = (S.needs || []).map((x) => ({ text: x.text, href: x.link })).concat(battn.map((x) => ({ text: (x.where ? x.where + ': ' : '') + x.text, href: x.href })));
    h += mbBox('Needs you now', needs.length + ' item(s)', needs.length ? needs.map((x, i) => '<div style="display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:8px;padding:5px 0;border-top:1px solid #eee;align-items:start"><div style="padding-top:2px">' + engDot('mb:nd' + i, false) + '</div><div style="font-size:13.5px">' + esc(x.text) + '</div><div>' + (x.href && /^#\//.test(x.href) ? '<a href="' + esc(x.href) + '" style="font-size:12px">Open</a>' : '') + '</div></div>').join('') : mbNone('Nothing is waiting for you.'), T.needs);
    // download
    const dl = S.downloads || [];
    h += mbBox('Download', 'year-wise, 2026 first', dl.length ? dl.map((r, i) => mbRow('dl' + i, r.status, r.kind + ' · ' + r.source, [r.current && 'now ' + r.current, r.band1 && '2026-17 ' + r.band1, r.band2 && '2016-12 ' + r.band2, r.band3 && '2011-07 ' + r.band3, r.note].filter(Boolean).join(' · '), r.done ? r.done + (r.expected ? ' of ' + r.expected : '') : '', r.last_run ? mbHm(r.last_run) : '')).join('') : mbNone('No download report yet.'), T.downloads);
    // automation: the live headnote counts first
    let au = '';
    if (hn) { const q = hn.queue || {}; au += mbRow('hn', (rep.working || 0) > 0 ? 'running' : 'idle', 'Headnotes (live)', (q.queued || 0) + ' waiting · ' + (hn.notes_hour || 0) + ' in the last hour · ' + (hn.notes_today || 0) + ' today', String(hn.notes_total || 0), hn.last_local ? 'draft ' + String(hn.last_local).slice(11, 16) + ' UTC' : ''); }
    else if (H.e) au += mbRow('hn', 'idle', 'Headnotes (live)', 'not reachable: ' + H.e, '', '');
    au += (S.automation || []).map((r, i) => mbRow('au' + i, r.status, r.name, r.detail || r.note, r.count, r.last_run ? mbHm(r.last_run) : '')).join('');
    h += mbBox('Automation', 'headnotes, text, OCR, indexing, numbering', au || mbNone('No automation report yet.'), T.automation);
    // queue and design/deploy
    const dp = S.deploy, iq = S.inque || [];
    let qd = '';
    if (dp) qd += mbRow('dp', dp.state, 'Present: ' + (dp.present || 'none'), 'last: ' + (dp.last || 'none') + (dp.queued ? ' · in que: ' + dp.queued : ''), '', '') + ((dp.parts || []).length ? '<div class="mute" style="font-size:12px;padding:3px 0 0 26px">Portal parts being worked: ' + esc(dp.parts.map((p, i) => (i + 1) + ' ' + p).join(' · ')) + '</div>' : '');
    qd += iq.map((r, i) => mbRow('iq' + i, r.status, r.task, r.assigned, r.quantity, r.owner)).join('');
    h += mbBox('In que, design and deploy', iq.length + ' queued', qd || mbNone('Nothing queued.'), T.deploy || T.inque);
    // engines: live ones first, then the snapshot (same name is shown once)
    const seen = new Set(), er = [];
    for (const e of E) { seen.add(String(e.name).toLowerCase()); er.push(mbRow('en:' + e.name, e.working ? 'running' : 'down', e.name, e.role + (e.note ? ' · ' + e.note : ''), String(e.total || 0), e.hour == null ? (e.calls_today || 0) + ' calls today' : e.hour + ' last hour')); }
    for (const [i, r] of (S.engines || []).entries()) if (!seen.has(String(r.name).toLowerCase())) er.push(mbRow('es' + i, r.status, r.name, [r.job, r.note].filter(Boolean).join(' · '), r.output, r.rate || (r.last_run ? mbHm(r.last_run) : '')));
    h += mbBox('Engines', 'live and reported', er.join('') || mbNone('No engine report yet.'), T.engines);
    // scheduled tasks
    const sc = S.schedules || [];
    h += mbBox('Scheduled tasks', 'mirror of the Claude list, read only', sc.length ? sc.map((r, i) => mbRow('sc' + i, /^paused$/i.test(r.status) ? 'paused' : r.status, r.name, [r.schedule, r.result].filter(Boolean).join(' · '), r.next_run ? 'next ' + mbHm(r.next_run) : '', r.last_run ? 'last ' + mbHm(r.last_run) : '')).join('') : mbNone('No schedule report yet.'), T.schedules);
    // claims
    const cl = S.now || [];
    h += mbBox('Live claims', cl.length + ' open', cl.length ? cl.map((r, i) => { const ex = mbIso(r.expires), late = r.status === 'OPEN' && Number.isFinite(ex) && ex < nowMs; return mbRow('cl' + i, late ? 'STALE' : (r.status === 'OPEN' ? 'running' : r.status), r.key + ' · ' + r.worker, r.task + ' · ' + r.mode + ' · ' + r.claim_id, r.expires ? 'till ' + mbHm(r.expires) : '', ''); }).join('') : mbNone('No open claims.'), T.now);
    // history
    const hi = m.history || [];
    h += mbBox('Alert history', 'last ' + hi.length, hi.length ? hi.map((x) => '<div style="font-size:12px;padding:3px 0;border-top:1px solid #eee"><span class="mute">' + esc(mbHm(x.t)) + '</span> <b>' + esc(x.event) + '</b> ' + esc(x.type) + ' · ' + esc(x.key) + '</div>').join('') : mbNone('No alert has ever opened.'), '');
    const v = $('#view'); if (!v) return;
    if (document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('mbAck')) return;
    v.innerHTML = (typeof saPills === 'function' ? saPills() : '') + h;
    v.querySelectorAll('.mbAck').forEach((a) => { a.onclick = async (e) => { e.preventDefault(); try { await POST('/api/masterboard/ack', { id: a.dataset.id, note: 'seen' }); toast('Marked as seen'); draw(); } catch (x) { toast(x.message); } }; });
  };
  await draw();
  mbTimer = setInterval(() => { if (location.hash !== '#/master') { clearInterval(mbTimer); return; } if (document.hidden) return; draw(); }, 60000);
});
