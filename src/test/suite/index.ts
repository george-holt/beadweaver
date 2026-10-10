import * as fs from 'fs';
import * as path from 'path';
import Mocha from 'mocha';

/**
 * Mocha defaults to 2 s, which the real-git suites (mergeGit, beadWorkspaces, verifyWorkspace,
 * mergeWatcher) exceed on a cold, loaded machine: bw-wxxb reproduced 7 timeouts under CPU load.
 * Tests that need longer still set their own this.timeout(); a real hang fails at this bound.
 */
const DEFAULT_TEST_TIMEOUT_MS = 30000;

export async function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'tdd', color: true, timeout: DEFAULT_TEST_TIMEOUT_MS });
  if (process.env.BW_TEST_GREP) {
    mocha.grep(process.env.BW_TEST_GREP); // a targeted run: BW_TEST_GREP='takeOverBead|Attach' npm test
  }
  const testsRoot = __dirname;
  for (const file of fs.readdirSync(testsRoot, { recursive: true }) as string[]) {
    if (file.endsWith('.test.js')) {
      mocha.addFile(path.resolve(testsRoot, file));
    }
  }
  await new Promise<void>((resolve, reject) => {
    mocha.run((failures) =>
      failures > 0 ? reject(new Error(`${failures} tests failed.`)) : resolve(),
    );
  });
}
