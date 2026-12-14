import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { landedRefName } from '../../dispatch/landedRef';
import type { VerifyBackend, VerifyResult } from '../../dispatch/verify';
import { lookupValidationResult, recordValidationResult, type ValidationResultInput } from '../../dispatch/validationResults';
import type { Validation } from '../../dispatch/validations';
import { gitVerifyWorkspace, verifyFinishedSession } from '../../dispatch/verifyWorkspace';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';

/**
 * Handoff verify over real git with per-validation reuse (bw-tfwx.10): each required validation's command appends its name to
 * `ran.log`, and the kept results (validationResults.ts) say which of them already passed on the merged code. The merge queue's
 * own use of the same decision is in mergeQueue.test.ts ("queue: reuse per validation").
 */
suite('verify: handoff reuse (real git)', function () {
  this.timeout(180000);
  let root: string;
  let repo: string;

  const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } }).trim();

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-verify-reuse-'));
    repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'root');
    git(repo, 'checkout', '-q', '-b', 'bead/bw-x');
    fs.writeFileSync(path.join(repo, 'feature.ts'), 'feature\n');
    git(repo, 'add', 'feature.ts');
    git(repo, 'commit', '-q', '-m', 'bead work');
  });
  teardown(() => {
    try {
      fs.rmSync(root, { recursive: true, force: true });
    } catch {
      // best effort, like the other real-git suites (bw-patt)
    }
  });

  const mark = (): string => path.join(root, 'mark.js').replace(/\\/g, '/');
  const table = (): Validation[] => {
    fs.writeFileSync(mark(), "require('fs').appendFileSync(__dirname + '/ran.log', process.argv[2] + '\\n');");
    return ['build', 'test'].map((name) => ({ name, commands: [`node "${mark()}" ${name}`], trigger: 'event', on: 'bead.merge-gate' }));
  };
  const resultsDir = (): string => path.join(root, 'validation-results');
  const passedOn = (validation: string, tree: string, over: Partial<ValidationResultInput> = {}): ValidationResultInput => ({ validation, tree, requestedBy: 'agent', state: 'passed', where: 'local', ...over });

  /** The tree handoff verify will merge and check: the bead branch onto main as it is now. */
  async function mergedTree(): Promise<string> {
    const ws = gitVerifyWorkspace(repo);
    try {
      await ws.prepare!();
      return (await ws.mergedTree!()) as string;
    } finally {
      await ws.dispose!();
    }
  }

  /** The agent's handoff goes through verify, with `kept` already in the store and `moveMain` run between recording and verifying. */
  async function handoff(kept: (tree: string) => ValidationResultInput[], moveMain?: () => void) {
    const t = table();
    const tree = await mergedTree();
    for (const input of kept(tree)) {
      await recordValidationResult(resultsDir(), input);
    }
    moveMain?.();
    const base = queuedBead('bw-x', repo);
    const backend = memoryBackend([{ ...base, labels: ['dispatch-running'], metadata: { ...base.metadata, handoff_at: new Date().toISOString() } }]);
    const result = (await verifyFinishedSession(
      'bw-x',
      backend as unknown as VerifyBackend,
      (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      t.flatMap((v) => v.commands),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { table: () => t, lookup: (name, tr) => lookupValidationResult(resultsDir(), name, tr) },
    )) as VerifyResult;
    const log = path.join(root, 'ran.log');
    const ran = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
    const rerun = result.checks.find((c) => c.name === 'rerun');
    return { result, ran, rerun, bead: backend.all.get('bw-x') as Issue };
  }

  const moveMain = (): void => {
    git(repo, 'checkout', '-q', 'main');
    fs.writeFileSync(path.join(repo, 'main-only.ts'), 'moved\n');
    git(repo, 'add', 'main-only.ts');
    git(repo, 'commit', '-q', '-m', 'main moves on');
    // The target verify merges is the integration ref (bw-mjzh.4), which the queue moves as it lands work: move it too.
    git(repo, 'update-ref', landedRefName('main'), git(repo, 'rev-parse', 'main'));
    git(repo, 'checkout', '-q', 'bead/bw-x');
  };

  test('verify: reuse a result: a required validation that already passed on the merged code is not run again, and its row says it was reused and who asked', async () => {
    const { result, ran, rerun } = await handoff((tree) => [passedOn('build', tree, { requestedBy: 'agent' })]);
    assert.strictEqual(result.passed, true, JSON.stringify(result));
    assert.ok(!ran.includes('build'), `build ran again: ${ran.join(',')}`);
    assert.match(rerun?.detail ?? '', /reused, already passed on this code: build \(passed on the merged tree [0-9a-f]{12}, asked by agent\)/);
    assert.deepStrictEqual(rerun?.reusedResults?.map((r) => [r.name, r.by]), [['build', 'agent']]);
  });

  test('verify: reuse a result: with every required validation passed, nothing runs and the bead is Ready to merge', async () => {
    const { result, ran, rerun, bead } = await handoff((tree) => [passedOn('build', tree), passedOn('test', tree, { requestedBy: 'user' })]);
    assert.strictEqual(result.passed, true, JSON.stringify(result));
    assert.deepStrictEqual(ran, []);
    assert.strictEqual(rerun?.skipped, true);
    assert.deepStrictEqual(bead.labels?.filter((l) => l.startsWith('dispatch-')), ['dispatch-needs-merge']);
  });

  test('verify: fill the gap: a required validation with no result for that code is run, and only that one', async () => {
    const { result, ran } = await handoff((tree) => [passedOn('build', tree)]);
    assert.strictEqual(result.passed, true, JSON.stringify(result));
    assert.deepStrictEqual(ran, ['test']);
  });

  test('verify: fill the gap: a failed result for that code is no pass, so it runs', async () => {
    const { ran } = await handoff((tree) => [passedOn('build', tree, { state: 'failed' }), passedOn('test', tree)]);
    assert.deepStrictEqual(ran, ['build']);
  });

  test('verify: stale result: after the target moves and changes the merged code, an earlier result no longer counts', async () => {
    const { result, ran } = await handoff((tree) => [passedOn('build', tree), passedOn('test', tree)], moveMain);
    assert.strictEqual(result.passed, true, JSON.stringify(result));
    assert.deepStrictEqual(ran, ['build', 'test'], 'both ran: the merged code is not the code they passed on');
  });
});
