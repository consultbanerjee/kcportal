/* Super Admin: Judgments (firm library) - search and add. The firm pages are not loaded for Super Admin, so this page lives here (release 75l). */
route(/^\/judgments$/, async () => {
  view('<div class="row sp"><h1>Judgments</h1><button class="btn" id="add">Add judgment</button></div><div class="card"><input id="q" placeholder="Search words, case number, judge, subject" style="width:100%"><div id="res" style="margin-top:.6rem"></div></div>');
  const draw = async () => {
    let rows = [];
    try { rows = await GET('/api/judgments' + qs({ q: $('#q').value.trim() })); } catch (e) { $('#res').innerHTML = '<p>' + esc(e.message) + '</p>'; return; }
    $('#res').innerHTML = rows.length ? '<ul class="list">' + rows.map((j) => '<li><span><b>' + esc(j.title) + '</b><div class="mute">' + esc(j.court) + ' · ' + esc(j.case_no || '') + (j.decided_on ? ' · ' + dt(j.decided_on) : '') + '</div></span>' + (j.subject ? pill(j.subject) : '') + '</li>').join('') + '</ul>' : '<p class="mute">Nothing found.</p>';
  };
  let tm; $('#q').oninput = () => { clearTimeout(tm); tm = setTimeout(draw, 300); };
  draw();
  $('#add').onclick = () => ask('Add judgment', [{ name: 'court', label: 'Court', required: true, ph: 'Supreme Court of India' }, { name: 'title', label: 'Case title', required: true, ph: 'A v. B' }, { name: 'case_no', label: 'Case number' }, { name: 'judge', label: 'Judge(s)' }, { name: 'decided_on', label: 'Date of judgment', type: 'date' }, { name: 'citation', label: 'Citation' }, { name: 'subject', label: 'Subject' }, { name: 'summary', label: 'Headnote / key holdings / notes', type: 'textarea' }, { name: 'source_url', label: 'Link to the official judgment', type: 'url' }], 'Save', async (v) => { await POST('/api/judgments', v); toast('Saved.'); draw(); }, true);
});
