import * as assert from 'assert';
import {
  ActivityAction,
  parseActivity,
  RECENT_ACTIONS,
  SessionActivityClock,
  SessionActivityFs,
  SessionActivityWatcher,
} from '../../dispatch/sessionActivity';
import { DispatchPrefs, DispatchSnapshot, deriveDispatch } from '../../dispatch/model/dispatch';
import { bead, NOW } from './dispatch/model/fixture';

// Local-time constructors, matching views/sessionOutput.test.ts, so the expected ms figures are
// stable regardless of the machine's timezone.
const at = (h: number, m: number, s = 0) => new Date(2026, 9, 9, h, m, s);
const stamp = (d: Date) => d.toISOString();
const assistant = (d: Date, block: object) => ({ type: 'assistant', timestamp: stamp(d), message: { role: 'assistant', content: [block] } });
const user = (d: Date, content: unknown) => ({ type: 'user', timestamp: stamp(d), message: { role: 'user', content } });
const toolUse = (d: Date, id: string, name: string, input: object) => assistant(d, { type: 'tool_use', id, name, input });
const toolResult = (d: Date, id: string, content: string) => user(d, [{ type: 'tool_result', tool_use_id: id, content }]);
const jsonl = (...rows: object[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';

suite('sessionActivity (bw-jzjz.1)', () => {
  test('from fixture transcript lines, returns the latest verb+target and last output time', () => {
    const text = jsonl(
      toolUse(at(10, 0, 0), 't1', 'Read', { file_path: 'a.ts' }),
      toolResult(at(10, 0, 1), 't1', 'ok'),
      toolUse(at(10, 0, 2), 't2', 'Edit', { file_path: 'b.ts' }),
      toolResult(at(10, 0, 5), 't2', 'done'),
    );
    assert.deepStrictEqual(parseActivity(text), {
      latestAction: { verb: 'Editing', target: 'b.ts' },
      recentActions: [
        { verb: 'Editing', target: 'b.ts' },
        { verb: 'Reading', target: 'a.ts' },
      ],
      lastOutputAt: at(10, 0, 5).getTime(),
    });
  });

  test(`keeps the last ${RECENT_ACTIONS} tool calls, newest first, the newest being latestAction (bw-hgdz)`, () => {
    const text = jsonl(
      toolUse(at(10, 0, 0), 't1', 'Read', { file_path: 'a.ts' }),
      toolUse(at(10, 0, 1), 't2', 'Grep', { pattern: 'b' }),
      toolUse(at(10, 0, 2), 't3', 'Edit', { file_path: 'c.ts' }),
      toolUse(at(10, 0, 3), 't4', 'Bash', { command: 'npm test' }),
    );
    const a = parseActivity(text);
    assert.strictEqual(RECENT_ACTIONS, 3);
    assert.deepStrictEqual(a.recentActions, [
      { verb: 'Running', target: 'npm test' },
      { verb: 'Editing', target: 'c.ts' },
      { verb: 'Searching', target: 'b' },
    ]);
    assert.deepStrictEqual(a.latestAction, a.recentActions![0]);
  });

  test('a partial last line is ignored', () => {
    const good = jsonl(toolUse(at(10, 0, 0), 't1', 'Bash', { command: 'npm test' }));
    assert.deepStrictEqual(parseActivity(good + '{"type":"assis'), parseActivity(good));
  });

  test('text with no tool call sets lastOutputAt but no action', () => {
    const text = jsonl(assistant(at(10, 0, 0), { type: 'text', text: 'Checking the premise.' }));
    assert.deepStrictEqual(parseActivity(text), { lastOutputAt: at(10, 0, 0).getTime() });
  });

  test('an unrecognised tool keeps its own name as the verb; a known one reads as its plain-English verb', () => {
    const known = jsonl(toolUse(at(10, 0, 0), 't1', 'Grep', { pattern: 'TODO' }));
    assert.deepStrictEqual(parseActivity(known).latestAction, { verb: 'Searching', target: 'TODO' });
    const unknown = jsonl(toolUse(at(10, 0, 0), 't1', 'WebSearch', { query: 'x' }));
    const action: ActivityAction | undefined = parseActivity(unknown).latestAction;
    assert.deepStrictEqual(action, { verb: 'WebSearch', target: 'x' });
  });

  test('empty text has neither field', () => {
    assert.deepStrictEqual(parseActivity(''), {});
  });
});

/** A fake fs + clock (StallMonitor's injection pattern): watchFile/unwatchFile track listeners by path,
 * setTimeout/clearTimeout queue handles the test fires by hand -- nothing here touches a real file or timer. */
function fakeFsClock() {
  const files = new Map<string, string>();
  const watchers = new Map<string, () => void>();
  const timers = new Map<number, () => void>();
  let nextId = 1;
  const fs: SessionActivityFs = {
    readFileSync: (p) => {
      const v = files.get(p);
      if (v === undefined) {
        throw new Error(`no such file: ${p}`);
      }
      return v;
    },
    watchFile: (p, cb) => watchers.set(p, cb),
    unwatchFile: (p) => watchers.delete(p),
  };
  const clock: SessionActivityClock = {
    setTimeout: (fn) => {
      const id = nextId++;
      timers.set(id, fn);
      return id;
    },
    clearTimeout: (h) => timers.delete(h as number),
  };
  return {
    fs,
    clock,
    setFile: (p: string, text: string) => files.set(p, text),
    trigger: (p: string) => watchers.get(p)?.(),
    isWatched: (p: string) => watchers.has(p),
    pendingTimers: () => timers.size,
    fireTimers: () => {
      const due = [...timers.values()];
      timers.clear();
      due.forEach((fn) => fn());
    },
  };
}

suite('sessionActivity watcher (bw-jzjz.1)', () => {
  test('with injected fs and clock, a live bead is watched and a non-live one unwatched', () => {
    const h = fakeFsClock();
    h.setFile('/t/a.jsonl', jsonl(toolUse(at(10, 0, 0), 't1', 'Bash', { command: 'ls' })));
    const w = new SessionActivityWatcher(h.fs, h.clock);

    w.sync(new Map([['bw-a', '/t/a.jsonl']]));
    assert.ok(h.isWatched('/t/a.jsonl'), 'watched once live');
    assert.deepStrictEqual(w.snapshot().get('bw-a'), {
      latestAction: { verb: 'Running', target: 'ls' },
      recentActions: [{ verb: 'Running', target: 'ls' }],
      lastOutputAt: at(10, 0, 0).getTime(),
    });

    w.sync(new Map());
    assert.ok(!h.isWatched('/t/a.jsonl'), 'unwatched once no longer live');
    assert.strictEqual(w.snapshot().get('bw-a'), undefined, 'its activity is dropped too');
  });

  test('a burst of updates yields at most one per 1.5s, carrying the latest', () => {
    const h = fakeFsClock();
    h.setFile('/t/b.jsonl', jsonl(toolUse(at(10, 0, 0), 't1', 'Read', { file_path: 'a.ts' })));
    const w = new SessionActivityWatcher(h.fs, h.clock);
    let fired = 0;
    w.onDidChange(() => fired++);

    w.sync(new Map([['bw-b', '/t/b.jsonl']]));
    assert.strictEqual(fired, 1, 'the initial read on start fires once');

    h.setFile('/t/b.jsonl', jsonl(toolUse(at(10, 0, 0), 't1', 'Read', { file_path: 'a.ts' }), toolUse(at(10, 0, 1), 't2', 'Edit', { file_path: 'b.ts' })));
    h.trigger('/t/b.jsonl');
    h.setFile(
      '/t/b.jsonl',
      jsonl(
        toolUse(at(10, 0, 0), 't1', 'Read', { file_path: 'a.ts' }),
        toolUse(at(10, 0, 1), 't2', 'Edit', { file_path: 'b.ts' }),
        toolUse(at(10, 0, 2), 't3', 'Bash', { command: 'npm test' }),
      ),
    );
    h.trigger('/t/b.jsonl');
    h.trigger('/t/b.jsonl');
    assert.strictEqual(h.pendingTimers(), 1, 'the burst coalesces to one pending read');
    assert.strictEqual(fired, 1, 'no read has fired for the burst yet');

    h.fireTimers();
    assert.strictEqual(fired, 2, 'exactly one more read fired for the whole burst');
    assert.deepStrictEqual(w.snapshot().get('bw-b')?.latestAction, { verb: 'Running', target: 'npm test' }, 'the latest write, not the first trigger, wins');
  });
});

suite('dispatch model: session activity tail (bw-jzjz.1)', () => {
  const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 4, gateLabels: [], staleAfterDays: 5 };
  const live = bead('bw-live', { status: 'in_progress', labels: ['dispatch-running'] });
  const manual = bead('bw-manual', { status: 'in_progress', labels: ['dispatch-human'] });
  const noTranscript = bead('bw-none', { status: 'in_progress', labels: ['dispatch-running'] });
  const snapshot: DispatchSnapshot = {
    issues: [live, manual, noTranscript],
    liveSessions: new Set(['bw-live', 'bw-none']),
    sessionActivity: new Map([
      [
        'bw-live',
        {
          latestAction: { verb: 'Editing', target: 'a.ts' },
          recentActions: [
            { verb: 'Editing', target: 'a.ts' },
            { verb: 'Reading', target: 'b.ts' },
          ],
          lastOutputAt: 123,
        },
      ],
    ]),
    now: NOW,
  };
  const model = deriveDispatch(snapshot, PREFS);
  const item = (id: string) => {
    const found = model.items.find((i) => i.id === id);
    assert.ok(found, `no item ${id}`);
    return found;
  };

  test('a live dispatched item carries the activity fields', () => {
    assert.strictEqual(item('bw-live').state, 'in-session');
    assert.deepStrictEqual(item('bw-live').latestAction, { verb: 'Editing', target: 'a.ts' });
    assert.strictEqual(item('bw-live').lastOutputAt, 123);
  });

  test('a live dispatched item carries its recent actions, newest first (bw-hgdz)', () => {
    assert.deepStrictEqual(item('bw-live').recentActions, [
      { verb: 'Editing', target: 'a.ts' },
      { verb: 'Reading', target: 'b.ts' },
    ]);
  });

  test('a manual bead or one without a transcript has none', () => {
    assert.strictEqual(item('bw-manual').state, 'yours');
    assert.strictEqual(item('bw-manual').recentActions, undefined);
    assert.strictEqual(item('bw-manual').latestAction, undefined);
    assert.strictEqual(item('bw-manual').lastOutputAt, undefined);

    assert.strictEqual(item('bw-none').state, 'in-session');
    assert.strictEqual(item('bw-none').latestAction, undefined);
    assert.strictEqual(item('bw-none').lastOutputAt, undefined);
  });
});
