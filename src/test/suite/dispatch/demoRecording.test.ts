import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { demoMediaOf } from '../../../dispatch/demoMedia';
import { readRecording, RecordingRead } from '../../../dispatch/demoRecording';

const ID = 'bw-abcd';
const CRITERIA = '1. The header fits 2. The count is shown 3. [review] It reads well';

suite('recording reader (bw-czcn.2)', () => {
  let main: string;
  let folder: string;
  setup(() => {
    main = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-recording-'));
    folder = path.join(main, '.beads', 'bw-media', ID, 'recording');
    fs.mkdirSync(folder, { recursive: true });
  });
  teardown(() => fs.rmSync(main, { recursive: true, force: true }));

  const write = (name: string, text = ''): void => fs.writeFileSync(path.join(folder, name), text);
  const chapter = (criterion: number, start: number, end: number, before = true) => ({ criterion, start, end, before });
  const writeChapters = (chapters: unknown, size: object = { width: 940, height: 300 }): void =>
    write('chapters.json', JSON.stringify({ ...size, chapters }));
  const read = (): RecordingRead => readRecording(main, ID, CRITERIA);
  const problems = (): string => {
    const result = read();
    assert.strictEqual(result.kind, 'invalid');
    return result.kind === 'invalid' ? result.problems.join('\n') : '';
  };
  const pair = (): void => {
    write('before.mp4');
    write('after.mp4');
  };

  test('reads a before and after pair with a chapter per criterion, in criterion order', () => {
    pair();
    writeChapters([chapter(1, 0, 6), chapter(2, 6, 12.5), chapter(3, 13, 20)]);
    assert.deepStrictEqual(read(), {
      kind: 'recording',
      recording: {
        width: 940,
        height: 300,
        after: 'recording/after.mp4',
        before: 'recording/before.mp4',
        chapters: [chapter(1, 0, 6), chapter(2, 6, 12.5), chapter(3, 13, 20)],
      },
    });
  });

  test('is read from a bead worktree as from the main checkout', () => {
    pair();
    writeChapters([chapter(1, 0, 6)]);
    assert.strictEqual(readRecording(path.join(main, '.beads', 'worktrees', ID), ID, CRITERIA).kind, 'recording');
  });

  test('a criterion may be left unrecorded', () => {
    pair();
    writeChapters([chapter(1, 0, 6), chapter(3, 6, 9)]);
    assert.strictEqual(read().kind, 'recording');
  });

  test('a bead with only an after recording is read as after only', () => {
    write('after.mp4');
    writeChapters([chapter(1, 0, 6, false)]);
    assert.deepStrictEqual(read(), {
      kind: 'recording',
      recording: { width: 940, height: 300, after: 'recording/after.mp4', chapters: [chapter(1, 0, 6, false)] },
    });
  });

  test('a single chapter of a pair can say it has no before', () => {
    pair();
    writeChapters([chapter(1, 0, 6), chapter(2, 6, 12, false)]);
    const result = read();
    assert.deepStrictEqual(result.kind === 'recording' && result.recording.chapters.map((c) => c.before), [true, false]);
  });

  test('a bead with no recording is none, not an error', () => {
    assert.deepStrictEqual(read(), { kind: 'none' });
    fs.rmSync(folder, { recursive: true });
    assert.deepStrictEqual(read(), { kind: 'none' });
  });

  test('names a criterion the bead does not have', () => {
    pair();
    writeChapters([chapter(1, 0, 6), chapter(4, 6, 9)]);
    assert.match(problems(), /criterion 4.*bead has 3/);
  });

  test('reports overlapping chapters', () => {
    pair();
    writeChapters([chapter(1, 0, 6), chapter(2, 5, 9)]);
    assert.match(problems(), /criterion 2 starts at 5s, before criterion 1 ends at 6s/);
  });

  test('reports a chapter whose times run backwards or cover nothing', () => {
    pair();
    writeChapters([chapter(1, 6, 2)]);
    assert.match(problems(), /criterion 1 ends at 2s, not after its start at 6s/);
    writeChapters([chapter(1, 6, 6)]);
    assert.match(problems(), /criterion 1 ends at 6s/);
  });

  test('reports chapters out of criterion order or repeated', () => {
    pair();
    writeChapters([chapter(2, 0, 6), chapter(1, 6, 9)]);
    assert.match(problems(), /criterion 1 is listed after criterion 2/);
    writeChapters([chapter(1, 0, 6), chapter(1, 6, 9)]);
    assert.match(problems(), /criterion 1 has more than one chapter/);
  });

  test('reports every problem at once', () => {
    pair();
    writeChapters([chapter(1, 6, 2), chapter(9, 7, 8)]);
    const result = read();
    assert.strictEqual(result.kind === 'invalid' && result.problems.length, 2);
  });

  test('reports a chapter list that is missing, unreadable or the wrong shape', () => {
    write('after.mp4');
    assert.match(problems(), /chapters\.json is missing/);
    write('chapters.json', '{ not json');
    assert.match(problems(), /chapters\.json is not valid JSON/);
    write('chapters.json', 'null');
    assert.match(problems(), /chapters\.json must hold an object/);
    writeChapters([]);
    assert.match(problems(), /no chapters/);
    writeChapters('nope');
    assert.match(problems(), /no chapters/);
    writeChapters([null]);
    assert.match(problems(), /chapter 1 is not an object/);
    writeChapters([{ criterion: 1.5, start: -1, end: '6' }]);
    assert.match(problems(), /chapter 1.*criterion/);
    assert.match(problems(), /chapter 1.*start/);
    assert.match(problems(), /chapter 1.*end/);
    assert.match(problems(), /chapter 1.*before/);
  });

  test('reports a recorded size that is not a positive whole number', () => {
    write('after.mp4');
    writeChapters([chapter(1, 0, 6, false)], { width: 0 });
    assert.match(problems(), /width/);
    assert.match(problems(), /height/);
  });

  test('reports a missing after recording, and a before that a chapter promises but is missing', () => {
    write('before.mp4');
    writeChapters([chapter(1, 0, 6)]);
    assert.match(problems(), /after\.mp4 is missing/);
    fs.rmSync(path.join(folder, 'before.mp4'));
    write('after.mp4');
    assert.match(problems(), /criterion 1 says it has a before, but before\.mp4 is missing/);
  });

  test('the files of a rejected recording still show as plain demo media', () => {
    pair();
    writeChapters([chapter(7, 0, 6)]);
    assert.strictEqual(read().kind, 'invalid');
    assert.deepStrictEqual(demoMediaOf(main, ID), ['recording/after.mp4', 'recording/before.mp4']);
  });
});
