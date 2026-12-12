'use strict';
// Mercury-gap features (12.12.2026), same for every firm:
//  - notification bell (hearing tomorrow, case listed in a cause list) with mark-all-read
//  - personal settings: evening agenda e-mail, which notifications to receive
//  - calendar subscription link (works in Google Calendar, Outlook, Apple Calendar): private link per user, listing upcoming hearings
//  - two custom fields per case (names set by the firm Admin)
//  - bulk close of selected cases
// Nothing here stores anything new from outside; it reads the hearings and cause-list entries the portal already holds.
const crypto = require('crypto');
const L = require('../lib');
const AI = require('../aicore');
const { db, audit } = L;

db.exec(`
CREATE TABLE IF NOT EXISTS notif (id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, user_id INTEGER NOT NULL, kind TEXT, title TEXT NOT NULL, body TEXT, link TEXT, dedupe TEXT NOT NULL, read_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id, dedupe));
CREATE INDEX IF NOT EXISTS ix_notif_user ON notif(user_id, read_at, id);
CREATE TABLE IF NOT EXISTS ics_tokens (user_id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, token TEXT NOT NULL UNIQUE, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
`);
try { db.exec('ALTER TABLE matters ADD COLUMN cf1 TEXT'); } catch (e) { /* already there */ }
try { db.exec('ALTER TABLE matters ADD COLUMN cf2 TEXT'); } catch (e) { /* already there */ }

const T = (req) => req.user.tenant_id;
const istNow = () => new Date(Date.now() + 5.5 * 3600e3);
const istDate = (plus = 0) => new Date(istNow().getTime() + plus * 86400e3).toISOString().slice(0, 10);
const UP = (uid, k) => 'up:' + uid + ':' + k;
const getP = (t, uid, k, d = '') => AI.getS(t, UP(uid, k), d);
const prefs = (t, uid) => ({ agenda_email: getP(t, uid, 'agenda_email') === '1', notif_hearing: getP(t, uid, 'notif_hearing', '1') === '1', notif_causelist: getP(t, uid, 'notif_causelist', '1') === '1' });
const cfNames = (t) => ({ cf1: AI.getS(t, 'cf1_name', ''), cf2: AI.getS(t, 'cf2_name', '') });
const base = () => process.env.PUBLIC_URL || 'https://app.vakpatilabs.com';

// cases a user may see: Admin sees all of the firm's open cases; others see the cases allotted to them
const visSql = (u) => (u.role === 'admin' ? { sql: '', args: [] } : { sql: ' AND m.assigned_to=?', args: [u.id] });

// upcoming dates: the next date on the latest hearing record of each open case, and cause-list entries
function upcoming(u, from, to) {
  const v = visSql(u), out = [];
  const rows = db.prepare(`SELECT m.id, m.title, m.case_no, m.file_no, m.forum, m.labels,
      CASE WHEN COALESCE(h.next_date,'')<>'' THEN h.next_date ELSE h.hearing_date END d, h.purpose
    FROM matters m JOIN hearings h ON h.id=(SELECT id FROM hearings WHERE matter_id=m.id ORDER BY hearing_date DESC, id DESC LIMIT 1)
    WHERE m.tenant_id=? AND m.status='open'${v.sql}`).all(u.tenant_id, ...v.args);
  for (const r of rows) if (r.d >= from && r.d <= to) out.push({ matter_id: r.id, title: r.title, case_no: r.case_no || r.file_no || '', forum: r.forum || '', date: r.d, purpose: r.purpose || '', court_no: '' });
  const hits = db.prepare(`SELECT h.matter_id, h.list_date, h.court_no, h.item_no, m.title, m.case_no, m.file_no, m.forum FROM cause_hits h JOIN matters m ON m.id=h.matter_id
    WHERE h.tenant_id=? AND h.list_date>=? AND h.list_date<=? AND m.status='open'${v.sql}`).all(u.tenant_id, from, to, ...v.args);
  for (const h of hits) {
    const ex = out.find((o) => o.matter_id === h.matter_id && o.date === h.list_date);
    if (ex) { ex.court_no = h.court_no || ''; ex.item_no = h.item_no || ''; } else out.push({ matter_id: h.matter_id, title: h.title, case_no: h.case_no || h.file_no || '', forum: h.forum || '', date: h.list_date, purpose: 'Listed in cause list', court_no: h.court_no || '', item_no: h.item_no || '' });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || String(a.title).localeCompare(String(b.title)));
}

