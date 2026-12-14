import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ciOfCommit, mergeCiVerdict } from '../../../dispatch/ciGate';
import { ghCiHost, readCommitRuns } from '../../../dispatch/githubCi';
import { runOnGithubCi, type CiValidatePorts } from '../../../dispatch/validateGithubCi';
import type { Validation } from '../../../dispatch/validations';

/** bw-gnmj: a tip's CI run is found by commit, not by filtering the repo's newest 20 runs. */

const TIP = 'f62baeccf0000000000000000000000000000000';

interface FakeRun {
  databaseId: number;
  sha: string;
}

/** A repo with 50 runs, newest first; the tip's is the 47th. `gh run list --limit N` shows N of them, `--commit <sha>` only that commit's. */
function fakeGh(calls: string[][]) {
  const repo: FakeRun[] = Array.from({ length: 50 }, (_v, i) => ({ databaseId: 1000 - i, sha: i === 46 ? TIP : `other${i}` }));
  return async (_cmd: string, args: string[]) => {
    calls.push(args);
    if (args[0] === 'run' && args[1] === 'list') {
      const commit = args.includes('--commit') ? args[args.indexOf('--commit') + 1] : undefined;
      const limit = Number(args[args.indexOf('--limit') + 1] ?? 30);
      const shown = repo.filter((r) => !commit || r.sha === commit).slice(0, limit);
      return {
        code: 0,
        stderr: '',
        stdout: JSON.stringify(
          shown.map((r) => ({ databaseId: r.databaseId, name: 'CI', workflowName: 'CI', status: 'completed', conclusion: 'success', url: `https://github.test/run/${r.databaseId}`, headBranch: 'bead/bw-qqtg', headSha: r.sha, createdAt: 'x' })),
        ),
      };
    }
    if (args[0] === 'run' && args[1] === 'view') {
      return { code: 0, stderr: '', stdout: JSON.stringify({ jobs: [{ databaseId: 1, name: 'unit', status: 'completed', conclusion: 'success' }] }) };
    }
    return { code: 1, stderr: 'unexpected', stdout: '' };
  };
}

suite('CI is read by commit (bw-gnmj)', () => {
  test('the window of the newest runs does not hold the tip, which is why it read as "none"', async () => {
    const reading = await ghCiHost(() => '/repo', fakeGh([])).runs();
    assert.strictEqual(ciOfCommit(reading, TIP).state, 'none');
  });

  test('a tip whose green run is older than the newest 20 is offered Merge, found with gh run list --commit <sha>', async () => {
    const calls: string[][] = [];
    const reading = await readCommitRuns(ghCiHost(() => '/repo', fakeGh(calls)), TIP);
    const verdict = mergeCiVerdict(true, ciOfCommit(reading, TIP));
    assert.deepStrictEqual(verdict, { offered: true });
    assert.strictEqual(ciOfCommit(reading, TIP).state, 'green');
    const list = calls.find((a) => a[1] === 'list');
    assert.ok(list && list[list.indexOf('--commit') + 1] === TIP, `gh was asked for the commit: ${JSON.stringify(list)}`);
  });

  test("main's tip is found the same way by the after-merge read", async () => {
    const calls: string[][] = [];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ci-commit-'));
    const ci: CiValidatePorts = {
      host: ghCiHost(() => '/repo', fakeGh(calls)),
      push: async () => TIP,
      logsDir: async () => dir,
      progress: () => undefined,
      sleep: async () => undefined,
      now: () => 0,
    };
    const v: Validation = { name: 'ci', commands: [], trigger: 'manual', runsOn: 'githubCi', workflow: 'ci.yml', agentMayRequest: true };
    const outcome = await runOnGithubCi(ci, v, '/wt', 'main', TIP);
    assert.strictEqual(outcome.kind, 'finished');
    assert.ok(outcome.kind === 'finished' && outcome.state === 'passed');
    assert.ok(calls.some((a) => a[1] === 'list' && a.includes('--commit') && a[a.indexOf('--commit') + 1] === TIP), 'the poll asked gh for main\'s tip by commit');
  });
});
