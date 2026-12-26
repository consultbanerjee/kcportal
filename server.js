'use strict';
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const path = require('path');
const L = require('./lib');
const { db } = L;

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"], frameAncestors: ["'none'"], formAction: ["'self'"] } },
}));
// 23.12.2026: the token-protected ingest routes now sit behind the security headers (helmet); they stay ahead of the body parsers and the CSRF check because they take raw uploads from other sites
require("./routes/ingest")(app);require("./routes/ingest-sarthac")(app);
// Fetch Desk uploads arrive from the source page as raw bytes (JSON text or a PDF), up to 40 MB (owner 11.12.2026)
app.use('/api/fetchdesk/up', express.raw({ type: () => true, limit: '40mb' }));
// Super Admin Acts upload: raw PDF bytes, PDF only, up to 60 MB (owner order 18.12.2026)
app.use('/api/actupload/up', express.raw({ type: 'application/pdf', limit: '60mb' }));
app.use('/api/hnlocal', express.text({ type: () => true, limit: '2mb' }));
app.use('/api/actsplit', express.text({ type: () => true, limit: '4mb' })); // Act text from the Mac (owner order 18.12.2026)
app.use('/api/textfix', express.text({ type: () => true, limit: '2mb' })); // local OCR / paragraph-number worker (owner 16.12.2026) // local headnote worker posts text/plain (owner 15.12.2026)
app.use(express.json({ limit: '3mb', verify: (req, _res, buf) => { if (req.url.startsWith('/api/whatsapp/webhook/') || req.url === '/api/payments/razorpay-webhook' || req.url === '/api/payments/cashfree-webhook') req.rawBody = buf; } }));
app.use(cookieParser());
app.use(L.loadUser);
app.use(require('./routes/viewas').mw);   // 79zd: a Super Admin viewing the portal as a firm (read only); does nothing for anyone else
app.use(L.csrfGuard);
app.use(require('./routes/portalctl').mw);
app.use(require('./routes/activity').mw);
app.use(require('./routes/team').gate);
require('./routes/shield')(app);
require('./routes/superadmin')(app);
require('./routes/viewas')(app); // 79zd: View as firm (Super Admin only, read only, audit-logged)
require('./routes/statupdates')(app);
require('./routes/sarthac-admin')(app);
require('./routes/actsplit')(app);
require('./routes/grievance')(app);
require('./routes/chatfaq')(app);
require('./routes/contacts2')(app);
require('./routes/clientconsent')(app);
require('./routes/recordings')(app);
require('./routes/voicecmd')(app);
require('./routes/memos')(app);
require('./routes/notes2')(app);
require('./routes/wsextra')(app);
require('./routes/sarthac-fetch')(app);
require('./routes/control')(app);
require('./routes/journal')(app);
require('./routes/wahub')(app);
require('./routes/taskrem')(app);
require('./routes/compliance')(app); // 79s: compliance register for clients (parartha); switched per firm by the Super Admin (module key compliance)
require('./routes/hearboard')(app);
require('./routes/diaryv1')(app);
require('./routes/engineadmin')(app);
require('./routes/vsources')(app);
require('./routes/modules')(app);
require('./routes/practice')(app);
require('./routes/efiling')(app);
require('./routes/finder')(app);
require('./routes/filingprep')(app);
require('./routes/vclinks')(app);
require('./routes/mgap')(app);
require('./routes/mgap2')(app);
require('./routes/samparkbridge')(app);
require('./routes/caseflow')(app);
require('./routes/fetchfiles')(app);
// after a client / lead / matter is saved: push to Google Contacts, and greet a client whose WhatsApp number was just added
// any change to documents or to a client (new reference, rename, upload, move, delete) goes to Google Drive within a moment
app.use((req, res, next) => { if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && /^\/api\/(fs|clients|matters|documents|letters|register|upload|drafts)(\/|$)/.test(req.path)) res.on('finish', () => { if (res.statusCode < 300 && req.user) { try { require('./routes/drive').kick(req.user.tenant_id); } catch (e) {} } }); next(); });
app.use((req, res, next) => { if (['POST', 'PUT', 'PATCH'].includes(req.method) && /^\/api\/(clients|leads|matters)(\/|$)/.test(req.path)) res.on('finish', () => { if (res.statusCode < 300 && req.user) { const t = req.user.tenant_id; try { require('./routes/contacts').touch(t); require('./routes/whatsapp').welcomePending(t).catch((e) => console.error('welcome', e.message)); } catch (e) { console.error(e.message); } } }); next(); });

