/**
 * bw-jztx.12: DOM assertions in a real VS Code window, replacing source-regex tests that only read webview/ as text.
 *
 * Run via: npm run demo:webview-checks   (complex scenario, staged; run-extest.js seeds it)
 *
 * Opens the Dispatch panel (Graph view) and the Slot Planner on a seeded scenario and asserts what the rendered DOM
 * is and what the renderer computes for it: elements present, their text, and computed styles. DOM queries, not pixel
 * comparison (images differ across displays, bw-jkgc). Any failed assertion fails the run (non-zero exit), and the
 * run also fails if fewer than MIN_PROPERTIES properties were asserted.
 * Writes a screenshot of each checked view to docs/demos/bw-jztx.12/ (or $BW_DEMO_OUT).
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { VSBrowser, Workbench, WebView, By, Key } from 'vscode-extension-tester';
import { until } from 'selenium-webdriver';

const OUT = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-jztx.12');
const SETTLE = 1500;
const LONG_SETTLE = 4000;
const MIN_PROPERTIES = 10;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const driver = () => VSBrowser.instance.driver;

/** Every property asserted, as "view: what", so the run's report says what was looked at. */
const asserted: string[] = [];
function check(view: string, what: string, fn: () => void): void {
  fn(); // throws on a failed assertion, which fails the test
  asserted.push(`${view}: ${what}`);
  console.log(`  ok  ${view}: ${what}`);
}

async function shot(name: string): Promise<void> {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));
  console.log(`  captured ${name}.png`);
}

/** Runs `script` in the current frame (the open webview) and returns what it returns. */
function inFrame<T>(script: string, ...args: unknown[]): Promise<T> {
  return driver().executeScript<T>(script, ...args);
}

/** In the frame: what the renderer computes for the first element matching a selector, or null. Colours are resolved by painting a probe. */
const READ = `
  const el = document.querySelector(arguments[0]);
  if (!el) return null;
  const cs = getComputedStyle(el);
  const resolve = (prop, value) => { const p = document.createElement('i'); p.style[prop] = value; document.body.appendChild(p); const v = getComputedStyle(p)[prop]; p.remove(); return v; };
  const r = el.getBoundingClientRect();
  return {
    text: (el.textContent || '').trim(),
    disabled: el.disabled === true,
    ariaDisabled: el.getAttribute('aria-disabled'),
    ariaPressed: el.getAttribute('aria-pressed'),
    color: cs.color, background: cs.backgroundColor, borderTopColor: cs.borderTopColor, fontWeight: cs.fontWeight,
    position: cs.position, pointerEvents: cs.pointerEvents, animationName: cs.animationName, animationDuration: cs.animationDuration,
    width: r.width, height: r.height, display: cs.display, visibility: cs.visibility,
    want: (arguments[1] || []).map((v) => resolve(v[0], v[1])),
  };`;

interface Read {
  text: string;
  disabled: boolean;
  ariaDisabled: string | null;
  ariaPressed: string | null;
  color: string;
  background: string;
  borderTopColor: string;
  fontWeight: string;
  position: string;
  pointerEvents: string;
  animationName: string;
  animationDuration: string;
  width: number;
  height: number;
  display: string;
  visibility: string;
  want: string[];
}

async function read(selector: string, want: Array<[string, string]> = []): Promise<Read> {
  const r = await inFrame<Read | null>(READ, selector, want);
  assert.ok(r, `no element matches ${selector}`);
  return r;
}

