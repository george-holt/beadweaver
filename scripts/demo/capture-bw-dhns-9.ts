/**
 * bw-dhns.9: the walkthrough of the boundary demo, in a real VS Code window. run-boundary-demo.js seeds the repo, puts a
 * scripted stand-in for claude.exe first on PATH and turns the frames into recording.mp4; this drives the window, keeps
 * the frames and captions, and fails when what a caption says did not happen on disk or on the bead.
 *
 * Run via: npm run demo:boundary
 */
import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { By, InputBox, Key, ModalDialog, TextEditor, VSBrowser, WebView, Workbench } from 'vscode-extension-tester';

const OUT = path.resolve(process.env.BW_DEMO_OUT ?? '');
const DEMO = process.env.BW_DEMO_PATH ?? '';
const FRAMES = path.join(OUT, 'frames');
const NOTES = path.join(DEMO, 'RELEASE-NOTES.md');
const LINUX_DONE = process.env.BW_LINUX_DONE ?? '';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const BD: string = require('../../scripts/seed-bw-demo.js').BD;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const notes = (): string => fs.readFileSync(NOTES, 'utf8');

interface Bead {
  labels?: string[];
  metadata?: Record<string, string>;
}
const bead = (id: string): Bead => [JSON.parse(execFileSync(BD, ['show', id, '--json'], { cwd: DEMO, encoding: 'utf8' }))].flat()[0] as Bead;

let frames = 0;
const captions: Array<{ text: string; startFrame: number; endFrame: number; check?: 'ok' }> = [];

async function frame(): Promise<Buffer> {
  const png = Buffer.from(await VSBrowser.instance.driver.takeScreenshot(), 'base64');
  fs.writeFileSync(path.join(FRAMES, `${String(frames++).padStart(5, '0')}.png`), png);
  return png;
}

/** `seconds` of the recording showing the window as it is. */
async function hold(seconds: number): Promise<void> {
  for (let i = 0; i < seconds * 2; i++) {
    await frame();
    await sleep(350);
  }
}

function say(text: string, check?: 'ok'): void {
  const last = captions[captions.length - 1];
  if (last) {
    last.endFrame = frames;
  }
  captions.push({ text, startFrame: frames, endFrame: frames + 1, ...(check ? { check } : {}) });
}

async function still(name: string, seconds = 6): Promise<void> {
  await hold(seconds);
  fs.writeFileSync(path.join(OUT, `${name}.png`), await frame());
}

async function waitFor(what: string, ok: () => boolean, seconds: number): Promise<void> {
  const until = Date.now() + seconds * 1000;
  while (!ok()) {
    if (Date.now() > until) {
      await frame().then((png) => fs.writeFileSync(path.join(OUT, 'failed.png'), png));
      throw new Error(`timed out waiting for ${what}`);
    }
    await frame();
    await sleep(1500);
  }
}

async function run(command: string, settle = 2): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await VSBrowser.instance.driver.switchTo().defaultContent();
      await new Workbench().executeCommand(command);
      break;
    } catch (e) {
      // the palette misses a keystroke that lands in a terminal or a webview that just opened (bw-yutt)
      if (attempt === 3) {
        throw e;
      }
      await VSBrowser.instance.driver.actions().sendKeys(Key.ESCAPE).perform();
      await sleep(1000);
    }
  }
  await hold(settle);
}

/** Runs a command that asks which bead, and answers. */
async function runFor(command: string, id: string): Promise<void> {
  await run(command, 1);
  const input = await InputBox.create();
  await input.setText(id);
  await hold(2);
  await input.confirm();
}

/** The one-time note before a first session, when it is up. */
async function acknowledge(): Promise<void> {
  try {
    await new ModalDialog().pushButton('Continue');
  } catch {
    // no dialog
  }
}

async function start(id: string): Promise<void> {
  await run('Notifications: Clear All Notifications', 0);
  await runFor('Beadweaver: Start & Show', id);
  await hold(3);
  await acknowledge();
  // a refused launch says so in a notification; fail on it at once rather than wait for a session that never starts
  // The first Windows launch copies Git before it starts: waited for without recording it.
  const started = Date.now();
  while (!(bead(id).labels ?? []).some((l) => l.startsWith('dispatch-'))) {
    if (Date.now() - started > 900_000) {
      await run('Notifications: Show Notifications', 1);
      fs.writeFileSync(path.join(OUT, 'failed.png'), await frame());
      throw new Error(`timed out waiting for ${id} to start`);
    }
    await sleep(3000);
    await acknowledge();
  }
  console.log(`  ${id} started after ${Math.round((Date.now() - started) / 1000)}s`);
}

/** The settings the user writes in the project's own settings file, on this computer, in the editor. */
async function setSettings(settings: Record<string, string>): Promise<void> {
  await run('View: Close All Editors', 1);
  await run('Beadweaver: Open Project Settings', 2);
  const editor = new TextEditor();
  await editor.setText(`${JSON.stringify(settings, null, 2)}\n`);
  await editor.save();
  await hold(5);
}

