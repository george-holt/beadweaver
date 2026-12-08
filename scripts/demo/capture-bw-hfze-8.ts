/**
 * VS Code UI screenshot capture for bw-hfze.8: Queued is its own group, above Working, in the sidebar's Active Beads
 * pane and in the Dispatch panel's Now tab -- one bead queued, one bead Working (verifying), the rest in the Backlog.
 *
 * Run via: npm run demo:capture-bw-hfze-8
 * Output:  docs/demos/bw-hfze.8/screenshots/ (plus the Now tab's column text, as rows.txt)
 */
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { ActivityBar, By, until, VSBrowser, WebView, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-hfze.8');
const SCREENSHOTS_DIR = path.join(OUT_DIR, 'screenshots');
const SETTLE = 2500;
const LONG_SETTLE = 4000;
// The workspace this run opened: scripts/demo/run-extest.js sets BW_DEMO_PATH (no default, so this never touches the shared bw-demo).
const DEMO_PATH = process.env.BW_DEMO_PATH ?? '';

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

suite('bw-hfze.8 Demo Capture: Queued is its own group, not under Working', function () {
  this.timeout(180_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(90_000);
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    workbench = new Workbench();
    // Two open beads of the seeded scenario: one waits for a free session (Queued), one is being verified (Working).
    const open = (JSON.parse(execSync('bd list --status open --type task --json', { cwd: DEMO_PATH, encoding: 'utf8' })) as { id: string }[]).map((b) => b.id);
    if (open.length < 3) {
      throw new Error(`the scenario needs three open beads, found ${open.length}`);
    }
    // The queued bead waits on the third bead (still open): a free slot alone would start it, an open blocker holds it Queued.
    execSync(`bd dep add ${open[0]} ${open[2]}`, { cwd: DEMO_PATH, encoding: 'utf8' });
    execSync(`bd update ${open[0]} --status in_progress --add-label dispatch-queued --set-metadata dispatch_wait_reason=blocked`, { cwd: DEMO_PATH, encoding: 'utf8' });
    execSync(`bd update ${open[1]} --status in_progress --add-label dispatch-verifying`, { cwd: DEMO_PATH, encoding: 'utf8' });
  });

  test('01-sidebar-queued-and-working', async function () {
    const control = await new ActivityBar().getViewControl('Beadweaver');
    await control?.openView();
    await sleep(SETTLE);
    await workbench.executeCommand('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
    await screenshot('01-sidebar-queued-and-working');
  });

  test('02-now-tab-queued-and-working', async function () {
    await workbench.executeCommand('Beadweaver: Open Dispatch');
    await sleep(SETTLE * 2);
    const driver = VSBrowser.instance.driver;
    const web = new WebView();
    await web.switchToFrame(20_000);
    const nowTab = await driver.wait(until.elementLocated(By.xpath("//div[contains(@class,'tabs')]/button[normalize-space()='Now']")), 20_000);
    await nowTab.click();
    await driver.wait(until.elementLocated(By.css('section.now-queued')), 20_000);
    await sleep(SETTLE);
    const texts: string[] = [];
    for (const sel of ['section.now-needsyou', 'section.now-queued', 'section.now-inflight', 'section.now-landed']) {
      texts.push(await (await driver.findElement(By.css(sel))).getText());
    }
    fs.writeFileSync(path.join(OUT_DIR, 'rows.txt'), texts.join('\n\n---\n\n') + '\n');
    console.log(`  Columns:\n${texts.join('\n---\n')}`);
    await web.switchBack();
    await screenshot('02-now-tab-queued-and-working');
  });
});
