import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchActions } from '../../../dispatch/actions';
import { OutputTarget, RelaunchResult, ShowSessionResult, StopBeadResult } from '../../../dispatch/launcher';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { OPEN_STATES, PENDING_FROM_STATES, PENDING_WORD, PendingActionKind, PendingActions } from '../../../dispatch/pendingActions';
import { STATES } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { ACTION_CATALOGUE } from '../../../views/actionCatalogue';
import { CommandDeps, registerDispatchCommands } from '../../../views/dispatchCommands';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { buildStripView } from '../../../views/dispatchStripModel';
import { activeBeadsTree, cleanupHandlers, epicsTree } from '../../../views/dispatchTrees';
import { IssueActions } from '../../../views/issueActions';
import { registerIssueCommands } from '../../../views/issueCommands';
import { NO_PENDING_YET, PENDING_KIND_OF_COMMAND } from '../../../views/pendingCommands';
import { activeBeadsNeedsYouCount, statusBarState } from '../../../views/needsYouModel';
import { LATENCY_DEFINITIONS } from '../../../metrics/catalogueLatency';
import { bead } from '../dispatch/model/fixture';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/**
 * bw-gyke.10: Close, Set aside, Release hold, Relaunch, Retry cleanup and Delete origin branch anyway each mark their bead
 * pending the moment they are confirmed, never while a prompt is open, and a build check names any writing command with no
 * pending word. Every backend call below is held open by the test, so each read happens before the work returns.
 */

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 5, gateLabels: [], staleAfterDays: 5 };
const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** The held-open call: `release()` lets every waiter through. */
class Gate {
  private open!: () => void;
  readonly opened = new Promise<void>((r) => (this.open = r));
  reached = false;
  release(): void {
    this.open();
  }
  async wait(): Promise<void> {
    this.reached = true;
    await this.opened;
  }
}

class SlowBackend extends FakeIssueBackend {
  readonly gate = new Gate();
  async close(id: string, reason: string): Promise<void> {
    await this.gate.wait();
    return super.close(id, reason);
  }
  async defer(id: string, until?: string): Promise<void> {
    await this.gate.wait();
    return super.defer(id, until);
  }
  async removeLabel(id: string, label: string): Promise<void> {
    await this.gate.wait();
    return super.removeLabel(id, label);
  }
}

