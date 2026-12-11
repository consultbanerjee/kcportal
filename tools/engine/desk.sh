#!/bin/sh
# Fetch Desk, engine side (owner 11.12.2026): apply judgments fetched from the Mac mini, mark them landmark, hand ids back.
# Host cron: */10 * * * * sh /opt/kcportal/tools/engine/desk.sh
# Runs only when there is something new in marks.jsonl; the writer lock keeps it from clashing with other engine jobs.
D=/opt/kcportal/data/desk; L=/opt/vakpati/data/logs/desk.log
[ -f "$D/marks.jsonl" ] || exit 0
S=$(stat -c %s "$D/marks.jsonl"); [ -f "$D/.seen" ] && [ "$(cat "$D/.seen")" = "$S" ] && [ ! -f "$D/.pending" ] && exit 0
cd /opt/vakpati/engine || exit 1
OUT=$(timeout 30m docker compose -p vakpati run --rm -T -v /opt/kcportal/tools/engine:/tools:ro -v "$D":/desk vljob sh -c "node bin/writer.js --once >/dev/null 2>&1; node /tools/desk-apply.js /desk" 2>&1 | tail -1)
echo "$(date '+%F %T') $OUT" >> $L
echo "$S" > "$D/.seen"
case "$OUT" in *'"pending":0'*) rm -f "$D/.pending";; *) touch "$D/.pending";; esac
