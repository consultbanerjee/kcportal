'use strict';
/* ===== consultation booking: public visitors and signed-in clients ===== */
function pubShell(inner) {
  const inApp = !!ME && !!$('#view');
  if (inApp) { view(inner); return; }
  $('#app').innerHTML = `<div class="pubwrap"><div class="pubhead"><h1 style="margin:0">${esc(FIRM)}</h1></div>${inner}
    <p class="mute" style="text-align:center"><a href="#/login">${ME ? 'Back to portal' : 'Client / staff sign in'}</a></p></div>`;
}
const pf = (u) => u + (FIRMQ ? (u.includes('?') ? '&' : '?') + 'firm=' + encodeURIComponent(FIRMQ) : '');
route(/^\/book$/, async (_, q) => {
  if (q && q.get('firm')) FIRMQ = q.get('firm');
  if (ME) layout();
  const info = await GET(pf('/api/public/booking')); if (!ME) FIRM = info.firm;
  let sel = { type: info.types[0], adv: info.advocates[0] || null, date: '', slot: null };
  const feeOf = () => (sel.adv && sel.type ? sel.adv.fees[sel.type.id] : sel.type ? sel.type.fee_paise : 0);
  const paint = () => {
    pubShell(`<div class="card"><h2>Book an online consultation</h2><p class="mute">Choose a time, pay the fee, and receive your private video-call link. The time is held for 15 minutes while you pay.</p>
      <label>Advocate</label><select id="ad">${info.advocates.map((a) => `<option value="${a.id}" ${sel.adv && a.id === sel.adv.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
      <label>Type of consultation</label><select id="ty">${info.types.map((t) => `<option value="${t.id}" ${sel.type && t.id === sel.type.id ? 'selected' : ''}>${esc(t.name)} — ${t.minutes} min — ${inr(sel.adv ? sel.adv.fees[t.id] : t.fee_paise)}</option>`).join('')}</select>
      <label>Date</label><input type="date" id="dd" min="${today()}" value="${sel.date}"><div id="sl" style="margin-top:.8rem"></div></div>
      <form class="card" id="bf" ${sel.slot ? '' : 'hidden'}><h3>Your details</h3><p><b>${sel.slot ? dtm(sel.slot.start_at) : ''}</b> · ${esc(sel.adv ? sel.adv.name : '')} · ${inr(feeOf())}</p>
      <label>Full name</label><input name="name" required value="${ME ? esc(ME.name) : ''}"><label>Mobile number</label><input name="phone" type="tel" required value="${ME && ME.phone ? esc(ME.phone) : ''}"><label>Email</label><input name="email" type="email" required value="${ME ? esc(ME.email) : ''}">
      <label>Briefly, what is your legal issue?</label><textarea name="issue"></textarea><p class="err" hidden></p><div style="margin-top:.8rem"><details><summary class="mute">Read the consent notice</summary><p id="cn" class="mute" style="white-space:pre-wrap"></p></details><label style="display:block;margin-top:.6rem;padding:.6rem;border:1px solid var(--line,#d9d2c3);border-radius:8px"><input type="checkbox" name="consent" required> <b>I agree</b> - I have read the consent notice above and agree to it.</label></div><div style="margin-top:1rem"><button class="btn gold" style="width:100%" disabled>Confirm appointment and continue to payment</button><p class="mute" style="margin:.4rem 0 0;font-size:.85em">Tick "I agree" to confirm your appointment.</p></div></form>`);
  { const cf = $('#bf'); const cb = cf.consent, bt = $('button', cf); const sync = () => { bt.disabled = !cb.checked; }; cb.onchange = sync; sync(); }
    const ad = $('#ad'); if (ad) ad.onchange = (e) => { sel.adv = info.advocates.find((a) => a.id == e.target.value); sel.slot = null; paint(); if (sel.date) loadSlots(); };
    $('#ty').onchange = (e) => { sel.type = info.types.find((t) => t.id == e.target.value); sel.slot = null; paint(); if (sel.date) loadSlots(); };
    $('#dd').onchange = (e) => { sel.date = e.target.value; sel.slot = null; paint(); loadSlots(); };
    if (sel.date) loadSlots(true);
    GET(pf('/api/public/consent-notice')).then((r) => { const n = $('#cn'); if (n) n.textContent = r.notice; }).catch(() => {});
  $('#bf').onsubmit = async (e) => {
      e.preventDefault(); const f = e.target, err = $('.err', f), b = $('button', f); err.hidden = true; b.disabled = true;
      try { const r = await POST(pf('/api/public/book'), { name: f.name.value, phone: f.phone.value, email: f.email.value, consent: !!(f.consent && f.consent.checked), issue: f.issue.value, type_id: sel.type.id, advocate_id: sel.adv ? sel.adv.id : null, start_at: sel.slot.start_at }); location.hash = '#/pay/' + r.pay_ref; }
      catch (ex) { err.hidden = false; err.textContent = ex.message; b.disabled = false; }
    };
  };
  const loadSlots = async (keep) => {
    const box = $('#sl'); box.innerHTML = '<span class="mute">Checking availability…</span>';
    const slots = await GET(pf(`/api/public/slots?type=${sel.type.id}&date=${sel.date}&advocate=${sel.adv ? sel.adv.id : ''}`));
    box.innerHTML = slots.length ? `<div class="slots">${slots.map((s) => `<button type="button" data-s="${s.start_at}" class="${sel.slot && sel.slot.start_at === s.start_at ? 'on' : ''}">${new Date(s.start_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</button>`).join('')}</div>` : '<p class="mute">No times available on this date. Please try another day.</p>';
    $$('[data-s]', box).forEach((b) => (b.onclick = () => { sel.slot = slots.find((s) => s.start_at === b.dataset.s); $$('[data-s]', box).forEach((x) => x.classList.toggle('on', x === b)); const f = $('#bf'); f.hidden = false; $('p b', f).textContent = dtm(sel.slot.start_at); f.scrollIntoView({ behavior: 'smooth' }); }));
  };
  paint();
}, { public: true });

// Bank-transfer details block (NEFT / IMPS / RTGS) shown on the booking and standing pay pages
const bankHtml = (k, ref) => `<div class="card" style="background:#faf7ee"><b>Pay by bank transfer (NEFT / IMPS / RTGS)</b>
  <table style="width:100%;margin:.4rem 0"><tr><td class="mute">Beneficiary</td><td><b>${esc(k.name)}</b></td></tr><tr><td class="mute">Account no.</td><td><b>${esc(k.account)}</b></td></tr><tr><td class="mute">IFSC</td><td><b>${esc(k.ifsc)}</b></td></tr>${k.bank ? `<tr><td class="mute">Bank</td><td>${esc(k.bank)}${k.branch ? ', ' + esc(k.branch) : ''}</td></tr>` : ''}</table>
  ${ref ? `<p class="mute">Put <b>${esc(ref)}</b> in the remark / narration so we can match your payment.</p>` : '<p class="mute">Put your name or invoice number in the remark so we can match your payment.</p>'}</div>`;
const startOnline = async (btn, url, body) => { btn.disabled = true; try { const r = await POST(url, body); location.href = r.url; } catch (x) { btn.disabled = false; toast(x.message, true); } };

route(/^\/pay\/(PAY-[A-F0-9]+)$/, async ([ref]) => {
  if (ME) layout();
  let timer;
  const draw = async () => {
    let b; try { b = await GET('/api/public/booking/' + ref); } catch (e) { pubShell(`<div class="card"><p class="err">${esc(e.message)}</p></div>`); return; }
    if (!location.hash.includes(ref)) { clearInterval(timer); return; }
    const when = `${dtm(b.start_at)} (India time)`;
    if (b.status === 'confirmed' && !b.meet_link) { pubShell(`<div class="card"><h2>Your consultation is confirmed ✓</h2><p><b>${esc(b.type_name)}</b> with ${esc(b.advocate)}<br>${when}</p><p class="mute">Your video-call link is being prepared… this page updates by itself. The invitation is also e-mailed to you.</p></div>`); return; }
    if (b.status === 'confirmed') { clearInterval(timer); pubShell(`<div class="card"><h2>Your consultation is confirmed ✓</h2><p><b>${esc(b.type_name)}</b> with ${esc(b.advocate)}<br>${when}</p><p><a class="btn gold" href="${esc(b.meet_link)}" target="_blank" rel="noopener">Join video call</a></p><p class="mute">An invitation with this link has also been e-mailed to you. Only you and your advocate are admitted to the call. The consultation may be recorded for the firm's records.</p><p class="mute">Save this page: <b>${esc(ref)}</b>. Please join a few minutes early from a quiet place with a stable connection.</p></div>`); return; }
    if (b.status === 'expired' || b.status === 'cancelled') { clearInterval(timer); pubShell(`<div class="card"><h2>This booking is no longer held</h2><p>The 15-minute payment window ended. If you have already paid, please contact the office quoting <b>${esc(ref)}</b>; otherwise <a href="#/book">book again</a>.</p></div>`); return; }
    const u = $('#utr'); if (u && (u.value || document.activeElement === u)) return;
    const claimBox = b.claimed ? '<p class="ok">Thank you — we have your payment reference and are confirming it. This page will update by itself.</p>' : `<form id="pdf" class="card"><b>Paid already?</b><p class="mute">Enter the 12-digit UPI reference (UTR) from Google Pay so the office can confirm quickly.</p><input id="utr" name="utr" inputmode="numeric" maxlength="30" placeholder="UPI reference / UTR"><p class="err" id="pde" hidden></p><button class="btn">I have paid</button></form>`;
    pubShell(`<div class="card"><h2>Complete your payment</h2><p><b>${esc(b.type_name)}</b> with ${esc(b.advocate)}<br>${when}</p><p style="font:700 1.8rem Georgia">${inr(b.fee_paise)}</p>
      ${b.online ? `<p><button class="btn gold" id="ponl" style="width:100%">Pay ${inr(b.fee_paise)} by card, UPI or net-banking</button></p>` : ''}
      ${b.upi_link ? `<div class="card" style="background:#faf7ee;text-align:center"><b>Pay with Google Pay or any UPI app</b>
        <p><a class="btn gold" href="${esc(b.upi_link)}" style="width:100%;display:block">Pay ${inr(b.fee_paise)} with Google Pay / UPI</a></p>
        <p class="mute">On a computer, scan this QR with your phone:</p><img alt="UPI QR" src="${b.upi_qr}" width="200" height="200">
        <p class="mute">UPI ID: <b>${esc(b.upi_id)}</b> · remark: <b>${esc(ref)}</b></p></div>
        ${claimBox}`
      : b.bank || b.online ? '' : `<div class="card" style="background:#faf7ee"><b>How to pay</b><p id="pn" class="mute">Loading payment details…</p><p>Use this reference as the payment remark: <b>${esc(ref)}</b></p></div>`}
      ${b.bank ? bankHtml(b.bank, ref) : ''}${!b.upi_link && b.bank ? claimBox : ''}
      <p class="mute">This page updates by itself once the payment is confirmed. Your time slot is held for a short while.</p></div>`);
    const po = $('#ponl'); if (po) po.onclick = () => startOnline(po, pf('/api/public/booking/' + ref + '/pay-online'), {});
    const pdf = $('#pdf'); if (pdf) pdf.onsubmit = async (e) => { e.preventDefault(); try { await POST(pf('/api/public/booking/' + ref + '/paid'), { utr: pdf.utr.value }); draw(); } catch (x) { const m = $('#pde'); m.textContent = x.message; m.hidden = false; } };
    if (!b.upi_link) GET(pf('/api/public/booking')).then((i) => { const el = $('#pn'); if (el) el.textContent = i.pay_note || 'Online payment is being switched on. Please contact the office on the number on our website to pay by UPI or bank transfer, quoting your reference.'; });
  };
  await draw(); timer = setInterval(draw, 10000);
}, { public: true });

// Standing "Pay the firm" page — share this link anywhere (WhatsApp, e-mail, invoices). Optional ?amt=500&note=Invoice%20101
route(/^\/pay-us$/, async () => {
  if (ME) layout();
  const q = new URLSearchParams(location.hash.split('?')[1] || ''), amt = q.get('amt') || '', note = q.get('note') || '';
  const qs = new URLSearchParams({ firm: q.get('firm') || '', ...(amt ? { amt } : {}), ...(note ? { note } : {}) }).toString();
  let i; try { i = await GET('/api/public/upi?' + qs); } catch (e) { pubShell(`<div class="card"><p class="err">${esc(e.message)}</p></div>`); return; }
  if (!i.enabled && !i.online && !i.bank) { pubShell(`<div class="card"><h2>Pay ${esc(i.firm)}</h2><p>Online payment is not switched on yet. Please contact the office.</p></div>`); return; }
  pubShell(`<div class="card" style="text-align:center"><h2>Pay ${esc(i.name)}</h2>
    <label>Amount (₹)</label><input id="pa" type="number" min="1" value="${esc(amt)}" placeholder="Amount" style="max-width:12rem;text-align:center">
    <label>For (invoice no. / client name)</label><input id="pn2" value="${esc(note)}" maxlength="60" style="max-width:18rem;text-align:center">
    ${i.online ? '<p><button class="btn gold" id="ponl">Pay by card, UPI or net-banking</button></p>' : ''}
    ${i.enabled ? `<p><a id="pg" class="btn gold" href="${esc(i.link)}">Pay with Google Pay / UPI</a></p>
    <p class="mute">Or scan with any UPI app:</p><p><img id="pq" alt="UPI QR" width="200" height="200" src="/api/public/upi-qr?${qs}"></p>
    <p class="mute">UPI ID: <b>${esc(i.vpa)}</b>${i.note ? '<br>' + esc(i.note) : ''}</p>` : ''}
    ${i.bank ? bankHtml(i.bank, '') : ''}
    <p class="mute">Payments are credited directly to ${esc(i.name)}. Please keep the payment receipt; the office will issue its own receipt.</p></div>`);
  const f = async () => { if (!i.enabled) return; const p = new URLSearchParams({ firm: q.get('firm') || '', amt: $('#pa').value, note: $('#pn2').value }).toString(); const r = await GET('/api/public/upi?' + p); $('#pg').href = r.link; $('#pq').src = '/api/public/upi-qr?' + p; };
  $('#pa').oninput = f; $('#pn2').oninput = f;
  const po = $('#ponl'); if (po) po.onclick = () => startOnline(po, '/api/public/pay-online', { firm: q.get('firm') || '', amount: $('#pa').value, note: $('#pn2').value });
});

// Private link to a sent invoice (e-mail / WhatsApp) - no sign-in needed
route(/^\/inv\/([a-f0-9]{20,64})$/, async ([tok]) => {
  let d; try { d = await GET('/api/public/invoice/' + tok); } catch (e) { pubShell(`<div class="card"><p class="err">${esc(e.message)}</p></div>`); return; }
  const T = { ...d.tpl, pub: tok };
  $('#app').innerHTML = `<div class="pubinv"><div class="row sp noprint" style="max-width:210mm;margin:0 auto .6rem;padding:.4rem"><b>${esc(d.firm || '')}</b><button class="btn sm" data-print>Print / Save as PDF</button></div>${sheetFor(T, invoiceSheet(d.invoice, T.settings, T))}</div>`;
}, { public: true });

// Private link to documents sent from the Drafting Desk (petition + annexures) - no sign-in needed
route(/^\/pack\/([a-f0-9]{20,64})$/, async ([tok]) => {
  let d; try { d = await GET('/api/public/pack/' + tok); } catch (e) { pubShell(`<div class="card"><p class="err">${esc(e.message)}</p></div>`); return; }
  const kbs = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round((n || 0) / 1024)) + ' KB';
  pubShell(`<div class="card"><h2>${esc(d.title)}</h2><p class="mute">Sent by ${esc(d.firm)}. The link is private and valid for 30 days.</p><ul class="list">${d.files.map((f) => `<li class="row sp"><span><b>${esc(f.name)}</b> <span class="mute">${kbs(f.size)}${f.pages ? ' · ' + f.pages + ' pp' : ''}</span></span><span class="row">${/\.pdf$/.test(f.name) ? `<a class="btn ghost sm" target="_blank" href="/api/public/pack/${tok}/${f.n}?inline=1">Open</a>` : ''}<a class="btn sm" href="/api/public/pack/${tok}/${f.n}">Download</a></span></li>`).join('')}</ul></div>`);
}, { public: true });

/* ===== Articles (22.12.2026): public reading section; the Super Admin writes and publishes ===== */
const ART = { cat: '', q: '', page: 1 };
const artDate = (s) => (s ? new Date(/^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)?$/.test(s) ? s.replace(' ', 'T') + 'Z' : s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : 'Draft');
const artBody = (b) => String(b || '').replace(/\r/g, '').split(/\n{2,}/).map((blk) => {
  const t = blk.trim(); if (!t) return ''; let out = '', para = [], lis = [];
  const fp = () => { if (para.length) { out += '<p style="text-align:justify;line-height:1.7;margin:0 0 .95em">' + para.map(esc).join('<br>') + '</p>'; para = []; } };
  const fl = () => { if (lis.length) { out += '<ul style="margin:.4em 0 .9em 1.2em">' + lis.map((l) => '<li style="margin:.2em 0">' + esc(l) + '</li>').join('') + '</ul>'; lis = []; } };
  t.split('\n').forEach((l) => { if (/^##\s/.test(l)) { fp(); fl(); out += '<h3 style="margin:1.3em 0 .4em;font:700 18px Georgia,serif;color:var(--navy)">' + esc(l.slice(3)) + '</h3>'; } else if (/^-\s/.test(l)) { fp(); lis.push(l.slice(2)); } else { fl(); para.push(l); } });
  fp(); fl(); return out;
}).join('');
const artCard = (a, sa) => `<a href="#/article/${esc(a.slug)}" class="card" style="display:block;text-decoration:none;color:inherit;margin:.55rem 0;padding:.9rem 1.1rem">
  <div style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap"><span class="pill">${esc(a.category)}</span>${a.status !== 'published' ? '<span class="pill warn">Draft</span>' : ''}<span class="mute" style="font-size:12px">${esc(artDate(a.published_at))} · ${a.minutes} min read</span></div>
  <h3 style="margin:.35rem 0 .2rem;font:700 18px Georgia,serif;color:var(--navy)">${esc(a.title)}</h3>
  <div style="font-size:13px;line-height:1.5">${esc(a.summary)}</div>${a.judgment_ref ? '<div class="mute" style="font-size:12px;margin-top:.25rem">' + esc(a.judgment_ref) + '</div>' : ''}</a>`;
route(/^\/articles$/, async (_m, prm) => {
  if (prm && prm.get('cat') !== null && prm.get('cat') !== undefined) ART.cat = prm.get('cat') || '';
  if (ME) layout();
  const sa = !!ME && ME.role === 'superadmin';
  const load = async () => {
    const box = $('#artList'); if (!box) return; box.innerHTML = '<p class="mute">Loading…</p>';
    const qs = new URLSearchParams(); if (ART.cat) qs.set('cat', ART.cat); if (ART.q) qs.set('q', ART.q); qs.set('page', ART.page);
    let r, c; try { [r, c] = await Promise.all([GET('/api/articles?' + qs.toString()), GET('/api/articles/cats')]); } catch (e) { box.innerHTML = `<div class="card"><p>${esc(e.message)}</p></div>`; return; }
    $('#artCats').innerHTML = `<a href="#" class="pill ${ART.cat ? '' : 'ok'}" data-c="" style="font-size:12px;padding:.2rem .7rem;text-decoration:none">All</a> ` + c.cats.filter((x) => x.n).map((x) => `<a href="#" data-c="${esc(x.cat)}" class="pill ${ART.cat === x.cat ? 'ok' : ''}" style="font-size:12px;padding:.2rem .7rem;text-decoration:none">${esc(x.cat)} (${x.n})</a>`).join(' ');
    if (!r.items.length && ART.page > 1) { ART.page = 1; return load(); }
    box.innerHTML = r.items.length ? r.items.map((a) => artCard(a)).join('') + (r.pages > 1 ? `<div class="row" style="justify-content:center;gap:.6rem;margin:1rem 0"><button class="btn ghost sm" id="artPrev" ${r.page <= 1 ? 'disabled' : ''}>Newer</button><span class="mute">Page ${r.page} of ${r.pages}</span><button class="btn ghost sm" id="artNext" ${r.page >= r.pages ? 'disabled' : ''}>Older</button></div>` : '') : '<div class="card"><p class="mute">No articles yet.</p></div>';
    const pv = $('#artPrev'), nx = $('#artNext'); if (pv) pv.onclick = () => { ART.page--; load(); }; if (nx) nx.onclick = () => { ART.page++; load(); };
  };
  pubShell(`<div class="card"><div class="row sp" style="gap:.6rem;flex-wrap:wrap"><div><h2 style="margin:0">Articles</h2><p class="mute" style="margin:.2rem 0 0">Analysis and explainers on judgments and law, written by the Vakpati desk.</p></div>${sa ? '<div class="row" style="gap:.4rem"><a class="btn sm" href="#/articles/new">Write an article</a><a class="btn ghost sm" href="#/articles/manage">Manage</a></div>' : ''}</div>
    <form id="artF" class="row" style="gap:.5rem;margin-top:.7rem" autocomplete="off"><input name="q" placeholder="Search articles" style="flex:1;min-width:200px" aria-label="Search articles" value="${esc(ART.q)}"><button class="btn sm">Search</button></form><div id="artCats" style="margin-top:.6rem;display:flex;gap:.35rem;flex-wrap:wrap"></div></div><div id="artList"></div>`);
  $('#artF').onsubmit = (e) => { e.preventDefault(); ART.q = e.target.q.value.trim(); ART.page = 1; load(); };
  $('#artCats').onclick = (e) => { const a = e.target.closest('[data-c]'); if (!a) return; e.preventDefault(); ART.cat = a.dataset.c; ART.page = 1; load(); };
  load();
}, { public: true });
route(/^\/article\/([a-z0-9-]+)$/, async ([slug]) => {
  if (ME) layout();
  let d; try { d = await GET('/api/articles/read/' + slug); } catch (e) { pubShell(`<div class="card"><p class="err">${esc(e.message)}</p><a class="btn ghost sm" href="#/articles">All articles</a></div>`); return; }
  const a = d.article, sa = !!ME && ME.role === 'superadmin';
  pubShell(`<article class="card" style="max-width:780px;margin:0 auto;padding:1.3rem 1.5rem"><a href="#/articles" class="mute" style="font-size:13px">&larr; All articles</a>
    <div style="margin-top:.7rem;display:flex;gap:.5rem;align-items:center;flex-wrap:wrap"><span class="pill">${esc(a.category)}</span>${a.status !== 'published' ? '<span class="pill warn">Draft, not public</span>' : ''}</div>
    <h1 style="font:700 28px/1.25 Georgia,serif;color:var(--navy);margin:.4rem 0">${esc(a.title)}</h1>
    <div class="mute" style="font-size:13px;margin-bottom:.4rem">${esc(a.author)} · ${esc(artDate(a.published_at))} · ${a.minutes} min read</div>
    ${a.judgment_ref ? '<div style="font-size:13px;margin:.2rem 0 .8rem;padding:.5rem .8rem;background:#faf7ee;border-left:3px solid var(--navy)"><b>Judgment:</b> ' + esc(a.judgment_ref) + '</div>' : ''}
    <p style="font-size:16px;font-style:italic;line-height:1.55;margin:.4rem 0 1rem">${esc(a.summary)}</p>${artBody(a.body)}
    ${a.tags.length ? '<div style="margin-top:1.2rem">' + a.tags.map((t) => '<span class="pill" style="margin-right:.3rem">' + esc(t) + '</span>').join('') + '</div>' : ''}
    <div class="row" style="gap:.5rem;margin-top:1rem;flex-wrap:wrap"><button class="btn ghost sm" id="artCopy">Copy link</button>${sa ? '<a class="btn ghost sm" href="#/articles/edit/' + a.id + '">Edit</a>' : ''}</div></article>
    ${d.more.length ? '<div style="max-width:780px;margin:1rem auto"><h3>More in ' + esc(a.category) + '</h3>' + d.more.map((x) => artCard(x)).join('') + '</div>' : ''}`);
  const cb = $('#artCopy'); if (cb) cb.onclick = async () => { try { await navigator.clipboard.writeText(location.origin + '/#/article/' + a.slug); toast('Link copied'); } catch (e) { toast('Copy the address from the browser bar', true); } };
}, { public: true });
route(/^\/articles\/manage$/, async () => {
  if (!ME || ME.role !== 'superadmin') { view('<div class="card"><p>Super Admin only.</p></div>'); return; }
  let r; try { r = await GET('/api/articles/admin/list'); } catch (e) { view(`<div class="card"><p>${esc(e.message)}</p></div>`); return; }
  let tk = ''; try { tk = (await GET('/api/articles/admin/token')).token; } catch (e) { tk = ''; }
  view(`<div class="card"><div class="row sp"><h2 style="margin:0">Manage articles</h2><a class="btn sm" href="#/articles/new">Write an article</a></div><p class="mute">Daily feed token (for the scheduled Claude article task): <code style="user-select:all">${esc(tk)}</code></p>
    <table style="width:100%"><tr><th align="left">Title</th><th align="left">Category</th><th align="left">Status</th><th align="left">Date</th><th></th></tr>${r.items.map((a) => `<tr><td><a href="#/article/${esc(a.slug)}">${esc(a.title)}</a></td><td>${esc(a.category)}</td><td>${a.status === 'published' ? '<span class="pill ok">Published</span>' : '<span class="pill warn">Draft</span>'}${a.source === 'claude' ? ' <span class="pill">Claude</span>' : ''}</td><td>${esc(artDate(a.published_at))}</td><td style="white-space:nowrap"><a class="btn ghost sm" href="#/articles/edit/${a.id}">Edit</a> <button class="btn ghost sm art-pub" data-id="${a.id}" data-on="${a.status === 'published' ? 0 : 1}">${a.status === 'published' ? 'Unpublish' : 'Publish'}</button> <button class="btn ghost sm art-del" data-id="${a.id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="5" class="mute">No articles yet.</td></tr>'}</table></div>`);
  $('#view').onclick = async (e) => {
    const p = e.target.closest('.art-pub'), d = e.target.closest('.art-del');
    try {
      if (p) { await POST('/api/articles/' + p.dataset.id + '/publish', { on: p.dataset.on === '1' }); toast('Done'); location.reload(); }
      if (d && sure('Delete this article permanently? This cannot be undone.')) { await DEL('/api/articles/' + d.dataset.id); toast('Deleted'); location.reload(); }
    } catch (x) { toast(x.message, true); }
  };
});
const artForm = (a, cats) => `<form id="artE" class="card" style="max-width:860px"><h2>${a.id ? 'Edit article' : 'Write an article'}</h2>
  <label>Title</label><input name="title" required maxlength="200" value="${esc(a.title || '')}">
  <label>Category</label><select name="category">${cats.map((c) => `<option ${a.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
  <label>Judgment (case name, court, year; optional)</label><input name="judgment_ref" maxlength="200" value="${esc(a.judgment_ref || '')}">
  <label>Summary (two lines; filled from the text if left empty)</label><textarea name="summary" rows="2" maxlength="400">${esc(a.summary || '')}</textarea>
  <label>Article text (a blank line starts a paragraph; a line starting with ## is a heading; lines starting with - are bullets)</label><textarea name="body" rows="18" required style="font:14px/1.6 Georgia,serif">${esc(a.body || '')}</textarea>
  <label>Tags (comma separated)</label><input name="tags" value="${esc((a.tags || []).join(', '))}"><label>Author line</label><input name="author" maxlength="80" value="${esc(a.author || 'Vakpati Desk')}">
  <p class="err" hidden></p><div class="row" style="gap:.5rem;margin-top:.8rem;flex-wrap:wrap"><button type="button" class="btn ghost" id="artSave">Save as draft</button><button type="button" class="btn" id="artPub">${a.status === 'published' ? 'Save changes' : 'Publish now'}</button><a class="btn ghost" href="#/articles/manage">Cancel</a></div></form>`;
const artWire = (id, status) => {
  const f = $('#artE'), err = $('.err', f);
  const go = async (publish) => {
    const bs = [$('#artSave'), $('#artPub')]; bs.forEach((x) => { x.disabled = true; });
    err.hidden = true; const b = Object.fromEntries(new FormData(f).entries());
    try {
      let rid = id; if (id) await PUT('/api/articles/' + id, b); else { b.publish = !!publish; rid = (await POST('/api/articles', b)).id; }
      if (id && publish && status !== 'published') await POST('/api/articles/' + id + '/publish', { on: true });
      if (id && !publish && status === 'published') await POST('/api/articles/' + id + '/publish', { on: false });
      toast(publish ? 'Published' : 'Saved'); location.hash = '#/articles/manage';
    } catch (x) { err.hidden = false; err.textContent = x.message; bs.forEach((y) => { y.disabled = false; }); }
  };
  $('#artSave').onclick = () => go(false); $('#artPub').onclick = () => go(true);
};
route(/^\/articles\/new$/, async () => {
  if (!ME || ME.role !== 'superadmin') { view('<div class="card"><p>Super Admin only.</p></div>'); return; }
  const l = await GET('/api/articles/admin/list'); view(artForm({}, l.cats)); artWire(0, '');
});
route(/^\/articles\/edit\/(\d+)$/, async ([id]) => {
  if (!ME || ME.role !== 'superadmin') { view('<div class="card"><p>Super Admin only.</p></div>'); return; }
  const l = await GET('/api/articles/admin/list'), a = l.items.find((x) => String(x.id) === id);
  if (!a) { view('<div class="card"><p>Article not found.</p></div>'); return; }
  let full; try { full = (await GET('/api/articles/read/' + a.slug)).article; } catch (e) { view(`<div class="card"><p>${esc(e.message)}</p></div>`); return; }
  view(artForm(full, l.cats)); artWire(+id, full.status);
});
