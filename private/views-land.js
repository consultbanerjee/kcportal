'use strict';
/* ===== Land Records: look a record up on Banglar Bhumi (your own login and captcha), paste the result here, check it, save it. Then search, print and file it in a client's folder. ===== */
const LAND_SITE = 'https://banglarbhumi.gov.in/BanglarBhumi/Home.action';
const LAND_FIELDS = [['district', 'District'], ['block', 'Block'], ['mouza', 'Mouza'], ['jl_no', 'J.L. No.'], ['khatian_no', 'Khatian No.'], ['plot_no', 'Plot (Dag) No.'], ['land_class', 'Land class'], ['area', 'Area (as shown)'], ['share', 'Share'], ['mutation_status', 'Mutation status']];
/* open Banglar Bhumi in a window on the right half of the screen, so this page stays open on the left */
function landOpenSite() {
  const w = Math.max(520, Math.floor((screen.availWidth || 1200) / 2)), h = screen.availHeight || 800, l = (screen.availLeft || 0) + (screen.availWidth || 1200) - w;
  const win = window.open(LAND_SITE, 'bbwin', `popup=yes,width=${w},height=${h},left=${l},top=${screen.availTop || 0}`);
  if (!win) toast('Your browser blocked the window. Allow pop-ups for this site and try again.', true); else win.focus();
}
const landOwners = (r) => (r.owners || []).join(', ');
async function landDownload(url, name) {
  const r = await fetch(url, { credentials: 'same-origin', headers: { 'X-Requested-With': 'kcportal' } });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not make the file.');
  const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = name; document.body.appendChild(a); a.click(); a.remove();
}
async function landView(id) {
  let d; try { d = await GET('/api/land/' + id); } catch (e) { toast(e.message, true); return; }
  const r = d.record;
  const kv = (k, v) => (v ? `<tr><td class="mute" style="width:34%">${esc(k)}</td><td>${esc(v)}</td></tr>` : '');
  const m = show('Land record', `<table style="width:100%"><tbody>${kv('District', r.district)}${kv('Block', r.block)}${kv('Mouza', r.mouza)}${kv('J.L. No.', r.jl_no)}${kv('Khatian No.', r.khatian_no)}${kv('Plot (Dag) No.', [r.plot_no, r.plot_kind].filter(Boolean).join('  '))}${kv('Land class', r.land_class)}${kv('Area', r.area + (r.area_decimal != null && !/decimal|dec\b|শতক/i.test(r.area) ? '  (= ' + r.area_decimal + ' decimal)' : ''))}${kv('Share', r.share)}${kv('Mutation status', r.mutation_status)}${kv('Remarks', r.remarks)}${kv('Client', r.client_name)}${kv('Fetched on', r.fetched_on ? dt(r.fetched_on) : '')}</tbody></table>
    <h4 style="margin:.8rem 0 .3rem">Recorded owner(s)</h4>${r.owners.length ? `<ol style="margin:.2rem 0 .6rem 1.2rem">${r.owners.map((n) => `<li>${esc(n)}</li>`).join('')}</ol>` : '<p class="mute">None read from the page.</p>'}
    <p class="mute" style="font-size:12px">${esc(d.note)}</p>
    <div class="row noprint" style="gap:.6rem;margin:.4rem 0"><label class="chk"><input type="checkbox" id="lh" checked> Headings</label><label class="chk"><input type="checkbox" id="ls" checked> Source line</label></div>
    <div class="row noprint" style="flex-wrap:wrap;gap:.4rem"><button class="btn sm" id="lw">Word</button><button class="btn sm" id="lp">PDF</button><button class="btn sm ghost" id="lpr">Print</button><button class="btn sm" id="lc">Save to a client's folder</button><button class="btn sm ghost" id="le">Edit</button><button class="btn sm ghost" id="ld">Remove</button></div>
    ${d.history.length ? `<p class="mute" style="margin-top:.7rem">Earlier copies of this record: ${d.history.map((h) => esc(h.fetched_on ? dt(h.fetched_on) : dtm(h.saved_at))).join(' · ')}</p>` : ''}`, true);
  const q = () => `?head=${$('#lh', m.el).checked ? 1 : 0}&source=${$('#ls', m.el).checked ? 1 : 0}`, nm = `Land record ${r.mouza} kh ${r.khatian_no} pl ${r.plot_no}`;
  $('#lw', m.el).onclick = () => landDownload(`/api/land/${id}/export/docx${q()}`, nm + '.docx').catch((e) => toast(e.message, true));
  $('#lp', m.el).onclick = () => landDownload(`/api/land/${id}/export/pdf${q()}`, nm + '.pdf').catch((e) => toast(e.message, true));
  $('#lpr', m.el).onclick = async () => { try { const b = await (await fetch(`/api/land/${id}/export/pdf${q()}`, { credentials: 'same-origin', headers: { 'X-Requested-With': 'kcportal' } })).blob(); window.open(URL.createObjectURL(b), '_blank'); } catch (e) { toast('Could not open the print copy.', true); } };
  $('#lc', m.el).onclick = () => jClientAsk('Save to a client\'s Land Records folder', 'Save', [{ name: 'kind', label: 'Format', type: 'select', options: [['pdf', 'PDF'], ['docx', 'Word']] }], async (v) => { const x = await POST(`/api/land/${id}/to-client`, { client_id: v.client_id, kind: v.kind }); toast('Saved as ' + x.name); });
  $('#ld', m.el).onclick = async () => { if (!sure('Remove this record from the library?')) return; try { await DEL('/api/land/' + id); m.close(); toast('Removed.'); landList(); } catch (e) { toast(e.message, true); } };
  $('#le', m.el).onclick = () => { m.close(); landEdit(r); };
}
function landEdit(r) {
  ask('Edit land record', [...LAND_FIELDS.map(([n, l]) => ({ name: n, label: l, value: r[n] || '' })), { name: 'plot_kind', label: 'Plot kind', type: 'select', value: r.plot_kind || '', options: [['', 'Not stated'], ['LR', 'LR (Hal)'], ['RS', 'RS (Sabek)']] },
    { name: 'owners', label: 'Recorded owner(s), one per line', type: 'textarea', value: (r.owners || []).join('\n') }, { name: 'remarks', label: 'Remarks', value: r.remarks || '' }], 'Save', async (v) => { await PUT('/api/land/' + r.id, v); toast('Saved.'); landList(); }, true);
}
let LAND_T = 0;
async function landList() {
  const box = $('#llist'); if (!box) return;
  const q = $('#lq') ? $('#lq').value.trim() : '', dist = $('#ldist') ? $('#ldist').value.trim() : '', mz = $('#lmz') ? $('#lmz').value.trim() : '';
  let r; try { r = await GET('/api/land?' + qs({ q, district: dist, mouza: mz })); } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  box.innerHTML = r.rows.length ? `<div class="tw"><table><tr><th>Mouza</th><th>Khatian</th><th>Plot</th><th>Owner(s)</th><th>Area</th><th>Fetched</th><th>Client</th><th></th></tr>${r.rows.map((x) => `<tr><td>${esc(x.mouza)}<div class="mute" style="font-size:12px">${esc(x.district)}</div></td><td>${esc(x.khatian_no)}</td><td>${esc(x.plot_no)} ${esc(x.plot_kind)}</td><td>${esc(landOwners(x).slice(0, 90))}</td><td>${esc(x.area)}</td><td>${x.fetched_on ? dt(x.fetched_on) : '—'}</td><td>${esc(x.client_name || '')}</td><td><button class="btn sm ghost" data-lv="${x.id}">Open</button></td></tr>`).join('')}</table></div>`
    : `<p class="mute">${q || dist || mz ? 'No saved record matches.' : 'No records saved yet. Look one up on Banglar Bhumi and paste it above.'}</p>`;
  $$('[data-lv]', box).forEach((b) => (b.onclick = () => landView(b.dataset.lv)));
}
route(/^\/land$/, async () => {
  view(`<div class="row sp"><h1>Land Records</h1><button class="btn" id="lopen">Open Banglar Bhumi beside this page</button></div>
    <div class="card"><h2>1 · Look it up, 2 · Paste it, 3 · Save it</h2>
      <ol class="mute" style="margin:.2rem 0 .6rem 1.2rem"><li>Press the button above. Banglar Bhumi opens on the right. Sign in and search there; you type the captcha.</li><li>Select the result on that page, copy it, and paste it in the box below (or load the saved page).</li><li>Check the fields and save. The record then stays here, searchable and ready to print.</li></ol>
      <textarea id="lraw" rows="6" placeholder="Paste the Banglar Bhumi result here"></textarea>
      <div class="row" style="margin-top:.5rem;gap:.6rem"><button class="btn" id="lread">Read it</button><label class="btn ghost" style="cursor:pointer">Load a saved page (.html or .txt)<input type="file" id="lfile" accept=".html,.htm,.txt" hidden></label></div>
      <div id="lform" style="margin-top:.8rem"></div></div>
    <div class="card"><div class="row sp" style="flex-wrap:wrap;gap:.5rem"><h2 style="margin:0">Saved records</h2><span class="row" style="gap:.4rem;flex-wrap:wrap"><input id="lq" placeholder="Owner, plot, khatian, mouza…" style="max-width:240px"><input id="ldist" placeholder="District" style="max-width:150px"><input id="lmz" placeholder="Mouza" style="max-width:150px"></span></div>
      <div id="llist" style="margin-top:.6rem"></div></div>
    <p class="mute" style="font-size:12px">Records are copied from the Banglar Bhumi website on the date shown. They are not certified copies; obtain a certified e-Porcha from Banglar Bhumi where one is needed.</p>`);
  $('#lopen').onclick = landOpenSite;
  $('#lfile').onchange = (e) => { const f = e.target.files[0]; if (!f) return; if (f.size > 3e6) { toast('That file is too large.', true); return; } const rd = new FileReader(); rd.onload = () => { $('#lraw').value = String(rd.result || ''); toast('Page loaded. Press Read it.'); }; rd.readAsText(f); };
  $('#lread').onclick = async () => {
    const text = $('#lraw').value; if (text.trim().length < 10) { toast('Paste the result first.', true); return; }
    let p; try { p = await POST('/api/land/parse', { text }); } catch (e) { toast(e.message, true); return; }
    const f = p.fields; let cs = []; try { cs = await GET('/api/clients'); } catch (e) {}
    $('#lform').innerHTML = `<h3 style="margin:.2rem 0">Check the fields</h3>${p.missing.length ? `<p class="mute">Not found on the page: ${esc(p.missing.join(', ').replace(/_/g, ' '))}. Fill them in if you can.</p>` : '<p class="mute">Everything was found. Please still compare with the Banglar Bhumi page.</p>'}
      <form id="lsave"><div class="grid2" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:.5rem">${LAND_FIELDS.map(([n, l]) => `<div><label>${esc(l)}</label><input name="${n}" value="${esc(f[n] || '')}"></div>`).join('')}
        <div><label>Plot kind</label><select name="plot_kind">${[['', 'Not stated'], ['LR', 'LR (Hal)'], ['RS', 'RS (Sabek)']].map(([v, l]) => `<option value="${v}" ${v === f.plot_kind ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
        <label style="margin-top:.5rem">Recorded owner(s), one per line</label><textarea name="owners" rows="3">${esc((f.owners || []).join('\n'))}</textarea>
        <label>Remarks</label><input name="remarks" value="${esc(f.remarks || '')}">
        <div class="grid2" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:.5rem;margin-top:.4rem"><div><label>Fetched on</label><input type="date" name="fetched_on" value="${today()}"></div>
        <div><label>Client (optional)</label><select name="client_id"><option value="">— none —</option>${cs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div></div>
        <div class="row" style="margin-top:.7rem"><button class="btn">Save record</button></div></form>`;
    $('#lsave').onsubmit = async (e) => {
      e.preventDefault(); const fd = new FormData(e.target), b = {}; fd.forEach((v, k) => (b[k] = v)); b.raw_text = p.raw;
      try { const x = await POST('/api/land', b); toast(x.updated ? 'Record updated. The earlier copy is kept in its history.' : 'Record saved.'); $('#lform').innerHTML = ''; $('#lraw').value = ''; landList(); } catch (er) { toast(er.message, true); }
    };
  };
  const dbn = () => { clearTimeout(LAND_T); LAND_T = setTimeout(landList, 250); };
  ['#lq', '#ldist', '#lmz'].forEach((s) => ($(s).oninput = dbn));
  landList();
});
