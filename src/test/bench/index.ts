import * as fs from 'fs';
import * as path from 'path';
import Mocha from 'mocha';

/** The bench's mocha entry (bw-pjwd.7): loads every `*.bench.js` beside it. `npm test` never reaches this folder. */
export async function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'tdd', color: false, timeout: 10 * 60 * 1000 });
  for (const f of fs.readdirSync(__dirname)) {
    if (f.endsWith('.bench.js')) {
      mocha.addFile(path.resolve(__dirname, f));
    }
  }
  const failures = await new Promise<number>((resolve) => mocha.run(resolve));
  if (failures > 0) {
    throw new Error(`${failures} bench step(s) failed`);
  }
}
