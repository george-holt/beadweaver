import * as assert from 'assert';
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { Issue } from '../../backend/types';
import { gitBeadWorkspaces } from '../../dispatch/beadWorkspaces';
import { isDispatchLabel, LABEL_FAILED, LABEL_NEEDS_INPUT, LABEL_NEEDS_MERGE, META_RETRY_COUNT, META_VERIFY } from '../../dispatch/conventions';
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
      startProcess: (id, command, cwd) => terminals.startProcess(id, command, cwd),
      openTerminal: () => {
        throw new Error('not used: this suite only slings in background mode');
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
    await waitUntilIssue(backend, id, (i) => settled(i, LABEL_NEEDS_MERGE), 30000, 'reach dispatch-needs-merge');
  });

  test('a session that asks a question, then the human answers: dispatch-needs-input -> resume -> dispatch-needs-merge', async () => {
    const id = await makeBead('needs input');
    await withEnv({ BW_FAKE_ASK: id }, async () => {
      const result = await launcher.launch(id);
      assert.strictEqual(result.launched, true, JSON.stringify(result));
      await waitUntilIssue(backend, id, (i) => settled(i, LABEL_NEEDS_INPUT), 30000, 'ask a question (dispatch-needs-input)');

      await backend.appendNotes(id, 'Human answered: call the note first.md.');
      const resumed = await launcher.resume(id, 'answer', 'Call the note first.md.');
      assert.deepStrictEqual(resumed, { resumed: true });

      await waitUntilIssue(backend, id, (i) => settled(i, LABEL_NEEDS_MERGE), 30000, 'reach dispatch-needs-merge after the answer');
    });
  });

  test('a failing verify sends the bead back to its own session, which fixes it: one retry, then dispatch-needs-merge', async () => {
    const id = await makeBead('failed verify, then retry');
    await withEnv({ BW_CHECK_FAIL_UNTIL_REVISED: id }, async () => {
      const result = await launcher.launch(id);
      assert.strictEqual(result.launched, true, JSON.stringify(result));
      const issue = await waitUntilIssue(backend, id, (i) => settled(i, LABEL_NEEDS_MERGE), 60000, 'reach dispatch-needs-merge after a retry');
      assert.strictEqual(String(issue.metadata?.[META_RETRY_COUNT]), '1', 'one retry spent');
    });
  });

  test('a session that ends with no handoff, twice: the one retry is spent and the bead ends dispatch-failed with verify.passed=false', async () => {
    const id = await makeBead('no handoff, twice');
    await withEnv({ BW_FAKE_NOHANDOFF_ALWAYS: id }, async () => {
      const result = await launcher.launch(id);
      assert.strictEqual(result.launched, true, JSON.stringify(result));
      // dispatch-failed appears transiently after the FIRST failure too (before the retry starts); the retry count
      // distinguishes that from the final failure, which is reached only once the one retry is spent.
      const issue = await waitUntilIssue(
        backend,
        id,
        (i) => settled(i, LABEL_FAILED) && String(i.metadata?.[META_RETRY_COUNT]) === '1',
        60000,
        'exhaust its one retry and end dispatch-failed',
      );
      const verify = JSON.parse(String(issue.metadata?.[META_VERIFY]));
      assert.strictEqual(verify.passed, false);
    });
  });
});
