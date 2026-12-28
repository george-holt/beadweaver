import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { closeFixedRedMain, CloseRedMainBackend, fileRedMain, META_RED_TIER, RedMainBackend } from '../../../dispatch/intervalChecks';
import { META_RED_SEEN, META_RED_TEST } from '../../../dispatch/conventions';
import { landedRun, testGone } from '../../../dispatch/redMainEvidence';
import { mainCondition, mainDescription, redMainBeadsOf } from '../../../views/mainCondition';

const issue = (id: string, metadata: Record<string, unknown>): Issue => ({ id, title: id, status: 'open', priority: 2, issueType: 'bug', labels: [], dependencies: [], metadata });

function store(issues: Issue[]) {
  const reasons: Record<string, string> = {};
  const backend: CloseRedMainBackend = {
    list: async () => issues,
    close: async (id, reason) => {
      reasons[id] = reason ?? '';
      issues.find((i) => i.id === id)!.status = 'closed';
    },
  };
  return { backend, reasons };
}

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-10T12:00:00Z');
const SHA = 'f84328031f84328031f84328031f84328031f843';

suite('Red main beads close on evidence from any run on main (bw-ghwn)', () => {
  // 2026-12-10: tierless beads, tests passing since, one test gone from its file, and no scheduled check ever ran.
  const chain = 'The session-end chain retries (bw-fzbt)';
  const gone = 'BASIS: the three failures held (scripts\\demo\\explainer\\assemble.test.js)';
  const stale = () => [issue('bw-xgcz', { [META_RED_TEST]: chain }), issue('bw-fvby', { [META_RED_TEST]: gone })];

  test('the 2026-12-10 case: once a run on main covers the tests or they are gone, the beads close and the row is not red', async () => {
    const issues = stale();
    const { backend, reasons } = store(issues);
    const row = () => mainDescription(mainCondition({ now: NOW, head: SHA, records: [], redMain: redMainBeadsOf(issues) }));
    assert.match(row(), /^red · 2 tests/);

    const closed = await closeFixedRedMain(
      backend,
      { failingTests: [], failedCommands: [] },
      { tier: '', source: 'baseline', sha: SHA, commands: ['npm run test:integration'] },
      undefined,
      { lastFailedIn: (t) => (t === chain ? 'npm run test:integration' : undefined), gone: async (t) => t === gone },
    );

    assert.deepStrictEqual(closed.sort(), ['bw-fvby', 'bw-xgcz']);
    assert.match(reasons['bw-xgcz'], /did not fail on main/);
    assert.match(reasons['bw-fvby'], /no longer exists/);
    assert.strictEqual(row(), 'not checked yet');
  });

  test('a run that did not run the test\'s command, or did not pass it, closes nothing', async () => {
    for (const commands of [['npm test'], [] as string[]]) {
      const { backend } = store([issue('bw-a', { [META_RED_TEST]: chain })]);
      const closed = await closeFixedRedMain(backend, { failingTests: [], failedCommands: [] }, { tier: '', source: 'baseline', sha: SHA, commands }, undefined, {
        lastFailedIn: () => 'npm run test:integration',
      });
      assert.deepStrictEqual(closed, []);
    }
  });

  test('a passing run that names a tierless bead\'s test closes it', async () => {
    const { backend } = store([issue('bw-a', { [META_RED_TEST]: 't1' })]);
    const closed = await closeFixedRedMain(backend, { failingTests: [], failedCommands: [], passingTests: ['t1'] }, { tier: 'integration', source: 'interval', sha: SHA });
    assert.deepStrictEqual(closed, ['bw-a']);
  });

  test('a GitHub CI bead is not closed by a local command that ran a test of the same name', async () => {
    const { backend } = store([issue('bw-ci', { [META_RED_TEST]: 't1', [META_RED_TIER]: 'github-ci' })]);
    const closed = await closeFixedRedMain(backend, { failingTests: [], failedCommands: [] }, { tier: '', source: 'baseline', sha: SHA, commands: ['npm test'] }, undefined, {
      lastFailedIn: () => 'npm test',
    });
    assert.deepStrictEqual(closed, []);
  });

  test('a landed bead\'s checks: the commands that passed on the newest commit, quarantined tests still counted failing', () => {
    const line = (o: Record<string, unknown>) => JSON.stringify({ at: '2026-12-10T10:00:00Z', command: 'npm test', commit: 'c2', scope: 'full', source: 'queue', beads: ['bw-x'], failingTests: [], quarantined: [], ...o });
    const log = [
      line({ command: 'npm run test:kit', commit: 'c1', source: 'verify' }),
      line({ source: 'verify', quarantined: [{ test: 'flaky', bead: 'bw-q' }] }),
      line({ command: 'npm run test:integration', failingTests: ['boom'] }),
      line({ command: 'npm run test:scripts', scope: 'narrowed' }),
      line({ command: 'npm run test:other', beads: ['bw-other'] }),
      line({ command: 'npm run test:session', source: undefined }),
      line({ command: 'skipped', commit: 'c3', rerunSkipped: 'same tree' }),
      'torn',
    ].join('\n');
    assert.deepStrictEqual(landedRun(log, 'bw-x'), { commands: ['npm test'], failingTests: ['flaky', 'boom'] });
    assert.deepStrictEqual(landedRun(log, 'bw-none'), { commands: [], failingTests: [] });
  });

  test('a test no longer exists when its file is deleted or no longer holds its name; a computed title cannot be told', async () => {
    const files: Record<string, string> = {
      'a.test.js': "test('it\\'s here', () => {});",
      'b.test.js': 'for (const n of names) test(`does ${n}`, () => {});',
    };
    const read = async (file: string) => (file === 'unreadable.test.js' ? undefined : (files[file] ?? null));
    assert.strictEqual(await testGone("it's here (a.test.js)", read), false);
    assert.strictEqual(await testGone('not here (a.test.js)', read), true);
    assert.strictEqual(await testGone('anything (deleted.test.js)', read), true);
    assert.strictEqual(await testGone('does x (b.test.js)', read), false);
    assert.strictEqual(await testGone('anything (unreadable.test.js)', read), false);
    assert.strictEqual(await testGone('a mocha full title (bw-fzbt)', read), false);
  });

  test('a row red only from Red main beads says how old the newest failure is', async () => {
    const meta: Record<string, string> = {};
    const b: RedMainBackend = {
      list: async () => [],
      create: async (input) => ({ ...issue('bw-new', {}), title: input.title }),
      setMetadata: async (_id, k, v) => void (meta[k] = v),
      updateText: async () => undefined,
    };
    await fileRedMain(b, ['t1'], SHA, undefined);
    assert.ok(Math.abs(Date.parse(meta[META_RED_SEEN]) - Date.now()) < 60_000, 'filing stamps when the failure was seen');

    const at = (ms: number) => new Date(ms).toISOString();
    const beads = redMainBeadsOf([
      { id: 'bw-old', status: 'open', createdAt: at(NOW - 200 * HOUR), metadata: { [META_RED_TEST]: 't1' } },
      { id: 'bw-seen', status: 'open', createdAt: at(NOW - 300 * HOUR), metadata: { [META_RED_TEST]: 't2', [META_RED_SEEN]: at(NOW - 5 * HOUR) } },
    ]);
    const say = (redMain: typeof beads) => mainDescription(mainCondition({ now: NOW, head: SHA, records: [], redMain }));
    assert.strictEqual(say(beads), 'red · 2 tests · no bead is fixing it yet · newest failure 5h 00m ago');
    assert.strictEqual(say([beads[0]]), 'red · 1 test · no bead is fixing it yet · newest failure 200h 00m ago');
  });
});
