'use strict';
// VAKPATI DATA DESK (Super Admin, owner 14.12.2026): the control page for the judgement and statute engines.
//  1. Source list: the websites the engines search for judgements, Acts and updates; add, edit, delete; every link is
//     re-checked automatically once a month (a site that refuses our server is marked "blocked from server", not broken).
//  2. Manual add: an Act, Rule, Notification, Circular, Regulation or Judgement the owner wants fetched, analysed and added.
//  3. Headnote editor: a headnote edited by hand is locked; later automatic drafts never overwrite it.
//  4. Completed log: "Supreme Court judgements of May 2026 complete", "Act X complete" - the engines and sessions report here.
// Nothing here fetches judgements itself; it only holds the lists and records the state the engines work from.
const L = require('../lib');
const D = require('../db'); const db = D.db;

db.exec(`CREATE TABLE IF NOT EXISTS vk_sources(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1,
  link_state TEXT, link_code INTEGER, checked_at TEXT, note TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS vk_manual(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, title TEXT NOT NULL, url TEXT, note TEXT, status TEXT NOT NULL DEFAULT 'queued',
  desk_item INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS vk_done(id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, what TEXT NOT NULL, done_at TEXT DEFAULT CURRENT_TIMESTAMP, seen INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS vk_meta(k TEXT PRIMARY KEY, v TEXT);`);

const SRC_KINDS = ['judgement', 'statute', 'update'];
const MAN_KINDS = { act: 'act', rule: 'act', regulation: 'act', notification: 'act', circular: 'act', judgement: 'landmark' };
// official starting list; the owner edits it in the Super Admin page
const SEED = [
  ['judgement', 'Supreme Court of India', 'https://www.sci.gov.in'], ['judgement', 'Supreme Court judgments portal', 'https://api.sci.gov.in'],
  ['judgement', 'Calcutta High Court', 'https://www.calcuttahighcourt.gov.in'], ['judgement', 'eCourts judgments search', 'https://judgments.ecourts.gov.in'],
  ['judgement', 'NCLT', 'https://nclt.gov.in'], ['judgement', 'NCLAT', 'https://nclat.nic.in'],
  ['statute', 'India Code', 'https://www.indiacode.nic.in'], ['statute', 'e-Gazette of India', 'https://egazette.gov.in'], ['statute', 'Legislative Department', 'https://legislative.gov.in'],
  ['update', 'Ministry of Corporate Affairs', 'https://www.mca.gov.in'], ['update', 'DGFT', 'https://www.dgft.gov.in'], ['update', 'SEZ India', 'https://www.sezindia.gov.in'],
  ['update', 'West Bengal Legislative Department', 'https://wblegislative.gov.in'],
];
if (!db.prepare('SELECT 1 FROM vk_sources LIMIT 1').get()) { const i = db.prepare('INSERT OR IGNORE INTO vk_sources(kind,name,url) VALUES (?,?,?)'); for (const r of SEED) i.run(...r); }

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const url = (v) => { const s = String(v || '').trim().slice(0, 500); if (!/^https?:\/\/[^\s]+\.[^\s]+$/i.test(s)) return ''; return s; };
const metaGet = (k) => (db.prepare('SELECT v FROM vk_meta WHERE k=?').get(k) || {}).v || '';
const metaSet = (k, v) => db.prepare('INSERT OR REPLACE INTO vk_meta(k,v) VALUES (?,?)').run(k, String(v));

