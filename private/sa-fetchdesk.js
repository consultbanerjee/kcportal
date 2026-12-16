/* Super Admin copy of views-fetchdesk.js: the Super Admin login loads only sa-*.js files, so this page is repeated here (release 75l). Keep in step with views-fetchdesk.js. */
/* ===== Fetch Desk (owner 11.12.2026): what the Mac mini sessions have fetched, and texts waiting for conversion ===== */
route(/^\/fetchdesk$/, async () => {
  if (!ME || ME.role !== 'superadmin') { location.hash = '#/'; return; }
  view('<div class="row sp"><h1>Fetch Desk</h1><a class="btn ghost" href="#/lawsets">Law Sets</a></div><div class="card" id="fdS"><span class="mute">Loading...</span></div>'
    + '<div class="card" id="fdH"></div><div class="card"><h3>Waiting for conversion</h3><p class="mute">Texts that came only as scanned or garbled copies. A scheduled Claude session reads and types them; "Queue again" sends the item back to the fetch queue.</p><div id="fdC"><span class="mute">Loading...</span></div></div>');
  let s; try { s = await GET('/api/fetchdesk/status'); } catch (e) { $('#fdS').innerHTML = '<p>' + esc(e.message) + '</p>'; $('#fdC').innerHTML = ''; return; }
  const NAMES = { landmark: 'Landmark judgments', act: 'Acts', bill: 'Bills', sez: 'SEZ material', causelist: 'Cause lists' };
  const ST = ['queued', 'leased', 'wiring', 'done', 'convert', 'skipped', 'failed'];
  const c = s.counts || {};
  const fdRun = (cc, k) => ((cc[k] || {}).leased || 0) > 0;   // an item leased to a Mac session = that queue is being worked
  $('#fdS').innerHTML = '<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Queue</th>' + ST.map((x) => '<th>' + esc(x) + '</th>').join('') + '</tr></thead><tbody>'
    + Object.keys(NAMES).map((k) => '<tr><td>' + engDot('fd:' + k, fdRun(c, k), NAMES[k], 'item leased in the last 30 minutes') + '</td>' + ST.map((x) => '<td>' + ((c[k] || {})[x] || '') + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
  const load = async () => {
    let r; try { r = await GET('/api/fetchdesk/convert'); } catch (e) { $('#fdC').innerHTML = '<p>' + esc(e.message) + '</p>'; return; }
    const L0 = r.items || [];
    $('#fdC').innerHTML = L0.length ? '<ul class="list">' + L0.map((x) => '<li><b>' + esc(x.title) + '</b> <span class="mute">' + esc(NAMES[x.kind] || x.kind) + ' | ' + esc(x.reason || '') + ' | ' + esc(String(x.added_at || '').slice(0, 16)) + '</span>'
      + (x.url ? '<div class="mute" style="font-size:.85em;word-break:break-all">' + esc(x.url) + '</div>' : '') + ' <button class="btn sm ghost" type="button" data-rq="' + x.item_id + '">Queue again</button></li>').join('') + '</ul>' : '<p class="mute">Nothing waiting.</p>';
    $('#fdC').querySelectorAll('[data-rq]').forEach((b) => { b.onclick = async () => { b.disabled = true; try { await POST('/api/fetchdesk/convert/' + b.dataset.rq + '/requeue', {}); load(); } catch (e) { b.disabled = false; alert(e.message); } }; });
  };
  load();
  // poll every 15 seconds while this page is open: queue balls and the headnote ball change in place
  const fdPoll = async () => {
    try { const z = (await GET('/api/fetchdesk/status')).counts || {}; Object.keys(NAMES).forEach((k) => engSet('fd:' + k, fdRun(z, k), 'item leased in the last 30 minutes')); }
    catch (e) { Object.keys(NAMES).forEach((k) => engSet('fd:' + k, null)); }
    try { const v = await GET('/api/platform/vk/headnote-stats'); engSet('hn:all', v.report ? (v.report.working || 0) > 0 : null, 'Headnote worker'); }
    catch (e) { engSet('hn:all', null); }
  };
  engPoll('fd', /^#\/fetchdesk/, fdPoll);
  // headnotes: Gemini drafts, Claude checks (owner 11.12.2026); shown only to the headnote editor
  const hn = async () => {
    let h; try { h = await GET('/api/research/headnote-queue/status'); } catch (e) { const el = $('#fdH'); if (el) el.remove(); return; }
    const g = h.gemini || {}; const q = {}; (h.counts || []).forEach((r) => { q[r.status] = r.n; }); const d = g.drafts || {};
    const use = (g.today || []).map((r) => esc(r.model) + ': ' + r.ok + ' drafted, ' + r.calls + ' calls' + (r.limited ? ', ' + r.limited + ' quota refusals' : '') + (r.errors ? ', ' + r.errors + ' failed' : '')).join('<br>') || 'no calls yet today';
    const out = (g.models || []).filter((m) => m.out_today).map((m) => esc(m.model)).join(', ');
    $('#fdH').innerHTML = '<div class="row sp"><h3>Headnotes ' + engDot('hn:all', null, 'Headnote worker') + '</h3><button class="btn sm ghost" type="button" id="fdHt">' + (g.on ? 'Pause Gemini drafts' : 'Start Gemini drafts') + '</button></div>'
      + '<p class="mute">Gemini drafts on the firm\'s Google key; the hourly Claude session checks every draft before it is shown. Until then the judgment shows "Creating headnote . . .".</p>'
      + '<table class="tbl"><tbody>'
      + '<tr><td>Waiting in queue</td><td>' + (q.queued || 0) + '</td></tr><tr><td>Gemini drafts awaiting Claude</td><td>' + ((d['draft-gemini'] || 0) + (d.reviewing || 0)) + '</td></tr>'
      + '<tr><td>Approved / corrected / rewritten by Claude</td><td>' + (d.approved || 0) + ' / ' + (d.corrected || 0) + ' / ' + (d.rewritten || 0) + '</td></tr>'
      + '<tr><td>Rejected, or failed checks (Claude writes them)</td><td>' + (d.rejected || 0) + ' / ' + (q.claude || 0) + '</td></tr>'
      + '<tr><td>Headnotes done</td><td>' + (q.done || 0) + '</td></tr>'
      + '<tr><td>Gemini today (' + esc(g.day || '') + ')</td><td>' + use + (out ? '<br><span class="mute">Daily quota used up: ' + out + '</span>' : '') + (g.key ? '' : '<br><span class="mute">No Gemini key set</span>') + '</td></tr>'
      + (g.last_error ? '<tr><td>Last Gemini message</td><td class="mute">' + esc(g.last_error) + '</td></tr>' : '') + '</tbody></table>';
    $('#fdHt').onclick = async () => { try { await POST('/api/research/headnote-queue/gemini', { on: !g.on }); hn().then(fdPoll); } catch (e) { alert(e.message); } };
  };
  hn().then(fdPoll);
}, { office: true });
