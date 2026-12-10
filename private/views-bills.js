/* ===== Books > Bills: every Bill in Parliament, newest first, linked to the Act it amends or became (owner 11.12.2026) ===== */
const BILL_ST = (s) => { const t = String(s || ''); const red = /lapsed|withdrawn|negatived|removed/i.test(t), green = /assent|passed/i.test(t); return '<span class="mute" style="' + (red ? 'color:#b00020' : green ? 'color:#1b5e20' : '') + '">' + esc(t || 'Pending') + '</span>'; };
const billDate = (s) => (s ? String(s).split('-').reverse().join('.') : '');

route(/^\/bills$/, async () => {
  const P = new URLSearchParams(location.hash.split('?')[1] || '');
  const q = P.get('q') || '', house = P.get('house') || '', status = P.get('status') || '', year = P.get('year') || '', full = P.get('full') === '1', act = P.get('act') || '';
  const off = Math.max(0, +P.get('o') || 0);
  view('<div class="row sp"><h1>Bills</h1><span><a class="btn ghost" href="#/acts">Central Acts</a> <a class="btn ghost" href="#/books">Books</a></span></div>'
    + '<div class="card"><form id="biF" class="row" style="flex-wrap:wrap;gap:.5rem"><input name="q" placeholder="Search a Bill by name, e.g. Arbitration" value="' + esc(q) + '" style="flex:1;min-width:240px;max-width:460px">'
    + '<label class="row" style="gap:.3rem"><input type="checkbox" name="full"' + (full ? ' checked' : '') + '> search inside the text</label>'
    + '<select name="house"><option value="">Both Houses</option><option' + (house === 'Lok Sabha' ? ' selected' : '') + '>Lok Sabha</option><option' + (house === 'Rajya Sabha' ? ' selected' : '') + '>Rajya Sabha</option></select>'
    + '<select name="status" id="biS"><option value="">Any status</option></select><select name="year" id="biY"><option value="">Any year</option></select><button class="btn">Search</button></form>'
    + '<p class="mute" style="margin:.4rem 0 0">Bills of Parliament by date of introduction, newest first, with their status and the Act each one amends or became. The text is added clause by clause as it is collected.</p></div>'
    + '<div class="card" id="biL"><span class="mute">Loading...</span></div>');
  const F = $('#biF');
  F.onsubmit = (e) => { e.preventDefault(); const s = new URLSearchParams(); for (const k of ['q', 'house', 'status', 'year']) { const v = (F[k].value || '').trim(); if (v) s.set(k, v); } if (F.full.checked) s.set('full', '1'); if (act) s.set('act', act); location.hash = '#/bills' + (String(s) ? '?' + s : ''); };
  let r; try { r = await GET('/api/bills?' + new URLSearchParams({ q, house, status, year, full: full ? '1' : '', act, offset: off, limit: 50, facets: '1' })); } catch (e) { $('#biL').innerHTML = '<span class="mute">' + esc(e.message) + '</span>'; return; }
  const fc = r.facets || {};
  $('#biS').innerHTML = '<option value="">Any status</option>' + (fc.status || []).filter((x) => x.v).map((x) => '<option' + (x.v === status ? ' selected' : '') + '>' + esc(x.v) + '</option>').join('');
  $('#biY').innerHTML = '<option value="">Any year</option>' + (fc.years || []).filter((x) => x.v).map((x) => '<option' + (x.v === year ? ' selected' : '') + '>' + esc(x.v) + '</option>').join('');
  if (!r.ready) { $('#biL').innerHTML = '<p class="mute">The list of Bills is being collected. Please look again shortly.</p>'; return; }
  const B = r.bills || []; const page = (o) => { const s = new URLSearchParams(P); s.set('o', o); return '#/bills?' + s; };
  $('#biL').innerHTML = '<p class="mute">' + r.total.toLocaleString('en-IN') + ' Bill' + (r.total === 1 ? '' : 's') + (act ? ' on this Act' : '') + '</p>'
    + (B.length ? '<table class="tbl"><thead><tr><th>Introduced</th><th>Bill</th><th>House</th><th>Ministry</th><th>Status</th><th>Act</th></tr></thead><tbody>'
      + B.map((b) => '<tr><td style="white-space:nowrap">' + billDate(b.introduced) + '</td><td><a href="#/bills/' + b.id + '"><b>' + esc(b.title) + '</b></a><div class="mute" style="font-size:.85em">Bill No. ' + esc(b.no || '') + (b.year ? ' of ' + b.year : '') + (b.type ? ' · ' + esc(b.type) : '') + (b.text ? ' · text' : '') + '</div></td>'
        + '<td>' + esc(b.house || '') + '</td><td>' + esc(b.ministry || '') + '</td><td>' + BILL_ST(b.status) + '</td><td>'
        + (b.became_act ? '<a href="#/acts/' + b.became_act + '">Act ' + esc(b.act_no || '') + (b.act_year ? '/' + b.act_year : '') + '</a>' : (b.act_no ? 'Act ' + esc(b.act_no) + '/' + (b.act_year || '') : ''))
        + (b.amends_act ? '<div><a class="mute" href="#/acts/' + b.amends_act + '">amends</a></div>' : '') + '</td></tr>').join('') + '</tbody></table>'
      + '<div class="row sp" style="margin-top:.6rem">' + (off > 0 ? '<a class="btn sm ghost" href="' + page(Math.max(0, off - 50)) + '">Newer</a>' : '<span></span>') + (off + 50 < r.total ? '<a class="btn sm ghost" href="' + page(off + 50) + '">Older</a>' : '') + '</div>'
      : '<p>No Bill found.</p>');
}, { office: true });

