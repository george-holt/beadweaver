#!/usr/bin/env node
'use strict';

/*
 * The delivery-metrics demo (bw-jqem, epic bw-zttx; first written for bw-mqwq's status bar item).
 *
 *   npm run demo:metrics
 *
 * Real data, written nowhere real. The report (scripts/metrics/report.js -- the default report, --dora and
 * --disk) runs against the live bead store of this repo's main checkout, which it only reads (`bd list`,
 * `bd comments`), with BEADWEAVER_HOME pointed at a scratch directory, so the breaches, frozen weeks and
 * snapshots it writes land there and never in the real ~/.beadweaver (docs/testing.md). The real deploy
 * log, if there is one, is copied into that scratch home first. Then:
 *   - the SessionStart hook (scripts/metrics/session-alert.js, the command .claude/settings.json runs at
 *     every Claude session start) prints what a session starting now would show;
 *   - a real VS Code Extension Development Host window (vscode-extension-tester) opens on a fresh basic
 *     bw-demo with that scratch home, and scripts/demo/capture-metrics-status.ts screenshots the status bar
 *     item, its tooltip and each report section.
 * Writes docs/demos/bw-jqem/: report/*.txt (what the report printed), screenshots/, walkthrough.md.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createDemoRun, parseRunArgs } = require('../demo-workspace.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { resolveScreenEnv } = require('./screen-helper.js');

const ROOT = path.resolve(__dirname, '..', '..');
const REPORT_JS = path.join(ROOT, 'scripts', 'metrics', 'report.js');
const SESSION_ALERT_JS = path.join(ROOT, 'scripts', 'metrics', 'session-alert.js');

/** The main checkout's root -- the one with the live bead store -- even when run from a bead worktree. */
function mainRepoRoot() {
  const r = spawnSync('git', ['-C', ROOT, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git rev-parse --git-common-dir failed: ${(r.stderr || '').trim()}`);
  return path.dirname(r.stdout.trim());
}

/** Runs a node script with `env`, returning its stdout; throws with its stderr on a non-zero exit. */
function node(script, args, env) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`${path.basename(script)} ${args.join(' ')} exited ${r.status}: ${(r.stderr || '').trim()}`);
  return r.stdout;
}

/**
 * The default report's stdout, split at the lines report.js itself prints between its parts: the alerts
 * section, then `<repo>` and the weekly table (ending in "experience rating"), then `<repo> -- flow metrics`.
 */
function splitReport(text, repo) {
  const lines = text.split(/\r?\n/);
  const head = path.resolve(repo);
  const tableAt = lines.indexOf(head);
  const flowAt = lines.indexOf(`${head} -- flow metrics`);
  const ratingAt = lines.indexOf('experience rating', tableAt);
  if (tableAt < 0 || flowAt < 0 || ratingAt < 0) throw new Error('report.js output no longer has the parts this demo splits it at');
  const join = (a, b) => lines.slice(a, b).join('\n').trim() + '\n';
  return { alerts: join(0, tableAt), weekly: join(tableAt + 1, ratingAt), rating: join(ratingAt, flowAt), flow: join(flowAt + 1, lines.length) };
}

/**
 * The frame rows (blank-line-separated blocks, each headed `label: value (n=..., <window>)`) of the most
 * recent ISO week in `text`: flow rows print oldest week first, so the latest is otherwise off-screen.
 */
function latestWeekBlocks(text) {
  const blocks = text.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const weekOf = (b) => (/(\d{4}-W\d{2})\)/.exec(b.split('\n')[0]) || [])[1];
  const latest = blocks.map(weekOf).filter(Boolean).sort().pop();
  return latest ? { week: latest, text: blocks.filter((b) => weekOf(b) === latest).join('\n\n') + '\n' } : null;
}

/** A report section file: a heading saying what the developer is looking at and the command that printed it. */
const section = (title, command, body) => `# ${title}\n# printed by: ${command}\n\n${body}`;

function readBreaches(home) {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, 'metrics', 'breaches.json'), 'utf8'));
  } catch {
    return { as_of: null, breaches: [] };
  }
}

