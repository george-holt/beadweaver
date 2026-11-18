import * as assert from 'assert';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import * as vscode from 'vscode';
import { DispatchActions } from '../../../dispatch/actions';
import { AgentSlingOutcome, AgentSlingServer, DISPATCHED_SESSION_ENV, slingPipe } from '../../../dispatch/agentSling';
import { LaunchResult, OutputTarget, RelaunchResult, ShowSessionResult, StopBeadResult } from '../../../dispatch/launcher';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { PendingActions } from '../../../dispatch/pendingActions';
import { DispatchStore } from '../../../dispatch/store';
import { CommandDeps, registerDispatchCommands } from '../../../views/dispatchCommands';
import { DecisionPanel } from '../../../views/decisionPanel';
import { FakeIssueBackend } from '../../fakes/fakeBackend';
import { bead } from './model/fixture';

// bw-gebv: the agent sling pipe against the real Sling handler (dispatchCommands.ts `slingBead`) with a fake launcher,
// driven by the shipped CLI itself, so the two ends are tested against each other.

const repo = path.resolve(__dirname, '../../../../');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const cli = require(path.join(repo, 'scripts', 'dispatch', 'sling.js')) as {
  main(argv: string[], opts?: { env?: Record<string, string | undefined>; cwd?: string; platform?: NodeJS.Platform; tmpdir?: string }): Promise<{ code: number; out: string }>;
  slingPipe(root: string, platform: NodeJS.Platform, tmpdir: string): string;
};

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 5, gateLabels: [], staleAfterDays: 5 };

