#!/usr/bin/env node
'use strict';

/*
 * Snapshot the dispatch sessions' processes and diff two snapshots, to see whether background
 * sessions survive Developer: Reload Window / a full quit (bw-pnct; procedure in
 * docs/design/lite-v0.md#do-background-sessions-survive-a-reload-bw-pnct).
 *
 *   node scripts/survival/snapshot.js snapshot [--label <text>] [--match a,b] [--file <path>]
 *   node scripts/survival/snapshot.js diff [--file <path>]
 *
 * snapshot lists processes whose command line contains a needle (default: sleeper.js, --session-id)
 * with pid, parent pid and start time, and appends a timestamped entry to the file (default
 * .survival/snapshots.json at the repo root). diff compares the last two entries. A process is the
 * same process only if pid AND start time match, so a reused pid reads as died + new.
 * Windows-first: reads Win32_Process through PowerShell; no dependencies.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_FILE = path.join(__dirname, '..', '..', '.survival', 'snapshots.json');
const DEFAULT_MATCH = ['sleeper.js', '--session-id'];

const PS_QUERY =
  "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId," +
  "@{n='CreationDate';e={$_.CreationDate.ToUniversalTime().ToString('o')}},CommandLine | ConvertTo-Json -Compress";

/** Win32_Process JSON (one object or an array; ISO or /Date(ms)/ start times) to snapshot rows. */
function parseCim(json) {
  if (typeof json !== 'string' || json.trim() === '') return [];
  const v = JSON.parse(json);
  return (Array.isArray(v) ? v : [v]).map((r) => {
    const m = /^\/Date\((\d+)\)\/$/.exec(String(r.CreationDate));
    const started = new Date(m ? Number(m[1]) : r.CreationDate).toISOString();
    return { pid: r.ProcessId, ppid: r.ParentProcessId, started, command: r.CommandLine ?? '' };
  });
}

/** Rows whose command line contains a needle, minus the PowerShell that ran the query itself. */
function filterProcesses(rows, needles) {
  return rows.filter((r) => !r.command.includes('Get-CimInstance') && needles.some((n) => r.command.includes(n)));
}

const key = (p) => `${p.pid}@${p.started}`;

function diffSnapshots(prev, next) {
  const before = new Map(prev.processes.map((p) => [key(p), p]));
  const after = new Map(next.processes.map((p) => [key(p), p]));
  const survived = [];
  const reparented = [];
  for (const [k, p] of after) {
    const old = before.get(k);
    if (!old) continue;
    survived.push(p);
    if (old.ppid !== p.ppid) reparented.push({ pid: p.pid, from: old.ppid, to: p.ppid });
  }
  return {
    from: prev.takenAt,
    to: next.takenAt,
    survived,
    died: [...before].filter(([k]) => !after.has(k)).map(([, p]) => p),
    added: [...after].filter(([k]) => !before.has(k)).map(([, p]) => p),
    reparented,
  };
}

function formatDiff(d) {
  const pids = (ps) => (ps.length === 0 ? '(none)' : ps.map((p) => p.pid).join(', '));
  return [
    `${d.from} -> ${d.to}`,
    `survived: ${pids(d.survived)}`,
    `died: ${pids(d.died)}`,
    `new: ${pids(d.added)}`,
    `re-parented: ${d.reparented.length === 0 ? '(none)' : d.reparented.map((r) => `${r.pid} (${r.from} -> ${r.to})`).join(', ')}`,
  ].join('\n');
}

function readAll(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
}

function appendSnapshot(file, snapshot) {
  const all = readAll(file);
  all.push(snapshot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(all, null, 2) + '\n');
}

/** The last two snapshots in the file, or undefined when there are fewer than two. */
function lastTwo(file) {
  const all = readAll(file);
  return all.length < 2 ? undefined : all.slice(-2);
}

function listProcesses() {
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', PS_QUERY], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`process listing failed: ${(r.stderr || r.error || '').toString().trim()}`);
  return parseCim(r.stdout);
}

function option(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function main(args) {
  const [mode] = args;
  const file = option(args, '--file') ?? DEFAULT_FILE;
  if (mode === 'snapshot') {
    const needles = (option(args, '--match') ?? DEFAULT_MATCH.join(',')).split(',');
    const snapshot = { takenAt: new Date().toISOString(), label: option(args, '--label') ?? '', match: needles, processes: filterProcesses(listProcesses(), needles) };
    appendSnapshot(file, snapshot);
    console.log(`${snapshot.takenAt} ${snapshot.label}: ${snapshot.processes.length} process(es) -> ${file}`);
    for (const p of snapshot.processes) console.log(`  pid ${p.pid} ppid ${p.ppid} started ${p.started}  ${p.command.slice(0, 120)}`);
    return 0;
  }
  if (mode === 'diff') {
    const two = lastTwo(file);
    if (!two) {
      console.error(`need at least two snapshots in ${file}; run snapshot first`);
      return 1;
    }
    console.log(formatDiff(diffSnapshots(two[0], two[1])));
    return 0;
  }
  console.error('usage: snapshot.js snapshot [--label <text>] [--match a,b] [--file <path>] | diff [--file <path>]');
  return 2;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { parseCim, filterProcesses, diffSnapshots, formatDiff, appendSnapshot, lastTwo };
