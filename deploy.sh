#!/usr/bin/env bash
# The one way to put portal changes live. Every chat uses it (see COLLAB.md).
#   bash deploy.sh --status                 what is live, what is waiting, who is working on what, server-only edits
#   bash deploy.sh --claim "Chat X: files"  say which files you are about to change (shown to every other chat)
#   bash deploy.sh --release "Chat X"       drop your claim without deploying
#   bash deploy.sh "Chat X: what changed"   pull GitHub, build, check, record (refuses if it would clash with another chat's work)
#   bash deploy.sh --install                show the rules and the status whenever a terminal is opened on the server
set -u
cd /opt/kcportal || exit 1
LOG=/var/log/kcportal-deploy.log; CLAIMS=/var/lib/kcportal/claims.txt
mkdir -p /var/lib/kcportal; touch "$LOG" "$CLAIMS"
now() { TZ=Asia/Kolkata date '+%d-%m-%Y %H:%M IST'; }

status() {
  echo "== Last deploys"; tail -n 8 "$LOG" | sed 's/^/  /'; [ -s "$LOG" ] || echo "  (none yet)"
  echo "== Work in progress (claims)"; if [ -s "$CLAIMS" ]; then sed 's/^/  /' "$CLAIMS"; else echo "  (none)"; fi
  echo "== Files changed on the server but not on GitHub"
  local d; d=$(git status --porcelain --untracked-files=no); if [ -n "$d" ]; then echo "$d" | sed 's/^/  /'; else echo "  (none)"; fi
  git fetch -q origin main 2>/dev/null
  echo "== Live: $(git log --oneline -1 | cut -c1-90)"
  local w; w=$(git log --oneline HEAD..origin/main | head -8); [ -n "$w" ] && echo "$w" | sed 's/^/  waiting on GitHub, not yet live: /'
  return 0
}

case "${1:-}" in
  ""|--status) status; exit 0 ;;
  --claim) echo "$(now) | ${2:-unnamed}" >> "$CLAIMS"; status; exit 0 ;;
  --release) [ -n "${2:-}" ] && { grep -v -F "| ${2}" "$CLAIMS" > "$CLAIMS.tmp"; mv "$CLAIMS.tmp" "$CLAIMS"; }; status; exit 0 ;;
  --install)
    grep -q 'kcportal-banner' /root/.bashrc 2>/dev/null || cat >> /root/.bashrc <<'EOB'
# kcportal-banner: shown to every chat that opens a terminal on this server
if [ -n "$PS1" ] && [ -f /opt/kcportal/deploy.sh ]; then
  echo "==================================================================="
  echo " KC portal: several chats work on this server. Read /opt/kcportal/COLLAB.md"
  echo " GitHub is the master copy. Never edit portal files here directly."
  echo " Before work:  cd /opt/kcportal && bash deploy.sh --claim \"<chat>: <files>\""
  echo " To go live:   cd /opt/kcportal && bash deploy.sh \"<chat>: <what changed>\""
  echo "==================================================================="
  (cd /opt/kcportal && timeout 15 bash deploy.sh --status)
fi
EOB
    echo "Banner installed."; exit 0 ;;
esac

MSG="$1"; WHO="${MSG%%:*}"
exec 9>/var/lock/kcportal-deploy.lock
flock -n 9 || { echo "Another chat is deploying right now. Wait a minute and run again."; exit 1; }
git fetch -q origin main || { echo "Could not reach GitHub."; exit 1; }

# 1. Edits made on the server that are not on GitHub belong to another chat: never overwrite them.
DIRTY=$(git diff --name-only HEAD; git diff --name-only --cached)
DIRTY=$(echo "$DIRTY" | sort -u | grep -v '^$' || true)
INCOMING=$(git diff --name-only HEAD origin/main)
CLASH=""
for f in $DIRTY; do
  case "$f" in public/index.html|public/sw.js) continue ;; esac   # version numbers only: GitHub's copy wins
  echo "$INCOMING" | grep -qx "$f" && CLASH="$CLASH $f"
