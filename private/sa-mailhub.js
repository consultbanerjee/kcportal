'use strict';
/* ===== Super Admin: Mail senders (79w) =====
   The portal's default sender, the Titan accounts sender, every firm's mailbox with its on/off switch, and the Sent record of all firms.
   Passwords are typed here, stored encrypted on the server and never shown again. */
const mhWhen = (s) => (s ? new Date(s).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' IST' : 'not yet');
const mhSecret = (name, saved) => `<input name="${name}" type="text" autocomplete="off" data-lpignore="true" data-1p-ignore style="-webkit-text-security:disc" placeholder="${saved ? 'saved: leave blank to keep' : ''}">`;
const mhCat = { general: 'General', accounts: 'Accounts', reply: 'Reply', system: 'System' };
const mhSender = { firm: 'Firm mailbox', default: 'Default sender', accounts: 'Accounts sender (Titan)' };
function mhSentTable(rows, withFirm) {
  if (!rows.length) return '<p class="mute">No mail in the record yet.</p>';
  return `<div class="tw"><table><tr><th>Date and time (IST)</th>${withFirm ? '<th>Firm</th>' : ''}<th>From</th><th>To</th><th>Subject</th><th>Type</th><th>Attachments</th><th>Number</th><th>Result</th></tr>${rows.map((r) => `<tr>
    <td style="white-space:nowrap">${esc(String(r.sent_ist || '').replace(' IST', ''))}</td>${withFirm ? `<td>${esc(r.firm || '')}</td>` : ''}<td>${esc(r.from_addr || '')}<div class="mute">${esc(mhSender[r.sender] || r.sender || '')}</div></td><td>${esc(r.to_list || '')}</td>
    <td>${esc(r.subject || '')}${r.note ? `<div class="mute">${esc(r.note)}</div>` : ''}</td><td>${esc(mhCat[r.category] || r.category)}${r.source ? `<div class="mute">${esc(r.source)}</div>` : ''}</td>
    <td>${(r.attachments || []).map((a) => esc(a)).join('<br>') || '<span class="mute">none</span>'}</td><td>${esc(r.ref || '')}</td>
    <td>${r.status === 'failed' ? pill('failed', 'bad') + `<div class="mute">${esc(r.error || '')}</div>` : pill('sent', 'ok')}${r.copy === 'failed' ? `<div>${pill('Sent folder copy failed', 'bad')}</div><div class="mute">${esc(r.copy_err || '')}</div>` : r.copy === 'pending' ? '<div class="mute">Sent folder copy waiting' + (r.copy_tries ? ' (try ' + esc(r.copy_tries) + ')' : '') + '</div>' : r.copy === 'saved' ? '<div class="mute">copy in Sent folder</div>' : ''}</td></tr>`).join('')}</table></div>`;
}

