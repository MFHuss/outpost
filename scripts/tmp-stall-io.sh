#!/usr/bin/env bash
# TEMPORARY (claude/venue-stall): every second, bytes each process caused to be
# written to storage (/proc/<pid>/io write_bytes). Removed before merge.
while true; do
  t=$(date -u +%T)
  for p in /proc/[0-9]*; do
    w=$(grep -s '^write_bytes' "$p/io" | cut -d' ' -f2)
    [ -n "$w" ] && [ "$w" != 0 ] && echo "$t ${p#/proc/} $(cat "$p/comm" 2>/dev/null | tr ' ' _) $w"
  done
  sleep 1
done
