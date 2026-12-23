'use strict';
// SUPER ADMIN "Acts keep-updated" (owner order 18.12.2026): the portal itself looks once a week at the official listings for Amendment Acts,
// ordinances and repeals, matches each to the Act(s) it amends and lists the Acts that have a newer amendment waiting. No Claude usage.
//   GET  /api/actamend/watch              the waiting list, the instruments that need a person to pick the Act, the court-judgment flags
//   POST /api/actamend/sources {urls}     the official listing addresses (kept on the server, never shown back)
//   POST /api/actamend/check              run the check now
//   POST /api/actamend/item/:key/(dismiss|comm|reopen)
//   POST /api/actamend/judg {act_id, section, ref, note}   flag a court judgment on an Act (a flag only; the Act text is never changed)
//   DELETE /api/actamend/judg/:id
// Limits kept on purpose: (a) commencement by a separate notification is flagged for a manual check, never guessed; (b) Rules and notifications under an Act are a
// second pass, not done here; (c) judgments never change the Act text.
const L = require('../lib');
const B = require('../lib/bare');
const W = require('../lib/actwatch');
const { db, audit } = require('../db');

db.exec(`CREATE TABLE IF NOT EXISTS actwatch_items (
  key TEXT PRIMARY KEY, kind TEXT, title TEXT, year INTEGER, date TEXT, targets TEXT, multi INTEGER DEFAULT 0, status TEXT DEFAULT 'new',
  comm_checked INTEGER DEFAULT 0, found_at TEXT NOT NULL, seen_at TEXT NOT NULL)`);
db.exec(`CREATE TABLE IF NOT EXISTS actwatch_applied (act_id TEXT NOT NULL, key TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (act_id, key))`);
db.exec(`CREATE TABLE IF NOT EXISTS actwatch_judg (id INTEGER PRIMARY KEY AUTOINCREMENT, act_id TEXT NOT NULL, section TEXT, ref TEXT, note TEXT, created_at TEXT NOT NULL)`);

