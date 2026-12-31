import * as fs from 'fs';
import { preflightFinding } from '../../../dispatch/preflight';
import * as os from 'os';
import * as path from 'path';
import { ensureFolderTrusted, TrustChoice } from '../../../dispatch/folderTrust';
import * as assert from 'assert';
import { dispatchPermissionFlags } from '../../../dispatch/permissions';
import { BackendError, Issue, IssueChanges } from '../../../backend/types';
import { BranchCheckedOutError } from '../../../dispatch/branchCheckout';
import { META_DISPATCH_SESSION, META_DISPATCH_STARTED_AT, META_FAILURE_REASON, META_RETRY_COUNT, waitingReasonOf, META_SESSION_ID, META_SLING, META_VERIFY, decodeSling } from '../../../dispatch/conventions';
import { BeadEvent } from '../../../dispatch/events';
import { StopResult } from '../../../backend/types';
import { BeadWorkspace, BeadWorkspaces, Launcher, LauncherBackend, liveSessionMessage, resumeReminder, SessionTerminals } from '../../../dispatch/launcher';
import { Prepared, WINDOWS_BOUNDARY, WindowsBoundary } from '../../../dispatch/windowsBoundary';
import { inert, MAX_TYPED } from '../../../dispatch/retry';
import { reviewRejectedPrompt } from '../../../dispatch/actions';
import { FakeIssueBackend } from '../../fakes/fakeBackend';
import { SessionRegistry, TerminalWindow } from '../../../dispatch/sessions';
import { ActionLatency, LatencySample } from '../../../metrics/actionLatency';

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return {
    id,
    title: id,
    status: 'open',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: 'It works.',
    labels: [],
    dependencies: [],
    ...over,
  };
}

/**
 * `FakeIssueBackend` (bw-auda.2) plus only what this suite needs that the shared fake has no reason to model: injected
 * write failures (`failAdd`/`failSet`/`failKey`/`dropSet`, bw-rdcs.14's retry-count failure among them), the
 * `writes`/`metaWrites` call logs these tests assert against, and an event-loop tick on every call so concurrent
 * launches really interleave (bw-auda.6).
 *
 * Drops the old hand-rolled fake's INERT_VALUE charset refusal on `setMetadata`: real bd never refuses an
 * out-of-charset value, it just writes it through the `--metadata @file` path instead of `--set-metadata` on the
 * command line (src/backend/bdBackend.ts:212-230); encoding that as a universal refusal here was never something bd
 * does, and no test depended on it except through the explicit `failSet`/`failKey` injection, which still works.
 */
class FakeBackend extends FakeIssueBackend implements LauncherBackend {
  readonly writes: string[] = [];
  readonly metaWrites: string[] = [];
  failAdd = false;
  failSet = false;
  /** Fails a write of this metadata key (the real failure of bw-rdcs.14 was on the retry count). */
  failKey: string | undefined;
  dropSet = false;

  constructor(beads: Issue[]) {
    super();
    for (const b of beads) {
      this.seed(b);
    }
  }

  /** Synchronous view onto this fake's current state, matching every test's `backend.beads[...]` access. */
  get beads(): Issue[] {
    return this.snapshot();
  }

  private tick(): Promise<void> {
    return new Promise((r) => setImmediate(r));
  }

  async ready() {
    await this.tick();
    return super.ready();
  }
  async list() {
    await this.tick();
    return super.list();
  }
  async show(id: string) {
    await this.tick();
    return super.show(id);
  }
  async addLabel(id: string, label: string) {
    await this.tick();
    if (this.failAdd) {
      throw new Error('bd down');
    }
    this.writes.push(`add ${id} ${label}`);
    await super.addLabel(id, label);
  }
  async removeLabel(id: string, label: string) {
    await this.tick();
    this.writes.push(`remove ${id} ${label}`);
    await super.removeLabel(id, label);
  }
  async setStatus(id: string, status: string) {
    await this.tick();
    this.writes.push(`status ${id} ${status}`);
    await super.setStatus(id, status);
  }
  async setMetadata(id: string, key: string, value: string) {
    await this.tick();
    if ((this.failSet && key === META_SLING) || key === this.failKey) {
      throw new Error('metadata write refused');
    }
    this.metaWrites.push(`${id} ${key}`);
    if (!(this.dropSet && key === META_SLING)) {
      await super.setMetadata(id, key, value);
    }
  }
  async unsetMetadata(id: string, key: string) {
    await this.tick();
    this.metaWrites.push(`${id} unset ${key}`);
    await super.unsetMetadata(id, key);
  }
  /** Each batched write, as the fields it touched; the parts still go through the overrides above. */
  readonly updates: string[] = [];
  async update(id: string, changes: IssueChanges) {
    this.updates.push(`${id} ${Object.keys(changes).sort().join(',')} ${Object.keys(changes.metadata ?? {}).sort().join(',')}`);
    await super.update(id, changes);
  }
}

class FakeTerminals implements SessionTerminals {
  readonly opened: { id: string; command: string; cwd?: string }[] = [];
  readonly focused: string[] = [];
  live = new Set<string>();
  failOpen = false;
  open(id: string, command: string, cwd?: string) {
    if (this.failOpen) {
      throw new Error('no shell');
    }
    this.opened.push(cwd === undefined ? { id, command } : { id, command, cwd });
    this.live.add(id);
  }
  focus(id: string) {
    this.focused.push(id);
    return this.live.has(id);
  }
  readonly shown: string[] = [];
  readonly hidden: string[] = [];
  show(id: string) {
    this.shown.push(id);
    return this.live.has(id);
  }
  hide(id: string) {
    this.hidden.push(id);
    return this.live.has(id);
  }
  isLive(id: string) {
    return this.live.has(id);
  }
  /** Explain the cost's plain terminals (bw-uzkw.4): never a session. */
  readonly plain: { id: string; command: string; cwd?: string }[] = [];
  openPlain(id: string, command: string, cwd?: string) {
    this.plain.push({ id, command, cwd });
  }
  readonly stopped: string[] = [];
  async stop(id: string): Promise<StopResult> {
    this.stopped.push(id);
    if (!this.live.has(id)) {
      return { stopped: false, reason: 'no-session', message: `${id} has no live session to stop` };
    }
    this.live.delete(id);
    return { stopped: true };
  }
}

class FakeWorkspaces implements BeadWorkspaces {
  readonly ensured: string[] = [];
  readonly discarded: BeadWorkspace[] = [];
  failEnsure = false;
  /** Thrown by `ensure` when set (bw-axzc.3). */
  ensureError: Error | undefined;
  async push() {}
  async discard(w: BeadWorkspace) {
    this.discarded.push(w);
  }
  async ensure(id: string): Promise<BeadWorkspace> {
    if (this.ensureError) {
      throw this.ensureError;
    }
    if (this.failEnsure) {
      throw new Error('git worktree failed');
    }
    this.ensured.push(id);
    return { branch: `bead/${id}`, path: `C:/repo/.beads/worktrees/${id}`, created: { branch: true, worktree: true } };
  }
}

function setup(
  beads: Issue[],
  max = 2,
  commandProblems: () => string[] = () => [],
  sessionCommand: () => string | undefined = () => undefined,
  pools: () => Readonly<Record<string, number>> = () => ({}),
  events?: { record(id: string, event: BeadEvent): Promise<void> },
) {
  const backend = new FakeBackend(beads);
  const terminals = new FakeTerminals();
  const workspaces = new FakeWorkspaces();
  let n = 0;
  const launcher = new Launcher(
    backend,
    terminals,
    () => max,
    commandProblems,
    sessionCommand,
    workspaces,
    () => `00000000-0000-4000-8000-00000000000${++n}`,
    undefined,
    undefined,
    undefined,
    events,
    undefined,
    pools,
  );
  return { backend, terminals, workspaces, launcher };
}

const reason = (r: unknown) => (r as { reason: string }).reason;
const message = (r: unknown) => (r as { message: string }).message;

