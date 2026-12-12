'use strict';
// Pure parser for court cause-list pages (no database): used by lib/vclinks.js and by the weekly GitHub Action.
const okHost = (u) => { try { const h = new URL(u).hostname; return /(^|\.)zoom\.us$|(^|\.)zoom\.com$|^teams\.microsoft\.com$|^meet\.google\.com$/i.test(h); } catch (e) { return false; } };
const meetId = (u) => { const m = String(u).match(/\/j\/(\d+)/); return m ? m[1] : ''; };

// court room -> links in one cause-list page (HTML). A link belongs to the nearest "COURT NO. n" heading before it.
function parse(html) {
  html = String(html || '').replace(/&nbsp;|&#160;/gi, ' ');
  const marks = []; let m;
  const rc = /COURT\s*(?:NO\.?|ROOM(?:\s*NO\.?)?)\s*:?\s*(\d{1,4})\b/gi;
  while ((m = rc.exec(html))) marks.push({ i: m.index, t: 'c', v: m[1] });
  const rl = /href\s*=\s*["']([^"']*(?:zoom\.us|zoom\.com|teams\.microsoft\.com|meet\.google\.com)[^"']*)["']/gi;
  while ((m = rl.exec(html))) { const u = m[1].replace(/&amp;/g, '&').trim(); if (okHost(u)) marks.push({ i: m.index, t: 'l', v: u }); }
  marks.sort((a, b) => a.i - b.i);
  let cur = null; const cnt = {};
  for (const k of marks) {
    if (k.t === 'c') cur = k.v;
    else if (cur) { cnt[cur] = cnt[cur] || {}; cnt[cur][k.v] = (cnt[cur][k.v] || 0) + 1; }
  }
  const out = {};
  for (const [room, links] of Object.entries(cnt)) out[room] = Object.entries(links).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  return out;
}

module.exports = { parse, okHost, meetId };
