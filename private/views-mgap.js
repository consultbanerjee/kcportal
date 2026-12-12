/* ===== Bell, alerts and calendar settings, case custom fields, bulk close ===== */
(function () {
  var I = 0;
  function ago(s) { var d = new Date(String(s).replace(' ', 'T') + 'Z'), m = Math.round((Date.now() - d) / 60000); return m < 1 ? 'now' : m < 60 ? m + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd'; }
  function ok() { return typeof ME !== 'undefined' && ME && ME.role !== 'client' && ME.role !== 'superadmin'; }

  /* bell in the top bar */
  async function bell() {
    var top = document.querySelector('.top'); if (!top || document.getElementById('mgbell') || !ok()) return;
    var sp = top.querySelector('span'); var b = document.createElement('button');
    b.id = 'mgbell'; b.type = 'button'; b.className = 'btn sm ghost'; b.title = 'Notifications'; b.innerHTML = 'Alerts <b id="mgn" style="display:none;background:#b3261e;color:#fff;border-radius:9px;padding:0 6px;margin-left:2px"></b>';
    top.insertBefore(b, sp || null);
    b.onclick = async function () {
      var old = document.getElementById('mgpanel'); if (old) { old.remove(); return; }
      var d = await GET('/api/mg/notifs'); var p = document.createElement('div'); p.id = 'mgpanel';
      p.style.cssText = 'position:fixed;top:44px;right:12px;width:340px;max-width:94vw;max-height:70vh;overflow:auto;background:#fff;border:1px solid #d9e0ef;border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.18);z-index:60;padding:.4rem';
      p.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;padding:.2rem .4rem"><b>Notifications</b><span><a href="#" id="mgall">Mark all read</a> · <a href="#/mypref" id="mgset">Settings</a></span></div>' +
        (d.items.length ? d.items.map(function (n) { return '<a href="' + esc(n.link || '#') + '" data-id="' + n.id + '" class="mgi" style="display:block;padding:.4rem;border-top:1px solid #eef0f5;text-decoration:none;color:inherit;' + (n.read_at ? 'opacity:.6' : 'background:#f6f8ff') + '"><div><b>' + esc(n.title) + '</b> <span class="mute" style="float:right">' + ago(n.created_at) + '</span></div><div class="mute">' + esc(n.body || '') + '</div></a>'; }).join('') : '<div class="mute" style="padding:1rem">No notifications.</div>');
      document.body.appendChild(p);
      document.getElementById('mgall').onclick = async function (e) { e.preventDefault(); await POST('/api/mg/notifs/read', { all: true }); p.remove(); count(); };
      document.getElementById('mgset').onclick = function () { p.remove(); };
      p.querySelectorAll('.mgi').forEach(function (a) { a.onclick = function () { POST('/api/mg/notifs/read', { ids: [+a.dataset.id] }).then(count); p.remove(); }; });
    };
    count();
  }
  async function count() {
    try { var d = await GET('/api/mg/notifs'), n = document.getElementById('mgn'); if (n) { n.textContent = d.unread; n.style.display = d.unread ? 'inline' : 'none'; } } catch (e) { /* quiet */ }
  }

  /* settings page */
  route(/^\/mypref$/, async function () {
    var p = await GET('/api/mg/prefs'), u = await GET('/api/mg/ics-url');
    var chk = function (k, l) { return '<label style="display:block;margin:.3rem 0"><input type="checkbox" data-k="' + k + '"' + (p[k] ? ' checked' : '') + '> ' + l + '</label>'; };
    view('<h2>Alerts and calendar</h2><div class="card"><h3>What you are told</h3>' + chk('notif_hearing', 'Bell alert the day before and on the day of a hearing') + chk('notif_causelist', 'Bell alert when one of my cases is listed in a cause list') +
      chk('agenda_email', 'E-mail me tomorrow\'s cases every evening (after 6 pm India time)') + (p.mail_ready ? '' : '<div class="mute">E-mail sending is not set up for your firm, so the evening e-mail cannot go.</div>') +
      '<div style="margin-top:.5rem"><button class="btn sm" id="mgsave">Save</button> <button class="btn sm ghost" id="mgtest">Send me a test agenda e-mail</button></div></div>' +
      '<div class="card"><h3>Hearing calendar on your phone or computer</h3><p class="mute">Add this private link in Google Calendar (Other calendars, From URL), Outlook (Add calendar, From internet) or Apple Calendar (New subscription). Your hearings then appear there and stay up to date. Do not share it; anyone with the link can see your hearing dates.</p><input id="mgics" readonly style="width:100%" value="' + esc(u.url) + '"><div style="margin-top:.4rem"><button class="btn sm" id="mgcp">Copy link</button> <button class="btn sm ghost" id="mgrs">Make a new link (old one stops working)</button></div></div>' +
      (p.can_cf ? '<div class="card"><h3>Custom fields for cases</h3><p class="mute">Two extra fields shown on every case (for example, "Opposite counsel" or "Insurance claim no."). Leave blank to hide.</p><input id="mgf1" placeholder="Field 1 name" value="' + esc(p.cf1) + '" style="width:48%"> <input id="mgf2" placeholder="Field 2 name" value="' + esc(p.cf2) + '" style="width:48%"> <button class="btn sm" id="mgfs">Save names</button></div>' : ''));
    document.getElementById('mgsave').onclick = async function () { var b = {}; document.querySelectorAll('[data-k]').forEach(function (c) { b[c.dataset.k] = c.checked; }); await PUT('/api/mg/prefs', b); toast('Saved.'); };
    document.getElementById('mgtest').onclick = async function () { try { await POST('/api/mg/agenda/test'); toast('Test e-mail sent.'); } catch (e) { toast(e.message || 'Could not send.', true); } };
    document.getElementById('mgcp').onclick = function () { var i = document.getElementById('mgics'); i.select(); try { navigator.clipboard.writeText(i.value); } catch (e) { document.execCommand('copy'); } toast('Link copied.'); };
    document.getElementById('mgrs').onclick = async function () { var r = await POST('/api/mg/ics-url/reset'); document.getElementById('mgics').value = r.url; toast('New link made.'); };
    var fs = document.getElementById('mgfs'); if (fs) fs.onclick = async function () { await PUT('/api/mg/prefs', { cf1: document.getElementById('mgf1').value, cf2: document.getElementById('mgf2').value }); toast('Saved.'); };
  });

  /* custom fields card under the open case */
  var cfBusy = false;
  async function cf() {
    var m = /^#\/workspace\/(\d+)/.exec(location.hash), r = document.getElementById('wsr');
    if (!m || !r || cfBusy || !ok() || r.querySelector('#mgcf[data-id="' + m[1] + '"]') || r.querySelector('.wsempty')) return;
    cfBusy = true;
    try {
      var d = await GET('/api/mg/cf/' + m[1]); r = document.getElementById('wsr'); if (!r || r.querySelector('#mgcf')) return;
      if (!d.cf1 && !d.cf2) return;
      var h = '<div class="card" id="mgcf" data-id="' + m[1] + '" style="margin-top:.5rem"><b>Extra details</b>' + [['cf1', 'v1'], ['cf2', 'v2']].filter(function (x) { return d[x[0]]; }).map(function (x) { return '<div style="margin:.3rem 0"><label class="mute">' + esc(d[x[0]]) + '</label><input data-v="' + x[1] + '" style="width:100%" value="' + esc(d[x[1]]) + '"></div>'; }).join('') + '<button class="btn sm" id="mgcfs">Save</button></div>';
      r.insertAdjacentHTML('beforeend', h);
      document.getElementById('mgcfs').onclick = async function () { var v = {}; document.querySelectorAll('#mgcf [data-v]').forEach(function (i) { v[i.dataset.v] = i.value; }); if (!('v1' in v)) v.v1 = d.v1; if (!('v2' in v)) v.v2 = d.v2; await PUT('/api/mg/cf/' + m[1], v); toast('Saved.'); };
    } catch (e) { /* quiet */ } finally { cfBusy = false; }
  }

  /* bulk select and close on the case list */
  var bulk = false;
  function bk() {
    var q = document.querySelector('.wsq'), list = document.getElementById('wslist'); if (!q || !list || !ok()) return;
    if (!document.getElementById('mgbk')) {
      q.insertAdjacentHTML('beforeend', '<button class="btn sm ghost" id="mgbk" type="button" title="Select several cases">Select</button><button class="btn sm" id="mgcl" type="button" style="display:none">Close selected</button>');
      document.getElementById('mgbk').onclick = function () { bulk = !bulk; this.textContent = bulk ? 'Done' : 'Select'; document.getElementById('mgcl').style.display = bulk ? '' : 'none'; list.querySelectorAll('.mgck').forEach(function (c) { c.remove(); }); bk(); };
      document.getElementById('mgcl').onclick = async function () {
        var ids = [].map.call(list.querySelectorAll('.mgck:checked'), function (c) { return +c.dataset.id; }); if (!ids.length) return toast('Tick the cases first.', true);
        if (!confirm('Mark ' + ids.length + ' case(s) as closed? You can reopen a case from its page.')) return;
        var r = await POST('/api/mg/close', { ids: ids }); toast(r.closed + ' case(s) closed.'); bulk = false; location.reload();
      };
    }
    if (bulk) list.querySelectorAll('.wsc2').forEach(function (a) { if (a.querySelector('.mgck')) return; var c = document.createElement('input'); c.type = 'checkbox'; c.className = 'mgck'; c.dataset.id = a.dataset.id; c.style.cssText = 'margin:0 .4rem'; c.style.pointerEvents = 'none'; a.addEventListener('click', function (e) { if (!bulk) return; e.preventDefault(); c.checked = !c.checked; }); a.prepend(c); });
  }

  setInterval(function () { if (!ok()) return; bell(); if (location.hash.indexOf('#/workspace') === 0) { bk(); cf(); } }, 1500);
  setInterval(function () { if (ok() && document.getElementById('mgbell') && !document.hidden) count(); }, 120000);
})();
