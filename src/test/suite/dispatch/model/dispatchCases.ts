import { Issue } from '../../../../backend/types';
import { META_DISPATCH_BACKEND } from '../../../../backend/backendSelection';
import {
  LABEL_CLEANUP_PENDING,
  LABEL_MERGING,
  LABEL_NEEDS_MERGE,
  LABEL_PARKED,
  LABEL_PR_OPEN,
  LABEL_QUEUED,
  LABEL_RETRYING,
  LABEL_REVIEW,
  LABEL_RUNNING,
  LABEL_VERIFYING,
  LABEL_WAITING,
  LEGACY_LABEL_FAILED,
  LEGACY_LABEL_HUMAN,
  LEGACY_LABEL_NEEDS_INPUT,
  LEGACY_LABEL_SUBMITTED,
  META_DISPATCH_SESSION,
  META_DISPATCH_STARTED_AT,
  META_MERGED_UNVERIFIED,
  META_SESSION_ID,
  META_SLING,
  META_WAITING_REASON,
} from '../../../../dispatch/conventions';
import {
  DispatchItem,
  DispatchModel,
  DispatchPrefs,
  DispatchSnapshot,
  LABEL_HOLD_MAYOR,
  META_GC_ROUTED_TO,
  META_GC_WORK_OUTCOME,
  deriveDispatch,
} from '../../../../dispatch/model/dispatch';
import { RunawayAlert } from '../../../../dispatch/stall';
import { bead, blocks, NOW } from './fixture';

/**
 * The generated dispatch items shared by the invariant suites (bw-yyqq's deriveDispatch cross-field invariants, moved
 * here unchanged by bw-jztx.8 so the view-model invariants can run over the same 1,984 items). Every bead shape below
 * (one per way a bead reaches a `DispatchState`, Lite and Gas City, each with and without `merged_unverified`) under
 * every combination of live x stalled x runaway x reconcile offer x runner offline. A bead's state is derived from its
 * labels and liveness, not an input, so the shapes are the state axis.
 */

export const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 4, gateLabels: ['needs-design'], staleAfterDays: 5 };
const SLING = '2026-10-09T00:00:00Z/r1';
const dispatched = { [META_DISPATCH_SESSION]: 'd-1', [META_SLING]: SLING };
const city = (meta: Record<string, unknown> = {}) => ({ [META_DISPATCH_BACKEND]: 'gasCity', ...meta });

/** One way a bead reaches a state; `over` is applied on top of the fixture's open, well-formed task. */
export const SHAPES: Record<string, Partial<Issue>> = {
  running: { status: 'in_progress', labels: [LABEL_RUNNING], metadata: dispatched },
  // Inside the start grace (bw-aakp): in-session even with no live session, the bw-hgxk case when also stalled.
  starting: { status: 'in_progress', labels: [LABEL_RUNNING], metadata: { ...dispatched, [META_DISPATCH_STARTED_AT]: new Date(NOW - 1000).toISOString() } },
  'waiting-question': { status: 'in_progress', labels: [LABEL_WAITING], metadata: { ...dispatched, [META_WAITING_REASON]: 'question' } },
  'waiting-checks-failed': { status: 'in_progress', labels: [LABEL_WAITING], metadata: { ...dispatched, [META_WAITING_REASON]: 'checks-failed' } },
  'waiting-blocked': { status: 'in_progress', labels: [LABEL_WAITING], metadata: { ...dispatched, [META_WAITING_REASON]: 'blocked' } },
  'legacy-needs-input': { status: 'in_progress', labels: [LEGACY_LABEL_NEEDS_INPUT], metadata: dispatched },
  'legacy-failed': { status: 'in_progress', labels: [LEGACY_LABEL_FAILED], metadata: dispatched },
  'needs-merge': { status: 'in_progress', labels: [LABEL_NEEDS_MERGE], metadata: dispatched },
  review: { status: 'in_progress', labels: [LABEL_REVIEW], metadata: dispatched },
  verifying: { status: 'in_progress', labels: [LABEL_VERIFYING], metadata: dispatched },
  'legacy-submitted': { status: 'in_progress', labels: [LEGACY_LABEL_SUBMITTED], metadata: dispatched },
  queued: { labels: [LABEL_QUEUED], metadata: { [META_SLING]: SLING } },
  retrying: { status: 'in_progress', labels: [LABEL_RETRYING], metadata: dispatched },
  merging: { status: 'in_progress', labels: [LABEL_MERGING], metadata: dispatched },
  parked: { status: 'in_progress', labels: [LABEL_PARKED], metadata: dispatched },
  'pr-open': { status: 'in_progress', labels: [LABEL_PR_OPEN], metadata: dispatched },
  'taken-over': { status: 'in_progress', labels: [LEGACY_LABEL_HUMAN], metadata: dispatched },
  'manual-claim': { status: 'in_progress', labels: [LEGACY_LABEL_HUMAN], metadata: { [META_SESSION_ID]: 'c-1' } },
  'manual-never-claimed': { status: 'in_progress', labels: [LEGACY_LABEL_HUMAN] },
  outside: { status: 'in_progress' },
  'cleanup-pending': { status: 'closed', labels: [LABEL_CLEANUP_PENDING], metadata: dispatched },
  deferred: { status: 'deferred' },
  waiting: { dependencies: blocks('bw-ready') },
  'gated-label': { labels: ['needs-design'] },
  'gated-criteria': { acceptanceCriteria: '' },
  ready: {},
  'city-routed': { status: 'in_progress', metadata: city({ [META_GC_ROUTED_TO]: 'agent-1' }) },
  'city-queued': { metadata: city({ [META_GC_ROUTED_TO]: 'agent-1' }) },
  'city-hold': { status: 'in_progress', labels: [LABEL_HOLD_MAYOR], metadata: city() },
  'city-shipped': { status: 'in_progress', metadata: city({ [META_GC_WORK_OUTCOME]: 'shipped' }) },
  'city-blocked': { status: 'in_progress', metadata: city({ [META_GC_WORK_OUTCOME]: 'blocked' }) },
  'city-outside': { status: 'in_progress', metadata: city() },
};

