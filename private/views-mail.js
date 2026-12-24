'use strict';
/* ===== Mailbox: Titan-style webmail (folders · message list · reading pane · compose) ===== */
const WM = { st: null, folder: 'INBOX', page: 1, q: '', f: '', sel: new Set(), cur: null, items: [], total: 0, folders: [], labels: [], sched: 0, timer: null, cmp: null, last: '' };
const WI = (n) => {   // small line icons
  const P = {
    archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6', star: 'M12 3l2.8 5.8 6.2.9-4.5 4.4 1 6.2L12 17.4 6.5 20.3l1-6.2L3 9.7l6.2-.9z',
    mail: 'M3 5h18v14H3zM3 6l9 7 9-7', block: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8', tag: 'M3 12V3h9l9 9-9 9zM7.5 7.5h.01', spam: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v6M12 16.5h.01',
    more: 'M5 12h.01M12 12h.01M19 12h.01', reply: 'M10 8L4 13l6 5M4 13h11a5 5 0 0 1 5 5v1', replyall: 'M12 8l-6 5 6 5M8 8l-6 5 6 5M6 13h9a5 5 0 0 1 5 5v1', fwd: 'M14 8l6 5-6 5M20 13H9a5 5 0 0 0-5 5v1',
    refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7', gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 9 4.6V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 9h0a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 2z',
    pane: 'M3 4h18v16H3zM14 4v16', inbox: 'M3 13h5l1 3h6l1-3h5M3 13l3-8h12l3 8v6H3z', send: 'M21 3L10 14M21 3l-7 18-4-7-7-4z', draft: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4', clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 3',
    folder: 'M3 6h6l2 2h10v11H3z', plus: 'M12 5v14M5 12h14', back: 'M15 5l-7 7 7 7', print: 'M6 9V3h12v6M6 18H4v-7h16v7h-2M7 14h10v7H7z', attach: 'M21 11l-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7',
    menu: 'M4 6h16M4 12h16M4 18h16', x: 'M6 6l12 12M18 6L6 18', min: 'M5 18h14', max: 'M5 5h14v14H5z', ai: 'M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2z', dl: 'M12 4v11M7 10l5 5 5-5M5 20h14', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    unread: 'M3 5h18v14H3zM3 6l9 7 9-7M19 3h.01', read: 'M3 9l9-6 9 6v11H3zM3 9l9 6 9-6', move: 'M3 6h6l2 2h10v11H3zM10 13h6M13 10l3 3-3 3', tpl: 'M5 3h10l4 4v14H5zM9 12h6M9 16h6', check: 'M5 12l5 5 9-10', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  };
  return `<svg class="wi" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n] || P.more}"/></svg>`;
};
const wmDate = (s, full) => {
  if (!s) return ''; const d = new Date(s), now = new Date(), tz = { timeZone: 'Asia/Kolkata' };
  if (full) return d.toLocaleString('en-IN', { ...tz, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('en-IN', { ...tz, hour: 'numeric', minute: '2-digit' });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString('en-IN', { ...tz, day: 'numeric', month: 'short' });
  return d.toLocaleDateString('en-IN', { ...tz, day: '2-digit', month: '2-digit', year: 'numeric' });
};
const wmSize = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? Math.round(n / 1024) + ' KB' : (n || 0) + ' B';
const wmWho = (a) => a ? (a.name || a.address) : '';
const wmAddr = (a) => a.name ? `${a.name} <${a.address}>` : a.address;
const wmAv = (a) => { const s = (a && (a.name || a.address)) || '?', h = [...s].reduce((x, c) => (x * 31 + c.charCodeAt(0)) >>> 0, 7); return `<span class="wm-av" style="background:hsl(${h % 360},45%,52%)">${esc(s.replace(/[^A-Za-z0-9]/g, '').charAt(0).toUpperCase() || '?')}</span>`; };
const wmQ = (o) => Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
const wmFolder = (p) => WM.folders.find((f) => f.path === p);
const wmSpecial = (k) => (WM.folders.find((f) => f.special === k) || {}).path;
const wmIsVirtual = () => /^__/.test(WM.folder);
const wmFName = (p) => p === '__starred' ? 'Starred' : p === '__scheduled' ? 'Scheduled' : /^__label:/.test(p) ? ((WM.labels.find((l) => 'label:' + l.id === p.slice(2)) || {}).name || 'Label') : ((wmFolder(p) || {}).name || p);
const wmTyping = (e) => { const t = e.target; return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); };
const wmTextToHtml = (t) => esc(t || '').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/\n/g, '<br>');
const wmUrl = () => { const q = wmQ({ folder: WM.folder !== 'INBOX' ? WM.folder : '', uid: WM.cur ? WM.cur.uid : '', mf: WM.cur && WM.cur.folder !== WM.folder ? WM.cur.folder : '' }); try { history.replaceState(null, '', '#/mail' + (q ? '?' + q : '')); } catch (e) {} };

/* 79w: the portal Sent record. Every mail the portal sends for the firm (from the Mail screen, invoices, reminders, letters, notices) with its date and time,
   sender, addressee, subject and attachment names, sent or failed. Only this firm's rows are ever returned by the server. */
