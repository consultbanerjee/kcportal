'use strict';
/* ===== Vakpati — Legal AI (white-label, every firm) =====
   v7.1: a chat screen that works like Claude's: conversations on the left, the thread in the middle, one composer at the bottom
   with "+" for papers, the task picker (like a model picker), Enter to send and follow-up questions in the same conversation.
   Research is done by our own program; the AI cites only the firm's library and every citation is checked by the program. */
const LAI = { mode: 'ask', thread: 0, turns: [], busy: false, files: [], docIds: [], matter: '', side: 'petitioner', arb: 'claim', caseA: '', caseB: '', forum: '', st: null };
const LAI_HINT = {
  research: 'Judgments with the exact paragraphs. No AI cost.',
  ask: 'Answers under Indian law, citing only the firm\'s library.',
  dates: 'Attach the papers: list of dates and a one-page synopsis.',
  points: 'Points of law ("Whether …") with authority.',
  arguments: 'Arguments for your side, the other side\'s reply and our answer.',
  bench: 'A mock Bench hears both sides and decides. For preparation only.',
  benchnote: 'Bench note for a Judge or Arbitrator, without any view on the result.',
  arbitration: 'Claim, Defence, Issues with a Procedural Order, or an Award structure.',
};
const LAI_ARB = { claim: 'Statement of Claim', defence: 'Statement of Defence', issues: 'Issues and Procedural Order', award: 'Draft Award structure' };
const LAI_SIDES = ['petitioner', 'respondent', 'appellant', 'claimant', 'defendant', 'accused', 'complainant'];

