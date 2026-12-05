import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitBatchGit } from '../../dispatch/mergeGit';
import { ensureTempRoot, tempRoot, TEMP_ENV, TempFolderError } from '../../dispatch/tempFolder';
import { gitVerifyWorkspace, runInCleanCheckout } from '../../dispatch/verifyWorkspace';

/**
 * bw-xwpv: one Beadweaver temp folder (`beadweaver.tempFolder`, carried as BW_TEMP_DIR). Verify and merge checkouts go
 * under it; unset, they go where they always did; a folder that is missing or unwritable stops the run with a plain message.
 */
let repo: string;
let folder: string;
let saved: string | undefined;

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
}

/** Lower-cased, symlinks resolved when the path still exists (a checkout is gone once its run ends: compare the folder part). */
const real = (p: string): string => {
  const abs = path.resolve(p.trim());
  try {
    return fs.realpathSync(abs).toLowerCase();
  } catch {
    return path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs)).toLowerCase();
  }
};
const PRINT_CWD = 'node -e "console.log(process.cwd())"';

suite('the Beadweaver temp folder (bw-xwpv)', () => {
  setup(() => {
    saved = process.env[TEMP_ENV];
    delete process.env[TEMP_ENV];
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-tempfolder-repo-'));
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-tempfolder-dir-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    git('config', 'commit.gpgsign', 'false');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'root');
    git('checkout', '-q', '-b', 'bead/bw-x');
  });
  teardown(() => {
    if (saved === undefined) delete process.env[TEMP_ENV];
    else process.env[TEMP_ENV] = saved;
    for (const d of [repo, folder]) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {
        // best effort: git's read-only objects
      }
    }
  });

  test('AC1: a verify checkout and a merge staging checkout are made under the named folder', async () => {
    process.env[TEMP_ENV] = folder;
    const ws = gitVerifyWorkspace(repo);
    try {
      assert.deepStrictEqual(await ws.prepare!(), { ok: true });
      const out = (await ws.run(PRINT_CWD)).output.trim().split(/\r?\n/).pop()!;
      assert.ok(real(out).startsWith(real(folder)), `verify ran in ${out}, not under ${folder}`);
      assert.ok(path.basename(out).startsWith('bw-verify-'));
    } finally {
      await ws.dispose!();
    }

    const marker = path.join(folder, 'staging-cwd.txt');
    const staging = await gitBatchGit(repo).stage(git('rev-parse', 'main'));
    try {
      await staging.run([`node -e "require('fs').writeFileSync(process.argv[1], process.cwd())" "${marker}"`], {}, 60000);
      assert.ok(real(fs.readFileSync(marker, 'utf8')).startsWith(real(folder)), 'merge staging was not under the named folder');
    } finally {
      await staging.dispose();
    }
    await runInCleanCheckout(repo, git('rev-parse', 'main'), [`node -e "require('fs').writeFileSync(process.argv[1], process.cwd())" "${marker}"`], {}, 'baseline');
    assert.ok(real(fs.readFileSync(marker, 'utf8')).startsWith(real(folder)), 'a baseline checkout was not under the named folder');
  });

  test('AC2: a test run started by a verify command puts its run folder (scratch folders, bead stores) under the named folder', async () => {
    process.env[TEMP_ENV] = folder;
    const testEnv = path.resolve(__dirname, '..', '..', '..', 'scripts', 'test-env.js');
    const ws = gitVerifyWorkspace(repo);
    try {
      await ws.prepare!();
      const printRunDir = `node -e "const t = require(process.argv[1]).createTestEnv(); console.log('RUNDIR=' + t.runDir + '|TEMP=' + t.env.TEMP); t.cleanup()" "${testEnv}"`;
      const out = (await ws.run(printRunDir)).output;
      const m = /RUNDIR=(.+)\|TEMP=(.+)/.exec(out);
      assert.ok(m, `no run folder printed: ${out}`);
      assert.ok(real(path.dirname(m![1])) === real(folder), `run folder ${m![1]} is not directly under ${folder}`);
      assert.ok(m![2].toLowerCase().startsWith(m![1].toLowerCase()), 'TEMP is not inside the run folder');
    } finally {
      await ws.dispose!();
    }
  });

  test('AC4: with no folder named, checkouts go in the OS temp folder, as before', async () => {
    assert.strictEqual(tempRoot(), os.tmpdir());
    const ws = gitVerifyWorkspace(repo);
    try {
      await ws.prepare!();
      const out = (await ws.run(PRINT_CWD)).output.trim().split(/\r?\n/).pop()!;
      assert.ok(real(out).startsWith(real(os.tmpdir())));
    } finally {
      await ws.dispose!();
    }
  });

  test('AC5: a folder that is missing or is not a folder is reported in plain words and nothing starts', async () => {
    const missing = path.join(folder, 'nope');
    process.env[TEMP_ENV] = missing;
    await assert.rejects(ensureTempRoot(), (e: Error) => e instanceof TempFolderError && /does not exist/.test(e.message) && e.message.includes(missing) && /beadweaver\.tempFolder/.test(e.message));
    await assert.rejects(gitVerifyWorkspace(repo).prepare!(), TempFolderError);
    await assert.rejects(gitBatchGit(repo).stage(git('rev-parse', 'main')), TempFolderError);
    await assert.rejects(runInCleanCheckout(repo, git('rev-parse', 'main'), [], {}, 'baseline'), TempFolderError);
    assert.deepStrictEqual(fs.readdirSync(folder), [], 'something was created');

    const file = path.join(folder, 'file.txt');
    fs.writeFileSync(file, 'x');
    process.env[TEMP_ENV] = file;
    await assert.rejects(ensureTempRoot(), (e: Error) => /is not a folder/.test(e.message));
  });

  test('AC6: leftover bw-verify-* checkouts in the OS temp folder are still cleaned up when a folder is named', async () => {
    const stale = path.join(os.tmpdir(), `bw-verify-stale-xwpv-${process.pid}`);
    fs.mkdirSync(stale);
    fs.utimesSync(stale, new Date(Date.now() - 3 * 24 * 3600 * 1000), new Date(Date.now() - 3 * 24 * 3600 * 1000));
    process.env[TEMP_ENV] = folder;
    const ws = gitVerifyWorkspace(repo);
    try {
      await ws.prepare!();
      assert.ok(!fs.existsSync(stale), 'the old-location leftover survived');
    } finally {
      await ws.dispose!();
      fs.rmSync(stale, { recursive: true, force: true });
    }
  });
});
