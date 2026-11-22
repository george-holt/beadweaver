import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { Admission, ADMISSION, HeadroomSignals } from '../../../dispatch/admission';
import { recentBdLatencies, recordBdLatency, resetBdLatencies } from '../../../metrics/bdLatency';
import { META_SLING } from '../../../dispatch/conventions';
import { StartQueuedResult } from '../../../dispatch/launcher';
import { deriveWaitReason, waitReasonContext } from '../../../dispatch/waitReason';
import { WaitQueue } from '../../../dispatch/waitQueue';
import { waitingFor } from '../../../dispatch/model/dispatch';
import { MergeQueue } from '../../../dispatch/mergeQueue';
import { EventLoopRecorder } from '../../../metrics/eventLoop';
import { FakeRepo } from '../../fakes/fakeRepo';
import { memoryBackend, queuedBead } from '../../fakes/memoryBackend';

/** A fake headroom signal the test sets. */
class FakeSignals implements HeadroomSignals {
  lag: number | undefined = 10;
  bd: number[] = [150, 160, 170, 160, 150];
  lagMs = () => this.lag;
  bdLatenciesMs = () => this.bd;
}

const queued = (id: string, at: string): Issue => ({
  id,
  title: id,
  status: 'open',
  priority: 1,
  issueType: 'task',
  acceptanceCriteria: 'It works.',
  labels: ['dispatch-queued'],
  dependencies: [],
  metadata: { [META_SLING]: at },
});

class FakeLauncher {
  readonly started: string[] = [];
  constructor(private readonly beads: Issue[]) {}
  async startQueued(id: string): Promise<StartQueuedResult> {
    this.beads.find((b) => b.id === id)!.labels = ['dispatch-running'];
    this.started.push(id);
    return { started: true };
  }
}

const noTimer = () => undefined;

suite('admission: headroom (bw-szyr.2)', () => {
  test('admission: a healthy host with nothing in flight admits every kind', () => {
    const a = new Admission(new FakeSignals(), { cacheMs: 0 });
    for (const k of ['start', 'verify', 'rerun'] as const) {
      assert.deepStrictEqual(a.check(k), { ok: true });
    }
  });

  test('admission: no reading at all (test host, no samples yet) admits', () => {
    const s = new FakeSignals();
    s.lag = undefined;
    s.bd = [];
    assert.deepStrictEqual(new Admission(s, { cacheMs: 0 }).check('start'), { ok: true });
  });

  test('admission: event-loop lag over the threshold denies, at the threshold admits', () => {
    const s = new FakeSignals();
    const a = new Admission(s, { cacheMs: 0 });
    s.lag = ADMISSION.lagP99Ms;
    assert.strictEqual(a.check('start').ok, true);
    s.lag = ADMISSION.lagP99Ms + 1;
    const d = a.check('start');
    assert.strictEqual(d.ok, false);
    assert.strictEqual(!d.ok && d.reason, 'lag');
  });

  test('admission: bd median over the threshold denies; a single slow call among fast ones does not', () => {
    const s = new FakeSignals();
    const a = new Admission(s, { cacheMs: 0 });
    s.bd = [150, 150, 9000, 150, 150];
    assert.strictEqual(a.check('start').ok, true, 'one outlier is not a trend');
    s.bd = [3000, 2500, 4000, 2600, 3100];
    const d = a.check('start');
    assert.strictEqual(!d.ok && d.reason, 'bd-slow');
    s.bd = [9000, 9000];
    assert.strictEqual(a.check('start').ok, true, 'fewer than the sample count gives no verdict');
  });

  test('admission: recorded bd latencies keep the latest window, oldest first', () => {
    resetBdLatencies();
    for (let i = 1; i <= 25; i++) {
      recordBdLatency(i);
    }
    const got = recentBdLatencies();
    assert.strictEqual(got.length, 20);
    assert.strictEqual(got[0], 6);
    assert.strictEqual(got[19], 25);
    resetBdLatencies();
  });

  test('admission: one reading is reused inside the cache window', () => {
    const s = new FakeSignals();
    let now = 0;
    let reads = 0;
    s.lagMs = () => (reads++, 10);
    const a = new Admission(s, { clock: () => now });
    a.check('start');
    a.check('start');
    assert.strictEqual(reads, 1);
    now += ADMISSION.readingCacheMs;
    a.check('start');
    assert.strictEqual(reads, 2);
  });
});

