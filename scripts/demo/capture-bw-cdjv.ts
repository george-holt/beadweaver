/**
 * bw-cdjv: the Graph view's epic header as the top strip of the lane's boundary. Screenshots the Graph view in a light
 * and a dark theme and records, per lane, the header's height and the first card's offset from the lane's top.
 *
 * Run via: npm run demo:capture-bw-cdjv   (BW_SHOT_STATE=before|after, default "after", labels the files)
 * Output:  docs/demos/bw-cdjv/<state>-graph-<theme>.png and <state>-lane-metrics.json
 */
import * as fs from 'fs';
import * as path from 'path';
import { By, InputBox, VSBrowser, WebView, Workbench, until } from 'vscode-extension-tester';

const OUT = path.resolve(__dirname, '../../docs/demos/bw-cdjv');
const STATE = process.env.BW_SHOT_STATE === 'before' ? 'before' : 'after';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('bw-cdjv: the Graph lane header is a strip', function () {
  this.timeout(10 * 60_000);
  const driver = () => VSBrowser.instance.driver;
  let view: WebView;
  const metrics: Record<string, unknown> = {};

  async function openGraph(): Promise<void> {
    view = new WebView();
    await view.switchToFrame(20_000);
    const toggle = await driver().wait(until.elementLocated(By.xpath(".//button[normalize-space(text())='Graph']")), 20_000);
    await toggle.click();
    await driver().wait(until.elementLocated(By.css('.lane .dep-box')), 20_000);
    await sleep(2500);
  }

  async function setTheme(name: string): Promise<void> {
    await view.switchBack();
    await new Workbench().executeCommand('Preferences: Color Theme');
    const input = await InputBox.create();
    await input.setText(name);
    await input.confirm();
    await sleep(3500);
    await openGraph();
  }

  suiteSetup(async function () {
    this.timeout(90_000);
    fs.mkdirSync(OUT, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(3500);
    await new Workbench().executeCommand('Notifications: Clear All');
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(3500);
    await openGraph();
  });

  suiteTeardown(async function () {
    fs.writeFileSync(path.join(OUT, `${STATE}-lane-metrics.json`), JSON.stringify(metrics, null, 2));
    if (view) await view.switchBack();
  });

  for (const theme of [
    { name: 'Light Modern', key: 'light' },
    { name: 'Dark Modern', key: 'dark' },
  ]) {
    test(`${theme.name}: screenshot the Graph view and measure the lane headers`, async function () {
      await setTheme(theme.name);
      // Lane geometry in layout px (the canvas is scaled to fit): header height, and top of the first card below the lane top.
      metrics[theme.key] = await driver().executeScript(`
        return [...document.querySelectorAll('.lane')].map((lane) => {
          const head = lane.querySelector('.dep-box');
          const lt = lane.getBoundingClientRect();
          const scale = lane.offsetHeight ? lt.height / lane.offsetHeight : 1;
          const cards = [...document.querySelectorAll('.card')].filter((c) => { const r = c.getBoundingClientRect(); return r.top >= lt.top && r.bottom <= lt.bottom && r.left >= lt.left && r.right <= lt.right; });
          const first = cards.length ? Math.min(...cards.map((c) => c.getBoundingClientRect().top)) : undefined;
          return { lane: lane.getAttribute('aria-label'), headHeight: head ? Math.round(head.getBoundingClientRect().height / scale) : undefined, firstCardOffset: first === undefined ? undefined : Math.round((first - lt.top) / scale) };
        });`);
      await sleep(500);
      fs.writeFileSync(path.join(OUT, `${STATE}-graph-${theme.key}.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));
    });
  }
});
