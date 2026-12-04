# v6.8 (04 December 2026): cumulative build from twelve parallel work packages

This release is cumulative on top of v6.7 (Titan-style mailbox). It contains **only new or changed files** (17 files including this note); everything else stays as in v6.7. Upload each zip's contents into the same folders on GitHub, put `CHANGES-v6.8.md` at the top level.

## Housekeeping
- Service-worker cache renamed to `kc-shell-v68a`, so browsers fetch the new screens on the next visit.
- `test/routes.lock.json` is the union of the v6.7 list and every package's additions (sorted), so the route test still guards the whole portal.
- `private/manifest.json` lists any new screens after the existing ones.
- Packages merged: p04, p05, p06, p07. Packages not yet delivered: none.

## New API routes added to the lock
- GET /api/landmarks
- GET /api/landmarks/:id
- GET /api/landmarks/subjects
- GET /api/platform/engine/claude
- GET /api/platform/engine/claude/queue
- GET /api/platform/engine/claude/results
- GET /api/platform/engine/claude/results/:id
- POST /api/platform/engine/claude/control
- POST /api/platform/engine/claude/read-now
- PUT /api/platform/engine/claude/settings
- SCREEN /engine

## What each package changed
### Package p04
# Deploy: Claude reading panel (portal add-on to v6.7)
Files (same relative paths in the repo): `routes/engineadmin.js` (new), `private/sa-engine.js` (new), `server.js` (+1 line `require('./routes/engineadmin')(app);` after journal), `private/manifest.json` (`sa-engine` added), `public/app.js` (menu item + `engine` in the two Super Admin path checks), `public/sw.js` (cache `kc-shell-v67b`), `test/routes.lock.json` (+8 entries), `test/engineadmin.js` (new test).
NOTE: server.js, app.js, manifest.json, sw.js, routes.lock.json here are v6.7 copies with only those edits; if another developer has changed them, re-apply the edits instead of overwriting.
Steps: upload to GitHub as usual; on the server `cd /opt/kcportal` and fetch; add to `docker-compose.yml` portal environment `ENGINE_URL=http://<engine host>:3200` and `ENGINE_TOKEN=<secret>` (same token as the engine); `docker compose up -d --build portal`.
Check: `NODE_PATH=<express dir> node test/engineadmin.js` prints `23 passed, 0 failed`. Sign in as Super Admin: menu shows "Claude reading"; before the engine API (API.md) exists the page shows "The search engine is not answering" - that is expected. Firm users get 403.
Rollback: restore previous server.js/app.js/manifest/sw.js and delete the two new files.
Build Journal line (paste in routes/journal.js progress list):
['2026-12-04 12:00:00', 'PORTAL, 4 Dec 2026: Claude reading schedule', 'Super Admin menu "Claude reading": switch reading on or off, slots per day, judgments per slot, daily cap, order (landmarks, Supreme Court, High Courts), queue with progress, read one judgment now, and a viewer for the notes Claude wrote. Works through the case-law engine admin API; every change is audit-logged.'],

### Package p05
# p05 — Landmark Judgements tab (portal, white-label)
Files (same paths as the portal repo): routes/landmarks.js, routes/landmarks_seed.json, private/views-landmarks.js, test/routes.lock.json (+3 routes), test/landmarks.js.
Hooks (3 lines, see app.patch): nav item in public/app.js, "views-landmarks" in private/manifest.json, require line in server.js. Add journal.line.txt to the entries array in routes/journal.js.
Needs the engine API: GET /v1/landmarks (items[]: id,title,court,year,citation,bench,bench_size,status,status_ref,subject?,point?) and GET /v1/doc/:id.
Env: KC_ENGINE_URL (default http://kcengine:3200; the portal and engine containers must share a docker network).
Cache: bump the service-worker cache name in public/sw.js on release.
Deploy: upload files to GitHub, on server pull, `docker compose up -d --build portal`. Test: `node test/landmarks.js`.
Until the engine is serving, the tab shows "engine not reachable" and nothing else changes.

Known data issue: in seed/landmarks_list.json the subject of many criminal/bail/motor-accident cases is mislabelled (e.g. Sanjay Chandra v. CBI under 'SPECIAL ECONOMIC ZONES ACT, 2005'). The tab shows the list's subject; correct the list (or let the engine return its own 'subject') and the grouping follows.

### Package p06
# p06 judgment export
Files: lib/exportjudgment.js, routes/judgexport.js, test/routes.lock.new.json (replace test/routes.lock.json).
Needs: npm deps jszip, docx, pdf-lib, @pdf-lib/fontkit in portal package.json (check); env KCENGINE_URL (engine API, default http://kcengine:3200); permission key 'judgments' (adjust L.need if different); fonts via draftdoc.fontPath or TeX Gyre Bonum.
Register route in server.js like other routes. Test: GET /api/judgment/SC/<id>/export?fmt=pdf|docx.
Metadata: docx has no docProps; PDF has no Info/XMP. Poppler prints cosmetic font warnings (subset:false).
Deploy: upload to GitHub, then rebuild portal container.

### Package p07
# p07 - portal search client (new engine + old kcsearch fallback)
Files: lib/searchclient.js (new), caselaw.patch (patch for routes/caselaw.js, fetched from GitHub main), test/searchclient.test.js.
Calling file: routes/caselaw.js (the only caller of kcsearch; research.js reaches it via app.locals.caselawContext). Not in /home/claude/v67.
Apply:  cd /opt/kcportal && patch -p1 < caselaw.patch   (dry-run verified on the GitHub main copy)  + copy lib/searchclient.js to /opt/kcportal/lib/searchclient.js
        (a lib/ folder beside lib.js is fine: require('../lib') still loads lib.js). Check Dockerfile COPY includes lib/.
Env (portal): KC_ENGINE_URL (default http://kcengine:3300 - engine API default port is 3300, not 3200), KC_ENGINE_TOKEN (= engine KC_API_KEY); old SEARCH_URL/SEARCH_API_KEY unchanged.
Setting: AI setS(0,'search_backend') = old (default) | new | compare.
Super Admin endpoints: GET/POST /api/platform/caselaw/backend {mode}, GET /api/platform/caselaw/compare?q=
Behaviour: new -> falls back to old on timeout(8s)/5xx/connection error; 30 s circuit breaker. New-engine hits carry folder prefix "kn" (knSC) so doc/PDF go to the owning engine; PDF only from old (new has none; text PDF is generated). KCL-number lookup stays old-only.
Test: node test/searchclient.test.js



## Files in this release
- `lib/exportjudgment.js` (new, p06)
- `lib/searchclient.js` (new, p07)
- `private/manifest.json` (changed, merged)
- `private/sa-engine.js` (new, p04)
- `private/views-landmarks.js` (new, p05)
- `public/app.js` (changed, p04)
- `public/sw.js` (changed, p04+bumped)
- `routes/engineadmin.js` (new, p04)
- `routes/judgexport.js` (new, p06)
- `routes/landmarks.js` (new, p05)
- `routes/landmarks_seed.json` (new, p05)
- `server.js` (changed, p04)
- `test/engineadmin.js` (new, p04)
- `test/routes.lock.json` (changed, merged)
- `test/run.js` (new, p06)
- `test/searchclient.test.js` (new, p07)

## Safety
- Nothing in v6.7 is removed. A file is shipped only if it differs from v6.7.
- Any file that two packages tried to change differently was **excluded** and listed in REPORT.txt for a decision; it is not in these zips.
- Roll back by restoring `/opt/kcbak-v68` on the server (see UPLOAD-ORDER.md).
