route(/^\/invoices$/, async () => {
  const [inv, pay, pm] = await Promise.all([GET('/api/invoices'), GET('/api/my/payments'), GET('/api/pay-methods').catch(() => ({}))]);
  const due = inv.reduce((s, i) => s + i.total_paise - i.paid_paise, 0);
  view(`<h1>Fees</h1><div class="card"><div class="mute">Outstanding</div><b style="font:700 14px Georgia">${inr(Math.max(0, due))}</b></div>
    <div class="card"><h2>Invoices</h2>${inv.length ? `<ul class="list">${inv.map((i) => `<li><span><a href="#/invoice/${i.id}">${esc(i.inv_no)}</a><div class="mute">${dt(i.inv_date)}</div></span><span>${inr(i.total_paise)} ${sp(i.status)}${pm.online && ['sent', 'part_paid'].includes(i.status) && i.total_paise > i.paid_paise ? ` <button class="btn sm gold" data-payinv="${i.id}">Pay ${inr(i.total_paise - i.paid_paise)} online</button>` : ''}${['sent', 'part_paid'].includes(i.status) && i.total_paise > i.paid_paise ? ` <button class="btn sm ghost" data-utr="${i.id}">I have paid (UPI / bank)</button>` : ''}</span></li>`).join('')}</ul>` : '<p class="mute">No invoices yet.</p>'}${pm.bank ? `<p class="mute" style="margin-top:.6rem">Bank transfer: ${esc(pm.bank.name)}, A/c ${esc(pm.bank.account)}, IFSC ${esc(pm.bank.ifsc)}${pm.bank.bank ? ', ' + esc(pm.bank.bank) : ''}. Put the invoice number in the remark.</p>` : ''}</div>
    <div class="card"><h2>Receipts</h2>${pay.length ? `<ul class="list">${pay.map((p) => `<li><a href="#/receipt/${p.id}">${esc(p.rec_no)}</a><span>${inr(p.amount_paise)} · ${dt(p.pay_date)}</span></li>`).join('')}</ul>` : '<p class="mute">No payments received yet.</p>'}</div>`);
  document.querySelectorAll('[data-utr]').forEach((b) => { b.onclick = () => ask('Tell us your payment reference', [{ name: 'utr', label: 'UPI reference (UTR) or bank reference', required: true }], 'Submit', async (v) => { const r = await POST(`/api/invoices/${b.dataset.utr}/claim-utr`, v); toast(r.settled ? 'Payment found — thank you. Your receipt is ready.' : 'Thank you. The office will confirm once the amount is seen in the account.'); go(); }); });
  document.querySelectorAll('[data-payinv]').forEach((b) => { b.onclick = async () => { b.disabled = true; try { const r = await POST(`/api/invoices/${b.dataset.payinv}/pay-link`, {}); location.href = r.url; } catch (x) { b.disabled = false; toast(x.message, true); } }; });
}, { client: true });


const itemsToLines = (items) => (items || []).map((x) => `${String(x.description).replace(/\n/g, ' // ')} | ${x.qty} | ${(x.rate_paise / 100).toFixed(2).replace(/\.00$/, '')}`).join('\n');
const linesToItems = (txt) => String(txt || '').split('\n').map((s) => s.trim()).filter(Boolean).map((s) => { const [d, q, r] = s.split('|').map((x) => x.trim()); if (!d || !(+r > 0)) throw new Error('Check this line: ' + s); return { description: d.replace(/\s*\/\/\s*/g, '\n'), qty: +q || 1, rate: +r }; });
const LINES_LABEL = 'Items — one per line: Description | Qty | Rate (₹)   (use // for a new line inside a description)';
const UNIT_OPTS = [['week', 'week(s)'], ['month', 'month(s)'], ['quarter', 'quarter(s)'], ['year', 'year(s)'], ['day', 'day(s)']];

// Clone: the New-invoice form, pre-filled from an existing invoice, for quick editing
async function cloneInvoice(i) {
  ask('Clone invoice ' + i.inv_no, [{ name: 'client_id', label: 'Client', type: 'select', options: await clientOpts(), value: i.client_id, required: true }, { name: 'inv_date', label: 'Date', type: 'date', value: today() }, { name: 'due_date', label: 'Due date', type: 'date' }, { name: 'subject', label: 'Subject (printed on the invoice)', value: i.subject || '' },
    { name: 'lines', label: LINES_LABEL, type: 'textarea', required: true, value: itemsToLines(i.items) }, { name: 'notes', label: 'Notes on invoice', value: i.notes || '' }], 'Create draft copy', async (v) => {
    const r = await POST('/api/invoices', { ...v, items: linesToItems(v.lines), matter_id: i.matter_id || null }); toast('Copy created as ' + r.inv_no); location.hash = '#/invoice/' + r.id; }, true);
}
// Recurring-invoice form (new, from an invoice, or edit)
async function recurringForm(p, onDone) {
  const nextMonth = (() => { const d = new Date(); d.setMonth(d.getMonth() + 1); return d.toISOString().slice(0, 10); })();
  ask(p.id ? 'Edit recurring invoice' : 'New recurring invoice', [{ name: 'client_id', label: 'Client', type: 'select', options: await clientOpts(), value: p.client_id, required: true }, { name: 'name', label: 'Profile name (for you)', value: p.name || '' },
    { name: 'subject', label: 'Subject (printed on each invoice)', value: p.subject || '' }, { name: 'lines', label: LINES_LABEL, type: 'textarea', required: true, value: itemsToLines(p.items) },
    { name: 'every_n', label: 'Repeat every', type: 'number', value: p.every_n || 1 }, { name: 'unit', label: 'Unit', type: 'select', options: UNIT_OPTS, value: p.unit || 'month' },
    { name: 'next_date', label: 'First / next invoice date', type: 'date', value: p.next_date || nextMonth, required: true }, { name: 'end_date', label: 'Stop after (optional)', type: 'date', value: p.end_date || '' },
    { name: 'due_days', label: 'Due in how many days (0 = on receipt)', type: 'number', value: p.due_days ?? 0 }, { name: 'notes', label: 'Notes on invoice', value: p.notes || '' },
    { name: 'auto_send', label: 'Send each invoice to the client automatically (otherwise it is kept as a draft for you to review)', type: 'checkbox', value: p.auto_send },
    { name: 'send_email', label: 'Send by e-mail', type: 'checkbox', value: p.id ? p.send_email : 1 }, { name: 'send_whatsapp', label: 'Send by WhatsApp (only works when the WhatsApp Business API is connected)', type: 'checkbox', value: p.send_whatsapp }], p.id ? 'Save' : 'Schedule', async (v) => {
    const body = { ...v, items: linesToItems(v.lines), matter_id: p.matter_id || null };
    if (p.id) await PUT('/api/recurring/' + p.id, body); else await POST('/api/recurring', body);
    toast('Recurring invoice saved'); if (onDone) onDone(); }, true);
}
// Send by e-mail / WhatsApp
async function sendInvoiceModal(i) {
  const info = await GET(`/api/invoices/${i.id}/send-info`);
  /* each channel: send to what is on the client page, or to anyone else whose address / number you type */
  const emOpts = [...(info.email ? [['client', (info.name || 'Client') + ' — ' + info.email]] : []), ['other', 'Someone else — type an address']];
  const waOpts = [...(info.phone ? [['client', (info.name || 'Client') + ' — ' + info.phone]] : []), ['other', 'Someone else — type a mobile number']];
  ask('Send invoice ' + i.inv_no, [
    { name: 'email', label: 'Send by e-mail' + (info.email_ready ? '' : ' — mailbox not set up yet'), type: 'checkbox', value: !!(info.email && info.email_ready) },
    { name: 'em_pick', label: 'E-mail to', type: 'select', options: emOpts, value: emOpts[0][0] },
    { name: 'to', label: 'E-mail address', ph: 'name@example.com — separate several with commas', hint: 'Up to five addresses. The invoice is addressed to "Sir/Madam" when it goes to someone other than the client.' },
    { name: 'whatsapp', label: 'Send by WhatsApp' + (info.wa_api ? '' : ' — opens WhatsApp for you to press Send'), type: 'checkbox', value: !!info.phone },
    { name: 'wa_pick', label: 'WhatsApp to', type: 'select', options: waOpts, value: waOpts[0][0] },
    { name: 'wa_to', label: 'Mobile number', type: 'tel', ph: '98xxxxxxxx or +91 98xxxxxxxx' },
    { name: 'message', label: 'Short message to add (optional)', type: 'textarea' },
    { name: 'when', label: 'When to send', type: 'select', options: [['now', 'Send now'], ['later', 'Schedule for a date and time']], value: 'now' },
    { name: 'sdate', label: 'Date', type: 'date' }, { name: 'stime', label: 'Time (India time)', type: 'time', value: '10:00', hint: 'The portal sends it by itself at this time. WhatsApp sends by itself only when the WhatsApp Business API is connected; otherwise it waits in Scheduled Messages with an Open WhatsApp button.' }], 'Send', async (v) => {
    if (!v.email && !v.whatsapp) throw new Error('Choose e-mail or WhatsApp.');
    if (v.when === 'later') {
      if (!v.sdate || !v.stime) throw new Error('Choose the date and the time.');
      const b2 = { kind: 'invoice', invoice_id: i.id, email: v.email, whatsapp: v.whatsapp, message: v.message, date: v.sdate, time: v.stime, to: v.em_pick === 'client' ? '' : String(v.to || '').trim(), wa_to: v.wa_pick === 'client' ? '' : String(v.wa_to || '').trim() };
      if (v.email && v.em_pick !== 'client' && !b2.to) throw new Error('Type the e-mail address to send to.');
      if (v.whatsapp && v.wa_pick !== 'client' && !b2.wa_to) throw new Error('Type the mobile number to send to.');
      await POST('/api/scheduled', b2); toast('Scheduled for ' + v.sdate.split('-').reverse().join('-') + ' at ' + v.stime + '. See Scheduled Messages.'); return;
    }
    const body = { email: v.email, whatsapp: v.whatsapp, message: v.message, to: v.em_pick === 'client' ? '' : String(v.to || '').trim(), wa_to: v.wa_pick === 'client' ? '' : String(v.wa_to || '').trim() };
    if (v.email && v.em_pick !== 'client' && !body.to) throw new Error('Type the e-mail address to send to.');
    if (v.whatsapp && v.wa_pick !== 'client' && !body.wa_to) throw new Error('Type the mobile number to send to.');
    const r = await POST(`/api/invoices/${i.id}/send`, body);
    if (r.failed && r.failed.length) toast(r.failed.join(' · '), true);
    if (r.sent && r.sent.length) toast('Sent by ' + r.sent.join(' and ') + '.');
    if (r.wa_link) show('WhatsApp is ready', `<p>Press the button, check the message in WhatsApp and tap Send.</p><p><a class="btn gold" target="_blank" rel="noopener" href="${esc(r.wa_link)}" style="display:block;text-align:center">Open WhatsApp</a></p>`);
    else go(); }, true);
  setTimeout(() => {
    const f = document.querySelector('.overlay form'); if (!f || !f.elements.em_pick) return;
    const pair = (pick, inp) => { const sel = f.elements[pick], el = f.elements[inp], lab = f.querySelector('label[for="f_' + inp + '"]'), hint = el && el.nextElementSibling && el.nextElementSibling.classList.contains('mute') ? el.nextElementSibling : null;
      const sync = () => { const show = sel.value === 'other'; [el, lab, hint].forEach((x) => x && (x.style.display = show ? '' : 'none')); }; sel.addEventListener('change', () => { sync(); if (sel.value === 'other') el.focus(); }); sync(); };
    pair('em_pick', 'to'); pair('wa_pick', 'wa_to');
    const w = f.elements.when, sw = () => ['sdate', 'stime'].forEach((n) => { const el = f.elements[n], lab = f.querySelector('label[for="f_' + n + '"]'), hint = el && el.nextElementSibling && el.nextElementSibling.classList.contains('mute') ? el.nextElementSibling : null; [el, lab, hint].forEach((x) => x && (x.style.display = w.value === 'later' ? '' : 'none')); });
    w.addEventListener('change', sw); sw();
  }, 0);
}

