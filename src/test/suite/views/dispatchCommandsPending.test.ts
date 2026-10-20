import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchActions } from '../../../dispatch/actions';
import { ConnectResult, LaunchResult, OutputTarget, RelaunchResult, ResumeResult, SlingContext, StopBeadResult, TakeoverResult } from '../../../dispatch/launcher';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { PendingActions } from '../../../dispatch/pendingActions';
import { DispatchStore } from '../../../dispatch/store';
import { CommandDeps, registerDispatchCommands } from '../../../views/dispatchCommands';
import { DecisionPanel } from '../../../views/decisionPanel';
import { bead } from '../dispatch/model/fixture';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/**
 * bw-tjvp: Merge, Verify now and retry generalize bw-xuhh's pending mark past sling. This file covers that
 * generalisation (AC3, AC5, AC6) at the command layer, reusing the same captured-command harness pattern as
 * `dispatchCommands.test.ts`'s own "pending sling" suite (left untouched there) rather than editing it.
 */

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 5, gateLabels: [], staleAfterDays: 5 };

function stub<K extends keyof typeof vscode.window>(key: K, fn: (typeof vscode.window)[K]): () => void {
  const original = vscode.window[key];
  (vscode.window as any)[key] = fn;
  return () => {
    (vscode.window as any)[key] = original;
  };
}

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

class FakeLauncher {
  /** When set, `relaunch` awaits it before resolving -- lets a test hold Retry open to observe its pending mark. */
  relaunchGate: (() => Promise<void>) | undefined;
  async launch(): Promise<LaunchResult> {
    return { launched: true };
  }
  async relaunch(): Promise<RelaunchResult> {
    await this.relaunchGate?.();
    return { launched: true };
  }
  async resume(): Promise<ResumeResult> {
    return { resumed: true };
  }
  async outputTarget(): Promise<OutputTarget> {
    return { ok: true, session: 's', cwd: '/wt' };
  }
  async connect(): Promise<ConnectResult> {
    return { connected: true };
  }
  async takeover(): Promise<TakeoverResult> {
    return { tookOver: true };
  }
  async stop(): Promise<StopBeadResult> {
    return { stopped: true };
  }
}

/** `addLabel` never resolves for one chosen id: `DispatchActions.merge` calls it (after its read-back checks)
 * right before queuing, so this is the stub the AC3 "never resolves" test needs -- nothing past it ever runs. */
class HangingAddLabelBackend extends FakeIssueBackend {
  constructor(private readonly hangOn: string) {
    super();
  }
  async addLabel(id: string, label: string): Promise<void> {
    if (id === this.hangOn) {
      return new Promise<void>(() => undefined);
    }
    return super.addLabel(id, label);
  }
}

async function harness(issues: Issue[], opts: { backend?: FakeIssueBackend; verify?: () => Promise<void> } = {}) {
  const backend = opts.backend ?? new FakeIssueBackend();
  for (const i of issues) {
    backend.seed(i);
  }
  // Reads the fake backend's own live state (not the original `issues` array), so a command's writes (e.g.
  // Merge's `addLabel`) are visible to the next `store.refresh()` -- needed for AC4's resolve-on-model-change.
  const store = new DispatchStore(
    { get: () => backend.list(), onDidChange: () => ({ dispose: () => undefined }) },
    { liveSessions: () => [], onDidChange: () => undefined },
    () => PREFS,
    undefined,
    undefined,
    undefined,
    undefined,
    () => new Set(issues.filter((i) => (i.labels ?? []).some((l) => l === 'dispatch-running')).map((i) => i.id)),
  );
  await store.refresh();
  const launcher = new FakeLauncher();
  const actions = new DispatchActions({
    launcher,
    backend,
    ui: { chooseSetAside: async () => undefined },
    model: () => store.model,
    verify: opts.verify ?? (async () => undefined),
    refresh: () => undefined,
    epicBaseline: () => new Map(),
  });
  const pending = new PendingActions();
  let refreshes = 0;
  const deps: CommandDeps = {
    store,
    actions,
    showOnGraph: () => undefined,
    reveal: async () => true,
    revealEpic: async () => true,
    refresh: () => void refreshes++,
    approve: async () => ({ ok: true }),
    openDiff: async () => ({ ok: true }),
    showReview: async () => undefined,
    openDecision: (id) => void DecisionPanel.show(id, { backend, actions, confirmMerge: async () => true, report: () => undefined, pending }, new vscode.EventEmitter<void>().event),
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
  return { store, pending, launcher, refreshes: () => refreshes, commands, run: capture.handler };
}

const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));

