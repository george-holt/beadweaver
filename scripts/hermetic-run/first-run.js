#!/usr/bin/env node
'use strict';

/*
 * What a real interactive Claude Code shows on a config folder it has never run in (bw-rjhq). Starts `claude.exe` under
 * a pseudo-terminal in a linked worktree of a scratch repo, with a new CLAUDE_CONFIG_DIR, and reports the screens that
 * wait for the user and whether the session got as far as its first turn. It never answers a screen, so nothing is
 * accepted on the user's behalf.
 *
 * Two uses. The hermetic run's `first-run` stage (`firstRunStage`, called from run.js) prepares the config folder with
 * the product's own functions and fails if a screen appears. And by hand, to find out what Claude Code does with a
 * given state, which is how docs/design/conventions.md "Folder trust" was established:
 *
 *   node scripts/hermetic-run/first-run.js [--state <json>] [--settings <json>] [--trust main|worktree|parent|none]
 *        [--lower-drive] [--lower-cwd] [--sign-in] [--seconds 25]
 *
 * `--lower-drive` spells the trusted key with a lower-case drive letter, `--lower-cwd` the start folder. `--sign-in`
 * passes this user's Claude sign-in to that one process as CLAUDE_CODE_OAUTH_TOKEN: the file is never copied, since a
 * copy that refreshed its token could sign the user's own Claude Code out.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const fwd = (p) => p.replace(/\\/g, '/');
const stripAnsi = (s) => s.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007|\u001b[()][A-Z0-9]|\u001b[=>]/g, '');

/** The screens that wait for the user, matched on the screen with its whitespace removed (the text is cursor-positioned). */
const SCREENS = [
  ['trust', /Trustthisrepository|Trustthisfolder|Itrustthisfolder|projectyoucreatedoroneyoutrust|Quicksafetycheck/i],
  ['theme', /Choosethetextstyle|Chooseyourtheme|changethislater,run\/theme/i],
  ['sign-in', /Selectloginmethod|Claudeaccountwithsubscription|Pasteco?dehere/i],
  ['security-notes', /Securitynotes/i],
];

function screensOn(text) {
  const flat = stripAnsi(text).replace(/\s+/g, '');
  return SCREENS.filter(([, re]) => re.test(flat)).map(([name]) => name);
}

