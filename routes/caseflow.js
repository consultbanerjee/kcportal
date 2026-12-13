'use strict';
// CASE FLOW (owner 12-13.12.2026), same for every firm. Chapter: Practice.
// 1. Cases by client: the list of clients, each with its cases; a client opens to its cases, a case opens to its page.
// 2. A case file for every client: a client need not have a court case, but has a matter (consultation, notice, advice).
//    When the firm's switch is ON, a client with no case gets one "General / Advisory" file automatically, from whichever
//    door the client came in (added by hand, Google Contacts, a lead, an appointment, an import).
//    The switch is OFF until the firm Admin turns it on; "Create the files now" does the same once for existing clients.
// 3. New entry: one form - client; consultation / notice / court case; fee; first note; next date; grievance.
// Nothing here changes existing clients or cases; it only adds.
const L = require('../lib');
const AI = require('../aicore');
const { db, audit, nextNumber } = L;
const T = (req) => req.user.tenant_id, pad = (n, w = 4) => String(n).padStart(w, '0');
const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const autoOn = (t) => AI.getS(t, 'auto_case_file', '0') === '1';
const digits = (s) => String(s || '').replace(/\D/g, '').slice(-10);
const KIND = { consultation: ['Consultation', 'meeting'], notice: ['Notice', 'notice_drafted'], case: ['Court case', 'case_drafted'], advisory: ['Advisory', 'advice'] };

const noFile = (t) => db.prepare('SELECT c.id, c.name FROM clients c WHERE c.tenant_id=? AND NOT EXISTS (SELECT 1 FROM matters m WHERE m.client_id=c.id) ORDER BY c.id').all(t);
function openMatter(t, clientId, userId, f) {
  const { n, year } = nextNumber(t, 'matter');
  const file_no = `${(db.prepare('SELECT prefix FROM tenants WHERE id=?').get(t) || {}).prefix || 'KC'}/M/${pad(n)}/${year}`;
  const r = db.prepare('INSERT INTO matters(tenant_id,client_id,file_no,title,forum,case_no,opposite_party,stage,assigned_to,summary,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(t, clientId, file_no, f.title, f.forum || '', f.case_no || '', f.opposite_party || '', f.stage || '', f.assigned_to || null, f.summary || '', userId || null);
  audit(t, userId || null, f.auto ? 'matter_auto_opened' : 'matter_created', 'matter', r.lastInsertRowid, file_no, f.ip || '');
  try { require('./causelist').onCase(r.lastInsertRowid); } catch (e) {}
  return { id: r.lastInsertRowid, file_no };
}
// a general file for every client that has none (no consent is needed to open a file; consent is asked at the client's own login)
function sweep(t, userId) {
  const out = { opened: 0, waiting_consent: 0 };
  for (const c of noFile(t)) {
    openMatter(t, c.id, userId, { title: `${c.name} - General / Advisory`, stage: 'Advisory', summary: 'General file opened automatically: consultation, notices and advice for this client are kept here until a separate case is opened.', auto: true });
    out.opened++;
  }
  return out;
}

// ---- Kinds of work: an open list. Typing a new kind in the box saves it; Super Admin / firm Admin tidy the list. ----
db.exec("CREATE TABLE IF NOT EXISTS work_kinds (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, name TEXT NOT NULL, stage TEXT NOT NULL DEFAULT 'Consultation', goes_to_court INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0, uses INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')))");
db.exec("CREATE TABLE IF NOT EXISTS matter_work (matter_id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, kind_id INTEGER NOT NULL)");
const STAGES = ['Consultation', 'Notice', 'Court case', 'Advisory'];
const STAGE_KEY = { Consultation: 'consultation', Notice: 'notice', 'Court case': 'case', Advisory: 'advisory' };
const SEED = [['Consultation', 'Consultation', 0], ['Legal notice', 'Notice', 0], ['Reply to a notice', 'Notice', 0], ['Court case - draft, file and appear', 'Court case', 1], ['Appearance only', 'Court case', 1], ['Arbitration', 'Court case', 1], ['Receiver / court-appointed', 'Court case', 1], ['Sale or lease deed', 'Consultation', 0], ['Advisory', 'Advisory', 0]];
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9ऀ-ॿঀ-৿ ]+/g, ' ').replace(/\s+/g, ' ').trim();
function kindsOf(t) {
  if (!db.prepare('SELECT 1 FROM work_kinds WHERE tenant_id=? LIMIT 1').get(t)) { const ins = db.prepare('INSERT INTO work_kinds(tenant_id,name,stage,goes_to_court) VALUES (?,?,?,?)'); db.transaction(() => SEED.forEach((k) => ins.run(t, k[0], k[1], k[2])))(); }
  return db.prepare('SELECT * FROM work_kinds WHERE tenant_id=? ORDER BY uses DESC, name COLLATE NOCASE').all(t);
}
// the kind a typed name stands for: an existing one (a hidden one comes back), else a new one is saved
function resolveKind(t, name, userId, stage) {
  const n = norm(name); if (!n) return null;
  const hit = kindsOf(t).find((k) => norm(k.name) === n);
  if (hit) { if (hit.hidden) db.prepare('UPDATE work_kinds SET hidden=0 WHERE id=?').run(hit.id); return hit; }
  const st = STAGES.includes(stage) ? stage : 'Consultation';
  const r = db.prepare('INSERT INTO work_kinds(tenant_id,name,stage,goes_to_court,created_by) VALUES (?,?,?,?,?)').run(t, String(name).trim().slice(0, 120), st, st === 'Court case' ? 1 : 0, userId || null);
  return db.prepare('SELECT * FROM work_kinds WHERE id=?').get(r.lastInsertRowid);
}

