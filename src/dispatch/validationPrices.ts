/**
 * `bw validate --list <bead>` (bw-tfwx.13, docs/design/validation-loop.md "Before asking: what each validation costs"): what
 * each validation an agent may ask for costs, so the agent can pick the cheapest one that addresses its risk instead of asking
 * for all of them. Three figures come from the run records Beadweaver already keeps (`runRecord.ts`): the typical duration, the
 * wait for a runner now, and how often the validation failed for changes to the same areas as the bead's. The list also shows
 * the optional runs the bead has left (`optionalRuns` of the merge gate's loop) and marks the validations the gate requires
 * anyway, which cost the agent nothing to skip.
 *
 * Pure ports in, text out, like `validateRequest.ts`; `gitPricePorts` is the real git side.
 */

import { execFile } from 'child_process';
import type { IssueBackend } from '../backend/types';
import { inArea } from '../gates/readPolicy';
import { eventsFromComments } from './events';
import { RunRecord, STALLED_RUN_MS } from './runRecord';
import { Validation, EVENT_MERGE_GATE } from './validations';

/** A rate from fewer results than this is noise: the list says "too few results" instead (bw-tfwx.13 AC3). */
export const MIN_RESULTS_FOR_RATE = 5;

/** How many of the latest recorded waits "the wait for a runner" is read from. */
const RECENT_WAITS = 5;

export interface PricePorts {
  /** The effective validations table. */
  table(): readonly Validation[];
  /** Every kept run record. */
  runs(worktree: string): Promise<RunRecord[]>;
  /** The files the bead's branch changes, committed or not. */
  beadFiles(worktree: string): Promise<string[]>;
  /** The files the code of `run` changed on its branch; empty when that cannot be told (the run is then not counted for any area). */
  runFiles(worktree: string, run: RunRecord): Promise<string[]>;
  /** The configured areas: name to path prefixes. */
  areas(): Record<string, string[]>;
  /** The merge gate's loop numbers. */
  loop(): { optionalRuns: number; runsAtOnce: number };
  now(): number;
}

export interface PriceDeps extends PricePorts {
  backend: Pick<IssueBackend, 'show' | 'comments'>;
}

export interface PriceRequest {
  beadId: string;
}

/** `45s`, `2m`, `1m 30s`, `1h 5m`. */
export function formatSpan(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) {
    return `${total}s`;
  }
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
  }
  return s === 0 ? `${m}m` : `${m}m ${s}s`;
}

