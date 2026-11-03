import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { configureTrace, isTracing, traceAsync, traceInstant, traceSync, TraceEvent } from '../../../metrics/trace';

const collect = (): TraceEvent[] => {
  const events: TraceEvent[] = [];
  configureTrace({ write: (e) => events.push(e) });
  return events;
};

suite('trace (bw-dkuz)', () => {
  teardown(() => configureTrace(undefined));

  test('disabled: no file is written, no event is built, and the function still runs', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-trace-'));
    const file = path.join(dir, 'trace.json');
    configureTrace(undefined);
    assert.strictEqual(isTracing(), false);
    traceInstant('x', 'c');
    assert.strictEqual(traceSync('s', 'c', undefined, () => 7), 7);
    assert.strictEqual(await traceAsync('a', 'c', undefined, async () => 8), 8);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
    assert.strictEqual(fs.existsSync(file), false);
  });

  test('disabled: the sink is never touched', async () => {
    let writes = 0;
    configureTrace({ write: () => writes++ });
    configureTrace(undefined);
    await traceAsync('a', 'c', undefined, async () => 1);
    traceSync('s', 'c', undefined, () => 1);
    assert.strictEqual(writes, 0);
  });

  test('overlapping async spans have distinct ids and interleave begin/end, not nesting', async () => {
    const events = collect();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const first = traceAsync('bd list', 'bd', { args: ['list'] }, () => gate);
    const second = traceAsync('bd show', 'bd', { args: ['show'] }, () => gate);
    release();
    await Promise.all([first, second]);
    const begins = events.filter((e) => e.ph === 'b');
    const ends = events.filter((e) => e.ph === 'e');
    assert.strictEqual(begins.length, 2);
    assert.notStrictEqual(begins[0].id, begins[1].id);
    // Both began before either ended: they overlap.
    assert.deepStrictEqual(events.map((e) => e.ph), ['b', 'b', 'e', 'e']);
    assert.deepStrictEqual(ends.map((e) => e.id).sort(), begins.map((e) => e.id).sort());
    assert.deepStrictEqual(begins[0].args, { args: ['list'] });
  });

  test('a rejected async span still ends, with the error, and rethrows', async () => {
    const events = collect();
    await assert.rejects(traceAsync('a', 'c', undefined, () => Promise.reject(new Error('boom'))), /boom/);
    assert.deepStrictEqual(events.map((e) => e.ph), ['b', 'e']);
    assert.deepStrictEqual(events[1].args, { error: 'boom' });
  });

  test('sync spans are complete events with a duration; instants carry args', () => {
    const events = collect();
    traceInstant('trigger', 'trigger', { why: 'file' });
    traceSync('derive', 'state', undefined, () => undefined);
    assert.strictEqual(events[0].ph, 'i');
    assert.deepStrictEqual(events[0].args, { why: 'file' });
    assert.strictEqual(events[1].ph, 'X');
    assert.ok((events[1].dur ?? -1) >= 0);
  });

  test('file sink writes a JSON array Perfetto can load once terminated', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-trace-'));
    const file = path.join(dir, 'trace.json');
    configureTrace(file);
    traceInstant('hello', 'c');
    configureTrace(undefined);
    const text = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(`${text.replace(/,\s*$/, '')}]`) as TraceEvent[];
    assert.strictEqual(parsed[0].name, 'hello');
  });

  test('an unwritable path leaves tracing off instead of throwing', () => {
    configureTrace(path.join(os.tmpdir(), 'bw-no-such-dir-xyz', 'a', 'trace.json'));
    assert.strictEqual(isTracing(), false);
  });
});
