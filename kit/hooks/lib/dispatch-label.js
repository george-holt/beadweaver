'use strict';

/*
 * The `dispatch-human` label (bw-zywh.4; Beadweaver docs/design/conventions.md). A bead claimed by an
 * ordinary /bead session is in_progress with no dispatch-* label, so a dispatcher cannot see it;
 * bd-claim.js labels it, bd-session-release.js unlabels it.
 *
 * Per-workspace opt-out: bd config key `dispatch.human_label` set to off/false/no/0. Absent or any
 * other value means on. A bead that already carries any dispatch-* label (a dispatched bead, or one
 * already human-owned) is left alone, so it never carries two.
 */

const { runBd } = require('./bd-common');

const HUMAN_LABEL = 'dispatch-human';
const CONFIG_KEY = 'dispatch.human_label';
const OFF = new Set(['off', 'false', 'no', '0']);

/** Should a claim of `bead` add dispatch-human, given the raw config value? Pure. */
function wantsHumanLabel(bead, configValue) {
  if (OFF.has(String(configValue || '').trim().toLowerCase())) return false;
  return !((bead && bead.labels) || []).some((l) => l.startsWith('dispatch-'));
}

/** Raw value of the config key in the workspace at `cwd`; '' when unset or unreadable (unreadable = default on). */
function readHumanLabelConfig(cwd) {
  try {
    return JSON.parse(runBd(['config', 'get', CONFIG_KEY, '--json', '-C', cwd]).out).value || '';
  } catch {
    return '';
  }
}

module.exports = { HUMAN_LABEL, CONFIG_KEY, wantsHumanLabel, readHumanLabelConfig };