function claudeExe() {
  if (process.platform !== 'win32') return 'claude';
  const found = spawnSync('where', ['claude'], { encoding: 'utf8' }).stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const direct = found.find((f) => f.toLowerCase().endsWith('.exe'));
  if (direct) return direct;
  const shim = found.find((f) => f.toLowerCase().endsWith('.cmd'));
  const exe = shim && path.join(path.dirname(shim), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
  if (!exe || !fs.existsSync(exe)) throw new Error('claude.exe was not found on PATH');
  return exe;
}

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim()}`);
}

/** A main checkout and one linked worktree where a bead's would be. */
function scratchRepo(base) {
  const main = path.join(base, 'repo');
  fs.mkdirSync(main, { recursive: true });
  git(['init', '-q', '-b', 'main'], main);
  git(['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'init'], main);
  const worktree = path.join(main, '.beads', 'worktrees', 'bw-a');
  git(['worktree', 'add', '-q', '-b', 'bead/bw-a', worktree], main);
  return { main, worktree };
}

/** `base` with nothing of a Claude Code session that may be running this script, and `configDir` as Claude Code's folder. */
function sessionEnv(base, configDir, token) {
  const env = Object.fromEntries(Object.entries(base).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/i.test(k)));
  return { ...env, CLAUDE_CONFIG_DIR: configDir, DISABLE_AUTOUPDATER: '1', ...(token ? { CLAUDE_CODE_OAUTH_TOKEN: token } : {}) };
}

/** The access token of the sign-in in `credentialsFile`, or undefined. Never printed, never written anywhere. */
function accessToken(credentialsFile) {
  try {
    const token = JSON.parse(fs.readFileSync(credentialsFile, 'utf8')).claudeAiOauth?.accessToken;
    return typeof token === 'string' && token !== '' ? token : undefined;
  } catch {
    return undefined;
  }
}

/** The first transcript under `configDir`, as text; undefined until the session has written one. */
function transcript(configDir) {
  const projects = path.join(configDir, 'projects');
  if (!fs.existsSync(projects)) return undefined;
  for (const dir of fs.readdirSync(projects)) {
    const file = fs.readdirSync(path.join(projects, dir)).find((f) => f.endsWith('.jsonl'));
    if (file) return fs.readFileSync(path.join(projects, dir, file), 'utf8');
  }
  return undefined;
}

/**
 * Starts `claude` in `cwd` on `configDir` and watches for up to `seconds`. `started`: the session took its prompt and
 * began its first turn (it wrote a transcript, which no session stopped at a screen does). `replied`: the model answered.
 */
async function watchStart({ cwd, configDir, env = process.env, token, seconds = 25 }) {
  const pty = require('node-pty');
  const term = pty.spawn(claudeExe(), ['--model', 'haiku', '--permission-mode', 'auto', 'Reply with the word OK.'], { name: 'xterm-256color', cols: 140, rows: 40, cwd, env: sessionEnv(env, configDir, token) });
  let full = '';
  term.onData((d) => (full = (full + d).slice(-60000)));
  const replied = () => /"type":\s*"assistant"/.test(transcript(configDir) ?? '');
  const end = Date.now() + seconds * 1000;
  let startedAt;
  // After the transcript appears, a signed-in session is given a few seconds to answer.
  while (Date.now() < end && !replied() && !(startedAt !== undefined && Date.now() - startedAt > (token ? 15000 : 0))) {
    if (startedAt === undefined && transcript(configDir) !== undefined) startedAt = Date.now();
    await new Promise((r) => setTimeout(r, 500));
  }
  const result = { screens: screensOn(full), started: transcript(configDir) !== undefined, replied: replied(), tail: stripAnsi(full).replace(/\s+/g, ' ').slice(-300) };
  try {
    term.kill();
  } catch {
    // already gone
  }
  await new Promise((r) => setTimeout(r, 1000));
  return result;
}

/**
 * The hermetic run's `first-run` stage. `product` is the compiled `out/dispatch/folderTrust.js`: the functions the
 * extension itself prepares the confined config folder with. Three sessions, all in a linked worktree of a new repo:
 *   control   an unprepared config folder. It MUST stop at a screen, or this stage cannot see screens at all.
 *   as-given  prepared: the user's own config trusts the main checkout (as Claude Code writes it), `carryTrust` takes
 *             that to the new folder, `markOnboarded` marks setup done. No screen, and the first turn starts.
 *   other-case the same, started from the other spelling of the drive letter, which is what the 2026-12-30 run met.
 * No sign-in is given to these sessions (the automated run never uses the user's), so the turn that starts answers
 * "Not logged in": what is checked is that nothing stands between the start and that turn. The extension marks setup
 * done only for a folder that holds a sign-in; here it is marked directly, as it is after the sign-in step. A signed-in
 * first session is the manual `real-session` stage. Returns { status, note }.
 */
async function firstRunStage({ base, env, product, seconds = 30 }) {
  const token = undefined;
  const { main, worktree } = scratchRepo(path.join(base, 'first-run'));
  const fresh = (name) => {
    const dir = path.join(base, 'first-run', name);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const own = path.join(fresh('own-config'), '.claude.json');
  fs.writeFileSync(own, JSON.stringify({ projects: { [fwd(main)]: { hasTrustDialogAccepted: true } } }));
  const prepared = (name) => {
    const dir = fresh(name);
    product.carryTrust(worktree, own, path.join(dir, '.claude.json'));
    product.markOnboarded(path.join(dir, '.claude.json'));
    return dir;
  };
  const swapDrive = (p) => p.replace(/^[A-Za-z]:/, (d) => (d === d.toUpperCase() ? d.toLowerCase() : d.toUpperCase()));

  const control = await watchStart({ cwd: worktree, configDir: fresh('control-config'), env, seconds: 15 });
  if (control.screens.length === 0 || control.started) {
    return { status: 'fail', note: `the control (an unprepared config folder) showed no screen, so this stage cannot tell a screen from none: ${JSON.stringify(control)}` };
  }
  const runs = [['as-given', worktree]];
  if (swapDrive(worktree) !== worktree) runs.push(['other-case', swapDrive(worktree)]);
  const notes = [`control stopped at ${control.screens.join('+')}`];
  for (const [name, cwd] of runs) {
    const r = await watchStart({ cwd, configDir: prepared(`${name}-config`), env, token, seconds });
    if (r.screens.length > 0 || !r.started) {
      return { status: 'fail', note: `${name} (${cwd}): ${r.screens.length > 0 ? `stopped at ${r.screens.join('+')}` : 'no screen recognised, but the first turn never started'}; screen ends: ${r.tail}` };
    }
    notes.push(`${name}: no screen, first turn started`);
  }
  notes.push('run signed out, so the turn itself says Not logged in');
  return { status: 'ok', note: notes.join('; ') };
}

function parseArgs(argv) {
  const a = { state: {}, settings: undefined, trust: 'none', signIn: false, seconds: 25, lowerDrive: false, lowerCwd: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--state') a.state = JSON.parse(argv[++i]);
    else if (k === '--settings') a.settings = JSON.parse(argv[++i]);
    else if (k === '--trust') a.trust = argv[++i];
    else if (k === '--sign-in') a.signIn = true;
    else if (k === '--lower-drive') a.lowerDrive = true;
    else if (k === '--lower-cwd') a.lowerCwd = true;
    else if (k === '--seconds') a.seconds = Number(argv[++i]);
    else throw new Error(`unknown argument ${k}`);
  }
  return a;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
  const base = tempWorkspace('bw-firstrun-');
  try {
    const { main: repo, worktree } = scratchRepo(base);
    const configDir = path.join(base, 'config');
    fs.mkdirSync(configDir);
    const lower = (p) => p.replace(/^[A-Z]:/, (d) => d.toLowerCase());
    const state = { ...args.state };
    if (args.trust !== 'none') {
      const key = fwd({ main: repo, worktree, parent: base }[args.trust]);
      state.projects = { [args.lowerDrive ? lower(key) : key]: { hasTrustDialogAccepted: true } };
    }
    fs.writeFileSync(path.join(configDir, '.claude.json'), JSON.stringify(state));
    if (args.settings) fs.writeFileSync(path.join(configDir, 'settings.json'), JSON.stringify(args.settings));
    const token = args.signIn ? accessToken(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), '.credentials.json')) : undefined;
    console.log(JSON.stringify(await watchStart({ cwd: args.lowerCwd ? lower(worktree) : worktree, configDir, token, seconds: args.seconds }), null, 2));
  } finally {
    removeTempWorkspace(base);
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e.message || e);
    process.exit(2);
  });
}

module.exports = { screensOn, accessToken, sessionEnv, watchStart, scratchRepo, firstRunStage };
