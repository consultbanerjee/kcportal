'use strict';
// AI provider switch: routing, translation, fallback and metering, against fake provider servers. No real AI, temp database.
// Run: node test/aiprovider.test.js
const os = require('os'), fs = require('fs'), path = require('path'), http = require('http');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aip-')); process.env.SECRET_KEY = 'test-secret';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } };
const seen = []; let anthropicStatus = 200;
const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { const j = b ? JSON.parse(b) : {}; seen.push({ url: req.url, j, h: req.headers });
  res.setHeader('content-type', 'application/json');
  if (req.url.startsWith('/anthropic/v1/models')) return res.end(JSON.stringify({ data: [{ id: 'claude-sonnet-5-5' }, { id: 'claude-haiku-5-5' }] }));
  if (req.url.startsWith('/anthropic')) { res.statusCode = anthropicStatus; return res.end(JSON.stringify(anthropicStatus === 200 ? { content: [{ type: 'text', text: 'from claude' }], usage: { input_tokens: 10, output_tokens: 5 } } : { error: { message: 'overloaded' } })); }
  if (req.url.includes(':generateContent')) return res.end(JSON.stringify(j.tools ? { candidates: [{ content: { parts: [{ functionCall: { name: j.tools[0].functionDeclarations[0].name, args: { n: 3 } } }] } }], usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 2 } } : { candidates: [{ content: { parts: [{ text: 'from gemini' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 2 } }));
  if (req.url.includes(':streamGenerateContent')) { res.setHeader('content-type', 'text/event-stream'); res.write('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: 'gem' }] } }] }) + '\n\n'); res.write('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ini' }] } }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 } }) + '\n\n'); return res.end(); }
  if (req.url.endsWith('/chat/completions')) { const who = req.url.startsWith('/local') ? 'local' : 'openai';
    if (j.stream) { res.setHeader('content-type', 'text/event-stream'); res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: who } }] }) + '\n\n'); res.write('data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 4, completion_tokens: 1 } }) + '\n\ndata: [DONE]\n\n'); return res.end(); }
    return res.end(JSON.stringify({ choices: [{ message: j.tools ? { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: j.tools[0].function.name, arguments: '{"n":4}' } }] } : { content: 'from ' + who }, finish_reason: 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 3 } })); }
  if (req.url.startsWith('/gemini/v1beta/models?')) return res.end(JSON.stringify({ models: [{ name: 'models/gemini-pro-latest', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-3.1-flash-tts-preview', supportedGenerationMethods: ['generateContent'] }, { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }] }));
  if (req.url === '/openai/v1/models') return res.end(JSON.stringify({ data: [{ id: 'gpt-5' }, { id: 'gpt-5-mini' }, { id: 'gpt-realtime' }, { id: 'dall-e-3' }] }));
  res.statusCode = 404; res.end('{}'); }); });
srv.listen(0, async () => {
  const port = srv.address().port, B = 'http://127.0.0.1:' + port;
  process.env.ANTHROPIC_BASE_URL = B + '/anthropic'; process.env.OPENAI_BASE_URL = B + '/openai/v1'; process.env.GEMINI_BASE_URL = B + '/gemini';
  const { db } = require('../db'); const AI = require('../aicore'); const P = AI.P;
  db.prepare("INSERT INTO tenants(name,slug,kind) VALUES('Firm','firm-t','firm')").run(); const tid = db.prepare("SELECT id FROM tenants WHERE kind='firm' ORDER BY id LIMIT 1").get().id;
  AI.setSecret(0, 'platform_key', 'k-ant'); AI.setSecret(0, 'platform_gemini_key', 'k-gem'); AI.setSecret(0, 'platform_openai_key', 'k-oai');
  AI.setS(0, 'ai_on_gemini', '1'); AI.setS(0, 'ai_on_openai', '1');
  const msg = { system: 'S', messages: [{ role: 'user', content: 'hi' }], max_tokens: 50 };
  // 1. default: Anthropic answers final jobs
  let r = await AI.call(tid, 'drafting', msg); ok(AI.textOf(r) === 'from claude', 'anthropic default');
  // 2. switch to Gemini
  AI.setS(0, 'ai_prov_final', 'gemini'); r = await AI.call(tid, 'research', msg); ok(AI.textOf(r) === 'from gemini', 'gemini final');
  ok(seen[seen.length - 1].url.includes('gemini-pro-latest'), 'gemini strong model'); ok(seen[seen.length - 1].h['x-goog-api-key'] === 'k-gem', 'gemini key header');
  // 3. fast tier on gemini uses flash, even when the caller asked for a Claude haiku model
  r = await AI.call(tid, 'legalai_query', { ...msg, model: 'claude-haiku-5-5' }); ok(seen[seen.length - 1].url.includes('gemini-flash-latest'), 'fast model mapping');
  // 4. ChatGPT with tool use and tool_result round trip
  AI.setS(0, 'ai_prov_final', 'openai');
  r = await AI.call(tid, 'chat', { ...msg, tools: [{ name: 'lookup', description: 'd', input_schema: { type: 'object', properties: { n: { type: 'number' } } } }], tool_choice: { type: 'tool', name: 'lookup' } });
  const tu = r.content.find((b) => b.type === 'tool_use'); ok(tu && tu.name === 'lookup' && tu.input.n === 4, 'openai tool_use'); ok(seen[seen.length - 1].j.tool_choice.function.name === 'lookup', 'openai tool_choice');
  await AI.call(tid, 'chat', { ...msg, messages: [{ role: 'user', content: 'q' }, { role: 'assistant', content: [tu] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: tu.id, content: 'res' }] }] });
  const om = seen[seen.length - 1].j.messages; ok(om.some((m) => m.role === 'tool' && m.tool_call_id === 'c1') && om.some((m) => m.tool_calls), 'openai tool_result translation');
  // 5. Gemini tool use
  AI.setS(0, 'ai_prov_final', 'gemini'); r = await AI.call(tid, 'chat', { ...msg, tools: [{ name: 'lookup', input_schema: { type: 'object', additionalProperties: false, properties: {} } }], tool_choice: { type: 'tool', name: 'lookup' } });
  ok(r.content[0].type === 'tool_use' && r.content[0].input.n === 3, 'gemini tool_use'); ok(!('additionalProperties' in seen[seen.length - 1].j.tools[0].functionDeclarations[0].parameters), 'gemini schema cleaned');
  // 6. PDF document goes to Gemini as inline data
  await AI.call(tid, 'research', { ...msg, messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERg==' } }, { type: 'text', text: 'read' }] }] });
  ok(seen[seen.length - 1].j.contents[0].parts[0].inlineData.mimeType === 'application/pdf', 'gemini pdf');
  // 7. streaming on gemini and openai
  let got = ''; r = await AI.call(tid, 'legalai', { ...msg, onText: (t) => (got += t) }); ok(got === 'gemini' && AI.textOf(r) === 'gemini', 'gemini stream');
  AI.setS(0, 'ai_prov_final', 'openai'); got = ''; await AI.call(tid, 'legalai', { ...msg, onText: (t) => (got += t) }); ok(got === 'openai', 'openai stream');
  // 8. fallback: Anthropic overloaded -> next in order
  AI.setS(0, 'ai_prov_final', 'anthropic'); AI.setS(0, 'ai_prov_order', 'anthropic,openai,gemini'); anthropicStatus = 529;
  r = await AI.call(tid, 'drafting', msg); ok(AI.textOf(r) === 'from openai', 'fallback to openai'); anthropicStatus = 200;
  // 9. bulk work: local model when set; text-only; PDF falls back to paid fast model
  AI.setS(0, 'ai_on_local', '1'); AI.setS(0, 'ai_local_url', B + '/local');
  r = await AI.call(tid, 'bank_sort', msg); ok(AI.textOf(r) === 'from local', 'bulk on local');
  r = await AI.call(tid, 'bank_pdf', { ...msg, messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERg==' } }] }] });
  ok(AI.textOf(r) === 'from claude' && seen[seen.length - 1].j.model === 'claude-haiku-5-5', 'bulk pdf falls back to paid fast model');
  AI.setS(0, 'ai_bulk_paid_fallback', '0'); let threw = false; try { await AI.call(tid, 'bank_pdf', { ...msg, messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'x' } }] }] }); } catch (e) { threw = true; } ok(threw, 'no paid fallback when switched off');
  // 10. per-job override: drafting sent to the local model
  AI.setS(0, 'ai_tier_drafting', 'bulk'); r = await AI.call(tid, 'drafting', msg); ok(AI.textOf(r) === 'from local', 'job override'); AI.setS(0, 'ai_tier_drafting', '');
  // 11. meter records provider, model, cost
  const u = db.prepare("SELECT provider, model, cost_usd FROM ai_usage WHERE provider='openai' LIMIT 1").get(); ok(u && u.model && u.cost_usd > 0, 'meter');
  ok(db.prepare("SELECT cost_usd FROM ai_usage WHERE provider='local' LIMIT 1").get().cost_usd === 0, 'local costs nothing');
  // 12. automatic change-over: three failures set Claude aside, so the next job skips it; budget cap does the same
  AI.setS(0, 'ai_prov_final', 'anthropic'); anthropicStatus = 529;
  for (let i = 0; i < 3; i++) await AI.call(tid, 'research', msg);
  const n0 = seen.filter((x) => x.url.startsWith('/anthropic')).length; r = await AI.call(tid, 'research', msg);
  ok(seen.filter((x) => x.url.startsWith('/anthropic')).length === n0 && AI.textOf(r) === 'from openai', 'failing provider set aside');
  ok(P.status().find((x) => x.id === 'anthropic').down_until, 'status shows set aside'); anthropicStatus = 200;
  AI.setS(0, 'ai_auto', '0'); r = await AI.call(tid, 'research', msg); ok(AI.textOf(r) === 'from claude', 'auto off: manual choice used');
  AI.setS(0, 'ai_auto', '1'); AI.setS(0, 'ai_prov_final', 'openai'); AI.setS(0, 'ai_budget_openai', '0.000001');
  P.status(); r = await AI.call(tid, 'research', msg); ok(AI.textOf(r) !== 'from openai', 'budget used up -> next provider');
  // 13. firm switch off blocks every provider
  AI.setS(tid, 'sa_claude', '0'); threw = false; try { await AI.call(tid, 'drafting', msg); } catch (e) { threw = e.status === 403; } ok(threw, 'firm switch');
  // 14. model drop-downs: each provider lists the text models its key can use
  ok(JSON.stringify(await P.listModels('gemini')) === '["gemini-pro-latest"]', 'gemini model list');
  ok(JSON.stringify(await P.listModels('openai')) === '["gpt-5","gpt-5-mini"]', 'openai model list');
  ok(JSON.stringify(await P.listModels('anthropic')) === '["claude-haiku-5-5","claude-sonnet-5-5"]', 'claude model list');
  console.log(`aiprovider: ${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
});
