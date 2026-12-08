import * as assert from 'assert';
import { MAX_BYTES, PRUNE_INTERVAL_MS, SessionEndLog, SessionEndLogFile } from '../../../dispatch/sessionEndLog';
import { SessionExit, SessionRegistry, TerminalWindow } from '../../../dispatch/sessions';

const DAY = 24 * 60 * 60 * 1000;

function memFile(initial = ''): SessionEndLogFile & { content: string } {
  const f = {
    content: initial,
    append: (l: string) => void (f.content += l),
    read: () => f.content,
    write: (c: string) => void (f.content = c),
  };
  return f;
}

suite('SessionEndLog (bw-vwjf)', () => {
  test('a record carries bead, session, time, code, signal and cause', () => {
    const file = memFile();
    const log = new SessionEndLog(file, () => Date.parse('2026-12-01T00:00:00Z'));
    log.record({ bead: 'bw-a', session: 's1', code: 137, cause: 'process-exit' });
    assert.deepStrictEqual(log.records(), [
      { bead: 'bw-a', session: 's1', at: '2026-12-01T00:00:00.000Z', code: 137, signal: 'SIGKILL', cause: 'process-exit' },
    ]);
  });

  test('records older than 14 days are pruned and recent ones kept', () => {
    let now = Date.parse('2026-12-01T00:00:00Z');
    const file = memFile();
    const log = new SessionEndLog(file, () => now);
    log.record({ bead: 'old', cause: 'stop' });
    now += 10 * DAY;
    log.record({ bead: 'mid', cause: 'stop' });
    now += 5 * DAY; // old is now 15 days, mid 5 days
    log.record({ bead: 'new', cause: 'stop' });
    assert.deepStrictEqual(log.records().map((r) => r.bead), ['mid', 'new']);
  });

  test('past the size cap the oldest records go first', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    const log = new SessionEndLog(memFile(), () => now, undefined, { days: 14, bytes: 400 });
    for (let i = 0; i < 20; i++) {
      log.record({ bead: `bw-${i}`, cause: 'stop' });
    }
    log.prune();
    const beads = log.records().map((r) => r.bead);
    assert.ok(beads.length < 20 && beads.length > 0);
    assert.strictEqual(beads[beads.length - 1], 'bw-19');
    assert.ok(Buffer.byteLength(memFileSize(log)) <= 400);
    assert.ok(MAX_BYTES > 0);
  });

  test('pruning runs at most once per interval', () => {
    let now = Date.parse('2026-12-01T00:00:00Z');
    const file = memFile();
    const log = new SessionEndLog(file, () => now);
    log.record({ bead: 'a', cause: 'stop' }); // first append prunes
    file.content += `${JSON.stringify({ bead: 'ancient', at: '2020-01-01T00:00:00.000Z', cause: 'stop' })}\n`;
    now += PRUNE_INTERVAL_MS - 1;
    log.record({ bead: 'b', cause: 'stop' });
    assert.ok(log.records().some((r) => r.bead === 'ancient'));
    now += 1;
    log.record({ bead: 'c', cause: 'stop' });
    assert.ok(!log.records().some((r) => r.bead === 'ancient'));
  });

  test('a failing file does not throw', () => {
    const warnings: string[] = [];
    const bad: SessionEndLogFile = { append: () => { throw new Error('disk full'); }, read: () => '', write: () => undefined };
    new SessionEndLog(bad, undefined, (m) => warnings.push(m)).record({ bead: 'a', cause: 'stop' });
    assert.strictEqual(warnings.length, 1);
  });
});

function memFileSize(log: SessionEndLog): string {
  return log.records().map((r) => `${JSON.stringify(r)}\n`).join('');
}

suite('SessionRegistry session-end causes (bw-vwjf)', () => {
  class T {
    constructor(readonly name: string) {}
    show() {}
    hide() {}
    sendText() {}
    dispose() {}
  }
  class W implements TerminalWindow<T> {
    terminals: T[] = [];
    close: Array<(t: T, e?: SessionExit) => void> = [];
    end: Array<(t: T, e?: SessionExit) => void> = [];
    create(o: { name: string }) {
      const t = new T(o.name);
      this.terminals.push(t);
      return t;
    }
    onDidClose(cb: (t: T, e?: SessionExit) => void) {
      this.close.push(cb);
      return { dispose() {} };
    }
    onDidEndCommand(cb: (t: T, e?: SessionExit) => void) {
      this.end.push(cb);
      return { dispose() {} };
    }
  }
  function setup() {
    const w = new W();
    const seen: Array<{ bead: string; code?: number; cause: string }> = [];
    const r = new SessionRegistry(w, () => '/repo', undefined, (e) => seen.push(e));
    return { w, r, seen };
  }

  test('stop, replace, window close and process exit are each logged once with their cause and code', async () => {
    const { w, r, seen } = setup();
    r.open('bw-a', 'c');
    await r.stop('bw-a');
    r.open('bw-b', 'c');
    r.open('bw-b', 'c'); // replaces the first terminal
    const t = w.terminals[w.terminals.length - 1];
    w.end.forEach((f) => f(t, { code: 137 }));
    w.close.forEach((f) => f(t, { code: 0 })); // already ended: not logged again
    r.open('bw-c', 'c');
    w.close.forEach((f) => f(w.terminals[w.terminals.length - 1], undefined));
    assert.deepStrictEqual(seen, [
      { bead: 'bw-a', code: undefined, cause: 'stop' },
      { bead: 'bw-b', cause: 'replace' },
      { bead: 'bw-b', code: 137, cause: 'process-exit' },
      { bead: 'bw-c', code: undefined, cause: 'window-close' },
    ]);
  });
});
