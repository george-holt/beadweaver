#!/usr/bin/env bash
# Verify every bw-* bead currently dispatch-running in this rig (bw-hs8.8). Mechanical: no LLM
# judgment, just `bw verify <id>` (dist/bw.js, wraps src/dispatch/verify.ts) per candidate. No
# payload is passed with the bead.updated event that triggers this order (confirmed,
# docs/spikes/gas-city-native-alignment.md section 4), so each firing re-scans every running bead
# rather than acting on "the" bead that changed; a bead already past dispatch-running is a cheap
# no-op for `bw verify` to re-check (it reads the bead's own labels, not this script's state).
set -euo pipefail
cd "$GC_RIG_ROOT"
# dist/bw.js reads project settings (gate commands, etc.) from $BEADWEAVER_HOME/projects/<rig
# dir name>.json, defaulting to ~/.beadweaver when unset -- the real user's home, which this order's
# own environment should never touch. Point it at the rig's own copy instead so the gate's
# configuration travels with the rig, not with whatever environment happened to start the city.
export BEADWEAVER_HOME="${BEADWEAVER_HOME:-$GC_RIG_ROOT/.beadweaver-home}"
RUNNING=$(bd list --label dispatch-running --flat --json 2>/dev/null | jq -r '(if type == "array" then . else [.] end) | .[].id' 2>/dev/null || true)
for id in $RUNNING; do
  echo "bw-verify: $id"
  node "$GC_RIG_ROOT/dist/bw.js" verify "$id"
done