module.exports = (app) => {
  const OFF = L.need('admin', 'advocate', 'staff'), ADMIN = L.need('admin');
  // when a client arrives by any door and the switch is on, open the general file soon after
  app.use((req, res, next) => {
    if (req.method === 'POST' && /^\/api\/(clients|leads|appointments|contacts|import)(\/|$)/.test(req.path)) res.on('finish', () => {
      if (res.statusCode < 300 && req.user && req.user.tenant_id && autoOn(req.user.tenant_id)) setTimeout(() => { try { sweep(req.user.tenant_id, req.user.id); } catch (e) { console.error('caseflow sweep', e.message); } }, 1500).unref();
    });
    next();
  });

  app.get('/api/caseflow/settings', L.office, (req, res) => res.json({ auto: autoOn(T(req)), without_file: noFile(T(req)).length, can_set: req.user.role === 'admin' }));
  app.put('/api/caseflow/settings', ADMIN, (req, res) => { AI.setS(T(req), 'auto_case_file', req.body && req.body.auto ? '1' : '0'); audit(T(req), req.user.id, 'caseflow_auto', 'settings', 0, req.body && req.body.auto ? 'on' : 'off', L.ip(req)); res.json({ auto: autoOn(T(req)) }); });
  app.post('/api/caseflow/backfill', ADMIN, (req, res) => { const r = sweep(T(req), req.user.id); audit(T(req), req.user.id, 'caseflow_backfill', 'matters', 0, JSON.stringify(r), L.ip(req)); res.json(r); });

  // clients with their number of cases and the next date; a person limited to allotted cases sees only those clients and cases
  app.get('/api/caseflow/clients', L.office, (req, res) => {
    const t = T(req), q = '%' + String(req.query.q || '').trim() + '%';
    if (autoOn(t) && ['admin', 'advocate', 'staff'].includes(req.user.role)) { try { sweep(t, req.user.id); } catch (e) {} }
    const lim = app.locals.clientRestricted && app.locals.clientRestricted(req), ts = lim ? app.locals.teamSql(req) : { sql: '', args: [] };
    const rows = db.prepare(`SELECT c.id, c.name, c.phone, c.email,
        (SELECT COUNT(*) FROM matters m WHERE m.client_id=c.id AND m.status<>'deleted'${ts.sql}) AS cases,
        (SELECT COUNT(*) FROM matters m WHERE m.client_id=c.id AND m.status='open'${ts.sql}) AS open_cases,
        (SELECT MIN(h.next_date) FROM hearings h JOIN matters m ON m.id=h.matter_id WHERE m.client_id=c.id AND m.status<>'deleted' AND h.next_date>=?${ts.sql}) AS next_date
      FROM clients c WHERE c.tenant_id=? AND (c.name LIKE ? OR IFNULL(c.phone,'') LIKE ? OR IFNULL(c.email,'') LIKE ?)
      ${lim ? 'AND c.id IN (SELECT m.client_id FROM matters m WHERE 1=1' + ts.sql + ')' : ''} ORDER BY c.name COLLATE NOCASE LIMIT 1000`)
      .all(...ts.args, ...ts.args, today(), ...ts.args, t, q, q, q, ...ts.args);
    res.json({ clients: rows, total: rows.length, without_file: rows.filter((r) => !r.cases).length });
  });


  // conflict check (13.12.2026): is the other side one of our clients, or has this client been the other side on a file?
  app.get('/api/caseflow/conflict', OFF, (req, res) => {
    const t = T(req), n = norm(L.str(req.query.party, 250)); if (n.length < 3) return res.json({ clients: [], files: [] });
    const clients = db.prepare('SELECT id, name FROM clients WHERE tenant_id=?').all(t).filter((c) => { const m = norm(c.name); return m.length >= 3 && (m === n || m.includes(n) || n.includes(m)); }).slice(0, 5);
    const files = db.prepare("SELECT m.id, m.file_no, m.title, c.name AS client FROM matters m JOIN clients c ON c.id=m.client_id WHERE m.tenant_id=? AND m.status<>'deleted' AND m.opposite_party<>''").all(t).filter((m) => { const o = db.prepare('SELECT opposite_party o FROM matters WHERE id=?').get(m.id).o; const x = norm(o); return x.length >= 3 && (x === n || x.includes(n) || n.includes(x)); }).slice(0, 5);
    res.json({ clients, files });
  });
  app.get('/api/caseflow/kinds', OFF, (req, res) => res.json({ kinds: kindsOf(T(req)).filter((k) => !k.hidden || req.query.all === '1'), stages: STAGES }));
  app.post('/api/caseflow/kinds', OFF, (req, res) => {
    const t = T(req), name = L.str(req.body && req.body.name, 120).trim();
    if (!L.must(res, name.length >= 2, 'Type the kind of work.')) return;
    const n = norm(name), same = kindsOf(t).filter((k) => norm(k.name) === n);
    if (same.length) { if (same[0].hidden) db.prepare('UPDATE work_kinds SET hidden=0 WHERE id=?').run(same[0].id); return res.json({ kind: same[0], existed: true }); }
    const like = kindsOf(t).filter((k) => !k.hidden && (norm(k.name).includes(n) || n.includes(norm(k.name)))).slice(0, 5);
    if (like.length && !(req.body && req.body.force)) return res.status(409).json({ error: 'A similar kind of work exists.', choices: like.map((k) => ({ id: k.id, name: k.name })) });
    const k = resolveKind(t, name, req.user.id, req.body && req.body.stage); audit(t, req.user.id, 'work_kind_added', 'work_kind', k.id, k.name, L.ip(req)); res.json({ kind: k });
  });
  app.put('/api/caseflow/kinds/:id', ADMIN, (req, res) => {
    const t = T(req), k = db.prepare('SELECT * FROM work_kinds WHERE id=? AND tenant_id=?').get(L.int(req.params.id), t); if (!k) return res.status(404).json({ error: 'Not found.' });
    const b = req.body || {}, name = b.name !== undefined ? L.str(b.name, 120).trim() : k.name, stage = STAGES.includes(b.stage) ? b.stage : k.stage;
    if (!L.must(res, name.length >= 2, 'Name is required.')) return;
    db.prepare('UPDATE work_kinds SET name=?, stage=?, goes_to_court=?, hidden=? WHERE id=?').run(name, stage, b.goes_to_court !== undefined ? (b.goes_to_court ? 1 : 0) : k.goes_to_court, b.hidden !== undefined ? (b.hidden ? 1 : 0) : k.hidden, k.id);
    audit(t, req.user.id, 'work_kind_changed', 'work_kind', k.id, name, L.ip(req)); res.json({ kind: db.prepare('SELECT * FROM work_kinds WHERE id=?').get(k.id) });
  });
  app.post('/api/caseflow/kinds/:id/merge', ADMIN, (req, res) => {
    const t = T(req), a = db.prepare('SELECT * FROM work_kinds WHERE id=? AND tenant_id=?').get(L.int(req.params.id), t), b = db.prepare('SELECT * FROM work_kinds WHERE id=? AND tenant_id=?').get(L.int(req.body && req.body.into), t);
    if (!a || !b || a.id === b.id) return res.status(400).json({ error: 'Choose a different kind to merge into.' });
    db.transaction(() => { db.prepare('UPDATE matter_work SET kind_id=? WHERE kind_id=? AND tenant_id=?').run(b.id, a.id, t); db.prepare('UPDATE work_kinds SET uses=uses+? WHERE id=?').run(a.uses, b.id); db.prepare('DELETE FROM work_kinds WHERE id=?').run(a.id); })();
    audit(t, req.user.id, 'work_kind_merged', 'work_kind', b.id, a.name + ' -> ' + b.name, L.ip(req)); res.json({ ok: true });
  });

  // the firm's advocates, for "who appeared"
  app.get('/api/caseflow/advocates', OFF, (req, res) => res.json({ advocates: db.prepare("SELECT id, name FROM users WHERE tenant_id=? AND role IN ('admin','advocate') AND IFNULL(active,1)=1 ORDER BY name COLLATE NOCASE").all(T(req)) }));
  // REGISTERED: the case has been filed and given a number. It joins Court Cases (court + number), the cause-list watch starts,
  // and the Case Diary records it, with the next date and, if given, who appeared. Done once per case; doing it again corrects the details.
  app.post('/api/caseflow/registered/:id', OFF, (req, res) => {
    const t = T(req), b = req.body || {}, m = db.prepare('SELECT * FROM matters WHERE id=? AND tenant_id=?').get(L.int(req.params.id), t);
    if (!m) return res.status(404).json({ error: 'Case not found.' });
    if (app.locals.matterAtLeast && !app.locals.matterAtLeast(req, m, 'work')) return res.status(403).json({ error: 'You have view-only access to this case.' });
    const forum = L.str(b.court, 200).trim(), caseNo = L.str(b.case_no, 100).trim(), date = L.isDate(b.date) ? b.date : today();
    if (!L.must(res, forum && caseNo, 'Give the court and the case number.')) return;
    const same = db.prepare("SELECT id, title, file_no FROM matters WHERE tenant_id=? AND id<>? AND status<>'deleted' AND LOWER(TRIM(case_no))=? AND LOWER(TRIM(forum))=?").all(t, m.id, caseNo.toLowerCase(), forum.toLowerCase());
    if (same.length && !b.force) return res.status(409).json({ error: 'This case number is already on another file.', choices: same.map((x) => ({ id: x.id, name: x.file_no + ' - ' + x.title })) });
    const out = { steps: [] };
    db.prepare("UPDATE matters SET forum=?, case_no=?, stage='Court case' WHERE id=?").run(forum, caseNo, m.id);
    audit(t, req.user.id, 'case_registered', 'matter', m.id, forum + ' ' + caseNo, L.ip(req)); out.steps.push(`Registered in ${forum} as ${caseNo}; the case is now in Court Cases`);
    try { require('./causelist').onCase(m.id); out.steps.push('Cause-list watch started'); } catch (e) { out.steps.push('Cause-list watch not started: ' + e.message); }
    try {
      const Diary = require('./diary'), who = { by: req.user.id, byName: req.user.name };
      const ext = 'registered';
      const has = db.prepare('SELECT id FROM matter_diary WHERE matter_id=? AND ext_key=?').get(m.id, ext);
      const note = [forum, caseNo, b.next_date && L.isDate(b.next_date) ? 'Next date: ' + b.next_date : ''].filter(Boolean).join(' · ');
      if (has) db.prepare('UPDATE matter_diary SET entry_date=?, note=?, edited_at=?, deleted_at=NULL WHERE id=?').run(date, note, new Date().toISOString(), has.id);
      else Diary.put(t, m.id, { date, kind: 'filed', title: 'Registered', note, source: 'auto', ext, ...who });
      out.steps.push('Case Diary: registration recorded');
      const names = Array.isArray(b.appeared) ? b.appeared.map((x) => L.str(x, 80)).filter(Boolean) : [];
      if (names.length) { Diary.put(t, m.id, { date: L.isDate(b.appeared_on) ? b.appeared_on : date, kind: 'hearing', title: 'Appeared', note: 'Appeared: ' + names.join(', ') + (L.str(b.purpose, 250) ? ' · ' + L.str(b.purpose, 250) : ''), ...who }); out.steps.push('Case Diary: appearance recorded'); }
    } catch (e) { out.steps.push('Case Diary not written: ' + e.message); }
    if (L.isDate(b.next_date)) { db.prepare('INSERT INTO hearings(tenant_id,matter_id,hearing_date,purpose,outcome,next_date) VALUES (?,?,?,?,?,?)').run(t, m.id, date, L.str(b.purpose, 250), '', b.next_date); out.steps.push('Next date set'); }
    out.matter_id = m.id; res.json(out);
  });

  // New entry: one form. Steps are done one by one; each later step is skipped (and said so) if it cannot be done.
  app.post('/api/caseflow/entry', OFF, (req, res) => {
    const t = T(req), b = req.body || {}, c = b.client || {}, out = { steps: [] };
    const wk = L.str(b.work, 120).trim() ? resolveKind(t, b.work, req.user.id, b.stage) : null;
    const kind = wk ? (STAGE_KEY[wk.stage] || 'consultation') : (KIND[b.kind] ? b.kind : 'consultation');
    let client = b.client_id ? db.prepare('SELECT * FROM clients WHERE id=? AND tenant_id=?').get(L.int(b.client_id), t) : null;
    if (b.client_id && !client) return res.status(404).json({ error: 'Client not found.' });
    if (!client) {
      const name = L.str(c.name, 150), phone = L.str(c.phone, 30), email = L.str(c.email, 200).toLowerCase();
      if (!L.must(res, name, 'Client name is required.')) return;
      if (!b.force_new) {
        const d = digits(phone), all = db.prepare('SELECT id,name,phone,email FROM clients WHERE tenant_id=?').all(t);
        const dups = all.filter((x) => (d.length === 10 && digits(x.phone) === d) || (email && String(x.email || '').toLowerCase() === email) || x.name.trim().toLowerCase() === name.trim().toLowerCase()).slice(0, 5);
        if (dups.length) return res.status(409).json({ error: 'A client like this already exists.', choices: dups });
      }
      const r = db.prepare('INSERT INTO clients(tenant_id,name,email,phone,address,notes,reference) VALUES (?,?,?,?,?,?,?)').run(t, name, email, phone, L.str(c.address, 400), L.str(c.notes, 1000), L.str(c.reference, 150));
      client = db.prepare('SELECT * FROM clients WHERE id=?').get(r.lastInsertRowid);
      audit(t, req.user.id, 'client_created', 'client', client.id, name, L.ip(req)); out.steps.push('Client added');
      try { require('./drive').kick(t); require('./contacts').touch(t); } catch (e) {}
    } else out.steps.push('Existing client used');
    out.client_id = client.id;
    const opp = L.str(b.opposite_party, 250), date = L.isDate(b.date) ? b.date : today();
    const title = L.str(b.title, 250) || (kind === 'case' ? `${client.name} v. ${opp || '_ _ _ _'}` : kind === 'notice' ? `Notice to ${opp || '_ _ _ _'} (${client.name})` : `${client.name} - ${wk ? wk.name : KIND[kind][0]}`);
    const m = openMatter(t, client.id, req.user.id, { title, forum: L.str(b.forum, 200), case_no: L.str(b.case_no, 100), opposite_party: opp, stage: KIND[kind][0], assigned_to: L.int(b.assigned_to) || null, summary: L.str(b.summary, 3000), ip: L.ip(req) });
    if (wk) { db.prepare('INSERT OR REPLACE INTO matter_work(matter_id,tenant_id,kind_id) VALUES (?,?,?)').run(m.id, t, wk.id); db.prepare('UPDATE work_kinds SET uses=uses+1 WHERE id=?').run(wk.id); out.work = wk.name; }
    out.matter_id = m.id; out.file_no = m.file_no; out.steps.push('Case file ' + m.file_no + ' opened (' + (wk ? wk.name : KIND[kind][0]) + ')');
    const note = L.str(b.note, 3000);
    try {
      const Diary = require('./diary'), dk = kind === 'case' && L.str(b.case_no, 100) ? 'filed' : KIND[kind][1];
      Diary.put(t, m.id, { date, kind: dk, title: KIND[kind][0], note: note || (KIND[kind][0] + ' recorded.'), by: req.user.id, byName: req.user.name }); out.steps.push('Case diary: first entry written');
      const g = L.str(b.grievance, 2000);
      if (g) { Diary.put(t, m.id, { date, kind: 'note', title: 'Grievance recorded', note: g, by: req.user.id, byName: req.user.name }); out.steps.push('Grievance noted in the case diary'); }
    } catch (e) { out.steps.push('Case diary entry not written: ' + e.message); }
    if (L.isDate(b.next_date)) { db.prepare('INSERT INTO hearings(tenant_id,matter_id,hearing_date,purpose,outcome,next_date) VALUES (?,?,?,?,?,?)').run(t, m.id, date, L.str(b.purpose, 250), '', b.next_date); out.steps.push('Next date set'); }
    const fee = Number(b.fee) || 0;
    if (fee > 0) {
      if (['admin', 'advocate', 'accounts'].includes(req.user.role)) {
        try { const inv = require('./business').createInvoice(t, req.user.id, L.ip(req), { client_id: client.id, matter_id: m.id, items: [{ description: L.str(b.fee_for, 250) || ('Professional fee - ' + KIND[kind][0]), qty: 1, rate: fee }] });
          if (inv) { out.invoice = inv; out.steps.push('Invoice drafted'); } else out.steps.push('Invoice not made'); } catch (e) { out.steps.push('Invoice not made: ' + e.message); }
      } else out.steps.push('Invoice not made: your login cannot raise invoices');
    }
    res.json(out);
  });
};
Object.assign(module.exports, { sweep, noFile, autoOn });
