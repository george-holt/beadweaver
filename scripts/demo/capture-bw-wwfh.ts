/**
 * bw-wwfh: an epic's story is readable in the Dependencies view. Screenshots, in a real VS Code window on the complex
 * bw-demo seed, the first epic with a description: the Description row closed (title and chevron only), opened to the
 * four-line preview, and opened in full by Show more, in Dark Modern and Light Modern.
 *
 * Run via: npm run demo:capture-bw-wwfh
 * Output:  BW_DEMO_OUT, else docs/demos/bw-wwfh/ (README.md, story-<state>-<theme>.png)
 */
import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { By, InputBox, VSBrowser, WebView, Workbench, until } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/bw-wwfh');
const SETTLE = 1500;
/** bd.exe beside the npm shim on Windows (execFile cannot run bd.cmd), else plain bd -- as setup-demo-state.js. */
function bdBinary(): string {
  if (process.env.BW_REAL_BD) {
    return process.env.BW_REAL_BD;
  }
  if (process.platform === 'win32') {
    for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
      const exe = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.exe');
      if (fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(exe)) {
        return exe;
      }
    }
  }
  return 'bd';
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

suite('An epic story in the Dependencies view (bw-wwfh)', function () {
  this.timeout(20 * 60_000);
  let view: WebView | undefined;
  const driver = () => VSBrowser.instance.driver;
  const js = <T>(script: string): Promise<T> => driver().executeScript<T>(script);
  const shots: string[] = [];
  const problems: string[] = [];

  async function enter(): Promise<void> {
    view = new WebView();
    await view.switchToFrame(20_000);
    await driver().wait(until.elementLocated(By.css('.tabs')), 20_000);
  }
  async function leave(): Promise<void> {
    if (view) {
      await view.switchBack();
      view = undefined;
    }
  }
  async function setTheme(name: string): Promise<void> {
    await leave();
    await new Workbench().executeCommand('Preferences: Color Theme');
    const input = await InputBox.create();
    await input.setText(name);
    await input.confirm();
    await sleep(3000);
  }
  async function shot(name: string): Promise<void> {
    await sleep(500);
    const file = `${name}.png`;
    fs.writeFileSync(path.join(OUT, file), Buffer.from(await driver().takeScreenshot(), 'base64'));
    shots.push(file);
  }
  /** The first epic's Story row that is drawn, scrolled into view; its epic id. */
  const firstStory = () => js<string | null>(`const s = document.querySelector('.dep-graph .epic-story'); if (!s) return null; s.scrollIntoView({ block: 'start' }); return s.closest('.dep-bead-group')?.querySelector('[data-epic]')?.getAttribute('data-epic') ?? '';`);

  suiteSetup(async function () {
    this.timeout(90_000);
    assert.ok(process.env.BW_DEMO_PATH, 'run through scripts/demo/run-extest.js (npm run demo:capture-bw-wwfh)');
    fs.mkdirSync(OUT, { recursive: true });
    // The seed's epic descriptions are one line, so give the first epic with one a long, markdown description: the
    // full state needs text longer than the four-line preview. This is the demo copy of the seed, never a real repo.
    const bd = bdBinary();
    const epics = JSON.parse(execFileSync(bd, ['list', '--type=epic', '--json'], { cwd: process.env.BW_DEMO_PATH, encoding: 'utf8', windowsHide: true })) as { id: string; description?: string }[];
    const described = epics.filter((e) => (e.description ?? '').trim() !== '');
    assert.ok(described.length > 0, 'the seed has no epic with a description');
    for (const target of described) {
    const long = [
      `${target.description!.trim()}`,
      '',
      '## Why',
      '',
      'People planning a release need to see what an epic is for without opening its bead form. The description is the one place the author wrote that down, so the graph shows it where the epic is drawn.',
      '',
      '## What is in scope',
      '',
      '- The **header** keeps the title and a chevron; nothing else moves.',
      '- The *preview* shows the first four lines.',
      '- `Show more` opens the whole text, and `Show less` goes back.',
      '',
      '## Out of scope',
      '',
      'Editing the description here. That stays in the bead form.',
    ].join('\n');
    execFileSync(bd, ['update', target.id, '--description', long], { cwd: process.env.BW_DEMO_PATH, encoding: 'utf8', windowsHide: true });
    }
    await VSBrowser.instance.waitForWorkbench();
    await sleep(3500);
    await new Workbench().executeCommand('Notifications: Clear All');
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(3500);
  });

  suiteTeardown(async function () {
    await leave();
    const lines = [
      '# Demo: an epic story in the Dependencies view (bw-wwfh)',
      '',
      `Generated by \`npm run demo:capture-bw-wwfh\` on ${new Date().toISOString().slice(0, 10)}. The first epic with a description: the Description row closed (the title and a chevron only), opened to the four-line preview, and opened in full by Show more, in Dark Modern and Light Modern. Every epic's description was lengthened in the demo copy of the seed for this run so the full state has more to show. Judge whether the description is easy to read without opening the bead form.`,
      '',
      ...(problems.length ? ['## Problems', '', ...problems.map((p) => `- FAIL ${p}`), ''] : []),
      ...shots.flatMap((s) => [`### ${s.replace('.png', '')}`, '', `![${s}](${s})`, '']),
    ];
    fs.writeFileSync(path.join(OUT, 'README.md'), lines.join('\n'));
    if (problems.length) {
      throw new Error(problems.join('\n'));
    }
  });

  for (const theme of [
    { name: 'Dark Modern', key: 'dark' },
    { name: 'Light Modern', key: 'light' },
  ]) {
    test(theme.name, async function () {
      await setTheme(theme.name);
      await enter();
      await js(`document.querySelector('.tabs [data-tab="dependencies"]').click();`);
      await driver().wait(until.elementLocated(By.css('.dep-graph .card')), 20_000);
      await sleep(SETTLE);
      if ((await firstStory()) === null) {
        problems.push(`${theme.key}: no epic in the seed has a Description row`);
        await leave();
        return;
      }
      await sleep(500);
      await shot(`story-closed-${theme.key}`);
      await js(`document.querySelector('.dep-graph .story-toggle').click();`);
      await sleep(SETTLE);
      await firstStory();
      await shot(`story-preview-${theme.key}`);
      if (await js<boolean>(`return !!document.querySelector('.dep-graph .story-more');`)) {
        await js(`document.querySelector('.dep-graph .story-more').click();`);
        await sleep(SETTLE);
        await firstStory();
        await shot(`story-full-${theme.key}`);
        await js(`document.querySelector('.dep-graph .story-more').click();`);
      }
      // Leave the story closed, as it opens by default.
      await js(`document.querySelector('.dep-graph .story-toggle[aria-expanded="true"]')?.click();`);
      await sleep(SETTLE);
      await leave();
    });
  }
});
