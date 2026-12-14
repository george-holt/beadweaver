import * as fs from 'fs';
import * as path from 'path';
import Mocha from 'mocha';
import * as vscode from 'vscode';
import { webviewErrors } from '../../views/webviewErrors';
import { assertNoWebviewErrors, WebviewErrorSource } from './webviewErrorGuard';
import { TimingReporter } from './reporter';
import { installProcessGuard } from './processGuard';
import { windowProblem } from './windowPreflight';

// bw-auda.5: plain JS (not vscode-aware) so the same module appends the shared test-run log from every
// tier/runner, including this vscode-hosted one. The extension host's own process.cwd() is not this repo
// (VS Code's own install dir), so `cwd` is given explicitly, the same repo-root anchor `outFile` below uses.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const testLog = require('../../../scripts/test-log.js') as {
  appendRun(entry: Record<string, unknown>, opts?: { cwd?: string; measure?: unknown }): { failed: number; quarantined: { test: string; bead: string }[] };
  beginRun(opts: { cwd?: string; tier?: string }): unknown;
  trackMochaRun(runner: Mocha.Runner, root?: string): { counts: { passed: number; failed: number; skipped: number }; failingTests: string[]; failures: unknown[]; perFile(): unknown[] };
};
// bw-hgax: failures test/quarantine.json covers are reported, not failed; runTest.ts checks the list for closed beads.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const quarantine = require('../../../scripts/quarantine.js') as {
  settle(opts: { tier: string; status: number; line?: unknown; statuses: Map<string, string> }): number;
};
// bw-nxhe: which unit-tier files never load vscode (plain JS, shared with scripts/run-unit-node.js).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const unitWalk = require('../../../scripts/unit-vscode-walk.js') as { classify(): { free: { abs: string }[] } };
const REPO_ROOT = path.resolve(__dirname, '../../../');

/**
 * Mocha defaults to 2 s, which the real-git suites (mergeGit, beadWorkspaces, verifyWorkspace,
 * mergeWatcher) exceed on a cold, loaded machine: bw-wxxb reproduced 7 timeouts under CPU load.
 * Tests that need longer still set their own this.timeout(); a real hang fails at this bound.
 */
const DEFAULT_TEST_TIMEOUT_MS = 30000;

/** bw-bygh: a failure's first four lines on one line, cut at 600 characters (an assertion's first line alone, "Expected values to be strictly equal:", says nothing; a git error's cause is at its end). */
const brief = (message: string): string => message.split('\n').slice(0, 4).join(' | ').slice(0, 1200);

export async function run(): Promise<void> {
  // bw-fuyk: tells the launcher the run is over, for a macOS VS Code that does not close its window (scripts/vscode-done-watch.js).
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const done = require('../../../scripts/vscode-done-watch.js') as { signalDone(ok: boolean, env?: NodeJS.ProcessEnv, detail?: string): void };
  try {
    await runSuite();
    done.signalDone(true);
  } catch (e) {
    // The message carries the failing test names (see runSuite), so a log with no mocha output (macOS) still shows them.
    done.signalDone(false, process.env, String((e as Error)?.message ?? e).slice(0, 60000));
    throw e;
  }
}

