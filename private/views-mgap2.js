/* ===== Text size, dark mode, and the Court desk (watches, caveats, vacations) ===== */
(function () {
  var SZ = [1, 1.12, 1.25, 1.4], NM = ['Small', 'Medium', 'Large', 'Extra large'];
  function get(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } }
  function put(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  var st = document.getElementById('kc-mg-style'); if (!st) { st = document.createElement('style'); st.id = 'kc-mg-style'; document.head.appendChild(st); }
  function apply() {
    var z = SZ[+get('kc-size', '0')] || 1, dark = get('kc-dark', '0') === '1';
    st.textContent = (z !== 1 ? 'body{zoom:' + z + '}' : '') + (dark ? 'html{filter:invert(1) hue-rotate(180deg);background:#000}html img,html video,html canvas,html iframe,html svg image{filter:invert(1) hue-rotate(180deg)}@media print{html{filter:none!important;background:#fff!important}html img{filter:none!important}}' : '');
  }
  apply();
  function ok() { return typeof ME !== 'undefined' && ME && ME.role !== 'client' && ME.role !== 'superadmin'; }
  function bar() {
    var top = document.querySelector('.top'); if (!top || document.getElementById('mgtools')) return;
    var sp = top.querySelector('span'), w = document.createElement('span'); w.id = 'mgtools'; w.style.cssText = 'margin-right:.5rem;white-space:nowrap';
    w.innerHTML = (ok() && !window.__TABS7 ? '<a href="#/courtdesk" class="btn sm ghost" style="text-decoration:none">Court desk</a> ' : '') + '<button class="btn sm ghost" id="mgsz" type="button" title="Text size">Aa</button> <button class="btn sm ghost" id="mgdk" type="button" title="Light or dark">Dark</button>';
    top.insertBefore(w, top.querySelector('#mgbell') || sp || null);
    var dk = document.getElementById('mgdk'); dk.textContent = get('kc-dark', '0') === '1' ? 'Light' : 'Dark';
    document.getElementById('mgsz').onclick = function () { var n = (+get('kc-size', '0') + 1) % SZ.length; put('kc-size', n); apply(); this.title = 'Text size: ' + NM[n]; if (typeof toast === 'function') toast('Text size: ' + NM[n]); };
    dk.onclick = function () { var d = get('kc-dark', '0') === '1' ? '0' : '1'; put('kc-dark', d); apply(); this.textContent = d === '1' ? 'Light' : 'Dark'; };
  }
  setInterval(bar, 1500);

  /* Court desk page */
  var fd = function (s) { return s ? String(s).slice(0, 10).split('-').reverse().join('-') : ''; };
  route(/^\/courtdesk$/, async function () {
    var W = await GET('/api/mg/watches'), C = await GET('/api/mg/caveats'), V = await GET('/api/mg/vacations');
    var today = new Date().toISOString().slice(0, 10), admin = ME.role === 'admin';
    var tbl = function (h, rows) { return '<table class="tbl" style="width:100%"><thead><tr>' + h.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr></thead><tbody>' + (rows || '<tr><td colspan="' + h.length + '" class="mute">None yet.</td></tr>') + '</tbody></table>'; };
    view('<h2>Court desk</h2>' +
      '<div class="card"><h3>Watch a party or advocate</h3><p class="mute">Every time the daily cause lists are read, any line carrying this name raises a bell alert and appears under possible matches in Cause list. Nothing is changed in your cases automatically.</p>' +
      '<select id="cdk"><option value="party">Party</option><option value="advocate">Advocate</option></select> <input id="cdt" placeholder="Name to watch" style="width:240px"> <button class="btn sm" id="cda">Watch</button>' +
      tbl(['Type', 'Name', ''], W.map(function (w) { return '<tr><td>' + esc(w.kind) + '</td><td>' + esc(w.term) + '</td><td><button class="btn sm ghost" data-w="' + w.id + '">Remove</button></td></tr>'; }).join('')) + '</div>' +
      '<div class="card"><h3>Caveats</h3><p class="mute">A caveat lasts 90 days from filing. You are alerted 14 days before it ends, and again if it has ended.</p>' +
      '<input id="cvp" placeholder="Against (person or party)" style="width:220px"> <input id="cvc" placeholder="Court" style="width:150px"> <input id="cvf" type="date" value="' + today + '"> <input id="cvn" placeholder="Notes" style="width:180px"> <button class="btn sm" id="cva">Add caveat</button>' +
      tbl(['Against', 'Court', 'Filed', 'Expires', 'Status', ''], C.map(function (c) { var ex = c.status === 'active' && c.expires_on < today; return '<tr><td>' + esc(c.party) + (c.matter_title ? '<div class="mute">' + esc(c.matter_title) + '</div>' : '') + '</td><td>' + esc(c.court || '') + '</td><td>' + fd(c.filed_on) + '</td><td' + (ex ? ' style="color:#b3261e"' : '') + '>' + fd(c.expires_on) + '</td><td>' + (ex ? 'expired' : esc(c.status)) + '</td><td>' + (c.status === 'active' ? '<button class="btn sm ghost" data-cc="' + c.id + '">Close</button> ' : '') + (admin ? '<button class="btn sm ghost" data-cd="' + c.id + '">Delete</button>' : '') + '</td></tr>'; }).join('')) + '</div>' +
      '<div class="card"><h3>Court vacations</h3><p class="mute">Enter the vacation dates from the court\'s own calendar. A hearing date that falls inside a vacation raises a bell alert on that case, and the current and next vacation show here.</p>' +
      (admin ? '<input id="vvt" placeholder="Name (e.g. Puja vacation)" style="width:200px"> <input id="vvc" placeholder="Court (blank = all)" style="width:160px"> From <input id="vvf" type="date"> To <input id="vvu" type="date"> <button class="btn sm" id="vva">Add</button>' : '<div class="mute">Only the firm Admin can add vacations.</div>') +
      tbl(['Vacation', 'Court', 'From', 'To', ''], V.map(function (v) { var on = today >= v.from_date && today <= v.to_date; return '<tr><td>' + esc(v.title) + (on ? ' <b style="color:#b3261e">(now)</b>' : '') + '</td><td>' + esc(v.court || 'All') + '</td><td>' + fd(v.from_date) + '</td><td>' + fd(v.to_date) + '</td><td>' + (admin ? '<button class="btn sm ghost" data-vd="' + v.id + '">Delete</button>' : '') + '</td></tr>'; }).join('')) + '</div>');
    var go = function (p, a) { return async function () { try { await p(); toast(a || 'Done.'); location.hash = '#/courtdesk'; route_reload(); } catch (e) { toast(e.message || 'Could not save.', true); } }; };
    var route_reload = function () { var h = location.hash; location.hash = '#/'; setTimeout(function () { location.hash = h; }, 50); };
    document.getElementById('cda').onclick = go(function () { return POST('/api/mg/watches', { kind: document.getElementById('cdk').value, term: document.getElementById('cdt').value }); }, 'Watching.');
    document.getElementById('cva').onclick = go(function () { return POST('/api/mg/caveats', { party: document.getElementById('cvp').value, court: document.getElementById('cvc').value, filed_on: document.getElementById('cvf').value, notes: document.getElementById('cvn').value }); }, 'Caveat added.');
    var vva = document.getElementById('vva'); if (vva) vva.onclick = go(function () { return POST('/api/mg/vacations', { title: document.getElementById('vvt').value, court: document.getElementById('vvc').value, from_date: document.getElementById('vvf').value, to_date: document.getElementById('vvu').value }); }, 'Vacation added.');
    document.getElementById('view').onclick = function (e) { var b = e.target.closest('button'); if (!b) return;
      if (b.dataset.w) go(function () { return DEL('/api/mg/watches/' + b.dataset.w); })();
      else if (b.dataset.cc) go(function () { return PUT('/api/mg/caveats/' + b.dataset.cc, { status: 'closed' }); })();
      else if (b.dataset.cd && confirm('Delete this caveat record?')) go(function () { return DEL('/api/mg/caveats/' + b.dataset.cd); })();
      else if (b.dataset.vd && confirm('Delete this vacation?')) go(function () { return DEL('/api/mg/vacations/' + b.dataset.vd); })(); };
  });
})();
