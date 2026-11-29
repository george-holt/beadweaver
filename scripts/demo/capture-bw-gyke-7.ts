/**
 * bw-gyke.7: every action is acknowledged at once, on every surface, with the backend slowed.
 *
 * Run via: npm run demo:capture -- actions-acknowledged
 * Output:  docs/demos/bw-gyke.7/ (recording.mp4, screenshots/, surfaces.json); BW_DEMO_OUT overrides the folder.
 *
 * `run-extest.js` puts a `bd` that is slow to write (slow-bd.js) first on PATH; this script turns the delay on, by the flag file in
 * BW_SLOW_BD_FLAG, only around the click it is showing. Each scene clicks one action through the command palette, takes a screenshot at
 * once (the Dispatch panel, the Active Beads sidebar and the status bar are all in the frame), then reads the three surfaces and
 * samples frames until the slowed write has finished. The scenes: Start, Merge, Verify now, Close (backed out of, then confirmed),
 * a Start that fails, and a Start with the window reloaded under it.
 */
import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { ActivityBar, By, DefaultTreeSection, InputBox, Key, ModalDialog, SideBarView, StatusBar, VSBrowser, WebView, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-gyke.7');
const SHOTS = path.join(OUT_DIR, 'screenshots');
const FRAMES = path.join(OUT_DIR, '.frames');
const WORKSPACE = process.env.BW_DEMO_PATH ?? '';
const FLAG = process.env.BW_SLOW_BD_FLAG ?? '';
const REAL_BD = process.env.BW_REAL_BD ?? 'bd';
/** How long each slowed write takes: long enough to read three surfaces inside it. */
const SLOW_MS = 9000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const driver = () => VSBrowser.instance.driver;

function bd(...args: string[]): string {
  return execFileSync(REAL_BD, args, { cwd: WORKSPACE, encoding: 'utf8', windowsHide: true });
}
const labelsOf = (id: string): string[] => {
  const v = JSON.parse(bd('show', id, '--json'));
  return (Array.isArray(v) ? v[0] : v).labels ?? [];
};
const statusOf = (id: string): string => {
  const v = JSON.parse(bd('show', id, '--json'));
  return (Array.isArray(v) ? v[0] : v).status;
};
async function waitFor(what: string, ok: () => boolean, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!ok()) {
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(1000);
  }
}

const slow = (on: boolean, fail = false): void => {
  if (on) fs.writeFileSync(FLAG, `${fail ? 'fail:' : ''}${SLOW_MS}`);
  else fs.rmSync(FLAG, { force: true });
};

