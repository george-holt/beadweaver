/**
 * Opens the first-run walkthrough once per machine (bw-thax.5, architecture.md "Walkthrough").
 * No vscode import: the caller passes the globalState, the command runner and the test-host flag.
 */
export const FIRST_RUN_SHOWN_KEY = 'beadweaver.firstRunShown';
export const WALKTHROUGH_OPEN_ARGS = ['workbench.action.openWalkthrough', 'george-holt.beadweaver#beadweaver.firstRun', false] as const;

export interface FirstRunDeps {
  state: { get<T>(key: string): T | undefined; update(key: string, value: unknown): PromiseLike<void> | void };
  inTestHost: boolean;
  run: (command: string, ...args: unknown[]) => PromiseLike<unknown> | unknown;
}

/** Issues the open command the first time only, and records that before it runs so a reload cannot repeat it. Returns whether it opened. */
export async function openWalkthroughOnce(deps: FirstRunDeps): Promise<boolean> {
  if (deps.inTestHost || deps.state.get<boolean>(FIRST_RUN_SHOWN_KEY)) {
    return false;
  }
  await deps.state.update(FIRST_RUN_SHOWN_KEY, true);
  await deps.run(...WALKTHROUGH_OPEN_ARGS);
  return true;
}
