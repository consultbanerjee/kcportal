# Handover: Judgment tab "Ask" - question search with a structured note (step 2, 14.12.2026)

Working copy: `/home/claude/work/kcportal-step2` (base HEAD `408c107`, main with the 7-tab shell). Nothing pushed, deployed or claimed.
Design: `design/step2-design.md` (data sources found, ranking rules, note format, API).

## What it does
- **Judgment › Ask** (`#/jsearch`): one box + chips Question | Section | Case no. | Citation | Party | Judge | Act. No chip = understood from the words (the same `HomeQ.classify` as Home).
- **Question** ("under section 437 CrPC how is bail possible, on what conditions") -> `GET /api/research/judgnote` -> note:
  1. Issue (topic + sections found in the question);
  2. Rule / ratio: one sentence from a non-overruled judgment (a stored Vakpati headnote first), with the judgment and paragraph;
  3. Conditions: up to 5 sentences with condition words, each with its paragraph;
  4. Best judgments grouped by proposition: court, date, citation, Landmark / **Overruled** pills, paragraph extracts, **Vakpati Law Report** (PDF) and **Read at para N**;
  5. How it can be done: steps built only from what was found (lead with the Supreme Court case, show each condition, add the High Court view, avoid the overruled case, read the section, verify in the report);
  6. Not found: "Nearest judgments" from the engine's own hits + "search the topic only".
- **Section** ("section 138 NI Act"): the Home section card (text, heading, citing judgments with para, commentary) plus, with the switch on, **Amendment history** (text as on, repeal / replacement, corresponding old-new sections, Bills on this Act; it says that per-section amendment dates are not in the library), and links to Bare Act, commentary and the note for that section.
- **Case no. / Citation / Party / Judge**: ranked engine list (overruled pushed down and marked) + the firm's own library.
- **Act**: Acts by name with links to the Bare Act and their judgments.
- **Home**: the legal-question intent shows the same note (same code path, `I.note`) when the switch is on; unchanged when off.

## Ranking (lib/judgnote.js)
`relevance + 1.2 x court (SC 3, HC 2, tribunal 1, other 0.5) + 0.6 x recency + 1 landmark`; overruled x0.3 and a red warning. Relevance = best paragraph score + 0.3 x others + engine rank + 1.5 if the stored headnote matches.

## Switch on / roll back
Super Admin -> Settings -> "Office menu and Home search" -> tick **Judgment tab: "Ask" question search** (default off). Works only where the 7 tabs are on. Users see it after a reload. Roll back = untick. No database migration (one setting key `judg_search`).

## Data used (no AI, no paid service, no outside host)
Firm's own judgment engine (`/v1/search`, `/v1/doc/:id`, via `routes/legalai.js` `research()`, shared), engine `overruled` / `landmark` marks, stored headnotes in `judgment_notes` (read only; `HN.make` is never called), existing Acts / law map / Bills endpoints. Publisher names are scrubbed; a citation carrying one is dropped.

## Changed files
See CHANGED-FILES.txt.

## Tests (node 22)
- `node test/judgsearch.js` (new): 75 passed - intent routing (browser + server), issue detection, ranking order, overruled flag/warning, rule only from live judgments, stored headnote paragraphs, not-found nearest, publisher scrub, tab wiring by role/switch, server: switch default off, needs 7-tab shell, Super Admin only sets it, 401/403 for anonymous, accounts, telecaller, advocate without Research, firm switch off, plan without Research; every outbound request went only to the engine; zero AI calls.
- homesearch 504, mustwork passed (905; lock +2: `GET /api/research/judgnote`, `SCREEN /jsearch`), legalai 44, research 25, team 48, finder 58, register 24, calendar 54, voice 17, advocate 50, causelist 28.
- `python3 test/ui9.py --nobuild` (on obfuscated build): OK. Ad-hoc browser check of Ask at 380px and 1280px with a fake engine (note, section, party, Home legal question; no sideways scroll; chips/links >= 48px; also on the obfuscated build): OK.
- Every node test in test/ was run on this copy and on unchanged HEAD: the only failures are identical on both (not from this step): e2e 8, upi 6, chatbot 4, logins 2, diary 1, v5 1, v53 1.

## Skipped / limits
- No per-section amendment table exists; history shows what the library holds and says so.
- Conditions and propositions are sentence rules; quality depends on stored headnotes (few exist yet) and on paragraph numbering in the engine text.
- AI: only the existing hook (`window.VakpatiSearchAI`, flag `search_ai`, off); an "Ask AI" button appears only when both are set; nothing calls an AI.
- Build Journal / VERSION not bumped (journal.js is shared and already at 6.8.0 for the 7-tab release); add a line at merge time. Google Keep log not written from here.
- Legal library / Web scopes untouched (off).

## Risks
- Opening "Vakpati Law Report" uses the existing PDF route, which may queue (or, if `headnote_api` is on, write) a headnote; that is outside search time and unchanged behaviour.
- Each question fetches up to 10 judgment texts from the engine (cached 10 minutes); heavier than the plain search. Rate limit 200/hour/user.
- `routes/legalai.js` `research()` now also returns `hits` (additive); `superadmin.js` sets `app.locals.uiFlags`.
- Versions `74b` (index.html, sw.js, lazy views-home.js): re-check the highest on GitHub before upload.
