/**
 * Screenshot capture for the Dispatch centre toggle's new views (bw-uczr.3): light and dark PNGs of
 * whichever view `--view` asks for, against a real VS Code Extension Development Host window (the
 * same mechanism verify-bead-graph.ts and verify-graph-head-theme.ts use). Dependencies, Focus and
 * Matrix are placeholders until their own bead lands (bw-uczr.4/.5, .7, .10); this script's CLI and
 * output shape are the contract those beads' own `[review]` criteria point at, so it does not change
 * once they add real content.
 *
 * Run via: npm run demo:dep-views -- --view <graph|dependencies|focus|matrix|beads> [--level epics|beads] [--bead <id>] [--minimap map|list]
 * (scripts/demo/run-dep-views-demo.js parses the CLI and seeds the complex bw-demo scenario.)
 * Writes docs/demos/dep-views/screenshots/<view>-<light|dark>.png, or <view>-<minimap>-<light|dark>.png
 * when `--minimap` is given (bw-uczr.9), so a map run and a list run never overwrite each other.
 *
 * `BW_DEP_ROUTES=1` (bw-trds.10, `npm run demo:dep-routes`, scripts/demo/run-dep-routes-demo.js) replaces the
 * per-theme captures with the bw-trds epic's user-point-of-view walkthrough on the beads level: the canvas at
 * rest, a fan-in, a fan-out, a bead selected within its epic and one whose blocker sits in another epic. The
 * beads are picked from the rendered markup (junction dots, `data-members`, cross-epic stubs), not hard-coded,
 * so a reseeded bw-demo still yields each case; each beat checks what it shows, then writes a full-window shot
 * and a close-up, and the suite writes walkthrough.md beside screenshots/.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, WebView, By, InputBox, until } from 'vscode-extension-tester';

/** bw-trds.10: the dependency-routes walkthrough instead of the per-view theme captures. */
const ROUTES = process.env.BW_DEP_ROUTES === '1';
/** bw-uczr.16: the open-an-epic-and-seek-its-group check instead of the per-view theme captures. */
const SEEK = process.env.BW_DEP_SEEK === '1';
const OUT_ROOT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos', ROUTES ? 'dep-routes' : 'dep-views');
const OUT = path.join(OUT_ROOT, 'screenshots');
const VIEW = process.env.BW_DEP_VIEW ?? 'dependencies';
// Accepted now, for the views that add them (bw-uczr.7's bead, bw-uczr.9's minimap); unused by a placeholder.
const BEAD = process.env.BW_DEP_BEAD;
/** The Dependencies view's own level (bw-uczr.5): 'epics' (the default) or 'beads'. */
const LEVEL = process.env.BW_DEP_LEVEL;
// Focus only (bw-uczr.9): clicks the mini-map's own Map/List toggle before the screenshot.
const MINIMAP = process.env.BW_DEP_MINIMAP;
const SETTLE = 1000;
const LONG_SETTLE = 3500;

/** The toggle's button label for each centre id (webview/dispatch/index.tsx's `CENTRE_VIEWS`). */
const VIEW_LABEL: Record<string, string> = {
  graph: 'Graph',
  dependencies: 'Dependencies',
  focus: 'Focus',
  matrix: 'Matrix',
  beads: 'Beads',
};

