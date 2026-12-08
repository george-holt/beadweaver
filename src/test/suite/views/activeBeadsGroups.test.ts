import * as assert from 'assert';
import { activeBeadsGroupOf, ActiveBeadsGroupKey, deriveDispatch, DispatchPrefs, DispatchSnapshot } from '../../../dispatch/model/dispatch';
import { META_DISPATCH_BACKEND } from '../../../backend/backendSelection';
import { PendingAsk } from '../../../dispatch/permissionBroker';
import { reconcileBead } from '../../../dispatch/reconcile';
import { doneNode, queuedNode, workingNode } from '../../../views/dispatchTreeModel';
import { activeBeadsNeedsYouCount, activeBeadsNeedsYouRows } from '../../../views/needsYouModel';
import { bead, DAY, NOW } from '../dispatch/model/fixture';
import type { Issue } from '../../../backend/types';
import type { GuardFrictionAlert } from '../../../metrics/guardFriction';

// bw-hbeg AC2: every technical state lands in the group the bead's mapping gives it -- one test per row of the mapping,
// the four heuristics moved to Working and both cleanup-pending variants included.

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 9, gateLabels: ['needs-design'], staleAfterDays: 5 };
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();
const held = (id: string, label: string, over: Partial<Issue> = {}) => bead(id, { status: 'in_progress', labels: [label], ...over });
const sling = { dispatch_sling: `${minutesAgo(5)}/r1`, dispatch_session: 'd-1' };

const ISSUES: Issue[] = [
  // Working, unchanged
  held('bw-insession', 'dispatch-running'),
  held('bw-retrying', 'dispatch-retrying'),
  held('bw-verifying', 'dispatch-verifying'),
  held('bw-merging', 'dispatch-merging'),
  held('bw-queued', 'dispatch-queued', { metadata: { dispatch_sling: `${minutesAgo(5)}/r1` } }),
  held('bw-parked', 'dispatch-parked'),
  held('bw-yours', 'dispatch-human', { metadata: sling }),
  bead('bw-outside', { status: 'in_progress' }),
  // Working, moved from Waiting on you (heuristics)
  held('bw-stalled', 'dispatch-running'),
  held('bw-nocommit', 'dispatch-running'),
  held('bw-queuestale', 'dispatch-queued', { metadata: { dispatch_sling: `${minutesAgo(600)}/r1` } }),
  held('bw-stale', 'dispatch-human', { updatedAt: new Date(NOW - 10 * DAY).toISOString(), metadata: sling }),
  // Needs You
  held('bw-awaitmerge', 'dispatch-needs-merge'),
  held('bw-question', 'dispatch-waiting', { metadata: { waiting_reason: 'question' } }),
  held('bw-sesswait', 'dispatch-running'),
  held('bw-failed', 'dispatch-waiting', { metadata: { waiting_reason: 'checks-failed' } }),
  held('bw-blocked', 'dispatch-waiting', { metadata: { waiting_reason: 'blocked' } }),
  held('bw-overspend', 'dispatch-running'),
  held('bw-unverified', 'dispatch-human', { metadata: { ...sling, merged_unverified: 'abc' } }),
  held('bw-lost', 'dispatch-running'),
  held('bw-ended', 'dispatch-running'),
  held('bw-dead', 'dispatch-human'),
  bead('bw-offline', { status: 'in_progress', metadata: { [META_DISPATCH_BACKEND]: 'gasCity', 'gc.routed_to': 'agent-1' } }),
  bead('bw-gate', { labels: ['needs-design'] }),
  held('bw-conflict', 'dispatch-running', { labels: ['dispatch-running', 'dispatch-queued'] }),
  bead('bw-cleanstuck', { status: 'closed', labels: ['dispatch-cleanup-pending'], metadata: { merged_commit: 'abc' } }),
  bead('bw-cleannocommit', { status: 'closed', labels: ['dispatch-cleanup-pending'] }),
  // Done
  bead('bw-cleanretry', { status: 'closed', labels: ['dispatch-cleanup-pending'], metadata: { merged_commit: 'abc' } }),
];

