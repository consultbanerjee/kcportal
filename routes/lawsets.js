'use strict';
// LAW SETS (Books, every firm; owner 11.12.2026): an Act with its Rules, Schedules, notifications, orders and circulars,
// kept as clear text in Vakpati's own store (routes/lawset_<id>.json, one file per set) and shown / printed in Vakpati's
// own format. No PDFs are kept or served from any source, and no source or publisher names are shown.
const fs = require('fs');
const path = require('path');
const L = require('../lib');
const SETS = {};
for (const f of fs.readdirSync(__dirname).filter((x) => /^lawset_[a-z0-9]+\.json$/.test(x))) {
  try { const j = JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8')); SETS[j.id] = j; } catch (e) { console.error('lawset ' + f + ': ' + e.message); }
}
// texts fetched later through the Fetch Desk are merged in at read time (lib/deskwire.js, owner 11.12.2026)
const withAdds = (s) => { try { return require('../lib/deskwire').merged(s); } catch (e) { return s; } };
const pub = (s) => { const o = { ...withAdds(s) }; delete o.verify; return o; }; // verification records stay on the server
const counts = (s) => ({ sections: (s.act && s.act.chapters || []).reduce((a, c) => a + c.sections.length, 0), rules: (s.rules && s.rules.rules || []).length,
  schedules: (s.rules && s.rules.schedules || []).filter((x) => !x.label).length + (s.act && s.act.schedule ? 1 : 0) + ((s.act && s.act.schedules_extra) || []).length, forms: (s.rules && s.rules.schedules || []).filter((x) => x.label).length, notifications: (s.notifications || []).length, circulars: (s.circulars || []).length, lists: (s.lists || []).reduce((a, l) => a + l.rows.length, 0) });
const clean = (t) => String(t || '').replace(/\[\^\d+\]/g, '');
function search(s, q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8); if (!words.length) return [];
  const hit = (t) => { const x = clean(t).toLowerCase(); return words.every((w) => x.includes(w)); };
  const snip = (t) => { const x = clean(t), i = Math.max(0, x.toLowerCase().indexOf(words[0]) - 80); return (i ? '…' : '') + x.slice(i, i + 260) + (x.length > i + 260 ? '…' : ''); };
  const out = [];
  for (const c of (s.act && s.act.chapters) || []) for (const x of c.sections) { const all = x.heading + ' ' + x.paras.map((p) => p.t).join(' ');
    if (hit(all)) out.push({ where: 'act', ref: 'Section ' + x.no, title: x.heading, no: x.no, snip: snip(hit(x.heading) ? x.paras.map((p) => p.t).join(' ') : x.paras.map((p) => p.t).find(hit) || all) }); }
  if (s.act && s.act.schedule && hit(s.act.schedule.rows.flat().join(' '))) out.push({ where: 'act', ref: 'The Schedule', title: 'Penalties', no: 'sch', snip: snip(s.act.schedule.rows.map((r) => r.join(' ')).find(hit) || '') });
  for (const r of (s.rules && s.rules.rules) || []) { const all = r.heading + ' ' + r.paras.map((p) => p.t).join(' ');
    if (hit(all)) out.push({ where: 'rules', ref: 'Rule ' + r.no, title: r.heading, no: r.no, snip: snip(r.paras.map((p) => p.t).find(hit) || all) }); }
  for (const x of (s.rules && s.rules.schedules) || []) { const all = [x.caption || '', ...(x.paras || []).map((p) => p.t), ...(x.tables || []).flatMap((t) => t.table.rows.flat())].join(' ');
    if (hit(all)) out.push({ where: 'rules', ref: x.title.charAt(0) + x.title.slice(1).toLowerCase(), title: x.caption || '', no: 'S' + x.no, snip: snip(all) }); }
  for (const n of s.notifications || []) { const all = [n.number, n.subject, n.effect, ...(n.text || [])].join(' ');
    if (hit(all)) out.push({ where: 'notifications', ref: n.number, title: n.subject, no: n.id, snip: snip((n.text || []).find(hit) || n.subject) }); }
  for (const [i, x] of ((s.act && s.act.schedules_extra) || []).entries()) { const all = x.paras.map((p) => p.t).join(' ');
    if (hit(all)) out.push({ where: 'act', ref: x.title.charAt(0) + x.title.slice(1).toLowerCase(), title: x.caption || '', no: 'sx' + i, snip: snip(x.paras.map((p) => p.t).find(hit) || all) }); }
  for (const l of s.lists || []) for (const r of l.rows) { const all = r.join(' '); if (hit(all)) out.push({ where: 'lists', ref: l.title, title: r[1] + ' — ' + r[2], no: '', snip: r.join(' | ') }); }
  for (const d of s.docs || []) { const all = d.paras.map((p) => p.t).join(' '); if (hit(all)) out.push({ where: 'docs', ref: d.title, title: d.kind, no: '', snip: snip(d.paras.map((p) => p.t).find(hit) || all) }); }
  for (const c of s.circulars || []) { const all = [c.number, c.subject, c.status, ...(c.text || [])].join(' ');
    if (hit(all)) out.push({ where: 'circulars', ref: c.number, title: c.subject, no: c.id, snip: snip((c.text || []).find(hit) || c.status || c.subject) }); }
  return out.slice(0, 200);
}
module.exports = (app) => {
  const gate = L.need('admin', 'advocate', 'staff');
  app.get('/api/lawsets', gate, (req, res) => res.json({ sets: Object.values(SETS).map((s) => ({ id: s.id, title: s.title, short: s.short, category: s.category, as_on: s.as_on, counts: counts(withAdds(s)) })) }));
  app.get('/api/lawsets/:id', gate, (req, res) => { const s = SETS[req.params.id]; if (!s) return res.status(404).json({ error: 'Not found.' }); res.json(pub(s)); });
  app.get('/api/lawsets/:id/search', gate, (req, res) => { const s = SETS[req.params.id]; if (!s) return res.status(404).json({ error: 'Not found.' });
    res.json({ results: search(withAdds(s), String(req.query.q || '').slice(0, 120)) }); });
  // PDF in the house format; ?part=act|rules|notifications|all, size 10-14, lh 1-2, print=1 to open inline
  app.get('/api/lawsets/:id/pdf', gate, async (req, res) => {
    const s = SETS[req.params.id]; if (!s) return res.status(404).json({ error: 'Not found.' });
    try {
      const q = req.query || {}, part = ['act', 'rules', 'notifications', 'all'].includes(q.part) ? q.part : 'all';
      const firm = (L.db.prepare("SELECT name FROM tenants WHERE id=? AND kind='firm'").get(req.user.tenant_id) || {}).name || '';
      const buf = await require('../lib/lawsetpdf').build(withAdds(s), { part, size: +q.size || 12, lh: +q.lh || 1.42, firm });
      const name = (s.short + ' ' + ({ act: 'Act', rules: 'Rules', notifications: 'Notifications', all: 'Act Rules Notifications' }[part])).replace(/[^\w .-]/g, '_');
      res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `${q.print === '1' ? 'inline' : 'attachment'}; filename="${name}.pdf"`, 'Cache-Control': 'no-store' });
      res.end(buf);
    } catch (e) { res.status(500).json({ error: 'Could not make the PDF.' }); }
  });
};
