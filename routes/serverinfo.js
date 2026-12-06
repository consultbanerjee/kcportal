'use strict';
// Super Admin "Server and renewals": renewal reminders, how the server is running, and storage use of the server and Google Drive.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const L = require('../lib');
const AI = require('../aicore');
const { db } = L;

db.exec(`CREATE TABLE IF NOT EXISTS server_stats (t TEXT PRIMARY KEY, load1 REAL, mem_pct REAL, disk_pct REAL, rss_mb REAL, data_mb REAL)`);
const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const run = (cmd, args, ms = 20000) => new Promise((r) => execFile(cmd, args, { timeout: ms, maxBuffer: 4e6 }, (e, out) => r(e ? '' : String(out))));

async function disk() {
  const o = (await run('df', ['-kP', DATA])).trim().split('\n')[1]; if (!o) return null;
  const c = o.split(/\s+/), total = +c[1] * 1024, used = +c[2] * 1024, free = +c[3] * 1024;
  return { total, used, free, pct: Math.round((used / total) * 1000) / 10 };
}
let duCache = { at: 0, rows: [] };
async function dataSizes() {
  if (Date.now() - duCache.at < 10 * 60e3) return duCache.rows;
  const rows = [];
  try {
    for (const n of fs.readdirSync(DATA)) {
      const o = (await run('du', ['-sk', path.join(DATA, n)], 60000)).split(/\s+/)[0];
      rows.push({ name: n, mb: Math.round((+o || 0) / 1024) });
    }
  } catch (e) {}
  rows.sort((a, b) => b.mb - a.mb); duCache = { at: Date.now(), rows }; return rows;
}
async function driveQuota() {
  let D; try { D = require('./drive'); } catch (e) { return { error: 'Drive module not loaded' }; }
  for (const f of db.prepare("SELECT id FROM tenants WHERE kind='firm' AND active=1 ORDER BY id").all()) {
    try {
      if (!D.connected(f.id)) continue;
      const j = await D.call(f.id, 'GET', 'https://www.googleapis.com/drive/v3/about?fields=storageQuota,user(emailAddress)');
      const q = j.storageQuota || {}; return { email: j.user && j.user.emailAddress, limit: +q.limit || 0, usage: +q.usage || 0, inDrive: +q.usageInDrive || 0, trash: +q.usageInDriveTrash || 0 };
    } catch (e) { return { error: String(e.message).slice(0, 160) }; }
  }
  return { error: 'Google Drive is not connected for any firm.' };
}

async function sample() {
  try {
    const d = await disk(), mem = (os.totalmem() - os.freemem()) / os.totalmem() * 100;
    db.prepare('INSERT OR REPLACE INTO server_stats(t,load1,mem_pct,disk_pct,rss_mb,data_mb) VALUES (?,?,?,?,?,?)').run(new Date().toISOString().slice(0, 16), os.loadavg()[0], Math.round(mem * 10) / 10, d ? d.pct : null, Math.round(process.memoryUsage().rss / 1048576), duCache.rows.reduce((a, r) => a + r.mb, 0));
    db.prepare("DELETE FROM server_stats WHERE t < ?").run(new Date(Date.now() - 30 * 86400e3).toISOString().slice(0, 16));
  } catch (e) {}
}
const SEED = [
  { name: 'Server (Hostinger KVM 2 VPS)', due: '', note: 'Auto-renewal is on; keep the card valid', url: 'https://hpanel.hostinger.com', src: 'hostinger', cycle: 'monthly' },
  { name: 'Domain kclegal.us', due: '', note: 'Set the expiry date from the registrar', url: '' },
  { name: 'Domain kclegal.in', due: '', note: 'Set the expiry date from the registrar', url: '' },
  { name: 'Anthropic (Claude plan and API credits)', due: '', note: 'Monthly plan renewal; keep API credits topped up', url: 'https://console.anthropic.com' },
  { name: 'Google Drive storage (Google One)', due: '', note: 'Storage plan renewal', url: 'https://one.google.com' },
  { name: 'Website hosting (kclegal.us WordPress)', due: '', note: 'Hosting renewal', url: '' },
  { name: 'WhatsApp / Meta and SMS balances', due: '', note: 'Check message credits', url: '' },
];
const renewals = () => {
  let r = null; try { r = JSON.parse(AI.getS(0, 'renewals', 'null')); } catch (e) {}
  if (!Array.isArray(r)) { r = SEED.map((x, i) => ({ id: i + 1, ...x })); AI.setS(0, 'renewals', JSON.stringify(r)); }
  // older lists: the Hostinger server line is read from Hostinger and renews monthly
  let ch = false; for (const x of r) if (/hostinger/i.test(x.name) && /vps|kvm|server/i.test(x.name) && !x.src) { x.src = 'hostinger'; x.cycle = x.cycle || 'monthly'; ch = true; }
  if (ch) AI.setS(0, 'renewals', JSON.stringify(r));
  return r;
};
/* Keeping renewal dates right without anyone typing them (v7.2):
   1. Hostinger lines (src "hostinger") are read from Hostinger's own API every 6 hours, so a renewal shows within hours.
      Needs a Hostinger API token (hPanel > Account > API), saved encrypted by the Super Admin.
   2. Any other line with a renewal cycle (monthly / quarterly / yearly) that is set to renew by itself is moved forward
      by one cycle once its date has passed, and is marked "please confirm" until someone saves the date. */
