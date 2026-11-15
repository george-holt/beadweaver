/**
 * VS Code UI screenshot capture for bw-hjrn.16: the sidebar's Dispatch strip showing the Window/Week capacity
 * meters, whatever reading this run's extension host has (a set one through BW_DEMO_CAPACITY, or none). Run once
 * per source by scripts/demo/run-strip-capacity-demo.js.
 *
 * Run via: npm run demo:strip-capacity
 * Output:  <BW_DEMO_OUT>/ 01-sidebar.png (the whole window: sidebar strip, no Dispatch panel open, status bar),
 *          02-sidebar.png (the sidebar alone, strip included) and status-bar.txt (the status item's text).
 */
import * as fs from 'fs';
import * as path from 'path';
import { ActivityBar, By, StatusBar, VSBrowser, Workbench, until } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-hjrn.16');

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

suite('bw-hjrn.16 Demo Capture: the capacity meters in the sidebar strip', function () {
  this.timeout(180_000);

  suiteSetup(async function () {
    this.timeout(60_000);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000); // let the extension activate and read beads
  });

  test('01-sidebar-strip-meters', async function () {
    const workbench = new Workbench();
    await workbench.executeCommand('View: Close All Editors').catch(() => undefined);
    await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);
    const control = await new ActivityBar().getViewControl('Beadweaver');
    await control!.openView();
    await sleep(5000); // a set reading is polled every second; give the strip its first post
    const driver = VSBrowser.instance.driver;
    fs.writeFileSync(path.join(OUT_DIR, '01-sidebar.png'), Buffer.from(await driver.takeScreenshot(), 'base64'));

    let statusText = '';
    for (const item of await new StatusBar().getItems()) {
      const text = (await item.getText().catch(() => '')).trim();
      if (/need the user/.test(text)) {
        statusText = text;
        break;
      }
    }
    fs.writeFileSync(path.join(OUT_DIR, 'status-bar.txt'), statusText + '\n');

    // The strip is a sidebar webview view, which extest's WebView (editor webviews) does not locate; the sidebar
    // part itself is cropped instead, strip and all.
    const sidebar = await driver.wait(until.elementLocated(By.id('workbench.parts.sidebar')), 20_000);
    fs.writeFileSync(path.join(OUT_DIR, '02-sidebar.png'), Buffer.from(await sidebar.takeScreenshot(), 'base64'));
    console.log(`  Status bar: ${statusText}`);
  });
});
