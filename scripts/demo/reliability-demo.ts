/**
 * The dispatcher-reliability demo (bw-qygp.2): drives each failure case in a real VS Code window and shows where the bead
 * ends. Run through scripts/demo/run-reliability-demo.js (npm run demo:reliability), which stages the isolated bw-demo copy,
 * the scripted `claude` stand-in and the settings, and picks one phase's suites with BW_WINDOW_GREP. Not runnable on its own.
 *
 * Today's headless dispatch: a background `claude -p` per bead, here the scripted stand-in (scripts/demo/fake-claude.js),
 * so no quota is spent. Every assertion reads the bead store of the run's own throwaway copy (BW_WINDOW_DEMO). The only
 * things the script does to a bead are what a user does in the window: Sling now, Verify now.
 *
 * Phase 1 (suites R1*) opens a window and runs the cases that need one window; the last suite slings two beads and quits it.
 * Phase 2 (suites R2*) is a fresh window over the same workspace.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';
import { ActivityBar, By, Key, VSBrowser, WebElement, WebView, Workbench } from 'vscode-extension-tester';

const DEMO = process.env.BW_WINDOW_DEMO ?? '';
const BEADS: Record<string, string> = JSON.parse(process.env.BW_WINDOW_BEADS ?? '{}');
const LOGDIR = process.env.BW_WINDOW_LOGDIR ?? '';
const RESULTS = process.env.BW_WINDOW_RESULTS ?? '';
const OUT = process.env.BW_REL_OUT ?? '';
const SHOTS = path.join(OUT, 'screenshots');
const FRAMES = path.join(OUT, 'frames');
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

/** The dispatch-* label a bead carries now (they are exclusive), for the trail a case records. */
const stateOf = (id: string): string => show(id).labels.filter((l) => l.startsWith('dispatch-')).join('+') || show(id).status;

function record(entry: Record<string, unknown>): void {
  fs.appendFileSync(RESULTS, JSON.stringify(entry) + '\n');
  console.log(`  evidence: ${JSON.stringify(entry)}`);
}

// ── frames and screenshots: the recording is the frames, the screenshots are the frames worth a caption ─────────────────
let current = 'setup';
async function frame(): Promise<void> {
  try {
    fs.mkdirSync(FRAMES, { recursive: true });
    const n = fs.readdirSync(FRAMES).length;
    const img = await VSBrowser.instance.driver.takeScreenshot();
    fs.writeFileSync(path.join(FRAMES, `${String(n).padStart(5, '0')}-${current}.png`), Buffer.from(img, 'base64'));
  } catch {
    // a window mid-reload cannot be captured: the recording skips that moment
  }
}

async function shot(name: string): Promise<void> {
  fs.mkdirSync(SHOTS, { recursive: true });
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  captured ${name}.png`);
  await frame();
  await frame();
  await frame(); // a held moment in the recording
}

async function waitFor(what: string, ok: () => boolean, timeoutMs: number, pollMs = 2000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!ok()) {
    if (Date.now() > until) {
      await shot(`timeout-${current}`);
      for (const id of Object.values(BEADS)) console.log(`  ${id}: ${execSync(`bd show ${id} --json`, { cwd: DEMO, encoding: 'utf8' }).replace(/s+/g, ' ').slice(0, 1800)}`);
      throw new Error(`timed out waiting for ${what}`);
    }
    await frame();
    await sleep(pollMs);
  }
}

/** Sleeps while recording, so a pause on screen is a pause in the video. */
async function dwell(ms: number): Promise<void> {
  for (let t = 0; t < ms; t += 1000) {
    await frame();
    await sleep(1000);
  }
}

/** What the scripted sessions printed: one log file per `claude` invocation (concurrent invocations cannot share one redirect target). */
const logText = (): string =>
  fs
    .readdirSync(LOGDIR)
    .filter((n) => n.startsWith('claude-'))
    .map((n) => fs.readFileSync(path.join(LOGDIR, n), 'utf8'))
    .join('\n');

/** The scripted session's own report of its pid and session id (the stand-in logs `<id>: pid N, session S`). */
function factsOf(id: string): { pid: number; session: string } | undefined {
  const all = [...logText().matchAll(new RegExp(`${id}: pid (\\d+), session (\\S+)`, 'g'))];
  const m = all[0];
  return m ? { pid: Number(m[1]), session: m[2] } : undefined;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function rowOf(id: string): ReturnType<typeof By.xpath> {
  return By.xpath(`//button[contains(@class,'row')][.//span[@class='meta'][contains(., '${id}')]]`);
}

