/**
 * VS Code UI screenshot capture for bw-rjqy: the branch beads land on is set during onboarding (a list of the local
 * branches and a Target branch field on the setup page) and after it (the Set Target Branch command). Nothing is saved: the page's Save and the quick pick's
 * choice are never pressed, so no settings file is written.
 *
 * Run via: npm run demo:capture-bw-rjqy
 * Output:  docs/demos/bw-rjqy/screenshots/
 */
import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { By, EditorView, InputBox, VSBrowser, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-rjqy');
const SCREENSHOTS_DIR = path.join(OUT_DIR, 'screenshots');
const DEMO_PATH = process.env.BW_DEMO_PATH ?? '';
const SETTLE = 2500;
const TARGET = 'feature/report';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

/** Run `fn` inside the setup page's nested webview iframes (the outer one hosts `#active-frame`), then come back out. */
async function inSetupPage<T>(fn: () => Promise<T>): Promise<T> {
  const driver = VSBrowser.instance.driver;
  const outers = await driver.findElements(By.css('iframe.webview'));
  for (const outer of outers) {
    await driver.switchTo().frame(outer);
    try {
      const inner = await driver.findElements(By.css('iframe#active-frame'));
      if (inner.length) {
        await driver.switchTo().frame(inner[0]);
        if ((await driver.findElements(By.css('#target'))).length) {
          return await fn();
        }
      }
    } finally {
      await driver.switchTo().defaultContent();
    }
  }
  throw new Error('the setup page webview was not found');
}

suite('Target branch in onboarding and settings (bw-rjqy)', function () {
  this.timeout(180_000);

  suiteSetup(async function () {
    this.timeout(60_000);
    if (!DEMO_PATH) throw new Error('BW_DEMO_PATH is unset: run through scripts/demo/run-extest.js');
    // A second branch, so the quick pick has a real choice besides the default (the demo workspace is a throwaway git repo).
    execFileSync('git', ['-C', DEMO_PATH, 'branch', TARGET], { stdio: 'ignore' });
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(4000);
  });

  test('the setup page offers the target branch beside the Shared or Stealth choice', async function () {
    await new Workbench().executeCommand('Beadweaver: Choose Setup (Shared or Stealth)');
    await sleep(SETTLE);
    const titles = await new EditorView().getOpenEditorTitles();
    assert.ok(titles.includes('Set up Beadweaver'), `the setup page opened (editors: ${titles.join(', ')})`);
    const placeholder = await inSetupPage(async () => VSBrowser.instance.driver.findElement(By.css('#target')).getAttribute('placeholder'));
    assert.ok(placeholder && placeholder.length > 0, 'the field names the default branch as its placeholder');
    await screenshot('01-setup-page-empty');

    const listed = await inSetupPage(async () => {
      const options = await VSBrowser.instance.driver.findElements(By.css('#target-list option'));
      const labels = await Promise.all(options.map((o) => o.getText()));
      await options[labels.indexOf(TARGET)].click(); // picking from the list fills the field
      await VSBrowser.instance.driver.executeScript('document.getElementById("target").scrollIntoView({ block: "center" })');
      return { labels, field: await VSBrowser.instance.driver.findElement(By.css('#target')).getAttribute('value') };
    });
    assert.ok(listed.labels[0].startsWith('Default branch'), `the default branch heads the list (${listed.labels.join(', ')})`);
    assert.ok(listed.labels.includes(TARGET) && listed.labels.includes('main'), `the local branches are listed (${listed.labels.join(', ')})`);
    assert.strictEqual(listed.field, TARGET, 'picking a branch fills the Target branch field');
    await sleep(1000);
    await screenshot('02-setup-page-branch-picked');
  });

  test('Set Target Branch lists the default branch and the repo\'s other branches', async function () {
    await new Workbench().executeCommand('Beadweaver: Set Target Branch');
    await sleep(SETTLE);
    const input = await InputBox.create();
    const labels = await Promise.all((await input.getQuickPicks()).map((p) => p.getLabel()));
    assert.ok(labels[0].startsWith('Default branch'), `the default branch is the first entry (${labels.join(', ')})`);
    assert.ok(labels.includes(TARGET), `the repo's other branch is offered (${labels.join(', ')})`);
    await screenshot('03-set-target-branch-quickpick');
    await input.cancel(); // nothing is picked, so nothing is saved
  });
});
