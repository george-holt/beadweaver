import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { realGitPort } from '../../gates/gitPort';
import { TEAM_SETTINGS_FILE, teamGateEdit } from '../../gates/writePolicy';
import { FakeIssueBackend } from '../fakes/fakeBackend';

/** bw-uvke.6, the real-git half of "gates: team edit": the branch a team edit makes changes exactly one file, touches no checkout, and leaves the landed ref alone. */
suite('gates: team edit (real git)', function () {
  this.timeout(60000);
  let repo = '';
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();

  setup(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gates-git-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 't');
    fs.mkdirSync(path.join(repo, 'src'));
    fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'a\n');
    fs.mkdirSync(path.join(repo, '.beadweaver'));
    fs.writeFileSync(path.join(repo, TEAM_SETTINGS_FILE), JSON.stringify({ areas: { docs: ['docs/'] } }));
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    git('update-ref', 'refs/beadweaver/main', 'HEAD');
    fs.writeFileSync(path.join(repo, 'dirty.txt'), 'uncommitted\n');
  });
  teardown(() => fs.rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  test('the branch diff is exactly .beadweaver/settings.json and nothing else moves', async () => {
    const before = { head: git('rev-parse', 'HEAD'), landed: git('rev-parse', 'refs/beadweaver/main'), status: git('status', '--porcelain') };
    const port = realGitPort(repo);
    const backend = new FakeIssueBackend();
    const r = await teamGateEdit({ git: port, backend, gate: 'merge', value: { lock: { minimum: 'human-before' }, entries: [{ type: 'human', mode: 'human-before' }] }, by: 'george', baseRef: 'refs/beadweaver/main' });
    assert.strictEqual(r.ok, true);
    if (!r.ok) { return; }
    assert.deepStrictEqual(git('diff', '--name-only', 'refs/beadweaver/main', r.branch).split('\n'), [TEAM_SETTINGS_FILE]);
    const written = JSON.parse(git('show', `${r.branch}:${TEAM_SETTINGS_FILE}`)) as { areas: unknown; gates: { merge: { lock: unknown } } };
    assert.deepStrictEqual(written.areas, { docs: ['docs/'] });
    assert.deepStrictEqual(written.gates.merge.lock, { minimum: 'human-before' });
    assert.deepStrictEqual(await port.changedPaths(r.branch), [TEAM_SETTINGS_FILE]);
    assert.deepStrictEqual({ head: git('rev-parse', 'HEAD'), landed: git('rev-parse', 'refs/beadweaver/main'), status: git('status', '--porcelain') }, before, 'the checkout, its changes and the landed ref are untouched');
    assert.strictEqual(git('show', `refs/beadweaver/main:${TEAM_SETTINGS_FILE}`), JSON.stringify({ areas: { docs: ['docs/'] } }), 'the landed policy is unchanged');
  });

  test('an existing branch of that name is never moved', async () => {
    const port = realGitPort(repo);
    git('branch', 'bead/fx-x');
    await assert.rejects(() => port.commitFile(git('rev-parse', 'HEAD'), 'bead/fx-x', TEAM_SETTINGS_FILE, '{}\n', 'm'));
  });
});
