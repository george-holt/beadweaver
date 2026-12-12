/**
 * The one prerequisite preflight (bw-thax.1): git, bd, Claude Code, a signed-in Claude account and verify commands.
 * Run at activation (logged) and before a sling (a `blocks` finding refuses the launch, see `Launcher.configCheck`).
 * It names every missing prerequisite in ONE message with the fix for each. Pure: the probes live in the caller
 * (`prerequisites.ts` for PATH, `configConflicts.ts` `signInFinding` for sign-in). No `vscode` import, and no install URLs
 * (scripts/check-shipped-network.js fails the build on an outside URL in shipped code).
 */

import type { Prerequisite } from '../prerequisites';
import type { ConfigFinding } from './configConflicts';

export interface PreflightInput {
  /** From `probePrerequisites`. */
  missing: readonly Prerequisite[];
  /** `false` when Claude Code answered that it is signed out; `undefined` when not probed (nothing is said then). */
  signedIn: boolean | undefined;
  /** The project's verify commands (`verifyCommands()` in extension.ts). */
  verifyCommands: readonly string[];
}

const NOT_INSTALLED: Record<Prerequisite, string> = {
  git: 'git is not installed (install git, then reload the window)',
  bd: 'bd (Beads) is not installed (install bd, then reload the window)',
  claude: 'Claude Code is not installed (install Claude Code, then reload the window)',
};

/** One sentence per missing prerequisite, in a fixed order; empty when all are present. */
export function preflightProblems(input: PreflightInput): string[] {
  const problems: string[] = (['git', 'bd', 'claude'] as const).filter((p) => input.missing.includes(p)).map((p) => NOT_INSTALLED[p]);
  if (input.signedIn === false) {
    problems.push('Claude Code is not signed in (run `claude` and use /login)');
  }
  if (input.verifyCommands.length === 0) {
    problems.push('No verify commands are set, so verify would fail after the work is done (run "Beadweaver: Open Project Settings" and add them)');
  }
  return problems;
}

/** The single message naming every missing prerequisite and its fix; empty string when nothing is missing. */
export function preflightMessage(input: PreflightInput): string {
  const problems = preflightProblems(input);
  return problems.length === 0 ? '' : `Beadweaver cannot sling yet: ${problems.join('; ')}.`;
}

/** The message as a `blocks` config finding, so the launcher refuses with it; undefined when nothing is missing. */
export function preflightFinding(input: PreflightInput): ConfigFinding | undefined {
  const message = preflightMessage(input);
  return message === '' ? undefined : { code: 'preflight', severity: 'blocks', file: '', message };
}
