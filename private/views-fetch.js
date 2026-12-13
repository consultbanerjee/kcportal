'use strict';
/* ===== Fetch (owner 13.12.2026): a client's papers - upload by hand, take from the firm's WhatsApp or e-mail ===== */
route(/^\/fetch$/, async (_, q) => {
  if (!can('admin', 'advocate', 'staff')) return view('<h1>Fetch</h1><div class="card"><p class="mute">Your login cannot use this.</p></div>');
  const cid = q && q.get('client'), st = await GET('/api/fetch/settings').catch(() => ({ whatsapp: [], emails: [] }));
  const dmy = (d) => (d && d.length >= 10 ? d.slice(8, 10) + '-' + d.slice(5, 7) + '-' + d.slice(0, 4) : '');
  const settings = `<div class="card" id="fsCard"><h2>Firm numbers and e-mails used by Fetch</h2><p class="mute">Fetch reads only these. A file is taken only when it was sent by the client's saved number or e-mail to one of these.</p>
    <div class="grid2"><div><label>WhatsApp numbers (one per line)</label><textarea id="fsWa" rows="3" ${st.can_set ? '' : 'disabled'}>${esc((st.whatsapp || []).join('\n'))}</textarea></div>
    <div><label>E-mail addresses (one per line)</label><textarea id="fsMail" rows="3" ${st.can_set ? '' : 'disabled'}>${esc((st.emails || []).join('\n'))}</textarea></div></div>
    ${st.can_set ? '<div class="row" style="justify-content:flex-end;margin-top:.5rem"><button class="btn sm" id="fsSave">Save</button></div>' : '<p class="mute">Only the firm Admin can change these.</p>'}</div>`;
  const wire = () => { const b = $('#fsSave'); if (b) b.onclick = async () => { try { const r = await PUT('/api/fetch/settings', { whatsapp: $('#fsWa').value, emails: $('#fsMail').value }); $('#fsWa').value = r.whatsapp.join('\n'); $('#fsMail').value = r.emails.join('\n'); toast('Saved.'); } catch (ex) { toast(ex.message, true); } }; };
  if (!cid) { view(`<div class="row sp"><h1>Fetch settings</h1><a class="btn ghost sm" href="#/cases-by-client">← Cases by client</a></div>${settings}`); wire(); return; }
  const draw = async () => {
    const d = await GET('/api/fetch/client/' + cid + '/log').catch(() => null);
    if (!d) return view('<h1>Fetch</h1><div class="card"><p class="err">Client not found.</p></div>');
    const src = { upload: 'Uploaded', whatsapp: 'WhatsApp', email: 'E-mail', drive: 'Drive' };
    view(`<div class="row sp"><h1>Papers: ${esc(d.client.name)}</h1><span class="row" style="gap:.4rem"><a class="btn sm" href="#/draft?client=${cid}">Draft from these papers</a><a class="btn ghost sm" href="#/cases-by-client">← Cases by client</a></span></div>
      <div class="card"><div class="row" style="gap:.6rem;flex-wrap:wrap;align-items:end"><div><label>Source</label><select id="fsSrc"><option value="upload">Upload from this computer</option><option value="whatsapp">WhatsApp</option><option value="email">E-mail</option><option value="drive">Drive</option></select></div>
        <div id="fsUp" style="flex:1;min-width:14rem"><label>Files</label><input type="file" id="fsFile" multiple> <button class="btn sm" id="fsGo">Add</button></div>
        <div id="fsPull" style="display:none"><button class="btn" id="fsFetch">Fetch now</button></div></div>
        <p class="mute" id="fsHint"></p><div id="fsRes"></div></div>
      <div class="card"><h2>Papers received</h2>${d.items.length ? `<div class="tw"><table><tr><th>File</th><th>Source</th><th>From</th><th>Received</th><th></th></tr>${d.items.map((i) => `<tr><td>${esc(i.name || i.original_name || '')}</td><td>${esc(src[i.source] || i.source)}</td><td class="mute">${esc(i.sender || '')}</td><td>${dmy(String(i.received_at || '').slice(0, 10))}</td><td>${i.to_name ? '<span class="mute">to be named</span>' : ''}</td></tr>`).join('')}</table></div>` : '<p class="mute">Nothing yet.</p>'}</div>
      ${can('admin') ? settings : ''}`);
    wire();
    const sel = $('#fsSrc'), hint = $('#fsHint'), sw = () => {
      const v = sel.value; $('#fsUp').style.display = v === 'upload' ? '' : 'none'; $('#fsPull').style.display = v === 'whatsapp' || v === 'email' ? '' : 'none';
      hint.innerHTML = v === 'upload' ? 'Choose files from this computer. Each keeps its original name.' : v === 'drive' ? 'Open the client folder in <a href="#/files">Files</a> and add from Drive there.' : v === 'whatsapp' ? 'Takes files this client sent to the firm\'s WhatsApp number (saved in the firm settings). Files sent before this was switched on cannot be taken.' : 'Takes attachments this client e-mailed to the firm\'s e-mail address (saved in the firm settings).';
    }; sel.onchange = sw; sw();
    $('#fsGo').onclick = async () => { const fs = $('#fsFile').files; if (!fs.length) return toast('Choose a file.', true); const fd = new FormData(); fd.append('client_id', cid); [...fs].forEach((f) => fd.append('file', f));
      try { const r = await fetch('/api/fetch/upload', { method: 'POST', headers: { 'X-Requested-With': 'kcportal' }, body: fd }), j = await r.json(); if (!r.ok) throw new Error(j.error || 'Failed');
        toast(`${j.added.length} added${j.duplicates ? ', ' + j.duplicates + ' already there' : ''}${j.not_allowed.length ? ', ' + j.not_allowed.length + ' not allowed' : ''}.`); draw(); } catch (ex) { toast(ex.message, true); } };
    $('#fsFetch').onclick = async () => { const b = $('#fsFetch'); b.disabled = true; $('#fsRes').innerHTML = '<span class="mute">Checking…</span>';
      try { const r = await POST('/api/fetch/client/' + cid, {}); const say = (k, n) => { const x = r[k]; return `<div>${n}: ${x ? (x.skipped ? '<span class="mute">' + esc(x.skipped) + '</span>' : x.error ? '<span class="err">' + esc(x.error) + '</span>' : x.n + ' new') : ''}</div>`; };
        $('#fsRes').innerHTML = r.busy ? '<span class="mute">A check is already running for this client.</span>' : say('email', 'E-mail') + say('whatsapp', 'WhatsApp') + (r.problems && r.problems.length ? '<div class="err">' + r.problems.map(esc).join('<br>') + '</div>' : '');
        if (r.total) draw(); } catch (ex) { $('#fsRes').innerHTML = `<span class="err">${esc(ex.message)}</span>`; } b.disabled = false; };
  };
  draw();
});
