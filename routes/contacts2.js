'use strict';
// Contacts like Google Contacts: labels, favourites, several phones and e-mails, birthday, trash with restore,
// merge duplicates, bulk actions, vCard import and export. Works on the firm's own contacts_book table.
const L = require('../lib');
require('./addressbook');
const db = L.db;
const GATE = L.need('admin', 'advocate', 'staff');
const T = (req) => req.user.tenant_id;
const have = new Set(db.prepare('PRAGMA table_info(contacts_book)').all().map((c) => c.name));
[['email2', 'TEXT'], ['title', 'TEXT'], ['website', 'TEXT'], ['birthday', 'TEXT'], ['labels', 'TEXT'], ['starred', 'INTEGER NOT NULL DEFAULT 0'], ['deleted_at', 'TEXT']].forEach((c) => { if (!have.has(c[0])) db.exec('ALTER TABLE contacts_book ADD COLUMN ' + c[0] + ' ' + c[1]); });
const FIELDS = ['name', 'org', 'title', 'category', 'phone', 'phone2', 'email', 'email2', 'website', 'birthday', 'address', 'notes', 'labels'];
const BIG = { notes: 1000, address: 1000 };
const digits = (p) => String(p || '').replace(/[^0-9]/g, '').slice(-10);
const labelList = (s) => { const o = []; String(s || '').split(',').forEach((x) => { x = x.trim(); if (x && o.indexOf(x) < 0) o.push(x); }); return o; };
function clean(b) {
  const o = {};
  FIELDS.forEach((k) => { o[k] = L.str(b[k], BIG[k] || 200).trim(); });
  o.labels = labelList(o.labels).join(',');
  if (o.birthday && !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(o.birthday)) o.birthday = '';
  if (!o.name) o.name = o.email || o.phone || o.org || '';
  return o;
}
function upcoming(rows) {
  const now = new Date(Date.now() + 19800000), y = now.getUTCFullYear();
  const t0 = Date.UTC(y, now.getUTCMonth(), now.getUTCDate()), out = [];
  rows.forEach((r) => {
    const p = String(r.birthday || '').split('-');
    if (p.length < 3) return;
    let d = Date.UTC(y, +p[1] - 1, +p[2]);
    if (d < t0) d = Date.UTC(y + 1, +p[1] - 1, +p[2]);
    const days = Math.round((d - t0) / 86400000);
    if (days <= 30) out.push({ id: r.id, name: r.name, birthday: r.birthday, days: days });
  });
  return out.sort((a, b) => a.days - b.days).slice(0, 10);
}
function dupGroups(rows) {
  const parent = new Map();
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  rows.forEach((r) => parent.set(r.id, r.id));
  const seen = new Map();
  const link = (key, id) => { if (!key) return; if (seen.has(key)) parent.set(find(id), find(seen.get(key))); else seen.set(key, id); };
  rows.forEach((r) => {
    [r.phone, r.phone2].forEach((p) => { const d = digits(p); if (d.length >= 7) link('p' + d, r.id); });
    [r.email, r.email2].forEach((e) => { const m = String(e || '').trim().toLowerCase(); if (m) link('e' + m, r.id); });
    const nm = String(r.name || '').toLowerCase().replace(/[^a-z0-9]/g, ' ').split(' ').filter(Boolean).join(' ');
    if (nm.length > 3) link('n' + nm, r.id);
  });
  const g = new Map();
  rows.forEach((r) => { const k = find(r.id); if (!g.has(k)) g.set(k, []); g.get(k).push(r); });
  return Array.from(g.values()).filter((a) => a.length > 1);
}
const BS = String.fromCharCode(92), CRLF = String.fromCharCode(13, 10);
const vesc = (s) => String(s || '').split(BS).join(BS + BS).split(',').join(BS + ',').split(';').join(BS + ';').split(String.fromCharCode(10)).join(BS + 'n');
const vun = (s) => String(s || '').split(BS + 'n').join(String.fromCharCode(10)).split(BS + ',').join(',').split(BS + ';').join(';').split(BS + BS).join(BS);
function toVcf(c) {
  const l = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:' + vesc(c.name), 'N:' + vesc(c.name) + ';;;;'];
  if (c.org) l.push('ORG:' + vesc(c.org));
  if (c.title) l.push('TITLE:' + vesc(c.title));
  if (c.phone) l.push('TEL;TYPE=CELL:' + c.phone);
  if (c.phone2) l.push('TEL;TYPE=WORK:' + c.phone2);
  if (c.email) l.push('EMAIL;TYPE=INTERNET:' + c.email);
  if (c.email2) l.push('EMAIL;TYPE=INTERNET:' + c.email2);
  if (c.website) l.push('URL:' + c.website);
  if (c.birthday) l.push('BDAY:' + c.birthday);
  if (c.address) l.push('ADR;TYPE=HOME:;;' + vesc(c.address) + ';;;;');
  if (c.notes) l.push('NOTE:' + vesc(c.notes));
  if (c.labels) l.push('CATEGORIES:' + c.labels.split(',').map(vesc).join(','));
  l.push('END:VCARD');
  return l.join(CRLF);
}
const mine = (req, id) => db.prepare('SELECT * FROM contacts_book WHERE id=? AND tenant_id=?').get(id, T(req));

