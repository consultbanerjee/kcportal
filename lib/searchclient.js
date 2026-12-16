'use strict';
// Search client for the Vakpati portal: talks to the NEW engine (VLengine, /api/v1; was kcengine) and the OLD kcsearch service (port 3100).
// Modes (setting search_backend, set by Super Admin):  old | new | compare
//   old     - only the old kcsearch.                      (default until the switch)
//   new     - new engine first; if it is down/slow/errors, falls back to old automatically.
//   compare - asks both, shows the NEW answer and attaches the OLD list + overlap for the Super Admin to judge.
// Result "folder" of a NEW-engine hit is prefixed "kn" (e.g. knSC) so a later doc/pdf request goes to the engine that owns that id.
const KN = 'kn';
const trim = (u) => String(u || '').replace(/\/+$/, '');
const MODES = ['old', 'new', 'compare'];

function create(opts = {}) {
  const env = opts.env || process.env, doFetch = opts.fetch || globalThis.fetch;
  const cfg = () => ({
    oldUrl: trim(env.SEARCH_URL || 'http://search:3100'), oldKey: env.SEARCH_API_KEY || '',
    newUrl: trim(env.KC_ENGINE_URL || 'http://vlengine:3210'), newKey: env.KC_ENGINE_TOKEN || env.KC_API_KEY || '',
    breakMs: +env.KC_ENGINE_BREAK_MS || 30000, newTimeout: +env.KC_ENGINE_TIMEOUT_MS || 8000,
  });
  const store = opts.store || { get: () => 'old', set: () => {} };           // store.get() -> mode ; store.set(mode)
  let downUntil = 0, lastErr = '';
  const now = opts.now || (() => Date.now());
  const mode = () => { const m = String(store.get() || 'old'); return MODES.includes(m) ? m : 'old'; };
  const newConfigured = () => !!cfg().newKey;
  const oldConfigured = () => !!cfg().oldKey;
  const newUp = () => newConfigured() && now() >= downUntil;

  async function call(which, path, ms, init = {}) {
    const c = cfg(), base = which === 'new' ? c.newUrl : c.oldUrl, key = which === 'new' ? c.newKey : c.oldKey;
    const r = await doFetch(base + path, { ...init, headers: { 'x-api-key': key, ...(init.headers || {}) }, signal: AbortSignal.timeout(ms || (which === 'new' ? c.newTimeout : 15000)) });
    return r;
  }
  // a call to the new engine that trips the breaker on network failure / 5xx (a 4xx or 404 is an answer, not an outage)
  async function callNew(path, ms, init) {
    try { const r = await call('new', path, ms, init); if (r.status >= 500) throw new Error('engine ' + r.status); return r; }
    catch (e) { downUntil = now() + cfg().breakMs; lastErr = String(e.message || e); throw e; }
  }

  // ---- normalisers: the portal UI always sees the old field set ----
  const normHit = (x, backend) => {
    const o = { ...x };
    o.folder = backend === 'new' ? KN + String(x.folder || x.court || '') : String(x.folder || '');
    o.id = String(x.id); o.title = x.title || ''; o.court = x.court || ''; o.citation = x.citation || '';
    o.decision_date = x.decision_date || x.date || ''; o.snip = x.snip || ''; o.kcl = x.kcl || '';
    o.backend = backend; return o;
  };
  const normSearch = (j, backend) => ({ ms: j.ms || 0, more: !!j.more, courts: j.courts || [], mode: j.mode, results: (j.results || []).map((x) => normHit(x, backend)) });
  const normDoc = (d, backend) => d && ({ title: '', court: '', case_no: '', decision_date: '', judge: '', citation: '', parties: '', disposal: '', body: '', ...d, backend });
  const split = (folder) => String(folder).startsWith(KN) ? { backend: 'new', folder: String(folder).slice(KN.length) } : { backend: 'old', folder: String(folder) };

  async function searchOne(which, qs) {
    const r = which === 'new' ? await callNew('/api/v1/search?' + qs) : await call('old', '/api/v1/search?' + qs);
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(which + ' search ' + r.status);
    return normSearch(j, which);
  }
  async function search(params, o = {}) {                 // params: URLSearchParams | object ; o.mode overrides the setting (Super Admin compare)
    const qs = String(params instanceof URLSearchParams ? params : new URLSearchParams(params)), m = o.mode && MODES.includes(o.mode) ? o.mode : mode();
    if (m === 'old' || !newUp()) { if (m !== 'old' && !oldConfigured()) throw Object.assign(new Error('The case-law database did not answer. Please try again shortly.'), { status: 502 }); return { ...(await searchOne('old', qs)), via: 'old' }; }
    if (m === 'compare') {
      const [a, b] = await Promise.allSettled([searchOne('new', qs), oldConfigured() ? searchOne('old', qs) : Promise.reject(new Error('old off'))]);
      if (a.status !== 'fulfilled') { if (b.status === 'fulfilled') return { ...b.value, via: 'old', fallback: true }; throw a.reason; }
      const out = { ...a.value, via: 'new' };
      if (b.status === 'fulfilled') {
        const key = (x) => String(x.title || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40);
        const ok = new Set(b.value.results.map(key)); const n = a.value.results.length;
        out.compare = { old: b.value.results.map((x) => ({ folder: x.folder, id: x.id, title: x.title, court: x.court, decision_date: x.decision_date })), old_ms: b.value.ms, new_ms: a.value.ms, overlap: a.value.results.filter((x) => ok.has(key(x))).length, new_count: n, old_count: b.value.results.length };
      }
      return out;
    }
    try { return { ...(await searchOne('new', qs)), via: 'new' }; }
    catch (e) { if (!oldConfigured()) throw Object.assign(new Error('The case-law database did not answer. Please try again shortly.'), { status: 502 }); return { ...(await searchOne('old', qs)), via: 'old', fallback: true }; }
  }
  async function doc(folder, id) {                         // -> doc object or null (404). Routed by the folder prefix.
    const s = split(folder);
    if (s.backend === 'new') {
      // the new engine answers a judgment by court and number (/api/v1/doc/COURT/ID) and, on some builds, by its own number alone (/v1/doc/ID, the path the
      // Landmark tab uses). A search hit carries the engine's own number, so when the first form says 404 the second is tried before "Not found" is shown.
      const one = async (path) => { const r = await callNew(path, 20000); if (r.status >= 400 && r.status < 500) return null; if (!r.ok) throw new Error('doc ' + r.status); const j = await r.json().catch(() => null); const d = j && (j.doc || j); return d && typeof d === 'object' && (d.body !== undefined || d.title !== undefined) ? d : null; };
      try {
        let d = await one(`/api/v1/doc/${s.folder}/${id}`);
        if (!d) d = await one(`/v1/doc/${id}`);
        return d ? normDoc(d, 'new') : null;
      } catch (e) { throw Object.assign(new Error('Could not read the judgment.'), { status: 502 }); }
    }
    const r = await call('old', `/api/v1/doc/${s.folder}/${id}`, 15000).catch(() => { throw Object.assign(new Error('The case-law database did not answer. Please try again shortly.'), { status: 502 }); });
    if (r.status === 404) return null; if (!r.ok) throw Object.assign(new Error('Could not read the judgment.'), { status: 502 });
    return normDoc((await r.json()).doc, 'old');
  }
  async function pdf(folder, id) {                         // original court PDF: old service only; the new engine has none -> null
    const s = split(folder); if (s.backend === 'new') return null;
    const r = await call('old', `/api/v1/doc/${s.folder}/${id}/pdf`, 90000).catch(() => null); return r && r.ok ? r : null;
  }
  async function courts() {
    const m = mode(); const want = m === 'old' ? ['old'] : ['new', 'old'];
    for (const w of want) {
      try { if (w === 'new' && !newUp()) continue; if (w === 'old' && !oldConfigured()) continue;
        const r = w === 'new' ? await callNew('/api/v1/courts', 6000) : await call('old', '/api/v1/courts', 6000); const j = await r.json(); if (r.ok) return { on: true, via: w, courts: (j.courts || []).map((c) => w === 'new' ? { ...c, folder: KN + c.folder } : c) }; } catch (e) { /* next */ }
    } return { on: false, via: null, courts: [] };
  }
  async function health() {
    const t = async (w, p) => { const t0 = Date.now(); try { const r = w === 'new' ? await call('new', p, 4000) : await call('old', '/api/v1/courts', 4000); return { up: r.ok, ms: Date.now() - t0 }; } catch (e) { return { up: false, error: String(e.message || e) }; } };
    return { mode: mode(), new: newConfigured() ? await t('new', '/health') : { up: false, error: 'not configured' }, old: oldConfigured() ? await t('old') : { up: false, error: 'not configured' }, breaker_open: now() < downUntil, last_error: lastErr };
  }
  function setMode(m) { if (!MODES.includes(m)) throw Object.assign(new Error('Choose old, new or compare.'), { status: 400 }); store.set(m); downUntil = 0; return m; }
  return { search, doc, pdf, courts, health, mode, setMode, split, MODES, KN };
}
module.exports = create; module.exports.create = create; module.exports.KN = KN; module.exports.MODES = MODES;