// up to four titled payment items (Bank Details, PAN, UPI ...). Old firms that only filled bank details / PAN still print them.
const payItems = (S) => {
  let a = [1, 2, 3, 4].map((n) => ({ t: String(S['pay' + n + '_title'] || '').trim(), x: String(S['pay' + n + '_text'] || '').trim() })).filter((p) => p.x);
  if (!a.length) a = [{ t: 'Bank Details', x: String(S.payment_details || '').trim() }, { t: 'PAN', x: String(S.pan || '').trim() }].filter((p) => p.x);
  return a;
};
function invoiceSheet(i, S, T) {
  const lines = (t) => esc(t).replace(/\n/g, '<br>');
  const terms = (() => { if (!i.due_date || i.due_date <= i.inv_date) return 'Due on Receipt'; const n = Math.round((new Date(i.due_date) - new Date(i.inv_date)) / 864e5); return 'Due in ' + n + ' day' + (n === 1 ? '' : 's'); })();
  const due = i.total_paise - i.paid_paise, closed = ['draft', 'cancelled'].includes(i.status);
  const tc = String(S.invoice_terms || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const stamp = { paid: 'PAID', cancelled: 'CANCELLED', draft: 'DRAFT' }[i.status] || '';
  return `<div class="vi">
    <div class="vi-title"><h1>${esc(S.invoice_title)}</h1>${stamp ? `<span class="vi-stamp">${stamp}</span>` : ''}</div>
    <div class="vi-box vi-meta"><div><p><span>Invoice No.</span>: <b>${esc(i.inv_no)}</b></p><p><span>Invoice Date</span>: <b>${dt(i.inv_date)}</b></p></div><div><p><span>Terms</span>: <b>${terms}</b></p><p><span>Due Date</span>: <b>${dt(i.due_date || i.inv_date)}</b></p></div></div>
    <div class="vi-bar">Bill To</div>
    <div class="vi-box vi-bill"><b>${esc(i.client_name)}</b>${i.client_address ? `<div>${lines(i.client_address)}</div>` : ''}</div>
    ${i.subject ? `<div class="vi-box vi-sub"><span>Subject :</span> <b>${esc(i.subject)}</b></div>` : ''}
    <table class="vi-items"><tr><th class="c">#</th><th>Item &amp; Description</th><th class="n">Qty</th><th class="n">Rate</th><th class="n">Amount</th></tr>${i.items.map((x, k) => { const [h, ...r] = String(x.description).split('\n'); return `<tr><td class="c">${k + 1}</td><td><b>${esc(h)}</b>${r.length ? `<div class="d">${lines(r.join('\n'))}</div>` : ''}</td><td class="n">${Number(x.qty).toFixed(2)}</td><td class="n">${inr(x.rate_paise).slice(1)}</td><td class="n">${inr(Math.round(x.qty * x.rate_paise)).slice(1)}</td></tr>`; }).join('')}</table>
    <div class="vi-tot"><div class="w"><span>Total In Words</span><em>${inWords(i.total_paise).replace(/^Rupees/, 'Indian Rupee')}</em></div>
      <table><tr><td>Sub Total</td><td class="n">${inr(i.total_paise).slice(1)}</td></tr><tr class="t"><td>Total</td><td class="n">${inr(i.total_paise)}</td></tr>${i.paid_paise ? `<tr><td>Payment Received</td><td class="n">(−) ${inr(i.paid_paise)}</td></tr>` : ''}${closed ? '' : `<tr class="due"><td>Balance Due</td><td class="n">${inr(due)}</td></tr>`}</table></div>
    ${i.notes || payItems(S).length || S.invoice_footer || i.payments.length || (T && T.has_qr) ? `<div class="vi-notes${T && T.has_qr ? ' hasqr' : ''}"><div class="nl">${payItems(S).length ? '<div class="pis">' : ''}${payItems(S).map((p) => `<div class="pi">${p.t ? `<u>${esc(p.t.toUpperCase())}</u><br>` : ''}${lines(p.x.replace(/(IFSC[^\n(]*?)\s*\(([^)\n]+)\)/i, '$1\nBranch: $2'))}</div>`).join('')}${payItems(S).length ? '</div>' : ''}${i.notes ? `<p>${lines(i.notes)}</p>` : ''}${S.invoice_footer ? `<p class="ft">${esc(S.invoice_footer)}</p>` : ''}</div>${T && T.has_qr ? `<div class="vi-qr"><img src="${tplUrl(T, 'qr')}" alt="">${S.qr_caption ? `<div>${esc(S.qr_caption)}</div>` : ''}</div>` : ''}<div class="vi-sign"><div class="gap">${T && T.has_signature ? `<img src="${tplUrl(T, 'signature')}" alt="">` : ''}</div><div>Authorised Signatory</div></div>${i.payments.length ? `<p class="ft"><b>Receipts:</b> ${i.payments.map((p) => `${esc(p.rec_no)} (${inr(p.amount_paise)}, ${dt(p.pay_date)})`).join('; ')}</p>` : ''}</div>` : `<div class="vi-sign"><div class="gap">${T && T.has_signature ? `<img src="${tplUrl(T, 'signature')}" alt="">` : ''}</div><div>Authorised Signatory</div></div>`}
    ${tc.length ? `<div class="vi-terms"><span>Terms &amp; Conditions</span><ol>${tc.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></div>` : ''}
  </div>`;
}

route(/^\/invoice\/(\d+)$/, async ([id]) => {
  const [i, T] = await Promise.all([GET('/api/invoices/' + id), getTpl()]), S = T.settings, billing = can('admin', 'advocate', 'accounts');
  view(`<div class="row sp noprint"><a class="btn ghost sm" href="#/" data-back>← Back</a><div class="row">
    ${billing && i.status === 'draft' ? '<button class="btn gold sm" id="iss">Issue to client</button>' : ''}
    ${billing && ['sent', 'part_paid'].includes(i.status) ? '<button class="btn sm" id="rcv">Record payment</button><button class="btn sm ghost" id="rmd">Send reminder with pay link</button>' : ''}
    ${billing && ['draft', 'sent'].includes(i.status) ? '<button class="btn red sm" id="cxl">Cancel</button>' : ''}${billing && i.status !== 'cancelled' ? '<button class="btn sm gold" id="snd">Send</button>' : ''}${billing ? '<button class="btn sm ghost" id="cln">Clone</button><button class="btn sm ghost" id="rcr">Make recurring</button>' : ''}${billing && i.share_token ? '<button class="btn sm ghost" id="cpl">Copy link</button>' : ''}${billing ? '<a class="btn sm" href="/api/invoices/' + i.id + '/pdf" download>Download PDF</a>' : ''}<button class="btn sm" data-print>Print</button></div></div>
    ${sheetFor(T, invoiceSheet(i, S, T))}`);
  const act = (sel, fn) => { const b = $(sel); if (b) b.onclick = fn; };
  act('#iss', async () => { await POST(`/api/invoices/${id}/issue`); go(); });
  act('#cxl', async () => { if (sure('Cancel this invoice?')) { await POST(`/api/invoices/${id}/cancel`); go(); } });
  act('#rmd', async () => { try { const r = await POST(`/api/invoices/${id}/remind`); toast('Reminder sent by ' + r.sent.join(' and ') + '.'); } catch (x) { toast(x.message, true); } });
  act('#rcv', () => recordPaymentModal(i.client_id, i.id, i.total_paise - i.paid_paise));
  act('#snd', () => sendInvoiceModal(i));
  act('#cln', () => cloneInvoice(i));
  act('#rcr', () => recurringForm({ client_id: i.client_id, subject: i.subject, notes: i.notes, items: i.items, matter_id: i.matter_id }, () => { location.hash = '#/accounts/recurring'; }));
  act('#cpl', async () => { try { await navigator.clipboard.writeText(`${location.origin}/#/inv/${i.share_token}`); toast('Invoice link copied'); } catch (e) { toast(`${location.origin}/#/inv/${i.share_token}`); } });
});

route(/^\/receipt\/(\d+)$/, async ([id]) => {
  const [p, T] = await Promise.all([GET('/api/payments/' + id), getTpl()]), S = T.settings;
  view(`<div class="row sp noprint"><a class="btn ghost sm" href="#/" data-back>← Back</a><button class="btn sm" data-print>Print</button></div>
    ${sheetFor(T, `<div class="dochead"><h1>${esc(S.receipt_title)}</h1><div class="meta"><div><span>Receipt No.</span><b>${esc(p.rec_no)}</b></div><div><span>Date</span><b>${dt(p.pay_date)}</b></div></div></div>
    <p class="rtext">Received with thanks from <b>${esc(p.client_name)}</b> the sum of <b>${inr(p.amount_paise)}</b> (${inWords(p.amount_paise)}) by ${esc(p.mode)}${p.reference ? ` (ref. ${esc(p.reference)})` : ''}${p.inv_no ? ` against invoice ${esc(p.inv_no)}` : ''}.</p>${p.notes ? `<p class="inote">${esc(p.notes)}</p>` : ''}
    ${signBlock(S)}`)}`);
});

async function recordPaymentModal(clientId, invoiceId, amountPaise) {
  const f = [];
  if (!clientId) f.push({ name: 'client_id', label: 'Client', type: 'select', options: await clientOpts(), required: true });
  f.push({ name: 'amount', label: 'Amount (₹)', type: 'number', step: '0.01', value: amountPaise ? amountPaise / 100 : '', required: true }, { name: 'mode', label: 'How did they pay?', type: 'select', options: MODE_OPTS },
    { name: 'pay_date', label: 'Date', type: 'date', value: today() }, { name: 'reference', label: 'Reference (UTR / cheque no.)' }, { name: 'notes', label: 'Note' });
  ask('Record payment', f, 'Save & issue receipt', async (v) => { const r = await POST('/api/payments', { ...v, client_id: clientId || v.client_id, invoice_id: invoiceId || null }); toast('Receipt ' + r.rec_no); go(); });
}

/* Bank mailbox: the firm's bank e-mails (ICICI statements / alerts) are read automatically */
async function bankMailCard(canEdit) {
const m = await GET('/api/bank/mailbox').catch(() => null); if (!m) return;
const host = document.getElementById('bmhost'); if (!host) return;
const box = document.createElement('details'); box.className = 'card noprint';
box.innerHTML = '<summary style="cursor:pointer"><b>Fetch bank entries by e-mail</b> <span class="mute">(set up once)</span></summary><p class="mute">The bank sends statements and debit / credit alerts to one e-mail address. Give that mailbox here; the portal logs in, reads the bank e-mails and adds the entries below. For Gmail use an <b>App Password</b> (Google account → Security → 2-Step Verification → App passwords), not the normal password.</p><p id="bmst" class="mute"></p><button class="btn sm" id="bmset" type="button">' + (m.email ? 'Change settings' : 'Set up') + '</button> ' + (m.email && m.has_password ? '<button class="btn sm gold" id="bmnow" type="button">Check mail now</button> <button class="btn sm ghost" id="bmtest" type="button">Test login</button>' : '');
host.appendChild(box);
box.querySelector('#bmst').textContent = m.email ? (m.enabled ? 'Automatic checking is ON for ' : 'Automatic checking is OFF for ') + m.email + (m.last_run ? ' · last checked ' + new Date(m.last_run).toLocaleString('en-IN') + (m.last_msg ? ' — ' + m.last_msg : '') : '') : 'Not set up yet.';
box.querySelector('#bmset').onclick = () => ask('Bank mailbox', [{ name: 'email', label: 'Mailbox e-mail address (where the bank sends its e-mails)', value: m.email, required: true }, { name: 'password', label: 'Password / App Password' + (m.has_password ? ' (leave blank to keep the saved one)' : ''), type: 'password' }, { name: 'from', label: 'Only read e-mails from senders containing (comma separated)', value: m.from || 'icicibank' }, { name: 'pdf_password', label: 'Statement PDF password, if the bank locks the PDF' + (m.has_pdf_password ? ' (leave blank to keep)' : ''), type: 'password', hint: 'ICICI usually uses a password made from your details; type exactly what the bank told you.' }, { name: 'days', label: 'Look back (days) on each check', type: 'number', value: m.days || 30 }, { name: 'enabled', label: 'Check automatically every 30 minutes', type: 'checkbox', value: m.enabled }], 'Save', async (v) => { await POST('/api/bank/mailbox', v); toast('Saved.'); go(); }, true);
const t = box.querySelector('#bmtest'); if (t) t.onclick = async () => { try { await POST('/api/bank/mailbox/test', {}); toast('Login works.'); } catch (x) { toast(x.message, true); } };
const n = box.querySelector('#bmnow'); if (n) n.onclick = async () => { n.disabled = true; toast('Checking the mailbox…'); try { const r = await POST('/api/bank/mailbox/fetch', {}); if (r.busy) toast('Already checking — try again in a minute.'); else if (r.errors && r.errors.length) toast(r.errors[0], true); else toast(r.mails + ' new bank mail(s): ' + r.statements + ' statement(s) being read, ' + r.alerts + ' alert(s) added.'); setTimeout(go, 1500); } catch (x) { n.disabled = false; toast(x.message, true); } };
}
/* ===== billing hub (office) ===== */
/* ===== Accounts: plain-language layout (17-Dec-2026). Five areas; every old tab key still works as a sub-view. ===== */
const AREAS = [['home', 'Overview'], ['in', 'Money in'], ['out', 'Money out'], ['bc', 'Bank & cash'], ['rep', 'Reports']];
const AREA_GO = { home: 'home', in: 'invoices', out: 'payouts', bc: 'bank', rep: 'rep' };
const SUBS = {
  in: [['invoices', 'Bills'], ['payments', 'Received'], ['recurring', 'Repeating bills']],
  out: [['payouts', 'To pay'], ['sched', 'Repeating payments'], ['payees', 'People we pay']],
  bc: [['bank', 'Bank'], ['cash', 'Cash in hand']],
  rep: [['rep', 'Reports home'], ['reports', 'Full statements'], ['rc', 'Download & send'], ['audit', 'Pack for your CA'], ['ledgers', 'Account statements'], ['heads', 'Categories & starting balances']]
};
const AREA_HELP = {
  in: 'Bills you sent to clients and money they paid you.',
  out: 'What the office has to pay, and what it has paid.',
  bc: 'Upload your bank statement and the portal sorts it. Cash in hand is kept here too.',
  rep: 'Answers in plain words. Your accountant papers are under For your accountant.'
};
const AREA_OF = { home: 'home' };
Object.keys(SUBS).forEach((a) => SUBS[a].forEach(([k]) => { AREA_OF[k] = a; }));
const accRs = (p) => '₹' + Math.round((p || 0) / 100).toLocaleString('en-IN');
const MODE_OPTS = [['upi', 'UPI'], ['bank', 'Bank transfer'], ['cash', 'Cash'], ['cheque', 'Cheque'], ['card', 'Card']];

function accHead(tab) {
  const a = AREA_OF[tab] || 'home';
  const sub = SUBS[a] ? `<div class="row noprint" style="gap:.4rem;margin:0 0 .6rem;flex-wrap:wrap">${SUBS[a].map(([k, l]) => `<a class="btn sm ${tab === k ? '' : 'ghost'}" href="#/accounts/${k}">${l}</a>`).join('')}</div>` : '';
  return `<div class="row sp"><h1>Accounts</h1><button class="btn gold noprint" data-accnew>+ New</button></div>
    <div class="tabs">${AREAS.map(([k, l]) => `<a href="#/accounts/${AREA_GO[k]}" class="${a === k ? 'on' : ''}">${l}</a>`).join('')}</div>${sub}${AREA_HELP[a] ? `<p class="mute">${AREA_HELP[a]}</p>` : ''}`;
}

/* ---- the one "+ New" menu (also the three big buttons on Overview) ---- */
function accNewMenu() {
  const canPay = can('admin', 'accounts');
  const m = show('What do you want to do?', `<div style="display:grid;gap:.5rem;margin-top:.6rem"><button class="btn gold" data-n="bill">Bill a client</button><button class="btn" data-n="recv">Money received</button>${canPay ? '<button class="btn" data-n="paid">Money paid</button>' : ''}</div>
    <p class="mute" style="margin:.9rem 0 .3rem">More</p><div class="row" style="gap:.4rem;flex-wrap:wrap"><button class="btn sm ghost" data-n="rbill">Repeating bill</button>${canPay ? '<button class="btn sm ghost" data-n="rpay">Repeating payment</button><button class="btn sm ghost" data-n="person">Add someone we pay</button>' : ''}<button class="btn sm ghost" data-n="cash">Cash entry</button>${canPay ? '<button class="btn sm ghost" data-n="stmt">Upload bank statement</button>' : ''}</div>`);
  m.el.querySelectorAll('[data-n]').forEach((b) => (b.onclick = () => { m.close(); accQuick(b.dataset.n); }));
}
const accWaitClick = (sel) => { let n = 0; const t = setInterval(() => { const b = $(sel); if (b) { clearInterval(t); b.click(); } else if (++n > 20) clearInterval(t); }, 250); };
function accQuick(k) {
  if (k === 'bill') return billForm();
  if (k === 'recv') return receivedForm();
  if (k === 'paid') return paidForm();
  if (k === 'rbill') return recurringForm({}, () => { location.hash = '#/accounts/recurring'; });
  if (k === 'cash') return cashEntryForm();
  if (k === 'stmt') { location.hash = '#/accounts/bank'; return; }
  if (k === 'rpay') { location.hash = '#/accounts/sched'; accWaitClick('#ns'); return; }
  if (k === 'person') { location.hash = '#/accounts/payees'; accWaitClick('#np'); }
}
if (!window.__accNewBound) {
  window.__accNewBound = 1;
  document.addEventListener('click', (e) => {
    const n = e.target.closest && e.target.closest('[data-accnew]'); if (n) { e.preventDefault(); accNewMenu(); return; }
    const q = e.target.closest && e.target.closest('[data-accq]'); if (q) { e.preventDefault(); accQuick(q.dataset.accq); }
  });
}

/* ---- Bill a client: what is it for + amount, up to three lines; the old Description | Qty | Rate box is kept as an advanced field ---- */
async function billForm(clientId) {
  const [cl, mo] = await Promise.all([clientOpts(), matterOpts()]);
  const f = [{ name: 'client_id', label: 'Client', type: 'select', options: [['', '— choose —'], ...cl], value: clientId || '', required: true }];
  for (let n = 1; n <= 3; n++) f.push({ name: 'd' + n, label: n === 1 ? 'What is it for?' : 'Another item (optional)', ph: n === 1 ? 'Professional fee, hearing on 12 Jan' : '' }, { name: 'a' + n, label: 'Amount (₹)', type: 'number', step: '0.01' });
  f.push({ name: 'inv_date', label: 'Date', type: 'date', value: today() }, { name: 'due_date', label: 'Pay by', type: 'date', value: new Date(Date.now() + 15 * 864e5).toISOString().slice(0, 10) }, { name: 'matter_id', label: 'Case (optional)', type: 'select', options: mo },
    { name: 'subject', label: 'Heading printed on the bill (optional)' }, { name: 'notes', label: 'Notes on the bill (optional)' }, { name: 'lines', label: 'More items, advanced (optional): Description | Qty | Rate', type: 'textarea', ph: 'Drafting of reply | 2 | 5000' });
  return ask('Bill a client', f, 'Create bill', async (v) => {
    const items = [];
    for (let n = 1; n <= 3; n++) {
      const d = v['d' + n], a = v['a' + n];
      if (!d && !a) continue;
      if (!d || !(+a > 0)) throw new Error('Item ' + n + ': give both what it is for and the amount.');
      items.push({ description: d, qty: 1, rate: +a });
    }
    if (v.lines) items.push(...linesToItems(v.lines));
    if (!items.length) throw new Error('Add at least one item with an amount.');
    const r = await POST('/api/invoices', { client_id: v.client_id, matter_id: v.matter_id || null, inv_date: v.inv_date, due_date: v.due_date, subject: v.subject, notes: v.notes, items });
    toast('Bill ' + r.inv_no + ' created. Open it and press Issue to send it to the client.'); location.hash = '#/invoice/' + r.id;
  }, true);
}

/* ---- Money received: choose the bill it is against (or none) ---- */
async function receivedForm() {
  const [cl, invs] = await Promise.all([clientOpts(), GET('/api/invoices').catch(() => [])]);
  const open = invs.filter((i) => ['sent', 'part_paid'].includes(i.status) && i.total_paise > i.paid_paise);
  return ask('Money received', [
    { name: 'invoice_id', label: 'Against which bill?', type: 'select', options: [['', 'Not against a bill'], ...open.map((i) => [i.id, `${i.client_name} · ${i.inv_no} · pending ${inr(i.total_paise - i.paid_paise)}`])] },
    { name: 'client_id', label: 'Client (only if not against a bill)', type: 'select', options: [['', '— choose —'], ...cl] },
    { name: 'amount', label: 'Amount (₹)', type: 'number', step: '0.01', required: true }, { name: 'mode', label: 'How did they pay?', type: 'select', options: MODE_OPTS },
    { name: 'pay_date', label: 'Date', type: 'date', value: today() }, { name: 'reference', label: 'UPI / bank reference or cheque number (optional)' }, { name: 'notes', label: 'Note (optional)' }], 'Save and issue receipt', async (v) => {
    const inv = open.find((i) => String(i.id) === String(v.invoice_id)), cid = inv ? inv.client_id : v.client_id;
    if (!cid) throw new Error('Choose the bill or the client.');
    const r = await POST('/api/payments', { client_id: cid, invoice_id: inv ? inv.id : null, amount: v.amount, mode: v.mode, pay_date: v.pay_date, reference: v.reference, notes: v.notes });
    toast('Receipt ' + r.rec_no); go();
  });
}

/* ---- Money paid: one form; a new person is created on the spot ---- */
async function paidForm() {
  if (!can('admin', 'accounts')) return toast('Only the accounts team can record payments.', true);
  const pe = (await GET('/api/payees')).filter((x) => x.active);
  const st = {};
  return ask('Money paid', [
    { name: 'payee_id', label: 'Paid to', type: 'select', options: [['', '— choose —'], ...pe.map((x) => [x.id, x.name]), ['new', 'Someone new (type the name below)']] },
    { name: 'new_name', label: 'Name, if someone new' }, { name: 'head', label: 'For what?', required: true, ph: 'Court fees, Junior fee, Office rent, Travel' },
    { name: 'amount', label: 'Amount (₹)', type: 'number', step: '0.01', required: true }, { name: 'when', label: 'Status', type: 'select', options: [['paid', 'Already paid'], ['later', 'To pay later']] },
    { name: 'on', label: 'Date (paid on, or pay by)', type: 'date', value: today() }, { name: 'mode', label: 'Paid by', type: 'select', options: MODE_OPTS.filter((m) => m[0] !== 'card') }, { name: 'reference', label: 'Reference (not needed for cash)' }], 'Save', async (v) => {
    if (v.when === 'paid' && v.mode !== 'cash' && !v.reference) throw new Error('Type the UPI, bank or cheque reference, or choose Cash.');
    let pid = st.pid || v.payee_id;
    if (!pid || pid === 'new') { if (!v.new_name) throw new Error('Choose who was paid, or type the name.'); const r0 = await POST('/api/payees', { kind: 'other', name: v.new_name }); pid = r0.id; st.pid = pid; }
    if (!st.xid) { const r = await POST('/api/payee-payments', { payee_id: pid, head: v.head, amount: v.amount, due_date: v.on }); st.xid = r.id; }
    if (v.when === 'paid') await POST(`/api/payee-payments/${st.xid}/pay`, { mode: v.mode, reference: v.reference, paid_on: v.on });
    toast(v.when === 'paid' ? 'Payment recorded.' : 'Added to the list of payments to make.'); go();
  });
}

function cashEntryForm() {
  return ask('Cash entry', [{ name: 'kind', label: 'Type', type: 'select', options: [['out', 'Cash paid out'], ['in', 'Cash received']] }, { name: 'head', label: 'Category', required: true, ph: 'Stationery, Court fees, Travel…' }, { name: 'amount', label: 'Amount (₹)', type: 'number', step: '0.01', required: true }, { name: 'entry_date', label: 'Date', type: 'date', value: today() }, { name: 'narration', label: 'Note' }], 'Save', async (v) => { await POST('/api/cash', v); go(); });
}

/* 79zc: the overdue bills as the books count them: Map of bill id -> money still due on it, or null when the books did not answer */
function accOverdue(B) {
  if (!B || !Array.isArray(B.overdue_ids)) return null;
  const due = new Map(); (B.receivables || []).forEach((r) => (r.invoices || []).forEach((i) => due.set(i.id, i.due_paise)));
  const m = new Map(); B.overdue_ids.forEach((id) => m.set(id, due.has(id) ? due.get(id) : 0)); return m;
}
/* ---- Overview ---- */
async function accHome(head) {
  const canPay = can('admin', 'accounts'), E = (x, d) => x.catch(() => d), td = today(), mon = td.slice(0, 7);
  const wk = new Date(Date.now() + 19800000 + 7 * 864e5).toISOString().slice(0, 10);
  const [B, inv, claims, due, bs] = await Promise.all([E(GET('/api/books'), null), E(GET('/api/invoices'), []), E(GET('/api/upi-claims'), []), E(GET('/api/payee-payments?status=due'), []), E(GET('/api/bank/summary'), {})]);
  const bal = (i) => i.total_paise - i.paid_paise, open = inv.filter((i) => ['sent', 'part_paid'].includes(i.status) && bal(i) > 0), over = open.filter((i) => i.due_date && i.due_date < td);
  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0), owe = B ? B.receivable_paise : sum(open, bal);
  // 79za: when the books answer, overdue comes from the same list as the total owed (payments set off against the oldest bill first), so it is never more than the total
  const overSum = Math.min(B && B.overdue_paise != null ? B.overdue_paise : sum(over, bal), Math.max(owe, 0)), overN = B && B.overdue_count != null ? B.overdue_count : over.length;
  const pend = claims.filter((c) => c.status === 'pending'), drafts = inv.filter((i) => i.status === 'draft'), dueSum = sum(due, (x) => x.amount_paise), dueWk = due.filter((x) => x.due_date <= wk).length;
  const payable = dueSum, noOpen = B && !B.opening.cash && !B.opening.bank && !B.rows.length, cb = B ? B.cash_paise + B.bank_book_paise : 0;
  const rows = B ? B.rows.filter((r) => String(r.date).slice(0, 7) === mon) : [], rin = sum(rows.filter((r) => r.kind === 'in'), (r) => r.paise), rout = sum(rows.filter((r) => r.kind === 'out'), (r) => r.paise);
  const unsorted = (bs.unmatched || 0) + (bs.suggested || 0), bankTotal = Object.keys(bs).filter((k) => !['errors', 'ai'].includes(k)).reduce((s, k) => s + (+bs[k] || 0), 0);
  const att = [];
  if (pend.length) att.push([`${pend.length} client${pend.length > 1 ? 's say' : ' says'} they have paid`, sum(pend, (c) => c.amount_paise), 'Check', '#/accounts/invoices']);
  if (overN) att.push([`${overN} bill${overN > 1 ? 's are' : ' is'} overdue`, overSum, 'Open', '#/accounts/invoices?f=overdue']);
  if (canPay && due.length) att.push([`${due.length} payment${due.length > 1 ? 's are' : ' is'} due`, dueSum, 'Pay', '#/accounts/payouts']);
  if (unsorted) att.push([`${unsorted} bank line${unsorted > 1 ? 's are' : ' is'} not sorted`, 0, 'Sort', '#/accounts/bank?status=unmatched']);
  if (drafts.length) att.push([`${drafts.length} bill${drafts.length > 1 ? 's' : ''} not yet sent`, 0, 'Open', '#/accounts/invoices?f=draft']);
  if (B) B.checks.filter((c) => c.level === 'warn' && !/#\/accounts\/(bank|invoices)$/.test(c.href)).forEach((c) => att.push([c.text, 0, 'Open', c.href]));
  const steps = [[!noOpen, 'Set your starting balance', '#/accounts/heads'], [inv.length > 0, 'Bill a client', null], [bankTotal > 0, 'Upload a bank statement', '#/accounts/bank']];
  const first = canPay && steps.some((x) => !x[0]) && !inv.length && !bankTotal;
  view(`${head}
    <div class="row noprint" style="gap:.5rem;flex-wrap:wrap;margin:.2rem 0 .8rem"><button class="btn gold" data-accq="bill">Bill a client</button><button class="btn" data-accq="recv">Money received</button>${canPay ? '<button class="btn" data-accq="paid">Money paid</button>' : ''}</div>
    ${first ? `<div class="card"><h2>Get started in three steps</h2><ul class="list">${steps.map(([ok, t, h], n) => `<li><span>${ok ? '✓' : n + 1 + '.'} ${t}</span>${ok ? '' : h ? `<a class="btn sm" href="${h}">Open</a>` : '<button class="btn sm" data-accq="bill">Open</button>'}</li>`).join('')}</ul></div>` : ''}
    <div class="grid">
      <a class="stat" href="#/accounts/invoices"><b style="font-size:20px">${accRs(owe)}</b><span>Clients owe you</span>${overSum ? `<div style="color:var(--bad);font-size:12px">${accRs(overSum)} overdue</div>` : ''}</a>
      <a class="stat" href="#/accounts/payouts"><b style="font-size:20px">${accRs(payable)}</b><span>You have to pay</span>${dueWk ? `<div class="mute" style="font-size:12px">${dueWk} due this week</div>` : ''}</a>
      ${!B ? '<div class="stat"><b style="font-size:20px">—</b><span>In bank and cash</span></div>' : noOpen ? '<a class="stat" href="#/accounts/heads"><b style="font-size:16px">Set your starting balance</b><span>In bank and cash</span></a>' : `<a class="stat" href="#/accounts/bank"><b style="font-size:20px">${accRs(cb)}</b><span>In bank and cash</span><div class="mute" style="font-size:12px">as per your entries</div></a>`}
    </div>
    <p class="mute" style="margin:.7rem 0">This month: <b style="color:var(--ok)">Received ${accRs(rin)}</b> · <b style="color:var(--bad)">Paid out ${accRs(rout)}</b></p>
    <div class="card"><h2>Needs your attention</h2>${att.length ? `<ul class="list">${att.slice(0, 6).map(([t, a, b, h]) => `<li><span>${esc(t)}</span><span class="row" style="gap:.5rem">${a ? `<b>${accRs(a)}</b>` : ''}<a class="btn sm ghost" href="${h}">${b}</a></span></li>`).join('')}</ul>` : '<p class="mute">All clear. Nothing needs you today.</p>'}</div>`);
}

/* ---- Reports home: plain-language answers; the accountant papers are folded below ---- */
async function accRep(head, p) {
  const B = await GET('/api/books?' + accQ(p)), q = accQ(p);
  const fold = (t, body) => `<details><summary class="mute" style="cursor:pointer">${t}</summary>${body}</details>`;
  view(`${head}${accPeriodBar(p, 'rep')}
    <div class="grid2">
      <div class="card"><h2>Who owes me</h2><p class="mute">Fees clients have not yet paid, oldest first.</p><b style="font-size:18px">${accRs(B.receivable_paise)}</b>${fold('Show the list', accRecv(B))}</div>
      <div class="card"><h2>Money in and out this year</h2><p class="mute">What came in, what went out, and what is left over.</p><b style="font-size:18px">${accRs(B.total_income_paise)} in · ${accRs(B.total_expense_paise)} out · ${accRs(Math.abs(B.surplus_paise))} ${B.surplus_paise < 0 ? 'short' : 'left over'}</b>${fold('Show the details', `<div class="tw">${accIE(B)}</div>`)}</div>
      <div class="card"><h2>Month by month</h2><p class="mute">How each month went.</p>${fold('Show the table', accMonths(B))}</div>
      <div class="card"><h2>Send to my CA</h2><p class="mute">One pack with everything your accountant asks for.</p><a class="btn gold" href="#/accounts/audit?${q}">Open the pack</a> <a class="btn ghost" href="#/accounts/rc?${q}">Download or send reports</a></div>
    </div>
    <div class="card"><h2>For your accountant</h2><p class="mute">The standard papers, with their usual names.</p><ul class="list"><li><span>Full statements <span class="mute">(income and expenditure, statement of affairs, trial balance, day book)</span></span><a class="btn sm ghost" href="#/accounts/reports?${q}">Open</a></li><li><span>Account statements <span class="mute">(ledgers of each client, person we pay and category)</span></span><a class="btn sm ghost" href="#/accounts/ledgers">Open</a></li><li><span>Categories and starting balances <span class="mute">(heads of account, opening balances)</span></span><a class="btn sm ghost" href="#/accounts/heads">Open</a></li></ul></div>`);
  accBind('rep');
}

route(/^\/(?:billing|accounts)(?:\/(\w+))?$/, async ([tab = 'home'], p) => {
  const head = accHead(tab);
  if (tab === 'home') { await accHome(head);
  } else if (tab === 'rep') { await accRep(head, p);
  } else if (tab === 'invoices') {
    
    const [rows, claims, BK] = await Promise.all([GET('/api/invoices'), GET('/api/upi-claims').catch(() => []), GET('/api/books').catch(() => null)]), pend = claims.filter((c) => c.status === 'pending');
    const claimCard = pend.length ? `<div class="card"><h2>Clients say they have paid</h2><p class="mute">Clients say they have paid by UPI or bank transfer. They confirm by themselves when the UTR shows in an imported bank statement; otherwise tick them here after seeing the credit.</p><div class="tw"><table><tr><th>For</th><th>UTR</th><th class="n">Amount</th><th></th></tr>${pend.map((c) => `<tr><td>${esc(c.label || c.ref)}</td><td>${esc(c.utr)}</td><td class="n">${inr(c.amount_paise)}</td><td><button class="btn sm gold" data-uc="${c.id}">Money received</button> <button class="btn sm ghost" data-ur="${c.id}">Reject</button></td></tr>`).join('')}</table></div></div>` : '';
    const td = today(), sq = { v: '' };
    const openI = (i) => ['sent', 'part_paid'].includes(i.status) && i.total_paise > i.paid_paise;
    // 79zc: Overdue here is counted the same way as the Accounts total (the books: a client's payments are set off against the oldest bill first).
    // The list of overdue bills and the amount left on each come from the books; bill-by-bill counting is used only when the books do not answer.
    const OV = accOverdue(BK), isOver = (i) => (OV ? OV.has(i.id) : openI(i) && i.due_date && i.due_date < td), leftOf = (i) => (OV && OV.has(i.id) ? OV.get(i.id) : i.total_paise - i.paid_paise);
    const FIL = { all: () => true, collect: openI, overdue: isOver, paid: (i) => i.status === 'paid', draft: (i) => i.status === 'draft' };
    let fq = FIL[p.get('f')] ? p.get('f') : 'all';
    try { if (FIL[p.get('f')]) localStorage.setItem('acc_bills_f', fq); else if (!p.get('f') && FIL[localStorage.getItem('acc_bills_f')]) fq = localStorage.getItem('acc_bills_f'); } catch (e) { /* storage blocked: keep All */ }
    const FL = [['all', 'All'], ['collect', 'To collect'], ['overdue', 'Overdue'], ['paid', 'Paid'], ['draft', 'Not sent']];
    const act = (i) => i.status === 'draft' ? `<a class="btn sm" href="#/invoice/${i.id}">Send</a>` : isOver(i) ? `<a class="btn sm gold" href="#/invoice/${i.id}">Open to remind</a>` : openI(i) ? `<button class="btn sm gold" data-rcv="${i.id}">Money received</button>` : `<a class="btn sm ghost" href="#/invoice/${i.id}">Open</a>`;
    const bRows = (list) => list.map((i) => `<tr><td><a href="#/invoice/${i.id}"><b>${esc(i.client_name)}</b></a><div class="mute">${esc(i.inv_no)} · ${dt(i.inv_date)} · of ${inr(i.total_paise)}</div></td><td class="n">${inr(i.status === 'paid' || i.status === 'cancelled' ? i.paid_paise : i.status === 'draft' ? i.total_paise : isOver(i) ? leftOf(i) : i.total_paise - i.paid_paise)}</td><td>${isOver(i) ? pill('overdue', 'bad') : sp(i.status)}</td><td>${act(i)}</td></tr>`).join('') || '<tr><td colspan="4" class="mute">Nothing here.</td></tr>';
    const bTable = () => { const q = sq.v.toLowerCase(), list = sortInv(rows, invSortKey()).filter((i) => FIL[fq](i) && (!q || (i.client_name + ' ' + i.inv_no).toLowerCase().includes(q))); return `<table><tr><th>Client / bill</th><th class="n">Amount</th><th></th><th></th></tr>${bRows(list)}</table>`; };
    view(`${head}${claimCard}<div class="row sp noprint" style="margin-bottom:.6rem;gap:.5rem;flex-wrap:wrap"><span class="row" style="gap:.3rem;flex-wrap:wrap">${FL.map(([k, l]) => `<a class="btn sm ${fq === k ? '' : 'ghost'}" href="#/accounts/invoices?f=${k}">${l} (${rows.filter(FIL[k]).length})</a>`).join('')}</span><span class="row" style="gap:.5rem"><input id="invq" type="search" placeholder="Search client or bill no." style="width:auto">${invSortSel(invSortKey())}</span></div>
      <div class="card"><div class="tw" id="btab">${rows.length ? bTable() : '<p class="mute">No bills yet. Send your first one.</p><button class="btn gold" data-accq="bill">Bill a client</button>'}</div></div>`);
    const redraw = () => { const t = $('#btab'); if (t && rows.length) { t.innerHTML = bTable(); wireRcv(); } };
    const wireRcv = () => $$('[data-rcv]').forEach((b) => (b.onclick = () => { const i = rows.find((x) => String(x.id) === b.dataset.rcv); recordPaymentModal(i.client_id, i.id, i.total_paise - i.paid_paise); }));
    wireRcv(); if ($('#invq')) $('#invq').oninput = (e) => { sq.v = e.target.value; redraw(); };
    
    $$('[data-uc]').forEach((b) => (b.onclick = async () => { await POST(`/api/upi-claims/${b.dataset.uc}/confirm`); go(); }));
    $$('[data-ur]').forEach((b) => (b.onclick = async () => { if (sure('Reject this claim? The client will have to submit the reference again.')) { await POST(`/api/upi-claims/${b.dataset.ur}/reject`); go(); } }));
    $('#invsort').onchange = (e) => { invSortSave(e.target.value); redraw(); };
    // New bill: the + New button (billForm) replaces the old textarea form
  } else if (tab === 'recurring') {
    const rows = await GET('/api/recurring'), unitTxt = (p) => `every ${p.every_n > 1 ? p.every_n + ' ' : ''}${p.unit}${p.every_n > 1 ? 's' : ''}`;
    view(`${head}<div class="row sp" style="margin-bottom:.8rem"><span class="mute">${rows.length} recurring invoice${rows.length === 1 ? '' : 's'} — created automatically on the date; sent to the client too if you tick "send automatically".</span><button class="btn" id="add">New recurring invoice</button></div>
      <div class="card"><div class="tw">${rows.length ? `<table><tr><th>Client</th><th>What</th><th>Repeats</th><th>Next invoice</th><th class="n">Amount</th><th>Sending</th><th>Status</th><th></th></tr>${rows.map((p) => `<tr><td>${esc(p.client_name || '')}</td><td>${esc(p.name || p.subject || (p.items[0] && p.items[0].description.split('\n')[0]) || '')}</td><td>${unitTxt(p)}</td><td>${dt(p.next_date)}</td><td class="n">${inr(p.items.reduce((a, x) => a + Math.round(x.qty * x.rate_paise), 0))}</td><td>${p.auto_send ? ['email', 'whatsapp'].filter((c) => p['send_' + c]).join(' + ') || 'auto' : 'draft for review'}</td><td>${sp(p.status)}${p.last_error ? `<div class="err" style="font-size:10px">${esc(p.last_error)}</div>` : ''}</td><td class="row" style="gap:.3rem"><button class="btn sm ghost" data-ed="${p.id}">Edit</button><button class="btn sm ghost" data-run="${p.id}">Create now</button><button class="btn sm ghost" data-tg="${p.id}">${p.status === 'active' ? 'Pause' : 'Resume'}</button><button class="btn sm red" data-del="${p.id}">Delete</button></td></tr>`).join('')}</table>` : '<p class="mute">No recurring invoices yet. Open any invoice and press "Make recurring", or use the button above.</p>'}</div></div>`);
    const by = (id) => rows.find((p) => String(p.id) === String(id));
    $('#add').onclick = () => recurringForm({}, go);
    document.querySelectorAll('[data-ed]').forEach((b) => (b.onclick = () => recurringForm(by(b.dataset.ed), go)));
    document.querySelectorAll('[data-tg]').forEach((b) => (b.onclick = async () => { await POST(`/api/recurring/${b.dataset.tg}/toggle`); go(); }));
    document.querySelectorAll('[data-run]').forEach((b) => (b.onclick = async () => { if (!sure('Create the next invoice from this profile right now (as a draft)?')) return; try { const r = await POST(`/api/recurring/${b.dataset.run}/run`); toast('Created ' + r.inv_no); location.hash = '#/invoice/' + r.id; } catch (e) { toast(e.message, true); } }));
    document.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { if (!sure('Delete this recurring invoice? Invoices already created are kept.')) return; await DEL('/api/recurring/' + b.dataset.del); go(); }));
  } else if (tab === 'payments') {
    const rows = await GET('/api/payments');
    view(`${head}<div class="row sp" style="margin-bottom:.8rem"><span class="mute">${rows.length} receipts. Each receipt is numbered and can be sent to the client.</span><button class="btn gold" id="add">Money received</button></div><div class="card"><div class="tw"><table><tr><th>Receipt</th><th>Client</th><th>Date</th><th>Mode</th><th class="n">Amount</th></tr>${rows.map((p) => `<tr><td><a href="#/receipt/${p.id}">${esc(p.rec_no)}</a></td><td>${esc(p.client_name)}</td><td>${dt(p.pay_date)}</td><td>${esc(p.mode)}</td><td class="n">${inr(p.amount_paise)}</td></tr>`).join('')}</table></div></div>`);
    $('#add').onclick = () => receivedForm();
  } else if (tab === 'cash') {
    const from = p.get('from') || today().slice(0, 8) + '01', to = p.get('to') || today();
    const c = await GET(`/api/cash?from=${from}&to=${to}`);
    view(`${head}<form class="row noprint" id="rf" style="margin-bottom:.8rem"><input type="date" name="from" value="${from}" style="width:auto"><input type="date" name="to" value="${to}" style="width:auto"><button class="btn ghost">Show</button><button type="button" class="btn" id="add">Cash entry</button></form>
      <div class="card"><div class="tw"><table><tr><th>Date</th><th>Category</th><th>Note</th><th class="n">Money in</th><th class="n">Money out</th><th class="n">Balance</th></tr>
      <tr><td colspan="5"><b>Opening balance</b></td><td class="n"><b>${inr(c.opening_paise)}</b></td></tr>
      ${c.rows.map((r) => `<tr><td>${dt(r.entry_date)}</td><td>${esc(r.head)}</td><td>${esc(r.narration || '')}</td><td class="n">${r.kind === 'in' ? inr(r.amount_paise) : ''}</td><td class="n">${r.kind === 'out' ? inr(r.amount_paise) : ''}</td><td class="n">${inr(r.balance_paise)}</td></tr>`).join('')}
      <tr><td colspan="5"><b>Closing balance</b></td><td class="n"><b>${inr(c.closing_paise)}</b></td></tr></table></div></div>`);
    $('#rf').onsubmit = (e) => { e.preventDefault(); location.hash = `#/accounts/cash?from=${e.target.from.value}&to=${e.target.to.value}`; };
    $('#add').onclick = () => cashEntryForm();
  } else if (tab === 'bank') {
    const st = p.get('status') || '', canEdit = can('admin', 'accounts');
    const [rows, sum, imps, errs] = await Promise.all([GET('/api/bank' + (st && st !== 'posted' ? '?status=' + st : '')), GET('/api/bank/summary'), GET('/api/bank/imports'), GET('/api/bank/errors')]);
    const list = st === 'posted' ? rows.filter((x) => ['matched', 'tagged'].includes(x.status)) : rows, busy = imps.find((i) => i.status === 'processing');
    const TABS = [['', 'All'], ['unmatched', `To sort${sum.unmatched ? ' (' + sum.unmatched + ')' : ''}`], ['suggested', `Suggested${sum.suggested ? ' (' + sum.suggested + ')' : ''}`], ['posted', 'Done'], ['ignored', 'Ignored']];
    view(`${head}<div id="bmhost"></div>
      ${canEdit ? `<div class="card noprint"><b>Upload your bank statement</b><p class="mute">Upload the statement as <b>PDF</b> (read by AI, pages are sent to the AI service) or <b>CSV</b>. Entries are sorted automatically to your clients and payees; anything unclear is left for you. Nothing is lost if you stop midway — the list stays exactly as you left it.</p>
        <input type="file" id="bf" accept=".pdf,.csv,application/pdf,text/csv"> <button class="btn sm ghost" id="addln" type="button">Add a missed line</button> ${sum.ai ? '<button class="btn sm ghost" id="aiall" type="button">Sort remaining with AI</button>' : ''}
        ${busy ? `<p class="mute" id="prog">Reading ${esc(busy.filename || '')}: page ${busy.pages_done} of ${busy.pages_total || '…'} ${busy.message ? '— ' + esc(busy.message) : ''}</p>` : ''}
        ${imps[0] && imps[0].status === 'failed' ? `<p class="err">${esc(imps[0].message || '')}</p>` : ''}</div>` : ''}
      ${errs.length ? `<div class="card" style="border-left:4px solid #b7791f"><h2>Needs correction (${errs.length})</h2><p class="mute">These lines could not be read properly. Fix them below, or dismiss. They stay here until you do.</p><div class="tw"><table><tr><th>As read</th><th>Why</th><th></th></tr>${errs.map((e) => `<tr><td>${esc(e.raw)}</td><td class="mute">${esc(e.reason || '')}</td><td>${canEdit ? `<button class="btn sm gold" data-ef="${e.id}">Correct</button> <button class="btn sm ghost" data-ed="${e.id}">Dismiss</button>` : ''}</td></tr>`).join('')}</table></div></div>` : ''}
      <div class="tabs">${TABS.map(([k, l]) => `<a href="#/accounts/bank?status=${k}" class="${st === k ? 'on' : ''}">${l}</a>`).join('')}</div>
      ${canEdit ? `<div class="row noprint" style="margin:.5rem 0;gap:.4rem;flex-wrap:wrap"><span class="mute" id="selc">0 selected</span><button class="btn sm" data-b="assign">Say who this was…</button><button class="btn sm gold" data-b="confirm">Confirm selected</button><button class="btn sm ghost" data-b="ignore">Ignore</button><button class="btn sm ghost" data-b="reopen">Reopen</button>${sum.ai ? '<button class="btn sm ghost" data-b="ai">Re-sort with AI</button>' : ''}</div>` : ''}
      <div class="card"><div class="tw"><table><tr>${canEdit ? '<th><input type="checkbox" id="all"></th>' : ''}<th>Date</th><th>Description</th><th class="n">Money out</th><th class="n">Money in</th><th>Who / category</th><th></th></tr>${list.map((b) => `<tr>${canEdit ? `<td><input type="checkbox" class="sel" value="${b.id}"></td>` : ''}<td>${dt(b.txn_date)}</td><td>${esc(b.narration || '')}<div class="mute">${esc(b.ref || '')}${b.remark ? ' · ' + esc(b.remark) : ''}</div></td><td class="n">${b.debit_paise ? inr(b.debit_paise) : ''}</td><td class="n">${b.credit_paise ? inr(b.credit_paise) : ''}</td>
      <td>${b.party_name ? `<b>${esc(b.party_name)}</b> <span class="mute">${esc(b.party_kind || '')}${b.by_ai ? ' · AI' : ''}</span>` : '<span class="mute">—</span>'}${b.head ? `<div class="mute">${esc(b.head)}</div>` : ''}</td>
      <td>${sp(b.status)}${canEdit && !['matched', 'tagged'].includes(b.status) ? ` <button class="btn sm ghost" data-ed1="${b.id}" title="Edit">✎</button>` : ''}${canEdit && b.credit_paise && !['matched', 'ignored', 'tagged'].includes(b.status) ? ` <button class="btn sm gold" data-m="${b.id}">Match to invoice</button>` : ''}</td></tr>`).join('') || `<tr><td colspan="7" class="mute">Nothing here yet. Upload a PDF or CSV statement from your bank above.</td></tr>`}</table></div></div>`);
    if (busy) setTimeout(() => { if (location.hash.includes('/accounts/bank')) go(); }, 3000);
if (canEdit) bankMailCard(canEdit);
    $$('[data-ig]').forEach((b) => (b.onclick = async () => { await POST(`/api/bank/${b.dataset.ig}/ignore`); go(); }));
    if (canEdit) {
      const up = async (f) => { const fd = new FormData(); fd.append('file', f); const r = await fetch('/api/bank/import-pdf', { method: 'POST', body: fd, headers: { 'X-Requested-With': 'kcportal' } }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Upload failed.'); return j; };
      $('#bf').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try {
        if (/\.pdf$/i.test(f.name)) { await up(f); toast('Statement uploaded — reading it now. You can leave this page; it continues.'); } else { const r = await POST('/api/bank/import', { csv: await f.text() }); toast(`${r.added} new, ${r.duplicates} already there${r.unreadable ? ', ' + r.unreadable + ' need correction' : ''}.`); } go(); } catch (x) { toast(x.message, true); } };
      const sel = () => $$('.sel:checked').map((x) => +x.value), upd = () => { $('#selc').textContent = sel().length + ' selected'; };
      $$('.sel').forEach((x) => (x.onchange = upd)); if ($('#all')) $('#all').onchange = (e) => { $$('.sel').forEach((x) => (x.checked = e.target.checked)); upd(); };
      const lines = ['clients', 'payees'], [cl, pe] = await Promise.all([clientOpts(), GET('/api/payees')]);
      const partyFields = (t) => [{ name: 'client_id', label: 'Client (fees received from)', type: 'select', value: t && t.party_kind === 'client' ? t.party_id : '', options: [['', '— none —'], ...cl] },
        { name: 'payee_id', label: 'Payee (money paid to)', type: 'select', value: t && t.party_kind === 'payee' ? t.party_id : '', options: [['', '— none —'], ...pe.filter((x) => x.active).map((x) => [x.id, `${x.name} (${x.kind})`])] },
        { name: 'name', label: 'Or type any other name', value: t && t.party_kind === 'other' ? t.party_name : '', ph: 'e.g. R K Traders' }, { name: 'head', label: 'Head of account (optional)', value: (t && t.head) || '', ph: 'Fees received / Salary / Stationery' }, { name: 'remark', label: 'Remark (optional)', value: (t && t.remark) || '' },
        { name: 'alias', label: 'Text to look for in future narrations (to remember this)', ph: 'e.g. RK TRADERS', value: '' }, { name: 'remember', label: 'Remember for future statements', type: 'checkbox' }];
      const body = (v) => { const o = { head: v.head, remark: v.remark, remember: !!v.remember, alias: v.alias }; if (v.client_id) Object.assign(o, { party_kind: 'client', party_id: v.client_id }); else if (v.payee_id) Object.assign(o, { party_kind: 'payee', party_id: v.payee_id }); else if (v.name) Object.assign(o, { party_kind: 'other', party_name: v.name }); return o; };
      $$('[data-b]').forEach((b) => (b.onclick = async () => { const ids = sel(); if (!ids.length) return toast('Tick the entries first.', true); const a = b.dataset.b;
        try { if (a === 'assign') return ask(`Assign ${ids.length} entr${ids.length > 1 ? 'ies' : 'y'}`, partyFields(null), 'Save', async (v) => { const r = await POST('/api/bank/bulk', { action: 'assign', ids, ...body(v) }); toast(r.changed + ' updated.'); go(); });
          const r = await POST('/api/bank/bulk', { action: a, ids }); toast(a === 'confirm' ? `${r.confirmed} posted${r.skipped ? ', ' + r.skipped + ' need a client / payee first' : ''}.` : a === 'ai' ? `${r.sorted} sorted.` : `${r.changed} updated.`); go(); } catch (x) { toast(x.message, true); } }));
      if ($('#aiall')) $('#aiall').onclick = async () => { try { toast('Sorting…'); const ids = rows.filter((x) => x.status === 'unmatched').map((x) => x.id); if (!ids.length) return toast('Nothing left to sort.'); const r = await POST('/api/bank/bulk', { action: 'ai', ids }); toast(r.sorted + ' sorted.'); go(); } catch (x) { toast(x.message, true); } };
      $$('[data-ed1]').forEach((b) => (b.onclick = () => { const t = rows.find((x) => x.id == b.dataset.ed1);
        ask('Edit entry', [{ name: 'date', label: 'Date', type: 'date', value: t.txn_date }, { name: 'narration', label: 'Description', value: t.narration || '' }, { name: 'debit', label: 'Money out (₹)', type: 'number', step: '0.01', value: t.debit_paise ? t.debit_paise / 100 : '' }, { name: 'credit', label: 'Money in (₹)', type: 'number', step: '0.01', value: t.credit_paise ? t.credit_paise / 100 : '' }, ...partyFields(t)], 'Save', async (v) => { await PUT('/api/bank/' + t.id, { date: v.date, narration: v.narration, debit: v.debit || 0, credit: v.credit || 0, ...body(v) }); go(); }, true); }));
      $('#addln').onclick = () => ask('Add a missed line', [{ name: 'date', label: 'Date', type: 'date', value: today(), required: true }, { name: 'narration', label: 'Description', required: true }, { name: 'debit', label: 'Money out (₹)', type: 'number', step: '0.01' }, { name: 'credit', label: 'Money in (₹)', type: 'number', step: '0.01' }], 'Add', async (v) => { await POST('/api/bank/entry', v); go(); });
      $$('[data-ef]').forEach((b) => (b.onclick = () => { const e = errs.find((x) => x.id == b.dataset.ef); ask('Correct this line', [{ name: 'date', label: 'Date', type: 'date', required: true }, { name: 'narration', label: 'Description', value: e.raw }, { name: 'debit', label: 'Money out (₹)', type: 'number', step: '0.01' }, { name: 'credit', label: 'Money in (₹)', type: 'number', step: '0.01' }], 'Save entry', async (v) => { await POST(`/api/bank/errors/${e.id}/fix`, v); go(); }); }));
      $$('[data-ed]').forEach((b) => (b.onclick = async () => { await POST(`/api/bank/errors/${b.dataset.ed}/dismiss`); go(); }));
    }
    $$('[data-m]').forEach((b) => (b.onclick = async () => {
      const t = rows.find((x) => x.id == b.dataset.m), invs = (await GET('/api/invoices')).filter((i) => ['sent', 'part_paid'].includes(i.status));
      ask(`Match ${inr(t.credit_paise)} received on ${dt(t.txn_date)}`, [{ name: 'client_id', label: 'Client', type: 'select', value: t.matched_client_id || '', options: [['', '— choose —'], ...(await clientOpts())], required: true },
        { name: 'invoice_id', label: 'Against invoice (optional)', type: 'select', options: [['', 'On account (no invoice)'], ...invs.map((i) => [i.id, `${i.inv_no} · ${i.client_name} · due ${inr(i.total_paise - i.paid_paise)}`])] }], 'Match & issue receipt', async (v) => { const r = await POST(`/api/bank/${t.id}/match`, { client_id: v.client_id, invoice_id: v.invoice_id || null }); toast('Receipt ' + r.rec_no + ' issued.'); go(); });
    }));
  } else if (['payouts', 'sched', 'payees'].includes(tab)) {
    const [pays, scheds, payees, paid] = await Promise.all([GET('/api/payee-payments?status=due'), GET('/api/pay-schedules'), GET('/api/payees'), GET('/api/payee-payments?status=paid')]);
    const KIND = { advocate: 'Advocate', staff: 'Staff', client: 'Client', other: 'Other' }, canPay = can('admin', 'accounts');
    const active = payees.filter((x) => x.active);
    const wk = new Date(Date.now() + 19800000 + 7 * 864e5).toISOString().slice(0, 10);
    view(`${head}<div class="row sp" style="margin-bottom:.8rem"><span class="mute">Scheduled payments to advocates, staff, clients or anyone else. Nothing is paid automatically — each due payment waits here until you pay it and record the reference.</span>
      ${canPay ? `<span class="row">${tab === 'payees' ? '<button class="btn" id="np">Add person</button>' : ''}${tab === 'payouts' ? '<button class="btn gold" id="op">Money paid</button>' : ''}${tab === 'sched' ? '<button class="btn" id="ns">Schedule a payment</button>' : ''}</span>` : ''}</div>
      ${tab === 'payouts' ? `<div class="card"><h2>To pay</h2>${pays.length ? `<div class="row" style="gap:.4rem;margin-bottom:.5rem">${[['all', 'All', pays.length], ['over', 'Overdue', pays.filter((x) => x.overdue).length], ['week', 'Due this week', pays.filter((x) => !x.overdue && x.due_date <= wk).length]].map(([k, l, n]) => `<button class="btn sm ${k === 'all' ? 'gold' : 'ghost'}" data-pf="${k}"${n ? '' : ' disabled'}>${l} (${n})</button>`).join('')}</div><div class="tw"><table><tr><th>Due</th><th>Paid to</th><th>For</th><th class="n">Amount</th><th></th></tr>${pays.map((x) => `<tr data-pk="${x.overdue ? 'over' : x.due_date <= wk ? 'week' : 'later'}"><td>${dt(x.due_date)}${x.overdue ? ' <span class="pill bad">overdue</span>' : ''}</td><td>${esc(x.payee)} <span class="mute">${KIND[x.kind]}${x.upi_id ? ' · ' + esc(x.upi_id) : ''}</span></td><td>${esc(x.head)}</td><td class="n">${inr(x.amount_paise)}</td>
        <td>${canPay ? `<button class="btn sm gold" data-pay="${x.id}">Mark paid</button> <details style="display:inline-block;vertical-align:top"><summary class="btn sm ghost" style="list-style:none;cursor:pointer">More</summary><div style="margin-top:.3rem;min-width:11rem">${x.upi_link ? `<a class="btn sm ghost" style="display:block;margin-bottom:.3rem" href="${esc(x.upi_link)}">Open in UPI app</a>` : ''}<button class="btn sm ghost" style="display:block;width:100%" data-skip="${x.id}">Skip this payment</button></div></details>` : ''}</td></tr>`).join('')}</table></div>` : `<p class="mute">Nothing to pay right now.${canPay ? ' Use <b>Money paid</b> to record a payment you have made.' : ''}</p>`}</div>` : ''}
      ${tab === 'sched' ? `<div class="card"><h2>Schedules</h2>${scheds.length ? `<div class="tw"><table><tr><th>Paid to</th><th>For</th><th class="n">Amount</th><th>Repeats</th><th>Next due</th><th>Ends</th><th></th></tr>${scheds.map((x) => `<tr><td>${esc(x.payee)}</td><td>${esc(x.head)}</td><td class="n">${inr(x.amount_paise)}</td><td>${esc(x.frequency)}</td><td>${x.active ? dt(x.next_due) : '<span class="mute">finished / stopped</span>'}</td><td>${x.end_date ? dt(x.end_date) : '—'}</td>
        <td>${canPay ? `<button class="btn sm ghost" data-st="${x.id}" data-on="${x.active ? 0 : 1}">${x.active ? 'Stop' : 'Resume'}</button>` : ''}</td></tr>`).join('')}</table></div>` : `<p class="mute">No repeating payments yet.${canPay ? ' Use <b>Schedule a payment</b> for things like rent or salary.' : ''}</p>`}</div>` : ''}
      ${tab === 'payees' ? `<div class="card"><h2>People we pay</h2>${payees.length ? `<div class="tw"><table><tr><th>Name</th><th>Type</th><th>UPI ID</th><th>Phone</th></tr>${payees.map((x) => `<tr class="${x.active ? '' : 'mute'}"><td>${esc(x.name)}</td><td>${KIND[x.kind]}</td><td>${esc(x.upi_id || '—')}</td><td>${esc(x.phone || '—')}</td></tr>`).join('')}</table></div>` : `<p class="mute">You have not added anyone yet.${canPay ? ' Use <b>Add person</b> for advocates, staff or vendors you pay.' : ''}</p>`}</div>` : ''}
      ${tab === 'payouts' ? `<div class="card"><h2>Paid</h2>${paid.length ? `<div class="tw"><table><tr><th>Paid on</th><th>Paid to</th><th>For</th><th>How paid / reference</th><th class="n">Amount</th></tr>${paid.slice(0, 40).map((x) => `<tr><td>${dt(x.paid_on)}</td><td>${esc(x.payee)}</td><td>${esc(x.head)}</td><td>${esc(x.mode)} ${esc(x.reference || '')}</td><td class="n">${inr(x.amount_paise)}</td></tr>`).join('')}</table></div>` : '<p class="mute">No payments recorded yet.</p>'}</div>` : ''}`);
    $$('[data-pf]').forEach((b) => (b.onclick = () => { $$('[data-pf]').forEach((o) => o.classList.toggle('gold', o === b)); $$('[data-pf]').forEach((o) => o.classList.toggle('ghost', o !== b)); $$('[data-pk]').forEach((r) => { r.style.display = b.dataset.pf === 'all' || r.dataset.pk === b.dataset.pf ? '' : 'none'; }); }));
    if (canPay) {
      $$('[data-pay]').forEach((b) => (b.onclick = () => ask('Record payment made', [{ name: 'mode', label: 'Paid by', type: 'select', options: ['upi', 'bank', 'cheque', 'cash'] }, { name: 'reference', label: 'UPI ref / UTR / cheque no. (not needed for cash)' }, { name: 'paid_on', label: 'Paid on', type: 'date', value: today() }], 'Save', async (v) => { await POST(`/api/payee-payments/${b.dataset.pay}/pay`, v); go(); })));
      $$('[data-skip]').forEach((b) => (b.onclick = () => ask('Skip this payment', [{ name: 'reason', label: 'Reason' }], 'Skip', async (v) => { await POST(`/api/payee-payments/${b.dataset.skip}/skip`, v); go(); })));
      $$('[data-st]').forEach((b) => (b.onclick = async () => { await PUT('/api/pay-schedules/' + b.dataset.st, { active: b.dataset.on === '1' }); go(); }));
      const po = () => active.map((x) => [x.id, `${x.name} (${KIND[x.kind]})`]);
      if ($('#np')) $('#np').onclick = async () => { const src = await GET('/api/payee-sources'); const f = { kind: 'other' };
        ask('Add payee', [{ name: 'kind', label: 'Payee is a', type: 'select', options: [['advocate', 'Advocate'], ['staff', 'Staff member'], ['client', 'Client'], ['other', 'Other person / vendor']] },
          { name: 'user_id', label: 'If advocate / staff — pick from team', type: 'select', options: [['', '— not from team —'], ...src.team.map((u) => [u.id, `${u.name} (${u.role})`])] },
          { name: 'client_id', label: 'If client — pick client', type: 'select', options: [['', '— not a client —'], ...src.clients.map((c) => [c.id, c.name])] },
          { name: 'name', label: 'Name (filled automatically when picked above)' }, { name: 'upi_id', label: 'UPI ID (for Google Pay)', ph: 'name@okhdfcbank' }, { name: 'phone', label: 'Phone' }, { name: 'bank_details', label: 'Bank details (A/c no., IFSC) — optional' }], 'Add',
          async (v) => { await POST('/api/payees', { ...v, user_id: v.user_id || null, client_id: v.client_id || null }); go(); }, true); };
      if ($('#ns')) $('#ns').onclick = () => { if (!active.length) return toast('Add a payee first.', true);
        ask('Schedule a payment', [{ name: 'payee_id', label: 'Payee', type: 'select', options: po(), required: true }, { name: 'head', label: 'Purpose (e.g. Salary, Retainer, Refund, Rent)', required: true }, { name: 'amount', label: 'Amount (₹)', type: 'number', step: '0.01', required: true },
          { name: 'frequency', label: 'Repeats', type: 'select', options: [['monthly', 'Every month'], ['weekly', 'Every week'], ['quarterly', 'Every quarter'], ['yearly', 'Every year'], ['once', 'Once only']] }, { name: 'next_due', label: 'First due date', type: 'date', value: today(), required: true }, { name: 'end_date', label: 'Last date (optional)', type: 'date' },
          { name: 'mode', label: 'Usual mode', type: 'select', options: ['bank', 'upi', 'cash', 'cheque'] }, { name: 'narration', label: 'Note' }], 'Schedule', async (v) => { await POST('/api/pay-schedules', v); go(); }, true); };
      if ($('#op')) $('#op').onclick = () => paidForm();
    }
  } else if (tab === 'ledgers') {
    const [clients, payees] = await Promise.all([GET('/api/clients'), GET('/api/payees')]), kind = p.get('kind') || 'client', id = p.get('id') || '';
    const opts = kind === 'client' ? clients.map((c) => [c.id, c.name]) : payees.map((x) => [x.id, x.name]);
    let body = '<p class="mute">Pick a client, a person we pay, or a category above to see its statement.</p>';
    if (id && kind === 'client') { const a = await GET(`/api/clients/${id}/accounts`);
      body = `<div class="card"><h2>${esc(a.client.name)} — client ledger</h2><div class="tw"><table><tr><th>Date</th><th>Particulars</th><th class="n">Billed</th><th class="n">Received</th><th class="n">Balance</th></tr>${a.statement.map((r) => `<tr><td>${dt(r.date)}</td><td>${esc(r.particulars)}</td><td class="n">${r.debit_paise ? inr(r.debit_paise) : ''}</td><td class="n">${r.credit_paise ? inr(r.credit_paise) : ''}</td><td class="n">${inr(r.balance_paise)}</td></tr>`).join('') || '<tr><td colspan="5" class="mute">Nothing recorded for this yet.</td></tr>'}</table></div><p>Closing balance receivable: <b>${inr(a.balance_paise)}</b> · Expenses recoverable: <b>${inr(a.recoverable_paise)}</b></p></div>`; }
    if (id && kind === 'payee') { const a = await GET(`/api/ledger/payee/${id}`);
      body = `<div class="card"><h2>${esc(a.payee.name)} — payee ledger</h2><div class="tw"><table><tr><th>Date</th><th>For</th><th>Status</th><th>Mode / ref</th><th class="n">Amount</th></tr>${a.rows.map((r) => `<tr><td>${dt(r.paid_on || r.due_date)}</td><td>${esc(r.head)}</td><td>${esc(r.status)}</td><td>${esc((r.mode || '') + ' ' + (r.reference || ''))}</td><td class="n">${inr(r.amount_paise)}</td></tr>`).join('') || '<tr><td colspan="5" class="mute">Nothing recorded for this yet.</td></tr>'}</table></div><p>Total paid: <b>${inr(a.paid_paise)}</b> · Still due: <b>${inr(a.due_paise)}</b></p></div>`; }
    if (kind === 'head') { const a = await GET('/api/ledger/heads'); body = `<div class="card"><h2>By category (cash book and payments)</h2><div class="tw"><table><tr><th>Category</th><th class="n">Received</th><th class="n">Paid out</th></tr>${a.map((r) => `<tr><td>${esc(r.head)}</td><td class="n">${inr(r.in_paise)}</td><td class="n">${inr(r.out_paise)}</td></tr>`).join('') || '<tr><td colspan="3" class="mute">Nothing recorded under any category yet.</td></tr>'}</table></div></div>`; }
    view(`${head}<form class="row noprint" id="lf" style="margin-bottom:.8rem"><label class="mute">Statement of</label><select name="kind"><option value="client" ${kind === 'client' ? 'selected' : ''}>Client</option><option value="payee" ${kind === 'payee' ? 'selected' : ''}>Person we pay</option><option value="head" ${kind === 'head' ? 'selected' : ''}>Category</option></select>
      ${kind !== 'head' ? `<select name="id"><option value="">— choose —</option>${opts.map(([v, l]) => `<option value="${v}" ${String(v) === id ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>` : ''}<button class="btn ghost">Show</button>${id || kind === 'head' ? '<button type="button" class="btn sm" data-print>Print</button>' : ''}</form>${body}`);
    $('#lf').onsubmit = (e) => { e.preventDefault(); const f = e.target; location.hash = `#/accounts/ledgers?kind=${f.kind.value}${f.id ? '&id=' + f.id.value : ''}`; };
    $('#lf').kind.onchange = () => { location.hash = `#/accounts/ledgers?kind=${$('#lf').kind.value}`; };
  } else if (tab === 'rc' || tab === 'reports' || tab === 'audit' || tab === 'heads') { await accTab(tab, head, p);
  } else view('<div class="card">Unknown section.</div>');
}, { roles: ['admin', 'advocate', 'accounts'] });
