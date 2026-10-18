/**
 * Pending sling demo capture (bw-xuhh): click Sling on a ready bead -> the card marks itself "Slinging…"
 * before the host answers -> the launcher's own phase text -> the bead settles as In session.
 *
 * Run via: npm run demo:pending-sling
 * Output:  docs/demos/bw-xuhh/screenshots/
 *
 * Driven by vscode-extension-tester against an isolated demo workspace (run-extest.js), the scripted session
 * (fake-session.js, via the capture settings' `beadweaver.lite.sessionCommand`) standing in for claude so no
 * quota is spent and the timing is deterministic.
 */
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { VSBrowser, Workbench, WebView, By } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/demos/bw-xuhh/screenshots');
const DEMO_PATH = process.env.BW_DEMO_PATH ?? '';
const SETTLE = 2500;

function ensureDir(): void {
  fs.mkdirSync(OUT_DIR, { recursive: true });
}

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.writeFileSync(path.join(OUT_DIR, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

function readyIds(): string[] {
  const out = execSync('bd ready --json --exclude-type=epic,decision --limit 0', { cwd: DEMO_PATH, encoding: 'utf8' });
  return (JSON.parse(out) as Array<{ id: string }>).map((b) => b.id);
}

function beadLabels(id: string): string[] {
  const v = JSON.parse(execSync(`bd show ${id} --json`, { cwd: DEMO_PATH, encoding: 'utf8' }));
  return (Array.isArray(v) ? v[0] : v).labels ?? [];
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(what: string, ok: () => boolean, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!ok()) {
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(1000);
  }
}

/** The Dispatch panel's list row for a bead (its `.meta` line carries the id); clicking it expands the bead's detail. */
function rowOf(id: string): ReturnType<typeof By.xpath> {
  return By.xpath(`//button[contains(@class,'row')][.//span[@class='meta'][contains(., '${id}')]]`);
}

suite('Pending sling demo capture (bw-xuhh)', function () {
  this.timeout(120_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(60_000);
    ensureDir();
    await VSBrowser.instance.waitForWorkbench();
    await sleep(4000); // let the extension activate and read beads
    workbench = new Workbench();
  });

  test('01-ready, then click Sling and capture the instant pending card, then the settled In session card', async function () {
    this.timeout(90_000);
    const id = readyIds()[0];
    if (!id) {
      throw new Error('no ready bead in the demo workspace to sling');
    }

    await workbench.executeCommand('Beadweaver: Open Dispatch');
    await sleep(SETTLE * 2); // the graph/list render async

    const view = new WebView();
    await view.switchToFrame(20_000);
    // The centre defaults to Graph; the Beads (list) view is where a card's row and its Sling action live.
    const beadsToggle = await view.findWebElement(By.xpath("//div[contains(@class,'views')]/button[normalize-space()='Beads']"));
    await beadsToggle.click();
    await sleep(500);
    const row = await view.findWebElement(rowOf(id));
    await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', row);
    await row.click();
    await sleep(500); // the detail panel expands with its Sling button
    await view.switchBack();
    await screenshot('01-ready-before-sling');

    await view.switchToFrame(20_000);
    const slingButton = await view.findWebElement(By.xpath("//div[contains(@class,'bead-detail')]//div[contains(@class,'actions')]/button[1]"));
    await slingButton.click();
    await view.switchBack();
    // Captured right away, no sleep: the webview marks the card "Slinging…" synchronously on the click,
    // before the host has answered at all (AC1) -- this is the frame that used to show nothing.
    await screenshot('02-pending-slinging-instant');

    await sleep(1200);
    await screenshot('03-pending-with-phase-text');

    // This installation's first sling shows the once-per-installation dispatch-policy disclosure (bw-cgns) as a
    // native modal -- exactly the "Waiting for your confirmation" phase 03 just captured. Continue it so the
    // launch actually proceeds.
    const continueButtons = await VSBrowser.instance.driver.findElements(By.xpath("//a[contains(@class,'monaco-button')][.//text()='Continue'] | //button[contains(@class,'monaco-button')][.//text()='Continue']"));
    if (continueButtons.length > 0) {
      await continueButtons[0].click();
      await sleep(500);
    }

    await waitFor(`${id} to settle as dispatch-running`, () => beadLabels(id).includes('dispatch-running'), 60_000);
    await sleep(SETTLE);
    await workbench.executeCommand('Beadweaver: Refresh');
    await sleep(SETTLE);
    await view.switchToFrame(20_000);
    const settled = await view.findWebElement(rowOf(id));
    await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', settled);
    await view.switchBack();
    await screenshot('04-in-session-after-launch');
    await workbench.executeCommand('workbench.action.closeActiveEditor');
  });
});
