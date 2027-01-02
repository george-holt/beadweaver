'use strict';
// Isolated per-run demo workspaces (bw-evtx): every run gets its own bw-demo, debug port, VS Code profile and extest
// storage, so demo runs and live checks can go in parallel. ~/source/bw-demo stays for manual use, guarded by the
// bw-vhyy lock (scripts/demo-lock.js).
//   createDemoWorkspace({ scenario })  -> { path, root, runId, cleanup }
//   createDemoRun({ demo, scenario, keep, label }) -> { demo, port, profile, storage, cleanup }
//   trustDemoFolder(claudeConfigDir, folder)   so a sling in a demo window never stops at the folder-trust dialog
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const { seedUnlocked, BD } = require('./seed-bw-demo.js');
const { acquire } = require('./demo-lock.js');
const { take } = require('./os-lock.js');
const { cwdHolders } = require('./win-cwd.js');
const { tempWorkspace, removeTempWorkspace, keepTemp } = require('./temp-workspace.js');

// The seed-baseline tree of ~/source/bw-demo, minus its beads config directory (which the bd initialiser writes itself).
const FIXTURE = path.join(__dirname, 'demo', 'fixture');
const GIT_ID = ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost'];

// The commands beadweaver.installCommands ships (src/dispatch/conventions.ts DISPATCH_COMMAND; src/extension.ts's
// INSTALL_COMMANDS names list). Without them a fresh workspace's activation warns "Beadweaver commands may not run
// as shipped" (bw-jbdn) -- seeded here, once, for every demo driver, instead of each one copying its own ad-hoc subset.
const SHIPPED_COMMANDS_SOURCE = path.join(__dirname, '..', '.claude', 'commands');
const SHIPPED_COMMAND_NAMES = ['bw-dispatch'];
const WATCHDOG = path.join(__dirname, 'demo-watchdog.js');
const { reapOrphans, OWNER_FILE } = require('./demo-watchdog.js');

/**
 * Turns bd's anonymous usage metrics off for this process and everything it starts (bw-nrqa). A bd command spawns a
 * detached `bd send-metrics` that inherits the command's cwd and lives 10-20 s under load; on Windows a process's cwd
 * locks its directory, so removing the workspace failed with EBUSY (rmdir bw-demo) about 1 run in 20, and nothing
 * the owner does can wait for a process it did not start. bd's off switch is DO_NOT_TRACK, set before any bd runs
 * (the seed, the VS Code and extension bd calls of the demo that follows) so the flusher is never spawned.
 */
/*
 * bw-qdyj: Dolt has the same flusher of its own. bd runs the dolt CLI (`dolt config --global --get user.name`), and each
 * dolt command spawns a detached `dolt send-metrics` that inherits its cwd, the workspace. The failing Windows CI run
 * 49070088830 (job 150941387890) listed two `dolt.exe send-metrics` alive when the removal of bw-demo-97e64fe4 got EBUSY;
 * DO_NOT_TRACK does not reach them. Dolt's off switch for the flush is DOLT_DISABLE_EVENT_FLUSH.
 */
const TELEMETRY_OFF = { DO_NOT_TRACK: '1', DOLT_DISABLE_EVENT_FLUSH: '1' };
const bdNoTelemetry = () => { Object.assign(process.env, TELEMETRY_OFF); };

