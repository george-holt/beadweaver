import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchActions } from '../../../dispatch/actions';
import { LaunchResult, OutputTarget, RelaunchResult, ShowSessionResult, SlingContext, StopBeadResult } from '../../../dispatch/launcher';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { CommandDeps, registerDispatchCommands } from '../../../views/dispatchCommands';
import { DecisionPanel } from '../../../views/decisionPanel';
import { bead } from '../dispatch/model/fixture';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 5, gateLabels: [], staleAfterDays: 5 };

/** Stands in for `vscode.window.<fn>` for the span of one test; always restores it, even on failure. */
function stub<K extends keyof typeof vscode.window>(key: K, fn: (typeof vscode.window)[K]): () => void {
  const original = vscode.window[key];
  (vscode.window as any)[key] = fn;
  return () => {
    (vscode.window as any)[key] = original;
  };
}

/**
 * The real extension is already activated in this test host and owns every `beadweaver.*` command id, so
 * `registerDispatchCommands` cannot be called through the live registry a second time. Stands in for
 * `vscode.commands.registerCommand` for the span of one test, capturing each handler by id instead of truly
 * registering it, so a test can call it directly without touching the global command registry at all.
 */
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
  calls: string[] = [];
  /** When set, `launch` awaits it before resolving -- lets a test hold a launch open to race a second attempt. */
  gate: (() => Promise<void>) | undefined;
  /** When set, `launch` awaits it before reporting its first phase -- the store check, eligibility and worktree steps held open (bw-augu). */
  beforeFirstPhase: (() => Promise<void>) | undefined;
  launchResult: LaunchResult = { launched: true };
  async launch(id: string, _ctx: SlingContext = {}, onProgress?: (phase: string) => void): Promise<LaunchResult> {
    this.calls.push(id);
    await this.beforeFirstPhase?.();
    onProgress?.(`phase ${id}`);
    await this.gate?.();
    return this.launchResult;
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

async function harness(issues: Issue[], opts: { verbLog?: CommandDeps['verbLog']; load?: boolean; recentFocus?: CommandDeps['recentFocus']; surface?: CommandDeps['surface'] } = {}) {
  const store = new DispatchStore(
    { get: async () => issues, onDidChange: () => ({ dispose: () => undefined }) },
    { liveSessions: () => [], onDidChange: () => undefined },
    () => PREFS,
  );
  if (opts.load !== false) {
    await store.refresh();
  }
  const backend = new FakeIssueBackend();
  for (const i of issues) {
    backend.seed(i);
  }
  const launcher = new FakeLauncher();
  const actions = new DispatchActions({
    launcher,
    backend,
    ui: { chooseSetAside: async () => undefined },
    model: () => store.model,
    verify: async () => undefined,
    refresh: () => undefined,
    epicBaseline: () => new Map(),
  });
  const progress: Array<[string, string]> = [];
  const done: Array<[string, boolean, { queued?: boolean; message?: string } | undefined]> = [];
  let refreshes = 0;
  const deps: CommandDeps = {
    store,
    actions,
    showOnGraph: () => undefined,
    reveal: async () => true,
    revealEpic: async () => true,
    refresh: () => void refreshes++,
    openDiff: async () => ({ ok: true }),
    showReview: async () => undefined,
    openDecision: (id) =>
      void DecisionPanel.show(id, { backend, actions, report: () => undefined }, new vscode.EventEmitter<void>().event),
    openOutput: async () => undefined,
    copy: async () => undefined,
    readClipboard: async () => '',
    peek: () => undefined,
    spotlight: () => undefined,
    openSlingPreview: async () => undefined,
    reportSlingProgress: (id, phase) => progress.push([id, phase]),
    reportSlingDone: (id, ok, info) => done.push([id, ok, info]),
    verbLog: opts.verbLog,
    recentFocus: opts.recentFocus,
    surface: opts.surface,
  };
  const capture = captureCommands();
  let commands: vscode.Disposable[];
  try {
    commands = registerDispatchCommands(deps);
  } finally {
    capture.restore();
  }
  return { store, launcher, actions, backend, progress, done, refreshes: () => refreshes, commands, run: capture.handler };
}

const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));

