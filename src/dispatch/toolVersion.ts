/**
 * Tool-version gap (bw-jhhv.4): how far `origin/main` has moved past the commit `npm run promote`
 * last installed (`~/.beadweaver/tool.json`, `scripts/promote/lib.js`'s `writeToolJson`), and how
 * much of that gap touches `kit/` or `pack/` -- the paths that change guardrails or the Gas City
 * pack (docs/decisions.md#tool-and-workpiece). Plain git/fs reads, independent of the bead store;
 * no `vscode` import.
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { beadweaverHome } from '../settings/projectSettings';

export interface ToolVersionGap {
  /** The commit `tool.json` records as currently installed. */
  commit: string;
  /** `tool.json`'s recorded `version` (MAJOR.MINOR.N, N = rev-list count of `commit` -- bw-tmhq's
   * versioning scheme). Undefined for a tool.json written before this field existed; the display
   * falls back to the commit in that case. */
  version?: string;
  /** Commits reachable from `origin/main` but not from `commit`; 0 means the tool is up to date. */
  aheadCount: number;
  /** Of `aheadCount`, how many touch `kit/` or `pack/`. */
  guardrailCount: number;
}

function git(repoRoot: string, args: string[]): string {
  return execFileSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

/** `tool.json`'s recorded `commit` and `version`, or undefined: the file is missing/unreadable, or has
 * no `commit` string -- the tool was never promoted. `version` is undefined on a tool.json written
 * before bw-tmhq stamped one. */
function installedTool(home: string): { commit: string; version?: string } | undefined {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(path.join(home, 'tool.json'), 'utf8'));
    if (!raw || typeof raw !== 'object') {
      return undefined;
    }
    const commit = (raw as Record<string, unknown>).commit;
    if (typeof commit !== 'string' || commit === '') {
      return undefined;
    }
    const version = (raw as Record<string, unknown>).version;
    return { commit, version: typeof version === 'string' && version !== '' ? version : undefined };
  } catch {
    return undefined;
  }
}

/**
 * The gap between `home`'s installed commit and `repoRoot`'s `origin/main`. Undefined when the tool was
 * never promoted, or either `git rev-list` call fails (no `origin/main`, not a git repo) -- never throws,
 * so a bad read never takes the status bar down.
 */
export function readToolVersionGap(repoRoot: string, home: string = beadweaverHome()): ToolVersionGap | undefined {
  const tool = installedTool(home);
  if (!tool) {
    return undefined;
  }
  try {
    const range = `${tool.commit}..origin/main`;
    const aheadCount = parseInt(git(repoRoot, ['rev-list', '--count', range]), 10);
    const guardrailCount = parseInt(git(repoRoot, ['rev-list', '--count', range, '--', 'kit/', 'pack/']), 10);
    return { commit: tool.commit, version: tool.version, aheadCount, guardrailCount };
  } catch {
    return undefined;
  }
}

/** The first 7 hex characters: the same length `git` itself abbreviates a sha to by default. */
function short(commit: string): string {
  return commit.slice(0, 7);
}

/** The version to show: `gap.version` when `tool.json` recorded one, else the short sha (an older
 * tool.json, written before bw-tmhq, never promoted since). */
function label(gap: ToolVersionGap): string {
  return gap.version ?? short(gap.commit);
}

/**
 * `Tool <version> up to date`, `Tool <version>, main n ahead`, or `Tool <version>, main n ahead (m
 * guardrail)` when any of those n touch `kit/` or `pack/`. `undefined` (never promoted) renders as
 * `''`, so the status bar adds nothing for a tool this cockpit has never promoted.
 */
export function toolVersionText(gap: ToolVersionGap | undefined): string {
  if (!gap) {
    return '';
  }
  if (gap.aheadCount === 0) {
    return `Tool ${label(gap)} up to date`;
  }
  const guardrail = gap.guardrailCount > 0 ? ` (${gap.guardrailCount} guardrail)` : '';
  return `Tool ${label(gap)}, main ${gap.aheadCount} ahead${guardrail}`;
}

/** The status bar tooltip's tool-version line: the same facts as {@link toolVersionText}, spelled out,
 * with the full commit alongside the version for traceability. */
export function toolVersionTooltip(gap: ToolVersionGap | undefined): string {
  if (!gap) {
    return 'Tool version: not promoted yet.';
  }
  const at = gap.version ? `${gap.version} (commit ${gap.commit})` : gap.commit;
  if (gap.aheadCount === 0) {
    return `Tool is at ${at}, the same commit as origin/main.`;
  }
  const guardrail =
    gap.guardrailCount > 0
      ? ` ${gap.guardrailCount} of them touch kit/ or pack/ (guardrails or the Gas City pack).`
      : '';
  return `Tool is at ${at}; origin/main is ${gap.aheadCount} commit${gap.aheadCount === 1 ? '' : 's'} ahead.${guardrail}`;
}
