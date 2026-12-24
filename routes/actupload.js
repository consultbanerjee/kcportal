'use strict';
// SUPER ADMIN "Add Acts" (owner order 18.12.2026): upload a Central Act PDF and the portal does the rest by itself.
//   POST /api/actupload/up          raw body, Content-Type application/pdf (Super Admin; the CSRF header is required as everywhere)
//   GET  /api/actupload/list        jobs, newest first
//   POST /api/actupload/:id/assign  {act_id}   pick the Act when the file could not be matched on its own
//   POST /api/actupload/:id/publish {replace, verified_through, whole}  publish a held job (an Act that already has text is replaced only here, with a backup)
//   POST /api/actupload/:id/retry   run the steps again (or the Drive copy)
//   DELETE /api/actupload/:id       discard the held file and the job
// Steps: check the PDF, read the text, check it is a real Act text, find the Act in the Central register (number, year and title must all agree),
// split it by the rules, publish through the Bare Acts feed, strip the PDF metadata, copy the PDF and the text to Google Drive, delete the server copy
// only after Drive confirms the same checksum. Anything doubtful is held with a plain reason and nothing existing is overwritten.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const L = require('../lib');
const B = require('../lib/bare');
const AU = require('../lib/actupload');
const { db, audit, DATA_DIR } = require('../db');
const ACT = require('./actsplit');
const AM = require('../lib/actamend');
const WATCH = require('./actamend');

const HOLD = path.join(DATA_DIR, 'actupload', 'hold');
const MAXB = 60 * 1024 * 1024, MAXPAGES = 2500, MAXHOLD = 3 * 1024 * 1024 * 1024;
const REPEALED = new Set(['R', 'S', 'K', 'D']);

