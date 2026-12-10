import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { bisectCulprits, gitCommits } from '../../dispatch/culprit';
import { culpritStepName, withCulpritSearch } from '../../dispatch/culpritSearch';
import { listRuns } from '../../dispatch/runRecord';
import { runSteps } from '../../dispatch/runSteps';
import { runsDir } from '../../dispatch/verifyWorkspace';

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

/** bw-dtux end to end: real git, a real bisect, real child processes. */
suite('culprit search run (real git, bw-dtux)', function () {
  this.timeout(120000);
  let root: string;
  let tmp: string;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-culprit-'));
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-culprit-tmp-'));
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.name', 'T');
    git(root, 'config', 'user.email', 't@example.com');
    git(root, 'config', 'commit.gpgsign', 'false');
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const commit = (file: string, text: string, message: string): string => {
    fs.writeFileSync(path.join(root, file), text);
    git(root, 'add', file);
    git(root, 'commit', '-q', '-m', message);
    return git(root, 'rev-parse', 'HEAD');
  };

  test('a culprit search is one run with one step per commit tested, and keeps its log', async () => {
    const since = commit('a.txt', 'a', 'good base');
    commit('b.txt', 'b', 'c1');
    const culprit = commit('bad.txt', 'x', 'c2 breaks it');
    commit('c.txt', 'c', 'c3');
    const until = commit('d.txt', 'd', 'c4');
    const command = `node -e "process.exit(require('fs').existsSync('bad.txt') ? 1 : 0)"`;
    const title = `command failed: ${command}`;

    const found = await withCulpritSearch(
      root,
      'interval',
      (run) => bisectCulprits({ commits: gitCommits(root), run }, [command], since, until, [title]),
      { tmpDir: tmp },
    );
    assert.strictEqual(found.get(title), culprit, 'the bisect still finds the commit that broke it');

    const searches = (await listRuns(await runsDir(root))).filter((r) => r.check === 'culprit');
    assert.strictEqual(searches.length, 1, 'the whole search is one run, not one per commit');
    const [search] = searches;
    assert.strictEqual(search.state, 'passed', 'a search that found its commit finished; a bad commit is a step that failed, not a failed search');

    const steps = runSteps(search, Date.now());
    assert.ok(steps.length >= 2 && steps.length <= 3, `one step per commit tested (the range's end is known bad and never run): ${steps.map((s) => s.command)}`);
    const names = new Set([culpritStepName(culprit), ...[...git(root, 'rev-list', '--first-parent', `${since}..${until}`).split('\n')].map(culpritStepName)]);
    for (const s of steps) {
      assert.ok(names.has(s.command), `${s.command} names a commit in the range`);
    }
    assert.ok(steps.some((s) => s.command === culpritStepName(culprit) && s.state === 'failed'), 'the culprit commit is a step whose tests fail');
    assert.ok(steps.some((s) => s.state === 'done'), 'a good commit is a step that passed');

    const log = fs.readFileSync(search.log, 'utf8');
    for (const s of steps) {
      assert.ok(log.includes(`$ ${s.command}\n`), `the log holds the step "${s.command}"`);
    }
    assert.ok(log.includes(`$ ${command}`), 'and the commands each step ran');
    assert.ok(steps.every((s) => s.logLine !== undefined), 'each step opens the log at its line');
  });

  test('a search that nothing asks to test leaves no run', async () => {
    const before = (await listRuns(await runsDir(root))).length;
    await withCulpritSearch(root, 'interval', async () => 'nothing to bisect', { tmpDir: tmp });
    assert.strictEqual((await listRuns(await runsDir(root))).length, before);
  });
});
