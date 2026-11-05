#!/usr/bin/env node
'use strict';

/*
 * The action-latency demo (bw-pjwd.9, epic bw-pjwd).
 *
 *   npm run demo:latency       (compiles first; --out <dir> sets the output, default docs/demos/bw-pjwd)
 *
 * A real VS Code window (src/test/demo/latency.demo.ts) clicks Merge... and slings a bead on a fixture store, with the Issues list
 * deliberately slowed by a fixture delay; every latency sample goes to a scratch BEADWEAVER_HOME (never ~/.beadweaver,
 * docs/testing.md). Then `node scripts/metrics/report.js --latency` prints the latency section of `npm run metrics` for that
 * home and writes the breach into its breaches.json, and a second window opened on that home shows the status bar item.
 * Writes docs/demos/bw-pjwd/: screenshots/, sling.gif, report/latency.txt, samples.json, README.md.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');

const ROOT = path.resolve(__dirname, '..', '..');
const REPORT_JS = path.join(ROOT, 'scripts', 'metrics', 'report.js');

/** The slowest view the report names, e.g. `issuesList`, from its "slowest view (most often)" line. */
function slowestViewOf(text) {
  const m = /slowest view \(most often\): (\w+)/.exec(text);
  return m ? m[1] : null;
}

/** The breach lines of the report (alerts.js prints them first-class), for the README. */
function breachLines(text) {
  return text.split(/\r?\n/).filter((l) => /BREACH/i.test(l));
}

