import * as assert from 'assert';
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { Issue } from '../../backend/types';
import { gitBeadWorkspaces } from '../../dispatch/beadWorkspaces';
import { isDispatchLabel, LABEL_NEEDS_MERGE, LABEL_RUNNING, LABEL_WAITING, META_WAITING_REASON, META_RETRY_COUNT, META_VERIFY } from '../../dispatch/conventions';
import { EventLog } from '../../dispatch/events';
import { Launcher, SessionTerminals } from '../../dispatch/launcher';
import { shellProcessRunner } from '../../dispatch/processRunner';
import { SessionEndChain } from '../../dispatch/sessionEndChain';
import { SessionRegistry, SessionTerminal, TerminalWindow } from '../../dispatch/sessions';

/**
 * The session-end chain (bw-auda.3), driven end to end against real bd and real git: Launcher +
 * SessionRegistry (background mode, no terminal) + shellProcessRunner + a `claude` on PATH that is
 * really scripts/demo/fake-claude.js (the same trick the dispatcher-reliability demo uses to avoid
 * spending quota, docs: run-reliability-demo.js `fakeClaudeDir`) + SessionEndChain (src/dispatch/sessionEndChain.ts,
 * extracted from extension.ts by this bead so it can be driven here, without a VS Code window).
 *
 * Replaces, as integration-tier evidence for these four paths, the corresponding scenarios of the
 * dispatcher-reliability demo (scripts/demo/reliability-demo.ts, run via `npm run demo:reliability`):
 * cases A (sling -> ready to merge), E (failed verify, retry fixes it) and G (no handoff twice ->
 * failed); the demo's own needs-input case is window-scenarios.ts's S3 (sling with a deliberate
 * ask), ported here as the "answer -> relaunch" path. Those demo cases remain as demos (a user
 * watching the cockpit), not as the evidence that the wiring itself is correct — see docs/testing.md.
 */

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const FAKE_CLAUDE = path.join(REPO_ROOT, 'scripts', 'demo', 'fake-claude.js');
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

/** Polls `backend.show(id)` until `predicate` is true (or throws, naming the last labels/metadata seen). */
async function waitUntilIssue(backend: BdBackend, id: string, predicate: (issue: Issue) => boolean, timeoutMs: number, what: string): Promise<Issue> {
  const until = Date.now() + timeoutMs;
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
 * commands and the `claude` shim both inherit this process's env (neither is given one of its own), which is how
 * BW_CHECK_FAIL_UNTIL_REVISED and the BW_FAKE_* knobs reach them. */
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

/** A directory with a `claude`/`claude.cmd` shim first on PATH, so the launcher's real `claude -p ...` / `claude --resume ...`
 * command lines run fake-claude.js instead (no quota spent); same trick as run-reliability-demo.js `fakeClaudeDir`. */
function fakeClaudeDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-fake-claude-'));
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\r\nnode "${FAKE_CLAUDE}" %*\r\n`);
  } else {
    const sh = path.join(dir, 'claude');
    fs.writeFileSync(sh, `#!/bin/sh\nexec node "${FAKE_CLAUDE}" "$@"\n`);
    fs.chmodSync(sh, 0o755);
  }
  return dir;
}

