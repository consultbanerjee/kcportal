'use strict';
/* ===== Super Admin: Control Centre (75c) - switch sections and features for all firms or one firm ===== */
route(/^\/control$/, async (_, p) => {
  const firm = Number(p.get('firm')) || 0;
  const head = '<div class="row sp"><h1 style="margin:0">Control Centre</h1></div><p class="mute">Switch a section or feature on or off for every firm, or for one firm. Nothing is switched until you choose. A firm setting beats the platform default. Clients and you are never locked out.</p>';
  view(head + '<p class="mute">Loading…</p>');
  let D; try { D = await GET('/api/platform/controls' + (firm ? '?firm=' + firm : '')); } catch (ex) { return view(head + `<div class="card"><p class="err">${esc(ex.message)}</p></div>`); }
  const opts = `<option value="0">All firms (platform default)</option>` + D.firms.map((f) => `<option value="${f.id}" ${f.id === D.firm ? 'selected' : ''}>${esc(f.name)}${f.overrides ? ' (' + f.overrides + ' own)' : ''}${f.active ? '' : ' - disabled'}</option>`).join('');
  const seg = (it) => `<span class="${D.firm ? 'ctl-seg' : 'ctl-sw'}" role="group" aria-label="${esc(it.label)}">` + (D.firm ? ['inherit', 'on', 'off'] : ['on', 'off']).map((s) => `<button type="button" class="btn sm ${(D.firm ? it.firm : it.global) === s ? '' : 'ghost'}" data-k="${esc(it.key)}" data-s="${s}" aria-pressed="${(D.firm ? it.firm : it.global) === s}">${s === 'inherit' ? 'Same as default' : s === 'on' ? 'On' : 'Off'}</button>`).join(' ') + '</span>';
  const rows = (g) => D.items.filter((it) => it.group === g).map((it) => `<tr><td><b>${esc(it.label)}</b></td><td>${seg(it)}</td><td>${it.effective === 'on' ? pill('on', 'ok') : pill('off', 'bad')} <span class="mute">${esc(it.reason)}</span></td></tr>`).join('');
  let H = []; try { H = (await GET('/api/platform/controls/history' + (firm ? '?firm=' + firm : ''))).rows; } catch (e) { /* history optional */ }
  const hist = `<div class="card"><h2>Recent changes</h2>${H.length ? `<table class="tbl"><thead><tr><th>When</th><th>Where</th><th>Switch</th><th>Change</th><th></th></tr></thead><tbody>${H.slice(0, 15).map((r) => `<tr><td>${esc(String(r.at).slice(0, 16))}</td><td>${r.firm_id ? esc(r.firm_name || 'Firm ' + r.firm_id) : 'All firms'}</td><td>${esc(r.label)}</td><td>${esc(r.old_state)} to ${esc(r.new_state)}</td><td><button type="button" class="btn sm ghost" data-rb="${r.id}">Undo</button></td></tr>`).join('')}</tbody></table>` : '<p class="mute">No changes yet.</p>'}</div>`;
  const blocks = D.groups.map((g) => (D.items.some((it) => it.group === g) ? `<div class="card"><h2>${esc(g)}</h2><table class="tbl"><thead><tr><th>Section or feature</th><th>Setting</th><th>Result</th></tr></thead><tbody>${rows(g)}</tbody></table></div>` : '')).join('');
  view(`${head}<div class="card"><div class="row sp"><label>Applies to <select id="ctlfirm">${opts}</select></label><span class="row">${D.firm ? '<button type="button" class="btn sm ghost" id="ctlreset">Reset this firm to defaults</button>' : ''}<span class="mute">${D.defaults_off} switched off for all firms</span></span></div></div>${blocks}
    <p class="mute">Always on, no switch: Home, Search, Cases, Hearings, Clients, Contacts, Settings tab, My account and sign-in. Other service switches (Claude, court data, Meet and so on) stay under Firms → Services.</p>${hist}`);
  $('#ctlfirm').onchange = (e) => { location.hash = '#/control' + (e.target.value !== '0' ? '?firm=' + e.target.value : ''); };
  const rs = $('#ctlreset'); if (rs) rs.onclick = async () => { try { const r = await POST('/api/platform/controls/reset', { firm: D.firm }); toast(r.cleared + ' cleared'); go(); } catch (ex) { toast(ex.message, true); } };
  document.querySelectorAll('button[data-rb]').forEach((b) => { b.onclick = async () => { try { await POST('/api/platform/controls/rollback/' + b.dataset.rb, {}); toast('Undone'); go(); } catch (ex) { toast(ex.message, true); } }; });
  document.querySelectorAll('button[data-k]').forEach((b) => { b.onclick = async () => {
    try { await PUT('/api/platform/controls', { firm: D.firm || 0, key: b.dataset.k, state: b.dataset.s }); toast('Saved'); go(); } catch (ex) { toast(ex.message, true); }
  }; });
});