route(/^\/mailhub$/, async (_, p) => {
  const tab = p.get('tab') === 'sent' ? 'sent' : 'senders';
  const head = `${typeof saTabsHtml === 'function' ? saTabsHtml('mailhub') : ''}<div class="row sp"><h1>Mail senders</h1></div>
    <div class="tabs"><a href="#/mailhub" class="${tab === 'senders' ? 'on' : ''}">Senders and firm mailboxes</a><a href="#/mailhub?tab=sent" class="${tab === 'sent' ? 'on' : ''}">Sent record (all firms)</a></div>`;
  if (tab === 'sent') {
    const q = { firm: p.get('firm') || '', cat: p.get('cat') || '', status: p.get('status') || '', q: p.get('q') || '' };
    const [M, S] = await Promise.all([GET('/api/platform/mailhub'), GET('/api/platform/mailhub/sent?' + Object.entries(q).filter(([, v]) => v).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&'))]);
    view(`${head}<div class="card"><form id="mhf" class="row" style="flex-wrap:wrap"><select name="firm"><option value="">All firms</option>${M.firms.map((f) => `<option value="${f.id}" ${String(f.id) === q.firm ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
      <select name="cat"><option value="">All types</option>${Object.entries(mhCat).map(([k, l]) => `<option value="${k}" ${k === q.cat ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select name="status"><option value="">Sent and failed</option><option value="sent" ${q.status === 'sent' ? 'selected' : ''}>Sent</option><option value="failed" ${q.status === 'failed' ? 'selected' : ''}>Failed</option></select>
      <input name="q" value="${esc(q.q)}" placeholder="To, subject or number"><button class="btn sm">Show</button></form>
      <p class="mute">Every mail the portal sends is written here with its date and time, sender, addressee, subject and attachment names, whether it went or failed. Newest first, up to 200 rows.</p>${mhSentTable(S.rows, true)}</div>`);
    $('#mhf').onsubmit = (e) => { e.preventDefault(); const f = e.target; location.hash = '#/mailhub?tab=sent' + ['firm', 'cat', 'status', 'q'].map((k) => (f[k].value ? '&' + k + '=' + encodeURIComponent(f[k].value) : '')).join(''); };
    return;
  }
  const M = await GET('/api/platform/mailhub'), d = M.def, a = M.acct;
  view(`${head}
    <div class="card"><h2>Default sender ${d.ready ? pill('ready', 'ok') : pill('not set up', 'bad')}</h2>
      <p class="mute">Every mail of the portal goes from this address, unless the firm has its own mailbox switched on. A firm's mail sent from here carries the firm's name and is answered to the firm's own contact address.</p>
      <form id="mhd"><div class="grid2"><div><label>Sender address</label><input name="user" type="email" value="${esc(d.user)}" placeholder="info@kclegal.us" autocomplete="off"><label>Password ${d.pass_set ? '✓ saved' : '(not saved)'}</label>${mhSecret('pass', d.pass_set)}<label>Sender name (for the portal's own mail)</label><input name="from_name" value="${esc(d.from_name)}"></div>
        <div><label>Outgoing server (SMTP)</label><input name="smtp_host" value="${esc(d.smtp_host)}" placeholder="smtp.titan.email"><label>SMTP port</label><input name="smtp_port" type="number" value="${esc(d.smtp_port)}"><label>Incoming server (IMAP), for the Sent folder copy</label><input name="imap_host" value="${esc(d.imap_host)}" placeholder="imap.titan.email"><label>IMAP port</label><input name="imap_port" type="number" value="${esc(d.imap_port)}"></div></div>
        <p class="err" hidden></p><p class="row"><button class="btn gold">Save</button><button type="button" class="btn ghost sm" data-test="default">Test login</button><span class="mute" data-tr="default"></span></p></form></div>
    <div class="card"><h2>Accounts sender, Titan Mail ${a.ready ? pill('ready', 'ok') : pill('not set up', 'bad')}</h2>
      <p class="mute">Bills, invoices, payment reminders, fee memos and accounts reports go only through Titan Mail (${esc(a.smtp_host)}). A firm with its own Titan accounts address, or its own Titan mailbox, sends from that; every other firm sends from this address.${a.ready ? '' : ' <b>Until this is set, accounts mail goes through the usual sender and the Sent record says so.</b>'}</p>
      <form id="mha"><div class="grid2"><div><label>Titan address for accounts mail</label><input name="user" type="email" value="${esc(a.user)}" placeholder="accounts@kclegal.us" autocomplete="off"><label>Password ${a.pass_set ? '✓ saved' : '(not saved)'}</label>${mhSecret('pass', a.pass_set)}</div>
        <div><label>Sender name (for the portal's own mail)</label><input name="from_name" value="${esc(a.from_name)}"></div></div>
        <p class="err" hidden></p><p class="row"><button class="btn gold">Save</button><button type="button" class="btn ghost sm" data-test="accounts">Test login</button><span class="mute" data-tr="accounts"></span></p></form></div>
    <div class="card"><h2>Sent folder copies</h2><p class="mute">The portal Sent record is always written. A copy of each mail is also filed in the Sent folder of the mailbox it went from. Waiting to be filed: <b>${M.waiting_copies}</b>${M.failed_copies ? ` · could not be filed: <b>${M.failed_copies}</b> <button type="button" class="btn sm ghost" id="mhr">Try these again</button>` : ''}.</p>
      <label class="chk"><input type="checkbox" id="mhc" ${M.copy_all ? 'checked' : ''}> File every firm's mail sent from the two shared mailboxes above in their Sent folder too (on by default; off: only the Sent record keeps another firm's mail)</label></div>
    <div class="card"><h2>Firm mailboxes</h2><p class="mute">Each firm sends and reads its own address from its portal login. Set the address and password under the firm's Mail tab; switch it on or off here.</p>
      <div class="tw"><table><tr><th>Firm</th><th>Mailbox address</th><th>Mailbox</th><th>Sends from</th><th>Accounts mail from</th><th>Inbox last read</th><th>Sent</th><th></th></tr>${M.firms.map((f) => `<tr><td><b>${esc(f.name)}</b>${f.active ? '' : ' ' + pill('disabled', 'bad')}</td>
        <td>${f.address ? esc(f.address) : '<span class="mute">not set</span>'}${f.address && !f.receive_ready ? '<div class="mute">password not saved</div>' : ''}</td>
        <td><label class="chk"><input type="checkbox" data-mb="${f.id}" ${f.on ? 'checked' : ''}> ${f.on ? 'On' : 'Off'}</label></td>
        <td>${f.sender ? esc(f.sender.from) + `<div class="mute">${esc(mhSender[f.sender.kind])}${f.sending_on ? '' : ' · e-mail sending service is off'}</div>` : '<span class="mute">no sender ready</span>'}</td>
        <td>${f.accounts ? esc(f.accounts.from) + (f.accounts.titan ? '' : '<div class="mute">not Titan yet</div>') : '<span class="mute">no sender ready</span>'}</td>
        <td>${f.on && f.receive_ready ? esc(mhWhen(f.last_fetch)) + (f.fails ? `<div class="err">${esc(f.last_error)} · next try ${esc(mhWhen(f.next_try))}</div>` : '') : '<span class="mute">n/a</span>'}</td>
        <td>${f.sent_n}${f.failed_n ? ' · ' + pill(f.failed_n + ' failed', 'bad') : ''}</td><td><a class="btn sm ghost" href="#/fcfg/${f.id}?tab=mail">Set up</a> <a class="btn sm ghost" href="#/mailhub?tab=sent&firm=${f.id}">Sent record</a></td></tr>`).join('')}</table></div></div>`);
  const save = (form, key) => { form.onsubmit = async (e) => { e.preventDefault(); const err = $('.err', form); err.hidden = true; const o = {}; [...form.elements].forEach((x) => { if (x.name) o[x.name] = x.value; });
    try { await PUT('/api/platform/mailhub', { [key]: o }); toast('Saved.'); go(); } catch (ex) { err.hidden = false; err.textContent = ex.message; } }; };
  save($('#mhd'), 'def'); save($('#mha'), 'acct');
  $$('[data-test]').forEach((b) => (b.onclick = async () => { const out = $(`[data-tr="${b.dataset.test}"]`); out.textContent = 'Testing…'; try { const r = await POST('/api/platform/mailhub/test', { which: b.dataset.test }); out.textContent = `Incoming: ${r.imap} · Outgoing: ${r.smtp}`; } catch (ex) { out.textContent = ex.message; } }));
  if ($('#mhr')) $('#mhr').onclick = async () => { try { const r = await POST('/api/platform/mailhub/copies/retry', {}); toast(r.rows ? r.rows + ' copy(ies) will be tried again within a minute.' : 'Nothing left to try: the kept mail is older than 7 days.'); go(); } catch (ex) { toast(ex.message, true); } };
  $('#mhc').onchange = async (e) => { try { await PUT('/api/platform/mailhub', { copy_all: e.target.checked }); toast('Saved.'); } catch (ex) { toast(ex.message, true); } };
  $$('[data-mb]').forEach((c) => (c.onchange = async () => { if (!c.checked && !sure('Switch this firm\'s mailbox off? Its Mail screen closes and its mail goes from the default sender.')) { c.checked = true; return; } try { await PUT(`/api/platform/firms/${c.dataset.mb}/mailbox`, { on: c.checked }); toast('Saved.'); go(); } catch (ex) { toast(ex.message, true); } }));
});
