'use strict';
// CENTRAL ACTS (Books, every firm): the central statutes database kept by the judgment engine (VLengine).
// 891 Central Acts from the official list, their text and sections refreshed by the engine's nightly job,
// and each section linked to the judgments that cite it. The portal stores nothing; it reads the engine over HTTP.
const L = require('../lib');
const BASE = () => String(process.env.KC_ENGINE_URL || process.env.ENGINE_URL || 'http://vlengine:3210').replace(/\/+$/, '');
async function engine(path, qs) {
  const u = BASE() + path + (qs ? '?' + new URLSearchParams(qs).toString() : '');
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 8000);
  try {
    const r = await fetch(u, { signal: ac.signal, headers: { accept: 'application/json', 'x-api-key': process.env.KC_ENGINE_TOKEN || process.env.ENGINE_TOKEN || process.env.KC_API_KEY || '' } });
    if (r.status === 404) { const e = new Error('Not found.'); e.status = 404; throw e; }
    if (!r.ok) { const e = new Error('The statutes database answered ' + r.status + '.'); e.status = 502; throw e; }
    return await r.json();
  } catch (e) { if (e.status) throw e; const x = new Error('The statutes database is not reachable right now. Please try again shortly.'); x.status = 503; throw x; }
  finally { clearTimeout(t); }
}
const LM = require('../lib/lawmap'); // repeal links of the law map decide the status shown (owner 11.12.2026)
const lmStatus = (name, year, st) => { try { return LM.statusOf(LM.keyOf(name, year), st); } catch (e) { return st; } };
const replacedBy = (name, year) => { // the Act that repealed this one (from the law map; read from the local cache only, no engine call)
  try { const D = require('../db').db; const k = LM.keyOf(name, year);
    const r = D.prepare("SELECT a.act_id id, a.name name FROM lm_repeals r JOIN lm_acts a ON a.akey = r.new_key WHERE r.old_key = ? AND r.status = 'in_force' ORDER BY r.rowid LIMIT 1").get(k);
    return r && r.id ? { id: r.id, name: r.name } : null; } catch (e) { return null; }
};
// 79za: firms never see the engine's internal work note, nor a work note left in square brackets at the end of an Act name
const showName = (n) => String(n || '').replace(/\s*\[[^\]]{0,200}\]\s*$/, '').trim() || String(n || '');
const num = (v) => String(v || '').toLowerCase().replace(/[^0-9a-z]/g, '').slice(0, 12);

module.exports = (app) => {
  const gate = L.need('admin', 'advocate', 'staff');
  const W = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.message || 'Could not load the Act.' }); } };
  // list of Central Acts (search by name)
  app.get('/api/acts', gate, W(async (req, res) => {
    const st = /^[A-Z]{2}$/.test(String(req.query.state || '')) ? String(req.query.state) : ''; // '' = Central Acts; WB = West Bengal State Acts (owner 11.12.2026)
    const j = await engine('/v2/acts', Object.assign(st ? { state: st } : { central: '1' }, { q: String(req.query.q || '').trim().slice(0, 120), limit: 1000 }));
    res.json({ total: j.total || 0, acts: (j.acts || []).map((a) => ({ id: a.act_id, sno: a.list_sno, name: showName(a.name), year: a.year, act_no: a.act_no, status: lmStatus(a.name, a.year, a.status), replaced_by: replacedBy(a.name, a.year), sections: a.sections_n || 0, judgments: a.n_docs || 0, text_as_on: a.text_as_on, note: '' })) });
  }));
  // one Act: sections with headings and how many judgments cite each
  app.get('/api/acts/:id', gate, W(async (req, res) => {
    const j = await engine('/v2/act/' + (parseInt(req.params.id, 10) || 0));
    const s = j.source || {};
    res.json({ act: { id: j.act.act_id, name: showName(j.act.name), year: j.act.year, status: lmStatus(j.act.name, j.act.year, j.act.status), text_as_on: j.act.text_as_on, act_no: s.act_no || null, official: s.pdf_url || null, checked: s.checked_at || null, note: '' },
      replaced_by: j.replaced_by ? { id: j.replaced_by.act_id, name: showName(j.replaced_by.name) } : null,
      sections: (j.provisions || []).map((p) => ({ kind: p.kind, num: p.num, heading: p.heading || '', has_text: !!p.has_text, judgments: p.n_docs || 0, on_point: p.n_on || 0 })) });
  }));
  // one section: its text and the judgments that cite it (on-point first when asked)
  app.get('/api/acts/:id/section', gate, W(async (req, res) => {
    const j = await engine('/v2/act/' + (parseInt(req.params.id, 10) || 0) + '/provision', { kind: req.query.kind === 'a' ? 'a' : (String(req.query.kind || 's').slice(0, 3)), num: num(req.query.num), on: req.query.on === '1' ? '1' : '0', limit: 50, offset: Math.max(0, parseInt(req.query.offset, 10) || 0) });
    res.json({ section: j.provision, total: j.total || 0, judgments: (j.results || []).map((r) => ({ id: r.id, title: r.title || '', court: r.court || '', date: r.decision_date || r.date || '', citation: r.citation || '', role: r.role || '', paras: r.paras || [], overruled: r.status === 'overruled' })) });
  }));
  // full text of the Act (plain text)
  app.get('/api/acts/:id/text', gate, W(async (req, res) => {
    const j = await engine('/v2/act/' + (parseInt(req.params.id, 10) || 0) + '/text');
    res.json({ as_on: j.as_on || null, text: j.text || '' });
  }));
};
