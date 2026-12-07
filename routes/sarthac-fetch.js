'use strict';
// On-demand SARTHAC petition fetch: case number on a matter -> PDF saved in the client's Final folder.
const fs = require('fs');
const L = require('../lib');
const AI = require('../aicore');
const { db } = L;
const JF = '/data/sarthac-jobs.json';
const rj = () => { try { return JSON.parse(fs.readFileSync(JF, 'utf8')); } catch (e) { return []; } };
const wj = (o) => { const t = JF + '.tmp'; fs.writeFileSync(t, JSON.stringify(o)); fs.renameSync(t, JF); };
db.exec('CREATE TABLE IF NOT EXISTS sarthac_fetch (matter_id INTEGER PRIMARY KEY, tenant_id INTEGER, case_no TEXT, status TEXT, note TEXT, file_name TEXT, job_id TEXT, requested_at TEXT, fetched_at TEXT)');
const CASE_RE = /^[A-Za-z][A-Za-z.()\- ]{0,30}\s+\d{1,6}\s+of\s+\d{4}$/i;
const norm = (c) => String(c || '').replace(/\bNo\.?\s*/gi, '').replace(/\s+/g, ' ').trim();
const isCal = (f) => /calcutta|wbhc|west bengal high|cal\.?\s?h\.?c/i.test(f || '');
const eligible = (m) => !!m && CASE_RE.test(norm(m.case_no)) && isCal(m.forum);
const on = (t) => AI.getS(t, 'sarthac_fetch', '1') === '1';
const nowIso = () => new Date().toISOString();
const rid = () => Math.random().toString(36).slice(2, 10);

function enqueue(t, m, uid) {
  const cn = norm(m.case_no).toUpperCase();
  const id = 'od' + rid();
  const jobs = rj();
  jobs.push({ id, kind: 'fetch', ondemand: true, status: 'running', created: nowIso(), cases: [cn], total: 1, done: 0, fetched: [], failed: [], tenant: t, matter: m.id, uid: uid || null });
  wj(jobs);
  db.prepare('INSERT INTO sarthac_fetch(matter_id,tenant_id,case_no,status,note,job_id,requested_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(matter_id) DO UPDATE SET case_no=excluded.case_no,status=excluded.status,note=excluded.note,job_id=excluded.job_id,requested_at=excluded.requested_at')
    .run(m.id, t, cn, 'queued', 'Waiting for the court-site connection', id, nowIso());
  return id;
}

