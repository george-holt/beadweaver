/**
 * The setup page's dependency check (bw-mmxu): what the chosen mode needs on this machine, each missing item with a fix the
 * page shows. Every probe is a port, so a test stubs a missing tool; the defaults run the real tools off the host thread.
 *
 * No `vscode` import.
 */

import { spawnBdProcess } from '../backend/bdProcess';
import { runText } from '../backend/gitAsync';
import { isGitHubUrl, type RepoMode, type StealthLanding } from '../backend/stealth';
import { resolveClaudeExecutableAsync } from '../dispatch/claudeExecutable';
import { installCommandsOffered } from '../dispatch/stealthCommands';

export type DependencyId = 'git' | 'bd' | 'claude' | 'commands' | 'gh';

/** The lowest bd the adapter is verified against (src/test/integration/bdVersionFacts.test.ts). */
export const MIN_BD_VERSION = '1.3.1';

export interface Missing {
  id: DependencyId;
  /** What is missing, in a sentence. */
  label: string;
  /** How to fix it: a command to run or a link to open. (No item has a button: Beadweaver cannot install git, bd, claude or gh itself.) */
  fix: { kind: 'command' | 'link'; text: string };
}

/** The probes. Each resolves; a tool that is not there is a value, never a throw. */
export interface DependencyPorts {
  /** `git --version` text, or undefined when git is not installed. */
  git(): Promise<string | undefined>;
  /** `bd --version` text, or undefined when bd is not installed. */
  bd(): Promise<string | undefined>;
  /** The resolved `claude` executable, or undefined when it is not on PATH. */
  claude(): Promise<string | undefined>;
  /** Whether gh is installed and signed in. */
  gh(): Promise<'ok' | 'notInstalled' | 'notSignedIn'>;
  /** Whether the commands Beadweaver offers to install are installed; only asked when {@link installCommandsOffered}. */
  commandsInstalled(): boolean;
}

export function realDependencyPorts(cwd: string): DependencyPorts {
  const versionOf = (command: string): Promise<string | undefined> => runText(command, ['--version'], { cwd, timeoutMs: 15_000 }).then((s) => s, () => undefined);
  return {
    git: () => versionOf('git'),
    bd: () => spawnBdProcess(['--version'], cwd).then((r) => r.stdout.trim(), () => undefined),
    claude: () => resolveClaudeExecutableAsync(),
    gh: async () => {
      if ((await versionOf('gh')) === undefined) {
        return 'notInstalled';
      }
      return runText('gh', ['auth', 'status'], { cwd, timeoutMs: 15_000 }).then(() => 'ok' as const, () => 'notSignedIn' as const);
    },
    commandsInstalled: () => true,
  };
}

/** `1.3.1` out of text like `bd version 1.3.1 (c1c4b642a)`, as numbers; undefined when there is none. */
export function parseVersion(text: string): number[] | undefined {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : undefined;
}

/** Whether `have` is at least `min`. */
export function versionAtLeast(have: number[], min: number[]): boolean {
  for (let i = 0; i < 3; i++) {
    if (have[i] !== min[i]) {
      return have[i] > min[i];
    }
  }
  return true;
}

/** Whether finished beads land by pull request: Stealth on, the chosen landing or else what origin says. */
export function landsByPullRequest(mode: RepoMode, landing: StealthLanding | '' | undefined, originUrl: string | undefined): boolean {
  if (mode !== 'stealthOn') {
    return false;
  }
  return landing ? landing === 'pullRequest' : originUrl !== undefined && isGitHubUrl(originUrl);
}

export interface DependencyNeeds {
  home: string;
  repoRoot: string;
  mode: RepoMode;
  /** The landing the save carries ('' decides from origin; undefined keeps the recorded one, passed in by the caller). */
  landing: StealthLanding | '' | undefined;
  originUrl: string | undefined;
}

/** Every dependency the chosen mode needs that is missing, in the order the page lists them. */
export async function checkDependencies(needs: DependencyNeeds, ports: DependencyPorts): Promise<Missing[]> {
  const out: Missing[] = [];
  if ((await ports.git()) === undefined) {
    out.push({ id: 'git', label: 'git is not installed (or not on PATH).', fix: { kind: 'link', text: 'git-scm.com/downloads' } });
  }
  const bd = await ports.bd();
  const have = bd === undefined ? undefined : parseVersion(bd);
  if (bd === undefined) {
    out.push({ id: 'bd', label: 'bd (Beads) is not installed (or not on PATH).', fix: { kind: 'link', text: 'github.com/gastownhall/beads' } });
  } else if (!have || !versionAtLeast(have, parseVersion(MIN_BD_VERSION)!)) {
    out.push({ id: 'bd', label: `bd is older than ${MIN_BD_VERSION}, the oldest Beadweaver supports (found: ${bd}).`, fix: { kind: 'link', text: 'github.com/gastownhall/beads' } });
  }
  if ((await ports.claude()) === undefined) {
    out.push({ id: 'claude', label: 'The Claude Code CLI (claude) is not on PATH.', fix: { kind: 'link', text: 'docs.claude.com/en/docs/claude-code/setup' } });
  }
  if (installCommandsOffered(needs.home, needs.repoRoot) && !ports.commandsInstalled()) {
    out.push({ id: 'commands', label: "Beadweaver's slash commands are not installed in this repository.", fix: { kind: 'command', text: 'Run "Beadweaver: Install Commands" from the command palette' } });
  }
  if (landsByPullRequest(needs.mode, needs.landing, needs.originUrl)) {
    const gh = await ports.gh();
    if (gh === 'notInstalled') {
      out.push({ id: 'gh', label: 'The gh CLI is not installed, and finished beads land by pull request.', fix: { kind: 'link', text: 'cli.github.com' } });
    } else if (gh === 'notSignedIn') {
      out.push({ id: 'gh', label: 'The gh CLI is not signed in, and finished beads land by pull request.', fix: { kind: 'command', text: 'gh auth login' } });
    }
  }
  return out;
}
