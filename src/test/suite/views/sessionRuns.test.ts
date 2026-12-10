import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import type { RunRecord } from '../../../dispatch/runRecord';
import { agentRunsInProgress, agentRunsOf, agentRunsSummary, clockTime, foldAgentRuns, SESSION_GROUP_TITLE } from '../../../dispatch/sessionRuns';
import { deriveDispatch } from '../../../dispatch/model/dispatch';
import type { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { backgroundRunRows, failureLabel } from '../../../views/backgroundRunsModel';
import { beadRuns } from '../../../views/beadRunsModel';
import { runsSection } from '../../../views/beadRunsHtml';
import { cardLook } from '../../../views/dispatchGraphModel';
import { allBeadNodes } from '../../../views/dispatchTreeModel';
import { mergeChecksOf } from '../../../views/mergeChecksModel';
import { agentRunsCard } from '../../../views/decisionHtml';
import { LIVE_SESSIONS, NOW as FIXTURE_NOW, syntheticIssues } from '../dispatch/model/fixture';

// bw-dnek: the bead shows what the agent ran in its session.

const NOW = Date.parse('2026-12-08T12:00:00Z');
const iso = (ms: number): string => new Date(ms).toISOString();
const ago = (min: number): number => NOW - min * 60_000;

const gate = (o: Partial<RunRecord> & { id: string }): RunRecord => ({
  check: 'verify',
  source: 'verify',
  beads: ['bw-aaaa'],
  state: 'passed',
  startedAt: iso(ago(60)),
  endedAt: iso(ago(56)),
  commands: [],
  log: `/runs/${o.id}.log`,
  ...o,
});

/** A record as the kit's wrapper writes it (kit/scripts/session-run.js). */
const agent = (id: string, command: string, startMin: number, endMin: number | undefined, exitCode?: number, over: Partial<RunRecord> = {}): RunRecord => ({
  id,
  check: 'session',
  source: 'agent',
  agent: true,
  beads: ['bw-aaaa'],
  state: endMin === undefined ? 'running' : exitCode === 0 ? 'passed' : 'failed',
  startedAt: iso(ago(startMin)),
  ...(endMin !== undefined ? { endedAt: iso(ago(endMin)) } : {}),
  commands: [{ command, startedAt: iso(ago(startMin)), ...(endMin !== undefined ? { endedAt: iso(ago(endMin)), exitCode } : {}) }],
  log: `/runs/${id}.log`,
  recognisedAs: 'runner',
  ...over,
});

const sessionGroup = (records: RunRecord[]) => beadRuns({ beadId: 'bw-aaaa', now: NOW, records, merged: true }).groups.find((g) => g.id === 'session');

suite('session runs group (bw-dnek)', () => {
  test('the Runs list has a group headed "Run by the agent, not evidence" listing each command with its state and time', () => {
    const view = beadRuns({ beadId: 'bw-aaaa', now: NOW, records: [agent('a', 'npm test', 30, 29, 0), agent('b', 'node --test x.test.js', 20, 19, 1)] });
    const g = view.groups.find((x) => x.id === 'session')!;
    assert.strictEqual(g.title, 'Run by the agent, not evidence');
    assert.strictEqual(g.title, SESSION_GROUP_TITLE);
    assert.deepStrictEqual(g.runs.map((r) => r.label), ['npm test', 'node --test x.test.js']);
    assert.strictEqual(g.runs[0].state, 'passed');
    assert.strictEqual(g.runs[0].stateWords, `passed in 1m at ${clockTime(ago(30))}`);
    assert.strictEqual(g.runs[1].stateWords, `failed in 1m at ${clockTime(ago(20))}`);
    assert.strictEqual(g.runs[0].logPath, '/runs/a.log');
    assert.strictEqual(view.empty, false);
  });

  test('repeats of one command fold into a row with a count that expands to each run', () => {
    const records = [agent('a', 'npm test', 50, 49, 1), agent('b', 'npm test', 40, 39, 1), agent('c', 'npm test', 30, 29, 0), agent('d', 'npm run lint', 35, 34, 0)];
    const g = sessionGroup(records)!;
    assert.deepStrictEqual(g.runs.map((r) => [r.label, r.count]), [['npm run lint', 1], ['npm test', 3]]);
    const folded = g.runs.find((r) => r.label === 'npm test')!;
    assert.strictEqual(folded.stateWords, `3 runs: 2 failed, then 1 passed, last ${clockTime(ago(30))}`);
    assert.deepStrictEqual(folded.sessionRuns!.map((r) => [r.id, r.state]), [['a', 'failed'], ['b', 'failed'], ['c', 'passed']], 'each run, oldest first');
    assert.ok(folded.sessionRuns!.every((r) => r.logPath === `/runs/${r.id}.log`), 'each run opens its own log');
    assert.strictEqual(g.runs.find((r) => r.label === 'npm run lint')!.sessionRuns, undefined, 'a command run once is a plain row');
  });

  test('a run still going says so, and the agent\'s runs never join Merge gate or After merge', () => {
    const records = [agent('live', 'npm test', 3, undefined), gate({ id: 'v' }), gate({ id: 'm', check: 'shadow', source: 'shadow' })];
    const view = beadRuns({ beadId: 'bw-aaaa', now: NOW, records, merged: true });
    assert.deepStrictEqual(view.groups.map((g) => [g.id, g.runs.length]), [['merge-gate', 1], ['after-merge', 1], ['session', 1]]);
    assert.strictEqual(view.groups[2].runs[0].stateWords, `running 3m since ${clockTime(ago(3))}`);
  });

  test('another bead\'s agent runs are not listed, and a bead with none has no session group', () => {
    const view = beadRuns({ beadId: 'bw-aaaa', now: NOW, records: [agent('x', 'npm test', 9, 8, 0, { beads: ['bw-zzzz'] })] });
    assert.strictEqual(view.groups.find((g) => g.id === 'session')?.runs.length ?? 0, 0);
    assert.strictEqual(view.empty, true);
  });

  test('the page writes the heading, the count and each run\'s state in words', () => {
    const records = [agent('a', 'npm test', 50, 49, 1), agent('b', 'npm test', 40, 39, 0)];
    const html = runsSection(beadRuns({ beadId: 'bw-aaaa', now: NOW, records }));
    assert.match(html, /Run by the agent, not evidence/);
    assert.match(html, /<code>npm test<\/code>/, 'the command, as code');
    assert.match(html, /2 runs: 1 failed, then 1 passed, last /);
    assert.match(html, /data-log="\/runs\/a\.log"/, 'the folded run\'s own log');
    assert.match(html, /aria-expanded="false"/, 'the fold starts closed');
  });
});

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const derive = (sessionRuns?: Map<string, number>) =>
  deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: FIXTURE_NOW, ...(sessionRuns ? { sessionRuns } : {}) }, PREFS);