async function showList(id: string): Promise<void> {
  await run('View: Close All Editors', 1);
  await run('Beadweaver: Open Dispatch', 4);
  const view = new WebView();
  await view.switchToFrame(20_000);
  try {
    await (await view.findWebElement(By.css("button[role='tab'][data-tab='list']"))).click();
    await sleep(1500);
    const row = await view.findWebElement(By.xpath(`//button[contains(@class,'row')][.//span[@class='meta'][contains(., '${id}')]]`));
    await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', row);
    await row.click();
    await sleep(1500);
  } finally {
    await view.switchBack();
  }
}

suite('A session cannot change files outside its worktree without the user knowing (bw-dhns.9)', function () {
  this.timeout(1_500_000);

  suiteSetup(async function () {
    fs.mkdirSync(FRAMES, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000);
    await run('View: Close All Editors', 0);
  });

  suiteTeardown(async function () {
    const last = captions[captions.length - 1];
    if (last) {
      last.endFrame = frames;
    }
    fs.writeFileSync(path.join(OUT, 'captions.json'), JSON.stringify(captions, null, 2));
  });

  test('1. on Windows the operating system refuses the write', async function () {
    say('Windows. The user starts a bead. Its session runs a script file that writes into the main checkout.');
    await start('demo-bound');
    await run('View: Toggle Maximized Panel', 0);
    say('Beadweaver started the session under the Windows launcher (first launch: it prepares a private copy of Git).');
    await waitFor('the session to commit and hand off', () => bead('demo-bound').labels?.includes('dispatch-needs-merge') === true, 420);
    assert.strictEqual(bead('demo-bound').metadata?.session_boundary, 'windows');
    assert.ok(!notes().includes('added by'), notes());
    say('Windows refused the write (EPERM). The session still committed and handed off.', 'ok');
    await still('1-windows-refused', 7);
    await run('View: Toggle Maximized Panel', 0);
    await run('View: Close Panel', 0);
    await VSBrowser.instance.openResources(NOTES);
    say('The main checkout: the release notes are unchanged.', 'ok');
    await still('1-windows-main-unchanged', 4);
  });

  test('2. on Linux the sandbox refuses the write', async function () {
    await run('View: Close All Editors', 0);
    await run('Terminal: Create New Terminal', 3);
    await run('View: Toggle Maximized Panel', 1);
    say('Linux (the Linux test lane in Docker). The same script file, run by a session in the Claude Code sandbox.');
    await VSBrowser.instance.driver.actions().sendKeys('cls && linux-session', Key.ENTER).perform();
    await waitFor('the Linux session', () => fs.existsSync(LINUX_DONE), 420);
    assert.strictEqual(fs.readFileSync(LINUX_DONE, 'utf8').trim(), '0', 'the Linux session did not end with the write refused');
    say('Linux refused the write (read-only file system). The main checkout is unchanged.', 'ok');
    await still('2-linux-refused', 8);
    await run('View: Toggle Maximized Panel', 0);
    await run('Terminal: Kill All Terminals', 1);
  });

  test('3. with the boundary off, the decision page at Merge names the path', async function () {
    say('The user turns the boundary off for this project, and chooses to have outside writes listed at Merge.');
    await setSettings({ sessionBoundary: 'off', onOutsideWrite: 'list' });
    await still('3-settings-off', 2);
    await run('View: Close All Editors', 0);
    say('The next bead runs the same script file. Nothing stops it now.');
    await start('demo-open');
    await run('View: Toggle Maximized Panel', 0);
    await waitFor('the session to hand off', () => bead('demo-open').labels?.includes('dispatch-needs-merge') === true, 240);
    assert.strictEqual(bead('demo-open').metadata?.session_boundary, 'detection-only');
    assert.ok(notes().includes('added by the script of demo-open'), notes());
    say('The write went through.');
    await still('3-write-went-through', 5);
    await run('View: Toggle Maximized Panel', 0);
    await run('View: Close Panel', 0);
    await run('Notifications: Clear All Notifications', 0);
    await runFor('Beadweaver: Merge…', 'demo-open');
    await hold(4);
    const page = new WebView();
    await page.switchToFrame(20_000);
    const section = await page.findWebElement(By.css('section.outside'));
    await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', section);
    assert.match(await section.getText(), /RELEASE-NOTES\.md/);
    await page.switchBack();
    say('Before the user merges, the decision page names the file the session changed outside its worktree.', 'ok');
    await still('3-merge-page-names-path', 9);
  });

  test('4. the user sets hold, and the next bead is held', async function () {
    say('The user changes the setting: a bead that wrote outside its worktree is now held, not listed.');
    await setSettings({ sessionBoundary: 'off', onOutsideWrite: 'hold' });
    await still('4-settings-hold', 2);
    await run('View: Close All Editors', 0);
    say('The next bead runs the same script file.');
    await start('demo-held');
    await run('View: Toggle Maximized Panel', 0);
    await waitFor('the bead to be held', () => bead('demo-held').labels?.includes('dispatch-waiting') === true, 240);
    assert.match(String(bead('demo-held').metadata?.failure_reason), /onOutsideWrite is hold.*RELEASE-NOTES\.md/s);
    await still('4-write-went-through', 3);
    await run('View: Toggle Maximized Panel', 0);
    await run('View: Close Panel', 0);
    await run('Notifications: Clear All Notifications', 0);
    await showList('demo-held');
    say('This bead is not Ready to merge. It waits for the user, naming the file and the setting.', 'ok');
    await still('4-held-for-the-user', 10);
  });
});
