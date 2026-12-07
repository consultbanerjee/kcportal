# Handover - sampark chat - 07.12.2026 22:10 IST

What: Sampark v1 - one-to-one chat with files, KC LEGAL assistant and booking. Design: sampark/DESIGN.md.
New: sampark/ (own service, Node 22 + ws + SQLite, data in sampark/data on the server, files kept 60 days, 15 MB max).
Changed (portal): public/app.js (top bar link "Sampark" -> /sampark/), public/index.html + public/sw.js version 72b -> 72c.
Changed (infra): docker-compose.override.yml (service sampark), Caddyfile.kc (portal.kclegal.us/sampark/* and sampark.kclegal.us -> sampark:3400).
Websites: kclegal.us and rajasatyajitbanerjee.com load https://sampark.kclegal.us/widget.js?site=kclegal|rsb (visitor <-> office only).
Assistant: proxies to the portal's /api/public/chat (same instructions, leads, tickets, booking url). Office takeover pauses it per chat.
Start/restart: cd /opt/kcportal && docker compose up -d --build sampark ; data dir must be owned by uid 1000.
ARCH-FLAGS: one OPEN line added (portal session + service-to-service).
