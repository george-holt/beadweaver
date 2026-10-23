/**
 * Flagship section 1, "state of affairs" (bw-jfdv): four plain terminals each running `claude` in a scratch folder
 * (scripts/demo/shared/chaos-session.js, scripted stand-ins), one stopped at a question, in a 2x2 editor grid, and
 * `git branch` in a six-branch repo in a narrow third column. Nothing of Beadweaver is in frame: the window's activity
 * bar, side bar and status bar are hidden by the profile scripts/demo/shared/terminal-chaos.js writes, and nothing
 * here calls the extension. Driven by that runner, which stages the folders and passes the plan in BW_CHAOS_PLAN.
 */

import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { inPage, until } from './promoUi';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { maybeStartCapture } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'capture-and-export.js')) as {
  maybeStartCapture(outDir: string): { stop(): Promise<{ output: string; metaFile: string }> } | undefined;
};

interface Plan {
  node: string;
  session: string;
  repo: string;
  repoName: string;
  branches: string[];
  panes: { kind: string; cwd: string }[];
}

const OUT = process.env.BW_DEMO_OUT ?? '';
const HOLD_MS = 20_000; // section 1's beat is 15s on screen (0:20-0:35); the edit trims the rest

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Every terminal's visible rows, top to bottom, as the DOM renderer draws them. */
const terminalTexts = (): Promise<string[]> =>
  inPage<string[]>(`[...document.querySelectorAll('.xterm-rows')].map((r) => [...r.children].map((c) => c.textContent).join('\\n'))`);

suite('Terminal chaos: four agents in four terminals, and six branches (bw-jfdv)', function () {
  this.timeout(5 * 60_000);

  test('four claude terminals, one stopped at a question, and git branch listing six bead/... branches', async () => {
    const plan = JSON.parse(process.env.BW_CHAOS_PLAN ?? '{}') as Plan;
    assert.ok(OUT && plan.panes?.length === 4, 'run through scripts/demo/shared/terminal-chaos.js');

    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.closeSidebar');
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    // Two columns of two sessions, and a narrow third column for `git branch`. All in the editor grid, laid out before
    // anything prints: ConPTY repaints a terminal that is resized later and drops what had scrolled off, and the
    // panel, the obvious home for the git pane, opens too short for the listing and cannot be sized reliably.
    await vscode.commands.executeCommand('vscode.setEditorLayout', {
      orientation: 0,
      groups: [{ size: 0.4, groups: [{}, {}] }, { size: 0.4, groups: [{}, {}] }, { size: 0.2 }],
    });

    const terminals = plan.panes.map((p, i) =>
      vscode.window.createTerminal({
        name: 'claude',
        shellPath: plan.node,
        shellArgs: [plan.session, p.kind],
        cwd: p.cwd,
        location: { viewColumn: (i + 1) as vscode.ViewColumn, preserveFocus: true },
        isTransient: true,
      }),
    );
    const git = vscode.window.createTerminal({
      name: 'git',
      shellPath: plan.node,
      shellArgs: [plan.session, 'branches', '--repo-name', plan.repoName],
      cwd: plan.repo,
      location: { viewColumn: vscode.ViewColumn.Five, preserveFocus: true },
      isTransient: true,
    });
    await Promise.all([...terminals, git].map((t) => t.processId));

    let seen: string[] = [];
    try {
      await until('the question, every spinner and the branch list on screen', async () => {
        const texts = (seen = await terminalTexts());
        return (
          texts.length === 5 &&
          texts.some((t) => /where should the person land/.test(t) && /2\. Always on the home page/.test(t)) &&
          texts.filter((t) => /esc to interrupt/.test(t)).length === 3 &&
          texts.some((t) => t.includes(`${plan.repoName} $ git branch`) && plan.branches.every((b) => t.includes(b)))
        );
      }, 60_000);
    } catch (err) {
      throw new Error(`${(err as Error).message}; the terminals showed:\n${seen.join('\n---\n')}`);
    }
    // The cursor blinks at the prompt of the session that is waiting: the question pane holds focus.
    terminals[plan.panes.findIndex((p) => p.kind === 'question')].show(false);
    await sleep(1500);

    const capture = maybeStartCapture(OUT);
    assert.ok(capture, 'BW_PROMO_RECORD and the window rect are set by the runner');
    await sleep(HOLD_MS);
    const texts = await terminalTexts();
    await capture.stop();

    assert.ok(!texts.some((t) => /Error:|not recognized|Georg|Users[\\/]/.test(t)), `nothing unwanted in any terminal:\n${texts.join('\n---\n')}`);
    for (const t of [...terminals, git]) t.dispose();
  });
});
