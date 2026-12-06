/**
 * The snapshot-reads prompt (bw-dfsv.1, docs/design/stealth.md): Beadweaver offers to turn on bd's `export.auto`, which
 * makes reads much faster, and the user may say "don't ask again" for themselves or for the whole team. Pure, so a unit
 * test reads every branch; the notification itself is in src/extension.ts.
 *
 * Where each answer lives:
 *  - Just me: `snapshotPromptDismissed` in `~/.beadweaver/projects/<name>.json`, keyed by repo, never in the repo.
 *  - Everyone on this repo: the workspace setting `beadweaver.snapshot.promptOnOpen` = false, which is
 *    `.vscode/settings.json`, a committed file. Offered only in Shared; a Stealth repo commits nothing.
 */

import { readProjectSettings, writeProjectFlag, projectName } from '../settings/projectSettings';
import { repoMode } from './stealth';

export type DismissScope = 'me' | 'team';

export interface PromptInputs {
  home: string;
  repoRoot: string;
  /** The `beadweaver.snapshot.promptOnOpen` setting as the workspace resolves it (true by default). */
  teamSetting: boolean;
  /** The older per-workspace dismissal kept in VS Code's own storage; still honoured. */
  legacyDismissed: boolean;
  /** Whether the repo tracks `.beads/` (a git fact, passed in so this stays pure). */
  tracked: boolean;
}

/**
 * Whether to show the prompt. Not when export.auto is already on (the caller checks), when either dismissal is set,
 * or in Stealth over a tracked `.beads/`: enabling it would edit a tracked file, which Stealth exists to avoid, and
 * the setup page already warns about that combination.
 */
export function shouldPrompt(i: PromptInputs): boolean {
  if (!i.teamSetting || i.legacyDismissed) {
    return false;
  }
  if (readProjectSettings(i.home, projectName(i.repoRoot)).snapshotPromptDismissed) {
    return false;
  }
  return !(repoMode(i.home, i.repoRoot).mode === 'stealthOn' && i.tracked);
}

/** The notification text: it must not call `.beads/config.yaml` tracked when it is not. */
export function promptText(i: { home: string; repoRoot: string; tracked: boolean }): string {
  const stealth = repoMode(i.home, i.repoRoot).mode === 'stealthOn';
  const file = i.tracked ? 'Enabling it sets export.auto in .beads/config.yaml (a tracked file, so teammates get the change).' : 'Enabling it sets export.auto in .beads/config.yaml (not tracked here, so it stays on this machine).';
  return `Beadweaver can read beads ~100x faster from a snapshot bd keeps up to date. ${stealth ? 'Stealth: ' : ''}${file}`;
}

/** The scopes the user may pick for "Don't ask again": the team answer exists only where a committed file may be written. */
export function dismissScopes(i: { home: string; repoRoot: string }): DismissScope[] {
  return repoMode(i.home, i.repoRoot).mode === 'stealthOn' ? ['me'] : ['me', 'team'];
}

/** Records "just me" under the home folder. The team answer is a workspace setting the caller writes through VS Code. */
export function dismissForMe(home: string, repoRoot: string): void {
  writeProjectFlag(home, projectName(repoRoot), 'snapshotPromptDismissed', true);
}
