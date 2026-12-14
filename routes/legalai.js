'use strict';
// AI TAB (white-label, every firm): one place for the firm's legal AI.
// How it stays accurate:
//   1. The search engine (our own server, no AI cost) finds the judgments and this file picks the most relevant
//      paragraphs by program. Mode "research" stops here: zero AI cost.
//   2. Claude writes only from those numbered paragraphs ([S1], [S2] ...) and the case papers.
//   3. This file then checks the answer by program: every [S#] must exist, every quotation must be found word for word
//      in the cited paragraph, and any case name or law-report citation that is not in the library is flagged (shown red).
// Switches: Super Admin AI switch for the firm (AI.allowed) and the firm's own switch "legalai_on" (admin).
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const L = require('../lib'); const D = require('../db'); const db = D.db; const AI = require('../aicore'); const X = require('../exportdoc');

db.exec(`CREATE TABLE IF NOT EXISTS legalai_log (id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, user_id INTEGER NOT NULL, mode TEXT NOT NULL,
  title TEXT, input TEXT, output TEXT, sources TEXT, flags TEXT, matter_id INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE INDEX IF NOT EXISTS ix_legalai_user ON legalai_log(tenant_id, user_id, id);`);
// Conversations (v7.1): each run belongs to a thread (the id of its first turn); q keeps the user's own words for the chat view.
for (const c of ['thread_id INTEGER', 'q TEXT']) { try { db.exec('ALTER TABLE legalai_log ADD COLUMN ' + c); } catch (e) { /* already there */ } }
try { db.exec('CREATE INDEX IF NOT EXISTS ix_legalai_thread ON legalai_log(tenant_id, user_id, thread_id, id)'); } catch (e) { /* ignore */ }

const T = (req) => req.user.tenant_id;
const firmOn = (t) => AI.getS(t, 'legalai_on', '1') !== '0';
const AI_DEFAULT = 'Vakpati';
const aiCustom = (t) => String(AI.getS(t, 'legalai_name', '') || '').trim().slice(0, 40);
const aiName = (t) => aiCustom(t) || AI_DEFAULT;

// ---------- modes ----------
const MODES = {
  research:    { label: 'Judgments with paragraphs', ai: false, docs: false, research: true },
  ask:         { label: 'Ask a legal question', ai: true, docs: false, research: true },
  dates:       { label: 'List of dates and synopsis', ai: true, docs: true, research: false },
  points:      { label: 'Points of law', ai: true, docs: true, research: true },
  arguments:   { label: 'Arguments (with the other side\'s answers)', ai: true, docs: true, research: true },
  bench:       { label: 'Mock Bench (hears both sides)', ai: true, docs: true, research: true },
  benchnote:   { label: 'Bench Assistant (for judges, no verdict)', ai: true, docs: true, research: true },
  arbitration: { label: 'Arbitration assistant', ai: true, docs: true, research: true },
};
const ARB = { claim: 'a Statement of Claim', defence: 'a Statement of Defence (with counter-claim if the papers support one)', issues: 'the Issues for determination and a draft first Procedural Order', award: 'a draft Award structure for the Arbitrator\'s consideration (reasons on each issue, relief, interest under Section 31(7), costs under Section 31A of the Arbitration and Conciliation Act, 1996)' };

const TASK = (mode, o) => ({
  ask: 'Answer the question: state the law, apply it to the facts given, give the arguments available to each side, and the practical next step.',
  dates: 'Prepare (1) LIST OF DATES AND EVENTS in strict chronological order, one line each as "date — event — document relied on", taking every date only from the papers; and (2) a SYNOPSIS of about one page in numbered paragraphs. Do not add law or authorities.',
  points: 'Frame the POINTS OF LAW that arise, each as a question beginning "Whether …", in the style of a Calcutta High Court writ petition. Under each, give two to four lines on why it arises and the supporting authority from SOURCES.',
  arguments: `Prepare written arguments for the ${o.side || 'petitioner'}: short facts, issues, the arguments on each issue with authority from SOURCES, then a section "WHAT THE OTHER SIDE WILL ARGUE AND OUR ANSWER", and the relief sought.`,
  bench: 'Act as the Court in a MOCK BENCH for the advocates\' preparation (this is a preparation aid, not a judgment). Set out: the case of each side, the issues, findings on each issue with reasons and authority from SOURCES, the likely result, the weak points of each side, and the questions the Bench is likely to put to each counsel. Begin with the line "MOCK BENCH — preparation aid, not a judgment".',
  benchnote: 'Prepare a BENCH NOTE for the Presiding Officer: brief facts, chronology, issues, submissions of each side, statutory provisions, the precedents on each side with the relevant paragraphs from SOURCES, and points needing clarification from counsel. Do NOT express any view on how the case should be decided; the decision belongs to the Court alone.',
  arbitration: `Prepare ${ARB[o.arb] || ARB.claim}, under the Arbitration and Conciliation Act, 1996, from the papers, with authority from SOURCES.`,
}[mode]);

