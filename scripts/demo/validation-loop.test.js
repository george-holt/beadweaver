'use strict';

/*
 * The validation-loop demo (bw-tfwx.17) runs against a stand-in for GitHub and a scratch workspace, never the real repo or store
 * (criterion 4); and the stand-in says what the demo's three beads need it to say. Run: node --test scripts/demo/validation-loop.test.js
 */

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { gh } = require('./fake-gh.js');
const scenario = require('./validation-loop-scenario.js');
const { takeScenario } = require('./capture-scenarios.js');
const { addOrigin, standIn, projectSettings } = require('./run-validation-loop-demo.js');
const { validateArgs } = require('./validation-loop-session.js');

const ROOT = path.resolve(__dirname, '..', '..');

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/** A scratch "project" with a bare origin, the stand-in GitHub's env, and a way to push a bead branch commit. */
function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-vl-test-'));
  const demo = path.join(root, 'project');
  fs.mkdirSync(demo);
  git(demo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(demo, 'README.md'), '# project\n');
  git(demo, 'add', '-A');
  git(demo, 'commit', '-q', '-m', 'init');
  const side = standIn({ demo, root, logDir: path.join(root, 'sessions') });
  const env = { ...process.env, ...side.env };
  const push = (id, content) => {
    // a bead branch is append-only: the first push cuts it from main, later ones add a commit
    const exists = spawnSync('git', ['rev-parse', '--verify', '-q', `bead/${id}`], { cwd: demo }).status === 0;
    git(demo, 'checkout', '-q', ...(exists ? [`bead/${id}`] : ['-b', `bead/${id}`, 'main']));
    fs.writeFileSync(path.join(demo, `${id}.txt`), content);
    git(demo, 'add', '-A');
    git(demo, 'commit', '-q', '-m', content);
    git(demo, 'push', '-q', 'origin', `bead/${id}`);
    return git(demo, 'rev-parse', 'HEAD');
  };
  return { root, demo, side, env, push, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const runs = (w, now, ...extra) => JSON.parse(gh(['run', 'list', '--limit', '20', ...extra, '--json', 'databaseId,name,status,conclusion,headBranch,headSha,url'], w.env, now).stdout);
const jobsOf = (w, id, now) => JSON.parse(gh(['run', 'view', String(id), '--json', 'jobs'], w.env, now).stdout).jobs;

test('criterion 4: the stand-in side lives in the scratch folder: a local bare origin, a scratch state, no real GitHub', () => {
  const w = world();
  try {
    assert.ok(w.side.origin.startsWith(w.root), `origin ${w.side.origin} is not under the scratch folder`);
    assert.strictEqual(git(w.demo, 'remote', 'get-url', 'origin'), w.side.origin);
    assert.ok(!/github\.com/.test(w.side.origin));
    for (const dir of [w.side.stateDir, w.side.shims, w.side.script]) assert.ok(dir.startsWith(w.root), `${dir} is outside the scratch folder`);
    assert.ok(fs.existsSync(path.join(w.side.shims, process.platform === 'win32' ? 'gh.exe' : 'gh')), 'the gh stand-in is in the PATH folder');
    assert.ok(fs.existsSync(path.join(w.side.shims, 'claude.cmd')), 'the scripted claude is in the PATH folder');
    // The repository the demo reads is never this one: the bare origin is not the Beadweaver checkout.
    assert.notStrictEqual(path.resolve(w.side.origin), ROOT);
    assert.strictEqual(w.side.env.BW_FAKE_VALIDATION_LOOP, 'demo-vl-windows,demo-vl-inherited,demo-vl-stuck');
  } finally {
    w.cleanup();
  }
});

test('criterion 4: the runner makes its own BEADWEAVER_HOME and writes the settings only there; the capture scenario names the runner', () => {
  const src = fs.readFileSync(path.join(__dirname, 'run-validation-loop-demo.js'), 'utf8');
  assert.match(src, /process\.env\.BEADWEAVER_HOME = home/);
  assert.match(src, /const home = path\.join\(root, 'beadweaver-home'\)/);
  assert.doesNotMatch(src, /os\.homedir|\.beadweaver['"]/);
  const { scenario: s } = takeScenario(['validation-loop']);
  assert.strictEqual(s.runner, 'scripts/demo/run-validation-loop-demo.js');
  assert.deepStrictEqual(s.prepare, ['compile', 'compile:tests']);
  const settings = projectSettings();
  const named = settings.validations.find((v) => v.name === 'windows-ci');
  assert.strictEqual(named.runsOn, 'githubCi');
  assert.strictEqual(named.agentMayRequest, true, 'an agent may ask for it');
  assert.strictEqual(named.trigger, 'event', 'and the merge gate requires it');
});

test('GitHub starts no run until a bead branch reaches origin; a push starts one, jobs finish on the clock, red job is Windows', () => {
  const w = world();
  try {
    const t0 = 1_800_000_000_000;
    assert.deepStrictEqual(runs(w, t0).map((r) => r.headBranch), ['main'], 'only main has a run before any push');
    const sha = w.push('demo-vl-windows', 'first try');
    const listed = runs(w, t0, '--commit', sha);
    assert.strictEqual(listed.length, 1);
    assert.strictEqual(listed[0].status, 'in_progress');
    const id = listed[0].databaseId;
    const early = Object.fromEntries(jobsOf(w, id, t0 + 6000).map((j) => [j.name, j.status]));
    assert.deepStrictEqual(early, { linux: 'completed', windows: 'in_progress' }, 'Linux is done before Windows');
    const late = jobsOf(w, id, t0 + 20_000);
    assert.deepStrictEqual(late.map((j) => `${j.name}:${j.conclusion}`), ['linux:success', 'windows:failure']);
    const log = gh(['run', 'view', String(id), '--job', String(late[1].databaseId), '--log-failed'], w.env, t0 + 20_000).stdout;
    assert.match(log, /✖ config-path: reads a drive-letter path/);
  } finally {
    w.cleanup();
  }
});

test('the second commit of vl-windows runs green; main stays red on its one old test', () => {
  const w = world();
  try {
    const t0 = 1_800_000_000_000;
    runs(w, t0);
    w.push('demo-vl-windows', 'first try');
    runs(w, t0);
    const second = w.push('demo-vl-windows', 'the fix');
    const mine = runs(w, t0 + 1000, '--commit', second)[0];
    assert.deepStrictEqual(jobsOf(w, mine.databaseId, t0 + 30_000).map((j) => j.conclusion), ['success', 'success']);
    const main = runs(w, t0 + 30_000).find((r) => r.headBranch === 'main');
    assert.strictEqual(main.conclusion, 'failure');
    const mainJobs = jobsOf(w, main.databaseId, t0 + 30_000);
    const windows = mainJobs.find((j) => j.name === 'windows');
    const log = gh(['run', 'view', String(main.databaseId), '--job', String(windows.databaseId), '--log-failed'], w.env, t0 + 30_000).stdout;
    assert.ok(log.includes(scenario.RED_ON_MAIN.test), 'main is red on the test vl-inherited also fails');
  } finally {
    w.cleanup();
  }
});

test('cancelling a run stops its unfinished jobs, and gh answers only what the demo uses', () => {
  const w = world();
  try {
    const t0 = 1_800_000_000_000;
    runs(w, t0);
    const sha = w.push('demo-vl-stuck', 'try');
    const id = runs(w, t0, '--commit', sha)[0].databaseId;
    assert.strictEqual(gh(['run', 'cancel', String(id)], w.env, t0 + 1000).code, 0);
    assert.strictEqual(runs(w, t0 + 2000, '--commit', sha)[0].conclusion, 'cancelled');
    assert.notStrictEqual(gh(['pr', 'list'], w.env, t0).code, 0, 'an unknown command fails loudly');
    assert.strictEqual(gh(['auth', 'status'], w.env, t0).code, 0);
  } finally {
    w.cleanup();
  }
});

test('the three beads are told apart by what GitHub shows: a Windows-only red then green, only main\'s red test, the same cause every time', () => {
  const [windows, inherited, stuck] = scenario.BEADS;
  assert.strictEqual(windows.runs.length, 2);
  assert.deepStrictEqual(windows.runs[0].find((j) => j.name === 'windows').fail.length, 1);
  assert.strictEqual(windows.runs[0].find((j) => j.name === 'linux').fail, undefined, 'red on another operating system only');
  assert.strictEqual(windows.runs[1].find((j) => j.fail), undefined);
  assert.strictEqual(windows.asks, true);
  assert.strictEqual(inherited.asks, false, 'verify, not the agent, runs it: the session is never involved');
  assert.deepStrictEqual(inherited.runs[0].find((j) => j.name === 'windows').fail, [scenario.RED_ON_MAIN]);
  assert.strictEqual(stuck.runs.length, 1, 'every commit of the stuck bead repeats the same failure');
  assert.ok(stuck.attempts.length >= 3, 'the third request is the one the loop refuses');
  assert.ok(stuck.attempts.slice(1).every((a) => a.cause), 'each ask after a failure says what the cause was');
  assert.ok(scenario.LOOP.stopOn.includes('repeated-cause'));
});

test('a session asks again with a cause and a category, never without', () => {
  const [windows] = scenario.BEADS;
  assert.ok(!validateArgs(windows, 0).includes('--cause'));
  const again = validateArgs(windows, 1);
  assert.ok(again.includes('--cause') && again.includes('--category'));
  assert.ok(again.includes('windows-ci'));
});

test('addOrigin replaces any origin with a local bare one and pushes main', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-vl-origin-'));
  try {
    const demo = path.join(root, 'p');
    fs.mkdirSync(demo);
    git(demo, 'init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(demo, 'a'), 'a');
    git(demo, 'add', '-A');
    git(demo, 'commit', '-q', '-m', 'a');
    git(demo, 'remote', 'add', 'origin', 'https://github.com/someone/real-repo.git');
    const origin = addOrigin(demo, root);
    assert.strictEqual(git(demo, 'remote', 'get-url', 'origin'), origin);
    assert.strictEqual(git(origin, 'rev-parse', 'main'), git(demo, 'rev-parse', 'main'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
