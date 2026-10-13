import * as fs from 'fs';
import * as path from 'path';
import Mocha from 'mocha';
import { TimingReporter } from './reporter';
import { installProcessGuard } from './processGuard';

/**
 * Mocha defaults to 2 s, which the real-git suites (mergeGit, beadWorkspaces, verifyWorkspace,
 * mergeWatcher) exceed on a cold, loaded machine: bw-wxxb reproduced 7 timeouts under CPU load.
 * Tests that need longer still set their own this.timeout(); a real hang fails at this bound.
 */
const DEFAULT_TEST_TIMEOUT_MS = 30000;

export async function run(): Promise<void> {
  // bw-zdns: before the process-child guard below goes active (it would throw on the PowerShell call this
  // makes) -- the window already exists by the time this `run()` executes, so no race/retry is needed, same as
  // src/test/demo/index.ts.
  (require('../../../scripts/demo/screen-helper.js') as { moveWindowFromEnv(): void }).moveWindowFromEnv();
  // bw-snxn: record bw-* entries this extension host creates in the real temp dir (BW_LEAK_ROOT/BW_LEAK_LOG from
  // scripts/test-env.js), so runTest.ts's leak check fails on them but not on other sessions' entries.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  (require('../../../scripts/leak-hook.js') as { install(): void }).install();
  // bw-qhru.3: elapsed times, slow-test heartbeat, summary and test-results/timings.json (repo root).
  const mocha = new Mocha({
    ui: 'tdd',
    color: true,
    timeout: DEFAULT_TEST_TIMEOUT_MS,
    reporter: TimingReporter,
    reporterOptions: { startedAt: Date.now(), outFile: path.resolve(__dirname, '../../../test-results/timings.json') },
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
  // Installed before any test file loads, so modules that import child_process get the guarded functions.
  const guard = installProcessGuard();
  guard.setActive(true);
  const added = new Set<string>();
  for (const { root: testsRoot, accept } of roots) {
    if (!fs.existsSync(testsRoot)) continue;
    for (const file of fs.readdirSync(testsRoot, { recursive: true }) as string[]) {
      const full = path.resolve(testsRoot, file);
      if (file.endsWith('.test.js') && accept(file) && !added.has(full)) {
        added.add(full);
        mocha.addFile(full);
      }
    }
  }
  await new Promise<void>((resolve, reject) => {
    const runner = mocha.run((failures) => {
      guard.restore();
      if (failures > 0) reject(new Error(`${failures} tests failed.`));
      else resolve();
    });
    // Mocha sets suite.file on every suite but the root. Suites run one at a time, so the flag follows them.
    const isIntegration = (file: string): boolean => path.resolve(file).startsWith(integrationRoot + path.sep) || file.endsWith('.real.test.js');
    runner.on('suite', (suite) => {
      if (suite.file) guard.setActive(!isIntegration(suite.file));
    });
  });
}
