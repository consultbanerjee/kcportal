# Handover - 79w mail hub: sender choice, Sent record, firm mailboxes, inbox fetch - 24.12.2026 22:30 IST

Owner order (24.12.2026): default mail from the portal default sender (info@kclegal.us) only, copy always kept; accounts mail (bills, invoices) through Titan Mail only, copy kept so the send date of a bill can be traced; each law firm has its own e-mail address connected to the portal and reads it from its portal login only; everything runs as plain code on the VPS inside the portal process, no AI at run time.

## What was built

1. **One send function**: `lib/mailhub.js` `send(tid, m)`. Every older caller still calls `aimail.sendMail(tid, m)`, which now only hands over to the hub.
   - `category: 'accounts'` (invoices `routes/invsend.js`, payment reminders `routes/reminders.js`, accounts reports `routes/finalaccts.js`, fee memos `routes/memos.js`): firm's own Titan accounts address (if the Super Admin entered one) -> firm's own mailbox if its SMTP host is Titan -> portal Titan accounts sender -> (only while no Titan sender exists at all) the usual sender, with a note in the Sent record.
   - every other mail: firm mailbox if set up AND module `mailbox` is on for the firm -> else the portal default sender (From shows the firm name, Reply-To the firm contact address).
   - assistant replies (`aimail.sendDue`) go through the hub with `only: 'firm'`.
   - the Mail screen (`routes/webmail.js` send and scheduled send) keeps its own delivery and writes the same record through `hub.record`.
2. **Portal Sent record**: table `mail_sent` (message id, UTC and IST time, sender kind, from, to + cc, subject, category, status sent/failed + error, attachment names, user, Outward number, source, note, copy state). Written on success AND on SMTP failure. Bcc never written (fix79r rule kept).
3. **Sent folder copy (IMAP)**: delivered mail is kept in `mail_sent.raw` as `copy='pending'` and filed by the timer into the Sent folder of the mailbox it went from; 6 tries with a doubling wait, then `copy='failed'`; `raw` is cleared once filed. System mail is never filed. A shared mailbox (default / portal accounts) files another firm's mail only when `mh_copy_all` is ticked (default off) or the firm's own mailbox is that same address. The old opt-out `wm_save_sent` is no longer read.
4. **Inbox fetch**: `hub.tick()` every 60 s (first run 20 s after start, started in `server.js`). Per firm: `pollFirm` -> `pollInbox` through the shared webmail IMAP connection, into table `mail_inbox` (newest 2000 kept; first read takes the newest 50). State in `firm_settings`: `mh_in_uid`, `mh_in_uv`, `mh_in_last`, `mh_in_next`, `mh_in_fail`, `mh_in_err`. Wait doubles per failure up to 240 min. Survives restarts because all state is in the database. Interval = the firm's existing `mail_poll_min` (default 5).
5. **Super Admin**: screen `#/mailhub` (`private/sa-mailhub.js`, menu Platform > Mail senders): default sender, Titan accounts sender, copy rule, firm mailbox table with on/off switch, Sent record of all firms. Firm > Configure > Mail tab: status card, switch, the firm's own Titan accounts sender. Switch = module `mailbox` in `routes/superadmin.js` MODULES + GATES (`/api/wm` closed when off), stored in `sa_off` like the other modules.
6. **Firm**: screen `#/mailsent` (Sent record, own rows only), link in the Mail screen and 7-tab menu, Mailbox card in `#/settings`.

## Settings keys (all in firm_settings; passwords through AI.setSecret, AES-256-GCM)

- default sender, tenant 0: `mail_smtp_host/port/user`, `mail_imap_host/port/user`, `mail_from_name`, secrets `mail_smtp_pass`, `mail_imap_pass`
- accounts sender, tenant 0 (portal) or a firm id: `acct_mail_user`, `acct_mail_name`, secret `acct_mail_pass`; hosts fixed in code to smtp.titan.email:465 / imap.titan.email:993
- `mh_copy_all` (tenant 0), per firm `sa_off` contains `mailbox` when off

## Routes added (in test/routes.lock.json)

GET/PUT `/api/platform/mailhub`, POST `/api/platform/mailhub/test`, GET `/api/platform/mailhub/sent`, PUT `/api/platform/firms/:id/mailbox`, GET `/api/mailhub/status`, GET `/api/mailhub/sent`, GET `/api/mailhub/inbox`; screens `/mailhub`, `/mailsent`; Super Admin tab `mailhub`.

## Owner steps after deploy

1. Super Admin > Platform > Mail senders: enter the default sender (info@kclegal.us, its password, SMTP and IMAP server names and ports), Save, Test login.
2. Same screen: enter the Titan accounts address and password, Save, Test login. Until then bills go through the usual sender and the Sent record carries a note.
3. For each firm: Configure > Mail tab: mailbox address and password (existing form), switch on/off as wanted.
4. DNS: SPF and DKIM of kclegal.us must cover the mail service that info@kclegal.us sends through (Titan records were copied to Cloudflare on 30.11.2026; confirm DKIM passes with a test mail). Each firm's own domain needs its own SPF/DKIM at its mail provider.

## Decisions to confirm with the owner

- Other firms' mail sent through the shared default / accounts mailbox is NOT filed in that mailbox's Sent folder unless "copy rule" is ticked (reason: people who read that mailbox would see another firm's mail). The portal Sent record always has the row.
- Accounts mail uses the usual sender while no Titan sender is set (so bills do not stop on the day of deploy). Entering the Titan accounts sender makes it Titan only.
- The inbox list (`mail_inbox`) is an index (sender, subject, time); the Mail screen still reads the mailbox live. No new "inbox from the index" screen was added.

## Tests

`node test/mailbox.js` (93 checks): sender choice, Sent record on success and failure, accounts -> Titan, Sent folder copies and retry, inbox timer + wait + restart state, two-firm separation, Super Admin switch, no AI, no password in logs.

## Open

- A "resend" button for failed rows in the Sent record.
- `tools/chapters.json` has the new files; `lib/chaptermap.json` / `CHAPTERS.md` were not regenerated (the inventory already lists about 40 older unassigned files).
- The AI e-mail assistant poll (`aimail.poll`) is unchanged and separate; it now also skips a firm whose mailbox is switched off.
