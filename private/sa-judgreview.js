'use strict';
/* ===== Super Admin: Judgment review (79q) - held-for-review list (flagged, never hidden), review engine order, Ask mode; and the Benchmark questions editor ===== */
const jrAt = (t) => { const ms = Date.parse(String(t || '').includes('T') ? t : String(t || '').replace(' ', 'T') + 'Z'); return ms ? new Date(ms).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + ' IST' : '—'; };
const jrAll = (sel) => [...document.querySelectorAll(sel)];
const jrOne = (sel) => document.querySelector(sel);
const jrChecks = (s) => String(s || '').split(',').filter(Boolean).map((c) => pill(c.replace(/_/g, ' '), 'warn')).join(' ') || '<span class="mute">check not named</span>';
const jrErr = (head, e) => view(`${head}<div class="card"><p class="err">${esc(e && e.message ? e.message : 'not reachable')}</p></div>`);

// one held judgment: what failed, open the text, Confirm or Keep held
async function jrItem(id) {
  const head = '<div class="row sp"><h1 style="margin:0">Held for review</h1><a class="btn sm ghost" href="#/review">‹ Back to the list</a></div>';
  view(head + '<p class="mute">Loading…</p>');
  let r; try { r = await GET('/api/judgheld/' + encodeURIComponent(id)); } catch (e) { return jrErr(head, e); }
  const h = r.item, lg = r.ledger;
  view(`${head}
    <div class="card"><h2 style="margin-top:0">${esc(h.title || h.doc_id)}</h2>
      <p>${h.status === 'held' ? pill('held for review', 'warn') : pill('confirmed', 'ok')} <span class="mute">${esc([h.doc_id, h.court, 'flagged ' + jrAt(h.flagged_at), h.times > 1 ? 'reported ' + h.times + ' times' : ''].filter(Boolean).join(' · '))}</span></p>
      <p><b>Failed check:</b> ${jrChecks(h.checks)}</p>
      ${h.note ? `<p class="mute">${esc(h.note)}</p>` : ''}
      ${lg ? `<p class="mute">Ledger: stage ${esc(lg.stage)}${lg.tier ? ', text confidence ' + esc(lg.tier) : ''}, updated ${esc(jrAt(lg.updated_at))}</p>` : ''}
      <p class="mute">Readers still see this judgment${h.status === 'held' ? ', with a small "Under review" mark' : ''}. Its text is never hidden.</p>
      <form id="jrref" class="row" style="gap:.5rem;align-items:flex-end;flex-wrap:wrap"><div><label for="jrrefv">Judgment number in the library</label><input id="jrrefv" name="ref" value="${esc(h.ref || '')}" placeholder="e.g. 12345" inputmode="numeric"></div><button class="btn sm ghost">Save number</button>${r.open ? `<a class="btn sm" href="${esc(r.open)}">Open the judgment</a>` : ''}</form>
      ${r.open ? '' : '<p class="mute">Save the judgment number to open its text from here and to show the mark to readers.</p>'}</div>
    <div class="card"><h2 style="margin-top:0">Your decision</h2>
      ${h.reviewed_at ? `<p class="mute">Last looked at ${esc(jrAt(h.reviewed_at))}${h.reviewed_by_name ? ' by ' + esc(h.reviewed_by_name) : ''}${h.review_note ? ': ' + esc(h.review_note) : ''}</p>` : ''}
      <label for="jrnote">Note (optional)</label><textarea id="jrnote" rows="2" maxlength="300" placeholder="What you checked"></textarea>
      <div class="row" style="gap:.5rem;margin-top:.6rem;flex-wrap:wrap"><button type="button" class="btn" id="jrok">Confirm: text is correct, clear the flag</button><button type="button" class="btn ghost" id="jrkeep">Keep held</button></div></div>`);
  const note = () => (jrOne('#jrnote') ? jrOne('#jrnote').value.trim() : '');
  const act = (what, done) => async () => { try { await POST('/api/judgheld/' + h.id + '/' + what, { note: note() }); toast(done); location.hash = '#/review'; } catch (e) { toast(e.message || 'Could not save', true); } };
  if (jrOne('#jrok')) jrOne('#jrok').onclick = act('confirm', 'Confirmed. The flag is cleared.');
  if (jrOne('#jrkeep')) jrOne('#jrkeep').onclick = act('keep', 'Kept in the held list.');
  if (jrOne('#jrref')) jrOne('#jrref').onsubmit = async (e) => { e.preventDefault(); try { await PUT('/api/judgheld/' + h.id + '/ref', { ref: jrOne('#jrrefv').value.trim() }); toast('Saved'); go(); } catch (ex) { toast(ex.message || 'Could not save', true); } };
}