const SNAPSHOT: DispatchSnapshot = {
  issues: ISSUES,
  liveSessions: new Set(['bw-insession', 'bw-retrying', 'bw-stalled', 'bw-nocommit', 'bw-sesswait', 'bw-overspend', 'bw-conflict']),
  now: NOW,
  stalledIds: new Set(['bw-stalled']),
  runaway: new Map([
    ['bw-nocommit', { kind: 'no-commit', minutes: 90, limitMinutes: 60 }],
    ['bw-overspend', { kind: 'over-spend', usd: 12, limitUsd: 10 }],
  ]),
  waitingSessions: new Set(['bw-sesswait']),
  reconcileOffers: new Set(['bw-ended', 'bw-cleanstuck', 'bw-cleannocommit']),
  unreachableBackends: new Set(['gasCity']),
};

const model = deriveDispatch(SNAPSHOT, PREFS);
const item = (id: string) => {
  const found = model.items.find((i) => i.id === id);
  assert.ok(found, `${id} is an item`);
  return found!;
};

// bw-hfze.8: Queued is its own group, and a gate label is Backlog (in no active view), not Needs You.
const MAPPING: [id: string, expectedState: string, group: ActiveBeadsGroupKey | 'backlog'][] = [
  ['bw-insession', 'in-session', 'working'],
  ['bw-retrying', 'retrying', 'working'],
  ['bw-verifying', 'verifying', 'working'],
  ['bw-merging', 'merging', 'working'],
  ['bw-queued', 'queued', 'queued'],
  ['bw-parked', 'parked', 'working'],
  ['bw-yours', 'yours', 'working'],
  ['bw-outside', 'outside', 'working'],
  ['bw-stalled', 'in-session + stalled', 'working'],
  ['bw-nocommit', 'in-session + no-commit', 'working'],
  ['bw-queuestale', 'queued + queue-stale', 'queued'],
  ['bw-stale', 'yours + stale', 'working'],
  ['bw-awaitmerge', 'awaiting-merge', 'needsYou'],
  ['bw-question', 'needs-input', 'needsYou'],
  ['bw-sesswait', 'in-session + session-waiting', 'needsYou'],
  ['bw-failed', 'failed', 'needsYou'],
  ['bw-blocked', 'failed + blocked', 'needsYou'],
  ['bw-overspend', 'in-session + over-spend', 'needsYou'],
  ['bw-unverified', 'merged-unverified', 'needsYou'],
  ['bw-lost', 'session-lost', 'needsYou'],
  ['bw-ended', 'ended-no-handoff', 'needsYou'],
  ['bw-dead', 'session-dead', 'needsYou'],
  ['bw-offline', 'runner-offline', 'needsYou'],
  ['bw-gate', 'gate-label', 'backlog'],
  ['bw-conflict', 'label-conflict', 'needsYou'],
  ['bw-cleanstuck', 'cleanup-pending, not retryable (offered)', 'needsYou'],
  ['bw-cleannocommit', 'cleanup-pending, no merged_commit', 'needsYou'],
  ['bw-cleanretry', 'cleanup-pending, retryable', 'done'],
];

