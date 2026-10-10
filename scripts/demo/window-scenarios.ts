/**
 * Driven-window scenarios 2, 4, 6 and 7 of the clean-install check (bw-rdef, docs/design/clean-install.md section 4).
 * Run through scripts/demo/run-window-scenarios.js (npm run check:window*), which stages the beads, writes the settings
 * (scripted session, reconciler grace) and picks one phase's suites with BW_WINDOW_GREP. Not runnable on its own.
 *
 * Every assertion reads the bead store of the run's own throwaway bw-demo copy (BW_WINDOW_DEMO), never a shared one.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';
import { BottomBarPanel, By, Key, VSBrowser, WebView, Workbench } from 'vscode-extension-tester';

const DEMO = process.env.BW_WINDOW_DEMO ?? '';
const BEADS: Record<string, string> = JSON.parse(process.env.BW_WINDOW_BEADS ?? '{}');
const LOGDIR = process.env.BW_WINDOW_LOGDIR ?? '';
const RESULTS = process.env.BW_WINDOW_RESULTS ?? '';
const STAGED_SESSION = process.env.BW_WINDOW_STAGED_SESSION ?? '';
const SETTLE = 2500;
const LONG_SETTLE = 4000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Bead {
  status: string;
  labels: string[];
  notes: string;
  metadata: Record<string, string>;
}

function show(id: string): Bead {
  const v = JSON.parse(execSync(`bd show ${id} --json`, { cwd: DEMO, encoding: 'utf8' }));
  const b = Array.isArray(v) ? v[0] : v;
  return { status: b.status, labels: b.labels ?? [], notes: b.notes ?? '', metadata: b.metadata ?? {} };
}

/** One line of evidence for the runner's summary (scenario, bead, session id, detail). */
function record(entry: Record<string, unknown>): void {
  fs.appendFileSync(RESULTS, JSON.stringify(entry) + '\n');
  console.log(`  evidence: ${JSON.stringify(entry)}`);
}

async function waitFor(what: string, ok: () => boolean, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!ok()) {
    if (Date.now() > until) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await sleep(2000);
  }
}

const logOf = (id: string): string => {
  const f = path.join(LOGDIR, `session-${id}.log`);
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
};

function rowOf(id: string): ReturnType<typeof By.xpath> {
  return By.xpath(`//button[contains(@class,'row')][.//span[@class='meta'][contains(., '${id}')]]`);
}

async function screenshot(name: string): Promise<void> {
  const dir = path.join(os.tmpdir(), 'bw-window-shots'); // outside the run's scratch, which is removed on exit
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(await VSBrowser.instance.driver.takeScreenshot(), 'base64'));
}

async function boot(): Promise<Workbench> {
  await VSBrowser.instance.waitForWorkbench();
  await sleep(LONG_SETTLE + 2000); // the extension activates and the first reconciler pass runs
  return new Workbench();
}

/** A command-palette command, retried: the palette's input is sometimes not interactable right after activation (seen in S7's first run). */
async function command(workbench: Workbench, name: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await workbench.executeCommand(name);
      return;
    } catch (err) {
      if (attempt >= 4) {
        throw err;
      }
      await VSBrowser.instance.driver.actions().sendKeys(Key.ESCAPE).perform();
      await sleep(SETTLE);
    }
  }
}

/** Selects the bead in the Dispatch panel and presses one of its action buttons (`Relaunch`, `Sling now`, ...). */
async function pressAction(workbench: Workbench, id: string, label: string): Promise<void> {
  await command(workbench, 'Beadweaver: Open Dispatch');
  await sleep(LONG_SETTLE);
  const view = new WebView();
  await view.switchToFrame(20_000);
  try {
    const row = await view.findWebElement(rowOf(id));
    await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', row);
    await row.click();
    await sleep(SETTLE);
    await (await view.findWebElement(By.xpath(`//button[normalize-space()='${label}']`))).click();
  } catch (err) {
    await view.switchBack();
    await screenshot(`press-${label.replace(/\W/g, '')}-${id}-failed`);
    throw err;
  }
  await view.switchBack();
  await sleep(SETTLE);
  await command(workbench, 'workbench.action.closeActiveEditor');
}

/** The Beadweaver output channel's text, or '' if the channel cannot be read (evidence only; assertions that depend on it say so). */
async function outputText(): Promise<string> {
  try {
    const out = await new BottomBarPanel().openOutputView();
    await out.selectChannel('Beadweaver');
    return await out.getText();
  } catch (err) {
    console.log(`  (output channel unreadable: ${(err as Error).message})`);
    return '';
  }
}

/** How many terminal instances the window has rendered (the DOM, since the channel list is empty with a single terminal). */
async function terminalCount(): Promise<number> {
  return Number(await VSBrowser.instance.driver.executeScript("return document.querySelectorAll('.terminal-wrapper').length"));
}

