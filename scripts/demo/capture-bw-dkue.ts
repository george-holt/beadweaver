/**
 * VS Code UI screenshot capture for bw-dkue: local main stuck behind origin, shown persistently in the status bar
 * with the blocking dirty file, then cleared once local main catches up.
 *
 * The stuck state is real git, not a stub: the demo workspace (a git repo on main) gets a bare origin, a commit
 * landed on origin from a second clone that touches docs/script.md (what the merge queue's push does), and a
 * dirty local edit of the same file (what blocks the queue's fast-forward). The extension's 30 s poll picks it up.
 *
 * Run via: npm run demo:capture-bw-dkue
 * Output:  <BW_DEMO_OUT>/ 01-stuck.png (whole window, status bar), 02-stuck-statusbar.png (status bar alone),
 *          03-cleared.png (after the fast-forward), statusbar.txt (the status item's text each time).
 */
import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { By, StatusBar, VSBrowser, Workbench, until } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-dkue');
const REPO = process.env.BW_DEMO_PATH ?? '';
const POLL_WAIT_MS = 40_000; // the extension polls every 30 s

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=demo', '-c', 'user.email=demo@example.com', ...args], { encoding: 'utf8', windowsHide: true }).trim();

async function statusText(): Promise<string> {
  for (const item of await new StatusBar().getItems()) {
    const text = (await item.getText().catch(() => '')).trim();
    if (/need the user/.test(text)) {
      return text;
    }
  }
  return '(no status item)';
}

suite('bw-dkue Demo Capture: local main behind origin, in the status bar', function () {
  this.timeout(300_000);

  suiteSetup(async function () {
    this.timeout(120_000);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000);
  });

  test('01-stuck-then-cleared', async function () {
    assert.ok(REPO, 'BW_DEMO_PATH names the demo workspace');
    const driver = VSBrowser.instance.driver;
    const workbench = new Workbench();
    await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);

    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-dkue-demo-'));
    const origin = path.join(scratch, 'origin.git');
    const other = path.join(scratch, 'other');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { windowsHide: true });
    git(REPO, 'remote', 'add', 'origin', origin);
    fs.mkdirSync(path.join(REPO, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(REPO, 'docs', 'script.md'), 'narration v1\n');
    git(REPO, 'add', 'docs/script.md');
    git(REPO, 'commit', '-q', '-m', 'add script');
    git(REPO, 'push', '-q', 'origin', 'main');
    execFileSync('git', ['clone', '-q', origin, other], { windowsHide: true });
    for (let i = 1; i <= 3; i++) {
      fs.writeFileSync(path.join(other, 'docs', 'script.md'), `narration v${i + 1}\n`);
      git(other, 'commit', '-q', '-am', `merged bead ${i}`);
    }
    git(other, 'push', '-q', 'origin', 'main');
    git(REPO, 'fetch', '-q', 'origin');
    fs.writeFileSync(path.join(REPO, 'docs', 'script.md'), 'narration, edited by hand and never committed\n');

    await sleep(POLL_WAIT_MS);
    fs.writeFileSync(path.join(OUT_DIR, '01-stuck.png'), Buffer.from(await driver.takeScreenshot(), 'base64'));
    const bar = await driver.wait(until.elementLocated(By.id('workbench.parts.statusbar')), 20_000);
    fs.writeFileSync(path.join(OUT_DIR, '02-stuck-statusbar.png'), Buffer.from(await bar.takeScreenshot(), 'base64'));
    const stuck = await statusText();

    // The one-step fix from the tooltip: commit the change, then fast-forward.
    git(REPO, 'checkout', '-q', '--', 'docs/script.md');
    git(REPO, 'merge', '-q', '--ff-only', 'origin/main');
    await sleep(POLL_WAIT_MS);
    fs.writeFileSync(path.join(OUT_DIR, '03-cleared.png'), Buffer.from(await bar.takeScreenshot(), 'base64'));
    const cleared = await statusText();

    fs.writeFileSync(path.join(OUT_DIR, 'statusbar.txt'), `Stuck:   ${stuck}\nCleared: ${cleared}\n`);
    console.log(`  Stuck:   ${stuck}\n  Cleared: ${cleared}`);
  });
});
