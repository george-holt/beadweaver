#!/usr/bin/env node
'use strict';

/*
 * The slow-part tracing demo (bw-xyav, epic bw-drwg).
 *
 *   npm run demo:tracing       (compiles first; --out <dir> sets the output, default docs/demos/bw-xyav)
 *
 * A real VS Code window (src/test/demo/tracing.demo.ts) slings a bead on the bench fixture with one `bd update` delayed
 * 800 ms and the trace file on, answers an ask whose `bd update` is refused, and samples the host's event loop. Every
 * sample goes to a scratch BEADWEAVER_HOME (never ~/.beadweaver, docs/testing.md). Then `node scripts/metrics/report.js
 * --latency` and `--event-loop` print their sections for that home. Writes docs/demos/bw-xyav/: README.md, report/latency.txt,
 * report/event-loop.txt, trace.json (opens in ui.perfetto.dev), samples.json, failure-sample.json.
 *
 * The README's "Real samples" section is read from the real home (BEADWEAVER_HOME or ~/.beadweaver) with the same
 * scripts/metrics/latency.js the report uses: only samples that carry phases (recorded after bw-thum landed) count.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const REPORT_JS = path.join(ROOT, 'scripts', 'metrics', 'report.js');
const BEAD = 'bw-xyav';
/** Fewer post-landing samples than this and the README gives the count instead of a p95. */
const MIN_SAMPLES = 5;
const ACTIONS = [
  ['Sling', 'beadweaver.launchBead'],
  ['Merge...', 'beadweaver.mergeReviewBead'],
];

/** The slowest phase the report names for `action`, e.g. `{ name: 'bd update', ms: 801 }`, from its `by action` line; null if none. */
function slowestPhaseOf(text, action) {
  const line = text.split(/\r?\n/).find((l) => l.trim().startsWith(`${action} `) || l.trim().startsWith(`${action}~ `));
  const m = line && /slowest phase (.+?) (\d+)ms/.exec(line);
  return m ? { name: m[1], ms: Number(m[2]) } : null;
}

/** The `by action` line of the report for `action`, for the README's excerpt; null if absent. */
function actionLineOf(text, action) {
  return text.split(/\r?\n/).find((l) => l.trim().startsWith(`${action} `) || l.trim().startsWith(`${action}~ `)) ?? null;
}

const ms = (n) => (n === null || n === undefined ? '-' : String(Math.round(n)));

/**
 * The README's "Real samples" section for the samples of `home`, given scripts/metrics/latency.js as `latency`.
 * Per action: the samples that carry phases (recorded after the phases child landed); with MIN_SAMPLES or more, their p95 of
 * actual shown and the phase most often longest; with fewer, the count, said plainly. Never padded.
 */
function realSamplesSection(all, latency, { home, asOf }) {
  const rows = ACTIONS.map(([label, action]) => {
    const mine = all.filter((s) => s.action === action);
    const withPhases = mine.filter((s) => Array.isArray(s.phases) && s.phases.length > 0);
    if (withPhases.length < MIN_SAMPLES) {
      const p95 = latency.summarise(mine).actual.p95;
      return `- **${label}**: ${withPhases.length} sample(s) with a phase breakdown (${mine.length} recorded in all; fewer than ${MIN_SAMPLES} with phases is too few to attribute a p95, so none is claimed). For reference, the p95 of all ${mine.length} before phases were recorded: ${ms(p95)} ms, with no named call.`;
    }
    const sum = latency.summarise(withPhases);
    const slow = sum.slowestPhase;
    return `- **${label}**: ${withPhases.length} sample(s) with phases, p95 actual shown ${ms(sum.actual.p95)} ms; the call most often longest: \`${slow.name}\` (${slow.count} of ${withPhases.length}), median ${ms(slow.p50)} ms.`;
  });
  const total = all.length;
  return `## Real samples

Read from \`${home}/metrics/latency/\` (${total} sample(s) in all) on ${asOf}, with the same \`scripts/metrics/latency.js\` the report uses.
A sample carries a phase breakdown only if it was recorded by a build with bw-thum in it.

${rows.join('\n')}
`;
}

