import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { bisectCulprits, BisectDeps, CulpritBackend, locateCulprits } from '../../../dispatch/culprit';
import { META_CULPRIT_BEAD, META_CULPRIT_COMMIT } from '../../../dispatch/conventions';
import { META_RED_COMMIT, META_RED_SINCE, META_RED_TEST } from '../../../dispatch/intervalChecks';

// bw-zwmx.1: binary-search the first-parent commits between the last green tip and the red one for the commit
// that first made each failing test fail.

const CMDS = ['npm run test:scripts'];
const commits = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'];

/** Commits at or after `badFrom[title]` fail that title. */
function deps(badFrom: Record<string, string>) {
  const ran: string[] = [];
  const d: BisectDeps = {
    commits: async () => commits,
    run: async (sha) => {
      ran.push(sha);
      const failingTests = Object.entries(badFrom)
        .filter(([, from]) => commits.indexOf(sha) >= commits.indexOf(from))
        .map(([title]) => title);
      return { failingTests, failedCommands: [] };
    },
  };
  return { d, ran };
}

function issue(id: string, metadata: Record<string, string>, status = 'open'): Issue {
  return { id, title: id, status, priority: 2, issueType: 'bug', labels: [], dependencies: [], metadata } as Issue;
}

function backend(issues: Issue[]) {
  const meta: [string, string, string][] = [];
  const b: CulpritBackend = { list: async () => issues, setMetadata: async (id, k, v) => void meta.push([id, k, v]) };
  return { b, meta };
}

suite('culprit bisect (bw-zwmx.1)', () => {
  test('8 commits, the bad one 5th: culprit is commit 5, found in <= 4 runs', async () => {
    const { d, ran } = deps({ t1: 'c5' });
    const found = await bisectCulprits(d, CMDS, 'c0', 'c8', ['t1']);
    assert.strictEqual(found.get('t1'), 'c5');
    assert.ok(ran.length <= 4, `ran ${ran.length} times: ${ran.join(',')}`);
  });

  test('two failing titles reuse each commit\'s run: one run per commit', async () => {
    const { d, ran } = deps({ t1: 'c5', t2: 'c4' });
    const found = await bisectCulprits(d, CMDS, 'c0', 'c8', ['t1', 't2']);
    assert.strictEqual(found.get('t1'), 'c5');
    assert.strictEqual(found.get('t2'), 'c4');
    assert.strictEqual(new Set(ran).size, ran.length, `a commit ran twice: ${ran.join(',')}`);
  });

  test('a culprit commit with no bead sets culprit_commit and no culprit_bead', async () => {
    const { d } = deps({ t1: 'c5' });
    const { b, meta } = backend([issue('bw-red', { [META_RED_TEST]: 't1', [META_RED_COMMIT]: 'c8', [META_RED_SINCE]: 'c0' })]);
    await locateCulprits(b, d, CMDS, ['t1']);
    assert.deepStrictEqual(meta, [['bw-red', META_CULPRIT_COMMIT, 'c5']]);
  });

  test('a culprit commit some bead merged records that bead too', async () => {
    const { d } = deps({ t1: 'c5' });
    const { b, meta } = backend([
      issue('bw-red', { [META_RED_TEST]: 't1', [META_RED_COMMIT]: 'c8', [META_RED_SINCE]: 'c0' }),
      issue('bw-culprit', { merged_commit: 'c5' }, 'closed'),
    ]);
    await locateCulprits(b, d, CMDS, ['t1']);
    assert.deepStrictEqual(meta, [
      ['bw-red', META_CULPRIT_COMMIT, 'c5'],
      ['bw-red', META_CULPRIT_BEAD, 'bw-culprit'],
    ]);
  });

  test('no red_main_since: no bisect, nothing recorded', async () => {
    const { d, ran } = deps({ t1: 'c5' });
    const { b, meta } = backend([issue('bw-red', { [META_RED_TEST]: 't1', [META_RED_COMMIT]: 'c8' })]);
    await locateCulprits(b, d, CMDS, ['t1']);
    assert.deepStrictEqual(ran, []);
    assert.deepStrictEqual(meta, []);
  });
});
