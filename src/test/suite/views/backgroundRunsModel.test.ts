import * as assert from 'assert';
import {
  BackgroundRunsInput,
  FinishedRun,
  RunFailureNotifier,
  SlotEntry,
  backgroundRunRows as backgroundRunsModel,
  classifyFailures,
  notificationFor,
  runLogPicks,
  RunRow,
} from '../../../views/backgroundRunsModel';

const NOW = Date.parse('2026-11-15T12:00:00Z');
const min = (n: number): number => n * 60_000;

const slot = (o: Partial<SlotEntry> & { token: string }): SlotEntry => ({
  state: 'running',
  class: 'shadow',
  pid: 1,
  at: NOW - min(3),
  beads: [],
  ...o,
});

const finished = (o: Partial<FinishedRun> & { id: string }): FinishedRun => ({
  endedAt: NOW - min(10),
  tier: 'integration',
  command: 'npm run test:integration',
  source: 'shadow',
  beads: ['bw-aaaa'],
  durationMs: min(14),
  passed: 10,
  failed: 0,
  failingTests: [],
  ...o,
});

const input = (o: Partial<BackgroundRunsInput>): BackgroundRunsInput => ({
  now: NOW,
  slots: [],
  finished: [],
  redMainTests: new Set(),
  priority: 'balanced',
  ...o,
});

