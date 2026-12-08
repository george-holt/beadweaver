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
function parseSample(line, { now = new Date(), slots = { holders: null, gap: null } } = {}) {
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
  return {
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

module.exports = { PROCESS_NAMES, psScript, psArgs, parseSample, slotHolders, sample, defaultSlotDir, pidAlive };