const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many attempts. Please wait a few minutes.' } });

// First run / upgrade: platform tenant + Super Admin, the KC LEGAL firm and its Admin.
const SUPER_EMAIL = (process.env.SUPERADMIN_EMAIL || 'consultbanerjee@gmail.com').toLowerCase();
const KC_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'kclegal.in@gmail.com').toLowerCase();
const siteUrl = () => process.env.PUBLIC_URL || 'http://localhost:' + (process.env.PORT || 3000);
function invite(userId, label, email) {
  const token = L.rand(24);
  db.prepare('UPDATE users SET invite_token=?, invite_expires=? WHERE id=?').run(token, L.addDays(7), userId);
  console.log(`\n=== FIRST-TIME SETUP: ${label} (${email}) ===\nOpen this link to set the password (valid 7 days):\n${siteUrl()}/#/invite/${token}\n`);
}
function bootstrap() {
  const tpl = require('./routes/template');
  // 1. the KC LEGAL firm (existing installs already have it as the first tenant)
  let firm = db.prepare("SELECT * FROM tenants WHERE kind='firm' ORDER BY id LIMIT 1").get();
  if (!firm) {
    const id = db.prepare('INSERT INTO tenants(name,slug,prefix) VALUES (?,?,?)').run(process.env.FIRM_NAME || 'KC LEGAL', 'kclegal', process.env.FIRM_PREFIX || 'KC').lastInsertRowid;
    firm = db.prepare('SELECT * FROM tenants WHERE id=?').get(id);
    const ct = db.prepare('INSERT INTO consult_types(tenant_id,name,minutes,fee_paise) VALUES (?,?,?,?)');
    ct.run(id, 'Quick consultation', 20, 50000); ct.run(id, 'Detailed consultation', 45, 150000);
  }
  // 2. the platform tenant that only holds the Super Admin (never any client data)
  let plat = db.prepare("SELECT * FROM tenants WHERE kind='platform'").get();
  if (!plat) { const id = db.prepare("INSERT INTO tenants(name,slug,prefix,kind) VALUES ('Platform','platform','PF','platform')").run().lastInsertRowid; plat = { id }; }
  // 3. Super Admin: convert the old administrator account if it is the owner's, else create it
  let sup = db.prepare("SELECT * FROM users WHERE role='superadmin' LIMIT 1").get();
  if (!sup) {
    const old = db.prepare("SELECT * FROM users WHERE email=? AND role='admin' ORDER BY id LIMIT 1").get(SUPER_EMAIL);
    if (old) {
      db.prepare("UPDATE users SET role='superadmin', tenant_id=? WHERE id=?").run(plat.id, old.id);
      db.prepare('DELETE FROM availability WHERE user_id=?').run(old.id);
    } else {
      const r = db.prepare("INSERT INTO users(tenant_id,email,name,role) VALUES (?,?,?,'superadmin')").run(plat.id, SUPER_EMAIL, process.env.SUPERADMIN_NAME || 'Raja Satyajit Banerjee');
      invite(r.lastInsertRowid, 'Super Admin', SUPER_EMAIL);
    }
  }
  // 4. KC LEGAL's own Admin
  if (!db.prepare("SELECT 1 FROM users WHERE tenant_id=? AND role='admin'").get(firm.id)) {
    const r = db.prepare("INSERT INTO users(tenant_id,email,name,role) VALUES (?,?,?,'admin')").run(firm.id, KC_ADMIN_EMAIL, process.env.ADMIN_NAME || 'KC LEGAL Admin');
    invite(r.lastInsertRowid, 'KC LEGAL Admin', KC_ADMIN_EMAIL);
  }
  // 5. every firm gets a document template (KC LEGAL starts with its own letter pad)
  const AIc = require('./aicore');
  if (firm.slug === 'kclegal' && AIc.getS(firm.id, 'ai_drafting_rules_seeded') !== '1') {
    AIc.setS(firm.id, 'ai_drafting_rules_seeded', '1');
    if (!AIc.getS(firm.id, 'ai_drafting_rules')) AIc.setS(firm.id, 'ai_drafting_rules', [
      'The Advocate / Advocate-on-Record named in signature blocks and cover pages is Krishnika Chatterjee, KC LEGAL.',
      'Calcutta High Court writ petitions: service letter to GP/respondents, cover page, index of annexures, list of dates, synopsis, points of law, cause title, SHEWETH paras ("your petitioner states that"), grounds each beginning "FOR THAT", standard jurisdiction / no earlier petition / no alternative remedy / bona fide paras, prayers with Rule NISI and ad-interim relief, affidavit.',
      'Annexures are numbered P-1, P-2 in order of first mention, arranged chronologically. Write: "A copy of the said ___ dated ___ is enclosed herewith and marked as ANNEXURE P-__" (capital letters, not bold). If the document is not available, omit that sentence.',
      'Do not cite other cases by writ petition number or annex them; state the proposition and note that judgments will be handed up at the hearing.',
      'Tribunal / court pleadings (DRT etc.): Bookman Old Style, 12 pt throughout, justified body, centred headings, signature block right-aligned.',
      'Lease deeds for Falta SEZ units: interest on arrear rent at a flat 12% per annum compounded quarterly; rent and charges payable quarterly in advance within the first month of each quarter.',
    ].join('\n'));
  }
  if (AIc.getS(firm.id, 'sa_seeded') !== '1') { AIc.setS(firm.id, 'sa_seeded', '1'); AIc.setS(firm.id, 'sa_plan', 'premium'); AIc.setS(firm.id, 'sa_exempt', '1'); AIc.setS(firm.id, 'sa_ai_bill', '0'); }  // KC LEGAL is the owner's own firm: all modules, never suspended, no AI bill
  for (const f of db.prepare("SELECT * FROM tenants WHERE kind='firm'").all()) tpl.ensureTemplate(f, f.id === firm.id && f.slug === 'kclegal');
}
bootstrap();

