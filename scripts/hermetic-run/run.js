#!/usr/bin/env node
'use strict';

/*
 * The hermetic run (bw-xyye; docs/testing.md "Hermetic run in a foreign repo", docs/design/clean-install.md section 9).
 * Proves the INSTALLED extension works with nothing of this checkout or this user around it: only the built VSIX, in a
 * temporary --extensions-dir and --user-data-dir, a fake home holding only the Claude sign-in, and a brand-new git repo
 * whose default branch is master with `bd init` and a bare origin.
 *
 *   node scripts/hermetic-run/run.js [--vsix <file>] [--keep] [--no-credentials] [--open]
 *   node scripts/hermetic-run/run.js --record <stage>=ok|fail|skipped[:note] [--record ...]   update the last report
 *   node scripts/hermetic-run/run.js --status                                                  print the last report
 *
 * Automated stages: vsix, isolation, repo, install, activate. The rest (setup, create-bead, sling, handoff, verify, merge)
 * need a signed-in Claude Code session and a person looking at the window, so `--open` leaves the isolated window open on
 * the fresh repo, prints its paths, and the result of each is written down with `--record`. The report is kept outside the
 * repo (BW_HERMETIC_RUN_DIR, else %LOCALAPPDATA%\Beadweaver\hermetic-run) as last-run.json.
 *
 * Why directories and not Windows Sandbox: docs/design/clean-install.md section 9, "Sandbox or directories".
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const lib = require('./lib.js');

const ROOT = path.resolve(__dirname, '..', '..');
const PROBE_DIR = path.join(__dirname, 'probe');

function keepDir(env = process.env) {
  return env.BW_HERMETIC_RUN_DIR || path.join(env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'state'), 'Beadweaver', 'hermetic-run');
}

function parseArgs(argv) {
  const a = { vsix: undefined, keep: false, credentials: true, open: false, status: false, records: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--vsix') a.vsix = path.resolve(argv[++i]);
    else if (k === '--keep') a.keep = true;
    else if (k === '--no-credentials') a.credentials = false;
    else if (k === '--open') a.open = true;
    else if (k === '--status') a.status = true;
    else if (k === '--record') a.records.push(lib.parseRecord(argv[++i] ?? ''));
    else throw new Error(`unknown argument ${k}`);
  }
  return a;
}

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32' && /\.(cmd|bat)$|^(npm|npx|bd|claude)$/i.test(cmd), ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${r.status}) in ${opts.cwd ?? process.cwd()}:\n${(r.stdout || '') + (r.stderr || '')}`);
  return r.stdout;
}

function readReport(dir) {
  const file = path.join(dir, 'last-run.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined;
}

function writeReport(dir, report) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'last-run.json'), JSON.stringify(report, null, 2));
}

/** The fake home: only the Claude sign-in (a copy of `.credentials.json`) when this user has one and `credentials` is on. */
function stageHome(home, { credentials, hostEnv }) {
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(home, 'AppData', 'Roaming'), { recursive: true });
  fs.mkdirSync(path.join(home, 'AppData', 'Local'), { recursive: true });
  fs.writeFileSync(path.join(home, '.gitconfig'), '[user]\n\tname = Hermetic Run\n\temail = hermetic@example.invalid\n[init]\n\tdefaultBranch = master\n');
  if (!credentials) return false;
  const hostConfig = hostEnv.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const cred = path.join(hostConfig, '.credentials.json');
  if (!fs.existsSync(cred)) return false;
  fs.copyFileSync(cred, path.join(home, '.claude', '.credentials.json'));
  return true;
}

