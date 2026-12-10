'use strict';
/**
 * Sealed-off environment for test runs (bw-qhru.2). Plain JS so src/test/runTest.ts and
 * scripts/run-script-tests.js can both use it. See docs/testing.md, "Sealed-off test environment".
 *
 *   createTestEnv()   -> { env, nodeEnv, runDir, cleanup(), ownWrites() }: an allowlisted environment whose HOME,
 *                        USERPROFILE, APPDATA, LOCALAPPDATA, TEMP and TMP live in a per-run folder under the OS temp
 *                        dir. nodeEnv also preloads scripts/leak-hook.js into node children; ownWrites() lists the
 *                        bw-* real-temp entries the hooked processes created.
 *   snapshotLeaks()   -> what the real machine looks like (bw-* temp entries, ~/.beads, ~/.gitconfig).
 *   assertNoLeaks(s, { ownWrites }) -> throws, naming each path, if the machine changed since the snapshot; a new
 *                        bw-* temp entry fails only if the run created it, otherwise it is only warned about.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { tempWorkspace, removeTempWorkspace, keepTemp } = require('./temp-workspace.js');
const { stopServersUnder, reapStragglers, OWNER_FILE } = require('./dolt-stragglers.js');

// Only these variables are passed through (case-insensitive: Windows env names are). Whatever VS Code, node,
// git and bd need to start and find their executables; nothing identifying the user, the session or a backend.
const ALLOW = [
  'PATH', 'PATHEXT', 'SystemRoot', 'windir', 'ComSpec', 'SystemDrive', 'NUMBER_OF_PROCESSORS',
  'OS', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER', 'PROCESSOR_LEVEL', 'PROCESSOR_REVISION',
  'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData',
  'CommonProgramFiles', 'CommonProgramFiles(x86)', 'CommonProgramW6432',
  'ALLUSERSPROFILE', 'PUBLIC', 'COMPUTERNAME', 'USERNAME', 'USERDOMAIN', 'LOGNAME', 'USER',
  'LANG', 'LC_ALL', 'TERM', 'SHELL', 'DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS',
  'BW_TEST_GREP', 'BW_TEST_FILES', 'CI',
  // bw-auda.5: a meta-test that spawns a runner script against a tiny fixture (not a real run of this
  // repo's own suite) sets this so the runner's shared-test-log reporter stays a no-op.
  'BW_TEST_LOG_DISABLE',
  // bw-hgax: a meta-test's fixture quarantine list (scripts/quarantine.js), read where the run line is written.
  'BW_QUARANTINE_FILE',
  // bw-eawb: what the shared test-run log records about who started a run and whether it was meant to fail
  // (a red-first test; the merge queue's runs and the bead ids they check). Identify a bead, not the user.
  'BW_EXPECT_RED', 'BW_RUN_SOURCE', 'BW_RUN_BEADS',
  // bw-atnb: the merge queue's shadow runs after merge record `scope: "shadow"` (src/dispatch/shadowRuns.ts).
  'BW_RUN_SCOPE',
  // bw-ctas: a meta-test's own run log (scripts/pass-cache.test.js), so the reporter appends where the runner's cache looked.
  'BW_RUN_LOG_FILE',
  // bw-bdhg: where c8 (`npm run test:coverage`) collects V8 coverage; without it the extension host writes none.
  'NODE_V8_COVERAGE',
  // bw-jztx.10: size, seeds, replay and a deliberately wrong model rule for src/test/integration/mergeSequences.test.ts.
  'BW_MERGE_SEQ_SEEDS', 'BW_MERGE_SEQ_N', 'BW_MERGE_SEQ_REPLAY', 'BW_MERGE_SEQ_FAULT',
];
const DENY = /^(CLAUDE_|BD_|BEADS_|ELECTRON_RUN_AS_NODE$)/i;
const LEAK_HOOK = path.join(__dirname, 'leak-hook.js');

function createTestEnv({ base = process.env, tmpRoot = os.tmpdir() } = {}) {
  // bw-qtsp: also removed at exit if the runner dies before cleanup(); kept (and printed) with BW_KEEP_TEMP=1.
  // Read now: runTest.ts replaces process.env with the sealed environment, which does not pass BW_KEEP_TEMP on.
  const keep = keepTemp(base);
  // bw-fdkp: servers earlier runs left behind (a kill runs no cleanup) are stopped before this run adds its own.
  try { reapStragglers({ tmpRoot }); } catch { /* best effort: a failed sweep must not fail the run */ }
  const runDir = tempWorkspace('bw-sealed-', { root: tmpRoot, keep });
  fs.writeFileSync(path.join(runDir, OWNER_FILE), String(process.pid));
  const sub = (name) => {
    const d = path.join(runDir, name);
    fs.mkdirSync(d, { recursive: true });
    return d;
  };
  const home = sub('home');
  // bw-ebra: dolt's identity, set once here. Without it, every `bd init` in the run writes this one shared file, and
  // two test files doing that at once failed with "configuring dolt identity: setting dolt user.name: exit status 1"
  // (explainer/seed.test.js). bd leaves an existing identity untouched.
  fs.mkdirSync(path.join(home, '.dolt'), { recursive: true });
  fs.writeFileSync(path.join(home, '.dolt', 'config_global.json'), JSON.stringify({ 'user.name': 'beads', 'user.email': 'beads@localhost' }));
  const tmp = sub('tmp');
  const gitconfig = path.join(runDir, 'gitconfig');
  fs.writeFileSync(gitconfig, '');
  const leakLog = path.join(runDir, 'leaks.log');

  const allowed = new Set(ALLOW.map((k) => k.toLowerCase()));
  const env = {};
  for (const [k, v] of Object.entries(base)) {
    if (allowed.has(k.toLowerCase()) && !DENY.test(k)) env[k] = v;
  }
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    APPDATA: sub('appdata'),
    LOCALAPPDATA: sub('localappdata'),
    TEMP: tmp,
    TMP: tmp,
    TMPDIR: tmp,
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    // The empty global config has no user.name/email, and bd init and the seeds commit.
    GIT_AUTHOR_NAME: 'Beadweaver Test',
    GIT_AUTHOR_EMAIL: 'test@beadweaver.invalid',
    GIT_COMMITTER_NAME: 'Beadweaver Test',
    GIT_COMMITTER_EMAIL: 'test@beadweaver.invalid',
    // bw-eych: HOME above is a fresh empty dir, so there is no global core.editor to fall back on (unlike a
    // real machine). Without this, a test that triggers `git commit`/`rebase --continue` opens git's bundled
    // vi on COMMIT_EDITMSG and blocks on stdin forever -- mocha's async timeout cannot kill a sync child.
    GIT_EDITOR: 'true',
    // bw-snxn: where scripts/leak-hook.js records bw-* entries the run creates in the real temp dir.
    BW_LEAK_ROOT: tmpRoot,
    BW_LEAK_LOG: leakLog,
  });
  // Node children load the hook through NODE_OPTIONS. Not set on `env` itself: that also reaches VS Code's Electron
  // processes, so the extension host installs the hook from src/test/suite/index.ts instead.
  const nodeEnv = { ...env, NODE_OPTIONS: `--require ${JSON.stringify(LEAK_HOOK)}` };

  // Read before cleanup deletes the run folder, then kept.
  let own = null;
  function ownWrites() {
    if (own === null) {
      try {
        own = [...new Set(fs.readFileSync(leakLog, 'utf8').split(/\r?\n/).filter(Boolean))];
      } catch {
        own = [];
      }
    }
    return own;
  }

  // Returns the number of bw-* scratch folders the run created in its sealed temp (they are deleted with it).
  function cleanup() {
    ownWrites();
    let scratch = 0;
    try {
      scratch = fs.readdirSync(tmp).filter((n) => n.startsWith('bw-')).length;
    } catch {}
    if (keep) {
      removeTempWorkspace(runDir); // prints the path, leaves the folder
      return scratch;
    }
    // bw-fdkp: bd starts a Dolt sql-server for any store used in server mode in here, and it outlives the folder.
    stopServersUnder(runDir);
    // Git marks object files read-only, and bd/dolt children can hold a directory for a moment after exiting:
    // on Windows both make rmSync fail, so retry (synchronously, ~20s at most) and throw if it never goes.
    const deadline = Date.now() + 20000;
    for (;;) {
      try {
        fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        removeTempWorkspace(runDir); // already gone: only stops the exit handler looking for it
        return scratch;
      } catch (e) {
        if (Date.now() > deadline) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
      }
    }
  }
  return { env, nodeEnv, runDir, cleanup, ownWrites };
}

