# Handover - Sampark like the old WhatsApp (release 79u) - 24.12.2026 18:30 IST

What: Sampark web app rebuilt (ticks, online/last seen, reply, forward, edit, delete, emoji, voice notes, photo viewer, search, mute/archive/pin, block, profile, waiting list for unsent messages, dark colours), security fixes in the chat service, a Sampark chat screen in the portal. Design: sampark/DESIGN.md sections 5 and 5a.
Sampark (own container, NOT rebuilt by deploy.sh): server.js, store.js (+trash), sites.json (+portal, app_url), DESIGN.md, public/index.html, public/widget.js, public/manifest.webmanifest, public/app/index.html, NEW public/app/app.css, NEW public/app/app.js, NEW test/sampark.js.
Portal: private/views-tabs.js (NEED.sampark, sub-tab Sampark chat, screen #/sampark), private/views-home.js (search words), public/app.js (old menu, SECTIONS, Home box), public/sw.js (kc-shell-v79u; leaves /sampark/ alone), public/index.html (?v=79u), routes/auth.js (/api/me tenant.id), test/homesearch.js, test/routes.lock.json (+SCREEN /sampark), Build Journal row.
After upload: cd /opt/kcportal && docker compose up -d --build sampark (data folder untouched; new columns and tables are added on first start). Then deploy the portal as usual.
Check by eye: portal Communication > Sampark chat on phone and computer; website bubble on the firm site still answers (open pages must be reloaded once: the live connection now needs the new widget.js).
Test: NODE_OPTIONS="--require /tmp/shim/sq.js --no-warnings" node sampark/test/sampark.js (needs the ws package: see the top of the file).
Open: one-time codes at sign-up, web push, archive encryption, per-firm storage, Super Admin module switch for the key sampark, merging the old #/chats inbox.
