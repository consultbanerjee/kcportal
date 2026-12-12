'use strict';
// Used by the weekly GitHub Action: fetch recent Calcutta HC daily lists, parse the Zoom link per court room, POST to the portal.
const V = require('../lib/vclinks-parse');
const BASE = 'https://calcuttahighcourt.gov.in/downloads/old_cause_lists/';
const URLP = (process.env.VC_URL || 'https://app.vakpatilabs.com').replace(/\/$/, ''), TOKEN = process.env.VC_TOKEN || '';
if (!TOKEN) { console.error('VC_TOKEN missing'); process.exit(1); }
const dd = (d) => String(d.getUTCDate()).padStart(2, '0') + String(d.getUTCMonth() + 1).padStart(2, '0') + d.getUTCFullYear();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const got = {}, merged = {}; let sent = 0, blocked = 0, first = true, newest = null;
  for (let back = -1; back <= 7 && (got.AS || 0) + (got.OS || 0) < 4; back++) {
    const d = new Date(Date.now() + 5.5 * 3600e3 - back * 864e5); if (d.getUTCDay() === 0) continue;
    for (const f of ['AS/cla' + dd(d) + '.html', 'OS/cl' + dd(d) + '.html']) {
      const side = f.slice(0, 2); if ((got[side] || 0) >= 2) continue;
      if (!first) await sleep(2500); first = false;
      const r = await fetch(BASE + f, { headers: { 'User-Agent': 'VakpatiVC/1.0' } }).catch(() => null);
      if (!r) continue;
      if (r.status === 403 || r.status === 429) { blocked++; continue; }
      if (r.status !== 200) continue;
      const rooms = V.parse(await r.text()); if (!Object.keys(rooms).length) continue;
      for (const [rm, lk] of Object.entries(rooms)) if (!merged[rm]) merged[rm] = lk; // newest list wins
      if (!newest) newest = d.toISOString().slice(0, 10); got[side] = (got[side] || 0) + 1; console.log(f, Object.keys(rooms).length, 'rooms read');
    }
  }
  if (Object.keys(merged).length) {
    const res = await fetch(URLP + '/api/vclinks/ingest', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-vc-token': TOKEN }, body: JSON.stringify({ source: 'calcutta-hc', list_date: newest, rooms: merged }) });
    console.log('ingest ->', res.status); if (res.ok) sent++;
  }
  console.log('sent', sent, 'blocked', blocked);
  if (!sent) process.exit(1);
})();