function readme({ asOf, fixtureLine, slowest, report, eventLoop, failure, real }) {
  return `# Demo: a slow Sling, and the report says which bd call made it slow (${BEAD})

Reproduce: \`npm run demo:tracing\` (generated ${asOf}).

**The problem (epic bw-drwg):** a slow Sling or Merge... showed *that* it was slow (the latency breaches) but not *what* was slow,
so finding the call meant re-running with tracing on and hoping it happened again.

**What this run is.** The bench fixture (\`src/test/bench/\`, \`stateRig.ts\`: the real panels, strip and trees on a fake store, no
real \`bd\`), with one \`bd update\` delayed ${800} ms. The absolute times say nothing about a real machine; what matters is that
the report names the call. Samples went to a scratch \`BEADWEAVER_HOME\`, not the real one.

## 1. The report names the slow part

\`npm run metrics -- --latency\` on the scratch home ([report/latency.txt](report/latency.txt)). The Sling line:

\`\`\`
${fixtureLine.trim()}
\`\`\`

**Sling's slowest phase is \`${slowest.name}\`** (${slowest.ms} ms): the delayed call, named without turning tracing on first.
Each sample carries the calls under it (\`phases\`, longest first) and the \`traceId\` of the trace they came from
([samples.json](samples.json)).

<details><summary>The whole latency section</summary>

\`\`\`
${report.trim()}
\`\`\`

</details>

## 2. The same call in the trace

With the trace file on (\`beadweaver.trace.path\`), the run also wrote [trace.json](trace.json): Chrome Trace Event JSON. Open it
at <https://ui.perfetto.dev> (drag the file in): the \`bd update\` bar is ${slowest.ms} ms wide.
The file is an unterminated JSON array on purpose (a crashed host still leaves a loadable file); Perfetto accepts that.

## 3. The event loop

\`npm run metrics -- --event-loop\` on the scratch home ([report/event-loop.txt](report/event-loop.txt)) reports whether the host
itself stalled, as opposed to waiting on a call:

\`\`\`
${eventLoop.trim()}
\`\`\`

## 4. A failure says why in one word

Answering an ask whose \`bd update\` bd refuses (exit 1) produced a failed sample with \`reasonCode\`
([failure-sample.json](failure-sample.json)):

\`\`\`json
${JSON.stringify(failure, null, 2)}
\`\`\`

The latency report counts such failures by reason (\`failures by reason: command-failed 1\`).

${real}`;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
  const { resolveScreenEnv } = require('./screen-helper.js');
  const latency = require('../metrics/latency.js');
  const frame = require('../metrics/frame.js');
  const realHome = frame.defaultHome(); // read before BEADWEAVER_HOME is pointed at the scratch home
  const args = parseRunArgs(process.argv.slice(2));
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', BEAD);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'report'), { recursive: true });

  const run = await createDemoRun({ demo: args.demo, scenario: 'basic', keep: args.keep, label: 'demo:tracing' });
  const home = path.join(path.dirname(run.storage), 'bw-home');
  fs.mkdirSync(path.join(home, 'metrics'), { recursive: true });
  const env = { ...process.env, BEADWEAVER_HOME: home };

  let failed = null;
  try {
    fs.mkdirSync(path.join(run.profile, 'User'), { recursive: true });
    fs.writeFileSync(
      path.join(run.profile, 'User', 'settings.json'),
      JSON.stringify({ 'terminal.integrated.defaultProfile.windows': 'PowerShell', 'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none' }, null, 2),
    );
    const { runTests } = require('@vscode/test-electron');
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [run.demo, '--user-data-dir', run.profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'tracing.demo.js', BW_DEMO_PATH: run.demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: run.profile, BEADWEAVER_HOME: home, BW_DEMO_STARTUP_TOAST_OK: '1', ...resolveScreenEnv() },
    });

    const report = (flag) => {
      const r = spawnSync(process.execPath, [REPORT_JS, flag], { cwd: ROOT, env, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`report.js ${flag} exited ${r.status}: ${(r.stderr || '').trim()}`);
      return r.stdout;
    };
    const latencyText = report('--latency');
    const eventLoopText = report('--event-loop');
    fs.writeFileSync(path.join(out, 'report', 'latency.txt'), `# printed by: npm run metrics -- --latency  (BEADWEAVER_HOME = the demo's scratch home)\n\n${latencyText}`);
    fs.writeFileSync(path.join(out, 'report', 'event-loop.txt'), `# printed by: npm run metrics -- --event-loop  (BEADWEAVER_HOME = the demo's scratch home)\n\n${eventLoopText}`);

    const slowest = slowestPhaseOf(latencyText, 'beadweaver.launchBead');
    if (!slowest || slowest.name !== 'bd update') throw new Error(`the report does not name bd update as Sling's slowest phase (got ${JSON.stringify(slowest)}):\n${latencyText}`);
    if (!/window\(s\)/.test(eventLoopText)) throw new Error(`the event-loop line has no samples: ${eventLoopText}`);
    const trace = path.join(out, 'trace.json');
    if (!fs.existsSync(trace) || !fs.readFileSync(trace, 'utf8').includes('"bd update"')) throw new Error('trace.json is missing or has no bd update span');

    const samples = JSON.parse(fs.readFileSync(path.join(out, 'samples.json'), 'utf8'));
    const failure = samples.find((s) => s.outcome === 'failed');
    if (!failure || !failure.reasonCode) throw new Error('no failed sample with a reasonCode');
    fs.writeFileSync(path.join(out, 'failure-sample.json'), JSON.stringify(failure, null, 2));

    const asOf = new Date().toISOString().slice(0, 10);
    const real = realSamplesSection(latency.readSamples(realHome), latency, { home: realHome.replace(/\\/g, '/'), asOf });
    fs.writeFileSync(
      path.join(out, 'README.md'),
      readme({ asOf, fixtureLine: actionLineOf(latencyText, 'beadweaver.launchBead'), slowest, report: latencyText, eventLoop: eventLoopText, failure: { action: failure.action, outcome: failure.outcome, reason: failure.reason, reasonCode: failure.reasonCode }, real }),
    );
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
  }
  if (failed) throw failed;
  console.log(`Tracing demo written to ${path.relative(ROOT, out)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Tracing demo failed:', err);
    process.exit(1);
  });
}

module.exports = { slowestPhaseOf, actionLineOf, realSamplesSection, MIN_SAMPLES };
