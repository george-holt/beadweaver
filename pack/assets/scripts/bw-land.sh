#!/usr/bin/env bash
# Land every dispatch-merging bead in this rig (bw-hs8.8): a human already clicked Merge in the
# cockpit (or the equivalent on this bead's city bead, bw-hs8.5), stamping dispatch-merging; this
# order just runs the mechanical squash-merge-and-close that Lite's reconciler would, via `bw land`
# (dist/bw.js, wraps src/dispatch/mergeQueue.ts). Not the gastown pack's refinery.
set -euo pipefail
cd "$GC_RIG_ROOT"
# See bw-verify.sh for why this is scoped to the rig and not ~/.beadweaver.
export BEADWEAVER_HOME="${BEADWEAVER_HOME:-$GC_RIG_ROOT/.beadweaver-home}"
node "$GC_RIG_ROOT/dist/bw.js" land
