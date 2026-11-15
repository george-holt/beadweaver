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
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';
import { VSBrowser, Workbench, ActivityBar, Key, WebView, By, InputBox, ModalDialog, NotificationType } from 'vscode-extension-tester';

const SCREENSHOTS_DIR = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/demos/dispatch-cockpit/screenshots');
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

// The workspace this run opened: scripts/demo/run-extest.js sets BW_DEMO_PATH. There is no default, so a spec can never query the shared bw-demo by accident (bw-evtx).
const DEMO_PATH = process.env.BW_DEMO_PATH ?? '';

/** Ids of the beads `bd list` returns for a label, read from bw-demo. */
function idsWithLabel(label: string, all = false): string[] {
  const out = execSync(`bd list --label=${label}${all ? ' --all' : ''} --json --limit 0`, { cwd: DEMO_PATH, encoding: 'utf8' });
  return (JSON.parse(out) as Array<{ id: string; status?: string }>).map((b) => b.id);
}

/** Ids `bd ready` lists (what the launcher accepts), read from bw-demo. */
function readyIds(): Set<string> {
  const out = execSync('bd ready --json --exclude-type=epic,decision --limit 0', { cwd: DEMO_PATH, encoding: 'utf8' });
  return new Set((JSON.parse(out) as Array<{ id: string }>).map((b) => b.id));
}

function beadStatus(id: string): string {
  const v = JSON.parse(execSync(`bd show ${id} --json`, { cwd: DEMO_PATH, encoding: 'utf8' }));
  return (Array.isArray(v) ? v[0] : v).status;
}

async function waitFor(what: string, ok: () => boolean, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!ok()) {
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(3000);
  }
}

/** The Dispatch panel's list row for a bead (its `.meta` line carries the id); clicking it expands the bead's detail. */
function rowOf(id: string): ReturnType<typeof By.xpath> {
  return By.xpath(`//button[contains(@class,'row')][.//span[@class='meta'][contains(., '${id}')]]`);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Moves keyboard focus out of any webview iframe to the workbench itself (bw-yutt). `Workbench.openCommandPrompt` sends
 * Ctrl+Shift+P to whatever holds focus unless an EDITOR webview is open, so a keystroke that lands in a sidebar webview
 * (`beadweaver.views`, `beadweaver.dispatchStrip`) never opens the palette and `InputBox.clear` then throws
 * ElementNotInteractableError. Leaving any frame and blurring the focused element puts focus on the document body,
 * where VS Code's global keybindings listen.
 */
async function focusWorkbench(): Promise<void> {
  const driver = VSBrowser.instance.driver;
  await driver.switchTo().defaultContent();
  await driver.executeScript('if (document.activeElement && document.activeElement !== document.body) { document.activeElement.blur(); } document.body.focus();');
}

const COMMAND_ATTEMPTS = 3;

/**
 * The one way this file runs a command (bw-yutt): focus the workbench, open the palette and run the command; if the quick
 * input was not interactable, Escape whatever half-opened and try again. No test calls `workbench.executeCommand` itself.
 */
async function runCommand(workbench: Workbench, command: string, settle: number = SETTLE): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= COMMAND_ATTEMPTS; attempt++) {
    try {
      await focusWorkbench();
      await workbench.executeCommand(command);
      lastError = undefined;
      break;
    } catch (err) {
      lastError = err;
      console.log(`  (command palette missed '${command}', attempt ${attempt}/${COMMAND_ATTEMPTS}: ${err instanceof Error ? err.message : err})`);
      await VSBrowser.instance.driver.actions().sendKeys(Key.ESCAPE).perform().catch(() => undefined);
      await sleep(500);
    }
  }
  if (lastError !== undefined) {
    throw lastError;
  }
  await sleep(settle);
}

/**
 * Opens the Dispatch panel on its List tab (bw-ejyz): the panel opens on Now since bw-rdad, which has no `.row`
 * buttons. Leaves the driver switched into the panel's frame; the caller must `switchBack`.
 */
async function openDispatchList(workbench: Workbench): Promise<WebView> {
  await runCommand(workbench, 'Beadweaver: Open Dispatch');
  await sleep(LONG_SETTLE);
  const view = new WebView();
  await view.switchToFrame(20_000);
  try {
    const tab = await view.findWebElement(By.css("button[role='tab'][data-tab='list']"));
    await tab.click();
    await sleep(SETTLE);
  } catch (err) {
    await view.switchBack();
    throw err;
  }
  return view;
}

async function openBeadweaverSidebar(): Promise<void> {
  const activityBar = new ActivityBar();
  const control = await activityBar.getViewControl('Beadweaver');
  if (control) {
    await control.openView();
    await sleep(SETTLE);
  }
}

