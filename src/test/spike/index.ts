import * as path from 'path';
import Mocha from 'mocha';

/** Runs one spike spec, chosen by BW_SPIKE_SUITE, not the full test suite. */
export async function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'tdd', color: true, timeout: 10 * 60 * 1000 });
  const suite = process.env.BW_SPIKE_SUITE ?? '';
  if (!suite) {
    throw new Error('BW_SPIKE_SUITE not set; run through scripts/spike/run-reload-spike.js');
  }
  mocha.addFile(path.resolve(__dirname, `${suite}.spike.js`));
  await new Promise<void>((resolve, reject) => {
    mocha.run((failures) => (failures > 0 ? reject(new Error(`${failures} spike checks failed.`)) : resolve()));
  });
}
