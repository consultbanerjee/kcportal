'use strict';
/* ===== Super Admin: Live Desk (owner 16.12.2026, release 76f) =====
   Read-only mirror of the Claims Register Sheet (tabs NOW, RESOURCES, PIPELINES). The Sheet is the truth; this is a copy pushed by the master chat.
   Built with textContent only: nothing from the Sheet is ever put in as HTML. Times arrive as ISO with offset and are compared with the server clock. */
function vkDesk(after) {
  if (window.__vkD) { clearInterval(window.__vkD); window.__vkD = null; }
  let m = document.getElementById('vkDesk');
  if (!m) { m = document.createElement('div'); m.id = 'vkDesk'; m.className = 'card'; after.insertAdjacentElement('afterend', m); }
  const T = [
    ['now', 'Live claims (NOW)', [['area', 'Area'], ['key', 'Key'], ['mode', 'Mode'], ['worker', 'Worker'], ['task', 'Task'], ['since', 'Since'], ['expires', 'Expires'], ['status', 'Status'], ['claim_id', 'Claim']]],
    ['resources', 'Who is using what, and what is free', [['resource', 'Resource'], ['kind', 'Kind'], ['status', 'Status'], ['used_by', 'Used by'], ['free_for', 'Free for'], ['note', 'Note']]],
    ['pipelines', 'Is the pipeline working', [['pipeline', 'Pipeline'], ['step', 'Step'], ['working', 'Working'], ['last_proof', 'Last proof'], ['owner_of_work', 'Worker'], ['note', 'Note']]],
  ];
  const el = (tag, txt, st) => { const e = document.createElement(tag); if (txt !== undefined) e.textContent = txt; if (st) e.style.cssText = st; return e; };
  const isoT = (v) => (/^\d{4}-\d{2}-\d{2}T/.test(String(v)) ? Date.parse(v) : NaN);
  const hhmm = (v) => { const t = isoT(v); return Number.isFinite(t) ? new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }) : (v ? '?' : ''); };
  const GOOD = /^(WORKING|FREE|DONE|OK)$/, BAD = /^(FAILED|STALE|BLOCKED|NOT_WORKING)$/, WARN = /^(QUEUED|PAUSED|WAITING_OWNER|UNKNOWN|NOT_YET_RUN|PARTLY_DONE|NOT_INSTALLED)$/;
  const draw = async () => {
    if (document.hidden) return;
    if (!/^#\/vk/.test(location.hash) || !document.body.contains(m)) { clearInterval(window.__vkD); window.__vkD = null; return; }
    let r; try { r = await GET('/api/livedesk'); } catch (e) { m.replaceChildren(el('h3', 'Live desk', 'margin:0'), el('p', e.message, 'color:#b00020')); return; }
    const d = r.desk, nowT = Date.parse(r.now);
    const head = el('div', undefined, 'display:flex;justify-content:space-between;flex-wrap:wrap;gap:.4rem');
    head.append(el('h3', 'Live desk', 'margin:0'));
    if (!d) { m.replaceChildren(head, el('p', 'No desk has been pushed yet. The Google Sheet Vakpati_Claims_Register is the truth.', 'color:#666')); return; }
    const st = Date.parse(d.source_time), age = Number.isFinite(st) && Number.isFinite(nowT) ? Math.max(0, Math.round((nowT - st) / 60000)) : null;
    const col = age === null ? '#b00020' : age > 45 ? '#b00020' : age > 35 ? '#8a6d00' : '#1b7f3b';
    head.append(el('span', age === null ? 'Sheet read time unknown' : 'Sheet read ' + age + ' min ago' + (age > 45 ? ' (late)' : ''), 'color:' + col + ';font-weight:600'));
    const kids = [head, el('p', 'A read-only copy. The Google Sheet Vakpati_Claims_Register is the truth for every worker; this view refreshes every 60 seconds and is only as new as the last push.', 'color:#666;margin:.3rem 0')];
    for (const [k, title, cols] of T) {
      const rows = d[k] || [];
      kids.push(el('h3', title + ' (' + rows.length + ')', 'margin:.8rem 0 .3rem'));
      const wrap = el('div', undefined, 'overflow-x:auto'), tb = el('table'); tb.className = 'tbl';
      const hr = el('tr'); cols.forEach((c) => hr.append(el('th', c[1]))); const th = el('thead'); th.append(hr); tb.append(th);
      const body = el('tbody');
      if (!rows.length) { const tr = el('tr'), td = el('td', 'none', 'color:#666'); td.colSpan = cols.length; tr.append(td); body.append(tr); }
      for (const row of rows) {
        const tr = el('tr');
        const stale = k === 'now' && /^(OPEN|QUEUED)$/.test(row.status || '') && Number.isFinite(isoT(row.expires)) && isoT(row.expires) < nowT;
        for (const [f] of cols) {
          let v = row[f] || '', css = '';
          if (f === 'since' || f === 'expires') v = hhmm(v);
          if (f === 'status' && stale) { v = 'STALE'; css = 'color:#b00020;font-weight:600'; }
          else if (f === 'status' || f === 'working') css = GOOD.test(v) ? 'color:#1b7f3b;font-weight:600' : BAD.test(v) ? 'color:#b00020;font-weight:600' : WARN.test(v) ? 'color:#8a6d00;font-weight:600' : '';
          tr.append(el('td', v, css));
        }
        body.append(tr);
      }
      tb.append(body); wrap.append(tb); kids.push(wrap);
    }
    m.replaceChildren(...kids);
  };
  draw(); window.__vkD = setInterval(draw, 60000);
}
