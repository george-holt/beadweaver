import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { conflictResolutionPrompt, resolveConflictWithAgent } from '../../../dispatch/conflictResolution';

suite('conflictResolutionPrompt (bw-hvjk AC3)', () => {
  test('names the conflicting files, the bead\'s own intent, and never to push/merge/close or abort the rebase itself', () => {
    const prompt = conflictResolutionPrompt({ id: 'bw-x', title: 'Fix the thing', description: 'Why it matters' }, 'Built the fix', ['a.ts', 'b.ts']);
    assert.match(prompt, /a\.ts, b\.ts/);
    assert.match(prompt, /Why it matters/);
    assert.match(prompt, /Built the fix/);
    assert.match(prompt, /git rebase --continue/);
    assert.match(prompt, /Never git push, git merge or bd close/);
    assert.match(prompt, /do not run git rebase --abort/);
  });

  test('bw-jbnb.5 resolver root cause: it is told to run git rebase --continue exactly, with no GIT_EDITOR prefix (its allow rule is exact)', () => {
    const prompt = conflictResolutionPrompt({ id: 'bw-x', title: 'T' }, '', ['a.ts']);
    assert.match(prompt, /exactly as written/);
    assert.match(prompt, /GIT_EDITOR is already set/);
  });

  test('a missing description or summary says so plainly rather than leaving a blank', () => {
    const prompt = conflictResolutionPrompt({ id: 'bw-y', title: 'T' }, '', ['c.ts']);
    assert.match(prompt, /\(no description\)/);
    assert.match(prompt, /\(no summary\)/);
  });
});

suite('resolveConflictWithAgent (bw-hvjk AC3)', () => {
  test('runs claude -p with the configured model and effort, in the given worktree, scoped by its own permission flags', async () => {
    const calls: { command: string; cwd: string; timeoutMs: number }[] = [];
    await resolveConflictWithAgent(
      { id: 'bw-x', title: 'Fix the thing', description: 'desc', handoffSummary: 'summary' },
      ['a.ts'],
      '/repo/.beads/worktrees/bw-x',
      {
        model: 'sonnet',
        effort: 'high',
        run: async (command, cwd, timeoutMs) => {
          calls.push({ command, cwd, timeoutMs });
          return { exitCode: 0, output: '' };
        },
      },
    );

    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].cwd, '/repo/.beads/worktrees/bw-x');
    assert.match(calls[0].command, /^claude -p /);
    assert.match(calls[0].command, /--model sonnet/);
    assert.match(calls[0].command, /--effort high/);
    assert.match(calls[0].command, /--permission-mode manual/);
  });

  test('an unsafe model or effort setting falls back to the default rather than breaking the command line', async () => {
    const calls: string[] = [];
    await resolveConflictWithAgent({ id: 'bw-x', title: 'T' }, ['a.ts'], '/repo/wt', {
      model: 'sonnet; rm -rf /',
      effort: 'medium && echo pwned',
      run: async (command) => {
        calls.push(command);
        return { exitCode: 0, output: '' };
      },
    });

    assert.match(calls[0], /--model sonnet(?! ;)/);
    assert.match(calls[0], /--effort medium(?! &&)/);
    assert.ok(!calls[0].includes('rm -rf'));
    assert.ok(!calls[0].includes('pwned'));
  });

  test('never throws even if the run itself rejects (the queue decides success by re-checking git state, not this call)', async () => {
    await resolveConflictWithAgent({ id: 'bw-x', title: 'T' }, ['a.ts'], '/repo/wt', {
      model: 'sonnet',
      effort: 'medium',
      run: async () => {
        throw new Error('spawn failed');
      },
      logDir: async () => fs.mkdtempSync(path.join(os.tmpdir(), 'bw-resolve-log-')),
    });
  });

  test('bw-jbnb.5 resolver output: the exit code and output tail are returned and written to the bead\'s verify log', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-resolve-log-'));
    const ids: string[] = [];
    const output = `${'x'.repeat(5000)}\nI couldn't resolve the conflict: the Write to a.ts was denied.`;
    const report = await resolveConflictWithAgent({ id: 'bw-x', title: 'T' }, ['a.ts'], '/repo/wt', {
      model: 'sonnet',
      effort: 'medium',
      run: async () => ({ exitCode: 0, output }),
      logDir: async (_worktree, id) => {
        ids.push(id);
        return dir;
      },
    });

    assert.deepStrictEqual(ids, ['bw-x']);
    assert.strictEqual(report.exitCode, 0);
    assert.match(report.outputTail, /the Write to a\.ts was denied\.$/);
    assert.ok(report.outputTail.length < 1000, `tail is bounded: ${report.outputTail.length}`);
    assert.ok(report.logPath !== undefined && report.logPath.startsWith(dir.split(path.sep).join('/')), String(report.logPath));
    const logged = fs.readFileSync(report.logPath as string, 'utf8');
    assert.match(logged, /^\$ claude -p /);
    assert.match(logged, /the Write to a\.ts was denied\./);
    assert.match(logged, /\[exit 0, \d+ ms\]/);
  });

  test('bw-jbnb.5 resolver output: a run that rejects is reported as exit -1 with the error, and logged', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-resolve-log-'));
    const report = await resolveConflictWithAgent({ id: 'bw-x', title: 'T' }, ['a.ts'], '/repo/wt', {
      model: 'sonnet',
      effort: 'medium',
      run: async () => {
        throw new Error('spawn claude ENOENT');
      },
      logDir: async () => dir,
    });

    assert.strictEqual(report.exitCode, -1);
    assert.match(report.outputTail, /spawn claude ENOENT/);
    assert.match(fs.readFileSync(report.logPath as string, 'utf8'), /spawn claude ENOENT[\s\S]*\[exit -1/);
  });

  test('bw-jbnb.5 resolver output: a log dir that cannot be resolved still returns the exit code and tail, with no log path', async () => {
    const report = await resolveConflictWithAgent({ id: 'bw-x', title: 'T' }, ['a.ts'], '/repo/wt', {
      model: 'sonnet',
      effort: 'medium',
      run: async () => ({ exitCode: 1, output: 'boom' }),
      logDir: async () => {
        throw new Error('not a git repo');
      },
    });

    assert.strictEqual(report.exitCode, 1);
    assert.strictEqual(report.outputTail, 'boom');
    assert.strictEqual(report.logPath, undefined);
  });
});
