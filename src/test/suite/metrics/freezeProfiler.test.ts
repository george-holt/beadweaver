import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Session } from 'inspector';
import { createFreezeProfiler, CpuProfile, FreezeProfiler, FreezeSidecar, freezeProfilesDir, pruneFreezeProfiles, summarizeProfile } from '../../../metrics/freezeProfiler';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Blocks the event loop for `ms`, in a function of its own so the profile can name it. */
function blockTheHostHere(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // spin
  }
}

/**
 * Blocks the event loop inside one native call, which no profiler started during the stall can see. `Atomics.wait` stands
 * for `spawnSync` and `readFileSync`: unit tests may not start processes.
 */
function blockInASynchronousCall(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const saved = (home: string): FreezeSidecar[] => {
  const dir = freezeProfilesDir(home);
  return fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .sort()
        .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as FreezeSidecar)
    : [];
};

suite('freeze profiler (bw-fyuk, bw-axfv)', function () {
  this.timeout(30_000);
  let home: string;
  let profiler: FreezeProfiler | undefined;
  setup(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-freeze-'));
  });
  teardown(async () => {
    await profiler?.stop();
    profiler = undefined;
    fs.rmSync(home, { recursive: true, force: true });
  });

  const fast = { thresholdMs: 300, heartbeatMs: 40, segmentMs: 5000 };

  /** Blocks under a running profiler and returns what was saved. */
  async function freeze(block: () => void, extra: { maxProfileBytes?: number } = {}): Promise<FreezeSidecar[]> {
    const errors: string[] = [];
    profiler = createFreezeProfiler({
      enabled: true,
      home,
      build: { commit: 'abc1234', dirty: false },
      instance: { session: 'session-a', version: '0.9.1', workspace: 'z:\\beadweaver' },
      onError: (m) => void errors.push(m),
      ...fast,
      ...extra,
    });
    profiler.start();
    await sleep(150);
    block();
    await sleep(150);
    await profiler.flush();
    assert.deepStrictEqual(errors, []);
    return saved(home);
  }

  test('AC1: a blocked host leaves a CPU profile and a sidecar naming the function, the length and the window', async () => {
    const [rec, ...rest] = await freeze(() => blockTheHostHere(700));
    assert.strictEqual(rest.length, 0, 'one freeze, one sidecar');
    assert.strictEqual(rec.culprit?.functionName, 'blockTheHostHere');
    assert.ok((rec.culprit?.ms ?? 0) >= 400, `culprit ms ${rec.culprit?.ms}`);
    assert.ok(rec.stalledMs >= 600, `stalled ${rec.stalledMs} ms`);
    assert.strictEqual(rec.workspace, 'z:\\beadweaver');
    assert.strictEqual(rec.session, 'session-a');
    assert.strictEqual(rec.commit, 'abc1234');
    const profile = JSON.parse(fs.readFileSync(path.join(freezeProfilesDir(home), rec.profile as string), 'utf8')) as CpuProfile;
    assert.ok(profile.nodes.length > 0, 'a V8 cpuprofile');
  });

  // bw-dcgzy: an in-process session answers `post` before it returns, so a slow Profiler.stop (GitHub CI under coverage:
  // seconds) blocks the loop itself. That time is the profiler's own and must not be recorded as a second freeze.
  test('the time the profiler takes to close a segment is not recorded as another freeze', async () => {
    const empty: CpuProfile = { nodes: [], startTime: 0, endTime: 0 };
    let stops = 0;
    const slow = {
      connect: () => undefined,
      disconnect: () => undefined,
      post: (method: string, ...rest: unknown[]) => {
        if (method === 'Profiler.stop') {
          stops++;
          blockTheHostHere(450);
        }
        (rest[rest.length - 1] as (err: Error | null, result?: unknown) => void)(null, { profile: empty });
      },
    } as unknown as Session;
    profiler = createFreezeProfiler({ enabled: true, home, openSession: () => slow, ...fast });
    profiler.start();
    await sleep(100);
    blockTheHostHere(500);
    await sleep(700);
    await profiler.flush();
    assert.strictEqual(saved(home).length, 1, 'the one freeze the host had');
    assert.strictEqual(stops, 1, 'and no segment closed for the profiler\'s own time');
  });

  test('AC1: a freeze inside one synchronous call names the function that made it', async () => {
    const [rec] = await freeze(() => blockInASynchronousCall(1500));
    assert.strictEqual(rec.culprit?.functionName, 'blockInASynchronousCall');
    assert.ok((rec.culprit?.ms ?? 0) >= 1000, `culprit ms ${rec.culprit?.ms}`);
  });

  test('AC1: a calm host leaves nothing', async () => {
    assert.deepStrictEqual(await freeze(() => undefined), []);
  });

  test('AC1: the culprit is our function above a builtin leaf, and work before the stall is not blamed', () => {
    const frame = (functionName: string, url: string, lineNumber: number) => ({ functionName, url, lineNumber });
    const profile: CpuProfile = {
      startTime: 0,
      endTime: 10_000,
      nodes: [
        { id: 1, callFrame: frame('(root)', '', -1), children: [2, 4] },
        { id: 2, callFrame: frame('mergeCommit', 'file:///x/dist/extension.js', 41), children: [3] },
        { id: 3, callFrame: frame('spawnSync', 'node:child_process', 10) },
        { id: 4, callFrame: frame('earlierWork', 'file:///x/dist/extension.js', 7) },
      ],
      samples: [4, 4, 4, 4, 4, 3, 3, 3],
      timeDeltas: [0, 1000, 1000, 1000, 1000, 3000, 1500, 1000],
    };
    assert.strictEqual(summarizeProfile(profile).culprit?.functionName, 'earlierWork');
    const s = summarizeProfile(profile, undefined, 4);
    assert.strictEqual(s.topSelf?.functionName, 'spawnSync');
    assert.strictEqual(s.culprit?.functionName, 'mergeCommit');
    assert.strictEqual(s.culprit?.line, 42);
  });

  test('AC2: a disabled profiler (test host, dev window) writes nothing', async () => {
    profiler = createFreezeProfiler({ enabled: false, home, ...fast });
    profiler.start();
    blockTheHostHere(400);
    await sleep(100);
    await profiler.stop();
    assert.strictEqual(fs.existsSync(path.join(home, 'metrics')), false);
  });

  test('AC2: BEADWEAVER_FREEZE_PROFILE=0 turns an enabled profiler off', async () => {
    const before = process.env.BEADWEAVER_FREEZE_PROFILE;
    process.env.BEADWEAVER_FREEZE_PROFILE = '0';
    try {
      profiler = createFreezeProfiler({ enabled: true, home, ...fast });
      profiler.start();
      blockTheHostHere(400);
      await sleep(100);
      await profiler.stop();
      assert.strictEqual(fs.existsSync(path.join(home, 'metrics')), false);
    } finally {
      if (before === undefined) {
        delete process.env.BEADWEAVER_FREEZE_PROFILE;
      } else {
        process.env.BEADWEAVER_FREEZE_PROFILE = before;
      }
    }
  });

  test('AC2: the directory never holds more than the freeze or byte cap, oldest first out, both files together', async () => {
    const dir = freezeProfilesDir(home);
    fs.mkdirSync(dir, { recursive: true });
    for (const day of ['01', '02', '03', '04']) {
      fs.writeFileSync(path.join(dir, `2026-12-${day}.json`), 'x'.repeat(50));
      fs.writeFileSync(path.join(dir, `2026-12-${day}.cpuprofile`), 'x'.repeat(50));
    }
    const days = (): string[] => [...new Set(fs.readdirSync(dir).map((f) => f.slice(8, 10)))].sort();
    await pruneFreezeProfiles(dir, 3, 1000);
    assert.deepStrictEqual(days(), ['02', '03', '04']);
    await pruneFreezeProfiles(dir, 10, 250);
    assert.deepStrictEqual(days(), ['03', '04']);
    assert.strictEqual(fs.readdirSync(dir).length, 4);
  });

  test('AC2: a profile over the cap is not written and the sidecar is kept', async () => {
    const [rec] = await freeze(() => blockTheHostHere(600), { maxProfileBytes: 100 });
    assert.strictEqual(rec.profile, undefined);
    assert.deepStrictEqual(
      fs.readdirSync(freezeProfilesDir(home)).filter((f) => f.endsWith('.cpuprofile')),
      []
    );
    // Once the spin loop is hot, V8 may inline it into its caller: the test file is the culprit either way.
    assert.ok(rec.culprit?.url.includes('freezeProfiler.test'), `culprit ${rec.culprit?.url}`);
  });
});
