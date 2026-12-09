#!/usr/bin/env node
'use strict';
/**
 * One machine sample (bw-jbnb.11, docs/design/delivery-metrics.md "Host"): available and committed
 * memory, the busiest single core next to total CPU, disk queue length, and process counts and
 * working sets for claude, Code and node -- grouped by process name only, never a command line or
 * a path -- plus the machine-wide test slots (scripts/test-slot.js, bw-jbnb.7) held right now.
 *
 *   node scripts/metrics/host-sample.js [--slots <dir>]   prints one JSON line
 *
 * Read through Windows PowerShell's CIM performance classes (Win32_PerfFormattedData_*), which need
 * no admin rights and are not localized the way Get-Counter's counter paths are. The bw-eptd.1
 * spike could not say what was scarce when launches hung because whole-machine CPU% hides one
 * saturated thread on a 28-thread machine: hence the busiest core, kept beside the total.
 *
 * The collector (host-collector.js) runs `psScript({ loopSeconds })` as one long-lived PowerShell
 * process that prints a line per interval, so sampling every 15 s does not pay PowerShell's ~1.5 s
 * start-up each time; this CLI runs it once.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

/** The process names sampled, as Get-Process names them (no `.exe`). */
const PROCESS_NAMES = ['claude', 'Code', 'node'];

/** The PowerShell that prints one compressed JSON object per sample: once, or every `loopSeconds`
 * for as long as process `parentPid` lives (so a collector killed outright never leaves this loop
 * running on its own). Get-Process yields name, count and working set only; nothing here reads a
 * command line. Each line is flushed so a reader on the pipe sees it at once. */
function psScript({ loopSeconds, parentPid } = {}) {
  const body = `
$ErrorActionPreference = 'SilentlyContinue'
function Sample {
  $cpu = @(Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor | ForEach-Object { @{ name = [string]$_.Name; pct = [int]$_.PercentProcessorTime } })
  $mem = Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory
  $disk = Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'"
  $procs = @(Get-Process -Name ${PROCESS_NAMES.join(',')} | Group-Object Name | ForEach-Object { @{ name = $_.Name; count = $_.Count; workingSetBytes = [int64]($_.Group | Measure-Object WorkingSet64 -Sum).Sum } })
  $o = @{ cpu = $cpu; processes = $procs }
  if ($mem) { $o.availableBytes = [int64]$mem.AvailableBytes; $o.committedBytes = [int64]$mem.CommittedBytes; $o.commitLimitBytes = [int64]$mem.CommitLimit }
  if ($disk) { $o.diskQueueLength = [int]$disk.CurrentDiskQueueLength }
  $o.samplerCpuMs = [int64](Get-Process -Id $PID).TotalProcessorTime.TotalMilliseconds
  $rows = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CreationDate,KernelModeTime,UserModeTime,ReadTransferCount,WriteTransferCount,WorkingSetSize | ForEach-Object { '{0};{1};{2};{3};{4};{5};{6}' -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.ToFileTimeUtc(), ([int64]$_.KernelModeTime + [int64]$_.UserModeTime), ([int64]$_.ReadTransferCount + [int64]$_.WriteTransferCount), [int64]$_.WorkingSetSize, $_.Name }
  if ($rows) { $o.pt = ($rows -join [string][char]10) }
  [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
}
`;
  if (!loopSeconds) return `${body}Sample\n`;
  const alive = parentPid ? `(Get-Process -Id ${Number(parentPid)})` : '$true';
  return `${body}while (${alive}) { Sample; Start-Sleep -Seconds ${Number(loopSeconds)} }\n`;
}

/** Arguments for `powershell.exe` running `script`: -EncodedCommand (UTF-16LE base64), so no
 * quoting of the script survives a shell. */
function psArgs(script) {
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Machine-wide test-slot holders now: `{holders: [{pid, at, worktree}], gap}`. `worktree` is the
 * last path segment of the holder's cwd (a bead worktree's name is its bead id) -- not the path,
 * and never the command it runs. Who holds a slot is asked of test-slot.js's one query (`heldSlots`, bw-skzw), so a
 * killed run's leftover lock file is not a holder. No slot directory known: a gap. One that does not exist yet: nobody
 * has ever taken a slot (test-slot.js creates it on first acquire), so no holders. */
