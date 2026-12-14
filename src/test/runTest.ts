import * as fs from 'fs';
import * as path from 'path';
import { downloadAndUnzipVSCode, runTests } from '@vscode/test-electron';

// Plain JS shared with scripts/run-script-tests.js (bw-qhru.2); see docs/testing.md "Sealed-off test environment".
// eslint-disable-next-line @typescript-eslint/no-var-requires
const testEnv = require('../../scripts/test-env.js') as {
  createTestEnv(): { env: NodeJS.ProcessEnv; runDir: string; cleanup(): number; ownWrites(): string[] };
  sealProcessEnv(env: NodeJS.ProcessEnv): void;
  snapshotLeaks(): unknown;
  assertNoLeaks(before: unknown, opts: { ownWrites: string[] }): void;
};
// bw-zdns: so `npm test`'s window also lands on the project's default/overridden monitor.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { resolveScreenEnv } = require('../../scripts/demo/screen-helper.js') as {
  resolveScreenEnv(opts?: { choice?: string }): Record<string, string>;
};
// bw-yjqx: a worktree shares the main checkout's VS Code download, and the download has a hard deadline.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const vscodeTestCache = require('../../scripts/vscode-test-cache.js') as {
  resolveVscodeTestCache(opts: { repoRoot: string; env?: NodeJS.ProcessEnv }): string;
  downloadDeadlineMs(env?: NodeJS.ProcessEnv): number;
  withDeadline<T>(promise: Promise<T>, ms: number, label: string): Promise<T>;
  resolveExecutable(executablePath: string): string;
};

// eslint-disable-next-line @typescript-eslint/no-var-requires
const quarantine = require('../../scripts/quarantine.js') as {
  settle(opts: { tier: string; status: number; cwd: string; log: Record<'log' | 'warn' | 'error', (m: string) => unknown> }): number;
};

// bw-jbnb.7: a machine-wide test slot, so concurrent runs across sessions queue instead of piling up VS Code instances.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const testSlot = require('../../scripts/test-slot.js') as {
  acquire(opts: { cwd: string }): Promise<{ release(): void }>;
};

// bw-fuyk: a macOS VS Code whose tests are over but whose window stays open must not hold this run until the job times out.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const doneWatch = require('../../scripts/vscode-done-watch.js') as {
  DONE_ENV: string;
  untilDone<T>(run: Promise<T>, doneFile: string, opts?: { state?: { orphaned?: boolean } }): Promise<T | undefined>;
};
const watchState: { orphaned?: boolean } = {};
// bw-bygh: on macOS the directly started VS Code is never the active app; this activates it every few seconds (scripts/mac-activate.js).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const macActivate = require('../../scripts/mac-activate.js') as { keepFrontmost(executablePath: string): () => void };

/**
 * macOS-only VS Code launch switches (bw-bygh); empty elsewhere.
 * --use-mock-keychain: the sealed run sets HOME to an empty folder (scripts/test-env.js), so macOS finds no login keychain, and
 * Electron's network service and safeStorage then wait on a keychain dialog nobody can see. Every test that needs the main process
 * (a webview page, an editor tab, the clipboard) timed out on the hosted runner while tests inside the extension host passed.
 * Electron's own macOS tests use this switch for the same reason.
 * The Chromium log file was empty in run 49188129649; kept in case another switch makes it useful.
 */
function chromiumLogArgs(userDataDir: string): string[] {
  if (process.platform !== 'darwin') return [];
  const logs = path.join(userDataDir, 'logs');
  fs.mkdirSync(logs, { recursive: true });
  return ['--use-mock-keychain', '--enable-logging', `--log-file=${path.join(logs, 'chromium.log')}`];
}

