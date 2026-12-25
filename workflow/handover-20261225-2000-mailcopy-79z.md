# Handover - 79z Sent folder copy of every portal mail - 25.12.2026 20:00 IST

Owner order (24.12.2026, 13:14 IST): the mails sent from the portal shall have a copy in the Sent folder in Titan Mail also. Builds on 79w (lib/mailhub.js). Plain code, no AI at run time, no password in code.

## What changed

1. `lib/mailhub.js`
   - `copyAllowed`: a firm's mail sent through a shared mailbox (default sender, portal Titan accounts sender) is now filed in that mailbox's Sent folder too. Setting `mh_copy_shared` (tenant 0), on unless it is '0'. The old key `mh_copy_all` is no longer read.
   - `pick`: accounts mail, after the portal Titan accounts sender: when the default sender is itself a Titan mailbox it carries accounts mail (`kind: 'accounts'`, `box: 'def'`), no note.
   - `tryCopy` (one row), `flushCopies` (timer), `copyNow(id)` (file one row at once), `retryCopies()` (failed rows whose mail is still kept go back to pending), `dropOldCopies()` (kept mail of failed copies dropped after 7 days, run by the timer). A row is looked at again before filing and one row is filed by one run at a time, so no mail is filed twice.
   - After 6 tries: `copy='failed'`, `copy_err` = mail server reason, `note` gets "Sent folder copy not filed (6 tries)."; `raw` is KEPT (7 days). When filed later the note is removed.
   - `sentList` also returns `copy_tries`, `copy_err`, `copy_kept` (Super Admin only; the firm route strips them and `copy`).
2. `routes/webmail.js`: Mail screen send and scheduled send write the Sent record with `copy: 'pending'` and the mail, then `saveToSent(tid, raw, id)` calls `hub.copyNow(id)`. A failure is left to the hub timer (was: logged only, never retried). A failed send is recorded with `copy: 'none'`.
3. `routes/mailhub.js`: `copy_all` now reads/writes `mh_copy_shared`; new route `POST /api/platform/mailhub/copies/retry` (Super Admin).
4. `private/sa-mailhub.js`: copy state in the Result column of the Sent record (all firms), button "Try these again", new wording of the tick.
5. `tools/bare-import.js`: `matchNames` matches a file name that differs from the mapping only in capitals, spaces or punctuation and sends it under the mapping's short name; clashes are left out and listed; log has a `near` list. The file can be required for tests (no run).
6. Build Journal: rows for 79y go-live/import and 79z. Version `?v=79z`, `kc-shell-v79z`. Route lock: 1 addition.

## Tests

`node test/mailbox.js` 112 checks (93 before), `node test/bareimport.js` 10 (new). Whole test folder run: all pass except chatbot (4), upi (6), v5 (1), v53 (1), which fail the same way on the unchanged GitHub copy (not caused by 79z); webmail test skipped here (needs stand-in mail servers).

## Notes for the next chat

- System mail (password links) is still not filed in a mailbox.
- Mail sent before 79z that was not filed cannot be filed afterwards (text not kept).
- People who read the shared mailboxes (default sender, accounts sender) now see other firms' mail in Sent. The Super Admin can untick it under Mail senders.
- Open from 79w: a "resend" button for failed sends.
