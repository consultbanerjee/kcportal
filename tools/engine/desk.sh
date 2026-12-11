#!/bin/sh
# Fetch Desk, engine side (owner 11.12.2026). Host cron: */10 * * * * sh /opt/kcportal/tools/engine/desk.sh
# 1. judgments fetched from the Mac mini: apply, mark landmark, hand ids back (marks.jsonl -> resolved.jsonl)
# 2. Act and Bill texts (texts/<item>.json): copy to Google Drive first (master copy), then store in the engine
#    (Bills store / statute library) and hand results back (texts-done.jsonl); the server copies are then removed
# 3. conversion requests (convert.jsonl) are added to the engine's convert queue
# The writer lock keeps each step from clashing with other engine jobs.
D=/opt/kcportal/data/desk; L=/opt/vakpati/data/logs/desk.log
cd /opt/vakpati/engine || exit 1
RUN="timeout 30m docker compose -p vakpati run --rm -T -v /opt/kcportal/tools/engine:/tools:ro -v $D:/desk vljob"

if [ -f "$D/marks.jsonl" ]; then
  S=$(stat -c %s "$D/marks.jsonl")
  if [ ! -f "$D/.seen" ] || [ "$(cat "$D/.seen")" != "$S" ] || [ -f "$D/.pending" ]; then
    OUT=$($RUN sh -c "node bin/writer.js --once >/dev/null 2>&1; node /tools/desk-apply.js /desk" 2>&1 | tail -1)
    echo "$(date '+%F %T') marks $OUT" >> $L
    echo "$S" > "$D/.seen"
    case "$OUT" in *'"pending":0'*) rm -f "$D/.pending";; *) touch "$D/.pending";; esac
  fi
fi

if ls "$D"/texts/*.json >/dev/null 2>&1; then
  # master copy on Google Drive before anything is applied; stop if Drive cannot be reached
  if rclone copy "$D/texts" gdrive:Vakpati_Backups/desk-texts --include '*.json' --max-depth 1 >/dev/null 2>&1; then
    OUT=$($RUN node /tools/desk-texts.js /desk 2>&1 | tail -1)
    echo "$(date '+%F %T') texts $OUT" >> $L
    case "$OUT" in *'"bills":0'*) ;; *'"bills":'*) $RUN node bin/bills.js link >/dev/null 2>&1;; esac
    rm -f "$D"/texts/done/*.json
  else
    echo "$(date '+%F %T') texts: Google Drive copy failed, nothing applied" >> $L
  fi
fi

if [ -s "$D/convert.jsonl" ]; then
  Q=/opt/vakpati/data/lists/convert-queue.txt; mkdir -p "$(dirname $Q)"
  python3 -c "import json,sys
for l in open('$D/convert.jsonl'):
  try: r=json.loads(l)
  except Exception: continue
  print('\t'.join(['desk-'+str(r.get('kind','')), str(r.get('item','')), str(r.get('title','')).replace('\t',' '), str(r.get('url','')), str(r.get('reason','')).replace('\t',' ')]))" >> "$Q" 2>/dev/null \
    && : > "$D/convert.jsonl"
fi