/** A brand-new repo: git init -b master, one commit, a bare origin it pushed to, `bd init`. Returns the repo path. */
function makeRepo(tmp, env) {
  const repo = path.join(tmp, 'foreign-repo');
  const origin = path.join(tmp, 'origin.git');
  fs.mkdirSync(repo, { recursive: true });
  const run = (cmd, args, cwd) => sh(cmd, args, { cwd, env });
  run('git', ['init', '--bare', '-b', 'master', origin], tmp);
  run('git', ['init', '-b', 'master'], repo);
  fs.writeFileSync(path.join(repo, 'README.md'), '# A repo that is not Beadweaver\'s\n');
  fs.writeFileSync(path.join(repo, 'app.py'), 'print("hello")\n');
  run('git', ['add', '-A'], repo);
  run('git', ['commit', '-m', 'first commit'], repo);
  run('git', ['remote', 'add', 'origin', origin], repo);
  run('git', ['push', '-u', 'origin', 'master'], repo);
  run('bd', ['init', '--non-interactive', '--quiet'], repo);
  return repo;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dir = keepDir();
  if (args.status) {
    const r = readReport(dir);
    if (!r) { console.log('no hermetic run recorded'); process.exit(1); }
    console.log(`${r.at}  version ${r.version}\n${lib.renderReport(r)}`);
    process.exit(lib.exitCode(r));
  }
  if (args.records.length > 0) {
    const r = readReport(dir);
    if (!r) throw new Error(`no last-run.json in ${dir}: run the script first`);
    for (const [id, status, note] of args.records) lib.setStage(r, id, status, note);
    writeReport(dir, r);
    console.log(lib.renderReport(r));
    process.exit(lib.exitCode(r));
  }

  const { takeSlot } = require('../take-slot.js');
  await takeSlot({ cwd: ROOT });
  delete process.env.ELECTRON_RUN_AS_NODE; // a VS Code-hosted terminal sets it and the downloaded binary then rejects its own flags
  const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
  const tmp = tempWorkspace('bw-hermetic-', { keep: args.keep || args.open });
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const report = lib.newReport({ version, vsix: undefined, root: tmp });
  const finish = (code) => {
    writeReport(dir, report);
    console.log(`\n${lib.renderReport(report)}\nreport: ${path.join(dir, 'last-run.json')}`);
    if (!args.keep && !args.open) removeTempWorkspace(tmp);
    process.exit(code ?? lib.exitCode(report));
  };

  // vsix: built with this machine's own environment (npm, vsce), the only step that needs it.
  let vsix = args.vsix;
  try {
    if (!vsix) {
      sh('npm', ['run', 'compile'], { cwd: ROOT });
      sh('node', ['scripts/vendor-sdk/run.js'], { cwd: ROOT });
      vsix = path.join(tmp, 'beadweaver.vsix');
      sh('npx', ['vsce', 'package', '--no-dependencies', '--out', vsix], { cwd: ROOT });
    }
    if (!fs.existsSync(vsix)) throw new Error(`no VSIX at ${vsix}`);
    report.vsix = vsix;
    lib.setStage(report, 'vsix', 'ok', `${path.basename(vsix)}, ${fs.statSync(vsix).size} bytes`);
  } catch (e) {
    lib.setStage(report, 'vsix', 'fail', String(e.message).split('\n')[0]);
    return finish();
  }

  // isolation: the fake home, and an environment with nothing of this user or this checkout in it.
  const home = path.join(tmp, 'home');
  const hostEnv = { ...process.env };
  const signedIn = stageHome(home, { credentials: args.credentials, hostEnv });
  // The checkout this script runs from, the main checkout its worktree belongs to, and this user's real home.
  const mainCheckout = (() => { try { return path.resolve(sh('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: ROOT }).trim(), '..'); } catch { return undefined; } })();
  // The run's own folder sits under the real home's Temp, so the home as a whole cannot be forbidden: its user data can.
  const realHome = os.homedir();
  const homeData = ['.claude', '.claude.json', '.beads', '.beadweaver', '.gitconfig', '.config', path.join('AppData', 'Roaming')].map((d) => path.join(realHome, d));
  const forbiddenAll = [...new Set([ROOT, mainCheckout, ...homeData].filter(Boolean))];
  const scratch = path.join(tmp, 'temp'); // TEMP/TMP inside the run, not the real user's AppData\Local\Temp
  fs.mkdirSync(scratch, { recursive: true });
  const { env, droppedPath } = lib.isolatedEnv({ base: hostEnv, home, forbidden: forbiddenAll, extra: { TEMP: scratch, TMP: scratch, TMPDIR: scratch } });
  const extras = lib.homeExtras(fs.readdirSync(home), fs.readdirSync(path.join(home, '.claude')));
  const leaks = lib.envLeaks(env, forbiddenAll);
  const problems = [...extras.map((e) => `home holds ${e}`), ...leaks.map((l) => `env ${l}`)];
  if (problems.length > 0) {
    lib.setStage(report, 'isolation', 'fail', problems.join('; '));
    return finish();
  }
  lib.setStage(report, 'isolation', 'ok', `${signedIn ? 'sign-in copied' : 'no sign-in (none found, or --no-credentials)'}; ${droppedPath.length} PATH entr${droppedPath.length === 1 ? 'y' : 'ies'} under the checkout or home removed`);

  // repo
  let repo;
  try {
    repo = makeRepo(tmp, env);
    const branch = sh('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: repo, env }).trim();
    if (branch !== 'master') throw new Error(`default branch is ${branch}, not master`);
    if (!fs.existsSync(path.join(repo, '.beads'))) throw new Error('bd init left no .beads folder');
    lib.setStage(report, 'repo', 'ok', `${repo} on master, origin ${path.join(tmp, 'origin.git')}`);
  } catch (e) {
    lib.setStage(report, 'repo', 'fail', String(e.message).split('\n').slice(0, 3).join(' | '));
    return finish();
  }

  // install: the VSIX, alone, into a directory that did not exist a moment ago.
  const extensionsDir = path.join(tmp, 'extensions');
  const userDataDir = path.join(tmp, 'user-data');
  fs.mkdirSync(extensionsDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });
  const { downloadAndUnzipVSCode, resolveCliPathFromVSCodeExecutablePath, runTests } = require('@vscode/test-electron');
  const { locateVSCode } = require('../check-package-activation/run.js');
  let vscodeExecutablePath;
  try {
    vscodeExecutablePath = await locateVSCode(downloadAndUnzipVSCode, ROOT, hostEnv);
    const cli = resolveCliPathFromVSCodeExecutablePath(vscodeExecutablePath);
    const r = spawnSync(`"${cli}"`, ['--install-extension', vsix, `--extensions-dir=${extensionsDir}`, `--user-data-dir=${userDataDir}`], { encoding: 'utf8', shell: process.platform === 'win32', env, cwd: repo });
    if (r.status !== 0) throw new Error(`--install-extension exit ${r.status}: ${(r.stdout || '') + (r.stderr || '')}`);
    const installed = fs.readdirSync(extensionsDir).filter((n) => !n.startsWith('.') && n !== 'extensions.json');
    if (installed.length !== 1 || !installed[0].startsWith('george-holt.beadweaver-')) throw new Error(`the extensions directory holds ${JSON.stringify(installed)}, not only Beadweaver`);
    lib.setStage(report, 'install', 'ok', installed[0]);
  } catch (e) {
    lib.setStage(report, 'install', 'fail', String(e.message).split('\n').slice(0, 3).join(' | '));
    return finish();
  }

  // activate: a window on the fresh repo with only that extension, driven by the probe.
  const resultFile = path.join(tmp, 'probe-result.json');
  const saved = { ...process.env };
  for (const k of Object.keys(process.env)) delete process.env[k];
  Object.assign(process.env, env, { BW_HERMETIC_RESULT: resultFile, BW_HERMETIC_HOME: home, BW_HERMETIC_FORBIDDEN: ROOT });
  try {
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath: PROBE_DIR,
      extensionTestsPath: path.join(PROBE_DIR, 'test', 'index.js'),
      launchArgs: [repo, `--extensions-dir=${extensionsDir}`, `--user-data-dir=${userDataDir}`, '--disable-workspace-trust'],
    });
    const facts = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    lib.setStage(report, 'activate', 'ok', `${facts.commands} beadweaver.* commands; git status after activation: ${facts.status === '' ? 'clean' : JSON.stringify(facts.status)}; os.homedir() ${facts.homedir}`);
  } catch (e) {
    lib.setStage(report, 'activate', 'fail', String(e.message).split('\n').slice(0, 3).join(' | '));
  } finally {
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, saved);
  }

  if (args.open && report.stages.activate.status === 'ok') {
    const cli = resolveCliPathFromVSCodeExecutablePath(vscodeExecutablePath);
    spawnSync(`"${cli}"`, [repo, `--extensions-dir=${extensionsDir}`, `--user-data-dir=${userDataDir}`, '--new-window'], { shell: process.platform === 'win32', env, cwd: repo, stdio: 'ignore' });
    console.log(`\nopened the isolated window on ${repo}\nwalk setup -> create bead -> sling -> handoff -> verify -> Merge, then record each:\n  node scripts/hermetic-run/run.js --record setup=ok --record sling=fail:<what happened>\nthe folder ${tmp} is kept; delete it when done.`);
  }
  finish();
}

if (require.main === module) {
  main().catch((err) => {
    console.error('RESULT: FAIL');
    console.error(err.message || err);
    process.exit(1);
  });
}

module.exports = { keepDir, parseArgs, stageHome };
