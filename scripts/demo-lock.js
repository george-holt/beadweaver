'use strict';
// The bw-demo lock (bw-vhyy): one process at a time may reseed or drive the bw-demo workspace.
//   node scripts/demo-lock.js run [--demo <path>] [--label <text>] -- <command...>
// Concurrent sessions share ~/source/bw-demo, and every demo runner reseeds it (seed-bw-demo.js), so a second run
// silently replaced what the first was checking (bw-pqcq saw 4 cards instead of 100). The lock is a file in the
// workspace's .git directory (git ignores it; `git reset --hard` leaves it), created exclusively, naming its holder's
// pid and label. A holder whose process is gone left a stale lock, which the next acquire takes over. A live holder is
// waited for, up to BW_DEMO_LOCK_WAIT_MS (default 20 min), then the acquire fails naming it. The holder exports
// BW_DEMO_LOCK=<demo path>, so its children (a runner's seed-bw-demo.js call, the VS Code it drives) pass through.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ENV = 'BW_DEMO_LOCK';
const DEFAULT_WAIT_MS = 20 * 60 * 1000;

const lockPath = (demo) => path.join(path.resolve(demo), '.git', 'bw-demo.lock');

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function readLock(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Take the lock on `demo` for this process, waiting for a live holder. Returns the release function; the lock is
 * also released when this process exits. A no-op (with a no-op release) in a child of the holder.
 */
function acquire(demo, label, { waitMs = Number(process.env.BW_DEMO_LOCK_WAIT_MS ?? DEFAULT_WAIT_MS), pollMs = 2000, log = (m) => console.error(m) } = {}) {
  const resolved = path.resolve(demo);
  if (process.env[ENV] === resolved) return () => {};
  const file = lockPath(resolved);
  const deadline = Date.now() + waitMs;
  let announced = false;
  for (;;) {
    try {
      fs.writeFileSync(file, JSON.stringify({ pid: process.pid, label, host: os.hostname(), startedAt: new Date().toISOString() }), { flag: 'wx' });
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const held = readLock(file);
    if (!held || !alive(held.pid)) {
      log(`bw-demo lock: taking over a stale lock${held ? ` from ${held.label} (pid ${held.pid}, gone)` : ''}`);
      fs.rmSync(file, { force: true });
      continue;
    }
    const who = `${held.label} (pid ${held.pid}, since ${held.startedAt})`;
    if (Date.now() >= deadline) {
      throw new Error(`${resolved} is in use by ${who}; gave up after ${Math.round(waitMs / 1000)}s. Wait for it, or end that process if it is stuck.`);
    }
    if (!announced) {
      log(`bw-demo lock: ${resolved} is in use by ${who}; waiting...`);
      announced = true;
    }
    sleep(Math.min(pollMs, Math.max(1, deadline - Date.now())));
  }
  process.env[ENV] = resolved;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    if (readLock(file)?.pid === process.pid) fs.rmSync(file, { force: true });
    if (process.env[ENV] === resolved) delete process.env[ENV];
    process.removeListener('exit', release);
  };
  process.on('exit', release);
  return release;
}

/** One argument as the shell `spawnSync(..., { shell: true })` uses will hand it on: cmd.exe on Windows, sh elsewhere. */
function quote(arg) {
  if (arg !== '' && !/[\s"'\\^&|<>()%!$`*?;]/.test(arg)) return arg;
  if (process.platform !== 'win32') return `'${arg.replace(/'/g, `'\\''`)}'`;
  // The C runtime's rules: backslashes are literal unless they precede a quote, where they double.
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

module.exports = { acquire, lockPath, ENV };

if (require.main === module) {
  const args = process.argv.slice(2);
  const dash = args.indexOf('--');
  if (args[0] !== 'run' || dash < 0 || dash === args.length - 1) {
    console.error('usage: node scripts/demo-lock.js run [--demo <path>] [--label <text>] -- <command...>');
    process.exit(2);
  }
  const opts = args.slice(1, dash);
  const opt = (name, fallback) => (opts.includes(name) ? opts[opts.indexOf(name) + 1] : fallback);
  const demo = opt('--demo', path.join(os.homedir(), 'source', 'bw-demo'));
  const command = args.slice(dash + 1);
  let release;
  try {
    release = acquire(demo, opt('--label', command.join(' ')));
  } catch (e) {
    console.error(`bw-demo lock: ${e.message}`);
    process.exit(1);
  }
  // A shell, so npm-installed .cmd shims (extest) run on Windows; the command comes from package.json, not input.
  // Each argument is quoted for that shell, or one with a space (a profile path, a -e script) would split.
  const r = spawnSync(command.map(quote).join(' '), { stdio: 'inherit', shell: true });
  release();
  process.exit(r.status ?? 1);
}
