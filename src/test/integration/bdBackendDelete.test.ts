import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { BackendError } from '../../backend/types';
import { initPreparedStore } from '../preparedStore';

/** Same sealed-off settings as bdBackendRealBd.test.ts, against a throwaway embedded workspace. */
const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

function bdInstalled(): boolean {
  try {
    execFileSync('bd', ['--version'], { shell: process.platform === 'win32', stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * BdBackend's delete/dependents contract against a real bd (bw-yzwf.7): what `delete` and
 * `dependents` are entitled to rely on. bd 1.3.1's own dependency handling is counter-intuitive
 * enough to be worth pinning here rather than trusting from memory: a plain `--force` delete does
 * NOT fail on a dependent, it *orphans* it (deletes anyway, dropping the link) — so the only way to
 * get "refuse, leave the issue alone" is a `--dry-run` check first, before the real `--force` delete.
 */
suite('BdBackend delete contract (bw-yzwf.7)', function () {
  this.timeout(120000);
  let dir = '';
  let backend: BdBackend;
  let opts: { cwd: string; shell: boolean; stdio: 'ignore'; env: NodeJS.ProcessEnv };

  suiteSetup(async function () {
    if (!bdInstalled()) {
      console.log('SKIPPED: bd is not installed, so the real-bd delete contract cannot run');
      this.skip();
    }
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-deletecontract-'));
    opts = { cwd: dir, shell: process.platform === 'win32', stdio: 'ignore' as const, env: { ...process.env, ...ENV } };
    execFileSync('git', ['init', '-q', '.'], opts);
    initPreparedStore(['--prefix', 'zz', '--non-interactive'], opts);
    backend = new BdBackend(dir, execBd, async () => ENV);
  });

  suiteTeardown(() => {
    if (dir) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Windows can keep the embedded store's files locked a moment; a leftover temp directory is not a failure.
      }
    }
  });

  test('deletes a bead with no dependents; show then rejects command-failed', async () => {
    const bead = await backend.create({ title: 'lonely', priority: 2, issueType: 'task' });
    await backend.delete(bead.id);
    await assert.rejects(backend.show(bead.id), (e: BackendError) => e.kind === 'command-failed');
  });

  test('deleting a bead that has a dependent rejects with bd\'s message and the bead still exists', async () => {
    const parent = await backend.create({ title: 'parent', priority: 2, issueType: 'task' });
    const child = await backend.create({ title: 'child', priority: 2, issueType: 'task' });
    execFileSync('bd', ['dep', 'add', child.id, parent.id], opts); // child depends on parent -> parent has a dependent

    await assert.rejects(backend.delete(parent.id), (e: BackendError) => e.kind === 'command-failed' && /dependents/.test(e.message));
    const stillThere = await backend.show(parent.id);
    assert.strictEqual(stillThere.id, parent.id);
  });

  test('dependents lists what depends on the issue, via --direction=up', async () => {
    const parent = await backend.create({ title: 'parent2', priority: 2, issueType: 'task' });
    assert.deepStrictEqual(await backend.dependents(parent.id), []);
    const child = await backend.create({ title: 'child2', priority: 2, issueType: 'task' });
    execFileSync('bd', ['dep', 'add', child.id, parent.id], opts);
    assert.deepStrictEqual(await backend.dependents(parent.id), [{ id: child.id, type: 'blocks' }]);
  });
});
