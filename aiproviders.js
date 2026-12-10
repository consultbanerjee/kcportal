'use strict';
// AI provider switch (Super Admin). Every AI job in Vakpati goes through aicore.call(); this module decides which company's model
// answers it and translates the request. The request/answer shape everywhere else stays the Anthropic Messages shape.
//
// Job tiers (owner, 10.12.2026):
//   none  - search and templates: no AI at all (they never call this module)
//   bulk  - background bulk work: the local model on the Mac mini (falls back to the paid model only if the Super Admin allows it)
//   fast  - short helper calls (e.g. rewriting a search query): the cheap model of the selected paid provider
//   final - research answers, drafting, arguments, client chat, e-mail drafts: the strong model of the selected paid provider
// If the selected paid provider fails (no key, refused, rate-limited, down), the next one in the fallback order is tried.

const PROVIDERS = {
  anthropic: { label: 'Claude (Anthropic)', paid: true, strong: 'claude-sonnet-5-5', fast: 'claude-haiku-5-5', key: 'platform_key', env: 'ANTHROPIC_API_KEY' },
  gemini: { label: 'Gemini (Google)', paid: true, strong: 'gemini-pro-latest', fast: 'gemini-flash-latest', key: 'platform_gemini_key', env: 'GEMINI_API_KEY' },
  openai: { label: 'ChatGPT (OpenAI)', paid: true, strong: 'gpt-5', fast: 'gpt-5-mini', key: 'platform_openai_key', env: 'OPENAI_API_KEY' },
  local: { label: 'Local model (Mac mini)', paid: false, strong: 'qwen2.5:14b', fast: 'qwen2.5:7b', key: 'platform_local_token', env: 'LOCAL_AI_TOKEN' },
};
const FEATURES = [
  ['drafting', 'Drafting (petitions, letters, notices)', 'final'], ['arguments', 'Case arguments and drawbacks', 'final'], ['research', 'Research answers', 'final'],
  ['legalai', 'Vakpati legal AI answers', 'final'], ['chat', 'Client and website chat', 'final'], ['email', 'E-mail reply drafts', 'final'],
  ['legalai_query', 'Search-query helper', 'fast'], ['bank_pdf', 'Bank statement reading', 'bulk'], ['bank_sort', 'Bank entry sorting', 'bulk'],
  ['reader', 'Judgment reading (headnotes, tags) - background', 'bulk'], ['screen', 'Judgment screening - background', 'bulk'],
  ['headnote', 'Judgment headnotes and details for the Law Report (Claude first)', 'final'],
];
const TIERS = ['final', 'fast', 'bulk'];

let S = null; // aicore accessors, set by init()
const init = (aicore) => { S = aicore; };
const g = (k, d) => S.getS(0, k, d);
function enabled(p) { return g('ai_on_' + p, p === 'anthropic' ? '1' : '0') === '1'; }
function keyOf(p) { const d = PROVIDERS[p]; return S.secret(0, d.key) || process.env[d.env] || (p === 'anthropic' ? (process.env.ANTHROPIC_API_KEY || '') : ''); }
function localUrl() { return (g('ai_local_url', '') || process.env.LOCAL_AI_URL || '').replace(/\/+$/, ''); }
function ready(p) { return enabled(p) && (p === 'local' ? !!localUrl() : !!keyOf(p)); }
function modelOf(p, size) { return g(`ai_m_${p}_${size}`, '') || PROVIDERS[p][size]; }
function tierOf(feature) { const f = FEATURES.find((x) => x[0] === feature); const t = g('ai_tier_' + feature, ''); return TIERS.includes(t) ? t : f ? f[2] : 'final'; }
function finalProvider() { const p = g('ai_prov_final', 'anthropic'); return PROVIDERS[p] && PROVIDERS[p].paid ? p : 'anthropic'; }
function order() { const o = g('ai_prov_order', 'anthropic,gemini,openai').split(',').map((s) => s.trim()).filter((p) => PROVIDERS[p] && PROVIDERS[p].paid); for (const p of ['anthropic', 'gemini', 'openai']) if (!o.includes(p)) o.push(p); return o; }
// ---- automatic change-over (owner, 10.12.2026): when switched on, a provider that keeps failing, or that has used up its
// monthly budget, is set aside and the next one takes over; it is tried again after the rest period and comes back by itself.
const health = {}; // provider -> { fails: [times], downUntil }
const autoOn = () => g('ai_auto', '1') === '1';
const restMin = () => Math.max(5, parseInt(g('ai_auto_rest_min', '30'), 10) || 30);
function noteFail(p) { if (!autoOn()) return; const h = health[p] || (health[p] = { fails: [], downUntil: 0 }); const now = Date.now(); h.fails = h.fails.filter((t) => now - t < 600000); h.fails.push(now);
  if (h.fails.length >= (parseInt(g('ai_auto_fails', '3'), 10) || 3) && h.downUntil < now) { h.downUntil = now + restMin() * 60000; h.fails = []; logSwitch(p, 'set aside for ' + restMin() + ' min after repeated failures'); } }
