'use strict';
// Hands-free voice answers: today's cause list and a short case summary, read out by the browser.
const L = require('../lib');
const db = L.db;
const T = (req) => req.user.tenant_id;
const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const say = (d) => { const p = String(d || '').split('-'); return p.length === 3 ? p[2] + '-' + p[1] + '-' + p[0] : 'not fixed'; };
module.exports = function (app) {
  app.get('/api/voice/causelist', L.office, (req, res) => {
    const t = T(req), d = today(), f = app.locals.teamSql ? app.locals.teamSql(req) : { sql: '', args: [] };
    const rows = db.prepare('SELECT DISTINCT m.id, m.title, m.forum, m.case_no, h.purpose FROM hearings h JOIN matters m ON m.id=h.matter_id WHERE h.tenant_id=? AND m.deleted_at IS NULL AND (h.hearing_date=? OR h.next_date=?)' + f.sql + ' ORDER BY m.forum, m.title LIMIT 40').all(t, d, d, ...f.args);
    if (!rows.length) return res.json({ text: 'You have no hearings listed for today.', rows: [] });
    const text = 'You have ' + rows.length + ' hearing' + (rows.length > 1 ? 's' : '') + ' today. ' + rows.map((r, i) => (i + 1) + '. ' + r.title + (r.forum ? ', ' + r.forum : '') + (r.case_no ? ', case number ' + r.case_no : '') + (r.purpose ? ', for ' + r.purpose : '') + '.').join(' ');
    res.json({ text: text, rows: rows });
  });
  app.get('/api/voice/summary', L.office, (req, res) => {
    const t = T(req), q = L.str(req.query.q, 80).trim(), f = app.locals.teamSql ? app.locals.teamSql(req) : { sql: '', args: [] };
    if (!L.must(res, q.length >= 2, 'Say the client or case name.')) return;
    const like = '%' + q.replace(/[%_]/g, '') + '%';
    const ms = db.prepare('SELECT m.* FROM matters m LEFT JOIN clients c ON c.id=m.client_id WHERE m.tenant_id=? AND m.deleted_at IS NULL AND (c.name LIKE ? OR m.title LIKE ? OR m.case_no LIKE ? OR m.file_no LIKE ? OR m.opposite_party LIKE ?)' + f.sql + ' ORDER BY m.id DESC LIMIT 3').all(t, like, like, like, like, like, ...f.args);
    if (!ms.length) return res.json({ text: 'I could not find a client or case matching ' + q + '.' });
    const parts = ms.map((m) => {
      const h = db.prepare('SELECT hearing_date, outcome, next_date FROM hearings WHERE matter_id=? AND tenant_id=? ORDER BY COALESCE(hearing_date, created_at) DESC, id DESC LIMIT 1').get(m.id, t);
      const nx = db.prepare('SELECT MIN(next_date) d FROM hearings WHERE matter_id=? AND tenant_id=? AND next_date>=?').get(m.id, t, today());
      return m.title + (m.forum ? ' before ' + m.forum : '') + (m.case_no ? ', case number ' + m.case_no : '') + (m.stage ? ', stage ' + m.stage : '') + '. Next date: ' + say(nx && nx.d) + '.' + (h && h.outcome ? ' Last order: ' + String(h.outcome).slice(0, 200) + '.' : '') + (m.summary ? ' ' + String(m.summary).slice(0, 300) : '');
    });
    res.json({ text: (ms.length > 1 ? 'I found ' + ms.length + ' matters. ' : '') + parts.join(' Next matter. ') });
  });
};
