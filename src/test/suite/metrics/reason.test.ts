import * as assert from 'assert';
import { BackendError } from '../../../backend/types';
import { CityNotConfiguredError } from '../../../backend/cityStore';
import { BranchCheckedOutError } from '../../../dispatch/branchCheckout';
import { CleanupTerminalError } from '../../../dispatch/conventions';
import { ActionLatency, type LatencySample } from '../../../metrics/actionLatency';
import { reasonOf } from '../../../metrics/reason';
import { memorySpans, setSpanValidation, startTracing, stopTracing, endSpan, startSpan, validateSpan } from '../../../metrics/tracing';
import { traceAsync } from '../../../metrics/trace';

suite('reasonOf (bw-xydt)', () => {
  test('AC1 reasonOf: a BackendError gives its kind', () => {
    assert.strictEqual(reasonOf(new BackendError('command-failed', 'bd exited 1')), 'command-failed');
    assert.strictEqual(reasonOf(new BackendError('bd-missing', 'no bd')), 'bd-missing');
  });

  test('AC1 reasonOf: an execFile error gives its code, or exit-<n> for a non-zero exit', () => {
    assert.strictEqual(reasonOf(Object.assign(new Error('spawn bd ENOENT'), { code: 'ENOENT' })), 'ENOENT');
    assert.strictEqual(reasonOf(Object.assign(new Error('Command failed'), { code: 2 })), 'exit-2');
  });

  test('AC1 reasonOf: the three typed errors carry a readonly code; anything else is unknown', () => {
    assert.strictEqual(reasonOf(new CityNotConfiguredError('x')), 'city-not-configured');
    assert.strictEqual(reasonOf(new BranchCheckedOutError('bead/bw-a', 'Z:/repo')), 'branch-checked-out');
    assert.strictEqual(reasonOf(new CleanupTerminalError('x')), 'cleanup-terminal');
    assert.strictEqual(reasonOf(new Error('plain')), 'unknown');
    assert.strictEqual(reasonOf('a string'), 'unknown');
    assert.strictEqual(reasonOf(undefined), 'unknown');
  });
});

suite('span validation (bw-xydt)', () => {
  teardown(() => stopTracing());

  test('AC2 span validation: a failed span with no error.type throws in strict mode and only warns in warn mode', () => {
    setSpanValidation('warn'); // the test host runs strict; this span is deliberately invalid and is validated by hand below
    startTracing({ memory: true });
    const span = startSpan('bare', 'c', undefined, 'sync');
    span.setStatus({ code: 2, message: 'failed' });
    span.end();
    setSpanValidation('strict');
    const bare = memorySpans().find((s) => s.name === 'bare')!;
    const warned: string[] = [];
    assert.throws(() => validateSpan(bare, 'strict', (m) => warned.push(m)), /error\.type/);
    validateSpan(bare, 'warn', (m) => warned.push(m));
    validateSpan(bare, 'warn', (m) => warned.push(m));
    assert.strictEqual(warned.length, 1, 'warn mode warns once per span name');
  });

  test('AC2 span validation: a span failed through endSpan carries error.type from reasonOf', () => {
    startTracing({ memory: true });
    const span = startSpan('typed', 'c', undefined, 'sync');
    endSpan(span, undefined, new BackendError('unreachable', 'down'));
    const typed = memorySpans().find((s) => s.name === 'typed')!;
    assert.strictEqual(typed.attributes['error.type'], 'unreachable');
    validateSpan(typed, 'strict', () => undefined);
  });

  test('AC2 span validation: traceAsync of an ENOENT failure records ENOENT', async () => {
    startTracing({ memory: true });
    await assert.rejects(traceAsync('spawn', 'bd', undefined, () => Promise.reject(Object.assign(new Error('x'), { code: 'ENOENT' }))));
    assert.strictEqual(memorySpans().find((s) => s.name === 'spawn')!.attributes['error.type'], 'ENOENT');
  });
});

suite('latency reason code (bw-xydt)', () => {
  const rig = () => {
    const samples: LatencySample[] = [];
    const latency = new ActionLatency({ sink: { append: (s) => void samples.push(s), flush: async () => undefined }, build: { commit: 'c', dirty: false } });
    return { latency, samples };
  };

  test('AC3 latency reason code: a failed sample carries reasonCode beside the free-text reason', () => {
    const r = rig();
    r.latency.begin({ action: 'a', views: [] }).fail('bd exited with code 1', new BackendError('command-failed', 'bd exited with code 1'));
    assert.strictEqual(r.samples[0].reason, 'bd exited with code 1');
    assert.strictEqual(r.samples[0].reasonCode, 'command-failed');
    assert.ok(JSON.stringify(r.samples[0]).includes('"reasonCode":"command-failed"'));
  });

  test('AC3 latency reason code: a failure with only a message is unknown; an ok sample has none', () => {
    const r = rig();
    r.latency.begin({ action: 'a', views: [] }).fail('shown message');
    assert.strictEqual(r.samples[0].reasonCode, 'unknown');
    r.latency.begin({ action: 'b', views: [] }).abandon('superseded');
    assert.strictEqual(r.samples[1].reasonCode, undefined);
  });
});
