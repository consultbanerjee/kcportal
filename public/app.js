'use strict';
/* ===== helpers ===== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
// 79za: text that was saved already encoded (for example "A &amp; B" from an import) is not encoded a second time, so the screen shows "A & B"
const esc = (s) => String(s ?? '').replace(/&(?:amp;)+(?=amp;|lt;|gt;|quot;|#39;|apos;)/g, '&').replace(/&(?!(?:amp|lt|gt|quot|apos|#39);)|[<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* 79zc: of a citation only the court's own numbers are shown (neutral citation, S.C.R. page); no law-report name beside a case name. Same rule as lib/citeshow.js. */
const CSHOW_RX = /(?:\b\d{4}\s*INSC\s*\d+\b|\b\d{4}\s*[:\/]\s*[A-Z]{2,6}(?:-[A-Z]{1,3})?\s*[:\/]\s*\d+(?:-[A-Z]{1,3})?\b|(?:\(\d{4}\)|\[\d{4}\]|\b\d{4})\s*(?:Supp\.?\s*)?(?:\(?\d{1,2}\)?\s*)?S\.?\s?C\.?\s?R\.?(?![A-Za-z])\s*(?:\(?Supp\.?\)?\s*)?\d+)/g;
const cshow = (c) => { const s = String(c == null ? '' : c); if (!s) return ''; const seen = new Set(), out = []; for (const m of s.match(CSHOW_RX) || []) { const v = m.replace(/\s+/g, ' ').trim(), k = v.replace(/[\s.]/g, '').toUpperCase(); if (!seen.has(k)) { seen.add(k); out.push(v); } } return out.join('; '); };
const inr = (p) => '₹' + ((p || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const INV_SORTS = [['new', 'Newest first'], ['old', 'Oldest first'], ['due', 'Highest balance due'], ['amt', 'Highest amount'], ['no', 'Invoice no. (A-Z)']];
const sortInv = (rows, k) => { const r = rows.slice(), d = (i) => (i.inv_date || ''), due = (i) => ['draft', 'cancelled'].includes(i.status) ? 0 : i.total_paise - i.paid_paise;
  const f = { new: (x, y) => d(y).localeCompare(d(x)) || String(y.inv_no).localeCompare(String(x.inv_no)), old: (x, y) => d(x).localeCompare(d(y)) || String(x.inv_no).localeCompare(String(y.inv_no)), due: (x, y) => due(y) - due(x), amt: (x, y) => y.total_paise - x.total_paise, no: (x, y) => String(x.inv_no).localeCompare(String(y.inv_no)) }[k] || null; return f ? r.sort(f) : r; };
const invSortSel = (k) => `<select id="invsort" class="sm" aria-label="Sort invoices" style="max-width:190px">${INV_SORTS.map(([v, l]) => `<option value="${v}" ${v === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
const invSortKey = () => { try { return localStorage.getItem('kc_invsort') || 'new'; } catch (e) { return 'new'; } };
const invSortSave = (k) => { try { localStorage.setItem('kc_invsort', k); } catch (e) {} };
const dt = (s) => s ? new Date(s.length === 10 ? s + 'T00:00:00' : s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const dtm = (s) => s ? new Date(/^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)?$/.test(s) ? s.replace(' ', 'T') + 'Z' : s).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) : '—';
const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10); // India date (IST) everywhere
const pill = (t, k = '') => `<span class="pill ${k}">${esc(t)}</span>`;
const STATUS_PILL = { tagged: 'ok', paid: 'ok', confirmed: 'ok', sent: '', part_paid: 'warn', draft: 'warn', awaiting_payment: 'warn', cancelled: 'bad', expired: 'bad', open: 'ok', closed: '', matched: 'ok', suggested: 'warn', unmatched: 'warn', ignored: '' };
const sp = (s) => pill(String(s).replace(/_/g, ' '), STATUS_PILL[s] || '');

function quoteStart() {
  const el = document.getElementById('qod'); if (!el) return;
  GET('/api/quote').then((q) => { const e = document.getElementById('qod'); if (e && q && q.text) e.innerHTML = `<span class="qt">“${esc(q.text)}”</span> <span class="qb">— ${esc(q.by)}</span>`; }).catch(() => {});
}
let AINAME = 'Vakpati'; const aiGrp = () => AINAME + ' — Legal AI';
let ME = null, FIRM = 'Portal', FIRMQ = '', FEAT = {}, MODS = { off: [], powered: '', product: '' };
const isClient = () => ME && ME.role === 'client';
const can = (...roles) => ME && roles.includes(ME.role);
/* 79zd VIEW AS FIRM (owner 26.12.2026): a Super Admin may see the portal as one firm sees it, read only. The server decides everything (routes/viewas.js);
   here: the picker for the Super Admin, and the bar "Viewing as <firm> - Back to Super Admin" that stays on top while viewing. */
let VIEWAS = null, VAFIRMS = null;
async function vaGo(firmId) {
  try { if (firmId) await POST('/api/viewas/start', { firm_id: firmId }); else await POST('/api/viewas/stop'); } catch (e) { toast(e.message, true); return; }
  try { Object.keys(localStorage).filter((k) => k.startsWith('kc-nav-')).forEach((k) => localStorage.removeItem(k)); } catch (e) {}
  history.replaceState(null, '', location.pathname + (firmId ? '#/' : '#/dashboard')); location.reload();
}
function vaBar() {
  let b = document.getElementById('vabar');
  if (!VIEWAS) { if (b) b.remove(); document.body.classList.remove('va'); return; }
  if (!b) { b = document.createElement('div'); b.id = 'vabar'; b.className = 'noprint'; b.setAttribute('role', 'status'); document.body.insertBefore(b, document.body.firstChild); }
  b.innerHTML = `<span class="vat">Viewing as <b>${esc(VIEWAS.firm)}</b> - read only</span><button type="button" id="vaback">Back to Super Admin</button>`;
  document.body.classList.add('va');
  document.getElementById('vaback').onclick = () => vaGo(0);
}
const vaPick = () => (ME && ME.role === 'superadmin' ? '<select class="vapick noprint" aria-label="View as firm" title="See the portal as a law firm sees it (read only)"><option value="">View as firm</option></select>' : '');
async function vaFill() {
  if (!ME || ME.role !== 'superadmin' || !$('.vapick')) return;
  if (!VAFIRMS) { try { VAFIRMS = (await GET('/api/viewas/firms')).firms || []; } catch (e) { VAFIRMS = null; return; } }
  $$('.vapick').forEach((s) => {
    if (s.options.length < 2) s.insertAdjacentHTML('beforeend', VAFIRMS.map((f) => `<option value="${f.id}"${f.ok ? '' : ' disabled'}>${esc(f.name)}${f.ok ? '' : ' (no Administrator)'}</option>`).join(''));
    s.onchange = () => { const id = +s.value; s.value = ''; if (id) vaGo(id); };
  });
}

function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ''), 3200);
}

async function api(method, url, body) {
  const opt = { method, headers: { 'X-Requested-With': 'kcportal' }, credentials: 'same-origin' };
  if (body instanceof FormData) opt.body = body;
  else if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(url, opt); } catch (e) { throw new Error('No connection. Please check your internet and try again.'); }
  let j = null; try { j = await r.json(); } catch (e) {}
  if (r.status === 403 && ME && ME.role === 'client' && !url.startsWith('/api/login')) { const j403 = await r.clone().json().catch(() => ({})); if (j403.blocked) { ME = null; location.hash = '#/login'; toast(j403.error, true); throw new Error(j403.error); } }
  if (r.status === 401 && !url.startsWith('/api/login') && !url.startsWith('/api/me')) { ME = null; location.hash = '#/login'; throw new Error('Please sign in.'); }
  if (!r.ok) { const er = new Error((j && j.error) || 'Something went wrong.'); if (j && j.choices) er.choices = j.choices; if (j && j.need_code) er.need_code = true; throw er; }
  return j;
}
const GET = (u) => api('GET', u), POST = (u, b) => api('POST', u, b || {}), PUT = (u, b) => api('PUT', u, b), PATCH = (u, b) => api('PATCH', u, b), DEL = (u) => api('DELETE', u);
const qs = (o) => Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');