suite('Launcher.launch', () => {
  test('a successful launch records dispatch_sling with the launch time, read back', async () => {
    const { backend, launcher } = setup([bead('bw-a')]);
    const before = Date.now();
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    const rec = decodeSling(String(backend.beads[0].metadata?.[META_SLING]));
    assert.deepStrictEqual(backend.metaWrites.filter((w) => w.endsWith('dispatch_sling')), ['bw-a dispatch_sling']);
    assert.ok(rec, 'record present and decodable');
    assert.ok(Date.parse(rec.at) >= before && Date.parse(rec.at) <= Date.now());
    assert.strictEqual(rec.rank, undefined);
    assert.strictEqual(rec.score, undefined);
  });

  test('sling creates the bead branch and worktree, sets in_progress and records branch, worktree and the chosen session id under dispatch_session (bw-rdcs.2 AC1)', async () => {
    const { backend, workspaces, terminals, launcher } = setup([bead('bw-a')]);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.deepStrictEqual(workspaces.ensured, ['bw-a']);
    const b = backend.beads[0];
    assert.strictEqual(b.status, 'in_progress');
    assert.strictEqual(b.metadata?.git_branch, 'bead/bw-a');
    assert.strictEqual(b.metadata?.git_worktree_path, 'C:/repo/.beads/worktrees/bw-a');
    assert.strictEqual(b.metadata?.[META_DISPATCH_SESSION], '00000000-0000-4000-8000-000000000001');
    assert.strictEqual(b.metadata?.claude_session_id, undefined, 'the global ownership tag is never stamped on a dispatched session');
    assert.strictEqual(META_DISPATCH_SESSION, 'dispatch_session');
    assert.strictEqual(terminals.opened[0].cwd, 'C:/repo/.beads/worktrees/bw-a');
    assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-running', 'status bw-a in_progress'], 'nothing in the launch path clears the session id or the label');
  });

  test('a slow Start session sample names the launch step that took the time (bw-zytd AC4)', async () => {
    const samples: LatencySample[] = [];
    const recorder = new ActionLatency({ sink: { append: (s) => void samples.push(s), flush: async () => undefined } });
    const slow = () => new Promise<void>((r) => setTimeout(r, 1100));
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), new FakeTerminals(), () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', undefined, undefined, undefined, undefined,
      async () => (await slow(), { repaired: true, ok: true }), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      slow);
    const sample = recorder.begin({ action: 'beadweaver.startSessionBead', beadId: 'bw-a', views: [] });
    assert.strictEqual((await sample.run(() => launcher.launch('bw-a', {}, undefined, { show: true }))).launched, true);
    sample.abandon('read');
    const phases = samples[0].phases ?? [];
    const took = (name: string) => phases.find((p) => p.name === name)?.durationMs ?? 0;
    assert.ok(took('launch: dependencies') >= 1000, JSON.stringify(phases));
    assert.ok(took('launch: baseline') >= 1000, JSON.stringify(phases));
  });

  test('the baseline of what is outside the worktree is recorded before the session starts, and its failure stops nothing (bw-dhns.1)', async () => {
    const terminals = new FakeTerminals();
    const recorded: unknown[] = [];
    const record = async (id: string, worktree: string, session: string, keep: boolean): Promise<void> => {
      recorded.push([id, worktree, session, keep, terminals.opened.length]);
      throw new Error('git is gone');
    };
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, record);
    assert.strictEqual((await launcher.launch('bw-a')).launched, true);
    assert.deepStrictEqual(recorded, [['bw-a', 'C:/repo/.beads/worktrees/bw-a', 'sid', false, 0]]);
    assert.strictEqual(terminals.opened.length, 1);
  });

  suite('the OS boundary cannot be set up (bw-dhns.11): the user chooses whether a session starts', () => {
    const make = (beads: Issue[], choice: 'detectOnly' | 'refuse', why: string | undefined) => {
      const backend = new FakeBackend(beads);
      const terminals = new FakeTerminals();
      const workspaces = new FakeWorkspaces();
      const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, workspaces, () => 'sid', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
        onUnavailable: () => choice,
        whyUnavailable: async () => why,
        name: 'linux',
      });
      return { backend, terminals, workspaces, launcher };
    };
    const queued = () => bead('bw-a', { status: 'in_progress', labels: ['dispatch-queued'] });
    const lost = () => bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'], metadata: { [META_DISPATCH_SESSION]: 'old', git_worktree_path: 'C:/repo/.beads/worktrees/bw-a' } });

    test('start with detection only: every start path opens a session', async () => {
      const fresh = make([bead('bw-a')], 'detectOnly', 'no boundary here');
      assert.strictEqual((await fresh.launcher.launch('bw-a')).launched, true);
      const waiting = make([queued()], 'detectOnly', 'no boundary here');
      assert.strictEqual((await waiting.launcher.startQueued('bw-a')).started, true);
      const again = make([lost()], 'detectOnly', 'no boundary here');
      assert.strictEqual((await again.launcher.relaunch('bw-a')).launched, true);
      assert.deepStrictEqual([fresh, waiting, again].map((m) => m.terminals.opened.length), [1, 1, 1]);
    });

    test('do not start: every start path is refused, names the reason and the setting, and changes nothing', async () => {
      const fresh = make([bead('bw-a')], 'refuse', 'no boundary here');
      const launched = await fresh.launcher.launch('bw-a');
      const waiting = make([queued()], 'refuse', 'no boundary here');
      const started = await waiting.launcher.startQueued('bw-a');
      const again = make([lost()], 'refuse', 'no boundary here');
      const relaunched = await again.launcher.relaunch('bw-a');
      const many = make([bead('bw-a')], 'refuse', 'no boundary here');
      const enqueued = await many.launcher.enqueueMany(['bw-a'], many.backend.beads);
      for (const r of [launched, started, relaunched, enqueued.refused[0]]) {
        assert.strictEqual(reason(r), 'no-boundary');
        assert.match(message(r), /no boundary here.*onNoBoundary is "refuse"/);
      }
      for (const m of [fresh, waiting, again, many]) {
        assert.deepStrictEqual([m.terminals.opened.length, m.workspaces.ensured.length, m.backend.writes.length, m.backend.metaWrites.length], [0, 0, 0, 0]);
      }
    });

    test('do not start: a session starts when the boundary can be set up', async () => {
      const m = make([bead('bw-a')], 'refuse', undefined);
      assert.strictEqual((await m.launcher.launch('bw-a')).launched, true);
    });

    test('switched off (bw-dhns.6): every start path opens a session and records detection only, whatever onNoBoundary says', async () => {
      const off = (beads: Issue[]) => {
        const backend = new FakeBackend(beads);
        const terminals = new FakeTerminals();
        const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
          off: () => true,
          onUnavailable: () => 'refuse',
          whyUnavailable: async () => assert.fail('nothing is set up when it is off'),
          name: 'windows',
        });
        return { backend, terminals, launcher };
      };
      const fresh = off([bead('bw-a')]);
      await fresh.launcher.launch('bw-a');
      const waiting = off([queued()]);
      await waiting.launcher.startQueued('bw-a');
      const again = off([lost()]);
      await again.launcher.relaunch('bw-a');
      assert.deepStrictEqual(
        [fresh, waiting, again].map((m) => [m.terminals.opened.length, m.backend.beads[0].metadata?.session_boundary]),
        [[1, 'detection-only'], [1, 'detection-only'], [1, 'detection-only']],
      );
    });

    const recorded = async (why: string | undefined): Promise<unknown[]> => {
      const fresh = make([bead('bw-a')], 'detectOnly', why);
      await fresh.launcher.launch('bw-a');
      const waiting = make([queued()], 'detectOnly', why);
      await waiting.launcher.startQueued('bw-a');
      const again = make([lost()], 'detectOnly', why);
      await again.launcher.relaunch('bw-a');
      return [fresh, waiting, again].map((m) => m.backend.beads[0].metadata?.session_boundary);
    };

    test('session_boundary records the boundary the session starts under, on every start path (bw-dhns.7)', async () => {
      assert.deepStrictEqual(await recorded(undefined), ['linux', 'linux', 'linux']);
    });

    test('the launch flags are asked with the boundary recorded for the session they start (bw-dhns.8)', async () => {
      const asked: Array<string | undefined> = [];
      const flags = (_id: string, _resume?: boolean, boundary?: string) => {
        asked.push(boundary);
        return '--flags';
      };
      for (const [beads, start] of [
        [[bead('bw-a')], (l: Launcher) => l.launch('bw-a')],
        [[queued()], (l: Launcher) => l.startQueued('bw-a')],
        [[lost()], (l: Launcher) => l.relaunch('bw-a')],
      ] as const) {
        const launcher = new Launcher(new FakeBackend([...beads]), new FakeTerminals(), () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', flags, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
          onUnavailable: () => 'detectOnly',
          whyUnavailable: async () => undefined,
          name: () => 'linux-unsealed',
        });
        await start(launcher);
      }
      assert.deepStrictEqual(asked, ['linux-unsealed', 'linux-unsealed', 'linux-unsealed']);
    });

    test('session_boundary records detection only when the boundary cannot be set up (bw-dhns.7)', async () => {
      assert.deepStrictEqual(await recorded('no boundary here'), ['detection-only', 'detection-only', 'detection-only']);
    });

    test('session_boundary records detection only for a sessionCommand that drops the launch flags (bw-dhns.7)', async () => {
      const backend = new FakeBackend([bead('bw-a')]);
      const launcher = new Launcher(backend, new FakeTerminals(), () => 2, () => [], () => 'my-agent {id}', new FakeWorkspaces(), () => 'sid', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
        onUnavailable: () => 'detectOnly',
        whyUnavailable: async () => undefined,
        name: 'linux',
      });
      await launcher.launch('bw-a');
      assert.strictEqual(backend.beads[0].metadata?.session_boundary, 'detection-only');
    });
  });

  suite('the Windows boundary: what the bead records when the launcher runs and when it cannot (bw-dhns.6)', () => {
    const make = (choice: 'detectOnly' | 'refuse', prepare: () => Promise<Prepared>) => {
      const backend = new FakeBackend([bead('bw-a')]);
      const terminals = new FakeTerminals();
      const windows = new WindowsBoundary(() => ({ beadsDir: 'C:/repo/.beads', beadweaverHome: 'C:/home/.beadweaver', hiddenPaths: [], writeGate: '' }), { platform: 'win32', prepare, shell: () => 'pwsh.exe' });
      const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
        onUnavailable: () => choice,
        whyUnavailable: () => windows.unavailable(),
        name: WINDOWS_BOUNDARY,
      });
      return { backend, terminals, launcher };
    };
    const built = async (): Promise<Prepared> => ({ launcher: 'C:/l.exe', gitRoot: 'C:/git', claude: 'C:/claude.exe' });
    const broken = async (): Promise<Prepared> => {
      throw new Error('the launcher did not compile');
    };

    test('a launcher that runs: the bead records windows', async () => {
      const m = make('refuse', built);
      assert.strictEqual((await m.launcher.launch('bw-a')).launched, true);
      assert.strictEqual(m.backend.beads[0].metadata?.session_boundary, 'windows');
    });

    test('a launcher that cannot run, start with detection only: the session starts and the bead records detection only', async () => {
      const m = make('detectOnly', broken);
      assert.strictEqual((await m.launcher.launch('bw-a')).launched, true);
      assert.deepStrictEqual([m.terminals.opened.length, m.backend.beads[0].metadata?.session_boundary], [1, 'detection-only']);
    });

    test('a launcher that cannot run, do not start: no session, and the refusal names why', async () => {
      const m = make('refuse', broken);
      const r = await m.launcher.launch('bw-a');
      assert.deepStrictEqual([reason(r), m.terminals.opened.length], ['no-boundary', 0]);
      assert.match(message(r), /the launcher did not compile/);
    });
  });

  test('the session runs in the bead terminal as the interactive claude with the recorded --session-id', async () => {
    const { terminals, launcher } = setup([bead('bw-a')]);
    await launcher.launch('bw-a');
    assert.deepStrictEqual(terminals.opened, [
      { id: 'bw-a', command: `claude ${dispatchPermissionFlags([])} --name "bead bw-a" --session-id 00000000-0000-4000-8000-000000000001 "/beadweaver-kit:bw-dispatch bw-a"`, cwd: 'C:/repo/.beads/worktrees/bw-a' },
    ]);
  });

  test('the permission flags come from the launcher setting (build commands included) and precede the prompt (bw-napf)', async () => {
    const terminals = new FakeTerminals();
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', () => '--PERMS');
    await launcher.launch('bw-a');
    assert.strictEqual(terminals.opened[0].command, 'claude --PERMS --name "bead bw-a" --session-id sid "/beadweaver-kit:bw-dispatch bw-a"');
  });

  test('bw-dispatch via plugin: a launch with the Stealth command name runs the plugin-delivered command (bw-dfsv.3)', async () => {
    const terminals = new FakeTerminals();
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', () => '--PERMS', () => 'C:/ext/handoff.js', undefined, undefined, undefined, undefined, undefined, undefined, () => 'beadweaver-kit:bw-dispatch');
    await launcher.launch('bw-a');
    assert.strictEqual(terminals.opened[0].command, 'claude --PERMS --name "bead bw-a" --session-id sid "/beadweaver-kit:bw-dispatch bw-a C:/ext/handoff.js"');
  });

  test('the flags are asked for with the bead (bw-qjxw.1)', async () => {
    const terminals = new FakeTerminals();
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', (id: string) => `--PERMS:${id}`);
    await launcher.launch('bw-a');
    assert.strictEqual(terminals.opened[0].command, 'claude --PERMS:bw-a --name "bead bw-a" --session-id sid "/beadweaver-kit:bw-dispatch bw-a"');
  });

  suite('A Lite launch never builds a claude -p command or an MCP ask config (bw-eptd.7 AC2)', () => {
    const SID = '00000000-0000-4000-8000-000000000009';
    /** The flags a real extension passes: the real deny list, an isolation file, auto mode. */
    const real = () => dispatchPermissionFlags([], '/ext/handoff.js', [], 'C:/store/isolation.json', 'auto', '/ext/plugin');
    const noBackground = (command: string) => {
      assert.doesNotMatch(command, /\bclaude -p\b/, command);
      assert.doesNotMatch(command, /--mcp-config|--strict-mcp-config|--permission-prompt-tool/, command);
    };
    const lost = () => bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'], metadata: { git_worktree_path: '/wt', [META_DISPATCH_SESSION]: SID } });
    const queued = () => bead('bw-a', { status: 'in_progress', labels: ['dispatch-queued'] });
    const make = (issue: Issue) => {
      const backend = new FakeBackend([issue]);
      const terminals = new FakeTerminals();
      const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => SID, real, () => '/ext/handoff.js');
      return { backend, terminals, launcher };
    };

    test('launch, Start session, relaunch, a queue start and Show Session each open the interactive TUI in the bead terminal', async () => {
      const launched = make(bead('bw-a'));
      await launched.launcher.launch('bw-a');
      const shown = make(bead('bw-a'));
      await shown.launcher.launch('bw-a', {}, undefined, { show: true });
      const relaunched = make(lost());
      await relaunched.launcher.relaunch('bw-a');
      const started = make(queued());
      assert.deepStrictEqual(await started.launcher.startQueued('bw-a'), { started: true });
      const resumed = make(lost());
      assert.deepStrictEqual(await resumed.launcher.showSession('bw-a'), { shown: true, resumed: true });
      for (const { terminals } of [launched, shown, relaunched, started, resumed]) {
        assert.strictEqual(terminals.opened.length, 1);
        assert.match(terminals.opened[0].command, /^claude --permission-mode auto /);
        noBackground(terminals.opened[0].command);
      }
    });

    test('the real flags still carry the deny list with PowerShell twins and the isolation settings', async () => {
      const { terminals, launcher } = make(bead('bw-a'));
      await launcher.launch('bw-a');
      const command = terminals.opened[0].command;
      assert.match(command, /"Bash\(git push:\*\)"/);
      assert.match(command, /"PowerShell\(git push:\*\)"/);
      assert.match(command, /--setting-sources "project,local" --settings "C:\/store\/isolation\.json"/);
    });

    test('dispatchPermissionFlags has no ask config to give: no argument of it adds one', () => {
      noBackground(dispatchPermissionFlags(['npm test'], '/ext/handoff.js', ['make'], 'C:/store/isolation.json', 'manual', '/ext/plugin'));
    });

    test('the launcher has no background path left to take', () => {
      assert.strictEqual((Launcher.prototype as unknown as Record<string, unknown>).resume, undefined);
      assert.strictEqual((Launcher.prototype as unknown as Record<string, unknown>).connect, undefined);
    });

    test('a terminal that cannot open rolls the launch back', async () => {
      const { backend, terminals, launcher } = make(bead('bw-a'));
      terminals.failOpen = true;
      await assert.rejects(launcher.launch('bw-a'), /no shell/);
      const issue = await backend.show('bw-a');
      assert.ok(!(issue.labels ?? []).includes('dispatch-running'));
      assert.strictEqual(issue.status, 'open');
    });

    test('a custom sessionCommand is opened in the terminal too, its {permissions} the same flags', async () => {
      const terminals = new FakeTerminals();
      const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => 'mycl {permissions} {id}', new FakeWorkspaces(), () => 'sid', (id: string) => `--PERMS:${id}`);
      await launcher.launch('bw-a');
      assert.strictEqual(terminals.opened[0].command, 'mycl --PERMS:bw-a bw-a');
    });
  });

  test('a store preflight failure refuses the launch with its message and starts nothing (bw-chny)', async () => {
    const terminals = new FakeTerminals();
    const store = async () => {
      throw new BackendError('store-mismatch', 'declares embedded but bd will use shared Dolt server');
    };
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', () => '--PERMS', () => undefined, store);
    const r = await launcher.launch('bw-a');
    assert.deepStrictEqual(r, { launched: false, reason: 'store-unsafe', message: 'declares embedded but bd will use shared Dolt server' });
    assert.strictEqual(terminals.opened.length, 0);
  });

  test('a blocks config finding refuses the launch; a notice does not (bw-memb)', async () => {
    const mk = (severity: 'blocks' | 'notice') => {
      const terminals = new FakeTerminals();
      const finding = { code: 'not-signed-in' as const, severity, file: '', message: 'sign in to Claude Code' };
      const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', () => '--PERMS', () => undefined, undefined, undefined, undefined, () => ({}), undefined, async () => [finding]);
      return { terminals, launcher };
    };
    const blocked = mk('blocks');
    assert.deepStrictEqual(await blocked.launcher.launch('bw-a'), { launched: false, reason: 'config-blocked', message: 'sign in to Claude Code' });
    assert.strictEqual(blocked.terminals.opened.length, 0);
    const noticed = mk('notice');
    assert.strictEqual((await noticed.launcher.launch('bw-a')).launched, true);
  });

  test('launch refuses with the preflight message when a prerequisite is missing, and starts nothing (bw-thax.1)', async () => {
    const terminals = new FakeTerminals();
    const finding = preflightFinding({ missing: ['git'], signedIn: undefined, verifyCommands: ['npm test'] })!;
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', () => '--PERMS', () => undefined, undefined, undefined, undefined, () => ({}), undefined, async () => [finding]);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: false, reason: 'config-blocked', message: finding.message });
    assert.ok(finding.message.includes('git is not installed'));
    assert.strictEqual(terminals.opened.length, 0);
  });

  test('a passing store preflight changes nothing (bw-chny)', async () => {
    const terminals = new FakeTerminals();
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', () => '--PERMS', () => undefined, async () => undefined);
    assert.strictEqual((await launcher.launch('bw-a')).launched, true);
  });

  test('a custom session command places the flags with {permissions}; without the placeholder it gets none (bw-napf)', async () => {
    const withIt = setup([bead('bw-a')], 2, () => [], () => 'mycl {permissions} --sid {session} {id}');
    await withIt.launcher.launch('bw-a');
    assert.strictEqual(withIt.terminals.opened[0].command, `mycl ${dispatchPermissionFlags([])} --sid 00000000-0000-4000-8000-000000000001 bw-a`);
    const without = setup([bead('bw-a')], 2, () => [], () => 'mycl {id}');
    await without.launcher.launch('bw-a');
    assert.strictEqual(without.terminals.opened[0].command, 'mycl bw-a');
  });

  test('sling resets the retry count: a bead slung again starts with a full retry budget (bw-rdcs.5 AC4)', async () => {
    const { backend, launcher } = setup([bead('bw-a', { metadata: { [META_RETRY_COUNT]: '1' } })]);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.strictEqual(backend.beads[0].metadata?.[META_RETRY_COUNT], '0');
  });

  test('a failed workspace creation writes nothing and starts nothing', async () => {
    const { backend, workspaces, terminals, launcher } = setup([bead('bw-a')]);
    workspaces.failEnsure = true;
    await assert.rejects(launcher.launch('bw-a'), /git worktree failed/);
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('launch records the rank and score breakdown when given', async () => {
    const { backend, launcher } = setup([bead('bw-a')]);
    await launcher.launch('bw-a', { rank: 2, score: { priority: 1, age_days: 3.5 } });
    const rec = decodeSling(String(backend.beads[0].metadata?.[META_SLING]));
    assert.strictEqual(rec?.rank, 2);
    assert.deepStrictEqual(rec?.score, { priority: 1, age_days: 3.5 });
  });

  test('refused and failed launches write no sling record', async () => {
    const refused = setup([bead('bw-a', { acceptanceCriteria: '' })]);
    await refused.launcher.launch('bw-a');
    assert.strictEqual(refused.backend.beads[0].metadata?.[META_SLING], undefined);

    const failed = setup([bead('bw-b')]);
    failed.terminals.failOpen = true;
    await assert.rejects(failed.launcher.launch('bw-b'));
    assert.strictEqual(failed.backend.beads[0].metadata?.[META_SLING], undefined);
    // bw-kmvu: the record goes in with the claim, so a failed launch wrote it and then took it back out.
    assert.deepStrictEqual(failed.backend.metaWrites.filter((w) => w.endsWith('dispatch_sling')), ['bw-b dispatch_sling', 'bw-b unset dispatch_sling']);
  });

  test('a sling record that cannot be written fails the claim (it is one write with the label) and rolls everything back', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')]);
    backend.failSet = true;
    await assert.rejects(launcher.launch('bw-a'), /metadata write refused/);
    assert.strictEqual(terminals.opened.length, 0, 'no session was opened');
    assert.deepStrictEqual([backend.beads[0].status, backend.beads[0].labels], ['open', []]);
    assert.strictEqual(backend.beads[0].metadata?.[META_SLING], undefined);
  });

  test('launches an eligible bead with no metadata.footprint: label written, then session started running /bw-dispatch', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')]);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-running', 'status bw-a in_progress']);
    assert.strictEqual(terminals.opened.length, 1);
  });

  test('beadweaver.lite.sessionCommand replaces the claude command, {id} substituted, and skips the /bw-dispatch shadow check', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')], 2, () => ['/bw-dispatch is missing: x'], () => 'node fake.js {id} --again {id}');
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-running', 'status bw-a in_progress']);
    assert.deepStrictEqual(terminals.opened.map((o) => o.command), ['node fake.js bw-a --again bw-a']);
  });

  test('refuses when the command would not run as shipped, naming why; no label write, no terminal', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')], 2, () => ['/bw-dispatch is shadowed by ~/.claude/commands/bw-dispatch.md']);
    const result = await launcher.launch('bw-a');
    assert.strictEqual(result.launched, false);
    assert.strictEqual(reason(result), 'command-shadowed');
    assert.match(message(result), /shadowed by ~\/\.claude\/commands\/bw-dispatch\.md/);
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('refuses an ineligible bead, naming every reason; no write, no terminal', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a', { acceptanceCriteria: '' })]);
    const result = await launcher.launch('bw-a');
    assert.strictEqual(result.launched, false);
    assert.strictEqual(reason(result), 'ineligible');
    assert.match(message(result), /acceptance/);
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('human-only (bw-jbnb.9): a ready bead labelled human-only is not launched; the reason says to work it with /bead', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a', { labels: ['human-only'] })]);
    const result = await launcher.launch('bw-a');
    assert.strictEqual(result.launched, false);
    assert.strictEqual(reason(result), 'ineligible');
    assert.ok(message(result).includes('human-only: work it with /bead'), message(result));
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('human-only (bw-jbnb.9): a blocked bead labelled human-only is refused, not queued behind its blockers', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-x'), bead('bw-a', { labels: ['human-only'], dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }] })]);
    const result = await launcher.launch('bw-a');
    assert.strictEqual(reason(result), 'ineligible');
    assert.ok(message(result).includes('human-only: work it with /bead'), message(result));
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('refuses a bead that is not ready (already in progress, or unknown)', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a', { status: 'in_progress' })]);
    assert.strictEqual(reason(await launcher.launch('bw-a')), 'not-ready');
    assert.strictEqual(reason(await launcher.launch('bw-zzz')), 'not-ready');
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.opened, []);
  });

  suite('a blocked bead is queued behind its blockers (bw-fuzw)', () => {
    const blockedOn = (...ids: string[]) => ids.map((dependsOnId) => ({ dependsOnId, type: 'blocks' }));

    test('queues it as dispatch-queued, in_progress, wait reason blocked, with a sling record; no workspace or session', async () => {
      const { backend, terminals, workspaces, launcher } = setup([bead('bw-x'), bead('bw-a', { dependencies: blockedOn('bw-x') })]);
      const result = await launcher.launch('bw-a', { rank: 4 });
      assert.deepStrictEqual(result, { launched: true, queued: true });
      const b = backend.beads.find((x) => x.id === 'bw-a')!;
      assert.strictEqual(b.status, 'in_progress');
      assert.deepStrictEqual(b.labels, ['dispatch-queued']);
      assert.strictEqual(b.metadata?.dispatch_wait_reason, 'blocked');
      assert.strictEqual(decodeSling(b.metadata?.[META_SLING] as string)?.rank, 4);
      assert.deepStrictEqual(workspaces.ensured, []);
      assert.deepStrictEqual(terminals.opened, []);
    });

    // bw-ukrn: bd ready omits a child of a blocked parent (bw-mmvr), so an inherited blocker queues it the same way.
    for (const [name, chain] of [
      ['parent-blocked', [bead('bw-epic', { issueType: 'epic', dependencies: blockedOn('bw-x') })]],
      ['grandparent-blocked', [bead('bw-top', { issueType: 'epic', dependencies: blockedOn('bw-x') }), bead('bw-epic', { issueType: 'epic', parent: 'bw-top' })]],
    ] as const) {
      test(`${name}: a bead whose only open blocker is inherited is queued with wait reason blocked, not refused (bw-ukrn)`, async () => {
        const { backend, terminals, launcher } = setup([bead('bw-x'), ...chain, bead('bw-a', { parent: 'bw-epic' })]);
        assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true, queued: true });
        const b = backend.beads.find((x) => x.id === 'bw-a')!;
        assert.deepStrictEqual(b.labels, ['dispatch-queued']);
        assert.strictEqual(b.metadata?.dispatch_wait_reason, 'blocked');
        assert.deepStrictEqual(terminals.opened, []);
      });
    }

    test('blocked wins over the cap: the reason recorded is blocked, not sessions', async () => {
      const running = bead('bw-r', { status: 'in_progress', labels: ['dispatch-running'] });
      const { backend, launcher } = setup([running, bead('bw-x'), bead('bw-a', { dependencies: blockedOn('bw-x') })], 1);
      assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true, queued: true });
      assert.strictEqual(backend.beads.find((x) => x.id === 'bw-a')!.metadata?.dispatch_wait_reason, 'blocked');
    });

    test('a blocked bead that is also ineligible is refused as ineligible, writing nothing', async () => {
      const { backend, launcher } = setup([bead('bw-x'), bead('bw-a', { acceptanceCriteria: '', dependencies: blockedOn('bw-x') })]);
      assert.strictEqual(reason(await launcher.launch('bw-a')), 'ineligible');
      assert.deepStrictEqual(backend.writes, []);
    });

    test('a blocked bead already carrying a dispatch label is refused, not queued twice', async () => {
      const { backend, launcher } = setup([bead('bw-x'), bead('bw-a', { labels: ['dispatch-queued'], dependencies: blockedOn('bw-x') })]);
      assert.strictEqual((await launcher.launch('bw-a')).launched, false);
      assert.deepStrictEqual(backend.writes, []);
    });
  });

  test('queues, rather than refusing, when running sessions are at the cap (bw-hjrn.3)', async () => {
    const running = (id: string) => bead(id, { status: 'in_progress', labels: ['dispatch-running'] });
    const { backend, terminals, workspaces, launcher } = setup([running('bw-r1'), running('bw-r2'), bead('bw-a')], 2);
    const before = Date.now();
    const result = await launcher.launch('bw-a');
    assert.deepStrictEqual(result, { launched: true, queued: true });
    const b = backend.beads.find((x) => x.id === 'bw-a')!;
    assert.strictEqual(b.status, 'in_progress');
    assert.deepStrictEqual(b.labels, ['dispatch-queued']);
    assert.strictEqual(b.metadata?.dispatch_wait_reason, 'sessions');
    const rec = decodeSling(String(b.metadata?.[META_SLING]));
    assert.ok(rec, 'sling record present and decodable');
    assert.ok(Date.parse(rec.at) >= before && Date.parse(rec.at) <= Date.now());
    // No workspace or session is created yet: the wait queue starts it once a slot frees.
    assert.deepStrictEqual(workspaces.ensured, []);
    assert.deepStrictEqual(terminals.opened, []);
    assert.deepStrictEqual(terminals.opened, []);
  });

  suite('resource pools (rule 4, bw-hjrn.4)', () => {
    test('a bead needing a full pool queues with wait reason pool:<name>, not refused', async () => {
      const holder = bead('bw-g', { status: 'in_progress', labels: ['dispatch-running', 'pool:gpu'] });
      const { backend, terminals, workspaces, launcher } = setup([holder, bead('bw-a', { labels: ['pool:gpu'] })], 5, undefined, undefined, () => ({ gpu: 1 }));
      const result = await launcher.launch('bw-a');
      assert.deepStrictEqual(result, { launched: true, queued: true });
      const b = backend.beads.find((x) => x.id === 'bw-a')!;
      assert.deepStrictEqual(b.labels, ['pool:gpu', 'dispatch-queued']);
      assert.strictEqual(b.metadata?.dispatch_wait_reason, 'pool:gpu');
      assert.deepStrictEqual(workspaces.ensured, []);
      assert.deepStrictEqual(terminals.opened, []);
    });

    test('a pool with room: launches normally', async () => {
      const holder = bead('bw-g', { status: 'in_progress', labels: ['dispatch-running', 'pool:gpu'] });
      const { terminals, launcher } = setup([holder, bead('bw-a', { labels: ['pool:gpu'] })], 5, undefined, undefined, () => ({ gpu: 2 }));
      assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
      assert.strictEqual(terminals.opened.length, 1);
    });

    test('a bead whose pool is full and also ineligible for another reason is refused as ineligible, not queued', async () => {
      const holder = bead('bw-g', { status: 'in_progress', labels: ['dispatch-running', 'pool:gpu'] });
      const { backend, launcher } = setup([holder, bead('bw-a', { labels: ['pool:gpu'], acceptanceCriteria: '' })], 5, undefined, undefined, () => ({ gpu: 1 }));
      assert.strictEqual(reason(await launcher.launch('bw-a')), 'ineligible');
      assert.deepStrictEqual(backend.writes, []);
    });

    test('the wait queue (startQueued) re-checks the pool: still queued while full, starts once a unit frees, rewriting the reason', async () => {
      const holder = bead('bw-g', { status: 'in_progress', labels: ['dispatch-running', 'pool:gpu'] });
      const queued = bead('bw-a', { status: 'in_progress', labels: ['dispatch-queued', 'pool:gpu'], metadata: { dispatch_wait_reason: 'pool:gpu', [META_SLING]: '2020-01-01T00:00:00.000Z' } });
      let size = 1;
      const { backend, terminals, launcher } = setup([holder, queued], 5, undefined, undefined, () => ({ gpu: size }));
      const stillFull = await launcher.startQueued('bw-a');
      assert.deepStrictEqual(stillFull, { started: false, reason: 'pool', message: 'pool "gpu" has no free unit (1/1 in use)', waitReason: 'pool:gpu' });
      assert.deepStrictEqual(backend.beads.find((b) => b.id === 'bw-a')!.labels, ['dispatch-queued', 'pool:gpu']);
      size = 2;
      assert.deepStrictEqual(await launcher.startQueued('bw-a'), { started: true });
      assert.deepStrictEqual(backend.beads.find((b) => b.id === 'bw-a')!.labels, ['pool:gpu', 'dispatch-running']);
      assert.strictEqual(terminals.opened.length, 1);
    });

    test('a pool bead unblocked by the cap once its pool frees has its wait reason moved to sessions', async () => {
      const running = bead('bw-r', { status: 'in_progress', labels: ['dispatch-running'] });
      const queued = bead('bw-a', { status: 'in_progress', labels: ['dispatch-queued', 'pool:gpu'], metadata: { dispatch_wait_reason: 'pool:gpu', [META_SLING]: '2020-01-01T00:00:00.000Z' } });
      const { backend, launcher } = setup([running, queued], 1, undefined, undefined, () => ({ gpu: 5 }));
      assert.strictEqual((await launcher.startQueued('bw-a')).started, false);
      assert.strictEqual(backend.beads.find((b) => b.id === 'bw-a')!.metadata?.dispatch_wait_reason, 'sessions');
    });
  });

  suite('a plan pool slot is held until the bead lands (bw-sstr.2)', () => {
    const planPools = () => ({ 'plan-jbnb-1': 1 });

    test('a plan pool slot is held until the first bead is merged: the second stays queued past handoff, then starts', async () => {
      const first = bead('bw-x', { status: 'in_progress', labels: ['dispatch-running', 'pool:plan-jbnb-1'] });
      const second = bead('bw-y', { labels: ['pool:plan-jbnb-1'] });
      const { backend, terminals, launcher } = setup([first, second], 5, undefined, undefined, planPools);
      assert.deepStrictEqual(await launcher.launch('bw-y'), { launched: true, queued: true });
      const x = backend.beads.find((b) => b.id === 'bw-x')!;
      // The first hands off: its session ends, but it has not landed on main.
      x.labels = ['pool:plan-jbnb-1', 'dispatch-needs-merge'];
      const waiting = await launcher.startQueued('bw-y');
      assert.strictEqual(waiting.started, false);
      assert.strictEqual(terminals.opened.length, 0);
      assert.deepStrictEqual(backend.beads.find((b) => b.id === 'bw-y')!.labels, ['pool:plan-jbnb-1', 'dispatch-queued']);
      // Merged: the queue closes it with merged_commit.
      x.status = 'closed';
      x.labels = ['pool:plan-jbnb-1'];
      x.metadata = { merged_commit: 'abc1234' };
      assert.deepStrictEqual(await launcher.startQueued('bw-y'), { started: true });
      assert.strictEqual(terminals.opened.length, 1);
      assert.deepStrictEqual(backend.beads.find((b) => b.id === 'bw-y')!.labels, ['pool:plan-jbnb-1', 'dispatch-running']);
    });

    test('a plan pool slot is held until merged by every waiting state, but not by a queued bead or a merged one awaiting cleanup', async () => {
      for (const state of ['dispatch-verifying', 'dispatch-needs-merge', 'dispatch-merging', 'dispatch-failed', 'dispatch-needs-input', 'dispatch-human']) {
        const holder = bead('bw-x', { status: 'in_progress', labels: ['pool:plan-jbnb-1', state] });
        const { launcher } = setup([holder, bead('bw-y', { labels: ['pool:plan-jbnb-1'] })], 5, undefined, undefined, planPools);
        assert.deepStrictEqual(await launcher.launch('bw-y'), { launched: true, queued: true }, state);
      }
      for (const state of ['dispatch-queued', 'dispatch-cleanup-pending']) {
        const other = bead('bw-x', { status: 'in_progress', labels: ['pool:plan-jbnb-1', state] });
        const { launcher } = setup([other, bead('bw-y', { labels: ['pool:plan-jbnb-1'] })], 5, undefined, undefined, planPools);
        assert.deepStrictEqual(await launcher.launch('bw-y'), { launched: true }, state);
      }
    });

    test('a plan pool slot is held until merged only for plan-* pools: a declared non-plan pool frees at handoff, as today', async () => {
      const first = bead('bw-x', { status: 'in_progress', labels: ['pool:gpu', 'dispatch-needs-merge'] });
      const { launcher } = setup([first, bead('bw-y', { labels: ['pool:gpu'] })], 5, undefined, undefined, () => ({ gpu: 1 }));
      assert.deepStrictEqual(await launcher.launch('bw-y'), { launched: true });
    });

    test('bw-ayyu: the wait reason holds only the pool; the holder changing state writes nothing to the waiting bead', async () => {
      const first = bead('bw-x', { status: 'in_progress', labels: ['dispatch-running', 'pool:plan-jbnb-1'] });
      const { backend, launcher } = setup([first, bead('bw-y', { labels: ['pool:plan-jbnb-1'] })], 5, undefined, undefined, planPools);
      await launcher.launch('bw-y');
      const y = () => backend.beads.find((b) => b.id === 'bw-y')!;
      assert.strictEqual(y().metadata?.dispatch_wait_reason, 'pool:plan-jbnb-1');
      const writes: string[] = [];
      const setMetadata = backend.setMetadata.bind(backend);
      backend.setMetadata = async (id: string, key: string, value: string) => {
        writes.push(`${id}:${key}`);
        return setMetadata(id, key, value);
      };
      for (const label of ['dispatch-verifying', 'dispatch-needs-merge', 'dispatch-failed']) {
        backend.beads.find((b) => b.id === 'bw-x')!.labels = ['pool:plan-jbnb-1', label];
        const r = await launcher.startQueued('bw-y');
        assert.strictEqual(r.started, false, label);
        assert.strictEqual(r.started === false && r.reason, 'pool', label);
      }
      assert.deepStrictEqual(writes, [], 'no setMetadata call on the waiting bead');
      assert.strictEqual(y().metadata?.dispatch_wait_reason, 'pool:plan-jbnb-1');
    });

    test('bw-ayyu: a legacy `held by` value for the same pool is left as it is, not rewritten', async () => {
      const first = bead('bw-x', { status: 'in_progress', labels: ['dispatch-running', 'pool:plan-jbnb-1'] });
      const queued = bead('bw-y', { status: 'in_progress', labels: ['dispatch-queued', 'pool:plan-jbnb-1'], metadata: { dispatch_wait_reason: 'pool:plan-jbnb-1 held by bw-x (running)', [META_SLING]: '2020-01-01T00:00:00.000Z' } });
      const { backend, launcher } = setup([first, queued], 5, undefined, undefined, planPools);
      assert.strictEqual((await launcher.startQueued('bw-y')).started, false);
      assert.strictEqual(backend.beads.find((b) => b.id === 'bw-y')!.metadata?.dispatch_wait_reason, 'pool:plan-jbnb-1 held by bw-x (running)');
    });
  });

  test('only dispatch-running counts towards the cap (not dispatch-human), and the cap is read at each launch', async () => {
    const human = bead('bw-h', { status: 'in_progress', labels: ['dispatch-human'] });
    let max = 1;
    const backend = new FakeBackend([human, bead('bw-a'), bead('bw-b'), bead('bw-c')]);
    const launcher = new Launcher(backend, new FakeTerminals(), () => max, () => [], () => undefined, new FakeWorkspaces());
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.deepStrictEqual(await launcher.launch('bw-b'), { launched: true, queued: true });
    max = 2;
    // Raising the cap does not retroactively start bw-b (that is the wait queue's job, waitQueue.test.ts); it
    // still only unblocks a fresh sling.
    assert.deepStrictEqual(await launcher.launch('bw-c'), { launched: true });
  });

  test('dispatch-retrying also counts towards the cap, matching the model\'s usesSlot (bw-vczt.2)', async () => {
    const retrying = bead('bw-rt', { status: 'in_progress', labels: ['dispatch-retrying'] });
    const { launcher } = setup([retrying, bead('bw-a')], 1);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true, queued: true });
  });

  test('two concurrent launches over the cap: exactly one starts, the other is queued', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a'), bead('bw-b')], 1);
    const results = await Promise.all([launcher.launch('bw-a'), launcher.launch('bw-b')]);
    assert.strictEqual(results.filter((r) => r.launched && !('queued' in r && r.queued)).length, 1, 'exactly one really started');
    assert.strictEqual(results.filter((r) => r.launched && 'queued' in r && r.queued).length, 1, 'the other was queued');
    assert.strictEqual(terminals.opened.length, 1);
    assert.deepStrictEqual(backend.beads.filter((b) => (b.labels ?? []).includes('dispatch-queued')).map((b) => b.id).length, 1);
  });

  test('two concurrent launches of the same bead: exactly one wins', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')], 5);
    const results = await Promise.all([launcher.launch('bw-a'), launcher.launch('bw-a')]);
    assert.strictEqual(results.filter((r) => r.launched).length, 1);
    assert.strictEqual(backend.writes.length, 2);
    assert.strictEqual(terminals.opened.length, 1);
  });

  test('a failed label write opens no terminal and rejects; the next launch is not blocked by it', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')]);
    backend.failAdd = true;
    await assert.rejects(launcher.launch('bw-a'), /bd down/);
    assert.deepStrictEqual(terminals.opened, []);
    backend.failAdd = false;
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
  });

  // bw-vzhd.14: each bd write is ~0.5-1 s; the claim was seven of them, now one.
  test('a launch claims the bead (running label, in_progress, its workspace metadata) in ONE batched write', async () => {
    const { backend, launcher } = setup([bead('bw-a')]);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.deepStrictEqual(backend.updates.filter((u) => u.includes('addLabels')), [
      `bw-a addLabels,metadata,status ${[META_DISPATCH_SESSION, META_DISPATCH_STARTED_AT, META_RETRY_COUNT, META_SLING, 'git_branch', 'git_worktree_path', 'session_boundary'].sort().join(',')}`,
    ]);
    const b = backend.beads[0];
    assert.deepStrictEqual([b.status, b.labels], ['in_progress', ['dispatch-running']]);
  });

  test('a failed terminal open rolls the label back and rejects, so the bead is not stuck running', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')]);
    terminals.failOpen = true;
    await assert.rejects(launcher.launch('bw-a'), /no shell/);
    assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-running', 'status bw-a in_progress', 'remove bw-a dispatch-running', 'status bw-a open']);
  });

  test('a failed sling rolls back everything the launch created: label, status, metadata, branch and worktree (bw-rdcs.14 AC3)', async () => {
    for (const fail of ['retry', 'start'] as const) {
      const { backend, terminals, workspaces, launcher } = setup([bead('bw-a')]);
      if (fail === 'retry') {
        backend.failKey = META_RETRY_COUNT;
      } else {
        terminals.failOpen = true;
      }
      await assert.rejects(launcher.launch('bw-a'), fail === 'retry' ? /metadata write refused/ : /no shell/);
      const b = backend.beads[0];
      assert.strictEqual(b.status, 'open', fail);
      assert.deepStrictEqual(b.labels, [], fail);
      assert.deepStrictEqual(b.metadata ?? {}, {}, `${fail}: no half-written metadata`);
      assert.deepStrictEqual(workspaces.discarded.map((w) => w.branch), ['bead/bw-a'], `${fail}: the created branch and worktree are discarded`);
    }
  });

  test('a failed sling restores a retry count and workspace metadata the bead already had, and discards only what was created (bw-rdcs.14 AC3)', async () => {
    const { backend, terminals, workspaces, launcher } = setup([bead('bw-a', { metadata: { [META_RETRY_COUNT]: '2', git_branch: 'bead/old' } })]);
    workspaces.ensure = async (id: string) => ({ branch: `bead/${id}`, path: `C:/repo/.beads/worktrees/${id}`, created: { branch: false, worktree: true } });
    terminals.failOpen = true;
    await assert.rejects(launcher.launch('bw-a'), /no shell/);
    assert.deepStrictEqual(backend.beads[0].metadata, { [META_RETRY_COUNT]: '2', git_branch: 'bead/old' });
    assert.deepStrictEqual(workspaces.discarded.map((w) => w.created), [{ branch: false, worktree: true }]);
  });

  test('a rollback step that fails does not hide the original error, and is named in it (bw-rdcs.14 AC3)', async () => {
    const { terminals, workspaces, launcher } = setup([bead('bw-a')]);
    terminals.failOpen = true;
    workspaces.discard = async () => {
      throw new Error('worktree is locked');
    };
    await assert.rejects(launcher.launch('bw-a'), (e: Error) => /no shell/.test(e.message) && /worktree is locked/.test(e.message));
  });

  test('rejects an id that is not safe on a command line, before any call', async () => {
    const { backend, terminals, launcher } = setup([]);
    await assert.rejects(launcher.launch('bw-a" ; calc'), /Not a valid/);
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.opened, []);
  });
});

