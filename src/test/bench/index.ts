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
  // bw-fuyk: what failed, with its message, since a macOS CI log carried only "2 bench step(s) failed".
  const why: string[] = [];
  const failures = await new Promise<number>((resolve) => {
    const runner = mocha.run(resolve);
    runner.on('fail', (test, err) => why.push(`${test.fullTitle()}: ${String(err?.stack ?? err).split('\n').slice(0, 6).join('\n')}`));
  });
  const detail = why.join('\n');
  // Tells the launcher the run is over, for a macOS VS Code that does not close its window (scripts/vscode-done-watch.js).
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  (require('../../../scripts/vscode-done-watch.js') as { signalDone(ok: boolean, env?: NodeJS.ProcessEnv, detail?: string): void }).signalDone(failures === 0, process.env, detail);
  if (failures > 0) {
    throw new Error(`${failures} bench step(s) failed\n${detail}`);
  }
}
