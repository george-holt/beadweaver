/**
 * The epic's own user-point-of-view demo (bw-uczr.11): why a bead is blocked and what frees it,
 * without the click-hunt through the sidebar. Driven by vscode-extension-tester (the same
 * mechanism capture-dep-views.ts and the other walkthrough scripts use) against a real VS Code
 * Extension Development Host window on the complex bw-demo seed, via `npm run demo:dependency-views`
 * (scripts/demo/run-extest.js --capture --stage, the same generic runner demo:pending-sling uses).
 *
 * Walks: the plan at the epics level (Dependencies view, Epics); opening into the beads level with
 * the 24-step Release ladder folded into one node (bw-uczr.6); focusing `demo-rel14` and reading
 * every root cause the trace panel lists, grouped by whose move it is (bw-uczr.8); acting on one of
 * them -- deliberately the first cause under "Nobody's started it", whose `ready` state always maps
 * to the real Sling command (`VERB_TABLE` in src/views/beadContext.ts), so the click's effect is
 * deterministic rather than whichever cause happens to be fastest -- in a single click, right from
 * the trace panel; and the matrix (bw-uczr.10). `--capture` sets `beadweaver.lite.sessionCommand` to
 * the scripted stand-in (scripts/demo/fake-session.js), so that click spends no real Claude quota.
 *
 * Writes docs/demos/bw-uczr/ (screenshots/, walkthrough.md).
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, WebView, WebElement, By, until } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/bw-uczr');
const SETTLE = 1200;
const LONG_SETTLE = 3500;
const FOCUS_BEAD = 'demo-rel14';
const NOBODY_GROUP_LABEL = "Nobody's started it";

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function ensureDirs(): void {
  fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
}

interface Beat {
  title: string;
  body: string;
  images: string[];
}
const beats: Beat[] = [];

suite("Dependency views: why is it blocked and what frees it, from the user's point of view (bw-uczr.11)", function () {
  this.timeout(15 * 60_000);
  let view: WebView;
  const driver = () => VSBrowser.instance.driver;

  async function shot(name: string): Promise<string> {
    await sleep(500);
    const img = await driver().takeScreenshot();
    const file = `screenshots/${name}.png`;
    fs.writeFileSync(path.join(OUT, file), Buffer.from(img, 'base64'));
    console.log(`  Captured: ${name}.png`);
    return file;
  }

  async function clickToggle(label: string): Promise<void> {
    const toggle = await driver().wait(until.elementLocated(By.xpath(`.//div[@class='views']//button[normalize-space(text())='${label}']`)), 20_000);
    await toggle.click();
    await sleep(SETTLE);
  }

  /** The Dependencies view's own Epics|Beads toggle (bw-uczr.5), beside its level head. */
  async function clickLevel(label: 'Epics' | 'Beads'): Promise<void> {
    const level = await driver().wait(until.elementLocated(By.xpath(`.//div[contains(@class,'dep-level-toggle')]//button[normalize-space(text())='${label}']`)), 20_000);
    await level.click();
    await sleep(SETTLE);
  }

  async function clickBeadRow(bead: string): Promise<void> {
    const row = await driver().wait(until.elementLocated(By.xpath(`.//button[contains(@class,'row')][.//span[@class='meta'][contains(., '${bead}')]]`)), 20_000);
    await row.click();
    await sleep(SETTLE);
  }

  /** Same scroll-the-real-container trick capture-dep-views.ts uses: the beads level draws every
   * group left to right at whatever total width that comes to, opening scrolled to the left edge. */
  async function scrollCanvasToEnd(): Promise<void> {
    await driver().executeScript(`
      const canvas = document.querySelector('.dep-canvas');
      if (!canvas) return;
      let el = canvas.parentElement;
      while (el && !['auto', 'scroll'].includes(getComputedStyle(el).overflowX)) el = el.parentElement;
      if (el) el.scrollLeft = el.scrollWidth;
    `);
    await sleep(SETTLE);
  }

  async function reopenWebview(): Promise<void> {
    view = new WebView();
    await view.switchToFrame(20_000);
  }

  suiteSetup(async function () {
    this.timeout(90_000);
    ensureDirs();
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    await reopenWebview();
  });

  suiteTeardown(async function () {
    if (view) {
      await view.switchBack();
    }
  });

  test('walkthrough: plan, folded ladder, focus + root causes, act in one click, matrix', async function () {
    // ---- 1. The plan, at the epics level ----
    await clickToggle('Dependencies');
    const epicRows = await view.findWebElements(By.css('.dep-box'));
    assert.ok(epicRows.length > 0, 'the Dependencies view lists at least one epic box at the Epics level');
    const s1 = await shot('01-plan-epics-level');
    beats.push({
      title: 'The plan, at the epics level',
      body: `The Dependencies view opens on the epics level: \`bw-demo\`'s whole plan -- Greeting engine, Localisation, CLI polish, Documentation, the Release ladder, Observability -- as one page, each epic's own dependency edges drawn between them. ${epicRows.length} epics, no click-hunt needed to see the shape of the work.`,
      images: [s1],
    });

    // ---- 2. The beads level, with the Release ladder folded ----
    await clickLevel('Beads');
    await sleep(LONG_SETTLE);
    await scrollCanvasToEnd();
    const foldedLadder = await view.findWebElements(By.css('.dep-chain'));
    const s2 = await shot('02-beads-level-release-ladder-folded');
    beats.push({
      title: 'Opening into the beads level: the Release ladder folded',
      body: `Switching to the beads level draws every open bead, left to right in dependency order. The Release ladder's 24-step chain -- \`rel01\` through \`rel24\` -- is a same-epic run of 4 or more, so it folds into one node instead of a 24-long ribbon (bw-uczr.6); ${foldedLadder.length > 0 ? 'the folded node is right where the ladder would otherwise run off the canvas' : 'this is the canvas scrolled to its right edge, where the ladder sits'}.`,
      images: [s2],
    });

    // ---- 3. Focus rel14, every root cause ----
    await clickToggle('Beads');
    await clickBeadRow(FOCUS_BEAD);
    await clickToggle('Focus');
    await sleep(LONG_SETTLE);
    const headline = await (await view.findWebElement(By.css('.trace-headline'))).getText();
    // Excludes .trace-epic-waits's own h3 ("Whole-epic waits"): that group is whole epics `demo-rel14`
    // waits on directly, not one of its root causes, so it is not a whose-move group.
    const groupHeaders = await view.findWebElements(By.css('.trace-group:not(.trace-epic-waits) h3'));
    const groupLabels: string[] = [];
    for (const h of groupHeaders) {
      groupLabels.push(await h.getText());
    }
    const causeCount = (await view.findWebElements(By.css('.trace-cause'))).length;
    assert.ok(groupLabels.length > 0, `expected at least one root-cause group for ${FOCUS_BEAD}, found none`);
    const s3 = await shot('03-focus-rel14-root-causes');
    beats.push({
      title: `Focusing ${FOCUS_BEAD} and seeing every root cause`,
      body: `Selecting \`${FOCUS_BEAD}\` ("${headline}") and switching to Focus opens its neighbourhood -- what it waits on, what it unlocks -- with the trace panel (bw-uczr.8) beside it. Nothing is hop-capped here: it lists all ${causeCount} upstream root cause${causeCount === 1 ? '' : 's'}, grouped by whose move each one is (${groupLabels.join(', ')}), so you see the whole reason it is stuck in one place -- not a chain you click through one hop at a time.`,
      images: [s3],
    });

    // ---- 4. Act on one root cause, in a single click ----
    const groups = await view.findWebElements(By.css('.trace-group'));
    let nobodyGroup: WebElement | undefined;
    for (const g of groups) {
      const label = await (await g.findElement(By.css('h3'))).getText();
      if (label === NOBODY_GROUP_LABEL) {
        nobodyGroup = g;
        break;
      }
    }
    assert.ok(nobodyGroup, `expected a "${NOBODY_GROUP_LABEL}" root-cause group for ${FOCUS_BEAD} (its Release-ladder chain should surface at least one open, unclaimed step)`);
    const causeRow = (await nobodyGroup!.findElements(By.css('.trace-cause')))[0];
    const causeTitle = await (await causeRow.findElement(By.css('.title'))).getText();
    const causeMeta = await (await causeRow.findElement(By.css('.meta'))).getText();
    const verbButton = await causeRow.findElement(By.css('.trace-verb'));
    const verbLabel = await verbButton.getText();
    await driver().executeScript("arguments[0].scrollIntoView({block:'center'})", verbButton);
    await sleep(400);
    await verbButton.click();
    // Captured right away: the trace panel's own button runs the same command the bead's context
    // menu would, no navigating to the bead itself first.
    const s4a = await shot('04a-clicked-root-cause');

    await view.switchBack();
    // This installation's first Sling shows the once-per-installation dispatch-policy disclosure
    // (bw-cgns) as a native modal; continue it so the launch actually proceeds (pending-sling-walkthrough.ts
    // does the same).
    const continueButtons = await driver().findElements(By.xpath("//a[contains(@class,'monaco-button')][.//text()='Continue'] | //button[contains(@class,'monaco-button')][.//text()='Continue']"));
    const sawDisclosure = continueButtons.length > 0;
    if (sawDisclosure) {
      await continueButtons[0].click();
      await sleep(500);
    }
    await new Workbench().executeCommand('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
    await reopenWebview();
    await clickToggle('Beads');
    await clickBeadRow(FOCUS_BEAD);
    await clickToggle('Focus');
    await sleep(SETTLE);
    const s4b = await shot('04b-settled-after-click');
    beats.push({
      title: 'Acting on one root cause, in a single click',
      body: `\`${causeMeta}\` ("${causeTitle}") sits under "${NOBODY_GROUP_LABEL}" -- nobody has claimed it yet, and it blocks everything upstream of it on \`${FOCUS_BEAD}\`'s own path. Its row carries the same **${verbLabel}** button the bead's own context menu would -- clicking it here runs that command directly from the trace panel, with no need to find and open \`${causeMeta.split(' · ')[0]}\` first. ${sawDisclosure ? "The first screenshot is this installation's once-per-install \"before Beadweaver starts its first AI session\" disclosure, which the click also triggers; continuing it" : 'The first screenshot is the instant the click lands'} starts the real launch. The second screenshot is the state once the host has reconciled it.`,
      images: [s4a, s4b],
    });

    // ---- 5. The matrix ----
    await clickToggle('Matrix');
    await sleep(LONG_SETTLE);
    const matrixRows = await view.findWebElements(By.css('.matrix-grid .row-head'));
    const s5 = await shot('05-matrix');
    beats.push({
      title: 'The matrix',
      body: `The dependency matrix (DSM, bw-uczr.10): every open bead as both a row and a column, epics outlined, a dependency marked below the diagonal. The same plan as the epics and beads views, read as a grid instead of a graph -- ${matrixRows.length} rows.`,
      images: [s5],
    });
  });

  suiteTeardown(() => {
    if (!OUT || beats.length === 0) return;
    const lines = [
      '# Demo: why is it blocked and what frees it, from the user\'s point of view',
      '',
      `Generated by \`npm run demo:dependency-views\` on ${new Date().toISOString().slice(0, 10)} against a freshly reset \`bw-demo\` (complex scenario, [docs/testing.md](../../testing.md)).`,
      '',
      '> **One substitution:** `beadweaver.lite.sessionCommand` is the scripted stand-in (`scripts/demo/fake-session.js`), not the real `claude` -- so the one click in step 4 spends no real Claude quota. Everything else -- the Dependencies view, the fold, Focus, the trace panel, the Sling command it runs, and the matrix -- is the real extension acting on a real `bd` store.',
      '',
      '## What a user can now do',
      '',
      'Dispatch used to mean a scroll through the sidebar to work out why a bead was stuck and which upstream bead actually needed attention. These four views answer it directly: the whole plan at the epics level, the beads level with long chains folded down to something that fits on screen, a focused trace that lists every upstream root cause in one place grouped by whose move it is, a button on each one that runs the same action the bead\'s own context menu would, and a matrix for reading the same dependencies as a grid.',
      '',
    ];
    for (const b of beats) {
      lines.push(`## ${b.title}`, '', b.body, '');
      for (const img of b.images) {
        lines.push(`![${b.title}](${img})`, '');
      }
    }
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
