import * as assert from 'assert';
import { selectShadowTiers, ShadowRuns, ShadowTier } from '../../../dispatch/shadowRuns';
import { parseJunitResults, passingNames } from '../../../dispatch/stepTests';
import { RunTag, runLogEnv } from '../../../dispatch/verifyWorkspace';

/** Shadow heavy-tier runs after merge (bw-atnb, docs/testing.md "Shadow runs after merge"). */
const TIERS: ShadowTier[] = [
  { tier: 'kit', command: 'npm run test:kit', paths: ['kit/'] },
  { tier: 'integration', command: 'npm run test:integration', paths: ['src/', '!src/webview/', '!src/test/suite/'] },
  { tier: 'e2e', command: 'npm run demo:capture', paths: ['src/webview/', 'src/views/'] },
];

const names = (tiers: readonly ShadowTier[]) => tiers.map((t) => t.tier);

suite('Shadow runs after merge (bw-atnb)', () => {
  test('selectShadowTiers: a tier runs when a changed path is under one of its paths and not under one of its !exclusions', () => {
    assert.deepStrictEqual(names(selectShadowTiers(['docs/a.md'], TIERS)), [], 'docs only: nothing heavy');
    assert.deepStrictEqual(names(selectShadowTiers(['kit/hooks/x.js'], TIERS)), ['kit']);
    assert.deepStrictEqual(names(selectShadowTiers(['src/dispatch/x.ts'], TIERS)), ['integration']);
    assert.deepStrictEqual(names(selectShadowTiers(['src/webview/a.ts'], TIERS)), ['e2e'], 'excluded from integration, selected for e2e');
    assert.deepStrictEqual(names(selectShadowTiers(['src/test/suite/a.test.ts'], TIERS)), [], 'a unit test alone: no heavy tier');
    assert.deepStrictEqual(names(selectShadowTiers(['src/views/v.ts', 'kit/a.js'], TIERS)), ['kit', 'integration', 'e2e'], 'in the configured order');
    assert.deepStrictEqual(names(selectShadowTiers(['src\\dispatch\\x.ts'], TIERS)), ['integration'], 'backslashes read as slashes');
  });

  test('AC1: each selected tier runs on the merged commit, tagged source and scope shadow with the bead id', async () => {
    const runs: Array<{ commit: string; commands: readonly string[]; tag: RunTag }> = [];
    const shadow = new ShadowRuns({
      tiers: () => TIERS,
      changedFiles: async (commit) => (commit === 'c1' ? ['kit/a.js', 'src/dispatch/b.ts'] : []),
      run: async (commit, commands, tag) => {
        runs.push({ commit, commands, tag });
        return { failedCommands: [] };
      },
    });
    shadow.enqueue('bw-a', 'c1');
    await shadow.idle();
    assert.deepStrictEqual(runs, [{ commit: 'c1', commands: ['npm run test:kit', 'npm run test:integration'], tag: { source: 'shadow', beads: ['bw-a'], scope: 'shadow' } }]);
    assert.deepStrictEqual(runLogEnv(runs[0].tag), { BW_RUN_SOURCE: 'shadow', BW_RUN_BEADS: 'bw-a', BW_RUN_SCOPE: 'shadow' }, 'the scope reaches the runners as BW_RUN_SCOPE');
  });

  test('a merge that touches no heavy tier runs nothing; no tiers configured, nothing is even diffed', async () => {
    let diffed = 0;
    let ran = 0;
    const deps = (tiers: ShadowTier[]) => ({
      tiers: () => tiers,
      changedFiles: async () => (diffed++, ['docs/a.md']),
      run: async () => (ran++, { failedCommands: [] }),
    });
    const some = new ShadowRuns(deps(TIERS));
    some.enqueue('bw-a', 'c1');
    await some.idle();
    const none = new ShadowRuns(deps([]));
    none.enqueue('bw-b', 'c2');
    await none.idle();
    assert.strictEqual(ran, 0);
    assert.strictEqual(diffed, 1, 'only the configured one looked at the diff');
  });

  test('AC2: enqueue returns at once, before the run starts or ends, and merges are run one at a time in order', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const shadow = new ShadowRuns({
      tiers: () => TIERS,
      changedFiles: async () => ['kit/a.js'],
      run: async (commit) => {
        order.push(`start ${commit}`);
        if (commit === 'c1') {
          await gate;
        }
        order.push(`end ${commit}`);
        return { failedCommands: [] };
      },
    });
    shadow.enqueue('bw-a', 'c1');
    shadow.enqueue('bw-b', 'c2');
    order.push('enqueued');
    await new Promise((r) => setTimeout(r, 10));
    assert.deepStrictEqual(order, ['enqueued', 'start c1'], 'the second waits for the first; neither held up the caller');
    release();
    await shadow.idle();
    assert.deepStrictEqual(order, ['enqueued', 'start c1', 'end c1', 'start c2', 'end c2']);
  });

  test('AC2: a failing or throwing shadow run is reported, never thrown, and the next one still runs', async () => {
    const reports: string[] = [];
    const ran: string[] = [];
    const shadow = new ShadowRuns({
      tiers: () => TIERS,
      changedFiles: async (commit) => {
        if (commit === 'bad-diff') {
          throw new Error('no such commit');
        }
        return ['kit/a.js'];
      },
      run: async (commit) => {
        ran.push(commit);
        if (commit === 'boom') {
          throw new Error('checkout failed');
        }
        return { failedCommands: commit === 'red' ? ['npm run test:kit'] : [] };
      },
      report: (m) => void reports.push(m),
    });
    assert.doesNotThrow(() => {
      shadow.enqueue('bw-a', 'bad-diff');
      shadow.enqueue('bw-b', 'boom');
      shadow.enqueue('bw-c', 'red');
      shadow.enqueue('bw-d', 'green');
    });
    await shadow.idle();
    assert.deepStrictEqual(ran, ['boom', 'red', 'green']);
    assert.strictEqual(reports.length, 4, reports.join('\n'));
    assert.match(reports[0], /bw-a.*no such commit/);
    assert.match(reports[1], /bw-b.*checkout failed/);
    assert.match(reports[2], /bw-c.*kit.*failed/);
    assert.match(reports[3], /bw-d.*kit.*passed/);
  });

  test('bw-nstj: a shadow run records per-test results, and its passing and failing tests are read back by name', async () => {
    const xml = `<testsuites><testsuite>
      <testcase classname="test" name="adds" file="src/a.test.ts"/>
      <testcase classname="test" name="subtracts" file="src/a.test.ts"><failure message="boom"/></testcase>
      <testcase classname="test" name="later"><skipped/></testcase>
    </testsuite></testsuites>`;
    const shadow = new ShadowRuns({
      tiers: () => TIERS,
      changedFiles: async () => ['kit/a.js'],
      run: async () => ({ failedCommands: ['npm run test:kit'], results: parseJunitResults(xml) }),
    });
    shadow.enqueue('bw-a', 'c1');
    await shadow.idle();
    const [set] = shadow.resultSets('bw-a');
    assert.deepStrictEqual({ bead: set.bead, commit: set.commit }, { bead: 'bw-a', commit: 'c1' });
    assert.deepStrictEqual(set.results.filter((r) => r.outcome === 'passed').map((r) => r.id), ['adds']);
    assert.deepStrictEqual(set.results.filter((r) => r.outcome === 'failed').map((r) => [r.id, r.message]), [['subtracts', 'boom']]);
    assert.strictEqual(set.results.find((r) => r.id === 'adds')?.file, 'src/a.test.ts');
    assert.deepStrictEqual(shadow.passingTests('bw-a'), ['adds']);
    assert.strictEqual(shadow.passingTests('bw-none'), undefined);
  });

  test('bw-nstj: a test that fails in one command is not a passing name even if another command passed it', () => {
    assert.deepStrictEqual(
      passingNames([
        { id: 't', outcome: 'passed' },
        { id: 't', outcome: 'failed' },
        { id: 'u', outcome: 'passed' },
        { id: 'u', outcome: 'passed' },
      ]),
      ['u'],
    );
  });
});