// The live bead store under ~/.beads is rewritten by every concurrent bd session, so its internals cannot be
// compared; only the layout around them is. Files directly in ~/.beads (config.yaml, metadata) are compared by
// size and mtime.
const LIVE_STORE = new Set(['embeddeddolt', 'dolt', 'shared-server', 'eventsData', 'backup']);

// bd itself rewrites some files directly in ~/.beads on ordinary activity (bw-vafg). `last-touched`,
// `.local_version` and `dolt-server.*` are bd bookkeeping: ignored entirely. `config.yaml` is rewritten by
// session-start hooks, so only its presence is compared, not its size or mtime.
const BD_VOLATILE = (name) => name === 'last-touched' || name === '.local_version' || name.startsWith('dolt-server.');
const BD_PRESENCE_ONLY = new Set(['config.yaml']);

function walkNames(dir, out, skipTop) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (skipTop && (LIVE_STORE.has(e.name) || BD_VOLATILE(e.name))) continue;
    const p = path.join(dir, e.name);
    out.add(p);
    if (e.isDirectory()) walkNames(p, out, false);
  }
}

function stat(p) {
  try {
    const s = fs.statSync(p);
    return `${s.size}:${s.mtimeMs}`;
  } catch {
    return null;
  }
}

function snapshotLeaks({ home = os.homedir(), tmpRoot = os.tmpdir() } = {}) {
  let tmpEntries = [];
  try {
    tmpEntries = fs.readdirSync(tmpRoot).filter((n) => n.startsWith('bw-') && !n.startsWith('bw-sealed-')).map((n) => path.join(tmpRoot, n));
  } catch {}
  const beadsDir = path.join(home, '.beads');
  const names = new Set();
  walkNames(beadsDir, names, true);
  const stats = {};
  for (const p of names) {
    if (path.dirname(p) === beadsDir) stats[p] = BD_PRESENCE_ONLY.has(path.basename(p)) ? 'present' : stat(p);
  }
  const gitconfig = path.join(home, '.gitconfig');
  stats[gitconfig] = stat(gitconfig);
  return { home, tmpRoot, tmpEntries: new Set(tmpEntries), names, stats };
}

