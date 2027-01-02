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
 * Automated stages: vsix, isolation, repo, install, activate, then the flow setup, create-bead, sling, handoff, verify,
 * merge, driven by probe/test/index.js in the isolated window through the extension's own commands. The Claude Code session
 * is the one thing replaced, by a stand-in (agent/standin.js, via `beadweaver.lite.sessionCommand`). `real-session`, a real
 * signed-in session working a bead, needs a person: `--open` leaves the isolated window open on the fresh repo and the
 * result is written down with `--record`. The report is kept outside the repo (BW_HERMETIC_RUN_DIR, else
 * %LOCALAPPDATA%\Beadweaver\hermetic-run) as last-run.json.
 *
 * Why directories and not Windows Sandbox: docs/design/clean-install.md section 9, "Sandbox or directories".
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const lib = require('./lib.js');
const drive = require('./drive.js');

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

/**
 * The first Sling of an installation opens a modal disclosure ("Before Beadweaver starts its first AI session") and refuses
 * the launch unless the user presses Continue (bw-cgns; `beadweaver.dispatchPolicyAcknowledged` in the extension's global
 * state). A script cannot press it, so the run records the acknowledgement in the isolated user-data before the window opens,
 * as Continue would. Returns false when this Node has no `node:sqlite`, so the report says the stage could not be driven.
 */
function acknowledgeDispatchPolicy(userDataDir) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = require('node:sqlite'));
  } catch {
    return false;
  }
  const dir = path.join(userDataDir, 'User', 'globalStorage');
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'state.vscdb'));
  try {
    db.exec('CREATE TABLE IF NOT EXISTS ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)');
    db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run(lib.EXTENSION_ID, JSON.stringify({ 'beadweaver.dispatchPolicyAcknowledged': true }));
  } finally {
    db.close();
  }
  return true;
}

/**
 * Sling, handoff and verify, in a normal window (it reads the acknowledgement above and the settings written here) that this
 * function starts, asks to Sling over the workspace's pipe, watches through bd, and stops again by its pid. Returns the three
 * stages' results; the Claude Code session is the stand-in agent (agent/standin.js).
 */