let frameNo = 0;
let shotNo = 0;
async function frame(): Promise<void> {
  fs.writeFileSync(path.join(FRAMES, `${String(++frameNo).padStart(5, '0')}.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));
}
async function shot(name: string): Promise<void> {
  const file = `${String(++shotNo).padStart(2, '0')}-${name}.png`;
  fs.writeFileSync(path.join(SHOTS, file), Buffer.from(await driver().takeScreenshot(), 'base64'));
  await frame();
  console.log(`  Captured: ${file}`);
}
/** Frames for the recording until `ms` have passed (the screenshots themselves take time, so this is a floor). */
async function sample(ms: number): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) await frame();
}

interface Surfaces {
  panel: string;
  sidebar: string;
  statusBar: string;
}
const log: Array<{ scene: string; step: string; msAfterClick: number } & Surfaces> = [];

async function statusText(): Promise<string> {
  for (const item of await new StatusBar().getItems()) {
    const text = (await item.getText().catch(() => '')).trim();
    if (/need the user/.test(text)) return text;
  }
  return '(no status item)';
}

/** The Active Beads row that names `id`, with its description (where the pending word lands). */
async function sidebarRow(id: string): Promise<string> {
  const control = await new ActivityBar().getViewControl('Beadweaver');
  const sideBar = (await control?.openView()) as SideBarView;
  const section = (await sideBar.getContent().getSection('Active Beads')) as DefaultTreeSection;
  for (let pass = 0; pass < 2; pass++) {
    for (const it of await section.getVisibleItems()) {
      const label = await it.getLabel().catch(() => '');
      if (label.includes(id)) return `${label} | ${(await it.getDescription().catch(() => '')) ?? ''}`.trim();
      if (pass === 0 && (await it.hasChildren().catch(() => false)) && !(await it.isExpanded().catch(() => true))) await it.expand().catch(() => undefined);
    }
  }
  return `(no row for ${id})`;
}

/** The Dispatch panel's card for `id`: its text, which carries the pending word while an action is open. */
async function panelCard(id: string): Promise<string> {
  const view = new WebView();
  try {
    await view.switchToFrame(10_000);
    for (const c of await view.findWebElements(By.css('.card'))) {
      if ((await c.getAttribute('data-id')) === id) return (await c.getText()).replace(/\s+/g, ' ').trim();
    }
    return `(no card for ${id})`;
  } catch (e) {
    return `(panel not readable: ${(e as Error).message.split('\n')[0]})`;
  } finally {
    await view.switchBack().catch(() => undefined);
  }
}

async function read(scene: string, step: string, id: string, t0: number): Promise<Surfaces> {
  const s: Surfaces = { sidebar: await sidebarRow(id), statusBar: await statusText(), panel: await panelCard(id) };
  log.push({ scene, step, msAfterClick: Date.now() - t0, ...s });
  console.log(`  [${scene}/${step} +${Date.now() - t0}ms] panel: ${s.panel} || sidebar: ${s.sidebar} || status: ${s.statusBar}`);
  return s;
}

/** Runs a palette command that opens a bead picker, types the id and takes the first (only) match. Returns the click time. */
async function click(command: string, id: string): Promise<number> {
  await new Workbench().executeCommand(command);
  await sleep(1200);
  const input = await InputBox.create();
  await input.setText(id);
  await sleep(800);
  assert.ok((await input.getQuickPicks()).length > 0, `${command} lists no pick for ${id}`);
  await input.selectQuickPick(0);
  const clicked = Date.now();
  await sleep(600); // the command's hand-off to the extension host and VS Code drawing the tree; far less than the slowed write
  return clicked;
}

async function openDispatchPanel(): Promise<void> {
  await new Workbench().executeCommand('Beadweaver: Open Dispatch');
  await sleep(4000);
  const view = new WebView();
  await view.switchToFrame(20_000);
  try {
    // The Now view is the panel's default; the tab click is only a safety, so a missing tab is not an error.
    const tab = await driver().wait(async () => (await driver().findElements(By.xpath(".//div[@role='tablist']/button[normalize-space(text())='Dispatch']")))[0], 4000).catch(() => undefined);
    await tab?.click();
  } finally {
    await view.switchBack();
  }
  await sleep(1500);
}

async function continueDisclosure(): Promise<void> {
  for (let i = 0; i < 12; i++) {
    try {
      await new ModalDialog().pushButton('Continue'); // bw-cgns: the once-per-installation disclosure before the first session
      await sleep(1500);
      return;
    } catch {
      await sleep(1000); // not up yet, or not shown
    }
  }
}

const BEADS = {
  start: 'demo-start',
  merge: 'demo-merge',
  verify: 'demo-verify',
  close: 'demo-close',
  fail: 'demo-fail',
  reload: 'demo-reload',
};

suite('bw-gyke.7 Demo Capture: every action is acknowledged at once, on every surface', function () {
  this.timeout(30 * 60_000);

  suiteSetup(async function () {
    this.timeout(180_000);
    assert.ok(WORKSPACE !== '' && FLAG !== '', 'run this through `npm run demo:capture -- actions-acknowledged`: it slows bd and names the workspace');
    fs.rmSync(OUT_DIR, { recursive: true, force: true });
    fs.mkdirSync(SHOTS, { recursive: true });
    fs.mkdirSync(FRAMES, { recursive: true });
    slow(false);
    const make = (id: string, title: string): void => {
      bd('create', '--id', id, '--title', title, '--description', `${title}: a scripted bead for the bw-gyke.7 demo. Touches new files only.`, '--acceptance', '1. the scripted session hands it off', '-t', 'task', '-p', '0', '--silent');
    };
    make(BEADS.start, 'Add hello');
    make(BEADS.merge, 'Add goodbye');
    make(BEADS.verify, 'Add welcome');
    make(BEADS.close, 'Add farewell');
    make(BEADS.fail, 'Add salute');
    make(BEADS.reload, 'Add greeting');
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000);
    await new Workbench().executeCommand('Notifications: Clear All');
    const control = await new ActivityBar().getViewControl('Beadweaver');
    await control?.openView();
    await sleep(2000);
  });

  test('00 setup: two beads run to Ready to merge, with the backend still fast', async function () {
    this.timeout(240_000);
    await click('Beadweaver: Start Bead…', BEADS.merge);
    await continueDisclosure();
    try {
      await waitFor(`${BEADS.merge} to be Ready to merge`, () => labelsOf(BEADS.merge).includes('dispatch-needs-merge'), 90_000);
    } catch (e) {
      const logDir = path.join(path.dirname(process.env.BW_DEMO_STORAGE ?? ''), 'session-logs');
      console.log(`  DIAG ${BEADS.merge}: status=${statusOf(BEADS.merge)} labels=${labelsOf(BEADS.merge).join(',')} sessions=${fs.existsSync(logDir) ? fs.readdirSync(logDir).join(',') : 'no dir'}`);
      for (const f of fs.existsSync(logDir) ? fs.readdirSync(logDir) : []) console.log(fs.readFileSync(path.join(logDir, f), 'utf8').slice(-1500));
      await shot('diag-setup');
      throw e;
    }
    for (const id of [BEADS.verify, BEADS.close]) {
      await click('Beadweaver: Start Bead…', id);
      await waitFor(`${id} to be Ready to merge`, () => labelsOf(id).includes('dispatch-needs-merge'), 90_000);
    }
    await new Workbench().executeCommand('Beadweaver: Refresh');
    await sleep(2500);
    await openDispatchPanel();
  });

  test('01 Start: the row says Starting on every surface before the slowed write is done', async function () {
    slow(true);
    const t0 = await click('Beadweaver: Start Bead…', BEADS.start);
    await shot('start-at-the-click');
    await read('start', 'at the click', BEADS.start, t0);
    await sample(3000);
    await shot('start-while-slow');
    await waitFor(`${BEADS.start} to be started`, () => statusOf(BEADS.start) === 'in_progress', 60_000);
    slow(false);
    // Let the scripted session finish its handoff and verify, so the next scene starts from a settled board (counts are read there).
    await waitFor(`${BEADS.start} to be Ready to merge`, () => labelsOf(BEADS.start).includes('dispatch-needs-merge'), 120_000);
    await new Workbench().executeCommand('Beadweaver: Refresh');
    await sleep(4000);
    await read('start', 'after', BEADS.start, t0);
    await shot('start-settled');
  });

  test('02 Merge: the bead leaves Needs you and reads Merging at once', async function () {
    await read('merge', 'before', BEADS.merge, Date.now());
    await shot('merge-before');
    slow(true);
    const t0 = await click('Beadweaver: Merge', BEADS.merge);
    await shot('merge-at-the-click');
    await read('merge', 'at the click', BEADS.merge, t0);
    await sample(4000);
    await shot('merge-while-slow');
    await waitFor(`${BEADS.merge} to be merged`, () => statusOf(BEADS.merge) === 'closed' || !labelsOf(BEADS.merge).includes('dispatch-needs-merge'), 120_000);
    slow(false);
    await new Workbench().executeCommand('Beadweaver: Refresh');
    await sleep(4000);
    await read('merge', 'after', BEADS.merge, t0);
    await shot('merge-settled');
  });

  test('03 Verify now: the row says Verifying until it has a result', async function () {
    slow(true);
    const t0 = await click('Beadweaver: Verify Now', BEADS.verify);
    await shot('verify-at-the-click');
    await read('verify', 'at the click', BEADS.verify, t0);
    await sample(4000);
    await shot('verify-while-slow');
    await sleep(Math.max(0, SLOW_MS + 4000 - (Date.now() - t0)));
    slow(false);
    await new Workbench().executeCommand('Beadweaver: Refresh');
    await sleep(6000);
    await read('verify', 'after', BEADS.verify, t0);
    await shot('verify-settled');
  });

  test('04 Close: backing out changes nothing; confirming reads Closing at once', async function () {
    slow(true);
    // Backed out: the reason prompt is dismissed, so nothing is pending anywhere.
    await new Workbench().executeCommand('Beadweaver: Close Bead…');
    await sleep(1200);
    const pick = await InputBox.create();
    await pick.setText(BEADS.close);
    await sleep(800);
    await pick.selectQuickPick(0);
    await sleep(1500);
    await shot('close-reason-prompt');
    await driver().actions().sendKeys(Key.ESCAPE).perform();
    const t1 = Date.now();
    await sleep(1500);
    await shot('close-backed-out');
    await read('close', 'backed out', BEADS.close, t1);
    // Confirmed.
    await new Workbench().executeCommand('Beadweaver: Close Bead…');
    await sleep(1200);
    const pick2 = await InputBox.create();
    await pick2.setText(BEADS.close);
    await sleep(800);
    await pick2.selectQuickPick(0);
    await sleep(1200);
    const reason = await InputBox.create();
    await reason.setText('Done with the scripted demo');
    await reason.confirm();
    const t0 = Date.now();
    await shot('close-at-the-confirm');
    await read('close', 'at the confirm', BEADS.close, t0);
    await sample(3000);
    await shot('close-while-slow');
    await waitFor(`${BEADS.close} to be closed`, () => statusOf(BEADS.close) === 'closed', 60_000);
    slow(false);
    await sleep(3000);
    await read('close', 'after', BEADS.close, t0);
    await shot('close-settled');
  });

  test('05 a failed Start ends under Needs you with its reason', async function () {
    // The slowed write is also refused: bd waits, then reports an error, as a database that will not take the write would.
    slow(true, true);
    const before = await statusText();
    const t0 = await click('Beadweaver: Start Bead…', BEADS.fail);
    await shot('failed-start-at-the-click');
    await read('failed start', 'at the click', BEADS.fail, t0);
    await sample(Math.max(0, SLOW_MS + 4000 - (Date.now() - t0)));
    slow(false);
    await sleep(2000);
    const s = await read('failed start', 'after', BEADS.fail, t0);
    console.log(`  status bar before: ${before}; after: ${s.statusBar}`);
    await shot('failed-start-needs-you');
  });

  test('06 a window reload during a Start keeps the pending word', async function () {
    slow(true);
    const t0 = await click('Beadweaver: Start Bead…', BEADS.reload);
    await shot('reload-before');
    await sleep(1000);
    await new Workbench().executeCommand('Developer: Reload Window');
    await sleep(6000);
    await VSBrowser.instance.waitForWorkbench();
    await sleep(6000);
    const control = await new ActivityBar().getViewControl('Beadweaver');
    await control?.openView();
    await sleep(2000);
    await openDispatchPanel();
    await shot('reload-after-reload');
    await read('reload', 'after reload', BEADS.reload, t0);
    await waitFor(`${BEADS.reload} to be started`, () => statusOf(BEADS.reload) === 'in_progress', 90_000).catch(() => undefined);
    slow(false);
    await sleep(4000);
    await read('reload', 'after', BEADS.reload, t0);
    await shot('reload-settled');
  });

  suiteTeardown(function () {
    slow(false);
    fs.writeFileSync(path.join(OUT_DIR, 'surfaces.json'), JSON.stringify(log, null, 2));
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const recorder = require(path.resolve(__dirname, '../../scripts/demo/recorder.js'));
    try {
      recorder.recordFrames({ framesDir: FRAMES, outDir: OUT_DIR, fps: 2, gifFallback: { delayCs: 50, maxWidth: 960 } });
    } finally {
      fs.rmSync(FRAMES, { recursive: true, force: true });
    }
  });
});
