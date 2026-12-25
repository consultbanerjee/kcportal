/* ===== Bare Acts (75h): Central / State -> A to Z -> Act -> rules, regulations, notifications, circulars -> reader. Phone first. ===== */
const BA_CSS = '<style>.bc.open{background:#e6effb;border-color:#9db9e6;color:#17407a}.bblue{border-left:4px solid #2f6fca;background:#e6effb;padding:.5rem .8rem;border-radius:6px;margin:.4rem 0;font-size:.9rem}.bq{display:flex;gap:.4rem;flex-wrap:wrap;align-items:center}.bq .btn{min-height:40px}.baz{display:flex;gap:.25rem;overflow-x:auto;padding:.3rem 0;-webkit-overflow-scrolling:touch}.baz a{flex:0 0 auto;min-width:34px;min-height:40px;display:flex;align-items:center;justify-content:center;border:1px solid #d9dce3;border-radius:8px;font-weight:600;text-decoration:none;color:inherit}.baz a.on{background:#1b3a6b;color:#fff;border-color:#1b3a6b}.baz a.off{opacity:.35;pointer-events:none}.bl{list-style:none;margin:0;padding:0}.bl li a{display:flex;justify-content:space-between;gap:.6rem;align-items:center;padding:.65rem .2rem;border-bottom:1px solid #eceef2;text-decoration:none;color:inherit;min-height:44px}.bl li a span.n{flex:1}.bc{font-size:.78rem;padding:.12rem .5rem;border-radius:99px;border:1px solid #cfd3dc;white-space:nowrap}.bc.ok{background:#e7f5ec;border-color:#9fd3b0}.bc.soon{background:#f4f5f8}.bc.rep{background:#fde9ea;border-color:#e3a2a7;color:#8a1020}.bgrp h2{font-size:1rem;margin:.9rem 0 .2rem}.bsec{white-space:pre-wrap;line-height:1.6;overflow-x:auto}.bnote{font-size:.9rem;border-top:1px dashed #cfd3dc;margin-top:.6rem;padding-top:.4rem}.bwarn{background:#fff6e0;border:1px solid #f0d58a;border-radius:8px;padding:.45rem .6rem;font-size:.88rem;margin:.4rem 0}.btoc{max-height:46vh;overflow:auto}.btoc a{display:block;padding:.5rem .2rem;border-bottom:1px solid #eceef2;text-decoration:none;color:inherit;min-height:40px}.bl li.br{border-bottom:1px solid #eceef2}.brx{display:flex;justify-content:space-between;gap:.6rem;align-items:center;padding:.65rem .2rem;min-height:44px}.bl li.br a{border-bottom:0}.bl li.br a.brr{padding:0 .2rem .55rem;min-height:36px;justify-content:flex-start;color:#b00020;font-size:.9rem}.red{color:#b00020}.bc.rep2{background:#b00020;border-color:#b00020;color:#fff;font-weight:600}.bc.part{background:#fff6e0;border-color:#f0d58a}.bc.grey{background:#eef0f4;color:#555}.bn small{display:block;font-size:.78rem;color:#6b7280;font-weight:400}.chip{display:inline-block;padding:.4rem .8rem;border:1px solid #cfd3dc;border-radius:99px;text-decoration:none;color:inherit;min-height:40px;box-sizing:border-box}.chip.on{background:#1b3a6b;color:#fff;border-color:#1b3a6b}.brep{border-left:4px solid #b00020;background:#fde9ea;padding:.6rem .8rem;border-radius:6px;margin:.5rem 0}.brep b.h{color:#b00020}.bamb{border-left:4px solid #d9a21b;background:#fff6e0;padding:.6rem .8rem;border-radius:6px;margin:.5rem 0}.bch{display:flex;gap:.4rem;overflow-x:auto;align-items:center;padding:.3rem 0;white-space:nowrap}.bch a{padding:.3rem .6rem;border:1px solid #cfd3dc;border-radius:8px;text-decoration:none;color:inherit}.bch .me{background:#1b3a6b;color:#fff;padding:.3rem .6rem;border-radius:8px}.bi{display:flex;justify-content:space-between;gap:.6rem;padding:.55rem .2rem;border-bottom:1px solid #eceef2}.bi .t{flex:1;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}.bi .t.open{display:block}.bi .d{white-space:nowrap;color:#6b7280;font-size:.85rem}.btab{width:100%;border-collapse:collapse;font-size:.92rem}.btab td,.btab th{border-bottom:1px solid #eceef2;padding:.4rem .3rem;text-align:left}@media(max-width:560px){.btab thead{display:none}.btab tr{display:block;padding:.4rem 0;border-bottom:1px solid #eceef2}.btab td{display:block;border:0;padding:.05rem .2rem}}</style>';
// 79y: two kinds of open text. Verified = passed the publish policy. Open = the text as held, update check pending.
const baChip = (held) => held ? '<span class="bc open">Open</span>' : '<span class="bc ok">Verified</span>';
const baLabel = (m) => m.grade === 'held' ? 'Text as ' + (m.as_on ? 'on ' + baDmy(m.as_on) : 'held') + '. Update check pending.' : 'Verified up to date as on ' + baDmy(m.verified_through || m.as_on || '') + '.';
const baBadge = (a) => a.tag === 'repealed' ? '<span class="bc rep">Repealed</span>' : (a.ready ? baChip((a.grade || (a.text && a.text.grade)) === 'held') : '<span class="bc soon">Coming soon</span>');
const baSoon = (t) => '<div class="card" style="text-align:center;padding:1.6rem 1rem"><div style="font-size:2rem">&#9878;</div><h2 style="margin:.3rem 0">Coming soon</h2><p class="mute" style="max-width:34rem;margin:.3rem auto">' + t + '</p></div>';

