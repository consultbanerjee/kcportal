/* Sampark website chat. Add to a page:  <script src="https://(your Sampark address)/widget.js?site=KEY" defer></script>
   The visitor can only chat with that website's office (assistant first, office can take over). */
(function () {
  'use strict';
  var s = document.currentScript; if (!s || window.__sampark) return; window.__sampark = 1;
  var u = new URL(s.src), ORIGIN = u.origin + u.pathname.replace(/\/widget\.js$/, ''), SITE = u.searchParams.get('site') || '', API = ORIGIN + '/api/', KEY = 'sampark_g_' + SITE;
  var tok = null, conv = null, ws = null, cfg = null, seen = {}, els = {}, lastId = 0, myId = 0, peer = { d: 0, r: 0 }, replyTo = null;
  try { var saved = JSON.parse(localStorage.getItem(KEY) || 'null'); if (saved) { tok = saved.t; conv = saved.c; } } catch (e) {}
  // no site named on the script tag: use the first office of this Sampark
  (SITE ? Promise.resolve() : fetch(API + 'sites').then(function (r) { return r.json(); }).then(function (l) { SITE = (l[0] || {}).key || ''; KEY = 'sampark_g_' + SITE; try { var sv = JSON.parse(localStorage.getItem(KEY) || 'null'); if (sv) { tok = sv.t; conv = sv.c; } } catch (e) {} }))
    .then(function () { return fetch(API + 'site/' + encodeURIComponent(SITE)); }).then(function (r) { return r.json(); }).then(function (c) { if (c && c.key) { cfg = c; build(); } }).catch(function () {});

  function build() {
    var BOT = Math.max(8, Math.min(400, +u.searchParams.get('bottom') || 18)), host = document.createElement('div'); host.style.cssText = 'position:fixed;right:18px;bottom:' + BOT + 'px;z-index:2147483000';
    var root = host.attachShadow({ mode: 'open' }), C = cfg.color || '#0b2a5b';
    root.innerHTML = '<style>*{box-sizing:border-box;font-family:"Segoe UI",system-ui,Arial,sans-serif}' +
      '.b{width:60px;height:60px;border-radius:50%;border:0;background:' + C + ';color:#fff;cursor:pointer;box-shadow:0 4px 16px rgba(0,0,0,.3);display:flex;align-items:center;justify-content:center;position:relative}' +
      '.b svg{width:30px;height:30px}.dot{position:absolute;top:2px;right:2px;width:14px;height:14px;border-radius:50%;background:#e53935;border:2px solid #fff;display:none}' +
      '.p{display:none;position:absolute;right:0;bottom:72px;width:360px;max-width:calc(100vw - 24px);height:520px;max-height:calc(100vh - 110px);background:#fff;border-radius:14px;box-shadow:0 10px 34px rgba(0,0,0,.3);flex-direction:column;overflow:hidden}.p.o{display:flex}' +
      '.h{background:' + C + ';color:#fff;padding:12px 14px;display:flex;align-items:center;gap:10px}.h .t{flex:1;min-width:0}.h b{display:block;font-size:15px}.h small{display:block;opacity:.8;font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.x{background:none;border:0;color:#fff;font-size:22px;cursor:pointer}' +
      '.m{flex:1;overflow:auto;padding:12px;background:#eef2f7}.r{display:flex;margin:4px 0}.r.me{justify-content:flex-end}' +
      '.bb{max-width:84%;background:#fff;border-radius:10px;padding:7px 10px;font-size:14px;line-height:1.4;white-space:pre-wrap;word-wrap:break-word;color:#17202e;box-shadow:0 1px 1px rgba(0,0,0,.06)}.me .bb{background:#dbe7f8}.who{font-size:11.5px;font-weight:700;color:#1d4f9c;margin-bottom:2px}' +
      '.bb img{max-width:220px;border-radius:6px;display:block}.fl{color:#17202e}.sys{text-align:center;margin:6px 0}.sys span{background:#fff8e1;color:#6b5200;font-size:12px;padding:3px 9px;border-radius:8px}' +
      '.bk{display:inline-block;background:#c9a227;color:#0b2a5b;font-weight:700;text-decoration:none;padding:9px 13px;border-radius:8px;font-size:14px}' +
      '.ty{font-size:11.5px;color:#6b7488;padding:0 12px;height:16px;background:#eef2f7}' +
      '.f{display:flex;gap:6px;padding:8px;border-top:1px solid #e3e8f0;align-items:center}.f input[type=text]{flex:1;border:1px solid #e3e8f0;border-radius:18px;padding:9px 12px;font-size:14px;outline:0;min-width:0}' +
      '.i{width:38px;height:38px;border-radius:50%;border:0;background:' + C + ';color:#fff;cursor:pointer;font-size:16px;flex-shrink:0}.i.a{background:#fff;color:' + C + ';border:1px solid #e3e8f0}' +
      '.mt{display:block;text-align:right;font-size:10.5px;color:#6b7488;margin-top:2px;white-space:nowrap}.tk{margin-left:3px;letter-spacing:-3px;padding-right:3px}' +
      '.q{background:rgba(0,0,0,.06);border-left:3px solid ' + C + ';border-radius:4px;padding:3px 6px;margin-bottom:3px;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.q b{display:block;font-size:11.5px;color:' + C + '}' +
      '.ac{display:none;border-top:1px solid rgba(0,0,0,.1);margin-top:4px;padding-top:3px;font-size:12.5px;white-space:normal}.ac button{background:none;border:0;color:#1d4f9c;cursor:pointer;font:inherit;padding:2px 8px 2px 0}.bb{cursor:default}' +
      '.rb{display:none;align-items:center;gap:6px;padding:5px 10px;background:#f4f6fa;border-top:1px solid #e3e8f0;font-size:12.5px;color:#17202e}.rb span{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.rb button{background:none;border:0;font-size:18px;cursor:pointer;color:#6b7488}' +
      '.d{font-size:10.5px;color:#6b7488;padding:4px 10px;text-align:center}.d a{color:#6b7488}</style>' +
      '<button class="b" aria-label="Chat with us"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3C6.5 3 2 6.9 2 11.7c0 2.4 1.1 4.6 3 6.2L4 21.5l4.2-2c1.2.4 2.5.6 3.8.6 5.5 0 10-3.9 10-8.7S17.5 3 12 3z"/></svg><span class="dot"></span></button>' +
      '<div class="p"><div class="h"><div class="t"><b></b><small></small></div><button class="x" aria-label="Close">×</button></div><div class="m"></div><div class="ty"></div><div class="rb"><span></span><button type="button" aria-label="Cancel reply">×</button></div>' +
      '<form class="f"><input type="file" hidden><button type="button" class="i a" title="Send a file">📎</button><input type="text" maxlength="2000" placeholder="Type your message…" autocomplete="off"><button class="i" title="Send">➤</button></form>' +
      '<div class="d">Sampark chat · assistant replies are general information, not legal advice</div></div>';
    document.body.appendChild(host);
    var $ = function (x) { return root.querySelector(x); }, P = $('.p'), M = $('.m'), IN = $('input[type=text]'), FI = $('input[type=file]'), loaded = false;
    $('.h b').textContent = cfg.title; $('.h small').textContent = cfg.subtitle || 'We usually reply in a few minutes';
    $('.b').onclick = function () { if (P.classList.contains('o')) P.classList.remove('o'); else open(); };
    $('.x').onclick = function () { P.classList.remove('o'); };
    function open() { P.classList.add('o'); $('.dot').style.display = 'none'; if (!loaded) { loaded = true; if (conv) load(); else sys(cfg.greeting, true); } else read(); IN.focus(); }
    function api(m, p, body, file) {
      var h = { Authorization: 'Bearer ' + tok }; if (body) h['Content-Type'] = 'application/json'; if (file) { h['Content-Type'] = file.type || 'application/octet-stream'; h['X-File-Name'] = encodeURIComponent(file.name); }
      return fetch(API + p, { method: m, headers: h, body: file || (body ? JSON.stringify(body) : undefined) }).then(function (r) { return r.json().then(function (j) { if (r.status === 401) { reset(); } if (!r.ok) throw new Error(j.error || 'Error'); return j; }); });
    }
    function reset() { tok = null; conv = null; try { localStorage.removeItem(KEY); } catch (e) {} }
    function ensure() {
      if (tok) return Promise.resolve();
      return fetch(API + 'guest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ site: SITE }) }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error); tok = j.token; conv = j.conv; try { localStorage.setItem(KEY, JSON.stringify({ t: tok, c: conv })); } catch (e) {} connect(); }); });
    }
    function sys(t, greet) { var d = document.createElement('div'); if (greet) { d.className = 'r'; d.innerHTML = '<div class="bb"><div class="who"></div></div>'; d.querySelector('.who').textContent = cfg.title; d.querySelector('.bb').appendChild(document.createTextNode(t)); } else { d.className = 'sys'; d.innerHTML = '<span></span>'; d.firstChild.textContent = t; } M.appendChild(d); M.scrollTop = M.scrollHeight; }
    // ticks on the visitor's own messages: one = sent, two = delivered, two blue = read by the office (or taken by the assistant)
    function tick(e) { if (!e.tk) return; var id = e.m.id; e.tk.textContent = id <= peer.d || id <= peer.r ? '✓✓' : '✓'; e.tk.style.color = id <= peer.r ? '#34b7f1' : '#8a9aa3'; }
    function ticks() { for (var k in els) tick(els[k]); }
    function line(m) { return m.type === 'file' ? '📎 ' + ((m.file && m.file.name) || 'File') : m.type === 'booking' ? m.body : String(m.body || '').slice(0, 120); }
    function setReply(m) { replyTo = m; var rb = $('.rb'); rb.style.display = m ? 'flex' : 'none'; if (m) { rb.querySelector('span').textContent = 'Reply to: ' + line(m); IN.focus(); } }
    $('.rb button').onclick = function () { setReply(null); };
    function closeAc() { for (var k in els) if (els[k].ac) { els[k].ac.style.display = 'none'; if (els[k].reset) els[k].reset(); } }
    function gone(e) { var bb = e.bb, w = bb.querySelector('.who'); bb.textContent = ''; if (w) bb.appendChild(w); var x = document.createElement('i'); x.style.color = '#6b7488'; x.textContent = 'This message was deleted'; bb.appendChild(x); bb.onclick = null; e.ac = e.tk = e.ct = null; if (replyTo && replyTo.id === e.m.id) setReply(null); }
    function show(m) {
      if (seen[m.id]) return; seen[m.id] = 1; if (m.id > lastId) lastId = m.id;
      if (m.type === 'system') return sys(m.body);
      var mine = !m.bot && !m.staff, r = document.createElement('div'); r.className = 'r' + (mine ? ' me' : '');
      var bb = document.createElement('div'), e = { bb: bb, m: m }; bb.className = 'bb'; if (mine) myId = m.sender;
      if (!mine) { var w = document.createElement('div'); w.className = 'who'; w.textContent = m.bot ? (cfg.bot_name || m.sender_name) : m.sender_name + ' · ' + cfg.title; bb.appendChild(w); }
      if (m.deleted) { var g = document.createElement('i'); g.style.color = '#6b7488'; g.textContent = 'This message was deleted'; bb.appendChild(g); }
      else {
        if (m.meta && m.meta.q) { var q = document.createElement('div'), qb = document.createElement('b'); q.className = 'q'; qb.textContent = m.meta.q.sender === myId ? 'You' : (m.meta.q.name || ''); q.appendChild(qb); q.appendChild(document.createTextNode(m.meta.q.text || '')); bb.appendChild(q); }
        if (m.type === 'booking') { var a = document.createElement('a'); a.className = 'bk'; a.target = '_blank'; a.rel = 'noopener'; a.href = m.meta && m.meta.url; a.textContent = '📅 ' + m.body; bb.appendChild(a); }
        else if (m.type === 'file' && m.file) {
          if (!m.file.url) bb.appendChild(document.createTextNode('📎 ' + m.file.name));
          else if (/^image\//.test(m.file.mime)) { var im = document.createElement('img'); im.src = ORIGIN + '/' + m.file.url; im.alt = m.file.name; bb.appendChild(im); }
          else { var l = document.createElement('a'); l.className = 'fl'; l.href = ORIGIN + '/' + m.file.url; l.target = '_blank'; l.rel = 'noopener'; l.textContent = '📎 ' + m.file.name; bb.appendChild(l); }
          if (m.meta && m.meta.cap) { var cp = document.createElement('div'); cp.textContent = m.meta.cap; bb.appendChild(cp); }
        } else { e.ct = document.createElement('span'); e.ct.textContent = m.body || ''; bb.appendChild(e.ct); }
        var mt = document.createElement('span'); mt.className = 'mt'; e.ed = document.createElement('span'); e.ed.textContent = m.edited ? 'edited ' : ''; mt.appendChild(e.ed);
        mt.appendChild(document.createTextNode(new Date(m.created).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })));
        if (mine) { e.tk = document.createElement('span'); e.tk.className = 'tk'; mt.appendChild(e.tk); tick(e); }
        bb.appendChild(mt);
        // tap a message: Reply, and for one's own message Delete
        var ac = document.createElement('div'); ac.className = 'ac'; e.ac = ac;
        e.reset = function () {
          ac.textContent = '';
          var rp = document.createElement('button'); rp.type = 'button'; rp.textContent = 'Reply'; rp.onclick = function (ev) { ev.stopPropagation(); closeAc(); setReply(m); }; ac.appendChild(rp);
          if (!mine) return;
          var dl = document.createElement('button'); dl.type = 'button'; dl.textContent = 'Delete'; ac.appendChild(dl);
          dl.onclick = function (ev) {
            ev.stopPropagation(); var all = Date.now() - Date.parse(m.created) < 3600000; ac.textContent = all ? 'Delete for everyone? ' : 'Remove from this chat window? ';
            var y = document.createElement('button'), n = document.createElement('button'); y.type = n.type = 'button'; y.textContent = 'Yes'; n.textContent = 'No'; ac.appendChild(y); ac.appendChild(n);
            n.onclick = function (x) { x.stopPropagation(); closeAc(); };
            y.onclick = function (x) { x.stopPropagation(); api('POST', 'convs/' + conv + '/msgs/' + m.id + '/delete', { all: all }).then(function () { if (all) gone(e); else { r.remove(); delete els[m.id]; } }).catch(function (er) { closeAc(); sys(er.message || 'Could not delete.'); }); };
          };
        };
        e.reset(); bb.appendChild(ac);
        bb.onclick = function (ev) { var t = ev.target; if (t.closest && t.closest('a,img,button')) return; var open = ac.style.display === 'block'; closeAc(); ac.style.display = open ? 'none' : 'block'; if (!open && r === M.lastChild) M.scrollTop = M.scrollHeight; };
      }
      els[m.id] = e;
      r.appendChild(bb); M.appendChild(r); M.scrollTop = M.scrollHeight;
      if (!mine) $('.ty').textContent = '';
      if (!mine && !P.classList.contains('o')) $('.dot').style.display = 'block';
      if (!mine && P.classList.contains('o')) read();
    }
    // tell the office how far the visitor has read (their ticks)
    var readT = null;
    function read() { clearTimeout(readT); readT = setTimeout(function () { if (tok && conv && lastId) api('POST', 'convs/' + conv + '/read', { last: lastId }).catch(function () {}); }, 600); }
    function change(m, del) { var e = els[m.id]; if (!e) return; if (del) return gone(e); if (e.ct) e.ct.textContent = m.body || ''; if (e.ed) e.ed.textContent = 'edited '; e.m.body = m.body; }
    var firstId = 0;
    function earlier() {
      var b = document.createElement('div'); b.className = 'sys'; b.innerHTML = '<span style="cursor:pointer;text-decoration:underline">Show earlier messages</span>';
      b.onclick = function () { b.firstChild.textContent = 'Loading…'; api('GET', 'convs/' + conv + '/msgs?before=' + firstId).then(function (j) {
        var anchor = b.nextSibling; b.remove(); var frag = document.createDocumentFragment(), keep = M;
        M = { appendChild: function (el) { frag.appendChild(el); }, scrollTop: 0, scrollHeight: 0 }; j.msgs.forEach(show); M = keep;
        keep.insertBefore(frag, anchor); if (j.msgs.length) firstId = j.msgs[0].id; if (j.more && j.msgs.length) earlier();
      }).catch(function () { b.firstChild.textContent = 'Show earlier messages'; }); };
      var g = M.querySelector('.r'); M.insertBefore(b, g ? g.nextSibling : M.firstChild);
    }
    function load() { sys(cfg.greeting, true); api('GET', 'convs/' + conv + '/msgs').then(function (j) { if (j.peer) peer = { d: j.peer.delivered || 0, r: j.peer.read || 0 }; j.msgs.forEach(show); ticks(); if (j.msgs.length) firstId = j.msgs[0].id; if (j.more) earlier(); connect(); read(); }).catch(function () {}); }
    $('.f').onsubmit = function (e) {
      e.preventDefault(); var t = IN.value.trim(); if (!t) return; IN.value = '';
      var rp = replyTo; setReply(null);
      ensure().then(function () { return api('POST', 'convs/' + conv + '/msgs', { text: t, reply_to: rp ? rp.id : undefined }); }).then(function (m) { show(m); if (cfg.bot) $('.ty').textContent = (cfg.bot_name || cfg.title) + ' is typing…'; }).catch(function (er) { sys(er.message || 'Could not send. Please try again.'); });
    };
    $('.i.a').onclick = function () { FI.click(); };
    FI.onchange = function () {
      var f = FI.files[0]; FI.value = ''; if (!f) return;
      var MAXF = cfg.max_file || 25 * 1024 * 1024;
      if (f.size > MAXF) return sys('Files up to ' + Math.round(MAXF / 1048576) + ' MB can be sent here.');
      var T = $('.ty'); T.textContent = 'Sending ' + f.name + '…';
      ensure().then(function () { return api('POST', 'convs/' + conv + '/uploads', { name: f.name, size: f.size, mime: f.type }); }).then(function (u) {
        var off = 0, tries = 0;
        function next() {
          if (off >= f.size) { T.textContent = 'Saving ' + f.name + '…'; return; }
          fetch(API + 'uploads/' + u.id + '?offset=' + off, { method: 'PUT', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/octet-stream' }, body: f.slice(off, off + u.chunk) })
            .then(function (r) { return r.json().then(function (j) { if (r.status === 409 && j.received != null) return j.received; if (!r.ok) throw new Error(j.error || 'Upload error'); return j.received; }); })
            .then(function (got) { off = got; tries = 0; T.textContent = 'Sending ' + f.name + ' – ' + Math.floor(off * 100 / f.size) + '%'; next(); })
            .catch(function (er) { if (++tries > 8) { T.textContent = ''; sys(er.message || 'Could not send the file.'); return; } T.textContent = 'Connection interrupted, retrying…'; setTimeout(function () { api('GET', 'uploads/' + u.id).then(function (g) { off = g.received; next(); }).catch(next); }, 1500 * tries); });
        }
        next();
      }).catch(function (er) { T.textContent = ''; sys(er.message); });
    };
    // live connection: opened with a one-time key, so the visitor's private token never appears in an address
    var opening = false, tries = 0;
    function connect() {
      if (!tok || ws || opening) return; opening = true;
      api('POST', 'ws-ticket').then(function (j) {
        opening = false;
        ws = new WebSocket(ORIGIN.replace(/^http/, 'ws') + '/ws?ticket=' + encodeURIComponent(j.ticket));
        ws.onopen = function () { tries = 0; if (conv && loaded) api('GET', 'convs/' + conv + '/msgs').then(function (r) { if (r.peer) peer = { d: Math.max(peer.d, r.peer.delivered || 0), r: Math.max(peer.r, r.peer.read || 0) }; r.msgs.forEach(show); ticks(); }).catch(function () {}); };
        ws.onmessage = function (e) { var d; try { d = JSON.parse(e.data); } catch (x) { return; } if (d.t === 'msg' && d.m.conv === conv) show(d.m); else if (d.t === 'rcpt' && d.conv === conv && d.uid !== myId) { peer.d = Math.max(peer.d, d.delivered || 0); peer.r = Math.max(peer.r, d.read || 0); ticks(); } else if (d.t === 'edit' && d.m.conv === conv) change(d.m, false); else if (d.t === 'del' && d.conv === conv) change({ id: d.id }, true); else if (d.t === 'upload') $('.ty').textContent = d.state === 'error' ? d.error : ''; else if (d.t === 'typing' && d.conv === conv && d.name) { $('.ty').textContent = d.name + ' is typing…'; setTimeout(function () { $('.ty').textContent = ''; }, 6000); } };
        ws.onclose = function () { ws = null; tries++; setTimeout(connect, Math.min(20000, 4000 * tries)); };
      }).catch(function () { opening = false; tries++; if (tok) setTimeout(connect, Math.min(20000, 4000 * tries)); });
    }
    if (tok) connect();
  }
})();
