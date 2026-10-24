#!/usr/bin/env node
/**
 * Runs a command so the windows it opens cannot take the foreground (bw-bdhg): `npm test`'s VS Code window
 * otherwise comes to the front on every run and takes the keyboard from whatever the developer is typing in.
 *
 *   node scripts/quiet-launch.js <command> [args...]
 *
 * Windows only lets a new window become the foreground window if the process that opens it (or one of its
 * ancestors) was started by the foreground process. So the command is not started as our child: it is created
 * through WMI (Win32_Process.Create), whose parent is the WMI service host, and nothing in its process chain has
 * the right to take the foreground. Its window still opens, visible, just behind the window you are typing in.
 *
 * A WMI-created process is not ours, so this script does the parts a child would have got for free:
 *  - environment: it gets the registry environment, not this terminal's, so the whole of process.env is written to
 *    the request file and the launched side (`--quiet-child`) runs the command with exactly that environment
 *    (BW_TEST_TIER, BW_DEMO_SCREEN, BW_VSCODE_TEST_CACHE, npm's PATH with node_modules/.bin, ...);
 *  - output: the command's stdout and stderr go to a log file that is tailed to this terminal (both onto stdout);
 *  - exit code: recorded by the launched side in `rc`, and this script exits with it;
 *  - Ctrl+C: kills the launched tree (`taskkill /T /F`); the launched side also watches this process and kills
 *    its own tree if this one disappears without one (a closed terminal, a TerminateProcess).
 *
 * Anywhere but Windows, or with BW_TEST_FOREGROUND=1 (`npm run test:strict`), the command runs as a plain child.
 * See docs/testing.md "Focus".
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const CHILD_FLAG = '--quiet-child';
const POLL_MS = 200;
const PARENT_WATCH_MS = 1000;

/** Whether `command` should go through WMI: Windows only, and not when BW_TEST_FOREGROUND=1 asks for the old launch. */
function quietWanted({ env = process.env, platform = process.platform } = {}) {
  return platform === 'win32' && env.BW_TEST_FOREGROUND !== '1';
}