suite('card word session runs (bw-dnek)', () => {
  test('the agent\'s runs in progress are counted per bead, background ones included, finished ones not', () => {
    const records = [
      agent('a', 'npm test', 3, undefined),
      agent('b', 'npm test', 2, undefined, undefined, { beads: ['bw-aaaa'] }),
      agent('c', 'npm test', 9, 8, 0),
      agent('old', 'npm test', 60 * 30, undefined), // a killed wrapper: over a day old, not live
      gate({ id: 'g', state: 'running', endedAt: undefined }),
    ];
    assert.deepStrictEqual([...agentRunsInProgress(records, NOW)], [['bw-aaaa', 2]]);
    assert.strictEqual(agentRunsOf(records, 'bw-aaaa', NOW).length, 4);
  });

  test('a working bead\'s card, tree row and word read "Working" with the number of runs in progress', () => {
    const m = derive(new Map([['bw-run', 2]]));
    const item = m.items.find((i) => i.id === 'bw-run')!;
    assert.strictEqual(cardLook(item).word, 'Working · 2 runs in progress');
    assert.match(allBeadNodes(m).find((n) => n.id === 'bw-run')!.description, /^Working · 2 runs in progress/);
  });

  test('one run reads "1 run in progress"; none, or another bead\'s, leaves the word as it was', () => {
    assert.strictEqual(cardLook(derive(new Map([['bw-run', 1]])).items.find((i) => i.id === 'bw-run')!).word, 'Working · 1 run in progress');
    const plain = cardLook(derive().items.find((i) => i.id === 'bw-run')!).word;
    assert.strictEqual(cardLook(derive(new Map([['bw-run', 0]])).items.find((i) => i.id === 'bw-run')!).word, plain);
    assert.strictEqual(cardLook(derive(new Map([['bw-other', 3]])).items.find((i) => i.id === 'bw-run')!).word, plain);
  });

  test('a bead that is not in its session keeps its own word', () => {
    const m = derive(new Map(m0ids()));
    for (const i of m.items.filter((x) => x.state !== 'in-session' && x.state !== 'retrying')) {
      assert.ok(!/in progress/.test(cardLook(i).word), `${i.id}: ${cardLook(i).word}`);
    }
  });
});

