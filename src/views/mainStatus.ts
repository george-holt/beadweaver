/**
 * `main red` in the status bar (bw-dtux, docs/design/checks.md "The main row"): a segment of the one item that exists only
 * while main is red, whose action focuses the Checks view. Nothing shows while main is green, being checked or not checked.
 * No `vscode` import: the caller passes the command that shows the view.
 */

import type { MainCondition } from './mainCondition';
import { mainDescription } from './mainCondition';
import type { StatusSegment } from './statusBarHub';

export const SHOW_CHECKS_LABEL = 'Show Checks';

export function mainStatusSegment(c: MainCondition, showChecks: () => unknown): StatusSegment | undefined {
  if (c.state !== 'red') {
    return undefined;
  }
  return {
    text: 'main red',
    tooltip: `main: ${mainDescription(c)}`,
    actions: [{ label: SHOW_CHECKS_LABEL, run: showChecks }],
    direct: true,
  };
}
