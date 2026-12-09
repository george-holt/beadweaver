import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { FinishedRun } from '../../../dispatch/backgroundRuns';
import type { RunRecord } from '../../../dispatch/runRecord';
import { parseJunit, readResultsFile } from '../../../dispatch/stepTests';
import { parseProjectSettings } from '../../../settings/projectSettings';
import { backgroundRunRows, moreFailedWords } from '../../../views/backgroundRunsModel';

// bw-nabw: failed tests appear under the step that ran them.

const NOW = Date.parse('2026-12-08T12:00:00Z');
const iso = (ms: number): string => new Date(ms).toISOString();

const NODE_TEST = `<?xml version="1.0" encoding="utf-8"?>
<testsuites>
<testsuite name="math" time="0.01" disabled="0" errors="0" tests="2" failures="1" skipped="0">
	<testcase name="adds" time="0.001" classname="test">
		<failure type="testCodeFailure" message="Expected values to be strictly equal:&#10;&#10;1 !== 2&#10;">
	[Error [ERR_ASSERTION]: boom]
		</failure>
	</testcase>
	<testcase name="subtracts" time="0.001" classname="test"/>
</testsuite>
</testsuites>`;

const MOCHA = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="Mocha Tests" tests="2" failures="1">
  <testsuite name="Root Suite" tests="0"/>
  <testsuite name="Math" tests="2" failures="1">
    <testcase name="Math multiplies" time="0.001" classname="multiplies">
      <failure message="expected 6 &amp; got 5" type="AssertionError"><![CDATA[AssertionError: expected 6 & got 5
    at Context.<anonymous>]]></failure>
    </testcase>
    <testcase name="Math divides" time="0.001" classname="divides"></testcase>
  </testsuite>
