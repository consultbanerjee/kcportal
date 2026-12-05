# v6.9 (05 December 2026): AI tab — every AI feature in one place

Cumulative on top of v6.8. Contains only new or changed files (12 files including this note). White-label: applies to every firm.

## What is new
- **AI** heading in the left panel (after Accounts) holding every AI screen: **AI Assistant** (new), Research Desk, AI Drafting, AI mail replies. Citations now holds Judgments and Landmark Judgements; Drafting holds Letters.
- **AI Assistant** (`#/ai`) with eight modes:
  1. Judgments with paragraphs: search by program only, **no AI cost**; the relevant paragraphs are highlighted, with the Supreme Court first and overruled judgments marked red.
  2. Ask a legal question.
  3. List of dates and synopsis (from attached case papers).
  4. Points of law ("Whether …").
  5. Arguments, with what the other side will argue and our answer.
  6. Mock Bench: hears both sides and gives issues, findings, the likely result and the Bench's likely questions. For preparation only.
  7. Bench Assistant for judges and arbitrators: a bench note with no view on the result.
  8. Arbitration assistant: Statement of Claim, Statement of Defence, Issues with a Procedural Order, or a draft Award structure.
- **Accuracy guard (by program, after the AI writes):**
  - Claude may cite only paragraphs supplied from the firm's own judgment library ([S1], [S2] …).
  - The program then checks every source number and every quotation word for word.
  - Any case name or AIR/SCC/SCR/INSC citation not in the library is flagged, as is any reliance on an overruled judgment.
  - Flagged items are shown in red, and are marked "[NOT VERIFIED]" in Word/PDF.
- Case papers are read once (a digest is made) to keep AI cost down. Every result can be saved to a case's notings and downloaded as Word or PDF. "My AI work" lists past results.
- Firm Admin switch "On for this firm" on the AI page (setting `legalai_on`). The Super Admin AI switch still governs AI use.
- Judgment viewer (`#/judgment/:id?p=N`) now highlights and scrolls to paragraph N, and its Back button returns to the screen that opened it.
- Fix: the Landmark Judgements tab now sends the engine token (the engine refuses calls without it).

## Files
- `routes/legalai.js` (new), `private/views-legalai.js` (new), `test/legalai.test.js` (new)
- `server.js` (+1 line after landmarks), `public/app.js` (left panel), `public/style.css` (AI styles), `public/sw.js` (cache `kc-shell-v69a`), `private/manifest.json` (+views-legalai)
- `private/views-landmarks.js` (paragraph highlight), `routes/landmarks.js` (engine token)
- `test/routes.lock.json` (+8 entries)

## Server settings (portal container environment)
The engine address and token are read from `KC_ENGINE_URL` or `ENGINE_URL`, and `KC_ENGINE_TOKEN` or `ENGINE_TOKEN`. If neither is set, the AI tab still opens, but the judgment library shows as unreachable.

## Checks
- `node test/legalai.test.js` → 30 passed, 0 failed. This uses a fake engine and a fake Claude: research makes no AI call, the Supreme Court comes first, an invented case, citation and quotation are each flagged, and reliance on an overruled judgment is flagged.
- `node test/mustwork.js`: all new routes are locked. One older entry, `SCREEN /files`, was already failing before v6.9. The screen still exists (its pattern changed to `/files(/id)`), and the lock needs the owner's approval to replace that entry.