async function runSuite(): Promise<void> {
  // bw-zdns: before the process-child guard below goes active (it would throw on the PowerShell call this
  // makes) -- the window already exists by the time this `run()` executes, so no race/retry is needed, same as
  // src/test/demo/index.ts.
  (require('../../../scripts/demo/screen-helper.js') as { moveWindowFromEnv(): void }).moveWindowFromEnv();
  // bw-snxn: record bw-* entries this extension host creates in the real temp dir (BW_LEAK_ROOT/BW_LEAK_LOG from
  // scripts/test-env.js), so runTest.ts's leak check fails on them but not on other sessions' entries.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  (require('../../../scripts/leak-hook.js') as { install(): void }).install();
  // bw-fuyk: on a Windows runner a test's "after each" removal of its real-git temp folder failed with EPERM/EBUSY;
  // this clears read-only files and retries, and on CI reports a folder that still stays as a warning.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  (require('../../../scripts/win-rm.js') as { install(): void }).install();
  // bw-qhru.3: elapsed times, slow-test heartbeat, summary and test-results/timings.json (repo root).
  const mocha = new Mocha({
    ui: 'tdd',
    color: true,
    timeout: DEFAULT_TEST_TIMEOUT_MS,
    reporter: TimingReporter,
    reporterOptions: { startedAt: Date.now(), outFile: path.resolve(__dirname, '../../../test-results/timings.json') },
    // bw-eekz: a test that leaves a Dispatch webviewError behind fails, whether the page ran from these test
    // modules (out/) or from the activated extension's own bundle (dist/), which keeps its own count.
    rootHooks: {
      afterEach() {
        const ext = vscode.extensions.getExtension<{ webviewErrors?: WebviewErrorSource }>('Beadweaver.beadweaver');
        assertNoWebviewErrors([webviewErrors, ext?.isActive ? ext.exports?.webviewErrors : undefined]);
      },
    },
  });
  if (process.env.BW_TEST_GREP) {
    mocha.grep(process.env.BW_TEST_GREP); // a targeted run: BW_TEST_GREP='takeOverBead|Attach' npm test
  }
  // bw-qhru.4: BW_TEST_TIER = unit (default) | integration | all. Unit files live under suite/, integration files
  // under ../integration/; the guard makes child_process throw for every suite that is not an integration file.
  const tier = process.env.BW_TEST_TIER || 'unit';
  if (tier !== 'unit' && tier !== 'integration' && tier !== 'all') {
    throw new Error(`BW_TEST_TIER must be unit, integration or all, got "${tier}"`);
  }
  const unitRoot = __dirname;
  const integrationRoot = path.resolve(__dirname, '../integration');
  // bw-qhru.5: contract suites (src/test/contracts) run one set of assertions against a fake and against the real
  // adapter. The *.fake.test.js files run in the unit tier; the integration tier runs the whole folder, so
  // `BW_TEST_GREP=contract npm run test:integration` covers fake and real. *.real.test.js is never unit.
  const contractsRoot = path.resolve(__dirname, '../contracts');
  const roots: { root: string; accept(file: string): boolean }[] = [
    ...(tier !== 'integration' ? [{ root: unitRoot, accept: () => true }, { root: contractsRoot, accept: (f: string) => f.endsWith('.fake.test.js') }] : []),
    ...(tier !== 'unit' ? [{ root: integrationRoot, accept: () => true }, { root: contractsRoot, accept: () => true }] : []),
  ];
  // bw-eawb: tree identity, CPU counters and a load sample, taken before the guard below forbids starting processes.
  const measure = testLog.beginRun({ cwd: REPO_ROOT, tier });
  // Installed before any test file loads, so modules that import child_process get the guarded functions.
  // bw-zfgy: VS Code's built-in extensions share this host's child_process (JSON Language Features forks its server
  // mid-suite); calls made directly from the VS Code install are theirs, not a unit test's.
  const guard = installProcessGuard(undefined, { exemptRoots: [path.join(vscode.env.appRoot, 'extensions', 'json-language-features')] });
  // bw-bygh: only the JSON server's fork is exempt, not all of appRoot. Run 49084512956 (path fix reverted) was fast, run 49078229805
  // (whole appRoot exempt on macOS) stalled extension-host activation for minutes: other built-ins (the TypeScript server) start processes.
  guard.setActive(true);
  // bw-bygh: on the hosted macOS runner the Dispatch page never reports ready, and the "after each" hook that closes the
  // editors then waits out its whole 90 s timeout (eleven times, about 18 minutes of a 50-minute step). Wait at most 10 s for
  // that one command there, so the suite fits its limit and every failure is named in one run. The test itself still fails.
  if (process.platform === 'darwin') {
    const real = vscode.commands.executeCommand.bind(vscode.commands) as (id: string, ...args: unknown[]) => Thenable<unknown>;
    (vscode.commands as unknown as { executeCommand: typeof real }).executeCommand = (id, ...args) =>
      id === 'workbench.action.closeAllEditors' ? Promise.race([real(id, ...args), new Promise<undefined>((r) => setTimeout(r, 10000, undefined))]) : real(id, ...args);
  }
  const added = new Set<string>();
  // bw-nxhe: the unit tier's vscode-free files run under plain node mocha (scripts/run-unit-node.js), not here. The
  // same walk picks them, so the two runners cannot overlap or leave a gap. Other tiers (all) keep every file.
  const movedOut = new Set<string>(tier === 'unit' ? unitWalk.classify().free.map((r) => path.resolve(r.abs)) : []);
  // bw-qhkb.5: BW_TEST_FILES (comma-separated absolute compiled paths, set by scripts/run-selected.js) narrows the run to those files.
  // Compared case-folded on Windows: VS Code reports this checkout as `z:\...` where the runner wrote `Z:\...`.
  const fold = (f: string): string => (process.platform === 'win32' ? path.resolve(f).toLowerCase() : path.resolve(f));
  const only = process.env.BW_TEST_FILES ? new Set(process.env.BW_TEST_FILES.split(',').filter(Boolean).map(fold)) : undefined;
  for (const { root: testsRoot, accept } of roots) {
    if (!fs.existsSync(testsRoot)) continue;
    for (const file of fs.readdirSync(testsRoot, { recursive: true }) as string[]) {
      const full = path.resolve(testsRoot, file);
      if (file.endsWith('.test.js') && accept(file) && !added.has(full) && !movedOut.has(full) && (only === undefined || only.has(fold(full)))) {
        added.add(full);
        mocha.addFile(full);
      }
    }
  }
  if (only && added.size === 0) {
    // A selection that matches nothing must not pass as "0 passing": the files were renamed, or out/ is stale.
    throw new Error(`BW_TEST_FILES named ${only.size} file(s) and none is a test file of the ${tier} tier: ${process.env.BW_TEST_FILES}`);
  }
  // bw-bygh: on macOS ask the window three plain questions first (an editor, the clipboard, a webview script). A window that
  // answers none of them made every window test wait out its own 30 s timeout, 41 minutes in all; now a full run stops here, in
  // under a minute, and says why. A narrowed run (BW_TEST_FILES) carries on, because its few tests are there to show the failure.
  if (process.platform === 'darwin') {
    const problem = await windowProblem();
    const line = `${new Date().toISOString()} preflight ${problem ? `window unresponsive: ${problem}` : 'window answers'}\n`;
    try {
      fs.mkdirSync(path.resolve(REPO_ROOT, 'test-results'), { recursive: true });
      fs.appendFileSync(path.resolve(REPO_ROOT, 'test-results', 'progress.log'), line);
    } catch {
      // diagnostics only
    }
    if (problem && only === undefined) {
      throw new Error(`The VS Code window is unresponsive (${problem}), so no window test can pass; the run stops here instead of waiting out each test's timeout.`);
    }
  }
  const started = Date.now();
  let tracked: ReturnType<typeof testLog.trackMochaRun> | undefined;
  let runFailure: unknown;
  let failures = 0;
  try {
    await new Promise<void>((resolve) => {
      const runner = mocha.run((n) => {
        guard.restore();
        failures = n;
        resolve();
      });
      tracked = testLog.trackMochaRun(runner, REPO_ROOT);
      // Mocha sets suite.file on every suite but the root. Suites run one at a time, so the flag follows them.
      const isIntegration = (file: string): boolean => path.resolve(file).startsWith(integrationRoot + path.sep) || file.endsWith('.real.test.js');
      runner.on('suite', (suite) => {
        if (suite.file) guard.setActive(!isIntegration(suite.file));
      });
      // bw-bygh: one line per finished test in test-results/progress.log, written as it happens. A macOS CI run prints no
      // mocha output and can hit its step limit before the end-of-run list, so CI uploads this file even then.
      const progress = path.resolve(__dirname, '../../../test-results/progress.log');
      const note = (status: string, test: Mocha.Test, err?: Error): void => {
        try {
          fs.mkdirSync(path.dirname(progress), { recursive: true });
          fs.appendFileSync(progress, `${new Date().toISOString()} ${status} ${test.fullTitle()}${err ? ` :: ${brief(err.message)}` : ''}\n`);
        } catch {
          // diagnostics only
        }
      };
      runner.on('pass', (t) => note('pass', t));
      runner.on('fail', (t, err) => note('FAIL', t as Mocha.Test, err));
    });
  } catch (e) {
    runFailure = e;
  } finally {
    const line = testLog.appendRun(
      {
        tier,
        command: tier === 'all' ? 'npm run test:all' : tier === 'integration' ? 'node ./out/test/runTest.js --tier=integration' : 'npm run test:integration-host',
        // bw-ajwn.4: a narrowed run's filter, so the timeline can tell "whole suite" from "narrowed, filter unknown".
        ...(process.env.BW_TEST_GREP || only ? { scope: { ...(process.env.BW_TEST_GREP ? { grep: process.env.BW_TEST_GREP } : {}), ...(only ? { files: process.env.BW_TEST_FILES!.split(',').filter(Boolean).map((f) => path.relative(REPO_ROOT, f).split(path.sep).join('/')) } : {}) } } : {}),
        ...(tracked?.counts ?? { passed: 0, failed: 0, skipped: 0 }),
        failingTests: tracked?.failingTests ?? [],
        // bw-xscq: each failure's message and first stack frames, so a one-off failure can be diagnosed afterwards.
        failures: tracked?.failures ?? [],
        durationMs: Date.now() - started,
        perFile: tracked?.perFile() ?? [],
      },
      { cwd: REPO_ROOT, measure },
    );
    // The closed-bead half of the check needs bd and the real environment, which this sealed host lacks: an empty
    // status map skips it here, and runTest.ts runs it before sealing.
    if (failures > 0 && quarantine.settle({ tier, status: 1, line, statuses: new Map() }) !== 0) {
      // bw-fuyk: the failing titles with the first line of each message, so a CI log that carries no mocha output (macOS) still names them.
      // bw-bygh: every failure, each message cut to 200 characters (the list was cut at 40, so 76 macOS failures showed about 38).
      const named = ((tracked?.failures ?? []) as unknown as { test?: string; message?: string }[]).map((f) => `${f.test ?? '?'}: ${brief(f.message ?? '')}`);
      runFailure ??= new Error(`${line.failed} tests failed.\n${named.join('\n')}`);
    }
  }
  // bw-bygh: on macOS keep VS Code's own logs (the window's renderer.log and the extension host's) beside progress.log: the CI
  // artifact is the only way to see why a webview page never runs there. Diagnostics only; the run's result does not depend on it.
  if (process.platform === 'darwin' && process.env.BW_DEMO_STORAGE) {
    try {
      fs.cpSync(path.join(process.env.BW_DEMO_STORAGE, 'logs'), path.resolve(__dirname, '../../../test-results/vscode-logs'), { recursive: true });
    } catch {
      // diagnostics only
    }
  }
  if (runFailure) throw runFailure;
}