function ensureDir(): void {
  fs.mkdirSync(OUT, { recursive: true });
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

suite(`Dependency views screenshot capture: ${VIEW} (bw-uczr.3)`, function () {
  this.timeout(10 * 60_000);
  let view: WebView;
  const driver = () => VSBrowser.instance.driver;

  async function shot(themeKey: string): Promise<void> {
    await sleep(500);
    const img = await driver().takeScreenshot();
    const name = VIEW === 'focus' && MINIMAP ? `${VIEW}-${MINIMAP}-${themeKey}.png` : `${VIEW}-${themeKey}.png`;
    fs.writeFileSync(path.join(OUT, name), Buffer.from(img, 'base64'));
    console.log(`  Captured: ${name}`);
  }

  async function clickToggle(label: string): Promise<void> {
    // The panel opens on its Now tab (bw-vkgh.2); the centre toggle lives on the Dispatch tab.
    const tab = await driver().wait(until.elementLocated(By.xpath(".//button[@role='tab'][normalize-space(text())='Dispatch']")), 20_000);
    if ((await tab.getAttribute('aria-selected')) !== 'true') {
      await tab.click();
      await sleep(SETTLE);
    }
    const toggle = await driver().wait(until.elementLocated(By.xpath(`.//div[@class='views']//button[normalize-space(text())='${label}']`)), 20_000);
    await toggle.click();
  }

  async function clickBeadRow(bead: string): Promise<void> {
    const rows = await view.findWebElements(By.xpath(`.//button[contains(@class,'row')][.//span[@class='meta'][contains(., '${bead}')]]`));
    if (rows.length > 0) {
      await rows[0].click();
    }
  }

  // Finds .dep-canvas's nearest ancestor that actually scrolls (computed overflow-x: auto/scroll --
  // .dep-canvas and .dep-graph both report a wider scrollWidth than clientWidth too, since they size to
  // their absolutely-positioned content without clipping it; the real scroll container is further up,
  // ".page-scroll") and sets its scrollLeft, in-page (no Selenium scrollIntoView, which also moves the
  // vertical scroll and can carry a sticky header out from under its own xpath-computed click point on
  // a later call).
  const SCROLL_CANVAS = `
    const canvas = document.querySelector('.dep-canvas');
    if (!canvas) return;
    let el = canvas.parentElement;
    while (el && !['auto', 'scroll'].includes(getComputedStyle(el).overflowX)) el = el.parentElement;
    if (el) el.scrollLeft = arguments[0] === 'end' ? el.scrollWidth : 0;
  `;

  /** The Dependencies view's beads level draws every group left to right in dependency order, at
   * whatever total width that comes to (`depGraph.tsx`'s own comment), and opens scrolled to the left
   * edge. Scrolled fully right so the screenshot actually shows the last group -- on the complex
   * bw-demo fixture, the Release ladder (bw-uczr.6's own folded chain). */
  async function scrollCanvasToEnd(): Promise<void> {
    // ELK lays the beads level out asynchronously: scroll only once it is drawn, not on "Laying out the beads…".
    await driver().wait(until.elementLocated(By.css('.dep-canvas .dep-chain')), 20_000);
    await driver().executeScript(SCROLL_CANVAS, 'end');
    // Scrolling right alone can land on empty canvas once the layout is taller than the viewport (bw-uczr.13's
    // bigger cards): also centre the longest folded chain (the Release ladder), in-page, on both axes.
    await driver().executeScript(
      `const steps = (el) => parseInt(el.getAttribute('aria-label'), 10) || 0;
       const longest = [...document.querySelectorAll('.dep-chain')].sort((a, b) => steps(b) - steps(a))[0];
       longest?.scrollIntoView({ block: 'center', inline: 'center' });`,
    );
  }

  /** Undoes `scrollCanvasToEnd` -- a theme change reopens the same webview rather than reloading it, so
   * a scroll position from a prior `openView()` can otherwise persist into the next one. */
  async function scrollCanvasToStart(): Promise<void> {
    await driver().executeScript(SCROLL_CANVAS, 'start');
    // And back to the top: scrollCanvasToEnd's centring scrolls the page pane vertically too.
    await driver().executeScript(`document.querySelector('.page-scroll')?.scrollTo(0, 0);`);
  }

  /** The mini-map's own Map/List toggle (bw-uczr.9), beside the Focus board. */
  async function clickMinimapMode(label: 'Map' | 'List'): Promise<void> {
    const tab = await driver().wait(until.elementLocated(By.xpath(`.//div[@class='minimap-toggle']//button[normalize-space(text())='${label}']`)), 20_000);
    await tab.click();
  }

  /** The Dependencies view's own Epics|Beads toggle (bw-uczr.5), beside its level head. */
  async function clickLevel(label: 'Epics' | 'Beads'): Promise<void> {
    const level = await driver().wait(until.elementLocated(By.xpath(`.//div[contains(@class,'dep-level-toggle')]//button[normalize-space(text())='${label}']`)), 20_000);
    await level.click();
  }

  async function openView(): Promise<void> {
    view = new WebView();
    await view.switchToFrame(20_000);
    await scrollCanvasToStart();
    if (ROUTES) {
      // The beads level as a user opening it sees it.
      await clickToggle('Dependencies');
      await sleep(SETTLE);
      await clickLevel('Beads');
      await driver().wait(until.elementLocated(By.css('.dep-canvas .dep-edge-group.routed')), 20_000);
      await sleep(LONG_SETTLE);
      return;
    }
    if (VIEW === 'focus' && BEAD) {
      // Focus (bw-uczr.7) draws nothing until a bead is already the shared selection (bw-uczr.3) --
      // there is no row to click in an empty Focus view. Pick BEAD from Beads first, which does list
      // every row, then switch to Focus: it opens already centred on the selection it shares.
      await clickToggle('Beads');
      await sleep(SETTLE);
      await clickBeadRow(BEAD);
      await sleep(SETTLE);
      await clickToggle('Focus');
      await sleep(SETTLE);
      if (MINIMAP === 'map' || MINIMAP === 'list') {
        await clickMinimapMode(MINIMAP === 'map' ? 'Map' : 'List');
        await sleep(SETTLE);
      }
      return;
    }
    await clickToggle(VIEW_LABEL[VIEW] ?? 'Graph');
    await sleep(SETTLE);
    if (VIEW === 'dependencies' && LEVEL === 'beads') {
      await clickLevel('Beads');
      await sleep(LONG_SETTLE);
      await scrollCanvasToEnd();
      await sleep(SETTLE);
    }
    if (BEAD) {
      await clickBeadRow(BEAD);
      await sleep(SETTLE);
    }
  }

  /** A command-palette step, retried: the palette's input is sometimes not yet interactable when it opens
   * (ElementNotInteractableError, seen in setup and setTheme on bw-trds.10's runs). Escape closes whatever
   * half-opened before the next try. */
  async function viaPalette(step: () => Promise<void>): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await step();
        return;
      } catch (err) {
        if (attempt >= 3 || (err as Error).name !== 'ElementNotInteractableError') throw err;
        console.log(`  Command palette not interactable (attempt ${attempt}); retrying`);
        await driver().actions().sendKeys('').perform();
        await sleep(SETTLE);
      }
    }
  }

  async function setTheme(name: string): Promise<void> {
    await view.switchBack();
    await viaPalette(async () => {
      await new Workbench().executeCommand('Preferences: Color Theme');
      const input = await InputBox.create();
      await input.setText(name);
      await input.confirm();
    });
    await sleep(LONG_SETTLE);
    await openView();
  }

  suiteSetup(async function () {
    this.timeout(90_000);
    ensureDir();
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    await viaPalette(() => new Workbench().executeCommand('Beadweaver: Open Dispatch').then(() => undefined));
    await sleep(LONG_SETTLE);
    await openView();
  });

  suiteTeardown(async function () {
    if (view) {
      await view.switchBack();
    }
  });

  const THEMES: Array<{ name: string; key: string }> = [
    { name: 'Light Modern', key: 'light' },
    { name: 'Dark Modern', key: 'dark' },
  ];

  /**
   * The matrix's layout, measured in the rendered webview (bw-uczr.12): every bead column the same width,
   * the row-label column one fixed width on every row, and no row label running over the cells beside it.
   * A long title is written into one row's label first (restored afterwards), so the wrap is checked even
   * if no seeded title happens to exceed the column. Returns the problems found, empty when the grid is sound.
   */
  const MATRIX_LAYOUT = `
    const problems = [];
    const near = (a, b) => Math.abs(a - b) < 0.5;
    const grid = document.querySelector('.matrix-grid');
    if (!grid) return ['no .matrix-grid rendered'];
    const title = grid.querySelector('tbody .row-head .row-title');
    const original = title ? title.textContent : null;
    if (title) title.textContent = 'A deliberately long bead title that cannot fit on one line of the row-label column';
    try {
      const colWidths = [...grid.querySelectorAll('thead .col-head')].map((e) => e.getBoundingClientRect().width);
      if (colWidths.length === 0) problems.push('no bead columns');
      const colMin = Math.min(...colWidths), colMax = Math.max(...colWidths);
      if (!near(colMin, colMax)) problems.push('bead columns differ in width: ' + colMin.toFixed(1) + 'px to ' + colMax.toFixed(1) + 'px');
      const heads = [...grid.querySelectorAll('tbody .row-head')];
      const headWidths = heads.map((h) => h.getBoundingClientRect().width);
      const headMin = Math.min(...headWidths), headMax = Math.max(...headWidths);
      if (!near(headMin, headMax)) problems.push('row-label column differs in width: ' + headMin.toFixed(1) + 'px to ' + headMax.toFixed(1) + 'px');
      if (!near(headMax, Number(arguments[0]))) problems.push('row-label column is ' + headMax.toFixed(1) + 'px, expected ' + arguments[0] + 'px');
      for (const h of heads) {
        const id = h.querySelector('.row-id')?.textContent ?? '?';
        const box = h.getBoundingClientRect();
        const cell = h.nextElementSibling;
        if (cell && cell.getBoundingClientRect().left < box.right - 0.5) problems.push(id + ': first cell starts inside the row label');
        const right = Math.max(...[...h.children].flatMap((c) => [...c.getClientRects()].map((r) => r.right)));
        if (right > box.right + 0.5) problems.push(id + ': label overflows its column by ' + (right - box.right).toFixed(1) + 'px');
      }
      if (title) {
        const lines = new Set([...title.getClientRects()].map((r) => Math.round(r.top))).size;
        if (lines < 2) problems.push('a title longer than the label column does not wrap (' + lines + ' line)');
      }
    } finally {
      if (title) title.textContent = original;
    }
    return problems;
  `;
  /** The row-label column's width, matching matrix.css's --matrix-row-col. */
  const MATRIX_ROW_COL_PX = 300;

  /** What the beads level drew, read off its markup: every in-group edge the router drew (`from>to`, from each
   * piece's `data-members`), each fan-in's junction target, and each cross-epic stub's `from>to` (the waiting
   * end's label names the blocker; its arrowhead's `data-to`, the waiting bead). */
  const READ_GRAPH = `
    const routed = new Set();
    for (const el of document.querySelectorAll('.dep-edge-group.routed [data-members]')) {
      for (const k of el.getAttribute('data-members').split(' ').filter(Boolean)) routed.add(k);
    }
    const cross = [];
    for (const g of document.querySelectorAll('.dep-edge-group.stub')) {
      const to = g.querySelector('.dep-arrow')?.getAttribute('data-to');
      const from = g.querySelectorAll('.dep-edge-stub-label')[1]?.textContent;
      if (to && from) cross.push([from, to]);
    }
    return {
      cards: [...document.querySelectorAll('.dep-canvas .card[data-id]')].map((c) => c.getAttribute('data-id')),
      routed: [...routed].map((k) => k.split('>')),
      junctions: [...document.querySelectorAll('.dep-junction[data-to]')].map((j) => j.getAttribute('data-to')),
      cross,
      arrows: document.querySelectorAll('.dep-arrow').length,
      groups: document.querySelectorAll('.dep-bead-group').length,
    };
  `;

  /** Lays a transparent, click-through frame over the part of the canvas a beat is about and centres it in the
   * view: for 'fan-in'/'fan-out', bead `arguments[1]`'s arriving/leaving lines, their arrowheads and junction and
   * the cards at both ends; for 'lit', whatever the current selection lights; for 'cross', the cards
   * `arguments[1]` (blocker) and `arguments[2]` (waiting bead) and the whole cross-epic line arriving at the
   * latter. Capped at the viewport, so the frame's own element screenshot is the close-up. */
  const FRAME = `
    const [mode, id, to] = arguments;
    document.querySelector('.bw-demo-frame')?.remove();
    const canvas = document.querySelector('.dep-canvas');
    const els = [];
    const card = (x) => document.querySelector('.dep-canvas .card[data-id="' + x + '"]');
    if (mode === 'lit') {
      els.push(...document.querySelectorAll('.dep-canvas .card:not(.dim), .dep-edge.lit, .dep-arrow.lit, .dep-junction.lit'));
    } else if (mode === 'cross') {
      els.push(card(id), card(to));
      for (const a of document.querySelectorAll('.dep-edge-group.full .dep-arrow.cross.lit[data-to="' + to + '"]')) els.push(...a.parentElement.children);
    } else {
      const mine = (f, t) => (mode === 'fan-in' ? t === id : f === id);
      const ends = new Set([id]);
      for (const el of document.querySelectorAll('.dep-edge-group.routed [data-members]')) {
        const ks = el.getAttribute('data-members').split(' ').map((k) => k.split('>')).filter(([f, t]) => mine(f, t));
        if (ks.length) els.push(el);
        for (const [f, t] of ks) { ends.add(f); ends.add(t); }
      }
      for (const el of document.querySelectorAll('.dep-edge-group.routed [data-to]')) {
        const to = el.getAttribute('data-to');
        if (mode === 'fan-in' ? to === id : to !== id && ends.has(to)) els.push(el);
      }
      for (const c of document.querySelectorAll('.dep-canvas .card[data-id]')) if (ends.has(c.getAttribute('data-id'))) els.push(c);
    }
    const rects = els.filter(Boolean).map((e) => e.getBoundingClientRect()).filter((q) => q.width || q.height);
    if (!rects.length) return null;
    const pad = 28;
    let l = Math.min(...rects.map((q) => q.left)) - pad, t = Math.min(...rects.map((q) => q.top)) - pad;
    let r = Math.max(...rects.map((q) => q.right)) + pad, b = Math.max(...rects.map((q) => q.bottom)) + pad;
    const clipped = r - l > innerWidth || b - t > innerHeight;
    if (r - l > innerWidth) { const cx = (l + r) / 2; l = cx - innerWidth / 2; r = cx + innerWidth / 2; }
    if (b - t > innerHeight) { const cy = (t + b) / 2; t = cy - innerHeight / 2; b = cy + innerHeight / 2; }
    const cr = canvas.getBoundingClientRect();
    const frame = document.createElement('div');
    frame.className = 'bw-demo-frame';
    Object.assign(frame.style, { position: 'absolute', left: (l - cr.left) + 'px', top: (t - cr.top) + 'px', width: (r - l) + 'px', height: (b - t) + 'px', pointerEvents: 'none' });
    canvas.appendChild(frame);
    frame.scrollIntoView({ block: 'center', inline: 'center' });
    return { clipped };
  `;

  /** What a selection of `arguments[0]` lit: the lit router pieces and any that carry none of its own edges, the
   * cards left undimmed, how many dimmed, and the waiting ends of cross-epic lines drawn whole and lit. */
  const READ_SELECTION = `
    const id = arguments[0];
    const lit = [...document.querySelectorAll('.dep-edge-group.routed .dep-edge.lit[data-members]')];
    const strays = lit.filter((el) => !el.getAttribute('data-members').split(' ').some((k) => k.split('>').includes(id)));
    return {
      litPieces: lit.length,
      strays: strays.map((el) => el.getAttribute('data-members')),
      litCards: [...document.querySelectorAll('.dep-canvas .card:not(.dim)')].map((c) => c.getAttribute('data-id')),
      dimCards: document.querySelectorAll('.dep-canvas .card.dim').length,
      crossLit: [...document.querySelectorAll('.dep-edge-group.full .dep-arrow.cross.lit')].map((a) => a.getAttribute('data-to')),
    };
  `;

  interface Graph {
    cards: string[];
    routed: [string, string][];
    junctions: string[];
    cross: [string, string][];
    arrows: number;
    groups: number;
  }
  interface Selection {
    litPieces: number;
    strays: string[];
    litCards: string[];
    dimCards: number;
    crossLit: string[];
  }
  interface Beat {
    title: string;
    body: string;
    images: string[];
  }
  const beats: Beat[] = [];

  async function routesShot(name: string): Promise<string> {
    await sleep(500);
    const file = `screenshots/${name}.png`;
    fs.writeFileSync(path.join(OUT_ROOT, file), Buffer.from(await driver().takeScreenshot(), 'base64'));
    console.log(`  Captured: ${name}.png`);
    return file;
  }

  /** Frames `mode`/`id` (see FRAME), then writes the full window and the frame's close-up. */
  async function framedShots(name: string, mode: 'fan-in' | 'fan-out' | 'lit' | 'cross', id?: string, to?: string): Promise<{ images: string[]; clipped: boolean }> {
    const framed = await driver().executeScript<{ clipped: boolean } | null>(FRAME, mode, id, to);
    assert.ok(framed, `${name}: nothing to frame for ${mode} ${id ?? ''}`);
    await sleep(SETTLE);
    const full = await routesShot(name);
    const close = `screenshots/${name}-closeup.png`;
    const frame = await view.findWebElement(By.css('.bw-demo-frame'));
    fs.writeFileSync(path.join(OUT_ROOT, close), Buffer.from(await frame.takeScreenshot(), 'base64'));
    console.log(`  Captured: ${name}-closeup.png`);
    await driver().executeScript(`document.querySelector('.bw-demo-frame')?.remove();`);
    return { images: [full, close], clipped: framed!.clipped };
  }

  async function selectBead(id: string): Promise<Selection> {
    await driver().executeScript(`document.querySelector('.dep-canvas .card[data-id="' + arguments[0] + '"]').click();`, id);
    // A selection re-lays the canvas out (it keeps the selected bead out of any fold): wait for the redraw.
    await driver().wait(until.elementLocated(By.css(`.dep-canvas .card.selected[data-id="${id}"]`)), 20_000);
    await driver().wait(until.elementLocated(By.css('.dep-canvas .dep-edge.lit')), 20_000);
    await sleep(SETTLE);
    return driver().executeScript<Selection>(READ_SELECTION, id);
  }

  const list = (ids: Iterable<string>): string => [...ids].sort().map((x) => `\`${x}\``).join(', ');

  if (ROUTES) {
    test('dependency routes: trace a line to its arrowhead and see which lines belong together (bw-trds.10)', async function () {
      await setTheme('Light Modern');
      const g = await driver().executeScript<Graph>(READ_GRAPH);
      const cards = new Set(g.cards);
      const into = new Map<string, Set<string>>();
      const out = new Map<string, Set<string>>();
      for (const [f, t] of g.routed) {
        (into.get(t) ?? into.set(t, new Set()).get(t)!).add(f);
        (out.get(f) ?? out.set(f, new Set()).get(f)!).add(t);
      }
      const deg = (m: Map<string, Set<string>>, id: string): number => m.get(id)?.size ?? 0;
      const best = (ids: string[], score: (id: string) => number): string | undefined =>
        [...ids].sort((a, b) => score(b) - score(a) || a.localeCompare(b))[0];
      assert.ok(g.routed.length > 0 && g.arrows > 0, `the beads level drew no routed lines or arrowheads (${JSON.stringify(g)})`);

      // ---- 1. At rest ----
      beats.push({
        title: 'The beads level at rest',
        body: `The Dependencies view's beads level on the complex \`bw-demo\` seed, as it opens: ${g.groups} epic boxes, ${g.cards.length} bead cards, ${g.routed.length} in-epic lines drawn by the dependency router and ${g.cross.length} cross-epic lines drawn as labelled stubs. Every line ends in an arrowhead at the bead that waits (${g.arrows} arrowheads on the canvas), and where several blockers feed one bead their lines merge into one stem at a junction dot (${new Set(g.junctions).size} of them) before the arrowhead.`,
        images: [await routesShot('01-at-rest')],
      });

      // ---- 2. A fan-in ----
      const fanIn = best([...new Set(g.junctions)].filter((t) => cards.has(t)), (t) => deg(into, t));
      assert.ok(fanIn, 'no fan-in (junction dot) on a bead card');
      const fanInHeads = await driver().executeScript<number>(`return document.querySelectorAll('.dep-edge-group.routed .dep-arrow[data-to="' + arguments[0] + '"]').length;`, fanIn);
      const fanInDots = g.junctions.filter((t) => t === fanIn).length;
      assert.strictEqual(fanInHeads, 1, `${fanIn}: expected one in-epic arrowhead, found ${fanInHeads}`);
      assert.strictEqual(fanInDots, 1, `${fanIn}: expected one junction, found ${fanInDots}`);
      const s2 = await framedShots('02-fan-in', 'fan-in', fanIn);
      beats.push({
        title: `A fan-in: ${deg(into, fanIn!)} blockers, one arrowhead`,
        body: `Within its epic, \`${fanIn}\` waits on ${list(into.get(fanIn!)!)}. Their lines meet at one junction dot and arrive as one shared stem with a single arrowhead at \`${fanIn}\` -- the markup has exactly ${fanInHeads} in-epic arrowhead and ${fanInDots} junction for it -- so you read "these all feed that bead" at a glance, instead of ${deg(into, fanIn!)} separate lines landing side by side.`,
        images: s2.images,
      });

      // ---- 3. A fan-out ----
      const fanOut = best([...out.keys()].filter((s) => cards.has(s)), (s) => deg(out, s));
      assert.ok(fanOut && deg(out, fanOut) >= 2, `no bead with two or more in-epic dependents (${fanOut})`);
      const sharedDeparture = await driver().executeScript<number>(
        `return [...document.querySelectorAll('.dep-edge-group.routed [data-members]')].filter((el) => el.getAttribute('data-members').split(' ').filter((k) => k.startsWith(arguments[0] + '>')).length >= 2).length;`,
        fanOut,
      );
      const s3 = await framedShots('03-fan-out', 'fan-out', fanOut);
      beats.push({
        title: `A fan-out: one blocker, ${deg(out, fanOut!)} dependents`,
        body: `Within its epic, \`${fanOut}\` blocks ${list(out.get(fanOut!)!)}. Each line ends in its own arrowhead at the bead it holds up, so following any one of them from \`${fanOut}\` lands on exactly one card. ${
          sharedDeparture > 0
            ? `${sharedDeparture} drawn piece${sharedDeparture === 1 ? '' : 's'} carry two or more of its lines together before they split, so the departures read as one bundle.`
            : 'Its lines leave on their own branches (no shared departure piece carries two of them).'
        }`,
        images: s3.images,
      });

      // ---- 4. A selection within an epic ----
      const within = best(
        g.cards.filter((id) => deg(into, id) > 0 && deg(out, id) > 0),
        (id) => deg(into, id) + deg(out, id),
      );
      assert.ok(within, 'no bead with both an in-epic blocker and an in-epic dependent');
      const direct = new Set([...(into.get(within!) ?? []), ...(out.get(within!) ?? [])]);
      const twoStep = new Set([...direct].flatMap((n) => [...(into.get(n) ?? []), ...(out.get(n) ?? [])]).filter((x) => x !== within && !direct.has(x) && cards.has(x)));
      const sw = await selectBead(within!);
      assert.deepStrictEqual(sw.strays, [], `${within}: lit pieces that carry none of its own lines`);
      assert.ok(sw.litPieces > 0, `${within}: nothing lit`);
      const litTwoStep = sw.litCards.filter((x) => twoStep.has(x));
      assert.deepStrictEqual(litTwoStep, [], `${within}: beads two steps away are lit`);
      const s4 = await framedShots('04-select-within-epic', 'lit');
      beats.push({
        title: `Clicking ${within}: its own lines, nothing past them`,
        body: `Clicking \`${within}\` lights its direct in-epic blockers (${list(into.get(within!) ?? [])}) and dependents (${list(out.get(within!) ?? [])})${(() => {
          const extra = sw.litCards.filter((x) => x !== within && !direct.has(x));
          return extra.length ? `, its cross-epic neighbour${extra.length === 1 ? '' : 's'} ${list(extra)} with the line drawn whole,` : ',';
        })()} the ${sw.litPieces} line piece${sw.litPieces === 1 ? '' : 's'} between them -- shared stems included -- and dims everything else (${sw.dimCards} cards). Every lit piece carries one of \`${within}\`'s own lines, and none of the ${twoStep.size} bead${twoStep.size === 1 ? '' : 's'} two steps away (${list(twoStep) || 'none'}) is lit: the highlight answers "what is this bead connected to", not "everything upstream and downstream of it".`,
        images: s4.images,
      });

      // ---- 5. A selection across epics ----
      const toCard = (label: string): string | undefined => (cards.has(label) ? label : cards.has(`bw-${label}`) ? `bw-${label}` : undefined);
      const crossPairs = g.cross.map(([f, t]): [string | undefined, string] => [toCard(f), t]).filter(([f, t]) => f && cards.has(t)) as [string, string][];
      const [crossFrom, crossTo] = [...crossPairs].sort(([, a], [, b]) => Number(b !== within) - Number(a !== within) || deg(into, b) - deg(into, a))[0] ?? [];
      assert.ok(crossFrom && crossTo, `no cross-epic stub between two bead cards (${JSON.stringify(g.cross)})`);
      const sx = await selectBead(crossTo!);
      assert.ok(sx.crossLit.includes(crossTo!), `${crossTo}: its cross-epic line is not drawn whole and lit (${JSON.stringify(sx)})`);
      assert.ok(sx.litCards.includes(crossFrom!), `${crossTo}: its cross-epic blocker ${crossFrom} is not lit`);
      const s5 = await framedShots('05-select-across-epics', 'cross', crossFrom, crossTo);
      const otherLit = sx.litCards.filter((x) => x !== crossTo && x !== crossFrom);
      beats.push({
        title: `Clicking ${crossTo}: a blocker in another epic`,
        body: `At rest, \`${crossTo}\`'s blocker \`${crossFrom}\` sits in another epic, so the line between them is two short stubs, each labelled with the bead at its far end, with an arrowhead on the stub at \`${crossTo}\`. Clicking \`${crossTo}\` draws that line in full across the gap between the epics, lit and ending in its arrowhead at \`${crossTo}\`; the close-up frames just \`${crossFrom}\`, \`${crossTo}\` and that line.${s5.clipped ? ' (It is cropped to one screen; the full-window shot shows the rest.)' : ''} Its other direct neighbours stay lit too (${list(otherLit) || 'none'}), with ${sx.litPieces} lit in-epic piece${sx.litPieces === 1 ? '' : 's'}, and the rest of the canvas dims (${sx.dimCards} cards).`,
        images: s5.images,
      });
    });
  }

  if (SEEK) {
    // bw-uczr.16: opening the last epic box lands on that epic's group, scrolled into view, not at the canvas origin.
    test('opening an epic from the Epics level scrolls its group into view (bw-uczr.16)', async function () {
      await setTheme('Light Modern');
      await clickToggle('Dependencies');
      await sleep(SETTLE);
      await clickLevel('Epics');
      await driver().wait(until.elementLocated(By.css('.dep-canvas .dep-box-title')), 20_000);
      await sleep(LONG_SETTLE);
      const titles = await driver().executeScript<string[]>(`return [...document.querySelectorAll('.dep-box:not(.other) .dep-box-title .title')].map((e) => e.textContent);`);
      assert.ok(titles.length > 1, `need more than one epic box, found ${titles.length}`);
      const target = titles[titles.length - 1];
      await shotNamed('seek-1-epics-level');
      await driver().executeScript(
        `[...document.querySelectorAll('.dep-box:not(.other) .dep-box-title')].find((b) => b.querySelector('.title').textContent === arguments[0]).click();`,
        target,
      );
      await driver().wait(until.elementLocated(By.css('.dep-canvas .dep-bead-group')), 20_000);
      await sleep(LONG_SETTLE);
      const where = await driver().executeScript<{ found: boolean; left: number; top: number; right: number; bottom: number; w: number; h: number; sx: number; sy: number }>(
        `const s = document.querySelector('.page-scroll').getBoundingClientRect();
         const g = [...document.querySelectorAll('.dep-bead-group')].find((e) => e.textContent.includes(arguments[0]));
         if (!g) return { found: false };
         const r = g.getBoundingClientRect();
         return { found: true, left: r.left - s.left, top: r.top - s.top, right: r.right - s.left, bottom: r.bottom - s.top, w: s.width, h: s.height, sx: document.querySelector('.page-scroll').scrollLeft, sy: document.querySelector('.page-scroll').scrollTop };`,
        target,
      );
      await shotNamed('seek-2-beads-level-group-in-view');
      assert.ok(where.found, `no beads-level group for "${target}"`);
      assert.ok(where.left >= -1 && where.left < where.w && where.top >= -1 && where.top < where.h, `group "${target}" is not in view: ${JSON.stringify(where)}`);
      console.log(`  Seek: "${target}" at (${where.left.toFixed(0)}, ${where.top.toFixed(0)}) of a ${where.w.toFixed(0)}x${where.h.toFixed(0)} viewport; scrolled to (${where.sx.toFixed(0)}, ${where.sy.toFixed(0)})`);
    });
  }

  async function shotNamed(name: string): Promise<void> {
    await sleep(500);
    fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));
    console.log(`  Captured: ${name}.png`);
  }

  suiteTeardown(() => {
    if (!ROUTES || beats.length === 0) return;
    const lines = [
      '# Demo: trace a line to its arrowhead and see which lines belong together',
      '',
      `Generated by \`npm run demo:dep-routes\` on ${new Date().toISOString().slice(0, 10)} against a freshly reset \`bw-demo\` (complex scenario, [docs/testing.md](../../testing.md)), in a real VS Code window: Dispatch, Dependencies, Beads, the default Own epic layout, Light Modern. The beads below were picked from what the view drew, not hard-coded, and each beat checks what it claims before its screenshots are written.`,
      '',
      '## What a user can now do',
      '',
      "The bw-trds epic's Customer value: a developer reading the Dependencies view couldn't tell where a line ends or which lines belong together. Now every line ends in an arrowhead at the bead that waits, a fan-in's lines share one stem, and clicking a bead lights exactly its own lines -- within its epic and across to another. This also covers bw-gkqm.6 (tracing a blocker to its dependent, within and across epics), folded into this demo.",
      '',
      'Each beat has the full window, then a close-up of the part it is about.',
      '',
    ];
    for (const b of beats) {
      lines.push(`## ${b.title}`, '', b.body, '');
      for (const img of b.images) {
        lines.push(`![${b.title}](${img})`, '');
      }
    }
    fs.writeFileSync(path.join(OUT_ROOT, 'walkthrough.md'), lines.join('\n'));
  });

  for (const theme of ROUTES || SEEK ? [] : THEMES) {
    test(`${VIEW} view: ${theme.name}`, async function () {
      await setTheme(theme.name);
      await shot(theme.key);
      if (VIEW === 'matrix') {
        const problems = await driver().executeScript<string[]>(MATRIX_LAYOUT, MATRIX_ROW_COL_PX);
        assert.deepStrictEqual(problems, [], `matrix layout (${theme.name}):\n  ${problems.join('\n  ')}`);
      }
    });
  }
});
