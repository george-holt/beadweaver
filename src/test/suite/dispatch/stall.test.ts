import * as assert from 'assert';
import { StallMonitor, StallDeps, lastActivityMs } from '../../../dispatch/stall';
import { Issue } from '../../../backend/types';

const MIN = 60_000;
const T0 = Date.parse('2026-10-04T10:00:00Z');

function running(id: string, updatedMinsAfterT0: number): Issue {
  return {
    id, title: id, status: 'in_progress', priority: 1, issueType: 'task',
    labels: ['dispatch-running'], dependencies: [],
    updatedAt: new Date(T0 + updatedMinsAfterT0 * MIN).toISOString(),
  };
}

/** A fake clock plus a scheduler that fires only when the test advances the clock. */
function harness(over: Partial<StallDeps> & { issues?: Issue[] } = {}) {
  let now = T0;
  let issues = over.issues ?? [];
  const worktree: Record<string, number | undefined> = {};
  const reports: string[][] = [];
  let tick: (() => void) | undefined;
  let cleared = 0;
  const deps: StallDeps = {
    now: () => now,
    stallAfterMinutes: () => 10,
    listRunning: async () => issues,
    worktreeActivityMs: async (i) => worktree[i.id],
    onChange: (ids) => reports.push([...ids]),
    setInterval: (fn) => { tick = fn; return 1; },
    clearInterval: () => { cleared++; tick = undefined; },
    ...over,
  };
  return {
    monitor: new StallMonitor(deps),
    worktree, reports,
    setIssues: (i: Issue[]) => { issues = i; },
    advance: async (mins: number) => { now += mins * MIN; tick?.(); await new Promise((r) => setImmediate(r)); },
    cleared: () => cleared,
  };
}

