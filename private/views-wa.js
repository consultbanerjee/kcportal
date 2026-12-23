/* ===== WhatsApp hub: Meta connection, bulk send, scheduled bulk, log ===== */
route(/^\/whatsapp$/, async () => {
  view('<h2>WhatsApp</h2><p class="mute">Loading...</p>');
  let o; try { o = await GET('/api/wa/overview'); } catch (e) { view('<h2>WhatsApp</h2><p class="err">' + esc(e.message) + '</p>'); return; }
  const cnt = {}; (o.counts || []).forEach(function (c) { cnt[c.status] = c.n; });
  const ST = { sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed', queued: 'Queued', opened: 'Opened (manual)', received: 'Received' };
  const when = function (u) { try { return new Date(String(u).replace(' ', 'T') + 'Z').toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }); } catch (e) { return u; } };
  const tplOpts = (o.templates || []).map(function (x) { return '<option value="' + esc(x.name) + '">' + esc(x.label || x.name) + '</option>'; }).join('');
  const rows = (o.clients || []).map(function (c) { return '<label class="chk" style="display:flex;gap:.4rem;align-items:center;font-weight:400;margin:0"><input type="checkbox" class="wacl" value="' + c.id + '"' + (c.wa_optout ? ' disabled' : '') + '> ' + esc(c.name) + ' <span class="mute">' + esc(c.phone) + (c.wa_optout ? ' (opted out)' : '') + '</span></label>'; }).join('');
  const jobs = (o.jobs || []).map(function (j) { return '<tr><td>' + esc(when(j.run_at)) + '</td><td>' + esc(j.title || j.template || 'Message') + '</td><td>' + esc(j.status) + (j.note ? '<div class="mute">' + esc(j.note) + '</div>' : '') + '</td><td>' + j.sent + ' sent, ' + j.failed + ' failed, ' + j.skipped + ' skipped</td><td>' + (j.status === 'pending' ? '<button class="btn sm ghost" data-cx="' + j.id + '">Cancel</button>' : '') + '</td></tr>'; }).join('');
  const log = (o.log || []).map(function (m) { return '<tr><td>' + esc(when(m.created_at)) + '</td><td>' + esc(m.client || m.phone || '') + '</td><td>' + esc(String(m.body || '').slice(0, 90)) + '</td><td>' + esc(ST[m.status] || m.status) + (m.error ? ' <span class="mute">' + esc(m.error) + '</span>' : '') + '</td></tr>'; }).join('');
  const tomorrow = new Date(Date.now() + 5.5 * 3600000 + 864e5).toISOString().slice(0, 10);
  view('<h2>WhatsApp</h2>' +
    '<div class="card"><b>Meta WhatsApp Business connection:</b> ' + (o.configured ? '<span style="color:#157347">Connected - messages go out directly from the portal.</span>' : '<span style="color:#b45309">Not connected yet - messages open in WhatsApp for you to press Send.</span>') +
    '<p class="mute" style="margin:.4rem 0 0">Sent: ' + (cnt.sent || 0) + ' - Delivered: ' + (cnt.delivered || 0) + ' - Read: ' + (cnt.read || 0) + ' - Failed: ' + (cnt.failed || 0) + '. Connection details (phone number ID, access token, webhook) are in Settings. Birthday greetings go out automatically from the Calendar page.</p></div>' +
    '<div class="card"><h3>Bulk send</h3>' +
    '<div class="row" style="gap:.6rem;flex-wrap:wrap"><label>Template<select id="watpl"><option value="">- free text (only inside 24 hours of the client reply) -</option>' + tplOpts + '</select></label>' +
    '<label>Title (for your list)<input id="watitle" placeholder="e.g. Diwali greetings"></label></div>' +
    '<p class="mute" id="watext"></p>' +
    '<label>Template values, one per line (use {name} for the client name)<textarea id="wavars" rows="3" placeholder="{name}"></textarea></label>' +
    '<label>Free text message<textarea id="wamsg" rows="3" placeholder="Dear {name}, ..."></textarea></label>' +
    '<div class="row sp"><b>Recipients</b><span><button class="btn sm ghost" id="waall">Select all</button> <button class="btn sm ghost" id="wano">Clear</button></span></div>' +
    '<div style="max-height:200px;overflow:auto;border:1px solid #ddd;border-radius:8px;padding:.5rem">' + (rows || '<span class="mute">No clients with a mobile number.</span>') + '</div>' +
    '<div class="row" style="gap:.6rem;flex-wrap:wrap;margin-top:.6rem"><label>Send on (leave empty to send now)<input type="date" id="wadate" min="' + tomorrow.slice(0, 8) + '01"></label><label>Time (India)<input type="time" id="watime" value="10:00"></label></div>' +
    '<button class="btn" id="wasend" style="margin-top:.6rem">Send / Schedule</button> <span class="mute">Clients who opted out (STOP) or have no valid number are skipped automatically.</span></div>' +
    '<div class="card"><h3>Bulk jobs</h3>' + (jobs ? '<div class="tw"><table><tr><th>When (India time)</th><th>What</th><th>Status</th><th>Result</th><th></th></tr>' + jobs + '</table></div>' : '<p class="mute">None yet.</p>') + '</div>' +
    '<div class="card"><h3>Recent messages</h3>' + (log ? '<div class="tw"><table><tr><th>When</th><th>Client</th><th>Message</th><th>Status</th></tr>' + log + '</table></div>' : '<p class="mute">No messages yet.</p>') + '</div>');
  const tp = $('#watpl'), tx = $('#watext');
  tp.onchange = function () { const t = (o.templates || []).find(function (x) { return x.name === tp.value; }); tx.textContent = t ? 'Text: ' + t.text + (t.vars ? '  -  values: ' + t.vars.join(', ') : '') : ''; };
  $('#waall').onclick = function () { $$('.wacl:not(:disabled)').forEach(function (c) { c.checked = true; }); };
  $('#wano').onclick = function () { $$('.wacl').forEach(function (c) { c.checked = false; }); };
  $$('[data-cx]').forEach(function (b) { b.onclick = async function () { try { await DEL('/api/wa/bulk/' + b.dataset.cx); toast('Cancelled.'); go(); } catch (e) { toast(e.message, true); } }; });
  function go() { route_reload(); }
  function route_reload() { location.hash = '#/whatsapp'; window.dispatchEvent(new HashChangeEvent('hashchange')); }
  $('#wasend').onclick = async function () {
    const ids = $$('.wacl:checked').map(function (c) { return +c.value; });
    const b = { client_ids: ids, template: tp.value || null, title: $('#watitle').value, text: $('#wamsg').value, vars: $('#wavars').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean), date: $('#wadate').value || null, time: $('#watime').value };
    if (!ids.length) { toast('Choose at least one client.', true); return; }
    if (!confirm('Send to ' + ids.length + ' client(s)' + (b.date ? ' on ' + b.date + ' at ' + b.time : ' now') + '?')) return;
    try { const r = await POST('/api/wa/bulk', b); toast(r.scheduled ? 'Scheduled for ' + r.queued + ' clients.' : 'Sending to ' + r.queued + ' clients in the background.'); setTimeout(go, 1500); } catch (e) { toast(e.message, true); }
  };
});
