import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { appendSkippedRun, testRunsFor } from '../../dispatch/testRuns';

function tempLogFile(lines: string[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-testruns-'));
  const file = path.join(dir, 'runs.jsonl');
  fs.writeFileSync(file, lines.map((l) => `${l}\n`).join(''));
  return file;
}

function run(over: Partial<Record<string, unknown>> = {}): string {
  return JSON.stringify({
    at: '2026-10-19T10:00:00.000Z',
    tier: 'unit',
    command: 'npm test',
    commit: 'abc123',
    branch: 'bead/bw-ajwn.4',
    bead: 'bw-ajwn.4',
    host: 'host1',
    passed: 5,
    failed: 0,
    skipped: 0,
    failingTests: [],
    durationMs: 1234,
    ...over,
  });
}

suite('appendSkippedRun (bw-unfy.1 AC4)', () => {
  test('a skipped rerun appends one queue-tagged runs.jsonl line with zero counts and the reason', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-skippedrun-'));
    const file = path.join(dir, 'runs.jsonl');
    appendSkippedRun({ bead: 'bw-x', commands: ['npm test'], reason: 'skipped: the rebased tree abc is the tree verify already passed' }, { cwd: dir, logFile: file });
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    assert.strictEqual(lines.length, 1);
    const line = JSON.parse(lines[0]) as Record<string, unknown>;
    assert.strictEqual(line.rerunSkipped, 'skipped: the rebased tree abc is the tree verify already passed');
    assert.strictEqual(line.source, 'queue');
    assert.deepStrictEqual(line.beads, ['bw-x']);
    assert.strictEqual(line.command, 'npm test');
    assert.strictEqual(line.passed, 0);
    assert.strictEqual(line.durationMs, 0);
  });
});

suite('testRunsFor (bw-ajwn.4)', () => {
  test('a missing log file yields an empty list', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-testruns-'));
    const file = path.join(dir, 'does-not-exist.jsonl');
    assert.deepStrictEqual(testRunsFor('bw-ajwn.4', { logFile: file }), []);
  });

  test('entries filter by bead: a run belonging to another bead is left out', () => {
    const file = tempLogFile([run({ bead: 'bw-ajwn.4' }), run({ bead: 'bw-other' }), run({ bead: 'bw-ajwn.4', durationMs: 5000 })]);
    const runs = testRunsFor('bw-ajwn.4', { logFile: file });
    assert.strictEqual(runs.length, 2);
    assert.deepStrictEqual(runs.map((r) => r.durationMs), [1234, 5000]);
  });

  test('every field the timeline needs comes through: tier, command, scope, counts, failing titles, duration', () => {
    const file = tempLogFile([
      run({ bead: 'bw-ajwn.4', command: 'npm test', scope: { grep: 'testRuns' }, passed: 3, failed: 1, skipped: 2, failingTests: ['a bad test'], durationMs: 777 }),
    ]);
    const [r] = testRunsFor('bw-ajwn.4', { logFile: file });
    assert.deepStrictEqual(r, {
      at: '2026-10-19T10:00:00.000Z',
      tier: 'unit',
      command: 'npm test',
      scope: { grep: 'testRuns' },
      passed: 3,
      failed: 1,
      skipped: 2,
      failingTests: ['a bad test'],
      durationMs: 777,
    });
  });

  test('scope is omitted from the entry when the logged line has none', () => {
    const file = tempLogFile([run({ bead: 'bw-ajwn.4' })]);
    const [r] = testRunsFor('bw-ajwn.4', { logFile: file });
    assert.ok(!('scope' in r), JSON.stringify(r));
  });

  // bw-eawb AC1: new lines say scope "full" or "narrowed" + filter; the timeline still sees the filter, or none.
  test('run log (bw-eawb): a new-shape line reads the same as the old shape -- "narrowed" gives its filter, "full" gives none', () => {
    const file = tempLogFile([
      run({ bead: 'bw-ajwn.4', scope: 'narrowed', filter: { grep: 'testRuns' }, durationMs: 1 }),
      run({ bead: 'bw-ajwn.4', scope: 'full', durationMs: 2 }),
      run({ bead: 'bw-ajwn.4', scope: { grep: 'old shape' }, durationMs: 3 }),
    ]);
    const runs = testRunsFor('bw-ajwn.4', { logFile: file });
    assert.deepStrictEqual(runs.map((r) => r.scope), [{ grep: 'testRuns' }, undefined, { grep: 'old shape' }]);
    assert.ok(!('scope' in runs[1]), JSON.stringify(runs[1]));
  });

  test('malformed lines are skipped: unparsable JSON, and a line missing a required field', () => {
    const file = tempLogFile([
      run({ bead: 'bw-ajwn.4', durationMs: 1 }),
      'not json at all {{{',
      JSON.stringify({ bead: 'bw-ajwn.4', tier: 'unit' }), // missing command/passed/failed/skipped/durationMs/failingTests
      run({ bead: 'bw-ajwn.4', failingTests: ['x', 2] }), // failingTests entry of the wrong type
      run({ bead: 'bw-ajwn.4', durationMs: 2 }),
    ]);
    const runs = testRunsFor('bw-ajwn.4', { logFile: file });
    assert.deepStrictEqual(runs.map((r) => r.durationMs), [1, 2]);
  });

  // bw-xscq AC2: lines since bw-xscq carry failures (message, stack); older lines have none and still read.
  test('run log (bw-xscq): a line with failures gives them; a line without them reads as before, with no failures', () => {
    const failures = [{ test: 'a bad test', message: 'boom', stack: '    at x (a.js:1:1)' }, { test: 'Uncaught error outside test suite', message: 'thrown string' }];
    const file = tempLogFile([
      run({ bead: 'bw-ajwn.4', failed: 2, failingTests: ['a bad test', 'Uncaught error outside test suite'], failures, durationMs: 1 }),
      run({ bead: 'bw-ajwn.4', failed: 1, failingTests: ['old'], durationMs: 2 }),
    ]);
    const [withDetail, old] = testRunsFor('bw-ajwn.4', { logFile: file });
    assert.deepStrictEqual(withDetail.failures, failures);
    assert.deepStrictEqual(old.failingTests, ['old']);
    assert.ok(!('failures' in old), JSON.stringify(old));
  });

  test('run log (bw-xscq): a malformed failures entry is dropped, the run itself still reads', () => {
    const file = tempLogFile([
      run({ bead: 'bw-ajwn.4', failed: 1, failingTests: ['t'], failures: [{ test: 't', message: 'ok' }, { test: 3 }, 'nope', { test: 't', message: 'x', stack: 5 }] }),
      run({ bead: 'bw-ajwn.4', durationMs: 2, failures: 'not a list' }),
    ]);
    const runs = testRunsFor('bw-ajwn.4', { logFile: file });
    assert.strictEqual(runs.length, 2);
    assert.deepStrictEqual(runs[0].failures, [{ test: 't', message: 'ok' }]);
    assert.ok(!('failures' in runs[1]), JSON.stringify(runs[1]));
  });

  test('a blank line is skipped, not treated as malformed', () => {
    const file = tempLogFile([run({ bead: 'bw-ajwn.4' }), '', run({ bead: 'bw-ajwn.4', durationMs: 2 })]);
    const runs = testRunsFor('bw-ajwn.4', { logFile: file });
    assert.strictEqual(runs.length, 2);
  });
});
