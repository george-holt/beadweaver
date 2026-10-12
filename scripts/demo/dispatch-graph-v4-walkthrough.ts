/**
 * The "dispatch graph v4 from the user point of view" demo (bw-vczt.9), driven by
 * scripts/demo/run-dispatch-graph-v4-demo.js via vscode-extension-tester (the same mechanism
 * verify-bead-graph.ts uses) against a real VS Code Extension Development Host window on the
 * complex bw-demo seed. Walks: open the Dispatch panel and read the 7-state bar, spot the
 * act-now cards by weight, spotlight an epic and a state, select a bead and follow its path,
 * right-click a card and use Peek, watch a working card breathe, and see the reduced-motion
 * fallback. Each beat is captured in both Light Modern and Dark Modern. `demo-play1`'s "working"
 * state is faked by writing a Claude Code session file (status busy) under a USERPROFILE the
 * runner redirects for this process only (never the real ~/.claude/sessions) -- see the runner's
 * header comment. Writes docs/demos/dispatch-graph-v4/ (screenshots, walkthrough.md, recording.mp4).
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, WebView, WebElement, By, Key, InputBox, until } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/dispatch-graph-v4');
const SETTLE = 1200;
const LONG_SETTLE = 3500;
/** demo-eng4: Honorific rules, labelled dispatch-needs-input in the complex seed -- an attn-act "Needs you" card. */
const ACT_EPIC = 'demo-eng';
const ACT_CARD = 'demo-eng4';
/** Faked busy in the runner (dispatch-running label + claude_session_id metadata + a sandboxed session file). */
const BREATHING_CARD = 'demo-play1';

interface Beat {
  key: string;
  title: string;
  body: string;
  light: string[];
  dark: string[];
}
const beats: Beat[] = [];
// Presentation order in the walkthrough follows the bead's description, independent of execution order
// (breathe/reduced-motion run before path/peek, so nothing is selected to fight their own camera pan).
const PRESENTATION_ORDER = ['panel', 'weight', 'spotlight', 'path', 'peek', 'breathe', 'reduced-motion'];

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function ensureDirs(): void {
  fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
}