const CYC = { monthly: 1, quarterly: 3, halfyearly: 6, yearly: 12 };
const isoIST = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const addMonths = (d, m) => { const [y, mo, da] = d.split('-').map(Number); const x = new Date(Date.UTC(y, mo - 1 + m, 1)); const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate(); x.setUTCDate(Math.min(da, last)); return x.toISOString().slice(0, 10); };
const dateIn = (v) => { const m = String(v || '').match(/^(\d{4}-\d{2}-\d{2})/); return m ? m[1] : ''; };
async function hostingerSubs(token) {
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const r = await fetch('https://developers.hostinger.com/api/billing/v1/subscriptions?per_page=100&page=' + page, { headers: { Authorization: 'Bearer ' + token, accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    if (r.status === 401) throw new Error('Hostinger refused the API token. Please set a new token.');
    if (!r.ok) throw new Error('Hostinger answered ' + r.status + '.');
    const j = await r.json(); const list = Array.isArray(j) ? j : (j.data || []);
    out.push(...list); if (!list.length || !(j.meta && j.meta.last_page > page)) break;
  }
  return out;
}
const subDate = (s) => { // the subscription's paid-up date, whatever the field is called
  const keys = Object.keys(s || {}).filter((k) => /expire|expiry|next_billing|renew.*(at|date)|valid_until|ends?_at/i.test(k));
  const ds = keys.map((k) => dateIn(s[k])).filter(Boolean).sort(); return ds[ds.length - 1] || '';
};
const subText = (s) => [s.name, s.product, s.product_name, s.plan, s.title, s.resource_name, s.domain, s.hostname].filter(Boolean).join(' ');
async function syncRenewals() {
  const r = renewals(), today = isoIST(), st = { at: new Date().toISOString(), msgs: [] };
  const token = AI.secret(0, 'hostinger_api');
  if (r.some((x) => x.src === 'hostinger')) {
    if (!token) st.msgs.push('Hostinger is not connected: add the API token to read the server date by itself.');
    else {
      try {
        const subs = await hostingerSubs(token); st.hostinger = subs.length;
        for (const x of r.filter((y) => y.src === 'hostinger')) {
          const want = /vps|kvm|server/i.test(x.name) ? /vps|kvm|virtual|server/i : new RegExp((x.name.match(/[a-z0-9-]+\.[a-z.]+/i) || [x.name])[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
          const cand = subs.filter((s) => (x.hsub && String(s.id) === String(x.hsub)) || want.test(subText(s))).map((s) => ({ s, d: subDate(s) })).filter((c) => c.d).sort((a, b) => (a.d < b.d ? 1 : -1));
          if (!cand.length) { st.msgs.push(`"${x.name}": no matching Hostinger subscription found.`); continue; }
          const c = cand[0]; x.hsub = String(c.s.id || ''); if (x.due !== c.d) st.msgs.push(`"${x.name}": ${x.due || 'no date'} → ${c.d} (from Hostinger).`);
          x.due = c.d; x.synced = today; delete x.rolled;
        }
      } catch (e) { st.error = e.message; st.msgs.push(e.message); }
    }
  }
  for (const x of r) {
    const m = CYC[x.cycle]; if (!m || !x.due || x.due >= today || (x.src === 'hostinger' && x.synced === today)) continue;
    let d = x.due; while (d < today) d = addMonths(d, m);
    st.msgs.push(`"${x.name}": date passed, moved one ${x.cycle.replace('ly', '')} forward to ${d} — please confirm the renewal went through.`);
    x.due = d; x.rolled = today;
  }
  AI.setS(0, 'renewals', JSON.stringify(r)); AI.setS(0, 'renewals_sync', JSON.stringify(st));
  return st;
}
const daysTo = (d) => (d ? Math.ceil((new Date(d + 'T00:00:00+05:30') - Date.now()) / 86400e3) : null);

function startWorker() {
  const t = setInterval(sample, 10 * 60e3), f = setTimeout(async () => { await dataSizes(); sample(); }, 60e3); t.unref && t.unref(); f.unref && f.unref();
  const rs = () => syncRenewals().catch((e) => console.error('renewals sync', e.message));
  const r1 = setTimeout(rs, 90e3), r2 = setInterval(rs, 6 * 3600e3); r1.unref && r1.unref(); r2.unref && r2.unref();
}

module.exports = (app) => {
  const SA = L.need('superadmin');
  app.get('/api/platform/server', SA, async (req, res) => {
    const [d, du, drive] = await Promise.all([disk(), dataSizes(), driveQuota()]);
    const hist = db.prepare('SELECT t,load1,mem_pct,disk_pct FROM server_stats WHERE t>=? ORDER BY t').all(new Date(Date.now() - 3 * 86400e3).toISOString().slice(0, 16));
    let dbMb = 0; try { dbMb = Math.round(fs.statSync(path.join(DATA, 'portal.db')).size / 1048576); } catch (e) {}
    res.json({
      now: { load: os.loadavg(), cpus: os.cpus().length, mem_total: os.totalmem(), mem_free: os.freemem(), uptime: os.uptime(), proc_up: process.uptime(), rss_mb: Math.round(process.memoryUsage().rss / 1048576), node: process.version, disk: d, db_mb: dbMb },
      data: du, drive, history: hist, renewals: renewals().map((r) => ({ ...r, days: daysTo(r.due) })),
      renewals_sync: (() => { try { return JSON.parse(AI.getS(0, 'renewals_sync', 'null')); } catch (e) { return null; } })(), hostinger: !!AI.secret(0, 'hostinger_api'),
    });
  });
  app.get('/api/platform/renewals/soon', SA, (req, res) => res.json(renewals().map((r) => ({ ...r, days: daysTo(r.due) })).filter((r) => r.days !== null && r.days <= 30).sort((a, b) => a.days - b.days)));
  app.put('/api/platform/renewals', SA, (req, res) => {
    const prev = renewals();
    const arr = (Array.isArray(req.body.renewals) ? req.body.renewals : []).slice(0, 60).map((r, i) => { const o = prev.find((x) => x.name === r.name) || {}; const due = /^\d{4}-\d{2}-\d{2}$/.test(r.due || '') ? r.due : '';
      const x = { id: i + 1, name: L.str(r.name, 120), due, note: L.str(r.note, 200), url: /^https:\/\//.test(r.url || '') ? L.str(r.url, 300) : '',
        src: (r.src !== undefined ? r.src : o.src) === 'hostinger' ? 'hostinger' : '', cycle: CYC[r.cycle !== undefined ? r.cycle : o.cycle] ? (r.cycle !== undefined ? r.cycle : o.cycle) : '' };
      if (o.hsub) x.hsub = o.hsub; if (o.synced && due === o.due) x.synced = o.synced; if (o.rolled && due === o.due) x.rolled = o.rolled; return x; }).filter((r) => r.name);
    AI.setS(0, 'renewals', JSON.stringify(arr)); res.json({ ok: true });
  });
  app.post('/api/platform/renewals/sync', SA, async (req, res) => { try { res.json(await syncRenewals()); } catch (e) { res.status(500).json({ error: e.message }); } });
  app.put('/api/platform/renewals/hostinger', SA, async (req, res) => {
    const tok = L.str((req.body || {}).token, 400).trim();
    if (tok && !/^[A-Za-z0-9._|-]{20,400}$/.test(tok)) return res.status(400).json({ error: 'That does not look like a Hostinger API token.' });
    if (tok) { try { await hostingerSubs(tok); } catch (e) { return res.status(400).json({ error: e.message }); } }
    AI.setSecret(0, 'hostinger_api', tok);
    try { require('../db').audit(0, req.user.id, 'hostinger_token', 'settings', 0, tok ? 'set' : 'removed', L.ip(req)); } catch (e) { /* the record is optional */ }
    res.json({ ok: true, connected: !!tok, sync: tok ? await syncRenewals().catch((e) => ({ error: e.message })) : null });
  });
};
Object.assign(module.exports, { startWorker, sample, syncRenewals, addMonths, subDate });
