/* ===== Statutes by subject (Books) ===== */
route(/^\/statutes(?:\/(.+))?$/, async ([sub]) => {
  const cat = await GET('/api/statutes/catalog');
  const subs = Object.keys(cat).sort();
  const cur = sub ? decodeURIComponent(sub) : subs[0];
  const COLS = ['Act', 'Rule', 'Regulation', 'Notification', 'Circular', 'Bye Law', 'Text Book', 'Commentaries', 'Others'];
  const link = (c, t) => {
    const q = encodeURIComponent(t);
    if (c === 'Text Book' || c === 'Commentaries') return 'https://www.google.com/search?q=' + q + '+book';
    if (c === 'Act') return 'https://www.indiacode.nic.in/handle/123456789/1362/simple-search?query=' + q;
    return 'https://www.google.com/search?q=' + q + '+latest+pdf';
  };
  const d = cat[cur] || {};
  const n = COLS.reduce((a, c) => a + (d[c] || []).length, 0);
  const rows = Math.max(1, ...COLS.map((c) => (d[c] || []).length));
  let body = '';
  for (let i = 0; i < rows; i++) body += '<tr>' + COLS.map((c) => { const t = (d[c] || [])[i]; return '<td>' + (t ? '<a target="_blank" rel="noopener" href="' + link(c, t) + '">' + esc(t) + '</a>' : '') + '</td>'; }).join('') + '</tr>';
  view('<div class="stw"><div class="row sp"><h2>Books › ' + esc(cur) + ' › Statutes</h2><select id="stsel">' + subs.map((s) => '<option' + (s === cur ? ' selected' : '') + '>' + esc(s) + '</option>').join('') + '</select></div><p class="mute">' + n + ' items listed. The index spreadsheet is saved in Folders › Firm files › Books › this subject. Links open the official source search; filed PDFs are added as they are verified.</p><div class="stsc"><table class="tbl stt"><tr>' + COLS.map((c) => '<th>' + c + ' · ' + (d[c] || []).length + '</th>').join('') + '</tr>' + body + '</table></div></div>');
  $('#stsel').onchange = (e) => { location.hash = '#/statutes/' + encodeURIComponent(e.target.value); };
});
