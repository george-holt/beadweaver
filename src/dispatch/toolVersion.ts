/**
 * Tool-version gap (bw-jhhv.4): how far `origin/main` has moved past the commit `npm run promote`
 * last installed (`~/.beadweaver/tool.json`, `scripts/promote/lib.js`'s `writeToolJson`), and how
 * much of that gap touches `kit/` or `pack/` -- the paths that change guardrails or the Gas City
 * pack (docs/decisions.md#tool-and-workpiece). Plain git/fs reads, independent of the bead store;
 * no `vscode` import.
 */

import * as fs from 'fs';
import * as path from 'path';
import { gitText } from '../backend/gitAsync';
import { beadweaverHome } from '../settings/projectSettings';
import { resolveMainRefAsync } from './mainBranch';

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
  /** Of `aheadCount`, how many touch `src/dispatch/` or `src/extension.ts` -- the dispatcher itself (bw-yxvt). */
  dispatchCount?: number;
  /** Subjects of those dispatch-touching commits (newest first), for naming beads. */
  subjects?: string[];
  /** `origin/main`'s sha when read: identifies the gap, so an escalation fires once per distinct gap. */
  head?: string;
}

const DISPATCH_PATHS = ['src/dispatch/', 'src/extension.ts'];
const BEAD_ID = /\bbw-[a-km-z]{4}(?:\.\d+)*\b/g;

/** An escalation to show the human: dispatcher fixes sit unpromoted. */
export interface ToolGapEscalation {
  message: string;
  action: 'Promote';
}

/** The escalation for a gap whose commits touch the dispatcher, or undefined (no gap, or docs/other only). */
export function toolGapEscalation(gap: ToolVersionGap | undefined): ToolGapEscalation | undefined {
  const n = gap?.dispatchCount ?? 0;
  if (!gap || n <= 0) {
    return undefined;
  }
  const ids = [...new Set((gap.subjects ?? []).flatMap((s) => s.match(BEAD_ID) ?? []))].slice(0, 3);
  const named = ids.length > 0 ? ` (${ids.join(', ')})` : '';
  return {
    message: `Beadweaver: the installed tool is missing ${n} dispatcher commit${n === 1 ? '' : 's'} on main${named}. Beads can stall on fixes the user has not promoted.`,
    action: 'Promote',
  };
}

/**
 * Yields an escalation once per distinct gap (same head and count => silent). `enabled` is false in a development or test
 * build (bw-cajp): its code is the checkout's own, not the installed tool the gap is about, so the warning is not for it
 * (a film's or a test's window read the machine's real tool.json and refused to record on it).
 */
export class ToolGapNotifier {
  private last: string | undefined;
  constructor(private readonly enabled: boolean = true) {}
  next(gap: ToolVersionGap | undefined): ToolGapEscalation | undefined {
    const e = toolGapEscalation(gap);
    if (!this.enabled || !e || !gap) {
      return undefined;
    }
    const key = `${gap.head ?? ''}:${gap.dispatchCount}`;
    if (key === this.last) {
      return undefined;
    }
    this.last = key;
    return e;
  }
}

/** Runs `git <args>` in a repo and resolves its trimmed output; the seam a test replaces with a slow fake. */
export type GitText = (repoRoot: string, args: string[]) => Promise<string>;

/** `tool.json`'s recorded `commit` and `version`, or undefined: the file is missing/unreadable, or has
 * no `commit` string -- the tool was never promoted. `version` is undefined on a tool.json written
 * before bw-tmhq stamped one. */
function installedTool(home: string): { commit: string; version?: string; sourceRepo?: string } | undefined {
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
    const sourceRepo = (raw as Record<string, unknown>).sourceRepo;
    return {
      commit,
      version: typeof version === 'string' && version !== '' ? version : undefined,
      sourceRepo: typeof sourceRepo === 'string' && sourceRepo !== '' ? sourceRepo : undefined,
    };
  } catch {
    return undefined;
  }
}

/**
 * The gap between `home`'s installed commit and `origin/main` of the Beadweaver source checkout that
 * `npm run promote` installed from (`tool.json`'s `sourceRepo`, bw-ywkp) -- never the workspace the window
 * has open, whose history does not contain the commit. Undefined, with no git command run, when the tool was
 * never promoted, `tool.json` records no checkout (written before bw-ywkp) or the recorded folder is gone;
 * also undefined when a `git` call fails (no `origin/main`) -- never throws, so a bad read never takes the
 * status bar down.
 */
export async function readToolVersionGap(home: string = beadweaverHome(), run: GitText = gitText, mainRef: (repo: string) => Promise<string> = resolveMainRefAsync): Promise<ToolVersionGap | undefined> {
  const tool = installedTool(home);
  if (!tool?.sourceRepo || !fs.existsSync(tool.sourceRepo)) {
    return undefined;
  }
  const repoRoot = tool.sourceRepo;
  try {
    const originMain = `origin/${await mainRef(repoRoot)}`; // the repo's own main branch (bw-ktag)
    const range = `${tool.commit}..${originMain}`;
    const git = (args: string[]): Promise<string> => run(repoRoot, args);
    // Five git calls, side by side: the poll waits on the slowest, never on the sum, and the host thread on none (bw-qmry).
    const [ahead, guardrail, dispatch, log, head] = await Promise.all([
      git(['rev-list', '--count', range]),
      git(['rev-list', '--count', range, '--', 'kit/', 'pack/']),
      git(['rev-list', '--count', range, '--', ...DISPATCH_PATHS]),
      git(['log', '--format=%s', range, '--', ...DISPATCH_PATHS]),
      git(['rev-parse', originMain]),
    ]);
    const aheadCount = parseInt(ahead, 10);
    const guardrailCount = parseInt(guardrail, 10);
    const dispatchCount = parseInt(dispatch, 10);
    const subjects = log.split('\n').filter(Boolean);
    return { commit: tool.commit, version: tool.version, aheadCount, guardrailCount, dispatchCount, subjects, head };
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