async function runSession({ vscodeExecutablePath, repo, extensionsDir, userDataDir, env, id, agent, agentLog, scratch, acknowledged }) {
  const first = (e) => String(e && e.message ? e.message : e).split('\n').slice(0, 4).join(' | ');
  const flow = {};
  const stage = async (name, fn) => {
    try {
      flow[name] = { status: 'ok', note: (await fn()) ?? '' };
      return true;
    } catch (e) {
      flow[name] = { status: 'fail', note: first(e) };
      return false;
    }
  };
  const settingsFile = path.join(userDataDir, 'User', 'settings.json');
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify({
    'beadweaver.dispatch.allowAgentSling': true,
    'beadweaver.lite.sessionCommand': `node ${agent.split(path.sep).join('/')} {id} {handoff}`,
    'workbench.startupEditor': 'none',
  }, null, 2));
  const tail = () => (fs.existsSync(agentLog) ? ` | stand-in log: ${fs.readFileSync(agentLog, 'utf8').trim().split('\n').slice(-6).join(' / ')}` : ' | the stand-in agent wrote no log (it never started)');
  const labels = () => drive.showBeadIn(repo, env, id).labels ?? [];
  const window = spawn(vscodeExecutablePath, [repo, `--extensions-dir=${extensionsDir}`, `--user-data-dir=${userDataDir}`, '--disable-workspace-trust', '--new-window'], { env, stdio: 'ignore' });
  try {
    const slung = await stage('sling', async () => {
      const reply = await drive.slingThroughPipe(repo, id, { tmpdir: scratch });
      if (reply.status === 'refused') throw new Error(`Sling refused ${id}: ${reply.message}${acknowledged ? '' : ' (this Node has no node:sqlite, so the first-session disclosure could not be pre-acknowledged)'}`);
      const b = await drive.waitFor(`${id} to be claimed by Sling`, 60000, async () => {
        const now = drive.showBeadIn(repo, env, id);
        return now.metadata?.git_worktree_path ? now : undefined;
      });
      if (!fs.existsSync(b.metadata.git_worktree_path)) throw new Error(`the recorded worktree ${b.metadata.git_worktree_path} does not exist`);
      return `${reply.status} on ${b.metadata.git_branch}, worktree ${b.metadata.git_worktree_path}; started in a normal window over the sling pipe, with the one-time "first AI session" disclosure ${acknowledged ? 'pre-acknowledged in the isolated user-data (a script cannot press its Continue)' : 'NOT pre-acknowledged'}`;
    });
    const handed = slung && (await stage('handoff', async () => {
      const b = await drive.waitFor(`${id}'s handoff`, 180000, async () => {
        const now = drive.showBeadIn(repo, env, id);
        return now.metadata?.handoff_at ? now : undefined;
      }).catch((e) => { throw new Error(`${e.message}; labels ${JSON.stringify(labels())}${tail()}`); });
      return `handoff written at ${b.metadata.handoff_at}, labels ${(b.labels ?? []).join(',')}`;
    }));
    if (handed) {
      await stage('verify', async () => {
        const b = await drive.waitFor(`${id} to reach Ready to merge`, 300000, async () => {
          const now = drive.showBeadIn(repo, env, id);
          const ls = now.labels ?? [];
          if (ls.includes('dispatch-needs-merge')) return now;
          const stuck = ls.find((l) => /^dispatch-(waiting|retry|parked)/.test(l));
          return stuck ? { giveUp: `${id} went to ${stuck} instead: ${now.metadata?.failure_reason ?? 'no failure_reason recorded'}` } : undefined;
        });
        const branch = b.metadata.git_branch;
        if (sh('git', ['ls-remote', 'origin', `refs/heads/${branch}`], { cwd: repo, env }).trim() === '') throw new Error(`Ready to merge, but ${branch} is not on origin`);
        return `Ready to merge; ${branch} pushed to origin`;
      });
    }
  } finally {
    drive.stopTree(window);
  }
  return flow;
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
  // The repo's own check, which setup records as its verify command (`node check.js`): it passes on master and on a branch
  // that adds hello.txt holding "hi", and fails if hello.txt holds anything else.
  fs.writeFileSync(path.join(repo, 'check.js'), "const fs = require('fs');\nif (!fs.existsSync('README.md')) process.exit(1);\nif (fs.existsSync('hello.txt') && fs.readFileSync('hello.txt', 'utf8').trim() !== 'hi') process.exit(1);\nconsole.log('check ok');\n");
  run('git', ['add', '-A'], repo);
  run('git', ['commit', '-m', 'first commit'], repo);
  run('git', ['remote', 'add', 'origin', origin], repo);
  run('git', ['push', '-u', 'origin', 'master'], repo);
  run('bd', ['init', '--non-interactive', '--quiet'], repo);
  // bd init commits its own files, and Merge refuses a branch built on unpushed commits (bw-kfph): push, as the user would.
  run('git', ['push', 'origin', 'master'], repo);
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
    if (!lib.onlyExtension(installed)) throw new Error(`the extensions directory holds ${JSON.stringify(installed)}, not only Beadweaver`);
    lib.setStage(report, 'install', 'ok', installed[0]);
  } catch (e) {
    lib.setStage(report, 'install', 'fail', String(e.message).split('\n').slice(0, 3).join(' | '));
    return finish();
  }

  // activate, then the flow: a window on the fresh repo with only that extension, driven by the probe. The stand-in agent
  // (agent/standin.js) is copied into the run's own folder so nothing in the fresh repo or its environment names this checkout.
  const agentDir = path.join(tmp, 'agent');
  fs.mkdirSync(agentDir, { recursive: true });
  const agent = path.join(agentDir, 'standin.js');
  fs.copyFileSync(path.join(__dirname, 'agent', 'standin.js'), agent);
  const agentLog = path.join(agentDir, 'standin.log');
  const acknowledged = acknowledgeDispatchPolicy(userDataDir);

  /** One probe window (a test host: in-memory state, no dialogs), with this run's environment and nothing else of the host's. */
  const probe = async (phase, extra = {}) => {
    const file = path.join(tmp, `probe-${phase}.json`);
    const saved = { ...process.env };
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, env, { BW_HERMETIC_RESULT: file, BW_HERMETIC_PHASE: phase, BW_HERMETIC_HOME: home, BW_HERMETIC_FORBIDDEN: ROOT, ...extra });
    let crash;
    try {
      await runTests({
        vscodeExecutablePath,
        extensionDevelopmentPath: PROBE_DIR,
        extensionTestsPath: path.join(PROBE_DIR, 'test', 'index.js'),
        launchArgs: [repo, `--extensions-dir=${extensionsDir}`, `--user-data-dir=${userDataDir}`, '--disable-workspace-trust'],
      });
    } catch (e) {
      crash = String(e.message).split('\n').slice(0, 3).join(' | ');
    } finally {
      for (const k of Object.keys(process.env)) delete process.env[k];
      Object.assign(process.env, saved);
    }
    let facts;
    try {
      facts = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      facts = undefined;
    }
    return { facts, crash };
  };

  // Phase 1 (probe): activation, setup, create-bead.
  const prepared = await probe('prepare');
  // The probe writes its facts only once activation is proven, so a result file with commands means the extension activated.
  if (!(prepared.facts && prepared.facts.commands > 0)) {
    lib.setStage(report, 'activate', 'fail', prepared.crash ?? 'the probe wrote no result');
    for (const id of lib.FLOW) lib.setStage(report, id, 'skipped', 'not reached: activate failed');
  } else {
    const f = prepared.facts;
    lib.setStage(report, 'activate', 'ok', `${f.commands} beadweaver.* commands; git status after activation: ${f.status === '' ? 'clean' : JSON.stringify(f.status)}; os.homedir() ${f.homedir}`);
    const flow = { ...f.flow };
    let crash = prepared.crash;
    if (flow.setup?.status === 'ok' && flow['create-bead']?.status === 'ok' && f.beadId) {
      // Phase 2 (a normal window, driven from outside): Sling, handoff, verify.
      Object.assign(flow, await runSession({ vscodeExecutablePath, repo, extensionsDir, userDataDir, env, id: f.beadId, agent, agentLog, scratch, acknowledged }));
      if (flow.verify?.status === 'ok') {
        // Phase 3 (probe): Merge.
        const merged = await probe('merge', { BW_HERMETIC_BEAD: f.beadId });
        Object.assign(flow, merged.facts?.flow ?? {});
        crash = merged.crash ?? crash;
      }
    }
    lib.applyFlow(report, flow, crash);
  }

  // first-run (bw-rjhq): what a real Claude Code shows on a config folder prepared as the extension prepares the confined
  // sessions' one. The functions are this checkout's compiled ones (out/), the same source the VSIX was bundled from.
  try {
    sh('npm', ['run', 'compile:tests'], { cwd: ROOT });
    const product = require(path.join(ROOT, 'out', 'dispatch', 'folderTrust.js'));
    const r = await require('./first-run.js').firstRunStage({ base: tmp, env, product });
    lib.setStage(report, 'first-run', r.status, r.note);
  } catch (e) {
    lib.setStage(report, 'first-run', 'fail', String(e.message).split('\n').slice(0, 3).join(' | '));
  }

  if (args.open && report.stages.activate.status === 'ok') {
    // The stand-in is for the automated run only: the window a person opens runs the real session.
    const settingsFile = path.join(userDataDir, 'User', 'settings.json');
    const settings = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, 'utf8')) : {};
    delete settings['beadweaver.lite.sessionCommand'];
    fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
    const cli = resolveCliPathFromVSCodeExecutablePath(vscodeExecutablePath);
    spawnSync(`"${cli}"`, [repo, `--extensions-dir=${extensionsDir}`, `--user-data-dir=${userDataDir}`, '--new-window'], { shell: process.platform === 'win32', env, cwd: repo, stdio: 'ignore' });
    console.log(`\nopened the isolated window on ${repo}\nsign-in copied into its home: ${signedIn ? 'yes' : 'no'}. Sling a bead with the real Claude Code session, wait for its handoff, then record:\n  node scripts/hermetic-run/run.js --record real-session=ok   (or =fail:<what happened>)\nthe folder ${tmp} is kept; delete it when done.`);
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

module.exports = { keepDir, parseArgs, stageHome, acknowledgeDispatchPolicy };
