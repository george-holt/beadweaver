'use strict';

/*
 * The `dispatch-human` label (bw-zywh.4; Beadweaver docs/design/conventions.md). A bead claimed by an
 * ordinary /bead session is in_progress with no dispatch-* label, so a dispatcher cannot see it;
 * bd-claim.js labels it, bd-session-release.js unlabels it.
 *
 * Opt-in per repo: .claude/kit/config.json `dispatchHumanLabel: true` (lib/kit-config.js, bw-dtmc); absent or
 * anything other than true means off. A bead that already carries any dispatch-* label (a dispatched
 * bead, or one already human-owned) is left alone, so it never carries two.
 */

const { readKitConfig } = require('./kit-config');

const HUMAN_LABEL = 'dispatch-human';

/** Should a claim of `bead` add dispatch-human, given the config's dispatchHumanLabel value? Pure. */
function wantsHumanLabel(bead, dispatchHumanLabel) {
  if (dispatchHumanLabel !== true) return false;
  return !((bead && bead.labels) || []).some((l) => l.startsWith('dispatch-'));
}

/** dispatchHumanLabel from the kit config governing `cwd`. */
function readHumanLabelConfig(cwd) {
  return readKitConfig(cwd).dispatchHumanLabel;
}

module.exports = { HUMAN_LABEL, wantsHumanLabel, readHumanLabelConfig };
