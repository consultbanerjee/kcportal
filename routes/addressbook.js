'use strict';
// Contacts (address book): a list of the firm's own contacts, kept separate from clients.
// Optional two-way sync with Google Contacts (only when the firm presses "Sync with Google"); CSV / XLSX download; CSV import.
// Google contacts that belong to the client sync (first name "Cl-…") are never touched here.
const crypto = require('crypto');
const L = require('../lib');
const AI = require('../aicore');
const Drive = require('./drive');
const { db, audit } = L;
const GATE = L.need('admin', 'advocate', 'staff');
const API = 'https://people.googleapis.com/v1', FIELDS = 'names,emailAddresses,phoneNumbers,addresses,biographies,organizations', READ = FIELDS + ',metadata';
const MARK = '[KC LEGAL contact]', CLMARK = '[KC LEGAL portal]';

db.exec(`CREATE TABLE IF NOT EXISTS contacts_book (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, name TEXT NOT NULL, org TEXT, category TEXT, phone TEXT, phone2 TEXT, email TEXT, address TEXT, notes TEXT,
  gc_resource TEXT, gc_hash TEXT, gc_synced_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_cb_tenant ON contacts_book(tenant_id, name);`);

const FIELDS_LIST = ['name', 'org', 'category', 'phone', 'phone2', 'email', 'address', 'notes'];
const clean = (b) => { const o = {}; for (const k of FIELDS_LIST) o[k] = L.str(b[k], k === 'notes' || k === 'address' ? 1000 : 160).trim(); return o; };
const digits = (p) => String(p || '').replace(/\D/g, '').slice(-10);
const nname = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const hashOf = (o) => crypto.createHash('sha1').update(JSON.stringify([nname(o.name), nname(o.org), String(o.email || '').trim().toLowerCase(), digits(o.phone), digits(o.phone2), String(o.address || '').replace(/\s+/g, ' ').trim().toLowerCase(), String(o.notes || '').replace(/\s+/g, ' ').trim().toLowerCase()])).digest('hex');
const phoneOut = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length === 10 ? '+91 ' + d : String(p || '').trim(); };

// ---- CSV / XLSX ----
const HEAD = ['Name', 'Organisation', 'Category', 'Phone', 'Phone 2', 'Email', 'Address', 'Notes'];
const rowOf = (c) => [c.name, c.org, c.category, c.phone, c.phone2, c.email, c.address, c.notes].map((x) => (x == null ? '' : String(x)));
const csvCell = (s) => { s = String(s); if (/^(=|@|[+\-][^0-9 ])/.test(s)) s = "'" + s; return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const toCsv = (rows) => '﻿' + [HEAD, ...rows.map(rowOf)].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
const xesc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const colName = (i) => String.fromCharCode(65 + i);
async function toXlsx(rows) {
  const JSZip = require('jszip'), z = new JSZip(), all = [HEAD, ...rows.map(rowOf)];
  const sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>' + [28, 26, 16, 16, 16, 30, 40, 40].map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols><sheetData>' +
    all.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => `<c r="${colName(ci)}${ri + 1}" t="inlineStr"${ri === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${xesc(v)}</t></is></c>`).join('') + '</row>').join('') + '</sheetData></worksheet>';
  z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  z.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Contacts" sheetId="1" r:id="rId1"/></sheets></workbook>');
  z.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  z.file('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  z.file('xl/worksheets/sheet1.xml', sheet);
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false; text = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cur += ch;
  }
  row.push(cur); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
const ALIAS = { name: /^(name|full ?name|contact|first ?name)$/i, org: /^(org|organi[sz]ation|company|firm)$/i, category: /^(category|type|group|label)$/i, phone: /^(phone|mobile|phone ?1|mobile ?no|contact ?no|cell)$/i, phone2: /^(phone ?2|alt(ernate)? ?(phone|mobile)|mobile ?2)$/i, email: /^(e-?mail|email ?address)$/i, address: /^(address|location)$/i, notes: /^(notes?|remarks?|comments?)$/i };