const RULES = `RULES ON AUTHORITY (strict):
1. Cite a judgment ONLY by its source tag, for example "Ram v. Shyam [S3]". Never name or cite any case that is not in SOURCES, however well known. If a point needs authority and no source supports it, write "(no authority found in the library — research further)".
2. Put inside double quotation marks only words that appear exactly in the cited source paragraph, and follow the quotation with its tag.
3. A source marked OVERRULED must not be relied on; if it is relevant, say it was overruled.
4. The Supreme Court binds every court; prefer it. Say when a source is only persuasive for the forum.
5. Cite statutes by exact section; give the BNS / BNSS / BSA equivalent wherever IPC / CrPC / Evidence Act is involved.
6. Do not invent facts. Where the papers are silent, say so.
LENGTH: be complete but tight — usually 800 to 1,800 words; longer only when the task (arguments, mock bench, arbitration papers) truly needs it.
FORMAT: plain text. Headings as separate lines beginning "## ". Numbered paragraphs where natural. No tables, no bold or italic markers.`;

// ---------- engine (our own search server) ----------
// the portal has used two names for the engine settings; accept either
const BASE = () => String(process.env.KC_ENGINE_URL || process.env.ENGINE_URL || 'http://vlengine:3210').replace(/\/+$/, '');
const TOKEN = () => process.env.KC_ENGINE_TOKEN || process.env.ENGINE_TOKEN || process.env.KC_API_KEY || '';
async function engine(path) {
  const r = await fetch(BASE() + path, { headers: { accept: 'application/json', 'x-api-key': TOKEN() }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) { const e = new Error('engine ' + r.status); e.status = r.status; throw e; }
  return r.json();
}
const STOP = new Set('a an the of in on at to for and or but is are was were be been by with as from that this these those it its into under upon whether can may shall not no any all if then than which who whom whose what when where how why do does did have has had could would should i we you he she they their his her our your court case section act law said such there also other being made per'.split(' '));
const terms = (s) => [...new Set(String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => (w.length > 2 || /^\d+[a-z]?$/.test(w)) && !STOP.has(w)))];
// same paragraph rule as the engine (src/util/text.js)
function paragraphs(body) {
  const out = []; let cur = null; const re = /^\s*(\d{1,4})\s*\.\s+(?=\S)/;
  for (const ln of String(body || '').split('\n')) {
    const m = ln.match(re);
    if (m && (cur ? (+m[1] > cur.n && +m[1] <= cur.n + 6) : +m[1] <= 6)) { if (cur) out.push(cur); cur = { n: +m[1], text: ln.replace(re, '').trim() }; }
    else if (cur) cur.text += ' ' + ln.trim(); else cur = { n: 0, text: ln.trim() };
  }
  if (cur) out.push(cur);
  // long unnumbered blocks are cut into ~1200-character pieces so they can still be matched
  return out.flatMap((p) => (p.n === 0 && p.text.length > 2400 ? p.text.match(/[\s\S]{1,1200}(?:\s|$)/g).map((t) => ({ n: 0, text: t.trim() })) : [p])).filter((p) => p.text.length > 40);
}
function scorePara(text, ts, phrases) {
  const low = text.toLowerCase(); let s = 0;
  for (const t of ts) if (low.includes(t)) s += t.length > 6 ? 1.5 : 1;
  for (const ph of phrases) if (ph.length > 8 && low.includes(ph)) s += 3;
  if (text.length < 150) s *= 0.5;
  return s;
}
// Program-only research: queries -> engine hits -> best paragraphs. Returns numbered sources.
const CACHE = { s: new Map(), d: new Map() };   // short-lived caches: the same search or judgment is not fetched twice in 10 minutes
const cached = async (m, key, max, fn) => { const h = m.get(key); if (h && h.t > Date.now() - 600000) return h.v; const v = await fn(); m.set(key, { v, t: Date.now() }); if (m.size > max) m.delete(m.keys().next().value); return v; };
async function research(queries, opt = {}) {
  const maxDocs = opt.maxDocs || 10, perDoc = opt.perDoc || 2, maxSrc = opt.maxSrc || 16;
  const order = [], seen = new Set(); let engineOk = true;
  // all searches at once (they used to run one after another)
  const qs = [...new Set(queries.map((q) => String(q || '').slice(0, 280).trim()).filter(Boolean))].slice(0, 5);
  const res = await Promise.all(qs.map((q) => cached(CACHE.s, q.toLowerCase(), 300, () => engine('/v1/search?limit=8&q=' + encodeURIComponent(q))).catch(() => { engineOk = false; return {}; })));
  for (const r of res) for (const h of r.results || []) if (!seen.has(h.id)) { seen.add(h.id); order.push(h); }
  // Supreme Court first (binding), then the engine's own order
  order.sort((a, b) => (b.court === 'SC') - (a.court === 'SC'));
  const ts = terms(queries.join(' ')), phrases = queries.map((q) => String(q || '').toLowerCase().trim());
  // all judgments at once, then pick paragraphs in the same order as before
  const docs = await Promise.all(order.slice(0, maxDocs).map((h) => cached(CACHE.d, h.id, 120, () => engine('/v1/doc/' + h.id)).catch(() => null)));
  const sources = [];
  for (const d of docs) {
    if (!d) continue;
    const paras = paragraphs(d.body).map((p) => ({ ...p, s: scorePara(p.text, ts, phrases) })).filter((p) => p.s >= 2).sort((a, b) => b.s - a.s).slice(0, perDoc);
    for (const p of paras) {
      sources.push({ id: d.id, court: d.header.court, court_name: d.header.court_name, title: d.header.title || d.header.parties, case_no: d.header.case_no,
        date: d.header.decision_date, citation: d.header.citation || '', citations: d.header.citations || [], status: d.status || '', status_ref: d.status_ref || null,
        landmark: !!d.landmark, para: p.n, text: p.text.slice(0, 2200), score: Math.round(p.s * 10) / 10, body: d.body });
    }
    if (sources.length >= maxSrc) break;
  }
  sources.slice(0, maxSrc).forEach((s, i) => { s.tag = 'S' + (i + 1); });
  // hits: the engine's own order, for callers that also show near matches (Judgment tab, step 2; additive)
  return { sources: sources.slice(0, maxSrc), engineOk, terms: ts, hits: order.map((h) => ({ id: h.id, court: h.court, title: h.title || h.parties || '', decision_date: h.decision_date || h.date || '', citation: h.citation || '', status: h.status || '', landmark: !!h.landmark })) };
}
const srcBlock = (sources) => sources.map((s) => `[${s.tag}] ${s.title} — ${s.court_name || s.court}${s.date ? ', ' + s.date : ''}${s.citation ? ', ' + s.citation : ''}${s.status === 'overruled' ? ' — OVERRULED' : ''}${s.landmark ? ' — landmark' : ''}\nParagraph ${s.para || '(unnumbered)'}: ${s.text}`).join('\n\n');