/** The bead's row in the Dispatch panel, retried: the list renders a moment after the panel opens. */
async function findRow(view: WebView, id: string): Promise<WebElement> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await view.findWebElement(rowOf(id));
    } catch (err) {
      if (attempt >= 6) {
        throw err;
      }
      await sleep(3000);
    }
  }
}

async function boot(): Promise<Workbench> {
  await VSBrowser.instance.waitForWorkbench();
  await sleep(LONG_SETTLE + 2000);
  await frame();
  return new Workbench();
}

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

/** Opens the Dispatch panel, selects the bead and presses one of its buttons. Returns false (changing nothing) when the bead has no such button. */
async function tryAction(workbench: Workbench, id: string, label: string, snap?: string, press = true): Promise<boolean> {
  await command(workbench, 'Beadweaver: Open Dispatch');
  await sleep(LONG_SETTLE);
  const view = new WebView();
  await view.switchToFrame(20_000);
  let pressed = false;
  try {
    const row = await findRow(view, id);
    await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', row);
    await row.click();
    await sleep(SETTLE);
    const buttons = await view.findWebElements(By.xpath(`//button[normalize-space()='${label}']`));
    if (buttons.length > 0 && !press) {
      pressed = true; // present, not pressed
    } else if (buttons.length > 0) {
      if (snap) {
        await view.switchBack();
        await shot(snap);
        await view.switchToFrame(20_000);
      }
      await buttons[0].click();
      pressed = true;
    }
  } finally {
    await view.switchBack();
  }
  await sleep(SETTLE);
  await command(workbench, 'workbench.action.closeActiveEditor');
  return pressed;
}

async function pressAction(workbench: Workbench, id: string, label: string, snap?: string): Promise<void> {
  assert.ok(await tryAction(workbench, id, label, snap), `${id} has a ${label} button`);
}

/** A screenshot of the Beadweaver sidebar: the Needs You tree with its groups, the badge and the status bar. */
async function needsYou(workbench: Workbench, name: string): Promise<void> {
  await command(workbench, 'workbench.action.closeActiveEditor').catch(() => undefined);
  const control = await new ActivityBar().getViewControl('Beadweaver');
  await control?.openView();
  await command(workbench, 'Notifications: Clear All Notifications').catch(() => undefined);
  await sleep(SETTLE);
  await shot(name);
}

/** Opens a bead's detail in the Dispatch panel (what the entry says and the actions on it) and takes the screenshot. */
async function beadDetail(workbench: Workbench, id: string, name: string): Promise<void> {
  await command(workbench, 'Beadweaver: Open Dispatch');
  await sleep(LONG_SETTLE);
  const view = new WebView();
  await view.switchToFrame(20_000);
  try {
    const row = await findRow(view, id);
    await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', row);
    await row.click();
    await sleep(SETTLE);
  } finally {
    await view.switchBack();
  }
  await shot(name);
  await command(workbench, 'workbench.action.closeActiveEditor');
  await sleep(500);
}

async function slingAndWait(workbench: Workbench, id: string, shotName: string): Promise<{ pid: number; session: string }> {
  await pressAction(workbench, id, 'Sling now');
  await waitFor(`${id} slung with a pid in the session log`, () => show(id).labels.includes('dispatch-running') && factsOf(id) !== undefined, 120_000);
  const facts = factsOf(id)!;
  assert.strictEqual(show(id).metadata.dispatch_session, facts.session, 'dispatch_session is the id the session was given');
  await needsYou(workbench, shotName);
  return facts;
}

