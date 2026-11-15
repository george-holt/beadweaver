'use strict';

/*
 * A manual claim joins the one lifecycle (bw-eptd.6, replacing bw-zywh.4's `dispatch-human`; Beadweaver
 * docs/design/conventions.md). A bead claimed by an ordinary /bead session would be in_progress with no dispatch-*
 * label, so a dispatcher could not see it; bd-claim.js stamps it `dispatch-running` with `dispatch_session` = the
 * claiming session's id, exactly as a sling does, and bd-session-release.js / bd-abandon.js undo that stamp.
 *
 * Opt-in per repo: .claude/kit/config.json `dispatchHumanLabel: true` (lib/kit-config.js, bw-dtmc); absent or
 * anything other than true means off. A bead that already carries any dispatch-* label (a dispatched bead) is
 * left alone, so it never carries two.
 */

const { readKitConfig } = require('./kit-config');

const { LABEL_RUNNING, DISPATCH_LABEL_PREFIX } = require('./dispatch-labels');

const RUNNING_LABEL = LABEL_RUNNING;
const DISPATCH_SESSION = 'dispatch_session';
const DISPATCH_STARTED_AT = 'dispatch_started_at';

/** Should a claim of `bead` stamp dispatch-running, given the config's dispatchHumanLabel value? Pure. */
function wantsRunningLabel(bead, dispatchHumanLabel) {
  if (dispatchHumanLabel !== true) return false;
  return !((bead && bead.labels) || []).some((l) => l.startsWith(DISPATCH_LABEL_PREFIX));
}

/**
 * Whether `bead`'s dispatch-running was stamped by `sessionId`'s own claim (its dispatch_session is that session):
 * only then may a release or an abandon remove it. A dispatched bead's session id is the launcher's, never the
 * releasing session's. Pure.
 */
function ownClaimStamp(bead, sessionId) {
  const labels = (bead && bead.labels) || [];
  const session = ((bead && bead.metadata) || {})[DISPATCH_SESSION];
  return labels.includes(RUNNING_LABEL) && typeof session === 'string' && session !== '' && session === sessionId;
}

/** The bd update args that undo the claim's stamp; [] when `bead` does not carry this session's own. */
function unstampArgs(bead, sessionId) {
  if (!ownClaimStamp(bead, sessionId)) return [];
  return ['--remove-label', RUNNING_LABEL, '--unset-metadata', DISPATCH_SESSION, '--unset-metadata', DISPATCH_STARTED_AT];
}

/** dispatchHumanLabel from the kit config governing `cwd`. */
function readRunningLabelConfig(cwd) {
  return readKitConfig(cwd).dispatchHumanLabel;
}

module.exports = {
  RUNNING_LABEL,
  DISPATCH_SESSION,
  DISPATCH_STARTED_AT,
  wantsRunningLabel,
  ownClaimStamp,
  unstampArgs,
  readRunningLabelConfig,
};
