# Handover - 79zb menu clean-up and phone release - 26.12.2026 03:00 IST

Owner order (26.12.2026): "Design" = build and deploy the clean-up proposal of Portal_Health_Report_26-12-2026 (section 9). Release 2 of 2 (79za, the fixes, went live at 01:51 IST). Plain code, no AI at run time. Same for every firm. No feature lost.

## Final menu (admin, everything switched on): 28 strip entries, was 49

- Judgment (4): Search [views: Ask (only when switched on, then first), Search, My firm's judgments], Landmarks [Landmarks, Foreign and pre-1950, Overruled check], Vakpati AI, Articles
- Bare Act (3): Acts [Acts, By subject, Law Sets, Find the Act], Bills, Books [Books, Statutes by subject]
- Case Diary (5): Diary, Cases [Cases, By date, By stage, Kinds of work], Calendar, Tasks, Court tools > Court updates [Cause list, Court search, Court desk], File movement, Limitation, Filing forums, Land Records, Court links
- Documents (4): Folders [Folders, Fetch papers], Drafting, Letters, In-Out Register
- Communication (5): People [Clients, Contacts, Leads, Follow-ups, Consents, Conflict check], Mail, WhatsApp, Chat [Sampark, Website chat, Tickets, Grievance, Chatbot answers], Intake (Consultations)
- Compliance (1), Accounts (2): as before
- Settings (4): Firm [Firm settings, Letter-pad design], Team, My account [My account, My alerts and calendar], Health [Self-test alerts, Activity log, Plan and usage]

## What changed

1. `private/views-tabs.js`: the TABS list only. A screen that left the strip is a view (`also` pill) of another entry; `own` lists keep every path with one owner tab; `fromAlso` entries open the first view the person may see, so each role keeps what it had. No route was renamed or removed. Voice has no menu entry; `/voicenotes` is owned by Documents > Folders and still opens. Home search script tag is now `?v=79zb`.
2. One Acts list: `private/views-acts.js` sends `#/acts` (list) to `#/bareact` when the tab menu is on (`#/acts?list=1` shows the old list; `#/acts/<number>` Act pages unchanged). `private/views-bare.js`: chips In force / Open now, tick "Show repealed Acts" (then All and Repealed only), links keep `preview=1`.
3. `private/views-landmarks.js`: the `jtStrip` row is not drawn with the tab menu; heading spelling. `private/views-compliance.js`: Client register link shown once on the Areas page (the pill with the tab menu, the card with the old menu). `private/views-client.js`, `private/views-home.js`: wording.
4. Phone, up to 820 wide:
   - new `private/views-phone.js` (in `private/manifest.json` core): 25 rows and Show more on `ul.list`, `ol.list`, `ul.bl`, `tbody`, `#lmList`, `#wslist` when more than 30 rows; skips reading screens (`KCPhone.skipPath`); rows are hidden with the class `kc-mh` (screen only, print shows all).
   - `public/app.js`: the 79p table-to-cards helper now runs on many more list screens (`CARD_ON`) and on tables of three columns.
   - `public/style.css` block "79zb: phone release": 44 px minimum for buttons, chips, selects, inputs, list links, card links; `.navarrow` hidden; the view strip `.sn-seg` slides inside itself.
5. Tests: new `test/fix79zb.js` (201); `test/homesearch.js` rewritten for the new menu (728); `test/judgsearch.js` three menu checks reworded. Build Journal row. Version `?v=79zb`, `kc-shell-v79zb`. No new route.

## Checked

Full test list after the last edit: all pass. chatbot (4), upi (6), v5 (1), v53 (1) fail the same way on the unchanged copy. Real browser, window 390 wide, 65 screens on a throw-away portal with 60 clients and 60 cases: every screen 390 wide, no page error, no side arrows.

## Not done, for the next chat

- The old-style menu (Super Admin switch "sections") is unchanged and still lists Voice Notes.
- Court links is still a long page on a phone (many short groups; none is over 30 rows). The Diary "Today" box still sits above the case list.
- Search screen: the row of mode buttons and the court tick boxes are not yet behind one Filters button (proposal item 2).
- Words: "Cases", "Mail", "Chat" are not yet made one word everywhere (proposal item 12); only the spelling Judgment was ordered.
- The Drive folder named "Judgements" in each client folder keeps its name (renaming it is a data job).
- Check boxes inside tables are 26 px (their cell is 44 px high in cards).
