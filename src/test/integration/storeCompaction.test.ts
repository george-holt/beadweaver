import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execBd } from '../../backend/bdBackend';
import { bdCompactionPorts, compactStore, readStoreJournal } from '../../dispatch/storeCompaction';
import { initPreparedStore } from '../preparedStore';

/**
 * Compaction against a REAL bd in a throwaway embedded workspace (bw-dsca AC1): the commit count falls and the bead and
 * comment counts do not. No remote is configured, so the force push is covered by the fake-port tests. Skipped, with
 * the reason, only when bd is absent.
 */
const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

function bdInstalled(): boolean {
  try {
    execFileSync('bd', ['--version'], { shell: process.platform === 'win32', stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

suite('Store compaction against real bd (bw-dsca)', function () {
  this.timeout(300000);
  let dir = '';
  const bd = async (args: string[]): Promise<string> => (await execBd(args, dir, undefined, ENV)).stdout;

  suiteSetup(async function () {
    if (!bdInstalled()) {
      console.log('SKIPPED: bd is not installed, so the real-bd compaction test cannot run');
      this.skip();
    }
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-compact-'));
    const opts = { cwd: dir, shell: process.platform === 'win32', stdio: 'ignore' as const, env: { ...process.env, ...ENV } };
    execFileSync('git', ['init', '-q', '.'], opts);
    initPreparedStore(['--prefix', 'zz', '--non-interactive'], opts);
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

  test('AC1: compacting drops the commit count and keeps every bead and comment; the outcome is journalled', async () => {
    for (let i = 0; i < 6; i++) {
      // bd runs through a shell on Windows: no spaces in an argument.
      const out = await bd(['create', `bead-${i}`, '-t', 'task', '-p', '2', '--json']);
      const id = (JSON.parse(out) as { id: string }).id;
      await bd(['comments', 'add', id, `note-${i}`]);
    }
    const ports = bdCompactionPorts(dir, bd, { busyReason: () => undefined, confirm: async () => true, now: () => Date.now() });
    const before = await ports.measure();
    assert.ok(before.commits > 6, `expected many commits before, got ${before.commits}`);
    assert.strictEqual(before.beads, 6);
    assert.strictEqual(before.comments, 6);

    const result = await compactStore(ports, 0);
    assert.strictEqual(result.kind, 'compacted', JSON.stringify(result));
    const after = await ports.measure();
    assert.ok(after.commits < before.commits, `commits ${before.commits} -> ${after.commits}`);
    assert.strictEqual(after.beads, before.beads);
    assert.strictEqual(after.comments, before.comments);

    const journal = readStoreJournal(dir);
    assert.strictEqual(journal.length, 1);
    assert.strictEqual(journal[0].before.commits, before.commits);
    assert.strictEqual(journal[0].after?.commits, after.commits);
    assert.strictEqual(journal[0].pushed, false);
  });
});
