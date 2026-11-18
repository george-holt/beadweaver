/**
 * The "roomier Dispatch panel and its 7-state bar, from the user point of view" demo (bw-reme.7), driven by
 * scripts/demo/run-dispatch-layout-demo.js via vscode-extension-tester against a real VS Code Extension Development
 * Host window on the complex bw-demo seed (its epics staged with long titles and mixed priorities by the runner).
 *
 * Every step: do the thing a user does, check what the epic (bw-reme) says should be true, take one screenshot, and
 * hold ~2 s of DevTools frames for recording.mp4. A check that does not hold is written to walkthrough.md as FAIL and
 * to results.json, and fails the run after every artifact is written -- the demo never papers over a defect.
 *
 * "Narrower window" is done with the workbench zoom (View: Zoom In), not by resizing the OS window: the recording
 * must stay at one native resolution, and zoom shrinks the CSS pixels the webview has, which is what the bar's
 * labels-fit rule measures.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import { spawnSync } from 'child_process';
import * as path from 'path';
import { VSBrowser, Workbench, WebView, WebElement, By, Key, InputBox, ActivityBar, until } from 'vscode-extension-tester';
// Plain JS, required by source path: it is not compiled into out/demo (shared as-is with the plain-Node runners
// run-extest.js and run-dispatch-layout-demo.js, which require it directly from scripts/demo/).
const { moveWindowToRect } = require(path.join(__dirname, '..', '..', 'scripts', 'demo', 'screen-helper.js'));

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/dispatch-layout');
const SETTLE = 1000;
const LONG_SETTLE = 3500;

interface Check {
  ok: boolean;
  /** A real defect already filed as its own bead: shown as KNOWN DEFECT, does not fail the run. */
  known?: string;
  what: string;
  detail: string;
}
interface Step {
  key: string;
  title: string;
  body: string;
  /** The epic (bw-reme) requirement wording this step demonstrates: shown as the step's caption in recording.mp4 (bw-zssc). */
  claim: string;
  /** The recording frames this step spans, [startFrame, endFrame): the runner turns them into caption times. */
  startFrame: number;
  endFrame: number;
  shots: string[];
  checks: Check[];
}
/** What to look for at each step, in the wording of the epic's requirements (`bd show bw-reme`, numbered as there). */
const CLAIMS: Record<string, string> = {
  'opens-on-graph': 'Req 9: the centre toggle has Graph first and selected by default, then Beads.',
  'state-bar': 'Req 7: ONE proportional 7-state bar replaces the seven legend chips. With room, each segment shows icon, count and the state word.',
  narrow: 'Req 7: only when there is no horizontal room do the labels move to mouseover (icon, colour and count stay). The Graph must still draw its cards.',
  spotlight: 'Req 7: segments pin and spotlight like the chips: click one, its group stays lit and the others dim.',
  'epic-list': 'bw-qsau: there is no epic column, splitter or narrow-width dropdown; epics show only as graph lanes and groups, and the centre takes the full width.',
  'go-to-bead': 'Req 8: Go to Bead is a magnifying-glass icon button (tooltip "Go to bead (Ctrl+Alt+B)").',
  'beads-list': 'Req 1: the Beads list wraps bead titles; cards may differ in height.',
  strip: 'Req 7 (and the sidebar strip): the strip shows the same 7-state bar, same segments and counts, as the panel.',
};
/** A step's one check word for its caption: FAIL beats KNOWN DEFECT beats ok; the note names the failed check. */
function stepVerdict(s: Step): { check: 'ok' | 'FAIL' | 'KNOWN DEFECT'; known?: string; note?: string } {
  const bad = s.checks.filter((c) => !c.ok);
  const fail = bad.find((c) => !c.known);
  if (fail) return { check: 'FAIL', note: `Failed: ${fail.what}` };
  const known = bad[0];
  if (known) return { check: 'KNOWN DEFECT', known: known.known, note: `Not working yet: ${known.what}` };
  return { check: 'ok' };
}
const steps: Step[] = [];
let windowInfo: Record<string, unknown> = {};

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

