'use strict';
/* ===== Super Admin: Vakpati Data (judgement and statute engines: sources, manual add, headnote editor, completed log) ===== */
const VK_TABS = [['sources', 'Source websites'], ['manual', 'Add manually'], ['headnotes', 'Headnotes'], ['done', 'Completed']];
const VK_KIND = { judgement: 'Judgements', statute: 'Acts and rules', update: 'Updates' };
const VK_LINK = { ok: ['Working', '#1b7f3b'], blocked: ['Blocked from server (open it in a browser)', '#8a6d00'], broken: ['Broken', '#b00020'] };
route(/^\/vk$/, async (_, q) => {
  const tab = VK_TABS.some((t) => t[0] === q.get('tab')) ? q.get('tab') : 'sources';
  const head = '<h1>Vakpati Data</h1><p class="mute">Control page for the judgement and statute engines. The engines read the website list and the manual list from here; a headnote you edit here is locked against automatic drafts.</p>'
    + '<div class="row" style="margin:.6rem 0">' + VK_TABS.map((t) => '<a class="btn ' + (t[0] === tab ? 'gold' : 'ghost') + ' sm" href="#/vk?tab=' + t[0] + '">' + t[1] + '</a>').join(' ') + '</div>';
  view(head + '<p class="mute">Loading...</p>');
  const fail = (e) => view(head + '<div class="card"><p class="err">' + esc(e.message) + '</p></div>');
  try {
    if (tab === 'sources') await vkSources(head);
    else if (tab === 'manual') await vkManual(head);
    else if (tab === 'headnotes') await vkHeadnotes(head, q);
    else await vkDone(head);
    vkLive();
  } catch (e) { fail(e); }
});

