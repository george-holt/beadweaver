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
  'epic-list': 'Reqs 2-5: the epic column is 400 px; epic titles wrap; each row shows its priority (P1, P2), not a rank number, and a mini 7-state bar; the list is grouped under priority headers.',
  drag: 'Req 6: a grip of dots inside the epic row, at its left edge, drags an epic; a drop indicator shows the priority group it would land in; dropping there sets that priority.',
  splitter: 'Req 2: the epic column has a resizable splitter, visible at rest as a line with a grip mark (stronger on hover and drag).',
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
      '> **How steps were driven:** clicks, hovers, the epic drag, the splitter drag and the Go to bead picker are real input. One substitution: "narrower window" is the workbench zoom (the recording must stay at one native resolution; recording.mp4 is 3840x2100, the window own size). A FAIL marked KNOWN DEFECT is already filed as a bead and does not fail the run.',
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
    const views = await cssAll('.views button');
    const labels = await Promise.all(views.map((b) => b.getText()));
    check(labels.join('|').replace(/\s+/g, ' ') === 'Graph|Beads', 'the centre switch reads Graph then Beads', labels.join('|'));
    check((await views[0].getAttribute('aria-pressed')) === 'true', 'Graph is the pressed (default) centre');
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
    begin('epic-list', 'The epic list at 400 px', 'The left column is 400 px wide by default. Epic titles wrap instead of being cut off, each epic shows its priority (P0-P4) instead of a rank number, carries a mini 7-state bar on its second line, and the list is grouped under priority headers.');
    const colW = await js<number>("return document.querySelector('.epic-list').getBoundingClientRect().width;");
    check(Math.abs(colW - 400) <= 40, 'the epic column is about 400 px wide', `${Math.round(colW)} px (includes padding/scrollbar)`);
    const gridCols = await js<string>("return getComputedStyle(document.querySelector('.cols')).gridTemplateColumns;");
    check(/^400px/.test(gridCols), 'the grid column is 400 px', gridCols);
    const wrapped = await js<{ wrapped: number; total: number }>(
      `const t = Array.from(document.querySelectorAll('.epic-row .title'));
       const w = t.filter(e => { const lh = parseFloat(getComputedStyle(e).lineHeight) || (parseFloat(getComputedStyle(e).fontSize) * 1.3); return e.getBoundingClientRect().height > lh * 1.5; }).length;
       return { wrapped: w, total: t.length };`,
    );
    check(wrapped.wrapped >= 1, 'long epic titles wrap onto more than one line', JSON.stringify(wrapped));
    const clipped = await js<number>("return Array.from(document.querySelectorAll('.epic-row .title')).filter(e => e.scrollWidth > e.clientWidth + 1).length;");
    check(clipped === 0, 'no epic title is cut off horizontally', `${clipped} clipped`);
    const prios = await Promise.all((await cssAll('.epic-row .epic-prio')).map((p) => p.getText()));
    check(prios.length > 0 && prios.every((p) => /^P\d$/.test(p.trim())), 'every epic shows its priority', prios.join(' '));
    check((await cssAll('.epic-row .rank')).length === 0, 'no rank number on the epic rows');
    const rows = (await cssAll('.epic-row')).length;
    const minis = (await cssAll('.epic-row .state-bar.mini')).length;
    check(rows > 0 && minis === rows, 'every epic row has its mini state bar', `${minis} bars / ${rows} rows`);
    const miniSegs = (await cssAll('.epic-row .state-bar.mini .seg')).length;
    const miniWidth = await js<number>("const b = document.querySelector('.epic-row .state-bar.mini'); return b ? b.getBoundingClientRect().width : 0;");
    check(miniSegs > 0 && miniWidth > 20, 'the mini bars draw segments', `${miniSegs} segments, first bar ${Math.round(miniWidth)} px wide`);
    const heads = await Promise.all((await cssAll('.epic-group-head')).map((h) => h.getText()));
    check(heads.length >= 2 && heads.every((h) => /^P\d/.test(h.trim())), 'epics sit under priority group headers', heads.map((h) => h.replace(/\s+/g, ' ')).join(' | '));
    await js("document.querySelector('.epic-list').scrollIntoView({ block: 'start' });");
    await shot('epic-list-400px');
    await hold(2.5);

    // 6 -- drag an epic by its handle to another priority group
    begin('drag', 'Drag an epic by its handle to another priority group', 'Each epic row has a drag grip of dots drawn inside the row at its left edge, as part of the card. Dragging it highlights the priority group it would land in (the drop indicator); dropping it there changes that epic\'s priority (bw-reme.6).');
    const handles = await cssAll('.epic-row .handle');
    check(handles.length > 0, 'each epic row has a drag handle', `${handles.length}`);
    // bw-reme.8: the grip is part of the card -- its box lies wholly inside its row's border box, on the left.
    const grip = await js<{ inside: boolean; left: boolean; hangs: number }>(
      "const h = document.querySelector('.epic-row .handle'); const r = h && h.closest('.epic-row'); if (!h || !r) return { inside: false, left: false, hangs: -1 }; const a = h.getBoundingClientRect(), b = r.getBoundingClientRect(); const hangs = Math.max(0, b.left - a.left, a.right - b.right, b.top - a.top, a.bottom - b.bottom); return { inside: hangs <= 0.5, left: a.left - b.left < (b.right - b.left) / 4, hangs };",
    );
    check(grip.inside && grip.left, 'the drag grip lies inside its epic row border box, on the left edge (not hanging off it)', `hangs outside by ${grip.hangs}px`);
    const dragged = ((await handles[0].getAttribute('aria-label')) ?? '').match(/Move (\S+)/)?.[1] ?? '';
    const startHeads = await js<string[]>("return Array.from(document.querySelectorAll('.epic-group-head')).map(h => h.textContent.replace(/\\s+/g,' ').trim());");
    const startPrio = await js<string>(`const r = Array.from(document.querySelectorAll('.epic-row')).find(r => r.querySelector('.handle').getAttribute('aria-label').startsWith('Move ${dragged} ')); return r ? r.querySelector('.epic-prio').textContent.trim() : '';`);
    const allHeads = await cssAll('.epic-group-head');
    const startIdx = Number(startPrio.replace('P', ''));
    let dest: WebElement | undefined;
    for (const h of allHeads) {
      const t = (await h.getText()).trim();
      if (!t.startsWith(`P${startIdx} `) && !t.startsWith(`P${startIdx}\n`)) dest = dest ?? h;
    }
    check(dest !== undefined, 'there is another priority group to drop into', `${dragged} starts in ${startPrio}; groups ${startHeads.join(' | ')}`);
    const dragMethod: string[] = [];
    if (dest) {
      await handles[0].getRect();
      const a = driver().actions({ async: true });
      await a.move({ origin: handles[0] }).press().move({ origin: handles[0], x: 5, y: 10 }).move({ origin: dest }).move({ origin: dest, x: 3, y: 3 }).perform();
      await sleep(900);
      let indicator = (await cssAll('.epic-group-head.drop-target')).length;
      if (indicator === 0) {
        // Chromedriver pointer input did not start an HTML5 drag inside the webview iframe: say so, fall back to dispatching the drag events a mouse would.
        dragMethod.push('real pointer drag did not start a drag session; fell back to dispatched DragEvents');
        await a.release().perform();
        await js(
          `const h = document.querySelector('.epic-row .handle'); const dt = new DataTransfer();
           const ev = (t, el, y) => el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: el.getBoundingClientRect().left + 20, clientY: y }));
           ev('dragstart', h, h.getBoundingClientRect().top + 5);`,
        );
        await sleep(400);
        await js(
          `const heads = Array.from(document.querySelectorAll('.epic-group-head')); const list = document.querySelector('.epic-list');
           const dt = new DataTransfer(); const target = heads[arguments[0]];
           window.__bwDt = dt;
           list.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: 100, clientY: target.getBoundingClientRect().top + 3 }));`,
          startHeads.findIndex((t) => !t.startsWith(`P${startIdx} `)),
        );
        await sleep(600);
        indicator = (await cssAll('.epic-group-head.drop-target')).length;
      } else {
        dragMethod.push('real pointer drag');
      }
      check(indicator === 1, 'the drop indicator highlights exactly one group while dragging', `${indicator} highlighted; ${dragMethod.join('; ')}`);
      const ind = (await cssAll('.epic-group-head.drop-target'))[0];
      const indText = ind ? (await ind.getText()).replace(/\s+/g, ' ').trim() : '';
      await shot('drag-drop-indicator');
      await hold(2);
      // drop
      if (dragMethod[0] === 'real pointer drag') {
        await driver().actions({ async: true }).release().perform();
      } else {
        await js(
          `const list = document.querySelector('.epic-list'); const dt = window.__bwDt;
           list.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: 100, clientY: document.querySelector('.epic-group-head.drop-target').getBoundingClientRect().top + 3 }));`,
        );
      }
      await sleep(LONG_SETTLE);
      const endPrio = await js<string>(`const r = Array.from(document.querySelectorAll('.epic-row')).find(r => r.querySelector('.handle').getAttribute('aria-label').startsWith('Move ${dragged} ')); return r ? r.querySelector('.epic-prio').textContent.trim() : '(gone)';`);
      check(endPrio !== startPrio && /^P\d$/.test(endPrio), `${dragged} moved to another priority group`, `${startPrio} -> ${endPrio} (indicator showed "${indText}")`);
      await shot('drag-dropped');
      await hold(2);
    }

    // 7 -- splitter wider
    begin('splitter', 'Drag the splitter wider', 'The thin line (with its small grip mark) between the epic column and the graph is a splitter, visible before you touch it. Dragging it right widens the epic column (clamped, and remembered).');
    const split = await css('.col-splitter');
    // bw-reme.9: before any hover or focus, the splitter must paint a visible cue (a line with width, a non-transparent
    // colour, and the grip mark). Move the pointer away first so :hover is off.
    await driver().actions().move({ origin: await css('.epic-list-head'), x: 0, y: 0 }).perform();
    await sleep(SETTLE);
    const rest = await js<{ w: number; bg: string; grip: number; border: string }>(
      "const e = document.querySelector('.col-splitter'); const c = getComputedStyle(e); const a = getComputedStyle(e, '::after'); return { w: e.getBoundingClientRect().width, bg: c.backgroundColor, grip: parseFloat(a.width) || 0, border: a.borderTopWidth };",
    );
    // A 1px CSS border is snapped to whole device pixels, so at 150% it computes to 0.667px: test that it exists, not >= 1.
    const transparent = /rgba?\(\s*\d+,\s*\d+,\s*\d+,\s*0\s*\)$|^transparent$/.test(rest.bg);
    check(rest.w >= 1 && !transparent && rest.grip >= 6 && parseFloat(rest.border) > 0, 'at rest (no hover, no focus) the splitter paints a line and a grip mark', `width ${rest.w}px, background ${rest.bg}, grip ${rest.grip}px with a ${rest.border} border`);
    await shot('splitter-at-rest');
    const before = Number(await split.getAttribute('aria-valuenow'));
    await driver().actions().move({ origin: split }).press().move({ origin: split, x: 60, y: 0 }).move({ origin: split, x: 140, y: 0 }).release().perform();
    await sleep(SETTLE);
    const after = Number(await (await css('.col-splitter')).getAttribute('aria-valuenow'));
    check(after > before + 40, 'the epic column got wider', `${before} px -> ${after} px`);
    const gridAfter = await js<string>("return getComputedStyle(document.querySelector('.cols')).gridTemplateColumns;");
    check(parseFloat(gridAfter) > before + 40, 'the layout follows', gridAfter);
    await shot('splitter-wider');
    await hold(2.5);

    // 8 -- Go to bead
    begin('go-to-bead', 'The magnifying glass: Go to bead', 'The search button in the ledger row opens the Go to bead picker (Ctrl+Alt+B) over the panel.');
    const goTo = await css('.ledger .go-to-bead');
    check((await goTo.findElements(By.css('.codicon-search'))).length === 1, 'the button is a magnifying glass');
    // bw-reme.10: a bead id on the clipboard is offered first. The id is one the panel is showing; it goes on the system
    // clipboard (clip.exe) before the picker opens, as if the user had just copied it from a chat or a commit message.
    const clipId = await js<string | null>("const c = document.querySelector('.card[data-id]'); return c ? c.getAttribute('data-id') : null;");
    if (clipId) {
      spawnSync('clip', { input: clipId, windowsHide: true });
    }
    await goTo.click();
    await leavePanel();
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
    await (await panel().findWebElement(By.xpath(".//div[contains(@class,'views')]//button[normalize-space(text())='Beads']"))).click();
    await sleep(LONG_SETTLE);
    const beadRows = await cssAll('.beads .row');
    check(beadRows.length > 0, 'the Beads list shows rows', `${beadRows.length}`);
    const beadTitles = await js<{ total: number; wrapped: number; clipped: number }>(
      `const t = Array.from(document.querySelectorAll('.beads .row .title'));
       const lh = e => parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize) * 1.3;
       return { total: t.length, wrapped: t.filter(e => e.getBoundingClientRect().height > lh(e) * 1.5).length, clipped: t.filter(e => e.scrollWidth > e.clientWidth + 1 || getComputedStyle(e).textOverflow === 'ellipsis').length };`,
    );
    check(beadTitles.total > 0 && beadTitles.wrapped >= 1 && beadTitles.clipped === 0, 'long bead titles wrap and none is cut off', JSON.stringify(beadTitles));
    await shot('beads-list');
    await hold(2.5);
    await (await panel().findWebElement(By.xpath(".//div[contains(@class,'views')]//button[normalize-space(text())='Graph']"))).click();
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
