/**
 * bw-uktu: the Graph view opens at full size and scrolls sideways, and its grid of beads with no dependency wraps to
 * the pane width. Screenshots the Graph in a 1024 x 768 and a 1920 x 1080 window, as it opens and after Fit, and
 * records per shot the zoom, the on-screen size of a card title, how many grid cards sit side by side, and whether
 * the graph scrolls sideways.
 *
 * Run via: npm run demo:capture-bw-uktu
 * Output:  .beads/bw-media/bw-uktu/graph-<width>-open.png, graph-<width>-fit.png and metrics.json, in the main
 *          checkout (not committed: scripts/demo/media-dir.js)
 */
import * as fs from 'fs';
import * as path from 'path';
import { By, EditorView, VSBrowser, WebView, Workbench, until } from 'vscode-extension-tester';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ensureMediaDir } = require('../../scripts/demo/media-dir.js') as { ensureMediaDir(id: string, cwd?: string): string };

const OUT = ensureMediaDir('bw-uktu', path.resolve(__dirname, '../..'));
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('bw-uktu: the Graph opens at full size in a small and a large window', function () {
  this.timeout(10 * 60_000);
  const driver = () => VSBrowser.instance.driver;
  let view: WebView | undefined;
  const metrics: Record<string, unknown> = {};

  /** The Graph, opened afresh so its grid wraps at the window's present width. */
  async function openGraph(): Promise<void> {
    if (view) {
      await view.switchBack();
      view = undefined;
    }
    await new EditorView().closeAllEditors();
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(3500);
    view = new WebView();
    await view.switchToFrame(20_000);
    const toggle = await driver().wait(until.elementLocated(By.xpath(".//button[normalize-space(text())='Graph']")), 20_000);
    await toggle.click();
    await driver().wait(until.elementLocated(By.css('.lane .dep-box')), 20_000);
    await sleep(2500);
  }

  const measure = (): Promise<unknown> =>
    driver().executeScript(`
      const scale = Number(/scale\\(([\\d.]+)\\)/.exec(document.querySelector('.canvas-surface')?.style.transform ?? '')?.[1]) || 1;
      const box = document.querySelector('.tree-viewport');
      const title = document.querySelector('.card .title, .card [class*="title"]');
      // The widest run of cards on one line that have no line into or out of them is not knowable from the DOM alone;
      // the most cards sharing one top edge in any lane is, and a grid line is the widest such run.
      const perLane = [...document.querySelectorAll('.lane')].map((lane) => {
        const lt = lane.getBoundingClientRect();
        const tops = new Map();
        for (const c of document.querySelectorAll('.card')) {
          const r = c.getBoundingClientRect();
          if (r.top >= lt.top && r.bottom <= lt.bottom + 1) tops.set(Math.round(r.top), (tops.get(Math.round(r.top)) ?? 0) + 1);
        }
        return { lane: lane.getAttribute('aria-label'), mostCardsOnOneLine: Math.max(0, ...tops.values()) };
      });
      return {
        zoom: scale,
        paneWidth: box?.clientWidth,
        canvasWidth: box?.scrollWidth,
        scrollsSideways: box ? box.scrollWidth > box.clientWidth : undefined,
        cardWidthOnScreen: Math.round(document.querySelector('.card')?.getBoundingClientRect().width ?? 0),
        titleFontPxOnScreen: title ? Math.round(parseFloat(getComputedStyle(title).fontSize) * scale * 10) / 10 : undefined,
        perLane,
      };`);

  suiteSetup(async function () {
    this.timeout(90_000);
    fs.mkdirSync(OUT, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(3500);
    await new Workbench().executeCommand('Notifications: Clear All');
  });

  suiteTeardown(async function () {
    fs.writeFileSync(path.join(OUT, 'metrics.json'), JSON.stringify(metrics, null, 2));
    if (view) await view.switchBack();
  });

  for (const size of [
    { width: 1024, height: 768 },
    { width: 1920, height: 1080 },
  ]) {
    test(`${size.width} x ${size.height}: the Graph as it opens, then after Fit`, async function () {
      if (view) {
        await view.switchBack();
        view = undefined;
      }
      // The window itself cannot be resized through the driver (Electron has no Browser.getWindowForTarget), so the
      // workbench is laid out at the size through the DevTools protocol: VS Code draws exactly as in a window that size.
      await (driver() as unknown as { sendDevToolsCommand(cmd: string, params: object): Promise<void> }).sendDevToolsCommand('Emulation.setDeviceMetricsOverride', {
        width: size.width,
        height: size.height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await sleep(1500);
      await openGraph();
      metrics[`${size.width}-open`] = await measure();
      fs.writeFileSync(path.join(OUT, `graph-${size.width}-open.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));
      await (await driver().findElement(By.css('button.fit'))).click();
      await sleep(1200);
      metrics[`${size.width}-fit`] = await measure();
      fs.writeFileSync(path.join(OUT, `graph-${size.width}-fit.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));
    });
  }
});
