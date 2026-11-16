/**
 * The slow-part tracing demo (bw-xyav, epic bw-drwg), driven inside the extension host by scripts/demo/run-tracing-demo.js.
 *
 * On the bench fixture (stateRig.ts: a FakeIssueBackend, the real panels, strip and trees) it
 *   1. slings a bead whose `bd update` is delayed 800 ms, with the Chrome trace file on, so the latency sample names
 *      `bd update` as its slowest phase and BW_DEMO_OUT/trace.json shows the same call;
 *   2. answers an ask whose `bd update` bd refuses (the real answerAsk command), so the failed sample carries a one-word reason code;
 *   3. samples the event loop of this host once, the way the production recorder does every five minutes.
 * Every sample goes to the scratch BEADWEAVER_HOME (never ~/.beadweaver, docs/testing.md). Fixture store, no real bd: the
 * absolute times say nothing about a real machine; the point is that the report names the call.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { BackendError } from '../../backend/types';
import { LatencySample } from '../../metrics/actionLatency';
import { createEventLoopRecorder } from '../../metrics/eventLoop';
import { configureTrace, traceAsync } from '../../metrics/trace';
import { PendingAsk } from '../../dispatch/permissionBroker';
import { answerAskCommand } from '../../views/formCommands';
import { FakeIssueBackend } from '../fakes/fakeBackend';
import { unwire, wire } from '../suite/metrics/formRig';
import { closeAll, rig, sleep, until } from '../suite/metrics/stateRig';

const OUT = process.env.BW_DEMO_OUT ?? '';
const HOME = process.env.BEADWEAVER_HOME ?? '';
/** The one delayed `bd update`. */
export const SLOW_MS = 800;

/** A backend whose label write takes SLOW_MS, the way a slow real `bd update` would; the wrapper is the one `runBd` uses. */
class SlowUpdateBackend extends FakeIssueBackend {
  async addLabel(id: string, label: string): Promise<void> {
    await traceAsync('bd update', 'bd', { args: ['update', id] }, () => sleep(SLOW_MS));
    return super.addLabel(id, label);
  }
}

const samples: LatencySample[] = [];

suite('Slow-part tracing demo (bw-xyav)', function () {
  this.timeout(5 * 60 * 1000);
  const loop = createEventLoopRecorder({ enabled: true, home: HOME });

  suiteSetup(async () => {
    assert.ok(OUT && HOME, 'BW_DEMO_OUT and BEADWEAVER_HOME must be set by scripts/demo/run-tracing-demo.js');
    fs.mkdirSync(OUT, { recursive: true });
    await sleep(4000); // activation
    loop.start();
  });

  test('Sling with a bd update delayed 800 ms: the sample names the call, the trace file shows it', async () => {
    configureTrace(path.join(OUT, 'trace.json'));
    const r = await rig({ backend: new SlowUpdateBackend() });
    try {
      await r.command('launchBead')({ id: 'bw-a' });
      await until('the Sling sample', () => r.samples.length === 1, 30000);
      const phase = r.samples[0].phases?.[0];
      assert.strictEqual(phase?.name, 'bd update', `slowest phase: ${JSON.stringify(r.samples[0].phases)}`);
      assert.ok(phase.durationMs >= SLOW_MS - 10, `bd update took ${phase.durationMs} ms`);
      samples.push(...r.samples);
    } finally {
      r.dispose();
      configureTrace(undefined);
      await closeAll();
    }
  });

  test('Answer refused by bd: the failed sample says why in one word', async () => {
    const got: LatencySample[] = [];
    const { forms } = wire(got);
    try {
      const ask: PendingAsk = { beadId: 'bw-a1', sessionId: 's', toolUseId: 't1', toolName: 'Bash', input: { command: 'ls' } };
      const run = answerAskCommand({
        latency: forms,
        pendingAsk: () => ask,
        isOpen: () => false,
        respond: async () => {
          await traceAsync('bd update', 'bd', undefined, () => Promise.reject(new BackendError('command-failed', 'bd exited with code 1')));
        },
        gone: () => undefined,
      });
      await assert.rejects(run('bw-a1'), /bd exited with code 1/);
      await until('the failed sample', () => got.length === 1, 30000);
      assert.strictEqual(got[0].outcome, 'failed');
      assert.strictEqual(got[0].reasonCode, 'command-failed');
      samples.push(...got);
    } finally {
      unwire();
    }
  });

  suiteTeardown(async () => {
    loop.sample();
    await loop.stop();
    const dir = path.join(HOME, 'metrics', 'latency');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${new Date().toISOString().slice(0, 10)}.jsonl`), samples.map((s) => JSON.stringify(s)).join('\n') + '\n');
    fs.writeFileSync(path.join(OUT, 'samples.json'), JSON.stringify(samples, null, 2));
  });
});
