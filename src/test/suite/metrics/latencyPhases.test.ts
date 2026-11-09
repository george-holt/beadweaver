import * as assert from 'assert';
import { traceAsync } from '../../../metrics/trace';
import { isRecording, retainedSpanCount } from '../../../metrics/tracing';
import { configureTrace } from '../../../metrics/trace';
import { FakeIssueBackend } from '../../fakes/fakeBackend';
import { closeAll, rig, sleep, until } from './stateRig';

/**
 * bw-thum (epic bw-drwg): a latency sample carries the calls under it as phases. The rig's backend takes 300 ms over its
 * `bd update`, the way a slow real one would; the wrapper is the one `runBd` uses (`traceAsync` with a `bd <verb>` name).
 */
class SlowUpdateBackend extends FakeIssueBackend {
  async addLabel(id: string, label: string): Promise<void> {
    await traceAsync('bd update', 'bd', { args: ['update', id] }, () => sleep(300));
    return super.addLabel(id, label);
  }
}

suite('latency phases (bw-thum)', function () {
  this.timeout(120000);
  let r: Awaited<ReturnType<typeof rig>> | undefined;
  teardown(async () => {
    r?.dispose();
    r = undefined;
    configureTrace(undefined);
    await closeAll();
  });

  test('AC1: a Sling whose bd update takes 300 ms records a "bd update" phase of at least 300 ms, with the sample traceId', async () => {
    r = await rig({ backend: new SlowUpdateBackend() });
    await r.command('launchBead')({ id: 'bw-a' });
    await until('the sling sample', () => r!.samples.length === 1);
    const s = r.samples[0];
    assert.ok(s.traceId && /^[0-9a-f]{32}$/.test(s.traceId), `traceId: ${s.traceId}`);
    const phase = s.phases?.find((p) => p.name === 'bd update');
    assert.ok(phase, `phases: ${JSON.stringify(s.phases)}`);
    assert.ok(phase.durationMs >= 290, `bd update took ${phase.durationMs} ms`);
    assert.strictEqual(phase.via, undefined, 'attributed by async context, not by time overlap');
    assert.strictEqual(phase.result, 'ok');
    assert.ok(phase.startMs >= 0 && phase.startMs < s.elapsedMs);
    const durations = s.phases!.map((p) => p.durationMs);
    assert.deepStrictEqual(durations, [...durations].sort((a, b) => b - a), 'longest first');
    assert.ok(s.phases!.length <= 20);
  });

  test('AC2: a refresh started while the sample is open is one of its phases, marked via refresh', async () => {
    r = await rig({ backend: new SlowUpdateBackend() });
    const done = r.command('launchBead')({ id: 'bw-a' });
    await until('the sample to open', () => r!.recorder.openCount === 1);
    await sleep(50);
    await r.store.refresh('watcher'); // started outside the command's async context, as the file watcher's is
    await done;
    await until('the sling sample', () => r!.samples.length === 1);
    const refresh = r.samples[0].phases?.find((p) => p.name === 'refresh' && p.via === 'refresh');
    assert.ok(refresh, `phases: ${JSON.stringify(r.samples[0].phases)}`);
    assert.ok(refresh.startMs >= 40);
  });

  test('AC3: once the sample has closed, with the trace file off, nothing is retained and no span is made', async () => {
    r = await rig({ backend: new SlowUpdateBackend() });
    await r.command('launchBead')({ id: 'bw-a' });
    await until('the sling sample', () => r!.samples.length === 1 && r!.recorder.openCount === 0);
    assert.strictEqual(retainedSpanCount(), 0);
    assert.strictEqual(isRecording(), false);
    await r.store.refresh('idle');
    assert.strictEqual(retainedSpanCount(), 0, 'a refresh with no sample open is dropped');
  });
});
