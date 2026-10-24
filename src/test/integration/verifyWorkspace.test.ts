import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { META_DISPATCH_STARTED_AT, META_HANDOFF_AT } from '../../dispatch/conventions';
import { retryFailedVerify } from '../../dispatch/retry';
import { VerifyBackend } from '../../dispatch/verify';
import { ensureWorktreeDependencies, gitVerifyWorkspace, verifyFinishedSession, vscodeTestCacheDir } from '../../dispatch/verifyWorkspace';

/** A throwaway repo on `main` with a bead branch checked out; deleted after each test. */
let dir: string;

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
}

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), content);
}

function commit(msg: string): void {
  git('add', '-A');
  git('commit', '-q', '-m', msg);
}

/** A lockfile naming local `file:./vendor/<dep>` dependencies, in the shape npm itself writes (confirmed against a real `npm ci`): no
 * network fetch is ever needed, so the fixture is deterministic (bw-ayun). */
function lockfileFor(deps: string[]): string {
  return JSON.stringify({
    name: 'x',
    version: '1.0.0',
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': { name: 'x', version: '1.0.0', dependencies: Object.fromEntries(deps.map((d) => [d, `file:./vendor/${d}`])) },
      ...Object.fromEntries(deps.map((d) => [`node_modules/${d}`, { resolved: `vendor/${d}`, link: true }])),
      ...Object.fromEntries(deps.map((d) => [`vendor/${d}`, { version: '1.0.0' }])),
    },
  });
}

/** The `node_modules/.package-lock.json` npm writes for a `node_modules` installed from `lockfileFor(deps)` (bw-ayun). */
function installedPackageLockFor(deps: string[]): string {
  return JSON.stringify({
    packages: {
      ...Object.fromEntries(deps.map((d) => [`node_modules/${d}`, { resolved: `vendor/${d}`, link: true }])),
      ...Object.fromEntries(deps.map((d) => [`vendor/${d}`, { version: '1.0.0' }])),
    },
  });
}

