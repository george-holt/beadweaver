/**
 * The explainer film's cold open, filmed (bw-zdzd.7): eight real Claude Code sessions in a 3x3 editor grid of one VS
 * Code window, each on its own prompt in a clone of bw-demo, the ninth cell empty. Driven by
 * scripts/demo/explainer/terminals.js, which stages the clone, hides every other window and passes the plan in
 * BW_TERMINALS_PLAN. Each session's workspace trust prompt is accepted before the take; recording starts once most are
 * visibly working and runs for the plan's hold. Writes panes.json (each cell's rectangle in the recording's pixels, for
 * the zoom) and terminals.json.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { inPage, until } from './promoUi';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { maybeStartCapture } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'capture-and-export.js')) as {
  maybeStartCapture(outDir: string): { stop(): Promise<{ output: string; metaFile: string }> } | undefined;
};

interface Plan {
  claude: string;
  cwd: string;
  holdSeconds: number;
  panes: { cell: number; asks: boolean; args: string[] }[];
}

const OUT = process.env.BW_DEMO_OUT ?? '';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Every terminal's visible rows, in editor-group order, as the DOM renderer draws them. */
const terminalTexts = (): Promise<string[]> =>
  inPage<string[]>(`[...document.querySelectorAll('.xterm-rows')].map((r) => [...r.children].map((c) => c.textContent).join('\\n'))`);

/** Each editor group's rectangle in device pixels, in grid order. */
const groupRects = (): Promise<Array<{ x: number; y: number; w: number; h: number }>> =>
  inPage(
    `(() => { const d = window.devicePixelRatio; return [...document.querySelectorAll('.editor-group-container')].map((g) => { const r = g.getBoundingClientRect(); return { x: Math.round(r.x * d), y: Math.round(r.y * d), w: Math.round(r.width * d), h: Math.round(r.height * d) }; }); })()`,
  );

const busy = (t: string): boolean => /esc to interrupt/i.test(t);
/** Claude Code's first-run question for a new folder. */
const trustPrompt = (t: string): boolean => /trust (the files|this folder)|Do you trust|one you trust|Yes, I trust/i.test(t);

suite('Explainer film cold open: eight Claude Code sessions at work (bw-zdzd.7)', function () {
  this.timeout(10 * 60_000);

  test('eight real sessions in a 3x3 grid, most working at once, one asking', async () => {
    const plan = JSON.parse(process.env.BW_TERMINALS_PLAN ?? '{}') as Plan;
    assert.ok(OUT && plan.panes?.length === 8 && plan.claude, 'run through scripts/demo/explainer/terminals.js');

    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.closeSidebar');
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    // Three columns of three: VS Code numbers the groups down each column. Laid out before anything prints (ConPTY
    // repaints a terminal resized later), as terminalChaos.demo.ts does.
    const column = { size: 1 / 3, groups: [{ size: 1 / 3 }, { size: 1 / 3 }, { size: 1 / 3 }] };
    await vscode.commands.executeCommand('vscode.setEditorLayout', { orientation: 0, groups: [column, column, column] });
    await sleep(1000);

    // Fresh sessions, not children of whatever launched this take: the CLAUDE* variables it inherited are cleared (one of
    // them turned transcript saving off, with a warning in every terminal).
    const env = Object.fromEntries(Object.keys(process.env).filter((k) => /^CLAUDE/i.test(k)).map((k) => [k, null]));
    const terminals = plan.panes.map((p) =>
      vscode.window.createTerminal({
        name: 'claude',
        shellPath: plan.claude,
        shellArgs: p.args,
        cwd: plan.cwd,
        env,
        location: { viewColumn: p.cell as vscode.ViewColumn, preserveFocus: true },
        isTransient: true,
      }),
    );
    await Promise.all(terminals.map((t) => t.processId));

    // Rolling from the moment the sessions are up: Haiku starts work within seconds, so the take must not wait for it.
    // Claude Code first asks whether to trust the new folder, its cursor on "No, exit": a terminal's place in the DOM need
    // not be its creation order, so while any prompt shows every session gets Down and Enter (a second round only if a
    // prompt is still up; Down and Enter on a working session's empty input submit nothing). The film's zoom starts where
    // most are working (terminals.json).
    await until('all eight terminals drawing', async () => (await terminalTexts()).filter((t) => t.trim()).length >= 8, 60_000).catch(() => undefined);
    const rects = await groupRects();
    const capture = maybeStartCapture(OUT);
    assert.ok(capture, 'BW_PROMO_RECORD and the window rect are set by the runner');
    const samples: number[] = [];
    const log: Array<{ t: number; texts: string[] }> = [];
    let trustEnters = 0;
    for (let s = 0; s < plan.holdSeconds; s++) {
      await sleep(1000);
      const texts = await terminalTexts();
      if (texts.some(trustPrompt) && trustEnters < 2) {
        // The prompt's default is "No, exit": Down to "Yes, I trust this folder", then Enter.
        trustEnters++;
        for (const t of terminals) t.sendText('\u001b[B', false);
        await sleep(400);
        for (const t of terminals) t.sendText('\r', false);
      }
      samples.push(texts.filter(busy).length);
      if (s % 5 === 0) log.push({ t: s, texts });
    }
    const texts = await terminalTexts();
    await capture.stop();

    fs.writeFileSync(path.join(OUT, 'panes.json'), `${JSON.stringify({ cells: rects, sessions: plan.panes.map((p) => ({ cell: p.cell, asks: p.asks })) }, null, 2)}\n`);
    fs.writeFileSync(path.join(OUT, 'terminals.json'), `${JSON.stringify({ busyPerSecond: samples, trustEnters, texts, log }, null, 2)}\n`);
    for (const t of terminals) t.dispose();
    assert.strictEqual(rects.length, 9, `a 3x3 grid: ${JSON.stringify(rects)}`);
    assert.ok(Math.max(...samples) >= 6, `most sessions were working during the take: ${samples.join(',')}; the terminals showed:\n${texts.join('\n---\n')}`);
  });
});