suite('dispatch/stall', () => {
  test('lastActivityMs takes the later of bead update and worktree change', () => {
    assert.strictEqual(lastActivityMs(running('a', 0), undefined), T0);
    assert.strictEqual(lastActivityMs(running('a', 0), T0 + 5 * MIN), T0 + 5 * MIN);
    assert.strictEqual(lastActivityMs(running('a', 7), T0 + 5 * MIN), T0 + 7 * MIN);
  });

  test('a running bead that crosses into extra usage gets exactly one alert, however long it keeps spending (bw-stxq.4)', async () => {
    let extra: number | undefined;
    const h = harness({ issues: [running('a', 0), running('b', 0)], extraUsageUsd: async (i) => (i.id === 'a' ? extra : undefined) });
    h.monitor.start();
    await h.advance(1);
    assert.strictEqual(h.monitor.runaway().size, 0, 'inside the plan: no alert');
    extra = 0.4;
    await h.advance(1);
    const alert = h.monitor.runaway().get('a');
    assert.deepStrictEqual(alert, { kind: 'over-spend', usd: 0.4, limitUsd: 0, extraUsage: true });
    assert.strictEqual(h.monitor.runaway().size, 1, 'only the bead that crossed');
    const changes = h.reports.length;
    extra = 7.5;
    await h.advance(1);
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.runaway().get('a'), alert, 'still the one alert, as first raised');
    assert.strictEqual(h.reports.length, changes, 'no further change is announced as the spend grows');
  });

  test('dismissing the extra usage alert clears it and it is not raised again (bw-stxq.4)', async () => {
    const h = harness({ issues: [running('a', 0)], extraUsageUsd: async () => 1 });
    h.monitor.start();
    await h.advance(1);
    assert.ok(h.monitor.runaway().get('a'));
    h.monitor.dismiss('a');
    assert.strictEqual(h.monitor.runaway().size, 0);
    await h.advance(1);
    assert.strictEqual(h.monitor.runaway().size, 0);
  });

  test('a running bead is not stalled until N minutes pass without activity', async () => {
    const h = harness({ issues: [running('a', 0)] });
    h.monitor.start();
    await h.advance(9);
    assert.deepStrictEqual(h.monitor.stalled(), []);
    await h.advance(2);
    assert.deepStrictEqual(h.monitor.stalled(), ['a']);
  });

  test('a held bead is never flagged stalled, however long it sits idle (bw-eptd.5)', async () => {
    const held: Issue = { ...running('a', 0), labels: ['dispatch-running', 'hold'] };
    const h = harness({ issues: [held] });
    h.monitor.start();
    await h.advance(20);
    assert.deepStrictEqual(h.monitor.stalled(), []);
  });

  test('exactly N minutes idle is not yet stalled', async () => {
    const h = harness({ issues: [running('a', 0)] });
    h.monitor.start();
    await h.advance(10);
    assert.deepStrictEqual(h.monitor.stalled(), []);
  });

  test('worktree change resets the timer even when the bead is not updated', async () => {
    const h = harness({ issues: [running('a', 0)] });
    h.monitor.start();
    await h.advance(9);
    h.worktree['a'] = T0 + 9 * MIN;
    await h.advance(5);
    assert.deepStrictEqual(h.monitor.stalled(), []);
    await h.advance(6);
    assert.deepStrictEqual(h.monitor.stalled(), ['a']);
  });

  test('a bead update clears a stall', async () => {
    const h = harness({ issues: [running('a', 0)] });
    h.monitor.start();
    await h.advance(15);
    assert.deepStrictEqual(h.monitor.stalled(), ['a']);
    h.setIssues([running('a', 15)]);
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.stalled(), []);
  });

  test('onChange fires only when the stalled set changes', async () => {
    const h = harness({ issues: [running('a', 0)] });
    h.monitor.start();
    await h.advance(11);
    await h.advance(1);
    await h.advance(1);
    assert.deepStrictEqual(h.reports, [['a']]);
  });

  test('a bead that leaves the running set is dropped', async () => {
    const h = harness({ issues: [running('a', 0)] });
    h.monitor.start();
    await h.advance(11);
    h.setIssues([]);
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.stalled(), []);
    assert.deepStrictEqual(h.reports, [['a'], []]);
  });

  test('the threshold is read each tick, so a setting change applies live', async () => {
    let n = 30;
    const h = harness({ issues: [running('a', 0)], stallAfterMinutes: () => n });
    h.monitor.start();
    await h.advance(12);
    assert.deepStrictEqual(h.monitor.stalled(), []);
    n = 5;
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.stalled(), ['a']);
  });

  test('a non-positive or non-numeric threshold disables detection', async () => {
    const h = harness({ issues: [running('a', 0)], stallAfterMinutes: () => 0 });
    h.monitor.start();
    await h.advance(120);
    assert.deepStrictEqual(h.monitor.stalled(), []);
  });

  test('a failing listing keeps the previous result and does not throw', async () => {
    let fail = false;
    const h = harness({
      issues: [running('a', 0)],
      listRunning: async () => { if (fail) { throw new Error('bd down'); } return [running('a', 0)]; },
    });
    h.monitor.start();
    await h.advance(11);
    fail = true;
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.stalled(), ['a']);
  });

  test('stop cancels the interval', () => {
    const h = harness();
    h.monitor.start();
    h.monitor.stop();
    assert.strictEqual(h.cleared(), 1);
  });

  suite('judged by the transcript (bw-fwqk)', () => {
    const withTranscript = (transcriptMs: () => number, waiting: () => boolean = () => false) =>
      harness({
        issues: [running('a', 0)],
        transcriptStat: async () => ({ size: 1, mtimeMs: transcriptMs() }),
        sessionWaiting: () => waiting(),
      });

    test('a transcript that keeps growing is never stalled, with no worktree or bead change', async () => {
      let t = T0;
      const h = withTranscript(() => t);
      h.monitor.start();
      for (let i = 0; i < 6; i++) {
        await h.advance(5);
        t = T0 + (i + 1) * 5 * MIN;
      }
      assert.deepStrictEqual(h.monitor.stalled(), []);
    });

    test('a transcript that has not grown for the window, session not waiting, is stalled', async () => {
      const h = withTranscript(() => T0);
      h.monitor.start();
      await h.advance(9);
      assert.deepStrictEqual(h.monitor.stalled(), []);
      await h.advance(2);
      assert.deepStrictEqual(h.monitor.stalled(), ['a']);
    });

    test('a quiet transcript on a waiting session is not stalled (that is Needs you · Question)', async () => {
      const h = withTranscript(() => T0, () => true);
      h.monitor.start();
      await h.advance(20);
      assert.deepStrictEqual(h.monitor.stalled(), []);
    });

    test('file and bead changes do not hold off a stall once the transcript is quiet', async () => {
      const h = withTranscript(() => T0);
      h.worktree['a'] = T0 + 15 * MIN;
      h.monitor.start();
      await h.advance(15);
      assert.deepStrictEqual(h.monitor.stalled(), ['a']);
    });
  });
});