suite('Dispatch graph v4 from the user point of view (bw-vczt.9)', function () {
  this.timeout(20 * 60_000);
  let view: WebView;
  const driver = () => VSBrowser.instance.driver;

  const byText = (tag: string, text: string) => By.xpath(`.//${tag}[normalize-space(text())=${JSON.stringify(text)}]`);
  const graphTab = async () => driver().wait(until.elementLocated(byText('button', 'Graph')), 20_000);
  const fitButton = async () => view.findWebElement(By.css('.graph-head .fit'));

  async function openGraphInWebview(): Promise<void> {
    view = new WebView();
    await view.switchToFrame(20_000);
    await (await graphTab()).click();
    await driver().wait(until.elementLocated(By.css('.card')), 20_000);
    await (await fitButton()).click();
    await sleep(SETTLE);
  }

  /** VS Code injects `vscode-${light|dark|high-contrast}` onto a webview's own content body (dispatch.css already
   * keys off exactly this class, e.g. `.vscode-dark .attn-act`), so checking it here, inside the graph webview
   * itself, is a real assertion on the surface this demo screenshots -- not a guess, and not a check of the outer
   * workbench document, whose body carries no such class. */
  async function assertTheme(key: 'light' | 'dark'): Promise<void> {
    const expected = `vscode-${key}`;
    const classes = await driver().executeScript<string>('return document.body.className;');
    assert.ok(classes.includes(expected), `expected the graph webview body to carry "${expected}" after switching theme, got "${classes}"`);
  }

  async function setTheme(name: string, key: 'light' | 'dark'): Promise<void> {
    await view.switchBack();
    await new Workbench().executeCommand('Preferences: Color Theme');
    const input = await InputBox.create();
    await input.setText(name);
    await input.confirm();
    await sleep(LONG_SETTLE);
    await openGraphInWebview();
    await assertTheme(key);
  }

  let currentPassKey: 'light' | 'dark' = 'light';
  async function shot(name: string): Promise<string> {
    await sleep(600);
    const img = await driver().takeScreenshot();
    const file = `screenshots/${name}-${currentPassKey}.png`;
    fs.writeFileSync(path.join(OUT, file), Buffer.from(img, 'base64'));
    return file;
  }

  /** Records `seconds` of takeScreenshot() frames into OUT/frames, at roughly `fps`. Frame numbering continues across calls. */
  let frameNo = 0;
  async function recordFor(seconds: number, fps = 2): Promise<void> {
    const everyMs = 1000 / fps;
    const until = Date.now() + seconds * 1000;
    while (Date.now() < until) {
      const started = Date.now();
      try {
        const img = await driver().takeScreenshot();
        fs.writeFileSync(path.join(OUT, 'frames', `${String(frameNo++).padStart(5, '0')}.png`), Buffer.from(img, 'base64'));
      } catch {
        // a frame missed mid-transition is fine
      }
      await sleep(Math.max(0, everyMs - (Date.now() - started)));
    }
  }

  /**
   * Scrolls the page (bw-gptn: the graph box is as tall as its content, and `.page-scroll` scrolls it
   * natively, no longer by a CSS pan transform) so the card with this id is centred on screen. Re-finds the
   * card element rather than taking a reference up front -- a card a spotlight click just dimmed has had
   * its lane re-rendered, and a detached element's scrollIntoView is silently a no-op.
   */
  async function scrollCardIntoView(id: string): Promise<void> {
    await driver().executeScript("arguments[0].scrollIntoView({ block: 'center', inline: 'center' })", await findCard(id));
    await sleep(500);
  }

  /**
   * The dispatch graph lives in a sandboxed vscode-webview:// iframe, which Chromium isolates into its own
   * renderer target; emulating media only on the top page target leaves that target's own
   * `@media (prefers-reduced-motion)` unchanged. So this attaches to every target (flattened, giving each its
   * own CDP session) and emulates on all of them, not only the one `createCDPConnection` auto-attaches to.
   */
  async function setReducedMotion(reduce: boolean): Promise<void> {
    const cdp = await driver().createCDPConnection('page');
    const raw = cdp as unknown as { sessionId: string | null; send: (method: string, params?: Record<string, unknown>) => Promise<{ result?: Record<string, unknown> }> };
    const params = { media: 'screen', features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] };
    await raw.send('Emulation.setEmulatedMedia', params);
    const targetsResult = await raw.send('Target.getTargets', {});
    const infos = (targetsResult.result?.targetInfos as Array<{ targetId: string; type: string }>) ?? [];
    const original = raw.sessionId;
    for (const t of infos) {
      if (!['page', 'iframe', 'webview'].includes(t.type)) continue;
      try {
        const attach = await raw.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
        const sessionId = attach.result?.sessionId as string | undefined;
        if (!sessionId) continue;
        raw.sessionId = sessionId;
        await raw.send('Emulation.setEmulatedMedia', params);
      } catch {
        // not every target accepts Emulation (e.g. a worker, or one that closed mid-enumeration)
      } finally {
        raw.sessionId = original;
      }
    }
  }

  const findCard = async (id: string): Promise<WebElement> => {
    for (const c of await view.findWebElements(By.css('.card'))) {
      if ((await c.getAttribute('data-id')) === id) return c;
    }
    throw new Error(`no .card with data-id="${id}"`);
  };
  const scriptedClick = async (el: WebElement): Promise<void> => driver().executeScript('arguments[0].click()', el);
  const escape = async (): Promise<void> => driver().actions().sendKeys(Key.ESCAPE).perform();

  const chip = (group: string) => view.findWebElement(By.css(`.state-bar button.seg.grp-${group}`));
  const clearSpotlight = async (): Promise<void> => {
    const clear = await view.findWebElements(By.css('.ledger .clear-spotlight'));
    if (clear.length > 0) await clear[0].click();
    await sleep(SETTLE);
  };
  // Rendered with the command's category prefix (e.g. "Beadweaver: Peek"), not the bare verb.
  const menuItem = (label: string) => driver().wait(until.elementLocated(By.xpath(`.//span[contains(@class,'action-label') and contains(normalize-space(text()), ${JSON.stringify(label)})]`)), 10_000);

  suiteSetup(async () => {
    assert.ok(process.env.BW_DEMO_PATH, 'run through scripts/demo/run-dispatch-graph-v4-demo.js');
    ensureDirs();
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    await new Workbench().executeCommand('Notifications: Clear All');
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    await openGraphInWebview();
  });

  suiteTeardown(async () => {
    if (!view) return;
    await view.switchBack();
  });

  // --- one beat per listed step; each returns the screenshot(s) it took this pass ---

  async function beatPanelAndChips(): Promise<string[]> {
    await clearSpotlight();
    await (await fitButton()).click();
    await sleep(SETTLE);
    const segs = await view.findWebElements(By.css('.state-bar .seg'));
    assert.ok(segs.length >= 1, `the ledger shows the state bar's segments, found ${segs.length}`);
    return [await shot('01-panel-and-legend')];
  }

  async function beatActNowWeight(): Promise<string[]> {
    await scrollCardIntoView(ACT_CARD);
    const card = await findCard(ACT_CARD);
    assert.ok((await card.getAttribute('class'))?.includes('attn-act'), `${ACT_CARD} is an attn-act card`);
    await scriptedClick(card);
    await sleep(SETTLE);
    await escape(); // close the Peek a click also opens, so this shot reads as "styling", not "Peek"
    await sleep(SETTLE);
    return [await shot('02-act-now-weight')];
  }

  async function beatSpotlight(): Promise<string[]> {
    await clearSpotlight();
    await scrollCardIntoView(ACT_CARD); // so the chip's effect is visible on a card that is actually lit by it
    await (await chip('you')).click();
    await sleep(SETTLE);
    const s1 = await shot('03-spotlight-state');
    const epicButton = await view.findWebElement(By.xpath(`.//div[@class='epic-list']//button[contains(@class,'epic ') and contains(., '${ACT_EPIC}')]`));
    await epicButton.click();
    await sleep(SETTLE);
    const s2 = await shot('03-spotlight-epic-and-state');
    await clearSpotlight();
    return [s1, s2];
  }

  async function beatSelectAndPath(): Promise<string[]> {
    await clearSpotlight();
    await (await fitButton()).click();
    await sleep(SETTLE);
    const blocked = await view.findWebElement(By.css('.card.grp-blocked'));
    await driver().executeScript("arguments[0].scrollIntoView({ block: 'center', inline: 'center' })", blocked);
    await sleep(500);
    await scriptedClick(blocked);
    await sleep(SETTLE);
    await escape();
    await sleep(SETTLE);
    return [await shot('04-select-and-path')];
  }

  async function beatRightClickPeek(): Promise<string[]> {
    // A real (non-scripted) Selenium action computes on-screen coordinates, so ACT_CARD must actually be on
    // screen first -- the graph box can be taller than the window (bw-gptn).
    await scrollCardIntoView(ACT_CARD);
    await scriptedClick(await findCard(ACT_CARD));
    await sleep(SETTLE);
    await escape(); // close the Peek a left click also opens
    await sleep(400);
    const card = await findCard(ACT_CARD); // re-fetch: selection re-renders the card element
    await driver().actions().contextClick(card).perform();
    await sleep(SETTLE);
    await view.switchBack();
    const menus = await driver().wait(until.elementsLocated(By.css('.monaco-menu, [role="menu"]')), 10_000, 'right-click opens a menu in the outer workbench document');
    assert.ok(menus.length > 0);
    await sleep(500);
    const s1 = `screenshots/05-right-click-menu-${currentPassKey}.png`;
    fs.writeFileSync(path.join(OUT, s1), Buffer.from(await driver().takeScreenshot(), 'base64'));
    await (await menuItem('Peek')).click();
    await sleep(SETTLE);
    view = new WebView();
    await view.switchToFrame(20_000);
    const peek = await driver().wait(until.elementLocated(By.css('div.peek[role="dialog"]')), 10_000);
    assert.ok(peek, 'Peek opened from the context menu');
    const s2 = await shot('05-peek-open');
    await escape();
    await sleep(SETTLE);
    return [s1, s2];
  }

  async function beatBreathe(): Promise<string[]> {
    await clearSpotlight();
    await (await fitButton()).click();
    await sleep(SETTLE);
    const card = await findCard(BREATHING_CARD);
    const cls = await card.getAttribute('class');
    assert.ok(cls?.includes('state-in-session'), `${BREATHING_CARD} is in-session (the runner staged it busy): class="${cls}"`);
    const motion = await card.findElements(By.css('.motion'));
    assert.strictEqual(motion.length, 1, `${BREATHING_CARD} carries the .motion breathing layer`);
    // Spotlight (not select): selecting or focusing a fixture bead with a faked session round-trips through
    // the extension host, which reads session fields a real sling populates that this demo's faked session
    // file does not -- spotlighting the System working chip highlights it without touching either.
    await (await chip('system')).click();
    await sleep(SETTLE);
    // The graph box can be taller than the window, so demo-play1 can be scrolled out of sight; bring it
    // on screen the way a person would (bw-gptn: this now natively scrolls the page, not a pan gesture).
    await scrollCardIntoView(BREATHING_CARD);
    const s = await shot('06-working-card-breathes');
    return [s];
  }

  async function beatReducedMotion(): Promise<string[]> {
    await setReducedMotion(true);
    await sleep(SETTLE);
    const card = await findCard(BREATHING_CARD);
    const anim = await driver().executeScript<string>('return getComputedStyle(arguments[0].querySelector(".motion")).animationName;', card);
    assert.strictEqual(anim, 'none', 'prefers-reduced-motion stops the breathe keyframe');
    const s = await shot('07-reduced-motion-fallback');
    await setReducedMotion(false);
    return [s];
  }

  const PASSES: Array<{ theme: string; key: 'light' | 'dark' }> = [
    { theme: 'Light Modern', key: 'light' },
    { theme: 'Dark Modern', key: 'dark' },
  ];

  test('walkthrough: both themes, one recording of motion', async function () {
    const defs: Array<{ key: string; title: string; body: string; run: () => Promise<string[]> }> = [
      {
        key: 'panel',
        title: 'Open the Dispatch panel: the 7-state bar',
        body: 'The ledger replaces the old bar and strips: one proportional **7-state bar**, its seven segments in order (Needs you, System working, Queued, Yours, Ready, Blocked, Needs planning), a Sessions count, and Sling…. This is the whole dependency graph for `bw-demo`, with the Ready / In flight / Next / Later columns from the README.',
        run: beatPanelAndChips,
      },
      {
        key: 'weight',
        title: 'Spot the act-now cards by weight',
        body: `\`${ACT_CARD}\` ("Honorific rules") is \`dispatch-needs-input\`: its weight is **act** (tinted red fill, a 2px red border, a shadow) so it reads as needing you from across the canvas, before you read a single word. A **glance** card (muted surface, a hairline hue border) and an **ignore** card (hairline \`--bd2\`, muted title, dashed for draft/gated) never compete with it for your eye.`,
        run: beatActNowWeight,
      },
      {
        key: 'spotlight',
        title: 'Spotlight an epic and a state',
        body: `Clicking the **Needs you** segment of the 7-state bar pins every other card to 25% opacity; clicking the \`${ACT_EPIC}\` epic row combines with it (AND), so only cards that are both in that epic and Needs you stay lit. Nothing moves -- spotlight only dims.`,
        run: beatSpotlight,
      },
      {
        // Runs before select/peek: those leave a different card selected, which the app keeps pinned in
        // view on every model refresh (the claude-session poll included) and fights this beat's own pan.
        key: 'breathe',
        title: 'Watch a working card breathe',
        body: `\`${BREATHING_CARD}\` has a live, busy session, so it carries the \`.motion\` layer: a flat blue tint that breathes opacity 0.2 → 1 → 0.2 every 5 seconds, every card in the same phase. A still screenshot cannot show motion -- see **recording.mp4** for that.`,
        run: beatBreathe,
      },
      {
        key: 'reduced-motion',
        title: 'See the reduced-motion fallback',
        body: `Under \`prefers-reduced-motion: reduce\` the breathing layer becomes a static 6% tint -- \`animation: none\` -- and the state word still carries the same meaning without any motion. **recording.mp4** shows the live transition from breathing to static.`,
        run: beatReducedMotion,
      },
      {
        key: 'path',
        title: 'Select a bead and follow its path',
        body: 'Selecting a blocked card draws its selection path -- the chain of blockers and what it unblocks -- in the foreground colour at 2px, over the default edges, so you can trace exactly why it is stuck without opening it.',
        run: beatSelectAndPath,
      },
      {
        key: 'peek',
        title: 'Right-click a card and use Peek',
        body: `Right-click opens the real VS Code webview context menu (the README's four groups: state verbs, Peek/Open, Spotlight epic/state, Copy id), themed and fully legible in a real window -- it is DOM, not a native OS menu. Choosing **Peek** opens the 340px popover beside the card: state, title, \`bw-id · Epic · P\`, the reason, Waiting on and Unblocks columns, and the keyboard hint -- no verb buttons, those are on the menu.`,
        run: beatRightClickPeek,
      },
    ];

    for (const pass of PASSES) {
      currentPassKey = pass.key;
      await setTheme(pass.theme, pass.key);
      for (const d of defs) {
        const shots = await d.run();
        let beat = beats.find((b) => b.key === d.key);
        if (!beat) {
          beat = { key: d.key, title: d.title, body: d.body, light: [], dark: [] };
          beats.push(beat);
        }
        beat[pass.key].push(...shots);
        if (d.key === 'reduced-motion' && pass.key === 'light') {
          // One short recording, right where the breathe/reduced-motion beats leave demo-play1's lane open.
          await recordFor(3);
          await setReducedMotion(true);
          await sleep(400);
          await recordFor(3);
          await setReducedMotion(false);
        }
      }
      await clearSpotlight(); // beatBreathe spotlights System working; leave it clean for the next beat/pass
    }
  });

  suiteTeardown(() => {
    if (!OUT || beats.length === 0) return;
    const lines = [
      '# Demo: the dispatch graph v4, from the user point of view',
      '',
      `Generated by \`npm run demo:dispatch-graph-v4\` on ${new Date().toISOString().slice(0, 10)} against a freshly reset \`bw-demo\` (complex scenario, [docs/testing.md](../../testing.md)). Recording: [recording.mp4](recording.mp4) -- a working card breathing, then the reduced-motion fallback.`,
      '',
      '> **Watch it in VLC.** Open `recording.mp4` in [VLC](https://www.videolan.org/), the recommended player for demo recordings. A recording with captions carries them as a subtitle track in the file (what to validate at each step) and as a sidecar `recording.srt` next to it, which VLC loads on its own, so they show from the start: switch them off and on with **Subtitle > Sub Track** (*Disable*, then a track) or press **V** to cycle the subtitle tracks. See [docs/testing.md](../../testing.md#demo-recordings-and-their-captions).',
      '',
      '> **One substitution:** `demo-play1`\'s live, busy Claude Code session is faked by the runner (a session file under a `USERPROFILE` redirected for just this process -- the real `~/.claude/sessions` is never touched) so a card is genuinely `working: true` in a real window without spending Claude capacity. Everything else -- the panel, the legend, spotlight, selection, the context menu, Peek, and the CSS that breathes or goes static -- is the real extension.',
      '',
      '## What you can do with the dispatch graph that you could not before',
      '',
      'v3 showed state as a bar, two strips and a popover. v4 is one canvas: every open bead laid out by state and depth, a 7-state bar whose segments double as filters, a weight system that puts act-now cards ahead of everything else at a glance, and motion that says "an agent is spending tokens right now" without ever being the only signal.',
      '',
    ];
    const ordered = [...beats].sort((a, b) => PRESENTATION_ORDER.indexOf(a.key) - PRESENTATION_ORDER.indexOf(b.key));
    for (const b of ordered) {
      lines.push(`## ${b.title}`, '', b.body, '');
      for (const [label, files] of [
        ['Light', b.light],
        ['Dark', b.dark],
      ] as const) {
        for (const f of files) lines.push(`![${b.title} (${label})](${f})`, '');
      }
    }
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
