import * as path from 'path';
import Mocha from 'mocha';

/** Runs a demo script, not the test suite: BW_DEMO_SCRIPT (set by scripts/demo/run-*.js) names it, default the Lite v0 one. */
export async function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'tdd', color: true, timeout: 10 * 60 * 1000 });
  mocha.addFile(path.resolve(__dirname, process.env.BW_DEMO_SCRIPT ?? 'liteV0.demo.js'));
  await new Promise<void>((resolve, reject) => {
    mocha.run((failures) => (failures > 0 ? reject(new Error(`${failures} demo steps failed.`)) : resolve()));
  });
}
