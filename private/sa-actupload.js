/* Super Admin: Add Acts. Upload a Central Act PDF; the portal reads it, finds the Act, publishes it, copies the files to Drive and clears its own copy (owner order 18.12.2026). */
route(/^\/actupload$/, async () => {
  if (!ME || ME.role !== 'superadmin') { location.hash = '#/'; return; }
  view('<div class="row sp"><h1>Add Acts</h1><a class="btn ghost" href="#/actamend">Acts keep-updated</a></div>'
    + '<div class="card"><p class="mute" style="margin-top:0">Choose one or more Central Act PDFs (English, text PDFs). Each file is read, matched to the Central register by Act number, year and title, split into sections, added to Bare Acts, copied to Google Drive and then removed from the server. Anything doubtful is held here with the reason, and nothing already in the library is replaced until you press Publish and replace.</p>'
    + '<input type="file" id="auf" accept="application/pdf,.pdf" multiple> <button class="btn" id="aub">Upload</button> <span class="mute" id="aum"></span></div>'
    + '<div class="card"><div class="row sp"><h3 style="margin:0">Bare Acts library</h3><a class="btn sm ghost" href="#/bareact">Open Bare Acts</a></div><div id="aubx"><span class="mute">Loading...</span></div></div>'
    + '<div class="card"><div class="row sp"><h3 style="margin:0">Uploads</h3><span class="mute" id="auh"></span></div><div id="aul" style="overflow-x:auto"><span class="mute">Loading...</span></div></div>');
  // 79y: what is open in the library, what is waiting, and one button that publishes every text that passed all the checks (as held text)
  const box = async () => {
    let S, D; try { S = await GET('/api/bare/state'); D = await GET('/api/actsplit/list'); } catch (e) { $('#aubx').innerHTML = '<p>' + esc(e.message) + '</p>'; return; }
    const by = D.by_status || {}, wait = by['draft-auto-pass'] || 0, flag = by['draft-flagged'] || 0, rev = by.reviewed || 0;
    const cell = (n, l) => '<div style="min-width:7.5rem"><div style="font-size:1.4rem;font-weight:600">' + Number(n || 0).toLocaleString('en-IN') + '</div><div class="mute">' + l + '</div></div>';
    $('#aubx').innerHTML = '<div style="display:flex;gap:1rem;flex-wrap:wrap;margin:.5rem 0">' + cell(S.verified_acts, 'Verified') + cell(S.held_acts, 'Open (update check pending)') + cell(wait, 'Passed, waiting to publish') + cell(flag + rev, 'Held for review') + cell(S.off_acts, 'Switched off') + '</div>'
      + '<button class="btn" id="aupb" type="button"' + (wait ? '' : ' disabled') + '>Publish all that passed</button> <span class="mute" id="aupm">' + (wait ? 'They open section-wise with the label "Text as on (date). Update check pending." A verified text is never replaced.' : 'Nothing is waiting.') + '</span>';
    const b = $('#aupb'); if (b) b.onclick = async () => {
      if (!confirm('Publish ' + wait + ' Act(s) that passed every check?')) return;
      b.disabled = true; $('#aupm').textContent = 'Working...';
      try { const r = await POST('/api/actsplit/publish-batch', {}); toast(r.published + ' published' + (r.skipped_count ? ', ' + r.skipped_count + ' skipped' : '') + (r.failed.length ? ', ' + r.failed.length + ' failed' : '')); if (r.skipped_count || r.failed.length) alert(r.skipped.concat(r.failed).slice(0, 25).map((x) => x.short + ': ' + x.why).join('\n')); } catch (e) { alert(e.message); }
      box();
    };
  };
  box();
  const LAB = { queued: 'Waiting', processing: 'Working', published: 'Published', published_whole: 'Published (full text)', needs_match: 'Choose the Act', needs_review: 'Held for you', needs_ocr: 'Text not clear', failed: 'Failed', amend_review: 'Needs your approval', amended: 'Amended', manual: 'Do by hand' };
  const DR = { ok: 'Copied to Drive', pending: 'Drive copy waiting', failed: 'Drive copy failed' };
  let busy = true;
  const draw = async () => {
    let r; try { r = await GET('/api/actupload/list'); } catch (e) { $('#aul').innerHTML = '<p>' + esc(e.message) + '</p>'; return; }
    busy = r.jobs.some((j) => ['queued', 'processing'].includes(j.status) || j.drive_state === 'pending');
    $('#auh').textContent = r.held_mb ? r.held_mb + ' MB held on the server' : '';
    if (!r.jobs.length) { $('#aul').innerHTML = '<span class="mute">Nothing uploaded yet.</span>'; return; }
    $('#aul').innerHTML = '<table class="tbl"><thead><tr><th>File</th><th>Act</th><th>Status</th><th>Steps</th><th></th></tr></thead><tbody>' + r.jobs.map((j) => {
      const cands = (j.candidates || []).length ? '<div style="margin-top:.3rem"><select data-pick="' + j.id + '"><option value="">Choose the Act</option>' + j.candidates.map((c) => '<option value="' + esc(c.id) + '">' + esc(c.name) + (c.no ? ' (No. ' + c.no + ')' : '') + '</option>').join('') + '</select> <button class="btn sm" data-as="' + j.id + '">Use this Act</button></div>' : '';
      const manual = j.status === 'needs_match' && !(j.candidates || []).length ? '<div style="margin-top:.3rem"><input data-man="' + j.id + '" placeholder="Register id, e.g. c2019-29" style="width:11rem"> <button class="btn sm" data-as2="' + j.id + '">Use this Act</button></div>' : '';
      const am = j.status === 'amend_review' && j.amend ? (() => { const A = j.amend;
        const rows = (A.changes || []).map((c) => '<tr><td>' + c.id + '</td><td>' + (c.ok ? '<input type="checkbox" data-sk="' + j.id + '" value="' + c.id + '" checked>' : '<span class="mute">by hand</span>') + '</td><td>' + esc(c.op.replace(/_/g, ' ')) + (c.section ? ' of section ' + esc(c.section) : '') + (c.why ? '<div class="mute">' + esc(c.why) + '</div>' : '')
          + (c.ok ? '<details><summary>show</summary>' + (c.find ? '<div><b>Words:</b> ' + esc(c.find) + (c.repl ? ' &rarr; ' + esc(c.repl) : '') + '</div>' : '') + '<div class="mute" style="white-space:pre-wrap;max-height:10rem;overflow:auto"><b>Now:</b> ' + esc(c.before || '(new section)') + '</div><div style="white-space:pre-wrap;max-height:10rem;overflow:auto"><b>After:</b> ' + esc(c.after || '') + '</div></details>' : '') + '</td></tr>').join('');
        return '<details open style="margin-top:.4rem"><summary><b>Review ' + (A.changes || []).length + ' change(s) to ' + esc(A.target.name) + '</b></summary>' + (A.comm ? '<p style="color:#b3261e">This Amendment Act comes into force by a separate notification or on different dates. Check the commencement before approving.</p><label><input type="checkbox" data-cm="' + j.id + '"> I have checked the commencement</label>' : '') + '<table class="tbl"><tbody>' + rows + '</tbody></table><button class="btn sm" data-ap="' + j.id + '">Approve and apply ticked changes</button> <span class="mute">One approval; the earlier text is kept as a backup. Changes marked by hand are not applied.</span></details>'; })() : '';
      const act = j.status === 'needs_review' ? ' <button class="btn sm" data-pub="' + j.id + '">Publish and replace</button>' : '';
      const retry = ['failed', 'needs_ocr'].includes(j.status) || j.drive_state === 'pending' || j.drive_state === 'failed' ? ' <button class="btn sm ghost" data-rt="' + j.id + '">Try again</button>' : '';
      return '<tr><td>' + esc(j.name || '') + '<div class="mute">' + (j.pages ? j.pages + ' pages' : '') + '</div></td><td>' + esc(j.title || '') + (j.act_id ? '<div class="mute">' + esc(j.act_id) + '</div>' : '') + '</td><td><b>' + esc(LAB[j.status] || j.status) + '</b>' + (j.drive_state && ['published', 'published_whole', 'amended'].includes(j.status) ? '<div class="mute">' + esc(DR[j.drive_state] || '') + '</div>' : '') + (j.note ? '<div class="mute">' + esc(j.note) + '</div>' : '') + cands + manual + am + '</td>'
        + '<td><details><summary>' + (j.steps || []).length + ' steps</summary><ul style="margin:.3rem 0;padding-left:1rem">' + (j.steps || []).map((s) => '<li class="mute">' + esc(s.t) + ' ' + esc(s.s) + '</li>').join('') + '</ul></details></td><td style="white-space:nowrap">' + act + retry + ' <button class="btn sm ghost" data-rm="' + j.id + '">Remove</button></td></tr>';
    }).join('') + '</tbody></table>';
    const run = async (fn) => { try { await fn(); } catch (e) { alert(e.message); } draw(); };
    document.querySelectorAll('#aul [data-as]').forEach((b) => { b.onclick = () => { const v = document.querySelector('[data-pick="' + b.dataset.as + '"]').value; if (!v) return; b.disabled = true; run(() => POST('/api/actupload/' + b.dataset.as + '/assign', { act_id: v })); }; });
    document.querySelectorAll('#aul [data-as2]').forEach((b) => { b.onclick = () => { const v = document.querySelector('[data-man="' + b.dataset.as2 + '"]').value.trim(); if (!v) return; b.disabled = true; run(() => POST('/api/actupload/' + b.dataset.as2 + '/assign', { act_id: v })); }; });
    document.querySelectorAll('#aul [data-pub]').forEach((b) => { b.onclick = () => { if (!confirm('Publish this text and replace what the library has for this Act? The earlier text is kept as a backup.')) return; b.disabled = true; run(() => POST('/api/actupload/' + b.dataset.pub + '/publish', { verified_through: new Date(Date.now() + 19800000).toISOString().slice(0, 10) })); }; });
    document.querySelectorAll('#aul [data-ap]').forEach((b) => { b.onclick = () => { const id = b.dataset.ap, skip = Array.from(document.querySelectorAll('[data-sk="' + id + '"]')).filter((x) => !x.checked).map((x) => +x.value), cm = document.querySelector('[data-cm="' + id + '"]'); if (!confirm('Apply the ticked changes to the Act text now? The earlier text is kept as a backup.')) return; b.disabled = true; run(() => POST('/api/actupload/' + id + '/amend-approve', { skip, commencement_checked: cm ? cm.checked : false })); }; });
    document.querySelectorAll('#aul [data-rt]').forEach((b) => { b.onclick = () => { b.disabled = true; run(() => POST('/api/actupload/' + b.dataset.rt + '/retry', {})); }; });
    document.querySelectorAll('#aul [data-rm]').forEach((b) => { b.onclick = () => { if (!confirm('Remove this upload and any file held for it?')) return; run(async () => { const x = await fetch('/api/actupload/' + b.dataset.rm, { method: 'DELETE', credentials: 'same-origin', headers: { 'X-Requested-With': 'kcportal' } }); if (!x.ok) throw new Error((await x.json().catch(() => ({}))).error || 'Not removed.'); }); }; });
  };
  $('#aub').onclick = async () => {
    const fs = Array.from($('#auf').files || []); if (!fs.length) { $('#aum').textContent = 'Choose a PDF first.'; return; }
    $('#aub').disabled = true;
    for (let i = 0; i < fs.length; i++) {
      $('#aum').textContent = 'Uploading ' + (i + 1) + ' of ' + fs.length + ': ' + fs[i].name;
      try {
        const x = await fetch('/api/actupload/up', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/pdf', 'X-Requested-With': 'kcportal', 'X-Filename': fs[i].name }, body: fs[i] });
        const j = await x.json().catch(() => ({}));
        if (!x.ok) { alert(fs[i].name + ': ' + (j.error || 'Not accepted.')); } else if (j.duplicate) { alert(fs[i].name + ' was already uploaded.'); }
      } catch (e) { alert(fs[i].name + ': ' + e.message); }
      draw();
    }
    $('#aub').disabled = false; $('#aum').textContent = 'Done. The portal is working on them; this list refreshes by itself.'; $('#auf').value = '';
  };
  draw();
  const tm = setInterval(() => { if (!/^#\/actupload/.test(location.hash)) { clearInterval(tm); return; } if (busy) draw(); }, 6000);
});
