# Mac mini programs for the Vakpati scan lane (written 23.12.2026, NOT INSTALLED)

These are plain scripts. Nothing here runs by itself and nothing has been installed on the Mac mini.
They are the first pieces of the design in the Work Log (D2 and the Phase 0 measured test).

| file | what it does |
|---|---|
| scan_gate.py | The agreed scan lane for one PDF: Tesseract on every page; any word under confidence 95 flags its line; gemma4:e4b reads only the flagged line crops; the result lists each flagged line as AGREE or NEEDS_REVIEW. A model never decides a word: the Tesseract text is kept, the e4b reading is stored beside it, and only a line where they differ goes to the review queue (Gemini, then Claude). |
| vision_ocr.swift | Apple Vision OCR (accurate mode) for one image, prints one line of text per row with its confidence as JSON. Runs only on a Mac. |
| gold_compare.py | The measured test (Phase 0): over a folder of gold pages (page image + verified text file), runs Tesseract and Apple Vision, and reports per page the word errors of each, the words both get wrong in the same way, the share of Tesseract errors Apple Vision disagrees with, and seconds per page. |

Needs on the Mac: `brew install tesseract poppler`, Python 3 with Pillow, Ollama running with `gemma4:e4b`, and for Vision the Xcode command line tools (`swift`).

Rules built in: raw text is never overwritten; no publisher or source names are written; the page images are temporary and removed.
Run a dry run on one PDF first:  `python3 scan_gate.py some.pdf --out /tmp/out.json --no-llm`

## Failed checks: flag, never withhold (rule of 23.12.2026)

A judgment that fails a check is not moved to QUARANTINE and its text is not withheld. The Mac program sends it on as usual with the flag `verify_fail` (or `verify_fail:<check>`) on its ledger item, or posts it to `POST /api/judgheld/feed` with the ledger token and the header `X-Requested-With: kcportal`. The portal shows it with an "Under review" pill and lists it on the held-for-review screen. Gemini reviews first; when its limit is used up, Claude reviews; Gemini resumes when the limit restores. The item screen needs the library judgment number once (or the program sends `ref`) for the reader mark.
