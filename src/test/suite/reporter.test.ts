import * as assert from 'assert';
import { EventEmitter } from 'events';
import { TimingReporter } from './reporter';

/**
 * bw-qhru.3: the reporter's heartbeat, summary and timings.json, driven by a fake runner (an
 * EventEmitter emitting mocha's event names) and a fake clock, so nothing waits in real time.
 */

interface FakeTimer {
  fn: () => void;
  ms: number;
  next: number;
}

function makeClock() {
  let t = 1_000_000;
  const timers = new Set<FakeTimer>();
  return {
    now: () => t,
    setInterval(fn: () => void, ms: number): FakeTimer {
      const h = { fn, ms, next: t + ms };
      timers.add(h);
      return h;
    },
    clearInterval(h: FakeTimer): void {
      timers.delete(h);
    },
    advance(ms: number): void {
      const end = t + ms;
      for (;;) {
        const due = [...timers].filter((h) => h.next <= end).sort((a, b) => a.next - b.next)[0];
        if (!due) {
          break;
        }
        t = due.next;
        due.next += due.ms;
        due.fn();
      }
      t = end;
    },
  };
}

interface FakeSuite {
  title: string;
  root: boolean;
  parent?: FakeSuite;
  fullTitle(): string;
}

function makeSuite(title: string, parent?: FakeSuite): FakeSuite {
  return { title, root: false, parent, fullTitle: () => (parent && !parent.root ? `${parent.fullTitle()} ${title}` : title) };
}

/** The reporter swaps mocha's global Base.consoleLog until 'end'; always end it so a failing test cannot hijack the real reporter's output. */
let active: EventEmitter | undefined;

function setup() {
  const clock = makeClock();
  const lines: string[] = [];
  const written: { file: string; text: string }[] = [];
  // mocha's Runner gets .stats from its stats collector; a fake runner needs it for the epilogue.
  const runner = Object.assign(new EventEmitter(), { stats: { passes: 0, failures: 0, pending: 0, duration: 0, tests: 0, suites: 0 } });
  const root: FakeSuite = { title: '', root: true, fullTitle: () => '' };
  new TimingReporter(runner as never, {
    reporterOptions: {
      clock,
      out: (line: string) => lines.push(line),
      writeFile: (file: string, text: string) => written.push({ file, text }),
      outFile: 'timings.json',
    },
  } as never);
  active = runner;
  runner.emit('start');
  const runTest = (suite: FakeSuite, title: string, ms: number): void => {
    const test = { title, parent: suite, duration: ms, speed: 'fast', slow: () => 75, fullTitle: () => `${suite.fullTitle()} ${title}` };
    runner.emit('test', test);
    clock.advance(ms);
    runner.emit('pass', test);
  };
  const inSuite = (suite: FakeSuite, body: () => void): void => {
    runner.emit('suite', suite);
    body();
    runner.emit('suite end', suite);
  };
  return { clock, lines, written, runner, root, runTest, inSuite };
}

/** A test whose reporter is always ended before mocha emits its own 'pass', so the real output is never captured. */
function scenario(name: string, fn: () => void): void {
  test(name, function () {
    // asserts: does not throw -- each scenario's `fn` carries its own assertions
    try {
      fn();
    } finally {
      active?.emit('end');
      active = undefined;
    }
  });
}

suite('Reporter (bw-qhru.3)', function () {
  scenario('a 12 s test emits exactly two still-running lines naming it', () => {
    const { lines, runner, root, runTest, inSuite } = setup();
    runner.emit('suite', root);
    inSuite(makeSuite('Slow suite', root), () => runTest(makeSuite('Slow suite', root), 'does the slow thing', 12_000));
    const beats = lines.filter((l) => l.includes('still running:'));
    assert.strictEqual(beats.length, 2, lines.join('\n'));
    assert.ok(beats.every((l) => l.includes('Slow suite does the slow thing')), beats.join('\n'));
    assert.ok(beats[0].includes('(5s)') && beats[1].includes('(10s)'), beats.join('\n'));
  });

  scenario('a 100 ms test emits no still-running line', () => {
    const { lines, runner, root, runTest, inSuite } = setup();
    runner.emit('suite', root);
    const s = makeSuite('Fast suite', root);
    inSuite(s, () => runTest(s, 'is quick', 100));
    assert.strictEqual(lines.filter((l) => l.includes('still running:')).length, 0, lines.join('\n'));
  });

  scenario('the summary lists suites in descending total time', () => {
    const { lines, runner, root, runTest, inSuite, clock } = setup();
    runner.emit('suite', root);
    const a = makeSuite('AlphaSuite', root);
    const b = makeSuite('BravoSuite', root);
    const c = makeSuite('CharlieSuite', root);
    clock.advance(2_000);
    inSuite(a, () => { runTest(a, 't1', 300); });
    inSuite(b, () => { runTest(b, 't1', 400); runTest(b, 't2', 500); });
    inSuite(c, () => { runTest(c, 't1', 100); });
    runner.emit('end');
    const summaryStart = lines.findIndex((l) => l.includes('Timing summary'));
    assert.ok(summaryStart >= 0, lines.join('\n'));
    const tail = lines.slice(summaryStart);
    const pos = (name: string): number => tail.findIndex((l) => l.includes(name));
    assert.ok(pos('BravoSuite') >= 0 && pos('BravoSuite') < pos('AlphaSuite') && pos('AlphaSuite') < pos('CharlieSuite'), tail.join('\n'));
    assert.ok(tail.some((l) => l.includes('Time to first test')), tail.join('\n'));
    assert.ok(tail.some((l) => l.includes('Slowest tests')), tail.join('\n'));
  });

  scenario('every spec line carries elapsed seconds', () => {
    const { lines, runner, root, runTest, inSuite, clock } = setup();
    runner.emit('suite', root);
    const a = makeSuite('Timed', root);
    clock.advance(1_500);
    inSuite(a, () => runTest(a, 'ok', 50));
    const checkLine = lines.find((l) => l.replace(/[[0-9;]*m/g, '').includes('ok ('));
    assert.ok(checkLine && /^\[\s*1\.6s\]/.test(checkLine), lines.join('\n'));
  });

  scenario('timings JSON has tests, suites and phases', () => {
    const { written, runner, root, runTest, inSuite } = setup();
    runner.emit('suite', root);
    const a = makeSuite('JsonSuite', root);
    inSuite(a, () => runTest(a, 'one', 250));
    runner.emit('end');
    assert.strictEqual(written.length, 1);
    assert.strictEqual(written[0].file, 'timings.json');
    const json = JSON.parse(written[0].text);
    assert.deepStrictEqual(Object.keys(json).sort(), ['phases', 'suites', 'tests']);
    assert.strictEqual(json.tests[0].title, 'JsonSuite one');
    assert.strictEqual(json.tests[0].durationMs, 250);
    assert.strictEqual(json.suites[0].name, 'JsonSuite');
    assert.strictEqual(json.suites[0].totalMs, 250);
    assert.ok('timeToFirstTestMs' in json.phases && 'totalTestMs' in json.phases);
  });
});