suite('gitVerifyWorkspace (real git)', () => {
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-verifyws-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    git('config', 'commit.gpgsign', 'false');
    write('src/keep.ts', 'keep\n');
    write('src/old.test.ts', 'it("a", () => {});\n');
    write('src/mod.ts', 'one\n');
    commit('root');
    git('checkout', '-q', '-b', 'bead/bw-x');
  });
  teardown(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // temp cleanup is best effort (the VS Code host can refuse to delete read-only git objects)
    }
  });

  test('changedFiles: added, modified, deleted against the branch base; main moving on and uncommitted files are ignored', async () => {
    write('src/new.ts', 'new\n');
    write('src/mod.ts', 'one\ntwo\n');
    fs.rmSync(path.join(dir, 'src/old.test.ts'));
    commit('work');
    git('checkout', '-q', 'main');
    write('src/main-only.ts', 'm\n');
    commit('main moves on');
    git('checkout', '-q', 'bead/bw-x');
    write('src/untracked.ts', 'u\n');

    const ws = gitVerifyWorkspace(dir);
    const files = await ws.changedFiles();
    await ws.dispose!();
    const by = Object.fromEntries(files.map((f) => [f.path, f.status]));
    assert.deepStrictEqual(by, {
      'src/new.ts': 'added',
      'src/mod.ts': 'modified',
      'src/old.test.ts': 'deleted',
    });
  });

  test('addedLines: only the + lines of committed work, with their file', async () => {
    write('src/mod.ts', 'one\ntwo\n');
    write('src/a.test.ts', 'it.skip("x", () => {});\n');
    commit('work');
    write('src/u.test.ts', 'xit("y");\n'); // uncommitted: not part of what is verified

    const ws = gitVerifyWorkspace(dir);
    const lines = await ws.addedLines();
    await ws.dispose!();
    assert.deepStrictEqual(
      lines.sort((a, b) => a.path.localeCompare(b.path)),
      [
        { path: 'src/a.test.ts', text: 'it.skip("x", () => {});' },
        { path: 'src/mod.ts', text: 'two' },
      ],
    );
  });

  test('run: exit code and combined output, in the temporary checkout', async () => {
    const ws = gitVerifyWorkspace(dir);
    // stdout and stderr are interleaved in arrival order, so the cwd line is found by its tag, not its position.
    const ok = await ws.run('node -e "console.error(\'3 passing\'); console.log(\'CWD=\' + process.cwd())"');
    assert.strictEqual(ok.exitCode, 0);
    assert.ok(ok.output.includes('3 passing'), ok.output);
    const cwd = /^CWD=(.*?)\r?$/m.exec(ok.output)?.[1];
    assert.ok(cwd, ok.output);
    assert.ok(fs.realpathSync(cwd) !== fs.realpathSync(dir), ok.output);
    const bad = await ws.run('node -e "process.exit(3)"');
    assert.strictEqual(bad.exitCode, 3);
    await ws.dispose!();
  });

  test('run: a command over the timeout is killed and reported as a failure', async () => {
    const ws = gitVerifyWorkspace(dir, { timeoutMs: 300 });
    const r = await ws.run('node -e "setTimeout(()=>{}, 20000)"');
    await ws.dispose!();
    assert.notStrictEqual(r.exitCode, 0);
    assert.ok(/timed out/i.test(r.output), r.output);
  });

  test('run: with a beadId, every command is logged with its full output and exit code, in one file that survives dispose (bw-fgum)', async () => {
    const ws = gitVerifyWorkspace(dir, { beadId: 'bw-log' });
    const r1 = await ws.run('node -e "console.log(\'first output\')"');
    const logPath = await ws.logPath!();
    assert.ok(logPath, 'a log path is recorded once a command has run');
    assert.ok(fs.existsSync(logPath as string), logPath);
    let content = fs.readFileSync(logPath as string, 'utf8');
    assert.match(content, /first output/);
    assert.match(content, new RegExp(`exit ${r1.exitCode}`));

    await ws.run('node -e "console.log(\'second output\'); process.exit(2)"');
    content = fs.readFileSync(logPath as string, 'utf8');
    assert.match(content, /first output/, 'earlier commands stay in the one log file');
    assert.match(content, /second output/);
    assert.match(content, /exit 2/);
    assert.strictEqual(await ws.logPath!(), logPath, 'one log file per run, not per command');

    await ws.dispose!();
    assert.ok(fs.existsSync(logPath as string), 'the log survives dispose of the refinery checkout');
  });

  test('run (bw-eawb mergeQueue run log): commands carry the run tag -- the given one, else "verify" with the beadId, else none', async () => {
    const tagOf = async (opts: Parameters<typeof gitVerifyWorkspace>[1]) => {
      const ws = gitVerifyWorkspace(dir, opts);
      const r = await ws.run('node -e "console.log(\'TAG=\' + (process.env.BW_RUN_SOURCE || \'-\') + \' \' + (process.env.BW_RUN_BEADS || \'-\'))"');
      await ws.dispose!();
      return /^TAG=(.*?)\r?$/m.exec(r.output)?.[1];
    };
    assert.strictEqual(await tagOf({ beadId: 'bw-q', runTag: { source: 'queue', beads: ['bw-q'] } }), 'queue bw-q');
    assert.strictEqual(await tagOf({ beadId: 'bw-v' }), 'verify bw-v');
    const inherited = process.env.BW_RUN_SOURCE;
    assert.strictEqual(await tagOf({}), `${inherited || '-'} ${process.env.BW_RUN_BEADS || '-'}`, 'no tag: the host\'s own env passes through unchanged');
  });

  test('run: a later verify run (e.g. a retry) logs to a new file, keeping the earlier run\'s log rather than overwriting it (bw-fgum)', async () => {
    const first = gitVerifyWorkspace(dir, { beadId: 'bw-log2' });
    await first.run('node -e "console.log(\'attempt one\')"');
    const firstPath = await first.logPath!();
    await first.dispose!();

    const second = gitVerifyWorkspace(dir, { beadId: 'bw-log2' });
    await second.run('node -e "console.log(\'attempt two\')"');
    const secondPath = await second.logPath!();
    await second.dispose!();

    assert.notStrictEqual(firstPath, secondPath, 'each run gets its own log file');
    assert.ok(fs.existsSync(firstPath as string), 'the earlier run\'s log is kept, not overwritten');
    assert.match(fs.readFileSync(firstPath as string, 'utf8'), /attempt one/);
    assert.match(fs.readFileSync(secondPath as string, 'utf8'), /attempt two/);
  });

  test('run: BW_VSCODE_TEST_CACHE is set to a directory outside the temporary checkout, and the same directory across two workspaces (bw-ndws)', async () => {
    const ws1 = gitVerifyWorkspace(dir);
    const r1 = await ws1.run('node -e "console.log(process.env.BW_VSCODE_TEST_CACHE)"');
    const checkout1 = await ws1.run('node -e "console.log(process.cwd())"');
    const checkoutDir = fs.realpathSync(checkout1.output.trim());
    await ws1.dispose!();

    git('checkout', '-q', '-b', 'bead/bw-y');
    const ws2 = gitVerifyWorkspace(dir);
    const r2 = await ws2.run('node -e "console.log(process.env.BW_VSCODE_TEST_CACHE)"');
    await ws2.dispose!();

    const cache1 = r1.output.trim();
    const cache2 = r2.output.trim();
    assert.strictEqual(cache1, vscodeTestCacheDir());
    assert.strictEqual(cache1, cache2, 'the same cache directory is used across workspaces');
    assert.ok(!path.resolve(cache1).startsWith(checkoutDir + path.sep), `cache dir ${cache1} is inside the temporary checkout ${checkoutDir}`);
  });

  test('run: GIT_EDITOR defaults to true, so a command that triggers a commit (e.g. the merge queue\'s conflict-resolution session running `git rebase --continue`) never blocks on an editor (bw-eych)', async () => {
    // The sealed test environment also sets GIT_EDITOR (bw-eych), which would make this pass even
    // without runCommand's own default; unset it here so this proves runCommand's fallback itself.
    const prior = process.env.GIT_EDITOR;
    delete process.env.GIT_EDITOR;
    try {
      const ws = gitVerifyWorkspace(dir);
      const r = await ws.run('node -e "console.log(process.env.GIT_EDITOR)"');
      await ws.dispose!();
      assert.strictEqual(r.output.trim(), 'true');
    } finally {
      if (prior === undefined) delete process.env.GIT_EDITOR;
      else process.env.GIT_EDITOR = prior;
    }
  });

  test('AC3 (bw-ndws): two different-bead verifies, run back to back, do not re-download VS Code once the shared cache is warm (real @vscode/test-electron, no network: a completed download is faked, never fetched)', async function () {
    this.timeout(30000);
    // Proves the shared-cache mechanism with the real library, with no network and no dependency on this
    // machine's own state (the sealed test environment fakes HOME, so the real ~/.beadweaver is unreachable
    // here by design -- docs/testing.md "Sealed-off test environment"): the point under test is that two
    // different throwaway checkouts (gitVerifyWorkspace's own, one per verify) see the same
    // BW_VSCODE_TEST_CACHE and both resolve against it instead of each getting its own empty, torn-down cache
    // (the bug: bw-ndws). `download()`'s cache-hit path only checks for an `is-complete` marker and builds an
    // executable path string -- it never opens the binary -- so faking a "completed download" (no real VS
    // Code bytes) is a faithful, offline exercise of exactly that path.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { systemDefaultPlatform } = require('@vscode/test-electron/out/util.js') as { systemDefaultPlatform: string };
    const version = '1.0.0'; // a fake "already downloaded" stable version; download() never validates it against the network once its cache dir exists
    const archiveDirName = `vscode-${systemDefaultPlatform}-${version}`;
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-vscodehome-'));
    const tempCache = path.join(tempHome, 'vscode-test-cache');
    fs.mkdirSync(path.join(tempCache, archiveDirName), { recursive: true });
    fs.writeFileSync(path.join(tempCache, archiveDirName, 'is-complete'), ''); // the marker a real completed download leaves
    const prevHome = process.env.BEADWEAVER_HOME;
    process.env.BEADWEAVER_HOME = tempHome;
    // Single-quoted JS literals, forward-slashed path, no embedded double quotes: survives the outer
    // double-quoted `-e` shell argument on Windows (same reasoning as mergeBatch.test.ts's countingCommand).
    const testElectronPath = require.resolve('@vscode/test-electron').replace(/\\/g, '/');
    const script = `const { download } = require('${testElectronPath}'); download({ version: '${version}', cachePath: process.env.BW_VSCODE_TEST_CACHE }).then((p) => console.log('RESOLVED ' + p)).catch((e) => { console.error(e); process.exitCode = 1; });`;
    const command = `node -e "${script}"`;
    try {
      const wsA = gitVerifyWorkspace(dir); // bead A's verify, its own throwaway checkout
      const a = await wsA.run(command);
      await wsA.dispose!();
      assert.strictEqual(a.exitCode, 0, a.output);

      git('checkout', '-q', '-b', 'bead/bw-z');
      const wsB = gitVerifyWorkspace(dir); // bead B's verify, a different throwaway checkout
      const b = await wsB.run(command);
      await wsB.dispose!();
      assert.strictEqual(b.exitCode, 0, b.output);

      assert.ok(a.output.includes('RESOLVED'), a.output);
      assert.ok(!/Downloading/i.test(b.output), `second verify re-downloaded VS Code: ${b.output}`);
      assert.ok(b.output.includes('RESOLVED'), b.output);
    } finally {
      if (prevHome === undefined) {
        delete process.env.BEADWEAVER_HOME;
      } else {
        process.env.BEADWEAVER_HOME = prevHome;
      }
      fs.rmSync(tempHome, { recursive: true, force: true });
    }
  });

  test('run: without a beadId, nothing is logged', async () => {
    const ws = gitVerifyWorkspace(dir);
    await ws.run('node -e "console.log(1)"');
    assert.strictEqual(await ws.logPath!(), undefined);
    await ws.dispose!();
  });
});

