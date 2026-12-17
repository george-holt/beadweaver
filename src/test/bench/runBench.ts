import * as fs from 'fs';
import * as path from 'path';
import { downloadAndUnzipVSCode, runTests } from '@vscode/test-electron';

/**
 * Launches the latency bench in a downloaded VS Code (bw-pjwd.7), the way runTest.ts launches `npm test`: sealed
 * environment, the main checkout's VS Code download, its own user-data and extensions dirs. scripts/bench/latency.js
 * starts this while holding the test slot (BW_TEST_SLOT_HELD), so it takes none of its own. BW_BENCH_RAW and
 * BW_BENCH_RUNS are read before the seal and passed to the extension host explicitly.
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const testEnv = require('../../../scripts/test-env.js') as {
  createTestEnv(opts?: { tmpRoot?: string }): { env: NodeJS.ProcessEnv; runDir: string; cleanup(): number };
  sealProcessEnv(env: NodeJS.ProcessEnv): void;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const vscodeTestCache = require('../../../scripts/vscode-test-cache.js') as {
  resolveVscodeTestCache(opts: { repoRoot: string; env?: NodeJS.ProcessEnv }): string;
  downloadDeadlineMs(env?: NodeJS.ProcessEnv): number;
  withDeadline<T>(promise: Promise<T>, ms: number, label: string): Promise<T>;
  runDeadlineMs(env?: NodeJS.ProcessEnv): number;
  withRunDeadline<T>(promise: Promise<T>, ms: number, describeHang: () => string): Promise<T>;
  lastExtensionHostLine(logsDir: string): string;
  resolveExecutable(executablePath: string): string;
};

// bw-fuyk: a macOS VS Code whose tests are over but whose window stays open must not hold this run until the job times out.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const doneWatch = require('../../../scripts/vscode-done-watch.js') as {
  DONE_ENV: string;
  untilDone<T>(run: Promise<T>, doneFile: string, opts?: { state?: { orphaned?: boolean } }): Promise<T | undefined>;
};
const watchState: { orphaned?: boolean } = {};

async function main(): Promise<void> {
  const raw = process.env.BW_BENCH_RAW;
  const runs = process.env.BW_BENCH_RUNS ?? '7';
  if (!raw) {
    throw new Error('BW_BENCH_RAW is not set: start this with `npm run bench:latency`');
  }
  const extensionDevelopmentPath = path.resolve(__dirname, '../../../');
  const cachePath = vscodeTestCache.resolveVscodeTestCache({ repoRoot: extensionDevelopmentPath, env: process.env });
  const deadlineMs = vscodeTestCache.downloadDeadlineMs(process.env);
  const keepLogs = process.env.BW_BENCH_KEEP_LOGS; // read before the seal, like the two above
  const runDeadlineMs = vscodeTestCache.runDeadlineMs(process.env);
  // bw-gtwj: a short root for the sealed folder. Under macOS's /var/folders/... temp dir the sealed paths pass the 104-character
  // Unix socket limit (the agent host's listen EINVAL), which may also be why the Dispatch webview never starts there.
  const tmpRoot = process.env.BW_BENCH_TMP_ROOT || undefined;
  if (tmpRoot) {
    fs.mkdirSync(tmpRoot, { recursive: true });
  }
  // bw-mzqx: extra VS Code flags for a CI leg that needs them (macOS: --disable-gpu, Chromium's console on stderr).
  // bw-bygh: --use-mock-keychain on macOS, for the reason given at chromiumLogArgs in src/test/runTest.ts.
  const extraArgs = [...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []), ...(process.env.BW_BENCH_VSCODE_ARGS ?? '').split(/\s+/).filter(Boolean)];
  const sealed = testEnv.createTestEnv(tmpRoot ? { tmpRoot } : {});
  testEnv.sealProcessEnv(sealed.env);
  const userDataDir = path.join(sealed.runDir, 'vscode-user-data');
  try {
    const vscodeExecutablePath = vscodeTestCache.resolveExecutable(
      await vscodeTestCache.withDeadline(downloadAndUnzipVSCode({ cachePath, extensionDevelopmentPath, timeout: 120_000 }), deadlineMs, 'VS Code download'),
    );
    const extensionsDir = path.join(sealed.runDir, 'vscode-extensions');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(extensionsDir, { recursive: true });
    const doneFile = path.join(sealed.runDir, 'tests-done.json');
    // bw-gtwj: on the hosted macOS runner VS Code starts and goes silent. Without this deadline the CI step's timeout kills
    // this process, so the log copy below never runs and the step's retry never starts.
    await vscodeTestCache.withRunDeadline(
      doneWatch.untilDone(
        runTests({
          vscodeExecutablePath,
          extensionDevelopmentPath,
          extensionTestsPath: path.resolve(__dirname, './index'),
          launchArgs: ['--user-data-dir', userDataDir, `--extensions-dir=${extensionsDir}`, ...extraArgs],
          extensionTestsEnv: { BW_BENCH_RAW: raw, BW_BENCH_RUNS: runs, BW_DEMO_STORAGE: userDataDir, [doneWatch.DONE_ENV]: doneFile },
        }),
        doneFile,
        { state: watchState },
      ),
      runDeadlineMs,
      () => vscodeTestCache.lastExtensionHostLine(path.join(userDataDir, 'logs')),
    );
  } finally {
    // bw-mzqx: the sealed folder (and VS Code's own logs in it) is deleted below, so a CI run that wants them (the macOS step
    // that reads why the Dispatch page never reports ready) names a folder in BW_BENCH_KEEP_LOGS and they are copied there first.
    if (keepLogs) {
      try {
        fs.cpSync(path.join(userDataDir, 'logs'), keepLogs, { recursive: true });
      } catch (err) {
        console.error('could not keep the VS Code logs', err);
      }
    }
    sealed.cleanup();
  }
}

main().then(() => {
  if (watchState.orphaned) {
    process.exit(0); // VS Code was left running with no window (macOS); it would keep this process alive
  }
}, (err) => {
  console.error('Failed to run the latency bench', err);
  process.exit(1);
});
