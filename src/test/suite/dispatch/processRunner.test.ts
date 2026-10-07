import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { shellProcessRunner } from '../../../dispatch/processRunner';

const exited = (run: (onExit: () => void) => void) => new Promise<void>((resolve) => run(resolve));

suite('shellProcessRunner (bw-rdcs.2)', () => {
  test('runs the command line in the cwd, headless, and reports the exit', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-run-'));
    await exited((done) => shellProcessRunner.spawn('node -e "require(\'fs\').writeFileSync(\'ran.txt\', process.cwd())"', dir, done));
    assert.strictEqual(fs.readFileSync(path.join(dir, 'ran.txt'), 'utf8').toLowerCase(), fs.realpathSync(dir).toLowerCase());
  });

  test('a command that fails or cannot start still reports the exit, once', async () => {
    let n = 0;
    await exited((done) => shellProcessRunner.spawn('node -e "process.exit(3)"', os.tmpdir(), () => { n++; done(); }));
    await exited((done) => shellProcessRunner.spawn('definitely-not-a-command-bw', os.tmpdir(), () => { n++; done(); }));
    await new Promise((r) => setTimeout(r, 200));
    assert.strictEqual(n, 2);
  });
});