/** A cost-state transcript line, as `claude` writes it (capacity.ts `usageFromTranscript`). */
const costLine = (usd: number) => JSON.stringify({ type: 'cost-state', totalCostUSD: usd, modelUsage: {} });

/** A running bead started at T0, plus a live transcript and branch tip the test moves by hand (bw-jbnb.8). */
function runawayHarness(over: Partial<StallDeps> = {}) {
  const started: Issue = { ...running('a', 0), metadata: { dispatch_started_at: new Date(T0).toISOString() } };
  const transcript = { text: '', mtimeMs: T0 };
  let tip: number | undefined;
  let reads = 0;
  const h = harness({
    issues: [started],
    // Stall detection off, so these tests see only the runaway checks.
    stallAfterMinutes: () => 0,
    spendAlertUsd: () => 15,
    noCommitMinutes: () => 60,
    transcriptStat: async () => ({ size: transcript.text.length, mtimeMs: transcript.mtimeMs }),
    readTranscript: async () => { reads++; return transcript.text; },
    branchTipMs: async () => tip,
    ...over,
  });
  return {
    ...h,
    /** The session writes: its cost reaches `usd`, at the clock's current time. */
    spend: (usd: number, at: number) => { transcript.text += `${costLine(usd)}\n`; transcript.mtimeMs = at; },
    write: (at: number) => { transcript.text += '{"type":"assistant"}\n'; transcript.mtimeMs = at; },
    commit: (at: number) => { tip = at; },
    reads: () => reads,
  };
}