route(/^\/bills\/(\d+)$/, async ([id]) => {
  view('<div class="card"><span class="mute">Loading...</span></div>');
  let r; try { r = await GET('/api/bills/' + id); } catch (e) { view('<div class="card"><p>' + esc(e.message) + '</p><a class="btn ghost" href="#/bills">Bills</a></div>'); return; }
  const b = r.bill, parts = r.parts || [];
  const rows = [['Bill No.', b.bill_no ? b.bill_no + (b.year ? ' of ' + b.year : '') : ''], ['Introduced in', b.house], ['Date of introduction', billDate(b.introduced_on)], ['Ministry', b.ministry], ['Type', [b.bill_type, b.category].filter(Boolean).join(' - ')],
    ['Referred to Committee', billDate(b.committee_ref)], ['Committee report', billDate(b.report_on)], ['Passed by Lok Sabha', billDate(b.passed_ls)], ['Passed by Rajya Sabha', billDate(b.passed_rs)], ['Assent', billDate(b.assented_on)],
    ['Act', b.act_no ? 'Act No. ' + b.act_no + ' of ' + (b.act_year || '') : ''], ['Status', b.status]].filter((x) => x[1]);
  const pv = (() => { try { return JSON.parse(localStorage.getItem('vk_billopt') || '{}'); } catch (e) { return {}; } })();
  view('<div class="row sp"><h1>' + esc(b.title) + '</h1><a class="btn ghost" href="#/bills">Bills</a></div>'
    + '<div class="card"><table class="tbl">' + rows.map((x) => '<tr><td style="width:30%"><b>' + esc(x[0]) + '</b></td><td>' + esc(x[1]) + '</td></tr>').join('') + '</table>'
    + '<div class="row" style="gap:.5rem;margin-top:.6rem;flex-wrap:wrap">' + (b.became_act_id ? '<a class="btn sm" href="#/acts/' + b.became_act_id + '">The Act</a>' : '') + (b.amends_act_id ? '<a class="btn sm ghost" href="#/acts/' + b.amends_act_id + '">Act it amends</a> <a class="btn sm ghost" href="#/bills?act=' + b.amends_act_id + '">Other Bills on that Act</a>' : '')
    + '<span class="row" style="gap:.3rem">Font <select id="bpS">' + [10, 11, 12, 13, 14].map((n) => '<option' + (n === (+pv.size || 12) ? ' selected' : '') + '>' + n + '</option>').join('') + '</select> Line gap <select id="bpL">' + [1.15, 1.42, 1.5, 2].map((n) => '<option' + (n === (+pv.lh || 1.42) ? ' selected' : '') + '>' + n + '</option>').join('') + '</select>'
    + '<button class="btn sm" id="bpP" type="button">Print</button></span></div></div>'
    + '<div class="card">' + (parts.length ? parts.map((p) => p.kind === 'clause' ? '<div style="margin:0 0 .6rem"><b>' + esc(p.no) + '.</b> <span style="white-space:pre-wrap">' + esc(p.body.replace(/^\d{1,3}[A-Z]?\.\s*/, '')) + '</span></div>'
      : '<div style="margin:.8rem 0"><h3 style="margin:.2rem 0">' + esc(p.heading || (p.kind === 'preamble' ? '' : 'Text')) + '</h3><div style="white-space:pre-wrap">' + esc(p.kind === 'preamble' ? p.body : p.body.replace(/^[^\n]*\n/, '')) + '</div></div>').join('')
      : '<p class="mute">The text of this Bill is being collected and will appear here clause by clause.</p>') + '</div>');
  $('#bpP').onclick = () => { const size = $('#bpS').value, lh = $('#bpL').value; try { localStorage.setItem('vk_billopt', JSON.stringify({ size, lh })); } catch (e) { /* ignore */ }
    const w = window.open('/api/bills/' + id + '/print?size=' + size + '&lh=' + lh, '_blank'); if (w) w.addEventListener('load', () => { try { w.print(); } catch (e) { /* ignore */ } }); };
}, { office: true });