const ics = (s) => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
function icsFor(u) {
  const from = istDate(-30), to = istDate(400), ev = upcoming(u, from, to);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vakpati//Hearings//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Vakpati hearings', 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H'];
  for (const e of ev) {
    const d = e.date.replace(/-/g, ''), nd = new Date(new Date(e.date + 'T00:00:00Z').getTime() + 86400e3).toISOString().slice(0, 10).replace(/-/g, '');
    lines.push('BEGIN:VEVENT', 'UID:h-' + e.matter_id + '-' + d + '@vakpatilabs.com', 'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z', 'DTSTART;VALUE=DATE:' + d, 'DTEND;VALUE=DATE:' + nd,
      'SUMMARY:' + ics((e.case_no ? e.case_no + ' ' : '') + e.title), 'DESCRIPTION:' + ics([e.forum, e.court_no ? 'Court ' + e.court_no : '', e.item_no ? 'Item ' + e.item_no : '', e.purpose].filter(Boolean).join(' | ')), 'URL:' + base() + '/#/workspace/' + e.matter_id, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

function agendaText(u, date) {
  const ev = upcoming(u, date, date);
  if (!ev.length) return '';
  const fd = new Date(date + 'T00:00:00Z').toUTCString().slice(0, 16);
  return 'Your cases for ' + fd + ' (' + ev.length + ')\n\n' + ev.map((e, i) => (i + 1) + '. ' + (e.case_no ? e.case_no + ' - ' : '') + e.title + '\n   ' + [e.forum, e.court_no ? 'Court ' + e.court_no : '', e.item_no ? 'Item ' + e.item_no : '', e.purpose].filter(Boolean).join(' | ')).join('\n') + '\n\nOpen Vakpati: ' + base() + '/#/workspace\n';
}

function notify(u, kind, title, body, link, dedupe) {
  try { db.prepare('INSERT OR IGNORE INTO notif(tenant_id,user_id,kind,title,body,link,dedupe) VALUES (?,?,?,?,?,?,?)').run(u.tenant_id, u.id, kind, title, body || '', link || '', dedupe); } catch (e) { /* best effort */ }
}

let busy = false;
async function tick() {
  if (busy) return; busy = true;
  try {
    const users = db.prepare("SELECT id, tenant_id, email, name, role FROM users WHERE active=1 AND role IN ('admin','advocate','staff')").all();
    const tomorrow = istDate(1), today = istDate();
    for (const u of users) {
      const p = prefs(u.tenant_id, u.id);
      if (p.notif_hearing) for (const e of upcoming(u, today, tomorrow)) if (e.date === tomorrow || e.date === today) notify(u, 'hearing', (e.date === today ? 'Today: ' : 'Tomorrow: ') + (e.case_no ? e.case_no + ' ' : '') + e.title, [e.forum, e.court_no ? 'Court ' + e.court_no : '', e.purpose].filter(Boolean).join(' | '), '#/workspace/' + e.matter_id, 'h:' + e.matter_id + ':' + e.date);
      if (p.notif_causelist) for (const e of upcoming(u, today, istDate(7))) if (e.purpose === 'Listed in cause list') notify(u, 'causelist', 'Listed on ' + e.date + (e.court_no ? ' in Court ' + e.court_no : '') + ': ' + e.title, [e.forum, e.item_no ? 'Item ' + e.item_no : ''].filter(Boolean).join(' | '), '#/workspace/' + e.matter_id, 'c:' + e.matter_id + ':' + e.date);
      // evening agenda e-mail, once a day after 6 pm India time
      if (p.agenda_email && istNow().getUTCHours() >= 18 && getP(u.tenant_id, u.id, 'agenda_sent') !== today && u.email) {
        AI.setS(u.tenant_id, UP(u.id, 'agenda_sent'), today);
        const txt = agendaText(u, tomorrow);
        if (txt) { try { const M = require('./aimail'); if (M.mailReady(u.tenant_id)) await M.sendMail(u.tenant_id, { to: u.email, subject: 'Your agenda for tomorrow - Vakpati', text: txt, system: true }); } catch (e) { /* the bell still tells them */ } }
      }
    }
    db.prepare("DELETE FROM notif WHERE created_at<datetime('now','-60 days')").run();
  } catch (e) { console.error('mgap', e.message); } finally { busy = false; }
}

module.exports = (app) => {
  const notClient = (req, res, next) => (req.user && req.user.role === 'client' ? res.status(403).json({ error: 'Not available.' }) : next());
  const OFF = [L.requireLogin, notClient];

  // ---- bell ----
  app.get('/api/mg/notifs', ...OFF, (req, res) => {
    const u = req.user;
    res.json({ unread: db.prepare('SELECT COUNT(*) v FROM notif WHERE user_id=? AND read_at IS NULL').get(u.id).v, items: db.prepare('SELECT id, kind, title, body, link, read_at, created_at FROM notif WHERE user_id=? ORDER BY id DESC LIMIT 40').all(u.id) });
  });
  app.post('/api/mg/notifs/read', ...OFF, (req, res) => {
    const u = req.user, b = req.body || {};
    if (b.all) db.prepare("UPDATE notif SET read_at=datetime('now') WHERE user_id=? AND read_at IS NULL").run(u.id);
    else for (const id of (Array.isArray(b.ids) ? b.ids : []).slice(0, 100)) db.prepare("UPDATE notif SET read_at=datetime('now') WHERE user_id=? AND id=?").run(u.id, L.int(id));
    res.json({ ok: true });
  });

  // ---- personal settings ----
  app.get('/api/mg/prefs', ...OFF, (req, res) => res.json({ ...prefs(T(req), req.user.id), ...cfNames(T(req)), can_cf: req.user.role === 'admin', mail_ready: (() => { try { return !!require('./aimail').mailReady(T(req)); } catch (e) { return false; } })() }));
  app.put('/api/mg/prefs', ...OFF, (req, res) => {
    const t = T(req), u = req.user, b = req.body || {};
    for (const k of ['agenda_email', 'notif_hearing', 'notif_causelist']) if (k in b) AI.setS(t, UP(u.id, k), b[k] ? '1' : '0');
    if (u.role === 'admin' && ('cf1' in b || 'cf2' in b)) { AI.setS(t, 'cf1_name', L.str(b.cf1, 40).trim()); AI.setS(t, 'cf2_name', L.str(b.cf2, 40).trim()); }
    res.json({ ok: true, ...prefs(t, u.id), ...cfNames(t) });
  });
  app.post('/api/mg/agenda/test', ...OFF, async (req, res) => {
    const u = req.user, txt = agendaText(u, istDate(1)) || 'You have no listed cases for tomorrow.\n';
    try { const M = require('./aimail'); if (!M.mailReady(T(req))) return res.status(400).json({ error: 'E-mail sending is not set up for your firm.' }); await M.sendMail(T(req), { to: u.email, subject: 'Your agenda for tomorrow - Vakpati (test)', text: txt, system: true }); res.json({ ok: true }); } catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.get('/api/mg/agenda', ...OFF, (req, res) => { const d = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : istDate(1); res.json({ date: d, items: upcoming(req.user, d, d) }); });

  // ---- calendar subscription ----
  const tok = (u, reset) => {
    let r = db.prepare('SELECT token FROM ics_tokens WHERE user_id=?').get(u.id);
    if (r && reset) { db.prepare('DELETE FROM ics_tokens WHERE user_id=?').run(u.id); r = null; }
    if (!r) { const t = crypto.randomBytes(24).toString('hex'); db.prepare('INSERT INTO ics_tokens(user_id,tenant_id,token) VALUES (?,?,?)').run(u.id, u.tenant_id, t); return t; }
    return r.token;
  };
  app.get('/api/mg/ics-url', ...OFF, (req, res) => res.json({ url: base() + '/ics/' + tok(req.user, false) + '.ics' }));
  app.post('/api/mg/ics-url/reset', ...OFF, (req, res) => res.json({ url: base() + '/ics/' + tok(req.user, true) + '.ics' }));
  app.get(/^\/ics\/([a-f0-9]{48})\.ics$/, (req, res) => {
    const r = db.prepare('SELECT t.user_id FROM ics_tokens t WHERE t.token=?').get(req.params[0]);
    const u = r && db.prepare("SELECT id, tenant_id, role, email, name FROM users WHERE id=? AND active=1 AND role<>'client'").get(r.user_id);
    if (!u) return res.status(404).type('text').send('Not found');
    res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=900', 'X-Robots-Tag': 'noindex' }).send(icsFor(u));
  });

  // ---- custom fields ----
  app.get('/api/mg/cf/:id', ...OFF, (req, res) => {
    const m = db.prepare('SELECT id, cf1, cf2 FROM matters WHERE id=? AND tenant_id=?').get(L.int(req.params.id), T(req));
    if (!m) return res.status(404).json({ error: 'Not found.' });
    res.json({ ...cfNames(T(req)), v1: m.cf1 || '', v2: m.cf2 || '' });
  });
  app.put('/api/mg/cf/:id', ...OFF, (req, res) => {
    const m = db.prepare('SELECT * FROM matters WHERE id=? AND tenant_id=?').get(L.int(req.params.id), T(req));
    if (!m || !app.locals.matterAtLeast(req, m, 'work')) return res.status(404).json({ error: 'Not found.' });
    const b = req.body || {};
    db.prepare('UPDATE matters SET cf1=?, cf2=? WHERE id=?').run(L.str(b.v1, 300), L.str(b.v2, 300), m.id);
    audit(T(req), req.user.id, 'case_custom_fields', 'matter', m.id, '', L.ip(req)); res.json({ ok: true });
  });

  // ---- bulk close ----
  app.post('/api/mg/close', ...OFF, (req, res) => {
    const ids = (Array.isArray((req.body || {}).ids) ? req.body.ids : []).map((x) => L.int(x)).filter(Boolean).slice(0, 200);
    let n = 0;
    for (const id of ids) {
      const m = db.prepare('SELECT * FROM matters WHERE id=? AND tenant_id=?').get(id, T(req));
      if (!m || m.status === 'deleted' || !app.locals.matterAtLeast(req, m, 'work')) continue;
      db.prepare("UPDATE matters SET status='closed' WHERE id=?").run(m.id); audit(T(req), req.user.id, 'case_close_bulk', 'matter', m.id, '', L.ip(req)); n++;
    }
    res.json({ ok: true, closed: n });
  });
};
module.exports.startWorker = () => { const t = setInterval(tick, 10 * 60 * 1000), f = setTimeout(tick, 90 * 1000); t.unref && t.unref(); f.unref && f.unref(); };
module.exports._test = { upcoming, icsFor, agendaText };