function m0ids(): Array<[string, number]> {
  return syntheticIssues().map((i): [string, number] => [i.id, 4]);
}

suite('what the session saw (bw-dnek)', () => {
  const finishedRed = (test: string) => ({
    id: 'r1',
    source: 'queue',
    tier: 'unit',
    command: 'npm test',
    passed: 3,
    failed: 1,
    skipped: 0,
    failingTests: [test],
    durationMs: 1000,
    endedAt: NOW - 60_000,
    beads: ['bw-aaaa'],
  });
  const rows = (records: RunRecord[], logs: Record<string, string>, test = 'parses the header') =>
    backgroundRunRows({
      now: NOW,
      slots: [],
      finished: [finishedRed(test)],
      redMainTests: new Set(),
      priority: { sessions: 0, merging: 0, background: 0 } as never,
      records,
      readSessionLog: (p) => logs[p],
    });

  test('a test that passed in the session says when', () => {
    const records = [agent('a', 'node --test', 30, 29, 0)];
    const [row] = rows(records, { '/runs/a.log': '✔ parses the header (1ms)\n✔ other (2ms)\n' });
    assert.strictEqual(row.failures![0].saw, `passed in the session at ${clockTime(ago(30))}`);
    assert.match(failureLabel(row.failures![0]), /parses the header — new with this bead · passed in the session at \d\d:\d\d/);
  });

  test('a test that failed in the session says it failed there too', () => {
    const [row] = rows([agent('a', 'node --test', 30, 29, 1)], { '/runs/a.log': '✖ parses the header (1ms)\n' });
    assert.strictEqual(row.failures![0].saw, 'failed in the session too');
  });

  test('a test no agent run names was never run in the session', () => {
    const [row] = rows([agent('a', 'node --test', 30, 29, 0)], { '/runs/a.log': '✔ something else\n' });
    assert.strictEqual(row.failures![0].saw, 'never run in the session');
    const [none] = rows([], {});
    assert.strictEqual(none.failures![0].saw, 'never run in the session', 'no agent runs at all');
  });

  test('the newest run that names the test decides; another bead\'s runs do not count', () => {
    const records = [agent('old', 'node --test', 50, 49, 0), agent('new', 'node --test', 20, 19, 1), agent('else', 'node --test', 5, 4, 0, { beads: ['bw-zzzz'] })];
    const [row] = rows(records, { '/runs/old.log': 'ok 1 - parses the header\n', '/runs/new.log': 'not ok 1 - parses the header\n', '/runs/else.log': 'ok 1 - parses the header\n' });
    assert.strictEqual(row.failures![0].saw, 'failed in the session too');
  });

  test('nothing is said without a way to read the session\'s logs', () => {
    const [row] = backgroundRunRows({ now: NOW, slots: [], finished: [finishedRed('t')], redMainTests: new Set(), priority: {} as never });
    assert.strictEqual(row.failures![0].saw, undefined);
    assert.strictEqual(failureLabel(row.failures![0]), 't — new with this bead');
  });
});