const baDmy = (d) => { d = String(d || ''); const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? m[3] + '-' + m[2] + '-' + m[1] : d; };
const baNum = (n) => Number(n || 0).toLocaleString('en-IN');
const baEff = (r) => (r.st === 'R' && r.wef && r.wef > new Date().toISOString().slice(0, 10) ? 'L' : r.st);
const baNo = (r) => (r.no ? 'Act ' + r.no + ' of ' + r.year : (r.year ? String(r.year) : ''));
const BA_ALIAS = { ipc: 'indian penal code', crpc: 'code of criminal procedure', cpc: 'code of civil procedure', bns: 'bharatiya nyaya sanhita', bnss: 'bharatiya nagarik suraksha sanhita', bsa: 'bharatiya sakshya adhiniyam', ibc: 'insolvency and bankruptcy code', cgst: 'central goods and services tax', igst: 'integrated goods and services tax', pmla: 'money-laundering', ndps: 'narcotic drugs', pocso: 'protection of children from sexual', rti: 'right to information', sarfaesi: 'securitisation and reconstruction', tpa: 'transfer of property', hma: 'hindu marriage', hsa: 'hindu succession' };
const baSearchNorm = (x) => String(x || '').toLowerCase().replace(/&apos;|’/g, "'").replace(/\b(the)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const baBadge2 = (r) => { const e = baEff(r); return e === 'R' ? '<span class="bc rep2">Repealed</span>' : e === 'P' ? '<span class="bc part">Partly in force</span>' : e === 'S' ? '<span class="bc grey">Spent</span>' : e === 'N' ? '<span class="bc grey">Not yet in force</span>' : e === 'K' ? '<span class="bc rep2">Struck down</span>' : e === 'D' ? '<span class="bc rep2">Superseded</span>' : e === 'U' ? '<span class="bc grey">Status being checked</span>' : (r.ready ? baChip(r.held) : '<span class="bc soon">Coming soon</span>'); };
let BA_C = null;
async function baLoadC(S) {
  if (!BA_C || Date.now() - BA_C.t > 36e5) {
    const R = await GET('/api/bare/index?jur=C');
    BA_C = { t: Date.now(), v: R.v, rows: R.rows.map((r) => ({ id: r[0], name: r[1], year: r[2], no: r[3], st: r[4], rb: r[5], wef: r[6], nk: r[7], fl: r[8] })) };
  }
  const rd = {}; ((S && S.ready_list) || []).forEach((i) => { rd[i] = 1; }); const hd = {}; ((S && S.held_list) || []).forEach((i) => { hd[i] = 1; }); BA_C.rows.forEach((r) => { r.ready = !!rd[r.id]; r.held = !!hd[r.id]; });
  return BA_C;
}
function baCentral(S, modeBox, bind, hq) {
  const f = ['live', 'rep', 'all', 'open'].includes(hq.get('f')) ? hq.get('f') : 'live', q = (hq.get('q') || '').trim(), L1 = (hq.get('l') || '').toUpperCase().slice(0, 1), so = ['az', 'new', 'old'].includes(hq.get('s')) ? hq.get('s') : 'az', pg = Math.max(1, +hq.get('p') || 1);
  const only = f === 'rep' && hq.get('only') !== '0';
  return baLoadC(S).then((C) => {
    const A = C.rows, key = (a) => String(a.name).replace(/^[^A-Za-z0-9]+/, '').replace(/^the\s+/i, '').charAt(0).toUpperCase();
    const cnt = { live: 0, rep: 0, all: A.length, open: 0 }; A.forEach((a) => { const e = baEff(a); if (e === 'L' || e === 'P') cnt.live++; else if (e === 'R') cnt.rep++; if (a.ready) cnt.open++; });
    const inF = (a) => { const e = baEff(a); return f === 'all' ? true : f === 'open' ? !!a.ready : f === 'live' ? (e === 'L' || e === 'P') : (e === 'R' && (!only || (a.fl & 1))); };
    let pool = A.filter(inF), more = 0;
    let words = null, noYr = null;
    if (q.length >= 2) {
      let qq = baSearchNorm(q); const m = qq.match(/(\d+)\s+of\s+(\d{4})/); if (m) noYr = [+m[1], +m[2]]; else if (/^\d{4}$/.test(qq)) noYr = [0, +qq];
      if (BA_ALIAS[qq]) qq = BA_ALIAS[qq]; words = qq.split(' ').filter(Boolean);
      const hit = (a) => noYr ? ((!noYr[0] || a.no === noYr[0]) && a.year === noYr[1]) : words.every((w) => baSearchNorm(a.name).includes(w) || (a.year && String(a.year) === w));
      pool = A.filter((a) => inF(a) && hit(a)); more = A.filter((a) => !inF(a) && hit(a)).length;
    }
    const have = {}; A.filter(inF).forEach((a) => { have[key(a)] = (have[key(a)] || 0) + 1; });
    const L0 = L1 || Object.keys(have).sort()[0] || 'A';
    let shown = q.length >= 2 ? pool : (so === 'az' ? pool.filter((a) => key(a) === L0) : pool);
    const cmpN = (a, b) => baSearchNorm(a.name).localeCompare(baSearchNorm(b.name));
    if (so === 'az') shown = shown.slice().sort((a, b) => ((baEff(a) === 'R') - (baEff(b) === 'R')) || cmpN(a, b));
    else shown = shown.slice().sort((a, b) => (so === 'new' ? -1 : 1) * ((a.year || 0) - (b.year || 0) || (a.no || 0) - (b.no || 0)));
    const lnk = (o) => { const p = Object.assign({ f, s: so }, hq.get('preview') === '1' ? { preview: '1' } : {}, q ? { q } : {}, !q && L1 ? { l: L1 } : {}, f === 'rep' && !only ? { only: '0' } : {}, o); Object.keys(p).forEach((k) => { if (p[k] === '' || p[k] == null) delete p[k]; }); return '#/bareact?' + new URLSearchParams(p); };
    const row = (a) => { const rep = baEff(a) === 'R', rb = a.rb != null ? A[a.rb] : null;
      return '<li class="br"><a href="#/bareact/' + a.id + '"><span class="n bn' + (rep ? ' red' : '') + '">' + esc(a.name) + '<small>' + esc(baNo(a)) + '</small></span>' + (a.nk ? '<span class="bc">' + baNum(a.nk) + ' items</span>' : '') + baBadge2(a) + (a.ready && baEff(a) !== 'L' ? baChip(a.held) : '') + '</a>'
        + (rep && rb ? '<a class="brr" href="#/bareact/' + rb.id + '">&rarr; ' + esc(rb.name) + (a.wef ? ' (from ' + baDmy(a.wef) + ')' : '') + '</a>' : '') + '</li>'; };
    const lim = pg * 100, cut = shown.slice(0, lim);
    $('#baSt').textContent = baNum(A.length) + ' Acts';
    $('#baB').innerHTML = modeBox
      + '<div class="card"><div class="bq"><a class="btn sm" href="#/bareact">Central Acts</a><a class="btn sm ghost" href="#/bareact?j=S&st=WB">State Acts</a><a class="btn sm ghost" href="#/bareact?j=T">Courts and Tribunals</a></div>'
      // 79zb: repealed Acts are hidden unless ticked (the list opens on the Acts in force); "Repealed only" appears once the tick is on
      + '<div class="bq" style="margin-top:.5rem"><a class="chip' + (f === 'live' ? ' on' : '') + '" href="' + lnk({ f: 'live', l: '', p: '' }) + '">In force ' + baNum(cnt.live) + '</a>' + (cnt.open ? '<a class="chip' + (f === 'open' ? ' on' : '') + '" href="' + lnk({ f: 'open', l: '', p: '' }) + '">Open now ' + baNum(cnt.open) + '</a>' : '')
      + '<label class="mute" style="display:flex;gap:.4rem;align-items:center;min-height:44px"><input type="checkbox" id="baRep"' + (f === 'all' || f === 'rep' ? ' checked' : '') + '> Show repealed Acts (' + baNum(cnt.rep) + ')</label>'
      + (f === 'all' || f === 'rep' ? '<a class="chip' + (f === 'all' ? ' on' : '') + '" href="' + lnk({ f: 'all', l: '', p: '' }) + '">All ' + baNum(cnt.all) + '</a><a class="chip' + (f === 'rep' ? ' on' : '') + '" href="' + lnk({ f: 'rep', l: '', p: '' }) + '">Repealed only</a>' : '')
      + (f === 'rep' ? '<label class="mute" style="display:flex;gap:.3rem;align-items:center;min-height:40px"><input type="checkbox" id="baOnly"' + (only ? ' checked' : '') + '> Main Acts only</label>' : '') + '</div>'
      + '<form id="baF" class="bq" style="margin-top:.5rem"><input name="q" type="search" placeholder="Search by name, 45 of 1860, or ipc" value="' + esc(q) + '" style="flex:1;min-width:12rem"><button class="btn">Search</button>'
      + '<select id="baSo" aria-label="Sort"><option value="az">A to Z</option><option value="new">Newest first</option><option value="old">Oldest first</option></select></form>'
      + (so === 'az' ? '<div class="baz" role="navigation" aria-label="A to Z">' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => '<a class="' + (have[c] ? '' : 'off') + (!q && c === L0 ? ' on' : '') + '" href="' + lnk({ l: c, p: '' }) + '">' + c + '</a>').join('') + '</div>' : '') + '</div>'
      + '<div class="card"><b>' + (q.length >= 2 ? 'Results for "' + esc(q) + '"' : so === 'az' ? 'Acts beginning with ' + L0 : (so === 'new' ? 'Newest first' : 'Oldest first')) + '</b> <span class="mute">' + baNum(shown.length) + '</span>'
      + (cut.length ? '<ul class="bl">' + cut.map(row).join('') + '</ul>' : '<p class="mute">No Act found here.</p>')
      + (shown.length > lim ? '<div style="text-align:center;margin-top:.6rem"><a class="btn ghost" href="' + lnk({ p: pg + 1 }) + '">Show next 100</a></div>' : '')
      + (q.length >= 2 && more ? '<p class="mute">' + more + ' more in the other lists. <a href="' + lnk({ f: 'all' }) + '">Search in All</a></p>' : '') + '</div>';
    bind();
    $('#baSo').value = so; $('#baSo').onchange = (e) => { location.hash = lnk({ s: e.target.value, l: '', p: '' }); };
    $('#baF').onsubmit = (e) => { e.preventDefault(); location.hash = lnk({ q: e.target.q.value.trim(), p: '' }); };
    const rb = $('#baRep'); if (rb) rb.onchange = () => { location.hash = lnk({ f: rb.checked ? 'all' : 'live', l: '', p: '', only: '' }); };
    const ob = $('#baOnly'); if (ob) ob.onchange = () => { location.hash = lnk({ only: ob.checked ? '1' : '0', p: '' }); };
  });
}

