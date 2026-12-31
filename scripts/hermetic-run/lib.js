'use strict';

/*
 * Pure helpers for the hermetic run (bw-xyye; docs/design/clean-install.md section 9). No process is started here, so
 * the tests need no VS Code, git or bd.
 */

const path = require('node:path');

/** The extension's ID, package.json's publisher.name: getExtension and the key its globalState is stored under. */
const EXTENSION_ID = 'Beadweaver.beadweaver';

/** True when the extensions directory holds that one extension. VS Code lowercases the installed directory's name. */
function onlyExtension(installed) {
  return installed.length === 1 && installed[0].toLowerCase().startsWith(`${EXTENSION_ID.toLowerCase()}-`);
}

/** The stages the run reports, in order. `needs` says what a stage cannot run without. */
const STAGES = [
  { id: 'vsix', what: 'the built VSIX exists', needs: [] },
  { id: 'isolation', what: 'the environment holds nothing of this machine\'s user or of the Beadweaver checkout', needs: [] },
  { id: 'repo', what: 'a brand-new git repo with a master default branch, bd init, and a bare origin', needs: ['git', 'bd'] },
  { id: 'install', what: 'only the VSIX is installed into the isolated extensions directory', needs: ['code'] },
  { id: 'activate', what: 'the installed extension activates in a window that opened the fresh repo', needs: ['code'] },
  { id: 'setup', what: 'setup: the setup page opens and the installed gate-commands script records the verify commands, with nothing added to the repo', needs: ['code'] },
  { id: 'create-bead', what: 'a bead created in the fresh repo is seen by the extension', needs: ['code'] },
  { id: 'sling', what: 'Sling claims it, makes its branch and worktree and starts the stand-in agent session', needs: ['code'] },
  { id: 'handoff', what: 'the stand-in agent commits and writes its handoff through the extension\'s staged handoff script', needs: ['code'] },
  { id: 'verify', what: 'the extension verifies the handoff and the bead reaches Ready to merge', needs: ['code'] },
  { id: 'merge', what: 'Merge squash-merges onto master, pushes to origin and closes the bead', needs: ['code'] },
  { id: 'first-run', what: 'a real Claude Code, started in a bead worktree on a config folder it has never run in and that Beadweaver prepared, shows no trust prompt and no setup screen and starts its first turn', needs: ['claude'] },
  { id: 'real-session', what: 'a real signed-in Claude Code session works a bead from Sling to handoff', needs: ['code', 'claude', 'credentials'] },
];

/** The stages the script drives on its own; `real-session` alone is done in the opened window (`--open`) and recorded with `--record`. */
const AUTOMATED = ['vsix', 'isolation', 'repo', 'install', 'activate', 'setup', 'create-bead', 'sling', 'handoff', 'verify', 'merge', 'first-run'];

/** The flow the probe drives inside the window, in order: a stage that fails leaves every later one unreached. */
const FLOW = ['setup', 'create-bead', 'sling', 'handoff', 'verify', 'merge'];

/**
 * Puts the probe's per-stage results into the report. A stage the probe did not reach (it stopped at an earlier failure, or
 * crashed) is `skipped` with the stage that stopped it named, never left looking untested or passed.
 */
function applyFlow(report, flow = {}, crash) {
  let stopped;
  for (const id of FLOW) {
    const r = flow[id];
    if (r && (r.status === 'ok' || r.status === 'fail')) {
      setStage(report, id, r.status, r.note ?? '');
      if (r.status === 'fail' && stopped === undefined) stopped = id;
    } else if (stopped !== undefined) {
      setStage(report, id, 'skipped', `not reached: ${stopped} failed`);
    } else {
      setStage(report, id, 'fail', crash ? `the probe stopped before this stage: ${crash}` : 'the probe reported nothing for this stage');
      stopped = id;
    }
  }
  return report;
}