// one link: ok (answers), blocked (our server is refused: the page may be fine in a browser), broken (not found or no such site)
async function checkOne(fetchFn, src) {
  let state = 'broken', code = 0;
  try {
    const r = await fetchFn(src.url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; VakpatiLinkCheck)' } });
    code = r.status; try { await r.body.cancel(); } catch (e) { /* */ }
    state = code < 400 ? 'ok' : [401, 403, 405, 406, 429, 451, 503].includes(code) ? 'blocked' : 'broken';
  } catch (e) { state = /ENOTFOUND|EAI_AGAIN|certificate|CERT_/i.test(String(e && (e.cause && e.cause.code || e.message))) ? 'broken' : 'blocked'; }
  db.prepare('UPDATE vk_sources SET link_state=?, link_code=?, checked_at=? WHERE id=?').run(state, code, now(), src.id);
  return state;
}
async function checkAll(fetchFn) {
  const rows = db.prepare('SELECT * FROM vk_sources WHERE active=1 ORDER BY id').all(); const out = { ok: 0, blocked: 0, broken: 0 };
  for (const s of rows) out[await checkOne(fetchFn || fetch, s)]++;
  metaSet('links_checked_at', now()); return out;
}
// monthly (owner 14.12.2026): checked on the first run after 30 days; the timer looks every 6 hours
let timer = null;
function startTimer() {
  if (timer || process.env.NODE_ENV === 'test') return;
  timer = setInterval(() => { try { const t = Date.parse(metaGet('links_checked_at').replace(' ', 'T') + 'Z') || 0; if (Date.now() - t > 30 * 864e5) checkAll().catch((e) => console.error('vk links', e.message)); } catch (e) { /* */ } }, 6 * 3600e3);
  if (timer.unref) timer.unref();
}

const doneAdd = (scope, what) => db.prepare('INSERT INTO vk_done(scope,what) VALUES (?,?)').run(String(scope).slice(0, 40), String(what).slice(0, 300)).lastInsertRowid;

