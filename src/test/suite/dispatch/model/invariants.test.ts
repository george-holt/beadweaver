import * as assert from 'assert';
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
  DispatchPrefs,
  DispatchSnapshot,
  DispatchState,
  LABEL_HOLD_MAYOR,
  META_GC_ROUTED_TO,
  META_GC_WORK_OUTCOME,
  deriveDispatch,
  sessionPresenceOf,
  STATES,
} from '../../../../dispatch/model/dispatch';
import { RunawayAlert } from '../../../../dispatch/stall';
import { bead, blocks, NOW } from './fixture';

/**
 * Exhaustive cross-field invariants for deriveDispatch (bw-yyqq). Line and branch coverage cannot see two derived
 * fields of one item contradicting each other (bw-hgxk: endedNoHandoff set while sessionPresenceOf still said
 * `live`); what was missing was a combination of inputs. The inputs that drive those fields are a small finite space,
 * so this enumerates all of it: every bead shape below (one per way a bead reaches a `DispatchState`, Lite and Gas
 * City, each with and without `merged_unverified`) under every combination of live x stalled x runaway x reconcile
 * offer x runner offline. A bead's state is derived from its labels and liveness, not an input, so the shapes are
 * the state axis; `every DispatchState is reached` below checks they cover it.
 */

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 4, gateLabels: ['needs-design'], staleAfterDays: 5 };
const SLING = '2026-10-09T00:00:00Z/r1';
const dispatched = { [META_DISPATCH_SESSION]: 'd-1', [META_SLING]: SLING };
const city = (meta: Record<string, unknown> = {}) => ({ [META_DISPATCH_BACKEND]: 'gasCity', ...meta });

