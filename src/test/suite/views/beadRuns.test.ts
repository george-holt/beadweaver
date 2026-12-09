import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readBeadRuns } from '../../../views/beadRunsSource';
import type { AiReviewRecord } from '../../../dispatch/aiReview';
import type { RunRecord } from '../../../dispatch/runRecord';
import { beadRuns, treeMove, type BeadRunRow, type TreeItemState } from '../../../views/beadRunsModel';
import { runsSection } from '../../../views/beadRunsHtml';
import { renderBeadPanel } from '../../../views/beadPanelHtml';
import type { Issue } from '../../../backend/types';

// bw-vezu: every run for a bead in one list on the bead panel.

const NOW = Date.parse('2026-12-08T12:00:00Z');
const iso = (ms: number): string => new Date(ms).toISOString();
const ago = (min: number): number => NOW - min * 60_000;

const record = (o: Partial<RunRecord> & { id: string }): RunRecord => ({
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

const cmd = (command: string, from: number, to: number, exitCode: number, logLine: number) => ({
  command,
  startedAt: iso(ago(from)),
  endedAt: iso(ago(to)),
  exitCode,
  logLine,
});

const issue = (o: Partial<Issue> = {}): Issue => ({ id: 'bw-aaaa', title: 't', status: 'open', priority: 2, issueType: 'task', dependencies: [], ...o });
const labels = (rows: BeadRunRow[]): string[] => rows.map((r) => r.label);

suite('bead runs list (bw-vezu)', () => {
  test('lists the bead\'s own runs in time order, grouped Merge gate and After merge', () => {
    const records = [
      record({ id: 'late', check: 'queue', source: 'queue', startedAt: iso(ago(30)), endedAt: iso(ago(28)) }),
      record({ id: 'early', startedAt: iso(ago(90)), endedAt: iso(ago(86)) }),
      record({ id: 'other', beads: ['bw-zzzz'], startedAt: iso(ago(80)), endedAt: iso(ago(79)) }),
      record({ id: 'main', check: 'shadow', source: 'shadow', startedAt: iso(ago(10)), endedAt: iso(ago(8)) }),
    ];
    const view = beadRuns({ beadId: 'bw-aaaa', now: NOW, records, merged: true });
    assert.deepStrictEqual(view.groups.map((g) => g.title), ['Merge gate', 'After merge']);
    assert.deepStrictEqual(labels(view.groups[0].runs), ['Build and tests', 'Re-check'], 'oldest first, another bead\'s run left out');
    assert.deepStrictEqual(labels(view.groups[1].runs), ['Post-merge check']);
    assert.strictEqual(view.empty, false);
  });

  test('each run says its state in words and expands to its steps as the Checks view does', () => {
    const rec = record({
      id: 'gate',
      planned: ['npm ci', 'npm test', 'npm run lint'],
      commands: [cmd('npm ci', 60, 59, 0, 1), cmd('npm test', 59, 56, 1, 4)],
      state: 'failed',
    });
    const [row] = beadRuns({ beadId: 'bw-aaaa', now: NOW, records: [rec] }).groups[0].runs;
    assert.strictEqual(row.stateWords, 'failed in 4m');
    assert.deepStrictEqual(row.steps.map((s) => [s.n, s.command, s.state]), [
      [1, 'npm ci', 'done'],
      [2, 'npm test', 'failed'],
      [3, 'npm run lint', 'not-run'],
    ]);
    assert.strictEqual(row.stepWords, 'failed at step 2 of 3: npm test', 'a failed run names its failed step on the row, with no click');
  });

  test('a run that could not start reads "could not run", a live one how long it has run', () => {
    const records = [
      record({ id: 'a', state: 'failed', couldNotRun: 'git checkout failed', startedAt: iso(ago(50)) }),
      record({ id: 'b', state: 'running', endedAt: undefined, startedAt: iso(ago(3)) }),
    ];
    const [a, b] = beadRuns({ beadId: 'bw-aaaa', now: NOW, records }).groups[0].runs;
    assert.strictEqual(a.state, 'could-not-run');
    assert.strictEqual(a.stateWords, 'could not run: git checkout failed');
    assert.strictEqual(b.stateWords, 'running 3m');
  });

  test('the rendered list carries the state words and the failed step, and opens failed runs', () => {
    const rec = record({ id: 'gate', planned: ['npm test'], commands: [cmd('npm test', 60, 56, 1, 1)], state: 'failed' });
    const html = runsSection(beadRuns({ beadId: 'bw-aaaa', now: NOW, records: [rec] }));
    assert.match(html, /Merge gate/);
    assert.match(html, /failed in 4m/);
    assert.match(html, /failed at step 1 of 1: npm test/);
    assert.match(html, /aria-expanded="true"[^>]*data-log="\/runs\/gate\.log"/, 'a failed run starts open, so its steps need no click');
  });

  test('nothing to list says so', () => {
    const view = beadRuns({ beadId: 'bw-aaaa', now: NOW, records: [] });
    assert.strictEqual(view.empty, true);
    assert.match(runsSection(view), /No runs recorded/);
  });
});

suite('bead runs after merge (bw-vezu)', () => {
  const main = (o: Partial<RunRecord> & { id: string }): RunRecord =>
    record({ check: 'shadow', source: 'shadow', beads: [], startedAt: iso(ago(20)), endedAt: iso(ago(18)), ...o });

  test('shows each run on main that covered the bead\'s commit, and none before it has merged', () => {
    const records = [main({ id: 'covers', commit: 'c2' }), main({ id: 'before', commit: 'c0' })];
    const covers = (c: string): boolean => c === 'c2';
    const merged = beadRuns({ beadId: 'bw-aaaa', now: NOW, records, merged: true, covers });
    assert.deepStrictEqual(merged.groups[1].runs.map((r) => r.id), ['run:covers']);
    const unmerged = beadRuns({ beadId: 'bw-aaaa', now: NOW, records, merged: false, covers });
    assert.strictEqual(unmerged.groups[1].runs.length, 0, 'a bead that has not merged has no run on main');
  });

  test('a run covering several beads says how many', () => {
    const rec = main({ id: 'many', commit: 'c2', beads: ['bw-aaaa', 'bw-bbbb', 'bw-cccc'] });
    const [row] = beadRuns({ beadId: 'bw-aaaa', now: NOW, records: [rec], merged: true }).groups[1].runs;
    assert.strictEqual(row.coversWords, 'covers 3 beads');
    assert.match(runsSection(beadRuns({ beadId: 'bw-aaaa', now: NOW, records: [rec], merged: true })), /covers 3 beads/);
  });

  test('a run that covers only this bead says nothing about others', () => {
    const [row] = beadRuns({ beadId: 'bw-aaaa', now: NOW, records: [main({ id: 'one', commit: 'c2', beads: ['bw-aaaa'] })], merged: true }).groups[1].runs;
    assert.strictEqual(row.coversWords, undefined);
  });
});

suite('bead runs after merge, read from the run directory (bw-vezu)', () => {
  test('keeps the bead\'s own runs and the main runs whose commit contains its merged commit', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-vezu-runs-'));
    try {
      const write = (r: RunRecord): void => fs.writeFileSync(path.join(dir, `${r.id}.json`), JSON.stringify(r));
      write(record({ id: 'mine' }));
      write(record({ id: 'covering', check: 'shadow', source: 'shadow', beads: [], commit: 'after' }));
      write(record({ id: 'earlier', check: 'shadow', source: 'shadow', beads: [], commit: 'before' }));
      write(record({ id: 'theirs', beads: ['bw-zzzz'] }));
      const asked: string[] = [];
      const read = await readBeadRuns(
        { runsDir: async () => dir, isAncestor: async (a, c) => (asked.push(`${a}<${c}`), c === 'after') },
        issue({ metadata: { merged_commit: 'mc' } }),
      );
      assert.deepStrictEqual(read.records.map((r) => r.id).sort(), ['covering', 'mine']);
      assert.deepStrictEqual([...read.covered], ['after']);
      assert.ok(asked.every((q) => q.startsWith('mc<')), 'asked against the merged commit');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a bead that has not merged asks git nothing and shows no run on main', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-vezu-runs-'));
    try {
      fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(record({ id: 'a', check: 'shadow', source: 'shadow', beads: [], commit: 'x' })));
      let asked = 0;
      const read = await readBeadRuns({ runsDir: async () => dir, isAncestor: async () => (asked++, true) }, issue());
      assert.strictEqual(asked, 0);
      assert.deepStrictEqual(read.records, []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('no run directory reads as no runs', async () => {
    const read = await readBeadRuns({ runsDir: async () => undefined, isAncestor: async () => false }, issue());
    assert.deepStrictEqual(read, { records: [], covered: new Set() });
  });
});

suite('bead panel verify and review folded (bw-vezu)', () => {
  const review: AiReviewRecord = {
    findings: [
      { severity: 'high', summary: 'drops the lock', file: 'src/a.ts', line: 7 },
      { severity: 'low', summary: 'rename this' },
    ],
    cost: 0.4,
    at: iso(ago(40)),
    effort: 'medium',
    holdAt: 'high',
  };
  const verify = JSON.stringify({ passed: false, reason: 'tests red', at: iso(ago(70)), logPath: '/old/verify.log' });
  const withRecords = (records: RunRecord[]): string =>
    renderBeadPanel({ kind: 'bead', issue: issue({ metadata: { verify, ai_review: JSON.stringify(review) } }), runs: records, now: NOW });

  test('the panel has no Verify or AI review section of its own', () => {
    const html = withRecords([]);
    assert.ok(!/<h2>Verify<\/h2>/.test(html) && !/<h2>AI review<\/h2>/.test(html));
    assert.match(html, /<h2 id="runs">Runs<\/h2>/);
  });

  test('a verify with no run record keeps a row, with its verdict, checks and log opened from the row', () => {
    const html = withRecords([]);
    assert.match(html, /Verify: FAILED \(.*\): tests red/);
    assert.match(html, /data-log="\/old\/verify\.log"/);
  });

  test('with a verify run record, the record is the row and the verdict line sits under it', () => {
    const rec = record({ id: 'v', state: 'failed', commands: [cmd('npm test', 75, 71, 1, 1)], planned: ['npm test'], startedAt: iso(ago(75)), endedAt: iso(ago(71)) });
    const view = beadRuns({ beadId: 'bw-aaaa', now: NOW, records: [rec], verify: { passed: false, headline: 'Verify: FAILED: tests red' } });
    const gate = view.groups[0].runs;
    assert.strictEqual(gate.filter((r) => r.label === 'Build and tests').length, 1, 'one row, not a record and a duplicate');
    assert.deepStrictEqual(gate[0].details, ['Verify: FAILED: tests red']);
    assert.strictEqual(gate[0].logPath, '/runs/v.log');
  });

  test('the AI review is a row in the gate group, its findings under it', () => {
    const html = withRecords([]);
    assert.match(html, /AI review/);
    assert.match(html, /failed: 2 findings/);
    assert.match(html, /<strong>high<\/strong> <code>src\/a\.ts:7<\/code>: drops the lock/);
    assert.match(html, /<strong>low<\/strong>: rename this/);
  });

  test('a review that could not run says why, and one that found nothing says so', () => {
    const none = beadRuns({ beadId: 'bw-aaaa', now: NOW, records: [], review: { ...review, findings: [] } }).groups[0].runs[0];
    assert.strictEqual(none.stateWords, 'passed: found nothing');
    const err = beadRuns({ beadId: 'bw-aaaa', now: NOW, records: [], review: { ...review, findings: [], error: 'no reviewer' } }).groups[0].runs[0];
    assert.strictEqual(err.stateWords, 'could not run: no reviewer');
  });

  test('a verify value that is only text is shown as recorded', () => {
    const html = renderBeadPanel({ kind: 'bead', issue: issue({ metadata: { verify: '12 pass, 0 fail' } }), now: NOW });
    assert.match(html, /12 pass, 0 fail/);
    assert.match(html, />recorded</);
  });
});

suite('bead runs keyboard (bw-vezu)', () => {
  // Group (open) > run A (open) > step, step > run B (closed) > step (hidden: not in the list) > then a group closed.
  const items: TreeItemState[] = [
    { level: 1, expandable: true, expanded: true, opensLog: false },
    { level: 2, expandable: true, expanded: true, opensLog: true },
    { level: 3, expandable: false, expanded: false, opensLog: true },
    { level: 3, expandable: false, expanded: false, opensLog: true },
    { level: 2, expandable: true, expanded: false, opensLog: true },
  ];

  test('Down and Up move through the visible rows and stop at the ends', () => {
    assert.deepStrictEqual(treeMove(items, 0, 'ArrowDown'), { focus: 1 });
    assert.deepStrictEqual(treeMove(items, 2, 'ArrowUp'), { focus: 1 });
    assert.strictEqual(treeMove(items, 4, 'ArrowDown'), undefined);
    assert.strictEqual(treeMove(items, 0, 'ArrowUp'), undefined);
    assert.deepStrictEqual(treeMove(items, 2, 'Home'), { focus: 0 });
    assert.deepStrictEqual(treeMove(items, 2, 'End'), { focus: 4 });
  });

  test('Right opens a closed run, then steps into it; Left closes an open one, then steps out to its parent', () => {
    assert.deepStrictEqual(treeMove(items, 4, 'ArrowRight'), { expand: 4 });
    assert.deepStrictEqual(treeMove(items, 1, 'ArrowRight'), { focus: 2 });
    assert.deepStrictEqual(treeMove(items, 1, 'ArrowLeft'), { collapse: 1 });
    assert.deepStrictEqual(treeMove(items, 3, 'ArrowLeft'), { focus: 1 });
    assert.deepStrictEqual(treeMove(items, 4, 'ArrowLeft'), { focus: 0 });
    assert.strictEqual(treeMove(items, 2, 'ArrowRight'), undefined, 'a step has nothing to open');
  });

  test('Enter opens the log of a run or a step, and opens or closes a group', () => {
    assert.deepStrictEqual(treeMove(items, 1, 'Enter'), { open: 1 });
    assert.deepStrictEqual(treeMove(items, 3, 'Enter'), { open: 3 });
    assert.deepStrictEqual(treeMove(items, 0, 'Enter'), { collapse: 0 });
  });

  test('the page script carries the same rules, so the keys work with no mouse', () => {
    const html = renderBeadPanel({ kind: 'bead', issue: issue(), now: NOW }, 'n0nce');
    assert.ok(html.includes('function treeMove(items, at, key)'), 'the script embeds the tested function');
    assert.match(html, /tree\.addEventListener\('keydown'/);
    assert.match(html, /type: 'openRunLog'/);
  });

  test('every row can take focus and a list with a row has exactly one tab stop', () => {
    const rec = record({ id: 'gate', planned: ['npm test'], commands: [cmd('npm test', 60, 56, 0, 1)] });
    const html = runsSection(beadRuns({ beadId: 'bw-aaaa', now: NOW, records: [rec] }));
    assert.strictEqual((html.match(/role="treeitem"/g) ?? []).length, (html.match(/tabindex="-1"/g) ?? []).length, 'rows start off the tab order; the script gives the first the one tab stop');
    assert.match(html, /role="tree"/);
    assert.match(html, /aria-label="Runs for this bead/);
  });
});
