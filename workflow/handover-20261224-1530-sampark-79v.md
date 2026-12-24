# Handover - Sampark 79v: service in the deploy, notifications, stage 2 left-overs - 24.12.2026 20:30 IST

What: (1) the Sampark chat service is in docker-compose.yml and deploy.sh; (2) notifications when the app is closed (Web Push, own code in sampark/push.js, no new package); (3) select several messages, clear chat, starred, mute 8 h / 1 week / always, files that wait for a connection (IndexedDB, resume), voice-note player, website bubble with ticks / reply / delete. Design: sampark/DESIGN.md section 5a.

Files: docker-compose.yml (service sampark), deploy.sh (step 3b), .dockerignore (+sampark/data), NEW sampark/.dockerignore, sampark/Dockerfile (+push.js), NEW sampark/push.js, sampark/server.js, sampark/public/widget.js, sampark/public/app/{index.html,app.js,app.css,sw.js}, sampark/test/sampark.js, sampark/DESIGN.md, Build Journal row. No portal browser file changed: ?v stays 79u, kc-shell-v79u.

ONE-TIME SERVER STEP (the running container kcportal-sampark-1 was started by hand, compose does not own it yet):
  cd /opt/kcportal
  grep -E '^(PORTAL_PUBLIC_URL|PORTAL_URL)=' /root/spk.env          # compare with the defaults below
  docker compose build sampark && docker rm -f kcportal-sampark-1 && docker compose up -d sampark
  docker compose exec -T sampark node -e 'fetch("http://127.0.0.1:3400/api/health").then(r=>r.text()).then(console.log)'
  docker compose logs --tail 20 sampark
Settings the compose service gets: PORTAL_URL=http://portal:3000 (override with SAMPARK_PORTAL_URL in /opt/kcportal/.env), PORTAL_PUBLIC_URL from /opt/kcportal/.env if set there (empty = the "portal" address of the first site in sampark/sites.json), DATA_DIR=/data, PORT=3400. If /root/spk.env has a different PORTAL_PUBLIC_URL, add that line to /opt/kcportal/.env before the step above. The shared bridge key stays in sampark/data/bridge.key. The data folder is the same bind mount (/opt/kcportal/sampark/data, uid 1000); nothing in it is touched. First start writes sampark/data/vapid.json (keep it: deleting it makes every device register again).
Why by hand this once: the deploy that brings in the new deploy.sh is still run by the old copy of the script, so step 3b first runs on the NEXT deploy that changes sampark/. From then on deploy.sh does it (and would itself replace a hand-started container of that name).

Web proxy: not changed. The repository Caddyfile has no sampark rule and the server was said to use Caddyfile.kc, which is not in the repository; the proxy must keep sending (portal address)/sampark/* and the Sampark address to sampark:3400.

Check by eye: allow notifications in the app on an Android phone (Chrome) and on a computer, close the app, send a message from another account; iPhone needs the app added to the Home Screen first; portal Communication > Sampark chat; website bubble (ticks, Reply, Delete); a file sent in flight mode goes when the connection returns.
Test: NODE_OPTIONS="--require /tmp/shim/sq.js --no-warnings" node sampark/test/sampark.js (201 checks; needs the ws package, see the top of the file).
Open: encryption of archives, per-firm storage, narrower bridge key, Super Admin switch for the module key sampark, merging the old #/chats inbox, PNG icon for notifications.
