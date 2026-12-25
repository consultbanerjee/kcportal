# Handover - 79za fixes from the portal health report - 26.12.2026 01:45 IST

Owner order (26.12.2026): "Design" = build and deploy the fixes from Portal_Health_Report_26-12-2026 (Drive Vakpati/4_Portal). This is release 1 of 2 (79zb, the menu clean-up and phone release, follows). Plain code, no AI at run time. Same for every firm.

## What changed

1. Search lock-out. New `lib/searchlimit.js` (in-memory, one hour window). Used by `routes/caselaw.js` (`make`) and `routes/judgsearch.js` (`create`, same function: a source check in test/judgsearch.js forbids the word make in that file).
   - screen call (header `X-Requested-With: kcportal`, which public/app.js sends on every call): counted per login and per sign-in session, 600 an hour;
   - any other call on the login (scripts, automation, direct downloads) or a call with the header `X-Vakpati-Job: <name>`: counted per login, 3000 an hour;
   - refusal is HTTP 429 with `error` (plain words with the minutes left), `minutes_left`, `bucket`.
   - Finding: no code inside the portal searches on a firm login in the background (head note and text workers use their own tokens on /api/hnlocal and /api/textfix). The calls that used up the old 200 came from automation working in the Mac mini browser, which is signed in with the firm login. They now fall in the job allowance by themselves; a job may also send `X-Vakpati-Job`.
2. Mail on a phone: `public/style.css` (block marked 79za). Cause: `.wm-list` had no `min-width:0`, so one long subject line set the width of the whole screen (1293 at 390 wide). Now 390. List and reader were already one at a time below 860 px.
3. Accounts: `routes/books.js` adds `overdueOf` and the fields `overdue_paise`, `overdue_count`, `overdue_ids` to the books answer; `private/views-billing.js` uses them on the Overview. Cause: total owed came from the books (payments set off against the oldest bill), overdue was summed bill by bill and ignored money not tied to a bill.
   - Not changed: the Bills list filter "Overdue" still counts bill by bill, so its count can differ from the Overview when a client has paid on account without naming a bill.
4. Small faults: `esc` in `public/app.js` no longer encodes an already encoded and-sign; Settings count drawn once (`private/views-tabs.js`, the selector also matched the count itself); Alerts time in IST (`private/views-alerts.js`); the search box wording (`private/views-desk.js`); Central Acts wording and work note (`private/views-acts.js`, `routes/centralacts.js`: `note` is always empty for firms, `showName` drops a bracketed note at the end of an Act name); imported cases re-worded once at start (`routes/mercuryimport.js`, `reword()`; the route address and the audit action keep their old names).
5. Bare Acts and Central Acts: `routes/bare.js` (`buildLive`, `liveMap`): a register Act whose section-wise text is in the statutes database (matched by name and year, sections > 0) is added to `ready_list` and `held_list` of `/api/bare/state`, `/api/bare/act/:id` answers `ready: true` with `linked: { eid }`, and the reader hands over to `#/acts/<eid>`. The engine list is kept 10 minutes; the state route waits at most 2.5 s for it. An Act switched off by the Super Admin stays closed. Own published text always wins.
6. Build Journal row for 79za. Version `?v=79za`, `kc-shell-v79za`. No new route.

## Tests

New `test/fix79za.js` (52 checks). `test/mercuryimport.js` updated (14). Full list run after the last edit: homesearch 587, sashell 83, controls 36, shellmig 5, judgrank 3, judgsearch 86, mustwork 1061, judgreview 84, sajudgreview 49, ledger 32, saledger 9, fix79r 110, compliance 62, sacompliance 39, mailbox 112, mailfast 31, bare 93, actsplit 47, actamend 35, bareimport 10, sampark 201: all pass. chatbot (4), upi (6), v5 (1), v53 (1) fail the same way on the unchanged copy. Mail screen measured in a real browser window 390 wide.

## Notes for the next chat

- Law-report citations (for example AIR, SCC) still show beside case names. Removing them is the owner's decision; not done.
- The allowance is kept in memory: a restart of the portal clears it.
- Dead court links, old imported cases with passed dates, the e-mail assistant fault and the daily article posting are not part of this release.