suite('gitVerifyWorkspace refinery checkout (real git)', () => {
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-refinery-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    git('config', 'commit.gpgsign', 'false');
    write('shared.ts', 'base\n');
    commit('root');
    git('checkout', '-q', '-b', 'bead/bw-x');
    write('feature.ts', 'feature\n');
    commit('bead work');
    git('checkout', '-q', 'main');
    write('main-only.ts', 'm\n');
    commit('main moves on');
    git('checkout', '-q', 'bead/bw-x');
  });
  teardown(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // best effort
    }
  });

  test('checks run in a temporary checkout of the branch rebased on current main, not in the worktree; dispose removes it', async () => {
    write('dirty.ts', 'uncommitted\n'); // must not leak into what is verified
    const ws = gitVerifyWorkspace(dir);
    const prepared = await ws.prepare!();
    assert.deepStrictEqual(prepared, { ok: true });
    const r = await ws.run(
      'node -e "console.log(process.cwd()); console.log(require(\'fs\').readdirSync(\'.\').join(\',\'))"',
    );
    const [cwd, files] = r.output.split(/\r?\n/);
    assert.notStrictEqual(fs.realpathSync(cwd), fs.realpathSync(dir), 'ran in the session worktree');
    assert.ok(files.includes('main-only.ts') && files.includes('feature.ts'), `not rebased: ${files}`);
    assert.ok(!files.includes('dirty.ts'), `uncommitted file leaked: ${files}`);
    assert.deepStrictEqual((await ws.changedFiles()).map((f) => f.path), ['feature.ts']);
    await ws.dispose!();
    assert.ok(!fs.existsSync(cwd), 'temporary checkout still exists');
    assert.ok(!git('worktree', 'list').includes(path.basename(cwd)), 'worktree still registered');
    assert.strictEqual(git('branch', '--show-current'), 'bead/bw-x');
    assert.ok(fs.existsSync(path.join(dir, 'dirty.ts')), 'session worktree was touched');
  });

  test('preparing removes temporary checkouts a dead host left behind, but not recent ones or other directories', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-verifyws-tmp-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-verifyws-outside-'));
    try {
      fs.writeFileSync(path.join(outside, 'keep.txt'), 'must survive');
      const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      const stale = path.join(tmpRoot, 'bw-verify-stale');
      fs.mkdirSync(stale);
      fs.writeFileSync(path.join(stale, 'f.txt'), 'x');
      fs.symlinkSync(outside, path.join(stale, 'node_modules'), 'junction');
      fs.utimesSync(stale, old, old);
      const emptyOld = path.join(tmpRoot, 'bw-verify-empty');
      fs.mkdirSync(emptyOld);
      fs.utimesSync(emptyOld, old, old);
      const fresh = path.join(tmpRoot, 'bw-verify-fresh');
      fs.mkdirSync(fresh);
      const other = path.join(tmpRoot, 'unrelated-old');
      fs.mkdirSync(other);
      fs.utimesSync(other, old, old);

      const ws = gitVerifyWorkspace(dir, { tmpDir: tmpRoot });
      await ws.prepare!();
      await ws.dispose!();

      assert.ok(!fs.existsSync(stale), 'stale checkout survived');
      assert.ok(!fs.existsSync(emptyOld), 'empty stale checkout survived');
      assert.ok(fs.existsSync(path.join(outside, 'keep.txt')), 'the junction was followed');
      assert.ok(fs.existsSync(fresh), 'a recent checkout (maybe another window verifying) was removed');
      assert.ok(fs.existsSync(other), 'an unrelated directory was removed');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  test('a stale checkout whose removal never returns (locked directory) is skipped after a bound and reported; prepare still completes (bw-wdcn)', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-verifyws-tmp-'));
    try {
      const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      const locked = path.join(tmpRoot, 'bw-verify-locked');
      fs.mkdirSync(locked);
      fs.utimesSync(locked, old, old);
      const reports: string[] = [];
      const ws = gitVerifyWorkspace(dir, {
        tmpDir: tmpRoot,
        staleRemovalTimeoutMs: 200,
        removeDir: () => new Promise<void>(() => undefined), // a removal stuck on a lock
        onStaleCheckoutSkipped: (d) => reports.push(d),
      });
      const started = Date.now();
      const prepared = await Promise.race([
        ws.prepare!(),
        new Promise<'hung'>((r) => setTimeout(() => r('hung'), 5000)),
      ]);
      assert.notStrictEqual(prepared, 'hung', 'prepare hung on the locked stale directory');
      assert.deepStrictEqual(prepared, { ok: true });
      assert.ok(Date.now() - started < 5000);
      assert.deepStrictEqual(reports, [locked]);
      await ws.dispose!();
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('a rebase conflict is reported with the conflicting files, and the checkout is left disposable', async () => {
    git('checkout', '-q', 'main');
    write('shared.ts', 'main change\n');
    commit('main edits shared');
    git('checkout', '-q', 'bead/bw-x');
    write('shared.ts', 'bead change\n');
    commit('bead edits shared');
    const ws = gitVerifyWorkspace(dir);
    const prepared = await ws.prepare!();
    assert.deepStrictEqual(prepared, { ok: false, conflicts: ['shared.ts'] });
    await ws.dispose!();
    assert.strictEqual(git('worktree', 'list').split(/\r?\n/).length, 1);
  });

  test('bw-vwgq.1 AC3: local main behind origin is not the rebase base -- the checkout rebases onto origin\'s freshly fetched tip', async () => {
    const origin = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-verifyws-origin-'));
    const side = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-verifyws-side-'));
    try {
      execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
      git('remote', 'add', 'origin', origin);
      git('push', '-q', '-u', 'origin', 'main'); // origin starts at local main's current tip (root, main-only)

      // origin moves on without local main: a separate clone pushes a further commit directly to origin, as
      // another path landing work would, so this checkout's own local `main` ref stays behind it (bw-vwgq.1).
      execFileSync('git', ['clone', '-q', origin, side]);
      execFileSync('git', ['config', 'user.name', 'T'], { cwd: side });
      execFileSync('git', ['config', 'user.email', 't@example.com'], { cwd: side });
      execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: side });
      fs.writeFileSync(path.join(side, 'ahead.ts'), 'ahead\n');
      execFileSync('git', ['add', '-A'], { cwd: side });
      execFileSync('git', ['commit', '-q', '-m', 'origin moves on without local main'], { cwd: side });
      execFileSync('git', ['push', '-q', 'origin', 'main'], { cwd: side });
      assert.notStrictEqual(git('rev-parse', 'main'), execFileSync('git', ['rev-parse', 'main'], { cwd: origin, encoding: 'utf8' }).trim(), 'local main is behind origin, as set up');

      const ws = gitVerifyWorkspace(dir);
      const r = await ws.run('node -e "console.log(require(\'fs\').readdirSync(\'.\').join(\',\'))"');
      const files = r.output.trim();
      assert.ok(files.includes('ahead.ts'), `rebased onto local main, not origin's freshly fetched tip: ${files}`);
      assert.ok(files.includes('main-only.ts') && files.includes('feature.ts'), files);
      assert.deepStrictEqual((await ws.changedFiles()).map((f) => f.path), ['feature.ts'], 'the base is origin\'s tip, so only the bead\'s own commit shows as changed');
      await ws.dispose!();
    } finally {
      // Best effort, like this file's teardowns: the VS Code host's rmSync can refuse git's read-only objects with
      // EPERM on the repo directory, and retrying does not clear that (bw-patt); the sealed run temp is removed anyway.
      for (const d of [origin, side]) {
        try {
          fs.rmSync(d, { recursive: true, force: true });
        } catch {
          // best effort
        }
      }
    }
  });

  test('the repo node_modules is linked into the checkout, and disposing removes only the link', async () => {
    write('node_modules/dep/index.js', 'module.exports = 1;\n');
    const ws = gitVerifyWorkspace(dir);
    const r = await ws.run('node -e "console.log(require(\'./node_modules/dep\'))"');
    assert.strictEqual(r.exitCode, 0, r.output);
    await ws.dispose!();
    assert.ok(fs.existsSync(path.join(dir, 'node_modules/dep/index.js')), 'dispose deleted the real node_modules');
  });

  test('a bead worktree without its own node_modules falls back to the main checkout node_modules (bw-udye)', async () => {
    write('node_modules/dep/index.js', 'module.exports = 1;\n'); // in the main checkout only (untracked)
    const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-beadwt-'));
    git('worktree', 'add', '-q', '-b', 'bead/bw-y', wt, 'bead/bw-x');
    try {
      const ws = gitVerifyWorkspace(wt);
      const r = await ws.run('node -e "console.log(require(\'./node_modules/dep\'))"');
      assert.strictEqual(r.exitCode, 0, r.output);
      await ws.dispose!();
      assert.ok(fs.existsSync(path.join(dir, 'node_modules/dep/index.js')), 'dispose deleted the real node_modules');
    } finally {
      git('worktree', 'remove', '--force', wt);
    }
  });

  test('no node_modules anywhere but a package-lock.json: the checkout installs its own with npm ci, leaving the worktree alone (bw-udye)', async () => {
    // npm ci with no dependencies creates no node_modules, so prove it ran through the root `prepare` script
    const prepare = `node -e "require('fs').writeFileSync('installed.txt', '1')"`;
    write('package.json', JSON.stringify({ name: 'x', version: '1.0.0', scripts: { prepare } }) + '\n');
    write('package-lock.json', '{"name":"x","version":"1.0.0","lockfileVersion":3,"requires":true,"packages":{"":{"name":"x","version":"1.0.0"}}}\n');
    commit('add package files');
    const ws = gitVerifyWorkspace(dir);
    const r = await ws.run('node -e "console.log(require(\'fs\').existsSync(\'installed.txt\'))"');
    assert.strictEqual(r.output.trim(), 'true', r.output);
    await ws.dispose!();
    assert.ok(!fs.existsSync(path.join(dir, 'installed.txt')), 'npm ci ran in the session worktree');
  });

  test('an empty node_modules counts as absent: an empty one in the bead worktree falls through to a populated main one (bw-udye)', async () => {
    write('node_modules/dep/index.js', 'module.exports = 1;\n'); // main checkout, populated
    const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-beadwt-'));
    git('worktree', 'add', '-q', '-b', 'bead/bw-y', wt, 'bead/bw-x');
    fs.mkdirSync(path.join(wt, 'node_modules')); // worktree, empty
    try {
      const ws = gitVerifyWorkspace(wt);
      const r = await ws.run('node -e "console.log(require(\'./node_modules/dep\'))"');
      assert.strictEqual(r.exitCode, 0, r.output);
      await ws.dispose!();
    } finally {
      git('worktree', 'remove', '--force', wt);
    }
  });

  test('an empty node_modules in both places falls through to npm ci (bw-udye)', async () => {
    const prepare = `node -e "require('fs').writeFileSync('installed.txt', '1')"`;
    write('package.json', JSON.stringify({ name: 'x', version: '1.0.0', scripts: { prepare } }) + '\n');
    write('package-lock.json', '{"name":"x","version":"1.0.0","lockfileVersion":3,"requires":true,"packages":{"":{"name":"x","version":"1.0.0"}}}\n');
    commit('add package files');
    fs.mkdirSync(path.join(dir, 'node_modules'));
    const ws = gitVerifyWorkspace(dir);
    const r = await ws.run('node -e "console.log(require(\'fs\').existsSync(\'installed.txt\'))"');
    assert.strictEqual(r.output.trim(), 'true', r.output);
    await ws.dispose!();
  });

  test('AC1 (bw-ayun): a bead worktree whose node_modules does not match the rebased lockfile falls back to a main checkout whose node_modules does', async () => {
    git('checkout', '-q', 'main');
    write('package.json', JSON.stringify({ name: 'x', version: '1.0.0' }) + '\n');
    write('package-lock.json', lockfileFor(['dep']));
    commit('lockfile v1: dep only');
    git('checkout', '-q', '-b', 'bead/bw-y'); // branches with v1, no commits of its own
    git('checkout', '-q', 'main');
    // main gains a dependency after the bead branch was cut (bw-ayun's reported scenario)
    write('package-lock.json', lockfileFor(['dep', 'newdep']));
    commit('lockfile v2: adds newdep');
    // the main checkout's own node_modules matches v2
    write('node_modules/.package-lock.json', installedPackageLockFor(['dep', 'newdep']));
    write('node_modules/newdep/index.js', "module.exports = 'main-newdep';\n");

    const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-beadwt-'));
    git('worktree', 'add', '-q', wt, 'bead/bw-y');
    try {
      // the bead worktree's own node_modules is stale: installed against v1, missing newdep
      fs.mkdirSync(path.join(wt, 'node_modules'), { recursive: true });
      fs.writeFileSync(path.join(wt, 'node_modules', '.package-lock.json'), installedPackageLockFor(['dep']));

      const ws = gitVerifyWorkspace(wt);
      const r = await ws.run('node -e "console.log(require(\'./node_modules/newdep\'))"');
      assert.strictEqual(r.exitCode, 0, r.output); // only the main checkout's node_modules has newdep
      assert.match(r.output, /main-newdep/);
      assert.strictEqual(await ws.dependencyRepair!(), undefined, 'a matching candidate (main) was found: npm ci must not have run');
      await ws.dispose!();
    } finally {
      git('worktree', 'remove', '--force', wt);
    }
  });

  test('AC2 (bw-ayun): an existing node_modules that does not match the lockfile is not linked; the checkout installs its own with npm ci', async () => {
    write('vendor/dep/package.json', JSON.stringify({ name: 'dep', version: '1.0.0' }) + '\n');
    write('vendor/dep/index.js', "module.exports = 'fresh';\n");
    write('package.json', JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { dep: 'file:./vendor/dep' } }) + '\n');
    write('package-lock.json', lockfileFor(['dep']));
    commit('add package files');
    // a node_modules exists, but was installed against a lockfile with no dependencies at all: it does not match
    write('node_modules/.package-lock.json', JSON.stringify({ packages: {} }));
    write('node_modules/dep/index.js', "module.exports = 'stale';\n");

    const ws = gitVerifyWorkspace(dir);
    const r = await ws.run('node -e "console.log(require(\'./node_modules/dep\'))"');
    assert.strictEqual(r.exitCode, 0, r.output);
    assert.match(r.output, /fresh/, 'the stale node_modules was linked instead of installing a matching one');
    const repair = await ws.dependencyRepair!();
    assert.ok(repair?.ok, JSON.stringify(repair));
    assert.match(repair?.detail ?? '', /no candidate node_modules matched package-lock\.json; ran npm ci/);
    await ws.dispose!();
  });

  test('AC2 (bw-ayun): a failed install is reported as its own dependency-repair failure, not folded into a command result', async () => {
    // an unroutable registry (no network needed: refused instantly) so `npm ci` fails deterministically
    write('.npmrc', 'registry=http://127.0.0.1:1/\nfetch-retries=0\n');
    write('package.json', JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { dep: '1.0.0' } }) + '\n');
    write(
      'package-lock.json',
      JSON.stringify({
        name: 'x',
        version: '1.0.0',
        lockfileVersion: 3,
        requires: true,
        packages: {
          '': { name: 'x', version: '1.0.0', dependencies: { dep: '1.0.0' } },
          'node_modules/dep': { version: '1.0.0', resolved: 'http://127.0.0.1:1/dep/-/dep-1.0.0.tgz', integrity: 'sha512-' + 'a'.repeat(86) + '==' },
        },
      }),
    );
    commit('add package files naming an unresolvable dependency');

    const ws = gitVerifyWorkspace(dir);
    const prepared = await ws.prepare!();
    assert.deepStrictEqual(prepared, { ok: true }, 'the rebase itself is unaffected by a dependency failure');
    const repair = await ws.dependencyRepair!();
    assert.strictEqual(repair?.ok, false, JSON.stringify(repair));
    assert.match(repair?.detail ?? '', /npm ci failed/);
    await ws.dispose!();
  });

  test('dispose is safe without prepare and twice', async () => {
    const ws = gitVerifyWorkspace(dir);
    await ws.dispose!();
    await ws.prepare!();
    await ws.dispose!();
    await ws.dispose!();
  });
});