suite('registerDispatchCommands: pending actions generalized past sling (bw-tjvp)', () => {
  test('AC3: mergeBead marks the bead pending the instant it runs, before the stub it calls ever resolves', async () => {
    const backend = new HangingAddLabelBackend('bw-m');
    const h = await harness([bead('bw-m', { labels: ['dispatch-needs-merge'] })], { backend });
    void h.run('beadweaver.mergeBead')('bw-m'); // never awaited: addLabel hangs forever
    await sleep();
    assert.ok(h.pending.has('bw-m'), 'the mark is visible without the merge ever completing');
    assert.strictEqual(h.pending.get('bw-m')?.action, 'merge');
  });

  test('AC5: a second rapid Merge for the same bead is dropped by the registry, not sent to DispatchActions a second time', async () => {
    const backend = new HangingAddLabelBackend('bw-m');
    const h = await harness([bead('bw-m', { labels: ['dispatch-needs-merge'] })], { backend });
    let warnings = 0;
    const restore = stub('showWarningMessage', (async () => {
      warnings++;
      return undefined;
    }) as any);
    try {
      const mergeBead = h.run('beadweaver.mergeBead');
      void mergeBead('bw-m');
      await sleep();
      await mergeBead('bw-m'); // dropped: resolves on its own, no second warning
    } finally {
      restore();
    }
    assert.strictEqual(warnings, 0, 'a dropped duplicate shows no "Not merged" warning');
  });

  test('AC6: Merge refused by DispatchActions clears the pending mark at once and records the reason inline', async () => {
    const h = await harness([bead('bw-m', { labels: [] })]); // no dispatch-needs-merge: merge refuses
    const restore = stub('showWarningMessage', (async () => undefined) as any);
    try {
      await h.run('beadweaver.mergeBead')('bw-m');
    } finally {
      restore();
    }
    assert.strictEqual(h.pending.has('bw-m'), false, 'cleared right away -- a refusal is not waiting for a model change');
    assert.match(h.pending.failureFor('bw-m') ?? '', /not ready to merge/);
  });

  test('AC4: a merge that succeeds leaves the mark pending until the model shows the bead left awaiting-merge', async () => {
    const h = await harness([bead('bw-m', { labels: ['dispatch-needs-merge'] })]);
    await h.run('beadweaver.mergeBead')('bw-m');
    assert.ok(h.pending.has('bw-m'), 'still pending: the command itself never clears a success');
    await h.store.refresh(); // picks up Merge's own addLabel/removeLabel writes on the fake backend
    h.pending.resolveAgainst((id) => h.store.model?.items.find((i) => i.id === id)?.state);
    assert.strictEqual(h.pending.has('bw-m'), false, 'the store already shows it left awaiting-merge (now dispatch-merging)');
  });

  test('AC3/AC5: verifyNowBead marks the bead pending the instant it runs, and a second rapid call is dropped', async () => {
    let release: (() => void) | undefined;
    const h = await harness([bead('bw-v', { status: 'in_progress', labels: ['dispatch-running'] })], {
      verify: () => new Promise((r) => (release = r)),
    });
    const verifyNowBead = h.run('beadweaver.verifyNowBead');
    const first = verifyNowBead('bw-v');
    await sleep();
    assert.ok(h.pending.has('bw-v'), 'marked pending before the verify step settles');
    assert.strictEqual(h.pending.get('bw-v')?.action, 'verify');
    await verifyNowBead('bw-v'); // dropped: already pending
    release?.();
    await first;
  });

  test('AC3: Merge… (the decision screen) marks the bead pending the instant its Merge button fires', async () => {
    const backend = new HangingAddLabelBackend('bw-m');
    const h = await harness([bead('bw-m', { labels: ['dispatch-needs-merge'] })], { backend });
    await h.run('beadweaver.mergeReviewBead')('bw-m');
    const panel = DecisionPanel.of('bw-m')!;
    try {
      void panel.handleMessage({ type: 'merge' });
      await sleep();
      assert.ok(h.pending.has('bw-m'));
      assert.strictEqual(h.pending.get('bw-m')?.action, 'merge');
    } finally {
      panel.panel.dispose();
    }
  });

  test('AC3: retry (the decision screen, on a Failed bead) marks the bead pending the instant its button fires', async () => {
    const h = await harness([bead('bw-f', { labels: ['dispatch-failed'] })]);
    let release: (() => void) | undefined;
    h.launcher.relaunchGate = () => new Promise((r) => (release = r));
    await h.run('beadweaver.viewDecisionBead')('bw-f');
    const panel = DecisionPanel.of('bw-f')!;
    try {
      const p = panel.handleMessage({ type: 'retry' });
      await sleep();
      assert.ok(h.pending.has('bw-f'), 'marked pending before the launcher\'s own relaunch call resolves');
      assert.strictEqual(h.pending.get('bw-f')?.action, 'retry');
      release?.();
      await p;
    } finally {
      panel.panel.dispose();
    }
  });
});