suite('bw-jhhv.1: --plugin-dir flows through launch and Show Session', () => {
  const PLUGIN_FLAGS = () => '--PERMS --plugin-dir "/ext/plugin"';

  test('a launch command carries --plugin-dir, named by the extension\'s own permission flags', async () => {
    const terminals = new FakeTerminals();
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', PLUGIN_FLAGS);
    await launcher.launch('bw-a');
    assert.ok(terminals.opened[0].command.includes('--plugin-dir "/ext/plugin"'), terminals.opened[0].command);
  });

  test('a session Show Session resumes carries --plugin-dir, the same flags a launch gets', async () => {
    const resumeSid = '22222222-3333-4444-8555-666666666666';
    const held = bead('bw-a', { status: 'in_progress', labels: ['dispatch-waiting'], metadata: { [META_DISPATCH_SESSION]: resumeSid, git_worktree_path: '/wt/bw-a' } });
    const terminals = new FakeTerminals();
    const launcher = new Launcher(new FakeBackend([held]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', PLUGIN_FLAGS);
    assert.deepStrictEqual(await launcher.showSession('bw-a'), { shown: true, resumed: true });
    assert.ok(terminals.opened[0].command.includes('--plugin-dir "/ext/plugin"'), terminals.opened[0].command);
  });
});

suite('Launcher: Start session (bw-eptd.6)', () => {
  test('launch with show opens the session in a terminal and shows it at once; a plain sling does not show it', async () => {
    const started = setup([bead('bw-a')]);
    assert.deepStrictEqual(await started.launcher.launch('bw-a', {}, undefined, { show: true }), { launched: true });
    assert.deepStrictEqual(started.terminals.opened.map((o) => o.id), ['bw-a']);
    assert.deepStrictEqual(started.terminals.shown, ['bw-a']);
    assert.deepStrictEqual(started.backend.beads[0].labels, ['dispatch-running'], 'the same claim as a sling');

    const slung = setup([bead('bw-a')]);
    await slung.launcher.launch('bw-a');
    assert.deepStrictEqual(slung.terminals.shown, []);
  });

  test('with the cap full a Start session is queued like any sling, and nothing is shown', async () => {
    const running = bead('bw-r', { status: 'in_progress', labels: ['dispatch-running'] });
    const { terminals, launcher, backend } = setup([running, bead('bw-a')], 1);
    const r = await launcher.launch('bw-a', {}, undefined, { show: true });
    assert.ok(r.launched && r.queued, JSON.stringify(r));
    assert.deepStrictEqual(terminals.shown, []);
    assert.ok(backend.beads.find((b) => b.id === 'bw-a')!.labels!.includes('dispatch-queued'));
  });
});

suite('Launcher: no Take over (bw-eptd.6)', () => {
  test('the launcher offers no takeover: every bead follows one lifecycle, and Show session reaches a live one', () => {
    const { launcher } = setup([bead('bw-a')]);
    assert.strictEqual((launcher as unknown as { takeover?: unknown }).takeover, undefined);
  });
});

suite('Launcher.relaunch', () => {
  const lost = (labels = ['dispatch-running'], over: Partial<Issue> = {}) => bead('bw-a', { status: 'in_progress', labels, ...over });

  test('a relaunch uses the beadweaver.lite.sessionCommand override too', async () => {
    const { terminals, launcher } = setup([lost()], 2, () => [], () => 'fake {id}');
    assert.deepStrictEqual(await launcher.relaunch('bw-a'), { launched: true });
    assert.deepStrictEqual(terminals.opened, [{ id: 'bw-a', command: 'fake bw-a' }]);
  });

  test('a session-lost bead gets a new /bw-dispatch session in its worktree; the label is already there, so no label write', async () => {
    const { backend, terminals, launcher } = setup([lost(['dispatch-running'], { metadata: { git_worktree_path: '/wt/bw-a' } })]);
    assert.deepStrictEqual(await launcher.relaunch('bw-a'), { launched: true });
    const sid = '00000000-0000-4000-8000-000000000001';
    assert.deepStrictEqual(terminals.opened, [{ id: 'bw-a', command: `claude ${dispatchPermissionFlags([])} --name "bead bw-a" --session-id ${sid} "/beadweaver-kit:bw-dispatch bw-a"`, cwd: '/wt/bw-a' }]);
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(backend.metaWrites.sort(), ['bw-a dispatch_session', 'bw-a dispatch_started_at', 'bw-a session_boundary'], 'a relaunch is not a sling: the session id, start stamp and boundary are written, the original record stays');
  });

  test('bw-efpv: a relaunch carries the same flags as a launch, asked for with the bead', async () => {
    const seen: string[] = [];
    const flags = (id: string) => (seen.push(id), `--PERMS:${id}`);
    const terminals = new FakeTerminals();
    const launcher = new Launcher(
      new FakeBackend([lost(['dispatch-running'], { metadata: { git_worktree_path: '/wt/bw-a' } })]),
      terminals,
      () => 2,
      () => [],
      () => undefined,
      new FakeWorkspaces(),
      () => '00000000-0000-4000-8000-000000000009',
      flags,
    );
    await launcher.relaunch('bw-a');
    assert.strictEqual(terminals.opened[0].command, 'claude --PERMS:bw-a --name "bead bw-a" --session-id 00000000-0000-4000-8000-000000000009 "/beadweaver-kit:bw-dispatch bw-a"');
    assert.deepStrictEqual(seen, ['bw-a']);
  });

  test('bw-qwbh: a relaunch passes a fresh --session-id and has recorded it as dispatch_session (read back) before the session starts, so the claim guard matches it', async () => {
    const { backend, terminals, launcher } = setup([lost(['dispatch-running'], { metadata: { git_worktree_path: '/wt/bw-a', dispatch_session: '3e35e851-old' } })]);
    const seen: (unknown)[] = [];
    const open = terminals.open.bind(terminals);
    terminals.open = (id, command, cwd) => {
      seen.push(backend.beads[0].metadata?.dispatch_session);
      open(id, command, cwd);
    };
    await launcher.relaunch('bw-a');
    const sid = '00000000-0000-4000-8000-000000000001';
    assert.deepStrictEqual(seen, [sid], 'dispatch_session already names the new session when the terminal opens');
    assert.ok(terminals.opened[0].command.includes(`--session-id ${sid}`), terminals.opened[0].command);
    assert.strictEqual(backend.beads[0].metadata?.dispatch_session, sid);
  });

  test('bw-qwbh: a relaunch whose session id cannot be recorded starts nothing', async () => {
    const { backend, terminals, launcher } = setup([lost(['dispatch-running'], { metadata: { git_worktree_path: '/wt/bw-a' } })]);
    backend.failKey = 'dispatch_session';
    await assert.rejects(launcher.relaunch('bw-a'), /metadata write refused/);
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('refuses while the bead still has a live session', async () => {
    const { backend, terminals, launcher } = setup([lost()]);
    terminals.live.add('bw-a');
    assert.strictEqual(reason(await launcher.relaunch('bw-a')), 'session-live');
    assert.deepStrictEqual(terminals.opened, []);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('bw-cymg: a stopped session is relaunched even with a terminal, and the old claim no longer names the bead', async () => {
    const { backend, terminals, launcher } = setup([lost(['dispatch-running'], { metadata: { claude_session_id: 'old', dispatch_session: 'old' } })]);
    terminals.live.add('bw-a');
    assert.deepStrictEqual(await launcher.relaunch('bw-a', { stopped: true }), { launched: true });
    assert.strictEqual(terminals.opened.length, 1);
    assert.strictEqual(backend.beads[0].metadata?.claude_session_id, undefined);
    assert.strictEqual(backend.beads[0].metadata?.dispatch_session, '00000000-0000-4000-8000-000000000001');
  });

  test('a bead waiting on an answer is not relaunched: Show Session resumes its own session (bw-rdcs.8, bw-eptd.7)', async () => {
    const { backend, terminals, launcher } = setup([lost(['dispatch-needs-input'])]);
    assert.strictEqual(reason(await launcher.relaunch('bw-a')), 'not-relaunchable');
    assert.deepStrictEqual([backend.writes, terminals.opened], [[], []]);
  });

  test('refuses failed, awaiting-merge, human-owned, unlabelled and closed beads, writing nothing', async () => {
    for (const label of ['dispatch-failed', 'dispatch-needs-merge', 'dispatch-human']) {
      const { backend, terminals, launcher } = setup([lost([label])]);
      assert.strictEqual(reason(await launcher.relaunch('bw-a')), 'not-relaunchable', label);
      assert.deepStrictEqual([backend.writes, terminals.opened], [[], []]);
    }
    assert.strictEqual(reason(await setup([bead('bw-a')]).launcher.relaunch('bw-a')), 'not-relaunchable');
    assert.strictEqual(reason(await setup([lost(['dispatch-running'], { status: 'closed' })]).launcher.relaunch('bw-a')), 'not-relaunchable');
  });

  test('refuses when the command would not run as shipped', async () => {
    const { terminals, launcher } = setup([lost()], 2, () => ['shadowed']);
    assert.strictEqual(reason(await launcher.relaunch('bw-a')), 'command-shadowed');
    assert.deepStrictEqual(terminals.opened, []);
  });

  // bw-jrmm AC3: Waiting on the user with a recorded session that never wrote a transcript is relaunchable.
  const NEVER_STARTED = { [META_DISPATCH_SESSION]: '11111111-2222-4333-8444-555555555555', [META_SLING]: '2026-11-17T23:43:46Z', git_worktree_path: '/wt/bw-a', waiting_reason: 'checks-failed' };
  const noTranscript = () => false;
  const withCheck = (beads: Issue[], check: (wt: string, s: string) => boolean) => {
    const backend = new FakeBackend(beads);
    const terminals = new FakeTerminals();
    const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => '00000000-0000-4000-8000-000000000001', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, check);
    return { backend, terminals, launcher };
  };

  test('bw-jrmm AC3: a waiting bead whose recorded session has no transcript is relaunched with a fresh session id in its worktree, and is running again', async () => {
    for (const label of ['dispatch-waiting']) {
      const { backend, terminals, launcher } = withCheck([lost([label], { metadata: { ...NEVER_STARTED } })], noTranscript);
      assert.deepStrictEqual(await launcher.relaunch('bw-a'), { launched: true }, label);
      const sid = '00000000-0000-4000-8000-000000000001';
      assert.deepStrictEqual(terminals.opened, [{ id: 'bw-a', command: `claude ${dispatchPermissionFlags([])} --name "bead bw-a" --session-id ${sid} "/beadweaver-kit:bw-dispatch bw-a"`, cwd: '/wt/bw-a' }], label);
      assert.strictEqual(backend.beads[0].metadata?.[META_DISPATCH_SESSION], sid);
      assert.deepStrictEqual(backend.beads[0].labels, ['dispatch-running'], label);
      assert.strictEqual(backend.beads[0].metadata?.waiting_reason, undefined, 'the reason does not outlive the wait');
    }
  });

  test('bw-jrmm AC3: a waiting bead whose session did write a transcript, or a manual claim with none, is not relaunched', async () => {
    const present = withCheck([lost(['dispatch-waiting'], { metadata: { ...NEVER_STARTED } })], () => true);
    assert.strictEqual(reason(await present.launcher.relaunch('bw-a')), 'not-relaunchable');
    const { [META_SLING]: _sling, ...manual } = NEVER_STARTED;
    const claimed = withCheck([lost(['dispatch-waiting'], { metadata: manual })], noTranscript);
    assert.strictEqual(reason(await claimed.launcher.relaunch('bw-a')), 'not-relaunchable', 'its transcript is under the main checkout, so absence here says nothing');
    assert.deepStrictEqual([present.backend.writes, present.terminals.opened, claimed.terminals.opened], [[], [], []]);
  });
});

const SID = '11111111-2222-4333-8444-555555555555';

/** What Show Session opens for `id`'s recorded session SID when none is live, with no handoff script known (bw-jwpk, bw-eptd.7). */
function resumeCommand(id: string, handoff?: string): string {
  return `claude ${dispatchPermissionFlags([])} --name "bead ${id}" --resume ${SID} --append-system-prompt "${resumeReminder(id, handoff)}"`;
}

suite('Launcher.showSession: Show Session (bw-eptd.2, bw-eptd.7)', () => {
  const meta = { [META_DISPATCH_SESSION]: SID, git_worktree_path: '/wt/bw-a' };

  test('with no live session it resumes the recorded one in the bead terminal, in its worktree, shown, and writes nothing, whatever the bead waits on', async () => {
    for (const labels of [['dispatch-waiting'], ['dispatch-needs-merge'], ['dispatch-running']]) {
      const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels, metadata: { ...meta } })]);
      const terminals = new FakeTerminals();
      const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces());
      assert.deepStrictEqual(await launcher.showSession('bw-a'), { shown: true, resumed: true }, String(labels));
      assert.deepStrictEqual(terminals.opened, [{ id: 'bw-a', command: resumeCommand('bw-a'), cwd: '/wt/bw-a' }]);
      assert.deepStrictEqual(terminals.shown, ['bw-a', 'bw-a'], 'tried first, then the rebuilt one shown');
      assert.deepStrictEqual([backend.writes, backend.metaWrites], [[], []]);
      assert.deepStrictEqual(backend.beads[0].labels, labels);
    }
  });

  test('a live session is only brought forward: no second process on its transcript (bw-eekp)', async () => {
    const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels: ['dispatch-waiting'], metadata: { ...meta } })]);
    const terminals = new FakeTerminals();
    terminals.live.add('bw-a');
    const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces());
    assert.deepStrictEqual(await launcher.showSession('bw-a'), { shown: true, resumed: false });
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('bw-jwpk: a resumed session is told to commit and run the handoff script again before it ends, so its next handoff is the one verified', async () => {
    const handoff = 'c:/ext/scripts/dispatch/handoff.js';
    const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels: ['dispatch-waiting'], metadata: { ...meta } })]);
    const terminals = new FakeTerminals();
    const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), undefined, undefined, () => handoff);
    await launcher.showSession('bw-a');
    const command = terminals.opened[0].command;
    assert.strictEqual(command, resumeCommand('bw-a', handoff));
    assert.match(command, /runs the handoff script again/);
    assert.ok(command.includes(`node ${handoff} bw-a handoff.json`), command);
    // Shell-inert, like every other prompt the launcher puts on a command line.
    assert.strictEqual(inert(resumeReminder('bw-a')), resumeReminder('bw-a'));
    assert.match(resumeReminder('bw-a'), /node scripts\/dispatch\/handoff\.js bw-a handoff\.json/);
    assert.match(resumeReminder('bw-a'), /Beadweaver Show Session/);
  });

  test('refuses a closed bead, a missing or malformed session id, a missing worktree and a custom session command, opening nothing', async () => {
    const cases: [Partial<Issue>, string, (() => string | undefined)?][] = [
      [{ status: 'closed', metadata: { ...meta } }, 'closed'],
      [{ metadata: { git_worktree_path: '/wt' } }, 'no-session'],
      [{ metadata: { [META_DISPATCH_SESSION]: 'a b', git_worktree_path: '/wt' } }, 'no-session'],
      [{ metadata: { [META_DISPATCH_SESSION]: SID } }, 'no-worktree'],
      [{ metadata: { ...meta } }, 'custom-command', () => 'mycl {id}'],
    ];
    for (const [over, why, command] of cases) {
      const terminals = new FakeTerminals();
      const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels: ['dispatch-waiting'], ...over })]);
      const launcher = new Launcher(backend, terminals, () => 2, () => [], command ?? (() => undefined), new FakeWorkspaces());
      assert.strictEqual(reason(await launcher.showSession('bw-a')), why);
      assert.deepStrictEqual(terminals.opened, []);
    }
  });

  test('bw-jrmm AC2: a recorded session with no transcript opens no terminal and says the session never started, pointing to Relaunch', async () => {
    for (const labels of [['dispatch-waiting'], ['dispatch-needs-merge'], ['dispatch-running']]) {
      const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels, metadata: { ...meta } })]);
      const terminals = new FakeTerminals();
      const seen: string[] = [];
      const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, (wt, s) => (seen.push(`${wt} ${s}`), false));
      const r = await launcher.showSession('bw-a');
      assert.strictEqual(reason(r), 'never-started', String(labels));
      assert.match(message(r), /never started/);
      assert.match(message(r), /Relaunch/);
      assert.deepStrictEqual(terminals.opened, [], 'no terminal, so no "No conversation found"');
      assert.deepStrictEqual(seen, [`/wt/bw-a ${SID}`], 'asked about the recorded session in the recorded worktree');
      assert.deepStrictEqual([backend.writes, backend.metaWrites], [[], []]);
    }
  });

  test('bw-eekp AC2: View output names the session and worktree to read, starts no process, opens no terminal, writes nothing', async () => {
    for (const live of [true, false]) {
      const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'], metadata: { ...meta } })]);
      const terminals = new FakeTerminals();
      if (live) {
        terminals.live.add('bw-a');
      }
      const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces());
      assert.deepStrictEqual(await launcher.outputTarget('bw-a'), { ok: true, session: SID, cwd: '/wt/bw-a' });
      assert.deepStrictEqual([backend.writes, backend.metaWrites, terminals.opened], [[], [], []]);
    }
    const none = new Launcher(new FakeBackend([bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'], metadata: { git_worktree_path: '/wt' } })]), new FakeTerminals(), () => 2, () => [], () => undefined, new FakeWorkspaces());
    const r = await none.outputTarget('bw-a');
    assert.ok(!r.ok && r.reason === 'no-session', JSON.stringify(r));
  });
});

