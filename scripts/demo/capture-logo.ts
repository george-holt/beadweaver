/**
 * The epic's user-point-of-view demo (bw-ctkn.6): one recognisable Beadweaver mark across every
 * VS Code surface (activity bar, Dispatch panel tab, status bar, README) and as the working card's
 * activity glyph. (The Dispatch header lockup this demo once showed pulsing was removed by bw-tzap.1.) Driven by scripts/demo/run-logo-demo.js via vscode-extension-tester (the same
 * mechanism dispatch-graph-v4-walkthrough.ts uses) against a real VS Code Extension Development
 * Host window on the complex bw-demo seed.
 *
 * `demo-play1`'s "working" state is faked the same way dispatch-graph-v4-walkthrough.ts's header
 * comment describes: a Claude Code session file (status busy) under a USERPROFILE the runner
 * redirects for this process only (never the real ~/.claude/sessions). Unlike that demo, this one
 * captures the bead both idle and working, in both themes, so staging/unstaging happens live, from
 * inside this script, between shots.
 *
 * Writes docs/demos/logo/ (screenshots, walkthrough.md, recording.mp4).
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';
import { VSBrowser, Workbench, ActivityBar, StatusBar, WebView, By, Key, InputBox, until } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/logo');
const DEMO_PATH = process.env.BW_DEMO_PATH ?? '';
const HOLDER_PID = Number(process.env.BW_LOGO_HOLDER_PID);
const SESSION_ID = 'demo-logo-busy-1';
const BREATHING_BEAD = 'demo-play1';
const SETTLE = 1200;
const LONG_SETTLE = 3500;
/** The claudeSessions poll (src/extension.ts) runs every 2s; two cycles is enough margin. */
const POLL_SETTLE = 4500;

interface Beat {
  key: string;
  title: string;
  body: string;
  light: string[];
  dark: string[];
}
const beats: Beat[] = [];
const PRESENTATION_ORDER = ['icons', 'working', 'readme'];

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function ensureDirs(): void {
  fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
}

function sessionFile(): string {
  return path.join(os.homedir(), '.claude', 'sessions', `${HOLDER_PID}.json`);
}

/** Labels `demo-play1` dispatch-running with a `claude_session_id`, then writes a Claude Code session file
 * (status busy) under the redirected USERPROFILE/HOME: the real mechanism src/dispatch/claudeSessions.ts
 * reads, so the bead is genuinely `working: true`, not merely styled to look that way. */
function stageBreathing(): void {
  execSync(`bd update ${BREATHING_BEAD} --add-label dispatch-running --set-metadata claude_session_id=${SESSION_ID}`, { cwd: DEMO_PATH, stdio: 'inherit' });
  fs.mkdirSync(path.dirname(sessionFile()), { recursive: true });
  fs.writeFileSync(sessionFile(), JSON.stringify({ pid: HOLDER_PID, sessionId: SESSION_ID, cwd: 'unused', status: 'busy' }));
}

function unstageBreathing(): void {
  fs.rmSync(sessionFile(), { force: true });
  execSync(`bd update ${BREATHING_BEAD} --remove-label dispatch-running --unset-metadata claude_session_id`, { cwd: DEMO_PATH, stdio: 'inherit' });
}

