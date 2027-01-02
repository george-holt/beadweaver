import * as assert from 'assert';
import { execFileSync, spawn, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { landedRefName } from '../../dispatch/landedRef';
import { shadowTag } from '../../dispatch/shadowRuns';
import { checkDependencyDir, commitChangedFiles, computeMainBaseline, ensureWorktreeDependencies, gitVerifyWorkspace, runInCleanCheckout, vscodeTestCacheDir } from '../../dispatch/verifyWorkspace';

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

  test('removedLines: only the - lines of committed work, with the file they were in (bw-veex)', async () => {
    write('src/mod.ts', 'two\n');
    write('src/old.test.ts', '// emptied\n');
    commit('work');

    const ws = gitVerifyWorkspace(dir);
    const lines = await ws.removedLines!();
    await ws.dispose!();
    assert.deepStrictEqual(
      lines.sort((a, b) => a.path.localeCompare(b.path)),
      [
        { path: 'src/mod.ts', text: 'one' },
        { path: 'src/old.test.ts', text: 'it("a", () => {});' },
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

  test('run (bw-zjsc): a command ends when its process exits though a leftover child still holds its output, and the verify log names the child', async function () {
    this.timeout(90000);
    const tools = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-leftover-'));
    const pidFile = path.join(tools, 'sleeper.pid');
    fs.writeFileSync(path.join(tools, 'sleeper.js'), `setTimeout(() => {}, 120000);\n`);
    // Detached with the command's own stdout/stderr, then the command exits: the push worker's shape (bw-qmry).
    fs.writeFileSync(
      path.join(tools, 'leak.js'),
      `const c = require('child_process').spawn(process.execPath, [require('path').join(__dirname, 'sleeper.js')], { detached: true, stdio: 'inherit', cwd: __dirname, windowsHide: true });
require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));
c.unref();
console.log('leak done');
`,
    );
    const ws = gitVerifyWorkspace(dir, { beadId: 'bw-leak', timeoutMs: 60000 });
    let pid = 0;
    try {
      await ws.prepare!();
      const started = Date.now();
      const r = await ws.run(`node "${path.join(tools, 'leak.js')}"`);
      const took = Date.now() - started;
      pid = Number(fs.readFileSync(pidFile, 'utf8'));
      assert.strictEqual(r.exitCode, 0, r.output);
      assert.ok(took < 45000, `took ${took} ms: it waited for the leftover child\n${r.output}`);
      assert.doesNotMatch(r.output, /timed out/i);
      assert.match(r.output, /leak done/);
      const log = fs.readFileSync((await ws.logPath!()) as string, 'utf8');
      assert.match(log, new RegExp(`\\bpid ${pid}\\b.*sleeper\\.js`), log);
    } finally {
      if (pid) {
        try {
          process.kill(pid);
        } catch {
          // already gone
        }
      }
      await ws.dispose!();
      try {
        fs.rmSync(tools, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch {
        // temp cleanup is best effort
      }
    }
  });

  suite('slot wait (bw-asvn): a command is timed from when verify holds the test slot', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const slotScript = require('../../../scripts/test-slot.js') as { acquire(o: { env: NodeJS.ProcessEnv; cwd: string; project: string; pollMs: number }): Promise<{ release(): void }> };
    const slotJs = path.resolve(__dirname, '../../../scripts/test-slot.js');
    const saved: Record<string, string | undefined> = {};
    const KEYS = ['BEADWEAVER_HOME', 'BW_TEST_SLOT_DIR', 'BW_TEST_SLOT_PROJECT', 'BW_TEST_SLOT_POLL_MS', 'BW_TEST_SLOT_HELD'];
    let home: string;

    setup(() => {
      for (const k of KEYS) saved[k] = process.env[k];
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-slotwait-'));
      fs.writeFileSync(path.join(home, 'machine.json'), JSON.stringify({ testSlots: 1 }));
      process.env.BEADWEAVER_HOME = home;
      process.env.BW_TEST_SLOT_DIR = path.join(home, 'slots');
      process.env.BW_TEST_SLOT_PROJECT = 'slotwait';
      process.env.BW_TEST_SLOT_POLL_MS = '50';
      delete process.env.BW_TEST_SLOT_HELD;
    });
    teardown(() => {
      for (const k of KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
      fs.rmSync(home, { recursive: true, force: true });
    });

    const holdSlot = () => slotScript.acquire({ env: process.env, cwd: dir, project: 'slotwait', pollMs: 50 });
    /** A slot-taking command that runs `ms` of work under the slot. */
    const work = (ms: number, pidFile = '') => {
      const sleeper = path.join(home, 'sleeper.js');
      fs.writeFileSync(sleeper, `if (process.argv[3]) require('fs').writeFileSync(process.argv[3], String(process.pid)); setTimeout(() => {}, Number(process.argv[2]));\n`);
      return `node "${slotJs}" node "${sleeper}" ${ms} ${pidFile ? `"${pidFile}"` : ''}`;
    };

    test('slot wait: a command that waits for the slot longer than its limit, then runs and passes, is reported as passed', async () => {
      const held = await holdSlot();
      const ws = gitVerifyWorkspace(dir, { timeoutMs: 1500 });
      const running = ws.run(work(100));
      await new Promise((r) => setTimeout(r, 2500)); // past the 1500 ms limit, still waiting
      held.release();
      const r = await running;
      await ws.dispose!();
      assert.strictEqual(r.exitCode, 0, r.output);
    });

    test('slot wait: a command that takes the slot twice with a wait between is not stopped for the waiting', async () => {
      const held = await holdSlot();
      const ws = gitVerifyWorkspace(dir, { timeoutMs: 4000 });
      const script = path.join(home, 'twice.js');
      fs.writeFileSync(
        script,
        `const { spawnSync } = require('child_process');
for (let i = 0; i < 2; i++) {
  const r = spawnSync(process.execPath, [process.argv[2], process.execPath, process.argv[3], '400'], { stdio: 'inherit' });
  if (r.status) process.exit(r.status);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, i === 0 ? 800 : 0);
}
`,
      );
      work(1); // writes sleeper.js
      const running = ws.run(`node "${script}" "${slotJs}" "${path.join(home, 'sleeper.js')}"`);
      await new Promise((r) => setTimeout(r, 4500)); // the wait alone is past the limit
      held.release();
      const r = await running;
      await ws.dispose!();
      assert.strictEqual(r.exitCode, 0, r.output);
    });

    test('slot wait: a command that hangs while holding the slot is still stopped, timed out, and leaves no process', async () => {
      const pidFile = path.join(home, 'child.pid');
      const ws = gitVerifyWorkspace(dir, { timeoutMs: 800 });
      const r = await ws.run(work(30000, pidFile));
      await ws.dispose!();
      assert.notStrictEqual(r.exitCode, 0);
      assert.ok(/timed out/i.test(r.output), r.output);
      const pid = Number(fs.readFileSync(pidFile, 'utf8'));
      await new Promise((res) => setTimeout(res, 300));
      let alive = true;
      try {
        process.kill(pid, 0);
      } catch {
        alive = false;
      }
      assert.strictEqual(alive, false, `process ${pid} still running`);
      const again = await holdSlot();
      again.release(); // the slot was released when the command was stopped
    });

    test('bw-sxng: a command that shares the machine with another slot holder gets twice its limit', async () => {
      fs.writeFileSync(path.join(home, 'machine.json'), JSON.stringify({ testSlots: 2 }));
      const other = await holdSlot();
      const ws = gitVerifyWorkspace(dir, { timeoutMs: 3000 });
      const r = await ws.run(work(4000));
      await ws.dispose!();
      other.release();
      assert.strictEqual(r.exitCode, 0, r.output);
    });

    test('slot wait: three runs at once on one slot all pass when each one\'s own time is under the limit and the total is over it', async () => {
      const limit = 2500;
      const runs = [0, 1, 2].map(() => gitVerifyWorkspace(dir, { timeoutMs: limit }));
      const results = await Promise.all(runs.map((ws) => ws.run(work(1200))));
      await Promise.all(runs.map((ws) => ws.dispose!()));
      for (const r of results) assert.strictEqual(r.exitCode, 0, r.output);
    });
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

  test('bw-atnb AC1: a shadow run in a clean checkout of a squash commit gets that commit\'s changed paths and runs with source, bead and scope "shadow"', async () => {
    write('probe.js', "require('fs').writeFileSync(process.argv[2], JSON.stringify({ source: process.env.BW_RUN_SOURCE, beads: process.env.BW_RUN_BEADS, scope: process.env.BW_RUN_SCOPE, noCache: process.env.BW_NO_CACHE }));\n");
    write('kit/a.js', 'a\n');
    commit('squash');
    const sha = git('rev-parse', 'HEAD');
    assert.deepStrictEqual((await commitChangedFiles(dir, sha)).sort(), ['kit/a.js', 'probe.js']);
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-shadow-probe-')), 'env.json');
    try {
      const r = await runInCleanCheckout(dir, sha, [`node probe.js "${out}"`], {}, shadowTag('bw-x'), { BW_NO_CACHE: '1' });
      assert.deepStrictEqual(r.failedCommands, []);
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(out, 'utf8')), { source: 'shadow', beads: 'bw-x', scope: 'shadow', noCache: '1' });
    } finally {
      fs.rmSync(path.dirname(out), { recursive: true, force: true });
    }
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

  test('run: GIT_EDITOR defaults to true, so a command that triggers a commit (e.g. the merge queue\'s conflict-resolution session running `git merge --continue`) never blocks on an editor (bw-eych)', async () => {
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

  test('checks run in a temporary checkout of the branch merged onto current main, not in the worktree; dispose removes it', async () => {
    write('dirty.ts', 'uncommitted\n'); // must not leak into what is verified
    const ws = gitVerifyWorkspace(dir);
    const prepared = await ws.prepare!();
    assert.deepStrictEqual(prepared, { ok: true });
    const r = await ws.run(
      'node -e "console.log(process.cwd()); console.log(require(\'fs\').readdirSync(\'.\').join(\',\'))"',
    );
    const [cwd, files] = r.output.split(/\r?\n/);
    assert.notStrictEqual(fs.realpathSync(cwd), fs.realpathSync(dir), 'ran in the session worktree');
    assert.ok(files.includes('main-only.ts') && files.includes('feature.ts'), `not merged: ${files}`);
    assert.ok(!files.includes('dirty.ts'), `uncommitted file leaked: ${files}`);
    assert.deepStrictEqual((await ws.changedFiles()).map((f) => f.path), ['feature.ts']);
    await ws.dispose!();
    assert.ok(!fs.existsSync(cwd), 'temporary checkout still exists');
    assert.ok(!git('worktree', 'list').includes(path.basename(cwd)), 'worktree still registered');
    assert.strictEqual(git('branch', '--show-current'), 'bead/bw-x');
    assert.ok(fs.existsSync(path.join(dir, 'dirty.ts')), 'session worktree was touched');
  });

  test('test integrity (bw-ajvf): tests main added after the branch point are not read as removed; one the branch deletes still is', async () => {
    const { integrityProblems } = require('../../../kit/hooks/lib/test-integrity.js') as {
      integrityProblems(input: { changed: { path: string; status: string }[]; added: { path: string; text: string }[]; removed: { path: string; text: string }[]; touched: { test: string; reason: string }[] }): string[];
    };
    const problems = async (): Promise<string[]> => {
      const ws = gitVerifyWorkspace(dir);
      try {
        return integrityProblems({ changed: await ws.changedFiles(), added: await ws.addedLines(), removed: await ws.removedLines!(), touched: [] });
      } finally {
        await ws.dispose!();
      }
    };
    git('checkout', '-q', 'main');
    const spacer = '\n//\n//\n//\n//\n//\n//\n//\n'; // keeps the two sides' edits in separate hunks, so they merge
    write('a.test.ts', `test('base rule', () => {});${spacer}`);
    commit('base test');
    git('checkout', '-q', '-B', 'bead/bw-x');
    write('feature.ts', 'feature\n');
    commit('bead work');
    git('checkout', '-q', 'main');
    write('a.test.ts', `test('base rule', () => {});${spacer}test('main added', () => {});\n`);
    write('b.test.ts', "test('also main', () => {});\n");
    commit('main moves on again');
    git('checkout', '-q', 'bead/bw-x');

    assert.deepStrictEqual(await problems(), []);

    write('a.test.ts', spacer);
    commit('drop the test');
    const found = await problems();
    assert.ok(found.some((p) => /"base rule" removed without a tests_touched entry/.test(p)), found.join('\n'));
    assert.ok(!found.some((p) => /main added|also main/.test(p)), found.join('\n'));
  });

  test('checkLanded (bw-fpmn): a squash with the verified tree passes, kept after dispose; a commit with another tree, or no prepare at all, does not', async () => {
    const ws = gitVerifyWorkspace(dir);
    const before = await ws.checkLanded!('HEAD');
    assert.strictEqual(before.ok, false, 'nothing prepared yet');
    assert.deepStrictEqual(await ws.prepare!(), { ok: true });
    await ws.dispose!();
    git('checkout', '-q', 'main');
    git('merge', '--squash', 'bead/bw-x');
    git('commit', '-q', '-m', 'squash');
    const squash = git('rev-parse', 'HEAD');
    assert.deepStrictEqual(await ws.checkLanded!(squash), { ok: true });
    write('moved-after.ts', 'x\n');
    commit('main moves after the check');
    const later = await ws.checkLanded!(git('rev-parse', 'HEAD'));
    assert.strictEqual(later.ok, false);
    assert.match(later.ok ? '' : later.detail, /is not the verified merged tree/);
  });

  test('checkLanded (bw-unfy.2): declared untested, the landed squash is reported untested with the reason, never as the verified tree', async () => {
    const ws = gitVerifyWorkspace(dir);
    assert.deepStrictEqual(await ws.prepare!(), { ok: true });
    await ws.dispose!();
    git('checkout', '-q', 'main');
    git('merge', '--squash', 'bead/bw-x');
    git('commit', '-q', '-m', 'squash');
    const squash = git('rev-parse', 'HEAD');
    ws.declareUntested!('landed untested; covered by interval checks');
    assert.deepStrictEqual(await ws.checkLanded!(squash), { ok: true, untested: 'landed untested; covered by interval checks' });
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

  test('a stale checkout whose removal throws EBUSY is retried, then skipped and reported; prepare and dispose still complete (bw-vszm)', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-verifyws-tmp-'));
    try {
      const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      const locked = path.join(tmpRoot, 'bw-verify-busy');
      fs.mkdirSync(locked);
      fs.utimesSync(locked, old, old);
      const later = path.join(tmpRoot, 'bw-verify-later');
      fs.mkdirSync(later);
      fs.utimesSync(later, old, old);
      let attempts = 0;
      const reports: string[] = [];
      const ws = gitVerifyWorkspace(dir, {
        tmpDir: tmpRoot,
        removeDir: async (d) => {
          if (d === locked) {
            attempts++;
            throw Object.assign(new Error(`EBUSY: resource busy or locked, rmdir '${d}'`), { code: 'EBUSY' });
          }
          fs.rmSync(d, { recursive: true, force: true });
        },
        onStaleCheckoutSkipped: (d) => reports.push(d),
      });
      assert.deepStrictEqual(await ws.prepare!(), { ok: true });
      assert.ok(attempts > 1, `EBUSY removal was not retried (attempts: ${attempts})`);
      assert.deepStrictEqual(reports, [locked]);
      assert.ok(fs.existsSync(locked), 'the busy folder is left for a later sweep');
      assert.ok(!fs.existsSync(later), 'a stale folder after the busy one was not removed');
      await ws.dispose!();
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('AC1 (bw-vrxh): a verify cut off after its first command passed does not rerun it on restart, and the interrupted run\'s child process is gone', async function () {
    this.timeout(process.env.CI ? 120000 : 30000); // CI waits up to 60 s for the owner marker below
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-verifyws-resume-'));
    const sleeper = path.join(tmpRoot, 'sleeper.js');
    const pidFile = path.join(tmpRoot, 'child.pid');
    fs.writeFileSync(sleeper, `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 600000);`);
    const alive = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    // The "host": a separate node process that starts a verify (first command passes, second hangs) and is then killed.
    const hostScript = path.join(tmpRoot, 'host.js');
    fs.writeFileSync(
      hostScript,
      `const { gitVerifyWorkspace } = require(${JSON.stringify(path.resolve(__dirname, '../../dispatch/verifyWorkspace'))});
(async () => {
  const ws = gitVerifyWorkspace(${JSON.stringify(dir)}, { tmpDir: ${JSON.stringify(tmpRoot)}, beadId: 'bw-x' });
  await ws.prepare();
  await ws.run('node -e "0"');
  ws.run(${JSON.stringify(`node "${sleeper}"`)});
})();`,
    );
    try {
      const host = spawn(process.execPath, [hostScript], { stdio: 'ignore', windowsHide: true });
      for (let i = 0; i < 300 && !fs.existsSync(pidFile); i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(fs.existsSync(pidFile), 'the interrupted run\'s child never started');
      const orphan = Number(fs.readFileSync(pidFile, 'utf8'));
      assert.ok(alive(orphan));
      // The owner marker names the command's own process (not only its shell) once the host has sampled the tree.
      const namesOrphan = (): boolean =>
        fs
          .readdirSync(tmpRoot)
          .filter((n) => n.endsWith('.owner'))
          .some((n) => (JSON.parse(fs.readFileSync(path.join(tmpRoot, n), 'utf8')) as { children?: number[] }).children?.includes(orphan));
      // Off Windows the marker names the shell, which leads the command's own process group (spawn is detached there), and
      // the sweep kills that whole group: the command's pid need not be listed, only that the restart removes it (bw-ufnv).
      if (process.platform === 'win32') {
        // The sample first runs 1 s after the start, then every 10 s, each a PowerShell process-table query: on a shared CI runner
        // one query can take longer than the 15 s this used to wait, so CI waits up to 60 s (bw-fuyk).
        for (let i = 0; i < (process.env.CI ? 600 : 150) && !namesOrphan(); i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        assert.ok(namesOrphan(), 'the owner marker never named the running command');
      }
      host.kill('SIGKILL'); // the window reload: the host dies, its child is not killed with it on Windows
      await new Promise((r) => host.once('exit', r));
      // Restart: a new workspace (the restarted host) sweeps the dead owner's checkout, then runs the commands again.
      const second = gitVerifyWorkspace(dir, { tmpDir: tmpRoot, beadId: 'bw-x' });
      const markers = fs.readdirSync(tmpRoot).filter((n) => n.endsWith('.owner')).map((n) => fs.readFileSync(path.join(tmpRoot, n), 'utf8'));
      await second.prepare!();
      for (let i = 0; i < 50 && alive(orphan); i++) {
        await new Promise((r) => setTimeout(r, 100)); // the kill is issued and finished; Windows reaps the process a moment later
      }
      assert.ok(!alive(orphan),`the interrupted run's child ${orphan} is still running; markers: ${markers.join(' | ')}; shell alive: ${alive(JSON.parse(markers[0]).children[0])}`);
      const again = await second.run('node -e "0"');
      assert.strictEqual(again.exitCode, 0);
      assert.strictEqual((again as { reused?: boolean }).reused, true, 'the passed command was run again');
      const other = await second.run('node -e "console.log(1)"');
      assert.ok(!('reused' in other), 'a command that never passed was reported as reused');
      await second.dispose!();
    } finally {
      if (fs.existsSync(pidFile)) {
        try {
          process.kill(Number(fs.readFileSync(pidFile, 'utf8')), 'SIGKILL'); // never leave the stand-in running if an assertion failed
        } catch {
          // already gone
        }
      }
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // best effort: a still-held folder must not hide the assertion that failed
      }
    }
  });

  test('AC1 (bw-dzgy): a checkout no live verify owns goes at the next verify, however young; one a live process or this one owns stays', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-verifyws-tmp-'));
    try {
      const gone = spawnSync(process.execPath, ['-e', '0']); // a process that has exited: its pid is no owner
      assert.strictEqual(gone.status, 0);
      const mark = (name: string, pid: number, mkdir = true): string => {
        const d = path.join(tmpRoot, name);
        if (mkdir) {
          fs.mkdirSync(d);
        }
        fs.writeFileSync(`${d}.owner`, JSON.stringify({ pid, at: new Date().toISOString() }));
        return d;
      };
      const orphan = mark('bw-verify-orphan', gone.pid!);
      fs.writeFileSync(path.join(orphan, 'f.txt'), 'x');
      const emptyOrphan = mark('bw-verify-empty-orphan', gone.pid!); // dispose emptied it but could not remove the directory
      const lonelyMarker = mark('bw-verify-lonely', gone.pid!, false);
      const otherLive = mark('bw-verify-other-window', process.ppid); // another running process (the host's parent)
      const unmarked = path.join(tmpRoot, 'bw-verify-unmarked'); // an older build's checkout, young: left alone
      fs.mkdirSync(unmarked);

      const first = gitVerifyWorkspace(dir, { tmpDir: tmpRoot });
      await first.prepare!();
      const second = gitVerifyWorkspace(dir, { tmpDir: tmpRoot }); // sweeps while `first` is mid-verify
      await second.prepare!();

      assert.ok(!fs.existsSync(orphan), 'a dead owner\'s checkout survived');
      assert.ok(!fs.existsSync(`${orphan}.owner`), 'its marker survived');
      assert.ok(!fs.existsSync(emptyOrphan), 'an empty leftover directory survived');
      assert.ok(!fs.existsSync(lonelyMarker), 'a marker whose checkout is gone survived');
      assert.ok(fs.existsSync(otherLive), 'a checkout another live process owns was removed');
      assert.ok(fs.existsSync(unmarked), 'a young unmarked checkout was removed');
      const mine = fs.readdirSync(tmpRoot).filter((n) => n.startsWith('bw-verify-') && !n.endsWith('.owner') && !['bw-verify-other-window', 'bw-verify-unmarked'].includes(n));
      assert.strictEqual(mine.length, 2, `both live verifies keep their checkout: ${mine.join(', ')}`);
      for (const n of mine) {
        assert.strictEqual(JSON.parse(fs.readFileSync(path.join(tmpRoot, `${n}.owner`), 'utf8')).pid, process.pid);
      }

      await first.dispose!();
      await second.dispose!();
      assert.deepStrictEqual(
        fs.readdirSync(tmpRoot).filter((n) => n.startsWith('bw-verify-') && !n.includes('other-window') && !n.includes('unmarked')),
        [],
        'dispose left a checkout or its marker behind',
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('AC1 (bw-dzgy): dispose leaves main\'s node_modules alone when the checkout still holds a link to it', async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-verifyws-outside-'));
    try {
      fs.mkdirSync(path.join(outside, 'dep'));
      fs.writeFileSync(path.join(outside, 'dep', 'index.js'), 'keep');
      const ws = gitVerifyWorkspace(dir);
      await ws.prepare!();
      const root = (await ws.run('node -e "process.stdout.write(process.cwd())"')).output;
      fs.rmSync(path.join(root, 'node_modules'), { recursive: true, force: true });
      fs.symlinkSync(outside, path.join(root, 'node_modules'), 'junction'); // as if a cut-short run had left it
      await ws.dispose!();
      assert.ok(!fs.existsSync(root));
      assert.strictEqual(fs.readFileSync(path.join(outside, 'dep', 'index.js'), 'utf8'), 'keep');
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  test('a merge conflict is reported with the conflicting files, and the checkout is left disposable', async () => {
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

  test('append-only: a branch that merged the ref in after a conflict verifies, lands as the verified tree, and its reflog shows no rewrite (bw-mjzh.6 AC1)', async () => {
    git('checkout', '-q', 'main');
    write('shared.ts', 'main change\n');
    commit('main edits shared');
    git('checkout', '-q', 'bead/bw-x');
    write('shared.ts', 'bead change\n');
    commit('bead edits shared');
    const conflicted = gitVerifyWorkspace(dir);
    assert.deepStrictEqual(await conflicted.prepare!(), { ok: false, conflicts: ['shared.ts'] }, 'the first verify finds the conflict');
    await conflicted.dispose!();
    assert.strictEqual(git('rev-parse', 'HEAD'), git('rev-parse', 'bead/bw-x'), 'finding it rewrote nothing');
    // the session resolves it once, by merging the ref into its branch
    const before = git('rev-parse', 'HEAD');
    assert.throws(() => git('merge', '--no-ff', '--no-edit', 'main'), 'the merge stops on the conflict');
    write('shared.ts', 'both\n');
    git('add', '-A');
    git('-c', 'core.editor=true', 'merge', '--continue');
    assert.doesNotThrow(() => git('merge-base', '--is-ancestor', before, 'HEAD'), 'the branch only grew');
    const ws = gitVerifyWorkspace(dir);
    assert.deepStrictEqual(await ws.prepare!(), { ok: true }, 'the resolved branch verifies');
    await ws.dispose!();
    git('checkout', '-q', 'main');
    git('merge', '--squash', 'bead/bw-x');
    git('commit', '-q', '-m', 'squash');
    assert.deepStrictEqual(await ws.checkLanded!(git('rev-parse', 'HEAD')), { ok: true }, 'the landed tree is the tested tree');
    const reflog = git('reflog', 'show', '--format=%gs', 'refs/heads/bead/bw-x');
    assert.doesNotMatch(reflog, /rebase|reset|forced/, `the reflog of the bead branch shows a rewrite:\n${reflog}`);
  });

  test('append-only: the checkout is the ref plus a merge of the branch, never a replay of its commits (bw-mjzh.6)', async () => {
    const ws = gitVerifyWorkspace(dir);
    assert.deepStrictEqual(await ws.prepare!(), { ok: true });
    const r = await ws.run('git log --format=%P -n 1 HEAD');
    const parents = r.output.trim().split(/\r?\n/)[0].split(' ');
    assert.strictEqual(parents.length, 2, `HEAD is a two-parent merge: ${r.output}`);
    assert.ok(parents.includes(git('rev-parse', 'bead/bw-x')), 'the branch head itself is a parent: no commit was replayed');
    await ws.dispose!();
  });

  test('verify base (bw-mjzh.4 AC3): the checkout is based on the integration ref, not local main and not origin, and prepare runs no fetch', async () => {
    const origin = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-verifyws-origin-'));
    try {
      execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
      git('remote', 'add', 'origin', origin);
      git('push', '-q', '-u', 'origin', 'main');
      // The ref is ahead of local main (the queue landed work and its ff of local main was refused)...
      git('checkout', '-q', '--detach', 'main');
      write('landed.ts', 'landed\n');
      commit('landed on the ref');
      const refTip = git('rev-parse', 'HEAD');
      git('update-ref', landedRefName('main'), refTip);
      git('checkout', '-q', 'bead/bw-x');
      // ...and origin has moved on without it: a fetch would pick that up, a read of the ref must not.
      git('checkout', '-q', '--detach', 'main');
      write('origin-only.ts', 'origin\n');
      commit('origin moves on');
      git('push', '-q', 'origin', 'HEAD:main');
      git('checkout', '-q', 'bead/bw-x');

      const ws = gitVerifyWorkspace(dir);
      const r = await ws.run('node -e "console.log(require(\'fs\').readdirSync(\'.\').join(\',\'))"');
      const files = r.output.trim();
      assert.ok(files.includes('landed.ts'), `not based on the ref: ${files}`);
      assert.ok(!files.includes('origin-only.ts'), `based on origin, which a fetch would have found: ${files}`);
      assert.ok(files.includes('main-only.ts') && files.includes('feature.ts'), files);
      assert.deepStrictEqual((await ws.changedFiles()).map((f) => f.path), ['feature.ts'], "the base is the ref's tip, so only the bead's own commit shows as changed");
      assert.ok(!fs.existsSync(path.join(dir, '.git', 'FETCH_HEAD')), 'a fetch ran (FETCH_HEAD exists)');
      await ws.dispose!();
    } finally {
      try {
        fs.rmSync(origin, { recursive: true, force: true });
      } catch {
        // best effort, like this file's teardowns (bw-patt)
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

  test('AC1 (bw-ayun): a bead worktree whose node_modules does not match the merged lockfile falls back to a main checkout whose node_modules does', async () => {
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

  test("AC1 (bw-tmkc): a bead worktree's own matching node_modules is not linked; the checkout takes the main checkout's", async () => {
    git('checkout', '-q', 'main');
    write('package.json', JSON.stringify({ name: 'x', version: '1.0.0' }) + '\n');
    write('package-lock.json', lockfileFor(['dep']));
    commit('lockfile: dep');
    git('checkout', '-q', '-b', 'bead/bw-y');
    git('checkout', '-q', 'main');
    write('node_modules/.package-lock.json', installedPackageLockFor(['dep']));
    write('node_modules/dep/index.js', "module.exports = 'from-main';\n");

    const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-beadwt-'));
    git('worktree', 'add', '-q', wt, 'bead/bw-y');
    try {
      // the session's own install: it matches the lockfile too, and the session could have changed what is in it
      fs.mkdirSync(path.join(wt, 'node_modules', 'dep'), { recursive: true });
      fs.writeFileSync(path.join(wt, 'node_modules', '.package-lock.json'), installedPackageLockFor(['dep']));
      fs.writeFileSync(path.join(wt, 'node_modules', 'dep', 'index.js'), "module.exports = 'from-the-bead-worktree';\n");

      const ws = gitVerifyWorkspace(wt);
      const r = await ws.run('node -e "console.log(require(\'./node_modules/dep\'))"');
      assert.strictEqual(r.exitCode, 0, r.output);
      assert.match(r.output, /from-main/, 'the check ran tools from the bead worktree');
      await ws.dispose!();
    } finally {
      git('worktree', 'remove', '--force', wt);
    }
  });

  test("AC1 (bw-tmkc): with no matching install in the main checkout, the checkout installs its own even when the bead worktree's matches", async () => {
    git('checkout', '-q', 'main');
    const prepare = `node -e "require('fs').writeFileSync('installed.txt', '1')"`;
    write('package.json', JSON.stringify({ name: 'x', version: '1.0.0', scripts: { prepare } }) + '\n');
    write('package-lock.json', '{"name":"x","version":"1.0.0","lockfileVersion":3,"requires":true,"packages":{"":{"name":"x","version":"1.0.0"}}}\n');
    commit('add package files');
    git('checkout', '-q', '-b', 'bead/bw-y');
    git('checkout', '-q', 'main');

    const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-beadwt-'));
    git('worktree', 'add', '-q', wt, 'bead/bw-y');
    try {
      // matches the lockfile (it requires no packages); the main checkout has no node_modules at all
      fs.mkdirSync(path.join(wt, 'node_modules', 'planted'), { recursive: true });
      fs.writeFileSync(path.join(wt, 'node_modules', '.package-lock.json'), JSON.stringify({ packages: {} }));
      fs.writeFileSync(path.join(wt, 'node_modules', 'planted', 'index.js'), 'module.exports = 1;\n');

      const ws = gitVerifyWorkspace(wt);
      const r = await ws.run('node -e "console.log(require(\'fs\').existsSync(\'node_modules/planted\'), require(\'fs\').existsSync(\'installed.txt\'))"');
      assert.strictEqual(r.output.trim(), 'false true', r.output);
      assert.match((await ws.dependencyRepair!())?.detail ?? '', /ran npm ci in the refinery checkout/);
      await ws.dispose!();
    } finally {
      git('worktree', 'remove', '--force', wt);
    }
  });

  test("AC1 (bw-tmkc): without a lockfile, a bead worktree's node_modules is not linked either", async () => {
    const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-beadwt-'));
    git('worktree', 'add', '-q', '-b', 'bead/bw-y', wt, 'bead/bw-x');
    try {
      fs.mkdirSync(path.join(wt, 'node_modules', 'planted'), { recursive: true });
      fs.writeFileSync(path.join(wt, 'node_modules', 'planted', 'index.js'), 'module.exports = 1;\n');
      const ws = gitVerifyWorkspace(wt);
      const r = await ws.run('node -e "console.log(require(\'fs\').existsSync(\'node_modules/planted\'))"');
      assert.strictEqual(r.output.trim(), 'false', r.output);
      await ws.dispose!();
    } finally {
      git('worktree', 'remove', '--force', wt);
    }
  });

  test('AC1 (bw-tmkc): when git cannot say where the main checkout is, nothing is linked', async () => {
    // Not a repo, so there is no main checkout to name: its own populated node_modules must not stand in for one.
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-plain-'));
    try {
      fs.mkdirSync(path.join(plain, 'node_modules', 'dep'), { recursive: true });
      fs.writeFileSync(path.join(plain, 'node_modules', 'dep', 'index.js'), 'module.exports = 1;\n');
      assert.strictEqual(await checkDependencyDir(plain, undefined), undefined);
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  });

  test('AC2 (bw-tmkc): a program marked Low integrity in the bead worktree does not fail the check (Windows)', async function () {
    if (process.platform !== 'win32') {
      this.skip();
    }
    // A program whose file is marked Low starts at Low integrity and cannot write into the checkout (bw-vcfv's esbuild.exe).
    const tool = path.join('node_modules', 'tool', 'tool.exe');
    const cmdExe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe');
    fs.mkdirSync(path.join(dir, 'node_modules', 'tool'), { recursive: true });
    fs.copyFileSync(cmdExe, path.join(dir, tool)); // the main checkout's: not marked
    const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-beadwt-'));
    git('worktree', 'add', '-q', '-b', 'bead/bw-y', wt, 'bead/bw-x');
    try {
      fs.mkdirSync(path.join(wt, 'node_modules', 'tool'), { recursive: true });
      fs.copyFileSync(cmdExe, path.join(wt, tool));
      // as the Windows boundary's launcher marks a session's worktree (scripts/launcher/confine.cs Open)
      execFileSync('icacls', [path.join(wt, 'node_modules'), '/setintegritylevel', '(OI)(CI)L', '/T'], { stdio: 'pipe' });
      assert.match(execFileSync('icacls', [path.join(wt, tool)], { encoding: 'utf8' }), /Low Mandatory Level/, 'the fixture is not marked Low');

      const ws = gitVerifyWorkspace(wt);
      const r = await ws.run(`${tool} /d /c "echo built> built.txt" && node -e "console.log(require('fs').readFileSync('built.txt','utf8').trim())"`);
      assert.strictEqual(r.exitCode, 0, r.output);
      assert.match(r.output, /built/);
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
    assert.match(repair?.detail ?? '', /the main checkout's node_modules did not match package-lock\.json; ran npm ci/);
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
    assert.deepStrictEqual(prepared, { ok: true }, 'the merge itself is unaffected by a dependency failure');
    const repair = await ws.dependencyRepair!();
    assert.strictEqual(repair?.ok, false, JSON.stringify(repair));
    assert.match(repair?.detail ?? '', /npm ci failed/);
    await ws.dispose!();
  });

  test('dispose is safe without prepare and twice', async () => {
    const worktrees = () => git('worktree', 'list').split(/\r?\n/).length;
    const ws = gitVerifyWorkspace(dir);
    await ws.dispose!();
    assert.strictEqual(worktrees(), 1, 'dispose before prepare registers or leaves nothing');
    await ws.prepare!();
    assert.strictEqual(worktrees(), 2, 'prepare registered its temporary checkout');
    await ws.dispose!();
    assert.strictEqual(worktrees(), 1, 'the first dispose removed the checkout');
    await ws.dispose!();
    assert.strictEqual(worktrees(), 1, 'the second dispose is a no-op');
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

  /** A linked bead worktree of `dir` (the main checkout) on its own branch; removed by the caller. */
  function beadWorktree(): string {
    const wt = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-deps-wt-')), 'wt');
    git('worktree', 'add', '-q', '-b', 'bead/bw-y', wt);
    return wt;
  }

  function removeWorktree(wt: string): void {
    const nm = path.join(wt, 'node_modules');
    if (fs.existsSync(nm) && fs.lstatSync(nm).isSymbolicLink()) {
      fs.unlinkSync(nm); // never recurse through the link into the main checkout's node_modules
    }
    git('worktree', 'remove', '--force', wt);
  }

  test("AC1 (bw-esxq): a worktree whose lockfile matches the main checkout's installed node_modules gets a link to it, not a copy", async () => {
    write('package.json', JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { dep: 'file:./vendor/dep' } }) + '\n');
    write('package-lock.json', lockfileFor(['dep']));
    commit('add package files');
    write('node_modules/.package-lock.json', installedPackageLockFor(['dep'])); // main checkout, installed
    write('node_modules/dep/index.js', "module.exports = 'main';\n");
    const wt = beadWorktree();
    try {
      const repair = await ensureWorktreeDependencies(wt);
      assert.strictEqual(repair.repaired, true);
      assert.strictEqual(repair.ok, true);
      assert.match(repair.detail ?? '', /linked the main checkout's node_modules/);
      const nm = path.join(wt, 'node_modules');
      assert.ok(fs.lstatSync(nm).isSymbolicLink(), 'node_modules is a link');
      assert.strictEqual(fs.realpathSync(nm), fs.realpathSync(path.join(dir, 'node_modules')));
      assert.strictEqual(fs.readFileSync(path.join(nm, 'dep', 'index.js'), 'utf8'), "module.exports = 'main';\n");
      // a second preflight finds the link already matching and leaves it alone
      assert.deepStrictEqual(await ensureWorktreeDependencies(wt), { repaired: false, ok: true });
    } finally {
      removeWorktree(wt);
    }
  });

  test('AC1 (bw-esxq): a stale copy in the worktree is replaced by the link when main matches', async () => {
    write('package.json', JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { dep: 'file:./vendor/dep' } }) + '\n');
    write('package-lock.json', lockfileFor(['dep']));
    commit('add package files');
    write('node_modules/.package-lock.json', installedPackageLockFor(['dep']));
    write('node_modules/dep/index.js', "module.exports = 'main';\n");
    const wt = beadWorktree();
    try {
      fs.mkdirSync(path.join(wt, 'node_modules', 'dep'), { recursive: true });
      fs.writeFileSync(path.join(wt, 'node_modules', '.package-lock.json'), JSON.stringify({ packages: {} }));
      fs.writeFileSync(path.join(wt, 'node_modules', 'dep', 'index.js'), "module.exports = 'stale';\n");
      const repair = await ensureWorktreeDependencies(wt);
      assert.match(repair.detail ?? '', /linked the main checkout's node_modules/);
      assert.ok(fs.lstatSync(path.join(wt, 'node_modules')).isSymbolicLink());
      assert.strictEqual(fs.readFileSync(path.join(wt, 'node_modules', 'dep', 'index.js'), 'utf8'), "module.exports = 'main';\n");
    } finally {
      removeWorktree(wt);
    }
  });

  test("AC1 (bw-esxq): a worktree whose lockfile differs from what main installed gets its own npm ci; a stale link is unlinked first, main's node_modules untouched", async () => {
    write('vendor/dep/package.json', JSON.stringify({ name: 'dep', version: '1.0.0' }) + '\n');
    write('vendor/dep/index.js', "module.exports = 'fresh';\n");
    write('package.json', JSON.stringify({ name: 'x', version: '1.0.0', dependencies: {} }) + '\n');
    write('package-lock.json', lockfileFor([]));
    commit('add package files');
    write('node_modules/.package-lock.json', installedPackageLockFor([])); // main installed with no dependencies
    write('node_modules/keep.txt', 'main\n');
    const wt = beadWorktree();
    try {
      // the bead adds a dependency main's install lacks
      fs.writeFileSync(path.join(wt, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { dep: 'file:./vendor/dep' } }) + '\n');
      fs.writeFileSync(path.join(wt, 'package-lock.json'), lockfileFor(['dep']));
      // left over from an earlier preflight: a link to main's node_modules, now stale
      fs.symlinkSync(path.join(dir, 'node_modules'), path.join(wt, 'node_modules'), 'junction');
      const repair = await ensureWorktreeDependencies(wt);
      assert.deepStrictEqual(repair, { repaired: true, ok: true, detail: 'node_modules did not match package-lock.json; ran npm ci' });
      assert.ok(!fs.lstatSync(path.join(wt, 'node_modules')).isSymbolicLink(), 'the worktree installed its own');
      assert.strictEqual(fs.readFileSync(path.join(wt, 'node_modules', 'dep', 'index.js'), 'utf8'), "module.exports = 'fresh';\n");
      assert.strictEqual(fs.readFileSync(path.join(dir, 'node_modules', 'keep.txt'), 'utf8'), 'main\n', "npm ci reached through the link into main's node_modules");
      assert.ok(!fs.existsSync(path.join(dir, 'node_modules', 'dep')));
    } finally {
      removeWorktree(wt);
    }
  });

  test('a main install missing node_modules/.bin when the lockfile declares bins does not count as matching (bw-eybk)', async () => {
    const lock = JSON.parse(lockfileFor(['dep']));
    lock.packages['vendor/dep'].bin = { dep: 'cli.js' };
    write('package.json', JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { dep: 'file:./vendor/dep' } }) + '\n');
    write('package-lock.json', JSON.stringify(lock));
    commit('add package files');
    const installed = JSON.parse(installedPackageLockFor(['dep']));
    installed.packages['vendor/dep'].bin = { dep: 'cli.js' };
    write('node_modules/.package-lock.json', JSON.stringify(installed)); // no node_modules/.bin
    write('vendor/dep/package.json', JSON.stringify({ name: 'dep', version: '1.0.0', bin: { dep: 'cli.js' } }) + '\n');
    write('vendor/dep/cli.js', '#!/usr/bin/env node\n');
    const wt = beadWorktree();
    try {
      fs.mkdirSync(path.join(wt, 'vendor', 'dep'), { recursive: true });
      fs.copyFileSync(path.join(dir, 'vendor/dep/package.json'), path.join(wt, 'vendor/dep/package.json'));
      fs.copyFileSync(path.join(dir, 'vendor/dep/cli.js'), path.join(wt, 'vendor/dep/cli.js'));
      const repair = await ensureWorktreeDependencies(wt);
      assert.doesNotMatch(repair.detail ?? '', /linked/);
      assert.ok(!fs.lstatSync(path.join(wt, 'node_modules')).isSymbolicLink());
    } finally {
      removeWorktree(wt);
    }
  });
});

/**
 * A stand-in test runner, committed into the fixture repo: appends one run line to the shared test-run log (resolved
 * the way scripts/test-log.js resolves it, from the git common dir) naming the commit it ran at and the titles listed
 * in `failing.json`, then exits 1 if any are listed. Written by hand rather than through test-log.js's `appendRun`,
 * which would also overwrite this mocha run's own BW_RUN_RESULT_FILE.
 */
const REPORTER = `const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const git = (args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const log = path.join(path.dirname(git(['rev-parse', '--path-format=absolute', '--git-common-dir'])), 'test-results', 'runs.jsonl');
const failing = JSON.parse(fs.readFileSync('failing.json', 'utf8'));
fs.mkdirSync(path.dirname(log), { recursive: true });
fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), command: 'npm test', commit: git(['rev-parse', 'HEAD']), source: process.env.BW_RUN_SOURCE, failingTests: failing }) + '\\n');
process.exit(failing.length ? 1 : 0);
`;

suite("computeMainBaseline / runInCleanCheckout: main's own test baseline (bw-xjtt, real git)", () => {
  /** Where the temporary checkouts go: its own directory, so "removed" is checkable as "empty again". */
  let tmp: string;
  let savedLogFile: string | undefined;

  setup(() => {
    // The shared log resolves from the fixture repo's own git common dir, as it does in the extension host.
    savedLogFile = process.env.BW_RUN_LOG_FILE;
    delete process.env.BW_RUN_LOG_FILE;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-baseline-repo-'));
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-baseline-tmp-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    git('config', 'commit.gpgsign', 'false');
    write('.gitignore', 'node_modules/\ntest-results/\n');
    write('report.js', REPORTER);
  });
  teardown(() => {
    if (savedLogFile !== undefined) {
      process.env.BW_RUN_LOG_FILE = savedLogFile;
    }
    for (const d of [dir, tmp]) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {
        // best effort
      }
    }
  });

  /** A commit whose `node report.js` fails exactly `failing` (none: it passes); returns its sha. */
  function commitFailing(failing: string[]): string {
    write('failing.json', JSON.stringify(failing));
    commit(`fails ${failing.length}`);
    return git('rev-parse', 'HEAD');
  }

  /** AC3: the temporary checkout is gone from git's worktree list and from disk. */
  function assertCheckoutRemoved(): void {
    assert.deepStrictEqual(fs.readdirSync(tmp), [], 'the temporary checkout directory is removed');
    const listed = git('worktree', 'list', '--porcelain')
      .split(/\r?\n/)
      .filter((l) => l.startsWith('worktree '));
    assert.deepStrictEqual(listed.length, 1, `only the main checkout is left in git worktree list:\n${listed.join('\n')}`);
  }

  test('AC1: a commit whose configured command fails a named test gives that name back; an all-passing commit gives []', async () => {
    const failingSha = commitFailing(['baseline suite a fails']);
    const passingSha = commitFailing([]);

    assert.deepStrictEqual(await computeMainBaseline(dir, failingSha, ['node report.js'], { tmpDir: tmp }), ['baseline suite a fails']);
    assertCheckoutRemoved();
    // The log still holds the failing commit's line: only the asked-for commit's lines count, so a command that
    // logs nothing reads back nothing rather than another commit's failures.
    assert.deepStrictEqual(await computeMainBaseline(dir, passingSha, ['node -e "0"'], { tmpDir: tmp }), []);
    assertCheckoutRemoved();
    assert.deepStrictEqual(await computeMainBaseline(dir, passingSha, ['node report.js'], { tmpDir: tmp }), []);
    assertCheckoutRemoved();

    const lines = fs
      .readFileSync(path.join(dir, 'test-results', 'runs.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    assert.deepStrictEqual(
      lines.map((l) => [l.commit, l.source]),
      [
        [failingSha, 'baseline'],
        [passingSha, 'baseline'],
      ],
      'each run ran at the asked-for commit, tagged as the baseline',
    );
  });

  test('AC2: a command that exits non-zero without naming a test is in failedCommands', async () => {
    const sha = commitFailing([]);
    const compileError = 'node -e "process.exit(2)"';

    const r = await runInCleanCheckout(dir, sha, ['node report.js', compileError], { tmpDir: tmp }, 'interval');
    assert.deepStrictEqual({ failingTests: r.failingTests, failedCommands: r.failedCommands }, { failingTests: [], failedCommands: [compileError] });
    assert.ok(r.runId && r.logPath, 'the run names its record and log (bw-tbws)');
    assertCheckoutRemoved();
  });

  test('AC2: a command that fails a named test is in failedCommands as well as failingTests', async () => {
    const sha = commitFailing(['interval suite b fails']);

    const r = await runInCleanCheckout(dir, sha, ['node report.js'], { tmpDir: tmp }, 'interval');
    assert.deepStrictEqual({ failingTests: r.failingTests, failedCommands: r.failedCommands }, { failingTests: ['interval suite b fails'], failedCommands: ['node report.js'] });
    assertCheckoutRemoved();
  });

  test("AC3: the main checkout's node_modules is linked in for the run and still there, contents intact, after the link is removed", async () => {
    const sha = commitFailing([]);
    write('node_modules/dep/index.js', "module.exports = 'main';\n"); // ignored, so never part of a commit
    const readsDep = `node -e "process.exit(require('dep') === 'main' ? 0 : 3)"`;

    const r = await runInCleanCheckout(dir, sha, [readsDep], { tmpDir: tmp }, 'interval');
    assert.deepStrictEqual(r.failedCommands, [], 'the checkout could require the linked dependency');
    assertCheckoutRemoved();
    assert.strictEqual(fs.readFileSync(path.join(dir, 'node_modules', 'dep', 'index.js'), 'utf8'), "module.exports = 'main';\n", "removing the link deleted through it into the main checkout's node_modules");
  });

  test('AC3: a run that fails part-way (no such commit) still removes its checkout', async () => {
    commitFailing([]);
    write('node_modules/keep.txt', 'main\n');

    await assert.rejects(runInCleanCheckout(dir, 'f'.repeat(40), ['node report.js'], { tmpDir: tmp }, 'interval'), /worktree add/);
    assertCheckoutRemoved();
    assert.strictEqual(fs.readFileSync(path.join(dir, 'node_modules', 'keep.txt'), 'utf8'), 'main\n');
  });
});