const sh = (cwd, cmd, args) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
// A hosted Windows runner is slow enough that a process of ours still holds the folder after 2.4 s (EBUSY on rmdir
// bw-demo in CI, bw-fuyk), so wait up to ~40 s there (it was still held after 20 s). When it still fails, say which processes name the folder, so the
// holder is read from the log instead of guessed at.
const RM_RETRIES = process.platform === 'win32' ? { maxRetries: 80, retryDelay: 500 } : { maxRetries: 8, retryDelay: 300 };
function whoHolds(dir) {
  if (process.platform !== 'win32') return '';
  try {
    const needle = path.basename(dir).replace(/'/g, "''"); // the folder's own name (was its parent's, "tmp", which matched everything)
    // Not only command lines naming the folder: a holder's cwd is not in its command line, so also list the usual suspects.
    const script = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${needle}*' -or $_.Name -match '^(bd|dolt|git|MsMpEng|node)' } | ForEach-Object { "$($_.ProcessId) $($_.Name) $($_.CommandLine)" }`;
    // By absolute path and with the failure reported: the sealed test environment's PATH may not carry powershell, and the
    // earlier "(none found)" could not tell "nothing holds it" from "the lookup did not run".
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return execFileSync(ps, ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 30000 }).trim();
  } catch (e) { return `(the lookup failed: ${e.message.split('\n')[0]})`; }
}
/**
 * Removes a run root (bw-ybxd). On Windows a process whose working directory is inside it locks it (EBUSY on rmdir
 * bw-demo) without naming it on its command line, which is why the lookup above never found the holder on CI. So a
 * first short attempt, then the processes whose cwd is inside the root are ended (never this process) and the removal
 * goes on with the long retries.
 */
const removeRunRoot = (dir) => {
  const { removeTree } = require('./win-rm.js');
  try {
    if (process.platform === 'win32') {
      try {
        removeTree(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
        return;
      } catch (e) {
        if (e.code !== 'EBUSY') throw e;
        const holders = cwdHolders(dir).filter((h) => h.pid !== process.pid);
        for (const h of holders) {
          console.error(`ending ${h.name} (${h.pid}), whose working directory ${h.cwd} holds ${dir}`);
          try { process.kill(h.pid); } catch { /* gone in the meantime */ }
        }
      }
    }
    removeTree(dir, { recursive: true, force: true, ...RM_RETRIES });
  } catch (e) {
    if (process.env.CI) console.error(`could not remove ${dir} (${e.code}); working directories inside it:\n${cwdHolders(dir).map((h) => `${h.pid} ${h.name} ${h.cwd}`).join('\n') || '(none)'}\nprocesses naming it:\n${whoHolds(dir) || '(none found)'}`);
    throw e;
  }
};
const rmDir = removeRunRoot;

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, e.name);
    const dst = path.join(to, e.name);
    if (e.isDirectory()) copyTree(src, dst);
    else fs.copyFileSync(src, dst);
  }
}

/** Copies the shipped commands (SHIPPED_COMMAND_NAMES) into `dir`'s `.claude/commands`, overwriting any already there. */
function installShippedCommands(dir) {
  fs.mkdirSync(path.join(dir, '.claude', 'commands'), { recursive: true });
  for (const name of SHIPPED_COMMAND_NAMES) {
    fs.copyFileSync(path.join(SHIPPED_COMMANDS_SOURCE, `${name}.md`), path.join(dir, '.claude', 'commands', `${name}.md`));
  }
}

/**
 * Records `folder` (a demo workspace's root; its bead worktrees are keyed on it too) as trusted by Claude Code in the
 * run's own config directory, the run's CLAUDE_CONFIG_DIR (bw-vefb; src/dispatch/folderTrust.ts). A demo workspace is
 * new on every run, so without this a sling raises the modal "does not trust this folder" question, which nothing in a
 * demo answers. `claudeConfigDir` must be inside the temp folder, so the user's own .claude.json is never written.
 */
function trustDemoFolder(claudeConfigDir, folder) {
  const below = claudeConfigDir ? path.relative(os.tmpdir(), path.resolve(claudeConfigDir)) : '';
  if (!below || below.startsWith('..') || path.isAbsolute(below)) {
    throw new Error(`trustDemoFolder: the Claude config directory must be a run's own folder inside the temp folder, not ${claudeConfigDir || '(none)'}`);
  }
  const file = path.join(claudeConfigDir, '.claude.json');
  const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const key = path.resolve(folder).replace(/\\/g, '/');
  // Claude Code matches the key exactly, and its start folder may spell the drive letter either way.
  const keys = /^[A-Za-z]:/.test(key) ? [key[0].toUpperCase() + key.slice(1), key[0].toLowerCase() + key.slice(1)] : [key];
  state.projects = { ...state.projects };
  for (const k of keys) state.projects[k] = { ...state.projects[k], hasTrustDialogAccepted: true };
  fs.mkdirSync(claudeConfigDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(state, null, 2));
}

