'use strict';
// BARE ACT LIBRARY routes (75h). Reads lib/bare.js; the factory feeds finished, verified text through POST /api/bare/feed.
const fs = require('fs'), crypto = require('crypto');
const L = require('../lib');
const B = require('../lib/bare');
const { audit } = require('../db');

const BASE = () => String(process.env.KC_ENGINE_URL || process.env.ENGINE_URL || 'http://vlengine:3210').replace(/\/+$/, '');
let cache = {}; // engine list of Acts (names only), kept 10 minutes
async function engineActs(st) {
  const k = st || 'C', c = cache[k]; if (c && Date.now() - c.at < 600000) return c.list;
  try {
    const qs = new URLSearchParams(Object.assign(st ? { state: st } : { central: '1' }, { q: '', limit: 1000 }));
    const r = await fetch(BASE() + '/v2/acts?' + qs, { signal: AbortSignal.timeout(6000), headers: { accept: 'application/json', 'x-api-key': process.env.KC_ENGINE_TOKEN || process.env.ENGINE_TOKEN || process.env.KC_API_KEY || '' } });
    if (!r.ok) return null;
    const j = await r.json(); const list = (j.acts || []).map((a) => ({ id: a.act_id, name: a.name, year: a.year, status: a.status, sections: a.sections_n || 0, as_on: a.text_as_on || null }));
    cache[k] = { at: Date.now(), list }; return list;
  } catch (e) { return null; }
}

// ---- 79za: ONE source for "is this Act readable". An Act whose section-wise text is already in the statutes database (the Central Acts screen
// reads it from there) is no longer shown as Coming soon in Bare Acts: it is marked Open and its Act link opens the same text.
// The match is by name and year. An Act the Super Admin has switched off stays closed. A text published in the Bare Act library itself always wins.
const nrm = (n) => String(n || '').toLowerCase().replace(/\[[^\]]*\]\s*$/, '').replace(/\b(the|act|acts|code)\b/g, ' ').replace(/[^a-z0-9]+/g, '');
let LIVE = { at: 0, map: {}, busy: null };
function buildLive(list) {
  const by = {}; for (const e of list || []) if (e.sections > 0) { const k = nrm(e.name) + '|' + (e.year || 0); if (!by[k]) by[k] = e; }
  const map = {};
  const put = (id, name, year) => { const e = by[nrm(name) + '|' + (year || 0)]; if (e && !map[id]) map[id] = { eid: e.id, sections: e.sections, as_on: e.as_on || null }; };
  for (const r of B.CEN_ROWS()) put(r.id, r.name, r.year);
  for (const a of B.TREE.acts) if (a.jur === 'C') put(a.id, a.name, a.year);
  return map;
}
async function liveMap(waitMs) {
  if (Date.now() - LIVE.at < 600000) return LIVE.map;
  if (!LIVE.busy) LIVE.busy = engineActs('').then((l) => { if (l) LIVE = { at: Date.now(), map: buildLive(l), busy: null }; else LIVE.busy = null; return LIVE.map; }).catch(() => { LIVE.busy = null; return LIVE.map; });
  return Promise.race([LIVE.busy, new Promise((ok) => setTimeout(() => ok(LIVE.map), waitMs || 2500))]);
}
const liveOf = (map, id) => (map[id] && !B.isOff(id) ? map[id] : null);
const liveText = (name, lv) => ({ title: name, as_on: lv.as_on, verified_through: null, count: lv.sections, edition: null, lang: 'en', grade: 'held', stale: false });

