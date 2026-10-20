/**
 * VS Code UI screenshot capture for bw-mqwq (epic bw-zttx): the delivery-metrics status bar item --
 * an icon and "N metric alerts" against a fixture breaches.json (never a real repo's ~/.beadweaver;
 * docs/testing.md), so a human can judge the item is readable without colour.
 *
 * Run via: npm run demo:metrics
 * Output:  docs/demos/bw-mqwq/screenshots/
 */
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench } from 'vscode-extension-tester';

const SCREENSHOTS_DIR = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/demos/bw-mqwq/screenshots');
const SETTLE = 3000;
const LONG_SETTLE = 6000;

function ensureDir(): void {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

async function screenshot(name: string): Promise<void> {
  const browser = VSBrowser.instance;
  const img = await browser.driver.takeScreenshot();
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

suite('Metrics Status Demo Capture (bw-mqwq)', function () {
  this.timeout(120_000);

  suiteSetup(async function () {
    this.timeout(60_000);
    ensureDir();
    const browser = VSBrowser.instance;
    await browser.waitForWorkbench();
    await sleep(LONG_SETTLE); // extension activation and the first metrics-breaches read
  });

  test('01-status-bar-metric-alerts', async function () {
    new Workbench();
    await sleep(SETTLE);
    await screenshot('01-status-bar-metric-alerts');
  });
});
