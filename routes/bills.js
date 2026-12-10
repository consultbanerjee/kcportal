'use strict';
// BILLS (Books, every firm; owner 11.12.2026): every Bill in Parliament, newest first, with status and dates, linked to the
// Central Act it amends or became; text by clause with the Statement of Objects and Reasons and memoranda. The bills are
// kept by the judgment engine (VLengine, bills.sqlite); the portal stores nothing and reads the engine over HTTP.
const L = require('../lib');
const { db } = L;
const BASE = () => String(process.env.KC_ENGINE_URL || process.env.ENGINE_URL || 'http://vlengine:3210').replace(/\/+$/, '');
async function engine(path, qs) {
  const u = BASE() + path + (qs ? '?' + new URLSearchParams(qs).toString() : '');
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 10000);
  try {
    const r = await fetch(u, { signal: ac.signal, headers: { accept: 'application/json', 'x-api-key': process.env.KC_ENGINE_TOKEN || process.env.ENGINE_TOKEN || process.env.KC_API_KEY || '' } });
    if (r.status === 404) { const e = new Error('Not found.'); e.status = 404; throw e; }
    if (!r.ok) { const e = new Error('The Bills database answered ' + r.status + '.'); e.status = 502; throw e; }
    return await r.json();
  } catch (e) { if (e.status) throw e; const x = new Error('The Bills database is not reachable right now. Please try again shortly.'); x.status = 503; throw x; }
  finally { clearTimeout(t); }
}
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? `${+m[3]} ${MON[+m[2] - 1]} ${m[1]}` : ''; };
const titleCase = (s) => String(s || '').toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\b(Of|And|The|For|In|On|To|By|With|Or)\b/g, (w) => w.toLowerCase()).replace(/^./, (c) => c.toUpperCase());
const pick = (q, k, n) => String(q[k] || '').trim().slice(0, n || 80);