module.exports = (app, deps) => {
  const SA = L.need('superadmin');
  const { audit } = L;
  const fetchFn = (deps && deps.fetch) || fetch;
  startTimer();
  const ERR = (res, c, m) => res.status(c).json({ error: m });

  // ---- 1. source list
  app.get('/api/platform/vk/sources', SA, (req, res) => res.json({ sources: db.prepare('SELECT * FROM vk_sources ORDER BY kind, name').all(), checked_at: metaGet('links_checked_at') }));
  app.post('/api/platform/vk/sources', SA, (req, res) => {
    const b = req.body || {}, u = url(b.url), n = L.str(b.name, 120);
    if (!u || !n || !SRC_KINDS.includes(b.kind)) return ERR(res, 400, 'Give a name, a full web address (https://...) and the kind: judgement, statute or update.');
    if (db.prepare('SELECT 1 FROM vk_sources WHERE url=?').get(u)) return ERR(res, 409, 'That address is already in the list.');
    const id = db.prepare('INSERT INTO vk_sources(kind,name,url,note) VALUES (?,?,?,?)').run(b.kind, n, u, L.str(b.note, 300)).lastInsertRowid;
    audit(null, req.user.id, 'vk_source_add', 'vk_source', id, u, L.ip(req)); res.json({ id });
  });
  app.put('/api/platform/vk/sources/:id', SA, (req, res) => {
    const id = L.int(req.params.id), r = db.prepare('SELECT * FROM vk_sources WHERE id=?').get(id); if (!r) return ERR(res, 404, 'Not found.');
    const b = req.body || {}, u = b.url !== undefined ? url(b.url) : r.url; if (!u) return ERR(res, 400, 'That web address is not valid.');
    const k = b.kind !== undefined ? b.kind : r.kind; if (!SRC_KINDS.includes(k)) return ERR(res, 400, 'Kind must be judgement, statute or update.');
    try { db.prepare('UPDATE vk_sources SET kind=?, name=?, url=?, active=?, note=?, link_state=CASE WHEN url<>? THEN NULL ELSE link_state END WHERE id=?')
      .run(k, b.name !== undefined ? L.str(b.name, 120) || r.name : r.name, u, b.active === undefined ? r.active : (b.active ? 1 : 0), b.note !== undefined ? L.str(b.note, 300) : r.note, u, id); }
    catch (e) { return ERR(res, 409, 'That address is already in the list.'); }
    audit(null, req.user.id, 'vk_source_edit', 'vk_source', id, u, L.ip(req)); res.json({ ok: true });
  });
  app.delete('/api/platform/vk/sources/:id', SA, (req, res) => {
    const id = L.int(req.params.id); db.prepare('DELETE FROM vk_sources WHERE id=?').run(id); audit(null, req.user.id, 'vk_source_delete', 'vk_source', id, '', L.ip(req)); res.json({ ok: true });
  });
  app.post('/api/platform/vk/sources/check', SA, async (req, res) => { try { res.json(await checkAll(fetchFn)); } catch (e) { ERR(res, 500, 'The check could not run.'); } });

  // ---- 2. manual add: goes into the Fetch Desk queue so the normal fetch, analyse and add steps handle it
  app.get('/api/platform/vk/manual', SA, (req, res) => res.json({ items: db.prepare('SELECT * FROM vk_manual ORDER BY id DESC LIMIT 200').all() }));
  app.post('/api/platform/vk/manual', SA, (req, res) => {
    const b = req.body || {}, kind = String(b.kind || ''), title = L.str(b.title, 250);
    if (!MAN_KINDS[kind] || !title) return ERR(res, 400, 'Choose what it is (Act, Rule, Regulation, Notification, Circular or Judgement) and give its name.');
    const u = b.url ? url(b.url) : ''; if (b.url && !u) return ERR(res, 400, 'That web address is not valid.');
    let deskId = null;
    try { const F = require('../lib/fetchdesk'); const ref = 'manual:' + kind + ':' + (u || title).toLowerCase().slice(0, 150);
      F.add(MAN_KINDS[kind], ref, title, { manual: true, what: kind, url: u, note: L.str(b.note, 500) }, 30);
      const it = db.prepare('SELECT id FROM desk_items WHERE kind=? AND ref=?').get(MAN_KINDS[kind], ref); deskId = it ? it.id : null; } catch (e) { /* the list still keeps it */ }
    const id = db.prepare('INSERT INTO vk_manual(kind,title,url,note,desk_item) VALUES (?,?,?,?,?)').run(kind, title, u, L.str(b.note, 500), deskId).lastInsertRowid;
    audit(null, req.user.id, 'vk_manual_add', 'vk_manual', id, kind + ': ' + title, L.ip(req)); res.json({ id, queued: !!deskId });
  });
  app.delete('/api/platform/vk/manual/:id', SA, (req, res) => { db.prepare('DELETE FROM vk_manual WHERE id=?').run(L.int(req.params.id)); res.json({ ok: true }); });

  // ---- 3. headnote editor
  const HN = () => require('../lib/headnote');
  app.get('/api/platform/vk/headnotes', SA, (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 80).replace(/[%_]/g, ''), off = Math.max(0, L.int(req.query.offset) || 0);
    const rows = db.prepare("SELECT folder, doc_id, provider, model, created_at, data FROM judgment_notes WHERE (?='' OR data LIKE ? OR doc_id=?) ORDER BY created_at DESC LIMIT 30 OFFSET ?").all(q, '%' + q + '%', q, off);
    res.json({ rows: rows.map((r) => { let d = {}; try { d = JSON.parse(r.data); } catch (e) { /* */ } return { folder: r.folder, doc_id: r.doc_id, provider: r.provider, created_at: r.created_at, case_number: d.case_number || '', appellants: d.appellants || '', respondents: d.respondents || '', head: String(d.headnote || '').slice(0, 220) }; }),
      total: db.prepare("SELECT count(*) n FROM judgment_notes WHERE (?='' OR data LIKE ? OR doc_id=?)").get(q, '%' + q + '%', q).n, queue: HN().counts() });
  });
  app.get('/api/platform/vk/headnotes/one', SA, (req, res) => {
    const d = HN().get(String(req.query.folder || ''), String(req.query.id || '')); if (!d) return ERR(res, 404, 'No headnote saved for that judgement.'); res.json({ data: d });
  });
  app.put('/api/platform/vk/headnotes/one', SA, (req, res) => {
    const b = req.body || {}, folder = String(b.folder || ''), id = String(b.id || ''), have = HN().get(folder, id); if (!have) return ERR(res, 404, 'No headnote saved for that judgement.');
    const text = String(b.headnote || '').replace(/\s+\n/g, '\n').trim(); if (text.length < 40 || text.length > 6000) return ERR(res, 400, 'The headnote must be between 40 and 6000 characters.');
    const next = Object.assign({}, have, { headnote: text }); if (b.fields && typeof b.fields === 'object') for (const k of ['author', 'case_number', 'appellants', 'respondents', 'result']) if (typeof b.fields[k] === 'string') next[k] = b.fields[k].slice(0, 500);
    HN().save(folder, id, next, 'manual', 'super-admin');
    audit(null, req.user.id, 'vk_headnote_edit', 'judgment', id, folder, L.ip(req)); res.json({ ok: true });
  });

  // ---- 4. completed log (the engines, the fetch sessions and the owner write here)
  app.get('/api/platform/vk/done', SA, (req, res) => res.json({ rows: db.prepare('SELECT * FROM vk_done ORDER BY id DESC LIMIT 200').all(), unseen: db.prepare('SELECT count(*) n FROM vk_done WHERE seen=0').get().n }));
  app.post('/api/platform/vk/done/seen', SA, (req, res) => { db.prepare('UPDATE vk_done SET seen=1').run(); res.json({ ok: true }); });
  app.post('/api/platform/vk/done', (req, res) => { // SA session, or an engine / session holding the engine token
    const tok = String(req.get('x-engine-token') || ''), okTok = process.env.ENGINE_TOKEN && tok === process.env.ENGINE_TOKEN;
    if (!okTok && !(req.user && req.user.role === 'superadmin')) return ERR(res, 401, 'Not allowed.');
    const b = req.body || {}, what = L.str(b.what, 300), scope = L.str(b.scope || 'judgement', 40);
    if (!what) return ERR(res, 400, 'Say what was completed.'); res.json({ id: doneAdd(scope, what) });
  });
  // overview for the page header
  // live headnote campaign counts for the Vakpati Data page (owner 16.12.2026: update the count always in Super Admin)
  app.get('/api/platform/vk/headnote-stats', SA, (req, res) => {
    const grp = (sql) => { const o = {}; try { for (const r of db.prepare(sql).all()) o[r.k || 'none'] = r.n; } catch (e) { /* table not there yet */ } return o; };
    const one = (sql) => { try { return db.prepare(sql).get().n || 0; } catch (e) { return 0; } };
    let g = {}; try { const st = require('../lib/hndraft').status(); g = { on: st.on, key: st.key, cap: st.cap, today: st.today, out: (st.models || []).filter((m) => m.out_today).map((m) => m.model), last_error: st.last_error }; } catch (e) { /* */ }
    res.json({
      queue: grp('SELECT status k, count(*) n FROM judgment_queue GROUP BY status'),
      queue_court: grp("SELECT folder || ' ' || status k, count(*) n FROM judgment_queue GROUP BY folder, status"),
      notes_by: grp('SELECT provider k, count(*) n FROM judgment_notes GROUP BY provider'),
      notes_total: one('SELECT count(*) n FROM judgment_notes'),
      notes_today: one("SELECT count(*) n FROM judgment_notes WHERE created_at >= datetime('now','start of day')"),
      notes_hour: one("SELECT count(*) n FROM judgment_notes WHERE created_at >= datetime('now','-1 hour')"),
      drafts: grp('SELECT status k, count(*) n FROM hn_drafts GROUP BY status'),
      last_local: (() => { try { return db.prepare("SELECT max(created_at) t FROM hn_drafts WHERE status='draft-local'").get().t || ''; } catch (e) { return ''; } })(),
      gemini: g, report: (() => { try { return require('../lib/hndraft').engineReport(); } catch (e) { return null; } })(),
      hourly: (() => { try { return require('../lib/hndraft').hourly(26); } catch (e) { return []; } })(), at: new Date().toISOString() });
  });
  app.get('/api/platform/vk/summary', SA, (req, res) => {
    const c = {}; for (const r of db.prepare('SELECT link_state s, count(*) n FROM vk_sources WHERE active=1 GROUP BY link_state').all()) c[r.s || 'new'] = r.n;
    let desk = {}; try { for (const r of db.prepare("SELECT kind, status, count(*) n FROM desk_items WHERE kind IN ('landmark','act') GROUP BY kind, status").all()) (desk[r.kind] = desk[r.kind] || {})[r.status] = r.n; } catch (e) { /* */ }
    res.json({ links: c, desk, headnotes: HN().counts(), checked_at: metaGet('links_checked_at') });
  });
};
Object.assign(module.exports, { checkAll, checkOne, doneAdd, MAN_KINDS, SRC_KINDS });