async function main(): Promise<void> {
  // bw-qhru.4: `--tier=unit|integration|all` (npm scripts cannot set env vars portably); BW_TEST_TIER also works; default unit.
  const tierArg = process.argv.find((a) => a.startsWith('--tier='))?.slice('--tier='.length);
  const tier = tierArg ?? process.env.BW_TEST_TIER ?? 'unit';
  // bw-eawb: `npm test -- --grep <pattern>` (or `--grep=<pattern>`) narrows the run like BW_TEST_GREP, which it sets;
  // BW_TEST_GREP is in the sealed environment's allowlist, so it survives the seal below.
  const grepAt = process.argv.findIndex((a) => a === '--grep' || a.startsWith('--grep='));
  if (grepAt >= 0) {
    const arg = process.argv[grepAt];
    process.env.BW_TEST_GREP = arg === '--grep' ? (process.argv[grepAt + 1] ?? '') : arg.slice('--grep='.length);
  }
  // BW_DEMO_SCREEN isn't in the sealed environment's own allowlist (it identifies nothing), so read it before
  // sealing replaces process.env, or an override would silently be lost.
  const screenChoice = process.env.BW_DEMO_SCREEN;
  // Same reasoning: read before the seal, so scripts/promote/lib.js can point the download at a cache outside
  // its throwaway checkout (bw-qsvx) without it needing to survive the sealed environment's allowlist. Unset, a
  // linked worktree uses the main checkout's .vscode-test rather than downloading into its own (bw-yjqx).
  const extensionDevelopmentPath = path.resolve(__dirname, '../../');
  const cachePath = vscodeTestCache.resolveVscodeTestCache({ repoRoot: extensionDevelopmentPath, env: process.env });
  const deadlineMs = vscodeTestCache.downloadDeadlineMs(process.env);
  // bw-hgax: a quarantine entry whose bead is closed fails the run. bd needs the real environment, so it is read
  // before the seal; the messages are kept for the end, where they are not lost above the suite's own output.
  const closedMessages: string[] = [];
  const keep = (m: string): number => closedMessages.push(m);
  const closedStatus = quarantine.settle({ tier, status: 0, cwd: extensionDevelopmentPath, log: { log: keep, warn: keep, error: keep } });
  // Taken before the seal: it runs git, and reads machine.json and the project's settings from the real home.
  const slot = await testSlot.acquire({ cwd: extensionDevelopmentPath });
  // Snapshot the real machine before the environment is replaced (os.homedir() reads USERPROFILE).
  const before = testEnv.snapshotLeaks();
  const sealed = testEnv.createTestEnv();
  // runTests spawns VS Code with process.env merged in, so the sealed environment replaces process.env itself.
  // That also drops ELECTRON_RUN_AS_NODE, which VS Code-hosted terminals set and which makes the downloaded
  // binary reject its own flags.
  testEnv.sealProcessEnv(sealed.env);
  process.env.BW_TEST_TIER = tier;
  let failure: unknown;
  let stopActivating = (): void => undefined;
  try {
    console.log(`VS Code test cache: ${cachePath}`);
    // @vscode/test-electron's own default (15s) is an idle timeout on the VS Code archive download, not a
    // total one (it resets on every chunk); a throwaway checkout with no cachePath downloads 300+MB fresh
    // every run, and a brief stall on an otherwise-fine connection was enough to exhaust its 3 retries.
    // An open connection that sends nothing never trips it either (bw-yjqx: two runs hung 36 minutes), so the
    // whole download also runs under a hard deadline.
    const vscodeExecutablePath = vscodeTestCache.resolveExecutable(
      await vscodeTestCache.withDeadline(
        // extensionDevelopmentPath: the version is inferred from its engines.vscode, as runTests would.
        downloadAndUnzipVSCode({ cachePath, extensionDevelopmentPath, timeout: 120_000 }),
        deadlineMs,
        'VS Code download',
      ),
    );
    const extensionTestsPath = path.resolve(__dirname, './suite/index');
    // bw-zdns: our own --user-data-dir (not the default, shared .vscode-test/user-data) so moveWindowFromEnv,
    // called from inside the extension host (suite/index.ts), can find this exact run's window.
    const userDataDir = path.join(sealed.runDir, 'vscode-user-data');
    fs.mkdirSync(userDataDir, { recursive: true });
    // bw-yjqx: test-electron otherwise adds --extensions-dir=<cwd>/.vscode-test/extensions, leaving a .vscode-test
    // in every worktree even though the download now lives in the main checkout.
    const extensionsDir = path.join(sealed.runDir, 'vscode-extensions');
    fs.mkdirSync(extensionsDir, { recursive: true });
    const doneFile = path.join(sealed.runDir, 'tests-done.json');
    stopActivating = macActivate.keepFrontmost(vscodeExecutablePath);
    await doneWatch.untilDone(
      runTests({
        vscodeExecutablePath,
        extensionDevelopmentPath,
        extensionTestsPath,
        // bw-bygh: on macOS also have Chromium write its console messages and errors (every window and webview) to
        // <user data>/logs/chromium.log, which the suite copies into the CI artifact: a webview page there never runs and nothing
        // else says why.
        launchArgs: ['--user-data-dir', userDataDir, `--extensions-dir=${extensionsDir}`, ...chromiumLogArgs(userDataDir)],
        extensionTestsEnv: { ...resolveScreenEnv({ choice: screenChoice }), BW_DEMO_STORAGE: userDataDir, [doneWatch.DONE_ENV]: doneFile },
      }),
      doneFile,
      { state: watchState },
    );
  } catch (e) {
    failure = e;
  } finally {
    stopActivating();
    slot.release();
    console.log(`sealed test environment: ${sealed.cleanup()} bw-* scratch folder(s) created in the run temp, removed with it`);
  }
  for (const m of closedMessages) console.error(m);
  if (failure) throw failure;
  if (closedStatus !== 0) throw new Error('the quarantine list names a closed bead (above)');
  // Only bw-* temp entries the extension host recorded (scripts/leak-hook.js, installed by suite/index.ts) fail the
  // run; ones other sessions created meanwhile are warned about (bw-snxn).
  testEnv.assertNoLeaks(before, { ownWrites: sealed.ownWrites() });
}

main().then(() => {
  if (watchState.orphaned) {
    process.exit(0); // VS Code was left running with no window (macOS); it would keep this process alive
  }
}, (err) => {
  console.error('Failed to run tests', err);
  process.exit(1);
});