const BA_CATS = [['SC', 'Supreme Court'], ['HC', 'High Courts'], ['SUB', 'District Courts'], ['TRI', 'Central Tribunals'], ['STT', 'State Tribunals'], ['CON', 'Consumer Commissions'], ['REG', 'Regulators'], ['ADR', 'Arbitration and Lok Adalat'], ['GEN', 'Common procedure']];
const BA_KINDS = [['act', 'Law that sets it up'], ['rules', 'Rules of procedure'], ['regs', 'Regulations'], ['pd', 'Practice directions'], ['lp', 'Letters Patent'], ['fees', 'Fees'], ['notif', 'Notifications']];
let BA_T = null;
async function baCourts(S, modeBox, bind, hq) {
  if (!BA_T) BA_T = await GET('/api/bare/index?jur=T');
  const T = BA_T, cat = BA_CATS.some((c) => c[0] === hq.get('c')) ? hq.get('c') : '', b = hq.get('b') || '', q = (hq.get('q') || '').trim().toLowerCase();
  const lk = (o) => { const p = Object.assign({ j: 'T' }, o); Object.keys(p).forEach((k) => { if (!p[k]) delete p[k]; }); return '#/bareact?' + new URLSearchParams(p); };
  const gone = (st) => st === 'R' || st === 'K' || st === 'D';
  const nav = '<div class="card"><div class="bq"><a class="btn sm ghost" href="#/bareact">Central Acts</a><a class="btn sm ghost" href="#/bareact?j=S&st=WB">State Acts</a><a class="btn sm" href="#/bareact?j=T">Courts and Tribunals</a></div>';
  const href = (i) => i[6] ? '#/bareact/' + i[6] + (i[7] ? '/' + i[7] : '') : '';
  const irow = (i) => { const g = gone(i[5]); const lab = '<span class="n' + (g ? ' red' : '') + '">' + esc(i[3]) + (i[4] ? ' <small>' + i[4] + '</small>' : '') + '</span>';
    const tag = g ? '<span class="bc rep2">' + (i[5] === 'K' ? 'Struck down' : i[5] === 'D' ? 'Superseded' : 'Repealed') + '</span>' : i[5] === 'P' ? '<span class="bc part">Partly in force</span>' : '<span class="bc ' + (i[6] ? 'ok' : 'soon') + '">' + (i[6] ? 'Open' : 'Coming soon') + '</span>';
    return '<li class="br">' + (href(i) ? '<a href="' + href(i) + '">' + lab + tag + '</a>' : '<span class="brx">' + lab + tag + '</span>') + '</li>'; };
  if (b) {
    const B = T.bodies.find((x) => x[0] === b);
    if (!B) { $('#baB').innerHTML = nav + '</div><div class="card"><p>Body not found.</p></div>'; bind(); return; }
    const its = T.items.filter((i) => i[1] === b), ord = (a, c) => (gone(a[5]) - gone(c[5])) || ((c[4] || 0) - (a[4] || 0));
    $('#baSt').textContent = B[3];
    $('#baB').innerHTML = modeBox + nav + '</div><div class="card"><div class="row sp"><h2 style="margin:0">' + esc(B[3]) + '</h2><a class="btn ghost" href="' + lk({ c: B[1] }) + '">Back</a></div><p class="mute">' + esc(B[2]) + (B[4] ? ' (' + esc(B[4]) + ')' : '') + '. Texts open as they are checked and published; the rest show Coming soon.</p></div>'
      + BA_KINDS.map((k) => { const g = its.filter((i) => i[2] === k[0]).sort(ord); return g.length ? '<div class="card"><h3>' + k[1] + ' <span class="mute">' + g.length + '</span></h3><ul class="bl">' + g.map(irow).join('') + '</ul></div>' : ''; }).join('');
    bind(); return;
  }
  let bs = T.bodies.filter((x) => (!cat || x[1] === cat) && (!q || x[3].toLowerCase().includes(q) || x[2].toLowerCase().includes(q)));
  const hit = q ? T.items.filter((i) => i[3].toLowerCase().includes(q)).slice(0, 60) : [];
  $('#baSt').textContent = T.bodies.length + ' bodies, ' + T.total + ' laws';
  $('#baB').innerHTML = modeBox + nav
    + '<div class="bq" style="margin-top:.5rem"><a class="chip' + (!cat ? ' on' : '') + '" href="' + lk({}) + '">All</a>' + BA_CATS.map((c) => '<a class="chip' + (cat === c[0] ? ' on' : '') + '" href="' + lk({ c: c[0] }) + '">' + c[1] + '</a>').join('') + '</div>'
    + '<form id="baF" class="bq" style="margin-top:.5rem"><input name="q" type="search" placeholder="Search a court, tribunal or rules" value="' + esc(q) + '" style="flex:1;min-width:12rem"><button class="btn">Search</button></form></div>'
    + (hit.length ? '<div class="card"><b>Laws matching "' + esc(q) + '"</b><ul class="bl">' + hit.map(irow).join('') + '</ul></div>' : '')
    + BA_CATS.filter((c) => !cat || cat === c[0]).map((c) => { const g = bs.filter((x) => x[1] === c[0]); return g.length ? '<div class="card"><h3>' + c[1] + ' <span class="mute">' + g.length + '</span></h3><ul class="bl">' + g.map((x) => '<li class="br"><a href="' + lk({ b: x[0] }) + '"><span class="n">' + esc(x[3]) + '<small>' + esc(x[2]) + '</small></span><span class="bc grey">' + x[5] + ' laws</span></a></li>').join('') + '</ul></div>' : ''; }).join('');
  bind();
  $('#baF').onsubmit = (e) => { e.preventDefault(); location.hash = lk({ c: cat, q: e.target.q.value.trim() }); };
}
const BA_STATES = [['WB', 'West Bengal'], ['AP', 'Andhra Pradesh'], ['AR', 'Arunachal Pradesh'], ['AS', 'Assam'], ['BR', 'Bihar'], ['CG', 'Chhattisgarh'], ['DL', 'Delhi'], ['GA', 'Goa'], ['GJ', 'Gujarat'], ['HR', 'Haryana'], ['HP', 'Himachal Pradesh'], ['JK', 'Jammu and Kashmir'], ['JH', 'Jharkhand'], ['KA', 'Karnataka'], ['KL', 'Kerala'], ['MP', 'Madhya Pradesh'], ['MH', 'Maharashtra'], ['MN', 'Manipur'], ['ML', 'Meghalaya'], ['MZ', 'Mizoram'], ['NL', 'Nagaland'], ['OD', 'Odisha'], ['PB', 'Punjab'], ['RJ', 'Rajasthan'], ['SK', 'Sikkim'], ['TN', 'Tamil Nadu'], ['TS', 'Telangana'], ['TR', 'Tripura'], ['UP', 'Uttar Pradesh'], ['UK', 'Uttarakhand']];

