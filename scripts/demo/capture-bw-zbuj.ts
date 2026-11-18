/**
 * bw-zbuj: the slot planner explains itself. Screenshots the planner in Dark+, Light+ and a High Contrast theme at a wide
 * and a narrow editor width ("narrow" is the workbench zoom: window resizing does nothing in an extest-launched VS Code,
 * see dispatch-layout-walkthrough.ts) and records, per shot, any element whose text is clipped (scrollWidth > clientWidth).
 *
 * Run via: npm run demo:capture-bw-zbuj
 * Output:  docs/demos/bw-zbuj/planner-<theme>-<width>.png and clipping.json
 */
import * as fs from 'fs';
import * as path from 'path';
import { By, InputBox, VSBrowser, WebView, Workbench, until } from 'vscode-extension-tester';

const OUT = path.resolve(__dirname, '../../docs/demos/bw-zbuj');
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('bw-zbuj: the slot planner explains itself', function () {
  this.timeout(10 * 60_000);
  const driver = () => VSBrowser.instance.driver;
  let view: WebView | undefined;
  const clipping: Record<string, unknown> = {};

  async function enter(): Promise<void> {
    view = new WebView();
    await view.switchToFrame(20_000);
    await driver().wait(until.elementLocated(By.css('section.planner')), 20_000);
    await sleep(1500);
  }

  async function leave(): Promise<void> {
    if (view) {
      await view.switchBack();
    }
  }

  async function setTheme(name: string): Promise<void> {
    await leave();
    await new Workbench().executeCommand('Preferences: Color Theme');
    const input = await InputBox.create();
    await input.setText(name);
    await input.confirm();
    await sleep(3000);
  }

  async function zoom(command: string, times: number): Promise<void> {
    await leave();
    for (let i = 0; i < times; i++) {
      await new Workbench().executeCommand(command);
      await sleep(250);
    }
    await sleep(1500);
  }

  suiteSetup(async function () {
    this.timeout(90_000);
    fs.mkdirSync(OUT, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(3500);
    await new Workbench().executeCommand('Notifications: Clear All');
    await new Workbench().executeCommand('Beadweaver: Open Slot Planner');
    await sleep(3500);
  });

  suiteTeardown(async function () {
    fs.writeFileSync(path.join(OUT, 'clipping.json'), JSON.stringify(clipping, null, 2));
    await leave();
    await new Workbench().executeCommand('View: Reset Zoom');
  });

  for (const theme of [
    { name: 'Dark Modern', key: 'dark' },
    { name: 'Light Modern', key: 'light' },
    { name: 'Dark High Contrast', key: 'hc' },
  ]) {
    for (const width of [
      { key: 'wide', zoomIn: 0 },
      { key: 'narrow', zoomIn: 4 },
    ]) {
      test(`${theme.name}, ${width.key}`, async function () {
        await setTheme(theme.name);
        await zoom('View: Reset Zoom', 1);
        if (width.zoomIn > 0) {
          await zoom('View: Zoom In', width.zoomIn);
        }
        await enter();
        // An element whose text overflows its own box is clipped (or forces a horizontal scroll): report it.
        clipping[`${theme.key}-${width.key}`] = await driver().executeScript(`
          const root = document.querySelector('section.planner');
          return {
            pageScrollsSideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            clipped: [...root.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible').map((e) => e.tagName + '.' + e.className),
          };`);
        await sleep(300);
        fs.writeFileSync(path.join(OUT, `planner-${theme.key}-${width.key}.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));
        await leave();
      });
    }
  }
});
