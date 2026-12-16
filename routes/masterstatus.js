'use strict';
// Master status report (owner 16.12.2026): the master chat writes a status report every 30 minutes; the Super Admin reads the latest ones on the Vakpati Data page.
//   POST /api/masterstatus   header X-Relay-Key (same key as the other relay feeds) or a Super Admin session. Body JSON:
//        { text, worker_jobs, cleaning, downloads, bare_acts, rule_books, owner_queue }   (text is the report in words; the others are optional, any JSON, kept as sent)
//   GET  /api/masterstatus   Super Admin only: { reports:[ newest first ], keep, now }
// Only the last 48 reports (24 hours at one every 30 minutes) are kept, in one small file in the data folder; older ones are dropped on every write.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const L = require('../lib');
const { DATA_DIR } = require('../db');

const KEEP = 48;
const FIELDS = ['worker_jobs', 'cleaning', 'downloads', 'bare_acts', 'rule_books', 'owner_queue'];
const MAX_TEXT = 12000, MAX_FIELD = 6000;
const FILE = path.join(DATA_DIR, 'masterstatus.json');

const readAll = () => { try { const a = JSON.parse(fs.readFileSync(FILE, 'utf8')); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
const writeAll = (a) => { const t = FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(a)); fs.renameSync(t, FILE); };

module.exports = function (app) {
  const SA = L.need('superadmin');
  // the relay key is the one the sarthac relay creates in the data folder (/data/relay.key on the server)
  const relayKey = () => { for (const f of [path.join(DATA_DIR, 'relay.key'), '/data/relay.key']) { try { const k = fs.readFileSync(f, 'utf8').trim(); if (k.length >= 20) return k; } catch (e) { /* try next */ } } return ''; };
  const FEEDAUTH = (req, res, next) => {
    const k = String(req.headers['x-relay-key'] || ''), rk = relayKey();
    if (k && rk && k.length === rk.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(rk))) return next();
    return SA(req, res, next);
  };

  app.post('/api/masterstatus', FEEDAUTH, (req, res) => {
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
    if (!b) return res.status(400).json({ error: 'Send JSON.' });
    const text = String(b.text == null ? '' : b.text).slice(0, MAX_TEXT).trim();
    if (!text) return res.status(400).json({ error: 'The report text is empty.' });
    const r = { time: new Date().toISOString(), text };
    for (const f of FIELDS) {
      if (b[f] === undefined || b[f] === null) continue;
      const s = JSON.stringify(b[f]);
      if (s.length > MAX_FIELD) return res.status(413).json({ error: f + ' is too long (limit ' + MAX_FIELD + ' characters as JSON).' });
      r[f] = b[f];
    }
    const all = [r, ...readAll()].slice(0, KEEP);
    try { writeAll(all); } catch (e) { return res.status(500).json({ error: 'Could not save the report.' }); }
    res.json({ ok: true, time: r.time, kept: all.length });
  });

  app.get('/api/masterstatus', SA, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ reports: readAll().slice(0, KEEP), keep: KEEP, now: new Date().toISOString() });
  });
};