// ---------- checking by program ----------
const norm = (s) => String(s || '').toLowerCase().replace(/[‘’`]/g, "'").replace(/[“”]/g, '"').replace(/[^a-z0-9]+/g, ' ').trim();
const sig = (s) => terms(String(s || '').replace(/\b(ltd|limited|ors|anr|others|another|state|union|india|of|the|and|pvt|private|co|company|corporation)\b/gi, ' '));
function verify(text, sources) {
  const flags = [], used = new Set(); const byTag = Object.fromEntries(sources.map((s) => [s.tag, s]));
  // 1. tags
  for (const m of text.matchAll(/\[S(\d+)\]/g)) { const t = 'S' + m[1]; if (byTag[t]) used.add(t); else flags.push({ text: m[0], why: 'This source number does not exist.' }); }
  // 2. quotations followed by a tag must be found word for word in that judgment
  for (const m of text.matchAll(/["“]([^"”]{25,1200})["”]\s*(?:\([^)]{0,40}\)\s*)?\[S(\d+)\]/g)) {
    const s = byTag['S' + m[2]]; if (!s) continue;
    const q = norm(m[1]); if (!(norm(s.text).includes(q) || norm(s.body).includes(q))) flags.push({ text: m[1], why: `Quotation not found word for word in ${s.tag}.` });
  }
  // 3. case names not tied to a library source
  const allTitles = sources.map((s) => new Set(sig(s.title)));
  for (const m of text.matchAll(/\b([A-Z][A-Za-z.&'\-]*(?:\s+(?:[A-Z][A-Za-z.&'\-]*|of|and|&)){0,7})\s+(?:v\.|vs\.?|versus)\s+([A-Z][A-Za-z.&'\-]*(?:\s+(?:[A-Z][A-Za-z.&'\-]*|of|and|&)){0,7})/g)) {
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 60);
    const tag = (after.match(/^[^\n.;]{0,50}?\[S(\d+)\]/) || [])[1];
    const want = sig(m[1] + ' ' + m[2]); const match = (set) => want.filter((w) => set.has(w)).length >= Math.min(2, want.length);
    const ok = tag ? (byTag['S' + tag] && match(new Set(sig(byTag['S' + tag].title)))) : allTitles.some(match);
    if (!ok) flags.push({ text: m[0], why: tag ? 'The case named does not match the cited source.' : 'This case is not in the firm\'s library; not verified.' });
  }
  // 4. law-report citations must belong to a source
  const known = new Set(sources.flatMap((s) => [s.citation, ...(s.citations || [])]).map(norm));
  for (const m of text.matchAll(/\bAIR\s+\d{4}\s+[A-Z][A-Za-z]*\s+\d+|\(\d{4}\)\s*\d+\s+SCC\s+\d+|\d{4}\s+SCC\s+OnLine\s+[A-Za-z]+\s+\d+|\[\d{4}\]\s*\d+\s+S\.?C\.?R\.?\s+\d+|\d{4}\s+INSC\s+\d+/g)) if (!known.has(norm(m[0]))) flags.push({ text: m[0], why: 'Citation not found in the library.' });
  // 5. reliance on an overruled source
  for (const t of used) if (byTag[t].status === 'overruled') flags.push({ text: '[' + t + ']', why: 'This judgment is marked overruled.' });
  const uniq = []; const k = new Set(); for (const f of flags) if (!k.has(f.text)) { k.add(f.text); uniq.push(f); }
  return { flags: uniq, used: [...used] };
}

// ---------- case papers ----------
const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 6 } });
const IMG = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const extOf = (n) => (String(n).match(/\.[A-Za-z0-9]+$/) || [''])[0].toLowerCase();
async function paperBlocks(files) {
  const blocks = [], notes = [];
  for (const f of files || []) {
    const ext = extOf(f.originalname), b = f.buffer, label = `Document: ${f.originalname}`;
    if (ext === '.pdf' && b.subarray(0, 4).toString() === '%PDF') blocks.push({ type: 'text', text: label }, { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b.toString('base64') } });
    else if (IMG[ext]) blocks.push({ type: 'text', text: label }, { type: 'image', source: { type: 'base64', media_type: IMG[ext], data: b.toString('base64') } });
    else if (ext === '.docx' && b[0] === 0x50) { const r = await require('mammoth').extractRawText({ buffer: b }); blocks.push({ type: 'text', text: `${label}\n\n${r.value.slice(0, 120000)}` }); }
    else if (['.txt', '.md'].includes(ext)) blocks.push({ type: 'text', text: `${label}\n\n${b.toString('utf8').slice(0, 120000)}` });
    else notes.push(`"${f.originalname}" was skipped (use PDF, Word, text or a photo).`);
  }
  return { blocks, notes };
}
const parseJson = (s) => { const m = String(s || '').match(/\{[\s\S]*\}/); try { return m ? JSON.parse(m[0]) : null; } catch (e) { return null; } };

module.exports = (app) => {
  const OFF = (req, res, next) => (firmOn(T(req)) ? next() : res.status(403).json({ error: aiName(T(req)) + ' has been switched off by your firm.' }));
  const lim = rateLimit({ windowMs: 3600000, limit: 40, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => 'la' + req.user.id, message: { error: 'Many requests in the last hour. Please try again a little later.' } });
  const firmName = (t) => (db.prepare('SELECT name FROM tenants WHERE id=?').get(t) || {}).name || 'the firm';
  const matterOf = (req, id) => { const m = id ? db.prepare("SELECT * FROM matters WHERE id=? AND tenant_id=? AND status<>'deleted'").get(L.int(id), T(req)) : null; return m && app.locals.matterAtLeast(req, m, 'work') ? m : null; };

  app.get('/api/legalai/status', L.office, (req, res) => res.json({ name: aiName(T(req)), name_custom: aiCustom(T(req)), tagline: 'Legal AI', on: firmOn(T(req)), ai: AI.allowed(T(req)), modes: Object.entries(MODES).map(([k, v]) => ({ key: k, label: v.label, ai: v.ai, docs: v.docs })), arb: ARB }));
  app.put('/api/legalai/settings', L.need('admin'), (req, res) => {
    const b = req.body || {};
    if ('name' in b) { const nm = String(b.name || '').replace(/[<>"`]/g, '').trim().slice(0, 40); AI.setS(T(req), 'legalai_name', nm); D.audit(T(req), req.user.id, 'legalai_rename', 'settings', 0, nm || AI_DEFAULT, L.ip(req)); }
    if ('on' in b) { const on = !!b.on; AI.setS(T(req), 'legalai_on', on ? '1' : '0'); D.audit(T(req), req.user.id, 'legalai_switch', 'settings', 0, on ? 'on' : 'off', L.ip(req)); }
    res.json({ ok: true, on: firmOn(T(req)), name: aiName(T(req)) });
  });

  // the selected case's own papers, from the client's folder (same files the Files screen and cloud drive show)
  const READABLE = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.docx', '.txt', '.md'];
  app.get('/api/legalai/case-docs', L.office, OFF, (req, res) => {
    const m = matterOf(req, req.query.matter_id); if (!m || !m.client_id) return res.json([]);
    const nodes = db.prepare('SELECT id,parent_id,kind,name,size FROM fs_nodes WHERE tenant_id=? AND client_id=? AND deleted_at IS NULL').all(T(req), m.client_id), byId = new Map(nodes.map((n) => [n.id, n]));
    const pathOf = (n) => { const seg = []; let p = n.parent_id, g = 0; while (p && g++ < 12) { const q = byId.get(p); if (!q) break; seg.unshift(q.name); p = q.parent_id; } return seg.join(' / '); };
    res.json(nodes.filter((n) => n.kind === 'file').map((n) => ({ id: n.id, name: n.name, path: pathOf(n), size: n.size, ok: READABLE.includes(extOf(n.name)) })).sort((a, b) => (a.path + a.name).localeCompare(b.path + b.name)));
  });

  app.post('/api/legalai/run', L.office, OFF, lim, up.array('files', 6), async (req, res) => {
    const t = T(req), b = req.body || {}, mode = MODES[b.mode] ? b.mode : 'ask', M = MODES[mode];
    const q = L.str(b.q, 6000).trim(), side = L.str(b.side, 60).trim(), arb = ARB[b.arb] ? b.arb : 'claim';
    const caseA = L.str(b.case_a, 20000).trim(), caseB = L.str(b.case_b, 20000).trim(), forum = L.str(b.forum, 200).trim();
    const m = matterOf(req, b.matter_id);
    const th = L.int(b.thread) || 0;
    const prev = th ? db.prepare('SELECT mode,q,output FROM legalai_log WHERE tenant_id=? AND user_id=? AND (thread_id=? OR id=?) ORDER BY id DESC LIMIT 6').all(t, req.user.id, th, th).reverse() : [];
    if (th && !prev.length) return res.status(404).json({ error: 'This conversation was not found.' });
    const history = prev.map((x, i) => `[Turn ${i + 1}] ${MODES[x.mode] ? MODES[x.mode].label : x.mode}\nUSER: ${String(x.q || '').slice(0, 2000)}\nANSWER: ${String(x.output || '').slice(0, 3500)}`).join('\n\n');
    if (!q && !(req.files || []).length && !caseA && !m && !b.doc_ids) return res.status(400).json({ error: 'Write the question or facts, or attach the case papers.' });
    if (M.ai && !AI.allowed(t)) return res.status(403).json({ error: 'AI is not switched on for your firm. Please contact the portal provider.' });
    // stream=1: the answer is sent piece by piece as it is written (Server-Sent Events), like a chat
    const live = b.stream === '1' || b.stream === true;
    const emit = (o) => { if (live && !res.writableEnded) { res.write('data: ' + JSON.stringify(o) + '\n\n'); } };
    if (live) { res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' }); emit({ t: 'st', x: mode === 'research' ? 'Searching the library' : 'Reading and searching the library' }); }
    try {
      const matterTxt = m ? `MATTER: ${m.file_no || ''} ${m.title || ''}${m.forum ? '\nForum: ' + m.forum : ''}${m.opposite_party ? '\nOpposite party: ' + m.opposite_party : ''}` : '';
      const forumTxt = forum || (m && m.forum) || '';
      const facts = [matterTxt, forumTxt ? 'Forum: ' + forumTxt : '', history ? 'EARLIER IN THIS CONVERSATION (for context; answer the new message):\n' + history : '', q ? 'INSTRUCTIONS / QUESTION / FACTS:\n' + q : '', caseA ? 'CASE OF THE PETITIONER / CLAIMANT:\n' + caseA : '', caseB ? 'CASE OF THE RESPONDENT:\n' + caseB : ''].filter(Boolean).join('\n\n');
      const picked = [];
      const ids = [...new Set(String(b.doc_ids || '').split(',').map((x) => L.int(x)).filter(Boolean))].slice(0, 20);
      const caseNotes = [];
      if (ids.length && m && m.client_id && app.locals.fsHelpers) {
        let raw = 0;
        for (const nid of ids) {
          const n = db.prepare("SELECT * FROM fs_nodes WHERE id=? AND tenant_id=? AND client_id=? AND kind='file' AND deleted_at IS NULL").get(nid, t, m.client_id);
          if (!n) continue;
          let buf; try { buf = await app.locals.fsHelpers.readBuffer(t, n); } catch (e) { caseNotes.push(`"${n.name}" could not be opened.`); continue; }
          if (raw + buf.length > 22 * 1024 * 1024) { caseNotes.push(`"${n.name}" was not read: the papers together are too large. Tick fewer files.`); continue; }
          raw += buf.length; picked.push({ originalname: n.name, buffer: buf });
        }
      }
      const pb = await paperBlocks([...picked, ...(req.files || [])]); const blocks = pb.blocks, notes = [...caseNotes, ...pb.notes];
      let digest = facts, queries = [], issues = [];

      // Step 1 (only when needed): read the papers once, return a digest + search queries. Keeps the papers out of step 2.
      const core = facts.length - (history ? history.length + 70 : 0);
      if (M.ai && (blocks.length || core > 1500)) {
        const r1 = await AI.call(t, 'legalai', { max_tokens: 3000, system: 'You are an Indian advocate\'s research clerk. Read the material and return JSON only, no other text.',
          messages: [{ role: 'user', content: [...blocks, { type: 'text', text: `${facts}\n\nReturn JSON: {"digest": "a complete, neutral digest of the matter for a senior advocate: parties, forum, every material fact with its date and the document it comes from, each side's stand, reliefs sought (at most 1500 words)", "issues": ["the legal issues"], "queries": ["3 to 5 short search queries (4-10 words) to find Indian judgments on these issues, using legal terms and section numbers"]}` }] }] });
        const j = parseJson(AI.textOf(r1)) || {};
        if (blocks.length || facts.length > 1500) digest = (facts ? facts + '\n\n' : '') + 'DIGEST OF THE PAPERS:\n' + String(j.digest || '').slice(0, 14000);
        queries = (Array.isArray(j.queries) ? j.queries : []).map(String).filter(Boolean); issues = (Array.isArray(j.issues) ? j.issues : []).map(String);
      }
      else if (M.ai && M.research && (q || caseA)) {
        // short question, no papers: a small fast model only suggests search words (a second or two) instead of a full reading step
        const prevQ = prev.length ? String(prev[0].q || '') : '';
        const rq = await AI.call(t, 'legalai_query', { model: process.env.AI_FAST_MODEL || 'claude-haiku-5-5', max_tokens: 400, timeoutMs: 20000, system: 'You help an Indian advocate search a judgment database. Return JSON only.',
          messages: [{ role: 'user', content: `${prevQ ? 'Earlier question in this conversation: ' + prevQ.slice(0, 800) + '\n' : ''}${forumTxt ? 'Forum: ' + forumTxt + '\n' : ''}Question: ${(q || caseA).slice(0, 3000)}\n\nReturn JSON: {"queries": ["3 short search queries (4-10 words) to find Indian judgments on this, using legal terms and section numbers"]}` }] }).catch(() => null);
        const jq = rq ? (parseJson(AI.textOf(rq)) || {}) : {};
        queries = [q || caseA, ...(Array.isArray(jq.queries) ? jq.queries : []).map(String)].filter(Boolean);
      }
      if (!queries.length) queries = [q || caseA || (m && m.title) || ''].filter(Boolean);

      // Research by program (no AI cost)
      let R = { sources: [], engineOk: true, terms: [] };
      if (M.research) emit({ t: 'st', x: 'Reading the judgments' });
      if (M.research) R = await research(mode === 'research' ? [q, ...queries.slice(1)] : queries, mode === 'research' ? { maxDocs: 15, perDoc: 2, maxSrc: 20 } : {});

      let output = '', check = { flags: [], used: [] };
      if (mode === 'research') {
        output = R.sources.length ? `## Judgments with the relevant paragraphs\n${R.sources.length} paragraph(s) from the firm's library for: ${q}` : 'No judgment in the firm\'s library matched this. Try other words, a section number or a party name.';
      } else {
        const sys = `You are the senior associate of ${firmName(t)}, a law firm in India. You prepare work product for the firm's advocates, who review and sign it. Think like an experienced Indian advocate: practical, strategic, aware of what the other side will say. Indian law only.\n\n${RULES}`;
        const user = `TASK: ${TASK(mode, { side, arb })}\n\n${forumTxt ? 'FORUM: ' + forumTxt + ' (look first to decisions binding on this forum).\n\n' : ''}MATTER:\n${digest}${issues.length ? '\n\nISSUES NOTED: ' + issues.join(' | ') : ''}\n\nSOURCES (paragraphs from the firm's verified judgment library${R.engineOk ? '' : '; the library could not be reached, so there are no sources'}):\n${R.sources.length ? srcBlock(R.sources) : '(none)'}`;
        emit({ t: 'st', x: 'Writing the answer from ' + R.sources.length + ' paragraph(s)' }); emit({ t: 'src', n: R.sources.length });
        const r2 = await AI.call(t, 'legalai', { max_tokens: 16000, system: sys, messages: [{ role: 'user', content: user }], onText: live ? (x) => emit({ t: 'd', x }) : undefined });
        emit({ t: 'st', x: 'Checking every citation against the library' });
        output = AI.textOf(r2).trim();
        if (r2 && r2.stop_reason === 'max_tokens') output += '\n\n(This answer reached the length limit and was cut short. Ask a narrower question for the rest.)';
        check = verify(output, R.sources);
      }
      const shown = mode === 'research' ? R.sources : R.sources.filter((s) => check.used.includes(s.tag));
      const outSrc = shown.map(({ body, ...s }) => s);
      const title = (MODES[mode].label + ' — ' + (q || (m && m.title) || 'case papers')).slice(0, 200);
      const id = db.prepare('INSERT INTO legalai_log(tenant_id,user_id,mode,title,input,output,sources,flags,matter_id,q,thread_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(t, req.user.id, mode, title, facts.slice(0, 20000), output, JSON.stringify(outSrc), JSON.stringify(check.flags), m ? m.id : null, (q || (caseA ? caseA.slice(0, 300) : '') || (picked.length || (req.files || []).length ? '(case papers)' : '')).slice(0, 6000), th || null).lastInsertRowid;
      if (!th) db.prepare('UPDATE legalai_log SET thread_id=id WHERE id=?').run(id);
      D.audit(t, req.user.id, 'legalai_run', 'legalai', id, mode, L.ip(req));
      const out = { id, thread: th || id, mode, title, q, output, sources: outSrc, flags: check.flags, notes, engine: R.engineOk, terms: R.terms, checked: M.ai };
      if (live) { emit({ t: 'done', r: out }); res.end(); } else res.json(out);
    } catch (e) {
      if (live) { emit({ t: 'err', error: e.message || 'The AI could not complete this.' }); res.end(); }
      else res.status(e.status && e.status < 600 ? e.status : 500).json({ error: e.message || 'The AI could not complete this.' });
    }
  });

  app.get('/api/legalai/threads', L.office, OFF, (req, res) => res.json(db.prepare(`SELECT COALESCE(thread_id,id) AS thread, MIN(title) AS t0, (SELECT title FROM legalai_log x WHERE x.id=COALESCE(l.thread_id,l.id)) AS title, MAX(created_at) AS updated_at, COUNT(*) AS turns
    FROM legalai_log l WHERE tenant_id=? AND user_id=? GROUP BY COALESCE(thread_id,id) ORDER BY MAX(id) DESC LIMIT 200`).all(T(req), req.user.id).map(({ t0, ...x }) => ({ ...x, title: x.title || t0 }))));
  app.get('/api/legalai/thread/:id', L.office, OFF, (req, res) => {
    const id = L.int(req.params.id), rows = db.prepare('SELECT * FROM legalai_log WHERE tenant_id=? AND user_id=? AND (thread_id=? OR id=?) ORDER BY id').all(T(req), req.user.id, id, id);
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    res.json({ thread: id, title: rows[0].title, turns: rows.map((h) => ({ id: h.id, mode: h.mode, q: h.q || h.title, output: h.output, sources: JSON.parse(h.sources || '[]'), flags: JSON.parse(h.flags || '[]'), checked: MODES[h.mode] ? MODES[h.mode].ai : true, created_at: h.created_at })) });
  });
  app.delete('/api/legalai/thread/:id', L.office, OFF, (req, res) => {
    const id = L.int(req.params.id), n = (db.prepare('SELECT COUNT(*) AS c FROM legalai_log WHERE tenant_id=? AND user_id=? AND (thread_id=? OR id=?)').get(T(req), req.user.id, id, id) || {}).c || 0;
    if (n) db.prepare('DELETE FROM legalai_log WHERE tenant_id=? AND user_id=? AND (thread_id=? OR id=?)').run(T(req), req.user.id, id, id);
    if (!n) return res.status(404).json({ error: 'Not found.' });
    D.audit(T(req), req.user.id, 'legalai_delete', 'legalai', id, String(n), L.ip(req)); res.json({ ok: true });
  });
  app.get('/api/legalai/history', L.office, OFF, (req, res) => res.json(db.prepare('SELECT id,mode,title,matter_id,created_at FROM legalai_log WHERE tenant_id=? AND user_id=? ORDER BY id DESC LIMIT 100').all(T(req), req.user.id)));
  const own = (req) => db.prepare('SELECT * FROM legalai_log WHERE id=? AND tenant_id=? AND user_id=?').get(L.int(req.params.id), T(req), req.user.id);
  app.get('/api/legalai/item/:id', L.office, OFF, (req, res) => { const h = own(req); if (!h) return res.status(404).json({ error: 'Not found.' }); res.json({ id: h.id, mode: h.mode, title: h.title, output: h.output, sources: JSON.parse(h.sources || '[]'), flags: JSON.parse(h.flags || '[]'), checked: MODES[h.mode] ? MODES[h.mode].ai : true }); });

  app.post('/api/legalai/item/:id/to-case', L.office, OFF, (req, res) => {
    const h = own(req), m = matterOf(req, (req.body || {}).matter_id); if (!h || !m) return res.status(404).json({ error: 'Not found.' });
    const src = JSON.parse(h.sources || '[]').map((s) => `[${s.tag}] ${s.title}, ${s.court}${s.date ? ', ' + s.date : ''}${s.citation ? ', ' + s.citation : ''}, para ${s.para}`).join('\n');
    db.prepare('INSERT INTO notings(tenant_id,matter_id,user_id,note) VALUES (?,?,?,?)').run(T(req), m.id, req.user.id, (h.title + '\n\n' + h.output + (src ? '\n\nAuthorities:\n' + src : '')).slice(0, 8000));
    D.audit(T(req), req.user.id, 'legalai_saved', 'matter', m.id, h.mode, L.ip(req)); res.json({ ok: true });
  });

  app.get('/api/legalai/item/:id/:fmt', L.office, OFF, async (req, res) => {
    if (!['pdf', 'docx'].includes(req.params.fmt)) return res.status(404).json({ error: 'Not found.' });
    const h = own(req); if (!h) return res.status(404).json({ error: 'Not found.' });
    const src = JSON.parse(h.sources || '[]'), flags = JSON.parse(h.flags || '[]');
    let body = h.output || ''; for (const f of flags) body = body.split(f.text).join(f.text + ' [NOT VERIFIED]');
    const sections = [{ heading: aiName(T(req)) + ' — Legal AI · ' + (MODES[h.mode] ? MODES[h.mode].label : 'Answer'), text: body.replace(/^## /gm, '') }];
    if (src.length) sections.push({ heading: 'Authorities (from the firm\'s library)', text: src.map((s) => `[${s.tag}] ${s.title} — ${s.court}${s.date ? ', ' + s.date : ''}${s.citation ? ', ' + s.citation : ''}${s.status === 'overruled' ? ' — OVERRULED' : ''}\nPara ${s.para || '-'}: ${s.text}`).join('\n\n') });
    if (flags.length) sections.push({ heading: 'Not verified (check before use)', text: flags.map((f) => `${f.text} — ${f.why}`).join('\n') });
    const fmt = req.params.fmt; X.send(res, await X.build({ firm: firmName(T(req)), title: h.title, sections }, fmt), fmt, h.title.slice(0, 80));
  });
};
Object.assign(module.exports, { verify, paragraphs, scorePara, terms, research, MODES });
