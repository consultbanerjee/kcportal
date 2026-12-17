'use strict';
// Fetch Desk routes (owner 11.12.2026). See lib/fetchdesk.js.
//   GET  /api/fetchdesk/status                 counts (editor)
//   GET  /api/fetchdesk/next?kind=…            one leased item as a plain page for the scheduled Claude session (editor)
//   POST /api/fetchdesk/:id                    result posted from the Vakpati tab: {held:{folder,id}} | {skip:"reason"} (editor)
//   POST /api/fetchdesk/up/:id?lease=…&step=…  upload straight from the source page (CORS, lease token only, text/plain body)
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const L = require('../lib');
const AI = require('../aicore');
const FD = require('../lib/fetchdesk');
const { db } = L;

const BASE = () => String(process.env.PUBLIC_URL || 'https://app.vakpatilabs.com').replace(/\/+$/, '');
const esc = (x) => String(x == null ? '' : x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SC = require('../lib/searchclient')({ store: { get: () => AI.getS(0, 'search_backend', 'old'), set: (m) => AI.setS(0, 'search_backend', m) } });
let COURTS = { at: 0, list: [] };
async function courts() { if (Date.now() - COURTS.at < 3600e3 && COURTS.list.length) return COURTS.list; try { const c = await SC.courts(); if (c.courts && c.courts.length) COURTS = { at: Date.now(), list: c.courts }; } catch (e) { /* keep old */ } return COURTS.list; }
const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { maxBuffer: 80 * 1024 * 1024, timeout: 180000 }, (e, out) => resolve(e ? null : String(out))));

// to the engine: one judgment, written by the engine's single writer (clear text, no source name)
async function ingest(op) {
  const url = String(process.env.KC_ENGINE_URL || 'http://vlengine:3210').replace(/\/+$/, '') + '/v2/ingest';
  const key = process.env.KC_INGEST_TOKEN || process.env.KC_ENGINE_TOKEN || process.env.KC_API_KEY || '';
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key }, body: JSON.stringify(op), signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error('engine ' + r.status + ' ' + (j.error || '')); return j;
}

const TASK = {
  landmark: (it, post) => `Find this judgment and post the court's own text.
1. "HELD CANDIDATES" above are judgments Vakpati already holds that may be this one. If one is clearly the same judgment
   (same parties, court and date), do not fetch: in the Vakpati tab run
   fetch('/api/fetchdesk/${it.id}',{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'kcportal'},body:JSON.stringify({held:{folder:'SC',id:'12345'}})}).then(r=>r.text())
   with the candidate's folder (without "kn") and id.
2. Otherwise find it: free official sources first (the court's own judgment pages, when no captcha is asked), then the
   Legal Eagle site already signed in in this Chrome: https://legaleagleai.in/Nominal (Party Name Search: type one party,
   press Enter), open the right result with "Read Full Judgment". Check court, parties and date match the title above.
3. On the judgment page, run in that tab (it reads the page and posts it; the server keeps only the court's text):
   await fetch('${post}&step=page',{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({page:document.body.innerText})}).then(r=>r.text())
   If it answers with an error about the page layout, post the fields yourself with step=judgment:
   {court:"SC", date:"YYYY-MM-DD", case_no, bench, parties:"A v. B", citations:["1950 AIR(SC) 124",...], text:"<the court's judgment text only>", ref_note:"<their headnote/summary, if any>"}
4. If it cannot be found, or it needs a sign-in, password or captcha: post step=skip with {skip:"<what you tried>"}.`,
  causelist: (it, post) => `Read tonight's cause lists of this court for the cases linked in Vakpati. Do not download anything to the computer.
1. Open the INDEX URL above in a new tab. In that tab run:
   await fetch('${post}&step=index',{method:'POST',headers:{'Content-Type':'text/plain'},body:document.documentElement.outerHTML}).then(r=>r.json())
   The answer lists the lists to read: {read:[{lid,url,title}]}. An empty list means nothing to read: go to step 3.
2. For each entry, in a tab on the same site as its url (the index tab normally), run:
   const b=await (await fetch(URL)).blob(); await fetch('${post}&step=list&lid='+LID,{method:'POST',headers:{'Content-Type':'text/plain'},body:b}).then(r=>r.text())
   The server reads the list, records only the linked cases found, and deletes the file. One list per call; wait 3 seconds between lists.
3. Finish with: await fetch('${post}&step=done',{method:'POST',headers:{'Content-Type':'text/plain'},body:'{}'}).then(r=>r.text())`,
  act: (it, post) => DOC_TASK(post),
  bill: (it, post) => DOC_TASK(post),
  sez: (it, post) => DOC_TASK(post),
};
const DOC_TASK = (post) => `Find the official text of the item above (Act, Rules, notification, circular or Bill) on the sources suggested, and post it.
- An HTML page with the text: select only the text of the document, then run in that tab:
  await fetch('${post}&step=text&part=main',{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({title:document.title,text:<the document text>})}).then(r=>r.text())
- A PDF: in a tab on the same site as the PDF run
  const b=await (await fetch(PDF_URL)).blob(); await fetch('${post}&step=pdf&part=<short name>',{method:'POST',headers:{'Content-Type':'text/plain'},body:b}).then(r=>r.text())
  The server keeps only the text and deletes the file; it answers how many characters it read (a scanned PDF reads as almost nothing: say so in the final summary).
- Several parts (Act, Rules, each notification) may be posted, each with its own part name.
- If the only copy is scanned or garbled (the server answers scanned:true, or the text is unreadable) and no other official copy has clear text: post step=convert with {reason:"...", url:"<the document URL>"} instead of bad text.
- Finish with step=done and a one-line summary: body JSON {summary:"..."}; or step=skip with {skip:"<what you tried>"} if not found or a sign-in/captcha is asked.`;