/** Windows' own variables, which a child needs to start at all (and which hold no user data). */
const KEEP = ['SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'ProgramW6432', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'DriverData'];

/**
 * The environment the run's children get: the host's variables dropped, then a fake home and nothing but the Claude
 * sign-in in it. `PATH` is kept (git, bd, node and claude must be found) but filtered of any entry under `forbidden`
 * (the Beadweaver checkout), and the result says which entries it removed.
 */
function isolatedEnv({ base, home, forbidden = [], extra = {} }) {
  const env = {};
  for (const k of KEEP) {
    if (base[k] !== undefined) env[k] = base[k];
  }
  const sep = path.delimiter;
  const entries = (base.PATH ?? base.Path ?? '').split(sep).filter(Boolean);
  const under = (p) => forbidden.some((f) => isUnder(p, f));
  const dropped = entries.filter(under);
  env.PATH = entries.filter((p) => !under(p)).join(sep);
  const roaming = path.join(home, 'AppData', 'Roaming');
  const local = path.join(home, 'AppData', 'Local');
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    APPDATA: roaming,
    LOCALAPPDATA: local,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    BD_NON_INTERACTIVE: '1',
    ...extra,
  });
  return { env, droppedPath: dropped };
}

function isUnder(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Variables of `env` whose value names a path under any of `forbidden` (the checkout, this user's real home): the leaks the isolation stage fails on. */
function envLeaks(env, forbidden) {
  const bad = [];
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== 'string') continue;
    const hit = v.split(path.delimiter).find((part) => part && path.isAbsolute(part) && forbidden.some((f) => isUnder(part, f)));
    if (hit !== undefined) bad.push(`${k}=${hit}`);
  }
  return bad;
}

/** What the fake home may hold: nothing but Claude Code's own sign-in. Returns the names found that are not allowed. */
function homeExtras(entries, claudeEntries) {
  const allowedTop = new Set(['.claude', '.gitconfig', 'AppData', '.config']);
  const extra = entries.filter((e) => !allowedTop.has(e));
  const allowedClaude = new Set(['.credentials.json']);
  return [...extra, ...claudeEntries.filter((e) => !allowedClaude.has(e)).map((e) => `.claude/${e}`)];
}

/** The report written to the output folder: each stage's status, `pending` for one no one has run. */
function newReport({ version, vsix, root }) {
  return {
    at: new Date().toISOString(),
    version,
    vsix,
    root,
    stages: Object.fromEntries(STAGES.map((s) => [s.id, { status: 'pending', note: '' }])),
  };
}

function setStage(report, id, status, note = '') {
  if (!STAGES.some((s) => s.id === id)) throw new Error(`unknown stage ${id}; the stages are ${STAGES.map((s) => s.id).join(', ')}`);
  if (!['ok', 'fail', 'skipped', 'pending'].includes(status)) throw new Error(`unknown status ${status}`);
  report.stages[id] = { status, note };
  return report;
}

/** One line per stage for the console and for pasting into docs/design/clean-install.md. */
function renderReport(report) {
  const lines = STAGES.map((s) => {
    const r = report.stages[s.id];
    return `${r.status.toUpperCase().padEnd(8)} ${s.id.padEnd(12)} ${s.what}${r.note ? `: ${r.note}` : ''}`;
  });
  return lines.join('\n');
}

/** Exit code: 1 when any stage failed, 0 otherwise (a pending or skipped stage is reported, not failed). */
function exitCode(report) {
  return Object.values(report.stages).some((s) => s.status === 'fail') ? 1 : 0;
}

/** Parses `--record merge=ok:note` / `fail:note` into [id, status, note]. */
function parseRecord(spec) {
  const m = /^([a-z-]+)=(ok|fail|skipped)(?::(.*))?$/.exec(spec);
  if (!m) throw new Error(`--record wants <stage>=ok|fail|skipped[:note], got "${spec}"`);
  return [m[1], m[2], m[3] ?? ''];
}

module.exports = { EXTENSION_ID, onlyExtension, STAGES,AUTOMATED, FLOW, applyFlow, isolatedEnv, envLeaks, homeExtras, isUnder, newReport, setStage, renderReport, exitCode, parseRecord };