suite('verifyFinishedSession', () => {
  function bead(labels: string[], meta: Record<string, unknown> = {}): Issue {
    return {
      id: 'bw-x',
      title: 'x',
      status: 'in_progress',
      priority: 1,
      issueType: 'task',
      acceptanceCriteria: 'It works',
      labels,
      dependencies: [],
      metadata: { git_worktree_path: '/wt', ...meta },
    };
  }
  function backendOf(issue: Issue): VerifyBackend {
    return {
      async show() {
        return JSON.parse(JSON.stringify(issue));
      },
      async relabel(_id, add, remove) {
        issue.labels = [...(issue.labels ?? []).filter((x) => x !== add && !remove.includes(x)), add];
      },
      async setMetadata(_id, k, v) {
        issue.metadata = { ...issue.metadata, [k]: v };
      },
    };
  }
  const ws ={ changedFiles: async () => [], addedLines: async () => [], run: async () => ({ exitCode: 0, output: '' }) };

  test('a dispatch-running bead is verified and its label set', async () => {
    const issue = bead(['dispatch-running'], { outcome: 'blocked', summary: 'stuck' });
    const r = await verifyFinishedSession('bw-x', backendOf(issue), () => ws, ['npm test']);
    assert.strictEqual(r?.label, 'dispatch-failed');
    assert.deepStrictEqual(issue.labels, ['dispatch-failed']);
  });

  test('bw-rzuv.5: a bead already dispatch-verifying (the host died mid-verify) is verified again and the label swapped for the result', async () => {
    const issue = bead(['dispatch-verifying'], { outcome: 'blocked', summary: 'stuck' });
    const r = await verifyFinishedSession('bw-x', backendOf(issue), () => ws, ['npm test']);
    assert.strictEqual(r?.label, 'dispatch-failed');
    assert.deepStrictEqual(issue.labels, ['dispatch-failed']);
  });

  test('bw-vczt.2: dispatch-verifying replaces dispatch-running, then the result label replaces it, each in one write: exactly one dispatch-* label after every write (bw-yyag)', async () => {
    const issue = bead(['dispatch-running'], { outcome: 'blocked', summary: 'stuck' });
    const backend = backendOf(issue);
    const steps: string[] = [];
    const dispatchLabelCount = () => (issue.labels ?? []).filter((x) => x.startsWith('dispatch-')).length;
    const recording: VerifyBackend = {
      ...backend,
      async relabel(id, add, remove) {
        await backend.relabel(id, add, remove);
        steps.push(`${add} for ${remove.join(',')}`);
        assert.strictEqual(dispatchLabelCount(), 1, `after relabel to ${add}: ${issue.labels}`);
      },
    };
    const r = await verifyFinishedSession('bw-x', recording, () => ws, ['npm test']);
    assert.strictEqual(r?.label, 'dispatch-failed');
    assert.deepStrictEqual(steps, ['dispatch-verifying for dispatch-running', 'dispatch-failed for dispatch-verifying']);
    assert.deepStrictEqual(issue.labels, ['dispatch-failed']);
  });

  test('bw-vczt.2: the same swap from dispatch-retrying', async () => {
    const issue = bead(['dispatch-retrying'], { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]' });
    const steps: string[] = [];
    const backend = backendOf(issue);
    const recording: VerifyBackend = {
      ...backend,
      async relabel(id, add, remove) {
        await backend.relabel(id, add, remove);
        steps.push(`${add} for ${remove.join(',')}`);
      },
    };
    const r = await verifyFinishedSession('bw-x', recording, () => passingWs, ['npm test']);
    assert.strictEqual(r?.label, 'dispatch-needs-merge');
    assert.deepStrictEqual(steps, ['dispatch-verifying for dispatch-retrying', 'dispatch-needs-merge for dispatch-verifying']);
  });

  for (const label of ['dispatch-human', 'dispatch-needs-merge', 'dispatch-failed', 'dispatch-needs-input']) {
    test(`not dispatch-running (${label}): left alone`, async () => {
      const issue = bead([label], { outcome: 'done' });
      const r = await verifyFinishedSession('bw-x', backendOf(issue), () => ws, ['npm test']);
      assert.strictEqual(r, undefined);
      assert.deepStrictEqual(issue.labels, [label]);
      assert.strictEqual(issue.metadata?.verify, undefined);
    });
  }

  test('no worktree path on the bead: throws and does not touch labels', async () => {
    const issue = bead(['dispatch-running'], { git_worktree_path: undefined, outcome: 'done' });
    await assert.rejects(verifyFinishedSession('bw-x', backendOf(issue), () => undefined, ['npm test']), /worktree/i);
    assert.deepStrictEqual(issue.labels, ['dispatch-running']);
  });

  suite('bw-rdcs.19: dispatch-submitted (a manual session handed off by the kit Submit step)', () => {
    test('AC1: a done handoff with a worktree is verified with no grace period: dispatch-submitted -> dispatch-verifying -> dispatch-needs-merge, one dispatch-* label at every step', async () => {
      const issue = bead(['dispatch-submitted'], { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]' });
      const steps: string[] = [];
      const backend = backendOf(issue);
      const recording: VerifyBackend = {
        ...backend,
        async relabel(id, add, remove) {
          await backend.relabel(id, add, remove);
          steps.push(`${add} for ${remove.join(',')}`);
        },
      };
      const r = await verifyFinishedSession('bw-x', recording, () => passingWs, ['npm test']);
      assert.strictEqual(r?.label, 'dispatch-needs-merge');
      assert.deepStrictEqual(steps, ['dispatch-verifying for dispatch-submitted', 'dispatch-needs-merge for dispatch-verifying']);
      assert.deepStrictEqual(issue.labels, ['dispatch-needs-merge']);
    });

    test('AC1: a done handoff whose checks fail goes dispatch-submitted -> dispatch-verifying -> dispatch-failed', async () => {
      const issue = bead(['dispatch-submitted'], { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]' });
      const r = await verifyFinishedSession('bw-x', backendOf(issue), () => failingWs, ['npm test']);
      assert.strictEqual(r?.label, 'dispatch-failed');
      assert.deepStrictEqual(issue.labels, ['dispatch-failed']);
      assert.ok(typeof issue.metadata?.failure_reason === 'string' && issue.metadata.failure_reason.length > 0, JSON.stringify(issue.metadata));
    });

    test('AC2: no git_worktree_path ends dispatch-failed with the reason in failure_reason, never left dispatch-submitted', async () => {
      const issue = bead(['dispatch-submitted'], { git_worktree_path: undefined, outcome: 'done' });
      const r = await verifyFinishedSession('bw-x', backendOf(issue), () => undefined, ['npm test']);
      assert.strictEqual(r, undefined);
      assert.deepStrictEqual(issue.labels, ['dispatch-failed']);
      assert.match(String(issue.metadata?.failure_reason), /no worktree|git_worktree_path/i);
    });

    test('AC2: a missing handoff ends dispatch-failed with the reason in failure_reason, never left dispatch-submitted', async () => {
      const issue = bead(['dispatch-submitted'], {});
      const r = await verifyFinishedSession('bw-x', backendOf(issue), () => ws, ['npm test']);
      assert.strictEqual(r?.label, 'dispatch-failed');
      assert.deepStrictEqual(issue.labels, ['dispatch-failed']);
      assert.ok(typeof issue.metadata?.failure_reason === 'string' && issue.metadata.failure_reason.length > 0, JSON.stringify(issue.metadata));
    });

    test('AC2: a handoff that is not done (blocked) ends dispatch-failed with the reason in failure_reason', async () => {
      const issue = bead(['dispatch-submitted'], { outcome: 'blocked', summary: 'stuck on X' });
      const r = await verifyFinishedSession('bw-x', backendOf(issue), () => ws, ['npm test']);
      assert.strictEqual(r?.label, 'dispatch-failed');
      assert.deepStrictEqual(issue.labels, ['dispatch-failed']);
      assert.match(String(issue.metadata?.failure_reason), /stuck on X/);
    });
  });

  test('a bead still on the legacy dispatch-retrying label (its resumed session just exited) is verified too (bw-rdcs.5, bw-eptd.4)', async () => {
    const issue = bead(['dispatch-retrying'], { outcome: 'blocked', summary: 'still stuck' });
    const r = await verifyFinishedSession('bw-x', backendOf(issue), () => ws, ['npm test']);
    assert.strictEqual(r?.label, 'dispatch-waiting');
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
  });

  const SESSION = '11111111-2222-4333-8444-555555555555';
  const failingWs = { ...ws, run: async () => ({ exitCode: 1, output: '2 failing' }) };
  const passingWs = { ...ws, run: async () => ({ exitCode: 0, output: '9 passing' }) };
  const doneBead = () => bead(['dispatch-running'], { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]', dispatch_session: SESSION });
  /** No live session (bw-eptd.4): each retry resumes the ended one in a hidden terminal, recorded in `started`. */
  const retryDeps = (issue: Issue, started: string[], budget: number) => ({
    backend: backendOf(issue),
    message: async () => ({ sent: false as const, reason: 'no-session' as const, message: 'none' }),
    openTerminal: (_id: string, command: string) => void started.push(command),
    retries: () => budget,
    permissionFlags: () => '',
  });

  test('chain: fail -> retry -> the resumed session fixes it -> ready to merge, count 1 (bw-rdcs.5 AC1, AC4)', async () => {
    const issue = doneBead();
    const started: string[] = [];
    await verifyFinishedSession('bw-x', backendOf(issue), () => failingWs, ['npm test']);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual((await retryFailedVerify('bw-x', retryDeps(issue, started, 1))).retried, true);
    assert.deepStrictEqual(issue.labels, ['dispatch-running']);
    assert.match(started[0], /--resume 11111111-2222-4333-8444-555555555555 ".*2 failing/);
    // The stub openTerminal runs no session; a real resumed session writes its own handoff, so stamp
    // handoff_at after the retry's dispatch_started_at (bw-krsy staleHandoff).
    const resumedAt = Date.parse(String(issue.metadata?.[META_DISPATCH_STARTED_AT]));
    await backendOf(issue).setMetadata('bw-x', META_HANDOFF_AT, new Date(resumedAt + 1000).toISOString());
    const r = await verifyFinishedSession('bw-x', backendOf(issue), () => passingWs, ['npm test']);
    assert.strictEqual(r?.label, 'dispatch-needs-merge');
    assert.deepStrictEqual(issue.labels, ['dispatch-needs-merge']);
    assert.strictEqual(issue.metadata?.dispatch_retry_count, '1');
  });

  test('chain: fail -> retry -> fails again -> Waiting on you (checks-failed, no second retry) (bw-rdcs.5 AC2, bw-eptd.4)', async () => {
    const issue = doneBead();
    const started: string[] = [];
    await verifyFinishedSession('bw-x', backendOf(issue), () => failingWs, ['npm test']);
    await retryFailedVerify('bw-x', retryDeps(issue, started, 1));
    await verifyFinishedSession('bw-x', backendOf(issue), () => failingWs, ['npm test']);
    const again = await retryFailedVerify('bw-x', retryDeps(issue, started, 1));
    assert.strictEqual(again.retried === false && again.reason, 'budget-spent');
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(issue.metadata?.waiting_reason, 'checks-failed');
    assert.strictEqual(started.length, 1);
  });
});

suite('ensureWorktreeDependencies (bw-ayun: launch/resume preflight, real git)', () => {
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-deps-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    git('config', 'commit.gpgsign', 'false');
  });
  teardown(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // best effort
    }
  });

  test('AC3: a worktree whose node_modules does not match its own package-lock.json is repaired with npm ci', async () => {
    write('vendor/dep/package.json', JSON.stringify({ name: 'dep', version: '1.0.0' }) + '\n');
    write('vendor/dep/index.js', "module.exports = 'fresh';\n");
    write('package.json', JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { dep: 'file:./vendor/dep' } }) + '\n');
    write('package-lock.json', lockfileFor(['dep']));
    commit('add package files');
    // a node_modules exists here already, but installed against an empty lockfile: it does not match
    write('node_modules/.package-lock.json', JSON.stringify({ packages: {} }));
    write('node_modules/dep/index.js', "module.exports = 'stale';\n");

    const repair = await ensureWorktreeDependencies(dir);
    assert.deepStrictEqual(repair, { repaired: true, ok: true, detail: 'node_modules did not match package-lock.json; ran npm ci' });
    assert.strictEqual(require(path.join(dir, 'node_modules', 'dep')), 'fresh');
  });

  test('AC3: a worktree with no node_modules at all is repaired the same way', async () => {
    write('vendor/dep/package.json', JSON.stringify({ name: 'dep', version: '1.0.0' }) + '\n');
    write('vendor/dep/index.js', "module.exports = 'fresh';\n");
    write('package.json', JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { dep: 'file:./vendor/dep' } }) + '\n');
    write('package-lock.json', lockfileFor(['dep']));
    commit('add package files');

    const repair = await ensureWorktreeDependencies(dir);
    assert.strictEqual(repair.repaired, true);
    assert.strictEqual(repair.ok, true);
  });

  test('a worktree whose node_modules already matches its package-lock.json is left alone', async () => {
    write('package.json', JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { dep: 'file:./vendor/dep' } }) + '\n');
    write('package-lock.json', lockfileFor(['dep']));
    commit('add package files');
    write('node_modules/.package-lock.json', installedPackageLockFor(['dep']));
    write('node_modules/dep/index.js', "module.exports = 'already-installed';\n");

    const repair = await ensureWorktreeDependencies(dir);
    assert.deepStrictEqual(repair, { repaired: false, ok: true });
    assert.strictEqual(require(path.join(dir, 'node_modules', 'dep')), 'already-installed', 'an already-matching node_modules must not be touched');
  });

  test('a repo with no lockfile has nothing to check', async () => {
    write('src/a.ts', 'x\n');
    commit('no package files at all');
    assert.deepStrictEqual(await ensureWorktreeDependencies(dir), { repaired: false, ok: true });
  });
});
