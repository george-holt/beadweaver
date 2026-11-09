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