/* ===== modal form ===== */
function fieldHtml(f) {
  const v = f.value ?? '', id = 'f_' + f.name, req = f.required ? ' required' : '';
  if (f.type === 'checkbox') return `<label class="chk"><input type="checkbox" name="${f.name}" ${v ? 'checked' : ''}> ${esc(f.label)}</label>`;
  let inp;
  if (f.type === 'textarea') inp = `<textarea id="${id}" name="${f.name}"${req} placeholder="${esc(f.ph || '')}">${esc(v)}</textarea>`;
  else if (f.type === 'select') inp = `<select id="${id}" name="${f.name}"${req}>${(f.options || []).map((o) => { const [val, lab] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`; }).join('')}</select>`;
  else inp = `<input id="${id}" name="${f.name}" type="${f.type || 'text'}" value="${esc(v)}"${req} ${f.step ? `step="${f.step}"` : ''} ${f.accept ? `accept="${f.accept}"` : ''} placeholder="${esc(f.ph || '')}" ${f.type === 'password' ? 'autocomplete="new-password"' : ''} ${f.list ? `list="dl_${f.name}"` : ''}>${f.list ? `<datalist id="dl_${f.name}">${f.list.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>` : ''}`;
  return `<label for="${id}">${esc(f.label)}${f.required ? ' *' : ''}</label>${inp}${f.hint ? `<div class="mute">${esc(f.hint)}</div>` : ''}`;
}
/* "+ Add new client…" inside any client drop-down: pick it and two more boxes appear; the client is created when the form is saved */
const NEW_CLIENT = ['__new', '+ Add new client…'];
const newClientFields = () => [{ name: 'new_client', label: 'New client — full name' }, { name: 'new_phone', label: 'New client — phone (optional)', type: 'tel' }];
async function resolveClient(v) {
  if (v.client_id !== '__new') return v.client_id;
  if (!v.new_client) throw new Error('Enter the new client\'s name.');
  return (await POST('/api/clients', { name: v.new_client, phone: v.new_phone || '' })).id;
}
function wireNewClient() {
  setTimeout(() => {
    const f = document.querySelector('.overlay form'), sel = f && f.elements.client_id; if (!sel || !f.elements.new_client) return;
    const els = ['new_client', 'new_phone'].flatMap((n) => [f.querySelector('label[for="f_' + n + '"]'), f.elements[n]]).filter(Boolean);
    const sync = () => els.forEach((e) => (e.style.display = sel.value === '__new' ? '' : 'none')); sel.addEventListener('change', () => { sync(); if (sel.value === '__new') f.elements.new_client.focus(); }); sync();
  }, 0);
}
function ask(title, fields, okLabel, fn, wide) {
  return new Promise((resolve) => {
    const o = document.createElement('div'); o.className = 'overlay';
    o.innerHTML = `<form class="modal ${wide ? 'wide' : ''}" novalidate><h3>${esc(title)}</h3>${fields.map(fieldHtml).join('')}
      <p class="err" hidden></p><div class="row end" style="margin-top:1rem"><button type="button" class="btn ghost" data-x>Cancel</button>${okLabel ? `<button class="btn">${esc(okLabel)}</button>` : ''}</div></form>`;
    document.body.appendChild(o);
    const form = $('form', o), err = $('.err', o);
    const close = (v) => { o.remove(); resolve(v); };
    $('[data-x]', o).onclick = () => close(false);
    o.addEventListener('mousedown', (e) => { if (e.target === o) close(false); });
    const first = $('input,select,textarea', form); if (first) first.focus();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const vals = {};
      for (const f of fields) {
        const el = form.elements[f.name];
        vals[f.name] = f.type === 'checkbox' ? el.checked : f.type === 'file' ? el.files[0] : el.value.trim ? el.value.trim() : el.value;
        if (f.required && (vals[f.name] === '' || vals[f.name] == null || vals[f.name] === false && f.type !== 'checkbox')) { err.hidden = false; err.textContent = f.label + ' is required.'; el.focus(); return; }
      }
      const btn = $('.btn:not(.ghost)', form); if (btn) btn.disabled = true; err.hidden = true;
      try { await fn(vals); close(true); } catch (ex) { err.hidden = false; err.textContent = ex.message; if (btn) btn.disabled = false; }
    };
  });
}
function show(title, html, wide) {
  const o = document.createElement('div'); o.className = 'overlay';
  o.innerHTML = `<div class="modal ${wide ? 'wide' : ''}"><div class="row sp"><h3>${esc(title)}</h3><button class="btn ghost sm" data-x>Close</button></div>${html}</div>`;
  document.body.appendChild(o);
  const close = () => o.remove();
  $('[data-x]', o).onclick = close; o.addEventListener('mousedown', (e) => { if (e.target === o) close(); });
  return { el: o, close };
}
const sure = (msg) => confirm(msg);


/* ===== document template (letter pad) used by invoices, receipts, letters ===== */
let TPLC = null;
async function getTpl(force) { if (!TPLC || force) TPLC = await GET('/api/template'); return TPLC; }
function inWords(paise) {
  const n = Math.round((paise || 0) / 100), ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'], tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (x) => (x < 20 ? ones[x] : tens[Math.floor(x / 10)] + (x % 10 ? ' ' + ones[x % 10] : ''));
  const three = (x) => (x >= 100 ? ones[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' + two(x % 100) : '') : two(x));
  if (!n) return 'Zero Rupees Only';
  const parts = []; let r = n;
  [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']].forEach(([v, name]) => { if (r >= v) { parts.push(three(Math.floor(r / v)) + ' ' + name); r %= v; } });
  if (r) parts.push(three(r));
  return 'Rupees ' + parts.join(' ') + ' Only';
}
const PAGES = { a4: ['A4', 210, 297], legal: ['legal', 216, 356], letter: ['letter', 216, 279] };
const tplUrl = (T, k) => { const v = k === 'letterhead' ? T.v : k === 'logo' ? T.lv : k === 'qr' ? T.qv : T.sv; return T.pub ? `/api/public/invoice/${T.pub}/asset/${k}?v=${v}` : `/api/template/${k}?v=${v}`; };
function sheetFor(T, inner) {
  const s = T.settings, lh = T.has_letterhead, pg = PAGES[s.page_size] || PAGES.a4;
  const font = s.font === 'serif' ? 'Georgia,"Bookman Old Style",serif' : 'Poppins,"Helvetica Neue",Arial,sans-serif';
  const contact = [s.phone, s.email, s.website].filter(Boolean).map(esc).join(' &nbsp;·&nbsp; ');
  const art = lh ? `<img class="lh" src="${tplUrl(T, 'letterhead')}" alt="">` : `<div class="topbar"></div><div class="botbar"></div>`;
  const text = lh ? '' : `<div class="thead">${T.has_logo ? `<img class="tlogo" src="${tplUrl(T, 'logo')}" alt="">` : ''}<div class="tname">${esc(s.header_name)}</div>${s.tagline ? `<div class="ttag">${esc(s.tagline)}</div>` : ''}${s.address ? `<div class="tcon">${esc(s.address)}</div>` : ''}${contact ? `<div class="tcon">${contact}</div>` : ''}</div>`;
  const top = lh ? s.top_mm : 16, bot = lh ? s.bottom_mm : 12, l = s.left_mm ?? s.side_mm ?? 20, r = s.right_mm ?? s.side_mm ?? 20;
  // the table's header/footer rows repeat on every printed page, so the top/bottom margin holds on page 2, 3 ...
  return `<style>@page{size:${pg[0]};margin:0}</style><div class="sheet" style="--pri:${s.primary};--acc:${s.accent};--ttl:${s.title_color};--pw:${pg[1]}mm;--ph:${pg[2]}mm;font-family:${font}">${art}${s.inv_hide_footer && String(inner).includes('class="vi"') ? '<div class="fmask"></div>' : ''}<table class="flow"><thead><tr><td style="height:${top}mm"></td></tr></thead><tfoot><tr><td style="height:${bot}mm"></td></tr></tfoot><tbody><tr><td class="sbody" style="padding:0 ${r}mm 0 ${l}mm">${text}${inner}</td></tr></tbody></table></div>`;
}
const signBlock = (s) => `<div class="isign"><div>For <b>${esc(s.header_name)}</b></div><div class="gap"></div><div>Authorised Signatory${s.signatory_name ? `<br>${esc(s.signatory_name)}${s.signatory_title ? ', ' + esc(s.signatory_title) : ''}` : ''}</div></div>`;

/* ===== router ===== */
const routes = [];
const route = (re, fn, opts = {}) => routes.push({ re, fn, ...opts });
async function embedPage(htmlUrl, jsUrl) {
  if (!window.__empInit) { window.__empInit = 1; window.__emb = []; const o = window.setInterval; window.setInterval = function () { const id = o.apply(window, arguments); window.__emb.push(id); return id; }; }
  window.__emb.forEach(clearInterval); window.__emb = [];
  const t = await (await fetch(htmlUrl, { credentials: 'same-origin' })).text();
  const b = new DOMParser().parseFromString(t, 'text/html').body;
  b.querySelectorAll('script').forEach(e => e.remove());
  b.querySelectorAll('a[href^="/app/"]').forEach(a => { const p = a.closest('p'); if (p) p.remove(); });
  view('<div class="emb">' + b.innerHTML + '</div>');
  await new Promise((ok, no) => { const s = document.createElement('script'); s.src = jsUrl + '?v=' + Date.now(); s.onload = ok; s.onerror = () => no(new Error('Could not load the page script.')); document.body.appendChild(s); });
}
route(/^\/statutes$/, () => embedPage('/statute-updates', '/statute-updates.js'), { only: ['superadmin'] });   // 7-tab shell: a firm user falls through to Statutes by subject
route(/^\/sarthac$/, () => embedPage('/sarthac-admin', '/sarthac-admin.js'));
const view = (html) => { const v = $('#view'); if (v) { v.innerHTML = (typeof saPills === 'function' ? saPills() : '') + html; window.scrollTo(0, 0); } return v; };
function on(root, ev, sel, fn) { root.addEventListener(ev, (e) => { const t = e.target.closest(sel); if (t && root.contains(t)) fn(e, t); }); }

// Super Admin compact menu (release 75a): six groups, each with sub-tab pills. "Classic menu" in the left panel brings the old list back.
const SAGROUPS = [
  ['home', 'Home', [['#/dashboard', 'Overview'], ['#/board', 'Engines Board'], ['#/ledger', 'Document ledger'], ['#/review', 'Judgment review'], ['#/benchmark', 'Benchmark questions'], ['#/master', 'Master Board']], '#/dashboard'],
  ['firms', 'Firms', [['#/firms?tab=firms', 'Firms'], ['#/firms?tab=services', 'Services'], ['#/control', 'Control Centre'], ['#/enquiries', 'Enquiries']], '#/firms?tab=firms'],
  ['money', 'Money', [['#/firms?tab=billing', 'Billing'], ['#/firms?tab=usage', 'AI usage and cost']], '#/firms?tab=billing'],
  ['data', 'Data', [['#/firms?tab=caselaw', 'Case law engine'], ['#/engine', 'Claude reading'], ['#/vk', 'Vakpati Data'], ['#/sarthac', 'SARTHAC'], ['#/statutes', 'Statute updates'], ['#/fetchdesk', 'Fetch Desk'], ['#/actupload', 'Add Acts'], ['#/actamend', 'Acts keep-updated'], ['#/lawmap-admin', 'Subject map queue'], ['#/judgments', 'Add judgments']], '#/firms?tab=caselaw'],
  ['platform', 'Platform', [['#/firms?tab=settings', 'Platform settings'], ['#/firms?tab=server', 'Server and renewals'], ['#/mailhub', 'Mail senders'], ['#/modules', 'Chapters']], '#/firms?tab=settings'],
  ['records', 'Records', [['#/journal', 'Build Journal'], ['#/activity', 'Activity log'], ['#/account', 'Account']], '#/journal'],
];
function saClassic() { try { return localStorage.getItem('kc-sa-classic') === '1'; } catch (e) { return false; } }
function saPillOn(href, hash) {
  const [hp, hq] = hash.split('?'), [pp, pq] = href.split('?');
  if (hp !== pp) return false;
  if (!pq) return true;
  const want = new URLSearchParams(pq).get('tab'), got = new URLSearchParams(hq || '').get('tab') || 'firms';
  return want === got;
}
function saGroupOf(hash) {
  hash = hash || '#/dashboard';
  if (/^#\/fcfg\//.test(hash)) return 'firms';
  for (const g of SAGROUPS) if (g[2].some((x) => saPillOn(x[0], hash))) return g[0];
  return /^#\/firms/.test(hash) ? 'firms' : 'home';
}
function saPills() {
  if (!ME || ME.role !== 'superadmin' || saClassic()) return '';
  const hash = location.hash || '#/dashboard', g = SAGROUPS.find((x) => x[0] === saGroupOf(hash));
  if (!g || g[2].length < 2) return '';
  return '<div class="tabs sapills">' + g[2].map((x) => `<a href="${x[0]}" class="${saPillOn(x[0], hash) ? 'on' : ''}">${x[1]}</a>`).join('') + '</div>';
}
// Client menu (79m): five groups, each [name, icon path, screens]. The same 9 screens as before; Chat (messages to the office) and Live chat (instant answers) are two different screens, so both stay under Messages.
const CLIENT_NAV = [
  ['Home', 'M4 11l8-7 8 7M6 9v11h12V9', [['#/', 'Home']]],
  ['Cases', 'M5 4h14v16H5zM5 9h14M9 4v5M15 4v5', [['#/matters', 'My cases'], ['#/book', 'Book']]],
  ['Files', 'M3 7h7l2 2h9v10H3z', [['#/myfiles', 'My files'], ['#/letters', 'Letters'], ['#/consent', 'Consent']]],
  ['Messages', 'M4 5h16v10H9l-5 4z', [['#/messages', 'Chat'], ['#/livechat', 'Live chat']]],
  ['Fees', 'M4 6h16v12H4zM4 10h16M8 15h3', [['#/invoices', 'Fees']]],
];
const clIco = (d, n) => `<svg class="cl-i" width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
// left panel, phone bar (icon + text, one per group) and the small row of the open group's screens (phones only)
function clientNav(active) {
  const on = (g) => g[2].some(([h]) => active(h));
  const side = CLIENT_NAV.map((g) => g[2].length === 1
    ? `<a href="${g[2][0][0]}" class="cl-a ${active(g[2][0][0])}">${clIco(g[1], 18)}<span>${g[2][0][1]}</span></a>`
    : `<div class="ngrp cl-g">${clIco(g[1], 16)}<span>${g[0]}</span></div>` + g[2].map(([h, l]) => `<a href="${h}" class="sub cl-s ${active(h)}">${l}</a>`).join('')).join('');
  const bottom = CLIENT_NAV.map((g) => `<a href="${g[2][0][0]}" class="${on(g) ? 'on' : ''}"${on(g) ? ' aria-current="page"' : ''}>${clIco(g[1], 22)}<span>${g[0]}</span></a>`).join('');
  const cg = CLIENT_NAV.find((g) => g[2].length > 1 && on(g));
  const sub = cg ? `<nav class="cl-sub noprint" aria-label="${cg[0]}">${cg[2].map(([h, l]) => `<a href="${h}" class="${active(h)}">${l}</a>`).join('')}</nav>` : '';
  return { side, bottom, sub };
}
// Each item is [href, label, group]. Items with a group are shown under that group's heading in the left panel.
function allNavItems() {
  if (ME.role === 'superadmin' && !saClassic()) return SAGROUPS.map((g) => [g[3], g[1]]);
  if (ME.role === 'superadmin') return [['#/dashboard', 'Dashboard'], ['#/firms', 'Settings'], ['#/firms?tab=caselaw', 'Case law engine'], ['#/engine', 'Claude reading'], ['#/vk', 'Vakpati Data'], ['#/enquiries', 'Enquiries'], ['#/journal', 'Build Journal'], ['#/sarthac', 'SARTHAC petitions'], ['#/account', 'Account']];
  if (isClient()) return CLIENT_NAV.flatMap((g) => g[2]);
  const r = ME.role, LG = 'Litigation', n = [['#/', 'Home']], pro = ['admin', 'advocate', 'staff'].includes(r), mod = (k) => !(MODS.off || []).includes(k) && !(MODS.advOff || []).includes(k);
  n.push(['#/find', 'Search']);
  if (pro && mod('efiling')) n.push(['#/forums', 'Filing forums', LG]);
  if (mod('clients')) n.push(['#/clients', 'Clients', LG]);
  if (pro && mod('research')) n.push(['#/research', 'Research Desk', LG]);
  if (pro && mod('land')) n.push(['#/land', 'Land Records', LG]);
  if (pro) n.push(['#/whatsapp', 'WhatsApp', LG]);
  if (pro) n.push(['#/scheduled', 'Scheduled Messages', LG]);
  if (pro) n.push(['#/matters', 'Cases', LG]);
  if (pro && FEAT.courtdata && mod('ecourts')) n.push(['#/ecourts', 'Court search', LG], ['#/causelist', 'Cause list', LG]);
  if (mod('tasks')) n.push(['#/tasks', 'Tasks', LG]);
  n.push(['#/hearings', 'Hearing board', LG]); n.push(['#/workspace', 'Case Diary', LG]); n.push();
  if (r !== 'accounts' && mod('moves')) n.push(['#/moves', 'File movement', LG]);
  if (mod('calendar')) n.push(['#/calendar', 'Calendar', LG]);
  if ((pro || r === 'accounts') && mod('files')) n.push(['#/files', 'Files', LG]);
  
  if (pro && mod('register')) n.push(['#/register', 'In-Out Register', LG]);
  if (FEAT.drafting && pro && mod('draft')) { n.push(['#/draft', 'Drafting (petitions, notices)', LG]); if (mod('letters')) n.push(['#/letters', 'Letters', LG]); }
  if (pro && mod('legalai')) n.push(['#/ai', AINAME, aiGrp()]); // AI-TAB
  if (pro && mod('limitation')) n.push(['#/limitation', 'Limitation', LG]);
  if (pro) n.push(['#/pipeline', 'Pipeline', LG]);

  if (r !== 'accounts' && mod('messages')) n.push(['#/messages', 'Grievance', LG]);
  if ((FEAT.email || FEAT.webmail) && pro && mod('mail')) n.push(['#/mail', 'Mail', 'CRM']);
  if (FEAT.email && pro && mod('mail')) n.push(['#/mailai', 'AI mail replies', aiGrp()]); // AI-TAB
  if (FEAT.chat && mod('chats') && [...['admin', 'advocate', 'staff'], 'telecaller'].includes(r)) n.push(['#/chats', 'Chats', 'CRM']);
  if (mod('sampark') && [...['admin', 'advocate', 'staff'], 'telecaller'].includes(r)) n.push(['#/sampark', 'Sampark chat', 'CRM']);   // 79u: own one-to-one chat (private/views-tabs.js)
  if (mod('crm')) {
    if (['admin', 'advocate', 'staff', 'telecaller'].includes(r)) n.push(['#/followups', 'Follow-ups', 'CRM'], ['#/leads', 'Leads', 'CRM']);
    if (r !== 'accounts') n.push(['#/appointments', 'Calls', 'CRM']);
  }
  if (pro) n.push(['#/addressbook', 'Contacts', 'CRM']);
  if (pro && mod('consents')) n.push(['#/consents', 'Consents', 'CRM']);
  if (pro && mod('compliance')) n.push(['#/compliance', 'Compliance', 'CRM']);   // 79s/79t: Compliance (areas and client register); the Super Admin switches it per firm
  if (mod('accounts') && ['admin', 'advocate', 'accounts'].includes(r)) n.push(['#/accounts', 'Accounts']);
  if (mod('judgments') && r !== 'telecaller' && r !== 'accounts') n.push(['#/judgments', 'Judgments']);
  if (mod('landmarks') && r !== 'telecaller' && r !== 'accounts') n.push(); // LANDMARKS-TAB
  if (r !== 'telecaller' && r !== 'accounts') n.push(['#/articles', 'Articles']); // ARTICLES
  if (r !== 'telecaller' && r !== 'accounts') { n.push(['#/books', 'Books']); if (mod('library')) n.push(['#/acts', 'Central Acts']); }
  if (mod('repository')) REPO_CATS.forEach(([sl, nm]) => n.push(['#/repository/' + sl, nm, 'Repository']));
  if (r === 'admin') n.push(['#/alerts', 'Alerts', 'Settings'], ['#/template', 'Design', 'Settings'], ['#/team', 'Team', 'Settings'], ['#/settings', 'Firm settings', 'Settings'], ['#/activity', 'Activity log', 'Settings'], ['#/plan', 'Plan and usage', 'Settings']);
  return n;
}
/* Vakpati sections (stable ids). Each has an English and an Indian name; the names switch with EN | भा (saved per browser). Screens and hash routes are unchanged. */
const SECTIONS = [
  ['prarambh', 'Home', 'प्रारम्भ', ['#/']],
  ['dainandini', 'Case Diary', 'दैनन्दिनी', ['#/workspace', '#/matters', '#/hearings', '#/ecourts', '#/causelist', '#/moves', '#/limitation', '#/forums', '#/land', '#/register']],
  ['nirnay', 'Judgments', 'निर्णय', ['#/judgments', '#/landmarks', '#/articles']],
  ['medha', 'AI Research', 'मेधा', ['#/ai', '#/research']],
  ['praroop', 'Drafting', 'प्रारूप', ['#/draft', '#/letters']],
  ['sampark', 'Chat', 'सम्पर्क', ['#/chats', '#/whatsapp', '#/scheduled', '#/chatfaq', '#/sampark']],
  ['parartha', 'Compliance', 'परार्थ', ['#/compliance']],
  ['panchang', 'Calendar', 'पंचांग', ['#/calendar']],
  ['karya', 'Tasks', 'कार्य', ['#/tasks', '#/followups']],
  ['samay', 'Appointments', 'समय', ['#/appointments']],
  ['patra', 'Email', 'पत्र', ['#/mail', '#/mailai']],
  ['shulk', 'Payments', 'शुल्क', []],
  ['lekha', 'Accounts', 'लेखा', ['#/accounts']],
  ['kosh', 'Documents', 'कोश', ['#/files']],
  ['vidhi', 'Acts and Books', 'विधि', ['#/books', '#/acts', '#/statutes']],
  ['anuvad', 'Translation', 'अनुवाद', []],
  ['pakshkar', 'Clients', 'पक्षकार', ['#/clients', '#/leads', '#/pipeline', '#/addressbook', '#/consents']],
  ['samadhan', 'Grievance', 'समाधान', ['#/messages', '#/tickets']],
  ['dwar', 'Links', 'द्वार', []],
  ['sanchalan', 'Settings', 'संचालन', []],
];
const SEC_LAB = { '#/workspace': 'Case Diary', '#/matters': 'Cases', '#/hearings': 'Hearing board', '#/ecourts': 'Court search', '#/causelist': 'Cause list', '#/limitation': 'Limitation', '#/forums': 'Filing forums', '#/land': 'Land Records', '#/register': 'In-Out Register', '#/moves': 'File movement', '#/messages': 'Grievance', '#/chats': 'Live chats', '#/addressbook': 'Contacts', '#/draft': 'Drafting (petitions, notices)', '#/mailai': 'AI mail replies', '#/files': 'Folders', '#/template': 'Design', '#/settings': 'Firm settings', '#/research': 'Research Desk' };
function uiLang() { try { return localStorage.getItem('kc-lang') === 'bh' ? 'bh' : 'en'; } catch (e) { return 'en'; } }
function secName(id) { const s = SECTIONS.find((x) => x[0] === id); if (!s) return id; return uiLang() === 'bh' ? '<b>' + s[2] + '</b><small style="display:block;color:#8a92a6;font-size:.7rem;font-weight:400">' + s[1] + '</small>' : s[1]; }
function langSwitch() {
  if (!ME || ME.role === 'superadmin' || isClient()) return ''; const b = uiLang(), st = (on) => 'padding:0;display:inline;' + (on ? 'font-weight:700;text-decoration:underline' : '');
  return '<div class="lsw noprint" style="margin-top:.35rem;font-size:.8rem"><a href="#" data-l="en" style="' + st(b === 'en') + '">EN</a> | <a href="#" data-l="bh" style="' + st(b === 'bh') + '">भा</a></div>';
}
document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('.lsw a'); if (!a) return; e.preventDefault(); try { localStorage.setItem('kc-lang', a.dataset.l); } catch (x) {} if (ME) POST('/api/me/prefs', { ui_lang: a.dataset.l }).catch(() => {}); layout(); go(); });
const SOON_TXT = { shulk: 'Collecting fees by UPI, bank transfer and payment links from one place is coming soon. Until then, receipts and payment links are available under Accounts.', anuvad: 'Translating documents between English, Hindi and Bengali is coming soon.' };
route(/^\/soon\/(shulk|anuvad)$/, async ([id]) => { layout(); const s = SECTIONS.find((x) => x[0] === id); view('<h1>' + esc(s[1]) + '</h1><div class="card"><p><b>Coming soon.</b></p><p class="mute">' + esc(SOON_TXT[id]) + '</p></div>'); });
/* Left panel for office staff: the Vakpati sections. A section with several screens shows them as tabs at the top right (gtStrip). */
/* 7-tab office shell (private/views-tabs.js). Off unless the Super Admin switches the office menu to "7 tabs"; the default 'sections' keeps this file's old menu. */
function tabsOn() { return typeof TABS7 !== 'undefined' && !!TABS7.on && TABS7.on(); }
function navItems() {
  window.__TABS7 = null;
  const all = allNavItems(); if (ME.role === 'superadmin' || isClient()) return all;
  if (tabsOn()) { window.__GT = {}; window.__TABS7 = TABS7.compute(); return window.__TABS7.map((t) => [t.first, t.en]); }
  window.__TABS7 = null;
  const has = (h) => all.find((x) => x[0] === h), out = []; window.__GT = {};
  SECTIONS.forEach(([id, en, bh, hs]) => {
    if (id === 'prarambh') { out.push(['#/', secName(id)]); return; }
    if (id === 'dwar') { if (all.some((x) => x[2] === 'Repository')) out.push(['#/repository/all', secName(id)]); return; }
    if (id === 'sanchalan') hs = all.filter((x) => x[2] === 'Settings').map((x) => x[0]);
    if (id === 'shulk' || id === 'anuvad') { out.push(['#/soon/' + id, secName(id)]); return; }
    const xs = hs.map((h) => { const x = has(h); return x ? [h, SEC_LAB[h] || x[1]] : null; }).filter(Boolean);
    if (!xs.length) return; if (xs.length > 1) window.__GT[id] = xs;
    out.push([xs[0][0], secName(id)]);
  });
  return out;
}
/* The six boxes on the Home dashboard. Each lists shortcuts to screens this person may use; empty boxes are not shown. */
const HOME_BOXES = [
  ['Cases and court', ['#/matters', '#/ecourts', '#/causelist', '#/calendar', '#/tasks', '#/tasks?new=1', '#/hearings', '#/workspace', '#/moves', '#/limitation', '#/forums']],
  ['Drafting and papers', ['#/draft', '#/letters', '#/register', '#/files', '#/template']],
  ['Research and judgments', ['#/ai', '#/research', '#/judgments', '#/land', '#/find']],
  ['Clients and CRM', ['#/clients', '#/leads', '#/followups', '#/tickets', '#/appointments', '#/consents', '#/pipeline']],
  ['Messages and mail', ['#/messages', '#/mail', '#/whatsapp', '#/chats', '#/sampark', '#/scheduled']],
  ['Accounts', ['#/accounts']],
];
function homeBoxes(counts) {
  const all = allNavItems(), lab = { '#/matters': 'Cases', '#/mail': 'Email', '#/files': 'Folders', '#/find': 'Search everything' };
  return HOME_BOXES.map(([title, hs]) => {
    const links = hs.map((h) => all.find((x) => x[0] === h)).filter(Boolean);
    if (!links.length) return '';
    return `<div class="card hbox"><h2>${esc(title)}</h2><div class="hlinks">${links.map(([h, l]) => { const c = counts && counts[h]; return `<a class="hl${c && c.alert ? ' alert' : ''}" href="${h}">${esc(lab[h] || l)}${c && c.n ? ` <b>${c.n}</b>` : ''}</a>`; }).join('')}</div></div>`;
  }).join('');
}
const REPO_CATS = [['all', 'All sections'], ['guidelines', 'Guide lines'], ['courts', 'Courts'], ['high-courts', 'All High Courts'], ['tribunals', 'Tribunals'], ['forums', 'Forums'], ['authorities', 'Authorities'], ['legislatures', 'Parliament and Assemblies'], ['intl-india', 'International courts (India)'], ['intl-other', 'International courts (other)'], ['elibrary', 'eLibrary & Research'], ['govt-repos', 'Government repositories'], ['news-world', 'Newspapers: world'], ['news-india', 'Newspapers: India'], ['news-legal', 'Legal news'], ['central-services', 'Central Govt Services'], ['wb-services', 'West Bengal Govt Services'], ['bodies', 'Professional bodies']];
const REPO_MAP = { courts: 'Courts', 'high-courts': 'All High Courts', tribunals: 'Tribunals', forums: 'Forums (consumer, ADR and grievance)', authorities: 'Authorities and commissions', legislatures: 'Parliament and Legislatures', 'intl-india': 'International courts with a link to India', 'intl-other': 'International courts and bodies (no jurisdiction over India)', elibrary: 'eLibrary & Research', 'govt-repos': 'Government repositories (public)', 'news-world': 'Newspapers — world (free to read)', 'news-india': 'Newspapers — India', 'news-legal': 'News and legal updates', 'central-services': 'Central Government Services', 'wb-services': 'West Bengal Government Services', bodies: 'Professional bodies' };
function navHtml(items, active) {
  let out = '', last = null, gi = 0;
  const store = (k, v) => { try { if (v === undefined) return localStorage.getItem('kc-nav-' + k); localStorage.setItem('kc-nav-' + k, v); } catch (e) {} };
  const open = (g) => items.some(([h, , gg]) => gg === g && active(h)) || store(g) === '1';
  for (const [h, l, g] of items) {
    if (g && g !== last) {
      if (last) out += '</div>';
      const o = open(g);
      out += `<div class="ngrp tg" role="button" tabindex="0" data-g="${esc(g)}" aria-expanded="${o}">${esc(g)} <span class="car">${o ? '▾' : '▸'}</span></div><div class="gbody" ${o ? '' : 'hidden'}>`;
    }
    if (!g && last) { out += '</div><div class="ngrp" style="padding:0;height:6px"></div>'; }
    last = g || null;
    out += `<a href="${h}" class="${active(h)}${g ? ' sub' : ''}">${l}</a>`;
  }
  if (last) out += '</div>';
  return out;
}
function layout() {
  const items = navItems(), cur = location.hash.split('?')[0] || '#/', t7 = !!window.__TABS7;
  const full = location.hash, onCl = ME.role === 'superadmin' && /^#\/firms\?(.*&)?tab=caselaw/.test(full);
  const active0 = (h) => (h.includes('?') ? onCl : h === '#/firms' ? !onCl && (cur === '#/firms' || cur === '#/activity') : h === '#/' ? cur === '#/' || cur === '' : cur.startsWith(h) || cur.startsWith(h.replace(/s$/, ''))) ? 'on' : '';
  const saNew = ME.role === 'superadmin' && !saClassic();
  const active = saNew ? (h) => (saGroupOf(h) === saGroupOf(full) ? 'on' : '') : (h) => active0(h) || (Object.values(window.__GT || {}).some((xs) => xs[0][0] === h && xs.some((x) => active0(x[0]))) ? 'on' : '');
  const cn = isClient() ? clientNav(active) : null;
  if (t7) TABS7.draw(); else $('#app').innerHTML = `<div class="shell${ME.role === 'superadmin' ? ' sa' : ''}${cn ? ' cl' : ''}"><nav class="side"><div class="brand"><img src="/vakpati-mark-spin.svg" alt="" width="36" height="36" style="vertical-align:middle;margin-right:.4rem;border-radius:50%">Vakpati<small>${ME.role === 'superadmin' ? 'SUPER ADMIN' : isClient() ? 'CLIENT PORTAL' : ''}</small>${langSwitch()}</div>
    ${ME.role === 'superadmin' ? '' : '<form id="gs" class="noprint" style="padding:.4rem .7rem"><input name="q" placeholder="Search" aria-label="Search" style="width:100%"></form>'}
    ${cn ? cn.side : navHtml(items, active)}
    <div class="who">${esc(ME.name)}<br><a href="#/account" style="padding:0;display:inline">Account</a> · <a href="#/logout" style="padding:0;display:inline">Sign out</a>${ME.role === 'superadmin' ? `<br><a href="#" data-sa-toggle style="padding:0;display:inline;font-size:11px">${saClassic() ? 'New menu' : 'Classic menu'}</a><br>${vaPick()}` : ''}</div></nav>
    <div style="flex:1;min-width:0"><div class="top"><b>${esc(FIRM)}</b>${isClient() || ME.role === 'superadmin' ? vaPick() : '<button class="btn sm ghost" id="qf" type="button" title="Search everything (Ctrl+K)">Search</button>'}<span><a href="#/account">${esc(ME.name.split(' ')[0])}</a> · <a href="#/logout">Sign out</a></span></div>
    ${cn ? cn.sub : ''}<main class="main" id="view"></main>${MODS.powered ? `<div class="mute noprint" style="text-align:center;padding:.6rem;font-size:10px">${esc(MODS.powered)}</div>` : ''}</div>
    ${cn ? `<nav class="bottom cl5" aria-label="Main menu">${cn.bottom}</nav>` : `<nav class="bottom">${items.slice(0, 20).map(([h, l]) => `<a href="${h}" class="${active(h)}">${l}</a>`).join('')}</nav>`}</div>`;
  vaFill();
  $$('[data-sa-toggle]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); try { localStorage.setItem('kc-sa-classic', saClassic() ? '0' : '1'); } catch (x) {} location.hash = '#/dashboard'; go(); }; });
  $$('.side .tg').forEach((t) => { const tg = () => { const b = t.nextElementSibling, o = b.hidden; if (o) $$('.side .tg').forEach((u) => { if (u !== t && !u.nextElementSibling.hidden) { u.nextElementSibling.hidden = true; u.setAttribute('aria-expanded', false); $('.car', u).textContent = '▸'; try { localStorage.setItem('kc-nav-' + u.dataset.g, '0'); } catch (e) {} } }); b.hidden = !o; t.setAttribute('aria-expanded', o); $('.car', t).textContent = o ? '▾' : '▸'; try { localStorage.setItem('kc-nav-' + t.dataset.g, o ? '1' : '0'); } catch (e) {} }; t.onclick = tg; t.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tg(); } }; });
  if (ME.access_notice) { let seen = false; try { seen = sessionStorage.getItem('kc-acc-notice') === ME.access_notice.until; } catch (e) {}
    if (!seen) { show('Notice: your access will end', `<p>None of your cases with ${esc(FIRM)} is open at present.</p><p><b>Your access to this portal will end on ${esc(ME.access_notice.date)}.</b> Please download any papers you need before that date.</p><p class="mute">If you have a new matter, please contact the office.</p>`); try { sessionStorage.setItem('kc-acc-notice', ME.access_notice.until); } catch (e) {} } }
  if (ME.role === 'admin') GET('/api/alerts/count').then((c) => { if (t7) { TABS7.badge(c); return; } const a = $('.side a[href="#/alerts"]'); if (a && c.open && !$('.abadge', a)) a.insertAdjacentHTML('beforeend', ` <span class="abadge${c.high ? ' hi' : ''}">${c.open}</span>`); }).catch(() => {});
  if (typeof voiceInit === 'function') { try { voiceInit(); } catch (e) {} }
  // firm logo in the side brand (loaded once; harmless if the firm has none)
  getTpl().then((t) => { const b = $('.side .brand'); if (t && t.has_logo && b && !$('.blogo', b)) b.insertAdjacentHTML('afterbegin', `<img class="blogo" src="/api/template/logo?v=${t.lv}" alt="">`); }).catch(() => {});
}