const reconcilerNotes = (notes: string): string[] => notes.split('\n').filter((l) => l.includes('Reconciler'));

/** Runs a PowerShell script (from a file: no shell quoting) and returns its trimmed output. */
function powershell(script: string): string {
  const file = path.join(os.tmpdir(), `bw-rel-${process.pid}-${Math.random().toString(36).slice(2)}.ps1`);
  fs.writeFileSync(file, script);
  try {
    return execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${file}"`, { encoding: 'utf8' }).trim();
  } finally {
    fs.rmSync(file, { force: true });
  }
}

/** The extension host that spawned `pid` (its nearest Code.exe ancestor), as { pid, commandLine }. */
function hostOf(pid: number): { pid: number; commandLine: string } {
  const out = powershell(`$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"
while ($p) { if ($p.Name -match '^Code') { "$($p.ProcessId)|$($p.CommandLine)"; break }; $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)" }`);
  const [host, ...rest] = out.split('|');
  assert.ok(/^\d+$/.test(host), `found the extension host above pid ${pid}: ${out}`);
  return { pid: Number(host), commandLine: rest.join('|') };
}

function pidOfCommandLine(fragment: string): number {
  return Number(powershell(`(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${fragment}*' -and $_.Name -eq 'node.exe' } | Select-Object -First 1).ProcessId`));
}

function killHost(pid: number): void {
  powershell(`Stop-Process -Id ${pid} -Force`);
}

/** The terminal state a case ends in: Ready to merge, with its passed verify record. */
function assertReadyToMerge(id: string): Bead {
  const b = show(id);
  assert.ok(b.labels.includes('dispatch-needs-merge'), `${id} ends Ready to merge, labels ${b.labels}`);
  assert.strictEqual(JSON.parse(b.metadata.verify).passed, true, 'verify passed');
  return b;
}