require('./routes/auth')(app, limiter);
require('./routes/enquiry')(app, limiter);
require('./routes/core')(app);
require('./routes/team')(app);
require('./routes/activity')(app);
require('./routes/diary')(app);
require('./routes/casedel')(app);
require('./routes/research')(app);
require('./routes/quote')(app);
require('./routes/moves')(app);
require('./routes/business')(app, limiter);
require('./routes/template')(app);
require('./routes/platform')(app);
require('./routes/aiadmin')(app);
require('./routes/aidraft')(app);
require('./routes/aichat')(app);
require('./routes/aimail')(app);
require('./routes/webmail')(app);
require('./routes/mailhub')(app); // 79w MAIL HUB: one sender choice, portal Sent record, per-firm mailbox switch (engine: lib/mailhub.js)
require('./routes/landmarks')(app); // LANDMARKS-TAB
require('./routes/articles')(app); // ARTICLES: public reading section, Super Admin writes (owner 22.12.2026)
require('./routes/ledger')(app); // DOCUMENT LEDGER (owner design 23.12.2026): stages, tiers, heartbeats, needs-owner list
require('./routes/judgreview')(app); // 79q: held-for-review list (flag, never hide), review engine order, benchmark questions, Ask mode
require('./routes/centralacts')(app); // Books > Central Acts (statutes database in VLengine)
require('./routes/lawmap')(app); // Books > Subjects and Acts: subject -> Act -> section notes -> judgments; repeal links both ways
require('./routes/lawsets')(app); // Books > Law Sets (Act + Rules + notifications, house format)
require('./routes/bills')(app); // Books > Bills (every Bill in Parliament, newest first; text by clause)
require('./routes/legalai')(app); // AI-TAB
require('./routes/judgsearch')(app); // Judgment tab "Ask": question -> structured note, no AI (step 2, behind Super Admin switch judg_search)
require('./routes/judgexport')(app);
require('./routes/clientbooks')(app);
require('./routes/portalctl')(app);
require('./routes/board')(app); // Engines Board (75f)
require('./routes/bare')(app); // Bare Act library: Central/State, A to Z, Act -> rules, regulations, notifications (75h)
require('./routes/mercuryimport')(app); // one-time Mercury.lawyer case import, firm Admin only (76)
require('./routes/meet')(app);
require('./routes/whatsapp')(app);
require('./routes/upi')(app);
require('./routes/gateway')(app, limiter);
require('./routes/utrclaims')(app);
require('./routes/payees')(app);
require('./routes/bankstmt')(app);
require('./routes/bankmail')(app);
require('./routes/addressbook')(app);
require('./routes/reminders')(app);
require('./routes/invsend')(app);
require('./routes/calendar')(app);
require('./routes/contacts')(app);
require('./routes/drive')(app);
require('./routes/files')(app);
require('./routes/register')(app);
require('./routes/news')(app);
require('./routes/books')(app);
require('./routes/extras')(app);
require('./routes/alerts')(app);
require('./routes/ecourts')(app);
require('./routes/caseargs')(app);
require('./routes/casehistory')(app);
require('./routes/labels')(app);
require('./routes/caselaw')(app);
require('./routes/land')(app);
require('./routes/schedsend')(app);
require('./routes/voicenotes')(app);
require('./routes/causelist')(app);
require('./routes/scintake')(app);
require('./routes/fetchdesk')(app);
require('./routes/actupload')(app);
require('./routes/actamend')(app);
require('./routes/hnlocal')(app, { getDoc: (...a) => app.locals.getDoc(...a) });
require('./routes/textfix')(app);
require('./routes/masterstatus')(app);
require('./routes/livedesk')(app);
require('./routes/masterboard')(app);
require('./routes/hnoverview')(app);
require('./lib/boardauto').start({ getSeen: () => require('./aicore').getS(0, 'hnlocal_seen', '0'), hnCounts: () => require('./lib/headnote').counts(), fdCounts: () => require('./lib/fetchdesk').counts() });
require('./routes/serverinfo')(app);
require('./routes/guidelines')(app);
require('./routes/finalaccts')(app);
require('./routes/senddoc')(app);

