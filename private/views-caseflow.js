'use strict';
/* ===== Case flow (owner 12-13.12.2026): Cases by client, and the New entry form ===== */
route(/^\/cases-by-client$/, async () => {
  const st = await GET('/api/caseflow/settings').catch(() => ({}));
  const admin = st.can_set ? `<div class="card" id="cfAdmin"><div class="row sp"><div><b>A case file for every client</b><div class="mute">A client may have no court case, but has a matter: a consultation, a notice, advice. With this on, every client who has no case gets one "General / Advisory" file, whichever way the client was added.</div></div>
      <label class="row" style="gap:.4rem;white-space:nowrap"><input type="checkbox" id="cfAuto" ${st.auto ? 'checked' : ''}> Open automatically</label></div>
      ${st.without_file ? `<div class="row sp" style="margin-top:.6rem"><span><b>${st.without_file}</b> client(s) have no case file yet.</span><button class="btn sm" id="cfFill">Create the files now</button></div>` : '<p class="mute" style="margin:.5rem 0 0">Every client has a case file.</p>'}</div>` : '';
  view(`<div class="row sp"><h1>Cases by client</h1><span class="row" style="gap:.4rem"><a class="btn ghost sm" href="#/matters">All cases</a>${can('admin', 'advocate', 'staff') ? '<a class="btn" href="#/new-entry">New entry</a>' : ''}</span></div>
    <div class="row" style="margin:.5rem 0"><input id="cfQ" placeholder="Search client name, phone or email" style="flex:1"></div>${admin}<div class="card" id="cfRes"><p class="mute">Loading…</p></div>`);
  const dmy = (d) => (d && d.length >= 10 ? d.slice(8, 10) + '-' + d.slice(5, 7) + '-' + d.slice(0, 4) : '');
  const draw = async (q) => {
    let d; try { d = await GET('/api/caseflow/clients?q=' + encodeURIComponent(q || '')); } catch (ex) { $('#cfRes').innerHTML = `<p class="err">${esc(ex.message)}</p>`; return; }
    $('#cfRes').innerHTML = d.clients.length ? `<div class="tw"><table><tr><th>Client</th><th>Cases</th><th>Open</th><th>Next date</th><th></th></tr>${d.clients.map((c) => `<tr data-c="${c.id}" style="cursor:pointer"><td><b>${esc(c.name)}</b><div class="mute">${esc(c.phone || '')}</div></td><td>${c.cases || '<span class="mute">none</span>'}</td><td>${c.open_cases || ''}</td><td>${dmy(c.next_date)}</td><td class="mute">Show cases</td></tr><tr class="cfSub" id="cfS${c.id}" style="display:none"><td colspan="5"></td></tr>`).join('')}</table></div>` : '<p class="mute">No client found.</p>';
    $('#cfRes').querySelectorAll('tr[data-c]').forEach((tr) => { tr.onclick = async () => {
      const sub = $('#cfS' + tr.dataset.c), cell = sub.firstElementChild; if (sub.style.display !== 'none') { sub.style.display = 'none'; return; }
      sub.style.display = ''; cell.innerHTML = '<span class="mute">Loading…</span>';
      try { const c = await GET('/api/clients/' + tr.dataset.c), ms = c.matters || [];
        cell.innerHTML = (ms.length ? ms.map((m) => `<div class="row sp" style="padding:.35rem 0;border-bottom:1px solid var(--line,#e6e8ec)"><span><a href="#/matter/${m.id}"><b>${esc(m.title)}</b></a><div class="mute">${esc(m.file_no)}${m.forum ? ' · ' + esc(m.forum) : ''}</div></span><span class="mute">${esc(m.status || '')}</span></div>`).join('') : '<span class="mute">No case yet.</span>')
          + `<div class="row" style="gap:.4rem;margin-top:.5rem"><a class="btn ghost sm" href="#/client/${c.id}">Client page</a>${can('admin', 'advocate', 'staff') ? `<a class="btn ghost sm" href="#/new-entry?client=${c.id}">New case for this client</a>` : ''}</div>`;
      } catch (ex) { cell.innerHTML = `<span class="err">${esc(ex.message)}</span>`; }
    }; });
  };
  let tm; $('#cfQ').oninput = (e) => { clearTimeout(tm); tm = setTimeout(() => draw(e.target.value), 250); };
  const a = $('#cfAuto'); if (a) a.onchange = async () => { try { await PUT('/api/caseflow/settings', { auto: a.checked }); toast(a.checked ? 'On: new clients will get a case file.' : 'Off.'); } catch (ex) { toast(ex.message, true); a.checked = !a.checked; } };
  const f = $('#cfFill'); if (f) f.onclick = async () => { if (!confirm('Open one "General / Advisory" case file for every client who has none? Each takes the next file number.')) return; f.disabled = true;
    try { const r = await POST('/api/caseflow/backfill', {}); toast(`${r.opened} file(s) opened${r.waiting_consent ? ', ' + r.waiting_consent + ' waiting for client consent' : ''}.`); location.hash = '#/cases-by-client?done=' + Date.now(); } catch (ex) { toast(ex.message, true); f.disabled = false; } };
  draw('');
});

