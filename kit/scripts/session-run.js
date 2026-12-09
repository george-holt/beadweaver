#!/usr/bin/env node
'use strict';

/*
 * The wrapper a kit hook puts in front of an agent's check command (bw-mzwa, docs/design/checks.md "Session capture").
 * The agent never types it: hooks/session-run-capture.js rewrites the command to
 *
 *   node <this file> <bash|powershell> <shell program> <base64 JSON {command, runsDir, bead, why, ...}>
 *
 * It runs the original command in a shell, appends its full output to <runsDir>/<id>.log as it arrives, keeps a
 * record (<id>.json, the same shape as a run Beadweaver starts, marked source "agent" and agent true: run by the
 * agent, never evidence) holding the command's OWN exit code, prints the short summary in place of the output, and
 * exits with the command's code. Records and logs live under <git-common-dir>/beadweaver/runs/, outside every
 * working tree, so nothing is added to a team's tree (Stealth).
 *
 * Fails open: if it cannot keep a record or a log it still runs the command and prints its output unchanged.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { summarise } = require('../hooks/lib/run-summary');

const [kind, shellProgram, encoded] = process.argv.slice(2);
let job;
try {
  job = JSON.parse(Buffer.from(String(encoded), 'base64').toString('utf8'));
} catch {
  console.error('session-run: unreadable job');
  process.exit(2);
}

const fwd = (p) => String(p).split(path.sep).join('/');
const startedAt = new Date();
const stamp = startedAt.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const id = `${stamp}-session-${Math.random().toString(36).slice(2, 6)}`;
const logPath = fwd(path.join(job.runsDir, `${id}.log`));
const recordPath = path.join(job.runsDir, `${id}.json`);

const record = {
  id,
  check: 'session',
  source: 'agent',
  agent: true,
  beads: job.bead ? [job.bead] : [],
  ...(job.commit ? { commit: job.commit } : {}),
  state: 'running',
  startedAt: startedAt.toISOString(),
  commands: [{ command: job.command, startedAt: startedAt.toISOString() }],
  log: logPath,
  recognisedAs: job.why,
  ...(job.session ? { session: job.session } : {}),
  ...(job.agentId ? { agentId: job.agentId } : {}),
};

let kept = true;
function save() {
  if (!kept) return;
  try {
    fs.writeFileSync(recordPath, JSON.stringify(record, null, 2));
  } catch {
    kept = false;
  }
}
try {
  fs.mkdirSync(job.runsDir, { recursive: true });
  fs.writeFileSync(logPath, `$ ${job.command}\n`);
} catch {
  kept = false;
}
save();

function append(chunk) {
  if (!kept) return;
  try {
    fs.appendFileSync(logPath, chunk);
  } catch {
    kept = false;
  }
}

// bash: `exec 2>&1` first, so the two streams interleave in the order the command wrote them, as in a terminal.
// PowerShell: `exit $LASTEXITCODE`, or a native command whose stderr is merged (2>&1) exits 1 (found in the bw-yqdj spike).
function argvFor() {
  if (kind === 'powershell') {
    const program = shellProgram && shellProgram !== 'powershell' ? shellProgram : 'pwsh';
    return [program, ['-NoProfile', '-NonInteractive', '-Command', `${job.command}; exit $LASTEXITCODE`]];
  }
  return [shellProgram || 'bash', ['-c', `exec 2>&1\n${job.command}`]];
}

let output = '';
let finished = false;

function finish(code, stopped) {
  if (finished) return;
  finished = true;
  const endedAt = new Date();
  const exit = typeof code === 'number' ? code : 1;
  record.endedAt = endedAt.toISOString();
  record.commands[0].endedAt = record.endedAt;
  record.commands[0].exitCode = exit;
  record.state = stopped ? 'stopped' : exit === 0 ? 'passed' : 'failed';
  save();
  const text = summarise({
    output,
    exit,
    ms: endedAt.getTime() - startedAt.getTime(),
    command: job.command,
    logPath: kept ? logPath : '(not kept)',
  });
  process.stdout.write(`${text}\n`, () => process.exit(exit));
}

function run(argv, retryPowerShell) {
  const child = spawn(argv[0], argv[1], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const onData = (d) => {
    const s = d.toString('utf8');
    output += s;
    append(s);
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('error', (err) => {
    if (retryPowerShell && err.code === 'ENOENT') return run(['powershell', argv[1]], false);
    onData(`session-run: could not start ${argv[0]}: ${err.message}\n`);
    finish(127);
  });
  child.on('close', (code, signal) => {
    append(`\n[exit ${code ?? signal}, ${Date.now() - startedAt.getTime()} ms]\n`);
    finish(code === null ? 1 : code, false);
  });
  // A timeout or a stop kills this wrapper: pass it on and say the run was stopped, not failed.
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => {
      try {
        child.kill(sig);
      } catch {
        // already gone
      }
      append(`\n[stopped by ${sig}]\n`);
      finish(130, true);
    });
  }
}

const argv = argvFor();
run(argv, kind === 'powershell' && argv[0] === 'pwsh');