route(/^\/review$/, async (_, p) => {
  const held = p && p.get('held'); if (held) return jrItem(held);
  const st = p && ['held', 'confirmed', 'all'].includes(p.get('status')) ? p.get('status') : 'held';
  const head = '<h1 style="margin:.1rem 0 .3rem">Judgment review</h1><p class="mute" style="margin:0 0 .6rem">A judgment that fails a check is flagged and listed here. Readers still see its text, with a small mark, until you confirm it.</p>';
  view(head + '<p class="mute">Loading…</p>');
  let E, A, H;
  try { [E, A, H] = await Promise.all([GET('/api/platform/review/engine'), GET('/api/platform/review/ask-mode'), GET('/api/judgheld?status=' + st)]); } catch (e) { return jrErr(head, e); }
  const engRows = E.engines.map((x, i) => `<tr><td>${i + 1}</td><td><b>${esc(x.name)}</b></td><td>${x.active ? pill('reviewing now', 'ok') : x.exhausted ? pill('limit used up', 'warn') : pill('waiting')}</td><td class="mute">${x.exhausted ? 'resumes ' + esc(jrAt(x.restore_at)) : ''}</td><td class="mute">${x.key ? 'key saved' : 'no key saved'}</td>
    <td>${x.exhausted ? `<button type="button" class="btn sm ghost" data-jr-clear="${esc(x.id)}">Limit is back</button>` : `<button type="button" class="btn sm ghost" data-jr-out="${esc(x.id)}">Limit used up</button>`}</td></tr>`).join('');
  const tabs = [['held', 'Held (' + H.held + ')'], ['confirmed', 'Confirmed (' + H.confirmed + ')'], ['all', 'All']].map(([k, l]) => `<a class="btn sm ${st === k ? '' : 'ghost'}" href="#/review?status=${k}"${st === k ? ' aria-current="page"' : ''}>${esc(l)}</a>`).join(' ');
  const rows = H.items.length ? H.items.map((x) => `<tr><td><a href="#/review?held=${x.id}"><b>${esc(x.title || x.doc_id)}</b></a><div class="mute">${esc([x.title ? x.doc_id : '', x.court].filter(Boolean).join(' · '))}</div></td><td>${jrChecks(x.checks)}</td><td>${x.status === 'held' ? pill('held', 'warn') : pill('confirmed', 'ok')}</td><td class="mute">${esc(jrAt(x.flagged_at))}</td><td><a class="btn sm" href="#/review?held=${x.id}">Open</a></td></tr>`).join('')
    : `<tr><td colspan="5" class="mute">${st === 'held' ? 'Nothing is held for review.' : 'Nothing here yet.'}</td></tr>`;
  view(`${head}
    <div class="card"><h2 style="margin-top:0">Review engine</h2><p id="jrline"><b>${esc(E.line)}</b></p>
      <div class="tw"><table><tr><th>Order</th><th>Engine</th><th>State</th><th>Resumes</th><th>Key</th><th></th></tr>${engRows}</table></div>
      <div class="row" style="gap:.5rem;margin-top:.5rem;flex-wrap:wrap"><button type="button" class="btn sm ghost" id="jrswap">Swap the order</button><span class="mute">The first engine reviews. When its limit is used up the next one takes over, and the first resumes when its limit is back. Keys are saved under Platform settings; none is typed here.</span></div></div>
    <div class="card"><h2 style="margin-top:0">Judgment Ask</h2>
      <p class="mute">Passages only: the words of the judgment with the case name and paragraph number, and nothing written about them. The full note adds a rule line, conditions and practical steps.</p>
      <div class="row" role="group" aria-label="Ask mode" style="gap:.5rem;flex-wrap:wrap"><button type="button" class="btn sm ${A.ask_mode === 'quotes' ? '' : 'ghost'}" data-jr-ask="quotes" aria-pressed="${A.ask_mode === 'quotes'}">Passages only (default)</button><button type="button" class="btn sm ${A.ask_mode === 'full' ? '' : 'ghost'}" data-jr-ask="full" aria-pressed="${A.ask_mode === 'full'}">Full note</button></div></div>
    <div class="card"><div class="row sp" style="flex-wrap:wrap;gap:.5rem"><h2 style="margin:0">Held for review</h2><span class="row" style="gap:.35rem;flex-wrap:wrap">${tabs}</span></div>
      <div class="tw"><table><tr><th>Judgment</th><th>Failed check</th><th>Status</th><th>Flagged</th><th></th></tr>${rows}</table></div></div>`);
  jrAll('[data-jr-out]').forEach((b) => { b.onclick = async () => { if (!sure('Mark this engine as having used up its limit? The next engine takes over until the limit is back (midnight Pacific time).')) return; try { await POST('/api/platform/review/engine/limit', { provider: b.dataset.jrOut }); toast('Saved'); go(); } catch (e) { toast(e.message || 'Could not save', true); } }; });
  jrAll('[data-jr-clear]').forEach((b) => { b.onclick = async () => { try { await POST('/api/platform/review/engine/limit', { provider: b.dataset.jrClear, clear: true }); toast('Saved'); go(); } catch (e) { toast(e.message || 'Could not save', true); } }; });
  jrAll('[data-jr-ask]').forEach((b) => { b.onclick = async () => { try { await PUT('/api/platform/review/ask-mode', { ask_mode: b.dataset.jrAsk }); toast('Saved'); go(); } catch (e) { toast(e.message || 'Could not save', true); } }; });
  if (jrOne('#jrswap')) jrOne('#jrswap').onclick = async () => { try { await PUT('/api/platform/review/engine', { order: E.order.slice().reverse() }); toast('Order changed'); go(); } catch (e) { toast(e.message || 'Could not save', true); } };
});

