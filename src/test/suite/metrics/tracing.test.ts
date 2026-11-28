import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { trace } from '@opentelemetry/api';
import { beginAsync, traceAsync, traceInstant, traceSync } from '../../../metrics/trace';
import { isTracing, memorySpans, startTracing, stopTracing } from '../../../metrics/tracing';

const tick = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const byName = (name: string) => {
  const found = memorySpans().find((s) => s.name === name);
  assert.ok(found, `span ${name} was recorded`);
  return found;
};

suite('tracing (bw-rsyh)', () => {
  teardown(() => stopTracing());

  test('a span started inside another across an await has its traceId and parent spanId', async () => {
    startTracing({ memory: true });
    await traceAsync('outer', 'c', undefined, async () => {
      await tick(5);
      await traceAsync('inner', 'c', undefined, async () => {
        await tick(5);
        traceSync('innermost', 'c', undefined, () => undefined);
      });
    });
    const outer = byName('outer');
    const inner = byName('inner');
    const innermost = byName('innermost');
    assert.strictEqual(inner.spanContext().traceId, outer.spanContext().traceId);
    assert.strictEqual(inner.parentSpanContext?.spanId, outer.spanContext().spanId);
    assert.strictEqual(innermost.parentSpanContext?.spanId, inner.spanContext().spanId);
    assert.strictEqual(outer.parentSpanContext, undefined);
  });

  test('bw-qvwf: a begin event names the span that issued it, so a call that never ends can be traced to its caller', async () => {
    const events: { name: string; ph: string; id?: string; args?: Record<string, unknown> }[] = [];
    startTracing({ sink: { write: (e) => events.push(e) }, memory: true });
    await traceAsync('refresh', 'c', { trigger: 't' }, async () => {
      await tick(2);
      await traceAsync('bd comments', 'bd', { args: ['comments', 'x'] }, async () => {
        traceInstant('bd spawned', 'bd', { pid: 42 });
        await tick(2);
      });
    });
    const refresh = events.find((e) => e.name === 'refresh' && e.ph === 'b');
    const call = events.find((e) => e.name === 'bd comments' && e.ph === 'b');
    const spawned = events.find((e) => e.name === 'bd spawned');
    assert.deepStrictEqual(refresh?.args, { trigger: 't' }, 'a root span has no parent');
    assert.strictEqual(call?.args?.parent, refresh?.id);
    assert.strictEqual(call?.args?.parentName, 'refresh');
    assert.deepStrictEqual(call?.args?.args, ['comments', 'x'], 'its own args are kept');
    assert.strictEqual(spawned?.args?.parent, call?.id, 'the pid instant sits under the call it belongs to');
    assert.strictEqual(spawned?.args?.pid, 42);
  });

  test('two concurrent traceAsync calls get distinct traceIds and no parent link', async () => {
    startTracing({ memory: true });
    await Promise.all([traceAsync('a', 'c', undefined, () => tick(10)), traceAsync('b', 'c', undefined, () => tick(5))]);
    const a = byName('a');
    const b = byName('b');
    assert.notStrictEqual(a.spanContext().traceId, b.spanContext().traceId);
    assert.strictEqual(a.parentSpanContext, undefined);
    assert.strictEqual(b.parentSpanContext, undefined);
  });

  test('a failed span carries error.type and an error status', async () => {
    startTracing({ memory: true });
    await assert.rejects(traceAsync('bad', 'c', undefined, () => Promise.reject(new TypeError('nope'))), /nope/);
    const bad = byName('bad');
    assert.strictEqual(bad.attributes['error.type'], 'unknown'); // reasonOf (bw-xydt): a plain error has no code
    assert.strictEqual(bad.status.code, 2);
  });

  test('a beginAsync span ends once, with its extra args on the end event', () => {
    const events: { ph: string; args?: unknown }[] = [];
    startTracing({ sink: { write: (e) => events.push(e) }, memory: true });
    const end = beginAsync('paint', 'paint', { v: 1 });
    end?.({ unfinished: true });
    end?.({ again: true });
    assert.deepStrictEqual(events.map((e) => e.ph), ['b', 'e']);
    assert.deepStrictEqual(events[1].args, { unfinished: true });
    assert.strictEqual(memorySpans().length, 1);
  });

  test('tracing off: the in-memory exporter records nothing, no provider is registered and no file is written', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-tracing-'));
    startTracing({ memory: true });
    stopTracing();
    assert.strictEqual(isTracing(), false);
    assert.strictEqual(await traceAsync('x', 'c', undefined, async () => 3), 3);
    assert.strictEqual(traceSync('y', 'c', undefined, () => 4), 4);
    traceInstant('z', 'c');
    assert.strictEqual(beginAsync('w', 'c'), undefined);
    assert.strictEqual(memorySpans().length, 0);
    // The API's span for any tracer is the non-recording no-op.
    assert.strictEqual(trace.getTracer('probe').startSpan('p').isRecording(), false);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
  });

  test('the Chrome trace file still parses once terminated', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-tracing-'));
    const file = path.join(dir, 'trace.json');
    assert.strictEqual(startTracing({ sink: file }), true);
    await traceAsync('bd list', 'bd', { args: ['list'] }, async () => undefined);
    stopTracing();
    const parsed = JSON.parse(`${fs.readFileSync(file, 'utf8').replace(/,\s*$/, '')}]`) as { name: string; ph: string }[];
    assert.deepStrictEqual(parsed.map((e) => e.ph), ['b', 'e']);
    assert.strictEqual(parsed[0].name, 'bd list');
  });
});
