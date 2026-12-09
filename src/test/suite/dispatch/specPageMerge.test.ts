import * as assert from 'assert';
import { isSpecPage, resolveConflictedText, resolveHunk } from '../../../dispatch/specPageMerge';

suite('specPageMerge (bw-zkmw)', () => {
  test('only docs/design/*.md pages qualify', () => {
    assert.strictEqual(isSpecPage('docs/design/checks.md'), true);
    assert.strictEqual(isSpecPage('docs/design/source/x.md'), false);
    assert.strictEqual(isSpecPage('docs/decisions.md'), false);
    assert.strictEqual(isSpecPage('src/a.ts'), false);
  });

  test('both sides adding at the same place keeps both, ours first', () => {
    assert.deepStrictEqual(resolveHunk(['a', 'x'], ['a'], ['a', 'y']), ['a', 'x', 'y']);
    assert.deepStrictEqual(resolveHunk(['x'], [], ['y']), ['x', 'y']);
  });

  test('the same addition on both sides is kept once', () => {
    assert.deepStrictEqual(resolveHunk(['a', 'x'], ['a'], ['a', 'x']), ['a', 'x']);
  });

  test('each side removing a different line removes both', () => {
    assert.deepStrictEqual(resolveHunk(['1', '3', '4'], ['1', '2', '3', '4'], ['1', '2', '4']), ['1', '4']);
  });

  test('one side adding while the other removes keeps the addition and the removal', () => {
    assert.deepStrictEqual(resolveHunk(['1', '2', '3', 'new'], ['1', '2', '3'], ['1', '3']), ['1', '3', 'new']);
  });

  test('a replaced line on either side is a real edit: no resolution', () => {
    assert.strictEqual(resolveHunk(['1', '2 ours', '3'], ['1', '2', '3'], ['1', '2 theirs', '3']), undefined);
    assert.strictEqual(resolveHunk(['1', '2 ours', '3'], ['1', '2', '3'], ['1', '3']), undefined);
  });

  test('resolveConflictedText settles every hunk or none', () => {
    const file = (hunks: string): string => `top\n${hunks}bottom\n`;
    const good = '<<<<<<< HEAD\nx\n||||||| base\n=======\ny\n>>>>>>> ref\n';
    const bad = '<<<<<<< HEAD\nours\n||||||| base\nb\n=======\ntheirs\n>>>>>>> ref\n';
    assert.strictEqual(resolveConflictedText(file(good)), 'top\nx\ny\nbottom\n');
    assert.strictEqual(resolveConflictedText(file(good + bad)), undefined);
    assert.strictEqual(resolveConflictedText('<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> ref\n'), undefined, 'not diff3 style');
  });
});
