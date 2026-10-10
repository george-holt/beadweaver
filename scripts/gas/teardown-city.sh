#!/usr/bin/env bash
# Stop the scratch city's agents and its Dolt, unregister it from the supervisor (bw-gesb.2).
#   wsl --cd ~ -- bash /mnt/c/<repo>/scripts/gas/teardown-city.sh ~/gas-ci-1 [--rm]
# --rm also deletes <target-dir>. Never touches ~/gas-exp or other cities.
set -euo pipefail
case "$(pwd -P)" in /mnt/*) echo "teardown-city: REFUSED: cwd under /mnt; use wsl --cd ~" >&2; exit 2 ;; esac
TARGET=$(realpath -m -- "${1:?usage: teardown-city.sh <target-dir> [--rm]}")
case "$TARGET" in "$HOME/gas-exp"|"$HOME/gas-exp"/*) echo "teardown-city: REFUSED: ~/gas-exp is the shared spike city" >&2; exit 2 ;; esac
CITY=$TARGET/city
[ -d "$CITY/.gc" ] || { echo "teardown-city: no city at $CITY" >&2; exit 2; }
PATH=$(printf %s "$PATH" | tr ':' '\n' | grep -v '^/mnt/' | paste -sd:)
export PATH="$TARGET/bin:$HOME/.local/bin:$PATH" GC_HOME="$TARGET/gc-home"
rc=0
gc stop "$CITY" || rc=$?   # keep going on failure (e.g. a half-built city): still stop its Dolt
[ ! -d "$GC_HOME" ] || gc supervisor uninstall || true   # stops + removes this city's own gascity-supervisor-gc-home-* unit (GC_HOME above); the machine unit is not involved
gc status "$CITY" 2>&1 | grep -E 'agents running' || true
# gc stop does not reliably stop the city's bd-owned Dolt, and a bd read (even gc status) restarts it.
# Orphans survive gc stop: the bd db-proxy that respawns Dolt, and `gc nudge poll` pollers. Kill every
# process whose cwd is inside this city (never another city's), proxy first, twice to catch respawns.
for pass in 1 2; do
  for p in $(pgrep -f 'db-proxy-child' || true) $(pgrep -x dolt || true) $(pgrep -f 'nudge poll' || true); do
    case "$(readlink "/proc/$p/cwd" 2>/dev/null)" in "$CITY"|"$CITY"/*) kill "$p" 2>/dev/null && echo "teardown-city: killed pid $p" ;; esac
  done
  sleep 1
done
if [ "${2:-}" = --rm ]; then rm -rf -- "$TARGET"; echo "teardown-city: removed $TARGET"; fi
exit $rc