let navToken = 0;
const tabsOn0 = () => { try { return !!ME && tabsOn(); } catch (e) { return false; } };
async function go() {
  const tok = ++navToken;
  const hash = location.hash.replace(/^#/, '') || '/';
  const path = hash.split('?')[0];
  for (const r of routes) {
    const m = path.match(r.re);
    if (!m) continue;
    if (r.only && tabsOn0() && !(ME && r.only.includes(ME.role))) continue;          // 7-tab shell: route kept for these roles only; others fall through
    if (r.yieldIfMe && ME && tabsOn0() && r.yieldIfMe(m)) continue;                  // 7-tab shell: public page steps aside for a signed-in user
    if (!r.public) {
      if (!ME) { location.hash = '#/login'; return; }
      if (ME.role === 'superadmin' && !/^\/(dashboard|firms|activity|account|logout|journal|enquiries|statutes|sarthac|engine|vk|modules|control|board|ledger|review|benchmark|master|livedesk|history|fetchdesk|actupload|actamend|bareact|bareact\/[a-z0-9._-]+|bareact\/[a-z0-9._-]+\/[a-z0-9._-]+|mailhub|lawmap-admin|lawsets|judgments|judgment\/\d+|articles\/manage|articles\/new|articles\/edit\/\d+|fcfg\/\d+)$/.test(path)) { location.hash = '#/dashboard'; return; }
      if (r.roles && !r.roles.includes(ME.role)) { layout(); view('<div class="card">You do not have access to this page.</div>'); return; }
      if (r.office && isClient()) { location.hash = '#/'; return; }
      if (r.client && !isClient()) { location.hash = '#/'; return; }
      layout();
    }
    try { view('<p class="mute">Loading…</p>'); if (r.public) $('#app').innerHTML = ''; await r.fn(m.slice(1), new URLSearchParams(hash.split('?')[1] || ''), tok); }
    catch (e) { if (tok === navToken && $('#view')) view(`<div class="card"><p class="err">${esc(e.message)}</p></div>`); else if (tok === navToken) toast(e.message, true); }
    return;
  }
  if (!ME) { location.hash = '#/login'; return; }
  if (ME.role === 'superadmin' && !/^\/(dashboard|firms|activity|account|logout|journal|enquiries|statutes|sarthac|engine|vk|modules|control|board|ledger|review|benchmark|master|livedesk|history|fetchdesk|actupload|actamend|bareact|bareact\/[a-z0-9._-]+|bareact\/[a-z0-9._-]+\/[a-z0-9._-]+|mailhub|lawmap-admin|lawsets|judgments|judgment\/\d+|articles\/manage|articles\/new|articles\/edit\/\d+|fcfg\/\d+)$/.test(path)) { location.hash = '#/dashboard'; return; }
  layout(); view('<div class="card">Page not found.</div>');
}
window.addEventListener('hashchange', go);

/* ===== floating Back / Forward arrows on every page (left and right edge, signed-in only) ===== */
(function navArrows() {
  const mk = (cls, txt, fn, title) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'navarrow ' + cls; b.textContent = txt; b.title = title; b.setAttribute('aria-label', title); b.onclick = fn; b.style.display = 'none'; document.body.appendChild(b); return b; };
  const L = mk('na-l', '\u2039', () => history.back(), 'Back'), R = mk('na-r', '\u203a', () => history.forward(), 'Forward');
  const upd = () => {
    const on = !!ME && !/^#\/(login|forgot|reset)/.test(location.hash);
    L.style.display = R.style.display = on ? '' : 'none';
    if (on) { const sd = document.querySelector('.side'), w = sd && sd.offsetWidth ? sd.getBoundingClientRect().right : 0; L.style.left = (w + 6) + 'px'; }
  };
  window.addEventListener('hashchange', () => setTimeout(upd, 50)); window.addEventListener('resize', upd); setInterval(upd, 1500); setTimeout(upd, 300);
})();

