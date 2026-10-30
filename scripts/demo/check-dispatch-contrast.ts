/**
 * bw-tzap.3: the connection lines and group borders of the Graph and Dependencies views reach 3:1 (WCAG 1.4.11)
 * against the canvas, in Light Modern and Dark Modern, measured from rendered pixels of a real VS Code window.
 *
 * Run via: npm run demo:dispatch-contrast   (complex scenario; run-extest.js seeds it)
 *
 * For each theme and each of Graph, Dependencies/Epics and Dependencies/Beads it screenshots the frame, samples a
 * window of pixels on a resting edge (Graph and Beads level; the Epics level draws one edge only at rest too) and on
 * the top border of a group box, and prints line colour, background colour and ratio. A ratio under 3:1 fails the run.
 * BW_SHOT_STATE=before|after (default after) labels the screenshots and report; BW_CONTRAST_REPORT_ONLY=1 prints
 * without failing (to record the "before" numbers on code that is expected to fail).
 * Writes docs/demos/bw-tzap/contrast/<state>-<theme>-<view>.png and <state>.json.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, WebView, WebElement, By, InputBox, Key } from 'vscode-extension-tester';
import { until } from 'selenium-webdriver';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { MIN_RATIO, measure } = require(path.resolve(__dirname, '../../scripts/demo/contrast.js')) as {
  MIN_RATIO: number;
  measure: (pixels: number[][], background?: number[]) => { line: number[]; background: number[]; ratio: number };
};

const OUT = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-tzap/contrast');
const STATE = process.env.BW_SHOT_STATE === 'before' ? 'before' : 'after';
const REPORT_ONLY = process.env.BW_CONTRAST_REPORT_ONLY === '1';
const SETTLE = 1500;
const LONG_SETTLE = 4000;
/** Half-width in device pixels of the window sampled around a point. */
const HALF = 7;

interface Probe {
  /** Frame-relative CSS pixel of the line to measure, and of a background pixel beside it (if the window's mode is not it). */
  line: { x: number; y: number };
  background?: { x: number; y: number };
}

