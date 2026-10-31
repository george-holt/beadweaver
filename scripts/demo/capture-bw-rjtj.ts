/**
 * VS Code UI screenshot capture for bw-rjtj: the Dispatch panel's Now tab with the same three groups as Active Beads --
 * Needs You (one flat list, no sub-groups), Working and Done -- next to the sidebar's own Needs You rows.
 *
 * Run via: npm run demo:capture-bw-rjtj
 * Output:  docs/demos/bw-rjtj/screenshots/ (plus the Now tab's column text, as rows.txt)
 */
import * as fs from 'fs';
import * as path from 'path';
import { ActivityBar, By, until, VSBrowser, WebView, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-rjtj');
const SCREENSHOTS_DIR = path.join(OUT_DIR, 'screenshots');
const SETTLE = 2500;
const LONG_SETTLE = 4000;

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

suite('bw-rjtj Demo Capture: the Now tab as Needs You / Working / Done', function () {
  this.timeout(120_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(60_000);
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    workbench = new Workbench();
  });

  test('01-now-tab-three-columns', async function () {
    const control = await new ActivityBar().getViewControl('Beadweaver');
    await control?.openView();
    await sleep(SETTLE);
    await workbench.executeCommand('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
    await workbench.executeCommand('Beadweaver: Open Dispatch');
    await sleep(SETTLE * 2);
    const driver = VSBrowser.instance.driver;
    const web = new WebView();
    await web.switchToFrame(20_000);
    const nowTab = await driver.wait(until.elementLocated(By.xpath("//div[contains(@class,'tabs')]/button[normalize-space()='Now']")), 20_000);
    await nowTab.click();
    await driver.wait(until.elementLocated(By.css('section.now-needsyou')), 20_000);
    await sleep(SETTLE);
    const texts: string[] = [];
    for (const sel of ['section.now-needsyou', 'section.now-inflight', 'section.now-landed']) {
      texts.push(await (await driver.findElement(By.css(sel))).getText());
    }
    fs.writeFileSync(path.join(OUT_DIR, 'rows.txt'), texts.join('\n\n---\n\n') + '\n');
    console.log(`  Columns:\n${texts.join('\n---\n')}`);
    await web.switchBack();
    await screenshot('01-now-tab-three-columns');
  });
});
