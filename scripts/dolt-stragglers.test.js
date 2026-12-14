'use strict';
// Run: node --test scripts/dolt-stragglers.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { stopServersUnder, reapStragglers, listDoltServers, parseServerCommand, parseElapsedSeconds, OWNER_FILE } = require('./dolt-stragglers.js');
const { createTestEnv } = require('./test-env.js');

const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitDead(pid) {
  for (let i = 0; i < 60 && alive(pid); i++) await sleep(100);
  return !alive(pid);
}

const made = [];
/** A stand-in for `dolt sql-server --config <config>`: this node binary copied to a file named dolt(.exe). */
function fakeDolt(binDir, configDir) {
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(configDir, { recursive: true });
  const exe = path.join(binDir, process.platform === 'win32' ? 'dolt.exe' : 'dolt');
  fs.copyFileSync(process.execPath, exe);
  const config = path.join(configDir, 'dolt-server-config.yaml');
  fs.writeFileSync(config, '');
  const child = spawn(exe, ['-e', 'setInterval(()=>{},1000)', 'sql-server', '--config', config], { stdio: 'ignore', windowsHide: true });
  made.push(child);
  return { child, config };
}
const mkTmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bw-fdkp-test-'));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

test.after(() => { for (const c of made) try { c.kill(); } catch { /* gone */ } });

test('parseServerCommand reads --config out of a dolt sql-server command line only', () => {
  assert.strictEqual(parseServerCommand('C:\\bin\\dolt.exe', 'dolt.exe sql-server --config C:\\t\\x\\dolt-server-config.yaml'), 'C:\\t\\x\\dolt-server-config.yaml');
  assert.strictEqual(parseServerCommand('/usr/bin/dolt', 'dolt sql-server --config="/t/a b/c.yaml"'), '/t/a b/c.yaml');
  assert.strictEqual(parseServerCommand('/usr/bin/dolt', 'dolt status'), undefined);
  assert.strictEqual(parseServerCommand('/usr/bin/node', 'node sql-server --config /x.yaml'), undefined);
});

test('parseElapsedSeconds reads Linux etimes seconds and macOS etime [[dd-]hh:]mm:ss, and nothing else (bw-fuyk)', () => {
  assert.strictEqual(parseElapsedSeconds('42'), 42);
  assert.strictEqual(parseElapsedSeconds('00:07'), 7);
  assert.strictEqual(parseElapsedSeconds('03:07'), 187);
  assert.strictEqual(parseElapsedSeconds('01:03:07'), 3787);
  assert.strictEqual(parseElapsedSeconds('2-01:03:07'), 2 * 86400 + 3787);
  assert.strictEqual(parseElapsedSeconds('abc'), undefined);
});

test('stopServersUnder stops a server whose config lies under the folder and leaves one elsewhere', async () => {
  const root = mkTmp();
  const other = mkTmp();
  try {
    const mine = fakeDolt(path.join(root, 'bin'), path.join(root, 'store'));
    const theirs = fakeDolt(path.join(other, 'bin'), path.join(other, 'store'));
    await sleep(500);
    assert.ok(listDoltServers().some((s) => s.pid === mine.child.pid), 'the fake server is listed');
    const stopped = stopServersUnder(root);
    assert.deepStrictEqual(stopped, [mine.child.pid]);
    assert.ok(await waitDead(mine.child.pid), 'server under the folder is dead');
    assert.ok(alive(theirs.child.pid), 'server elsewhere is untouched');
  } finally {
    for (const c of made) try { c.kill(); } catch { /* gone */ }
    await sleep(300);
    rm(root);
    rm(other);
  }
});

test('createTestEnv().cleanup() stops a server running from the sealed environment (bw-fdkp)', async () => {
  const t = createTestEnv();
  const fake = fakeDolt(path.join(t.runDir, 'bin'), path.join(t.runDir, 'tmp', 'bw-demo-1', 'bw-demo', '.beads'));
  await sleep(500);
  assert.ok(alive(fake.child.pid));
  t.cleanup();
  assert.ok(await waitDead(fake.child.pid), 'server is dead after cleanup');
  assert.ok(!fs.existsSync(t.runDir), 'run folder is gone');
});

test('reapStragglers stops servers of dead runs, keeps live-owned ones and young ownerless ones', async () => {
  const tmp = mkTmp();
  try {
    const dead = path.join(tmp, 'bw-sealed-dead');
    const live = path.join(tmp, 'bw-sealed-live');
    const young = path.join(tmp, 'bw-nakg-young');
    const a = fakeDolt(path.join(dead, 'bin'), path.join(dead, 'store'));
    const b = fakeDolt(path.join(live, 'bin'), path.join(live, 'store'));
    const c = fakeDolt(path.join(young, 'bin'), path.join(young, 'store'));
    // A pid that is not running: a process that already exited.
    const gone = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
    await new Promise((r) => gone.once('exit', r));
    fs.writeFileSync(path.join(dead, OWNER_FILE), String(gone.pid));
    fs.writeFileSync(path.join(live, OWNER_FILE), String(process.pid));
    await sleep(500);
    // On a loaded hosted Windows runner the process listing can time out and answer nothing (bw-fuyk); nothing was stopped
    // then, so asking again is safe. Locally the first answer counts.
    const reapAgain = (opts) => {
      let stopped = reapStragglers(opts);
      for (let i = 0; process.env.CI && !stopped.length && i < 4; i++) stopped = reapStragglers(opts);
      return stopped;
    };
    const stopped = reapAgain({ tmpRoot: tmp });
    assert.deepStrictEqual(stopped, [a.child.pid]);
    assert.ok(await waitDead(a.child.pid));
    assert.ok(alive(b.child.pid), 'owned by a live run');
    assert.ok(alive(c.child.pid), 'no owner and younger than minAgeMs');
    assert.deepStrictEqual(reapAgain({ tmpRoot: tmp, now: Date.now() + 2 * 3600 * 1000 }), [c.child.pid], 'an old ownerless one goes');
    assert.ok(await waitDead(c.child.pid));
    assert.ok(alive(b.child.pid));
  } finally {
    for (const c of made) try { c.kill(); } catch { /* gone */ }
    await sleep(300);
    rm(tmp);
  }
});