function readme({ report, breaches, slowest, samples, asOf }) {
  const ms = (n) => (typeof n === 'number' ? String(Math.round(n)) : '-');
  const rows = samples
    .map((s, i) => `| ${i + 1} | ${s.action.replace('beadweaver.', '')} | ${s.class} | ${ms(s.marks?.perceived?.shownMs)} | ${ms(s.marks?.actual?.shownMs)} | ${s.slowestView ?? '-'} |`)
    .join('\n');
  const sling = samples.find((s) => s.action === 'beadweaver.launchBead');
  const viewRows = (sling?.views || []).map((v) => `| ${v.view}${v.proxy ? ' (tree row fetch, a proxy)' : ''} | ${ms(v.perceivedMs)} | ${ms(v.actualMs)} |`).join('\n');
  return `# Demo: after you click, how long until you could act, and which view kept you waiting (bw-pjwd.9)

Reproduce: \`npm run demo:latency\` (generated ${asOf}).

**The problem (epic bw-pjwd):** after clicking Merge... or Sling, the developer could not tell how long it was until they
could take their next step, nor which view was the one still catching up.

**What this run is.** A real VS Code window on a *fixture* store (no real \`bd\`, so the absolute times say nothing about a
real machine). The real Merge... command opens the real decision form; the real Sling command updates the real Dispatch
panel, strip, Issues list and the two sidebar trees. One view, the **Issues list**, is deliberately slowed by a fixture
delay of 1600 ms so the demo has something to find. Latency samples went to a scratch \`BEADWEAVER_HOME\`, not the real one.

## 1. Merge...: the decision form

Clicking Merge... opens the decision form; the clock runs from the click to the first frame showing the bead's real content.

![The decision form after Merge...](screenshots/01-merge-decision-form.png)

## 2. Sling: the views update at different times

Before the click, the Dispatch panel (left) and the Issues list (right) both show the bead as ready:

![Before the sling](screenshots/02-sling-before.png)

A moment after the click the fast views already show it started, and the slowed Issues list still shows the old state:

![Fast views updated, Issues list still waiting](screenshots/03-sling-fast-views-updated-issues-list-waiting.png)

Once the Issues list catches up every visible view shows the same state (the time the developer waited is the time of the slowest view):

![All views showing the sling](screenshots/04-sling-all-views-showing-it.png)

A recording of the Sling scene: [sling.gif](sling.gif).

## 3. How long, and who kept you waiting

\`npm run metrics -- --latency\` on the scratch home prints the latency section
([report/latency.txt](report/latency.txt)):

\`\`\`
${report.trim()}
\`\`\`

Every sample, perceived time (optimistic content counts) beside actual time (confirmed state painted), ms from the
click ([samples.json](samples.json) has them all):

| # | action | class | perceived shown | actual shown | slowest view |
| --- | --- | --- | --- | --- | --- |
${rows}

Which view kept the developer waiting, in the first Sling sample (each view's own time; the overall time is the slowest):

| view | perceived | actual |
| --- | --- | --- |
${viewRows}

The Merge... numbers are real measurements of the decision form in this window and honestly miss the 100 ms local-form
budget on this machine; they are part of what the breaches below report. The Sling perceived time equals its actual time
here because the slowed Issues list has no optimistic content, so the developer's wait is the slowed view's.

**The slowest view is \`${slowest ?? 'not named'}\`** — the one the demo slowed. The budgets are fixed targets
(\`scripts/metrics/thresholds.json\`), so the run also produced these breaches, written to \`breaches.json\` (as of ${asOf}):

${breaches.length ? breaches.map((b) => `- ${b}`).join('\n') : '- (none)'}

## 4. The breach reaches the status bar

VS Code shows the metric alerts item for those breaches, like every other breach:

![Status bar: metric alerts](screenshots/05-status-bar-breach.png)
`;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'bw-pjwd');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(out, 'report'), { recursive: true });

  const run = await createDemoRun({ demo: args.demo, scenario: 'basic', keep: args.keep, label: 'demo:latency' });
  const home = path.join(path.dirname(run.storage), 'bw-home');
  fs.mkdirSync(path.join(home, 'metrics'), { recursive: true });
  const env = { ...process.env, BEADWEAVER_HOME: home };

  const { runTests } = require('@vscode/test-electron');
  const window = async (phase, profile) =>
    runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [run.demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'latency.demo.js', BW_DEMO_PHASE: phase, BW_DEMO_PATH: run.demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: run.profile, BEADWEAVER_HOME: home, ...resolveScreenEnv() },
    });

  let failed = null;
  try {
    fs.mkdirSync(path.join(run.profile, 'User'), { recursive: true });
    fs.writeFileSync(
      path.join(run.profile, 'User', 'settings.json'),
      JSON.stringify({ 'terminal.integrated.defaultProfile.windows': 'PowerShell', 'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', 'window.zoomLevel': 0, 'window.dialogStyle': 'custom' }, null, 2),
    );
    await window('actions', run.profile);

    const r = spawnSync(process.execPath, [REPORT_JS, '--latency'], { cwd: ROOT, env, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`report.js --latency exited ${r.status}: ${(r.stderr || '').trim()}`);
    fs.writeFileSync(path.join(out, 'report', 'latency.txt'), `# printed by: npm run metrics -- --latency  (BEADWEAVER_HOME = the demo's scratch home)\n\n${r.stdout}`);
    const slowest = slowestViewOf(r.stdout);
    if (slowest !== 'issuesList') throw new Error(`the report names ${slowest} as the slowest view, not the slowed issuesList:\n${r.stdout}`);
    let breaches;
    try {
      breaches = JSON.parse(fs.readFileSync(path.join(home, 'metrics', 'breaches.json'), 'utf8'));
    } catch {
      breaches = { as_of: null, breaches: [] };
    }
    if (!breaches.breaches.length) throw new Error('the slowed run produced no breach in breaches.json');

    await window('status', run.profile);

    const samples = JSON.parse(fs.readFileSync(path.join(out, 'samples.json'), 'utf8'));
    const lines = breaches.breaches.map((b) => `\`${b.metric}\`: ${b.value} ms (threshold <= ${b.threshold.max})`);
    fs.writeFileSync(path.join(out, 'README.md'), readme({ report: r.stdout, breaches: lines, slowest, samples, asOf: breaches.as_of || 'this run' }));
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
  }
  if (failed) throw failed;
  console.log(`Latency demo written to ${path.relative(ROOT, out)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Latency demo failed:', err);
    process.exit(1);
  });
}

module.exports = { slowestViewOf, breachLines };
