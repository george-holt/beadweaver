import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchActions } from '../../../dispatch/actions';
import { LaunchResult, OutputTarget, RelaunchResult, ShowSessionResult, StopBeadResult } from '../../../dispatch/launcher';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { PendingActions } from '../../../dispatch/pendingActions';
import { DispatchStore } from '../../../dispatch/store';
import { CommandDeps, registerDispatchCommands } from '../../../views/dispatchCommands';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { buildStripView } from '../../../views/dispatchStripModel';
import { activeBeadsTree } from '../../../views/dispatchTrees';
import { activeBeadsNeedsYouCount, statusBarState } from '../../../views/needsYouModel';
import { bead } from '../dispatch/model/fixture';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/**
 * bw-gyke.1: a click on Start moves the bead to Working, worded Starting, on every surface at once, with the
 * counts following. The launcher is held open, so every read below happens before it returns.
 */

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 5, gateLabels: [], staleAfterDays: 5 };

function captureCommands(): { handler(id: string): (...args: any[]) => unknown; restore(): void } {
  const handlers = new Map<string, (...args: any[]) => unknown>();
  const original = vscode.commands.registerCommand;
  (vscode.commands as any).registerCommand = (id: string, fn: (...args: any[]) => unknown) => {
    handlers.set(id, fn);
    return { dispose: () => handlers.delete(id) };
  };
  return {
    handler: (id) => {
      const fn = handlers.get(id);
      assert.ok(fn, `no command handler captured for ${id}`);
      return fn!;
    },
    restore: () => {
      (vscode.commands as any).registerCommand = original;
    },
  };
}

/** A launcher whose `launch` waits for the test: the slow Start (7 s median, 44 s at p95) in miniature. */
class SlowLauncher {
  release: ((r: LaunchResult) => void) | undefined;
  async launch(): Promise<LaunchResult> {
    return new Promise<LaunchResult>((resolve) => (this.release = resolve));
  }
  async relaunch(): Promise<RelaunchResult> {
    return { launched: true };
  }
  async showSession(): Promise<ShowSessionResult> {
    return { shown: true, resumed: false };
  }
  async outputTarget(): Promise<OutputTarget> {
    return { ok: true, session: 's', cwd: '/wt' };
  }
  async stop(): Promise<StopBeadResult> {
    return { stopped: true };
  }
}

async function harness(issues: Issue[]) {
  const backend = new FakeIssueBackend();
  for (const i of issues) {
    backend.seed(i);
  }
  const store = new DispatchStore(
    { get: () => backend.list(), onDidChange: () => ({ dispose: () => undefined }) },
    { liveSessions: () => [], onDidChange: () => undefined },
    () => PREFS,
  );
  await store.refresh();
  const launcher = new SlowLauncher();
  const actions = new DispatchActions({
    launcher,
    backend,
    ui: { chooseSetAside: async () => undefined },
    model: () => store.model,
    verify: async () => undefined,
    refresh: () => undefined,
    epicBaseline: () => new Map(),
  });
  const pending = new PendingActions();
  store.attachPending(pending);
  const deps: CommandDeps = {
    store,
    actions,
    showOnGraph: () => undefined,
    reveal: async () => true,
    revealEpic: async () => true,
    refresh: () => undefined,
    openDiff: async () => ({ ok: true }),
    showReview: async () => undefined,
    openDecision: () => undefined,
    openOutput: async () => undefined,
    copy: async () => undefined,
    readClipboard: async () => '',
    peek: () => undefined,
    spotlight: () => undefined,
    openSlingPreview: async () => undefined,
    pending,
  };
  const capture = captureCommands();
  let commands: vscode.Disposable[];
  try {
    commands = registerDispatchCommands(deps);
  } finally {
    capture.restore();
  }
  return { store, pending, launcher, backend, commands, run: capture.handler };
}

const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** The four views' own models for the store as it is now: the counts each would put on screen. */
function surfaces(h: Awaited<ReturnType<typeof harness>>, id: string) {
  const model = h.store.model!;
  const tree = activeBeadsTree(h.store, undefined, h.pending);
  const groups = tree.getChildren() as any[];
  const group = (key: string) => groups.find((g) => g.id === key);
  const rowIn = (key: string) => (tree.getChildren(group(key)) as any[]).find((r) => r.id === id);
  const panel = buildDispatchView(model, undefined);
  const strip = buildStripView(model, Date.now(), activeBeadsNeedsYouCount(model));
  const need = activeBeadsNeedsYouCount(model);
  return {
    treeWorking: rowIn('active.working') as { description: string } | undefined,
    treeNeedsYou: rowIn('active.needsYou'),
    treeWorkingLabel: group('active.working').label as string,
    panelRow: panel.beads.find((b) => b.id === id)!,
    panelBar: Object.fromEntries(panel.stateBar.map((s) => [s.group, s.count])),
    stripText: strip.text,
    stripBar: Object.fromEntries(strip.stateBar.map((s) => [s.group, s.count])),
    statusBar: statusBarState(model, 0, Date.now(), need).text,
    ready: model.ledger.byState.ready,
    slotsUsed: model.ledger.slotsUsed,
  };
}

