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

/**
 * The lines of `source` that log a user action whose callback runs a Beadweaver command directly (bw-baqd): a `clicks.*` call
 * on a line with `executeCommand('beadweaver.`. A user does not run `beadweaver.*` commands out of sight: they use a control
 * (a menu item, a button, the command palette). The palette's own accept line runs a `workbench.action.*` command, not one of ours.
 */
function directCommandActions(source) {
  return source.split('\n').flatMap((text, i) => {
    const t = text.trim();
    if (t.startsWith('//') || t.startsWith('*')) return [];
    return LOGGED.test(t) && /executeCommand\(\s*['"`]beadweaver\./.test(t) ? [{ line: i + 1, text: t }] : [];
  });
}

/** The visible actions of `source` that do not go through ClickLog. */
function unloggedActions(source) {
  return visibleActions(source).filter((a) => !LOGGED.test(a.text));
}

/**
 * The lines of `source` that log a pointer target in the sidebar (bw-vjme: the takes record with the sidebar closed, so no
 * click may name it): a ClickLog call whose target is a sidebar row, pane or part. The palette's own list rows are not.
 */
function sidebarTargets(source) {
  return source.split('\n').flatMap((text, i) => {
    const t = text.trim();
    if (t.startsWith('//') || t.startsWith('*') || !/\bclicks\.\w+\(/.test(t)) return [];
    if (/activeRow\(|\.pane-header|part\.sidebar|\.pane\b|viewlet|activeBeads/.test(t)) return [{ line: i + 1, text: t }];
    return [];
  });
}

/** Whether the scenario closes the sidebar before its capture starts (`closeSidebar` marked `// setup:`). */
function closesSidebar(source) {
  return /executeCommand\('workbench\.action\.closeSidebar'\).*\/\/\s*setup:/.test(source);
}

/**
 * Throws when a take's pointer log (clicks.json's clicks) names a sidebar target: a label naming Active Beads, the sidebar
 * or a tree row. The Now board's cards are not the sidebar.
 */
function assertNoSidebarClicks(clicks) {
  const bad = clicks.filter((c) => /sidebar|active beads|tree row/i.test(String(c.label)));
  if (bad.length) throw new Error(`the take's pointer log names the sidebar, which is closed: ${bad.map((c) => c.label).join(', ')}`);
}

/** Chrome the film must not show (bw-mxgh): the dev host's window title and the status bar's metric badge. */
const HIDDEN_CHROME = /\[Extension Development Host\]|metric alerts/i;

/** Throws when a take's pointer log (clicks.json's clicks) names the window title or the status-bar badge. */
function assertNoHiddenChrome(clicks) {
  const bad = clicks.filter((c) => HIDDEN_CHROME.test(String(c.label)));
  if (bad.length) throw new Error(`the take's pointer log names hidden chrome (window title or status bar): ${bad.map((c) => c.label).join(', ')}`);
}

module.exports = { SCENARIOS, HARNESS_ONLY, visibleActions, unloggedActions, directCommandActions, sidebarTargets, closesSidebar, assertNoSidebarClicks, HIDDEN_CHROME, assertNoHiddenChrome };
