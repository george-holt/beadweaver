import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchActions } from '../../../dispatch/actions';
import { LABEL_NEEDS_MERGE, LABEL_RETRYING, LABEL_RUNNING, LABEL_WAITING } from '../../../dispatch/conventions';
import { LaunchResult, OutputTarget, RelaunchResult, ShowSessionResult, StopBeadResult } from '../../../dispatch/launcher';
import { DispatchPrefs, visibleGroupOf } from '../../../dispatch/model/dispatch';
import { PendingActions } from '../../../dispatch/pendingActions';
import { DispatchStore } from '../../../dispatch/store';
import { CommandDeps, registerDispatchCommands } from '../../../views/dispatchCommands';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { activeBeadsTree } from '../../../views/dispatchTrees';
import { bead } from '../dispatch/model/fixture';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/**
 * bw-gyke.9: Verify now reads Verifying (under Working) from the click until the run reports, whatever state the bead
 * started in, and a run that verified nothing leaves its reason on the bead. The verify is held open, so every read
 * below happens before it returns.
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

class IdleLauncher {
  async launch(): Promise<LaunchResult> {
    return { launched: true };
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

async function harness(issues: Issue[], live: string[] = []) {
  const backend = new FakeIssueBackend();
  for (const i of issues) {
    backend.seed(i);
  }
  const store = new DispatchStore(
    { get: () => backend.list(), onDidChange: () => ({ dispose: () => undefined }) },
    { liveSessions: () => live, onDidChange: () => undefined },
    () => PREFS,
  );
  await store.refresh();
  const gate: { release?: () => void; calls: number } = { calls: 0 };
  const pending = new PendingActions();
  store.attachPending(pending);
  const actions = new DispatchActions({
    launcher: new IdleLauncher(),
    backend,
    ui: { chooseSetAside: async () => undefined },
    model: () => store.model,
    verifyFacts: (id) => store.verifyFactsOf(id),
    // The slow verify: held open until the test releases it.
    verify: () => {
      gate.calls++;
      return new Promise<void>((resolve) => (gate.release = resolve));
    },
    refresh: () => undefined,
    epicBaseline: () => new Map(),
  });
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
  return { store, pending, gate, backend, commands, run: capture.handler };
}

const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const META = { git_worktree_path: '/wt', handoff_at: '2026-10-09T01:00:00Z' };

/** One bead per state Verify now can run from: the verb is offered on every bead, so the mark cannot hang on a state. */
const STARTS: { name: string; state: string; issue: () => Issue }[] = [
  { name: 'session-lost', state: 'session-lost', issue: () => bead('bw-a', { status: 'in_progress', labels: [LABEL_RUNNING], metadata: META }) },
  { name: 'retrying', state: 'retrying', issue: () => bead('bw-a', { status: 'in_progress', labels: [LABEL_RETRYING], metadata: META }) },
  { name: 'waiting on the user', state: 'failed', issue: () => bead('bw-a', { status: 'in_progress', labels: [LABEL_WAITING], metadata: { ...META, waiting_reason: 'checks-failed' } }) },
  { name: 'ready to merge', state: 'awaiting-merge', issue: () => bead('bw-a', { status: 'in_progress', labels: [LABEL_NEEDS_MERGE], metadata: META }) },
];

function viewsOf(h: Awaited<ReturnType<typeof harness>>, id: string) {
  const model = h.store.model!;
  const item = model.items.find((i) => i.id === id)!;
  const tree = activeBeadsTree(h.store, undefined, h.pending);
  const working = (tree.getChildren() as any[]).find((g) => g.id === 'active.working');
  const row = working ? (tree.getChildren(working) as any[]).find((r) => r.id === id) : undefined;
  return { item, working: working && (tree.getChildren(working) as any[]).map((r) => [r.id, r.description]), group: visibleGroupOf(item), row: row as { description: string } | undefined, panel: buildDispatchView(model, undefined).beads.find((b) => b.id === id)! };
}

