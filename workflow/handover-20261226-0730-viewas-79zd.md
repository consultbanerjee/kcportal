# Handover - 79zd View as firm (Super Admin only, read only) - 26.12.2026 07:30 IST

Owner order (26.12.2026): "Do something so that you can automatically switch between Super Admin and Law Firm to check in browser." Plain code, no AI at run time. Same for every firm. Not touched: Compliance, Sampark, Falta SEZ, BMS.

## What the owner gets

- Signed in as Super Admin: a small list "View as firm" (side panel on a wide screen, top bar on a phone). Choose a firm.
- The portal then shows exactly what that firm's Administrator sees: same menu, screens, data, module switches.
- A brown bar stays on top of every screen: "Viewing as <firm> - read only" with the button "Back to Super Admin" (one tap).
- Nothing can be changed while viewing. It ends by itself after 60 minutes without use (4 hours at most).

## Design check (Fable), done before the code was written; set down here

Threats looked at, and the answer built for each:

1. A firm user starts a view (rise in rights). Answer: start and firm list need a real Super Admin session (`L.need('superadmin')`); the check in the middle (`mw`) does nothing unless `req.user.role === 'superadmin'` AND a row exists for this session. A row planted for a firm user's session is ignored (tested). A view cannot start a view: inside a view only `/api/viewas/*` and `/api/logout` are answered with the real identity.
2. Cross-site start. Answer: start and stop are POST, so the existing CSRF header check applies (tested without the header: 403).
3. The view changes the firm's data. Answer, three layers, all on the server:
   a. every POST, PUT, PATCH, DELETE is refused 403 before any route runs;
   b. reading routes that write on the side (mark as read, counters, audit, seeds): `lib/viewguard.js` marks the request (AsyncLocalStorage) and every database statement that is not read-only is skipped for its length, also inside transactions, `RETURNING` statements and `db.exec`;
   c. things that leave the server: `refuse()` at the mail send points (`lib/mailhub.js` send, `routes/webmail.js` deliver, `routes/aimail.js` realSend), WhatsApp (`routes/whatsapp.js` graph, sendDocument) and the number series (`db.js` nextNumber). Payments need a POST, so (a) closes them. `GET /api/storage/connect` and `callback` are refused. `GET /api/wm/msg` is forced to `peek=1`, so opening a mail does not set the read mark on the firm's mail server.
4. Write option. The order allowed a separate, labelled option to allow writes "only if you judge it necessary". Judged NOT necessary and NOT built: Back to Super Admin is one tap, the Super Admin already has his own tools for every firm setting, and a write as the firm's Administrator would put actions in the firm's name that the firm did not take. No switch exists (tested).
5. The firm's secrets. Answer: no password, session or token of the firm user is read, made or used. The view hangs on the Super Admin's own session; the table `viewas` stores only the SHA-256 of that session token. `req.user` is a copy of the Administrator's row with `pass_hash`, invite and two-step fields emptied. JSON answers in a view pass through `blank()`: values of fields named like password, secret, token, api key, relay key are emptied (page tokens and ordinary keys are left). `/data/relay.key` is not read anywhere by this code.
6. Another service trusting the cookie. The chat service (sampark) asks the portal `GET /api/me` with the cookie to learn who a visitor is. If that were answered as the firm, the Super Admin would receive a 7-day chat identity of the firm's Administrator, outside the read-only wall. Answer: `/api/me` without the header `X-Requested-With: kcportal` is never substituted; the chat service always sees the Super Admin (tested). No Sampark file was changed.
7. Another Super Admin as target. Answer: only tenants of kind `firm`, active, and only a user with role `admin` in that firm; the platform tenant answers 404 (tested).
8. A view left open. Answer: 60 minutes without a successful call ends it (a refused call does not renew it, so background jobs hitting closed routes cannot keep it alive); hard limit 4 hours; a sweep every 5 minutes closes and logs views with no further request; sign-out ends it; if the firm or its Administrator is switched off it ends.
9. Audit and blame. `viewas_start`, `viewas_stop`, `viewas_expired` with the firm, the Super Admin id and IST times, in the platform log. Any audit line a route writes during a view is redirected to the Super Admin with the prefix `[viewing as <firm>]`; nothing is written against the firm user or into the firm's activity log (tested), so the firm is not "notified" through its log either.
10. The guard leaking. A mark that outlives its request would leave background work read-only. Answer: the mark is switched off when the response closes; a file loaded for the first time during a view runs outside the mark (its table set-up is real); `CREATE` and `ALTER` always pass. Outside a view the wrappers cost one variable test.
11. The firm's users. Not signed out, not messaged; they work normally at the same time (tested in two browsers).

Known limits (accepted):
- The view is "as the Administrator". Advocate, staff, accounts and client views are not built (the owner's 21.12 thought listed them; this order asked for Super Admin and Law Firm).
- Screens that need a POST to show something (Ask AI, AI drafting, some tests) show the read-only message. That is correct: they cost money or write.
- A reading route that calls an outside service which is not mail or WhatsApp (court data, cloud drive listing) still makes the read call. Paid court data is off platform-wide today. A new paid or changing outside call must add `require('./lib/viewguard').refuse()` (see ARCH-FLAGS).
- While a view is open in a browser, the Super Admin screens and any Super Admin job running in that same browser are closed (403) until Back to Super Admin or the time limit. In Browser 1 always tap Back to Super Admin when the check is done.

## Files

- New: `routes/viewas.js` (middleware `mw`, 4 routes, table `viewas`, sweep, `blank`), `lib/viewguard.js` (the guard), `test/viewas.js`.
- Additions: `server.js` (mw after `L.loadUser`, route mount, read-only error to 403), `db.js` (guard installed; `audit`, `nextNumber`), `routes/auth.js` (`view_as` in `/api/me`), `routes/activity.js` (3 plain labels), one `refuse()` line each in `lib/mailhub.js`, `routes/webmail.js`, `routes/aimail.js`, `routes/whatsapp.js` (2).
- Screen: `public/app.js` (`VIEWAS`, `vaBar`, `vaGo`, `vaPick`, `vaFill`; picker in `.who` and `.top` of the Super Admin layout), `public/style.css` (block 79zd).
- `test/routes.lock.json`: + `GET /api/viewas`, `GET /api/viewas/firms`, `POST /api/viewas/start`, `POST /api/viewas/stop`.
- `test/fix79zc.js`: the version line now accepts 79zc or later.
- `ARCH-FLAGS.md`: one line (sign-in and database write path are shared foundations). OWNER TO BE TOLD.
- Version `?v=79zd` (4 places), `kc-shell-v79zd`, home script tag in `private/views-tabs.js`. Build Journal row.

## How Claude uses it in Browser 1

The owner signs in as Super Admin himself (Claude never signs in). Then: choose the firm in "View as firm"; check the firm screens; tap "Back to Super Admin". The routes behind it: `POST /api/viewas/start {firm_id}`, `POST /api/viewas/stop`, `GET /api/viewas` (status), `GET /api/viewas/firms`.

## Checked

See the release line in the Work Log for the test counts of this run. Real browser on a throw-away portal: phone 390 wide and 1280 wide; picker shown only to the Super Admin; bar on top of 19 firm screens, no screen wider than the phone, no page error, top bar sits under the bar when scrolled; a write tried from the page gives the read-only message; the firm's Administrator in a second browser stays signed in, sees no bar and can add a client meanwhile.