const reconcilerNotes = (notes: string, kind: string): string[] => notes.split('\n').filter((l) => l.includes('Reconciler') && l.includes(kind));

// ── S2: bw-rzuv.1 — a session-lost bead with a fresh handoff is auto-verified by the reconciler ──────────────────────
suite('S2 reconciler auto-verifies a session-lost bead with a fresh handoff (bw-rzuv.1)', function () {
  this.timeout(360_000);
  let workbench: Workbench;
  suiteSetup(async function () {
    this.timeout(90_000);
    workbench = await boot();
  });

  test('S2 verify-lost-session applied once, bead ends awaiting merge', async function () {
    const id = BEADS.lost;
    const before = show(id);
    assert.ok(before.labels.includes('dispatch-running'), 'staged as running');
    assert.ok(before.metadata.outcome === 'done' && before.metadata.handoff_at, 'staged with a done handoff');
    assert.strictEqual(before.metadata.verify, undefined, 'staged without a verify record');
    await waitFor(`${id} to leave dispatch-running (reconciler)`, () => show(id).labels.includes('dispatch-needs-merge'), 240_000);
    const after = show(id);
    assert.ok(after.metadata.verify, 'a verify record was written');
    assert.strictEqual(JSON.parse(after.metadata.verify).passed, true, 'verify passed');
    await sleep(70_000); // longer than the 60 s poll: a second pass must not apply it again
    const notes = reconcilerNotes(show(id).notes, 'verify-lost-session');
    assert.strictEqual(notes.length, 1, `one reconciler note, got ${notes.length}: ${notes.join(' | ')}`);
    // The output channel is evidence only: the notes above are the assertion (the channel's text was not what the log wrote when tried, bw-rdef).
    const text = await outputText();
    const applied = text.split(/\r?\n/).filter((l) => l.includes(`${id}: verify-lost-session applied`)).length;
    record({ scenario: 2, bead: id, session: before.metadata.dispatch_session, reconcilerNotes: notes.length, outputChannel: { chars: text.length, applied }, result: 'pass' });
  });
});

// ── S4: bw-pnct — a background session survives window reload and quit; verify fires once ────────────────────────────
suite('S4a a running session survives a window reload and a quit (bw-pnct)', function () {
  this.timeout(420_000);
  let workbench: Workbench;
  suiteSetup(async function () {
    this.timeout(90_000);
    workbench = await boot();
  });

  test('S4a sling, reload: same pid alive, still running, verify not fired; then quit', async function () {
    const id = BEADS.sling;
    await pressAction(workbench, id, 'Sling now');
    await waitFor(`${id} slung with a pid in its log`, () => show(id).labels.includes('dispatch-running') && /pid \d+/.test(logOf(id)), 90_000);
    const pid = Number(/pid (\d+)/.exec(logOf(id))?.[1]);
    const session = /session ([0-9a-f-]{36})/.exec(logOf(id))?.[1];
    assert.ok(session, 'the scripted session reported the session id it was given');
    assert.strictEqual(show(id).metadata.dispatch_session, session, 'dispatch_session is the id the session got');
    record({ scenario: 4, bead: id, session, pid, step: 'slung' });

    await command(workbench, 'Developer: Reload Window');
    await sleep(3000);
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE + 4000);
    process.kill(pid, 0); // throws if the process is gone
    const after = show(id);
    assert.ok(after.labels.includes('dispatch-running'), `still running after reload, labels ${after.labels}`);
    assert.strictEqual(after.metadata.verify, undefined, 'verify has not fired');
    assert.ok(!after.labels.includes('dispatch-verifying'), 'not verifying');
    record({ scenario: 4, bead: id, session, pid, step: 'after reload', pidAlive: true, labels: after.labels, verifyFired: false });

    // A graceful quit (File > Exit): the window and the extension host go away; the driver session ends with them.
    try {
      await workbench.executeCommand('Workbench: Quit');
    } catch {
      /* the window closed under the driver: expected */
    }
    await sleep(5000);
  });
});

suite('S4b after the quit, a fresh window verifies the finished session exactly once (bw-pnct)', function () {
  this.timeout(480_000);
  suiteSetup(async function () {
    this.timeout(90_000);
    await boot();
  });

  test('S4b the survivor hands off; the reconciler verifies once', async function () {
    const id = BEADS.sling;
    const session = show(id).metadata.dispatch_session;
    await waitFor(`${id} to be verified`, () => show(id).labels.includes('dispatch-needs-merge'), 420_000);
    await sleep(70_000);
    const b = show(id);
    const notes = reconcilerNotes(b.notes, 'verify-lost-session');
    assert.strictEqual(notes.length, 1, `verify applied once, got ${notes.length}: ${notes.join(' | ')}`);
    assert.ok(/handoff|done/.test(logOf(id)) && logOf(id).includes(': done'), 'the survivor wrote its handoff after the quit');
    record({ scenario: 4, bead: id, session, step: 'fresh window', reconcilerNotes: notes.length, labels: b.labels, result: 'pass' });
  });
});

