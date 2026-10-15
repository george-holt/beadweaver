import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { backendContract } from './backend.contract';

// Real bd: integration tier only (the unit tier selects *.fake.test.js from this folder; see suite/index.ts).
const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

function bdInstalled(): boolean {
  try {
    execFileSync('bd', ['--version'], { shell: process.platform === 'win32', stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

backendContract('real bd adapter', (ctx) => {
  if (!bdInstalled()) {
    console.log('SKIPPED: bd is not installed, so the real-bd backend contract cannot run');
    ctx.skip();
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-backend-contract-'));
  const opts = { cwd: dir, shell: process.platform === 'win32', stdio: 'ignore' as const, env: { ...process.env, ...ENV } };
  execFileSync('git', ['init', '-q', '.'], opts);
  execFileSync('bd', ['init', '--prefix', 'zz', '--non-interactive'], opts);
  const backend = new BdBackend(dir, execBd, async () => ENV);
  return {
    backend,
    dispose: () => {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Windows can keep the embedded store's files locked a moment; a leftover temp directory is not a failure.
      }
    },
  };
});

/**
 * `renameToConformantId` (bdBackend.ts, bw-dvjz) against real bd (bw-yzwf.8's AC3): a fresh
 * workspace whose `.claude/kit/config.json` sets `idFormat: "bw"` gets the create renamed onto a
 * conformant id; without that file (or with another `idFormat`), bd's own id stands. The unit
 * suite (`bdBackend.test.ts`) covers the same behaviour against a recorded fake `BdRunner`; this is
 * the one real-bd check, named so `BW_TEST_GREP=contract` still finds it.
 */
suite('Backend contract: create with kit idFormat "bw" (real bd, bw-yzwf.8)', function () {
  this.timeout(60000);

  function freshWorkspace(idFormat?: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-backend-contract-idformat-'));
    const opts = { cwd: dir, shell: process.platform === 'win32', stdio: 'ignore' as const, env: { ...process.env, ...ENV } };
    execFileSync('git', ['init', '-q', '.'], opts);
    execFileSync('bd', ['init', '--prefix', 'zz', '--non-interactive'], opts);
    if (idFormat !== undefined) {
      fs.mkdirSync(path.join(dir, '.claude', 'kit'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.claude', 'kit', 'config.json'), JSON.stringify({ idFormat }));
    }
    return dir;
  }

  function cleanup(dir: string): void {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Windows can keep the embedded store's files locked a moment; a leftover temp directory is not a failure.
    }
  }

  test('idFormat "bw": the created id matches ^bw-[a-hjkmnp-z]{4}$', async function () {
    if (!bdInstalled()) {
      this.skip();
    }
    const dir = freshWorkspace('bw');
    try {
      const backend = new BdBackend(dir, execBd, async () => ENV);
      const issue = await backend.create({ title: 'idformat bw probe', priority: 2, issueType: 'task' });
      assert.match(issue.id, /^bw-[a-hjkmnp-z]{4}$/);
    } finally {
      cleanup(dir);
    }
  });

  test("without that config, bd's own id is accepted (not forced into the bw- shape)", async function () {
    if (!bdInstalled()) {
      this.skip();
    }
    const dir = freshWorkspace();
    try {
      const backend = new BdBackend(dir, execBd, async () => ENV);
      const issue = await backend.create({ title: 'idformat none probe', priority: 2, issueType: 'task' });
      assert.ok(issue.id.startsWith('zz-'), `expected bd's own zz- prefixed id, got ${issue.id}`);
      assert.ok(!/^bw-[a-hjkmnp-z]{4}$/.test(issue.id), 'not renamed onto the bw- shape');
    } finally {
      cleanup(dir);
    }
  });
});
