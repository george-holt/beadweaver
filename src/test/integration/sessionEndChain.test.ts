import * as assert from 'assert';
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { Issue } from '../../backend/types';
import { gitBeadWorkspaces } from '../../dispatch/beadWorkspaces';
import {
  isDispatchLabel,
  LABEL_NEEDS_MERGE,
  LABEL_RUNNING,
  LABEL_VERIFYING,
  LABEL_WAITING,
  META_FAILURE_REASON,
  META_MERGE_FIX_COUNT,
  META_WAITING_REASON,
  META_RETRY_COUNT,
  META_VERIFY,
} from '../../dispatch/conventions';
import { EventLog } from '../../dispatch/events';
import { Launcher, SessionTerminals } from '../../dispatch/launcher';
import { gitQueueGit } from '../../dispatch/mergeGit';
import { SessionEndChain } from '../../dispatch/sessionEndChain';
import { SessionRegistry, SessionTerminal, TerminalWindow } from '../../dispatch/sessions';

/**
 * The session-end chain (bw-auda.3), driven end to end against real bd and real git: Launcher + SessionRegistry over a
 * fake terminal window (nothing sent to a terminal runs) + SessionEndChain (src/dispatch/sessionEndChain.ts, extracted
 * from extension.ts so it can be driven here, without a VS Code window). The interactive session's own work -- commit,
 * then a handoff through the real handoff.js -- is scripts/demo/fake-session.js, run in the bead's worktree, and its
 * handoff record is what ends it (bw-zfkb.3), exactly as extension.ts's `endHandedOffTerminals` treats a live terminal.
 * Every Lite session is a terminal since bw-eptd.7; the background `claude -p` path this suite first drove is gone.
 *
 * Replaces, as integration-tier evidence for these paths, the corresponding scenarios of the dispatcher-reliability
 * demo (scripts/demo/reliability-demo.ts): cases A (sling -> ready to merge), E (failed verify, retry fixes it) and G
 * (no handoff twice -> waiting on you); the question case is the old needs-input -> answer path, now a question the human
 * answers by talking to the session, whose next handoff is verified as a fresh one (bw-eptd.6, bw-eptd.7).
 */

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const FAKE_SESSION = path.join(REPO_ROOT, 'scripts', 'demo', 'fake-session.js');
const RELIABILITY_CHECK = path.join(REPO_ROOT, 'scripts', 'demo', 'reliability-check.js');
const ACCEPTANCE = '1. A note file is committed on the bead branch\n2. The note says what it is for';
/** A throwaway embedded bd store needs no shared Dolt server (same as src/test/integration/bdBackendRealBd.test.ts). */
const BD_ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function bdInstalled(): boolean {
  try {
    execFileSync('bd', ['--version'], { shell: process.platform === 'win32', stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * On Windows, `shell: true` re-tokenizes a multi-word/multi-line argument through cmd.exe, splitting
 * `--acceptance "line one\nline two"` into several bare arguments bd then rejects as unknown issue ids
 * (the same problem scripts/dispatch/handoff.js's own `bdCommand` works around). This runs bd's underlying
 * `bd.js` with node directly when it can find one next to a `bd.cmd` on PATH, with no shell in between.
 */
function bdCommand(): { cmd: string; pre: string[] } {
  if (process.platform !== 'win32') {
    return { cmd: 'bd', pre: [] };
  }
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const js = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.js');
    if (dir && fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(js)) {
      return { cmd: process.execPath, pre: [js] };
    }
  }
  return { cmd: 'bd', pre: [] };
}

function bd(cwd: string, args: string[]): string {
  const { cmd, pre } = bdCommand();
  const r = spawnSync(cmd, [...pre, ...args], { cwd, encoding: 'utf8', shell: false, env: { ...process.env, ...BD_ENV } });
  if (r.status !== 0) {
    throw new Error(`bd ${args.join(' ')} failed in ${cwd}: ${r.stderr || String(r.error)}`);
  }
  return r.stdout;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * `label` as the bead's only `dispatch-*` label: verify's own swap (verify.ts verifyBead) adds the result label
 * before removing whatever else was there (never briefly label-less), so a poll can catch a moment with both the
 * new and the old label present. Settling on the single-label state avoids asserting on that transient instant.
 */
function settled(issue: Issue, label: string): boolean {
  const dispatch = (issue.labels ?? []).filter(isDispatchLabel);
  return dispatch.length === 1 && dispatch[0] === label;
}

/**
 * Every wait and test timeout here is scaled by this: each flow runs real bd, git fetch and a verify checkout, which on
 * a loaded or nearly full disk takes 50-80s for a single handoff (bw-qkus), past the old 60s waits and 120s ceiling.
 */
const SLOW_MACHINE = 3;

/** Polls `backend.show(id)` until `predicate` is true (or throws, naming the last labels/metadata seen). */
async function waitUntilIssue(backend: BdBackend, id: string, predicate: (issue: Issue) => boolean, timeoutMs: number, what: string): Promise<Issue> {
  const until = Date.now() + timeoutMs * SLOW_MACHINE;
  let issue = await backend.show(id);
  while (!predicate(issue)) {
    if (Date.now() > until) {
      throw new Error(`timed out waiting for ${id} to ${what}; last labels ${JSON.stringify(issue.labels)}, metadata ${JSON.stringify(issue.metadata)}`);
    }
    await sleep(300);
    issue = await backend.show(id);
  }
  return issue;
}

/** Sets `vars` in `process.env` for the duration of `fn`, restoring (or clearing) every key afterward. The verify checkout's
 * commands inherit this process's env (they are given none of their own), which is how BW_CHECK_FAIL_UNTIL_REVISED reaches them. */
async function withEnv<T>(vars: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    process.env[k] = vars[k];
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  }
}

/**
 * A controllable `bead <id>` terminal for the terminal-mode case (bw-mrta): `sendText` only records what was sent,
 * and nothing closes it on its own -- same as a real interactive `claude`, which stays at its prompt once
 * `/bw-dispatch` finishes. Only the test's own `window.close(...)` simulates the real terminal honouring `/exit`.
 */
class FakeTerminal implements SessionTerminal {
  readonly sent: string[] = [];
  disposed = 0;
  readonly processId: PromiseLike<number | undefined> = Promise.resolve(undefined);
  constructor(
    readonly name: string,
    /** Created with `hideFromUser` (bw-eptd.2). */
    readonly hidden = false,
  ) {}
  show(): void {}
  hide(): void {}
  sendText(text: string): void {
    this.sent.push(text);
  }
  dispose(): void {
    this.disposed++;
  }
}

class FakeTerminalWindow implements TerminalWindow<FakeTerminal> {
  readonly terminals: FakeTerminal[] = [];
  private readonly closeListeners: Array<(t: FakeTerminal) => void> = [];
  create(options: { name: string; cwd?: string; hideFromUser?: boolean }): FakeTerminal {
    const t = new FakeTerminal(options.name, options.hideFromUser === true);
    this.terminals.push(t);
    return t;
  }
  onDidClose(cb: (t: FakeTerminal) => void) {
    this.closeListeners.push(cb);
    return { dispose() {} };
  }
  onDidEndCommand() {
    return { dispose() {} };
  }
  /** The real terminal's process ending (here: the test simulating that `/exit` was honoured). */
  close(t: FakeTerminal): void {
    this.closeListeners.forEach((cb) => cb(t));
  }
}

suite('The session-end chain (bw-auda.3): Launcher + SessionRegistry + SessionEndChain, real bd and real git', function () {
  this.timeout(120000 * SLOW_MACHINE);
  let root = '';
  let main = '';
  let backend: BdBackend;
  let chainErrors: string[];

  suiteSetup(async function () {
    if (!bdInstalled()) {
      console.log('SKIPPED: bd is not installed, so the session-end chain cannot be driven against a real store');
      this.skip();
    }
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-sec-'));
    main = path.join(root, 'main');
    const remote = path.join(root, 'remote.git');
    fs.mkdirSync(main);
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'config', 'user.email', 't@example.com');
    git(main, 'config', 'user.name', 't');
    fs.writeFileSync(path.join(main, 'root.txt'), 'root');
    git(main, 'add', '.');
    git(main, 'commit', '-q', '-m', 'init');
    git(root, 'init', '-q', '--bare', remote);
    git(main, 'remote', 'add', 'origin', remote);
    git(main, 'push', '-q', '-u', 'origin', 'main');
    bd(main, ['init', '--prefix', 'zz', '--non-interactive']);
    backend = new BdBackend(main, execBd, async () => BD_ENV);
    chainErrors = [];
  });

  suiteTeardown(() => {
    if (root) {
      try {
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Windows can keep the embedded store's files locked a moment; a leftover temp directory is not a failure.
      }
    }
  });

  teardown(() => {
    assert.deepStrictEqual(chainErrors, [], 'the chain reported no unexpected verify errors');
    chainErrors.length = 0;
  });

  async function makeBead(title: string): Promise<string> {
    const b = await backend.create({ title, priority: 1, issueType: 'task' });
    bd(main, ['update', b.id, '--acceptance', ACCEPTANCE]);
    return b.id;
  }

  /**
   * The wiring extension.ts has: a SessionRegistry over a FakeTerminalWindow (nothing a terminal is sent runs), its
   * `message`/`open` as the chain's retry ports (bw-eptd.4), and a Launcher that opens hidden terminals.
   */
  const chainWarnings: string[] = [];
function terminalRig(settings: Record<string, unknown> = {}, chainBackend: BdBackend = backend, stealth = false) {
    const window = new FakeTerminalWindow();
    const registry = new SessionRegistry(window, () => undefined);
    const endedIds: string[] = [];
    const events = new EventLog(backend, { log: () => undefined, now: () => Date.now() });
    const chain = new SessionEndChain({
      backend: () => chainBackend,
      root: () => main,
      read: (key) => ({ 'lite.verifyRetries': 1, ...settings } as Record<string, unknown>)[key],
      verifyCommands: () => [`node "${RELIABILITY_CHECK}"`],
      permissionFlags: () => '',
      message: (bid, text) => registry.message(bid, text),
      openTerminal: (bid, command, cwd) => registry.open(bid, command, cwd),
      events,
      notify: { info: () => undefined, warning: (m) => chainWarnings.push(m), error: (m) => chainErrors.push(m) },
      requestRefresh: () => undefined,
      log: () => undefined,
      ...(stealth ? { stealth: () => true } : {}),
    });
    registry.onSessionEnded((bid, exit, reason) => {
      endedIds.push(bid);
      void chain.endSession(bid, { exit, reason });
    });
    const termTerminals: SessionTerminals = {
      open: (bid, command, cwd) => registry.open(bid, command, cwd),
      focus: (bid) => registry.focus(bid),
      show: (bid) => registry.show(bid),
      hide: (bid) => registry.hide(bid),
      isLive: (bid) => registry.isLive(bid),
      stop: (bid) => registry.stop(bid),
      openPlain: (bid, command, cwd) => registry.openPlain(bid, command, cwd),
    };
    const termLauncher = new Launcher(backend, termTerminals, () => 10, () => [], () => undefined, gitBeadWorkspaces(main), undefined, () => '', () => undefined, async () => undefined, events);
    return { window, registry, chain, launcher: termLauncher, endedIds };
  }

  /** The interactive session's own work, as /bw-dispatch would do it: commit and write a handoff through the real handoff.js. */
  function runSession(id: string, worktree: string, env: Record<string, string> = {}, args: string[] = []): void {
    const r = spawnSync(process.execPath, [FAKE_SESSION, id, ...args], { cwd: worktree, encoding: 'utf8', env: { ...process.env, ...BD_ENV, ...env } });
    assert.strictEqual(r.status, 0, r.stderr || r.stdout);
  }

  /** What extension.ts's `endHandedOffTerminals` does on a snapshot change: verify on a fresh handoff, once per `handoff_at`. */
  async function handOff(rig: ReturnType<typeof terminalRig>, id: string): Promise<void> {
    const i = await backend.show(id);
    assert.strictEqual(rig.registry.handoffWritten(id, String(i.metadata?.handoff_at), String(i.metadata?.dispatch_started_at)), true, 'a fresh handoff is reported');
    await rig.chain.endSession(id, {});
  }

  test('sling -> a done handoff -> a passing verify: dispatch-needs-merge, in a hidden bead terminal running the interactive claude (bw-eptd.7)', async () => {
    const id = await makeBead('happy path');
    const rig = terminalRig();
    const result = await rig.launcher.launch(id);
    assert.strictEqual(result.launched, true, JSON.stringify(result));
    const terminal = rig.window.terminals[0];
    assert.deepStrictEqual([terminal.name, terminal.hidden], [`bead ${id}`, true]);
    assert.doesNotMatch(terminal.sent[0], /\bclaude -p\b|--mcp-config/);
    runSession(id, String((await backend.show(id)).metadata?.git_worktree_path));
    await handOff(rig, id);
    // 60000, not 30000: verify also fetches origin (bw-vwgq.1), adding real git round trips to every check.
    await waitUntilIssue(backend, id, (i) => settled(i, LABEL_NEEDS_MERGE), 60000, 'reach dispatch-needs-merge');
  });

  test('a session ending pushes bead/<id> to origin in Shared and, in Stealth, pushes nothing (bw-dfsv.5, found by the bw-dfsv.8 demo)', async () => {
    const remoteRefs = (): string => git(main, 'ls-remote', 'origin');
    const shared = await makeBead('shared push');
    const sharedRig = terminalRig();
    assert.strictEqual((await sharedRig.launcher.launch(shared)).launched, true);
    runSession(shared, String((await backend.show(shared)).metadata?.git_worktree_path));
    await handOff(sharedRig, shared);
    assert.match(remoteRefs(), new RegExp(`refs/heads/bead/${shared}$`, 'm'), `control: Shared pushes the bead branch at session end (warnings: ${chainWarnings.join(' | ')}; refs: ${remoteRefs()})`);

    const stealth = await makeBead('stealth no push');
    const stealthRig = terminalRig({}, backend, true);
    assert.strictEqual((await stealthRig.launcher.launch(stealth)).launched, true);
    runSession(stealth, String((await backend.show(stealth)).metadata?.git_worktree_path));
    await handOff(stealthRig, stealth);
    assert.doesNotMatch(remoteRefs(), new RegExp(`refs/heads/bead/${stealth}$`, 'm'), 'Stealth: the bead branch never reaches origin');
  });

  test('a session that asks a question waits on you; once the human talks to it, its fresh handoff is verified to dispatch-needs-merge (bw-eptd.7)', async () => {
    const id = await makeBead('needs input');
    const rig = terminalRig();
    const result = await rig.launcher.launch(id);
    assert.strictEqual(result.launched, true, JSON.stringify(result));
    const worktree = String((await backend.show(id)).metadata?.git_worktree_path);

    runSession(id, worktree, {}, ['--ask', id]);
    await handOff(rig, id);
    await waitUntilIssue(backend, id, (i) => settled(i, LABEL_WAITING) && i.metadata?.[META_WAITING_REASON] === 'question', 30000, 'ask a question (dispatch-waiting, question)');
    assert.strictEqual(rig.registry.isLive(id), true, 'the session stays alive, waiting, for Show Session to bring forward');

    // Show Session: the human answers in the session itself; the session then commits and hands off again.
    await backend.appendNotes(id, 'Human answered: call the note first.md.');
    runSession(id, worktree, {}, ['--ask', id]);
    await handOff(rig, id);
    await waitUntilIssue(backend, id, (i) => settled(i, LABEL_NEEDS_MERGE), 60000, 'reach dispatch-needs-merge after the answer');
  });

  test('retry (bw-eptd.4 AC1, bw-dvgg): a failed check resumes the live session with the failure as its argument, typing nothing in, and the bead stays dispatch-running; its fresh handoff then reaches dispatch-needs-merge (bw-fzbt, bw-ggse)', async () => {
    const id = await makeBead('failed check, live session');
    await withEnv({ BW_CHECK_FAIL_UNTIL_REVISED: id }, async () => {
      const rig = terminalRig();
      const result = await rig.launcher.launch(id);
      assert.strictEqual(result.launched, true, JSON.stringify(result));
      const worktree = String((await backend.show(id)).metadata?.git_worktree_path);
      const session = String((await backend.show(id)).metadata?.dispatch_session);
      const terminal = rig.window.terminals[0];
      const launchSent = terminal.sent.length;

      runSession(id, worktree);
      await handOff(rig, id);
      const retried = await waitUntilIssue(backend, id, (i) => settled(i, LABEL_RUNNING) && String(i.metadata?.[META_RETRY_COUNT]) === '1', 60000, 'fail verify and go back to dispatch-running');
      assert.deepStrictEqual(terminal.sent.slice(launchSent), [], 'nothing typed into the live session: a long prompt would sit there unsent');
      assert.strictEqual(terminal.disposed, 1, 'the live session is ended for the resume to take over');
      assert.strictEqual(rig.window.terminals.length, 2, 'a second terminal resumes the session');
      const resumed = rig.window.terminals[1];
      assert.match(resumed.sent[0], new RegExp(`^claude .*--resume ${session} "Verification of this bead failed\\..*Failure: .*rerun`));
      assert.strictEqual(rig.registry.isLive(id), true);
      assert.deepStrictEqual(rig.endedIds, [], 'replacing the terminal reports no session end');
      assert.strictEqual(JSON.parse(String(retried.metadata?.[META_VERIFY])).passed, false);

      // The session fixes it and hands off again: that handoff postdates the retry's fresh dispatch_started_at.
      runSession(id, worktree, { BW_FAKE_REVISION: 'the rerun failure is fixed' });
      await handOff(rig, id);
      const merged = await waitUntilIssue(backend, id, (i) => settled(i, LABEL_NEEDS_MERGE), 60000, 'reach dispatch-needs-merge after the fix');
      assert.strictEqual(String(merged.metadata?.[META_RETRY_COUNT]), '1', 'one retry spent');
      assert.strictEqual(rig.window.terminals.length, 2, 'no further terminal');
      assert.strictEqual(resumed.sent.length, 1, 'nothing typed into the resumed session either');
    });
  });

  test('retry (bw-eptd.4 AC2): a session that ends with no handoff is resumed in a hidden terminal; ending again with the budget spent leaves it dispatch-waiting, checks-failed', async () => {
    const id = await makeBead('no handoff, twice');
    const rig = terminalRig();
    const result = await rig.launcher.launch(id);
    assert.strictEqual(result.launched, true, JSON.stringify(result));
    const session = String((await backend.show(id)).metadata?.dispatch_session);

    rig.window.close(rig.window.terminals[0]);
    await waitUntilIssue(backend, id, (i) => settled(i, LABEL_RUNNING) && String(i.metadata?.[META_RETRY_COUNT]) === '1', 60000, 'fail verify and be resumed');
    assert.strictEqual(rig.window.terminals.length, 2, 'the retry opened a terminal of its own');
    const resumed = rig.window.terminals[1];
    assert.strictEqual(resumed.name, `bead ${id}`);
    assert.strictEqual(resumed.hidden, true, 'out of sight until one of you needs the other');
    assert.match(resumed.sent[0], new RegExp(`^claude .*--resume ${session} "Verification of this bead failed`));
    assert.strictEqual(rig.registry.isLive(id), true);

    // The bead reaches dispatch-running before the first session end's chain finishes (its events are written after
    // the label, bw-xncg.3); a real resumed session runs for minutes, so only end it once that chain is done.
    const deadline = Date.now() + 60000;
    while (rig.chain.isInFlight(id) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    rig.window.close(resumed);
    const issue = await waitUntilIssue(backend, id, (i) => settled(i, LABEL_WAITING), 60000, 'spend its one retry and wait on the human');
    assert.strictEqual(issue.metadata?.[META_WAITING_REASON], 'checks-failed');
    assert.strictEqual(String(issue.metadata?.[META_RETRY_COUNT]), '1');
    assert.strictEqual(JSON.parse(String(issue.metadata?.[META_VERIFY])).passed, false);
    assert.strictEqual(rig.window.terminals.length, 2, 'no third session');
  });

  /**
   * Terminal mode (bw-zfkb.3, docs/design/conventions.md#reconcile-lite): an interactive `claude` stays at its
   * prompt once `/bw-dispatch` finishes, so its handoff record -- not a process exit -- is what the extension
   * treats as the session's end (`SessionRegistry.handoffWritten`, driven from the snapshot change in
   * extension.ts's `endHandedOffTerminals`). This drives that exact path end to end: a real bd store, a real git
   * worktree and a real `handoff.js` run, with the terminal itself left open throughout (no process ever exits
   * here -- that is the point). Replaces bw-mrta's own repro (a terminal-mode session that sat idle after `done`)
   * as integration-tier evidence that the chosen alternative resolves it, and that the terminal later closing does not
   * trigger a second verify. Since bw-eptd.2 the handoff no longer sends `/exit`: the session stays alive, hidden.
   */
  test('terminal mode: a handoff recorded while the session is still alive is verified once and leaves the session alive; the terminal closing afterward does not verify again (bw-mrta, bw-eptd.2)', async () => {
    const id = await makeBead('terminal handoff while alive');
    const window = new FakeTerminalWindow();
    const termRegistry = new SessionRegistry(window, () => undefined);
    const endedIds: string[] = [];
    const events = new EventLog(backend, { log: () => undefined, now: () => Date.now() });
    const chain = new SessionEndChain({
      backend: () => backend,
      root: () => main,
      read: (key) => ({ 'lite.verifyRetries': 1 } as Record<string, unknown>)[key],
      verifyCommands: () => [`node "${RELIABILITY_CHECK}"`],
      permissionFlags: () => '',
      message: (bid, text) => termRegistry.message(bid, text),
      openTerminal: (bid, command, cwd) => termRegistry.open(bid, command, cwd),
      events,
      notify: { info: () => undefined, warning: () => undefined, error: (m) => chainErrors.push(m) },
      requestRefresh: () => undefined,
      log: () => undefined,
    });
    termRegistry.onSessionEnded((bid, exit, reason) => {
      endedIds.push(bid);
      void chain.endSession(bid, { exit, reason });
    });
    const termTerminals: SessionTerminals = {
      open: (bid, command, cwd) => termRegistry.open(bid, command, cwd),
      focus: (bid) => termRegistry.focus(bid),
      show: (bid) => termRegistry.show(bid),
      hide: (bid) => termRegistry.hide(bid),
      isLive: (bid) => termRegistry.isLive(bid),
      stop: (bid) => termRegistry.stop(bid),
      openPlain: (bid, command, cwd) => termRegistry.openPlain(bid, command, cwd),
    };
    const termLauncher = new Launcher(
      backend,
      termTerminals,
      () => 10,
      () => [],
      () => undefined,
      gitBeadWorkspaces(main),
      undefined,
      () => '',
      () => undefined,
      async () => undefined,
      events,
    );

    const result = await termLauncher.launch(id);
    assert.strictEqual(result.launched, true, JSON.stringify(result));
    assert.strictEqual(termRegistry.isLive(id), true, 'the interactive terminal is open and live right after launch');

    const launched = await backend.show(id);
    const startedAt = String(launched.metadata?.dispatch_started_at);
    const worktree = String(launched.metadata?.git_worktree_path);

    // The interactive session itself: commits its work and writes a `done` handoff through the real handoff.js,
    // exactly as a real `claude` session's /bw-dispatch run would -- but nothing here ends a process or closes the
    // terminal, same as the real one staying at its prompt (bw-mrta's repro).
    const session = spawnSync(process.execPath, [FAKE_SESSION, id], { cwd: worktree, encoding: 'utf8', env: { ...process.env, ...BD_ENV } });
    assert.strictEqual(session.status, 0, session.stderr || session.stdout);
    assert.strictEqual(termRegistry.isLive(id), true, 'the terminal is still open: an interactive session does not exit on its own');
    assert.deepStrictEqual(endedIds, [], 'writing the handoff alone ends nothing yet');

    const handedOff = await backend.show(id);
    const handoffAt = String(handedOff.metadata?.handoff_at);
    assert.notStrictEqual(handoffAt, 'undefined');

    // The extension's own poll (`endHandedOffTerminals`, extension.ts) does exactly this: verify on the handoff,
    // once per `handoff_at`, and leave the session alive (bw-eptd.2).
    assert.strictEqual(termRegistry.handoffWritten(id, handoffAt, startedAt), true);
    assert.strictEqual(termRegistry.handoffWritten(id, handoffAt, startedAt), false, 'one handoff is reported once');
    void chain.endSession(id, {});
    const merged = await waitUntilIssue(backend, id, (i) => settled(i, LABEL_NEEDS_MERGE), 30000, 'reach dispatch-needs-merge from the handoff');
    assert.deepStrictEqual(endedIds, [], 'the session itself did not end');
    assert.strictEqual(termRegistry.isLive(id), true, 'it stays alive, hidden, through Ready to merge (bw-eptd.2)');
    assert.ok(!window.terminals[0].sent.includes('/exit'), 'no /exit is sent at the handoff any more');
    const verifyAfterHandoff = String(merged.metadata?.[META_VERIFY]);

    // The human closes the terminal later (or the bead lands and the queue stops it): the end does not verify again.
    window.close(window.terminals[0]);
    await sleep(500);
    assert.deepStrictEqual(endedIds, [id], 'the terminal closing ends the session once');
    const after = await backend.show(id);
    assert.strictEqual(settled(after, LABEL_NEEDS_MERGE), true, 'still exactly dispatch-needs-merge');
    assert.strictEqual(String(after.metadata?.[META_VERIFY]), verifyAfterHandoff, 'verify did not run again');
  });

  /**
   * bw-xncg.4: a branch that conflicts with main at verify goes to its own session with the merge paused in its worktree,
   * exactly as the merge queue does at Merge (bw-eptd.8), under `mergeFixRetries` -- not to Waiting on you with the generic
   * retry prompt, which leaves the session nothing it may do (it may not start a merge itself).
   */
  suite('verify-time conflict (bw-xncg.4)', () => {
    /**
     * `backend`, with every label the chain adds recorded: through `relabel`, or through `update`'s `addLabels`, which is how a
     * lifecycle transition lands since bw-kmvu (one `bd update`, src/dispatch/lifecycle.ts `transition`).
     */
    function recordingBackend(): { recorded: BdBackend; added: string[] } {
      const added: string[] = [];
      const recorded = new Proxy(backend, {
        get(target, prop) {
          if (prop === 'update') {
            return async (id: string, changes: Parameters<BdBackend['update']>[1]) => {
              added.push(...(changes.addLabels ?? []));
              return target.update(id, changes);
            };
          }
          if (prop === 'relabel') {
            return async (id: string, add: string, remove: readonly string[]) => {
              added.push(add);
              return target.relabel(id, add, remove);
            };
          }
          const v = Reflect.get(target, prop, target);
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
      return { recorded, added };
    }

    /**
     * Launches a bead whose branch commits `conflict-<id>.txt` beside the session's own scripted note (what the configured
     * check looks for), then has main change the same file and push it, so the session's handoff verifies against an
     * origin main it conflicts with. `before`: main's and origin's tips then.
     */
    async function launchConflicting(rig: ReturnType<typeof terminalRig>, title: string) {
      const id = await makeBead(title);
      const result = await rig.launcher.launch(id);
      assert.strictEqual(result.launched, true, JSON.stringify(result));
      const worktree = String((await backend.show(id)).metadata?.git_worktree_path);
      const file = `conflict-${id}.txt`;
      fs.writeFileSync(path.join(worktree, file), 'bead side\n');
      git(worktree, 'add', file);
      git(worktree, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', `bead edits ${file}`);
      runSession(id, worktree);
      fs.writeFileSync(path.join(main, file), 'main side\n');
      git(main, 'add', file);
      git(main, 'commit', '-q', '-m', `main edits ${file}`);
      git(main, 'push', '-q', 'origin', 'main');
      git(main, 'update-ref', 'refs/beadweaver/main', git(main, 'rev-parse', 'HEAD')); // stands in for the catch-up that moves the ref to origin's main (bw-mjzh.3)
      const before = { main: git(main, 'rev-parse', 'main'), origin: git(path.join(root, 'remote.git'), 'rev-parse', 'main') };
      return { id, worktree, file, before, terminal: rig.window.terminals[0], launchSent: rig.window.terminals[0].sent.length };
    }

    test('AC1: one message naming the conflicting files, the merge left paused in the worktree, dispatch-verifying then dispatch-running, main and origin unchanged', async () => {
      const { recorded, added } = recordingBackend();
      const rig = terminalRig({}, recorded);
      const { id, worktree, file, before, terminal, launchSent } = await launchConflicting(rig, 'verify-time conflict, sent back');

      // The handoff's own write moved it to Verifying (bw-xncg.1), outside the chain's backend.
      assert.strictEqual(settled(await backend.show(id), LABEL_VERIFYING), true, 'the handoff left the bead Verifying');
      await handOff(rig, id);
      const sent = await waitUntilIssue(backend, id, (i) => settled(i, LABEL_RUNNING) && String(i.metadata?.[META_MERGE_FIX_COUNT]) === '1', 60000, 'go back to its session with the conflict');
      assert.deepStrictEqual(added, [LABEL_RUNNING], 'Verifying, then straight back to Working: never Waiting on you in between');
      // The prompt is over MAX_TYPED, so it is the resume's argument, never typed into the live session (bw-dvgg).
      assert.deepStrictEqual(terminal.sent.slice(launchSent), [], 'nothing typed into the live session');
      assert.strictEqual(rig.window.terminals.length, 2, 'a second terminal resumes the session with the conflict');
      const messages = rig.window.terminals[1].sent;
      assert.strictEqual(messages.length, 1, JSON.stringify(messages));
      assert.match(messages[0], new RegExp(`--resume \\S+ "Verification found that the current integration ref does not merge into this bead cleanly: merging the ref into it conflicts in: ${file.replace(/\./g, '\\.')}\\.`));
      assert.match(messages[0], /git -c core\.editor=true merge --continue/);
      assert.strictEqual(await gitQueueGit(main).mergeInProgress(worktree), true, 'the merge is paused in the bead\'s worktree');
      assert.strictEqual(String(sent.metadata?.[META_RETRY_COUNT]), '0', 'verifyRetries is not spent on a conflict');
      assert.strictEqual(git(main, 'rev-parse', 'main'), before.main, 'main unchanged');
      assert.strictEqual(git(path.join(root, 'remote.git'), 'rev-parse', 'main'), before.origin, 'origin unchanged');
    });

    test('AC2: once the session resolves, runs git -c core.editor=true merge --continue and hands off again, verify passes to dispatch-needs-merge', async () => {
      const rig = terminalRig();
      const { id, worktree, file, before } = await launchConflicting(rig, 'verify-time conflict, resolved');
      await handOff(rig, id);
      await waitUntilIssue(backend, id, (i) => settled(i, LABEL_RUNNING) && String(i.metadata?.[META_MERGE_FIX_COUNT]) === '1', 60000, 'go back to its session with the conflict');

      // What the message asks: resolve keeping both sides, git add, the exact merge --continue the session may run.
      const resolved = 'main side\nbead side\n';
      fs.writeFileSync(path.join(worktree, file), resolved);
      git(worktree, 'add', file);
      git(worktree, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.editor=true', 'merge', '--continue');
      runSession(id, worktree);
      await handOff(rig, id);
      await waitUntilIssue(backend, id, (i) => settled(i, LABEL_NEEDS_MERGE), 60000, 'reach dispatch-needs-merge after the resolution');
      assert.strictEqual(git(main, 'rev-parse', 'main'), before.main, 'main unchanged');
      assert.strictEqual(git(path.join(root, 'remote.git'), 'rev-parse', 'main'), before.origin, 'origin unchanged');
    });

    test('AC3: with mergeFixRetries spent, the paused merge is aborted and the bead waits on the human: dispatch-waiting, conflict, failure_reason naming the files', async () => {
      const rig = terminalRig({ 'lite.mergeFixRetries': 1 });
      const { id, worktree, file, terminal, launchSent } = await launchConflicting(rig, 'verify-time conflict, budget spent');
      await handOff(rig, id);
      await waitUntilIssue(backend, id, (i) => settled(i, LABEL_RUNNING) && String(i.metadata?.[META_MERGE_FIX_COUNT]) === '1', 60000, 'go back to its session with the conflict');

      // The session gives up on the merge and hands off the same conflicting branch again: the one fix is spent.
      git(worktree, 'merge', '--abort');
      runSession(id, worktree);
      await handOff(rig, id);
      const waiting = await waitUntilIssue(backend, id, (i) => settled(i, LABEL_WAITING), 60000, 'wait on the human with the budget spent');
      assert.strictEqual(waiting.metadata?.[META_WAITING_REASON], 'conflict');
      assert.match(String(waiting.metadata?.[META_FAILURE_REASON]), new RegExp(`merging the ref conflicts in: ${file.replace(/\./g, '\\.')}`));
      assert.match(String(waiting.metadata?.[META_FAILURE_REASON]), /1 of 1 merge fixes \(beadweaver\.lite\.mergeFixRetries\)/);
      assert.strictEqual(await gitQueueGit(main).mergeInProgress(worktree), false, 'the paused merge was aborted');
      assert.strictEqual(git(worktree, 'status', '--porcelain'), '', 'the worktree is left clean');
      assert.strictEqual(terminal.sent.length, launchSent, 'nothing was typed into the live session: the one fix was a resume');
      assert.strictEqual(String(waiting.metadata?.[META_RETRY_COUNT]), '0', 'no generic verify retry either');
    });
  });
});