app.get('/chat.js', (req, res, next) => { res.set('Cross-Origin-Resource-Policy', 'cross-origin'); res.set('Cache-Control', 'public, max-age=300'); next(); });
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
const WEB = require('./routes/shield').webRoot();
app.get('/privacy', (req, res) => res.sendFile(path.join(WEB, 'public', 'privacy.html')));
app.use(express.static(path.join(WEB, 'public'), { maxAge: '1h', index: 'index.html', setHeaders: (res, fp) => { if (/\.html$|sw\.js$/.test(fp)) res.set('Cache-Control', 'no-cache'); } }));   // the page shell and service worker are re-checked on every visit (cheap, ETag) so a release shows at once
app.use((err, req, res, _next) => {
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'File is larger than 25 MB.' });
  if (err && err.viewAs) return res.status(403).json({ error: err.message, view_as: true, read_only: true });   // 79zd: a change tried while only viewing a firm
  console.error(err); res.status(500).json({ error: 'Something went wrong.' });
});

// housekeeping: clear expired sessions hourly
setInterval(() => { try { db.prepare('DELETE FROM sessions WHERE expires_at<?').run(L.nowIso()); } catch (e) {} }, 3600000).unref();

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log('Vakpati portal listening on', port));
  require('./routes/aimail').startWorker();
  require('./routes/drive').startWorker();
  require('./routes/causelist').startWorker();
  require('./lib/vclinks').startWorker();
  require('./routes/mgap').startWorker();
  require('./routes/mgap2').startWorker();
  require('./routes/serverinfo').startWorker();
  require('./routes/guidelines').startWorker();
  require('./routes/meet').startWorker();
  require('./routes/payees').startWorker();
  require('./routes/bankmail').startWorker();
  require('./routes/reminders').startWorker();
  require('./routes/moves').startWorker();
  require('./routes/clientnotice').startWorker();
  require('./routes/diary').startWorker();
  require('./routes/invsend').startWorker();
  require('./routes/schedsend').startWorker();
  require('./routes/calendar').startWorker();
  require('./routes/contacts').startWorker();
  require('./routes/news').startWorker();
  require('./routes/superadmin').startWorker();
  require('./routes/extras').startWorker();
  require('./routes/alerts').startWorker();
  require('./routes/ecourts').startWorker();
  if (app.locals.hnDraftStart) app.locals.hnDraftStart(); // Gemini headnote drafts (owner 11.12.2026)
  require('./routes/caseargs').startWorker();
  require('./routes/casehistory').startWorker();
  require('./routes/wahub').startWorker();
  require('./routes/webmail').startWorker();
  require('./lib/mailhub').startWorker(); // 79w: Sent folder copies and the inbox fetch of every firm mailbox, on a timer (no AI)
}
module.exports = app;
