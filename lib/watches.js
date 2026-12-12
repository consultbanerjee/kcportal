'use strict';
// Saved party / advocate watches. Each active watch is added to the cause-list scan (as a possible match, never a case update)
// and the owner gets a bell alert when a new line carrying the name is found.
const L = require('../lib');
const AI = require('../aicore');
const { db } = L;
db.exec(`
CREATE TABLE IF NOT EXISTS watches (id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, user_id INTEGER NOT NULL, kind TEXT NOT NULL, term TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id, kind, term));
CREATE TABLE IF NOT EXISTS notif (id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, user_id INTEGER NOT NULL, kind TEXT, title TEXT NOT NULL, body TEXT, link TEXT, dedupe TEXT NOT NULL, read_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id, dedupe));
`);
const rx = (t) => { const parts = String(t).replace(/[^A-Za-z0-9\s.]/g, ' ').split(/[\s.]+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '')); return parts.length ? new RegExp('\\b' + parts.join('[\\s.]*') + '\\b', 'i') : null; };
function entries() {
  const out = [];
  for (const w of db.prepare("SELECT w.id, w.tenant_id, w.user_id, w.kind, w.term FROM watches w JOIN users u ON u.id=w.user_id AND u.active=1 JOIN tenants t ON t.id=w.tenant_id AND t.active=1 LIMIT 500").all()) {
    if (AI.getS(w.tenant_id, 'cl_auto', '1') !== '1') continue;
    const re = rx(w.term); if (re) out.push({ tid: w.tenant_id, uid: w.user_id, name: 'Watch: ' + w.term, re });
  }
  return out;
}
function alert(p, row, src) {
  try {
    db.prepare('INSERT OR IGNORE INTO notif(tenant_id,user_id,kind,title,body,link,dedupe) VALUES (?,?,?,?,?,?,?)')
      .run(p.tid, p.uid, 'watch', p.advocate + ' found on ' + (row.list_date || 'a cause list'), [src.name, p.room ? 'Court ' + p.room : '', p.item ? 'Item ' + p.item : '', p.line].filter(Boolean).join(' | ').slice(0, 300), '#/courtdesk', 'w:' + p.uid + ':' + row.id + ':' + Buffer.from(p.line || '').toString('base64').slice(0, 24));
  } catch (e) { /* best effort */ }
}
module.exports = { entries, alert, rx };
