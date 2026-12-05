import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { backendContract } from './backend.contract';
import { initPreparedStore } from '../preparedStore';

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
  initPreparedStore(['--prefix', 'zz', '--non-interactive'], opts);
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
    initPreparedStore(['--prefix', 'zz', '--non-interactive'], opts);
    if (idFormat !== undefined) {
      fs.mkdirSync(path.join(dir, '.claude', 'kit'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.claude', 'kit', 'config.json'), JSON.stringify({ idFormat }));
      // The extension reads main's COMMITTED kit config, not the working tree's (bw-axzc.1).
      execFileSync('git', ['add', '.claude'], opts);
      execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'kit-config'], opts);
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

/**
 * bw-earm (AC2): `bd ready` caps its own output at 100 rows unless told otherwise (`-n/--limit`,
 * default 100, "0 for unlimited"). `BdBackend.ready()` passes `--limit 0` so a ready bead past
 * that default cap is still returned; the unit suite (`bdBackend.test.ts`) checks the argument is
 * on the command line, this is the one real-bd check that the flag actually lifts the cap.
 */
suite('Backend contract: ready() past bd ready\'s default 100-row cap (real bd, bw-earm)', function () {
  this.timeout(60000);

  const BEAD_COUNT = 105;

  function freshWorkspace(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-backend-contract-ready-cap-'));
    const opts = { cwd: dir, shell: process.platform === 'win32', stdio: 'ignore' as const, env: { ...process.env, ...ENV } };
    execFileSync('git', ['init', '-q', '.'], opts);
    initPreparedStore(['--prefix', 'zz', '--non-interactive'], opts);
    const batchFile = path.join(dir, 'ready-cap-batch.txt');
    const lines: string[] = [];
    for (let i = 0; i < BEAD_COUNT; i++) {
      lines.push(`create task 2 ready-cap-probe-${i}`);
    }
    fs.writeFileSync(batchFile, `${lines.join('\n')}\n`);
    execFileSync('bd', ['batch', '-f', batchFile], opts);
    return dir;
  }

  function cleanup(dir: string): void {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Windows can keep the embedded store's files locked a moment; a leftover temp directory is not a failure.
    }
  }

  test(`ready() returns all ${BEAD_COUNT} ready beads, not just bd's default first 100`, async function () {
    if (!bdInstalled()) {
      this.skip();
    }
    const dir = freshWorkspace();
    try {
      const backend = new BdBackend(dir, execBd, async () => ENV);
      const ready = await backend.ready();
      const titles = new Set(ready.map((b) => b.title));
      assert.ok(ready.length >= BEAD_COUNT, `expected at least ${BEAD_COUNT} ready beads, got ${ready.length}`);
      for (let i = 0; i < BEAD_COUNT; i++) {
        assert.ok(titles.has(`ready-cap-probe-${i}`), `missing ready-cap-probe-${i}; bd ready's default 100-row cap was not lifted`);
      }
    } finally {
      cleanup(dir);
    }
  });
});
