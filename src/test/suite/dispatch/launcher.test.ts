import * as assert from 'assert';
import { dispatchPermissionFlags } from '../../../dispatch/permissions';
import { BackendError, Issue, IssueChanges } from '../../../backend/types';
import { META_DISPATCH_SESSION, META_DISPATCH_STARTED_AT, META_RETRY_COUNT, META_SESSION_ID, META_SLING, META_VERIFY, decodeSling } from '../../../dispatch/conventions';
import { BeadEvent } from '../../../dispatch/events';
import { StopResult } from '../../../backend/types';
import { BeadWorkspace, BeadWorkspaces, Launcher, LauncherBackend, ResumeKind, resumeReminder, SessionTerminals } from '../../../dispatch/launcher';
import { inert } from '../../../dispatch/retry';
import { FakeIssueBackend } from '../../fakes/fakeBackend';
import { SessionRegistry, TerminalWindow } from '../../../dispatch/sessions';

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
  readonly started: { id: string; command: string; cwd: string }[] = [];
  failOpen = false;
  readonly connected: { id: string; command: string; cwd: string }[] = [];
  connect(id: string, command: string, cwd: string) {
    if (this.failOpen) {
      throw new Error('no shell');
    }
    this.connected.push({ id, command, cwd });
  }
  startProcess(id: string, command: string, cwd: string) {
    if (this.failOpen) {
      throw new Error('no shell');
    }
    this.started.push({ id, command, cwd });
    this.live.add(id);
  }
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
  async push() {}
  async discard(w: BeadWorkspace) {
    this.discarded.push(w);
  }
  async ensure(id: string): Promise<BeadWorkspace> {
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
    assert.strictEqual(terminals.started[0].cwd, 'C:/repo/.beads/worktrees/bw-a');
    assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-running', 'status bw-a in_progress'], 'nothing in the launch path clears the session id or the label');
  });

  test('the session runs as a background claude -p with the recorded --session-id, no terminal opened (bw-rdcs.2 AC2)', async () => {
    const { terminals, launcher } = setup([bead('bw-a')]);
    await launcher.launch('bw-a');
    assert.deepStrictEqual(terminals.opened, []);
    assert.deepStrictEqual(terminals.started, [
      { id: 'bw-a', command: `claude -p ${dispatchPermissionFlags([])} --session-id 00000000-0000-4000-8000-000000000001 "/bw-dispatch bw-a"`, cwd: 'C:/repo/.beads/worktrees/bw-a' },
    ]);
  });

  test('the permission flags come from the launcher setting (build commands included) and precede the prompt (bw-napf)', async () => {
    const terminals = new FakeTerminals();
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', () => '--PERMS');
    await launcher.launch('bw-a');
    assert.strictEqual(terminals.started[0].command, 'claude -p --PERMS --session-id sid "/bw-dispatch bw-a"');
  });

  test('the flags are per session: asked for with the bead and the session id the launch chose (bw-qjxw.1)', async () => {
    const terminals = new FakeTerminals();
    const flags = (id: string, session?: string) => `--PERMS:${id}:${session}`;
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', flags);
    await launcher.launch('bw-a');
    assert.strictEqual(terminals.started[0].command, 'claude -p --PERMS:bw-a:sid --session-id sid "/bw-dispatch bw-a"');
  });

  suite('terminal session mode (bw-zfkb.2)', () => {
    const SID = '00000000-0000-4000-8000-000000000009';
    const make = (mode: 'terminal' | 'background' | undefined, flags: (id: string, session?: string) => string, command: () => string | undefined = () => undefined) => {
      const terminals = new FakeTerminals();
      const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], command, new FakeWorkspaces(), () => SID, flags, () => '/ext/handoff.js', async () => undefined, mode === undefined ? undefined : () => mode);
      return { terminals, launcher };
    };
    const flagsOf = (id: string, session?: string) => `--PERMS:${id}:${session}`;

    test('terminal mode opens the bead terminal with an interactive claude (no -p) and starts no background process', async () => {
      const { terminals, launcher } = make('terminal', flagsOf);
      await launcher.launch('bw-a');
      assert.deepStrictEqual(terminals.started, []);
      assert.deepStrictEqual(terminals.opened, [
        { id: 'bw-a', command: `claude --PERMS:bw-a:undefined --session-id ${SID} "/bw-dispatch bw-a /ext/handoff.js"`, cwd: 'C:/repo/.beads/worktrees/bw-a' },
      ]);
    });

    test('terminal mode asks for the flags without a session id, so no ask config or prompt tool is set up', async () => {
      const seen: Array<string | undefined> = [];
      const { launcher } = make('terminal', (_id, session) => (seen.push(session), '--P'));
      await launcher.launch('bw-a');
      assert.deepStrictEqual(seen, [undefined]);
    });

    test('terminal mode with the real flags carries the deny list with PowerShell twins and the isolation settings', async () => {
      const real = () => dispatchPermissionFlags([], undefined, undefined, [], 'C:/store/isolation.json');
      const { terminals, launcher } = make('terminal', real);
      await launcher.launch('bw-a');
      const command = terminals.opened[0].command;
      assert.match(command, /--permission-mode manual/);
      assert.match(command, /"Bash\(git push:\*\)"/);
      assert.match(command, /"PowerShell\(git push:\*\)"/);
      assert.match(command, /--disallowedTools/);
      assert.match(command, /--setting-sources "project,local" --settings "C:\/store\/isolation\.json"/);
      assert.doesNotMatch(command, /--permission-prompt-tool|--mcp-config/);
      assert.doesNotMatch(command, /\bclaude -p\b/);
    });

    test('background mode is unchanged: startProcess with claude -p and the session-scoped flags, no terminal', async () => {
      const { terminals, launcher } = make('background', flagsOf);
      await launcher.launch('bw-a');
      assert.deepStrictEqual(terminals.opened, []);
      assert.strictEqual(terminals.started[0].command, `claude -p --PERMS:bw-a:${SID} --session-id ${SID} "/bw-dispatch bw-a /ext/handoff.js"`);
    });

    test('with no mode given the launcher stays on the background path', async () => {
      const { terminals, launcher } = make(undefined, flagsOf);
      await launcher.launch('bw-a');
      assert.strictEqual(terminals.opened.length, 0);
      assert.strictEqual(terminals.started.length, 1);
    });

    test('terminal mode records the same bead state as background (session id, worktree, running label)', async () => {
      const backend = new FakeBackend([bead('bw-a')]);
      const terminals = new FakeTerminals();
      const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => SID, flagsOf, () => undefined, async () => undefined, () => 'terminal');
      await launcher.launch('bw-a');
      const issue = await backend.show('bw-a');
      assert.ok((issue.labels ?? []).includes('dispatch-running'));
      assert.strictEqual(issue.metadata?.[META_DISPATCH_SESSION], SID);
      assert.strictEqual(issue.metadata?.git_worktree_path, 'C:/repo/.beads/worktrees/bw-a');
    });

    test('a terminal that cannot open rolls the launch back like a process that cannot start', async () => {
      const backend = new FakeBackend([bead('bw-a')]);
      const terminals = new FakeTerminals();
      terminals.failOpen = true;
      const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => SID, flagsOf, () => undefined, async () => undefined, () => 'terminal');
      await assert.rejects(launcher.launch('bw-a'), /no shell/);
      const issue = await backend.show('bw-a');
      assert.ok(!(issue.labels ?? []).includes('dispatch-running'));
      assert.strictEqual(issue.status, 'open');
    });

    test('a custom sessionCommand is opened in the terminal too, with session-less {permissions}', async () => {
      const { terminals, launcher } = make('terminal', flagsOf, () => 'mycl {permissions} {id}');
      await launcher.launch('bw-a');
      assert.deepStrictEqual(terminals.started, []);
      assert.strictEqual(terminals.opened[0].command, 'mycl --PERMS:bw-a:undefined bw-a');
    });

    test('a session-lost relaunch in terminal mode carries the same flags', async () => {
      const lost = bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'], metadata: { git_worktree_path: '/wt' } });
      const terminals = new FakeTerminals();
      const launcher = new Launcher(new FakeBackend([lost]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => SID, flagsOf, () => undefined, async () => undefined, () => 'terminal');
      await launcher.relaunch('bw-a');
      assert.strictEqual(terminals.opened[0].command, `claude --PERMS:bw-a:undefined --session-id ${SID} "/bw-dispatch bw-a"`);
    });
  });

  test('a custom command\'s {permissions} gets the per-session flags too (bw-qjxw.1)', async () => {
    const terminals = new FakeTerminals();
    const flags = (id: string, session?: string) => `--PERMS:${id}:${session}`;
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => 'mycl {permissions} {id}', new FakeWorkspaces(), () => 'sid', flags);
    await launcher.launch('bw-a');
    assert.strictEqual(terminals.started[0].command, 'mycl --PERMS:bw-a:sid bw-a');
  });

  test('a store preflight failure refuses the launch with its message and starts nothing (bw-chny)', async () => {
    const terminals = new FakeTerminals();
    const store = async () => {
      throw new BackendError('store-mismatch', 'declares embedded but bd will use shared Dolt server');
    };
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', () => '--PERMS', () => undefined, store);
    const r = await launcher.launch('bw-a');
    assert.deepStrictEqual(r, { launched: false, reason: 'store-unsafe', message: 'declares embedded but bd will use shared Dolt server' });
    assert.strictEqual(terminals.started.length, 0);
  });

  test('a passing store preflight changes nothing (bw-chny)', async () => {
    const terminals = new FakeTerminals();
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', () => '--PERMS', () => undefined, async () => undefined);
    assert.strictEqual((await launcher.launch('bw-a')).launched, true);
  });

  test('a custom session command places the flags with {permissions}; without the placeholder it gets none (bw-napf)', async () => {
    const withIt = setup([bead('bw-a')], 2, () => [], () => 'mycl {permissions} --sid {session} {id}');
    await withIt.launcher.launch('bw-a');
    assert.strictEqual(withIt.terminals.started[0].command, `mycl ${dispatchPermissionFlags([])} --sid 00000000-0000-4000-8000-000000000001 bw-a`);
    const without = setup([bead('bw-a')], 2, () => [], () => 'mycl {id}');
    await without.launcher.launch('bw-a');
    assert.strictEqual(without.terminals.started[0].command, 'mycl bw-a');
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
    assert.deepStrictEqual(terminals.started, []);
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
    assert.deepStrictEqual(failed.backend.metaWrites.filter((w) => w.endsWith('dispatch_sling')), []);
  });

  test('a record that cannot be written or does not read back does not undo the launch, and is reported', async () => {
    for (const mode of ['failSet', 'dropSet'] as const) {
      const { backend, terminals, launcher } = setup([bead('bw-a')]);
      backend[mode] = true;
      const result = await launcher.launch('bw-a');
      assert.strictEqual(result.launched, true);
      assert.match((result as { recordError?: string }).recordError ?? '', /dispatch_sling/);
      assert.strictEqual(terminals.started.length, 1);
      assert.ok(backend.beads[0].labels?.includes('dispatch-running'));
    }
  });

  test('launches an eligible bead with no metadata.footprint: label written, then session started running /bw-dispatch', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')]);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-running', 'status bw-a in_progress']);
    assert.strictEqual(terminals.started.length, 1);
  });

  test('beadweaver.lite.sessionCommand replaces the claude command, {id} substituted, and skips the /bw-dispatch shadow check', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')], 2, () => ['/bw-dispatch is missing: x'], () => 'node fake.js {id} --again {id}');
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-running', 'status bw-a in_progress']);
    assert.deepStrictEqual(terminals.started.map((o) => o.command), ['node fake.js bw-a --again bw-a']);
  });

  test('refuses when the command would not run as shipped, naming why; no label write, no terminal', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')], 2, () => ['/bw-dispatch is shadowed by ~/.claude/commands/bw-dispatch.md']);
    const result = await launcher.launch('bw-a');
    assert.strictEqual(result.launched, false);
    assert.strictEqual(reason(result), 'command-shadowed');
    assert.match(message(result), /shadowed by ~\/\.claude\/commands\/bw-dispatch\.md/);
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.started, []);
  });

  test('refuses an ineligible bead, naming every reason; no write, no terminal', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a', { acceptanceCriteria: '' })]);
    const result = await launcher.launch('bw-a');
    assert.strictEqual(result.launched, false);
    assert.strictEqual(reason(result), 'ineligible');
    assert.match(message(result), /acceptance/);
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.started, []);
  });

  test('refuses a bead that is not ready (already in progress, or unknown)', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a', { status: 'in_progress' })]);
    assert.strictEqual(reason(await launcher.launch('bw-a')), 'not-ready');
    assert.strictEqual(reason(await launcher.launch('bw-zzz')), 'not-ready');
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.started, []);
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
      assert.deepStrictEqual(terminals.started, []);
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
        assert.deepStrictEqual(terminals.started, []);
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
    assert.deepStrictEqual(terminals.started, []);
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
      assert.deepStrictEqual(terminals.started, []);
    });

    test('a pool with room: launches normally', async () => {
      const holder = bead('bw-g', { status: 'in_progress', labels: ['dispatch-running', 'pool:gpu'] });
      const { terminals, launcher } = setup([holder, bead('bw-a', { labels: ['pool:gpu'] })], 5, undefined, undefined, () => ({ gpu: 2 }));
      assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
      assert.strictEqual(terminals.started.length, 1);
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
      assert.deepStrictEqual(stillFull, { started: false, reason: 'pool', message: 'pool "gpu" has no free unit (1/1 in use)' });
      assert.deepStrictEqual(backend.beads.find((b) => b.id === 'bw-a')!.labels, ['dispatch-queued', 'pool:gpu']);
      size = 2;
      assert.deepStrictEqual(await launcher.startQueued('bw-a'), { started: true });
      assert.deepStrictEqual(backend.beads.find((b) => b.id === 'bw-a')!.labels, ['pool:gpu', 'dispatch-running']);
      assert.strictEqual(terminals.started.length, 1);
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
      assert.strictEqual(terminals.started.length, 0);
      assert.deepStrictEqual(backend.beads.find((b) => b.id === 'bw-y')!.labels, ['pool:plan-jbnb-1', 'dispatch-queued']);
      // Merged: the queue closes it with merged_commit.
      x.status = 'closed';
      x.labels = ['pool:plan-jbnb-1'];
      x.metadata = { merged_commit: 'abc1234' };
      assert.deepStrictEqual(await launcher.startQueued('bw-y'), { started: true });
      assert.strictEqual(terminals.started.length, 1);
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

    test('a plan pool slot is held until merged, and the wait reason names the holder and its state', async () => {
      const first = bead('bw-x', { status: 'in_progress', labels: ['dispatch-running', 'pool:plan-jbnb-1'] });
      const { backend, launcher } = setup([first, bead('bw-y', { labels: ['pool:plan-jbnb-1'] })], 5, undefined, undefined, planPools);
      await launcher.launch('bw-y');
      const y = () => backend.beads.find((b) => b.id === 'bw-y')!;
      assert.strictEqual(y().metadata?.dispatch_wait_reason, 'pool:plan-jbnb-1 held by bw-x (running)');
      backend.beads.find((b) => b.id === 'bw-x')!.labels = ['pool:plan-jbnb-1', 'dispatch-failed'];
      const r = await launcher.startQueued('bw-y');
      assert.deepStrictEqual(r, { started: false, reason: 'pool', message: 'pool "plan-jbnb-1" has no free unit (1/1 in use; held by bw-x (failed))' });
      assert.strictEqual(y().metadata?.dispatch_wait_reason, 'pool:plan-jbnb-1 held by bw-x (failed)');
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
    assert.strictEqual(terminals.started.length, 1);
    assert.deepStrictEqual(backend.beads.filter((b) => (b.labels ?? []).includes('dispatch-queued')).map((b) => b.id).length, 1);
  });

  test('two concurrent launches of the same bead: exactly one wins', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')], 5);
    const results = await Promise.all([launcher.launch('bw-a'), launcher.launch('bw-a')]);
    assert.strictEqual(results.filter((r) => r.launched).length, 1);
    assert.strictEqual(backend.writes.length, 2);
    assert.strictEqual(terminals.started.length, 1);
  });

  test('a failed label write opens no terminal and rejects; the next launch is not blocked by it', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')]);
    backend.failAdd = true;
    await assert.rejects(launcher.launch('bw-a'), /bd down/);
    assert.deepStrictEqual(terminals.started, []);
    backend.failAdd = false;
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
  });

  // bw-vzhd.14: each bd write is ~0.5-1 s; the claim was seven of them, now one.
  test('a launch claims the bead (running label, in_progress, its workspace metadata) in ONE batched write', async () => {
    const { backend, launcher } = setup([bead('bw-a')]);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.deepStrictEqual(backend.updates.filter((u) => u.includes('addLabels')), [
      `bw-a addLabels,metadata,status ${[META_DISPATCH_SESSION, META_DISPATCH_STARTED_AT, META_RETRY_COUNT, 'git_branch', 'git_worktree_path'].sort().join(',')}`,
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

suite('bw-jhhv.1: --plugin-dir flows through launch and resume', () => {
  const PLUGIN_FLAGS = () => '--PERMS --plugin-dir "/ext/plugin"';

  test('a launch command carries --plugin-dir, named by the extension\'s own permission flags', async () => {
    const terminals = new FakeTerminals();
    const launcher = new Launcher(new FakeBackend([bead('bw-a')]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', PLUGIN_FLAGS);
    await launcher.launch('bw-a');
    assert.ok(terminals.started[0].command.includes('--plugin-dir "/ext/plugin"'), terminals.started[0].command);
  });

  test('a resume command carries --plugin-dir, the same flags a launch gets', async () => {
    const resumeSid = '22222222-3333-4444-8555-666666666666';
    const held = bead('bw-a', { status: 'in_progress', labels: ['dispatch-needs-input'], metadata: { [META_DISPATCH_SESSION]: resumeSid, git_worktree_path: '/wt/bw-a' } });
    const terminals = new FakeTerminals();
    const launcher = new Launcher(new FakeBackend([held]), terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', PLUGIN_FLAGS);
    assert.deepStrictEqual(await launcher.resume('bw-a', 'answer', 'go'), { resumed: true });
    assert.ok(terminals.started[0].command.includes('--plugin-dir "/ext/plugin"'), terminals.started[0].command);
  });
});

suite('Launcher.takeover', () => {
  const running = () => bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'] });

  test('focuses the terminal and swaps dispatch-running for dispatch-human', async () => {
    const { backend, terminals, launcher } = setup([running()]);
    terminals.live.add('bw-a');
    assert.deepStrictEqual(await launcher.takeover('bw-a'), { tookOver: true });
    assert.deepStrictEqual(terminals.focused, ['bw-a']);
    assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-human', 'remove bw-a dispatch-running', 'status bw-a open']);
    assert.deepStrictEqual(backend.beads[0].labels, ['dispatch-human']);
  });

  test('refuses when there is no session terminal for the bead; writes nothing', async () => {
    const { backend, launcher } = setup([running()]);
    const result = await launcher.takeover('bw-a');
    assert.strictEqual(result.tookOver, false);
    assert.strictEqual(reason(result), 'no-terminal');
    assert.deepStrictEqual(backend.writes, []);
  });

  test('refuses a bead that is not under a dispatch label', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')]);
    terminals.live.add('bw-a');
    assert.strictEqual(reason(await launcher.takeover('bw-a')), 'not-dispatched');
    assert.deepStrictEqual(backend.writes, []);
  });

  test('a bead waiting on the human (question, stuck, ready to merge) is taken over and its label swap does not depend on a terminal (bw-rdcs.9)', async () => {
    for (const label of ['dispatch-needs-input', 'dispatch-failed', 'dispatch-needs-merge']) {
      // No session metadata at all: Connect finds nothing resumable, but the takeover (label swap) still succeeds (bw-usvg AC3).
      const { backend, launcher } = setup([bead('bw-a', { status: 'in_progress', labels: [label] })]);
      assert.deepStrictEqual(await launcher.takeover('bw-a'), { tookOver: true }, label);
      assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-human', `remove bw-a ${label}`, 'status bw-a open'], label);
      assert.deepStrictEqual(backend.beads[0].labels, ['dispatch-human'], label);
    }
  });

  test('bw-usvg AC1: taking over a waiting bead also connects (opens a Connect terminal in its worktree), reusing Launcher.connect()', async () => {
    const meta = { [META_DISPATCH_SESSION]: SID, git_worktree_path: '/wt/bw-a' };
    for (const label of ['dispatch-needs-input', 'dispatch-failed', 'dispatch-needs-merge']) {
      const { backend, terminals, launcher } = setup([bead('bw-a', { status: 'in_progress', labels: [label], metadata: { ...meta } })]);
      assert.deepStrictEqual(await launcher.takeover('bw-a'), { tookOver: true }, label);
      assert.deepStrictEqual(backend.beads[0].labels, ['dispatch-human'], label);
      assert.deepStrictEqual(terminals.connected, [{ id: 'bw-a', command: connectCommand('bw-a'), cwd: '/wt/bw-a' }], label);
    }
  });

  test('bw-usvg AC1 / bw-mzcx: takeover told the session is already shown (connect: false) opens no second Connect terminal but still takes over', async () => {
    const meta = { [META_DISPATCH_SESSION]: SID, git_worktree_path: '/wt/bw-a' };
    const { backend, terminals, launcher } = setup([bead('bw-a', { status: 'in_progress', labels: ['dispatch-needs-input'], metadata: { ...meta } })]);
    assert.deepStrictEqual(await launcher.takeover('bw-a', { connect: false }), { tookOver: true });
    assert.strictEqual(terminals.connected.length, 0, 'the session is already shown elsewhere: no Connect terminal opened');
    assert.deepStrictEqual(backend.beads[0].labels, ['dispatch-human']);
  });

  test('bw-usvg AC3: a Connect failure (no resumable session, or the terminal throws) does not block or roll back the takeover', async () => {
    // No session/worktree metadata: Connect refuses with no-session, but the label swap already happened.
    {
      const { backend, launcher } = setup([bead('bw-a', { status: 'in_progress', labels: ['dispatch-failed'] })]);
      assert.deepStrictEqual(await launcher.takeover('bw-a'), { tookOver: true });
      assert.deepStrictEqual(backend.beads[0].labels, ['dispatch-human']);
    }
    // Connect's terminal call throws: the takeover still reports success and the label swap stands.
    {
      const meta = { [META_DISPATCH_SESSION]: SID, git_worktree_path: '/wt/bw-a' };
      const { backend, terminals, launcher } = setup([bead('bw-a', { status: 'in_progress', labels: ['dispatch-needs-merge'], metadata: { ...meta } })]);
      terminals.failOpen = true;
      assert.deepStrictEqual(await launcher.takeover('bw-a'), { tookOver: true });
      assert.deepStrictEqual(backend.beads[0].labels, ['dispatch-human']);
    }
  });

  test('bw-seub AC1: taking over a dispatch-failed bead with no dispatch_session never attempts connect (a manual-submit bead has none to resume)', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a', { status: 'in_progress', labels: ['dispatch-failed'] })]);
    assert.deepStrictEqual(await launcher.takeover('bw-a'), { tookOver: true });
    assert.deepStrictEqual(backend.beads[0].labels, ['dispatch-human']);
    assert.deepStrictEqual(terminals.connected, [], 'no Connect terminal opened');
  });

  test('a bead the system still has (queued, retrying, merging, cleanup pending, submitted) cannot be taken over (bw-rdcs.9, bw-rdcs.19 AC4)', async () => {
    for (const label of ['dispatch-queued', 'dispatch-retrying', 'dispatch-merging', 'dispatch-cleanup-pending', 'dispatch-submitted']) {
      const { backend, terminals, launcher } = setup([bead('bw-a', { status: 'in_progress', labels: [label] })]);
      terminals.live.add('bw-a');
      const result = await launcher.takeover('bw-a');
      assert.strictEqual(reason(result), 'not-takeable', label);
      assert.deepStrictEqual(backend.writes, [], label);
    }
  });

  test('bw-fgba AC1: taking over a running or needs-input bead releases the old claim (status open, claude_session_id cleared) so a fresh session can claim it', async () => {
    for (const label of ['dispatch-running', 'dispatch-needs-input']) {
      const metadata = { [META_SESSION_ID]: SID, [META_DISPATCH_SESSION]: SID, git_worktree_path: '/wt/bw-a' };
      const { backend, terminals, launcher } = setup([bead('bw-a', { status: 'in_progress', labels: [label], metadata })]);
      terminals.live.add('bw-a');
      assert.deepStrictEqual(await launcher.takeover('bw-a', { connect: false }), { tookOver: true }, label);
      const after = backend.beads[0];
      assert.strictEqual(after.status, 'open', `${label}: no longer held in_progress`);
      assert.strictEqual(after.metadata?.[META_SESSION_ID], undefined, `${label}: the old session's claim tag is gone`);
      assert.strictEqual(after.metadata?.[META_DISPATCH_SESSION], SID, `${label}: the dispatch session is kept, so Connect can still resume it`);
      assert.deepStrictEqual(after.labels, ['dispatch-human'], label);
    }
  });

  test('a bead already dispatch-human just refocuses, no label write', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a', { status: 'in_progress', labels: ['dispatch-human'] })]);
    terminals.live.add('bw-a');
    assert.deepStrictEqual(await launcher.takeover('bw-a'), { tookOver: true });
    assert.deepStrictEqual(backend.writes, []);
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
    assert.deepStrictEqual(terminals.opened, [{ id: 'bw-a', command: `claude ${dispatchPermissionFlags([])} --session-id ${sid} "/bw-dispatch bw-a"`, cwd: '/wt/bw-a' }]);
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(backend.metaWrites.sort(), ['bw-a dispatch_session', 'bw-a dispatch_started_at'], 'a relaunch is not a sling: the session id and start stamp are written, the original record stays');
  });

  test('bw-efpv: a background-mode relaunch carries the same deny list and --setting-sources isolation as a terminal relaunch', async () => {
    const seen: Array<string | undefined> = [];
    const flags = (id: string, session?: string) => (seen.push(session), `--PERMS:${id}:${session}`);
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
      () => undefined,
      async () => undefined,
      () => 'background',
    );
    await launcher.relaunch('bw-a');
    assert.strictEqual(terminals.opened[0].command, 'claude --PERMS:bw-a:undefined --session-id 00000000-0000-4000-8000-000000000009 "/bw-dispatch bw-a"');
    assert.deepStrictEqual(seen, [undefined], 'asked for without a session id, same as a terminal relaunch: no ask config or prompt tool');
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

  test('an answered (needs-input) bead is no longer relaunched: Input needed… resumes its own session (bw-rdcs.8)', async () => {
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
});

const SID = '11111111-2222-4333-8444-555555555555';

/** What Connect (and so Take over) opens for `id`'s recorded session SID, with no handoff script known (bw-jwpk). */
function connectCommand(id: string): string {
  return `claude --resume ${SID} --append-system-prompt "${resumeReminder(id)}"`;
}

suite('Launcher.resume in terminal mode (bw-zfkb.4)', () => {
  const held = (labels: string[]) =>
    bead('bw-a', { status: 'in_progress', labels, metadata: { [META_DISPATCH_SESSION]: SID, git_worktree_path: '/wt/bw-a', [META_VERIFY]: JSON.stringify({ reason: 'rerun failed' }) } });
  const setupTerminal = (beads: Issue[]) => {
    const backend = new FakeBackend(beads);
    const terminals = new FakeTerminals();
    const flags = (id: string, session?: string) => `--PERMS:${id}:${session}`;
    const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', flags, () => undefined, async () => undefined, () => 'terminal');
    return { backend, terminals, launcher };
  };

  test('an answer opens the bead\'s terminal with an interactive --resume command, not a background process', async () => {
    const { backend, terminals, launcher } = setupTerminal([held(['dispatch-needs-input'])]);
    assert.deepStrictEqual(await launcher.resume('bw-a', 'answer', 'Use port 8080'), { resumed: true });
    assert.deepStrictEqual(terminals.started, []);
    assert.strictEqual(terminals.opened.length, 1);
    assert.strictEqual(terminals.opened[0].cwd, '/wt/bw-a');
    assert.ok(terminals.opened[0].command.startsWith(`claude --PERMS:bw-a:undefined --resume ${SID} "`), terminals.opened[0].command);
    assert.ok(terminals.opened[0].command.includes('Use port 8080'));
    assert.doesNotMatch(terminals.opened[0].command, /\bclaude -p\b/);
    assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-running', 'remove bw-a dispatch-needs-input']);
  });

  test('send back opens the terminal the same way', async () => {
    const { terminals, launcher } = setupTerminal([held(['dispatch-needs-merge'])]);
    assert.deepStrictEqual(await launcher.resume('bw-a', 'sendBack', 'Also handle the empty list'), { resumed: true });
    assert.deepStrictEqual(terminals.started, []);
    assert.ok(terminals.opened[0].command.startsWith(`claude --PERMS:bw-a:undefined --resume ${SID} "`), terminals.opened[0].command);
    assert.ok(terminals.opened[0].command.includes('Also handle the empty list'));
    assert.doesNotMatch(terminals.opened[0].command, /\bclaude -p\b/);
  });

  test('a session still alive after its handoff is closed first, then resumed in a new terminal (bw-eptd.2; was refused as session-live)', async () => {
    const { terminals, launcher } = setupTerminal([held(['dispatch-needs-input'])]);
    terminals.live.add('bw-a');
    assert.deepStrictEqual(await launcher.resume('bw-a', 'answer', 'x'), { resumed: true });
    assert.deepStrictEqual(terminals.stopped, ['bw-a'], 'the idle session is closed: one process per transcript (bw-eekp)');
    assert.strictEqual(terminals.opened.length, 1);
    assert.deepStrictEqual(terminals.started, []);
  });

  test('a terminal that cannot open restores the labels like a process that cannot start', async () => {
    const { backend, terminals, launcher } = setupTerminal([held(['dispatch-needs-input'])]);
    terminals.failOpen = true;
    await assert.rejects(launcher.resume('bw-a', 'answer', 'x'), /no shell/);
    assert.deepStrictEqual(backend.beads[0].labels, ['dispatch-needs-input']);
  });
});

suite('Launcher.resume (bw-rdcs.8)', () => {
  const held = (labels: string[], over: Partial<Issue> = {}) =>
    bead('bw-a', { status: 'in_progress', labels, metadata: { [META_DISPATCH_SESSION]: SID, git_worktree_path: '/wt/bw-a', [META_VERIFY]: JSON.stringify({ reason: 'rerun failed' }) }, ...over });
  const setupWith = (beads: Issue[], max = 2) => {
    const backend = new FakeBackend(beads);
    const terminals = new FakeTerminals();
    const launcher = new Launcher(backend, terminals, () => max, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', () => '--PERMS');
    return { backend, terminals, launcher };
  };

  test('AC1: an answer resumes the recorded session in its worktree, in the background with the launch permission flags; the bead returns to running (running added before needs-input removed)', async () => {
    const { backend, terminals, launcher } = setupWith([held(['dispatch-needs-input'])]);
    assert.deepStrictEqual(await launcher.resume('bw-a', 'answer', 'Use port 8080'), { resumed: true });
    assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-running', 'remove bw-a dispatch-needs-input']);
    assert.strictEqual(terminals.started.length, 1);
    assert.strictEqual(terminals.started[0].cwd, '/wt/bw-a');
    assert.ok(terminals.started[0].command.startsWith(`claude -p --PERMS --resume ${SID} "`), terminals.started[0].command);
    assert.ok(terminals.started[0].command.includes('Use port 8080'));
    assert.deepStrictEqual(terminals.opened, [], 'no terminal');
  });

  test('bw-ayun: an answer repairs dependencies in the resumed worktree before the session starts, and records the repair', async () => {
    class OrderTerminals extends FakeTerminals {
      readonly order: string[] = [];
      startProcess(id: string, command: string, cwd: string) {
        this.order.push(`start:${cwd}`);
        super.startProcess(id, command, cwd);
      }
    }
    const backend = new FakeBackend([held(['dispatch-needs-input'])]);
    const terminals = new OrderTerminals();
    const recorded: Array<[string, BeadEvent]> = [];
    const events = { record: async (id: string, e: BeadEvent) => void recorded.push([id, e]) };
    const dependencyRepair = async (worktree: string) => {
      terminals.order.push(`repair:${worktree}`);
      return { repaired: true, ok: true, detail: 'node_modules did not match package-lock.json; ran npm ci' };
    };
    const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', () => '--PERMS', undefined, undefined, undefined, events, dependencyRepair);
    assert.deepStrictEqual(await launcher.resume('bw-a', 'answer', 'Use port 8080'), { resumed: true });
    assert.deepStrictEqual(terminals.order, ['repair:/wt/bw-a', 'start:/wt/bw-a']);
    assert.deepStrictEqual(recorded, [['bw-a', { kind: 'dependency-repair', context: 'session', ok: true, detail: 'node_modules did not match package-lock.json; ran npm ci' }]]);
  });

  test('a resume asks for the flags of the bead\'s recorded session (bw-qjxw.1)', async () => {
    const backend = new FakeBackend([held(['dispatch-needs-input'])]);
    const terminals = new FakeTerminals();
    const flags = (id: string, session?: string) => `--PERMS:${id}:${session}`;
    const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), () => 'sid', flags);
    await launcher.resume('bw-a', 'answer', 'yes');
    assert.ok(terminals.started[0].command.startsWith(`claude -p --PERMS:bw-a:${SID} --resume ${SID} "`), terminals.started[0].command);
  });

  test('AC1: a failed-verify bead is answered the same way (dispatch-failed -> dispatch-running)', async () => {
    const { backend, terminals, launcher } = setupWith([held(['dispatch-failed'])]);
    assert.deepStrictEqual(await launcher.resume('bw-a', 'answer', 'ignore the flaky test'), { resumed: true });
    assert.deepStrictEqual(backend.beads[0].labels, ['dispatch-running']);
    assert.ok(terminals.started[0].command.includes('ignore the flaky test'));
  });

  test('bw-fgum: answering a failed-verify bead names the verify run\'s log path; a needs-input bead (no verify failure) names none', async () => {
    const withLog = held(['dispatch-failed'], {
      metadata: { [META_DISPATCH_SESSION]: SID, git_worktree_path: '/wt/bw-a', [META_VERIFY]: JSON.stringify({ reason: 'rerun failed', logPath: '/repo/.git/beadweaver/verify-logs/bw-a/run.log' }) },
    });
    const { terminals, launcher } = setupWith([withLog]);
    await launcher.resume('bw-a', 'answer', 'ignore the flaky test');
    assert.match(terminals.started[0].command, /Full output: \/repo\/\.git\/beadweaver\/verify-logs\/bw-a\/run\.log\./);

    const { terminals: terminals2, launcher: launcher2 } = setupWith([held(['dispatch-needs-input'])]);
    await launcher2.resume('bw-a', 'answer', 'x');
    assert.doesNotMatch(terminals2.started[0].command, /Full output/);
  });

  test("bw-vwgq.2: answering a bead the merge queue's land failed (verify still the earlier passing one) names failure_reason, not a stale or empty failure", async () => {
    const landFailure = held(['dispatch-failed'], {
      metadata: {
        [META_DISPATCH_SESSION]: SID,
        git_worktree_path: '/wt/bw-a',
        // The land failure happened after verify had already passed; MergeQueue.stuck() never rewrote it (bw-vwgq.2).
        [META_VERIFY]: JSON.stringify({ passed: true, label: 'dispatch-needs-merge', checks: [] }),
        failure_reason: 'merge queue could not land bw-a: push of refs/heads/main failed: stale info (after 3 attempts)',
      },
    });
    const { terminals, launcher } = setupWith([landFailure]);
    await launcher.resume('bw-a', 'answer', 'retry it');
    assert.match(terminals.started[0].command, /Failure: merge queue could not land bw-a: push of refs\/heads\/main failed: stale info \(after 3 attempts\)\./);
    assert.doesNotMatch(terminals.started[0].command, /Full output/);
  });

  test('AC2: send back resumes a Ready-to-merge bead with the instructions (dispatch-needs-merge -> dispatch-running, so verify runs when the session exits)', async () => {
    const { backend, terminals, launcher } = setupWith([held(['dispatch-needs-merge'])]);
    assert.deepStrictEqual(await launcher.resume('bw-a', 'sendBack', 'Also handle the empty list'), { resumed: true });
    assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-running', 'remove bw-a dispatch-needs-merge']);
    assert.ok(terminals.started[0].command.includes('Also handle the empty list'));
    assert.ok(terminals.started[0].command.includes(`--resume ${SID}`));
  });

  test('the user text never reaches the shell raw: quotes, $(), backticks, | & and newlines are all removed', async () => {
    const { terminals, launcher } = setupWith([held(['dispatch-needs-input'])]);
    await launcher.resume('bw-a', 'answer', 'x" ; rm -rf / `whoami` $(id) | & > f\nnext\r\nline \\ end');
    const cmd = terminals.started[0].command;
    const body = cmd.slice(cmd.indexOf(' "') + 2, -1);
    assert.ok(!/["`$|&<>\r\n\\]/.test(body), body);
    assert.ok(cmd.endsWith('"'));
  });

  test('refuses blank text, writing nothing', async () => {
    const { backend, terminals, launcher } = setupWith([held(['dispatch-needs-input'])]);
    assert.strictEqual(reason(await launcher.resume('bw-a', 'answer', '  \n ')), 'empty-text');
    assert.deepStrictEqual([backend.writes, terminals.started], [[], []]);
  });

  test('an answer only for needs-input or failed; send back only for needs-merge; nothing for running, human, unlabelled or closed', async () => {
    const cases: [string[], ResumeKind, Partial<Issue>][] = [
      [['dispatch-needs-merge'], 'answer', {}],
      [['dispatch-needs-input'], 'sendBack', {}],
      [['dispatch-failed'], 'sendBack', {}],
      [['dispatch-running'], 'answer', {}],
      [['dispatch-human'], 'answer', {}],
      [[], 'answer', {}],
      [['dispatch-needs-input'], 'answer', { status: 'closed' }],
    ];
    for (const [labels, kind, over] of cases) {
      const { backend, terminals, launcher } = setupWith([held(labels, over)]);
      assert.strictEqual(reason(await launcher.resume('bw-a', kind, 'text')), 'not-resumable', `${labels} ${kind}`);
      assert.deepStrictEqual([backend.writes, terminals.started], [[], []]);
    }
  });

  test('refuses when the bead records no session id (or a malformed one) or no worktree', async () => {
    for (const [meta, why] of [
      [{ git_worktree_path: '/wt' }, 'no-session'],
      [{ [META_DISPATCH_SESSION]: 'x; rm -rf /', git_worktree_path: '/wt' }, 'no-session'],
      [{ [META_DISPATCH_SESSION]: SID }, 'no-worktree'],
    ] as const) {
      const { backend, launcher } = setupWith([held(['dispatch-needs-input'], { metadata: { ...meta } })]);
      assert.strictEqual(reason(await launcher.resume('bw-a', 'answer', 'x')), why);
      assert.deepStrictEqual(backend.writes, []);
    }
  });

  test('refuses over the session cap; its own live session is not counted against it, another bead\'s is (bw-eptd.2)', async () => {
    const live = setupWith([held(['dispatch-needs-input'])], 1);
    live.terminals.live.add('bw-a');
    assert.deepStrictEqual(await live.launcher.resume('bw-a', 'answer', 'x'), { resumed: true }, 'its own kept-alive session holds the one slot');
    const otherLive = setupWith([bead('bw-w', { status: 'in_progress', labels: ['dispatch-needs-merge'] }), held(['dispatch-needs-input'])], 1);
    otherLive.terminals.live.add('bw-w');
    assert.strictEqual(reason(await otherLive.launcher.resume('bw-a', 'answer', 'x')), 'cap', 'a waiting bead with a live session holds a slot');
    const running = (id: string) => bead(id, { status: 'in_progress', labels: ['dispatch-running'] });
    const over = setupWith([running('bw-r1'), running('bw-r2'), held(['dispatch-needs-input'])], 2);
    assert.strictEqual(reason(await over.launcher.resume('bw-a', 'answer', 'x')), 'cap');
    // bw-vczt.2: dispatch-retrying counts against the cap too, matching the model's usesSlot.
    const retrying = (id: string) => bead(id, { status: 'in_progress', labels: ['dispatch-retrying'] });
    const overRetrying = setupWith([retrying('bw-r1'), retrying('bw-r2'), held(['dispatch-needs-input'])], 2);
    assert.strictEqual(reason(await overRetrying.launcher.resume('bw-a', 'answer', 'x')), 'cap');
    assert.deepStrictEqual(over.backend.writes, []);
  });

  test('a custom session command cannot be resumed: refused, nothing written', async () => {
    const backend = new FakeBackend([held(['dispatch-needs-input'])]);
    const launcher = new Launcher(backend, new FakeTerminals(), () => 2, () => [], () => 'mycl {id}', new FakeWorkspaces());
    assert.strictEqual(reason(await launcher.resume('bw-a', 'answer', 'x')), 'custom-command');
    assert.deepStrictEqual(backend.writes, []);
  });

  test('a process that fails to start restores the labels and rejects', async () => {
    const { backend, terminals, launcher } = setupWith([held(['dispatch-needs-merge'])]);
    terminals.failOpen = true;
    await assert.rejects(launcher.resume('bw-a', 'sendBack', 'x'), /no shell/);
    assert.deepStrictEqual(backend.beads[0].labels, ['dispatch-needs-merge']);
  });
});

suite('legacy-slung beads (bw-buck)', () => {
  const legacy = { dispatch_sling: '2026-10-06T05:44:00.000Z/r1', git_worktree_path: '/wt/bw-a' };
  const expected = /slung before session tracking.*Relaunch.*fresh session/;
  test('connect and resume name the cause and the next step for a bead with a sling record but no session', async () => {
    const mk = () => {
      const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels: ['dispatch-needs-input'], metadata: { ...legacy } })]);
      return new Launcher(backend, new FakeTerminals(), () => 2, () => [], () => undefined, new FakeWorkspaces());
    };
    const c = await mk().connect('bw-a');
    assert.ok(!c.connected && c.reason === 'no-session' && expected.test(c.message), JSON.stringify(c));
    const r = await mk().resume('bw-a', 'answer', 'x');
    assert.ok(!r.resumed && r.reason === 'no-session' && expected.test(r.message), JSON.stringify(r));
  });

  test('a bead never slung (a manual bead with no dispatch_session) is told to take over and run /bead again (bw-rdcs.19 AC3)', async () => {
    const expectedManual = /take it over.*run \/bead bw-a again/;
    const mk = (labels: string[]) => {
      const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels, metadata: { git_worktree_path: '/wt' } })]);
      return new Launcher(backend, new FakeTerminals(), () => 2, () => [], () => undefined, new FakeWorkspaces());
    };
    const c = await mk(['dispatch-needs-input']).connect('bw-a');
    assert.ok(!c.connected && expectedManual.test(c.message) && !/before session tracking/.test(c.message), JSON.stringify(c));
    // Input needed… (answer) on a failed manual bead
    const a = await mk(['dispatch-failed']).resume('bw-a', 'answer', 'x');
    assert.ok(!a.resumed && a.reason === 'no-session' && expectedManual.test(a.message), JSON.stringify(a));
    // Send back… on a ready-to-merge manual bead
    const s = await mk(['dispatch-needs-merge']).resume('bw-a', 'sendBack', 'x');
    assert.ok(!s.resumed && s.reason === 'no-session' && expectedManual.test(s.message), JSON.stringify(s));
  });
});

