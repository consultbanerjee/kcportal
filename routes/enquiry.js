'use strict';
// Enquiries from the public login page (New Registration, Contact us). Nothing is created from an enquiry:
// the owner reads them in Super Admin and decides. White-label: the same for every firm.
const L = require('../lib');
const { db } = L;
db.exec("CREATE TABLE IF NOT EXISTS firm_enquiries (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT (datetime('now')), kind TEXT, name TEXT, firm_name TEXT, email TEXT, phone TEXT, city TEXT, message TEXT, ip TEXT, status TEXT NOT NULL DEFAULT 'new')");
module.exports = (app, limiter) => {
  const SA = L.need('superadmin');
  const clip = (v, n) => String(v == null ? '' : v).replace(/[\r\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim().slice(0, n);
  app.post('/api/public/enquiry', limiter, (req, res) => {
    const b = req.body || {};
    if (b.website) return res.json({ ok: true });
    const name = clip(b.name, 120), email = clip(b.email, 160).toLowerCase(), phone = clip(b.phone, 30);
    if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Please enter your name and a valid email.' });
    const ip = String(L.ip(req) || '');
    if (db.prepare("SELECT COUNT(*) c FROM firm_enquiries WHERE ip=? AND created_at > datetime('now','-1 hour')").get(ip).c >= 5) return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    db.prepare('INSERT INTO firm_enquiries(kind,name,firm_name,email,phone,city,message,ip) VALUES (?,?,?,?,?,?,?,?)').run(b.kind === 'register' ? 'register' : 'contact', name, clip(b.firm_name, 160), email, phone, clip(b.city, 80), clip(b.message, 2000), ip);
    res.json({ ok: true });
  });
  app.get('/api/platform/enquiries', SA, (req, res) => res.json({ rows: db.prepare('SELECT * FROM firm_enquiries ORDER BY id DESC LIMIT 300').all() }));
  app.post('/api/platform/enquiries/:id', SA, (req, res) => {
    const st = ['new', 'approved', 'declined'].includes(req.body && req.body.status) ? req.body.status : null;
    if (!st) return res.status(400).json({ error: 'Bad status.' });
    db.prepare('UPDATE firm_enquiries SET status=? WHERE id=?').run(st, req.params.id); res.json({ ok: true });
  });
};
