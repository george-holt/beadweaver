import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { busyWait, createFreezeProfiler, freezeProfilesDir } from '../../../metrics/freezeProfiler';

suite('freeze profiler (bw-fyuk)', () => {
  let home: string;
  setup(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-freeze-'));
  });
  teardown(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  test('AC1: a host blocked past the threshold leaves a CPU profile and a sidecar naming the window', async function () {
    this.timeout(20_000);
    const errors: string[] = [];
    const p = createFreezeProfiler({
      enabled: true,
      home,
      thresholdMs: 300,
      heartbeatMs: 50,
      build: { commit: 'abc1234', dirty: false },
      instance: { session: 'session-a', version: '0.9.1', workspace: 'z:\\beadweaver' },
      onError: (m) => void errors.push(m),
    });
    p.start();
    await new Promise((r) => setTimeout(r, 200)); // let the worker come up and a beat land
    const written = p.nextProfile();
    busyWait(1500);
    const name = await written;
    await p.stop();
    assert.deepStrictEqual(errors, []);
    const dir = freezeProfilesDir(home);
    const profile = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as { nodes: unknown[]; samples: unknown[] };
    assert.ok(profile.nodes.length > 0, 'a V8 cpuprofile');
    const sidecar = JSON.parse(fs.readFileSync(path.join(dir, name.replace(/\.cpuprofile$/, '.json')), 'utf8')) as Record<string, unknown>;
    assert.strictEqual(sidecar.workspace, 'z:\\beadweaver');
    assert.strictEqual(sidecar.session, 'session-a');
    assert.strictEqual(sidecar.commit, 'abc1234');
    assert.ok((sidecar.stalledMs as number) >= 300, `stalled ${String(sidecar.stalledMs)} ms`);
  });

  test('AC1: a host that keeps beating writes nothing, and a disabled profiler starts nothing', async () => {
    const quiet = createFreezeProfiler({ enabled: true, home, thresholdMs: 300, heartbeatMs: 50 });
    quiet.start();
    await new Promise((r) => setTimeout(r, 800));
    await quiet.stop();
    const off = createFreezeProfiler({ enabled: false, home });
    off.start();
    await off.stop();
    assert.strictEqual(fs.existsSync(freezeProfilesDir(home)), false);
  });
});