/* ===== auth views ===== */
function authShell(inner) {
  $('#app').innerHTML = `<div class="login"><div class="pubhead"><h1 style="margin:0"><img src="/vakpati-mark.svg" alt="" width="48" height="48" style="vertical-align:middle;margin-right:.5rem;border-radius:50%">Vakpati</h1></div><div class="card">${inner}</div></div>`;
}
const ENQ_HEAD = '<h1 style="margin:0"><img src="/vakpati-mark.svg" alt="" width="48" height="48" style="vertical-align:middle;margin-right:.5rem;border-radius:50%">Vakpati | वाक्पति</h1><p class="mute" style="margin:.2rem 0 0">24x7 Law Office for Indian advocates</p>';
route(/^\/(register|contact)$/, async ([kind]) => {
  if (ME) { location.hash = '#/'; return; }
  authShell('<h2>' + (kind === 'register' ? 'New Registration' : 'Contact us') + '</h2><p class="mute">' + (kind === 'register' ? 'Tell us about your law firm. We will contact you. No account is created until we approve it.' : 'Write to us and we will reply.') + '</p><form id="ef"><label>Your name</label><input name="name" required maxlength="120"><label>Email</label><input name="email" type="email" required maxlength="160"><label>Phone</label><input name="phone" maxlength="30">' + (kind === 'register' ? '<label>Law firm name</label><input name="firm_name" maxlength="160"><label>City</label><input name="city" maxlength="80">' : '') + '<label>Message</label><textarea name="message" rows="3" maxlength="2000"></textarea><input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true"><div class="err" hidden></div><div style="margin-top:1rem"><button class="btn" style="width:100%">Send</button></div></form><p style="margin:.8rem 0 0"><a href="#/login">Back to login</a></p>');
  const ph = $('.pubhead'); if (ph) ph.innerHTML = ENQ_HEAD;
  $('#ef').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target, el = f.elements, err = $('.err', f), b = $('button', f); b.disabled = true; err.hidden = true;
    try { await POST('/api/public/enquiry', { kind, name: el.name.value, email: el.email.value, phone: el.phone.value, firm_name: el.firm_name ? el.firm_name.value : '', city: el.city ? el.city.value : '', message: el.message.value, website: el.website.value }); f.outerHTML = '<p><b>Thank you.</b> We have received your message and will contact you soon.</p>'; }
    catch (ex) { err.hidden = false; err.textContent = ex.message; b.disabled = false; }
  };
}, { public: true, yieldIfMe: (m) => m[1] === 'register' });   // signed-in office user: #/register is the In-Out Register (S13: #/contact keeps its redirect)
route(/^\/enquiries$/, async () => {
  const r = await GET('/api/platform/enquiries');
  view('<h1>Enquiries</h1><div class="card"><div class="tw"><table><tr><th>Date</th><th>Type</th><th>Name</th><th>Firm / city</th><th>Contact</th><th>Message</th><th>Status</th><th></th></tr>' + (r.rows.length ? r.rows.map((x) => '<tr><td>' + esc(x.created_at) + '</td><td>' + esc(x.kind) + '</td><td>' + esc(x.name) + '</td><td>' + esc((x.firm_name || '') + (x.city ? ', ' + x.city : '')) + '</td><td>' + esc(x.email) + '<br>' + esc(x.phone || '') + '</td><td>' + esc(x.message || '') + '</td><td>' + esc(x.status) + '</td><td><button class="btn sm ghost" data-i="' + x.id + '" data-s="approved">Approve</button> <button class="btn sm ghost" data-i="' + x.id + '" data-s="declined">Decline</button></td></tr>').join('') : '<tr><td colspan="8" class="mute">No enquiries yet.</td></tr>') + '</table></div><p class="mute">Approving only marks the enquiry. Create the firm from Settings when you are ready.</p></div>');
  $$('#view button[data-i]').forEach((b) => { b.onclick = async () => { await POST('/api/platform/enquiries/' + b.dataset.i, { status: b.dataset.s }); go(); }; });
}, { roles: ['superadmin'] });
const LOGIN_KINDS = {
  client: { h: 'Client Login', p: 'Clients receive a private invitation link from the office to set their password.' },
  firm: { h: 'Law Firm Login', p: 'For advocates and office staff of the firm.' },
  admin: { h: 'Administrator Login', p: 'Restricted to firm administrators.' },
};
route(/^\/login(?:\/(client|firm|admin))?$/, async ([kind]) => {
  if (ME) { location.hash = '#/'; return; }
  const hq = (location.hash.split('?')[1] || ''); const qf = new URLSearchParams(hq).get('firm'); if (qf) FIRMQ = qf;
  if (FIRMQ) { try { const pf = await GET('/api/public/firm?firm=' + encodeURIComponent(FIRMQ)); if (pf && pf.name) FIRM = pf.name; } catch (e) {} }
  const k = LOGIN_KINDS[kind] || { h: 'Login', p: 'One login for everyone: clients, advocates, staff, administrators and law firms. After you sign in you are taken to your own pages. New clients receive a private invitation link from the office to set a password.' };
  authShell(`<h2>${k.h}</h2><form id="lf"><label>Email</label><input name="email" type="email" autocomplete="username" required>
    <label>Password</label><input name="password" type="password" autocomplete="current-password" required><div id="cdw" hidden><label>6-digit code from your authenticator app</label><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123456"></div><p class="err" hidden></p>
    <div style="margin-top:1rem"><button class="btn" style="width:100%">Sign in</button></div></form>
    <p style="margin:.8rem 0 0"><a href="#/forgot${FIRMQ ? '?firm=' + encodeURIComponent(FIRMQ) : ''}">Forgot password?</a></p>`);
  if (!kind && !FIRMQ) { const ph = $('.pubhead'); if (ph) ph.innerHTML = '<h1 style="margin:0"><img src="/vakpati-mark.svg" alt="" width="48" height="48" style="vertical-align:middle;margin-right:.5rem;border-radius:50%">Vakpati | वाक्पति</h1><p class="mute" style="margin:.2rem 0 0">24x7 Law Office for Indian advocates</p>'; const lf0 = $('#lf'); if (lf0) lf0.insertAdjacentHTML('afterend', '<p style="margin:.5rem 0 0"><a href="#/register">New Registration</a> · <a href="#/contact">Contact us</a></p>'); if (lf0) lf0.insertAdjacentHTML('afterbegin', '<label>Sign in as</label><select id="lt" name="lt"><option value="firm">Law Firm</option><option value="client">Client</option><option value="superadmin">Super Admin</option></select>'); }
  const doLogin = async (f, firm) => { await POST('/api/login', { email: f.email.value, password: f.password.value, code: f.code ? f.code.value : '', as: (document.getElementById('lt') ? document.getElementById('lt').value : (kind || '')), firm: firm || FIRMQ || '' }); try { Object.keys(localStorage).filter((k) => k.startsWith('kc-nav-')).forEach((k) => localStorage.removeItem(k)); } catch (e) {} await loadMe(); location.hash = (kind === 'firm' && ME && !isClient() && ME.role !== 'superadmin') ? '#/launch' : '#/'; go(); };
  $('#lf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target, err = $('.err', f), b = $('button', f); b.disabled = true; err.hidden = true;
    try { await doLogin(f); }
    catch (ex) {
      if (ex.choices) {
        err.hidden = false; err.innerHTML = 'This email is registered with more than one firm. Which firm do you want to open?<br>' + ex.choices.map((c) => `<button type="button" class="btn ghost pick" data-s="${esc(c.slug)}" style="margin:.3rem .3rem 0 0">${esc(c.name)}</button>`).join('');
        $$('.pick', f).forEach((x) => { x.onclick = async () => { try { await doLogin(f, x.dataset.s); } catch (e2) { err.textContent = e2.message; } }; });
      } else { err.hidden = false; err.textContent = ex.message; if (ex.need_code) { $('#cdw').hidden = false; f.code.focus(); } }
      b.disabled = false;
    }
  };
}, { public: true });

