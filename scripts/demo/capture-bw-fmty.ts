/**
 * bw-fmty: the Graph view's epic header in a narrow lane. Screenshots one epic lane head at its own width (a wide
 * lane) and narrowed in place to a one-card lane's width (460px), and records where each part of the header lands.
 *
 * Run via: npm run demo:capture-bw-fmty   (BW_SHOT_STATE=before|after, default "after", labels the files)
 * Output:  <state>-wide.png, <state>-narrow.png and <state>-parts.json in the bead's demo folder, .beads/bw-media/bw-fmty/
 * of the main checkout (media-dir.js), or in $BW_DEMO_OUT. Never committed.
 */
import * as fs from 'fs';
import * as path from 'path';
import { By, VSBrowser, WebView, Workbench, until } from 'vscode-extension-tester';

const { ensureMediaDir } = require(path.resolve(__dirname, '../../scripts/demo/media-dir.js')) as { ensureMediaDir: (id: string, cwd: string) => string };
const OUT = process.env.BW_DEMO_OUT ?? ensureMediaDir('bw-fmty', __dirname);
const STATE = process.env.BW_SHOT_STATE === 'before' ? 'before' : 'after';
const NARROW = 460;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('bw-fmty: the epic header in a narrow Graph lane', function () {
  this.timeout(10 * 60_000);
  const driver = () => VSBrowser.instance.driver;
  let view: WebView;

  suiteSetup(async function () {
    this.timeout(90_000);
    fs.mkdirSync(OUT, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(3500);
    await new Workbench().executeCommand('Notifications: Clear All');
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(3500);
    view = new WebView();
    await view.switchToFrame(20_000);
    await (await driver().wait(until.elementLocated(By.xpath(".//button[normalize-space(text())='Graph']")), 20_000)).click();
    await driver().wait(until.elementLocated(By.css('main.graph .dep-box.strip .group-legend')), 20_000);
    await sleep(2500);
  });

  suiteTeardown(async function () {
    if (view) await view.switchBack();
  });

  test('screenshot one epic lane head wide and narrow, and record its parts', async function () {
    // The head with the most legend entries: the one with the most to fit.
    const epic = await driver().executeScript<string>(`const heads = [...document.querySelectorAll('main.graph .dep-box.strip')].filter((h) => h.querySelector('.id-chip'));
      return heads.sort((a, b) => b.querySelectorAll('.legend-item').length - a.querySelectorAll('.legend-item').length)[0].getAttribute('data-epic');`);
    const PICK = `const head = document.querySelector('main.graph .dep-box.strip[data-epic="${epic}"]');`;
    const PARTS = `const box = head.getBoundingClientRect();
      const scale = head.offsetWidth ? box.width / head.offsetWidth : 1;
      return { epic: head.getAttribute('data-epic'), width: head.offsetWidth, parts: ['.id-chip', '.title', '.group-done', '.group-bar', '.group-legend', '.epic-more'].map((s) => {
        const r = head.querySelector(s).getBoundingClientRect();
        return { part: s, left: Math.round((r.left - box.left) / scale), right: Math.round((r.right - box.left) / scale) };
      }) };`;
    const parts: Record<string, unknown> = {};
    const head = await driver().findElement(By.js(`${PICK} return head;`));

    parts.wide = await driver().executeScript(`${PICK} ${PARTS}`);
    fs.writeFileSync(path.join(OUT, `${STATE}-wide.png`), Buffer.from(await head.takeScreenshot(), 'base64'));

    await driver().executeScript(`${PICK} head.dataset.wasWidth = head.style.width; head.style.width = '${NARROW}px';`);
    await sleep(300);
    parts.narrow = await driver().executeScript(`${PICK} ${PARTS}`);
    fs.writeFileSync(path.join(OUT, `${STATE}-narrow.png`), Buffer.from(await head.takeScreenshot(), 'base64'));
    await driver().executeScript(`${PICK} head.style.width = head.dataset.wasWidth;`);

    fs.writeFileSync(path.join(OUT, `${STATE}-parts.json`), JSON.stringify(parts, null, 2));
  });
});