class FakeLauncher {
  launched: string[] = [];
  next: LaunchResult = { launched: true };
  gate: Promise<void> | undefined;
  async launch(id: string): Promise<LaunchResult> {
    await this.gate;
    if (this.next.launched) {
      this.launched.push(id);
    }
    return this.next;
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

function captureCommands(): { handler(id: string): (...args: any[]) => unknown; restore(): void } {
  const handlers = new Map<string, (...args: any[]) => unknown>();
  const original = vscode.commands.registerCommand;
  (vscode.commands as any).registerCommand = (id: string, fn: (...args: any[]) => unknown) => {
    handlers.set(id, fn);
    return { dispose: () => handlers.delete(id) };
  };
  return {
    handler: (id) => handlers.get(id)!,
    restore: () => {
      (vscode.commands as any).registerCommand = original;
    },
  };
}

function stubWarnings(): { messages: string[]; restore(): void } {
  const messages: string[] = [];
  const original = vscode.window.showWarningMessage;
  (vscode.window as any).showWarningMessage = async (m: string) => {
    messages.push(m);
    return undefined;
  };
  return { messages, restore: () => ((vscode.window as any).showWarningMessage = original) };
}

suite('agent sling (bw-gebv)', () => {
  let server: AgentSlingServer | undefined;
  let commands: vscode.Disposable[] = [];
  let enabled = true;
  let done: Array<{ id: string; ok: boolean; queued?: boolean }> = [];
  let launcher: FakeLauncher;
  let pending: PendingActions;
  let root: string;
  let env: Record<string, string | undefined>;

  setup(async () => {
    enabled = true;
    done = [];
    root = path.join(os.tmpdir(), `bw-agent-sling-${randomUUID()}`);
    env = { BW_SLING_PIPE: slingPipe(root, process.platform, os.tmpdir()) };
    const backend = new FakeIssueBackend();
    backend.seed(bead('bw-a'));
    const store = new DispatchStore(
      { get: () => backend.list(), onDidChange: () => ({ dispose: () => undefined }) },
      { liveSessions: () => [], onDidChange: () => undefined },
      () => PREFS,
    );
    await store.refresh();
    launcher = new FakeLauncher();
    const actions = new DispatchActions({
      launcher,
      backend,
      ui: { chooseSetAside: async () => undefined },
      model: () => store.model,
      verify: async () => undefined,
      refresh: () => undefined,
      epicBaseline: () => new Map(),
    });
    pending = new PendingActions();
    let handler: ((id: string) => Promise<AgentSlingOutcome>) | undefined;
    const deps: CommandDeps = {
      store,
      actions,
      showOnGraph: () => undefined,
      reveal: async () => true,
      revealEpic: async () => true,
      refresh: () => undefined,
      openDiff: async () => ({ ok: true }),
      showReview: async () => undefined,
      openDecision: (id) => void DecisionPanel.show(id, { backend, actions, report: () => undefined, pending }, new vscode.EventEmitter<void>().event),
      openOutput: async () => undefined,
      copy: async () => undefined,
      readClipboard: async () => '',
      peek: () => undefined,
      spotlight: () => undefined,
      openSlingPreview: async () => undefined,
      pending,
      reportSlingDone: (id, ok, info) => void done.push({ id, ok, queued: info?.queued }),
      provideAgentSling: (sling) => {
        handler = sling;
      },
    };
    const capture = captureCommands();
    try {
      commands = registerDispatchCommands(deps);
    } finally {
      capture.restore();
    }
    server = new AgentSlingServer({ pipe: env.BW_SLING_PIPE!, enabled: () => enabled, sling: (id) => handler!(id) });
    assert.strictEqual(await server.listen(), true);
  });

  teardown(() => {
    server?.dispose();
    commands.forEach((c) => c.dispose());
  });

  test('AC1: the CLI slings through the cockpit handler: launcher called, done reported, "started" printed, exit 0', async () => {
    const r = await cli.main(['bw-a'], { env });
    assert.deepStrictEqual(r, { code: 0, out: 'started bw-a' });
    assert.deepStrictEqual(launcher.launched, ['bw-a']);
    assert.deepStrictEqual(done, [{ id: 'bw-a', ok: true, queued: false }]);
    assert.ok(pending.has('bw-a'), 'the pending mark the cockpit sets stays until the model shows the sling');
  });

  test('AC1: a bead the launcher queues prints "queued"', async () => {
    launcher.next = { launched: true, queued: true };
    assert.deepStrictEqual(await cli.main(['bw-a'], { env }), { code: 0, out: 'queued bw-a' });
    assert.deepStrictEqual(done, [{ id: 'bw-a', ok: true, queued: true }]);
  });

  test('AC2: a bead the launcher refuses is refused with its reason text and a nonzero exit, as the cockpit shows it', async () => {
    launcher.next = { launched: false, reason: 'ineligible', message: 'bw-a is blocked by bw-z' };
    const warnings = stubWarnings();
    let r: { code: number; out: string };
    try {
      r = await cli.main(['bw-a'], { env });
    } finally {
      warnings.restore();
    }
    assert.deepStrictEqual(r, { code: 1, out: 'refused: bw-a is blocked by bw-z' });
    assert.ok(warnings.messages.some((m) => m.includes('bw-a is blocked by bw-z')), 'the cockpit toast carries the same text');
    assert.deepStrictEqual(done, [{ id: 'bw-a', ok: false, queued: undefined }]);
  });

  test('AC2: a bead already starting is refused, and the launcher is called once', async () => {
    let release!: () => void;
    launcher.gate = new Promise<void>((r) => (release = r));
    const first = cli.main(['bw-a'], { env });
    for (let i = 0; i < 100 && !pending.has('bw-a'); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    const second = await cli.main(['bw-a'], { env });
    assert.deepStrictEqual(second, { code: 1, out: 'refused: bw-a is already starting' });
    release();
    assert.strictEqual((await first).code, 0);
    assert.deepStrictEqual(launcher.launched, ['bw-a']);
  });

  test('AC3: with the setting off every request is refused naming the setting, and nothing is launched', async () => {
    enabled = false;
    const r = await cli.main(['bw-a'], { env });
    assert.strictEqual(r.code, 1);
    assert.match(r.out, /^refused: .*beadweaver\.dispatch\.allowAgentSling/);
    assert.deepStrictEqual(launcher.launched, []);
    assert.deepStrictEqual(done, []);
  });

  test('AC4: a request carrying a dispatched session\'s environment is refused and nothing is launched', async () => {
    const r = await cli.main(['bw-a'], { env: { ...env, [DISPATCHED_SESSION_ENV]: 'bead bw-x' } });
    assert.strictEqual(r.code, 1);
    assert.match(r.out, /^refused: bw-a was not started: .*dispatched session/);
    assert.deepStrictEqual(launcher.launched, []);
  });

  test('AC5: with no window on the repo the CLI exits nonzero within a few seconds saying so', async () => {
    const started = Date.now();
    const r = await cli.main(['bw-a'], { env: { BW_SLING_PIPE: slingPipe(path.join(os.tmpdir(), `bw-none-${randomUUID()}`), process.platform, os.tmpdir()) } });
    assert.strictEqual(r.code, 2);
    assert.match(r.out, /No Beadweaver window is open on this repo/);
    assert.ok(Date.now() - started < 3000, 'answered without waiting');
  });

  test('a second window on the same workspace does not take the pipe over', async () => {
    const second = new AgentSlingServer({ pipe: env.BW_SLING_PIPE!, enabled: () => true, sling: async () => ({ ok: false, message: 'second window' }) });
    assert.strictEqual(await second.listen(), false);
    second.dispose();
    assert.deepStrictEqual(await cli.main(['bw-a'], { env }), { code: 0, out: 'started bw-a' });
  });

  test('the CLI and the host name the same pipe for a repo (no BW_SLING_PIPE)', () => {
    const r = path.join(os.tmpdir(), 'Some Repo');
    for (const platform of ['win32', 'linux'] as const) {
      assert.strictEqual(cli.slingPipe(r, platform, '/tmp'), slingPipe(r, platform, '/tmp'));
    }
  });
});
