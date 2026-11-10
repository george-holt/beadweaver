/**
 * VS Code UI screenshot capture for bw-ztnw: the Views section at the top of the Beadweaver sidebar is a horizontal
 * strip of icon buttons, the full name as hover text. Asserts one button per entry with its name as title, then
 * that clicking Dispatch opens the Dispatch editor.
 *
 * Run via: npm run demo:capture-bw-ztnw
 * Output:  docs/demos/bw-ztnw/screenshots/
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { By, VSBrowser, Workbench, ActivityBar, EditorView } from 'vscode-extension-tester';

const SCREENSHOTS_DIR = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/demos/bw-ztnw/screenshots');
const SETTLE = 2500;
const LABELS = ['Dispatch', 'Slot Planner', 'Planning', 'Issues List'];

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Run `fn` inside the strip webview's nested iframes (the outer one hosts `#active-frame`), then come back out. */
async function inStrip<T>(fn: () => Promise<T>): Promise<T> {
  const driver = VSBrowser.instance.driver;
  const outers = await driver.findElements(By.css('iframe.webview'));
  for (const outer of outers) {
    await driver.switchTo().frame(outer);
    try {
      const inner = await driver.findElements(By.css('iframe#active-frame'));
      if (inner.length) {
        await driver.switchTo().frame(inner[0]);
        if ((await driver.findElements(By.css('button[data-command]'))).length) {
          return await fn();
        }
      }
    } finally {
      await driver.switchTo().defaultContent();
    }
  }
  throw new Error('the Views strip webview was not found');
}

suite('Views strip (bw-ztnw)', function () {
  this.timeout(120_000);

  suiteSetup(async function () {
    this.timeout(60_000);
    await VSBrowser.instance.waitForWorkbench();
    await sleep(4000);
    const control = await new ActivityBar().getViewControl('Beadweaver');
    await control?.openView();
    await sleep(SETTLE);
  });

  test('one icon button per entry with its name as hover text, and Dispatch opens', async function () {
    const info = await inStrip(async () => {
      const buttons = await VSBrowser.instance.driver.findElements(By.css('button[data-command]'));
      const out: { title: string; icon: boolean; y: number }[] = [];
      for (const b of buttons) {
        out.push({
          title: (await b.getAttribute('title')) ?? '',
          icon: (await b.findElements(By.css('.codicon'))).length === 1 && (await b.getText()).trim() === '',
          y: (await b.getRect()).y,
        });
      }
      return out;
    });
    assert.deepStrictEqual(info.map((i) => i.title), LABELS);
    assert.ok(info.every((i) => i.icon), 'each button is an icon with no visible text');
    assert.strictEqual(new Set(info.map((i) => i.y)).size, 1, 'the buttons sit in one horizontal row');
    await screenshot('01-views-strip');

    await inStrip(async () => {
      const buttons = await VSBrowser.instance.driver.findElements(By.css('button[data-command]'));
      await VSBrowser.instance.driver.actions().move({ origin: buttons[1] }).perform();
    });
    await sleep(2000);
    await screenshot('02-views-strip-hover');

    await inStrip(async () => {
      const buttons = await VSBrowser.instance.driver.findElements(By.css('button[data-command]'));
      await buttons[0].click();
    });
    await sleep(SETTLE);
    const titles = await new EditorView().getOpenEditorTitles();
    assert.ok(titles.some((t) => /dispatch/i.test(t)), `Dispatch editor opened: ${titles.join(', ')}`);
    await screenshot('03-dispatch-opened');
    await new Workbench().executeCommand('View: Close All Editors');
  });
});
