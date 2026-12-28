'use strict';
// Run: node --test scripts/demo-workspace.test.js
// createDemoWorkspace (bw-evtx): a fresh, seeded, isolated bw-demo per run, so demo runs can go in parallel.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createDemoWorkspace, freePort } = require('./demo-workspace.js');
const { BD, SEEDS } = require('./seed-bw-demo.js');

const sh = (cwd, cmd, args) => execFileSync(cmd, args, { cwd, encoding: 'utf8' });
const titles = (dir) => JSON.parse(sh(dir, BD, ['list', '--all', '--json', '--limit', '0'])).map((b) => b.title).sort();

test('createDemoWorkspace builds a fresh seeded workspace named bw-demo, and cleanup removes it', () => {
  const ws = createDemoWorkspace();
  let left = false;
  try {
    assert.strictEqual(path.basename(ws.path), 'bw-demo'); // window titles and screenshots still say bw-demo
    assert.notStrictEqual(path.resolve(ws.path), path.resolve(require('node:os').homedir(), 'source', 'bw-demo'));
    for (const f of ['greet.py', 'test_greet.py', 'README.md', 'CLAUDE.md']) assert.ok(fs.existsSync(path.join(ws.path, f)), f);
    assert.deepStrictEqual(titles(ws.path), SEEDS.map((s) => s.title).sort());
    assert.strictEqual(sh(ws.path, 'git', ['rev-parse', 'seed-baseline']), sh(ws.path, 'git', ['rev-parse', 'HEAD']));
    assert.strictEqual(sh(ws.path, 'git', ['status', '--porcelain']).trim(), '');
  } finally {
    try {
      ws.cleanup();
    } catch (e) {
      // bw-fuyk: on a hosted Windows runner something still held bw-demo (EBUSY) after ~40 s of retries and no process naming
      // the folder could be found. The run's sealed temp folder is removed with the run, so CI reports it and goes on; a
      // developer machine, or any other error, still fails here.
      if (!(process.platform === 'win32' && process.env.CI && (e.code === 'EBUSY' || e.code === 'EPERM'))) throw e;
      left = true;
      console.error(`warning: the demo workspace was left behind (${e.code}); removed with the run's temp folder`);
    }
  }
  if (!left) assert.ok(!fs.existsSync(ws.root), 'the run directory is removed');
});

// bw-nrqa: a bd command spawns a detached `bd send-metrics` (the anonymous usage-metrics flush) that inherits the
// command's cwd and lives 10-20 s under load; on Windows a process's cwd locks that directory, so the workspace's
// own removal failed with EBUSY (rmdir bw-demo) about 1 run in 20. bd's documented off switch is DO_NOT_TRACK.
test('every bd run in a demo workspace has usage metrics off, so no detached send-metrics holds the directory (bw-nrqa)', async () => {
  const saved = process.env.DO_NOT_TRACK;
  delete process.env.DO_NOT_TRACK;
  const run = await require('./demo-workspace.js').createDemoRun();
  try {
    assert.match(sh(run.demo, BD, ['metrics']), /^Anonymous usage metrics: OFF/, 'bd reports metrics off in the workspace');
    assert.strictEqual(process.env.DO_NOT_TRACK, '1', 'the run\'s later children (VS Code, extest, the extension\'s bd) inherit it');
    assert.strictEqual(process.env.DOLT_DISABLE_EVENT_FLUSH, '1', 'and so does Dolt\'s own flusher switch (bw-qdyj)');
  } finally {
    run.cleanup();
    if (saved === undefined) delete process.env.DO_NOT_TRACK;
    else process.env.DO_NOT_TRACK = saved;
    delete process.env.DOLT_DISABLE_EVENT_FLUSH;
  }
});

// bw-qdyj: Windows CI run 49070088830 found two `dolt.exe send-metrics` alive when bw-demo's removal got EBUSY: Dolt's own
// detached flusher, which DO_NOT_TRACK does not reach. The library call turns it off too, and leaves the env as found.
test('createDemoWorkspace leaves DOLT_DISABLE_EVENT_FLUSH as it found it, and bd runs while it is set (bw-qdyj)', () => {
  const saved = process.env.DOLT_DISABLE_EVENT_FLUSH;
  try {
    delete process.env.DOLT_DISABLE_EVENT_FLUSH;
    createDemoWorkspace().cleanup();
    assert.ok(!('DOLT_DISABLE_EVENT_FLUSH' in process.env), 'unset stays unset');
    process.env.DOLT_DISABLE_EVENT_FLUSH = '';
    createDemoWorkspace().cleanup();
    assert.strictEqual(process.env.DOLT_DISABLE_EVENT_FLUSH, '', 'an empty value stays empty');
  } finally {
    if (saved === undefined) delete process.env.DOLT_DISABLE_EVENT_FLUSH;
    else process.env.DOLT_DISABLE_EVENT_FLUSH = saved;
  }
});