const WMS_CAT = { general: 'General', accounts: 'Accounts', reply: 'Reply', system: 'System' };
route(/^\/mailsent$/, async (_, p) => {
  const q = { cat: p.get('cat') || '', status: p.get('status') || '', q: p.get('q') || '' };
  const [st, S] = await Promise.all([GET('/api/mailhub/status'), GET('/api/mailhub/sent?' + wmQ(q))]);
  const when = (s) => (s ? wmDate(s, true) : 'not yet');
  view(`<div class="row sp"><h1>Sent record</h1>${st.on && st.receive ? '<a class="btn sm ghost" href="#/mail">← Mailbox</a>' : ''}</div>
    <div class="card"><p style="margin:0"><b>Mailbox:</b> ${st.on && st.address ? esc(st.address) + (st.receive ? '' : ' <span class="mute">(not connected yet)</span>') : '<span class="mute">the firm has no mailbox of its own in the portal</span>'}
      · <b>Mail goes from:</b> ${st.sender ? esc(st.sender.from) : '<span class="mute">not set up</span>'} · <b>Bills and other accounts mail from:</b> ${st.accounts ? esc(st.accounts.from) : '<span class="mute">not set up</span>'}${st.on && st.receive ? ` · <b>Inbox last read:</b> ${esc(when(st.last_fetch))}${st.problem ? ' <span class="err">(the mailbox could not be read; the portal is trying again by itself)</span>' : ''}` : ''}</p></div>
    <div class="card"><form id="wmsf" class="row" style="flex-wrap:wrap"><select name="cat" aria-label="Type"><option value="">All types</option>${Object.entries(WMS_CAT).map(([k, l]) => `<option value="${k}" ${k === q.cat ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select name="status" aria-label="Result"><option value="">Sent and failed</option><option value="sent" ${q.status === 'sent' ? 'selected' : ''}>Sent</option><option value="failed" ${q.status === 'failed' ? 'selected' : ''}>Failed</option></select>
      <input name="q" value="${esc(q.q)}" placeholder="To, subject or Outward number" aria-label="Search"><button class="btn sm">Show</button></form>
      <p class="mute">The date and time a bill, letter or notice was sent can be traced here. Newest first, up to 200 rows.</p>
      ${S.rows.length ? `<div class="tw"><table><tr><th>Date and time (IST)</th><th>From</th><th>To</th><th>Subject</th><th>Type</th><th>Attachments</th><th>Outward no.</th><th>Result</th></tr>${S.rows.map((r) => `<tr><td style="white-space:nowrap">${esc(String(r.sent_ist || '').replace(' IST', ''))}</td><td>${esc(r.from_addr || '')}</td><td>${esc(r.to_list || '')}</td>
        <td>${esc(r.subject || '')}</td><td>${esc(WMS_CAT[r.category] || r.category)}${r.source ? `<div class="mute">${esc(r.source)}</div>` : ''}</td><td>${(r.attachments || []).map((a) => esc(a)).join('<br>') || '<span class="mute">none</span>'}</td><td>${esc(r.ref || '')}</td>
        <td>${r.status === 'failed' ? pill('failed', 'bad') + `<div class="mute">${esc(r.error || '')}</div>` : pill('sent', 'ok')}</td></tr>`).join('')}</table></div>` : '<p class="mute">No mail in the record yet.</p>'}</div>`);
  $('#wmsf').onsubmit = (e) => { e.preventDefault(); const f = e.target, s = wmQ({ cat: f.cat.value, status: f.status.value, q: f.q.value }); location.hash = '#/mailsent' + (s ? '?' + s : ''); };
}, { roles: ['admin', 'advocate', 'staff', 'accounts'] });

route(/^\/mail$/, async (_, q) => {
  let st; try { st = await GET('/api/wm/status'); } catch (e) { view(`<div class="card"><h2>Email</h2><p>${esc(e.message)}</p><p><a class="btn ghost sm" href="#/mailsent">Sent record</a></p></div>`); return; }   // 79w: the firm mailbox may be switched off
  WM.st = st;
  if (!st.allowed) { view(`<div class="card"><h2>Email</h2><p>E-mail is not enabled for you. Please ask your firm administrator.</p></div>`); return; }
  if (!st.ready) { view(`<div class="card"><h2>Email</h2><p>The firm mailbox is not set up yet. Please contact the portal provider.</p><p><a class="btn ghost sm" href="#/mailsent">Sent record</a></p>${FEAT.email ? '<p><a class="btn ghost sm" href="#/mailai">Open the AI e-mail assistant</a></p>' : ''}</div>`); return; }
  WM.folder = q.get('folder') || 'INBOX'; WM.page = 1; WM.q = ''; WM.f = ''; WM.sel.clear(); WM.cur = null;
  const s = st.settings;
  $('#view').classList.add('wmfull');
  view(`<div class="wm ${s.pane === 'off' ? 'nopane' : ''} ${s.density === 'compact' ? 'compact' : ''} ${s.preview ? '' : 'nosnip'}">
    <div class="wm-top">
      <button class="wm-ib wm-burger" id="wmBurger" title="Folders">${WI('menu')}</button>
      <div class="wm-newgrp"><button class="wm-new" id="wmNew">${WI('draft')} New email</button><button class="wm-new dd" id="wmNewT" title="New email from a template">▾</button></div>
      <form class="wm-search" id="wmS" autocomplete="off">${WI('search')}<input name="q" placeholder="Search mail — sender, subject or text" aria-label="Search mail"><select name="f" aria-label="Show"><option value="">All</option><option value="unread">Unread</option><option value="starred">Starred</option><option value="attach">Has attachment</option></select><button class="wm-ib" title="Search">${WI('search')}</button></form>
      <span class="wm-me" title="Mailbox">${esc(st.address)}</span>
      <a class="wm-ib" href="#/mailsent" title="Sent record: date and time of every mail the portal sent">${WI('check')}</a>
      <button class="wm-ib" id="wmRef" title="Refresh">${WI('refresh')}</button>
      <button class="wm-ib" id="wmPane" title="Reading pane on / off">${WI('pane')}</button>
      <button class="wm-ib" id="wmSet" title="Mail settings">${WI('gear')}</button>
      <button class="wm-ib" id="wmKeys" title="Keyboard shortcuts">?</button>
    </div>
    <div class="wm-body"><aside class="wm-side" id="wmSide"></aside><section class="wm-list" id="wmList"><p class="mute pad">Loading…</p></section><section class="wm-read" id="wmRead"></section></div>
  </div>`);
  wmEmpty();
  wmWire();
  // 79x: the list is drawn the moment it is known (from what the portal keeps); folders and labels follow on their own and never hold it up
  Promise.all([wmLoadFolders(), wmLoadLabels()]).then(() => { if ($('.wm') && !WM.sel.size) wmRedraw(); }).catch((e) => toast(e.message, true));
  await wmLoadList();
  if (q.get('uid')) wmOpen(q.get('mf') || WM.folder, +q.get('uid'));
  clearInterval(WM.timer);
  WM.timer = setInterval(() => { if (!$('.wm')) { clearInterval(WM.timer); return; } if (document.hidden) return; wmLoadFolders(true).catch(() => {}); if (WM.page === 1 && !WM.q && !WM.sel.size && !wmIsVirtual()) wmLoadList(true, true).catch(() => {}); }, 60000);
}, { office: true });

/* ---------- left: folders and labels ---------- */
async function wmLoadFolders(fresh) {
  const r = await GET('/api/wm/folders' + (fresh ? '?fresh=1' : '')); WM.folders = r.folders; WM.sched = r.scheduled; wmSide();
  if (r.stale && !fresh) setTimeout(() => { if ($('.wm')) wmLoadFolders(true).catch(() => {}); }, 50);   // 79x: shown at once from what is kept, then brought up to date
  const inbox = WM.folders.find((f) => f.special === 'inbox'), a = $('.side a[href="#/mail"]');
  if (a) { const b = $('.abadge', a); if (b) b.remove(); if (inbox && inbox.unseen) a.insertAdjacentHTML('beforeend', ` <span class="abadge">${inbox.unseen}</span>`); }
}
async function wmLoadLabels() { WM.labels = await GET('/api/wm/labels'); wmSide(); }
function wmSide() {
  const el = $('#wmSide'); if (!el) return;
  const ic = { inbox: 'inbox', drafts: 'draft', sent: 'send', archive: 'archive', spam: 'spam', trash: 'trash' };
  const row = (path, name, icon, n, extra = '', custom = false) => `<a href="#" class="wm-f ${WM.folder === path ? 'on' : ''} ${n ? 'has' : ''}" data-f="${esc(path)}" ${custom ? 'data-custom="1"' : ''}>${icon}<span class="nm">${esc(name)}</span>${n ? `<b class="n">${n}</b>` : ''}${extra}</a>`;
  const sp = WM.folders.filter((f) => f.special), cu = WM.folders.filter((f) => !f.special);
  const byK = (k) => sp.find((f) => f.special === k);
  let h = `<div class="wm-acct">${wmAv({ address: WM.st.address })}<span>${esc(WM.st.address)}</span></div>`;
  const inbox = byK('inbox'); if (inbox) h += row(inbox.path, 'Inbox', WI('inbox'), inbox.unseen);
  h += row('__starred', 'Starred', WI('star'), 0);
  for (const k of ['sent', 'drafts']) { const f = byK(k); if (f) h += row(f.path, f.name, WI(ic[k]), k === 'drafts' ? f.total : 0); }
  h += row('__scheduled', 'Scheduled', WI('clock'), WM.sched);
  for (const k of ['archive', 'spam', 'trash']) { const f = byK(k); if (f) h += row(f.path, f.name, WI(ic[k]), k === 'spam' ? f.unseen : 0); }
  if (cu.length) h += `<div class="wm-h">Folders</div>` + cu.map((f) => row(f.path, f.path.split(f.delim || '/').length > 1 ? '  '.repeat(f.path.split(f.delim || '/').length - 1) + f.name : f.name, WI('folder'), f.unseen, `<span class="wm-fx" data-fx="${esc(f.path)}" title="Rename or delete">⋯</span>`, true)).join('');
  h += `<a href="#" class="wm-f add" id="wmAddF">${WI('plus')}<span class="nm">Create folder</span></a>`;
  h += `<div class="wm-h">Labels</div>` + WM.labels.map((l) => `<a href="#" class="wm-f ${WM.folder === '__label:' + l.id ? 'on' : ''}" data-f="__label:${l.id}"><i class="wm-dot" style="background:${esc(l.color)}"></i><span class="nm">${esc(l.name)}</span><span class="wm-fx" data-lx="${l.id}" title="Edit label">⋯</span></a>`).join('');
  h += `<a href="#" class="wm-f add" id="wmAddL">${WI('plus')}<span class="nm">Create label</span></a>`;
  h += `<div class="wm-h">More</div>`;
  if (WM.st.ai) h += `<a class="wm-f" href="#/mailai">${WI('ai')}<span class="nm">AI assistant</span></a>`;
  h += `<a href="#" class="wm-f" id="wmBlk">${WI('block')}<span class="nm">Blocked senders</span></a><a href="#" class="wm-f" id="wmTpls">${WI('tpl')}<span class="nm">Templates</span></a>`;
  el.innerHTML = h;
}

/* ---------- middle: message list ---------- */
/* 79x: instant list. What was last shown for a folder is kept in this page (WM.lc) and on the server; it is drawn at once, then the mail server is asked and
   the list is drawn again only if something changed (the scroll position is kept). fresh = ask the mail server now (after an action, on the timer, on Refresh). */
WM.lc = WM.lc || new Map(); WM.mc = WM.mc || new Map(); WM.pf = 0;
const wmKey = () => [WM.folder, WM.page, WM.q, WM.f].join('\n');
const wmListSig = (r) => (r.total || 0) + '|' + (r.items || []).map((x) => x.uid + (x.seen ? 's' : 'u') + (x.flagged ? 'f' : '') + (x.answered ? 'a' : '') + ((x.labels || []).join('.')) + (x.ai ? 'i' : '')).join(',');
function wmRedraw() { const sc = $('.wm-items'), y = sc ? sc.scrollTop : 0; wmRenderList(); const s2 = $('.wm-items'); if (s2 && y) s2.scrollTop = y; }
async function wmLoadList(quiet, fresh) {
  const el = $('#wmList'); if (!el) return;
  fresh = fresh || quiet;   // a quiet reload always follows a change or the timer: ask the mail server straight away
  const per = WM.st.settings.per || 50, key = wmKey(), plain = !wmIsVirtual();
  const show = (r, keep) => { WM.items = r.items; WM.total = r.total; if (keep) wmRedraw(); else wmRenderList(); wmPrefetch(); };
  const had = plain ? WM.lc.get(key) : null;
  if (!quiet) { if (had) show(had); else el.innerHTML = '<p class="mute pad">Loading…</p>'; }
  try {
    if (WM.folder === '__scheduled') { WM.items = await GET('/api/wm/scheduled'); WM.total = WM.items.length; const sf = wmSpecial('scheduled'); WM.items2 = sf ? (await GET('/api/wm/list?' + wmQ({ folder: sf, per: 50 })).catch(() => ({ items: [] }))).items.map((m) => ({ ...m, folder: sf })) : []; }
    else if (/^__label:/.test(WM.folder)) { const r = await GET('/api/wm/labelled?label=' + WM.folder.split(':')[1]); WM.items = r.items; WM.total = r.total; }
    else {
      const url = '/api/wm/list?' + wmQ({ folder: WM.folder, page: WM.page, q: WM.q, f: WM.f, per });
      const put = (r) => { if (wmKey() !== key || !$('#wmList')) return false; const was = WM.lc.get(key), same = was && wmListSig(was) === wmListSig(r); WM.lc.set(key, r); if (WM.lc.size > 30) WM.lc.delete(WM.lc.keys().next().value);
        if (same && (had || quiet)) return true; if (WM.sel.size && same) return true; show(r, !!(had || quiet)); return true; };
      let r = await GET(url + (fresh ? '&fresh=1' : '')); if (!put(r)) return;
      if (r.stale) { r = await GET(url + '&fresh=1'); put(r); }
      return;
    }
  } catch (e) { if (had || quiet) { if (!quiet) toast(e.message, true); } else el.innerHTML = `<p class="err pad">${esc(e.message)}</p>`; return; }   // a list already on screen stays there when the mail server does not answer
  wmRenderList();
}
/* 79x: the first mails of the list are read ahead, one at a time and only while the screen is idle, so a click opens them at once. Reading ahead never marks a mail as read. */
const wmMKey = (folder, uid) => folder + '\n' + uid;
async function wmPeek(folder, uid) {
  const k = wmMKey(folder, uid); if (WM.mc.has(k)) return WM.mc.get(k);
  const pr = GET('/api/wm/msg?' + wmQ({ folder, uid, peek: 1 })); WM.mc.set(k, pr); if (WM.mc.size > 80) WM.mc.delete(WM.mc.keys().next().value);
  pr.catch(() => WM.mc.delete(k)); return pr;
}
function wmPrefetch() {
  const run = ++WM.pf, folder = WM.folder; if (wmIsVirtual() || (wmFolder(folder) || {}).special === 'drafts') return;
  const list = [...WM.items.filter((x) => !x.seen), ...WM.items.filter((x) => x.seen)].slice(0, 8).map((x) => x.uid).filter((u) => !WM.mc.has(wmMKey(folder, u)));
  const step = async () => { if (run !== WM.pf || !$('.wm') || document.hidden || !list.length) return; const u = list.shift(); try { await wmPeek(folder, u); } catch (e) { /* read when opened */ } setTimeout(step, 120); };
  setTimeout(step, 400);
}
function wmRenderList() {
  const el = $('#wmList'); if (!el) return;
  const per = WM.st.settings.per || 50, sent = ['sent', 'drafts'].includes((wmFolder(WM.folder) || {}).special);
  const fs = (wmFolder(WM.folder) || {}).special, n = WM.sel.size;
  const title = WM.q ? `Search: “${esc(WM.q)}”` : esc(wmFName(WM.folder));
  let head;
  if (WM.folder === '__scheduled') head = `<div class="wm-lh"><b>Scheduled</b><span class="mute">${WM.total} waiting</span></div>`;
  else if (n) head = `<div class="wm-lh sel"><input type="checkbox" id="wmAll" checked aria-label="Select all"><b>${n} selected</b><span class="wm-bulk">
      <button class="wm-ib" data-b="archive" title="Archive">${WI('archive')}</button><button class="wm-ib" data-b="delete" title="Delete">${WI('trash')}</button>
      <button class="wm-ib" data-b="read" title="Mark read">${WI('read')}</button><button class="wm-ib" data-b="unread" title="Mark unread">${WI('unread')}</button>
      <button class="wm-ib" data-b="star" title="Star">${WI('star')}</button><button class="wm-ib" data-b="move" title="Move to folder">${WI('move')}</button>
      <button class="wm-ib" data-b="label" title="Label">${WI('tag')}</button><button class="wm-ib" data-b="${fs === 'spam' ? 'notspam' : 'spam'}" title="${fs === 'spam' ? 'Not spam' : 'Mark as spam'}">${WI('spam')}</button>
      <button class="wm-ib" data-b="clear" title="Clear selection">${WI('x')}</button></span></div>`;
  else head = `<div class="wm-lh">${wmIsVirtual() ? '' : '<input type="checkbox" id="wmAll" aria-label="Select all">'}<b>${title}</b>${WM.f ? `<span class="wm-chip">${esc({ unread: 'Unread', starred: 'Starred', attach: 'Has attachment' }[WM.f])} <a href="#" id="wmClrF">×</a></span>` : ''}${WM.q ? '<a href="#" id="wmClrQ" class="mute">clear</a>' : ''}
      <span class="sp"></span>${['trash', 'spam'].includes(fs) && WM.total ? `<button class="btn sm ghost" id="wmEmpty">Empty ${esc(wmFName(WM.folder))}</button>` : ''}
      ${wmIsVirtual() ? '' : `<select id="wmFil" class="wm-fil" aria-label="Filter"><option value="">All</option><option value="unread" ${WM.f === 'unread' ? 'selected' : ''}>Unread</option><option value="starred" ${WM.f === 'starred' ? 'selected' : ''}>Starred</option><option value="attach" ${WM.f === 'attach' ? 'selected' : ''}>Has attachment</option></select>`}</div>`;
  let body;
  if (WM.folder === '__scheduled') body = WM.items.length ? WM.items.map((s) => `<div class="wm-it sch"><div class="l1"><span class="who">To: ${esc(s.to)}</span><span class="dt">${esc(wmDate(s.send_at, true))}</span></div><div class="sub">${esc(s.subject || '(no subject)')}</div>
      <div class="row" style="margin-top:.3rem">${s.status === 'failed' ? `<span class="pill bad">failed: ${esc(s.error || '')}</span>` : s.kind === 'ai' ? `<span class="pill">AI reply${s.auto ? ' (automatic)' : ''}</span>` : ''}
      ${s.kind === 'mail' ? `<button class="btn sm" data-snow="${s.id}">Send now</button><button class="btn sm ghost" data-scan="${s.id}">Cancel (back to Drafts)</button>` : `<a class="btn sm ghost" href="#/mailreply/${s.id}">Open</a>`}</div></div>`).join('') : (WM.items2 && WM.items2.length ? '' : '<div class="wm-none">No scheduled mail.</div>');
  if (WM.folder === '__scheduled' && WM.items2 && WM.items2.length) body += '<div class="wm-h2">Scheduled in the mail server</div>' + WM.items2.map((m) => `<div class="wm-it" data-uid="${m.uid}" data-fold="${esc(m.folder)}" tabindex="0"><div class="wm-ic"><div class="l1"><span class="who">To: ${esc(m.to.map(wmWho).join(', '))}</span><span class="dt">${esc(wmDate(m.date))}</span></div><div class="sub">${esc(m.subject)}</div><div class="snip">${esc(m.snippet || '')}</div></div></div>`).join('');
  else body = WM.items.length ? WM.items.map((m) => {
    const fold = m.folder || WM.folder, on = WM.cur && WM.cur.uid === m.uid && WM.cur.folder === fold;
    const who = sent ? 'To: ' + (m.to.map(wmWho).join(', ') || '(no recipient)') : (m.from.map(wmWho).join(', ') || '(unknown)');
    const labs = m.labels.map((id) => WM.labels.find((l) => l.id === id)).filter(Boolean).map((l) => `<span class="wm-lab" style="--c:${esc(l.color)}">${esc(l.name)}</span>`).join('');
    return `<div class="wm-it ${m.seen ? '' : 'unread'} ${on ? 'on' : ''} ${WM.sel.has(m.uid) ? 'picked' : ''}" data-uid="${m.uid}" data-fold="${esc(fold)}" tabindex="0">
      ${wmIsVirtual() ? '' : `<input type="checkbox" class="wm-ck" ${WM.sel.has(m.uid) ? 'checked' : ''} aria-label="Select">`}
      <div class="wm-ic"><div class="l1"><span class="who">${m.draft ? '<span class="red">Draft</span> ' : ''}${esc(who)}</span>${m.attach ? `<span class="ai">${WI('attach')}</span>` : ''}<span class="dt">${esc(wmDate(m.date))}</span></div>
      <div class="sub">${m.answered ? `<span class="ans" title="Replied">${WI('reply')}</span>` : ''}${m.seen ? '' : '<i class="udot"></i>'}${esc(m.subject)}</div>
      <div class="snip">${esc(m.snippet || '')}</div>${labs || m.ai ? `<div class="tags">${m.ai && m.ai.needs_human ? '<span class="pill bad">needs person</span>' : ''}${m.ai && m.ai.urgent ? '<span class="pill bad">urgent</span>' : ''}${labs}${m.folder && m.folder !== 'INBOX' ? `<span class="wm-lab" style="--c:#8a93a6">${esc(wmFName(m.folder))}</span>` : ''}</div>` : ''}</div>
      <button class="wm-star ${m.flagged ? 'on' : ''}" title="${m.flagged ? 'Unstar' : 'Star'}">${WI('star')}</button></div>`;
  }).join('') : `<div class="wm-none">${WM.q || WM.f ? 'Nothing matches.' : 'No mail here.'}</div>`;
  const from = WM.total ? (WM.page - 1) * per + 1 : 0, to = Math.min(WM.total, WM.page * per);
  const foot = wmIsVirtual() || WM.total <= per ? '' : `<div class="wm-pg"><span>${from}–${to} of ${WM.total}</span><button class="wm-ib" id="wmPrev" ${WM.page <= 1 ? 'disabled' : ''} title="Newer">‹</button><button class="wm-ib" id="wmNext" ${to >= WM.total ? 'disabled' : ''} title="Older">›</button></div>`;
  el.innerHTML = head + `<div class="wm-items">${body}</div>` + foot;
}

/* ---------- right: reading pane ---------- */
function wmEmpty() { const r = $('#wmRead'); if (r) r.innerHTML = `<div class="wm-blank">${WI('mail')}<p>Select a mail to see preview</p></div>`; $('.wm') && $('.wm').classList.remove('reading'); }
async function wmOpen(folder, uid) {
  const r = $('#wmRead'); if (!r) return;
  const sp = (wmFolder(folder) || {}).special;
  if (sp === 'drafts') { wmOpenDraft(folder, uid); return; }
  const wantImg = !!(WM.cur && WM.cur.uid === uid && WM.cur.folder === folder && WM.cur.showImg);
  WM.cur = { folder, uid }; wmUrl();
  $$('.wm-it').forEach((x) => x.classList.toggle('on', +x.dataset.uid === uid && x.dataset.fold === folder));
  $('.wm').classList.add('reading');
  const ahead = WM.mc.get(wmMKey(folder, uid)); let m = null;
  if (ahead) { try { m = await ahead; } catch (e) { m = null; } }
  if (m) { if (!m.seen) { m = { ...m, seen: true, flags: [...(m.flags || []), '\\Seen'] }; WM.mc.set(wmMKey(folder, uid), Promise.resolve(m)); GET('/api/wm/msg?' + wmQ({ folder, uid })).then(() => wmLoadFolders(true)).catch(() => {}); } }   // 79x: read ahead: shown at once, marked as read behind the screen
  else { r.innerHTML = '<p class="mute pad">Opening…</p>';
    try { m = await GET('/api/wm/msg?' + wmQ({ folder, uid })); WM.mc.set(wmMKey(folder, uid), Promise.resolve(m)); } catch (e) { r.innerHTML = `<p class="err pad">${esc(e.message)}</p>`; return; } }
  if (!WM.cur || WM.cur.uid !== uid) return;
  WM.cur = { ...m, folder, showImg: wantImg };
  const it = WM.items.find((x) => x.uid === uid && (x.folder || WM.folder) === folder); if (it && !it.seen) { it.seen = true; const row = $(`.wm-it[data-uid="${uid}"]`); if (row) { row.classList.remove('unread'); const d = $('.udot', row); if (d) d.remove(); } const kl = WM.lc.get(wmKey()); if (kl) (kl.items || []).forEach((x) => { if (x.uid === uid) x.seen = true; }); if (!ahead) wmLoadFolders(true).catch(() => {}); }
  const mine = WM.st.mine || [String(WM.st.address).toLowerCase()], me = mine[0], many = m.to.length + m.cc.length > 1 || m.to.some((a) => !mine.includes(a.address.toLowerCase()));
  const labs = m.labels.map((id) => WM.labels.find((l) => l.id === id)).filter(Boolean).map((l) => `<span class="wm-lab" style="--c:${esc(l.color)}">${esc(l.name)} <a href="#" data-unlab="${l.id}" title="Remove label">×</a></span>`).join('');
  const showImg = WM.st.settings.images || WM.cur.showImg;
  r.innerHTML = `<div class="wm-tb">
      <button class="wm-ib wm-back" id="wmBack" title="Back">${WI('back')}</button>
      <button class="wm-tbb" data-a="archive">${WI('archive')}<span>Archive</span></button><button class="wm-tbb" data-a="delete">${WI('trash')}<span>Delete</span></button>
      <button class="wm-tbb ${m.flagged ? 'on' : ''}" data-a="star">${WI('star')}<span>${m.flagged ? 'Starred' : 'Star'}</span></button><button class="wm-tbb" data-a="unread">${WI('unread')}<span>Mark unread</span></button>
      <button class="wm-tbb" data-a="block">${WI('block')}<span>${m.blocked ? 'Blocked' : 'Block'}</span></button><button class="wm-tbb" data-a="label">${WI('tag')}<span>Label</span></button><button class="wm-tbb" data-a="saveclient" title="Save this email and its attachments to a client's Uploaded folder">${WI('folder')}<span>Save to client</span></button>
      <button class="wm-tbb" data-a="${sp === 'spam' ? 'notspam' : 'spam'}">${WI('spam')}<span>${sp === 'spam' ? 'Not spam' : 'Spam'}</span></button>
      <div class="wm-more"><button class="wm-tbb" data-a="more" title="More">${WI('more')}</button><div class="wm-menu" hidden>
        <a href="#" data-a="reply">Reply</a><a href="#" data-a="replyall">Reply all</a><a href="#" data-a="forward">Forward</a><hr>
        <a href="#" data-a="move">Move to folder…</a><a href="#" data-a="print">Print</a><a href="${'/api/wm/raw?' + wmQ({ folder, uid, view: 1 })}" target="_blank" rel="noopener">Show original</a><a href="${'/api/wm/raw?' + wmQ({ folder, uid })}">Download (.eml)</a>
        ${m.unsubscribe && /https?:/.test(m.unsubscribe) ? `<a href="${esc((m.unsubscribe.match(/<(https?:[^>]+)>/) || [])[1] || '#')}" target="_blank" rel="noopener">Unsubscribe</a>` : ''}
        ${m.blocked ? '<a href="#" data-a="unblock">Unblock sender</a>' : ''}</div></div>
    </div>
    <div class="wm-msg" id="wmMsg">
      <h2 class="wm-subj">${esc(m.subject)}</h2>${labs ? `<div class="tags">${labs}</div>` : ''}${m.saved && m.saved.length ? `<div class="mute" style="margin:.2rem 0">Saved to client folder: ${m.saved.map((x) => esc(x.client_name || 'client') + ' (' + x.files + ' files)').join('; ')}</div>` : ''}
      <div class="wm-card">
        <div class="wm-hd">${wmAv(m.from[0])}<div class="wm-hi"><div><b>${esc(wmWho(m.from[0]) || '(unknown)')}</b> <span class="mute">&lt;${esc((m.from[0] || {}).address || '')}&gt;</span></div>
          <div class="mute wm-to">To: ${esc(m.to.map((a) => mine.includes(a.address.toLowerCase()) ? 'me' : wmWho(a)).join(', ') || '—')}${m.cc.length ? ' · Cc: ' + esc(m.cc.map(wmWho).join(', ')) : ''} <a href="#" id="wmDet">details</a></div>
          <div class="wm-det" hidden>${[['From', m.from], ['Reply-to', m.reply_to], ['To', m.to], ['Cc', m.cc], ['Bcc', m.bcc]].filter(([, v]) => v && v.length).map(([k, v]) => `<div><span class="mute">${k}:</span> ${esc(v.map(wmAddr).join(', '))}</div>`).join('')}<div><span class="mute">Date:</span> ${esc(wmDate(m.date, true))}</div></div></div>
          <div class="wm-hr"><span class="mute">${esc(wmDate(m.date))}</span>${m.attachments.length ? `<span class="mute">${WI('attach')}${m.attachments.length}</span>` : ''}<button class="wm-ib" data-a="reply" title="Reply">${WI('reply')}</button>${many ? `<button class="wm-ib" data-a="replyall" title="Reply all">${WI('replyall')}</button>` : ''}<button class="wm-ib" data-a="forward" title="Forward">${WI('fwd')}</button></div></div>
        ${m.ai ? `<div class="wm-aib">${WI('ai')}<div><b>AI note</b>${m.ai.needs_human ? ' <span class="pill bad">needs person</span>' : ''}${m.ai.urgent ? ' <span class="pill bad">urgent</span>' : ''}<div>${esc(m.ai.summary || '')}</div>${m.ai.draft ? `<div class="row" style="margin-top:.4rem"><button class="btn sm" data-a="usedraft">Use the AI draft reply</button><a class="btn sm ghost" href="#/mail/${m.ai.id}">Open in AI assistant</a></div>` : ''}</div></div>` : ''}
        ${m.remote && !showImg ? `<div class="wm-imgbar">Pictures from the internet are hidden. <a href="#" id="wmImg">Show pictures</a></div>` : ''}
        <div class="wm-bd">${m.hasHtml ? `<iframe id="wmFrame" title="Message" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" src="${'/api/wm/html?' + wmQ({ folder, uid, img: showImg ? 1 : '' })}"></iframe>` : `<div class="wm-txt">${wmTextToHtml(m.text)}</div>`}</div>
        ${m.attachments.length ? `<div class="wm-atts"><div class="mute">${m.attachments.length} attachment${m.attachments.length > 1 ? 's' : ''}</div>${m.attachments.filter((a) => !a.inline || !m.hasHtml).map((a) => { const u = '/api/wm/att?' + wmQ({ folder, uid, i: a.i }), pv = /^(image\/|application\/pdf|text\/plain)/.test(a.type); return `<div class="wm-att">${WI('attach')}<span class="nm" title="${esc(a.name)}">${esc(a.name)}</span><span class="mute">${wmSize(a.size)}</span>${pv ? `<a class="wm-ib" href="${u}&inline=1" target="_blank" rel="noopener" title="Preview">${WI('eye')}</a>` : ''}<a class="wm-ib" href="${u}" title="Download">${WI('dl')}</a></div>`; }).join('')}</div>` : ''}
      </div>
      <div class="wm-qr"><button class="btn ghost sm" data-a="reply">${WI('reply')} Reply</button>${many ? `<button class="btn ghost sm" data-a="replyall">${WI('replyall')} Reply all</button>` : ''}<button class="btn ghost sm" data-a="forward">${WI('fwd')} Forward</button>${WM.st.ai ? `<button class="btn ghost sm" data-a="aireply">${WI('ai')} Reply with AI</button>` : ''}</div>
    </div>`;
  const fr = $('#wmFrame');
  if (fr) fr.onload = () => { try { const d = fr.contentDocument; const fit = () => { fr.style.height = Math.min(20000, d.documentElement.scrollHeight + 8) + 'px'; }; fit(); setTimeout(fit, 400); setTimeout(fit, 1500); $$('img', d).forEach((i) => i.addEventListener('load', fit)); } catch (e) { fr.style.height = '70vh'; } };
}

/* ---------- actions ---------- */
async function wmAct(a, uids, folder) {
  folder = folder || WM.folder;
  const fs = (wmFolder(folder) || {}).special;
  const after = async (msg, keepOpen) => { WM.sel.clear(); if (!keepOpen && WM.cur && uids.includes(WM.cur.uid)) { WM.cur = null; wmEmpty(); wmUrl(); } if (msg) toast(msg); WM.mc.clear(); await Promise.all([wmLoadList(true, true), wmLoadFolders(true)]); };
  if (a === 'archive') { await POST('/api/wm/move', { folder, uids, to: 'archive' }); return after(uids.length > 1 ? uids.length + ' archived' : 'Archived'); }
  if (a === 'delete') { const r = await POST('/api/wm/delete', { folder, uids }); return after(r.forever ? 'Deleted for ever' : 'Moved to Trash'); }
  if (a === 'spam') { await POST('/api/wm/move', { folder, uids, to: 'spam' }); return after('Marked as spam'); }
  if (a === 'notspam') { await POST('/api/wm/move', { folder, uids, to: 'inbox' }); return after('Moved to Inbox'); }
  if (a === 'read' || a === 'unread') { await POST('/api/wm/flags', { folder, uids, seen: a === 'read' }); if (a === 'unread' && WM.cur && uids.includes(WM.cur.uid)) { WM.cur = null; wmEmpty(); wmUrl(); } return after('', true); }
  if (a === 'star' || a === 'unstar') { await POST('/api/wm/flags', { folder, uids, flagged: a === 'star' }); WM.items.forEach((x) => { if (uids.includes(x.uid)) x.flagged = a === 'star'; }); if (WM.cur && uids.includes(WM.cur.uid) && WM.cur.subject) { WM.cur.flagged = a === 'star'; const b = $('.wm-tbb[data-a="star"]'); if (b) { b.classList.toggle('on', a === 'star'); $('span', b).textContent = a === 'star' ? 'Starred' : 'Star'; } } WM.sel.clear(); wmRenderList(); return; }
  if (a === 'move') {
    const opts = [['inbox', 'Inbox'], ...WM.folders.filter((f) => f.path !== folder && f.special !== 'inbox' && f.special !== 'drafts').map((f) => [f.path, f.name])];
    return ask('Move to folder', [{ name: 'to', label: 'Folder', type: 'select', options: opts }], 'Move', async (v) => { await POST('/api/wm/move', { folder, uids, to: v.to }); await after('Moved'); });
  }
  if (a === 'label') {
    if (!WM.labels.length) return wmNewLabel(() => wmAct('label', uids, folder));
    return ask('Label', [{ name: 'label_id', label: 'Label', type: 'select', options: WM.labels.map((l) => [l.id, l.name]) }, { name: 'off', label: 'Remove this label instead', type: 'checkbox' }], 'Apply', async (v) => {
      await POST('/api/wm/label', { folder, uids, label_id: +v.label_id, on: !v.off }); WM.sel.clear(); WM.mc.clear(); await wmLoadList(true, true); if (WM.cur && uids.includes(WM.cur.uid)) wmOpen(folder, WM.cur.uid);
    });
  }
}
function wmNewLabel(then, l) {
  const cols = [['#3b6fd8', 'Blue'], ['#1f7a4d', 'Green'], ['#b3261e', 'Red'], ['#b8893b', 'Gold'], ['#7c4dbd', 'Purple'], ['#0f8b8d', 'Teal'], ['#6b7280', 'Grey'], ['#d9480f', 'Orange']];
  ask(l ? 'Edit label' : 'Create label', [{ name: 'name', label: 'Label name', required: true, value: l ? l.name : '' }, { name: 'color', label: 'Colour', type: 'select', options: cols, value: l ? l.color : '#3b6fd8' }, ...(l ? [{ name: 'del', label: 'Delete this label', type: 'checkbox' }] : [])], 'Save', async (v) => {
    if (l && v.del) { if (!sure('Delete the label “' + l.name + '”? Mails keep their place; only the label goes.')) throw new Error('Cancelled'); await DEL('/api/wm/labels/' + l.id); if (WM.folder === '__label:' + l.id) WM.folder = 'INBOX'; }
    else if (l) await PATCH('/api/wm/labels/' + l.id, v); else await POST('/api/wm/labels', v);
    await wmLoadLabels(); if (then) then(); else wmLoadList(true);
  });
}
function wmGoFolder(p) {
  WM.folder = p; WM.page = 1; WM.sel.clear(); WM.cur = null; WM.q = ''; WM.f = ''; const s = $('#wmS'); if (s) { s.q.value = ''; s.f.value = ''; }
  $('.wm').classList.remove('sideopen'); wmEmpty(); wmUrl(); wmSide(); wmLoadList();
}
function wmNav(step) {
  const rows = $$('.wm-it[data-uid]'); if (!rows.length) return;
  let i = rows.findIndex((x) => x.classList.contains('on')); i = Math.max(0, Math.min(rows.length - 1, i < 0 ? 0 : i + step));
  const r = rows[i]; r.scrollIntoView({ block: 'nearest' }); wmOpen(r.dataset.fold, +r.dataset.uid);
}

/* ---------- compose ---------- */
function wmQuote(m) { return `<br><div class="wm-q">On ${esc(wmDate(m.date, true))}, ${esc(wmAddr(m.from[0] || { address: '' }))} wrote:</div><blockquote>${wmTextToHtml(m.text)}</blockquote>`; }
function wmSig() { const s = WM.st.settings.signature; return s ? `<br><div class="wm-sig">-- <br>${s}</div>` : ''; }
function wmReply(kind, m, aiBody) {
  const mine = WM.st.mine || [String(WM.st.address).toLowerCase()], not = (a) => a.address && !mine.includes(a.address.toLowerCase());
  const subj = kind === 'forward' ? (/^fwd?:/i.test(m.subject) ? m.subject : 'Fwd: ' + m.subject) : (/^re:/i.test(m.subject) ? m.subject : 'Re: ' + m.subject);
  if (kind === 'forward') {
    const hdr = `<br><div class="wm-q">---------- Forwarded message ----------<br>From: ${esc(wmAddr(m.from[0] || { address: '' }))}<br>Date: ${esc(wmDate(m.date, true))}<br>Subject: ${esc(m.subject)}<br>To: ${esc(m.to.map(wmAddr).join(', '))}${m.cc.length ? '<br>Cc: ' + esc(m.cc.map(wmAddr).join(', ')) : ''}</div><br>${wmTextToHtml(m.text)}`;
    return wmCompose({ subject: subj, html: '<br>' + wmSig() + hdr, fwd: { folder: m.folder, uid: m.uid, atts: m.attachments }, title: 'Forward' });
  }
  const first = (m.reply_to.length ? m.reply_to : m.from).filter(not); const to = first.length ? first : m.from;
  const cc = kind === 'replyall' ? [...m.to, ...m.cc].filter(not).filter((a) => !to.some((t) => t.address.toLowerCase() === a.address.toLowerCase())) : [];
  const start = aiBody ? wmTextToHtml(aiBody) : '';
  wmCompose({ to: to.map(wmAddr).join(', '), cc: cc.map(wmAddr).join(', '), subject: subj, html: start + '<br>' + wmSig() + wmQuote(m), in_reply_to: m.message_id, references: [m.references, m.message_id].filter(Boolean).join(' '), reply: { folder: m.folder, uid: m.uid }, title: kind === 'replyall' ? 'Reply all' : 'Reply', ai_reply_id: aiBody && m.ai && m.ai.draft ? m.ai.draft.id : '' });
}
async function wmOpenDraft(folder, uid) {
  try {
    const m = await GET('/api/wm/msg?' + wmQ({ folder, uid, peek: 1 }));
    let html = wmTextToHtml(m.text);
    if (m.hasHtml) { const t = await fetch('/api/wm/html?' + wmQ({ folder, uid, img: 1 }), { credentials: 'same-origin' }).then((r) => r.text()); const d = new DOMParser().parseFromString(t, 'text/html'); html = d.body.innerHTML; }
    wmCompose({ to: m.to.map(wmAddr).join(', '), cc: m.cc.map(wmAddr).join(', '), bcc: m.bcc.map(wmAddr).join(', '), subject: m.subject === '(no subject)' ? '' : m.subject, html, draft_uid: uid, title: 'Draft', fwd: m.attachments.length ? { folder, uid, atts: m.attachments } : null });
  } catch (e) { toast(e.message, true); }
}
function wmCompose(o = {}) {
  if (WM.cmp && WM.cmp.dirty && !sure('Discard the message you are writing and start a new one?')) return;
  if (WM.cmp) wmCloseCmp();
  if (!WM.st.canSend) toast('Sending e-mail is not active for your firm. You can still save drafts.', true);
  const c = { files: [], fwd: o.fwd || null, keep: o.fwd ? o.fwd.atts.map((a) => a.i) : [], draft_uid: o.draft_uid || '', reply: o.reply || null, in_reply_to: o.in_reply_to || '', references: o.references || '', ai_reply_id: o.ai_reply_id || '', dirty: false };
  const el = document.createElement('div'); el.className = 'wm-cmp'; el.innerHTML = `
    <div class="wm-ch"><b>${esc(o.title || 'New email')}</b><span class="sp"></span><button class="wm-ib" data-c="min" title="Minimise">${WI('min')}</button><button class="wm-ib" data-c="max" title="Full screen">${WI('max')}</button><button class="wm-ib" data-c="close" title="Close (saves draft)">${WI('x')}</button></div>
    <div class="wm-cb">
      <div class="wm-cf"><span>From</span><input value="${esc((WM.st.name ? WM.st.name + ' <' : '') + WM.st.address + (WM.st.name ? '>' : ''))}" disabled></div>
      <div class="wm-cf"><span>To</span><input name="to" value="${esc(o.to || '')}" autocomplete="off"><a href="#" data-c="showcc">Cc</a><a href="#" data-c="showbcc">Bcc</a></div>
      <div class="wm-cf" data-row="cc" ${o.cc ? '' : 'hidden'}><span>Cc</span><input name="cc" value="${esc(o.cc || '')}" autocomplete="off"></div>
      <div class="wm-cf" data-row="bcc" ${o.bcc ? '' : 'hidden'}><span>Bcc</span><input name="bcc" value="${esc(o.bcc || '')}" autocomplete="off"></div>
      <div class="wm-cf"><span>Subject</span><input name="subject" value="${esc(o.subject || '')}"></div>
      <div class="wm-ac" hidden></div>
      <div class="wm-rt">${[['bold', 'B', 'Bold'], ['italic', 'I', 'Italic'], ['underline', 'U', 'Underline'], ['strikeThrough', 'S', 'Strike']].map(([k, l, t]) => `<button type="button" data-x="${k}" title="${t}"><${l.toLowerCase() === 's' ? 's' : l.toLowerCase()}>${l}</${l.toLowerCase() === 's' ? 's' : l.toLowerCase()}></button>`).join('')}
        <select data-x="fontSize" title="Size"><option value="">Size</option><option value="2">Small</option><option value="3">Normal</option><option value="4">Large</option></select>
        <input type="color" data-x="foreColor" title="Text colour" value="#1c2230">
        <button type="button" data-x="insertUnorderedList" title="Bullets">• ≡</button><button type="button" data-x="insertOrderedList" title="Numbering">1.</button>
        <button type="button" data-x="justifyLeft" title="Left">⟸</button><button type="button" data-x="justifyFull" title="Justify">☰</button>
        <button type="button" data-x="outdent" title="Decrease indent">⇤</button><button type="button" data-x="indent" title="Increase indent">⇥</button>
        <button type="button" data-x="link" title="Insert link">🔗</button><button type="button" data-x="removeFormat" title="Clear formatting">T̸</button></div>
      <div class="wm-ed" contenteditable="true" spellcheck="true">${o.html || '<br>' + wmSig()}</div>
      <div class="wm-cat"></div>
    </div>
    <div class="wm-cft">
      <div class="wm-sendgrp"><button class="btn" data-c="send">Send</button><button class="btn dd" data-c="sendmenu" title="Schedule send">▾</button>
        <div class="wm-menu up" hidden><a href="#" data-sch="tm9">Tomorrow 9:00 am</a><a href="#" data-sch="tm13">Tomorrow 1:00 pm</a><a href="#" data-sch="mon9">Monday 9:00 am</a><a href="#" data-sch="pick">Pick date and time…</a></div></div>
      <label class="wm-ib" title="Attach files">${WI('attach')}<input type="file" multiple hidden></label>
      <button class="wm-ib" data-c="tpl" title="Insert a template">${WI('tpl')}</button>
      ${WM.st.ai ? `<button class="wm-ib" data-c="ai" title="Write with AI">${WI('ai')}</button>` : ''}
      <span class="sp"></span><span class="mute wm-saved"></span>
      <button class="wm-ib" data-c="save" title="Save draft">${WI('draft')}</button><button class="wm-ib" data-c="discard" title="Discard">${WI('trash')}</button>
    </div>`;
  document.body.appendChild(el); c.el = el; WM.cmp = c;
  const ed = $('.wm-ed', el), atBox = $('.wm-cat', el);
  const drawAtt = () => {
    atBox.innerHTML = [...(c.fwd ? c.fwd.atts.filter((a) => c.keep.includes(a.i)).map((a) => `<span class="wm-chipa">${WI('attach')}${esc(a.name)} <small>${wmSize(a.size)}</small><a href="#" data-fk="${a.i}" title="Remove">×</a></span>`) : []),
      ...c.files.map((f, i) => `<span class="wm-chipa">${WI('attach')}${esc(f.name)} <small>${wmSize(f.size)}</small><a href="#" data-fi="${i}" title="Remove">×</a></span>`)].join('');
  };
  drawAtt();
  const addFiles = (list) => { for (const f of list) { if (c.files.reduce((s, x) => s + x.size, 0) + f.size > 25 * 1048576) { toast('Attachments can be 25 MB in all.', true); break; } c.files.push(f); } c.dirty = true; drawAtt(); };
  $('input[type=file]', el).onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drop'); });
  el.addEventListener('dragleave', () => el.classList.remove('drop'));
  el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('drop'); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
  el.addEventListener('input', () => { c.dirty = true; $('.wm-saved', el).textContent = ''; });
  // formatting
  $('.wm-rt', el).addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  $('.wm-rt', el).addEventListener('click', (e) => { const b = e.target.closest('button[data-x]'); if (!b) return; ed.focus(); if (b.dataset.x === 'link') { const u = prompt('Link address (https://…)'); if (u && /^(https?:|mailto:)/i.test(u.trim())) document.execCommand('createLink', false, u.trim()); return; } document.execCommand(b.dataset.x, false, null); });
  $('.wm-rt', el).addEventListener('change', (e) => { const s = e.target.closest('[data-x]'); if (!s || !s.value) return; ed.focus(); document.execCommand(s.dataset.x, false, s.value); if (s.tagName === 'SELECT') s.value = ''; });
  // address suggestions
  const ac = $('.wm-ac', el); let acT = null, acIn = null;
  el.addEventListener('input', (e) => {
    const inp = e.target; if (!['to', 'cc', 'bcc'].includes(inp.name)) return; acIn = inp;
    const tok = inp.value.split(/[,;]/).pop().trim(); clearTimeout(acT); if (tok.length < 2) { ac.hidden = true; return; }
    acT = setTimeout(async () => { const r = await GET('/api/wm/contacts?q=' + encodeURIComponent(tok)).catch(() => []); if (!r.length) { ac.hidden = true; return; } ac.innerHTML = r.map((x) => `<a href="#" data-ac="${esc(x.name ? `${x.name} <${x.email}>` : x.email)}"><b>${esc(x.name || x.email)}</b> <span class="mute">${esc(x.name ? x.email : '')}</span></a>`).join(''); ac.style.top = (inp.offsetTop + inp.offsetHeight) + 'px'; ac.hidden = false; }, 200);
  });
  ac.addEventListener('mousedown', (e) => { const a = e.target.closest('[data-ac]'); if (!a || !acIn) return; e.preventDefault(); const parts = acIn.value.split(/[,;]/); parts.pop(); acIn.value = [...parts.map((p) => p.trim()).filter(Boolean), a.dataset.ac].join(', ') + ', '; ac.hidden = true; acIn.focus(); });
  el.addEventListener('focusout', () => setTimeout(() => { if (!el.contains(document.activeElement) || !['to', 'cc', 'bcc'].includes((document.activeElement || {}).name)) ac.hidden = true; }, 150));
  const form = (sendAt) => {
    const fd = new FormData(), v = (n) => ($(`[name="${n}"]`, el) || {}).value || '';
    ['to', 'cc', 'bcc', 'subject'].forEach((n) => fd.append(n, v(n).replace(/[,;\s]+$/, '')));
    fd.append('html', `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px">${ed.innerHTML}</div>`); fd.append('text', ed.innerText);
    if (c.in_reply_to) fd.append('in_reply_to', c.in_reply_to); if (c.references) fd.append('references', c.references);
    if (c.reply) { fd.append('reply_folder', c.reply.folder); fd.append('reply_uid', c.reply.uid); }
    if (c.fwd && c.keep.length) { fd.append('fwd_folder', c.fwd.folder); fd.append('fwd_uid', c.fwd.uid); fd.append('fwd_keep', c.keep.join(',')); }
    if (c.draft_uid) fd.append('draft_uid', c.draft_uid); if (c.ai_reply_id) fd.append('ai_reply_id', c.ai_reply_id); if (sendAt) fd.append('send_at', sendAt);
    c.files.forEach((f) => fd.append('files', f, f.name)); return fd;
  };
  const saveDraft = async (quiet) => {
    if (c.saving) return; c.saving = true;
    try { const r = await POST('/api/wm/draft', form()); if (r.uid) c.draft_uid = r.uid; c.dirty = false; if (c.fwd && c.fwd.folder !== wmSpecial('drafts')) { c.fwd = null; c.keep = []; } $('.wm-saved', el).textContent = 'Draft saved ' + new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }); if (!quiet) toast('Draft saved'); if ((wmFolder(WM.folder) || {}).special === 'drafts') wmLoadList(true); wmLoadFolders().catch(() => {}); }
    catch (e) { if (!quiet) toast(e.message, true); } finally { c.saving = false; }
  };
  c.auto = setInterval(() => { if (c.dirty && document.body.contains(el) && ed.innerText.trim().length > 3) saveDraft(true); }, 30000);
  const doSend = async (sendAt) => {
    const to = $('[name="to"]', el).value.trim(); if (!to) { toast('Add at least one recipient.', true); $('[name="to"]', el).focus(); return; }
    if (!$('[name="subject"]', el).value.trim() && !sure('Send without a subject?')) return;
    if (!sendAt && /\battach(ed|ment)\b/i.test(ed.innerText.split(/On .* wrote:|Forwarded message/)[0]) && !c.files.length && !(c.fwd && c.keep.length) && !sure('You wrote about an attachment but none is attached. Send anyway?')) return;
    const fd = form(sendAt), undo = sendAt ? 0 : +WM.st.settings.undo || 0;
    clearInterval(c.auto); el.hidden = true;
    const fire = async () => {
      try { const r = await POST('/api/wm/send', fd); el.remove(); if (WM.cmp === c) WM.cmp = null; toast(r.scheduled ? 'Scheduled for ' + wmDate(r.scheduled, true) : 'Sent'); wmLoadFolders().catch(() => {}); if ($('.wm')) wmLoadList(true); }
      catch (e) { el.hidden = false; toast(e.message, true); }
    };
    if (!undo) return fire();
    const bar = document.createElement('div'); bar.className = 'wm-undo'; bar.innerHTML = `Sending… <a href="#">Undo</a>`; document.body.appendChild(bar);
    const t = setTimeout(() => { bar.remove(); fire(); }, undo * 1000);
    $('a', bar).onclick = (e) => { e.preventDefault(); clearTimeout(t); bar.remove(); el.hidden = false; toast('Sending undone'); };
  };
  const nextAt = (k) => { const d = new Date(); d.setSeconds(0, 0); if (k === 'mon9') { d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); d.setHours(9, 0); } else { d.setDate(d.getDate() + 1); d.setHours(k === 'tm13' ? 13 : 9, 0); } return d.toISOString(); };
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-c],[data-sch],[data-fi],[data-fk]'); if (!b) { if (!e.target.closest('.wm-sendgrp')) $('.wm-sendgrp .wm-menu', el).hidden = true; return; }
    e.preventDefault();
    if (b.dataset.fi != null) { c.files.splice(+b.dataset.fi, 1); drawAtt(); return; }
    if (b.dataset.fk != null) { c.keep = c.keep.filter((i) => i !== +b.dataset.fk); drawAtt(); c.dirty = true; return; }
    if (b.dataset.sch) {
      $('.wm-sendgrp .wm-menu', el).hidden = true;
      if (b.dataset.sch === 'pick') return ask('Schedule send', [{ name: 'at', label: 'Send on (date and time)', type: 'datetime-local', required: true }], 'Schedule', async (v) => { const t = new Date(v.at); if (!(t > new Date(Date.now() + 60000))) throw new Error('Choose a time in the future.'); await doSend(t.toISOString()); });
      return doSend(nextAt(b.dataset.sch));
    }
    const k = b.dataset.c;
    if (k === 'send') return doSend();
    if (k === 'sendmenu') { const m = $('.wm-sendgrp .wm-menu', el); m.hidden = !m.hidden; return; }
    if (k === 'showcc' || k === 'showbcc') { const r = $(`[data-row="${k.slice(4)}"]`, el); r.hidden = false; $('input', r).focus(); return; }
    if (k === 'min') { el.classList.toggle('mini'); el.classList.remove('big'); return; }
    if (k === 'max') { el.classList.toggle('big'); el.classList.remove('mini'); return; }
    if (k === 'save') return saveDraft();
    if (k === 'close') { if (c.dirty && ed.innerText.trim().length > 3) await saveDraft(true); return wmCloseCmp(); }
    if (k === 'discard') { if (c.dirty && !sure('Discard this message?')) return; if (c.draft_uid && wmSpecial('drafts')) await POST('/api/wm/delete', { folder: wmSpecial('drafts'), uids: [c.draft_uid], draft: true }).catch(() => {}); wmCloseCmp(); toast('Discarded'); if ((wmFolder(WM.folder) || {}).special === 'drafts') wmLoadList(true); return; }
    if (k === 'tpl') { const t = await GET('/api/wm/templates'); if (!t.length) { toast('No templates yet. Create one under Templates in the left panel.'); return; } return ask('Insert a template', [{ name: 'id', label: 'Template', type: 'select', options: t.map((x) => [x.id, x.name]) }], 'Insert', async (v) => { const x = t.find((y) => y.id === +v.id); ed.focus(); document.execCommand('insertHTML', false, x.html); const s = $('[name="subject"]', el); if (x.subject && !s.value) s.value = x.subject; c.dirty = true; }); }
    if (k === 'ai') return ask('Write with AI', [{ name: 'instruction', label: 'What should the e-mail say? (or how to change what you wrote)', type: 'textarea', required: true }], 'Write', async (v) => {
      const cur = ed.innerText.split(/\n-- \n|On .* wrote:|---------- Forwarded/)[0].trim(); const r = await POST('/api/wm/ai-write', { instruction: v.instruction, current: cur });
      const q = $('.wm-q', ed), sig = $('.wm-sig', ed), tail = (sig ? sig.outerHTML : '') + (q ? '<br>' + [...ed.children].slice([...ed.children].indexOf(q)).map((x) => x.outerHTML).join('') : '');
      ed.innerHTML = wmTextToHtml(r.body) + '<br>' + tail; c.dirty = true;
    }, true);
  });
  setTimeout(() => { const t = $('[name="to"]', el); (t.value ? ed : t).focus(); if (t.value) { const s = getSelection(), rg = document.createRange(); rg.setStart(ed, 0); rg.collapse(true); s.removeAllRanges(); s.addRange(rg); } }, 30);
}
function wmCloseCmp() { if (!WM.cmp) return; clearInterval(WM.cmp.auto); WM.cmp.el.remove(); WM.cmp = null; }

