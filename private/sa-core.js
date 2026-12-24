'use strict';
/* ===== Engine status ball (owner 16.12.2026, release 76e): green and spinning = running, red and still = idle or no status. Green and red only. ===== */
// engDot(key, state, label, tip): state true = running, false = idle, null/undefined = no status field (red, tooltip "no status").
function engDot(key, state, label, tip) {
  const on = state === true, none = state === null || state === undefined;
  const t = none ? 'no status' : (tip ? tip + ': ' : '') + (on ? 'running' : 'idle');
  return '<span class="engst ' + (on ? 'on' : 'off') + '" data-eng="' + esc(key) + '" role="img" aria-label="' + esc((label ? label + ': ' : '') + (none ? 'no status' : on ? 'running' : 'idle')) + '" title="' + esc(t) + '"><i></i>' + (label ? '<span>' + esc(label) + '</span>' : '') + '</span>';
}
// change every ball with this key in place (no page redraw)
function engSet(key, state, tip, label) {
  const on = state === true, none = state === null || state === undefined;
  document.querySelectorAll('[data-eng]').forEach((el) => {
    if (el.dataset.eng !== key) return;
    el.className = 'engst ' + (on ? 'on' : 'off');
    el.title = none ? 'no status' : (tip ? tip + ': ' : '') + (on ? 'running' : 'idle');
    const sp = el.querySelector('span'); if (sp && label !== undefined) sp.textContent = label;
    el.setAttribute('aria-label', (sp ? sp.textContent + ': ' : '') + (none ? 'no status' : on ? 'running' : 'idle'));
  });
}
// poll every 15 seconds while the page is open; stops by itself when the address leaves pageRe
function engPoll(key, pageRe, fn, ms) {
  const P = window.__engP || (window.__engP = {});
  if (P[key]) clearInterval(P[key]);
  P[key] = setInterval(() => { if (!pageRe.test(location.hash) || !document.querySelector('[data-eng^="' + key + ':"]')) { clearInterval(P[key]); delete P[key]; return; } if (document.hidden) return; Promise.resolve().then(fn).catch(() => {}); }, ms || 15000);
}
/* ===== Super Admin: firms, plans and modules, Claude switch, token meter, subscription billing, platform settings ===== */
const saTok = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + ' M' : n >= 1e3 ? (n / 1e3).toFixed(1) + ' K' : String(n || 0));
const SAT = [['firms', 'Firms'], ['services', 'Services (all firms)'], ['usage', 'AI usage and cost'], ['billing', 'Billing'], ['server', 'Server and renewals'], ['caselaw', 'Case law engine'], ['activity', 'Activity log'], ['modules', 'Chapters'], ['mailhub', 'Mail senders'], ['settings', 'Platform settings']];
const saTabHref = (k) => (k === 'activity' ? '#/activity' : k === 'modules' ? '#/modules' : k === 'mailhub' ? '#/mailhub' : '#/firms?tab=' + k);
const saTabsHtml = (tab) => (typeof saClassic === 'function' && !saClassic() ? '' : `<h1>Settings</h1><div class="tabs">${SAT.map(([k, l]) => `<a href="${saTabHref(k)}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</div>`);

route(/^\/firms$/, async (_, p) => {
  const tab = SAT.some((t) => t[0] === p.get('tab') && t[0] !== 'activity') ? p.get('tab') : 'firms';
  let soon = []; try { soon = await GET('/api/platform/renewals/soon'); } catch (e) {}
  const head = (soon.length ? `<div class="card" style="border-left:4px solid #b3261e"><b>Renewals due</b>: ${soon.map((r) => esc(r.name) + (r.days < 0 ? ' — <b>overdue by ' + (-r.days) + ' days</b>' : ' — in ' + r.days + ' days (' + esc(r.due) + ')')).join(' · ')}</div>` : '') + saTabsHtml(tab);
  if (tab === 'firms') return saFirms(head);
  if (tab === 'services') return saServices(head);
  if (tab === 'usage') return saUsage(head, p.get('m'));
  if (tab === 'billing') return saBilling(head);
  if (tab === 'caselaw') return saCaselaw(head);
  if (tab === 'server') return saServer(head);
  return saSettings(head);
});

async function saFirms(head) {
  setTimeout(quoteStart, 400);
  const [O, firms] = await Promise.all([GET('/api/platform/overview'), GET('/api/platform/firms')]);
  const by = Object.fromEntries(O.firms.map((f) => [f.id, f]));
  const link = (pth) => show('Invitation link', `<p>Send this private link to the administrator. It works once and expires in 7 days.</p><input readonly value="${esc(location.origin + '/' + pth)}">`);
  view(`${head}<div id="qod" class="qod"></div><div class="row sp"><p class="mute" style="margin:0">Each firm has its own administrator, team, clients and cloud drive. You never see a firm's client data. Claude is currently <b>${O.claude_all ? 'ON' : 'OFF'}</b> for the platform.</p><button class="btn" id="nf">Add firm</button></div>
    ${firms.map((f) => { const o = by[f.id] || {}, u = o.usage || {}; return `<div class="card"><div class="row sp"><h2>${esc(f.name)} ${f.active ? '' : pill('disabled', 'bad')} ${o.exempt ? pill('owner firm') : ''} ${o.due_n ? pill('dues ' + inr(o.due_paise), 'bad') : ''}</h2><span class="row"><a class="btn sm gold" href="#/fcfg/${f.id}">Configure</a> <a class="btn sm" href="#/fcfg/${f.id}?tab=services">Services</a> <button class="btn sm ghost" data-pl="${f.id}">Plan and modules</button><button class="btn sm ghost" data-tg="${f.id}" data-a="${f.active ? 0 : 1}">${f.active ? 'Disable' : 'Enable'}</button></span></div>
      <p class="mute">Plan <b>${esc(O.plans[o.plan] || o.plan)}</b> · fee ${inr(o.fee_paise)}/month · ${f.team} team · ${f.clients} clients · Drive ${o.drive ? 'connected' : 'not connected'}<br>
      Claude: ${o.claude ? pill('on', 'ok') : pill('off', 'bad')} · this month ${u.calls || 0} calls, ${saTok((u.in_tok || 0) + (u.out_tok || 0))} tokens, cost ${inr(u.cost_paise)}${o.ai_bill ? ', to bill ' + inr(u.bill_paise) : ' (not billed)'}<br>
      Off for this firm: ${o.off && o.off.length ? o.off.map((m) => esc((O.modules.find((x) => x[0] === m) || [m, m])[1])).join(', ') : 'nothing — all modules on'}</p>
      <p class="mute">Booking link: <code>${esc(location.origin)}/#/book?firm=${esc(f.slug)}</code></p>
      <ul class="list">${f.admins.map((a) => `<li><span><b>${esc(a.name)}</b> <span class="mute">${esc(a.email)}</span> ${a.joined ? '' : pill('invited')}</span><span class="row"><button class="btn sm ghost" data-inv="${a.id}">Invite link</button></span></li>`).join('')}</ul></div>`; }).join('')}`);
  $('#nf').onclick = () => ask('Add firm', [{ name: 'name', label: 'Firm name', required: true }, { name: 'prefix', label: 'Number prefix (e.g. KC)', required: true }, { name: 'slug', label: 'Short web name (optional)' }, { name: 'admin_name', label: 'Administrator name', required: true }, { name: 'admin_email', label: 'Administrator email', type: 'email', required: true }], 'Create', async (v) => { const r = await POST('/api/platform/firms', v); setTimeout(() => link(r.invite_path), 50); go(); });
  $$('[data-inv]').forEach((b) => (b.onclick = async () => link((await POST(`/api/platform/admins/${b.dataset.inv}/invite`)).invite_path)));
  $$('[data-tg]').forEach((b) => (b.onclick = async () => { if (b.dataset.a === '0' && !sure('Disable this firm? Nobody in it can sign in until you enable it again.')) return; await PATCH('/api/platform/firms/' + b.dataset.tg, { active: b.dataset.a === '1' }); go(); }));
  $$('[data-pl]').forEach((b) => (b.onclick = () => {
    const o = by[b.dataset.pl], on = new Set(o.off);
    ask('Plan and modules — ' + o.name, [
      { name: 'plan', label: 'Plan', type: 'select', value: o.plan, options: Object.entries(O.plans) },
      { name: 'apply_preset', label: 'Reset the module ticks below to this plan\'s standard set', type: 'checkbox' },
      { name: 'fee', label: 'Monthly fee (₹)', type: 'number', step: '0.01', value: o.fee_paise / 100 },
      { name: 'claude', label: 'Claude (AI) allowed for this firm', type: 'checkbox', value: o.claude },
      { name: 'ecourts', label: 'Court data (eCourts search and case tracking) allowed for this firm', type: 'checkbox', value: o.ecourts },
      { name: 'markup', label: 'AI cost markup % added when billing this firm', type: 'number', step: '1', value: o.markup },
      { name: 'ai_bill', label: 'Include AI usage in this firm\'s monthly invoice', type: 'checkbox', value: o.ai_bill },
      ...O.modules.map(([k, l]) => ({ name: 'm_' + k, label: 'Include: ' + l, type: 'checkbox', value: !on.has(k) })),
      { name: 'max_users', label: `Most users (staff and advocates) — 0 for no limit; now using ${o.users_n}`, type: 'number', value: o.max_users || 0 },
      { name: 'max_clients', label: `Most clients — 0 for no limit; now using ${o.clients_n}`, type: 'number', value: o.max_clients || 0 },
      { name: 'net', label: 'Invoice due in (days)', type: 'number', value: o.net },
      { name: 'autosuspend', label: 'Suspend this firm automatically if an invoice stays unpaid', type: 'checkbox', value: o.autosuspend },
      { name: 'grace', label: 'Grace days after the due date before suspending', type: 'number', value: o.grace },
      { name: 'exempt', label: 'Owner firm — never suspend', type: 'checkbox', value: o.exempt },
      { name: 'powered', label: 'Small footer line for this firm (optional)', value: o.powered, ph: 'e.g. Powered by …' },
    ], 'Save', async (v) => {
      const body = { plan: v.plan, apply_preset: v.apply_preset, fee: v.fee || 0, claude: v.claude, ecourts: v.ecourts, markup: v.markup || 0, ai_bill: v.ai_bill, max_users: v.max_users || 0, max_clients: v.max_clients || 0, net: v.net || 10, autosuspend: v.autosuspend, grace: v.grace || 15, exempt: v.exempt, powered: v.powered };
      if (!v.apply_preset) body.off = O.modules.filter(([k]) => !v['m_' + k]).map(([k]) => k);
      await PUT(`/api/platform/firms/${o.id}/plan`, body); go();
    }, true);
  }));
}

async function saUsage(head, m) {
  const D = await GET('/api/platform/usage' + (m ? '?month=' + m : ''));
  const ms = [...new Set([D.month, ...D.months])];
  view(`${head}<div class="card"><div class="row sp"><h2>Claude usage by firm</h2><select id="mo">${ms.map((x) => `<option ${x === D.month ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
    <p class="mute">Tokens are counted on every Claude call. Cost is <b>tentative</b>: tokens × the rates in Platform settings (now $${D.rates.rin} in / $${D.rates.rout} out per million tokens, ₹${D.rates.fx} per $). Edit the rates there to match Anthropic's current price list.</p>
    <div class="tw"><table><tr><th>Firm</th><th class="n">Calls</th><th class="n">Input tokens</th><th class="n">Output tokens</th><th class="n">Our cost</th><th class="n">To bill (with markup)</th></tr>
    ${D.firms.map((f) => `<tr><td>${esc(f.name)}<div class="mute">${f.by_feature.map((b) => esc(b.feature) + ' ' + b.calls).join(' · ')}</div></td><td class="n">${f.calls}</td><td class="n">${saTok(f.in_tok)}</td><td class="n">${saTok(f.out_tok)}</td><td class="n">${inr(f.cost_paise)}</td><td class="n">${inr(f.bill_paise)}</td></tr>`).join('')}
    <tr><td><b>Total</b></td><td></td><td></td><td></td><td class="n"><b>${inr(D.total_cost_paise)}</b></td><td class="n"><b>${inr(D.total_bill_paise)}</b></td></tr></table></div></div>`);
  $('#mo').onchange = (e) => { location.hash = '#/firms?tab=usage&m=' + e.target.value; };
}

async function saBilling(head) {
  const rows = await GET('/api/platform/billing'), O = await GET('/api/platform/overview');
  view(`${head}<div class="row sp" style="margin-bottom:.8rem"><span class="mute">Monthly invoices carry the plan fee plus AI usage (with the firm's markup). Generate last month's after the month ends.</span><span class="row"><button class="btn" id="gen">Generate last month</button><button class="btn ghost" id="man">Add a charge</button></span></div>
    <div class="card"><div class="tw"><table><tr><th>Firm</th><th>For</th><th class="n">Plan</th><th class="n">AI</th><th class="n">Total</th><th>Due</th><th>Status</th><th></th></tr>
    ${rows.map((r) => `<tr><td>${esc(r.firm)}</td><td>${esc(r.kind === 'monthly' ? r.period : r.note)}</td><td class="n">${inr(r.plan_paise + r.other_paise)}</td><td class="n">${inr(r.ai_paise)}</td><td class="n">${inr(r.total_paise)}</td><td>${r.due_date ? dt(r.due_date) : ''}</td><td>${r.overdue ? pill('overdue', 'bad') : sp(r.status)}</td><td>${r.status === 'due' ? `<button class="btn sm" data-pd="${r.id}">Mark paid</button> <button class="btn sm ghost" data-cx="${r.id}">Cancel</button>` : r.paid_on ? `<span class="mute">${dt(r.paid_on)} ${esc(r.paid_ref || '')}</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="mute">No invoices yet.</td></tr>'}</table></div></div>
    <div class="card"><h2>Dues</h2><p class="mute">Firms with “suspend automatically” on are disabled once an invoice is unpaid beyond its grace days. The owner firm is never suspended. You can also run the check now.</p><button class="btn ghost" id="enf">Run dues check now</button></div>`);
  $('#gen').onclick = async () => { const r = await POST('/api/platform/billing/generate', {}); toast(`${r.created.length} invoice(s) created for ${r.period}`); go(); };
  $('#enf').onclick = async () => { const r = await POST('/api/platform/enforce', {}); toast(r.suspended.length ? 'Suspended: ' + r.suspended.join(', ') : 'No firm needed suspending'); go(); };
  $('#man').onclick = () => ask('Add a charge', [{ name: 'tenant_id', label: 'Firm', type: 'select', options: O.firms.map((f) => [f.id, f.name]), required: true }, { name: 'amount', label: 'Amount (₹)', type: 'number', step: '0.01', required: true }, { name: 'note', label: 'What for', required: true, ph: 'Setup and training' }, { name: 'due_date', label: 'Due date', type: 'date' }], 'Add', async (v) => { await POST('/api/platform/billing', v); go(); });
  $$('[data-pd]').forEach((b) => (b.onclick = () => ask('Mark as paid', [{ name: 'paid_on', label: 'Received on', type: 'date', value: new Date().toISOString().slice(0, 10) }, { name: 'ref', label: 'UPI / bank reference' }], 'Save', async (v) => { await POST(`/api/platform/billing/${b.dataset.pd}/paid`, v); go(); })));
  $$('[data-cx]').forEach((b) => (b.onclick = async () => { if (sure('Cancel this invoice?')) { await POST(`/api/platform/billing/${b.dataset.cx}/cancel`); go(); } }));
}

async function saSettings(head) {
  const O = await GET('/api/platform/overview'); const A = await GET('/api/platform/ai').catch(() => null);
  view(`${head}${A ? saAiCard(A) : ''}<div class="card"><h2>Claude (AI)</h2>
    <p class="mute">Claude stays connected through your own Anthropic account, so a firm needs no AI account of its own. Key: ${O.key_set ? 'saved in the portal' : O.key_env ? 'set on the server' : '<b>not set</b>'}.</p>
    <form id="sf" class="grid2">
      <label class="chk"><input type="checkbox" name="claude_all" ${O.claude_all ? 'checked' : ''}> Claude allowed on the whole platform (master switch)</label>
      <label class="chk"><input type="checkbox" name="ecourts_all" ${O.ecourts_all ? 'checked' : ''}> Court data allowed on the whole platform (master switch)</label>
      <div><label>Court cases: how firms get court data</label><select name="courtdata_mode">${[['free', 'Free only (default): own database, court websites, daily cause lists'], ['paid', 'Paid service for every firm (charged per lookup)'], ['both', 'Free for all; a firm may switch the paid service on']].map(([v, l]) => `<option value="${v}" ${(O.courtdata_mode || 'free') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div><label>Platform court-data key ${O.ecourts_key_set ? '✓ saved' : '— not saved'} <span class="mute">(used by firms that have no key of their own; type __clear__ to remove)</span></label><input name="ecourts_key" type="text" autocomplete="off" data-lpignore="true" style="-webkit-text-security:disc" placeholder="eci_live_…"></div>
      <label class="chk"><input type="checkbox" name="auto_bill" ${O.auto_bill ? 'checked' : ''}> Create monthly invoices automatically on the 1st</label>
      <div><label>Platform Anthropic API key (leave empty to keep; type __clear__ to remove)</label><input name="platform_key" type="password" autocomplete="new-password" placeholder="sk-ant-…"></div>
      <div><label>Input price, US$ per million tokens</label><input name="rate_in" type="number" step="0.01" value="${O.rates.in}"></div>
      <div><label>Output price, US$ per million tokens</label><input name="rate_out" type="number" step="0.01" value="${O.rates.out}"></div>
      <div><label>₹ per US$</label><input name="usd_inr" type="number" step="0.01" value="${O.rates.fx}"></div>
      <div><label>Product name shown to firms (optional)</label><input name="product" value="${esc(O.product)}"></div>
      <p class="mute">The price boxes are placeholders. Set them from Anthropic's current price list for the model you use; the meter then shows a close estimate of what each firm costs you.</p>
      <button class="btn">Save</button></form></div>
    <div class="card" id="uicard"><h2>Office menu and Home search</h2>
    <p class="mute">"Old sections" is the menu every firm has today. "7 tabs" gives office users the 7-tab menu and the search-first Home. To roll back, choose "Old sections" and also empty the firm list below; each person sees the change after a reload. Super Admin and client-portal menus never change.</p>
    <form id="uif" class="grid2">
      <div><label>Office menu for all firms</label><select name="ui_shell"><option value="sections" ${(O.ui_shell || 'sections') === 'sections' ? 'selected' : ''}>Old sections (default)</option><option value="tabs7" ${O.ui_shell === 'tabs7' ? 'selected' : ''}>7 tabs + search-first Home</option></select></div>
      <div><label>Firms that get the 7 tabs first (firm ids, comma-separated)</label><input name="ui_shell_firms" value="${esc(O.ui_shell_firms || '')}" placeholder="e.g. 1"></div>
      <label class="chk"><input type="checkbox" name="sc_library" ${String(O.search_scopes || '').split(',').includes('library') ? 'checked' : ''}> Home search: show the "Legal library" scope (not connected yet)</label>
      <label class="chk"><input type="checkbox" name="sc_web" ${String(O.search_scopes || '').split(',').includes('web') ? 'checked' : ''}> Home search: show the "Web" scope (not connected yet)</label>
      <label class="chk"><input type="checkbox" name="search_mic" ${O.search_mic !== false ? 'checked' : ''}> Home search: microphone (speech is recognised by the browser maker's service)</label>
      <label class="chk"><input type="checkbox" name="search_ai" ${O.search_ai ? 'checked' : ''}> AI answers in search (hook only; nothing is connected)</label>
      <label class="chk"><input type="checkbox" name="judg_search" ${O.judg_search ? 'checked' : ''}> Judgment tab: "Ask" question search with a structured note (only with the 7 tabs; no AI, no paid service)</label>
      <button class="btn">Save</button></form></div>`);
  if (A) saAiWire(A);
  $('#uif').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target.elements;
    try { await PUT('/api/platform/settings', { ui_shell: f.ui_shell.value, ui_shell_firms: f.ui_shell_firms.value, search_scopes: ['mine'].concat(f.sc_library.checked ? ['library'] : [], f.sc_web.checked ? ['web'] : []), search_mic: f.search_mic.checked, search_ai: f.search_ai.checked, judg_search: f.judg_search.checked }); toast('Saved'); go(); }
    catch (ex) { toast(ex.message, true); }
  };
  $('#sf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target.elements;
    try { await PUT('/api/platform/settings', { ecourts_all: f.ecourts_all.checked, courtdata_mode: f.courtdata_mode.value, ecourts_key: f.ecourts_key.value.trim(), claude_all: f.claude_all.checked, auto_bill: f.auto_bill.checked, platform_key: f.platform_key.value.trim(), rate_in: f.rate_in.value, rate_out: f.rate_out.value, usd_inr: f.usd_inr.value, product: f.product.value }); toast('Saved'); go(); }
    catch (ex) { toast(ex.message, true); }
  };
}


/* ===== AI provider switch: which company's model does which job ===== */
function saAiCard(A) {
  const paid = A.providers.filter((p) => p.paid), loc = A.providers.find((p) => p.id === 'local');
  const st = (p) => p.ready ? '<span style="color:#1a7f37">ready</span>' : p.enabled ? '<span style="color:#b42318">no key</span>' : '<span class="mute">off</span>';
  const use = (p) => p.usage ? `${p.usage.calls} calls, US$ ${(+p.usage.usd).toFixed(2)}` : '—';
  const lv = (id) => (A.live || []).find((x) => x.id === id) || {};
  const st0 = st; const stx = (p) => lv(p.id).down_until ? '<span style="color:#b54708">set aside till ' + esc(new Date(lv(p.id).down_until).toLocaleTimeString()) + '</span>' : lv(p.id).over_budget ? '<span style="color:#b54708">budget used up</span>' : st0(p);
  return `<div class="card"><h2>AI provider</h2>
    <p class="mute">One switch for every Vakpati feature. Search and templates use no AI. Background bulk work goes to the local model on the Mac mini. Final research answers and drafts go to the paid model chosen here; if it fails, the next ready one in the order takes over.</p>
    <form id="aif">
      <div class="grid2"><label class="chk"><input type="checkbox" name="auto" ${A.auto ? 'checked' : ''}> Automatic change-over (when I am not available): a provider that fails ${'<input name="auto_fails" type="number" min="1" max="20" style="width:3.5em" value="' + esc(A.auto_fails) + '">'} times in 10 minutes, or uses up its monthly budget, is set aside and the next one takes over; it is tried again after ${'<input name="auto_rest" type="number" min="5" max="1440" style="width:4.5em" value="' + esc(A.auto_rest) + '">'} minutes and comes back by itself.</label>
      <div class="mute">${(A.switches || []).length ? 'Recent change-overs: ' + A.switches.map((x) => esc(x.provider + ' - ' + x.why + ' (' + new Date(x.at).toLocaleString() + ')')).join('; ') : 'No change-over so far.'}</div></div>
      <div class="grid2"><div><label>Paid model for final answers and drafts</label><select name="final">${paid.map((p) => `<option value="${p.id}" ${A.final === p.id ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select></div>
      <div><label>Fallback order (first to last)</label><input name="order" value="${esc(A.order.join(', '))}" placeholder="anthropic, gemini, openai"></div></div>
      <div class="tw"><table><tr><th>Provider</th><th>On</th><th>Status</th><th>Key</th><th>Strong model</th><th>Fast model</th><th>US$ per million in / out</th><th>Monthly budget US$</th><th>This month</th><th></th></tr>
      ${A.providers.map((p) => `<tr data-p="${p.id}"><td>${esc(p.label)}</td><td><input type="checkbox" name="on_${p.id}" ${p.enabled ? 'checked' : ''}></td><td>${stx(p)}</td>
        <td><input name="key_${p.id}" type="text" autocomplete="off" data-lpignore="true" style="-webkit-text-security:disc;width:9em" placeholder="${p.key_set ? 'saved - leave empty' : p.id === 'local' ? 'token (optional)' : 'paste key'}"></td>
        <td>${saModelSel('strong_' + p.id, p.strong || p.strong_default)}</td><td>${saModelSel('fast_' + p.id, p.fast || p.fast_default)}</td>
        <td><input name="rin_${p.id}" type="number" step="0.01" value="${p.rates.rin}" style="width:4.5em"> / <input name="rout_${p.id}" type="number" step="0.01" value="${p.rates.rout}" style="width:4.5em"></td>
        <td><input name="bud_${p.id}" type="number" step="1" value="${lv(p.id).budget || ''}" placeholder="no limit" style="width:5em"></td><td class="mute">${use(p)}</td><td><button type="button" class="btn sm" data-test="${p.id}">Test</button></td></tr>`).join('')}</table></div>
      <div class="grid2"><div><label>Local model address on the Mac mini (https://…, OpenAI-compatible, e.g. Ollama behind a tunnel)</label><input name="local_url" value="${esc(A.local_url)}" placeholder="https://ai.vakpatilabs.com"></div>
      <label class="chk"><input type="checkbox" name="bulk_fb" ${A.bulk_paid_fallback ? 'checked' : ''}> If the Mac mini is off, send bulk work to the paid model's fast (cheap) model</label></div>
      <h3>Which job goes where</h3><div class="tw"><table><tr><th>Job</th><th>Goes to</th></tr>
      ${A.features.map((f) => `<tr><td>${esc(f.label)}</td><td><select name="tier_${f.id}">${[['final', 'Paid model (strong)'], ['fast', 'Paid model (fast, cheap)'], ['bulk', 'Local model (Mac mini)']].map(([v, l]) => `<option value="${v}" ${f.tier === v ? 'selected' : ''}>${l}${v === f.def ? ' - default' : ''}</option>`).join('')}</select></td></tr>`).join('')}</table></div>
      <p class="mute">Drafting and research quality drops on the small local model, so keep final drafting on a strong paid model. Type __clear__ in a key box to remove a saved key.</p>
      <button class="btn">Save AI provider</button></form></div>`;
}
// built-in choices shown before the key's own list arrives (or when no key is saved yet)
const SA_KNOWN = { anthropic: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'], gemini: ['gemini-pro-latest', 'gemini-flash-latest', 'gemini-flash-lite-latest'], openai: ['gpt-5', 'gpt-5-mini'], local: ['qwen2.5:14b', 'qwen2.5:7b', 'llama3.1:8b'] };
const saModelSel = (name, cur) => { const p = name.replace(/^(strong|fast)_/, ''); const names = [...new Set([cur].concat(SA_KNOWN[p] || []))].filter(Boolean);
  return `<select name="${name}" data-msel style="width:11em">${names.map((n) => `<option value="${esc(n)}" ${n === cur ? 'selected' : ''}>${esc(n)}</option>`).join('')}<option value="__other__">Other (type a name)…</option></select>`; };
// fill each provider's model drop-downs with the models its key can use (kept: the saved choice)
async function saFillModels(f, p) {
  let r; try { r = await GET('/api/platform/ai/models?provider=' + p); } catch (e) { return; }
  const list = r.models || [];
  ['strong_', 'fast_'].forEach((k) => { const s = f.elements[k + p]; if (!s) return; const cur = s.value;
    const names = [...new Set([cur].concat(list.length ? list : (SA_KNOWN[p] || [])))].filter((x) => x && x !== '__other__');
    s.innerHTML = names.map((n) => `<option value="${esc(n)}" ${n === cur ? 'selected' : ''}>${esc(n)}${n === cur && list.length && !list.includes(n) ? ' (not available to this key)' : ''}</option>`).join('') + '<option value="__other__">Other (type a name)…</option>'; });
  if (r.error && !list.length) { const row = f.querySelector(`tr[data-p="${p}"] td:nth-child(3)`); if (row) row.title = r.error; }
}
function saAiWire(A) {
  const f = $('#aif'); if (!f) return;
  f.querySelectorAll('[data-msel]').forEach((s) => { s.dataset.prev = s.value; s.onchange = () => {
    if (s.value !== '__other__') { s.dataset.prev = s.value; return; }
    const n = (prompt('Model name exactly as the provider writes it:') || '').trim();
    if (!n) { s.value = s.dataset.prev; return; }
    const o = document.createElement('option'); o.value = n; o.textContent = n; s.insertBefore(o, s.lastElementChild); s.value = n; s.dataset.prev = n; }; });
  A.providers.filter((p) => p.ready || p.key_set || (p.id === 'local' && A.local_url)).forEach((p) => saFillModels(f, p.id));
  f.querySelectorAll('[data-test]').forEach((b) => { b.onclick = async () => { b.disabled = true; b.textContent = '…';
    try { const r = await POST('/api/platform/ai/test', { provider: b.dataset.test }); toast(r.ok ? `${b.dataset.test}: working (${r.model}, ${r.ms} ms)` : `${b.dataset.test}: ${r.error}`, !r.ok); } catch (ex) { toast(ex.message, true); }
    b.disabled = false; b.textContent = 'Test'; }; });
  f.onsubmit = async (e) => {
    e.preventDefault(); const v = (n) => (f.elements[n] ? f.elements[n].value : undefined);
    const body = { auto: f.elements.auto.checked, auto_fails: v('auto_fails'), auto_rest: v('auto_rest'), final: v('final'), order: v('order').split(/[\s,]+/).filter(Boolean), local_url: v('local_url'), bulk_paid_fallback: f.elements.bulk_fb.checked,
      providers: A.providers.map((p) => ({ id: p.id, enabled: f.elements['on_' + p.id].checked, key: v('key_' + p.id).trim(), strong: v('strong_' + p.id), fast: v('fast_' + p.id), rate_in: v('rin_' + p.id), rate_out: v('rout_' + p.id), budget: v('bud_' + p.id) })),
      features: A.features.map((x) => ({ id: x.id, tier: v('tier_' + x.id) === x.def ? '' : v('tier_' + x.id) })) };
    try { const r = await PUT('/api/platform/ai', body); toast(r.warning || 'Saved', !!r.warning); go(); } catch (ex) { toast(ex.message, true); }
  };
}

/* ===== services matrix: platform master switch and one switch per firm for every running-cost service ===== */
async function saServices(head) {
  const S = await GET('/api/platform/services');
  view(`${head}<div class="card"><h2>Running-cost services</h2><p class="mute">Every service that costs money has a platform switch (the master) and one switch per firm. A service works for a firm only when <b>both</b> are on. Claude features also need the “Claude AI” row on for that firm. New firms start with everything off. Each firm's own administrator can then choose which of its staff may use a service.</p>
    <div class="tw"><table><tr><th>Service</th><th>Costs</th><th>Platform</th>${S.firms.map((f) => `<th><a href="#/fcfg/${f.id}">${esc(f.name)}</a></th>`).join('')}</tr>
    ${S.services.map((s) => `<tr><td>${esc(s.label)}${s.note ? `<br><span class="mute">${esc(s.note)}</span>` : ''}</td><td class="mute">${esc(s.cost)}</td>
      <td><input type="checkbox" data-m="${s.id}" ${s.master ? 'checked' : ''}></td>${S.firms.map((f) => `<td><input type="checkbox" data-f="${s.id}:${f.id}" ${s.firms[f.id] ? 'checked' : ''}></td>`).join('')}</tr>`).join('')}</table></div></div>`);
  const put = async (b) => { try { await PUT('/api/platform/services', b); toast('Saved.'); } catch (x) { toast(x.message, true); go(); } };
  $$('[data-m]').forEach((c) => (c.onchange = () => put({ id: c.dataset.m, on: c.checked })));
  $$('[data-f]').forEach((c) => (c.onchange = () => { const [i, f] = c.dataset.f.split(':'); put({ id: i, firm_id: +f, on: c.checked }); }));
}

/* ===== Super Admin: the judgments engine (schedule, courts, run now) — works inside the portal, no outside tool needed ===== */
async function saCaselaw(head) {
  let S; try { S = await GET('/api/platform/caselaw/engine'); } catch (e) { return view(`${head}<div class="card"><h2>Case law engine</h2><p>${pill('not reachable', 'bad')} ${esc(e.message)}</p></div>`); }
  const TIERS = [['off', 'Off'], ['meta', 'Search data only'], ['full', 'Search + PDFs + full text']];
  const draw = (S) => {
    const r = S.run, d = S.drive, st = S.settings;
    $('#cle').innerHTML = `<div class="card"><div class="row sp"><h2>Status</h2><span>${engDot('cl:run', !!r.running, 'Case law engine')} ${r.running ? pill('working on ' + r.current + (r.progress ? ' · ' + r.progress + ' files this run' : ''), 'ok') : r.paused ? pill('paused', 'warn') : pill('idle')} ${d.connected ? pill('Drive · ' + (d.email || 'connected'), 'ok') : pill('Cloud drive not connected', 'bad')}</span></div>
      <p class="mute">Queue: ${r.queued.length ? esc(r.queued.join(', ')) : 'empty'} · Server disk free: ${r.free_gb} GB · Last daily run: ${esc(r.last_run || 'never')}</p>
      <div class="row"><button class="btn sm" data-a="run">Run all now</button><button class="btn sm ghost" data-a="pause" data-v="${r.paused ? 0 : 1}">${r.paused ? 'Resume' : 'Pause'}</button><button class="btn sm ghost" data-a="stop">Stop current</button></div></div>
      <div class="card"><div class="row sp"><h2>Automatic daily update</h2>${engDot('cl:daily', !!r.running, 'Daily court update', 'one running flag for scheduled and manual runs')}</div>
      <div class="row"><label class="chk"><input type="checkbox" id="cau" ${st.auto ? 'checked' : ''}> Update every day at</label>
      <select id="chr">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === st.hour ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select> <span class="mute">Indian time</span>
      <label>Files at once</label><input id="ccn" type="number" min="1" max="12" value="${st.concurrency}" style="width:70px"><label>Stop PDFs if disk free below (GB)</label><input id="cgb" type="number" min="1" value="${st.min_free_gb}" style="width:70px"><button class="btn sm" id="cs">Save</button></div>
      <p class="mute">The schedule runs on the server by itself, day and night. Nothing here needs a person or an outside tool to stay switched on. cloud drive is linked on the search service's own page.</p></div>
      <div class="card"><h2>Courts and tribunals</h2><div class="tw"><table><tr><th>Court</th><th>What to collect</th><th>Records</th><th>PDFs in Drive</th><th>Last update</th><th></th></tr>
      ${S.courts.map((c) => c.source === 'planned' ? `<tr><td>${esc(c.name)}</td><td colspan="5" class="mute">reader not built yet</td></tr>` : `<tr><td>${c.tier !== 'off' ? engDot('cl:' + c.code, !!r.running && !!r.current && [c.code, c.name, c.folder].some((v) => v && String(v).toLowerCase() === String(r.current).toLowerCase()), '', c.name) + ' ' : ''}${esc(c.name)} <span class="mute">${esc(c.folder)}</span></td><td><select data-court="${esc(c.code)}">${TIERS.map(([v, l]) => `<option value="${v}" ${c.tier === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td><td>${(c.docs || 0).toLocaleString('en-IN')}</td><td>${(c.pdfs || 0).toLocaleString('en-IN')}</td><td class="mute">${esc(c.last_sync || '—')} ${c.last_status && c.last_status !== 'ok' ? pill(c.last_status, 'warn') : ''}</td><td>${c.tier !== 'off' ? `<button class="btn sm ghost" data-a="run" data-code="${esc(c.code)}">Run</button>` : ''}</td></tr>`).join('')}</table></div></div>
      <div class="card"><h2>Recent activity</h2><pre style="max-height:240px;overflow:auto;font-size:12px;white-space:pre-wrap">${esc(r.log.slice(-25).join('\n'))}</pre></div>`;
    $('#cle').querySelectorAll('[data-a]').forEach((b) => b.onclick = async () => { try { await POST('/api/platform/caselaw/engine/' + b.dataset.a, { code: b.dataset.code, paused: b.dataset.v === '1' }); toast('Done'); refresh(); } catch (e) { toast(e.message, true); } });
    $('#cle').querySelectorAll('[data-court]').forEach((sel) => sel.onchange = async () => { try { await POST('/api/platform/caselaw/engine/court', { code: sel.dataset.court, tier: sel.value }); toast('Saved'); refresh(); } catch (e) { toast(e.message, true); } });
    $('#cs').onclick = async () => { try { await POST('/api/platform/caselaw/engine/settings', { auto: $('#cau').checked, hour: $('#chr').value, concurrency: $('#ccn').value, min_free_gb: $('#cgb').value }); toast('Saved'); refresh(); } catch (e) { toast(e.message, true); } };
  };
  const refresh = async () => { try { S = await GET('/api/platform/caselaw/engine'); if ($('#cle') && !$('#cle').contains(document.activeElement)) draw(S); } catch (e) {} };

  const num = (n) => (n || 0).toLocaleString('en-IN'), mb = (b) => (b / 1073741824).toFixed(1) + ' GB';
  const drawStats = (X) => {
    const T = X.total, row = (c) => { if (c.error) return `<tr><td>${esc(c.court)}</td><td colspan="8" class="mute">${esc(c.error)}</td></tr>`; const k = (n) => (c.treat.find((t) => t.kind === n) ? c.treat.filter((t) => t.kind === n).reduce((a, t) => a + t.n, 0) : 0), lk = c.treat.reduce((a, t) => a + (t.linked || 0), 0);
      return `<tr><td><b>${esc(c.court)}</b></td><td>${num(c.rows)}</td><td>${num(c.text)} <span class="mute">(${c.rows ? Math.round(100 * c.text / c.rows) : 0}%)</span></td><td>${num(c.meta_only)}</td><td>${esc(c.first || '-')}<br>${esc(c.last || '-')}</td><td>${num(k('overruled'))} / ${num(k('per_incuriam'))} / ${num(k('wrongly_decided'))}</td><td>${num(c.flagged)}</td><td>${num(c.treat.reduce((a, t) => a + t.n, 0) - lk)}</td><td>${mb(c.bytes)}</td></tr>`; };
    $('#cst').innerHTML = `<div class="card"><div class="row sp"><h2>Judgment database: what we hold</h2><span class="mute">As on ${esc(new Date(X.at).toLocaleString('en-IN'))} <button class="btn sm ghost" id="cstr">Refresh now</button></span></div>
      <div class="row" style="gap:1.2rem;flex-wrap:wrap"><div><b style="font-size:1.5rem">${num(T.text)}</b><br><span class="mute">judgments with full text and KCL number</span></div><div><b style="font-size:1.5rem">${num(T.meta_only)}</b><br><span class="mute">records with search data only</span></div><div><b style="font-size:1.5rem">${num(T.rows)}</b><br><span class="mute">records in all</span></div><div><b style="font-size:1.5rem;color:#b00020">${num(T.flagged)}</b><br><span class="mute">judgments marked in red (overruled, confirmed)</span></div><div><b style="font-size:1.5rem">${num(T.verify)}</b><br><span class="mute">citations to verify (target not in database yet)</span></div></div>
      <p class="mute">Citations found in judgments: ${num(T.overruled)} overruled, ${num(T.per_incuriam)} per incuriam, ${num(T.wrongly_decided)} wrongly decided. Database size on server ${mb(T.bytes)} · free disk ${X.free_gb === null ? '-' : X.free_gb + ' GB'}.</p>
      <div class="tw"><table><tr><th>Court</th><th>Records</th><th>With text</th><th>Search data only</th><th>KCL numbers (first / last)</th><th>Overruled / per incuriam / wrongly decided</th><th>Marked red</th><th>To verify</th><th>Size</th></tr>${X.courts.map(row).join('')}</table></div>
      ${X.history.length > 1 ? `<h3>Growth, last ${X.history.length} updates</h3><div class="tw"><table><tr><th>Date</th><th>Records</th><th>With text</th><th>Marked red</th><th>Size</th></tr>${X.history.slice().reverse().map((h) => `<tr><td>${esc(h.day)}</td><td>${num(h.rows)}</td><td>${num(h.text)}</td><td>${num(h.flagged)}</td><td>${h.gb} GB</td></tr>`).join('')}</table></div>` : ''}
      <p class="mute">These figures update by themselves every hour and whenever this page is opened, so they follow the database as courts are added or updated.</p></div>`;
    $('#cstr').onclick = async () => { try { drawStats(await GET('/api/platform/caselaw/stats?fresh=1')); toast('Updated'); } catch (e) { toast(e.message, true); } };
  };
  GET('/api/platform/caselaw/stats').then(drawStats).catch((e) => { if ($('#cst')) $('#cst').innerHTML = `<div class="card"><h2>Judgment database: what we hold</h2><p>${pill('not available', 'bad')} ${esc(e.message)}</p></div>`; });
  view(`${head}<div id="cst"></div><div id="cle"></div>`); draw(S);
  const t = setInterval(() => { if (!$('#cle')) return clearInterval(t); refresh(); }, 8000);
}


/* ---- Server and renewals ---- */
const gb = (b) => (b / 1073741824).toFixed(1) + ' GB';
function saBar(label, used, total, extra) {
  const pc = total ? Math.min(100, Math.round((used / total) * 100)) : 0, col = pc > 85 ? '#b3261e' : pc > 70 ? '#c77700' : '#1b7f4b';
  return `<div style="margin:.5rem 0"><div class="row sp"><span>${esc(label)}</span><span class="mute">${gb(used)} of ${total ? gb(total) : '—'} · ${pc}%${extra ? ' · ' + esc(extra) : ''}</span></div><div style="background:#e6e6e6;border-radius:6px;height:14px;overflow:hidden"><div style="width:${pc}%;background:${col};height:100%"></div></div></div>`;
}
function saLine(title, pts, max, unit) {
  if (pts.length < 2) return `<div><b>${esc(title)}</b><p class="mute">Collecting data — a point is added every 10 minutes.</p></div>`;
  const W = 320, H = 90, m = Math.max(max || 0, ...pts) || 1, xy = pts.map((v, i) => `${(i / (pts.length - 1) * W).toFixed(1)},${(H - (v / m) * H).toFixed(1)}`).join(' ');
  return `<div><b>${esc(title)}</b> <span class="mute">now ${pts[pts.length - 1].toFixed(1)}${unit} · peak ${Math.max(...pts).toFixed(1)}${unit} (last 3 days)</span><svg viewBox="0 0 ${W} ${H}" style="width:100%;height:100px;background:#f6f6f6;border-radius:6px"><polyline fill="none" stroke="#2a5db0" stroke-width="2" points="${xy}"/></svg></div>`;
}
async function saServer(head) {
  view(`${head}<div class="card"><p class="mute">Loading…</p></div>`);
  const [D, C] = await Promise.all([GET('/api/platform/server'), GET('/api/platform/causelist')]), n = D.now, h = D.history;
  const up = (s) => Math.floor(s / 86400) + ' days ' + Math.floor((s % 86400) / 3600) + ' h';
  view(`${head}
  <div class="card"><div class="row sp"><h2>Renewals</h2><button class="btn sm" id="rnadd">Add</button></div>
    <p class="mute">Reminders appear in red at the top of every Platform page 30 days before the date. Dates now keep themselves right: Hostinger lines are read from Hostinger every 6 hours, and a line with a cycle moves forward by itself once its date passes (marked "confirm" until you save the date).</p>
    ${(() => { const st = D.renewals_sync || {}; return `<div class="row sp" style="margin:.4rem 0;padding:.5rem .7rem;border:1px solid var(--line);border-radius:10px;background:#fafbfe"><span>${D.hostinger ? pill('Hostinger connected', 'ok') : pill('Hostinger not connected', 'warn')} <span class="mute">${st.at ? 'Last checked ' + esc(new Date(st.at).toLocaleString('en-IN')) + (st.error ? ' — ' + esc(st.error) : '') : 'Not checked yet'}</span></span><span class="row"><button class="btn sm ghost" id="rnhost">${D.hostinger ? 'Change token' : 'Connect Hostinger'}</button><button class="btn sm" id="rnsync">Check now</button></span></div>${(st.msgs || []).length ? `<ul class="mute" style="margin:.2rem 0 .5rem">${st.msgs.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}`; })()}
    <div class="tw"><table><tr><th>What</th><th>Renews on</th><th>Left</th><th>Renews by itself</th><th>Note</th><th></th></tr>${D.renewals.map((r, i) => `<tr><td>${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a>` : esc(r.name)}</td><td><input type="date" data-rd="${i}" value="${esc(r.due)}"></td>
      <td>${r.days === null ? pill('set date', 'warn') : r.days < 0 ? pill('overdue ' + (-r.days) + ' d', 'bad') : r.days <= 30 ? pill(r.days + ' days', 'warn') : pill(r.days + ' days', 'ok')}${r.rolled ? ' ' + pill('confirm', 'warn') : ''}${r.src === 'hostinger' && r.synced ? ' ' + pill('from Hostinger', 'ok') : ''}</td>
      <td><select data-rc="${i}">${[['', 'No'], ['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['halfyearly', 'Half-yearly'], ['yearly', 'Yearly']].map(([v, l]) => `<option value="${v}" ${(r.cycle || '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td><td class="mute">${esc(r.note)}</td><td><button class="btn sm ghost" data-rx="${i}">Remove</button></td></tr>`).join('')}</table></div>
    <button class="btn sm" id="rnsave">Save dates</button></div>
  <div class="card"><h2>Storage</h2>
    ${n.disk ? saBar('Server disk', n.disk.used, n.disk.total, gb(n.disk.free) + ' free') : '<p class="mute">Disk figures are not available.</p>'}
    ${D.drive.error ? `<p class="mute">Cloud drive: ${esc(D.drive.error)}</p>` : saBar('Cloud drive' + (D.drive.email ? ' (' + D.drive.email + ')' : ''), D.drive.usage, D.drive.limit, 'in Drive ' + gb(D.drive.inDrive) + ', bin ' + gb(D.drive.trash))}
    <h3 style="margin:.9rem 0 .3rem">What is using the portal's data folder</h3>
    ${(() => { const mx = Math.max(1, ...D.data.map((x) => x.mb)); return D.data.map((x) => `<div class="row" style="gap:.5rem"><span style="width:150px">${esc(x.name)}</span><div style="flex:1;background:#e6e6e6;border-radius:5px;height:12px"><div style="width:${Math.round(x.mb / mx * 100)}%;background:#2a5db0;height:100%;border-radius:5px"></div></div><span class="mute" style="width:80px;text-align:right">${x.mb >= 1024 ? (x.mb / 1024).toFixed(1) + ' GB' : x.mb + ' MB'}</span></div>`).join('') || '<p class="mute">Nothing measured yet.</p>'; })()}</div>
  <div class="card"><h2>Server running</h2>
    <p class="mute">Up ${up(n.uptime)} · portal running ${up(n.proc_up)} · portal uses ${n.rss_mb} MB · database ${n.db_mb} MB · ${n.cpus} CPUs · memory ${gb(n.mem_total - n.mem_free)} of ${gb(n.mem_total)} · load ${n.load.map((x) => x.toFixed(2)).join(' / ')} · Node ${esc(n.node)}</p>
    <div class="grid2">${saLine('CPU load', h.map((x) => x.load1), n.cpus, '')}${saLine('Memory used', h.map((x) => x.mem_pct), 100, '%')}${saLine('Disk used', h.filter((x) => x.disk_pct != null).map((x) => x.disk_pct), 100, '%')}</div></div>
  <div class="card"><div class="row sp"><h2>Cause lists from the courts</h2><button class="btn sm" id="clrun">Fetch now</button></div>
    <p class="mute">Runs by itself at ${C.slots.join(', ')} Indian time, but only for courts where a firm has an open case; adding or changing a case runs just that court's fetch for that case. Each firm's open cases are matched by case number and every listing is saved as a hearing date. Last run: ${C.last.at ? esc(new Date(C.last.at).toLocaleString('en-IN')) + ' — ' + (C.last.new || 0) + ' new list(s), ' + (C.last.hits || 0) + ' listing(s) recorded' + ((C.last.errors || []).length ? ', problems: ' + esc(C.last.errors.join('; ')) : '') : 'not yet'}</p>
    <div class="tw"><table><tr><th>Court or forum</th><th>List page</th><th></th></tr>${C.sources.map((s, i) => `<tr><td>${esc(s.name)}</td><td class="mute">${esc(s.index)}</td><td>${s.builtin ? pill('built in') : `<button class="btn sm ghost" data-sx="${i - 1}">Remove</button>`}</td></tr>`).join('')}</table></div>
    <button class="btn sm ghost" id="sadd">Add a court, tribunal or forum</button>
    <div style="margin-top:.6rem"><label>Court holidays (no "missing list" alarm on these days; weekends are always skipped)</label><div class="row"><input id="clhol" value="${esc((C.holidays || []).join(', '))}" placeholder="2026-12-25, 2027-01-26" style="flex:1"><button class="btn sm" id="clholsave">Save</button></div></div>
    <div style="margin-top:.6rem"><label>Court display boards, read every 10 minutes in court hours only for courts where a case is listed today (one per line: name | board page URL | source: calcutta-hc, sc or nclt)</label><textarea id="clbrd" rows="2" placeholder="Calcutta HC board | https://… | calcutta-hc">${esc((C.boards || []).map((b) => [b.name, b.url, b.source].join(' | ')).join('\n'))}</textarea><button class="btn sm" id="clbrdsave">Save boards</button></div>
    ${C.last && C.last.canaries && C.last.canaries.length ? `<p class="err">Warnings at the last run: ${esc(C.last.canaries.join('; '))}</p>` : ''}
    ${C.sample && C.sample.rows && C.sample.rows.length ? `<details style="margin-top:.5rem"><summary>Monthly accuracy check (${esc(C.sample.month)}): ${C.sample.rows.length} random matches to verify against the official lists</summary><div class="tw"><table><tr><th>Date</th><th>Case</th><th>Court / item</th><th>Line read</th></tr>${C.sample.rows.map((r) => `<tr><td>${esc(r.list_date)}</td><td>${esc(r.case_no || '')}</td><td>${esc((r.court_no ? 'Court ' + r.court_no : '') + (r.item_no ? ', item ' + r.item_no : ''))}</td><td class="mute">${esc(r.snippet || '')}</td></tr>`).join('')}</table></div></details>` : ''}
    ${C.lists.length ? `<div class="tw" style="margin-top:.6rem"><table><tr><th>List</th><th>Date</th><th>Status</th><th class="n">Cases found</th></tr>${C.lists.map((l) => `<tr><td>${esc(l.title || '')}</td><td>${esc(l.list_date || '')}</td><td>${l.status === 'done' ? pill('read', 'ok') : pill(l.status + (l.note ? ': ' + l.note : ''), 'warn')}</td><td class="n">${l.hits}</td></tr>`).join('')}</table></div>` : ''}</div>`);
  const rows = () => D.renewals.map((r, i) => ({ name: r.name, due: (document.querySelector(`[data-rd="${i}"]`) || {}).value || '', note: r.note, url: r.url, src: r.src || '', cycle: (document.querySelector(`[data-rc="${i}"]`) || {}).value || '' }));
  $('#rnsync').onclick = async (e) => { e.target.disabled = true; e.target.textContent = 'Checking…'; try { const r = await POST('/api/platform/renewals/sync', {}); toast(r.error ? r.error : 'Renewal dates checked.', !!r.error); } catch (err) { toast(err.message, true); } go(); };
  $('#rnhost').onclick = () => ask('Connect Hostinger', [{ name: 'token', label: 'Hostinger API token (hPanel → Account → API → Create token). Leave empty to disconnect.', type: 'password' }], 'Save', async (v) => { const r = await PUT('/api/platform/renewals/hostinger', { token: v.token || '' }); toast(r.connected ? 'Hostinger connected; dates checked.' : 'Hostinger disconnected.'); go(); });
  const saveR = async (arr) => { await PUT('/api/platform/renewals', { renewals: arr }); go(); };
  $('#rnsave').onclick = () => saveR(rows());
  $$('[data-rx]').forEach((b) => (b.onclick = () => { if (sure('Remove this reminder?')) saveR(rows().filter((_, i) => i !== +b.dataset.rx)); }));
  $('#rnadd').onclick = () => ask('Add a renewal reminder', [{ name: 'name', label: 'What renews', required: true }, { name: 'due', label: 'Renews on', type: 'date' }, { name: 'note', label: 'Note' }, { name: 'url', label: 'Link to renew (optional)', ph: 'https://' }], 'Add', async (v) => saveR([...rows(), { name: v.name, due: v.due || '', note: v.note || '', url: v.url || '' }]));
  if ($('#clbrdsave')) $('#clbrdsave').onclick = async () => { try { const boards = $('#clbrd').value.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x[1]).map(([name, url, source]) => ({ name, url, source: source || 'calcutta-hc' })); const r = await PUT('/api/platform/causelist/boards', { boards }); toast(r.boards + ' board(s) saved'); } catch (x) { toast(x.message, true); } };
  if ($('#clholsave')) $('#clholsave').onclick = async () => { try { const r = await PUT('/api/platform/causelist/holidays', { holidays: $('#clhol').value }); toast(r.holidays + ' holiday(s) saved'); } catch (x) { toast(x.message, true); } };
  $('#clrun').onclick = async (e) => { e.target.disabled = true; e.target.textContent = 'Fetching…'; const r = await POST('/api/platform/causelist/run', {}); toast(r.busy ? 'Already running' : `${r.new || 0} new list(s), ${r.hits || 0} listing(s) recorded`); go(); };
  const src = () => C.sources.filter((s) => !s.builtin).map((s) => ({ name: s.name, index: s.index, link: s.link, must: s.must, forum: s.forum }));
  $('#sadd').onclick = () => ask('Add a court, tribunal or forum', [{ name: 'name', label: 'Name', required: true, ph: 'e.g. DRT-2 Kolkata' }, { name: 'index', label: 'Page that lists the cause lists (https)', required: true }, { name: 'link', label: 'Pattern of the list link (regular expression)', required: true, ph: '/Notice-Files/CL/(\\d+)' }, { name: 'forum', label: 'Applies to cases whose Forum field contains (regular expression)', required: true, ph: 'DRT.*Kolkata|Debts Recovery' }, { name: 'must', label: 'Title must contain (optional)', ph: 'cause\\s*list' }], 'Add', async (v) => { await PUT('/api/platform/causelist/sources', { sources: [...src(), { name: v.name, index: v.index, link: v.link, must: v.must, forum: v.forum }] }); go(); });
  $$('[data-sx]').forEach((b) => (b.onclick = async () => { if (sure('Remove this source?')) { await PUT('/api/platform/causelist/sources', { sources: src().filter((_, i) => i !== +b.dataset.sx) }); go(); } }));
}
