'use strict';
// CLAUDE READING SCHEDULE (Super Admin only).
// Lets the Super Admin decide when and how much of the case-law engine's judgments Claude reads (landmarks first, then the
// Supreme Court, then the High Courts). The portal holds no queue itself: it forwards to the engine's admin API (see API.md)
// and writes every change to the audit log. White-label: nothing here is specific to one firm.
const PRIORITY = ['landmark', 'sc', 'calhc'];
const BUCKETS = ['landmark', 'sc', 'calhc', 'other'];
const STATES = ['pending', 'exported', 'done', 'error'];
const ENGINE_URL = () => String(process.env.KC_ENGINE_URL || process.env.ENGINE_URL || 'http://127.0.0.1:3200').replace(/\/+$/, '');

// Settings are checked here as well as in the engine, so a wrong value never leaves the portal.
function cleanSettings(b) {
  const o = {}, err = [];
  const n = (k, lo, hi, label) => { if (b[k] === undefined) return; const v = Number(b[k]); if (!Number.isInteger(v) || v < lo || v > hi) err.push(`${label} must be a whole number from ${lo} to ${hi}.`); else o[k] = v; };
  if (b.enabled !== undefined) o.enabled = b.enabled === true || b.enabled === 1 || b.enabled === '1' || b.enabled === 'true';
  n('slots_per_day', 1, 24, 'Slots per day'); n('max_docs_per_slot', 1, 500, 'Judgments per slot'); n('daily_cap', 1, 5000, 'Daily cap');
  if (b.priority !== undefined) {
    const p = Array.isArray(b.priority) ? b.priority.map(String) : [];
    if (p.length !== PRIORITY.length || !PRIORITY.every((x) => p.includes(x))) err.push('Priority must list landmark, sc and calhc once each.'); else o.priority = p;
  }
  if (o.max_docs_per_slot && o.slots_per_day && o.slots_per_day * o.max_docs_per_slot < 1) err.push('Nothing would be read.');
  return { o, err };
}

module.exports = (app, deps) => {
  const L = (deps && deps.L) || require('../lib');
  const fetchFn = (deps && deps.fetch) || fetch;
  const { audit } = L;
  const SA = L.need('superadmin');

  async function eng(method, path, body) {
    const h = { 'content-type': 'application/json' };
    if (process.env.ENGINE_TOKEN || process.env.KC_ENGINE_TOKEN) h['x-engine-token'] = process.env.ENGINE_TOKEN || process.env.KC_ENGINE_TOKEN;
    let r;
    try { r = await fetchFn(ENGINE_URL() + '/v1/admin/claude' + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) }); }
    catch (e) { const x = new Error('The search engine is not answering. Please try again in a minute.'); x.status = 502; throw x; }
    let j = null; try { j = await r.json(); } catch (e) {}
    if (!r.ok) { const x = new Error((j && j.error) || 'The search engine refused the request.'); x.status = r.status >= 500 ? 502 : r.status; throw x; }
    return j;
  }
  const send = (res, p) => p.then((j) => res.json(j)).catch((e) => res.status(e.status || 500).json({ error: e.message }));
  const qs = (req) => {
    const u = new URLSearchParams();
    const st = String(req.query.state || ''), bk = String(req.query.bucket || '');
    if (STATES.includes(st)) u.set('state', st); if (BUCKETS.includes(bk)) u.set('bucket', bk);
    u.set('limit', String(Math.min(200, Math.max(1, L.int(req.query.limit) || 50)))); u.set('offset', String(Math.max(0, L.int(req.query.offset) || 0)));
    return '?' + u.toString();
  };

  app.get('/api/platform/engine/claude', SA, (req, res) => send(res, eng('GET', '')));
  app.put('/api/platform/engine/claude/settings', SA, (req, res) => {
    const { o, err } = cleanSettings(req.body || {});
    if (err.length) return res.status(400).json({ error: err.join(' ') });
    if (!Object.keys(o).length) return res.status(400).json({ error: 'Nothing to change.' });
    send(res, eng('PUT', '/settings', o).then((j) => { audit(null, req.user.id, 'engine_claude_settings', 'engine', null, JSON.stringify(o), L.ip(req)); return j; }));
  });
  app.post('/api/platform/engine/claude/control', SA, (req, res) => {
    const a = String((req.body || {}).action || '');
    if (!['start', 'pause'].includes(a)) return res.status(400).json({ error: 'Action must be start or pause.' });
    send(res, eng('POST', '/control', { action: a }).then((j) => { audit(null, req.user.id, 'engine_claude_' + a, 'engine', null, '', L.ip(req)); return j; }));
  });
  app.get('/api/platform/engine/claude/queue', SA, (req, res) => send(res, eng('GET', '/queue' + qs(req))));
  app.post('/api/platform/engine/claude/read-now', SA, (req, res) => {
    const id = L.int((req.body || {}).doc_id);
    if (!id || id < 1) return res.status(400).json({ error: 'Give the judgment number to read.' });
    send(res, eng('POST', '/read-now', { doc_id: id }).then((j) => { audit(null, req.user.id, 'engine_claude_read_now', 'engine', id, '', L.ip(req)); return j; }));
  });
  app.get('/api/platform/engine/claude/results', SA, (req, res) => send(res, eng('GET', '/results' + qs(req))));
  app.get('/api/platform/engine/claude/results/:id', SA, (req, res) => {
    const id = L.int(req.params.id); if (!id || id < 1) return res.status(400).json({ error: 'Bad judgment number.' });
    send(res, eng('GET', '/results/' + id));
  });
};
Object.assign(module.exports, { cleanSettings, PRIORITY, BUCKETS, STATES });