route(/^\/forgot$/, async () => {
  const qf = new URLSearchParams(location.hash.split('?')[1] || '').get('firm'); if (qf) FIRMQ = qf;
  authShell(`<h2>Forgot password</h2><p class="mute">Enter your email. If it is registered, we send a link to set a new password.</p>
    <form id="ff"><label>Email</label><input name="email" type="email" required><p class="err" hidden></p><div style="margin-top:1rem"><button class="btn" style="width:100%">Send link</button></div></form>
    <p style="margin-top:1rem"><a href="#/login${FIRMQ ? '?firm=' + encodeURIComponent(FIRMQ) : ''}">Back to login</a></p>`);
  $('#ff').onsubmit = async (e) => { e.preventDefault(); const f = e.target, err = $('.err', f); try { const r = await POST('/api/forgot', { email: f.email.value, firm: FIRMQ }); err.hidden = false; err.style.color = 'inherit'; err.textContent = r.message; } catch (ex) { err.hidden = false; err.textContent = ex.message; } };
}, { public: true });

route(/^\/invite\/([a-f0-9]+)$/, async ([tok]) => {
  let info; try { info = await GET('/api/invite/' + tok); } catch (e) { authShell(`<h2>Link not valid</h2><p>${esc(e.message)}</p><p class="mute">Ask the office to send a fresh invitation.</p>`); return; }
  authShell(`<h2>Welcome, ${esc(info.name)}</h2><p class="mute">Choose a password for ${esc(info.email)}. At least 8 characters.</p>
    <form id="pf"><label>New password</label><input name="p1" type="password" autocomplete="new-password" required><label>Repeat password</label>
    <input name="p2" type="password" autocomplete="new-password" required><p class="err" hidden></p><div style="margin-top:1rem"><button class="btn" style="width:100%">Set password</button></div></form>`);
  $('#pf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target, err = $('.err', f); err.hidden = true;
    if (f.p1.value !== f.p2.value) { err.hidden = false; err.textContent = 'The two passwords do not match.'; return; }
    try { await POST('/api/invite/' + tok, { password: f.p1.value }); toast('Password set. Please sign in.'); location.hash = '#/login'; }
    catch (ex) { err.hidden = false; err.textContent = ex.message; }
  };
}, { public: true });

