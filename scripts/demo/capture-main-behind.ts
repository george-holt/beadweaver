/**
 * VS Code UI screenshot capture for bw-mjzh.8: the human's main behind what landed (docs/design/main-authority.md 4.6),
 * shown in the status bar, with both verbs -- Update main (refused with the dirty path named, then fast-forwarding once
 * the tree is clean) and Sync with origin.
 *
 * The state is real git, not a stub: the demo workspace (a git repo on main) gets a bare origin, then three commits are
 * put on the integration ref (`refs/beadweaver/main`) the way the merge queue's land does, while the checked-out main
 * stays where it was. A hand edit of the file those lands touch is what makes Update main refuse.
 *
 * Run via: npm run demo:capture-main-behind
 * Output:  <BW_DEMO_OUT>/ 01-behind-blocked.png (window, status bar), 02-behind-statusbar.png (status bar alone),
 *          03-update-main-refused.png (the refusal naming the dirty path), 04-update-main-done.png (after the
 *          fast-forward), 05-cleared-statusbar.png, 06-sync-with-origin.png, statusbar.txt (the status item's text).
 */
import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { By, StatusBar, VSBrowser, Workbench, until } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-mjzh.8');
const REPO = process.env.BW_DEMO_PATH ?? '';
const POLL_WAIT_MS = 40_000; // the extension reads the state every 30 s; the verbs also refresh it at once
const SETTLE = 3000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=demo', '-c', 'user.email=demo@example.com', ...args], { encoding: 'utf8', windowsHide: true }).trim();

async function statusText(): Promise<string> {
  for (const item of await new StatusBar().getItems()) {
    const text = (await item.getText().catch(() => '')).trim();
    if (/need the user|behind what landed/.test(text)) {
      return text;
    }
  }
  return '(no status item)';
}

suite('bw-mjzh.8 Demo Capture: main behind what landed, Update main and Sync with origin', function () {
  this.timeout(300_000);

  suiteSetup(async function () {
    this.timeout(120_000);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000);
  });

  test('01-behind-then-updated', async function () {
    assert.ok(REPO, 'BW_DEMO_PATH names the demo workspace');
    const driver = VSBrowser.instance.driver;
    const workbench = new Workbench();
    const shot = async (name: string): Promise<void> => {
      fs.writeFileSync(path.join(OUT_DIR, `${name}.png`), Buffer.from(await driver.takeScreenshot(), 'base64'));
    };
    await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);

    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-mainbehind-demo-'));
    const origin = path.join(scratch, 'origin.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { windowsHide: true });
    fs.mkdirSync(path.join(REPO, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(REPO, 'docs', 'script.md'), 'narration v1\n');
    git(REPO, 'add', 'docs/script.md');
    git(REPO, 'commit', '-q', '-m', 'add script');
    git(REPO, 'remote', 'add', 'origin', origin);
    git(REPO, 'push', '-q', 'origin', 'main');

    // Three lands on the integration ref, as the queue makes them, in a detached worktree; the checked-out main is untouched.
    const lander = path.join(scratch, 'lander');
    git(REPO, 'update-ref', 'refs/beadweaver/main', 'HEAD');
    git(REPO, 'worktree', 'add', '-q', '--detach', lander, 'refs/beadweaver/main');
    for (let i = 1; i <= 3; i++) {
      fs.writeFileSync(path.join(lander, 'docs', 'script.md'), `narration v${i + 1}\n`);
      git(lander, 'commit', '-q', '-am', `merged bead ${i}`);
    }
    git(REPO, 'update-ref', 'refs/beadweaver/main', git(lander, 'rev-parse', 'HEAD'));
    git(REPO, 'worktree', 'remove', '--force', lander);
    git(REPO, 'push', '-q', 'origin', 'refs/beadweaver/main:refs/heads/main'); // origin carries it after every accepted push
    fs.writeFileSync(path.join(REPO, 'docs', 'script.md'), 'narration, edited by hand and never committed\n');

    await sleep(POLL_WAIT_MS);
    await shot('01-behind-blocked');
    const bar = await driver.wait(until.elementLocated(By.id('workbench.parts.statusbar')), 20_000);
    fs.writeFileSync(path.join(OUT_DIR, '02-behind-statusbar.png'), Buffer.from(await bar.takeScreenshot(), 'base64'));
    const blocked = await statusText();

    // Update main, refused: the checkout has changes, so nothing moves and the path is named.
    await workbench.executeCommand('Beadweaver: Update main');
    await sleep(SETTLE);
    await shot('03-update-main-refused');
    const mainBefore = git(REPO, 'rev-parse', 'main');

    // Clean the tree, then Update main fast-forwards through the checkout.
    await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);
    git(REPO, 'checkout', '-q', '--', 'docs/script.md');
    await workbench.executeCommand('Beadweaver: Update main');
    await sleep(SETTLE);
    await shot('04-update-main-done');
    const mainAfter = git(REPO, 'rev-parse', 'main');
    assert.notStrictEqual(mainAfter, mainBefore, 'Update main moved main');
    assert.strictEqual(mainAfter, git(REPO, 'rev-parse', 'refs/beadweaver/main'), 'main is level with what landed');
    await sleep(SETTLE);
    fs.writeFileSync(path.join(OUT_DIR, '05-cleared-statusbar.png'), Buffer.from(await bar.takeScreenshot(), 'base64'));
    const cleared = await statusText();

    // Sync with origin: the other verb, the one place origin is read.
    await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);
    await workbench.executeCommand('Beadweaver: Sync with origin');
    await sleep(SETTLE);
    await shot('06-sync-with-origin');

    fs.writeFileSync(path.join(OUT_DIR, 'statusbar.txt'), `Behind:  ${blocked}\nCleared: ${cleared}\n`);
    console.log(`  Behind:  ${blocked}\n  Cleared: ${cleared}`);
  });
});