suite('registerDispatchCommands: pending sling (bw-xuhh)', () => {
  test('launchBead: a second rapid call for the same bead is dropped by the host in-flight guard (AC3) -- one launch, no second toast', async () => {
    const h = await harness([bead('bw-a')]);
    let release: (() => void) | undefined;
    h.launcher.gate = () => new Promise((r) => (release = r));
    let warnings = 0;
    const restore = stub('showWarningMessage', (async (...args: unknown[]) => {
      warnings++;
      return undefined;
    }) as any);
    try {
      const launchBead = h.run('beadweaver.launchBead');
      const first = launchBead('bw-a');
      await sleep(); // let the first call reach the gate before the second is sent
      await launchBead('bw-a'); // dropped: resolves on its own
      release?.();
      await first;
    } finally {
      restore();
    }
    assert.deepStrictEqual(h.launcher.calls, ['bw-a'], 'launcher.launch was called exactly once');
    assert.strictEqual(warnings, 0, 'a dropped duplicate shows no "Not started" warning');
    assert.strictEqual(h.done.filter(([id]) => id === 'bw-a').length, 1, 'reportSlingDone fired exactly once for bw-a');
  });

  test('launchBead relays the launcher\'s own phase text via reportSlingProgress (AC4)', async () => {
    const h = await harness([bead('bw-a')]);
    await h.run('beadweaver.launchBead')('bw-a');
    assert.deepStrictEqual(h.progress, [['bw-a', ''], ['bw-a', 'phase bw-a']]);
  });

  test('launchBead tells the views the bead is Starting before any launch step resolves (bw-augu AC1)', async () => {
    const h = await harness([bead('bw-a')]);
    let release: (() => void) | undefined;
    h.launcher.beforeFirstPhase = () => new Promise((r) => (release = r));
    const running = h.run('beadweaver.launchBead')({ id: 'bw-a', beadState: 'ready' });
    await sleep(); // the launch is now parked inside its first step; no phase has been reported
    assert.deepStrictEqual(h.progress, [['bw-a', '']], 'the views were told bw-a is Starting while the launch was still held');
    assert.deepStrictEqual(h.done, [], 'the launch had not finished');
    release?.();
    await running;
  });

  test('launchBead from a menu on a waiting (blocked) bead reaches the launcher, which queues it (bw-vddu)', async () => {
    const h = await harness([bead('bw-x'), bead('bw-a', { dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }] })]);
    assert.strictEqual(h.store.model?.items.find((i) => i.id === 'bw-a')?.state, 'waiting');
    h.launcher.launchResult = { launched: true, queued: true };
    await h.run('beadweaver.launchBead')({ id: 'bw-a', beadState: 'waiting' });
    assert.deepStrictEqual(h.launcher.calls, ['bw-a']);
    assert.deepStrictEqual(h.done, [['bw-a', true, { queued: true, message: undefined }]]);
  });

  test('launchBead always reports slingDone exactly once: success carries the queued flag through', async () => {
    const h = await harness([bead('bw-a')]);
    h.launcher.launchResult = { launched: true, queued: true };
    await h.run('beadweaver.launchBead')('bw-a');
    assert.deepStrictEqual(h.done, [['bw-a', true, { queued: true, message: undefined }]]);
  });

  test('launchBead reports slingDone(false, reason) when the launcher refuses, and still refreshes', async () => {
    const h = await harness([bead('bw-a')]);
    h.launcher.launch = async () => ({ launched: false, reason: 'ineligible', message: 'bw-a changed' });
    const restore = stub('showWarningMessage', (async () => undefined) as any);
    try {
      await h.run('beadweaver.launchBead')('bw-a');
    } finally {
      restore();
    }
    assert.deepStrictEqual(h.done, [['bw-a', false, { queued: undefined, message: 'bw-a changed' }]]);
    assert.strictEqual(h.refreshes(), 1);
  });

  test('launchBead still reports slingDone when actions.sling throws (AC5: never orphaned, even on an unexpected error)', async () => {
    const h = await harness([bead('bw-a')]);
    h.launcher.launch = async () => {
      throw new Error('bd exploded');
    };
    const restore = stub('showErrorMessage', (async () => undefined) as any);
    try {
      await h.run('beadweaver.launchBead')('bw-a');
    } finally {
      restore();
    }
    assert.strictEqual(h.done.length, 1);
    assert.strictEqual(h.done[0][0], 'bw-a');
    assert.strictEqual(h.done[0][1], false);
  });

  test('slingNext still reports slingDone when actions.slingNext throws (AC5: never orphaned, even on an unexpected error)', async () => {
    const h = await harness([bead('bw-a')]);
    h.launcher.launch = async () => {
      throw new Error('bd exploded');
    };
    const restore = stub('showErrorMessage', (async () => undefined) as any);
    try {
      await h.run('beadweaver.startNext')();
    } finally {
      restore();
    }
    assert.deepStrictEqual(h.done, [['bw-a', false, { queued: undefined, message: 'bd exploded' }]]);
  });

  test('slingNext resolves the queue\'s own #1 id and reports progress/done against it', async () => {
    const h = await harness([bead('bw-a')]);
    assert.strictEqual(h.store.model?.queue[0], 'bw-a');
    await h.run('beadweaver.startNext')();
    assert.deepStrictEqual(h.progress, [['bw-a', 'phase bw-a']]);
    assert.deepStrictEqual(h.done, [['bw-a', true, { queued: false, message: undefined }]]);
  });

  test('slingNext on an empty queue reports no progress and no slingDone (there is no id to report against)', async () => {
    const h = await harness([]);
    const restore = stub('showWarningMessage', (async () => undefined) as any);
    try {
      await h.run('beadweaver.startNext')();
    } finally {
      restore();
    }
    assert.deepStrictEqual(h.progress, []);
    assert.deepStrictEqual(h.done, []);
  });

  test('slingBatch runs under vscode.window.withProgress (Window location) and reports slingDone per bead as it resolves (AC8)', async () => {
    const h = await harness([bead('bw-a'), bead('bw-b')]);
    let sawProgress: { location?: vscode.ProgressLocation } | undefined;
    const restoreProgress = stub('withProgress', ((opts: any, task: any) => {
      sawProgress = opts;
      return task({ report: () => undefined });
    }) as any);
    const restoreInfo = stub('showInformationMessage', (async () => undefined) as any);
    try {
      await h.run('beadweaver.startBatch')(['bw-a', 'bw-b']);
    } finally {
      restoreProgress();
      restoreInfo();
    }
    assert.strictEqual(sawProgress?.location, vscode.ProgressLocation.Window);
    assert.deepStrictEqual(h.launcher.calls, ['bw-a', 'bw-b']);
    assert.deepStrictEqual(
      h.done.map(([id, ok]) => [id, ok]),
      [['bw-a', true], ['bw-b', true]],
    );
  });

  test('slingBatch drops an id already in flight at the command layer, instead of launching it a second time (AC3 for a batch)', async () => {
    const h = await harness([bead('bw-a'), bead('bw-b')]);
    let release: (() => void) | undefined;
    h.launcher.gate = () => new Promise((r) => (release = r));
    const restoreInfo = stub('showInformationMessage', (async () => undefined) as any);
    try {
      const first = h.run('beadweaver.launchBead')('bw-a');
      await sleep(); // bw-a is now in flight, parked on the gate
      h.launcher.gate = undefined; // bw-b (and bw-a's own launch call) resolve immediately from here on
      await h.run('beadweaver.startBatch')(['bw-a', 'bw-b']);
      release?.();
      await first;
    } finally {
      restoreInfo();
    }
    assert.deepStrictEqual(h.launcher.calls, ['bw-a', 'bw-b'], 'bw-a launched once (launchBead); the batch never re-launched it for bw-a, only bw-b');
  });
});

