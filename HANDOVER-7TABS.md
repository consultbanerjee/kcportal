# Handover: Vakpati 7-tab shell and search-first Home (14.12.2026)

Working copy: `/home/claude/work/kcportal-build` (base HEAD `51790e7`). Nothing was pushed, deployed or claimed on the server.
Inputs: `design/final-decisions.md` (overrides), `design/design-v1.md` (section E), `design/review-fable.md` (6 blockers fixed; should-fix items done except where listed under "Skipped").

## 1. What it does

- **Default changes nothing.** The new menu is behind a Super Admin switch. Its default is `sections`, which is the old menu, byte for byte the old `layout()` path. The new code (`views-tabs.js`) is not even loaded while the switch is off.
- **When it is switched on** (`ui_shell = tabs7`, or the firm's id is in `ui_shell_firms`), office users (admin, advocate, staff, accounts, telecaller) get:
  - the 7 tabs Judgment, Bare Act, Case Diary, Documents, Communication, Accounts and Settings, using the stable SECTIONS ids nirnay, vidhi, dainandini, kosh, sampark, lekha and sanchalan;
  - a sub-tab strip with "More ▾" on desktop, and "top 3 + All <tab> screens (n)" with a bottom sheet on phones;
  - a 7-slot bottom bar at 400px and wider, and a 5-slot bar (Home, 3 tabs, More) below 400px;
  - a desktop top bar with search, bell, Aa and Dark;
  - a phone "⋯" menu;
  - the search-first Home.
- **Unchanged:** the Super Admin menu and the client-portal menu.
- **Home search:**
  - It sorts each query into one of these kinds: case number (W.P.(A), CS (Comm), CRR 45 of 25 …), next date, hearings on a day (IST), section of an Act (with an alias table), invoice, documents, client, phone, e-mail, CNR, go-to-screen, add client/task, legal question, or a generic search. It also handles Hindi and Bengali command words and Indian digits.
  - It answers from existing endpoints only. No AI call, no paid API and no outside request is made at search time. Engine calls go to the firm's own engine, as on today's screens.
  - Other parts: the Today card (expanded, at most 5 items, kept open or closed per user), scope pills (follow statute queries), recent searches stored per user, voice search (one-time privacy notice, Super Admin switch) and ● Record.
  - AI hook: `window.VakpatiSearchAI`. It is used only when the flag `search_ai` is on **and** an adapter is registered, and only on a tap. Today the flag is off.

## 2. Changed files

### New
| File | What |
|---|---|
| `private/views-tabs.js` | TABS7: tab data (sub-tabs, owned paths, visibility keys), `build()`, `ownerTab()`, `bottom5()` (pure, node-testable); browser part: `draw()` shell, `subnav()`, More popover, phone sheet, ⋯ menu, alert badge on Settings, Home skeleton (`TABS7.home`, first paint with no fetch), lazy loader for `views-home.js`, idle prefetch, Today card on Case Diary › Diary (drawn in `#subtoday`, outside `#view`). In manifest core; app.js loads it only when the switch is on. |
| `private/views-home.js` | HomeQ (pure classifier, act aliases, IST `dateOf`, `allowed`) + HomeUI (intents → existing endpoints, cards, did-you-mean / Client-Cases-Docs preview, mic, scopes, recent, Today) + SearchAI hook. **Not in the manifest**: loaded on demand from `/x/views-home.js`. |
| `test/homesearch.js` | 500 checks: 7 tabs/order, Indian names, unique ownership, every sub-tab link opens a real route, **every screen route in code and lock is owned or is Home/SA/client/public**, role builds (accounts, telecaller, staff, advocate defaults), intent gating (B3), 63 classifier cases, IST dates, no AI/outside call in Home code. |
| `test/ui9.py` | Playwright: default is the old menu; switch on via Super Admin API; Home answers 5 query types; `#/register`, `#/statutes`, `#/?view=classic`; every tab's first screen and every sub-tab at 380px and 1280px with no sideways scroll and tap targets ≥44px; Home at 380px; 5-slot/7-slot bar at 360/420px; switch back = old menu. `--nobuild` skips build.js. |

### Modified
| File | Change |
|---|---|
| `public/app.js` | `tabsOn()`; `navItems()` returns the tabs when on (sets `window.__TABS7`, else `null` (N8)); `layout()` calls `TABS7.draw()` when on (old markup untouched otherwise); alert badge goes to Settings when on (S3); `go()` route options `only` and `yieldIfMe`, **applied only while the shell is on**; `#/statutes` → `only:['superadmin']`; public `/(register\|contact)` → `yieldIfMe` for `register` only (S13); `loadBundle()` skips `views-tabs` unless the switch is on. No route regex, SECTIONS row, cookie or header changed. `allNavItems()` unchanged (S9). |
| `public/index.html`, `public/sw.js` | `?v=73r` → `?v=74a` (4 places); cache `kc-shell-v74a`. Re-check the highest on GitHub just before upload. |
| `public/style.css` | Appended block "v9 7-tab shell" (all rules scoped to `.shell.t7`, `#subnav`, `.sn-*`, `.hs*`, `.bottom.t7`; no class contains "tabs" because of the global `[class*="tabs"]` rule); desktop top bar (S1); 44/48px targets on phones; iPhone input 16px (S10); `.qbar`/`#kcvoice` offsets; record panel pointer rules. |
| `private/manifest.json` | `views-tabs` added after `views-find`. |
| `private/views-office.js` | `/` route: first line hands office users to `TABS7.home(p)` when on, before any fetch (S6); `#/?view=classic` = old dashboard. `/clients?q=`, `/matters?q=`. `/recordings?rec=1`: "Record now" card (phone `capture` input; desktop MediaRecorder opus 32 kbps), one shared `upload()`; "Saved to Documents › Voice". Tasks `?new=1&title=` keeps the text (N7). Settings shows the admin "Getting started" card when on. |
| `private/views-repo.js` | `gtStrip()` / `waStrip()` return when `__TABS7` is set. |
| `private/views-mgap2.js` | Court desk top-bar link only in the old menu (it is Case Diary › More). |
| `private/views-find.js` | Recent searches per user (`kc-find-recent:<id>`, old list copied once); `findForget()`; Ctrl+K footer "Open in Home search" when on. |
| `private/views-voice.js` | "search for X" → `#/?q=` when on. |
| `private/views-landmarks.js` | `#/landmarks?q=`. |
| `private/views-acts.js` | `#/acts/:id?s=&k=` opens that section. |
| `private/sa-core.js` | Super Admin Settings card "Office menu and Home search": menu select, firm ids first, Legal library / Web scope, mic, AI hook. |
| `routes/superadmin.js` | `/api/modules` adds `shell` (default `sections`), `scopes`, `search_ai`, `search_mic`; `PUT /api/platform/settings` accepts `ui_shell`, `ui_shell_firms`, `search_scopes`, `search_ai`, `search_mic`; overview returns them. No new route. |
| `routes/hearboard.js`, `routes/voicecmd.js`, `routes/core.js` (`/api/dates`), `routes/calendar.js` (`build`) | **B1:** `teamSql` allotment scope. |
| `routes/register.js` | **B2:** `scope()` on GET; PATCH/DELETE only on visible rows; exported as `app.locals.registerScope`. |
| `routes/finder.js` | E8: `register` source reads the live `register` table with the B2 scope; old `dak` table kept as key `dak` ("Dak (old)"); files rows carry `drive` only while Drive is connected. |
| `routes/shield.js` | **B5:** `microphone=()` → `microphone=(self)` (camera still off). |
| `routes/journal.js` | Build Journal: v6.7 dated, new v6.8 "this release" entry; VERSION 6.8.0, BUILD_DATE 14 December 2026. |
| `test/mustwork.js` | Additions only: wider SCREEN scan (indented, `[/]`, public/app.js, views-public.js) (S8); 6 `need` lines; runs `test/homesearch.js`. |
| `test/routes.lock.json` | +23 SCREEN entries (additions only; 0 removed; no new API route). |
| `test/team.js` | B1/B2/B3/B4 server checks: board, voice cause list/summary, dates, calendar, register list/PATCH, finder register scope, accounts user gets no clients, 301-case board vs 300-cap `/api/matters`. |
| `test/finder.js` | Register source finds live entries; `dak` kept; no Drive id when Drive is off. |
| `test/ui5.py` | S12: reads `.hero-hi` at `#/?view=classic`. |
| `tools/chapters.json`, `CHAPTERS.md`, `lib/chaptermap.json` | New views in the practice chapter; report regenerated (`node tools/inventory.js`). The regeneration also picked up earlier drift from other chats (Research/Kernel counts, `/vk`), because it is a generated file. |
| `ARCH-FLAGS.md` | Entry added (text in section 5). |

## 3. How to switch on

1. Deploy (section 6). Nothing changes for anyone yet.
2. Super Admin → Settings → card **"Office menu and Home search"**:
   - to try one firm first: put its firm id in "Firms that get the 7 tabs first" and Save;
   - for everyone: set "Office menu for all firms" to **7 tabs + search-first Home**.
3. Users see the change after a reload or a fresh sign-in, because `/api/modules` is read at sign-in.
4. Optional, in the same card: Legal library and Web scope pills (they show "not connected yet"), the microphone (on by default) and the AI hook (off; nothing is connected).

## 4. How to roll back (fastest first)

1. Super Admin → Settings → "Office menu for all firms" = **Old sections (default)**, and clear the firm-id box. After a reload: the old menu, the old Home, gtStrip and waStrip. The register/statutes route options also switch off. No deploy is needed.
2. One person can use `#/?view=classic` for the old dashboard.
3. Code: push a revert of the single merge commit to `main` (autodeploy takes it live in 5 to 9 minutes), or run `bash deploy.sh "<chat>: revert 7-tab"` right after the push. If `/var/log/kcportal-autodeploy.log` says NOT LIVE, push a new commit, because a failed commit is not retried.
4. There are no database migrations. The setting keys `ui_shell`, `ui_shell_firms`, `search_scopes`, `search_ai` and `search_mic` are harmless if left behind.
5. The server fixes (B1, B2, B5, finder) are not behind the switch. They are fixes, and reverting them reopens the leaks.

## 5. ARCH-FLAGS.md line (added)

> 14-12-2026 (7-tab chat) 7-TAB OFFICE SHELL + SEARCH-FIRST HOME - touches the shared menu (layout/navItems/go in public/app.js), a shared security header and case-allotment scoping. (1) Menu: new private/views-tabs.js (TABS7: route->tab ownership as data, SECTIONS ids reused, no route renamed or removed); app.js navItems()/layout() use it only when /api/modules returns shell='tabs7'. Super Admin switch Settings -> "Office menu and Home search": ui_shell 'sections' (DEFAULT, old menu, also the rollback) or 'tabs7'; ui_shell_firms = firm ids that get the 7 tabs first. Super Admin and client-portal menus never change. views-tabs is loaded only when the switch is on; Home search code (private/views-home.js) is lazy-loaded from /x/ and is not in the manifest. (2) go() gains two route options, applied only while the 7-tab shell is on: only:[roles] (#/statutes embed is Super Admin only, firm users reach Statutes by subject) and yieldIfMe(m) (public #/register steps aside for a signed-in office user so the In-Out Register opens; #/contact unchanged). (3) /api/modules adds shell, scopes, search_ai (AI hook flag, default off), search_mic. (4) routes/shield.js Permissions-Policy microphone=() -> microphone=(self) (camera stays off) for Home voice search and Record. (5) Allotment scope (app.locals.teamSql) now applied in /api/hearings/board, /api/voice/causelist, /api/voice/summary, /api/dates, /api/calendar cases; /api/register GET/PATCH/DELETE scoped (app.locals.registerScope); finder 'register' source now reads the live register table (old dak table kept as key 'dak'); finder files rows carry drive id only while Drive is connected. Home search makes no AI call, no paid call and no outside request. Tests: test/homesearch.js (run by mustwork), team.js / finder.js additions, test/ui9.py. Open: Fable review before go-live (ARCH-FLAGS rule); deploy via branch + single merge.

**Build Journal line** (added to `routes/journal.js` as v6.8): "Vakpati 7-tab office menu and search-first Home, behind a Super Admin switch … Fixes shipped with it: Hearing board, cause-list voice answers, court dates and the Calendar now keep a restricted advocate to allotted cases; the In-Out Register list is scoped the same way and search finds register entries; the microphone is allowed for the portal itself."
Also add the same line to the Google Keep note "KC LEGAL LOG BOOK 2". Not done from here.

## 6. Deploy path (B6)

1. On the server, `bash deploy.sh --status`, then `--claim` the files in CHANGED-FILES.txt.
2. Compare the SHA-256 of each file on GitHub with base `51790e7`, and merge first if another chat changed a file. The most likely clashes are `public/app.js`, `public/style.css`, `routes/journal.js` (VERSION), `index.html`/`sw.js` versions and `CHAPTERS.md`.
3. Upload to a branch `tabs7`, not `main`. Run there: `node test/mustwork.js` (it now also runs homesearch.js), `node test/team.js`, `node test/finder.js` and `python3 test/ui9.py`. Get the Fable review on the branch (ARCH-FLAGS rule).
4. Merge to `main` as **one commit**, since autodeploy deploys any push to main after 240 s of quiet.
5. Read `/var/log/kcportal-autodeploy.log`. Only "LIVE" confirms the deploy. Then switch the owner's firm on first (section 3).

## 7. Test results (local, node 22, `npm ci` with headers from /opt/node22)

| Test | Result |
|---|---|
| `node test/mustwork.js` | passed: 902 routes and screens, journal v6.8.0. It runs homesearch.js. |
| `node test/homesearch.js` (new) | 500 passed, 0 failed |
| `node test/team.js` | 48 passed, 0 failed (was 31; +17 new) |
| `node test/finder.js` | 58 passed, 0 failed (was 54; +4 new) |
| register / calendar / voice / advocate / causelist | 24 / 54 / 17 / 50 / 28 passed, 0 failed |
| `python3 test/ui9.py` (with build.js, obfuscated) | ui9 OK |
| `node test/e2e.js` | 198 passed, 8 failed: the **same 8 failures as unmodified code** (booking/payment/chat-lead) |
| `node test/diary.js`, `node test/logins.js` | 1 and 2 failures, **also failing on unmodified code** |
| `python3 test/ui5.py` | fails at the invite step (line 15) **also on unmodified code**; the S12 edit cannot be checked until that is fixed |
| `node tools/inventory.js --check` | complete, 0 hard problems |

`ui9.py` filters one existing console error: `views-workspace.js` has a print button with `onclick=`, which the CSP blocks. This is not from this release.

## 8. Skipped or changed from the design, and why

- **SECTIONS English labels (E1.a) not changed.** The tab names (Judgment, Bare Act, Communication) live in TABS7. This keeps the old menu identical (switch default and rollback, S9). The Indian names still come from SECTIONS.
- **allNavItems() additions (E1.b) not made.** Per S9 they would leak into the rollback menu. The 7-tab predicates live in TABS7.
- **Research Desk "Ask AI"/"Overruled?" mode tabs and the 4 repeat buttons on Books are not hidden** (E4). The owner's rule is "delete no option", and nothing had to be hidden for the strip to work.
- **"Attach to case" after a recording** (Gemini) is not done. Recordings have no case field, and adding one is a server/database change. The "Saved to Documents › Voice" message and the link are done.
- **Voice ALIAS `search: '#/'`** is not added. "search for X" already goes to Home when the shell is on.
- **Recent searches are not cleared at sign-out** (N5). They are now per person (`kc-find-recent:<user id>`) and stay in that browser. Say so to the owner, or add clearing later.
- **Read-only headnote endpoint (F11) is not added** (the owner has not approved it). Home shows judgment search results and snippets only, and never calls `/caselaw/doc/`.
- **Size budget:** `views-home.js` is about 49 KB unminified (93 KB obfuscated), not the 25 KB in D13. It is lazy-loaded and prefetched when the browser is idle, so it is outside the first-load bundle. `views-tabs.js` (25 KB, 52 KB obfuscated) loads only when the switch is on.
- **The route fixes (`only`, `yieldIfMe`) apply only while the shell is on.** With the old menu, `#/register` still redirects home as before, so a deploy changes nothing visible. The register **server** scope ships regardless.

## 9. Risks

- **Not live-tested.** Speech recognition and MediaRecorder were not exercised; headless runs have no microphone. The `microphone=(self)` change was verified by reading the code only.
- **Shared foundations changed:** `go()`, `layout()`, a security header, and the scoping of five endpoints. A restricted advocate will now see fewer rows on the Hearing board, Calendar, cause-list voice, `/api/dates` and the Register. This is intended (owner decision 5), but users may notice.
- **The finder `types` list gains `dak`.** Saved searches that used `register` now search the live register, which was their purpose.
- **Version strings** (`74a`, journal 6.8.0) may clash with another chat's bump. Raise them above GitHub's value at upload time. `views-tabs.js` hard-codes `?v=74a` for the lazy load, but `/x/` is `no-cache`, so a mismatch is harmless.
- **The Home "next date" and hearings intents read `/api/hearings/board`** (up to 3000 rows), cached in the page for 60 s. On very large firms this payload is the main cost, and the card says when the list may be incomplete.
- **Other chats' work in the generated files.** CHAPTERS.md and lib/chaptermap.json were regenerated, so they now include changes made by other chats.
- **Leftovers in the working copy:** `node_modules/` (from `npm ci`) is untracked and must not be uploaded. `dist/` was removed.