suite('legacy-slung beads (bw-buck)', () => {
  test('Show Session names the cause and the next step for a bead with a sling record but no session', async () => {
    const legacy = { dispatch_sling: '2026-10-06T05:44:00.000Z/r1', git_worktree_path: '/wt/bw-a' };
    const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels: ['dispatch-waiting'], metadata: { ...legacy } })]);
    const r = await new Launcher(backend, new FakeTerminals(), () => 2, () => [], () => undefined, new FakeWorkspaces()).showSession('bw-a');
    assert.ok(!r.shown && r.reason === 'no-session' && /started before session tracking.*Relaunch.*fresh session/.test(r.message), JSON.stringify(r));
  });

  test('a bead with no session at all is told to run /bead to start one (bw-rdcs.19 AC3; no Take over since bw-eptd.6)', async () => {
    for (const labels of [['dispatch-waiting'], ['dispatch-needs-merge']]) {
      const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels, metadata: { git_worktree_path: '/wt' } })]);
      const r = await new Launcher(backend, new FakeTerminals(), () => 2, () => [], () => undefined, new FakeWorkspaces()).showSession('bw-a');
      assert.ok(!r.shown && /run \/bead bw-a to start a session/.test(r.message) && !/before session tracking/.test(r.message), JSON.stringify(r));
    }
  });
});