// Returns [changes, others]: `others` are new bw-* temp entries the run did not create (ownWrites), which other
// sessions add to the shared temp dir all the time (bw-snxn).
function diffSnapshots(before, after, ownWrites = []) {
  const out = [];
  const others = [];
  const own = new Set(ownWrites.map((p) => (process.platform === 'win32' ? p.toLowerCase() : p)));
  for (const p of after.tmpEntries) {
    if (before.tmpEntries.has(p)) continue;
    if (own.has(process.platform === 'win32' ? p.toLowerCase() : p)) out.push(`added ${p}`);
    else others.push(p);
  }
  for (const p of after.names) if (!before.names.has(p)) out.push(`added ${p}`);
  for (const p of before.names) if (!after.names.has(p)) out.push(`removed ${p}`);
  const keys = new Set([...Object.keys(before.stats), ...Object.keys(after.stats)]);
  for (const p of keys) {
    const a = before.stats[p] ?? null;
    const b = after.stats[p] ?? null;
    if (a === b) continue;
    if (a === null) out.push(`added ${p}`);
    else if (b === null) out.push(`removed ${p}`);
    else out.push(`modified ${p}`);
  }
  return [[...new Set(out)], others];
}

function assertNoLeaks(before, { ownWrites = [], warn = console.warn, ...opts } = {}) {
  const after = snapshotLeaks({ home: before.home, tmpRoot: before.tmpRoot, ...opts });
  const [changes, others] = diffSnapshots(before, after, ownWrites);
  if (others.length) {
    const shown = others.slice(0, 10).map((p) => `\n  ${p}`).join('');
    const more = others.length > 10 ? `\n  ... and ${others.length - 10} more` : '';
    warn(`leak check: ${others.length} bw-* entr${others.length === 1 ? 'y' : 'ies'} appeared in the real temp dir during the run, not created by it (other sessions):${shown}${more}`);
  }
  if (changes.length) {
    throw new Error(`test run changed the real machine (${changes.length}):\n  ${changes.join('\n  ')}`);
  }
}

// Child processes (VS Code via @vscode/test-electron, node --test) are spawned with process.env merged in, so
// sealing means replacing the contents of process.env itself, not just passing an extra env object.
function sealProcessEnv(env, target = process.env) {
  for (const k of Object.keys(target)) delete target[k];
  Object.assign(target, env);
}

module.exports = { sealProcessEnv, createTestEnv, snapshotLeaks, assertNoLeaks, ALLOW };
