import * as assert from 'assert';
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
    });
  });
});