suite('dispatch/stall runaway (bw-jbnb.8)', () => {
  test('over-spend: live transcript spend at or past spendAlertUsd raises an alert with the amount; below it, none', async () => {
    const h = runawayHarness();
    h.monitor.start();
    h.spend(14.99, T0 + MIN);
    await h.advance(1);
    assert.deepStrictEqual([...h.monitor.runaway()], []);
    h.spend(15, T0 + 2 * MIN);
    await h.advance(1);
    assert.deepStrictEqual([...h.monitor.runaway()], [['a', { kind: 'over-spend', usd: 15, limitUsd: 15 }]]);
    assert.ok(h.reports.length > 0, 'onChange fires when an alert appears');
  });

  test('over-spend: spend is read through usageFromTranscript on the tick, re-reading only when the transcript grew', async () => {
    const h = runawayHarness();
    h.monitor.start();
    h.spend(3, T0 + MIN);
    await h.advance(1);
    await h.advance(1);
    await h.advance(1);
    assert.strictEqual(h.reads(), 1, 'an unchanged transcript is not read again');
    h.spend(20, T0 + 4 * MIN);
    await h.advance(1);
    assert.strictEqual(h.reads(), 2);
    assert.strictEqual(h.monitor.runaway().get('a')?.kind, 'over-spend');
  });

  test('over-spend: Dismiss clears the alert and it warns again only at twice the amount shown', async () => {
    const h = runawayHarness();
    h.monitor.start();
    h.spend(16, T0 + MIN);
    await h.advance(1);
    assert.strictEqual(h.monitor.runaway().get('a')?.kind, 'over-spend');
    h.monitor.dismiss('a');
    assert.deepStrictEqual([...h.monitor.runaway()], [], 'dismiss clears it at once');
    h.spend(31.99, T0 + 2 * MIN);
    await h.advance(1);
    assert.deepStrictEqual([...h.monitor.runaway()], [], 'still under twice the $16 shown');
    h.spend(32, T0 + 3 * MIN);
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.runaway().get('a'), { kind: 'over-spend', usd: 32, limitUsd: 32 });
  });

  test('over-spend: a held bead, or a disabled limit, raises nothing', async () => {
    const h = runawayHarness({ spendAlertUsd: () => 0 });
    h.monitor.start();
    h.spend(500, T0 + MIN);
    await h.advance(1);
    assert.deepStrictEqual([...h.monitor.runaway()], []);
    const held = runawayHarness();
    held.setIssues([{ ...running('a', 0), labels: ['dispatch-running', 'hold'] }]);
    held.monitor.start();
    held.spend(500, T0 + MIN);
    await held.advance(1);
    assert.deepStrictEqual([...held.monitor.runaway()], []);
  });

  test('no-commit: no new branch commit for noCommitMinutes while the transcript grows raises a no-commit alert', async () => {
    const h = runawayHarness();
    h.monitor.start();
    h.write(T0 + 59 * MIN);
    await h.advance(60);
    assert.deepStrictEqual([...h.monitor.runaway()], [], 'exactly the limit is not yet past it');
    h.write(T0 + 61 * MIN);
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.runaway().get('a'), { kind: 'no-commit', minutes: 61, limitMinutes: 60 });
    assert.deepStrictEqual(h.monitor.stalled(), [], 'distinct from stalled');
  });

  test('no-commit: a new branch commit resets the clock', async () => {
    const h = runawayHarness();
    h.monitor.start();
    h.commit(T0 + 30 * MIN);
    h.write(T0 + 70 * MIN);
    await h.advance(70);
    assert.deepStrictEqual([...h.monitor.runaway()], []);
    h.write(T0 + 91 * MIN);
    await h.advance(21);
    assert.strictEqual(h.monitor.runaway().get('a')?.kind, 'no-commit');
  });

  test('no-commit: a transcript that stopped growing after the last commit raises nothing (that is a stall, not this)', async () => {
    const h = runawayHarness();
    h.monitor.start();
    h.write(T0 + 5 * MIN);
    await h.advance(120);
    assert.deepStrictEqual([...h.monitor.runaway()], []);
  });

  test('no-commit: Dismiss clears it and it warns again only at twice the minutes shown', async () => {
    const h = runawayHarness();
    h.monitor.start();
    h.write(T0 + 61 * MIN);
    await h.advance(61);
    assert.strictEqual(h.monitor.runaway().get('a')?.kind, 'no-commit');
    h.monitor.dismiss('a');
    assert.deepStrictEqual([...h.monitor.runaway()], []);
    h.write(T0 + 122 * MIN);
    await h.advance(61);
    assert.deepStrictEqual([...h.monitor.runaway()], [], 'not yet past 122 minutes');
    h.write(T0 + 123 * MIN);
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.runaway().get('a'), { kind: 'no-commit', minutes: 123, limitMinutes: 122 });
  });

  test('over-spend outranks no-commit on the same bead; leaving the running set forgets both and the dismissal', async () => {
    const h = runawayHarness();
    h.monitor.start();
    h.spend(20, T0 + 61 * MIN);
    await h.advance(61);
    assert.strictEqual(h.monitor.runaway().get('a')?.kind, 'over-spend');
    h.monitor.dismiss('a');
    assert.strictEqual(h.monitor.runaway().get('a')?.kind, 'no-commit', 'the other alert still stands');
    h.setIssues([]);
    await h.advance(1);
    assert.deepStrictEqual([...h.monitor.runaway()], []);
  });
});

/** The runaway check relative to what similar beads cost (bw-stxq.6): no ceiling, an expected cost, a multiple and a floor. */
function relativeHarness(over: Partial<StallDeps> & { mode?: string } = {}) {
  const { mode, ...deps } = over;
  const h = runawayHarness({ spendAlertUsd: () => 0, expectedUsd: async () => 2, runawayMultiple: () => 5, runawayFloorUsd: () => 3, ...deps });
  if (mode) {
    h.setIssues([{ ...running('a', 0), metadata: { dispatch_started_at: new Date(T0).toISOString(), billing_mode: mode } }]);
  }
  return h;
}

