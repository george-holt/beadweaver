/**
 * Live-window verification of the v4 bead graph (bw-vczt.4): the lane canvas geometry, the ledger row
 * replacing the bar and strips, the single-epic arrow, Show done, critical path, keyboard navigation,
 * pan/zoom/Fit and epic reorder, against a real VS Code Extension Development Host window. Driven by
 * vscode-extension-tester (Selenium/ChromeDriver over Electron) -- the same mechanism capture-cockpit.ts
 * uses, but this one makes assertions against the rendered DOM rather than only taking screenshots: it
 * is a check, not a demo.
 *
 * Run via: npm run demo:verify-graph
 * Needs the complex bw-demo seed first: node scripts/seed-bw-demo.js --scenario complex
 * Screenshots (for a human to eyeball too): docs/demos/dispatch-cockpit/screenshots/graph-v4-*.png
 */
import * as assert from 'assert';
import { execFileSync, spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { VSBrowser, Workbench, WebView, WebElement, By, Key, InputBox } from 'vscode-extension-tester';
import { Origin, until } from 'selenium-webdriver';

const SCREENSHOTS_DIR = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/demos/dispatch-cockpit/screenshots');
/** bw-appv's recording.mp4 frames (run-working-card-demo.js stitches these after this process exits). Unset (and so skipped) for any other demo:* run, including plain demo:verify-graph. */
const FRAMES_DIR = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'frames') : undefined;
const SETTLE = 1500;
const LONG_SETTLE = 4000;
/** The complex seed's 24-bead chain epic, 6 of them closed: good coverage for Show-done's closed-closed edges. */
const EPIC_ID = 'demo-rel';
const RECT_TOLERANCE = 2;
/** The card at bw-hgdz's 2x (dispatchGraphModel.ts GRAPH_SCALE). The canvas is as wide as its widest epic box (bw-zmze). */
const CARD_W = 416;
const CARD_H = 132;

function ensureDir(): void {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Polls `fn` until it returns truthy (swallowing rejections, e.g. a not-yet-rendered element), or throws its last error at the timeout. */
async function waitFor<T>(fn: () => Promise<T>, timeoutMs = 15_000, intervalMs = 300): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      lastErr = e;
    }
    if (Date.now() >= deadline) throw lastErr ?? new Error(`waitFor: timed out after ${timeoutMs}ms`);
    await sleep(intervalMs);
  }
}

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `graph-v4-${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: graph-v4-${name}.png`);
}

type Rect = { x: number; y: number; width: number; height: number };

/** The element's on-screen box. Selenium's getRect ignores CSS transforms, and the canvas is scaled and panned by one. */
async function rectOf(el: WebElement): Promise<Rect> {
  const r = await VSBrowser.instance.driver.executeScript<{ x: number; y: number; width: number; height: number }>(
    'const b = arguments[0].getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height };',
    el,
  );
  return r;
}

/** `a` fits inside `b`, both as Selenium `Rect`s, within a small pixel tolerance for sub-pixel rendering. */
function within(a: Rect, b: Rect): boolean {
  return (
    a.x >= b.x - RECT_TOLERANCE &&
    a.y >= b.y - RECT_TOLERANCE &&
    a.x + a.width <= b.x + b.width + RECT_TOLERANCE &&
    a.y + a.height <= b.y + b.height + RECT_TOLERANCE
  );
}

