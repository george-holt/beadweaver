/**
 * The Background runs pane's model (bw-caxn): every test-slot run that is not a session's own -- shadow and post-merge
 * validations, the merge queue's rerun, verify, and the interval / cron / condition / manual validations -- as rows:
 * what kind, its bead, its tier or command, how long, what it waits behind when queued, and for a finished one its
 * result. A finished red run names each failing test as `already-red` (an open red-main bead names it, or the previous
 * run of that tier failed it too) or `new` (new with this bead); only a `new` failure raises a notification.
 * Pure, no `vscode` import, so it is unit-tested without a host.
 */

import type { FinishedRun, SlotEntry } from '../dispatch/backgroundRuns';
import { SlotGroup, SlotPriority, testSlotWaitView } from './testSlotWaitView';

/** The class group a run waits in; mirrors scripts/test-slot.js `classGroup` (an unknown class is a session's). */
function classGroup(cls: string): SlotGroup {
  if (cls === 'queue' || cls === 'baseline') return 'merging';
  if (cls === 'shadow' || cls === 'interval' || cls === 'pass') return 'background';
  return 'sessions';
}

/** How long a finished run stays listed (settled at planning time, bw-caxn): six hours, newest first. */
export const FINISHED_RETENTION_MS = 6 * 60 * 60_000;

export type { FinishedRun, SlotEntry };

export type FailureStatus = 'already-red' | 'new';
export interface ClassifiedFailure {
  test: string;
  status: FailureStatus;
}

export type RunRowState = 'running' | 'waiting' | 'passed' | 'failed';

export interface RunRow {
  id: string;
  state: RunRowState;
  kind: string;
  bead?: string;
  /** The tier, else the command. */
  what: string;
  /** Epoch ms the run started or began waiting (finished: when it ended). */
  at: number;
  /** Running or waiting: how long so far. */
  elapsedMs?: number;
  /** Finished: how long it ran. */
  durationMs?: number;
  /** Waiting: what it waits behind, and the rule that orders the queue. */
  waitingOn?: string;
  /** Finished red: each failing test and whether it was already red. */
  failures?: ClassifiedFailure[];
}

export interface BackgroundRunsInput {
  now: number;
  slots: readonly SlotEntry[];
  finished: readonly FinishedRun[];
  /** Test titles named by an open red-main bead's `red_main_test`. */
  redMainTests: ReadonlySet<string>;
  priority: SlotPriority;
}

const KINDS: Record<string, string> = {
  shadow: 'Shadow run',
  'post-merge': 'Post-merge validation',
  queue: 'Merge rerun',
  baseline: 'Main baseline',
  verify: 'Verify',
  interval: 'Interval check',
  cooldown: 'Interval check',
  cron: 'Cron validation',
  condition: 'Condition validation',
  manual: 'Manual validation',
  pass: 'Full pass', // bw-hmmn: listed, and waits as a background run
  session: 'Session run',
};

export const kindLabel = (cls: string): string => KINDS[cls] ?? cls;

/**
 * bw-qhkb.1: the name a run shows: one of three categories, with a subdivision for integration.
 * The run log's tier ids are historical (`script` is the tooling tests that start processes, `integration` the
 * git/bd tests, `unit` also the extension-host half until bw-qhkb.2, told apart by its command), so old lines
 * read under the new names without being rewritten. An unknown tier or a bare command is shown as it is.
 */
export function tierLabel(tier: string | undefined, command?: string): string {
  switch (tier) {
    case 'unit': return /test:integration-host|--tier=unit/.test(command ?? '') ? 'integration (host)' : 'unit';
    case 'integration-host': case 'host': return 'integration (host)';
    case 'integration': case 'integration-git-bd': return 'integration (git-bd)';
    case 'script': case 'integration-tooling': return 'integration (tooling)';
    case 'kit': case 'integration-kit': return 'integration (kit)';
    case 'e2e': case 'clean-install': return 'e2e';
    default: return tier || command || '';
  }
}

/** A session's own run belongs to the session, not the background pane. */
const isBackground = (cls: string): boolean => cls !== 'session' && KINDS[cls] !== undefined;

const describe = (cls: string, beads: readonly string[]): string => `${kindLabel(cls)}${beads.length > 0 ? ` for ${beads.join(', ')}` : ''}`;

