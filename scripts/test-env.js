'use strict';
/**
 * Sealed-off environment for test runs (bw-qhru.2). Plain JS so src/test/runTest.ts and
 * scripts/run-script-tests.js can both use it. See docs/testing.md, "Sealed-off test environment".
 *
 *   createTestEnv()   -> { env, runDir, cleanup() }: an allowlisted environment whose HOME, USERPROFILE,
 *                        APPDATA, LOCALAPPDATA, TEMP and TMP live in a per-run folder under the OS temp dir.
 *   snapshotLeaks()   -> what the real machine looks like (bw-* temp entries, ~/.beads, ~/.gitconfig).
 *   assertNoLeaks(s)  -> throws, naming each path, if the machine changed since the snapshot.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Only these variables are passed through (case-insensitive: Windows env names are). Whatever VS Code, node,
// git and bd need to start and find their executables; nothing identifying the user, the session or a backend.
const ALLOW = [
  'PATH', 'PATHEXT', 'SystemRoot', 'windir', 'ComSpec', 'SystemDrive', 'NUMBER_OF_PROCESSORS',
  'OS', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER', 'PROCESSOR_LEVEL', 'PROCESSOR_REVISION',
  'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData',
  'CommonProgramFiles', 'CommonProgramFiles(x86)', 'CommonProgramW6432',
  'ALLUSERSPROFILE', 'PUBLIC', 'COMPUTERNAME', 'USERNAME', 'USERDOMAIN', 'LOGNAME', 'USER',
  'LANG', 'LC_ALL', 'TERM', 'SHELL', 'DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS',
  'BW_TEST_GREP', 'CI',
];
const DENY = /^(CLAUDE_|BD_|BEADS_|ELECTRON_RUN_AS_NODE$)/i;

function createTestEnv({ base = process.env, tmpRoot = os.tmpdir() } = {}) {
  const runDir = fs.mkdtempSync(path.join(tmpRoot, 'bw-sealed-'));
  const sub = (name) => {
    const d = path.join(runDir, name);
    fs.mkdirSync(d, { recursive: true });
    return d;
  };
  const home = sub('home');
  const tmp = sub('tmp');
  const gitconfig = path.join(runDir, 'gitconfig');
  fs.writeFileSync(gitconfig, '');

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
  });

  // Returns the number of bw-* scratch folders the run created in its sealed temp (they are deleted with it).
  function cleanup() {
    let scratch = 0;
    try {
      scratch = fs.readdirSync(tmp).filter((n) => n.startsWith('bw-')).length;
    } catch {}
    // Git marks object files read-only, and bd/dolt children can hold a directory for a moment after exiting:
    // on Windows both make rmSync fail, so retry (synchronously, ~20s at most) and throw if it never goes.
    const deadline = Date.now() + 20000;
    for (;;) {
      try {
        fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        return scratch;
      } catch (e) {
        if (Date.now() > deadline) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
      }
    }
  }
  return { env, runDir, cleanup };
}

// The live bead store under ~/.beads is rewritten by every concurrent bd session, so its internals cannot be
// compared; only the layout around them is. Files directly in ~/.beads (config.yaml, metadata) are compared by
// size and mtime.
const LIVE_STORE = new Set(['embeddeddolt', 'dolt', 'shared-server', 'eventsData', 'backup']);

function walkNames(dir, out, skipTop) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (skipTop && LIVE_STORE.has(e.name)) continue;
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
    if (path.dirname(p) === beadsDir) stats[p] = stat(p);
  }
  const gitconfig = path.join(home, '.gitconfig');
  stats[gitconfig] = stat(gitconfig);
  return { home, tmpRoot, tmpEntries: new Set(tmpEntries), names, stats };
}

function diffSnapshots(before, after) {
  const out = [];
  for (const p of after.tmpEntries) if (!before.tmpEntries.has(p)) out.push(`added ${p}`);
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
  return [...new Set(out)];
}

function assertNoLeaks(before, opts = {}) {
  const after = snapshotLeaks({ home: before.home, tmpRoot: before.tmpRoot, ...opts });
  const changes = diffSnapshots(before, after);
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
