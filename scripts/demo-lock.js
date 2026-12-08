'use strict';
// The bw-demo lock (bw-vhyy, moved onto the OS lock in bw-wntg): one process at a time may reseed or drive bw-demo.
//   node scripts/demo-lock.js run [--demo <path>] [--label <text>] -- <command...>
// Concurrent sessions share ~/source/bw-demo, and every demo runner reseeds it (seed-bw-demo.js), so a second run
// silently replaced what the first was checking (bw-pqcq saw 4 cards instead of 100). The lock is scripts/os-lock.js's
// listening socket, named after the resolved demo path: the OS frees it the moment its holder exits, however it exits,
// so there is no file, no stale lock to take over, and no window in which a waiter meets a half-released one (bw-ecca).
// A live holder is waited for, up to BW_DEMO_LOCK_WAIT_MS (default 20 min), then the acquire fails naming it. The holder
// exports BW_DEMO_LOCK=<demo path>, so its children (a runner's seed-bw-demo.js call, the VS Code it drives) pass through.
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { take } = require('./os-lock.js');

const ENV = 'BW_DEMO_LOCK';
const DEFAULT_WAIT_MS = 20 * 60 * 1000;

/** The os-lock name for a demo workspace: one per resolved path (case-folded on Windows, whose paths are). */
function lockName(demo) {
  const resolved = path.resolve(demo);
  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  return `bw-demo-${crypto.createHash('sha1').update(key).digest('hex').slice(0, 16)}`;
}

const describe = (held) => (held?.label ? `${held.label} (pid ${held.pid}, since ${held.startedAt})` : 'another run (it is busy and did not say which)');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Take the lock on `demo` for this process, waiting for a live holder. Resolves to the release function (a promise); the
 * lock is also released when this process exits. A no-op (with a no-op release) in a child of the holder.
 */
async function acquire(demo, label, { waitMs = Number(process.env.BW_DEMO_LOCK_WAIT_MS ?? DEFAULT_WAIT_MS), pollMs = 250, log = (m) => console.error(m) } = {}) {
  const resolved = path.resolve(demo);
  if (process.env[ENV] === resolved) return async () => {};
  const name = lockName(resolved);
  const record = { pid: process.pid, label, host: os.hostname(), startedAt: new Date().toISOString() };
  const deadline = Date.now() + waitMs;
  let announced = false;
  let got = await take(name, record);
  while (!got.held) {
    const who = describe(got.holder);
    if (Date.now() >= deadline) {
      throw new Error(`${resolved} is in use by ${who}; gave up after ${Math.round(waitMs / 1000)}s. Wait for it, or end that process if it is stuck.`);
    }
    if (!announced) {
      log(`bw-demo lock: ${resolved} is in use by ${who}; waiting...`);
      announced = true;
    }
    await sleep(Math.min(pollMs, Math.max(1, deadline - Date.now())));
    got = await take(name, record);
  }
  process.env[ENV] = resolved;
  let released;
  return () => {
    if (!released) {
      if (process.env[ENV] === resolved) delete process.env[ENV];
      released = got.release();
    }
    return released;
  };
}

/** One argument as the shell `spawn(..., { shell: true })` uses will hand it on: cmd.exe on Windows, sh elsewhere. */
function quote(arg) {
  if (arg !== '' && !/[\s"'\\^&|<>()%!$`*?;]/.test(arg)) return arg;
  if (process.platform !== 'win32') return `'${arg.replace(/'/g, `'\\''`)}'`;
  // The C runtime's rules: backslashes are literal unless they precede a quote, where they double.
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

module.exports = { acquire, lockName, ENV };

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
  (async () => {
    let release;
    try {
      release = await acquire(demo, opt('--label', command.join(' ')));
    } catch (e) {
      console.error(`bw-demo lock: ${e.message}`);
      process.exit(1);
    }
    // A shell, so npm-installed .cmd shims (extest) run on Windows; the command comes from package.json, not input.
    // Each argument is quoted for that shell, or one with a space (a profile path, a -e script) would split.
    // Asynchronous, so this process keeps answering a waiter who asks who holds the lock (a spawnSync would not).
    const child = spawn(command.map(quote).join(' '), { stdio: 'inherit', shell: true });
    child.on('error', (e) => {
      console.error(`bw-demo lock: ${e.message}`);
      release().finally(() => process.exit(1));
    });
    child.on('close', (status) => release().finally(() => process.exit(status ?? 1)));
  })();
}
