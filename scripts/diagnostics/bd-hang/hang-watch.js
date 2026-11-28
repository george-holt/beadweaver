'use strict';

/*
 * Watches one observation run for hung `bd.exe` processes (bw-qvwf), captures the oldest before anything is killed, and
 * stops the run at a cap so a hang cannot exhaust the machine (the 2026-11-27 pile-up reached 1,627 processes, ~49 GB).
 *
 * "Ours" means a descendant of a process whose command line names the run's throwaway VS Code profile, so the user's
 * own windows (and their `bd serve`) are never counted, captured or killed. Parent links are kept after a parent dies
 * (everSeen), because an orphaned bd.exe keeps its dead parent's pid.
 *
 * Pure parts (ownedTree, hungBds) are tested in hang-watch.test.js; the rest is Windows tooling around them.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Processes (pid, ppid, name, cmd, createdMs) whose ancestry reaches a root pid or an already seen one. */
function ownedTree(procs, rootPids, everSeen = new Set()) {
  const owned = new Set([...rootPids, ...everSeen]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of procs) {
      if (!owned.has(p.pid) && owned.has(p.ppid)) {
        owned.add(p.pid);
        grew = true;
      }
    }
  }
  return procs.filter((p) => owned.has(p.pid));
}

/** `bd.exe` processes in `tree` alive for longer than `hungAfterMs`, oldest first. A normal bd call lasts well under 2 s. */
function hungBds(tree, now, hungAfterMs) {
  return tree
    // `bd send-metrics` is bd's own detached telemetry child (seen alive 20 s+ in the first trial run), not a call the extension made
    .filter((p) => /^bd\.exe$/i.test(p.name) && !/\bsend-metrics\b/.test(p.cmd ?? '') && now - p.createdMs > hungAfterMs)
    .sort((a, b) => a.createdMs - b.createdMs);
}

const ps = (script, opts = {}) =>
  new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...opts }, (err, stdout, stderr) =>
      resolve({ ok: !err, stdout: String(stdout), stderr: String(stderr), error: err ? String(err.message) : undefined }),
    );
  });

/** One snapshot of every process. */
async function snapshot() {
  const r = await ps(
    "Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; name = $_.Name; cmd = $_.CommandLine; createdMs = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } } | ConvertTo-Json -Compress",
  );
  if (!r.ok || !r.stdout.trim()) return [];
  const parsed = JSON.parse(r.stdout);
  return Array.isArray(parsed) ? parsed : [parsed];
}

const tool = (exe, args, opts = {}) =>
  new Promise((resolve) => {
    execFile(exe, args, { maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: 120_000, ...opts }, (err, stdout, stderr) =>
      resolve({ exit: err ? (typeof err.code === 'number' ? err.code : -1) : 0, stdout: String(stdout), stderr: String(stderr), error: err ? String(err.message) : undefined }),
    );
  });

/**
 * Non-blocking lock probes of `file`: whether it can be opened for reading at all while others hold it, and whether a byte
 * can be read from it (a LockFileEx exclusive lock on the range fails the read). Opening and closing takes no lock.
 */