suite('Active Beads groups: the technical-state mapping (bw-hbeg AC2)', () => {
  test('the fixture builds each state it names', () => {
    assert.strictEqual(item('bw-stalled').stalled, true);
    assert.strictEqual(item('bw-nocommit').runaway?.kind, 'no-commit');
    assert.strictEqual(item('bw-queuestale').queueStale, true);
    assert.strictEqual(item('bw-stale').stale, true);
    assert.strictEqual(item('bw-sesswait').sessionWaiting, true);
    assert.strictEqual(item('bw-blocked').blocked, true);
    assert.strictEqual(item('bw-unverified').mergedUnverified, true);
    assert.strictEqual(item('bw-lost').state, 'session-lost');
    assert.strictEqual(item('bw-ended').endedNoHandoff, true);
    assert.strictEqual(item('bw-dead').sessionDead, true);
    assert.strictEqual(item('bw-offline').state, 'runner-offline');
    assert.strictEqual(item('bw-gate').state, 'gated');
    assert.ok(item('bw-conflict').labelConflict);
    assert.deepStrictEqual(['bw-cleanstuck', 'bw-cleannocommit', 'bw-cleanretry'].map((id) => item(id).cleanupRetryable), [false, false, true]);
  });

  for (const [id, state, group] of MAPPING) {
    test(`${state} -> ${group}`, () => {
      assert.strictEqual(activeBeadsGroupOf(item(id)) ?? 'backlog', group);
    });
  }

  test('the tree builders hold exactly the mapping: Queued, Working, Needs You and Done rows', () => {
    const want = (g: ActiveBeadsGroupKey) => MAPPING.filter(([, , x]) => x === g).map(([id]) => id).sort();
    // A fold row (bw-szyr.5) stands for several queued beads; with two here there is none, so every row is a bead.
    assert.deepStrictEqual(queuedNode(model, undefined, true).children.map((n) => n.id).sort(), want('queued'));
    assert.deepStrictEqual(workingNode(model, undefined, true).children.map((n) => n.id).sort(), want('working'));
    assert.deepStrictEqual(activeBeadsNeedsYouRows(model).map((n) => n.id).sort(), want('needsYou'));
    assert.deepStrictEqual(doneNode(model).children.map((n) => n.id), want('done'));
  });

  test("the reconciler's retry-cleanup rule offers exactly the cases it cannot retry itself, and skips the transient ones", () => {
    const closed = (metadata: Record<string, unknown>) => bead('bw-c', { status: 'closed', labels: ['dispatch-cleanup-pending'], metadata });
    const facts = (over: object) => ({ live: false, verifyInFlight: false, now: NOW, graceMs: 0, queueBusy: false, mergedOnMain: true, worktreeDirty: false, ...over });
    assert.strictEqual(reconcileBead(closed({}), facts({})).mode, 'offer', 'no merged_commit');
    assert.strictEqual(reconcileBead(closed({ merged_commit: 'a' }), facts({ mergedOnMain: false })).mode, 'offer', 'not on main');
    assert.strictEqual(reconcileBead(closed({ merged_commit: 'a' }), facts({ worktreeDirty: true })).mode, 'offer', 'dirty');
    assert.strictEqual(reconcileBead(closed({ merged_commit: 'a' }), facts({ queueBusy: true })).mode, 'skip', 'queue busy');
    assert.strictEqual(reconcileBead(closed({ merged_commit: 'a' }), facts({ mergedOnMain: undefined })).mode, 'skip', 'facts not gathered');
    assert.strictEqual(reconcileBead(closed({ merged_commit: 'a' }), facts({})).mode, 'auto');
  });
});

suite('Active Beads Needs You: flat, newest first, an icon per state (bw-hbeg AC3, AC4)', () => {
  test('AC3: rows are bead, ask or friction rows only -- no sub-group nodes', () => {
    for (const row of activeBeadsNeedsYouRows(model)) {
      assert.ok(!('kind' in row), `${row.id} is a row, not a group`);
    }
  });

  test('AC3: ordered newest updated_at first, whatever the state', () => {
    const at = (id: string, minutes: number, over: Partial<Issue>) => bead(id, { updatedAt: minutesAgo(minutes), ...over });
    const issues = [
      at('bw-old', 300, { status: 'in_progress', labels: ['dispatch-needs-merge'] }),
      at('bw-new', 1, { status: 'in_progress', labels: ['dispatch-running'] }),
      at('bw-mid', 60, { status: 'in_progress', labels: ['dispatch-waiting'], metadata: { waiting_reason: 'question' } }),
    ];
    const m = deriveDispatch({ issues, liveSessions: new Set(), now: NOW }, PREFS);
    assert.deepStrictEqual(activeBeadsNeedsYouRows(m).map((r) => r.id), ['bw-new', 'bw-mid', 'bw-old']);
  });

  test('AC3: each row carries its own technical state icon and word', () => {
    const rows = new Map(activeBeadsNeedsYouRows(model).map((r) => [r.id, r]));
    const EXPECTED: Record<string, [icon: string, word: RegExp]> = {
      'bw-awaitmerge': ['git-merge', /^Ready to merge · P2/],
      'bw-question': ['question', /^Question · P2/],
      'bw-failed': ['error', /^Checks failed · P2/],
      'bw-lost': ['debug-disconnect', /^Session ended · P2/],
      'bw-overspend': ['credit-card', /^Over spend limit · P2 · \$12\.00 spent/],
      'bw-conflict': ['warning', /^Label conflict · P2 · dispatch-queued, dispatch-running/],
      'bw-cleanstuck': ['trash', /^Cleanup pending · P2/],
    };
    for (const [id, [icon, word]] of Object.entries(EXPECTED)) {
      assert.strictEqual(rows.get(id)?.icon, icon, `${id} icon`);
      assert.match(rows.get(id)!.description, word, `${id} description`);
    }
  });

  test('AC3: a pending ask leads, the guard-friction row comes last', () => {
    const ask: PendingAsk = { beadId: 'bw-insession', sessionId: 's', toolUseId: 't', toolName: 'Bash', input: {} };
    const friction: GuardFrictionAlert = { at: '2026-10-09T00:00:00Z', report: 'r', newClasses: [{ key: 'k', denials: 3, sessions: 2 } as never], regressed: [] };
    const rows = activeBeadsNeedsYouRows(model, [ask], undefined, friction);
    assert.ok('ask' in rows[0]);
    assert.strictEqual(rows[rows.length - 1].id, 'guard-friction');
  });

  test('AC4: a label-conflict bead appears in Needs You, once; a gate-label bead is Backlog and is not there (bw-hfze.8)', () => {
    const ids = activeBeadsNeedsYouRows(model).map((r) => r.id);
    assert.strictEqual(ids.filter((x) => x === 'bw-conflict').length, 1);
    assert.ok(!ids.includes('bw-gate'));
    assert.ok(!workingNode(model, undefined, true).children.some((n) => n.id === 'bw-conflict'), 'the label-conflict bead left Working');
  });

  test('AC8: the badge count is the Needs You row count, asks and the friction row included', () => {
    const ask: PendingAsk = { beadId: 'bw-insession', sessionId: 's', toolUseId: 't', toolName: 'Bash', input: {} };
    assert.strictEqual(activeBeadsNeedsYouCount(model), activeBeadsNeedsYouRows(model).length);
    assert.strictEqual(activeBeadsNeedsYouCount(model, [ask]), activeBeadsNeedsYouRows(model).length + 1);
  });
});