route(/^\/new-entry$/, async (_, q) => {
  if (!can('admin', 'advocate', 'staff')) return view('<h1>New entry</h1><div class="card"><p class="mute">Your login cannot add entries.</p></div>');
  const pre = q && q.get('client') ? await GET('/api/clients/' + q.get('client')).catch(() => null) : null;
  const kd = await GET('/api/caseflow/kinds').catch(() => ({ kinds: [], stages: [] }));
  const sec = (n, t, body, opt) => `<div class="card"><h2><span class="mute">${n}.</span> ${t}${opt ? ' <span class="mute" style="font-weight:400;font-size:.85em">optional</span>' : ''}</h2>${body}</div>`;
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  view(`<div class="row sp"><h1>New entry</h1><a class="btn ghost sm" href="#/cases-by-client">← Cases by client</a></div><form id="neF">
    ${sec(1, 'Client', pre ? `<p><b>${esc(pre.name)}</b> <span class="mute">${esc(pre.phone || '')} ${esc(pre.email || '')}</span></p><input type="hidden" name="client_id" value="${pre.id}">`
      : `<div class="grid2"><div><label>Name</label><input name="name" required></div><div><label>Phone</label><input name="phone"></div><div><label>Email</label><input name="email" type="email"></div><div><label>Reference</label><input name="reference" placeholder="Referred by"></div></div><label>Address</label><input name="address">`)}
    ${sec(2, 'Kind of work, and stage', `<label>Kind of work</label><input name="work" list="neKinds" autocomplete="off" placeholder="Type to search; a new kind you type is saved for next time"><datalist id="neKinds">${kd.kinds.map((k) => `<option value="${esc(k.name)}" data-stage="${esc(k.stage)}">`).join('')}</datalist>
      <label>Stage to start at</label><div class="row" style="gap:1rem;flex-wrap:wrap"><label class="row" style="gap:.3rem"><input type="radio" name="kind" value="consultation" checked> Consultation</label><label class="row" style="gap:.3rem"><input type="radio" name="kind" value="notice"> Notice</label><label class="row" style="gap:.3rem"><input type="radio" name="kind" value="case"> Court case</label></div>
      <div class="grid2"><div><label>Date</label><input name="date" type="date" value="${today}"></div><div><label>Opposite party</label><input name="opposite_party"></div>
      <div class="neCase"><label>Court / forum</label><input name="forum"></div><div class="neCase"><label>Case number</label><input name="case_no"></div>
      <div class="neCase"><label>Next date</label><input name="next_date" type="date"></div><div class="neCase"><label>Purpose</label><input name="purpose"></div></div>
      <label>Title of the file</label><input name="title" placeholder="Left blank, it is made from the names">`)}
    ${sec(3, 'Invoice and payment', `<div class="grid2"><div><label>Fee (Rs.)</label><input name="fee" type="number" min="0" step="1"></div><div><label>Fee for</label><input name="fee_for" placeholder="Professional fee"></div></div><p class="mute">A draft invoice is made; issue and send it from Billing. Payments are recorded there.</p>`, true)}
    ${sec(4, 'Documents and folder', '<p class="mute">The client\'s folder is created with the entry. After saving, the case page opens: upload papers there, each with a descriptive name.</p>')}
    ${sec(5, 'Work flow and notes', '<label>First note</label><textarea name="note" rows="3" placeholder="What the client wants, key facts and dates"></textarea><p class="mute">Saved as the first entry of the Case Diary; every later step is added there.</p>')}
    ${sec(6, 'Communication', '<p class="mute">WhatsApp and e-mail to this client are sent, and kept, from the client page after saving.</p>')}
    ${sec(7, 'Grievances', '<label>Complaint raised by the client, if any</label><textarea name="grievance" rows="2"></textarea>', true)}
    <div id="neDup"></div><div class="row" style="justify-content:flex-end;gap:.5rem"><button class="btn" id="neSave">Save entry</button></div></form>`);
  const F = $('#neF'), showCase = () => { const k = F.kind.value; F.querySelectorAll('.neCase').forEach((x) => { x.style.display = k === 'case' ? '' : 'none'; }); }; F.querySelectorAll('[name=kind]').forEach((r) => { r.onchange = showCase; }); showCase();
  const stageOf = { Consultation: 'consultation', Notice: 'notice', 'Court case': 'case', Advisory: 'consultation' };
  F.work.onchange = () => { const k = kd.kinds.find((x) => x.name.toLowerCase() === F.work.value.trim().toLowerCase()); if (k && stageOf[k.stage]) { F.querySelector('[name=kind][value=' + stageOf[k.stage] + ']').checked = true; showCase(); } };
  const send = async (extra) => {
    const v = Object.fromEntries(new FormData(F).entries()), body = { kind: v.kind, work: v.work, date: v.date, opposite_party: v.opposite_party, forum: v.forum, case_no: v.case_no, next_date: v.next_date, purpose: v.purpose, title: v.title, fee: v.fee, fee_for: v.fee_for, note: v.note, grievance: v.grievance, ...extra };
    if (v.client_id) body.client_id = v.client_id; else if (!body.client_id) body.client = { name: v.name, phone: v.phone, email: v.email, reference: v.reference, address: v.address };
    const b = $('#neSave'); b.disabled = true;
    try {
      const r = await POST('/api/caseflow/entry', body);
      view(`<h1>Entry saved</h1><div class="card"><ol>${r.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol><div class="row" style="gap:.5rem;margin-top:.6rem">${r.matter_id ? `<a class="btn" href="#/matter/${r.matter_id}">Open the case</a>` : ''}<a class="btn ghost" href="#/client/${r.client_id}">Client page</a>${r.invoice ? '<a class="btn ghost" href="#/invoices">Invoices</a>' : ''}<a class="btn ghost" href="#/new-entry?client=${r.client_id}">New case for this client</a><a class="btn ghost" href="#/new-entry">Another entry</a></div></div>`);
    } catch (ex) {
      b.disabled = false;
      if (ex.choices) { $('#neDup').innerHTML = `<div class="card"><b>This may be an existing client.</b>${ex.choices.map((d) => `<div class="row sp" style="padding:.3rem 0"><span>${esc(d.name)} <span class="mute">${esc(d.phone || '')} ${esc(d.email || '')}</span></span><button type="button" class="btn sm" data-use="${d.id}">Use this client</button></div>`).join('')}<div class="row" style="justify-content:flex-end"><button type="button" class="btn ghost sm" id="neNew">No, add as a new client</button></div></div>`;
        $('#neDup').querySelectorAll('[data-use]').forEach((x) => { x.onclick = () => send({ client_id: x.dataset.use }); }); $('#neNew').onclick = () => send({ force_new: true }); $('#neDup').scrollIntoView(); }
      else toast(ex.message, true);
    }
  };
  F.onsubmit = (e) => { e.preventDefault(); send({}); };
});