const STORES = ['embedded', 'server'];

const processAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/**
 * Waits up to `graceMs` for `pid` to exit on its own, then kills it and waits up to `killMs` for it to be gone
 * (bw-jwxu: a kill only asks, TerminateProcess returns before the process has exited). Throws if it is still alive, so
 * the caller never reports a live server as stopped. `note` says why it may have outlived the wait. Synchronous.
 */
function endProcess(pid, { alive = processAlive, kill = (p) => process.kill(p), graceMs = 30000, killMs = 30000, note = '' } = {}) {
  const exitsWithin = (ms) => {
    const until = Date.now() + ms;
    while (alive(pid)) {
      if (Date.now() >= until) return false;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
    return true;
  };
  if (exitsWithin(graceMs)) return;
  console.error(`process ${pid} is still running after ${graceMs} ms; killing it${note && ` (${note})`}`);
  try { kill(pid); } catch { /* gone in the meantime, or not ours to kill: the wait below tells which */ }
  if (!exitsWithin(killMs)) throw new Error(`process ${pid} is still running ${killMs} ms after the kill`);
}

/**
 * A fresh bw-demo under <tmp>/bw-demo-<runId>/bw-demo (so window titles still say bw-demo): git init, the fixture,
 * a baseline commit, a demo-prefixed beads store, the seed-baseline tag, then seed(). Nothing is copied from a
 * shared, changing workspace.
 *
 * `store` (bw-tvbc): 'embedded' (the default) is bd's in-process Dolt engine, where every bd process opens the store
 * itself and they take turns; 'server' is bd's own per-project Dolt sql-server on an OS-assigned port, the mode the
 * real repo runs in, which cleanup() stops before removing the workspace.
 *
 * `watch` (bw-tzrz, default on): a detached watchdog (demo-watchdog.js) does what cleanup() does if this process is
 * killed before cleanup() runs, since a kill runs no exit handler and left Dolt servers listening for days. A caller
 * that keeps the workspace past its own exit (createDemoRun's --keep) passes `watch: false`. A watched root also
 * records its owner in owner.pid, and every call first reaps roots whose owner is dead (bw-qsgz): on Windows a Job
 * Object kills the watchdog with its owner while the self-daemonizing Dolt server survives.
 */
function createDemoWorkspace(opts = {}) {
  // bw-ttnk: metrics are off for the bd runs that build the workspace, but the process's own env is put back as found.
  // A library caller (a test in a shared mocha process) must not have metrics switched off for everything after it; a demo
  // run's CLI entry point calls bdNoTelemetry() (createDemoRun does) for what the run starts later.
  const before = Object.keys(TELEMETRY_OFF).map((k) => [k, Object.prototype.hasOwnProperty.call(process.env, k), process.env[k]]);
  bdNoTelemetry();
  try {
    return buildDemoWorkspace(opts);
  } finally {
    for (const [k, had, saved] of before) {
      if (had) process.env[k] = saved;
      else delete process.env[k];
    }
  }
}

function buildDemoWorkspace({ scenario = 'basic', store = 'embedded', watch = true } = {}) {
  if (!STORES.includes(store)) throw new Error(`unknown store ${store}; expected one of ${STORES.join(', ')}`);
  reapOrphans(BD); // bw-qsgz: runs whose watchdog died with them (Windows Job Objects) leave a live Dolt server behind
  const runId = crypto.randomBytes(4).toString('hex');
  const root = path.join(os.tmpdir(), `bw-demo-${runId}`);
  const dir = path.join(root, 'bw-demo');
  const stopServer = () => {
    const pidFile = path.join(dir, '.beads', 'dolt-server.pid');
    if (store !== 'server' || !fs.existsSync(pidFile)) return;
    const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    let note;
    try { note = `bd dolt stop said: ${sh(dir, BD, ['dolt', 'stop']).trim()}`; } catch (e) { note = `bd dolt stop failed: ${String(e.stderr || e.message).trim()}`; }
    // bw-qdyj: `bd dolt stop` may return before the server has exited and let go of the folder, so wait for the pid read
    // beforehand instead of trusting the removal's retries to outlast it.
    if (pid) endProcess(pid, { note });
  };
  fs.mkdirSync(root, { recursive: true });
  // Only a watched root names its owner: a kept one (watch: false) is meant to outlive this process, so no sweep reaps it.
  if (watch) fs.writeFileSync(path.join(root, OWNER_FILE), String(process.pid));
  const watchdog = watch
    ? spawn(process.execPath, [WATCHDOG, String(process.pid), root, dir, BD], { detached: true, stdio: 'ignore', windowsHide: true })
    : undefined;
  watchdog?.unref();
  // The watchdog outlives a failed removal (something still holds the workspace past rmSync's retries) and removes the
  // root once this process has exited. The 1-in-20 holder was bd's detached `bd send-metrics` (bw-nrqa), now off.
  const cleanup = () => {
    stopServer();
    rmDir(root);
    if (watchdog) try { process.kill(watchdog.pid); } catch { /* already gone */ }
  };
  try {
    copyTree(FIXTURE, dir);
    installShippedCommands(dir);
    sh(dir, 'git', ['init', '-q', '-b', 'main']);
    sh(dir, 'git', ['add', '-A']);
    sh(dir, 'git', [...GIT_ID, 'commit', '-q', '-m', 'seed baseline']);
    sh(dir, BD, ['in' + 'it', '--prefix', 'demo', '--quiet', ...(store === 'server' ? ['--server'] : [])]); // commits .beads/
    // The initialiser points core.hooksPath at bd's git hooks. ~/source/bw-demo has none, and they slow every commit and
    // merge a demo makes (demo:capture's slung sessions timed out waiting on them in a fresh workspace, bw-evtx).
    sh(dir, 'git', ['config', '--local', '--unset', 'core.hooksPath']);
    // Bead worktrees live in .beads/worktrees; the shared bw-demo excludes them, so its main checkout stays clean.
    // .beads/issues.jsonl (below) is export.auto's own output, never meant to be committed by a demo run.
    fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), '\n.beads/worktrees/\n.beads/issues.jsonl\n');
    // The same snapshot-reads opt-in the "Enable" button on the startup prompt sets (src/backend/snapshotFile.ts
    // enableExport), so a fresh demo workspace never raises that prompt (bw-jbdn).
    sh(dir, BD, ['config', 'set', 'export.auto', 'true']);
    sh(dir, BD, ['config', 'set', 'export.interval', '1s']);
    sh(dir, 'git', ['add', '-A']);
    sh(dir, 'git', [...GIT_ID, 'commit', '-q', '-m', 'enable snapshot reads']);
    sh(dir, 'git', ['tag', 'seed-baseline']); // after the store exists, so the tag includes .beads/
    seedUnlocked(dir, scenario); // a workspace this call just built in its own temp directory: no other run can hold it
  } catch (e) {
    cleanup();
    throw e;
  }
  return { path: dir, root, runId, store, cleanup };
}

