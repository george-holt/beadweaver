import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { shellProcessRunner, upperDriveLetter } from '../../../dispatch/processRunner';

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

  // bw-rdcs.18: a headless session's output is otherwise discarded, which made a failed session undiagnosable.
  test('saves stdout and stderr to the log file and reports the exit status', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-run-'));
    const log = path.join(dir, 'logs', 'bw-a.log');
    const code = await new Promise<number | undefined>((resolve) =>
      shellProcessRunner.spawn('node -e "console.log(1+1); console.error(7); process.exit(3)"', dir, resolve, log),
    );
    assert.strictEqual(code, 3);
    const text = fs.readFileSync(log, 'utf8');
    assert.match(text, /^2/m);
    assert.match(text, /^7/m);
  });

  test('a command that cannot start reports no status but still leaves a log', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-run-'));
    const log = path.join(dir, 'x.log');
    const code = await new Promise<number | undefined>((resolve) => shellProcessRunner.spawn('definitely-not-a-command-bw', dir, resolve, log));
    assert.notStrictEqual(code, 0);
    assert.ok(fs.existsSync(log));
  });

  // bw-hkcn: claude finds a project's uncommitted .claude/commands only when the cwd's drive letter is upper-case.
  test('upperDriveLetter upper-cases a leading drive letter and leaves other paths alone', () => {
    assert.strictEqual(upperDriveLetter('c:/Users/x/wt'), 'C:/Users/x/wt');
    assert.strictEqual(upperDriveLetter('d:\a\b'), 'D:\a\b');
    assert.strictEqual(upperDriveLetter('C:/already'), 'C:/already');
    assert.strictEqual(upperDriveLetter('/home/x'), '/home/x');
    assert.strictEqual(upperDriveLetter('relative/c:/x'), 'relative/c:/x');
  });

  test('a lower-case drive letter in the cwd reaches the process upper-cased', async function () {
    if (process.platform !== 'win32') {
      this.skip();
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-run-'));
    const lower = dir[0].toLowerCase() + dir.slice(1);
    await exited((done) => shellProcessRunner.spawn('node -e "require(\'fs\').writeFileSync(\'ran.txt\', process.cwd())"', lower, done));
    assert.strictEqual(fs.readFileSync(path.join(dir, 'ran.txt'), 'utf8')[0], dir[0].toUpperCase());
  });
});
