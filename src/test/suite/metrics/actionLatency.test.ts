import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  ACTION_TIMEOUT_MS,
  ActionLatency,
  LatencySample,
  ViewSpec,
  jsonlSink,
  latencyDir,
  pruneLatency,
} from '../../../metrics/actionLatency';

interface Rig {
  latency: ActionLatency;
  samples: LatencySample[];
  tick(ms: number): void;
  fireTimer(): void;
  timers: number;
}

const rig = (): Rig => {
  let t = 1000;
  let pending: (() => void) | undefined;
  const samples: LatencySample[] = [];
  const r: Rig = {
    samples,
    timers: 0,
    tick: (ms) => {
      t += ms;
    },
    fireTimer: () => pending?.(),
    latency: undefined as unknown as ActionLatency,
  };
  r.latency = new ActionLatency({
    sink: { append: (s) => void samples.push(s), flush: async () => undefined },
    now: () => t,
    wall: () => new Date('2026-11-04T10:00:00Z'),
    setTimer: (fn, ms) => {
      assert.strictEqual(ms, ACTION_TIMEOUT_MS);
      r.timers++;
      pending = fn;
      return 1;
    },
    clearTimer: () => {
      pending = undefined;
    },
    build: { commit: 'abc1234', dirty: false },
  });
  return r;
};

const real = (word: string): ViewSpec['expect'][number]['matches'] => (c) => typeof c === 'string' && c.includes(word);
const view = (name: string, extra: Partial<ViewSpec> = {}): ViewSpec => ({
  view: name,
  expect: [
    { tag: 'optimistic', matches: real('pending') },
    { tag: 'confirmed', matches: real('merged') },
  ],
  ...extra,
});

