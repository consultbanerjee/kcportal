# Handover - sampark chat - 08.12.2026 00:40 IST

What: Sampark keeps files and old chats in Google Drive; server stays light. Design: sampark/DESIGN.md section 5.
Portal (small): routes/samparkbridge.js (new, POST /api/sampark-bridge/drive, internal only: shared key SAMPARK_KEY in .env + no X-Forwarded-For),
  routes/drive.js (+ samparkFolder export -> Drive folder KcLegal_Sampark), server.js (+1 require line), test/routes.lock.json (--update; was 83 routes behind).
Sampark: store.js (new, Drive client), server.js (1 GB resumable uploads in 8 MB pieces -> Drive -> temp deleted; downloads streamed from Drive;
  chats older than 30 days gzipped per chat per month to Drive and deleted; scroll-up reads them back; old local files moved to Drive), Dockerfile (+store.js),
  public/app/index.html and public/widget.js (progress %, auto-resume, load earlier).
Server-only secrets: /opt/kcportal/.env SAMPARK_KEY=..., same value in /opt/kcportal/sampark/data/bridge.key (uid 1000).
ARCH-FLAGS: added one OPEN line (Sampark gets KC LEGAL Drive access key through the bridge).