suite('decision screen reachable (bw-btfj): Merge… and the Failed/Stuck row action both open it', () => {
  teardown(() => {
    DecisionPanel.of('bw-m')?.panel.dispose();
    DecisionPanel.of('bw-f')?.panel.dispose();
  });

  test('Merge… on a Ready-to-merge bead opens a DecisionPanel for that bead id, through the registered command', async () => {
    const h = await harness([bead('bw-m', { labels: ['dispatch-needs-merge'] })]);
    await h.run('beadweaver.mergeReviewBead')('bw-m');
    assert.ok(DecisionPanel.of('bw-m'), 'bw-m has an open DecisionPanel');
  });

  test('the Failed/Stuck row action (View decision…) opens a DecisionPanel for that bead id, through the registered command', async () => {
    const h = await harness([bead('bw-f', { labels: ['dispatch-failed'] })]);
    await h.run('beadweaver.viewDecisionBead')('bw-f');
    assert.ok(DecisionPanel.of('bw-f'), 'bw-f has an open DecisionPanel');
  });
});

suite('registerDispatchCommands: Sort by score (bw-kkqa.2)', () => {
  const issues = () => [
    bead('bw-ea', { issueType: 'epic', priority: 1, metadata: { stack_rank: 'b' } }),
    bead('bw-eb', { issueType: 'epic', priority: 0, metadata: { stack_rank: 'c' } }),
    bead('bw-a1', { parent: 'bw-ea', priority: 3, metadata: { stack_rank: 'b' } }),
    bead('bw-a2', { parent: 'bw-ea', priority: 1, metadata: { stack_rank: 'c' } }),
    bead('bw-b1', { parent: 'bw-eb', priority: 2, metadata: { stack_rank: 'q' } }),
  ];
  const rank = async (h: Awaited<ReturnType<typeof harness>>, id: string) => (await h.backend.show(id)).metadata?.stack_rank;

  test('seed: the epics scope rewrites the epics\' ranks through the backend and leaves every bead alone', async () => {
    const h = await harness(issues());
    await h.run('beadweaver.sortByScore')('epics');
    assert.ok(((await rank(h, 'bw-eb')) as string) < ((await rank(h, 'bw-ea')) as string), 'P0 epic is first');
    assert.deepStrictEqual([await rank(h, 'bw-a1'), await rank(h, 'bw-a2'), await rank(h, 'bw-b1')], ['b', 'c', 'q']);
    assert.strictEqual(h.refreshes(), 1);
  });

  test('seed: an epic id rewrites that epic\'s beads only', async () => {
    const h = await harness(issues());
    await h.run('beadweaver.sortByScore')('bw-ea');
    assert.ok(((await rank(h, 'bw-a2')) as string) < ((await rank(h, 'bw-a1')) as string), 'P1 bead is first');
    assert.deepStrictEqual([await rank(h, 'bw-ea'), await rank(h, 'bw-eb'), await rank(h, 'bw-b1')], ['b', 'c', 'q']);
  });

  test('seed: with no argument it asks which list, and choosing nothing writes nothing', async () => {
    const h = await harness(issues());
    let asked: unknown;
    const restore = stub('showQuickPick', (async (items: unknown) => {
      asked = items;
      return undefined;
    }) as any);
    try {
      await h.run('beadweaver.sortByScore')();
    } finally {
      restore();
    }
    assert.deepStrictEqual((asked as { id?: string }[]).map((p) => p.id), [undefined, 'bw-ea', 'bw-eb']);
    assert.deepStrictEqual([await rank(h, 'bw-ea'), await rank(h, 'bw-eb'), await rank(h, 'bw-a1')], ['b', 'c', 'b']);
  });
});