route(/^\/launch$/, async () => { view('<div class="card" style="max-width:760px;margin:1.5rem auto;text-align:center"><h2>Welcome, ' + esc(ME.name || 'staff') + '</h2><p class="mute">Choose where to go</p><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px;margin-top:1rem"><a class="btn" href="#/mail" style="padding:22px 10px">&#9993; Email</a><a class="btn" href="#/" style="padding:22px 10px">&#128188; eOffice</a><a class="btn" href="#/chats" style="padding:22px 10px">&#128172; WhatsApp</a></div></div>'); }, { office: true });
route(/^\/logout$/, async () => { try { await POST('/api/logout'); } catch (e) {} ME = null; history.replaceState(null, '', location.pathname + '#/login'); location.reload(); }, { public: true });

route(/^\/account$/, async () => {
  const tf = await GET('/api/2fa').catch(() => ({ on: false }));
  view(`<h1>Account</h1><div class="card"><b>${esc(ME.name)}</b><div class="mute">${esc(ME.email)} · ${esc(ME.role)}</div></div>
    <div class="card"><h2>Change password</h2><button class="btn" id="cp">Change password</button></div>
    <div class="card"><h2>Two-step sign-in</h2><p class="mute">Adds a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, Authy) to your password. Strongly recommended for administrators.</p>
      <p>Status: ${tf.on ? pill('on', 'ok') : pill('off', 'warn')}</p><button class="btn ${tf.on ? 'ghost' : 'gold'}" id="tf">${tf.on ? 'Turn off' : 'Turn on'}</button></div>`);
  $('#cp').onclick = () => ask('Change password', [
    { name: 'current', label: 'Current password', type: 'password', required: true },
    { name: 'next', label: 'New password', type: 'password', required: true, hint: 'At least 8 characters.' }],
    'Change', async (v) => { await POST('/api/password', { current: v.current, next: v.next }); toast('Password changed.'); });
  $('#tf').onclick = async () => {
    if (tf.on) { ask('Turn off two-step sign-in', [{ name: 'password', label: 'Password', type: 'password', required: true }, { name: 'code', label: 'Current 6-digit code', required: true }], 'Turn off', async (v) => { await POST('/api/2fa/disable', v); toast('Two-step sign-in is off.'); go(); }); return; }
    const r = await POST('/api/2fa/start');
    ask('Turn on two-step sign-in', [{ name: 'code', label: 'Enter the 6-digit code shown in the app', required: true, hint: 'Scan this QR in your authenticator app, or type the key: ' + r.secret }], 'Turn on', async (v) => { await POST('/api/2fa/enable', { code: v.code }); toast('Two-step sign-in is on.'); go(); });
    const m = $('.modal'); if (m) m.querySelector('h3').insertAdjacentHTML('afterend', `<div style="text-align:center"><img src="${r.qr}" alt="QR code" width="200" height="200"></div>`);
  };
});