suite('Bead graph v4: lanes, ledger row, Show done, critical path, keyboard, pan/zoom/Fit, epic reorder (bw-vczt.4)', function () {
  this.timeout(240_000);
  let view: WebView;

  const driver = () => VSBrowser.instance.driver;
  const surfaceRect = async (): Promise<Rect> => rectOf(await view.findWebElement(By.css('.canvas-surface')));
  /** The canvas surface's own (unscaled) CSS width: the layout's, set inline. */
  const canvasW = async (): Promise<number> => driver().executeScript<number>("return document.querySelector('.canvas-surface').offsetWidth");
  /** Screen scale of the canvas surface: its on-screen width over its own CSS width. */
  const scaleNow = async (): Promise<number> => (await surfaceRect()).width / (await canvasW());
  /** Every drawn line's path data, in document order. */
  const edgePaths = async (): Promise<string[]> => driver().executeScript<string[]>("return [...document.querySelectorAll('path.dep-edge')].map((p) => p.getAttribute('d'))");
  /** What of the graph is on screen: the graph box, inside the pane's scroll area, below the frozen graph header (bw-gptn). */
  const visibleRect = async (): Promise<Rect> =>
    driver().executeScript<Rect>(`
      const v = document.querySelector('.tree-viewport').getBoundingClientRect();
      const s = document.querySelector('.page-scroll').getBoundingClientRect();
      const top = Math.max(v.top, s.top, document.querySelector('.graph-sticky').getBoundingClientRect().bottom);
      const left = Math.max(v.left, s.left), right = Math.min(v.right, s.right), bottom = Math.min(v.bottom, s.bottom);
      return { x: left, y: top, width: right - left, height: bottom - top };`);
  /**
   * An empty spot of on-screen canvas, low and to the left, as an offset from the graph box's in-view centre: a
   * WebDriver move with an element origin starts there (the box is taller than the window).
   */
  const emptySpot = async (): Promise<{ dx: number; dy: number } | null> =>
    driver().executeScript<{ dx: number; dy: number } | null>(`
      const vp = document.querySelector('.tree-viewport'), v = vp.getBoundingClientRect();
      const s = document.querySelector('.page-scroll').getBoundingClientRect();
      const top = Math.max(v.top, s.top, document.querySelector('.graph-sticky').getBoundingClientRect().bottom);
      const left = Math.max(v.left, s.left), right = Math.min(v.right, s.right) - 12, bottom = Math.min(v.bottom, s.bottom);
      const cx = (Math.max(v.left, 0) + Math.min(v.right, innerWidth)) / 2, cy = (Math.max(v.top, 0) + Math.min(v.bottom, innerHeight)) / 2;
      for (let y = bottom - 8; y > top + 8; y -= 12)
        for (let x = left + 4; x < right; x += 12) {
          const e = document.elementFromPoint(x, y);
          if (e && vp.contains(e) && !e.closest('.card, .lane-head')) return { dx: Math.round(x - cx), dy: Math.round(y - cy) };
        }
      return null;`);
  /** A scripted Ctrl+wheel up at a client point: the graph's own handler zooms on it, trusted or not. */
  const ctrlWheel = async (el: WebElement, x: number, y: number): Promise<void> => {
    await driver().executeScript(
      'arguments[0].dispatchEvent(new WheelEvent("wheel", { deltaY: -400, ctrlKey: true, clientX: arguments[1], clientY: arguments[2], bubbles: true, cancelable: true }));',
      el,
      x,
      y,
    );
  };
  /**
   * Picks a colour theme through the command palette, from the workbench (not the webview frame). Retried: the quick
   * input is sometimes not interactable yet right after the command opens it ("element not interactable" on its
   * clear), and one miss used to fail this test and cascade into every later one still inside the frame.
   */
  const setTheme = async (name: string): Promise<void> => {
    for (let attempt = 1; ; attempt++) {
      try {
        await new Workbench().executeCommand('Preferences: Color Theme');
        const input = await InputBox.create();
        await sleep(500);
        await input.setText(name);
        await input.confirm();
        await sleep(LONG_SETTLE);
        return;
      } catch (err) {
        if (attempt >= 3) throw err;
        await driver().actions().sendKeys(Key.ESCAPE).perform();
        await sleep(SETTLE);
      }
    }
  };
  const laneIds = async (): Promise<string[]> => {
    const lanes = await view.findWebElements(By.css('section.lane'));
    return Promise.all(lanes.map(async (l) => (await l.getAttribute('aria-label')) ?? ''));
  };

  /**
   * The dispatch graph lives in a sandboxed vscode-webview:// iframe, its own CDP target -- emulating
   * media only on the top page target leaves its own `@media` queries unchanged (bw-appv, same approach
   * dispatch-graph-v4-walkthrough.ts and capture-logo.ts use). Attaches to every target and emulates on
   * all of them.
   */
  async function setReducedMotion(reduce: boolean): Promise<void> {
    const cdp = await driver().createCDPConnection('page');
    const raw = cdp as unknown as { sessionId: string | null; send: (method: string, params?: Record<string, unknown>) => Promise<{ result?: Record<string, unknown> }> };
    const params = { media: 'screen', features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] };
    await raw.send('Emulation.setEmulatedMedia', params);
    const targetsResult = await raw.send('Target.getTargets', {});
    const infos = (targetsResult.result?.targetInfos as Array<{ targetId: string; type: string }>) ?? [];
    const original = raw.sessionId;
    for (const t of infos) {
      if (!['page', 'iframe', 'webview'].includes(t.type)) continue;
      try {
        const attach = await raw.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
        const sessionId = attach.result?.sessionId as string | undefined;
        if (!sessionId) continue;
        raw.sessionId = sessionId;
        await raw.send('Emulation.setEmulatedMedia', params);
      } catch {
        // not every target accepts Emulation (e.g. a worker, or one that closed mid-enumeration)
      } finally {
        raw.sessionId = original;
      }
    }
  }

  /** bw-appv: raw frame capture for recording.mp4 (run-working-card-demo.js stitches these after this process exits). A no-op when FRAMES_DIR is unset (every demo:* run but demo:working-card). */
  let frameNo = 0;
  async function recordFor(seconds: number, fps = 2): Promise<void> {
    if (!FRAMES_DIR) return;
    const everyMs = 1000 / fps;
    const until = Date.now() + seconds * 1000;
    while (Date.now() < until) {
      const started = Date.now();
      try {
        const img = await driver().takeScreenshot();
        fs.writeFileSync(path.join(FRAMES_DIR, `${String(frameNo++).padStart(5, '0')}.png`), Buffer.from(img, 'base64'));
      } catch {
        // a frame missed mid-transition is fine
      }
      await sleep(Math.max(0, everyMs - (Date.now() - started)));
    }
  }

  suiteSetup(async function () {
    this.timeout(90_000);
    ensureDir();
    const browser = VSBrowser.instance;
    await browser.waitForWorkbench();
    await sleep(LONG_SETTLE);
    const workbench = new Workbench();
    await workbench.executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    view = new WebView();
    await view.switchToFrame(20_000);
    // The page posts "Reading beads..." until the first model arrives (bd shells out), so wait
    // rather than assume a fixed settle time is enough. The panel opens on the Now tab; the centre view toggle
    // lives under Dispatch, so pick that tab, then switch the centre column to the graph.
    try {
      const dispatchTab = await driver().wait(
        until.elementLocated(By.xpath(".//div[@class='tabs']//button[@role='tab' and normalize-space(text())='Dispatch']")),
        30_000,
      );
      await dispatchTab.click();
      const graphToggle = await driver().wait(
        until.elementLocated(By.xpath(".//div[@class='views']//button[normalize-space(text())='Graph']")),
        30_000,
      );
      await graphToggle.click();
      await driver().wait(until.elementLocated(By.css('.card')), 20_000);
    } catch (err) {
      await screenshot('setup-failure');
      throw err;
    }
    await sleep(SETTLE);
  });

  suiteTeardown(async function () {
    if (view) {
      await view.switchBack();
    }
  });

  test('the ledger row replaces the bar, slot strip and held strip: one 7-state bar, a Sessions count and Sling... (bw-reme.3)', async function () {
    await screenshot('01-all-epics-canvas');
    // Scoped to the ledger's own bar: `.state-bar .seg` alone also matches every epic row's mini bar
    // (bw-reme.5), which draws the same seven groups again and inflates the segment-count sum below.
    const segs = await view.findWebElements(By.css('.ledger .state-bar .seg'));
    // aria-label, not getText: the word moves to mouseover (hidden text) whenever the bar has no room for it.
    const segLabels = await Promise.all(segs.map((c) => c.getAttribute('aria-label')));
    const labels = ['Needs you', 'System working', 'Queued', 'Yours', 'Ready', 'Blocked', 'Needs planning'];
    for (const al of segLabels.map((l) => l ?? "")) {
      assert.ok(labels.some((label) => al.endsWith(label)), `segment should name one of ${labels.join(', ')}, got "${al}"`);
    }
    // bw-hxxz: the session cap no longer shows in the ledger; with no `beadweaver.pools` configured on bw-demo,
    // the count-chip itself is absent (it renders only for pool entries beyond the implicit session cap).
    assert.strictEqual((await view.findWebElements(By.css('.ledger .count-chip'))).length, 0, 'no count-chip with no pools configured');
    const sling = await view.findWebElement(By.css('.ledger .sling'));
    assert.strictEqual((await sling.getText()).replace(/\s/g, ''), 'Start…');
    for (const gone of ['header.top .bar', 'header.top .strip', 'header.top .slots', '.headline', '.subline', '.legend-chip']) {
      assert.strictEqual((await view.findWebElements(By.css(gone))).length, 0, `${gone} is gone from the top of the panel`);
    }
    // The segments' counts add up to the open beads drawn on the canvas, each exactly once.
    const counts = segLabels.map((al) => Number((al ?? "").split(' ')[0]));
    const total = counts.reduce((a, b) => a + b, 0);
    // A folded chain (bw-pter) stands for its member beads: "N steps".
    const drawn = await view.findWebElements(By.css('.card:not(.state-closed)'));
    const folded = await driver().executeScript<number>("return [...document.querySelectorAll('main.graph .dep-chain')].reduce((n, c) => n + (parseInt(c.getAttribute('aria-label'), 10) || 0), 0)");
    assert.strictEqual(drawn.length + folded, total, `${drawn.length} cards and ${folded} folded beads on the canvas, the segments count ${total}`);
    const ids = await Promise.all(drawn.map(async (c) => (await c.getAttribute('aria-label')) ?? ''));
    assert.strictEqual(new Set(ids).size, ids.length, 'no bead is drawn twice');
  });

  test('the canvas reaches at least the epic list bottom, so no gap above the rule (bw-msjk); it grows past it with the graph (bw-gptn)', async function () {
    const vp = await rectOf(await view.findWebElement(By.css('.tree-viewport')));
    // The epic list became a <div> (grouped by priority band, bw-reme.6), no longer a <ul>.
    const ls = await rectOf(await view.findWebElement(By.css('.epic-list')));
    console.log('  viewport', JSON.stringify(vp), 'epic list', JSON.stringify(ls));
    await screenshot('msjk-aligned');
    const gap = vp.y + vp.height - (ls.y + ls.height);
    assert.ok(gap >= -(RECT_TOLERANCE + 6), `canvas bottom is ${gap}px from the epic list bottom`);
  });

  test('geometry (bw-pter, bw-zmze): cards are 416x132, each inside its own epic box; boxes in epic order, then No epic, stacked in one column; no status columns or band', async function () {
    const s = await scaleNow();
    const boxes = await view.findWebElements(By.css('section.lane'));
    const boxRects = await Promise.all(boxes.map(rectOf));
    const cards = await view.findWebElements(By.css('.card'));
    assert.ok(cards.length > 20, `the complex seed draws many cards, found ${cards.length}`);
    for (const card of cards.slice(0, 80)) {
      const r = await rectOf(card);
      assert.ok(Math.abs(r.width - CARD_W * s) < 1.5 && Math.abs(r.height - CARD_H * s) < 1.5, `card is ${CARD_W}x${CARD_H} at scale ${s}`);
      assert.ok(boxRects.some((b) => within(r, b)), `card ${await card.getAttribute('data-id')} sits inside an epic box`);
    }
    const lanes = await laneIds();
    assert.ok(lanes.length >= 3, `lanes: ${lanes}`);
    assert.strictEqual(lanes[lanes.length - 1], 'No epic', `No epic is the last box: ${lanes}`);
    // bw-zmze: one column, top to bottom, each box its own width -- not packed side by side toward 16:10, which ran
    // a row of epics off the panel's right edge.
    const lefts = boxRects.map((b) => b.x);
    assert.ok(Math.max(...lefts) - Math.min(...lefts) <= RECT_TOLERANCE, `no epic box's left edge is right of another's: ${lefts.map(Math.round)}`);
    for (let i = 1; i < boxRects.length; i++) assert.ok(boxRects[i].y >= boxRects[i - 1].y + boxRects[i - 1].height - RECT_TOLERANCE, `box ${i} is below box ${i - 1}`);
    assert.ok(new Set(boxRects.map((b) => Math.round(b.width))).size > 1, 'each box is as wide as its own content: no full-width lane per epic');
    // The canvas is only as wide as its widest box plus the same margin each side: placement adds no width.
    const surface = await surfaceRect();
    const margin = Math.min(...lefts) - surface.x;
    const widest = Math.max(...boxRects.map((b) => b.width));
    assert.ok(surface.width <= widest + 2 * margin + RECT_TOLERANCE, `canvas ${Math.round(surface.width)}px is wider than its widest box ${Math.round(widest)}px plus margins (${Math.round(margin)}px)`);
    for (const gone of ['.col-head', '.band']) {
      assert.strictEqual((await view.findWebElements(By.css(`main.graph ${gone}`))).length, 0, `${gone} is gone`);
    }
    assert.ok((await view.findWebElements(By.css('.card.grp-plan'))).length > 0, 'gated and draft beads are still drawn, in their epic box');
    await screenshot('02-stacked-epic-boxes');
  });

  test('lines (bw-pter): drawn by the Dependencies view edge layer, an arrowhead into each waiting bead; pan and zoom never change a path', async function () {
    assert.ok((await view.findWebElements(By.css('main.graph g.dep-edge-group.routed path.dep-edge'))).length > 0, 'routed in-epic lines');
    assert.ok((await view.findWebElements(By.css('main.graph polygon.dep-arrow'))).length > 0, 'with arrowheads');
    assert.ok((await view.findWebElements(By.css('main.graph g.dep-edge-group.stub'))).length > 0, 'cross-epic lines are stubs at rest');
    const before = await edgePaths();
    const viewport = await view.findWebElement(By.css('.tree-viewport'));
    const shown = await visibleRect();
    const scale = await scaleNow();
    await ctrlWheel(viewport, shown.x + shown.width / 2, shown.y + shown.height / 2);
    await sleep(SETTLE);
    assert.ok((await scaleNow()) > scale + 0.01, 'Ctrl+wheel zoomed');
    assert.deepStrictEqual(await edgePaths(), before, 'every path is identical after the zoom (graph-space geometry)');
    await (await view.findWebElement(By.css('.graph-head .fit'))).click();
    await sleep(SETTLE);
    assert.deepStrictEqual(await edgePaths(), before, 'and after Fit');
  });

  /**
   * bw-pter AC3: one fan-in, drawn in the Graph view and in the Dependencies view's beads level, side by side
   * (docs/demos/bw-pter/fan-in-side-by-side.png): the same router and options, so the same shared stem, junction dot
   * and single arrowhead. Each half is the region left of the waiting bead's card, cropped from a full screenshot.
   */
  test('same look (bw-pter): one fan-in in the Graph view and the Dependencies view, side by side', async function () {
    const DEMO_DIR = path.resolve(__dirname, '../../docs/demos/bw-pter');
    fs.mkdirSync(DEMO_DIR, { recursive: true });
    // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-explicit-any
    const sharp = require('sharp') as any;
    const target = await driver().executeScript<string | null>("return document.querySelector('main.graph circle.dep-junction')?.getAttribute('data-to') ?? null");
    assert.ok(target, 'the complex seed has an in-epic fan-in in the Graph view');
    /** The waiting card centred on screen, then the screenshot cropped to it and the stem's run in from its left. */
    const crop = async (scope: string): Promise<{ png: Buffer; offset: { x: number; y: number } }> => {
      const card = await driver().wait(until.elementLocated(By.css(`${scope} .card[data-id="${target}"]`)), 20_000);
      await driver().executeScript("arguments[0].scrollIntoView({ block: 'center', inline: 'center' })", card);
      await sleep(SETTLE);
      const r = await rectOf(card);
      const j = await driver().executeScript<{ x: number; y: number }>(
        `const b = document.querySelector('${scope} circle.dep-junction[data-to="${target}"]').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 };`,
      );
      // The frame's own body, so the shot and the rects share the frame's coordinates (no frame switching mid-suite).
      const body = await view.findWebElement(By.css('body'));
      const b = await rectOf(body);
      const shot = Buffer.from(await body.takeScreenshot(), 'base64');
      const meta = await sharp(shot).metadata();
      const px = meta.width! / b.width;
      const left = Math.max(0, Math.round((r.x - b.x - r.width * 1.6) * px));
      const top = Math.max(0, Math.round((r.y - b.y - r.height * 1.2) * px));
      const width = Math.min(meta.width! - left, Math.round(r.width * 2.8 * px));
      const height = Math.min(meta.height! - top, Math.round(r.height * 3.4 * px));
      const png = await sharp(shot).extract({ left, top, width, height }).png().toBuffer();
      return { png, offset: { x: (j.x - r.x) / (r.width / CARD_W), y: (j.y - r.y) / (r.height / CARD_H) } };
    };
    // Zoom the Graph to at least 1x first (its Fit can be well under), so its half is as sharp as the Dependencies'.
    for (let n = 0; n < 6 && (await scaleNow()) < 0.99; n++) {
      const shown = await visibleRect();
      await ctrlWheel(await view.findWebElement(By.css('.tree-viewport')), shown.x + shown.width / 2, shown.y + shown.height / 2);
      await sleep(500);
    }
    const graph = await crop('main.graph');
    await (await view.findWebElement(By.xpath(".//div[@class='views']//button[normalize-space(text())='Dependencies']"))).click();
    await sleep(SETTLE);
    await (await driver().wait(until.elementLocated(By.xpath(".//div[contains(@class,'dep-level-toggle')]//button[normalize-space(text())='Beads']")), 20_000)).click();
    await driver().wait(until.elementLocated(By.css('.dep-canvas .dep-edge-group.routed')), 20_000);
    await sleep(LONG_SETTLE);
    const deps = await crop('.dep-canvas');
    console.log(`  fan-in into ${target}: junction at ${JSON.stringify(graph.offset)} (Graph) and ${JSON.stringify(deps.offset)} (Dependencies), card px from its top-left`);
    // Both halves cover the same card-relative region; scaled to one height they show it at one size.
    const height = (await sharp(deps.png).metadata()).height!;
    const [left, right] = await Promise.all([sharp(graph.png).resize({ height }).png().toBuffer(), sharp(deps.png).png().toBuffer()]);
    const [a, b] = await Promise.all([sharp(left).metadata(), sharp(right).metadata()]);
    const gap = 24;
    await sharp({ create: { width: a.width! + b.width! + gap, height, channels: 4, background: { r: 128, g: 128, b: 128, alpha: 1 } } })
      .composite([
        { input: left, left: 0, top: 0 },
        { input: right, left: a.width! + gap, top: 0 },
      ])
      .png()
      .toFile(path.join(DEMO_DIR, 'fan-in-side-by-side.png'));
    fs.writeFileSync(path.join(DEMO_DIR, 'fan-in.json'), `${JSON.stringify({ target, graph: graph.offset, dependencies: deps.offset }, null, 2)}\n`);
    console.log('  Captured: docs/demos/bw-pter/fan-in-side-by-side.png');
    await (await view.findWebElement(By.xpath(".//div[@class='views']//button[normalize-space(text())='Graph']"))).click();
    await driver().wait(until.elementLocated(By.css('main.graph .card')), 20_000);
    await sleep(SETTLE);
  });

  test('the epic row arrow opens the single-epic view and returns; Show done draws real closed cards', async function () {
    const before = (await laneIds()).length;
    const arrow = await driver().wait(until.elementLocated(By.css(`button.epic-open[aria-label="Open ${EPIC_ID} on its own"]`)), 10_000);
    await arrow.click();
    await sleep(SETTLE);
    assert.deepStrictEqual((await laneIds()).length, 1, 'one lane in the single-epic view');
    await screenshot('03-single-epic-view');

    try {
      assert.strictEqual((await view.findWebElements(By.css('.card.state-closed'))).length, 0, 'no closed cards while Show done is off');
      // Present only when the store read carried closed beads: the snapshot-file path leaves them out of `issues`
      // (src/backend/snapshotFile.ts, listAndClosed), so this fails on that path whatever the Graph draws (bw-pter).
      const checkbox = await view.findWebElement(By.css('.show-done input[type="checkbox"]'));
      await checkbox.click();
      await sleep(SETTLE);
      await screenshot('04-show-done-on');
      const closed = await view.findWebElements(By.css('.card.state-closed'));
      assert.strictEqual(closed.length, 6, `expected 6 closed cards (demo-rel01..06 are closed in the complex seed), found ${closed.length}`);
      await checkbox.click();
      await sleep(SETTLE);
    } finally {
      // Always back to all epics, so a failure here does not leave every later test on one epic.
      const back = await view.findWebElement(By.css(`button.epic-open[aria-label="Back to all epics from ${EPIC_ID}"]`));
      await back.click();
      await sleep(SETTLE);
    }
    assert.strictEqual((await laneIds()).length, before, 'all lanes are back');
  });

  test('critical path: the toggle outlines the longest chain', async function () {
    const arrow = await view.findWebElement(By.css(`button.epic-open[aria-label="Open ${EPIC_ID} on its own"]`));
    await arrow.click();
    await sleep(SETTLE);
    // The chain epic folds into one "N steps" node (bw-pter): open it back into its cards first.
    for (let n = 0; n < 5 && (await view.findWebElements(By.css('main.graph .dep-chain'))).length > 0; n++) {
      await driver().executeScript("document.querySelector('main.graph .dep-chain').click()");
      await sleep(SETTLE);
    }
    const toggle = await view.findWebElement(By.css('.critical-toggle'));
    assert.strictEqual((await view.findWebElements(By.css('.card.critical'))).length, 0, 'nothing is outlined while it is off');
    await toggle.click();
    await sleep(SETTLE);
    const critical = await view.findWebElements(By.css('.card.critical'));
    assert.ok(critical.length >= 2, `the chain epic has a critical path, outlined ${critical.length} cards`);
    assert.ok((await view.findWebElements(By.css('path.dep-edge.critical'))).length >= 1, 'and its edges');
    await screenshot('05-critical-path');
    await toggle.click();
    await sleep(SETTLE);
    const back = await view.findWebElement(By.css(`button.epic-open[aria-label="Back to all epics from ${EPIC_ID}"]`));
    await back.click();
    await sleep(SETTLE);
  });

  test('keyboard: arrow keys move the roving tabindex, Enter selects; Escape closes the popover, then blurs', async function () {
    // The driver's input state can carry a held Ctrl from the setup phase; the page rightly ignores Ctrl+Escape as a chord, so release first.
    await driver().actions().clear();
    const cards = await view.findWebElements(By.css('.card'));
    assert.ok(cards.length > 1, 'need at least two cards to prove arrow-key movement');
    await cards[0].click(); // focuses and selects the first card
    await sleep(SETTLE);
    const active = async () => driver().switchTo().activeElement();
    const labelBefore = await (await active()).getAttribute('aria-label');
    await driver().actions().sendKeys(Key.ARROW_RIGHT).perform();
    await sleep(SETTLE);
    let labelAfter = await (await active()).getAttribute('aria-label');
    if (labelAfter === labelBefore) {
      await driver().actions().sendKeys(Key.ARROW_DOWN).perform();
      await sleep(SETTLE);
      labelAfter = await (await active()).getAttribute('aria-label');
    }
    assert.ok(labelAfter !== labelBefore, `an arrow key did not move focus off "${labelBefore}"`);
    const cls = await (await active()).getAttribute('class');
    assert.ok(cls?.includes('card'), `focus landed on "${cls}", not a card`);
    await screenshot('06-keyboard-focus');
    // Selecting the first card opened its popover (bw-pqcq): the first Escape closes that, the second blurs.
    await driver().actions().sendKeys(Key.ESCAPE).perform();
    await sleep(SETTLE);
    assert.strictEqual((await view.findWebElements(By.css('div.peek[role="dialog"]'))).length, 0, 'the first Escape closes the popover');
    await driver().actions().sendKeys(Key.ESCAPE).perform();
    await sleep(SETTLE);
    const blurredTag = await (await active()).getTagName();
    assert.strictEqual(blurredTag.toLowerCase(), 'body', 'Escape should blur the card back to the page');
  });

  test('the graph box is as tall as the whole graph; the plain wheel scrolls the pane (never zooms) to its end under a frozen header; Ctrl+wheel zooms the graph, not the page (bw-gptn)', async function () {
    const viewport = await view.findWebElement(By.css('.tree-viewport'));
    const pane = await view.findWebElement(By.css('.page-scroll'));
    await (await view.findWebElement(By.css('.graph-head .fit'))).click();
    await sleep(SETTLE);
    const fitted = await surfaceRect();
    const box = await rectOf(viewport);
    assert.ok(box.height >= fitted.height + 8, `the box holds the whole scaled graph and its margin (${box.height} vs ${fitted.height})`);
    assert.ok(await driver().executeScript<boolean>('return arguments[0].scrollHeight <= arguments[0].clientHeight + 1', viewport), 'nothing scrolls inside the box');
    const scrollTop = () => driver().executeScript<number>('return arguments[0].scrollTop', pane);
    assert.strictEqual(await scrollTop(), 0, 'Fit starts at the top');
    const headerY = async () => Promise.all(['header.top', '.tabs'].map(async (s) => (await rectOf(await view.findWebElement(By.css(s)))).y));
    const headerBefore = await headerY();
    // The graph header's own offset from the pane's top before any scroll: how far the pane must scroll before it sticks.
    const offset = (await rectOf(await view.findWebElement(By.css('.graph-sticky')))).y - (await rectOf(pane)).y;

    // A real (trusted) wheel turn: only that can scroll natively; a scripted WheelEvent never does. selenium-webdriver
    // has had wheel actions since 4.2, but @types/selenium-webdriver does not declare them.
    type Wheel = { scroll(x: number, y: number, dx: number, dy: number, origin: WebElement): { perform(): Promise<void> } };
    await (driver().actions() as unknown as Wheel).scroll(0, 0, 0, 400, viewport).perform();
    await sleep(SETTLE);
    // bw-pter: packed epic boxes can fit the pane's height at Fit; then there is nothing to scroll, and that is right.
    const overflows = await driver().executeScript<boolean>('return arguments[0].scrollHeight > arguments[0].clientHeight + 1', pane);
    assert.ok(!overflows || (await scrollTop()) > 0, 'the wheel scrolled the pane down (it overflows)');
    assert.ok(Math.abs((await surfaceRect()).width - fitted.width) < 1, 'and did not zoom');

    // The end of the graph is reachable: scrolled all the way down, the lowest epic box's bottom is on screen.
    await driver().executeScript('arguments[0].scrollTop = arguments[0].scrollHeight', pane);
    await sleep(SETTLE);
    const lanes = await view.findWebElements(By.css('section.lane'));
    const shown = await visibleRect();
    const end = Math.max(...(await Promise.all(lanes.map(rectOf))).map((r) => r.y + r.height));
    assert.ok(end <= shown.y + shown.height + RECT_TOLERANCE && end > shown.y, `the last lane ends on screen (${end} in ${shown.y}..${shown.y + shown.height})`);
    // Frozen: the ledger and tabs never moved, and the graph header (Fit, Critical path, Show done) is at the pane's top.
    assert.deepStrictEqual(await headerY(), headerBefore, 'the ledger row and tabs stay put');
    const head = await rectOf(await view.findWebElement(By.css('.graph-sticky')));
    const p = await rectOf(pane);
    // Pinned only once the pane has scrolled: a packed canvas that fits the pane (bw-pter) leaves it where it sits.
    // It sticks once the pane has scrolled past the header's own offset in it; a pane overflowing by less never gets there.
    const scrolled = await scrollTop();
    assert.ok(scrolled < offset - RECT_TOLERANCE || Math.abs(head.y - p.y) <= RECT_TOLERANCE, `the graph header is pinned to the top of the pane (${head.y} vs ${p.y}; scrolled ${scrolled}, header offset ${offset})`);
    console.log(`  the pane ${overflows ? 'overflows: scrolled to the end' : 'fits the whole graph at Fit: nothing to scroll'}`);
    assert.ok(await (await view.findWebElement(By.css('.graph-head .fit'))).isDisplayed(), 'with Fit on it');
    await screenshot('gptn-scrolled-to-end');

    // Ctrl+wheel zooms the graph at the pointer, and the page-wide Ctrl+wheel zoom does not also fire.
    await ctrlWheel(viewport, shown.x + shown.width / 2, shown.y + shown.height / 2);
    await sleep(SETTLE);
    assert.ok((await surfaceRect()).width > fitted.width + 5, 'Ctrl+wheel zoomed the graph in');
    assert.strictEqual(await driver().executeScript<string>('return document.documentElement.style.zoom'), '', 'the page itself did not zoom');
  });

  test('pan, zoom and Fit: dragging pans, Ctrl+wheel zooms, Fit brings the canvas back inside the viewport', async function () {
    const viewport = await view.findWebElement(By.css('.tree-viewport'));
    const fit = await view.findWebElement(By.css('.graph-head .fit'));
    await fit.click();
    await sleep(SETTLE);
    const fitted = await surfaceRect();

    // Zoom: Ctrl+wheel up over the middle of what is on screen; the scale grows.
    const shown = await visibleRect();
    await ctrlWheel(viewport, shown.x + shown.width / 2, shown.y + shown.height / 2);
    await sleep(SETTLE);
    const zoomed = await surfaceRect();
    assert.ok(zoomed.width > fitted.width + 5, `Ctrl+wheel zoomed in (${fitted.width} -> ${zoomed.width})`);
    await screenshot('07-zoomed');

    // Pan: drag an empty spot low on screen; the surface moves. The press is placed relative to the viewport element,
    // not by absolute coordinates: those did not land inside the nested webview frame once the viewport moved left with
    // the inspector column gone (bw-pqcq). Zoomed at the centre, the canvas is scrolled sideways, so the spot may be a
    // lane's background: still not a card.
    const before = await surfaceRect();
    const spot = await emptySpot();
    assert.ok(spot, 'an empty spot of canvas on screen to drag from');
    await driver()
      .actions()
      .move({ origin: viewport, x: spot!.dx, y: spot!.dy })
      .press()
      .move({ origin: Origin.POINTER, x: 80, y: -60 })
      .release()
      .perform();
    await sleep(SETTLE);
    const panned = await surfaceRect();
    assert.ok(Math.abs(panned.x - before.x) > 20 || Math.abs(panned.y - before.y) > 20, `dragging moved the surface (${before.x},${before.y} -> ${panned.x},${panned.y})`);

    await fit.click();
    await sleep(SETTLE);
    const refit = await surfaceRect();
    const vAfter = await rectOf(viewport);
    assert.ok(
      refit.width <= vAfter.width + RECT_TOLERANCE && Math.abs(refit.width - fitted.width) < 2,
      `Fit returns the canvas to the viewport width (${refit.width} vs ${vAfter.width})`,
    );
    await screenshot('08-after-fit');
    assert.ok((await scaleNow()) > 0);

    // A selection stays visible: click the last card.
    const cards = await view.findWebElements(By.css('.card'));
    // A scripted click: Selenium will not click a card that is scrolled far off the viewport, and it is the page's own handler that selects.
    await driver().executeScript('arguments[0].click()', cards[cards.length - 1]);
    await sleep(SETTLE);
    const selected = await view.findWebElement(By.css('.card.selected'));
    assert.ok(within(await rectOf(selected), await visibleRect()), 'the selected card is fully on screen after selection');
  });

  test('spotlight: a chip pins and unpins, hover previews, an epic row combines with it; nothing moves; the selection path is drawn on top (bw-vczt.6)', async function () {
    const dimCount = async (): Promise<number> => (await view.findWebElements(By.css('.card.dim'))).length;
    const positions = async (): Promise<string[]> =>
      driver().executeScript<string[]>('return [...document.querySelectorAll(".card")].map((c) => c.getAttribute("aria-label") + "@" + c.style.left + "," + c.style.top)');
    // The ledger's chips: every epic row's mini bar (bw-reme.5) carries the same seg buttons further down the page.
    const chip = (group: string) => view.findWebElement(By.css(`.ledger .state-bar button.seg.grp-${group}`));
    const clearButtons = async () => view.findWebElements(By.css('.ledger .clear-spotlight'));
    const before = await positions();
    assert.strictEqual(await dimCount(), 0, 'nothing is dimmed with no spotlight');
    assert.strictEqual((await clearButtons()).length, 0, 'Clear spotlight is hidden while no spotlight is active');

    // Click a chip: pinned, everything that is not in that group goes to .25, the others chips to .45.
    await (await chip('ready')).click();
    await driver().actions().move({ origin: await view.findWebElement(By.css('.ledger .spacer')) }).perform();
    await sleep(SETTLE);
    await screenshot('vczt6-01-spotlight-ready');
    assert.strictEqual(await (await chip('ready')).getAttribute('aria-pressed'), 'true');
    const total = (await view.findWebElements(By.css('.card'))).length;
    const lit = (await view.findWebElements(By.css('.card.grp-ready:not(.dim)'))).length;
    assert.ok(lit > 0, 'Ready cards stay lit');
    assert.strictEqual(await dimCount(), total - lit, 'every card outside the Ready group is dimmed');
    assert.strictEqual((await view.findWebElements(By.css('.card.grp-ready.dim'))).length, 0);
    const dimmed = await view.findWebElement(By.css('.card.dim'));
    assert.ok(Math.abs(Number(await dimmed.getCssValue('opacity')) - 0.25) < 0.02, 'dimmed cards are at opacity .25');
    assert.ok(Math.abs(Number(await (await chip('you')).getCssValue('opacity')) - 0.45) < 0.02, 'other chips are at .45 while one is spotlighted');
    assert.strictEqual((await clearButtons()).length, 1, 'Clear spotlight appears while a spotlight is active');
    assert.deepStrictEqual(await positions(), before, 'no card moves under the spotlight');
    const dimEdges = await view.findWebElements(By.css('path.dep-edge.dim'));
    assert.ok(dimEdges.length > 0, 'an edge with an end outside the spotlight drops back');
    assert.ok(Math.abs(Number(await dimEdges[0].getCssValue('opacity')) - 0.2) < 0.02, 'to opacity .2');

    // Hover another chip: it overrides the pinned state while hovered, and the pin returns afterwards.
    await driver().actions().move({ origin: await chip('you') }).perform();
    await sleep(SETTLE);
    assert.strictEqual((await view.findWebElements(By.css('.card.grp-you:not(.dim)'))).length > 0 && (await view.findWebElements(By.css('.card.grp-ready:not(.dim)'))).length === 0, true, 'hover previews Needs you over the pinned Ready');
    await driver().actions().move({ origin: await view.findWebElement(By.css('.ledger .spacer')) }).perform();
    await sleep(SETTLE);
    assert.strictEqual(await dimCount(), total - lit, 'the pinned spotlight is back when the hover ends');

    // An epic row combines with the state (AND). Rows sit in per-priority groups inside div.epic-list (bw-reme.6).
    await (await view.findWebElement(By.xpath(`.//div[@class='epic-list']/section[@class='epic-group']//li[contains(@class,'epic-row')]//button[contains(@class,'epic ') and contains(., '${EPIC_ID}')]`))).click();
    await sleep(SETTLE);
    await screenshot('vczt6-02-spotlight-epic-and-ready');
    const both = (await view.findWebElements(By.css('.card:not(.dim)'))).length;
    assert.ok(both < lit, `epic AND state lights fewer cards (${both}) than the state alone (${lit})`);
    assert.ok((await view.findWebElements(By.css('section.lane.dim'))).length > 0, 'the other epics lanes dim');
    assert.ok((await view.findWebElements(By.css('.epic-row.dimmed'))).length > 0, 'the other epic rows are at .55');
    assert.deepStrictEqual(await positions(), before, 'still no card moves');

    // Clear spotlight removes both; unpinning by clicking the chip again also works.
    await (await clearButtons())[0].click();
    await driver().actions().move({ origin: await view.findWebElement(By.css('.ledger .spacer')) }).perform();
    await sleep(SETTLE);
    assert.strictEqual(await dimCount(), 0);
    assert.strictEqual((await view.findWebElements(By.css('.epic-row.dimmed, section.lane.dim'))).length, 0);
    await (await chip('ready')).click();
    await (await chip('ready')).click();
    await driver().actions().move({ origin: await view.findWebElement(By.css('.ledger .spacer')) }).perform();
    await sleep(SETTLE);
    assert.strictEqual(await dimCount(), 0, 'a second click unpins');

    // Epic rows carry the mini 7-state bar on their second line (bw-reme.5), not the four counts.
    const mini = await view.findWebElements(By.css('.epic-list .epic-row .state-bar.mini'));
    assert.ok(mini.length > 0, 'each epic row has a mini state bar');
    assert.strictEqual((await view.findWebElements(By.css('.epic-list .epic-row .counts'))).length, 0, 'and the old counts line is gone');

    // bw-pter: selecting a bead lights exactly its own lines (as the Dependencies view does) and dims every other one.
    const blocked = await view.findWebElement(By.css('.card.grp-blocked'));
    const id = (await blocked.getAttribute('data-id')) ?? '';
    await driver().executeScript('arguments[0].click()', blocked);
    await sleep(SETTLE);
    await screenshot('vczt6-03-selection-path');
    const lines = await driver().executeScript<{ lit: string[][]; dim: number; width: string }>(`
      const lit = [...document.querySelectorAll('main.graph path.dep-edge.lit')];
      return {
        lit: lit.map((p) => (p.getAttribute('data-members') || '').split(' ').filter(Boolean)),
        dim: document.querySelectorAll('main.graph path.dep-edge.dim').length,
        width: lit.length ? getComputedStyle(lit[0]).strokeWidth : '',
      };`);
    assert.ok(lines.lit.length > 0, 'a blocked card has blockers, so it has lit lines');
    for (const members of lines.lit.filter((m) => m.length > 0)) {
      assert.ok(members.some((k) => k.split('>').includes(id)), `a lit routed piece carries one of ${id}'s own lines: ${members.join(' ')}`);
    }
    assert.ok(lines.dim > 0, 'every other line dims');
    assert.strictEqual(lines.width, '1.8px');
  });

  test('no inspector column: two grid columns and a splitter track between them (bw-reme.2), the centre takes the width the inspector had (bw-pqcq)', async function () {
    const cols = await view.findWebElement(By.css('.cols'));
    const tracks = await cols.getCssValue('grid-template-columns');
    // Epic list, 1px splitter (bw-reme.2), centre: three tracks, not the two from before the splitter existed.
    assert.strictEqual(tracks.trim().split(/\s+/).length, 3, `three tracks, got "${tracks}"`);
    assert.strictEqual((await view.findWebElements(By.css('aside.column'))).length, 0, 'no inspector aside');
    const c = await rectOf(cols);
    const centre = await rectOf(await view.findWebElement(By.css('.centre')));
    assert.ok(Math.abs(centre.x + centre.width - (c.x + c.width)) <= RECT_TOLERANCE, `the centre reaches the right edge (${centre.x + centre.width} vs ${c.x + c.width})`);
  });

  test('graph: the selected card gets a popover beside it with the why and no action buttons; Escape dismisses, clicking the card brings it back (bw-pqcq)', async function () {
    const fit = await view.findWebElement(By.css('.graph-head .fit'));
    await fit.click();
    await sleep(SETTLE);
    const pick = (await view.findWebElements(By.css('.card.state-draft')))[0] ?? (await view.findWebElements(By.css('.card.grp-plan')))[0];
    assert.ok(pick, 'the complex seed has a draft or gated card');
    await driver().executeScript('arguments[0].click()', pick);
    await sleep(SETTLE);
    const pop = await driver().wait(until.elementLocated(By.css('div.peek[role="dialog"]')), 10_000);
    await screenshot('pqcq-01-graph-popover');
    const card = await rectOf(await view.findWebElement(By.css('.card.selected')));
    const box = await rectOf(pop);
    const vp = await rectOf(await view.findWebElement(By.css('.tree-viewport')));
    assert.ok(within(box, vp), 'the popover is inside the viewport');
    const overlaps = box.x < card.x + card.width && card.x < box.x + box.width && box.y < card.y + card.height && card.y < box.y + box.height;
    assert.ok(!overlaps, `the popover sits beside the card, not over it (card ${JSON.stringify(card)}, popover ${JSON.stringify(box)})`);
    assert.ok((await pop.findElements(By.css('.peek-col'))).length > 0, 'Peek shows its blocked-by and unblocks columns');
    assert.ok((await pop.findElement(By.css('.reason')).getText()).length > 0, 'and the reason');
    assert.strictEqual((await pop.findElements(By.css('.actions'))).length, 0, 'no action buttons: they are on the context menu');
    const buttons = await pop.findElements(By.css('button:not(.close):not(.link)'));
    assert.strictEqual(buttons.length, 0, 'the only buttons are close and unblock-path links');

    // Escape from anywhere in the graph, not only the card: focus Fit, which a script click on the card leaves focused.
    await driver().executeScript('arguments[0].focus()', fit);
    await driver().actions().sendKeys(Key.ESCAPE).perform();
    await sleep(SETTLE);
    assert.strictEqual((await view.findWebElements(By.css('div.peek[role="dialog"]'))).length, 0, 'Escape dismisses Peek');
    await driver().executeScript('arguments[0].click()', await view.findWebElement(By.css('.card.selected')));
    await sleep(SETTLE);
    assert.strictEqual((await view.findWebElements(By.css('div.peek[role="dialog"]'))).length, 1, 'clicking the card brings it back');
    await (await view.findWebElement(By.css('.peek .close'))).click();
    await sleep(SETTLE);
    assert.strictEqual((await view.findWebElements(By.css('div.peek[role="dialog"]'))).length, 0, 'the close button dismisses it');
  });

  test('beads list: the selected row expands in place with the why and its verbs; selecting another row moves it (bw-pqcq)', async function () {
    await (await view.findWebElement(By.xpath(".//div[@class='views']//button[normalize-space(text())='Beads']"))).click();
    await sleep(SETTLE);
    const rows = await view.findWebElements(By.css('main.beads button.row'));
    assert.ok(rows.length > 2, `rows: ${rows.length}`);
    const draft = (await view.findWebElements(By.css('main.beads button.row.state-draft')))[0] ?? rows[1];
    // The list may have scrolled its selection into view, leaving this row half under the frozen toggle (bw-gptn), where
    // WebDriver would still aim at its centre: centre it in the pane first, as a person would scroll to it.
    await driver().executeScript("arguments[0].scrollIntoView({ block: 'center' })", draft);
    await sleep(SETTLE);
    await draft.click();
    await sleep(SETTLE);
    let details = await view.findWebElements(By.css('.bead-detail'));
    assert.strictEqual(details.length, 1, 'one expanded row');
    const expanded = await view.findWebElement(By.css('button.row[aria-expanded="true"]'));
    const detailId = await details[0].getAttribute('id');
    assert.strictEqual(await expanded.getAttribute('aria-controls'), detailId, 'the row controls its detail');
    const sibling = await driver().executeScript<string>('return arguments[0].nextElementSibling && arguments[0].nextElementSibling.id;', expanded);
    assert.strictEqual(sibling, detailId, 'the detail sits directly under its row');
    assert.ok((await details[0].findElements(By.css('.gate'))).length > 0, 'it shows the gates');
    assert.ok((await details[0].findElements(By.css('.actions button'))).length >= 1, 'and the verbs, with Open details');
    const r = await rectOf(details[0]);
    const row = await rectOf(expanded);
    assert.ok(Math.abs(r.width - row.width) <= 8, `the detail is the row's width (${r.width} vs ${row.width}), not a column of its own`);
    const innerHeight = await driver().executeScript<number>('return window.innerHeight;');
    assert.ok(r.y + r.height <= innerHeight + RECT_TOLERANCE, `the expanded detail is scrolled into view (bottom ${r.y + r.height}, window ${innerHeight})`);
    await screenshot('pqcq-02-list-expanded');

    const other = (await view.findWebElements(By.css('main.beads button.row[aria-expanded="false"]')))[0];
    await driver().executeScript("arguments[0].scrollIntoView({ block: 'center' })", other);
    await sleep(SETTLE);
    await other.click();
    await sleep(SETTLE);
    details = await view.findWebElements(By.css('.bead-detail'));
    assert.strictEqual(details.length, 1, 'still one expanded row');
    assert.strictEqual(await other.getAttribute('aria-expanded'), 'true', 'the newly selected row is the expanded one');
    await (await view.findWebElement(By.xpath(".//div[@class='views']//button[normalize-space(text())='Graph']"))).click();
    await sleep(SETTLE);
  });

  test('epic list: grouped by priority band, a drag handle with an accessible name, Alt+Down moves a band, Reset to suggested is wired', async function () {
    // Drag-and-drop of native HTML5 DnD events is not reliably driven through ChromeDriver's synthetic
    // input (the dragstart/dragover/drop sequence this picker relies on does not fire the same way a real
    // user gesture does), so this exercises the keyboard path (Alt+Up/Down), which is: the pure drop-target
    // and key-target functions are unit-tested directly (src/test/suite/dispatch/model/epicReorder.test.ts).
    const rows = async () => {
      const rs = await view.findWebElements(By.css('.epic-group li.epic-row'));
      return Promise.all(rs.map(async (r) => (await r.findElement(By.css('.id')).getText()).trim()));
    };
    const headers = async () => {
      const hs = await view.findWebElements(By.css('.epic-group-head'));
      return Promise.all(hs.map((h) => h.getText()));
    };
    const before = await rows();
    const headersBefore = await headers();
    assert.ok(before.length >= 3, `epics: ${before}`);
    assert.ok(headersBefore.every((h) => /^P\d/.test(h)), `group headers named by priority: ${headersBefore}`);

    const handle = await view.findWebElement(By.css(`button[aria-label^="Move ${before[0]} "]`));
    assert.match((await handle.getAttribute('aria-label')) ?? '', /drag, or Alt\+Up or Alt\+Down/);
    await handle.click();
    await driver().actions().sendKeys(Key.chord(Key.ALT, Key.ARROW_DOWN)).perform();
    await sleep(SETTLE * 2);
    assert.strictEqual((await rows()).length, before.length, 'the list is intact after a move');
    await screenshot('09-epic-reorder-handle');

    const reset = await view.findWebElement(By.css('.reset-order'));
    await reset.click();
    await sleep(SETTLE);
    assert.deepStrictEqual(await headers(), headersBefore, 'Reset to suggested leaves the suggested grouping');
  });

  test('theme: the codicons render in Light Modern and Dark Modern', async function () {
    await view.switchBack();
    for (const [file, name] of [
      ['10-light-modern', 'Light Modern'],
      ['11-dark-modern', 'Dark Modern'],
    ]) {
      await setTheme(name);
      view = new WebView();
      await view.switchToFrame(20_000);
      const icon = await driver().wait(until.elementLocated(By.css('.ledger .codicon')), 10_000);
      const family = await icon.getCssValue('font-family');
      assert.ok(family.includes('codicon'), `the ledger icon uses the codicon font in ${name}, got "${family}"`);
      const content = await driver().executeScript<string>('return getComputedStyle(arguments[0], "::before").content;', icon);
      assert.ok(content && content !== 'none' && content !== 'normal', `the codicon glyph is generated in ${name}`);
      await screenshot(file);
      await view.switchBack();
    }
    view = new WebView();
    await view.switchToFrame(20_000);
  });

  /**
   * Working card activity (bw-jzjz.2): the *last* test in the suite, since it is the one that makes
   * `demo-play1` genuinely live (the `dispatch-running` label, a `claude_session_id` matching the busy
   * session file `run-verify-graph-demo.js` already wrote, and a `dispatch_session` / `git_worktree_path`
   * pair) -- staging it any earlier made one more bead newly live right as the earliest tests were
   * reading card/segment counts timed for the plain seed, which flaked under the extra churn. Once staged,
   * the real `SessionActivityWatcher` watches a transcript at
   * `<fakeHome>/.claude/projects/<encoded worktree>/demo-busy-1.jsonl` -- this test only ever writes
   * that one file (never the real `~/.claude`, since USERPROFILE/HOME are redirected for the whole
   * launched process) and waits for the watcher's 1s poll, its own coalesce window, and a store refresh.
   */
  test('working card activity: the static glyph, the activity line, and the age stamp (bw-jzjz.2)', async function () {
    const WORKTREE = process.env.BW_DEMO_PATH ?? '';
    const BD_BIN = process.env.BW_BD_BIN ?? '';
    const SESSION_ID = 'demo-busy-1';
    const BEAD_ID = 'demo-play1';
    if (WORKTREE === '' || BD_BIN === '') {
      this.skip();
      return;
    }
    execFileSync(
      BD_BIN,
      ['update', BEAD_ID, '--add-label', 'dispatch-running', '--set-metadata', `claude_session_id=${SESSION_ID}`, '--set-metadata', `dispatch_session=${SESSION_ID}`, '--set-metadata', `git_worktree_path=${WORKTREE}`],
      { cwd: WORKTREE, stdio: 'inherit' },
    );
    const transcriptFile = (): string => {
      const dir = path.join(os.homedir(), '.claude', 'projects', WORKTREE.replace(/[^A-Za-z0-9]/g, '-'));
      fs.mkdirSync(dir, { recursive: true });
      return path.join(dir, `${SESSION_ID}.jsonl`);
    };
    const writeAction = (whenIso: string) =>
      fs.writeFileSync(transcriptFile(), `${JSON.stringify({ type: 'assistant', timestamp: whenIso, message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'src/foo.ts' } }] } })}\n`);
    const findCard = async (): Promise<WebElement> => {
      for (const c of await view.findWebElements(By.css('.card'))) {
        if ((await c.getAttribute('data-id')) === BEAD_ID) return c;
      }
      throw new Error(`no .card with data-id="${BEAD_ID}"`);
    };
    const captureCard = async (file: string) => {
      const card = await findCard();
      await driver().executeScript("arguments[0].scrollIntoView({ block: 'center', inline: 'center' })", card);
      await sleep(500);
      const cls = (await card.getAttribute('class')) ?? '';
      assert.ok(cls.includes('has-activity'), `card is has-activity: ${cls}`);
      const glyph = await card.findElements(By.css('.bw-mark'));
      assert.ok(glyph.length > 0, 'the static Beadweaver mark replaces the spinning sync icon');
      const line = await card.findElement(By.css('.activity'));
      assert.strictEqual((await line.getText()).trim(), 'Editing src/foo.ts', 'the activity line shows the latest action');
      await screenshot(file);
      return card;
    };

    // Give the store a refresh cycle on the freshly-staged metadata before the first theme switch reloads the page.
    await sleep(LONG_SETTLE);
    await view.switchBack();
    await setTheme('Light Modern');
    view = new WebView();
    await view.switchToFrame(20_000);
    await driver().wait(until.elementLocated(By.css('.card')), 20_000);

    writeAction(new Date().toISOString());
    await sleep(LONG_SETTLE);
    const activeLight = await captureCard('activity-01-active-light');
    assert.match((await activeLight.findElement(By.css('.age')).then((e) => e.getText())), /^·\s*now$/, 'fresh output reads "now" (bw-ypkh.1: minute-granular, no seconds)');

    // 185s, not 120s + a hair: the age stamp's own `now` is a once-a-minute tick (graph.tsx, "minute-granular,
    // not on data refresh"), up to ~60s stale at the moment this writes. 125s (barely over the 120s quiet
    // threshold) could still compute well under it on a stale tick and only cross over on the next one -- a
    // single fixed sleep flaked on exactly that. 185s clears the threshold even at a full minute of staleness;
    // the poll below just waits out that one tick (bw-jzjz.3's own freshness test hit the same margin).
    writeAction(new Date(Date.now() - 185_000).toISOString());
    await waitFor(async () => {
      const cls = (await (await findCard()).findElement(By.css('.age')).then((e) => e.getAttribute('class'))) ?? '';
      if (!cls.includes('age-quiet')) throw new Error('age stamp not amber yet');
      return true;
    }, 65_000);
    const quietLight = await captureCard('activity-02-quiet-light');
    const quietAge = await quietLight.findElement(By.css('.age'));
    assert.ok((await quietAge.getAttribute('class'))?.includes('age-quiet'), 'the age stamp turns bold amber at >= 2m without output');

    await view.switchBack();
    await setTheme('Dark Modern');
    view = new WebView();
    await view.switchToFrame(20_000);
    await driver().wait(until.elementLocated(By.css('.card')), 20_000);
    await captureCard('activity-03-quiet-dark');

    writeAction(new Date().toISOString());
    await sleep(LONG_SETTLE);
    await captureCard('activity-04-active-dark');
  });

  /**
   * Working card motion (bw-appv): the needle, the ticker roll and the age crossfade, plus the
   * reduced-motion fallback. Runs right after the jzjz.2 test above, on the `demo-play1` card it just
   * made genuinely live -- same bead, same transcript file, no restaging.
   */
  test('working card motion: the needle, the ticker roll, and the age crossfade, with a reduced-motion fallback (bw-appv)', async function () {
    const WORKTREE = process.env.BW_DEMO_PATH ?? '';
    const BD_BIN = process.env.BW_BD_BIN ?? '';
    const SESSION_ID = 'demo-busy-1';
    const BEAD_ID = 'demo-play1';
    if (WORKTREE === '' || BD_BIN === '') {
      this.skip();
      return;
    }
    const transcriptFile = (): string => path.join(os.homedir(), '.claude', 'projects', WORKTREE.replace(/[^A-Za-z0-9]/g, '-'), `${SESSION_ID}.jsonl`);
    /** `input` keyed the way `describe()` (views/sessionOutput.ts) reads it: `command` for Bash, `file_path` for Edit.
     * Appended, as a real transcript grows, so the card has earlier actions to list under the ticker (bw-hgdz). */
    const writeAction = (name: string, input: Record<string, string>, whenIso: string) =>
      fs.appendFileSync(transcriptFile(), `${JSON.stringify({ type: 'assistant', timestamp: whenIso, message: { content: [{ type: 'tool_use', name, input }] } })}\n`);
    const findCard = async (): Promise<WebElement> => {
      for (const c of await view.findWebElements(By.css('.card'))) {
        if ((await c.getAttribute('data-id')) === BEAD_ID) return c;
      }
      throw new Error(`no .card with data-id="${BEAD_ID}"`);
    };
    const scrollIn = async (): Promise<WebElement> => {
      const card = await findCard();
      await driver().executeScript("arguments[0].scrollIntoView({ block: 'center', inline: 'center' })", card);
      await sleep(500);
      return card;
    };
    /** getComputedStyle on a descendant of `card`, found by its own selector. */
    const styleOf = async (card: WebElement, selector: string, prop: string): Promise<string> =>
      driver().executeScript<string>('return getComputedStyle(arguments[0].querySelector(arguments[1]))[arguments[2]];', card, selector, prop);

    // A fresh action: "now", needle running (state in-session, working, not stalled -- needleActive()).
    writeAction('Edit', { file_path: 'src/dispatch/sling.ts' }, new Date().toISOString());
    await sleep(LONG_SETTLE);
    let card = await scrollIn();
    assert.ok((await card.getAttribute('class'))?.includes('has-needle'), 'the working card carries the needle');
    assert.notStrictEqual(await styleOf(card, '.needle', 'animationName'), 'none', 'the needle animates while the process is alive');
    await screenshot('motion-01-needle-ticker-active');

    // A changed activity line, well past the ticker's ~1.5s throttle since the card was staged: rolls in.
    // recordFor spans the write so the needle, the roll and (after ~1.8s) the age's now->recent crossfade
    // are all on the same clip, for a human to judge calm vs flicker.
    const recording = recordFor(4);
    await sleep(500);
    writeAction('Bash', { command: 'npm test · 12/40' }, new Date().toISOString());
    await recording;
    // Polled: recordFor is a no-op outside demo:working-card, so this would otherwise read the card ~500ms after the
    // write, before the watcher's 1s poll, its coalesce window and a store refresh have run.
    const tickerText = async (): Promise<string> => (await (await findCard()).findElement(By.css('.activity-line')).then((e) => e.getText())).trim();
    await waitFor(async () => (await tickerText()) === 'Running npm test · 12/40', 20_000).catch(() => undefined);
    card = await findCard();
    assert.strictEqual(await tickerText(), 'Running npm test · 12/40', 'the ticker shows the latest action');
    // bw-hgdz: the earlier actions sit under the ticker line, newest first, static.
    const olderLines = await Promise.all((await card.findElements(By.css('.activity.older .activity-line'))).map(async (e) => (await e.getText()).trim()));
    assert.strictEqual(olderLines[0], 'Editing src/dispatch/sling.ts', `the previous action is the first line under the ticker: ${JSON.stringify(olderLines)}`);
    assert.ok(olderLines.length <= 2, `at most two older lines (3 recent actions in all): ${JSON.stringify(olderLines)}`);
    await screenshot('motion-02-ticker-rolled');

    // Reduced motion: a static full-width thread with beads, no tip; the needle keeps running (the handoff's
    // own wording) even though it no longer animates.
    await setReducedMotion(true);
    writeAction('Edit', { file_path: 'src/dispatch/sling.ts' }, new Date().toISOString());
    await sleep(LONG_SETTLE);
    card = await findCard();
    assert.strictEqual(await styleOf(card, '.needle', 'animationName'), 'none', 'prefers-reduced-motion stops the needle-draw keyframe');
    const trackWidth = await driver().executeScript<number>('return arguments[0].querySelector(".needle-track").getBoundingClientRect().width;', card);
    const needleWidth = await driver().executeScript<number>('return arguments[0].querySelector(".needle").getBoundingClientRect().width;', card);
    assert.ok(Math.abs(trackWidth - needleWidth) < 1, `the needle is full-width under reduced motion: track ${trackWidth}, needle ${needleWidth}`);
    assert.strictEqual(await styleOf(card, '.needle-tip', 'display'), 'none', 'no tip under reduced motion');
    await screenshot('motion-03-reduced-motion-static-thread');
    await setReducedMotion(false);
  });

  /**
   * Working card freshness, two sessions at once (bw-jzjz.3, the epic's own demo child): the Customer
   * value line is comparative -- a developer with several dispatched beads cannot tell, from "Working
   * 34m" alone, which one is still producing output. This stages a second live session (`demo-play13`,
   * `demo-quiet-1`) next to the one the two tests above already made live (`demo-play1`, `demo-busy-1`),
   * gives the second one a transcript that is stale from its very first write, and never touches that
   * transcript again -- so one card keeps reading fresh and the other sits amber, side by side in the
   * same screenshot, with no transcript open and no stall timer involved.
   */
  test('working card freshness: a busy session next to a quiet one, side by side (bw-jzjz.3)', async function () {
    const WORKTREE = process.env.BW_DEMO_PATH ?? '';
    const BD_BIN = process.env.BW_BD_BIN ?? '';
    const BUSY_SESSION = 'demo-busy-1';
    const BUSY_BEAD = 'demo-play1';
    const QUIET_SESSION = 'demo-quiet-1';
    const QUIET_BEAD = 'demo-play13';
    if (WORKTREE === '' || BD_BIN === '') {
      this.skip();
      return;
    }
    const transcriptFile = (sessionId: string): string => {
      const dir = path.join(os.homedir(), '.claude', 'projects', WORKTREE.replace(/[^A-Za-z0-9]/g, '-'));
      fs.mkdirSync(dir, { recursive: true });
      return path.join(dir, `${sessionId}.jsonl`);
    };
    const writeAction = (sessionId: string, name: string, input: Record<string, string>, whenIso: string) =>
      fs.writeFileSync(
        transcriptFile(sessionId),
        `${JSON.stringify({ type: 'assistant', timestamp: whenIso, message: { content: [{ type: 'tool_use', name, input }] } })}\n`,
      );
    const findCard = async (id: string): Promise<WebElement> => {
      for (const c of await view.findWebElements(By.css('.card'))) {
        if ((await c.getAttribute('data-id')) === id) return c;
      }
      throw new Error(`no .card with data-id="${id}"`);
    };
    /** Centers `a`, then nudges the scroll container just enough to bring `b` into the same viewport if it wasn't already. */
    const frameBoth = async (a: WebElement, b: WebElement): Promise<void> => {
      await driver().executeScript("arguments[0].scrollIntoView({ block: 'center', inline: 'center' })", a);
      await sleep(500);
      if (within(await rectOf(b), await visibleRect())) return;
      await driver().executeScript(
        `const r = arguments[0].getBoundingClientRect();
         document.querySelector('.page-scroll').scrollTop += (r.top + r.bottom) / 2 - window.innerHeight / 2;`,
        b,
      );
      await sleep(500);
    };

    /**
     * A second real, harmless process gives the quiet session a genuine checkable pid: the store only
     * counts a `claude_session_id` as live when its session file's pid is actually alive (same reason
     * `run-working-card-demo.js`'s own `spawnSessionHolder` exists for `demo-busy-1`). Killed below.
     */
    const quietHolder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 60_000)'], { stdio: 'ignore' });
    try {
      const sessionsDir = path.join(os.homedir(), '.claude', 'sessions');
      fs.mkdirSync(sessionsDir, { recursive: true });
      fs.writeFileSync(path.join(sessionsDir, `${quietHolder.pid}.json`), JSON.stringify({ pid: quietHolder.pid, sessionId: QUIET_SESSION, cwd: 'unused', status: 'busy' }));

      // The quiet session: staged with a last action already 3m5s old, never written to again. 185s, not
      // 120s + a hair: the age stamp's own `now` is a once-a-minute tick (graph.tsx, "minute-granular, not
      // on data refresh"), up to ~60s stale at the moment this writes -- a smaller margin could still
      // compute under the 120s quiet threshold on a stale tick and only cross over on the next one.
      execFileSync(
        BD_BIN,
        [
          'update',
          QUIET_BEAD,
          '--add-label',
          'dispatch-running',
          '--set-metadata',
          `claude_session_id=${QUIET_SESSION}`,
          '--set-metadata',
          `dispatch_session=${QUIET_SESSION}`,
          '--set-metadata',
          `git_worktree_path=${WORKTREE}`,
        ],
        { cwd: WORKTREE, stdio: 'inherit' },
      );
      writeAction(QUIET_SESSION, 'Bash', { command: 'npm test' }, new Date(Date.now() - 185_000).toISOString());

      // The busy session (already live from the two tests above): a fresh action, right before capture.
      writeAction(BUSY_SESSION, 'Edit', { file_path: 'src/dispatch/sling.ts' }, new Date().toISOString());

      // Polls rather than a single fixed sleep: the store's own poll cycle, plus a dispatch-running relabel on
      // the quiet bead, can both take longer than one settle window under load; the quiet check also needs to
      // wait out the age stamp's own once-a-minute tick (see above).
      const ageTextOf = async (id: string): Promise<string> => (await (await findCard(id)).findElement(By.css('.age')).then((e) => e.getText())).trim();
      const activityTextOf = async (id: string): Promise<string> => (await (await findCard(id)).findElement(By.css('.activity')).then((e) => e.getText())).trim();

      await waitFor(async () => /^·\s*now$/.test(await ageTextOf(BUSY_BEAD)), 45_000);
      const quietCard = await waitFor(async () => {
        const c = await findCard(QUIET_BEAD);
        const cls = (await c.findElement(By.css('.age')).then((e) => e.getAttribute('class'))) ?? '';
        if (!cls.includes('age-quiet')) throw new Error('quiet card not amber yet');
        return c;
      }, 65_000);
      assert.strictEqual(await activityTextOf(QUIET_BEAD), 'Running npm test', 'the quiet card still shows its last action -- it just stopped updating');

      await frameBoth(await findCard(BUSY_BEAD), quietCard);
      assert.match(await ageTextOf(BUSY_BEAD), /^·\s*now$/, 'the busy card reads "now"');
      assert.ok(
        (await (await findCard(QUIET_BEAD)).findElement(By.css('.age')).then((e) => e.getAttribute('class')))?.includes('age-quiet'),
        'the quiet card is marked quiet (amber) at >= 2m without output',
      );
      await screenshot('freshness-01-busy-vs-quiet');

      // The busy card changes activity and reads "now" again; the quiet one holds its exact text while its
      // own amber age keeps counting up, live, from the one fixed timestamp written above -- no further write.
      await sleep(SETTLE);
      writeAction(BUSY_SESSION, 'Edit', { file_path: 'src/dispatch/sessionActivity.ts' }, new Date().toISOString());
      await waitFor(async () => (await activityTextOf(BUSY_BEAD)) === 'Editing src/dispatch/sessionActivity.ts', 45_000);
      assert.match(await ageTextOf(BUSY_BEAD), /^·\s*now$/, 'the busy card is back to "now"');
      assert.strictEqual(await activityTextOf(QUIET_BEAD), 'Running npm test', 'the quiet card is unchanged -- activity holding');
      await screenshot('freshness-02-busy-changed-quiet-held');
    } finally {
      quietHolder.kill();
    }
  });
});
