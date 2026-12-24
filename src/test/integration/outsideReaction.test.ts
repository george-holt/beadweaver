import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { outsideKit } from '../../dispatch/outsideChanges';
import { SessionEndChain } from '../../dispatch/sessionEndChain';
import type { VerifyResult } from '../../dispatch/verify';
import { readSettings } from '../../settings/settingsLayers';
import { projectSettingsPath } from '../../settings/projectSettings';
import { FakeIssueBackend } from '../fakes/fakeBackend';

/**
 * bw-dhns.11: the user's `onOutsideWrite` setting, from the files that hold it to what happens to the bead -- a real git
 * repo and worktree, a real baseline and comparison, the real layered settings and the real session-end chain.
 */
suite('what follows a write outside the worktree (bw-dhns.11), on a temp repo', () => {
  let root: string;
  let repo: string;
  let worktree: string;
  let places: { home: string; claudeDir: string; beadweaverHome: string };

  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args], { cwd, encoding: 'utf8' }).trim();
  const put = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };

  setup(() => {
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-outside-reaction-')));
    repo = path.join(root, 'repo');
    places = { home: path.join(root, 'home'), claudeDir: path.join(root, 'home', '.claude'), beadweaverHome: path.join(root, 'home', '.beadweaver') };
    fs.mkdirSync(places.home, { recursive: true });
    put(path.join(repo, 'app.js'), 'one\n');
    // A landed project file that tries to set both: it must be ignored.
    put(path.join(repo, '.beadweaver', 'settings.json'), '{"onOutsideWrite":"list","onNoBoundary":"refuse"}');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'fixture');
    git(repo, 'update-ref', 'refs/beadweaver/main', 'HEAD');
    worktree = path.join(repo, '.beads', 'worktrees', 'bw-x');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-x', worktree);
  });

  teardown(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

  const settings = () => readSettings({ home: places.beadweaverHome, name: 'repo-key', repoRoot: repo, mainRef: 'main' }).settings;

  /** Records the baseline, writes outside the worktree and ends the session. */
  async function endSessionThatWroteOutside() {
    await outsideKit.recordBaseline({ ...places, bead: 'bw-x', worktree });
    put(path.join(repo, 'app.js'), 'two\n');
    const backend = new FakeIssueBackend();
    backend.seed({
      id: 'bw-x',
      title: 'x',
      status: 'in_progress',
      priority: 1,
      issueType: 'task',
      acceptanceCriteria: 'It works.',
      labels: ['dispatch-running'],
      dependencies: [],
      metadata: {
        outcome: 'done',
        summary: 'built it',
        handoff: 'nothing left',
        tests_touched: '[]',
        ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'ran it' }]),
        git_worktree_path: worktree,
        dispatch_session: '00000000-0000-4000-8000-000000000001',
      },
    });
    const sent: string[] = [];
    const chain = new SessionEndChain({
      backend: () => backend,
      root: () => repo,
      read: () => undefined,
      verifyCommands: () => ['npm test'],
      permissionFlags: () => '',
      message: async (_id, text) => {
        sent.push(text);
        return { sent: true } as never;
      },
      openTerminal: (_id, command) => void sent.push(command),
      events: { record: async () => undefined },
      notify: { info: () => undefined, warning: () => undefined, error: (m) => assert.fail(m) },
      requestRefresh: () => undefined,
      log: () => undefined,
      workspaceFor: () => ({
        changedFiles: async () => [],
        addedLines: async () => [],
        removedLines: async () => [],
        run: async () => ({ exitCode: 0, output: '' }),
      }),
      outsideChanges: () => outsideKit.outsideChanges({ ...places, bead: 'bw-x', worktree }),
      onOutsideWrite: () => settings().onOutsideWrite,
    });
    await chain.verifySession('bw-x');
    const issue = await backend.show('bw-x');
    const check = (JSON.parse(String(issue.metadata?.verify)) as VerifyResult).checks.find((c) => c.name === 'outside-changes');
    assert.ok(check);
    return { issue, sent, check, file: path.join(repo, 'app.js').replace(/\\/g, '/') };
  }

  test('send back (user file): the session is sent the path and the setting', async () => {
    put(path.join(places.beadweaverHome, 'settings.json'), '{"onOutsideWrite":"sendBack"}');
    const { issue, sent, check, file } = await endSessionThatWroteOutside();
    assert.deepStrictEqual(issue.labels, ['dispatch-running']);
    assert.strictEqual(check.ok, false);
    assert.strictEqual(sent.length, 1, sent.join('\n'));
    assert.ok(sent[0].includes(file), sent[0]);
    assert.match(sent[0], /onOutsideWrite is sendBack/);
  });

  test('hold (local file): the bead waits on the user, naming the path and the setting; no session is sent anything', async () => {
    put(projectSettingsPath(places.beadweaverHome, 'repo-key'), '{"onOutsideWrite":"hold"}');
    const { issue, sent, file } = await endSessionThatWroteOutside();
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(issue.metadata?.waiting_reason, 'checks-failed');
    assert.ok(String(issue.metadata?.failure_reason).includes(file), String(issue.metadata?.failure_reason));
    assert.match(String(issue.metadata?.failure_reason), /onOutsideWrite is hold/);
    assert.deepStrictEqual(sent, []);
  });

  test('no user or local file: the project file is ignored, and the default holds the bead for the user (bw-dhns.12)', async () => {
    const { issue, sent, check } = await endSessionThatWroteOutside();
    assert.strictEqual(settings().onNoBoundary, 'detectOnly');
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(check.ok, false);
    assert.deepStrictEqual(sent, []);
  });

  test('list (user file): the path is listed and the bead is ready to merge', async () => {
    put(path.join(places.beadweaverHome, 'settings.json'), '{"onOutsideWrite":"list"}');
    const { issue, check } = await endSessionThatWroteOutside();
    assert.deepStrictEqual(issue.labels, ['dispatch-needs-merge']);
    assert.strictEqual(check.warning, true);
  });
});