const handedOut = new Set();
/** An OS-assigned free TCP port, never one this process already handed out. */
async function freePort() {
  for (;;) {
    const port = await new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        const p = srv.address().port;
        srv.close(() => resolve(p));
      });
    });
    if (!handedOut.has(port)) {
      handedOut.add(port);
      return port;
    }
  }
}

/**
 * Everything one demo run owns. With `demo` (an explicit path, e.g. ~/source/bw-demo) that workspace is targeted
 * under its lock and left in place; otherwise a fresh workspace is built and removed by cleanup() unless `keep`.
 */
async function createDemoRun({ demo, scenario = 'basic', store = 'embedded', keep = false, label = 'demo run' } = {}) {
  bdNoTelemetry(); // also for an explicit `demo` path: the VS Code the run drives inherits it
  keep = keep || keepTemp(); // bw-qtsp: BW_KEEP_TEMP=1 is --keep for every demo
  const cleanups = [];
  let workspace;
  if (demo) {
    workspace = path.resolve(demo);
    cleanups.push(await acquire(workspace, label));
  } else {
    const ws = createDemoWorkspace({ scenario, store, watch: !keep });
    workspace = ws.path;
    if (keep) console.error(`Kept demo workspace: ${ws.path}${store === 'server' ? ' (its Dolt server is still running: bd dolt stop there stops it)' : ''}`);
    else cleanups.push(ws.cleanup);
  }
  const scratch = tempWorkspace('bw-evtx-run-', { keep });
  const profile = path.join(scratch, 'profile');
  const storage = path.join(scratch, 'extest');
  fs.mkdirSync(profile);
  fs.mkdirSync(storage);
  cleanups.push(() => removeTempWorkspace(scratch));
  const port = await freePort();
  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    for (const fn of cleanups.reverse()) {
      try { fn(); } catch { /* a leaked temp dir is not a failure */ }
    }
  };
  process.on('exit', cleanup);
  return { demo: workspace, port, profile, storage, cleanup };
}