/** The failing tests of `run`, each marked already red (named by an open red-main bead, or failing in `previous`) or new. */
export function classifyFailures(run: FinishedRun, previous: FinishedRun | undefined, redMainTests: ReadonlySet<string>): ClassifiedFailure[] {
  const before = new Set(previous?.failingTests ?? []);
  return run.failingTests.map((test) => ({ test, status: redMainTests.has(test) || before.has(test) ? 'already-red' : 'new' }));
}

export function backgroundRunRows(input: BackgroundRunsInput): RunRow[] {
  const holders = input.slots.filter((s) => s.state === 'running');
  const live: RunRow[] = input.slots
    .filter((s) => isBackground(s.class))
    .map((s): RunRow => {
      const row: RunRow = {
        id: `slot:${s.token}`,
        state: s.state,
        kind: kindLabel(s.class),
        ...(s.beads[0] !== undefined ? { bead: s.beads[0] } : {}),
        what: tierLabel(s.tier, s.command),
        at: s.at,
        elapsedMs: Math.max(0, input.now - s.at),
      };
      if (s.state === 'waiting') {
        const behind = holders.map((h) => describe(h.class, h.beads));
        row.waitingOn = `${behind.length > 0 ? `behind ${behind.join(', ')}; ` : ''}${testSlotWaitView({ group: classGroup(s.class), priority: input.priority, since: s.at })}`;
      }
      return row;
    })
    .sort((a, b) => (a.state === b.state ? a.at - b.at : a.state === 'running' ? -1 : 1));

  const tierHistory = [...input.finished].sort((a, b) => a.endedAt - b.endedAt);
  const done: RunRow[] = tierHistory
    .filter((r) => isBackground(r.source) && input.now - r.endedAt <= FINISHED_RETENTION_MS)
    .map((r): RunRow => {
      const previous = [...tierHistory].reverse().find((p) => p.tier === r.tier && p.endedAt < r.endedAt);
      return {
        id: `run:${r.id}`,
        state: r.failed > 0 ? 'failed' : 'passed',
        kind: kindLabel(r.source),
        ...(r.beads[0] !== undefined ? { bead: r.beads[0] } : {}),
        what: tierLabel(r.tier, r.command),
        at: r.endedAt,
        durationMs: r.durationMs,
        ...(r.failed > 0 ? { failures: classifyFailures(r, previous, input.redMainTests) } : {}),
      };
    })
    .reverse();

  return [...live, ...done];
}

/** The one notification a finished run raises: its bead and first new failing test; none when every failure was already red. */
export function notificationFor(row: RunRow): string | undefined {
  const fresh = (row.failures ?? []).filter((f) => f.status === 'new');
  if (row.state !== 'failed' || row.bead === undefined || fresh.length === 0) {
    return undefined;
  }
  const more = fresh.length > 1 ? ` (and ${fresh.length - 1} more)` : '';
  return `${row.kind} for ${row.bead} found a new failure: ${fresh[0].test}${more}`;
}

/** `45s`, `3m`, `1h 05m`: coarse on purpose, the pane is read at a glance. */
export function formatDuration(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/** The right-hand text of a row: what it runs and where it stands, e.g. `integration · running 3m`. */
export function rowDescription(row: RunRow): string {
  const state =
    row.state === 'running' ? `running ${formatDuration(row.elapsedMs ?? 0)}`
    : row.state === 'waiting' ? `waiting ${formatDuration(row.elapsedMs ?? 0)}`
    : `${row.state} in ${formatDuration(row.durationMs ?? 0)}`;
  return [row.what, state].filter((p) => p !== '').join(' · ');
}

/** The text of a failing test's child row. */
export function failureLabel(f: ClassifiedFailure): string {
  return `${f.test} — ${f.status === 'already-red' ? 'already red on main' : 'new with this bead'}`;
}

/** Raises each finished run's notification once. The first look only records what had already finished, so opening the window is silent. */
export class RunFailureNotifier {
  private seen: Set<string> | undefined;

  next(rows: readonly RunRow[]): string[] {
    const finished = rows.filter((r) => r.state === 'passed' || r.state === 'failed');
    if (!this.seen) {
      this.seen = new Set(finished.map((r) => r.id));
      return [];
    }
    const out: string[] = [];
    for (const r of finished) {
      if (this.seen.has(r.id)) {
        continue;
      }
      this.seen.add(r.id);
      const msg = notificationFor(r);
      if (msg) {
        out.push(msg);
      }
    }
    return out;
  }
}