/** One argument quoted for cmd.exe /s /c (what `spawn(..., { shell: true })` runs on Windows). */
function quoteArg(arg) {
  if (arg !== '' && !/[\s"&|<>^()%!,;=]/.test(arg)) return arg;
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/** The shell command line for `command` and its arguments. */
function commandLine(command, args) {
  return [command, ...args].map(quoteArg).join(' ');
}

/** The command line WMI creates: this script again, in child mode, pointed at the request directory. */
function childCommandLine(dir, { node = process.execPath, script = __filename } = {}) {
  return [node, script, CHILD_FLAG, dir].map((a) => `"${a}"`).join(' ');
}

/**
 * PowerShell that creates the process through WMI and prints `<ReturnValue> <ProcessId>`. DETACHED_PROCESS (8): no
 * console at all. Measured (bw-bdhg): with WMI's default, a new hidden console, the VS Code window node launched from
 * it still took the foreground from a foreground VS Code (held 14-28 s, 2 runs of 3); detached, it never did.
 */
const WMI_CREATE_PS = `
$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0; CreateFlags = [uint32]8 }
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:QUIET_LAUNCH_CMDLINE; CurrentDirectory = $env:QUIET_LAUNCH_CWD; ProcessStartupInformation = $si }
Write-Output "$($r.ReturnValue) $($r.ProcessId)"
`;

function wmiCreate(cmdline, cwd) {
  const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', WMI_CREATE_PS], {
    encoding: 'utf8',
    env: { ...process.env, QUIET_LAUNCH_CMDLINE: cmdline, QUIET_LAUNCH_CWD: cwd },
    windowsHide: true,
  });
  const [ret, pid] = out.trim().split(/\s+/).map(Number);
  if (ret !== 0 || !pid) throw new Error(`Win32_Process.Create returned ${out.trim()}`);
  return pid;
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function killTree(pid) {
  try {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } catch {
    // already gone
  }
}

/** Reads `rc`, or undefined while the launched command is still running. */
function readRc(dir) {
  try {
    const n = Number(fs.readFileSync(path.join(dir, 'rc'), 'utf8').trim());
    return Number.isInteger(n) ? n : 1;
  } catch {
    return undefined;
  }
}

/** Plain child launch: the old behaviour (non-Windows, or BW_TEST_FOREGROUND=1). */
function runDirect(command, args) {
  const child = spawn(commandLine(command, args), { shell: true, stdio: 'inherit' });
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}

function runQuiet(command, args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-launch-'));
  const logFile = path.join(dir, 'log');
  fs.writeFileSync(logFile, '');
  fs.writeFileSync(
    path.join(dir, 'request.json'),
    JSON.stringify({ commandLine: commandLine(command, args), cwd: process.cwd(), env: process.env, parentPid: process.pid }),
  );
  const pid = wmiCreate(childCommandLine(dir), process.cwd());
  let offset = 0;
  const drain = () => {
    const fd = fs.openSync(logFile, 'r');
    try {
      const buf = Buffer.alloc(64 * 1024);
      for (;;) {
        const n = fs.readSync(fd, buf, 0, buf.length, offset);
        if (n <= 0) break;
        offset += n;
        process.stdout.write(buf.subarray(0, n));
      }
    } finally {
      fs.closeSync(fd);
    }
  };
  const finish = (code) => {
    clearInterval(timer);
    drain();
    if (process.env.BW_KEEP_TEMP !== '1') fs.rmSync(dir, { recursive: true, force: true });
    process.exitCode = code;
  };
  const timer = setInterval(() => {
    drain();
    const rc = readRc(dir);
    if (rc !== undefined) return finish(rc);
    if (!alive(pid) && readRc(dir) === undefined) {
      console.error(`quiet-launch: the launched process ${pid} ended without recording an exit code`);
      finish(1);
    }
  }, POLL_MS);
  const interrupt = (signal) => {
    console.error(`quiet-launch: ${signal}, killing the launched process tree (${pid})`);
    killTree(pid);
    finish(130);
    process.exit(130);
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(s, () => interrupt(s));
}

/** The WMI-launched side: runs the request with its environment, logs its output, records its exit code. */
function runChild(dir) {
  const req = JSON.parse(fs.readFileSync(path.join(dir, 'request.json'), 'utf8'));
  const log = fs.openSync(path.join(dir, 'log'), 'a');
  const writeRc = (code) => {
    fs.writeFileSync(path.join(dir, 'rc.tmp'), String(code));
    fs.renameSync(path.join(dir, 'rc.tmp'), path.join(dir, 'rc'));
  };
  const child = spawn(req.commandLine, { shell: true, cwd: req.cwd, env: req.env, stdio: ['ignore', log, log], windowsHide: true });
  const watch = setInterval(() => {
    if (!alive(req.parentPid)) {
      killTree(child.pid);
      process.exit(130);
    }
  }, PARENT_WATCH_MS);
  child.on('error', (e) => {
    fs.writeSync(log, `quiet-launch: could not start ${req.commandLine}: ${e.message}\n`);
    clearInterval(watch);
    writeRc(1);
  });
  child.on('exit', (code, signal) => {
    clearInterval(watch);
    writeRc(code ?? (signal ? 1 : 0));
  });
}

function main(argv) {
  if (argv[0] === CHILD_FLAG) return runChild(argv[1]);
  if (argv.length === 0) {
    console.error('usage: node scripts/quiet-launch.js <command> [args...]');
    process.exit(2);
  }
  const [command, ...args] = argv;
  return quietWanted() ? runQuiet(command, args) : runDirect(command, args);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { quietWanted, quoteArg, commandLine, childCommandLine, readRc, CHILD_FLAG };
