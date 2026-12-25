import * as assert from 'assert';
import * as vscode from 'vscode';
import { BackendError, Issue } from '../../../backend/types';
import { ActionLatency, LatencySample } from '../../../metrics/actionLatency';
import { setStateLatency } from '../../../metrics/stateLatency';
import { DispatchPanel } from '../../../views/dispatchPanel';
import { IssuesListPanel } from '../../../views/issuesListPanel';
import { configureTrace, TraceEvent } from '../../../metrics/trace';
import { FakeIssueBackend } from '../../fakes/fakeBackend';
import { bead } from '../dispatch/model/fixture';
import { closeAll, FailingBackend, rig, sleep, until } from './stateRig';

/**
 * bw-pjwd.5: Sling, Hold and Release hold are timed until every visible view shows the new state. The suite wires its
 * own recorder exactly as `activate` does (the extension's bundle is another module copy), around the real Dispatch
 * panel, the real Issues list, the real strip provider (on a fake view that acks what it is sent, as a page does) and
 * the real Active Beads and Epics providers (a fake TreeView, and a loop that fetches rows the way VS Code does).
 */

const VIEWS = ['activeBeads', 'dispatch', 'dispatchStrip', 'epics', 'issuesList'];

suite('sling latency (bw-pjwd.5)', function () {
  this.timeout(120000);
  let r: Awaited<ReturnType<typeof rig>> | undefined;
  teardown(async () => {
    r?.dispose();
    r = undefined;
    configureTrace(undefined);
    await closeAll();
  });

  test('AC1: sling latency: one sample names every visible view with its own time; the overall time is the slowest; perceived <= actual; completed is recorded when the session is running', async () => {
    r = await rig();
    r.expandNoEpic();
    await r.command('launchBead')({ id: 'bw-a' });
    await until('the sling sample', () => r!.samples.length === 1);
    const s = r.samples[0];
    assert.strictEqual(s.action, 'beadweaver.launchBead');
    assert.strictEqual(s.class, 'bd write');
    assert.strictEqual(s.outcome, 'ok', JSON.stringify(s));
    assert.strictEqual(s.beadId, 'bw-a');
    assert.deepStrictEqual(s.views.map((v) => v.view).sort(), VIEWS);
    for (const v of s.views) {
      assert.ok(v.actualMs !== undefined && v.perceivedMs !== undefined, `${v.view} has its own time: ${JSON.stringify(v)}`);
      assert.ok(v.perceivedMs! <= v.actualMs!, `${v.view} perceived <= actual`);
    }
    assert.strictEqual(s.marks.actual.shownMs, Math.max(...s.views.map((v) => v.actualMs!)), 'the overall time is the slowest view');
    assert.strictEqual(s.slowestView, s.views.find((v) => v.actualMs === s.marks.actual.shownMs)?.view);
    assert.ok(s.marks.perceived.shownMs! <= s.marks.actual.shownMs!, 'perceived <= actual overall');
    assert.ok(s.marks.actual.completedMs !== undefined, 'the completed mark: a session is running');
    assert.deepStrictEqual(
      s.views.filter((v) => v.view === 'activeBeads' || v.view === 'epics').map((v) => v.arrival),
      ['paint', 'paint'],
      'a visible tree row arrives by its fetch',
    );
    assert.ok(s.views.filter((v) => v.view === 'activeBeads' || v.view === 'epics').every((v) => (v as { proxy?: boolean }).proxy === true));
    assert.strictEqual(s.proxy, true);
  });

  test('AC2: sling latency: Hold and Release hold hold the same', async () => {
    r = await rig();
    r.expandNoEpic();
    for (const [name, n] of [
      ['holdBead', 1],
      ['releaseHoldBead', 2],
    ] as const) {
      await r.command(name)({ id: 'bw-a' });
      await until(`the ${name} sample`, () => r!.samples.length === n);
      const s: LatencySample = r!.samples[n - 1];
      assert.strictEqual(s.action, `beadweaver.${name}`);
      assert.strictEqual(s.class, 'bd write');
      assert.strictEqual(s.outcome, 'ok', JSON.stringify(s));
      // A ready bead is not listed by Active Beads: that tree is not a view of Hold.
      assert.deepStrictEqual(s.views.map((v) => v.view).sort(), VIEWS.filter((v) => v !== 'activeBeads'));
      for (const v of s.views) {
        assert.ok(v.actualMs !== undefined && v.perceivedMs !== undefined && v.perceivedMs <= v.actualMs, `${v.view}: ${JSON.stringify(v)}`);
      }
      assert.strictEqual(s.marks.actual.shownMs, Math.max(...s.views.map((v) => v.actualMs!)));
      assert.ok(s.marks.perceived.shownMs! <= s.marks.actual.shownMs!);
      assert.strictEqual(s.marks.actual.completedMs, undefined, 'only Sling gets a completed mark');
    }
  });

  /** Counts the pages built and the messages posted to each panel (the renders), by trace spans. */
  const renderCounts = (events: TraceEvent[]) => ({
    dispatchBuilds: events.filter((e) => e.cat === 'view' && e.name === 'build dispatch').length,
    issuesBuilds: events.filter((e) => e.cat === 'view' && e.name === 'build issuesList').length,
    dispatchPosts: events.filter((e) => e.cat === 'paint' && e.ph === 'b' && e.args?.panel === 'dispatch' && e.args?.kind === 'post').length,
  });

  test('AC3: sling latency: a Dispatch panel in a background tab arrives at its model; its render count is unchanged by latency', async () => {
    const run = async (latency: boolean) => {
      const events: TraceEvent[] = [];
      configureTrace({ write: (e) => events.push(e) });
      r = await rig({ hideDispatch: true });
      if (!latency) {
        setStateLatency(undefined);
      }
      assert.strictEqual(DispatchPanel.current?.panel.visible, false, 'the Dispatch tab is in the background');
      const before = renderCounts(events);
      await r.command('launchBead')({ id: 'bw-a' });
      if (latency) {
        await until('the sling sample', () => r!.samples.length === 1);
      } else {
        await sleep(1500);
      }
      await sleep(300);
      const counts = renderCounts(events);
      const sample = r.samples[0];
      r.dispose();
      r = undefined;
      configureTrace(undefined);
      await closeAll();
      return { counts: { dispatchBuilds: counts.dispatchBuilds - before.dispatchBuilds, dispatchPosts: counts.dispatchPosts - before.dispatchPosts }, sample };
    };
    const on = await run(true);
    assert.strictEqual(on.sample.views.find((v) => v.view === 'dispatch')?.arrival, 'model', JSON.stringify(on.sample.views));
    assert.ok(on.sample.views.find((v) => v.view === 'dispatch')?.actualMs !== undefined);
    const off = await run(false);
    assert.strictEqual(off.sample, undefined, 'with latency off nothing is recorded');
    assert.deepStrictEqual(on.counts, off.counts, 'the Dispatch panel renders exactly as often with latency on');
  });

  test('AC3: sling latency: a bead whose Issues list row is outside the rendered table arrives at its model; its render count is unchanged by latency', async () => {
    const run = async (latency: boolean) => {
      const events: TraceEvent[] = [];
      configureTrace({ write: (e) => events.push(e) });
      r = await rig({ issues: { exclude: 'bw-a' }, strip: false });
      if (!latency) {
        setStateLatency(undefined);
      }
      assert.strictEqual(IssuesListPanel.current?.hasRow('bw-a'), false);
      const before = renderCounts(events);
      await r.command('launchBead')({ id: 'bw-a' });
      if (latency) {
        await until('the sling sample', () => r!.samples.length === 1);
      } else {
        await sleep(1500);
      }
      await sleep(300);
      const counts = renderCounts(events);
      const sample = r.samples[0];
      r.dispose();
      r = undefined;
      configureTrace(undefined);
      await closeAll();
      return { issuesBuilds: counts.issuesBuilds - before.issuesBuilds, sample };
    };
    const on = await run(true);
    const issues = on.sample.views.find((v) => v.view === 'issuesList');
    assert.strictEqual(issues?.arrival, 'model', JSON.stringify(on.sample.views));
    assert.ok(issues.actualMs !== undefined);
    const off = await run(false);
    assert.strictEqual(on.issuesBuilds, off.issuesBuilds, 'the Issues list renders exactly as often with latency on');
  });

  test('AC4: sling latency: a bd failure writes outcome failed once the failure is shown', async () => {
    const shown: string[] = [];
    const original = vscode.window.showErrorMessage;
    (vscode.window as any).showErrorMessage = (m: string) => (shown.push(m), Promise.resolve(undefined));
    try {
      r = await rig({ backend: new FailingBackend() });
      await r.command('holdBead')({ id: 'bw-a' });
      await until('the failed sample', () => r!.samples.length === 1);
      const s = r.samples[0];
      assert.strictEqual(s.outcome, 'failed');
      assert.ok(s.reason?.includes('bd exited with code 1'), s.reason);
      assert.strictEqual(shown.length, 1, 'the failure was shown');
      assert.ok(s.marks.actual.failedMs !== undefined);
    } finally {
      (vscode.window as any).showErrorMessage = original;
    }
  });

  test('AC4: sling latency: an optimistic state contradicted by the next snapshot writes outcome reverted', async () => {
    r = await rig({ launch: 'nothing' });
    r.expandNoEpic();
    // The launch reports success and changes nothing: the row shows "Starting…" and the snapshot says it is still ready.
    await r.command('launchBead')({ id: 'bw-a' });
    await until('the reverted sample', () => r!.samples.length === 1);
    const s = r.samples[0];
    assert.strictEqual(s.outcome, 'reverted', JSON.stringify(s));
    assert.ok(s.marks.perceived.shownMs !== undefined || s.views.some((v) => v.perceivedMs !== undefined), 'the optimistic content was shown');
    assert.ok(s.marks.actual.contradictedMs !== undefined);
  });

  test('bw-zytd AC2+AC5: three Start sessions in a row each show Starting within 1 s of the press, while the launch is still running', async () => {
    r = await rig({ launchMs: 2500, asActivated: true });
    r.expandNoEpic();
    for (const [i, id] of ['bw-a', 'bw-b', 'bw-c'].entries()) {
      if (i > 0) {
        r.backend.seed(bead(id));
        await r.store.refresh();
      }
      const launching = r.command('startSessionBead')({ id }) as Promise<void>;
      await until(`${id} marked Starting`, () => r!.pending.get(id)?.action === 'sling', 1000);
      await launching;
      await until(`the ${id} sample`, () => r!.samples.length === i + 1);
      const s: LatencySample = r.samples[i];
      assert.strictEqual(s.action, 'beadweaver.startSessionBead');
      assert.strictEqual(s.outcome, 'ok', JSON.stringify(s));
      assert.ok(s.marks.perceived.shownMs! < 1000, JSON.stringify(s.views));
      assert.ok(s.marks.actual.shownMs! < 1000, JSON.stringify(s.views));
      assert.ok(s.elapsedMs >= 2000, 'the sample still lasts the launch, for its phases and completed mark');
    }
  });

  test('bw-zytd AC3: a session that is slow to start is not counted in the Start session time', async () => {
    r = await rig({ startMs: 2500, asActivated: true });
    r.expandNoEpic();
    await r.command('startSessionBead')({ id: 'bw-a' });
    await until('the sample', () => r!.samples.length === 1);
    const s = r.samples[0];
    assert.strictEqual(s.outcome, 'ok', JSON.stringify(s));
    assert.ok(s.marks.actual.shownMs! < 2000, JSON.stringify(s.views));
  });

  test('bw-gyke.3 AC1+AC2: a Start whose write came back is not contradicted by a bd read that began before the click; every view still shows it starting, and the next read confirms it', async () => {
    r = await rig();
    r.expandNoEpic();
    await sleep(100);
    // The store's bd read began before the click and shows bw-a as it was: Ready.
    await r.freezeRead();
    await sleep(5);
    await r.command('launchBead')({ id: 'bw-a' });
    await sleep(600);
    assert.strictEqual(r.samples.length, 0, `the stale read must not end the sample: ${JSON.stringify(r.samples[0])}`);
    assert.strictEqual(r.store.model?.items.find((i) => i.id === 'bw-a')?.state, 'ready', 'the stale read is what the model holds');
    assert.strictEqual(r.pending.get('bw-a')?.action, 'sling', 'the bead is still shown as Starting, not as Ready');
    // The next read began after the write and holds the bead running: that one confirms it.
    r.thawRead();
    await r.store.refresh();
    await until('the sling sample', () => r!.samples.length === 1);
    assert.strictEqual(r.samples[0].outcome, 'ok', JSON.stringify(r.samples[0]));
    assert.strictEqual(r.pending.get('bw-a'), undefined);
  });
});
