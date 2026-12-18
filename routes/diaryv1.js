'use strict';
// Case Diary API, version 1 (release 78a). Read-only. The website uses it now; the Android app will use the same endpoints later.
// Rules: additive changes only inside v1; the server decides next date, flags and permissions, the screen only draws them.
// Envelope: { ok, data, meta:{ server_time, cursor } }. Dates are YYYY-MM-DD in IST.
const L = require('../lib');
const { db } = L;
const ND = require('../lib/nextdate');

const istNow = () => new Date(Date.now() + 5.5 * 3600000);
const today = () => istNow().toISOString().slice(0, 10);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const addDays = (d, n) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
const isDisposed = (m) => /dispos|closed|decided/i.test(String(m.stage || '') + ' ' + String(m.status || ''));
const ok = (res, data, extra) => res.json({ ok: true, data, meta: Object.assign({ server_time: istNow().toISOString().replace('Z', '+05:30') }, extra || {}) });

module.exports = (app) => {
  const scope = (req) => (app.locals.teamSql ? app.locals.teamSql(req) : { sql: '', args: [] });

  // one case in the shape the app and the website both use
  const shape = (m, t0, ctx) => {
    const hearings = ctx.hearings.get(m.id) || [];
    const next = ND.resolve({ today: t0, hearings, hit: ctx.hits.get(m.id), ecourt: ctx.ec.get(m.id) });
    const last = hearings.slice().sort((a, b) => String(b.hearing_date).localeCompare(String(a.hearing_date)))[0] || null;
    const disposed = isDisposed(m);
    const diff = next.date ? Math.round((new Date(next.date + 'T00:00:00Z') - new Date(t0 + 'T00:00:00Z')) / 864e5) : null;
    const lastDate = last && last.hearing_date;
    const dates = [next.date, next.conflict && next.conflict.date, next.listing && next.listing.date].filter(Boolean);   // any trusted date counts for today / this week
    return {
      id: m.id, matter_id: m.id, file_no: m.file_no, title: m.title, case_no: m.case_no || null, forum: m.forum || null, stage: m.stage || null,
      status: m.status, client: { id: m.client_id, name: m.client_name || null },
      next: { date: next.date, purpose: next.purpose, source: next.source, label: next.label, confidence: next.confidence, verified_at: next.verified_at, locked: next.locked, conflict: next.conflict, days: diff },
      listing: next.listing,
      last_hearing: last ? { date: last.hearing_date, purpose: last.purpose || null, outcome: last.outcome || null } : null,
      flags: { disposed, no_date: !next.date && !disposed, overdue: !disposed && !next.date && !!lastDate && lastDate < t0, today: dates.some((x) => x === t0), week: dates.some((x) => x >= t0 && x <= addDays(t0, 7)), has_conflict: !!next.conflict },
    };
  };

  // load everything the shape needs for a set of matters in four queries (no per-case queries)
  const context = (t, ids, t0) => {
    const ctx = { hearings: new Map(), hits: new Map(), ec: new Map() };
    if (!ids.length) return ctx;
    const ph = ids.map(() => '?').join(',');
    for (const h of db.prepare(`SELECT id, matter_id, hearing_date, purpose, outcome, next_date, source, created_at FROM hearings WHERE tenant_id=? AND matter_id IN (${ph})`).all(t, ...ids)) {
      (ctx.hearings.get(h.matter_id) || ctx.hearings.set(h.matter_id, []).get(h.matter_id)).push(h);
    }
    try {
      for (const h of db.prepare(`SELECT matter_id, list_date, court_no, item_no, bench, list_type, stage, connected, created_at FROM cause_hits WHERE tenant_id=? AND list_date>=? AND matter_id IN (${ph}) ORDER BY list_date ASC, id DESC`).all(t, t0, ...ids)) {
        if (!ctx.hits.has(h.matter_id)) ctx.hits.set(h.matter_id, h);
      }
    } catch (e) { /* cause list tables not present yet */ }
    try {
      for (const e of db.prepare(`SELECT matter_id, next_date, status, fetched_at FROM matter_ecourt WHERE tenant_id=? AND matter_id IN (${ph})`).all(t, ...ids)) ctx.ec.set(e.matter_id, e);
    } catch (e) { /* court data tables not present yet */ }
    return ctx;
  };

  const load = (req, extraSql, extraArgs, limit) => {
    const t = req.user.tenant_id, f = scope(req);
    const rows = db.prepare(`SELECT m.id, m.file_no, m.title, m.forum, m.case_no, m.stage, m.status, m.client_id, c.name AS client_name
      FROM matters m JOIN clients c ON c.id=m.client_id
      WHERE m.tenant_id=? AND m.status<>'deleted'${extraSql || ''}${f.sql} ORDER BY m.id DESC LIMIT ${Math.max(1, Math.min(3000, limit || 3000))}`).all(t, ...(extraArgs || []), ...f.args);
    const t0 = today(), ctx = context(t, rows.map((r) => r.id), t0);
    return { t0, cases: rows.map((m) => shape(m, t0, ctx)) };
  };

  // GET /api/v1/diary/cases?filter=today|week|overdue|nodate|disposed|conflict&forum=&q=&cursor=&limit=
  app.get('/api/v1/diary/cases', L.office, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase().slice(0, 80), forum = String(req.query.forum || '').slice(0, 80), filter = String(req.query.filter || '');
    const lim = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 100)), off = Math.max(0, parseInt(req.query.cursor, 10) || 0);
    let { cases } = load(req);
    cases = cases.filter((c) => {
      if (forum && c.forum !== forum) return false;
      if (q && !((c.title || '') + ' ' + (c.file_no || '') + ' ' + (c.case_no || '') + ' ' + (c.client.name || '') + ' ' + (c.forum || '')).toLowerCase().includes(q)) return false;
      if (filter === 'today') return c.flags.today;
      if (filter === 'week') return c.flags.week;
      if (filter === 'overdue') return c.flags.overdue;
      if (filter === 'nodate') return c.flags.no_date;
      if (filter === 'disposed') return c.flags.disposed;
      if (filter === 'conflict') return c.flags.has_conflict;
      return !c.flags.disposed;
    });
    cases.sort((a, b) => String(a.next.date || '9999').localeCompare(String(b.next.date || '9999')) || a.id - b.id);
    const page = cases.slice(off, off + lim);
    ok(res, page, { total: cases.length, cursor: off + lim < cases.length ? String(off + lim) : null });
  });

  // GET /api/v1/diary/cases/:id
  app.get('/api/v1/diary/cases/:id', L.office, (req, res) => {
    const id = parseInt(req.params.id, 10); if (!id) return res.status(400).json({ ok: false, error: 'Invalid case.' });
    const { cases } = load(req, ' AND m.id=?', [id], 1);
    if (!cases.length) return res.status(404).json({ ok: false, error: 'Case not found.' });
    ok(res, cases[0]);
  });

  // GET /api/v1/diary/agenda?date=YYYY-MM-DD   (default today): the cases listed on that day, with room, item, bench
  app.get('/api/v1/diary/agenda', L.office, (req, res) => {
    const date = isDate(req.query.date) ? String(req.query.date) : today();
    const t = req.user.tenant_id, f = scope(req);
    const rows = db.prepare(`SELECT m.id, m.file_no, m.title, m.forum, m.case_no, m.stage, m.status, m.client_id, c.name AS client_name FROM matters m JOIN clients c ON c.id=m.client_id WHERE m.tenant_id=? AND m.status<>'deleted'${f.sql} ORDER BY m.id DESC LIMIT 3000`).all(t, ...f.args);
    const ctx = context(t, rows.map((r) => r.id), date);
    const out = [];
    for (const m of rows) { const c = shape(m, date, ctx); if (c.flags.disposed) continue; if ([c.next.date, c.next.conflict && c.next.conflict.date, c.listing && c.listing.date].includes(date)) out.push(c); }
    out.sort((a, b) => (parseInt(a.listing && a.listing.room, 10) || 9999) - (parseInt(b.listing && b.listing.room, 10) || 9999) || (parseInt(a.listing && a.listing.item, 10) || 9999) - (parseInt(b.listing && b.listing.item, 10) || 9999));
    ok(res, out, { date, count: out.length, tomorrow: addDays(date, 1) });
  });
};
