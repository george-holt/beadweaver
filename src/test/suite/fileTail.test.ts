import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fromTail, readTail } from '../../dispatch/fileTail';
import { sessionAskedFromDisk } from '../../dispatch/sessionAsked';
import { lastAssistantText, transcriptPath } from '../../dispatch/sessionTranscript';

const row = (type: string, text: string): string => JSON.stringify({ type, timestamp: '2026-11-22T10:00:00.000Z', message: { content: [{ type: 'text', text }] } });

/** A config dir holding one transcript of about `megabytes` MB: filler user/assistant rows, then `last`. */
function transcript(megabytes: number, last: string[]): { configDir: string; session: { sessionId: string; cwd: string }; file: string } {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-tail-'));
  const session = { sessionId: 'sess-1', cwd: 'Z:\\work\\tree' };
  const file = transcriptPath(configDir, session.cwd, session.sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = fs.openSync(file, 'w');
  const block = `${[row('user', 'q'.repeat(4000)), row('assistant', 'a'.repeat(4000))].join('\n')}\n`.repeat(128);
  for (let written = 0; written < megabytes * 1024 * 1024; written += block.length) {
    fs.writeSync(fd, block);
  }
  fs.writeSync(fd, `${last.join('\n')}\n`);
  fs.closeSync(fd);
  return { configDir, session, file };
}

suite('transcript tail (bw-szyr.4)', () => {
  test('a 100 MB transcript answers "did it ask" from its last line in under 20 ms', function () {
    this.timeout(60000);
    const { configDir, session, file } = transcript(100, [row('assistant', 'Which one?')]);
    assert.ok(fs.statSync(file).size >= 100 * 1024 * 1024);
    sessionAskedFromDisk(session, configDir); // warm the file cache and the JIT: the bound is on the read, not the first touch
    // The best of five reads, with a wider bound on CI: one 111 ms read on a loaded hosted runner (bw-fuyk) says the runner
    // was busy; five reads that all exceed the bound would not.
    let ms = Infinity;
    let asked: boolean | undefined;
    for (let i = 0; i < 5; i++) {
      const t0 = process.hrtime.bigint();
      asked = sessionAskedFromDisk(session, configDir);
      ms = Math.min(ms, Number(process.hrtime.bigint() - t0) / 1e6);
    }
    assert.strictEqual(asked, true);
    const bound = process.env.CI ? 50 : 20;
    assert.ok(ms < bound, `took ${ms.toFixed(1)} ms (best of 5; bound ${bound} ms)`);
  });

  test('a transcript that ends on a user row was not asked', () => {
    const { configDir, session } = transcript(1, [row('user', 'tool result')]);
    assert.strictEqual(sessionAskedFromDisk(session, configDir), false);
  });

  test('a missing transcript is undefined, as before', () => {
    assert.strictEqual(sessionAskedFromDisk({ sessionId: 'nope', cwd: 'Z:\\none' }, os.tmpdir()), undefined);
  });

  test('the window widens until it holds an answer: a last assistant text further back than the first window', () => {
    const toolOnly = JSON.stringify({ type: 'assistant', timestamp: '2026-11-22T10:00:00.000Z', message: { content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'x'.repeat(3000) } }] } });
    const { file } = transcript(0, [row('assistant', 'the last thing said'), ...Array.from({ length: 100 }, () => toolOnly)]);
    assert.ok(fs.statSync(file).size > 64 * 1024, 'the answer is beyond the first 64 KB window');
    assert.strictEqual(fromTail(file, lastAssistantText), 'the last thing said');
  });

  test('a window that starts mid-file drops its partial first line; one that reaches the start keeps all', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-tail-'));
    const file = path.join(dir, 't.jsonl');
    fs.writeFileSync(file, 'first line\nsecond line\nthird line\n');
    assert.deepStrictEqual(readTail(file, 18), { text: 'third line\n', whole: false });
    assert.deepStrictEqual(readTail(file, 1000), { text: 'first line\nsecond line\nthird line\n', whole: true });
  });
});