module.exports = (app) => {
  const editorOk = (req) => req.user && (req.user.role === 'superadmin' || (req.user.role === 'admin' && String(req.user.tenant_id) === String(AI.getS(0, 'headnote_editor_tenant', '1'))));
  const EDIT = (req, res, next) => (editorOk(req) ? next() : res.status(403).json({ error: 'Not allowed.' }));
  const OFFSA = (req, res, next) => (req.user && req.user.role === 'superadmin' ? next() : L.office(req, res, next));

  app.get('/api/fetchdesk/status', OFFSA, EDIT, (req, res) => { FD.importSeeds(); res.json({ counts: FD.counts() }); });
  // texts that could not be read (scanned PDFs): waiting for conversion by a scheduled Claude session
  app.get('/api/fetchdesk/convert', OFFSA, EDIT, (req, res) => { const DW = require('../lib/deskwire'); res.json({ items: DW.convertList(req.query.status === 'done' ? 'done' : 'pending') }); });
  app.post('/api/fetchdesk/convert/:id/requeue', OFFSA, EDIT, (req, res) => {
    const id = L.int(req.params.id); const c = db.prepare('SELECT * FROM desk_convert WHERE item_id=?').get(id); if (!c) return res.status(404).json({ error: 'Not found.' });
    db.prepare("UPDATE desk_convert SET status='done', done_at=datetime('now') WHERE item_id=?").run(id);
    db.prepare("UPDATE desk_items SET status='queued', tries=0, note='requeued after conversion request', updated_at=datetime('now') WHERE id=?").run(id);
    res.json({ ok: true }); });

  app.get('/api/fetchdesk/next', OFFSA, EDIT, async (req, res) => {
    const kind = String(req.query.kind || ''); if (!FD.KINDS.includes(kind)) return res.status(400).json({ error: 'kind: ' + FD.KINDS.join(' | ') });
    FD.importSeeds();
    if (kind === 'causelist') planCauseLists();
    const it = FD.lease(kind);
    if (!it) return res.type('html').send('<p id="vk-empty">QUEUE EMPTY</p>');
    const post = `${BASE()}/api/fetchdesk/up/${it.id}?lease=${it.lease}`;
    const meta = [`ID: ${it.id}`, `KIND: ${it.kind}`, `TITLE: ${it.title}`, ...Object.entries(it.meta || {}).map(([k, v]) => `${k.toUpperCase()}: ${Array.isArray(v) ? v.join(' | ') : v}`), `POST: ${post}`, `LEASE: 30 minutes`];
    if (kind === 'landmark') {
      try {
        const q = String(it.meta.search || it.title).replace(/\(.*?\)/g, ' ').replace(/[^A-Za-z0-9 .&-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
        const j = await SC.search(new URLSearchParams({ q, limit: '5' })).catch(() => null);
        meta.push('HELD CANDIDATES:', ...(((j && j.results) || []).map((x) => `  ${String(x.folder || '').replace(/^kn/, '')} ${x.id} | ${x.title} | ${x.court || ''} | ${String(x.decision_date || '').slice(0, 10)}`)));
      } catch (e) { meta.push('HELD CANDIDATES: (search unavailable)'); }
    }
    res.type('html').send(`<!doctype html><meta charset="utf-8"><title>Fetch Desk ${it.id}</title><pre id="vk-meta">${esc(meta.join('\n'))}</pre><pre id="vk-task">${esc(TASK[kind](it, post))}</pre>`);
  });

  app.post('/api/fetchdesk/:id', OFFSA, EDIT, (req, res) => {
    const it = db.prepare('SELECT * FROM desk_items WHERE id=?').get(L.int(req.params.id)); if (!it) return res.status(404).json({ error: 'Not found.' });
    const b = req.body || {};
    if (b.skip) { FD.finish(it.id, 'skipped', String(b.skip)); return res.json({ ok: true }); }
    if (b.held && /^[A-Za-z]{2,12}$/.test(String(b.held.folder)) && /^\d{1,12}$/.test(String(b.held.id)) && it.kind === 'landmark') {
      const meta = JSON.parse(it.meta || '{}');
      FD.appendJsonl('marks.jsonl', { item: it.id, doc_id: +b.held.id, subject: meta.subject || 'General', title: it.title, how: 'fetch desk: already held' });
      FD.finish(it.id, 'stored', 'already held: ' + b.held.folder + ' ' + b.held.id, { held: b.held });
      return res.json({ ok: true, marked: true });
    }
    res.status(400).json({ error: 'Send {held:{folder,id}} or {skip:"reason"}.' });
  });

  // ---- uploads from the source page: lease token only, CORS open (no cookies are read) ----
  const cors = (res) => res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Access-Control-Max-Age': '600' });
  app.options('/api/fetchdesk/up/:id', (req, res) => { cors(res); res.status(204).end(); });
  app.post('/api/fetchdesk/up/:id', async (req, res) => {
    cors(res);
    const it = FD.byLease(L.int(req.params.id), String(req.query.lease || ''));
    if (!it) return res.status(403).json({ error: 'Lease not valid (expired, finished or wrong token). Fetch a new item.' });
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));
    const isPdf = buf.slice(0, 5).toString() === '%PDF-';
    const body = isPdf ? null : (() => { try { return JSON.parse(buf.toString('utf8')); } catch (e) { return null; } })();
    const step = String(req.query.step || '');
    try {
      if (step === 'skip') { FD.finish(it.id, 'skipped', (body && body.skip) || 'skipped'); return res.json({ ok: true }); }
      if (it.kind === 'landmark') return res.json(await landmark(it, step, body));
      if (it.kind === 'causelist') return res.json(await causelist(it, step, buf, isPdf, req.query));
      return res.json(await docText(it, step, body, buf, isPdf, String(req.query.part || 'main')));
    } catch (e) { res.status(e.status || 500).json({ error: String(e.message || e).slice(0, 300) }); }
  });

  // ---- landmark judgments ----
  async function landmark(it, step, body) {
    if (!body) throw Object.assign(new Error('Send JSON.'), { status: 400 });
    let f;
    if (step === 'page') { f = FD.parsePage(body.page); if (f.error) throw Object.assign(new Error('Page layout not recognised (' + f.error + '). Post the fields yourself with step=judgment.'), { status: 422 }); f.court = FD.courtCode(f.court_line, await courts()); }
    else if (step === 'judgment') f = { court: String(body.court || '').replace(/^kn/, '').toUpperCase(), date: FD.isoDate(body.date), case_no: body.case_no || '', bench: body.bench || '', parties: body.parties || '', citations: (Array.isArray(body.citations) ? body.citations : []).filter((c) => !FD.PUB.test(c)), text: String(body.text || ''), ref_note: String(body.ref_note || '') };
    else throw Object.assign(new Error('step: page | judgment | skip'), { status: 400 });
    if (!f.court) throw Object.assign(new Error('Court not recognised; post step=judgment with court code (SC, or the High Court code).'), { status: 422 });
    const text = String(f.text || '').split('\n').filter((l) => !FD.PUB.test(l)).join('\n').trim();
    if (text.length < 1500) throw Object.assign(new Error(`Judgment text too short (${text.length} characters). Check the page is the full judgment.`), { status: 422 });
    const meta = it.meta || {};
    const op = { kind: 'upsert_doc', source: { kind: 'desk', key: 'desk:' + it.id }, noted: { court: f.court, case_no: f.case_no || '', decided_on: f.date || '', parties: f.parties || it.title, bench: f.bench || '' }, text, text_source: 'desk' };
    const j = await ingest(op);
    FD.appendJsonl('marks.jsonl', { item: it.id, key: 'desk:' + it.id, subject: meta.subject || 'General', title: it.title, citations: f.citations || [], how: 'fetch desk' });
    FD.finish(it.id, 'stored', `sent to the engine (${text.length} chars)`, { court: f.court, date: f.date, op: (j.op_ids || [])[0], ref_note: (f.ref_note || '').slice(0, 60000) });
    return { ok: true, court: f.court, date: f.date, parties: f.parties, bench: f.bench, chars: text.length, citations: (f.citations || []).length, ref_note: (f.ref_note || '').length };
  }

  // ---- Acts, Bills, SEZ material: clear text only ----
  async function docText(it, step, body, buf, isPdf, part) {
    if (step === 'done') { const n = db.prepare('SELECT count(*) n, sum(chars) c FROM desk_texts WHERE item_id=?').get(it.id);
      if (!n.n) { FD.finish(it.id, 'skipped', (body && body.summary) || 'nothing posted'); return { ok: true, parts: 0, chars: 0 }; }
      const w = require('../lib/deskwire').onDone(it);                       // into the Bills / Acts / SEZ screens (owner 11.12.2026)
      return { ok: true, parts: n.n, chars: n.c || 0, wired: w.wired || false, convert: !!w.convert }; }
    if (step === 'convert') { require('../lib/deskwire').toConvert(it, (body && body.reason) || 'text not readable', (body && body.url) || ''); return { ok: true, queued: 'convert' }; }
    if (step === 'text') { if (!body || !body.text) throw Object.assign(new Error('Send {title, text}.'), { status: 400 }); const t = String(body.text).split('\n').filter((l) => !FD.PUB.test(l)).join('\n'); return { ok: true, part, chars: FD.putText(it.id, part, body.title || it.title, t, '') }; }
    if (step === 'pdf') {
      if (!isPdf) throw Object.assign(new Error('That is not a PDF.'), { status: 400 });
      const file = path.join(os.tmpdir(), 'desk-' + it.id + '-' + crypto.randomBytes(4).toString('hex') + '.pdf');
      try { fs.writeFileSync(file, buf); const t = (await run('pdftotext', ['-layout', file, '-'])) || ''; const pages = ((await run('pdfinfo', [file])) || '').match(/Pages:\s+(\d+)/);
        const chars = FD.putText(it.id, part, it.title, t, ''); return { ok: true, part, chars, pages: pages ? +pages[1] : null, scanned: chars < 200 * (pages ? +pages[1] : 1) * 0.2 };
      } finally { try { fs.rmSync(file, { force: true }); } catch (e) { /* */ } }   // the PDF is never kept
    }
    throw Object.assign(new Error('step: text | pdf | done | convert | skip'), { status: 400 });
  }

  // ---- cause lists: the session sends the court's list page, then each list PDF; only linked cases found are kept ----
  async function causelist(it, step, buf, isPdf, q) {
    const CL = require('./causelist'); const src = CL.sources().find((s) => s.key === it.meta.source);
    if (!src) throw Object.assign(new Error('Unknown court source.'), { status: 400 });
    const watch = CL.watchlist(); const w = watch.get(src.key) || new Map();
    if (step === 'index') {
      const today = CL.ymd(CL.istNow());
      const links = CL.listLinks(buf.toString('utf8'), src).filter((x) => !x.date || x.date >= today).slice(0, 80);
      const read = [];
      for (const x of links) {
        let row = db.prepare('SELECT * FROM cause_lists WHERE source=? AND ext_id=?').get(src.key, x.id);
        if (!row) { db.prepare('INSERT INTO cause_lists(source,ext_id,title,list_date,side,url,list_type) VALUES (?,?,?,?,?,?,?)').run(src.key, x.id, x.title, x.date, x.side, x.url, x.list_type); row = db.prepare('SELECT * FROM cause_lists WHERE source=? AND ext_id=?').get(src.key, x.id); }
        const bench = CL.benchOfList(src, row); if (![...w.keys()].some((k) => k.startsWith(bench + '|'))) continue;
        if (row.tries >= 6 && row.status !== 'done') continue;
        read.push({ lid: row.id, url: row.url, title: row.title, done: row.status === 'done' });
      }
      return { ok: true, watched: w.size, found_lists: links.length, read };
    }
    if (step === 'list') {
      const row = db.prepare('SELECT * FROM cause_lists WHERE id=? AND source=?').get(L.int(q.lid), src.key); if (!row) throw Object.assign(new Error('Unknown list.'), { status: 400 });
      if (!isPdf) { db.prepare("UPDATE cause_lists SET tries=tries+1, status='retry', note='not a PDF' WHERE id=?").run(row.id); throw Object.assign(new Error('That is not a PDF.'), { status: 400 }); }
      const hash = crypto.createHash('sha256').update(buf).digest('hex');
      if (row.hash === hash && row.status === 'done') return { ok: true, unchanged: true };
      const bench = CL.benchOfList(src, row), want = new Set([...w.keys()].filter((k) => k.startsWith(bench + '|')));
      const file = path.join(os.tmpdir(), 'desk-cl-' + row.id + '-' + crypto.randomBytes(4).toString('hex') + '.pdf');
      try {
        fs.writeFileSync(file, buf);
        const r = await CL.readList(file, bench, want, CL.advocates());
        if (r.chars < 30 * Math.max(1, r.pages)) { db.prepare("UPDATE cause_lists SET tries=tries+1, status='retry', note='no readable text (scanned?)', hash=?, pages=? WHERE id=?").run(hash, r.pages, row.id); return { ok: true, scanned: true, pages: r.pages }; }
        const n = CL.record(row, src, r.found, w); let poss = 0; if (r.possible.length) poss = CL.recordPossible(row, src, r.possible);
        db.prepare("UPDATE cause_lists SET status='done', chars=?, hits=?, tries=tries+1, note=NULL, hash=?, pages=?, patterns=?, fetched_at=datetime('now') WHERE id=?").run(r.chars, r.found.size, hash, r.pages, r.patterns, row.id);
        return { ok: true, pages: r.pages, found: r.found.size, new_hits: n, possible: poss };
      } finally { try { fs.rmSync(file, { force: true }); } catch (e) { /* */ } }   // the PDF and its text are never kept
    }
    if (step === 'done') { const main = /^21/.test(String(it.meta.slot || '')); try { CL.digest(main); } catch (e) { /* digest best-effort */ }
      try { // owner order 17.12.2026: the desk route records its own run, so the Super Admin screen and the 08:00 check show the real last run (the server-side fetch is off by design)
        const rd = db.prepare("SELECT count(*) n FROM cause_lists WHERE source=? AND fetched_at >= datetime('now','-3 hours')").get(src.key).n;
        AI.setS(0, 'cl_last', JSON.stringify({ at: new Date().toISOString(), why: 'fetch desk ' + (it.meta.slot || ''), via: 'desk', source: src.key, read: rd, watched: w.size, errors: [], canaries: [] }));
      } catch (e) { /* best-effort */ }
      FD.finish(it.id, 'done', 'read'); return { ok: true }; }
    throw Object.assign(new Error('step: index | list | done | skip'), { status: 400 });
  }

  // one cause-list item per court with linked cases, per run slot (21:00 / 23:00 / 06:30 IST)
  function planCauseLists() {
    let CL; try { CL = require('./causelist'); } catch (e) { return; }
    const n = CL.istNow(), day = CL.ymd(n), mins = n.getUTCHours() * 60 + n.getUTCMinutes();
    const slot = mins >= 23 * 60 - 30 ? '23:00' : mins >= 21 * 60 - 30 ? '21:00' : mins < 9 * 60 ? '06:30' : 'manual-' + String(n.getUTCHours()).padStart(2, '0');
    const watch = CL.watchlist();
    for (const s of CL.sources()) { const w = watch.get(s.key); if (w && w.size) FD.add('causelist', `${s.key}:${day}:${slot}`, `${s.name} cause lists (${day} ${slot})`, { source: s.key, index: s.index, slot, watched: w.size }, 20); }
  }

  // engine results back into the portal: headnote queue + private reference notes
  const tick = () => { try { FD.importSeeds(); FD.applyResolved(); require('../lib/deskwire').applyTextResults(); } catch (e) { console.error('fetchdesk', e.message); } };
  const t = setInterval(tick, 2 * 60 * 1000); t.unref && t.unref();
};
