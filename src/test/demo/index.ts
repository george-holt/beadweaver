import * as path from 'path';
import Mocha from 'mocha';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { moveWindowFromEnv } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'screen-helper.js')) as {
  moveWindowFromEnv(): void;
};

/** Runs a demo script, not the test suite: BW_DEMO_SCRIPT (set by scripts/demo/run-*.js) names it, default the Lite v0 one. */
export async function run(): Promise<void> {
  // bw-zdns: the window already exists (runTests only resolves when VS Code's host code calls back into
  // this `run()`), so no race/retry is needed, same as dispatch-layout-walkthrough.ts's own version.
  moveWindowFromEnv();
  const mocha = new Mocha({ ui: 'tdd', color: true, timeout: 10 * 60 * 1000 });
  mocha.addFile(path.resolve(__dirname, process.env.BW_DEMO_SCRIPT ?? 'liteV0.demo.js'));
  await new Promise<void>((resolve, reject) => {
    mocha.run((failures) => (failures > 0 ? reject(new Error(`${failures} demo steps failed.`)) : resolve()));
  });
}
