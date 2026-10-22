/**
 * Promo capture shot 2 (bw-vzhd.13, rev 2 bw-vzhd.22): "Your backlog, as a graph" -- the dependency graph reveal --
 * then "Dispatch a bead. A Claude session claims it, builds it, tests it." Rev 2: the session goes to a hidden
 * terminal (bw-eptd.2) -- no window or terminal panel opens -- and the shot ends at Ready to merge; nothing merges
 * here (agents never merge; shot 7 is the human's Merge). Driven by scripts/demo/promo/shot2.js through the real
 * extension host, which runs the session in terminal mode with the scripted stand-in
 * scripts/demo/fake-terminal-session.js (harness.js terminalSessionSettings), against the "complex" bw-demo
 * scenario plus one extra ready bead (BW_PROMO_BEAD) scripts/demo/promo/fixtures.js seeds.
 */

import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { autoAcceptDispatchPolicy, suppressNotificationToasts } from './promoDialogs';
import { terminalPanelVisible } from './promoUi';

interface Shown {
  status: string;
  labels?: string[];
}
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { hasLabel, hasStateTo, until } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'bd-poll.js')) as {
  hasLabel(cwd: string, id: string, label: string): Promise<boolean>;
  hasStateTo(cwd: string, id: string, to: string): Promise<boolean>;
  show(cwd: string, id: string): Promise<Shown>;
  until(what: string, pred: () => boolean | Promise<boolean>, ms?: number): Promise<void>;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { maybeStartCapture, finish } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'capture-and-export.js')) as {
  maybeStartCapture(outDir: string): { stop(): Promise<{ output: string; metaFile: string }> } | undefined;
  finish(outDir: string, capture: unknown, demo: string, scenarioStart: string, ids?: string[]): Promise<Array<{ t: number; kind: string; beadId: string }>>;
};

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const BEAD = process.env.BW_PROMO_BEAD ?? '';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('Promo capture shot 2: graph reveal, then dispatch one bead into a hidden terminal (bw-vzhd.13, rev 2 bw-vzhd.22)', function () {
  this.timeout(10 * 60_000);

  test('shows the dispatch graph, slings one bead into a hidden terminal, and stops at Ready to merge', async () => {
    assert.ok(DEMO && OUT && BEAD, 'run through scripts/demo/promo/shot2.js');
    const scenarioStart = new Date().toISOString();

    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    autoAcceptDispatchPolicy();
    suppressNotificationToasts();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await sleep(1500);

    const capture = maybeStartCapture(OUT);

    await vscode.commands.executeCommand('beadweaver.showDispatchGraph');
    await sleep(2500); // let the graph reveal settle before anything else happens on screen

    await vscode.commands.executeCommand('beadweaver.slingBatch', [BEAD]);
    // Rev 2: the session runs in its own terminal, created hidden (bw-eptd.2), and nothing opens on screen.
    const terminal = () => vscode.window.terminals.find((t) => t.name === `bead ${BEAD}`);
    await until(`${BEAD}'s session terminal`, () => terminal() !== undefined, 60_000);
    assert.strictEqual((terminal()!.creationOptions as vscode.TerminalOptions).hideFromUser, true, `${BEAD}'s session terminal is created hidden`);
    assert.strictEqual(await terminalPanelVisible(), false, 'no terminal panel on screen while the session works');
    // 6 minutes, not the 3-minute default: the "complex" scenario workspace has grown (dispatch/verify derivation
    // over ~100 beads is measurably slower than a small fixture, observed directly on a loaded dev machine).
    await until(`${BEAD} ready to merge`, async () => hasLabel(DEMO, BEAD, 'dispatch-needs-merge'), 6 * 60_000);
    assert.ok(!(await hasLabel(DEMO, BEAD, 'dispatch-failed')), 'the scripted session should hand off done, not fail verify');
    assert.strictEqual(await terminalPanelVisible(), false, 'still nothing on screen at Ready to merge');
    await sleep(3000); // hold on Ready to merge for the footage

    const events = await finish(OUT, capture, DEMO, scenarioStart, [BEAD]);
    const kinds = events.filter((e) => e.beadId === BEAD).map((e) => e.kind);
    for (const kind of ['dispatched', 'running', 'verify-pass']) {
      assert.ok(kinds.includes(kind), `expected a ${kind} event for ${BEAD}; got ${JSON.stringify(kinds)}`);
    }
    assert.ok(kinds.indexOf('dispatched') < kinds.indexOf('verify-pass'), 'dispatched comes before verify-pass');
    assert.ok(!kinds.includes('merged') && !(await hasStateTo(DEMO, BEAD, 'merged')), `${BEAD} must not merge in shot 2: agents never merge`);
  });
});
