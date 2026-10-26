#!/usr/bin/env node
'use strict';

/*
 * bw-vkbn: launches scripts/spike/session-hosts/ (a throwaway probe extension) in a NEW VS Code
 * window on the user's normal profile, waits for its JSON-lines log to reach {"step":"done"}, prints
 * the log and exits 0 (1 on timeout or a probe error).
 *
 *   node scripts/spike/run-session-hosts.js --foreign <id> --foreign-transcript <jsonl>
 *        [--mode hosts|input|gui] [--log <path>] [--workspace <folder>] [--timeout-min 20]
 *
 * `foreign`: a session started in another folder (what a bead's worktree session looks like from the main
 * checkout). The "listed" session is created by the probe itself in <workspace>: interactively in a terminal
 * (mode hosts, step T0; mode input) or by the human typing in the Claude tab (mode gui). Findings:
 * docs/spikes/session-hosts.md.
 *
 * Why a normal window, not @vscode/test-electron: the Claude Code extension and its login live in the
 * user's profile; a fresh profile has neither. Why a config file, not env: when VS Code is already running,
 * `code --new-window` hands the request to the running main process, which never sees this spawn's env
 * (run 1 of this spike produced an empty log that way). The env is still stripped of CLAUDE* and
 * ELECTRON_RUN_AS_NODE for the case where this spawn does start VS Code, as scripts/spike/live-tui/run.js
 * found necessary. The terminal host's cwd is <workspace> itself.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};

// The `listed` session is created by the probe itself (T0), interactively, in the workspace folder.
const foreign = { id: opt('foreign'), transcript: opt('foreign-transcript') };
const workspace = path.resolve(opt('workspace', ROOT));
const logPath = path.resolve(opt('log', path.join(os.tmpdir(), `bw-spike-session-hosts-${Date.now()}.log`)));
const timeoutMin = Number(opt('timeout-min', '20'));
if (!foreign.id || !foreign.transcript || !fs.existsSync(foreign.transcript)) {
  console.error('usage: node scripts/spike/run-session-hosts.js --foreign <id> --foreign-transcript <jsonl> [--log <path>] [--workspace <folder>] [--timeout-min 20]');
  process.exit(2);
}
fs.writeFileSync(logPath, '');

const env = {};
for (const [k, v] of Object.entries(process.env)) {
  if (/^CLAUDE/i.test(k) || k === 'ELECTRON_RUN_AS_NODE') continue;
  env[k] = v;
}
const configPath = path.join(os.tmpdir(), 'bw-spike-session-hosts.json');
const mode = opt('mode', 'hosts'); // 'hosts' (extension.js) or 'input' (input.js: the resumed-input isolation)
fs.writeFileSync(configPath, JSON.stringify({ foreign, log: logPath, cwd: workspace, mode }));
console.log(`config: ${configPath}`);

const probe = path.join(__dirname, 'session-hosts');
const codeArgs = ['--new-window', `--extensionDevelopmentPath=${probe}`, workspace];
console.log(`launching: code ${codeArgs.join(' ')}`);
console.log(`log: ${logPath}`);
const child = spawn('code', codeArgs, { env, shell: true, detached: true, stdio: 'ignore' });
child.unref();

const t0 = Date.now();
let printed = 0;
const tick = setInterval(() => {
  const lines = fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean);
  for (; printed < lines.length; printed++) console.log(lines[printed]);
  const last = lines[lines.length - 1];
  const done = last && /"step":"done"/.test(last);
  const failed = lines.some((l) => /"step":"(error|unconfigured|skipped)"/.test(l));
  if (done || failed || Date.now() - t0 > timeoutMin * 60000) {
    clearInterval(tick);
    if (done) {
      console.log('probe finished');
      process.exit(0);
    }
    console.error(failed ? 'probe did not run (see the log)' : `timeout after ${timeoutMin} min`);
    process.exit(1);
  }
}, 2000);
