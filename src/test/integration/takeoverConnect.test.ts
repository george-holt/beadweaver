import * as assert from 'assert';
import { randomUUID } from 'crypto';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { gitBeadWorkspaces } from '../../dispatch/beadWorkspaces';
import { isDispatchLabel, LABEL_HUMAN, LABEL_NEEDS_MERGE, LABEL_RUNNING, LABEL_WAITING, LEGACY_LABEL_FAILED, LEGACY_LABEL_NEEDS_INPUT, META_DISPATCH_SESSION, META_SESSION_ID } from '../../dispatch/conventions';
import { Launcher, resumeReminder } from '../../dispatch/launcher';
import { SessionRegistry, SessionTerminal, TerminalWindow } from '../../dispatch/sessions';

/**
 * Take Over also connects a resumed terminal on a waiting-state bead (bw-usvg): proves the real wiring --
 * Launcher.doTakeover, a real bd store and git worktree, and the production SessionRegistry (the class the
 * extension's real `vscode.window.createTerminal` backs; `TerminalWindow` is its only vscode dependency, which
 * is why this suite needs no VS Code window, docs/testing.md's integration tier) -- instead of relying on a
 * human to click Take Over in the extension by hand (bw-demo is manual-use-only, per docs/testing.md).
 */

const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