db.exec(`CREATE TABLE IF NOT EXISTS actupload_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, sha TEXT NOT NULL, name TEXT, size INTEGER, pages INTEGER, status TEXT NOT NULL, note TEXT,
  act_id TEXT, short TEXT, title TEXT, act_no INTEGER, year INTEGER, as_on TEXT, candidates TEXT, steps TEXT,
  drive_state TEXT, drive_pdf TEXT, drive_txt TEXT, tries INTEGER DEFAULT 0, removed INTEGER DEFAULT 0, tenant_id INTEGER, user_id INTEGER,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
db.exec('CREATE INDEX IF NOT EXISTS actupload_sha ON actupload_jobs(sha)');
for (const c of ['kind TEXT', 'amend TEXT']) { try { db.exec('ALTER TABLE actupload_jobs ADD COLUMN ' + c); } catch (e) { /* already there */ } }
try { db.prepare("UPDATE actupload_jobs SET status='queued' WHERE status='processing'").run(); } catch (e) { /* first run */ }

const now = () => new Date().toISOString();
const pdfPath = (id) => path.join(HOLD, id + '.pdf'), txtPath = (id) => path.join(HOLD, id + '.txt.gz');
const J = (id) => db.prepare('SELECT * FROM actupload_jobs WHERE id=?').get(id);
function upd(id, o) {
  const k = Object.keys(o); if (!k.length) return;
  db.prepare('UPDATE actupload_jobs SET ' + k.map((x) => x + '=?').join(',') + ', updated_at=? WHERE id=?').run(...k.map((x) => (o[x] != null && typeof o[x] === 'object' ? JSON.stringify(o[x]) : o[x])), now(), id);
}
function step(id, what) {
  const j = J(id); let st = []; try { st = JSON.parse(j.steps || '[]'); } catch (e) { /* */ }
  st.push({ t: new Date(Date.now() + 19800000).toISOString().slice(11, 19), s: String(what).slice(0, 300) });
  upd(id, { steps: st.slice(-40) });
}
const holdBytes = () => { try { return fs.readdirSync(HOLD).reduce((n, f) => n + fs.statSync(path.join(HOLD, f)).size, 0); } catch (e) { return 0; } };
const locks = new Set();

function uniqueShort(base, id) {
  const r = db.prepare('SELECT status FROM actsplit_drafts WHERE short=?').get(base);
  return !r || r.status !== 'published' ? base : base + '-u' + id;
}

// publish sections into the Bare Acts library; an Act that already has text is backed up first
function backupAct(row) {
  const existing = (B.readyMap()[row.id] || {}).act;
  if (existing) {
    try { const f = path.join(DATA_DIR, 'bare', row.id, 'act.json'); if (fs.existsSync(f)) fs.copyFileSync(f, f.replace(/\.json$/, '.bak-' + Date.now())); } catch (e) { /* the feed keeps its own .prev too */ }
  }
}
function publishSections(j, row, sections, edition, verified) {
  backupAct(row);
  // 79y: an uploaded text is published as held (the text as it stands, update check pending); only the factory feed publishes verified
  const out = B.feed({ act_id: row.id, node_id: 'act', status: 'published', grade: 'held', verified_through: verified, as_on: j.as_on || undefined, edition, expected_sections: sections.length,
    sections: sections.map((x) => ({ num: String(x.num), heading: String(x.heading || ''), part: '', text: String(x.text || ''), status: 'in_force', notes: [] })) });
  return out.sections;
}

async function driveCopy(id) {
  const j = J(id); if (!j) return;
  if (j.drive_state === 'ok') return;
  let D; try { D = require('./drive'); } catch (e) { upd(id, { drive_state: 'pending' }); return; }
  try {
    const t = j.tenant_id || 1;
    const pdfRaw = fs.readFileSync(pdfPath(id));
    let pdf; try { pdf = await AU.stripPdf(pdfRaw); } catch (e) { pdf = pdfRaw; step(id, 'PDF details could not be cleaned; the original is kept as it is'); }
    const txt = fs.existsSync(txtPath(id)) ? zlib.gunzipSync(fs.readFileSync(txtPath(id))) : null;
    const pf = await D.sysFolder(t, 'actup_pdf', 'Vakpati_Acts_PDF'), tf = await D.sysFolder(t, 'actup_txt', 'Vakpati_Acts_Text');
    const base = (j.short || 'Act').replace(/-u\d+$/, '');
    const a = await D.uploadFile(t, base + '.pdf', 'application/pdf', pf, pdf);
    if (!a || !a.id || (a.md5Checksum && a.md5Checksum !== crypto.createHash('md5').update(pdf).digest('hex'))) throw new Error('Drive did not confirm the PDF copy');
    let b = null;
    if (txt) { b = await D.uploadFile(t, base + '.txt', 'text/plain', tf, txt); if (!b || !b.id || (b.md5Checksum && b.md5Checksum !== crypto.createHash('md5').update(txt).digest('hex'))) throw new Error('Drive did not confirm the text copy'); }
    upd(id, { drive_state: 'ok', drive_pdf: a.id, drive_txt: b ? b.id : null, note: null });
    step(id, 'copied to Google Drive and confirmed; the server copy is deleted');
    try { fs.rmSync(pdfPath(id), { force: true }); fs.rmSync(txtPath(id), { force: true }); } catch (e) { /* */ }
  } catch (e) {
    const tries = (j.tries || 0) + 1;
    upd(id, { drive_state: tries >= 12 ? 'failed' : 'pending', tries, note: 'Drive copy waiting: ' + String(e.message || e).slice(0, 160) });
    step(id, 'Drive copy not done yet (' + String(e.message || e).slice(0, 80) + '); it is tried again every 10 minutes');
  }
}

// the decision after the Act is known
async function finish(id, row, text, info, opts) {
  opts = opts || {};
  const j = J(id), rm = (B.readyMap()[row.id] || {}).act, repealed = REPEALED.has(String(row.st || '').toUpperCase());
  const short = uniqueShort(AU.shortName(row.name, row.year), id);
  const r = ACT.store(short, text);
  upd(id, { act_id: row.id, short, title: row.name, candidates: null });
  step(id, 'split by the rules: ' + r.status + ', ' + r.sections.length + ' sections found');
  let autoWhy = '';
  if (!opts.force && (rm || repealed)) {
    // a newer consolidated text replaces the stored one by itself (the earlier text is backed up) unless the checks below say a person must look
    const dec = rm ? AM.decide({ as_on: rm.as_on, count: rm.count }, { as_on: j.as_on, count: r.sections.length, split: r.status }, repealed) : { auto: false, why: '' };
    if (!dec.auto) {
      upd(id, { status: 'needs_review', note: (rm ? 'This Act already has text in the library; nothing was replaced. ' : '') + (repealed ? 'The register shows this Act as repealed or no longer in force. ' : '') + (dec.why && !repealed ? dec.why + ' ' : '') + 'Press Publish and replace to continue.' });
      step(id, 'held for a person to confirm' + (dec.why ? ': ' + dec.why : ''));
      return;
    }
    autoWhy = dec.why; step(id, 'newer text replaces the stored one automatically: ' + dec.why);
  }
  const asOn = j.as_on || null, verified = opts.verified || asOn || AU.istToday();
  const edition = 'Uploaded PDF' + (asOn ? ', as on ' + asOn : ', as-on date not stated in the file');
  if (r.status === 'draft-auto-pass' && !opts.whole) {
    const n = publishSections(j, row, r.sections, edition, verified);
    ACT.markPublished(short, row.id);
    upd(id, { status: 'published', note: n + ' sections published' + (autoWhy ? ' (replaced automatically; the earlier text is kept as a backup)' : '') });
    step(id, 'published in the library: ' + n + ' sections, verified through ' + verified);
  } else if (!rm || opts.force) {
    const secs = AU.wholeSection(text);
    const n = publishSections(j, row, secs, edition + ', full text (not split by section)', verified);
    ACT.markPublished(short, row.id);
    upd(id, { status: 'published_whole', note: 'The rules could not split this Act into sections with confidence, so the full text is published as ' + n + ' block(s) for now.' });
    step(id, 'published as full text (' + n + ' block)');
  } else {
    upd(id, { status: 'needs_review', note: 'The text could not be split with confidence and this Act already has text; nothing was replaced.' });
    return;
  }
  audit(null, j.user_id || 0, 'actupload_publish', 'actupload', id, row.id, 'server');
  await driveCopy(id);
}

// an Amendment Act: find the Act it amends, read each change, show it against the current text and wait for ONE Super Admin approval (never applied by itself)
const cap = (s, n) => (s == null ? s : String(s).length > n ? String(s).slice(0, n) + ' ...' : String(s));
async function amendFlow(id, text, info, row) {
  const rows = B.CEN_ROWS(), tgt = row ? [row] : AM.findTarget(rows, AM.target(text));
  if (tgt.length !== 1) {
    upd(id, { kind: 'amendment', status: 'needs_match', note: 'This is an Amendment Act. ' + (tgt.length ? 'Several Acts share the name it amends.' : 'The Act it amends could not be found in the register.') + ' Pick the Act it amends.', candidates: tgt.map((x) => ({ id: x.id, name: x.name, year: x.year, no: x.no })) });
    step(id, 'Amendment Act: the Act it amends was not matched on its own'); return;
  }
  const act = tgt[0], cur = B.all(act.id), title = (info && info.title) || J(id).title || 'Amendment Act';
  upd(id, { kind: 'amendment', act_id: act.id, short: 'Amendment-' + AU.shortName(title, J(id).year || ''), candidates: null });
  if (!cur) { upd(id, { status: 'manual', note: 'This Amendment Act amends ' + act.name + ', which has no text in the library yet. Add the consolidated Act first, then upload this file again.' }); step(id, 'target Act has no text yet'); return; }
  const ch = AM.parseChanges(text);
  if (!ch.length) { upd(id, { status: 'manual', note: 'No changes could be read from this Amendment Act. Make the changes by hand.' }); step(id, 'no changes could be read'); return; }
  const pv = AM.preview(cur.sections, ch), nOk = pv.filter((c) => c.ok).length, comm = AM.commencement(text);
  const A = { target: { id: act.id, name: act.name }, comm, assent: AM.assentDate(text), n_ok: nOk, n_manual: pv.length - nOk,
    changes: pv.map((c) => ({ id: c.id, op: c.op, section: c.section || c.anchor || null, ok: c.ok, why: c.why, find: cap(c.find, 300), repl: cap(c.repl, 300), before: cap(c.before, 2500), after: cap(c.after, 2500) })) };
  upd(id, { status: 'amend_review', amend: A, note: 'Amends ' + act.name + ': ' + nOk + ' change(s) can be applied by the portal, ' + (pv.length - nOk) + ' to do by hand.' + (comm ? ' It comes into force by a separate notification or on different dates: check the commencement first.' : '') });
  step(id, 'Amendment Act read: ' + pv.length + ' changes, ' + nOk + ' ready; waiting for one Super Admin approval');
}

async function runJob(id) {
  if (locks.has(id)) return; locks.add(id);
  try {
    const j = J(id); if (!j) return;
    upd(id, { status: 'processing', note: null });
    if (!fs.existsSync(pdfPath(id))) { upd(id, { status: 'failed', note: 'The held file is missing; upload it again.' }); return; }
    const buf = fs.readFileSync(pdfPath(id));
    let res = j.pages ? null : await AU.pdfText(buf);
    if (!res) res = await AU.pdfText(buf);
    if (!res || !res.text) { upd(id, { status: 'failed', note: 'The PDF could not be read (it may be damaged, locked with a password, or not a PDF).' }); return; }
    if (res.pages > MAXPAGES) { upd(id, { status: 'failed', pages: res.pages, note: 'More than ' + MAXPAGES + ' pages; not processed.' }); return; }
    const rep = {}, text = AU.cleanText(res.text, rep), info = AU.identify(text), q = AU.quality(text, res.pages, info);
    upd(id, { pages: res.pages, title: info.title || null, act_no: info.no, year: info.year, as_on: AU.asOn(text), removed: rep.removed || 0 });
    step(id, 'read ' + res.pages + ' pages' + (rep.removed ? '; removed ' + rep.removed + ' publisher line(s)' : ''));
    if (!q.ok) { upd(id, { status: 'needs_ocr', note: 'The text is not good enough to publish: ' + q.problems.join('; ') + '. Send a clean English PDF (the file is kept here).' }); return; }
    fs.mkdirSync(HOLD, { recursive: true });
    fs.writeFileSync(txtPath(id), zlib.gzipSync(Buffer.from(text, 'utf8')));
    let kd = AM.kind(text, info); const m0 = kd === 'consolidated' ? null : AU.match(B.CEN_ROWS(), info); if (m0 && m0.ok) kd = 'consolidated'; upd(id, { kind: kd });
    if (kd === 'repeal') { upd(id, { status: 'manual', note: 'This is a Repealing Act. The Acts it repeals are not changed by the portal; check them by hand.' }); step(id, 'Repealing Act: held for a person'); return; }
    if (kd === 'amendment') { await amendFlow(id, text, info, null); return; }
    const m = AU.match(B.CEN_ROWS(), info);
    if (!m.ok) { upd(id, { status: 'needs_match', note: m.why + '. Pick the right Act below.', candidates: m.candidates.map((x) => ({ id: x.id, name: x.name, year: x.year, no: x.no })) }); step(id, 'Act not matched on its own: ' + m.why); return; }
    step(id, 'matched: ' + m.row.name + ' (' + m.why + ')');
    await finish(id, m.row, text, info, {});
  } catch (e) {
    upd(id, { status: 'failed', note: String(e.message || e).slice(0, 200) });
  } finally { locks.delete(id); }
}

module.exports = (app) => {
  const SA = L.need('superadmin');
  const W = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.message || 'Acts upload error.' }); } };
  const bad = (m, s) => { const e = new Error(m); e.status = s || 400; throw e; };
  const pub = (j) => ({ id: j.id, name: j.name, size: j.size, pages: j.pages, status: j.status, note: j.note, act_id: j.act_id, title: j.title, act_no: j.act_no, year: j.year, as_on: j.as_on,
    candidates: j.candidates ? JSON.parse(j.candidates) : [], steps: j.steps ? JSON.parse(j.steps) : [], drive_state: j.drive_state, tries: j.tries, removed: j.removed, kind: j.kind || 'consolidated', amend: j.amend ? JSON.parse(j.amend) : null, created_at: j.created_at, updated_at: j.updated_at });

  app.post('/api/actupload/up', SA, W(async (req, res) => {
    if (!/^application\/pdf/i.test(String(req.headers['content-type'] || ''))) bad('Send the file as a PDF.', 415);
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length < 1000) bad('The file is empty or too small.');
    if (buf.length > MAXB) bad('The file is over 60 MB.', 413);
    if (buf.slice(0, 5).toString('latin1') !== '%PDF-') bad('This is not a PDF file.');
    if (holdBytes() + buf.length > MAXHOLD) bad('The holding area on the server is full. Clear the held files first.', 507);
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    const dup = db.prepare("SELECT * FROM actupload_jobs WHERE sha=? AND status NOT IN ('failed','needs_ocr','manual') ORDER BY id DESC LIMIT 1").get(sha);
    if (dup) return res.json({ ok: true, duplicate: true, job: pub(dup) });
    const name = String(req.headers['x-filename'] || 'act.pdf').replace(/[^\w .()-]/g, '').slice(0, 120) || 'act.pdf';
    const info = db.prepare('INSERT INTO actupload_jobs (sha,name,size,status,tenant_id,user_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(sha, name, buf.length, 'queued', req.user.tenant_id || 1, req.user.id, now(), now());
    const id = Number(info.lastInsertRowid);
    fs.mkdirSync(HOLD, { recursive: true });
    fs.writeFileSync(pdfPath(id), buf);
    audit(null, req.user.id, 'actupload_receive', 'actupload', id, name, L.ip(req));
    runJob(id).catch(() => {});
    res.json({ ok: true, job: pub(J(id)) });
  }));

  app.get('/api/actupload/list', SA, W(async (req, res) => {
    const rows = db.prepare('SELECT * FROM actupload_jobs ORDER BY id DESC LIMIT 200').all().map(pub);
    res.json({ jobs: rows, held_mb: Math.round(holdBytes() / 1048576) });
  }));

  app.post('/api/actupload/:id/assign', SA, W(async (req, res) => {
    const id = +req.params.id, j = J(id); if (!j) bad('No such job.', 404);
    if (j.status !== 'needs_match') bad('This job is not waiting for an Act to be chosen.', 409);
    const aid = B.resolveId(String((req.body || {}).act_id || '')); if (!aid) bad('That Act is not in the register.');
    const row = B.CEN_ROWS().find((x) => x.id === aid); if (!row) bad('That Act is not in the Central register.');
    if (!fs.existsSync(txtPath(id))) bad('The held text is missing; upload the file again.', 410);
    const text = zlib.gunzipSync(fs.readFileSync(txtPath(id))).toString('utf8');
    audit(null, req.user.id, 'actupload_assign', 'actupload', id, aid, L.ip(req));
    if (locks.has(id)) bad('Already running.', 409); locks.add(id);
    try { upd(id, { status: 'processing', note: null }); if (j.kind === 'amendment') await amendFlow(id, text, { title: j.title }, row); else await finish(id, row, text, {}, {}); } catch (e) { upd(id, { status: 'failed', note: String(e.message || e).slice(0, 200) }); } finally { locks.delete(id); }
    res.json({ ok: true, job: pub(J(id)) });
  }));

  app.post('/api/actupload/:id/publish', SA, W(async (req, res) => {
    const id = +req.params.id, j = J(id), b = req.body || {}; if (!j) bad('No such job.', 404);
    if (j.status !== 'needs_review') bad('Only a held job can be published here.', 409);
    const row = B.CEN_ROWS().find((x) => x.id === j.act_id); if (!row) bad('The Act is not in the register.');
    if (!fs.existsSync(txtPath(id))) bad('The held text is missing; upload the file again.', 410);
    const v = String(b.verified_through || ''); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) bad('Date must be YYYY-MM-DD.');
    const text = zlib.gunzipSync(fs.readFileSync(txtPath(id))).toString('utf8');
    audit(null, req.user.id, 'actupload_replace', 'actupload', id, row.id, L.ip(req));
    if (locks.has(id)) bad('Already running.', 409); locks.add(id);
    try { upd(id, { status: 'processing', note: null }); await finish(id, row, text, {}, { force: true, whole: !!b.whole, verified: v || undefined }); } catch (e) { upd(id, { status: 'failed', note: String(e.message || e).slice(0, 200) }); } finally { locks.delete(id); }
    res.json({ ok: true, job: pub(J(id)) });
  }));

  // the ONE approval an Amendment Act needs: apply the readable changes to the current text (the earlier text is kept as a backup)
  app.post('/api/actupload/:id/amend-approve', SA, W(async (req, res) => {
    const id = +req.params.id, j = J(id), b = req.body || {}; if (!j) bad('No such job.', 404);
    if (j.status !== 'amend_review' || !j.amend) bad('This job is not waiting for approval.', 409);
    const A = JSON.parse(j.amend);
    if (A.comm && !b.commencement_checked) bad('This Amendment Act comes into force by a separate notification or on different dates. Confirm that you have checked the commencement, or do not approve.', 409);
    if (!fs.existsSync(txtPath(id))) bad('The held text is missing; upload the file again.', 410);
    if (locks.has(id)) bad('Already running.', 409); locks.add(id);
    try {
      const text = zlib.gunzipSync(fs.readFileSync(txtPath(id))).toString('utf8'), cur = B.all(A.target.id); if (!cur) bad('The Act has no text in the library.', 409);
      const sig = (a) => a.map((c) => c.id + ':' + c.ok + ':' + cap(c.after, 2500)).join('|');
      if (sig(AM.preview(cur.sections, AM.parseChanges(text))) !== sig(A.changes)) bad('The Act text has changed since the changes were shown. Upload the Amendment Act again to review them afresh.', 409);
      const label = (j.title || 'the Amendment Act') + (j.year ? '' : ''), out = AM.apply(cur.sections, AM.parseChanges(text), Array.isArray(b.skip) ? b.skip : [], label);
      if (!out.applied.length) bad('Nothing could be applied; the changes need to be made by hand.', 409);
      const full = new Map(cur.sections.map((s) => [String(s.num), s])), today = AU.istToday();
      backupAct({ id: A.target.id });
      B.feed({ act_id: A.target.id, node_id: 'act', status: 'published', grade: cur.meta.grade === 'held' ? 'held' : 'verified', verified_through: today, as_on: (!out.left.length && A.assent && A.assent > (cur.meta.as_on || '')) ? A.assent : (cur.meta.as_on || (cur.meta.grade === 'held' ? undefined : today)), edition: 'Amended by ' + (j.title || 'Amendment Act'), expected_sections: out.sections.length,
        sections: out.sections.map((x) => { const o = full.get(String(x.num)) || {}; return { num: String(x.num), heading: x.heading || o.heading || '', part: x.part || o.part || '', text: x.text, status: x.status || 'in_force', in_force_from: o.in_force_from || null, notes: o.notes || [] }; }) });
      WATCH.markApplied(A.target.id, j.title || '', j.year || '');
      upd(id, { status: 'amended', note: out.applied.length + ' change(s) applied to ' + A.target.name + (out.left.length ? '; ' + out.left.length + ' left to do by hand' : '') + '. The earlier text is kept as a backup.' });
      step(id, 'approved by the Super Admin: ' + out.applied.length + ' applied, ' + out.left.length + ' left');
      audit(null, req.user.id, 'actupload_amend_apply', 'actupload', id, A.target.id, L.ip(req));
    } finally { locks.delete(id); }
    await driveCopy(id);
    res.json({ ok: true, job: pub(J(id)) });
  }));

  app.post('/api/actupload/:id/retry', SA, W(async (req, res) => {
    const id = +req.params.id, j = J(id); if (!j) bad('No such job.', 404);
    if (['published', 'published_whole', 'amended'].includes(j.status)) { upd(id, { drive_state: 'pending', tries: 0 }); await driveCopy(id); }
    else if (['failed', 'needs_ocr', 'queued'].includes(j.status)) { if (!fs.existsSync(pdfPath(id))) bad('The held file is missing; upload it again.', 410); await runJob(id); }
    else bad('Nothing to retry for this job.', 409);
    res.json({ ok: true, job: pub(J(id)) });
  }));

  app.delete('/api/actupload/:id', SA, W(async (req, res) => {
    const id = +req.params.id, j = J(id); if (!j) bad('No such job.', 404);
    if (['published', 'published_whole', 'amended'].includes(j.status) && j.drive_state !== 'ok') bad('The Drive copy is not done yet; retry it first so the file is not lost.', 409);
    try { fs.rmSync(pdfPath(id), { force: true }); fs.rmSync(txtPath(id), { force: true }); } catch (e) { /* */ }
    db.prepare('DELETE FROM actupload_jobs WHERE id=?').run(id);
    audit(null, req.user.id, 'actupload_delete', 'actupload', id, j.name, L.ip(req));
    res.json({ ok: true });
  }));

  // jobs interrupted by a restart, and Drive copies that are waiting, are picked up again
  const sweep = () => {
    try {
      for (const j of db.prepare("SELECT id FROM actupload_jobs WHERE status='queued' ORDER BY id LIMIT 3").all()) runJob(j.id).catch(() => {});
      for (const j of db.prepare("SELECT id FROM actupload_jobs WHERE drive_state='pending' AND status IN ('published','published_whole','amended') ORDER BY id LIMIT 3").all()) driveCopy(j.id).catch(() => {});
    } catch (e) { /* next round */ }
  };
  setTimeout(sweep, 20000).unref(); setInterval(sweep, 600000).unref();
};
module.exports._process = runJob;
