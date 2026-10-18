/**
 * VS Code UI screenshot capture for bw-xuxj (docs/decisions.md §4.12, bw-fvas): the Sessions tree's
 * successor grouping -- a bead in Verifying sits in the Active group with its non-colour session
 * badge, instead of having no row anywhere the way it did before this bead.
 *
 * Run via: npm run demo:capture-sidebar-groups
 * Output:  docs/demos/bw-xuxj/screenshots/
 */
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { VSBrowser, Workbench, ActivityBar, SideBarView } from 'vscode-extension-tester';

const SCREENSHOTS_DIR = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/demos/bw-xuxj/screenshots');
const SETTLE = 2500;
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

// The workspace this run opened: scripts/demo/run-extest.js sets BW_DEMO_PATH (bw-evtx: no default, so this can
// never touch the shared bw-demo by accident).
const DEMO_PATH = process.env.BW_DEMO_PATH ?? '';

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function openBeadweaverSidebar(): Promise<SideBarView> {
  const activityBar = new ActivityBar();
  const control = await activityBar.getViewControl('Beadweaver');
  const view = (await control?.openView()) as SideBarView;
  await sleep(SETTLE);
  return view;
}

suite('Sidebar Groups Demo Capture (bw-xuxj)', function () {
  this.timeout(120_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(60_000);
    ensureDir();
    const browser = VSBrowser.instance;
    await browser.waitForWorkbench();
    await sleep(LONG_SETTLE); // wait for extension to activate and load beads
    workbench = new Workbench();
    // One of the basic scenario's ready beads moves to Verifying: its only Sessions-tree row before this bead
    // was none at all (the bug bw-xuxj fixes). Now it is in the Active group with the session badge the
    // decision's §4.12 table calls for ("ended": the agent's own session already exited).
    execSync('bd update demo-shout --add-label dispatch-verifying', { cwd: DEMO_PATH, encoding: 'utf8' });
  });

  test('01-sessions-active-verifying', async function () {
    const view = await openBeadweaverSidebar();
    await workbench.executeCommand('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
    const section = await view.getContent().getSection('Sessions');
    await section.expand();
    await sleep(SETTLE);
    // The default sidebar width truncates a row's description (the session badge this bead adds) past the
    // label: widen it so the badge is actually legible in the screenshot, not just present in the DOM.
    for (let i = 0; i < 12; i++) {
      await workbench.executeCommand('View: Increase Side Bar Size');
      await sleep(150);
    }
    await sleep(SETTLE);
    await screenshot('01-sessions-active-verifying');
  });
});