async function probeLock(file) {
  const q = file.replace(/'/g, "''");
  const script = `
$f = '${q}'
$r = [ordered]@{ file = $f; exists = (Test-Path -LiteralPath $f) }
if ($r.exists) {
  try { $s = [System.IO.File]::Open($f, 'Open', 'Read', 'ReadWrite'); $r.openSharedRead = 'ok'
        try { $b = New-Object byte[] 1; [void]$s.Read($b, 0, 1); $r.readByte = 'ok' } catch { $r.readByte = $_.Exception.Message }
        $s.Close() } catch { $r.openSharedRead = $_.Exception.Message }
  try { $s = [System.IO.File]::Open($f, 'Open', 'ReadWrite', 'None'); $r.openExclusive = 'ok'; $s.Close() } catch { $r.openExclusive = $_.Exception.Message }
}
$r | ConvertTo-Json -Compress`;
  const out = await ps(script);
  try {
    return JSON.parse(out.stdout);
  } catch {
    return { file, error: out.error ?? out.stderr ?? out.stdout };
  }
}

/** What a hung process waits on, as far as Windows can say: threads with their state and wait reason. */
async function threadsOf(pid) {
  const r = await ps(
    `Get-Process -Id ${pid} -ErrorAction Stop | Select-Object -ExpandProperty Threads | ForEach-Object { [pscustomobject]@{ id = $_.Id; state = [string]$_.ThreadState; wait = [string]$_.WaitReason; startAddr = [string]$_.StartAddress; cpu = $_.TotalProcessorTime.TotalMilliseconds } } | ConvertTo-Json -Compress`,
  );
  try {
    return JSON.parse(r.stdout);
  } catch {
    return { error: r.error ?? r.stderr };
  }
}

/**
 * Captures everything knowable about one hung bd before any process is killed (bw-qvwf AC3), into `dir`:
 * its process chain, open handles, thread states, a full memory dump, and lock probes of the store's lock files, plus every
 * process holding a file under the store's embedded Dolt directory. Each step records its own failure instead of throwing.
 */
async function capture({ pid, procs, store, dir, label, handleExe = 'handle.exe', procdumpExe = 'procdump.exe', dump = true }) {
  fs.mkdirSync(dir, { recursive: true });
  const rec = { label, pid, at: new Date().toISOString(), steps: {} };
  const chain = [];
  for (let p = procs.find((x) => x.pid === pid); p; p = procs.find((x) => x.pid === p.ppid)) chain.push(p);
  rec.chain = chain.map(({ pid: i, ppid, name, cmd, createdMs }) => ({ pid: i, ppid, name, cmd, startedAt: new Date(createdMs).toISOString() }));
  rec.steps.threads = await threadsOf(pid);
  const handles = await tool(handleExe, ['-accepteula', '-nobanner', '-a', '-p', String(pid)]);
  fs.writeFileSync(path.join(dir, `${label}-handles-${pid}.txt`), handles.stdout + handles.stderr);
  rec.steps.handles = { exit: handles.exit, lines: handles.stdout.split('\n').length, error: handles.error };
  const lockFiles = [
    path.join(store, '.beads.gate.lock'),
    path.join(store, '.beads', 'embeddeddolt.gate.lock'),
    path.join(store, '.beads', 'embeddeddolt', '.lock'),
  ];
  const dolt = path.join(store, '.beads', 'embeddeddolt');
  try {
    for (const d of fs.readdirSync(dolt, { withFileTypes: true })) {
      if (d.isDirectory()) lockFiles.push(path.join(dolt, d.name, '.dolt', 'noms', 'LOCK'));
    }
  } catch {
    // no dolt directory: the probes below say the files do not exist
  }
  rec.steps.locks = [];
  for (const f of lockFiles) rec.steps.locks.push(await probeLock(f));
  const holders = await tool(handleExe, ['-accepteula', '-nobanner', path.join(store, '.beads')]);
  fs.writeFileSync(path.join(dir, `${label}-holders-of-store-${pid}.txt`), holders.stdout + holders.stderr);
  rec.steps.holders = { exit: holders.exit, lines: holders.stdout.split('\n').length, error: holders.error };
  if (dump) {
    const file = path.join(dir, `${label}-bd-${pid}.dmp`);
    const d = await tool(procdumpExe, ['-accepteula', '-ma', String(pid), file], { timeout: 300_000 });
    fs.writeFileSync(path.join(dir, `${label}-procdump-${pid}.txt`), d.stdout + d.stderr);
    rec.steps.dump = { exit: d.exit, file, bytes: fs.existsSync(file) ? fs.statSync(file).size : 0, error: d.error };
  }
  fs.writeFileSync(path.join(dir, `${label}-capture-${pid}.json`), JSON.stringify(rec, null, 2));
  return rec;
}

/** Freezes processes (NtSuspendProcess), so a host that starts bd calls starts no more while the ones already hung are captured. */
async function suspend(pids) {
  if (!pids.length) return;
  await ps(`Add-Type -Name N -Namespace W -MemberDefinition '[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h);'
foreach ($id in @(${pids.join(',')})) { try { $p = [System.Diagnostics.Process]::GetProcessById($id); [void][W.N]::NtSuspendProcess($p.Handle) } catch {} }`);
}

/** Kills a process and everything it started. */
const killTree = (pid) => tool('taskkill.exe', ['/PID', String(pid), '/T', '/F']);

/**
 * Watches a run. `profile` names the throwaway profile whose VS Code owns the processes; `store` is the demo workspace.
 * Captures the first hung bd (the one that hung alone) at once, another when `laterAt` are hung, and at `cap` hung
 * kills the whole owned tree and resolves. `isDone()` ends the watch when the run finishes by itself.
 * Resolves { reason: 'cap' | 'finished' | 'deadline', maxHung, captures, leftBehind }.
 */
async function watch({ profile, store, dir, cap = 20, laterAt = 8, hungAfterMs = 20_000, pollMs = 2000, deadlineMs = 15 * 60_000, isDone = () => false, log = () => undefined, capturer = capture }) {
  const everSeen = new Map(); // pid -> start time, so a reused pid is never mistaken for ours
  const seenBd = new Set();
  const captures = [];
  let maxHung = 0;
  const pending = [];
  const drain = [];
  let reason = 'finished';
  const began = Date.now();
  const roots = (procs) => procs.filter((p) => p.cmd && p.cmd.includes(profile) && p.pid !== process.pid).map((p) => p.pid);
  for (;;) {
    const procs = await snapshot();
    const tree = ownedTree(procs, roots(procs), new Set(everSeen.keys()));
    for (const p of tree) {
      everSeen.set(p.pid, p.createdMs);
      if (/^bd\.exe$/i.test(p.name)) seenBd.add(p.pid);
    }
    const hung = hungBds(tree, Date.now(), hungAfterMs);
    maxHung = Math.max(maxHung, hung.length);
    // Captures run in the background: awaited, one took 2 minutes under load, and the pile-up passed the cap
    // (162 hung at a cap of 20, then 62 at a cap of 15).
    if (hung.length >= 1 && captures.length === 0) {
      log(`first hung bd ${hung[0].pid}: capturing it before anything is killed`);
      captures.push(undefined);
      pending.push(capturer({ pid: hung[0].pid, procs, store, dir, label: '1-oldest' }).then((c) => (captures[0] = c)));
    }
    if (hung.length >= laterAt && captures.length === 1) {
      log(`${hung.length} hung bd: capturing the oldest again`);
      captures.push(undefined);
      pending.push(capturer({ pid: hung[0].pid, procs, store, dir, label: '2-later', dump: false }).then((c) => (captures[1] = c)));
    }
    if (hung.length >= cap) {
      reason = 'cap';
      log(`${hung.length} hung bd (cap ${cap}): freezing the VS Code host so no more start, finishing captures, then stopping the run`);
      const hosts = tree.filter((p) => /^(Code|Code - Insiders|electron)\.exe$/i.test(p.name)).map((p) => p.pid);
      await suspend(hosts);
      await Promise.race([Promise.allSettled(pending), sleep(90_000)]);
      // Do the hung calls drain by themselves once nothing new starts, or stay for good (a deadlock)? The incident's stayed 9 hours.
      for (const at of [0, 30, 60, 90]) {
        if (at) await sleep(30_000);
        const now = await snapshot();
        const alive = ownedTree(now, roots(now), new Set(everSeen.keys())).filter((p) => /^bd\.exe$/i.test(p.name) && !/send-metrics/.test(p.cmd ?? ''));
        const byCall = {};
        for (const p of alive) {
          const shape = String(p.cmd ?? '').replace(/^.*bd\.exe\s*/i, '').split(' ').slice(0, 2).join(' ');
          byCall[shape] = (byCall[shape] ?? 0) + 1;
        }
        drain.push({ afterFreezeSeconds: at + 0, alive: alive.length, byCall, oldestAgeS: alive.length ? Math.round((Date.now() - Math.min(...alive.map((p) => p.createdMs))) / 1000) : 0 });
        log(`drain +${at}s after freeze: ${alive.length} bd alive ${JSON.stringify(byCall)}`);
        if (!alive.length) break;
      }
      break;
    }
    if (isDone()) break;
    if (Date.now() - began > deadlineMs) {
      reason = 'deadline';
      break;
    }
    await sleep(pollMs);
  }
  // Kill whole trees, the VS Code roots first (they start the bd calls), then every bd (and wrapper) ever seen.
  const procs = await snapshot();
  const tree = ownedTree(procs, roots(procs), new Set(everSeen.keys())).filter((p) => !everSeen.has(p.pid) || everSeen.get(p.pid) === p.createdMs);
  const top = tree.filter((p) => !tree.some((q) => q.pid === p.ppid));
  for (const p of top) await killTree(p.pid);
  for (const p of tree) await killTree(p.pid);
  await sleep(1500);
  await Promise.allSettled(pending); // a capture of a process just killed ends with its failure recorded
  const after = await snapshot();
  const leftBehind = after.filter((p) => /^bd\.exe$/i.test(p.name) && seenBd.has(p.pid) && everSeen.get(p.pid) === p.createdMs).map((p) => p.pid);
  return { reason, maxHung, captures, drain, leftBehind, seenBd: seenBd.size };
}

module.exports = { ownedTree, hungBds, snapshot, capture, probeLock, watch, killTree };