route(/^\/bareact$/, async (_m, prm) => {
  const hq = new URLSearchParams(location.hash.split('?')[1] || '');
  const jur = hq.get('j') === 'S' ? 'S' : 'C', st = hq.get('st') || 'WB', q = (hq.get('q') || '').trim(), L1 = (hq.get('l') || '').toUpperCase().slice(0, 1), prev = hq.get('preview') === '1';
  view(BA_CSS + '<div class="row sp"><h1>Bare Acts</h1><span class="mute" id="baSt"></span></div><div id="baB"><div class="card"><span class="mute">Loading...</span></div></div>');
  let S; try { S = await GET('/api/bare/state'); } catch (e) { $('#baB').innerHTML = '<div class="card"><p>' + esc(e.message) + '</p></div>'; return; }
  const isSA = typeof ME !== 'undefined' && ME && ME.role === 'superadmin';
  const modeBox = isSA ? '<div class="card"><div class="bq"><b>Library switch (Super Admin)</b><select id="baMode"><option value="auto">Auto: opens when the first Act is ready</option><option value="on">Open now</option><option value="off">Closed (Coming soon)</option></select>' + (S.live ? '' : '<a class="btn sm ghost" href="#/bareact?preview=1">Preview the page</a>') + '<span class="mute">' + S.ready_acts + ' Acts open (' + (S.verified_acts || 0) + ' verified, ' + (S.held_acts || 0) + ' update check pending' + (S.off_acts ? ', ' + S.off_acts + ' switched off' : '') + '), ' + S.planned_acts + ' planned, ' + S.planned_items + ' rules, notifications and other items listed</span></div></div>' : '';
  const bind = () => { const m = $('#baMode'); if (m) { m.value = S.mode; m.onchange = async () => { try { await PUT('/api/bare/mode', { mode: m.value }); toast('Saved'); go(); } catch (e) { toast(e.message); } }; } };
  if (!S.live && !prev) {
    $('#baB').innerHTML = modeBox + baSoon('Every Central and State Act, fully updated with all its amendments, rules, regulations, notifications, circulars and bye-laws, in one clean page. It opens here as soon as the first Acts are ready.') + '<p style="text-align:center"><a class="btn ghost" href="#/acts?list=1">Open the list of Central Acts</a></p>';
    bind(); return;
  }
  if (hq.get('j') === 'T') { try { await baCourts(S, modeBox, bind, hq); } catch (e) { $('#baB').innerHTML = '<div class="card"><p>' + esc(e.message) + '</p></div>'; } return; }
  if (jur === 'C') { try { await baCentral(S, modeBox, bind, hq); } catch (e) { $('#baB').innerHTML = '<div class="card"><p>' + esc(e.message) + '</p></div>'; } return; }
  let R; try { R = await GET('/api/bare/index?jur=' + jur + (jur === 'S' ? '&state=' + st : '')); } catch (e) { $('#baB').innerHTML = '<div class="card"><p>' + esc(e.message) + '</p></div>'; return; }
  const A = R.acts || [], key = (a) => String(a.name).replace(/^the\s+/i, '').charAt(0).toUpperCase();
  const have = {}; A.forEach((a) => { have[key(a)] = (have[key(a)] || 0) + 1; });
  const L0 = L1 || Object.keys(have).sort()[0] || 'A';
  const lnk = (o) => '#/bareact?' + new URLSearchParams(Object.assign({}, jur === 'S' ? { j: 'S', st } : {}, o));
  const href = (a) => a.id ? '#/bareact/' + a.id : a.linked ? '#/acts/' + a.linked.eid : '#/bareact/x?n=' + encodeURIComponent(a.name);
  const row = (a) => '<li><a href="' + href(a) + '"><span class="n">' + esc(a.name) + '</span>' + baBadge(a) + '</a></li>';
  const ql = q.toLowerCase(), shown = q.length >= 2 ? A.filter((a) => a.name.toLowerCase().includes(ql)) : A.filter((a) => key(a) === L0);
  const now = A.filter((a) => a.ready);
  $('#baSt').textContent = R.total + ' Acts';
  $('#baB').innerHTML = modeBox
    + '<div class="card"><div class="bq"><a class="btn sm' + (jur === 'S' ? ' ghost' : '') + '" href="#/bareact">Central Acts</a><a class="btn sm' + (jur === 'S' ? '' : ' ghost') + '" href="#/bareact?j=S&st=' + st + '">State Acts</a>' + '<a class="btn sm ghost" href="#/bareact?j=T">Courts and Tribunals</a>'
    + (jur === 'S' ? '<select id="baSel" aria-label="State">' + BA_STATES.map((s) => '<option value="' + s[0] + '"' + (s[0] === st ? ' selected' : '') + '>' + s[1] + '</option>').join('') + '</select>' : '') + '</div>'
    + '<form id="baF" class="bq" style="margin-top:.5rem"><input name="q" type="search" placeholder="Search an Act by name" value="' + esc(q) + '" style="flex:1;min-width:12rem"><button class="btn">Search</button></form>'
    + '<div class="baz" role="navigation" aria-label="A to Z">' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => '<a class="' + (have[c] ? '' : 'off') + (!q && c === L0 ? ' on' : '') + '" href="' + lnk({ l: c }) + '">' + c + '</a>').join('') + '</div></div>'
    + (now.length && !q ? '<div class="card"><b>Available now</b><ul class="bl">' + now.map(row).join('') + '</ul></div>' : '')
    + '<div class="card"><b>' + (q.length >= 2 ? 'Results for "' + esc(q) + '"' : 'Acts beginning with ' + L0) + '</b> <span class="mute">' + shown.length + '</span>'
    + (shown.length ? '<ul class="bl">' + shown.slice(0, 300).map(row).join('') + '</ul>' : '<p class="mute">' + (jur === 'S' && st !== 'WB' ? 'The Acts of this State are being collected. Coming soon.' : 'No Act found.') + '</p>')
    + (R.engine ? '' : '<p class="mute">The full list of Acts could not be loaded just now; showing the Acts being prepared.</p>') + '</div>';
  bind();
  $('#baF').onsubmit = (e) => { e.preventDefault(); location.hash = lnk({ q: e.target.q.value.trim() }); };
  const sel = $('#baSel'); if (sel) sel.onchange = () => { location.hash = '#/bareact?j=S&st=' + sel.value; };
}, { office: true });

