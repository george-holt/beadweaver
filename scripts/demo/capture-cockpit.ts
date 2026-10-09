/**
 * VS Code UI screenshot capture for the dispatch-cockpit demo walkthrough.
 * Driven by vscode-extension-tester (Selenium/ChromeDriver over Electron).
 *
 * Run via: npm run demo:capture
 * Output:  docs/demos/dispatch-cockpit/screenshots/
 *
 * Each step matches a section in docs/demos/dispatch-cockpit/walkthrough.md.
 */
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, ActivityBar, Key, WebView, By, InputBox } from 'vscode-extension-tester';

const SCREENSHOTS_DIR = path.resolve(__dirname, '../../docs/demos/dispatch-cockpit/screenshots');
const SETTLE = 2500;  // ms to let the UI settle after a command
const LONG_SETTLE = 4000;

function ensureDir(): void {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

async function screenshot(name: string): Promise<void> {
  const browser = VSBrowser.instance;
  const img = await browser.driver.takeScreenshot();
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runCommand(workbench: Workbench, command: string): Promise<void> {
  await workbench.executeCommand(command);
  await sleep(SETTLE);
}

async function openBeadweaverSidebar(): Promise<void> {
  const activityBar = new ActivityBar();
  const control = await activityBar.getViewControl('Beadweaver');
  if (control) {
    await control.openView();
    await sleep(SETTLE);
  }
}

suite('Dispatch Cockpit Demo Capture', function () {
  this.timeout(120_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(60_000);
    ensureDir();
    const browser = VSBrowser.instance;
    await browser.waitForWorkbench();
    await sleep(LONG_SETTLE);  // wait for extension to activate and load beads
    workbench = new Workbench();
  });

  // ── Step 1: Status bar item and sidebar badge ─────────────────────────────
  test('01-status-bar-and-badge', async function () {
    await openBeadweaverSidebar();
    await screenshot('01-status-bar-and-badge');
  });

  // ── Step 2: Queue view – top bead with sling button ───────────────────────
  test('02-queue-sling-button', async function () {
    await openBeadweaverSidebar();
    // Focus the Queue tree so its inline buttons are visible
    await runCommand(workbench, 'Beadweaver: Refresh');
    await screenshot('02-queue-top-bead');
  });

  // ── Step 3: Needs-you tree, then the Input Needed prompt with an answer typed ──
  test('03-needs-you-answer', async function () {
    await openBeadweaverSidebar();
    // eng4 has dispatch-needs-input from the complex seed; the sidebar behind the prompt shows its Needs you entry.
    // Start the answer flow; type the answer but cancel, so the shared demo store is not written.
    await workbench.executeCommand('Beadweaver: Input Needed…');
    await sleep(SETTLE);
    const input = await InputBox.create();
    const pick = await input.getQuickPicks();
    if (pick.length > 0) {
      await input.selectQuickPick(0);
      await sleep(SETTLE);
    }
    const answer = await InputBox.create();
    await answer.setText('Use the ceremonial form only for the Japanese locale.');
    await sleep(SETTLE);
    await screenshot('03-answer-prompt');
    await answer.cancel();
    await sleep(500);
  });

  // ── Step 4: Bead graph and unblock path ───────────────────────────────────
  test('04-bead-graph', async function () {
    await runCommand(workbench, 'Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);  // graph renders async
    await screenshot('04-dispatch-panel-graph');
    // Dismiss the panel so later steps start with a clean state
    await workbench.executeCommand('workbench.action.closeActiveEditor');
    await sleep(500);
  });

  // ── Step 5: Slot planner: the batch the planner would sling (demo settings cap sessions at 2) ──
  test('05-slot-planner', async function () {
    await runCommand(workbench, 'Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    const view = new WebView();
    await view.switchToFrame(20_000);
    const planner = await view.findWebElement(By.css('section.planner'));
    await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"start"})', planner);
    await sleep(SETTLE);
    await view.switchBack();
    await screenshot('05-slot-planner-batch');
    await workbench.executeCommand('workbench.action.closeActiveEditor');
    await sleep(500);
  });

  // ── Step 6: an awaiting-merge bead in Needs you, then its detail in the Dispatch panel ──
  test('06-awaiting-merge', async function () {
    await openBeadweaverSidebar();
    await screenshot('06-needs-you-awaiting-merge');
    await runCommand(workbench, 'Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    const view = new WebView();
    await view.switchToFrame(20_000);
    const held = await view.findWebElement(By.css('.strip .cell.hatch[title*="demo-play2"]'));
    await held.click();
    await sleep(SETTLE);
    await view.switchBack();
    await screenshot('06-awaiting-merge-detail');
    await workbench.executeCommand('workbench.action.closeActiveEditor');
    await sleep(500);
  });

  // ── Step 7: Queue – gated/refused beads with reasons ─────────────────────
  test('07-queue-gated-beads', async function () {
    await openBeadweaverSidebar();
    // The Queue tree shows gated beads (draft, gate-label, no-criteria) with their refusal reason
    await screenshot('07-queue-gated-refused');
    // Open the dispatch panel's queue tab for the detailed gate reason display
    await runCommand(workbench, 'Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    await screenshot('07-dispatch-panel-refused');
    await workbench.executeCommand('workbench.action.closeActiveEditor');
    await sleep(500);
  });

  // ── Step 8: Epics view – priority bands, then re-rank ─────────────────────
  test('08-epics-priority-rerank', async function () {
    await openBeadweaverSidebar();
    // Use Set Epic Priority command: switch to priority-first ranking mode to show re-rank
    await runCommand(workbench, 'Beadweaver: Toggle Ranking Mode');
    await sleep(LONG_SETTLE);
    await screenshot('08-queue-after-rerank');
    // Toggle back so the epics view is visible in priority-band mode
    await runCommand(workbench, 'Beadweaver: Toggle Ranking Mode');
    await sleep(SETTLE);
    await screenshot('08-epics-after-toggle');
  });
});