function noteOk(p) { const h = health[p]; if (h && h.downUntil) { if (Date.now() >= h.downUntil) logSwitch(p, 'working again'); h.downUntil = 0; } if (h) h.fails = []; }
let spent = null; // month spend per provider from the meter, refreshed every 5 minutes
function overBudget(p) { const cap = parseFloat(g('ai_budget_' + p, '')) || 0; if (!cap || !autoOn()) return false;
  if (!spent || Date.now() - spent.at > 300000) { try { const m = new Date(Date.now() + 19800000).toISOString().slice(0, 7); spent = { at: Date.now(), v: Object.fromEntries(S.db().prepare("SELECT COALESCE(provider,'anthropic') p, COALESCE(SUM(cost_usd),0) usd FROM ai_usage WHERE substr(created_at,1,7)=? GROUP BY 1").all(m).map((r) => [r.p, r.usd])) }; } catch (e) { spent = { at: Date.now(), v: {} }; } }
  return (spent.v[p] || 0) >= cap; }
const down = (p) => { const h = health[p]; return !!(h && h.downUntil > Date.now()); };
const switches = [];
function logSwitch(p, why) { const e = { at: new Date().toISOString(), provider: p, why }; switches.unshift(e); switches.length = Math.min(switches.length, 50); console.warn('AI change-over:', p, why); try { S.db().prepare("INSERT INTO audit_log(tenant_id,user_id,action,entity,entity_id,detail,ip) VALUES (0,NULL,'ai_changeover','provider',0,?,'system')").run(p + ': ' + why); } catch (e2) { /* ignore */ } }
function status() { return Object.keys(PROVIDERS).map((p) => ({ id: p, down_until: down(p) ? new Date(health[p].downUntil).toISOString() : null, over_budget: overBudget(p), budget: parseFloat(g('ai_budget_' + p, '')) || 0, spent: spent && spent.v[p] || 0 })); }
// Which providers to try, in order, for one job. tid kept for a later per-firm override.
function route(tid, feature) {
  const tier = tierOf(feature); let paid = [finalProvider(), ...order().filter((p) => p !== finalProvider())].filter(ready);
  if (autoOn()) { const good = paid.filter((p) => !down(p) && !overBudget(p)); paid = good.length ? [...good, ...paid.filter((p) => !good.includes(p) && !overBudget(p))] : paid; }
  if (tier === 'bulk') { const local = ready('local') && !(autoOn() && down('local')) ? ['local'] : []; return { tier, chain: (g('ai_bulk_paid_fallback', '1') === '1' ? [...local, ...paid] : local).map((p) => ({ p, size: p === 'local' ? 'strong' : 'fast' })) }; }
  if (feature === 'headnote' && paid.includes('anthropic')) paid = ['anthropic', ...paid.filter((p) => p !== 'anthropic')]; // owner 11.12.2026: Claude writes headnotes
  return { tier, chain: paid.map((p) => ({ p, size: tier === 'fast' ? 'fast' : 'strong' })) };
}
function rates(p) { const d = { anthropic: [3, 15], gemini: [1.25, 10], openai: [1.25, 10], local: [0, 0] }[p]; return { rin: parseFloat(g(`ai_rate_in_${p}`, '')) || (p === 'anthropic' ? parseFloat(g('sa_rate_in', '')) || d[0] : d[0]), rout: parseFloat(g(`ai_rate_out_${p}`, '')) || (p === 'anthropic' ? parseFloat(g('sa_rate_out', '')) || d[1] : d[1]) }; }
const costUsd = (p, u) => { const r = rates(p); return ((u.input_tokens || 0) / 1e6) * r.rin + ((u.output_tokens || 0) / 1e6) * r.rout; };