// ── R1: one window ───────────────────────────────────────────────────────────────────────────────────────────────────
suite('R1 cases that need one window', function () {
  this.timeout(900_000);
  let workbench: Workbench;
  suiteSetup(async function () {
    this.timeout(90_000);
    current = 'setup';
    workbench = await boot();
    await needsYou(workbench, '00-start-nothing-needs-you');
  });

  test('R1-A window reload mid-session', async function () {
    current = 'A-window-reload';
    const id = BEADS.reload;
    const facts = await slingAndWait(workbench, id, 'A1-reload-before');
    await command(workbench, 'Developer: Reload Window');
    await sleep(3000);
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE + 4000);
    const back = new Workbench();
    assert.ok(alive(facts.pid), `the session (pid ${facts.pid}) survived the reload`);
    assert.ok(show(id).labels.includes('dispatch-running'), 'still running');
    await needsYou(back, 'A2-reload-after-session-survived');
    await waitFor(`${id} to be Ready to merge`, () => show(id).labels.includes('dispatch-needs-merge'), 360_000);
    const b = assertReadyToMerge(id);
    await needsYou(back, 'A3-reload-ends-ready-to-merge');
    record({ case: 'A', bead: id, session: facts.session, pid: facts.pid, survived: true, endState: stateOf(id), reconcilerNotes: reconcilerNotes(b.notes).length, result: 'pass' });
    workbench = back;
  });

  test('R1-B extension host crash mid-session', async function () {
    current = 'B-host-crash';
    const id = BEADS.crash;
    const facts = await slingAndWait(workbench, id, 'B1-crash-before');
    const host = hostOf(facts.pid);
    killHost(host.pid);
    console.log(`  killed extension host pid ${host.pid}: ${host.commandLine.slice(0, 160)}`);
    await dwell(6000);
    await shot('B2-crash-host-gone');
    await dwell(14_000); // VS Code restarts the host; the extension activates again
    assert.ok(alive(facts.pid), `the session (pid ${facts.pid}) survived the host crash`);
    await waitFor(`${id} to be Ready to merge`, () => show(id).labels.includes('dispatch-needs-merge'), 360_000);
    const b = assertReadyToMerge(id);
    await needsYou(workbench, 'B3-crash-ends-ready-to-merge');
    record({ case: 'B', bead: id, session: facts.session, pid: facts.pid, hostPid: host.pid, survived: true, endState: stateOf(id), reconcilerNotes: reconcilerNotes(b.notes).length, result: 'pass' });
  });

  test('R1-D verify interrupted by a host crash', async function () {
    current = 'D-interrupted-verify';
    const id = BEADS.interrupted;
    await pressAction(workbench, id, 'Sling now');
    await waitFor(`${id} to be verifying`, () => show(id).labels.includes('dispatch-verifying'), 180_000, 1000);
    await needsYou(workbench, 'D1-verify-in-flight');
    const checkPid = pidOfCommandLine('reliability-check.js');
    assert.ok(checkPid > 0, 'the slow verify command is running');
    const host = hostOf(checkPid);
    killHost(host.pid);
    console.log(`  killed extension host pid ${host.pid} during verify`);
    await dwell(8000);
    await shot('D2-host-gone-during-verify');
    assert.ok(show(id).labels.includes('dispatch-verifying'), 'the bead is left verifying, with nobody to finish it');
    await waitFor(`${id} to be Ready to merge (verify resumed by the reconciler)`, () => show(id).labels.includes('dispatch-needs-merge'), 420_000);
    assertReadyToMerge(id);
    await needsYou(workbench, 'D3-interrupted-verify-ends-ready-to-merge'); // the reconciler writes its note just after the verify lands
    const notes = reconcilerNotes(show(id).notes);
    assert.ok(notes.some((n) => n.includes('resume-verify')), `a resume-verify note: ${notes.join(' | ')}`);
    record({ case: 'D', bead: id, hostPid: host.pid, endState: stateOf(id), reconcilerNotes: notes, result: 'pass' });
  });

  test('R1-E failed verify, then the retry fixes it', async function () {
    current = 'E-failed-verify-retry';
    const id = BEADS.retry;
    await pressAction(workbench, id, 'Sling now');
    const trail: string[] = [];
    const seen = new Set<string>();
    await waitFor(
      `${id} to be Ready to merge after a failed verify and a retry`,
      () => {
        const s = stateOf(id);
        if (trail[trail.length - 1] !== s) trail.push(s);
        return s === 'dispatch-needs-merge';
      },
      420_000,
      1000,
    );
    const b = assertReadyToMerge(id);
    // It failed verify on the way: since bw-eptd.4 the retry is back in dispatch-running within one poll of the failure,
    // so the spent retry, not a label the trail may never catch, is the evidence.
    assert.ok(String(b.metadata.dispatch_retry_count) === '1', `one retry spent: ${b.metadata.dispatch_retry_count} (${trail.join(' > ')})`);
    void seen;
    await needsYou(workbench, 'E1-retry-ends-ready-to-merge');
    await beadDetail(workbench, id, 'E2-retry-detail');
    record({ case: 'E', bead: id, trail, retries: b.metadata.dispatch_retry_count, endState: stateOf(id), result: 'pass' });
  });

  test('R1-G session ends without a handoff, twice: Failed in Needs You', async function () {
    current = 'G-no-handoff-stuck';
    const id = BEADS.stuck;
    await pressAction(workbench, id, 'Sling now');
    const trail: string[] = [];
    await waitFor(
      `${id} to be Failed after the retry`,
      () => {
        const s = stateOf(id);
        if (trail[trail.length - 1] !== s) trail.push(s);
        return s === 'dispatch-waiting' && Number(show(id).metadata.dispatch_retry_count) >= 1;
      },
      420_000,
      1000,
    );
    await dwell(4000);
    const b = show(id);
    assert.ok(b.metadata.verify && JSON.parse(b.metadata.verify).passed === false, 'verify recorded a failure');
    await needsYou(workbench, 'G1-no-handoff-failed-needs-you');
    await beadDetail(workbench, id, 'G2-no-handoff-detail-reason-and-log');
    record({ case: 'G', bead: id, trail, verify: JSON.parse(b.metadata.verify), retries: b.metadata.dispatch_retry_count, endState: stateOf(id), result: 'pass' });
  });

  test('R1-C start two sessions, then quit the window', async function () {
    current = 'C-window-quit';
    const quit = BEADS.quit;
    const gone = BEADS.gone;
    const qf = await slingAndWait(workbench, quit, 'C1-quit-before');
    await pressAction(workbench, gone, 'Sling now');
    await waitFor(`${gone} slung`, () => factsOf(gone) !== undefined && show(gone).labels.includes('dispatch-running'), 120_000);
    const gf = factsOf(gone)!;
    await needsYou(workbench, 'C2-quit-two-in-flight');
    record({ case: 'C', bead: quit, session: qf.session, pid: qf.pid, step: 'slung, quitting' });
    record({ case: 'F', bead: gone, session: gf.session, pid: gf.pid, step: 'slung, quitting' });
    try {
      await workbench.executeCommand('Workbench: Quit');
    } catch {
      /* the window closed under the driver: expected */
    }
    await sleep(5000);
  });
});

