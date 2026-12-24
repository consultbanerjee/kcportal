# Handover - 79x Mail screen opens at once - 24.12.2026

Owner request (24.12.2026): mail lightning fast and up to date on opening, inside the portal, no lag. Plain code, no AI at run time. Builds on 79w (lib/mailhub.js timer and table mail_inbox).

## What changed

1. `routes/webmail.js`
   - New table `wm_snap (tenant_id, kind, key, body, at)`: the last folder list (`kind='folders'`) and the last message lists (`kind='list'`, key = folder, page, per, filter; newest 40 per firm). Helpers snapGet / snapPut / snapEdit / snapMark / snapDrop / snapForget.
   - `GET /api/wm/list`: without `fresh=1` (and without a search) it answers from `wm_snap`; for Inbox page 1 it also uses the portal inbox copy (`hub.indexItems`), alone when nothing is kept yet, or to put mail newer than the kept list at the top. Answer carries `stale: true`. With `fresh=1` it reads the mail server, stores the list, and for Inbox page 1 calls `hub.indexSync`. The old in-memory list cache and the self-call with header x-wm-bg are removed.
   - `GET /api/wm/folders`: never waits unless `fresh=1`; memory (20 s) -> last known list (memory or `wm_snap`) -> Inbox line from the portal copy; refresh runs behind (one at a time per firm). The folder memory is now marked old per firm, not emptied for all firms on any change.
   - flags / move / delete / empty correct the kept lists and the portal inbox copy on the spot; other changes (send, draft, folders) drop the kept lists of non-Inbox folders of that firm only.
   - `GET /api/wm/msg`: answers first, sets the read mark behind; msg / html / att use a mail already kept ready (`cached`) without the mail server. Parsed-mail cache: 200 mails or 150 MB, 30 minutes.
2. `lib/mailhub.js`: column `mail_inbox.item` (ready list line as JSON, built with webmail `rowOf`), `indexItems`, `indexSync`, `indexDrop`, `indexMark`.
3. `private/views-mail.js`: list drawn without waiting for folders/labels; per-folder list memory in the page (`WM.lc`); stale answer -> one more call with `fresh=1`; redraw only on change, scroll kept; read-ahead of the first 8 mails with `peek=1` (`wmPrefetch`, `WM.mc`); opening from read-ahead is immediate and the read mark follows; quiet reloads and the 60 s timer ask the mail server directly; errors keep the list on screen; Show pictures keeps its choice. Nothing in localStorage.
4. Version: `?v=79x` (4 places in public/index.html), `kc-shell-v79x` in public/sw.js. No new route or screen, so test/routes.lock.json is unchanged.

## Notes for the next chat

- Rows fetched by the 79w timer before 79x have no `item`; they are shown from their plain columns (no preview line) until the first fresh read fills them in.
- The first opening for a firm whose inbox the timer has not read yet (and with nothing kept) still reads the mail server once.
- Page 2 onwards, other folders: instant from the second visit (kept list), first visit reads the mail server.
- Not done: push from the mail server (IMAP IDLE) for new mail within seconds; today new mail arrives by the 79w timer (firm setting mail_poll_min, default 5 min) and by the screen's own 60 s refresh while Mail is open.

## Tests

`node test/mailfast.js` (31 checks) and `node test/mailbox.js` (93); the release list of 79w was run again, see the report.
