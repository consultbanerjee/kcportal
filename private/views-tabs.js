'use strict';
/* ===== 7-tab office shell (14.12.2026) =====
   Off by default. Active only when the Super Admin sets "Office menu" to "7 tabs" (MODS.shell === 'tabs7'); with the default
   ('sections') app.js draws the old menu exactly as before, so switching back is the rollback. Super Admin and client menus never use it.
   The top part is pure data and functions (no DOM): test/homesearch.js loads it in node to prove that every office screen has one owner tab.
   The tab ids are the existing SECTIONS ids (stable); no route is renamed; hidden items keep their hash and still open by link. */
const TABS7 = (function () {
  const PRO = ['admin', 'advocate', 'staff'], CRM = ['admin', 'advocate', 'staff', 'telecaller'];
  // visibility keys; ctx = { role, mod(k), FEAT } (mirrors allNavItems() and the server guards; a hidden tab never widens access)
  const NEED = {
    office: () => true,
    pro: (c) => PRO.includes(c.role),
    admin: (c) => c.role === 'admin',
    superadmin: (c) => c.role === 'superadmin',
    research: (c) => PRO.includes(c.role) && c.mod('research'),
    judgsearch: (c) => PRO.includes(c.role) && c.mod('research') && !!c.judg,   // step 2: Super Admin switch judg_search (default off)
    landmarks: (c) => PRO.includes(c.role) && c.mod('landmarks'),
    judgments: (c) => c.mod('judgments') && !['telecaller', 'accounts'].includes(c.role),
    legalai: (c) => PRO.includes(c.role) && c.mod('legalai'),
    repository: (c) => c.mod('repository'),
    library: (c) => !['telecaller', 'accounts'].includes(c.role) && c.mod('library'),
    libbase: (c) => !['telecaller', 'accounts'].includes(c.role),
    articles: (c) => !['telecaller', 'accounts'].includes(c.role),
    lawmapadmin: (c) => ['admin', 'advocate'].includes(c.role),
    courtdata: (c) => PRO.includes(c.role) && !!c.FEAT.courtdata && c.mod('ecourts'),
    calendar: (c) => c.mod('calendar'),
    tasks: (c) => c.mod('tasks'),
    moves: (c) => c.role !== 'accounts' && c.mod('moves'),
    limitation: (c) => PRO.includes(c.role) && c.mod('limitation'),
    forums: (c) => PRO.includes(c.role) && c.mod('efiling'),
    land: (c) => PRO.includes(c.role) && c.mod('land'),
    files: (c) => (PRO.includes(c.role) || c.role === 'accounts') && c.mod('files'),
    draft: (c) => !!c.FEAT.drafting && PRO.includes(c.role) && c.mod('draft'),
    letters: (c) => !!c.FEAT.drafting && PRO.includes(c.role) && c.mod('draft') && c.mod('letters'),
    register: (c) => PRO.includes(c.role) && c.mod('register'),
    clients: (c) => c.mod('clients'),
    voice: (c) => PRO.includes(c.role) && c.mod('voice'),
    consents: (c) => PRO.includes(c.role) && c.mod('consents'),
    compliance: (c) => PRO.includes(c.role) && c.mod('compliance'),   // 79s: Super Admin switch per firm (module key compliance)
    conflicts: (c) => PRO.includes(c.role) || c.role === 'telecaller',
    mail: (c) => !!(c.FEAT.email || c.FEAT.webmail) && PRO.includes(c.role) && c.mod('mail'),
    mailai: (c) => !!c.FEAT.email && PRO.includes(c.role) && c.mod('mail'),
    chats: (c) => !!c.FEAT.chat && c.mod('chats') && CRM.includes(c.role),
    sampark: (c) => CRM.includes(c.role) && c.mod('sampark'),   // 79u: Sampark chat (own one-to-one chat, opened inside the page)
    tickets: (c) => c.mod('crm') && CRM.includes(c.role),
    messages: (c) => c.role !== 'accounts' && c.mod('messages'),
    leads: (c) => c.mod('crm') && CRM.includes(c.role),
    appointments: (c) => c.mod('crm') && c.role !== 'accounts',
    accounts: (c) => c.mod('accounts') && ['admin', 'advocate', 'accounts'].includes(c.role),
    time: (c) => PRO.includes(c.role) && c.mod('time'),
  };
  /* The 7 tabs. sub: g = group heading (79m: Case Diary keeps 5 daily screens and puts the rest under "Court tools"; Communication = People, Messages, Intake), h = link, l = label, own = paths it owns (path or path/...), need = NEED key, more = under "More", soon = a coming-soon page
     (never makes a tab visible), also = pills [h, label, need?], fromAlso = the sub's link is its first visible pill. */
  const TABS = [
    { id: 'nirnay', en: 'Judgment', short: 'Judgment', icon: 'M5 20h14M7 16l5-12 5 12M4 9l8-4 8 4', subs: [
      { h: '#/jsearch', l: 'Ask', own: ['/jsearch'], need: 'judgsearch' },
      { h: '#/research?mode=caselaw', l: 'Search', own: ['/research'], need: 'research' },
      { h: '#/landmarks', l: 'Landmarks', own: ['/landmarks', '/judgment', '/foreign', '/overruled'], need: 'landmarks', also: [['#/landmarks', 'Landmarks'], ['#/foreign', 'Foreign & pre-1950'], ['#/overruled', 'Overruled check', 'research']] },
      { h: '#/judgments', l: 'Firm library', own: ['/judgments'], need: 'judgments' },
      { h: '#/ai', l: 'Vakpati AI', own: ['/ai'], need: 'legalai' },
      { h: '#/repository/all', l: 'Court links', own: ['/repository'], need: 'repository' },
      { h: '#/articles', l: 'Articles', own: ['/articles', '/article'], need: 'articles' }] },
    { id: 'vidhi', en: 'Bare Act', short: 'Bare Act', icon: 'M6 4h9l3 3v13H6zM9 9h6M9 13h6M9 17h4', subs: [
      { h: '#/bareact', l: 'Bare Acts', own: ['/bareact'], need: 'library' },
      { h: '#/acts', l: 'Central Acts', own: ['/acts', '/actfind'], need: 'library', also: [['#/acts', 'Central Acts'], ['#/actfind', 'Find the Act']] },
      { h: '#/subjects', l: 'Subjects', own: ['/subjects'], need: 'library' },
      { h: '#/lawsets', l: 'Law Sets', own: ['/lawsets'], need: 'library' },
      { h: '#/bills', l: 'Bills', own: ['/bills'], need: 'libbase' },
      { h: '#/books', l: 'Books', own: ['/books', '/statutes'], need: 'libbase', also: [['#/books', 'Books'], ['#/statutes', 'Statutes by subject']] },
      { h: '#/lawmap-admin', l: 'Subject map queue', own: ['/lawmap-admin'], need: 'superadmin', more: 1 },
      { h: '#/fetchdesk', l: 'Fetch Desk', own: ['/fetchdesk', '/actupload'], need: 'superadmin', more: 1 }] },
    { id: 'dainandini', en: 'Case Diary', short: 'Diary', icon: 'M5 4h14v16H5zM5 9h14M9 4v5M15 4v5', subs: [
      { h: '#/workspace', l: 'Diary', own: ['/workspace'], need: 'office' },
      { h: '#/matters', l: 'Cases', own: ['/matters', '/matter', '/cases-by-client', '/new-entry', '/registered', '/deleted-cases', '/args'], need: 'pro' },
      { h: '#/hearings', l: 'Hearings', own: ['/hearings'], need: 'office' },
      { h: '#/calendar', l: 'Calendar', own: ['/calendar'], need: 'calendar' },
      { h: '#/tasks', l: 'Tasks', own: ['/tasks'], need: 'tasks' },
      { h: '#/causelist', l: 'Cause list', own: ['/causelist'], need: 'courtdata', more: 1, g: 'Court tools' },
      { h: '#/ecourts', l: 'Court search', own: ['/ecourts', '/ecourt'], need: 'courtdata', more: 1, g: 'Court tools' },
      { h: '#/courtdesk', l: 'Court desk', own: ['/courtdesk'], need: 'office', more: 1, g: 'Court tools' },
      { h: '#/moves', l: 'File movement', own: ['/moves'], need: 'moves', more: 1, g: 'Court tools' },
      { h: '#/pipeline', l: 'Pipeline', own: ['/pipeline'], need: 'pro', more: 1, g: 'Court tools' },
      { h: '#/limitation', l: 'Limitation', own: ['/limitation'], need: 'limitation', more: 1, g: 'Court tools' },
      { h: '#/forums', l: 'Filing forums', own: ['/forums'], need: 'forums', more: 1, g: 'Court tools' },
      { h: '#/land', l: 'Land Records', own: ['/land'], need: 'land', more: 1, g: 'Court tools' },
      { h: '#/work-kinds', l: 'Kinds of work', own: ['/work-kinds'], need: 'pro', more: 1, g: 'Court tools' }] },
    { id: 'kosh', en: 'Documents', short: 'Docs', icon: 'M3 7h7l2 2h9v10H3z', subs: [
      { h: '#/files', l: 'Folders', own: ['/files'], need: 'files' },
      { h: '#/draft', l: 'Drafting', own: ['/draft'], need: 'draft' },
      { h: '#/letters', l: 'Letters', own: ['/letters', '/letter'], need: 'letters' },
      { h: '#/register', l: 'In-Out Register', own: ['/register', '/dak'], need: 'register' },
      { h: '#/voicenotes', l: 'Voice', own: ['/voicenotes'], need: 'voice', also: [['#/voicenotes', 'Voice notes']] },
      { h: '#/fetch', l: 'Fetch papers', own: ['/fetch'], need: 'pro', more: 1 }] },   // 79k: the Translation (soon) stub is hidden until it is built
    { id: 'sampark', en: 'Communication', short: 'Connect', icon: 'M4 5h16v10H9l-5 4z', subs: [
      { h: '#/clients', l: 'Clients', own: ['/clients', '/client', '/consents', '/conflicts'], need: 'clients', also: [['#/clients', 'Clients'], ['#/consents', 'Consents', 'consents'], ['#/conflicts', 'Conflict check', 'conflicts']], g: 'People' },
      { h: '#/mail', l: 'Mail', own: ['/mail', '/mailai', '/mailreply', '/mailsent'], need: 'mail', also: [['#/mail', 'Mailbox'], ['#/mailsent', 'Sent record'], ['#/mailai', 'AI replies', 'mailai']], g: 'Messages' },
      { h: '#/whatsapp', l: 'WhatsApp', own: ['/whatsapp', '/scheduled'], need: 'pro', also: [['#/whatsapp', 'WhatsApp'], ['#/scheduled', 'Scheduled messages']], g: 'Messages' },
      { h: '#/chats', l: 'Website chat', own: ['/chats', '/chat', '/tickets', '/ticket', '/chatfaq'], need: 'office', fromAlso: 1, also: [['#/chats', 'Chats', 'chats'], ['#/tickets', 'Tickets', 'tickets'], ['#/chatfaq', 'Chatbot answers', 'pro']], g: 'Messages' },
      { h: '#/sampark', l: 'Sampark chat', own: ['/sampark'], need: 'sampark', g: 'Messages' },   // 79u
      { h: '#/messages', l: 'Grievance', own: ['/messages'], need: 'messages', g: 'Messages' },
      { h: '#/addressbook', l: 'Contacts', own: ['/addressbook'], need: 'pro', g: 'People' },
      { h: '#/leads', l: 'Leads', own: ['/leads', '/lead', '/followups'], need: 'leads', more: 1, also: [['#/leads', 'Leads'], ['#/followups', 'Follow-ups']], g: 'Intake' },
      { h: '#/appointments', l: 'Consultations', own: ['/appointments', '/meeting'], need: 'appointments', more: 1, g: 'Intake' }] },
    // 79t: Compliance has its own tab straight after Communication; the Super Admin switches it per firm (module key compliance); Indian name in SECTIONS (parartha)
    { id: 'parartha', en: 'Compliance', short: 'Comply', icon: 'M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6zM9 12l2 2 4-4', subs: [
      { h: '#/compliance', l: 'Compliance', own: ['/compliance'], need: 'compliance', also: [['#/compliance', 'Areas'], ['#/compliance/register', 'Client register']] }] },
    { id: 'lekha', en: 'Accounts', short: 'Accounts', icon: 'M4 6h16v12H4zM4 10h16M8 15h3', subs: [
      { h: '#/accounts', l: 'Accounts', own: ['/accounts', '/billing', '/invoice', '/receipt', '/auditpack', '/pay-us'], need: 'accounts' },
      { h: '#/time', l: 'Time', own: ['/time'], need: 'time' }] },   // 79k: the Collect fees (soon) stub is hidden until it is built
    { id: 'sanchalan', en: 'Settings', short: 'Settings', icon: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1', subs: [
      { h: '#/settings', l: 'Firm settings', own: ['/settings'], need: 'admin' },
      { h: '#/team', l: 'Team', own: ['/team'], need: 'admin' },
      { h: '#/template', l: 'Letter-pad design', own: ['/template'], need: 'admin' },
      { h: '#/alerts', l: 'Self-test alerts', own: ['/alerts'], need: 'admin' },
      { h: '#/activity', l: 'Activity log', own: ['/activity'], need: 'admin', more: 1 },
      { h: '#/plan', l: 'Plan and usage', own: ['/plan'], need: 'admin', more: 1 },
      { h: '#/mypref', l: 'My alerts & calendar', own: ['/mypref'], need: 'office' },
      { h: '#/account', l: 'My account', own: ['/account'], need: 'office' }] },
  ];
  // screens that belong to Home (opened from the logo), not to a tab
  const HOME_PATHS = ['/', '/find', '/search', '/launch', '/logout'];
  const pathOf = (h) => String(h || '').replace(/^#/, '').split('?')[0] || '/';
  const owns = (own, p) => own.some((o) => p === o || p.startsWith(o + '/'));
  // which tab and sub-tab own a path (null = Home or not an office screen)
  function ownerTab(path) {
    const p = pathOf(path);
    for (const t of TABS) for (let i = 0; i < t.subs.length; i++) if (owns(t.subs[i].own, p)) return { tabId: t.id, subIndex: i, sub: t.subs[i] };
    return null;
  }
  // the tabs this person may see, each with its first screen; a tab with no visible (non-soon) sub-tab is not drawn
  function build(ctx) {
    const ok = (k) => !k || (NEED[k] ? !!NEED[k](ctx) : false);
    const out = [];
    for (const t of TABS) {
      const subs = [];
      for (const s of t.subs) {
        const also = (s.also || []).filter((a) => ok(a[2]));
        if (!ok(s.need)) continue;
        if (s.fromAlso && !also.length) continue;
        subs.push({ h: s.fromAlso ? also[0][0] : s.h, l: s.l, own: s.own, more: !!s.more, soon: !!s.soon, g: s.g || '', also: also.length > 1 ? also.map((a) => [a[0], a[1]]) : [] });
      }
      const real = subs.filter((s) => !s.soon);
      if (!real.length) continue;
      const first = (real.find((s) => !s.more) || real[0]).h;
      out.push({ id: t.id, en: t.en, short: t.short, icon: t.icon, first, subs });
    }
    return out;
  }
  // 5-slot phone bar (below 400px): Home, then Case Diary, Judgment, Documents when visible (else the next tabs), then More
  function bottom5(tabs) {
    const pref = ['dainandini', 'nirnay', 'kosh', 'sampark', 'parartha', 'lekha', 'vidhi', 'sanchalan'];
    const sorted = pref.map((id) => tabs.find((t) => t.id === id)).filter(Boolean);
    return { main: sorted.slice(0, 3), rest: tabs.filter((t) => !sorted.slice(0, 3).includes(t)) };
  }
  // rows of the phone "All screens" sheet: [link, label, sub] with ['-', heading] rows. Grouped tabs list each group in order of first appearance; others keep "More".
  function sheetItems(subs) {
    if (!subs.some((s) => s.g)) { const prim = subs.filter((s) => !s.more), more = subs.filter((s) => s.more); return [...prim.map((s) => [s.h, s.l, s]), ...(more.length ? [['-', 'More']] : []), ...more.map((s) => [s.h, s.l, s])]; }
    const gs = []; subs.forEach((s) => { const k = s.g || (s.more ? 'More' : ''); let x = gs.find((y) => y[0] === k); if (!x) gs.push(x = [k, []]); x[1].push(s); });
    const out = []; gs.forEach(([k, xs]) => { if (k) out.push(['-', k]); xs.forEach((s) => out.push([s.h, s.l, s])); });
    return out;
  }
  return { TABS, NEED, HOME_PATHS, build, ownerTab, pathOf, bottom5, sheetItems };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = TABS7;

/* ---------- browser part (drawing the shell) ---------- */
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.TABS7 = TABS7;
  (function () {
    const ico = (d, n) => `<svg class="t7i" width="${n || 20}" height="${n || 20}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
    const I_SEARCH = 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4', I_HOME = 'M4 11l8-7 8 7M6 9v11h12V9', I_MORE = 'M5 12h.01M12 12h.01M19 12h.01';
    const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { /* private mode */ } return null; };
    const ctx = () => ({ role: ME.role, FEAT: FEAT || {}, judg: !!MODS.judg_search, mod: (k) => !(MODS.off || []).includes(k) && !(MODS.advOff || []).includes(k) });
    // Indian name from SECTIONS (EN | भा switch); one plain line for the bottom bar (N2)
    const secRow = (id) => (typeof SECTIONS !== 'undefined' ? SECTIONS.find((x) => x[0] === id) : null);
    const bh = () => (typeof uiLang === 'function' && uiLang() === 'bh');
    const tabName = (t) => { const s = secRow(t.id); return bh() && s ? `<b>${s[2]}</b><small class="t7en">${esc(t.en)}</small>` : esc(t.en); };
    const shortName = (t) => { const s = secRow(t.id); return bh() && s ? s[2] : t.short; };
    const curPath = () => TABS7.pathOf(location.hash);
    const curTab = (tabs) => { const o = TABS7.ownerTab(curPath()); return o ? tabs.find((t) => t.id === o.tabId) || null : null; };

    TABS7.on = () => !!(typeof ME !== 'undefined' && ME && ME.role !== 'superadmin' && ME.role !== 'client' && MODS && MODS.shell === 'tabs7');
    TABS7.compute = () => TABS7.build(ctx());

    // the whole shell (called by app.js layout() when the switch is on)
    TABS7.draw = function () {
      const tabs = window.__TABS7 || TABS7.compute(), ct = curTab(tabs), onHome = TABS7.HOME_PATHS.includes(curPath());
      const side = tabs.map((t) => `<a href="${t.first}" class="t7row${ct === t ? ' on' : ''}" data-tab="${t.id}">${ico(t.icon)}<span>${tabName(t)}</span></a>`).join('');
      const b7 = tabs.map((t) => `<a href="${t.first}" class="${ct === t ? 'on' : ''}" data-tab="${t.id}">${ico(t.icon, 22)}<span>${esc(shortName(t))}</span></a>`).join('');
      const b5p = TABS7.bottom5(tabs);
      const b5 = `<a href="#/" class="${onHome ? 'on' : ''}">${ico(I_HOME, 22)}<span>Home</span></a>` + b5p.main.map((t) => `<a href="${t.first}" class="${ct === t ? 'on' : ''}" data-tab="${t.id}">${ico(t.icon, 22)}<span>${esc(shortName(t))}</span></a>`).join('')
        + (b5p.rest.length ? `<a href="#" id="b5more" class="${ct && b5p.rest.includes(ct) ? 'on' : ''}" aria-haspopup="dialog">${ico(I_MORE, 22)}<span>More</span></a>` : '');
      const first = esc(ME.name.split(' ')[0]);
      $('#app').innerHTML = `<div class="shell t7"><nav class="side" aria-label="Main menu"><div class="brand"><a href="#/" class="t7brand" title="Home: search"><img src="/vakpati-mark-spin.svg" alt="" width="36" height="36">Vakpati</a>${langSwitch()}</div>
        <div class="t7list">${side}</div>
        <div class="who">${esc(ME.name)}<br><a href="#/account" style="padding:0;display:inline">Account</a> · <a href="#/logout" style="padding:0;display:inline">Sign out</a></div></nav>
        <div style="flex:1;min-width:0"><div class="top"><a href="#/" class="tlogo" aria-label="Home: search"><img src="/vakpati-mark-light.svg" alt="" width="28" height="28"></a><b class="tfirm">${esc(FIRM)}</b><i class="tgrow"></i>
          <button class="btn sm ghost" id="qf" type="button" title="Search everything (Ctrl+K)" aria-label="Search">${ico(I_SEARCH, 18)}</button><span class="tacct"><a href="#/account">${first}</a> · <a href="#/logout">Sign out</a></span><button class="btn sm ghost" id="tmore" type="button" aria-haspopup="menu" aria-expanded="false" aria-label="More options">${ico(I_MORE, 18)}</button></div>
          ${onHome ? '' : '<nav id="subnav" class="noprint" aria-label="Screens in this tab"></nav><div id="subtoday" class="noprint"></div>'}
          <main class="main" id="view"></main>${MODS.powered ? `<div class="mute noprint" style="text-align:center;padding:.6rem;font-size:10px">${esc(MODS.powered)}</div>` : ''}</div>
        <nav class="bottom t7 b7" aria-label="Tabs">${b7}</nav><nav class="bottom t7 b5" aria-label="Tabs">${b5}</nav></div>`;
      if (!onHome) TABS7.subnav(tabs, ct);
      const bm = $('#b5more'); if (bm) bm.onclick = (e) => { e.preventDefault(); sheet('More', b5p.rest.map((t) => [t.first, t.en, ct === t])); };
      const tm = $('#tmore'); if (tm) tm.onclick = (e) => { e.stopPropagation(); topMenu(tm); };
      if (curPath() === '/workspace' || curPath().startsWith('/workspace/')) TABS7.todayInto($('#subtoday'));
    };

    // sub-tab strip: primary pills + "More ▾" (desktop), first 3 + "All <tab> screens (n)" sheet (phones), then the segmented pills of the active sub-tab
    TABS7.subnav = function (tabs, ct) {
      const nav = $('#subnav'); if (!nav) return;
      if (!ct) { nav.innerHTML = ''; nav.hidden = true; return; }
      const o = TABS7.ownerTab(curPath()), active = o ? ct.subs.find((s) => s.own === o.sub.own) : null;
      const prim = ct.subs.filter((s) => !s.more), more = ct.subs.filter((s) => s.more);
      const pillA = (s, i) => `<a href="${s.h}" class="sn-p${s === active ? ' on' : ''}${i >= 3 && s !== active ? ' sn-x' : ''}"${s === active ? ' aria-current="page"' : ''}>${esc(s.l)}</a>`;
      const moreOn = active && active.more;
      const mg = []; more.forEach((s) => { const k = s.g || 'More'; let x = mg.find((y) => y[0] === k); if (!x) mg.push(x = [k, []]); x[1].push(s); });   // 79m: "Court tools ▾", "Intake ▾" (ungrouped ones stay under "More ▾")
      let h = `<div class="sn-row">${prim.map(pillA).join('')}${mg.map(([k, xs], i) => { const on = moreOn && xs.includes(active); return `<button type="button" class="sn-p sn-more${on ? ' on' : ''}" data-mg="${i}" aria-haspopup="menu" aria-expanded="false">${on ? esc(active.l) + ' · ' : ''}${esc(k)} ▾</button>`; }).join('')}`
        + (prim.length > 3 || more.length ? `<button type="button" class="sn-p sn-all" aria-haspopup="dialog" aria-label="All ${esc(ct.en)} screens (${ct.subs.length})">All (${ct.subs.length})</button>` : '') + '</div>';
      if (active && active.also.length) {
        const p = curPath(); let ai = active.also.findIndex((a, i) => i > 0 && (p === TABS7.pathOf(a[0]) || p.startsWith(TABS7.pathOf(a[0]) + '/'))); if (ai < 0) ai = 0;
        h += `<div class="sn-seg" role="group" aria-label="${esc(active.l)}">${active.also.map((a, i) => `<a href="${a[0]}" class="${i === ai ? 'on' : ''}"${i === ai ? ' aria-current="page"' : ''}>${esc(a[1])}</a>`).join('')}</div>`;
      }
      nav.hidden = false; nav.innerHTML = h;
      $$('.sn-more', nav).forEach((mb) => { mb.onclick = (e) => { e.stopPropagation(); popMenu(mb, mg[+mb.dataset.mg][1].map((s) => [s.h, s.l, s === active])); }; });
      const ab = $('.sn-all', nav); if (ab) ab.onclick = () => sheet(ct.en, TABS7.sheetItems(ct.subs).map((x) => (x[0] === '-' ? x : [x[0], x[1], x[2] === active])));
      // red count badge for the admin's open self-test alerts (S3): on the Settings tab and the sub-tab
      if (TABS7.alertN) TABS7.badge(TABS7.alertN);
    };
    TABS7.badge = function (c) {
      TABS7.alertN = c; if (!c || !c.open) return;
      const b = ` <span class="abadge${c.high ? ' hi' : ''}">${c.open}</span>`;
      // 79za: only the label itself takes the count (the count is a span too, and was given a second count inside it: "10 10")
      $$('.t7row[data-tab="sanchalan"] > span, .bottom.t7 a[data-tab="sanchalan"] > span, #subnav a[href="#/alerts"]').forEach((el) => { if (el.classList.contains('abadge') || el.closest('.abadge')) return; $$('.abadge', el).forEach((x) => x.remove()); el.insertAdjacentHTML('beforeend', b); });
    };

    // small popover menu (desktop "More ▾"): arrow keys move, Esc closes
    function popMenu(btn, items) {
      closeMenus(); const r = btn.getBoundingClientRect(), m = document.createElement('div'); m.className = 'sn-menu'; m.setAttribute('role', 'menu');
      m.innerHTML = items.map(([h, l, on]) => `<a role="menuitem" href="${h}" class="${on ? 'on' : ''}">${esc(l)}</a>`).join('');
      m.style.top = (r.bottom + window.scrollY + 4) + 'px'; m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 240)) + 'px';
      document.body.appendChild(m); btn.setAttribute('aria-expanded', 'true'); const as = $$('a', m); if (as[0]) as[0].focus();
      m.onkeydown = (e) => { const i = as.indexOf(document.activeElement); if (e.key === 'Escape') { closeMenus(); btn.focus(); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = (i + (e.key === 'ArrowDown' ? 1 : -1) + as.length) % as.length; as[n].focus(); } };
      m.onclick = () => closeMenus();
    }
    // bottom sheet (phones): every screen of the tab, grouped; tap outside or Esc closes
    function sheet(title, items) {
      closeMenus(); const o = document.createElement('div'); o.className = 'sn-sheet-o';
      o.innerHTML = `<div class="sn-sheet" role="dialog" aria-label="${esc(title)}"><div class="sn-sh-h"><b>${esc(title)}</b><button type="button" class="btn sm ghost" data-x>Close</button></div>${items.map(([h, l, on]) => h === '-' ? `<div class="sn-sh-g">${esc(l)}</div>` : `<a href="${h}" class="${on ? 'on' : ''}">${esc(l)}${on ? ' ✓' : ''}</a>`).join('')}</div>`;
      document.body.appendChild(o);
      const close = () => o.remove(); o.addEventListener('click', (e) => { if (e.target === o || e.target.closest('[data-x]') || e.target.closest('a')) close(); });
      o.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); }); const f = $('a', o); if (f) f.focus();
    }
    // the phone "⋯" menu: text size, dark mode, account, sign out (the Aa / Dark buttons stay where views-mgap2 puts them; this menu clicks them)
    function topMenu(btn) {
      if ($('.sn-menu')) { closeMenus(); return; }
      const dark = store('kc-dark') === '1';
      popMenu(btn, [['#', 'Text size (Aa)'], ['#', dark ? 'Light mode' : 'Dark mode'], ['#/mypref', 'Notifications settings'], ['#/account', 'My account'], ['#/logout', 'Sign out']]);
      const as = $$('.sn-menu a');
      as[0].onclick = (e) => { e.preventDefault(); const b = $('#mgsz'); if (b) b.click(); closeMenus(); };
      as[1].onclick = (e) => { e.preventDefault(); const b = $('#mgdk'); if (b) b.click(); closeMenus(); };
    }
    function closeMenus() { $$('.sn-menu,.sn-sheet-o').forEach((x) => x.remove()); $$('[aria-expanded="true"]').forEach((b) => { if (b.matches('.sn-more,#tmore')) b.setAttribute('aria-expanded', 'false'); }); }
    document.addEventListener('click', (e) => { if (!e.target.closest || !e.target.closest('.sn-menu')) { if ($('.sn-menu')) closeMenus(); } });
    window.addEventListener('hashchange', closeMenus);

    /* ---------- Home search: the page paints at once with no fetch; the search code (views-home.js) loads on first use ---------- */
    let homeMod = null;
    TABS7.loadHome = function () {
      if (homeMod) return homeMod;
      homeMod = new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/x/views-home.js?v=79m'; s.async = true; s.onload = () => (window.HomeUI ? ok(window.HomeUI) : no(new Error('Search could not start.'))); s.onerror = () => { homeMod = null; no(new Error('Search could not load. Check the connection and try again.')); }; document.body.appendChild(s); });
      return homeMod;
    };
    TABS7.home = async function (p) {
      const pro = ['admin', 'advocate', 'staff'].includes(ME.role), q = p.get('q') || '';
      view(`<section class="hs${q ? ' hs-has' : ''}" role="search" aria-label="Search your firm's data">
        <div class="hs-brand"><img src="/vakpati-mark.svg" width="56" height="56" alt=""><h1>Vakpati</h1></div>
        <form id="hform" class="hs-box" autocomplete="off"><input id="hq" type="search" enterkeyhint="search" maxlength="200" aria-label="Search" value="${esc(q)}" placeholder="Next date of Sharma · section 138 NI Act · hearings tomorrow">
          <button type="button" id="hmic" class="hs-ib" aria-label="Speak to search" aria-pressed="false" hidden><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
          <button class="btn hs-ib" id="hgo" aria-label="Search">${ico(I_SEARCH, 20)}</button></form>
        <div class="hs-scope" role="radiogroup" aria-label="Where to search"></div>
        <div id="hhint" class="mute" aria-live="polite"></div><div id="hrecent"></div><div id="htoday"></div><div id="hout" aria-live="polite"></div></section>`);
      const f = $('#hform'); if (f) f.onsubmit = (e) => { e.preventDefault(); const v = $('#hq').value.trim(); if (v) location.hash = '#/find?q=' + encodeURIComponent(v); };  // until the search code has loaded
      try { const H = await TABS7.loadHome(); if ($('#hform')) { H.mount(p); if (!q && H.todayRow) H.todayRow($('#htoday')).catch(() => {}); } }
      catch (e) { const o = $('#hout'); if (o) o.innerHTML = `<div class="card"><p class="err">${esc(e.message)}</p></div>`; }
    };
    /* ---------- Judgment › Ask (step 2): question search with a structured note; same search code as Home (views-home.js) ---------- */
    TABS7.judg = async function (p) {
      const q = p.get('q') || '';
      if (!TABS7.on() || !NEEDok('judgsearch')) { location.replace('#/research?mode=caselaw' + (q ? '&q=' + encodeURIComponent(q) : '')); return; }
      view(`<section class="hs jn-s${q ? ' hs-has' : ''}" role="search" aria-label="Search the judgment library">
        <h1 class="jn-t">Ask the judgment library</h1>
        <form id="jform" class="hs-box" autocomplete="off"><input id="jq" type="search" enterkeyhint="search" maxlength="300" aria-label="Question, section, case number, citation, party, judge or Act" value="${esc(q)}">
          <button class="btn hs-ib" aria-label="Search">${ico(I_SEARCH, 20)}</button></form>
        <div class="jn-chips" role="radiogroup" aria-label="What you are searching for"></div>
        <div id="jhint" class="mute" aria-live="polite"></div><div id="jout" aria-live="polite"></div></section>`);
      try { const H = await TABS7.loadHome(); if ($('#jform')) H.mountJudg(p); }
      catch (e) { const o = $('#jout'); if (o) o.innerHTML = `<div class="card"><p class="err">${esc(e.message)}</p></div>`; }
    };
    const NEEDok = (k) => !!TABS7.NEED[k](ctx());
    /* ---------- Sampark chat (79u): the chat service of the same address (/sampark/) shown inside the page; signed in through the portal session ---------- */
    route(/^\/sampark$/, async () => {
      view(`<div class="row sp noprint"><h1 style="margin-bottom:0">Sampark <small class="mute" style="font-size:.5em;font-weight:400">Chat</small></h1><a class="btn sm ghost" href="/sampark/app/" target="_blank" rel="noopener">Open in a new tab</a></div>
        <div class="card" id="spkbox" style="padding:0;overflow:hidden;margin-top:.5rem"><p class="mute" style="padding:1rem">Opening the chat…</p></div>`);
      let up = false;
      try { const r = await fetch('/sampark/api/health', { credentials: 'same-origin', headers: { Accept: 'application/json' } }); up = r.ok && (await r.json()).ok === true; } catch (e) { up = false; }
      const box = $('#spkbox'); if (!box || curPath() !== '/sampark') return;
      if (!up) { box.innerHTML = '<div style="padding:1rem"><p><b>Sampark chat is not switched on at this address yet.</b></p><p class="mute">The chat service has to be running behind this portal address. Please ask the administrator.</p></div>'; return; }
      box.innerHTML = '<iframe id="spkframe" title="Sampark chat" src="/sampark/app/" allow="microphone; camera; geolocation; clipboard-write" style="display:block;width:100%;border:0;height:70vh"></iframe>';
      const fit = () => { const f = $('#spkframe'); if (!f) { window.removeEventListener('resize', fit); return; } const bar = $$('nav.bottom').find((b) => b.offsetParent !== null); f.style.height = Math.max(360, window.innerHeight - f.getBoundingClientRect().top - window.scrollY - (bar ? bar.offsetHeight : 0) - 14) + 'px'; };
      fit(); window.addEventListener('resize', fit);
    }, { office: true });
    route(/^\/jsearch$/, (_m, p) => TABS7.judg(p), { office: true });
    // "Today" card at the top of Case Diary › Diary (same function as on Home; loads when the browser is idle)
    TABS7.todayInto = function (host) {
      if (!host) return; const run = () => TABS7.loadHome().then((H) => { if (document.body.contains(host)) H.today(host); }).catch(() => {});
      (window.requestIdleCallback || ((f) => setTimeout(f, 300)))(run, { timeout: 1500 });
    };
    // fetch the search code early while the browser is idle, so Home answers at once
    (window.requestIdleCallback || ((f) => setTimeout(f, 2000)))(() => { if (TABS7.on()) TABS7.loadHome().catch(() => {}); }, { timeout: 4000 });
  })();
}