suite('actionLatency (bw-pjwd.1)', () => {
  test('AC1: perceived and actual shown times differ; a skeleton does not close a view', () => {
    const r = rig();
    r.latency.begin({ action: 'beadweaver.merge', beadId: 'bw-a', views: [view('dispatch')] });
    r.tick(30);
    r.latency.onPaint('dispatch', 'skeleton');
    assert.strictEqual(r.samples.length, 0, 'a skeleton is not the real content');
    r.tick(20);
    r.latency.onPaint('dispatch', 'row pending');
    assert.strictEqual(r.samples.length, 0, 'optimistic closes the perceived clock only');
    r.tick(400);
    r.latency.onPaint('dispatch', 'row merged');
    assert.strictEqual(r.samples.length, 1);
    const s = r.samples[0];
    assert.strictEqual(s.outcome, 'ok');
    assert.strictEqual(s.marks.perceived.shownMs, 50);
    assert.strictEqual(s.marks.actual.shownMs, 450);
    assert.strictEqual(s.commit, 'abc1234');
  });

  test('AC1: overall time is the slowest visible view and every view keeps its own time', () => {
    const r = rig();
    r.latency.begin({ action: 'beadweaver.sling', views: [view('dispatch'), view('bead')] });
    r.tick(100);
    r.latency.onPaint('dispatch', 'merged');
    r.tick(250);
    r.latency.onPaint('bead', 'merged');
    const s = r.samples[0];
    assert.strictEqual(s.marks.actual.shownMs, 350);
    assert.strictEqual(s.slowestView, 'bead');
    assert.deepStrictEqual(
      s.views.map((v) => [v.view, v.actualMs, v.arrival]),
      [['dispatch', 100, 'paint'], ['bead', 350, 'paint']],
    );
  });

  test('AC1: a hidden view records arrival model and is never waited on for a paint', () => {
    const r = rig();
    r.latency.begin({ action: 'beadweaver.sling', views: [view('dispatch'), view('bead', { visible: () => false })] });
    r.tick(10);
    r.latency.onModelUpdate('bead', 'merged');
    assert.strictEqual(r.samples.length, 0, 'the visible view is still outstanding');
    r.tick(40);
    r.latency.onPaint('dispatch', 'merged');
    const bead = r.samples[0].views.find((v) => v.view === 'bead');
    assert.strictEqual(bead?.arrival, 'model');
    assert.strictEqual(bead?.actualMs, 10);
  });

  test('AC1: a model update to a visible view does not count as arrival', () => {
    const r = rig();
    r.latency.begin({ action: 'a', views: [view('dispatch')] });
    r.latency.onModelUpdate('dispatch', 'merged');
    assert.strictEqual(r.samples.length, 0);
  });

  test('AC2: failed records the reason; reverted keeps both times', () => {
    const r = rig();
    const f = r.latency.begin({ action: 'a', beadId: 'bw-f', views: [view('dispatch')] });
    r.tick(70);
    f.fail('merge refused: conflicts');
    assert.strictEqual(r.samples[0].outcome, 'failed');
    assert.strictEqual(r.samples[0].reason, 'merge refused: conflicts');
    assert.strictEqual(r.samples[0].marks.actual.failedMs, 70);

    r.latency.begin({ action: 'a', beadId: 'bw-r', views: [view('dispatch')] });
    r.tick(15);
    r.latency.onPaint('dispatch', 'pending');
    r.tick(300);
    r.latency.onPaint('dispatch', 'not merged');
    r.latency.begin({ action: 'noop', views: [] }); // unrelated, no effect
    const rev = r.latency.begin({ action: 'b', beadId: 'bw-r2', views: [view('dispatch')] });
    rev.painted('dispatch', 'pending');
    r.tick(200);
    rev.contradicted('bd refused');
    const s = r.samples.find((x) => x.outcome === 'reverted');
    assert.ok(s);
    assert.strictEqual(s.marks.perceived.shownMs, 0);
    assert.strictEqual(s.marks.actual.contradictedMs, 200);
  });

  test('AC2: abandoned when superseded on the same bead, and when its view is disposed', () => {
    const r = rig();
    r.latency.begin({ action: 'sling', beadId: 'bw-x', views: [view('dispatch')] });
    r.latency.begin({ action: 'hold', beadId: 'bw-x', views: [view('dispatch')] });
    assert.deepStrictEqual(r.samples.map((s) => [s.action, s.outcome, s.reason]), [['sling', 'abandoned', 'superseded']]);
    r.latency.onViewDisposed('dispatch');
    assert.strictEqual(r.samples[1].action, 'hold');
    assert.strictEqual(r.samples[1].outcome, 'abandoned');
    assert.strictEqual(r.latency.openCount, 0);
  });

  test('AC2: timeout at the one 2-hour constant records the elapsed time', () => {
    const r = rig();
    r.latency.begin({ action: 'merge', views: [view('dispatch')] });
    assert.strictEqual(ACTION_TIMEOUT_MS, 2 * 60 * 60 * 1000);
    r.fireTimer();
    assert.strictEqual(r.samples[0].outcome, 'timeout');
    assert.strictEqual(r.samples[0].elapsedMs, ACTION_TIMEOUT_MS);
    assert.strictEqual(r.latency.openCount, 0);
  });

  test('AC2: completed is recorded when the action defines one, and holds the sample open until then', () => {
    const r = rig();
    const s = r.latency.begin({ action: 'merge', views: [view('dispatch')], awaitCompleted: true });
    r.tick(80);
    s.painted('dispatch', 'merged');
    assert.strictEqual(r.samples.length, 0);
    r.tick(5000);
    s.completed();
    assert.strictEqual(r.samples[0].outcome, 'ok');
    assert.strictEqual(r.samples[0].marks.actual.shownMs, 80);
    assert.strictEqual(r.samples[0].marks.actual.completedMs, 5080);
  });

  test('AC2: responsive is recorded when marked', () => {
    const r = rig();
    const s = r.latency.begin({ action: 'open', views: [view('bead')], awaitResponsive: true });
    s.painted('bead', 'merged');
    r.tick(300);
    s.responsive();
    assert.strictEqual(r.samples[0].marks.actual.responsiveMs, 300);
  });

  test('actionLatency responsive: a sample carries responsiveMs per view and the overall time is the slowest visible view', () => {
    const r = rig();
    r.latency.begin({ action: 'open', views: [view('dispatch'), view('bead'), view('tree', { visible: () => false })], awaitResponsive: true });
    r.tick(10);
    r.latency.onModelUpdate('tree', 'merged');
    r.latency.onPaint('dispatch', 'merged');
    r.latency.onPaint('bead', 'merged');
    r.tick(300);
    r.latency.onResponsive('dispatch');
    assert.strictEqual(r.samples.length, 0, 'bead is not responsive yet');
    r.tick(250);
    r.latency.onResponsive('bead');
    const s = r.samples[0];
    assert.deepStrictEqual(s.views.map((v) => [v.view, v.responsiveMs]), [['dispatch', 310], ['bead', 560], ['tree', undefined]]);
    assert.strictEqual(s.marks.actual.responsiveMs, 560);
  });

  test('actionLatency responsive: a report before the view showed the real content is ignored', () => {
    const r = rig();
    r.latency.begin({ action: 'open', views: [view('bead')], awaitResponsive: true });
    r.tick(100);
    r.latency.onResponsive('bead');
    r.latency.onPaint('bead', 'merged');
    assert.strictEqual(r.samples.length, 0);
    r.tick(300);
    r.latency.onResponsive('bead');
    assert.strictEqual(r.samples[0].marks.actual.responsiveMs, 400);
  });

  test('AC3: samples are JSONL in metrics/latency/YYYY-MM-DD.jsonl with the required fields', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-lat-'));
    try {
      const sink = jsonlSink(home);
      const latency = new ActionLatency({ sink, now: () => 5, wall: () => new Date('2026-11-04T10:00:00Z'), build: { commit: 'c0ffee', dirty: true } });
      latency.begin({ action: 'beadweaver.sling', beadId: 'bw-q', views: [view('tree', { proxy: true })] }).painted('tree', 'merged');
      await latency.flush();
      const file = path.join(latencyDir(home), '2026-11-04.jsonl');
      const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
      assert.strictEqual(lines.length, 1);
      const s = JSON.parse(lines[0]);
      assert.strictEqual(s.action, 'beadweaver.sling');
      assert.strictEqual(s.beadId, 'bw-q');
      assert.strictEqual(s.outcome, 'ok');
      assert.strictEqual(s.proxy, true);
      assert.strictEqual(s.commit, 'c0ffee');
      assert.ok(s.marks.perceived && s.marks.actual);
      assert.strictEqual(s.views[0].view, 'tree');
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  test('bw-eguh AC2: each sample names the window (session) and extension version that wrote it', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-lat-'));
    try {
      const latency = new ActionLatency({ sink: jsonlSink(home), now: () => 5, wall: () => new Date('2026-11-04T10:00:00Z'), build: { commit: 'c0ffee', dirty: false }, instance: { session: 'session-b', version: '0.9.1' } });
      latency.begin({ action: 'beadweaver.sling', beadId: 'bw-q', views: [view('tree', { proxy: true })] }).painted('tree', 'merged');
      await latency.flush();
      const s = JSON.parse(fs.readFileSync(path.join(latencyDir(home), '2026-11-04.jsonl'), 'utf8').trim().split('\n')[0]);
      assert.strictEqual(s.session, 'session-b');
      assert.strictEqual(s.version, '0.9.1');
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  test('AC3: files older than 14 days are pruned and newer ones kept', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-lat-'));
    try {
      const dir = latencyDir(home);
      fs.mkdirSync(dir, { recursive: true });
      for (const d of ['2026-10-01', '2026-10-20', '2026-10-21', '2026-11-03']) {
        fs.writeFileSync(path.join(dir, `${d}.jsonl`), '{}\n');
      }
      fs.writeFileSync(path.join(dir, 'notes.txt'), 'keep');
      await pruneLatency(dir, new Date('2026-11-04T10:00:00Z'));
      assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['2026-10-21.jsonl', '2026-11-03.jsonl', 'notes.txt']);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  test('AC3: a write failure never throws into the command', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-lat-'));
    try {
      // `metrics` is a file, so the directory cannot be created.
      fs.writeFileSync(path.join(home, 'metrics'), 'blocker');
      const errors: string[] = [];
      const latency = new ActionLatency({ sink: jsonlSink(home, (m) => errors.push(m)), build: undefined });
      assert.doesNotThrow(() => latency.begin({ action: 'a', views: [view('v')] }).painted('v', 'merged'));
      await latency.flush();
      assert.strictEqual(errors.length, 1);
      // A sink that throws synchronously does not reach the command either.
      const throwing = new ActionLatency({ sink: { append: () => { throw new Error('boom'); }, flush: async () => undefined } });
      assert.doesNotThrow(() => throwing.begin({ action: 'a', views: [view('v')] }).painted('v', 'merged'));
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