/* light markdown: headings, bold, bullets, numbered lines; keeps [S#] tags and red flags */
function laiMd(r, key) {
  const flags = r.flags || [], byTag = Object.fromEntries((r.sources || []).map((s) => [s.tag, s]));
  let h = esc(r.output || '');
  for (const f of flags) { const e = esc(f.text); if (e) h = h.split(e).join(`<span class="lai-bad" title="${esc(f.why)}">${e}</span>`); }
  h = h.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  h = h.replace(/\[S(\d+)\]/g, (m, n) => (byTag['S' + n] ? `<a class="lai-tag" role="link" tabindex="0" data-k="${key}" data-s="S${n}">S${n}</a>` : m));
  const out = []; let list = '';
  const close = () => { if (list) { out.push(`</${list}>`); list = ''; } };
  for (const ln of h.split('\n')) {
    let m;
    if ((m = ln.match(/^#{1,4} (.*)/))) { close(); out.push(`<h3>${m[1]}</h3>`); }
    else if ((m = ln.match(/^\s*[-•*] (.*)/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${m[1]}</li>`); }
    else if ((m = ln.match(/^\s*(\d+)[.)] (.*)/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li value="${m[1]}">${m[2]}</li>`); }
    else if (!ln.trim()) { close(); }
    else { close(); out.push(`<p>${ln}</p>`); }
  }
  close(); return out.join('');
}
function laiTurnHtml(r, i) {
  const key = 't' + (r.id || i), terms = (r.terms || []).filter((t) => t.length > 3);
  const mark = (txt) => { let o = esc(txt || ''); for (const t of terms) o = o.replace(new RegExp('\\b(' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig'), '<mark>$1</mark>'); return o; };
  const flags = r.flags || [], src = r.sources || [], M = (LAI.st.modes || []).find((x) => x.key === r.mode);
  const cards = src.map((s) => `<div class="lai-src${s.status === 'overruled' ? ' lai-ovr' : ''}" id="${key}-${s.tag}">
      <div class="row sp"><b>${s.tag} · ${esc(s.title || '')}</b><a class="btn sm ghost" href="#/judgment/${s.id}?p=${s.para || 0}">Open judgment</a></div>
      <div class="mute">${esc([s.court_name || s.court, s.case_no, s.date, cshow(s.citation)].filter(Boolean).join(' · '))}${s.landmark ? ' · Landmark' : ''}</div>
      ${s.status === 'overruled' ? '<p class="lai-red"><b>OVERRULED</b> — do not rely on this.</p>' : ''}
      <div class="lai-para"><span class="mute">Para ${s.para || '(unnumbered)'}:</span> ${mark(s.text)}</div></div>`).join('');
  const check = flags.length ? `<div class="lai-warn"><b>${flags.length} item(s) could not be verified in the firm's library</b> (shown in red). Check them on the official report before use.</div>`
    : (r.checked ? '<div class="lai-ok">✓ Checked: every judgment and quotation was found in the firm\'s library.</div>' : '');
  return `<div class="lai-msg lai-user"><div class="lai-bub">${M && r.mode !== 'ask' ? `<span class="lai-modechip">${esc(M.label)}</span>` : ''}${esc(r.q || '').replace(/\n/g, '<br>')}</div></div>
    <div class="lai-msg lai-bot" data-k="${key}">
      <div class="lai-av">${esc((AINAME || 'V')[0])}</div>
      <div class="lai-body">
        ${(r.notes || []).map((n) => `<p class="mute">${esc(n)}</p>`).join('')}${r.engine === false ? '<p class="err">The judgment library could not be reached, so no judgments were used.</p>' : ''}
        <div class="lai-ans">${laiMd(r, key)}</div>${check}
        ${cards ? `<details class="lai-auth"><summary>${src.length} authorit${src.length === 1 ? 'y' : 'ies'} with paragraphs</summary>${cards}</details>` : ''}
        <div class="lai-acts"><button class="lai-act" data-copy="${i}" title="Copy">Copy</button><button class="lai-act" data-case="${r.id}">Save to a case</button><a class="lai-act" href="/api/legalai/item/${r.id}/docx">Word</a><a class="lai-act" href="/api/legalai/item/${r.id}/pdf">PDF</a></div>
      </div></div>`;
}
function laiThreadHtml() {
  if (!LAI.turns.length) {
    const hr = new Date().getHours(), g = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
    return `<div class="lai-welcome"><div class="lai-logo">${esc((AINAME || 'V')[0])}</div><h1>${g}, ${esc((ME.name || '').split(' ')[0])}</h1><p class="mute">How can ${esc(AINAME)} help with your case today?</p>
      <div class="lai-starters">${[['ask', 'Ask a legal question'], ['research', 'Find judgments on a point'], ['dates', 'List of dates from the papers'], ['arguments', 'Arguments with the other side\'s reply'], ['bench', 'Mock bench hearing'], ['arbitration', 'Arbitration papers']]
        .filter(([k]) => (LAI.st.modes || []).some((x) => x.key === k)).map(([k, l]) => `<button class="lai-starter" data-m="${k}">${l}</button>`).join('')}</div></div>`;
  }
  return LAI.turns.map(laiTurnHtml).join('');
}
function laiExtras() {
  const k = LAI.mode, sel = (id, opts, v) => `<select id="${id}" class="lai-pill">${opts.map(([a, b]) => `<option value="${a}" ${a === v ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select>`;
  let h = '';
  if (k === 'arguments') h += sel('laiSide', LAI_SIDES.map((x) => [x, 'For the ' + x]), LAI.side);
  if (k === 'arbitration') h += sel('laiArb', Object.keys(LAI.st.arb || LAI_ARB).map((x) => [x, LAI_ARB[x] || x]), LAI.arb);
  if (k === 'bench' || k === 'benchnote') h += `<button type="button" class="lai-pill" id="laiTwo">${LAI.caseA || LAI.caseB ? '✓ ' : ''}Case of each side</button>`;
  if (k !== 'research') h += `<button type="button" class="lai-pill" id="laiForum">${LAI.forum ? esc(LAI.forum.slice(0, 30)) : 'Forum'}</button>`;
  return h;
}
function laiChips() {
  const f = LAI.files.map((x, i) => `<span class="lai-chip">📄 ${esc(x.name)} <button type="button" data-rmf="${i}" aria-label="Remove">×</button></span>`);
  const d = LAI.docIds.length ? [`<span class="lai-chip">📁 ${LAI.docIds.length} paper(s) from the case folder <button type="button" data-rmd="1" aria-label="Remove">×</button></span>`] : [];
  return [...f, ...d].join('');
}
function laiComposer() {
  const M = (LAI.st.modes || []).find((x) => x.key === LAI.mode) || { label: 'Ask' };
  return `<form id="laiF" class="lai-comp">
    <div class="lai-chips" id="laiChips">${laiChips()}</div>
    <textarea id="laiQ" rows="1" maxlength="6000" placeholder="${LAI.turns.length ? 'Reply to ' + esc(AINAME) + '…' : 'Ask ' + esc(AINAME) + ' anything about Indian law, or attach the case papers…'}"></textarea>
    <div class="lai-bar">
      <div class="lai-left">
        <button type="button" class="lai-ico" id="laiPlus" title="Add papers">+</button>
        <input type="file" id="laiFile" multiple accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp" hidden>
        <div class="lai-menu" id="laiPlusMenu" hidden><button type="button" data-p="up">Upload papers from this computer</button><button type="button" data-p="case">Choose papers from a case folder</button></div>
        <button type="button" class="lai-pill" id="laiCaseBtn">${LAI.matter ? '⚖ ' + esc(LAI.matterName || 'Case') : '⚖ Case'}</button>
        ${laiExtras()}
      </div>
      <div class="lai-right">
        <select id="laiMode" class="lai-modesel" title="Task">${(LAI.st.modes || []).map((x) => `<option value="${x.key}" ${x.key === LAI.mode ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>
        <button class="lai-send" id="laiGo" title="Send (Enter)" ${LAI.busy ? 'disabled' : ''}>↑</button><button type="button" id="laiMic" title="Voice typing (switch on / off)" style="width:34px;height:34px;border-radius:50%;border:1px solid #d9d4c5;background:#fff;cursor:pointer;margin-left:.4rem;font-size:16px;line-height:1">&#127908;</button>
      </div>
    </div></form>
    <p class="lai-foot mute">${esc(LAI_HINT[LAI.mode] || M.label)} ${esc(AINAME)} can make mistakes; anything not found in the library is marked in red.</p>`;
}
async function laiSide() {
  const box = $('#laiList'); if (!box) return;
  const th = await GET('/api/legalai/threads').catch(() => []);
  const today = new Date().toISOString().slice(0, 10), grp = {};
  th.forEach((x) => { const d = String(x.updated_at || '').slice(0, 10); const g = d === today ? 'Today' : (Date.now() - Date.parse(d)) < 7 * 864e5 ? 'Previous 7 days' : 'Older'; (grp[g] = grp[g] || []).push(x); });
  box.innerHTML = th.length ? ['Today', 'Previous 7 days', 'Older'].filter((g) => grp[g]).map((g) => `<div class="lai-grp">${g}</div>${grp[g].map((x) => `<div class="lai-conv${x.thread === LAI.thread ? ' on' : ''}"><a href="#/ai?c=${x.thread}" title="${esc(x.title || '')}">${esc(String(x.title || '').replace(/^[^—]*— /, ''))}</a><button type="button" data-del="${x.thread}" title="Delete">×</button></div>`).join('')}`).join('')
    : '<p class="mute" style="padding:.4rem .6rem">Your conversations will appear here.</p>';
  $$('[data-del]', box).forEach((b) => { b.onclick = async () => { if (!confirm('Delete this conversation?')) return; await DEL('/api/legalai/thread/' + b.dataset.del); if (+b.dataset.del === LAI.thread) location.hash = '#/ai'; else laiSide(); }; });
}
function laiPaint(scroll) {
  $('#laiThread').innerHTML = laiThreadHtml();
  $('#laiCompBox').innerHTML = laiComposer();
  laiWire();
  if (scroll !== false) { const s = $('#laiScroll'); s.scrollTop = s.scrollHeight; }
}
function laiWire() {
  const f = $('#laiF'), q = $('#laiQ');
  const grow = () => { q.style.height = 'auto'; q.style.height = Math.min(q.scrollHeight, 260) + 'px'; };
  q.oninput = grow; q.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); f.requestSubmit(); } };
  { const m = $('#laiMic'); if (m) { m.onmousedown = (e) => e.preventDefault(); m.onclick = () => { const v = document.querySelector('#kcvoice .vb'); if (v) v.click(); else toast('Voice is not available for this login.'); }; } }
  $('#laiMode').onchange = (e) => { LAI.mode = e.target.value; const v = q.value; $('#laiCompBox').innerHTML = laiComposer(); laiWire(); $('#laiQ').value = v; $('#laiQ').focus(); };
  const pm = $('#laiPlusMenu'); $('#laiPlus').onclick = (e) => { e.stopPropagation(); pm.hidden = !pm.hidden; };
  document.addEventListener('click', () => { if (pm) pm.hidden = true; }, { once: true });
  $$('[data-p]', pm).forEach((b) => { b.onclick = () => { pm.hidden = true; if (b.dataset.p === 'up') $('#laiFile').click(); else laiPickCase(true); }; });
  $('#laiFile').onchange = (e) => { for (const x of e.target.files) if (LAI.files.length < 6) LAI.files.push(x); $('#laiChips').innerHTML = laiChips(); laiWireChips(); };
  $('#laiCaseBtn').onclick = () => laiPickCase(false);
  const sd = $('#laiSide'); if (sd) sd.onchange = () => { LAI.side = sd.value; };
  const ab = $('#laiArb'); if (ab) ab.onchange = () => { LAI.arb = ab.value; };
  const two = $('#laiTwo'); if (two) two.onclick = () => ask('Case of each side', [{ name: 'a', label: 'Case of the petitioner / claimant', type: 'textarea', value: LAI.caseA }, { name: 'b', label: 'Case of the respondent', type: 'textarea', value: LAI.caseB }], 'Done', (v) => { LAI.caseA = v.a || ''; LAI.caseB = v.b || ''; const qv = $('#laiQ').value; $('#laiCompBox').innerHTML = laiComposer(); laiWire(); $('#laiQ').value = qv; });
  const fo = $('#laiForum'); if (fo) fo.onclick = () => ask('Forum', [{ name: 'f', label: 'Court or forum (optional)', value: LAI.forum, ph: 'e.g. Calcutta High Court, DRT-2 Kolkata, NCLT Kolkata' }], 'Done', (v) => { LAI.forum = (v.f || '').trim(); const qv = $('#laiQ').value; $('#laiCompBox').innerHTML = laiComposer(); laiWire(); $('#laiQ').value = qv; });
  laiWireChips();
  f.onsubmit = laiSend;
  // answers: source tags, copy, save to case
  $$('.lai-tag').forEach((t) => { const goS = () => { const c = $('#' + t.dataset.k + '-' + t.dataset.s); if (!c) return; const d = c.closest('details'); if (d) d.open = true; c.scrollIntoView({ block: 'center', behavior: 'smooth' }); c.classList.add('lai-hl'); setTimeout(() => c.classList.remove('lai-hl'), 1500); }; t.onclick = goS; t.onkeydown = (e) => { if (e.key === 'Enter') goS(); }; });
  $$('[data-copy]').forEach((b) => { b.onclick = () => { const r = LAI.turns[+b.dataset.copy]; try { navigator.clipboard.writeText(r.output || ''); toast('Copied.'); } catch (e) { toast('Select the text and copy.', true); } }; });
  $$('[data-case]').forEach((b) => { b.onclick = async () => { const ms = await GET('/api/matters'); ask('Save to a case', [{ name: 'matter_id', label: 'Case', type: 'select', options: ms.map((m) => [m.id, (m.file_no || '') + ' — ' + m.title]) }], 'Save', async (v) => { await POST('/api/legalai/item/' + b.dataset.case + '/to-case', { matter_id: v.matter_id }); toast('Saved in the case notings.'); }); }; });
  $$('.lai-starter').forEach((b) => { b.onclick = () => { LAI.mode = b.dataset.m; $('#laiCompBox').innerHTML = laiComposer(); laiWire(); $('#laiQ').focus(); }; });
}
function laiWireChips() {
  $$('[data-rmf]').forEach((b) => { b.onclick = () => { LAI.files.splice(+b.dataset.rmf, 1); $('#laiChips').innerHTML = laiChips(); laiWireChips(); }; });
  $$('[data-rmd]').forEach((b) => { b.onclick = () => { LAI.docIds = []; $('#laiChips').innerHTML = laiChips(); laiWireChips(); }; });
}
async function laiPickCase(papers) {
  const ms = await GET('/api/matters').catch(() => []);
  ask(papers ? 'Papers from a case folder' : 'Case', [{ name: 'm', label: 'Case', type: 'select', options: [['', '— none —'], ...ms.map((m) => [m.id, (m.file_no || '') + ' — ' + m.title])], value: LAI.matter }], papers ? 'Next' : 'Done', async (v) => {
    LAI.matter = v.m || ''; const mm = ms.find((x) => String(x.id) === String(LAI.matter)); LAI.matterName = mm ? (mm.file_no || mm.title) : '';
    if (!papers || !LAI.matter) { const qv = $('#laiQ').value; $('#laiCompBox').innerHTML = laiComposer(); laiWire(); $('#laiQ').value = qv; return; }
    const docs = await GET('/api/legalai/case-docs?matter_id=' + LAI.matter).catch(() => []);
    if (!docs.length) { toast('No papers in this case\'s folder yet.', true); return; }
    const opts = docs.filter((d) => d.ok);
    ask('Tick the papers ' + AINAME + ' should read', opts.map((d) => ({ name: 'd' + d.id, label: d.name + (d.path ? ' · ' + d.path : ''), type: 'checkbox', value: LAI.docIds.includes(String(d.id)) })), 'Add', (vv) => {
      LAI.docIds = opts.filter((d) => vv['d' + d.id] === true || vv['d' + d.id] === 'on' || vv['d' + d.id] === '1').map((d) => String(d.id)).slice(0, 20);
      const qv = $('#laiQ').value; $('#laiCompBox').innerHTML = laiComposer(); laiWire(); $('#laiQ').value = qv;
    });
  });
}
async function laiSend(e) {
  e.preventDefault(); if (LAI.busy) return;
  const q = $('#laiQ').value.trim();
  if (!q && !LAI.files.length && !LAI.docIds.length && !LAI.caseA) { $('#laiQ').focus(); return; }
  if (LAI.mode === 'ask' && /\b(draft|prepare|make)\b[^.]{0,40}\b(writ|w\.?p\.?a?)\b/i.test(q)) { try { sessionStorage.setItem('kcDraftPre', JSON.stringify({ kind: 'writ_petition', instruction: q })); } catch (x) {} location.hash = '#/draft'; return; }
  const fd = new FormData(); fd.set('mode', LAI.mode); fd.set('q', q);
  if (LAI.thread) fd.set('thread', LAI.thread);
  if (LAI.matter) fd.set('matter_id', LAI.matter); if (LAI.forum) fd.set('forum', LAI.forum);
  if (LAI.docIds.length) fd.set('doc_ids', LAI.docIds.join(','));
  if (LAI.mode === 'arguments') fd.set('side', LAI.side); if (LAI.mode === 'arbitration') fd.set('arb', LAI.arb);
  if (LAI.mode === 'bench' || LAI.mode === 'benchnote') { fd.set('case_a', LAI.caseA); fd.set('case_b', LAI.caseB); }
  LAI.files.forEach((x) => fd.append('files', x));
  const label = q || (LAI.files.length || LAI.docIds.length ? '(case papers)' : '');
  LAI.busy = true;
  $('#laiThread').insertAdjacentHTML('beforeend', `${LAI.turns.length ? '' : ''}<div class="lai-msg lai-user" id="laiPendQ"><div class="lai-bub">${esc(label).replace(/\n/g, '<br>')}</div></div>
    <div class="lai-msg lai-bot" id="laiPend"><div class="lai-av lai-spin">${esc((AINAME || 'V')[0])}</div><div class="lai-body"><p class="mute lai-think">${LAI.mode === 'research' ? 'Searching the library' : 'Reading, researching the library and checking'}<span>.</span><span>.</span><span>.</span></p></div></div>`);
  const wel = $('.lai-welcome'); if (wel) wel.remove();
  $('#laiQ').value = ''; $('#laiGo').disabled = true; const s = $('#laiScroll'); s.scrollTop = s.scrollHeight;
  fd.set('stream', '1');
  const think = (x) => { const e = $('#laiPend .lai-think'); if (e) e.firstChild.textContent = x; };
  let txt = '', painted = 0, timer = null;
  const paint = () => { timer = null; const pd = $('#laiPend .lai-body'); if (!pd) return; let live = pd.querySelector('.lai-ans'); if (!live) { live = document.createElement('div'); live.className = 'lai-ans lai-live'; pd.appendChild(live); }
    live.innerHTML = laiMd({ output: txt, sources: [], flags: [] }, 'live') + '<span class="lai-caret"></span>'; painted = txt.length;
    const sc = $('#laiScroll'); if (sc.scrollHeight - sc.scrollTop - sc.clientHeight < 160) sc.scrollTop = sc.scrollHeight; };
  const fail = (msg) => { LAI.busy = false; const pd = $('#laiPend'); if (pd) pd.querySelector('.lai-body').innerHTML = `<p class="err">${esc(msg)}</p>`; const g = $('#laiGo'); if (g) g.disabled = false; if (!$('#laiQ').value) $('#laiQ').value = q; };
  const finish = (r) => {
    const first = !LAI.thread; LAI.thread = r.thread; LAI.turns.push(r); LAI.files = []; LAI.docIds = []; LAI.caseA = ''; LAI.caseB = '';
    if (first) history.replaceState(null, '', '#/ai?c=' + r.thread);
    LAI.busy = false; const sc = $('#laiScroll'), keep = sc.scrollTop; laiPaint(false); sc.scrollTop = keep; laiSide();
    const ttl = $('.lai-ttl'); if (ttl && !ttl.textContent) ttl.textContent = String(LAI.turns[0].q || '').slice(0, 80);
  };
  let resp;
  try { resp = await fetch('/api/legalai/run', { method: 'POST', body: fd, credentials: 'same-origin', headers: { 'X-Requested-With': 'kcportal' } }); }
  catch (e) { fail('No connection. Please check your internet and try again.'); return; }
  if (!/event-stream/.test(resp.headers.get('content-type') || '')) { const j = await resp.json().catch(() => ({})); if (resp.status === 401) { location.hash = '#/login'; return; } fail(j.error || 'Something went wrong.'); return; }
  const rd = resp.body.getReader(), dec = new TextDecoder(); let buf = '', done = false;
  try {
    while (!done) {
      const c = await rd.read(); if (c.done) break; buf += dec.decode(c.value, { stream: true });
      let i; while ((i = buf.indexOf('\n\n')) >= 0) {
        const ev = buf.slice(0, i); buf = buf.slice(i + 2); if (!ev.startsWith('data: ')) continue;
        let o; try { o = JSON.parse(ev.slice(6)); } catch (e) { continue; }
        if (o.t === 'st') think(o.x);
        else if (o.t === 'd') { txt += o.x; if (!timer) timer = setTimeout(paint, painted ? 60 : 0); const th = $('#laiPend .lai-think'); if (th) th.remove(); const av = $('#laiPend .lai-av'); if (av) av.classList.remove('lai-spin'); }
        else if (o.t === 'done') { done = true; if (timer) clearTimeout(timer); finish(o.r); }
        else if (o.t === 'err') { done = true; if (timer) clearTimeout(timer); fail(o.error); }
      }
    }
    if (!done) fail('The answer was interrupted. Please try again.');
  } catch (e) { fail('The answer was interrupted. Please try again.'); }
}
route(/^\/ai$/, async (_m, p) => {
  const st = await GET('/api/legalai/status').catch(() => ({ on: false, modes: [] }));
  LAI.st = st; if (st.name) AINAME = st.name;
  const nm = st.name || 'Vakpati';
  const admin = can('admin') ? `<div class="lai-admin"><button class="lai-link" id="laiName">Rename</button> · <label><input type="checkbox" id="laiOn" ${st.on ? 'checked' : ''}> On for this firm</label></div>` : '';
  const wireAdmin = () => { const t = $('#laiOn'); if (t) t.onchange = async () => { await PUT('/api/legalai/settings', { on: t.checked }); toast(nm + (t.checked ? ' is on for the firm.' : ' is off for the firm.')); go(); };
    const rn = $('#laiName'); if (rn) rn.onclick = () => ask('Name of the AI', [{ name: 'name', label: 'Name shown in the left panel (leave empty for Vakpati)', value: st.name_custom || '' }], 'Save', async (v) => { const r = await PUT('/api/legalai/settings', { name: v.name || '' }); AINAME = r.name || 'Vakpati'; toast('Renamed to ' + AINAME + '.'); location.reload(); }); };
  if (!st.on) { view(`<h1>${esc(nm)} <span class="mute" style="font-weight:400">— Legal AI</span></h1><div class="card"><p class="mute">${esc(nm)} is switched off for this firm.</p>${admin}</div>`); wireAdmin(); return; }
  const c = parseInt(p.get('c') || '0', 10) || 0;
  if (c !== LAI.thread || !c) { LAI.thread = c; LAI.turns = []; }
  if (p.get('mode') && (st.modes || []).some((x) => x.key === p.get('mode'))) LAI.mode = p.get('mode');
  else if (!(st.modes || []).some((x) => x.key === LAI.mode)) LAI.mode = (st.modes || [{ key: 'ask' }])[0].key;
  if (c) { const t = await GET('/api/legalai/thread/' + c).catch(() => null); if (!t) { location.hash = '#/ai'; return; } LAI.turns = t.turns; const lm = t.turns[t.turns.length - 1]; if (lm && !p.get('mode')) LAI.mode = lm.mode; }
  const other = [['#/research', 'Research Desk'], ['#/draft', 'AI Drafting'], ['#/mailai', 'AI mail replies']].filter(([h]) => allNavItems().some((x) => x[0] === h));
  view(`<div class="lai-app">
    <aside class="lai-side" id="laiAside">
      <div class="lai-brand"><span class="lai-logo sm">${esc(nm[0])}</span><b>${esc(nm)}</b> <span class="mute">Legal AI</span></div>
      <a class="lai-new" href="#/ai">＋ New chat</a>
      <div class="lai-list" id="laiList"><p class="mute" style="padding:.4rem .6rem">Loading…</p></div>
      <div class="lai-sfoot">${other.map(([h, l]) => `<a href="${h}">${l}</a>`).join('')}${admin}</div>
    </aside>
    <section class="lai-main">
      <div class="lai-top"><button class="lai-ico lai-hamb" id="laiHamb" title="Conversations">☰</button><span class="lai-ttl">${LAI.turns.length ? esc(String((LAI.turns[0].q || '')).slice(0, 80)) : ''}</span></div>
      <div class="lai-scroll" id="laiScroll"><div class="lai-thread" id="laiThread"></div></div>
      <div class="lai-compbox" id="laiCompBox"></div>
    </section></div>`);
  wireAdmin();
  $('#laiHamb').onclick = () => $('#laiAside').classList.toggle('open');
  laiPaint(); laiSide();
  const q0 = p.get('q'); if (q0) { $('#laiQ').value = q0; }
  $('#laiQ').focus();
});
