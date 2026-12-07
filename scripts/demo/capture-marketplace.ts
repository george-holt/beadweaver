/**
 * Screenshots for the Marketplace README (bw-phvr): the real extension on the staged "complex" demo workspace,
 * one image per BASIS pillar plus the walkthrough. Replaces the film-framed promo shots, which are video-only and
 * whose shot 3 scenario no longer lands beads. Driven by vscode-extension-tester like capture-cockpit.ts.
 *
 * Run via: node scripts/demo/run-extest.js --label demo:marketplace --script out/demo/capture-marketplace.js \
 *   --capture --scenario complex --stage --out docs/images/marketplace   (after npm run compile:demo)
 * Output:  <out>/screenshots/<name>.png
 *
 * `--stage` (setup-demo-state.js) puts demo-play1 Running, demo-play2 Ready to merge and eng4 Waiting on the user.
 */
import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, ActivityBar, SideBarView, CustomTreeSection, CustomTreeItem, InputBox, By, Key } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/images/marketplace');
const SETTLE = 2500;
const LONG_SETTLE = 4000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

async function openSidebar(): Promise<SideBarView> {
  const control = await new ActivityBar().getViewControl('Beadweaver');
  const view = (await control?.openView()) as SideBarView;
  await sleep(SETTLE);
  return view;
}

/** Right-clicks `menuLabel` on `id`'s row in the Needs the user tree. */
async function rightClickNeedsYouRow(view: SideBarView, id: string, menuLabel: string): Promise<void> {
  // "Needs the user" is a group inside the Active Beads tree, not a section of its own.
  const section = await view.getContent().getSection<CustomTreeSection>('Active Beads', CustomTreeSection);
  await section.expand();
  await sleep(SETTLE);
  const until = Date.now() + 30_000;
  let item: CustomTreeItem | undefined;
  while (!item) {
    item = (await section.findItem(async (el) => (await el.getLabel()).startsWith(id), 2)) as CustomTreeItem | undefined;
    if (!item && Date.now() > until) throw new Error(`${id} not found in the Needs the user tree`);
    if (!item) await sleep(1000);
  }
  await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', item);
  const menu = await item.openContextMenu();
  const entry = await menu.getItem(menuLabel);
  if (!entry) {
    const labels = await Promise.all((await menu.getItems()).map((i) => i.getLabel()));
    await menu.close();
    throw new Error(`"${menuLabel}" not in ${id}'s menu: ${JSON.stringify(labels)}`);
  }
  await entry.select();
  await sleep(LONG_SETTLE);
}

/**
 * Clicks the modal dialogs a launch raises, with a real (trusted) click, for up to `ms`: the one-time disclosure before
 * the first session ("Continue", dispatchCommands.ts confirmDispatchPolicy) and, for each new worktree, Claude Code's
 * folder trust ("Trust this folder", extension.ts, bw-znky). Left unanswered, either one holds the launch for good.
 * Trusting writes to CLAUDE_CONFIG_DIR/.claude.json, which run-marketplace-capture.js points at a temp directory.
 */
async function acceptDialogs(ms: number): Promise<void> {
  const driver = VSBrowser.instance.driver;
  const until = Date.now() + ms;
  while (Date.now() < until) {
    for (const label of ['Continue', 'Trust this folder']) {
      const buttons = await driver.findElements(By.xpath(`//div[contains(@class,'monaco-dialog-box')]//*[contains(@class,'monaco-button') and normalize-space()='${label}']`));
      if (buttons.length > 0) {
        console.log(`  dialog: ${label}`);
        await buttons[0].click();
        await sleep(1000);
      }
    }
    await sleep(500);
  }
}

// Two runs (scripts/demo/run-marketplace-capture.js): the staged scenario's static states, then a live session.
const PHASE = process.env.BW_MARKETPLACE_PHASE ?? 'staged';

(PHASE === 'staged' ? suite : suite.skip)('Marketplace README screenshots (bw-phvr)', function () {
  this.timeout(5 * 60_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(60_000);
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    workbench = new Workbench();
  });

  test('awareness: the sidebar says what every piece is doing and what waits on the user', async () => {
    await openSidebar();
    await workbench.executeCommand('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
    await screenshot('awareness-sidebar');
  });

  test('boundaries and awareness: the Dispatch cockpit, running beside held and ready', async () => {
    await workbench.executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    await screenshot('boundaries-dispatch');
    await workbench.executeCommand('workbench.action.closeActiveEditor');
    await sleep(500);
  });

  test('state: one piece open with its purpose, criteria and dependencies', async () => {
    const view = await openSidebar();
    await rightClickNeedsYouRow(view, 'demo-play2', 'Beadweaver: Open Bead');
    await screenshot('state-bead-panel');
    await workbench.executeCommand('workbench.action.closeActiveEditor');
    await sleep(500);
  });

  test('steering: the decision screen of a piece that is ready to merge', async () => {
    const view = await openSidebar();
    await rightClickNeedsYouRow(view, 'demo-play2', 'Beadweaver: Merge…');
    await screenshot('steering-decision-screen');
    await workbench.executeCommand('workbench.action.closeActiveEditor');
    await sleep(500);
  });

  test('walkthrough: Get started with Beadweaver', async () => {
    await workbench.executeCommand('Welcome: Open Walkthrough...');
    const input = await InputBox.create();
    await input.setText('Get started with Beadweaver');
    await sleep(1500);
    await input.confirm();
    await sleep(LONG_SETTLE);
    await screenshot('walkthrough');
    await workbench.executeCommand('workbench.action.closeActiveEditor');
  });

});