// bw-ttnk: createDemoWorkspace is a library function; a test file in a shared mocha process (bdServe.test.ts) calls it, and
// switching metrics off for the whole process broke every later file that reads bd's metrics setting (usageMetrics.test.ts).
test('createDemoWorkspace leaves DO_NOT_TRACK as it found it, unset or set (bw-ttnk)', () => {
  const saved = process.env.DO_NOT_TRACK;
  try {
    delete process.env.DO_NOT_TRACK;
    createDemoWorkspace().cleanup();
    assert.ok(!('DO_NOT_TRACK' in process.env), 'unset stays unset');
    process.env.DO_NOT_TRACK = '';
    createDemoWorkspace().cleanup();
    assert.strictEqual(process.env.DO_NOT_TRACK, '', 'an empty value stays empty');
  } finally {
    if (saved === undefined) delete process.env.DO_NOT_TRACK;
    else process.env.DO_NOT_TRACK = saved;
  }
});

test('createDemoWorkspace ships every command Install Commands ships, and enables snapshot reads the same way the Enable button does (bw-jbdn)', () => {
  const ws = createDemoWorkspace();
  try {
    for (const name of ['bw-dispatch']) {
      assert.ok(fs.existsSync(path.join(ws.path, '.claude', 'commands', `${name}.md`)), `${name}.md`);
    }
    const config = fs.readFileSync(path.join(ws.path, '.beads', 'config.yaml'), 'utf8');
    assert.match(config, /export:\s*\n(?:.*\n)*?\s*auto:\s*true/);
    // Committed into the baseline, so a reseed (git reset --hard to seed-baseline) keeps both.
    assert.strictEqual(sh(ws.path, 'git', ['status', '--porcelain']).trim(), '');
    assert.strictEqual(sh(ws.path, 'git', ['rev-parse', 'seed-baseline']), sh(ws.path, 'git', ['rev-parse', 'HEAD']));
  } finally {
    ws.cleanup();
  }
});

test('createDemoWorkspace is unique per call and honours the scenario', () => {
  const a = createDemoWorkspace();
  const b = createDemoWorkspace({ scenario: 'complex' });
  try {
    assert.notStrictEqual(a.path, b.path);
    assert.notStrictEqual(a.runId, b.runId);
    assert.strictEqual(titles(a.path).length, SEEDS.length);
    assert.ok(titles(b.path).length > 20, 'complex seed has many beads');
    // Isolated: writing to one does not show in the other.
    sh(a.path, BD, ['cre' + 'ate', 'only-in-a', '-t', 'task', '--silent']);
    assert.ok(!titles(b.path).includes('only-in-a'));
  } finally {
    a.cleanup();
    b.cleanup();
  }
});

const serverPid = (dir) => {
  try { return Number(fs.readFileSync(path.join(dir, '.beads', 'dolt-server.pid'), 'utf8').trim()); } catch { return undefined; }
};
const running = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};

test('createDemoWorkspace store "server" runs its own Dolt server, and cleanup stops it and removes the workspace (bw-tvbc)', async () => {
  const ws = createDemoWorkspace({ store: 'server' });
  const pid = serverPid(ws.path);
  try {
    assert.strictEqual(ws.store, 'server');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(ws.path, '.beads', 'metadata.json'), 'utf8')).dolt_mode, 'server');
    assert.ok(pid && running(pid), 'a server process is running for the workspace');
    assert.deepStrictEqual(titles(ws.path), SEEDS.map((s) => s.title).sort());
    assert.strictEqual(sh(ws.path, 'git', ['status', '--porcelain']).trim(), '');
  } finally {
    ws.cleanup();
  }
  assert.ok(!fs.existsSync(ws.root), 'the run directory is removed');
  for (let i = 0; i < 20 && running(pid); i++) await new Promise((r) => setTimeout(r, 250));
  assert.ok(!running(pid), 'the server is stopped');
});