async function slotHolders(dir, heldSlots = defaultHeldSlots) {
  if (!dir) return { holders: null, gap: 'test slots: no slot directory known (scripts/test-slot.js, bw-jbnb.7)' };
  try {
    fs.readdirSync(dir);
  } catch (e) {
    if (e.code === 'ENOENT') return { holders: [], gap: null };
    return { holders: null, gap: `test slots: could not read ${dir} (${e.code || e.message})` };
  }
  let entries;
  try {
    entries = await heldSlots(dir);
  } catch (e) {
    return { holders: null, gap: `test slots: could not ask the holders (${e.message})` };
  }
  const holders = entries
    .filter((entry) => entry && typeof entry.pid === 'number')
    .map((entry) => ({ pid: entry.pid, at: typeof entry.at === 'string' ? entry.at : null, worktree: typeof entry.cwd === 'string' ? path.basename(entry.cwd) : null }));
  return { holders, gap: null };
}

const defaultHeldSlots = (dir) => require('../test-slot.js').heldSlots({ dir });

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/** One PowerShell output line, made into the sample written to disk:
 * `{at, availableBytes, committedBytes, commitLimitBytes, cpuMaxCorePct, cpuTotalPct,
 * diskQueueLength, processes: {claude|Code|node: {count, workingSetBytes}}, testSlots, gaps}`.
 * A field PowerShell could not read is null and named in `gaps`, never a silent zero; a process
 * name with no running process is `{count: 0, workingSetBytes: 0}` (that is a reading, not a gap).
 * `null` when `line` is not a JSON object at all. */
function parseSample(line, { now = new Date(), slots = { holders: null, gap: null }, load = null } = {}) {
  let raw;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const gaps = [];
  const cpu = (Array.isArray(raw.cpu) ? raw.cpu : raw.cpu ? [raw.cpu] : []).filter((c) => c && num(c.pct) !== null);
  const total = cpu.find((c) => c.name === '_Total');
  const cores = cpu.filter((c) => c.name !== '_Total');
  const cpuMaxCorePct = cores.length ? Math.max(...cores.map((c) => c.pct)) : null;
  const cpuTotalPct = total ? total.pct : null;
  if (cpuMaxCorePct === null) gaps.push('cpu per core');
  if (cpuTotalPct === null) gaps.push('cpu total');
  const field = (key, label) => {
    const v = num(raw[key]);
    if (v === null) gaps.push(label);
    return v;
  };
  const availableBytes = field('availableBytes', 'available memory');
  const committedBytes = field('committedBytes', 'committed memory');
  const commitLimitBytes = field('commitLimitBytes', 'commit limit');
  const diskQueueLength = field('diskQueueLength', 'disk queue length');
  const processes = {};
  for (const name of PROCESS_NAMES) processes[name] = { count: 0, workingSetBytes: 0 };
  const groups = Array.isArray(raw.processes) ? raw.processes : raw.processes ? [raw.processes] : [];
  for (const g of groups) {
    const name = g && PROCESS_NAMES.find((n) => n.toLowerCase() === String(g.name).toLowerCase());
    if (!name) continue;
    processes[name] = { count: num(g.count) || 0, workingSetBytes: num(g.workingSetBytes) || 0 };
  }
  if (slots.gap) gaps.push(slots.gap);
  const out = {
    at: now.toISOString(),
    availableBytes,
    committedBytes,
    commitLimitBytes,
    cpuMaxCorePct,
    cpuTotalPct,
    diskQueueLength,
    processes,
    testSlots: slots.holders,
    gaps,
  };
  // bw-ykfx: the load by kind of work, from the process table (no command line is read). Only when the
  // script printed one and the caller keeps `load` between samples: a delta needs the previous sample.
  if (load && typeof raw.pt === 'string') {
    const atMs = now.getTime();
    const slotPids = (slots.holders || []).map((h) => h.pid);
    const { kinds, next } = attribute(raw.pt, { prev: load.prev, slotPids });
    out.cores = cores.length || null;
    out.intervalMs = load.prev ? atMs - load.atMs : null;
    out.kinds = load.prev ? kinds : null;
    load.prev = next;
    load.atMs = atMs;
  }
  if (num(raw.samplerCpuMs) !== null) out.sampler = { psCpuMs: raw.samplerCpuMs };
  return out;
}

/** The kinds of work the load is split into: Beadweaver's own four, and everything else on the machine. */
const KINDS = ['test', 'session', 'store', 'cockpit', 'other'];
const STORE_NAMES = new Set(['dolt', 'bd']);

