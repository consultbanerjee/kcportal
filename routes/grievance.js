'use strict';
// Client chat + Grievance Redressal: every chat (client, auto-reply, staff) is recorded here.
const L = require('../lib');
const db = L.db;
db.exec("CREATE TABLE IF NOT EXISTS grievance_msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, client_id INTEGER NOT NULL, role TEXT NOT NULL, user_id INTEGER, body TEXT NOT NULL, auto INTEGER NOT NULL DEFAULT 0, intent TEXT, needs_human INTEGER NOT NULL DEFAULT 0, resolved INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')))");
db.exec("CREATE INDEX IF NOT EXISTS ix_grv ON grievance_msgs(tenant_id, client_id, id)");
const T = (req) => req.user.tenant_id;
const isClient = (u) => u.role === 'client';
const FREE_DAYS = 60;
const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const dmy = (d) => (d && d.length >= 10) ? d.slice(8, 10) + '-' + d.slice(5, 7) + '-' + d.slice(0, 4) : (d || '');
const ins = db.prepare("INSERT INTO grievance_msgs(tenant_id,client_id,role,user_id,body,auto,intent,needs_human) VALUES (?,?,?,?,?,?,?,?)");

function answer(tid, cid, text) {
  const q = String(text || '').toLowerCase();
  const has = (re) => re.test(q);
  const run = (sql, ...a) => db.prepare(sql).all(...a);
  const docs = (kw) => run("SELECT id,name FROM documents WHERE tenant_id=? AND client_id=? AND client_visible=1 AND (lower(name) LIKE ? OR lower(IFNULL(category,'')) LIKE ?) ORDER BY id DESC LIMIT 6", tid, cid, '%' + kw + '%', '%' + kw + '%');
  const ask = 'I have passed your question to the office. They will reply here.';
  if (has(/next date|next hearing|hearing date|listed|when is|date of/)) {
    const r = run("SELECT m.title,m.case_no,h.next_date FROM hearings h JOIN matters m ON m.id=h.matter_id WHERE h.tenant_id=? AND m.client_id=? AND m.status<>'deleted' AND h.next_date>=? ORDER BY h.next_date LIMIT 6", tid, cid, today());
    if (r.length) return { intent: 'next_date', body: 'Your next dates:\n' + r.map((x) => '- ' + x.title + (x.case_no ? ' (' + x.case_no + ')' : '') + ': ' + dmy(x.next_date)).join('\n') };
    return { intent: 'next_date', needs_human: 1, body: 'No upcoming date is recorded for your case yet. ' + ask };
  }
  if (has(/order|judg/)) {
    const d = docs('order').concat(docs('judg'));
    const h = run("SELECT m.title,h.hearing_date,h.outcome FROM hearings h JOIN matters m ON m.id=h.matter_id WHERE h.tenant_id=? AND m.client_id=? AND m.status<>'deleted' AND IFNULL(h.outcome,'')<>'' ORDER BY h.hearing_date DESC LIMIT 3", tid, cid);
    if (d.length || h.length) {
      let b = '';
      if (h.length) b += 'Latest outcome recorded:\n' + h.map((x) => '- ' + x.title + ' (' + dmy(x.hearing_date) + '): ' + x.outcome).join('\n') + '\n';
      if (d.length) b += 'Order copies available:\n' + d.map((x) => '- ' + x.name).join('\n') + '\nOpen them here: #/myfiles ';
      return { intent: 'order', body: b };
    }
    return { intent: 'order', needs_human: 1, body: 'No order is on file for you yet. ' + ask };
  }
  if (has(/copy|petition|reply|affidavit|plaint|written statement|application|notice|agreement|deed|document|file/)) {
    const kws = ['petition', 'reply', 'affidavit', 'plaint', 'written statement', 'application', 'notice', 'agreement', 'deed'];
    const kw = kws.find((k) => q.indexOf(k) >= 0);
    const d = kw ? docs(kw) : run("SELECT id,name FROM documents WHERE tenant_id=? AND client_id=? AND client_visible=1 ORDER BY id DESC LIMIT 6", tid, cid);
    if (d.length) return { intent: 'copy', body: 'These are available for you' + (kw ? ' (' + kw + ')' : '') + ':\n' + d.map((x) => '- ' + x.name).join('\n') + '\nDownload them from: #/myfiles ' };
    return { intent: 'copy', needs_human: 1, body: 'I could not find that document in your shared files. ' + ask };
  }
  if (has(/appointment|consult|meet|speak|schedule|book/)) {
    const used = run("SELECT start_at FROM appointments WHERE tenant_id=? AND client_id=? AND status<>'cancelled' AND start_at>=date('now','-" + FREE_DAYS + " days') ORDER BY start_at DESC LIMIT 1", tid, cid);
    if (!used.length) return { intent: 'appointment', body: 'You have one free consultation available for this 2-month period. Book a time here: #/book ' };
    return { intent: 'appointment', body: 'Your free consultation for this 2-month period was used on ' + dmy(String(used[0].start_at).slice(0, 10)) + '. Further consultations are payable; the fee is shown when you book and the meeting is confirmed after payment. Book here: #/book ' };
  }
  if (has(/status|stage|progress|what happened/)) {
    const r = run("SELECT title,case_no,stage,status FROM matters WHERE tenant_id=? AND client_id=? AND status<>'deleted' AND deleted_at IS NULL LIMIT 6", tid, cid);
    if (r.length) return { intent: 'status', body: 'Your cases:\n' + r.map((x) => '- ' + x.title + (x.case_no ? ' (' + x.case_no + ')' : '') + ': ' + (x.stage || x.status || 'open')).join('\n') };
  }
  if (has(/^(hi|hello|hey|namaste|thanks|thank you|ok|okay)/)) return { intent: 'smalltalk', body: 'Hello! You can ask me for your next hearing date, orders, copies of your petition or reply, or to book a consultation.' };
  return { intent: 'other', needs_human: 1, body: ask };
}

