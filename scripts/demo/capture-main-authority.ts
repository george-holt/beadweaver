/**
 * VS Code capture for bw-mjzh.11, the epic bw-mjzh demo: working on main in your own clone (docs/design/main-authority.md).
 *
 * The scenes (main-authority-scenes.js) run the product's own merge queue and settings reader over real git in the demo
 * workspace, which is the clone the Beadweaver extension is watching; after each one the transcript of what git answered
 * is opened in the editor and the window is photographed. The last scene is the extension's own: the status bar's
 * "behind what landed" hint, Update main refused over the hand edit scene 1 left, then done, and Sync with origin.
 *
 * Run via: npm run demo:capture -- main-authority   (scripts/demo/capture-scenarios.js maps the name to this script)
 * Output:  <BW_DEMO_OUT>/ 01..05-*.png + .txt (scene, transcript), 06-*.png (the cockpit), main-authority.gif (every shot in order).
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { By, StatusBar, VSBrowser, Workbench, until } from 'vscode-extension-tester';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const scenes = require('../../scripts/demo/main-authority-scenes.js');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const gif = require('../../scripts/demo/gif.js');

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-mjzh');
const REPO = process.env.BW_DEMO_PATH ?? '';
const POLL_WAIT_MS = 40_000; // the extension reads the landed-ref state every 30 s
const SETTLE = 3000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function statusText(): Promise<string> {
  for (const item of await new StatusBar().getItems()) {
    const text = (await item.getText().catch(() => '')).trim();
    if (/need the user|behind what landed/.test(text)) {
      return text;
    }
  }
  return '(no status item)';
}

suite('bw-mjzh.11 Demo Capture: working on main in your own clone', function () {
  this.timeout(600_000);
  const frames: Buffer[] = [];

  suiteSetup(async function () {
    this.timeout(120_000);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000);
  });

  suiteTeardown(() => {
    if (frames.length > 0) {
      const decoded = frames.map((f) => () => gif.decodePng(f));
      fs.writeFileSync(path.join(OUT_DIR, 'main-authority.gif'), gif.encodeGif(decoded, 200, 1000));
    }
  });

  test('01-to-06 the scenes', async function () {
    assert.ok(REPO, 'BW_DEMO_PATH names the demo workspace');
    const driver = VSBrowser.instance.driver;
    const workbench = new Workbench();
    const shot = async (name: string): Promise<void> => {
      const png = Buffer.from(await driver.takeScreenshot(), 'base64');
      fs.writeFileSync(path.join(OUT_DIR, `${name}.png`), png);
      frames.push(png);
    };
    await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);

    const world = scenes.createWorld({ repo: REPO });
    try {
      for (const scene of scenes.SCENES) {
        const transcript: string = await scene.run(world);
        const file = path.join(OUT_DIR, `${scene.id}.txt`);
        fs.writeFileSync(file, `# ${scene.title}\n# answers: ${scene.problem}\n\n${transcript}`);
        await VSBrowser.instance.openResources(file);
        await sleep(SETTLE);
        await shot(scene.id);
      }

      // The extension's own scene. Local main has not moved through any of this; what landed is several lands ahead of it.
      await sleep(POLL_WAIT_MS);
      await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);
      await shot('06a-main-behind');
      const bar = await driver.wait(until.elementLocated(By.id('workbench.parts.statusbar')), 20_000);
      fs.writeFileSync(path.join(OUT_DIR, '06b-behind-statusbar.png'), Buffer.from(await bar.takeScreenshot(), 'base64'));
      const behind = await statusText();
      assert.match(behind, /behind what landed/, `the status bar says main is behind what landed: ${behind}`);

      // Scene 1 left a hand edit in shared.txt, a file the lands touched: Update main refuses and names it.
      const mainBefore = scenes.git(REPO, 'rev-parse', 'main');
      await workbench.executeCommand('Beadweaver: Update main');
      await sleep(SETTLE);
      await shot('06c-update-main-refused');
      assert.strictEqual(scenes.git(REPO, 'rev-parse', 'main'), mainBefore, 'a refused Update main moved nothing');

      await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);
      scenes.git(REPO, 'checkout', '-q', '--', 'shared.txt');
      await workbench.executeCommand('Beadweaver: Update main');
      await sleep(SETTLE);
      await shot('06d-update-main-done');
      assert.strictEqual(scenes.git(REPO, 'rev-parse', 'main'), world.landedRef(), 'main is level with what landed');
      await sleep(SETTLE);
      fs.writeFileSync(path.join(OUT_DIR, '06e-cleared-statusbar.png'), Buffer.from(await bar.takeScreenshot(), 'base64'));
      const cleared = await statusText();

      await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);
      await workbench.executeCommand('Beadweaver: Sync with origin');
      await sleep(SETTLE);
      await shot('06f-sync-with-origin');

      fs.writeFileSync(path.join(OUT_DIR, 'statusbar.txt'), `Behind:  ${behind}\nCleared: ${cleared}\n`);
      console.log(`  Behind:  ${behind}\n  Cleared: ${cleared}`);
    } finally {
      // The world's scratch (origin, teammate clone, bead worktrees) goes; the demo workspace is the run's to clean up.
      try {
        scenes.git(REPO, 'worktree', 'prune');
      } catch {
        /* the workspace is removed with the run */
      }
    }
  });
});
