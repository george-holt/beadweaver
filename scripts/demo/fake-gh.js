#!/usr/bin/env node
'use strict';

/*
 * A stand-in for GitHub, for the validation-loop demo (bw-tfwx.17): `gh` as the extension and `bw validate` call it
 * (src/dispatch/githubCi.ts ghCiHost), answering from a script instead of a real repository's Actions.
 *
 *   node fake-gh.js <gh arguments...>      what a `gh.exe` launcher (buildGhExe) runs
 *
 * BW_FAKE_GH_SCRIPT   a JSON file (validation-loop-scenario.js ghScript): the bare repository that stands for origin, and per bead
 *                     branch what the k-th commit pushed to it runs (jobs, how long each takes, which tests fail), plus main's run
 * BW_FAKE_GH_STATE    a folder it keeps the runs in (runs.json) and where its lock lives
 *
 * It starts a run for a commit the first time it sees it on origin, so a push by Beadweaver is what "triggers CI": no push,
 * no run. Jobs finish on the clock (a run is `in_progress` until its jobs' times are up), so the waiting side really polls.
 * Supports `run list [--commit s] [--limit n] --json f`, `run view <id> --json jobs`, `run view <id> --job <j> --log-failed`,
 * `run cancel <id>`, `run rerun <id> --failed`, `--version` and `auth status`. Nothing else: an unknown command fails loudly.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const MAIN_RUN_ID = 100;
const FIRST_RUN_ID = 200;

const flag = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Runs `fn` holding a lock in `dir` (mkdir is atomic): the extension and a session's `bw validate` call gh at the same time. */
function locked(dir, fn) {
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, 'lock');
  const end = Date.now() + 10_000;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch {
      if (Date.now() > end) fs.rmSync(lock, { recursive: true, force: true }); // a holder that died
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

/** The tips of the bead branches on origin: [{ branch, sha }]. */
function originBranches(origin) {
  const r = spawnSync('git', ['--git-dir', origin, 'for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads/bead'], { encoding: 'utf8' });
  if (r.status !== 0) return [];
  return r.stdout.split(/\r?\n/).filter(Boolean).map((l) => ({ branch: l.split(' ')[0], sha: l.split(' ')[1] }));
}

const iso = (ms) => new Date(ms).toISOString();

/** A run for a job list as of `now`: each job is running until its time is up, then finished with its outcome. */
function materialise(run, now) {
  const jobs = run.jobs.map((j, i) => {
    const done = run.cancelled ? true : now >= run.createdMs + j.endsMs;
    const conclusion = run.cancelled && now < run.createdMs + j.endsMs ? 'cancelled' : j.fail && j.fail.length > 0 ? 'failure' : 'success';
    return { j, id: run.id * 10 + i + 1, status: done ? 'completed' : 'in_progress', conclusion: done ? conclusion : '' };
  });
  const finished = jobs.every((x) => x.status === 'completed');
  const failed = jobs.some((x) => x.conclusion === 'failure');
  const cancelled = jobs.some((x) => x.conclusion === 'cancelled');
  return { jobs, status: finished ? 'completed' : 'in_progress', conclusion: !finished ? '' : cancelled ? 'cancelled' : failed ? 'failure' : 'success' };
}

/** Adds a run for each bead-branch commit origin has that no run is recorded for. */
function sync(script, state, now) {
  for (const { branch, sha } of originBranches(script.origin)) {
    if (state.runs.some((r) => r.branch === branch && r.sha === sha)) continue;
    const plan = script.branches[branch];
    if (!plan) continue;
    const k = state.runs.filter((r) => r.branch === branch).length;
    state.runs.push({ id: state.next++, branch, sha, createdMs: now, jobs: plan[Math.min(k, plan.length - 1)] });
  }
}

function load(env, now) {
  const script = readJson(env.BW_FAKE_GH_SCRIPT, undefined);
  if (!script) throw new Error('fake gh: BW_FAKE_GH_SCRIPT names no readable script');
  const dir = env.BW_FAKE_GH_STATE;
  if (!dir) throw new Error('fake gh: BW_FAKE_GH_STATE is not set');
  return { script, dir, file: path.join(dir, 'runs.json') };
}

function view(script, run, now) {
  const m = materialise(run, now);
  const url = `${script.repo}/actions/runs/${run.id}`;
  return {
    databaseId: run.id,
    name: script.workflow,
    workflowName: script.workflow,
    status: m.status,
    conclusion: m.conclusion,
    url,
    headBranch: run.branch,
    headSha: run.sha,
    createdAt: iso(run.createdMs),
    updatedAt: iso(now),
    jobs: m.jobs.map((x) => ({
      databaseId: x.id,
      name: x.j.name,
      status: x.status,
      conclusion: x.conclusion,
      url: `${url}/job/${x.id}`,
      startedAt: iso(run.createdMs),
      ...(x.status === 'completed' ? { completedAt: iso(Math.min(now, run.createdMs + x.j.endsMs)) } : {}),
      steps: [],
    })),
  };
}

/** The failed log of one job, in GitHub's `job<TAB>step<TAB>timestamp text` shape (the parser strips the prefix). */
function failedLog(run, job, now) {
  const at = iso(run.createdMs + job.endsMs);
  const line = (text) => `${job.name}\tRun the tests\t${at} ${text}`;
  const out = [];
  for (const f of job.fail ?? []) out.push(line(`✖ ${f.test} (3.2ms)`), line(`  ${f.error}`), line('      at Object.<anonymous> (test/run.js:14:9)'));
  out.push(line(`ℹ tests ${12 + (job.fail ?? []).length}`), line(`ℹ fail ${(job.fail ?? []).length}`));
  return out.join('\n');
}

/** Runs one gh command; returns { code, stdout, stderr }. `now` is injectable so a test can move the clock. */
function gh(args, env = process.env, now = Date.now()) {
  const [a, b] = args;
  if (a === '--version') return { code: 0, stdout: 'gh version 2.0.0 (validation-loop demo stand-in)\n', stderr: '' };
  if (a === 'auth' && b === 'status') return { code: 0, stdout: 'Logged in to github.com (validation-loop demo stand-in)\n', stderr: '' };
  if (a !== 'run') return { code: 1, stdout: '', stderr: `fake gh: ${args.join(' ')} is not something this stand-in answers\n` };
  const { script, dir, file } = load(env, now);
  return locked(dir, () => {
    const state = readJson(file, { next: FIRST_RUN_ID, runs: [] });
    if (!state.runs.some((r) => r.id === MAIN_RUN_ID)) {
      state.runs.push({ id: MAIN_RUN_ID, branch: 'main', sha: script.mainSha ?? '0'.repeat(40), createdMs: now - 3_600_000, jobs: script.main });
    }
    sync(script, state, now);
    const save = () => fs.writeFileSync(file, JSON.stringify(state, null, 2));
    const byId = (id) => state.runs.find((r) => r.id === Number(id));
    const newestFirst = [...state.runs].sort((x, y) => y.createdMs - x.createdMs || y.id - x.id);
    let result;
    if (b === 'list') {
      const commit = flag(args, '--commit');
      const limit = Number(flag(args, '--limit') ?? 20);
      const rows = newestFirst.filter((r) => !commit || r.sha === commit).slice(0, limit).map((r) => {
        const { jobs, ...row } = view(script, r, now);
        return row;
      });
      result = { code: 0, stdout: JSON.stringify(rows), stderr: '' };
    } else if (b === 'view') {
      const run = byId(args[2]);
      if (!run) result = { code: 1, stdout: '', stderr: `fake gh: no run ${args[2]}\n` };
      else if (args.includes('--log-failed')) {
        const m = materialise(run, now);
        const job = m.jobs.find((x) => x.id === Number(flag(args, '--job')));
        result = { code: 0, stdout: job ? failedLog(run, job.j, now) : '', stderr: '' };
      } else result = { code: 0, stdout: JSON.stringify({ jobs: view(script, run, now).jobs }), stderr: '' };
    } else if (b === 'cancel') {
      const run = byId(args[2]);
      if (run) run.cancelled = true;
      result = { code: run ? 0 : 1, stdout: '', stderr: run ? '' : `fake gh: no run ${args[2]}\n` };
    } else if (b === 'rerun') {
      result = { code: 0, stdout: '', stderr: '' };
    } else {
      result = { code: 1, stdout: '', stderr: `fake gh: run ${b} is not something this stand-in answers\n` };
    }
    save();
    return result;
  });
}

/**
 * `gh.exe` in `dir`: the extension runs `gh` with execFile and no shell, which on Windows finds an .exe only (a gh.cmd shim is
 * invisible to it, and the machine's real gh would answer instead). A one-screen C# launcher, built with the .NET Framework's own
 * csc.exe (as the Stealth demo does), runs `node fake-gh.js <args>` and passes its output and exit code through. Elsewhere a
 * `gh` shell script does the same.
 */
function buildGhExe(dir) {
  const shim = path.join(__dirname, 'fake-gh.js');
  if (process.platform !== 'win32') {
    const file = path.join(dir, 'gh');
    fs.writeFileSync(file, `#!/bin/sh\nexec node "${shim}" "$@"\n`, { mode: 0o755 });
    return file;
  }
  const src = path.join(dir, 'gh-launcher.cs');
  fs.writeFileSync(
    src,
    `using System; using System.Diagnostics; using System.Text;
class Gh { static int Main(string[] a) {
  var sb = new StringBuilder("\\"" + @"${shim}" + "\\"");
  foreach (var x in a) sb.Append(" \\"" + x.Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"") + "\\"");
  var psi = new ProcessStartInfo("node", sb.ToString()) { UseShellExecute = false };
  var p = Process.Start(psi);
  p.WaitForExit(); return p.ExitCode; } }
`,
  );
  const csc = path.join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  require('node:child_process').execFileSync(csc, ['/nologo', '/target:exe', `/out:${path.join(dir, 'gh.exe')}`, src]);
  return path.join(dir, 'gh.exe');
}

if (require.main === module) {
  try {
    const r = gh(process.argv.slice(2));
    process.stdout.write(r.stdout.endsWith('\n') || r.stdout === '' ? r.stdout : `${r.stdout}\n`);
    process.stderr.write(r.stderr);
    process.exitCode = r.code;
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { gh, buildGhExe, materialise, originBranches, MAIN_RUN_ID, FIRST_RUN_ID };
