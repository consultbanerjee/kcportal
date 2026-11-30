'use strict';
// LAND RECORDS: the firm's own library of land records. Staff look a record up on the official Banglar Bhumi site (their own login, their own captcha),
// paste or load the result here, check the fields, and save. After that the record is searchable here at once (by owner, plot, khatian, mouza), can be
// printed or downloaded as Word / PDF, and can be filed in a client's "Land Records" folder. Same for every firm. Nothing in this file contacts Banglar Bhumi.
const L = require('../lib'); const D = require('../db'); const db = D.db; const EX = require('../exportdoc'); const LP = require('../landparse');
const T = (req) => req.user.tenant_id;
const SITE = 'https://banglarbhumi.gov.in/BanglarBhumi/Home.action';
const NOTE = 'Information copied from the Banglar Bhumi website on the date shown. It is not a certified copy. A certified e-Porcha must be obtained from Banglar Bhumi.';

module.exports = (app) => {
  db.exec(`CREATE TABLE IF NOT EXISTS land_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, user_id INTEGER, client_id INTEGER, matter_id INTEGER,
    district TEXT DEFAULT '', block TEXT DEFAULT '', mouza TEXT DEFAULT '', jl_no TEXT DEFAULT '', khatian_no TEXT DEFAULT '', plot_no TEXT DEFAULT '', plot_kind TEXT DEFAULT '',
    owners TEXT DEFAULT '[]', share TEXT DEFAULT '', area TEXT DEFAULT '', area_decimal REAL, land_class TEXT DEFAULT '', remarks TEXT DEFAULT '', mutation_status TEXT DEFAULT '',
    raw_text TEXT DEFAULT '', skey TEXT DEFAULT '', fetched_on TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, deleted_at TEXT)`);
  db.exec('CREATE INDEX IF NOT EXISTS land_t ON land_records(tenant_id, deleted_at, district, mouza)');
  db.exec('CREATE TABLE IF NOT EXISTS land_history (id INTEGER PRIMARY KEY AUTOINCREMENT, record_id INTEGER NOT NULL, tenant_id INTEGER NOT NULL, fetched_on TEXT, raw_text TEXT, snapshot TEXT, saved_at TEXT DEFAULT CURRENT_TIMESTAMP)');
  const S = (v, n = 200) => L.str(v, n).trim();
  const ownersOf = (v) => (Array.isArray(v) ? v : String(v || '').split(/\n|;/)).map((x) => S(x, 200)).filter(Boolean).slice(0, 40);
  const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const shape = (r) => ({ id: r.id, client_id: r.client_id, matter_id: r.matter_id, district: r.district, block: r.block, mouza: r.mouza, jl_no: r.jl_no, khatian_no: r.khatian_no, plot_no: r.plot_no, plot_kind: r.plot_kind,
    owners: (() => { try { return JSON.parse(r.owners || '[]'); } catch (e) { return []; } })(), share: r.share, area: r.area, area_decimal: r.area_decimal, land_class: r.land_class, remarks: r.remarks, mutation_status: r.mutation_status,
    fetched_on: r.fetched_on, created_at: r.created_at, updated_at: r.updated_at, client_name: r.client_name || undefined });
  const clean = (b) => { const f = { district: S(b.district, 80), block: S(b.block, 80), mouza: S(b.mouza, 80), jl_no: S(b.jl_no, 20), khatian_no: S(b.khatian_no, 30), plot_no: S(b.plot_no, 30), plot_kind: ['LR', 'RS'].includes(String(b.plot_kind).toUpperCase()) ? String(b.plot_kind).toUpperCase() : '',
    owners: ownersOf(b.owners), share: S(b.share, 60), area: S(b.area, 80), land_class: S(b.land_class, 80), remarks: S(b.remarks, 400), mutation_status: S(b.mutation_status, 120), fetched_on: L.isDate(b.fetched_on) ? b.fetched_on : today() };
    const a = LP.areaOf(f.area); f.area_decimal = a.decimal; return f; };
  const mine = (req, id) => db.prepare('SELECT * FROM land_records WHERE id=? AND tenant_id=? AND deleted_at IS NULL').get(L.int(id), T(req));
  const clientOk = (req, cid, res) => {
    if (!cid || !db.prepare('SELECT 1 FROM clients WHERE id=? AND tenant_id=?').get(cid, T(req))) { res.status(404).json({ error: 'Choose a client.' }); return false; }
    const lv = app.locals.clientLevel ? app.locals.clientLevel(req, cid) : 'edit'; if (!lv || lv === 'view') { res.status(403).json({ error: 'You are not on a case for this client with rights to add files.' }); return false; }
    return true;
  };

  app.get('/api/land/status', L.office, (req, res) => res.json({ site: SITE, note: NOTE, count: db.prepare('SELECT COUNT(*) n FROM land_records WHERE tenant_id=? AND deleted_at IS NULL').get(T(req)).n }));

  // read pasted text / HTML into fields (nothing is saved yet; the person checks and corrects the fields first)
  app.post('/api/land/parse', L.office, (req, res) => {
    const src = String((req.body || {}).text || ''); if (src.trim().length < 10) return res.status(400).json({ error: 'Paste the result copied from the Banglar Bhumi page.' });
    const p = LP.parse(src); res.json({ fields: p.fields, found: p.found, missing: p.missing, ok: p.ok, raw: p.text.slice(0, 20000) });
  });

  // list and search. Words are matched in the plain and the spelling-folded form, so "Bonerjee" also finds "Banerjee"; every word must match.
  app.get('/api/land', L.office, (req, res) => {
    const q = S(req.query.q, 200);
    const raw = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8), fol = raw.map((w) => { const f = LP.fold(w); return f.length >= 2 ? f : w; });
    let sql = 'SELECT r.*, c.name AS client_name FROM land_records r LEFT JOIN clients c ON c.id=r.client_id WHERE r.tenant_id=? AND r.deleted_at IS NULL'; const a = [T(req)];
    for (const k of ['district', 'mouza']) { const v = S(req.query[k], 80); if (v) { sql += ` AND lower(r.${k}) LIKE ?`; a.push('%' + v.toLowerCase().replace(/[%_]/g, '') + '%'); } }
    const cid = L.int(req.query.client_id); if (cid) { sql += ' AND r.client_id=?'; a.push(cid); }
    raw.forEach((w, i) => { sql += ' AND (r.skey LIKE ? OR r.skey LIKE ?)'; a.push('%' + w.replace(/[%_]/g, '') + '%', '%' + (fol[i] || w).replace(/[%_]/g, '') + '%'); });
    sql += ' ORDER BY r.updated_at DESC, r.id DESC LIMIT 200';
    res.json({ site: SITE, rows: db.prepare(sql).all(...a).map(shape), q });
  });
  app.get('/api/land/:id', L.office, (req, res) => {
    const r = mine(req, req.params.id); if (!r) return res.status(404).json({ error: 'Not found.' });
    const h = db.prepare('SELECT id, fetched_on, saved_at FROM land_history WHERE record_id=? AND tenant_id=? ORDER BY id DESC LIMIT 20').all(r.id, T(req));
    res.json({ record: shape(r), raw_text: r.raw_text, history: h, note: NOTE });
  });

  // save. The same plot in the same khatian and mouza is ONE record: saving it again updates it and keeps the earlier copy in its history.
  app.post('/api/land', L.office, (req, res) => {
    const b = req.body || {}, f = clean(b), t = T(req);
    if (!f.district || !f.mouza || (!f.khatian_no && !f.plot_no)) return res.status(400).json({ error: 'District, mouza and a khatian or plot number are needed.' });
    const cid = L.int(b.client_id) || null, mid = L.int(b.matter_id) || null;
    if (cid && !clientOk(req, cid, res)) return;
    if (mid && !db.prepare('SELECT 1 FROM matters WHERE id=? AND tenant_id=?').get(mid, t)) return res.status(404).json({ error: 'Case not found.' });
    const raw = String(b.raw_text || '').slice(0, 60000), skey = LP.searchKey(f);
    const lc = (x) => String(x || '').toLowerCase();
    const old = db.prepare('SELECT * FROM land_records WHERE tenant_id=? AND deleted_at IS NULL AND lower(district)=? AND lower(block)=? AND lower(mouza)=? AND lower(khatian_no)=? AND lower(plot_no)=? AND plot_kind=?')
      .get(t, lc(f.district), lc(f.block), lc(f.mouza), lc(f.khatian_no), lc(f.plot_no), f.plot_kind);
    const cols = [f.district, f.block, f.mouza, f.jl_no, f.khatian_no, f.plot_no, f.plot_kind, JSON.stringify(f.owners), f.share, f.area, f.area_decimal, f.land_class, f.remarks, f.mutation_status, raw, skey, f.fetched_on];
    let id;
    if (old) {
      db.prepare('INSERT INTO land_history(record_id,tenant_id,fetched_on,raw_text,snapshot) VALUES (?,?,?,?,?)').run(old.id, t, old.fetched_on, old.raw_text, JSON.stringify(shape(old)));
      db.prepare('UPDATE land_records SET district=?,block=?,mouza=?,jl_no=?,khatian_no=?,plot_no=?,plot_kind=?,owners=?,share=?,area=?,area_decimal=?,land_class=?,remarks=?,mutation_status=?,raw_text=?,skey=?,fetched_on=?,client_id=COALESCE(?,client_id),matter_id=COALESCE(?,matter_id),updated_at=CURRENT_TIMESTAMP WHERE id=?').run(...cols, cid, mid, old.id);
      id = old.id;
    } else {
      id = db.prepare('INSERT INTO land_records(tenant_id,user_id,client_id,matter_id,district,block,mouza,jl_no,khatian_no,plot_no,plot_kind,owners,share,area,area_decimal,land_class,remarks,mutation_status,raw_text,skey,fetched_on) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(t, req.user.id, cid, mid, ...cols).lastInsertRowid;
    }
    D.audit(t, req.user.id, old ? 'land_update' : 'land_add', 'land', id, `${f.mouza} kh ${f.khatian_no} pl ${f.plot_no}`.slice(0, 80), L.ip(req));
    res.json({ ok: true, id, updated: !!old });
  });
  app.put('/api/land/:id', L.office, (req, res) => {
    const r = mine(req, req.params.id); if (!r) return res.status(404).json({ error: 'Not found.' });
    const b = req.body || {}, f = clean({ ...shape(r), ...b, fetched_on: b.fetched_on || r.fetched_on });
    const cid = b.client_id === undefined ? r.client_id : (L.int(b.client_id) || null); if (cid && cid !== r.client_id && !clientOk(req, cid, res)) return;
    db.prepare('UPDATE land_records SET district=?,block=?,mouza=?,jl_no=?,khatian_no=?,plot_no=?,plot_kind=?,owners=?,share=?,area=?,area_decimal=?,land_class=?,remarks=?,mutation_status=?,skey=?,fetched_on=?,client_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?')
      .run(f.district, f.block, f.mouza, f.jl_no, f.khatian_no, f.plot_no, f.plot_kind, JSON.stringify(f.owners), f.share, f.area, f.area_decimal, f.land_class, f.remarks, f.mutation_status, LP.searchKey(f), f.fetched_on, cid, r.id);
    D.audit(T(req), req.user.id, 'land_edit', 'land', r.id, '', L.ip(req)); res.json({ ok: true });
  });
  app.delete('/api/land/:id', L.office, (req, res) => {
    const r = mine(req, req.params.id); if (!r) return res.status(404).json({ error: 'Not found.' });
    if (!['admin', 'advocate'].includes(req.user.role) && r.user_id !== req.user.id) return res.status(403).json({ error: 'Only the person who saved it, or an advocate or admin, can remove a record.' });
    db.prepare('UPDATE land_records SET deleted_at=CURRENT_TIMESTAMP WHERE id=?').run(r.id); D.audit(T(req), req.user.id, 'land_delete', 'land', r.id, '', L.ip(req)); res.json({ ok: true });
  });

  // Word / PDF. Headings and the source line can each be switched off for printing.
  const specOf = (r, o = {}) => {
    const x = shape(r), sections = [];
    if (o.head !== false) sections.push({ heading: 'Location', kv: [['District', x.district], ['Block', x.block], ['Mouza', x.mouza], ['J.L. No.', x.jl_no]] });
    sections.push({ heading: o.head === false ? '' : 'Record', kv: [['Khatian No.', x.khatian_no], ['Plot (Dag) No.', [x.plot_no, x.plot_kind].filter(Boolean).join('  ')], ['Land class', x.land_class], ['Area', x.area + (x.area_decimal != null && !/decimal|dec\b|শতক/i.test(x.area) ? `  (= ${x.area_decimal} decimal)` : '')], ['Share', x.share], ['Mutation status', x.mutation_status], ['Remarks', x.remarks]] });
    sections.push({ heading: o.head === false ? '' : 'Recorded owner(s)', cols: [{ h: 'No.', w: 1 }, { h: 'Name', w: 8 }], rows: x.owners.map((n, i) => [String(i + 1), n]) });
    if (o.source !== false) sections.push({ heading: o.head === false ? '' : 'Source', text: `Banglar Bhumi (${SITE}) — fetched on ${x.fetched_on || ''}. ${NOTE}` });
    return { firm: '', title: `Land record — ${[x.mouza, x.khatian_no ? 'Khatian ' + x.khatian_no : '', x.plot_no ? 'Plot ' + x.plot_no : ''].filter(Boolean).join(', ')}`, subtitle: [x.district, x.block].filter(Boolean).join(' · '), sections };
  };
  const fname = (r) => (`Land record ${r.mouza} kh ${r.khatian_no} pl ${r.plot_no}`.replace(/[^\w .-]/g, '_').replace(/\s+/g, ' ').slice(0, 80).trim() || 'Land record');
  app.get('/api/land/:id/export/:fmt', L.office, async (req, res) => {
    const r = mine(req, req.params.id), fmt = req.params.fmt; if (!r) return res.status(404).json({ error: 'Not found.' }); if (!['docx', 'pdf'].includes(fmt)) return res.status(400).json({ error: 'Choose docx or pdf.' });
    try { EX.send(res, await EX.build(specOf(r, { head: req.query.head !== '0', source: req.query.source !== '0' }), fmt), fmt, fname(r)); } catch (e) { res.status(500).json({ error: 'Could not make the file.' }); }
  });
  // file it in the client's "Land Records" folder (made if missing), as Word or PDF
  app.post('/api/land/:id/to-client', L.office, async (req, res) => {
    const r = mine(req, req.params.id); if (!r) return res.status(404).json({ error: 'Not found.' });
    const b = req.body || {}, cid = L.int(b.client_id) || r.client_id, kind = b.kind === 'docx' ? 'docx' : 'pdf', t = T(req), H = app.locals.fsHelpers;
    if (!clientOk(req, cid, res)) return; if (!H) return res.status(503).json({ error: 'Files are not ready yet.' });
    try {
      H.seed(t, cid, req.user.id);
      const f = db.prepare("SELECT id FROM fs_nodes WHERE tenant_id=? AND client_id=? AND parent_id IS NULL AND kind='folder' AND deleted_at IS NULL AND lower(name)='land records'").get(t, cid);
      const parent = f ? f.id : H.ensurePath(t, cid, ['Land Records'], req.user.id, false);
      const buf = await EX.build(specOf(r), kind), out = await H.putFile(t, { clientId: cid, parent, name: fname(r) + '.' + kind, buffer: buf, mime: EX.MIME[kind], uid: req.user.id, visible: false });
      if (!r.client_id) db.prepare('UPDATE land_records SET client_id=? WHERE id=?').run(cid, r.id);
      D.audit(t, req.user.id, 'land_to_client', 'fs', out.id, out.name.slice(0, 80), L.ip(req)); res.json({ ok: true, name: out.name });
    } catch (e) { res.status(500).json({ error: 'Could not file the record.' }); }
  });
};
module.exports.NOTE = NOTE;
