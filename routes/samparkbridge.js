'use strict';
// Sampark bridge: the Sampark chat service (separate container) stores files and old chats in the firm's own cloud drive.
// Google secrets stay in the portal; Sampark gets only a short-lived access key and the id of the "Vakpati_Sampark_Chat" folder.
// Only reachable from inside the server: the shared key must match and the request must not have come through the web proxy.
const crypto = require('crypto');
const L = require('../lib');
const Drive = require('./drive');
const db = L.db;
const fk = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

module.exports = (app) => {
  app.post('/api/sampark-bridge/drive', async (req, res) => {
    const key = process.env.SAMPARK_KEY || '', given = String(req.get('x-sampark-key') || '');
    const ok = key.length >= 32 && given.length === key.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(key));
    if (!ok || req.headers['x-forwarded-for']) return res.status(403).json({ error: 'Forbidden.' });
    const want = fk((req.body || {}).firm);
    const t = db.prepare("SELECT id, name FROM tenants WHERE kind='firm' AND active=1").all().find((r) => fk(r.name) === want);
    if (!t) return res.status(404).json({ error: 'Firm not found.' });
    if (!Drive.connected(t.id)) return res.status(409).json({ error: 'Cloud drive is not connected for this firm.' });
    try {
      const token = await Drive.accessToken(t.id);
      const folder = await Drive.samparkFolder(t.id);
      res.json({ token, folder, exp: Date.now() + 45 * 60000 });
    } catch (e) { res.status(502).json({ error: e.message }); }
  });
};
