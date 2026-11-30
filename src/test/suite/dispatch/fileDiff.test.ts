import * as assert from 'assert';
import { ChangedFile, FilesChanged } from '../../../dispatch/filesChanged';
import { planOpen, readGitFile } from '../../../dispatch/fileDiff';
import { GitRunner } from '../../../dispatch/landedRef';

const file = (path: string, status: ChangedFile['status'], over: Partial<ChangedFile> = {}): ChangedFile => ({ path, status, binary: false, conflict: false, added: 1, removed: 1, ...over });

function list(files: ChangedFile[], over: Partial<Extract<FilesChanged, { kind: 'files' }>> = {}): FilesChanged {
  return { kind: 'files', files, total: { files: files.length, added: 0, removed: 0 }, conflicts: [], tree: 'tree1234', left: 'target1', right: 'tree1234', bead: 'beadtip1', ...over };
}

suite('open file diff (bw-xjhp.7): what a row of Files changed opens', () => {
  test('open file diff: a modified file compares the target on the left with the merge result on the right', () => {
    const plan = planOpen(list([file('src/a.ts', 'modified')]), 'src/a.ts');
    assert.deepStrictEqual(plan.kind === 'diff' && [plan.left, plan.right], [{ rev: 'target1', path: 'src/a.ts' }, { rev: 'tree1234', path: 'src/a.ts' }]);
  });

  test('open file diff: a landed bead compares its merge commit with the parent', () => {
    const plan = planOpen(list([file('a.ts', 'modified')], { merged: 'abc1234', left: 'abc1234^', right: 'abc1234', tree: undefined, bead: undefined }), 'a.ts');
    assert.deepStrictEqual(plan.kind === 'diff' && [plan.left.rev, plan.right.rev], ['abc1234^', 'abc1234']);
  });

  test('open file diff: a conflicting file compares the target with the bead branch\'s own version', () => {
    const plan = planOpen(list([file('a.ts', 'modified', { conflict: true })]), 'a.ts');
    assert.deepStrictEqual(plan.kind === 'diff' && [plan.left.rev, plan.right.rev], ['target1', 'beadtip1']);
  });

  test('open file diff: a new file opens normally and a deleted file opens the target\'s version read-only', () => {
    assert.deepStrictEqual(planOpen(list([file('n.ts', 'added')]), 'n.ts'), { kind: 'normal' });
    const del = planOpen(list([file('d.ts', 'deleted')]), 'd.ts');
    assert.deepStrictEqual(del.kind === 'readonly' && del.file, { rev: 'target1', path: 'd.ts' });
  });

  test('open file diff: binary, unchanged, unlisted and still-loading rows open as before', () => {
    const l = list([file('i.png', 'modified', { binary: true })]);
    assert.deepStrictEqual(planOpen(l, 'i.png'), { kind: 'normal' });
    assert.deepStrictEqual(planOpen(l, 'README.md'), { kind: 'normal' });
    assert.deepStrictEqual(planOpen({ kind: 'loading' }, 'i.png'), { kind: 'normal' });
    assert.deepStrictEqual(planOpen(undefined, 'i.png'), { kind: 'normal' });
  });

  test('open file diff: the provider reads git objects only, refusing a bad revision or an escaping path', async () => {
    const calls: string[][] = [];
    const run: GitRunner = async (_cwd, args) => (calls.push(args), { code: 0, stdout: 'line', stderr: '' });
    assert.strictEqual(await readGitFile(run, '/r', 'abc1234^', 'src\\a.ts'), 'line\n');
    assert.deepStrictEqual(calls, [['show', 'abc1234^:src/a.ts']]);
    for (const [rev, p] of [['--output=x', 'a.ts'], ['abc1234', '../a.ts'], ['abc1234', '/etc/passwd'], ['abc1234', 'C:/x']]) {
      assert.strictEqual(await readGitFile(run, '/r', rev, p), '');
    }
    assert.strictEqual(calls.length, 1, 'a refused request runs no git');
    assert.strictEqual(await readGitFile(async () => ({ code: 128, stdout: '', stderr: 'no' }), '/r', 'abc1234', 'gone.ts'), '', 'a file one side lacks reads as empty');
  });
});
