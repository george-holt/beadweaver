'use strict';

/*
 * Which steps of the explainer takes a viewer sees, and whether each logs a pointer target (bw-ccnp). The follow camera
 * and the drawn pointer both come from clicks.json (src/test/demo/clickLog.ts), so a step that runs a command or types
 * text without going through ClickLog leaves the pointer where it was and the camera nothing to follow.
 *
 * A visible action is a line of a take that calls `executeCommand(` or `.sendText(`. It logs a target when the same
 * line goes through `clicks.around(` (a click), `clicks.typed(` (typing into a field) or `clicks.landed(` (an
 * action whose target appears once it has run). Two kinds of line are not visible actions:
 *   - a line ending `// setup:` -- it runs before the capture starts, or restores the starting state;
 *   - a command in HARNESS_ONLY -- the scenario's own polling, which no viewer does.
 */

const SCENARIOS = ['src/test/demo/explainerSections23.demo.ts', 'src/test/demo/explainerSections457.demo.ts'];

/** Commands the scenario runs for itself, repeatedly, to read the screen: never a step a viewer takes. */
const HARNESS_ONLY = ['beadweaver.activeBeads.focus'];

const ACTION = /\bexecuteCommand\(|\.sendText\(/;
const LOGGED = /\bclicks\.(around|typed|landed)\(/;

/** [{ line (1-based), text }] for each visible action in `source`. */
function visibleActions(source) {
  return source.split('\n').flatMap((text, i) => {
    const t = text.trim();
    if (t.startsWith('//') || t.startsWith('*') || !ACTION.test(t)) return [];
    if (/\/\/\s*setup:/.test(t)) return [];
    if (HARNESS_ONLY.some((c) => t.includes(`'${c}'`))) return [];
    return [{ line: i + 1, text: t }];
  });
}

/** The visible actions of `source` that do not go through ClickLog. */
function unloggedActions(source) {
  return visibleActions(source).filter((a) => !LOGGED.test(a.text));
}

module.exports = { SCENARIOS, HARNESS_ONLY, visibleActions, unloggedActions };