function bdInstalled(): boolean {
  try {
    execFileSync('bd', ['--version'], { shell: process.platform === 'win32', stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

/** Records what Connect does to one terminal: shown (focused) count and every command sent to its shell. */
class FakeTerminal implements SessionTerminal {
  shown = 0;
  readonly sent: string[] = [];
  readonly processId = Promise.resolve(undefined);
  constructor(readonly name: string) {}
  show() {
    this.shown += 1;
  }
  hide() {}
  sendText(text: string) {
    this.sent.push(text);
  }
  dispose() {}
}

/** The only vscode-shaped seam SessionRegistry has (`src/dispatch/sessions.ts`): standing in for `vscode.window` here is what keeps this suite out of a launched VS Code. */
class FakeWindow implements TerminalWindow<FakeTerminal> {
  readonly terminals: FakeTerminal[] = [];
  failCreate = false;
  create(options: { name: string; cwd?: string }): FakeTerminal {
    if (this.failCreate) {
      throw new Error('no shell');
    }
    const t = new FakeTerminal(options.name);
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

suite('Take Over also connects, against a real bd store, a real git worktree and the production SessionRegistry (bw-usvg)', function () {
  this.timeout(60000);
  let dir = '';
  let backend: BdBackend;

  suiteSetup(async function () {
    if (!bdInstalled()) {
      console.log('SKIPPED: bd is not installed, so this cannot run against a real store');
      this.skip();
    }
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-usvg-'));
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'user.email', 't@example.com');
    git(dir, 'config', 'user.name', 't');
    fs.writeFileSync(path.join(dir, 'root.txt'), 'root');
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'init');
    execFileSync('bd', ['init', '--prefix', 'zz', '--non-interactive'], { cwd: dir, shell: process.platform === 'win32', stdio: 'ignore', env: { ...process.env, ...ENV } });
    backend = new BdBackend(dir, execBd, async () => ENV);
  });

  suiteTeardown(() => {
    if (dir) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Windows can keep the embedded store's files locked a moment; a leftover temp directory is not a failure.
      }
    }
  });

  /** A bead left waiting on the human, with a real worktree and a resumable (if fake) session, same shape a real sling leaves behind. */
  async function waitingBead(label: string): Promise<{ id: string; sessionId: string; worktree: string }> {
    const { id } = await backend.create({ title: `takeover-connect ${label}`, priority: 2, issueType: 'task' });
    const workspace = await gitBeadWorkspaces(dir).ensure(id);
    const sessionId = randomUUID();
    await backend.setMetadata(id, META_DISPATCH_SESSION, sessionId);
    await backend.setMetadata(id, 'git_worktree_path', workspace.path);
    await backend.addLabel(id, label);
    await backend.setStatus(id, 'in_progress');
    return { id, sessionId, worktree: workspace.path };
  }

  for (const label of [LABEL_WAITING, LEGACY_LABEL_NEEDS_INPUT, LEGACY_LABEL_FAILED, LABEL_NEEDS_MERGE]) {
    test(`${label}: Take Over swaps the real dispatch-human label and opens a real Connect terminal in the bead's worktree (AC1)`, async () => {
      const window = new FakeWindow();
      const terminals = new SessionRegistry(window, () => dir);
      const launcher = new Launcher(backend, terminals, () => 10, () => [], () => undefined, gitBeadWorkspaces(dir));
      const { id, sessionId, worktree } = await waitingBead(label);

      const result = await launcher.takeover(id);
      assert.deepStrictEqual(result, { tookOver: true });

      const issue = await backend.show(id);
      assert.deepStrictEqual((issue.labels ?? []).filter(isDispatchLabel), [LABEL_HUMAN], 'real bd now carries only dispatch-human');

      assert.strictEqual(window.terminals.length, 1, 'exactly one terminal was created');
      const terminal = window.terminals[0];
      assert.strictEqual(terminal.name, `connect ${id}`);
      assert.deepStrictEqual(terminal.sent, [`claude --resume ${sessionId} --append-system-prompt "${resumeReminder(id)}"`]);
      assert.strictEqual(terminal.shown, 1, 'the terminal was shown (focused) once');
      assert.strictEqual(path.resolve(worktree), path.resolve(path.join(dir, '.beads', 'worktrees', id)));
    });
  }

  for (const label of [LABEL_RUNNING, LABEL_WAITING]) {
    test(`${label}: after Take Over a fresh session's real bd claim succeeds (bw-fgba AC1)`, async () => {
      const window = new FakeWindow();
      const terminals = new SessionRegistry(window, () => dir);
      const launcher = new Launcher(backend, terminals, () => 10, () => [], () => undefined, gitBeadWorkspaces(dir));
      const { id, sessionId } = await waitingBead(label);
      // The old session's own kit claim, as bd-claim.js stamps it.
      await backend.setMetadata(id, META_SESSION_ID, sessionId);
      if (label === LABEL_RUNNING) {
        terminals.open(id, 'claude', dir); // a running bead is taken over by attaching to its live terminal
      }

      assert.deepStrictEqual(await launcher.takeover(id, { connect: false }), { tookOver: true });

      const fresh = randomUUID();
      // What bd-claim.js runs for a brand-new /bead session; bd refused it with "issue not claimable: status in_progress" before.
      execFileSync('bd', ['update', id, '--claim', '--set-metadata', `${META_SESSION_ID}=${fresh}`], { cwd: dir, shell: process.platform === 'win32', stdio: 'pipe', env: { ...process.env, ...ENV } });
      const issue = await backend.show(id);
      assert.strictEqual(issue.status, 'in_progress', 'the fresh claim holds it');
      assert.strictEqual(issue.metadata?.[META_SESSION_ID], fresh, 'under the fresh session, not the old one');
      assert.deepStrictEqual((issue.labels ?? []).filter(isDispatchLabel), [LABEL_HUMAN], 'the label swap stands');
    });
  }

  test('a terminal that fails to open does not roll back the real dispatch-human label swap (AC3)', async () => {
    const window = new FakeWindow();
    window.failCreate = true;
    const terminals = new SessionRegistry(window, () => dir);
    const launcher = new Launcher(backend, terminals, () => 10, () => [], () => undefined, gitBeadWorkspaces(dir));
    const { id } = await waitingBead(LABEL_NEEDS_MERGE);

    const result = await launcher.takeover(id);
    assert.deepStrictEqual(result, { tookOver: true }, 'the takeover itself still reports success');

    const issue = await backend.show(id);
    assert.deepStrictEqual((issue.labels ?? []).filter(isDispatchLabel), [LABEL_HUMAN], 'the label swap in real bd stands despite the terminal failure');
    assert.strictEqual(window.terminals.length, 0, 'the failed create left no terminal behind');
  });
});