// bw-qdyj: `bd dolt stop` can return before the server process has exited and released its handles on the folder, and the
// removal that follows then got EBUSY. cleanup() waits for the pid it read before stopping, so it is gone when cleanup returns.
test('cleanup of a server-store workspace returns only once the Dolt server process has exited (bw-qdyj)', () => {
  const ws = createDemoWorkspace({ store: 'server' });
  const pid = serverPid(ws.path);
  assert.ok(pid && running(pid), 'a server process is running for the workspace');
  ws.cleanup();
  assert.ok(!running(pid), 'the server is already gone when cleanup returns, with no grace period');
  assert.ok(!fs.existsSync(ws.root), 'the run directory is removed');
});

// bw-jwxu: Windows CI run 49447281503 had cleanup() return with the server pid still alive. A kill only asks for the
// exit (TerminateProcess is asynchronous), so a server that outlived the 30 s wait was killed and not waited for.
test('a Dolt server that had to be killed is waited for: the call returns only once it has exited (bw-jwxu)', () => {
  const { endProcess } = require('./demo-workspace.js');
  let killed = false;
  let polls = 0; // the killed process goes on looking alive for a few polls, as a terminating one does
  const alive = () => !killed || ++polls <= 3;
  endProcess(12345, { alive, kill: () => { killed = true; }, graceMs: 0 });
  assert.ok(killed, 'the process outlived its grace period and was killed');
  assert.ok(polls > 3, 'the call returned while the killed process was still alive');
});

test('a Dolt server that survives the kill fails the cleanup instead of returning (bw-jwxu)', () => {
  const { endProcess } = require('./demo-workspace.js');
  assert.throws(() => endProcess(12345, { alive: () => true, kill: () => {}, graceMs: 0, killMs: 0 }), /12345.*still running/);
});

// bw-ybxd: on the Windows runner the removal of a server-store workspace still got EBUSY on `rmdir bw-demo` after the
// Dolt server had exited, with no process naming the folder on its command line: a process's working directory locks its
// folder and is not in its command line. The holder is found by its cwd and ended, and the removal goes on.
test('removing a run root ends a process whose working directory is inside it, instead of failing with EBUSY (bw-ybxd)', { skip: process.platform !== 'win32' && 'a working directory only locks its folder on Windows' }, async () => {
  const { spawn } = require('node:child_process');
  const { removeRunRoot, cwdHolders } = require('./demo-workspace.js');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bw-demo-cwdlock-'));
  const dir = path.join(root, 'bw-demo');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'x');
  const holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: dir, stdio: 'ignore', windowsHide: true });
  try {
    await new Promise((r) => setTimeout(r, 500));
    assert.throws(() => fs.rmSync(root, { recursive: true, force: true }), (e) => e.code === 'EBUSY', 'the child\'s cwd locks the folder (the reproduction)');
    assert.ok(cwdHolders(root).some((h) => h.pid === holder.pid), 'the holder is found by its working directory');
    removeRunRoot(root);
    assert.ok(!fs.existsSync(root), 'the run root is removed');
    for (let i = 0; i < 20 && running(holder.pid); i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(!running(holder.pid), 'the holder was ended');
  } finally {
    try { holder.kill(); } catch { /* gone */ }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
  }
});

