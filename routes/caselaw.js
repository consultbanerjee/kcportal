'use strict';
// CASE LAW: the portal's window onto the separate KC Search service (search.kclegal.us). The service keeps its own judgments database; this file only
// asks it questions (server to server, with a private key) and passes the answers on. Same for every firm; gated by the Research Desk switches.
const L = require('../lib'); const D = require('../db'); const db = D.db; const EX = require('../exportdoc'); const AI = require('../aicore');
const T = (req) => req.user.tenant_id;
const URLB = () => String(process.env.SEARCH_URL || 'http://search:3100').replace(/\/+$/, ''), KEY = () => process.env.SEARCH_API_KEY || '';
const SC = require('../lib/searchclient')({ store: { get: () => AI.getS(0, 'search_backend', 'old'), set: (m) => AI.setS(0, 'search_backend', m) } });
const configured = () => !!KEY() || !!(process.env.KC_ENGINE_TOKEN || process.env.KC_API_KEY);
const CREDIT = ''; // no publisher or data-source names in Vakpati output (owner 10.12.2026)
async function sf(path, ms = 15000) {
  if (!configured()) { const e = new Error('The case-law database is not connected yet.'); e.status = 503; throw e; }
  const r = await fetch(URLB() + path, { headers: { 'x-api-key': KEY() }, signal: AbortSignal.timeout(ms) }).catch(() => { const e = new Error('The case-law database did not answer. Please try again shortly.'); e.status = 502; throw e; });
  return r;
}
// the service marks hits with <mark>; everything else is escaped so nothing from a judgment can run in the page
const safeSnip = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/&lt;mark&gt;/g, '<mark>').replace(/&lt;\/mark&gt;/g, '</mark>').slice(0, 1200);
// owner 11.12.2026: a party may have many cases; list its other proceedings as a special reference in the report.
// The party is the first non-government party of the title, cut to its distinctive words (no Ltd / M/s / & Ors).
const GOVT = /^(?:the\s+)?(?:state|union of india|govt|government|commissioner|regional|assistant|deputy|central board|the registrar|municipal|collector|director|secretary|chief|district|superintendent|officer|employees|reserve bank|income tax|principal)\b/i;
function relParty(d) {
  const sides = String(d.title || d.parties || '').split(/\s+v(?:s)?\.?\s+/i);
  for (const s0 of sides) { const s = s0.replace(/^\s*(?:m\/s\.?|messrs\.?|the)\s+/i, '').replace(/\s*(?:&|and)\s+(?:anr|ors|others|another)\.?.*$/i, '').replace(/[.,]/g, ' ');
    if (!s.trim() || GOVT.test(s)) continue;
    const w = s.split(/\s+/).filter((x) => x && !/^(?:ltd|limited|pvt|private|co|company|corporation|inc|llp|the|of|and|&)$/i.test(x));
    if (w.length && w.join('').length >= 5) return w.slice(0, 3).join(' '); }
  return '';
}
async function relatedOf(party, folder, id) {
  if (!party) return [];
  try { const j = await Promise.race([SC.search({ q: `party:"${party.replace(/"/g, '')}"`, limit: 30 }), new Promise((r) => setTimeout(() => r(null), 8000))]);
    const key = party.toLowerCase().replace(/[^a-z0-9]/g, '');
    return ((j && j.results) || []).filter((x) => String(x.id) !== String(id) && String(x.title || '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(key))
      .slice(0, 15).map((x) => ({ title: x.title, case_no: x.case_no || '', court: x.court || '', date: x.decision_date || '' }));
  } catch (e) { return []; }
}
const okFolder = (f) => /^[A-Za-z]{2,12}$/.test(String(f)), okId = (i) => /^\d{1,12}$/.test(String(i));

module.exports = (app) => {
  const FO = require('./research').firmOn;
  const OFF = (req, res, next) => (FO(T(req)) ? next() : res.status(403).json({ error: 'The Research Desk has been switched off by your firm.' }));
  const lim = require('../lib/searchlimit').make({ name: 'cl', human: 600, job: 3000, what: 'searches and judgment openings' });   // 79za: screens and background jobs have separate allowances; the message says how many minutes are left
  const fail = (res, e) => res.status(e.status || 500).json({ error: e.message });

  app.get('/api/research/caselaw/status', L.office, OFF, async (req, res) => {
    if (!configured()) return res.json({ on: false, courts: [], credit: CREDIT });
    try { const c = await SC.courts(); res.json({ on: c.on, courts: c.courts, credit: CREDIT }); } catch (e) { res.json({ on: false, courts: [], credit: CREDIT }); }
  });
  const getDoc = (folder, id) => SC.doc(folder, id); app.locals.getDoc = getDoc;
  app.get('/api/research/caselaw/search', L.office, OFF, lim, async (req, res) => {
    const q = L.str(req.query.q, 300).trim(); if (q.length < 3) return res.json({ results: [], credit: CREDIT });
    const p = new URLSearchParams({ q, limit: String(Math.min(L.int(req.query.limit) || 20, 30)), offset: String(Math.max(L.int(req.query.offset) || 0, 0)), sort: req.query.sort === 'date' ? 'date' : 'rank' });
    const courts = String(req.query.courts || '').split(',').filter(okFolder).slice(0, 40).join(','); if (courts) p.set('courts', courts);
    for (const k of ['year_from', 'year_to']) { const v = L.int(req.query[k]); if (v > 1900 && v < 2100) p.set(k, String(v)); }
    const km = q.toUpperCase().replace(/\s+/g, ' ').match(/^(?:KCL )?(\d{4}) ([A-Z0-9]{1,8}) (\d{1,6})$/);
    if (km) { // a KCL number opens that judgment directly
      try {
        const kr = await sf('/api/v1/kcl/' + encodeURIComponent('KCL ' + km[1] + ' ' + km[2] + ' ' + km[3]), 8000);
        if (kr.ok) { const k = await kr.json(); const d = await getDoc(k.folder, k.id); if (d) return res.json({ credit: CREDIT, more: false, kclHit: true, results: [{ folder: k.folder, id: k.id, kcl: k.kcl, title: d.title, court: d.court, citation: d.citation, decision_date: d.decision_date, treat: d.treat || '', snip: safeSnip(String(d.body || '').slice(0, 300)) }] }); }
        return res.json({ credit: CREDIT, more: false, results: [] });
      } catch (e) { return fail(res, e); }
    }
    try {
      const j = await SC.search(p).catch(() => null); if (!j) return res.status(502).json({ error: 'The case-law search could not be completed.' });
      res.json({ credit: CREDIT, ms: j.ms, more: !!j.more, courts: j.courts, results: (j.results || []).map((x) => ({ ...x, snip: safeSnip(x.snip) })) });
    } catch (e) { fail(res, e); }
  });
  app.get('/api/research/caselaw/doc/:folder/:id', L.office, OFF, lim, async (req, res) => {
    if (!okFolder(req.params.folder) || !okId(req.params.id)) return res.status(400).json({ error: 'Not found.' });
    try { const d = await getDoc(req.params.folder, req.params.id); if (!d) return res.status(404).json({ error: 'Not found.' });
      try { const HN = require('../lib/headnote'); if (d.body && !HN.get(req.params.folder, req.params.id)) HN.make(T(req), d, req.params.folder, req.params.id, require('../lib/lawreport').parse(d).headnote, 15).catch(() => {}); } catch (e) { /* the view never waits for the headnote */ }
      res.json({ credit: CREDIT, review_flag: require('./judgreview').flagged({ id: req.params.id, folder: req.params.folder, court: String(req.params.folder).replace(/^kn/, '') }), doc: { ...d, body: String(d.body || '').slice(0, 300000), raw_html: undefined } }); } catch (e) { fail(res, e); }
  });
  const specOf = (d) => ({ firm: '', title: d.title || 'Judgment', subtitle: [d.court, require('../lib/citeshow').show(d.citation), d.decision_date].filter(Boolean).join(' · '), sections: [
    { heading: 'Details', kv: [['Court', d.court], ['Case number', d.case_no], ['Decided on', d.decision_date], ['Judge', d.judge], ['Citation', require('../lib/citeshow').show(d.citation)], ['Parties', d.parties], ['Disposal', d.disposal]] },
    { heading: 'Judgment', text: d.body ? String(d.body).slice(0, 250000) : 'The full text is not stored in the search database. Open the original judgment from the portal.' } ] });
  // download as Word or PDF. PDF is the original court file when we hold it, otherwise a PDF made from the text.
  app.get('/api/research/caselaw/doc/:folder/:id/:fmt', L.office, OFF, lim, async (req, res) => {
    const { folder, id, fmt } = req.params; if (!okFolder(folder) || !okId(id) || !['docx', 'pdf'].includes(fmt)) return res.status(400).json({ error: 'Choose docx or pdf.' });
    try {
      const d = await getDoc(folder, id); if (!d) return res.status(404).json({ error: 'Not found.' });
      const name = String(d.title || 'judgment').replace(/[^\w .-]/g, '_').slice(0, 80) || 'judgment';
      if (fmt === 'pdf' && d.body) { // Vakpati Law Report layout with print options (owner 10.12.2026)
        const q = req.query || {}; const HN = require('../lib/headnote'); let notes = HN.get(folder, id);
        if (!notes) notes = await Promise.race([HN.make(T(req), d, folder, id, require('../lib/lawreport').parse(d).headnote, 20).catch(() => null), new Promise((r) => setTimeout(() => r(null), 120000))]);
        const rp = q.sr === '0' ? '' : relParty(d); const related = await relatedOf(rp, folder, id); // special reference on/off (owner 11.12.2026)
        const buf = await require('../lib/lawreport').build({ ...d, id }, { related, relatedParty: rp, notes, pending: !notes, size: +q.size || 12, lh: +q.lh || 1.42, headnote: q.hn !== '0', firm: (db.prepare("SELECT name FROM tenants WHERE id=? AND kind='firm'").get(T(req)) || {}).name || '' });
        if (q.print === '1') { res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${name}.pdf"`, 'Cache-Control': 'no-store' }); return res.end(buf); }
        return EX.send(res, buf, 'pdf', name); }
      if (fmt === 'pdf') {
        const r = await SC.pdf(folder, id);
        if (r && r.ok) { const buf = Buffer.from(await r.arrayBuffer()); if (buf.subarray(0, 4).toString() === '%PDF') return EX.send(res, buf, 'pdf', name); }
      }
      const spec = specOf(d); if (fmt === 'pdf' && !d.body) return res.status(404).json({ error: 'The original file is not available right now.' });
      return EX.send(res, await EX.build(spec, fmt), fmt, name);
    } catch (e) { fail(res, e); }
  });
  // ---- headnote queue for the scheduled Claude editor session (owner 11.12.2026: no API credits for this work) ----
  const editorOk = (req) => req.user && (req.user.role === 'superadmin' || (req.user.role === 'admin' && String(T(req)) === String(AI.getS(0, 'headnote_editor_tenant', '1'))));
  const EDIT = (req, res, next) => (editorOk(req) ? next() : res.status(403).json({ error: 'Not allowed.' }));
  app.get('/api/research/headnote-queue/status', L.requireLogin, EDIT, (req, res) => res.json({ counts: require('../lib/headnote').counts(), api: require('../lib/headnote').apiOn(), gemini: require('../lib/hndraft').status(), notes: require('../db').db.prepare("SELECT status, substr(note,1,260) n, count(*) c FROM judgment_queue WHERE status IN ('local-weak','failed','localfail') AND note IS NOT NULL GROUP BY status, substr(note,1,140) ORDER BY c DESC LIMIT 25").all() }));
  // plain page with the next judgment's full text, so the editor session can read it in the browser
  app.get('/api/research/headnote-queue/next', L.requireLogin, EDIT, async (req, res) => {
    const HN = require('../lib/headnote'); const esc = (x) => String(x == null ? '' : x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    for (let n = 0; n < 5; n++) { const q = HN.lease(); if (!q) return res.type('html').send('<p id="vk-empty">QUEUE EMPTY</p>');
      let d = null; try { d = await getDoc('kn' + q.folder, q.doc_id); } catch (e) { d = null; }
      if (!d || !d.body) { HN.done(q.folder, q.doc_id, 'skipped', 'no text'); continue; }
      return res.type('html').send(`<!doctype html><meta charset="utf-8"><title>${esc(d.title)}</title><pre id="vk-meta">FOLDER=${esc(q.folder)}\nID=${esc(q.doc_id)}\nCOURT=${esc(d.court_name || d.court)}\nTITLE=${esc(d.title)}\nDATE=${esc(d.decision_date)}\nCASE_NO=${esc(d.case_no)}\nBENCH=${esc(d.judge)}</pre>${(() => { const r = HN.refGet(q.folder, q.doc_id); return r ? `<pre id="vk-ref">REFERENCE (read only, do not copy; write our own headnote)\n${esc(r)}</pre>` : ''; })()}<pre id="vk-text">${esc(d.body)}</pre>`); }
    res.type('html').send('<p id="vk-empty">QUEUE EMPTY</p>');
  });
  // private reference notes for the editor (owner 11.12.2026): stored, never shown; deleted when our headnote is saved
  app.post('/api/research/headnote-queue/refs', L.office, EDIT, (req, res) => {
    const HN = require('../lib/headnote'); const rows = Array.isArray(req.body && req.body.rows) ? req.body.rows.slice(0, 200) : []; let n = 0;
    for (const r of rows) { if (!okFolder(r.folder) || !okId(String(r.id)) || !r.note) continue; HN.refPut(r.folder, r.id, r.note); if (r.priority) HN.enqueue(r.folder, r.id, +r.priority || 10); n++; }
    res.json({ ok: true, stored: n });
  });
  // queue many judgments at once (landmark lists): rows [{folder,id}], priority 10 by default
  app.post('/api/research/headnote-queue/bulk', L.office, EDIT, (req, res) => {
    const HN = require('../lib/headnote'); const rows = Array.isArray(req.body && req.body.rows) ? req.body.rows.slice(0, 2000) : []; const pr = Math.min(20, Math.max(0, parseInt(req.body.priority, 10) || 10)); let n = 0;
    for (const r of rows) { if (!okFolder(r.folder) || !okId(String(r.id))) continue; if (!HN.get(r.folder, r.id)) { HN.enqueue(r.folder, r.id, pr); n++; } }
    res.json({ ok: true, queued: n });
  });
  // put old 'claude' / 'draft-gemini' items back in the queue so the local-first flow takes them (owner 15.12.2026)
  app.post('/api/research/headnote-queue/requeue', L.requireLogin, EDIT, (req, res) => {
    const from = String((req.body && req.body.status) || ''); if (!['claude', 'draft-gemini', 'failed', 'localfail', 'local-weak'].includes(from)) return res.status(400).json({ error: 'status not allowed.' });
    const lim = Math.min(2000, Math.max(1, parseInt(req.body.limit, 10) || 200));
    const dbx = require('../db').db; const r = dbx.prepare("UPDATE judgment_queue SET status=CASE WHEN EXISTS(SELECT 1 FROM hn_drafts h WHERE h.folder=judgment_queue.folder AND h.doc_id=judgment_queue.doc_id AND h.status='draft-local') THEN 'local-done' ELSE 'queued' END, tries=0, leased_at=NULL WHERE rowid IN (SELECT rowid FROM judgment_queue WHERE status=? LIMIT ?)").run(from, lim);
    res.json({ ok: true, requeued: r.changes });
  });
  app.post('/api/research/headnote-queue/:folder/:id', L.requireLogin, EDIT, async (req, res) => {
    if (!okFolder(req.params.folder) || !okId(req.params.id)) return res.status(400).json({ error: 'Not found.' });
    try { const HN = require('../lib/headnote'); const { folder, id } = req.params; const d = await getDoc('kn' + folder, id).catch(() => null);
      const official = d ? require('../lib/lawreport').parse(d).headnote : '';
      if (req.body && req.body.skip) { HN.done(folder, id, 'skipped', String(req.body.skip).slice(0, 200)); return res.json({ ok: true, skipped: true }); }
      HN.accept(folder, id, req.body, official); res.json({ ok: true }); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  });
  // ---- Gemini drafts, Claude checks (owner 11.12.2026) ----
  const HD = require('../lib/hndraft'); const hdOpts = { getDoc, parseHeadnote: (d) => (require('../lib/lawreport').parse(d) || {}).headnote || '' };
  HD.configure(hdOpts); app.locals.hnDraftStart = () => HD.startWorker(hdOpts);
  // compact view for the Claude checker (owner 15.12.2026): only the paragraphs the draft cites, plus the opening and the closing order
  const compactText = (body, data) => { try { const j = JSON.parse(data); const cited = new Set(); for (const c of HD.citedParas([j.headnote, j.result, j.held].filter(Boolean).join(' '))) for (const n of c.nums) cited.add(n);
      const b = String(body); const parts = b.split(/\n(?=[ \t]*\(?\d{1,4}[.)][ \t]+\S)/); const keep = parts.filter((x) => { const m = /^[ \t]*\(?(\d{1,4})[.)]/.exec(x); return m && cited.has(+m[1]); });
      return b.slice(0, 1500) + '\n\n[... only the paragraphs cited in the draft follow ...]\n\n' + keep.join('\n\n').slice(0, 14000) + '\n\n[... closing part of the judgment ...]\n\n' + b.slice(-2500); } catch (e) { return String(body).slice(0, 12000); } };
  // plain page: the next Gemini draft with the full judgment, for the scheduled Claude checker
  app.get('/api/research/headnote-queue/review/next', L.requireLogin, EDIT, async (req, res) => {
    const HN = require('../lib/headnote'); const esc = (x) => String(x == null ? '' : x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    for (let n = 0; n < 5; n++) { const r = HD.leaseDraft(); if (!r) break;
      let d = null; try { d = await getDoc('kn' + r.folder, r.doc_id); } catch (e) { d = null; }
      if (!d || !d.body) { HD.review(r.folder, r.doc_id, 'reject', null, null, '', 'judgment text not available'); continue; }
      const ref = HN.refGet(r.folder, r.doc_id); const paras = HD.paraNumbers(d.body);
      return res.type('html').send(`<!doctype html><meta charset="utf-8"><title>${esc(d.title)}</title><pre id="vk-meta">FOLDER=${esc(r.folder)}\nID=${esc(r.doc_id)}\nCOURT=${esc(d.court_name || d.court)}\nTITLE=${esc(d.title)}\nDATE=${esc(d.decision_date)}\nCASE_NO=${esc(d.case_no)}\nBENCH=${esc(d.judge)}\nDRAFT_MODEL=${esc(r.model)}\nNUMBERED_PARAS=${paras.size ? '1-' + Math.max(...paras) : 'none'}</pre>`
        + `<pre id="vk-draft">${esc(JSON.stringify(JSON.parse(r.data), null, 1))}</pre>`
        + (ref ? `<pre id="vk-ref">REFERENCE (read only, do not copy)\n${esc(ref)}</pre>` : '') + `<pre id="vk-text">${esc(req.query.compact ? compactText(d.body, r.data) : d.body)}</pre>`); }
    res.type('html').send('<p id="vk-empty">NO DRAFTS</p>');
  });
  // checker's verdict: {action:'approve'} | {action:'correct'|'rewrite', data:{...}} | {action:'reject', note}
  app.post('/api/research/headnote-queue/review/:folder/:id', L.requireLogin, EDIT, async (req, res) => {
    if (!okFolder(req.params.folder) || !okId(req.params.id)) return res.status(400).json({ error: 'Not found.' });
    try { const { folder, id } = req.params; const b = req.body || {}; const d = await getDoc('kn' + folder, id).catch(() => null);
      const official = d ? hdOpts.parseHeadnote(d) : '';
      res.json({ ok: true, ...HD.review(folder, id, String(b.action || ''), b.data, d && d.body ? d : null, official, b.note ? String(b.note).slice(0, 500) : '') });
    } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  });
  app.get('/api/research/headnote-queue/gemini', L.office, EDIT, (req, res) => res.json(HD.status()));
  app.post('/api/research/headnote-queue/gemini', L.office, EDIT, (req, res) => { AI.setS(0, 'headnote_gemini', req.body && req.body.on ? '1' : '0'); res.json(HD.status()); });
  app.post('/api/research/caselaw/to-case', L.office, OFF, async (req, res) => {
    const b = req.body || {}; if (!okFolder(b.folder) || !okId(b.id)) return res.status(400).json({ error: 'Not found.' });
    const m = db.prepare('SELECT * FROM matters WHERE id=? AND tenant_id=?').get(L.int(b.matter_id), T(req));
    if (!m || !app.locals.matterAtLeast(req, m, 'work')) return res.status(404).json({ error: 'Not found.' });
    try {
      const d = await getDoc(b.folder, b.id); if (!d) return res.status(404).json({ error: 'Not found.' });
      const note = ['Judgment — ' + (d.title || ''), [d.court, d.case_no, require('../lib/citeshow').show(d.citation), d.decision_date, d.judge].filter(Boolean).join(' · '), '', String(d.body || '').slice(0, 1200)].join('\n').slice(0, 8000);
      db.prepare('INSERT INTO notings(tenant_id,matter_id,user_id,note) VALUES (?,?,?,?)').run(T(req), m.id, req.user.id, note);
      D.audit(T(req), req.user.id, 'caselaw_to_case', 'matter', m.id, String(d.title || '').slice(0, 80), L.ip(req)); res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });
  // ---- Reading the judgment: the reader's own highlights / underlines (kept per person), annotated copies, filing into a client's Judgements folder ----
  db.exec('CREATE TABLE IF NOT EXISTS cl_marks (tenant_id INTEGER NOT NULL, user_id INTEGER NOT NULL, folder TEXT NOT NULL, doc_id TEXT NOT NULL, marks TEXT NOT NULL DEFAULT \'[]\', updated_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(tenant_id,user_id,folder,doc_id))');
  const cleanMarks = (a) => (Array.isArray(a) ? a : []).slice(0, 3000).map((m) => ({ s: parseInt(m && m.s, 10), e: parseInt(m && m.e, 10), k: m && m.k === 'h' ? 'h' : 'u', c: /^#[0-9a-fA-F]{6}$/.test(String(m && m.c)) ? String(m.c) : '#000000' })).filter((m) => Number.isInteger(m.s) && Number.isInteger(m.e) && m.s >= 0 && m.e > m.s && m.e <= 400000);
  const annSpec = (d, marks) => { const sp = specOf(d), body = String(d.body || '').slice(0, 250000); const j = sp.sections.find((x) => x.heading === 'Judgment'); if (j && d.body) { j.text = body; j.marks = cleanMarks(marks).filter((m) => m.s < body.length).map((m) => ({ ...m, e: Math.min(m.e, body.length) })); } return sp; };
  const fname = (d, tail) => (String(d.title || 'judgment').replace(/[^\w .,()-]/g, '_').slice(0, 80).trim() || 'judgment') + (tail || '');
  app.get('/api/research/caselaw/marks/:folder/:id', L.office, OFF, (req, res) => {
    if (!okFolder(req.params.folder) || !okId(req.params.id)) return res.status(400).json({ error: 'Not found.' });
    const r = db.prepare('SELECT marks FROM cl_marks WHERE tenant_id=? AND user_id=? AND folder=? AND doc_id=?').get(T(req), req.user.id, req.params.folder, req.params.id);
    let m = []; try { m = JSON.parse(r ? r.marks : '[]'); } catch (e) {} res.json({ marks: cleanMarks(m) });
  });
  app.put('/api/research/caselaw/marks/:folder/:id', L.office, OFF, (req, res) => {
    if (!okFolder(req.params.folder) || !okId(req.params.id)) return res.status(400).json({ error: 'Not found.' });
    const m = cleanMarks((req.body || {}).marks);
    if (!m.length) db.prepare('DELETE FROM cl_marks WHERE tenant_id=? AND user_id=? AND folder=? AND doc_id=?').run(T(req), req.user.id, req.params.folder, req.params.id);
    else db.prepare('INSERT INTO cl_marks(tenant_id,user_id,folder,doc_id,marks) VALUES (?,?,?,?,?) ON CONFLICT(tenant_id,user_id,folder,doc_id) DO UPDATE SET marks=excluded.marks, updated_at=CURRENT_TIMESTAMP').run(T(req), req.user.id, req.params.folder, req.params.id, JSON.stringify(m));
    res.json({ ok: true });
  });
  // the original court PDF when held, otherwise a PDF made from the text
  const pdfOf = async (folder, id, d) => {
    const r = await sf(`/api/v1/doc/${folder}/${id}/pdf`, 90000).catch(() => null);
    if (r && r.ok) { const buf = Buffer.from(await r.arrayBuffer()); if (buf.subarray(0, 4).toString() === '%PDF') return buf; }
    return d.body ? EX.build(specOf(d), 'pdf') : null;
  };
  app.post('/api/research/caselaw/doc/:folder/:id/annotated/:fmt', L.office, OFF, lim, async (req, res) => {
    const { folder, id, fmt } = req.params; if (!okFolder(folder) || !okId(id) || !['docx', 'pdf'].includes(fmt)) return res.status(400).json({ error: 'Choose docx or pdf.' });
    try { const d = await getDoc(folder, id); if (!d) return res.status(404).json({ error: 'Not found.' }); EX.send(res, await EX.build(annSpec(d, (req.body || {}).marks), fmt), fmt, fname(d, ' - marked')); } catch (e) { fail(res, e); }
  });
  // file into a client's folder: Judgements (made if it is missing). Rights are the same as for adding files to that client.
  const clientDir = (req, res) => {
    const cid = L.int((req.body || {}).client_id), t = T(req), H = app.locals.fsHelpers;
    if (!cid || !db.prepare('SELECT 1 FROM clients WHERE id=? AND tenant_id=?').get(cid, t)) { res.status(404).json({ error: 'Choose a client.' }); return null; }
    const lv = app.locals.clientLevel ? app.locals.clientLevel(req, cid) : 'edit'; if (!lv || lv === 'view') { res.status(403).json({ error: 'You are not on a case for this client with rights to add files.' }); return null; }
    if (!H) { res.status(503).json({ error: 'Files are not ready yet.' }); return null; }
    H.seed(t, cid, req.user.id);
    const f = db.prepare("SELECT id FROM fs_nodes WHERE tenant_id=? AND client_id=? AND parent_id IS NULL AND kind='folder' AND deleted_at IS NULL AND lower(name)='judgements'").get(t, cid);
    return { cid, t, H, parent: f ? f.id : H.ensurePath(t, cid, ['Judgements'], req.user.id, false) };
  };
  app.post('/api/research/caselaw/to-client', L.office, OFF, lim, async (req, res) => {
    const b = req.body || {}; if (!okFolder(b.folder) || !okId(b.id)) return res.status(400).json({ error: 'Not found.' });
    const kinds = { pdf: ['pdf', ''], docx: ['docx', ''], annotated_pdf: ['pdf', ' - marked'], annotated_docx: ['docx', ' - marked'] }, k = kinds[b.kind]; if (!k) return res.status(400).json({ error: 'Choose what to save.' });
    const dir = clientDir(req, res); if (!dir) return;
    try {
      const d = await getDoc(b.folder, b.id); if (!d) return res.status(404).json({ error: 'Not found.' });
      let buf; if (b.kind === 'pdf') buf = await pdfOf(b.folder, b.id, d); else if (b.kind === 'docx') buf = await EX.build(specOf(d), 'docx'); else buf = await EX.build(annSpec(d, b.marks), k[0]);
      if (!buf) return res.status(404).json({ error: 'The original file is not available right now.' });
      const r = await dir.H.putFile(dir.t, { clientId: dir.cid, parent: dir.parent, name: fname(d, k[1]) + '.' + k[0], buffer: buf, mime: EX.MIME[k[0]], uid: req.user.id, visible: false });
      D.audit(dir.t, req.user.id, 'caselaw_to_client', 'fs', r.id, r.name.slice(0, 80), L.ip(req)); res.json({ ok: true, name: r.name });
    } catch (e) { fail(res, e); }
  });
  app.post('/api/research/caselaw/note-to-client', L.office, OFF, async (req, res) => {
    const b = req.body || {}, note = L.str(b.note, 20000).trim(); if (!note) return res.status(400).json({ error: 'The note is empty.' });
    const dir = clientDir(req, res); if (!dir) return;
    try {
      const title = L.str(b.title, 200) || 'Judgment';
      const buf = await EX.build({ firm: '', title: 'Note on: ' + title, subtitle: L.str(b.sub, 300), sections: [{ heading: 'Note', text: note }] }, 'docx');
      const r = await dir.H.putFile(dir.t, { clientId: dir.cid, parent: dir.parent, name: (title.replace(/[^\w .,()-]/g, '_').slice(0, 70).trim() || 'judgment') + ' - note.docx', buffer: buf, mime: EX.MIME.docx, uid: req.user.id, visible: false });
      D.audit(dir.t, req.user.id, 'caselaw_note_to_client', 'fs', r.id, r.name.slice(0, 80), L.ip(req)); res.json({ ok: true, name: r.name });
    } catch (e) { fail(res, e); }
  });
  // ---- Super Admin: run the whole judgments engine from inside the portal (no need to open the search service's own admin page) ----
  const SA = L.need('superadmin');
  const sp = async (path, body) => {
    if (!configured()) { const e = new Error('The case-law database is not connected yet.'); e.status = 503; throw e; }
    const r = await fetch(URLB() + '/api/v1/admin' + path, { method: body ? 'POST' : 'GET', headers: { 'x-api-key': KEY(), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) }).catch(() => { const e = new Error('The case-law engine did not answer.'); e.status = 502; throw e; });
    const j = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(j.error || 'The case-law engine refused this.'); e.status = r.status === 400 ? 400 : 502; throw e; } return j;
  };
  app.get('/api/platform/caselaw/engine', SA, async (req, res) => {
    try { const j = await sp('/state'); delete j.drive.client_id; res.json(j); } catch (e) { fail(res, e); }
  });
  // Which judgments engine answers firms: old (kcsearch) | new (VLengine, falls back to old if down) | compare (shows new, records old beside it)
  app.get('/api/platform/caselaw/backend', SA, async (req, res) => { try { res.json(await SC.health()); } catch (e) { fail(res, e); } });
  app.post('/api/platform/caselaw/backend', SA, (req, res) => { try { const m = SC.setMode(String((req.body || {}).mode || '')); D.audit(null, req.user.id, 'caselaw_backend', 'search', 0, m, L.ip(req)); res.json({ ok: true, mode: m }); } catch (e) { fail(res, e); } });
  app.get('/api/platform/caselaw/compare', SA, async (req, res) => { const q = L.str(req.query.q, 300).trim(); if (q.length < 3) return res.json({ results: [] }); try { const j = await SC.search(new URLSearchParams({ q, limit: '20' }), { mode: 'compare' }); res.json({ via: j.via, compare: j.compare || null, new: j.results.map((x) => ({ folder: x.folder, id: x.id, title: x.title, court: x.court, decision_date: x.decision_date })) }); } catch (e) { fail(res, e); } });
  // Super Admin probe (15.12.2026): what the search engines hold for a court and a year - counts, ordering and the first hits; never returns judgment text
  app.get('/api/platform/caselaw/probe', SA, async (req, res) => {
    try {
      const p = new URLSearchParams(); for (const k of ['q', 'courts', 'year_from', 'year_to', 'sort', 'limit', 'offset']) if (req.query[k] !== undefined) p.set(k, L.str(req.query[k], 120));
      if (!p.get('q')) p.set('q', 'the'); if (!p.get('limit')) p.set('limit', '5');
      const mode = ['new', 'old'].includes(req.query.mode) ? req.query.mode : 'new';
      const j = await SC.search(p, { mode });
      res.json({ mode, via: j.via, more: !!j.more, ms: j.ms, courts: j.courts, n: (j.results || []).length, first: (j.results || []).slice(0, 8).map((x) => ({ folder: x.folder, id: x.id, court: x.court, date: x.decision_date, title: String(x.title || '').slice(0, 70) })) });
    } catch (e) { fail(res, e); }
  });
  // Super Admin check (17.12.2026): can a search hit be opened? Searches, opens the first hits and reports found / not found with the text length - never the text itself
  app.get('/api/platform/caselaw/opencheck', SA, async (req, res) => {
    try {
      const q = L.str(req.query.q, 200).trim() || 'the', mode = ['new', 'old'].includes(req.query.mode) ? req.query.mode : 'new';
      const j = await SC.search(new URLSearchParams({ q, limit: '5' }), { mode }); const out = [];
      for (const x of (j.results || []).slice(0, 5)) { const t0 = Date.now(); let r; try { const d = await getDoc(x.folder, x.id); r = d ? 'opened, ' + String(d.body || '').length + ' characters' : 'NOT FOUND'; } catch (e) { r = 'error: ' + e.message; } out.push({ folder: x.folder, id: x.id, title: String(x.title || '').slice(0, 50), result: r, ms: Date.now() - t0 }); }
      res.json({ mode, via: j.via, n: out.length, opened: out.filter((o) => /^opened/.test(o.result)).length, items: out });
    } catch (e) { fail(res, e); }
  });
  app.get('/api/platform/caselaw/stats', SA, async (req, res) => { try { res.json(await sp('/stats' + (req.query.fresh === '1' ? '?fresh=1' : ''))); } catch (e) { fail(res, e); } });
  app.post('/api/platform/caselaw/engine/:action', SA, async (req, res) => {
    const a = req.params.action, b = req.body || {};
    try {
      if (a === 'court') { if (!/^[A-Za-z0-9_-]{1,12}$/.test(String(b.code)) || !['off', 'meta', 'full'].includes(b.tier)) return res.status(400).json({ error: 'Bad request.' }); await sp('/court', { code: b.code, tier: b.tier }); }
      else if (a === 'settings') { const o = {}; if (b.auto !== undefined) o.auto = !!b.auto; for (const k of ['hour', 'delay_ms', 'min_free_gb', 'concurrency']) if (b[k] !== undefined) o[k] = L.int(b[k]); await sp('/settings', o); }
      else if (a === 'run') await sp('/run', b.code && /^[A-Za-z0-9_-]{1,12}$/.test(String(b.code)) ? { code: b.code } : {});
      else if (a === 'pause') await sp('/pause', { paused: !!b.paused });
      else if (a === 'stop') await sp('/stop', {});
      else return res.status(404).json({ error: 'Not found.' });
      D.audit(null, req.user.id, 'caselaw_engine_' + a, 'search', 0, JSON.stringify(b).slice(0, 120), L.ip(req)); res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });
  // One time after this release: the engine updates every day at 3 am India time (most judgments are uploaded by then), two files at once,
  // PDFs stop if the server disk falls below 15 GB free, and a first full update is started so the library is brought up to date.
  setTimeout(async () => {
    try {
      if (!configured() || AI.getS(0, 'cl_engine_cfg', '') === 'v63') return;
      await sp('/settings', { auto: true, hour: 3, concurrency: 2, min_free_gb: 15 }); AI.setS(0, 'cl_engine_cfg', 'v63');
      await sp('/run', {});
    } catch (e) { console.error('caselaw engine config', e.message); }
  }, 120000).unref();
  // used by the AI answer: a few real judgments to read first, so the answer rests on cases that exist
  app.locals.caselawContext = async (q) => {
    if (!configured()) return '';
    try {
      const j = await SC.search(new URLSearchParams({ q: String(q).replace(/["()*:^]/g, ' ').slice(0, 200), limit: '4', sort: 'rank' })); const rs = (j.results || []).slice(0, 4); if (!rs.length) return '';
      return '\n\nJudgments found in the firm\'s case-law database (these exist; read them before answering and cite them by court, case and date):\n' + rs.map((x, i) => `${i + 1}. ${x.kcl ? x.kcl + ' — ' : ''}${x.treat ? '[MARKED: ' + x.treat + '] ' : ''}${x.title} — ${x.court || x.folder || ''} — ${x.decision_date || x.year || ''} ${x.citation ? '— ' + x.citation : ''}\n   ${String(x.snip || '').replace(/<[^>]+>/g, '').slice(0, 500)}`).join('\n');
    } catch (e) { return ''; }
  };
};
module.exports.CREDIT = CREDIT;
