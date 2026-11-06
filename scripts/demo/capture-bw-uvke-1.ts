/**
 * VS Code UI screenshot capture for bw-uvke.1: the Gates page (`Beadweaver: Show Gates`) in a real VS Code window,
 * drawn from the demo workspace's real project settings (here: none, so today's defaults).
 *
 * Run via: npm run demo:capture-gates
 * Output:  <BW_DEMO_OUT>/ 01-gates-page.png (whole window), default docs/demos/bw-uvke.1/
 */
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-uvke.1');

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('bw-uvke.1 Demo Capture: the Gates page', function () {
  this.timeout(300_000);

  suiteSetup(async function () {
    this.timeout(120_000);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000);
  });

  test('01-gates-page', async function () {
    const workbench = new Workbench();
    await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);
    await workbench.executeCommand('Beadweaver: Show Gates');
    // Zoom out so the whole page, down to the last stage, is in one screenshot.
    for (let i = 0; i < 4; i++) {
      await workbench.executeCommand('View: Zoom Out');
    }
    await sleep(4000);
    fs.writeFileSync(path.join(OUT_DIR, '01-gates-page.png'), Buffer.from(await VSBrowser.instance.driver.takeScreenshot(), 'base64'));
  });
});