suite('Start is acknowledged at once on every surface (bw-gyke.1)', () => {
  const ISSUES = () => [bead('bw-a', { labels: [] }), bead('bw-b', { labels: [] })];

  test('AC1: before the launcher returns, the tree, strip, status bar and panel show the bead in Working as Starting, and none counts it Ready', async () => {
    const h = await harness(ISSUES());
    const before = surfaces(h, 'bw-a');
    assert.strictEqual(before.ready, 2);
    const started = Date.now();
    const launching = h.run('beadweaver.launchBead')('bw-a');
    await sleep();
    assert.ok(h.launcher.release, 'the launcher was reached and is still held open');
    const after = surfaces(h, 'bw-a');
    assert.ok(Date.now() - started < 100 + 50, 'read within the 100 ms budget (plus the test\'s own tick)');

    assert.match(after.treeWorking?.description ?? '', /^Starting…/, 'sidebar tree: a Starting row under Working');
    assert.strictEqual(after.treeNeedsYou, undefined);
    assert.match(after.treeWorkingLabel, /\(1\)/);
    assert.strictEqual(after.panelRow.state, 'in-session', 'Dispatch panel: the row is in Working');
    assert.strictEqual(after.panelRow.starting, true, 'and flagged Starting for the page');
    assert.strictEqual(after.ready, 1, 'the model no longer counts it Ready');
    assert.match(after.stripText, /^1 running · 0 need the user · 1 ready$/, 'sidebar strip');
    assert.match(after.statusBar, /0 need the user/, 'status bar');
    assert.strictEqual(after.slotsUsed, 1);

    h.launcher.release!({ launched: true });
    await launching;
  });

  test('AC2: the strip, status bar and state bar counts agree with the group the bead is shown in while it starts', async () => {
    const h = await harness(ISSUES());
    const launching = h.run('beadweaver.launchBead')('bw-a');
    await sleep();
    const s = surfaces(h, 'bw-a');
    assert.strictEqual(s.panelBar.ready, 1);
    assert.strictEqual(s.stripBar.ready, s.panelBar.ready, 'strip bar = panel bar');
    assert.strictEqual(s.panelBar.system, 1, 'the started bead is in the system (working) segment');
    assert.strictEqual(s.stripBar.system, s.panelBar.system);
    assert.ok(s.stripText.startsWith(`${s.slotsUsed} running`), 'strip text running count = slots used = bar');
    assert.ok(s.stripText.endsWith(`${s.ready} ready`), 'strip text ready count = model ready count = bar');
    h.launcher.release!({ launched: true });
    await launching;
  });

  test('a refused Start ends the Working overlay; the bead then waits on the user with the reason (bw-gyke.4)', async () => {
    const h = await harness(ISSUES());
    const launching = h.run('beadweaver.launchBead')('bw-a');
    await sleep();
    assert.strictEqual(h.store.model!.ledger.byState.ready, 1);
    h.launcher.release!({ launched: false, message: 'no worktree' } as LaunchResult);
    await launching;
    await sleep();
    assert.strictEqual(h.pending.has('bw-a'), false);
    assert.strictEqual(h.store.model!.ledger.byState.ready, 1, 'not Ready: the failure is the user\'s move again');
    assert.ok(h.store.model!.needsYou.some((e) => e.id === 'bw-a'));
    assert.strictEqual(h.store.model!.ledger.slotsUsed, 0, 'and it holds no slot');
  });

  test('a bd read that began before the click does not end the pending state', async () => {
    const h = await harness(ISSUES());
    const launching = h.run('beadweaver.launchBead')('bw-a');
    await sleep();
    await h.store.refresh(); // the store still says no dispatch-running label
    h.pending.resolveAgainst((id) => h.store.observedState(id));
    assert.strictEqual(h.pending.has('bw-a'), true);
    assert.strictEqual(h.store.model!.ledger.byState.ready, 1);
    h.launcher.release!({ launched: true });
    await launching;
  });
});
