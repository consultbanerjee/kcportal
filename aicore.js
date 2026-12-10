'use strict';
// Shared AI plumbing: per-firm settings, encrypted secrets, Anthropic API calls, usage metering.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { db, DATA_DIR } = require('./db');

// ---- settings (key/value per firm) ----
const getS = (tid, key, def = '') => { const r = db.prepare('SELECT value FROM firm_settings WHERE tenant_id=? AND key=?').get(tid, key); return r && r.value != null ? r.value : def; };
const setS = (tid, key, value) => db.prepare('INSERT INTO firm_settings(tenant_id,key,value) VALUES (?,?,?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value').run(tid, key, value == null ? '' : String(value));
// ---- Super Admin service switches ----
// Every service that carries a running cost (or an outside connection) has a platform master switch and a per-firm switch,
// both controlled only by the Super Admin. New firms start with everything OFF; the first firm (the owner's own) keeps what it had.
const firstFirm = () => { const r = db.prepare("SELECT id FROM tenants WHERE kind='firm' ORDER BY id LIMIT 1").get(); return r ? r.id : 0; };
const dflt = (tid) => (tid === firstFirm() ? '1' : '0');
const SVC_MASTER = { claude: 'sa_claude_all', courtdata: 'sa_ecourts_all' };
const svcMaster = (id) => getS(0, SVC_MASTER[id] || 'svc_m_' + id, '1') === '1';
function svcFirm(tid, id) {
  if (id === 'claude') return getS(tid, 'sa_claude', dflt(tid)) === '1';
  if (id === 'courtdata') return getS(tid, 'sa_ecourts', dflt(tid)) === '1';
  if (id === 'drafting' || id === 'email' || id === 'chat') return getS(tid, 'ai_' + id, '0') === '1';
  return getS(tid, 'svc_' + id, dflt(tid)) === '1';
}
function setSvcFirm(tid, id, v) {
  const k = id === 'claude' ? 'sa_claude' : id === 'courtdata' ? 'sa_ecourts' : (id === 'drafting' || id === 'email' || id === 'chat') ? 'ai_' + id : 'svc_' + id;
  setS(tid, k, v ? '1' : '0');
}
const setSvcMaster = (id, v) => setS(0, SVC_MASTER[id] || 'svc_m_' + id, v ? '1' : '0');
const allowed = (tid) => svcMaster('claude') && svcFirm(tid, 'claude');
const CLAUDE_SVC = ['drafting', 'email', 'chat', 'args'];
const svc = (tid, id) => svcMaster(id) && svcFirm(tid, id) && (!CLAUDE_SVC.includes(id) || allowed(tid));
const on = (tid, feature) => svc(tid, feature);

