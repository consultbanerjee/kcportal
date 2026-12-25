# Handover - 79zc leftovers of the clean-up release - 26.12.2026 03:15 IST

Owner order (26.12.2026): "Please check with Fable and fix as necessary." Release 79zb was found live already (the auto-deploy helper had put it up); this release fixes what its handover listed as left. Plain code, no AI at run time. Same for every firm. No route added or removed.

## What changed

1. Citations (owner: no law-report name beside a case name, no publisher or source name anywhere visible).
   - One rule, two copies that must stay the same: `lib/citeshow.js` (`show`) on the server and `cshow` / `CSHOW_RX` at the top of `public/app.js`.
   - Shown: the neutral citation (2024 INSC 12, 2024:CHC-AS:123, 2023:DHC:4567-DB) and the page of the court's own reports (S.C.R.). Everything else in a citation line is left out of what is drawn.
   - Screens: every `x.citation` that is drawn goes through `cshow` in `private/views-home.js`, `views-landmarks.js`, `views-desk.js`, `views-research.js`, `views-legalai.js`, `views-lawmap.js`, `views-args.js`, `views-find.js`, `views-office.js`, `views-ecourts.js`, `views-acts.js`. Examples in search boxes changed (no report name).
   - Server: `lib/lawreport.js` (Reported in; Precedents cited when built from the stored notes), `lib/exportjudgment.js`, `routes/caselaw.js` (export and saved note), `routes/finder.js`, `lib/judgnote.js` (`cleanCite`).
   - `routes/foreign_seed.json`: two case names carried a report reference inside the name; removed from the name.
   - Not changed: the stored records (search by any citation still works); the text of a judgment; Super Admin working screens (`private/sa-*.js`); AI written answers and argument documents; "Precedents cited" and "Case law reference" when they are read from the court's own printed header.
2. Bills list, Overdue filter (`private/views-billing.js`): new `accOverdue(B)`; the list asks `/api/books` and uses its `overdue_ids` and the money left on each bill (`receivables[].invoices[].due_paise`). Count and amount equal the Accounts overview. Fallback when the books do not answer: the old bill-by-bill test. No server change.
3. Court links on a phone (`private/views-repo.js`, `public/style.css` block 79zc): up to 820 wide each section is a `details.repo-fold` card, closed, with its number of links; open when searching or when the page is one section. Wide screens unchanged. A section over 30 rows gets 25 rows and Show more from `private/views-phone.js`.
4. Old-style menu (`public/app.js`): Voice Notes removed from `allNavItems`, `SECTIONS` and `HOME_BOXES`. `#/voicenotes` still opens.
5. Drive folder rename: not needed (owner), skipped.
6. Version `?v=79zc` (4 places), `kc-shell-v79zc`, home script tag in `private/views-tabs.js`. Build Journal row. New `test/fix79zc.js` (163).

## Checked

After the last edit: syntax of every tracked .js, build, boot with a temporary data folder, full test list: homesearch 728, sashell 83, controls 36, shellmig 5, judgrank 3, judgsearch 86, mustwork 1061, judgreview 84, sajudgreview 49, ledger 32, saledger 9, fix79r 110, fix79za 52, fix79zb 201, fix79zc 163, compliance 62, sacompliance 39, mailbox 112, mailfast 31, bare 93, actsplit 47, actamend 35, bareimport 10, sampark 201. Every file in test/ gives the same result as on e235703 (chatbot, upi, v5, v53, run fail the same way on the unchanged copy). Real browser 390 wide on a throw-away portal: Court links folds (16 cards), a card opens on a tap, no screen wider than the phone, no page error, no report name on Home, Search, Landmarks, Foreign, Overruled, Research.

## For the next chat

- A case name stored with a report reference inside the name itself (live data) is still drawn as stored; cleaning names is a data job.
- Search screen filters behind one button, one word for Cases / Mail / Chat, Diary "Today" box position: still open from the 79zb note.