class SlowLauncher {
  readonly gate = new Gate();
  async launch(): Promise<never> {
    throw new Error('not used');
  }
  async relaunch(): Promise<RelaunchResult> {
    await this.gate.wait();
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

/** `vscode.window.<name>` replaced for the length of `body`. */
async function stubbed<T>(name: 'showInputBox', value: () => unknown, body: () => Promise<T>): Promise<T> {
  const original = (vscode.window as any)[name];
  (vscode.window as any)[name] = async () => value();
  try {
    return await body();
  } finally {
    (vscode.window as any)[name] = original;
  }
}

async function harness(issues: Issue[], choose: () => Promise<{ kind: 'later' } | undefined> = async () => ({ kind: 'later' })) {
  const backend = new SlowBackend();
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
  const pending = new PendingActions();
  store.attachPending(pending);
  const refresh = () => void store.refresh().then(() => pending.resolveAgainst((id, action) => store.observedState(id, action)));
  const actions = new DispatchActions({
    launcher: launcher as never,
    backend,
    ui: { chooseSetAside: choose as never },
    model: () => store.model,
    verify: async () => undefined,
    refresh,
    epicBaseline: () => new Map(),
  });
  const deps: CommandDeps = {
    store,
    actions,
    showOnGraph: () => undefined,
    reveal: async () => true,
    revealEpic: async () => true,
    refresh,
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
  const issueActions = new IssueActions({ backend, ui: { confirm: async () => true }, refresh });
  const capture = captureCommands();
  let commands: vscode.Disposable[];
  try {
    commands = [
      ...registerDispatchCommands(deps),
      ...registerIssueCommands({ getBackend: () => backend, actions: issueActions, openBead: () => undefined, openCreateForm: () => undefined, pending }),
    ];
  } finally {
    capture.restore();
  }
  return { store, pending, launcher, backend, commands, run: capture.handler };
}
type Harness = Awaited<ReturnType<typeof harness>>;

/** Every row any tree draws for `id`: its word is the description. */
function rowsFor(h: Harness, id: string): string[] {
  const out: string[] = [];
  const walk = (provider: { getChildren(node?: any): any[] }, node?: any): void => {
    for (const child of provider.getChildren(node) ?? []) {
      if (typeof child.id === 'string' && child.id.includes(id) && typeof child.description === 'string') {
        out.push(child.description);
      }
      walk(provider, child);
    }
  };
  walk(activeBeadsTree(h.store, undefined, h.pending) as never);
  walk(epicsTree(h.store, h.pending) as never);
  return out;
}

/** What the views would draw right now, for the cancel tests to compare before and after. */
function surfaces(h: Harness, id: string) {
  const model = h.store.model!;
  const need = activeBeadsNeedsYouCount(model);
  // The clocks (`elapsedMs`, `touchedAgeMs`) tick between two reads and say nothing about what the views show.
  const clockless = (_k: string, v: unknown) => (_k === 'elapsedMs' || _k === 'touchedAgeMs' ? undefined : v);
  return JSON.stringify(
    {
      rows: rowsFor(h, id),
      panel: buildDispatchView(model, undefined),
      strip: buildStripView(model, 0, need),
      statusBar: statusBarState(model, 0, 0, need).text,
      pending: h.pending.has(id),
    },
    clockless,
  );
}

const open = (id: string, over: Partial<Issue> = {}) => bead(id, { parent: 'bw-e', ...over });
const EPIC = () => bead('bw-e', { issueType: 'epic' });

interface Verb {
  name: string;
  word: RegExp;
  issues: () => Issue[];
  start(h: Harness): Promise<unknown>;
  gate(h: Harness): Gate;
  kind: PendingActionKind;
}

const VERBS: Verb[] = [
  {
    name: 'Close',
    word: /^Closing…/,
    kind: 'close',
    // A second open bead keeps the store non-empty while bw-a is closing: the last open bead closing shows the welcome (bw-thax.2).
    issues: () => [EPIC(), open('bw-a', { status: 'in_progress', labels: ['dispatch-needs-input'] }), open('bw-keep')],
    start: (h) => stubbed('showInputBox', () => 'done', async () => h.run('beadweaver.closeIssue')('bw-a')),
    gate: (h) => h.backend.gate,
  },
  {
    name: 'Set aside',
    word: /^Setting aside…/,
    kind: 'setAside',
    issues: () => [EPIC(), open('bw-a', { status: 'in_progress', labels: ['dispatch-needs-input'] })],
    start: (h) => Promise.resolve(h.run('beadweaver.setAsideBead')('bw-a')),
    gate: (h) => h.backend.gate,
  },
  {
    name: 'Release hold',
    word: /^Releasing…/,
    kind: 'release',
    issues: () => [EPIC(), open('bw-a', { labels: ['hold'], metadata: { hold_at: '2026-10-09T00:00:00Z' } })],
    start: (h) => Promise.resolve(h.run('beadweaver.releaseHoldBead')('bw-a')),
    gate: (h) => h.backend.gate,
  },
  {
    name: 'Relaunch',
    word: /^Relaunching…/,
    kind: 'relaunch',
    issues: () => [EPIC(), open('bw-a', { status: 'in_progress', labels: ['dispatch-running'] })],
    start: (h) => Promise.resolve(h.run('beadweaver.relaunchBead')('bw-a')),
    gate: (h) => h.launcher.gate,
  },
];

suite('Close, Set aside, Release, Relaunch, Retry cleanup and Delete origin branch are acknowledged once confirmed (bw-gyke.10)', () => {
  for (const verb of VERBS) {
    test(`AC1: ${verb.name} shows its pending word on the bead within 100 ms, before the slow backend answers`, async () => {
      const h = await harness(verb.issues());
      assert.ok(!rowsFor(h, 'bw-a').some((r) => verb.word.test(r)), 'no pending word before the click');
      const started = Date.now();
      const running = verb.start(h);
      await sleep();
      assert.ok(verb.gate(h).reached, 'the slow call was reached and is still held open');
      assert.ok(Date.now() - started < 100 + 50, 'read within the 100 ms budget (plus the test\'s own tick)');
      assert.strictEqual(h.pending.get('bw-a')?.action, verb.kind);
      assert.ok(rowsFor(h, 'bw-a').some((r) => verb.word.test(r)), `a tree row says ${verb.word}: ${JSON.stringify(rowsFor(h, 'bw-a'))}`);
      verb.gate(h).release();
      await running;
    });
  }

  suite('the two cleanup verbs', () => {
    const cleanup = (confirm: () => Promise<boolean>) => {
      const gate = new Gate();
      const pending = new PendingActions();
      const queue = {
        retryCleanup: async () => gate.wait(),
        deleteOriginBranchAnyway: async () => gate.wait(),
      };
      const handlers = cleanupHandlers({ queue, pending, confirmDelete: confirm, info: () => undefined, warn: () => undefined, refresh: () => undefined });
      return { gate, pending, handlers };
    };

    test('AC1: Retry cleanup marks the bead pending the moment it runs', async () => {
      const c = cleanup(async () => true);
      const started = Date.now();
      const running = c.handlers.retryCleanup('bw-a');
      await sleep();
      assert.ok(c.gate.reached && Date.now() - started < 150);
      assert.strictEqual(c.pending.get('bw-a')?.action, 'retryCleanup');
      assert.match(`${PENDING_WORD.retryCleanup}…`, /^Cleaning up…/);
      c.gate.release();
      await running;
    });

    test('AC1: Delete origin branch anyway marks the bead pending once its modal is confirmed, and not before', async () => {
      let answer!: (ok: boolean) => void;
      const c = cleanup(() => new Promise<boolean>((r) => (answer = r)));
      const running = c.handlers.deleteOriginBranchAnyway('bw-a');
      await sleep();
      assert.strictEqual(c.pending.has('bw-a'), false, 'the modal is open: nothing is pending');
      answer(true);
      await sleep();
      assert.strictEqual(c.pending.get('bw-a')?.action, 'deleteBranch');
      c.gate.release();
      await running;
    });

    test('AC2 (also for Delete origin branch): a cancelled modal marks nothing', async () => {
      const c = cleanup(async () => false);
      await c.handlers.deleteOriginBranchAnyway('bw-a');
      assert.strictEqual(c.pending.has('bw-a'), false);
      assert.strictEqual(c.pending.failureFor('bw-a'), undefined);
      assert.strictEqual(c.gate.reached, false, 'the queue was never called');
    });

    test('a cleanup that throws clears the mark and keeps the reason on the row', async () => {
      const pending = new PendingActions();
      const handlers = cleanupHandlers({
        queue: { retryCleanup: async () => Promise.reject(new Error('still locked')), deleteOriginBranchAnyway: async () => undefined },
        pending,
        confirmDelete: async () => true,
        info: () => undefined,
        warn: () => undefined,
        refresh: () => undefined,
      });
      await handlers.retryCleanup('bw-a');
      assert.strictEqual(pending.has('bw-a'), false);
      assert.strictEqual(pending.failureFor('bw-a'), 'still locked');
    });
  });

  test('AC2: backing out of the Close prompt changes nothing on any surface', async () => {
    const h = await harness(VERBS[0].issues());
    const before = surfaces(h, 'bw-a');
    await stubbed('showInputBox', () => undefined, async () => h.run('beadweaver.closeIssue')('bw-a'));
    await sleep();
    assert.strictEqual(surfaces(h, 'bw-a'), before);
    assert.strictEqual(h.backend.gate.reached, false, 'bd was never asked');
    assert.strictEqual(h.pending.failureFor('bw-a'), undefined);
  });

  test('AC2: backing out of the Set aside workflow changes nothing on any surface', async () => {
    const h = await harness(VERBS[1].issues(), async () => undefined);
    const before = surfaces(h, 'bw-a');
    await h.run('beadweaver.setAsideBead')('bw-a');
    await sleep();
    assert.strictEqual(surfaces(h, 'bw-a'), before);
    assert.strictEqual(h.backend.gate.reached, false, 'bd was never asked');
    assert.strictEqual(h.pending.failureFor('bw-a'), undefined);
  });

  test('Set aside is not marked while its prompt is still open', async () => {
    let answer!: (c: { kind: 'later' } | undefined) => void;
    const h = await harness(VERBS[1].issues(), () => new Promise((r) => (answer = r)));
    const running = Promise.resolve(h.run('beadweaver.setAsideBead')('bw-a'));
    await sleep();
    assert.strictEqual(h.pending.has('bw-a'), false, 'the prompt is open');
    answer(undefined);
    await running;
  });

  test('a pending word resolves once the bead has left the state the verb was pending from', async () => {
    const h = await harness(VERBS[0].issues());
    const running = VERBS[0].start(h);
    await sleep();
    h.backend.gate.release();
    await running;
    await sleep(20);
    assert.strictEqual(h.pending.has('bw-a'), false, 'closed: not listed any more, so the mark is gone');
  });

  test('every pending kind has a word and a from-state list; Close is pending from every open state', () => {
    for (const kind of Object.keys(PENDING_WORD) as PendingActionKind[]) {
      assert.ok(PENDING_WORD[kind].length > 0, kind);
      // `sort` acts on a list, not a bead state: its command clears it (bw-gyke.2), so it names no from-state.
      assert.ok(kind === 'sort' || PENDING_FROM_STATES[kind].length > 0, kind);
    }
    assert.deepStrictEqual([...OPEN_STATES].sort(), STATES.filter((s) => s !== 'cleanup-pending').sort(), 'OPEN_STATES = STATES but the closed one');
  });

  test('AC3: every cataloged writing command has a pending kind, or is on the shrink-only list of those without one', () => {
    const cataloged = new Set(ACTION_CATALOGUE.map((e) => e.command));
    const writing = [...cataloged].filter((c) => LATENCY_DEFINITIONS[c]?.class === 'bd write');
    const missing = writing.filter((c) => !(c in PENDING_KIND_OF_COMMAND) && !NO_PENDING_YET.includes(c));
    assert.deepStrictEqual(missing, [], `these writing commands have no pending word (add one to PENDING_KIND_OF_COMMAND in pendingCommands.ts): ${missing.join(', ')}`);
    const stale = NO_PENDING_YET.filter((c) => c in PENDING_KIND_OF_COMMAND || !writing.includes(c));
    assert.deepStrictEqual(stale, [], `NO_PENDING_YET entries that now have a kind or are not writing commands: ${stale.join(', ')}`);
    for (const [command, kind] of Object.entries(PENDING_KIND_OF_COMMAND)) {
      assert.ok(cataloged.has(command), `${command} is not a cataloged command`);
      assert.ok(kind in PENDING_WORD, `${command}: no word for ${kind}`);
    }
  });
});