/* application scripts are delivered only after sign-in (Super Admin scripts only to the Super Admin) */
let BUNDLED = false;
async function loadBundle() {
  if (BUNDLED || !ME) return;
  const files = ((await GET('/api/bundle')).files || []).filter((n) => n !== 'views-tabs' || MODS.shell === 'tabs7');   // the 7-tab shell code loads only when it is switched on (speed)
  await Promise.all(files.map((n) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/x/' + n + '.js'; s.async = false; s.onload = ok; s.onerror = () => no(new Error('Could not load the application.')); document.body.appendChild(s); })));
  BUNDLED = true;
}
async function loadMe() { const r = await GET('/api/me'); ME = r.user; VIEWAS = (ME && r.view_as) || null; vaBar(); if (ME && r.ui_lang && r.ui_lang !== uiLang()) { try { localStorage.setItem('kc-lang', r.ui_lang); } catch (e) {} } FIRM = r.tenant.name; document.title = 'Vakpati'; FEAT = {}; MODS = { off: [], powered: '', product: '' }; if (ME) { try { MODS = await GET('/api/modules'); } catch (e) {} } if (ME && ME.role !== 'client' && ME.role !== 'superadmin') { try { FEAT = await GET('/api/features'); } catch (e) {} try { const ls = await GET('/api/legalai/status'); if (ls && ls.name) AINAME = ls.name; } catch (e) {} } if (ME) await loadBundle(); }

/* Release 79p: wide list tables on phones (900px and below) draw as cards, one card per row, each value with its column heading in front.
   This helper only reads the heading row and writes a data-label on each cell and one class on the table; the CSS does the rest and only below 900px.
   It runs on the list screens named in CARD_ON. A table it cannot convert safely (merged cells, a nested table, controls in the heading row) is left alone and scrolls sideways as before. */
(function () {
  // 79zb: more list screens (the health report found tables still pushed sideways on a phone), and tables of three columns
  var CARD_ON = /^#\/(matters|clients|invoices|billing|accounts|compliance|register|dak|acts|activity|team|consents|time|courtdesk|leads|followups|addressbook|hearings|pipeline|moves|tickets|chats|letters|tasks|scheduled|mailsent|causelist|ecourts|work-kinds|plan|judgments|bills|lawsets|subjects|land|limitation|registered|deleted-cases|cases-by-client|conflicts|files|fetch)(\/|\?|$)/, due = false;
  function label(t) {
    if (t.className && !/^(tbl|kc-cards)( (tbl|kc-cards))*$/.test(t.className)) return;
    if (t.querySelector('table') || t.querySelector('[rowspan]')) return;
    var rows = t.rows; if (!rows || rows.length < 2) return;
    var head = rows[0], hc = head.cells, n = hc.length, i, j, r, c;
    if (n < 3) return;
    for (i = 0; i < n; i++) { if (hc[i].tagName !== 'TH' || hc[i].colSpan > 1 || hc[i].querySelector('input,select,button,a')) return; }
    for (i = 1; i < rows.length; i++) {
      c = rows[i].cells;
      if (c.length === 1 && c[0].colSpan >= n) continue;
      if (c.length !== n) return;
      for (j = 0; j < n; j++) { if (c[j].tagName !== 'TD' || c[j].colSpan > 1) return; }
    }
    for (i = 1; i < rows.length; i++) {
      r = rows[i]; c = r.cells;
      if (c.length === 1) { if (!c[0].classList.contains('kc-full')) c[0].classList.add('kc-full'); continue; }
      for (j = 0; j < n; j++) { var tx = (hc[j].textContent || '').trim(); if (c[j].getAttribute('data-label') !== tx) c[j].setAttribute('data-label', tx); }
    }
    if (!head.classList.contains('kc-h')) head.classList.add('kc-h');
    if (!t.classList.contains('kc-cards')) t.classList.add('kc-cards');
  }
  function scan() {
    due = false;
    if (!CARD_ON.test(location.hash || '')) return;
    var v = document.getElementById('view'); if (!v) return;
    var ts = v.querySelectorAll('table');
    for (var i = 0; i < ts.length; i++) { try { label(ts[i]); } catch (e) { /* a table that cannot be read stays a table */ } }
  }
  function later() { if (due) return; due = true; (window.requestAnimationFrame || setTimeout)(scan, 16); }
  if (typeof MutationObserver !== 'function') return;
  var start = function () { new MutationObserver(later).observe(document.body, { childList: true, subtree: true }); later(); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
