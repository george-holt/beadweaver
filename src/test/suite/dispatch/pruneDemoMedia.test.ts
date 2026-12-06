import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { mediaWasPruned, pruneDemoMedia, prunedEventText } from '../../../dispatch/demoMedia';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 6);

suite('pruneDemoMedia (bw-vbsy.3)', () => {
  let main: string;
  setup(() => (main = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-prune-'))));
  teardown(() => fs.rmSync(main, { recursive: true, force: true }));

  /** A bead's media folder whose every file and the folder itself were last touched `ageDays` before NOW. */
  function demo(id: string, ageDays: number): string {
    const dir = path.join(main, '.beads', 'bw-media', id);
    fs.mkdirSync(path.join(dir, 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'recording.mp4'), 'x');
    fs.writeFileSync(path.join(dir, 'screenshots', '01.png'), 'x');
    const when = new Date(NOW - ageDays * DAY);
    for (const p of [path.join(dir, 'recording.mp4'), path.join(dir, 'screenshots', '01.png'), path.join(dir, 'screenshots'), dir]) {
      fs.utimesSync(p, when, when);
    }
    return dir;
  }
  const never = (): boolean => false;

  test('removes folders past the age and leaves newer ones', () => {
    const old = demo('bw-olda', 40);
    const fresh = demo('bw-newa', 5);
    assert.deepStrictEqual(pruneDemoMedia(main, { maxAgeDays: 30, now: NOW, isLive: never }), ['bw-olda']);
    assert.ok(!fs.existsSync(old));
    assert.ok(fs.existsSync(path.join(fresh, 'recording.mp4')));
  });

  test('a folder with one recent file is not past the age', () => {
    const dir = demo('bw-mixa', 40);
    const recent = new Date(NOW - DAY);
    fs.utimesSync(path.join(dir, 'screenshots', '01.png'), recent, recent);
    assert.deepStrictEqual(pruneDemoMedia(main, { maxAgeDays: 30, now: NOW, isLive: never }), []);
    assert.ok(fs.existsSync(dir));
  });

  test('keeps an old folder whose bead is still live', () => {
    const dir = demo('bw-livea', 90);
    assert.deepStrictEqual(pruneDemoMedia(main, { maxAgeDays: 30, now: NOW, isLive: (id) => id === 'bw-livea' }), []);
    assert.ok(fs.existsSync(dir));
  });

  test('removes nothing when the age is unset, zero or negative', () => {
    const dir = demo('bw-unset', 400);
    for (const maxAgeDays of [undefined, 0, -3, Number.NaN]) {
      assert.deepStrictEqual(pruneDemoMedia(main, { maxAgeDays, now: NOW, isLive: never }), []);
    }
    assert.ok(fs.existsSync(dir));
  });

  test('no media folder at all is not an error', () => {
    assert.deepStrictEqual(pruneDemoMedia(main, { maxAgeDays: 30, now: NOW, isLive: never }), []);
  });

  test('the journaled event reads back as "media pruned", and other events do not', () => {
    assert.strictEqual(mediaWasPruned([prunedEventText(30, '2026-12-06T00:00:00.000Z')]), true);
    assert.strictEqual(mediaWasPruned([]), false);
    assert.strictEqual(mediaWasPruned(['a plain comment']), false);
  });

  test('a bead worktree path prunes the main checkout\'s folder', () => {
    const old = demo('bw-wta', 40);
    const worktree = path.join(main, '.beads', 'worktrees', 'bw-wta');
    assert.deepStrictEqual(pruneDemoMedia(worktree, { maxAgeDays: 30, now: NOW, isLive: never }), ['bw-wta']);
    assert.ok(!fs.existsSync(old));
  });
});
