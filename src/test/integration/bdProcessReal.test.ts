import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execBd } from '../../backend/bdBackend';
import { BD_TIMEOUT_CODE, coalesceRead, killAllBd, liveBdChildren, spawnBdProcess } from '../../backend/bdProcess';

/**
 * Real processes (bw-myye): a fake `bd` that never answers. Unit tests may not start processes, so these live in
 * the integration tier. Two shapes: the fake run directly (with a grandchild, to prove the tree goes), and the fake
 * behind a `bd` shim on PATH run through the real `execBd` (the shell path the extension uses on Windows).
 */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  // A killed process nobody has reaped is a zombie: kill(pid, 0) still succeeds, but it is dead. On a CI container
  // whose pid 1 does not reap orphans, every killed grandchild stays one (bw-ufnv).
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !== 'Z';
  } catch {
    return true;
  }
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(what: string, cond: () => boolean, ms = 20_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) {
      throw new Error(`timed out waiting for: ${what}`);
    }
    await sleep(100);
  }
}

async function waitForFile(file: string): Promise<string> {
  await until(`${file} to be written`, () => fs.existsSync(file) && fs.readFileSync(file, 'utf8').trim() !== '');
  return fs.readFileSync(file, 'utf8').trim();
}

function hungBd(): { script: string; pidFile: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-hungbd-'));
  const pidFile = path.join(dir, 'grandchild.pid');
  const script = path.join(dir, 'hung-bd.js');
  fs.writeFileSync(
    script,
    `const { spawn } = require('child_process'); const fs = require('fs');
const g = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
fs.writeFileSync(${JSON.stringify(pidFile)}, String(g.pid));
setInterval(() => {}, 1000);`,
  );
  return { script, pidFile };
}

const spawnHung = (script: string, timeoutMs: number) =>
  spawnBdProcess([script], os.tmpdir(), undefined, undefined, { command: process.execPath, shell: false, timeoutMs });

/**
 * A directory holding a `bd` (bd.cmd on Windows, a shell script elsewhere) that starts node on a script which records
 * its own pid as a file in `pids/` and then never answers; and the env that puts that directory first on PATH.
 */
function hungShim(): { env: Record<string, string>; pids: () => number[] } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-hungshim-'));
  const pidDir = path.join(dir, 'pids');
  fs.mkdirSync(pidDir);
  const script = path.join(dir, 'hung-bd.js');
  fs.writeFileSync(script, `require('fs').writeFileSync(require('path').join(${JSON.stringify(pidDir)}, String(process.pid)), '');\nsetInterval(() => {}, 1000);\n`);
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(dir, 'bd.cmd'), `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`);
  } else {
    fs.writeFileSync(path.join(dir, 'bd'), `#!/bin/sh\n"${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  }
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  return {
    env: { [pathKey]: `${dir}${path.delimiter}${process.env[pathKey] ?? ''}` },
    pids: () => fs.readdirSync(pidDir).map(Number),
  };
}

suite('bd process control with a hung bd (bw-myye)', function () {
  this.timeout(120_000);

  teardown(() => {
    killAllBd();
    delete process.env.BW_BD_TIMEOUT_MS;
  });

  test('a hung bd is killed with its whole tree at the deadline and rejects with a timeout error', async () => {
    const { script, pidFile } = hungBd();
    const settled = spawnHung(script, 1500).catch((e: { code?: string; message: string }) => e);
    const grandchild = Number(await waitForFile(pidFile));
    const err = (await settled) as { code?: string; message: string };
    assert.strictEqual(err.code, BD_TIMEOUT_CODE);
    assert.match(err.message, /no result within/);
    await until('the grandchild to die', () => !alive(grandchild));
    await until('no live bd child', () => liveBdChildren() === 0);
  });

  test('killAllBd (deactivate / exit) leaves no bd child running', async () => {
    const { script, pidFile } = hungBd();
    const settled = spawnHung(script, 120_000).catch(() => undefined);
    const grandchild = Number(await waitForFile(pidFile));
    assert.strictEqual(liveBdChildren(), 1);
    killAllBd();
    await settled;
    await until('the grandchild to die', () => !alive(grandchild));
    assert.strictEqual(liveBdChildren(), 0);
  });

  test('a poller re-issuing the same read while bd hangs keeps one live child', async () => {
    const { script } = hungBd();
    let started = 0;
    const issue = () =>
      coalesceRead(['list', '--all', '--json'], 'cwd', undefined, undefined, () => {
        started++;
        return spawnHung(script, 2500);
      });
    const calls = Array.from({ length: 200 }, () => issue().catch((e: { code?: string }) => e.code));
    assert.strictEqual(started, 1);
    assert.ok(liveBdChildren() <= 1);
    const results = await Promise.all(calls);
    assert.ok(results.every((r) => r === BD_TIMEOUT_CODE));
    await until('no live bd child', () => liveBdChildren() === 0);
    const again = issue().catch(() => undefined); // once settled, the next poll starts a fresh call
    assert.strictEqual(started, 2);
    killAllBd();
    await again;
  });

  // The 2026-11-27 incident, replayed against the real runner: the three command lines that piled up to 1,628
  // processes, re-issued 300 times each while `bd` (a shim on PATH, started through the shell on Windows) never answers.
  test('the incident replayed through execBd and a hung bd shim: three processes, all gone after the deadline', async () => {
    const shim = hungShim();
    process.env.BW_BD_TIMEOUT_MS = '4000';
    const cwd = os.tmpdir();
    const incident = [
      ['comments', 'demo-plan', '--json'],
      ['dep', 'list', 'demo-plan', '--direction=up', '--json'],
      ['list', '--all', '--json'],
    ];
    const wave = () => incident.flatMap((args) => Array.from({ length: 300 }, () => execBd(args, cwd, undefined, shim.env).catch((e: { code?: string }) => e.code)));

    const first = wave();
    assert.ok(liveBdChildren() <= 3, `live children while hung: ${liveBdChildren()}`);
    await until('the three hung bd processes to start', () => shim.pids().length === 3);
    await sleep(500);
    assert.strictEqual(shim.pids().length, 3, '900 calls must start exactly three bd processes');
    const firstPids = shim.pids();
    assert.ok(firstPids.every(alive), 'the hung bd processes are really running before the deadline');

    const results = await Promise.all(first);
    assert.strictEqual(results.length, 900);
    assert.ok(results.every((r) => r === BD_TIMEOUT_CODE), 'every caller gets the timeout error');
    await until('every hung bd process to die', () => firstPids.every((p) => !alive(p)));
    await until('no live bd child', () => liveBdChildren() === 0);

    // The poller keeps going after the timeout: still three at a time, never an accumulating pile.
    const second = wave();
    await until('the next three to start', () => shim.pids().length === 6);
    assert.ok(liveBdChildren() <= 3);
    const secondPids = shim.pids().filter((p) => !firstPids.includes(p));
    killAllBd(); // what deactivate and the exit hook do
    await Promise.all(second);
    await until('the second wave to die', () => secondPids.every((p) => !alive(p)));
    assert.strictEqual(shim.pids().length, 6);
  });
});