export interface Combo {
  live: boolean;
  stalled: boolean;
  runaway: boolean;
  reconcile: boolean;
  offline: boolean;
}

export interface Row {
  combo: Combo;
  shape: string;
  mergedUnverified: boolean;
  item: DispatchItem;
}

/** One derived model per input combination: the view-model invariants read the whole model, not one item. */
export interface Run {
  combo: Combo;
  model: DispatchModel;
}

export const RUNAWAY: RunawayAlert = { kind: 'no-commit', minutes: 90, limitMinutes: 60 };
export const MU_SUFFIX = '-mu';

export function issuesOf(): Issue[] {
  return Object.entries(SHAPES).flatMap(([shape, over]) => [
    bead(`bw-${shape}`, over),
    bead(`bw-${shape}${MU_SUFFIX}`, { ...over, metadata: { ...over.metadata, [META_MERGED_UNVERIFIED]: 'abc1234' } }),
  ]);
}

export function combos(): Combo[] {
  const out: Combo[] = [];
  for (const live of [false, true]) {
    for (const stalled of [false, true]) {
      for (const runaway of [false, true]) {
        for (const reconcile of [false, true]) {
          for (const offline of [false, true]) {
            out.push({ live, stalled, runaway, reconcile, offline });
          }
        }
      }
    }
  }
  return out;
}

/** Each flag applies to every bead in the snapshot; a live bead's session is also busy, waiting and has a terminal, so the fields gated on those are exercised too. */
export function snapshotOf(issues: Issue[], c: Combo): DispatchSnapshot {
  const ids = new Set(issues.map((i) => i.id));
  const none = new Set<string>();
  const live = c.live ? ids : none;
  return {
    issues,
    liveSessions: live,
    workingSessions: live,
    waitingSessions: live,
    terminalSessions: live,
    stalledIds: c.stalled ? ids : none,
    runaway: new Map(c.runaway ? [...ids].map((id) => [id, RUNAWAY]) : []),
    reconcileOffers: c.reconcile ? ids : none,
    unreachableBackends: new Set(c.offline ? ['gasCity' as const] : []),
    now: NOW,
  };
}

export const label = (r: Row): string =>
  `${r.shape}${r.mergedUnverified ? '+merged-unverified' : ''} (${r.item.state}) ${Object.entries(r.combo)
    .filter(([, on]) => on)
    .map(([k]) => k)
    .join('+') || 'no flags'}`;

/** Derive every combination once: the runs (one model each), the flat item rows, and how long deriving took. */
export function enumerate(): { runs: Run[]; rows: Row[]; deriveMs: number } {
  const issues = issuesOf();
  const started = performance.now();
  const runs = combos().map((combo): Run => ({ combo, model: deriveDispatch(snapshotOf(issues, combo), PREFS) }));
  const rows = runs.flatMap(({ combo, model }) =>
    model.items.map((item): Row => {
      const mergedUnverified = item.id.endsWith(MU_SUFFIX);
      const shape = item.id.slice('bw-'.length, mergedUnverified ? -MU_SUFFIX.length : undefined);
      return { combo, shape, mergedUnverified, item };
    }),
  );
  return { runs, rows, deriveMs: performance.now() - started };
}