suite('Roomier Dispatch panel from the user point of view (bw-reme.7)', function () {
  this.timeout(20 * 60_000);
  let view: WebView | undefined;
  const driver = () => VSBrowser.instance.driver;
  let current: Step;
  let frameNo = 0;

  function begin(key: string, title: string, body: string): void {
    if (current) current.endFrame = frameNo;
    current = { key, title, body, claim: CLAIMS[key] ?? title, startFrame: frameNo, endFrame: frameNo, shots: [], checks: [] };
    steps.push(current);
  }
  function check(ok: boolean, what: string, detail = '', known?: string): void {
    current.checks.push({ ok, what, detail, known: ok ? undefined : known });
    console.log(`  [${ok ? 'ok' : known ? 'KNOWN DEFECT ' + known : 'FAIL'}] ${current.key}: ${what}${detail ? ` (${detail})` : ''}`);
  }
  async function shot(name: string): Promise<void> {
    await sleep(500);
    const img = await driver().takeScreenshot();
    const file = `screenshots/${String(steps.length).padStart(2, '0')}-${name}.png`;
    fs.writeFileSync(path.join(OUT, file), Buffer.from(img, 'base64'));
    current.shots.push(file);
  }
  /** Holds the current pose, capturing DevTools frames at ~2 fps for the recording. */
  async function hold(seconds: number): Promise<void> {
    const until = Date.now() + seconds * 1000;
    while (Date.now() < until) {
      const started = Date.now();
      try {
        const img = await driver().takeScreenshot();
        fs.writeFileSync(path.join(OUT, 'frames', `${String(frameNo++).padStart(5, '0')}.png`), Buffer.from(img, 'base64'));
      } catch {
        // a frame missed mid-transition is fine
      }
      await sleep(Math.max(0, 500 - (Date.now() - started)));
    }
  }
  const js = <T>(script: string, ...args: unknown[]): Promise<T> => driver().executeScript<T>(script, ...args);

  async function enterPanel(): Promise<WebView> {
    const v = new WebView();
    await v.switchToFrame(20_000);
    await driver().wait(until.elementLocated(By.css('.ledger')), 20_000);
    view = v;
    return v;
  }
  async function leavePanel(): Promise<void> {
    if (view) await view.switchBack();
  }
  const panel = (): WebView => {
    assert.ok(view, 'panel entered');
    return view;
  };
  const css = (sel: string) => panel().findWebElement(By.css(sel));
  const cssAll = (sel: string) => panel().findWebElements(By.css(sel));
  const cls = async (el: WebElement): Promise<string> => (await el.getAttribute('class')) ?? '';

  async function zoom(command: string, times: number): Promise<void> {
    await leavePanel();
    for (let i = 0; i < times; i++) {
      await new Workbench().executeCommand(command);
      await sleep(250);
    }
    await sleep(SETTLE);
    await enterPanel();
  }

  suiteSetup(async () => {
    assert.ok(process.env.BW_DEMO_PATH, 'run through scripts/demo/run-dispatch-layout-demo.js');
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    // window.moveTo/resizeTo and WebDriver's manage().window().setRect()/maximize() all confirmed to have NO effect
    // on an extest-launched VS Code window (bw-jgbf close reason has the numbers; same root cause as the already-known
    // maximize() failure, bw-jkgc: VS Code's Electron does not implement Browser.getWindowForTarget). The first window
    // extest opens is not maximized whatever window.newWindowDimensions says (1455x907 on a 1080p screen, bw-jkgc) --
    // the panel then falls under the width where the epic column and Graph are drawn (bw-wnbc) and every step measures
    // an empty panel, so with BW_DEMO_SCREEN set the window is moved and resized to fill the chosen monitor via a
    // native Win32 call (scripts/demo/screen-helper.js, moveWindowToRect); with nothing set the window is left where
    // it opens, same as before this bead (the old moveTo/resizeTo call did nothing, so removing it changes nothing).
    let targetRect: { physical: { x: number; y: number; width: number; height: number }; dip: { x: number; y: number; width: number; height: number }; scale: number } | undefined;
    if (process.env.BW_DEMO_SCREEN_RECT) {
      targetRect = JSON.parse(process.env.BW_DEMO_SCREEN_RECT);
      assert.ok(process.env.BW_DEMO_STORAGE, 'BW_DEMO_SCREEN_RECT requires BW_DEMO_STORAGE (run through run-extest.js or run-dispatch-layout-demo.js)');
      const moved = moveWindowToRect(process.env.BW_DEMO_STORAGE, targetRect!.physical);
      assert.ok(moved.ok, `moveWindowToRect failed to find/move the window: ${JSON.stringify(moved)}`);
    }
    await sleep(2000);
    await sleep(LONG_SETTLE);
    await new Workbench().executeCommand('Notifications: Clear All');
    const rect = await js<Record<string, number>>('return { outerWidth: window.outerWidth, outerHeight: window.outerHeight, innerWidth: window.innerWidth, innerHeight: window.innerHeight, devicePixelRatio: window.devicePixelRatio, screenWidth: screen.width, screenHeight: screen.height, screenX: window.screenX, screenY: window.screenY };');
    const png = Buffer.from(await driver().takeScreenshot(), 'base64');
    windowInfo = { windowRect: rect, screenshotWidth: png.readUInt32BE(16), screenshotHeight: png.readUInt32BE(20), ...(targetRect ? { targetRect } : {}) };
    fs.writeFileSync(path.join(OUT, 'window.json'), JSON.stringify(windowInfo, null, 2));
  });

  suiteTeardown(async () => {
    try {
      await leavePanel();
    } catch {
      // window already gone
    }
    if (current) current.endFrame = frameNo;
    // captions.json: what scripts/demo/recorder.js turns into the subtitle track and recording.srt (the runner deletes it after)
    fs.writeFileSync(path.join(OUT, 'captions.json'), JSON.stringify({ steps: steps.map((s) => ({ text: s.claim, startFrame: s.startFrame, endFrame: s.endFrame, ...stepVerdict(s) })) }, null, 2));
    const failed = steps.flatMap((s) => s.checks.filter((c) => !c.ok && !c.known).map((c) => `${s.key}: ${c.what}${c.detail ? ` (${c.detail})` : ''}`));
    fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ window: windowInfo, steps, failed }, null, 2));
    const lines = [
      '# Demo: the roomier Dispatch panel and its 7-state bar, from the user point of view',
      '',
      `Generated by \`npm run demo:dispatch-layout\` on ${new Date().toISOString().slice(0, 10)} against a freshly seeded \`bw-demo\` (complex scenario, epics staged with long titles and mixed priorities; [docs/testing.md](../../testing.md)), in a real VS Code window. Recording: [recording.mp4](recording.mp4).`,
      '',
      '> **Watch it in VLC.** Open `recording.mp4` in [VLC](https://www.videolan.org/): the captions (what to validate at each step, and its check result) are a subtitle track in the file, and the same text sits next to it as `recording.srt`, which VLC loads on its own, so they show from the start. Switch them off and on with **Subtitle > Sub Track** (*Disable*, then a track) or press **V** to cycle the subtitle tracks. Players that ignore both can read `recording.srt` as text. See [docs/testing.md](../../testing.md#demo-recordings-and-their-captions).',
      '',
      'Each step lists what the epic (bw-reme) says should be true and whether the live window showed it (**ok** / **FAIL**). A FAIL is a real defect, not a demo error; it is filed as its own bead.',
      '',
      '> **How steps were driven:** clicks, hovers and the Go to bead picker are real input. One substitution: "narrower window" is the workbench zoom (the recording must stay at one native resolution; recording.mp4 is 3840x2100, the window own size). A FAIL marked KNOWN DEFECT is already filed as a bead and does not fail the run.',
      '',
    ];
    for (const s of steps) {
      lines.push(`## ${s.title}`, '', s.body, '');
      for (const c of s.checks) lines.push(`- **${c.ok ? 'ok' : c.known ? 'KNOWN DEFECT ' + c.known : 'FAIL'}** ${c.what}${c.detail ? ` -- ${c.detail}` : ''}`);
      if (s.checks.length) lines.push('');
      for (const f of s.shots) lines.push(`![${s.title}](${f})`, '');
    }
    lines.push('## Summary', '', failed.length === 0 ? 'Every check held in the live window, except the known defects listed above (each filed as its own bead).' : `${failed.length} check(s) FAILED in the live window:`, '');
    for (const f of failed) lines.push(`- ${f}`);
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n') + '\n');
    if (failed.length) {
      console.log(`DEMO CHECKS FAILED:\n${failed.map((f) => `  - ${f}`).join('\n')}`);
      throw new Error(`${failed.length} check(s) FAILED in the live window:\n  - ${failed.join('\n  - ')}`);
    }
  });

  test('walkthrough', async function () {
    // 1 -- opens on Graph
    begin('opens-on-graph', 'Open the Dispatch panel: it opens on Graph', 'Run **Beadweaver: Open Dispatch**. The centre of the panel is the Graph (bw-reme.1: Graph first and default), not the Beads list.');
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    await enterPanel();
    // The panel opens on Now (bw-vkgh.2) and has one tab bar (bw-rdad): open the Graph tab.
    const tabs = await cssAll('[role="tab"]');
    const labels = await Promise.all(tabs.map((b) => b.getText()));
    check(labels.join('|').replace(/\s+/g, ' ') === 'Now|Graph|Dependencies|Focus|Matrix|Beads', 'the tab bar reads Now, Graph, Dependencies, Focus, Matrix, Beads', labels.join('|'));
    await (await css('[role="tab"][data-tab="graph"]')).click();
    await sleep(LONG_SETTLE);
    check((await (await css('[role="tab"][data-tab="graph"]')).getAttribute('aria-selected')) === 'true', 'Graph is the selected tab');
    check((await cssAll('.card')).length > 0, 'the graph shows bead cards');
    // bw-pdhb (superseding bw-reme.11): the Graph starts at the left margin, at 1x (13 px card titles) in a box 1040 px or
    // wider, else shrunk to the box's width.
    await sleep(1000);
    const fill = await js<{ box: number; left: number; right: number; scale: number; font: number } | null>(
      "const vp = document.querySelector('.tree-viewport'); const sf = document.querySelector('.canvas-surface'); const t = document.querySelector('.card .ctitle'); if (!vp || !sf || !t) return null; const b = vp.getBoundingClientRect(); const r = sf.getBoundingClientRect(); const m = new DOMMatrixReadOnly(getComputedStyle(sf).transform); return { box: b.width, left: r.left - b.left, right: b.right - r.right, scale: m.a, font: parseFloat(getComputedStyle(t).fontSize) };",
    );
    check(fill !== null, 'the graph box, its canvas and a card title are measurable');
    if (fill) {
      const detail = JSON.stringify(fill);
      check(fill.left <= 12, 'the Graph content starts at the left margin of its box, not centred', detail, 'bw-pdhb');
      if (fill.box >= 1040) {
        check(fill.scale === 1 && fill.font * fill.scale === 13, 'card text is 13 px on screen (computed font size x camera scale) in a box 1040 px or wider: 1x, as in Dependencies and Focus', detail, 'bw-pdhb');
      } else {
        check(fill.right <= 12, 'in a narrow box the Graph shrinks to its width: no margin over 12 px on the right', detail, 'bw-pdhb');
      }
    }
    await shot('opens-on-graph');
    await hold(2.5);

    // 2 -- the 7-state bar with labels
    begin('state-bar', 'The 7-state bar at the top, labelled', 'The one proportional bar replaces the old ledger chips: seven state groups in order, each segment as wide as its count, each led by its icon and count with the state word beside it while there is room.');
    const bar = await css('.ledger .state-bar');
    const segs = await cssAll('.ledger .state-bar .seg');
    check(segs.length >= 2, 'the bar draws a segment per non-empty state group', `${segs.length} segments`);
    const labelled = (await cls(bar)).includes('labelled');
    check(labelled, 'with room, the bar is in labelled mode');
    const words = await Promise.all((await cssAll('.ledger .state-bar .seg .word')).map(async (w) => (await w.getText()).trim()));
    check(words.length > 0 && words.every((w) => w.length > 0), 'every segment shows its state word', words.join(', '));
    check((await cssAll('.ledger .chip, .ledger .legend-chip')).length === 0, 'the old ledger chips are gone');
    await shot('state-bar-labelled');
    await hold(2.5);

    // 3 -- narrower: labels move to hover
    begin('narrow', 'A narrower window: the labels move to hover', 'With less room the state words move to mouseover; the segment colour, position, icon and count stay (bw-reme.3). Here the window is made narrower with the workbench zoom.');
    let zoomed = 0;
    for (; zoomed < 10; zoomed++) {
      if (!(await cls(await css('.ledger .state-bar'))).includes('labelled')) break;
      await zoom('View: Zoom In', 1);
    }
    const barNarrow = await css('.ledger .state-bar');
    check(!(await cls(barNarrow)).includes('labelled'), 'the bar leaves labelled mode when it runs out of room', `after ${zoomed} zoom step(s)`);
    const wordVisible = await js<boolean[]>(
      "return Array.from(document.querySelectorAll('.ledger .state-bar .seg .word')).map(w => w.getBoundingClientRect().width > 0 && getComputedStyle(w).display !== 'none' && getComputedStyle(w).visibility !== 'hidden');",
    );
    check(wordVisible.every((v) => !v), 'no state word is drawn inline any more', JSON.stringify(wordVisible));
    await sleep(1500);
    const narrowCards = (await cssAll('.card')).length;
    const diag = await js<string>("const c = document.querySelector('.canvas, .graph-canvas, .graph'); const r = c ? c.getBoundingClientRect() : null; return JSON.stringify({ vw: window.innerWidth, lanes: document.querySelectorAll('.lane').length, cards: document.querySelectorAll('.card').length, canvas: r ? [Math.round(r.width), Math.round(r.height)] : null });");
    check(narrowCards > 0, 'the graph still draws its bead cards at this width', narrowCards + ' cards; ' + diag, 'bw-wnbc');
    const fit = await cssAll('.graph-head .fit');
    if (fit.length) { await fit[0].click(); await sleep(1500); }
    const afterFit = (await cssAll('.card')).length;
    check(afterFit > 0, 'after Fit the graph draws cards', afterFit + ' cards', 'bw-wnbc');
    const firstSeg = (await cssAll('.ledger .state-bar .seg'))[0];
    const hoverTitle = (await firstSeg.getAttribute('title')) ?? '';
    check(/\d+ .+: click to (un)?spotlight/.test(hoverTitle), 'a segment carries its count and state word as hover text', hoverTitle);
    check((await cssAll('.ledger .state-bar .seg .codicon')).length === (await cssAll('.ledger .state-bar .seg')).length, 'the icons stay on every segment');
    await driver().actions().move({ origin: firstSeg }).perform();
    await sleep(1500);
    await shot('narrow-labels-on-hover');
    await hold(2.5);

    // 4 -- click a segment: spotlight its group
    begin('spotlight', 'Click a segment: spotlight its group', 'Clicking a segment pins its state group: that segment is marked pressed, the other segments dim, and only the beads in that group stay lit on the graph.');
    const target = (await cssAll('.ledger .state-bar .seg.grp-blocked')).concat(await cssAll('.ledger .state-bar .seg.grp-ready'))[0] ?? (await cssAll('.ledger .state-bar .seg'))[0];
    const group = ((await cls(target)).match(/grp-(\w+)/) ?? [])[1] ?? '';
    await target.click();
    await sleep(SETTLE);
    const pinnedSeg = await css(`.ledger .state-bar .seg.grp-${group}`);
    check((await pinnedSeg.getAttribute('aria-pressed')) === 'true', `the ${group} segment is pressed`);
    const dimmedSegs = (await cssAll('.ledger .state-bar .seg.dimmed')).length;
    check(dimmedSegs >= 1, 'the other segments dim while the group is pinned', dimmedSegs + ' dimmed');
    // bw-hxxz: the count-chip only renders with `beadweaver.pools` configured, so move to the always-present Sling button instead.
    await driver().actions().move({ origin: await css('.ledger .sling') }).perform();
    await shot('segment-spotlight');
    await hold(2.5);
    const clear = await cssAll('.ledger .clear-spotlight');
    if (clear.length) await clear[0].click();
    await sleep(SETTLE);
    await zoom('View: Reset Zoom', 1);

    // 5 -- epic list at 400 px
    begin('epic-list', 'No epic column: the centre takes the full width', 'Epics show only as graph lanes and groups (bw-qsau). There is no epic column, splitter or narrow-width dropdown, and the centre fills the panel.');
    const parts = await js<number>("return document.querySelectorAll('.epic-col, .col-splitter, .epic-select, .epic-list').length;");
    check(parts === 0, 'no epic column, splitter or dropdown is drawn', `${parts} found`);
    const gridCols = await js<string>("return getComputedStyle(document.querySelector('.cols')).gridTemplateColumns;");
    check(gridCols.trim().split(/\s+/).length === 1, 'the grid has one column: the centre', gridCols);
    const widths = await js<{ cols: number; centre: number }>("return { cols: document.querySelector('.cols').getBoundingClientRect().width, centre: document.querySelector('.centre').getBoundingClientRect().width };");
    check(Math.abs(widths.cols - widths.centre) <= 1, 'the centre takes the full width of the panel', `${Math.round(widths.centre)} of ${Math.round(widths.cols)} px`);
    await shot('no-epic-column');
    await hold(2.5);

    // 6 -- Go to bead
    begin('go-to-bead', 'The magnifying glass: Go to bead', 'The search button in the ledger row opens the Go to bead picker (Ctrl+Alt+B) over the panel.');
    const goTo = await css('.ledger .go-to-bead');
    check((await goTo.findElements(By.css('.codicon-search'))).length === 1, 'the button is a magnifying glass');
    // bw-reme.10: a bead id on the clipboard is offered first. The id is one the panel is showing; it goes on the system
    // clipboard (clip.exe) before the picker opens, as if the user had just copied it from a chat or a commit message.
    const clipId = await js<string | null>("const c = document.querySelector('.card[data-id]'); return c ? c.getAttribute('data-id') : null;");
    if (clipId) {
      spawnSync('clip', { input: clipId, windowsHide: true });
    }
    const clipNow = () => spawnSync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard'], { encoding: 'utf8', windowsHide: true }).stdout?.trim();
    const clipBefore = clipNow();
    await goTo.click();
    await leavePanel();
    const clipAfter = clipNow();
    // The picker reads the clipboard once, as it opens: say what was on it, so a failure below is told apart from a missing copy.
    check(clipBefore === clipId && clipAfter === clipId, 'the bead id is on the system clipboard when the picker opens', `before "${clipBefore}", after "${clipAfter}", wanted "${clipId}"`);
    let picker: InputBox | undefined;
    try {
      picker = await InputBox.create(10_000);
    } catch {
      picker = undefined;
    }
    check(picker !== undefined, 'a quick pick opens to choose a bead');
    if (picker && clipId) {
      await sleep(1000);
      const first = (await picker.getQuickPicks())[0];
      const firstText = first ? await first.getText() : '';
      check(firstText.includes('From clipboard: ' + clipId), 'the id on the clipboard is the first entry', firstText.slice(0, 80));
      await shot('go-to-bead-picker');
      await hold(2);
      await picker.sendKeys(Key.ARROW_DOWN);
      await sleep(600);
      await shot('go-to-bead-clipboard-down');
      await hold(2);
      await picker.sendKeys(Key.ENTER);
    } else if (picker) {
      await picker.setText('Honorific');
      await sleep(1500);
      await shot('go-to-bead-picker');
      await hold(2);
      await picker.cancel();
    }
    await sleep(SETTLE);
    await enterPanel();

    // 9 -- Beads list
    begin('beads-list', 'The Beads list with wrapped titles', 'Switch the centre to Beads: the flat list gives each bead its full, wrapped title rather than a clipped one (shown here with the workbench zoomed in so the centre column is narrow enough for the long titles to wrap).');
    await zoom('View: Zoom In', 3);
    await (await css('[role="tab"][data-tab="list"]')).click();
    await sleep(LONG_SETTLE);
    const beadRows = await cssAll('.beads .row');
    check(beadRows.length > 0, 'the Beads list shows rows', `${beadRows.length}`);
    const beadTitles = await js<{ total: number; wrapped: number; clipped: number }>(
      `const t = Array.from(document.querySelectorAll('.beads .row .title'));
       const lh = e => parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize) * 1.3;
       return { total: t.length, wrapped: t.filter(e => e.getBoundingClientRect().height > lh(e) * 1.5).length, clipped: t.filter(e => e.scrollWidth > e.clientWidth + 1 || getComputedStyle(e).textOverflow === 'ellipsis').length };`,
    );
    // bw-qsau: the centre now takes the full width, so titles wrap only when the zoom narrows it enough; what must hold is that none is cut off.
    check(beadTitles.total > 0 && beadTitles.clipped === 0, 'no bead title is cut off (long ones wrap when the width needs it)', JSON.stringify(beadTitles));
    await shot('beads-list');
    await hold(2.5);
    await (await css('[role="tab"][data-tab="graph"]')).click();
    await sleep(SETTLE);
    await zoom('View: Reset Zoom', 1);
    await leavePanel();

    // 10 -- sidebar strip
    begin('strip', 'The sidebar strip shows the same bar', 'Open the Beadweaver activity-bar view: its Dispatch strip carries the same 7-state bar (same segments, same counts) as the panel, above the running/need-you/ready line and the Sling button.');
    const panelCounts = await (async () => {
      await enterPanel();
      const c = await Promise.all((await cssAll('.ledger .state-bar .seg')).map((s) => s.getAttribute('aria-label')));
      await leavePanel();
      return c;
    })();
    const control = await new ActivityBar().getViewControl('Beadweaver');
    check(control !== undefined, 'the Beadweaver activity-bar icon exists');
    if (control) {
      await control.openView();
      await sleep(LONG_SETTLE);
      // The strip is a webview view in the sidebar, in its own iframe.
      const frames = await driver().findElements(By.css('iframe.webview'));
      let stripCounts: Array<string | null> = [];
      for (const f of frames) {
        try {
          await driver().switchTo().frame(f);
          const inner = await driver().findElements(By.css('iframe'));
          if (inner.length) await driver().switchTo().frame(inner[0]);
          const segs = await driver().findElements(By.css('.strip-page .state-bar .seg'));
          if (segs.length) {
            stripCounts = await Promise.all(segs.map((s) => s.getAttribute('aria-label')));
            await driver().switchTo().defaultContent();
            break;
          }
        } catch {
          // not the strip frame
        }
        await driver().switchTo().defaultContent();
      }
      check(stripCounts.length > 0, 'the strip draws a state bar', `${stripCounts.length} segments`);
      check(JSON.stringify(stripCounts) === JSON.stringify(panelCounts), 'the strip bar has the same segments and counts as the panel bar', `strip ${JSON.stringify(stripCounts)} vs panel ${JSON.stringify(panelCounts)}`);
      await shot('sidebar-strip');
      await hold(3);
    }
  });
});