done
if [ -n "$CLASH" ]; then
  echo "STOPPED. These files were edited on the server (not on GitHub) AND changed on GitHub:$CLASH"
  echo "Nothing was changed. The chat that edited them on the server must upload them to GitHub first (or merge), then deploy again."
  echo "$(now) | STOPPED (clash:$CLASH) | $MSG" >> "$LOG"; exit 1
fi

# 2. Bring in GitHub, keeping the other chat's server edits on top.
STASHED=""
if [ -n "$DIRTY" ]; then
  echo "Keeping server-only edits of another chat in place:"; echo "$DIRTY" | sed 's/^/  /'
  for f in public/index.html public/sw.js; do echo "$INCOMING" | grep -qx "$f" && git checkout -q HEAD -- "$f" 2>/dev/null; done
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then git stash push -q -m "deploy-keep $(date +%s)" && STASHED=1; fi
fi
# Sampark chat (its own container): rebuilt further down, only when its own files came in with this deploy.
SPK_CHANGED=""; echo "$INCOMING" | grep -q '^sampark/' && SPK_CHANGED=1
if ! git merge -q --ff-only origin/main; then
  echo "Could not bring in GitHub's changes."; [ -n "$STASHED" ] && git stash pop -q; exit 1
fi
if [ -n "$STASHED" ] && ! git stash pop -q; then
  echo "The server-only edits could not be put back cleanly; they are safe in 'git stash list'. Nothing was built."
  git checkout -q HEAD -- . ; echo "$(now) | STOPPED (stash) | $MSG" >> "$LOG"; exit 1
fi