suite('Launcher.connect (bw-rdcs.8)', () => {
  const meta = { [META_DISPATCH_SESSION]: SID, git_worktree_path: '/wt/bw-a' };
  test('AC3: opens claude --resume <session> in a visible terminal in the worktree and writes nothing at all', async () => {
    for (const labels of [['dispatch-needs-input'], ['dispatch-needs-merge'], ['dispatch-failed'], ['dispatch-running']]) {
      const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels, metadata: { ...meta } })]);
      const terminals = new FakeTerminals();
      const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces());
      assert.deepStrictEqual(await launcher.connect('bw-a'), { connected: true }, String(labels));
      assert.deepStrictEqual(terminals.connected, [{ id: 'bw-a', command: connectCommand('bw-a'), cwd: '/wt/bw-a' }]);
      assert.deepStrictEqual([backend.writes, backend.metaWrites, terminals.started, terminals.opened], [[], [], [], []]);
      assert.deepStrictEqual(backend.beads[0].labels, labels);
      assert.strictEqual(backend.beads[0].status, 'in_progress');
    }
  });

  test('bw-eekp AC3: refuses while a live session is attributed to the bead, names View output, and opens nothing; connects once the session has ended', async () => {
    const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'], metadata: { ...meta } })]);
    const terminals = new FakeTerminals();
    terminals.live.add('bw-a');
    const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces());
    const refused = await launcher.connect('bw-a');
    assert.ok(!refused.connected && refused.reason === 'session-live' && /View output/.test(refused.message), JSON.stringify(refused));
    assert.deepStrictEqual(terminals.connected, []);
    terminals.live.delete('bw-a');
    assert.deepStrictEqual(await launcher.connect('bw-a'), { connected: true });
    assert.strictEqual(terminals.connected.length, 1);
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
      assert.deepStrictEqual([backend.writes, backend.metaWrites, terminals.started, terminals.opened, terminals.connected], [[], [], [], [], []]);
    }
    const none = new Launcher(new FakeBackend([bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'], metadata: { git_worktree_path: '/wt' } })]), new FakeTerminals(), () => 2, () => [], () => undefined, new FakeWorkspaces());
    const r = await none.outputTarget('bw-a');
    assert.ok(!r.ok && r.reason === 'no-session', JSON.stringify(r));
  });

  test('bw-mzcx: connect always opens a fresh terminal (the shown-session refusal is Actions.connect’s job, before the launcher is called)', async () => {
    const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels: ['dispatch-needs-input'], metadata: { ...meta } })]);
    const terminals = new FakeTerminals();
    const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces());
    assert.deepStrictEqual(await launcher.connect('bw-a'), { connected: true });
    assert.deepStrictEqual(terminals.connected, [{ id: 'bw-a', command: connectCommand('bw-a'), cwd: '/wt/bw-a' }]);
  });

  test('bw-jwpk AC1: the Connect terminal tells the resumed session to commit and run the handoff script again before it ends', async () => {
    const handoff = 'c:/ext/scripts/dispatch/handoff.js';
    const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels: ['dispatch-needs-input'], metadata: { ...meta } })]);
    const terminals = new FakeTerminals();
    const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces(), undefined, undefined, () => handoff);
    assert.deepStrictEqual(await launcher.connect('bw-a'), { connected: true });
    const command = terminals.connected[0].command;
    assert.strictEqual(command, `claude --resume ${SID} --append-system-prompt "${resumeReminder('bw-a', handoff)}"`);
    assert.match(command, /run the handoff script again/);
    assert.ok(command.includes(`node ${handoff} bw-a handoff.json`), command);
    // Shell-inert, like every other prompt the launcher puts on a command line.
    assert.strictEqual(inert(resumeReminder('bw-a')), resumeReminder('bw-a'));
    assert.match(resumeReminder('bw-a'), /node scripts\/dispatch\/handoff\.js bw-a handoff\.json/);
  });

  test('refuses a closed bead, a missing or malformed session id, and a missing worktree, opening nothing', async () => {
    const cases: [Partial<Issue>, string][] = [
      [{ status: 'closed', metadata: { ...meta } }, 'not-connectable'],
      [{ metadata: { git_worktree_path: '/wt' } }, 'no-session'],
      [{ metadata: { [META_DISPATCH_SESSION]: 'a b', git_worktree_path: '/wt' } }, 'no-session'],
      [{ metadata: { [META_DISPATCH_SESSION]: SID } }, 'no-worktree'],
    ];
    for (const [over, why] of cases) {
      const terminals = new FakeTerminals();
      const backend = new FakeBackend([bead('bw-a', { status: 'in_progress', labels: ['dispatch-needs-input'], ...over })]);
      const launcher = new Launcher(backend, terminals, () => 2, () => [], () => undefined, new FakeWorkspaces());
      assert.strictEqual(reason(await launcher.connect('bw-a')), why);
      assert.deepStrictEqual(terminals.connected, []);
    }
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
    assert.strictEqual(terminals.started.length, 1);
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
    assert.deepStrictEqual(terminals.started, []);
  });

  test('re-checks the cap: leaves a bead queued, starting nothing, if the cap is full again', async () => {
    const running = bead('bw-r', { status: 'in_progress', labels: ['dispatch-running'] });
    const { backend, terminals, launcher } = setup([running, queued('bw-a')], 1);
    assert.deepStrictEqual(await launcher.startQueued('bw-a'), { started: false, reason: 'cap', message: '1 of 1 sessions already running (beadweaver.lite.maxSessions)' });
    assert.deepStrictEqual(backend.beads.find((b) => b.id === 'bw-a')!.labels, ['dispatch-queued']);
    assert.deepStrictEqual(terminals.started, []);
  });

  test('refuses while a blocking dep is still open, writing nothing (bw-fuzw)', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-x'), queued('bw-a', { dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }] })]);
    const r = await launcher.startQueued('bw-a');
    assert.deepStrictEqual(r, { started: false, reason: 'blocked', message: 'bw-a is still blocked by bw-x' });
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.started, []);
  });

  test('refuses while a blocker inherited from its parent or grandparent is still open, then starts once it closes (bw-ukrn)', async () => {
    const top = bead('bw-top', { issueType: 'epic', dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }] });
    const parentBlocked = setup([bead('bw-x'), top, queued('bw-a', { parent: 'bw-top' })]);
    assert.deepStrictEqual(await parentBlocked.launcher.startQueued('bw-a'), { started: false, reason: 'blocked', message: 'bw-a is still blocked by bw-x' });
    assert.deepStrictEqual(parentBlocked.backend.writes, []);
    const mid = bead('bw-mid', { issueType: 'epic', parent: 'bw-top' });
    const grand = setup([bead('bw-x'), top, mid, queued('bw-a', { parent: 'bw-mid' })]);
    assert.deepStrictEqual(await grand.launcher.startQueued('bw-a'), { started: false, reason: 'blocked', message: 'bw-a is still blocked by bw-x' });
    assert.deepStrictEqual(grand.terminals.started, []);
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

  test('sling and resume stamp before the dispatch-running label, so the start grace is never keyless (bw-aakp)', async () => {
    const seen: string[] = [];
    const probe = (backend: FakeBackend) => {
      const add = backend.addLabel.bind(backend);
      backend.addLabel = async (id, label) => {
        if (label === 'dispatch-running') {
          seen.push(String(stamp(backend.beads[0])));
        }
        return add(id, label);
      };
    };
    const a = mk([bead('bw-a')]);
    probe(a.backend);
    await a.launcher.launch('bw-a');
    const b = mk([held(['dispatch-needs-input'])]);
    probe(b.backend);
    const old = String(stamp(b.backend.beads[0]));
    await b.launcher.resume('bw-a', 'answer', 'yes');
    assert.strictEqual(seen.length, 2);
    assert.match(seen[0], ISO, 'sling');
    assert.notStrictEqual(seen[1], old, 'resume: the new stamp was already written');
    assert.match(seen[1], ISO, 'resume');
  });

  test('launch writes an ISO UTC stamp before the session starts', async () => {
    const { backend, terminals, launcher } = mk([bead('bw-a')]);
    const order: string[] = [];
    const start = terminals.startProcess.bind(terminals);
    terminals.startProcess = (id, c, cwd) => {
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

  test('resume writes the stamp before starting; a failed start restores the old value', async () => {
    const ok = mk([held(['dispatch-needs-input'])]);
    await ok.launcher.resume('bw-a', 'answer', 'yes');
    assert.match(String(stamp(ok.backend.beads[0])), ISO);
    const bad = mk([{ ...held(['dispatch-needs-input']), metadata: { ...held([]).metadata, [META_DISPATCH_STARTED_AT]: '2020-01-01T00:00:00.000Z' } }]);
    bad.terminals.failOpen = true;
    await assert.rejects(bad.launcher.resume('bw-a', 'answer', 'yes'), /no shell/);
    assert.strictEqual(stamp(bad.backend.beads[0]), '2020-01-01T00:00:00.000Z');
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
  /** The launcher in terminal mode over the real SessionRegistry, the way extension.ts wires them. */
  const real = (beads: Issue[], max = 2) => {
    const backend = new FakeBackend(beads);
    const window = new HiddenAwareWindow();
    const registry = new SessionRegistry(window, () => '/repo');
    const launcher = new Launcher(backend, registry, () => max, () => [], () => undefined, new FakeWorkspaces(), () => SESSION, () => '--PERMS', () => undefined, async () => undefined, () => 'terminal');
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

  test('AC1: resume creates the bead terminal with hideFromUser and never calls show()', async () => {
    const { window, launcher } = real([held(['dispatch-needs-input'])]);
    assert.deepStrictEqual(await launcher.resume('bw-a', 'answer', 'yes'), { resumed: true });
    assert.deepStrictEqual(window.terminals.map((t) => [t.name, t.hideFromUser, t.shown]), [['bead bw-a', true, 0]]);
  });

  test('resume replaces the session kept alive after its handoff instead of refusing it as live', async () => {
    const { window, registry, launcher } = real([held(['dispatch-needs-merge'])], 1);
    registry.open('bw-a', 'claude (handed off, idle at its prompt)', '/wt/bw-a');
    assert.deepStrictEqual(await launcher.resume('bw-a', 'sendBack', 'rename it'), { resumed: true }, 'its own live slot does not count against the cap of 1');
    assert.strictEqual(window.terminals[0].disposed > 0, true, 'the idle session is closed');
    assert.match(window.terminals[1].sent[0], new RegExp(`--resume ${SESSION}`));
    assert.strictEqual(registry.isLive('bw-a'), true);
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
    assert.deepStrictEqual(t.sent, [`claude --PERMS --resume ${SESSION}`]);
    assert.strictEqual(registry.isLive('bw-a'), true, 'the rebuilt session is the bead\'s registered session');
    assert.deepStrictEqual(backend.writes, [], 'Show session writes no bead field');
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
});
