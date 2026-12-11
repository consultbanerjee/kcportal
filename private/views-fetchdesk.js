/* ===== Fetch Desk (owner 11.12.2026): what the Mac mini sessions have fetched, and texts waiting for conversion ===== */
route(/^\/fetchdesk$/, async () => {
  view('<div class="row sp"><h1>Fetch Desk</h1><a class="btn ghost" href="#/lawsets">Law Sets</a></div><div class="card" id="fdS"><span class="mute">Loading...</span></div>'
    + '<div class="card"><h3>Waiting for conversion</h3><p class="mute">Texts that came only as scanned or garbled copies. A scheduled Claude session reads and types them; "Queue again" sends the item back to the fetch queue.</p><div id="fdC"><span class="mute">Loading...</span></div></div>');
  let s; try { s = await GET('/api/fetchdesk/status'); } catch (e) { $('#fdS').innerHTML = '<p>' + esc(e.message) + '</p>'; $('#fdC').innerHTML = ''; return; }
  const NAMES = { landmark: 'Landmark judgments', act: 'Acts', bill: 'Bills', sez: 'SEZ material', causelist: 'Cause lists' };
  const ST = ['queued', 'leased', 'wiring', 'done', 'convert', 'skipped', 'failed'];
  const c = s.counts || {};
  $('#fdS').innerHTML = '<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Queue</th>' + ST.map((x) => '<th>' + esc(x) + '</th>').join('') + '</tr></thead><tbody>'
    + Object.keys(NAMES).map((k) => '<tr><td>' + esc(NAMES[k]) + '</td>' + ST.map((x) => '<td>' + ((c[k] || {})[x] || '') + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
  const load = async () => {
    let r; try { r = await GET('/api/fetchdesk/convert'); } catch (e) { $('#fdC').innerHTML = '<p>' + esc(e.message) + '</p>'; return; }
    const L0 = r.items || [];
    $('#fdC').innerHTML = L0.length ? '<ul class="list">' + L0.map((x) => '<li><b>' + esc(x.title) + '</b> <span class="mute">' + esc(NAMES[x.kind] || x.kind) + ' | ' + esc(x.reason || '') + ' | ' + esc(String(x.added_at || '').slice(0, 16)) + '</span>'
      + (x.url ? '<div class="mute" style="font-size:.85em;word-break:break-all">' + esc(x.url) + '</div>' : '') + ' <button class="btn sm ghost" type="button" data-rq="' + x.item_id + '">Queue again</button></li>').join('') + '</ul>' : '<p class="mute">Nothing waiting.</p>';
    $('#fdC').querySelectorAll('[data-rq]').forEach((b) => { b.onclick = async () => { b.disabled = true; try { await POST('/api/fetchdesk/convert/' + b.dataset.rq + '/requeue', {}); load(); } catch (e) { b.disabled = false; alert(e.message); } }; });
  };
  load();
}, { office: true });