suite('Webview DOM checks in a real VS Code window (bw-jztx.12)', function () {
  this.timeout(10 * 60_000);
  let view: WebView;

  const click = async (xpath: string): Promise<void> => {
    await (await driver().wait(until.elementLocated(By.xpath(xpath)), 20_000)).click();
    await sleep(SETTLE);
  };

  async function openPanel(command: string): Promise<void> {
    await new Workbench().executeCommand(command);
    await sleep(LONG_SETTLE);
    view = new WebView();
    await view.switchToFrame(20_000);
  }

  async function closePanel(): Promise<void> {
    await view.switchBack();
    await new Workbench().executeCommand('workbench.action.closeActiveEditor');
    await sleep(500);
  }

  // A failed check must not strand the next test inside this one's webview.
  teardown(async function () {
    try {
      await closePanel();
    } catch {
      /* already closed */
    }
  });

  suiteSetup(async function () {
    this.timeout(90_000);
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    await new Workbench().executeCommand('Notifications: Clear All');
  });

  test('Dispatch panel, Graph view', async function () {
    await openPanel('Beadweaver: Open Dispatch');
    await click(".//div[@class='tabs']//button[@role='tab' and normalize-space(text())='Graph']");
    await driver().wait(until.elementLocated(By.css('main.graph .card')), 20_000);
    await sleep(SETTLE);
    const V = 'Dispatch/Graph';

    // Cards: present, titled, and sized by the variables the page sets from CARD_W and CARD_H (bw-hgdz).
    const cards = await inFrame<Array<{ title: string; w: number; h: number; cardW: number; cardH: number }>>(`
      return [...document.querySelectorAll('main.graph .card')].map((c) => {
        const r = { width: c.offsetWidth, height: c.offsetHeight }; // layout size: a fit-to-window scale transform would distort getBoundingClientRect
        const s = c.style;
        return { title: (c.querySelector('.ctitle')?.textContent || '').trim(), w: r.width, h: r.height, cardW: parseFloat(s.getPropertyValue('--card-w')), cardH: parseFloat(s.getPropertyValue('--card-h')) };
      });`);
    check(V, 'the graph draws at least one bead card', () => assert.ok(cards.length > 0, 'no .card in main.graph'));
    check(V, 'every card shows a non-empty title', () => assert.deepStrictEqual(cards.filter((c) => c.title === ''), []));
    check(V, 'every card is as wide as --card-w (rendered, within 1px)', () => {
      for (const c of cards) assert.ok(c.cardW > 0 && Math.abs(c.w - c.cardW) <= 1, `card "${c.title}" is ${c.w}px wide, --card-w is ${c.cardW}px`);
    });
    check(V, 'every card is as tall as --card-h (rendered, within 1px)', () => {
      for (const c of cards) assert.ok(c.cardH > 0 && Math.abs(c.h - c.cardH) <= 1, `card "${c.title}" is ${c.h}px tall, --card-h is ${c.cardH}px`);
    });
    const needles = await inFrame<number>(`return document.querySelectorAll('[class*="needle" i]').length;`);
    check(V, 'no needle element is drawn (bw-uvdz)', () => assert.strictEqual(needles, 0));

    // A working card carries the static left-edge accent: a non-interactive overlay that never animates (bw-dpat).
    const accent = await inFrame<Read | null>(READ, '.card > .edge-accent');
    if (accent) {
      check(V, 'the edge accent overlays its card and ignores the pointer', () => {
        assert.strictEqual(accent.position, 'absolute');
        assert.strictEqual(accent.pointerEvents, 'none');
      });
      check(V, 'the edge accent is not animated', () => assert.strictEqual(accent.animationName, 'none'));
    }

    // Critical-path toggle (bw-ypkh.5 AC3): looks enabled at rest, in the themed secondary-button colours.
    const toggle = await read('button.critical-toggle', [['color', 'var(--button-secondary-fg)'], ['backgroundColor', 'var(--button-secondary)'], ['backgroundColor', 'var(--vscode-button-secondaryBackground)']]);
    check(V, 'the Critical path toggle is visible', () => {
      assert.notStrictEqual(toggle.display, 'none');
      assert.strictEqual(toggle.visibility, 'visible');
      assert.ok(toggle.width > 0 && toggle.height > 0);
    });
    check(V, 'the Critical path toggle is not disabled (no disabled attribute, no aria-disabled)', () => {
      assert.strictEqual(toggle.disabled, false);
      assert.strictEqual(toggle.ariaDisabled, null);
    });
    check(V, 'the Critical path toggle rests unpressed', () => assert.strictEqual(toggle.ariaPressed, 'false'));
    check(V, 'the Critical path toggle text is the secondary-button foreground', () => assert.strictEqual(toggle.color, toggle.want[0]));
    check(V, 'the Critical path toggle background is the secondary-button background', () => {
      assert.strictEqual(toggle.background, toggle.want[1]);
      assert.strictEqual(toggle.want[1], toggle.want[2], "--button-secondary resolves to the theme's --vscode-button-secondaryBackground");
    });

    // Pressed carries a non-colour signal too (border + weight), not colour alone.
    await inFrame(`document.querySelector('button.critical-toggle').click();`);
    await sleep(500);
    const pressed = await read('button.critical-toggle');
    check(V, 'pressing the toggle sets aria-pressed and a heavier weight than at rest', () => {
      assert.strictEqual(pressed.ariaPressed, 'true');
      assert.ok(Number(pressed.fontWeight) > Number(toggle.fontWeight), `weight ${pressed.fontWeight} is not heavier than ${toggle.fontWeight}`);
    });
    check(V, 'the pressed toggle fills with the border colour (not transparent)', () => {
      assert.notStrictEqual(pressed.borderTopColor, 'rgba(0, 0, 0, 0)');
      assert.notStrictEqual(pressed.background, toggle.background);
    });
    await inFrame(`document.querySelector('button.critical-toggle').click();`); // back to rest
    await sleep(300);

    await view.switchBack();
    await shot('dispatch-graph');
    await closePanel();
  });

  test('Slot Planner', async function () {
    await openPanel('Beadweaver: Open Slot Planner');
    await driver().wait(until.elementLocated(By.css('section.planner')), 20_000);
    await sleep(SETTLE);
    const V = 'Slot Planner';

    const section = await inFrame<{ label: string | null; heading: string; purpose: string; batchNote: string; headers: string[]; rows: number; chosen: number; chosenButtons: string[]; free: number; slotsHeading: string; slotStatuses: string[]; heldHeading: string; heldNote: string; startReason: string } | null>(`
      const s = document.querySelector('section.planner');
      if (!s) return null;
      const rows = [...s.querySelectorAll('table.candidates tbody tr')];
      const chosen = rows.filter((r) => r.classList.contains('chosen'));
      return {
        label: s.getAttribute('aria-label'),
        heading: (s.querySelector('h2')?.textContent || '').replace(/\\s+/g, ' ').trim(),
        purpose: (s.querySelector('.planner-purpose')?.textContent || '').trim(),
        batchNote: (s.querySelector('.planner-batch-note')?.textContent || '').trim(),
        slotsHeading: (s.querySelector('h3.planner-heading')?.textContent || '').trim(),
        slotStatuses: [...s.querySelectorAll('.planner-slots .cell')].map((c) => (c.textContent || '').replace(/\\s+/g, ' ').trim()),
        heldHeading: [...s.querySelectorAll('h3.planner-heading')].map((h) => h.textContent.trim()).find((t) => t === 'Held beads') || '',
        heldNote: (s.querySelector('.planner-held')?.previousElementSibling?.textContent || '').trim(),
        startReason: (s.querySelector('.actions .planner-reason')?.textContent || '').trim(),
        headers: [...s.querySelectorAll('table.candidates thead th')].map((t) => t.textContent.trim()),
        rows: rows.length,
        chosen: chosen.length,
        chosenButtons: chosen.map((r) => (r.querySelector('td:last-child button')?.textContent || '').trim()),
        free: s.querySelectorAll('.planner-slots .slot.idle').length,
      };`);
    assert.ok(section, 'no section.planner');
    check(V, 'the planner is a labelled region', () => assert.strictEqual(section.label, 'Slot planner'));
    check(V, 'the heading says how many session slots are free of the cap (AC2)', () => assert.match(section.heading, /^Slot planner \d+ of \d+ session slots free$/));
    check(V, 'one sentence under the heading states the job (AC1)', () => assert.match(section.purpose, /^Choose which ready beads start in the free session slots, each in its own agent session\.$/));
    check(V, 'an unedited batch says Beadweaver suggested it and which rank mode (AC4)', () => assert.match(section.batchNote, /^Beadweaver suggested this batch: the top \d+ ready beads by rank \((epic|priority)-first\)\.$/));
    check(V, 'the slot strip has a heading and every card a text status (AC6)', () => {
      assert.strictEqual(section.slotsHeading, 'Session slots');
      assert.ok(section.slotStatuses.length > 0, 'no slot cards');
      for (const t of section.slotStatuses) {
        assert.match(t, /(Running|In this batch|Free)$/);
      }
    });
    check(V, 'the held strip has a heading and says its beads are dispatched, not in a running session (AC7)', () => {
      if (section.heldHeading === '') {
        return; // no held bead on this scenario: no strip
      }
      assert.match(section.heldNote, /already dispatched and are not in a running session/);
    });
    check(V, 'the candidates table has the Rank/Priority/Bead/Epic/Frees/In batch columns (AC8)', () => assert.deepStrictEqual(section.headers, ['Rank', 'Priority', 'Bead', 'Epic', 'Frees', 'In batch']));
    check(V, 'the table lists at least one candidate', () => assert.ok(section.rows > 0, 'no candidate rows'));
    check(V, 'every chosen candidate offers Remove, not Add', () => assert.deepStrictEqual(section.chosenButtons.filter((t) => t !== 'Remove'), []));

    const start = await read('section.planner .actions button.primary', [['color', 'var(--vscode-button-foreground)'], ['backgroundColor', 'var(--vscode-button-background)']]);
    check(V, 'the start button counts the chosen batch in sessions (AC10)', () => assert.strictEqual(start.text, `Start ${section.chosen} session${section.chosen === 1 ? '' : 's'}`));
    check(V, 'an empty batch gives a visible reason beside Start (AC10)', () => {
      if (section.chosen === 0) {
        assert.notStrictEqual(section.startReason, '');
      }
    });
    check(V, 'the start button is painted in the themed primary-button colours', () => {
      assert.strictEqual(start.color, start.want[0]);
      assert.strictEqual(start.background, start.want[1]);
    });

    await view.switchBack();
    await shot('slot-planner');
    await closePanel();
  });

  suiteTeardown(function () {
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, 'checked.txt'), `${asserted.join('\n')}\n`);
  });

  /** bw-tujc: collapse every epic group in the open view, read the DOM, then expand them all again. */
  async function collapseAndExpand(V: string, cardSel: string, screenshot: string): Promise<void> {
    const state = () =>
      inFrame<{ folds: number; open: number; shut: number; cards: number; boxes: number; counts: Array<{ shown: string; attr: string }> }>(`
        const folds = [...document.querySelectorAll('.epic-fold')];
        return {
          folds: folds.length,
          open: folds.filter((b) => b.getAttribute('aria-expanded') === 'true').length,
          shut: folds.filter((b) => b.getAttribute('aria-expanded') === 'false').length,
          cards: document.querySelectorAll(arguments[0]).length,
          boxes: document.querySelectorAll('.dep-box[data-collapsed="true"]').length,
          counts: [...document.querySelectorAll('g.dep-edge-group[data-count]')].map((g) => ({ shown: (g.querySelector('.dep-edge-count')?.textContent || '').trim(), attr: g.getAttribute('data-count') || '' })),
        };`.replace('arguments[0]', JSON.stringify(cardSel)));
    const before = await state();
    check(V, 'every epic group has a collapse control with aria-expanded', () => {
      assert.ok(before.folds > 0, 'no .epic-fold buttons');
      assert.strictEqual(before.open, before.folds, 'all start expanded');
    });
    // bw-wxtv: the per-epic chevron is the first control of its row, before the title, with the chevron and aria-expanded of its state.
    const twisties = () =>
      inFrame<Array<{ site: string; first: boolean; beforeTitle: boolean; icon: string; expanded: string }>>(`
        return [...document.querySelectorAll('.epic-fold')].map((b) => {
          const row = b.closest('.dep-box-title, .dep-bead-epic');
          const title = row && row.querySelector('.title');
          const site = b.closest('.dep-bead-epic') ? 'tag' : b.closest('.dep-box.strip') ? 'strip' : 'box';
          const icon = (b.querySelector('.codicon')?.className || '').replace(/.*codicon-/, '');
          const prior = row ? [...row.querySelectorAll('button')].filter((x) => x !== b && (x.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)) : [];
          return { site, first: !!row && row.firstElementChild === b && prior.length === 0, beforeTitle: title ? !!(b.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING) : true, icon, expanded: b.getAttribute('aria-expanded') || '' };
        });`);
    const expandedSites = await twisties();
    check(V, 'the per-epic chevron is the first control before the title, chevron-down with aria-expanded=true when expanded', () => {
      assert.ok(expandedSites.length > 0);
      for (const t of expandedSites) {
        assert.ok(t.first && t.beforeTitle, `${t.site}: chevron is not the first control before the title`);
        assert.deepStrictEqual([t.icon, t.expanded], ['chevron-down', 'true'], t.site);
      }
      assert.ok(expandedSites.some((t) => t.site === 'strip' || t.site === 'tag'), 'a lane strip or a loose-bead tag is drawn');
    });
    const toggle = () => inFrame<{ n: number; action: string; label: string; icon: string }>(`const b = document.querySelector('.fold-toggle'); return { n: document.querySelectorAll('.fold-toggle').length, action: b?.getAttribute('data-action') || '', label: b?.getAttribute('aria-label') || '', icon: (b?.querySelector('.codicon')?.className || '').replace(/.*codicon-/, '') };`);
    const t0 = await toggle();
    check(V, 'the toolbar toggle reads Collapse all (collapse-all icon) while the epics are expanded', () => assert.deepStrictEqual([t0.n, t0.action, t0.label, t0.icon], [1, 'collapse', 'Collapse all', 'collapse-all']));
    // The toolbar toggle collapses every epic in one click, a second click expands them all.
    await inFrame(`document.querySelector('.fold-toggle')?.click();`);
    await sleep(SETTLE);
    const shut = await state();
    const t1 = await toggle();
    const shutSites = await twisties();
    check(V, 'the toolbar toggle collapses every epic in one click and then reads Expand all (expand-all icon)', () => {
      assert.ok(shut.folds > 0 && shut.shut === shut.folds, `${shut.shut}/${shut.folds} collapsed`);
      assert.deepStrictEqual([t1.action, t1.label, t1.icon], ['expand', 'Expand all', 'expand-all']);
    });
    check(V, 'a collapsed epic box shows chevron-right with aria-expanded=false as its first control before the title', () => {
      assert.ok(shutSites.length > 0);
      for (const t of shutSites) {
        assert.ok(t.first && t.beforeTitle, `${t.site}: chevron is not the first control before the title`);
        assert.deepStrictEqual([t.icon, t.expanded], ['chevron-right', 'false'], t.site);
      }
      assert.ok(shutSites.some((t) => t.site === 'box'));
    });
    check(V, 'collapsing every epic leaves one box per epic and none of its beads', () => {
      assert.strictEqual(shut.cards, 0, 'no bead card remains');
      assert.ok(shut.boxes > 0 && shut.shut === shut.folds, `${shut.boxes} boxes, ${shut.shut}/${shut.folds} collapsed`);
    });
    check(V, 'the lines between collapsed epics carry a count', () => {
      assert.ok(shut.counts.length > 0, 'no counted line');
      assert.ok(shut.counts.every((c) => /^[1-9]d*$/.test(c.shown) && c.shown === c.attr), JSON.stringify(shut.counts));
    });
    await shot(screenshot);
    await inFrame(`document.querySelector('.fold-toggle')?.click();`);
    await sleep(SETTLE);
    const after = await state();
    const t2 = await toggle();
    check(V, 'the toolbar toggle expands every epic in one click and reads Collapse all again', () => assert.deepStrictEqual([t2.action, t2.label], ['collapse', 'Collapse all']));
    // A mixed state (one epic folded by its own chevron) still reads Collapse all.
    await inFrame(`document.querySelector('.epic-fold[aria-expanded="true"]')?.click();`);
    await sleep(SETTLE);
    const mixed = await toggle();
    check(V, 'with one epic folded by its chevron the toggle still reads Collapse all', () => assert.strictEqual(mixed.label, 'Collapse all'));
    await inFrame(`document.querySelector('.epic-fold[aria-expanded="false"]')?.click();`);
    await sleep(SETTLE);
    check(V, 'expanding every epic restores the beads and the controls', () => {
      assert.strictEqual(after.cards, before.cards, 'same bead cards as before');
      assert.ok(after.folds > 0 && after.open === after.folds, "every control is expanded again");
      assert.strictEqual(after.boxes, 0);
    });
  }

  test('Dispatch panel, Graph view: collapse and expand epics (bw-tujc)', async function () {
    await openPanel('Beadweaver: Open Dispatch');
    await click(".//div[@class='tabs']//button[@role='tab' and normalize-space(text())='Graph']");
    await driver().wait(until.elementLocated(By.css('main.graph .card')), 20_000);
    await sleep(SETTLE);
    await collapseAndExpand('Dispatch/Graph', 'main.graph .card', 'bw-tujc-graph-collapsed');
  });

  test('Dispatch panel, Dependencies beads level: collapse and expand epics (bw-tujc)', async function () {
    await openPanel('Beadweaver: Open Dispatch');
    await click(".//div[@class='tabs']//button[@role='tab' and normalize-space(text())='Dependencies']");
    await driver().wait(until.elementLocated(By.css('.dep-graph .card')), 20_000);
    await sleep(SETTLE);
    await collapseAndExpand('Dispatch/Dependencies', '.dep-graph .card', 'bw-tujc-deps-collapsed');
  });

  /** bw-jxpx: the stored stack rank and bd priority of `id`, read from the seeded store with the bd CLI. */
  function storeOf(id: string): { rank?: string; priority?: number } {
    const dir = process.env.BW_DEMO_PATH ?? '';
    assert.ok(dir, 'BW_DEMO_PATH is unset: run through scripts/demo/run-extest.js');
    let cmd = 'bd';
    let pre: string[] = [];
    if (process.platform === 'win32') {
      // bd's npm shim cannot be spawned without a shell on Windows: run its bd.js with node.
      for (const d of (process.env.PATH ?? '').split(path.delimiter)) {
        const jsFile = path.join(d, 'node_modules', '@beads', 'bd', 'bin', 'bd.js');
        if (d && fs.existsSync(path.join(d, 'bd.cmd')) && fs.existsSync(jsFile)) {
          cmd = 'node';
          pre = [jsFile];
          break;
        }
      }
    }
    const r = spawnSync(cmd, [...pre, 'show', id, '--json'], { cwd: dir, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `bd show ${id}: ${r.stderr || r.error}`);
    const parsed = JSON.parse(r.stdout);
    const bead = (Array.isArray(parsed) ? parsed[0] : parsed) as { priority?: number; metadata?: { stack_rank?: string } };
    return { rank: bead.metadata?.stack_rank, priority: bead.priority };
  }

  test('Dispatch panel, Graph view: Alt+Down on a focused lane head moves the lane one place down (bw-jxpx)', async function () {
    await openPanel('Beadweaver: Open Dispatch');
    await click(".//div[@class='tabs']//button[@role='tab' and normalize-space(text())='Graph']");
    await driver().wait(until.elementLocated(By.css('main.graph .card')), 20_000);
    await sleep(SETTLE);
    const V = 'Dispatch/Graph lane heads';
    const laneOrder = () =>
      inFrame<string[]>(`
        return [...document.querySelectorAll('main.graph .dep-box.strip[data-epic]')]
          .filter((h) => h.querySelector('.rank'))
          .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
          .map((h) => h.getAttribute('data-epic'));`);

    const before = await laneOrder();
    check(V, 'at least two epic lanes are stacked', () => assert.ok(before.length >= 2, `need two epic lanes, got ${before.join(',')}`));
    const grips = await inFrame<number>(`return document.querySelectorAll('main.graph .dep-box.strip[data-epic] button.handle').length;`);
    check(V, 'every lane head carries a grip', () => assert.ok(grips >= before.length, `${grips} grips for ${before.length} lanes`));

    const [moved, neighbour] = before;
    const priorityBefore = storeOf(moved).priority;
    await inFrame(`document.querySelector('main.graph .dep-box.strip[data-epic="' + arguments[0] + '"]').focus();`, moved);
    await driver().actions().keyDown(Key.ALT).sendKeys(Key.ARROW_DOWN).keyUp(Key.ALT).perform();
    // The host writes the rank through bd, then refreshes: wait for the store to show it rather than a fixed pause.
    for (let n = 0; n < 40 && !storeOf(moved).rank; n++) await sleep(1500);
    await sleep(LONG_SETTLE);

    const after = await laneOrder();
    check(V, 'Alt+Down moved the focused lane one place down; the others kept their order', () => {
      assert.deepStrictEqual(after.slice(0, 2), [neighbour, moved], `${before.join(',')} -> ${after.join(',')}`);
      assert.deepStrictEqual(after.slice(2), before.slice(2));
    });
    const now = storeOf(moved);
    const above = storeOf(neighbour);
    check(V, "the moved epic's stack rank was read back from the store, sorting after the epic it passed", () => {
      assert.ok(now.rank, `${moved} has no stack_rank in the store`);
      assert.ok(above.rank, `${neighbour} has no stack_rank in the store`);
      assert.ok(now.rank! > above.rank!, `${moved} ${now.rank} is not after ${neighbour} ${above.rank}`);
    });
    check(V, "the move never wrote the epic's bd priority", () => assert.strictEqual(now.priority, priorityBefore));
    await view.switchBack();
    await shot('bw-jxpx-lane-reorder');
    await closePanel();
  });

  test('Dispatch panel, Graph view: a narrow epic header draws nothing over anything else (bw-fmty)', async function () {
    await openPanel('Beadweaver: Open Dispatch');
    await click(".//div[@class='tabs']//button[@role='tab' and normalize-space(text())='Graph']");
    await driver().wait(until.elementLocated(By.css('main.graph .dep-box.strip .group-legend')), 20_000);
    await sleep(SETTLE);
    const V = 'Dispatch/Graph narrow epic header';
    // Each epic lane head, narrowed in place to a one-card lane's width (the layout sets the width inline, as LaneHead does),
    // then put back. Positions are in the head's own layout px: the canvas scale cancels out.
    type Part = { name: string; left: number; right: number };
    const heads = await inFrame<Array<{ epic: string; width: number; parts: Part[]; titleWidth: number; cutLegendItems: string[] }>>(`
      return [...document.querySelectorAll('main.graph .dep-box.strip')].filter((h) => h.querySelector('.id-chip')).map((h) => {
        const was = h.style.width;
        h.style.width = arguments[0] + 'px';
        const box = h.getBoundingClientRect();
        const scale = h.offsetWidth ? box.width / h.offsetWidth : 1;
        const rect = (el) => { const r = el.getBoundingClientRect(); return { left: (r.left - box.left) / scale, right: (r.right - box.left) / scale, top: r.top, bottom: r.bottom }; };
        const parts = ['.handle', '.epic-fold', '.id-chip', '.title', '.group-done', '.group-bar', '.group-legend', '.epic-more']
          .map((s) => [s, h.querySelector(s)]).filter(([, el]) => el).map(([name, el]) => ({ name, ...rect(el) })).filter((p) => p.right - p.left > 0.5);
        const legend = h.querySelector('.group-legend');
        const lr = legend.getBoundingClientRect();
        // A legend entry is shown whole or not at all: one that starts inside the legend's box must end inside it.
        const cutLegendItems = [...legend.querySelectorAll('.legend-item')].filter((i) => { const r = i.getBoundingClientRect(); return r.top < lr.bottom - 1 && r.left < lr.right - 1 && r.right > lr.right + 1; }).map((i) => i.textContent.trim());
        const out = { epic: h.getAttribute('data-epic'), width: h.offsetWidth, parts, titleWidth: h.querySelector('.title').offsetWidth, cutLegendItems };
        h.style.width = was;
        return out;
      });`, 460);
    check(V, 'at least one epic lane head is drawn', () => assert.ok(heads.length > 0, 'no epic lane head with an id chip'));
    check(V, 'at 460px wide no part of the header starts before the part to its left ends', () => {
      for (const h of heads) {
        for (let n = 1; n < h.parts.length; n++) {
          const [a, b] = [h.parts[n - 1], h.parts[n]];
          assert.ok(b.left >= a.right - 0.5, `${h.epic}: ${b.name} starts at ${b.left.toFixed(1)}px, before ${a.name} ends at ${a.right.toFixed(1)}px`);
        }
      }
    });
    check(V, 'at 460px wide every part of the header ends inside the header', () => {
      for (const h of heads) {
        for (const p of h.parts) assert.ok(p.right <= h.width + 0.5, `${h.epic}: ${p.name} ends at ${p.right.toFixed(1)}px, past the header's ${h.width}px`);
      }
    });
    check(V, "at 460px wide the epic's title still shows (at least 60px of it)", () => {
      for (const h of heads) assert.ok(h.titleWidth >= 60, `${h.epic}: the title is ${h.titleWidth}px wide`);
    });
    check(V, 'at 460px wide a legend entry shows whole or not at all', () => {
      for (const h of heads) assert.deepStrictEqual(h.cutLegendItems, [], `${h.epic}: cut legend entries`);
    });
    await closePanel();
  });

  test(`at least ${MIN_PROPERTIES} DOM properties were asserted`, function () {
    console.log(`\n  ${asserted.length} DOM properties asserted`);
    assert.ok(asserted.length >= MIN_PROPERTIES, `only ${asserted.length} properties asserted`);
  });
});
