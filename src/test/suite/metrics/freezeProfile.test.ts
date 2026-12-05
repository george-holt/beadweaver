import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createFreezeProfiler, FreezeProfiler, FreezeRecord, freezeProfileDir, pruneFreezeProfiles, summarizeProfile, CpuProfile } from '../../../metrics/freezeProfile';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Blocks the event loop for `ms`, in a function of its own so the profile can name it. */
function blockTheHostHere(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // spin
  }
}

const saved = (home: string): FreezeRecord[] => {
  const dir = freezeProfileDir(home);
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort().map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as FreezeRecord) : [];
};

suite('freeze profiles (bw-axfv)', () => {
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

  const fast = { freezeMs: 300, heartbeatMs: 40, segmentMs: 5000 };

  test('AC1: a blocked host leaves a profile whose top Beadweaver function is the one that blocked', async () => {
    profiler = createFreezeProfiler({ enabled: true, home, ...fast });
    profiler.start();
    await sleep(100);
    blockTheHostHere(700);
    await sleep(250);
    await profiler.flush();
    const [rec, ...rest] = saved(home);
    assert.strictEqual(rest.length, 0, 'one freeze, one file');
    assert.ok(rec.freezeMs >= 600, `freeze length ${rec.freezeMs}`);
    assert.strictEqual(rec.culprit?.functionName, 'blockTheHostHere');
    assert.ok((rec.culprit?.ms ?? 0) >= 400, `culprit ms ${rec.culprit?.ms}`);
    assert.ok(rec.profile && rec.profile.nodes.length > 0, 'the V8 profile is kept');
  });

  test('AC1: a calm host leaves nothing', async () => {
    profiler = createFreezeProfiler({ enabled: true, home, ...fast });
    profiler.start();
    await sleep(400);
    await profiler.flush();
    assert.deepStrictEqual(saved(home), []);
  });

  test('AC1: the culprit is our function above a builtin leaf, not the builtin', () => {
    const profile: CpuProfile = {
      startTime: 0,
      endTime: 10000,
      nodes: [
        { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 }, children: [2] },
        { id: 2, callFrame: { functionName: 'mergeCommit', url: 'file:///x/dist/extension.js', lineNumber: 41 }, children: [3] },
        { id: 3, callFrame: { functionName: 'spawnSync', url: 'node:child_process', lineNumber: 10 } },
      ],
      samples: [3, 3, 3],
      timeDeltas: [0, 1000, 1000],
    };
    const s = summarizeProfile(profile);
    assert.strictEqual(s.topSelf?.functionName, 'spawnSync');
    assert.strictEqual(s.culprit?.functionName, 'mergeCommit');
    assert.strictEqual(s.culprit?.line, 42);
  });

  test('AC2: a disabled profiler (test host, dev window) opens no session and writes nothing', async () => {
    let connected = false;
    const p = createFreezeProfiler({
      enabled: false,
      home,
      session: { connect: () => void (connected = true), disconnect: () => undefined, post: () => undefined },
      ...fast,
    });
    p.start();
    blockTheHostHere(400);
    await sleep(100);
    await p.stop();
    assert.strictEqual(connected, false);
    assert.strictEqual(fs.existsSync(path.join(home, 'metrics')), false);
  });

  test('AC2: BEADWEAVER_FREEZE_PROFILE=0 turns an enabled profiler off', async () => {
    const before = process.env.BEADWEAVER_FREEZE_PROFILE;
    process.env.BEADWEAVER_FREEZE_PROFILE = '0';
    try {
      const p = createFreezeProfiler({ enabled: true, home, ...fast });
      p.start();
      blockTheHostHere(400);
      await sleep(100);
      await p.stop();
      assert.strictEqual(fs.existsSync(path.join(home, 'metrics')), false);
    } finally {
      if (before === undefined) {
        delete process.env.BEADWEAVER_FREEZE_PROFILE;
      } else {
        process.env.BEADWEAVER_FREEZE_PROFILE = before;
      }
    }
  });

  test('AC2: the directory never holds more than the file or byte cap, oldest first out', async () => {
    const dir = freezeProfileDir(home);
    fs.mkdirSync(dir, { recursive: true });
    for (const n of ['a', 'b', 'c', 'd']) {
      fs.writeFileSync(path.join(dir, `2026-12-0${'abcd'.indexOf(n) + 1}.json`), 'x'.repeat(100));
    }
    await pruneFreezeProfiles(dir, 3, 1000);
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['2026-12-02.json', '2026-12-03.json', '2026-12-04.json']);
    await pruneFreezeProfiles(dir, 10, 250);
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['2026-12-03.json', '2026-12-04.json']);
  });

  test('AC2: a profile body over the cap is dropped and the summary kept', async () => {
    profiler = createFreezeProfiler({ enabled: true, home, maxProfileBytes: 1000, ...fast });
    profiler.start();
    await sleep(100);
    blockTheHostHere(600);
    await sleep(250);
    await profiler.flush();
    const [rec] = saved(home);
    assert.strictEqual(rec.profile, undefined);
    // Once the spin loop is hot, V8 may inline it into its caller: the test file is the culprit either way.
    assert.ok(rec.culprit?.url.includes('freezeProfile.test'), `culprit ${rec.culprit?.url}`);
  });
});
