/* ===== Fetch from SARTHAC (matter page) ===== */
async function sarthacCard(id, m) {
  const fx = document.querySelector('#fx'); if (!fx) return;
  const host = fx.closest('.card'); if (!host) return;
  let st; try { st = await GET('/api/matters/' + id + '/sarthac'); } catch (e) { return; }
  if (!st.enabled) return;
  const box = document.createElement('div'); box.className = 'card'; host.parentNode.insertBefore(box, host);
  const draw = (s) => {
    const r = s.row;
    const when = r && r.fetched_at ? new Date(r.fetched_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '';
    box.innerHTML = '<div class="row sp"><h2>Fetch from SARTHAC</h2><button class="btn sm" id="sf">' + (r && r.status === 'done' ? 'Fetch again' : 'Fetch petition') + '</button></div>' +
      (s.eligible ? '<p class="mute">' + esc(s.case_no) + ' - ' + (r ? esc(r.note || r.status) : 'Not fetched yet') + (when ? ' - last fetched ' + esc(when) + ' IST' : '') + '</p>' + (r && r.file_name ? '<p class="mute">Saved as <b>' + esc(r.file_name) + '</b> in Files &gt; Final.</p>' : '')
        : '<p class="mute">Enter a Calcutta High Court case number (for example WPA 34529 of 2026) and set the forum to Calcutta High Court (Edit case).</p>');
    const b = box.querySelector('#sf');
    if (b) { b.disabled = !s.eligible; b.onclick = async () => { b.disabled = true; try { await POST('/api/matters/' + id + '/sarthac-fetch', {}); toast('Fetching from SARTHAC...'); poll(); } catch (e) { toast(e.message, true); b.disabled = false; } }; }
  };
  const poll = async () => {
    for (let i = 0; i < 80; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      if (!document.body.contains(box)) return;
      try {
        const s = await GET('/api/matters/' + id + '/sarthac'); draw(s);
        if (s.row && /done|failed/.test(s.row.status)) { const f = document.querySelector('#fx'); if (s.row.status === 'done' && f && typeof explorer === 'function') explorer(f, { client: m.client_id, scopeName: m.client_name, cli: false }); return; }
      } catch (e) { /* keep waiting */ }
    }
  };
  draw(st); if (st.row && /queued|running/.test(st.row.status)) poll();
}
