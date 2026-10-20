/**
 * Pending actions demo capture (bw-tjvp): Merge on a Ready-to-merge bead, in the native Active Beads tree
 * (not a webview card, unlike bw-xuhh's own Sling demo) -- the row the dispatcher most needs this on, since
 * bw-xuhh's pending mark never reached the native trees at all.
 *
 * Run via: npm run demo:pending-actions
 * Output:  docs/demos/bw-tjvp/screenshots/
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { ActivityBar, DefaultTreeSection, InputBox, ModalDialog, SideBarView, TreeItem, VSBrowser, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/demos/bw-tjvp/screenshots');
const DEMO_PATH = process.env.BW_DEMO_PATH ?? '';
const DEMO_BEAD = process.env.BW_DEMO_BEAD ?? '';
const SETTLE = 2000;
const LONG_SETTLE = 4000;

function ensureDir(): void {
  fs.mkdirSync(OUT_DIR, { recursive: true });
}

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.writeFileSync(path.join(OUT_DIR, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

interface Bead {
  status: string;
  labels: string[];
}

function show(id: string): Bead {
  const v = JSON.parse(execSync(`bd show ${id} --json`, { cwd: DEMO_PATH, encoding: 'utf8' }));
  const b = Array.isArray(v) ? v[0] : v;
  return { status: b.status, labels: b.labels ?? [] };
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(what: string, ok: () => boolean, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!ok()) {
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(1000);
  }
}

async function openActiveBeadsSection(): Promise<DefaultTreeSection> {
  const control = await new ActivityBar().getViewControl('Beadweaver');
  const sideBar = (await control?.openView()) as SideBarView;
  await sleep(SETTLE);
  const section = (await sideBar.getContent().getSection('Active Beads')) as DefaultTreeSection;
  await section.expand();
  await sleep(SETTLE);
  return section;
}

/** The "Ready to merge" (or "Merging") lifecycle group node inside the Active Beads section, by its label prefix. */
async function lifecycleGroup(section: DefaultTreeSection, labelPrefix: string): Promise<TreeItem> {
  const items = await section.getVisibleItems();
  for (const it of items) {
    const label = await it.getLabel();
    if (label.startsWith(labelPrefix)) {
      return it;
    }
  }
  throw new Error(`no "${labelPrefix}" group visible in Active Beads; saw: ${(await Promise.all(items.map((i) => i.getLabel()))).join(', ')}`);
}

suite('Pending actions demo capture (bw-tjvp): Merge on the native Active Beads tree', function () {
  this.timeout(180_000);
  let workbench: Workbench;
  let id: string;

  suiteSetup(async function () {
    this.timeout(90_000);
    ensureDir();
    assert.ok(DEMO_BEAD, 'BW_DEMO_BEAD was not set -- the run script must create a dedicated bead and pass its id');
    id = DEMO_BEAD;
    assert.strictEqual(show(id).status, 'open', `${id} is not open/ready at the start of this demo`);
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    workbench = new Workbench();
  });

  test('01-sling, wait for the scripted session to reach Ready to merge', async function () {
    this.timeout(90_000);
    await workbench.executeCommand('Beadweaver: Sling Next Eligible Bead');
    await sleep(SETTLE);
    try {
      await new ModalDialog().pushButton('Continue'); // bw-cgns's once-per-installation policy disclosure
      await sleep(SETTLE);
    } catch {
      // not shown: already acknowledged, or this run skipped it
    }
    await waitFor(`${id} to reach dispatch-needs-merge (the scripted session's done handoff, verified)`, () => show(id).labels.includes('dispatch-needs-merge'), 60_000);
  });

  test('02-ready-to-merge row, then Merge\'s instant "Merging…" and the bead settling in its new group', async function () {
    this.timeout(60_000);
    await workbench.executeCommand('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
    const section = await openActiveBeadsSection();
    await (await lifecycleGroup(section, 'Ready to merge')).expand();
    await sleep(LONG_SETTLE);
    await screenshot('01-ready-to-merge-before-click');

    await workbench.executeCommand('Beadweaver: Merge');
    await sleep(500);
    const input = await InputBox.create();
    const picks = await input.getQuickPicks();
    assert.ok(picks.length > 0, 'Merge\'s QuickPick lists no candidate');
    await input.selectQuickPick(0);
    // Captured right away, no sleep: `PendingActions.start` marks the row pending synchronously, before the
    // host's own `addLabel` write (bw-tjvp AC3) -- this is the frame the native tree used to show nothing for.
    await screenshot('02-merging-instant');

    await sleep(2500);
    await workbench.executeCommand('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
    const after = show(id);
    console.log(`  ${id} after Merge: status=${after.status} labels=${after.labels.join(',')}`);
    const section2 = await openActiveBeadsSection();
    try {
      await (await lifecycleGroup(section2, 'Merging')).expand();
    } catch {
      // Already landed and closed: no "Merging" group left to expand -- the Active Beads pane has moved on.
    }
    await sleep(SETTLE);
    await screenshot('03-settled-after-merge');
  });
});