module.exports = (app) => {
  const GATE = L.need('admin', 'advocate', 'staff');
  const SA = L.need('superadmin');
  const T = (req) => req.user.tenant_id;
  const getM = (req) => db.prepare('SELECT id,tenant_id,client_id,case_no,forum,created_by FROM matters WHERE id=? AND tenant_id=?').get(+req.params.id, T(req));

  app.locals.sarthacDeliver = async (name, buf) => {
    const m0 = /^ODM_([a-z0-9]+)_/i.exec(name);
    const jobs = rj();
    const j = m0 && jobs.find((x) => x.id === m0[1] && x.ondemand);
    if (!j) throw new Error('unknown job');
    const t = j.tenant;
    const mt = db.prepare('SELECT id,client_id,case_no FROM matters WHERE id=? AND tenant_id=?').get(j.matter, t);
    if (!mt) throw new Error('matter gone');
    try { // remove document properties
      const { PDFDocument } = require('pdf-lib');
      const d = await PDFDocument.load(buf, { updateMetadata: false });
      d.setTitle(''); d.setAuthor(''); d.setSubject(''); d.setKeywords([]); d.setCreator(''); d.setProducer('');
      const z = new Date(0); d.setCreationDate(z); d.setModificationDate(z);
      buf = Buffer.from(await d.save());
    } catch (e) { /* keep original bytes */ }
    const F = app.locals.fsHelpers;
    const fid = F.ensurePath(t, mt.client_id, ['Final'], j.uid, false);
    const fname = ('SARTHAC ' + j.cases[0] + '.pdf').replace(/[\/\\:*?"<>|]/g, '-');
    await F.putFile(t, { clientId: mt.client_id, parent: fid, name: fname, mime: 'application/pdf', buffer: buf, visible: false, uid: j.uid });
    db.prepare('UPDATE sarthac_fetch SET status=?,note=?,file_name=?,fetched_at=? WHERE matter_id=?').run('done', 'Saved in the client folder (Final)', fname, nowIso(), mt.id);
    return fname;
  };

  app.get('/api/matters/:id/sarthac', GATE, (req, res) => {
    const m = getM(req);
    if (!m) return res.status(404).json({ error: 'Matter not found' });
    const row = db.prepare('SELECT status,note,file_name,fetched_at,requested_at,case_no FROM sarthac_fetch WHERE matter_id=?').get(m.id) || null;
    res.json({ enabled: on(T(req)), eligible: eligible(m), case_no: m.case_no || '', forum: m.forum || '', row });
  });

  app.post('/api/matters/:id/sarthac-fetch', GATE, (req, res) => {
    const m = getM(req);
    if (!m) return res.status(404).json({ error: 'Matter not found' });
    if (!on(T(req))) return res.status(403).json({ error: 'Fetch from SARTHAC is switched off for this firm.' });
    if (!eligible(m)) return res.status(400).json({ error: 'Enter a Calcutta High Court case number such as WPA 34529 of 2026 and set the forum to Calcutta High Court.' });
    const cur = db.prepare('SELECT status,requested_at FROM sarthac_fetch WHERE matter_id=?').get(m.id);
    if (cur && /queued|running/.test(cur.status) && Date.now() - Date.parse(cur.requested_at) < 15 * 60000) return res.json({ ok: true, status: cur.status });
    enqueue(T(req), m, req.user.id);
    res.json({ ok: true, status: 'queued' });
  });

  // Super Admin: per-firm switch
  app.get('/api/superadmin/sarthac/firms', SA, (req, res) => {
    const rows = db.prepare('SELECT id,name FROM tenants ORDER BY id').all();
    res.json({ firms: rows.map((r) => ({ id: r.id, name: r.name, on: on(r.id) })) });
  });
  app.post('/api/superadmin/sarthac/firm-toggle', SA, (req, res) => {
    const id = +((req.body || {}).tenant_id), v = (req.body || {}).on ? '1' : '0';
    if (!id) return res.status(400).json({ error: 'firm?' });
    AI.setS(id, 'sarthac_fetch', v);
    res.json({ ok: true });
  });

  // housekeeping: auto-queue matters that carry a SARTHAC-style case number, close finished / stuck jobs
  const tick = () => {
    try {
      const jobs = rj();
      let ch = false;
      for (const j of jobs) {
        if (!j.ondemand || !/running/.test(j.status)) continue;
        const row = db.prepare('SELECT status FROM sarthac_fetch WHERE matter_id=?').get(j.matter);
        if (row && row.status === 'done') { j.status = 'done'; ch = true; continue; }
        if ((j.failed || []).length) {
          j.status = 'done'; ch = true;
          db.prepare('UPDATE sarthac_fetch SET status=?,note=? WHERE matter_id=?').run('failed', (j.note || 'Not found on the court site, or the file is too large').slice(0, 120), j.matter);
        } else if (Date.now() - Date.parse(j.created) > 20 * 60000) {
          j.status = 'done'; ch = true;
          db.prepare('UPDATE sarthac_fetch SET status=?,note=? WHERE matter_id=? AND status<>?').run('failed', 'Court-site connection was offline - press Fetch again', j.matter, 'done');
        } else if (row && row.status === 'queued') {
          const hb = (() => { try { return JSON.parse(fs.readFileSync('/data/sarthac-relay.json', 'utf8')).seen; } catch (e) { return 0; } })();
          if (Date.now() - hb < 90000) db.prepare('UPDATE sarthac_fetch SET status=?,note=? WHERE matter_id=?').run('running', 'Fetching from SARTHAC', j.matter);
        }
      }
      if (ch) wj(jobs);
      const ms = db.prepare('SELECT m.id,m.tenant_id,m.client_id,m.case_no,m.forum,m.created_by FROM matters m LEFT JOIN sarthac_fetch s ON s.matter_id=m.id WHERE s.matter_id IS NULL AND m.case_no IS NOT NULL AND m.case_no<>\'\'').all();
      for (const m of ms) if (eligible(m) && on(m.tenant_id)) enqueue(m.tenant_id, m, m.created_by);
    } catch (e) { console.error('sarthac-fetch tick', e.message); }
  };
  setInterval(tick, 60000);
  setTimeout(tick, 15000);
};