/* ----- Benchmark questions: view, add, edit, delete, reorder, import, export ----- */
route(/^\/benchmark$/, async () => {
  const head = '<h1 style="margin:.1rem 0 .3rem">Benchmark questions</h1><p class="mute" style="margin:0 0 .6rem">The test questions the search is measured against. Add, correct, delete or reorder them here.</p>';
  view(head + '<p class="mute">Loading…</p>');
  let B; try { B = await GET('/api/platform/benchmark'); } catch (e) { return jrErr(head, e); }
  const n = B.items.length;
  const rows = n ? B.items.map((x, i) => `<tr><td>${x.pos}</td><td><b>${esc(x.question)}</b>${x.expect ? `<div class="mute">Expected: ${esc(x.expect)}</div>` : ''}</td><td>${x.tag ? pill(x.tag) : ''}</td>
      <td style="white-space:nowrap"><button type="button" class="btn sm ghost" data-jb-up="${x.id}" data-pos="${x.pos}" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>↑</button> <button type="button" class="btn sm ghost" data-jb-down="${x.id}" data-pos="${x.pos}" aria-label="Move down" ${i === n - 1 ? 'disabled' : ''}>↓</button> <button type="button" class="btn sm ghost" data-jb-to="${x.id}" data-pos="${x.pos}">Move to…</button></td>
      <td style="white-space:nowrap"><button type="button" class="btn sm" data-jb-edit="${x.id}">Edit</button> <button type="button" class="btn sm ghost" data-jb-del="${x.id}">Delete</button></td></tr>`).join('')
    : '<tr><td colspan="5" class="mute">No question yet. Add one, or paste the list in the import box below.</td></tr>';
  view(`${head}
    <div class="card"><div class="row sp" style="flex-wrap:wrap;gap:.5rem"><p style="margin:0">${n === B.target ? pill(n + ' of ' + B.target + ' questions', 'ok') : pill(n + ' of ' + B.target + ' questions', 'warn')}</p>
      <span class="row" style="gap:.35rem;flex-wrap:wrap"><button type="button" class="btn sm" id="jbadd">Add a question</button><a class="btn sm ghost" href="/api/platform/benchmark/export?fmt=json" download>Export (JSON)</a><a class="btn sm ghost" href="/api/platform/benchmark/export?fmt=txt" download>Export (text)</a></span></div>
      <div class="tw"><table><tr><th>No.</th><th>Question</th><th>Group</th><th>Order</th><th></th></tr>${rows}</table></div></div>
    <div class="card"><h2 style="margin-top:0">Import</h2>
      <p class="mute">One question on each line. To add the expected answer and a group, write: question | expected answer | group. A JSON list also works. Questions already in the list are skipped.</p>
      <form id="jbimp"><label for="jbtext">Questions</label><textarea id="jbtext" name="text" rows="8" placeholder="Under section 437 CrPC, on what conditions is bail granted? | bail conditions | bail"></textarea>
      <label class="chk"><input type="checkbox" name="replace"> Replace the whole list with this text</label>
      <div class="row" style="margin-top:.5rem"><button class="btn">Import</button></div></form></div>`);
  const fields = (x) => [{ name: 'question', label: 'Question', type: 'textarea', required: true, value: x ? x.question : '' }, { name: 'expect', label: 'Expected answer or judgment (optional)', type: 'textarea', value: x ? x.expect : '' }, { name: 'tag', label: 'Group (optional)', value: x ? x.tag : '', ph: 'bail, citation, party…' }];
  const move = async (id, to) => { try { await POST('/api/platform/benchmark/' + id + '/move', { to }); go(); } catch (e) { toast(e.message || 'Could not move', true); } };
  if (jrOne('#jbadd')) jrOne('#jbadd').onclick = () => ask('Add a question', fields(null), 'Add', async (v) => { await POST('/api/platform/benchmark', v); toast('Added'); go(); }, true);
  jrAll('[data-jb-edit]').forEach((b) => { b.onclick = () => { const x = B.items.find((i) => String(i.id) === b.dataset.jbEdit); ask('Edit question ' + x.pos, fields(x), 'Save', async (v) => { await PUT('/api/platform/benchmark/' + x.id, v); toast('Saved'); go(); }, true); }; });
  jrAll('[data-jb-del]').forEach((b) => { b.onclick = async () => { if (!sure('Delete this question from the benchmark?')) return; try { await DEL('/api/platform/benchmark/' + b.dataset.jbDel); toast('Deleted'); go(); } catch (e) { toast(e.message || 'Could not delete', true); } }; });
  jrAll('[data-jb-up]').forEach((b) => { b.onclick = () => move(b.dataset.jbUp, Number(b.dataset.pos) - 1); });
  jrAll('[data-jb-down]').forEach((b) => { b.onclick = () => move(b.dataset.jbDown, Number(b.dataset.pos) + 1); });
  jrAll('[data-jb-to]').forEach((b) => { b.onclick = () => ask('Move question ' + b.dataset.pos, [{ name: 'to', label: 'New place in the list (1 to ' + n + ')', type: 'number', required: true, value: b.dataset.pos }], 'Move', async (v) => { await POST('/api/platform/benchmark/' + b.dataset.jbTo + '/move', { to: Number(v.to) }); go(); }); });
  if (jrOne('#jbimp')) jrOne('#jbimp').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target.elements, replace = f.replace.checked;
    if (!f.text.value.trim()) return toast('Paste the questions first.', true);
    if (replace && !sure('Replace the whole list? The ' + n + ' questions now in the list will be deleted.')) return;
    try { const r = await POST('/api/platform/benchmark/import', { text: f.text.value, replace }); toast(r.added + ' added' + (r.skipped ? ', ' + r.skipped + ' already there' : '')); go(); } catch (ex) { toast(ex.message || 'Could not import', true); }
  };
});