module.exports = function (app) {
  app.get('/api/contacts', GATE, (req, res) => {
    const tid = T(req), view = String(req.query.view || 'all'), label = String(req.query.label || '').trim(), q = String(req.query.q || '').toLowerCase().trim();
    db.prepare("DELETE FROM contacts_book WHERE tenant_id=? AND deleted_at IS NOT NULL AND deleted_at < datetime('now','-30 days')").run(tid);
    let w = 'tenant_id=?'; const a = [tid];
    w += view === 'trash' ? ' AND deleted_at IS NOT NULL' : ' AND deleted_at IS NULL';
    if (view === 'starred') w += ' AND starred=1';
    if (label) { w += " AND (',' || IFNULL(labels,'') || ',') LIKE ?"; a.push('%,' + label + ',%'); }
    q.split(' ').filter(Boolean).forEach((x) => { w += " AND lower(name || ' ' || IFNULL(org,'') || ' ' || IFNULL(title,'') || ' ' || IFNULL(phone,'') || ' ' || IFNULL(phone2,'') || ' ' || IFNULL(email,'') || ' ' || IFNULL(email2,'') || ' ' || IFNULL(labels,'') || ' ' || IFNULL(category,'') || ' ' || IFNULL(notes,'')) LIKE ?"; a.push('%' + x + '%'); });
    const rows = db.prepare('SELECT * FROM contacts_book WHERE ' + w + ' ORDER BY lower(name) LIMIT 2000').all(...a);
    const all = db.prepare('SELECT id,name,labels,starred,birthday FROM contacts_book WHERE tenant_id=? AND deleted_at IS NULL').all(tid);
    const lab = {};
    all.forEach((r) => labelList(r.labels).forEach((x) => { lab[x] = (lab[x] || 0) + 1; }));
    res.json({ rows: rows, counts: { all: all.length, starred: all.filter((r) => r.starred).length, trash: db.prepare('SELECT COUNT(*) n FROM contacts_book WHERE tenant_id=? AND deleted_at IS NOT NULL').get(tid).n }, labels: Object.keys(lab).sort().map((k) => ({ label: k, n: lab[k] })), birthdays: upcoming(all) });
  });
  app.get('/api/contacts/duplicates', GATE, (req, res) => {
    res.json(dupGroups(db.prepare('SELECT * FROM contacts_book WHERE tenant_id=? AND deleted_at IS NULL ORDER BY lower(name)').all(T(req)))); 
  });
  app.get('/api/contacts/export.vcf', GATE, (req, res) => {
    const ids = String(req.query.ids || '').split(',').map(L.int).filter(Boolean);
    let rows = db.prepare('SELECT * FROM contacts_book WHERE tenant_id=? AND deleted_at IS NULL ORDER BY lower(name)').all(T(req));
    if (ids.length) rows = rows.filter((r) => ids.indexOf(r.id) >= 0);
    res.set('Content-Type', 'text/vcard; charset=utf-8').set('Content-Disposition', 'attachment; filename="contacts.vcf"').send(rows.map(toVcf).join(CRLF) + CRLF);
  });
  app.post('/api/contacts/bulk', GATE, (req, res) => {
    const ids = (req.body.ids || []).map(L.int).filter(Boolean), act = String(req.body.action || ''), lb = L.str(req.body.label, 80).trim();
    ids.forEach((id) => {
      const c = mine(req, id); if (!c) return;
      if (act === 'trash') db.prepare("UPDATE contacts_book SET deleted_at=datetime('now') WHERE id=?").run(id);
      else if (act === 'restore') db.prepare('UPDATE contacts_book SET deleted_at=NULL WHERE id=?').run(id);
      else if (act === 'delete' && c.deleted_at) db.prepare('DELETE FROM contacts_book WHERE id=?').run(id);
      else if (act === 'star') db.prepare('UPDATE contacts_book SET starred=1 WHERE id=?').run(id);
      else if (act === 'unstar') db.prepare('UPDATE contacts_book SET starred=0 WHERE id=?').run(id);
      else if (act === 'label_add' && lb) db.prepare('UPDATE contacts_book SET labels=? WHERE id=?').run(labelList(c.labels + ',' + lb).join(','), id);
      else if (act === 'label_remove' && lb) db.prepare('UPDATE contacts_book SET labels=? WHERE id=?').run(labelList(c.labels).filter((x) => x !== lb).join(','), id);
    });
    res.json({ ok: true, n: ids.length });
  });
  app.post('/api/contacts/merge', GATE, (req, res) => {
    const rows = (req.body.ids || []).map(L.int).filter(Boolean).map((id) => mine(req, id)).filter(Boolean);
    if (rows.length < 2) return res.status(400).json({ error: 'Choose at least two contacts to merge.' });
    const p = rows[0], rest = rows.slice(1), u = {};
    FIELDS.forEach((k) => { let v = p[k] || ''; rest.forEach((r) => { if (!v && r[k]) v = r[k]; }); u[k] = v; });
    const notes = []; rows.forEach((r) => { if (r.notes && notes.indexOf(r.notes) < 0) notes.push(r.notes); });
    u.notes = notes.join(String.fromCharCode(10)).slice(0, 1000);
    u.labels = labelList(rows.map((r) => r.labels).join(',')).join(',');
    db.prepare('UPDATE contacts_book SET ' + FIELDS.map((k) => k + '=?').join(',') + ', starred=?, updated_at=CURRENT_TIMESTAMP WHERE id=?').run(...FIELDS.map((k) => u[k]), rows.some((r) => r.starred) ? 1 : 0, p.id);
    rest.forEach((r) => db.prepare("UPDATE contacts_book SET deleted_at=datetime('now') WHERE id=?").run(r.id));
    res.json({ ok: true });
  });
  app.post('/api/contacts/import-vcard', GATE, (req, res) => {
    const text = String(req.body.text || '').split(String.fromCharCode(13)).join('');
    const lines = []; text.split(String.fromCharCode(10)).forEach((ln) => { if ((ln[0] === ' ' || ln[0] === String.fromCharCode(9)) && lines.length) lines[lines.length - 1] += ln.slice(1); else lines.push(ln); });
    const have2 = db.prepare('SELECT phone,phone2,email,email2 FROM contacts_book WHERE tenant_id=? AND deleted_at IS NULL').all(T(req));
    const known = new Set(); have2.forEach((r) => { [r.phone, r.phone2].forEach((p) => { if (digits(p).length >= 7) known.add('p' + digits(p)); }); [r.email, r.email2].forEach((e) => { if (e) known.add('e' + String(e).toLowerCase()); }); });
    let cur = null, added = 0, skipped = 0;
    const save = (c) => {
      const b = clean(c);
      if (!b.name) return;
      const keys = [digits(b.phone).length >= 7 ? 'p' + digits(b.phone) : '', b.email ? 'e' + b.email.toLowerCase() : ''].filter(Boolean);
      if (keys.some((k) => known.has(k))) { skipped++; return; }
      keys.forEach((k) => known.add(k));
      db.prepare('INSERT INTO contacts_book(tenant_id,' + FIELDS.join(',') + ') VALUES (?,' + FIELDS.map(() => '?').join(',') + ')').run(T(req), ...FIELDS.map((k) => b[k]));
      added++;
    };
    lines.forEach((ln) => {
      const i = ln.indexOf(':'); if (i < 0) return;
      const key = ln.slice(0, i).split(';')[0].toUpperCase(), val = ln.slice(i + 1);
      if (key === 'BEGIN') cur = {};
      else if (key === 'END') { if (cur) save(cur); cur = null; }
      else if (cur) {
        if (key === 'FN') cur.name = vun(val);
        else if (key === 'ORG') cur.org = vun(val.split(';')[0]);
        else if (key === 'TITLE') cur.title = vun(val);
        else if (key === 'TEL') { if (!cur.phone) cur.phone = val; else if (!cur.phone2) cur.phone2 = val; }
        else if (key === 'EMAIL') { if (!cur.email) cur.email = val; else if (!cur.email2) cur.email2 = val; }
        else if (key === 'URL') cur.website = val;
        else if (key === 'BDAY') { const d = val.split('-').join(''); if (d.length >= 8) cur.birthday = d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8); }
        else if (key === 'ADR') cur.address = val.split(';').filter(Boolean).map(vun).join(', ');
        else if (key === 'NOTE') cur.notes = vun(val);
        else if (key === 'CATEGORIES') cur.labels = vun(val);
      }
    });
    res.json({ ok: true, added: added, skipped: skipped });
  });
  app.post('/api/contacts', GATE, (req, res) => {
    const b = clean(req.body);
    if (!L.must(res, b.name, 'Enter a name, phone or e-mail.')) return;
    db.prepare('INSERT INTO contacts_book(tenant_id,' + FIELDS.join(',') + ') VALUES (?,' + FIELDS.map(() => '?').join(',') + ')').run(T(req), ...FIELDS.map((k) => b[k]));
    res.json({ ok: true });
  });
  app.post('/api/contacts/:id', GATE, (req, res) => {
    const id = L.int(req.params.id), b = clean(req.body);
    if (!L.must(res, mine(req, id), 'Contact not found.') || !L.must(res, b.name, 'Enter a name, phone or e-mail.')) return;
    db.prepare('UPDATE contacts_book SET ' + FIELDS.map((k) => k + '=?').join(',') + ', updated_at=CURRENT_TIMESTAMP WHERE id=?').run(...FIELDS.map((k) => b[k]), id);
    res.json({ ok: true });
  });
};