// ---- secrets: AES-256-GCM, key from SECRET_KEY env or an auto-generated file in the data dir ----
function masterKey() {
  if (process.env.SECRET_KEY) return crypto.createHash('sha256').update(process.env.SECRET_KEY).digest();
  const f = path.join(DATA_DIR, '.secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return crypto.createHash('sha256').update(fs.readFileSync(f, 'utf8')).digest();
}
function enc(text) {
  if (!text) return '';
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', masterKey(), iv);
  const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function dec(blob) {
  if (!blob || !blob.startsWith('v1:')) return '';
  try {
    const b = Buffer.from(blob.slice(3), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', masterKey(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch (e) { return ''; }
}
const secret = (tid, key) => dec(getS(tid, key));
const setSecret = (tid, key, v) => setS(tid, key, v ? enc(v) : '');

// ---- Anthropic Messages API ----
let transport = null; // tests replace this
const setTransport = (fn) => { transport = fn; };
const apiKey = (tid) => secret(tid, 'ai_key') || secret(0, 'platform_key') || process.env.ANTHROPIC_API_KEY || '';
const model = (tid) => getS(tid, 'ai_model') || process.env.AI_MODEL || 'claude-sonnet-5-5';
const configured = (tid) => !!transport || !!apiKey(tid) || ['gemini', 'openai', 'local'].some((p) => require('./aiproviders').ready(p));

const P = require('./aiproviders');
// One AI job. The Super Admin's provider switch (aiproviders.js) decides which company's model answers; if it fails the next ready one is tried.
async function call(tid, feature, opts) {
  const { system, messages, tools, tool_choice, max_tokens = 4000, model: asked, timeoutMs = 170000, onText } = opts;
  if (!allowed(tid)) throw Object.assign(new Error('AI is switched off for this firm by the platform administrator.'), { status: 403 });
  const body = { system, messages, max_tokens }; if (tools) { body.tools = tools; if (tool_choice) body.tool_choice = tool_choice; }
  if (transport) { // tests
    const res = await transport({ ...body, model: asked || model(tid) }, { tid, feature }); if (onText) try { onText(textOf(res)); } catch (e) { /* ignore */ }
    meter(tid, feature, 'anthropic', asked || model(tid), res.usage || {}); return res;
  }
  const rt = P.route(tid, feature);
  if (!rt.chain.length) throw Object.assign(new Error(rt.tier === 'bulk' ? 'The local AI model is not reachable and paid fallback is off.' : 'The AI service is not active yet. Please contact the portal provider.'), { status: 503 });
  let last = null;
  for (const { p, size } of rt.chain) {
    const m = p === 'anthropic' ? (asked || (size === 'fast' ? P.modelOf(p, 'fast') : getS(tid, 'ai_model') || P.modelOf(p, 'strong'))) : P.pickModel(p, size, asked);
    try {
      const res = p === 'anthropic' ? await callAnthropic({ ...body, model: m }, secret(tid, 'ai_key') || P.keyOf(p), { timeoutMs, onText })
        : p === 'gemini' ? await P.callGemini(body, m, { timeoutMs, onText }) : await P.callOpenAICompat(p, body, m, { timeoutMs, onText });
      meter(tid, feature, p, m, res.usage || {}); P.noteOk(p); if (last) console.warn('AI fallback used:', feature, '->', p); return res;
    } catch (e) {
      last = e; if (e.retry || e.status >= 500) P.noteFail(p); console.error('AI provider failed', p, feature, e.httpStatus || e.status, (e.detail && String(e.detail).slice(0, 200)) || e.message);
      if (e.started) throw e; // part of the answer was already shown
    }
  }
  throw Object.assign(new Error(last && last.status === 422 ? last.message : 'The AI service could not complete this request. Please try again shortly.'), { status: 502 });
}
function meter(tid, feature, provider, mdl, u) {
  try { db.prepare('INSERT INTO ai_usage(tenant_id,feature,in_tok,out_tok,provider,model,cost_usd) VALUES (?,?,?,?,?,?,?)').run(tid, feature, u.input_tokens || 0, u.output_tokens || 0, provider, mdl || '', P.costUsd(provider, u)); }
  catch (e) { try { db.prepare('INSERT INTO ai_usage(tenant_id,feature,in_tok,out_tok) VALUES (?,?,?,?)').run(tid, feature, u.input_tokens || 0, u.output_tokens || 0); } catch (e2) { /* ignore */ } }
}
async function callAnthropic(body, key, { timeoutMs, onText }) {
  if (!key) throw Object.assign(new Error('No Anthropic key.'), { status: 503, retry: true });
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
  let r;
  try {
    r = await fetch((process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1/messages', {
      method: 'POST', signal: ctl.signal,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify(onText ? { ...body, stream: true } : body),
    });
  } catch (e) { clearTimeout(timer); throw Object.assign(new Error('Could not reach the AI service. Please try again.'), { status: 502, retry: true }); }
  if (onText && r.ok && r.body) {
    const out = { content: [{ type: 'text', text: '' }], usage: { input_tokens: 0, output_tokens: 0 }, stop_reason: null }; let started = false;
    try {
      const dec = new TextDecoder(); let buf = '';
      for await (const chunk of r.body) {
        buf += dec.decode(chunk, { stream: true }); let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const ln = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!ln.startsWith('data:')) continue; let ev; try { ev = JSON.parse(ln.slice(5)); } catch (e) { continue; }
          if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') { started = true; out.content[0].text += ev.delta.text; try { onText(ev.delta.text); } catch (e) { /* ignore */ } }
          else if (ev.type === 'message_start' && ev.message && ev.message.usage) out.usage.input_tokens = ev.message.usage.input_tokens || 0;
          else if (ev.type === 'message_delta') { if (ev.delta && ev.delta.stop_reason) out.stop_reason = ev.delta.stop_reason; if (ev.usage) out.usage.output_tokens = ev.usage.output_tokens || 0; }
          else if (ev.type === 'error') throw Object.assign(new Error('The AI service could not complete this. Please try again.'), { status: 502, retry: !started, started });
        }
      }
    } catch (e) { clearTimeout(timer); throw e.status ? e : Object.assign(new Error('The AI answer was interrupted. Please try again.'), { status: 502, retry: !started, started }); }
    clearTimeout(timer);
    return out;
  }
  clearTimeout(timer);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const st = r.status; const msg = st === 401 ? 'The AI service is not available right now. Please contact the portal provider.' : st === 429 ? 'The AI service is busy or the usage limit is reached. Please try again shortly.' : 'The AI service could not complete this request.';
    throw Object.assign(new Error(msg), { status: 502, retry: st === 401 || st === 403 || st === 429 || st === 529 || st >= 500, httpStatus: st, detail: j && j.error && j.error.message });
  }
  return j;
}
const textOf = (res) => (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();

function firmInfo(tid) {
  const t = db.prepare('SELECT name FROM tenants WHERE id=?').get(tid) || {};
  let s = {}; try { s = JSON.parse((db.prepare('SELECT settings FROM tenant_templates WHERE tenant_id=?').get(tid) || {}).settings || '{}'); } catch (e) {}
  return { name: t.name || 'the firm', phone: s.phone || '', email: s.email || '', address: s.address || '', website: s.website || '', signatory: [s.signatory_name, s.signatory_title].filter(Boolean).join(', ') };
}

module.exports = { P, allowed, svc, svcFirm, svcMaster, setSvcFirm, setSvcMaster, firstFirm, getS, setS, on, enc, dec, secret, setSecret, setTransport, call, textOf, configured, apiKey, model, firmInfo };

P.init(Object.assign({ db: () => db }, module.exports));