suite('registerDispatchCommands: opt-in verb logging (bw-estf)', () => {
  const sink = (on = true) => {
    const lines: string[] = [];
    return { lines, log: { enabled: () => on, write: (l: string) => void lines.push(l) } };
  };
  const quiet = () => stub('showWarningMessage', (async () => undefined) as any);
  const quietInfo = () => stub('showInformationMessage', (async () => undefined) as any);

  test('AC2: with logging off a verb writes nothing', async () => {
    const s = sink(false);
    const h = await harness([bead('bw-a')], { verbLog: s.log });
    await h.run('beadweaver.copyBeadId')('bw-a');
    assert.deepStrictEqual(s.lines, []);
  });

  test('AC3: a given id logs the command, the arg shape, the exit and the resolved id', async () => {
    const s = sink();
    const h = await harness([bead('bw-a')], { verbLog: s.log });
    await h.run('beadweaver.copyBeadId')({ id: 'bw-a', title: 'SECRET free text', description: 'SECRET body' });
    assert.strictEqual(s.lines.length, 1, s.lines.join('\n'));
    const [line] = s.lines;
    assert.ok(line.includes('beadweaver.copyBeadId') && line.includes('exit=given') && line.includes('resolved=bw-a'), line);
    assert.ok(line.includes('object') && line.includes('keys=[id,title,description]') && line.includes('id=bw-a'), line);
    assert.ok(!line.includes('SECRET'), `AC5: no free text in ${line}`);
  });

  test('AC3: an issue node logs issue.id; a bare string logs typeof', async () => {
    const s = sink();
    const h = await harness([bead('bw-a')], { verbLog: s.log });
    await h.run('beadweaver.copyBeadId')({ issue: { id: 'bw-a', description: 'SECRET' } });
    await h.run('beadweaver.copyBeadId')('bw-a');
    assert.ok(s.lines[0].includes('issue.id=bw-a') && !s.lines[0].includes('SECRET'), s.lines[0]);
    assert.ok(s.lines[1].includes('string bw-a'), s.lines[1]);
  });

  test('AC3: stale logs its reason', async () => {
    const s = sink();
    const h = await harness([bead('bw-a')], { verbLog: s.log });
    const restore = quiet();
    try {
      await h.run('beadweaver.copyBeadId')({ id: 'bw-a', beadState: 'running' });
    } finally {
      restore();
    }
    assert.ok(s.lines[0].includes('exit=stale') && s.lines[0].includes('not running'), s.lines[0]);
    assert.ok(s.lines[0].includes('resolved=-'), s.lines[0]);
  });

  test('AC3: model not loaded', async () => {
    const s = sink();
    const h = await harness([bead('bw-a')], { verbLog: s.log, load: false });
    const restore = quiet();
    try {
      await h.run('beadweaver.copyBeadId')(undefined);
    } finally {
      restore();
    }
    assert.ok(s.lines[0].includes('exit=model-not-loaded') && s.lines[0].includes('arg=undefined'), s.lines[0]);
  });

  test('AC3: no candidates', async () => {
    const s = sink();
    const h = await harness([bead('bw-a')], { verbLog: s.log });
    const restore = quietInfo();
    try {
      await h.run('beadweaver.stopBead')(undefined);
    } finally {
      restore();
    }
    assert.ok(s.lines[0].includes('exit=no-candidates') && s.lines[0].includes('beadweaver.stopBead'), s.lines[0]);
  });

  test('AC3: picker shown, then chosen with the resolved id; or cancelled', async () => {
    const s = sink();
    const h = await harness([bead('bw-a')], { verbLog: s.log });
    let restore = stub('showQuickPick', (async (items: any[]) => items[0]) as any);
    try {
      await h.run('beadweaver.copyBeadId')(undefined);
    } finally {
      restore();
    }
    assert.ok(s.lines[0].includes('exit=picker-shown'), s.lines[0]);
    assert.ok(s.lines[1].includes('exit=picker-chosen') && s.lines[1].includes('resolved=bw-a'), s.lines[1]);
    restore = stub('showQuickPick', (async () => undefined) as any);
    try {
      await h.run('beadweaver.copyBeadId')({ foo: 1 });
    } finally {
      restore();
    }
    assert.ok(s.lines[2].includes('exit=picker-shown') && s.lines[2].includes('keys=[foo]'), s.lines[2]);
    assert.ok(s.lines[3].includes('exit=picker-cancelled') && s.lines[3].includes('resolved=-'), s.lines[3]);
  });

  test('a setting flipped on between calls takes effect with no re-registration', async () => {
    let on = false;
    const lines: string[] = [];
    const h = await harness([bead('bw-a')], { verbLog: { enabled: () => on, write: (l) => void lines.push(l) } });
    await h.run('beadweaver.copyBeadId')('bw-a');
    on = true;
    await h.run('beadweaver.copyBeadId')('bw-a');
    assert.strictEqual(lines.length, 1);
  });
});

