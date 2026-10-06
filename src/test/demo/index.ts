import * as path from 'path';
import Mocha from 'mocha';

/** Runs the Lite v0 demo script (scripts/demo/run-lite-v0.js), not the test suite. */
export async function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'tdd', color: true, timeout: 10 * 60 * 1000 });
  mocha.addFile(path.resolve(__dirname, 'liteV0.demo.js'));
  await new Promise<void>((resolve, reject) => {
    mocha.run((failures) => (failures > 0 ? reject(new Error(`${failures} demo steps failed.`)) : resolve()));
  });
}