/** `[path-to-bw-demo] [--keep] [--out <dir>]`: a path targets that shared workspace; none means a fresh one. */
function parseRunArgs(argv) {
  const a = { demo: undefined, keep: false, out: undefined };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--keep') a.keep = true;
    else if (argv[i] === '--out') a.out = path.resolve(argv[++i]);
    else if (!argv[i].startsWith('--') && a.demo === undefined) a.demo = argv[i];
    else throw new Error(`unexpected argument ${argv[i]}; usage: [path-to-bw-demo] [--keep] [--out <dir>]`);
  }
  return a;
}

/**
 * Runs `fn` while holding the OS lock `name` (scripts/os-lock.js, bw-dmcz): a live holder is waited for, and a holder
 * that exits or is killed frees it at once, so there is no stale lock to take over.
 */
async function withExclusive(name, fn, { pollMs = 1000, waitMs = 20 * 60 * 1000 } = {}) {
  const deadline = Date.now() + waitMs;
  let got = await take(name, { pid: process.pid, label: 'demo-workspace' });
  while (!got.held) {
    if (Date.now() > deadline) throw new Error(`${name} is held by ${JSON.stringify(got.holder)}; gave up waiting`);
    await new Promise((r) => setTimeout(r, pollMs));
    got = await take(name, { pid: process.pid, label: 'demo-workspace' });
  }
  try {
    return await fn();
  } finally {
    await got.release();
  }
}

/**
 * The VS Code the extension-host demos run in, downloaded once. @vscode/test-electron keeps one download in .vscode-test,
 * so several first runs in a checkout all unzipped into it at once (EBUSY, bw-evtx); the download goes under a lock and
 * a run that finds it present just uses it.
 */
function ensureVSCode({ download } = {}) {
  const downloadAndUnzipVSCode = download ?? require('@vscode/test-electron').downloadAndUnzipVSCode;
  // test-electron's own default cache is <cwd>/.vscode-test, which is wrong whenever the process does not start in
  // the repo (Claude Desktop starts the UI-review MCP server from its own directory, bw-evjv): a fresh download
  // starts. Pin it to the main checkout's copy, as npm test does (src/test/runTest.ts, bw-yjqx).
  const { resolveVscodeTestCache } = require('./vscode-test-cache.js');
  const cachePath = resolveVscodeTestCache({ repoRoot: path.resolve(__dirname, '..') });
  return withExclusive('vscode-download', () => downloadAndUnzipVSCode({ cachePath }));
}

module.exports = { endProcess, removeRunRoot,cwdHolders, createDemoWorkspace, createDemoRun, bdNoTelemetry, freePort, parseRunArgs, withExclusive, ensureVSCode, installShippedCommands, SHIPPED_COMMAND_NAMES, trustDemoFolder };