suite('Launcher.explainCost: explain cost (bw-uzkw.4)', () => {
  const make = (over: Partial<Issue>) => {
    const backend = new FakeBackend([bead('bw-a', over)]);
    const terminals = new FakeTerminals();
    return { backend, terminals, launcher: new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces()) };
  };

  test('explain cost AC2: launches exactly one /explain-cost session in the bead worktree, dispatched, manual and merged alike, writing nothing', async () => {
    for (const over of [
      { status: 'in_progress', labels: ['dispatch-needs-merge'], metadata: { git_worktree_path: '/wt/bw-a', [META_DISPATCH_SESSION]: SID } },
      { status: 'in_progress', labels: [], metadata: { git_worktree_path: '/wt/bw-a' } },
      { status: 'closed', labels: [], metadata: { git_worktree_path: '/wt/bw-a', merged_commit: 'abc' } },
    ] as Partial<Issue>[]) {
      const { backend, terminals, launcher } = make(over);
      assert.deepStrictEqual(await launcher.explainCost('bw-a'), { launched: true });
      assert.deepStrictEqual(terminals.plain, [{ id: 'bw-a', command: 'claude "/explain-cost bw-a"', cwd: '/wt/bw-a' }]);
      assert.deepStrictEqual([backend.writes, backend.metaWrites, terminals.opened], [[], [], []], 'not registered as the bead session, and nothing written');
    }
  });

  test('explain cost AC2: with no worktree, or one that no longer exists, it runs in the default directory', async () => {
    const none = make({ metadata: {} });
    await none.launcher.explainCost('bw-a');
    assert.strictEqual(none.terminals.plain.length, 1);
    assert.strictEqual(none.terminals.plain[0].cwd, undefined);
    const gone = make({ metadata: { git_worktree_path: '/wt/bw-a' } });
    await gone.launcher.explainCost('bw-a', { exists: () => false });
    assert.strictEqual(gone.terminals.plain[0].cwd, undefined);
  });

  test('explain cost AC2: a live session on the bead is refused (a second process on its transcript), and opens nothing', async () => {
    const { terminals, launcher } = make({ status: 'in_progress', labels: ['dispatch-running'], metadata: { git_worktree_path: '/wt/bw-a', [META_DISPATCH_SESSION]: SID } });
    terminals.live.add('bw-a');
    const refused = await launcher.explainCost('bw-a');
    assert.ok(!refused.launched && refused.reason === 'session-live', JSON.stringify(refused));
    assert.strictEqual(refused.message, liveSessionMessage('bw-a', 'Explain the cost'));
    assert.deepStrictEqual(terminals.plain, []);
  });
});

suite('Launcher.startQueued (bw-hjrn.3)', () => {
  const queued = (id: string, over: Partial<Issue> = {}) =>
    bead(id, { status: 'in_progress', labels: ['dispatch-queued'], metadata: { dispatch_wait_reason: 'sessions', [META_SLING]: '2020-01-01T00:00:00.000Z' }, ...over });

  test('starts a queued bead: workspace, session, running swaps for queued, the old sling record is kept', async () => {
    const { backend, terminals, workspaces, launcher } = setup([queued('bw-a')]);
    const r = await launcher.startQueued('bw-a');
    assert.deepStrictEqual(r, { started: true });
    const b = backend.beads[0];
    assert.deepStrictEqual(b.labels, ['dispatch-running']);
    assert.strictEqual(b.metadata?.[META_SLING], '2020-01-01T00:00:00.000Z', 'the sling record from when it was queued is not rewritten');
    assert.strictEqual(b.metadata?.[META_DISPATCH_SESSION], '00000000-0000-4000-8000-000000000001');
    assert.deepStrictEqual(workspaces.ensured, ['bw-a']);
    assert.strictEqual(terminals.opened.length, 1);
  });

  test('add before remove: dispatch-running is added before dispatch-queued is removed', async () => {
    const { backend, launcher } = setup([queued('bw-a')]);
    await launcher.startQueued('bw-a');
    assert.deepStrictEqual(backend.writes.filter((w) => w.includes('bw-a')).slice(0, 2), ['add bw-a dispatch-running', 'remove bw-a dispatch-queued']);
  });

  test('refuses a bead that is no longer dispatch-queued, writing nothing', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')]);
    assert.deepStrictEqual(await launcher.startQueued('bw-a'), { started: false, reason: 'not-queued', message: 'bw-a is not dispatch-queued any more' });
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('re-checks the cap: leaves a bead queued, starting nothing, if the cap is full again', async () => {
    const running = bead('bw-r', { status: 'in_progress', labels: ['dispatch-running'] });
    const { backend, terminals, launcher } = setup([running, queued('bw-a')], 1);
    assert.deepStrictEqual(await launcher.startQueued('bw-a'), { started: false, reason: 'cap', message: '1 of 1 sessions already running (beadweaver.lite.maxSessions)', waitReason: 'sessions' });
    assert.deepStrictEqual(backend.beads.find((b) => b.id === 'bw-a')!.labels, ['dispatch-queued']);
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('refuses while a blocking dep is still open, writing nothing (bw-fuzw)', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-x'), queued('bw-a', { dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }] })]);
    const r = await launcher.startQueued('bw-a');
    assert.deepStrictEqual(r, { started: false, reason: 'blocked', message: 'bw-a is still blocked by bw-x' });
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('refuses while a blocker inherited from its parent or grandparent is still open, then starts once it closes (bw-ukrn)', async () => {
    const top = bead('bw-top', { issueType: 'epic', dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }] });
    const parentBlocked = setup([bead('bw-x'), top, queued('bw-a', { parent: 'bw-top' })]);
    assert.deepStrictEqual(await parentBlocked.launcher.startQueued('bw-a'), { started: false, reason: 'blocked', message: 'bw-a is still blocked by bw-x' });
    assert.deepStrictEqual(parentBlocked.backend.writes, []);
    const mid = bead('bw-mid', { issueType: 'epic', parent: 'bw-top' });
    const grand = setup([bead('bw-x'), top, mid, queued('bw-a', { parent: 'bw-mid' })]);
    assert.deepStrictEqual(await grand.launcher.startQueued('bw-a'), { started: false, reason: 'blocked', message: 'bw-a is still blocked by bw-x' });
    assert.deepStrictEqual(grand.terminals.opened, []);
    const unblocked = setup([bead('bw-x', { status: 'closed' }), top, mid, queued('bw-a', { parent: 'bw-mid', metadata: { dispatch_wait_reason: 'blocked' } })]);
    assert.deepStrictEqual(await unblocked.launcher.startQueued('bw-a'), { started: true });
  });

  test('starts a formerly blocked bead once its blockers are closed (bw-fuzw)', async () => {
    const { launcher } = setup([bead('bw-x', { status: 'closed' }), queued('bw-a', { dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }], metadata: { dispatch_wait_reason: 'blocked' } })]);
    assert.deepStrictEqual(await launcher.startQueued('bw-a'), { started: true });
  });

  test('an unblocked bead left waiting by the cap has its wait reason moved from blocked to sessions (bw-fuzw)', async () => {
    const running = bead('bw-r', { status: 'in_progress', labels: ['dispatch-running'] });
    const { backend, launcher } = setup([running, queued('bw-a', { metadata: { dispatch_wait_reason: 'blocked' } })], 1);
    assert.strictEqual((await launcher.startQueued('bw-a')).started, false);
    assert.strictEqual(backend.beads.find((b) => b.id === 'bw-a')!.metadata?.dispatch_wait_reason, 'sessions');
  });

  test('a failed start rolls back to dispatch-queued, not to open, and rejects', async () => {
    const { backend, terminals, launcher } = setup([queued('bw-a')]);
    terminals.failOpen = true;
    await assert.rejects(launcher.startQueued('bw-a'), /no shell/);
    const b = backend.beads[0];
    assert.deepStrictEqual(b.labels, ['dispatch-queued']);
    assert.strictEqual(b.status, 'in_progress', 'a queue-start failure never reopens the bead');
    assert.strictEqual(b.metadata?.[META_DISPATCH_SESSION], undefined);
  });
});