interface Row {
  theme: string;
  view: string;
  target: string;
  line: string;
  background: string;
  ratio: number;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const hex = (c: number[]): string => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

suite('Dispatch connection lines and group borders reach 3:1 (bw-tzap.3)', function () {
  this.timeout(10 * 60_000);
  let view: WebView;
  const rows: Row[] = [];
  const driver = () => VSBrowser.instance.driver;

  async function setTheme(name: string): Promise<void> {
    await view.switchBack();
    for (let attempt = 1; ; attempt++) {
      try {
        await new Workbench().executeCommand('Preferences: Color Theme');
        const input = await InputBox.create();
        await sleep(500);
        await input.setText(name);
        await input.confirm();
        await sleep(LONG_SETTLE);
        break;
      } catch (err) {
        if (attempt >= 3) throw err;
        await driver().actions().sendKeys(Key.ESCAPE).perform();
        await sleep(SETTLE);
      }
    }
    view = new WebView();
    await view.switchToFrame(20_000);
  }

  const click = async (xpath: string): Promise<void> => {
    await (await driver().wait(until.elementLocated(By.xpath(xpath)), 20_000)).click();
    await sleep(SETTLE);
  };
  const centreView = (name: string) => click(`.//div[@class='views']//button[normalize-space(text())='${name}']`);
  const level = (name: string) => click(`.//div[contains(@class,'dep-level-toggle')]//button[normalize-space(text())='${name}']`);

  /** Screenshot of the frame's body, decoded to raw RGB, with the body's rect to map CSS pixels onto it. */
  async function grab(file: string): Promise<{ at: (x: number, y: number) => number[]; scale: number; width: number; height: number; origin: { x: number; y: number } }> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-explicit-any
    const sharp = require('sharp') as any;
    const body: WebElement = await view.findWebElement(By.css('body'));
    const r = await driver().executeScript<{ x: number; y: number; width: number }>('const b = arguments[0].getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width };', body);
    const png = Buffer.from(await body.takeScreenshot(), 'base64');
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, file), png);
    const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const scale = info.width / r.width;
    return {
      at: (x, y) => {
        const px = Math.min(info.width - 1, Math.max(0, Math.round(x)));
        const py = Math.min(info.height - 1, Math.max(0, Math.round(y)));
        const i = (py * info.width + px) * 3;
        return [data[i], data[i + 1], data[i + 2]];
      },
      scale,
      width: info.width,
      height: info.height,
      origin: { x: r.x, y: r.y },
    };
  }

  /**
   * Finds `selector` in the frame, scrolls it to the centre, and returns the pixel points to sample.
   * kind 'edge': the midpoint of a resting path (class exactly "dep-edge"). kind 'border': the middle of a box's top border,
   * with a background pixel 6px above it.
   */
  async function locate(kind: 'edge' | 'border', selector: string): Promise<Probe> {
    const script = kind === 'edge' ? EDGE_SCRIPT : BORDER_SCRIPT;
    const p = await driver().executeScript<Probe | null>(script, selector);
    assert.ok(p, `no ${kind} found for ${selector}`);
    return p;
  }

  async function sample(file: string, theme: string, viewName: string, target: string, p: Probe): Promise<void> {
    const shot = await grab(file);
    const toDevice = (pt: { x: number; y: number }) => ({ x: (pt.x - shot.origin.x) * shot.scale, y: (pt.y - shot.origin.y) * shot.scale });
    const c = toDevice(p.line);
    const pixels: number[][] = [];
    for (let dy = -HALF; dy <= HALF; dy++) for (let dx = -HALF; dx <= HALF; dx++) pixels.push(shot.at(c.x + dx, c.y + dy));
    const m = measure(pixels, p.background ? shot.at(toDevice(p.background).x, toDevice(p.background).y) : undefined);
    const row: Row = { theme, view: viewName, target, line: hex(m.line), background: hex(m.background), ratio: Math.round(m.ratio * 100) / 100 };
    rows.push(row);
    console.log(`  ${theme.padEnd(12)} ${viewName.padEnd(22)} ${target.padEnd(14)} line ${row.line} on ${row.background} = ${row.ratio.toFixed(2)}:1`);
  }

  suiteSetup(async function () {
    this.timeout(90_000);
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    await new Workbench().executeCommand('Notifications: Clear All');
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    view = new WebView();
    await view.switchToFrame(20_000);
    await click(".//div[@class='tabs']//button[@role='tab' and normalize-space(text())='Dispatch']");
  });

  suiteTeardown(async function () {
    if (view) await view.switchBack();
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, `${STATE}.json`), `${JSON.stringify(rows, null, 2)}\n`);
  });

  for (const theme of ['Light Modern', 'Dark Modern']) {
    test(`${theme}: resting edges and group borders are at least ${MIN_RATIO}:1 in the Graph and Dependencies views`, async function () {
      await setTheme(theme);
      const key = theme.split(' ')[0].toLowerCase();

      await centreView('Graph');
      await driver().wait(until.elementLocated(By.css('main.graph .card')), 20_000);
      await sleep(SETTLE);
      // Each point is located and sampled back to back: locating scrolls the pane, which would move an earlier point.
      const check = async (file: string, viewName: string, kind: 'edge' | 'border', selector: string): Promise<void> => {
        const p = await locate(kind, selector);
        await sleep(500);
        await sample(`${STATE}-${key}-${file}.png`, theme, viewName, kind === 'edge' ? 'resting edge' : 'group border', p);
      };
      await check('graph', 'Graph', 'edge', 'main.graph path.dep-edge');
      await check('graph', 'Graph', 'border', 'main.graph section.lane');

      await centreView('Dependencies');
      await level('Epics');
      await driver().wait(until.elementLocated(By.css('.dep-canvas .dep-box')), 20_000);
      await sleep(SETTLE);
      await check('dependencies-epics', 'Dependencies / Epics', 'edge', '.dep-canvas path.dep-edge');
      await check('dependencies-epics', 'Dependencies / Epics', 'border', '.dep-canvas .dep-box:not(.act)');

      await level('Beads');
      await driver().wait(until.elementLocated(By.css('.dep-canvas .dep-edge-group.routed')), 20_000);
      await sleep(LONG_SETTLE);
      await check('dependencies-beads', 'Dependencies / Beads', 'edge', '.dep-canvas path.dep-edge');
      await check('dependencies-beads', 'Dependencies / Beads', 'border', '.dep-canvas .dep-bead-group');

      await centreView('Graph');
    });
  }

  test(`every ratio is at least ${MIN_RATIO}:1`, function () {
    console.log(`\n  ${STATE}: ${rows.length} measurements, lowest ${Math.min(...rows.map((r) => r.ratio)).toFixed(2)}:1`);
    if (REPORT_ONLY) return;
    const low = rows.filter((r) => r.ratio < MIN_RATIO);
    assert.strictEqual(rows.length, 12, 'two themes x three views x (edge, border)');
    assert.deepStrictEqual(low, [], `below ${MIN_RATIO}:1: ${low.map((r) => `${r.theme} ${r.view} ${r.target} ${r.ratio}`).join('; ')}`);
  });
});

/** In the frame: the midpoint of the first resting edge matching selector (class exactly "dep-edge"), scrolled to centre. */
const EDGE_SCRIPT = `
  const el = [...document.querySelectorAll(arguments[0])].find((e) => e.getAttribute('class') === 'dep-edge');
  if (!el) return null;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const m = el.getScreenCTM();
  const p = el.getPointAtLength(el.getTotalLength() / 2);
  return { line: { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f } };`;

/** In the frame: the middle of the top border of the first box matching selector, and a pixel 6px above it. */
const BORDER_SCRIPT = `
  const el = document.querySelector(arguments[0]);
  if (!el) return null;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  return { line: { x, y: r.top + 0.5 }, background: { x, y: r.top - 6 } };`;