/** One way a bead reaches a state; `over` is applied on top of the fixture's open, well-formed task. */
const SHAPES: Record<string, Partial<Issue>> = {
  running: { status: 'in_progress', labels: [LABEL_RUNNING], metadata: dispatched },
  // Inside the start grace (bw-aakp): in-session even with no live session, the bw-hgxk case when also stalled.
  starting: { status: 'in_progress', labels: [LABEL_RUNNING], metadata: { ...dispatched, [META_DISPATCH_STARTED_AT]: new Date(NOW - 1000).toISOString() } },
  'waiting-question': { status: 'in_progress', labels: [LABEL_WAITING], metadata: { ...dispatched, [META_WAITING_REASON]: 'question' } },
  'waiting-checks-failed': { status: 'in_progress', labels: [LABEL_WAITING], metadata: { ...dispatched, [META_WAITING_REASON]: 'checks-failed' } },
  'waiting-blocked': { status: 'in_progress', labels: [LABEL_WAITING], metadata: { ...dispatched, [META_WAITING_REASON]: 'blocked' } },
  'legacy-needs-input': { status: 'in_progress', labels: [LEGACY_LABEL_NEEDS_INPUT], metadata: dispatched },
  'legacy-failed': { status: 'in_progress', labels: [LEGACY_LABEL_FAILED], metadata: dispatched },
  'needs-merge': { status: 'in_progress', labels: [LABEL_NEEDS_MERGE], metadata: dispatched },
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

interface Combo {
  live: boolean;
  stalled: boolean;
  runaway: boolean;
  reconcile: boolean;
  offline: boolean;
}

interface Row {
  combo: Combo;
  shape: string;
  mergedUnverified: boolean;
  item: DispatchItem;
}

const RUNAWAY: RunawayAlert = { kind: 'no-commit', minutes: 90, limitMinutes: 60 };
const MU_SUFFIX = '-mu';

function issuesOf(): Issue[] {
  return Object.entries(SHAPES).flatMap(([shape, over]) => [
    bead(`bw-${shape}`, over),
    bead(`bw-${shape}${MU_SUFFIX}`, { ...over, metadata: { ...over.metadata, [META_MERGED_UNVERIFIED]: 'abc1234' } }),
  ]);
}

function combos(): Combo[] {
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
function snapshotOf(issues: Issue[], c: Combo): DispatchSnapshot {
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

const label = (r: Row): string =>
  `${r.shape}${r.mergedUnverified ? '+merged-unverified' : ''} (${r.item.state}) ${Object.entries(r.combo)
    .filter(([, on]) => on)
    .map(([k]) => k)
    .join('+') || 'no flags'}`;

const presence = (i: DispatchItem) => sessionPresenceOf(i);

suite('deriveDispatch cross-field invariants, every input combination (bw-yyqq)', () => {
  const issues = issuesOf();
  const started = performance.now();
  const rows: Row[] = combos().flatMap((combo) =>
    deriveDispatch(snapshotOf(issues, combo), PREFS).items.map((item) => {
      const mergedUnverified = item.id.endsWith(MU_SUFFIX);
      const shape = item.id.slice('bw-'.length, mergedUnverified ? -MU_SUFFIX.length : undefined);
      return { combo, shape, mergedUnverified, item };
    }),
  );
  const deriveMs = performance.now() - started;

  /** Every row breaking `holds`, by label: a failure names each combination at once, not just the first. */
  const violations = (holds: (r: Row) => boolean): string[] => rows.filter((r) => !holds(r)).map(label);

  test('the enumeration covers every shape under all 32 combinations, and every DispatchState is reached', () => {
    assert.strictEqual(rows.length, Object.keys(SHAPES).length * 2 * 32);
    const reached = new Set(rows.map((r) => r.item.state));
    assert.deepStrictEqual(STATES.filter((s) => !reached.has(s)), []);
  });

  test('the whole enumeration derives in well under a second, so it runs on every npm test', () => {
    assert.ok(deriveMs < 1000, `${Math.round(deriveMs)} ms`);
  });

  // dispatch.ts:366-368 (sessionPresenceOf): a dead bead the reconciler offers -- including a stalled in-session one,
  // bw-zsxw -- "is a definite 'ended' (bw-hgxk)". endedNoHandoff is exactly that offer (dispatch.ts:748-754).
  test('endedNoHandoff implies session presence is not live', () => {
    assert.deepStrictEqual(violations((r) => !r.item.endedNoHandoff || presence(r.item) !== 'live'), []);
  });

  // dispatch.ts:748-754: offered only for session-lost or retrying with no live session, or in-session and stalled
  // with no live session -- and only when the reconciler actually offers it (dispatch.ts:127-131).
  test('endedNoHandoff only on session-lost, retrying or stalled in-session, with no live session and a reconcile offer', () => {
    assert.deepStrictEqual(
      violations(
        (r) =>
          !r.item.endedNoHandoff ||
          ((r.item.state === 'session-lost' || r.item.state === 'retrying' || (r.item.state === 'in-session' && r.item.stalled)) && !r.combo.live && r.combo.reconcile),
      ),
      [],
    );
  });

  // dispatch.ts:364-368 and :377-380: in-session, retrying and yours are the states whose presence reads liveness, so
  // there a live session is never `ended`.
  test('a live session is never presence ended in the states whose presence reads liveness', () => {
    const readsLiveness: ReadonlySet<DispatchState> = new Set(['in-session', 'retrying', 'yours']);
    assert.deepStrictEqual(violations((r) => !r.combo.live || !readsLiveness.has(r.item.state) || presence(r.item) !== 'ended'), []);
  });

  // The description's candidate "a bead in liveSessions is never presence 'ended'" is FALSE: sessionPresenceOf
  // (dispatch.ts:369-376) derives presence from the work phase, while since bw-eptd.2 a session stays alive after its
  // handoff (dispatch.ts:217-218). Recorded, not asserted, by the human's decision: the design question is bw-djvs.
  // This pins exactly where it is false today, so bw-djvs's change (or any other) shows up here.
  test('known false (bw-djvs): a live session reads ended exactly in the post-handoff and waiting-on-you states', () => {
    const endedWhileLive = new Set(rows.filter((r) => r.combo.live && presence(r.item) === 'ended').map((r) => r.item.state));
    assert.deepStrictEqual([...endedWhileLive].sort(), ['awaiting-merge', 'failed', 'needs-input', 'verifying']);
  });

  // dispatch.ts:798-801: stalled is "In session, per the StallMonitor"; runaway is "In session with a runaway alert".
  test('stalled and runaway are only ever set on an in-session bead', () => {
    assert.deepStrictEqual(violations((r) => (!r.item.stalled && r.item.runaway === undefined) || r.item.state === 'in-session'), []);
  });

  // dispatch.ts:354-356: session presence "never changes under an override -- a merged-unverified bead's session is
  // exactly as live or ended as its base state already says".
  test('session presence is unchanged by a merged-unverified override', () => {
    const plain = new Map(rows.filter((r) => !r.mergedUnverified).map((r) => [`${r.shape} ${JSON.stringify(r.combo)}`, r.item]));
    assert.deepStrictEqual(
      violations((r) => !r.mergedUnverified || presence(r.item) === presence(plain.get(`${r.shape} ${JSON.stringify(r.combo)}`)!)),
      [],
    );
    assert.ok(rows.some((r) => r.item.mergedUnverified), 'the merged-unverified variant does set the override somewhere');
  });

  // dispatch.ts:352-354: `unknown` is "the backend can't be observed at all, runner-offline"; dispatch.ts:137-141:
  // only a non-lite backend is ever unreachable, "lite ... runs natively, with no daemon to lose".
  test('presence is unknown exactly when the state is runner-offline, which only a Gas City bead with its backend unreachable reaches', () => {
    assert.deepStrictEqual(violations((r) => (presence(r.item) === 'unknown') === (r.item.state === 'runner-offline')), []);
    assert.deepStrictEqual(violations((r) => r.item.state !== 'runner-offline' || (r.shape.startsWith('city-') && r.combo.offline)), []);
  });

  // attentionGroupOf (dispatch.ts): ended-no-handoff moves into Needs you; since bw-hbeg a stalled in-session bead with a
  // live session does not -- a stall is a heuristic -- so it keeps its base in-session glance / system.
  test('ended-no-handoff is always act / you; a live, stalled in-session bead not over spend is glance / system', () => {
    assert.deepStrictEqual(violations((r) => !r.item.endedNoHandoff || (r.item.attention === 'act' && r.item.group === 'you')), []);
    assert.deepStrictEqual(
      violations(
        (r) =>
          !(r.item.state === 'in-session' && r.item.stalled && !r.item.endedNoHandoff && r.item.runaway?.kind !== 'over-spend' && !r.item.mergedUnverified) ||
          (r.item.attention === 'glance' && r.item.group === 'system'),
      ),
      [],
    );
  });

  // dispatch.ts:701, :709, :729: working "Only ever true for in-session or retrying"; sessionWaiting and terminal
  // "Only ever true for in-session".
  test('working, sessionWaiting and terminal are only set where their docs say', () => {
    assert.deepStrictEqual(violations((r) => !r.item.working || r.item.state === 'in-session' || r.item.state === 'retrying'), []);
    assert.deepStrictEqual(violations((r) => !r.item.sessionWaiting || r.item.state === 'in-session'), []);
    assert.deepStrictEqual(violations((r) => !r.item.terminal || r.item.state === 'in-session'), []);
  });

  // dispatch.ts:778-797: manualClaim is yours-only; sessionDead "Always false outside manualClaim"; neverClaimed
  // "Always false outside sessionDead".
  test('neverClaimed implies sessionDead implies manualClaim implies yours', () => {
    assert.deepStrictEqual(violations((r) => !r.item.manualClaim || r.item.state === 'yours'), []);
    assert.deepStrictEqual(violations((r) => !r.item.sessionDead || r.item.manualClaim), []);
    assert.deepStrictEqual(violations((r) => !r.item.neverClaimed || r.item.sessionDead), []);
  });
});
