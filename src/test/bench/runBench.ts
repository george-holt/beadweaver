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
  createTestEnv(): { env: NodeJS.ProcessEnv; runDir: string; cleanup(): number };
  sealProcessEnv(env: NodeJS.ProcessEnv): void;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const vscodeTestCache = require('../../../scripts/vscode-test-cache.js') as {
  resolveVscodeTestCache(opts: { repoRoot: string; env?: NodeJS.ProcessEnv }): string;
  downloadDeadlineMs(env?: NodeJS.ProcessEnv): number;
  withDeadline<T>(promise: Promise<T>, ms: number, label: string): Promise<T>;
  resolveExecutable(executablePath: string): string;
};

async function main(): Promise<void> {
  const raw = process.env.BW_BENCH_RAW;
  const runs = process.env.BW_BENCH_RUNS ?? '7';
  if (!raw) {
    throw new Error('BW_BENCH_RAW is not set: start this with `npm run bench:latency`');
  }
  const extensionDevelopmentPath = path.resolve(__dirname, '../../../');
  const cachePath = vscodeTestCache.resolveVscodeTestCache({ repoRoot: extensionDevelopmentPath, env: process.env });
  const deadlineMs = vscodeTestCache.downloadDeadlineMs(process.env);
  const sealed = testEnv.createTestEnv();
  testEnv.sealProcessEnv(sealed.env);
  try {
    const vscodeExecutablePath = vscodeTestCache.resolveExecutable(
      await vscodeTestCache.withDeadline(downloadAndUnzipVSCode({ cachePath, extensionDevelopmentPath, timeout: 120_000 }), deadlineMs, 'VS Code download'),
    );
    const userDataDir = path.join(sealed.runDir, 'vscode-user-data');
    const extensionsDir = path.join(sealed.runDir, 'vscode-extensions');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(extensionsDir, { recursive: true });
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath,
      extensionTestsPath: path.resolve(__dirname, './index'),
      launchArgs: ['--user-data-dir', userDataDir, `--extensions-dir=${extensionsDir}`],
      extensionTestsEnv: { BW_BENCH_RAW: raw, BW_BENCH_RUNS: runs, BW_DEMO_STORAGE: userDataDir },
    });
  } finally {
    sealed.cleanup();
  }
}

main().catch((err) => {
  console.error('Failed to run the latency bench', err);
  process.exit(1);
});