suite('Active Beads Done: retryable cleanup (bw-hbeg AC7)', () => {
  test('a retryable cleanup is a Done row with a warning icon and the Retry cleanup context; never also in Needs You', () => {
    const row = doneNode(model).children.find((n) => n.id === 'bw-cleanretry')!;
    assert.strictEqual(row.icon, 'warning');
    assert.strictEqual(row.contextValue, 'bead.cleanup-retryable');
    assert.ok(!activeBeadsNeedsYouRows(model).some((r) => r.id === 'bw-cleanretry'));
  });

  test('bw-ecuk AC1: a bead both cleanup-pending and landed is one Done row, the cleanup row', () => {
    const both = bead('bw-both', { status: 'closed', labels: ['dispatch-cleanup-pending'], metadata: { merged_commit: 'abc' }, closedAt: new Date(NOW - 3_600_000).toISOString() });
    const m = deriveDispatch({ issues: [both], liveSessions: new Set(), now: NOW }, PREFS);
    assert.ok(m.landed.some((l) => l.id === 'bw-both'), 'the bead is in model.landed');
    const rows = doneNode(m).children.filter((n) => n.id === 'bw-both');
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].contextValue, 'bead.cleanup-retryable');
  });

  test('a non-retryable cleanup is in Needs You, not Done', () => {
    const done = doneNode(model).children.map((n) => n.id);
    for (const id of ['bw-cleanstuck', 'bw-cleannocommit']) {
      assert.ok(!done.includes(id), id);
    }
  });
});

suite('Working rows flag the heuristics that left Needs You (bw-hbeg)', () => {
  test('stalled, no commit, still queued and stale each say so on their Working row, with their own icon', () => {
    const rows = new Map([...queuedNode(model, undefined, true).children, ...workingNode(model, undefined, true).children].map((n) => [n.id, n]));
    assert.match(rows.get('bw-stalled')!.description, / · stalled/);
    assert.strictEqual(rows.get('bw-stalled')!.icon, 'clock');
    assert.match(rows.get('bw-nocommit')!.description, / · no commit for 90m/);
    assert.strictEqual(rows.get('bw-nocommit')!.icon, 'git-commit');
    assert.match(rows.get('bw-queuestale')!.description, / · still queued/);
    assert.match(rows.get('bw-stale')!.description, / · claim idle/);
    assert.strictEqual(rows.get('bw-stale')!.icon, 'history');
  });
});