route(/^\/bareact\/x$/, async () => {
  const n = new URLSearchParams(location.hash.split('?')[1] || '').get('n') || 'This Act';
  view(BA_CSS + '<div class="row sp"><h1>' + esc(n) + '</h1><a class="btn ghost" href="#/bareact">Bare Acts</a></div>' + baSoon('This Act is in the list and is being prepared. Its updated Bare Act, rules, regulations and notifications will open here when ready.'));
}, { office: true });

route(/^\/bareact\/([a-z0-9._-]+)$/, async ([id]) => {
  view(BA_CSS + '<div class="card"><span class="mute">Loading...</span></div>');
  let a; try { a = await GET('/api/bare/act/' + id); } catch (e) { view(BA_CSS + '<div class="card"><p>' + esc(e.message) + '</p><a class="btn ghost" href="#/bareact">Bare Acts</a></div>'); return; }
  if (a.id !== id) { try { history.replaceState(null, '', '#/bareact/' + a.id); } catch (e) { /* keep going */ } }
  const lk = (r) => r.id ? '<a href="#/bareact/' + r.id + '"><b>' + esc(r.name) + '</b></a>' : '<b>' + esc(r.name) + '</b>';
  const dt = (i) => (i.dp === 'y' ? esc(i.date) : i.date ? baDmy(i.date) : '');
  const it = (i) => '<li><a href="#/bareact/' + a.id + '/' + i.id + '"><span class="n">' + esc(i.title || 'Untitled') + (i.date ? ' <span class="mute">' + dt(i) + '</span>' : '') + '</span><span class="bc ' + (i.ready ? 'ok' : 'soon') + '">' + (i.ready ? 'Ready' : 'Coming soon') + '</span></a></li>';
  const rp = a.repeal, baSA = typeof ME !== 'undefined' && ME && ME.role === 'superadmin';
  let banner = '';
  if (rp && !rp.future) {
    const by = rp.by || [], rep = by.filter((b) => b.kind === 'replaced'), oth = by.filter((b) => b.kind !== 'replaced');
    banner = '<div class="brep"><b class="h">REPEALED</b>' + (rp.wef ? ' with effect from ' + baDmy(rp.wef) : ' <span class="mute">(date not recorded)</span>') + '.'
      + (rep.length ? '<br>Replaced by ' + rep.map((b) => lk(b) + (b.wef ? ' <span class="mute">(from ' + baDmy(b.wef) + ')</span>' : '')).join(', ') + '.' : '')
      + (oth.length ? '<br>Repealed by ' + oth.map((b) => lk(b)).join(', ') + '.' + (rep.length ? '' : ' No Act replaces it.') : '')
      + (by.length ? '' : '<br>No repealing Act is recorded for it.')
      + '<br><span class="mute" style="font-weight:400">Kept because cases arising before that date are still decided under it.</span></div>';
  } else if (rp && rp.future) {
    banner = '<div class="bamb"><b>In force until ' + baDmy(rp.wef) + '</b>, then repealed by ' + (rp.by || []).map(lk).join(', ') + '.</div>';
  } else if (a.tag === 'partly') banner = '<div class="bamb"><b>Partly in force.</b> Some provisions have been replaced by a later Act.</div>';
  else if (a.tag === 'listed') banner = '<div class="bamb">Status of this Act is being checked.</div>';
  else if (a.tag === 'spent') banner = '<div class="bwarn">This Act is spent.</div>';
  else if (a.tag === 'not_enforced') banner = '<div class="bwarn">This Act is not yet in force.</div>';
  else if (a.tag === 'repealed') banner = '<div class="brep"><b class="h">REPEALED</b><br>' + (a.replaced_by.length ? 'Replaced by ' + a.replaced_by.map((r) => lk(r)).join(', ') : '') + '</div>';
  const chain = (a.chain && a.chain.length > 1) ? '<div class="bch">' + a.chain.map((c, k) => (k ? '<span class="mute">&rarr;</span>' : '') + (c.rel === 'this' ? '<span class="me">' + esc(c.name) + '</span>' : '<a href="#/bareact/' + c.id + '">' + esc(c.name) + '</a>')).join('') + '</div>' : '';
  view(BA_CSS + '<div class="row sp"><h1 style="font-size:1.25rem" class="' + (a.tag === 'repealed' ? 'red' : '') + '">' + esc(a.name) + '</h1><a class="btn ghost" href="#/bareact' + (a.jur === 'WB' ? '?j=S&st=WB' : '') + '">Bare Acts</a></div>'
    + '<div class="card"><div class="bq">' + (a.act_no ? '<span class="mute">' + esc(a.act_no) + '</span>' : '') + (a.tag === 'repealed' ? '<span class="bc rep2">Repealed</span>' + (a.ready ? baChip(a.text && a.text.grade === 'held') : '') : baBadge(a)) + (a.text ? '<span class="mute">' + esc(baLabel(a.text)) + '</span>' : '') + '<button class="btn sm ghost" id="baPl" type="button">Print list</button>'
      + (baSA && a.has_text ? '<button class="btn sm ghost" id="baLv" type="button">' + (a.off ? 'Switch this Act on' : 'Switch this Act off') + '</button>' : '') + '</div>'
    + (baSA && a.off && a.has_text ? '<div class="bwarn">Switched off: readers see Coming soon for this Act. Its text is kept.</div>' : '')
    + banner
    + (!(rp && !rp.future) && a.replaces.length ? '<p style="margin:.4rem 0">Replaces ' + a.replaces.slice(0, 6).map((r) => lk(r)).join(', ') + (a.replaces.length > 6 ? ' and ' + (a.replaces.length - 6) + ' more (see the table below)' : '') + '</p>' : '')
    + chain
    + '<ul class="bl" style="margin-top:.5rem"><li><a href="' + (a.linked ? '#/acts/' + a.linked.eid : '#/bareact/' + a.id + '/act') + '"><span class="n"><b>The Act</b> (' + (a.text && a.text.grade === 'held' ? 'section-wise text' : 'bare Act, fully updated') + ')</span>' + (a.ready ? baChip(a.text && a.text.grade === 'held') : '<span class="bc soon">Coming soon</span>') + '</a></li></ul></div>'
    + a.groups.map((g) => '<div class="card bgrp" data-k="' + g.kind + '"><h2>' + esc(g.label) + ' <span class="mute">' + baNum(g.count) + '</span></h2>'
      + (g.count > 100 ? '<div class="bq"><select data-y aria-label="Year"><option value="">All years</option>' + g.years.map((y) => '<option value="' + y[0] + '">' + (y[0] === 'n' ? 'Undated' : y[0]) + ' (' + y[1] + ')</option>').join('') + '</select><input data-q type="search" placeholder="Filter by title" style="flex:1;min-width:8rem"></div>' : '')
      + '<ul class="bl" data-l>' + g.items.map(it).join('') + '</ul>'
      + (g.count > 100 ? '<div class="bq" style="justify-content:space-between"><button class="btn sm ghost" data-pv type="button" disabled>Previous</button><span class="mute" data-pn>Page 1 of ' + Math.ceil(g.count / 100) + '</span><button class="btn sm ghost" data-nx type="button">Next</button></div>' : '') + '</div>').join('')
    + (a.groups.length ? '<p class="mute">Lists show titles and dates. Text is published here as each item is verified; a list may not include the very latest issues.</p>' : '<div class="card"><span class="mute">Rules, notifications and circulars for this Act will be listed here.</span></div>')
    + (a.repeals_count ? '<div class="card" id="baRp"><h2 style="font-size:1rem;margin:0 0 .4rem">' + (/repealing|amending/i.test(a.name) ? 'Acts repealed by this Act' : 'Acts repealed and replaced by this Act') + ' (' + baNum(a.repeals_count) + ')</h2><div id="baRpB"><span class="mute">Loading...</span></div></div>' : ''));
  if ($('#baLv')) $('#baLv').onclick = async () => { try { await PUT('/api/bare/act/' + a.id + '/live', { on: !!a.off }); toast(a.off ? 'Switched on' : 'Switched off'); go(); } catch (e) { toast(e.message); } };
  // long lists: year filter, title filter and paging come from the server, 100 at a time
  document.querySelectorAll('.bgrp[data-k]').forEach((box) => {
    const k = box.dataset.k, ys = box.querySelector('[data-y]'); if (!ys) return;
    const qi = box.querySelector('[data-q]'), pv = box.querySelector('[data-pv]'), nx = box.querySelector('[data-nx]'), pn = box.querySelector('[data-pn]'), ul = box.querySelector('[data-l]');
    let page = 1, pages = 1, tm = null;
    const load = async () => { try { const r = await GET('/api/bare/act/' + a.id + '/list?kind=' + k + '&year=' + encodeURIComponent(ys.value) + '&q=' + encodeURIComponent(qi.value.trim()) + '&page=' + page); pages = r.pages; page = r.page; ul.innerHTML = r.items.length ? r.items.map(it).join('') : '<li class="mute" style="padding:.6rem">Nothing found.</li>'; pn.textContent = 'Page ' + page + ' of ' + pages + ' (' + baNum(r.total) + ')'; pv.disabled = page <= 1; nx.disabled = page >= pages; } catch (e) { toast(e.message); } };
    ys.onchange = () => { page = 1; load(); }; qi.oninput = () => { clearTimeout(tm); tm = setTimeout(() => { page = 1; load(); }, 300); };
    pv.onclick = () => { page--; load(); box.scrollIntoView(); }; nx.onclick = () => { page++; load(); box.scrollIntoView(); };
  });
  if (a.repeals_count) {
    let rpage = 1;
    const loadR = async () => { try {
      const r = await GET('/api/bare/act/' + a.id + '/repeals?page=' + rpage);
      $('#baRpB').innerHTML = '<table class="btab"><thead><tr><th>Sl.</th><th>Act</th><th>Year</th><th>Act No.</th><th>Repealed from</th></tr></thead><tbody>' + r.items.map((x, n) => '<tr><td>' + ((r.page - 1) * r.per + n + 1) + '</td><td><a href="#/bareact/' + x.id + '">' + esc(x.name) + '</a></td><td>' + (x.year || '') + '</td><td>' + (x.no || '') + '</td><td>' + (x.wef ? baDmy(x.wef) : '<span class="mute">not recorded</span>') + '</td></tr>').join('') + '</tbody></table>'
        + (r.pages > 1 ? '<div class="bq" style="justify-content:space-between;margin-top:.5rem"><button class="btn sm ghost" id="baRpP" type="button"' + (r.page <= 1 ? ' disabled' : '') + '>Previous</button><span class="mute">Page ' + r.page + ' of ' + r.pages + '</span><button class="btn sm ghost" id="baRpN" type="button"' + (r.page >= r.pages ? ' disabled' : '') + '>Next</button></div>' : '');
      const pb = $('#baRpP'), nb = $('#baRpN'); if (pb) pb.onclick = () => { rpage--; loadR(); }; if (nb) nb.onclick = () => { rpage++; loadR(); };
    } catch (e) { $('#baRpB').innerHTML = '<span class="mute">' + esc(e.message) + '</span>'; } };
    loadR();
  }
  // print: the whole list on A4, nothing but the Act, its status and its tables
  $('#baPl').onclick = async () => {
    try {
      toast('Preparing the list...');
      let h = '<h2>' + esc(a.name) + '</h2><p style="text-align:center">' + esc(a.act_no || '') + '</p>';
      if (rp && !rp.future) h += '<div style="border:1.5pt solid #000;padding:6pt;margin:8pt 0"><b>REPEALED</b>' + (rp.wef ? ' with effect from ' + baDmy(rp.wef) : '') + (rp.by && rp.by.length ? '. By ' + rp.by.map((b) => esc(b.name)).join(', ') : '') + '</div>';
      if (a.chain && a.chain.length > 1) h += '<p>' + a.chain.map((c) => esc(c.name)).join(' &rarr; ') + '</p>';
      for (const g of a.groups) {
        let items = [], pgn = 1, tot = 1;
        while (pgn <= tot) { const r = await GET('/api/bare/act/' + a.id + '/list?kind=' + g.kind + '&page=' + pgn); tot = r.pages; items = items.concat(r.items); pgn++; if (pgn > 60) break; }
        h += '<h3>' + esc(g.label) + ' (' + items.length + ')</h3><table style="width:100%;border-collapse:collapse;font-size:10pt">' + items.map((x, n) => '<tr><td style="width:7%;vertical-align:top">' + (n + 1) + '</td><td>' + esc(x.title || 'Untitled') + '</td><td style="width:16%;white-space:nowrap;vertical-align:top">' + (x.dp === 'y' ? esc(x.date) : baDmy(x.date)) + '</td></tr>').join('') + '</table>';
      }
      if (a.repeals_count) {
        let items = [], pgn = 1, tot = 1;
        while (pgn <= tot) { const r = await GET('/api/bare/act/' + a.id + '/repeals?page=' + pgn); tot = r.pages; items = items.concat(r.items); pgn++; if (pgn > 20) break; }
        h += '<h3>Acts repealed by this Act (' + items.length + ')</h3><table style="width:100%;border-collapse:collapse;font-size:10pt">' + items.map((x, n) => '<tr><td style="width:7%">' + (n + 1) + '</td><td>' + esc(x.name) + '</td><td style="width:18%">' + esc(x.act_no) + '</td><td style="width:16%">' + (x.wef ? baDmy(x.wef) : '') + '</td></tr>').join('') + '</table>';
      }
      h += '<p style="font-size:9pt;margin-top:10pt">Text is published in the portal as each item is verified.</p>';
      const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(f);
      const d = f.contentWindow.document; d.open(); d.write('<!doctype html><html><head><meta charset="utf-8"><title>Vakpati</title><style>@page{size:A4;margin:18mm 16mm;@bottom-center{content:counter(page)}}body{font:11pt/1.45 "Bookman Old Style",Georgia,serif}h2,h3{text-align:center}td{border-bottom:.5pt solid #bbb;padding:2pt 3pt}</style></head><body>' + h + '</body></html>'); d.close();
      setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { toast('Printing is not available here.'); } setTimeout(() => f.remove(), 60000); }, 300);
    } catch (e) { toast(e.message); }
  };
}, { office: true });