// ---- Google Contacts (optional) ----
const fromPerson = (p) => {
  const nm = (p.names || [])[0] || {}, bio = ((p.biographies || [])[0] || {}).value || '', org = (p.organizations || [])[0] || {};
  const i = bio.indexOf(MARK);
  return { name: [nm.givenName, nm.familyName].filter(Boolean).join(' ') || nm.displayName || '', org: org.name || '', phone: ((p.phoneNumbers || [])[0] || {}).value || '', phone2: ((p.phoneNumbers || [])[1] || {}).value || '', email: ((p.emailAddresses || [])[0] || {}).value || '', address: ((p.addresses || [])[0] || {}).formattedValue || '', notes: (i >= 0 ? bio.slice(0, i) : bio).trim(), category: '' };
};
const toPerson = (c) => {
  const p = { names: [{ givenName: c.name }], biographies: [{ value: [String(c.notes || '').trim(), `${MARK} ID ${c.id}`].filter(Boolean).join('\n\n'), contentType: 'TEXT_PLAIN' }] };
  if (c.email) p.emailAddresses = [{ value: c.email }];
  const ph = [c.phone, c.phone2].filter(Boolean).map((x) => ({ value: phoneOut(x), type: 'mobile' })); if (ph.length) p.phoneNumbers = ph;
  if (c.address) p.addresses = [{ formattedValue: c.address }];
  if (c.org) p.organizations = [{ name: c.org }];
  return p;
};
const isClientContact = (p) => { const nm = (p.names || [])[0] || {}, bio = ((p.biographies || [])[0] || {}).value || ''; return /^\s*cl\s*[-–]/i.test(nm.givenName || nm.displayName || '') || bio.includes(CLMARK); };
async function listAll(t) {
  const out = []; let tok = '';
  do { const j = await Drive.call(t, 'GET', `${API}/people/me/connections?` + new URLSearchParams({ personFields: READ, pageSize: '1000', ...(tok ? { pageToken: tok } : {}) }).toString()); out.push(...(j.connections || [])); tok = j.nextPageToken || ''; } while (tok);
  return out;
}
let busy = new Set();
async function syncGoogle(t) {
  if (!Drive.canContacts(t)) throw Object.assign(new Error('Google Contacts is not connected. Press "Reconnect Google Drive" on the Storage page once to allow it.'), { status: 409 });
  if (busy.has(t)) return { busy: true }; busy.add(t);
  const r = { pushed: 0, pulled: 0, linked: 0, created_in_google: 0, imported: 0 };
  try {
    const people = (await listAll(t)).filter((p) => !isClientContact(p)), byRes = new Map(people.map((p) => [p.resourceName, p])), now = new Date().toISOString();
    const rows = db.prepare('SELECT * FROM contacts_book WHERE tenant_id=? ORDER BY id').all(t), claimed = new Set(rows.map((c) => c.gc_resource).filter(Boolean));
    const save = (id, res, o) => db.prepare('UPDATE contacts_book SET gc_resource=?, gc_hash=?, gc_synced_at=? WHERE id=?').run(res, hashOf(o), now, id);
    const same = (c, g) => (nname(c.name) && nname(c.name) === nname(g.name)) || (digits(c.phone).length === 10 && [g.phone, g.phone2].some((x) => digits(x) === digits(c.phone))) || (c.email && g.email && c.email.toLowerCase() === g.email.toLowerCase());
    for (let c of rows) {
      let p = c.gc_resource ? byRes.get(c.gc_resource) : null;
      if (c.gc_resource && !p) { if (c.gc_synced_at && Date.now() - new Date(c.gc_synced_at).getTime() < 10 * 60000) continue; db.prepare('UPDATE contacts_book SET gc_resource=NULL, gc_hash=NULL WHERE id=?').run(c.id); c = { ...c, gc_resource: null, gc_hash: null }; }
      if (!p) p = people.find((x) => !claimed.has(x.resourceName) && same(c, fromPerson(x)));
      if (!p) { const j = await Drive.call(t, 'POST', `${API}/people:createContact?personFields=names`, { json: toPerson(c) }); claimed.add(j.resourceName); save(c.id, j.resourceName, c); r.created_in_google++; continue; }
      claimed.add(p.resourceName); const g = fromPerson(p);
      if (!c.gc_resource) { const m = { ...c }; for (const k of FIELDS_LIST) if (!m[k] && g[k]) m[k] = g[k]; db.prepare('UPDATE contacts_book SET org=?,phone=?,phone2=?,email=?,address=?,notes=? WHERE id=?').run(m.org, m.phone, m.phone2, m.email, m.address, m.notes, c.id); save(c.id, p.resourceName, m); r.linked++; continue; }
      const localChanged = hashOf(c) !== c.gc_hash, googleChanged = hashOf(g) !== c.gc_hash;
      if (localChanged) { await Drive.call(t, 'PATCH', `${API}/${p.resourceName}:updateContact?` + new URLSearchParams({ updatePersonFields: 'names,emailAddresses,phoneNumbers,addresses,biographies,organizations', personFields: 'names' }).toString(), { json: { ...toPerson(c), etag: p.etag } }); save(c.id, p.resourceName, c); r.pushed++; }
      else if (googleChanged && g.name) { const m = { ...c, ...g, category: c.category }; db.prepare("UPDATE contacts_book SET name=?,org=?,phone=?,phone2=?,email=?,address=?,notes=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(m.name, m.org, m.phone, m.phone2, m.email, m.address, m.notes, c.id); save(c.id, p.resourceName, m); r.pulled++; }
    }
    for (const p of people) {
      if (claimed.has(p.resourceName)) continue; const g = fromPerson(p); if (!g.name.trim()) continue;
      const x = db.prepare('INSERT INTO contacts_book(tenant_id,name,org,category,phone,phone2,email,address,notes,gc_resource,gc_hash,gc_synced_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(t, g.name, g.org, '', g.phone, g.phone2, g.email, g.address, g.notes, p.resourceName, hashOf(g), now);
      claimed.add(p.resourceName); r.imported++;
    }
    AI.setS(t, 'ab_last', JSON.stringify({ at: now, ...r }));
    return r;
  } finally { busy.delete(t); }
}

module.exports = (app) => {
  const T = (req) => req.user.tenant_id;
  const list = (t, q) => { q = String(q || '').trim().toLowerCase(); const rows = db.prepare('SELECT * FROM contacts_book WHERE tenant_id=? ORDER BY name COLLATE NOCASE').all(t); return q ? rows.filter((c) => [c.name, c.org, c.category, c.phone, c.phone2, c.email, c.address, c.notes].join(' ').toLowerCase().includes(q)) : rows; };
  app.get('/api/addressbook', GATE, (req, res) => { const t = T(req); let last = null; try { last = JSON.parse(AI.getS(t, 'ab_last') || 'null'); } catch (e) {}
    res.json({ rows: list(t, req.query.q), google_ready: Drive.canContacts(t), last }); });
  app.post('/api/addressbook', GATE, (req, res) => {
    const o = clean(req.body || {}); if (!o.name) return res.status(400).json({ error: 'Enter the name.' });
    const x = db.prepare('INSERT INTO contacts_book(tenant_id,name,org,category,phone,phone2,email,address,notes) VALUES (?,?,?,?,?,?,?,?,?)').run(T(req), o.name, o.org, o.category, o.phone, o.phone2, o.email, o.address, o.notes);
    audit(T(req), req.user.id, 'contact_add', 'contact', x.lastInsertRowid, o.name, L.ip(req)); res.json({ id: x.lastInsertRowid });
  });
  app.put('/api/addressbook/:id', GATE, (req, res) => {
    const o = clean(req.body || {}); if (!o.name) return res.status(400).json({ error: 'Enter the name.' });
    const x = db.prepare("UPDATE contacts_book SET name=?,org=?,category=?,phone=?,phone2=?,email=?,address=?,notes=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND tenant_id=?").run(o.name, o.org, o.category, o.phone, o.phone2, o.email, o.address, o.notes, L.int(req.params.id), T(req));
    if (!x.changes) return res.status(404).json({ error: 'Not found.' }); res.json({ ok: true });
  });
  app.delete('/api/addressbook/:id', GATE, (req, res) => {
    const x = db.prepare('DELETE FROM contacts_book WHERE id=? AND tenant_id=?').run(L.int(req.params.id), T(req));
    if (x.changes) audit(T(req), req.user.id, 'contact_delete', 'contact', L.int(req.params.id), '', L.ip(req)); res.json({ ok: !!x.changes });
  });
  app.get('/api/addressbook/export', GATE, async (req, res) => {
    const rows = list(T(req), req.query.q), fmt = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
    res.set('Cache-Control', 'no-store');
    if (fmt === 'csv') { res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="contacts.csv"' }); return res.send(toCsv(rows)); }
    try { const buf = await toXlsx(rows); res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="contacts.xlsx"' }); res.send(buf); }
    catch (e) { res.status(500).json({ error: 'Could not make the Excel file.' }); }
  });
  app.post('/api/addressbook/import', GATE, (req, res) => {
    const rows = parseCsv((req.body || {}).csv); if (rows.length < 2) return res.status(400).json({ error: 'The file has no rows. The first row must be the column names (Name, Phone, Email …).' });
    const map = {}; rows[0].forEach((h, i) => { for (const k of FIELDS_LIST) if (map[k] == null && ALIAS[k].test(h.trim())) map[k] = i; });
    if (map.name == null) return res.status(400).json({ error: 'There is no "Name" column in the first row.' });
    const t = T(req); let added = 0, dup = 0;
    db.transaction(() => { for (const r of rows.slice(1, 5001)) {
      const o = clean(Object.fromEntries(FIELDS_LIST.map((k) => [k, map[k] != null ? r[map[k]] || '' : '']))); if (!o.name) continue;
      const d = digits(o.phone), ex = db.prepare('SELECT 1 FROM contacts_book WHERE tenant_id=? AND (lower(name)=lower(?) AND COALESCE(phone,\'\')=? OR (?<>\'\' AND lower(COALESCE(email,\'\'))=lower(?)))').get(t, o.name, o.phone, o.email, o.email);
      if (ex || (d.length === 10 && db.prepare("SELECT 1 FROM contacts_book WHERE tenant_id=? AND replace(replace(replace(phone,' ',''),'+',''),'-','') LIKE ?").get(t, '%' + d))) { dup++; continue; }
      db.prepare('INSERT INTO contacts_book(tenant_id,name,org,category,phone,phone2,email,address,notes) VALUES (?,?,?,?,?,?,?,?,?)').run(t, o.name, o.org, o.category, o.phone, o.phone2, o.email, o.address, o.notes); added++;
    } })();
    audit(t, req.user.id, 'contacts_import', 'contact', 0, `${added} added, ${dup} already there`, L.ip(req)); res.json({ added, duplicates: dup });
  });
  app.post('/api/addressbook/google-sync', GATE, async (req, res) => {
    try { const r = await syncGoogle(T(req)); audit(T(req), req.user.id, 'contacts_book_sync', 'contact', 0, JSON.stringify(r), L.ip(req)); res.json(r); }
    catch (e) { res.status(e.status || 502).json({ error: e.message }); }
  });
};
Object.assign(module.exports, { parseCsv, toCsv, toXlsx, syncGoogle });