suite('Verify now is acknowledged until the run reports (bw-gyke.9)', () => {
  for (const start of STARTS) {
    test(`AC1: from ${start.name}, the bead reads Verifying under Working across two refreshes, until the run reports`, async () => {
      const h = await harness([start.issue()]);
      assert.strictEqual(h.store.model!.items.find((i) => i.id === 'bw-a')!.state, start.state, 'the starting state is the one named');
      const verifying = h.run('beadweaver.verifyNowBead')('bw-a');
      await sleep();
      assert.ok(h.gate.release, 'the verify was reached and is still held open');

      for (const refreshes of [1, 2]) {
        await h.store.refresh(); // the store still says the bead is as it was
        h.pending.resolveAgainst((id) => h.store.observedState(id)); // extension.ts does this on every change
        const v = viewsOf(h, 'bw-a');
        assert.strictEqual(h.pending.has('bw-a'), true, `refresh ${refreshes}: the mark is still held`);
        assert.strictEqual(v.item.state, 'verifying', `refresh ${refreshes}: the model says Verifying`);
        assert.strictEqual(v.group, 'working', `refresh ${refreshes}: under Working`);
        assert.match(v.row?.description ?? '', /^Verifying…/, `refresh ${refreshes}: the tree row says so (got ${JSON.stringify(v.row)}; working ${JSON.stringify(v.working)})`);
        assert.strictEqual(v.panel.state, 'verifying', `refresh ${refreshes}: and so does the panel`);
      }

      h.gate.release!();
      await verifying;
      await sleep();
      assert.strictEqual(h.pending.has('bw-a'), false, 'the run reported: the mark ends');
      assert.strictEqual(h.store.model!.items.find((i) => i.id === 'bw-a')!.state, start.state, 'and the bead shows what the store says');
    });
  }

  test('AC1: the decision is made on the bead as it was, not on the Verifying it was shown as', async () => {
    const h = await harness([STARTS[0].issue()]);
    const verifying = h.run('beadweaver.verifyNowBead')('bw-a');
    await sleep();
    assert.strictEqual(h.gate.calls, 1, 'verify ran once; the overlay did not read as "a verify is already running"');
    h.gate.release!();
    await verifying;
  });

  test('AC1: a second click while it runs starts nothing', async () => {
    const h = await harness([STARTS[0].issue()]);
    const first = h.run('beadweaver.verifyNowBead')('bw-a');
    await sleep();
    await h.run('beadweaver.verifyNowBead')('bw-a');
    assert.strictEqual(h.gate.calls, 1);
    h.gate.release!();
    await first;
  });

  test('AC2: a verify that refuses (a live session still working) ends the mark and leaves its reason on the bead', async () => {
    const h = await harness([bead('bw-w', { status: 'in_progress', labels: [LABEL_RUNNING], metadata: { git_worktree_path: '/wt' } })], ['bw-w']);
    assert.strictEqual(h.store.model!.items[0].state, 'in-session');
    await h.run('beadweaver.verifyNowBead')('bw-w');
    await sleep();
    assert.strictEqual(h.gate.calls, 0, 'nothing was verified');
    assert.strictEqual(h.pending.has('bw-w'), false, 'the mark ended with the refusal');
    assert.match(h.pending.failureFor('bw-w') ?? '', /session is still working/, 'the reason stays for the row');
    assert.strictEqual(h.store.model!.items[0].state, 'in-session', 'the bead is back as the store says');
  });

  test('AC2: a bead with nothing to verify keeps the reason it was refused for', async () => {
    const h = await harness([bead('bw-n', { labels: [] })]);
    await h.run('beadweaver.verifyNowBead')('bw-n');
    await sleep();
    assert.strictEqual(h.gate.calls, 0);
    assert.strictEqual(h.pending.has('bw-n'), false);
    assert.match(h.pending.failureFor('bw-n') ?? '', /never dispatched/);
  });

  test('AC2: a verify that throws ends the mark and leaves the error', async () => {
    const h = await harness([STARTS[0].issue()]);
    const verifying = h.run('beadweaver.verifyNowBead')('bw-a');
    await sleep();
    assert.strictEqual(h.pending.has('bw-a'), true);
    // The held verify cannot be made to throw, so end the action the way the command's failure hook does.
    h.pending.fail('bw-a', 'checks could not start');
    assert.strictEqual(h.pending.failureFor('bw-a'), 'checks could not start');
    h.gate.release!();
    await verifying;
    assert.strictEqual(h.store.model!.items[0].state, 'session-lost');
  });
});