</testsuites>`;

const PYTEST = `<?xml version="1.0" encoding="utf-8"?><testsuites><testsuite name="pytest" errors="1" failures="1" tests="3"><testcase classname="tests.test_x" name="test_a" time="0.001"><failure message="assert 1 == 2">def test_a():
&gt;       assert 1 == 2
E       assert 1 == 2</failure></testcase><testcase classname="tests.test_x" name="test_b" time="0.001"><error message="collection failure">trace</error></testcase><testcase classname="tests.test_x" name="test_c" time="0.001"><skipped message="later"/></testcase></testsuite></testsuites>`;

const record = (o: Partial<RunRecord> & { id: string }): RunRecord => ({
  check: 'verify',
  source: 'verify',
  beads: ['bw-aaaa'],
  state: 'failed',
  startedAt: iso(NOW - 200_000),
  endedAt: iso(NOW - 10_000),
  commands: [],
  log: `/runs/${o.id}.log`,
  ...o,
});
const cmd = (command: string, from: number, to: number, exitCode: number, failedTests?: Array<{ name: string; message?: string }>) => ({
  command,
  startedAt: iso(NOW - from),
  endedAt: iso(NOW - to),
  exitCode,
  ...(failedTests ? { failedTests } : {}),
});
const base = { now: NOW, slots: [], finished: [] as FinishedRun[], redMainTests: new Set<string>(), priority: 'balanced' as const };
const rowOf = (records: RunRecord[], extra: Partial<typeof base> = {}) => backgroundRunRows({ ...base, ...extra, records })[0];

suite('junit failed tests (bw-nabw)', () => {
  test('node --test: the failed test and its first message line', () => {
    assert.deepStrictEqual(parseJunit(NODE_TEST), [{ name: 'adds', message: 'Expected values to be strictly equal:' }]);
  });

  test('mocha: the full title, the message decoded', () => {
    assert.deepStrictEqual(parseJunit(MOCHA), [{ name: 'Math multiplies', message: 'expected 6 & got 5' }]);
  });

  test('pytest: classname and name; an error counts, a skip does not', () => {
    assert.deepStrictEqual(parseJunit(PYTEST), [
      { name: 'tests.test_x test_a', message: 'assert 1 == 2' },
      { name: 'tests.test_x test_b', message: 'collection failure' },
    ]);
  });

  test('a step lists its JUnit failures, each new or already red on main', () => {
    const rec = record({ id: 'a', planned: ['npm test'], commands: [cmd('npm test', 100_000, 20_000, 1, [{ name: 'adds' }, { name: 'subtracts' }])] });
    const row = rowOf([rec], { redMainTests: new Set(['subtracts']) });
    assert.deepStrictEqual(row.stepTests?.[1]?.failures.map((f) => [f.test, f.status]), [['adds', 'new'], ['subtracts', 'already-red']]);
  });

  test('the file is read from the checkout; a path outside it is ignored', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-nabw-'));
    try {
      fs.mkdirSync(path.join(dir, 'test-results'));
      fs.writeFileSync(path.join(dir, 'test-results', 'junit.xml'), NODE_TEST);
      assert.strictEqual((await readResultsFile(dir, 'npm test'))?.length, 1);
      assert.strictEqual(await readResultsFile(dir, 'npm test', { 'npm test': '../outside.xml' }), undefined);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

suite('run log failed tests (bw-nabw)', () => {
  test("a step shows this repo's run-log failures with no JUnit file", () => {
    const rec = record({ id: 'b', planned: ['npm run compile', 'npm test'], commands: [cmd('npm run compile', 190_000, 100_000, 0), cmd('npm test', 100_000, 20_000, 1)] });
    const finished: FinishedRun[] = [
      { id: 'r1', endedAt: NOW - 21_000, tier: 'unit', command: 'npm test', source: 'verify', beads: ['bw-aaaa'], durationMs: 80_000, passed: 9, failed: 1, failingTests: ['greeting names the user'] },
      { id: 'r0', endedAt: NOW - 500_000, tier: 'unit', command: 'npm test', source: 'verify', beads: ['bw-aaaa'], durationMs: 80_000, passed: 9, failed: 1, failingTests: ['older run'] },
    ];
    const row = rowOf([rec], { finished });
    assert.deepStrictEqual(row.stepTests?.[2]?.failures.map((f) => [f.test, f.status]), [['greeting names the user', 'new']]);
    assert.strictEqual(row.stepTests?.[1], undefined);
  });
});

suite('failed tests cap (bw-nabw)', () => {
  test('more than 20 failures show the first 20 and how many more', () => {
    const tests = Array.from({ length: 27 }, (_, i) => ({ name: `t${i + 1}` }));
    const row = rowOf([record({ id: 'c', planned: ['npm test'], commands: [cmd('npm test', 100_000, 20_000, 1, tests)] })]);
    assert.strictEqual(row.stepTests?.[1]?.failures.length, 20);
    assert.strictEqual(row.stepTests?.[1]?.failures[19].test, 't20');
    assert.strictEqual(row.stepTests?.[1]?.more, 7);
    assert.strictEqual(moreFailedWords(7), 'and 7 more failed tests');
    assert.strictEqual(moreFailedWords(1), 'and 1 more failed test');
  });

  test('exactly 20 shows no more row', () => {
    const tests = Array.from({ length: 20 }, (_, i) => ({ name: `t${i}` }));
    const row = rowOf([record({ id: 'd', planned: ['npm test'], commands: [cmd('npm test', 100_000, 20_000, 1, tests)] })]);
    assert.strictEqual(row.stepTests?.[1]?.more, 0);
  });
});

suite('no test-level results (bw-nabw)', () => {
  test('a failed step whose runner wrote nothing says Beadweaver has no test-level results for the command', () => {
    const row = rowOf([record({ id: 'e', planned: ['make check'], commands: [cmd('make check', 100_000, 20_000, 2)] })]);
    assert.strictEqual(row.stepTests?.[1]?.noResults, 'Beadweaver has no test-level results for `make check`');
    assert.deepStrictEqual(row.stepTests?.[1]?.failures, []);
  });

  test('a passed step has no such row', () => {
    const row = rowOf([record({ id: 'f', state: 'passed', planned: ['npm test'], commands: [cmd('npm test', 100_000, 20_000, 0)] })]);
    assert.strictEqual(row.stepTests, undefined);
  });
});

suite('results path setting (bw-nabw)', () => {
  test('testResultsPaths is read from the project settings, blanks dropped; absent when unset', () => {
    assert.deepStrictEqual(parseProjectSettings({ testResultsPaths: { 'pytest --junitxml=out/r.xml': 'out/r.xml', '': 'x', blank: ' ', bad: 3 } }).testResultsPaths, { 'pytest --junitxml=out/r.xml': 'out/r.xml' });
    assert.strictEqual(parseProjectSettings({}).testResultsPaths, undefined);
  });

  test('a declared path is where the command is looked up', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-nabw-'));
    try {
      fs.mkdirSync(path.join(dir, 'out'));
      fs.writeFileSync(path.join(dir, 'out', 'r.xml'), PYTEST);
      assert.strictEqual(await readResultsFile(dir, 'pytest'), undefined);
      assert.strictEqual((await readResultsFile(dir, 'pytest', { pytest: 'out/r.xml' }))?.length, 2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