suite('dispatch_started_at stamp (bw-rzuv.2 AC1)', () => {
  const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
  const stamp = (b: Issue) => b.metadata?.[META_DISPATCH_STARTED_AT];
  const held = (labels: string[]) =>
    bead('bw-a', { status: 'in_progress', labels, metadata: { [META_DISPATCH_SESSION]: SID, git_worktree_path: '/wt/bw-a', [META_VERIFY]: JSON.stringify({ reason: 'x' }) } });
  const mk = (beads: Issue[]) => {
    const backend = new FakeBackend(beads);
    const terminals = new FakeTerminals();
    const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', () => '--PERMS');
    return { backend, terminals, launcher };
  };

  test('sling stamps before the dispatch-running label, so the start grace is never keyless (bw-aakp)', async () => {
    const seen: string[] = [];
    const a = mk([bead('bw-a')]);
    const add = a.backend.addLabel.bind(a.backend);
    a.backend.addLabel = async (id, label) => {
      if (label === 'dispatch-running') {
        seen.push(String(stamp(a.backend.beads[0])));
      }
      return add(id, label);
    };
    await a.launcher.launch('bw-a');
    assert.strictEqual(seen.length, 1);
    assert.match(seen[0], ISO, 'sling');
  });

  test('launch writes an ISO UTC stamp before the session starts', async () => {
    const { backend, terminals, launcher } = mk([bead('bw-a')]);
    const order: string[] = [];
    const start = terminals.open.bind(terminals);
    terminals.open = (id, c, cwd) => {
      order.push(`start:${String(stamp(backend.beads[0]))}`);
      start(id, c, cwd);
    };
    await launcher.launch('bw-a');
    assert.match(String(stamp(backend.beads[0])), ISO);
    assert.strictEqual(order[0], `start:${String(stamp(backend.beads[0]))}`, 'the stamp was already there when the session started');
  });

  test('a failed sling rolls the stamp back (absent, or its old value)', async () => {
    const a = mk([bead('bw-a')]);
    a.terminals.failOpen = true;
    await assert.rejects(a.launcher.launch('bw-a'), /no shell/);
    assert.strictEqual(stamp(a.backend.beads[0]), undefined);
    const b = mk([bead('bw-a', { metadata: { [META_DISPATCH_STARTED_AT]: '2020-01-01T00:00:00.000Z' } })]);
    b.terminals.failOpen = true;
    await assert.rejects(b.launcher.launch('bw-a'), /no shell/);
    assert.strictEqual(stamp(b.backend.beads[0]), '2020-01-01T00:00:00.000Z');
  });

  test('relaunch writes the stamp', async () => {
    const { backend, launcher } = mk([bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'], metadata: { git_worktree_path: '/wt/bw-a' } })]);
    await launcher.relaunch('bw-a');
    assert.match(String(stamp(backend.beads[0])), ISO);
  });

  test('Show Session writes no stamp: it resumes the session, it does not start a new attempt', async () => {
    const { backend, launcher } = mk([held(['dispatch-waiting'])]);
    await launcher.showSession('bw-a');
    assert.strictEqual(stamp(backend.beads[0]), undefined);
  });
});

suite('Launcher.stop (bw-vbvr)', () => {
  const running = (id: string) => bead(id, { status: 'in_progress', labels: ['dispatch-running'] });

  test('stops an In-session bead: delegates to terminals.stop and reports stopped', async () => {
    const { backend, terminals, launcher } = setup([running('bw-a')]);
    terminals.live.add('bw-a');
    assert.deepStrictEqual(await launcher.stop('bw-a'), { stopped: true });
    assert.deepStrictEqual(terminals.stopped, ['bw-a']);
    // Stop writes no bead field at all (conventions.md: "without touching any bead field").
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(backend.metaWrites, []);
  });

  test('refuses a bead with no live session (closed, no dispatch-running label, or not live) as not-in-session', async () => {
    const { launcher: closedLauncher } = setup([{ ...running('bw-a'), status: 'closed' }]);
    assert.strictEqual(reason(await closedLauncher.stop('bw-a')), 'not-in-session');

    const { launcher: noLabel } = setup([bead('bw-a', { status: 'in_progress' })]);
    assert.strictEqual(reason(await noLabel.stop('bw-a')), 'not-in-session');

    const { terminals, launcher: notLive } = setup([running('bw-a')]);
    assert.strictEqual(terminals.live.has('bw-a'), false);
    assert.strictEqual(reason(await notLive.stop('bw-a')), 'not-in-session');
    assert.deepStrictEqual(terminals.stopped, [], 'never reaches terminals.stop when the label/liveness check already refuses');
  });

  test('a race where the session ends between the liveness check and the call surfaces as no-session', async () => {
    const { terminals, launcher } = setup([running('bw-a')]);
    terminals.live.add('bw-a');
    const realIsLive = terminals.isLive.bind(terminals);
    terminals.isLive = (id: string) => {
      const was = realIsLive(id);
      terminals.live.delete(id); // gone by the time terminals.stop actually runs
      return was;
    };
    assert.deepStrictEqual(await launcher.stop('bw-a'), { stopped: false, reason: 'no-session', message: 'bw-a has no live session to stop' });
  });
});

suite('Launcher.launch progress (bw-xuhh)', () => {
  test('reports each phase in order, then starts the session', async () => {
    const { launcher } = setup([bead('bw-a')]);
    const phases: string[] = [];
    assert.deepStrictEqual(await launcher.launch('bw-a', {}, (p) => phases.push(p)), { launched: true });
    assert.deepStrictEqual(phases, ['Checking the store', 'Checking eligibility', 'Creating worktree', 'Repairing dependencies', 'Starting session']);
  });

  test('a launch queued behind another already running reports "Waiting for <id>" up front, before its own phases', async () => {
    const { backend, launcher } = setup([bead('bw-a'), bead('bw-b')], 5);
    const slow = backend.ready.bind(backend);
    let release: (() => void) | undefined;
    backend.ready = async () => {
      if (release === undefined) {
        // The first launch (bw-a) parks here until the second (bw-b) has had a chance to read `busyWith`.
        await new Promise<void>((r) => (release = r));
      }
      return slow();
    };
    const aPhases: string[] = [];
    const bPhases: string[] = [];
    const a = launcher.launch('bw-a', {}, (p) => aPhases.push(p));
    await new Promise((r) => setImmediate(r)); // let bw-a's launch enter the serialized queue and reach `backend.ready`
    const b = launcher.launch('bw-b', {}, (p) => bPhases.push(p));
    release?.();
    assert.deepStrictEqual(await a, { launched: true });
    assert.deepStrictEqual(await b, { launched: true });
    assert.deepStrictEqual(bPhases[0], 'Waiting for bw-a');
    assert.deepStrictEqual(aPhases, ['Checking the store', 'Checking eligibility', 'Creating worktree', 'Repairing dependencies', 'Starting session']);
  });

  test('a refusal before any phase (command-shadowed) reports no phase at all', async () => {
    const { launcher } = setup([bead('bw-a')], 2, () => ['the claude CLI is not on PATH']);
    const phases: string[] = [];
    assert.deepStrictEqual(reason(await launcher.launch('bw-a', {}, (p) => phases.push(p))), 'command-shadowed');
    assert.deepStrictEqual(phases, []);
  });

  test('with no onProgress given, launch behaves exactly as before (no callback required)', async () => {
    const { launcher } = setup([bead('bw-a')]);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
  });
});

suite('bw-ajwn.3: launcher sling phases are persisted as step events', () => {
  test('each phase onProgress already reports is also recorded as a step started/ended pair, in order, the last one ending once the launch finishes', async () => {
    const recorded: Array<[string, BeadEvent]> = [];
    const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
    const { launcher } = setup([bead('bw-a')], 2, () => [], () => undefined, () => ({}), events);
    const phases: string[] = [];
    assert.deepStrictEqual(await launcher.launch('bw-a', {}, (p) => phases.push(p)), { launched: true });

    const steps = recorded.filter(([, e]) => e.kind === 'step').map(([, e]) => `${(e as { step: string }).step} ${(e as { edge: string }).edge}`);
    assert.deepStrictEqual(steps, [
      'Checking the store started',
      'Checking the store ended',
      'Checking eligibility started',
      'Checking eligibility ended',
      'Creating worktree started',
      'Creating worktree ended',
      'Repairing dependencies started',
      'Repairing dependencies ended',
      'Starting session started',
      'Starting session ended',
    ]);
    assert.deepStrictEqual(
      recorded.filter(([, e]) => e.kind === 'step' && e.edge === 'ended').map(([, e]) => (e as { outcome?: string }).outcome),
      phases.map(() => 'passed'),
    );
  });

  test('"Waiting for <id>", reported before the launch itself starts, is never persisted as a step', async () => {
    const recorded: Array<[string, BeadEvent]> = [];
    const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
    const { backend, launcher } = setup([bead('bw-a'), bead('bw-b')], 5, undefined, undefined, undefined, events);
    const slow = backend.ready.bind(backend);
    let release: (() => void) | undefined;
    backend.ready = async () => {
      if (release === undefined) {
        await new Promise<void>((r) => (release = r));
      }
      return slow();
    };
    const bPhases: string[] = [];
    const a = launcher.launch('bw-a', {}, () => undefined);
    await new Promise((r) => setImmediate(r));
    const b = launcher.launch('bw-b', {}, (p) => bPhases.push(p));
    release?.();
    await Promise.all([a, b]);
    assert.strictEqual(bPhases[0], 'Waiting for bw-a');
    assert.deepStrictEqual(
      recorded.filter(([id, e]) => id === 'bw-b' && e.kind === 'step').map(([, e]) => (e as { step: string }).step),
      ['Checking the store', 'Checking the store', 'Checking eligibility', 'Checking eligibility', 'Creating worktree', 'Creating worktree', 'Repairing dependencies', 'Repairing dependencies', 'Starting session', 'Starting session'],
    );
  });

  test('a launch that throws after starting a phase still ends that phase, as failed', async () => {
    const recorded: Array<[string, BeadEvent]> = [];
    const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
    const { workspaces, launcher } = setup([bead('bw-a')], 2, () => [], () => undefined, () => ({}), events);
    workspaces.failEnsure = true; // throws from within the 'Creating worktree' phase

    await assert.rejects(launcher.launch('bw-a'), /git worktree failed/);

    const steps = recorded.filter(([, e]) => e.kind === 'step').map(([, e]) => `${(e as { step: string }).step} ${(e as { edge: string }).edge}`);
    assert.deepStrictEqual(steps, ['Checking the store started', 'Checking the store ended', 'Checking eligibility started', 'Checking eligibility ended', 'Creating worktree started', 'Creating worktree ended']);
    const last = recorded[recorded.length - 1][1];
    assert.strictEqual((last as { outcome?: string }).outcome, 'failed');
  });
});

/** A `vscode.window` double for the real `SessionRegistry`: records how each terminal was created and whether anything showed it. */
class HiddenAwareTerminal {
  shown = 0;
  hidden = 0;
  disposed = 0;
  readonly sent: string[] = [];
  readonly processId = Promise.resolve(undefined);
  constructor(readonly name: string, readonly hideFromUser: boolean | undefined, readonly cwd?: string) {}
  show() {
    this.shown++;
  }
  hide() {
    this.hidden++;
  }
  sendText(t: string) {
    this.sent.push(t);
  }
  dispose() {
    this.disposed++;
  }
}
class HiddenAwareWindow implements TerminalWindow<HiddenAwareTerminal> {
  readonly terminals: HiddenAwareTerminal[] = [];
  create(o: { name: string; cwd?: string; hideFromUser?: boolean }) {
    const t = new HiddenAwareTerminal(o.name, o.hideFromUser, o.cwd);
    this.terminals.push(t);
    return t;
  }
  onDidClose() {
    return { dispose() {} };
  }
  onDidEndCommand() {
    return { dispose() {} };
  }
}

suite('Every session runs in a hidden terminal (bw-eptd.2)', () => {
  const SESSION = '00000000-0000-4000-8000-0000000000aa';
  /** The launcher over the real SessionRegistry, the way extension.ts wires them. */
  const real = (beads: Issue[], max = 2) => {
    const backend = new FakeBackend(beads);
    const window = new HiddenAwareWindow();
    const registry = new SessionRegistry(window, () => '/repo');
    const launcher = new Launcher(backend, registry, () => max, () => [], () => undefined, new FakeWorkspaces(), () => SESSION, () => '--PERMS', () => undefined, async () => undefined);
    return { backend, window, registry, launcher };
  };
  const held = (labels: string[]) =>
    bead('bw-a', { status: 'in_progress', labels, metadata: { [META_DISPATCH_SESSION]: SESSION, git_worktree_path: '/wt/bw-a' } });

  test('AC1: launch creates the bead terminal with hideFromUser and never calls show()', async () => {
    const { window, registry, launcher } = real([bead('bw-a')]);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.deepStrictEqual(window.terminals.map((t) => [t.name, t.hideFromUser, t.shown]), [['bead bw-a', true, 0]]);
    assert.strictEqual(registry.isLive('bw-a'), true);
  });

  test('AC1: relaunch creates the bead terminal with hideFromUser and never calls show()', async () => {
    const { window, launcher } = real([held(['dispatch-running'])]);
    assert.deepStrictEqual(await launcher.relaunch('bw-a'), { launched: true });
    assert.deepStrictEqual(window.terminals.map((t) => [t.name, t.hideFromUser, t.shown]), [['bead bw-a', true, 0]]);
  });

  test('AC1: Show session calls show() on the live terminal and opens nothing', async () => {
    const { window, registry, launcher } = real([held(['dispatch-running'])]);
    registry.open('bw-a', 'claude x', '/wt/bw-a');
    assert.deepStrictEqual(await launcher.showSession('bw-a'), { shown: true, resumed: false });
    assert.strictEqual(window.terminals.length, 1);
    assert.strictEqual(window.terminals[0].shown, 1);
  });

  test('AC1: Show session with no live session opens a new terminal resuming dispatch_session in the worktree, and shows it', async () => {
    const { backend, window, registry, launcher } = real([held(['dispatch-needs-merge'])]);
    assert.deepStrictEqual(await launcher.showSession('bw-a'), { shown: true, resumed: true });
    assert.strictEqual(window.terminals.length, 1);
    const t = window.terminals[0];
    assert.deepStrictEqual([t.name, t.cwd, t.shown], ['bead bw-a', '/wt/bw-a', 1]);
    assert.deepStrictEqual(t.sent, [`claude --PERMS --name "bead bw-a" --resume ${SESSION} --append-system-prompt "${resumeReminder('bw-a')}"`]);
    assert.strictEqual(registry.isLive('bw-a'), true, 'the rebuilt session is the bead\'s registered session');
    assert.deepStrictEqual(backend.writes, [], 'Show session writes no bead field');
  });

  // bw-eptd.11: Verify now on a session that is not working hands Show session the reason as a first prompt.
  test('Show session with a prompt types it, inert, into the live idle terminal and opens nothing', async () => {
    const { window, registry, launcher } = real([held(['dispatch-waiting'])]);
    registry.open('bw-a', 'claude x', '/wt/bw-a');
    assert.deepStrictEqual(await launcher.showSession('bw-a', { prompt: 'Verify now was requested: "re-submit" `now`' }), { shown: true, resumed: false });
    assert.strictEqual(window.terminals.length, 1);
    assert.deepStrictEqual(window.terminals[0].sent, ['claude x', 'Verify now was requested: re-submit now']);
  });

  test('Show session with a prompt and no live session resumes dispatch_session with it as the first prompt', async () => {
    const { window, launcher } = real([held(['dispatch-waiting'])]);
    assert.deepStrictEqual(await launcher.showSession('bw-a', { prompt: 'Verify now was requested (at 2026-10-25T06:36:59Z).' }), { shown: true, resumed: true });
    assert.deepStrictEqual(window.terminals[0].sent, [`claude --PERMS --name "bead bw-a" --resume ${SESSION} --append-system-prompt "${resumeReminder('bw-a')}" "Verify now was requested (at 2026-10-25T06:36:59Z)."`]);
  });

  test('a session resumed after Reject starts with the send-back prompt and the reason (bw-ybwa)', async () => {
    const { window, launcher } = real([held(['dispatch-needs-merge'])]);
    const prompt = reviewRejectedPrompt('bw-a', 'Suggest better warning text');
    assert.deepStrictEqual(await launcher.showSession('bw-a', { prompt }), { shown: true, resumed: true });
    const [sent] = window.terminals[0].sent;
    assert.ok(sent.includes(`--resume ${SESSION} `), sent);
    assert.ok(sent.endsWith(` "${inert(prompt)}"`), sent);
    assert.ok(sent.endsWith('Reason: Suggest better warning text"'), sent);
  });

  // bw-dvgg: text over MAX_TYPED typed into the live TUI sits unsent as a draft.
  test('Show session with a prompt over MAX_TYPED and a live session types nothing: it replaces the terminal with a resume carrying the prompt', async () => {
    const { window, registry, launcher } = real([held(['dispatch-waiting'])]);
    registry.open('bw-a', 'claude x', '/wt/bw-a');
    const prompt = `Verify now was requested, and ${'the session has nothing it can re-check '.repeat(3)}`.trim();
    assert.ok(prompt.length > MAX_TYPED);
    assert.deepStrictEqual(await launcher.showSession('bw-a', { prompt }), { shown: true, resumed: true });
    assert.deepStrictEqual(window.terminals[0].sent, ['claude x'], 'nothing typed into the live terminal');
    assert.strictEqual(window.terminals[0].disposed, 1, 'the live session is ended for the resume to take over');
    assert.strictEqual(window.terminals.length, 2);
    assert.deepStrictEqual(window.terminals[1].sent, [`claude --PERMS --name "bead bw-a" --resume ${SESSION} --append-system-prompt "${resumeReminder('bw-a')}" "${prompt}"`]);
    assert.strictEqual(window.terminals[1].shown, 1);
    assert.strictEqual(registry.isLive('bw-a'), true);
  });

  test('Show session with a prompt over MAX_TYPED that cannot resume (a custom session command) still types it into the live terminal', async () => {
    const terminals = new FakeTerminals();
    terminals.live.add('bw-a');
    const custom = new Launcher(new FakeBackend([held(['dispatch-waiting'])]), terminals, () => 2, () => [], () => 'mycl {id}', new FakeWorkspaces());
    assert.deepStrictEqual(await custom.showSession('bw-a', { prompt: 'x'.repeat(MAX_TYPED + 1) }), { shown: true, resumed: false });
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('Show session refuses a bead with no recorded session, a closed bead, and a custom session command', async () => {
    const none = real([bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'], metadata: { git_worktree_path: '/wt/bw-a' } })]);
    assert.strictEqual(reason(await none.launcher.showSession('bw-a')), 'no-session');
    const closed = real([{ ...held([]), status: 'closed' }]);
    assert.strictEqual(reason(await closed.launcher.showSession('bw-a')), 'closed');
    const custom = new Launcher(new FakeBackend([held(['dispatch-needs-merge'])]), new FakeTerminals(), () => 2, () => [], () => 'mycl {id}', new FakeWorkspaces());
    assert.strictEqual(reason(await custom.showSession('bw-a')), 'custom-command');
  });

  test('Hide session hides the live terminal; with none it refuses', async () => {
    const { window, registry, launcher } = real([held(['dispatch-running'])]);
    assert.strictEqual(reason(await launcher.hideSession('bw-a')), 'no-session');
    registry.open('bw-a', 'claude x', '/wt/bw-a');
    assert.deepStrictEqual(await launcher.hideSession('bw-a'), { hidden: true });
    assert.strictEqual(window.terminals[0].hidden, 1);
  });

  test('a live session on a bead past its handoff counts against maxSessions: a new sling is queued', async () => {
    const { backend, registry, launcher } = real([held(['dispatch-needs-merge']), bead('bw-b')], 1);
    registry.open('bw-a', 'claude (idle after its handoff)', '/wt/bw-a');
    const r = await launcher.launch('bw-b');
    assert.deepStrictEqual(r, { launched: true, queued: true });
    assert.ok((backend.beads.find((b) => b.id === 'bw-b')?.labels ?? []).includes('dispatch-queued'));
  });

  test('Show session on a live terminal with no prompt types nothing into it', async () => {
    const { window, registry, launcher } = real([held(['dispatch-waiting'])]);
    registry.open('bw-a', 'claude x', '/wt/bw-a');
    assert.deepStrictEqual(await launcher.showSession('bw-a'), { shown: true, resumed: false });
    assert.deepStrictEqual(window.terminals[0].sent, ['claude x']);
  });
});

/** bw-jztx.5: surviving mutants of launcher.ts that were real gaps, one test per behaviour. */
suite('Launcher: guards and rollbacks pinned by mutation testing (bw-jztx.5)', () => {
  const running = (id: string, over: Partial<Issue> = {}) => bead(id, { status: 'in_progress', labels: ['dispatch-running'], ...over });
  const queued = (id: string, over: Partial<Issue> = {}) =>
    bead(id, { status: 'in_progress', labels: ['dispatch-queued'], metadata: { dispatch_wait_reason: 'sessions', [META_SLING]: '2020-01-01T00:00:00.000Z' }, ...over });
  const exactly = (text: string) => (e: Error) => {
    assert.strictEqual(e.message, text);
    return true;
  };

  test('every entry point rejects an id that is not safe on a command line, as a command-failed BackendError, before any call', async () => {
    const bad = 'bw-a" ; calc';
    const { backend, terminals, launcher } = setup([bead('bw-a')]);
    const calls: [string, () => Promise<unknown>][] = [
      ['launch', () => launcher.launch(bad)],
      ['relaunch', () => launcher.relaunch(bad)],
      ['explainCost', () => launcher.explainCost(bad)],
      ['outputTarget', () => launcher.outputTarget(bad)],
      ['showSession', () => launcher.showSession(bad)],
      ['hideSession', () => launcher.hideSession(bad)],
      ['startQueued', () => launcher.startQueued(bad)],
      ['stop', () => launcher.stop(bad)],
    ];
    for (const [name, call] of calls) {
      await assert.rejects(call(), (e: Error) => {
        assert.ok(e instanceof BackendError, name);
        assert.strictEqual(e.kind, 'command-failed', name);
        assert.strictEqual(e.message, `Not a valid bead id:${bad}`, name);
        return true;
      });
    }
    assert.deepStrictEqual([backend.writes, backend.metaWrites, terminals.opened, terminals.plain, terminals.hidden, terminals.shown], [[], [], [], [], [], []]);
  });

  test('a store preflight that fails with anything but a BackendError is thrown, not reported as store-unsafe', async () => {
    const terminals = new FakeTerminals();
    const store = async () => {
      throw new Error('preflight crashed');
    };
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', () => '--PERMS', () => undefined, store);
    await assert.rejects(launcher.launch('bw-a'), exactly('preflight crashed'));
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('a stale dispatch-running label on a closed bead holds no slot, for a launch and a queue start alike', async () => {
    const stale = running('bw-old', { status: 'closed' });
    const launched = setup([stale, bead('bw-a')], 1);
    assert.deepStrictEqual(await launched.launcher.launch('bw-a'), { launched: true });
    const started = setup([stale, queued('bw-a')], 1);
    assert.deepStrictEqual(await started.launcher.startQueued('bw-a'), { started: true });
  });

  test('a running bead carrying other labels too still holds its slot', async () => {
    const { launcher } = setup([running('bw-r', { labels: ['dispatch-running', 'pool:gpu', 'area:ui'] }), bead('bw-a')], 1, undefined, undefined, () => ({ gpu: 9 }));
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true, queued: true });
  });

  test('a bead bd ready leaves out is not-ready, not queued: in progress, already dispatch-labelled, or unready for another reason (an epic)', async () => {
    const blocker = bead('bw-x');
    const blocks = [{ dependsOnId: 'bw-x', type: 'blocks' }];
    for (const [name, b] of [
      ['in progress, blocked', bead('bw-a', { status: 'in_progress', dependencies: blocks })],
      ['dispatch-queued, blocked', bead('bw-a', { labels: ['dispatch-queued'], dependencies: blocks })],
      ['an open epic, unblocked', bead('bw-a', { issueType: 'epic' })],
    ] as const) {
      const { backend, terminals, launcher } = setup([blocker, b]);
      const r = await launcher.launch('bw-a');
      assert.deepStrictEqual(r, { launched: false, reason: 'not-ready', message: 'bw-a is not ready (not open, blocked, or unknown)' }, name);
      assert.deepStrictEqual([backend.writes, backend.metaWrites, terminals.opened], [[], [], []], name);
    }
  });

  suite('progress: "Waiting for <id>"', () => {
    /** bw-a's launch parks in `ready` until released, so a second launch sees it running. */
    const parked = (beads: Issue[]) => {
      const made = setup(beads, 5);
      const slow = made.backend.ready.bind(made.backend);
      let release: (() => void) | undefined;
      made.backend.ready = async () => {
        if (release === undefined) {
          await new Promise<void>((r) => (release = r));
        }
        return slow();
      };
      return { ...made, release: () => release?.() };
    };

    test('a second launch of the same bead is not told it waits for itself', async () => {
      const { launcher, release } = parked([bead('bw-a')]);
      const a = launcher.launch('bw-a');
      await new Promise((r) => setImmediate(r));
      const phases: string[] = [];
      const again = launcher.launch('bw-a', {}, (p) => phases.push(p));
      release();
      await Promise.all([a, again]);
      assert.ok(!phases.some((p) => p.startsWith('Waiting for')), JSON.stringify(phases));
    });

    test('a launch queued behind another needs no onProgress', async () => {
      const { launcher, release } = parked([bead('bw-a'), bead('bw-b')]);
      const a = launcher.launch('bw-a');
      await new Promise((r) => setImmediate(r));
      const b = launcher.launch('bw-b');
      release();
      assert.deepStrictEqual(await Promise.all([a, b]), [{ launched: true }, { launched: true }]);
    });

    test('once a launch has finished, the next one waits for nothing', async () => {
      const { launcher } = setup([bead('bw-a'), bead('bw-b')], 5);
      await launcher.launch('bw-a');
      const phases: string[] = [];
      await launcher.launch('bw-b', {}, (p) => phases.push(p));
      assert.strictEqual(phases[0], 'Checking the store');
    });
  });

  suite('step events', () => {
    const recorder = () => {
      const recorded: Array<[string, BeadEvent]> = [];
      return { recorded, events: { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) } };
    };

    test('a refused launch ends its last phase as failed', async () => {
      const { recorded, events } = recorder();
      const { launcher } = setup([bead('bw-a', { acceptanceCriteria: '' })], 2, () => [], () => undefined, () => ({}), events);
      assert.strictEqual(reason(await launcher.launch('bw-a')), 'ineligible');
      assert.deepStrictEqual(recorded[recorded.length - 1], ['bw-a', { kind: 'step', step: 'Checking eligibility', edge: 'ended', outcome: 'failed' }]);
    });

    test('a launch that throws before any phase records no step at all', async () => {
      const { recorded, events } = recorder();
      const problems = () => {
        throw new Error('shadow check crashed');
      };
      const { launcher } = setup([bead('bw-a')], 2, problems, () => undefined, () => ({}), events);
      await assert.rejects(launcher.launch('bw-a'), /shadow check crashed/);
      assert.deepStrictEqual(recorded, []);
    });

    test('a dependency repair with no detail records an empty detail', async () => {
      const { recorded, events } = recorder();
      const repair = async () => ({ repaired: true, ok: true });
      const launcher = new Launcher(new FakeBackend([bead('bw-a')]), new FakeTerminals(), () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', undefined, undefined, undefined, events, repair);
      await launcher.launch('bw-a');
      assert.deepStrictEqual(recorded.filter(([, e]) => e.kind === 'dependency-repair'), [['bw-a', { kind: 'dependency-repair', context: 'session', ok: true, detail: '' }]]);
    });
  });

  suite('launch rollback', () => {
    test('a failed sling whose rollback is complete rejects with the original message alone', async () => {
      const { terminals, launcher } = setup([bead('bw-a')]);
      terminals.failOpen = true;
      await assert.rejects(launcher.launch('bw-a'), exactly('no shell'));
    });

    test('every rollback step that fails is named, in order', async () => {
      const { backend, terminals, workspaces, launcher } = setup([bead('bw-a')]);
      terminals.failOpen = true;
      backend.removeLabel = async () => {
        throw new Error('label locked');
      };
      workspaces.discard = async () => {
        throw new Error('worktree is locked');
      };
      await assert.rejects(launcher.launch('bw-a'), exactly('no shell (rollback incomplete: label: label locked; branch/worktree: worktree is locked)'));
    });

    test('a bead that cannot be read back after the failed claim is rolled back in full', async () => {
      const { backend, terminals, launcher } = setup([bead('bw-a')]);
      terminals.failOpen = true;
      backend.show = async () => {
        throw new Error('bd unreadable');
      };
      await assert.rejects(launcher.launch('bw-a'), exactly('no shell'));
      const b = backend.beads[0];
      assert.deepStrictEqual([b.status, b.labels, b.metadata], ['open', [], {}]);
    });

    test('a prior number or boolean metadata value is restored as text, not removed', async () => {
      const { backend, terminals, launcher } = setup([bead('bw-a', { metadata: { [META_RETRY_COUNT]: 3, git_worktree_path: true } as unknown as Record<string, string> })]);
      terminals.failOpen = true;
      await assert.rejects(launcher.launch('bw-a'), exactly('no shell'));
      assert.deepStrictEqual(backend.beads[0].metadata, { [META_RETRY_COUNT]: '3', git_worktree_path: 'true' });
    });

    test('a workspace that reports nothing about what it created is not discarded, and does not break the rollback', async () => {
      const { backend, terminals, workspaces, launcher } = setup([bead('bw-a')]);
      workspaces.ensure = async (id: string) => ({ branch: `bead/${id}`, path: `C:/repo/.beads/worktrees/${id}` });
      terminals.failOpen = true;
      await assert.rejects(launcher.launch('bw-a'), exactly('no shell'));
      assert.deepStrictEqual(workspaces.discarded, []);
      assert.deepStrictEqual(backend.beads[0].labels, []);
    });
  });

  suite('enqueue rollback', () => {
    /** At the cap, so the launch queues bw-a. */
    const atCap = () => setup([running('bw-r'), bead('bw-a')], 1);
    const a = (backend: FakeBackend) => backend.beads.find((b) => b.id === 'bw-a')!;

    test('a wait reason that cannot be written undoes only that, and nothing it never did', async () => {
      const { backend, workspaces, launcher } = atCap();
      backend.failKey = 'dispatch_wait_reason';
      await assert.rejects(launcher.launch('bw-a'), exactly('metadata write refused'));
      assert.deepStrictEqual(backend.writes, [], 'no label removed, no status reset: neither was written');
      assert.deepStrictEqual(workspaces.discarded, [], 'a queued bead has no workspace to discard');
      assert.deepStrictEqual([a(backend).status, a(backend).labels, a(backend).metadata ?? {}], ['open', [], {}]);
    });

    test('a queued label that cannot be added removes the wait reason already written', async () => {
      const { backend, launcher } = atCap();
      backend.failAdd = true;
      await assert.rejects(launcher.launch('bw-a'), exactly('bd down'));
      assert.deepStrictEqual(a(backend).metadata, {});
    });

    test('a status that cannot be set removes the queued label and the wait reason', async () => {
      const { backend, launcher } = atCap();
      backend.setStatus = async () => {
        throw new Error('status refused');
      };
      await assert.rejects(launcher.launch('bw-a'), exactly('status refused'));
      assert.deepStrictEqual([a(backend).status, a(backend).labels, a(backend).metadata], ['open', [], {}]);
      assert.ok(backend.writes.includes('remove bw-a dispatch-queued'), JSON.stringify(backend.writes));
    });

    test('rollback steps that fail are named in the error', async () => {
      const { backend, launcher } = atCap();
      backend.setStatus = async () => {
        throw new Error('status refused');
      };
      backend.removeLabel = async () => {
        throw new Error('label locked');
      };
      backend.unsetMetadata = async () => {
        throw new Error('meta locked');
      };
      await assert.rejects(launcher.launch('bw-a'), exactly('status refused (rollback incomplete: label: label locked; metadata dispatch_wait_reason: meta locked; metadata dispatch_sling: meta locked)'));
    });
  });

  suite('startQueued', () => {
    test('a closed bead still labelled dispatch-queued is not started', async () => {
      const { backend, terminals, launcher } = setup([queued('bw-a', { status: 'closed' })]);
      assert.deepStrictEqual(await launcher.startQueued('bw-a'), { started: false, reason: 'not-queued', message: 'bw-a is not dispatch-queued any more' });
      assert.deepStrictEqual([backend.writes, backend.metaWrites, terminals.opened], [[], [], []]);
    });

    test('a start resets the retry count to "0"', async () => {
      const { backend, launcher } = setup([queued('bw-a', { metadata: { dispatch_wait_reason: 'sessions', [META_RETRY_COUNT]: '2' } })]);
      assert.deepStrictEqual(await launcher.startQueued('bw-a'), { started: true });
      assert.strictEqual(backend.beads[0].metadata?.[META_RETRY_COUNT], '0');
    });

    test('a wait reason already right is not rewritten on every pass', async () => {
      const capped = setup([running('bw-r'), queued('bw-a')], 1);
      assert.strictEqual((await capped.launcher.startQueued('bw-a')).started, false);
      assert.deepStrictEqual(capped.backend.metaWrites, []);
      const holder = running('bw-g', { labels: ['dispatch-running', 'pool:gpu'] });
      const pooled = setup([holder, queued('bw-a', { labels: ['dispatch-queued', 'pool:gpu'], metadata: { dispatch_wait_reason: 'pool:gpu' } })], 5, undefined, undefined, () => ({ gpu: 1 }));
      assert.strictEqual(reason(await pooled.launcher.startQueued('bw-a')), 'pool');
      assert.deepStrictEqual(pooled.backend.metaWrites, []);
    });

    test('a failed start with a complete rollback rejects with the original message alone', async () => {
      const { terminals, launcher } = setup([queued('bw-a')]);
      terminals.failOpen = true;
      await assert.rejects(launcher.startQueued('bw-a'), exactly('no shell'));
    });

    test('a failed start names every rollback step that failed', async () => {
      const { backend, terminals, workspaces, launcher } = setup([queued('bw-a')]);
      terminals.open = () => {
        backend.failAdd = true; // the relabel back to dispatch-queued fails too
        throw new Error('no shell');
      };
      workspaces.discard = async () => {
        throw new Error('worktree is locked');
      };
      await assert.rejects(launcher.startQueued('bw-a'), exactly('no shell (rollback incomplete: label: bd down; branch/worktree: worktree is locked)'));
    });

    test('a bead that cannot be read back after the failed claim goes back to queued, still in_progress', async () => {
      const { backend, terminals, launcher } = setup([queued('bw-a')]);
      terminals.failOpen = true;
      const show = backend.show.bind(backend);
      let shows = 0;
      backend.show = async (id: string) => {
        if (++shows > 1) {
          throw new Error('bd unreadable');
        }
        return show(id);
      };
      await assert.rejects(launcher.startQueued('bw-a'), exactly('no shell'));
      const b = backend.beads[0];
      assert.deepStrictEqual([b.status, b.labels, b.metadata], ['in_progress', ['dispatch-queued'], { dispatch_wait_reason: 'sessions', [META_SLING]: '2020-01-01T00:00:00.000Z' }]);
    });
  });

  suite('relaunch', () => {
    const lost = (metadata: Record<string, string> = { git_worktree_path: '/wt/bw-a' }) => running('bw-a', { metadata });

    test('a refusal is a full not-launched result', async () => {
      const { launcher } = setup([bead('bw-a')]);
      assert.deepStrictEqual(await launcher.relaunch('bw-a'), { launched: false, reason: 'not-relaunchable', message: 'bw-a is not session-lost (use Show Session or Set aside)' });
    });

    test('a custom sessionCommand skips the shadow check, as a launch does', async () => {
      const { terminals, launcher } = setup([lost()], 2, () => ['/bw-dispatch is shadowed'], () => 'fake {id}');
      assert.deepStrictEqual(await launcher.relaunch('bw-a'), { launched: true });
      assert.strictEqual(terminals.opened.length, 1);
    });

    test('a session id that is silently not stored starts nothing', async () => {
      const { backend, terminals, launcher } = setup([running('bw-a')]);
      backend.setMetadata = async () => undefined;
      await assert.rejects(launcher.relaunch('bw-a'), exactly('dispatch_session not recorded for bw-a: did not read back'));
      assert.deepStrictEqual(terminals.opened, []);
    });

    test('dependencies are repaired in the recorded worktree, and not at all without one', async () => {
      for (const [metadata, expected] of [
        [{ git_worktree_path: '/wt/bw-a' }, ['/wt/bw-a']],
        [{}, []],
      ] as const) {
        const repaired: string[] = [];
        const repair = async (dir: string) => (repaired.push(dir), { repaired: false, ok: true });
        const launcher = new Launcher(new FakeBackend([lost(metadata)]), new FakeTerminals(), () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', undefined, undefined, undefined, undefined, repair);
        assert.deepStrictEqual(await launcher.relaunch('bw-a'), { launched: true });
        assert.deepStrictEqual(repaired, expected);
      }
    });
  });

  suite('the handoff script on the command line', () => {
    const make = (handoff: string | undefined, sessionCommand: () => string | undefined = () => undefined) => {
      const terminals = new FakeTerminals();
      const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], sessionCommand, new FakeWorkspaces(), () => 'sid', () => '--PERMS', () => handoff);
      return { terminals, launcher };
    };

    test('a shell-inert handoff path is the second argument of /bw-dispatch; an unsafe one, or none, is left out', async () => {
      for (const [handoff, expected] of [
        ['/ext/scripts/dispatch/handoff.js', 'claude --PERMS --name "bead bw-a" --session-id sid "/beadweaver-kit:bw-dispatch bw-a /ext/scripts/dispatch/handoff.js"'],
        ['/ext/a b"; calc', 'claude --PERMS --name "bead bw-a" --session-id sid "/beadweaver-kit:bw-dispatch bw-a"'],
        [undefined, 'claude --PERMS --name "bead bw-a" --session-id sid "/beadweaver-kit:bw-dispatch bw-a"'],
      ] as const) {
        const { terminals, launcher } = make(handoff);
        await launcher.launch('bw-a');
        assert.strictEqual(terminals.opened[0].command, expected, String(handoff));
      }
    });

    test('a custom sessionCommand gets the handoff path for {handoff}, or nothing when there is none', async () => {
      for (const [handoff, expected] of [
        ['/ext/handoff.js', 'mycl /ext/handoff.js bw-a'],
        [undefined, 'mycl  bw-a'],
      ] as const) {
        const { terminals, launcher } = make(handoff, () => 'mycl {handoff} {id}');
        await launcher.launch('bw-a');
        assert.strictEqual(terminals.opened[0].command, expected, String(handoff));
      }
    });
  });

  suite('Show session, Hide session, View output, Stop', () => {
    const meta = { [META_DISPATCH_SESSION]: SID, git_worktree_path: '/wt/bw-a' };
    const make = (over: Partial<Issue>, sessionCommand: () => string | undefined = () => undefined) => {
      const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels: ['dispatch-waiting'], ...over })]);
      const terminals = new FakeTerminals();
      return { backend, terminals, launcher: new Launcher(backend, terminals, () => 2, () => [], sessionCommand, new FakeWorkspaces()) };
    };

    test('refusals are full not-shown results', async () => {
      assert.deepStrictEqual(await make({ status: 'closed', metadata: { ...meta } }).launcher.showSession('bw-a'), { shown: false, reason: 'closed', message: 'bw-a is closed' });
      assert.deepStrictEqual(await make({ metadata: { ...meta } }, () => 'mycl {id}').launcher.showSession('bw-a'), {
        shown: false,
        reason: 'custom-command',
        message: 'bw-a has no live session, and a custom beadweaver.lite.sessionCommand cannot be resumed',
      });
      assert.deepStrictEqual(await make({}).launcher.hideSession('bw-a'), { hidden: false, reason: 'no-session', message: 'bw-a has no live session to hide' });
    });

    test('a recorded session id with surrounding whitespace is resumed, trimmed', async () => {
      const { terminals, launcher } = make({ metadata: { ...meta, [META_DISPATCH_SESSION]: ` ${SID}\n` } });
      assert.deepStrictEqual(await launcher.showSession('bw-a'), { shown: true, resumed: true });
      assert.strictEqual(terminals.opened[0].command, resumeCommand('bw-a'));
    });

    test('a bead with no metadata at all is no-session, not an error', async () => {
      const r = await make({}).launcher.showSession('bw-a');
      assert.strictEqual(reason(r), 'no-session');
    });

    test('an empty git_worktree_path is no worktree', async () => {
      const { terminals, launcher } = make({ metadata: { ...meta, git_worktree_path: '' } });
      assert.deepStrictEqual(await launcher.showSession('bw-a'), { shown: false, reason: 'no-worktree', message: 'bw-a records no git_worktree_path to resume in' });
      assert.deepStrictEqual(terminals.opened, []);
    });

    test('a prompt for a live session whose terminals cannot be typed into is dropped, not an error', async () => {
      const { terminals, launcher } = make({ metadata: { ...meta } });
      terminals.live.add('bw-a');
      assert.deepStrictEqual(await launcher.showSession('bw-a', { prompt: 'Verify now was requested' }), { shown: true, resumed: false });
    });

    test('View output refuses a closed bead even with a recorded session and worktree', async () => {
      const { launcher } = make({ status: 'closed', metadata: { ...meta } });
      assert.deepStrictEqual(await launcher.outputTarget('bw-a'), { ok: false, reason: 'not-viewable', message: 'bw-a is closed' });
    });

    test('Stop refuses a closed or unlabelled bead even while its terminal is live', async () => {
      for (const over of [{ status: 'closed', labels: ['dispatch-running'] }, { labels: [] }] as Partial<Issue>[]) {
        const { terminals, launcher } = make(over);
        terminals.live.add('bw-a');
        assert.deepStrictEqual(await launcher.stop('bw-a'), { stopped: false, reason: 'not-in-session', message: 'bw-a is not in session (no live dispatch-running session to stop)' }, JSON.stringify(over));
        assert.deepStrictEqual(terminals.stopped, []);
      }
    });

    test('the live-session refusal names the bead and the verb', () => {
      assert.strictEqual(liveSessionMessage('bw-a', 'Explain the cost'), 'bw-a has a live session: Explain the cost would start a second process on its transcript. Use View output to watch it');
    });
  });
});

suite('Launcher: billing_mode (bw-stxq.1 AC3)', () => {
  const launcherWith = (beads: Issue[], mode: () => 'plan' | 'plan+extra' | 'api' | undefined) => {
    const backend = new FakeBackend(beads);
    const launcher = new Launcher(backend, new FakeTerminals(), () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', undefined, undefined, undefined, undefined, undefined, undefined, mode);
    return { backend, launcher };
  };

  test('a launched session records billing_mode on its bead, read back', async () => {
    for (const mode of ['plan', 'plan+extra', 'api'] as const) {
      const { backend, launcher } = launcherWith([bead('bw-a')], () => mode);
      assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
      assert.strictEqual((await backend.show('bw-a')).metadata?.billing_mode, mode);
    }
  });

  test('an unknown mode records nothing rather than a guess', async () => {
    const { backend, launcher } = launcherWith([bead('bw-a')], () => undefined);
    await launcher.launch('bw-a');
    assert.strictEqual((await backend.show('bw-a')).metadata?.billing_mode, undefined);
  });

  test('a queued bead started later records the mode at the start', async () => {
    const { backend, launcher } = launcherWith([bead('bw-a', { status: 'in_progress', labels: ['dispatch-queued'], metadata: { dispatch_wait_reason: 'sessions' } })], () => 'api');
    assert.deepStrictEqual(await launcher.startQueued('bw-a'), { started: true });
    assert.strictEqual((await backend.show('bw-a')).metadata?.billing_mode, 'api');
  });
});

suite('Launcher: a bead slung directly is not gated by capacity (bw-yjdk.4 AC5)', () => {
  test('with a free slot it starts running at once: no window:/week: wait reason, nothing queued, whatever the capacity reading says', async () => {
    // The capacity gate lives in the wait queue (waitQueue.ts) only; the launcher takes no capacity input but the billing mode.
    const { backend, launcher } = setup([bead('bw-a')]);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    const b = backend.beads[0];
    assert.ok((b.labels ?? []).includes('dispatch-running'));
    assert.ok(!(b.labels ?? []).includes('dispatch-queued'));
    assert.strictEqual(b.metadata?.dispatch_wait_reason, undefined);
  });
});

suite('Launcher: bead branch checked out in the main checkout (bw-axzc.3)', () => {
  const checkedOut = () => new BranchCheckedOutError('bead/bw-a', 'Z:/repo');

  test('bead branch checked out: a sling goes to Needs you naming the main checkout and the two ways out, with no git text and nothing created (AC1)', async () => {
    const { backend, workspaces, terminals, launcher } = setup([bead('bw-a')]);
    workspaces.ensureError = checkedOut();
    const r = await launcher.launch('bw-a');

    assert.strictEqual(r.launched, false);
    assert.strictEqual(reason(r), 'branch-checked-out');
    const b = backend.beads[0];
    assert.deepStrictEqual(b.labels, ['dispatch-waiting']);
    assert.strictEqual(waitingReasonOf(b), 'blocked');
    assert.strictEqual(b.metadata?.[META_FAILURE_REASON], 'bead/bw-a is checked out in Z:/repo; switch it to another branch, or use Open bead worktree');
    assert.doesNotMatch(String(b.metadata?.[META_FAILURE_REASON]), /already checked out|already used by worktree/);
    assert.strictEqual(b.status, 'in_progress');
    assert.deepStrictEqual(terminals.opened, []);
    assert.strictEqual(b.metadata?.git_worktree_path, undefined);
  });

  test('bead branch checked out: a queued bead the wait queue starts goes to Needs you the same way', async () => {
    const { backend, workspaces, launcher } = setup([bead('bw-a', { status: 'in_progress', labels: ['dispatch-queued'], metadata: { dispatch_wait_reason: 'sessions' } })]);
    workspaces.ensureError = checkedOut();
    const r = await launcher.startQueued('bw-a');

    assert.deepStrictEqual(r, { started: false, reason: 'checked-out', message: 'bead/bw-a is checked out in Z:/repo; switch it to another branch, or use Open bead worktree' });
    assert.deepStrictEqual(backend.beads[0].labels, ['dispatch-waiting']);
    assert.strictEqual(waitingReasonOf(backend.beads[0]), 'blocked');
  });

  test('bead branch checked out: any other ensure failure still throws and leaves the bead alone', async () => {
    const { backend, workspaces, launcher } = setup([bead('bw-a')]);
    workspaces.ensureError = new Error('git worktree failed');
    await assert.rejects(launcher.launch('bw-a'), /git worktree failed/);
    assert.deepStrictEqual(backend.writes, []);
  });
});

/** bw-rjhq: a bounded session with no sign-in of its own would stop at Claude Code's setup screens while its bead shows Running. */
suite('Launcher: sign-in before a bounded session (bw-rjhq)', () => {
  const build = (signIn: () => Promise<{ ok: true } | { ok: false; message: string }>, o: { why?: string; off?: boolean; sessionCommand?: string } = {}) => {
    const backend = new FakeBackend([bead('bw-a'), bead('bw-b')]);
    const terminals = new FakeTerminals();
    const launcher = new Launcher(backend, terminals, () => 2, () => [], () => o.sessionCommand, new FakeWorkspaces(), () => 'sid', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
      off: () => o.off === true,
      onUnavailable: () => 'detectOnly',
      whyUnavailable: async () => o.why,
      name: 'windows',
      signIn,
    });
    return { backend, terminals, launcher };
  };
  const refused = async () => ({ ok: false as const, message: 'Claude Code is not signed in for Beadweaver sessions' });

  test('no sign-in: Sling starts nothing and writes nothing, and says why', async () => {
    const { backend, terminals, launcher } = build(refused);
    const r = await launcher.launch('bw-a');
    assert.strictEqual(reason(r), 'not-signed-in');
    assert.match(message(r), /not signed in/);
    assert.deepStrictEqual(terminals.opened, []);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('no sign-in: Sling epic queues nothing', async () => {
    const { backend, launcher } = build(refused);
    const r = await launcher.enqueueMany(['bw-a', 'bw-b'], backend.beads);
    assert.deepStrictEqual(r.enqueued, []);
    assert.deepStrictEqual(r.refused.map((x) => x.reason), ['not-signed-in', 'not-signed-in']);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('signed in: the launch goes on, and a second bead does not wait behind the first one\'s sign-in', async () => {
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    let calls = 0;
    const { terminals, launcher } = build(async () => {
      if (calls++ === 0) {
        await gate;
      }
      return { ok: true };
    });
    const first = launcher.launch('bw-a');
    assert.deepStrictEqual(await launcher.launch('bw-b'), { launched: true });
    release();
    assert.deepStrictEqual(await first, { launched: true });
    assert.strictEqual(terminals.opened.length, 2);
  });

  test('a session that will not be bounded is not asked to sign in', async () => {
    const never = async () => assert.fail('not asked');
    for (const o of [{ why: 'no boundary here' }, { off: true }, { sessionCommand: 'my-agent {id}' }]) {
      const { launcher } = build(never, o);
      assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true }, JSON.stringify(o));
    }
  });
});

/** Folder trust (bw-znky): the real check against an isolated state file, never the real ~/.claude.json. */
suite('Launcher.launch folder trust', () => {
  const WORKTREE = 'C:/repo/.beads/worktrees/bw-a';
  let dir: string;
  let file: string;
  const state = () => JSON.parse(fs.readFileSync(file, 'utf8')) as { projects?: Record<string, { hasTrustDialogAccepted?: boolean }>; keep?: string };

  function build(answer: TrustChoice | undefined) {
    const backend = new FakeBackend([bead('bw-a')]);
    const terminals = new FakeTerminals();
    const workspaces = new FakeWorkspaces();
    const asked: string[] = [];
    const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, workspaces, () => 'sid', () => '--PERMS', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, (cwd) =>
      ensureFolderTrusted(cwd, file, async (d) => {
        asked.push(d);
        return answer;
      }),
    );
    return { backend, terminals, workspaces, launcher, asked };
  }

  suiteSetup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-trust-'));
    file = path.join(dir, '.claude.json');
  });
  teardown(() => fs.rmSync(file, { force: true }));
  suiteTeardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('an untrusted folder asks before any terminal opens or claim is written (AC1)', async () => {
    fs.writeFileSync(file, JSON.stringify({ projects: {}, keep: 'x' }));
    const { terminals, backend, launcher, asked } = build('cancel');
    await launcher.launch('bw-a');
    assert.deepStrictEqual(asked, [WORKTREE]);
    assert.deepStrictEqual(terminals.opened, []);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('Trust records exactly that folder, keeps the rest of the file, and the session launches (AC2)', async () => {
    fs.writeFileSync(file, JSON.stringify({ projects: { 'C:/other': { hasTrustDialogAccepted: false, allowedTools: [] } }, keep: 'x' }));
    const { terminals, launcher } = build('trust');
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.strictEqual(terminals.opened.length, 1);
    assert.strictEqual(state().projects?.[WORKTREE]?.hasTrustDialogAccepted, true);
    assert.strictEqual(state().projects?.['C:/other']?.hasTrustDialogAccepted, false);
    assert.strictEqual(state().keep, 'x');
  });

  test('a missing state file is created on Trust', async () => {
    const { launcher } = build('trust');
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.strictEqual(state().projects?.[WORKTREE]?.hasTrustDialogAccepted, true);
  });

  test('Cancel, or a dismissed dialog, launches nothing, records no trust and leaves the bead not running (AC3)', async () => {
    for (const answer of ['cancel', undefined] as const) {
      fs.writeFileSync(file, JSON.stringify({ projects: {} }));
      const { terminals, backend, workspaces, launcher } = build(answer);
      const r = await launcher.launch('bw-a');
      assert.strictEqual(reason(r), 'untrusted');
      assert.match(message(r), /trust/i);
      assert.deepStrictEqual(terminals.opened, []);
      assert.deepStrictEqual(state().projects, {});
      assert.strictEqual(backend.beads[0].status, 'open');
      assert.deepStrictEqual(backend.beads[0].labels, []);
      assert.deepStrictEqual(workspaces.discarded.map((w) => w.branch), ['bead/bw-a'], 'the worktree this launch created is removed');
    }
  });

  test('a folder trusted itself or through an ancestor launches with no question (AC4)', async () => {
    // Case folds only on Windows (folderTrust.ts normalize), so the upper-case spelling is a Windows case.
    for (const trusted of [WORKTREE, 'C:/repo', ...(process.platform === 'win32' ? ['c:\\REPO\\'] : ['C:\\repo\\'])]) {
      fs.writeFileSync(file, JSON.stringify({ projects: { [trusted]: { hasTrustDialogAccepted: true } } }));
      const { terminals, launcher, asked } = build('cancel');
      assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true }, trusted);
      assert.deepStrictEqual(asked, [], trusted);
      assert.strictEqual(terminals.opened.length, 1);
    }
  });

  test('an ancestor entry without the trust flag does not count', async () => {
    fs.writeFileSync(file, JSON.stringify({ projects: { 'C:/repo': { hasTrustDialogAccepted: false } } }));
    const { launcher, asked } = build('cancel');
    await launcher.launch('bw-a');
    assert.deepStrictEqual(asked, [WORKTREE]);
  });

  test('a state file that is not JSON is never overwritten: the launch is refused', async () => {
    fs.writeFileSync(file, '{not json');
    const { terminals, launcher } = build('trust');
    const r = await launcher.launch('bw-a');
    assert.strictEqual(reason(r), 'untrusted');
    assert.deepStrictEqual(terminals.opened, []);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '{not json');
  });

  test('a custom sessionCommand is not claude, so no trust question is asked', async () => {
    const backend = new FakeBackend([bead('bw-a')]);
    const asked: string[] = [];
    const launcher = new Launcher(backend, new FakeTerminals(), () => 2, () => [], () => 'echo {id}', new FakeWorkspaces(), () => 'sid', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, async (c) => {
      asked.push(c);
      return { ok: false, message: 'no' };
    });
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.deepStrictEqual(asked, []);
  });
});