// ── S6: bw-yvkd — session end triggers verify through the real wiring ────────────────────────────────────────────────
suite('S6a a terminal session\'s command end triggers verify (onDidEndTerminalShellExecution)', function () {
  this.timeout(360_000);
  let workbench: Workbench;
  suiteSetup(async function () {
    this.timeout(90_000);
    workbench = await boot();
  });

  test('S6a relaunched in a terminal; verify runs when the command ends, the terminal still open', async function () {
    const id = BEADS.ended;
    assert.ok(!show(id).metadata.verify, 'staged without a verify record');
    await pressAction(workbench, id, 'Relaunch');
    await waitFor(`${id} to be verified`, () => show(id).labels.includes('dispatch-needs-merge'), 240_000);
    const b = show(id);
    const terminals = await terminalCount();
    assert.ok(terminals >= 1, `the bead's terminal is still open (so the command end, not the close, fired): ${terminals}`);
    assert.strictEqual(reconcilerNotes(b.notes, 'verify').length, 0, 'the reconciler did not do it (grace is an hour)');
    record({ scenario: 6, part: 'command end', bead: id, session: b.metadata.dispatch_session, terminalsOpenAtVerify: terminals, labels: b.labels, result: 'pass' });
  });
});

suite('S6b closing a terminal session\'s terminal triggers verify (onDidCloseTerminal)', function () {
  this.timeout(360_000);
  let workbench: Workbench;
  suiteSetup(async function () {
    this.timeout(90_000);
    workbench = await boot();
  });

  test('S6b relaunched in a terminal, closed while running; verify runs and records why there is no handoff', async function () {
    const id = BEADS.closed;
    await pressAction(workbench, id, 'Relaunch');
    await waitFor(`${id}'s session to start`, () => logOf(id).includes('working for'), 90_000);
    assert.ok(!show(id).metadata.verify, 'no verify yet');
    const session = show(id).metadata.dispatch_session;
    const killedAt = Date.now();
    assert.ok((await terminalCount()) >= 1, 'the terminal is open before the kill');
    // The panel's trash button is what a user presses; the palette's Kill command did not reach this terminal in a driven window.
    const pressed = await VSBrowser.instance.driver.executeScript(
      "const e = document.querySelector(\"[aria-label^='Kill Terminal']\"); if (e) { e.click(); } return !!e;",
    );
    assert.ok(pressed, 'found the Kill Terminal button');
    await sleep(SETTLE);
    const left = await terminalCount();
    if (left !== 0) {
      await screenshot('s6b-terminal-not-gone');
    }
    assert.strictEqual(left, 0, 'the terminal is gone');
    await waitFor(`verify to run on ${id} after the terminal closed`, () => !!show(id).metadata.verify, 60_000);
    const verifiedAfterMs = Date.now() - killedAt;
    assert.ok(verifiedAfterMs < 60_000, 'verify ran because of the close, not because the orphaned session later finished');
    const b = show(id);
    assert.strictEqual(reconcilerNotes(b.notes, 'verify').length, 0, 'the reconciler did not do it (grace is an hour)');
    record({ scenario: 6, part: 'terminal close', bead: id, session, verifiedAfterMs, verify: JSON.parse(b.metadata.verify), handoffAt: b.metadata.handoff_at, outcome: b.metadata.outcome, labels: b.labels, result: 'pass' });
  });
});

// ── S7: bw-qwbh — Relaunch starts a session whose id is the newly written dispatch_session ────────────────────────────
suite('S7 Relaunch gives the session the id written to dispatch_session (bw-qwbh)', function () {
  this.timeout(240_000);
  let workbench: Workbench;
  suiteSetup(async function () {
    this.timeout(90_000);
    workbench = await boot();
  });

  test('S7 the id in the session\'s own log equals dispatch_session, and is not the staged one', async function () {
    const id = BEADS.relaunch;
    assert.strictEqual(show(id).metadata.dispatch_session, STAGED_SESSION);
    await pressAction(workbench, id, 'Relaunch');
    await waitFor(`${id}'s relaunched session to report its id`, () => /session [0-9a-f-]{36}/.test(logOf(id)), 90_000);
    const fromSession = /session ([0-9a-f-]{36})/.exec(logOf(id))?.[1];
    const written = show(id).metadata.dispatch_session;
    assert.notStrictEqual(written, STAGED_SESSION, 'a fresh id was written');
    assert.strictEqual(fromSession, written, 'the session got the id that was written');
    record({ scenario: 7, bead: id, session: written, sessionSawSameId: true, claimGuardHalf: 'not exercised: needs a real claude session', result: 'pass' });
  });
});