// ---------------------------------------------------------------- request translation
const err = (msg, status, extra) => Object.assign(new Error(msg), { status }, extra || {});
const asBlocks = (c) => (typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []);
const sysText = (s) => (typeof s === 'string' ? s : Array.isArray(s) ? s.map((b) => b.text || '').join('\n') : '');
const toolText = (c) => (typeof c === 'string' ? c : asBlocks(c).map((b) => b.text || '').join('\n'));
function toOpenAI(body, model, local) {
  const msgs = []; const sys = sysText(body.system); if (sys) msgs.push({ role: 'system', content: sys });
  for (const m of body.messages || []) {
    const blocks = asBlocks(m.content);
    if (m.role === 'assistant') {
      const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n'); const calls = blocks.filter((b) => b.type === 'tool_use');
      msgs.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls.map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input || {}) } })) } : {}) }); continue;
    }
    const parts = [];
    for (const b of blocks) {
      if (b.type === 'tool_result') { msgs.push({ role: 'tool', tool_call_id: b.tool_use_id, content: toolText(b.content) }); continue; }
      if (b.type === 'text') parts.push({ type: 'text', text: b.text });
      else if (b.type === 'image' && b.source) { if (local) throw err('The local model cannot read images.', 422, { unsupported: true }); parts.push({ type: 'image_url', image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` } }); }
      else if (b.type === 'document' && b.source) { if (local) throw err('The local model cannot read PDF files.', 422, { unsupported: true }); parts.push({ type: 'file', file: { filename: 'document.pdf', file_data: `data:${b.source.media_type};base64,${b.source.data}` } }); }
    }
    if (parts.length) msgs.push({ role: 'user', content: parts.every((x) => x.type === 'text') ? parts.map((x) => x.text).join('\n') : parts });
  }
  const out = { model, messages: msgs };
  if (local) out.max_tokens = body.max_tokens; else out.max_completion_tokens = body.max_tokens;
  if (body.tools) { out.tools = body.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description || '', parameters: t.input_schema || { type: 'object', properties: {} } } }));
    if (body.tool_choice && body.tool_choice.type === 'tool') out.tool_choice = { type: 'function', function: { name: body.tool_choice.name } }; else if (body.tool_choice && body.tool_choice.type === 'any') out.tool_choice = 'required'; }
  return out;
}
function fromOpenAI(j) {
  const ch = (j.choices || [])[0] || {}; const m = ch.message || {}; const content = [];
  if (m.content) content.push({ type: 'text', text: m.content });
  for (const c of m.tool_calls || []) { let input = {}; try { input = JSON.parse(c.function.arguments || '{}'); } catch (e) { /* keep empty */ } content.push({ type: 'tool_use', id: c.id, name: c.function.name, input }); }
  return { content, usage: { input_tokens: (j.usage && j.usage.prompt_tokens) || 0, output_tokens: (j.usage && j.usage.completion_tokens) || 0 }, stop_reason: (m.tool_calls || []).length ? 'tool_use' : ch.finish_reason === 'length' ? 'max_tokens' : 'end_turn' };
}
// Gemini accepts a subset of JSON schema: drop keys it rejects
function gSchema(s) { if (!s || typeof s !== 'object') return s; if (Array.isArray(s)) return s.map(gSchema); const o = {}; for (const [k, v] of Object.entries(s)) { if (['additionalProperties', '$schema', 'default', 'examples'].includes(k)) continue; o[k] = gSchema(v); } return o; }
function toGemini(body) {
  const contents = []; const names = new Map();
  for (const m of body.messages || []) {
    const parts = [];
    for (const b of asBlocks(m.content)) {
      if (b.type === 'text') parts.push({ text: b.text });
      else if ((b.type === 'image' || b.type === 'document') && b.source) parts.push({ inlineData: { mimeType: b.source.media_type, data: b.source.data } });
      else if (b.type === 'tool_use') { names.set(b.id, b.name); parts.push({ functionCall: { name: b.name, args: b.input || {} } }); }
      else if (b.type === 'tool_result') parts.push({ functionResponse: { name: names.get(b.tool_use_id) || 'tool', response: { content: toolText(b.content) } } });
    }
    if (parts.length) contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts });
  }
  const out = { contents, generationConfig: { maxOutputTokens: body.max_tokens } }; const sys = sysText(body.system); if (sys) out.systemInstruction = { parts: [{ text: sys }] };
  if (body.tools) { out.tools = [{ functionDeclarations: body.tools.map((t) => ({ name: t.name, description: t.description || '', parameters: gSchema(t.input_schema || { type: 'object', properties: {} }) })) }];
    if (body.tool_choice && body.tool_choice.type === 'tool') out.toolConfig = { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [body.tool_choice.name] } }; else if (body.tool_choice && body.tool_choice.type === 'any') out.toolConfig = { functionCallingConfig: { mode: 'ANY' } }; }
  return out;
}
function fromGemini(j) {
  const c = ((j.candidates || [])[0] || {}); const content = []; let n = 0;
  for (const p of (c.content && c.content.parts) || []) { if (p.text) content.push({ type: 'text', text: p.text }); if (p.functionCall) content.push({ type: 'tool_use', id: 'g' + Date.now().toString(36) + (n++), name: p.functionCall.name, input: p.functionCall.args || {} }); }
  const u = j.usageMetadata || {};
  return { content, usage: { input_tokens: u.promptTokenCount || 0, output_tokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) }, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : c.finishReason === 'MAX_TOKENS' ? 'max_tokens' : 'end_turn' };
}

// ---------------------------------------------------------------- HTTP per provider (Anthropic stays in aicore.js)
async function post(url, headers, payload, timeoutMs, method) {
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs); if (timer.unref) timer.unref(); // also bounds the streamed body
  try { return await fetch(url, method === 'GET' ? { method: 'GET', signal: ctl.signal, headers } : { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(payload) }); }
  catch (e) { throw err('Could not reach the AI service.', 502, { retry: true }); }
}
async function sse(r, onLine) { const dec = new TextDecoder(); let buf = ''; for await (const chunk of r.body) { buf += dec.decode(chunk, { stream: true }); let i; while ((i = buf.indexOf('\n')) >= 0) { const ln = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (ln.startsWith('data:')) { const d = ln.slice(5).trim(); if (d && d !== '[DONE]') { let ev; try { ev = JSON.parse(d); } catch (e) { continue; } onLine(ev); } } } } }
function httpFail(r, j) { const st = r.status; const retry = st === 401 || st === 403 || st === 404 || st === 408 || st === 429 || st >= 500; return err(st === 429 ? 'The AI service is busy or the usage limit is reached.' : 'The AI service could not complete this request.', 502, { retry, httpStatus: st, detail: j && (j.error && (j.error.message || j.error)) }); }

async function callOpenAICompat(p, body, model, { timeoutMs, onText }) {
  const local = p === 'local'; const base = local ? localUrl() + '/v1' : (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1');
  const key = keyOf(p); const headers = key ? { authorization: 'Bearer ' + key } : {};
  const payload = toOpenAI(body, model, local);
  if (onText && !body.tools) {
    const r = await post(base + '/chat/completions', headers, { ...payload, stream: true, stream_options: { include_usage: true } }, timeoutMs);
    if (!r.ok) throw httpFail(r, await r.json().catch(() => ({})));
    const out = { content: [{ type: 'text', text: '' }], usage: { input_tokens: 0, output_tokens: 0 }, stop_reason: 'end_turn' }; let started = false;
    try { await sse(r, (ev) => { const d = ev.choices && ev.choices[0] && ev.choices[0].delta; if (d && d.content) { started = true; out.content[0].text += d.content; try { onText(d.content); } catch (e) { /* ignore */ } } if (ev.usage) { out.usage.input_tokens = ev.usage.prompt_tokens || 0; out.usage.output_tokens = ev.usage.completion_tokens || 0; } }); }
    catch (e) { throw err('The AI answer was interrupted.', 502, { retry: !started, started }); }
    return out;
  }
  const r = await post(base + '/chat/completions', headers, payload, timeoutMs); const j = await r.json().catch(() => ({}));
  if (!r.ok) throw httpFail(r, j); const out = fromOpenAI(j); if (onText) try { onText((out.content.find((b) => b.type === 'text') || {}).text || ''); } catch (e) { /* ignore */ }
  return out;
}
// models this Gemini key may call (Google closes older models to new keys, e.g. Gemini 2.5 from late 2026)
async function listGemini() {
  const r = await post((process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com') + '/v1beta/models?pageSize=200', { 'x-goog-api-key': keyOf('gemini') }, null, 20000, 'GET');
  const j = await r.json().catch(() => ({})); if (!r.ok) throw httpFail(r, j);
  return (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => String(m.name || '').replace(/^models\//, '')).filter((n) => /^gemini-/.test(n) && !/tts|image|audio|live|embedding|robotics|computer/.test(n));
}
// models a provider's key may call, for the model drop-downs in Super Admin (cached 10 minutes)
const modelCache = {};
async function listModels(p) {
  const c = modelCache[p]; if (c && Date.now() - c.at < 600000) return c.list;
  let list = [];
  const getJ = async (url, headers) => { const r = await post(url, headers, null, 20000, 'GET'); const j = await r.json().catch(() => ({})); if (!r.ok) throw httpFail(r, j); return j; };
  if (p === 'gemini') list = await listGemini();
  else if (p === 'anthropic') list = ((await getJ((process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1/models?limit=100', { 'x-api-key': keyOf('anthropic'), 'anthropic-version': '2023-06-01' })).data || []).map((m) => m.id);
  else if (p === 'openai') list = ((await getJ((process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/models', { authorization: 'Bearer ' + keyOf('openai') })).data || []).map((m) => m.id).filter((n) => /^(gpt|o\d|chatgpt)/.test(n) && !/audio|realtime|transcribe|tts|image|search|embedding|instruct/.test(n));
  else if (p === 'local') { const k = keyOf('local'); list = ((await getJ(localUrl() + '/v1/models', k ? { authorization: 'Bearer ' + k } : {})).data || []).map((m) => m.id); }
  list = [...new Set(list.filter(Boolean))].sort(); modelCache[p] = { at: Date.now(), list }; return list;
}
async function callGemini(body, model, { timeoutMs, onText }) {
  const key = keyOf('gemini'); const base = (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com') + '/v1beta/models/' + encodeURIComponent(model);
  const payload = toGemini(body); const headers = { 'x-goog-api-key': key };
  if (onText && !body.tools) {
    const r = await post(base + ':streamGenerateContent?alt=sse', headers, payload, timeoutMs);
    if (!r.ok) throw httpFail(r, await r.json().catch(() => ({})));
    const out = { content: [{ type: 'text', text: '' }], usage: { input_tokens: 0, output_tokens: 0 }, stop_reason: 'end_turn' }; let started = false;
    try { await sse(r, (ev) => { const one = fromGemini(ev); const t = one.content.filter((b) => b.type === 'text').map((b) => b.text).join(''); if (t) { started = true; out.content[0].text += t; try { onText(t); } catch (e) { /* ignore */ } } if (ev.usageMetadata) out.usage = one.usage; }); }
    catch (e) { throw err('The AI answer was interrupted.', 502, { retry: !started, started }); }
    return out;
  }
  const r = await post(base + ':generateContent', headers, payload, timeoutMs); const j = await r.json().catch(() => ({}));
  if (!r.ok) throw httpFail(r, j); const out = fromGemini(j); if (onText) try { onText((out.content.find((b) => b.type === 'text') || {}).text || ''); } catch (e) { /* ignore */ }
  return out;
}

// Pick the model for this provider. A Claude model name asked for by a caller is honoured only on Anthropic;
// elsewhere a 'haiku' request becomes the fast model and anything else the strong one.
function pickModel(p, size, asked) {
  if (asked && p === 'anthropic') return asked;
  if (asked && /haiku|flash|mini/i.test(asked)) return modelOf(p, 'fast');
  return modelOf(p, size);
}

module.exports = { noteFail, noteOk, status, switches, autoOn, PROVIDERS, FEATURES, TIERS, init, enabled, keyOf, localUrl, ready, modelOf, tierOf, finalProvider, order, route, rates, costUsd, pickModel,
  callOpenAICompat, callGemini, listGemini, listModels, toOpenAI, fromOpenAI, toGemini, fromGemini };
