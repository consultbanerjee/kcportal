'use strict';
// Mail hub screens and set-up (79w). The engine is lib/mailhub.js; nothing here calls AI.
//  Super Admin: the portal's default sender, the Titan accounts sender, each firm's mailbox address and its on/off switch, the Sent record of all firms.
//  A firm: its own mailbox status, its own Sent record and its own inbox list. A firm never gets a row of another firm: every query is tied to the signed-in user's firm.
const L = require('../lib');
const AI = require('../aicore');
const H = require('../lib/mailhub');
const { db, audit } = L;
const EMAIL = /^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$/;
const HOST = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,118}[A-Za-z0-9])?$/;

module.exports = (app) => {
  const SA = L.need('superadmin');
  const T = (req) => req.user.tenant_id;
  const firmOf = (id) => db.prepare("SELECT id,name,active FROM tenants WHERE id=? AND kind='firm'").get(L.int(id) || 0);
  const secretIn = (tid, key, v) => { if (typeof v === 'string' && v !== '') AI.setSecret(tid, key, v === '__clear__' ? '' : L.str(v, 300)); };

  /* ---------- Super Admin ---------- */
  const firmRow = (f) => {
    const c = H.firmConf(f.id), s = H.status(f.id), a = H.acctConf(f.id);
    return { id: f.id, name: f.name, active: !!f.active, on: s.on, address: c.imap.user || c.smtp.user || '', receive_ready: H.imapReady(c), send_ready: H.sendReady(c), sending_on: s.sending_on,
      sender: s.sender, accounts: s.accounts, acct_user: a.smtp.user || '', acct_pass_set: !!a.smtp.pass, acct_name: a.fromName || '',
      last_fetch: s.last_fetch, last_error: s.last_error, next_try: s.next_try, fails: s.fails, inbox_n: s.inbox_n, sent_n: s.sent_n, failed_n: s.failed_n };
  };
  app.get('/api/platform/mailhub', SA, (req, res) => {
    const d = H.defConf(), a = H.acctConf(0);
    const one = L.int(req.query.firm) || 0;
    const firms = db.prepare("SELECT id,name,active FROM tenants WHERE kind='firm' ORDER BY id").all().filter((f) => !one || f.id === one).map(firmRow);
    res.json({
      def: { smtp_host: d.smtp.host, smtp_port: d.smtp.port, imap_host: d.imap.host, imap_port: d.imap.port, user: d.smtp.user || d.imap.user || '', pass_set: !!d.smtp.pass, from_name: d.fromName || '', ready: H.sendReady(d), copy_ready: H.imapReady(d) },
      acct: { user: a.smtp.user || '', pass_set: !!a.smtp.pass, from_name: a.fromName || '', ready: H.sendReady(a), smtp_host: a.smtp.host, imap_host: a.imap.host },
      copy_all: H.copyShared(), firms,
      waiting_copies: db.prepare("SELECT COUNT(*) n FROM mail_sent WHERE copy='pending'").get().n, failed_copies: db.prepare("SELECT COUNT(*) n FROM mail_sent WHERE copy='failed'").get().n });
  });
  app.put('/api/platform/mailhub', SA, (req, res) => {
    const b = req.body || {}, d = b.def, a = b.acct;
    if (d) {
      const user = L.str(d.user, 200);
      if (user && !EMAIL.test(user)) return res.status(400).json({ error: 'Enter the default sender address, for example name@firm.com.' });
      for (const k of ['smtp_host', 'imap_host']) if (d[k] !== undefined && d[k] !== '' && !HOST.test(String(d[k]).trim())) return res.status(400).json({ error: 'Enter a valid mail server name.' });
      for (const k of ['smtp_port', 'imap_port']) if (d[k] !== undefined && d[k] !== '') { const n = L.int(d[k]); if (!(n >= 1 && n <= 65535)) return res.status(400).json({ error: 'Enter a valid port number.' }); }
      if (d.user !== undefined) { AI.setS(0, 'mail_smtp_user', user); AI.setS(0, 'mail_imap_user', user); }
      if (d.smtp_host !== undefined) AI.setS(0, 'mail_smtp_host', L.str(d.smtp_host, 120));
      if (d.imap_host !== undefined) AI.setS(0, 'mail_imap_host', L.str(d.imap_host, 120));
      if (d.smtp_port !== undefined && d.smtp_port !== '') AI.setS(0, 'mail_smtp_port', String(L.int(d.smtp_port)));
      if (d.imap_port !== undefined && d.imap_port !== '') AI.setS(0, 'mail_imap_port', String(L.int(d.imap_port)));
      if (d.from_name !== undefined) AI.setS(0, 'mail_from_name', L.str(d.from_name, 100));
      secretIn(0, 'mail_smtp_pass', d.pass); secretIn(0, 'mail_imap_pass', d.pass);
    }
    if (a) {
      const user = L.str(a.user, 200);
      if (user && !EMAIL.test(user)) return res.status(400).json({ error: 'Enter the Titan accounts address, for example accounts@firm.com.' });
      if (a.user !== undefined) AI.setS(0, 'acct_mail_user', user);
      if (a.from_name !== undefined) AI.setS(0, 'acct_mail_name', L.str(a.from_name, 100));
      secretIn(0, 'acct_mail_pass', a.pass);
    }
    if (b.copy_all !== undefined) AI.setS(0, 'mh_copy_shared', b.copy_all ? '1' : '0');   // 79z: on unless switched off here
    audit(null, req.user.id, 'mail_senders_changed', 'platform', 0, [d ? 'default sender' : '', a ? 'accounts sender' : '', b.copy_all !== undefined ? 'copy rule' : ''].filter(Boolean).join(', '), L.ip(req));
    res.json({ ok: true });
  });
  app.post('/api/platform/mailhub/test', SA, async (req, res) => {
    const b = req.body || {}, which = String(b.which || '');
    let c;
    if (which === 'default') c = H.defConf();
    else if (which === 'accounts') { const f = b.firm ? firmOf(b.firm) : null; if (b.firm && !f) return res.status(404).json({ error: 'Firm not found.' }); c = H.acctConf(f ? f.id : 0); }
    else return res.status(400).json({ error: 'Choose the default sender or the accounts sender.' });
    if (!H.sendReady(c)) return res.status(400).json({ error: 'Save the address and the password first.' });
    try { res.json(await require('./aimail').mailer().verify(c)); } catch (e) { res.status(502).json({ error: 'Test failed.' }); }
  });
  // one firm: the mailbox switch (module "mailbox", the same store as the plan's module ticks) and the firm's own Titan accounts sender
  app.put('/api/platform/firms/:id/mailbox', SA, (req, res) => {
    const f = firmOf(req.params.id); if (!f) return res.status(404).json({ error: 'Not found.' });
    const b = req.body || {}, done = [];
    if (b.acct_user !== undefined) { const u = L.str(b.acct_user, 200); if (u && !EMAIL.test(u)) return res.status(400).json({ error: 'Enter the Titan accounts address, for example accounts@firm.com.' }); AI.setS(f.id, 'acct_mail_user', u); done.push('accounts address'); }
    if (b.acct_name !== undefined) { AI.setS(f.id, 'acct_mail_name', L.str(b.acct_name, 100)); done.push('accounts sender name'); }
    if (typeof b.acct_pass === 'string' && b.acct_pass !== '') { secretIn(f.id, 'acct_mail_pass', b.acct_pass); done.push('accounts password'); }
    if (b.on !== undefined) {
      const off = AI.getS(f.id, 'sa_off', '').split(',').filter(Boolean), was = off.slice().sort().join(',');
      const next = b.on ? off.filter((x) => x !== 'mailbox') : Array.from(new Set(off.concat('mailbox')));
      AI.setS(f.id, 'sa_off', next.join(','));
      const now = next.slice().sort().join(',');
      if (now !== was) audit(null, req.user.id, 'firm_modules_changed', 'tenant', f.id, 'off before: ' + (was || 'none') + '; off now: ' + (now || 'none'), L.ip(req));
      if (b.on) { AI.setS(f.id, 'mh_in_next', ''); AI.setS(f.id, 'mh_in_fail', '0'); }   // switched on: read the mailbox at the next minute
      done.push('mailbox ' + (b.on ? 'on' : 'off'));
    }
    audit(f.id, req.user.id, 'firm_mailbox_changed', 'firm', f.id, done.join(', '), L.ip(req));
    res.json({ ok: true, firm: firmRow(f) });
  });
  // 79z: one more round for Sent folder copies that could not be filed (only mail still kept, 7 days)
  app.post('/api/platform/mailhub/copies/retry', SA, (req, res) => {
    const n = H.retryCopies();
    audit(null, req.user.id, 'mail_copies_retry', 'platform', 0, n + ' row(s)', L.ip(req));
    res.json({ ok: true, rows: n });
  });
  app.get('/api/platform/mailhub/sent', SA, (req, res) => {
    const one = L.int(req.query.firm);
    if (one && !firmOf(one)) return res.status(404).json({ error: 'Firm not found.' });
    const names = Object.fromEntries(db.prepare('SELECT id,name FROM tenants').all().map((t) => [t.id, t.name]));
    res.json({ rows: H.sentList(one || null, { cat: req.query.cat, status: req.query.status, q: req.query.q, limit: req.query.limit }).map((r) => ({ ...r, firm: names[r.tenant_id] || '' })) });
  });

  /* ---------- a firm: its own mailbox status, Sent record and inbox list ---------- */
  const OFFICE = L.need('admin', 'advocate', 'staff', 'accounts');
  app.get('/api/mailhub/status', OFFICE, (req, res) => {
    const s = H.status(T(req));
    // a firm is shown addresses only: never a server name, a password or anything of another firm
    res.json({ on: s.on, address: s.address, receive: s.receive, send: s.send, sending_on: s.sending_on, sender: s.sender ? { own: s.sender.kind === 'firm', from: s.sender.from } : null,
      accounts: s.accounts ? { from: s.accounts.from, titan: s.accounts.titan } : null, last_fetch: s.last_fetch, problem: s.fails > 0 && !!s.last_error, sent_n: s.sent_n, failed_n: s.failed_n, inbox_n: s.on ? s.inbox_n : 0 });
  });
  app.get('/api/mailhub/sent', OFFICE, (req, res) => {
    const cat = req.user.role === 'accounts' ? 'accounts' : req.query.cat;   // the accountant sees the bills and other accounts mail
    res.json({ rows: H.sentList(T(req), { cat, status: req.query.status, q: req.query.q, limit: req.query.limit }).map((r) => { const o = { ...r }; delete o.tenant_id; delete o.copy; delete o.copy_tries; delete o.copy_err; delete o.copy_kept; return o; }) });
  });
  app.get('/api/mailhub/inbox', L.need('admin', 'advocate', 'staff'), (req, res) => {
    const t = T(req), u = req.user, Ctl = require('./control');
    if (!H.firmOn(t)) return res.status(403).json({ error: 'The firm mailbox is switched off. Please contact the portal provider.' });
    if (!(u.role === 'admin' || Ctl.canUse(u, 'email') || Ctl.canUse(u, 'mailout'))) return res.status(403).json({ error: 'E-mail is not enabled for you. Please ask your firm administrator.' });
    res.json({ rows: H.inboxList(t, req.query.limit), last_fetch: AI.getS(t, 'mh_in_last', '') });
  });
};
