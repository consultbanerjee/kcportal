'use strict';
/* ===== Super Admin: Chapters of the portal (which team owns what) ===== */
route(/^\/modules$/, async () => {
  const head = (typeof saTabsHtml === 'function' ? saTabsHtml('modules') : '<h1>Chapters</h1>') + '<p class="mute">The portal is one application divided into chapters. Every file and every database table belongs to exactly one chapter, so a team can rebuild its chapter without disturbing the others. Nothing on this page changes how the portal runs.</p>';
  view(head + '<p class="mute">Loading…</p>');
  let m; try { m = await GET('/api/platform/modules'); } catch (ex) { return view(head + `<div class="card"><p class="err">${esc(ex.message)}</p></div>`); }
  const ch = Object.entries(m.chapters || {}), P = m.problems || {}, X = m.cross_chapter_table_use || {};
  const sum = (k) => ch.reduce((n, [, o]) => n + (o[k] || []).length, 0);
  const rows = ch.map(([k, o]) => `<tr><td><a href="#/modules?c=${esc(k)}"><b>${esc(o.title)}</b></a><div class="mute">${esc(o.does)}</div></td><td>${o.files.length}</td><td>${o.routes.length}</td><td>${o.screens.length}</td><td>${o.tables.length}</td><td>${o.timers.length}</td><td>${(X[k] || []).length}</td></tr>`).join('');
  const prob = [['Files with no chapter', P.unassigned], ['Files in two chapters', P.in_two_chapters], ['Tables with no owner', P.tables_without_owner], ['Tables defined in two files', P.tables_defined_twice], ['Same address offered by two files', P.same_address_two_files]]
    .map(([l, a]) => `<tr><td>${l}</td><td>${(a || []).length ? (a || []).map(esc).join('<br>') : '<span class="mute">none</span>'}</td></tr>`).join('');
  const q = new URLSearchParams((location.hash.split('?')[1]) || ''), sel = q.get('c'), o = sel && m.chapters[sel];
  const list = (t, a) => `<h3>${t} (${a.length})</h3><p class="mute" style="word-break:break-word">${a.length ? a.map(esc).join(', ') : 'none'}</p>`;
  const detail = o ? `<div class="card"><h2>${esc(o.title)}</h2>${list('Files', o.files)}${list('Tables owned', o.tables)}${list('Screens', o.screens)}${list('Background timers', o.timers)}${list('Uses other chapters\' tables', X[sel] || [])}</div>` : '';
  view(head + `<div class="card"><h2>Chapters</h2><table class="tbl"><thead><tr><th>Chapter</th><th>Files</th><th>API routes</th><th>Screens</th><th>Tables</th><th>Timer files</th><th>Files using other chapters' tables</th></tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td><b>Total</b></td><td>${sum('files')}</td><td>${sum('routes')}</td><td>${sum('screens')}</td><td>${sum('tables')}</td><td>${sum('timers')}</td><td>${m.cross_count || 0} uses</td></tr></tfoot></table></div>
    ${detail}<div class="card"><h2>Things to tidy</h2><table class="tbl"><tbody>${prob}</tbody></table></div>`);
});
