'use strict';
/* ===== AI tab: every AI feature of the portal in one place (white-label, every firm) =====
   Own screen #/ai : research by program (no AI cost) and AI work that cites only the firm's library, checked by program.
   The older AI screens (Research Desk, AI Drafting, AI mail replies) stay where they are and are listed under the AI heading of the left panel. */
const LAI = { mode: 'research', last: null };
const LAI_HELP = {
  research: 'Finds judgments in the firm\'s library and shows the exact paragraphs that matter. Runs on our own server: no AI cost.',
  ask: 'Answers under Indian law, citing only judgments from the firm\'s library. Every citation and quotation is then checked by the program.',
  dates: 'Attach the case papers. You get a list of dates and events (with the document for each) and a one-page synopsis.',
  points: 'Attach the papers or write the facts. You get the points of law ("Whether …") with authority.',
  arguments: 'Attach the papers or write the facts. You get arguments for your side, with what the other side will say and our answer.',
  bench: 'Write or attach the case of each side. The AI sits as a mock Bench: issues, findings, likely result and the questions the Bench may ask. For preparation only.',
  benchnote: 'For a Presiding Officer or Arbitrator: facts, chronology, issues, both sides\' submissions and precedents, without any view on the result.',
  arbitration: 'Statement of Claim, Statement of Defence, Issues with a Procedural Order, or a draft Award structure, from the papers.',
};
function laiRender(r) {
  const flags = r.flags || [], byTag = Object.fromEntries((r.sources || []).map((s) => [s.tag, s]));
  let h = esc(r.output || '');
  for (const f of flags) { const e = esc(f.text); if (e) h = h.split(e).join(`<span class="lai-bad" title="${esc(f.why)}">${e}</span>`); }
  h = h.replace(/\[S(\d+)\]/g, (m, n) => (byTag['S' + n] ? `<span class="lai-tag" role="link" tabindex="0" data-s="S${n}">[S${n}]</span>` : m));
  h = h.split('\n').map((ln) => (/^## /.test(ln) ? `<h3>${ln.slice(3)}</h3>` : ln)).join('\n');
  const terms = (r.terms || []).filter((t) => t.length > 3);
  const mark = (txt) => { let o = esc(txt); for (const t of terms) o = o.replace(new RegExp('\\b(' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig'), '<mark>$1</mark>'); return o; };
  const cards = (r.sources || []).map((s) => `<div class="card lai-src${s.status === 'overruled' ? ' lai-ovr' : ''}" id="lai-${s.tag}">
      <div class="row sp"><b>[${s.tag}] ${esc(s.title || '')}</b><a class="btn sm ghost" href="#/judgment/${s.id}?p=${s.para || 0}">Open judgment</a></div>
      <div class="mute">${esc([s.court_name || s.court, s.case_no, s.date, s.citation].filter(Boolean).join(' · '))}${s.landmark ? ' · Landmark' : ''}</div>
      ${s.status === 'overruled' ? '<p class="lai-red"><b>OVERRULED</b> — do not rely on this.</p>' : ''}
      <div class="lai-para"><span class="mute">Para ${s.para || '(unnumbered)'}:</span> ${mark(s.text)}</div></div>`).join('');
  const warn = flags.length ? `<div class="card lai-warn"><b>${flags.length} item(s) could not be verified in the firm's library</b> (shown in red). Check them on the official report before use.<ul>${flags.map((f) => `<li><span class="lai-red">${esc(f.text.slice(0, 160))}</span> — ${esc(f.why)}</li>`).join('')}</ul></div>`
    : (r.checked ? '<p class="lai-ok">Checked by the program: every judgment and quotation above was found in the firm\'s library.</p>' : '');
  return `${(r.notes || []).map((n) => `<p class="mute">${esc(n)}</p>`).join('')}${r.engine === false ? '<p class="err">The judgment library could not be reached, so no judgments were used.</p>' : ''}
    ${warn}<div class="paper lai-out" style="white-space:pre-wrap">${h}</div>
    <div class="row" style="margin:.6rem 0"><button class="btn sm ghost" id="laiCopy">Copy</button><button class="btn sm ghost" id="laiCase">Save to a case</button>
      <a class="btn sm ghost" href="/api/legalai/item/${r.id}/docx">Word</a><a class="btn sm ghost" href="/api/legalai/item/${r.id}/pdf">PDF</a></div>
    ${cards ? `<h2 style="margin-top:1rem">Authorities and paragraphs</h2>${cards}` : ''}`;
}
function laiWireOut(r) {
  $$('.lai-tag').forEach((t) => { const goS = () => { const c = $('#lai-' + t.dataset.s); if (c) { c.scrollIntoView({ block: 'center' }); c.classList.add('lai-hl'); setTimeout(() => c.classList.remove('lai-hl'), 1500); } }; t.onclick = goS; t.onkeydown = (e) => { if (e.key === 'Enter') goS(); }; });
  const c = $('#laiCopy'); if (c) c.onclick = () => { try { navigator.clipboard.writeText(r.output || ''); toast('Copied.'); } catch (e) { toast('Select the text and copy.', true); } };
  const s = $('#laiCase'); if (s) s.onclick = async () => { const ms = await GET('/api/matters'); ask('Save to a case', [{ name: 'matter_id', label: 'Case', type: 'select', options: ms.map((m) => [m.id, (m.file_no || '') + ' — ' + m.title]) }], 'Save', async (v) => { await POST('/api/legalai/item/' + r.id + '/to-case', { matter_id: v.matter_id }); toast('Saved in the case notings.'); }); };
}
route(/^\/ai$/, async (_m, p) => {
  const st = await GET('/api/legalai/status').catch(() => ({ on: false, modes: [] }));
  const mode = p.get('mode') || LAI.mode, M = (st.modes || []).find((x) => x.key === mode) || (st.modes || [])[0] || { key: 'research' };
  LAI.mode = M.key;
  const other = [['#/research', 'Research Desk'], ['#/draft', 'AI Drafting'], ['#/mailai', 'AI mail replies']].filter(([h]) => allNavItems().some((x) => x[0] === h));
  const nm = st.name || 'Vakpati'; if (st.name) AINAME = st.name;
  const head = `<div class="row sp"><h1>${esc(nm)} <span class="mute" style="font-weight:400">— Legal AI</span></h1>${can('admin') ? `<span><button class="btn sm ghost" id="laiName">Rename</button> <label class="chk mute"><input type="checkbox" id="laiOn" ${st.on ? 'checked' : ''}> On for this firm</label></span>` : ''}</div>
    <div class="tabs">${(st.modes || []).map((x) => `<a href="#/ai?mode=${x.key}" class="${x.key === M.key ? 'on' : ''}">${esc(x.label)}</a>`).join('')}<a href="#/ai?mode=history" class="${mode === 'history' ? 'on' : ''}">My ${esc(nm)} work</a></div>
    ${other.length ? `<p class="mute" style="margin:.3rem 0">Also in ${esc(nm)}: ${other.map(([h, l]) => `<a href="${h}">${l}</a>`).join(' · ')}</p>` : ''}`;
  const wireOn = () => { const t = $('#laiOn'); if (t) t.onchange = async () => { await PUT('/api/legalai/settings', { on: t.checked }); toast(nm + (t.checked ? ' is on for the firm.' : ' is off for the firm.')); go(); };
    const rn = $('#laiName'); if (rn) rn.onclick = () => ask('Name of the AI', [{ name: 'name', label: 'Name shown in the left panel (leave empty for Vakpati)', value: st.name_custom || '' }], 'Save', async (v) => { const r = await PUT('/api/legalai/settings', { name: v.name || '' }); AINAME = r.name || 'Vakpati'; toast('Renamed to ' + AINAME + '.'); location.reload(); }); };
  if (!st.on) { view(head + '<div class="card"><p class="mute">${esc(nm)} is switched off for this firm.</p></div>'); wireOn(); return; }
  if (mode === 'history') {
    const h = await GET('/api/legalai/history');
    view(`${head}<div class="card">${h.length ? `<ul class="list">${h.map((x) => `<li><span><b>${esc(x.title)}</b><div class="mute">${dtm(x.created_at)}</div></span><button class="btn sm ghost" data-h="${x.id}">Open</button></li>`).join('')}</ul>` : '<p class="mute">Nothing yet.</p>'}</div><div id="laiO"></div>`);
    wireOn(); $$('[data-h]').forEach((b) => { b.onclick = async () => { const r = await GET('/api/legalai/item/' + b.dataset.h); $('#laiO').innerHTML = laiRender(r); laiWireOut(r); $('#laiO').scrollIntoView(); }; });
    return;
  }
  const ms = await GET('/api/matters').catch(() => []);
  const two = M.key === 'bench' || M.key === 'benchnote';
  view(`${head}<div class="card"><p class="mute">${esc(LAI_HELP[M.key] || '')}</p>
    <form id="laiF">
      ${M.key === 'research' ? '' : `<label>Case (optional)</label><select name="matter_id"><option value="">— none —</option>${ms.map((m) => `<option value="${m.id}">${esc((m.file_no || '') + ' — ' + m.title)}</option>`).join('')}</select>
      <label>Forum (optional)</label><input name="forum" maxlength="200" placeholder="e.g. Calcutta High Court, DRT-2 Kolkata, NCLT Kolkata">`}
      ${M.key === 'arguments' ? '<label>Arguments for</label><select name="side"><option>petitioner</option><option>respondent</option><option>appellant</option><option>claimant</option><option>defendant</option><option>accused</option><option>complainant</option></select>' : ''}
      ${M.key === 'arbitration' ? `<label>Prepare</label><select name="arb">${Object.entries(st.arb || {}).map(([k]) => `<option value="${k}">${{ claim: 'Statement of Claim', defence: 'Statement of Defence', issues: 'Issues and Procedural Order', award: 'Draft Award structure' }[k] || k}</option>`).join('')}</select>` : ''}
      <label>${M.key === 'research' || M.key === 'ask' ? 'Your question or the legal point' : 'Instructions / facts'}</label>
      <textarea name="q" rows="${M.key === 'research' ? 2 : 4}" maxlength="6000" placeholder="${M.key === 'research' ? 'e.g. restoration of SARFAESI application dismissed for default, Section 17' : 'Write the facts and what you need.'}"></textarea>
      ${two ? '<label>Case of the petitioner / claimant</label><textarea name="case_a" rows="4" maxlength="20000"></textarea><label>Case of the respondent</label><textarea name="case_b" rows="4" maxlength="20000"></textarea>' : ''}
      ${M.key === 'research' ? '' : '<div id="laiDocs"></div>'}
      ${M.docs ? '<label>Other papers to upload (PDF, Word, text or photos; up to 6)</label><input type="file" name="files" multiple accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp">' : ''}
      <div class="row" style="margin-top:.6rem"><button class="btn" id="laiGo">${M.ai === false ? 'Find' : 'Run'}</button>${M.ai && !st.ai ? '<span class="mute">AI is not switched on for your firm.</span>' : ''}</div>
    </form></div><div id="laiO"></div>`);
  wireOn();
  const q0 = p.get('q'); if (q0) $('#laiF').q.value = q0;
  // ticking the case's own papers (from the client's folder) instead of uploading them again
  const ms0 = $('#laiF').matter_id;
  if (ms0) ms0.onchange = async () => {
    const box = $('#laiDocs'); box.innerHTML = ''; if (!ms0.value) return;
    box.innerHTML = '<p class="mute">Loading the case papers…</p>';
    const docs = await GET('/api/legalai/case-docs?matter_id=' + ms0.value).catch(() => []);
    box.innerHTML = docs.length ? `<label>Papers in this case's folder <span class="mute">(tick what the AI should read)</span></label>
      <div style="max-height:220px;overflow:auto;border:1px solid var(--line,#ddd);border-radius:8px;padding:.3rem .6rem">${docs.map((d) => `<label class="row" style="gap:.5rem;margin:.15rem 0;font-weight:400"><input type="checkbox" class="laid" value="${d.id}" ${d.ok ? '' : 'disabled'}> <span>${esc(d.name)}${d.path ? ` <span class="mute">· ${esc(d.path)}</span>` : ''}${d.ok ? '' : ' <span class="mute">(cannot be read)</span>'}</span></label>`).join('')}</div>`
      : '<p class="mute">No papers in this case\'s folder yet.</p>';
  };
  $('#laiF').onsubmit = async (e) => {
    e.preventDefault(); const fd = new FormData(e.target); fd.set('mode', M.key); fd.set('doc_ids', $$('.laid:checked').map((x) => x.value).join(','));
    $('#laiGo').disabled = true; $('#laiO').innerHTML = `<p class="mute">${M.ai === false ? 'Searching the library…' : 'Working — reading, researching and checking. This can take a minute or two…'}</p>`;
    try { const r = await POST('/api/legalai/run', fd); LAI.last = r; $('#laiO').innerHTML = laiRender(r); laiWireOut(r); }
    catch (err) { $('#laiO').innerHTML = `<p class="err">${esc(err.message)}</p>`; }
    $('#laiGo').disabled = false;
  };
});