route(/^\/bareact\/([a-z0-9._-]+)\/([a-z0-9._-]+)$/, async ([id, nid]) => {
  view(BA_CSS + '<div class="card"><span class="mute">Loading...</span></div>');
  let n; try { n = await GET('/api/bare/act/' + id + '/node/' + nid); } catch (e) { view(BA_CSS + '<div class="card"><p>' + esc(e.message) + '</p><a class="btn ghost" href="#/bareact/' + id + '">Back</a></div>'); return; }
  const head = '<div class="row sp"><h1 style="font-size:1.15rem">' + esc(n.node.title) + '</h1><a class="btn ghost" href="#/bareact/' + id + '">' + esc(n.act.name) + '</a></div>';
  if (n.soon && n.linked) { location.replace('#/acts/' + n.linked.eid); return; }   // 79za: the text of this Act is in the statutes database: open it there
  if (n.soon) { view(BA_CSS + head + baSoon('This will open here as soon as it is finished and checked against the official text.')); return; }
  const T = n.toc, M = n.meta, want = new URLSearchParams(location.hash.split('?')[1] || '').get('s');
  let cur = Math.max(0, T.findIndex((t) => String(t.num).toLowerCase() === String(want || '').toLowerCase()));
  view(BA_CSS + head + '<div class="card">' + (M.grade === 'held' ? '<div class="bblue">' + esc(baLabel(M)) + '</div>' : '<div class="bq"><span class="mute">' + esc(baLabel(M)) + (M.as_on ? ' Text as on ' + esc(baDmy(M.as_on)) + '.' : '') + (M.edition ? ' &middot; ' + esc(M.edition) : '') + '</span></div>')
    + (M.stale ? '<div class="bwarn">This text was last checked on ' + esc(M.verified_through) + '. A newer amendment may not be in it yet.</div>' : '')
    + '<div class="bq" style="margin-top:.4rem"><button class="btn sm ghost" id="baT" type="button">Contents (' + T.length + ')</button><button class="btn sm ghost" id="baPs" type="button">Print this section</button><button class="btn sm ghost" id="baPa" type="button">Print all</button><button class="btn sm" id="baBk" type="button">Bare Act book (PDF)</button></div><div id="baTc" class="btoc" style="display:none"></div></div>'
    + '<div class="card" id="baS"></div><div class="bq" style="justify-content:space-between"><button class="btn ghost" id="baP" type="button">Previous</button><button class="btn ghost" id="baN" type="button">Next</button></div>');
  const lab = (t) => (/^\d/.test(String(t.num)) ? 'Section ' : '') + t.num + (t.heading ? ' - ' + t.heading : '');
  $('#baTc').innerHTML = T.map((t, i) => '<a href="#" data-i="' + i + '">' + (t.part ? '<span class="mute">' + esc(t.part) + '</span><br>' : '') + esc(lab(t)) + '</a>').join('');
  let last = null;
  const secHtml = (s) => '<h2 style="font-size:1.05rem;margin:0 0 .4rem">' + esc((/^\d/.test(String(s.num)) ? 'Section ' : '') + s.num + (s.heading ? '. ' + s.heading : '')) + '</h2>'
    + (s.status && s.status !== 'in_force' ? '<div class="bwarn">' + (s.status === 'not_yet_in_force' ? 'Not yet in force' + (s.in_force_from ? ' (from ' + esc(s.in_force_from) + ')' : '') : s.status === 'omitted' ? 'Omitted' : 'Substituted') + '</div>' : '')
    + '<div class="bsec">' + esc(s.text) + '</div>'
    + (s.notes && s.notes.length ? '<div class="bnote">' + s.notes.map((x) => '<p style="margin:.25rem 0"><sup>' + esc(x.n) + '</sup> ' + esc(x.text) + (x.status === 'not_yet_in_force' ? ' <b>(not yet in force)</b>' : '') + '</p>').join('') + '</div>' : '');
  const show = async (i) => {
    cur = Math.min(Math.max(0, i), T.length - 1); $('#baS').innerHTML = '<span class="mute">Loading...</span>';
    try { last = await GET('/api/bare/act/' + id + '/node/' + nid + '/section?num=' + encodeURIComponent(T[cur].num)); $('#baS').innerHTML = secHtml(last); window.scrollTo(0, 0); }
    catch (e) { $('#baS').innerHTML = '<p>' + esc(e.message) + '</p>'; }
    $('#baP').disabled = cur === 0; $('#baN').disabled = cur === T.length - 1;
  };
  $('#baT').onclick = () => { const b = $('#baTc'); b.style.display = b.style.display === 'none' ? '' : 'none'; };
  $('#baTc').onclick = (e) => { const x = e.target.closest('[data-i]'); if (!x) return; e.preventDefault(); $('#baTc').style.display = 'none'; show(+x.dataset.i); };
  $('#baP').onclick = () => show(cur - 1); $('#baN').onclick = () => show(cur + 1);
  // printing: one section, or everything, or the book (cover, contents, then the text); done in a hidden frame so no pop-up is blocked
  const PCSS = '@page{size:A5;margin:16mm 14mm 18mm;@bottom-center{content:counter(page)}}body{font:11pt/1.5 "Bookman Old Style",Georgia,serif;text-align:justify}h1,h2,h3{text-align:center}h3{font-size:11pt;text-align:left;margin:1.2em 0 .3em}.t{white-space:pre-wrap}.f{font-size:9pt;border-top:1px solid #999;margin-top:.4em;padding-top:.2em}.cv{height:170mm;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;page-break-after:always}.cv h1{font-size:22pt}.pb{page-break-after:always}';
  const sx = (s) => '<h3>' + esc((/^\d/.test(String(s.num)) ? 'Section ' : '') + s.num + (s.heading ? '. ' + s.heading : '')) + '</h3><div class="t">' + esc(s.text) + '</div>' + ((s.notes || []).length ? '<div class="f">' + s.notes.map((x) => '<div>' + esc(x.n) + ' ' + esc(x.text) + '</div>').join('') + '</div>' : '');
  const printDoc = (body) => {
    const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(f);
    const d = f.contentWindow.document; d.open(); d.write('<!doctype html><html><head><meta charset="utf-8"><title>Vakpati</title><style>' + PCSS + '</style></head><body>' + body + '</body></html>'); d.close();
    setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { toast('Printing is not available here.'); } setTimeout(() => f.remove(), 60000); }, 300);
  };
  $('#baPs').onclick = () => { if (last) printDoc('<h2>' + esc(n.node.title) + '</h2>' + sx(last)); };
  const whole = async () => GET('/api/bare/act/' + id + '/node/' + nid + '/all');
  $('#baPa').onclick = async () => { try { const w = await whole(); printDoc('<h2>' + esc(w.title) + '</h2>' + w.sections.map(sx).join('')); } catch (e) { toast(e.message); } };
  $('#baBk').onclick = async () => {
    try {
      const w = await whole();
      printDoc('<div class="cv"><div style="letter-spacing:.2em;font-size:10pt">VAKPATI</div><h1>' + esc(w.title) + '</h1><div>' + esc(w.meta.grade === 'held' ? baLabel(w.meta) : 'Bare Act, updated up to ' + baDmy(w.meta.verified_through || '')) + '</div><div style="margin-top:2.4em">Raja Satyajit Banerjee</div><div style="font-size:10pt">Advocate</div></div><div class="pb"></div>'
        + '<h2>Contents</h2><div class="pb">' + w.sections.map((s) => '<div>' + esc((/^\d/.test(String(s.num)) ? 'Section ' : '') + s.num + (s.heading ? '. ' + s.heading : '')) + '</div>').join('') + '</div>' + w.sections.map(sx).join(''));
    } catch (e) { toast(e.message); }
  };
  show(cur);
}, { office: true });