function walkthrough({ repo, asOf, breaches, sessionLines, deployLog }) {
  const shot = (name, alt) => `![${alt}](screenshots/${name}.png)`;
  const breachList = breaches.length ? breaches.map((b) => `- \`${b.metric}\`: ${b.value} (threshold ${typeof b.threshold.min === 'number' ? `>= ${b.threshold.min}` : `<= ${b.threshold.max}`})`).join('\n') : '- (none -- every configured threshold held on this run)';
  return `# Demo: where delivery is slow or breaking, and a regression that reaches you unprompted (bw-jqem)

Reproduce: \`npm run demo:metrics\` (generated ${asOf || 'without a breaches file'}).

**The problem (bw-zttx):** the developer running Beadweaver cannot tell where delivery is slow or
breaking, and nothing warns when the process regresses.

**Real data.** Every number below is computed from this repo's live bead store (\`${repo}\`, read
only), its Claude transcripts and ${deployLog ? 'the real deploy log' : 'no deploy log (none on this machine)'} --
nothing is seeded. The report writes its breaches and frozen weeks into a scratch \`BEADWEAVER_HOME\`,
not the real \`~/.beadweaver\`, and VS Code opens on a throwaway bw-demo workspace pointed at that
scratch home (docs/testing.md). One consequence: the disk report's \`~/.beadweaver\` rows measure
the scratch home, not the real one; free space and leaked worktrees are measured on the real repo.

## 1. A regression reaches you without being asked for

Thresholds are checked in (\`scripts/metrics/thresholds.json\`, each with its reason). This run found:

${breachList}

**At Claude session start.** \`.claude/settings.json\` runs \`scripts/metrics/session-alert.js\` as a
SessionStart hook, so every Claude session in this repo opens with the active breaches and their age,
before anyone asks for a report. What a session starting now prints
([report/session-start.txt](report/session-start.txt)):

\`\`\`
${sessionLines.trim() || '(nothing: no active breach)'}
\`\`\`

${shot('02-session-start-breach', 'Session start output showing the breaches')}

**In the status bar.** VS Code shows \`N metric alerts\` whenever the breaches file lists any (and its age
once it is a day old); hovering lists each breach, and clicking runs the report on the workspace's repo
(\`npm run metrics -- "<repo>"\`; the click used to run bare \`npm run metrics\`, which only printed usage --
fixed in this bead).

${shot('01-status-bar-metric-alerts', 'Status bar: metric alerts item')}

Close-up of the item (bottom-left of the window above):

${shot('01a-status-bar-closeup', 'Status bar item close-up')}

Its tooltip (not captured here: extest's pointer moves do not raise VS Code's status bar hover; the text is
\`metricsStatusTooltip\` in src/views/metricsStatus.ts) reads, for this run:

\`\`\`
${breaches.map((b) => `${b.metric}: ${b.value} (threshold ${typeof b.threshold.min === 'number' ? `>= ${b.threshold.min}` : `<= ${b.threshold.max}`})`).join('\n')}

Click to run npm run metrics.
\`\`\`

## 2. Where delivery is slow or breaking

Every metric is printed with its definition and its gaps beside the value -- what it could not measure
is said, never silently counted as zero.

**Alerts first** ([report/alerts.txt](report/alerts.txt)): breaches, then gaps, then passes.

${shot('03-report-alerts', 'Report: alerts')}

**How long merged changes waited before they ran, what failed and how fast it was restored**
([report/dora.txt](report/dora.txt)): deploy frequency, lead time for changes (merge to the deploy that
carried it), change failure rate and time to restore.

${shot('04-report-waited-failed-restored', 'Report: DORA metrics')}

**Where beads queued** ([report/flow-latest.txt](report/flow-latest.txt) is the latest week, shown
below; [report/flow.txt](report/flow.txt) has every week): cycle time, claim to first commit,
throughput, rework, wait at Ready to merge, WIP, merged-not-deployed, flow efficiency and parked time by
reason.

${shot('05-report-where-beads-queued', 'Report: flow metrics')}

**How the work felt** ([report/rating.txt](report/rating.txt)): the optional 1-5 rating and note given at
Merge, per week, with unrated merges counted as a gap.

${shot('06-report-how-the-work-felt', 'Report: experience rating')}

**Disk** ([report/disk.txt](report/disk.txt)): free space and leaked worktrees, the other alerting family.

${shot('07-report-disk', 'Report: disk')}

The full weekly agent table (landed, touches, stalls, land rate, hours to ready and closed, per week and
path) is in [report/weekly.txt](report/weekly.txt).
`;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'bw-jqem');
  const repo = mainRepoRoot();

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(out, 'report'), { recursive: true });

  const run = await createDemoRun({ demo: args.demo, scenario: 'basic', keep: args.keep, label: 'demo:metrics' });
  const scratch = path.dirname(run.storage);
  const home = path.join(scratch, 'bw-home');
  fs.mkdirSync(path.join(home, 'metrics'), { recursive: true });
  const realDeployLog = path.join(os.homedir(), '.beadweaver', 'deploys.jsonl');
  const deployLog = fs.existsSync(realDeployLog);
  if (deployLog) fs.copyFileSync(realDeployLog, path.join(home, 'deploys.jsonl'));
  const env = { ...process.env, BEADWEAVER_HOME: home };

  let failed = null;
  try {
    console.log(`Running the metrics report on ${repo} (read only; writes go to ${home})...`);
    const parts = splitReport(node(REPORT_JS, [repo], env), repo);
    const r = path.join(out, 'report');
    fs.writeFileSync(path.join(r, 'alerts.txt'), section('Alerts: breaches first, then gaps, then passes', `npm run metrics -- ${repo}`, parts.alerts));
    fs.writeFileSync(path.join(r, 'weekly.txt'), section('AI-agent and manual beads, per week and path', `npm run metrics -- ${repo}`, parts.weekly));
    fs.writeFileSync(path.join(r, 'rating.txt'), section('How the work felt: the experience rating given at Merge', `npm run metrics -- ${repo}`, parts.rating));
    fs.writeFileSync(path.join(r, 'flow.txt'), section('Where beads queued: flow metrics, each with its gaps', `npm run metrics -- ${repo}`, parts.flow));
    const latest = latestWeekBlocks(parts.flow);
    if (latest) fs.writeFileSync(path.join(r, 'flow-latest.txt'), section(`Where beads queued, ${latest.week} (the latest week; every week is in flow.txt)`, `npm run metrics -- ${repo}`, latest.text));
    const doraArgs = ['--dora', repo, path.join(home, 'deploys.jsonl')];
    fs.writeFileSync(path.join(r, 'dora.txt'), section('How long merged changes waited, what failed and how fast it was restored', `npm run metrics -- --dora ${repo}`, node(REPORT_JS, doraArgs, env)));
    fs.writeFileSync(path.join(r, 'disk.txt'), section('Disk: free space and leaked worktrees', `npm run metrics -- --disk ${repo}`, node(REPORT_JS, ['--disk', repo], env)));

    const sessionLines = node(SESSION_ALERT_JS, [], env);
    fs.writeFileSync(path.join(r, 'session-start.txt'), section('What a Claude session starting now prints (SessionStart hook)', 'node scripts/metrics/session-alert.js', sessionLines || '(nothing: no active breach)\n'));
    const { as_of: asOf, breaches } = readBreaches(home);
    fs.writeFileSync(path.join(out, 'walkthrough.md'), walkthrough({ repo, asOf, breaches, sessionLines, deployLog }));
    console.log(`${breaches.length} breach(es) as of ${asOf}`);

    ensureTemplate();
    const TEMPLATE = path.join(os.tmpdir(), 'bw-extest-template');
    fs.rmSync(run.storage, { recursive: true, force: true });
    fs.cpSync(TEMPLATE, run.storage, { recursive: true });
    extest(
      [
        'setup-and-run', 'out/demo/capture-metrics-status.js',
        '--storage', run.storage,
        '--extensions_dir', extensionsDirOf(run),
        '--mocha_config', 'scripts/demo/.mocharc.js',
        '--code_settings', 'scripts/demo/code-settings.json',
        '--open_resource', run.demo,
        '--package_options', JSON.stringify({ packagePath: path.join(scratch, 'beadweaver.vsix').replace(/\\/g, '/') }),
      ],
      {
        ...env,
        BW_DEMO_PATH: run.demo,
        BW_DEMO_OUT: out,
        BW_DEMO_STORAGE: run.storage,
        // BEADWEAVER_HOME (in env) is read by the extension host's metrics-status poll (src/extension.ts,
        // src/views/metricsStatus.ts), so it finds this run's breaches.json rather than the real ~/.beadweaver.
        ...resolveScreenEnv(),
      },
    );
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
  }
  if (failed) throw failed;
  console.log(`Metrics demo written to ${path.relative(ROOT, out)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Metrics demo failed:', err);
    process.exit(1);
  });
}

module.exports = { splitReport, latestWeekBlocks };
