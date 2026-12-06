import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { projectSettingsPath } from '../../settings/projectSettings';
import { readSettings } from '../../settings/settingsLayers';

/** bw-mjzh.9 AC2 (docs/design/main-authority.md 4.11): the repo layer is the landed tree. Real git. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

suite('settings: landed tree', function () {
  this.timeout(60000);
  let root: string;
  let repo: string;
  let home: string;
  const SETTINGS = '.beadweaver/settings.json';

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-settings-'));
    repo = path.join(root, 'repo');
    home = path.join(root, 'home');
    fs.mkdirSync(home);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    fs.mkdirSync(path.join(repo, '.beadweaver'));
    fs.writeFileSync(path.join(repo, SETTINGS), JSON.stringify({ gateCommands: ['gate-base'], landStrategy: 'squash' }));
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'base');
    git(repo, 'update-ref', 'refs/beadweaver/main', git(repo, 'rev-parse', 'main'));
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const read = () => readSettings({ home, name: 'repo', repoRoot: repo });

  test('the repo layer comes from the ref: an edit in the working tree or on a bead branch changes nothing until it lands, then the next read sees it', () => {
    assert.deepStrictEqual(read().settings.gateCommands, ['gate-base']);
    assert.strictEqual(read().sources.gateCommands, 'project');

    fs.writeFileSync(path.join(repo, SETTINGS), JSON.stringify({ gateCommands: ['dirty'] })); // the checkout is never read
    assert.deepStrictEqual(read().settings.gateCommands, ['gate-base'], 'a working-tree edit is not the landed tree');
    git(repo, 'checkout', '-q', '--', SETTINGS);

    const wt = path.join(repo, '.beads', 'worktrees', 'bw-s');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-s', wt, 'main');
    fs.writeFileSync(path.join(wt, SETTINGS), JSON.stringify({ gateCommands: ['gate-new'], landStrategy: 'merge' }));
    git(wt, 'add', SETTINGS);
    git(wt, 'commit', '-q', '-m', 'bead edits its own settings');

    // verify and the land of this very bead run under the base's settings...
    assert.deepStrictEqual(read().settings.gateCommands, ['gate-base']);
    assert.strictEqual(read().settings.landStrategy, 'squash');

    // ...and once the queue moves the ref, the next bead sees the new value.
    git(repo, 'update-ref', 'refs/beadweaver/main', git(repo, 'rev-parse', 'bead/bw-s'), git(repo, 'rev-parse', 'refs/beadweaver/main'));
    assert.deepStrictEqual(read().settings.gateCommands, ['gate-new']);
    assert.strictEqual(read().settings.landStrategy, 'merge');
  });

  test('local beats the landed repo file field by field; a repo without the ref or the file simply has no repo layer', () => {
    fs.mkdirSync(path.dirname(projectSettingsPath(home, 'repo')), { recursive: true });
    fs.writeFileSync(projectSettingsPath(home, 'repo'), JSON.stringify({ landStrategy: 'merge' }));
    const r = read();
    assert.deepStrictEqual([r.settings.landStrategy, r.sources.landStrategy], ['merge', 'local']);
    assert.deepStrictEqual([r.settings.gateCommands, r.sources.gateCommands], [['gate-base'], 'project']);

    git(repo, 'update-ref', '-d', 'refs/beadweaver/main');
    const none = read();
    assert.deepStrictEqual([none.settings.gateCommands, none.sources.gateCommands], [[], 'default']);
    assert.deepStrictEqual(readSettings({ home, name: 'repo' }).settings.landStrategy, 'merge', 'no repo root: local and global only');
  });

  test('a malformed repo file is a logged warning, not a failure', () => {
    fs.writeFileSync(path.join(repo, SETTINGS), '{ nope');
    git(repo, 'commit', '-q', '-am', 'break it');
    git(repo, 'update-ref', 'refs/beadweaver/main', git(repo, 'rev-parse', 'main'));
    const r = read();
    assert.deepStrictEqual(r.settings.gateCommands, []);
    assert.ok(r.warnings.some((w) => /project/.test(w) && /JSON/i.test(w)), r.warnings.join('\n'));
  });
});