module.exports = (app) => {
  const gate = L.need('admin', 'advocate', 'staff', 'superadmin');
  const SA = L.need('superadmin');
  const KEYF = '/data/relay.key';
  const relayKey = () => { try { return fs.readFileSync(KEYF, 'utf8').trim(); } catch (e) { return ''; } };
  const FEEDAUTH = (req, res, next) => { const k = String(req.headers['x-relay-key'] || ''), rk = relayKey(); if (k && rk.length >= 20 && k.length === rk.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(rk))) return next(); return SA(req, res, next); };
  const W = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.message || 'Could not load the Bare Act library.' }); } };

  app.get('/api/bare/state', gate, W(async (req, res) => {
    const st = B.state(), map = await liveMap(), own = new Set(st.ready_list);
    const add = Object.keys(map).filter((id) => !own.has(id) && !B.isOff(id));
    if (add.length) { st.ready_list = st.ready_list.concat(add); st.held_list = st.held_list.concat(add); st.ready_acts += add.length; st.held_acts += add.length; st.linked_acts = add.length; if (st.mode === 'auto') st.live = true; }
    res.json(st);
  }));
  app.put('/api/bare/mode', SA, (req, res) => {
    const m = String((req.body || {}).mode || ''); if (!B.setMode(m)) return res.status(400).json({ error: 'Mode must be auto, on or off.' });
    audit(null, req.user.id, 'bare_mode', 'bare', 0, m, L.ip(req)); res.json(B.state());
  });
  // A to Z index; jur=C (Central) or WB (State, with ?state=WB). Names from the statutes engine are added when it answers.
  app.get('/api/bare/index', gate, W(async (req, res) => {
    if (req.query.jur === 'T') { // Courts and Tribunals: one small cached file, filtered in the browser
      const ti = B.tribunalIndex(); if (!ti) return res.status(503).json({ error: 'Courts and Tribunals list is not available.' });
      res.set({ ETag: ti.etag, 'Cache-Control': 'private, max-age=3600', 'Content-Type': 'application/json; charset=utf-8', Vary: 'Accept-Encoding' });
      if (String(req.headers['if-none-match'] || '').replace(/^W\//, '') === ti.etag) return res.status(304).end();
      if (/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) { res.set('Content-Encoding', 'gzip'); return res.send(ti.gz); }
      return res.send(ti.json);
    }
    if (req.query.jur !== 'S') { // Central: the whole register in one small cached file; filtering and sorting happen in the browser
      const ci = B.centralIndex();
      if (ci) {
        res.set({ ETag: ci.etag, 'Cache-Control': 'private, max-age=3600', 'Content-Type': 'application/json; charset=utf-8', Vary: 'Accept-Encoding' });
        if (String(req.headers['if-none-match'] || '').replace(/^W\//, '') === ci.etag) return res.status(304).end();
        if (/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) { res.set('Content-Encoding', 'gzip'); return res.send(ci.gz); }
        return res.send(ci.json);
      }
    }
    const st = req.query.jur === 'S' ? String(req.query.state || 'WB').toUpperCase().slice(0, 2) : '';
    const jur = st ? st : 'C';
    const eng = await engineActs(st === '' ? '' : st);
    const items = B.index(st ? (st === 'WB' ? 'WB' : 'X') : 'C', eng || []);
    const secs = {}; (eng || []).forEach((e) => { if (e.sections > 0) secs[e.id] = 1; });
    items.forEach((a) => { if (!a.id && a.eid && secs[a.eid]) { a.ready = true; a.grade = 'held'; a.linked = { eid: a.eid }; } });   // 79za: a State Act whose text is in the statutes database opens from here
    res.json({ state: B.state(), jur, engine: !!eng, total: items.length, acts: items });
  }));
  app.get('/api/bare/act/:id', gate, W(async (req, res) => {
    const a = B.act(String(req.params.id)); if (!a) return res.status(404).json({ error: 'Not found.' });
    if (!a.ready) { const lv = liveOf(await liveMap(), a.id); if (lv) { a.ready = true; a.text = liveText(a.name, lv); a.linked = { eid: lv.eid }; } }
    res.json(a);
  }));
  // per-Act switch (79y): off = the Act shows Coming soon again; its text stays on the server
  app.put('/api/bare/act/:id/live', SA, (req, res) => {
    const on = (req.body || {}).on; if (typeof on !== 'boolean') return res.status(400).json({ error: 'Send on: true or false.' });
    const r = B.setLive(String(req.params.id), on); if (!r) return res.status(404).json({ error: 'Not found.' });
    audit(null, req.user.id, 'bare_live', 'bare', 0, r.id + ' ' + (on ? 'on' : 'off'), L.ip(req)); res.json(r);
  });
  app.get('/api/bare/act/:id/list', gate, (req, res) => { const r = B.list(String(req.params.id), String(req.query.kind || ''), String(req.query.year || ''), req.query.page, String(req.query.q || '').slice(0, 80)); if (!r) return res.status(404).json({ error: 'Not found.' }); res.json(r); });
  app.get('/api/bare/act/:id/repeals', gate, (req, res) => { const r = B.repeals(String(req.params.id), req.query.page); if (!r) return res.status(404).json({ error: 'Not found.' }); res.json(r); });
  app.get('/api/bare/act/:id/node/:nid', gate, W(async (req, res) => {
    const n = B.node(String(req.params.id), String(req.params.nid)); if (!n) return res.status(404).json({ error: 'Not found.' });
    if (n.soon && String(req.params.nid) === 'act') { const lv = liveOf(await liveMap(), n.act.id); if (lv) n.linked = { eid: lv.eid }; }
    res.json(n);
  }));
  app.get('/api/bare/act/:id/node/:nid/section', gate, (req, res) => { const s = B.section(String(req.params.id), String(req.params.nid), String(req.query.num || '')); if (!s) return res.status(404).json({ error: 'Not found.' }); res.json(s); });
  app.get('/api/bare/act/:id/node/:nid/all', gate, (req, res) => { const s = B.all(String(req.params.id), String(req.params.nid)); if (!s) return res.status(404).json({ error: 'Not found.' }); res.json(s); });
  // the factory publishes here (relay key or Super Admin); nothing is shown unless every check passes
  app.post('/api/bare/feed', FEEDAUTH, W(async (req, res) => {
    const r = B.feed(req.body); audit(null, (req.user && req.user.id) || null, 'bare_feed', 'bare', 0, String((req.body || {}).act_id) + '/' + String((req.body || {}).node_id || 'act'), L.ip(req)); res.json(r);
  }));
};

Object.assign(module.exports, { buildLive, nrm, _setLive: (m) => { LIVE = { at: Date.now(), map: m, busy: null }; } });