// bw-xcza AC3: a tree verb whose row handle went stale arrives with no arg; the row just focused answers for it.
suite('registerDispatchCommands: focus fallback for an undefined arg (bw-xcza)', () => {
  const sink = () => {
    const lines: string[] = [];
    return { lines, log: { enabled: () => true, write: (l: string) => void lines.push(l) } };
  };

  test('an undefined arg with a recently focused row acts on it, logs exit=focus-fallback and shows no picker', async () => {
    const s = sink();
    const h = await harness([bead('bw-a'), bead('bw-b')], { verbLog: s.log, recentFocus: () => 'bw-b' });
    let picked = 0;
    const restore = stub('showQuickPick', (async () => (picked++, undefined)) as any);
    try {
      await h.run('beadweaver.copyBeadId')(undefined);
    } finally {
      restore();
    }
    assert.strictEqual(picked, 0);
    assert.ok(s.lines[0].includes('exit=focus-fallback') && s.lines[0].includes('resolved=bw-b'), s.lines[0]);
  });

  test('with no recent focus (a Command Palette call) the picker still shows, and the log says why', async () => {
    const s = sink();
    const h = await harness([bead('bw-a')], { verbLog: s.log, recentFocus: () => undefined });
    const restore = stub('showQuickPick', (async () => undefined) as any);
    try {
      await h.run('beadweaver.copyBeadId')(undefined);
    } finally {
      restore();
    }
    assert.ok(s.lines[0].includes('exit=picker-shown') && s.lines[0].includes('no recent row focus'), s.lines[0]);
  });

  // bw-ysaa AC3: every verb-log line names the surface that sent the verb, captured when the command starts.
  test('every verb-log line carries surface=, read once at command start', async () => {
    const s = sink();
    let surface = 'webview:dispatch';
    const h = await harness([bead('bw-a')], { verbLog: s.log, surface: () => surface });
    const restore = stub('showQuickPick', (async () => {
      surface = 'changed-during-picker';
      return undefined;
    }) as any);
    try {
      await h.run('beadweaver.copyBeadId')(undefined);
    } finally {
      restore();
    }
    assert.ok(s.lines.length >= 2 && s.lines.every((l) => l.includes('surface=webview:dispatch')), s.lines.join('\n'));
    const given = sink();
    const h2 = await harness([bead('bw-a')], { verbLog: given.log, surface: () => 'tree-or-palette views=[x]' });
    await h2.run('beadweaver.copyBeadId')('bw-a');
    assert.ok(given.lines[0].includes('surface=tree-or-palette views=[x]'), given.lines[0]);
  });

  test('a focused id that is no longer an open bead is ignored, and a given arg is never overridden', async () => {
    const s = sink();
    const h = await harness([bead('bw-a')], { verbLog: s.log, recentFocus: () => 'bw-gone' });
    const restore = stub('showQuickPick', (async () => undefined) as any);
    try {
      await h.run('beadweaver.copyBeadId')(undefined);
      await h.run('beadweaver.copyBeadId')('bw-a');
    } finally {
      restore();
    }
    assert.ok(s.lines[0].includes('exit=picker-shown'), s.lines[0]);
    assert.ok(s.lines.some((l) => l.includes('exit=given') && l.includes('resolved=bw-a')), s.lines.join('\n'));
  });
});