suite('a launch while the project has no gate commands is refused, offering Set up verification (bw-thax.3)', () => {
  const NONE = 'No build or test commands are set for this project. Choose "Set up verification" to agree them first; the bead was not claimed';
  /** verificationMissing is the Launcher's 21st constructor argument; 8-20 keep their defaults. */
  const make = (issue: Issue, verification: () => string | undefined) => {
    const backend = new FakeBackend([issue]);
    const terminals = new FakeTerminals();
    const rest: unknown[] = new Array(13).fill(undefined);
    const launcher = new (Launcher as unknown as new (...a: unknown[]) => Launcher)(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', ...rest, verification);
    return { backend, terminals, launcher };
  };
  const queued = () => bead('bw-a', { status: 'in_progress', labels: ['dispatch-queued'] });

  test('a sling is refused before anything is claimed, naming Set up verification, and opens no session', async () => {
    const { backend, terminals, launcher } = make(bead('bw-a'), () => NONE);
    const r = await launcher.launch('bw-a');
    assert.deepStrictEqual(r, { launched: false, reason: 'no-verification', message: NONE });
    assert.match(message(r), /Set up verification/);
    assert.deepStrictEqual([backend.writes, terminals.opened], [[], []]);
  });

  test('sling epic (enqueue), a queue start and a relaunch are refused the same way', async () => {
    const e = make(bead('bw-a'), () => NONE);
    const enq = await e.launcher.enqueueMany(['bw-a'], e.backend.beads);
    assert.deepStrictEqual(enq, { enqueued: [], refused: [{ id: 'bw-a', reason: 'no-verification', message: NONE }] });
    const q = make(queued(), () => NONE);
    assert.deepStrictEqual(await q.launcher.startQueued('bw-a'), { started: false, reason: 'no-verification', message: NONE });
    assert.ok((q.backend.beads[0].labels ?? []).includes('dispatch-queued'));
    const lost = bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'], metadata: { git_worktree_path: '/wt', [META_DISPATCH_SESSION]: 'x' } });
    const r = make(lost, () => NONE);
    assert.strictEqual((await r.launcher.relaunch('bw-a') as { reason?: string }).reason, 'no-verification');
    assert.deepStrictEqual([e.terminals.opened, q.terminals.opened, r.terminals.opened], [[], [], []]);
  });

  test('a project with gate commands never refuses', async () => {
    const { launcher, terminals } = make(bead('bw-a'), () => undefined);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.strictEqual(terminals.opened.length, 1);
  });
});

suite('a launch without a handoff script is refused, by name (bw-czub)', () => {
  const MISSING = 'the handoff script could not be found';
  /** handoffMissing is the Launcher's 19th constructor argument; arguments 8-18 keep their defaults. */
  const make = (issue: Issue, override?: string) => {
    const backend = new FakeBackend([issue]);
    const terminals = new FakeTerminals();
    const rest: unknown[] = new Array(11).fill(undefined);
    const launcher = new (Launcher as unknown as new (...a: unknown[]) => Launcher)(backend, terminals, () => 2, () => [], () => override, new FakeWorkspaces(), () => 'sid', ...rest, () => MISSING);
    return { backend, terminals, launcher };
  };
  const queued = () => bead('bw-a', { status: 'in_progress', labels: ['dispatch-queued'] });

  test('a fresh launch is refused before anything is claimed, and opens no session', async () => {
    const { backend, terminals, launcher } = make(bead('bw-a'));
    const r = await launcher.launch('bw-a');
    assert.deepStrictEqual(r, { launched: false, reason: 'handoff-script-missing', message: MISSING });
    assert.deepStrictEqual([backend.writes, terminals.opened], [[], []]);
  });

  test('the blocked-then-unblocked (queue) launch is refused the same way and stays queued', async () => {
    const { backend, terminals, launcher } = make(queued());
    const r = await launcher.startQueued('bw-a');
    assert.deepStrictEqual(r, { started: false, reason: 'handoff-script-missing', message: MISSING });
    assert.deepStrictEqual(terminals.opened, []);
    assert.ok((backend.beads[0].labels ?? []).includes('dispatch-queued'));
  });

  test('a relaunch is refused, and a sessionCommand override (which runs its own command) is not', async () => {
    const lost = bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'], metadata: { git_worktree_path: '/wt', [META_DISPATCH_SESSION]: 'x' } });
    const relaunch = make(lost);
    assert.strictEqual((await relaunch.launcher.relaunch('bw-a') as { reason?: string }).reason, 'handoff-script-missing');
    assert.deepStrictEqual(relaunch.terminals.opened, []);
    const custom = make(bead('bw-a'), 'echo {id}');
    assert.deepStrictEqual(await custom.launcher.launch('bw-a'), { launched: true });
  });

  test('every launch with a script resolved carries it as $1, a queue start included', async () => {
    const terminals = new FakeTerminals();
    const launcher = new Launcher(new FakeBackend([queued()]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', () => '--P', () => 'C:/stable/handoff.js');
    assert.deepStrictEqual(await launcher.startQueued('bw-a'), { started: true });
    assert.match(terminals.opened[0].command, / bw-a C:\/stable\/handoff\.js"$/);
  });
});