// ── R2: a fresh window over the same workspace ───────────────────────────────────────────────────────────────────────
suite('R2 after the quit, a fresh window', function () {
  this.timeout(900_000);
  let workbench: Workbench;
  suiteSetup(async function () {
    this.timeout(90_000);
    current = 'C-window-quit';
    workbench = await boot();
  });

  test('R2-C the quit-survivor is verified and ends Ready to merge', async function () {
    current = 'C-window-quit';
    const id = BEADS.quit;
    const facts = factsOf(id)!;
    await needsYou(workbench, 'C3-quit-fresh-window');
    await waitFor(`${id} to be Ready to merge`, () => show(id).labels.includes('dispatch-needs-merge'), 480_000);
    const b = assertReadyToMerge(id);
    await needsYou(workbench, 'C4-quit-ends-ready-to-merge');
    record({ case: 'C', bead: id, session: facts.session, pid: facts.pid, step: 'fresh window', endState: stateOf(id), reconcilerNotes: reconcilerNotes(b.notes).length, result: 'pass' });
  });

  test('R2-F a session that ended without a handoff while no window was watching is offered, and Verify now resolves it', async function () {
    current = 'F-ended-no-handoff';
    const id = BEADS.gone;
    await waitFor(`${id}'s session to have ended`, () => logText().includes(`${id}: ended without writing a handoff`), 240_000);
    const facts = factsOf(id)!;
    // The offer appears once the reconciler has seen the bead without a live session for the grace; poll the panel for its Verify now button.
    let offered = false;
    const until = Date.now() + 300_000;
    while (!offered && Date.now() < until) {
      await dwell(10_000);
      offered = await tryAction(workbench, id, 'Verify now', undefined, false);
    }
    assert.ok(offered, `${id} was offered Verify now`);
    await needsYou(workbench, 'F1-ended-without-handoff-needs-you');
    await pressAction(workbench, id, 'Verify now', 'F2-ended-without-handoff-detail-verify-now');
    const trail: string[] = [];
    await waitFor(
      `${id} to be Ready to merge after Verify now`,
      () => {
        const s = stateOf(id);
        if (trail[trail.length - 1] !== s) trail.push(s);
        return s === 'dispatch-needs-merge';
      },
      420_000,
      1000,
    );
    assertReadyToMerge(id);
    await needsYou(workbench, 'F3-verify-now-ends-ready-to-merge');
    record({ case: 'F', bead: id, session: facts.session, pid: facts.pid, trail, endState: stateOf(id), result: 'pass' });
  });
});
