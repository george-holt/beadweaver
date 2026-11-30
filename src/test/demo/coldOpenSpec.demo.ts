/**
 * The cold-open film's first shot (docs/demos/cold-open, bw-ysqd): the small spec as its preview alone, full width. No
 * source editor, no terminal beside it (the explainer's sections23 take shows the editor and the preview side by side,
 * which read as two things at once). docs/spec.md is seeded (scripts/demo/cold-open/record.js); the scenario opens it with
 * Markdown: Open Preview, in the one editor group, and holds. Nothing is typed or clicked, so there is no pointer log.
 *
 * Driven by `npm run demo:cold-open-spec` through the promo rig. A dry run (no --record) drives the same scenario off screen.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { TITLE_BAR_HIDDEN, inPage, until } from './promoUi';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { maybeStartCapture, finish } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'capture-and-export.js')) as {
  maybeStartCapture(outDir: string): { stop(): Promise<{ output: string; metaFile: string }> } | undefined;
  finish(outDir: string, capture: unknown, demo: string, scenarioStart: string, ids?: string[]): Promise<unknown[]>;
};

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const RECORD = process.env.BW_PROMO_RECORD === '1';
/** Seconds the preview is held on screen. */
const HOLD = Number(process.env.BW_COLD_OPEN_HOLD ?? '10');

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('Cold open, shot 1: the spec as its preview alone (bw-ysqd)', function () {
  this.timeout(5 * 60_000);

  test('docs/spec.md open as a preview in the only editor group, no source editor, held', async () => {
    assert.ok(DEMO && OUT, 'run through scripts/demo/cold-open/record.js');
    const scenarioStart = new Date().toISOString();
    const evidence: Record<string, unknown> = {};
    const specFile = path.join(DEMO, 'docs', 'spec.md');
    assert.ok(fs.existsSync(specFile), 'docs/spec.md is seeded');

    await vscode.commands.executeCommand('workbench.action.closeAllEditors'); // setup: before the capture starts
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await vscode.commands.executeCommand('workbench.action.closeSidebar');
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    await sleep(1500);
    evidence.titleBar = await inPage<boolean>(TITLE_BAR_HIDDEN);
    assert.strictEqual(evidence.titleBar, true, 'the page draws no title bar: the window title is not in the picture');

    // The preview alone: Open Preview on the file's URI opens only the preview, in the active group; the source is never opened.
    await vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.file(specFile));
    const previews = (): vscode.Tab[] => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.input instanceof vscode.TabInputWebview && /markdown\.preview/.test(t.input.viewType));
    await until('the spec preview tab', async () => previews().length === 1, 30_000);
    await sleep(RECORD ? 3000 : 1500); // painted before the capture starts
    const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => t.label));
    evidence.tabs = tabs;
    assert.strictEqual(vscode.window.tabGroups.all.length, 1, 'one editor group');
    assert.strictEqual(tabs.length, 1, `only the preview is open: ${tabs.join(' | ')}`);
    assert.strictEqual(vscode.window.visibleTextEditors.length, 0, 'no source editor is showing');
    evidence.problems = await inPage<boolean>(`!document.querySelector('.part.panel') || document.querySelector('.part.panel').offsetWidth === 0`);

    const capture = maybeStartCapture(OUT);
    await sleep(HOLD * 1000);
    await finish(OUT, capture, DEMO, scenarioStart, []);
    fs.writeFileSync(path.join(OUT, 'cold-open-spec.json'), `${JSON.stringify({ ...evidence, hold: HOLD }, null, 2)}\n`);
  });
});
