/**
 * VS Code UI screenshot capture for bw-tgnf: the Dispatch panel's Window/Week capacity meters, whatever reading
 * this run's extension host has -- the live probe, or a set one through BW_DEMO_CAPACITY. Run once per source by
 * scripts/demo/run-capacity-override-demo.js, so the two captures show the same control fed two ways.
 *
 * Run via: npm run demo:capacity-override
 * Output:  <BW_DEMO_OUT>/screenshots/ (the whole window and the meters alone), plus meters.txt: each meter's
 *          tooltip, which names every data point it draws (used, reset time, time left, pace).
 */
import * as fs from 'fs';
import * as path from 'path';
import { By, VSBrowser, WebView, Workbench, until } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-tgnf');
const SCREENSHOTS_DIR = path.join(OUT_DIR, 'screenshots');

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

suite('bw-tgnf Demo Capture: the capacity meters, fed by the live probe or a set reading', function () {
  this.timeout(180_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(60_000);
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000); // let the extension activate and read beads
    workbench = new Workbench();
  });

  test('01-cockpit-capacity-meters', async function () {
    await workbench.executeCommand('Beadweaver: Open Dispatch');
    // The live probe fires once at activation and times out after 20s (capacity.ts); wait it out so the capture
    // shows what it resolved to. A set reading is there within a second either way.
    await sleep(25_000);
    const driver = VSBrowser.instance.driver;
    const img = await driver.takeScreenshot();
    fs.writeFileSync(path.join(SCREENSHOTS_DIR, '01-cockpit.png'), Buffer.from(img, 'base64'));
    const view = new WebView();
    await view.switchToFrame(20_000);
    const meters = await driver.wait(until.elementLocated(By.css('.capacity-meters')), 20_000);
    fs.writeFileSync(path.join(SCREENSHOTS_DIR, '02-capacity-meters.png'), Buffer.from(await meters.takeScreenshot(), 'base64'));
    const tooltips = await Promise.all((await meters.findElements(By.css('.capacity-meter'))).map((m) => m.getAttribute('title')));
    await view.switchBack();
    fs.writeFileSync(path.join(OUT_DIR, 'meters.txt'), tooltips.join('\n') + '\n');
    console.log(`  Meters:\n    ${tooltips.join('\n    ')}`);
  });
});