module.exports = (app) => {
  const gate = L.need('admin', 'advocate', 'staff');
  const W = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.message || 'Could not load the Bills.' }); } };
  // list: search by name (or full text), filters house / status / year / type; newest first
  app.get('/api/bills', gate, W(async (req, res) => {
    const q = req.query || {};
    const j = await engine('/v2/bills', { q: pick(q, 'q', 120), full: q.full === '1' ? '1' : '', house: pick(q, 'house', 30), status: pick(q, 'status', 40), year: (/^\d{4}$/.test(q.year || '') ? q.year : ''),
      type: pick(q, 'type', 30), act: (/^\d{1,7}$/.test(q.act || '') ? q.act : ''), limit: Math.min(100, +q.limit || 50), offset: Math.max(0, +q.offset || 0), facets: q.facets === '1' ? '1' : '' });
    res.json({ total: j.total || 0, ready: j.ready !== false, facets: j.facets || null, bills: (j.bills || []).map((b) => ({ id: b.id, no: b.bill_no, year: b.year, title: titleCase(b.title), house: b.house, type: b.bill_type, category: b.category,
      ministry: titleCase(b.ministry), introduced: b.introduced_on, passed_ls: b.passed_ls, passed_rs: b.passed_rs, assented: b.assented_on, act_no: String(b.act_no || '').trim(), act_year: b.act_year, status: b.status,
      amends_act: b.amends_act_id, became_act: b.became_act_id, text: b.text_quality === 'ok' || b.text_quality === 'no-clauses' })) });
  }));
  // one Bill: details and its parts (clauses, Statement of Objects and Reasons, memoranda)
  app.get('/api/bills/:id', gate, W(async (req, res) => {
    const b = await engine('/v2/bill/' + (parseInt(req.params.id, 10) || 0));
    res.json({ bill: Object.assign({}, b, { title: titleCase(b.title), ministry: titleCase(b.ministry), parts: undefined, text: b.text ? { version: b.text.version, clauses: b.text.clauses, sor: b.text.has_sor, fm: b.text.has_fm, mdl: b.text.has_mdl, fetched: b.text.fetched_at } : null }),
      parts: b.parts || [] });
  }));
  // print view in the house format: firm name top right in colour, everything else black; size / line gap options
  app.get('/api/bills/:id/print', gate, W(async (req, res) => {
    const b = await engine('/v2/bill/' + (parseInt(req.params.id, 10) || 0));
    const size = Math.min(14, Math.max(10, +req.query.size || 12)), lh = [1.15, 1.42, 1.5, 2].includes(+req.query.lh) ? +req.query.lh : 1.42;
    const firm = ((db.prepare("SELECT name FROM tenants WHERE id=? AND kind='firm'").get(req.user.tenant_id) || {}).name || '').toUpperCase();
    const rows = [['Bill No.', b.bill_no ? b.bill_no + ' of ' + (b.year || '') : ''], ['Introduced in', b.house], ['Date of introduction', longDate(b.introduced_on)], ['Ministry', titleCase(b.ministry)],
      ['Type', [b.bill_type, b.category].filter(Boolean).join(' - ')], ['Passed by Lok Sabha', longDate(b.passed_ls)], ['Passed by Rajya Sabha', longDate(b.passed_rs)], ['Assent', longDate(b.assented_on)],
      ['Act', b.act_no ? 'Act No. ' + b.act_no + ' of ' + (b.act_year || '') : ''], ['Status', b.status], ['Text', b.text ? b.text.version : 'Not yet available']].filter((r) => r[1]);
    const P = (b.parts || []).map((p) => p.kind === 'clause' ? `<div class="cl"><span class="no">${esc(p.no)}.</span> ${esc(p.body.replace(/^\d{1,3}[A-Z]?\.\s*/, ''))}</div>`
      : p.kind === 'preamble' ? `<div class="pre">${esc(p.body)}</div>` : `<h2>${esc(p.heading || '')}</h2><div class="blk">${esc(p.body.replace(/^[^\n]*\n/, ''))}</div>`).join('');
    res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(titleCase(b.title))}</title><style>
@page{size:A4;margin:22mm 20mm 20mm 25mm}body{font-family:"Times New Roman",Times,serif;font-size:${size}pt;line-height:${lh};color:#000;margin:0}
.firm{text-align:right;color:#0f3378;font-weight:bold;font-size:10pt;letter-spacing:.04em}h1{text-align:center;font-size:${size + 3}pt;margin:.6em 0 .2em}
.sub{text-align:center;font-style:italic;margin-bottom:1em}table{border-collapse:collapse;width:100%;margin:.6em 0 1em;font-size:${size - 1}pt}td{border:1px solid #000;padding:3px 6px;vertical-align:top}td:first-child{width:30%;font-weight:bold}
h2{font-size:${size}pt;text-transform:uppercase;border-bottom:1px solid #000;margin:1.2em 0 .4em}.cl{margin:0 0 .5em;text-align:justify;white-space:pre-wrap}.no{font-weight:bold}.pre,.blk{white-space:pre-wrap;text-align:justify}
.foot{margin-top:2em;border-top:1px solid #000;font-size:9pt;display:flex;justify-content:space-between}@media screen{body{max-width:820px;margin:1.5em auto;padding:0 1em}}
</style></head><body><div class="firm">${esc(firm)}</div><h1>${esc(titleCase(b.title))}</h1><div class="sub">A Bill${b.house ? ' introduced in ' + esc(b.house) : ''}</div>
<table>${rows.map((r) => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join('')}</table>
${P ? '<h2>Text of the Bill</h2>' + P : '<p><i>The text of this Bill is being prepared.</i></p>'}
<div class="foot"><span>Vakpati</span><span>Ref. BILL ${esc(b.bill_no || '')}/${esc(b.year || '')} (${esc((b.house || '').replace(/[^A-Z]/g, ''))})</span></div>
</body></html>`);
  }));
};