suite('dispatch/stall runaway relative to expected (bw-stxq.6)', () => {
  test('fires at the multiple of the expected cost, with the expected cost and multiple in the alert', async () => {
    const h = relativeHarness();
    h.monitor.start();
    h.spend(9.99, T0 + MIN);
    await h.advance(1);
    assert.deepStrictEqual([...h.monitor.runaway()], [], 'under 5 x $2');
    h.spend(10, T0 + 2 * MIN);
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.runaway().get('a'), { kind: 'over-spend', usd: 10, limitUsd: 10, expectedUsd: 2, multiple: 5 });
  });

  test('the absolute floor wins when the multiple of a small expected cost is below it', async () => {
    const h = relativeHarness({ expectedUsd: async () => 0.2 });
    h.monitor.start();
    h.spend(2.99, T0 + MIN);
    await h.advance(1);
    assert.deepStrictEqual([...h.monitor.runaway()], [], '5 x $0.20 is $1, but the floor is $3');
    h.spend(3, T0 + 2 * MIN);
    await h.advance(1);
    assert.strictEqual(h.monitor.runaway().get('a')?.kind, 'over-spend');
  });

  test('with no expected cost (fewer than ten peers) and no ceiling, spend alone raises nothing', async () => {
    const h = relativeHarness({ expectedUsd: async () => undefined });
    h.monitor.start();
    h.spend(500, T0 + MIN);
    await h.advance(1);
    assert.deepStrictEqual([...h.monitor.runaway()], []);
  });

  test('the same alert fires whether the week outlook is going-unused or running out: capacity is not an input', async () => {
    // A quiet week (going-unused) used to make a runaway look free; the monitor takes no capacity reading at all.
    const quiet = relativeHarness();
    quiet.monitor.start();
    quiet.spend(12, T0 + MIN);
    await quiet.advance(1);
    const busy = relativeHarness();
    busy.monitor.start();
    busy.spend(12, T0 + MIN);
    await busy.advance(1);
    assert.deepStrictEqual([...quiet.monitor.runaway()], [['a', { kind: 'over-spend', usd: 12, limitUsd: 10, expectedUsd: 2, multiple: 5 }]]);
    assert.deepStrictEqual([...quiet.monitor.runaway()], [...busy.monitor.runaway()]);
  });

  test('spendAlertUsd stays a ceiling for real-money spend: it binds on api and plan+extra beads, not on a plan bead', async () => {
    for (const [mode, fires] of [['api', true], ['plan+extra', true], ['plan', false]] as const) {
      const h = relativeHarness({ mode, spendAlertUsd: () => 8, expectedUsd: async () => 100 });
      h.monitor.start();
      h.spend(8, T0 + MIN);
      await h.advance(1);
      assert.strictEqual(h.monitor.runaway().has('a'), fires, mode);
      if (fires) {
        assert.deepStrictEqual(h.monitor.runaway().get('a'), { kind: 'over-spend', usd: 8, limitUsd: 8 }, 'the ceiling, not the relative limit, is the one that fired');
      }
    }
  });

  test('the lower of the relative limit and the ceiling fires, and Dismiss still doubles what was shown', async () => {
    const h = relativeHarness({ spendAlertUsd: () => 50 });
    h.monitor.start();
    h.spend(11, T0 + MIN);
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.runaway().get('a'), { kind: 'over-spend', usd: 11, limitUsd: 10, expectedUsd: 2, multiple: 5 });
    h.monitor.dismiss('a');
    assert.deepStrictEqual([...h.monitor.runaway()], []);
    h.spend(21.99, T0 + 2 * MIN);
    await h.advance(1);
    assert.deepStrictEqual([...h.monitor.runaway()], []);
    h.spend(22, T0 + 3 * MIN);
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.runaway().get('a'), { kind: 'over-spend', usd: 22, limitUsd: 22 });
  });
});