/**
 * The live half: a piece started from the cockpit by a scripted session (run-marketplace-capture.js sets
 * promo-ask-session.js as the session command). Runs against a scenario that is NOT staged: --stage leaves
 * demo-play1 Running with no session, and its verify holds the launcher's one serialized queue for minutes, so a
 * start after it reports nothing for three minutes and fails ("Starting did not finish").
 */
(PHASE === 'live' ? suite : suite.skip)('Marketplace README screenshots, live session (bw-phvr)', function () {
  this.timeout(30 * 60_000);
  let workbench: Workbench;
  const cwd = process.env.BW_DEMO_PATH ?? '';
  const waitingIds = (): string[] => (JSON.parse(execSync('bd list --label=dispatch-waiting --json --limit 0', { cwd, encoding: 'utf8' })) as Array<{ id: string }>).map((b) => b.id);
  const hasLabel = (id: string, label: string): boolean => ((JSON.parse(execSync(`bd show ${id} --json`, { cwd, encoding: 'utf8' })) as Array<{ labels?: string[] }>)[0].labels ?? []).includes(label);
  let asking = '';

  suiteSetup(async function () {
    this.timeout(60_000);
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    workbench = new Workbench();
  });

  test('awareness: a started piece asks, and the Ask form shows its question', async () => {
    const before = new Set(waitingIds());
    await openSidebar();
    await sleep(8000); // the first command palette use right after start-up timed out once (5 s wait)
    console.log('  step: starting the next eligible bead');
    try {
      await workbench.executeCommand('Beadweaver: Start Next Eligible Bead');
    } catch (e) {
      await screenshot('debug-start-command-failed');
      throw e;
    }
    console.log('  step: accepting the first-session and folder-trust dialogs');
    await acceptDialogs(20_000);
    console.log('  step: waiting for a started piece to ask');
    const view = await openSidebar();
    const until = Date.now() + 8 * 60_000;
    while (!asking) {
      await acceptDialogs(2_000); // a later launch (another worktree) asks to trust its folder again
      try {
        await workbench.executeCommand('Beadweaver: Refresh');
      } catch (e) {
        await screenshot('debug-refresh-failed');
        throw e;
      }
      await sleep(5000);
      asking = waitingIds().find((id) => !before.has(id)) ?? '';
      if (!asking && Date.now() > until) {
        await screenshot('debug-no-ask');
        throw new Error('no started piece raised its ask');
      }
    }
    console.log(`  asking: ${asking}`);
    await screenshot('boundaries-working');
    await screenshot('awareness-needs-the-user');
    // A Lite session asks in its own terminal: Show Session brings it forward with the question (bw-eptd.7).
    await rightClickNeedsYouRow(view, asking, 'Beadweaver: Show Session');
    await sleep(LONG_SETTLE);
    await screenshot('awareness-question-in-session');
  });

  test('awareness: answering in the session lets it carry on', async () => {
    // The terminal has focus after Show Session: the answer is the number of an option, typed where the agent asked.
    // Typed into the terminal's own input element: page-level key actions reached nothing but the NUL "^@" they printed.
    const input = await VSBrowser.instance.driver.findElement(By.css('.terminal-wrapper textarea.xterm-helper-textarea'));
    await input.sendKeys('2');
    await sleep(300);
    await input.sendKeys(Key.ENTER);
    await sleep(LONG_SETTLE);
    await screenshot('awareness-answered-in-session');
  });

  test('steering: the finished piece waits at Ready to merge with its evidence on the decision screen', async () => {
    const until = Date.now() + 10 * 60_000;
    while (!hasLabel(asking, 'dispatch-needs-merge')) {
      if (Date.now() > until) {
        await screenshot('debug-not-ready-to-merge');
        throw new Error(`${asking} never reached Ready to merge`);
      }
      await sleep(5000);
    }
    const view = await openSidebar();
    await workbench.executeCommand('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
    await rightClickNeedsYouRow(view, asking, 'Beadweaver: Merge…');
    await screenshot('steering-decision-evidence');
    await workbench.executeCommand('workbench.action.closeActiveEditor');
  });
});
