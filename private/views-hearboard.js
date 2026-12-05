/* ===== Hearing board: cases grouped by next hearing date ===== */
route(/^\/hearings$/, async () => {
  const rows = await GET('/api/hearings/board');
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const add = (n) => { const d = new Date(t0); d.setDate(d.getDate() + n); return iso(d); };
  const today = iso(t0), tom = add(1), wk = add(7), mo = add(31);
  const G = [['Overdue / date passed', []], ['Today', []], ['Tomorrow', []], ['Next 7 days', []], ['Next 30 days', []], ['Later', []], ['No next date', []]];
  rows.forEach((r) => {
    const d = r.next_date;
    const i = !d ? 6 : d < today ? 0 : d === today ? 1 : d === tom ? 2 : d <= wk ? 3 : d <= mo ? 4 : 5;
    G[i][1].push(r);
  });
  G.forEach((g) => g[1].sort((a, b) => String(a.next_date || '9').localeCompare(String(b.next_date || '9'))));
  const dt = (d) => (d ? d.split('-').reverse().join('-') : '—');
  view('<div class="row sp"><h1>Hearing board</h1><span class="mute">' + rows.length + ' open cases</span></div>' + G.filter((g) => g[1].length).map((g) => '<div class="card"><h2>' + g[0] + ' <span class="mute">' + g[1].length + '</span></h2><ul class="list">' + g[1].map((r) => '<li><span><b><a href="#/matter/' + r.id + '">' + esc(r.title) + '</a></b><div class="mute">' + esc([r.file_no, r.case_no, r.forum, r.client].filter(Boolean).join(' · ')) + (r.purpose ? ' · ' + esc(r.purpose) : '') + '</div></span><span>' + dt(r.next_date) + '</span></li>').join('') + '</ul></div>').join('') + (rows.length ? '' : '<div class="card"><p class="mute">No open cases.</p></div>'));
}, { office: true });
