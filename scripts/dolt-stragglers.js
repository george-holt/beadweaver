'use strict';
/**
 * Dolt sql-servers that test environments leave behind (bw-fdkp). bd starts a server per store the first time a store
 * in server mode is used, and the server daemonizes out of the test runner's process tree (on Windows out of its Job
 * Object too), so deleting the environment's folder neither stops it nor is stopped by the runner dying.
 *
 *   listDoltServers()                       -> [{ pid, config, startedMs }]: every running `dolt sql-server --config <file>`.
 *   stopServersUnder(root, { list, kill })  -> pids stopped: servers whose --config file lies under `root`.
 *   reapStragglers({ tmpRoot, minAgeMs })   -> pids stopped: servers under `tmpRoot`'s bw-* folders that no live run owns.
 *
 * A bw-* top folder is owned by a live run when it has an owner.pid naming a live process (scripts/test-env.js and
 * scripts/demo-watchdog.js write one). A folder without one is a straggler only once the server is older than
 * `minAgeMs`, so a run another session is starting right now is never touched.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const OWNER_FILE = 'owner.pid';
const DEFAULT_MIN_AGE_MS = 60 * 60 * 1000;

const norm = (p) => {
  const r = path.resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
};
const isUnder = (root, p) => {
  const rel = path.relative(norm(root), norm(p));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/** The `--config <file>` of a `dolt sql-server` command line, or undefined if it is not one. */
function parseServerCommand(exe, commandLine) {
  if (!/(^|[\\/])dolt(\.exe)?$/i.test(exe || '') || !/\bsql-server\b/.test(commandLine || '')) return undefined;
  const m = /--config(?:=|\s+)(?:"([^"]+)"|(\S+))/.exec(commandLine);
  return m ? m[1] ?? m[2] : undefined;
}

function listDoltServers() {
  const out = [];
  if (process.platform === 'win32') {
    const script =
      "Get-CimInstance Win32_Process -Filter \"Name like 'dolt%'\" | ForEach-Object { " +
      "'{0}|{1}|{2}|{3}' -f $_.ProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), $_.ExecutablePath, $_.CommandLine }";
    let text = '';
    try {
      text = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
        // A hosted Windows runner running many test files at once took over 30 s to start PowerShell and answer (bw-fuyk).
        timeout: process.env.CI ? 120000 : 30000,
      });
    } catch { return out; }
    for (const line of text.split(/\r?\n/)) {
      const [pid, started, exe, ...rest] = line.split('|');
      const config = parseServerCommand(exe, rest.join('|'));
      if (config) out.push({ pid: Number(pid), config, startedMs: Number(started) });
    }
    return out;
  }
  // macOS's ps has no `etimes` (seconds), only `etime` ([[dd-]hh:]mm:ss), so ask for `etime` there (bw-fuyk).
  const elapsedColumn = process.platform === 'darwin' ? 'etime=' : 'etimes=';
  let text = '';
  try {
    text = execFileSync('ps', ['-eo', `pid=,${elapsedColumn},args=`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch { return out; }
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\S+)\s+(\S+)\s*(.*)$/.exec(line);
    if (!m) continue;
    const elapsed = parseElapsedSeconds(m[2]);
    if (elapsed === undefined) continue;
    const config = parseServerCommand(m[3], `${m[3]} ${m[4]}`);
    if (config) out.push({ pid: Number(m[1]), config, startedMs: Date.now() - elapsed * 1000 });
  }
  return out;
}

/** ps's elapsed time as seconds: a plain number (`etimes`) or `[[dd-]hh:]mm:ss` (`etime`); undefined when it is neither. */
function parseElapsedSeconds(text) {
  if (/^\d+$/.test(text)) return Number(text);
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(text);
  if (!m) return undefined;
  const [, d = 0, h = 0, min, s] = m;
  return ((Number(d) * 24 + Number(h)) * 60 + Number(min)) * 60 + Number(s);
}

function killPid(pid) {
  try { process.kill(pid); } catch { /* already gone */ }
  const deadline = Date.now() + 5000;
  while (alive(pid) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
}

function stopServersUnder(root, { list = listDoltServers, kill = killPid } = {}) {
  const stopped = [];
  for (const s of list()) {
    if (!isUnder(root, s.config)) continue;
    kill(s.pid);
    stopped.push(s.pid);
  }
  return stopped;
}

/** The bw-* folder directly under `tmpRoot` that holds `file`, or undefined. */
function topFolder(tmpRoot, file) {
  if (!isUnder(tmpRoot, file)) return undefined;
  const first = path.relative(path.resolve(tmpRoot), path.resolve(file)).split(/[\\/]/)[0];
  return /^bw-/i.test(first) ? path.join(tmpRoot, first) : undefined;
}

function ownedByLiveRun(top) {
  try {
    const owner = Number(fs.readFileSync(path.join(top, OWNER_FILE), 'utf8').trim());
    return owner > 0 ? alive(owner) : undefined;
  } catch {
    return undefined; // no owner file: age decides
  }
}

function reapStragglers({ tmpRoot = os.tmpdir(), minAgeMs = DEFAULT_MIN_AGE_MS, list = listDoltServers, kill = killPid, now = Date.now() } = {}) {
  const stopped = [];
  for (const s of list()) {
    const top = topFolder(tmpRoot, s.config);
    if (!top) continue;
    const owned = ownedByLiveRun(top);
    if (owned === true) continue;
    if (owned === undefined && now - s.startedMs < minAgeMs) continue;
    kill(s.pid);
    stopped.push(s.pid);
  }
  return stopped;
}

module.exports = { listDoltServers, stopServersUnder, reapStragglers, parseServerCommand, parseElapsedSeconds, OWNER_FILE };

if (require.main === module) {
  const stopped = reapStragglers({ minAgeMs: Number(process.argv[2] ?? DEFAULT_MIN_AGE_MS) });
  console.log(`stopped ${stopped.length} dolt sql-server straggler(s)${stopped.length ? `: ${stopped.join(', ')}` : ''}`);
}
