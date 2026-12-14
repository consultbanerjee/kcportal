'use strict';
// Hearing board: every open case grouped by its next hearing date (Mercury-style listing view).
const L = require('../lib');
const { db } = L;
module.exports = (app) => {
  app.get('/api/hearings/board', L.office, (req, res) => {
    const f = app.locals.teamSql ? app.locals.teamSql(req) : { sql: '', args: [] };   // 7-tab release: a restricted advocate sees only allotted cases
    const rows = db.prepare("SELECT m.id, m.file_no, m.title, m.forum, m.case_no, m.stage, c.name AS client, (SELECT h.next_date FROM hearings h WHERE h.matter_id=m.id AND h.next_date IS NOT NULL AND h.next_date<>'' ORDER BY h.hearing_date DESC, h.id DESC LIMIT 1) AS next_date, (SELECT h.purpose FROM hearings h WHERE h.matter_id=m.id ORDER BY h.hearing_date DESC, h.id DESC LIMIT 1) AS purpose FROM matters m LEFT JOIN clients c ON c.id=m.client_id WHERE m.tenant_id=? AND m.status='open'" + f.sql + " LIMIT 3000").all(req.user.tenant_id, ...f.args);
    res.json(rows);
  });
};