suite('agent runs are not evidence (bw-dnek)', () => {
  const verify = gate({ id: 'v', commands: [{ command: 'npm test', startedAt: iso(ago(60)), endedAt: iso(ago(56)), exitCode: 1, logLine: 1 }], state: 'failed' });
  const agentRecords = [agent('a', 'npm test', 70, 69, 0), agent('b', 'npm test', 40, 39, 0), agent('c', 'npm run lint', 38, 37, 1)];

  test('the Merge screen lists the agent\'s runs below the checks, collapsed, with a one-line summary', () => {
    const html = agentRunsCard(agentRecords, 'bw-aaaa', NOW);
    assert.match(html, /<details class="agent-runs">/);
    assert.ok(!/<details class="agent-runs" open/.test(html), 'collapsed');
    assert.match(html, /<summary>Run by the agent, not evidence: 3 runs: 2 passed, 1 failed<\/summary>/);
    assert.match(html, /<code>npm test<\/code>[^]*2 runs: 2 passed, last /);
    assert.match(html, /data-log="\/runs\/c\.log"/);
    assert.strictEqual(agentRunsCard([], 'bw-aaaa', NOW), '');
  });

  // bw-xyyk: one line per command, with its pass and fail counts and last time; a dead run is not "running".
  test('one line per command: a trailing 2>&1 is the same command, and the line carries the counts and the last time', () => {
    const records = [
      ...Array.from({ length: 4 }, (_, i) => agent(`f${i}`, i % 2 ? 'npm test 2>&1' : 'npm test', 100 - i * 10, 99 - i * 10, 1)),
      ...Array.from({ length: 10 }, (_, i) => agent(`p${i}`, i % 2 ? 'npm test' : 'npm test 2>&1', 50 - i * 4, 49 - i * 4, 0)),
    ];
    const folds = foldAgentRuns(agentRunsOf(records, 'bw-aaaa', NOW));
    assert.strictEqual(folds.length, 1, 'with and without 2>&1 is one command');
    assert.strictEqual(folds[0].command, 'npm test');
    assert.strictEqual(folds[0].count, 14);
    assert.strictEqual(folds[0].words, `14 runs: 4 failed, then 10 passed, last ${clockTime(ago(50 - 9 * 4))}`);
  });

  test('a run still marked running past its timeout reads as stopped responding, not running, and is not counted in progress', () => {
    const records = [agent('dead', 'npm test', 209, undefined), agent('live', 'npm test', 5, undefined)];
    const [dead, live] = agentRunsOf(records, 'bw-aaaa', NOW);
    assert.strictEqual(dead.state, 'stopped');
    assert.strictEqual(dead.words, `stopped responding (started ${clockTime(ago(209))}, no end recorded)`);
    assert.ok(!/running/.test(dead.words));
    assert.strictEqual(live.state, 'running');
    assert.deepStrictEqual([...agentRunsInProgress(records, NOW)], [['bw-aaaa', 1]]);
    assert.strictEqual(agentRunsSummary([dead, live]), '2 runs: 1 running, 1 stopped');
  });

  test('no agent run changes what Build and tests or Re-check concludes', () => {
    const without = mergeChecksOf([verify], [], 'bw-aaaa', NOW);
    const withAgent = mergeChecksOf([verify, ...agentRecords], [], 'bw-aaaa', NOW);
    assert.deepStrictEqual(withAgent, without);
    assert.deepStrictEqual(withAgent.map((r) => [r.name, r.state]), [['Build and tests', 'failed']], 'a passing agent run does not turn the failed check green or add a row');
    const onlyAgent = mergeChecksOf(agentRecords, [], 'bw-aaaa', NOW);
    assert.deepStrictEqual(onlyAgent, [], 'agent runs alone are not a check');
  });

  test('the code that decides a verdict never reads the agent\'s records', () => {
    const dir = path.resolve(__dirname, '..', '..', '..', '..', 'src', 'dispatch');
    const deciders = fs.readdirSync(dir).filter((n) => /^(verify|mergeQueue|mergeGit|landChecks|mainBaseline)[A-Za-z]*\.ts$/.test(n));
    assert.ok(deciders.length >= 3, `found ${deciders.join(', ')}`);
    for (const name of deciders) {
      assert.ok(!/sessionRuns|isAgentRun|agentRunsOf/.test(fs.readFileSync(path.join(dir, name), 'utf8')), `${name} must not read the agent's runs`);
    }
  });
});
