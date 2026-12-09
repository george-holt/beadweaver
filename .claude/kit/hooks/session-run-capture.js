#!/usr/bin/env node
'use strict';

/*
 * PreToolUse hook (matcher: Bash|PowerShell), bw-mzwa: when an agent in a bead session runs a check, the command
 * is rewritten (updatedInput) to run through scripts/session-run.js, which keeps the full log and a record with the
 * command's own exit code and prints a short summary in its place. The agent types nothing different, a filter it
 * added (`| tail`) stays its own and applies to the summary, and a background run stays in the background.
 * Mechanism and the four cases measured: docs/design/checks.md "Session capture" (bw-yqdj).
 *
 * What counts as a check, and when the hook stays out, is lib/session-run.js. In short: a configured check command,
 * a recognised test runner, or a pattern the project declares in .claude/kit/config.json `checkPatterns`; never a
 * demo command, never a command with a stage that is not a check or a read-only companion. It acts only in a bead
 * worktree (branch bead/<id>), writes only under <git-common-dir>/beadweaver/runs/, and fails open on any error:
 * the command then runs unchanged and unrecorded. BW_SESSION_RUNS=off turns it off.
 *
 * Records are the agent's, never evidence: Build and tests and Re-check never skip or shorten a run because one
 * of these passed (docs/design/checks.md "Session capture").
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { planRewrite } = require('./lib/session-run');

const GIT_MS = 5000;

function git(cwd, args) {
  try {
    const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: GIT_MS, windowsHide: true });
    return r.status === 0 ? r.stdout.trim() : '';
  } catch {
    return '';
  }
}

function readJson(file) {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()) : []);

/** The project's check commands and declared patterns: `gateCommands` in its local settings, `checkPatterns` in the kit config. */
function checkConfig(cwd) {
  let gateCommands = [];
  let patterns = [];
  try {
    const { readKitConfig } = require('./lib/kit-config');
    patterns = strings((readKitConfig(cwd) || {}).checkPatterns);
  } catch {
    // no kit config: nothing declared
  }
  try {
    const { beadweaverHome, projectKey, projectSettingsFile } = require('./lib/project-key');
    const common = git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    const main = common ? path.dirname(common) : cwd;
    gateCommands = strings(readJson(projectSettingsFile(beadweaverHome(), projectKey(main))).gateCommands);
  } catch {
    // no project settings: nothing configured
  }
  return { gateCommands, patterns };
}

// A path inside a double-quoted shell word: refuse the characters that could end or expand it.
const SAFE_PATH = /^[^"$`\\!\r\n]+$/;

function main() {
  if (process.env.BW_SESSION_RUNS === 'off') return null;
  let input;
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return null;
  }
  const toolName = input.tool_name;
  const ti = input.tool_input || {};
  if (!['Bash', 'PowerShell'].includes(toolName) || typeof ti.command !== 'string') return null;
  const cwd = input.cwd || process.cwd();

  const branch = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const bead = /^bead\/(.+)$/.exec(branch)?.[1];
  if (!bead) return null; // not a bead session: nothing to attribute a run to

  const wrapper = path.resolve(__dirname, '..', 'scripts', 'session-run.js').replace(/\\/g, '/');
  if (!SAFE_PATH.test(wrapper)) return null;
  const common = git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (!common) return null;
  const runsDir = path.join(common, 'beadweaver', 'runs').replace(/\\/g, '/');
  const commit = git(cwd, ['rev-parse', 'HEAD']);

  const plan = planRewrite(ti.command, toolName, checkConfig(cwd), (stage, why) => {
    const job = Buffer.from(
      JSON.stringify({
        command: stage.trim(),
        runsDir,
        bead,
        why,
        commit,
        ...(input.session_id ? { session: input.session_id } : {}),
        ...(input.agent_id ? { agentId: input.agent_id } : {}),
      })
    ).toString('base64');
    // Bash: "${BASH:-bash}" is the shell the tool itself runs in (Git Bash on Windows), not whichever bash is first on PATH.
    return toolName === 'PowerShell'
      ? `node "${wrapper}" powershell pwsh ${job}`
      : `node "${wrapper}" bash "\${BASH:-bash}" ${job}`;
  });
  if (!plan || !SAFE_PATH.test(runsDir)) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      permissionDecisionReason: `session-run-capture: ${plan.stages.map((s) => s.why).join(', ')} check run through the wrapper (bw-mzwa)`,
      updatedInput: { ...ti, command: plan.command },
    },
  };
}

try {
  const out = main();
  if (out) process.stdout.write(JSON.stringify(out));
} catch {
  // fail open: the command runs as typed
}
process.exit(0);
