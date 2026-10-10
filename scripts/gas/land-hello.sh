#!/usr/bin/env bash
# File a trivial bead in the scratch city's own store, sling it to the worker, wait for close (bw-gesb.2).
#   wsl --cd ~ -- bash /mnt/c/<repo>/scripts/gas/land-hello.sh ~/gas-ci-1 [timeout-seconds, default 240]
# Exit 0 only if the bead closed AND hello.txt exists in a worker worktree. Spends a little haiku quota.
set -euo pipefail
case "$(pwd -P)" in /mnt/*) echo "land-hello: REFUSED: cwd under /mnt (bd prime hook incident); use wsl --cd ~" >&2; exit 2 ;; esac
TARGET=$(realpath -m -- "${1:?usage: land-hello.sh <target-dir> [timeout]}") TIMEOUT=${2:-240}
CITY=$TARGET/city
[ -d "$CITY/.gc" ] || { echo "land-hello: no city at $CITY" >&2; exit 2; }
PATH=$(printf %s "$PATH" | tr ':' '\n' | grep -v '^/mnt/' | paste -sd:)
export PATH="$TARGET/bin:$HOME/.local/bin:$PATH" GC_HOME="$TARGET/gc-home"
cd "$CITY"

OUT=$(gc bd create "Write hello.txt" -d "Create a file named hello.txt in your current directory containing exactly the word: landed" --json)
ID=$(printf %s "$OUT" | jq -r 'if type=="array" then .[0].id else .id end')
[ -n "$ID" ] && [ "$ID" != null ] || { echo "land-hello: could not parse bead id from: $OUT" >&2; exit 1; }
echo "land-hello: filed $ID"
gc sling worker "$ID"
START=$SECONDS
while :; do
  STATUS=$(gc bd show "$ID" --json | jq -r 'if type=="array" then .[0].status else .status end')
  [ "$STATUS" = closed ] && break
  [ $((SECONDS - START)) -lt "$TIMEOUT" ] || { echo "land-hello: $ID still $STATUS after ${TIMEOUT}s" >&2; exit 1; }
  sleep 5
done
echo "land-hello: $ID closed after $((SECONDS - START))s"
HELLO=$(find "$CITY/.gc/worktrees" -name hello.txt 2>/dev/null | head -1)
[ -n "$HELLO" ] || { echo "land-hello: $ID closed but no hello.txt under $CITY/.gc/worktrees" >&2; exit 1; }
echo "land-hello: $HELLO = $(cat "$HELLO")"
gc bd show "$ID" --json | jq -r 'if type=="array" then .[0] else . end | "close_reason: \(.close_reason)"'
