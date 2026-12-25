#!/usr/bin/env node
'use strict';

/*
 * The scheduled check, from the user's point of view (bw-jxjg.4, epic bw-jxjg).
 *
 *   npm run demo:scheduled-check      (compiles first; --out <dir> sets the output, default docs/demos/bw-jxjg.4)
 *
 * Three beads land on a throwaway git repo's main close together, the middle one breaking a test. The real FullPass
 * (src/dispatch/fullPass.ts) is driven through them: it starts on the first, stops and restarts on the second and the
 * third, and reports once for all three, with the bisect naming the bead that broke the test. Nothing here touches
 * bw-demo, a real repo, ~/.claude or the live bead store (docs/testing.md): the repo and the bead store are in memory or
 * under the OS temp directory. No timer starts a run: each tick is called at the moment a bead lands.
 *
 * Writes <out>/walkthrough.md and <out>/runs.jsonl (the run log lines the scheduled check wrote, one per run).
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT_JS = path.join(ROOT, 'out');
const TITLE = 'the feature file must be sound';

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function parseArgs(argv) {
  const i = argv.indexOf('--out');
  return { out: i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : path.join(ROOT, 'docs', 'demos', 'bw-jxjg.4') };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const { out } = parseArgs(process.argv.slice(2));
  const { FullPass, knownFailureTitles } = require(path.join(OUT_JS, 'dispatch', 'fullPass.js'));
  const { fileRedMain } = require(path.join(OUT_JS, 'dispatch', 'intervalChecks.js'));
  const { gitCommits, locateCulprits } = require(path.join(OUT_JS, 'dispatch', 'culprit.js'));
  const { appendStoppedRun } = require(path.join(OUT_JS, 'dispatch', 'testRuns.js'));
  const { META_RED_TEST } = require(path.join(OUT_JS, 'dispatch', 'intervalChecks.js'));
  const { META_CULPRIT_BEAD, META_CULPRIT_COMMIT, META_MERGED_COMMIT } = require(path.join(OUT_JS, 'dispatch', 'conventions.js'));
  const { MemoryBackend } = require(path.join(OUT_JS, 'test', 'fakes', 'memoryBackend.js'));
  const testLog = require(path.join(ROOT, 'scripts', 'test-log.js'));

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const logFile = path.join(out, 'runs.jsonl');
  const root = tempWorkspace('bw-scheduled-check-demo-');

  try {
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.name', 'Demo');
    git(root, 'config', 'user.email', 'demo@example.com');
    git(root, 'config', 'commit.gpgsign', 'false');
    const land = (file, content, message) => {
      fs.writeFileSync(path.join(root, file), content);
      git(root, 'add', file);
      git(root, 'commit', '-q', '-m', message);
      return git(root, 'rev-parse', 'HEAD');
    };
    const short = (sha) => sha.slice(0, 7);
    const mergeCount = async (since, sha) => (since ? Number(git(root, 'rev-list', '--count', '--first-parent', `${since}..${sha}`)) : 1);
    const issue = (id, merged) => ({ id, title: id, status: 'closed', priority: 2, issueType: 'task', labels: [], dependencies: [], metadata: { [META_MERGED_COMMIT]: merged } });
    const beadOf = new Map();
    const names = (sha) => beadOf.get(sha) ?? short(sha);

    const events = [];
    const say = (text) => events.push(text);

    const base = land('feature.txt', 'sound', 'base');
    const backend = new MemoryBackend([]);
    const runAt = async (sha) => {
      const sound = git(root, 'show', `${sha}:feature.txt`) === 'sound';
      return { failingTests: sound ? [] : [TITLE], failedCommands: [] };
    };
    let state = { lastRunSha: base, lastGreenSha: base };
    const category = { name: 'unit', commands: ['npm test'] };
    const reports = [];
    const runs = [];
    let final = '';
    let startedAt = 0;
    let clock = 0;

    const pass = new FullPass({
      categories: () => [category],
      mainTip: async () => git(root, 'rev-parse', 'main'),
      // A run on a tip that is not the final one waits to be stopped, as a run does while a bead lands; the last one finishes.
      run: async (sha, _c, signal) => {
        startedAt = clock;
        const n = runs.length + 1;
        runs.push({ n, sha, state: 'running' });
        say(`Run ${n} STARTS on ${names(sha)} (${short(sha)}), covering ${await mergeCount(state.lastGreenSha, sha)} bead(s) since the last green check (${short(base)}).`);
        if (sha !== final) {
          await new Promise((r) => signal.addEventListener('abort', () => r(), { once: true }));
          runs[n - 1].state = 'stopped';
          await appendStoppedRun({ source: 'scheduled-check', commands: category.commands, durationMs: 1 }, { cwd: root, logFile });
          say(`Run ${n} STOPPED: another bead landed while it covered fewer than 5 beads. Its processes are killed, nothing is filed, the run log shows it as stopped.`);
        } else {
          await sleep(20);
        }
        const result = await runAt(sha);
        if (!signal.aborted) {
          runs[n - 1].state = result.failingTests.length ? 'failed' : 'passed';
          testLog.appendRun(
            { tier: 'pass', command: category.commands.join(' && '), passed: result.failingTests.length ? 0 : 1, failed: result.failingTests.length, skipped: 0, failingTests: result.failingTests, durationMs: 20, tag: { source: 'scheduled-check', beads: [] } },
            { cwd: root, logFile, quarantine: [] },
          );
          say(`Run ${n} FINISHES on ${names(sha)}: ${result.failingTests.length ? `FAILED "${result.failingTests.join('", "')}"` : 'passed'}.`);
        }
        return result;
      },
      groupSize: () => 5,
      mergeCount,
      known: () => knownFailureTitles(backend),
      fileNew: async (c, titles, sha, since) => {
        reports.push({ titles: [...titles], sha, since });
        await fileRedMain(backend, titles, sha, since, c.name);
        await locateCulprits(backend, { commits: gitCommits(root), run: (s) => runAt(s) }, c.commands, titles);
      },
      state: { get: async () => state, set: async (s) => void (state = s) },
      now: () => clock,
    });

    // The three beads land; each landing calls the pass at that moment (in the extension, its once-a-minute poll sees the
    // new tip). Nothing here waits for an interval, so no run starts on a timer.
    const lands = [
      ['bw-one', 'one.txt', '1', 'merge one (bw-one)'],
      ['bw-two', 'feature.txt', 'broken', 'merge two (bw-two), breaks the feature test'],
      ['bw-three', 'three.txt', '3', 'merge three (bw-three)'],
    ];
    say(`Last green check: ${short(base)} (before any of the three beads).`);
    let first;
    for (let i = 0; i < lands.length; i++) {
      const [id, file, content, message] = lands[i];
      clock += 1;
      const sha = land(file, content, message);
      beadOf.set(sha, id);
      backend.seed(issue(id, sha));
      if (i === lands.length - 1) {
        final = sha;
      }
      say(`${id} LANDS on main (${short(sha)}).`);
      if (i === 0) {
        first = pass.tick();
        await sleep(50);
      } else {
        const tick = await pass.tick();
        say(`Tick after ${id} landed: ${tick.kind}.`);
        await sleep(50);
      }
    }
    const done = await first;

    const red = (await backend.list()).find((b) => b.metadata?.[META_RED_TEST] === TITLE);
    const culpritBead = red?.metadata?.[META_CULPRIT_BEAD];
    const culpritCommit = red?.metadata?.[META_CULPRIT_COMMIT];
    const covered = [...beadOf.values()];
    const stoppedRuns = runs.filter((r) => r.state === 'stopped').length;
    const finishedRuns = runs.filter((r) => r.state !== 'stopped' && r.state !== 'running');

    const problems = [];
    if (done.kind !== 'done') problems.push(`the pass ended ${done.kind}, not done`);
    else if (done.sha !== final || done.since !== base) problems.push('the group is not every merge since the last green check');
    if (reports.length !== 1) problems.push(`reported ${reports.length} times, not once`);
    if (runs.length !== 3 || stoppedRuns !== 2 || finishedRuns.length !== 1) problems.push(`runs: ${runs.map((r) => r.state).join(', ')} (want stopped, stopped, failed)`);
    if (culpritBead !== 'bw-two') problems.push(`the culprit is ${culpritBead}, not bw-two`);
    if (problems.length > 0) {
      throw new Error(`the walkthrough did not play as designed: ${problems.join('; ')}`);
    }

    const logLines = fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const md = [
      '# Scheduled check: three beads land, one check covers them all (bw-jxjg.4)',
      '',
      'A seeded walkthrough on a throwaway git repo (never bw-demo, a real repo or the live bead store). It drives the same',
      '`FullPass` the extension runs (`src/dispatch/fullPass.ts`). **No run here starts on a timer**: each is started or',
      'restarted by a bead landing on `main`.',
      '',
      '## What happened',
      '',
      ...events.map((e, i) => `${i + 1}. ${e}`),
      `${events.length + 1}. ONE report for the whole group: "${TITLE}" is failing, covering ${covered.join(', ')} (${short(done.since)}..${short(done.sha)}). The bisect over those merges names **${culpritBead}** (commit ${short(culpritCommit)}) as the bead that broke it.`,
      '',
      '## Result',
      '',
      '| | |',
      '|---|---|',
      `| Beads that landed | ${covered.join(', ')} |`,
      `| Runs started | ${runs.length} (${stoppedRuns} stopped for a landing bead, ${finishedRuns.length} finished) |`,
      `| Runs started by a timer | 0 |`,
      `| Reports | ${reports.length}, covering all ${covered.length} beads |`,
      `| Bead that broke the test | ${culpritBead} |`,
      '',
      '## Run log',
      '',
      `\`runs.jsonl\` beside this file has ${logLines.length} lines: ${logLines.map((l) => (l.stopped ? 'stopped' : l.failed > 0 ? 'failed' : 'passed')).join(', ')}. A stopped line has zero passed and zero failed.`,
      '',
      'Regenerate with `npm run demo:scheduled-check`.',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(out, 'walkthrough.md'), md);
    console.log(`Scheduled check demo written to ${path.relative(ROOT, out)}`);
  } finally {
    removeTempWorkspace(root);
  }
}

main().catch((err) => {
  console.error('Scheduled check demo failed:', err);
  process.exit(1);
});
