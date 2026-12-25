'use strict';
// One-time import of cases exported from Mercury.lawyer (owner request 16-12-2026).
//  POST /api/import/mercury   (firm Admin, or Super Admin with firm_id) body { cases: [...compact Mercury cases...], dry: true|false }
// Each Mercury case becomes a case (matter) of the firm, plus one hearing row so the Hearing Board shows its next date.
// Every imported case goes under ONE placeholder client with no portal login, so no real client can see another client's case;
// the firm re-assigns cases to the right client afterwards. A case already imported (same Mercury ID, or same CNR) is skipped,
// so the import can be repeated safely. Nothing is sent to any outside service and no paid court-API call is made.
const L = require('../lib');
const { db, audit } = L;
const { nextNumber } = require('../db');

const PLACEHOLDER = 'Imported cases (to be assigned)', OLD_PLACEHOLDER = 'Mercury import (to be assigned)';
// 79za: no outside product name is shown to a firm. Records written by the earlier import are re-worded once, at start (wording only; nothing is removed).
function reword() {
  try {
    db.prepare('UPDATE clients SET name=? WHERE name=?').run(PLACEHOLDER, OLD_PLACEHOLDER);
    db.prepare("UPDATE clients SET notes=REPLACE(notes,'imported from Mercury.lawyer on','imported on') WHERE notes LIKE '%imported from Mercury.lawyer on%'").run();
    db.prepare("UPDATE hearings SET purpose='Imported' WHERE purpose='Imported from Mercury'").run();
    db.prepare("UPDATE matters SET summary=REPLACE(REPLACE(REPLACE(REPLACE(summary,'Imported from Mercury.lawyer on','Imported on'),'Mercury ID:','Old ID:'),'Mercury tags:','Tags:'),'Added in Mercury on','First added on') WHERE summary LIKE '%Mercury%'").run();
  } catch (e) { /* a table is not there yet: nothing to re-word */ }
}
const iso = (s) => { const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(s || '').trim()); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
const list = (a, n) => (Array.isArray(a) ? a : []).map((x) => L.str(x, 120)).filter(Boolean).slice(0, n);
const pad = (n) => String(n).padStart(4, '0');

module.exports = (app) => {
  reword();
  app.post('/api/import/mercury', L.need('admin', 'superadmin'), (req, res) => {
    const b = req.body || {};
    // A firm Admin imports into their own firm. The platform Super Admin sits outside every firm, so names the firm (default 1 = KC LEGAL).
    const t = req.user.role === 'superadmin' ? (L.int(b.firm_id) || 1) : req.user.tenant_id;
    if (!db.prepare('SELECT id FROM tenants WHERE id=?').get(t)) return res.status(400).json({ error: 'Unknown firm.' });
    const cases = Array.isArray(b.cases) ? b.cases : null;
    if (!cases || !cases.length || cases.length > 100) return res.status(400).json({ error: 'Send between 1 and 100 cases at a time.' });
    const dry = b.dry === true;
    const pfx = (db.prepare('SELECT prefix FROM tenants WHERE id=?').get(t) || {}).prefix || 'KC';
    let client = db.prepare('SELECT id FROM clients WHERE tenant_id=? AND name=?').get(t, PLACEHOLDER);
    const out = { created: 0, skipped: 0, closed: 0, withNextDate: 0, errors: [] };
    const run = db.transaction(() => {
      if (!client && !dry) {
        const r = db.prepare('INSERT INTO clients(tenant_id,name,notes) VALUES (?,?,?)').run(t, PLACEHOLDER, 'Holding client for cases imported on 16-12-2026. Open each case, set the right client, then this client can be removed. It has no portal login.');
        client = { id: r.lastInsertRowid };
      }
      for (const c of cases) {
        const mid = L.str(c.mid, 60), cnr = L.str(c.cnr, 30).toUpperCase(), title = L.str(c.title, 250);
        if (!mid || !title) { out.errors.push('A case without ID or title was left out.'); continue; }
        let dupe = db.prepare('SELECT id FROM matters WHERE tenant_id=? AND summary LIKE ?').get(t, '%Old ID: ' + mid + '%') || db.prepare('SELECT id FROM matters WHERE tenant_id=? AND summary LIKE ?').get(t, '%Mercury ID: ' + mid + '%');
        if (!dupe && cnr) {
          dupe = db.prepare('SELECT id FROM matters WHERE tenant_id=? AND status<>\'deleted\' AND summary LIKE ?').get(t, '%CNR: ' + cnr + '%');
          try { if (!dupe) dupe = db.prepare('SELECT matter_id AS id FROM matter_ecourt WHERE tenant_id=? AND cnr=?').get(t, cnr); } catch (e) { /* table not there */ }
        }
        if (dupe) { out.skipped++; continue; }
        const disposed = /DISPOSED/i.test(L.str(c.group, 30)), status = disposed ? 'closed' : 'open';
        const listing = iso(c.listing), prev = iso(c.prev), added = iso(c.added);
        const summary = L.str([
          'Imported on 16-12-2026. Old ID: ' + mid + (cnr ? '. CNR: ' + cnr : '') + '.',
          c.status ? 'Court status: ' + L.str(c.status, 200) : '',
          list(c.pet, 6).length ? 'Petitioners: ' + list(c.pet, 6).join('; ') : '',
          list(c.res, 6).length ? 'Respondents: ' + list(c.res, 6).join('; ') : '',
          list(c.padv, 6).length ? 'Petitioner advocates: ' + list(c.padv, 6).join('; ') : '',
          list(c.radv, 6).length ? 'Respondent advocates: ' + list(c.radv, 6).join('; ') : '',
          list(c.bench, 4).length ? 'Bench: ' + list(c.bench, 4).join('; ') : '',
          c.act ? 'Act and sections: ' + L.str(c.act, 200) + (c.section ? ', ' + L.str(c.section, 120) : '') : '',
          list(c.tags, 10).length ? 'Tags: ' + list(c.tags, 10).join(', ') : '',
          added ? 'First added on ' + c.added + '.' : '',
        ].filter(Boolean).join('\n'), 3000);
        if (dry) { out.created++; if (disposed) out.closed++; if (listing && !disposed) out.withNextDate++; continue; }
        const { n, year } = nextNumber(t, 'matter'), file_no = `${pfx}/M/${pad(n)}/${year}`;
        const r = db.prepare('INSERT INTO matters(tenant_id,client_id,file_no,title,forum,case_no,opposite_party,stage,status,summary,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
          .run(t, client.id, file_no, title, L.str(c.court, 200), L.str(c.caseNo, 100), L.str(list(c.res, 3).join('; '), 250), L.str(c.status, 100), status, summary, req.user.id);
        const hdate = prev || (disposed ? listing : '') || added || new Date().toISOString().slice(0, 10);
        const next = !disposed && listing ? listing : null;
        db.prepare('INSERT INTO hearings(tenant_id,matter_id,hearing_date,purpose,next_date,source) VALUES (?,?,?,?,?,?)')
          .run(t, r.lastInsertRowid, hdate, 'Imported', next, 'mercury');
        out.created++; if (disposed) out.closed++; if (next) out.withNextDate++;
        audit(t, req.user.id, 'mercury_case_imported', 'matter', r.lastInsertRowid, file_no, L.ip(req));
      }
    });
    try { run(); } catch (e) { return res.status(500).json({ error: 'Import stopped: ' + String(e.message).slice(0, 160) }); }
    res.json(out);
  });
};
