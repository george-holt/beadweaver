import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { CapacityReading } from '../../../dispatch/capacity';
import { BeadEvent, formatEvent, parseEvent } from '../../../dispatch/events';
import { SessionActivity } from '../../../dispatch/sessionActivity';
import { SessionEventTracker } from '../../../dispatch/sessionEvents';

// bw-sheg: session activity in the event log -- started, went quiet (with why), active again, ended --
// so where the minutes go is recorded rather than reconstructed from transcripts that are deleted after 30 days.

const T0 = Date.parse('2026-10-20T10:00:00.000Z');
const MIN = 60_000;

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: id, status: 'in_progress', priority: 1, issueType: 'task', labels: ['dispatch-running'], dependencies: [], ...over };
}

function rig(opts: { quietAfterMinutes?: number; pendingAsks?: string[]; capacity?: CapacityReading } = {}) {
  const recorded: Array<[string, BeadEvent]> = [];
  const tracker = new SessionEventTracker({
    events: { record: async (id, e) => void recorded.push([id, e]) },
    quietAfterMinutes: () => opts.quietAfterMinutes ?? 10,
    pendingAsks: () => new Set(opts.pendingAsks ?? []),
    capacity: () => opts.capacity,
  });
  return { tracker, recorded };
}

const activity = (id: string, lastOutputAt: number): ReadonlyMap<string, SessionActivity> => new Map([[id, { lastOutputAt }]]);

