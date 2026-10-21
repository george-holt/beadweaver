import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execBd } from '../../backend/bdBackend';
import { checkStore, detectStorageProfile } from '../../backend/storageProfile';
import { BackendError } from '../../backend/types';

/**
 * The 2026-10-19 incident against a REAL bd in a throwaway embedded workspace (bw-tcdq): the database directory
 * is removed, and the cockpit's store preflight (run at activation and before every dispatch) must say so with
 * the recovery command -- both before any bd call and after one has silently re-created the database empty.
 * Skipped, with the reason, only when bd is absent.
 */
const ENV = { ...process.env, BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

function bdInstalled(): boolean {
  try {
    execFileSync('bd', ['--version'], { shell: process.platform === 'win32', stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

suite('a missing Dolt database, real bd (bw-tcdq)', function () {
  this.timeout(120000);
  let dir = '';
  const bd = (...args: string[]) => execFileSync('bd', args, { cwd: dir, shell: process.platform === 'win32', encoding: 'utf8', env: ENV });
  const isMissing = (pattern: RegExp) => (e: unknown) => e instanceof BackendError && e.kind === 'database-not-found' && pattern.test(e.message) && /bd bootstrap --yes/.test(e.message);

  suiteSetup(function () {
    if (!bdInstalled()) {
      console.log('SKIPPED: bd is not installed, so the real missing-database test cannot run');
      this.skip();
    }
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-storemissing-'));
    execFileSync('git', ['init', '-q', '.'], { cwd: dir, stdio: 'ignore' });
    bd('init', '--prefix', 'zz', '--non-interactive', '--skip-agents', '--skip-hooks');
    bd('create', 'one', '-p', '2', '-t', 'task', '--json');
    // What export.auto keeps beside the store in this repo; written explicitly here.
    bd('export', '-o', path.join(dir, '.beads', 'issues.jsonl'));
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

  test('healthy: the preflight passes', async () => {
    assert.strictEqual(await checkStore(detectStorageProfile(dir), execBd), undefined);
  });

  test('database directory removed: the preflight names it missing, with the recovery command', async () => {
    fs.rmSync(path.join(dir, '.beads', 'embeddeddolt', 'zz'), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    await assert.rejects(checkStore(detectStorageProfile(dir), execBd), isMissing(/"zz" is missing/));
  });

  test('after a bd call silently re-created it empty (exit 0): still named, as an empty store beside a full export', async () => {
    assert.strictEqual(bd('list', '--json').trim(), '[]', 'precondition: bd reads the removed database as empty');
    assert.ok(fs.existsSync(path.join(dir, '.beads', 'embeddeddolt', 'zz')), 'precondition: bd re-created the directory');
    await assert.rejects(checkStore(detectStorageProfile(dir), execBd), isMissing(/empty \(0 issues\) while \.beads\/issues\.jsonl still holds 1 rows/));
  });
});