/** Background mode (the launcher's own default) never opens a terminal, so none of these are ever called. */
class UnusedTerminalWindow implements TerminalWindow<SessionTerminal> {
  readonly terminals: readonly SessionTerminal[] = [];
  create(): SessionTerminal {
    throw new Error('not used: this suite only slings in background mode');
  }
  onDidClose() {
    return { dispose() {} };
  }
  onDidEndCommand() {
    return { dispose() {} };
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

suite('The session-end chain (bw-auda.3): Launcher + SessionRegistry + shellProcessRunner + SessionEndChain, real bd and real git', function () {
  this.timeout(120000);
  let root = '';
  let main = '';
  let backend: BdBackend;
  let terminals: SessionRegistry;
  let launcher: Launcher;
  let chainErrors: string[];
  let claudeDir: string;
  let prevPath: string | undefined;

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

    claudeDir = fakeClaudeDir();
    prevPath = process.env.PATH;
    process.env.PATH = claudeDir + path.delimiter + (process.env.PATH ?? '');

    chainErrors = [];
    const window: TerminalWindow<SessionTerminal> = new UnusedTerminalWindow();
    terminals = new SessionRegistry(window, () => undefined, shellProcessRunner);
    const events = new EventLog(backend, { log: () => undefined, now: () => Date.now() });
    const chain = new SessionEndChain({
      backend: () => backend,
      root: () => main,
      read: (key) => ({ 'lite.verifyRetries': 1, 'lite.sessionMode': 'background' } as Record<string, unknown>)[key],
      verifyCommands: () => [`node "${RELIABILITY_CHECK}"`],
      permissionFlags: () => '',
      message: (id, text) => terminals.message(id, text),
      openTerminal: () => {
        throw new Error('not used: a failed check here goes to the terminal-mode rig below');
      },
      events,
      notify: {
        info: () => undefined,
        warning: () => undefined,
        error: (m) => chainErrors.push(m),
      },
      requestRefresh: () => undefined,
      log: () => undefined,
    });
    terminals.onSessionEnded((id, exit, reason) => void chain.endSession(id, { exit, reason }));

    const noopTerminals: SessionTerminals = {
      open: (id, command, cwd) => terminals.open(id, command, cwd),
      startProcess: (id, command, cwd) => terminals.startProcess(id, command, cwd),
      connect: (id, command, cwd) => terminals.connect(id, command, cwd),
      focus: (id) => terminals.focus(id),
      show: (id) => terminals.show(id),
      hide: (id) => terminals.hide(id),
      isLive: (id) => terminals.isLive(id),
      stop: (id) => terminals.stop(id),
    };
    launcher = new Launcher(
      backend,
      noopTerminals,
      () => 10,
      () => [],
      () => undefined,
      gitBeadWorkspaces(main),
      undefined,
      () => '',
      () => undefined,
      async () => undefined,
      () => 'background',
      events,
    );
  });

  suiteTeardown(() => {
    if (prevPath !== undefined) {
      process.env.PATH = prevPath;
    }
    terminals?.dispose();
    if (claudeDir) {
      fs.rmSync(claudeDir, { recursive: true, force: true });
    }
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

  test('sling -> a passing verify: dispatch-needs-merge', async () => {
    const id = await makeBead('happy path');
    const result = await launcher.launch(id);
    assert.strictEqual(result.launched, true, JSON.stringify(result));
    // 60000, not 30000: verify now also fetches origin (bw-vwgq.1), adding real git round trips to every check.
    await waitUntilIssue(backend, id, (i) => settled(i, LABEL_NEEDS_MERGE), 60000, 'reach dispatch-needs-merge');
  });

  test('a session that asks a question, then the human answers: dispatch-needs-input -> resume -> dispatch-needs-merge', async () => {
    const id = await makeBead('needs input');
    await withEnv({ BW_FAKE_ASK: id }, async () => {
      const result = await launcher.launch(id);
      assert.strictEqual(result.launched, true, JSON.stringify(result));
      await waitUntilIssue(backend, id, (i) => settled(i, LABEL_WAITING) && i.metadata?.[META_WAITING_REASON] === 'question', 30000, 'ask a question (dispatch-waiting, question)');

      await backend.appendNotes(id, 'Human answered: call the note first.md.');
      const resumed = await launcher.resume(id, 'answer', 'Call the note first.md.');
      assert.deepStrictEqual(resumed, { resumed: true });

      // 60000, not 30000: verify now also fetches origin (bw-vwgq.1), adding real git round trips to every check.
      await waitUntilIssue(backend, id, (i) => settled(i, LABEL_NEEDS_MERGE), 60000, 'reach dispatch-needs-merge after the answer');
    });
  });

  /**
   * Terminal mode wiring, as extension.ts has it: a SessionRegistry over a FakeTerminalWindow (nothing a terminal is sent
   * runs), its `message`/`open` as the chain's retry ports (bw-eptd.4), and a Launcher that opens terminals.
   */
  function terminalRig() {
    const window = new FakeTerminalWindow();
    const registry = new SessionRegistry(window, () => undefined);
    const endedIds: string[] = [];
    const events = new EventLog(backend, { log: () => undefined, now: () => Date.now() });
    const chain = new SessionEndChain({
      backend: () => backend,
      root: () => main,
      read: (key) => ({ 'lite.verifyRetries': 1, 'lite.sessionMode': 'terminal' } as Record<string, unknown>)[key],
      verifyCommands: () => [`node "${RELIABILITY_CHECK}"`],
      permissionFlags: () => '',
      message: (bid, text) => registry.message(bid, text),
      openTerminal: (bid, command, cwd) => registry.open(bid, command, cwd),
      events,
      notify: { info: () => undefined, warning: () => undefined, error: (m) => chainErrors.push(m) },
      requestRefresh: () => undefined,
      log: () => undefined,
    });
    registry.onSessionEnded((bid, exit, reason) => {
      endedIds.push(bid);
      void chain.endSession(bid, { exit, reason });
    });
    const termTerminals: SessionTerminals = {
      open: (bid, command, cwd) => registry.open(bid, command, cwd),
      startProcess: () => {
        throw new Error('not used: this rig only slings in terminal mode');
      },
      connect: () => {
        throw new Error('not used: this rig only slings in terminal mode');
      },
      focus: (bid) => registry.focus(bid),
      show: (bid) => registry.show(bid),
      hide: (bid) => registry.hide(bid),
      isLive: (bid) => registry.isLive(bid),
      stop: (bid) => registry.stop(bid),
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
      () => 'terminal',
      events,
    );
    return { window, registry, chain, launcher: termLauncher, endedIds };
  }

  /** The interactive session's own work, as /bw-dispatch would do it: commit and write a `done` handoff through the real handoff.js. */
  function runSession(id: string, worktree: string, env: Record<string, string> = {}): void {
    const r = spawnSync(process.execPath, [FAKE_SESSION, id], { cwd: worktree, encoding: 'utf8', env: { ...process.env, ...BD_ENV, ...env } });
    assert.strictEqual(r.status, 0, r.stderr || r.stdout);
  }

  /** What extension.ts's `endHandedOffTerminals` does on a snapshot change: verify on a fresh handoff, once per `handoff_at`. */
  async function handOff(rig: ReturnType<typeof terminalRig>, id: string): Promise<void> {
    const i = await backend.show(id);
    assert.strictEqual(rig.registry.handoffWritten(id, String(i.metadata?.handoff_at), String(i.metadata?.dispatch_started_at)), true, 'a fresh handoff is reported');
    await rig.chain.endSession(id, {});
  }

  test('retry (bw-eptd.4 AC1): a failed check is typed into the live session once and the bead stays dispatch-running; its fresh handoff then reaches dispatch-needs-merge (bw-fzbt, bw-ggse)', async () => {
    const id = await makeBead('failed check, live session');
    await withEnv({ BW_CHECK_FAIL_UNTIL_REVISED: id }, async () => {
      const rig = terminalRig();
      const result = await rig.launcher.launch(id);
      assert.strictEqual(result.launched, true, JSON.stringify(result));
      const worktree = String((await backend.show(id)).metadata?.git_worktree_path);
      const terminal = rig.window.terminals[0];
      const launchSent = terminal.sent.length;

      runSession(id, worktree);
      await handOff(rig, id);
      const retried = await waitUntilIssue(backend, id, (i) => settled(i, LABEL_RUNNING) && String(i.metadata?.[META_RETRY_COUNT]) === '1', 60000, 'fail verify and go back to dispatch-running');
      const messages = terminal.sent.slice(launchSent);
      assert.strictEqual(messages.length, 1, `one message typed into the session: ${JSON.stringify(messages)}`);
      assert.match(messages[0], /^Verification of this bead failed\..*Failure: .*rerun/);
      assert.strictEqual(rig.window.terminals.length, 1, 'no second terminal: the live session took the message');
      assert.strictEqual(rig.registry.isLive(id), true);
      assert.deepStrictEqual(rig.endedIds, []);
      assert.strictEqual(JSON.parse(String(retried.metadata?.[META_VERIFY])).passed, false);

      // The session fixes it and hands off again: that handoff postdates the retry's fresh dispatch_started_at.
      runSession(id, worktree, { BW_FAKE_REVISION: 'the rerun failure is fixed' });
      await handOff(rig, id);
      const merged = await waitUntilIssue(backend, id, (i) => settled(i, LABEL_NEEDS_MERGE), 60000, 'reach dispatch-needs-merge after the fix');
      assert.strictEqual(String(merged.metadata?.[META_RETRY_COUNT]), '1', 'one retry spent');
      assert.strictEqual(terminal.sent.length, launchSent + 1, 'nothing more was typed in');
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
      read: (key) => ({ 'lite.verifyRetries': 1, 'lite.sessionMode': 'terminal' } as Record<string, unknown>)[key],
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
      startProcess: () => {
        throw new Error('not used: this test only slings in terminal mode');
      },
      connect: () => {
        throw new Error('not used: this test only slings in terminal mode');
      },
      focus: (bid) => termRegistry.focus(bid),
      show: (bid) => termRegistry.show(bid),
      hide: (bid) => termRegistry.hide(bid),
      isLive: (bid) => termRegistry.isLive(bid),
      stop: (bid) => termRegistry.stop(bid),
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
      () => 'terminal',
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
});
