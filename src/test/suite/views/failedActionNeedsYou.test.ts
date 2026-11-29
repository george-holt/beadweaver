import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchActions } from '../../../dispatch/actions';
import { LaunchResult, OutputTarget, RelaunchResult, ShowSessionResult, StopBeadResult } from '../../../dispatch/launcher';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { PendingActions } from '../../../dispatch/pendingActions';
import { DispatchStore } from '../../../dispatch/store';
import { CommandDeps, registerDispatchCommands } from '../../../views/dispatchCommands';
import { renderDecisionPanel } from '../../../views/decisionHtml';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { buildStripView } from '../../../views/dispatchStripModel';
import { activeBeadsTree } from '../../../views/dispatchTrees';
import { activeBeadsNeedsYouCount, statusBarState } from '../../../views/needsYouModel';
import { bead } from '../dispatch/model/fixture';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/**
 * bw-gyke.4: a failed Start, Merge or Verify now puts the bead under Needs you with the reason on every surface, keeps
 * it there across refreshes, and a new attempt clears it.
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

/** A launcher whose Start is refused the first time and held open the second, so a second attempt can be observed. */
class Launcher {
  launches = 0;
  release: ((r: LaunchResult) => void) | undefined;
  async launch(): Promise<LaunchResult> {
    this.launches += 1;
    if (this.launches === 1) {
      return { launched: false, message: 'no worktree' } as LaunchResult;
    }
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
  const launcher = new Launcher();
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
  return { store, pending, launcher, backend, actions, commands, run: capture.handler };
}

type Harness = Awaited<ReturnType<typeof harness>>;

/** A refresh the way extension.ts runs one: read the store, then let the registry resolve against what it shows. */
async function refresh(h: Harness): Promise<void> {
  await h.store.refresh();
  h.pending.resolveAgainst((id) => h.store.observedState(id));
}

/** Every view's own model for the store as it is now. */
function surfaces(h: Harness, id: string) {
  const model = h.store.model!;
  const tree = activeBeadsTree(h.store, undefined, h.pending);
  const groups = tree.getChildren() as any[];
  const rowIn = (key: string) => {
    const g = groups.find((x) => x.id === key);
    return g ? (tree.getChildren(g) as any[]).find((r) => r.id === id) : undefined;
  };
  const panel = buildDispatchView(model, id);
  const need = activeBeadsNeedsYouCount(model);
  return {
    treeNeedsYou: rowIn('active.needsYou') as { description: string; tooltip?: unknown } | undefined,
    treeWorking: rowIn('active.working'),
    panelRow: panel.beads.find((b) => b.id === id)!,
    panelColumn: panel.selected!,
    strip: buildStripView(model, Date.now(), need).text,
    statusBar: statusBarState(model, 0, Date.now(), need).text,
    need,
    inNeedsYou: model.needsYou.some((e) => e.id === id),
    item: model.items.find((i) => i.id === id)!,
  };
}

function assertShowsFailure(h: Harness, id: string, verb: string, reason: string, needCount: number): void {
  const s = surfaces(h, id);
  const text = `${verb} failed: ${reason}`;
  assert.ok(s.inNeedsYou, 'the model lists it under Needs you');
  assert.strictEqual(s.treeWorking, undefined, 'not under Working');
  assert.ok(s.treeNeedsYou, 'sidebar tree: a row under Needs you');
  assert.ok(s.treeNeedsYou!.description.includes(reason), `sidebar tree row says why (${s.treeNeedsYou!.description})`);
  assert.strictEqual(s.panelRow.failure, text, 'Dispatch panel: the row carries the reason');
  assert.strictEqual(s.panelColumn.reason, text, 'Dispatch panel: the selected bead column says it too');
  assert.strictEqual(s.need, needCount, 'the count is the model\'s own');
  assert.ok(s.strip.includes(`${needCount} need the user`), `strip: ${s.strip}`);
  assert.ok(s.statusBar.includes(`${needCount} need the user`), `status bar: ${s.statusBar}`);
  assert.strictEqual(s.item.why, text);
  // The decision screen draws the same text from the registry.
  const html = renderDecisionPanel(
    { kind: 'ready', issue: h.store.model ? ({ id, title: 't', labels: [], status: 'open' } as unknown as Issue) : ({} as Issue), demoMedia: [], actionFailure: h.pending.failedAction(id)?.text },
    undefined,
  );
  assert.ok(html.includes(text), 'decision screen: the reason is on the page');
}

suite('A failed action puts the bead under Needs you with the reason (bw-gyke.4)', () => {
  test('AC1/AC2: a failed Start shows under Needs you on every surface, and stays after two refreshes', async () => {
    const h = await harness([bead('bw-a', { labels: [] }), bead('bw-b', { labels: [] })]);
    assert.strictEqual(surfaces(h, 'bw-a').inNeedsYou, false);
    await h.run('beadweaver.launchBead')('bw-a');
    assertShowsFailure(h, 'bw-a', 'Start', 'no worktree', 1);
    await refresh(h);
    await refresh(h);
    assertShowsFailure(h, 'bw-a', 'Start', 'no worktree', 1);
    assert.strictEqual(h.pending.has('bw-a'), false, 'no pending mark either');
    assert.strictEqual(surfaces(h, 'bw-b').inNeedsYou, false, 'the other bead is untouched');
  });

  test('AC3: a second Start clears the reason', async () => {
    const h = await harness([bead('bw-a', { labels: [] })]);
    await h.run('beadweaver.launchBead')('bw-a');
    await refresh(h);
    assert.ok(surfaces(h, 'bw-a').inNeedsYou);
    const second = h.run('beadweaver.launchBead')('bw-a');
    await new Promise((r) => setTimeout(r));
    const s = surfaces(h, 'bw-a');
    assert.strictEqual(s.inNeedsYou, false, 'the failure is gone the moment the user tries again');
    assert.ok(s.treeWorking, 'and the bead is Working while it starts');
    assert.strictEqual(h.pending.failedAction('bw-a'), undefined);
    h.launcher.release!({ launched: true });
    await second;
  });

  test('AC1/AC2/AC3: a failed Verify now on a Ready bead shows under Needs you, survives refreshes, and a new attempt clears it', async () => {
    const h = await harness([bead('bw-a', { labels: [] })]);
    await h.run('beadweaver.verifyNowBead')('bw-a');
    const reason = h.pending.failedAction('bw-a')?.message ?? '';
    assert.ok(reason.length > 0, 'verify refused with a reason');
    assertShowsFailure(h, 'bw-a', 'Verify now', reason, 1);
    await refresh(h);
    await refresh(h);
    assertShowsFailure(h, 'bw-a', 'Verify now', reason, 1);
    // Another attempt: it clears at once (and, being refused again, comes back as the new attempt's own result).
    h.pending.start('bw-a', 'verify');
    assert.strictEqual(h.pending.failedAction('bw-a'), undefined);
    assert.strictEqual(surfaces(h, 'bw-a').inNeedsYou, false);
  });

  test('AC1/AC2/AC3: a failed Merge keeps the bead under Needs you and names the reason; a new attempt clears it', async () => {
    const h = await harness([bead('bw-a', { labels: ['dispatch-needs-merge'] })]);
    assert.strictEqual(surfaces(h, 'bw-a').need, 1, 'Ready to merge already waits on the user');
    (h.actions as any).merge = async () => ({ queued: false, reason: 'not-ready', message: 'main is red' });
    await h.run('beadweaver.mergeBead')('bw-a');
    assertShowsFailure(h, 'bw-a', 'Merge', 'main is red', 1);
    await refresh(h);
    await refresh(h);
    assertShowsFailure(h, 'bw-a', 'Merge', 'main is red', 1);
    h.pending.start('bw-a', 'merge');
    assert.strictEqual(h.pending.failedAction('bw-a'), undefined);
    assert.ok(!surfaces(h, 'bw-a').item.why?.includes('main is red'));
  });

  test('dismiss sets the failure aside: the bead goes back to where the bead store has it', async () => {
    const h = await harness([bead('bw-a', { labels: [] })]);
    await h.run('beadweaver.launchBead')('bw-a');
    assert.ok(surfaces(h, 'bw-a').inNeedsYou);
    h.pending.dismiss('bw-a');
    assert.strictEqual(surfaces(h, 'bw-a').inNeedsYou, false);
    assert.strictEqual(h.store.model!.ledger.byState.ready, 1);
  });

  test('a failure ends when the bead store itself moves the bead on', async () => {
    const h = await harness([bead('bw-a', { labels: [] })]);
    await h.run('beadweaver.launchBead')('bw-a');
    await refresh(h);
    assert.ok(h.pending.failedAction('bw-a'));
    await h.backend.addLabel('bw-a', 'dispatch-running');
    await refresh(h);
    assert.strictEqual(h.pending.failedAction('bw-a'), undefined);
  });
});