suite('session events (bw-sheg)', () => {
  test('a dispatched session that starts, goes quiet past the threshold, resumes and ends writes started, went-quiet, active-again and ended', async () => {
    const { tracker, recorded } = rig();
    const bead = issue('bw-a');
    const live = new Set(['bw-a']);

    await tracker.observe({ issues: [bead], live, activity: activity('bw-a', T0), now: T0 });
    await tracker.observe({ issues: [bead], live, activity: activity('bw-a', T0), now: T0 + 10 * MIN }); // at the threshold, not past it
    await tracker.observe({ issues: [bead], live, activity: activity('bw-a', T0), now: T0 + 11 * MIN });
    await tracker.observe({ issues: [bead], live, activity: activity('bw-a', T0), now: T0 + 15 * MIN }); // still quiet: no second went-quiet
    await tracker.observe({ issues: [bead], live, activity: activity('bw-a', T0 + 20 * MIN), now: T0 + 20 * MIN });
    await tracker.observe({ issues: [{ ...bead, labels: ['dispatch-needs-merge'] }], live: new Set(), activity: new Map(), now: T0 + 30 * MIN });

    assert.deepStrictEqual(
      recorded.map(([id, e]) => [id, e.kind === 'session' ? e.edge : e.kind]),
      [
        ['bw-a', 'started'],
        ['bw-a', 'went-quiet'],
        ['bw-a', 'active-again'],
        ['bw-a', 'ended'],
      ],
    );
    // `since` is when the quiet began (the last output), and when output came back: the event itself is
    // written when the transition is noticed, which can lag by up to a refresh.
    assert.deepStrictEqual(recorded[1][1], { kind: 'session', edge: 'went-quiet', source: 'dispatcher', since: new Date(T0).toISOString(), blockers: [], waits: [], throttled: [] });
    assert.deepStrictEqual(recorded[2][1], { kind: 'session', edge: 'active-again', source: 'dispatcher', since: new Date(T0 + 20 * MIN).toISOString() });
    assert.deepStrictEqual(recorded[0][1], { kind: 'session', edge: 'started', source: 'dispatcher' });
    assert.deepStrictEqual(recorded[3][1], { kind: 'session', edge: 'ended', source: 'dispatcher' });
  });

  test('a went-quiet event lists the open blockers, the pending human wait and the throttling in effect', async () => {
    const capacity: CapacityReading = {
      window: { utilization: 100, resetsAt: '2026-10-20T13:00:00.000Z' },
      week: { utilization: 40, resetsAt: '2026-10-25T00:00:00.000Z' },
      observedAt: '2026-10-20T10:05:00.000Z',
      sessionId: 'probe',
    };
    const { tracker, recorded } = rig({ pendingAsks: ['bw-a'], capacity });
    const bead = issue('bw-a', {
      dependencies: [
        { dependsOnId: 'bw-open', type: 'blocks' },
        { dependsOnId: 'bw-done', type: 'blocks' },
        { dependsOnId: 'bw-epic', type: 'parent-child' },
      ],
    });
    const others = [issue('bw-open', { status: 'open', labels: [] }), issue('bw-done', { status: 'closed', labels: [] }), issue('bw-epic', { status: 'open', issueType: 'epic', labels: [] })];
    const live = new Set(['bw-a']);
    await tracker.observe({ issues: [bead, ...others], live, activity: activity('bw-a', T0), now: T0 });
    await tracker.observe({ issues: [bead, ...others], live, activity: activity('bw-a', T0), now: T0 + 11 * MIN });
    const quiet = recorded.find(([, e]) => e.kind === 'session' && e.edge === 'went-quiet');
    assert.deepStrictEqual(quiet?.[1], {
      kind: 'session',
      edge: 'went-quiet',
      source: 'dispatcher',
      since: new Date(T0).toISOString(),
      blockers: ['bw-open'],
      waits: ['ask'],
      throttled: [{ window: 'five-hour', resetsAt: '2026-10-20T13:00:00.000Z' }],
    });
  });

  test('a human wait the bead carries as a label (needs-input, Ready to merge, failed) is listed too', async () => {
    const { tracker, recorded } = rig();
    const bead = issue('bw-a', { labels: ['dispatch-running', 'dispatch-needs-input'] });
    const live = new Set(['bw-a']);
    await tracker.observe({ issues: [bead], live, activity: activity('bw-a', T0), now: T0 });
    await tracker.observe({ issues: [bead], live, activity: activity('bw-a', T0), now: T0 + 11 * MIN });
    const quiet = recorded.find(([, e]) => e.kind === 'session' && e.edge === 'went-quiet')?.[1] as { waits: string[] };
    assert.deepStrictEqual(quiet.waits, ['needs-input']);
  });

  test('a session idle at its prompt (stopped, bw-dxyw) records a needs-input wait, once, alongside a label wait (bw-tmyy)', async () => {
    const { tracker, recorded } = rig();
    const live = new Set(['bw-a']);
    const stopped = new Set(['bw-a']);
    const plain = issue('bw-a');
    await tracker.observe({ issues: [plain], live, stopped, activity: activity('bw-a', T0), now: T0 });
    await tracker.observe({ issues: [plain], live, stopped, activity: activity('bw-a', T0), now: T0 + 11 * MIN });
    const quiet = recorded.find(([, e]) => e.kind === 'session' && e.edge === 'went-quiet')?.[1] as { waits: string[] };
    assert.deepStrictEqual(quiet.waits, ['needs-input']);

    const both = rig();
    const labelled = issue('bw-a', { labels: ['dispatch-running', 'dispatch-needs-input'] });
    await both.tracker.observe({ issues: [labelled], live, stopped, activity: activity('bw-a', T0), now: T0 });
    await both.tracker.observe({ issues: [labelled], live, stopped, activity: activity('bw-a', T0), now: T0 + 11 * MIN });
    const quiet2 = both.recorded.find(([, e]) => e.kind === 'session' && e.edge === 'went-quiet')?.[1] as { waits: string[] };
    assert.deepStrictEqual(quiet2.waits, ['needs-input']);
  });

  test('a session that never wrote anything goes quiet measured from when it was first seen', async () => {
    const { tracker, recorded } = rig();
    const live = new Set(['bw-a']);
    await tracker.observe({ issues: [issue('bw-a')], live, activity: new Map(), now: T0 });
    await tracker.observe({ issues: [issue('bw-a')], live, activity: new Map(), now: T0 + 11 * MIN });
    assert.deepStrictEqual(recorded.map(([, e]) => (e.kind === 'session' ? e.edge : e.kind)), ['started', 'went-quiet']);
  });

  test('tick re-judges the last observation at a later time, so quiet is noticed without a refresh', async () => {
    const { tracker, recorded } = rig();
    await tracker.observe({ issues: [issue('bw-a')], live: new Set(['bw-a']), activity: activity('bw-a', T0), now: T0 });
    await tracker.tick(T0 + 11 * MIN);
    assert.deepStrictEqual(recorded.map(([, e]) => (e.kind === 'session' ? e.edge : e.kind)), ['started', 'went-quiet']);
  });

  test('a session for the same bead seen again after it ended is resumed, not started', async () => {
    const { tracker, recorded } = rig();
    const live = new Set(['bw-a']);
    await tracker.observe({ issues: [issue('bw-a')], live, activity: new Map(), now: T0 });
    await tracker.observe({ issues: [issue('bw-a')], live: new Set(), activity: new Map(), now: T0 + MIN });
    await tracker.observe({ issues: [issue('bw-a')], live, activity: new Map(), now: T0 + 2 * MIN });
    assert.deepStrictEqual(recorded.map(([, e]) => (e.kind === 'session' ? e.edge : e.kind)), ['started', 'ended', 'resumed']);
  });

  test('a live bead that is not dispatch-running or dispatch-retrying is not tracked (a manual session writes its own events)', async () => {
    const { tracker, recorded } = rig();
    await tracker.observe({ issues: [issue('bw-a', { labels: ['dispatch-human'] })], live: new Set(['bw-a']), activity: new Map(), now: T0 });
    assert.deepStrictEqual(recorded, []);
  });

  test('a threshold that is off (zero) still records the start but never went-quiet', async () => {
    const { tracker, recorded } = rig({ quietAfterMinutes: 0 });
    await tracker.observe({ issues: [issue('bw-a')], live: new Set(['bw-a']), activity: activity('bw-a', T0), now: T0 });
    await tracker.observe({ issues: [issue('bw-a')], live: new Set(['bw-a']), activity: activity('bw-a', T0), now: T0 + 60 * MIN });
    assert.deepStrictEqual(recorded.map(([, e]) => (e.kind === 'session' ? e.edge : e.kind)), ['started']);
  });

  test('session events round-trip through the codec; an unknown edge or source is rejected', () => {
    const AT = '2026-10-20T10:00:00.000Z';
    const quiet: BeadEvent = { kind: 'session', edge: 'went-quiet', source: 'dispatcher', since: AT, blockers: ['bw-b'], waits: ['ask'], throttled: [] };
    assert.deepStrictEqual(parseEvent(formatEvent(quiet, AT)), { v: 1, at: AT, ...quiet });
    const ended: BeadEvent = { kind: 'session', edge: 'ended', source: 'manual', outcome: 'submitted' };
    assert.deepStrictEqual(parseEvent(formatEvent(ended, AT)), { v: 1, at: AT, ...ended });
    assert.strictEqual(parseEvent(formatEvent({ kind: 'session', edge: 'bogus', source: 'manual' } as never, AT)), undefined);
    assert.strictEqual(parseEvent(formatEvent({ kind: 'session', edge: 'started', source: 'bogus' } as never, AT)), undefined);
  });
});