module.exports = function (app) {
  const staff = L.need('admin', 'advocate', 'staff');

  app.get('/api/chat/me', L.requireLogin, (req, res) => {
    if (!isClient(req.user)) return res.status(403).json({ error: 'Clients only.' });
    res.json(db.prepare("SELECT id,role,body,auto,created_at FROM grievance_msgs WHERE tenant_id=? AND client_id=? ORDER BY id").all(T(req), req.user.client_id));
  });

  app.post('/api/chat/me', L.requireLogin, (req, res) => {
    if (!isClient(req.user)) return res.status(403).json({ error: 'Clients only.' });
    const body = L.str(req.body.body, 2000);
    if (!L.must(res, body, 'Write a message.')) return;
    const tid = T(req), cid = req.user.client_id;
    const a = answer(tid, cid, body);
    ins.run(tid, cid, 'client', req.user.id, body, 0, a.intent, a.needs_human ? 1 : 0);
    ins.run(tid, cid, 'bot', null, a.body, 1, a.intent, 0);
    res.json({ ok: true });
  });

  app.get('/api/grievance', staff, (req, res) => {
    res.json(db.prepare("SELECT c.id AS client_id, c.name, MAX(g.created_at) AS last_at, COUNT(*) AS n, SUM(CASE WHEN g.needs_human=1 AND g.resolved=0 THEN 1 ELSE 0 END) AS open_n, MIN(CASE WHEN g.needs_human=1 AND g.resolved=0 THEN g.created_at END) AS oldest FROM grievance_msgs g JOIN clients c ON c.id=g.client_id WHERE g.tenant_id=? GROUP BY c.id ORDER BY open_n DESC, last_at DESC").all(T(req)));
  });

  app.get('/api/grievance/:cid', staff, (req, res) => {
    const cid = L.int(req.params.cid);
    const c = db.prepare("SELECT name FROM clients WHERE id=? AND tenant_id=?").get(cid, T(req));
    if (!c) return res.status(404).json({ error: 'Client not found.' });
    const rows = db.prepare("SELECT g.id,g.role,g.body,g.auto,g.needs_human,g.resolved,g.created_at,u.name AS staff_name FROM grievance_msgs g LEFT JOIN users u ON u.id=g.user_id AND g.role='staff' WHERE g.tenant_id=? AND g.client_id=? ORDER BY g.id").all(T(req), cid);
    res.json({ name: c.name, rows });
  });

  app.post('/api/grievance/:cid/reply', staff, (req, res) => {
    const cid = L.int(req.params.cid);
    const body = L.str(req.body.body, 3000);
    if (!L.must(res, body, 'Write a reply.')) return;
    if (!L.must(res, db.prepare("SELECT 1 FROM clients WHERE id=? AND tenant_id=?").get(cid, T(req)), 'Client not found.')) return;
    ins.run(T(req), cid, 'staff', req.user.id, body, 0, 'staff_reply', 0);
    db.prepare("UPDATE grievance_msgs SET resolved=1 WHERE tenant_id=? AND client_id=? AND needs_human=1 AND resolved=0").run(T(req), cid);
    res.json({ ok: true });
  });

  app.post('/api/grievance/:cid/resolve', staff, (req, res) => {
    db.prepare("UPDATE grievance_msgs SET resolved=1 WHERE tenant_id=? AND client_id=? AND needs_human=1 AND resolved=0").run(T(req), L.int(req.params.cid));
    res.json({ ok: true });
  });
};
module.exports.answer = answer;
