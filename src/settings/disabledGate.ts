/**
 * Whether Beadweaver runs in a project at all (bw-aztk, docs/design/disable.md). Pure, no `vscode` import.
 *
 * The extension's whole background life (reconciler, merge queue, polls, catch-up fetches, validations, the setup page, kit
 * installs, sessions) starts inside one function, `activateEnabled` in src/extension.ts. `activateOrDisabled` is the only caller of
 * it: a project the user switched off never reaches it, so none of that starts, instead of each part having to check a flag.
 * New background work therefore needs no check of its own, as long as it is started from `activateEnabled`.
 */

import { isProjectDisabled } from './projectSettings';

export interface DisabledGateDeps {
  home: string;
  /** The first workspace folder, or undefined when none is open (nothing is disabled then). */
  workspace: string | undefined;
}

/** Runs `enabled` for a project that is on and `disabled` for one the user switched off. A read that fails counts as on. */
export function activateOrDisabled<T>(deps: DisabledGateDeps, enabled: () => T, disabled: () => T): T {
  let off = false;
  try {
    off = deps.workspace !== undefined && isProjectDisabled(deps.home, deps.workspace);
  } catch {
    off = false;
  }
  return off ? disabled() : enabled();
}

/** What the disable confirmation tells the user, which is also the in-flight policy (docs/design/disable.md "Work in flight"). */
export const DISABLE_CONFIRMATION =
  'Switch Beadweaver off for this project? Nothing is deleted or changed in the repo, and other projects are unaffected. ' +
  'Beadweaver stops working here when the window reloads: a running agent session ends with the reload, and beads that are Ready to merge, ' +
  'in flight or waiting for cleanup stay exactly as they are until the user switches Beadweaver back on.';

export const DISABLED_MESSAGE = 'Beadweaver is switched off for this project. Nothing runs here until the user switches it back on.';