suite('background runs model (bw-caxn)', () => {
  test('AC1: a running shadow run and a running post-merge validation are rows with kind, bead, tier and elapsed time', () => {
    const rows = backgroundRunsModel(
      input({
        slots: [
          slot({ token: 's', class: 'shadow', beads: ['bw-aaaa'], tier: 'integration', command: 'npm run test:integration', at: NOW - min(3) }),
          slot({ token: 'p', class: 'post-merge', beads: ['bw-bbbb'], tier: 'unit', command: 'npm test', at: NOW - min(1) }),
        ],
      }),
    );
    assert.deepStrictEqual(
      rows.map((r) => [r.state, r.kind, r.bead, r.what, r.elapsedMs]),
      [
        ['running', 'Post-merge check', 'bw-aaaa', 'integration (git-bd)', min(3)],
        ['running', 'Post-merge check', 'bw-bbbb', 'unit', min(1)],
      ],
    );
  });

  test('AC1: session runs are not listed; the queue rerun, verify and interval runs are', () => {
    const rows = backgroundRunsModel(
      input({
        slots: [
          slot({ token: 'a', class: 'session' }),
          slot({ token: 'b', class: 'queue', beads: ['bw-cccc'] }),
          slot({ token: 'c', class: 'verify', beads: ['bw-dddd'] }),
          slot({ token: 'd', class: 'interval' }),
          slot({ token: 'e', class: 'cron' }),
          slot({ token: 'f', class: 'manual' }),
          slot({ token: 'g', class: 'condition' }),
        ],
      }),
    );
    assert.deepStrictEqual(rows.map((r) => r.kind), ['Re-check', 'Build and tests', 'Scheduled check', 'Scheduled check', 'Scheduled check', 'Scheduled check']);
  });

  test('bw-qhkb.1 AC1: one row per tier id reads as unit, integration (host, git-bd, kit or tooling) or e2e', () => {
    const cases: Array<[string, string, string]> = [
      ['unit', 'npm test', 'unit'],
      ['unit', 'npm run test:integration-host', 'integration (host)'],
      ['integration-host', 'x', 'integration (host)'],
      ['integration', 'npm run test:integration', 'integration (git-bd)'],
      ['kit', 'npm run test:kit', 'integration (kit)'],
      ['script', 'npm run test:scripts', 'integration (tooling)'],
      ['e2e', 'npm run demo:x', 'e2e'],
      ['clean-install', 'npm run check:clean-install', 'e2e'],
    ];
    const slots = backgroundRunsModel(input({ slots: cases.map(([tier, command], i) => slot({ token: `t${i}`, tier, command })) }));
    assert.deepStrictEqual(slots.map((r) => r.what), cases.map((c) => c[2]));
    const done = backgroundRunsModel(input({ finished: cases.map(([tier, command], i) => finished({ id: `f${i}`, tier, command, endedAt: NOW - min(30 - i) })) }));
    assert.deepStrictEqual(done.map((r) => r.what).reverse(), cases.map((c) => c[2]));
  });

  test('bw-qhkb.1 AC2: run log lines written before the change (tier script, kit, plain unit) still appear under the new names', () => {
    const lines = [
      '{"at":"2026-11-10T10:00:00.000Z","tier":"script","command":"npm run test:scripts","passed":3,"failed":0}',
      '{"at":"2026-11-10T10:01:00.000Z","tier":"kit","command":"npm run test:kit","passed":3,"failed":0}',
      '{"at":"2026-11-10T10:02:00.000Z","tier":"unit","command":"npm test","passed":3,"failed":0}',
    ].map((l) => JSON.parse(l) as { at: string; tier: string; command: string });
    const rows = backgroundRunsModel(
      input({ finished: lines.map((l, i) => finished({ id: `old${i}`, tier: l.tier, command: l.command, endedAt: NOW - min(30 - i) })) }),
    );
    assert.deepStrictEqual(rows.map((r) => r.what).reverse(), ['integration (tooling)', 'integration (kit)', 'unit']);
  });

  test('AC1: without a tier the row shows the command', () => {
    const [row] = backgroundRunsModel(input({ slots: [slot({ token: 'x', command: 'npm run test:kit' })] }));
    assert.strictEqual(row.what, 'npm run test:kit');
  });

  test('AC2: a queued run is waiting and names what it waits behind', () => {
    const rows = backgroundRunsModel(
      input({
        slots: [
          slot({ token: 'h', class: 'queue', beads: ['bw-cccc'] }),
          slot({ token: 'w', state: 'waiting', class: 'shadow', beads: ['bw-aaaa'], at: NOW - min(2) }),
        ],
      }),
    );
    const waiting = rows.find((r) => r.state === 'waiting');
    assert.ok(waiting);
    assert.ok(waiting.waitingOn?.includes('Re-check for bw-cccc'), waiting.waitingOn);
    assert.ok(waiting.waitingOn?.includes('waiting for a test slot'), waiting.waitingOn);
  });

  test('bw-hmmn: a waiting full-pass run waits as a background run', () => {
    const rows = backgroundRunsModel(input({ slots: [slot({ token: 'h', class: 'queue' }), slot({ token: 'w', state: 'waiting', class: 'pass', at: NOW - min(2) })] }));
    const waiting = rows.find((r) => r.state === 'waiting');
    assert.match(waiting?.waitingOn ?? '', /background runs wait until nothing else is queued/);
  });

  test('AC2: a finished run stays listed with its result and duration, newest first, running ones above', () => {
    const rows = backgroundRunsModel(
      input({
        slots: [slot({ token: 'r' })],
        finished: [
          finished({ id: 'old', endedAt: NOW - min(60) }),
          finished({ id: 'new', endedAt: NOW - min(5), failed: 1, failingTests: ['t1'] }),
        ],
      }),
    );
    assert.deepStrictEqual(rows.map((r) => [r.state, r.id]), [['running', 'slot:r'], ['failed', 'run:new'], ['passed', 'run:old']]);
    assert.strictEqual(rows[1].durationMs, min(14));
  });

  test('AC2: a finished run older than the retention window is dropped', () => {
    const rows = backgroundRunsModel(input({ finished: [finished({ id: 'ancient', endedAt: NOW - 7 * 60 * min(1) })] }));
    assert.deepStrictEqual(rows, []);
  });

  test('AC2: a finished session run is not listed', () => {
    const rows = backgroundRunsModel(input({ finished: [finished({ id: 'sess', source: 'session' })] }));
    assert.deepStrictEqual(rows, []);
  });

  test('AC3: a failure in an open red-main bead is "already red on main"; a fresh one is "new with this bead"', () => {
    const run = finished({ id: 'r', failed: 2, failingTests: ['known on main', 'brand new'] });
    const out = classifyFailures(run, undefined, new Set(['known on main']));
    assert.deepStrictEqual(out, [
      { test: 'known on main', status: 'already-red' },
      { test: 'brand new', status: 'new' },
    ]);
  });

  test('AC3: a failure that also failed in the previous run of that tier is "already red on main"', () => {
    const prev = finished({ id: 'p', failed: 1, failingTests: ['flaky one'] });
    const run = finished({ id: 'r', failed: 2, failingTests: ['flaky one', 'fresh'] });
    assert.deepStrictEqual(classifyFailures(run, prev, new Set()), [
      { test: 'flaky one', status: 'already-red' },
      { test: 'fresh', status: 'new' },
    ]);
  });

  test('AC3: the previous run is the latest earlier run of the same tier; the row carries the classified failures', () => {
    const rows = backgroundRunsModel(
      input({
        finished: [
          finished({ id: 'unit-old', tier: 'unit', endedAt: NOW - min(50), failed: 1, failingTests: ['t'] }),
          finished({ id: 'int-old', tier: 'integration', endedAt: NOW - min(40), failed: 1, failingTests: ['t'] }),
          finished({ id: 'int-new', tier: 'integration', endedAt: NOW - min(5), failed: 2, failingTests: ['t', 'u'] }),
        ],
      }),
    );
    const row = rows.find((r) => r.id === 'run:int-new');
    assert.deepStrictEqual(row?.failures, [
      { test: 't', status: 'already-red' },
      { test: 'u', status: 'new' },
    ]);
  });

  test('AC4: a run with a failure new with its bead raises one notification naming the bead and the test', () => {
    const rows = backgroundRunsModel(input({ finished: [finished({ id: 'r', failed: 2, failingTests: ['alpha', 'beta'] })] }));
    const msg = notificationFor(rows[0]);
    assert.ok(msg);
    assert.ok(msg.includes('bw-aaaa') && msg.includes('alpha'), msg);
    assert.ok(msg.includes('1 more'), msg);
  });

  test('AC4: a run whose failures are all already red raises none', () => {
    const rows = backgroundRunsModel(input({ redMainTests: new Set(['alpha']), finished: [finished({ id: 'r', failed: 1, failingTests: ['alpha'] })] }));
    assert.strictEqual(notificationFor(rows[0]), undefined);
  });

  test('AC4: a passed run and a run with no bead raise none', () => {
    const rows = backgroundRunsModel(input({ finished: [finished({ id: 'ok' }), finished({ id: 'nobead', beads: [], failed: 1, failingTests: ['z'] })] }));
    assert.deepStrictEqual(rows.map(notificationFor), [undefined, undefined]);
  });

  test('AC4: the notifier fires once per run, and not for runs already finished when it first looked', () => {
    const notifier = new RunFailureNotifier();
    const old = backgroundRunsModel(input({ finished: [finished({ id: 'old', failed: 1, failingTests: ['x'] })] }));
    assert.deepStrictEqual(notifier.next(old), []);
    const more = backgroundRunsModel(
      input({ finished: [finished({ id: 'old', failed: 1, failingTests: ['x'] }), finished({ id: 'fresh', endedAt: NOW - min(1), failed: 1, failingTests: ['y'] })] }),
    );
    assert.strictEqual(notifier.next(more).length, 1);
    assert.deepStrictEqual(notifier.next(more), []);
  });
});

suite('Open Log without a row: the run picker (bw-tcqa)', () => {
  const row = (o: Partial<RunRow> & { id: string }): RunRow => ({ state: 'passed', kind: 'Build and tests', what: 'unit', at: NOW, durationMs: min(2), ...o });

  test('lists only the runs that keep a log, newest first, labelled as the Checks view labels them', () => {
    const picks = runLogPicks([
      row({ id: 'old', at: NOW - min(30), logPath: '/runs/old.log', bead: 'bw-aaaa' }),
      row({ id: 'nolog', at: NOW }),
      row({ id: 'new', at: NOW - min(1), logPath: '/runs/new.log', kind: 'Re-check', state: 'failed' }),
    ]);
    assert.deepStrictEqual(
      picks.map((p) => [p.label, p.description, p.logPath]),
      [
        ['Re-check', 'unit · failed in 2m', '/runs/new.log'],
        ['Build and tests · bw-aaaa', 'unit · passed in 2m', '/runs/old.log'],
      ],
    );
  });

  test('no run keeps a log: no picks', () => {
    assert.deepStrictEqual(runLogPicks([row({ id: 'a' })]), []);
  });
});
