import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { demoMediaOf } from '../../../dispatch/demoMedia';

suite('demoMediaOf (bw-jmqz.4)', () => {
  let worktree: string;
  setup(() => (worktree = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-demomedia-'))));
  teardown(() => fs.rmSync(worktree, { recursive: true, force: true }));

  test('finds mp4, png and gif under docs/demos/<id>/', () => {
    const dir = path.join(worktree, 'docs', 'demos', 'bw-abcd');
    fs.mkdirSync(path.join(dir, 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'recording.mp4'), '');
    fs.writeFileSync(path.join(dir, 'recording.gif'), '');
    fs.writeFileSync(path.join(dir, 'screenshots', 'step-1.png'), '');
    fs.writeFileSync(path.join(dir, 'walkthrough.md'), '');

    assert.deepStrictEqual(demoMediaOf(worktree, 'bw-abcd'), ['recording.gif', 'recording.mp4', 'screenshots/step-1.png']);
  });

  test('empty for a bead without the directory', () => {
    assert.deepStrictEqual(demoMediaOf(worktree, 'bw-nope'), []);
  });

  test('empty when the directory exists but holds no media', () => {
    fs.mkdirSync(path.join(worktree, 'docs', 'demos', 'bw-text'), { recursive: true });
    fs.writeFileSync(path.join(worktree, 'docs', 'demos', 'bw-text', 'walkthrough.md'), '');
    assert.deepStrictEqual(demoMediaOf(worktree, 'bw-text'), []);
  });

  test('does not reach into a sibling bead\'s demo directory', () => {
    fs.mkdirSync(path.join(worktree, 'docs', 'demos', 'bw-abcd'), { recursive: true });
    fs.writeFileSync(path.join(worktree, 'docs', 'demos', 'bw-abcd', 'recording.mp4'), '');
    assert.deepStrictEqual(demoMediaOf(worktree, 'bw-other'), []);
  });
});
