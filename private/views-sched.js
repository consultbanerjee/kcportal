'use strict';
/* ===== Scheduled Messages: pick a date and time; the portal sends the e-mail / WhatsApp by itself then ===== */
const SCH_LAB = { pending: 'Waiting', running: 'Sending', sent: 'Sent', ready: 'Ready: open WhatsApp', failed: 'Not sent', cancelled: 'Cancelled' };
const schDate = (d) => d.split('-').reverse().join('-');
async function schForm(row) {
  let cs = []; try { cs = await GET('/api/clients'); } catch (e) { toast(e.message, true); return; }
  const edit = !!row, tomorrow = new Date(Date.now() + 5.5 * 3600000 + 864e5).toISOString().slice(0, 10);
  const m = ask(edit ? 'Change scheduled message' : 'Schedule a message', [
    { name: 'client_id', label: 'Client', type: 'select', value: row ? row.client_id || '' : '', options: [['', '— not a client / type the address below —'], ...cs.map((c) => [c.id, c.name + (c.email ? ' · ' + c.email : '') + (c.phone ? ' · ' + c.phone : '')])] },
    { name: 'email', label: 'Send by e-mail', type: 'checkbox', value: row ? row.email : 1 },
    { name: 'to', label: 'E-mail address (leave empty to use the client\'s)', ph: 'name@example.com — up to five, separated by commas', value: row ? row.to_email || '' : '' },
    { name: 'subject', label: 'Subject (e-mail)', value: row ? row.subject || '' : '' },
    { name: 'whatsapp', label: 'Send by WhatsApp (needs a client)', type: 'checkbox', value: row ? row.whatsapp : 0 },
    { name: 'wa_to', label: 'Mobile number (leave empty to use the client\'s)', type: 'tel', ph: '98xxxxxxxx or +91 98xxxxxxxx', value: row ? row.to_phone || '' : '' },
    { name: 'message', label: 'Message', type: 'textarea', required: true, value: row ? row.message || '' : '' },
    { name: 'date', label: 'Date', type: 'date', required: true, value: row ? row.run_date : tomorrow },
    { name: 'time', label: 'Time (India time)', type: 'time', required: true, value: row ? row.run_time : '10:00', hint: 'WhatsApp goes out by itself only when the WhatsApp Business API is connected. Without it, the message waits here with an Open WhatsApp button at the chosen time.' }],
    edit ? 'Save' : 'Schedule', async (v) => {
      const b = { ...v, client_id: v.client_id || null };
      if (edit) await PUT('/api/scheduled/' + row.id, b); else await POST('/api/scheduled', { ...b, kind: 'message' });
      toast(edit ? 'Saved.' : 'Scheduled for ' + schDate(v.date) + ' at ' + v.time + '.'); schList(); }, true);
  return m;
}
async function schList() {
  const box = $('#schlist'); if (!box) return;
  const f = $('#schf') ? $('#schf').value : 'all';
  let r; try { r = await GET('/api/scheduled' + (f === 'all' ? '' : '?status=' + f)); } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const what = (x) => (x.kind === 'invoice' ? 'Invoice ' + esc(x.inv_no || '') : esc((x.subject || x.message || '').slice(0, 60)));
  const to = (x) => [x.email ? 'E-mail: ' + esc(x.to_email || x.client_name || 'client') : '', x.whatsapp ? 'WhatsApp: ' + esc(x.to_phone || x.client_name || 'client') : ''].filter(Boolean).join('<br>');
  box.innerHTML = r.rows.length ? `<div class="tw"><table><tr><th>When (India time)</th><th>What</th><th>To</th><th>Status</th><th></th></tr>${r.rows.map((x) => `<tr>
    <td>${esc(schDate(x.run_date))}<br><span class="mute">${esc(x.run_time)}</span></td><td>${what(x)}${x.client_name ? `<br><span class="mute">${esc(x.client_name)}</span>` : ''}</td><td>${to(x)}</td>
    <td><b>${esc(SCH_LAB[x.status] || x.status)}</b>${x.result ? `<br><span class="mute" style="font-size:12px">${esc(x.result)}</span>` : ''}</td>
    <td style="white-space:nowrap">${x.status === 'pending' ? `<button class="btn sm" data-now="${x.id}">Send now</button> ${x.kind === 'message' ? `<button class="btn sm ghost" data-edit="${x.id}">Change</button> ` : ''}<button class="btn sm ghost" data-cx="${x.id}">Cancel</button>`
      : (x.wa_link ? `<a class="btn sm gold" target="_blank" rel="noopener" href="${esc(x.wa_link)}">Open WhatsApp</a> ` : '') + `<button class="btn sm ghost" data-cx="${x.id}">Remove</button>`}</td></tr>`).join('')}</table></div>
    ${r.wa_api ? '' : '<p class="mute" style="margin-top:.5rem">WhatsApp Business API is not connected, so WhatsApp messages cannot go out by themselves. They wait here as "Ready" with an Open WhatsApp button.</p>'}`
    : '<p class="mute">Nothing scheduled. Use "Schedule a message", or choose "Schedule for a date and time" when you send an invoice.</p>';
  $$('[data-now]', box).forEach((b) => (b.onclick = async () => { if (!sure('Send this now?')) return; try { const o = await POST(`/api/scheduled/${b.dataset.now}/send-now`); toast(o.result || 'Done.', o.status === 'failed'); } catch (e) { toast(e.message, true); } schList(); }));
  $$('[data-cx]', box).forEach((b) => (b.onclick = async () => { try { await DEL('/api/scheduled/' + b.dataset.cx); } catch (e) { toast(e.message, true); } schList(); }));
  $$('[data-edit]', box).forEach((b) => (b.onclick = () => schForm(r.rows.find((y) => String(y.id) === b.dataset.edit))));
}
route(/^\/scheduled$/, async () => {
  view(`<div class="row sp"><h1>Scheduled Messages</h1><button class="btn" id="schnew">Schedule a message</button></div>
    <div class="card"><div class="row sp" style="flex-wrap:wrap;gap:.5rem"><h2 style="margin:0">Date and time</h2><select id="schf" style="max-width:220px"><option value="all">All</option><option value="pending">Waiting</option><option value="done">Done</option></select></div>
      <p class="mute">E-mail goes out at the chosen time without anyone pressing Send. Invoices can be scheduled from the invoice's Send window.</p>
      <div id="schlist" style="margin-top:.6rem"></div></div>`);
  $('#schnew').onclick = () => schForm(null); $('#schf').onchange = schList; schList();
  const iv = setInterval(() => { if (!$('#schlist')) return clearInterval(iv); schList(); }, 60000);
});
