/**
 * VS Code UI screenshot capture for bw-uang: the one notice for a bead store that syncs to the code remote, and its two
 * choices (docs/design/stealth.md "No refs/dolt/data").
 *
 * The state is real: the demo workspace gets a bare scratch origin as `origin` and `sync.remote` in its bd config set to that
 * same origin, then the window reloads so the extension activates onto it and shows the notice, as it does for a user whose
 * store already syncs. Move to a backup then backs up to a scratch folder (a Dolt file remote) and clears `sync.remote`.
 * Nothing leaves the machine; the workspace and every folder are scratch.
 *
 * Run via: npm run demo:capture-bw-uang
 * Output:  <BW_DEMO_OUT>/ 01-notice.png (the toast with Move to a backup and Keep syncing), 02-destination.png (the
 *          destination box), 03-moved.png (after the backup succeeded and the sync stopped), config-after.txt.
 */
import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { InputBox, Notification, VSBrowser, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-uang');
const REPO = process.env.BW_DEMO_PATH ?? '';
const SETTLE = 4000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=demo', '-c', 'user.email=demo@example.com', ...args], { encoding: 'utf8', windowsHide: true }).trim();

async function findNotice(workbench: Workbench, timeoutMs: number): Promise<Notification | undefined> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    for (const n of await workbench.getNotifications().catch(() => [])) {
      if (/syncs to the code remote/.test(await n.getMessage().catch(() => ''))) {
        return n;
      }
    }
    await sleep(1000);
  }
  return undefined;
}

suite('bw-uang Demo Capture: the sync-to-code-remote notice and Move to a backup', function () {
  this.timeout(300_000);

  suiteSetup(async function () {
    this.timeout(120_000);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000);
  });

  test('01-notice-then-move', async function () {
    assert.ok(REPO, 'BW_DEMO_PATH names the demo workspace');
    const driver = VSBrowser.instance.driver;
    const workbench = new Workbench();
    const shot = async (name: string): Promise<void> => {
      fs.writeFileSync(path.join(OUT_DIR, `${name}.png`), Buffer.from(await driver.takeScreenshot(), 'base64'));
    };
    await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);

    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-uang-demo-'));
    const origin = path.join(scratch, 'origin.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { windowsHide: true });
    const originUrl = `https://github.com/example-team/${path.basename(REPO)}.git`;
    git(REPO, 'remote', 'add', 'origin', originUrl);
    const configPath = path.join(REPO, '.beads', 'config.yaml');
    fs.appendFileSync(configPath, `\nsync.remote: "git+${originUrl}"\n`);

    // Activate onto the seeded store: the notice is shown at activation.
    let notice: Notification | undefined;
    for (let attempt = 0; attempt < 3 && !notice; attempt++) {
      await new Workbench().executeCommand('Developer: Reload Window');
      await sleep(15_000);
      await VSBrowser.instance.waitForWorkbench();
      notice = await findNotice(new Workbench(), 45_000);
    }
    if (!notice) {
      await shot('00-no-notice');
      console.log(`  config.yaml: ${fs.readFileSync(configPath, 'utf8').slice(-300)}\n  origin: ${git(REPO, 'remote', 'get-url', 'origin')}\n  .beads: ${fs.readdirSync(path.join(REPO, '.beads')).join(',')}`);
    }
    assert.ok(notice, 'the sync notice is shown');
    await shot('01-notice');

    await notice.takeAction('Move to a backup');
    const input = await InputBox.create(30_000);
    const dest = path.join(scratch, 'backup');
    fs.mkdirSync(dest, { recursive: true });
    await input.setText(`file:///${dest.replace(/\\/g, '/')}`);
    await shot('02-destination');
    await input.confirm();
    // The backup is a real Dolt push and takes a while; the sync stops only once it has succeeded.
    const end = Date.now() + 150_000;
    while (Date.now() < end && /^sync\.remote:/m.test(fs.readFileSync(configPath, 'utf8'))) {
      await sleep(2000);
    }
    await sleep(1500); // the result toast shows right after the sync is cleared, and fades after a few seconds
    await shot('03-moved');
    const after = fs.readFileSync(configPath, 'utf8');
    fs.writeFileSync(path.join(OUT_DIR, 'config-after.txt'), after);
    console.log(`  sync.remote after: ${/^sync\.remote:/m.test(after) ? 'still set' : 'cleared'}`);
  });
});