const getS = (k, d) => { try { const r = db.prepare('SELECT value FROM firm_settings WHERE tenant_id=0 AND key=?').get(k); return r && r.value != null ? r.value : d; } catch (e) { return d; } };
const setS = (k, v) => db.prepare('INSERT INTO firm_settings(tenant_id,key,value) VALUES (0,?,?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value').run(k, String(v));
const now = () => new Date().toISOString();
const sources = () => { try { const a = JSON.parse(getS('actwatch_sources', '[]')); return Array.isArray(a) ? a.filter((u) => /^https:\/\//i.test(u)).slice(0, 6) : []; } catch (e) { return []; } };

// an amendment applied through Add Acts is not listed again
function markApplied(actId, title, year) { try { db.prepare('INSERT OR IGNORE INTO actwatch_applied(act_id,key,at) VALUES (?,?,?)').run(actId, require('../lib/actamend').nb(title) + year, now()); } catch (e) { /* */ } }

async function getText(url) {
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; legal-research)', Accept: 'text/html,text/plain' } });
  if (!r.ok) throw new Error('status ' + r.status);
  const ct = String(r.headers.get('content-type') || '');
  if (!/text\/|html|xml/i.test(ct)) throw new Error('not a text page');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 4 * 1024 * 1024) throw new Error('page too large');
  return W.plain(buf.toString('utf8'));
}

let running = false;
async function check() {
  if (running) return { ok: false, note: 'A check is already running.' };
  running = true;
  const res = { ok: true, sources: 0, failed: 0, found: 0, new: 0 };
  try {
    const urls = sources(); res.sources = urls.length;
    if (!urls.length) { res.ok = false; res.note = 'No official listing address has been saved yet.'; return res; }
    const rows = B.CEN_ROWS(), ready = B.readyMap();
    const up = db.prepare(`INSERT INTO actwatch_items(key,kind,title,year,date,targets,multi,found_at,seen_at) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET date=COALESCE(excluded.date,actwatch_items.date), targets=excluded.targets, multi=excluded.multi, seen_at=excluded.seen_at`);
    for (const u of urls) {
      try {
        const items = W.match(W.parseListing(await getText(u)), rows, ready); res.found += items.length;
        for (const it of items) {
          const had = db.prepare('SELECT 1 FROM actwatch_items WHERE key=?').get(it.key);
          up.run(it.key, it.kind, it.title, it.year, it.date, JSON.stringify(it.targets), it.multi ? 1 : 0, now(), now());
          if (!had) res.new++;
        }
      } catch (e) { res.failed++; }
    }
    if (res.failed === urls.length) { res.ok = false; res.note = 'None of the saved listings could be read.'; }
    return res;
  } finally { setS('actwatch_last', now()); setS('actwatch_result', JSON.stringify(res)); running = false; }
}

function view() {
  const ready = B.readyMap(), items = db.prepare("SELECT * FROM actwatch_items WHERE status!='dismissed' ORDER BY COALESCE(date, year||'-00-00') DESC").all();
  const applied = new Set(db.prepare("SELECT act_id||'|'||key AS k FROM actwatch_applied").all().map((r) => r.k));
  const byAct = {}, other = [];
  for (const it of items) {
    const tg = JSON.parse(it.targets || '[]'), row = { key: it.key, kind: it.kind, title: it.title, year: it.year, date: it.date, comm_checked: !!it.comm_checked, status: it.status };
    let placed = false;
    if (!it.multi) for (const t of tg) {
      const st = ready[t.id] && ready[t.id].act; if (!st || applied.has(t.id + '|' + it.key) || !W.waiting(it, st.as_on)) continue;
      (byAct[t.id] = byAct[t.id] || { act_id: t.id, name: t.name, as_on: st.as_on || null, items: [] }).items.push(row); placed = true;
    }
    if (!placed && (it.multi || !tg.length) && it.status === 'new') other.push({ ...row, targets: tg.map((t) => t.name), why: it.kind === 'repeal' ? 'Repeal: check which Acts are affected' : tg.length > 1 ? 'More than one Act has this name; pick the right one' : tg.length ? 'Affects several Acts' : 'The Act it amends was not found in the register' });
  }
  return { waiting: Object.values(byAct).sort((a, b) => a.name.localeCompare(b.name)), other: other.slice(0, 150), judg: db.prepare('SELECT * FROM actwatch_judg ORDER BY id DESC LIMIT 200').all(),
    last: getS('actwatch_last', null), result: (() => { try { return JSON.parse(getS('actwatch_result', 'null')); } catch (e) { return null; } })(), sources: sources().length, running };
}

module.exports = (app) => {
  const SA = L.need('superadmin');
  const H = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.message || 'Error.' }); } };
  const bad = (m, s) => { const e = new Error(m); e.status = s || 400; throw e; };

  app.get('/api/actamend/watch', SA, H(async (req, res) => res.json(view())));
  app.post('/api/actamend/sources', SA, H(async (req, res) => {
    const urls = String(((req.body || {}).urls) || '').split(/\s+/).map((s) => s.trim()).filter(Boolean);
    if (urls.some((u) => !/^https:\/\/[^\s]+$/i.test(u))) bad('Each address must start with https://');
    if (urls.length > 6) bad('At most 6 addresses.');
    setS('actwatch_sources', JSON.stringify(urls)); audit(null, req.user.id, 'actwatch_sources', 'actwatch', 0, String(urls.length), L.ip(req));
    res.json({ ok: true, sources: urls.length });
  }));
  app.post('/api/actamend/check', SA, H(async (req, res) => { audit(null, req.user.id, 'actwatch_check', 'actwatch', 0, '', L.ip(req)); res.json({ result: await check(), ...view() }); }));
  app.post('/api/actamend/item/:key/:act', SA, H(async (req, res) => {
    const k = String(req.params.key), a = req.params.act;
    if (!db.prepare('SELECT 1 FROM actwatch_items WHERE key=?').get(k)) bad('No such item.', 404);
    if (a === 'dismiss') db.prepare("UPDATE actwatch_items SET status='dismissed' WHERE key=?").run(k);
    else if (a === 'reopen') db.prepare("UPDATE actwatch_items SET status='new' WHERE key=?").run(k);
    else if (a === 'comm') db.prepare('UPDATE actwatch_items SET comm_checked=1-comm_checked WHERE key=?').run(k);
    else bad('Unknown action.');
    res.json({ ok: true });
  }));
  app.post('/api/actamend/judg', SA, H(async (req, res) => {
    const b = req.body || {}, id = B.resolveId(String(b.act_id || '')); if (!id) bad('That Act is not in the register.');
    const note = String(b.note || '').trim().slice(0, 600); if (!note) bad('Write what the court held.');
    db.prepare('INSERT INTO actwatch_judg(act_id,section,ref,note,created_at) VALUES (?,?,?,?,?)').run(id, String(b.section || '').slice(0, 40), String(b.ref || '').slice(0, 200), note, now());
    res.json({ ok: true });
  }));
  app.delete('/api/actamend/judg/:id', SA, H(async (req, res) => { db.prepare('DELETE FROM actwatch_judg WHERE id=?').run(+req.params.id); res.json({ ok: true }); }));

  // the portal's own timer: looks every 6 hours whether a week has passed since the last check (no Claude, no outside tool)
  const tick = () => { try { const last = Date.parse(getS('actwatch_last', '') || 0) || 0; if (sources().length && Date.now() - last > 7 * 864e5) check().catch(() => {}); } catch (e) { /* next round */ } };
  setTimeout(tick, 90000).unref(); setInterval(tick, 6 * 3600000).unref();
};
module.exports.markApplied = markApplied;
module.exports._check = check;