# 3. Build, check, record.
# SAFE MODE (owner design 23.12.2026, UNTESTED on the server: switch on with  touch /var/lib/kcportal/safe_on  after a dry run):
# build the new image first, test it in a throwaway container (node --check on every .js, boot with a temp DATA_DIR),
# and only then swap (the must-still-work check still runs after the swap, below); the previous image is kept as kcportal-portal:previous and put back if the
# live portal does not answer after the swap.
SAFE=0; { [ "${KC_SAFE_DEPLOY:-0}" = "1" ] || [ -f /var/lib/kcportal/safe_on ]; } && SAFE=1
if [ "$SAFE" = "1" ]; then
  # the image that is running right now is the one to go back to, whatever the :latest tag says
  RUNID=$(docker inspect -f '{{.Image}}' "$(docker compose ps -q portal 2>/dev/null)" 2>/dev/null || true)
  [ -n "$RUNID" ] && docker tag "$RUNID" kcportal-portal:previous
  back() { [ -n "$RUNID" ] && docker tag "$RUNID" kcportal-portal; }
  if ! docker compose build portal > /tmp/kc-build.txt 2>&1; then
    back; tail -20 /tmp/kc-build.txt; echo "$(now) | BUILD FAILED (not swapped) | $MSG" >> "$LOG"; exit 1
  fi
  PRE=$(docker run --rm --network none -u node -e DATA_DIR=/tmp/kcsafe -e PORT=3999 -e COOKIE_SECURE=0 --entrypoint sh kcportal-portal -c '
    set -e; cd /app; mkdir -p /tmp/kcsafe
    for f in *.js routes/*.js lib/*.js; do node --check "$f" || { echo "SYNTAX ERROR in $f"; exit 1; }; done
    node server.js > /tmp/kcsafe/boot.txt 2>&1 & P=$!
    sleep 8
    node -e "fetch(\"http://127.0.0.1:3999/api/articles/cats\").then(r=>process.exit(r.status===200?0:2)).catch(()=>process.exit(3))" || { echo "BOOT FAILED"; tail -5 /tmp/kcsafe/boot.txt; kill $P 2>/dev/null; exit 1; }
    kill $P 2>/dev/null; echo PRECHECK_OK' 2>&1 | tail -6)
  echo "$PRE"
  if ! echo "$PRE" | grep -q PRECHECK_OK; then
    back; echo "NOT SWAPPED: the new build failed its tests, the live portal is unchanged."
    echo "$(now) | PRECHECK FAILED (not swapped) | $MSG | $(echo "$PRE" | tr '\n' ' ' | cut -c1-80)" >> "$LOG"; exit 1
  fi
  if ! docker compose up -d portal > /tmp/kc-up.txt 2>&1; then
    back; docker compose up -d portal >/dev/null 2>&1; echo "UP FAILED: kept the previous image"; echo "$(now) | UP FAILED (previous image kept) | $MSG" >> "$LOG"; exit 1
  fi
  sleep 8
  if ! docker compose exec -T portal node -e 'fetch("http://127.0.0.1:3000/api/articles/cats").then(r=>process.exit(r.status===200?0:2)).catch(()=>process.exit(3))' >/dev/null 2>&1; then
    echo "LIVE PORTAL DID NOT ANSWER: rolling back to the previous image"
    if back && docker compose up -d portal >/dev/null 2>&1; then
      sleep 8
      if docker compose exec -T portal node -e 'fetch("http://127.0.0.1:3000/api/articles/cats").then(r=>process.exit(r.status===200?0:2)).catch(()=>process.exit(3))' >/dev/null 2>&1; then echo "$(now) | ROLLED BACK (portal answers again) | $MSG" >> "$LOG"; else echo "$(now) | ROLLBACK DONE BUT PORTAL STILL SILENT | $MSG" >> "$LOG"; fi
    else
      echo "$(now) | ROLLBACK FAILED (no previous image) | $MSG" >> "$LOG"
    fi
    exit 1
  fi
else
  if ! docker compose up -d --build portal > /tmp/kc-build.txt 2>&1; then
    tail -20 /tmp/kc-build.txt; echo "$(now) | BUILD FAILED | $MSG" >> "$LOG"; exit 1
  fi
fi
# 3b. Sampark chat. Runs only after the portal is up, and never stops or fails the portal deploy: whatever happens here is only reported.
# The new image is built first; the running chat is replaced only if that build succeeded. A container of the same name that was
# started by hand (not by compose) is removed just before the new one starts; the chat data is on the disk (sampark/data), not in the container.
SPK_NOTE=""
sampark_step() {
  docker compose config --services 2>/dev/null | grep -qx sampark || { SPK_NOTE="sampark: not in docker-compose.yml, skipped"; return 0; }
  if ! docker compose build sampark > /tmp/kc-sampark.txt 2>&1; then
    tail -15 /tmp/kc-sampark.txt; SPK_NOTE="sampark: BUILD FAILED, the running chat was left as it is"; return 0
  fi
  if ! docker compose up -d sampark >> /tmp/kc-sampark.txt 2>&1; then
    local old; old=$(docker ps -aq --filter 'name=^/kcportal-sampark-1$' 2>/dev/null)
    if [ -n "$old" ] && [ -z "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$old" 2>/dev/null)" ]; then
      echo "Sampark: replacing the container that was started by hand with the one from docker-compose.yml"
      docker rm -f "$old" >/dev/null 2>&1
    fi
    if ! docker compose up -d --build sampark >> /tmp/kc-sampark.txt 2>&1; then
      tail -15 /tmp/kc-sampark.txt; SPK_NOTE="sampark: COULD NOT START (see /tmp/kc-sampark.txt); run: docker compose up -d --build sampark"; return 0
    fi
  fi
  sleep 4
  if docker compose exec -T sampark node -e 'fetch("http://127.0.0.1:3400/api/health").then(r=>process.exit(r.status===200?0:2)).catch(()=>process.exit(3))' >/dev/null 2>&1; then SPK_NOTE="sampark: rebuilt, answers"
  else SPK_NOTE="sampark: REBUILT BUT DOES NOT ANSWER (docker compose logs --tail 30 sampark)"; fi
  return 0
}
if [ -n "$SPK_CHANGED" ]; then sampark_step || true; echo "$SPK_NOTE"; fi
sleep 4
CHK=$(docker run --rm --network none -v /opt/kcportal:/a -e NODE_PATH=/app/node_modules -w /a --entrypoint node kcportal-portal test/mustwork.js 2>&1 | tail -1)
echo "$CHK"
echo "$(now) | $(git log --oneline -1 | cut -c1-70) | $MSG | ${CHK:0:50}${SPK_NOTE:+ | $SPK_NOTE}" >> "$LOG"
[ -n "$WHO" ] && { grep -v -F "| ${WHO}" "$CLAIMS" > "$CLAIMS.tmp"; mv "$CLAIMS.tmp" "$CLAIMS"; }
status