// live headnote counts on every tab of this page, refreshed every 15 seconds while the page is open (owner 16.12.2026)
function vkLive() {
  if (window.__vkT) { clearInterval(window.__vkT); window.__vkT = null; }
  const h1 = document.querySelector('h1'); if (!h1 || h1.textContent !== 'Vakpati Data') return;
  let box = document.getElementById('vkLive');
  if (!box) { box = document.createElement('div'); box.id = 'vkLive'; box.className = 'card'; const row = h1.nextElementSibling && h1.nextElementSibling.nextElementSibling; (row || h1).insertAdjacentElement('afterend', box); }
  const n = (o, k) => (o && o[k]) || 0;
  const draw = async () => {
    if (document.hidden) return;
    if (!/^#\/vk/.test(location.hash)) { clearInterval(window.__vkT); window.__vkT = null; return; }
    let r; try { r = await GET('/api/platform/vk/headnote-stats'); } catch (e) { box.innerHTML = '<span class="mute">Headnote counts: ' + esc(e.message) + '</span>'; return; }
    const qd = r.queue || {}, d = r.drafts || {}, g = r.gemini || {}, by = r.notes_by || {};
    const todayG = (g.today || []).map((x) => esc(x.model) + ' ' + x.ok + ' done / ' + x.calls + ' calls' + (x.limited ? ' / ' + x.limited + ' refused' : '')).join('; ') || 'none yet';
    const prov = Object.keys(by).map((k) => esc(k) + ' ' + by[k]).join(', ') || 'none';
    const alive = r.last_local ? esc(String(r.last_local).slice(0, 16)) + ' UTC' : 'never';
    box.innerHTML = '<div class="row sp"><h3 style="margin:0">Headnote campaign, live</h3><span class="mute">' + engDot('hn:all', r.report ? (r.report.working || 0) > 0 : null, 'Headnote worker') + ' updated ' + new Date(r.at).toLocaleTimeString() + ', refreshes every 15 seconds</span></div>'
      + '<div style="overflow-x:auto"><table class="tbl"><tbody>'
      + '<tr><td><b>Headnotes finished</b></td><td><b>' + (r.notes_total || 0) + '</b> in all; <b>' + (r.notes_today || 0) + '</b> today; ' + (r.notes_hour || 0) + ' in the last hour</td></tr>'
      + '<tr><td>By who</td><td>' + prov + '</td></tr>'
      + '<tr><td>Queue</td><td>' + n(qd, 'queued') + ' waiting; ' + n(qd, 'ldrafting') + ' local model drafting; ' + n(qd, 'local-done') + ' ready for Gemini; ' + n(qd, 'gfinishing') + ' Gemini finishing; ' + n(qd, 'local-weak') + ' weak; ' + n(qd, 'failed') + ' failed; ' + n(qd, 'done') + ' done; ' + n(qd, 'skipped') + ' skipped</td></tr>'
      + '<tr><td>Waiting for Claude check</td><td>' + (n(d, 'draft-gemini') + n(d, 'reviewing')) + ' (landmarks and fallbacks); Claude approved ' + n(d, 'approved') + ', corrected ' + n(d, 'corrected') + ', rewritten ' + n(d, 'rewritten') + '</td></tr>'
      + '<tr><td>Gemini</td><td>' + (g.on ? 'on' : 'off') + (g.key ? '' : ', no key') + '; today: ' + todayG + (g.cap ? ' (cap ' + g.cap + ')' : '') + (g.out && g.out.length ? '; daily quota used up' : '') + '</td></tr>'
      + '<tr><td>Local model last draft</td><td>' + alive + '</td></tr>'
      + '</tbody></table></div>';
    // engines working and their output, then the hourly report (owner 16.12.2026)
    const rp = r.report || {}, E = rp.engines || [];
    box.innerHTML += '<h3 style="margin:.9rem 0 .3rem">Engines: ' + (rp.working || 0) + ' of ' + E.length + ' working</h3><div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Engine</th><th>Job</th><th>Working</th><th>Output (all)</th><th>Last hour</th><th>Note</th></tr></thead><tbody>'
      + E.map((e) => '<tr><td>' + esc(e.name) + '</td><td class="mute">' + esc(e.role) + '</td><td>' + engDot('hn:' + e.name, !!e.working, e.working ? 'Yes' : 'No', e.name) + '</td><td>' + (e.total || 0) + '</td><td>' + (e.hour == null ? (e.calls_today || 0) + ' calls today' : e.hour) + '</td><td class="mute">' + esc(e.note || '') + '</td></tr>').join('')
      + '</tbody></table></div><p class="mute">Lists: Gemini ' + JSON.stringify((rp.lanes || {}).gemini || {}).replace(/[{}"]/g, '') + '; Claude (landmarks) ' + JSON.stringify((rp.lanes || {}).claude || {}).replace(/[{}"]/g, '') + '</p>';
    const H = r.hourly || [], sum = (o, re) => Object.keys(o || {}).filter((k) => re.test(k)).reduce((a, k) => a + o[k], 0);
    box.innerHTML += '<h3 style="margin:.9rem 0 .3rem">Hourly report</h3><div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Hour (IST)</th><th>Headnotes finished</th><th>Local</th><th>Gemini</th><th>Claude</th><th>Total so far</th><th>Engines working</th><th>Queue waiting</th></tr></thead><tbody>'
      + (H.length > 1 ? H.slice(0, H.length - 1).map((x, i) => { const p = H[i + 1], bp = x.by_provider || {}, pp = p.by_provider || {};
        const dl = (re) => sum(bp, re) - sum(pp, re); const t = new Date(x.hour + ':00:00Z');
        return '<tr><td>' + t.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + '</td><td><b>' + ((x.total || 0) - (p.total || 0)) + '</b></td><td>' + dl(/^local$/) + '</td><td>' + dl(/gemini/) + '</td><td>' + dl(/claude/) + '</td><td>' + (x.total || 0) + '</td><td>' + (x.working == null ? '' : x.working) + '</td><td>' + ((x.queue || {}).queued || 0) + '</td></tr>'; }).join('')
        : '<tr><td colspan="8" class="mute">The first hourly line appears after the second hour mark.</td></tr>')
      + '</tbody></table></div>';
// text cleaning (OCR fixes and paragraph numbers): pending, done and hourly figures (owner 16.12.2026)
try {
const t = await GET('/api/textfix/status'), tq = t.queue || {}, tc = t.by_court || {}, TH = t.hourly || [], cur = t.current;
const pend = n(tq, 'queued') + n(tq, 'leased');
box.innerHTML += '<h3 style="margin:.9rem 0 .3rem">Text cleaning (OCR fixes and paragraph numbers): ' + engDot('tf:all', !!t.working, t.working ? 'working' : 'not working', 'Text cleaning') + '</h3>'
+ '<div style="overflow-x:auto"><table class="tbl"><tbody>'
+ '<tr><td><b>Judgements cleaned</b></td><td><b>' + n(tq, 'done') + '</b> in all; <b>' + (t.done_today || 0) + '</b> today; ' + (t.done_hour || 0) + ' in the last hour; last one ' + (t.last_done ? esc(String(t.last_done).slice(0, 16)) + ' UTC' : 'none yet') + '</td></tr>'
+ '<tr><td><b>Pending</b></td><td><b>' + pend + '</b> (Supreme Court ' + (n(tc.SC, 'queued') + n(tc.SC, 'leased')) + ', Calcutta High Court ' + (n(tc.CALHC, 'queued') + n(tc.CALHC, 'leased')) + '); skipped ' + n(tq, 'skip') + '; failed ' + n(tq, 'failed') + '</td></tr>'
+ '<tr><td>Working on now</td><td>' + (cur ? esc(cur.court) + ' ' + esc(cur.doc_id) + ', piece ' + (cur.nextchunk + 1) + ' of ' + (cur.total || '?') : 'nothing at this moment') + '</td></tr>'
+ '<tr><td>Order</td><td>Newest decision date first, then earlier years in reverse. Cleaned text goes to the Drive folder Clean_Numbered.</td></tr>'
+ '</tbody></table></div><h3 style="margin:.9rem 0 .3rem">Text cleaning, hourly report</h3><div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Hour (IST)</th><th>Cleaned</th><th>Supreme Court</th><th>Calcutta High Court</th></tr></thead><tbody>'
+ (TH.length ? TH.map((x) => '<tr><td>' + new Date(x.h.replace(' ', 'T') + ':00:00Z').toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + '</td><td><b>' + x.n + '</b></td><td>' + (x.sc || 0) + '</td><td>' + (x.hc || 0) + '</td></tr>').join('') : '<tr><td colspan="4" class="mute">No judgement finished yet.</td></tr>')
+ '</tbody></table></div>';
} catch (e) { box.innerHTML += '<p class="mute">Text cleaning counts: ' + esc(e.message) + '</p>'; }
  };
  draw(); window.__vkT = setInterval(draw, 15000);
  vkMaster(box);
  if (typeof vkDesk === 'function') vkDesk(box);
}

// Master status report panel (owner 16.12.2026): the last 30-minute reports written by the master chat, newest first, read only.
function vkMaster(after) {
  if (window.__vkM) { clearInterval(window.__vkM); window.__vkM = null; }
  let m = document.getElementById('vkMaster');
  if (!m) { m = document.createElement('div'); m.id = 'vkMaster'; m.className = 'card'; after.insertAdjacentElement('afterend', m); }
  const open = window.__vkMopen || (window.__vkMopen = {});
  const LBL = [['worker_jobs', 'Worker jobs, last 30 minutes'], ['cleaning', 'Cleaning'], ['downloads', 'Downloads'], ['bare_acts', 'Bare Acts'], ['rule_books', 'Rule books'], ['owner_queue', 'Owner queue']];
  const show = (v) => (typeof v === 'string' ? esc(v) : '<code style="white-space:pre-wrap;word-break:break-word">' + esc(JSON.stringify(v, null, 1)) + '</code>');
  const ist = (t) => new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const draw = async () => {
    if (document.hidden) return;
    if (!/^#\/vk/.test(location.hash) || !document.body.contains(m)) { clearInterval(window.__vkM); window.__vkM = null; return; }
    let r; try { r = await GET('/api/masterstatus'); } catch (e) { m.dataset.sig = ''; m.innerHTML = '<h3 style="margin:0">Master status report</h3><p class="mute">' + esc(e.message) + '</p>'; return; }
    const R = r.reports || [];
    const age = R.length ? Math.round((Date.now() - new Date(R[0].time).getTime()) / 60000) : null;
    const sig = R.length + '|' + (R[0] ? R[0].time : '') + '|' + age; if (m.dataset.sig === sig) return; m.dataset.sig = sig;
    m.innerHTML = '<div class="row sp"><h3 style="margin:0">Master status report</h3><span class="mute">' + engDot('mc:master', R.length ? age <= 45 : null, 'Master chat', R.length ? 'latest report ' + age + ' minutes ago' : '') + ' ' + (R.length ? 'latest ' + ist(R[0].time) + ' IST, ' + age + ' minutes ago' + (age > 45 ? ' <b style="color:#b00020">(late: one is due every 30 minutes)</b>' : '') : 'no report yet') + '; last ' + (r.keep || 48) + ' kept, refreshes every 15 seconds</span></div>'
      + (R.length ? R.map((x, i) => '<details data-mt="' + esc(x.time) + '"' + (open[x.time] === undefined ? (i === 0 ? ' open' : '') : (open[x.time] ? ' open' : '')) + ' style="margin:.4rem 0;border-top:1px solid #ddd;padding-top:.4rem"><summary><b>' + ist(x.time) + ' IST</b> <span class="mute">' + esc(String(x.text).split('\n')[0].slice(0, 110)) + '</span></summary>'
        + '<div style="white-space:pre-wrap;margin:.4rem 0">' + esc(x.text) + '</div>'
        + '<table class="tbl"><tbody>' + LBL.filter((l) => x[l[0]] !== undefined).map((l) => '<tr><td style="white-space:nowrap"><b>' + l[1] + '</b></td><td>' + show(x[l[0]]) + '</td></tr>').join('') + '</tbody></table></details>').join('')
        : '<p class="mute">The master chat has not posted a report yet.</p>');
    m.querySelectorAll('details').forEach((d) => d.addEventListener('toggle', () => { open[d.dataset.mt] = d.open; }));
  };
  draw(); window.__vkM = setInterval(draw, 15000);
}

async function vkSources(head) {
  const r = await GET('/api/platform/vk/sources'), S = r.sources || [];
  const rows = Object.keys(VK_KIND).map((k) => '<h3>' + VK_KIND[k] + '</h3><table class="tbl"><thead><tr><th>Name</th><th>Address</th><th>Link</th><th></th></tr></thead><tbody>'
    + (S.filter((x) => x.kind === k).map((x) => { const l = VK_LINK[x.link_state];
      return '<tr style="' + (x.active ? '' : 'opacity:.5') + '"><td><input data-n="' + x.id + '" value="' + esc(x.name) + '"></td><td><input data-u="' + x.id + '" value="' + esc(x.url) + '" style="min-width:260px"></td>'
        + '<td>' + (l ? '<span style="color:' + l[1] + '">' + l[0] + '</span><div class="mute">' + esc(String(x.checked_at || '').slice(0, 10)) + '</div>' : '<span class="mute">Not checked yet</span>') + '</td>'
        + '<td><button class="btn sm ghost" data-s="' + x.id + '">Save</button> <button class="btn sm ghost" data-t="' + x.id + ':' + (x.active ? 0 : 1) + '">' + (x.active ? 'Switch off' : 'Switch on') + '</button> <button class="btn sm ghost" data-d="' + x.id + '">Delete</button></td></tr>'; }).join('') || '<tr><td colspan="4" class="mute">None.</td></tr>') + '</tbody></table>').join('');
  view(head + '<div class="card"><div class="row sp"><span class="mute">All links are checked automatically once a month' + (r.checked_at ? '; last check ' + esc(r.checked_at) : '') + '. A site that refuses our server is shown as "blocked", not broken.</span><button class="btn sm" id="vkC">Check all links now</button></div><p class="mute" id="vkCo"></p>' + rows + '</div>'
    + '<form class="card" id="vkF"><h3>Add a website</h3><div class="grid2"><div><label>Name</label><input name="name" required></div><div><label>Kind</label><select name="kind">' + Object.keys(VK_KIND).map((k) => '<option value="' + k + '">' + VK_KIND[k] + '</option>').join('') + '</select></div></div>'
    + '<label>Web address</label><input name="url" placeholder="https://" required><p class="err" hidden></p><button class="btn gold">Add</button></form>');
  const done = () => vkSources(head);
  $('#vkC').onclick = async (e) => { e.target.disabled = true; $('#vkCo').textContent = 'Checking, this takes a minute...'; try { const c = await POST('/api/platform/vk/sources/check', {}); $('#vkCo').textContent = c.ok + ' working, ' + c.blocked + ' blocked from server, ' + c.broken + ' broken.'; setTimeout(done, 1500); } catch (x) { $('#vkCo').textContent = x.message; e.target.disabled = false; } };
  $$('[data-s]').forEach((b) => (b.onclick = async () => { const id = b.dataset.s; try { await PUT('/api/platform/vk/sources/' + id, { name: $('[data-n="' + id + '"]').value, url: $('[data-u="' + id + '"]').value }); done(); } catch (x) { alert(x.message); } }));
  $$('[data-t]').forEach((b) => (b.onclick = async () => { const [id, on] = b.dataset.t.split(':'); try { await PUT('/api/platform/vk/sources/' + id, { active: on === '1' }); done(); } catch (x) { alert(x.message); } }));
  $$('[data-d]').forEach((b) => (b.onclick = async () => { if (!confirm('Delete this website from the list?')) return; try { await DEL('/api/platform/vk/sources/' + b.dataset.d); done(); } catch (x) { alert(x.message); } }));
  $('#vkF').onsubmit = async (e) => { e.preventDefault(); const f = e.target, er = f.querySelector('.err'); er.hidden = true; try { await POST('/api/platform/vk/sources', { name: f.name.value, kind: f.kind.value, url: f.url.value }); done(); } catch (x) { er.textContent = x.message; er.hidden = false; } };
}

async function vkManual(head) {
  const r = await GET('/api/platform/vk/manual'), I = r.items || [];
  view(head + '<form class="card" id="vmF"><h3>Add an Act, Rule or Judgement by hand</h3><p class="mute">It goes into the fetch queue; the engine then fetches it, checks it, analyses it on the usual rules and adds it to Vakpati.</p>'
    + '<div class="grid2"><div><label>What is it</label><select name="kind"><option value="act">Act</option><option value="rule">Rule</option><option value="regulation">Regulation</option><option value="notification">Notification</option><option value="circular">Circular</option><option value="judgement">Judgement</option></select></div>'
    + '<div><label>Name or case title</label><input name="title" required></div></div><label>Web address of the copy (optional)</label><input name="url" placeholder="https://"><label>Note (optional)</label><input name="note">'
    + '<p class="err" hidden></p><button class="btn gold">Add to queue</button></form>'
    + '<div class="card"><h3>Added by hand</h3>' + (I.length ? '<table class="tbl"><tbody>' + I.map((x) => '<tr><td>' + esc(x.kind) + '</td><td>' + esc(x.title) + (x.url ? '<div class="mute" style="word-break:break-all">' + esc(x.url) + '</div>' : '') + '</td><td class="mute">' + esc(String(x.created_at || '').slice(0, 16)) + '</td><td><button class="btn sm ghost" data-x="' + x.id + '">Remove</button></td></tr>').join('') + '</tbody></table>' : '<p class="mute">Nothing yet.</p>') + '</div>');
  $('#vmF').onsubmit = async (e) => { e.preventDefault(); const f = e.target, er = f.querySelector('.err'); er.hidden = true; try { await POST('/api/platform/vk/manual', { kind: f.kind.value, title: f.title.value, url: f.url.value, note: f.note.value }); vkManual(head); } catch (x) { er.textContent = x.message; er.hidden = false; } };
  $$('[data-x]').forEach((b) => (b.onclick = async () => { try { await DEL('/api/platform/vk/manual/' + b.dataset.x); vkManual(head); } catch (x) { alert(x.message); } }));
}

async function vkHeadnotes(head, q) {
  const qq = q.get('q') || '', off = +(q.get('offset') || 0), r = await GET('/api/platform/vk/headnotes?q=' + encodeURIComponent(qq) + '&offset=' + off);
  const qc = {}; (r.queue || []).forEach((x) => { qc[x.status] = x.n; });
  view(head + '<div class="card"><form class="row" id="hqF"><input name="q" placeholder="Search a headnote, party or case number" value="' + esc(qq) + '" style="flex:1;max-width:420px"><button class="btn">Search</button></form>'
    + '<p class="mute">' + r.total + ' headnotes. Queue: ' + (qc.queued || 0) + ' waiting, ' + (qc.claude || 0) + ' with Claude, ' + (qc.done || 0) + ' done. A headnote you save here shows as "manual" and is never overwritten.</p>'
    + '<table class="tbl"><thead><tr><th>Judgement</th><th>Headnote</th><th>By</th><th></th></tr></thead><tbody>' + (r.rows.map((x, i) => '<tr><td>' + esc(x.appellants || '') + (x.respondents ? ' v. ' + esc(x.respondents) : '') + '<div class="mute">' + esc(x.case_number || x.doc_id) + '</div></td><td class="mute">' + esc(x.head) + '</td><td>' + esc(x.provider || '') + '</td><td><button class="btn sm" data-e="' + i + '">Edit</button></td></tr>').join('') || '<tr><td colspan="4" class="mute">No headnote found.</td></tr>') + '</tbody></table>'
    + '<div class="row" style="margin-top:.5rem">' + (off > 0 ? '<a class="btn ghost sm" href="#/vk?tab=headnotes&q=' + encodeURIComponent(qq) + '&offset=' + Math.max(0, off - 30) + '">Previous</a>' : '') + (off + 30 < r.total ? '<a class="btn ghost sm" href="#/vk?tab=headnotes&q=' + encodeURIComponent(qq) + '&offset=' + (off + 30) + '">Next</a>' : '') + '</div></div><div id="hnE"></div>');
  $('#hqF').onsubmit = (e) => { e.preventDefault(); location.hash = '#/vk?tab=headnotes&q=' + encodeURIComponent(e.target.q.value.trim()); };
  $$('[data-e]').forEach((b) => (b.onclick = async () => {
    const x = r.rows[+b.dataset.e]; let d; try { d = (await GET('/api/platform/vk/headnotes/one?folder=' + encodeURIComponent(x.folder) + '&id=' + encodeURIComponent(x.doc_id))).data; } catch (e) { alert(e.message); return; }
    $('#hnE').innerHTML = '<form class="card" id="hnS"><h3>Edit headnote</h3><p class="mute">' + esc((d.appellants || '') + (d.respondents ? ' v. ' + d.respondents : '')) + ' ' + esc(d.case_number || '') + '</p>'
      + '<p class="mute">Every line must end with its supporting paragraph number(s) in square brackets, e.g. [16-18].</p><textarea name="h" rows="12" style="width:100%">' + esc(d.headnote || '') + '</textarea><p class="err" hidden></p><button class="btn gold">Save</button></form>';
    $('#hnE').scrollIntoView({ behavior: 'smooth' });
    $('#hnS').onsubmit = async (e) => { e.preventDefault(); const er = e.target.querySelector('.err'); er.hidden = true; try { await PUT('/api/platform/vk/headnotes/one', { folder: x.folder, id: x.doc_id, headnote: e.target.h.value }); vkHeadnotes(head, q); } catch (z) { er.textContent = z.message; er.hidden = false; } };
  }));
}

async function vkDone(head) {
  const r = await GET('/api/platform/vk/done');
  view(head + '<div class="card"><div class="row sp"><h3>Completed work</h3>' + (r.unseen ? '<button class="btn sm" id="vdS">Mark all as seen (' + r.unseen + ' new)</button>' : '') + '</div>'
    + '<p class="mute">The engines and fetch sessions record here when a Statute is complete or a month of a court\'s judgements is complete.</p>'
    + (r.rows.length ? '<table class="tbl"><tbody>' + r.rows.map((x) => '<tr><td>' + (x.seen ? '' : '<b style="color:#b00020">NEW</b> ') + esc(x.scope) + '</td><td>' + esc(x.what) + '</td><td class="mute">' + esc(String(x.done_at).slice(0, 16)) + '</td></tr>').join('') + '</tbody></table>' : '<p class="mute">Nothing completed yet.</p>')
    + '<form class="row" id="vdF" style="margin-top:.8rem"><select name="scope"><option value="judgement">Judgement</option><option value="statute">Statute</option></select><input name="what" placeholder="e.g. Supreme Court, May 2026: complete" style="flex:1" required><button class="btn">Record</button></form></div>');
  if ($('#vdS')) $('#vdS').onclick = async () => { await POST('/api/platform/vk/done/seen', {}); vkDone(head); };
  $('#vdF').onsubmit = async (e) => { e.preventDefault(); try { await POST('/api/platform/vk/done', { scope: e.target.scope.value, what: e.target.what.value }); vkDone(head); } catch (x) { alert(x.message); } };
}