/** The two beads step 9 slings, for step 10 to wait on. */
let slung: string[] = [];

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

  // A test that fails inside a webview frame must not strand the next one there (bw-yutt): every test starts from the workbench.
  setup(async function () {
    await focusWorkbench();
  });

  // ── Setup scenario (bw-dfsv.1): the walkthrough's mode step, then the setup page ──────────────────────────────────
  test('00a-walkthrough-mode-step', async function () {
    await runCommand(workbench, 'Welcome: Open Walkthrough...', 0);
    const input = await InputBox.create();
    await input.setText('Get started with Beadweaver');
    await sleep(1500);
    await input.confirm();
    await sleep(LONG_SETTLE);
    try {
      // The step is second; selecting it shows its media panel (media/walkthrough/mode.md) beside the list.
      const step = await VSBrowser.instance.driver.findElement(By.xpath("//*[contains(@class,'getting-started-step')][.//*[contains(.,'Choose how Beadweaver lives')]]"));
      await step.click();
      await sleep(SETTLE);
    } catch (e) {
      console.log(`  (could not select the mode step: ${e instanceof Error ? e.message : e})`);
    }
    await screenshot('00a-walkthrough-mode-step');
    await runCommand(workbench, 'workbench.action.closeActiveEditor', 0);
  });

  test('00b-setup-page', async function () {
    await runCommand(workbench, 'Beadweaver: Choose Setup (Shared or Stealth)', 0);
    await sleep(LONG_SETTLE);
    await screenshot('00b-setup-page');
    await runCommand(workbench, 'workbench.action.closeActiveEditor', 0);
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
    // eng4 has dispatch-needs-input from the complex seed; the sidebar shows its Needs you entry.
    // The old "Input Needed…" quick-input command is gone (the ask is a form opened from a pending ask, which the
    // seed has none of), so this step captures the sidebar itself and writes nothing to the store (bw-ejyz).
    await sleep(SETTLE);
    await screenshot('03-answer-prompt');
  });

  // ── Step 4: Bead graph and unblock path ───────────────────────────────────
  test('04-bead-graph', async function () {
    await runCommand(workbench, 'Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);  // graph renders async
    await screenshot('04-dispatch-panel-graph');
    // Dismiss the panel so later steps start with a clean state
    await runCommand(workbench, 'workbench.action.closeActiveEditor', 0);
    await sleep(500);
  });

  // ── Step 5: Slot planner (its own view, bw-ywxu): the batch the planner would sling (demo settings cap sessions at 2) ──
  test('05-slot-planner', async function () {
    await runCommand(workbench, 'Beadweaver: Open Slot Planner');
    await sleep(LONG_SETTLE);
    const view = new WebView();
    await view.switchToFrame(20_000);
    try {
      // A loaded machine can render the planner late: poll rather than find once.
      const until = Date.now() + 30_000;
      for (;;) {
        try {
          await view.findWebElement(By.css('section.planner'));
          break;
        } catch (err) {
          if (Date.now() > until) throw err;
          await sleep(1000);
        }
      }
    } finally {
      await view.switchBack();
    }
    await screenshot('05-slot-planner-batch');
    await runCommand(workbench, 'workbench.action.closeActiveEditor', 0);
    await sleep(500);
  });

  // ── Step 6: an awaiting-merge bead in Needs you, then its detail in the Dispatch panel ──
  test('06-awaiting-merge', async function () {
    await openBeadweaverSidebar();
    await screenshot('06-needs-you-awaiting-merge');
    const view = await openDispatchList(workbench);
    try {
      const held = await view.findWebElement(rowOf('demo-play2'));
      await held.click();
      await sleep(SETTLE);
    } finally {
      await view.switchBack();
    }
    await screenshot('06-awaiting-merge-detail');
    await runCommand(workbench, 'workbench.action.closeActiveEditor', 0);
    await sleep(500);
  });

  // ── Step 7: Queue – gated/refused beads with reasons ─────────────────────
  test('07-queue-gated-beads', async function () {
    await openBeadweaverSidebar();
    // The Queue tree shows gated beads (draft, gate-label, no-criteria) with their refusal reason
    await screenshot('07-queue-gated-refused');
    // Open the dispatch panel's queue tab for the detailed gate reason display
    // Select a gated bead (demo-doc5 has no acceptance criteria) so its detail names the reason it cannot be slung.
    const view = await openDispatchList(workbench);
    try {
      const gated = await view.findWebElement(rowOf('demo-doc5'));
      await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', gated);
      await gated.click();
      await sleep(SETTLE);
    } finally {
      await view.switchBack();
    }
    await screenshot('07-dispatch-panel-refused');
    await runCommand(workbench, 'workbench.action.closeActiveEditor', 0);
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

  // ── Steps 5 and 6, live: sling the planner's batch with the scripted session, then merge one ──
  // Last, because it changes the store (two beads leave the queue). The scripted session
  // (scripts/demo/fake-session.js) stands in for claude, so no quota is spent.
  test('09-sling-batch-two-in-session', async function () {
    // The batch starts its beads one after another (worktree, dependency repair, session), and a loaded machine takes
    // minutes for the pair: wait for both rather than the 60s that flaked (bw-yutt).
    this.timeout(360_000);
    await runCommand(workbench, 'Beadweaver: Open Slot Planner');
    await sleep(LONG_SETTLE);
    const view = new WebView();
    await view.switchToFrame(20_000);
    // The planner's default batch can hold a bead the launcher refuses as not ready (bw-mmvr), so make the batch two beads
    // `bd ready` lists: remove the ones it does not, then add ready ones until there are two.
    const ready = readyIds();
    const rows = async () => {
      const found = await view.findWebElements(By.css('section.planner table.candidates tbody tr'));
      return Promise.all(
        found.map(async (tr) => ({
          id: (await (await tr.findElement(By.css('button.link'))).getText()).trim(),
          button: await tr.findElement(By.css('td:last-child button')),
          chosen: ((await tr.getAttribute('class')) ?? '').includes('chosen'),
        })),
      );
    };
    for (const r of await rows()) {
      if (r.chosen && !ready.has(r.id)) {
        await r.button.click();
        await sleep(500);
      }
    }
    for (;;) {
      const now = await rows();
      const next = now.find((r) => !r.chosen && ready.has(r.id));
      if (now.filter((r) => r.chosen).length >= 2 || !next) {
        break;
      }
      await next.button.click();
      await sleep(500);
    }
    slung = (await rows()).filter((r) => r.chosen).map((r) => r.id);
    const sling = await view.findWebElement(By.css('section.planner .actions button.primary'));
    await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', sling);
    await sling.click();
    await view.switchBack();
    // A fresh profile has not yet agreed to the one-time first-session disclosure (bw-cgns), a modal that holds the
    // sling until answered: answer Continue (bw-ejyz).
    // The batch slings both beads at once and each checks the acknowledgement before either records it, so more than one
    // disclosure can be up: answer until none is left (bw-yutt).
    // A slow run can show the first one late, so poll for it: up to 30s for the first, then until 8s pass with none.
    let lastAnswered = 0;
    const polling = Date.now();
    for (;;) {
      try {
        await new ModalDialog().pushButton('Continue');
        lastAnswered = Date.now();
      } catch {
        // No dialog (yet): this profile already agreed, or it has not appeared, or every one is answered.
      }
      const idle = Date.now() - (lastAnswered || polling);
      if (idle > (lastAnswered ? 8_000 : 30_000)) {
        break;
      }
      await sleep(1000);
    }
    try {
      await waitFor('two dispatch-running beads', () => idsWithLabel('dispatch-running').length === 2, 240_000);
    } catch (err) {
      // Say what the UI told the user and where each bead stands, so a failed run explains itself.
      await workbench.openNotificationsCenter();
      await sleep(SETTLE);
      await screenshot('debug-09-notifications');
      for (const n of await (await workbench.openNotificationsCenter()).getNotifications(NotificationType.Any)) {
        console.log(`  notification: ${await n.getMessage()}`);
      }
      for (const id of slung.length > 0 ? slung : ['demo-cli2']) {
        console.log(`  ${id}: ${execSync(`bd show ${id} --json`, { cwd: DEMO_PATH, encoding: 'utf8' }).slice(0, 700)}`);
      }
      throw err;
    }
    await sleep(LONG_SETTLE);
    await runCommand(workbench, 'Notifications: Clear All Notifications');
    await screenshot('05-two-sessions-in-flight');
    await runCommand(workbench, 'workbench.action.closeActiveEditor', 0);
    await sleep(500);
  });

  test('10-merge-auto-closes', async function () {
    this.timeout(660_000);  // 360s for the sessions to hand off, 180s for the merge to close the bead, plus the screenshots
    // The scripted sessions hand off done, verify runs, and both beads wait on a human merge.
    await waitFor('both slung beads ready to merge', () => {
      const m = idsWithLabel('dispatch-needs-merge');
      return slung.length === 2 && slung.every((id) => m.includes(id));
    }, 360_000);
    await sleep(LONG_SETTLE);
    const view = await openDispatchList(workbench);
    try {
      const cell = await view.findWebElement(rowOf(slung[0]));
      await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', cell);
      await cell.click();
      await sleep(SETTLE);
    } finally {
      await view.switchBack();
    }
    await runCommand(workbench, 'Notifications: Clear All Notifications');
    await screenshot('06-slung-bead-ready-to-merge');
    await view.switchToFrame(20_000);
    const merge = await view.findWebElement(By.xpath("//button[normalize-space()='Merge']"));
    await merge.click();
    await view.switchBack();
    await sleep(SETTLE);
    await waitFor(`${slung[0]} to close`, () => beadStatus(slung[0]) === 'closed', 180_000);
    await sleep(LONG_SETTLE);
    await screenshot('06-merged-and-closed');
  });
});