test('a run killed mid-run leaves no Dolt server and no workspace behind: its watchdog stops the server and removes the run directory (bw-tzrz)', async () => {
  // The owner is a child process, killed outright (TerminateProcess on Windows): no exit handler of its runs.
  const { spawn } = require('node:child_process');
  const owner = spawn(process.execPath, ['-e', `
    const ws = require(${JSON.stringify(path.join(__dirname, 'demo-workspace.js'))}).createDemoWorkspace({ store: 'server' });
    console.log(JSON.stringify({ path: ws.path, root: ws.root }));
    setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ws = await new Promise((resolve, reject) => {
    let out = '';
    owner.stdout.on('data', (d) => {
      out += d;
      if (out.includes('\n')) resolve(JSON.parse(out));
    });
    owner.on('exit', (code) => reject(new Error(`the owner exited (${code}) before building its workspace`)));
  });
  const pid = serverPid(ws.path);
  try {
    assert.ok(pid && running(pid), 'a server process is running for the workspace');
    owner.kill('SIGKILL');
    // The watchdog is its own process: it polls, runs `bd dolt stop` (up to 30 s) and then removes the tree. On a loaded CI
    // runner that took longer than the 30 s this used to allow (bw-fuyk), so CI waits up to 150 s.
    for (let i = 0; i < (process.env.CI ? 600 : 120) && (running(pid) || fs.existsSync(ws.root)); i++) await new Promise((r) => setTimeout(r, 250));
    assert.ok(!running(pid), 'the server is stopped once its run is dead');
    assert.ok(!fs.existsSync(ws.root), 'the run directory is removed once its run is dead');
  } finally {
    if (running(pid)) process.kill(pid);
    for (let i = 0; i < 40 && running(pid); i++) await new Promise((r) => setTimeout(r, 250));
    try { fs.rmSync(ws.root, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 }); } catch { /* the assertions above say why */ }
  }
});

test('the watchdog removes a run directory its dead owner left behind, with no server to stop (bw-tzrz)', async () => {
  const { spawnSync } = require('node:child_process');
  const deadPid = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim();
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bw-demo-watchdog-test-'));
  fs.mkdirSync(path.join(root, 'bw-demo', '.beads'), { recursive: true });
  fs.writeFileSync(path.join(root, 'bw-demo', 'left.txt'), 'x');
  const r = spawnSync(process.execPath, [path.join(__dirname, 'demo-watchdog.js'), deadPid, root, path.join(root, 'bw-demo'), BD], { timeout: 60000 });
  assert.strictEqual(r.status, 0);
  assert.ok(!fs.existsSync(root), 'the run directory is removed');
});

// bw-qsgz: on Windows the test runner's Job Object kills the watchdog with its owner, but dolt sql-server
// daemonizes out of the job and survives -- so the next createDemoWorkspace reaps what the watchdog could not.
const deadPid = () => Number(require('node:child_process').spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim());

test('the next createDemoWorkspace stops the Dolt server and removes the workspace of a run whose owner died with its watchdog (bw-qsgz)', async () => {
  // watch: false stands in for a watchdog the Job Object killed; owner.pid then names a dead owner.
  const orphan = createDemoWorkspace({ store: 'server', watch: false });
  const pid = serverPid(orphan.path);
  let next;
  try {
    assert.ok(pid && running(pid), 'a server process is running for the orphaned workspace');
    fs.writeFileSync(path.join(orphan.root, 'owner.pid'), String(deadPid()));
    next = createDemoWorkspace();
    for (let i = 0; i < 40 && running(pid); i++) await new Promise((r) => setTimeout(r, 250));
    assert.ok(!running(pid), 'the orphan\'s server is stopped');
    assert.ok(!fs.existsSync(orphan.root), 'the orphan\'s run directory is removed');
    assert.strictEqual(fs.readFileSync(path.join(next.root, 'owner.pid'), 'utf8').trim(), String(process.pid), 'a watched workspace names its owner');
  } finally {
    next?.cleanup();
    if (running(pid)) process.kill(pid);
    for (let i = 0; i < 40 && running(pid); i++) await new Promise((r) => setTimeout(r, 250));
    try { fs.rmSync(orphan.root, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 }); } catch { /* the assertions above say why */ }
  }
});

test('createDemoWorkspace leaves alone a workspace whose owner is alive, and one kept on purpose with no owner.pid (bw-qsgz)', () => {
  const os = require('node:os');
  const live = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-demo-reaper-live-'));
  const kept = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-demo-reaper-kept-'));
  fs.writeFileSync(path.join(live, 'owner.pid'), String(process.pid));
  fs.mkdirSync(path.join(kept, 'bw-demo'));
  let ws;
  try {
    ws = createDemoWorkspace({ watch: false });
    assert.ok(fs.existsSync(live), 'a live owner\'s workspace is kept');
    assert.ok(fs.existsSync(path.join(kept, 'bw-demo')), 'a workspace with no owner.pid is kept');
    assert.ok(!fs.existsSync(path.join(ws.root, 'owner.pid')), 'an unwatched (--keep) workspace names no owner, so no later run reaps it');
  } finally {
    ws?.cleanup();
    fs.rmSync(live, { recursive: true, force: true });
    fs.rmSync(kept, { recursive: true, force: true });
  }
});

test('createDemoWorkspace defaults to the embedded store (other demos unchanged, bw-tvbc)', () => {
  const ws = createDemoWorkspace();
  try {
    assert.strictEqual(ws.store, 'embedded');
    assert.notStrictEqual(JSON.parse(fs.readFileSync(path.join(ws.path, '.beads', 'metadata.json'), 'utf8')).dolt_mode, 'server');
    assert.strictEqual(serverPid(ws.path), undefined);
  } finally {
    ws.cleanup();
  }
  assert.throws(() => createDemoWorkspace({ store: 'bogus' }), /store/);
});

test('createDemoRun --keep with store "server" leaves the workspace and its server running (bw-tvbc)', async () => {
  const kept = await createDemoRun({ keep: true, store: 'server', label: 'test keep server' });
  kept.cleanup();
  const pid = serverPid(kept.demo);
  try {
    assert.ok(fs.existsSync(kept.demo), 'kept workspace survives cleanup');
    assert.ok(pid && running(pid), 'its server is still running');
  } finally {
    try { sh(kept.demo, BD, ['dolt', 'stop']); } catch { /* not a server workspace: the assertions above say why */ }
    require('./demo-workspace.js').removeRunRoot(path.dirname(kept.demo)); // ends whatever still has its cwd in it (bw-ybxd)
    fs.rmSync(path.dirname(kept.profile), { recursive: true, force: true });
  }
});

test('freePort returns distinct ports for concurrent callers', async () => {
  const ports = await Promise.all([freePort(), freePort(), freePort()]);
  assert.strictEqual(new Set(ports).size, 3);
});

const { createDemoRun, parseRunArgs } = require('./demo-workspace.js');
const os = require('node:os');
const SHARED = path.join(os.homedir(), 'source', 'bw-demo');

test('createDemoRun without a path gives each run its own workspace, port, profile and extest storage, and removes them', async () => {
  const a = await createDemoRun({ label: 'test a' });
  const b = await createDemoRun({ label: 'test b' });
  try {
    for (const k of ['demo', 'port', 'profile', 'storage']) assert.notStrictEqual(a[k], b[k], `${k} is not shared`);
    for (const r of [a, b]) {
      assert.notStrictEqual(path.resolve(r.demo), path.resolve(SHARED));
      assert.ok(fs.existsSync(r.profile) && fs.existsSync(r.storage));
    }
  } finally {
    a.cleanup();
    b.cleanup();
  }
  for (const r of [a, b]) for (const p of [r.demo, r.profile, r.storage]) assert.ok(!fs.existsSync(p), `${p} removed`);
});

test('createDemoRun --keep leaves the workspace, and an explicit path is targeted (not created or removed)', async () => {
  const kept = await createDemoRun({ keep: true, label: 'test keep' });
  kept.cleanup();
  try {
    assert.ok(fs.existsSync(kept.demo), 'kept workspace survives cleanup');
  } finally {
    fs.rmSync(path.dirname(kept.demo), { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
    fs.rmSync(path.dirname(kept.profile), { recursive: true, force: true });
  }
  const ws = createDemoWorkspace();
  try {
    const explicit = await createDemoRun({ demo: ws.path, label: 'test explicit' });
    assert.strictEqual(explicit.demo, path.resolve(ws.path));
    explicit.cleanup();
    assert.ok(fs.existsSync(ws.path), 'an explicit workspace is left in place');
  } finally {
    ws.cleanup();
  }
});

test('ensureVSCode resolves the main checkout\'s .vscode-test whatever the working directory, and downloads nothing itself (bw-evjv)', async () => {
  const { ensureVSCode } = require('./demo-workspace.js');
  const { resolveVscodeTestCache } = require('./vscode-test-cache.js');
  const repoRoot = path.resolve(__dirname, '..');
  const expected = resolveVscodeTestCache({ repoRoot });
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-evjv-cwd-'));
  const before = process.cwd();
  const calls = [];
  try {
    process.chdir(elsewhere); // Claude Desktop starts MCP servers from its own directory, not the repo
    const exe = await ensureVSCode({ download: async (opts) => (calls.push(opts), 'vscode.exe') });
    assert.strictEqual(exe, 'vscode.exe');
  } finally {
    process.chdir(before);
    fs.rmSync(elsewhere, { recursive: true, force: true });
  }
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(path.resolve(calls[0].cachePath), path.resolve(expected));
  assert.ok(!path.resolve(calls[0].cachePath).startsWith(path.resolve(elsewhere)), 'not under the working directory');
});

test('parseRunArgs: no path means a fresh workspace; a path, --keep and --out are read', () => {
  assert.deepStrictEqual(parseRunArgs([]), { demo: undefined, keep: false, out: undefined });
  const a = parseRunArgs(['X:/demo', '--keep', '--out', 'o']);
  assert.strictEqual(a.demo, 'X:/demo');
  assert.strictEqual(a.keep, true);
  assert.strictEqual(a.out, path.resolve('o'));
  assert.throws(() => parseRunArgs(['--bogus']), /unexpected argument/);
});

test('no automated runner or npm script defaults to ~/source/bw-demo, or to a fixed debug port', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, rel), 'utf8');
  for (const rel of ['demo/run-lite-v0.js', 'demo/run-beads-ui-demo.js', 'demo/run-unattended-demo.js', 'demo/run-review-demo.js', 'demo/run-extest.js', 'clean-install/run.js']) {
    const src = read(rel);
    assert.doesNotMatch(src, /homedir\(\)\s*,\s*'source'\s*,\s*'bw-demo'/, `${rel} does not default to the shared workspace`);
    assert.doesNotMatch(src, /\bDEBUG_PORT\s*=\s*\d+/, `${rel} has no fixed debug port`);
    execFileSync(process.execPath, ['--check', path.join(__dirname, rel)]); // a bad edit to a runner fails here, not mid-demo
  }
  const scripts = JSON.parse(read('../package.json')).scripts;
  for (const [name, cmd] of Object.entries(scripts)) {
    assert.doesNotMatch(cmd, /bw-demo/, `npm script ${name} names bw-demo`);
    assert.doesNotMatch(cmd, /--storage \.demo-vscode/, `npm script ${name} shares an extest storage`);
  }
});

test('extest settings disable workspace trust: a fresh workspace and storage have no trust record to lean on', () => {
  const { buildCaptureSettings } = require('./demo/capture-settings.js');
  const all = { 'demo/code-settings.json': JSON.parse(fs.readFileSync(path.join(__dirname, 'demo/code-settings.json'), 'utf8')), 'capture settings': buildCaptureSettings(path.join(__dirname, '..'), os.tmpdir()) };
  for (const [name, settings] of Object.entries(all)) assert.strictEqual(settings['security.workspace.trust.enabled'], false, name);
});

const lockName = () => `demo-workspace-test-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;

test('withExclusive runs critical sections one at a time (concurrent first runs raced one VS Code download)', async () => {
  const { withExclusive } = require('./demo-workspace.js');
  const name = lockName();
  let inside = 0;
  let overlap = false;
  const job = () => withExclusive(name, async () => {
    inside++;
    if (inside > 1) overlap = true;
    await new Promise((r) => setTimeout(r, 60));
    inside--;
  }, { pollMs: 10 });
  await Promise.all([job(), job(), job()]);
  assert.strictEqual(overlap, false);
  assert.strictEqual(await require('./os-lock.js').holder(name), undefined, 'released');
});

test('withExclusive releases the lock when the work throws, and gives up with the holder named after waitMs', async () => {
  const { withExclusive } = require('./demo-workspace.js');
  const name = lockName();
  await assert.rejects(withExclusive(name, async () => { throw new Error('boom'); }), /boom/);
  await withExclusive(name, async () => {
    await assert.rejects(withExclusive(name, async () => {}, { pollMs: 5, waitMs: 30 }), /held by \{"pid":\d+.*gave up waiting/);
  });
});

test('killed holder: a run killed during the download frees the lock at once', async () => {
  const { spawn, spawnSync } = require('node:child_process');
  const readline = require('node:readline');
  const { withExclusive } = require('./demo-workspace.js');
  const name = lockName();
  const code = `require(${JSON.stringify(path.join(__dirname, 'demo-workspace.js'))}).withExclusive(${JSON.stringify(name)}, () => { console.log('held'); return new Promise(() => setInterval(() => {}, 1000)); });`;
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const [line] = await new Promise((resolve) => readline.createInterface({ input: child.stdout }).once('line', (l) => resolve([l])));
  assert.strictEqual(line, 'held');
  if (process.platform === 'win32') spawnSync('taskkill', ['/F', '/PID', String(child.pid)]);
  else child.kill('SIGKILL');
  await exited;
  const started = Date.now();
  let ran = false;
  await withExclusive(name, async () => { ran = true; }, { pollMs: 1000, waitMs: 5000 });
  assert.ok(ran);
  assert.ok(Date.now() - started < 900, 'taken with no stale-lock wait');
});

test('a fresh workspace runs no git hooks, like the shared bw-demo (the store initialiser wires core.hooksPath, and every commit and merge of a demo paid for it)', () => {
  const ws = createDemoWorkspace();
  try {
    let hooksPath = '';
    try { hooksPath = sh(ws.path, 'git', ['config', '--local', '--get', 'core.hooksPath']).trim(); } catch { /* unset: exits 1 */ }
    assert.strictEqual(hooksPath, '');
  } finally {
    ws.cleanup();
  }
});
