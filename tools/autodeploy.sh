#!/usr/bin/env bash
# Auto-deploy (owner 11.12.2026). Host cron, every 5 minutes:
#   */5 * * * * bash /opt/kcportal/tools/autodeploy.sh >/dev/null 2>&1
# 1. Portal: when GitHub main is ahead of the live copy and has been quiet for 4 minutes (so an upload made in
#    several commits, 1/3 2/3 3/3, goes live as one), run deploy.sh - same clash checks, lock and must-still-work check.
#    A commit whose deploy failed is not retried until GitHub moves on. A failed build leaves the old portal running.
# 2. Engine: when a newer vk-engine-rNN.tgz is in the Drive releases folder, unpack it with pull.sh and restart vlengine.
# Every result is written to /var/log/kcportal-autodeploy.log and shown to Super Admin (data/autodeploy.json).
set -u
L=/var/log/kcportal-autodeploy.log; ST=/var/lib/kcportal; mkdir -p "$ST"; touch "$L"
now() { TZ=Asia/Kolkata date '+%d-%m-%Y %H:%M IST'; }
note() { echo "$(now) | $1" >> "$L"; tail -n 30 "$L" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.stringify({updated:new Date().toISOString(),lines:s.trim().split("\n")})))' > /opt/kcportal/data/autodeploy.json 2>/dev/null || true; }
exec 8>/var/lock/kcportal-autodeploy.lock; flock -n 8 || exit 0

# ---- 1. portal
cd /opt/kcportal || exit 1
if git fetch -q origin main 2>/dev/null; then
  LOCAL=$(git rev-parse HEAD); REMOTE=$(git rev-parse origin/main)
  if [ "$LOCAL" != "$REMOTE" ] && [ "$(cat "$ST/autodeploy.bad" 2>/dev/null)" != "$REMOTE" ]; then
    AGE=$(( $(date +%s) - $(git log -1 --format=%ct origin/main) ))
    if [ "$AGE" -ge 240 ]; then
      SUBJ=$(git log -1 --format=%s origin/main | cut -c1-80)
      OUT=$(timeout 20m bash deploy.sh "auto: $SUBJ" 2>&1)
      RES=$(echo "$OUT" | grep -E 'Must-still-work check passed|MUST-STILL-WORK CHECK FAILED|STOPPED|BUILD FAILED|Another chat is deploying|Could not' | tail -1 | cut -c1-90)
      if echo "$OUT" | grep -q 'Must-still-work check passed'; then
        note "portal LIVE $(git log --oneline -1 | cut -c1-60) | $RES"
      elif echo "$OUT" | grep -q 'Another chat is deploying'; then
        :   # a manual deploy is running; try again in 5 minutes
      else
        echo "$REMOTE" > "$ST/autodeploy.bad"
        note "portal NOT LIVE ${REMOTE:0:7} $SUBJ | ${RES:-no result} | not retried until GitHub moves on"
      fi
    fi
  fi
fi

# ---- 2. engine
NEWEST=$(timeout 120 rclone lsf --drive-root-folder-id 1vve8iLmJFcZ3D25_Ewhvxgjrt9OaVFAC gdrive: --include 'vk-engine-r*.tgz' 2>/dev/null | sed -n 's/^vk-engine-r\([0-9]*\)\.tgz$/\1/p' | sort -n | tail -1)
HAVE=$(cat "$ST/engine.release" 2>/dev/null || echo 0)
if [ -n "$NEWEST" ] && [ "$NEWEST" -gt "$HAVE" ] 2>/dev/null; then
  if [ "$HAVE" = 0 ]; then echo "$NEWEST" > "$ST/engine.release"; note "engine baseline r$NEWEST recorded (nothing installed)"
  elif sh /opt/vakpati/pull.sh "vk-engine-r$NEWEST.tgz" >/tmp/autodeploy-engine.log 2>&1 && docker restart vlengine >/dev/null 2>&1; then
    sleep 8
    if curl -sf -m 10 http://127.0.0.1:3210/health >/dev/null 2>&1 || curl -sf -m 10 http://127.0.0.1:3210/ >/dev/null 2>&1; then
      echo "$NEWEST" > "$ST/engine.release"; note "engine LIVE r$NEWEST"
    else echo "$NEWEST" > "$ST/engine.release"; note "engine r$NEWEST installed but not answering on :3210 - check vlengine"; fi
  else echo "$NEWEST" > "$ST/engine.release"; note "engine r$NEWEST FAILED to install - see /tmp/autodeploy-engine.log"; fi
fi
exit 0
