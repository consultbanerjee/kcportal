'use strict';
// LAW MAP (owner 11.12.2026): LLB subject -> bare Acts -> the bare Act -> section notes -> judgments; repeal links both ways;
// old <-> new section links. See lib/lawmap.js. Every firm; the map itself is the same for all.
const L = require('../lib');
const LM = require('../lib/lawmap');

const BASE = () => String(process.env.KC_ENGINE_URL || process.env.ENGINE_URL || 'http://vlengine:3210').replace(/\/+$/, '');
async function eng(path, qs) {
  const r = await fetch(BASE() + path + '?' + new URLSearchParams(qs), { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json', 'x-api-key': process.env.KC_ENGINE_TOKEN || process.env.ENGINE_TOKEN || process.env.KC_API_KEY || '' } });
  return r.ok ? r.json() : null;
}

module.exports = (app) => {
  const gate = L.need('admin', 'advocate', 'staff', 'superadmin');
  const edit = L.need('superadmin');   // release 75l: only Super Admin edits or assigns the subject map
  const W = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.message || 'Could not load the law map.' }); } };

  // LLB subjects that have Acts
  app.get('/api/lawmap/subjects', gate, (req, res) => res.json({ subjects: LM.subjects().filter((s) => s.n > 0) }));
  // one subject: its bare Acts (in force and repealed), filter all / in_force / repealed
  app.get('/api/lawmap/subjects/:id', gate, W(async (req, res) => {
    const f = ['in_force', 'repealed'].includes(req.query.f) ? req.query.f : 'all';
    const r = await LM.subjectActs(L.int(req.params.id), f); if (!r) return res.status(404).json({ error: 'Not found.' });
    res.json(Object.assign(r, { filter: f }));
  }));
  // one Act: subjects, the Acts it repeals, the Act that repealed it
  app.get('/api/lawmap/act/:id', gate, W(async (req, res) => {
    const r = await LM.actLinks(L.int(req.params.id)); if (!r) return res.status(404).json({ error: 'Not found.' }); res.json(r);
  }));
  // one section: corresponding sections of the old / new law, and the notes
  app.get('/api/lawmap/act/:id/section', gate, W(async (req, res) => {
    const r = await LM.sectionLinks(L.int(req.params.id), String(req.query.kind || 's').slice(0, 3), L.str(req.query.num, 12));
    if (!r) return res.status(404).json({ error: 'Not found.' });
    r.notes = r.notes.map((n) => Object.assign(n, { refs: LM.noteRefs(n.body) }));
    res.json(r);
  }));
  // write or change a note on a section (advocates and the administrator)
  app.post('/api/lawmap/note', edit, W(async (req, res) => {
    const b = req.body || {}; const k = await LM.keyForId(L.int(b.act_id)); if (!k) return res.status(404).json({ error: 'Act not found.' });
    const id = LM.saveNote(k, String(b.kind || 's').slice(0, 3), L.str(b.num, 12), L.str(b.body, 20000), req.user.name, L.int(b.id) || null);
    if (!id) return res.status(400).json({ error: 'The note is empty.' });
    res.json({ ok: true, id });
  }));
  app.post('/api/lawmap/note/:id/delete', edit, (req, res) => {
    const n = require('../db').db.prepare('DELETE FROM lm_notes WHERE id=?').run(L.int(req.params.id)).changes; res.json({ ok: n > 0 });
  });
  // a citation or cause title in a note -> the judgment in Vakpati
  app.get('/api/lawmap/find-judgment', gate, W(async (req, res) => {
    const q = L.str(req.query.q, 200).trim(); if (q.length < 4) return res.json({ id: null });
    const isCite = /\d{4}/.test(q) && /SCC|AIR|INSC|SCR|SCALE|OnLine/i.test(q);
    let j = null;
    try { j = isCite ? await eng('/v2/cite', { q, limit: 3 }) : await eng('/v2/search', { q: '"' + q.replace(/"/g, '') + '"', limit: 3 }); } catch (e) { j = null; }
    const h = ((j && j.results) || [])[0];
    res.json(h ? { id: h.id, title: h.title || '' } : { id: null });
  }));
  // admin: Acts with no subject, Acts not yet in the library; assign / remove
  app.get('/api/lawmap/queue', edit, W(async (req, res) => res.json(Object.assign(await LM.queue(), { stats: LM.stats() }))));
  app.post('/api/lawmap/assign', edit, W(async (req, res) => {
    const b = req.body || {}; const ok = await LM.assign(L.int(b.subject_id), L.int(b.act_id), b.on !== false);
    res.json({ ok });
  }));
  app.get('/api/lawmap/stats', gate, (req, res) => res.json(LM.stats()));

  // nightly at 02:40 India time: re-resolve every Act and queue the missing ones for the Mac mini fetcher
  if (!process.env.KC_NO_TIMERS) {
    let last = '';
    setInterval(() => {
      const t = new Date(Date.now() + 5.5 * 3600e3), d = t.toISOString().slice(0, 10);
      if (t.getUTCHours() === 2 && t.getUTCMinutes() >= 40 && last !== d) { last = d; LM.nightly().catch(() => {}); }
    }, 5 * 60000).unref();
    setTimeout(() => LM.nightly().catch(() => {}), 90000).unref(); // once after start, so the map is ready the same day
  }
};
