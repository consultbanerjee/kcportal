/* Sampark web app (release 79u; 79v: select several, clear chat, starred, mute times, waiting files, notifications). One file, no outside library. Everything typed by people is shown as text (esc / textContent). */
(function () {
  'use strict';
  var BASE = location.pathname.indexOf('/sampark/') === 0 ? '/sampark' : '';
  var API = BASE + '/api/', KEY = 'sampark_tok' + (BASE ? '_p' : '');
  var tok = null, me = null, cur = null, convs = [], ws = null, wsUp = false, showArch = false, people = null;
  var M = [], peer = { delivered: 0, read: 0 }, firstId = 0, more = false, loadingOld = false, loadedAt = 0;
  var reply = null, editing = null, pend = [], typingT = null, typingIn = {}, asked = false;
  var sel = null, stars = {}, fq = {}, sid = 0, swReg = null, KEEP = 100 * 1024 * 1024;   // sel: chosen messages; fq: files waiting to go; KEEP: largest file kept waiting on this device
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var each = function (list, fn) { Array.prototype.forEach.call(list, fn); };

  // ---------- small drawings (no picture files) ----------
  var P = {
    back: 'M15 5l-7 7 7 7', menu: 'M12 5.5h.01M12 12h.01M12 18.5h.01', plus: 'M4 5h16v11H9l-5 4zM12 8v5M9.5 10.5h5', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
    x: 'M6 6l12 12M18 6L6 18', down: 'M6 9l6 6 6-6', smile: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8.5 14.5c1 1.2 2.2 1.8 3.5 1.8s2.500-.6 3.500-1.800M9 9.500h.010M15 9.500h.010',
    clip: 'M20 11.500l-8 8a5 5 0 0 1-7-7l8.500-8.500a3.400 3.400 0 0 1 4.800 4.800L10 17a1.800 1.800 0 0 1-2.500-2.500L15 7', send: 'M4 20l17-8L4 4v6l11 2-11 2z',
    mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3', play: 'M8 5v14l11-7z', fwd: 'M14 5l7 7-7 7v-4c-5 0-8 1.500-10 5 0-6 3-10 10-11z',
    pin: 'M9 3h6l-1 6 3 3v2h-4.500v6L12 21l-.500-1v-6H7v-2l3-3z', mute: 'M4 9v6h4l5 4V5L8 9zM17 9l4 6M21 9l-4 6', arch: 'M4 4h16v4H4zM5.500 8v12h13V8M10 12h4', dl: 'M12 4v11M7 11l5 5 5-5M5 20h14',
    star: 'M12 3.500l2.600 5.400 5.900.800-4.300 4.100 1 5.900L12 16.900l-5.200 2.800 1-5.900L3.500 9.700l5.900-.800z', bin: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', pause: 'M8 5v14M16 5v14',
    user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.500 20c1-3.500 4-5 7.500-5s6.500 1.500 7.500 5', chat: 'M12 3C6.500 3 2 6.900 2 11.700c0 2.400 1.100 4.600 3 6.200L4 21.500l4.200-2c1.200.4 2.500.6 3.800.6 5.500 0 10-3.900 10-8.700S17.500 3 12 3z'
  };
  function ic(k, fill) { return '<svg viewBox="0 0 24 24" ' + (fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"') + ' aria-hidden="true"><path d="' + P[k] + '"/></svg>'; }
  // ticks: -1 clock (waiting to go), 0 one grey, 1 two grey, 2 two blue
  function tick(st) {
    if (st === -1) return '<svg class="tk s-1" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.300" aria-label="Waiting to send"><circle cx="6" cy="6" r="5"/><path d="M6 3v3.300l2 1.200" stroke-linecap="round"/></svg>';
    var one = '<path d="M1 6l3.200 3.200L10.500 2" />', two = '<path d="M6.500 6l3.200 3.200L16 2"/>';
    return '<svg class="tk s' + st + '" viewBox="0 0 17 11" fill="none" stroke="currentColor" stroke-width="1.500" stroke-linecap="round" stroke-linejoin="round" aria-label="' + ['Sent', 'Delivered', 'Read'][st] + '">' + one + (st > 0 ? two : '') + '</svg>';
  }

  // ---------- time ----------
  var dayKey = function (d) { return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); };
  var hm = function (d) { return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
  function dayName(d) {
    var t = new Date(), y = new Date(Date.now() - 864e5);
    if (dayKey(d) === dayKey(t)) return 'Today';
    if (dayKey(d) === dayKey(y)) return 'Yesterday';
    return d.toLocaleDateString([], { day: 'numeric', month: 'long', year: d.getFullYear() === t.getFullYear() ? undefined : 'numeric' });
  }
  function listTime(iso) { if (!iso) return ''; var d = new Date(iso), n = dayName(d); return n === 'Today' ? hm(d) : n === 'Yesterday' ? n : d.toLocaleDateString([], { day: 'numeric', month: 'numeric', year: '2-digit' }); }
  function lastSeen(iso) { if (!iso) return ''; var d = new Date(iso), n = dayName(d); return 'last seen ' + (n === 'Today' ? 'today' : n === 'Yesterday' ? 'yesterday' : 'on ' + n) + ' at ' + hm(d); }
  var sizeTxt = function (n) { return n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : n < 1024 * 1024 * 1024 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB'; };
  var durTxt = function (s) { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); };

  // ---------- talking to the server ----------
  function req(method, p, body, raw) {
    var h = { Authorization: 'Bearer ' + (tok || '') };
    if (raw) h['Content-Type'] = 'application/octet-stream'; else if (body) h['Content-Type'] = 'application/json';
    return fetch(API + p, { method: method, headers: h, body: raw ? body : body ? JSON.stringify(body) : undefined, credentials: 'same-origin' }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401 && p !== 'login') signOut(true);
        if (!r.ok) { var e = new Error(j.error || 'Something went wrong. Please try again.'); e.status = r.status; e.data = j; throw e; }
        return j;
      });
    });
  }
  function toast(t) { var d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(function () { d.remove(); }, 3200); }
  var oops = function (e) { toast(e && e.status ? e.message : 'No connection. Please try again.'); };
  var fileUrl = function (u) { return BASE + '/' + u; };

  // ---------- sign in ----------
  function signOut(silent) { try { localStorage.removeItem(KEY); if (me) localStorage.removeItem('sampark_sid_' + me.id); } catch (e) { /* private mode */ } tok = null; if (ws) { ws.onclose = null; ws.close(); } if (!silent) location.reload(); else showAuth(); }
  function showAuth() {
    $('auth').classList.remove('hide'); $('main').classList.add('hide');
    if (BASE) { $('fIn').innerHTML = '<p>Please sign in to the portal first, then open Sampark again from the portal.</p><p style="margin-top:12px"><a class="btn" href="/#/login" target="_top">Open portal sign-in</a></p>'; $('fReg').classList.add('hide'); $('portalNote').classList.add('hide'); }
  }
  function start(t, u) {
    tok = t; me = u; try { localStorage.setItem(KEY, t); } catch (e) { /* private mode */ }
    try { pend = JSON.parse(localStorage.getItem('sampark_q_' + me.id) || '[]'); sid = +localStorage.getItem('sampark_sid_' + me.id) || 0; } catch (e) { pend = []; }
    fall().then(function (l) { l.forEach(function (r) { if (r.uid === me.id && !fq[r.cid]) { fq[r.cid] = r; r.m = fileMsg(r); r.m.note = 'Waiting for connection'; } }); if (cur) openConv(cur.id, true); flushFiles(); });
    pushOn();
    $('auth').classList.add('hide'); $('main').classList.remove('hide'); drawMe();
    loadConvs().catch(function () {}); connect();
    var q = new URLSearchParams(location.search); if (q.get('chat')) openSite(q.get('chat')); else if (+q.get('open')) openConv(+q.get('open'));
  }
  try { tok = localStorage.getItem(KEY); } catch (e) { /* private mode */ }
  function boot() {
    if (BASE) return fetch(API + 'portal-session', { method: 'POST', credentials: 'same-origin' }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error); start(j.token, j.user); }); }).catch(function () { showAuth(); });
    if (tok) return req('GET', 'me').then(function (j) { start(tok, j.user); }).catch(function () { showAuth(); });
    showAuth();
  }
  // notifications when the app is closed: the browser keeps a small helper (sw.js) that shows them
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; }).then(function (r) { swReg = r; pushOn(); }).catch(function () {});
    navigator.serviceWorker.addEventListener('message', function (e) { if (e.data && +e.data.open && me) openConv(+e.data.open); });
  }
  function keyBytes(k) { var b = atob(String(k).replace(/-/g, '+').replace(/_/g, '/')), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
  function sameKey(buf, a) { if (!buf) return false; var b = new Uint8Array(buf); if (b.length !== a.length) return false; for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
  var pushing = false;
  function pushOn() {
    if (pushing || !me || me.kind === 'guest' || !swReg || !('PushManager' in window) || !('Notification' in window) || Notification.permission !== 'granted') return;
    pushing = true;
    req('GET', 'push/key').then(function (k) {
      var key = keyBytes(k.key);
      return swReg.pushManager.getSubscription().then(function (s) {
        if (s && !sameKey(s.options && s.options.applicationServerKey, key)) return s.unsubscribe().then(function () { return null; });   // made for another server key: start again
        return s;
      }).then(function (s) { return s || swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); });
    }).then(function (s) { var j = s.toJSON(); return req('POST', 'push/subscribe', { endpoint: j.endpoint, keys: j.keys }); })
      .then(function (r) { sid = r.sid; try { localStorage.setItem('sampark_sid_' + me.id, String(sid)); } catch (e) { /* private mode */ } })
      .catch(function () {}).then(function () { pushing = false; });
  }
  function pushOff() { return (swReg && swReg.pushManager ? swReg.pushManager.getSubscription() : Promise.resolve(null)).then(function (s) { if (!s) return null; var ep = s.endpoint; return s.unsubscribe().then(function () { return ep; }, function () { return ep; }); }).catch(function () { return null; }); }
  $('toReg').onclick = function () { $('fIn').classList.add('hide'); $('fReg').classList.remove('hide'); };
  $('toIn').onclick = function () { $('fReg').classList.add('hide'); $('fIn').classList.remove('hide'); };
  $('lb').onclick = function () { $('le').textContent = ''; req('POST', 'login', { phone: $('lp').value, password: $('lw').value }).then(function (j) { start(j.token, j.user); }).catch(function (e) { $('le').textContent = e.message; }); };
  $('rb').onclick = function () { $('re').textContent = ''; req('POST', 'register', { name: $('rn').value, phone: $('rp').value, password: $('rw').value }).then(function (j) { start(j.token, j.user); }).catch(function (e) { $('re').textContent = e.message; }); };
  $('lw').onkeydown = function (e) { if (e.key === 'Enter') $('lb').click(); };

  // ---------- fixed buttons ----------
  $('newBtn').innerHTML = ic('plus'); $('menuBtn').innerHTML = ic('menu'); $('back').innerHTML = ic('back'); $('csBtn').innerHTML = ic('search'); $('cmBtn').innerHTML = ic('menu');
  $('cqx').innerHTML = ic('x'); $('toEnd').innerHTML = ic('down'); $('emoBtn').innerHTML = ic('smile'); $('att').innerHTML = ic('clip'); $('recX').innerHTML = ic('x'); $('recOk').innerHTML = ic('send', 1); $('wIcon').innerHTML = ic('chat', 1);

  // ---------- avatars ----------
  function initials(n) { return esc(String(n || '?').trim().split(/\s+/).slice(0, 2).map(function (w) { return w[0] || ''; }).join('').toUpperCase()); }
  function avHtml(w, cls) {
    w = w || {}; var c = w.site ? 'site' : 'c' + (String(w.name || '').length + (w.id || 0)) % 6;
    return '<div class="av ' + c + (cls ? ' ' + cls : '') + '">' + (w.photo ? '<img src="' + esc(fileUrl(w.photo)) + '" alt="">' : initials(w.name)) + '</div>';
  }
  function drawMe() { var b = $('meBtn'); b.className = 'av sm c' + (String(me.name || '').length + me.id) % 6; b.innerHTML = me.photo ? '<img src="' + esc(fileUrl(me.photo)) + '" alt="">' : initials(me.name); }

  // ---------- chat list ----------
  function loadConvs() { return req('GET', 'convs').then(function (j) { convs = j; renderList(); title(); }); }
  function title() { var n = convs.reduce(function (a, c) { return a + (c.muted || c.archived ? 0 : c.unread || 0); }, 0); document.title = (n ? '(' + n + ') ' : '') + 'Sampark'; }
  function rowHtml(c) {
    var w = c.with || {}, ty = typingIn[c.id];
    var st = c.last_st != null ? '<span class="mini" style="width:17px">' + tick(c.last_st) + '</span>' : '';
    return '<div class="it' + (cur && cur.id === c.id ? ' on' : '') + (c.unread ? ' un' : '') + '" data-id="' + c.id + '">' + avHtml(w) +
      '<div class="tx"><div class="l1"><span class="nm">' + esc(w.name) + (c.inbox ? '<span class="tag">' + esc(w.siteTitle || 'Website') + '</span>' : '') + (c.inbox && c.bot ? '<span class="tag g">assistant</span>' : '') + '</span><span class="tmx">' + esc(listTime(c.updated)) + '</span></div>' +
      '<div class="l2">' + (ty ? '<span class="ls ty">typing…</span>' : st + '<span class="ls">' + esc(c.last || '') + '</span>') + (c.muted ? '<span class="mini">' + ic('mute') + '</span>' : '') + (c.pinned ? '<span class="mini">' + ic('pin') + '</span>' : '') + (c.unread ? '<span class="badge">' + c.unread + '</span>' : '') + '</div></div></div>';
  }
  function renderList() {
    var L = $('list'), q = $('q').value.trim().toLowerCase(), digits = q.replace(/\D/g, '');
    var match = function (c) { var w = c.with || {}; return !q || String(w.name || '').toLowerCase().indexOf(q) >= 0 || (digits.length > 2 && String(w.phone || '').indexOf(digits) >= 0) || String(c.last || '').toLowerCase().indexOf(q) >= 0; };
    var all = convs.filter(match), arch = all.filter(function (c) { return c.archived; }), live = q ? all : all.filter(function (c) { return !c.archived; });
    var mine = live.filter(function (c) { return !c.inbox; }).sort(function (a, b) { return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0); }), inbox = live.filter(function (c) { return c.inbox; });
    var h = '';
    if (showArch && !q) h = '<div class="rowl" id="archBack">' + ic('back') + '<b>Archived chats</b></div>' + (arch.map(rowHtml).join('') || '<div class="note">No archived chats.</div>');
    else {
      h = mine.map(rowHtml).join('');
      if (inbox.length) h += '<div class="sec">Website chats with your office</div>' + inbox.map(rowHtml).join('');
      if (!q && arch.length) h += '<div class="rowl" id="archOpen">' + ic('arch') + '<span>Archived (' + arch.length + ')</span></div>';
      if (q && digits.length >= 10 && digits.length <= 15 && !all.some(function (c) { return String((c.with || {}).phone || '').slice(-10) === digits.slice(-10); })) h += '<div class="rowl" id="startNum">' + ic('plus') + '<span>Start a chat with +' + esc(digits.length === 10 ? '91' + digits : digits) + '</span></div>';
      if (!h) h = '<div class="note">' + (q ? 'No chat found.' : 'No chats yet. Use the new chat button above, or type a mobile number in the search box.') + '</div>';
    }
    L.innerHTML = h;
    each(L.querySelectorAll('[data-id]'), function (x) { x.onclick = function () { openConv(+x.dataset.id); }; x.oncontextmenu = function (e) { e.preventDefault(); convMenu(+x.dataset.id, e.clientX, e.clientY); }; press(x, function (px, py) { convMenu(+x.dataset.id, px, py); }); });
    var b = $('archOpen'); if (b) b.onclick = function () { showArch = true; renderList(); };
    b = $('archBack'); if (b) b.onclick = function () { showArch = false; renderList(); };
    b = $('startNum'); if (b) b.onclick = function () { startByPhone(digits); };
  }
  $('q').oninput = renderList;
  function startByPhone(p) { return req('POST', 'convs', { phone: p }).then(function (j) { $('q').value = ''; closeOv(); return loadConvs().then(function () { return openConv(j.id); }); }).catch(oops); }
  function openSite(k) { req('POST', 'convs/site/' + encodeURIComponent(k)).then(function (j) { closeOv(); return loadConvs().then(function () { return openConv(j.id); }); }).catch(oops); }
  function setPref(id, o) { return req('PUT', 'convs/' + id + '/prefs', o).then(function (r) { var c = convs.find(function (x) { return x.id === id; }); if (c) { c.muted = r.muted; c.archived = r.archived; c.pinned = r.pinned; } if (cur && cur.id === id) { cur.muted = r.muted; cur.archived = r.archived; cur.pinned = r.pinned; } renderList(); title(); }).catch(oops); }
  // mute: 8 hours, 1 week or always (as in the old days); a muted chat makes no sound and sends no notification
  function muteAsk(id, muted) {
    if (muted) return setPref(id, { muted: false });
    var o = sheet('Mute notifications', [['8h', '8 hours'], ['1w', '1 week'], ['always', 'Always']].map(function (x, i) { return '<label class="pick" style="margin:0;font-size:15px;color:var(--ink)"><input type="radio" name="mf" value="' + x[0] + '"' + (i === 0 ? ' checked' : '') + '>' + x[1] + '</label>'; }).join(''), '<button class="btn ghost sm" data-no>Cancel</button><button class="btn sm" data-ok>Mute</button>');
    o.querySelector('[data-no]').onclick = closeOv; o.querySelector('[data-ok]').onclick = function () { var v = o.querySelector('input:checked').value; closeOv(); setPref(id, { muted: true, mute_for: v }).then(function () { toast('Muted' + (v === '8h' ? ' for 8 hours' : v === '1w' ? ' for 1 week' : '')); }); };
  }
  function convMenu(id, x, y) {
    var c = convs.find(function (v) { return v.id === id; }); if (!c) return;
    menu(x, y, [[c.pinned ? 'Unpin chat' : 'Pin chat', function () { setPref(id, { pinned: !c.pinned }); }], [c.muted ? 'Unmute' : 'Mute', function () { muteAsk(id, c.muted); }], [c.archived ? 'Unarchive chat' : 'Archive chat', function () { setPref(id, { archived: !c.archived }); }]]);
  }
  // long press (phones) = right click
  function press(el, fn) {
    var t = null, sx = 0, sy = 0;
    el.addEventListener('touchstart', function (e) { var p = e.touches[0]; sx = p.clientX; sy = p.clientY; t = setTimeout(function () { t = null; el.dataset.lp = '1'; fn(sx, sy); }, 520); }, { passive: true });
    el.addEventListener('touchmove', function (e) { var p = e.touches[0]; if (t && (Math.abs(p.clientX - sx) > 10 || Math.abs(p.clientY - sy) > 10)) { clearTimeout(t); t = null; } }, { passive: true });
    el.addEventListener('touchend', function (e) { if (t) { clearTimeout(t); t = null; } if (el.dataset.lp) { delete el.dataset.lp; e.preventDefault(); } });
  }

  // ---------- menus and sheets ----------
  function closeOv() { each(document.querySelectorAll('#ov,.menu,#lbx'), function (x) { x.remove(); }); }
  function menu(x, y, items) {
    x = +x || 0; y = +y || 0;
    closeOv(); var o = document.createElement('div'); o.id = 'ov'; o.className = 'clear'; o.onclick = closeOv; o.oncontextmenu = function (e) { e.preventDefault(); closeOv(); };
    var m = document.createElement('div'); m.className = 'menu'; m.setAttribute('role', 'menu');
    items.filter(Boolean).forEach(function (it) { var b = document.createElement('button'); b.type = 'button'; b.textContent = it[0]; if (it[2]) b.className = 'red'; b.onclick = function (e) { e.stopPropagation(); closeOv(); it[1](); }; m.appendChild(b); });
    document.body.appendChild(o); document.body.appendChild(m);
    var r = m.getBoundingClientRect(); m.style.left = Math.max(6, Math.min(x, innerWidth - r.width - 6)) + 'px'; m.style.top = Math.max(6, Math.min(y, innerHeight - r.height - 6)) + 'px';
  }
  function sheet(titleTxt, bodyHtml, foot) {
    closeOv(); var o = document.createElement('div'); o.id = 'ov';
    o.innerHTML = '<div class="sheet" role="dialog" aria-label="' + esc(titleTxt) + '"><header><button class="ib" data-x aria-label="Close">' + ic('x') + '</button><span>' + esc(titleTxt) + '</span></header><div class="body">' + bodyHtml + '</div>' + (foot ? '<footer>' + foot + '</footer>' : '') + '</div>';
    o.addEventListener('mousedown', function (e) { if (e.target === o) closeOv(); }); o.querySelector('[data-x]').onclick = closeOv;
    document.body.appendChild(o); return o;
  }
  function ask(titleTxt, text, okTxt, fn, red) { var o = sheet(titleTxt, '<div class="pad">' + esc(text) + '</div>', '<button class="btn ghost sm" data-no>Cancel</button><button class="btn sm' + (red ? ' red' : '') + '" data-ok>' + esc(okTxt) + '</button>'); o.querySelector('[data-no]').onclick = closeOv; o.querySelector('[data-ok]').onclick = function () { closeOv(); fn(); }; }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { if (document.querySelector('#ov,.menu,#lbx')) closeOv(); else if (!$('emo').classList.contains('hide')) $('emo').classList.add('hide'); else if (reply || editing) clearBar(); } });

  // side menu, new chat, profile, blocked people
  $('menuBtn').onclick = function (e) { var r = e.currentTarget.getBoundingClientRect(); menu(r.right - 190, r.bottom + 4, [['New chat', newChat], ['Archived chats', function () { showArch = true; renderList(); }], ['Profile', profile], ['Blocked contacts', blockedList], ['Starred messages', starredList], BASE ? null : ['Sign out', function () { pushOff().then(function (ep) { return req('POST', 'logout', { endpoint: ep || undefined }); }).catch(function () {}).then(function () { signOut(); }); }]]); };
  $('newBtn').onclick = newChat; $('meBtn').onclick = profile;
  function newChat() {
    var o = sheet('New chat', '<div class="pad" style="padding-bottom:6px"><label>Mobile number with country code</label><input type="tel" id="nN" inputmode="tel" placeholder="e.g. 9198XXXXXXXX" autocomplete="off"><div class="err" id="nE"></div></div><div id="nL"><div class="note">Loading…</div></div>', '<button class="btn sm" id="nGo">Chat</button>');
    var go = function () { var p = o.querySelector('#nN').value.trim(); if (!p) return; req('POST', 'convs', { phone: p }).then(function (j) { closeOv(); return loadConvs().then(function () { return openConv(j.id); }); }).catch(function (e) { o.querySelector('#nE').textContent = e.message; }); };
    o.querySelector('#nGo').onclick = go; o.querySelector('#nN').onkeydown = function (e) { if (e.key === 'Enter') go(); }; o.querySelector('#nN').focus();
    (people ? Promise.resolve(people) : req('GET', 'contacts')).then(function (p) {
      people = p; var L = o.querySelector('#nL'); if (!L) return; var h = '';
      if (p.sites.length) h += '<div class="sec">Offices</div>' + p.sites.map(function (s) { return '<div class="it" data-site="' + esc(s.key) + '">' + avHtml({ name: s.title, site: true }) + '<div class="tx"><div class="nm">' + esc(s.title) + '</div><div class="l2"><span class="ls">' + esc(s.subtitle || 'Questions and appointments') + '</span></div></div></div>'; }).join('');
      if (p.colleagues.length) h += '<div class="sec">Your office</div>' + p.colleagues.map(function (c) { return '<div class="it" data-uid="' + c.id + '">' + avHtml(c) + '<div class="tx"><div class="nm">' + esc(c.name) + '</div><div class="l2"><span class="ls">' + esc(c.about || c.role || '') + '</span></div></div></div>'; }).join('');
      var known = convs.filter(function (c) { return c.kind === 'direct'; });
      if (known.length) h += '<div class="sec">People you chat with</div>' + known.map(function (c) { return '<div class="it" data-cid="' + c.id + '">' + avHtml(c.with) + '<div class="tx"><div class="nm">' + esc(c.with.name) + '</div><div class="l2"><span class="ls">' + esc(c.with.phone ? '+' + c.with.phone : '') + '</span></div></div></div>'; }).join('');
      L.innerHTML = h || '<div class="note">Anyone on Sampark: type their mobile number above.</div>';
      each(L.querySelectorAll('[data-site]'), function (x) { x.onclick = function () { openSite(x.dataset.site); }; });
      each(L.querySelectorAll('[data-cid]'), function (x) { x.onclick = function () { closeOv(); openConv(+x.dataset.cid); }; });
      each(L.querySelectorAll('[data-uid]'), function (x) { x.onclick = function () { req('POST', 'convs', { user_id: +x.dataset.uid }).then(function (j) { closeOv(); return loadConvs().then(function () { return openConv(j.id); }); }).catch(oops); }; });
    }).catch(function () {});
  }
  function profile() {
    var o = sheet('Profile', '<div class="pad"><div style="text-align:center"><div id="pAv"></div><p style="margin-top:10px"><button class="btn ghost sm" id="pPh">Change photo</button> <button class="btn ghost sm' + (me.photo ? '' : ' hide') + '" id="pRm">Remove</button></p></div><label>Your name</label><input type="text" id="pN" maxlength="80"><label>About</label><input type="text" id="pA" maxlength="140" placeholder="A line about you"><label>Mobile number</label><div>' + esc(me.phone ? '+' + me.phone : 'Not set') + '</div><div class="err" id="pE" style="margin-top:8px"></div></div>', '<button class="btn sm" id="pS">Save</button>');
    var av = function () { o.querySelector('#pAv').innerHTML = avHtml(me, 'big'); o.querySelector('#pRm').classList.toggle('hide', !me.photo); };
    av(); o.querySelector('#pN').value = me.name || ''; o.querySelector('#pA').value = me.about || '';
    o.querySelector('#pS').onclick = function () { req('PUT', 'me', { name: o.querySelector('#pN').value, about: o.querySelector('#pA').value }).then(function (j) { me = j.user; drawMe(); closeOv(); toast('Profile saved'); }).catch(function (e) { o.querySelector('#pE').textContent = e.message; }); };
    o.querySelector('#pPh').onclick = function () { $('fme').onchange = function () { var f = $('fme').files[0]; $('fme').value = ''; if (!f) return; square(f, 192, 46000).then(function (b) { return req('PUT', 'me/photo', b, true); }).then(function (j) { me = j.user; drawMe(); av(); }).catch(function (e) { o.querySelector('#pE').textContent = e.message || 'Please choose a photo.'; }); }; $('fme').click(); };
    o.querySelector('#pRm').onclick = function () { req('DELETE', 'me/photo').then(function (j) { me = j.user; drawMe(); av(); }).catch(oops); };
  }
  function blockedList() {
    req('GET', 'blocks').then(function (l) {
      var o = sheet('Blocked contacts', l.length ? l.map(function (u) { return '<div class="pick"><div style="flex:1"><b>' + esc(u.name) + '</b><br><small>' + esc(u.phone ? '+' + u.phone : '') + '</small></div><button class="btn ghost sm" data-u="' + u.id + '">Unblock</button></div>'; }).join('') : '<div class="note">You have not blocked anyone. To block someone, open the chat and use its menu.</div>');
      each(o.querySelectorAll('[data-u]'), function (b) { b.onclick = function () { setBlock(+b.dataset.u, false).then(blockedList); }; });
    }).catch(oops);
  }
  function starredList() {
    req('GET', 'starred').then(function (l) {
      var o = sheet('Starred messages', l.length ? l.map(function (s) { return '<div class="hit" data-c="' + s.conv + '" data-m="' + s.id + '"><small>' + esc((s.sender === me.id ? 'You' : s.sender_name) + ' · ' + s.with + ' · ' + dayName(new Date(s.created)) + ', ' + hm(new Date(s.created))) + '</small>' + esc(s.text) + '</div>'; }).join('') : '<div class="note">No starred messages. Press and hold a message (or right-click it) and choose Star to keep it here.</div>');
      each(o.querySelectorAll('[data-c]'), function (x) { x.onclick = function () { closeOv(); (cur && cur.id === +x.dataset.c ? Promise.resolve() : openConv(+x.dataset.c)).then(function () { jumpTo(+x.dataset.m); }); }; });
    }).catch(oops);
  }
  function setBlock(uid, on) { return req('POST', 'blocks', { user_id: uid, on: on }).then(function (r) { convs.forEach(function (c) { if (c.kind === 'direct' && c.with && c.with.id === uid) c.with.blocked = r.blocked; }); if (cur && cur.with && cur.with.id === uid) { cur.with.blocked = r.blocked; head(); } toast(r.blocked ? 'Blocked. They cannot send you messages.' : 'Unblocked'); }).catch(oops); }

  // ---------- open a chat ----------
  function openConv(id, keep) {
    return req('GET', 'convs/' + id + '/msgs').then(function (j) {
      cur = j.conv; peer = j.peer || { delivered: 0, read: 0 }; loadedAt = Date.now(); $('main').classList.add('open');
      ['chh', 'msgs', 'comp'].forEach(function (x) { $(x).classList.remove('hide'); }); $('welcome').classList.add('hide'); $('rec').classList.add('hide');
      if (!keep) { clearBar(); closeSearch(); $('emo').classList.add('hide'); $('ta').value = draft(id) || ''; grow(); }
      head();
      M = j.msgs.concat(pend.filter(function (p) { return p.conv === id; }).map(pendMsg)).concat(Object.keys(fq).filter(function (k) { return fq[k].conv === id && !j.msgs.some(function (x) { return x.cid === k; }); }).map(function (k) { return fq[k].m; }));
      stars = {}; (j.stars || []).forEach(function (x) { stars[x] = 1; }); if (!keep) sel = null; drawSel();
      firstId = j.msgs.length ? j.msgs[0].id : 0; more = !!j.more; loadingOld = false;
      paint(); scrollEnd(); markRead();
      var c = convs.find(function (x) { return x.id === id; }); if (c) c.unread = 0; renderList(); title(); sendBtn();
      if (innerWidth > 760 && !keep) $('ta').focus();
    }).catch(oops);
  }
  function statusLine() {
    var w = cur.with || {};
    if (typingIn[cur.id]) return 'typing…';
    if (cur.inbox) return 'Website chat · ' + (w.siteTitle || '') + (w.online ? ' · online' : '');
    if (cur.kind === 'site') return cur.bot ? 'Assistant replies first; the office follows up' : 'Office';
    if (w.blocked) return 'Blocked';
    return w.online ? 'online' : w.last_seen ? lastSeen(w.last_seen) : (w.phone ? '+' + w.phone : '');
  }
  function head() {
    var w = cur.with || {};
    $('cav').outerHTML = avHtml(w, 'sm').replace('<div class="', '<div id="cav" class="');
    $('cnm').textContent = w.name || ''; $('cst').textContent = statusLine();
    $('cact').innerHTML = cur.inbox ? '<button class="btn sm" id="tgl" style="background:rgba(255,255,255,.18)">' + (cur.bot ? 'Take over' : 'Hand back to assistant') + '</button>' : '';
    if (cur.inbox) $('tgl').onclick = function () { req('POST', 'convs/' + cur.id + '/bot', { on: !cur.bot }).then(function () { cur.bot = !cur.bot; head(); loadConvs(); }).catch(oops); };
    var blockedBar = cur.kind === 'direct' && w.blocked;
    $('ta').disabled = !!blockedBar; $('ta').placeholder = blockedBar ? 'You blocked this contact. Unblock to send a message.' : 'Type a message';
  }
  $('back').onclick = function () { saveDraft(); stopPlay(); sel = null; drawSel(); $('main').classList.remove('open'); cur = null; M = []; renderList(); };
  $('chTx').onclick = function () { if (cur) contactInfo(); };
  $('cmBtn').onclick = function (e) {
    if (!cur) return; var r = e.currentTarget.getBoundingClientRect(), w = cur.with || {}, id = cur.id;
    menu(r.right - 200, r.bottom + 4, [['Contact info', contactInfo], ['Search', openSearch], [cur.muted ? 'Unmute' : 'Mute', function () { muteAsk(id, cur.muted); }], [cur.pinned ? 'Unpin chat' : 'Pin chat', function () { setPref(id, { pinned: !cur.pinned }); }], [cur.archived ? 'Unarchive chat' : 'Archive chat', function () { setPref(id, { archived: !cur.archived }); }],
      ['Select messages', function () { sel = {}; drawSel(); }],
      ['Clear chat', function () { ask('Clear this chat?', 'All messages in this chat will be removed for you. ' + (w.name || 'The other person') + ' keeps their copy.', 'Clear chat', function () { req('POST', 'convs/' + id + '/clear', {}).then(function () { if (cur && cur.id === id) { M = M.filter(function (m) { return m.pending; }); more = false; stars = {}; repaint(); } loadConvs(); toast('Chat cleared'); }).catch(oops); }, true); }, 1],
      cur.kind === 'direct' && w.id ? [w.blocked ? 'Unblock' : 'Block', function () { if (w.blocked) setBlock(w.id, false); else ask('Block ' + w.name + '?', 'Blocked contacts cannot send you messages and do not see when you are online. They are not told.', 'Block', function () { setBlock(w.id, true); }, true); }, !w.blocked] : null]);
  };
  function contactInfo() {
    var w = cur.with || {};
    sheet('Contact info', '<div class="pad" style="text-align:center">' + avHtml(w, 'big') + '<h2 style="margin-top:12px;font-weight:500">' + esc(w.name) + '</h2><p style="color:var(--mute)">' + esc(w.phone ? '+' + w.phone : cur.kind === 'site' ? (cur.inbox ? 'Website visitor' : 'Office') : '') + '</p><p style="color:var(--mute);font-size:13px;margin-top:4px">' + esc(cur.kind === 'direct' ? (w.online ? 'online' : lastSeen(w.last_seen)) : '') + '</p></div>' + (w.about ? '<div class="pad" style="border-top:8px solid var(--bg)"><label style="margin-top:0">About</label><div>' + esc(w.about) + '</div></div>' : ''));
  }

  // ---------- drawing messages ----------
  function linkify(t) {
    return esc(t).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, function (u) { return '<a href="' + u + '" target="_blank" rel="noopener noreferrer nofollow">' + u + '</a>'; });
  }
  function stOf(m) { if (m.pending) return -1; if (m.hold) return 0; return m.id <= peer.read ? 2 : m.id <= peer.delivered ? 1 : 0; }
  function content(m) {
    var f = m.file, meta = m.meta || {}, cap = meta.cap ? '<div>' + linkify(meta.cap) + '</div>' : '';
    if (m.deleted) return '<span class="gone">' + (m.sender === me.id ? 'You deleted this message' : 'This message was deleted') + '</span>';
    if (m.type === 'booking') return '<a class="book" target="_blank" rel="noopener" href="' + esc(meta.url) + '">' + esc(m.body) + '</a>';
    if (m.type === 'contact') return '<div class="cardm"><div class="row">' + avHtml({ name: meta.name }, 'sm') + '<div><b>' + esc(meta.name) + '</b><br><small>+' + esc(meta.phone) + '</small></div></div><div class="act"><button type="button" data-chat="' + esc(meta.phone) + '">Message</button></div></div>';
    if (m.type === 'location') { var ll = (+meta.lat).toFixed(5) + ',' + (+meta.lng).toFixed(5); return '<div class="cardm"><div class="row"><span style="font-size:26px">📍</span><div><b>Location</b><br><small>' + esc(ll) + '</small></div></div><div class="act"><a target="_blank" rel="noopener noreferrer" href="https://maps.google.com/?q=' + encodeURIComponent(ll) + '">Open in maps</a></div></div>'; }
    if (m.type === 'file' && f) {
      var url = f.url ? fileUrl(f.url) : f.local || null, pg = m.pending ? '<span class="pg">' + esc(m.note || 'Sending…') + '</span>' : '';
      if (!url && !m.pending) return '<div class="doc"><span class="di">—</span><span class="dn">' + esc(f.name) + '<small>No longer available</small></span></div>';
      if (meta.voice || /^audio\//.test(f.mime)) return '<div class="vn">' + (url && !m.pending ? '<button type="button" class="vp" data-play aria-label="Play">' + ic(playing === m.id && !player.paused ? 'pause' : 'play', 1) + '</button><input type="range" class="vr" min="0" max="1000" value="0" aria-label="Position"><small class="vt">' + durTxt(meta.dur || 0) + '</small>' : ic('mic') + '<span>' + esc(m.note || 'Sending…') + '</span>' + (meta.dur ? '<small>' + durTxt(meta.dur) + '</small>' : '')) + '</div>' + cap;
      if (/^image\//.test(f.mime) && (meta.thumb || url)) return '<span class="ph" data-img="1"><img src="' + esc(meta.thumb || url) + '" alt="' + esc(f.name) + '" loading="lazy"' + (meta.w && meta.h ? ' style="aspect-ratio:' + (+meta.w) + '/' + (+meta.h) + '"' : '') + '>' + pg + '</span>' + cap;
      if (/^video\/(mp4|webm)/.test(f.mime) && url && !m.pending) return '<span class="ph" data-vid="1">' + (meta.thumb ? '<img src="' + esc(meta.thumb) + '" alt="">' : '<span style="display:block;height:150px;width:260px;background:#000"></span>') + '<span class="play">' + ic('play', 1) + '</span></span>' + cap;
      var ext = (String(f.name).match(/\.([a-z0-9]{1,5})$/i) || [])[1] || 'file';
      return '<' + (url && !m.pending ? 'a href="' + esc(url) + '?dl=1"' : 'div') + ' class="doc"><span class="di">' + esc(ext) + '</span><span class="dn">' + esc(f.name) + '<small>' + (m.pending ? esc(m.note || 'Sending…') : sizeTxt(f.size)) + '</small></span>' + (m.pending ? '' : '<span class="mini" style="width:20px;height:20px">' + ic('dl') + '</span>') + '</' + (url && !m.pending ? 'a' : 'div') + '>' + cap;
    }
    return linkify(m.body || '');
  }
  function rowEl(m) {
    if (m.type === 'system') { var s = document.createElement('div'); s.className = 'sys'; s.dataset.id = m.id; s.innerHTML = '<span>' + esc(m.body) + '</span>'; return s; }
    var mine = m.sender === me.id, r = document.createElement('div'); r.className = 'r' + (mine ? ' me' : '') + (sel && m.id && sel[m.id] ? ' sel' : ''); r.dataset.id = m.id || ''; if (m.cid) r.dataset.cid = m.cid; r.dataset.s = m.sender;
    var q = m.meta && m.meta.q && !m.deleted ? '<div class="qt" data-q="' + (+m.meta.q.id) + '"><b>' + esc(m.meta.q.sender === me.id ? 'You' : m.meta.q.name) + '</b>' + esc(m.meta.q.text) + '</div>' : '';
    var who = !mine && cur.kind === 'site' ? '<div class="who">' + esc(m.sender_name) + '</div>' : '';
    r.innerHTML = '<div class="bb">' + (m.deleted || m.pending ? '' : '<button class="mm" type="button" aria-label="Message menu">' + ic('down') + '</button>') + who + (m.fwd && !m.deleted ? '<div class="fw">' + ic('fwd', 1) + 'Forwarded</div>' : '') + q + content(m) +
      '<span class="mt">' + (m.id && stars[m.id] && !m.deleted ? '<i class="st" title="Starred">★</i>' : '') + (m.edited && !m.deleted ? 'edited ' : '') + esc(hm(new Date(m.created))) + (mine && !m.deleted ? tick(stOf(m)) : '') + '</span></div>';
    return r;
  }
  function paint() {
    var box = $('msgs'), frag = document.createDocumentFragment(), lastDay = '', lastS = null;
    M.forEach(function (m) {
      var d = new Date(m.created), k = dayKey(d);
      if (k !== lastDay) { var dv = document.createElement('div'); dv.className = 'day'; dv.innerHTML = '<span>' + esc(dayName(d)) + '</span>'; frag.appendChild(dv); lastDay = k; lastS = null; }
      var el = rowEl(m); if (m.type === 'system') lastS = null; else { if (lastS !== m.sender) el.classList.add('first'); lastS = m.sender; }
      frag.appendChild(el);
    });
    box.innerHTML = ''; box.appendChild(frag);
  }
  var nearEnd = function () { var b = $('msgs'); return b.scrollHeight - b.scrollTop - b.clientHeight < 140; };
  function scrollEnd() { var m = $('msgs'); m.scrollTop = m.scrollHeight; $('toEnd').classList.add('hide'); }
  function repaint(stick) { var b = $('msgs'), top = b.scrollTop, end = stick || nearEnd(); paint(); if (end) scrollEnd(); else b.scrollTop = top; }
  function refreshTicks() { each($('msgs').querySelectorAll('.r.me'), function (r) { var m = M.find(function (x) { return String(x.id) === r.dataset.id; }), t = r.querySelector('.tk'); if (m && t && !m.pending) t.outerHTML = tick(stOf(m)); }); }
  // add or replace one message (an own message first shown as "waiting" is replaced by the real one through its client id)
  function upsert(m) {
    var i = M.findIndex(function (x) { return (m.id && x.id === m.id) || (m.cid && x.cid === m.cid); });
    if (i >= 0) M[i] = m; else { var j = M.length; while (j > 0 && M[j - 1].pending && !m.pending) j--; M.splice(j, 0, m); }
    if (m.cid && !m.pending) { dropPend(m.cid); if (fq[m.cid]) fdel(m.cid); }
  }
  $('toEnd').onclick = scrollEnd;
  $('msgs').addEventListener('scroll', function () {
    $('toEnd').classList.toggle('hide', nearEnd());
    if (!cur || !more || loadingOld || $('msgs').scrollTop > 80) return;
    olderPage();
  });
  function olderPage() {
    if (!cur || !more || loadingOld) return Promise.resolve(false);
    loadingOld = true; var box = $('msgs'), h = box.scrollHeight, id = cur.id;
    return req('GET', 'convs/' + id + '/msgs?before=' + firstId).then(function (j) {
      if (!cur || cur.id !== id) return false;
      M = j.msgs.concat(M); firstId = j.msgs.length ? j.msgs[0].id : firstId; more = !!j.more && j.msgs.length > 0;
      paint(); box.scrollTop = box.scrollHeight - h + box.scrollTop; loadingOld = false; return j.msgs.length > 0;
    }).catch(function () { loadingOld = false; return false; });
  }
  function markRead() { if (!cur || document.hidden) return; var last = 0; M.forEach(function (m) { if (m.id && m.id > last) last = m.id; }); if (last) req('POST', 'convs/' + cur.id + '/read', { last: last }).catch(function () {}); }
  async function jumpTo(id) {
    var find = function () { return $('msgs').querySelector('.r[data-id="' + id + '"]'); }, el = find(), n = 0;
    while (!el && more && n++ < 40) { await olderPage(); el = find(); }
    if (!el) return toast('This message is not available.');
    el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(function () { el.classList.remove('flash'); }, 1700);
  }

  // clicks inside the message area
  $('msgs').addEventListener('click', function (e) {
    var t = e.target, r = t.closest('.r'); if (!r) return; var m = M.find(function (x) { return String(x.id) === r.dataset.id || (x.cid && x.cid === r.dataset.cid); }); if (!m) return;
    if (sel) { e.preventDefault(); return toggleSel(m); }
    if (t.closest('.mm')) { var b = t.closest('.mm').getBoundingClientRect(); return msgMenu(m, b.left, b.bottom); }
    if (t.closest('[data-play]')) return play(m);
    if (t.closest('.qt')) return jumpTo(+t.closest('.qt').dataset.q);
    if (t.closest('[data-chat]')) return startByPhone(t.closest('[data-chat]').dataset.chat);
    if (t.closest('[data-img]') && m.file && m.file.url) return lightbox(m);
    var v = t.closest('[data-vid]'); if (v && m.file && m.file.url) { v.removeAttribute('data-vid'); v.innerHTML = '<video controls autoplay playsinline src="' + esc(fileUrl(m.file.url)) + '"></video>'; }
  });
  $('msgs').addEventListener('contextmenu', function (e) { var r = e.target.closest('.r'); if (!r || e.target.closest('a,audio,video')) return; var m = M.find(function (x) { return String(x.id) === r.dataset.id; }); if (!m || m.pending || m.deleted) return; e.preventDefault(); if (sel) return toggleSel(m); msgMenu(m, e.clientX, e.clientY); });
  (function () { var t = null, sx = 0, sy = 0, box = $('msgs');
    box.addEventListener('touchstart', function (e) { var r = e.target.closest('.r'); if (!r || e.target.closest('audio,video')) return; var p = e.touches[0]; sx = p.clientX; sy = p.clientY; t = setTimeout(function () { t = null; var m = M.find(function (x) { return String(x.id) === r.dataset.id; }); if (m && !m.pending && !m.deleted) { box.dataset.lp = '1'; if (sel) toggleSel(m); else msgMenu(m, sx, sy); } }, 520); }, { passive: true });
    box.addEventListener('touchmove', function (e) { var p = e.touches[0]; if (t && (Math.abs(p.clientX - sx) > 10 || Math.abs(p.clientY - sy) > 10)) { clearTimeout(t); t = null; } }, { passive: true });
    box.addEventListener('touchend', function (e) { if (t) { clearTimeout(t); t = null; } if (box.dataset.lp) { delete box.dataset.lp; e.preventDefault(); } });
  })();
  function msgMenu(m, x, y) {
    var mine = m.sender === me.id, age = Date.now() - Date.parse(m.created), canWrite = !(cur.kind === 'direct' && cur.with && cur.with.blocked);
    menu(x, y, [canWrite ? ['Reply', function () { setReply(m); }] : null,
      me.kind !== 'guest' && ['text', 'file', 'contact', 'location'].indexOf(m.type) >= 0 && !(m.file && !m.file.url) ? ['Forward', function () { forward([m]); }] : null,
      me.kind !== 'guest' ? [stars[m.id] ? 'Unstar' : 'Star', function () { star([m], !stars[m.id]); }] : null,
      ['Select', function () { sel = {}; toggleSel(m); }],
      m.type === 'text' ? ['Copy', function () { copy(m.body); }] : null,
      m.file && m.file.url ? ['Download', function () { var a = document.createElement('a'); a.href = fileUrl(m.file.url) + '?dl=1'; a.download = m.file.name; document.body.appendChild(a); a.click(); a.remove(); }] : null,
      mine && m.type === 'text' && age < 15 * 60000 ? ['Edit', function () { setEdit(m); }] : null,
      ['Delete for me', function () { del(m, false); }, 1],
      mine && age < 60 * 60000 ? ['Delete for everyone', function () { ask('Delete for everyone?', 'The message will be removed for you and for ' + (cur.with && cur.with.name || 'the other person') + '. They will see that a message was deleted.', 'Delete', function () { del(m, true); }, true); }, 1] : null]);
  }
  function copy(t) { (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('Copied'); }).catch(function () { var a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); try { document.execCommand('copy'); toast('Copied'); } catch (e) { /* not allowed */ } a.remove(); }); }
  function del(m, all) {
    req('POST', 'convs/' + cur.id + '/msgs/' + m.id + '/delete', { all: all }).then(function () {
      if (all) { m.deleted = true; m.body = ''; m.file = null; m.meta = null; } else M = M.filter(function (x) { return x !== m; });
      repaint(); loadConvs().catch(function () {});
    }).catch(oops);
  }
  function forward(list) {
    list = list.filter(function (m) { return m.id && !m.deleted && ['text', 'file', 'contact', 'location'].indexOf(m.type) >= 0 && !(m.file && !m.file.url); });
    if (!list.length) return toast('These messages cannot be forwarded.'); if (list.length > 20) return toast('Up to 20 messages can be forwarded at a time.');
    var chats = convs.filter(function (c) { return !(c.kind === 'direct' && c.with && c.with.blocked); });
    var o = sheet('Forward ' + (list.length > 1 ? list.length + ' messages' : 'message') + ' to…', chats.map(function (c) { return '<label class="pick" style="margin:0;font-size:15px;color:var(--ink)"><input type="checkbox" value="' + c.id + '">' + avHtml(c.with, 'sm') + '<span>' + esc(c.with.name) + '</span></label>'; }).join('') || '<div class="note">No chats yet.</div>', '<span style="flex:1;font-size:13px;color:var(--mute)">Up to 5 chats</span><button class="btn sm" id="fGo">Forward</button>');
    o.querySelector('#fGo').onclick = function () {
      var to = []; each(o.querySelectorAll('input:checked'), function (x) { to.push(+x.value); }); if (!to.length) return; if (to.length > 5) return toast('Choose up to 5 chats.');
      req('POST', 'forward', { ids: list.map(function (m) { return m.id; }), to: to }).then(function () { closeOv(); sel = null; drawSel(); toast('Forwarded'); if (to.length === 1 && to[0] !== cur.id) openConv(to[0]); else { repaint(); loadConvs(); } }).catch(oops);
    };
  }
  // ---------- choosing several messages ----------
  function chosen() { return M.filter(function (m) { return m.id && sel && sel[m.id]; }); }
  function toggleSel(m) { if (!sel || !m.id || m.pending || m.type === 'system') return; if (sel[m.id]) delete sel[m.id]; else sel[m.id] = 1; var r = $('msgs').querySelector('.r[data-id="' + m.id + '"]'); if (r) r.classList.toggle('sel', !!sel[m.id]); drawSel(); }
  function drawSel() {
    var b = $('selbar'); $('main').classList.toggle('selecting', !!sel); if (!sel) { b.classList.add('hide'); each($('msgs').querySelectorAll('.r.sel'), function (r) { r.classList.remove('sel'); }); return; }
    var n = Object.keys(sel).length; b.classList.remove('hide');
    b.innerHTML = '<button class="ib" data-a="x" aria-label="Cancel">' + ic('x') + '</button><b>' + n + ' selected</b>' + (me.kind !== 'guest' ? '<button class="ib" data-a="star" title="Star" aria-label="Star">' + ic('star') + '</button><button class="ib" data-a="fwd" title="Forward" aria-label="Forward">' + ic('fwd', 1) + '</button>' : '') + '<button class="ib" data-a="del" title="Delete for me" aria-label="Delete for me">' + ic('bin') + '</button>';
    each(b.querySelectorAll('[data-a]'), function (x) { x.onclick = function () {
      var a = x.dataset.a, list = chosen(); if (a === 'x') { sel = null; return drawSel(); } if (!list.length) return toast('Tap the messages to choose them.');
      if (a === 'fwd') return forward(list);
      if (a === 'star') return star(list.filter(function (m) { return !m.deleted; }), true).then(function () { sel = null; drawSel(); });
      ask('Delete ' + list.length + (list.length > 1 ? ' messages' : ' message') + ' for me?', 'They will be removed from this device and your other devices. The other person keeps their copy.', 'Delete for me', function () {
        if (list.length > 100) return toast('Up to 100 messages at a time.');
        req('POST', 'convs/' + cur.id + '/hide', { ids: list.map(function (m) { return m.id; }) }).then(function () { M = M.filter(function (m) { return list.indexOf(m) < 0; }); sel = null; drawSel(); repaint(); loadConvs().catch(function () {}); }).catch(oops);
      }, true);
    }; });
  }
  function star(list, on) {
    var id = cur.id;
    return Promise.all(list.map(function (m) { return req('POST', 'convs/' + id + '/msgs/' + m.id + '/star', { on: on }).then(function () { if (on) stars[m.id] = 1; else delete stars[m.id]; }); })).then(function () { repaint(); toast(on ? 'Starred' : 'Removed from starred'); }).catch(function (e) { repaint(); oops(e); });
  }
  // ---------- voice notes and sound files: one small player ----------
  var player = new Audio(), playing = 0;
  function vnEl() { return playing ? $('msgs').querySelector('.r[data-id="' + playing + '"] .vn') : null; }
  function vnDraw() {
    var el = vnEl(); if (!el) return; var m = M.find(function (x) { return x.id === playing; }), d = isFinite(player.duration) && player.duration ? player.duration : (m && m.meta && m.meta.dur) || 0;
    var b = el.querySelector('.vp'), r = el.querySelector('.vr'), t = el.querySelector('.vt');
    if (b) b.innerHTML = ic(player.paused ? 'play' : 'pause', 1); if (r && d && !r.dataset.drag) r.value = Math.min(1000, Math.round(player.currentTime / d * 1000)); if (t) t.textContent = durTxt(player.paused && !player.currentTime ? d : player.currentTime);
  }
  function stopPlay() { if (!playing) return; try { player.pause(); } catch (e) { /* nothing playing */ } var el = vnEl(), old = playing; playing = 0; if (el) { var m = M.find(function (x) { return x.id === old; }); el.querySelector('.vp').innerHTML = ic('play', 1); el.querySelector('.vr').value = 0; el.querySelector('.vt').textContent = durTxt((m && m.meta && m.meta.dur) || 0); } }
  function play(m) {
    if (playing === m.id) { if (player.paused) player.play().catch(function () {}); else player.pause(); return; }
    stopPlay(); playing = m.id; player.src = fileUrl(m.file.url);
    player.play().catch(function () { if (playing === m.id) { stopPlay(); toast('This recording cannot be played on this device. Use Download from the message menu.'); } });
  }
  ['timeupdate', 'play', 'pause', 'loadedmetadata'].forEach(function (ev) { player.addEventListener(ev, vnDraw); });
  player.addEventListener('ended', stopPlay);
  $('msgs').addEventListener('input', function (e) { var r = e.target.closest && e.target.closest('.vr'); if (!r) return; var row = r.closest('.r'), m = M.find(function (x) { return String(x.id) === row.dataset.id; }); if (!m || playing !== m.id) { r.value = 0; return; } var d = isFinite(player.duration) && player.duration ? player.duration : (m.meta && m.meta.dur) || 0; if (d) { try { player.currentTime = r.value / 1000 * d; } catch (x) { /* cannot seek in this recording */ } } });
  function lightbox(m) {
    closeOv(); var d = document.createElement('div'); d.id = 'lbx', d.setAttribute('role', 'dialog');
    d.innerHTML = '<header><button class="ib" data-x aria-label="Close">' + ic('x') + '</button><div><b>' + esc(m.sender === me.id ? 'You' : m.sender_name) + '</b><small>' + esc(dayName(new Date(m.created)) + ', ' + hm(new Date(m.created))) + '</small></div><a class="ib" title="Download" aria-label="Download" href="' + esc(fileUrl(m.file.url)) + '?dl=1">' + ic('dl') + '</a></header><div class="im"><img alt="' + esc(m.file.name) + '" src="' + esc(fileUrl(m.file.url)) + '"></div>' + (m.meta && m.meta.cap ? '<div class="cap">' + esc(m.meta.cap) + '</div>' : '');
    d.onclick = function (e) { if (e.target === d || e.target.classList.contains('im') || e.target.closest('[data-x]')) closeOv(); };
    document.body.appendChild(d);
  }

  // ---------- writing ----------
  var draft = function (id) { try { return sessionStorage.getItem('sampark_d_' + id); } catch (e) { return ''; } };
  function saveDraft() { if (!cur || editing) return; try { var v = $('ta').value; if (v.trim()) sessionStorage.setItem('sampark_d_' + cur.id, v); else sessionStorage.removeItem('sampark_d_' + cur.id); } catch (e) { /* private mode */ } }
  function grow() { var t = $('ta'); t.style.height = 'auto'; t.style.height = Math.min(130, t.scrollHeight) + 'px'; }
  function sendBtn() { var has = $('ta').value.trim().length > 0, mic = !has && !editing && canRecord(); $('send').innerHTML = mic ? ic('mic') : ic('send', 1); $('send').title = mic ? 'Record a voice note' : editing ? 'Save' : 'Send'; $('send').dataset.mic = mic ? '1' : ''; }
  function clearBar() { reply = null; if (editing) { editing = null; $('ta').value = ''; grow(); } $('bar').classList.add('hide'); $('bar').innerHTML = ''; sendBtn(); }
  function showBar(label, text) { var b = $('bar'); b.classList.remove('hide'); b.innerHTML = '<div class="qt"><b>' + esc(label) + '</b>' + esc(text) + '</div><button class="ib" aria-label="Cancel">' + ic('x') + '</button>'; b.querySelector('button').onclick = clearBar; $('ta').focus(); }
  function previewOf(m) { if (m.type === 'file') return (m.meta && m.meta.voice ? 'Voice message' : /^image\//.test(m.file && m.file.mime || '') ? 'Photo' : (m.file && m.file.name) || 'File') + (m.meta && m.meta.cap ? ' · ' + m.meta.cap : ''); if (m.type === 'contact') return 'Contact: ' + m.body; if (m.type === 'location') return 'Location'; return String(m.body || '').slice(0, 140); }
  function setReply(m) { if (editing) clearBar(); reply = m; showBar(m.sender === me.id ? 'You' : m.sender_name, previewOf(m)); }
  function setEdit(m) { reply = null; editing = m; $('ta').value = m.body; grow(); showBar('Edit message', m.body.slice(0, 140)); sendBtn(); }
  var newCid = function () { var a = new Uint8Array(12); crypto.getRandomValues(a); return 'c' + Array.prototype.map.call(a, function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); };
  function pendMsg(p) { return { cid: p.cid, pending: true, sender: me.id, type: 'text', body: p.text, created: p.created, meta: p.q ? { q: p.q } : null }; }
  function savePend() { try { localStorage.setItem('sampark_q_' + me.id, JSON.stringify(pend.slice(-200))); } catch (e) { /* private mode */ } }
  function dropPend(cid) { var n = pend.length; pend = pend.filter(function (p) { return p.cid !== cid; }); if (pend.length !== n) savePend(); }
  function askNotify() { if (asked) return; asked = true; try { if ('Notification' in window && Notification.permission === 'default') { var p = Notification.requestPermission(function () { pushOn(); }); if (p && p.then) p.then(pushOn, function () {}); } } catch (e) { /* not available */ } }
  function send() {
    var t = $('ta').value.trim(); if (!cur) return;
    if (editing) { var m = editing; if (!t || t === m.body) return clearBar(); return req('PUT', 'convs/' + cur.id + '/msgs/' + m.id, { text: t }).then(function (r) { upsert(r); clearBar(); repaint(); loadConvs().catch(function () {}); }).catch(oops); }
    if (!t) return; askNotify();
    var p = { cid: newCid(), conv: cur.id, text: t, created: new Date().toISOString() };
    if (reply) { p.reply_to = reply.id; p.q = { id: reply.id, sender: reply.sender, name: reply.sender_name, text: previewOf(reply) }; }
    pend.push(p); savePend(); upsert(pendMsg(p)); repaint(true);
    $('ta').value = ''; grow(); clearBar(); try { sessionStorage.removeItem('sampark_d_' + cur.id); } catch (e) { /* private mode */ }
    flush();
  }
  // the waiting list: sent in order; whatever could not go is kept (also across a reload) and goes when the connection is back
  var flushing = false;
  async function flush() {
    if (flushing || !tok) return; flushing = true;
    try {
      while (pend.length) {
        var p = pend[0], r;
        try { r = await req('POST', 'convs/' + p.conv + '/msgs', { text: p.text, cid: p.cid, reply_to: p.reply_to }); }
        catch (e) { if (e.status && e.status !== 429 && e.status < 500) { dropPend(p.cid); if (cur && cur.id === p.conv) { M = M.filter(function (x) { return x.cid !== p.cid; }); repaint(); } toast(e.message); continue; } break; }
        dropPend(p.cid); if (cur && cur.id === p.conv) { upsert(r); repaint(); }
      }
    } finally { flushing = false; }
    if (!pend.length) loadConvs().catch(function () {});
  }
  setInterval(function () { if (pend.length) flush(); }, 5000);
  window.addEventListener('online', flush);
  $('send').onclick = function () { if ($('send').dataset.mic) startRec(); else send(); };
  $('ta').onkeydown = function (e) { if (e.key === 'Enter' && !e.shiftKey && innerWidth > 760 && !e.isComposing) { e.preventDefault(); send(); } };
  var lastTyping = 0;
  $('ta').oninput = function () { grow(); sendBtn(); if (cur && !editing && Date.now() - lastTyping > 3000) { lastTyping = Date.now(); req('POST', 'convs/' + cur.id + '/typing').catch(function () {}); } };

  // emoji (own small set)
  var EMO = '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😋 😛 😜 🤪 🤨 🧐 🤓 😎 🥳 😏 😒 😞 😔 😟 😕 🙁 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤯 😳 🥵 🥶 😱 😨 😰 😥 😓 🤗 🤔 🤭 🤫 😶 😐 😑 😬 🙄 😯 😲 🥱 😴 🤤 😷 🤒 🤕 🤢 🤧 😇 🤠 👍 👎 👌 ✌️ 🤞 🤝 🙏 👏 🙌 👋 🤙 💪 ☝️ 👉 👈 👆 👇 ✍️ ❤️ 🧡 💛 💚 💙 💜 🖤 💔 ❣️ 💯 ✅ ❌ ⭐ 🌟 🔥 🎉 🎊 🎁 🎂 🌹 🌺 🌸 🪔 🕉️ ☀️ 🌙 ⏰ 📅 📌 📎 📄 📁 📞 📱 💻 ✉️ 🏛️ ⚖️ 📜 🖊️ 💼 🏠 🚗 ✈️ 🚆 ☕ 🍵 🍽️ 💰 🪙 🇮🇳'.split(' ');
  $('emoBtn').onclick = function () {
    var e = $('emo'); if (!e.firstChild) { e.innerHTML = EMO.map(function (x) { return '<button type="button">' + x + '</button>'; }).join(''); e.onclick = function (ev) { var b = ev.target.closest('button'); if (!b) return; var t = $('ta'), s = t.selectionStart || t.value.length, en = t.selectionEnd || t.value.length; t.value = t.value.slice(0, s) + b.textContent + t.value.slice(en); t.selectionStart = t.selectionEnd = s + b.textContent.length; grow(); sendBtn(); if (innerWidth > 760) t.focus(); }; }
    e.classList.toggle('hide');
  };

  // ---------- files ----------
  function imgFrom(file) { return new Promise(function (ok, no) { var u = URL.createObjectURL(file), i = new Image(); i.onload = function () { ok(i); }; i.onerror = function () { URL.revokeObjectURL(u); no(new Error('not a picture')); }; i.src = u; }); }
  function shrink(img, max, q) { var s = Math.min(1, max / Math.max(img.naturalWidth || img.videoWidth, img.naturalHeight || img.videoHeight)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round((img.naturalWidth || img.videoWidth) * s)); c.height = Math.max(1, Math.round((img.naturalHeight || img.videoHeight) * s)); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q); }
  // small preview kept with the message, so the chat opens without fetching every photo
  async function thumbOf(file) {
    try {
      if (/^image\//.test(file.type)) { var i = await imgFrom(file), o = { w: i.naturalWidth, h: i.naturalHeight }; for (var q = 0.6, mx = 240; q > 0.2; q -= 0.150, mx -= 30) { o.thumb = shrink(i, mx, q); if (o.thumb.length < 15000) break; } URL.revokeObjectURL(i.src); if (o.thumb.length > 22000) delete o.thumb; return o; }
      if (/^video\/(mp4|webm)/.test(file.type)) return await new Promise(function (ok) { var v = document.createElement('video'), u = URL.createObjectURL(file), done = function (r) { URL.revokeObjectURL(u); ok(r || {}); }; var t = setTimeout(function () { done(); }, 4000); v.muted = true; v.preload = 'metadata'; v.onloadeddata = function () { try { v.currentTime = Math.min(1, (v.duration || 2) / 2); } catch (e) { done(); } }; v.onseeked = function () { clearTimeout(t); try { var th = shrink(v, 240, 0.500); done({ thumb: th.length < 22000 ? th : undefined, w: v.videoWidth, h: v.videoHeight, dur: v.duration }); } catch (e) { done(); } }; v.onerror = function () { clearTimeout(t); done(); }; v.src = u; });
    } catch (e) { /* no preview */ }
    return {};
  }
  // square photo for the profile (cut from the centre)
  async function square(file, side, maxBytes) {
    var i = await imgFrom(file), s = Math.min(i.naturalWidth, i.naturalHeight), c = document.createElement('canvas'); c.width = c.height = side;
    c.getContext('2d').drawImage(i, (i.naturalWidth - s) / 2, (i.naturalHeight - s) / 2, s, s, 0, 0, side, side); URL.revokeObjectURL(i.src);
    for (var q = 0.820; q > 0.3; q -= 0.120) { var b = await new Promise(function (ok) { c.toBlob(ok, 'image/jpeg', q); }); if (b && b.size <= maxBytes) return b; }
    throw new Error('Please choose a smaller photo.');
  }
  function pickFiles(files, voice) {
    files = Array.prototype.slice.call(files || []).filter(function (f) { return f && f.size; }); if (!files.length || !cur) return;
    if (files.some(function (f) { return f.size > 1024 * 1024 * 1024; })) return toast('Files up to 1 GB can be sent.');
    if (files.length > 20) return toast('Up to 20 files at a time.');
    if (voice) return queueFiles(files, '', voice);
    var o = sheet('Send ' + (files.length > 1 ? files.length + ' files' : 'file') + ' to ' + (cur.with.name || ''), '<div class="prev">' + files.map(function (f, i) { return '<div data-i="' + i + '">' + esc(f.name) + '</div>'; }).join('') + '</div><div class="pad" style="padding-top:0"><input type="text" id="capIn" maxlength="1000" placeholder="Add a caption (optional)"></div>', '<button class="btn ghost sm" data-no>Cancel</button><button class="btn sm" id="capGo">Send</button>');
    files.forEach(function (f, i) { if (/^image\//.test(f.type)) { var u = URL.createObjectURL(f), im = new Image(); im.onload = function () { var d = o.querySelector('[data-i="' + i + '"]'); if (d) { d.textContent = ''; d.appendChild(im); } }; im.src = u; } });
    var conv = cur.id, rp = reply, go = function () { var cap = o.querySelector('#capIn').value.trim(); closeOv(); clearBar(); queueFiles(files, cap, null, conv, rp); };
    o.querySelector('[data-no]').onclick = closeOv; o.querySelector('#capGo').onclick = go; o.querySelector('#capIn').onkeydown = function (e) { if (e.key === 'Enter') go(); }; o.querySelector('#capIn').focus();
  }
  // ---------- files waiting to go ----------
  // A picked file (up to 100 MB) is kept in the browser's own store until the server has all of it, so it survives a lost
  // connection, a reload or a closed app, and goes on from where it stopped. Larger files are sent only while the page stays open.
  var idb = null;
  function fdb() { if (!idb) idb = new Promise(function (ok, no) { try { var r = indexedDB.open('sampark_files', 1); r.onupgradeneeded = function () { r.result.createObjectStore('f', { keyPath: 'cid' }); }; r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); }; } catch (e) { no(e); } }); return idb; }
  function ftx(mode, fn) { return fdb().then(function (d) { return new Promise(function (ok, no) { var t = d.transaction('f', mode), q = fn(t.objectStore('f')); t.oncomplete = function () { ok(q && q.result); }; t.onerror = t.onabort = function () { no(t.error); }; }); }); }
  function fall() { return ftx('readonly', function (st) { return st.getAll(); }).then(function (l) { return l || []; }).catch(function () { return []; }); }
  function fdel(cid) { delete fq[cid]; return ftx('readwrite', function (st) { return st.delete(cid); }).catch(function () {}); }
  function fileMsg(r) {
    var m = { cid: r.cid, pending: true, sender: me.id, type: 'file', body: r.name, created: r.created, note: 'Waiting…', file: { name: r.name, mime: r.type || 'application/octet-stream', size: r.size, local: /^image\//.test(r.type) && r.file ? URL.createObjectURL(r.file) : null }, meta: {} };
    if (r.cap) m.meta.cap = r.cap; if (r.voice) { m.meta.voice = 1; m.meta.dur = r.dur; } if (r.q) m.meta.q = r.q; return m;
  }
  var upChain = Promise.resolve(), busy = {};
  function queueFiles(files, cap, voice, conv, rp) {
    conv = conv || cur.id; askNotify();
    files.forEach(function (f, i) {
      var r = { cid: newCid(), uid: me.id, conv: conv, file: f, name: f.name, type: f.type || '', size: f.size, created: new Date().toISOString(), cap: i === 0 && cap ? cap : '', voice: voice ? 1 : 0, dur: voice ? voice.dur : 0, replyTo: i === 0 && rp ? rp.id : null, q: i === 0 && rp ? { id: rp.id, sender: rp.sender, name: rp.sender_name, text: previewOf(rp) } : null };
      r.m = fileMsg(r); fq[r.cid] = r;
      if (f.size <= KEEP) { r.kept = true; ftx('readwrite', function (st) { return st.put({ cid: r.cid, uid: r.uid, conv: r.conv, file: r.file, name: r.name, type: r.type, size: r.size, created: r.created, cap: r.cap, voice: r.voice, dur: r.dur, replyTo: r.replyTo, q: r.q, kept: true }); }).catch(function () { r.kept = false; }); }
      if (cur && cur.id === conv) { upsert(r.m); repaint(true); }
      runFile(r);
    });
  }
  function runFile(r) { if (busy[r.cid]) return; busy[r.cid] = 1; upChain = upChain.then(function () { return upload(r); }).then(function () { delete busy[r.cid]; }, function () { delete busy[r.cid]; }); }
  function flushFiles() { Object.keys(fq).forEach(function (k) { if (fq[k].wait) { fq[k].wait = false; runFile(fq[k]); } else if (!busy[k]) runFile(fq[k]); }); }
  setInterval(function () { if (wsUp && Object.keys(fq).some(function (k) { return fq[k].wait; })) flushFiles(); }, 15000);
  window.addEventListener('online', flushFiles);
  function note(m, t) { m.note = t; var r = $('msgs').querySelector('[data-cid="' + m.cid + '"]'); if (!r) return; var p = r.querySelector('.pg') || r.querySelector('.doc small') || r.querySelector('.vn span'); if (p) p.textContent = t; }
  function dropFile(r, why) { var m = r.m; fdel(r.cid); M = M.filter(function (x) { return x !== m; }); if (cur && cur.id === r.conv) repaint(); if (why) toast('“' + r.name + '” was not sent: ' + why); }
  async function upload(r) {
    var f = r.file, m = r.m, conv = r.conv;
    try {
      var th = r.voice ? {} : await thumbOf(f);
      var u = await req('POST', 'convs/' + conv + '/uploads', { name: r.name, size: r.size, mime: r.type, cid: r.cid, caption: r.cap || undefined, thumb: th.thumb, w: th.w, h: th.h, voice: r.voice || undefined, dur: r.dur || th.dur, reply_to: r.replyTo || undefined });
      if (u.done) { fdel(r.cid); if (cur && cur.id === conv) openConv(conv, true); return; }   // it had already arrived
      var off = u.received || 0;
      while (off < r.size) {
        var part = f.slice(off, off + u.chunk), tries = 0;
        for (;;) {
          try {
            var x = await fetch(API + 'uploads/' + u.id + '?offset=' + off, { method: 'PUT', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/octet-stream' }, body: part });
            var j = await x.json().catch(function () { return {}; });
            if (x.status === 409 && j.received != null) { off = j.received; if (j.state && j.state !== 'open') off = r.size; break; }
            if (!x.ok) { var er = new Error(j.error || 'the server refused it (' + x.status + ')'); er.status = x.status; throw er; }
            off = j.received; break;
          } catch (e) {
            if ((e.status && e.status < 500 && e.status !== 429) || ++tries > (r.kept ? 3 : 10)) throw e;
            note(m, 'Connection interrupted, retrying…'); await sleep(1500 * tries);
            try { off = (await req('GET', 'uploads/' + u.id)).received; } catch (y) { /* try again */ }
          }
        }
        note(m, 'Sending ' + Math.floor(off * 100 / r.size) + '%');
      }
      fdel(r.cid); note(m, 'Saving…');   // the server has all of it; the finished message arrives over the live connection and replaces this one
      setTimeout(function () { if (M.indexOf(m) >= 0 && cur && cur.id === conv) openConv(conv, true); }, 20000);
    } catch (e) {
      if (e && e.status && e.status < 500 && e.status !== 429) return dropFile(r, e.message.replace(/\.$/, '') + '.');                       // the server said why
      if (r.kept) { r.wait = true; note(m, 'Waiting for connection'); return; }                                                         // kept on this device: goes by itself later
      dropFile(r, 'the connection was lost. A file over 100 MB is not kept waiting, please send it again.');
    }
  }
  $('att').onclick = function (e) {
    if (!cur || $('ta').disabled) return; var r = e.currentTarget.getBoundingClientRect();
    menu(r.left, r.top - 230, [['Document', function () { $('fi').click(); }], ['Photos and videos', function () { $('fimg').click(); }], ['Camera', function () { $('fcam').click(); }], me.kind !== 'guest' ? ['Location', shareLocation] : null, me.kind !== 'guest' ? ['Contact', shareContact] : null]);
  };
  ['fi', 'fimg', 'fcam'].forEach(function (id) { $(id).onchange = function () { var l = Array.prototype.slice.call($(id).files); $(id).value = ''; pickFiles(l); }; });
  $('ta').addEventListener('paste', function (e) { var fs = e.clipboardData && e.clipboardData.files; if (fs && fs.length) { e.preventDefault(); pickFiles(fs); } });
  var dragN = 0;
  document.addEventListener('dragenter', function (e) { if (cur && e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) { dragN++; document.body.classList.add('drop'); } });
  document.addEventListener('dragleave', function () { if (--dragN <= 0) { dragN = 0; document.body.classList.remove('drop'); } });
  document.addEventListener('dragover', function (e) { if (cur) e.preventDefault(); });
  document.addEventListener('drop', function (e) { dragN = 0; document.body.classList.remove('drop'); if (!cur || !e.dataTransfer || !e.dataTransfer.files.length) return; e.preventDefault(); if (!$('ta').disabled) pickFiles(e.dataTransfer.files); });
  function shareLocation() {
    if (!navigator.geolocation) return toast('Location is not available on this device.');
    var conv = cur.id; toast('Finding your location…');
    navigator.geolocation.getCurrentPosition(function (p) { ask('Send your location?', 'Your present location (' + p.coords.latitude.toFixed(4) + ', ' + p.coords.longitude.toFixed(4) + ') will be sent to ' + (cur && cur.with.name || 'this chat') + '.', 'Send', function () { req('POST', 'convs/' + conv + '/msgs', { type: 'location', lat: p.coords.latitude, lng: p.coords.longitude, cid: newCid() }).then(function (m) { if (cur && cur.id === conv) { upsert(m); repaint(true); } }).catch(oops); }); },
      function () { toast('Location was not allowed or could not be found.'); }, { enableHighAccuracy: true, timeout: 15000 });
  }
  function shareContact() {
    var conv = cur.id, o = sheet('Share a contact', '<div class="pad"><label style="margin-top:0">Name</label><input type="text" id="scN" maxlength="80"><label>Mobile number with country code</label><input type="tel" id="scP" inputmode="tel"><div class="err" id="scE" style="margin-top:8px"></div></div>', '<button class="btn sm" id="scGo">Send</button>');
    o.querySelector('#scGo').onclick = function () { req('POST', 'convs/' + conv + '/msgs', { type: 'contact', name: o.querySelector('#scN').value, phone: o.querySelector('#scP').value, cid: newCid() }).then(function (m) { closeOv(); if (cur && cur.id === conv) { upsert(m); repaint(true); } }).catch(function (e) { o.querySelector('#scE').textContent = e.message; }); };
    o.querySelector('#scN').focus();
  }

  // ---------- voice note ----------
  var rec = null;
  function canRecord() { return !!(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia); }
  function startRec() {
    if (rec || !cur || $('ta').disabled) return;
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      var types = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'], type = types.find(function (t) { return MediaRecorder.isTypeSupported(t); }) || '';
      var mr = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined), parts = [], t0 = Date.now(), conv = cur.id;
      rec = { mr: mr, send: false, timer: setInterval(function () { var s = (Date.now() - t0) / 1000; $('recT').textContent = durTxt(s); if (s > 900) stopRec(true); }, 300) };
      mr.ondataavailable = function (e) { if (e.data && e.data.size) parts.push(e.data); };
      mr.onstop = function () {
        stream.getTracks().forEach(function (t) { t.stop(); }); clearInterval(rec.timer); var sendIt = rec.send; rec = null;
        $('rec').classList.add('hide'); $('comp').classList.remove('hide'); $('recT').textContent = '0:00';
        var dur = (Date.now() - t0) / 1000; if (!sendIt || dur < 0.7 || !parts.length || !cur || cur.id !== conv) return;
        var mime = (mr.mimeType || type || 'audio/webm').split(';')[0], ext = /mp4/.test(mime) ? 'm4a' : /ogg/.test(mime) ? 'ogg' : 'webm';
        var d = new Date(), f = new File(parts, 'voice-' + d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2) + '-' + ('0' + d.getHours()).slice(-2) + ('0' + d.getMinutes()).slice(-2) + ('0' + d.getSeconds()).slice(-2) + '.' + ext, { type: mime });
        pickFiles([f], { dur: Math.round(dur) });
      };
      mr.start(); $('comp').classList.add('hide'); $('emo').classList.add('hide'); $('rec').classList.remove('hide');
    }).catch(function () { toast('The microphone was not allowed. Please allow it in the browser to record a voice note.'); });
  }
  function stopRec(sendIt) { if (!rec) return; rec.send = sendIt; try { rec.mr.stop(); } catch (e) { /* already stopped */ } }
  $('recX').onclick = function () { stopRec(false); }; $('recOk').onclick = function () { stopRec(true); };

  // ---------- search inside the chat ----------
  function openSearch() { $('csr').classList.remove('hide'); $('cq').value = ''; $('cqn').textContent = ''; $('hits').classList.add('hide'); $('cq').focus(); }
  function closeSearch() { $('csr').classList.add('hide'); $('hits').classList.add('hide'); $('hits').innerHTML = ''; }
  $('csBtn').onclick = function () { if ($('csr').classList.contains('hide')) openSearch(); else closeSearch(); };
  $('cqx').onclick = closeSearch;
  var sT = null;
  function runSearch(older) {
    var q = $('cq').value.trim(), id = cur && cur.id; if (!id) return; if (q.length < 2) { $('hits').classList.add('hide'); $('cqn').textContent = ''; return; }
    req('GET', 'convs/' + id + '/search?q=' + encodeURIComponent(q) + (older ? '&older=1' : '')).then(function (j) {
      if (!cur || cur.id !== id) return; var H = $('hits'); H.classList.remove('hide'); $('cqn').textContent = j.hits.length + ' found';
      H.innerHTML = j.hits.map(function (h) { return '<div class="hit" data-h="' + h.id + '"><small>' + esc((h.sender === me.id ? 'You' : h.sender_name) + ' · ' + dayName(new Date(h.created)) + ', ' + hm(new Date(h.created))) + '</small>' + esc(h.text) + '</div>'; }).join('') + (j.older ? '<div class="hit" id="hOld" style="color:var(--bar2);font-weight:600">Search older messages too</div>' : '') || '<div class="note">Nothing found.</div>';
      if (!j.hits.length && !j.older) H.innerHTML = '<div class="note">Nothing found.</div>';
      each(H.querySelectorAll('[data-h]'), function (x) { x.onclick = function () { H.classList.add('hide'); jumpTo(+x.dataset.h); }; });
      var o = $('hOld'); if (o) o.onclick = function () { o.textContent = 'Searching…'; runSearch(true); };
    }).catch(oops);
  }
  $('cq').oninput = function () { clearTimeout(sT); sT = setTimeout(runSearch, 350); };
  $('cq').onkeydown = function (e) { if (e.key === 'Enter') { clearTimeout(sT); runSearch(); } };

  // ---------- live connection ----------
  var retry = 0;
  function connect() {
    if (!tok) return;
    req('POST', 'ws-ticket', { sid: sid || undefined }).then(function (j) {
      ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + BASE + '/ws?ticket=' + encodeURIComponent(j.ticket));
      ws.onopen = function () { var again = retry > 0 || wsUp === null; retry = 0; wsUp = true; $('conn').classList.add('hide'); flush(); flushFiles(); if (again) { loadConvs().catch(function () {}); if (cur) openConv(cur.id, true); } };
      ws.onmessage = onEvent;
      ws.onclose = function () { ws = null; lost(); };
    }).catch(function () { lost(); });
  }
  function lost() { if (!tok) return; wsUp = null; retry++; if (retry > 1) { $('conn').classList.remove('hide'); $('conn').textContent = 'Connecting…'; } setTimeout(connect, Math.min(15000, 1200 * retry)); }
  function onEvent(e) {
    var d; try { d = JSON.parse(e.data); } catch (x) { return; }
    if (d.t === 'msg') {
      var m = d.m, c = convs.find(function (x) { return x.id === m.conv; });
      delete typingIn[m.conv];
      if (cur && cur.id === m.conv) { var stick = m.sender === me.id || nearEnd(); upsert(m); repaint(stick); if (!stick) $('toEnd').classList.remove('hide'); $('cst').textContent = statusLine(); if (m.sender !== me.id) markRead(); }
      if (m.sender !== me.id && m.type !== 'system' && !(c && c.muted) && (document.hidden || !cur || cur.id !== m.conv)) notify(m);
      loadConvs().catch(function () {});
    } else if (d.t === 'rcpt') {
      if (d.uid === me.id) return;
      if (cur && cur.id === d.conv && (!cur.peer_id || cur.peer_id === d.uid)) { peer.delivered = Math.max(peer.delivered, d.delivered || 0); peer.read = Math.max(peer.read, d.read || 0); refreshTicks(); }
      var cc = convs.find(function (x) { return x.id === d.conv; }); if (cc && cc.last_st != null && cc.last_st < 2) loadConvsSoon();
    } else if (d.t === 'edit') { if (cur && cur.id === d.m.conv) { upsert(d.m); repaint(); } loadConvsSoon(); }
    else if (d.t === 'del') { if (cur && cur.id === d.conv) { var x = M.find(function (v) { return v.id === d.id; }); if (x) { x.deleted = true; x.body = ''; x.file = null; x.meta = null; delete stars[x.id]; if (playing === x.id) stopPlay(); repaint(); } } loadConvsSoon(); }
    else if (d.t === 'typing') {
      if (d.uid === me.id) return; typingIn[d.conv] = 1; clearTimeout(typingT); typingT = setTimeout(function () { typingIn = {}; renderList(); if (cur) $('cst').textContent = statusLine(); }, 5000);
      renderList(); if (cur && cur.id === d.conv) $('cst').textContent = statusLine();
    } else if (d.t === 'presence') {
      convs.forEach(function (c) { if (c.with && c.with.id === d.uid && (c.kind === 'direct' || c.inbox)) { c.with.online = d.online; c.with.last_seen = d.last_seen; } });
      if (cur && cur.with && cur.with.id === d.uid) { cur.with.online = d.online; cur.with.last_seen = d.last_seen; $('cst').textContent = statusLine(); }
    } else if (d.t === 'conv' && cur && cur.id === d.id) { cur.bot = d.bot; head(); }
    else if (d.t === 'upload' && d.state === 'error') toast(d.error);
  }
  var lcT = null; function loadConvsSoon() { clearTimeout(lcT); lcT = setTimeout(function () { loadConvs().catch(function () {}); }, 400); }
  function notify(m) {
    try { if (!('Notification' in window) || Notification.permission !== 'granted') return;
      var o = { body: m.type === 'booking' ? m.body : previewOf(m), tag: 'sampark' + m.conv, icon: BASE + '/icon.svg', data: { c: m.conv } };
      if (swReg && swReg.showNotification) return swReg.showNotification(m.sender_name || 'Sampark', o).catch(function () {});   // phones allow notifications only this way
      var n = new Notification(m.sender_name || 'Sampark', o);
      n.onclick = function () { window.focus(); openConv(m.conv); n.close(); };
    } catch (e) { /* not available */ }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return saveDraft();
    if (cur) { if (Date.now() - loadedAt > 12 * 3600000) openConv(cur.id, true); else markRead(); }
    loadConvs().catch(function () {});
  });
  window.addEventListener('beforeunload', saveDraft);
  boot();
})();
