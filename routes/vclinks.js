'use strict';
// Court VC ("Join VC") links: fixed link per court room, refreshed weekly by lib/vclinks.js (see the notes there).
const L = require('../lib');
const V = require('../lib/vclinks');
const { db } = L;
module.exports = (app) => {
  const SA = L.need('superadmin');
  // links of one court (all rooms) - for the Cause list page
  app.get('/api/vclinks', L.office, (req, res) => {
    const source = String(req.query.source || 'calcutta-hc').slice(0, 40);
    res.json({ source, rooms: V.list(source) });
  });
  // the VC link for the court room of this case's latest or upcoming cause-list entry
  app.get('/api/vclinks/matter/:id', L.office, (req, res) => {
    const id = L.int(req.params.id);
    const m = db.prepare('SELECT id FROM matters WHERE id=? AND tenant_id=?').get(id, req.user.tenant_id);
    if (!m) return res.status(404).json({ error: 'Not found.' });
    const h = db.prepare("SELECT list_date, source, court_no FROM cause_hits WHERE matter_id=? AND tenant_id=? AND TRIM(COALESCE(court_no,''))<>'' ORDER BY (list_date>=date('now')) DESC, CASE WHEN list_date>=date('now') THEN list_date END ASC, list_date DESC LIMIT 1").get(id, req.user.tenant_id);
    if (!h) return res.json({ none: true });
    const v = V.lookup(h.source, h.court_no);
    res.json({ list_date: h.list_date, court_no: h.court_no, source: h.source, url: v ? v.url : null, refreshed: v ? v.last_seen : null });
  });
  // outside runner (weekly GitHub Action): sends the links it read from the court's published lists
  app.post('/api/vclinks/ingest', (req, res) => {
    if (!V.tokenOk(req.get('x-vc-token'))) return res.status(401).json({ error: 'Not allowed.' });
    const b = req.body || {}, src = V.SOURCES.find((s) => s.key === b.source);
    if (!src || !b.rooms || typeof b.rooms !== 'object') return res.status(400).json({ error: 'Unknown court or no rooms.' });
    const x = V.ingest(src.key, b.rooms, /^\d{4}-\d{2}-\d{2}$/.test(String(b.list_date || '')) ? b.list_date : null);
    db.prepare('INSERT INTO vc_runs(via,source,status,rooms,added,changed,note) VALUES (?,?,?,?,?,?,?)').run('github-action', src.key, x.rooms ? 'ok' : 'none', x.rooms, x.added, x.changed, '');
    if (x.rooms) { const AI = require('../aicore'); AI.setS(0, 'vc_last_ok', new Date().toISOString()); AI.setS(0, 'vc_tries', '0'); }
    res.json({ ok: true, ...x });
  });
  app.get('/api/platform/vclinks', SA, (req, res) => res.json({ ...V.status(), token: V.token() }));
  app.post('/api/platform/vclinks/run', SA, async (req, res) => { res.json(await V.run('manual').catch((e) => ({ error: e.message }))); });
};
