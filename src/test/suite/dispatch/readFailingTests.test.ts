import * as assert from 'assert';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { cleanTreeId, readFailingTests } from '../../../dispatch/verifyWorkspace';

/**
 * bw-eqwu: a run's `commit` in runs.jsonl is only HEAD. A bead session running tests in its worktree at main's tip,
 * with its own uncommitted edits, logs the same commit as a clean run of main -- so its failures were read as main's
 * and filed as Red main beads (bw-psfe, bw-afwj: 91e560e6, logged from bead/bw-jztx.9). The line's `treeId` (HEAD plus
 * the uncommitted diff) tells them apart: only a run on the clean commit speaks for it.
 */

// Unit tier: no processes. Outside a git repo the shared log resolves to <dir>/test-results/runs.jsonl.
const commit = '91e560e6d51f3804ea7cdd763fb6a6fbfc17ed17';

suite('readFailingTests (bw-eqwu)', () => {
  let dir: string;

  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-eqwu-'));
    fs.mkdirSync(path.join(dir, 'test-results'));
  });
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  const log = (...lines: object[]) => fs.writeFileSync(path.join(dir, 'test-results', 'runs.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');

  test('cleanTreeId is what measure.treeId gives a tree with no uncommitted changes', () => {
    assert.strictEqual(cleanTreeId(commit), crypto.createHash('sha256').update(commit).update('\0').digest('hex').slice(0, 16));
  });

  test('a failing run on a dirty tree at the same commit is not main failing', async () => {
    log({ at: '2026-11-01T07:51:30Z', command: 'npm test', commit, treeId: 'dirtydirtydirty00', branch: 'bead/bw-jztx.9', failingTests: ['bead only'] });
    assert.strictEqual(await readFailingTests(dir, commit), undefined);
  });

  test('a clean run at the commit counts; a later dirty run on top of it does not replace it', async () => {
    log(
      { at: '2026-11-01T07:49:00Z', command: 'npm test', commit, treeId: cleanTreeId(commit), failingTests: ['real failure'] },
      { at: '2026-11-01T07:52:00Z', command: 'npm test', commit, treeId: 'dirtydirtydirty00', failingTests: ['bead only'] },
    );
    assert.deepStrictEqual(await readFailingTests(dir, commit), ['real failure']);
  });

  test('a line with no treeId still counts', async () => {
    log({ at: '2026-11-01T07:49:00Z', command: 'check', commit, failingTests: ['t'] });
    assert.deepStrictEqual(await readFailingTests(dir, commit), ['t']);
  });
});
