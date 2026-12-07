'use strict';

/*
 * Pure helpers of the clean-Windows install check (bw-egej.11; docs/testing.md "Clean Windows install"): the Windows
 * Sandbox configuration, the config the guest script reads, the shape of the result it writes, and the one record of the
 * last run that the release check reads. No file or process is touched here except the record's own read and write, so
 * lib.test.js covers all of it on any machine, with or without Windows Sandbox.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** Where the guest sees the staging folder; guest.ps1 hard-codes the same path in its param default. */
const GUEST_STAGE = 'C:\\bw-stage';

/**
 * The two states the check shows a user. "bare" is a clean Windows with VS Code and the extension only (the detect-and-guide
 * path: the extension must say plainly what is missing); "tools" adds git, bd and Claude Code first.
 */
const SCENARIOS = [
  { id: 'bare', title: 'Nothing but VS Code and the extension', installTools: false },
  { id: 'tools', title: 'git, bd and Claude Code installed', installTools: true },
];

/** Steps the guest records per scenario: a scenario passes only when every one passed. */
const REQUIRED_STEPS = ['install-vscode', 'install-vsix', 'open-folder', 'show-sidebar', 'screenshot'];
const TOOL_STEPS = ['install-git', 'install-bd', 'install-claude'];

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The .wsb file: the staging folder mapped read-write, networking on (the guest downloads VS Code), the guest script as logon command. */
function buildWsb(hostStage, { memoryMb = 8192 } = {}) {
  return [
    '<Configuration>',
    '  <VGpu>Enable</VGpu>',
    '  <Networking>Enable</Networking>',
    `  <MemoryInMB>${Number(memoryMb)}</MemoryInMB>`,
    '  <MappedFolders>',
    '    <MappedFolder>',
    `      <HostFolder>${xml(hostStage)}</HostFolder>`,
    `      <SandboxFolder>${xml(GUEST_STAGE)}</SandboxFolder>`,
    '      <ReadOnly>false</ReadOnly>',
    '    </MappedFolder>',
    '  </MappedFolders>',
    '  <LogonCommand>',
    `    <Command>powershell.exe -NoProfile -ExecutionPolicy Bypass -File ${xml(GUEST_STAGE)}\\guest.ps1</Command>`,
    '  </LogonCommand>',
    '</Configuration>',
    '',
  ].join('\n');
}

/** What guest.ps1 reads from config.json in the staging folder. */
function buildGuestConfig({ vsixFile, publisherDotName, scenarios = SCENARIOS }) {
  return { vsixFile, extensionId: publisherDotName, scenarios: scenarios.map((s) => ({ id: s.id, title: s.title, installTools: s.installTools })) };
}

/**
 * Checks the result.json the guest wrote. Returns { ok, problems, scenarios } where each scenario is { id, ok, failed: [step...] }.
 * A scenario that is missing, a step that is missing or not "ok", or a result file that is not JSON, is a failure with a reason.
 */
function evaluateResult(raw, scenarios = SCENARIOS) {
  const problems = [];
  let data;
  try {
    data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (e) {
    return { ok: false, problems: [`result.json is not JSON: ${e.message}`], scenarios: [] };
  }
  const got = new Map(((data && data.scenarios) || []).map((s) => [s.id, s]));
  const out = scenarios.map((want) => {
    const have = got.get(want.id);
    if (!have) {
      problems.push(`scenario ${want.id} did not run`);
      return { id: want.id, ok: false, failed: ['(not run)'] };
    }
    const steps = new Map((have.steps || []).map((s) => [s.name, s]));
    const needed = want.installTools ? [...TOOL_STEPS, ...REQUIRED_STEPS] : REQUIRED_STEPS;
    const failed = needed.filter((n) => !steps.has(n) || steps.get(n).status !== 'ok');
    for (const n of failed) problems.push(`scenario ${want.id}: step ${n} ${steps.has(n) ? `${steps.get(n).status}: ${steps.get(n).detail || ''}`.trim() : 'did not run'}`);
    return { id: want.id, ok: failed.length === 0, failed };
  });
  return { ok: problems.length === 0, problems, scenarios: out };
}

/** The folder logs, screenshots and the last-run record are kept in: on this machine, outside the repo (BW_CLEAN_WINDOWS_DIR overrides). */
function keepDir(env = process.env) {
  if (env.BW_CLEAN_WINDOWS_DIR) return path.resolve(env.BW_CLEAN_WINDOWS_DIR);
  return path.join(env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Beadweaver', 'clean-windows');
}

const lastRunFile = (dir) => path.join(dir, 'last-run.json');

/** The one record the release check reads: when the run finished, whether it passed, and where its log and screenshots are. */
function writeLastRun(dir, { at, passed, version, runDir, problems }) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(lastRunFile(dir), JSON.stringify({ at, passed, version, runDir, problems }, null, 2));
}

function readLastRun(dir) {
  try {
    return JSON.parse(fs.readFileSync(lastRunFile(dir), 'utf8'));
  } catch {
    return undefined;
  }
}

/**
 * The release check's question: is there a passing run no older than maxAgeDays? Returns { ok, message }; the message always
 * carries the date and result of the last run (or says there has been none).
 */
function statusOf(last, now = new Date(), maxAgeDays) {
  if (!last) return { ok: false, message: 'no clean-Windows run recorded (npm run check:clean-windows)' };
  const days = (now.getTime() - new Date(last.at).getTime()) / 86400000;
  const base = `last clean-Windows run ${last.at}: ${last.passed ? 'PASS' : 'FAIL'}${last.version ? ` (extension ${last.version})` : ''}`;
  if (!last.passed) return { ok: false, message: base };
  if (maxAgeDays !== undefined && days > maxAgeDays) return { ok: false, message: `${base}, ${Math.floor(days)} days old (limit ${maxAgeDays})` };
  return { ok: true, message: base };
}

/** A filesystem-safe run folder name from a date. */
const runName = (d) => d.toISOString().replace(/[:.]/g, '-');

module.exports = { GUEST_STAGE, SCENARIOS, REQUIRED_STEPS, TOOL_STEPS, buildWsb, buildGuestConfig, evaluateResult, keepDir, lastRunFile, writeLastRun, readLastRun, statusOf, runName };