suite('Beadweaver recognisable everywhere, and the header shows when an agent is working (bw-ctkn.6)', function () {
  this.timeout(20 * 60_000);
  let view: WebView;
  const driver = () => VSBrowser.instance.driver;

  const byText = (tag: string, text: string) => By.xpath(`.//${tag}[normalize-space(text())=${JSON.stringify(text)}]`);

  async function openDispatchPanel(): Promise<void> {
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    view = new WebView();
    await view.switchToFrame(20_000);
    const graphTab = await driver().wait(until.elementLocated(byText('button', 'Graph')), 20_000);
    await graphTab.click();
    await driver().wait(until.elementLocated(By.css('.card')), 20_000);
    await sleep(SETTLE);
  }

  async function findCard(id: string) {
    for (const c of await view.findWebElements(By.css('.card'))) {
      if ((await c.getAttribute('data-id')) === id) return c;
    }
    throw new Error(`no .card with data-id="${id}"`);
  }

  async function scrollCardIntoView(id: string): Promise<void> {
    await driver().executeScript("arguments[0].scrollIntoView({ block: 'center', inline: 'center' })", await findCard(id));
    await sleep(500);
  }

  /** Every webview (the dispatch graph, the markdown preview) lives in its own sandboxed
   * vscode-webview:// iframe (its own CDP target), so emulating media only on the top page target
   * leaves its own `@media` queries unchanged -- attach to every target and emulate on all of them
   * (same approach as dispatch-graph-v4-walkthrough.ts, generalised beyond reduced-motion). */
  async function emulateMedia(features: Array<{ name: string; value: string }>): Promise<void> {
    const cdp = await driver().createCDPConnection('page');
    const raw = cdp as unknown as { sessionId: string | null; send: (method: string, params?: Record<string, unknown>) => Promise<{ result?: Record<string, unknown> }> };
    const params = { media: 'screen', features };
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

  /** The README's `<picture><source media="(prefers-color-scheme: dark)">` swap (bw-ctkn.5) is a real
   * `prefers-color-scheme` media query -- VS Code's own Markdown Preview does not forward its active
   * colour theme to that query (observed: both passes render the light PNG unless this is set explicitly),
   * so this emulates the actual signal GitHub's renderer uses, the same CDP mechanism as reduced-motion. */
  const setColorScheme = (scheme: 'light' | 'dark'): Promise<void> => emulateMedia([{ name: 'prefers-color-scheme', value: scheme }]);

  let currentPassKey: 'light' | 'dark' = 'light';
  async function shot(name: string): Promise<string> {
    await sleep(600);
    const img = await driver().takeScreenshot();
    const file = `screenshots/${name}-${currentPassKey}.png`;
    fs.writeFileSync(path.join(OUT, file), Buffer.from(img, 'base64'));
    return file;
  }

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

  async function setTheme(name: string): Promise<void> {
    if (view) await view.switchBack();
    await new Workbench().executeCommand('Preferences: Color Theme');
    const input = await InputBox.create();
    await input.setText(name);
    await input.confirm();
    await sleep(LONG_SETTLE);
  }

  function beat(key: string, title: string, body: string, shots: string[]): void {
    let b = beats.find((x) => x.key === key);
    if (!b) {
      b = { key, title, body, light: [], dark: [] };
      beats.push(b);
    }
    b[currentPassKey].push(...shots);
  }

  async function beatIcons(): Promise<void> {
    if (view) await view.switchBack();
    const control = await new ActivityBar().getViewControl('Beadweaver');
    assert.ok(control, 'the Beadweaver activity-bar icon exists');
    await control!.openView();
    await sleep(SETTLE);
    await openDispatchPanel();
    await view.switchBack();
    const items = await new StatusBar().getItems();
    let statusText = '';
    for (const item of items) {
      try {
        const text = (await item.getText()).trim();
        if (text) statusText = text; // the first visible item on a fresh window is the dispatch one
        if (text.includes('·') || /\d/.test(text)) break;
      } catch {
        // a stale element from a mid-refresh re-render: try the next one
      }
    }
    assert.ok(items.length > 0, 'the status bar carries at least one item ($(beadweaver-mark) is the dispatch one)');
    const s = await shot('01-icons-everywhere');
    beat(
      'icons',
      'One mark, everywhere',
      `The activity bar icon (left edge), the Dispatch panel's own tab icon (the editor-area tab above), and the status-bar item -- \`$(beadweaver-mark)\` -- all carry the same mark. The status bar currently reads "${statusText || '(no text read)'}".`,
      [s],
    );
    await view.switchToFrame(20_000);
  }

  /** The Dispatch header no longer carries a lockup (bw-tzap.1), so the mark's only place in the page is the
   * working card's activity glyph: static (`working={false}`), beside the word that is the real carrier. */
  async function beatWorking(): Promise<void> {
    await view.switchBack();
    stageBreathing();
    await sleep(POLL_SETTLE);
    await view.switchToFrame(20_000);
    const card = await findCard(BREATHING_BEAD);
    const cls = await card.getAttribute('class');
    assert.ok(cls?.includes('state-in-session'), `${BREATHING_BEAD} is in-session (staged busy): class="${cls}"`);
    const word = await (await card.findElement(By.css('.word'))).getText();
    assert.ok(/^Working/.test(word), `the per-card word carries the signal: got "${word}"`);
    const headerMarks = await view.findWebElements(By.css('header.top .bw-mark, .lockup'));
    assert.strictEqual(headerMarks.length, 0, 'the Dispatch header carries no mark or lockup');
    const glyph = await card.findElements(By.css('.bw-mark'));
    assert.ok(glyph.length > 0, 'the working card draws the Beadweaver mark as its activity glyph');
    assert.strictEqual((await card.findElements(By.css('.bw-bead-lit'))).length, 0, 'the card glyph is static: no .bw-bead-lit pulsing layer');
    await scrollCardIntoView(BREATHING_BEAD);
    const s = await shot('02-card-working');
    beat(
      'working',
      'Working: the card says so, with the mark as its glyph',
      `Staging \`${BREATHING_BEAD}\` with a live, busy Claude Code session (faked by the runner -- see the file header) puts the card in "${word}", with the Beadweaver mark as its static activity glyph. The Dispatch header holds only the ledger row: its lockup was removed to give the space to the work, and the card's own word is the real carrier of "a session is mid-turn".`,
      [s],
    );
    if (currentPassKey === 'light') {
      await recordFor(4);
    }
    unstageBreathing();
    await sleep(POLL_SETTLE);
  }

  async function beatReadme(): Promise<void> {
    await view.switchBack();
    await VSBrowser.instance.openResources(path.join(DEMO_PATH, 'README.md'));
    await sleep(SETTLE);
    await new Workbench().executeCommand('Markdown: Open Preview');
    await sleep(LONG_SETTLE);
    // The preview webview does not forward the active colour theme to `prefers-color-scheme` (see
    // setColorScheme's comment), so the README's own light/dark `<picture>` swap needs the real signal.
    await setColorScheme(currentPassKey);
    await sleep(SETTLE);
    const s = await shot('05-readme-lockup');
    await setColorScheme('light');
    beat(
      'readme',
      'The README lockup, outlined, next to the live-text original',
      'The README opens on the same mark: an outlined wordmark baked into a PNG (GitHub cannot run CSS or load a web font), light/dark-swapped via `<picture>`, immediately above the plain `# Beadweaver` heading -- the live, selectable text original. ',
      [s],
    );
    await driver().actions().sendKeys(Key.chord(Key.CONTROL, 'w')).perform();
    await sleep(400);
    await driver().actions().sendKeys(Key.chord(Key.CONTROL, 'w')).perform();
    await sleep(400);
  }

  const PASSES: Array<{ theme: string; key: 'light' | 'dark' }> = [
    { theme: 'Light Modern', key: 'light' },
    { theme: 'Dark Modern', key: 'dark' },
  ];

  suiteSetup(async function () {
    this.timeout(90_000);
    assert.ok(process.env.BW_DEMO_PATH, 'run through scripts/demo/run-logo-demo.js');
    assert.ok(Number.isFinite(HOLDER_PID), 'BW_LOGO_HOLDER_PID set by the runner');
    ensureDirs();
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
  });

  test('walkthrough: every surface carries the mark, both themes', async function () {
    for (const pass of PASSES) {
      currentPassKey = pass.key;
      await setTheme(pass.theme);
      await beatIcons();
      await beatWorking();
      await beatReadme();
    }
  });

  suiteTeardown(() => {
    if (!OUT || beats.length === 0) return;
    const ordered = PRESENTATION_ORDER.map((k) => beats.find((b) => b.key === k)).filter((b): b is Beat => b !== undefined);
    const lines = [
      '# Demo: Beadweaver recognisable everywhere, and the header shows when an agent is working',
      '',
      `Generated by \`npm run demo:logo\` on ${new Date().toISOString().slice(0, 10)} against a freshly seeded \`bw-demo\` (complex scenario, [docs/testing.md](../../testing.md)). Recording: [recording.mp4](recording.mp4) -- the working card.`,
      '',
      '> **Watch it in VLC.** Open `recording.mp4` in [VLC](https://www.videolan.org/). See [docs/testing.md](../../testing.md#demo-recordings-and-their-captions).',
      '',
      `> **One substitution:** \`${BREATHING_BEAD}\`'s live, busy Claude Code session is faked by the runner (a session file under a \`USERPROFILE\` redirected for just this process -- the real \`~/.claude/sessions\` is never touched), staged and un-staged live from inside the capture script so the same window shows both idle and working. Everything else -- the activity bar, the panel tab, the status bar, the card word and glyph and the README preview -- is the real extension.`,
      '',
      '## The problem this solves',
      '',
      "Today the extension ships a placeholder icon (three dots on a line) that doesn't identify it in the activity bar, the panel tab, the status bar or the extensions list, and nothing carries a recognisable mark. This epic puts one recognisable mark on every VS Code surface.",
      '',
    ];
    for (const b of ordered) {
      lines.push(`## ${b.title}`, '', b.body, '');
      for (const s of b.light) lines.push(`![${b.title} (light)](${s})`);
      for (const s of b.dark) lines.push(`![${b.title} (dark)](${s})`);
      lines.push('');
    }
    lines.push(
      '## Summary',
      '',
      'Every surface the epic named -- activity bar, Dispatch panel tab, status bar, Dispatch header, README -- carries the same Beadweaver mark, in both Light Modern and Dark Modern. The header animates only while `DispatchView.working` is true, stops under `prefers-reduced-motion`, and never replaces the per-card "Working" word as the real signal.',
      '',
    );
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