/* ---------- settings, blocked senders, templates ---------- */
async function wmSettings() {
  const s = WM.st.settings;
  const d = show('Mail settings', `<form id="wmSF" class="wm-sf">
    <label>Reading pane</label><select name="pane"><option value="right" ${s.pane !== 'off' ? 'selected' : ''}>On the right</option><option value="off" ${s.pane === 'off' ? 'selected' : ''}>Off (open mail full width)</option></select>
    <label>List density</label><select name="density"><option value="normal">Comfortable</option><option value="compact" ${s.density === 'compact' ? 'selected' : ''}>Compact</option></select>
    <label>Mails per page</label><select name="per">${[25, 50, 100].map((n) => `<option ${+s.per === n ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <label>Undo send (seconds to change your mind)</label><select name="undo">${[0, 5, 10, 20, 30].map((n) => `<option value="${n}" ${+s.undo === n ? 'selected' : ''}>${n ? n + ' seconds' : 'Off'}</option>`).join('')}</select>
    <label class="chk"><input type="checkbox" name="images" ${s.images ? 'checked' : ''}> Show pictures from the internet in mails</label>
    <label class="chk"><input type="checkbox" name="preview" ${s.preview ? 'checked' : ''}> Show a preview line in the list</label>
    <label>Signature (added to new mails, replies and forwards)</label>
    <div class="wm-rt mini">${[['bold', 'B'], ['italic', 'I'], ['underline', 'U']].map(([k, l]) => `<button type="button" data-x="${k}">${l}</button>`).join('')}</div><div class="wm-ed sig" contenteditable="true">${s.signature || ''}</div>
    <div class="row end" style="margin-top:1rem"><button class="btn">Save</button></div></form>`, true);
  const f = $('#wmSF', d.el), sig = $('.wm-ed.sig', d.el);
  $('.wm-rt', d.el).addEventListener('mousedown', (e) => { const b = e.target.closest('[data-x]'); if (!b) return; e.preventDefault(); sig.focus(); document.execCommand(b.dataset.x); });
  f.onsubmit = async (e) => {
    e.preventDefault(); const v = { pane: f.pane.value, density: f.density.value, per: +f.per.value, undo: +f.undo.value, images: f.images.checked, preview: f.preview.checked, signature: sig.innerHTML.replace(/^(<br>)+|(<br>)+$/g, '') };
    try { await PUT('/api/wm/settings', v); d.close(); toast('Saved'); go(); } catch (ex) { toast(ex.message, true); }
  };
}
async function wmBlocked() {
  const list = await GET('/api/wm/blocked');
  const d = show('Blocked senders', `<p class="mute">Mail from these addresses goes straight to Spam.</p>${list.length ? `<ul class="list">${list.map((b) => `<li><span>${esc(b.email)}</span><button class="btn sm ghost" data-ub="${b.id}">Unblock</button></li>`).join('')}</ul>` : '<p>No one is blocked.</p>'}<div class="row" style="margin-top:.8rem"><button class="btn sm" id="wmBAdd">Block an address</button></div>`);
  d.el.addEventListener('click', async (e) => { const b = e.target.closest('[data-ub]'); if (b) { await DEL('/api/wm/blocked/' + b.dataset.ub); d.close(); wmBlocked(); } });
  $('#wmBAdd', d.el).onclick = () => { d.close(); ask('Block an address', [{ name: 'email', label: 'E-mail address', type: 'email', required: true }], 'Block', async (v) => { await POST('/api/wm/block', v); toast('Blocked'); wmLoadList(true); }); };
}
async function wmTemplates() {
  const list = await GET('/api/wm/templates');
  const d = show('Templates', `<p class="mute">Ready-made mails you can insert while writing. Everyone in the firm can use them.</p>${list.length ? `<ul class="list">${list.map((t) => `<li><span><b>${esc(t.name)}</b><div class="mute">${esc(t.subject || '')}</div></span><span><button class="btn sm ghost" data-tu="${t.id}">Use</button> <button class="btn sm ghost" data-te="${t.id}">Edit</button> <button class="btn sm ghost" data-td="${t.id}">Delete</button></span></li>`).join('')}</ul>` : '<p>No templates yet.</p>'}<div class="row" style="margin-top:.8rem"><button class="btn sm" id="wmTAdd">New template</button></div>`, true);
  const edit = (t) => { d.close(); ask(t ? 'Edit template' : 'New template', [{ name: 'name', label: 'Template name', required: true, value: t ? t.name : '' }, { name: 'subject', label: 'Subject (optional)', value: t ? t.subject : '' }, { name: 'body', label: 'Text', type: 'textarea', required: true, value: t ? new DOMParser().parseFromString(t.html, 'text/html').body.innerText : '' }], 'Save', async (v) => { await POST('/api/wm/templates', { id: t ? t.id : undefined, name: v.name, subject: v.subject, html: wmTextToHtml(v.body) }); toast('Saved'); }, true); };
  d.el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-tu],[data-te],[data-td]'); if (!b) return; const t = list.find((x) => x.id === +(b.dataset.tu || b.dataset.te || b.dataset.td));
    if (b.dataset.tu) { d.close(); wmCompose({ subject: t.subject || '', html: t.html + '<br>' + wmSig() }); }
    else if (b.dataset.te) edit(t);
    else if (sure('Delete the template “' + t.name + '”?')) { await DEL('/api/wm/templates/' + t.id); d.close(); wmTemplates(); }
  });
  $('#wmTAdd', d.el).onclick = () => edit(null);
}

/* ---------- wiring ---------- */
function wmWire() {
  const root = $('.wm');
  $('#wmNew').onclick = () => wmCompose();
  $('#wmNewT').onclick = async () => { const t = await GET('/api/wm/templates'); if (!t.length) return wmTemplates(); ask('New email from a template', [{ name: 'id', label: 'Template', type: 'select', options: t.map((x) => [x.id, x.name]) }], 'Open', async (v) => { const x = t.find((y) => y.id === +v.id); wmCompose({ subject: x.subject || '', html: x.html + '<br>' + wmSig() }); }); };
  $('#wmS').onsubmit = (e) => { e.preventDefault(); WM.q = e.target.q.value.trim(); WM.f = e.target.f.value; WM.page = 1; WM.sel.clear(); if (wmIsVirtual()) { WM.folder = 'INBOX'; wmSide(); } wmLoadList(); };
  $('#wmRef').onclick = () => { WM.mc.clear(); wmLoadFolders(true).catch((e) => toast(e.message, true)); wmLoadList(true, true); };
  $('#wmPane').onclick = async () => { const off = !root.classList.contains('nopane'); root.classList.toggle('nopane', off); WM.st.settings.pane = off ? 'off' : 'right'; PUT('/api/wm/settings', { pane: WM.st.settings.pane }).catch(() => {}); };
  $('#wmSet').onclick = wmSettings;
  $('#wmBurger').onclick = () => root.classList.toggle('sideopen');
  $('#wmKeys').onclick = () => show('Keyboard shortcuts', `<table class="wm-keys">${[['c', 'New email'], ['r', 'Reply'], ['a', 'Reply all'], ['f', 'Forward'], ['e', 'Archive'], ['#  or  Delete', 'Delete'], ['s', 'Star / unstar'], ['u', 'Mark unread'], ['j  /  ↓', 'Next mail'], ['k  /  ↑', 'Previous mail'], ['/', 'Search'], ['Esc', 'Back to the list']].map(([k, l]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(l)}</td></tr>`).join('')}</table>`);
  // left panel
  on(root, 'click', '.wm-side a', async (e, a) => {
    const fx = e.target.closest('[data-fx]'), lx = e.target.closest('[data-lx]');
    if (a.id === 'wmAddF') { e.preventDefault(); return ask('Create folder', [{ name: 'name', label: 'Folder name', required: true }, { name: 'parent', label: 'Inside', type: 'select', options: [['', '(top level)'], ...WM.folders.filter((f) => !f.special || f.special === 'inbox').map((f) => [f.path, f.name])] }], 'Create', async (v) => { await POST('/api/wm/folder', v); await wmLoadFolders(); toast('Folder created'); }); }
    if (a.id === 'wmAddL') { e.preventDefault(); return wmNewLabel(); }
    if (a.id === 'wmBlk') { e.preventDefault(); return wmBlocked(); }
    if (a.id === 'wmTpls') { e.preventDefault(); return wmTemplates(); }
    if (fx) { e.preventDefault(); const p = fx.dataset.fx, f = wmFolder(p); return ask('Folder: ' + f.name, [{ name: 'name', label: 'Rename to', value: f.name }, { name: 'del', label: 'Delete this folder (its mails go to Trash)', type: 'checkbox' }], 'Save', async (v) => { if (v.del) { if (!sure('Delete the folder “' + f.name + '”? Its mails move to Trash.')) throw new Error('Cancelled'); await POST('/api/wm/folder/delete', { path: p }); if (WM.folder === p) WM.folder = 'INBOX'; } else if (v.name && v.name !== f.name) await POST('/api/wm/folder/rename', { path: p, name: v.name }); await wmLoadFolders(); wmLoadList(true); }); }
    if (lx) { e.preventDefault(); return wmNewLabel(null, WM.labels.find((l) => l.id === +lx.dataset.lx)); }
    if (a.dataset.f) { e.preventDefault(); wmGoFolder(a.dataset.f); }
  });
  // drag mails onto a folder
  on(root, 'dragstart', '.wm-it[data-uid]', (e, it) => { const u = +it.dataset.uid, uids = WM.sel.has(u) ? [...WM.sel] : [u]; e.dataTransfer.setData('text/x-wm', JSON.stringify({ uids, folder: it.dataset.fold })); });
  on(root, 'dragover', '.wm-side .wm-f[data-f]', (e, a) => { if (!/^__/.test(a.dataset.f)) { e.preventDefault(); a.classList.add('drop'); } });
  on(root, 'dragleave', '.wm-side .wm-f[data-f]', (e, a) => a.classList.remove('drop'));
  on(root, 'drop', '.wm-side .wm-f[data-f]', async (e, a) => { e.preventDefault(); a.classList.remove('drop'); try { const d = JSON.parse(e.dataTransfer.getData('text/x-wm')); if (d.folder === a.dataset.f) return; await POST('/api/wm/move', { folder: d.folder, uids: d.uids, to: a.dataset.f }); WM.sel.clear(); if (WM.cur && d.uids.includes(WM.cur.uid)) { WM.cur = null; wmEmpty(); } toast('Moved to ' + wmFName(a.dataset.f)); wmLoadList(true); wmLoadFolders(); } catch (x) { toast(x.message, true); } });
  // list
  on(root, 'click', '#wmList', async (e) => {
    const t = e.target;
    try {
      if (t.id === 'wmAll') { if (t.checked) WM.items.forEach((m) => WM.sel.add(m.uid)); else WM.sel.clear(); return wmRenderList(); }
      if (t.closest('#wmClrF')) { e.preventDefault(); WM.f = ''; $('#wmS').f.value = ''; return wmLoadList(); }
      if (t.closest('#wmClrQ')) { e.preventDefault(); WM.q = ''; $('#wmS').q.value = ''; return wmLoadList(); }
      if (t.closest('#wmPrev')) { WM.page--; return wmLoadList(); }
      if (t.closest('#wmNext')) { WM.page++; return wmLoadList(); }
      if (t.closest('#wmEmpty')) { if (!sure(`Delete everything in ${wmFName(WM.folder)} for ever? This cannot be undone.`)) return; await POST('/api/wm/empty', { folder: WM.folder }); WM.cur = null; wmEmpty(); toast('Emptied'); wmLoadList(); wmLoadFolders(); return; }
      const sn = t.closest('[data-snow]'), sc = t.closest('[data-scan]');
      if (sn) { await POST(`/api/wm/scheduled/${sn.dataset.snow}/now`); toast('Sent'); wmLoadList(); wmLoadFolders(); return; }
      if (sc) { await POST(`/api/wm/scheduled/${sc.dataset.scan}/cancel`); toast('Cancelled — it is in Drafts'); wmLoadList(); wmLoadFolders(); return; }
      const bb = t.closest('[data-b]');
      if (bb) { const b = bb.dataset.b; if (b === 'clear') { WM.sel.clear(); return wmRenderList(); } const uids = [...WM.sel]; if (b === 'star') { const all = WM.items.filter((m) => WM.sel.has(m.uid)).every((m) => m.flagged); return wmAct(all ? 'unstar' : 'star', uids); } return wmAct(b, uids); }
      const it = t.closest('.wm-it[data-uid]'); if (!it) return; const uid = +it.dataset.uid;
      if (t.closest('.wm-star')) { const m = WM.items.find((x) => x.uid === uid && (x.folder || WM.folder) === it.dataset.fold); return wmAct(m.flagged ? 'unstar' : 'star', [uid], it.dataset.fold); }
      if (t.classList.contains('wm-ck')) { if (t.checked) WM.sel.add(uid); else WM.sel.delete(uid); return wmRenderList(); }
      if (e.shiftKey || e.metaKey || e.ctrlKey) { WM.sel.has(uid) ? WM.sel.delete(uid) : WM.sel.add(uid); return wmRenderList(); }
      wmOpen(it.dataset.fold, uid);
    } catch (ex) { toast(ex.message, true); }
  });
  on(root, 'change', '#wmFil', (e, s) => { WM.f = s.value; $('#wmS').f.value = s.value; WM.page = 1; wmLoadList(); });
  new MutationObserver(() => $$('.wm-it[data-uid]').forEach((x) => { if (!x.draggable) x.draggable = true; })).observe($('#wmList'), { childList: true, subtree: false });
  // reading pane
  on(root, 'click', '#wmRead', async (e) => {
    const t = e.target, m = WM.cur;
    if (t.closest('#wmBack')) { WM.cur = null; wmEmpty(); wmUrl(); $$('.wm-it.on').forEach((x) => x.classList.remove('on')); return; }
    if (t.closest('#wmDet')) { e.preventDefault(); const d = $('.wm-det'); d.hidden = !d.hidden; return; }
    if (t.closest('#wmImg')) { e.preventDefault(); m.showImg = true; return wmOpen(m.folder, m.uid); }
    const ul = t.closest('[data-unlab]'); if (ul) { e.preventDefault(); await POST('/api/wm/label', { folder: m.folder, uids: [m.uid], label_id: +ul.dataset.unlab, on: false }); WM.mc.clear(); wmOpen(m.folder, m.uid); wmLoadList(true); return; }
    const b = t.closest('[data-a]'); if (!b || !m || !m.subject) { if (!t.closest('.wm-more')) $$('.wm-menu').forEach((x) => { if (!x.closest('.wm-cmp')) x.hidden = true; }); return; }
    e.preventDefault(); const a = b.dataset.a; const menu = $('.wm-more .wm-menu'); if (a !== 'more' && menu) menu.hidden = true;
    try {
      if (a === 'more') { menu.hidden = !menu.hidden; return; }
      if (['reply', 'replyall', 'forward'].includes(a)) return wmReply(a, m);
      if (a === 'usedraft') return wmReply('reply', m, m.ai.draft.body);
      if (a === 'aireply') return ask('Reply with AI', [{ name: 'instruction', label: 'Any instruction for the reply? (optional)', type: 'textarea' }], 'Draft reply', async (v) => { const r = await POST('/api/wm/ai-reply', { folder: m.folder, uid: m.uid, instruction: v.instruction }); wmReply('reply', m, r.body); }, true);
      if (a === 'print') { document.body.classList.add('wm-printing'); setTimeout(() => { window.print(); document.body.classList.remove('wm-printing'); }, 50); return; }
      if (a === 'saveclient') {
        const cl = await GET('/api/clients'), who = String((m.from[0] || {}).address || '').toLowerCase(), g = cl.find((c) => c.email && c.email.toLowerCase() === who), nAtt = (m.attachments || []).filter((x) => !x.inline).length;
        return ask('Save to client folder', [{ name: 'client_id', label: 'Client (goes into the “Uploaded” folder)', type: 'select', required: true, value: g ? String(g.id) : '', options: [['', '— choose client —'], ...cl.map((c) => [String(c.id), c.name])] },
          { name: 'attachments', label: 'What to save', type: 'select', value: '1', options: [['1', 'The email and all its attachments' + (nAtt ? ' (' + nAtt + ')' : '')], ['0', 'The email only']] }], 'Save', async (v) => {
          const send = (again) => POST('/api/wm/save-to-client', { folder: m.folder, uid: m.uid, client_id: v.client_id, attachments: v.attachments, again });
          let r; try { r = await send(false); } catch (ex) { if (!/already saved/.test(ex.message) || !sure(ex.message + ' Save it again?')) throw ex; r = await send(true); }
          toast('Saved ' + r.saved.length + ' file(s) to ' + r.client + (r.skipped.length ? ' — skipped: ' + r.skipped.join(', ') : '')); WM.mc.clear(); wmOpen(m.folder, m.uid);
        });
      }
      if (a === 'block') { if (m.blocked) return toast('This sender is already blocked.'); const who = (m.from[0] || {}).address; if (!who || !sure(`Block ${who}? Their mails will go to Spam.`)) return; await POST('/api/wm/block', { email: who }); toast('Blocked ' + who); WM.cur = null; wmEmpty(); wmLoadList(true); wmLoadFolders(); return; }
      if (a === 'unblock') { const bl = await GET('/api/wm/blocked'), x = bl.find((y) => y.email === String((m.from[0] || {}).address).toLowerCase()); if (x) await DEL('/api/wm/blocked/' + x.id); toast('Unblocked'); WM.mc.clear(); return wmOpen(m.folder, m.uid); }
      if (a === 'star') return wmAct(m.flagged ? 'unstar' : 'star', [m.uid], m.folder);
      return wmAct(a, [m.uid], m.folder);
    } catch (ex) { toast(ex.message, true); }
  });
  // keyboard
  const keys = (e) => {
    if (!$('.wm')) { document.removeEventListener('keydown', keys); return; }
    if (wmTyping(e) || e.metaKey || e.ctrlKey || e.altKey || $('.overlay')) return;
    const m = WM.cur && WM.cur.subject ? WM.cur : null, k = e.key;
    const run = (fn) => { e.preventDefault(); Promise.resolve(fn()).catch((x) => toast(x.message, true)); };
    if (k === 'c') run(() => wmCompose());
    else if (k === '/') run(() => $('#wmS').q.focus());
    else if (k === 'j' || k === 'ArrowDown') run(() => wmNav(1));
    else if (k === 'k' || k === 'ArrowUp') run(() => wmNav(-1));
    else if (k === 'Escape' && WM.cur) run(() => { WM.cur = null; wmEmpty(); wmUrl(); });
    else if (m && k === 'r') run(() => wmReply('reply', m));
    else if (m && k === 'a') run(() => wmReply('replyall', m));
    else if (m && k === 'f') run(() => wmReply('forward', m));
    else if (m && k === 'e') run(() => wmAct('archive', [m.uid], m.folder));
    else if (m && (k === '#' || k === 'Delete')) run(() => wmAct('delete', [m.uid], m.folder));
    else if (m && k === 's') run(() => wmAct(m.flagged ? 'unstar' : 'star', [m.uid], m.folder));
    else if (m && k === 'u') run(() => wmAct('unread', [m.uid], m.folder));
  };
  document.removeEventListener('keydown', WM.keys || (() => {})); WM.keys = keys; document.addEventListener('keydown', keys);
}