suite('admission: shared budget (bw-szyr.2)', () => {
  test('admission: shared budget: a start is denied while a rerun or verify is in flight, and admitted after it releases', () => {
    const a = new Admission(new FakeSignals(), { cacheMs: 0 });
    const rerun = a.tryBegin('rerun');
    assert.ok(rerun.ok);
    const denied = a.tryBegin('start');
    assert.strictEqual(!denied.ok && denied.reason, 'rerun-in-flight');
    rerun.ok && rerun.release();
    const verify = a.tryBegin('verify');
    assert.ok(verify.ok);
    assert.strictEqual(!a.check('start').ok && (a.check('start') as { reason: string }).reason, 'verify-in-flight');
    verify.ok && verify.release();
    assert.strictEqual(a.check('start').ok, true);
  });

  test('admission: shared budget: a verify or rerun is denied while a session start is in progress', () => {
    const a = new Admission(new FakeSignals(), { cacheMs: 0 });
    const start = a.tryBegin('start');
    assert.ok(start.ok);
    for (const k of ['verify', 'rerun'] as const) {
      const d = a.check(k);
      assert.strictEqual(!d.ok && d.reason, 'start-in-progress');
    }
    assert.strictEqual(!a.check('start').ok, true, 'and not a second start beside it');
    start.ok && start.release();
    assert.strictEqual(a.check('rerun').ok, true);
  });

  test('admission: shared budget: release is idempotent', () => {
    const a = new Admission(new FakeSignals(), { cacheMs: 0 });
    const t = a.tryBegin('start');
    assert.ok(t.ok);
    t.ok && t.release();
    t.ok && t.release();
    const u = a.tryBegin('start');
    assert.ok(u.ok);
    assert.strictEqual(a.check('start').ok, false, 'the double release did not free a second start');
  });

  test('admission: shared budget: acquire waits for a start to finish, then proceeds', async () => {
    const a = new Admission(new FakeSignals(), { cacheMs: 0, sleep: () => new Promise((r) => setImmediate(r)) });
    const start = a.tryBegin('start');
    assert.ok(start.ok);
    let got = false;
    const p = a.acquire('rerun').then((release) => {
      got = true;
      return release;
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(got, false, 'denied while the start runs');
    start.ok && start.release();
    const release = await p;
    assert.strictEqual(got, true);
    assert.strictEqual(a.check('start').ok, false, 'the acquired rerun now holds the budget');
    release();
  });

  test('admission: shared budget: a rerun that has waited the maximum goes ahead', async () => {
    const s = new FakeSignals();
    s.lag = 5000;
    let now = 0;
    const a = new Admission(s, { cacheMs: 0, clock: () => now, sleep: async () => void (now += ADMISSION.mergeMaxWaitMs) });
    const release = await a.acquire('rerun');
    assert.strictEqual(typeof release, 'function');
    release();
  });

  test('admission: shared budget: the wait queue starts nothing while a rerun runs, and starts one when it ends', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z'), queued('bw-b', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const a = new Admission(new FakeSignals(), { cacheMs: 0 });
    const q = new WaitQueue({ launcher, maxSessions: () => 5, admission: a, setTimer: noTimer });
    const rerun = a.tryBegin('rerun');
    assert.ok(rerun.ok);
    assert.deepStrictEqual(launcher.started, []);
    await q.process(beads);
    assert.deepStrictEqual(launcher.started, []);
    rerun.ok && rerun.release();
    await q.process(beads);
    assert.deepStrictEqual(launcher.started, ['bw-a']);
  });

  test('admission: shared budget: a start in flight holds the budget until startQueued returns', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z')];
    const a = new Admission(new FakeSignals(), { cacheMs: 0 });
    let during: string | undefined;
    const launcher = {
      async startQueued(): Promise<StartQueuedResult> {
        const d = a.check('rerun');
        during = d.ok ? 'admitted' : d.reason;
        return { started: true };
      },
    };
    await new WaitQueue({ launcher, maxSessions: () => 5, admission: a, setTimer: noTimer }).process(beads);
    assert.strictEqual(during, 'start-in-progress');
    assert.strictEqual(a.check('rerun').ok, true, 'released after the start');
  });
});

suite('admission: shared budget, merge queue (bw-szyr.2)', () => {
  test('admission: shared budget: the merge queue runs its re-verify only once admission grants it, and gives the budget back', async () => {
    const repo = new FakeRepo();
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([queuedBead('bw-a', wt)]);
    const a = new Admission(new FakeSignals(), { cacheMs: 0, sleep: () => new Promise((r) => setTimeout(r, 2)) });
    const start = a.tryBegin('start');
    assert.ok(start.ok);
    const gateRan: boolean[] = [];
    const ws = (issue: Issue) => {
      const real = repo.workspaceFor(issue);
      return real && { ...real, run: async (...args: Parameters<typeof real.run>) => (gateRan.push(a.check('start').ok), real.run(...args)) };
    };
    const queue = new MergeQueue({ backend, git: repo.git, workspaceFor: ws, commands: ['pass'], admission: a });
    const done = queue.process([...backend.all.values()]);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepStrictEqual(gateRan, [], 'nothing ran while a session start was in progress');
    start.ok && start.release();
    const out = await done;
    assert.strictEqual(out[0].kind, 'merged');
    assert.ok(gateRan.length > 0 && gateRan.every((ok) => ok === false), 'a start is refused while the rerun runs');
    assert.strictEqual(a.check('start').ok, true, 'the budget is free again afterwards');
  });
});