function median(values: readonly number[]): number | undefined {
  if (values.length === 0) {
    return undefined;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** A conclusive result: a run that ended `passed` or `failed`. A stopped or still-running run is not one. */
const isResult = (r: RunRecord): boolean => (r.state === 'passed' || r.state === 'failed') && r.endedAt !== undefined;

const gateRequires = (v: Validation): boolean => v.trigger === 'event' && v.on === EVENT_MERGE_GATE;

function waitFor(runs: readonly RunRecord[], runsAtOnce: number, now: number): string {
  const live = runs.filter((r) => r.state === 'running' && now - Date.parse(r.startedAt) < STALLED_RUN_MS).length;
  if (live < runsAtOnce) {
    return 'none';
  }
  const waits = runs
    .filter((r) => r.runnerWaitMs !== undefined)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .slice(-RECENT_WAITS)
    .map((r) => r.runnerWaitMs as number);
  const typical = median(waits);
  return typical === undefined ? 'runners busy, no wait recorded yet' : `about ${formatSpan(typical)} (runners busy)`;
}

export async function listPrices(req: PriceRequest, deps: PriceDeps): Promise<string> {
  const issue = await deps.backend.show(req.beadId);
  const worktree = issue.metadata?.git_worktree_path;
  if (typeof worktree !== 'string' || worktree.trim() === '') {
    throw new Error(`${req.beadId} records no git_worktree_path, so there is no code to price validations against`);
  }
  const table = deps.table();
  const shown = table.filter((v) => v.agentMayRequest === true || gateRequires(v));
  const required = new Set(table.filter(gateRequires).map((v) => v.name));
  const areas = deps.areas();
  const beadFiles = await deps.beadFiles(worktree);
  const beadAreas = Object.keys(areas).filter((name) => beadFiles.some((f) => inArea(f, areas[name])));
  const now = deps.now();
  const loop = deps.loop();
  const runs = await deps.runs(worktree);

  // Optional runs spent: the real runs an agent asked for here (not answered from a kept result, not refused) of a validation the gate does not require anyway.
  const spent = eventsFromComments(await deps.backend.comments(req.beadId)).filter(
    (e) => e.kind === 'validation' && e.edge === 'result' && (e.state === 'passed' || e.state === 'failed' || e.state === 'stopped') && e.reused !== true && !required.has(e.validation),
  ).length;

  const wait = waitFor(runs, loop.runsAtOnce, now);
  const rows: Array<{ name: string; cells: string[] }> = [];
  for (const v of shown) {
    const mine = runs.filter((r) => r.validation === v.name && isResult(r));
    const typical = median(mine.map((r) => Date.parse(r.endedAt as string) - Date.parse(r.startedAt)));
    // Same areas: when the bead is in none (or none are configured) every result of the validation is comparable.
    const comparable: RunRecord[] = [];
    for (const r of mine) {
      if (beadAreas.length === 0) {
        comparable.push(r);
        continue;
      }
      const files = await deps.runFiles(worktree, r).catch(() => [] as string[]);
      if (beadAreas.some((a) => files.some((f) => inArea(f, areas[a])))) {
        comparable.push(r);
      }
    }
    const scope = beadAreas.length === 0 ? 'any change' : `changes to ${beadAreas.join(', ')}`;
    const failed = comparable.filter((r) => r.state === 'failed').length;
    const rate =
      comparable.length < MIN_RESULTS_FOR_RATE
        ? `too few results (${comparable.length} of ${MIN_RESULTS_FOR_RATE} needed)`
        : `failed ${failed} of ${comparable.length} (${Math.round((failed / comparable.length) * 100)}%) for ${scope}`;
    rows.push({
      name: v.name,
      cells: [typical === undefined ? 'no runs recorded' : `typically ${formatSpan(typical)}`, `wait: ${wait}`, rate, ...(required.has(v.name) ? ['the gate requires it anyway'] : [])],
    });
  }

  const left = Math.max(0, loop.optionalRuns - spent);
  const width = Math.max(0, ...rows.map((r) => r.name.length));
  const lines = [
    `validations an agent may ask for on ${req.beadId} (areas: ${beadAreas.length === 0 ? 'none matched' : beadAreas.join(', ')})`,
    `optional runs left: ${left} of ${loop.optionalRuns}`,
    ...(rows.length === 0 ? ['no validation is offered to agents'] : rows.map((r) => `${r.name.padEnd(width)}  ${r.cells.join('  |  ')}`)),
  ];
  return `${lines.join('\n')}\n`;
}

function gitText(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', [...args], { cwd, windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => (err ? reject(new Error(`git ${args.join(' ')}: ${stderr || err.message}`)) : resolve(stdout)));
  });
}

/**
 * The real ports for what git and the run records know: `runsDir` is `<git-common-dir>/beadweaver/runs`; a run's files are
 * those its tip changed against `mainRef` (the merge base), the same `main...tip` diff the decision page uses.
 */
export function gitPricePorts(
  mainRef: (worktree: string) => string,
  listRuns: (dir: string) => Promise<RunRecord[]>,
  rest: Pick<PricePorts, 'table' | 'areas' | 'loop' | 'now'>,
): Pick<PricePorts, 'runs' | 'beadFiles' | 'runFiles'> & Pick<PricePorts, 'table' | 'areas' | 'loop' | 'now'> {
  const diff = async (worktree: string, tip: string): Promise<string[]> =>
    (await gitText(worktree, ['diff', '--name-only', '--no-renames', '-z', `${mainRef(worktree)}...${tip}`])).split('\0').filter(Boolean);
  return {
    ...rest,
    async runs(worktree) {
      const common = (await gitText(worktree, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
      return listRuns(`${common}/beadweaver/runs`);
    },
    async beadFiles(worktree) {
      const committed = await diff(worktree, 'HEAD');
      const dirty = (await gitText(worktree, ['status', '--porcelain', '-z'])).split('\0').filter(Boolean).map((l) => l.slice(3));
      return [...new Set([...committed, ...dirty])];
    },
    async runFiles(worktree, run) {
      return run.head || run.commit ? diff(worktree, (run.head ?? run.commit) as string) : [];
    },
  };
}
