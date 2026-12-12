'use strict';
// The bell-alert table (notif) has ONE definition, here. Any file that reads or writes notif requires this first.
// (Before 13.12.2026 the same CREATE TABLE sat in two files; two copies can drift apart.)
const { db } = require('../lib');
db.exec(`
CREATE TABLE IF NOT EXISTS notif (id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, user_id INTEGER NOT NULL, kind TEXT, title TEXT NOT NULL, body TEXT, link TEXT, dedupe TEXT NOT NULL, read_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id, dedupe));
CREATE INDEX IF NOT EXISTS ix_notif_user ON notif(user_id, read_at, id);
`);
module.exports = { table: 'notif' };
