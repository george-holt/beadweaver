import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DelayHistogram, EventLoopRecorder, WINDOW_MS, createEventLoopRecorder, eventLoopDir } from '../../../metrics/eventLoop';

/** A histogram the test fills by hand. Values are nanoseconds. */
class FakeHistogram implements DelayHistogram {
  count = 0;
  max = 0;
  enabled = false;
  resets = 0;
  private p = new Map<number, number>();
  fill(count: number, p50ms: number, p99ms: number, maxMs: number): void {
    this.count = count;
    this.max = maxMs * 1e6;
    this.p.set(50, p50ms * 1e6);
    this.p.set(99, p99ms * 1e6);
  }
  percentile(p: number): number {
    return this.p.get(p) ?? 0;
  }
  enable(): boolean {
    this.enabled = true;
    return true;
  }
  disable(): boolean {
    this.enabled = false;
    return true;
  }
  reset(): void {
    this.count = 0;
    this.max = 0;
    this.resets++;
  }
}

const lines = (dir: string): Array<Record<string, unknown>> =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>))
    : [];

suite('event loop delay (bw-cztr)', () => {
  let home: string;
  setup(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-eventloop-'));
  });
  teardown(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  const rig = (opts: { enabled: boolean; clock?: () => Date }) => {
    const histogram = new FakeHistogram();
    let fire: (() => void) | undefined;
    let ms = 0;
    const errors: string[] = [];
    const recorder = new EventLoopRecorder({
      enabled: opts.enabled,
      home,
      histogram,
      wall: opts.clock ?? (() => new Date('2026-11-09T10:00:00Z')),
      setTimer: (fn, delay) => {
        ms = delay;
        fire = fn;
        return 1;
      },
      clearTimer: () => {
        fire = undefined;
      },
      build: { commit: 'abc1234', dirty: false },
      onError: (m) => void errors.push(m),
    });
    return { histogram, recorder, errors, tick: () => fire?.(), delay: () => ms };
  };

  test('AC1: the recorder writes one line per window, then starts the next window clean', async () => {
    const r = rig({ enabled: true });
    r.recorder.start();
    assert.ok(r.histogram.enabled, 'the monitor is running');
    assert.strictEqual(r.delay(), WINDOW_MS, 'every five minutes');
    r.histogram.fill(3000, 10.5, 80.25, 400);
    r.tick();
    r.histogram.fill(2900, 11, 20, 50);
    r.tick();
    await r.recorder.flush();
    const written = lines(eventLoopDir(home));
    assert.strictEqual(written.length, 2);
    assert.deepStrictEqual(written[0], { v: 1, at: '2026-11-09T10:00:00.000Z', p50: 10.5, p99: 80.25, max: 400, count: 3000, commit: 'abc1234', dirty: false });
    assert.strictEqual(written[1].count, 2900);
    assert.strictEqual(r.histogram.resets, 2, 'each window is reset');
  });

  test('bw-eguh AC1: each line names the window (session) and extension version that wrote it', async () => {
    const histogram = new FakeHistogram();
    const recorder = new EventLoopRecorder({
      enabled: true,
      home,
      histogram,
      wall: () => new Date('2026-11-09T10:00:00Z'),
      setTimer: () => 1,
      clearTimer: () => undefined,
      build: { commit: 'abc1234', dirty: false },
      instance: { session: 'session-a', version: '0.9.1' },
    });
    recorder.start();
    histogram.fill(10, 1, 2, 3);
    recorder.sample();
    await recorder.flush();
    const [line] = lines(eventLoopDir(home));
    assert.strictEqual(line.session, 'session-a');
    assert.strictEqual(line.version, '0.9.1');
  });

  test('bw-fyuk AC3: each line names the workspace folder of the window that wrote it', async () => {
    const histogram = new FakeHistogram();
    const recorder = new EventLoopRecorder({
      enabled: true,
      home,
      histogram,
      wall: () => new Date('2026-11-09T10:00:00Z'),
      setTimer: () => 1,
      clearTimer: () => undefined,
      build: { commit: 'abc1234', dirty: false },
      instance: { session: 'session-a', version: '0.9.1', workspace: 'z:\\beadweaver' },
    });
    recorder.start();
    histogram.fill(10, 1, 2, 3);
    recorder.sample();
    await recorder.flush();
    const [line] = lines(eventLoopDir(home));
    assert.strictEqual(line.workspace, 'z:\\beadweaver');
  });

  test('AC1: stop takes a final sample and disables the monitor; an empty window writes nothing', async () => {
    const r = rig({ enabled: true });
    r.recorder.start();
    r.tick();
    await r.recorder.flush();
    assert.deepStrictEqual(lines(eventLoopDir(home)), [], 'no observations, no line');
    r.histogram.fill(100, 10, 15, 20);
    await r.recorder.stop();
    assert.strictEqual(lines(eventLoopDir(home)).length, 1);
    assert.strictEqual(r.histogram.enabled, false);
  });

  test('AC1: the test host writes nowhere (a disabled recorder neither monitors nor writes)', async () => {
    const r = rig({ enabled: false });
    r.histogram.fill(3000, 10, 20, 30);
    r.recorder.start();
    r.tick();
    assert.strictEqual(r.recorder.sample(), undefined);
    await r.recorder.stop();
    assert.strictEqual(r.histogram.enabled, false);
    assert.strictEqual(fs.existsSync(path.join(home, 'metrics')), false);
    // The factory the extension uses, in the mode the test host runs in.
    const viaFactory = createEventLoopRecorder({ enabled: false, home });
    viaFactory.start();
    await viaFactory.stop();
    assert.strictEqual(fs.existsSync(path.join(home, 'metrics')), false);
  });

  test('AC1: files older than 14 days are pruned, and a write failure is reported, not thrown', async () => {
    const dir = eventLoopDir(home);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '2026-10-01.jsonl'), '{}\n');
    fs.writeFileSync(path.join(dir, '2026-11-05.jsonl'), '{}\n');
    const r = rig({ enabled: true });
    r.recorder.start();
    r.histogram.fill(10, 1, 2, 3);
    r.tick();
    await r.recorder.flush();
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['2026-11-05.jsonl', '2026-11-09.jsonl']);

    fs.writeFileSync(path.join(home, 'blocker'), '');
    const errors: string[] = [];
    const badHistogram = new FakeHistogram();
    const bad = new EventLoopRecorder({ enabled: true, home: path.join(home, 'blocker'), histogram: badHistogram, build: { commit: 'x', dirty: false }, onError: (m) => void errors.push(m) });
    bad.start();
    badHistogram.fill(5, 1, 2, 3);
    assert.doesNotThrow(() => bad.sample());
    await bad.flush();
    assert.strictEqual(errors.length, 1);
    assert.match(errors[0], /event loop delay: could not record sample/);
  });
});