suite('admission: event loop reading (bw-szyr.2)', () => {
  test('admission: recentLagMs reads its own window, leaves the five-minute samples alone, and repeats until enough is seen', () => {
    const five = new FakeHist();
    const recent = new FakeHist();
    const rec = new EventLoopRecorder({ enabled: true, home: '', histogram: five, recentHistogram: recent });
    assert.strictEqual(rec.recentLagMs(), undefined, 'not started');
    rec.start();
    assert.strictEqual(rec.recentLagMs(), undefined, 'no observations yet');
    recent.fill(200, 12, 340);
    assert.strictEqual(rec.recentLagMs(), 340);
    assert.strictEqual(recent.resets, 1);
    assert.strictEqual(five.resets, 0);
    recent.fill(3, 12, 5);
    assert.strictEqual(rec.recentLagMs(), 340, 'too few observations since the last call: the last answer stands');
    assert.strictEqual(recent.resets, 1);
    void rec.stop();
  });

  test('admission: a disabled recorder has no reading, so admission admits', () => {
    const rec = new EventLoopRecorder({ enabled: false, home: '' });
    assert.strictEqual(rec.recentLagMs(), undefined);
  });
});

class FakeHist {
  count = 0;
  max = 0;
  resets = 0;
  private p99 = 0;
  fill(count: number, _p50: number, p99ms: number): void {
    this.count = count;
    this.p99 = p99ms * 1e6;
  }
  percentile = (): number => this.p99;
  enable = (): boolean => true;
  disable = (): boolean => true;
  reset(): void {
    this.count = 0;
    this.resets++;
  }
}

suite('admission: wait queue (bw-szyr.2)', () => {
  test('admission: while the cockpit lags the wait queue starts no bead and says it waits for headroom', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z'), queued('bw-b', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const s = new FakeSignals();
    s.lag = 900;
    const a = new Admission(s, { cacheMs: 0 });
    const lines: string[] = [];
    const q = new WaitQueue({ launcher, maxSessions: () => 5, admission: a, setTimer: noTimer, report: (m) => lines.push(m) });
    const outcomes = await q.process(beads);
    assert.deepStrictEqual(launcher.started, []);
    assert.strictEqual(outcomes.length, 1);
    assert.strictEqual(outcomes[0].kind, 'headroom');
    assert.strictEqual(a.isWaiting(), true);
    assert.ok(lines.some((l) => /headroom/.test(l)), lines.join('|'));
    // The queued row's reason is derived from the snapshot plus that flag.
    const ctx = waitReasonContext(beads, new Set(), 5, {}, a.isWaiting());
    assert.strictEqual(deriveWaitReason(beads[0], ctx), 'headroom');
    assert.match(waitingFor({ state: 'queued', waitReason: 'headroom', unmet: [] }) ?? '', /headroom/);
    // And the same line is not repeated on the next denied pass.
    await q.process(beads);
    assert.strictEqual(lines.filter((l) => /headroom/.test(l)).length, 1);
  });

  test('admission: a bead waiting for a full session cap still reads "a session slot", not headroom', () => {
    const run = { ...queued('bw-r', '2026-01-01T00:00:00Z'), labels: ['dispatch-running'] };
    const w = queued('bw-w', '2026-01-02T00:00:00Z');
    const ctx = waitReasonContext([run, w], new Set(), 1, {}, true);
    assert.strictEqual(deriveWaitReason(w, ctx), 'sessions');
  });

  test('admission: when headroom returns the next queued bead starts, one per pass however many slots are free', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z'), queued('bw-b', '2026-01-02T00:00:00Z'), queued('bw-c', '2026-01-03T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const s = new FakeSignals();
    s.lag = 900;
    const a = new Admission(s, { cacheMs: 0 });
    const q = new WaitQueue({ launcher, maxSessions: () => 10, admission: a, setTimer: noTimer });
    await q.process(beads);
    assert.deepStrictEqual(launcher.started, []);
    s.lag = 12;
    const first = await q.process(beads);
    assert.deepStrictEqual(first, [{ kind: 'started', id: 'bw-a' }]);
    assert.strictEqual(a.isWaiting(), false);
    const second = await q.process(beads);
    assert.deepStrictEqual(second, [{ kind: 'started', id: 'bw-b' }]);
    assert.deepStrictEqual(launcher.started, ['bw-a', 'bw-b']);
  });

  test('admission: a denied pass looks again by itself, and a start with beads left schedules the next pass', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z'), queued('bw-b', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const s = new FakeSignals();
    s.lag = 900;
    const a = new Admission(s, { cacheMs: 0 });
    const timers: Array<() => void> = [];
    const q = new WaitQueue({ launcher, maxSessions: () => 10, admission: a, setTimer: (fn) => void timers.push(fn) });
    await q.process(beads);
    assert.strictEqual(timers.length, 1, 'one recheck scheduled, however many beads wait');
    s.lag = 12;
    timers.shift()!();
    await q.process(beads); // joins or follows the timer's pass
    await new Promise((r) => setImmediate(r));
    assert.deepStrictEqual(launcher.started.slice(0, 1), ['bw-a']);
    assert.strictEqual(timers.length >= 1, true, 'a bead is still queued, so another pass is scheduled');
  });

  test('admission: without an admission dep the wait queue fills every free slot as before', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z'), queued('bw-b', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    await new WaitQueue({ launcher, maxSessions: () => 5 }).process(beads);
    assert.deepStrictEqual(launcher.started, ['bw-a', 'bw-b']);
  });
});