/** `row` and its ancestors, nearest first; a parent created after its child is a reused pid and ends the chain. */
function ancestry(row, byPid) {
  const out = [];
  for (let cur = row; cur && out.length < 30; ) {
    out.push(cur);
    const parent = byPid.get(cur.ppid);
    cur = parent && parent.created <= cur.created ? parent : null;
  }
  return out;
}

/** The kind of the process `row`: a test if it is under a test slot's holder, else the nearest of itself and
 * its ancestors that is one of Beadweaver's own (so a git a session starts is a session):
 *   test    a process under a holder of a test slot (scripts/test-slot.js: every test run holds one), even a VS Code
 *           (the downloaded test host) that a session started
 *   store   dolt or bd
 *   session claude
 *   cockpit VS Code (its extension host, terminals, and what they start that is none of the above)
 * otherwise `other`. Never reads a command line: name, parentage and the slot holders' pids are all it has. */
function kindOf(row, byPid, slotPids) {
  if (ancestry(row, byPid).some((p) => slotPids.includes(p.pid))) return 'test'; // whatever else it is, under a slot it is the test
  for (const p of ancestry(row, byPid)) {
    const name = p.name.toLowerCase().replace(/\.exe$/, '');
    if (STORE_NAMES.has(name)) return 'store';
    if (name === 'claude') return 'session';
    if (name === 'code') return 'cockpit';
  }
  return 'other';
}

/** The process table text (`pid;ppid;created;cpu100ns;ioBytes;workingSet;name`, one process a line) made
 * into `{kinds, next, cores}`. `kinds[kind] = {cpuMs, ioBytes, workingSetBytes, count}`: cpu time and I/O
 * bytes the kind's processes used since `prev` (the `next` of the sample before; a process not in it is
 * new, so all it has used counts), working set and count now. A process that came and went between two
 * samples is not seen: the figures are a floor, most of all for the short-lived `bd` calls. */
function attribute(text, { prev = null, slotPids = [] } = {}) {
  const rows = [];
  for (const line of text.split('\n')) {
    const f = line.trim().split(';');
    if (f.length < 7) continue;
    const [pid, ppid, created, cpu, io, ws] = f.slice(0, 6).map(Number);
    if (![pid, ppid, created, cpu, io, ws].every(Number.isFinite)) continue;
    if (pid === 0) continue; // System Idle Process: its "cpu time" is the machine's idle time, not work
    rows.push({ pid, ppid, created, cpu, io, ws, name: f.slice(6).join(';') });
  }
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const kinds = Object.fromEntries(KINDS.map((k) => [k, { cpuMs: 0, ioBytes: 0, workingSetBytes: 0, count: 0 }]));
  const next = new Map();
  for (const r of rows) {
    const key = `${r.pid}:${r.created}`;
    next.set(key, { cpu: r.cpu, io: r.io });
    const k = kinds[kindOf(r, byPid, slotPids)];
    const before = prev && prev.get(key);
    k.cpuMs += Math.max(0, r.cpu - (before ? before.cpu : 0)) / 1e4; // 100 ns units
    k.ioBytes += Math.max(0, r.io - (before ? before.io : 0));
    k.workingSetBytes += r.ws;
    k.count++;
  }
  for (const k of Object.values(kinds)) k.cpuMs = Math.round(k.cpuMs);
  return { kinds, next };
}

/** The default slot directory (test-slot.js's own), or null outside a git checkout. */
function defaultSlotDir() {
  try {
    return require('../test-slot.js').slotDir({ cwd: __dirname });
  } catch {
    return null;
  }
}

/** One sample now. `runPowerShell(script) -> stdout` is injectable so tests feed fake output. */
async function sample({ runPowerShell = runPowerShellOnce, slotDir = null, now = () => new Date(), heldSlots } = {}) {
  const out = runPowerShell(psScript()) || '';
  const line = out.split(/\r?\n/).find((l) => l.trim().startsWith('{')) || '';
  return parseSample(line, { now: now(), slots: await slotHolders(slotDir, heldSlots) });
}

function runPowerShellOnce(script) {
  const r = spawnSync('powershell.exe', psArgs(script), { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  return r.stdout || '';
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const at = argv.indexOf('--slots');
  sample({ slotDir: at >= 0 ? argv[at + 1] : defaultSlotDir() }).then((s) => {
    if (!s) {
      console.error('host-sample: PowerShell printed no sample');
      process.exit(1);
    }
    console.log(JSON.stringify(s));
  });
}

module.exports = { PROCESS_NAMES, KINDS, kindOf, attribute, psScript, psArgs, parseSample, slotHolders, sample, defaultSlotDir, pidAlive };
