#!/usr/bin/env node
'use strict';
/**
 * npm run bench:latency (bw-pjwd.7, epic bw-pjwd; docs/design/action-latency.md "Bench").
 *
 *   npm run bench:latency [-- --report-only] [-- --runs N] [-- --out <file>]
 *
 * Runs each starter action (Merge..., Open details, Answer, Sling, Hold, Release hold) N times (default 7) on a
 * fixture store in a real extension host (src/test/bench/latency.bench.ts, started by out/test/bench/runBench.js),
 * takes the median of each mark per clock, and compares the medians with the fixed budgets read from
 * scripts/metrics/thresholds.json. Exits 1 on a miss; `--report-only` prints and writes the same report and exits 0.
 * The whole run holds a test slot (scripts/test-slot.js); the report is out/bench/latency.json.
 *
 * Budgets: thresholds.json holds a p95 over real use; here the median of 7 scripted runs is judged against the same
 * numbers, so a miss is a real regression, not a noisy tail. The host also confirms, for the native trees, that the
 * rendered row is there (`confirmations`, by a named method), not only the proxy the recorder timed.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const latency = require('../metrics/latency.js');
const { tempWorkspace } = require('../temp-workspace.js');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_RUNS = 7;
const DEFAULT_OUT = path.join(REPO_ROOT, 'out', 'bench', 'latency.json');

/** Median of the finite numbers in `xs` (the mean of the middle two for an even count); null for none. */
function median(xs) {
  const s = xs.filter((n) => typeof n === 'number' && Number.isFinite(n)).sort((a, b) => a - b);
  if (!s.length) return null;
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** The fixed budgets of thresholds.json, by class: { 'local-form': {perceived, actual}, 'bd-write': {...}, afterShown }. */
function budgetsFrom(thresholds) {
  const K = latency.KEYS;
  const max = (key) => thresholds[key]?.max ?? null;
  return {
    'local-form': { perceived: max(K.localFormPerceived), actual: max(K.localFormActual) },
    'bd-write': { perceived: max(K.bdWritePerceived), actual: max(K.bdWriteActual) },
    afterShown: max(K.responsiveAfterShown),
  };
}

function parseArgs(argv) {
  const o = { reportOnly: false, runs: DEFAULT_RUNS, out: undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--report-only') o.reportOnly = true;
    else if (a === '--runs') o.runs = Number(argv[++i]);
    else if (a.startsWith('--runs=')) o.runs = Number(a.slice('--runs='.length));
    else if (a === '--out') o.out = argv[++i];
    else if (a.startsWith('--out=')) o.out = a.slice('--out='.length);
  }
  if (!Number.isInteger(o.runs) || o.runs < 1) throw new Error(`--runs must be a positive integer, got ${o.runs}`);
  return o;
}

/** One action's runs reduced: the median of each mark per clock, and how the runs ended. */
function summariseAction(action, samples) {
  const marks = samples.map(latency.marksOf);
  const col = (k) => marks.map((m) => m[k]);
  const failed = samples.filter((s) => s.outcome !== 'ok');
  return {
    action,
    class: latency.mostOften(samples.map(latency.classOf)).view,
    runs: samples.length,
    failed: failed.length,
    proxy: samples.some((s) => s.proxy === true),
    medians: {
      perceived: { shown: median(col('perceived')) },
      actual: { shown: median(col('actual')), responsive: median(col('responsive')), afterShown: median(col('afterShown')), completed: median(col('completed')) },
    },
  };
}

/** The budget misses of one summarised action. A mark the action never reached has no median and is not judged. */
function missesOf(a, budgets) {
  const out = [];
  const b = budgets[a.class];
  const judge = (mark, clock, median, budget) => {
    if (budget !== null && budget !== undefined && median !== null && median > budget) out.push({ action: a.action, mark, clock, budgetMs: budget, medianMs: median });
  };
  if (b) {
    judge('shown', 'perceived', a.medians.perceived.shown, b.perceived);
    judge('shown', 'actual', a.medians.actual.shown, b.actual);
  }
  if (b) judge('responsive-after-shown', 'actual', a.medians.actual.afterShown, budgets.afterShown);
  return out;
}

const missLine = (m) => `MISS ${m.action} ${m.mark} ${m.clock}: median ${Math.round(m.medianMs)} ms > budget ${m.budgetMs} ms`;
const ms = (n) => (n === null ? '-' : String(Math.round(n)));

/**
 * The whole bench: slot, host, medians, report file, exit code. `deps` are injected so a test drives it with fake
 * timings: acquireSlot() -> {release, env}, runHost({runs, env}) -> {samples, confirmations}, budgets, log, outFile.
 * @returns {Promise<number>} the exit code
 */
async function run(deps, argv = []) {
  const opts = parseArgs(argv);
  const log = deps.log ?? console.log;
  const outFile = opts.out ?? deps.outFile ?? DEFAULT_OUT;
  const slot = await deps.acquireSlot();
  let host;
  try {
    host = await deps.runHost({ runs: opts.runs, env: slot.env ?? {} });
  } finally {
    slot.release();
  }
  const byAction = new Map();
  for (const s of host.samples) byAction.set(s.action, (byAction.get(s.action) ?? []).concat(s));
  const actions = [...byAction].map(([action, xs]) => summariseAction(action, xs));
  const misses = actions.flatMap((a) => missesOf(a, deps.budgets));
  const problems = [];
  for (const a of actions) {
    if (a.failed) problems.push(`MISS ${a.action} outcome ok: ${a.failed} of ${a.runs} runs failed (the action did not complete, so its time says nothing)`);
  }
  const confirmations = host.confirmations ?? [];
  for (const c of confirmations) {
    if (!c.ok) problems.push(`MISS bench confirmation ${c.view}: not confirmed by ${c.method} for ${c.beadId}${c.detail ? ` (${c.detail})` : ''}`);
  }

  log(`bench:latency ${opts.runs} run(s) per action, medians in ms (shown perceived / shown actual / responsive after shown)`);
  for (const a of actions) {
    log(`  ${a.action}${a.proxy ? '~' : ''} [${a.class}] n=${a.runs}: ${ms(a.medians.perceived.shown)} / ${ms(a.medians.actual.shown)} / ${ms(a.medians.actual.afterShown)}`);
  }
  for (const c of confirmations) log(`  confirmed ${c.view} row of ${c.beadId} by ${c.method}: ${c.ok ? 'yes' : 'NO'}${c.detail ? ` (${c.detail})` : ''}`);
  const lines = [...misses.map(missLine), ...problems];
  for (const l of lines) log(l);
  log(lines.length ? `${lines.length} miss(es)` : 'all medians within budget');

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(
    outFile,
    JSON.stringify({ at: new Date().toISOString(), runs: opts.runs, reportOnly: opts.reportOnly, budgets: deps.budgets, actions, confirmations, misses, problems }, null, 2) + '\n',
  );
  return lines.length && !opts.reportOnly ? 1 : 0;
}

/** Starts the extension-host bench (out/test/bench/runBench.js) and reads back the raw samples it wrote. */
function hostRunner() {
  return ({ runs, env }) =>
    new Promise((resolve, reject) => {
      const raw = path.join(tempWorkspace('bw-bench-'), 'raw.json');
      const child = spawn(process.execPath, [path.join(REPO_ROOT, 'out', 'test', 'bench', 'runBench.js')], {
        stdio: 'inherit',
        env: { ...process.env, ...env, BW_BENCH_RAW: raw, BW_BENCH_RUNS: String(runs) },
      });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (code !== 0) return reject(new Error(`the bench host exited ${code}`));
        try {
          resolve(JSON.parse(fs.readFileSync(raw, 'utf8')));
        } catch (e) {
          reject(new Error(`the bench host wrote no readable samples (${raw}): ${e.message}`));
        }
      });
    });
}

async function main(argv) {
  const testSlot = require('../test-slot.js');
  const thresholds = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'metrics', 'thresholds.json'), 'utf8'));
  return run({ acquireSlot: () => testSlot.acquire({ cwd: REPO_ROOT }), runHost: hostRunner(), budgets: budgetsFrom(thresholds) }, argv);
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}

module.exports = { median, budgetsFrom, parseArgs, summariseAction, missesOf, run, DEFAULT_RUNS };
